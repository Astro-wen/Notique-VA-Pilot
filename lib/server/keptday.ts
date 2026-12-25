/**
 * The day of a promise that is made anew without one: "I will only send you homes with a garage" says nothing about
 * "by noon tomorrow", so the day and its hour stay. They go when the new words move the day, call it off or name another
 * one. In doubt they go too, and the VA is asked. No day is ever read out of a sentence here.
 */
import { dayForm } from "./work";

const MONTHS = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\\b\\.?";
export const CLOCK = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\b\\.?|\\d{1,2}:\\d{2})";
const A_DAY =
  "(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tonight|tomorrow|(?:this|the|next)\\s+(?:coming\\s+)?weekend|(?:this|next|the\\s+following)\\s+(?:week|month|year)|(?:in|within|after)\\s+(?:a|an|one|two|three|four|five|six|ten|\\d+|a\\s+few|a\\s+couple(?:\\s+of)?)\\s+(?:more\\s+)?(?:minutes|hours?|days?|weeks?|months?)|" +
  `${MONTHS}\\s+\\d{1,2}(?!\\d)|\\d{1,2}/\\d{1,2}(?![\\d/])|the\\s+\\d{1,2}(?:st|nd|rd|th)|(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?(?:business\\s+)?(?:day|week|month|year)|(?:the\\s+)?holidays?|christmas(?:\\s+eve)?|new\\s+year(?:['\\u2019]s)?(?:\\s+(?:eve|day))?|thanksgiving)`;

/** The day is moved, called off or left open, whoever says it. */
const MOVED = new RegExp(
  "\\b(?:no\\s+(?:rush|hurry)|(?:not|\\w+n['\\u2019]t)\\s+(?:in\\s+)?(?:a\\s+|any\\s+)?(?:rush|hurry|urgent)|take\\s+your\\s+time|whenever|hold\\s+off|on\\s+hold|postpon\\w*|delay(?:ed|ing)?|reschedul\\w*|deadline" +
    "|(?:push|put|move|bump|change|shift)(?:e?d|ing)?\\s+(?:it|that|this|them|those|these|the\\s+(?:day|date|time))\\s+(?:back|out|off|up|to|until|till|by|for|from)|(?:pushed|moved|bumped|shifted)\\s+(?:back|out|up|to|from|until|till)" +
    "|(?:more|extra|another|a\\s+bit|a\\s+little)\\s+(?:time|days?|weeks?)|(?:a\\s+few|a\\s+couple(?:\\s+of)?|two|three|\\d+)\\s+(?:more\\s+|extra\\s+)?days(?!\\s+on\\s+(?:the\\s+)?market)|(?:days?|weeks?|bit|little)\\s+(?:later|earlier|longer|sooner)|(?:later|earlier|sooner)\\s+(?:than|this|next|in|on|if)|sooner|asap|as\\s+soon\\s+as" +
    "|(?:different|another|other|new)\\s+(?:day|date|time)|(?:running|be|is|are|am)\\s+(?:a\\s+(?:bit|little)\\s+)?(?:late|behind)|in\\s+time|on\\s+time" +
    "|(?:tak(?:e|es|ing)|need(?:s|ed)?|be|want)\\s+(?:\\w+\\s+){0,3}longer|(?:can(?:not|['\\u2019]t)|won['\\u2019]t|will\\s+not|(?:not|\\w+n['\\u2019]t)\\s+(?:be\\s+)?able\\s+to)\\s+(?:be\\s+able\\s+to\\s+)?(?:make|manage)\\s+(?:it|that|this|the\\s+(?:day|date|time)|(?:by\\s+|on\\s+)?(?:" + A_DAY + "|" + CLOCK + "))|(?:won['\\u2019]t|will\\s+not|can['\\u2019]t|cannot)\\s+(?:have|get|finish|send|do|be)\\s+(?:\\w+\\s+){0,3}(?:ready|done|finished|by|before|until)" +
    "|never\\s?mind|cancel\\w*|forget\\s+(?:it|about|that|those|the|them)|(?:not|\\w+n['\\u2019]t)\\s+worry\\s+about\\s+(?:it|that|noon|the\\s+(?:day|time|date))|(?:no\\s+longer|\\w+n['\\u2019]t|not)\\s+(?:need|want)\\s+(?:it|that|them|those|this)(?=\\s*(?:[.,;!?]|$|any\\s?more|now)))\\b",
  "i",
);
/** Words of the conversation itself that give this work a day or a time. "Connie told me today" gives none. */
const FOR_A_DAY = new RegExp(`\\b(?:by|before|until|till|due|for|on|after|to|no\\s+later\\s+than)\\s+(?:about\\s+|around\\s+|early\\s+|late\\s+|maybe\\s+|sometime\\s+|then\\s+|on\\s+)*(?:${A_DAY}|${CLOCK})|\\bnext\\s+(?:week|month|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b|\\b(?:some\\s?time|early|late(?:r)?)\\s+(?:${A_DAY})`, "i");
/** A day or an hour that is only mentioned: "It might be Saturday", "Monday instead?". Today alone is when it was said. */
const NAMED = new RegExp(`\\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|weekend|tonight|tomorrow|${MONTHS}\\s+\\d{1,2}(?!\\d))\\b|(?<![\\w$])${CLOCK}`, "i");
/** Any word about time. The sentence of a note is written from what was said, so one there may be a new time for the work. */
const TIMED = new RegExp(`\\b(?:${A_DAY}|weekend|morning|afternoon|evening|night|once|after|until|till|before|when|soon|later|earlier|immediately|right\\s+away|eventually|first\\s+thing|by\\s+(?:the|her|his|their|then|now|end|closing|lunch(?:time)?|early|mid|late|${MONTHS})|(?:in|early|mid|late)\\s+${MONTHS}|will\\s+not|wo\\w+n['\\u2019]t|no\\s+longer)\\b|(?<![\\w$])${CLOCK}`, "i");
/** "Fri" alone, which is no day when it is written small: "a sun room". */
const SHORT_DAY = /\b(?:Mon|Tues?|Wed|Thurs?|Fri|Sat|Sun)\b/;

