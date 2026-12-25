import { STREET_NEXT } from "./figures";

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const YEAR = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const A_DAY = "(?<![\\p{L}])(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*";
const A_MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)";
/** "Thursday, December 25", "Thu, Dec 25" and "Thursday, December 25, 2026". A line break between the two is no date, and "14:30" is no day. */
const DATED = new RegExp(
  `(?<![\\p{L}])(?:(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)|(Sun|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat)(\\.?)),?[ \\t]+(${A_MONTH})\\.?[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d|:\\d)(?:,?[ \\t]+((?:19|20)\\d{2})(?!\\d|:\\d))?`,
  "gu",
);
/** "Saturday and Sunday, January 9 and 10", "Monday through Friday, January 4 to 8": the date belongs to the first weekday. */
const AFTER_A_DAY = new RegExp(`${A_DAY}\\.?[ \\t]*(?:[,&/\\u2013\\u2014-]|,?[ \\t]*\\b(?:and|or|to|through|thru|until|till)\\b)[ \\t]*$`, "u");
/** "Saturday 1 to 3 p.m. and Sunday, January 9 and 10": a second number or month behind the date, and another weekday in the words before it. */
const A_SECOND = new RegExp(`^(?:[ \\t]*[,&/+\\u2013\\u2014-][ \\t]*|[ \\t]+(?:and|or|to|through|thru|until|till)[ \\t]+)(?:\\d{1,2}(?!\\d|:\\d)|${A_MONTH}(?![\\p{L}]))`, "u");
const ANOTHER_DAY = new RegExp(A_DAY, "u");
/** "Open houses every Saturday, January 1 to March 31": the weekday comes again and again inside the span. */
const EVERY = /(?<![\p{L}])(?:every|each)[ \t]+$/iu;
/** "Jan 4 Mon, Jan 6 Wed": the weekday belongs to the date in front of it. */
const DATE_BEFORE = new RegExp(`(?<![\\p{L}])(${A_MONTH})\\.?[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?(?:,?[ \\t]+((?:19|20)\\d{2}))?[ \\t]*[,:(\\u2013\\u2014-]?[ \\t]*$`, "u");
/** "by Monday, January 11, 2025 and 2026 tax returns": two numbers, so the first is no year of the date. */
const MORE_NUMBERS = /^(?:[ \t]*[,\u2013\u2014-][ \t]*|[ \t]+(?:and|or|to)[ \t]+)(?:19|20)\d{2}(?!\d)/u;
/** Behind a number that is a year: the end of the line or of the sentence, or a small word that goes on with it. */
const A_YEAR = /^[ \t]*(?:$|[\n\r.,;:!?)\]"'\u2019\u201d\u2013\u2014-]|(?<=[ \t])(?:at|in|on|and|or|to|from|by|for|is|was|will|with|we|the|as|so|but|if|when|after|before|until)(?![\p{L}\d]))/u;
/** "June 27 Harbor Ln": the number is a house, on the same line. */
const HOUSE = new RegExp(`^${STREET_NEXT.replace(/\\s/g, "[ \\t]")}`, "u");
/** "If you cannot do Saturday, January 4 also works": two things. */
const NEXT_THING = /^[ \t]+(?:also|works?)(?![\p{L}])/u;
const A_VERB = /^[ \t]+(?:is|was|would|will|stays?|becomes?|can|could|might|may|should)(?![\p{L}])/u;
const IF = /(?:^|[.!?\n])[ \t]*(?:If|Once|When|After|As|Since|Unless|While)(?![\p{L}])[^.!?\n]*$/u;
/** A sale of last winter is told without its year: "sold for $612,000 on Saturday, January 10", "Sale date: Friday, January 16". */
const PAST = /(?<![\p{L}])(?:sold|closed|listed|recorded|bought|purchased|expired|sale date|last sale|date of sale)(?![\p{L}])(?:(?!,[ \t]|[.;][ \t]|\n|\bby\b).){0,60}$/iu;
const PAST_NEXT = /^[ \t]*[:,|\u2013\u2014-]?[ \t]*(?:sold|closed|listed|recorded)(?![\p{L}])/iu;
const A_NUMBER = /(?<!\d)(?:19|20)\d{2}(?!\d)/gu;

const DAY_MS = 86400000;

