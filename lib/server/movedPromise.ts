/**
 * A promise whose day somebody moved by hand keeps its sentence. This is the sentence with the day it has now, for the
 * draft writer, and the day of another thing in it that a newer conversation moved. Pure functions, and only what is
 * certain: in doubt a sentence stays as it was said.
 */
import { carrier, sameThing } from "@/lib/client/amounts";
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

export interface DayThing {
  /** The word that carries the day: "session". */
  word: string | undefined;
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
  const front = phrase(before);
  return { word: carrier(front), words: thingsIn(front), all: thingsIn(before) };
}

const one = (w: string) => (/^(?:photo|picture|shoot|session)/.test(w) ? "photo" : w.replace(/s$/, ""));
/** Whether two things are certainly not the same: each has a word that carries its day, and the sentences share none in front of it. */
export function otherThing(a: DayThing | null, b: DayThing | null): boolean {
  if (!a?.word || !b?.word) return false;
  const [mine, theirs] = [a, b].map((x) => [x.word as string, ...x.all].map(one));
  return !mine.some((w) => theirs.includes(w));
}
/** The words by which a sentence is known to speak of a thing. */
export const wordsOf = (thing: DayThing): string[] => Array.from(new Set([...(thing.word ? [thing.word.replace(/s$/, "")] : []), ...thing.words]));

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
