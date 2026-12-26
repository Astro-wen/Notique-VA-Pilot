/**
 * A promise whose day somebody moved by hand keeps its sentence. This is the sentence with the day it has now, for the
 * draft writer, and the day of another thing in it that a newer conversation moved. Pure functions, and only what is
 * certain: in doubt a sentence stays as it was said.
 */
import { carrier, sameThing, withoutPlaces } from "@/lib/client/amounts";
import { saidDays } from "@/lib/client/figures";
import { thingsIn } from "@/lib/client/years";
import { CLOCK, NOT_HERS, WHICH_ONES, dayKind, sentenceStart, timeBehind } from "./daykind";
import { dayForm, longDay } from "./work";

const LEADS = "\\b(?:by|before|no later than|not later than|on or before)\\s+";
const BY = new RegExp(`${LEADS}(?:on\\s+)?$`, "i");
/** "By noon on Monday": the hour belonged to the older day. */
const HOUR_FIRST = new RegExp(`(${LEADS})${CLOCK},?\\s+(?:on\\s+)?$`, "i");
/** Somebody else's deadline: "tell Connie the offer expires by". */
const THEIRS = /\b(?:wait|expect)\b|\b(?:arrives?|expires?|expiring|lands?|decides?|responds?|answers|signs|closes|ends|funds|leaves?|calls)\s+(?:by|before|no\s+later\s+than)\s/i;
/** Something with a day of its own, or a day the work is only about. Behind "on" the day may be that one. */
const HAS_ITS_DAY = /\b(?:about|from|open\s+house|clos(?:e|es|ing)|showings?|tours?|inspect\w*|apprais\w*|walk-?\s?throughs?|appointments?|meetings?|photo\w*|shoot|session|visits?|party|launch|hearing|settlement|signing|calls?|move|moving|event|deadlines?|expires?|ends?|starts?)\b/i;

/** The sentence of a promise with the day it has now in the place of the older one. Null unless that older day is certainly the day of the promise itself, wherever the sentence names it. */
export function sentenceNow(statement: string, from: string, to: string, hour: string | null): string | null {
  const found = [...statement.matchAll(dayForm(from))];
  if (!found.length || dayForm(to).test(statement)) return null;
  const arranged = dayKind(statement, from).day_kind === "for";
  let text = "";
  let at = 0;
  for (const m of found) {
    const front = statement.slice(sentenceStart(statement.slice(0, m.index)), m.index);
    const work = front.slice(front.toLowerCase().lastIndexOf(" will ") + 1).replace(WHICH_ONES, " ").replace(/\bwill\b/i, " ");
    const first = HOUR_FIRST.exec(front);
    const hers = !NOT_HERS.test(work) && !THEIRS.test(front);
    const due = hers && (BY.test(front) || !!first);
    if (!due && !(arranged && !/\bat\s+\S+(?:\s+[ap]\.?m\.?)?,?\s+on\s+$/i.test(front)) && !(hers && /\bon\s+$/i.test(front) && !HAS_ITS_DAY.test(statement.replace(/\bwill\s+(?:call|visit|move)\s+/i, " ")))) return null;
    const end = m.index + m[0].length;
    // The hour behind the older day went with it.
    const time = timeBehind(statement.slice(end));
    text += statement.slice(at, first ? m.index - first[0].length + first[1].length : m.index) + longDay(to) + (hour ? ` at ${hour}` : "");
    at = time ? statement.indexOf(time, end) + time.length : end;
  }
  return text + statement.slice(at);
}

const DEADLINE = /\b(?:by|due|until|no later than)\s+(?:on\s+)?$/i;
/** The words in front of a date from the last piece of work on: "will send the checklist for the photo visit on" is about "the photo visit on". */
const phrase = (front: string) => /^[^]*\b(?:for|about|with|before|after|to)\s+(?=\S+\s+\S)([^]*)$/i.exec(front)?.[1] ?? front;

const OWNERS = "(?:the|her|his|their|our|my|your|\\p{Lu}[\\p{L}'\u2019-]*['\u2019]s?)";
/** Where something is done, with the word that leads there: "to the house", "over at the office", and what is left of "to 58 Lindell Avenue" without its street. "The open house" and "the house inspection" are no places. */
const AT_A_PLACE = new RegExp(`\\b(?:(?:over|back|out|down|up)\\s+)?(?:to|at|into|inside|in|from|near|by|for|of|about|with)\\s+(?:${OWNERS}\\s+(?:new\\s+|old\\s+)?(?:house|home|property|office|condo|townhouse|townhome|apartment|building)\\b(?=\\s*(?:$|[,;]|(?:on|by|at|to|for|before|after|with|in|from|and|or|so|until|no|is|are|was|will)\\b))|(?:${OWNERS}\\s+)?(?=\\s))`, "gu");
/** Who a sentence begins with and what they do: "Dora will send", "Nell comes". Neither is a thing. */
const WHO_DOES = /^\s*(?:The\s+)?\p{Lu}[\p{L}'\u2019-]*(?:\s+(?:and\s+)?\p{Lu}[\p{L}'\u2019-]*)*\s+(?:will\s+(?:(?:also|then|be)\s+)*\p{L}+|(?:comes?|goes|go|drives?|stops?|meets?|visits?|arrives?)(?!\p{L}))/u;

