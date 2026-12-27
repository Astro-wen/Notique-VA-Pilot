/**
 * What the assistant did on a request that the User has not opened since: a message that is the last word on it, that it
 * was cancelled, or that delivered work was taken back. Her home page shows it until she opens the request. The audit log keeps how far she had read.
 */
import { stillAsked } from "@/lib/lastWord";
import { OPEN_WORK } from "@/lib/tickets";
import type { Task } from "@/lib/types";
import { NEEDED_BY, everyOf, logRows } from "./needed";
import { db } from "./supabase";
import { askerIn, type Said } from "./unread";

/** The User opened a request with something new in it. */
export const OPENED = "task.opened";
/** Somebody cancelled a request. before: the state it had. reason: what a VA wrote to its User about it. */
export const CANCELLED = "task.cancel";
/** A VA opened a delivered or a cancelled request again. */
export const REOPENED = "task.reopen";
/** A VA removed a delivered file from a request that is open again. */
export const TAKEN_BACK = "file.take_back";
/** Openings are on record from this day on. Whether she saw what is older nobody can say, so it raises nothing. */
export const KNOWN_FROM = "2026-12-25T00:00:00Z";

/** A line of the log about a request: one of the four above. */
export interface Act {
  object_id: string;
  actor_id: string | null;
  action: string;
  at: string;
  /** Of an opening. up_to: when the newest message on the screen was written. */
  detail: { up_to?: string | null; cancelled?: boolean } | null;
}

type Unopened = { message: Said | null; taken?: true; at: string; by: string | null };
/** What waits to be opened, by request, with who wrote, cancelled it or took work back. message is null on one that was cancelled and where work was taken back, which says so with taken. */
function unopenedIn(said: Said[], acts: Act[], userId: string): Map<string, Unopened> {
  const found = new Map<string, Unopened>();
  // Work that was taken back counts from the moment she last looked, whatever else she had read.
  const taken = new Map<string, Act>();
  const looked = new Map<string, number>();
  const read = new Map<string, number>();
  // The last cancelling and the last look at a cancelled request. One that was opened again since is no news.
  const off = new Map<string, Act>();
  const back = new Map<string, number>();
  const seenCancelled = new Map<string, number>();
  const later = (at: Map<string, number>, a: Act) => at.set(a.object_id, Math.max(at.get(a.object_id) ?? 0, Date.parse(a.at)));
  for (const a of acts) {
    const { object_id: id, action, detail } = a;
    if (action === CANCELLED && !(Date.parse(a.at) <= Date.parse(off.get(id)?.at ?? ""))) off.set(id, a);
    if (action === REOPENED) later(back, a);
    if (action === TAKEN_BACK && !(Date.parse(a.at) <= Date.parse(taken.get(id)?.at ?? ""))) taken.set(id, a);
    if (action !== OPENED) continue;
    later(looked, a);
    read.set(id, Math.max(read.get(id) ?? 0, Date.parse(detail?.up_to ?? "") || 0));
    if (detail?.cancelled) later(seenCancelled, a);
  }
  const last = new Map<string, Said>();
  for (const m of said) if (m.sender_role !== "system" && !(Date.parse(m.created_at) <= Date.parse(last.get(m.task_id)?.created_at ?? ""))) last.set(m.task_id, m);
  for (const [id, a] of taken) if (a.at >= KNOWN_FROM && Date.parse(a.at) > (looked.get(id) ?? 0)) found.set(id, { message: null, taken: true, at: a.at, by: a.actor_id });
  // Words from before the work was opened again say less than that it was taken back. What was written after that is news of its own.
  const beforeTaken = (id: string, m: Said) => {
    const [from, to] = [Date.parse(m.created_at), Date.parse(found.get(id)?.at ?? "")];
    return to > from && acts.some((a) => a.action === REOPENED && a.object_id === id && Date.parse(a.at) > from && Date.parse(a.at) <= to);
  };
  for (const [id, m] of last) if (m.sender_role === "va" && m.created_at >= KNOWN_FROM && Date.parse(m.created_at) > (read.get(id) ?? 0) && !beforeTaken(id, m)) found.set(id, { message: m, at: m.created_at, by: m.sender_id });
  for (const [id, a] of off) if (a.actor_id !== userId && a.at >= KNOWN_FROM && Date.parse(a.at) > Math.max(seenCancelled.get(id) ?? 0, back.get(id) ?? 0)) found.set(id, { message: null, at: a.at, by: a.actor_id });
  return found;
}

