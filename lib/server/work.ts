/**
 * Small rules about work that is opened from notes: what a User's correction looks like on a ticket,
 * and when a suggestion is work the VA already has. Pure functions, so they can be tested as they are.
 */
import { datesInText } from "./worklist";

/* ---------- Days written in a sentence ---------- */

const DAY_MS = 86400000;
const ymdOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The parts of 2026-12-28 as people write them. */
function dayParts(ymd: string): { weekday: string; month: string; date: number; year: number } {
  const at = new Date(`${ymd}T00:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(at);
  return { weekday: part({ weekday: "long" }), month: part({ month: "long" }), date: at.getUTCDate(), year: at.getUTCFullYear() };
}

/** "Monday, December 28" for 2026-12-28. */
export function longDay(ymd: string): string {
  const { weekday, month, date } = dayParts(ymd);
  return `${weekday}, ${month} ${date}`;
}

const WEEKDAYS = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun";

/** "Friday, December 25", "Dec 25th", "December 25, 2026": this one day, with the weekday and the year when they are there. */
function written(ymd: string): string {
  const { month, date, year } = dayParts(ymd);
  const short = month === "September" ? "Sept?" : month.slice(0, 3);
  return `\\b(?:(?<dow>${WEEKDAYS})\\.?(?<gap>,?\\s+))?(?<month>${month}|${short})(?<dot>\\.?)\\s+${date}(?:st|nd|rd|th)?(?!\\d)(?<year>,?\\s+${year}(?!\\d))?(?!,?\\s+\\d{4}(?!\\d))`;
}

/** "12/25", "12/25/26" and "12/25/2026" for this one day. */
function slashed(ymd: string): string {
  const [year, month, date] = ymd.split("-");
  const n = (part: string) => (part[0] === "0" ? `0?${part[1]}` : part);
  return `\\b${n(month)}/${n(date)}(?<slash>/${year}|/${year.slice(2)})?(?![\\d/])`;
}

/** True for "by Tuesday, December 29" or "on Dec 29" and 2026-12-29. */
function namesDay(text: string, ymd: string): boolean {
  return new RegExp(written(ymd), "i").test(text);
}

/* A date is the deadline only where the sentence says so. "By January 12" is one, "by the January 12 shoot",
   "by January 12 to 14" and "not until January 12" are not. */
const NOT_AHEAD = "(?<!\\b(?:not|never|instead of|rather than)\\s+(?:due\\s+)?)";
/** "by tomorrow, Thursday, December 24" and "by next Tuesday, December 29" say the day twice. */
const ASIDE = `(?:(?:today|tonight|tomorrow),?\\s+|(?:this|next)\\s+(?=(?:${WEEKDAYS})\\b))?`;
const GOES_ON = "at|by|and|or|so|for|to|if|when|with|without|in|on|from|morning|afternoon|evening|night|noon|midnight|end|then|but|because|since|via|before|after|as|unless|while|that|which|please|plus|too|also|instead|latest|using";
const ENDS = `(?!\\s*(?:,|and|or|to|through|[-\\u2013\\u2014])\\s*\\d{1,2}(?!\\d|:|\\s*[ap]\\.?m))(?=\\s*(?:$|[.,;:!?)\\]\\n])|\\s+[-\\u2013\\u2014]\\s|\\s+(?:${GOES_ON})\\b)`;

/** Somebody's own words between quotation marks. One that is never closed runs to the end. */
const QUOTED = /"[^"]*(?:"|$)|\u201c[^\u201d]*(?:\u201d|$)|\u00ab[^\u00bb]*(?:\u00bb|$)|(?<![\w'\u2019])['\u2018](?=[A-Za-z])(?:[^'\u2019]|['\u2019](?=\w))*(?:['\u2019]|$)/g;

/**
 * The day a sentence promises something for, as YYYY-MM-DD: a month and a day that stand directly behind by, before,
 * on or no later than. said is the User's calendar day on which the words were said, and gives the year.
 * The day of an event ("for the January 12 shoot", "moved to February 3") is not one, and neither is what somebody
 * is quoted with. Null when no day or more than one is left: then a person is asked for it.
 */
export function dayNamed(text: string, said: string): string | null {
  const [year, month, day] = said.split("-").map(Number);
  const own = text.replace(QUOTED, "\u0000");
  const behind = (word: string) => Array.from(new Set(Array.from(own.matchAll(new RegExp(`${NOT_AHEAD}\\b(?:${word})\\s+${ASIDE}(?:(?:${WEEKDAYS})\\.?,?\\s+)?((?:${MONTH})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+\\d{4}(?!\\d))?)${ENDS}`, "gi")), (m) => (word === "on" && EVENT.test(own.slice(0, m.index)) ? [] : datesInText(m[1][0].toUpperCase() + m[1].slice(1), { year, month, day }))).flat()));
  const due = behind("by|before|no\\s+later\\s+than");
  const days = due.length ? due : behind("on");
  return days.length === 1 ? ymdOf(days[0]) : null;
}

const MONTH = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec";
/** "Book a photographer for the shoot on January 12": the day belongs to the shoot. */
const EVENT = /\b(?:for|before|after|about|at|to|of|until|than)\s+(?:the|a|an|her|his|their|our|\w+'s)\s[^,.;:]*$/i;

/**
 * The text with its deadline moved from one day to another, in the way the text writes it. Only a full written date
 * that stands directly behind by, before, due, until or no later than is the deadline. Every other mention stays:
 * the day of a tour, a weekday alone, "the 2nd", and whatever stands between quotation marks. A deadline left
 * unchanged does little harm, since the stored day and the first line of the ticket say which day counts.
 */
export function moveDay(text: string, from: string | string[], to: string): string {
  const now = dayParts(to);
  const quoted = Array.from(text.matchAll(QUOTED), (m) => [m.index, m.index + m[0].length]);
  const short = (word: string, full: string) => word.length < 5 && word.toLowerCase() !== full.toLowerCase();
  const [year, month, date] = to.split("-").map(Number);
  const forms = [from].flat().filter((day) => day !== to).flatMap((day) => [{ day, form: written(day) }, { day, form: slashed(day) }, { day, form: `\\b${day}\\b` }]);
  // Every place is found in the text as it was, so a day moved once is never moved again.
  const changes = forms.flatMap(({ day, form }) =>
    Array.from(text.matchAll(new RegExp(`${NOT_AHEAD}\\b(?<word>(?:by|before|due|until|no\\s+later\\s+than)\\s+)${ASIDE}(?:${form})${ENDS}`, "gi")), (m) => {
      const g = m.groups ?? {};
      const old = dayParts(day);
      const words = g.month
        ? `${g.dow ? `${short(g.dow, old.weekday) ? now.weekday.slice(0, 3) : now.weekday}${g.gap}` : ""}${short(g.month, old.month) ? `${now.month.slice(0, 3)}${g.dot}` : now.month} ${now.date}${g.year ? `, ${now.year}` : ""}`
        : m[0].endsWith(day) ? to : `${month}/${date}${g.slash ? `/${String(year).slice(1 - g.slash.length)}` : ""}`;
      return { start: m.index, end: m.index + m[0].length, words: `${g.word}${words}`, sure: /^(?:by|due|no)/i.test(g.word) };
    }),
  );
  const own = changes.filter((c) => !quoted.some(([start, end]) => c.start < end && c.end > start));
  // "Dana is away until December 25. Pull comps by December 25." Next to a plain deadline, until and before say something else.
  const sure = own.filter((c) => c.sure);
  return (sure.length ? sure : own)
    .sort((a, b) => b.start - a.start)
    .reduce((out, c) => out.slice(0, c.start) + c.words + out.slice(c.end), text);
}

/** True when two sentences say the same apart from the day: the one day each of them names. This only compares, so it reads a weekday too. */
function sameButDay(before: string, after: string, from: string, to: string, said: string): boolean {
  const bare = (text: string, day: string) => {
    const alone = `\\b(?:this |next )?${dayParts(day).weekday}\\b(?!,? [A-Z][a-z]+ \\d)`;
    const tomorrow = Date.parse(day) - Date.parse(said) === DAY_MS ? "|\\btomorrow\\b" : "";
    return oneLine(text).replace(new RegExp(`${written(day).replace(/\?<\w+>/g, "")}|${slashed(day).replace(/\?<\w+>/g, "")}|${alone}${tomorrow}`, "gi"), "#").replace(/[.\s]+$/, "").toLowerCase();
  };
  const [one, two] = [bare(before, from), bare(after, to)];
  return oneLine(before) === oneLine(after) || moveDay(before, from, to) === after || (one === two && one.split("#").length === 2);
}

/* ---------- A correction on a ticket ---------- */

const CORRECTION = /^(?:Corrected by [^\n:]{1,60}: |[^\s:]{1,60} changed the day from |After "[^"\n]{1,140}": )[^\n]*(?:\n+|$)/;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const firstOf = (name: string | null | undefined) => oneLine((name ?? "").replace(/:/g, " ")).split(" ")[0];

/**
 * "Corrected by Jarvis: Dana's budget is $950,000."
 * With a due day that the User changed: "... Due Monday, December 28." or "... No due date."
 * A sentence that names the day itself is not told it twice.
 */
export function correctionLine(name: string | null | undefined, statement: string, due?: string | null): string {
  const first = firstOf(name) || "the User";
  const said = oneLine(statement);
  if (due === undefined || (due && namesDay(said, due))) return `Corrected by ${first}: ${said}`;
  return `Corrected by ${first}: ${/[.!?]$/.test(said) ? said : `${said}.`} ${due ? `Due ${longDay(due)}.` : "No due date."}`;
}

/** What a User changed on a note. due is there only when they set the day, day_from only when the day is all they changed. */
export interface Changed {
  statement: string;
  due?: string | null;
  day_from?: string;
}

/** The first line of a ticket for a correction: "Carol changed the day from Friday, December 25 to Wednesday, December 30." */
export function changeLine(name: string | null | undefined, c: Changed): string {
  if (c.day_from && c.due) return `${firstOf(name) || "User"} changed the day from ${longDay(c.day_from)} to ${longDay(c.due)}.`;
  return correctionLine(name, c.statement, c.due);
}

/**
 * What a note says after its User corrected it. sent holds what the screen sent: a sentence, a day, or both.
 * The sentence and the day always agree afterwards:
 * a day sent without a new sentence replaces the old deadline in the sentence, and a sentence that promises another
 * day than before moves the day with it. Null when nothing changes.
 */
export function corrected(note: { section: string; statement: string; follow_up_date: string | null }, sent: { statement: string; due?: string | null }, said: string, standing: Changed | null): Changed & { follow_up_date: string | null } | null {
  const old = note.follow_up_date;
  let { statement } = sent;
  let due = sent.due === undefined ? old : sent.due;
  if (sent.due === undefined) {
    const named = dayNamed(statement, said);
    // A date the note already had is not news. A note with no day gets one only when it is a promise.
    if (named && named !== old && named !== dayNamed(note.statement, said) && (old || note.section === "next_steps")) due = named;
  } else if (old && due && due !== old && dayNamed(statement, said) !== due) statement = moveDay(statement, old, due).slice(0, 400);
  const moved = due !== old;
  if (statement === note.statement && !moved) return null;
  // Once the User has set the day, every later correction names it too.
  const day = moved || (standing && "due" in standing) ? { due } : {};
  // Changing the day twice reads as one change, from the first day to the last.
  const onlyDay = moved && old && due && (!standing || standing.day_from) && sameButDay(note.statement, statement, old, due, said);
  const from = standing?.day_from ?? old;
  return { statement, follow_up_date: due, ...day, ...(onlyDay && from && from !== due ? { day_from: from } : {}) };
}

/**
 * The first line of a ticket after the VA changed the day of its note. "Carol changed the day from ... to ..." no longer
 * holds then, and neither does the due day at the end of a correction. What the User wrote themselves stays.
 * A line about a later conversation says what the note says now.
 */
export function lineAfterMove(line: string | null, now: { statement: string; due: string }): string | null {
  if (!line) return null;
  const after = /^After "([^"]+)": /.exec(line);
  if (after) return afterLine(after[1], now.statement, now.due);
  if (/^[^\s:]{1,60} changed the day from /.test(line)) return null;
  return line.replace(/ (?:Due [A-Z][a-z]+, [A-Z][a-z]+ \d{1,2}|No due date)\.$/, "");
}

/**
 * The first line of a ticket after a correction. When only the day was corrected, a line about a later conversation
 * stays with the new day in it: the text under it may still name the old price.
 */
export function lineAfterCorrection(was: string | null, line: string, now: { statement: string; due: string | null }): string {
  const after = / changed the day from /.test(line) ? /^After "([^"]+)": /.exec(was ?? "") : null;
  return after ? afterLine(after[1], now.statement, now.due) : line;
}

/** The first line of a ticket when it is a correction, or null. */
export function correctionIn(description: string): string | null {
  return CORRECTION.exec(description)?.[0].trimEnd() || null;
}

/**
 * The first line of a ticket whose promise was made anew in a later conversation:
 * After "Connie called": Diane will send the comps by Tuesday, December 29.
 * The day is said behind it when it moved and the sentence does not name it.
 */
export function afterLine(title: string, statement: string, due?: string | null): string {
  const said = oneLine(statement);
  const day = due && !namesDay(said, due) ? ` Due ${longDay(due)}.` : "";
  return `After "${oneLine(title).replace(/["\u201c\u201d]/g, "'").slice(0, 140)}": ${day && !/[.!?]$/.test(said) ? `${said}.` : said}${day}`;
}

