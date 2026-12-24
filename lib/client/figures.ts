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

/* ---------- the days a sentence names, in the box she is editing ---------- */

/* The product never writes a date a person did not type or tap. Only a full date is read here, and the words today,
   tonight and tomorrow. A weekday alone, "next Tuesday" and "the 4th" are not: then the screen asks for the day. */

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86400000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const plus = (day: string, days: number) => new Date(at(day) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(at(day)).getUTCDay();

// People type "december 30" and "Wed, Dec 30th" on a phone, so this reads more than a written note holds.
const NAMED = new RegExp(
  [
    `(?:\\b(?<dow>(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\b\\.?)(?<gap>,?\\s+))?(?:\\b(?<month>${MONTH})(?<dot>\\.?)\\s+(?<date>\\d{1,2})(?<nth>st|nd|rd|th)?\\b(?<year>,?\\s+(?:19|20)\\d{2}\\b)?|(?<![\\d/])(?<m>\\d{1,2})/(?<d>\\d{1,2})(?:/(?<y>\\d{4}|\\d{2}))?(?![\\d/]))`,
    "\\b(?<rel>today|tonight|tomorrow)\\b(?!['’]s\\b)",
  ].join("|"),
  "gi",
);
/** "1/2 acre", "3 1/2 baths" and "a 1/4 point" are no dates. */
const FRACTION = /^[\s-]*(?:an?\s+)?(?:acres?|baths?|bathrooms?|miles?|points?|percent|inch(?:es)?|hours?|years?|of)\b|^%/i;

interface Mention {
  match: RegExpMatchArray;
  start: number;
  /** As it was typed, to tell it again in a changed sentence. */
  key: string;
  /** YYYY-MM-DD. Null when it is unclear: no such day, or a weekday that does not fit the date. */
  day: string | null;
}

/** The dates a sentence names, in order. A date without a year is `due` when it can be, or else the next such date from today on. */
function mentions(text: string, today: string, due?: string | null): Mention[] {
  const found: Mention[] = [];
  for (const match of text.matchAll(NAMED)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const key = match[0].toLowerCase().replace(/[\s,.]+/g, " ").trim();
    if (g.rel) {
      found.push({ match, start, key, day: plus(today, /^tom/i.test(g.rel) ? 1 : 0) });
      continue;
    }
    // "Dana may 5 times out of ten" is not a date.
    if (g.month === "may" && !g.dow && !/\b(?:by|on|than|until|before|after)\s+$/i.test(text.slice(0, start))) continue;
    if (g.m && !g.y && !g.dow && (FRACTION.test(text.slice(start + match[0].length)) || /\d\s+$/.test(text.slice(0, start)))) continue;
    const month = g.month ? MONTH_NAMES.findIndex((m) => m.slice(0, 3).toLowerCase() === g.month.slice(0, 3).toLowerCase()) + 1 : Number(g.m);
    if (month < 1 || month > 12) continue;
    const end = `-${String(month).padStart(2, "0")}-${(g.date ?? g.d).padStart(2, "0")}`;
    const real = (y: number) => `${y}${end}`;
    const exists = (day: string) => !Number.isNaN(at(day)) && plus(day, 0) === day;
    const fits = (day: string) => exists(day) && (!g.dow || DAY_NAMES[weekday(day)].slice(0, 3).toLowerCase() === g.dow.slice(0, 3).toLowerCase());
    const said = (g.year ?? g.y ?? "").replace(/\D/g, "");
    let day: string | undefined;
    if (said) day = real(Number(said.length === 2 ? `20${said}` : said));
    else if (due?.endsWith(end) && fits(due)) day = due;
    // February 29 can be a few years away.
    else for (let y = Number(today.slice(0, 4)), n = 0; n < 8 && !day; y += 1, n += 1) if (exists(real(y)) && real(y) >= today) day = real(y);
    found.push({ match, start, key, day: day && fits(day) ? day : null });
  }
  return found;
}

/** True when the sentence itself carries this very day, so a line under it need not. */
export function namesDay(text: string, day: string, today: string): boolean {
  return mentions(text, today).some((m) => m.day === day);
}

/** Whether a sentence saved earlier named `due`. Its weekday may be wrong, and "tomorrow" was written on `said` or later. */
function named(m: Mention, due: string, said: string, today: string): boolean {
  if (m.day === due) return true;
  const g = m.match.groups ?? {};
  if (g.rel) {
    const later = /^tom/i.test(g.rel) ? 1 : 0;
    return due >= plus(said, later) && due <= plus(today, later);
  }
  const year = (g.year ?? g.y ?? "").replace(/\D/g, "");
  const month = g.m ? Number(g.m) : MONTH_NAMES.findIndex((n) => n.slice(0, 3).toLowerCase() === g.month.slice(0, 3).toLowerCase()) + 1;
  return month === Number(due.slice(5, 7)) && Number(g.date ?? g.d) === Number(due.slice(8)) && (!year || due.slice(0, 4).endsWith(year));
}

/**
 * What a changed sentence does to the Due field beside it. Undefined: nothing. A day: the sentence named the due day
 * and names this one now. Null: it named the due day and no longer names one clear day, so she is asked.
 * `said` is the day of the conversation and `today` the day she types, both in the User's time zone.
 */
export function dayAfterCorrection(before: string, after: string, due: string | null, said: string, today: string): string | null | undefined {
  if (!due) return undefined;
  const was = mentions(before, today, due);
  const old = was.filter((m) => named(m, due, said, today));
  if (!old.length) return undefined;
  const now = mentions(after, today, due);
  if (now.some((m) => m.day === due || old.some((o) => o.key === m.key))) return undefined;
  const fresh = now.filter((m) => !was.some((w) => w.key === m.key || (!!m.day && w.day === m.day)));
  const [first] = fresh;
  return first?.day && first.day >= today && fresh.every((m) => m.day === first.day) ? first.day : null;
}

/** What people said, word for word. */
const QUOTED = /"[^"]*(?:"|$)|“[^”]*(?:”|$)|(?<!\w)['‘](?:[^'’]|['’](?=\w))*['’](?!\w)/g;

/**
 * The first place outside quotation marks where the sentence says "by" or "no later than" one of the days in `from`.
 * `says` is those words, and `changed` the whole sentence with that one date put on `to`, in the form it was written in.
 */
export function deadlineIn(text: string, from: (string | null | undefined)[], to: string, said: string, today: string): { says: string; changed: string } | null {
  const quotes = [...text.matchAll(QUOTED)].map((q) => [q.index, q.index + q[0].length]);
  for (const m of mentions(text, today)) {
    const by = /\b(?:by|no\s+later\s+than)\s+$/i.exec(text.slice(0, m.start));
    if (!by || m.day === to || !from.some((day) => day && named(m, day, said, today)) || quotes.some(([a, b]) => m.start > a && m.start < b)) continue;
    const end = m.start + m.match[0].length;
    return { says: text.slice(by.index, end), changed: text.slice(0, m.start) + inForm(m.match, to) + text.slice(end) };
  }
  return null;
}

/** "Wednesday, December 30" */
export const fullDay = (day: string) => `${DAY_NAMES[weekday(day)]}, ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`;

/** Another day, written the way this one was. "Tomorrow" becomes the full date. */
function inForm(match: RegExpMatchArray, day: string): string {
  const g = match.groups ?? {};
  if (g.rel) return fullDay(day);
  const [y, m, d] = day.split("-").map(Number);
  const name = DAY_NAMES[weekday(day)];
  const dow = g.dow ? `${/day$/i.test(g.dow) ? name : name.slice(0, 3) + (g.dow.endsWith(".") ? "." : "")}${g.gap}` : "";
  if (g.m) return `${dow}${m}/${d}${g.y ? `/${String(y).slice(-g.y.length)}` : ""}`;
  const month = MONTH_NAMES[m - 1];
  const short = g.month.length <= 4 && !/^(?:may|june|july)$/i.test(g.month);
  const nth = !g.nth ? "" : d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `${dow}${short ? month.slice(0, 3) + g.dot : month} ${d}${nth}${g.year ? `${g.year.replace(/\d+/, "")}${y}` : ""}`;
}

/** Until components/va/Verify.tsx no longer asks for it: the summary as it was written. */
export const summaryAfterCorrection = (summary: string, ...rest: unknown[]) => (void rest, summary);
