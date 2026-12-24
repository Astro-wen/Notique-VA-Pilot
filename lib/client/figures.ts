/* Finds the numbers and dates in a note, so a screen can make them stand out: money, percentages, dates,
   weekdays, clock times, years, and soft dates such as "end of June". A street number is not one of them. */

const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const SEASON = "(?:[sS]pring|[sS]ummer|[fF]all|[aA]utumn|[wW]inter)";
const DAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day";
const TIME = "\\d{1,2}(?::\\d{2})?\\s?(?:[aApP][mM]\\b|[aApP]\\.[mM]\\.)";
const STREET = "(?:St|Ave|Pl|Rd|Dr|Ln|Ct|Way|Blvd|Row|Lane|Court|Street|Avenue|Place|Road|Drive|Terrace|Circle)";
/** A month with no day behind it: "June", "June 2027". "June 12" is a date of its own. */
const MONTH_ALONE = `${MONTH}\\b(?!\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b)(?:\\s+\\d{4}\\b)?`;

const FIGURE = [
  // $758,000   $1.2 million   $550
  "\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:million|thousand)\\b|[kKmM]\\b)?",
  // 6.25%   5 percent
  "\\d+(?:\\.\\d+)?\\s?(?:%|percent\\b)",
  // Monday, December 28 at noon   January 29, 2027   Dec 3
  `(?:${DAY},?\\s+)?\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,\\s+\\d{4}\\b)?(?:\\s+at\\s+(?:${TIME}|noon|midnight))?`,
  // end of June   the end of the month
  `\\b(?:[eE]nd|[mM]iddle|[bB]eginning|[sS]tart)\\s+of\\s+(?:(?:the|this|next)\\s+(?:week|month|year)\\b|(?:the\\s+)?${SEASON}\\b|${MONTH_ALONE})`,
  // early January   mid March 2027
  `\\b(?:[eE]arly|[mM]id|[lL]ate)[\\s-]+(?:${SEASON}\\b|${MONTH_ALONE})`,
  // by spring   before the summer
  `\\b(?:[bB]y|[bB]efore|[aA]fter|[uU]ntil|[tT]his|[nN]ext)\\s+(?:the\\s+)?${SEASON}\\b`,
  // in June   by March 2027
  `\\b(?:[bB]y|[bB]efore|[aA]fter|[uU]ntil|[iI]n|[sS]ince|[tT]his|[nN]ext)\\s+${MONTH_ALONE}`,
  // June 2027
  `\\b${MONTH}\\.?\\s+\\d{4}\\b`,
  // 12/28   12/28/2026
  "\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b",
  // 10:30 AM   7 am
  `\\b${TIME}`,
  // Saturday
  `\\b${DAY}\\b`,
  // 2024, unless it is a house number
  `\\b(?:19|20)\\d{2}\\b(?!\\s+(?:[NSEW]{1,2}\\s|(?:[A-Z][a-z]+\\s+){1,2}${STREET}\\b))`,
].join("|");

export interface FigurePart {
  text: string;
  figure: boolean;
}

/** The note cut into plain text and figures, in order. */
export function figureParts(text: string): FigurePart[] {
  const parts: FigurePart[] = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(FIGURE, "g"))) {
    const start = m.index ?? 0;
    if (start > at) parts.push({ text: text.slice(at, start), figure: false });
    parts.push({ text: m[0], figure: true });
    at = start + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), figure: false });
  return parts;
}

export function hasFigures(text: string): boolean {
  return new RegExp(FIGURE).test(text);
}

/**
 * What a figure says: `needs` is what a reader must already know for it to be nothing new, `tells` is what it
 * adds. "$758K" says the same as "$758,000", and "December 28" is part of "Monday, December 28 at noon".
 */
function meaning(figure: string): { needs: string[]; tells: string[] } {
  const text = figure.toLowerCase().replace(/\s+/g, " ").trim();
  if (text.startsWith("$")) {
    const times = /(million|m)$/.test(text) ? 1e6 : /(thousand|k)$/.test(text) ? 1e3 : 1;
    const money = [`$${Math.round(parseFloat(text.replace(/[$,\s]/g, "")) * times * 100)}`];
    return { needs: money, tells: money };
  }
  const date = figure.match(new RegExp(`(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,\\s+(\\d{4}))?`));
  if (!date) {
    // "2 p.m." and "2 PM" are the same time.
    const same = new RegExp(`^${TIME}$`).test(figure) ? [text.replace(/[\s.]/g, "")] : [text];
    return { needs: same, tells: same };
  }
  const at = figure.match(new RegExp(`\\bat\\s+(${TIME}|noon|midnight)`))?.[1].toLowerCase().replace(/[\s.]/g, "");
  const needs = [`${date[1].slice(0, 3).toLowerCase()} ${Number(date[2])}`];
  if (date[3]) needs.push(date[3]);
  if (at) needs.push(at);
  // The weekday belongs to the date, so it is nothing new once the date is known.
  const day = figure.match(new RegExp(DAY))?.[0].toLowerCase();
  return { needs, tells: day ? [...needs, day] : needs };
}