/** The ticket's own text, without the line of a correction. */
export const withoutCorrection = (description: string) => description.replace(CORRECTION, "");

/** The ticket's text with this correction as its first line, in place of an earlier one. Null takes the line away. */
export function withCorrection(description: string, line: string | null): string {
  const rest = withoutCorrection(description);
  if (!line) return rest;
  return rest ? `${line}\n\n${rest}` : line;
}

/* ---------- The same work twice ---------- */

const SUBJECTS: [string, RegExp][] = [
  ["sales", /\b(sales?|sold|comparables?|comps?|prices?|pricing)\b/i],
  ["hoa", /\bhoa\b/i],
  ["permit", /\bpermits?\b/i],
  ["tax", /\btax(es)?\b/i],
  ["school", /\bschools?\b/i],
  ["inspection", /\binspect(ions?|ors?)\b/i],
  ["mortgage", /\bmortgages?\b/i],
];

const SUFFIX: Record<string, string> = { street: "st", avenue: "ave", court: "ct", road: "rd", drive: "dr", lane: "ln", place: "pl", boulevard: "blvd", terrace: "ter", circle: "cir", parkway: "pkwy", highway: "hwy" };
const KIND = "Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy";
/** "1840 S Field Ct", "55 Alder", "Alder Court". A number alone, such as "3 recent sales", is not an address. */
const ADDRESS = new RegExp(`\\b(?:(\\d{1,6})\\s+)?((?:(?:[NSEW]{1,2}|North|South|East|West)\\.?\\s+)?(?:(?:[A-Z][A-Za-z']+|\\d+(?:st|nd|rd|th))\\s+){1,3}(?:${KIND})\\b|(?:[A-Z][a-z']+))`, "g");

