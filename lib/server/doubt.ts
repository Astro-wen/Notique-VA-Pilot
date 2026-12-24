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
/** The ticket followed a new promise, or the VA found that it still stands. */
const SETTLED = [/^After ".+": /, /^\S+ checked ".+"\. This (?:is still needed|stands as it was)\.$/];

export const doubtLine = (title: string) => `"${title}" may have changed this. Check it first.`;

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

/** The same for open tickets, from their threads. A thread that cannot be read raises no doubt. */
export async function doubtsOn(taskIds: string[]): Promise<Map<string, string>> {
  const parts: string[][] = [];
  for (let i = 0; i < taskIds.length; i += 60) parts.push(taskIds.slice(i, i + 60));
  const read = await Promise.all(parts.map((ids) => db().from("task_messages").select("task_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["system", "agent"]).order("created_at", { ascending: true }).limit(1000)));
  return doubtsIn(read.flatMap((res) => (res.data ?? []) as ThreadLine[]));
}
