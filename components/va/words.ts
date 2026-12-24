/* What the VA's screens read out of a text: the sentence behind a note,
   the title for a ticket, and which lines of a first draft are still to fill in. Pure functions. */
import { cutTitle } from "@/lib/server/work";
import { saidDays } from "@/lib/client/figures";
import { toLocalInput } from "@/lib/client/format";
import type { Fact, Task } from "@/lib/types";

const COMMON = new Set("the and for are was has had his her him she its you our not but can who how why any all may did per about after also been before being both could does each from have here into just more need needs once only other over said some such than that their them then there these they this those want wants were what when where whether which while will with would your".split(" "));

/** The words that carry a text, each cut to its stem, so "listing" and "listings" are one. Numbers count as they are. */
function stems(text: string): string[] {
  const words = text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").match(/\d+|[\p{L}]{3,}/gu) ?? [];
  return Array.from(new Set(words.filter((w) => !COMMON.has(w)).map((w) => (/\d/.test(w) ? w : w.replace(/s$/, "").slice(0, 5)))));
}

/** A quote up to this long is shown as it is. */
const SHORT = 160;

/** Cuts a text into sentences. "2 p.m. at the house", "Marlowe Ct. The" and "Dr. Lee" are no place to cut. */
function sentences(text: string): string[] {
  const found: string[] = [];
  for (const part of text.split(/\s+/).filter(Boolean)) {
    const last = found[found.length - 1];
    const ended = !!last && /[.!?]["”’')]?$/.test(last) && !/\b(?:Mr|Mrs|Ms|Dr|St|Ave|Blvd|Rd|Ct|Ln|Pl|No|vs|Jr|Sr|[A-Z])\.$/.test(last) && /^["“‘'($A-Z\d]/.test(part);
    if (!last || ended) found.push(part);
    else found[found.length - 1] = `${last} ${part}`;
  }
  return found;
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const MONTH = "(Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\\.?";
/** Said in every request, so having them in common tells nothing. */
const VERBS = new Set("send sends sent sending call calls called calling ask asks asked asking needs needed get gets got getting wanted wanting tell tells told telling".split(" "));

/** What a text says that a quote can prove: its days, times and figures, and its words that are no names and no common verbs. */
function points(text: string): { figures: Set<string>; words: Set<string> } {
  const figures = new Set<string>();
  const take = (pattern: RegExp, name: (m: string[]) => string) => {
    left = left.replace(pattern, (...m) => {
      figures.add(name(m as string[]));
      return " ";
    });
  };
  let left = text;
  take(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4}\\b)?`, "g"), (m) => `${MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1}/${m[2]}`);
  take(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:s|nes|rs?|ur)?(?:day)?\b/g, (m) => m[1].toLowerCase());
  take(/\b(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\b\.?/gi, (m) => `${m[1]}:${m[2] ?? "00"}${m[3].toLowerCase()}`);
  // The number of a house belongs to its street, which is a name.
  left = left.replace(/(?<![$\d,.])\d+(?=\s+\p{Lu})/gu, " ");
  take(/\d[\d,]*(?:\.\d+)?/g, (m) => m[0].replace(/,/g, ""));
  const plain = left.match(/[\p{L}]+/gu)?.filter((w) => !/^\p{Lu}/u.test(w) && !VERBS.has(w)) ?? [];
  return { figures, words: new Set(stems(plain.join(" "))) };
}

/** How much of the note a text holds, leaving out what `without` holds already. A figure or a day counts as much as two words. */
function held(note: ReturnType<typeof points>, text: string, without = ""): number {
  const has = (t: string) => ({ figures: points(t).figures, words: new Set(stems(t)) });
  const [here, gone] = [has(text), has(without)];
  const count = (of: "figures" | "words") => Array.from(note[of]).filter((p) => here[of].has(p) && !gone[of].has(p)).length;
  return 2 * count("figures") + count("words");
}

/** One day, one figure, or two words. */
const ENOUGH = 2;

/** These sentences of a passage, with dots where others are left out. */
const picked = (all: string[], keep: (sentence: string, at: number) => boolean): string => {
  const kept = all.flatMap((s, i) => (keep(s, i) ? [i] : []));
  return kept.map((i, n) => `${i > (n ? kept[n - 1] + 1 : 0) ? "... " : ""}${all[i]}`).join(" ") + (kept[kept.length - 1] < all.length - 1 ? " ..." : "");
};

/**
 * The sentences of a long quote that carry the note: the one that says it, and each other one with a name, an amount or
 * a time of the note. The names of the User and the client in `context` are in every other sentence, so they do not
 * count. Null when no sentence clearly says it: the passage is then shown whole. A sentence says it when it is well
 * ahead of the others and no other one proves what it leaves out.
 */
export function proofOf(quote: string, note: string, context: NoteContext = NOBODY): string | null {
  const all = sentences(quote);
  if (quote.length <= SHORT || all.length < 2) return null;
  const said = points(note);
  const scores = all.map((s) => held(said, s));
  const top = Math.max(...scores);
  const at = scores.indexOf(top);
  if (top < ENOUGH || all.some((s, i) => i !== at && (top - scores[i] < ENOUGH || held(said, s, all[at]) >= ENOUGH))) return null;
  const carries = carrying(note, context);
  const proof = picked(all, (s, i) => i === at || carries(s));
  return proof === picked(all, () => true) ? null : proof;
}

/** A passage longer than this is cut when no sentence of it clearly says the note. */
const LONG = 480;
/** What is left of it: about four lines, and what carries the note. */
const START = 320;

/** What stands under a note of one quote before "Show all" is pressed. */
export function shownOf(quote: string, note: string, context: NoteContext = NOBODY): string {
  const proof = proofOf(quote, note, context);
  if (proof || quote.length <= LONG) return proof ?? quote;
  const carries = carrying(note, context);
  let length = 0;
  return picked(sentences(quote), (s, i) => (length += s.length + 1) <= START || i === 0 || carries(s));
}

/** The quotes to show under a note: the first one, and each other one that proves something the quotes before it do not. A name counts as well, and a line that agrees to the time always stands. */
export function quotesFor<T extends { quote: string }>(evidence: T[], note: string): T[] {
  const said = points(note);
  const names = capitals(note);
  const shown: T[] = [];
  for (const ev of evidence) {
    const before = shown.map((s) => s.quote).join("\n");
    const adds = held(said, ev.quote, before) > 0 || names.some((n) => holdsWord(ev.quote, n) && !holdsWord(before, n)) || noteTimes(note).some((t) => clockTimes(ev.quote).some((q) => sameTime(t, q)));
    if (!shown.length || adds || sentences(ev.quote).some((s) => held(said, s) >= ENOUGH)) shown.push(ev);
  }
  return shown;
}

/* ---------- Which notes are clear ---------- */

/** A word that is only right on the day it was said. */
const RELATIVE = /\b(?:tomorrow|tonight|today|yesterday|this (?:morning|afternoon|evening|weekend)|next (?:week|weekend))\b/i;

/** The first such word in a text, as it is written there. Null when it has none. */
export const relativeDay = (text: string): string | null => text.match(RELATIVE)?.[0] ?? null;

const bareName = (word: string) => word.replace(/['’]s?$/, "").toLowerCase();
/** Whether a text has this word, also as "Biscuit's" or "the Novaks". */
const holdsWord = (text: string, word: string) => (text.match(/[\p{L}][\p{L}'’-]*/gu) ?? []).some((w) => bareName(w) === word || bareName(w) === `${word}s` || `${bareName(w)}s` === word);

/** The words of a text that start with a capital inside a sentence, where only a name does. */
function capitals(text: string): string[] {
  return Array.from(text.matchAll(/(?<=[\p{L}\d,'’)]\s+)\p{Lu}\p{Ll}[\p{L}'’-]*/gu)).map((m) => bareName(m[0]));
}

const NO_PERSON = new RegExp(`^(?:${MONTH}|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|Mrs?\\.?|Ms\\.?|Dr\\.?|I)$`);
const STREET = /^(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Ct|Court|Ln|Lane|Dr|Drive|Pl|Place|Way|Ter|Terrace|Cir|Circle|Pkwy|Hwy)$/;

/** The people and pets a note names, each with all the words of the name. `known` has the words that are names: the first word of a sentence is one only when it is there. */
function peopleIn(note: string, known: Set<string>): string[][] {
  const found: string[][] = [];
  for (const m of note.matchAll(/\p{Lu}[\p{L}-]*(?:\.(?=\s+\p{Lu}))?(?:\s+\p{Lu}[\p{L}-]*)*/gu)) {
    const before = note.slice(0, m.index);
    const run = m[0].split(/\s+/);
    // A street, a house with its number, a town and "the Zuni house" are places. "The Webbs" are people.
    if (run.some((w) => STREET.test(w)) || /\d\s+$/.test(before) || /\b(?:in|near)\s+$/i.test(before) || (/\bthe\s+$/i.test(before) && !/s$/.test(m[0]))) continue;
    const starts = /(?:^|[.!?:;]\s+|["“(])$/.test(before);
    const words = run.filter((w, i) => !NO_PERSON.test(w) && !/^\p{Lu}+$/u.test(w) && (i > 0 || !starts || known.has(bareName(w)))).map(bareName);
    if (words.length) found.push(words);
  }
  return found;
}

/** What a note is checked against: its own people, who need no quote, and every line of the conversation, which tells what is a name. */
export interface NoteContext {
  /** The User's and the client's names. */
  own: string[];
  /** The transcript, and the names of its speakers. */
  lines: { speaker: string; text: string }[];
}

const NOBODY: NoteContext = { own: [], lines: [] };

/** The words that are names in this conversation. */
const namesOf = (context: NoteContext) => new Set([...context.lines.flatMap((l) => capitals(l.text)), ...context.lines.flatMap((l) => l.speaker.split(/\s+/).map(bareName))]);

/** Tells of a sentence whether it has a name, an amount or a time of the note. */
function carrying(note: string, context: NoteContext): (sentence: string) => boolean {
  const own = new Set(context.own.flatMap((name) => name.split(/\s+/).map(bareName)));
  const names = peopleIn(note, namesOf(context)).flat().filter((w) => !own.has(w));
  const amounts = Array.from(note.matchAll(MONEY)).map(worth);
  const times = noteTimes(note);
  return (s) => names.some((n) => holdsWord(s, n)) || Array.from(s.matchAll(NUMBER)).some((m) => amounts.includes(worth(m))) || clockTimes(s).some((q) => times.some((t) => sameTime(t, q)));
}

const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|thousand|million)?\b/gi;
const NUMBER = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)\s?(k|m|thousand|million)?\b/gi;
const worth = (m: RegExpMatchArray) => Math.round(Number(m[1].replace(/,/g, "")) * (/^k|^t/i.test(m[2] ?? "") ? 1000 : /^m/i.test(m[2] ?? "") ? 1000000 : 1));

type Clock = { hour: number; minute: number; half: string | null };
const HOURS = "one two three four five six seven eight nine ten eleven twelve".split(" ");
const sameTime = (a: Clock, b: Clock) => a.hour === b.hour && a.minute === b.minute && (!a.half || !b.half || a.half === b.half);
const NOON = (text: string): Clock[] => [...(/\bnoon\b/i.test(text) ? [{ hour: 12, minute: 0, half: "p" }] : []), ...(/\bmidnight\b/i.test(text) ? [{ hour: 12, minute: 0, half: "a" }] : [])];
/** The clock times a note gives. */
function noteTimes(note: string): Clock[] {
  return [...NOON(note), ...Array.from(note.matchAll(/(?<![\d$.,/:])(\d{1,2})(?::(\d{2})(?:\s?([ap])\.?m\b)?|\s?([ap])\.?m\b)/gi)).map((m) => ({ hour: Number(m[1]), minute: Number(m[2] ?? 0), half: (m[3] ?? m[4])?.toLowerCase() ?? null }))];
}
/** The times people say: "10 AM", "10ish?", "10 it is", "after four". A number of anything else is no time. */
function clockTimes(quote: string): Clock[] {
  const text = quote.replace(new RegExp(`\\b(?:${HOURS.join("|")})\\b`, "gi"), (w) => String(HOURS.indexOf(w.toLowerCase()) + 1));
  const said = NOON(text);
  for (const m of text.matchAll(/(?<![\d$.,/:])(\d{1,2})(?::(\d{2}))?(?:\s?([ap])\.?\s?m\b\.?|\s?(ish\b|o['’]?clock\b))?(?![\d/%:]|[.,]\d)/gi)) {
    const [before, after] = [text.slice(0, m.index), text.slice(m.index + m[0].length)];
    const plainly = m[2] || m[3] || m[4];
    const meant = /\b(?:at|by|around|after|before|until|till|from|between)\s+$/i.test(before) && !/^\s*(?:k\b|percent|minutes?|min\b|hours?|days?|weeks?|months?|years?|homes?|houses?|people)/i.test(after);
    const agreed = /^\s*(?:it is\b|works\b|is (?:fine|good|perfect)\b|[?!.]|$)/i.test(after) && !new RegExp(`${MONTH}\\s+$`).test(before);
    if (plainly || meant || agreed) said.push({ hour: Number(m[1]), minute: Number(m[2] ?? 0), half: m[3]?.toLowerCase() ?? null });
  }
  return said;
}

/** A day that two people can take for two dates. */
const WHICH_DAY = /\bnext\s+(?:weekend|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\b/i;
const FULL_DATE = new RegExp(`\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}/\\d{1,2}\\b`);

/**
 * Whether the quotes under a note carry it, as they are shown: every amount of money, every clock time and every person
 * or pet in it is found there, no word in it goes out of date, and no date in it was worked out from "next weekend". The speaker stands beside each quote, so that name is found as well.
 */
export function isCarried(note: Pick<Fact, "statement"> & { evidence: { speaker: string; quote: string }[] }, context: NoteContext): boolean {
  if (relativeDay(note.statement)) return false;
  if (FULL_DATE.test(note.statement) && note.evidence.some((q) => WHICH_DAY.test(q.quote))) return false;
  const quotes = quotesFor(note.evidence, note.statement).map((q) => ({ ...q, quote: shownOf(q.quote, note.statement, context) }));
  const text = quotes.map((q) => q.quote).join("\n");
  const numbers = Array.from(text.matchAll(NUMBER)).map(worth);
  if (Array.from(note.statement.matchAll(MONEY)).some((m) => !numbers.includes(worth(m)))) return false;
  const times = quotes.flatMap((q) => clockTimes(q.quote));
  if (noteTimes(note.statement).some((t) => !times.some((q) => sameTime(t, q)))) return false;
  const found = `${text}\n${quotes.map((q) => q.speaker).join("\n")}\n${context.own.join("\n")}`;
  return peopleIn(note.statement, namesOf(context)).every((words) => words.some((w) => holdsWord(found, w)));
}

/** A first title for a ticket from a note: "Morgan will send Ruth a pricing summary by Friday." becomes "Send Ruth a pricing summary". */
export function titleFrom(statement: string, first: string): string {
  const name = first.replace(/[^\p{L}\p{N}]/gu, ".");
  const rest = statement
    .trim()
    .replace(new RegExp(`^${name}(?:'s assistant)?\\s+(?:will(?:\\s+also)?|needs?(?:\\s+to)?|wants?(?:\\s+to)?|asked\\s+for|has\\s+to|promised\\s+to|is\\s+going\\s+to)\\s+`, "iu"), "")
    .replace(/[.\s]+$/, "")
    .replace(/,?\s+(?:by|before|on)\s+(?:(?:today|tonight|tomorrow|this|next|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)\b|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d)[^]*$/, "")
    .trim();
  return cutTitle(rest.charAt(0).toUpperCase() + rest.slice(1));
}

/* ---------- What a first draft still needs ---------- */

/** Where the bracketed notes the draft leaves for the VA are, such as [ADD: price], as start and end positions. */
export function openNotes(text: string): [number, number][] {
  return Array.from(text.matchAll(/\[(ADD|NEEDS?)[:\]]/gi)).map((m) => {
    const close = text.indexOf("]", m.index);
    return [m.index, close >= 0 && close - m.index < 300 ? close + 1 : m.index + m[0].length];
  });
}

/** The same notes, as they are written. */
export const notesIn = (text: string): string[] => openNotes(text).map(([from, to]) => text.slice(from, to));

const share = (a: string, b: string) => {
  const words = new Set(stems(b));
  return stems(a).some((w) => words.has(w));
};
const bare = (note: string) => note.replace(/^\[(?:ADD|NEEDS?):?/i, "").replace(/\]$/, "");

/** The bracketed notes a draft was written with. `all` is false when some may have been filled in before they were seen. */
export interface FirstNotes {
  notes: string[];
  all: boolean;
}

/**
 * The lines under "Check before you deliver" that still stand for this text. A line goes once every bracketed note it
 * speaks of is gone from the text. A line that had no note of its own goes with the last one, unless it asks to confirm something.
 */
export function openGaps(gaps: string[], text: string, first: FirstNotes): string[] {
  const now = notesIn(text);
  return gaps.filter((gap) => {
    const own = first.notes.filter((n) => share(gap, bare(n)));
    if (own.length) return own.some((n) => now.includes(n));
    if (first.all && !first.notes.length) return true;
    return now.length > 0 || /\b(?:confirm|verify|unverified)/i.test(gap);
  });
}

/* ---------- The name of the finished work ---------- */

/** What a request tells the assistant to do, and for whom. The work itself is what follows. */
const MAKE = /^(?:draft|write|prepare|create|make|build|compile|find|get|pull|gather|collect|look up|research|request|order|book|schedule|check|confirm|compare|estimate|calculate|update|revise|rewrite|review|summarize|list|shortlist|send|share)\s+/i;
const FOR_WHOM = /^(?:(?:me|(?:\p{Lu}\p{Ll}+\s+){0,1}\p{Lu}\p{Ll}+)\s+(?=(?:a|an|the|some|\p{Ll}+)\s)|the\s+\p{Lu}\p{Ll}+\s+(?=(?:a|an|the|some|two|three|four|five|six|\d+)\s))/u;

/** The title of a task as the end of a question: "Request two years of HOA minutes." gives "request two years of HOA minutes". Null when it does not start with something to do. */
export function toDo(ticket: string): string | null {
  const title = ticket.trim().replace(/[.\s]+$/, "");
  return MAKE.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : null;
}

/** A name for the file from the title of its ticket: "Draft the prep checklist text for Bettina" gives "Prep checklist text for Bettina". */
export function workName(ticket: string): string {
  const title = ticket.trim();
  const verb = title.match(MAKE)?.[0] ?? "";
  let rest = title.slice(verb.length);
  if (/^(?:send|get|find|make|write)\b/i.test(verb)) rest = rest.replace(FOR_WHOM, "");
  // "Check whether the garage needs a permit" and "Compare the offer with a listing" lose their sense without the verb.
  if (!verb || /^(?:with|if|whether|that|to|for|of|on|in|at|about|and|or|up|out|him|her|them|me|us|who|what|which|when|where|how|why)\b/i.test(rest)) return title;
  if ((/^compare/i.test(verb) && /\b(?:with|to|against)\b/i.test(rest)) || (/^(?:check|confirm)/i.test(verb) && /\b(?:is|are|was|has|have)\b/i.test(rest))) return title;
  rest = rest.replace(/^(?:a|an|the|some)\s+(?=\S)/i, "");
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : title;
}

/* ---------- Small rules of the screens ---------- */

/** The ticked rows under "Did this answer any earlier questions?". A note this conversation replaces is no row there, so it is not counted. */
export const tickedRows = (settles: string[], rows: { id: string }[]): string[] => settles.filter((id) => rows.some((r) => r.id === id));

/** The ticks on the screen after a decision: what the server changed on the ones it was sent with (`before`) is changed here, and a tick made meanwhile stays. */
export const settlesAfter = (now: string[], before: string[], answer: string[]): string[] => [...now.filter((id) => answer.includes(id) || !before.includes(id)), ...answer.filter((id) => !before.includes(id) && !now.includes(id))];

/** Who has the notes after Submit. Only a verified note is one the User has. */
export function submittedLine(first: string, client: string, verified: number, toConfirm: number): string {
  if (verified) return `${first} has the notes for ${client}.`;
  return toConfirm ? `${first} has ${toConfirm} ${toConfirm === 1 ? "note" : "notes"} to confirm.` : `Submitted. No notes for ${first}.`;
}

/** The summary may still say what the User has corrected: the words of a note changed, not only its day, and nobody rewrote the summary since. */
export const summaryIsOlder = (notes: Pick<Fact, "statement" | "verdict" | "corrected_from" | "summary_newer">[]): boolean =>
  notes.some((f) => !!f.corrected_from && f.corrected_from !== f.statement && !f.summary_newer && f.verdict !== "declined");

/** "today" or "Fri, Dec 25". The year shows when the day is more than 180 days away, as on Today. */
export function dayLine(ymd: string, today: string): string {
  if (ymd === today) return "today";
  const far = Math.abs(Date.parse(ymd) - Date.parse(today)) > 180 * 86400000;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) }).format(Date.parse(ymd));
}

