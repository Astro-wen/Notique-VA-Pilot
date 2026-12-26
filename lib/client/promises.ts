/* A promise keeps its words when a price changes, or when the User corrects a day on another note of the client. The
   older one is marked in it as on its ticket, with the new one behind it. Nothing stored changes. */
import type { ChangedSince, Fact } from "@/lib/types";
import { amountParts, type AmountPart } from "./amounts";
import { toLocalInput } from "./format";

/**
 * The words of a promise with each older amount marked, by the rule and the changes that mark its ticket, and each day that
 * the User corrected on another note. Of the VA's and of newer notes only the amounts count here, and only checked ones. Null when nothing is marked.
 */
export function promiseParts(promise: Pick<Fact, "statement" | "event_occurred_at">, changes: ChangedSince[], tz?: string | null): AmountPart[] | null {
  const counts = changes.filter((c) => c.checked || c.by_user).map(({ statement, before, at, by_user, promised_at }) => ({ statement, before, at, by_user, checked: by_user, promised_at }));
  const parts = amountParts(promise.statement, counts, [], promise.event_occurred_at ? toLocalInput(promise.event_occurred_at, tz).slice(0, 10) : undefined);
  return parts.some((p) => p.now) ? parts : null;
}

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

/** As plain text, with what stands now in the place of what is struck. */
export const asNow = (parts: AmountPart[]): string => parts.map((p) => p.now || p.text).join("");
