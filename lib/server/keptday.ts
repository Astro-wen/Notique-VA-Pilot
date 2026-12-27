/**
 * The day of a promise that is made anew without one: "I will only send you homes with a garage" says nothing about
 * "by noon tomorrow", so the day and its hour stay. They go when her words for this promise move the day, call it off or
 * name another one. A day that moved for something else, the photos or the inspection, leaves it alone. In doubt it stays,
 * and Verify offers the other day beside it. No day is ever read out of a sentence here.
 */
import { dayKind } from "./daykind";
import { dayForm, longDay } from "./work";
import { STREET_NEXT } from "@/lib/client/figures";

const MONTHS = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\\b\\.?";
export const CLOCK = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\b\\.?|\\d{1,2}:\\d{2})";
const A_DAY =
  "(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tonight|tomorrow|(?:this|the|next)\\s+(?:coming\\s+)?weekend|(?:this|next|the\\s+following)\\s+(?:week|month|year)|(?:in|within|after)\\s+(?:a|an|one|two|three|four|five|six|ten|\\d+|a\\s+few|a\\s+couple(?:\\s+of)?)\\s+(?:more\\s+)?(?:minutes|hours?|days?|weeks?|months?)|" +
  `${MONTHS}\\s+\\d{1,2}(?!\\d)|\\d{1,2}/\\d{1,2}(?![\\d/])|the\\s+\\d{1,2}(?:st|nd|rd|th)|(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?(?:business\\s+)?(?:day|week|month|year)|(?:the\\s+)?holidays?|christmas(?:\\s+eve)?|new\\s+year(?:['\\u2019]s)?(?:\\s+(?:eve|day))?|thanksgiving)`;

/** The day is moved, called off or left open, whoever says it. */
const MOVED = new RegExp(
  "\\b(?:no\\s+(?:rush|hurry)|(?:not|\\w+n['\\u2019]t)\\s+(?:in\\s+)?(?:a\\s+|any\\s+)?(?:rush|hurry|urgent)|take\\s+your\\s+time|whenever|hold\\s+off|on\\s+hold|postpon\\w*|delay(?:ed|ing)?|reschedul\\w*|deadline" +
    "|(?:push|bump|move)\\s+(?:it|that|this|them)(?=\\s*(?:[.,;!?]|$))|(?:push|put|move|bump|change|shift)(?:e?d|ing)?\\s+(?:it|that|this|them|those|these|the\\s+(?:day|date|time))\\s+(?:back|out|off|up|to|until|till|by|for|from)|(?:pushed|moved|bumped|shifted)\\s+(?:back|out|up|to|from|until|till)" +
    "|(?:more|extra|another|a\\s+bit|a\\s+little)\\s+(?:time|days?|weeks?)|(?:a\\s+few|a\\s+couple(?:\\s+of)?|two|three|\\d+)\\s+(?:more\\s+|extra\\s+)?days(?!\\s+on\\s+(?:the\\s+)?market)|(?:days?|weeks?|bit|little)\\s+(?:later|earlier|longer|sooner)|(?:later|earlier|sooner)\\s+(?:than|this|next|in|on|if)|sooner|asap|as\\s+soon\\s+as" +
    "|(?:different|another|other|new)\\s+(?:day|date|time)|(?:running|be|is|are|am)\\s+(?:a\\s+(?:bit|little)\\s+)?(?:late|behind)|in\\s+time|on\\s+time" +
    "|(?:tak(?:e|es|ing)|need(?:s|ed)?|be|want)\\s+(?:\\w+\\s+){0,3}longer|(?:can(?:not|['\\u2019]t)|won['\\u2019]t|will\\s+not|(?:not|\\w+n['\\u2019]t)\\s+(?:be\\s+)?able\\s+to)\\s+(?:be\\s+able\\s+to\\s+)?(?:make|manage)\\s+(?:it|that|this|the\\s+(?:day|date|time)|(?:by\\s+|on\\s+)?(?:" + A_DAY + "|" + CLOCK + "))|(?:won['\\u2019]t|will\\s+not|can['\\u2019]t|cannot)\\s+(?:have|get|finish|send|do|be)\\s+(?:\\w+\\s+){0,3}(?:ready|done|finished|by|before|until)" +
    "|never\\s?mind|cancel\\w*|forget\\s+(?:it|about|that|those|the|them)|(?:not|\\w+n['\\u2019]t)\\s+worry\\s+about\\s+(?:it|that|noon|the\\s+(?:day|time|date))|(?:no\\s+longer|\\w+n['\\u2019]t|not)\\s+(?:need|want)\\s+(?:it|that|them|those|this)(?=\\s*(?:[.,;!?]|$|any\\s?more|now)))(?!\\w)",
  "i",
);
/** Words of the conversation itself that give this work a day or a time. "Connie told me today" gives none. */
const FOR_A_DAY = new RegExp(`\\b(?:by|before|until|till|due|for|on|after|to|no\\s+later\\s+than)\\s+(?:about\\s+|around\\s+|early\\s+|late\\s+|maybe\\s+|sometime\\s+|then\\s+|on\\s+)*(?:${A_DAY}|${CLOCK})|\\bnext\\s+(?:week|month|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b|\\b(?:some\\s?time|early|late(?:r)?)\\s+(?:${A_DAY})`, "i");
/** A day or an hour that is only mentioned: "It might be Saturday", "Monday instead?". Today alone is when it was said. */
const NAMED = new RegExp(`\\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|weekend|tonight|tomorrow|${MONTHS}\\s+\\d{1,2}(?!\\d))\\b|(?<![\\w$])${CLOCK}`, "i");
/** The same without a weekday: "in a week", "end of the week", "the 28th then", "after my trip", "let's wait on that". */
const SOME_TIME = new RegExp(
  "\\b(?:(?:in|within)\\s+(?:about\\s+|maybe\\s+)?(?:an?|one|two|three|four|five|six|seven|ten|\\d+|a\\s+few|a\\s+couple(?:\\s+of)?)\\s+(?:minutes|hours?|days?|weeks?|months?)|end\\s+of\\s+(?:the\\s+)?(?:business\\s+)?(?:day|week|month|year)|(?:this|in\\s+the)\\s+(?:afternoon|evening)|in\\s+the\\s+morning|not\\s+this\\s+(?:week|month)|next\\s+few\\s+(?:days|weeks)" +
    `|(?:in|early|mid|late)\\s+${MONTHS}|\\d{1,2}(?:st|nd|rd|th)(?=\\s*(?:[.,;!?]|$|then\\b|instead\\b))|(?:say|be|make\\s+(?:it|that))\\s+the\\s+\\d{1,2}(?:st|nd|rd|th)|(?:after|when|once)\\s+(?:I|we|my|our)\\b|let\\s+me\\s+[^.!?]*\\bfirst|(?:take|be|need)\\s+a\\s+while|(?:let['\u2019]?s|(?:have|has|need)\\s+to)\\s+wait)\\b`,
  "i",
);
const PART_OF_DAY = "(?:morning|afternoon|evening|night|weekend)";
/**
 * Any word about time in the sentence of a note. "By the", "after" and "evening" are one only with a time behind or in
 * front of them: not "by the park", "built after 2000" or "in the evening sun".
 */
