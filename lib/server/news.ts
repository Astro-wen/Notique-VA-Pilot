/**
 * What a VA has not opened yet: a request that came in or changed, and what a User did on her own, such as an answer,
 * a cancelled request or a file. One rule for all of them: a thing is new until a VA has opened the place where it
 * stands. The audit log keeps when that was, under what was opened. An admin who looks clears it for herself only.
 */
import type { TicketMark } from "@/lib/types";
import { OPEN_WORK } from "@/lib/tickets";
import { everyOf, inParts as partsOf } from "./needed";
import { readOnNotes, unsettled, type OnNote } from "./questions";
import { db } from "./supabase";
import { firstWords } from "./unread";

const OPENED = "va.opened";
const DAY_MS = 86400000;
/** Files that arrive within this time after a request came with it. */
const TOGETHER_MS = 15 * 60000;
/** What a User said about finished work. */
export const FEEDBACK = "task.feedback";
/** A cancelled request, or work that was not used, is no longer news after this. An answer and a file wait until a VA opens them: for an admin they are late. */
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

const openings = (ids: string[], fail: Fail) => everyOf<OpenedRow>(ids, (part) => db().from("audit_log").select("object_type,object_id,actor_id,at,detail").eq("action", OPENED).in("object_id", part).order("id"), fail);

/* ---------- The mark on a ticket ---------- */

interface MarkTask {
  id: string;
  status: string;
  /** How it was asked for. Null for a ticket the product opened. */
  requested_via?: string | null;
}

/** A VA wrote these down for the User, so the VA knows them. */
export const knownFromStart = (t: MarkTask) => !["in_app", "auto", "watch", "several"].includes(t.requested_via ?? "auto");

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
  event_id: string;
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

const answerActs = (userIds: string[], since: string, fail: Fail) => everyOf<Act>(userIds, (part) => db().from("audit_log").select("action,actor_id,object_id,at,detail").eq("action", "fact.answer").in("actor_id", part).gte("at", since).order("at", { ascending: false }).order("id"), fail);

/** What these Users answered since then, newest first. One that was taken back, or whose note the VA settled since, is left out. */
export async function answersSince(userIds: string[], since: string, fail: Fail): Promise<NoteAnswer[]> {
  return standingAnswers(await answerActs(userIds, since, fail), since, fail);
}

async function standingAnswers(acts: Act[], since: string, fail: Fail): Promise<NoteAnswer[]> {
  const said = acts.filter((r) => r.detail?.answer === "answer");
  const by = new Map(said.map((r) => [r.object_id, r.actor_id]));
  if (by.size === 0) return [];
  const [notes, on] = await Promise.all([inParts<{ id: string; project_id: string; event_id: string; statement: string; verdict: string; resolved_at: string | null }>([...by.keys()], (part) => db().from("facts").select("id,project_id,event_id,statement,verdict,resolved_at").in("id", part).eq("verdict", "insufficient"), fail), readOnNotes([...by.keys()], fail)]);
  return notes
    .flatMap((n) => {
      const answer = unsettled(n, on.get(n.id)) ? on.get(n.id)?.answer : null;
      return answer && answer.at >= since ? [{ id: n.id, project_id: n.project_id, event_id: n.event_id, statement: n.statement, agent_id: by.get(n.id) as string, answer }] : [];
    })
    .sort((a, b) => b.answer.at.localeCompare(a.answer.at));
}

/** The notes they were asked about and said are not true. One they took back stands again, so it is left out. */
async function saidNotTrue(acts: Act[], fail: Fail): Promise<News[]> {
  const said = new Map<string, Act>();
  for (const a of acts) if (!said.has(a.object_id)) said.set(a.object_id, a);
  const no = [...said.values()].filter((a) => a.detail?.answer === "no").map((a) => a.object_id);
  const notes = await inParts<{ id: string; project_id: string; statement: string; verified_by: string | null }>(no, (part) => db().from("facts").select("id,project_id,statement,verified_by").in("id", part).eq("verdict", "declined"), fail);
  return notes.flatMap((n): News[] => {
    const act = said.get(n.id) as Act;
    return n.verified_by === act.actor_id ? [{ kind: "not_true", id: n.id, agent_id: act.actor_id, project_id: n.project_id, at: act.at, text: firstWords(n.statement), about: null }] : [];
  });
}

