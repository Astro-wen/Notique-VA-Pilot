/**
 * What a VA has to raise with a User in the daily check-in. The Check-in page, its number in the sidebar and
 * the Today page all count with these rules, so they can never disagree.
 */
import type { CheckinItem } from "@/lib/types";
import { db } from "./supabase";
import { localDay } from "./worklist";

/** The most rows one query may return. */
const ROWS = 1000;
/** Finished work the User has not reacted to is brought up for this many days. */
const UNREVIEWED_DAYS = 14;

export interface CheckinTask {
  id: string;
  number: number;
  project_id: string;
  agent_id: string;
  title: string;
  status: string;
  agent_feedback: string | null;
  created_at: string;
  assigned_at: string | null;
  delivered_at: string | null;
}

export interface CheckinNote {
  id: string;
  project_id: string;
  agent_id: string;
  verdict: string;
  statement: string;
  created_at: string;
  verified_at: string | null;
}

export interface CheckinRows {
  tasks: CheckinTask[];
  notes: CheckinNote[];
  projects: { id: string; client_name: string }[];
}

const ORDER = { waiting: 0, confirm: 0, suggested: 1, unreviewed: 2, question: 3 } as const;

/** "Caleb" for "Caleb Ortiz". A couple or a family keeps its whole name. */
function shortName(client: string): string {
  const words = client.trim().split(/\s+/);
  return words.length > 3 || /[&,+/]|\band\b|^(the|mr|mrs|ms|dr)\b/i.test(client) ? client.trim() : words[0];
}

/** How a question starts. Anything else in front may be a name, which keeps its capital. */
const ASKS = /^(would|will|is|are|was|were|can|could|do|does|did|has|have|had|should|may|might|if|whether|what|when|where|which|who|whose|why|how)\b/i;

/** How a quoted question ends. It asks for the answer already. */
export const KNOWN = "Do you know yet?";

/**
 * Puts a note to the User. Something noted: I noted this about Caleb: "A fenced yard for a dog." Is that still right?
 * An open question is asked as one: A question about Grace: would she take a one bedroom with a den?
 * One that talks about the User by name is quoted, because it was not written to them: An open question about Gil:
 * "What list price will Diane recommend?" Do you know yet?
 */
