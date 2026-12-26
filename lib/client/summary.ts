/* What the summary of a conversation says that its notes do not. Nothing is stored and no model is asked. */
import type { Fact } from "@/lib/types";
import { otherThing, thingOf } from "@/lib/server/movedPromise";
import { addresses, dayForm, longDay, samePlace } from "@/lib/server/work";
import { amountParts, correctedAway, namesGone, stillThere, type AmountPart, type CorrectedAway } from "./amounts";
import { rewordedSince, saidDays } from "./figures";

type Note = Pick<Fact, "statement" | "ai_statement"> & { section: string; verdict: string } & Partial<Pick<Fact, "follow_up_date" | "day_was">>;

const NUMBER = /\d[\d,]*(?:\.\d+)?(?:\s?(?:million|thousand|k|m)\b)?/gi;
/** What the numbers of a text are worth, also without the sign: "660", "1.2 million". */
const numbers = (text: string) => [...text.matchAll(NUMBER)].map((m) => parseFloat(m[0].replace(/,/g, "")) * (/m(?:illion)?$/i.test(m[0]) ? 1e6 : /(?:k|thousand)$/i.test(m[0]) ? 1e3 : 1));
const same = (a: number, b: number) => [a, a * 1000, a / 1000].some((x) => Math.abs(x - b) < 0.01);

/** What the summary itself calls the older one: "moved from January 5 to January 7", "instead of $610,000". */
const older = (summary: string, is: string) => /\b(?:from|instead of|not|off|was|were)\s+$/i.test(summary.slice(0, summary.indexOf(is)));

/**
 * The older amounts and days that a summary still says, as it writes them, though a note was given others in their
 * place. One that another note of the conversation still names, or that stands beside its new one, is left out. A
 * promise that only repeats the older one, where it is struck as on a ticket, does not count as naming it.
 * read: the day of the conversation.
 */
export function staleIn(summary: string, notes: Note[], read: string): string[] {
  const holdsNew = (c: CorrectedAway) => (typeof c.was === "string" ? (saidDays(c.now ?? "", read) ?? []).some((d) => dayForm(d.day).test(summary)) : numbers(summary).some((x) => numbers(c.now ?? "").includes(x)));
  const stale = notes.filter((n) => n.verdict === "approved" || n.verdict === "edited").flatMap((n) => {
    const words: CorrectedAway[] = n.ai_statement && n.ai_statement.trim() !== n.statement.trim() ? correctedAway(n.ai_statement, n.statement, read) : [];
    const day: CorrectedAway[] = n.day_was && n.follow_up_date && !words.some((c) => c.was === n.day_was) ? [{ was: n.day_was, now: longDay(n.follow_up_date), said: n.statement }] : [];
    const others = notes.filter((x) => x !== n && x.verdict !== "declined");
    const change = { statement: n.statement, before: n.ai_statement, at: "", checked: true, by_user: true };
    const stands = (x: Note) => (x.section === "next_steps" && words.length ? amountParts(x.statement, [change], [], read).map((p) => (p.now === undefined ? p.text : " ")).join("") : x.statement);
    const gone = [...words, ...day].filter((c) => c.now && !holdsNew(c) && !others.some((x) => x.follow_up_date === c.was || namesGone(stands(x), [c])));
    return stillThere(summary, gone).map((c) => c.is).filter((is) => !older(summary, is));
  });
  return Array.from(new Set(stale));
}

const MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
/** Whether a text may mean this day: by its date, "the 30th", "December 28 or 30", its weekday, or today and tomorrow. */
function mayMean(text: string, day: string, read: string): boolean {
  const [weekday, month, date] = longDay(day).split(/,?\s+/);
  const away = (Date.parse(day) - Date.parse(read)) / 86400000;
  const near = away === 0 ? "|today|tonight|this (?:morning|afternoon|evening)" : away === 1 ? "|tomorrow" : "";
  return dayForm(day).test(text) || new RegExp(`\\b(?:${date}(?:st|nd|rd|th)|${month.slice(0, 3)}[a-z]*\\b[^.]*\\b${date}${near})\\b|\\b${weekday}(?!,?\\s+(?:${MONTHS})[a-z]*\\.?\\s+\\d)`, "i").test(text);
}

/** What kind of amount stands in these words. */
const AMOUNT_KINDS = [/\b(?:list(?:ed|ing|s)?|asking)\b/i, /\b(?:floor|under|below|less\s+than|lower\s+than|lowest|minimum|at\s+least)\b/i, /\b(?:budget|up\s+to|at\s+most|more\s+than|maximum|max|ceiling|approved|top)\b/i, /\b(?:offer\w*|counter\w*)\b/i];
const kindsIn = (words: string) => AMOUNT_KINDS.filter((k) => k.test(words));
/** The part of a sentence around these signs: up to "and", "but", "with", a comma or the end of the sentence. A comma inside an amount is none. */
function partAround(text: string, start: number, end: number): string {
  const edge = /,(?=\s)|[;:]|[.!?](?=\s|$)|\b(?:and|but|with)\b/gi;
  const [front, behind] = [text.slice(0, start), text.slice(end)];
  const from = [...front.matchAll(edge)].at(-1);
  return `${front.slice(from ? from.index + from[0].length : 0)} ${behind.slice(0, behind.search(edge) < 0 ? undefined : behind.search(edge))}`;
}

