/**
 * What the day of a promise is (DATES-8 A): the day the work is due by, a day it has to be done before, or the day of
 * the thing being arranged ("will book the photographer for Thursday, January 7 at 10 AM"). Worked out from the
 * sentence and the day that is already known. No day is ever read out of a sentence here.
 */
import type { DayWord } from "@/lib/types";
import { dayForm, longDay } from "./work";

export interface DayKind {
  day_kind: DayWord;
  /** The time of the thing, or the hour of a deadline, as the sentence writes it beside the date: "10 AM", "noon". Never with "before". */
  day_time: string | null;
}

const BY: DayKind = { day_kind: "by", day_time: null };

const ARRANGE = "(?:book|schedule|re-?schedule|arrange|order|reserve|set\\s+up|line\\s+up|move(?=\\s+(?:a|an|the|her|his|their|your|it|them|[A-Z])\\b))";
const ARRANGED = "(?:booked|scheduled|re-?scheduled|arranged|ordered|reserved|set\\s+up|lined\\s+up|moved)";
const ARRANGING = "(?:booking|scheduling|re-?scheduling|arranging|ordering|reserving|setting\\s+up|lining\\s+up|moving)";
/** One of those words as something to do: "will book", "have Patrick book", "get it booked", "is booking the". A schedule or an order is a thing. */
const FILL = "(?:(?!(?:of|on|for|from|after|before|about|that|and|to|with|if|whether|in)\\b)[^\\s.,;]+\\s+)";
const TO_ARRANGE = new RegExp(
  `(?<!\\bin )\\b(?:will|to|and|or|then|also|assistant(?:\\s+[A-Z][\\p{L}'-]*)?|her|him|them)\\s+(?:${ARRANGE}\\b|(?:set|line)\\s+(?:[^\\s.,;]+\\s+){1,6}up\\b)` +
    `|\\b(?:have|has|had|get|let|help|ask|asked)\\s+[A-Z][\\p{L}'-]*(?:\\s+[A-Z][\\p{L}'-]*)?\\s+${ARRANGE}\\b` +
    `|\\b(?:have|has|get|gets|be|want|wants)\\s(?:[^.!?]{0,60}\\s)?${ARRANGED}\\b` +
    `|\\b(?:is|are|was|were)\\s+(?:now\\s+)?${ARRANGED}\\b` +
    `|\\b${ARRANGING}\\s+(?:a|an|the|her|his|their|your|[A-Z])` +
    `|^${ARRANGE}\\s+(?!for\\b|on\\b|to\\b|of\\b)` +
    // "request a showing", "confirm the inspection", "make an appointment", "put the open house on the calendar".
    `|\\b(?:will|to|and|or|then|also|her|him|them)\\s+(?:(?:request|confirm)\\s+${FILL}{0,3}(?:showings?|visit|inspection|appointment|walk-?through|open\\s+house|meeting|shoot|appraisal)(?=\\s+(?:of|for|on|with|at)\\b|\\s*$)|make\\s+(?:a|an|another)\\s+${FILL}{0,2}(?:appointment|visit)(?=\\s+(?:for|on|with|at)\\b|\\s*$)|put\\s+${FILL}{0,3}(?:showings?|inspection|appointment|walk-?through|open\\s+house|meeting|shoot|appraisal)\\s+(?:on|in)\\s+(?:the|her|his|their|my|our)\\s+calendar\\b)`,
  "gu",
);

const WORK = "(?:add|ask|bring|call|check|collect|compare|confirm|create|deliver|do|draft|drop|email|file|find|finish|follow|forward|get|give|go|hand|have|help|install|let|look|mail|make|meet|message|pay|pick|post|prepare|print|publish|pull|put|remind|review|run|send|share|show|sign|submit|take|talk|tell|text|tour|update|upload|visit|walk|wire|write|report|reply|answer|present|request|list|negotiate|introduce)";
/** Another piece of work behind the first one: "and send Connie", ", call her", "Patrick will send". */
const MORE_WORK = new RegExp(`(?:\\b(?:and|or|then)|[,;])\\s+(?:(?:then|also|will|to)\\s+)*${WORK}\\b|(?:(?<!\\b(?:who|that|which)\\s)\\bwill|['\u2019]ll)\\s+(?:also\\s+|then\\s+)?${WORK}\\b|\\b(?:before|after)\\s+[a-z]+ing\\b`, "i");