export function askAboutNote(client: string, note: string, question = false, user = ""): string {
  const who = shortName(client) || "your client";
  const text = note.trim();
  const first = user.trim().split(/\s+/)[0];
  if (first && (question || text.endsWith("?")) && text.split(/[^\p{L}\p{N}]+/u).includes(first)) {
    const said = text.replace(/"/g, "'").replace(/[.\s]+$/, "");
    return `An open question about ${who}: "${/[!?]$/.test(said) ? said : `${said}${ASKS.test(said) ? "?" : "."}`}" ${KNOWN}`;
  }
  if (text.endsWith("?") || (question && ASKS.test(text))) {
    const asked = text.replace(/[.?\s]+$/, "");
    return `A question about ${who}: ${ASKS.test(asked) ? asked[0].toLowerCase() + asked.slice(1) : asked}?`;
  }
  if (question) return `Still open about ${who}: ${/[.!]$/.test(text) ? text : `${text}.`}`;
  const said = text.replace(/"/g, "'");
  return `I noted this about ${who}: "${/[.!?]$/.test(said) ? said : `${said}.`}" Is that still right?`;
}

/** Writes on each item when a check-in last asked about it. The check-ins come newest first. "Today" is the User's day. */
export function markAsked(items: CheckinItem[], checkins: { at: string; asked: string[] }[], now: Date, tz: string): void {
  for (const it of items) {
    it.asked_at = checkins.find((c) => c.asked.includes(it.id))?.at ?? null;
    it.asked_today = !!it.asked_at && localDay(new Date(it.asked_at), tz) === localDay(now, tz);
  }
}

/**
 * The open items of one User, what holds up work first and the longest wait first inside each kind.
 * confirm: a note the VA could not settle, which only the User can answer. question: one to put to the client.
 * The wait is counted in the User's calendar days, as on Today and Tickets: what they got last night waits since yesterday.
 */
export function checkinItems(rows: CheckinRows, userId: string, now: Date, tz: string, user = ""): CheckinItem[] {
  const daysSince = (iso: string | null | undefined) => (iso ? Math.max(0, localDay(now, tz) - localDay(new Date(iso), tz)) : 0);
  const client = new Map(rows.projects.map((p) => [p.id, p.client_name]));
  const items: CheckinItem[] = [];
  for (const t of rows.tasks) {
    if (t.agent_id !== userId) continue;
    const base = { id: t.id, project_id: t.project_id, project_name: client.get(t.project_id) ?? "", title: t.title, task_id: t.id, task_number: t.number };
    if (t.status === "waiting") items.push({ ...base, kind: "waiting", days: daysSince(t.assigned_at ?? t.created_at) });
    else if (t.status === "suggested") items.push({ ...base, kind: "suggested", days: daysSince(t.created_at) });
    else if (t.status === "delivered" && !t.agent_feedback && daysSince(t.delivered_at) <= UNREVIEWED_DAYS) items.push({ ...base, kind: "unreviewed", days: daysSince(t.delivered_at) });
  }
  for (const n of rows.notes) {
    if (n.agent_id !== userId) continue;
    const confirm = n.verdict === "insufficient";
    // The wait for an answer began when the VA left the note for the User.
    const name = client.get(n.project_id) ?? "";
    items.push({ kind: confirm ? "confirm" : "question", id: n.id, project_id: n.project_id, project_name: name, title: n.statement, ask: askAboutNote(name, n.statement, !confirm, user), days: daysSince(confirm ? n.verified_at ?? n.created_at : n.created_at), task_id: null, task_number: null });
  }
  return items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.days - a.days);
}

/** The rows behind the check-ins of these Users. Three queries, however many Users there are. */
export async function checkinRows(userIds: string[], fail: (error: unknown) => Error): Promise<CheckinRows> {
  const [tasks, notes, projects] = await Promise.all([
    db()
      .from("tasks")
      .select("id,number,project_id,agent_id,title,status,agent_feedback,created_at,assigned_at,delivered_at")
      .in("agent_id", userIds)
      // Delivered work is read only while it can still come up.
      .or(`status.in.(waiting,suggested),and(status.eq.delivered,agent_feedback.is.null,delivered_at.gte.${new Date(Date.now() - (UNREVIEWED_DAYS + 1) * 86400000).toISOString().slice(0, 19)}Z)`)
      .order("created_at", { ascending: false })
      .limit(ROWS),
    db()
      .from("facts")
      .select("id,project_id,verdict,statement,created_at,verified_at,events!inner(agent_id,status)")
      .in("events.agent_id", userIds)
      .eq("events.status", "submitted")
      .is("resolved_at", null)
      .or("verdict.eq.insufficient,and(section.eq.questions,verdict.in.(approved,edited))")
      .order("created_at", { ascending: true })
      .limit(ROWS),
    db().from("projects").select("id,client_name").in("agent_id", userIds).limit(ROWS),
  ]);
  const error = tasks.error ?? notes.error ?? projects.error;
  if (error) throw fail(error);
  type Heard = { agent_id: string };
  return {
    tasks: (tasks.data ?? []) as CheckinTask[],
    notes: ((notes.data ?? []) as unknown as (Omit<CheckinNote, "agent_id"> & { events: Heard | Heard[] })[]).flatMap(({ events, ...n }) => {
      const heard = Array.isArray(events) ? events[0] : events;
      return heard ? [{ ...n, agent_id: heard.agent_id }] : [];
    }),
    projects: (projects.data ?? []) as { id: string; client_name: string }[],
  };
}
