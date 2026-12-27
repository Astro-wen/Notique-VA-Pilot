/* Finds the numbers and dates in a note, so a screen can make them stand out: money, percentages, dates,
   weekdays, clock times, years, and soft dates such as "end of June". A street number is not one of them. */

const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const SEASON = "(?:[sS]pring|[sS]ummer|[fF]all|[aA]utumn|[wW]inter)";
const DAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day";
const TIME = "\\d{1,2}(?::\\d{2})?\\s?(?:[aApP][mM]\\b|[aApP]\\.[mM]\\.)";
const STREET = "(?:St|Ave|Pl|Rd|Dr|Ln|Ct|Way|Blvd|Row|Lane|Court|Street|Avenue|Place|Road|Drive|Terrace|Circle)";
/** What follows a house number: "Harbor Ln", "N 5th Ave". Case counts. */
export const STREET_NEXT = "\\s+(?:[NSEW]{1,2}\\.?\\s+)?(?:(?:[A-Z][A-Za-z'\u2019]*|\\d+(?:st|nd|rd|th))\\s+){1,3}(?:St|Ave|Pl|Rd|Dr|Ln|Ct|Way|Blvd|Row|Ter|Cir|Pkwy|Hwy|Trl|Lane|Court|Street|Avenue|Place|Road|Drive|Terrace|Circle|Boulevard|Parkway|Highway|Trail)\\b";
/** Behind a month and a number that has no weekday in front: June who is shown 27 Harbor Ln names no date. */
const NO_HOUSE = `(?!${STREET_NEXT})`;
/** A month with no day behind it: "June", "June 2027". "June 12" is a date of its own. */
const MONTH_ALONE = `${MONTH}\\b(?!\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b)(?:\\s+\\d{4}\\b)?`;

