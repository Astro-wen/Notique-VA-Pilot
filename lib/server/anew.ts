/**
 * What the model leaves out when a promise is made anew: which older promise it is, and the day its sentence names.
 * Both only where the words leave no doubt.
 */
import type { SuggestedTask } from "@/lib/types";
import { dayKind } from "./daykind";
import { CLOCK, IN_TOUCH, keepsDay, MORE, objectOf, OF_A_THING, OTHERS, sameButDay, sameTimes, secondJob, thingOf, withoutTimes, wordsOf, type Heard } from "./keptday";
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
const FURTHER = new RegExp(`\\b(?:also|another|others?|second|third|additional|extra|separate|too|as\\s+well|again|else)\\b|${MORE.source}`, "gi");

/**
 * Who the work is for, or where: "for his tenant", "in downtown", "at the lake". The word behind it, and the one after.
 * Not a price, a time, how it is done or the home of the client: "for no more than $450,000", "in the morning", "in
 * writing", "near his home".
 */
const FOR_OR_WHERE = /\b(?:for|in|at|near|around)\s+(?!(?:no|not|less|more|under|over|about|up|least|most|only|or)\b)(?!(?:(?:his|her|their|the|a|an|this|that|each|every|any|good|great|very)\s+)*(?:last|past|next|coming|morning|afternoon|evening|meantime|time|day|week|month|year|price|budget|range|low|mid|high|upper|sale|review|free|person|writing|detail|full|total|general|case|condition|shape|each|(?<=\b(?:his|her|their)\s+)(?:home|house|place))\b)(?:(?:his|her|their|my|our|a|an|the|some)\s+)?([\p{L}'\u2019-]+)(?:\s+([\p{L}'\u2019-]+))?/giu;
/** "In the morning", not "in the morning sun". */
const PART_OF_DAY = /\s+in\s+the\s+(?:morning|afternoon|evening)(?=\s*(?:[.,;]|$))/i;
/** Behind one of these, the next word says who or where: "for Dale's tenant", "for two friends". */
const OPENS = /(?:['\u2019]s?|^(?:all|each|every|new|more|some|one|two|three|four|five|six|seven|eight|nine|ten))$/i;

/** Somebody the work was not for so far: "homes for his mother". */
const SOMEBODY = /^(?:mother|father|mom|dad|parents?|sister|brother|son|daughter|kids?|children|cousin|aunt|uncle|friends?|neighbou?rs?|colleague|boss|partner|wife|husband|family|in-laws?)(?:['\u2019]s?)?$/;

/**
 * Whether a text about work names somebody or somewhere that the older promise does not: "homes for his mother", "sales in
 * Riverside", "homes for his tenant". Then it is a second job, whoever ties the two together. Who gets it beside the
 * client is none: "will send Dale and Connie". names: the names of the User and the client.
 */
function namesElse(text: string, old: Promised, names: string[]): boolean {
  const bare = (w: string) => w.toLowerCase().replace(/['\u2019]s?$/, "");
  const people = new Set([...wordsOf(names.join(" "))].map(bare));
  const known = new Set([...wordsOf(`${old.statement} ${old.suggested_task.title} ${old.suggested_task.description}`)].map(bare));
  const isNew = (w: string) => !NO_THING.test(bare(w)) && !people.has(bare(w)) && !known.has(bare(w)) && wordsOf(w).size > 0;
  const work = withoutTimes(text, " ; ").replace(/(?<=\bwill\s+(?:(?:also|then|only|now)\s+)*\p{Ll}+\s+)(\p{Lu}[\p{L}'\u2019-]*)\s+and\s+(\p{Lu}[\p{L}'\u2019-]*|(?:his|her|their)\s+\p{Ll}+)/gu, (both, one: string, other: string) => (people.has(bare(one)) || people.has(bare(other)) ? " " : both));
  // "An ADU" and "the HOA" are neither.
  const named = (work.match(/(?<=\S\s+)\p{Lu}[\p{L}'\u2019-]+/gu) ?? []).filter((w) => !/^\p{Lu}+s?$/u.test(w));
  const some = [...wordsOf(work)].filter((w) => SOMEBODY.test(w));
  const where = [...work.matchAll(FOR_OR_WHERE)].flatMap(([, one, next]) => (next && OPENS.test(one) ? [one, next] : [one]));
  return [...named, ...some, ...where].some(isNew);
}

/** The older one gives way in her own words, or hers narrow it: "Riverside instead", "forget the condos", "only homes near a school". */
const GIVES_WAY = /(?:\b|(?=['\u2019]))(?:instead|rather\s+than|no\s+longer|any\s?more|never\s?mind|forget|cancel\w*|(?:will|['\u2019]ll)\s+only|only\s+(?:the\s+)?(?:homes|houses|condos|places|listings|sales|ones))\b/i;

/**
 * Whether a new promise is another job than the older one that the model tied it to or called settled. Not when the words
 * say that it takes its place. Why it is done and what a letter says are no part of the work: "since Tom has to work".
 */
export function anotherJob(note: Promised & Partial<Heard>, old: Promised, names: string[]): boolean {
  if (sameButDay(note.statement, old.statement, names) || [note.statement, ...(note.said ?? []), ...(note.before ?? [])].some((s) => GIVES_WAY.test(s))) return false;
  return namesElse(note.statement.split(/\b(?:since|because|saying|telling|asking|(?:says?|tells?|asks?)\s+that)\b/i)[0], old, names);
}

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
  const words = note.statement.replace(PART_OF_DAY, "");
  const again = about.filter((o) => (note.follow_up_date || note.statement !== o.statement) && sameButDay(words, o.statement, names));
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
    // Another place or another person is no detail, and neither is another kind of the same thing: "condo sales", "rental homes".
    const old = new Set(things(`${o.statement} ${o.suggested_task.title} ${o.suggested_task.description}`));
    return !namesElse(note.statement, o, names) && things(thingOf(note.statement)).every((w) => old.has(w));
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
  const thing = objectOf(note.statement);
  return !namesElse(note.statement, old, names) && !!thing && thing === objectOf(old.statement);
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
