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
  created_at?: string;
}

const RAISED = [/^"(.+)" may have changed this\./, /^A later conversation, "(.+)", may make this unnecessary\./];
/** The ticket followed a new promise, the VA found that it still stands, the conversation is gone, or the User said so. The lines that begin with "This is" or "This stands" are older. */
const SETTLED = [/^\S+ still needs this\.$/, /^After ".+": /, /^\S+ (?:checked|deleted|moved) ".+"(?: to another client)?\. (?:This (?:request )?is still needed|The request has not changed|This stands as it was)\.$/];

/** The conversation is checked again, and what its submit had cancelled is open meanwhile. See openAgain in rpc.ts. */
const AGAIN = /^\S+ is checking "(.+)" again\. This (?:request )?is open again\.$/;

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
const linesOn = (taskIds: string[], fail: (error: unknown) => Error = (error) => error as Error) => everyOf<ThreadLine>(taskIds, (ids) => db().from("task_messages").select("task_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["system", "agent"]).order("created_at", { ascending: true }).order("id"), fail);

/** What the User did last about a doubt, and when. said: she tapped "Still need it", and did not only write something. */
export interface Kept {
  at: string;
  said: boolean;
}

/**
 * Of these tickets, the ones whose doubt the User settled herself, by "still needs this" or by writing. Her word stands
 * until another conversation raises a new doubt. title: what she answered about this conversation stands also then.
 */
export function keptIn(lines: ThreadLine[], title?: string): Map<string, Kept> {
  const kept = new Map<string, Kept>();
  const raised = new Map<string, Set<string>>();
  for (const line of lines) {
    const by = line.sender_role === "system" ? RAISED.map((r) => r.exec(line.body)?.[1]).find(Boolean) : null;
    const said = line.sender_role === "system" && SETTLED[0].test(line.body);
    const doubts = raised.get(line.task_id);
    if (by) {
      raised.set(line.task_id, new Set([...(doubts ?? []), by]));
      if (!title || by === title || !doubts?.has(title)) kept.delete(line.task_id);
    } else if (doubts && (said || line.sender_role === "agent")) kept.set(line.task_id, { at: line.created_at ?? "", said: said || !!kept.get(line.task_id)?.said });
  }
  return kept;
}

/** The same from their threads. A thread that cannot be read stops what asks: nothing is cancelled past her answer. */
export async function keptByUser(taskIds: string[], fail: (error: unknown) => Error, title?: string): Promise<Map<string, Kept>> {
  return keptIn(await linesOn(taskIds, fail), title);
}

/** The same for open tickets, from their threads. A thread that cannot be read raises no doubt. */
export async function doubtsOn(taskIds: string[], asking = false): Promise<Map<string, string>> {
  return doubtsIn(await linesOn(taskIds).catch(() => []), asking);
}