const TIMED = new RegExp(
  `\\b(?:${A_DAY}|(?:this|that|next|tomorrow|same|day|(?:by|on|for|over|in|until|before)\\s+the)\\s+${PART_OF_DAY}(?!\\s+(?:sun|light|shade|views?|breeze|traffic|noise|walks?|guests?|visitors?|parking))` +
    `|(?:once|until|till|before|when|after)(?!\\s+\\d{4}\\b)|soon|later|earlier|immediately|right\\s+away|eventually|first\\s+thing` +
    `|by\\s+(?:then|now|end|closing|lunch(?:time)?|early|mid|late|${MONTHS}|(?:the|her|his|their)\\s+(?:(?:next|new|first|last|very)\\s+)?(?:end|close|start|beginning|middle|time|deadline|holidays?|week|month|year|closing|inspection|appraisal|showing|tour|open\\s+house|meeting|appointment|\\d{1,2}(?:st|nd|rd|th)(?!\\s+\\p{Lu}))\\b)` +
    `|(?:in|early|mid|late)\\s+${MONTHS}|will\\s+not|wo\\w+n['\\u2019]t|no\\s+longer)(?!\\p{L})|(?<![\\w$])${CLOCK}`,
  "giu",
);
/** "Fri" alone, which is no day when it is written small: "a sun room". */
const SHORT_DAY = /\b(?:Mon|Tues?|Wed|Thurs?|Fri|Sat|Sun)\b/;

/** The sentence without the day and the hours that the older one had. */
function besides(statement: string, before: string, day: string): string {
  const hours = [...before.matchAll(new RegExp(`(?<![\\w$])${CLOCK}`, "gi"))].map((m) => m[0].toLowerCase());
  return statement.replace(dayForm(day), " ").replace(new RegExp(`(?<![\\w$])${CLOCK}`, "gi"), (time) => (hours.includes(time.toLowerCase()) ? " " : time));
}

