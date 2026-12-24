/**
 * Work that a later conversation may have made unnecessary. The ticket's own thread is the record: a line says which
 * conversation raised the doubt, and a later line, or an answer from the User, settles it. The lists and the ticket
 * read the same lines, so they always say the same.
 */
import { db } from "./supabase";

export interface ThreadLine {
  task_id: string;
  sender_role: string;
  body: string;
}

const RAISED = [/^"(.+)" may have changed this\./, /^A later conversation, "(.+)", may make this unnecessary\./];
/** The ticket followed a new promise, the VA found that it still stands, or the User said so. */
const SETTLED = [/^\S+ still needs this\.$/, /^After ".+": /, /^\S+ checked ".+"\. This (?:is still needed|stands as it was)\.$/];

export const doubtLine = (title: string) => `"${title}" may have changed this. Check it first.`;

export const keepLine = (name: string) => `${name.trim().split(/\s+/)[0] || "User"} still needs this.`;

/** The conversation that put each ticket in doubt, by ticket. The lines come oldest first. */
export function doubtsIn(lines: ThreadLine[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of lines) {
    const by = line.sender_role === "system" ? RAISED.map((r) => r.exec(line.body)?.[1]).find(Boolean) : null;
    if (by) found.set(line.task_id, by);
    // Whatever the User writes after it, they know.
    else if (line.sender_role === "agent" || (line.sender_role === "system" && SETTLED.some((r) => r.test(line.body)))) found.delete(line.task_id);
  }
  return found;
}

/** Of these tickets, the ones whose doubt the User settled herself, by "still needs this" or by writing. Her word stands. */
export async function keptByUser(taskIds: string[]): Promise<Set<string>> {
  const kept = new Set<string>();
  if (taskIds.length === 0) return kept;
  const { data } = await db().from("task_messages").select("task_id,sender_role,body,created_at").in("task_id", taskIds).in("sender_role", ["system", "agent"]).order("created_at", { ascending: true }).limit(1000);
  const raised = new Set<string>();
  for (const line of (data ?? []) as ThreadLine[]) {
    if (line.sender_role === "system" && RAISED.some((r) => r.test(line.body))) { raised.add(line.task_id); kept.delete(line.task_id); }
    else if (raised.has(line.task_id) && (line.sender_role === "agent" || SETTLED[0].test(line.body))) kept.add(line.task_id);
  }
  return kept;
}

/** The same for open tickets, from their threads. A thread that cannot be read raises no doubt. */
export async function doubtsOn(taskIds: string[]): Promise<Map<string, string>> {
  const parts: string[][] = [];
  for (let i = 0; i < taskIds.length; i += 60) parts.push(taskIds.slice(i, i + 60));
  const read = await Promise.all(parts.map((ids) => db().from("task_messages").select("task_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["system", "agent"]).order("created_at", { ascending: true }).limit(1000)));
  return doubtsIn(read.flatMap((res) => (res.data ?? []) as ThreadLine[]));
}
