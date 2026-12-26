/**
 * What two things on a ticket were made from, so it can be told when that has moved on since: the first draft was
 * written from a request, and the ETA was given for a day. Each is kept in the audit log at that moment and compared
 * with how it stands now. One from before this was kept says nothing.
 */
import type { LogRow } from "./needed";
import { dayForm, withoutCorrection } from "./work";
import { datesInText } from "./worklist";

/** The first draft was written, or a VA wrote on it after the request had changed, and from what. */
export const DRAFTED = "task.draft";

/** A request as the draft reads it. note is the sentence of the promise behind it. */
export interface Basis {
  title: string;
  description: string;
  day: string | null;
  note: string | null;
}

/**
 * Whether the request says something else now than when the draft was written: its words, its day or its promise. The
 * line the product writes in front of a request is none of its words. A note that is gone changed nothing the draft
 * could follow.
 */
export function requestChanged(then: Partial<Basis> | null | undefined, now: Basis): boolean {
  if (typeof then?.title !== "string" || typeof then.description !== "string") return false;
  const same = (a: string, b: string) => a.trim() === b.trim();
  return !same(then.title, now.title) || !same(withoutCorrection(then.description), withoutCorrection(now.description)) || (then.day ?? null) !== now.day || (!!then.note && !!now.note && !same(then.note, now.note));
}

/** The tickets whose ETA was given before their day became what it is now. rows are the ETAs given, oldest first. Without a day now there is nothing the ETA could miss. */
export function olderEtas(rows: Pick<LogRow, "object_id" | "detail">[], days: Map<string, { day: string | null }>): Set<string> {
  const last = new Map(rows.map((r) => [r.object_id, r.detail]));
  return new Set([...last].filter(([id, d]) => d && "day" in d && !!days.get(id)?.day && d.day !== days.get(id)?.day).map(([id]) => id));
}

/* ---------- A day that moved in another note ---------- */

export interface DatedNote {
  id: string;
  section?: string;
  statement: string;
  follow_up_date: string | null;
  supersedes_id: string | null;
  created_at: string;
  /** It counts and no newer note took its place. */
  stands: boolean;
  /** A newer note took its place, and it was left open when that one was submitted: the VA had it unticked, or the User still needs it. */
  kept?: boolean;
  /** Nobody threw it out. */
  said?: boolean;
  /** It was accepted, and its conversation is submitted. */
  checked?: boolean;
  /** The User said something of it that the VA may not have settled yet. */
  waits?: boolean;
  /** The day somebody gave this promise by hand and it has now. */
  by_hand?: string;
}

/** One change: which days it had, and what it says now. of: the notes it is about. */
export interface DayMove {
  of: string[];
  from: string[];
  statement: string;
  /** The request whose own day somebody set by hand. */
  ticket?: { id: string; origin_fact_id: string | null };
}

export const daysIn = (n: { statement: string; follow_up_date?: string | null }, said: string): string[] => {
  const [year, month, day] = said.slice(0, 10).split("-").map(Number);
  const written = datesInText(n.statement, { year, month, day }).map((d) => new Date(d * 86400000).toISOString().slice(0, 10));
  return n.follow_up_date ? [n.follow_up_date, ...written] : written;
};

/** What was said of a day after `since`: by a newer note in place of an older one, or by the User in place of the old words. */
export function dayMoves(notes: DatedNote[], fixes: Map<string, { at: string; was?: { statement: string; follow_up_date?: string | null } }>, since: string): DayMove[] {
  const [known, from] = [new Map(notes.map((n) => [n.id, n])), Date.parse(since)];
  return notes.filter((n) => n.stands).flatMap((n) => {
    const now = daysIn(n, n.created_at);
    const fix = fixes.get(n.id);
    const [of, was] = [[n.id], fix?.was && Date.parse(fix.at) > from ? daysIn(fix.was, n.created_at) : []];
    // Of a day that moved twice, every older one is gone.
    for (let at: DatedNote | undefined = n; at?.supersedes_id && Date.parse(at.created_at) > from && !of.includes(at.supersedes_id); ) {
      of.push(at.supersedes_id);
      at = known.get(at.supersedes_id);
      if (at) was.push(...daysIn(at, at.created_at));
    }
    const gone = [...new Set(was)].filter((day) => !now.includes(day));
    return now.length && gone.length ? [{ of, from: gone, statement: n.statement }] : [];
  });
}

/** The moves whose old day this text still names. Not where another note that stands is about that day too: then the text may mean that one. */
export function stillNamed(text: string, moves: DayMove[], notes: DatedNote[]): DayMove[] {
  return moves.filter((m) => m.from.some((day) => dayForm(day).test(text) && !notes.some((n) => n.stands && !m.of.includes(n.id) && daysIn(n, n.created_at).includes(day))));
}