const ANY_TIME = new RegExp(`(?:\\b(?:instead\\s+of|rather\\s+than|moved\\s+from)\\s+)?(?:(?:this|next)\\s+(?=(?:mon|tues|wednes|thurs|fri|satur|sun)day))?(?:(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\\s+)?${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?(?!\\d)|\\b(?:${A_DAY}|${CLOCK}))`, "gi");
/** Words that only lead to a day, or say nothing. */
const SMALL = /^(?:a|an|the|by|on|before|until|at|now|instead)$/;
const inWords = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}$.,'\u2019-]+/u).map((w) => w.replace(/^[.,'\u2019-]+|[.,'\u2019-]+$/g, "")).filter((w) => w && !SMALL.test(w));
export const withoutTimes = (text: string, by = " ") => text.replace(ANY_TIME, by);
export const wordsOf = (text: string) => new Set(inWords(withoutTimes(text)));

/** Things that have a day of their own. To hold the open house or to do something before it is work for that day. */
const EVENT = "(?:open\\s+house|photo\\s*(?:session|shoot)|inspection|closing|showing|tour|meeting|appointment|appraisal|walk-?\\s?through|visit|party|auction|hearing)s?";
/** In front of a date that belongs to something else than the work: "listed on", "sold within", "for the inspection on". */
export const OF_A_THING = new RegExp(`\\b(?:\\p{L}{3,}ed|sold|built|held|(?:for|from|about|of)\\s+(?:[^\\s.,;]+\\s+){0,3}${EVENT})\\s+(?:on|at|in|within|for|since)\\s+(?:${CLOCK},?\\s+(?:on\\s+)?)?$`, "iu");
/** To book or to move something for a day: that day is the one of the work. */
const ARRANGES = /\b(?:will|to|and|then|also)\s+(?:book|(?:re-?)?schedule|arrange|order|reserve|move|set\s+up|line\s+up)\b|\b(?:booked|scheduled|arranged|ordered|reserved|moved|set\s+up|lined\s+up)\b/i;
/** What may come behind the day of the work. Behind "the 3 PM" and "the January 14" comes the thing it is the day of. */
const BEHIND = new RegExp(`^(?:\\s*(?:[.,;!?)]|$)|\\s+(?:(?:at|on|by|before|instead|rather|moved|so|and|or|if|once|because|since|with|for|to|then|morning|afternoon|evening|night)\\b|(?:(?:this|next)\\s+)?(?:${A_DAY}|${CLOCK})))`, "i");

/** Between "will" and a date: a clause of its own, whose day may be somebody else's. "Four that fit" is none. */
export const OTHERS = /\b(?:so|because|since|as|if|whether|when|while|once|after|until|can|could|must|is|are|was|were|who|which|not|wants?|needs?|closes|expires|instead\s+of|from)\b|\bthat\b(?!\s+(?:fit|match|suit)\b)|n['\u2019]t\b/i;
/** The photos, the inspection and everything else that has a day of its own beside the work. */
const HAS_ITS_DAY = new RegExp(`\\b(?:photos?|photo\\s*shoot|shoot|photographer|inspector|appraiser|stager|staging|cleaners?|movers?|${EVENT})\\b`, "gi");
const PEOPLE = /^(?:photographer|inspector|appraiser|stager|cleaners?|movers?)$/i;
/** "The photos are on", "the closing moved to". */
const ITS_DAY = new RegExp(`${HAS_ITS_DAY.source}\\s+(?:(?:now|is|are|was|were|will|be|has|have|been|got|moved|changed|pushed|set|scheduled|booked)\\s+)+(?:on|to|for|at|by|until|back|up|out|off)?\\s*$`, "i");
/** One day with its hour, or "the new date". */
const DAYS = `${ANY_TIME.source}(?:,?\\s+(?:(?:at|on)\\s+)?${ANY_TIME.source})*`;
const TIMES = `(?:(?:the|that|your)\\s+(?:new\\s+|right\\s+|other\\s+)?(?:day|date|time)\\b(?:,\\s+${DAYS})?|${DAYS})`;
/** Words between, none of which can lead to the day of the work or start something else. */
const FEW = "(?:(?!(?:by|before|until|till|and|but|then|instead)\\b)[^\\s.!?;,]+\\s+)";
/** She has read the new day: "Thanks, I have the new day for the letter". */
const NOTED = /(?:^\s*|[,;]\s*|\b(?:I|we)(?:['\u2019]ve)?\s+)(?:have|got|see|saw|noted|thanks\s+for|thank\s+you\s+for)\s+(?:the|that|your)\s+new\s+(?:day|date|time)\b/gi;
/** Somebody else is told a day: "I will let the stager know it is January 19". */
const TOLD = new RegExp(`\\b(?:tell|let|remind|inform)\\s+(?!you\\b)(?:(?:the|her|his|their|my|our)\\s+)?[\\p{L}'\\u2019-]+\\s+(?:know\\s+)?(?:that\\s+|about\\s+)?(?:the\\s+new\\s+(?:day|date|time)\\b|(?:it|they|that)(?:['\\u2019]s|['\\u2019]re|\\s+(?:is|are|will\\s+be))\\s+(?:now\\s+)?(?:on\\s+|for\\s+)?${TIMES})`, "giu");
/** "The photos are on January 19". */
const ITS_TIMES = new RegExp(`${ITS_DAY.source.replace(/\\s\*\$$/, "")}\\s*${TIMES}`, "gi");
/** She takes on work or speaks of its day, so a day beside it may be the one of the work. */
const MAY_BE_WORK = /\b(?:will|can|could|may|might|need|going|let['\u2019]?s|let\s+me|by|before|until|instead|then|has\s+to|have\s+to|should|must|out|send|move|do)\b|['\u2019]ll\b/i;

/** The days that the sentence of a note gives to something else than its work, as a line can write them: "January 19", "the 19th", "Tuesday". */
function daysOfOthers(statement: string): RegExp | null {
  const found = [...statement.matchAll(new RegExp(`(?:((?:mon|tues|wednes|thurs|fri|satur|sun)day),?\\s+)?(${MONTHS})\\s+(\\d{1,2})(?!\\d)`, "gi"))].filter((m) => ofSomethingElse(statement, m.index));
  if (!found.length) return null;
  const one = found.map(([, weekday, month, date]) => `(?:${weekday ?? "[a-z]+day"},?\\s+)?(?:(?:the\\s+)?${date}(?:st|nd|rd|th)|${month.slice(0, 3)}[a-z]*\\.?\\s+${date}(?:st|nd|rd|th)?(?!\\d))${weekday ? `|${weekday}` : ""}`);
  return new RegExp(`\\b(?:${one.join("|")})\\b(?:,?\\s+at\\s+${CLOCK})?`, "gi");
}

/**
 * A sentence of hers without the days that the work says or holds, which are not the day it is done: "the letter will say
 * January 19", "I will put the new date in the letter". What is left can still move it: "and send it Wednesday".
 * object: what the work makes. others: the days of other things.
 */
function withoutWhatItSays(s: string, object: string | null, others: RegExp | null): string {
  let left = s.replace(NOTED, " ").replace(TOLD, " ");
  if (!(object && new RegExp(HAS_ITS_DAY.source, "i").test(object))) left = left.replace(ITS_TIMES, " ");
  if (object) {
    const it = `${object.replace(/[^\p{L}\p{N}\s-]/gu, ".")}s?\\b`;
    const inIt = `(?:in|into|on|to)\\s+(?:the|that|this|my|your|our|his|her|their)\\s+(?:[^\\s.!?;,]+\\s+){0,2}?${it}`;
    for (const says of [
      `\\b(?:${it}|it)\\s+(?:to\\s+the\\s+\\S+\\s+)?(?:(?:that|will|should|must|can|now|has\\s+to|is\\s+going\\s+to)\\s+)*(?:say|says|saying|read|reads|state|states|mention|mentions)\\s+${FEW}{0,6}?${TIMES}`,
      `\\b(?:tell|say|put|write|mention|note|add|include|use|state|change|fix|correct|update|swap)\\s+${FEW}{0,8}?(?:${TIMES},?\\s+${FEW}{0,3}?${inIt}|${inIt}\\s+(?:to|from|as|that\\s+${FEW}{0,6}?)\\s*${TIMES})(?:\\s+(?:to|from)\\s+${TIMES})?`,
      `\\b${it}\\s+${FEW}{0,4}?with\\s+${TIMES}`,
    ]) left = left.replace(new RegExp(says, "gi"), ` ${object} `);
  }
  return others && !MAY_BE_WORK.test(left) ? left.replace(others, " ") : left;
}

/** What a sentence says will be done, in all its words: "Dale comps" in "Ruth will send Dale comps for a $489,000 list price". */
export function thingOf(statement: string): string {
  const will = /\bwill\s+(?:(?:also|then|only|now)\s+)*(?:set\s+up\s+|line\s+up\s+|\S+\s+)([^.,;:!?]*)/i.exec(statement);
  return (will?.[1] ?? "").split(/\s*\b(?:for|with|of|near|in|at|by|on|before|after|until|about|from|to|and|or|so|if|whether|when|once|while|saying|telling|asking|who|which|that|like|under|over|instead|between|around|within|this|next|today|tomorrow)\b/i)[0].trim();
}

/** The last word of it: "comps". */
export function objectOf(statement: string): string | null {
  const last = thingOf(statement).split(/\s+/).at(-1)?.toLowerCase().replace(/['\u2019]s$|[^\p{L}\p{N}]+$/gu, "");
  return last && !SAYS_LITTLE.test(last) ? last : null;
}

/** Whether a time in the sentence of a note is not the one of the work: "a letter saying the photos are on", "homes sold in". */
function ofSomethingElse(statement: string, at: number): boolean {
  // June, who is sent the tax record of 27 Harbor Ln.
  if (new RegExp(`^\\p{Lu}\\p{L}+\\s+\\d{1,2}${STREET_NEXT}`, "u").test(statement.slice(at))) return true;
  const before = statement.slice(0, at);
  const clause = before.slice(before.toLowerCase().lastIndexOf(" will ") + 1);
  return OTHERS.test(clause.replace(/\bso\s*$|\bwhen\s*$/i, "")) || OF_A_THING.test(`${before.trimEnd()} on `) || OF_A_THING.test(before) || ITS_DAY.test(before);
}

const DET = "(?:the|a|an|her|his|their|my|our|your|\\p{Lu}[\\p{L}-]*['\u2019]s)";
/** A thing a promise names, with one or two words in front of it, as far as its date: "the inspection at 9 Elm Street on", "the closing day,", "the walk-through, which is now on". */
const THE_THING = `((?!(?:by|before|after|until|to|on|at|for|with|and|or|will)\\b)[\\p{L}'\u2019-]+\\s+){0,2}?(?:${EVENT}|photos)`;
const PLACE = "(?:\\s+(?:(?:at|of|in)\\s+|for\\s+(?=\\d|(?:the|her|his|their)\\s))(?:(?!(?:by|before|after|until|to|on|and|or|will|with|about|is|are)\\b)[\\p{L}\\d'\u2019.#-]+,?\\s+){0,6}?[\\p{L}\\d'\u2019.#-]+,?)?";
const UP_TO_ITS_DAY = `(?:\\s+(?:day|date|time))?${PLACE}(?:,?\\s+(?:which|that)\\s+is)?(?:\\s+now)?(?:\\s+at\\s+${CLOCK},?)?\\s+on\\s+|\\s+(?:day|date)${PLACE},\\s+`;
/** What the work says, asks or checks about a thing: "a summary of the offer and the inspection on", "to confirm the closing on". Not what it comes before. */
const BESIDE = new RegExp(`(?:\\b(and|with|about|of|(?<!\\bin\\s+time\\s+)for|from|including|plus|that|whether|if|when)|(,)|\\b((?:re)?confirm(?:ing)?|check(?:ing)?|cancel(?:l?ing)?|mention(?:ing)?|explain(?:ing)?|announc(?:e|ing)|stating|noting)(?=\\s+(?!an?\\b))|\\b(to|at)|\\b(?:to|(and))\\s+(attend|join|host|hold))\\s+${DET}\\s+(?<thing>${THE_THING})(?:${UP_TO_ITS_DAY})$`, "iu");
/** "That the photo visit for 41 Quail Ridge is now". Not what she gets moved or booked, whose day is the one of the work. */
const IT_IS_ON = new RegExp(`(?<!\\b(?:get|gets|getting|have|having)\\s+(?:(?:the|a|an|her|his|their)\\s+)?(?:[\\p{L}-]+\\s+){0,2}?)${HAS_ITS_DAY.source}${PLACE}\\s+(?:(?:now|is|are|was|were|will|be|has|have|been|got|moved|changed|pushed|set|scheduled|booked)\\s+)+(?:on|to|for|at|by|until|back|up|out|off)?\\s*$`, "iu");
/** What an offer says of its closing: "with $450,000 and closing on", "with closing by". Not "will be at closing on", "will attend the signing and closing on". */
const ITS_CLOSING = /(?:\b(?:(?:offer|counter|contract|agreement)\b[^.;]*\bwith|offer|contract|agreement)|\b(?:offer|contract|agreement)\b(?![^.;]*\b(?:attend|be|sign|signing|bring|handle|walk-through|paperwork)\b)[^.;]*(?:\$\d|\bwith\s)[^.;]*(?:,|\band))\s+(?:an?\s+)?closing\s+(?:(?:date|day)\s+)?(?:(?:on|by|of|for)\s+)?$/i;
/** The start of a piece of work: "Ruth will", "and", "have Patrick". */
const TO_DO = "(?:\\bwill|['\u2019]ll|\\bgoing\\s+to|\\b(?:agreed|promised|offered|plans|wants)\\s+to|\\band|\\bthen|,|\\b(?:have|let)\\s+\\p{Lu}[\\p{L}-]+|\\bget\\s+\\p{Lu}[\\p{L}-]+\\s+to)\\s+(?:(?:also|then|still|now)\\s+)*";
/** Work that is to be at the thing. */
const BE_AT = new RegExp(`(${TO_DO})(meet|join|attend|be|go|come|pick|accompany|walk|help|show|tour|host|hold)\\b([^;:!?()]*)$`, "iu");
/** Who and where, and nothing else: "Connie at the house". "Connie with the checklist" is something she brings, for a day before it perhaps. */
const WHO_AND_WHERE = new RegExp(`^(?:\\d[\\p{L}\\d:]*|\\p{Lu}[\\p{L}'\u2019-]*|#?[\\d-]+|[ap]\\.?m|noon|there|here|along|early|present|available|in|person|up|at|with|and|the|a|an|her|his|their|him|them|you|everyone|both|through|house|home|condo|place|property|unit|townhouse|building|office|listing|agent|inspector|appraiser|photographer|stager|buyers?|sellers?|clients?|lender|attorney|lawyer|contractor|plumber|electrician|roofer|surveyor|notary|broker|realtor|banker|officer|manager|landlord|tenants?|neighbors?|assistant|team|crew|cleaners?|movers?|husband|wife|mother|father|parents|son|daughter|children|kids|sister|brother|cousin|aunt|uncle|friends?|partner|family|couple|first|second|final|open|new|${EVENT})$`, "u");
const onlyWho = (text: string | undefined) => text !== undefined && (text.match(/[^\s,]+/g) ?? []).every((w) => WHO_AND_WHERE.test(w.replace(/\.$|['\u2019]s?$/, "")));
/** A word of a place or a person, whatever it is. "At the office sending flyers" is more than a place. */
const ITS_WORD = "(?!(?:for|with|and|or|to|by|before|after|until|about|on|at|in|from|of|so|if|when|while|the|a|an|her|his|their|my|our|your)\\b)(?!(?!(?:building|listing|parking|closing|meeting|dining|living|sitting|shopping)\\b)\\p{L}+ing\\b)[\\p{L}\\d'\u2019.#-]+";
const ITS_NAME = `(?:${DET}\\s+)?${ITS_WORD}(?:,?\\s+${ITS_WORD}){0,4}`;
/** "At the title company", "in front of the house", "on Oak Lane", "by phone". Not "in touch", "at once" or "in advance". */
const A_PLACE = `(?:(?:at|in|near|inside|outside|from)\\s+(?=${DET}\\s|\\p{Lu}|\\d|(?:home|front|town)\\b)|on\\s+(?=(?:\\d+\\p{L}*\\s+)?\\p{Lu}))${ITS_NAME}(?:\\s+of\\s+${ITS_NAME})?|(?:by|over|on)\\s+(?:the\\s+)?(?:phone|video(?:\\s+call)?)\\b|on\\s+site\\b`;
/** The same words for a time, and what is no place. */
const NO_PLACE = new RegExp(`\\b(?:${A_DAY}|latest|earliest|moment|time|meantime|loop|way)\\b`, "i");
/** "Meet the deadline" is to meet nobody. */
const NOBODY = /\b(?:deadlines?|dates?|requirements?|conditions?|contingency|terms|goals?|targets?|needs|demands|budget|price|standards?)\b/i;
/** The words between "meet", "be" or "pick" and the thing, without the places and without whom she meets. What is left has to be somebody known, or it may be work of its own. */
function besidesPlaces(verb: string, rest: string): string {
  const met = verb === "meet" ? rest.replace(new RegExp(`^\\s+${ITS_NAME}|(?:,|\\s+and)\\s+(?=${DET}\\s)${ITS_NAME}`, "gu"), (who) => (NO_PLACE.test(who) || NOBODY.test(who) ? who : " ")) : rest;
  return met.replace(new RegExp(`(?<=^|\\s)(?:${/^(?:go|come)$/.test(verb) ? `to\\s+(?=${DET}\\s|\\p{Lu}|\\d)${ITS_NAME}|` : ""}${A_PLACE})`, "gu"), (place) => (NO_PLACE.test(place) || NAMED.test(place) ? place : " "));
}
/** Work that tells, sends or finds something out. */
const TELLS = /\b(?:will|['\u2019]ll|to|and|then|also)\s+(?:(?:also|then|still|now)\s+)*(?:e-?mail|text|call|tell|write|send|draft|prepare|confirm|remind|find|check|look\s+up|get|ask|invite|message|let|inform|notify|forward|share|follow|give|warn|update)\b/giu;
const TO_ARRANGE = /\b(?:will|to|and|then|also|have\s+\p{Lu}[\p{L}-]+)\s+(?:(?:also|then|still|now)\s+)*(?:book|(?:re-?)?schedule|arrange|order|reserve|move|set\s+up|line\s+up)\b|\b(?:have|get)\s[^.;]*?\b(?:booked|scheduled|arranged|ordered|reserved|moved|set\s+up|lined\s+up)\b/giu;
/** To ask somebody for a showing is to book it. */
const ASKS_FOR = /(?:\b(?:(?:will|to|and|then)\s+(?:(?:also|then)\s+)*(?:ask|call|e-?mail|text|message|contact)|asked)\s+((?:[^\s]+\s+)*?)|\brequests?\s+())$/iu;
/** What other things are booked for. A photographer is booked for the photos themselves. */
const SERVED = /\b(?:open\s+house|closing|party|auction|hearing)s?$/i;

/** "Will ask Walt to sign the papers": what comes behind "and" is for Walt to do. */
const toSomebody = (work: string) => /\bto\s+(?!(?:the|a|an|her|his|their|him|them)\b)\p{Ll}/u.test(work.replace(/^.*\b(?:agreed|promised|going|offered|plans|wants)\s+to\b/i, ""));

/** Whether the work in front of a thing is to be there. A promise to tell somebody else to be there is not. */
function isAtIt(work: string, lead: string): boolean {
  const from = [...work.matchAll(new RegExp(TO_DO, "giu"))].map((m) => m.index).reverse();
  return from.some((at) => {
    const m = BE_AT.exec(work.slice(at));
    if (!m || m.index > 0) return false;
    const [verb, rest] = [m[2].toLowerCase(), m[3]];
    if (/^(?:pick|accompany)$/.test(verb) && !(lead === "for" && (verb !== "pick" || /\bup\b/.test(rest)))) return false;
    const there = lead === "for" && /^(?:meet|join|attend|be|go|come|pick|accompany)$/.test(verb);
    if (!(verb === "help" ? /^(?:with|at|and)$/ : /^(?:for|at|to|with|and|,)$/).test(lead) || !(onlyWho(rest) || (there && onlyWho(besidesPlaces(verb, rest))))) return false;
    return !/^(?:and|then|,)/i.test(m[1]) || !toSomebody(work.slice(0, at));
  });
}

/**
 * Whether a day behind these words is the one of a thing the promise names, and not the one of its work: "Ruth will send
 * the summary of the offer and the inspection on". Where the work is to be at the thing, or to book it, they are the same day.
 */
function isOfAThing(before: string): boolean {
  const front = before.replace(/(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+$/i, "");
  if (/\bwill\b/i.test(front) && (IT_IS_ON.test(front) || (ITS_CLOSING.test(front) && !ARRANGES.test(front)))) return true;
  const m = BESIDE.exec(front);
  if (!m) return false;
  const lead = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "to").toLowerCase();
  const work = front.slice(0, m.index);
  if (isAtIt(work, lead) || (m[5] && !toSomebody(work))) return false;
  if (lead === "for" && !SERVED.test(m.groups!.thing) && /\bfor\s+an?\s/i.test(front.slice(m.index)) && onlyWho(ASKS_FOR.exec(work)?.slice(1).join(""))) return false;
  const last = (verbs: RegExp) => [...`${work} ${m[3] ? `to ${m[3]}` : ""}`.matchAll(verbs)].at(-1)?.index ?? -1;
  if (last(TO_ARRANGE) > last(TELLS)) return lead === "for" && SERVED.test(m.groups!.thing);
  // "Will bring the papers to the closing on" is work for that day, and "will remind Walt to be at the closing on" is not.
  return !(m[4] || m[6]) || (last(TELLS) >= 0 && (!!m[5] || !/\b(?:and|then)\s+(?!to\b)\p{Ll}+\s[^,]*$/u.test(work.slice(last(TELLS) + 4))));
}

/** Whether every place where this sentence writes this day out is about something that has its own day, the photos or the closing. */
export function dayOfAnEvent(statement: string, day: string): boolean {
  const named = [...statement.matchAll(dayForm(day))];
  return named.length > 0 && named.every((m) => isOfAThing(statement.slice(0, m.index)));
}

/** A promise without the days of the things it names beside its work. */
export const withoutThingsDays = (statement: string) => statement.replace(new RegExp(DAYS, "gi"), (days: string, at: number) => (isOfAThing(statement.slice(0, at)) ? "" : days));

/** Whether a sentence says nothing about time for its work that the older sentence of the promise, with this day, did not say. */
export function sameTimes(statement: string, before: string, day: string): boolean {
  const rest = besides(statement, before, day);
  return ![TIMED, SHORT_DAY, MOVED].some((time) => [...rest.matchAll(new RegExp(time.source, time.flags.replace("g", "") + "g"))].some((m) => !ofSomethingElse(rest, m.index)));
}

/** What was said about a note: the lines it cites, the line just before each of them, all the lines beside them, and what it waits for. */
export interface Heard {
  said: string[];
  before: string[];
  around: string[];
  condition: string | null;
  /** Those of the lines that somebody else said, as far as the names of the speakers tell. */
  others?: string[];
  /** What the User said right after them, with the line it follows when that is none of the note's. */
  next?: { line: string; to: string | null }[];
}

/** The lines of a conversation that one note cites, and the ones beside them, with who said them as far as the names tell. */
export function heardAbout(lines: { speaker: string; text: string }[], cited: number[], user: string | null, client: string): Omit<Heard, "condition"> {
  const first = (name: string) => name.trim().split(/\s+/)[0].toLowerCase();
  const nobody = (label: string) => /^(?:speaker|unknown|note|me|you|agent|user|\W*\d|$)/i.test(label.trim());
  const hers = (i: number) => !!user && first(lines[i].speaker) === first(user);
  // When no line carries her name, only the client's name says that somebody else spoke.
  const named = lines.some((_, i) => hers(i));
  const theirs = (i: number) => !hers(i) && (named ? !nobody(lines[i].speaker) : first(lines[i].speaker) === first(client));
  const before = cited.filter((i) => i > 0 && !cited.includes(i - 1)).map((i) => i - 1);
  const around = lines.map((_, i) => i).filter((i) => !cited.includes(i) && cited.some((n) => i >= n - 1 && i <= n + 2));
  const text = (i: number) => lines[i].text;
  const last = Math.max(...cited);
  const next = [last + 1, last + 2].filter((i) => i < lines.length && (hers(i) || /^\s*note\b/i.test(lines[i].speaker))).slice(0, 1);
  return {
    said: cited.map(text),
    before: before.map(text),
    around: around.map(text),
    others: [...cited, ...around].filter(theirs).map(text),
    next: next.map((i) => ({ line: text(i), to: i - 1 > last ? text(i - 1) : null })),
  };
}

/** She takes something on, or gives somebody something: "I'll have it", "let me", "you will get". */
const SHE = /\b(?:I['\u2019]ll|I\s+(?:will|can|could|may|might|need|have)|let\s+me|let['\u2019]?s|you(?:['\u2019]ll|\s+will)\s+(?:have|get))\b/i;
/** Other work that she takes on in the same breath: "I'll call the lender Monday". */
const TAKES_ON = /\b(?:I['\u2019]ll|I\s+(?:will|can))\s+(?:(?:also|then)\s+)?(?!be\b|(?:have|get|send|do|finish|email|text|bring|make|give|push|move)\s+(?:you\s+)?(?:it|them|that|those|these|this|you)\b)[a-z]+\b/i;
/** Somebody else asks for a day. "My mother comes on Saturday" does not. */
const ASKS = /\?|\b(?:can|could|would|please|need|want|instead|rather|by|before|until|no\s+later|works?|better|fine)\b/i;
/** Only a word that points back to the promise makes a day in her next line the day of it. */
const POINTS_BACK = /\b(?:it|that|this|them|those|these|they|actually|instead|rather|then|say|you['\u2019]ll\s+have|okay|works?|better)\b/i;
/** A sentence that only says goodbye: "See you Monday!". Not "I will have it when I see you Monday". */
const GOODBYE = new RegExp(`^(?:(?:ok|okay|great|perfect|thanks|and)[,!]?\\s+)*(?:(?:I['\\u2019]ll\\s+)?(?:see|talk\\s+to|catch)\\s+you(?:\\s+(?:both|all|then|on|this|next))*|(?:have|enjoy)\\s+(?:a|your|the)(?:\\s+(?:good|great|nice|lovely|wonderful|happy))?|happy|merry)\\s+(?:${TIMES}|weekend)\\s*[.!]*$`, "i");
const GREETS = /\b(?:see|talk\s+to|meet|catch)\s+you\b|\b(?:have|enjoy)\s+(?:a|your|the)\b|\bhappy\b|\bmerry\b/i;
/** Words that do not say which work a line is about. */
const SAYS_LITTLE = /^(?:i|i['\u2019]\w+|you|you['\u2019]\w+|we|we['\u2019]\w+|he|she|it|it['\u2019]\w+|they|them|that|that['\u2019]s|this|these|those|me|my|your|our|his|her|their|him|us|and|or|but|so|also|then|only|just|to|of|for|with|in|near|from|up|out|off|back|down|if|as|will|would|can|could|can['\u2019]t|won['\u2019]t|don['\u2019]t|not|no|yes|into|onto|about|put|write|ok|okay|sure|well|actually|maybe|probably|really|please|thanks|thank|got|is|are|be|was|have|has|had|do|did|get|give|send|email|text|call|make|take|takes|let|let['\u2019]?s|say|see|need|needs|want|know|find|pull|share|show|finish|some|any|all|more|few|bit|little|lot|other|another|one|ones|two|three|four|five|six|seven|eight|nine|ten|\d+|things?|works?|stuff|rest|list|lists|shortlist|info|information|details|day|days|date|dates|time|times|week|weeks|month|months|hours?|deadline|longer|late|later|early|earlier|soon|sooner|first|last|next|new|same|day)$/;

/** Write, and what stands behind it. */
const WRITES = /\bwrit(?:e|ing)\b([^]*)/i;

/** Whether the promise keeps the day it had. */
export function keepsDay(old: { statement: string; day: string }, note: { statement: string } & Heard): boolean {
  if (note.condition || !sameTimes(withoutThingsDays(note.statement), old.statement, old.day)) return false;
  const words = (text: string) => [...wordsOf(text)].filter((w) => !SAYS_LITTLE.test(w));
  const stem = (word: string) => (/^(?:photo|shoot)/i.test(word) ? "photo" : word.toLowerCase().slice(0, 5));
  const its = new Set([...words(old.statement), ...words(note.statement)].map(stem));
  const shares = (line: string) => words(line).some((w) => its.has(stem(w)));
  // The showing she sets up, the photos she sends, and the open house the work is due before.
  const object = objectOf(old.statement);
  const others = daysOfOthers(note.statement);
  const own = (event: string) => (!!object && stem(object) === stem(event)) || (dayKind(old.statement, old.day).day_kind !== "by" && old.statement.toLowerCase().includes(event.toLowerCase()));
  const weekday = new RegExp(`(?<!\\bnext\\s+)\\b${longDay(old.day).split(",")[0]}\\b(?!,?\\s+(?:${MONTHS}|\\d))`, "gi");
  // To name the day it has is to name no other one: "Friday at noon still works".
  const bare = (s: string) => (/\b(?:not|no)\b|n['\u2019]t\b/i.test(s) ? s : besides(s, old.statement, old.day).replace(weekday, " "));
  /** "I will write on Thursday" is about a promise to write. With something else behind write, "February 5 into the offer", or "in" and "down", it is not. */
  const onlyWrites = (s: string) => {
    const behind = [old.statement, note.statement].some((x) => WRITES.test(x)) ? WRITES.exec(bare(s))?.[1] : undefined;
    const what = behind?.replace(new RegExp(TIMES, "gi"), " ").replace(/\b(?:morning|afternoon|evening|night)\b/gi, " ").split(/\b(?:when|once|after|before|because|since|if|so|and|but)\b|[,;.!?]/i)[0];
    return what !== undefined && !words(what).length && !/\b(?:in|down)\s*$/i.test(what);
  };
  /** The sentences of a line that can be about this promise. "It will be Monday" is about what the sentence before it was. */
  const mine = (line: string, following: string | null = null): string[] => about(line, !!following && about(following).elsewhere).mine;
  const about = (line: string, after = false): { mine: string[]; elsewhere: boolean } => {
    const other = (s: string) => {
      // The stager who gets the letter is no other thing: "Can you send the stager the letter on Wednesday?"
      const gets = (event: string) => !!object && PEOPLE.test(event) && old.statement.includes(event) && s.toLowerCase().includes(object);
      const events = (s.match(HAS_ITS_DAY) ?? []).filter((event) => !gets(event));
      if (events.length && !events.some(own) && (!SHE.test(s) || ARRANGES.test(s))) return true;
      const what = words(s.replace(new RegExp(MOVED.source, "gi"), " "));
      return what.length > 0 && !shares(s) && !onlyWrites(s) && (/^(?:(?:and|but|also|so),?\s+)?(?:the|my|your|our|his|her|their)\s/i.test(s) || TAKES_ON.test(s));
    };
    let elsewhere = after;
    const mine = line.split(/(?<=[.!?])\s+|\n+/).filter((s) => {
      if (other(s)) elsewhere = true;
      else if (words(s).length) elsewhere = false;
      return !elsewhere && s.trim();
    });
    return { mine: mine.map((s) => withoutWhatItSays(s, object, others)), elsewhere };
  };
  const names = (s: string) => NAMED.test(s) || SOME_TIME.test(s) || SHORT_DAY.test(s) || FOR_A_DAY.test(s);
  const moves = (line: string, following: string | null = null) => mine(line, following).some((s) => MOVED.test(s) || (names(bare(s)) && !GOODBYE.test(s.trim()) && (!note.others?.includes(line) || ASKS.test(s))));
  return (
    !note.said.some((line, i) => moves(line, i ? note.said[i - 1] : note.before[0])) && !note.before.some((line) => moves(line)) && !note.around.some((line) => mine(line).some((s) => MOVED.test(s))) &&
    !(note.next ?? []).some(({ line, to }) => mine(line, to).some((s) => names(bare(s)) && !GREETS.test(s) && !SECOND.test(s) && (shares(s) || POINTS_BACK.test(s) || onlyWrites(s))))
  );
}

/** "Three more homes". Not "more time", and not more of what a home has: "with more storage", "more bedrooms". */
export const MORE = /(?<!\b(?:no|any|once)\s)(?<!\bwith\s(?=more\s+(?!(?:homes?|houses?|condos?|places|listings|options|sales|comps|names|ones|of)\b)))\bmore\b(?!\s+(?:than|or\s+less|(?:minutes?|hours?|days?|weeks?|months?|time|things?|questions?|space|room|light|yard|privacy|affordable|expensive|like|storage|bed(?:room)?s?|bath(?:room)?s?|rooms|parking|closets?|garage|land|acreage|windows|square|outdoor|living|counter)\b))/i;
/** A second job beside the first one: "too", "also", "as well", "another", "in addition", "plus", "more". Not "too late", "another day" or "more time". */
const SECOND = new RegExp(`${/\balso\b|(?<!\b(?:me|works?|works?\s+for\s+me)\s)\btoo\b(?!\s+(?:late|early|soon|many|much|few|long|short|big|small|high|low|far|close|busy|quick|fast|hard|bad|old|good|optimistic|expensive|tight)\b)|(?<!\bmight\s)\bas\s+well\b(?!\s+as\b)|\banother\b(?!\s+(?:day|week|month|time|date|hour|minute|look)\b)|\bin\s+addition\b|(?<!\ba\s)(?<![\d+]\s*)\bplus\b/.source}|${MORE.source}`, "i");

/**
 * Whether her own words for a promise say that it is a second job beside an older one. lines: what she said. Of a line
 * with other work in it only the sentences about this promise count.
 */
export function secondJob(statement: string, lines: string[]): boolean {
  const its = new Set([...wordsOf(statement)].filter((w) => !SAYS_LITTLE.test(w)));
  return lines.some((line) => line.split(/(?<=[.!?])\s+|\n+/).some((s) => {
    if (!SECOND.test(s)) return false;
    const about = [...wordsOf(s)].filter((w) => !SAYS_LITTLE.test(w) && !/^(?:too|well|addition|plus|pull|look)$/.test(w));
    return about.length === 0 || about.some((w) => its.has(w)) || !TAKES_ON.test(s);
  }));
}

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

/** Whether a promise says word for word what the older one said, but for the day. people: the names of the User and the client, which say nothing. */
export function sameButDay(statement: string, before: string, people: string[] = []): boolean {
  const known = new Set(people.flatMap((name) => inWords(name)));
  // Only as a name: the client Rose is not the rose garden, and June is no month here.
  const plain = (text: string) => text.replace(/\p{Lu}[\p{L}\u2019'-]*/gu, (word, at: number) => (known.has(word.toLowerCase().replace(/['\u2019]s$/, "")) && !new RegExp(`^\\.?\\s+\\d{1,2}(?!\\d)(?!${STREET_NEXT})`).test(text.slice(at + word.length)) ? " " : word));
  const names = new Set(statement.match(/\b[A-Z][a-z'\u2019]+/g)?.map((w) => w.toLowerCase()));
  const now = worksWords(plain(statement));
  return now.join(" ") === worksWords(plain(before)).join(" ") && now.some((w) => !IN_TOUCH.test(w) && !names.has(w));
}

/** Work she does again: with a later day it is the next round of it. */
const AGAIN = /\b(?:updates?|reports?|newsletters?|check(?:s|ing|ed)?[\s-]+(?:ins?|up)|calls?|booking|showings?|tours?|visits?)\b/i;

/**
 * Whether work that was delivered is all that a promise in the same words with another day asks for. Not when the old day
 * is over: then it is promised once more, like the new listings of every week. Not when there is nothing she could have by
 * now either: a photographer booked for another day, a call, the update of the next week. was and now: the days of the
 * two promises. said: the day of the conversation.
 */
export function hasItAlready(statement: string, before: string, was: string | null, now: string, said: string, people: string[] = []): boolean {
  if ((was && was < said) || (AGAIN.test(statement) && (!was || now > was))) return false;
  return !ARRANGES.test(statement) && !/\bwill\s+(?:(?:also|then)\s+)?(?:call|phone|talk|speak|ask|remind|check|meet|follow|pay|post|run|host|hold)\b/i.test(statement) && sameButDay(statement, before, people);
}