/** The same, read for these requests. */
export async function unopenedOn(taskIds: string[], userId: string, fail: (error: unknown) => Error) {
  const [said, acts] = await Promise.all([
    everyOf<Said>(taskIds, (ids) => db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).gte("created_at", KNOWN_FROM).order("created_at", { ascending: false }).order("id"), fail),
    everyOf<Act>(taskIds, (ids) => db().from("audit_log").select("object_id,actor_id,action,at,detail").in("action", [OPENED, CANCELLED, REOPENED, TAKEN_BACK]).in("object_id", ids).order("at", { ascending: false }).order("id", { ascending: false }), fail),
  ]);
  return unopenedIn(said, acts, userId);
}

/* ---------- What she got no notice of ---------- */

/** What the assistant last gave her on a request, while nothing she did there since shows that she knows. */
export interface Given {
  kind: "delivered" | "question" | "message" | "cancelled" | "reopened";
  at: string;
  /** Who wrote it or did it, and for a question who asked it. Null for finished work. */
  sender_id: string | null;
  /** Of a cancelled one: why. */
  reason?: string;
}

/** messages: the thread, oldest first. act: that a VA cancelled the request or opened it again, the last of these. */
export function lastGiven(task: { status: string; delivered_at: string | null; agent_feedback: string | null }, messages: Said[], act: Given | null = null): Given | null {
  const last = messages.findLast((m) => m.sender_role !== "system");
  const said = last?.sender_role === "va" ? last : null;
  if (task.status === "cancelled") return act?.kind === "cancelled" ? act : null;
  if (task.status === "delivered" && task.delivered_at && !(last && Date.parse(last.created_at) > Date.parse(task.delivered_at))) return task.agent_feedback ? null : { kind: "delivered", at: task.delivered_at, sender_id: null };
  if (!["received", "in_progress", "waiting", "delivered"].includes(task.status)) return null;
  if (act?.kind === "reopened" && !(last && Date.parse(last.created_at) > Date.parse(act.at))) return act;
  if (!said) return null;
  return task.status === "waiting" || (task.status !== "delivered" && stillAsked(messages)) ? { kind: "question", at: said.created_at, sender_id: (askerIn(messages) ?? said).sender_id } : { kind: "message", at: said.created_at, sender_id: said.sender_id };
}

/** What the assistant last gave her on this request, or did with it: a VA who cancelled it or opened it again. */
export async function givenOn(task: Pick<Task, "id" | "agent_id" | "status" | "delivered_at" | "agent_feedback"> & { assigned_at?: string | null }, messages: Said[], fail: (error: unknown) => Error): Promise<Given | null> {
  if (!["cancelled", ...OPEN_WORK].includes(task.status)) return lastGiven(task, messages);
  // A suggestion that was taken back. The User never sent it, so there is nothing to say about it.
  if (task.status === "cancelled" && task.assigned_at === null) return null;
  const res = await db().from("audit_log").select("actor_id,action,at,detail").in("action", [CANCELLED, REOPENED]).eq("object_id", task.id).neq("actor_id", task.agent_id).order("at", { ascending: false }).limit(1);
  if (res.error) throw fail(res.error);
  const [act] = (res.data ?? []) as { actor_id: string; action: string; at: string; detail: { reason?: string } | null }[];
  return lastGiven(task, messages, act ? { kind: act.action === REOPENED ? "reopened" : "cancelled", at: act.at, sender_id: act.actor_id, ...(act.detail?.reason ? { reason: act.detail.reason } : {}) } : null);
}

/**
 * When a VA or an admin cancelled this ticket, and the state it had. Null when it is not cancelled, when its User did it,
 * or when it went with its note: that one comes back with the note.
 */
