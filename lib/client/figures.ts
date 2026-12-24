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
const plus = (day: string, days: number) => ymd(at(day) + days * DAY_MS);
const longDay = (day: string) => `${DAY_NAMES[weekday(day)]}, ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`;

// People type "december 30" and "Wed, Dec 30th" on a phone, so these read more than a written note holds.
const ANY_DAY = "(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\b\\.?";
const NAMED = new RegExp(
  [
    `(?:\\b(?<dow>${ANY_DAY})(?<gap>,?\\s+))?\\b(?<month>${MONTH})(?<dot>\\.?)\\s+(?<date>\\d{1,2})(?<nth>st|nd|rd|th)?\\b(?<year>,?\\s+(?:19|20)\\d{2}\\b)?`,
    "\\b(?<m>\\d{1,2})/(?<d>\\d{1,2})(?:/(?<y>\\d{4}|\\d{2}))?\\b",
    // "the 30th", but not "the 30th floor"
    "\\bthe\\s+(?<nthalone>\\d{1,2})(?:st|nd|rd|th)\\b(?=\\s*(?:$|[.,;!?)]|(?:at|and|but|or|so|with|in|if|from|to|not)\\b))",
    // tomorrow, tomorrow morning, the day after tomorrow, tonight, this afternoon
    "(?<rel>\\b(?:(?<after>the\\s+day\\s+after\\s+)?(?:tom+or+ow|tmrw)|today|tonight|tonite|this\\s+(?:morning|afternoon|evening))\\b)(?<relpart>\\s+(?:morning|afternoon|evening|night)\\b)?",
    `(?<next>\\b(?:next|this|this\\s+coming)\\s+)?\\b(?<alone>${DAY}|(?<=\\b(?:by|on|before|until|next|this|coming)\\s+)(?:Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\\b)\\b(?<part>\\s+(?:morning|afternoon|evening|night)\\b)?`,
  ].join("|"),
  "gi",
);

/** What stands right before the day of a promise: "by", "before", "no later than", also "by noon on" and "by end of day". */
const AT_THE_END = "(?:(?:the\\s+)?(?:end|close)\\s+of\\s+(?:the\\s+)?(?:day|business)(?:\\s+on)?\\s+|(?:noon|midnight|\\d{1,2}(?::\\d{2})?\\s?(?:[ap]\\.?m\\.?)?)(?:\\s+on)?,?\\s+)?";
const DEADLINE = new RegExp(`\\b(?:by|before|until|due(?:\\s+(?:by|on))?|(?:no|not)\\s+later\\s+than)\\s+${AT_THE_END}$`, "i");
const ON = /\bon\s+$/i;
/** "not Friday", "instead of Friday", "moved from Friday": the day it is no longer. */
const DENIED = new RegExp(`(?:\\bnot|n't|\\binstead\\s+of|\\brather\\s+than|\\bno\\s+longer|\\bfrom)\\s+(?:(?:by|on|due)\\s+${AT_THE_END})?$`, "i");
/** "every Friday" and "last Friday" are no day to come. */
const NO_DAY = /\b(?:every|each|last|past|previous|any)\s+$/i;
/** "before the January 12 shoot", "moved to February 3": the day of something else than the promise. */
const ELSEWHERE = /\b(?:the|for|to|since|after)\s+$/i;

type Role = "deadline" | "on" | "denied" | "event" | "elsewhere" | "plain";

interface NamedDay {
  /** YYYY-MM-DD */
  day: string;
  match: RegExpMatchArray;
  start: number;
  role: Role;
  /** Tomorrow, tonight, next Tuesday: counted from the day it was said. */
  relative: boolean;
  /** Typed in this correction. The other words were there before. */
  typed: boolean;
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
const nextWeekday = (name: number, said: string) => plus(said, ((name - weekday(said) + 6) % 7) + 1);
/** "Next Tuesday" said today: the Tuesday of the week that starts on the coming Monday. */
const inNextWeek = (name: number, today: string) => plus(nextWeekday(1, today), (name + 6) % 7);
/** The first day with this number, from today on: "the 5th". */
function nextNth(date: number, today: string): string | null {
  for (let i = 0; i < 3; i += 1) {
    const month = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + i, date));
    const day = ymd(month.getTime());
    if (month.getUTCDate() === date && day >= today) return day;
  }
  return null;
}

