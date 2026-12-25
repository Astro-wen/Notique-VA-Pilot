/**
 * What the model leaves out when a promise is made anew: which older promise it is, and the day its sentence names.
 * Both only where the words leave no doubt.
 */
import type { SuggestedTask } from "@/lib/types";
import { dayKind } from "./daykind";
import { CLOCK, keepsDay, sameTimes, wordsOf, type Heard } from "./keptday";
import { addresses, dayForm, samePlace, sameWork } from "./work";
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

/**
 * The open promise that a new one without a day is, when the model did not say so: the same work, where the new sentence
 * writes out the day and hour of the old one, or only adds a detail so that keepsDay says nothing moved.
 * names: the names of the User and the client. Null when none fits, or more than one.
 */
export function madeAnew(note: Promised & Heard, open: OpenPromise[], names: string[]): OpenPromise | null {
  const people = wordsOf(names.join(" "));
  const things = (text: string) => [...wordsOf(text)].filter((w) => !NO_THING.test(w) && !people.has(w.replace(/['\u2019]s$/, "")));
  // The one says everything the other one does: "four homes that fit", "only homes with a garage".
  const says = (a: Promised, b: Promised) => {
    const [part, whole] = [things(a.statement), new Set(things(`${b.statement} ${b.suggested_task.title}`))];
    return part.length > 0 && part.every((w) => whole.has(w));
  };
  const homes = (p: Promised) => addresses(`${p.statement} ${p.suggested_task.title}. ${p.suggested_task.description}`);
  const same = open.filter((o) => {
    const [here, there] = [homes(note), homes(o)];
    if (here.length && there.length && !here.some((x) => there.some((y) => samePlace(x, y)))) return false;
    return sameWork(note.suggested_task, o.suggested_task) || (o.suggested_task.category === note.suggested_task.category && (says(o, note) || says(note, o)));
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
  if (OTHERS.test(before.slice(before.toLowerCase().lastIndexOf(" will ") + 1))) return null;
  return LEADS.test(before) || dayKind(statement, ymd).day_kind === "for" ? ymd : null;
}