/** Leaves out a note when every figure in it is already in a note above. `keep` names the notes that always stay. */
export function withoutRepeats<T extends { statement: string }>(notes: T[], keep: (note: T) => boolean): T[] {
  const told = new Set<string>();
  return notes.filter((note) => {
    const figures = figureParts(note.statement).filter((p) => p.figure).map((p) => meaning(p.text));
    const repeats = figures.length > 0 && figures.every((f) => f.needs.every((x) => told.has(x)));
    if (repeats && !keep(note)) return false;
    figures.forEach((f) => f.tells.forEach((x) => told.add(x)));
    return true;
  });
}

/* ---------- the days a note names ---------- */

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86400000;
const ymd = (at: number) => new Date(at).toISOString().slice(0, 10);
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const weekday = (day: string) => new Date(at(day)).getUTCDay();

// People type "december 30" and "Wed, Dec 30th" on a phone, so these read more than a written note holds.
const ANY_DAY = "(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\b\\.?";
const NAMED = new RegExp(
  [
    `(?:\\b(?<dow>${ANY_DAY})(?<gap>,?\\s+))?\\b(?<month>${MONTH})(?<dot>\\.?)\\s+(?<date>\\d{1,2})(?<nth>st|nd|rd|th)?\\b(?<year>,?\\s+(?:19|20)\\d{2}\\b)?`,
    "\\b(?<m>\\d{1,2})/(?<d>\\d{1,2})(?:/(?<y>\\d{4}|\\d{2}))?\\b",
    `(?<next>\\b(?:next|this)\\s+)?\\b(?<alone>${DAY})\\b`,
  ].join("|"),
  "gi",
);

interface NamedDay {
  /** YYYY-MM-DD */
  day: string;
  match: RegExpMatchArray;
  start: number;
}

/** The day `month` and `date` mean in a talk on `said`: the first one that is not long past. Null when there is no such day. */
function resolve(year: number | null, month: number, date: number, said: string): string | null {
  for (const y of year ? [year] : [0, 1, 2].map((n) => Number(said.slice(0, 4)) - 1 + n)) {
    const day = ymd(Date.UTC(y, month, date));
    if (Number(day.slice(8)) !== date || Number(day.slice(5, 7)) !== month + 1) continue;
    if (year || at(day) >= at(said) - 60 * DAY_MS) return day;
  }
  return null;
}

/** The first such weekday after the talk. */
const nextWeekday = (name: number, said: string) => ymd(at(said) + (((name - weekday(said) + 6) % 7) + 1) * DAY_MS);

/**
 * The days a note names, in order. `said` is the day of the conversation. A weekday on its own is the first one
 * after it, or `due` when that is what it stands for.
 */
function namedDays(text: string, said: string, due: string | null): NamedDay[] {
  const found: NamedDay[] = [];
  // "Next Tuesday" can be a week further on. The note's own day says so.
  const weeks = due ? Math.max(0, Math.round((at(due) - at(nextWeekday(weekday(due), said))) / (7 * DAY_MS))) : 0;
  for (const match of text.matchAll(NAMED)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const led = /\b(?:by|on|before|until|due)\s+$/i.test(text.slice(0, start));
    let day: string | null = null;
    if (g.month) {
      // "Dana may 5 times out of ten" is not a date.
      if (g.month === "may" && !g.dow && !led) continue;
      day = resolve(g.year ? Number(g.year.replace(/\D/g, "")) : null, MONTH_NAMES.findIndex((m) => m.slice(0, 3).toLowerCase() === g.month.slice(0, 3).toLowerCase()), Number(g.date), said);
    } else if (g.m) {
      // "1/2 bath" and "3/4 acre" are not dates.
      if (!g.y && !led) continue;
      day = resolve(g.y ? Number(g.y.length === 2 ? `20${g.y}` : g.y) : null, Number(g.m) - 1, Number(g.d), said);
    } else if (g.alone) {
      const name = DAY_NAMES.findIndex((n) => n.toLowerCase() === g.alone.toLowerCase());
      day = due && weekday(due) === name ? due : ymd(at(nextWeekday(name, said)) + (g.next?.trim().toLowerCase() === "next" ? weeks * 7 * DAY_MS : 0));
    }
    if (day) found.push({ day, match, start });
  }
  return found;
}

/**
 * The day a note is due after its words were corrected from `before` to `after`, or undefined when the new
 * words say nothing new about it. `due` is the day it had. A date in the note that was never the due day,
 * such as "before the January 12 shoot", does not move it.
 */
