/**
 * What the model leaves out when a promise is made anew: which older promise it is, and the day its sentence names.
 * Both only where the words leave no doubt.
 */
import type { SuggestedTask } from "@/lib/types";
import { dayKind } from "./daykind";
import { CLOCK, IN_TOUCH, keepsDay, objectOf, OF_A_THING, OTHERS, sameButDay, sameTimes, secondJob, withoutTimes, wordsOf, type Heard } from "./keptday";
import { addresses, dayForm, samePlace } from "./work";
import { datesInText, namesMore } from "./worklist";

interface Promised {
  statement: string;
  suggested_task: SuggestedTask;
}
/** An open promise of the same client. `day` is the one every screen shows for it. */
export interface OpenPromise extends Promised {
  id: string;
  day: string | null;
}

/** Words that do not say what the work is: how it reaches the client, how many there are, and that they fit. */
const NO_THING = /^(?:will|also|then|only|just|and|or|to|of|for|with|in|near|that|which|who|all|each|every|her|his|their|its|them|him|it|send|email|text|share|get|give|forward|deliver|pull|find|build|make|prepare|draft|write|create|research|look|up|like|fit|fits|match|matching|new|more|some|list|lists|shortlist|information|info|details|names|options|one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/;

/** A further piece of work beside the one that is open: "also", "another list", "three more homes", "the second house". */
const FURTHER = /\b(?:also|another|others?|second|third|additional|extra|separate|too|as\s+well|again|else|more(?!\s+than))\b/gi;

/** Who the work is for, or where: "for his tenant", "in downtown", "at the lake". The word behind it, and the one after. A price is neither: "for no more than $450,000". */
const FOR_OR_WHERE = /\b(?:for|in|at|near|around)\s+(?!(?:no|not|less|more|under|over|about|up|least|most|only)\b)(?:(?:his|her|their|my|our|a|an|the|some)\s+)?([\p{L}'\u2019-]+)(?:\s+([\p{L}'\u2019-]+))?/giu;