export const CLOCK = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b))?)";
/** A home somebody goes to: "the rambler", "2207 Alder Ct", "the open house". */
const PLACE = "(?:homes?|houses?|condos?|townhouses?|townhomes?|propert(?:y|ies)|places?|units?|apartments?|duplex(?:es)?|bungalows?|ramblers?|cottages?|lofts?|buildings?|lots?|listings?|open\\s+house|\\d+\\s+(?:[NSEW]{1,2}\\s+)?[A-Z0-9][\\p{L}\\d]*)";
/** Who a promise is of: "Barbara will", "Barbara and Denise agreed to". */
const WHO_WILL =
  "^\\s*\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)?(?:\\s+and\\s+(?:the\\s+|her\\s+|his\\s+)?[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+)?)?\\s+(?:will|agreed\\s+to|promised\\s+to|is\\s+going\\s+to|plans\\s+to)\\s+(?:(?:also|then)\\s+)?";
/** "Barbara will meet Carl and Joan", "Morgan will tour homes with", "Joyce will show Dale the condo". */
const ATTENDS = new RegExp(
  WHO_WILL +
    `(?:meet(?:\\s+(?:up\\s+)?with)?\\s+(?!(?:(?:the|a|an|her|his|their|all|every|any)\\s+(?:[\\p{L}'’-]+\\s+)?|(?:\\p{Lu}[\\p{L}-]+\\s+)?\\p{Lu}[\\p{L}-]*['’]s?\\s+(?:\\p{L}+\\s+)?)(?:deadline|price|terms?|conditions?|requirements?|request|budget|criteria|needs)\\b)\\S|be\\s+(?:there|at)\\b|attend\\s+(?!to\\b)` +
    `|(?:visit|tour|see|walk|show)\\s+(?!if\\b|whether\\b|how\\b|what\\b|that\\b|why\\b|about\\b|to\\b)(?:(?!\\b(?:how|what|that|why|of|about|for|sales|comps|prices|numbers|photos|pictures|lists?|reports?|disclosures|details|she|he|they)\\b)[^.!?;,]){0,60}?\\b${PLACE}(?![\\p{L}\\d])(?!\\s+(?:plans?|presentations?|packets?|sheets?|agreements?|descriptions?|photos?|options|rules)\\b))`,
  "u",
);
/** What people do together when somebody comes by. Any other reason to go somewhere is an errand. */
const TOGETHER = "(?:go\\s+(?:over|through)|talk|speak|discuss|chat|catch\\s+up|meet|see|look(?!\\s+up)|walk|tour|visit|sign|attend|be\\s+there|review|explain|check\\s+on|say\\s+(?:hello|hi))\\b";
const WEEKDAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\\b";
/** Where the words for a place end. */
const ENDS = `(?=\\s*(?:$|[.,])|\\s+(?:(?:on|at|in|to|with|for|and|by|before|after|around|again|this|next|today|tonight|tomorrow|later|first\\s+thing|(?:early\\s+|late\\s+)?${WEEKDAY})|(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d))`;
/** A home, somebody's own place, also that of two people, or the appointment itself. */
const WHERE = `(?:(?:\\p{Lu}[\\p{L}-]*\\s+){1,2}(?:and|&)\\s+(?=\\p{Lu}))?(?:(?:(?!(?:to|for|with|and|by|on|at|of|about)\\b)[\\p{L}'\u2019-]+\\s+){0,4}?(?:${PLACE}(?:\\s+(?!${WEEKDAY})\\p{Lu}[\\p{L}.]*)*|inspection|appraisal|walk-?\\s?through|showing|closing|meeting)|\\p{Lu}[\\p{L}-]*['\u2019]s?(?:\\s+(?:office|work))?)`;
/** "Donna will come by the house", "stop by Raymond's", "come over on Tuesday", "come to the open house". Nobody of the client is at the title company, and "go over the offer" is no visit. */
const COMES_BY = new RegExp(
  `${WHO_WILL}(?:(?:come|stop|drop|swing|pop|go|be)\\s+by|(?:stop|drop|pop)\\s+in|come\\s+(?:over|out))(?:\\s+(?:to|at))?(?:\\s+${WHERE})?${ENDS}|${WHO_WILL}(?:come|go)\\s+(?:over\\s+|out\\s+)?to\\s+${WHERE}${ENDS}`,
  "u",
);
/** A reason to come by that is work of its own: "to drop off the check", "for the keys", "with the signed papers", "and leave the sign", "dropping off the papers". */
const ERRAND = new RegExp(
  `\\bto\\s+(?!(?:the|an?|her|his|their|your|my|our)\\b|${TOGETHER})\\p{Ll}` +
    `|\\bfor\\s+(?!(?:an?|the)\\s+(?:\\p{Ll}+\\s+)?(?:visit|talk|chat|look|tour|walk-?\\s?through|inspection|appraisal|showing|meeting|coffee|appointment)\\b|\\d|${WEEKDAY})` +
    `|\\bwith\\s+(?!\\p{Lu}[\\p{L}-]*(?!['\u2019\\p{L}])|(?:her|his|their|the|an?)\\s+(?:husband|wife|partner|family|mother|father|son|daughter|inspector|appraiser|photographer|stager|contractor|clients?|buyers?|sellers?|lender)\\b(?!['\u2019])|(?:them|him|her|you)\\b(?!\\s+\\p{Ll}))` +
    `|\\b(?:and|then)\\s+(?!${TOGETHER}|(?:the|an?|her|his|their)\\b)\\p{Ll}|&\\s*\\p{Ll}|,\\s*(?:and\\s+)?(?:dropping|picking|leaving|taking|delivering|returning|collecting)\\b|\\b(?:so|bring(?:s|ing)?)\\b`,
  "u",
);

