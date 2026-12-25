/**
 * What a VA has not opened yet: a request that came in or changed, and what a User did on her own, such as an answer,
 * a cancelled request or a file. One rule for all of them: a thing is new until a VA has opened the place where it
 * stands. The audit log keeps when that was, under what was opened. An admin who looks clears it for herself only.
 */
import type { TicketMark } from "@/lib/types";
import { OPEN_WORK } from "@/lib/tickets";
import { inParts as partsOf } from "./needed";
import { readOnNotes, type OnNote } from "./questions";
import { db } from "./supabase";
import { firstWords } from "./unread";

const OPENED = "va.opened";
const DAY_MS = 86400000;
/** What a User did longer ago than this is no longer news, also when nobody opened it. */
const NEWS_DAYS = 14;

/** What can be opened: a ticket, a note she answered and a client's files. */
export type Place = "task" | "note" | "files";
interface Viewer {
  id: string;
  role: string;
}
type Fail = (error: unknown) => Error;
type Res = { data: unknown; error: unknown };

interface OpenedRow {
  object_type: string;
  object_id: string;
  actor_id: string | null;
  at: string;
  detail: { role?: string } | null;
}

/** When each place was last opened by a VA, or by this viewer, in milliseconds. The keys are "task:id". */
export function lastOpened(rows: OpenedRow[], viewer: Viewer): Map<string, number> {
  const found = new Map<string, number>();
  for (const r of rows) {
    if (r.actor_id !== viewer.id && r.detail?.role !== "va") continue;
    const key = `${r.object_type}:${r.object_id}`;
    found.set(key, Math.max(found.get(key) ?? 0, Date.parse(r.at)));
  }
  return found;
}

function rowsOf<T>(res: Res, fail: Fail): T[] {
  if (res.error) throw fail(res.error);
  return (res.data ?? []) as T[];
}

async function inParts<T>(ids: string[], read: (ids: string[]) => PromiseLike<Res>, fail: Fail): Promise<T[]> {
  return partsOf(ids, 100, async (part) => rowsOf<T>(await read(part), fail));
}

const openings = (ids: string[], fail: Fail) => inParts<OpenedRow>(ids, (part) => db().from("audit_log").select("object_type,object_id,actor_id,at,detail").eq("action", OPENED).in("object_id", part).order("at", { ascending: false }).limit(1000), fail);

/* ---------- The mark on a ticket ---------- */

interface MarkTask {
  id: string;
  status: string;
  /** How it was asked for. Null for a ticket the product opened. */
  requested_via?: string | null;
}

/** A VA wrote these down for the User, so the VA knows them. */
const knownFromStart = (t: MarkTask) => !["in_app", "auto", "watch"].includes(t.requested_via ?? "auto");

/**
 * "New" for a request nobody has opened, "Changed" when a later conversation or the User changed what it rests on since
 * it was opened. drafted: its first draft was started, which is what the first opening does, so a ticket opened before
 * openings were kept is not new. changed: when the last change was.
 */
export function markOf(t: MarkTask, opened: number | undefined, drafted: boolean, changed: string | null, now: Date): TicketMark | null {
  if (t.status === "received" && opened === undefined && !drafted && !knownFromStart(t)) return "New";
  const at = Date.parse(changed ?? "");
  return at > (opened ?? now.getTime() - NEWS_DAYS * DAY_MS) ? "Changed" : null;
}

/** The marks of these open tickets, by ticket. changes: what "Changed since ..." lists for each of them. */
export async function marksOn(tasks: MarkTask[], changes: Map<string, { at: string }[]>, viewer: Viewer, fail: Fail): Promise<Map<string, TicketMark>> {
  if (tasks.length === 0) return new Map();
  const ids = tasks.map((t) => t.id);
  const [rows, follows, drafts] = await Promise.all([
    openings(ids, fail),
    // The promise of the ticket was made anew in a later conversation.
    inParts<{ object_id: string; at: string; detail: { event_id?: string } | null }>(ids, (part) => db().from("audit_log").select("object_id,at,detail").eq("action", "task.follow").in("object_id", part).order("at", { ascending: false }).limit(1000), fail),
    // Without the table there are no drafts.
    inParts<{ task_id: string }>(tasks.filter((t) => t.status === "received").map((t) => t.id), async (part) => ({ data: (await db().from("task_drafts").select("task_id").in("task_id", part)).data, error: null }), fail),
  ]);
  const opened = lastOpened(rows, viewer);
  // Once openings are kept, a draft alone tells nothing: an admin's look starts one too.
  const [kept, drafted] = [new Set(rows.map((r) => r.object_id)), new Set(drafts.map((d) => d.task_id))];
  const now = new Date();
  return new Map(
    tasks.flatMap((t) => {
      const at = [...(changes.get(t.id) ?? []).map((c) => c.at), ...follows.filter((f) => f.object_id === t.id && f.detail?.event_id).map((f) => f.at)].sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
      const mark = markOf(t, opened.get(`task:${t.id}`), drafted.has(t.id) && !kept.has(t.id), at, now);
      return mark ? [[t.id, mark] as const] : [];
    }),
  );
}

/* ---------- What the Users did ---------- */

/** An answer in her own words to a question on a note. */
interface NoteAnswer {
  id: string;
  agent_id: string;
  project_id: string;
  statement: string;
  answer: NonNullable<OnNote["answer"]>;
}