/**
 * A weekday written beside a date that falls on another weekday: "Thursday, December 25" when that is a Friday. Only
 * the calendar is told, with the year it speaks of: "December 25, 2026 is a Friday", and when no year is written and
 * the weekday fits the year before or after, that too: "In 2025 it was a Thursday". Nothing is said where the words
 * leave a doubt about what belongs together: a list of weekdays before one date, a number behind the date that may be
 * a house or a count, a sale of last year, a year written nearby that fits. Without a year in the text the date is
 * the one within about eleven months of today, and nothing is said when the weekday fits a year that near.
 * today: YYYY-MM-DD.
 */
export function wrongWeekdays(text: string, today: string): { said: string; is: string }[] {
  const now = Date.parse(`${today}T00:00:00Z`);
  const from = Number(today.slice(0, 4));
  const found = new Map<string, string>();
  for (const m of text.matchAll(DATED)) {
    const [before, after] = [text.slice(Math.max(0, m.index - 90), m.index), text.slice(m.index + m[0].length, m.index + m[0].length + 80)];
    const year = m[6] ? Number(m[6]) : null;
    if (AFTER_A_DAY.test(before) || NEXT_THING.test(after) || (A_SECOND.test(after) && (ANOTHER_DAY.test(before) || EVERY.test(before)))) continue;
    // "If the appraisal is back by Friday, January 4 stays the closing date." and "We meet Mon. Dec 30 is the deadline."
    if (A_VERB.test(after) && (IF.test(before) || (m[3] && !m[0].includes(",")))) continue;
    // A number far from this year is a house or a count as easily as a year.
    if (year ? !A_YEAR.test(after) || MORE_NUMBERS.test(after) || Math.abs(year - from) > 3 : HOUSE.test(after)) continue;
    const [day, month, n] = [WEEK.findIndex((w) => w.startsWith((m[1] ?? m[2]).slice(0, 3))), YEAR.findIndex((y) => y.startsWith(m[4].slice(0, 3))), Number(m[5])];
    // February 30 is no date.
    const on = (y: number) => [new Date(Date.UTC(y, month, n))].filter((d) => d.getUTCMonth() === month && d.getUTCDate() === n);
    const fits = (d: Date) => d.getUTCDay() === day;
    const back = (d: Date) => (now - d.getTime()) / DAY_MS;
    const front = DATE_BEFORE.exec(before.slice(before.lastIndexOf("\n") + 1));
    if (front && (front[3] ? [Number(front[3])] : [from - 1, from, from + 1]).some((y) => new Date(Date.UTC(y, YEAR.findIndex((name) => name.startsWith(front[1].slice(0, 3))), Number(front[2]))).getUTCDay() === day)) continue;
    const all = (year ? [year] : [from - 2, from - 1, from, from + 1, from + 2]).flatMap(on);
    // A date far from today is not meant when no year is said.
    const days = year ? all : all.filter((d) => Math.abs(back(d)) <= 330);
    if (!days.length || days.some(fits)) continue;
    const past = !year && (PAST.test(before) || PAST_NEXT.test(after));
    if (!year) {
      // "Saturday, January 10 and Sunday, January 11, 2026": the year stands once, nearby.
      if ([...before.slice(-60).matchAll(A_NUMBER), ...after.matchAll(A_NUMBER)].some((y) => on(Number(y[0])).some(fits))) continue;
      // "sold on Saturday, January 10", told two weeks before the next January 10.
      if (past && all.some((d) => back(d) > 330 && back(d) <= 400 && fits(d))) continue;
    }
    // Of two years that near, the one nearer to today is spoken of, and for a sale the one that is over.
    const over = days.filter((d) => back(d) > 0);
    const meant = (past && over.length ? over : days).reduce((a, b) => (Math.abs(back(b)) < Math.abs(back(a)) ? b : a));
    const be = (d: Date) => (back(d) > 0 ? "was" : "is");
    // A year and a half is as far as a text without a year reaches, and two years when it tells of a sale.
    const other = year ? undefined : all.find((d) => d !== meant && fits(d) && Math.abs(back(d)) <= (past ? 740 : 550));
    const said = m[0].replace(/[ \t]+/g, " ");
    if (!found.has(said)) found.set(said, `${YEAR[month]} ${n}, ${meant.getUTCFullYear()} ${be(meant)} a ${WEEK[meant.getUTCDay()]}${other ? `. In ${other.getUTCFullYear()} it ${be(other)} a ${WEEK[day]}` : ""}`);
  }
  return [...found].map(([said, is]) => ({ said, is }));
}