const FIGURE = [
  // $758,000   $1.2 million   $550
  "\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:million|thousand)\\b|[kKmM]\\b)?",
  // 6.25%   5 percent
  "\\d+(?:\\.\\d+)?\\s?(?:%|percent\\b)",
  // Monday, December 28 at noon   January 29, 2027   Dec 3
  `(?:${DAY},?\\s+${MONTH}\\.?\\s+\\d{1,2}|\\b${MONTH}\\.?\\s+\\d{1,2}(?!\\d)${NO_HOUSE})(?:st|nd|rd|th)?\\b(?:,\\s+\\d{4}\\b)?(?:\\s+at\\s+(?:${TIME}|noon|midnight))?`,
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

/** An amount typed without its sign: "Their top budget is 640,000". Only in a sentence about money, and never with a unit behind it. */
const BARE = /(?<![\d,./#])(?<!\$\s?)\d{1,3}(?:,\d{3})+(?![\d%]|[,.]\d|\s?(?:%|percent\b))(?!(?:\s*(?:-|\u2013|to|or|and)\s*\d[\d,]*)?[\s-]*(?:sq\b|sqft|sf\b|square|feet|foot|ft\b|acres?\b|miles?\b|people|residents|units?\b|steps?\b|homes\b|houses\b|households|gallons|views\b|hours\b|words\b))/gi;
const OF_MONEY = /\b(?:budgets?|pric(?:es?|ed|ing)|offer(?:s|ed|ing)?|pay(?:s|ing|ments?)?|paid|costs?|loans?|down\s+payment|list(?:s|ed)?|sell(?:s|ing)?|sold|worth|dollars?|credits?|rents?|fees?|deposits?|afford(?:s|ed)?|spend(?:s|ing)?|spent)\b/i;
/** The amounts of a text that have no sign, where they stand. */
export function bareAmounts(text: string): { text: string; index: number }[] {
  return [...text.matchAll(BARE)].flatMap((m) => {
    const end = m.index + m[0].length;
    const sentence = (/(?:^|[.!?]\s|\n)(?:(?![.!?]\s|\n)[^])*$/.exec(text.slice(0, m.index))?.[0] ?? "") + (/^(?:(?![.!?](?:\s|$)|\n)[^])*/.exec(text.slice(end))?.[0] ?? "");
    return parseInt(m[0].replace(/,/g, ""), 10) >= 10000 && OF_MONEY.test(sentence) ? [{ text: m[0], index: m.index }] : [];
  });
}

export interface FigurePart {
  text: string;
  figure: boolean;
}

/** The note cut into plain text and figures, in order. */
export function figureParts(text: string): FigurePart[] {
  const parts: FigurePart[] = [];
  let at = 0;
  const found = [...[...text.matchAll(new RegExp(FIGURE, "g"))].map((m) => ({ text: m[0], index: m.index })), ...bareAmounts(text)].sort((a, b) => a.index - b.index);
  for (const m of found) {
    const start = m.index;
    if (start > at) parts.push({ text: text.slice(at, start), figure: false });
    parts.push({ text: m.text, figure: true });
    at = start + m.text.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), figure: false });
  return parts;
}

export function hasFigures(text: string): boolean {
  return new RegExp(FIGURE).test(text) || bareAmounts(text).length > 0;
}

/**
 * What a figure says: `needs` is what a reader must already know for it to be nothing new, `tells` is what it
 * adds. "$758K" says the same as "$758,000", and "December 28" is part of "Monday, December 28 at noon".
 */
function meaning(figure: string): { needs: string[]; tells: string[] } {
  const text = figure.toLowerCase().replace(/\s+/g, " ").trim();
  if (/^(?:\$|\d{1,3}(?:,\d{3})+$)/.test(text)) {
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
/** A date directly behind one of these is a deadline, which counts before any other date of the sentence. */
const DEADLINE = /\b(?:by|before|until|due(?:\s+on)?|no\s+later\s+than)\s+$/i;
/** A date behind one of these is not the day the work is due. */
const NOT_DUE = /\b(?:not|after|instead\s+of|from|(?<!\bno\s+later\s+)than)\s+(?:(?:by|on|before|until|the)\s+)?$/i;
/** A date without a year further ahead than this is more likely one that has just passed. */
const FAR_DAYS = 300;
/** What makes a date unclear: "25 or 26", "25-26", "26 and 27", "30 or January 4". */
const RANGE = new RegExp(`^(?:\\s*[-\u2013\u2014&]\\s*|\\s+(?:to|or|and)\\s+)(?:the\\s+)?\\d+|^(?:\\s*[-\u2013\u2014]\\s*|\\s+(?:to|or)\\s+)${MONTH}\\b\\.?\\s+\\d+`, "i");
/** What can follow a slash date without a year. "Comps on 3/2 homes" and "a quote on 3/1 ARM loans" name no date. */
const DATE_ENDS = /^\s*(?:$|[.,;:!?()"'\u201d\u2019\u2026]|[-\u2013\u2014](?![a-z\d]))|^\s+(?:at|by|for|to|so|if|when|because|before|after|in|with|as|but|then|instead|not|the|an?|morning|afternoon|evening|night|noon)\b/i;
/** "by 1/2 mile" is no date. */
const FRACTION = /^[\s-]*(?:an?\s+)?(?:acres?|baths?|bathrooms?|miles?|points?|percent|inch(?:es)?|hours?|years?|of)\b|^%/i;

const exists = (day: string) => !Number.isNaN(at(day)) && plus(day, 0) === day;
/** The next day from today on that ends like this: "-12-30". February 29 can be a few years away. */
function nextSuch(end: string, today: string): string | undefined {
  for (let y = Number(today.slice(0, 4)), n = 0; n < 8; y += 1, n += 1) if (exists(`${y}${end}`) && `${y}${end}` >= today) return `${y}${end}`;
  return undefined;
}

interface Mention {
  match: RegExpMatchArray;
  start: number;
  /** As it was typed, to tell it again in a changed sentence. A range is one form: "december 25 or 26". */
  key: string;
  /** YYYY-MM-DD. Null when it is unclear: no such day, or a weekday that does not fit the date. */
  day: string | null;
  /** It can be taken as the due day. */
  due: boolean;
  /** It stands with another number behind it, or in a place where it may be no date, so it is never taken or replaced. */
  unclear: boolean;
  /** 2 directly behind "by" and the like, 0 behind "not" and the like, else 1. */
  rank: 0 | 1 | 2;
}

/** The dates a sentence names, in order. A date without a year is `due` when it can be, or else the next such date from today on. */
function mentions(text: string, today: string, due?: string | null): Mention[] {
  const found: Mention[] = [];
  for (const match of text.matchAll(NAMED)) {
    const g = match.groups ?? {};
    const start = match.index ?? 0;
    const head = text.slice(0, start);
    const tail = text.slice(start + match[0].length);
    const range = RANGE.exec(tail)?.[0] ?? "";
    const key = (match[0] + range).toLowerCase().replace(/[\s,.]+/g, " ").trim();
    const denied = NOT_DUE.test(head);
    const rank = denied ? 0 : DEADLINE.test(head) ? 2 : 1;
    if (g.rel) {
      found.push({ match, start, key, day: plus(today, /^tom/i.test(g.rel) ? 1 : 0), due: !denied, unclear: false, rank });
      continue;
    }
    // "Dana may 5 times out of ten" is not a date.
    if (g.month === "may" && !g.dow && !/\b(?:by|on|than|until|before|after)\s+$/i.test(head)) continue;
    if (g.month && !g.dow && new RegExp(`^${STREET_NEXT}`).test(tail)) continue;
    const slash = !!g.m && !g.y;
    if (slash && !g.dow && (!DATE_NEXT.test(head) || FRACTION.test(tail))) continue;
    const month = g.month ? MONTH_NAMES.findIndex((m) => m.slice(0, 3).toLowerCase() === g.month.slice(0, 3).toLowerCase()) + 1 : Number(g.m);
    if (month < 1 || month > 12) continue;
    const end = `-${String(month).padStart(2, "0")}-${(g.date ?? g.d).padStart(2, "0")}`;
    const fits = (day: string) => exists(day) && (!g.dow || DAY_NAMES[weekday(day)].slice(0, 3).toLowerCase() === g.dow.slice(0, 3).toLowerCase());
    const said = (g.year ?? g.y ?? "").replace(/\D/g, "");
    let day: string | undefined;
    if (said) day = `${said.length === 2 ? `20${said}` : said}${end}`;
    else if (due?.endsWith(end) && fits(due)) day = due;
    else day = nextSuch(end, today);
    // "By 12/30 please" may be a date and "on 3/2 homes" is not one. Neither is taken, and only the first asks her.
    const loose = slash && !range && !DATE_ENDS.test(tail);
    if (loose && !g.dow && /\bon\s+$/i.test(head) && (!day || day !== due)) continue;
    const clear = !!day && fits(day);
    const unclear = !!range || loose;
    found.push({ match, start, key, unclear, rank, day: clear ? day! : null, due: clear && !unclear && !denied && day! >= today && (!!said || day! <= plus(today, FAR_DAYS)) });
  }
  return found;
}

/** The time directly behind a date: " at 10:30 AM", ", 1 PM", " at noon". A bare "at 1" only where the words end there. */
const TIME_BEHIND = /^,?\s+(?:at\s+)?(?:\d{1,2}(?::\d{2})?\s?(?:[ap]m\b|[ap]\.m\.)|\d{1,2}:\d{2}\b|noon\b|midnight\b)|^,?\s+at\s+(?:1[0-2]|[1-9])(?=\s*(?:[.,;:!?)]|$))/i;
/** A time that is more than one moment, or that is not read. */
const TIME_LOOSE = /^\s*(?:-|\u2013|to\b|or\b|and\b)\s*\d|^,?\s+(?:(?:at|from|between)\s+)?(?:around|about|between|from)\s+\d|^,?\s+at\s+\d{1,2}\s*(?:-|\u2013|to\b|or\b|ish\b)/i;

/** A date as a sentence says it, with the time directly behind it. */
export interface SaidDay {
  start: number;
  end: number;
  day: string;
  /** "1030am", or empty. */
  time: string;
}

/** The dates a text names with their times, in order. Null when one of them cannot be read for certain. */
export function saidDays(text: string, today: string): SaidDay[] | null {
  const all = mentions(text, today).map((m) => {
    const end = m.start + m.match[0].length;
    const time = TIME_BEHIND.exec(text.slice(end))?.[0] ?? "";
    if (!m.day || m.unclear || m.match.groups?.rel || TIME_LOOSE.test(text.slice(end + time.length))) return null;
    return { start: m.start, end: end + time.length, day: m.day, time: time.toLowerCase().replace(/^,?\s+(?:at\s+)?|[\s.]|:00/g, "") };
  });
  return all.some((d) => !d) ? null : (all as SaidDay[]);
}

/** A slash date in words a person typed. "1/2 acre", "the 3/2 in Oak Park" and "a 2/1 buydown" are none. */
const TYPED_SLASH = /(?<![\d/.$])(?<!\b(?:an?|the)\s+)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/%])/gi;
/** Another date or number behind it, "12/28 or 29", or a verb: "12/29 works". */
const TYPED_ON = /^\s*[-\u2013&/]\s*\d|^\s+(?:to|or|and|is|was|will|works?)\b/i;
/** A time straight behind it: "12/29 5pm", "12/29 10:30", "12/29 @ 10", "12/31 midnight". */
const TYPED_TIME = /^\s*@\s*\d{1,2}(?![\d/])|^\s+(?:\d{1,2}(?::\d{2})?\s?[ap]\.?m\b|\d{1,2}:\d{2}(?!\d)|midnight\b)/i;
/** A word that makes the number behind it a day, or its weekday: "by 12/29", "tues 12/29". */
const DAY_LEADS = /\b(?:by|on|due|before|until|till|no\s+later\s+than|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?)\s+$/i;
/** Words of a deadline or an appointment. */
const OF_A_DAY = /\b(?:inspections?|appraisals?|clos(?:es?|ing(?!\s+costs?))|showings?|tours?|open\s+house|walk-?\s?throughs?|appointments?|meetings?|deadlines?|contingenc(?:y|ies)|expires?|ends?|due)\b/i;
/** "6 1/2", "6-1/8". "December 28 12/30" and "12/28-12/30" have none. */
const WHOLE_NUMBER = new RegExp(`(?<![\\d/]|\\b${MONTH}\\.?\\s+)\\b\\d+[\\s-]+$`, "i");
const HOME_IS = /\b(?:house|home|condo|unit|place|property|townhouse|townhome|apartment|bungalow|duplex|ranch|listing)\s+(?:is|was|has)\s+(?:(?:now|really|actually|only|just)\s+)?$/i;
const WITH_A_ROOM = /^\s+(?:with|and|plus)\s+(?:(?:an?|one|two|three|\d+)\s+)?(?:[a-z-]+\s+){0,2}(?:garage|carport|den|yard|pool|basement|office|loft|attic|deck|patio|porch|garden|fireplace)s?\b/i;
/** Beds and baths: "The house is 3/2", "3/2 with a garage". */
const bedsAndBaths = (m: string, d: string, head: string, tail: string) => Number(m) < 10 && Number(d) < 7 && ((HOME_IS.test(head) && !OF_A_DAY.test(head)) || WITH_A_ROOM.test(tail));

/**
 * Words a person typed, with their dates written as a note writes them: "december 29", "DEC 29" and "12/29" become "December 29", "Dec 29" and "December 29".
 * dated: the note is a deadline or an appointment. In any other a bare 12/29 is a day only behind a word such as "by", or in words about a deadline or an appointment.
 */
export function writtenDates(typed: string, dated = true): string {
  const capital = (word: string) => word[0].toUpperCase() + word.slice(1).toLowerCase();
  return typed
    .replace(TYPED_SLASH, (all: string, m: string, d: string, y: string | undefined, at: number) => {
      const tail = typed.slice(at + all.length);
      if (!MONTH_NAMES[Number(m) - 1] || !Number(d) || Number(d) > 31 || FRACTION.test(tail) || (!y && !DATE_ENDS.test(tail) && !TYPED_ON.test(tail) && !TYPED_TIME.test(tail))) return all;
      const head = typed.slice(0, at);
      if (!y && (WHOLE_NUMBER.test(head) || bedsAndBaths(m, d, head, tail) || !(dated || DAY_LEADS.test(head) || OF_A_DAY.test(typed)))) return all;
      return `${MONTH_NAMES[Number(m) - 1]} ${Number(d)}${y ? `, ${y.length === 2 ? `20${y}` : y}` : ""}`;
    })
    .replace(new RegExp(`\\b${MONTH}(?=\\.?\\s+\\d{1,2}(?!\\d))`, "gi"), (month: string, at: number, all: string) => {
      // "It may 2 weeks later" is no date.
      const tail = all.slice(at + month.length).replace(/^\s+\d+(?:st|nd|rd|th)?/i, "");
      return month === "may" && !DATE_ENDS.test(tail) && !TYPED_ON.test(tail) ? month : capital(month);
    })
    .replace(new RegExp(`\\b${DAY}\\b`, "gi"), capital);
}

/** Outside a list of days ahead: a stretch of days, a thing that is off, and what happened already. */
export const WEEK_OF = /\bweek(?:end)?\s+(?:of|starting|beginning)\b/i;
export const CALLED_OFF = /\b(?:cancel|call(?:ed|s|ing)? off|no longer\b|does(?: not|n't) work\b|(?:fell|falls|fallen) through\b)/i;
export const HAPPENED = /(?<!\bbe )\b(?:built|bought|purchased|sold|replaced|installed|remodeled|renovated|repaired|painted|passed|married|divorced|died|born)\b/i;

const DATE = "(?:[A-Z][a-z]+day,?\\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d";
/** Without them nothing happens that day. */
const COMES = "(?:[Ii]nspector|[Aa]ppraiser|[Pp]hotographer|[Ss]tager|[Cc]ontractor|[Pp]lumber|[Ee]lectrician|[Rr]oofer|[Pp]ainter|[Ss]urveyor|[Cc]leaner|[Mm]over|[Hh]andyman|[Nn]otary)s?";
/** What stands on its day, whoever cannot be there. */
const HAPPENS = "(?:closing|inspection|deadline|appraisal|walk-?\\s?through|showing|open\\s+house|contingency|tour|meeting|appointment|signing|hearing|party|auction)s?";
/** "Monday, December 28 or Tuesday", "the inspection on December 28 is postponed", "no open house on December 27", "the photos move off January 14". Dates are read as a note writes them. */
export const NOT_THEN = [
  /\bor\s+(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/,
  new RegExp(`\\b[Pp]ostpone(?!d (?:from ${DATE}[^.]*? )?to ${DATE})`),
  /\b(?:not|never|\w+n['\u2019]?t|cannot|may|might|could|if)\b[^.]*\bpostponed to\b/i,
  new RegExp(`\\b[Nn]o\\s+(?:\\w+\\s+)?(?:showing|inspection|appraisal|closing|open\\s+house|tour|walk-?\\s?through|appointment|meeting|visit)s?\\s+(?:on\\s+)?${DATE}`),
  // Only who makes the thing happen, and only a day that no thing is named with: "The buyer cannot miss the December 30 deadline" and "cannot attend the closing on" leave it where it is.
  new RegExp(`\\b${COMES}\\b(?:\\s+[^\\s.,;]+){0,3}?\\s+(?:[Cc]annot|[Cc]an['\u2019]?t|[Cc]an\\s+not)\\s(?:(?!\\b(?:and|but|so|because|since|until|till|before|after|${HAPPENS})\\b)[^.,;])*?${DATE}(?!\\d*(?:st|nd|rd|th)?\\s+(?:[\\w-]+\\s+){0,2}?${HAPPENS}\\b)`),
  new RegExp(`\\b(?:will\\s+not|won['\u2019]?t)\\s+(?:come|be\\s+(?:there|here|home)|attend|happen|take\\s+place)\\s+(?:on\\s+)?${DATE}`),
  new RegExp(`\\b(?:[Rr]eject|[Dd]eclin)\\w*\\s+the\\s+(?:[\\w ]*\\bdate\\s+of\\s+)?${DATE}`),
  new RegExp(`\\b[Mm]ov(?:e|es|ed|ing)\\s(?:[^.]*\\s)?off\\s+${DATE}`),
];

/** The one day ahead that words name, YYYY-MM-DD, to be put in the Day field beside them. Null when they name none, several or one that is off. said: the day they were typed. dated: see writtenDates. */
export function oneDay(words: string, said: string, dated = true): string | null {
  const written = writtenDates(words, dated);
  if ([WEEK_OF, CALLED_OFF, HAPPENED, ...NOT_THEN].some((not) => not.test(written))) return null;
  const all = mentions(written, said).filter((m) => m.rank > 0);
  return all.length > 0 && all.every((m) => m.due && m.day === all[0].day) ? all[0].day : null;
}

/** True when the sentence itself carries this very day, so a line under it need not. */
export function namesDay(text: string, day: string, today: string): boolean {
  return mentions(text, today).some((m) => m.day === day);
}

/**
 * Where a promise still names the day it was due before, while `due` is its day now. Null unless exactly one date in it
 * can be a due day, and that one is certainly the old one: a day `was` knows, or a deadline that comes before `due`.
 * A tour or a closing the work is for comes after it. `read` is the day the words were written on, and `reworded` tells
 * that they were changed later, so "tomorrow" is no longer counted from it.
 */
export function oldDayIn(text: string, due: string, was: (day: string) => boolean, read: string, reworded: boolean): { start: number; end: number } | null {
  const [m, second] = mentions(text, read).filter((x) => x.due);
  if (!m || second || !m.day || m.day === due) return null;
  if (m.match.groups?.rel && reworded) return null;
  if (!was(m.day) && !(m.day < due && /\b(?:by|before|no\s+later\s+than)\s+$/i.test(text.slice(0, m.start)))) return null;
  return { start: m.start, end: m.start + m.match[0].length };
}

/** Whether a note the User put right says its older value again, so "Changed from" is no longer true. */
export function saysAgain(note: { statement: string; changed_from: string | null; follow_up_date?: string | null; corrected_from?: string }): boolean {
  const was = note.changed_from?.trim();
  if (!was || note.corrected_from === undefined) return false;
  const due = note.follow_up_date;
  // An older day is back when it is the day now, whichever other dates the sentence names.
  if (due && mentions(was, due).length) return namesDay(was, due, due);
  const old = figureParts(was).filter((p) => p.figure).flatMap((p) => meaning(p.text).needs);
  if (!old.length) return note.statement.toLowerCase().includes(was.toLowerCase().replace(/[.\s]+$/, ""));
  const said = new Set(figureParts(note.statement).filter((p) => p.figure).flatMap((p) => meaning(p.text).tells));
  return old.every((x) => said.has(x));
}

/** The line under a note that says something else now. The older day is often kept as it was said: "by Thursday, December 31". "Before the open house" needs its word. */
export const changedFrom = (was: string): string => `Changed from ${was.trim().replace(/^(?:on or before|by|on|before)\s+(?!(?:the|an?|her|his|their)\b)/i, "")}`;

/** Whether a note names its older amount itself, "$2,500, down from $6,500", so "Changed from" under it adds nothing. */
export function namesOldAmount(note: { statement: string; changed_from: string | null }): boolean {
  const figures = (text: string) => figureParts(text).filter((p) => p.figure).map((p) => p.text);
  const old = figures(note.changed_from ?? "");
  if (!old.some((x) => /[$%]|percent|,\d{3}$/i.test(x))) return false;
  const said = new Set(figures(note.statement).flatMap((x) => meaning(x).tells));
  return old.every((x) => meaning(x).needs.every((n) => said.has(n)));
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

/** The weekdays a sentence gives as a deadline with no date beside them ("by Monday", "before next Friday"), by their first three letters. */
function loneWeekdays(text: string, dated: Mention[], any = false): string[] {
  const deadline = (at: number) => /\b(?:by|until|due|before|no\s+later\s+than)\s+(?:(?:this|next|coming|the\s+end\s+of(?:\s+the)?\s+day)\s+)*$/i.test(text.slice(0, at));
  // In a sentence that named no date at all, any weekday she writes anew in the promise may be the day: "the comps on Monday". One that has passed is not.
  // The promise is the first sentence. The point behind "Dr." or "St." ends none.
  const end = /(?<!\b(?:Dr|Mr|Mrs|Ms|St|Ave|Rd|Blvd|Ct|Ln|Pl|No|Jr|Sr|[ap]\.m))[.!?]\s+(?=["\u201c]?[A-Z])/.exec(text)?.index ?? text.length;
  const promise = (at: number) => at < end && !/\b(?:last|past)\s+$/i.test(text.slice(0, at));
  return [...text.matchAll(/\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?![a-z]))\b/gi)]
    // A short form is a weekday only behind a word that makes it one: "on Sat.", never "the sun" or "Mon Ami".
    .filter((w) => /day$/i.test(w[0]) || /\b(?:on|by|until|due|before|than|this|next)\s+$/i.test(text.slice(0, w.index)))
    .filter((w) => deadline(w.index) || (any && promise(w.index)))
    .filter((w) => !dated.some((m) => w.index >= m.start && w.index < m.start + m.match[0].length))
    .map((w) => w[0].slice(0, 3).toLowerCase());
}

/** The sentence and its day, as they stood when the box opened or when she last picked a day by hand. */
export interface Base {
  text: string;
  /** YYYY-MM-DD, or empty. */
  day: string;
}

/**
 * What a changed sentence does to the Due field beside it, by the dates it named before and names now.
 * Undefined: nothing. A day: she wrote it as the one deadline of the sentence. Null: only she can say.
 * `said` is the day of the conversation and `today` the day she types, both in the User's time zone.
 */
export function dayAfterCorrection(base: Base, after: string, said: string, today: string): string | null | undefined {
  const due = base.day || null;
  const first = mentions(base.text, today, due);
  // An old "tomorrow", or a date saved with the wrong weekday, stands for the due day as long as it is there.
  const before = new Map(first.map((m) => [m.key, due && named(m, due, said, today) ? due : (m.day ?? m.key)]));
  const read = (list: Mention[]) =>
    list.map((m) => {
      const is = before.get(m.key) ?? m.day ?? m.key;
      const odd = m.unclear ? is !== due || !before.has(m.key) : !m.day && is !== due;
      // The due day itself counts by its words, also when it has passed.
      return { key: m.key, is, odd, rank: odd || (is !== due && !m.due) ? 0 : m.rank };
    });
  const was = read(first);
  const later = mentions(after, today, due);
  const now = read(later);
  // A weekday she wrote anew as the deadline with no date beside it, "by Monday": when no date says more, only she can say which day.
  const lone = new Set(loneWeekdays(base.text, first, !first.length));
  const asks = loneWeekdays(after, later, !first.length).some((w) => !lone.has(w));
  // She wrote something that cannot be read as one day.
  if (now.some((m) => m.odd && !before.has(m.key))) return null;
  const names = (list: typeof now) => new Set(list.map((m) => `${m.is} ${m.rank}`));
  const [old, here] = [names(was), names(now)];
  if (old.size === here.size && [...here].every((x) => old.has(x))) return asks ? null : undefined;
  const top = (list: typeof now) => {
    const rank = Math.max(0, ...list.map((m) => m.rank));
    return { rank, days: new Set(rank ? list.filter((m) => m.rank === rank).map((m) => m.is) : []) };
  };
  const [then, next] = [top(was), top(now)];
  if (due && next.days.has(due) && (next.days.size === 1 || next.days.size === then.days.size)) return undefined;
  if (!next.days.size) return due || asks ? null : undefined;
  // A sentence that never named the due day does not start to decide it.
  if (next.days.size > 1 || !due || !was.some((m) => m.is === due) || now.some((m) => m.odd)) return null;
  const [one] = [...next.days];
  const times = (list: typeof now) => list.filter((m) => m.is === one && m.rank === next.rank).length;
  // The due day is still in her sentence, or she wrote another date beside the new one: "He is away until January 8."
  if (now.some((m) => (m.is === due && m.rank > 0) || (m.is !== one && !was.some((x) => x.is === m.is)))) return null;
  // A date that only stays behind is another day's, a tour or a closing. It is the due day when she wrote it anew.
  return times(now) > times(was) ? one : null;
}

/** What people said, word for word. */
const QUOTED = /"[^"]*(?:"|$)|“[^”]*(?:”|$)|(?<!\w)['‘](?:[^'’]|['’](?=\w))*['’](?!\w)/g;

/**
 * The sentence with its deadline `from` put on `to`, in the form it was written in, and what it says there now.
 * Null unless exactly one date is `from`, directly behind "by" or "no later than", outside quotation marks.
 */
export function deadlineMoved(text: string, from: string, to: string, said: string, today: string): { text: string; says: string } | null {
  const [m, second] = mentions(text, today, from).filter((x) => named(x, from, said, today));
  if (!m || second || m.unclear || from === to) return null;
  const by = /\b(?:by|no\s+later\s+than)\s+$/i.exec(text.slice(0, m.start));
  if (!by || [...text.matchAll(QUOTED)].some((q) => m.start > q.index && m.start < q.index + q[0].length)) return null;
  const date = inForm(m.match, to, today);
  return { text: text.slice(0, m.start) + date + text.slice(m.start + m.match[0].length), says: by[0] + date };
}

/** Another day, written the way this one was. "Tomorrow" becomes the full date. The year is said when it is not the next such day. */
function inForm(match: RegExpMatchArray, day: string, today: string): string {
  const g = match.groups ?? {};
  const [y, m, d] = day.split("-").map(Number);
  const name = DAY_NAMES[weekday(day)];
  const far = nextSuch(day.slice(4), today) !== day;
  if (g.rel) return `${name}, ${MONTH_NAMES[m - 1]} ${d}${far ? `, ${y}` : ""}`;
  const dow = g.dow ? `${/day$/i.test(g.dow) ? name : name.slice(0, 3) + (g.dow.endsWith(".") ? "." : "")}${g.gap}` : "";
  if (g.m) return `${dow}${m}/${d}${g.y ? `/${String(y).slice(-g.y.length)}` : far ? `/${y}` : ""}`;
  const month = MONTH_NAMES[m - 1];
  const short = g.month.length <= 4 && !/^(?:may|june|july)$/i.test(g.month);
  const nth = !g.nth ? "" : d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `${dow}${short ? month.slice(0, 3) + g.dot : month} ${d}${nth}${g.year ? `${g.year.replace(/\d+/, "")}${y}` : far ? `, ${y}` : ""}`;
}

/* ---------- the Fix box ---------- */

/** What stands in the Fix box of one note: the sentence and its day, two things she controls. */
export interface Fix extends Base {
  /** The day the note had when the box took it over. Only another day than this one is saved. */
  from: string;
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
  return { ...base, from: base.day, base, asked: false, moved: false, last: base.day, hers: null, kept: false };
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

/**
 * A box that was left open, for a note as it is now. When the day of the note has changed since, the box goes on from
 * that day and reads her words again beside it. A day she picked by hand herself stays.
 */
export function resumeFix(fix: Fix, text: string, day: string | null | undefined, datable: boolean, said: string, today: string): Fix {
  const now = day ?? "";
  if (fix.from === now) return fix;
  if (!fix.asked && !fix.moved && fix.day !== fix.from) return { ...fix, from: now };
  return { ...typeFix(openFix(text, now), fix.text, datable, said, today), kept: fix.kept };
}

/** The day to save, or undefined when neither she nor her words moved it in the box. */
export const dayToSave = (fix: Fix): string | null | undefined => (fix.day === fix.from ? undefined : fix.day || null);

/** "Keep my words": her sentence comes back beside the day she picked. */
export function keepWords(fix: Fix): Fix {
  if (!fix.hers) return fix;
  const { text } = fix.hers;
  return { ...fix, text, base: { text, day: fix.day }, hers: null, kept: true };
}

/** Why it cannot be saved yet, or null. `arranged` is a note whose day is that of a showing or the like, and not a deadline. */
export function missingInFix(fix: Fix, arranged = false): string | null {
  if (!fix.text.trim()) return "Write what is right.";
  if (fix.asked) return arranged ? "Set the day." : "Set the day it is due.";
  return fix.day && !usable(fix.day) ? "Choose a day." : null;
}