/** Somebody the work was not for so far: "homes for his mother". */
const SOMEBODY = /^(?:mother|father|mom|dad|parents?|sister|brother|son|daughter|kids?|children|cousin|aunt|uncle|friends?|neighbou?rs?|colleague|boss|partner|wife|husband|family|in-laws?)(?:['\u2019]s?)?$/;

/**
 * The open promise that a new one is, when the model did not say so. It says the same but for the day. Or it says
 * everything the old one says and only adds a detail to it, with the day of the old one or with none, so that keepsDay
 * says nothing moved. The same kind of work alone is never enough: "Riverside" beside "Maplewood" is a second job, and so
 * is everything she says "too" with. names: the names of the User and the client. Null when none fits, or more than one.
 */
export function madeAnew(note: Promised & Heard & { follow_up_date?: string | null }, open: OpenPromise[], names: string[]): OpenPromise | null {
  if (secondJob(note.statement, note.said.filter((line) => !note.others?.includes(line)))) return null;
  const people = wordsOf(names.join(" "));
  const things = (text: string) => [...wordsOf(text)].filter((w) => !NO_THING.test(w) && !people.has(w.replace(/['\u2019]s$/, "")));
  const homes = (p: Promised) => addresses(`${p.statement} ${p.suggested_task.title}. ${p.suggested_task.description}`);
  const about = open.filter((o) => {
    const [here, there] = [homes(note), homes(o)];
    return !here.length || !there.length || here.some((x) => there.some((y) => samePlace(x, y)));
  });
  // The very same sentence without a day names no other day, so it says nothing about which promise it is.
  const again = about.filter((o) => (note.follow_up_date || note.statement !== o.statement) && sameButDay(note.statement, o.statement, names));
  if (again.length) return again.length === 1 ? again[0] : null;
  const further = (p: Promised) => (`${p.statement} ${p.suggested_task.title}`.match(FURTHER) ?? []).map((w) => w.toLowerCase());
  /** Whether the one text says everything the other one does. */
  const says = (all: string, part: string) => {
    const [whole, words] = [new Set(things(all)), things(part)];
    return words.some((w) => !IN_TOUCH.test(w)) && words.every((w) => whole.has(w));
  };
  // Two that it can be are none, also when one of them says more than the new one.
  const same = about.filter((o) => {
    if (o.suggested_task.category !== note.suggested_task.category || further(note).some((w) => !further(o).includes(w))) return false;
    return says(note.statement, o.statement) || says(`${o.statement} ${o.suggested_task.title}`, note.statement);
  });
  const adds = (o: OpenPromise) => {
    if (!says(note.statement, o.statement)) return false;
    // Another place or another person is no detail.
    const old = new Set(things(`${o.statement} ${o.suggested_task.title} ${o.suggested_task.description}`));
    const named = new Set((note.statement.match(/(?<=\S\s+)\p{Lu}[\p{L}'\u2019-]+/gu) ?? []).map((w) => w.toLowerCase()));
    if (things(note.statement).some((w) => !old.has(w) && (named.has(w) || SOMEBODY.test(w)))) return false;
    // Neither is somebody or somewhere the old one does not name, also in small letters: "for his tenant", "in downtown".
    const beyond = [...withoutTimes(note.statement).matchAll(FOR_OR_WHERE)].flatMap((m) => things(`${m[1]} ${m[2] ?? ""}`));
    return !beyond.some((w) => !old.has(w));
  };
  const named = same.filter((o) => o.day && (note.follow_up_date ? note.follow_up_date === o.day : dayForm(o.day).test(note.statement)) && sameTimes(note.statement, o.statement, o.day));
  const fits = named.length || note.follow_up_date ? named : same.filter((o) => o.day && keepsDay({ statement: o.statement, day: o.day }, note));
  return fits.length === 1 && adds(fits[0]) ? fits[0] : null;
}

/**
 * Whether a new promise is the one the model called settled, when it did not say that the two belong together: the same
 * work on the same thing, "comps" and "comps", and no place or person the old one does not name.
 */
export function settledAnew(note: Promised, heard: Heard | undefined, old: Promised, names: string[]): boolean {
  if (heard && secondJob(note.statement, heard.said.filter((line) => !heard.others?.includes(line)))) return false;
  if (sameButDay(note.statement, old.statement, names)) return true;
  const known = `${names.join(" ")} ${old.statement} ${old.suggested_task.title} ${old.suggested_task.description}`.toLowerCase();
  const added = (withoutTimes(note.statement).match(/(?<=\S\s+)\p{Lu}[\p{L}'\u2019-]+/gu) ?? []).some((w) => !known.includes(w.toLowerCase().replace(/['\u2019]s$/, "")));
  const person = [...wordsOf(note.statement)].some((w) => SOMEBODY.test(w) && !wordsOf(old.statement).has(w));
  const thing = objectOf(note.statement);
  return !added && !person && !!thing && thing === objectOf(old.statement);
}

/** Directly in front of the date: "by", "on", "by noon,". */
const LEADS = new RegExp(`\\b(?:by|before|on|due|no\\s+later\\s+than)\\s+(?:(?:about\\s+|around\\s+)?${CLOCK},?\\s+(?:on\\s+)?)?$`, "i");

/**
 * The one day a promise names for its work as a month and a day, where the model left it out of its field. said: the day
 * of the conversation, YYYY-MM-DD. Null when there are two days, or when the date may belong to something else.
 */
export function ownDay(statement: string, said: string): string | null {
  const [year, month, day] = said.split("-").map(Number);
  const found = new Set(datesInText(statement, { year, month, day }));
  if (found.size !== 1 || namesMore(statement)) return null;
  const ymd = new Date([...found][0] * 86400000).toISOString().slice(0, 10);
  const before = statement.slice(0, statement.search(dayForm(ymd)));
  const will = before.toLowerCase().lastIndexOf(" will ");
  // "Ruth will send the comps and Dale will answer by": the last one who will do something has to be the first one, too.
  const who = before.slice(0, Math.max(will, 0)).trim().split(/\s+/).at(-1) ?? "";
  if (OTHERS.test(before.slice(will + 1)) || (/\bwill\s/i.test(before.slice(0, will + 1)) && !/^(?:and|then)$/i.test(who) && who !== statement.split(/\s+/)[0])) return null;
  if (dayKind(statement, ymd).day_kind === "for") return ymd;
  // The day the homes were listed on, or the one of the open house, is no day for the work.
  return LEADS.test(before) && (!OF_A_THING.test(before) || /\bwill\s+(?:have|get)\s/i.test(before)) ? ymd : null;
}