/** Something she brings along has to be made: "will meet them with the comps". What they go through together there does not count. */
const BRINGS = /\b(?:with|bring(?:ing)?|and)\s+(?:[^.!?;,\s]+\s+){0,4}?(?:comps|comparables|lists?|sheets?|reports?|disclosures?|paperwork|papers|contracts?|offers?|CMA|packets?|summar(?:y|ies)|comparisons?|documents?|flyers?|brochures?|copies|details|numbers|figures|estimates?|quotes?|pricing|analysis|checklists?)\b/i;
/** The same with what only counts when she comes with it: "with three homes picked out", "with the letter ready", "with new photos". Not "with Hal about the letter". */
const COMES_WITH = /\b(?:with|bring(?:ing)?)\s+(?:(?!(?:about|on|at|and|for|to|over|in|of|near|from|before|after|who|by)\b)[^.!?;,\s]+\s+){0,4}?(?:(?:letters?|photos?|pictures?|plans?|slides|samples|drawings|floor\s*plans?|keys)\b(?!\s+(?:of|company|agent)\b)|(?:homes?|houses?|condos?|listings?|places?|options|ideas|names)\s+(?:picked|chosen|selected|ready|lined\s+up|in\s+hand|in\s+mind)\b)/i;
/** The appointment itself comes first: "Tour of the Pier Road townhouse on Saturday, January 2 at 10 AM, which Ina Frost agreed to." A tour schedule or an inspection report is a thing. */
const MEETING = /^\s*(?:(?:the|a|an|another|first|second|third|final|private|virtual|home|house|buyer|listing)\s+)*(?:tours?|showings?|walk-?(?:\s?)through|open\s+house|inspection|meeting|visit)(?:\s+with\s+\S+|(?=\s+(?:of|at|on|for|to\s+(?:see|tour|visit)|is|was|set|scheduled|moved)\b|\s*[,.]))/i;
/** Work that hangs on the appointment: "which Ruth promised the disclosures for", "Ruth to email the address", "once she gets the list". */
const HANGS_ON = /\b(?:promised\s+(?:[\p{L}-]+\s+)?(?:the|an?|her|his|their)|owes|(?:has|needs|going)\s+to\s+(?!(?:attend|be|see|go|come|join|meet)\b)|needs\s+(?:the|an?|her|his|their)|once\s+\p{L}+\s+(?:gets|has|finds)|picks|finds|chooses|prepares)(?!\p{L})|\bto\s+(?:send|email|text|get|pick\s+up|prepare|draft|write|print|pull|find|bring|call|order|advertise|post)\b/iu;
/** And it still has to be arranged. */
const TO_BE_MADE = new RegExp(`\\b(?:will|to|must|should)\\s+(?:be\\s+)?(?:${ARRANGE}\\b|${ARRANGED}|confirm|request)`, "i");

