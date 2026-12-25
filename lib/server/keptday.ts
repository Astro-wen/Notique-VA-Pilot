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
/** The same without a weekday: "in a week", "end of the week", "the 28th then", "after my trip", "let's wait on that". */
const SOME_TIME = new RegExp(
  "\\b(?:(?:in|within)\\s+(?:about\\s+|maybe\\s+)?(?:an?|one|two|three|four|five|six|seven|ten|\\d+|a\\s+few|a\\s+couple(?:\\s+of)?)\\s+(?:minutes|hours?|days?|weeks?|months?)|end\\s+of\\s+(?:the\\s+)?(?:business\\s+)?(?:day|week|month|year)|(?:this|in\\s+the)\\s+(?:afternoon|evening)|in\\s+the\\s+morning|not\\s+this\\s+(?:week|month)|next\\s+few\\s+(?:days|weeks)" +
    `|(?:in|early|mid|late)\\s+${MONTHS}|\\d{1,2}(?:st|nd|rd|th)(?=\\s*(?:[.,;!?]|$|then\\b|instead\\b))|(?:after|when|once)\\s+(?:I|we|my|our)\\b|let\\s+me\\s+[^.!?]*\\bfirst|(?:take|be|need)\\s+a\\s+while|(?:let['\u2019]?s|(?:have|has|need)\\s+to)\\s+wait)\\b`,
  "i",
);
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
  const names = (line: string) => NAMED.test(line) || SOME_TIME.test(line) || SHORT_DAY.test(line);
  return !note.said.some((line) => MOVED.test(line) || FOR_A_DAY.test(line) || names(line)) && !note.before.some(names) && !note.around.some((line) => MOVED.test(line));
}

const ANY_TIME = new RegExp(`(?:\\b(?:instead\\s+of|rather\\s+than|moved\\s+from)\\s+)?(?:(?:this|next)\\s+(?=(?:mon|tues|wednes|thurs|fri|satur|sun)day))?(?:(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+)?${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?(?!\\d)|\\b(?:${A_DAY}|${CLOCK}))`, "gi");
/** Words that only lead to a day, or say nothing. */
const SMALL = /^(?:a|an|the|by|on|before|until|at|now|instead)$/;
const inWords = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}$.,'\u2019-]+/u).map((w) => w.replace(/^[.,'\u2019-]+|[.,'\u2019-]+$/g, "")).filter((w) => w && !SMALL.test(w));
export const wordsOf = (text: string) => new Set(inWords(text.replace(ANY_TIME, " ")));

/** Things that have a day of their own. To hold the open house or to do something before it is work for that day. */
const EVENT = "(?:open\\s+house|inspection|closing|showing|tour|meeting|appointment|appraisal|walk-?\\s?through|visit|party|auction|hearing)s?";
/** In front of a date that belongs to something else than the work: "listed on", "sold within", "for the inspection on". */
export const OF_A_THING = new RegExp(`\\b(?:\\p{L}{3,}ed|sold|built|held|(?:for|from|about|of)\\s+(?:[^\\s.,;]+\\s+){0,3}${EVENT})\\s+(?:on|at|in|within|for|since)\\s+(?:${CLOCK},?\\s+(?:on\\s+)?)?$`, "iu");
/** To book or to move something for a day: that day is the one of the work. */
const ARRANGES = /\b(?:will|to|and|then|also)\s+(?:book|(?:re-?)?schedule|arrange|order|reserve|move|set\s+up|line\s+up)\b|\b(?:booked|scheduled|arranged|ordered|reserved|moved|set\s+up|lined\s+up)\b/i;
/** What may come behind the day of the work. Behind "the 3 PM" and "the January 14" comes the thing it is the day of. */
const BEHIND = new RegExp(`^(?:\\s*(?:[.,;!?)]|$)|\\s+(?:(?:at|on|by|before|instead|rather|moved|so|and|or|if|once|because|since|with|for|to|then|morning|afternoon|evening|night)\\b|(?:(?:this|next)\\s+)?(?:${A_DAY}|${CLOCK})))`, "i");

/** The words in their order, without the day and the hour of the work itself. The day of anything else stays one of them. */
function worksWords(text: string): string[] {
  const its = ARRANGES.test(text);
  return inWords(text.replace(ANY_TIME, (time: string, at: number) => {
    const [before, behind] = [text.slice(0, at), text.slice(at + time.length)];
    const others = !/\b(?:by|no\s+later\s+than)\s+$/i.test(before) && (!BEHIND.test(behind) || (!its && (OF_A_THING.test(`${before}${/^(?:in|within|after)\s/i.test(time) ? "in " : ""}`) || /\b(?:for|of|from|since|between|through|to)\s+$/i.test(before))));
    return others ? time : " ";
  }));
}

/** Only that she will be in touch. Two of those can be about anything. */
export const IN_TOUCH = /^(?:will|be|also|again|call|text|email|message|write|send|give|get|reach|contact|talk|speak|follow|check|let|know|touch|update|updates|answer|reply|respond|tell|ask|back|up|out|to|with|in|and|him|her|them|news|soon)$/;

/** Whether a promise says word for word what the older one said, but for the day. */
export function sameButDay(statement: string, before: string): boolean {
  const names = new Set(statement.match(/\b[A-Z][a-z'\u2019]+/g)?.map((w) => w.toLowerCase()));
  const now = worksWords(statement);
  return now.join(" ") === worksWords(before).join(" ") && now.some((w) => !IN_TOUCH.test(w) && !names.has(w));
}

/**
 * Whether work that was delivered is all that a promise in the same words with another day asks for. Not when the old day
 * is over: then it is promised once more, like the new listings of every week. Not when there is nothing she could have by
 * now either: a photographer booked for another day, a call. day: the one the older promise had. said: the day of the conversation.
 */
export function hasItAlready(statement: string, before: string, day: string | null, said: string): boolean {
  return (!day || day >= said) && !ARRANGES.test(statement) && !/\bwill\s+(?:(?:also|then)\s+)?(?:call|phone|talk|speak|ask|remind|check|meet|follow|pay|post|run|host|hold)\b/i.test(statement) && sameButDay(statement, before);
}