/** What a sentence is read with. */
interface Reading {
  /** The day of the conversation. */
  said: string;
  /** The day the note was due. */
  due: string | null;
  /** The sentence before it was corrected. Words it did not hold were typed now, so they count from `today`. */
  before?: string;
  today?: string;
}

/**
 * The days a note names, in order. In the note as it was, a weekday on its own is the first one after the talk, or
 * `due` when that is what it stands for. In words typed now it counts from today.
 */
function namedDays(text: string, { said, due, before, today = said }: Reading): NamedDay[] {
  const found: NamedDay[] = [];
  const kept = before === undefined ? null : namedDays(before, { said, due }).map((n) => ({ key: n.match[0].toLowerCase(), day: n.day }));
  // "Next Tuesday" can be a week further on. The note's own day says so.
  const weeks = due ? Math.max(0, Math.round((at(due) - at(nextWeekday(weekday(due), said))) / (7 * DAY_MS))) : 0;
  for (const match of text.matchAll(NAMED)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const lead = text.slice(0, start);
    const led = DEADLINE.test(lead) || ON.test(lead);
    const own = /^['’]s\b/.test(text.slice(start + match[0].length));
    const relative = !!g.rel || !!g.alone || !!g.nthalone;
    if (relative && NO_DAY.test(lead)) continue;
    const old = kept ? kept.findIndex((k) => k.key === match[0].toLowerCase()) : -1;
    const typed = !!kept && old < 0;
    let day: string | null = null;
    if (kept && old >= 0) day = kept.splice(old, 1)[0].day;
    else if (g.month) {
      // "Dana may 5 times out of ten" is not a date.
      if (g.month === "may" && !g.dow && !led) continue;
      day = resolve(g.year ? Number(g.year.replace(/\D/g, "")) : null, MONTH_NAMES.findIndex((m) => m.slice(0, 3).toLowerCase() === g.month.slice(0, 3).toLowerCase()), Number(g.date), typed ? today : said);
    } else if (g.m) {
      // "1/2 bath" and "3/4 acre" are not dates.
      if (!g.y && !led) continue;
      day = resolve(g.y ? Number(g.y.length === 2 ? `20${g.y}` : g.y) : null, Number(g.m) - 1, Number(g.d), typed ? today : said);
    } else if (g.nthalone) {
      // "the 2nd" is as often the second of something.
      if (!led) continue;
      const from = typed ? today : said;
      day = !typed && due && Number(due.slice(8)) === Number(g.nthalone) ? due : nextNth(Number(g.nthalone), from);
    } else if (g.rel) {
      // "Today's prices" says when something was looked up.
      if (own && /^today$/i.test(g.rel)) continue;
      day = plus(typed ? today : said, g.after ? 2 : /^t(?:om|m)/i.test(g.rel) ? 1 : 0);
    } else if (g.alone) {
      const name = DAY_NAMES.findIndex((n) => n.slice(0, 3).toLowerCase() === g.alone.slice(0, 3).toLowerCase());
      const next = /^next/i.test(g.next ?? "");
      if (typed) day = next ? inNextWeek(name, today) : !g.next && due && due >= today && weekday(due) === name ? due : nextWeekday(name, today);
      else day = due && weekday(due) === name ? due : plus(nextWeekday(name, said), next ? weeks * 7 : 0);
    }
    if (!day) continue;
    const role: Role = DENIED.test(lead) && !/later\s+than\s+$/i.test(lead) ? "denied" : own ? "event" : DEADLINE.test(lead) ? "deadline" : ON.test(lead) ? "on" : ELSEWHERE.test(lead) && !(g.rel && /\b(?:for|to)\s+$/i.test(lead)) ? "elsewhere" : "plain";
    found.push({ day, match, start, role, relative, typed });
  }
  return found;
}

/** The mention that says when the note is due after its words were corrected. See dayAfterCorrection. */
function dueMention(before: string, after: string, due: string | null, said: string, today: string): NamedDay | null | undefined {
  const was = namedDays(before, { said, due });
  const all = namedDays(after, { said, due, before, today });
  const fresh = (n: NamedDay) => !was.some((w) => w.day === n.day);
  const hadDue = !!due && was.some((w) => w.day === due);

  // A note without a day only gets one that is said to be when the thing is done.
  if (!due) {
    const said = all.filter((n) => fresh(n) && (n.role === "deadline" || n.role === "on" || (n.role === "plain" && n.relative)));
    const by = said.filter((n) => n.role === "deadline");
    const only = by.length ? by : said;
    return only.length && new Set(only.map((n) => n.day)).size === 1 ? only[0] : undefined;
  }

  const by = all.filter((n) => n.role === "deadline");
  if (by.some((n) => n.day === due)) return undefined;
  const now = all.filter((n) => n.role !== "denied");
  const weak = (n: NamedDay) => n.role === "event" || n.role === "elsewhere";
  const named = now.filter((n) => n.day === due);
  // "On December 30, for the tour on the 25th": the old day is still there, but only as the day of something else.
  const stands = named.some((n) => !weak(n)) || (named.length > 0 && !now.some((n) => fresh(n) && !weak(n) && n.role !== "plain"));
  const freshBy = by.filter(fresh);
  if (freshBy.length) {
    // "Sign on December 29, before January 5" is due on the 29th, also when the 5th becomes the 6th.
    const others = was.filter((w) => w.role === "deadline" && w.day !== due).length;
    if (!(stands && others && others >= by.length)) return freshBy[0];
  }
  if (stands) return undefined;

  const plain = now.filter((n) => n.role !== "event" && (n.role !== "elsewhere" || hadDue));
  const news = plain.filter(fresh);
  if (hadDue) {
    const place = was.findIndex((w) => w.day === due);
    if (!named.length && now.length === was.length && fresh(now[place])) return now[place];
    const best = news.find((n) => n.role === "on") ?? news.find((n) => n.role === "plain") ?? news[0];
    // The words named the day before and name none now.
    return best ?? null;
  }
  // The words never named the day. A date they already had, such as the one of a shoot, does not move it. One that came along does.
  return news.length === 1 && (now.length > was.length || (news[0].typed && !!news[0].match.groups?.rel)) ? news[0] : undefined;
}

/**
 * The day a note is due after its words were corrected from `before` to `after`. Undefined when the new words say
 * nothing new about it, and null when they named the day before and no longer name any. `due` is the day it had,
 * `said` the day of the conversation and `today` the day she types it, both in the User's time zone. With several
 * days in the sentence the one behind "by" or "before" counts.
 */
export function dayAfterCorrection(before: string, after: string, due: string | null, said: string, today = said): string | null | undefined {
  const found = dueMention(before, after, due, said, today);
  return found ? found.day : found;
}

/** Puts `day` in place of one mention, written the way the mention was. A weekday or "tomorrow" becomes the full date. */
function rewritten(text: string, { match, start }: NamedDay, day: string): string {
  const g = match.groups ?? {};
  const end = start + match[0].length;
  const [y, m, d] = day.split("-").map(Number);
  const name = DAY_NAMES[weekday(day)];
  const month = MONTH_NAMES[m - 1];
  let words = longDay(day);
  let rest = text.slice(end);
  if (g.month) {
    const short = g.month.length <= 4 && !/^(may|june|july)$/i.test(g.month);
    const nth = !g.nth ? "" : d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
    const dow = g.dow ? `${/day$/i.test(g.dow) ? name : name.slice(0, 3)}${g.gap}` : "";
    words = `${dow}${short ? month.slice(0, 3) + g.dot : month} ${d}${nth}${g.year ? `, ${y}` : ""}`;
  } else if (g.m) words = `${m}/${d}${g.y ? `/${String(y).slice(-g.y.length)}` : ""}`;
  else {
    const part = (g.relpart ?? g.part ?? (/^(?:tonight|tonite)$/i.test(g.rel ?? "") ? "night" : /^this\s/i.test(g.rel ?? "") ? g.rel.replace(/^this\s+/i, "") : "")).trim().toLowerCase();
    // "Tomorrow night at 8 PM" needs no "night" once it says 8 PM.
    if (part && !new RegExp(`^,?\\s+(?:at\\s+)?(?:${TIME}|noon|midnight)`).test(rest)) words += part === "night" ? " at night" : ` in the ${part}`;
    if (/^['’]s\s/.test(rest)) {
      words = `the ${words}`;
      rest = rest.slice(2);
    }
  }
  return text.slice(0, start) + words + rest;
}

/**
 * The same words with the day `from` changed to `to`, written the way the note writes it. Named more than once, only
 * the one behind "by" or "before" changes. As it was when that does not settle it. `typed` tells how to read a
 * sentence that is being corrected.
 */
export function withDay(text: string, from: string, to: string, said: string, typed: { before?: string; due?: string | null; today?: string } = {}): string {
  const named = namedDays(text, { said, ...typed, due: typed.due ?? from }).filter((n) => n.day === from && n.role !== "denied");
  const by = named.filter((n) => n.role === "deadline");
  const only = named.length === 1 ? named : by;
  return only.length === 1 ? rewritten(text, only[0], to) : text;
}

/**
 * The corrected sentence as it is saved: "tomorrow", "tonight" and "next Tuesday" typed now become the real date, so the
 * note still reads right next week. A weekday alone may speak of the past, so it only does when it is the due day.
 */
export function withRealDates(before: string, after: string, due: string | null, said: string, today = said): string {
  const chosen = dueMention(before, after, due, said, today);
  return namedDays(after, { said, due, before, today })
    .filter((n) => n.typed && n.relative && (n.match.groups?.rel || n.match.groups?.next || n.start === chosen?.start || (n.day === due && (n.role === "deadline" || n.role === "on"))))
    .reverse()
    .reduce((text, n) => rewritten(text, n, n.day), after);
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

/* What a sentence claims, piece by piece, so the old wording of a note can be found again in the summary. */

type PieceKind = Kind | "day" | "time" | "count";
interface Piece {
  kind: PieceKind;
  key: string;
  text: string;
  start: number;
  mention?: NamedDay;
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = new RegExp(`\\b(\\d[\\d,]*(?:\\.\\d+)?|${NUMBER_WORDS.slice(1).join("|")})[\\s-]+([a-z]{3,})\\b`, "gi");
/** "bedrooms", "bedroom" and "beds" are one, and so are "wants" and "want". */
const stem = (word: string) => {
  const w = word.toLowerCase().replace(/['’]s?$/, "").replace(/^(bed|bath)s?$/, "$1room");
  return w.length > 4 ? w.replace(/(?:ing|ed|es|s|e)$/, "") : w.replace(/s$/, "");
};

function pieces(text: string, said: string): Piece[] {
  const found: Piece[] = namedDays(text, { said, due: null }).map((n) => ({ kind: "day", key: n.day, text: n.match[0], start: n.start, mention: n }));
  const free = (start: number, length: number) => found.every((p) => start >= p.start + p.text.length || start + length <= p.start);
  const add = (piece: Piece) => {
    if (free(piece.start, piece.text.length)) found.push(piece);
  };
  for (const m of text.matchAll(new RegExp(`\\b(?:${TIME}|noon|midnight)`, "g"))) add({ kind: "time", key: m[0].toLowerCase().replace(/[\s.]/g, "").replace(":00", ""), text: m[0], start: m.index });
  for (const m of text.matchAll(new RegExp(FIGURE, "g"))) add({ kind: kindOf(m[0]), key: meaning(m[0]).needs.join(" ").replace(/^(?:by|in|before|after|until|since)\s+/, "").replace(" percent", "%"), text: m[0].replace(/,$/, ""), start: m.index });
  for (const m of text.matchAll(COUNT)) {
    const n = NUMBER_WORDS.indexOf(m[1].toLowerCase());
    add({ kind: "count", key: `${n < 0 ? m[1].replace(/,/g, "") : n} ${stem(m[2])}`, text: m[1], start: m.index });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The words of a text that carry meaning. Its figures are read by pieces(). */
const LIGHT = new Set("a an the and or but of to in on at by for with from as is are was were be been being has have had do does did will would can could should may might it its this that these those they them their he him his she her you your we our i my me who which than then so if not no never nor only also about around very more most some any all both each just still now yet up out over into".split(" "));
const words = (text: string) => text.match(/[A-Za-z0-9$%][\w$%,.'’/-]*[\w%]|[A-Za-z0-9]/g) ?? [];
const solid = (text: string) => new Set(words(text).filter((w) => !LIGHT.has(w.toLowerCase())).map(stem));
const NEGATION = /\b(?:not|no|never|none|neither|nor|without|cannot|longer)\b|n['’]t\b/i;
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x)).length;

/** Where two wordings differ, word by word: what stood there and what took its place. */
function changes(before: string[], after: string[]): { old: string[]; now: string[]; at: number }[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const length = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) for (let j = after.length - 1; j >= 0; j -= 1) length[i][j] = same(before[i], after[j]) ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
  const found: { old: string[]; now: string[]; at: number }[] = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && same(before[i], after[j])) {
      i += 1;
      j += 1;
      continue;
    }
    const change = { old: [] as string[], now: [] as string[], at: i };
    while ((i < before.length || j < after.length) && !(i < before.length && j < after.length && same(before[i], after[j]))) {
      if (j >= after.length || (i < before.length && length[i + 1][j] >= length[i][j + 1])) change.old.push(before[i++]);
      else change.now.push(after[j++]);
    }
    found.push(change);
  }
  return found;
}

/** How many letters apart two names are, to tell a spelling from another person. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) row = row.reduce<number[]>((next, up, j) => [...next, j === 0 ? i : Math.min(up + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1))], []);
  return row[b.length];
}

const quoted = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const splice = (text: string, start: number, length: number, by: string) => text.slice(0, start) + by + text.slice(start + length);

interface CorrectedNote {
  statement: string;
  before: string;
  /** The due day now, and the one it had. Left out when that is not known. */
  day?: string | null;
  day_before?: string | null;
}

/**
 * One sentence of the summary after a note was corrected. Null when it says what the note no
 * longer does and cannot be put right by changing the old figure or word into the new one.
 */
function sentenceAfter(sentence: string, note: CorrectedNote, others: string[], said: string): string | null {
  const { before, statement: after } = note;
  // "$479,000, not $489,000" no longer says the second one.
  const denied = (p: Piece) => /\b(?:not|instead\s+of|rather\s+than)\s+$/i.test(after.slice(0, p.start));
  const [old, now] = [pieces(before, said), pieces(after, said).filter((p) => !denied(p))];
  const gone = old.filter((p) => !now.some((n) => n.kind === p.kind && n.key === p.key));
  const come = now.filter((p) => !old.some((n) => n.kind === p.kind && n.key === p.key));
  const near = shared(solid(sentence), solid(before));
  let text = sentence;
  // The day of a note can change without a word in it, when the note never named it.
  if (note.day_before && note.day !== note.day_before && !old.some((p) => p.key === note.day_before) && near >= 2) {
    const here = namedDays(text, { said, due: note.day_before }).filter((n) => n.day === note.day_before);
    if (here.length && (!note.day || here.length > 1)) return null;
    if (here.length) text = rewritten(text, here[0], note.day as string);
  }
  for (const p of gone) {
    const group = (list: Piece[]) => list.filter((x) => x.kind === p.kind && (p.kind !== "count" || x.key.split(" ")[1] === p.key.split(" ")[1]));
    const [was, is] = [group(gone), group(come)];
    // The day can also have moved to the Due line alone.
    const next = was.length === is.length ? is[was.indexOf(p)] : p.key === note.day_before && !is.length && note.day && note.day !== p.key ? { ...p, key: note.day } : undefined;
    const here = pieces(text, said).filter((x) => x.kind === p.kind && x.key === p.key);
    if (!here.length) continue;
    // Another note says the same figure of something else, and this sentence is closer to that one.
    if (others.some((o) => pieces(o, said).some((x) => x.kind === p.kind && x.key === p.key) && shared(solid(sentence), solid(o)) > near)) continue;
    // "Down to $479,000 from $489,000" would name the new price twice.
    if (!next || here.length > 1 || pieces(text, said).some((x) => x.kind === next.kind && x.key === next.key)) return null;
    const [{ start, text: found, mention }] = here;
    if (mention) text = rewritten(text, mention, next.key);
    else if (p.kind === "count") {
      const digits = /\d/.test(found);
      const n = next.key.split(" ")[0];
      text = splice(text, start, found.length, digits ? n : (NUMBER_WORDS[Number(n)] ?? n));
      // "1 bedrooms"
      const tail = text.slice(start);
      if (n === "1") text = text.slice(0, start) + tail.replace(/^(\S+\s+[a-z]+[^s\W])s\b/i, "$1");
      else if (p.key.startsWith("1 ")) text = text.slice(0, start) + tail.replace(/^(\S+\s+[a-z]+[^s\W])\b(?!s)/i, "$1s");
    } else {
      // "By spring" is one figure with its "by". The new day keeps it.
      const lead = /^(?:by|before|after|until|since)\s+/i;
      text = splice(text, start, found.length, (lead.test(next.text) ? "" : (lead.exec(found)?.[0] ?? "")) + next.text);
    }
  }

  // The words around the figures.
  const plain = (t: string) => words(pieces(t, said).reduceRight((rest, p) => splice(rest, p.start, p.text.length, " # "), t).replace(/#/g, "0"));
  const [then, since] = [plain(before), plain(pieces(after, said).filter(denied).reduceRight((t, p) => t.slice(0, p.start).replace(/,?\s*(?:\band\s+|\bbut\s+)?\b(?:not|instead\s+of|rather\s+than)\s+$/i, "") + t.slice(p.start + p.text.length), after))];
  const claims = solid(before);
  const about = near >= 2 || near >= claims.size * 0.5;
  for (const change of changes(then, since)) {
    const lost = change.old.filter((w) => !LIGHT.has(w.toLowerCase()) && w !== "0" && !since.some((s) => stem(s) === stem(w)));
    if (NEGATION.test(change.old.join(" ")) !== NEGATION.test(change.now.join(" "))) {
      if (about) return null;
      continue;
    }
    if (!lost.length) continue;
    const here = solid(text);
    const holds = lost.filter((w) => here.has(stem(w)));
    if (!holds.length) continue;
    const phrase = change.old.join(" ");
    const spot = new RegExp(`(?<![\\w'’-])${quoted(phrase)}(?![\\w-])`, "g");
    const spots = [...text.matchAll(spot)];
    const instead = change.now.join(" ");
    const oneName = change.old.length === 1 && change.now.length === 1 && /^[A-Z]/.test(phrase) && /^[A-Z]/.test(instead);
    const spelling = oneName && phrase.length > 2 && apart(phrase, instead) <= 2;
    // The word has to stand between the same neighbours, or it is the word of another matter.
    const beside = (m: RegExpMatchArray) => {
      const [l, r] = [words(text.slice(0, m.index)).pop(), words(text.slice((m.index ?? 0) + phrase.length))[0]];
      return [[l, then[change.at - 1]], [r, then[change.at + change.old.length]]].some(([a, b]) => !!a && !!b && stem(a) === stem(b));
    };
    const fits = change.now.length > 0 && change.now.length <= 4 && change.old.length <= 3 && !/\b0\b/.test(`${phrase} ${instead}`) && spots.length === 1 && (spelling || beside(spots[0]));
    if (fits) {
      const start = spots[0].index ?? 0;
      text = splice(text, start, phrase.length, start === 0 ? instead[0].toUpperCase() + instead.slice(1) : instead);
    } else if (near > holds.length) return null;
  }
  return text;
}

/** A sentence that leans on the one before it. */
const LEANS = /^["“(]?(?:they|their|he|his|she|her|it|its|this|that|these|those|both|and|but|also|however|then|so|instead|still|otherwise|meanwhile|after that|until then|another|neither|either|the (?:other|second|latter|rest))\b/i;

/** The kept sentences as one text. Empty when it would start in mid air. */
function whole(kept: (string | null)[]): string {
  const left: string[] = [];
  let torn = false;
  for (const s of kept) {
    if (s === null) torn = true;
    else if (torn && LEANS.test(s)) {
      if (!left.length) return "";
      // The people are still the ones named before. "It" and "but" have lost what they were about.
      if (/^["“(]?(?:they|their|he|his|she|her)\b/i.test(s)) {
        left.push(s);
        torn = false;
      }
    } else {
      left.push(s);
      torn = false;
    }
  }
  return left.join(" ");
}

/**
 * A summary was written before the User corrected a note of the same conversation. Where `before`, the wording
 * before the correction, is known, the old figure or word is replaced by the new one, and a sentence where that is
 * not possible is left out. Without it, what gives an untrue sentence away is a figure that no note holds any more
 * and that was said where the corrected note comes from. What is left reads as a whole, or it is empty. `said` is the
 * day of the conversation.
 */
export function summaryAfterCorrection(summary: string, notes: { statement: string; corrected: boolean; quotes: string; before?: string | null; day?: string | null; day_before?: string | null }[], said = "2026-01-01"): string {
  const corrected = notes.filter((n) => n.corrected && n.before);
  const all = sentences(summary);
  let kept: (string | null)[] = all;
  for (const n of corrected) {
    const others = notes.filter((o) => o !== n).map((o) => o.statement);
    kept = kept.map((s) => (s === null ? null : sentenceAfter(s, { ...n, before: n.before as string }, others, said)));
  }
  const untrue = untrueFigures(summary, notes.map((n) => ({ ...n, corrected: n.corrected && !n.before })));
  if (untrue.size) kept = kept.map((s, i) => (s === null || figuresOf(all[i]).some((f) => untrue.has(f)) ? null : s));
  if (kept.every((s, i) => s === all[i])) return summary;
  return whole(kept);
}

const figuresOf = (text: string) => figureParts(text).filter((p) => p.figure).map((p) => p.text);

/** The figures of a summary that a correction made untrue, when the old wording is not at hand. */
function untrueFigures(summary: string, notes: { statement: string; corrected: boolean; quotes: string }[]): Set<string> {
  const untrue = new Set<string>();
  if (!notes.some((n) => n.corrected)) return untrue;
  const told = new Set(notes.flatMap((n) => figuresOf(n.statement).flatMap((f) => meaning(f).tells)));
  const orphans = figuresOf(summary).filter((f) => !meaning(f).needs.every((x) => told.has(x)));
  for (const n of notes) {
    if (!n.corrected) continue;
    for (const kind of new Set(figuresOf(n.statement).map(kindOf))) {
      const same = orphans.filter((f) => kindOf(f) === kind);
      const found = same.filter((f) => replaced(f, n.statement, n.quotes));
      // "By tomorrow" names no figure to look for. Then every date nobody stands behind goes.
      const silent = kind === "date" ? !names(n.quotes).length : !numbers(n.quotes).length;
      for (const f of found.length || !silent ? found : same) untrue.add(f);
    }
  }
  return untrue;
}