interface Address {
  number: string | null;
  street: string;
}

function addresses(text: string): Address[] {
  const found: Address[] = [];
  for (const m of text.matchAll(ADDRESS)) {
    const words = m[2].toLowerCase().replace(/\./g, "").split(/\s+/);
    const typed = words.length > 1;
    // One capitalised word is a street only behind a number: "55 Alder". A sentence is full of the other kind.
    if (!typed && !m[1]) continue;
    const kept = words.filter((w) => !/^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w));
    const last = kept[kept.length - 1];
    const street = typed && (SUFFIX[last] || Object.values(SUFFIX).includes(last) || last === "way") ? kept.slice(0, -1).join(" ") : kept.join(" ");
    if (street) found.push({ number: m[1] ?? null, street });
  }
  return found;
}

const samePlace = (a: Address, b: Address) => a.street === b.street && (!a.number || !b.number || a.number === b.number);

export interface Work {
  title: string;
  category?: string | null;
  description?: string | null;
}

const subjects = (title: string) => {
  // Homes for sale are a search, not a look at past sales.
  const text = title.replace(/\bfor[ -]sale\b/gi, " ");
  return SUBJECTS.filter(([, words]) => words.test(text)).map(([key]) => key);
};

/**
 * True when a suggestion is work that is already open: the same category, the same subject, and not about two
 * different addresses. In doubt it says no. One suggestion too many is dismissed in a tap, a missing one is never seen.
 */
export function sameWork(a: Work, b: Work): boolean {
  if ((a.category || "Research") !== (b.category || "Research")) return false;
  const [one, two] = [subjects(a.title), subjects(b.title)];
  if (one.length === 0 || one.join() !== two.join()) return false;
  const [here, there] = [a, b].map((w) => addresses(`${w.title}. ${w.description ?? ""}`));
  return here.length === 0 || there.length === 0 || here.some((x) => there.some((y) => samePlace(x, y)));
}
