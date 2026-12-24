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
const TO_ARRANGE = new RegExp(
  `(?<!\\bin )\\b(?:will|to|and|or|then|also|assistant(?:\\s+[A-Z][\\p{L}'-]*)?|her|him|them)\\s+(?:${ARRANGE}\\b|(?:set|line)\\s+(?:[^\\s.,;]+\\s+){1,6}up\\b)` +
    `|\\b(?:have|has|had|get|let|help|ask|asked)\\s+[A-Z][\\p{L}'-]*(?:\\s+[A-Z][\\p{L}'-]*)?\\s+${ARRANGE}\\b` +
    `|\\b(?:have|has|get|gets|be|want|wants)\\s(?:[^.!?]{0,60}\\s)?${ARRANGED}\\b` +
    `|\\b(?:is|are|was|were)\\s+(?:now\\s+)?${ARRANGED}\\b` +
    `|\\b${ARRANGING}\\s+(?:a|an|the|her|his|their|your|[A-Z])` +
    `|^${ARRANGE}\\s+(?!for\\b|on\\b|to\\b|of\\b)` +
    // "request a showing", "confirm the inspection", "make an appointment", "put the open house on the calendar".
    `|\\b(?:will|to|and|or|then|also|her|him|them)\\s+(?:request|confirm|make|put)\\s+(?:(?!(?:of|on|for|from|after|before|about|that|and|to|with|if|whether)\\b)[^\\s.,;]+\\s+){0,3}(?:showings?|visit|inspection|appointment|walk-?through|open\\s+house|meeting|shoot|appraisal)\\b(?!\\s+(?:reports?|deadline|summary|times?|results?|dates?|window|period|contingency|notes?|feedback|list|requests?)\\b)`,
  "gu",
);

const WORK = "(?:add|ask|bring|call|check|collect|compare|confirm|create|deliver|do|draft|drop|email|file|find|finish|follow|forward|get|give|go|hand|have|help|install|let|look|mail|make|meet|message|pay|pick|post|prepare|print|publish|pull|put|remind|review|run|send|share|show|sign|submit|take|talk|tell|text|tour|update|upload|visit|walk|wire|write|report|reply|answer|present|request|list|negotiate|introduce)";
/** Another piece of work behind the first one: "and send Connie", ", call her", "Patrick will send". */
const MORE_WORK = new RegExp(`(?:\\b(?:and|or|then)|[,;])\\s+(?:(?:then|also|will|to)\\s+)*${WORK}\\b|(?<!\\b(?:who|that|which)\\s)\\bwill\\s+(?:also\\s+|then\\s+)?${WORK}\\b|\\b(?:before|after)\\s+[a-z]+ing\\b`, "i");