/** One thing a User did, as a row of Today. */
export interface News {
  kind: "answer" | "not_true" | "cancelled" | "not_used" | "file";
  /** The note, the ticket or the file. */
  id: string;
  agent_id: string;
  project_id: string;
  at: string;
  /** Her words, the note she says is not true, the title of the request, or the name of the file. */
  text: string;
  /** What she answered, for an answer, what is right in her words, and the request a file was added to. */
  about: string | null;
  /** Of a request that was cancelled: her last message on it that waits for a VA. The worklist adds it. */
  said?: string;
  /** That request. */
  task_id?: string;
  /** How many files she added there, when it is more than one. The row is of the newest. */
  count?: number;
  /** When the first of them came, then. */
  since?: string;
  /** An answer a VA has opened and not settled, and the conversation of its note. */
  opened?: true;
  event_id?: string;
}

/** The place where a VA sees it. Opening that place is what clears it, for an answer the note itself. */
export const placeOf = (n: Pick<News, "kind" | "id" | "project_id" | "task_id">): string => (n.kind === "cancelled" || n.kind === "not_used" || n.task_id ? `task:${n.task_id ?? n.id}` : n.kind === "answer" || n.kind === "not_true" ? `note:${n.id}` : `files:${n.project_id}`);

/** What these Users did that has not been opened yet, newest first. everything: also a cancelled request and work that was not used, however long ago. settling: also the answers that were opened and still wait to be settled, marked opened, behind the rest. */
export async function newsFrom(userIds: string[], viewer: Viewer, fail: Fail, everything = false, settling = false): Promise<News[]> {
  if (userIds.length === 0) return [];
  const since = new Date(everything ? 0 : Date.now() - NEWS_DAYS * DAY_MS).toISOString();
  const ever = new Date(0).toISOString();
  type Ticket = { id: string; agent_id: string; project_id: string; title: string };
  const acts = answerActs(userIds, ever, fail);
  const [answers, untrue, cancels, unused, files] = await Promise.all([
    acts.then((all) => standingAnswers(all, ever, fail)),
    acts.then((all) => saidNotTrue(all, fail)),
    (async () => {
      const acts = await everyOf<Act>(userIds, (part) => db().from("audit_log").select("action,actor_id,object_id,at,detail").eq("action", "task.cancel").in("actor_id", part).gte("at", since).order("at", { ascending: false }).order("id"), fail);
      const at = new Map(acts.map((a) => [a.object_id, a.at]));
      const tickets = await inParts<Ticket>([...at.keys()], (part) => db().from("tasks").select("id,agent_id,project_id,title").in("id", part).eq("status", "cancelled"), fail);
      return tickets.map((t): News => ({ kind: "cancelled", id: t.id, agent_id: t.agent_id, project_id: t.project_id, at: at.get(t.id) as string, text: t.title, about: null }));
    })(),
    (async () => {
      const acts = await everyOf<Act>(userIds, (part) => db().from("audit_log").select("action,actor_id,object_id,at,detail").eq("action", FEEDBACK).in("actor_id", part).gte("at", since).order("at", { ascending: false }).order("id"), fail);
      const at = new Map(acts.map((a) => [a.object_id, a.at]));
      // Taken back, or opened again for a change, it is no news.
      const tickets = await inParts<Ticket>([...at.keys()], (part) => db().from("tasks").select("id,agent_id,project_id,title").in("id", part).eq("status", "delivered").eq("agent_feedback", "not_used"), fail);
      return tickets.map((t): News => ({ kind: "not_used", id: t.id, agent_id: t.agent_id, project_id: t.project_id, at: at.get(t.id) as string, text: t.title, about: null }));
    })(),
    (async () => {
      // One that hangs on a conversation is seen there. One on a request is news while that is open.
      const added = await everyOf<{ id: string; project_id: string; task_id: string | null; name: string; created_at: string; uploaded_by: string }>(userIds, (part) => db().from("files").select("id,project_id,task_id,name,created_at,uploaded_by").in("kind", ["project", "attachment"]).is("event_id", null).in("uploaded_by", part).order("created_at", { ascending: false }).order("id"), fail);
      const on = [...new Set(added.flatMap((f) => f.task_id ?? []))];
      const tickets = new Map((await inParts<Ticket & { created_at: string; created_by: string | null }>(on, (part) => db().from("tasks").select("id,agent_id,project_id,title,created_at,created_by").in("id", part).in("status", OPEN_WORK), fail)).map((t) => [t.id, t]));
      return added
        .filter((f) => !f.task_id || tickets.has(f.task_id))
        .map((f): Added => ({ kind: "file", id: f.id, agent_id: f.uploaded_by, project_id: f.project_id, at: f.created_at, text: f.name, about: tickets.get(f.task_id ?? "")?.title ?? null, ...(f.task_id ? { task_id: f.task_id, came_with: cameWith(f, tickets.get(f.task_id)) } : {}) }));
    })(),
  ]);
  const news = ({ id, agent_id, project_id, statement, answer }: NoteAnswer): News =>
    answer.not_right
      ? { kind: "not_true", id, agent_id, project_id, at: answer.at, text: firstWords(statement), about: answer.not_right === "words" ? answer.text : null }
      : { kind: "answer", id, agent_id, project_id, at: answer.at, text: firstWords(answer.text), about: answer.question ?? statement };
  const all: Added[] = [...answers.map(news), ...untrue, ...cancels, ...unused, ...files];
  if (all.length === 0) return [];
  const opened = lastOpened(await openings([...new Set(all.map((n) => placeOf(n).split(":")[1]))], fail), viewer);
  // What came with a request that nobody has opened is seen with it: the ticket itself is marked New.
  const unread = (n: Added) => Date.parse(n.at) > (opened.get(placeOf(n)) ?? 0);
  const fresh = all.filter((n) => unread(n) && !(n.came_with && !opened.has(placeOf(n)))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const still = settling ? answers.flatMap((a): News[] => (unread(news(a)) ? [] : [{ ...news(a), opened: true, event_id: a.event_id }])) : [];
  return [...onePerRequest(fresh), ...still];
}

type Added = News & { came_with?: boolean };

/** Whether a file was sent together with the request. A request that a VA wrote down is not marked New, so its files are news. */
const cameWith = (file: { created_at: string; uploaded_by: string }, request: { created_at: string; created_by: string | null } | undefined): boolean => !!request && request.created_by === file.uploaded_by && Date.parse(file.created_at) - Date.parse(request.created_at) < TOGETHER_MS;

/** The files a User added to one request are one row, at the newest of them. The rows come newest first. */
export function onePerRequest(news: News[]): News[] {
  const files = (id: string | undefined) => news.filter((n) => n.kind === "file" && n.task_id === id);
  return news.flatMap((n) => {
    if (n.kind !== "file" || !n.task_id) return [n];
    const together = files(n.task_id);
    return together[0] !== n ? [] : [together.length > 1 ? { ...n, count: together.length, since: together[together.length - 1].at } : n];
  });
}

/** Writes down that a VA opened this place, now. */
export async function keepOpened(place: Place, id: string, viewer: Viewer, fail: Fail): Promise<void> {
  const res = await db().from("audit_log").insert({ actor_id: viewer.id, action: OPENED, object_type: place, object_id: id, detail: { role: viewer.role } });
  if (res.error) throw fail(res.error);
}
