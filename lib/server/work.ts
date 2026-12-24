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
function written(ymd: string): RegExp {
  const { month, date, year } = dayParts(ymd);
  const short = month === "September" ? "Sept?" : month.slice(0, 3);
  return new RegExp(`\\b(?:(${WEEKDAYS})\\.?(,?\\s+))?(${month}|${short})\\.?\\s+${date}(?:st|nd|rd|th)?(?!\\d)(,?\\s+${year}(?!\\d))?(?!,?\\s+\\d{4}(?!\\d))`, "gi");
}

/** True for "by Tuesday, December 29" or "on Dec 29" and 2026-12-29. */
function namesDay(text: string, ymd: string): boolean {
  return written(ymd).test(text);
}

/**
 * The one day a sentence names as a month and a day, as YYYY-MM-DD: "by Thursday, December 24, at 5 PM".
 * said is the User's calendar day on which the words were said, and gives the year. With several days in it the
 * one behind "by" counts. When that does not settle it either, the sentence names no day.
 */
export function dayNamed(text: string, said: string): string | null {
  const [year, month, day] = said.split("-").map(Number);
  const read = (t: string) => Array.from(new Set(datesInText(t, { year, month, day })));
  const all = read(text);
  if (all.length === 1) return ymdOf(all[0]);
  const promised = Array.from(text.matchAll(new RegExp(`\\b(?:by|before)\\s+(?:(?:${WEEKDAYS})\\.?,?\\s+)?((?:[A-Z][a-z]{2,8})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?)(?!\\d)`, "g"))).flatMap((m) => read(m[1]));
  return new Set(promised).size === 1 ? ymdOf(promised[0]) : null;
}

/**
 * The text with one day in place of another, wherever it names the old one, in the way the text writes it.
 * A weekday alone counts only where it says when something is due ("by Friday"), and "tomorrow" only when it was
 * said the day before. Both become the full new day, since a weekday alone could be read as an earlier week.
 */
export function moveDay(text: string, from: string, to: string, said?: string | null): string {
  if (from === to) return text;
  const [old, now] = [dayParts(from), dayParts(to)];
  const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
  let out = text.replace(written(from), (_all, weekday?: string, gap?: string, month?: string, year?: string) => {
    const short = (word: string, full: string) => (word.length < 5 && word.toLowerCase() !== full.toLowerCase() ? full.slice(0, 3) : full);
    const day = `${short(month ?? "", old.month) === old.month ? now.month : now.month.slice(0, 3)} ${now.date}`;
    return `${weekday ? `${short(weekday, old.weekday).length === 3 ? now.weekday.slice(0, 3) : now.weekday}${gap}` : ""}${day}${year ? `, ${now.year}` : ""}`;
  });
  out = out.replaceAll(from, to);
  out = out.replace(new RegExp(`\\bthe ${nth(old.date)}\\b(?! (?:of|floor|street|avenue))`, "gi"), old.month === now.month ? `the ${nth(now.date)}` : longDay(to));
  out = out.replace(new RegExp(`\\b(by|before|due|until|on|for) (?:this )?${old.weekday}\\b(?=$|[.;!?)\\n]|,(?! ?[A-Z][a-z]+ \\d)| (?:at|and|or|so|with|morning|afternoon|evening|night|noon)\\b)`, "gi"), (_all, word: string) => `${word} ${longDay(to)}`);
  if (said && Date.parse(from) - Date.parse(said) === DAY_MS) out = out.replace(/\b(?:(on|by|for|before|until) )?tomorrow\b(?!'s)/gi, (_all, word?: string) => `${word ?? "on"} ${longDay(to)}`);
  return out;
}

/** True when two sentences say the same apart from the day: one names the old day where the other names the new one. */
function sameButDay(before: string, after: string, from: string, to: string, said?: string | null): boolean {
  const bare = (t: string) => moveDay(oneLine(t), from, to, said).replace(written(to), "#").replace(/[.\s]+$/, "").toLowerCase();
  return bare(before) === bare(after);
}

/* ---------- A correction on a ticket ---------- */

const CORRECTION = /^(?:Corrected by [^\n:]{1,60}: |[^\s:]{1,60} changed the day from )[^\n]*(?:\n+|$)/;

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
 * a day sent without a new sentence replaces the old day in the sentence, and a sentence that names another day
 * than before moves the day with it. Null when nothing changes.
 */
export function corrected(note: { section: string; statement: string; follow_up_date: string | null }, sent: { statement: string; due?: string | null }, said: string, standing: Changed | null): Changed & { follow_up_date: string | null } | null {
  const old = note.follow_up_date;
  let { statement } = sent;
  let due = sent.due === undefined ? old : sent.due;
  if (sent.due === undefined) {
    const named = dayNamed(statement, said);
    // A date the note already had is not news. A note with no day gets one only when it is a promise.
    if (named && named !== old && named !== dayNamed(note.statement, said) && (old || note.section === "next_steps")) due = named;
  } else if (old && due && due !== old && !namesDay(statement, due)) statement = moveDay(statement, old, due, said).slice(0, 400);
  const moved = due !== old;
  if (statement === note.statement && !moved) return null;
  // Once the User has set the day, every later correction names it too.
  const day = moved || (standing && "due" in standing) ? { due } : {};
  // Changing the day twice reads as one change, from the first day to the last.
  const onlyDay = moved && old && due && (!standing || standing.day_from) && sameButDay(note.statement, statement, old, due, said);
  const from = standing?.day_from ?? old;
  return { statement, follow_up_date: due, ...day, ...(onlyDay && from && from !== due ? { day_from: from } : {}) };
}

/** The first line of a ticket when it is a correction, or null. */
export function correctionIn(description: string): string | null {
  return CORRECTION.exec(description)?.[0].trimEnd() || null;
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
