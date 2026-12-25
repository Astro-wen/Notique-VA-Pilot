/**
 * What an admin answered on a conversation a VA could not settle. It is between staff: the User never gets it.
 * The audit log keeps it, and it counts until the conversation is escalated or submitted again.
 */
import { firstName } from "@/lib/client/who";
import { logRows, type LogRow } from "./needed";
import { db } from "./supabase";

export const ESCALATED = "event.escalate";
export const LEAD_ANSWER = "event.answer";
const SUBMITTED = "event.submit";

/** The answers that still count, by conversation. The rows come oldest first. */
export function answersIn(rows: Pick<LogRow, "object_id" | "actor_id" | "action" | "detail">[]): Map<string, { by: string; text: string }> {
  const last = new Map(rows.map((r) => [r.object_id, r]));
  return new Map(
    [...last.values()].flatMap((r) => {
      const text = (r.detail as { answer?: unknown } | null)?.answer;
      return r.action === LEAD_ANSWER && r.actor_id && typeof text === "string" ? [[r.object_id, { by: r.actor_id, text }] as const] : [];
    }),
  );
}

async function firstNames(ids: string[], fail: (error: unknown) => Error): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const res = await db().from("profiles").select("id,name").in("id", [...new Set(ids)]);
  if (res.error) throw fail(res.error);
  return new Map(((res.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, firstName(p.name) ?? p.name]));
}

/** The same, read for these conversations, with the first name of who answered. */
export async function leadAnswers(eventIds: string[], fail: (error: unknown) => Error): Promise<Map<string, { by: string; text: string }>> {
  if (eventIds.length === 0) return new Map();
  const found = answersIn(await logRows([ESCALATED, LEAD_ANSWER, SUBMITTED], eventIds, fail));
  const names = await firstNames([...found.values()].map((a) => a.by), fail);
  return new Map([...found].flatMap(([id, a]) => (names.has(a.by) ? [[id, { by: names.get(a.by) as string, text: a.text }] as const] : [])));
}

/** Who passed this conversation on last. */
export async function escalatedBy(eventId: string, fail: (error: unknown) => Error): Promise<{ id: string; name: string } | null> {
  const id = (await logRows([ESCALATED], [eventId], fail)).at(-1)?.actor_id;
  const name = id ? (await firstNames([id], fail)).get(id) : undefined;
  return id && name ? { id, name } : null;
}
