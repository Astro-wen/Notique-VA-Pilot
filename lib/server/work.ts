/**
 * Small rules about work that is opened from notes: what a User's correction looks like on a ticket,
 * and when a suggestion is work the VA already has. Pure functions, so they can be tested as they are.
 */

/* ---------- Days written in a sentence ---------- */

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

/**
 * This one day as a full date: "Friday, December 25", "Dec 25th, 2026", "12/25", "Friday 12/25/26".
 * It only looks for a day that is already known. No day is ever taken out of a sentence, and none is written into one.
 */
export function dayForm(ymd: string): RegExp {
  const { month, date, year } = dayParts(ymd);
  const short = month === "September" ? "Sept?" : month.slice(0, 3);
  const n = (part: string) => (part[0] === "0" ? `0?${part[1]}` : part);
  const [, mm, dd] = ymd.split("-");
  const long = `(?:${month}|${short})\\.?\\s+${date}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+${year}(?!\\d))?(?!,?\\s+\\d{4}(?!\\d))`;
  const slashed = `${n(mm)}/${n(dd)}(?:/${year}|/${String(year).slice(2)})?(?![\\d/])`;
  return new RegExp(`\\b(?:(?:${WEEKDAYS})\\.?,?\\s+)?(?:${long}|${slashed})`, "gi");
}

/** True for "by Tuesday, December 29" or "on 12/29" and 2026-12-29. */
const namesDay = (text: string, ymd: string) => dayForm(ymd).test(text);

/** True when two sentences say the same apart from the one day each of them names. This only compares. */
function sameButDay(before: string, after: string, from: string, to: string): boolean {
  if (oneLine(before) === oneLine(after)) return true;
  const bare = (text: string, day: string) => oneLine(text).replace(dayForm(day), "#").replace(/[.\s]+$/, "").toLowerCase();
  const [one, two] = [bare(before, from), bare(after, to)];
  return one === two && one.split("#").length === 2;
}

/* ---------- Text that has to be shorter ---------- */

/** The text up to a length, never cut in the middle of a word. */
export function cutWords(text: string, max: number): string {
  const all = text.trim();
  if (all.length <= max) return all;
  const part = all.slice(0, max + 1);
  const end = part.search(/\s\S*$/);
  return (end > 0 ? part.slice(0, end) : cutWhole(all, max)).replace(/[\s,;:]+$/, "");
}

/** The same without a word to stop at. It ends between two characters as a person sees them: an emoji or an accented letter stays whole. */
function cutWhole(text: string, max: number): string {
  let end = 0;
  for (const { index, segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    if (index + segment.length > max) break;
    end = index + segment.length;
  }
  return text.slice(0, end);
}

/** The same for a title. One that is cut never ends on half a day: "... for the listing by December". */
export function cutTitle(text: string, max = 140): string {
  const all = text.trim();
  if (all.length <= max) return all;
  const cut = cutWords(all, max);
  return cut.replace(/[\s,;:]+by(?:\s+\S+){0,4}$/i, "").trim() || cut;
}

/** The same for a list in a sentence: it ends at a whole item where there is one, else at a whole word. */
export function cutItems(text: string, max: number): string {
  const cut = cutWords(text, max);
  if (cut.length === text.trim().length) return cut;
  const item = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("; "), cut.lastIndexOf(". "));
  return item > max / 2 ? cut.slice(0, item) : cut;
}

/* ---------- A correction on a ticket ---------- */

/** The first line of a ticket that the product wrote: a correction, a later conversation, or a day. One at most, the newest. */
const CORRECTION = /^(?:Corrected by [^\n:]{1,60}: |[^\s:]{1,60} (?:changed the day from|set the day to) (?=[A-Z][a-z]+day, )|After "[^"\n]{1,140}": )[^\n]*(?:\n+|$)/;
export const DAY_LINE = /^[^\s:]{1,60} (?:changed the day from|set the day to) /;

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

/** What a User changed on a note. due is there only when they set the day (null: took it away), day_from only when the day is all they changed. */
export interface Changed {
  statement: string;
  due?: string | null;
  day_from?: string;
}

/** What the log keeps of a correction. */
export const kept = (d: Changed): Changed => ({ statement: d.statement, ...("due" in d ? { due: d.due } : {}), ...(d.day_from ? { day_from: d.day_from } : {}) });

/** "Carol changed the day from Friday, December 25 to Wednesday, December 30." */
export const dayChanged = (name: string | null | undefined, from: string, to: string) => `${firstOf(name) || "User"} changed the day from ${longDay(from)} to ${longDay(to)}.`;

/** What the thread says when the day is taken away. The first line of the ticket goes with it. */
export const dayRemoved = (name: string | null | undefined) => `${firstOf(name) || "User"} removed the day.`;

