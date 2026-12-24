/**
 * What the day of a promise is (DATES-8 A): the day the work is due by, a day it has to be done before, or the day of
 * the thing being arranged ("will book the photographer for Thursday, January 7 at 10 AM"). Worked out from the
 * sentence and the day that is already known. No day is ever read out of a sentence here.
 */
import type { DayWord } from "@/lib/types";
import { dayForm, longDay } from "./work";

export interface DayKind {
  day_kind: DayWord;
  /** For "for" only: the time directly behind the date, as the sentence writes it: "10 AM", "noon". */
  day_time: string | null;
}

const BY: DayKind = { day_kind: "by", day_time: null };

const ARRANGE = "(?:book|schedule|re-?schedule|arrange|order|reserve|set\\s+up|line\\s+up|move(?=\\s+(?:a|an|the|her|his|their|your|it|them|[A-Z])\\b))";
const ARRANGED = "(?:booked|scheduled|re-?scheduled|arranged|ordered|reserved|set\\s+up|lined\\s+up|moved)";
const ARRANGING = "(?:booking|scheduling|re-?scheduling|arranging|ordering|reserving|setting\\s+up|lining\\s+up|moving)";
/** One of those words as something to do: "will book", "have Patrick book", "get it booked", "is booking the". A schedule or an order is a thing. */
const TO_ARRANGE = new RegExp(
  `(?<!\\bin )\\b(?:will|to|and|or|then|also|assistant(?:\\s+[A-Z][\\p{L}'-]*)?|her|him|them)\\s+(?:${ARRANGE}\\b|(?:set|line)\\s+(?:[^\\s.,;]+\\s+){1,6}up\\b)` +
    `|\\b(?:have|has|had|get|let|help|ask|asked)\\s+[A-Z][\\p{L}'-]*(?:\\s+[A-Z][\\p{L}'-]*)?\\s+${ARRANGE}\\b` +
    `|\\b(?:have|has|get|gets|be|want|wants)\\s(?:[^.!?]{0,60}\\s)?${ARRANGED}\\b` +
    `|\\b(?:is|are|was|were)\\s+(?:now\\s+)?${ARRANGED}\\b` +
    `|\\b${ARRANGING}\\s+(?:a|an|the|her|his|their|your|[A-Z])` +
    `|^${ARRANGE}\\s+(?!for\\b|on\\b|to\\b|of\\b)`,
  "gu",
);

const WORK = "(?:add|ask|bring|call|check|collect|compare|confirm|create|deliver|do|draft|drop|email|file|find|finish|follow|forward|get|give|go|hand|have|help|install|let|look|mail|make|meet|message|pay|pick|post|prepare|print|publish|pull|put|remind|review|run|send|share|show|sign|submit|take|talk|tell|text|tour|update|upload|visit|walk|wire|write)";
/** Another piece of work behind the first one: "and send Connie", ", call her", "Patrick will send". */
const MORE_WORK = new RegExp(`(?:\\b(?:and|or|then)|[,;])\\s+(?:(?:then|also|will|to)\\s+)*${WORK}\\b|(?<!\\b(?:who|that|which)\\s)\\bwill\\s+(?:also\\s+|then\\s+)?${WORK}\\b|\\b(?:before|after)\\s+[a-z]+ing\\b`, "i");

const CLOCK = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b))?)";
/** What may stand between the word that says which day it is and the date: "the morning of", "next", "10 AM". */
const BETWEEN = `(?:(?:this|next|coming)\\s+|(?:the\\s+)?(?:early\\s+|late\\s+)?(?:morning|afternoon|evening|night)\\s+of\\s+|${CLOCK},?\\s+)*`;
const DEADLINE = new RegExp(`\\b(?:by|until|due|no later than|not later than|on or before|not before)\\s+(?:on\\s+|(?:the\\s+)?end of (?:the\\s+)?(?:business\\s+)?day,?\\s+|${BETWEEN})*$`, "i");
/** "before 5 PM on Thursday" is a time on that day, so the day itself is still in it. */
const TIME_BEFORE = new RegExp(`\\bbefore\\s+${CLOCK},?\\s+(?:on\\s+)?$`, "i");
/** Directly in front of the date, or with the thing it is before in between: "before Sunday's meeting, Sunday, December 27", "before the showing on". */
const BEFORE = /\bbefore\s+(?:(?:(?:this|next)\s+)?|(?:(?:the|her|his|their|our)\s+|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day['\u2019]s\s+)(?!lunch|dinner|breakfast|end|close|start|morning|afternoon|evening|night)[a-z]+(?:,\s*|\s+on\s+))$/i;
const ON = new RegExp(`\\b(?:on|for)\\s+${BETWEEN}$`, "i");
const TO = new RegExp(`\\b(?:re-?schedul|mov)(?:e|ed|ing)\\b[^.!?]*\\sto\\s+${BETWEEN}$`, "i");

/** A time that stands alone, "at 10", has to be one: not "at 10 Elm St", and not the first half of "2 to 4 PM". */
const TIME = new RegExp(`^,?\\s+(at\\s+)?(noon|midnight|(?:1[0-2]|[1-9])(?::[0-5]\\d)?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b))?)(?!\\s*(?:-|\\u2013|to\\b|or\\b|and\\s+(?:\\d|noon))|[\\d:%]|\\.\\d)(?=([^]*))`, "i");
function timeBehind(rest: string): string | null {
  const m = TIME.exec(rest);
  if (!m) return null;
  const plain = /^\d+$/.test(m[2]);
  if (plain && (!m[1] || !/^(?:$|[.,;!?)]|\s+(?:for|with|so|if|since|because|in|before|after|but|when|and|sharp|instead)\b)/i.test(m[3]))) return null;
  if (!m[1] && !/m\.?$|noon|midnight/i.test(m[2])) return null;
  return m[2];
}

/** Where the sentence before the date begins. The point behind "St." or "a.m." ends none. */
function sentenceStart(before: string): number {
  let start = 0;
  for (const m of before.matchAll(/(\S*)[.!?]\s+(?=[A-Z])/g)) if (!/^(?:st|ave?|rd|dr|ct|ln|pl|blvd|mr|mrs|ms|no|apt|jr|sr|[a-z]|[ap]\.m)$/i.test(m[1])) start = m.index + m[0].length;
  return start;
}

/** What one mention of the day is. Null when nothing in front of it says. */
function kindAt(statement: string, from: number, to: number): DayKind | null {
  const before = statement.slice(sentenceStart(statement.slice(0, from)), from);
  if (DEADLINE.test(before) || TIME_BEFORE.test(before)) return BY;
  if (BEFORE.test(before)) return { day_kind: "before", day_time: null };
  if (!ON.test(before) && !TO.test(before)) return null;
  // The last thing to arrange in front of the date is the one the date belongs to.
  const arrange = [...before.matchAll(TO_ARRANGE)].at(-1) ?? null;
  if (!arrange) return null;
  if (MORE_WORK.test(before.slice(arrange.index + arrange[0].length))) return BY;
  return { day_kind: "for", day_time: timeBehind(statement.slice(to)) };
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
  return kinds.find((k) => k.day_kind === "by") ?? kinds[0] ?? BY;
}
