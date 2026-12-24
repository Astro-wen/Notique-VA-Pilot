/* A price or a day that changed after a request was written. The request keeps its words, so a screen marks the older
   one in them and says the new one behind it. Nothing stored changes. */
import type { ChangedSince } from "@/lib/types";
import { saidDays } from "./figures";

/** $615,000   $1.2 million   $615K */
const AMOUNT = /\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?(?:million|thousand)\b|\s?[kKmM]\b)?/g;

/** The same number for "$615,000" and "$615K". */
function worth(amount: string): number {
  const times = /m(?:illion)?$/i.test(amount) ? 1e6 : /(?:k|thousand)$/i.test(amount) ? 1e3 : 1;
  return Math.round(parseFloat(amount.replace(/[$,\s]/g, "")) * times * 100);
}

/** The amounts a text names, each once, by what they are worth. */
const amounts = (text: string) => new Map([...text.matchAll(AMOUNT)].map((m) => [worth(m[0]), m[0]]));

/** Where the clause around a place in a text starts and ends. "The payoff is $392,000 and the list price is $615,000" has two. */
const CLAUSE = /[;:()\n]|,(?!\d{3})|[.!?](?!\d)|\b(?:and|but|while|with|plus|less|minus|after|before|from)\b/gi;
function clauseAt(text: string, start: number, end: number): string {
  const cuts = [...text.matchAll(CLAUSE)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  return text.slice(Math.max(0, ...cuts.filter((c) => c.to <= start).map((c) => c.to)), Math.min(text.length, ...cuts.filter((c) => c.from >= end).map((c) => c.from)));
}

/** Kinds of figures that stand beside each other in one request: how a clause says its kind, and how a change does. */
const KINDS: [clause: RegExp, change: RegExp][] = [
  [/\b(?:sold|closed)\b/i, /\b(?:sold|closed)\b/i],
  [/\bcredits?\b/i, /\bcredits?\b/i],
  [/\bpay(?:ing)?[- ]?offs?\b|\bow(?:ed?|es|ing)\b/i, /\bpay(?:ing)?[- ]?offs?\b|\bow(?:ed?|es|ing)\b|\bloans?\b|\bmortgages?\b|\bbalance\b/i],
  [/\bbudget\b/i, /\bbudget\b|\bceiling\b|\bup to\b|\bat most\b|\b(?:pay|spend|afford)\b/i],
  [/\bearnest\b|\bdeposit\b/i, /\bearnest\b|\bdeposit\b/i],
  [/\boffer(?:s|ed)?\b/i, /\boffer(?:s|ed)?\b/i],
  [/\bdown[- ]payment\b|\bdown\b(?!\s+to\b)/i, /\bdown[- ]payment\b|\bdown\b(?!\s+to\b)/i],
  [/\brate\b/i, /\brate\b/i],
  [/\bdues\b|\bhoa\b/i, /\bdues\b|\bhoa\b/i],
  [/\bapprais\w+\b|\bassessed\b/i, /\bapprais\w+\b|\bassessed\b/i],
  [/\bloans?\b|\bpre-?approv\w+\b/i, /\bloans?\b|\bpre-?approv\w+\b|\bmortgages?\b/i],
  [/\bbought\b|\bpaid\b/i, /\bbought\b|\bpaid\b/i],
  [/\bproceeds\b/i, /\bproceeds\b/i],
  [/\bclosing costs?\b|\bfees?\b|\bcommissions?\b/i, /\bclosing costs?\b|\bfees?\b|\bcommissions?\b/i],
];
/** The clause tells what was: "Before it was $615,000." */
const PAST = /\b(?:was|were|used to|previous(?:ly)?|original(?:ly)?|former(?:ly)?)\b/i;

/** The older amounts that certainly have a new one: the two sentences of a change differ in that one amount, and no other change names it. */
function replaced(changes: ChangedSince[]): Map<number, { now: string; said: string }> {
  const found = new Map<number, { now: string; said: string }>();
  for (const change of changes) {
    if (!change.before) continue;
    const before = amounts(change.before);
    const now = amounts(change.statement);
    const gone = [...before.keys()].filter((a) => !now.has(a));
    const come = [...now].filter(([a]) => !before.has(a));
    if (gone.length !== 1 || come.length !== 1) continue;
    if (changes.some((c) => c !== change && amounts(`${c.before ?? ""} ${c.statement}`).has(gone[0]))) continue;
    found.set(gone[0], { now: come[0][1], said: `${change.before} ${change.statement}` });
  }
  return found;
}

interface Mark {
  start: number;
  end: number;
  now: string;
}

/** Each older amount that stands once in the text, in a clause that speaks of no other kind of figure than the change does. */
function amountMarks(text: string, changes: ChangedSince[]): Mark[] {
  const news = replaced(changes);
  if (!news.size) return [];
  const all = [...text.matchAll(AMOUNT)].map((m) => ({ start: m.index, end: m.index + m[0].length, is: worth(m[0]) }));
  return all.flatMap(({ start, end, is }) => {
    const change = news.get(is);
    if (!change || all.filter((a) => a.is === is).length > 1) return [];
    // "From $615,000 to $599,000" is right as it stands.
    if (amounts(sentenceAt(text, start)).has(worth(change.now))) return [];
    const clause = clauseAt(text, start, end);
    if (PAST.test(clause) || KINDS.some(([here, there]) => here.test(clause) && !there.test(change.said))) return [];
    return [{ start, end, now: change.now }];
  });
}

const sentenceAt = (text: string, at: number) => {
  let from = 0;
  for (const s of text.split(/(?<=[.!?]\s|\n)/)) {
    if (at < from + s.length) return s;
    from += s.length;
  }
  return "";
};

/** What a note said before the User corrected it, and what it says now. */
export interface Correction {
  before: string | null | undefined;
  statement: string;
  /** The day the request has now, YYYY-MM-DD. It tells which date is the new one when the newer sentence names several that are new. */
  day?: string | null;
}

/** At the head of a request: "You changed the day from Saturday, January 2 to Sunday, January 3." The second one is the day it has now. */
const BY_HAND = /^[^\s:]{1,60} changed the day from ([^\n]+?) to ([^\n]+?)\.(?=\n|$)/;

const EVENT = "(?:showings?|open\\s+houses?|inspections?|appointments?|closings?|tours?|meetings?|shoots?|walk-?throughs?|appraisals?|signings?)";
const NOT_OF = "(?:(?!(?:for|of|to|before|after|at|about|with)\\b)[\\w'\u2019-]+\\s+){0,2}";
/** An event that is the thing asked for: "a showing of", "two showings", "move the inspection to", "the showing request". */
const ASKED = new RegExp(
  `\\b(?:(?:a|an|another|one|two|three|four|\\d+)\\s+${NOT_OF}${EVENT}|(?:book|schedule|re-?schedule|move|push|change|set\\s+up|arrange|confirm|request|cancel)\\s+(?:(?:the|her|his|their|this|that)\\s+)?${NOT_OF}${EVENT}|${EVENT}\\s+requests?)(?=\\s+(?:of|for|on|at|to|with|from)\\b|[,.]|\\s*$)`,
  "gi",
);
/** Where the sentence in front of a date begins. The point behind "St." ends none. */
function sentenceStart(prior: string): number {
  let from = 0;
  for (const m of prior.matchAll(/(\S*)[.!?]\s+(?=["\u201c]?[A-Z])|\n/g)) if (m[0] === "\n" || !/^(?:st|ave?|rd|dr|ct|ln|pl|blvd|mr|mrs|ms|no|apt|jr|sr|[a-z]|[ap]\.m)$/i.test(m[1] ?? "")) from = m.index + m[0].length;
  return from;
}

/** Whether the words in front of a date name an event the work is for, not one that is being asked for: "brochure for the open house on". */
const forAnEvent = (before: string) => new RegExp(`\\b${EVENT}\\b`, "i").test(before.replace(ASKED, " "));

/** The day of a request, for its instruction: what kind it is, the first day it had and the day it has now. */
export interface Hand {
  day_kind?: string | null;
  day_first?: string | null;
  promised?: string | null;
}

/**
 * Each day, with its time, that the User moved: the two sentences of a correction name one date each, and the older
 * one stands once in the text. A sentence that already says the new day is left as it is.
 */
function dayMarks(text: string, corrections: Correction[], today: string, hand: Hand | null | undefined): Mark[] {
  const moves = new Map<string, { day: string; time: string; to: string; now: string; whole?: boolean } | null>();
  for (const c of corrections) {
    // The request has no day now: no date goes behind a struck one.
    if (c.day === null) continue;
    const [wasAll, isAll] = [saidDays(c.before ?? "", today) ?? [], saidDays(c.statement, today) ?? []];
    // The date that came is the day the request has now, when that is known. Another date in the newer sentence is no day of this work.
    const is = c.day ? isAll.filter((d) => d.day === c.day) : isAll;
    // Several dates in a sentence tell which one moved only with the day the request has now, and only when that day is new.
    if ((wasAll.length > 1 || isAll.length > 1) && (!c.day || wasAll.some((d) => d.day === c.day))) continue;
    // With several dates, one the newer sentence still names has not gone, whatever it stands for now.
    const was = wasAll.length > 1 || isAll.length > 1 ? wasAll.filter((d) => !isAll.some((x) => x.day === d.day)) : wasAll;
    if (was.length !== 1 || is.length !== 1 || (was[0].day === is[0].day && (!was[0].time || was[0].time === is[0].time))) continue;
    const move = { day: was[0].day, time: was[0].time, to: `${is[0].day} ${is[0].time}`, now: c.statement.slice(is[0].start, is[0].end) };
    const other = moves.get(move.day);
    // Two corrections that leave the same day for two others tell nothing for certain.
    moves.set(move.day, other === null || (other && other.to !== move.to) ? null : move);
  }
  // A day moved by hand, once or more: the instruction still names the first day. It strikes the day of the thing being arranged, or a day directly
  // behind "by". The date of an open house the work is for stays. Her own sentence, when it moved that day, said more.
  const line = hand?.day_first && hand.promised && hand.day_first !== hand.promised && (hand.day_kind === "for" || hand.day_kind === "by") ? BY_HAND.exec(text) : null;
  // The instruction was written with the first day, or, when a later conversation gave the request new words, with the day before this move.
  for (const day of line ? new Set([hand?.day_first, saidDays(line[1], today)?.[0]?.day]) : [])
    if (day && day !== hand?.promised && !moves.has(day)) moves.set(day, { day, time: "", to: `${hand?.promised} `, now: line![2], whole: true });
  const days = moves.size ? saidDays(text, today) ?? [] : [];
  return [...moves.values()].flatMap((move) => {
    if (!move) return [];
    // "From December 29 to December 30" is right as it stands.
    const here = days.filter((d) => d.day === move.day && !days.some((x) => (x.day === move.day ? `${x.day} ${x.time}` === move.to : move.to.startsWith(x.day)) && sentenceAt(text, x.start) === sentenceAt(text, d.start)));
    const [d] = here;
    // Another time on that day may be another thing.
    if (here.length !== 1 || (!move.whole && d.time && d.time !== move.time) || (!d.time && move.to.startsWith(move.day))) return [];
    const before = text.slice(sentenceStart(text.slice(0, d.start)), d.start);
    // The deadline of the work itself. Somebody else's ("the lender needs the form by") is not.
    const deadline = /\b(?:by|due|until|no later than)\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i.test(before) && !/\b(?:needs?|wants?|must|has\s+to|have\s+to|asked|expects?)\b/i.test(before);
    // The date of an open house or an appointment the work is for stays, whatever moved.
    if (!deadline && forAnEvent(before)) return [];
    if (move.whole && (hand?.day_kind === "by" ? !deadline : new Set(days.filter((x) => x.start > text.indexOf("\n")).map((x) => x.day)).size !== 1)) return [];
    return [{ start: d.start, end: d.end, now: move.now }];
  });
}

export interface AmountPart {
  text: string;
  /** Set on an older amount or day: what stands in its place now. */
  now?: string;
}

/**
 * A text in parts, with each amount marked that one of the listed changes has replaced, and each day the User moved.
 * `corrected` are her corrections that are not among the changes: the note of the request itself.
 */
export function amountParts(text: string, changes: ChangedSince[] | null | undefined, corrected: Correction[] = [], today = new Date().toLocaleDateString("en-CA"), /** The day of the request, when the text is its instruction: a day moved by hand is struck by this. */ hand: Hand | null = null): AmountPart[] {
  const marks = [...amountMarks(text, changes ?? []), ...dayMarks(text, [...(changes ?? []).filter((c) => c.by_user), ...corrected], today, hand)].sort((a, b) => a.start - b.start);
  const parts: AmountPart[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.start > at) parts.push({ text: text.slice(at, m.start) });
    parts.push({ text: text.slice(m.start, m.end), now: m.now });
    at = m.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
