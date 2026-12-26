/* A promise keeps its words when the User corrects a price or a day on another note of the client. The older one is
   marked in it as on a ticket, with the new one behind it. Nothing stored changes. */
import type { Fact } from "@/lib/types";
import { amountParts, type AmountPart } from "./amounts";
import { toLocalInput } from "./format";

type Note = Pick<Fact, "section" | "statement"> & Partial<Pick<Fact, "id" | "created_at" | "event_occurred_at" | "corrected_from" | "corrected_at" | "answer">>;

/** The words of a promise with the figures marked that the User corrected on another of these notes, after the promise was read. A correction the VA has not settled yet marks too, as on a ticket. Null when there are none, and for any other note. */
export function correctedParts(promise: Note, notes: Note[], tz?: string | null): AmountPart[] | null {
  if (promise.section !== "next_steps") return null;
  const changes = notes.filter((n) => n.id !== promise.id).flatMap((n) => {
    const waits = n.answer?.not_right === "words" ? n.answer : null;
    const [statement, at] = waits ? [waits.text, waits.at] : [n.statement, n.corrected_at];
    if (!at || !promise.created_at || Date.parse(at) <= Date.parse(promise.created_at)) return [];
    return [n.corrected_from, waits ? n.statement : null].flatMap((before) => (before ? [{ statement, before, at, checked: true, by_user: true }] : []));
  });
  if (!changes.length) return null;
  const parts = amountParts(promise.statement, changes, [], promise.event_occurred_at ? toLocalInput(promise.event_occurred_at, tz).slice(0, 10) : undefined);
  return parts.some((p) => p.now) ? parts : null;
}

/** The same with the day the promise itself had before marked as well. Its new day stands under it. */
export function withOldDay(statement: string, parts: AmountPart[] | null, old: { start: number; end: number } | null): AmountPart[] {
  let at = 0;
  return (parts ?? [{ text: statement }]).flatMap((part) => {
    const from = at;
    at += part.text.length;
    if (!old || part.now !== undefined || old.start < from || old.end > at) return [part];
    const [start, end] = [old.start - from, old.end - from];
    return [{ text: part.text.slice(0, start) }, { text: part.text.slice(start, end), now: "" }, { text: part.text.slice(end) }].filter((p) => p.text);
  });
}

/** As plain text: "$450,000 (now $440,000)". */
export const inBrackets = (parts: AmountPart[]): string => parts.map((p) => (p.now ? `${p.text} (now ${p.now})` : p.text)).join("");