export function dayAfterCorrection(before: string, after: string, due: string | null, said: string): string | undefined {
  const was = namedDays(before, said, due);
  const now = namedDays(after, said, due);
  if (due && now.some((n) => n.day === due)) return undefined;
  const fresh = now.filter((n) => !was.some((w) => w.day === n.day));
  if (!fresh.length) return undefined;
  const place = due ? was.findIndex((w) => w.day === due) : -1;
  if (place >= 0) return now.length === was.length ? now[place].day : fresh[0].day;
  return was.length === 0 && fresh.length === 1 ? fresh[0].day : undefined;
}

/** The same words with the day `from` changed to `to`, written the way the note writes it. As it was when the note does not name `from` exactly once. */
export function withDay(text: string, from: string, to: string, said: string): string {
  const named = namedDays(text, said, from).filter((n) => n.day === from);
  if (named.length !== 1) return text;
  const [{ match, start }] = named;
  const g = match.groups ?? {};
  const [y, m, d] = to.split("-").map(Number);
  const name = DAY_NAMES[weekday(to)];
  const month = MONTH_NAMES[m - 1];
  let words = `${name}, ${month} ${d}`;
  if (g.month) {
    const short = g.month.length <= 4 && !/^(may|june|july)$/i.test(g.month);
    const nth = !g.nth ? "" : d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
    const dow = g.dow ? `${/day$/i.test(g.dow) ? name : name.slice(0, 3)}${g.gap}` : "";
    words = `${dow}${short ? month.slice(0, 3) + g.dot : month} ${d}${nth}${g.year ? `, ${y}` : ""}`;
  } else if (g.m) words = `${m}/${d}${g.y ? `/${String(y).slice(-g.y.length)}` : ""}`;
  return text.slice(0, start) + words + text.slice(start + match[0].length);
}

/* ---------- the summary after a correction ---------- */

type Kind = "money" | "share" | "date";
const kindOf = (figure: string): Kind => (figure.includes("$") ? "money" : /%|percent/.test(figure) ? "share" : "date");
/** Cuts a text into sentences. "2 p.m. at the house" and "Dr. Lee" are no place to cut. */
function sentences(text: string): string[] {
  const found: string[] = [];
  for (const part of text.split(/\s+/)) {
    const last = found[found.length - 1];
    const ended = !!last && /[.!?]["”)]?$/.test(last) && !/\b(?:Mr|Mrs|Ms|Dr|St|Ave|Blvd|Rd|No|vs|Jr|Sr)\.$/.test(last) && /^["“($A-Z\d]/.test(part);
    if (!last || ended) found.push(part);
    else found[found.length - 1] = `${last} ${part}`;
  }
  return found.filter(Boolean);
}

/** The numbers in a text by their leading digits, so "212", "$212K" and "$212,000" are one. */
const numbers = (text: string) => (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/[,.]/g, "").replace(/^(\d+?)0+$/, "$1"));
const names = (text: string) => (text.match(new RegExp(`\\b(?:${DAY}|${MONTH})\\b`, "g")) ?? []).map((n) => n.slice(0, 3));

const size = (n: string) => Number(`${n[0]}.${n.slice(1) || 0}`);

/** Whether this figure is what the note said before: the one spoken in its quotes that the new wording took the place of. */
function replaced(figure: string, statement: string, quotes: string): boolean {
  if (kindOf(figure) === "date") return names(figure).some((n) => names(quotes).includes(n)) || numbers(figure).some((n) => numbers(quotes).includes(n));
  const spoken = numbers(quotes);
  // Several numbers can stand in one quote. A wrong one was close to the right one: 212 for 221, not 765.
  return numbers(statement).some((now) => !spoken.includes(now) && numbers(figure).includes([...spoken].sort((a, b) => Math.abs(size(a) - size(now)) - Math.abs(size(b) - size(now)))[0]));
}

/**
 * A summary was written before the User corrected a note of the same conversation. This leaves out the sentences
 * the correction made untrue. The old wording of the note is not at hand. What gives it away is a figure in the
 * summary that no note holds any more, and that was said where the corrected note comes from.
 */
export function summaryAfterCorrection(summary: string, notes: { statement: string; corrected: boolean; quotes: string }[]): string {
  const figures = (text: string) => figureParts(text).filter((p) => p.figure).map((p) => p.text);
  const told = new Set(notes.flatMap((n) => figures(n.statement).flatMap((f) => meaning(f).tells)));
  const orphans = figures(summary).filter((f) => !meaning(f).needs.every((x) => told.has(x)));
  const untrue = new Set<string>();
  for (const n of notes) {
    if (!n.corrected) continue;
    for (const kind of new Set(figures(n.statement).map(kindOf))) {
      const same = orphans.filter((f) => kindOf(f) === kind);
      const found = same.filter((f) => replaced(f, n.statement, n.quotes));
      // "By tomorrow" names no figure to look for. Then every date nobody stands behind goes.
      const silent = kind === "date" ? !names(n.quotes).length : !numbers(n.quotes).length;
      for (const f of found.length || !silent ? found : same) untrue.add(f);
    }
  }
  return untrue.size ? sentences(summary).filter((s) => !figures(s).some((f) => untrue.has(f))).join(" ") : summary;
}