export async function calledOff(task: Pick<Task, "id" | "agent_id" | "status" | "eta" | "assigned_at">, fail: (error: unknown) => Error): Promise<{ at: string; before: string } | null> {
  if (task.status !== "cancelled") return null;
  const res = await db().from("audit_log").select("actor_id,action,at,detail").in("action", [CANCELLED, REOPENED, "task.withdraw"]).eq("object_id", task.id).order("at", { ascending: false }).limit(1);
  if (res.error) throw fail(res.error);
  const [act] = (res.data ?? []) as { actor_id: string | null; action: string; at: string; detail: { before?: string } | null }[];
  if (act?.action !== CANCELLED || act.actor_id === task.agent_id) return null;
  // Cancelled before the state was kept.
  return { at: act.at, before: act.detail?.before ?? (task.assigned_at === null ? "suggested" : task.eta ? "in_progress" : "received") };
}

/**
 * When she first opened the request since then. Null when she has not. at is null when it counts as opened and nobody
 * can say when: it is from before openings were kept, or the VA added for her what answers it.
 */
export async function openedSince(task: Pick<Task, "id" | "agent_id">, at: string, fail: (error: unknown) => Error): Promise<{ at: string | null } | null> {
  if (Date.parse(at) < Date.parse(KNOWN_FROM)) return { at: null };
  const res = await db().from("audit_log").select("actor_id,at").eq("action", OPENED).eq("object_id", task.id).gte("at", at).order("at", { ascending: true }).limit(50);
  if (res.error) throw fail(res.error);
  const rows = (res.data ?? []) as { actor_id: string | null; at: string }[];
  return rows.length ? { at: rows.find((r) => r.actor_id === task.agent_id)?.at ?? null } : null;
}

/** Somebody changed the name or the details of a request. */
export const EDITED = "task.edit";

/**
 * When each of these requests last changed for whoever works on it, in milliseconds: what the User or the product wrote
 * on it, its day, its hour, its words, and a file that was added. Zero for one that is as it was sent.
 */
export async function lastChanged(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, number>> {
  type Row = { task_id: string; created_at: string };
  const [said, acts, files] = await Promise.all([
    everyOf<Row>(taskIds, (ids) => db().from("task_messages").select("task_id,created_at").in("task_id", ids).in("sender_role", ["agent", "system"]).order("id"), fail),
    logRows([EDITED, NEEDED_BY, "task.follow"], taskIds, fail),
    everyOf<Row>(taskIds, (ids) => db().from("files").select("task_id,created_at").in("task_id", ids).eq("kind", "attachment").order("id"), fail),
  ]);
  const read = [...acts.map((r) => [r.object_id, r.at] as const), ...[...said, ...files].map((r) => [r.task_id, r.created_at] as const)];
  const last = new Map(taskIds.map((id) => [id, 0]));
  for (const [id, at] of read) last.set(id, Math.max(last.get(id) ?? 0, Date.parse(at)));
  return last;
}

/**
 * When a VA first opened each of these tickets, and who, from the record of openings, which starts on December 25, 2026.
 * An admin who looked is left out. by: only an opening by one of these counts. after: only one later than this, by ticket, in milliseconds.
 */
export async function firstOpened(taskIds: string[], fail: (error: unknown) => Error, by?: Set<string>, after?: Map<string, number>): Promise<Map<string, { at: string; by: string | null }>> {
  type Row = { object_id: string; actor_id: string | null; at: string };
  const rows = await everyOf<Row>(taskIds, (ids) => db().from("audit_log").select("object_id,actor_id,at").eq("action", "va.opened").eq("object_type", "task").eq("detail->>role", "va").in("object_id", ids).order("at", { ascending: true }).order("id"), fail);
  const first = new Map<string, { at: string; by: string | null }>();
  for (const r of rows) if (!first.has(r.object_id) && (!by || by.has(r.actor_id ?? "")) && Date.parse(r.at) > (after?.get(r.object_id) ?? 0)) first.set(r.object_id, { at: r.at, by: r.actor_id });
  return first;
}