/** The day the User gave, on an open ticket whose ETA comes after it. That day comes first then, so the ticket is listed by it, as on Today. */
export const missedDay = (task: Pick<Task, "eta" | "promised" | "status">, tz: string, eta = task.eta): string | null =>
  eta && task.promised && ["received", "in_progress", "waiting"].includes(task.status) && toLocalInput(eta, tz).slice(0, 10) > task.promised ? task.promised : null;

/**
 * The day a ticket is wanted by, in the words of Today: "Promised for today", "Needed before Sun, Dec 27". What the User
 * asked for is no promise to the client, and the day of a showing is no deadline: "For Thu, Jan 7 at 10 AM".
 */
export function wantedText(task: Pick<Task, "is_request" | "day_kind" | "day_time">, day: string, past = false): string {
  if (task.day_kind === "for") return `${past ? "Was for" : "For"} ${day}${task.day_time ? ` at ${task.day_time}` : ""}`;
  if (task.day_kind === "before") return `${task.is_request ? "Needed" : "Promised"} before ${day}`;
  return `${task.is_request ? "Needed by" : "Promised for"} ${day}${task.day_time ? ` at ${task.day_time}` : ""}`;
}

const DATES = new RegExp(`(?:\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?\\s+)?(?:${FULL_DATE.source})(?:,?\\s+20\\d{2}\\b)?`, "gi");

/** The days a note names by their date, each once, to choose from when it has none. `said` is the day of the conversation. */
export function daysNamed(statement: string, said: string): string[] {
  return Array.from(new Set((statement.match(DATES) ?? []).flatMap((d) => saidDays(d, said)?.map((x) => x.day) ?? [])));
}

/** The name of the browser tab, with the messages that wait in front of it. */
export const tabTitle = (waiting: number): string => (waiting ? `(${waiting}) Notique` : "Notique");

/** Where the console goes when another User is chosen. What is open belongs to one User, so it gives way to the list it came from. */
export function afterSwitch<V extends string>(view: V, ticketOpen: boolean): V | "queue" | "tasks" | "projects" {
  if (view === "event") return "queue";
  if (view === "project" || view === "preview") return view === "project" && ticketOpen ? "tasks" : "projects";
  return view;
}

const PLACE = { tasks: "tickets", queue: "queue", sources: "email and uploads" };

/** The link at the end of a long group on Today. It leaves the page, so it says where it goes. */
export const openListLabel = (view: keyof typeof PLACE, name: string): string => `Open ${name}'s ${PLACE[view]}`;