const CLOCK = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b))?)";
/** What may stand between the word that says which day it is and the date: "the morning of", "next", "10 AM". */
const PART = "(?:the\\s+)?(?:early\\s+|late\\s+)?(?:morning|afternoon|evening|night|weekend|week)\\s+of\\s+";
const BETWEEN = `(?:(?:this|next|coming)\\s+|${PART}|${CLOCK},?\\s+)*`;
const DEADLINE = new RegExp(`\\b(?:by|until|due|no later than|not later than|on or before|not before)\\s+(?:on\\s+|(?:the\\s+)?end of (?:the\\s+)?(?:business\\s+)?day,?\\s+|${BETWEEN})*$`, "i");
/** "before 5 PM on Thursday" is a time on that day, so the day itself is still in it. */
const TIME_BEFORE = new RegExp(`\\bbefore\\s+${CLOCK},?\\s+(?:on\\s+)?$`, "i");
/** Directly in front of the date, or with the thing it is before in between: "before Sunday's meeting, Sunday, December 27", "before the showing on". */
/** A time of the day itself is no thing the work comes before: "before lunch on Friday" is due on Friday. */
const SAME_DAY = "(?![^.!?]*\\b(?:lunch|dinner|breakfast|noon|midnight|eod|cob|close(?!\\s+of\\s+escrow)|(?:end|close|start)\\s+of\\s+(?:the\\s+)?(?:business\\s+)?day|end\\s+of\\s+business|business\\s+hours|(?:morning|afternoon|evening)\\s+of)\\b)";
/** A word of the thing it comes before. A second piece of work ends it. */
const OF_IT = "(?!(?:and|then|will|to|for|by)\\b)[^\\s.!?;,]+";
const BEFORE = new RegExp(`\\b(?:before|ahead\\s+of)\\s+(?:${SAME_DAY}(?:${OF_IT}\\s+){0,7}|${SAME_DAY}(?:${OF_IT}\\s+){0,3}${OF_IT},\\s+)$`, "i");
const ON = new RegExp(`(?:\\b(?:on|for)\\s+${BETWEEN}|\\b${PART})$`, "i");
/** Papers are ordered and a sign is moved on a day. That is her own work that day, unless a time makes it an appointment. */
const THING_ON = new RegExp(`\\b(?:documents?|docs|papers?|search|signs?|docusign|alerts?|reports?|lockbox|survey|certificate|packet|utilities)\\b[^.!?]*\\bon\\s+${BETWEEN}$`, "i");
/** Words behind "will" that hang the date on something else than the work: "after the inspection on", "that the appraisal is on". */
const HANGS = /\b(?:after|following|once|when|while|since|upon|as soon as|if|whether|because|that|which|who)\b/i;
/** The date of an event the work is about, for or at: "about the walkthrough on", "for the showing on", "to the listing appointment on". */
const OF_EVENT = /\b(?:for|about|from|of|to|at|regarding)\s+(?:[^\s.,;]+\s+){0,3}(?:showings?|inspection|walk-?through|appraisal|closing|open\s+house|appointment|meeting|tour|shoot|signing|visit)\b/i;
/** "The inspection is on", "starts on". */
const IS_ON = /\b(?:is|are|starts?|begins?|happens?|takes\s+place)\s+(?:(?:set|scheduled|planned|booked)\s+)?(?:for\s+|on\s+)?(?:(?:this|next)\s+)?$/i;
/** An hour that is a deadline, in front of the date. */
const DEADLINE_HOUR = /\b(?:by|before|until|no later than)\s+(?:noon|midnight|\d)[^,]*,?\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i;
/** The hour in front of the date: "by noon Thursday", "before 5 PM on Friday". */
const HOUR_FIRST = /\b(?:by|before|until|no later than|at)\s+(noon|midnight|(?:1[0-2]|[1-9])(?::[0-5]\d)?\s*(?:[ap]\.m\.|[ap]m))\s*,?\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i;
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
  const rest = before.slice(arrange.index + arrange[0].length);
  if (MORE_WORK.test(rest)) return BY;
  const time = timeBehind(statement.slice(to));
  if (!time && THING_ON.test(rest)) return BY;
  return { day_kind: "for", day_time: time };
}

/** The hour a mention of the day gives, as the sentence writes it: "by noon Thursday", "on Saturday, January 9 at 10 AM". */
function hourAt(statement: string, from: number, to: number): string | null {
  const before = statement.slice(sentenceStart(statement.slice(0, from)), from);
  const first = HOUR_FIRST.exec(before)?.[1] ?? null;
  // The hour of a deadline is the hour of the work, whatever else the sentence holds.
  if (first && DEADLINE_HOUR.test(before)) return first;
  if (DEADLINE.test(before)) return timeBehind(statement.slice(to));
  // "Call Connie after the inspection on Monday at 9 AM": the hour is the inspection's. What stands in front of "will" is no part of the work.
  const work = before.slice(before.toLowerCase().lastIndexOf(" will ") + 1);
  if (HANGS.test(work) || OF_EVENT.test(work) || IS_ON.test(before)) return null;
  return first ?? timeBehind(statement.slice(to));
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