/**
 * True when a promise is only to be somewhere: to meet somebody, to show or to visit a home, or the tour itself. That is an appointment, so
 * no work was promised. With other work in the same sentence it is a promise of work, and so it is in doubt.
 */
export const attends = (statement: string): boolean => {
  // The day of a visit may still be open: "on a day still to be picked".
  const comesBy = COMES_BY.test(statement) && !ERRAND.test(statement.replace(COMES_BY, " ").replace(/\bto\s+be\s+(?:picked|set|chosen|agreed|decided|confirmed)\b/g, " "));
  return keepsAppointment(comesBy ? statement.replace(/,(?=\s+to\s+(?:review|explain|check\s+on)\b)/g, "") : statement, comesBy);
};

/** comesBy: "come by the house" counts as well. What its day is, is not read from that: "will drop by 14 Elm St after the inspection at 3 PM". */
function keepsAppointment(statement: string, comesBy = false): boolean {
  if (MEETING.test(statement)) {
    const rest = statement.replace(MEETING, "");
    return !BRINGS.test(rest) && !COMES_WITH.test(rest) && !MORE_WORK.test(rest) && !TO_BE_MADE.test(rest) && !HANGS_ON.test(rest);
  }
  if (!(comesBy || ATTENDS.test(statement)) || BRINGS.test(statement) || COMES_WITH.test(statement)) return false;
  const rest = statement.replace(/^[^.!?;,]*?\s(?:will|to)\s+(?:(?:also|then)\s+)?\S+/, "");
  // "At 4 PM on Tuesday, to go over the offer" is said of the visit too.
  return !MORE_WORK.test(rest.replace(/,(?=\s+to\s+(?:go\s+over|talk|discuss|meet|see|look|walk|tour|visit|sign)\b)/g, "").replace(/\b(?:and|then)\s+(?:then\s+)?(?:tour|visit|walk|see|show|talk|meet|look|go)\b/gi, " "));
}

