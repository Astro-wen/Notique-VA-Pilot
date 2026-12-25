/**
 * What two things on a ticket were made from, so it can be told when that has moved on since: the first draft was
 * written from a request, and the ETA was given for a day. Each is kept in the audit log at that moment and compared
 * with how it stands now. One from before this was kept says nothing.
 */
import type { LogRow } from "./needed";

/** The first draft was written, and from what. */
export const DRAFTED = "task.draft";

/** A request as the draft reads it. note is the sentence of the promise behind it. */
export interface Basis {
  title: string;
  description: string;
  day: string | null;
  note: string | null;
}

/** Whether the request says something else now than when the draft was written. A note that is gone changed nothing the draft could follow. */
export function requestChanged(then: Partial<Basis> | null | undefined, now: Basis): boolean {
  if (typeof then?.title !== "string" || typeof then.description !== "string") return false;
  const same = (a: string, b: string) => a.trim() === b.trim();
  return !same(then.title, now.title) || !same(then.description, now.description) || (then.day ?? null) !== now.day || (!!then.note && !!now.note && !same(then.note, now.note));
}

/** The tickets whose ETA was given before their day became what it is now. rows are the ETAs given, oldest first. Without a day now there is nothing the ETA could miss. */
export function olderEtas(rows: Pick<LogRow, "object_id" | "detail">[], days: Map<string, { day: string | null }>): Set<string> {
  const last = new Map(rows.map((r) => [r.object_id, r.detail]));
  return new Set([...last].filter(([id, d]) => d && "day" in d && !!days.get(id)?.day && d.day !== days.get(id)?.day).map(([id]) => id));
}
