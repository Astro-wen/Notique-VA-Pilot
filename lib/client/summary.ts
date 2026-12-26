/* What the summary of a conversation says that its notes do not. Nothing is stored and no model is asked. */
import type { Fact } from "@/lib/types";
import { dayForm, longDay } from "@/lib/server/work";
import { amountParts, correctedAway, namesGone, stillThere, type CorrectedAway } from "./amounts";
import { saidDays } from "./figures";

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
