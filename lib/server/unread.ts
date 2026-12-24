/**
 * What a User wrote on a ticket that no VA has seen yet. A message is new until a VA opens the ticket or writes on it.
 * The opening is kept in the audit log, with the last message that was on the screen, so one that arrives while the
 * ticket is being opened stays new. An admin who looks in clears it for the admin only.
 */
import type { NewMessage } from "@/lib/types";
import { db } from "./supabase";
import { cutWords } from "./work";

export const SEEN = "task.seen";

/** A line of a thread. The product's own lines play no part. */
export interface Said {
  id: string;
  task_id: string;
  /** Null for a User's reply that the VA wrote down. */
  sender_id: string | null;
  sender_role: string;
  body: string;
  created_at: string;
}

export interface Opened {
  object_id: string;
  actor_id: string | null;
  detail: { up_to?: string; role?: string } | null;
}

/** The first line of a message, cut at a whole word. */
export function firstWords(body: string, max = 140): string {
  const all = body.trim();
  const line = all.split("\n")[0].replace(/\s+/g, " ").trim();
  const cut = cutWords(line, max);
  const more = cut !== line || all.includes("\n");
  return more ? `${cut.replace(/[.,;:]+$/, "")}…` : cut;
}

/** The messages that are new for this viewer, by ticket, the oldest first. A ticket without any is left out. */
export function newIn(said: Said[], opened: Opened[], viewerId: string): Map<string, Said[]> {
  const known = new Map<string, number>();
  const upTo = (id: string, iso: string | undefined) => {
    const at = Date.parse(iso ?? "");
    if (at > (known.get(id) ?? 0)) known.set(id, at);
  };
  const byUser = (m: Said) => m.sender_role === "agent" && m.sender_id !== null;
  for (const o of opened) if (o.detail?.role === "va" || o.actor_id === viewerId) upTo(o.object_id, o.detail?.up_to);
  for (const m of said) if (m.sender_role !== "system" && !byUser(m)) upTo(m.task_id, m.created_at);
  const found = new Map<string, Said[]>();
  const oldest = [...said].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const m of oldest) if (byUser(m) && Date.parse(m.created_at) > (known.get(m.task_id) ?? 0)) found.set(m.task_id, [...(found.get(m.task_id) ?? []), m]);
  return found;
}

/** The new messages of one ticket as a row says them. */
export function asNew(messages: Said[] | undefined): NewMessage | null {
  if (!messages?.length) return null;
  const last = messages[messages.length - 1];
  return { since: messages[0].created_at, at: last.created_at, count: messages.length, text: firstWords(last.body) };
}

/** The same, read for these tickets. */
export async function newMessagesOn(taskIds: string[], viewerId: string, fail: (error: unknown) => Error): Promise<Map<string, Said[]>> {
  const parts: string[][] = [];
  // The ids travel in the address of the request, so a long list is read in parts.
  for (let i = 0; i < taskIds.length; i += 60) parts.push(taskIds.slice(i, i + 60));
  const read = await Promise.all(
    parts.map(async (ids) => {
      const [said, opened] = await Promise.all([
        db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).order("created_at", { ascending: false }).limit(1000),
        db().from("audit_log").select("object_id,actor_id,detail").eq("action", SEEN).in("object_id", ids).order("at", { ascending: false }).limit(1000),
      ]);
      if (said.error || opened.error) throw fail(said.error ?? opened.error);
      return { said: said.data as Said[], opened: opened.data as Opened[] };
    }),
  );
  return newIn(read.flatMap((r) => r.said), read.flatMap((r) => r.opened), viewerId);
}
