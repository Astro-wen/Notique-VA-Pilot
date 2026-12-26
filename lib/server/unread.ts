/**
 * What a User wrote on a ticket that waits for a VA (DATES-8 B). It waits until a VA replies on the ticket, changes its
 * ETA or its day, delivers it, or says that no reply is needed. Looking at it clears nothing. Each of these clears only
 * what the VA had on the screen, so one that arrived a moment before stays. The audit log keeps how far that was.
 */
import { stillAsked } from "@/lib/lastWord";
import type { NewMessage } from "@/lib/types";
import { everyOf } from "./needed";
import { db } from "./supabase";
import { cutWords } from "./work";

export { askerIn, questionIn } from "@/lib/lastWord";

/** A reply (then message is its id), a changed day, or "No reply needed". */
export const ANSWERED = "task.answered";
/** A message that was sent with "Ask and wait" (then message is its id). */
export const ASKED = "task.ask";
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
  /** Sent as a question that has no answer yet. Only withAsks fills it in. */
  asks?: boolean;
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
  return { at: last.created_at, count: messages.length, text: firstWords(last.body) };
}

/** The same, read for these tickets. */
export async function newMessagesOn(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, Said[]>> {
  const [said, answered] = await Promise.all([
    everyOf<Said>(taskIds, (ids) => db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).order("created_at").order("id"), fail),
    everyOf<Answered>(taskIds, (ids) => db().from("audit_log").select("object_id,at,detail").in("action", ACTS).in("object_id", ids).order("at").order("id"), fail),
  ]);
  return newIn(said, answered);
}

/** The same messages, with a mark on each one that was sent as a question. What the User added to the request since answers it, as her words do. */
export async function withAsks<T extends { id: string; task_id: string; sender_role: string; created_at: string }>(said: T[], fail: (error: unknown) => Error): Promise<(T & { asks?: boolean })[]> {
  const taskIds = [...new Set(said.filter((m) => m.sender_role === "va").map((m) => m.task_id))];
  const asks = await everyOf<{ object_id: string; detail: { message?: string } | null }>(taskIds, (ids) => db().from("audit_log").select("object_id,detail").eq("action", ASKED).in("object_id", ids).order("id"), fail);
  if (asks.length === 0) return said;
  const added = await everyOf<{ task_id: string; created_at: string }>([...new Set(asks.map((a) => a.object_id))], (ids) => db().from("files").select("task_id,created_at").eq("kind", "attachment").in("task_id", ids).order("id"), fail);
  const asked = new Set(asks.map((a) => a.detail?.message));
  return said.map((m) => (asked.has(m.id) && !added.some((f) => f.task_id === m.task_id && Date.parse(f.created_at) > Date.parse(m.created_at)) ? { ...m, asks: true } : m));
}

/**
 * Tickets as the User has them: one with a question that still waits for her is waiting, also when the timer took it out of
 * that state. Only the VA's own screens tell the two apart.
 */
export async function asWaiting<T extends { id: string; status: string }>(tasks: T[], fail: (error: unknown) => Error): Promise<T[]> {
  const going = tasks.filter((t) => ["received", "in_progress"].includes(t.status)).map((t) => t.id);
  const asks = await everyOf<{ object_id: string }>(going, (ids) => db().from("audit_log").select("object_id").eq("action", ASKED).in("object_id", ids).order("id"), fail);
  if (asks.length === 0) return tasks;
  const said = await withAsks(await everyOf<Omit<Said, "body">>([...new Set(asks.map((a) => a.object_id))], (ids) => db().from("task_messages").select("id,task_id,sender_id,sender_role,created_at").in("task_id", ids).in("sender_role", ["agent", "va"]).order("created_at").order("id"), fail), fail);
  const waits = new Set(asks.map((a) => a.object_id).filter((id) => stillAsked(said.filter((m) => m.task_id === id))));
  return tasks.map((t) => (waits.has(t.id) ? { ...t, status: "waiting" } : t));
}
