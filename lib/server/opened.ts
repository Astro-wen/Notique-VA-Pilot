/**
 * What the assistant did on a request that the User has not opened since: a message that is the last word on it, or
 * that it was cancelled. Her home page shows it until she opens the request. The audit log keeps how far she had read.
 */
import { OPEN_WORK } from "@/lib/tickets";
import type { Task } from "@/lib/types";
import { inParts } from "./needed";
import { db } from "./supabase";
import { questionIn, type Said } from "./unread";

/** The User opened a request with something new in it. */
export const OPENED = "task.opened";
const CANCELLED = "task.cancel";
/** A VA opened a delivered request again. */
export const REOPENED = "task.reopen";
/** Openings are on record from this day on. Whether she saw what is older nobody can say, so it raises nothing. */
const KNOWN_FROM = "2026-12-25T00:00:00Z";

/** A line of the log about a request: one of the two above. */
export interface Act {
  object_id: string;
  actor_id: string | null;
  action: string;
  at: string;
  /** Of an opening. up_to: when the newest message on the screen was written. */
  detail: { up_to?: string | null; cancelled?: boolean } | null;
}

/** What waits to be opened, by request, with who wrote or cancelled it. message is null on one that was cancelled. */
function unopenedIn(said: Said[], acts: Act[], userId: string): Map<string, { message: Said | null; at: string; by: string | null }> {
  const found = new Map<string, { message: Said | null; at: string; by: string | null }>();
  const read = new Map<string, number>();
  const seenCancelled = new Set<string>();
  for (const { object_id: id, action, detail } of acts) {
    if (action !== OPENED) continue;
    read.set(id, Math.max(read.get(id) ?? 0, Date.parse(detail?.up_to ?? "") || 0));
    if (detail?.cancelled) seenCancelled.add(id);
  }
  const last = new Map<string, Said>();
  for (const m of said) if (m.sender_role !== "system" && !(Date.parse(m.created_at) <= Date.parse(last.get(m.task_id)?.created_at ?? ""))) last.set(m.task_id, m);
  for (const [id, m] of last) if (m.sender_role === "va" && m.created_at >= KNOWN_FROM && Date.parse(m.created_at) > (read.get(id) ?? 0)) found.set(id, { message: m, at: m.created_at, by: m.sender_id });
  for (const a of acts) if (a.action === CANCELLED && a.actor_id !== userId && a.at >= KNOWN_FROM && !seenCancelled.has(a.object_id)) found.set(a.object_id, { message: null, at: a.at, by: a.actor_id });
  return found;
}

/** The same, read for these requests. */
export async function unopenedOn(taskIds: string[], userId: string, fail: (error: unknown) => Error) {
  const read = await inParts(taskIds, 60, async (ids) => {
    const [said, acts] = await Promise.all([
      db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).gte("created_at", KNOWN_FROM).order("created_at", { ascending: false }).limit(1000),
      db().from("audit_log").select("object_id,actor_id,action,at,detail").in("action", [OPENED, CANCELLED]).in("object_id", ids).order("at", { ascending: false }).limit(1000),
    ]);
    if (said.error || acts.error) throw fail(said.error ?? acts.error);
    return [{ said: said.data as Said[], acts: acts.data as Act[] }];
  });
  return unopenedIn(read.flatMap((r) => r.said), read.flatMap((r) => r.acts), userId);
}

/* ---------- What she got no notice of ---------- */

/** What the assistant last gave her on a request, while nothing she did there since shows that she knows. */
export interface Given {
  kind: "delivered" | "question" | "message" | "cancelled" | "reopened";
  at: string;
  /** Who wrote it or did it, and for a question who asked it. Null for finished work. */
  sender_id: string | null;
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
  return task.status === "waiting" ? { kind: "question", at: said.created_at, sender_id: (questionIn(messages) ?? said).sender_id } : { kind: "message", at: said.created_at, sender_id: said.sender_id };
}

/** What the assistant last gave her on this request, or did with it: a VA who cancelled it or opened it again. */
export async function givenOn(task: Pick<Task, "id" | "agent_id" | "status" | "delivered_at" | "agent_feedback">, messages: Said[], fail: (error: unknown) => Error): Promise<Given | null> {
  if (!["cancelled", ...OPEN_WORK].includes(task.status)) return lastGiven(task, messages);
  const res = await db().from("audit_log").select("actor_id,action,at").in("action", [CANCELLED, REOPENED]).eq("object_id", task.id).neq("actor_id", task.agent_id).order("at", { ascending: false }).limit(1);
  if (res.error) throw fail(res.error);
  const [act] = (res.data ?? []) as { actor_id: string; action: string; at: string }[];
  return lastGiven(task, messages, act ? { kind: act.action === REOPENED ? "reopened" : "cancelled", at: act.at, sender_id: act.actor_id } : null);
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

/** When a VA first opened each of these tickets, and who, from the record of openings, which starts on December 25, 2026. An admin who looked is left out. */
export async function firstOpened(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, { at: string; by: string | null }>> {
  type Row = { object_id: string; actor_id: string | null; at: string };
  const rows = await inParts(taskIds, 60, async (ids) => {
    const res = await db().from("audit_log").select("object_id,actor_id,at").eq("action", "va.opened").eq("object_type", "task").eq("detail->>role", "va").in("object_id", ids).order("at", { ascending: true }).limit(1000);
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as Row[];
  });
  const first = new Map<string, { at: string; by: string | null }>();
  for (const r of rows) if (!first.has(r.object_id)) first.set(r.object_id, { at: r.at, by: r.actor_id });
  return first;
}