type Place = { start: number; end: number; about: "same" | "other" | "unsure" };
/** Where a text says what a correction took out of a sentence, and whether it says it of the same thing there. */
function placesOf(text: string, before: string, c: CorrectedAway, read: string): Place[] {
  const found: Place[] = [];
  const by = (sentence: string, at: number) => /\b(?:by|due|until|no later than)\s+(?:on\s+)?$/i.test(sentence.slice(0, at));
  const homes = [before, text].map(addresses);
  let left = text;
  for (let is = stillThere(left, [c])[0]?.is; is; is = stillThere(left, [c])[0]?.is) {
    const [start, end] = [left.indexOf(is), left.indexOf(is) + is.length];
    left = left.slice(0, start) + "_".repeat(is.length) + left.slice(end);
    const own = stillThere(before, [c])[0]?.is;
    const at = own ? before.indexOf(own) : -1;
    if (homes[0].length && homes[1].length && !homes[0].some((a) => homes[1].some((b) => samePlace(a, b)))) found.push({ start, end, about: "other" });
    else if (typeof c.was === "string") {
      const [mine, theirs] = [thingOf(before, c.was, read), thingOf(text, c.was, read)];
      const known = !!mine?.word && !!theirs?.word;
      found.push({ start, end, about: known && otherThing(mine, theirs) ? "other" : known && by(before, at) === by(text, start) ? "same" : "unsure" });
    } else {
      const [mine, theirs] = [kindsIn(partAround(before, at, at + (own?.length ?? 0))), kindsIn(partAround(text, start, end))];
      found.push({ start, end, about: mine.length && theirs.length && !mine.some((k) => theirs.includes(k)) ? "other" : "same" });
    }
  }
  return found;
}

type Reworded = Pick<Fact, "id" | "event_id" | "statement" | "verdict" | "corrected_from" | "summary_newer">;

/** The words of a sentence without what a correction took out of it. */
const withoutGone = (text: string, away: CorrectedAway[]) => away.reduce((rest, c) => stillThere(rest, [c]).reduce((t, { is }) => t.split(is).join(" "), rest), text).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";

/**
 * A summary beside the notes the User corrected since it was written: an older amount or day is struck, with the new one
 * behind it. older: it may still say something else that was corrected, so the page says that it was written before.
 */
export function summaryNow(summary: string, notes: Reworded[], read: string): { parts: AmountPart[]; older: boolean } {
  const marks: { start: number; end: number; now: string }[] = [];
  let older = false;
  for (const n of notes.filter((f) => rewordedSince(f))) {
    const before = n.corrected_from as string;
    const away = correctedAway(before, n.statement, read);
    if (withoutGone(before, away) !== withoutGone(n.statement, correctedAway(n.statement, before, read))) older = true;
    for (const c of away) {
      const places = placesOf(summary, before, c, read).filter((p) => p.about !== "other" && !/\b(?:from|instead of|not|off|was|were)\s+$/i.test(summary.slice(0, p.start)));
      const holdsNew = c.now !== null && stillThere(summary, correctedAway(n.statement, before, read)).length > 0;
      // Nobody else in the conversation has this day, so a sentence that does not say what it is of can only mean this one.
      const alone = !notes.some((x) => x !== n && x.verdict !== "declined" && namesGone(x.statement, [c]) && placesOf(x.statement, before, c, read).some((p) => p.about !== "same"));
      const sure = (p: Place) => p.about === "same" || alone;
      if (places.length ? c.now === null || holdsNew || !places.every(sure) : !namesGone(summary, [c]) && (typeof c.was === "number" ? numbers(summary).some((x) => same((c.was as number) / 100, x)) : mayMean(summary, c.was, read))) older = true;
      else for (const p of places) if (!marks.some((m) => m.start < p.end && p.start < m.end)) marks.push({ start: p.start, end: p.end, now: c.now as string });
    }
  }
  const parts: AmountPart[] = [];
  let at = 0;
  for (const m of marks.sort((a, b) => a.start - b.start)) {
    parts.push({ text: summary.slice(at, m.start) }, { text: summary.slice(m.start, m.end), now: m.now });
    at = m.end;
  }
  return { parts: [...parts, { text: summary.slice(at) }].filter((p) => p.text), older };
}

/** The amount or day that this note, which nobody has checked yet, still says as it was before the User corrected it in another note of the same conversation. */
export function stillSays(note: Reworded, notes: Reworded[], read: string): string | null {
  if (note.verdict === "declined") return null;
  for (const n of notes) {
    if (n.id === note.id || n.event_id !== note.event_id || n.verdict === "declined" || !n.corrected_from || n.corrected_from === n.statement) continue;
    for (const c of correctedAway(n.corrected_from, n.statement, read)) {
      const place = placesOf(note.statement, n.corrected_from, c, read).find((p) => p.about === "same");
      if (place && !/\b(?:from|instead of|not|off|was|were)\s+$/i.test(note.statement.slice(0, place.start))) return note.statement.slice(place.start, place.end);
    }
  }
  return null;
}

/**
 * The amounts and full dates that a summary names and no note of its conversation does, as the summary writes them.
 * Declined notes count, and so do the day of a note and the value it changed from. Where a note may mean the same, and
 * for the day of the conversation itself, nothing is said.
 */
export function inNoNote(summary: string, notes: Pick<Fact, "statement" | "changed_from" | "follow_up_date" | "follow_up_condition">[], read: string): string[] {
  const said = notes.flatMap((n) => [n.statement, n.changed_from ?? "", n.follow_up_condition ?? ""]);
  const known = said.flatMap(numbers);
  const missing = stillThere(summary, correctedAway(summary, "", read)).filter(({ was }) =>
    typeof was === "number" ? !known.some((k) => same(was / 100, k)) : was !== read && !notes.some((n) => n.follow_up_date?.slice(5) === was.slice(5)) && !said.some((text) => mayMean(text, was, read)),
  );
  return missing.map((m) => m.is).filter((is) => !older(summary, is)).sort((a, b) => summary.indexOf(a) - summary.indexOf(b));
}
