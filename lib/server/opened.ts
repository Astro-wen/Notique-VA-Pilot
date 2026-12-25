/**
 * What the assistant did on a request that the User has not opened since: a message that is the last word on it, or
 * that it was cancelled. Her home page shows it until she opens the request. The audit log keeps how far she had read.
 */
import { db } from "./supabase";
import type { Said } from "./unread";

/** The User opened a request with something new in it. */
export const OPENED = "task.opened";
const CANCELLED = "task.cancel";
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
  const parts: string[][] = [];
  // The ids travel in the address of the request, so a long list is read in parts.
  for (let i = 0; i < taskIds.length; i += 60) parts.push(taskIds.slice(i, i + 60));
  const read = await Promise.all(
    parts.map(async (ids) => {
      const [said, acts] = await Promise.all([
        db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).gte("created_at", KNOWN_FROM).order("created_at", { ascending: false }).limit(1000),
        db().from("audit_log").select("object_id,actor_id,action,at,detail").in("action", [OPENED, CANCELLED]).in("object_id", ids).order("at", { ascending: false }).limit(1000),
      ]);
      if (said.error || acts.error) throw fail(said.error ?? acts.error);
      return { said: said.data as Said[], acts: acts.data as Act[] };
    }),
  );
  return unopenedIn(read.flatMap((r) => r.said), read.flatMap((r) => r.acts), userId);
}

/* ---------- What she got no notice of ---------- */

/** What the assistant last gave her on a request, while nothing she did there since shows that she knows. */
export interface Given {
  kind: "delivered" | "question" | "message";
  at: string;
  /** Who wrote it. Null for finished work. */
  sender_id: string | null;
}

/** messages: the thread, oldest first. */
export function lastGiven(task: { status: string; delivered_at: string | null; agent_feedback: string | null }, messages: Pick<Said, "sender_id" | "sender_role" | "created_at">[]): Given | null {
  const last = messages.findLast((m) => m.sender_role !== "system");
  const said = last?.sender_role === "va" ? last : null;
  if (task.status === "delivered" && task.delivered_at && !(last && Date.parse(last.created_at) > Date.parse(task.delivered_at))) return task.agent_feedback ? null : { kind: "delivered", at: task.delivered_at, sender_id: null };
  if (!said || !["received", "in_progress", "waiting", "delivered"].includes(task.status)) return null;
  return { kind: task.status === "waiting" ? "question" : "message", at: said.created_at, sender_id: said.sender_id };
}

/** Whether she has opened the request since. What is from before openings were kept counts as opened, since nobody can say. */
export async function openedSince(taskId: string, at: string, fail: (error: unknown) => Error): Promise<boolean> {
  if (Date.parse(at) < Date.parse(KNOWN_FROM)) return true;
  const res = await db().from("audit_log").select("at").eq("action", OPENED).eq("object_id", taskId).gte("at", at).limit(1);
  if (res.error) throw fail(res.error);
  return (res.data ?? []).length > 0;
}