/** The sentence without the day and the hours that the older one had. */
function besides(statement: string, before: string, day: string): string {
  const hours = [...before.matchAll(new RegExp(`(?<![\\w$])${CLOCK}`, "gi"))].map((m) => m[0].toLowerCase());
  return statement.replace(dayForm(day), " ").replace(new RegExp(`(?<![\\w$])${CLOCK}`, "gi"), (time) => (hours.includes(time.toLowerCase()) ? " " : time));
}

/** Whether a sentence says nothing about time that the older sentence of the promise, with this day, did not say. */
export function sameTimes(statement: string, before: string, day: string): boolean {
  const rest = besides(statement, before, day);
  return !TIMED.test(rest) && !SHORT_DAY.test(rest) && !MOVED.test(rest);
}

/** What was said about a note: the lines it cites, the line just before each of them, all the lines beside them, and what it waits for. */
export interface Heard {
  said: string[];
  before: string[];
  around: string[];
  condition: string | null;
}

/** Whether the promise keeps the day it had. */
export function keepsDay(old: { statement: string; day: string }, note: { statement: string } & Heard): boolean {
  if (note.condition || !sameTimes(note.statement, old.statement, old.day)) return false;
  const names = (line: string) => NAMED.test(line) || SHORT_DAY.test(line);
  return !note.said.some((line) => MOVED.test(line) || FOR_A_DAY.test(line) || names(line)) && !note.before.some(names) && !note.around.some((line) => MOVED.test(line));
}

const ANY_TIME = new RegExp(`(?:\\b(?:instead\\s+of|rather\\s+than|moved\\s+from)\\s+)?(?:(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+)?${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?(?!\\d)|\\b(?:${A_DAY}|${CLOCK}))`, "gi");
/** Words that only lead to a day, or say nothing. */
const SMALL = /^(?:a|an|the|by|on|before|until|at|now|instead)$/;
export const wordsOf = (text: string) => new Set(text.replace(ANY_TIME, " ").toLowerCase().split(/[^\p{L}\p{N}$.,'\u2019-]+/u).map((w) => w.replace(/^[.,'\u2019-]+|[.,'\u2019-]+$/g, "")).filter((w) => w && !SMALL.test(w)));

/** Whether a promise says word for word what the older one said, but for the day. */
export function sameButDay(statement: string, before: string): boolean {
  const [now, was] = [wordsOf(statement), wordsOf(before)];
  return now.size === was.size && [...now].every((w) => was.has(w));
}
