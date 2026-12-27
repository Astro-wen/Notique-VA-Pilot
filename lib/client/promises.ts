/* A promise keeps its words when a price changes, or when another note of the client gives a day anew. The older one is marked in it as on its ticket, with the new one behind it. Nothing stored changes. */
import type { ChangedSince, Fact } from "@/lib/types";
import { amountParts, type AmountPart } from "./amounts";
import { saidDays } from "./figures";
import { toLocalInput } from "./format";

/**
 * The words of a promise with each older amount marked, by the rule and the changes that mark its ticket, and each day of
 * the very same thing that another note gives anew. Of the VA's and of newer notes only the checked ones count. Null when nothing is marked.
 */
export function promiseParts(promise: Pick<Fact, "statement" | "event_occurred_at">, changes: ChangedSince[], tz?: string | null): AmountPart[] | null {
  const counts = changes.filter((c) => c.checked || c.by_user).map(({ statement, before, at, by_user, promised_at }) => ({ statement, before, at, by_user, checked: true, promised_at }));
  const parts = amountParts(promise.statement, counts, [], promise.event_occurred_at ? toLocalInput(promise.event_occurred_at, tz).slice(0, 10) : undefined);
  // "Will call Dale about the home inspection on Tuesday, January 5": the call can be on that day, and it did not move.
  // "Will meet the roofer for the inspection on": a change that names no roofer may be of another visit. "For the final walkthrough" says which one it is.
  const trade = /\b(?:inspector|appraiser|photographer|home\s+inspection)\b|\b(?:at|during|before|after)\s+(?:the\s+)?inspection\b/i.test(promise.statement) ? undefined : MEETS_A_TRADE.exec(promise.statement)?.slice(1).find((x) => x)?.toLowerCase().replace(/(?:er|ian)$/, "");
  const another = !!trade && /\b(?:the|an?|this|that|our|your|his|her|their|for|and)\s+inspection\b/i.test(promise.statement) && !counts.some((c) => `${c.before ?? ""} ${c.statement}`.toLowerCase().includes(trade));
  let front = "";
  const sure = parts.map((p) => { const own = p.now !== undefined && (CALLS_ABOUT.test(front) || (another && !p.text.includes("$"))); front += p.text; return own ? { text: p.text } : p; });
  return sure.some((p) => p.now) ? sure : null;
}
/** The trade stands right behind the verb: "will meet Connie and her contractor at the inspection" is about the inspection itself. */
const TRADE = "(roofer|plumber|electrician|chimney\\s+sweep|exterminator|contractor|handyman)";
const MEETS_A_TRADE = new RegExp(`\\bwill\\s+(?:also\\s+)?(?:(?:meet|be\\s+(?:there|home|at\\s+the\\s+(?:house|home))\\s+(?:with|for))\\s+(?:the|an?|his|her|their)\\s+${TRADE}s?(?!['\u2019\\w])|let\\s+(?:the|an?|his|her|their)\\s+${TRADE}s?\\s+in(?:to)?\\b)`, "i");
export const CALLS_ABOUT = /\bwill\s+(?:also\s+|then\s+)?(?:call|phone|ring|text|e-?mail|message|write|ask|tell|remind|talk|speak|check|update)\b[^.]*\babout\b[^.,;]*\bon\s+$/i;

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
  // The hour of the older day went with it: "by noon on Tuesday, December 29", "by Tuesday, December 29 at noon".
  const first = /(?<=\s)(?:noon|midnight|\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m\b\.?)?),?\s+(?:on\s+)?$/i.exec(statement.slice(0, old.start))?.[0].length ?? 0;
  const last = /^,?\s+(?:at|by|before)\s+(?:noon|midnight|\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m\b\.?)?)(?![\p{L}\d])/iu.exec(statement.slice(old.end))?.[0].length ?? 0;
  for (const { start, end } of [old, { start: old.start - first, end: old.end }, { start: old.start, end: old.end + last }]) {
    const [front, behind] = [statement.slice(0, start), statement.slice(end)];
    if (!now.startsWith(front) || !now.endsWith(behind) || now.length <= front.length + behind.length) continue;
    const day = now.slice(front.length, now.length - behind.length);
    return withOldDay(statement, parts, { start, end }).map((p) => (p.now === "" && p.text === statement.slice(start, end) ? { ...p, now: day } : p));
  }
  return null;
}

/**
 * The parts of a promise without the mark on the day that somebody moved by hand since, so that the day set by hand takes its place.
 * The mark stays where a change that is newer than the hand gave the day. read: the day the words were written on.
 */
export function withoutOlderDay(statement: string, parts: AmountPart[], hand: { from: string; to: string; at: string }, changes: ChangedSince[], read: string): AmountPart[] {
  const [d, second] = (saidDays(statement, read) ?? []).filter((x) => x.day === hand.from);
  let at = 0;
  const on = parts.findIndex((p) => (at += p.text.length) > (d?.start ?? Infinity));
  const now = parts[on]?.now;
  if (!d || second || !now) return parts;
  const given = saidDays(now, read)?.[0]?.day;
  // The same day set by hand: the note has its hour as well.
  if (given === hand.to) return parts;
  // The day is one of the change only where its sentence writes it. In doubt the note keeps its say.
  const by = changes.filter((c) => (saidDays(c.statement, c.at.slice(0, 10)) ?? []).some((x) => x.day === given)).map((c) => Date.parse(c.at));
  if (!given || !by.length || Math.max(...by) >= Date.parse(hand.at)) return parts;
  return parts.map((p, i) => (i === on ? { text: p.text } : p)).reduce<AmountPart[]>((all, p) => (p.now === undefined && all.length && all[all.length - 1].now === undefined ? [...all.slice(0, -1), { text: all[all.length - 1].text + p.text }] : [...all, p]), []);
}

/** Whether the day kept beside a note is the one struck in its sentence. Then the sentence has the new one, and the kept day and hour are over. */
export const keptDayIsOver = (day: string | null | undefined, parts: AmountPart[] | null | undefined, read: string): boolean => !!day && !!parts?.some((p) => p.now && (saidDays(p.text, read) ?? []).some((d) => d.day === day));

/** As plain text, with what stands now in the place of what is struck. */
export const asNow = (parts: AmountPart[]): string => parts.map((p) => p.now || p.text).join("");
