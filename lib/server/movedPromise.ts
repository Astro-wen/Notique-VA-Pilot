/**
 * A promise whose day somebody moved by hand keeps its sentence. This is the sentence with the day it has now, for the
 * draft writer, and the day of another thing in it that a newer conversation moved. Pure functions, and only what is
 * certain: in doubt a sentence stays as it was said.
 */
import { carrier, correctedAway, sameThing, withoutPlaces, type AmountPart } from "@/lib/client/amounts";
import { saidDays } from "@/lib/client/figures";
import { ownThings, thingsIn } from "@/lib/client/years";
import type { ChangedSince } from "@/lib/types";
import { hours, namesIn, NO_NAME, sameHour, withoutLeftDay } from "./changes";
import { CLOCK, NOT_HERS, WHICH_ONES, dayKind, sentenceStart, timeBehind } from "./daykind";
import { addresses, dayForm, longDay, samePlace } from "./work";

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

/** What a sentence can say of the one who comes, or of the visit, without telling which visit it is. */
const NOTHING_OF_IT = new Set("the and for with from will has have who that this her his their our its your are was were been does doing done home house property place condo townhouse listing licensed certified general same new now also there over here still let inspect inspects inspecting inspector inspectors inspection inspections appraise appraises appraising appraiser appraisers appraisal appraisals photo photos photograph photographs photographer photographers photography picture pictures shoot session visit appointment company name named uses hired booked set scheduled come comes coming meet meets meeting take takes taking attend attends".split(" "));
/** The whole home, behind "inspect". Anything else there is a visit of its own. */
const WHOLE_HOME = /^(?:the|this|that|her|his|their|our|its|your|whole|entire|home|house|property|place|condo|unit|townhouse|townhome|building|everything|it)$/;
const PART_OF_A_HOME = "(?:roof(?:er|ing)?|furnaces?|boiler|hvac|chimney|septic|sewer|pests?|termites?|radon|mold|asbestos|pool|plumb(?:er|ing)|electric(?:al|ian)|wiring|foundation|structural|gutters?|deck|windows?|fireplace|crawl-?\\s?space|attic|basement|garage|drains?|drainage|pipes?|heat(?:er|ing)|permits?|city|county|drone|video|aerial|twilight)";
/** The words that say which visit it is: "the septic inspection", "will inspect the chimney", "the roof inspector". until: where its day stands. */
function whichOne(sentence: string, until = sentence.length): string[] {
  const front = withoutPlaces(sentence.slice(0, until));
  const all = (re: RegExp, text = front) => [...text.matchAll(re)].map((m) => m[1].toLowerCase());
  const objects = all(/\b(?:inspect(?:s|ed|ing)?|apprais(?:es?|ed|ing)|(?:inspection|appraisal)s?\s+(?:of|for))((?:\s+\p{Ll}[\p{L}'\u2019-]*)+)/gu)
    .flatMap((said) => said.split(/\s(?:on|at|for|with|to|by|in|from|and|is|are|was|will|moves?|moved|as|before|after|because|since|so|then|again|there|now|next|this)(?=\s|$)/)[0].split(/\s+/).filter((w) => w && !WHOLE_HOME.test(w)));
  return [
    ...all(/(?<![\p{L}'\u2019-])(\p{Ll}[\p{L}'\u2019-]{2,})\s+(?:inspect(?:ion|or)|apprais(?:al|er)|photo(?:s|grapher|graphy)?(?!\p{L})|shoot|session)/gu).filter((w) => !NOTHING_OF_IT.has(w) && !WHOLE_HOME.test(w)),
    ...objects,
    ...all(new RegExp(`\\b(${PART_OF_A_HOME})\\b`, "giu")),
    ...all(new RegExp(`^[^.]*?\\b(?:for|of|only)\\s+(?:(?:the|her|his|their)\\s+)?(${PART_OF_A_HOME})\\b`, "giu"), sentence.slice(until)),
  ].map((w) => w.replace(/s$/, ""));
}

/** Whether a sentence tells of the visit for one part of the home, "will inspect the roof", and the older words know nothing of that part. */
export const ofAnotherPart = (sentence: string, before: string): boolean =>
  [...withoutPlaces(sentence).matchAll(new RegExp(`\\b(?:inspect|apprais)\\p{L}*\\s+(?:(?:of|for|the|her|his|their)\\s+){0,2}(${PART_OF_A_HOME})\\b|\\b(${PART_OF_A_HOME})\\s+(?:inspect|apprais)`, "giu"))].some(([, behind, front]) => !before.toLowerCase().includes((behind ?? front).toLowerCase().replace(/s$/, "")));

/** Whose home or visit it is, and who only opens the door, are not the one who comes: "Connie's inspection", "Connie will be home for", "Connie booked". */
const NOT_THE_VISITOR = /\p{Lu}[\p{L}-]*(?:\s+(?:and\s+)?\p{Lu}[\p{L}-]*)*(?:['\u2019]s?(?=\s)|\s+(?:(?:will\s+be|is|are)\s+(?:home|there)|will\s+let|(?:has\s+|have\s+)?(?:agreed|asked|booked|hired|wants?))\b)/gu;
/** The people and the companies a sentence names. */
const whoIn = (text: string): string[][] => namesIn(text.replace(NOT_THE_VISITOR, " . ")).map((run) => run.split(/\s+/).filter((w) => !NO_NAME.has(w))).filter((run) => run.length > 0);
/** "Dale" and "Dale Voss" are one, "Dale Voss" and "Dale Reed" are two. */
const samePerson = (a: string[], b: string[]) => a.every((w) => b.includes(w)) || b.every((w) => a.includes(w));
/** The company somebody comes from: "from Sound Stucco", "Tom Reed, Sound Stucco,". */
const COMPANY = /(?:\b(?:from|of|with(?=\s+\p{Lu}\S*\s+(?:&\s+)?\p{Lu}))\s+|[,(:]\s*)(?:the\s+)?(\p{Lu}[\p{L}&'\u2019-]*(?:\s+(?:&\s+|and\s+)?\p{Lu}[\p{L}&'\u2019-]*)*)/gu;
/** A company that says by its name that it does this very work. */
const OF_THIS_WORK = /\b(?:(?:home|house|property)\s+)?(?:inspect|apprais|photo)/i;
/** The words of a change that speak of one who comes and is not named: "she found a new inspector", "a second home inspection", "somebody else". */
const UNNAMED = /\b(?:an?|new|another|different|other|second)\s+(?:\p{L}+\s+){0,2}?(?:inspectors?|appraisers?|photographers?|company|firm|vendor)\b|\b(?:another|different|other|second|extra|additional)\s+(?:\p{L}+\s+)?(?:inspection|appraisal|photo|shoot|session|one|person|guy)\b|\b(?:some(?:body|one)|anyone|anybody)\s+else\b|\b(?:replac|switch|swap|chang)(?:e|es|ed|ing)\s+(?:\p{L}+\s+){0,2}?(?:inspectors?|appraisers?|photographers?|company)\b/iu;
/** Whether a sentence names somebody else than the change does, or a company the change knows nothing of. Without a name in the change nobody is somebody else. hosts: the names of the client and of the User, who move a visit or attend it and never are the one who comes. */
function anotherPerson(sentence: string, words: string, hosts: string[]): boolean {
  const [mine, theirs] = [whoIn(sentence), whoIn(words)];
  const home = new Set(hosts.flatMap((n) => n.split(/[^\p{L}-]+/u)));
  const come = theirs.filter((run) => !run.every((w) => home.has(w)));
  // Whether the one named here still comes nobody can tell.
  if (mine.length > 0 && (UNNAMED.test(words) || mine.some((run) => new RegExp(`\\b(?:instead of|rather than|without|replac(?:e|es|ed|ing)|not|cancel(?:s|ed|led)?|fired|dropped)\\s+(?:${run.join("|")})(?!\\p{L})`, "iu").test(words)))) return true;
  if (mine.length > 0 && come.length > 0 && !mine.some((a) => theirs.some((b) => samePerson(a, b)))) return true;
  return [...withoutPlaces(sentence).matchAll(COMPANY)].some(([, name]) => !OF_THIS_WORK.test(name) && whoIn(name).some((a) => !theirs.some((b) => samePerson(a, b))));
}

/**
 * Whether a sentence may give a day to another one of its kind than the change speaks of: "the septic inspection" beside "the
 * home inspection", "will inspect the roof", the inspection of another house, one by somebody else, or one at another hour of that day. In doubt it does.
 * before and now: the older words of the change, and the newer. hosts: the client and the User, by name.
 */
export function anotherOne(sentence: string, thing: DayThing | null, day: { start: number } | undefined, before: string, now: string, hosts: string[] = []): boolean {
  const words = `${before} ${now}`;
  const kind = thing?.word && new RegExp(`(\\p{Ll}{4,})\\s+${thing.word}(?!\\p{L})`, "u").exec(sentence)?.[1];
  const [here, there] = [addresses(sentence), addresses(words)];
  const lacks = (which: string[], text: string) => which.some((w) => !text.toLowerCase().includes(w));
  const [mine, theirs] = [hours(sentence), hours(before)];
  return anotherPerson(sentence, words, hosts) || (!!kind && ownThings(kind).some((w) => !ownThings(words).includes(w)))
    || (here.length > 0 && there.length > 0 && !here.some((x) => there.some((y) => samePlace(x, y))))
    || lacks(whichOne(sentence, day?.start), words) || lacks([before, now].flatMap((x) => whichOne(x)), sentence)
    || (mine.length > 0 && theirs.length > 0 && !mine.some((h) => theirs.some((x) => sameHour(x, h))));
}

/** What a day is called by when it says nothing of its own: "the inspection visit" can be the inspection. */
const ONLY_A_DAY = /^(?:date|visit|appointment|session|time|meeting|shoot|slot)$/;
/** Whether two things are certainly not the same, or one only has the name of the other in front of it: "the closing" and "the closing checklist". */
function apartFrom(a: DayThing, b: DayThing): boolean {
  if (otherThing(a, b)) return true;
  const [mine, theirs] = [one(a.word!, a.there), one(b.word!, b.there)];
  const named = (x: DayThing, w: string) => x.all.some((y) => one(y, x.there) === w);
  return mine !== theirs && named(a, theirs) !== named(b, mine) && ![mine, theirs].some((w) => ONLY_A_DAY.test(w));
}
/**
 * Things that left one day for different ones, each told of its own thing: the photos went to January 20, the inspection
 * to January 11. Null where one of them is not certain: then only that the day is over is known.
 */
export function eachOfItsOwn(things: { thing: DayThing | null; now: string | null }[]): { of: string[]; but: string[]; also: string[] }[] | null {
  const sure = things.map((x) => x.thing).filter((x): x is DayThing => !!x?.word && !x.loose);
  if (sure.length < things.length) return null;
  const found = things.map((x, i) => {
    const others = sure.filter((_, j) => things[j].now !== x.now);
    if (!others.every((y) => apartFrom(sure[i], y))) return null;
    const [mine, theirs] = [wordsOf(sure[i]), others.flatMap(wordsOf)];
    // The word that carries the day counts also where the other thing is named after it: the last one in front of a day says whose it is.
    const [of, but] = [mine.filter((w, k) => !k || !theirs.includes(w)), theirs.filter((w) => !mine.includes(w) || others.some((y) => wordsOf(y)[0] === w))];
    return { of, but: Array.from(new Set(but)), also: alsoOf(sure[i]) };
  });
  return found.every((x) => x) ? (found as { of: string[]; but: string[]; also: string[] }[]) : null;
}

/** "Is the home inspector and will inspect 62 Quarry Lane": who somebody is, and what this very person does. */
const WHO_AND_WHAT = /\bis\s+(?:the|a|an|her|his|their|our)\s+(?:\p{Ll}+\s+)?(?:inspector\s+and\s+(?=(?:will\s+)?inspects?\b)|appraiser\s+and\s+(?=(?:will\s+)?appraises?\b)|photographer\s+and\s+(?=(?:will\s+)?photographs?\b))/iu;
/** A promise to be there for somebody who comes: "will let the photographer in at 62 Quarry Lane on". The day is that of the visit. */
export const LETS_IN = /\bwill\s+let\s+the\s+(?:home\s+)?(?:photographer|inspector|appraiser)\s+in\b/i;
/** With this in it a sentence about a person tells of the day itself, and not only when the thing is: "cannot make", "moved the inspection to", "asked for". */
const OF_THE_DAY = /\b(?:not|no|never|cannot|only|both|either|or|unless|if|until|instead|away|free|available|moved|changed|cancell?ed|asked|wants?|wanted|prefers?|hoped)\b|n['\u2019]t\b/i;
/** What left this day by a change. A newer conversation often keeps only "Tuesday, January 5" of what stood before: then what its own sentence speaks of. */
const leftBy = (c: ChangedSince, was: string, now: string | null): DayThing | null => {
  const [read, newer] = [c.at.slice(0, 10), withoutLeftDay(c.statement)];
  const come = (saidDays(newer, read) ?? []).find((x) => longDay(x.day) === now);
  return [thingOf(c.before ?? "", was, read), come ? thingOf(newer, come.day, read) : null].find((x) => x?.word) ?? null;
};
/** Two things can leave one day for different ones. Of the changes that count for a sentence, those that move a day it gives to certainly another thing are left out. */
export function ofItsThings(statement: string, read: string, changes: ChangedSince[]): ChangedSince[] {
  const gone = changes.map((c) => (c.before ? correctedAway(withoutLeftDay(c.before), withoutLeftDay(c.statement), c.at.slice(0, 10)).filter((x) => typeof x.was === "string") : []));
  return changes.filter((c, i) => !gone[i].some(({ was, now }) => gone.filter((g) => g.some((x) => x.was === was)).length > 1 && otherThing(leftBy(c, was as string, now), thingOf(statement, was as string, read))));
}

/**
 * A note about a person who does something on a day, in parts, with that day struck once a newer note gives the very same thing
 * another one: "Dale Voss will inspect 62 Quarry Lane on Tuesday, January 5". read: the day the words were written on. Null when nothing is certain.
 */
export function personParts(statement: string, read: string, changes: ChangedSince[], hosts: string[] = []): AmountPart[] | null {
  for (const c of changes.filter((x) => x.before && (x.checked || x.by_user))) {
    const newer = withoutLeftDay(c.statement);
    for (const { was, now } of correctedAway(withoutLeftDay(c.before!), newer, c.at.slice(0, 10))) {
      const [d, second] = (saidDays(statement, read) ?? []).filter((x) => x.day === was);
      const come = (saidDays(newer, c.at.slice(0, 10)) ?? []).find((x) => longDay(x.day) === now);
      if (!d || second || !come || typeof was !== "string") continue;
      const front = statement.slice(sentenceStart(statement.slice(0, d.start)), d.start);
      const [mine, theirs] = [thingOf(statement, was, read), leftBy(c, was, now)];
      if (!mine?.word || !theirs?.word || otherThing(theirs, mine) || anotherOne(statement, mine, d, c.before!, newer, hosts)) continue;
      // Any word that nobody knows here may say that it is another visit, also behind the day: "only the well", "for the bank".
      if (!(withoutPlaces(`${statement.slice(0, d.start)} . ${statement.slice(d.end)}`).match(/(?<![\p{L}'\u2019-])\p{Ll}[\p{L}'\u2019-]{2,}/gu) ?? []).every((w) => NOTHING_OF_IT.has(w) || `${c.before} ${newer}`.includes(w))) continue;
      if (DEADLINE.test(front) || AHEAD_OF.test(front) || /\band\b/i.test(front.replace(WHO_AND_WHAT, " ")) || OF_THE_DAY.test(front)) continue;
      return [{ text: statement.slice(0, d.start) }, { text: statement.slice(d.start, d.end), now: newer.slice(come.start, come.end) }, { text: statement.slice(d.end) }].filter((p) => p.text);
    }
  }
  return null;
}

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

const ONE = "\\p{Lu}[\\p{L}-]*(?!['\u2019\\p{L}])";
const PERSON = `${ONE}(?:\\s+(?:and\\s+)?${ONE})*`;
const WHOSE = "\\p{Lu}[\\p{L}-]*['\u2019]s?";
const SOME = `(?:the|an?|her|his|their|our|its|two|three|four|five|six|${WHOSE})`;
/** What a promise gives: "Ruth will send Gail the net sheet". */
const GIVES = new RegExp(`^(${ONE})[^.]*?\\swill\\s+(?:(?:also|then)\\s+)?\\p{Ll}+\\s+(?:together\\s+)?(?:${PERSON}\\s+)?([^]*)$`, "u");
/** Behind a thing, what says only that it comes: "will reach Gail", "to Gail", "is ready". */
const COMES = new RegExp(`(?:\\s+(?:(?:will\\s+)?(?:reach(?:es)?|get\\s+to)|to)\\s+${PERSON}(?:\\s+from\\s+${PERSON})?|\\s+(?:will\\s+)?(?:comes?|follows?|arrives?)|\\s+(?:will\\s+be|is|are)\\s+(?:ready|done|finished|sent|coming))?(?:\\s+(?:is\\s+|are\\s+)?due)?\\s*$`, "u");
/** In front of a thing that a sentence only names again: "confirming the net sheet", "that Gail gets the net sheet". Not "needs", "signs" or "with". */
const AGAIN = new RegExp(`(?:^|[,:]|\\b(?:confirm(?:s|ing)?|say(?:s|ing)?|that|mention(?:s|ing)?|includ(?:es?|ing)|not(?:es?|ing)|cover(?:s|ing)?|recap(?:s|ping)?|repeat(?:s|ing)?|gets?|ha(?:s|ve)|receives?|(?:(${ONE})\\s+(?:will\\s+)?)?(?:sends?|emails?|texts?|gives?|shares?|promis(?:ed|es?|ing)|tell(?:s|ing)?|finish(?:es)?|writes?|prepares?)(?:\\s+${PERSON})?))\\s*$`, "u");
/** The words of a thing up to what it is for, and whose it is. "The names of two home stagers" are the stagers. */
function partsOf(thing: string): { words: string[]; whose?: string } | null {
  const bare = thing.replace(new RegExp(`^(?:${SOME}\\s+)+`, "u"), "").replace(new RegExp(`^(?:names|list|copy|copies)\\s+of\\s+(?:${SOME}\\s+)*`, "u"), "");
  const words = (/^\p{Ll}[\p{Ll}-]*(?:\s+\p{Ll}[\p{Ll}-]*)*/u.exec(bare)?.[0] ?? "").split(/(?:^|\s+)(?:for|of|at|near|with|about|before|after|from|on|in|to|by|and|ready|that|which|so)(?:\s|$)/)[0].split(/\s+/).filter(Boolean).map((w) => w.replace(/s$/, ""));
  return ownThings(words.join(" ")).length ? { words, whose: new RegExp(`^${WHOSE}`, "u").exec(thing)?.[0] } : null;
}
/**
 * A sentence without the deadline of a promise that it only repeats: "a recap email by Monday, December 28, confirming
 * the net sheet by Tuesday, December 29" beside "Ruth will send Gail the net sheet by Tuesday, December 29". Only where
 * the very thing stands in front of this day by itself: "the net sheet and the listing text by" is about two.
 */
export function withoutRepeated(sentence: string, promise: string, day: string, read: string): string {
  const until = (saidDays(promise, read) ?? []).find((d) => d.day === day)?.start;
  const [, who, gives] = GIVES.exec(promise.slice(0, until ?? 0).replace(BY, "").trimEnd()) ?? [];
  const thing = partsOf(gives ?? "");
  if (!thing) return sentence;
  const days = saidDays(sentence, read) ?? [];
  let text = sentence;
  for (const d of days.filter((x) => x.day === day).reverse()) {
    const from = sentenceStart(sentence.slice(0, d.start));
    const front = sentence.slice(from, d.start);
    if (!BY.test(front)) continue;
    const clause = front.replace(BY, "").replace(COMES, "");
    const start = [...clause.matchAll(new RegExp(`(?<![\\p{L}'\u2019-])${SOME}\\s`, "gu"))].map((m) => m.index).find((at) => {
      const [before, said] = [clause.slice(0, at), clause.slice(at)];
      const x = partsOf(said);
      const again = AGAIN.exec(/\bdue\s+$/.test(front.replace(BY, "")) ? before.replace(/\bwith\s+$/, "") : before);
      // Behind "and" it is one of its own only where the one in front has its day already.
      const own = (again && (!again[1] || again[1] === who)) || days.some((y) => y.end <= d.start && /^,?\s+and\s+$/.test(sentence.slice(y.end, from + at)));
      const bare = said.replace(new RegExp(`^(?:${SOME}\\s+)+`, "u"), "");
      // Nothing but the thing up to the day, or what the promise says of it word for word: "the listing text for 14 Birch Court".
      const whole = !/[,;:]|\sand\s/.test(bare) && (!/\s(?:for|of|at|near|with|about|before|after|from|on|in|to|that|which)\s|[\p{Lu}\d]/u.test(bare.replace(/^names\s+of\s/, "")) || gives.includes(bare));
      return own && whole && !!x && x.words.at(-1) === thing.words.at(-1) && x.words.every((w) => thing.words.includes(w)) && (!x.whose || !thing.whose || x.whose === thing.whose);
    });
    if (start !== undefined) text = text.slice(0, from + start) + text.slice(d.end);
  }
  return text;
}
