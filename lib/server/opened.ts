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

/** What waits to be opened, by request. message is null on one that was cancelled. */
export function unopenedIn(said: Said[], acts: Act[], userId: string): Map<string, { message: Said | null; at: string }> {
  const found = new Map<string, { message: Said | null; at: string }>();
  const read = new Map<string, number>();
  const seenCancelled = new Set<string>();
  for (const { object_id: id, action, detail } of acts) {
    if (action !== OPENED) continue;
    read.set(id, Math.max(read.get(id) ?? 0, Date.parse(detail?.up_to ?? "") || 0));
    if (detail?.cancelled) seenCancelled.add(id);
  }
  const last = new Map<string, Said>();
  for (const m of said) if (m.sender_role !== "system" && !(Date.parse(m.created_at) <= Date.parse(last.get(m.task_id)?.created_at ?? ""))) last.set(m.task_id, m);
  for (const [id, m] of last) if (m.sender_role === "va" && m.created_at >= KNOWN_FROM && Date.parse(m.created_at) > (read.get(id) ?? 0)) found.set(id, { message: m, at: m.created_at });
  for (const a of acts) if (a.action === CANCELLED && a.actor_id !== userId && a.at >= KNOWN_FROM && !seenCancelled.has(a.object_id)) found.set(a.object_id, { message: null, at: a.at });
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
