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

/**
 * Leaves out a note when every figure in it is already in a note above. `keep` names the notes that always stay.
 * So do a promise, a request and any note with a day: this list is where its day is put right.
 */
export function withoutRepeats<T extends { statement: string; section?: string; follow_up_date?: string | null }>(notes: T[], keep: (note: T) => boolean): T[] {
  const told = new Set<string>();
  return notes.filter((note) => {
    const figures = figureParts(note.statement).filter((p) => p.figure).map((p) => meaning(p.text));
    const repeats = figures.length > 0 && figures.every((f) => f.needs.every((x) => told.has(x)));
    if (repeats && note.section !== "next_steps" && !note.follow_up_date && !keep(note)) return false;
    figures.forEach((f) => f.tells.forEach((x) => told.add(x)));
    return true;
  });
}

/** Whether the words of a note were corrected after the summary of its conversation was written. A day that moved beside them is not in the words. */
export function rewordedSince(note: { statement: string; corrected_from?: string; summary_newer?: boolean }): boolean {
  return !!note.corrected_from && note.corrected_from.trim() !== note.statement.trim() && !note.summary_newer;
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
/** A slash date without a year counts only behind one of these. "The 3/2 in Oak Park" and "a 2/1 buydown" are no dates. */
const DATE_NEXT = /\b(?:by|on|before|until|due|no\s+later\s+than)\s+$/i;
/** A date behind one of these is not the day the work is due. */
const NOT_DUE = /\b(?:not|after|instead\s+of|from|(?<!\bno\s+later\s+)than)\s+(?:(?:by|on|before|until|the)\s+)?$/i;
/** A date without a year further ahead than this is more likely one that has just passed. */
const FAR_DAYS = 300;
/** "by 1/2 mile" is no date. */
const FRACTION = /^[\s-]*(?:an?\s+)?(?:acres?|baths?|bathrooms?|miles?|points?|percent|inch(?:es)?|hours?|years?|of)\b|^%/i;

interface Mention {
  match: RegExpMatchArray;
  start: number;
  /** As it was typed, to tell it again in a changed sentence. */
  key: string;
  /** YYYY-MM-DD. Null when it is unclear: no such day, or a weekday that does not fit the date. */
  day: string | null;
  /** It can be taken as the due day. */
  due: boolean;
}

/** The dates a sentence names, in order. A date without a year is `due` when it can be, or else the next such date from today on. */
function mentions(text: string, today: string, due?: string | null): Mention[] {
  const found: Mention[] = [];
  for (const match of text.matchAll(NAMED)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const key = match[0].toLowerCase().replace(/[\s,.]+/g, " ").trim();
    const head = text.slice(0, start);
    const denied = NOT_DUE.test(head);
    if (g.rel) {
      found.push({ match, start, key, day: plus(today, /^tom/i.test(g.rel) ? 1 : 0), due: !denied });
      continue;
    }
    // "Dana may 5 times out of ten" is not a date.
    if (g.month === "may" && !g.dow && !/\b(?:by|on|than|until|before|after)\s+$/i.test(head)) continue;
    if (g.m && !g.y && !g.dow && (!DATE_NEXT.test(head) || FRACTION.test(text.slice(start + match[0].length)))) continue;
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
    const clear = !!day && fits(day);
    found.push({ match, start, key, day: clear ? day! : null, due: clear && !denied && day! >= today && (!!said || day! <= plus(today, FAR_DAYS)) });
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

/** The sentence and its day, as they stood when the box opened or when she last picked a day by hand. */
export interface Base {
  text: string;
  /** YYYY-MM-DD, or empty. */
  day: string;
}

/**
 * What a changed sentence does to the Due field beside it, by the dates it named before and names now.
 * Undefined: nothing. A day: it named the due day, and now one other that can be due. Null: only she can say.
 * `said` is the day of the conversation and `today` the day she types, both in the User's time zone.
 */
export function dayAfterCorrection(base: Base, after: string, said: string, today: string): string | null | undefined {
  const due = base.day || null;
  // An old "tomorrow", or a date saved with the wrong weekday, stands for the due day as long as it is there.
  const was = mentions(base.text, today, due);
  const before = new Map(was.map((m) => [m.key, due && named(m, due, said, today) ? due : (m.day ?? m.key)]));
  const now = mentions(after, today, due).map((m) => ({ ...m, is: before.get(m.key) ?? m.day ?? m.key }));
  const old = new Set(before.values());
  const names = new Set(now.map((m) => m.is));
  const same = [...names].filter((x) => old.has(x)).length;
  if (same === old.size && same === names.size) return undefined;
  if (!due || !old.has(due)) return null;
  if (names.has(due)) return names.size === old.size ? undefined : null;
  const can = new Set(now.filter((m) => m.due).map((m) => m.is));
  if (can.size !== 1) return null;
  const [one] = [...can];
  const times = (list: { due: boolean; is: string }[]) => list.filter((m) => m.due && m.is === one).length;
  // A date that only stays behind is another day's, a tour or a closing. It is the due day when she wrote it anew.
  return times(now) > times(was.map((m) => ({ due: m.due, is: before.get(m.key) ?? "" }))) ? one : null;
}

/** What people said, word for word. */
const QUOTED = /"[^"]*(?:"|$)|“[^”]*(?:”|$)|(?<!\w)['‘](?:[^'’]|['’](?=\w))*['’](?!\w)/g;

/**
 * The sentence with its deadline `from` put on `to`, in the form it was written in, and what it says there now.
 * Null unless exactly one date is `from`, directly behind "by" or "no later than", outside quotation marks.
 */
export function deadlineMoved(text: string, from: string, to: string, said: string, today: string): { text: string; says: string } | null {
  const [m, second] = mentions(text, today, from).filter((x) => named(x, from, said, today));
  if (!m || second || from === to) return null;
  const by = /\b(?:by|no\s+later\s+than)\s+$/i.exec(text.slice(0, m.start));
  if (!by || [...text.matchAll(QUOTED)].some((q) => m.start > q.index && m.start < q.index + q[0].length)) return null;
  const date = inForm(m.match, to);
  return { text: text.slice(0, m.start) + date + text.slice(m.start + m.match[0].length), says: by[0] + date };
}

/** "Wednesday, December 30" */
const fullDay = (day: string) => `${DAY_NAMES[weekday(day)]}, ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`;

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

/* ---------- the Fix box ---------- */

/** What stands in the Fix box of one note: the sentence and its day, two things she controls. */
export interface Fix extends Base {
  base: Base;
  /** The words changed which days they name. Only she can say when it is due now. */
  asked: boolean;
  /** The words moved Due. */
  moved: boolean;
  /** The last real day that stood in Due, for the date in the sentence that follows it. */
  last: string;
  /** Her own sentence and its day, before the date in it followed the picked day, and what it says there now. */
  hers: (Base & { says: string }) | null;
  /** She put her words back, so they stay hers while the box is open. */
  kept: boolean;
}

export function openFix(text: string, day: string | null | undefined): Fix {
  const base = { text, day: day ?? "" };
  return { ...base, base, asked: false, moved: false, last: base.day, hers: null, kept: false };
}

/** She types. `datable` is a note that has a day, or a promise or request that can have one. */
export function typeFix(fix: Fix, text: string, datable: boolean, said: string, today: string): Fix {
  const to = datable ? dayAfterCorrection(fix.base, text, said, today) : undefined;
  const next = { ...fix, text, hers: null };
  if (to === null) return { ...next, day: "", last: "", asked: true, moved: false };
  if (to) return { ...next, day: to, last: to, asked: false, moved: true };
  return fix.asked || fix.moved ? { ...next, day: fix.base.day, last: fix.base.day, asked: false, moved: false } : next;
}

/** A day a note can have. While a year is being typed it reads as year 2 or 20. */
const usable = (day: string) => day >= "2000" && day < "2100" && !Number.isNaN(at(day)) && plus(day, 0) === day;

/** She picks a day by hand, or takes it away. A deadline in the sentence that was the old day follows. */
export function pickFix(fix: Fix, day: string, said: string, today: string): Fix {
  const next = { ...fix, day, asked: false, moved: false };
  if (!day) return { ...next, base: { text: fix.text, day } };
  if (!usable(day)) return next;
  // Worked out from her own words each time, so passing through other days leaves no trace.
  const own = fix.hers ?? { text: fix.text, day: fix.last };
  const moved = !fix.kept && own.day ? deadlineMoved(own.text, own.day, day, said, today) : null;
  const text = moved?.text ?? own.text;
  return { ...next, text, last: day, base: { text, day }, hers: moved && { text: own.text, day: own.day, says: moved.says } };
}

/** "Keep my words": her sentence comes back beside the day she picked. */
export function keepWords(fix: Fix): Fix {
  if (!fix.hers) return fix;
  const { text } = fix.hers;
  return { ...fix, text, base: { text, day: fix.day }, hers: null, kept: true };
}

/** Why it cannot be saved yet, or null. */
export function missingInFix(fix: Fix): string | null {
  if (!fix.text.trim()) return "Write what is right.";
  if (fix.asked) return "Set the day it is due.";
  return fix.day && !usable(fix.day) ? "Choose a date." : null;
}
