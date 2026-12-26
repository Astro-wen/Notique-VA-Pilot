/**
 * Work that a later conversation may have made unnecessary. The ticket's own thread is the record: a line says which
 * conversation raised the doubt, and a later line, or an answer from the User, settles it. The lists and the ticket
 * read the same lines, so they always say the same.
 */
import { everyOf } from "./needed";
import { db } from "./supabase";

export interface ThreadLine {
  task_id: string;
  sender_role: string;
  body: string;
}

const RAISED = [/^"(.+)" may have changed this\./, /^A later conversation, "(.+)", may make this unnecessary\./];
/** The ticket followed a new promise, the VA found that it still stands, the conversation is gone, or the User said so. */
const SETTLED = [/^\S+ still needs this\.$/, /^After ".+": /, /^\S+ (?:checked|deleted|moved) ".+"(?: to another client)?\. This (?:is still needed|stands as it was)\.$/];

/** The conversation is checked again, and what its submit had cancelled is open meanwhile. See openAgain in rpc.ts. */
const AGAIN = /^\S+ is checking "(.+)" again\. This is open again\.$/;

export const doubtLine = (title: string) => `"${title}" may have changed this. Check it first.`;

export const keepLine = (name: string) => `${name.trim().split(/\s+/)[0] || "User"} still needs this.`;

/**
 * The conversation that put each ticket in doubt, by ticket. The lines come oldest first.
 * asking: only what the User is asked. A request that a conversation had settled is not asked about again because the VA opened that conversation again: its next submit settles it.
 */
export function doubtsIn(lines: ThreadLine[], asking = false): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of lines) {
    const by = line.sender_role === "system" ? RAISED.map((r) => r.exec(line.body)?.[1]).find(Boolean) : null;
    if (by) found.set(line.task_id, by);
    else if (asking && line.sender_role === "system" && found.has(line.task_id) && AGAIN.exec(line.body)?.[1] === found.get(line.task_id)) found.delete(line.task_id);
    // Whatever the User writes after it, they know.
    else if (line.sender_role === "agent" || (line.sender_role === "system" && SETTLED.some((r) => r.test(line.body)))) found.delete(line.task_id);
  }
  return found;
}

/** What the product and the Users wrote on these tickets, oldest first. */
const linesOn = (taskIds: string[]) => everyOf<ThreadLine>(taskIds, (ids) => db().from("task_messages").select("task_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["system", "agent"]).order("created_at", { ascending: true }).order("id"), (error) => error as Error).catch(() => []);

/** Of these tickets, the ones whose doubt the User settled herself, by "still needs this" or by writing. Her word stands. */
export async function keptByUser(taskIds: string[]): Promise<Set<string>> {
  const kept = new Set<string>();
  const raised = new Set<string>();
  for (const line of await linesOn(taskIds)) {
    if (line.sender_role === "system" && RAISED.some((r) => r.test(line.body))) { raised.add(line.task_id); kept.delete(line.task_id); }
    else if (raised.has(line.task_id) && (line.sender_role === "agent" || SETTLED[0].test(line.body))) kept.add(line.task_id);
  }
  return kept;
}

/** The same for open tickets, from their threads. A thread that cannot be read raises no doubt. */
export async function doubtsOn(taskIds: string[], asking = false): Promise<Map<string, string>> {
  return doubtsIn(await linesOn(taskIds), asking);
}