/** What may stand between the word that says which day it is and the date: "the morning of", "next", "10 AM". */
const PART = "(?:the\\s+)?(?:early\\s+|late\\s+)?(?:morning|afternoon|evening|night|weekend|week)\\s+of\\s+";
const BETWEEN = `(?:(?:this|next|coming)\\s+|${PART}|${CLOCK},?\\s+)*`;
const DEADLINE = new RegExp(`\\b(?:by|until|due|no later than|not later than|on or before|not before)\\s+(?:on\\s+|(?:the\\s+)?end of (?:the\\s+)?(?:business\\s+)?day,?\\s+|${BETWEEN})*$`, "i");
/** "before 5 PM on Thursday" is a time on that day, so the day itself is still in it. */
const TIME_BEFORE = new RegExp(`\\bbefore\\s+${CLOCK},?\\s+(?:on\\s+)?$`, "i");
/** Directly in front of the date, or with the thing it is before in between: "before Sunday's meeting, Sunday, December 27", "before the showing on". */
/** A time of the day itself is no thing the work comes before: "before lunch on Friday" is due on Friday. */
const SAME_DAY = "(?![^.!?]*\\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\\s+o['\u2019]clock)?,?\\s+(?:on\\s+)?(?:(?:this|next)\\s+)?$)(?![^.!?]*\\b(?:lunch|lunchtime|midday|mid-day|dinner|breakfast|noon|midnight|eod|cob|(?:office|bank|county|courthouse|company|store|branch|shop|workday|day)\\s+(?:closes|ends|is\\s+over|is\\s+done)|(?<!\\b(?:they|we|she|he|you|i)\\s)close(?!\\s+of\\s+escrow)|(?:end|close|start)\\s+of\\s+(?:the\\s+)?(?:business\\s+)?day|end\\s+of\\s+business|business\\s+hours|(?:morning|afternoon|evening)\\s+of)\\b)";
/** A word of the thing it comes before. A second piece of work ends it. */
const OF_IT = "(?!(?:and|then|will|to)\\b|(?:for|by)\\s+(?:(?:this|next)\\s+)?$)[^\\s.!?;,]+";
const BEFORE = new RegExp(`\\b(?:before|ahead\\s+of)\\s+(?:${SAME_DAY}(?:${OF_IT}\\s+){0,7}|${SAME_DAY}(?:${OF_IT}\\s+){0,3}${OF_IT},\\s+)$`, "i");
const ON = new RegExp(`(?:\\b(?:on|for)\\s+${BETWEEN}|\\b${PART})$`, "i");
/** Papers are ordered and a sign is moved on a day. That is her own work that day, unless a time makes it an appointment. */
const THING_ON = new RegExp(`\\b(?:documents?|docs|papers?|search|signs?|docusign|alerts?|reports?|lockbox|survey|certificate|packet|utilities)\\b[^.!?]*\\bon\\s+${BETWEEN}$`, "i");
/** Between "will" and the date: a clause of its own, or somebody else's deadline. The hour is then not known to be this work's. */
export const NOT_HERS = /\b(?:that|which|who|not|needs?|wants?|must|is|are|was|were|due|good|valid|extension|if|whether|from)\b|n['\u2019]t\b|\bto\s+(?!(?:the|a|an|her|his|their|my|our|your|its|all|both|each|every|him|them|us|me|you|everyone)\b|\d|[A-Z])[a-z]/;
/** Which things she sends, "four homes that fit their needs", "four that fit". It says nothing about a day. */
export const WHICH_ONES = /(?<=\p{Ll}s|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+))\s+(?:that|which)\s+(?:fit|match|suit|qualify|meet(?=\s+(?:the|their|her|his)\b))(?:\s+(?:them|him|her(?!\s+(?:needs|wants|budget|criteria|wish\s+list|search|requirements|price\s+range))|(?:the|their|her|his)\s+(?:needs|wants|budget|criteria|wish\s+list|search|requirements|price\s+range)))?(?=\s+(?:by|before|no\s+later)\b)/giu;
/** A deadline of the work, directly in front of the date. "Until" and "not before" are none. */
const BY_DAY = new RegExp(`\\b(?:by|no later than|not later than|on or before)\\s+(?:on\\s+|(?:this|next|coming)\\s+)*$`, "i");
/** The hour in front of the date: "by noon Thursday", "before 5 PM on Friday". */
const HOUR_FIRST = /\b(?:by|before|no later than)\s+(noon|midnight|(?:1[0-2]|[1-9])(?::[0-5]\d)?\s*(?:[ap]\.m\.|[ap]m))\s*,?\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i;
/** "At 11 AM on Saturday". */
const TIME_IN_FRONT = /\bat\s+(noon|midnight|(?:1[0-2]|[1-9])(?::[0-5]\d)?\s*(?:[ap]\.m\.|[ap]m))\s*,?\s+(?:on\s+)?$/i;
const TO = new RegExp(`\\b(?:re-?schedul|mov)(?:e|ed|ing)\\b[^.!?]*\\sto\\s+${BETWEEN}$`, "i");

/** A time that stands alone, "at 10", has to be one: not "at 10 Elm St", and not the first half of "2 to 4 PM". */
const TIME = new RegExp(`^,?\\s+(at\\s+)?(noon|midnight|(?:1[0-2]|[1-9])(?::[0-5]\\d)?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b))?)(?!\\s*(?:-|\\u2013|to\\b|or\\b|and\\s+(?:\\d|noon))|[\\d:%]|\\.\\d)(?=([^]*))`, "i");
export function timeBehind(rest: string): string | null {
  const m = TIME.exec(rest);
  if (!m) return null;
  const plain = /^\d+$/.test(m[2]);
  if (plain && (!m[1] || !/^(?:$|[.,;!?)]|\s+(?:for|with|so|if|since|because|in|before|after|but|when|and|sharp|instead)\b)/i.test(m[3]))) return null;
  if (!m[1] && !/m\.?$|noon|midnight/i.test(m[2])) return null;
  return m[2];
}

/** Where the sentence before the date begins. The point behind "St." or "a.m." ends none. */
export function sentenceStart(before: string): number {
  let start = 0;
  for (const m of before.matchAll(/(\S*)[.!?]\s+(?=[A-Z])/g)) if (!/^(?:st|ave?|rd|dr|ct|ln|pl|blvd|mr|mrs|ms|no|apt|jr|sr|[a-z]|[ap]\.m)$/i.test(m[1])) start = m.index + m[0].length;
  return start;
}