/** The first line of a ticket for a correction. Null when all that was done is taking the day away: then no line tells it. */
export function changeLine(name: string | null | undefined, c: Changed): string | null {
  if (c.day_from && "due" in c) return c.due ? dayChanged(name, c.day_from, c.due) : null;
  return correctionLine(name, c.statement, c.due);
}

/**
 * What a note says after its User corrected it. sent holds what the screen sent: the sentence and the day are two
 * separate things, and each is stored as it was sent. Null when nothing changes.
 */
export function corrected(note: { statement: string; follow_up_date: string | null }, sent: { statement: string; due?: string | null }, standing: Changed | null): (Changed & { follow_up_date: string | null }) | null {
  const old = note.follow_up_date ?? null;
  const { statement } = sent;
  const due = sent.due === undefined ? old : sent.due;
  const moved = due !== old;
  if (statement === note.statement && !moved) return null;
  // Once the User has set the day, every later correction names it too.
  const day = moved || (standing && "due" in standing) ? { due } : {};
  // Changing the day twice reads as one change, from the first day to the last.
  const from = standing?.day_from ?? old;
  const onlyDay = moved && from && (!standing || standing.day_from) && (statement === note.statement || (old && due && sameButDay(note.statement, statement, old, due)));
  return { statement, follow_up_date: due, ...day, ...(onlyDay && from !== due ? { day_from: from } : {}) };
}

/** What the thread and the first line of a ticket say when the VA sets its day. */
export const daySet = (name: string, day: string) => `${firstOf(name) || "Your assistant"} set the day to ${longDay(day)}.`;

/** Any way a sentence names a day. Only to leave a sentence out, never to read a day from it. */
const MONTHS = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const ANY_DAY = new RegExp(`\\b(?:(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}/\\d{1,2}|the\\s+\\d{1,2}(?:st|nd|rd|th)|today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b`, "i");

/** The due day behind a line: " Due Monday, December 28." */
const DUE = / (?:Due [A-Z][a-z]+, [A-Z][a-z]+ \d{1,2}|No due date)\.$/;

/**
 * The first line of a ticket once its day is taken away: a line about a day goes, and so does one about a later
 * conversation whose sentence names a day. Behind any other line only the due day goes.
 */
export function lineWithoutDay(line: string | null): string | null {
  if (!line || DAY_LINE.test(line)) return null;
  const bare = line.replace(DUE, "");
  return bare.startsWith('After "') && ANY_DAY.test(bare.slice(bare.indexOf('": '))) ? null : bare;
}

/**
 * The first line of a ticket as the draft writer reads it. The day a request is needed by says nothing about the client,
 * so it is left out: it would be read as the day of what the request is about. `itsDay`: the day is the one of the very
 * thing that is arranged ("book the photographer for"), and not a deadline.
 */
export function lineForDraft(line: string | null, itsDay: boolean): string | null {
  if (!line || itsDay) return line;
  return DAY_LINE.test(line) ? null : line.replace(DUE, "");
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

export interface Address {
  number: string | null;
  street: string;
}

export function addresses(text: string): Address[] {
  const found: Address[] = [];
  for (const m of text.matchAll(ADDRESS)) {
    const words = m[2].toLowerCase().replace(/\./g, "").split(/\s+/);
    const typed = words.length > 1;
    // One capitalised word is a street only behind a number: "55 Alder". A sentence is full of the other kind.
    if (!typed && !m[1]) continue;
    // "The Maple St condo" is on Maple St.
    const kept = words.filter((w, i) => !/^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w) && !(i === 0 && w === "the" && words.length > 2));
    const last = kept[kept.length - 1];
    const street = typed && (SUFFIX[last] || Object.values(SUFFIX).includes(last) || last === "way") ? kept.slice(0, -1).join(" ") : kept.join(" ");
    if (street) found.push({ number: m[1] ?? null, street });
  }
  return found;
}

export const samePlace = (a: Address, b: Address) => a.street === b.street && (!a.number || !b.number || a.number === b.number);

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

/** A first title for a ticket from a note: "Morgan will send Ruth a pricing summary by Friday." becomes "Send Ruth a pricing summary". */
export function titleFrom(statement: string, first: string): string {
  const name = first.replace(/[^\p{L}\p{N}]/gu, ".");
  const rest = statement
    .trim()
    .replace(new RegExp(`^${name}(?:'s assistant)?\\s+(?:will(?:\\s+also)?|needs?(?:\\s+to)?|wants?(?:\\s+to)?|asked\\s+for|has\\s+to|promised\\s+to|is\\s+going\\s+to)\\s+`, "iu"), "")
    .replace(/[.\s]+$/, "")
    .replace(/,?\s+(?:by|before|on)\s+(?:(?:today|tonight|tomorrow|this|next|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)\b|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d)[^]*$/, "")
    .trim();
  return cutTitle(rest.charAt(0).toUpperCase() + rest.slice(1));
}
