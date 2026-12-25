/**
 * What the model leaves out when a promise is made anew: which older promise it is, and the day its sentence names.
 * Both only where the words leave no doubt.
 */
import type { SuggestedTask } from "@/lib/types";
import { dayKind } from "./daykind";
import { CLOCK, IN_TOUCH, keepsDay, OF_A_THING, sameButDay, sameTimes, wordsOf, type Heard } from "./keptday";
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
const NO_THING = /^(?:will|also|then|only|just|and|or|to|of|for|with|in|near|that|which|who|all|each|every|her|his|their|its|them|him|it|send|email|text|share|get|give|forward|deliver|pull|find|build|make|prepare|draft|write|create|research|look|up|like|fit|fits|match|matching|new|more|one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/;

/** A further piece of work beside the one that is open: "also", "another list", "three more homes", "the second house". */
const FURTHER = /\b(?:also|another|others?|second|third|additional|extra|separate|too|as\s+well|again|else|more(?!\s+than))\b/gi;

/**
 * The open promise that a new one is, when the model did not say so. It says the same but for the day. Or it has no day,
 * is the same work, and either writes out the day and hour of the old one or only adds a detail, so that keepsDay says
 * nothing moved. names: the names of the User and the client. Null when none fits, or more than one.
 */
export function madeAnew(note: Promised & Heard & { follow_up_date?: string | null }, open: OpenPromise[], names: string[]): OpenPromise | null {
  const people = wordsOf(names.join(" "));
  const things = (text: string) => [...wordsOf(text)].filter((w) => !NO_THING.test(w) && !people.has(w.replace(/['\u2019]s$/, "")));
  // The one says everything the other one does: "four homes that fit", "only homes with a garage".
  const says = (a: Promised, b: Promised) => {
    const [part, whole] = [things(a.statement), new Set(things(`${b.statement} ${b.suggested_task.title}`))];
    return part.some((w) => !IN_TOUCH.test(w)) && part.every((w) => whole.has(w));
  };
  const homes = (p: Promised) => addresses(`${p.statement} ${p.suggested_task.title}. ${p.suggested_task.description}`);
  const about = open.filter((o) => {
    const [here, there] = [homes(note), homes(o)];
    return !here.length || !there.length || here.some((x) => there.some((y) => samePlace(x, y)));
  });
  // The very same sentence without a day names no other day, so it says nothing about which promise it is.
  const again = about.filter((o) => (note.follow_up_date || note.statement !== o.statement) && sameButDay(note.statement, o.statement));
  if (note.follow_up_date || again.length === 1) return again.length === 1 ? again[0] : null;
  const further = (p: Promised) => (`${p.statement} ${p.suggested_task.title}`.match(FURTHER) ?? []).map((w) => w.toLowerCase());
  const same = about.filter((o) => {
    if (o.suggested_task.category !== note.suggested_task.category || further(note).some((w) => !further(o).includes(w))) return false;
    // One that says less than "the comps and the disclosures" leaves work out.
    return says(o, note) || (says(note, o) && !/\b(?:and|plus|as\s+well\s+as)\b/i.test(o.statement));
  });
  const named = same.filter((o) => o.day && dayForm(o.day).test(note.statement) && sameTimes(note.statement, o.statement, o.day));
  const fits = named.length ? named : same.filter((o) => o.day && keepsDay({ statement: o.statement, day: o.day }, note));
  return fits.length === 1 ? fits[0] : null;
}

/** Between "will" and the date: a clause of its own, whose day may be somebody else's. "Four that fit" is none. */
const OTHERS = /\b(?:so|because|since|as|if|whether|when|while|once|after|until|can|could|must|is|are|was|were|who|which|not|wants?|needs?|closes|expires|instead\s+of|from)\b|\bthat\b(?!\s+(?:fit|match|suit)\b)|n['\u2019]t\b/i;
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