/** What one mention of the day is. Null when nothing in front of it says. */
function kindAt(statement: string, from: number, to: number): DayKind | null {
  const before = statement.slice(sentenceStart(statement.slice(0, from)), from);
  if (DEADLINE.test(before) || TIME_BEFORE.test(before)) return BY;
  if (BEFORE.test(before)) return { day_kind: "before", day_time: null };
  // An appointment is on its day, and the hour beside it is the hour of the appointment.
  if (keepsAppointment(statement.slice(sentenceStart(statement.slice(0, from))))) return { day_kind: "for", day_time: timeBehind(statement.slice(to)) ?? TIME_IN_FRONT.exec(before)?.[1] ?? null };
  if (!ON.test(before) && !TO.test(before)) return null;
  // The last thing to arrange in front of the date is the one the date belongs to.
  const arrange = [...before.matchAll(TO_ARRANGE)].at(-1) ?? null;
  if (!arrange) return null;
  const rest = before.slice(arrange.index + arrange[0].length);
  if (MORE_WORK.test(rest)) return BY;
  const time = timeBehind(statement.slice(to));
  if (!time && THING_ON.test(rest)) return BY;
  return { day_kind: "for", day_time: time };
}

/** What she passes on or waits for carries somebody else's hour: "tell Connie the offer expires by 5 PM", "wait for the seller's answer by". */
const PASSED_ON = /\b(?:tell|let|remind|wait|expect|present|inform|notify|warn|confirm|check|verify|ensure|make\s+sure|watch|look)\b|\b(?:arrives?|expires?|gets?\s+there|lands?|comes?|decides?|responds?|answers|signs|closes|ends|funds|starts?|leaves?|finish(?:es)?|go(?:es)?(?:\s+in)?|calls|expiring)\s+(?:by|before|no\s+later\s+than)\b/i;
/** The hour of a deadline, as the sentence writes it: "by noon Thursday", "by Thursday, December 24 at 3 PM". */
function hourAt(statement: string, from: number, to: number): string | null {
  const before = statement.slice(sentenceStart(statement.slice(0, from)), from);
  // Only the hour of a deadline. The hour beside a tour or a call may be somebody else's, and no sentence tells that for certain.
  const work = before.slice(before.toLowerCase().lastIndexOf(" will ") + 1);
  if (NOT_HERS.test(work.replace(WHICH_ONES, " ").replace(/\bwill\b/i, " ")) || PASSED_ON.test(before)) return null;
  const first = HOUR_FIRST.exec(before)?.[1];
  if (first) return first;
  return BY_DAY.test(before) ? timeBehind(statement.slice(to)) : null;
}

/** Whether the sentence writes this very day out, month and date. A weekday alone does not count. */
export function namesDay(statement: string, ymd: string): boolean {
  return dayForm(ymd).test(statement);
}

/** The kind of this day in this sentence. A deadline anywhere in it wins, and so does everything that is not certain. */
export function dayKind(statement: string, ymd: string): DayKind {
  const weekday = longDay(ymd).split(",")[0];
  const full = [...statement.matchAll(dayForm(ymd))];
  // A weekday by itself, when the sentence gives no more of the day. One in front of another date is not this day.
  const named = full.length ? full : [...statement.matchAll(new RegExp(`\\b${weekday}\\b(?!,?\\s+(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+)?\\d{1,2}(?:[/,.]|\\b(?!:|\\s*[ap]\\.?m)))`, "gi"))];
  const kinds = named.map((m) => kindAt(statement, m.index, m.index + m[0].length)).filter((k) => k !== null);
  const kind = kinds.find((k) => k.day_kind === "by") ?? kinds[0] ?? BY;
  if (kind.day_kind !== "by") return kind;
  // A deadline, or a day of her own work: its hour when the sentence gives one, and only one.
  const hours = new Set(named.map((m) => hourAt(statement, m.index, m.index + m[0].length)).filter((h) => h !== null));
  return { day_kind: "by", day_time: hours.size === 1 ? [...hours][0] : null };
}