interface Act {
  action: string;
  actor_id: string;
  object_id: string;
  at: string;
  detail: { answer?: string } | null;
}

/** What these Users answered since then, newest first. One that was taken back, or whose note the VA settled since, is left out. */
export async function answersSince(userIds: string[], since: string, fail: Fail): Promise<NoteAnswer[]> {
  const said = rowsOf<Act>(await db().from("audit_log").select("action,actor_id,object_id,at,detail").eq("action", "fact.answer").in("actor_id", userIds).gte("at", since).order("at", { ascending: false }).limit(1000), fail).filter((r) => r.detail?.answer === "answer");
  const by = new Map(said.map((r) => [r.object_id, r.actor_id]));
  if (by.size === 0) return [];
  const [notes, on] = await Promise.all([inParts<{ id: string; project_id: string; statement: string }>([...by.keys()], (part) => db().from("facts").select("id,project_id,statement").in("id", part).eq("verdict", "insufficient"), fail), readOnNotes([...by.keys()], fail)]);
  return notes
    .flatMap((n) => {
      const { answer, settled } = on.get(n.id) ?? {};
      return answer && !settled && answer.at >= since ? [{ ...n, agent_id: by.get(n.id) as string, answer }] : [];
    })
    .sort((a, b) => b.answer.at.localeCompare(a.answer.at));
}

/** One thing a User did, as a row of Today. */
export interface News {
  kind: "answer" | "cancelled" | "file";
  /** The note, the ticket or the file. */
  id: string;
  agent_id: string;
  project_id: string;
  at: string;
  /** Her words, the title of the request, or the name of the file. */
  text: string;
  /** What she answered, for an answer, and the request a file was added to. */
  about: string | null;
  /** That request. */
  task_id?: string;
}

/** The place where a VA sees it. Opening that place is what clears it, for an answer the note itself. */
export const placeOf = (n: Pick<News, "kind" | "id" | "project_id" | "task_id">): string => (n.kind === "cancelled" || n.task_id ? `task:${n.task_id ?? n.id}` : n.kind === "answer" ? `note:${n.id}` : `files:${n.project_id}`);

/** What these Users did that has not been opened yet, newest first. */
export async function newsFrom(userIds: string[], viewer: Viewer, fail: Fail): Promise<News[]> {
  if (userIds.length === 0) return [];
  const since = new Date(Date.now() - NEWS_DAYS * DAY_MS).toISOString();
  type Ticket = { id: string; agent_id: string; project_id: string; title: string };
  const [answers, cancels, files] = await Promise.all([
    answersSince(userIds, since, fail),
    (async () => {
      const acts = rowsOf<Act>(await db().from("audit_log").select("action,actor_id,object_id,at,detail").eq("action", "task.cancel").in("actor_id", userIds).gte("at", since).order("at", { ascending: false }).limit(1000), fail);
      const at = new Map(acts.map((a) => [a.object_id, a.at]));
      const tickets = await inParts<Ticket>([...at.keys()], (part) => db().from("tasks").select("id,agent_id,project_id,title").in("id", part).eq("status", "cancelled"), fail);
      return tickets.map((t): News => ({ kind: "cancelled", id: t.id, agent_id: t.agent_id, project_id: t.project_id, at: at.get(t.id) as string, text: t.title, about: null }));
    })(),
    (async () => {
      // One that hangs on a conversation is seen there. One on a request is news while that is open.
      const added = rowsOf<{ id: string; project_id: string; task_id: string | null; name: string; created_at: string; uploaded_by: string }>(await db().from("files").select("id,project_id,task_id,name,created_at,uploaded_by").in("kind", ["project", "attachment"]).is("event_id", null).in("uploaded_by", userIds).gte("created_at", since).order("created_at", { ascending: false }).limit(1000), fail);
      const on = [...new Set(added.flatMap((f) => f.task_id ?? []))];
      const tickets = new Map((await inParts<Ticket>(on, (part) => db().from("tasks").select("id,agent_id,project_id,title").in("id", part).in("status", OPEN_WORK), fail)).map((t) => [t.id, t]));
      return added
        .filter((f) => !f.task_id || tickets.has(f.task_id))
        .map((f): News => ({ kind: "file", id: f.id, agent_id: f.uploaded_by, project_id: f.project_id, at: f.created_at, text: f.name, about: tickets.get(f.task_id ?? "")?.title ?? null, ...(f.task_id ? { task_id: f.task_id } : {}) }));
    })(),
  ]);
  const all = [...answers.map((a): News => ({ kind: "answer", id: a.id, agent_id: a.agent_id, project_id: a.project_id, at: a.answer.at, text: firstWords(a.answer.text), about: a.answer.question ?? a.statement })), ...cancels, ...files];
  if (all.length === 0) return [];
  const opened = lastOpened(await openings([...new Set(all.map((n) => placeOf(n).split(":")[1]))], fail), viewer);
  return all.filter((n) => Date.parse(n.at) > (opened.get(placeOf(n)) ?? 0)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Writes down that a VA opened this place, now. */
export async function keepOpened(place: Place, id: string, viewer: Viewer, fail: Fail): Promise<void> {
  const res = await db().from("audit_log").insert({ actor_id: viewer.id, action: OPENED, object_type: place, object_id: id, detail: { role: viewer.role } });
  if (res.error) throw fail(res.error);
}