/** Somebody who is only called, paid, written to or handed something, wherever that is done: "call the inspector at the office on", "send the inspector the keys from the office on". Sent to a place is another matter. */
const ONLY_REACHED = new RegExp(`\\b(?:call|phone|ring|text|email|e-mail|message|write|talk|speak|pay|ask|tell|remind|thank|give|send|mail|forward|hand)\\s+(?:(?:to|with)\\s+)?(?:${OWNERS}\\s+)?(?:home\\s+)?(?:inspectors?|appraisers?)\\b(?!\\s+(?:(?:over|back|out|down|up|in)\\s+)?(?:to|into|inside)\\b)`, "iu");
/** A day the work is to be done before is no day anybody is there. */
const AHEAD_OF = /\bbefore\s+$/i;

export interface DayThing {
  /** The word that carries the day: "session". */
  word: string | undefined;
  /** Only somebody at a place stands in front of the day: "Dora will be at the house on". That names no thing. */
  loose: boolean;
  /** Somebody is sent to a place, met or let in there on the day: "send the inspector to the house on". A day the work is only due by is not that. */
  there: boolean;
  /** The words of the phrase the day belongs to. */
  words: string[];
  /** All words of the sentence in front of the day. */
  all: string[];
}
/** What a sentence gives this day to. Null when it does not write the day out, or gives it to several things. */
export function thingOf(sentence: string, day: string, read: string): DayThing | null {
  const here = (saidDays(sentence, read) ?? []).filter((d) => d.day === day);
  if (here.length !== 1) return null;
  const before = sentence.slice(sentenceStart(sentence.slice(0, here[0].start)), here[0].start);
  // A place is never the thing: "send the stager to 58 Lindell Avenue on" is about the stager.
  const bare = withoutPlaces(before).replace(AT_A_PLACE, " ");
  const loose = bare !== before && thingsIn(bare.replace(WHO_DOES, "")).length === 0;
  const front = phrase(loose ? before : bare);
  return { word: carrier(front), loose, there: bare !== before && !DEADLINE.test(before) && !AHEAD_OF.test(before) && !ONLY_REACHED.test(before), words: thingsIn(front), all: thingsIn(bare) };
}

/** Who does a thing says it too: the photographer always, the inspector and the appraiser where they are at the place on that day. Somebody who is only called, paid or written to is another matter. */
const one = (w: string, there = true) => (/^(?:photo|picture|shoot|session)/.test(w) ? "photo" : (there || !/^(?:inspector|appraiser)/.test(w) ? /^(?:inspect|apprais)/.exec(w)?.[0] : undefined) ?? w.replace(/s$/, ""));
/** Whether two things are certainly not the same: each has a word that carries its day, and the sentences share none in front of it. */
export function otherThing(a: DayThing | null, b: DayThing | null): boolean {
  if (!a?.word || !b?.word) return false;
  const [mine, theirs] = [a, b].map((x) => [x.word as string, ...x.all].map((w) => one(w, x.there)));
  return !mine.some((w) => theirs.includes(w));
}
/** Whether a promise that names no thing with its day speaks of this one nowhere. Then its day is another matter. */
export const saysNothingOf = (thing: DayThing, sentence: string): boolean => {
  const said = (sentence.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => one(w));
  return ![thing.word as string, ...thing.all].map((w) => one(w)).some((w) => said.includes(w));
};
/** The words by which a sentence is known to speak of a thing. */
export const wordsOf = (thing: DayThing): string[] => Array.from(new Set([...(thing.word ? [thing.word.replace(/s$/, "")] : []), ...thing.words]));

/** The other words for a photo session. A session alone can be another one. */
export const alsoOf = (thing: DayThing): string[] => (thing.word && one(thing.word) === "photo" && [thing.word, ...thing.all].some((w) => /^(?:photo|picture|shoot)/.test(w)) ? ["photo", "picture", "shoot", "session", "photographer"] : []);

/**
 * The day of another thing that a promise names, when the newer sentence of that promise gives the very same thing
 * another one: "the checklist for the photo visit on Thursday, January 7". own: the days of the promise itself.
 * Null unless exactly one thing moved.
 */
export function thingMoved(before: string, statement: string, own: (string | null | undefined)[], read: string): { was: string; to: string; before: string; statement: string }[] | null {
  const [old, now] = [before, statement].map((text) =>
    (saidDays(text, read) ?? []).map((d) => ({ ...d, front: phrase(text.slice(sentenceStart(text.slice(0, d.start)), d.start)), said: text.slice(d.start, d.end) })),
  );
  const [gone, come] = [old.filter((d) => !now.some((x) => x.day === d.day)), now.filter((d) => !old.some((x) => x.day === d.day))].map((all) => all.filter((d) => !own.includes(d.day) && !DEADLINE.test(d.front)));
  const pairs = gone.flatMap((a) => come.filter((b) => sameThing(a.front, b.front) && sameThing(b.front, a.front)).map((b) => ({ was: a.day, to: b.day, before: `${a.front}${a.said}`, statement: `${b.front}${b.said}` })));
  return pairs.length === 1 ? pairs : null;
}
