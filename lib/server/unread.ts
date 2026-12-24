/**
 * What a User wrote on a ticket that waits for a VA (DATES-8 B). It waits until a VA replies on the ticket, changes its
 * ETA or its day, delivers it, or says that no reply is needed. Looking at it clears nothing. Each of these clears only
 * what the VA had on the screen, so one that arrived a moment before stays. The audit log keeps how far that was.
 */
import type { NewMessage } from "@/lib/types";
import { db } from "./supabase";
import { cutWords } from "./work";

/** A reply (then message is its id), a changed day, or "No reply needed". */
export const ANSWERED = "task.answered";
const ACTS = [ANSWERED, "task.eta", "task.deliver"];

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

/** What a VA did about the messages of a ticket. */
export interface Answered {
  object_id: string;
  at: string;
  /** up_to: when the newest message on the screen was written, null when there was none. Without it everything written before counts. */
  detail: { up_to?: string | null; message?: string } | null;
}

/** The first line of a message, cut at a whole word. */
export function firstWords(body: string, max = 140): string {
  const all = body.trim();
  const line = all.split("\n")[0].replace(/\s+/g, " ").trim();
  const cut = cutWords(line, max);
  const more = cut !== line || all.includes("\n");
  return more ? `${cut.replace(/[.,;:]+$/, "")}…` : cut;
}

/** The messages that wait, by ticket, the oldest first. A ticket without any is left out. */
export function newIn(said: Said[], answered: Answered[]): Map<string, Said[]> {
  const known = new Map<string, number>();
  const upTo = (id: string, iso: string | null | undefined) => {
    const at = Date.parse(iso ?? "");
    if (at > (known.get(id) ?? 0)) known.set(id, at);
  };
  const byUser = (m: Said) => m.sender_role === "agent" && m.sender_id !== null;
  const shown = (a: Answered) => (a.detail?.up_to === undefined ? a.at : a.detail.up_to);
  // A reply counts once it is in the thread. What the VA wrote down for the User is one too.
  const replies = new Map(answered.flatMap((a) => (a.detail?.message ? [[a.detail.message, shown(a)] as const] : [])));
  for (const a of answered) if (!a.detail?.message) upTo(a.object_id, shown(a));
  for (const m of said) if (m.sender_role !== "system" && !byUser(m)) upTo(m.task_id, replies.has(m.id) ? replies.get(m.id) : m.created_at);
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
export async function newMessagesOn(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, Said[]>> {
  const parts: string[][] = [];
  // The ids travel in the address of the request, so a long list is read in parts.
  for (let i = 0; i < taskIds.length; i += 60) parts.push(taskIds.slice(i, i + 60));
  const read = await Promise.all(
    parts.map(async (ids) => {
      const [said, answered] = await Promise.all([
        db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).order("created_at", { ascending: false }).limit(1000),
        db().from("audit_log").select("object_id,at,detail").in("action", ACTS).in("object_id", ids).order("at", { ascending: false }).limit(1000),
      ]);
      if (said.error || answered.error) throw fail(said.error ?? answered.error);
      return { said: said.data as Said[], answered: answered.data as Answered[] };
    }),
  );
  return newIn(read.flatMap((r) => r.said), read.flatMap((r) => r.answered));
}

/** The question a ticket waits on: what the VA asked last since the User wrote. */
export function questionIn(said: Said[]): Said | null {
  const newest = [...said].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const hers = newest.findIndex((m) => m.sender_role === "agent");
  const open = (hers === -1 ? newest : newest.slice(0, hers)).filter((m) => m.sender_role === "va");
  return open.find((m) => m.body.includes("?")) ?? open[0] ?? null;
}
