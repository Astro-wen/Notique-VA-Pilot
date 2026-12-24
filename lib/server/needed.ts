/**
 * The day a ticket is wanted by. Two things can give it: the note the ticket was opened from (a promise to a client, or
 * something the User asked for in a note), and a day somebody set on the ticket itself. That second one has no column.
 * It is kept in the audit log like the first ETA, and the newest entry counts.
 */
import { db } from "./supabase";
import { isRequest, promisedDay, type TicketNote } from "./worklist";

export interface TicketDay {
  /** YYYY-MM-DD, or null when nobody named one. */
  day: string | null;
  /** The day is when the User needs it. False for a day promised to a client. */
  request: boolean;
}

export const NEEDED_BY = "task.needed_by";

interface NeededRow {
  object_id: string;
  at: string;
  detail: { needed_by?: string | null; follows_note?: boolean } | null;
}

/** What a day set on the ticket makes of the day its note gives. set is undefined when nobody set one. */
export function ticketDay(note: TicketNote | null | undefined, set: string | null | undefined): TicketDay {
  if (set === undefined) return { day: promisedDay(note), request: isRequest(note) };
  const promise = note?.section === "next_steps" && !isRequest(note) && note.verdict !== "declined";
  return { day: set, request: isRequest(note) || (set !== null && !promise) };
}

/** The days set on these tickets themselves, by ticket. Null means that the day was taken away. */
export async function daysSet(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, string | null>> {
  return new Map([...(await daysSetAt(taskIds, fail))].map(([id, set]) => [id, set.day]));
}

/** The same with when each of them was set. */
export async function daysSetAt(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, { day: string | null; at: string }>> {
  const found = new Map<string, { day: string | null; at: string }>();
  // The ids travel in the address of the request, so a long list is read in parts.
  for (let i = 0; i < taskIds.length; i += 150) {
    const res = await db().from("audit_log").select("object_id,detail,at").eq("action", NEEDED_BY).in("object_id", taskIds.slice(i, i + 150)).order("at", { ascending: false }).limit(1000);
    if (res.error) throw fail(res.error);
    const seen = new Set<string>();
    for (const r of (res.data ?? []) as NeededRow[]) {
      if (seen.has(r.object_id)) continue;
      seen.add(r.object_id);
      if (!r.detail?.follows_note) found.set(r.object_id, { day: r.detail?.needed_by ?? null, at: r.at });
    }
  }
  return found;
}
