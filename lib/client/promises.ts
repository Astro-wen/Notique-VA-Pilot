/* A promise keeps its words when a price changes, or when another note of the client gives a day anew. The older one is marked in it as on its ticket, with the new one behind it. Nothing stored changes. */
import type { ChangedSince, Fact } from "@/lib/types";
import { amountParts, type AmountPart } from "./amounts";
import { toLocalInput } from "./format";

/**
 * The words of a promise with each older amount marked, by the rule and the changes that mark its ticket, and each day of
 * the very same thing that another note gives anew. Of the VA's and of newer notes only the checked ones count. Null when nothing is marked.
 */
export function promiseParts(promise: Pick<Fact, "statement" | "event_occurred_at">, changes: ChangedSince[], tz?: string | null): AmountPart[] | null {
  const counts = changes.filter((c) => c.checked || c.by_user).map(({ statement, before, at, by_user, promised_at }) => ({ statement, before, at, by_user, checked: true, promised_at }));
  const parts = amountParts(promise.statement, counts, [], promise.event_occurred_at ? toLocalInput(promise.event_occurred_at, tz).slice(0, 10) : undefined);
  // "Will call Dale about the home inspection on Tuesday, January 5": the call can be on that day, and it did not move.
  let front = "";
  const sure = parts.map((p) => { const own = p.now !== undefined && CALLS_ABOUT.test(front); front += p.text; return own ? { text: p.text } : p; });
  return sure.some((p) => p.now) ? sure : null;
}
const CALLS_ABOUT = /\bwill\s+(?:also\s+|then\s+)?(?:call|phone|ring|text|e-?mail|message|write|ask|tell|remind|talk|speak|check|update)\b[^.]*\babout\b[^.,;]*\bon\s+$/i;

/** The same with the day the promise itself had before marked as well. Its new day stands under it. */
export function withOldDay(statement: string, parts: AmountPart[] | null | undefined, old: { start: number; end: number } | null): AmountPart[] {
  let at = 0;
  return (parts ?? [{ text: statement }]).flatMap((part) => {
    const from = at;
    at += part.text.length;
    if (!old || part.now !== undefined || old.start < from || old.end > at) return [part];
    const [start, end] = [old.start - from, old.end - from];
    return [{ text: part.text.slice(0, start) }, { text: part.text.slice(start, end), now: "" }, { text: part.text.slice(end) }].filter((p) => p.text);
  });
}

/** The same for a promise that was moved by hand: now is its whole sentence with the day it has now. Null where the two differ in more than that day. */
export function withDayNow(statement: string, now: string, old: { start: number; end: number }, parts?: AmountPart[] | null): AmountPart[] | null {
  const [front, behind] = [statement.slice(0, old.start), statement.slice(old.end)];
  if (!now.startsWith(front) || !now.endsWith(behind)) return null;
  const day = now.slice(front.length, now.length - behind.length);
  return withOldDay(statement, parts, old).map((p) => (p.now === "" && p.text === statement.slice(old.start, old.end) ? { ...p, now: day } : p));
}

/** As plain text, with what stands now in the place of what is struck. */
export const asNow = (parts: AmountPart[]): string => parts.map((p) => p.now || p.text).join("");
