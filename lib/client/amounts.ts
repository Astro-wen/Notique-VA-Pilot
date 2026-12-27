/* A price or a day that changed after a request was written. The request keeps its words, so a screen marks the older
   one in them and says the new one behind it. Nothing stored changes. */
import type { ChangedSince } from "@/lib/types";
import { dayForm, longDay, withoutCorrection } from "@/lib/server/work";
import { bareAmounts, saidDays } from "./figures";
import { olderDayMarks } from "./otherDay";
import { bareYears, ownThings, thingsIn } from "./years";

/** $615,000   $1.2 million   $615K   $1.2 mil */
const AMOUNT = /\$\s?\d{1,3}(?:\.\d+)?\s?(?:[mM][iI][lL][lL]?|[mM]{2})\b|\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?(?:[mM]illion|MILLION|[tT]housand)\b|\s?[kKmM]\b)?/g;

/** The same number for "$615,000" and "$615K". */
function worth(amount: string): number {
  const times = /m(?:ill?(?:ion)?|m)?$/i.test(amount) ? 1e6 : /(?:k|thousand)$/i.test(amount) ? 1e3 : 1;
  return Math.round(parseFloat(amount.replace(/[$,\s]/g, "")) * times * 100);
}

/** Each amount of a text where it stands, also one typed without its sign: "a top budget of 640,000". */
const amountsAt = (text: string) => [...[...text.matchAll(AMOUNT)].map((m) => ({ text: m[0], index: m.index })), ...bareAmounts(text)].sort((a, b) => a.index - b.index);

/** The amount a sentence says it left: "at $619,000 instead of $615,000", "raised from $615,000 to $619,000", "$619,000, not $615,000". */
const LEFT_AMOUNT = new RegExp(`,?\\s+(?:(?:instead\\s+of|rather\\s+than|(?:up|down)\\s+from|(?:is|was|were|will\\s+be)?\\s*(?:not|no\\s+longer)(?:\\s+(?:be\\s+)?(?:listed|priced))?(?:\\s+(?:at|for))?)\\s+(?:(?:at|for)\\s+)?(?:the\\s+)?(?:about\\s+)?(?:${AMOUNT.source})|\\((?:it\\s+)?(?:was|previously|formerly)\\s+(?:${AMOUNT.source})\\)|(?<=\\b(?:change[sd]?|move[sd]?|went|goes|raise[sd]?|lower(?:ed|s)?|drop(?:s|ped)?|cut|reduce[sd]?|increase[sd]?|r[oi]se[sn]?|fell|falls?|corrected|adjusted|updated|revised|switched)(?:\\s+(?:up|down|over))?\\s+)from\\s+(?:about\\s+)?(?:${AMOUNT.source})(?=\\s+(?:up\\s+|down\\s+)?to\\s))`, "g");
const withoutLeftAmount = (text: string) => text.replace(LEFT_AMOUNT, " ");

/** The amounts a text names, each once, by what they are worth. */
const amounts = (text: string) => new Map(amountsAt(text).map((m) => [worth(m.text), m.text]));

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
  [/\boffer(?:s|ed|ing)?\b/i, /\boffer(?:s|ed|ing)?\b/i],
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
    const before = amounts(withoutLeftAmount(change.before));
    const now = amounts(withoutLeftAmount(change.statement));
    const gone = [...before.keys()].filter((a) => !now.has(a));
    const come = [...now].filter(([a]) => !before.has(a));
    if (gone.length !== 1 || come.length !== 1) continue;
    if (changes.some((c) => c.statement !== change.statement && !repeatsOlder(c, change) && amounts(`${c.before ?? ""} ${c.statement}`).has(gone[0]))) continue;
    found.set(gone[0], { now: come[0][1], said: `${change.before} ${change.statement}` });
  }
  return found;
}

/** An amount as she may type it: "$612,000", "612,000" or "612k". */
const TYPED = new RegExp(`${AMOUNT.source}|\\b\\d{1,3}(?:,\\d{3})+\\b|\\b\\d+\\s?[kK]\\b`, "g");

/** What the User types on a phone, "1.3M", "1.3 mil", "640 thousand" and "640000", is worth. It only tells that an amount was not taken out. */
const typedShort = (text: string) => [...text.matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)\s?(mm?|mil|million|k|thousand)\b|(?<![\d.,$])(\d{5,})\b(?![.,]\d)/gi)].map((m) => Math.round(parseFloat(m[1] ?? m[3]) * (!m[2] ? 1 : /^m/i.test(m[2]) ? 1e6 : 1e3) * 100));
/** A number of three or four digits without a sign: "a 5000 credit", "450 a month". A house or unit number, a part of a telephone number, a year behind "in" and a measure are none. */
const SMALL = /(?<![\d.,$#/:-]|\d\s|\b(?:unit|apt\.?|suite|number|no\.)\s)(?<!\b(?:in|since|from|until|built|year)\s(?=(?:19|20)\d\d\b))(?<!\b(?:instead of|rather than|not|up from|down from)\s)\d{3,4}\b(?![.,/:-]?\d|\s\d|%|\s?(?:sq|square|feet|foot|ft|acres?|miles?|percent|homes|houses|units|people)\b|\s+(?:[NSEW]{1,2}\.?\s+)?(?:\p{Lu}\p{Ll}|\d+(?:st|nd|rd|th)\b))/gu;
/** What was typed anew in the place of an amount. A number that stood there before is nothing new. */
function typedSmall(before: string, statement: string): number[] {
  const was = [...(before.match(SMALL) ?? [])];
  return (statement.match(SMALL) ?? []).filter((n) => !was.includes(n) || !was.splice(was.indexOf(n), 1)).map((n) => parseInt(n, 10) * 100);
}

/** The amounts her correction took out of a sentence, each with the one that stands in its place. Null when that is not certain. */
function takenOut(before: string, newer: string): Map<number, string | null> {
  const statement = withoutLeftAmount(newer);
  // The older one can name the amount it left in its turn. That one is gone too, but no new one took its own place.
  const older = withoutLeftAmount(before);
  const [was, is] = [older, statement].map((t) => [...t.matchAll(TYPED)].map((m) => m[0]));
  const rest = (t: string) => t.replace(TYPED, "#").replace(/\s+/g, " ").trim();
  const inPlace = was.length === is.length && rest(older) === rest(statement);
  // Where as many amounts with a sign stand as before, a small number is something else: "a $6,000 credit instead of 5000".
  const now = new Set([...is.map(worth), ...typedShort(statement), ...(is.length < was.length ? typedSmall(before, statement) : [])]);
  const [gone, left] = [older, before].map((t) => [...amounts(t).keys()].filter((a) => !now.has(a)));
  const come = [...amounts(statement)].filter(([a]) => !was.some((x) => worth(x) === a));
  return new Map(left.map((a) => [a, !gone.includes(a) ? null : inPlace ? is[was.findIndex((x) => worth(x) === a)] : gone.length === 1 && come.length === 1 ? come[0][1] : null]));
}

const LISTED = /\b(?:list(?:ed|ing)?\s+(?:price|at|for)|asking)\b/i;
/** Whether a clause surely speaks of another figure than the sentence she corrected: a loan, a sold price, a list price. What is offered or budgeted may be hers in other words. */
const anotherFigure = (clause: string, said: string) => !/\b(?:counter\w*|offer\w*|propos\w*|budget)\b/i.test(clause) && (KINDS.some(([here, there]) => here.test(clause) && !there.test(said)) || (LISTED.test(clause) && !LISTED.test(said) && /\b(?:counter|offer)/i.test(said)));

interface Mark {
  start: number;
  end: number;
  /** Empty: nothing certain stands in its place. */
  now: string;
}

/** The houses a text names by their address: "9 Oak Street", "the condo on Pine Street", "41 Quail Ridge". The day of a month and an hour are no house number. */
function housesIn(text: string): { number?: string; street: string; end: number }[] {
  const [named, dated] = ["(?:\\p{Lu}[\\p{L}'\u2019-]*|\\d+(?:st|nd|rd|th))", "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+"];
  const number = "(?<![\\d$,.#])(\\d{1,6})\\s+(?:[NSEW]\\.?\\s+)?";
  const [withStreet, without] = [`(?:${number})?(${named}\\s+(?:${named}\\s+){0,2}?)${STREET}(?!\\p{L})`, `(?<!${dated})${number}(?!(?:[AP]M|[A-Z][a-z]+day)(?!\\p{L}))(\\p{Lu}\\p{Ll}*[^s\\P{Ll}](?:\\s+\\p{Lu}\\p{Ll}*[^s\\P{Ll}])?)(?!\\p{L})`];
  return [...text.matchAll(new RegExp(`${withStreet}|${without}`, "gu"))].map((m) => ({ number: m[1] ?? m[3], street: (m[2] ?? m[4]).trim().split(/\s+/).at(-1)!.toLowerCase(), end: m.index + m[0].length }));
}
/** What the client can spend at most: "The budget is $600,000", "Dana can go up to $600,000", "They are approved for $600,000". */
const LIMIT = /\b(?:budget|ceiling|limit|approved|top\s+(?:price|figure|dollar)|(?:can|could|will|would)\s+(?:now\s+)?(?:go|stretch)\s+(?:up\s+)?to|(?:up\s+to|under|at\s+most|no\s+more\s+than)(?=\s+\$)|spend)\b/i;
/** Whether an amount is the price of a house beside its address: "9 Oak Street, listed at $600,000", "the $600,000 condo on Pine Street". */
function priceOfHouse(text: string, start: number, end: number): boolean {
  const front = text.slice(sentenceStart(text.slice(0, start)), start);
  const at = housesIn(front).at(-1)?.end;
  // Between them only its day, its town or its unit: "9 Oak Street in Ballard is listed at".
  if (at !== undefined && /^\.?,?(?:\s+is)?(?:\s+(?:unit|on|in|at|\p{Lu}\p{L}*|#?\d[\p{L}\d:]*),?)*(?:\s+(?:which|that|and|it|is|now|currently|still))*\s+\(?(?:listed|priced)\s+(?:at|for)\s+$/u.test(front.slice(at))) return true;
  const behind = /^\s+(?:(?!open\b)[\p{L}-]+\s+){0,3}?(?:house|home|condo|unit|property|townhome|townhouse|ranch|bungalow|duplex)\s+(?:on|at)\s+/iu.exec(restOfSentence(text, end))?.[0].length;
  return behind !== undefined && housesIn(text.slice(end + behind).split(/[,;]|\band\b/)[0]).length > 0;
}
/**
 * Whether an amount is said of a house that the changed note does not name: "9 Oak Street, listed at $600,000", when the
 * budget changed or the price of 18 Maple Court. A note without an address is of the client's own sale, budget or offer. Then
 * it is another house only beside its price, or where the note is a budget and the clause says no budget. sure: the text was
 * written from the note.
 */
function ofAnotherHouse(text: string, start: number, end: number, said: string, sure: boolean): boolean {
  const front = text.slice(sentenceStart(text.slice(0, start)), start);
  const here = housesIn(front + text.slice(start, end) + restOfSentence(text, end).split(/;|\b(?:and|but|while|similar|like|near)\b/i)[0]);
  if (!here.length) return false;
  const there = housesIn(said);
  if (there.length) return !here.some((x) => there.some((y) => (x.number && y.number ? x.number === y.number : x.street === y.street)));
  if (sure) return false;
  const own = LISTED.test(said);
  // Only the client's own open house is announced, and only somebody else's seller is asked what they would take.
  if (own && /\bsellers?\s+of\b.*\b(?:take|accept)\s+$/i.test(front)) return true;
  if (priceOfHouse(text, start, end)) return !(own && /\bannounce\s+(?:the|an|our)\s+open\s+house\b/i.test(front));
  const clause = clauseAt(text.replace(/\bwith\b/gi, "  at"), start, end);
  return !own && LIMIT.test(said) && !/\b(?:ceiling|top\s+price)\b/i.test(clause) && !KINDS.some(([of, by]) => of.test(clause) && by.test(said));
}

/** Whether a changed promise only repeats the older amount of this change, which came after the promise was made. Deal status strikes it there. */
export const repeatsOlder = (promise: ChangedSince, change: ChangedSince): boolean => !!promise.promised_at && Date.parse(promise.promised_at) < Date.parse(change.at) && amountMarks(promise.statement, [change], []).length > 0;

/** Each older amount that stands once in the text, in a clause that speaks of no other kind of figure than the change does. */
function amountMarks(text: string, changes: ChangedSince[], own: Correction[]): Mark[] {
  const news = replaced(changes);
  // What she corrected on the note the request was written from. Every place that names the older amount means that one.
  const hers = new Map<number, { now: string; said: string } | null>();
  for (const c of own)
    for (const [was, now] of takenOut(c.before ?? "", c.statement)) {
      const other = hers.get(was);
      const sure = now && (!other || worth(other.now) === worth(now)) && !changes.some((x) => amounts(withoutLeftAmount(x.statement)).has(was));
      hers.set(was, sure && other !== null ? { now, said: `${c.before} ${c.statement}` } : null);
    }
  if (!news.size && !hers.size) return [];
  const all = amountsAt(text).map((m) => ({ start: m.index, end: m.index + m.text.length, is: worth(m.text) }));
  return all.flatMap(({ start, end, is }) => {
    const mine = hers.get(is);
    const change = mine ?? news.get(is);
    if (!change || (!mine && all.filter((a) => a.is === is).length > 1)) return [];
    // "From $615,000 to $599,000" is right as it stands.
    if (amounts(sentenceAt(text, start)).has(worth(change.now))) return [];
    if (ofAnotherHouse(text, start, end, change.said, !!mine)) return [];
    const clause = clauseAt(text, start, end);
    // "The net proceeds at the $615,000 list price" says itself which figure it is.
    if (PAST.test(clause) || (mine ? anotherFigure(clause, change.said) : !(LISTED.test(change.said) && /^\s+(?:list|asking)\s+price\b/i.test(text.slice(end))) && KINDS.some(([here, there]) => here.test(clause) && !there.test(change.said)))) return [];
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
  /** The day was moved by hand, and the statement is the same sentence with the new one. */
  by_hand?: true;
  /** The day of another thing in the sentence that a newer conversation moved: "the photo visit on Thursday, January 7". */
  others?: { before: string; statement: string }[];
}

/** At the head of a request: "You changed the day from Saturday, January 2 to Sunday, January 3." The second one is the day it has now. */
const BY_HAND = /^[^\s:]{1,60} changed the day from ([^\n]+?) to ([^\n]+?)\.(?=\n|$)/;

const cap = (words: string) => words.split("|").map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join("|");
const FUNC = "(?:for|of|to|before|after|about|with|and|or|at|on|by|from|during|until|that|which|if|when|while|because|so|but|then|in)";
/** One word that begins no new part of the sentence. */
const W = `(?!${FUNC}\\b)[\\p{L}\\d'\u2019.#-]+`;
const NAME = "\\p{Lu}[\\p{L}'\u2019.-]*";
/** What is asked of somebody else for a day. An open house, a closing or a party is not asked for: work is done for it. */
const THING = "(?:showings?|tours?|(?:home\\s+|pre-?listing\\s+)?inspections?|appraisals?|walk-?throughs?|(?:photo\\s+)?shoots?|photographers?|stagers?|appointments?)";
const STREET = "(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)";
/** An address ends at its street word: "905 Glenmoor Ct number 12". What follows, "Ct. Open house on", is no part of it. */
const ADDR = `\\d[\\p{L}\\d]*\\s+(?:${W}\\s+){0,3}?${STREET}\\b\\.?(?:\\s+(?:number|unit|apt\\.?|suite|#)\\s*[\\p{L}\\d-]+)?`;
const HOME = `the\\s+(?:(?![Oo]pen\\b)${W}\\s+){0,4}?(?:house|home|condo|unit|property|townhome|townhouse|ranch|bungalow|duplex)`;
const PLACE = `(?:${ADDR}|${HOME}(?:\\s+at\\s+${ADDR})?)`;
const ROLE = `(?:the|a|an)\\s+(?:${W}\\s+){0,3}?(?:agent|inspector|photographer|stager|appraiser|office)`;
const WHO = `(?:${ROLE}|${NAME}(?:\\s+${NAME}){0,2})`;
// "For Bettina Kroll" and "with Dr. Lee" are left out on purpose: "for Open House" and "with Photo Day" are written the same way.
const TAIL = `(?:\\s+(?:of|at|for)\\s+${PLACE}|\\s+to\\s+${ROLE})`;
const ASK_VERB = `(?:${cap("ask|call|email|text|contact|message")})`;
const ASK = `${ASK_VERB}\\s+${WHO}`;
/** The one who holds the thing: the cleaner is written "about the showing", and it is not hers to move. */
const HOLDER = `(?:the|a|an)\\s+(?:${W}\\s+){0,3}?(?:agent|inspector|appraiser)`;
const MSG = `(?:${cap("draft|write|send|prepare")})\\s+(?:a|an|the)\\s+(?:(?:short|brief|quick)\\s+)?(?:message|text|email|note|(?:booking\\s+)?request)`;
/** Behind somebody who is asked "for" or "about" a thing, only what is asked of the other side of a home: a vendor is booked for a photo shoot that is not his to move. */
const THING_OF_A_HOME = "(?:showings?|(?:home\\s+|pre-?listing\\s+)?inspections?|appraisals?)";
/** The thing, with the verb that asks for it when the sentence has no other word of asking. */
const core = (thing: string, verb: boolean) => `${verb ? `(?:${cap("book|schedule|re-?schedule|request|arrange|set\\s+up|confirm|move|push")})\\s+` : ""}(?:(?:a|an|the|A|An|The)\\s+)?(?:${W}\\s+){0,2}?${thing}`;
/**
 * The words in front of a date that make it the day of the very thing asked for, from the start of the sentence:
 * "Ask the listing agent for a showing of 4127 Vallejo St on", "Book the photographer for 57 Marlow Ct for",
 * "Draft a message to Carl Jensen asking him to move the inspection of 1650 Xavier St to".
 * A sentence without a word of asking, "Final walkthrough on", and anything else in between, "for the open house on",
 * "before the closing on", is not known and does not match.
 */
const ASKED_FOR = new RegExp(
  `^(?:Please\\s+)?(?:` +
    [
      core(THING, true),
      `${ASK}\\s+(?:to|and)\\s+${core(THING, true)}`,
      // Anybody is asked for "a showing". "The showing" is one that stands: only who holds it is asked about it.
      `${ASK}\\s+for\\s+(?:a|an)\\s+(?:${W}\\s+){0,2}?${THING_OF_A_HOME}`,
      `${ASK_VERB}\\s+${HOLDER}\\s+(?:for|about)\\s+${core(THING_OF_A_HOME, false)}`,
      `${MSG}\\s+to\\s+${WHO}\\s+(?:asking\\s+(?:him|her|them)\\s+to|to)\\s+${core(THING, true)}`,
      `${MSG}\\s+to\\s+${WHO}\\s+(?:requesting|for)\\s+(?:a|an)\\s+(?:${W}\\s+){0,2}?${THING_OF_A_HOME}`,
      `${MSG}\\s+to\\s+${HOLDER}\\s+(?:confirming|requesting|for|about)\\s+${core(THING_OF_A_HOME, false)}`,
      `${MSG}\\s+(?:for|requesting)\\s+(?:a|an)\\s+(?:${W}\\s+){0,2}?${THING}`,
      `(?:${cap("draft|write|send|prepare")})\\s+${core(THING, false)}\\s+(?:booking\\s+)?requests?`,
    ].join("|") +
    `)${TAIL}{0,3}\\s+(?:on|for|to)\\s+$`,
  "u",
);

/** A piece of work, at the start of its sentence. */
const DO = new RegExp(
  `^(?:Please\\s+)?(?:${cap("send|email|e-mail|text|call|mail|deliver|draft|write|prepare|pull|finish|complete|create|make|build|compile|put|order|print|submit|upload|share|post|get|return|provide|book|schedule|find|research|update|review|design|gather|collect|forward|file|confirm|ask|request|reply|respond|follow|check|arrange|set|line|reserve|pick|drop|bring|take|list|run|look|reach|contact|give|proofread|edit|revise|translate|scan|renew|register|add|organize|coordinate|track|verify|measure|compare|search|summarize|estimate|work|calculate|lay|format|finalize|assemble|report")})\\b`,
);
/** A clause of its own, or somebody else's deadline: "the lender needs", "offers are due", "remind Connie to sign", "an extension". */
const NOT_ITS_OWN = /\b(?:that|which|who|whose|if|whether|when|while|once|until|unless|because|since|not|is|are|was|were|be|been|am|needs?|wants?|must|has|have|had|asked|expects?|will|would|should|can|could|may|might|due|good|valid|extension)\b|n['\u2019]t\b|\bto\s+(?!(?:the|a|an|her|his|their|my|our|your|its|all|both|each|every|him|them|us|me|you|everyone)\b|\d|\p{Lu})\p{Ll}/u;
const BY_WORD = /(?:^|\s)(?:by|before|due|no later than|not later than|on or before)\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i;
/** What she sends on herself: "so I can send them to Rosalie by", "for me to send by". */
const HER_OWN = /(?:\bso\s+(?:that\s+)?(?:I|we)\s+can\s+send|\bfor\s+(?:me|us)\s+to\s+(?:review\s+and\s+)?send)(?:\s+(?!(?:before|after|when|once|if|that|which|who|so|because|until|while|and|or|but|with|for|about|is|are|due|asking|requesting|offering|confirming|calling|saying|telling|reminding|stating|proposing|inviting)\b|to\s+(?!(?:me|us|him|her|them|the|a|an|his|their|my|our)\b)\p{Ll})[\p{L}\d'\u2019.$-]+){0,7}$/u;
/** "The papers the seller promised by": what somebody else did by a day. */
const DONE_BY = /(?:\p{L}+ed|sold|sent|paid|made|done|given|taken|written|built|bought|left|met|held|set|put|drawn|shown)$/iu;
const NO_OBJ = "(?:with|for|about|of|from|on|in|at|that|which|who|available|before|after|until|if|when|while|because|so|but|and|or|then|to|by|due|asking|requesting|offering|confirming|calling|saying|telling|reminding|stating|proposing|inviting)";
/** What a letter asks of somebody else carries that person's deadline: "a text requesting her signature by". */
const ASKS = /\b(?:asking|requesting|offering|confirming|calling|saying|telling|reminding|stating|proposing|inviting)\b/i;
const OBJ = `(?!${NO_OBJ}\\b)[\\p{L}\\d'\u2019.$#-]+`;
const WHOM = `(?:me|us|him|her|them|${NAME}(?:\\s+(?:and\\s+)?${NAME}){0,3}|(?:the|her|his|their)\\s+(?:${OBJ}\\s+){0,2}?${OBJ})`;
/**
 * The end of a sentence that sends this very work: "Send the list to Connie", "and send them to Connie", "Deliver",
 * "Send Connie the HOA documents". A thing with a deadline of its own in front of "by" is none: "a plan for listing",
 * "the offer with a closing", "three rentals available".
 */
const SEND = `(?:${cap("send|email|e-mail|text|mail|deliver|forward|share|return|submit|upload|post|finish|complete|print|order")})`;
// The last word of what is sent is the thing itself: "an offer closing by", "two homes ready by" and "the contract Connie signs by" end on somebody else's day.
const WHAT = `(?:\\s+(?:it|them|this|these|that|everything|all|both)(?:\\s+(?:back|over))?|(?:\\s+(?:me|us|${NAME}(?:\\s+and\\s+${NAME})?))?\\s+(?:the|a|an|her|his|their|my|our|\\d+|two|three|four|five)\\s+(?:${OBJ}\\s+){0,4}?(?!\\p{L}+ing\\b|(?:ready|vacant|signed|signs|sign|accepts?|returns?)\\b)${OBJ})`;
// Behind "and" the verb needs what is sent or to whom: "for signature and return by" is the client's deadline. "And submit a bid by" is the vendor's.
const SENT = new RegExp(`(?:^(?:Please\\s+)?${SEND}${WHAT}?(?:\\s+to\\s+${WHOM})?|\\b(?:and|then)\\s+(?:${cap("send|email|e-mail|text|mail|deliver|forward|share")})(?:${WHAT}(?:\\s+to\\s+${WHOM})?|\\s+to\\s+${WHOM}))\\s*$`, "u");
/**
 * Whether the words in front of a date, from the start of its sentence, make it the deadline of this very work:
 * "Send the list to Connie by", "Deliver by", "Due". Somebody else's deadline is not: "The lender needs the form by",
 * "Offers are due by", "Remind Connie to sign by", "Escrow closes by".
 */
function itsDeadline(before: string): boolean {
  const word = BY_WORD.exec(before);
  if (!word) return false;
  const all = before.slice(0, word.index);
  return [all, lastSentence(all)].some((part) => {
    const clause = part.trim();
    // "Due Monday." by itself. "By Monday, the lender needs" is not.
    if (!clause) return /^\s*due\b/i.test(word[0]);
    if (HER_OWN.test(clause)) return DO.test(clause);
    const last = clause.split(/[,;:]/).at(-1) ?? "";
    return DO.test(clause) && SENT.test(clause) && !NOT_ITS_OWN.test(clause) && !ASKS.test(clause) && !DONE_BY.test(clause) && (last === clause || /^\s*(?:and|then|or)\s/.test(last));
  });
}
/** The sentence a date stands in begins at the last point with a capital behind it, also behind "Ct." or "St.": "near 88 Dahlia Ct. Deliver by". */
const lastSentence = (before: string) => {
  const at = [...before.matchAll(/[.!?]\s+(?=["\u201c]?\p{Lu})/gu)].at(-1);
  return at ? before.slice(at.index + at[0].length) : before;
};
/**
 * Behind a struck day only the end of its sentence may stand, or who it is for and what else to do: ", for Morgan to
 * send", "for Nadine and Owen Farrell", "and report back", ", with the access details". Not what the day describes
 * ("the January 2 open house", ", the day of the open house") and not a looser time ("after 1 PM", "in the morning").
 */
const BEHIND = new RegExp(`^(?:\\s*$|\\s*[.!?)](?:\\s|$)|\\s*\\n|,?\\s+(?:for\\s+(?:me|us|${NAME})(?![\\p{L}'\u2019-])|and\\s+(?!(?:before|after|when)\\b)\\p{Ll}|then\\s+\\p{Ll}|with\\s+(?:the|a|an|her|his|their)\\b|so\\s+(?:that\\s+)?(?:I|we|${NAME})(?![\\p{L}'\u2019-])))`, "u");
/** A time or a part of the day still standing behind the date, in its sentence: the old hour would stay beside the new day. */
const TIME_LEFT = /\b(?:\d{1,2}(?::\d\d)?\s*[ap]\.?m\b|\d{1,2}:\d\d\b|noon|midnight|morning|afternoon|evening|tonight|any\s+time|anytime|between|o['\u2019]clock|at\s+\d{1,2}\b)/i;
/** Somebody else's deadline, or none: "the form the lender needs by", "the offer expires by". */
const ANOTHERS = /\b(?:needs?|needed|wants?|must|expir\w+|clos\w+|ends?|arrives?|sign(?:s|ed)?|decides?|responds?|reviews?|returns?|pays?|waits?|if|whether|not|never|until|ask|remind|invite|which|who)\b|n['\u2019]t\b/i;
/** "Connie has to choose", and not "to Connie" or "to the client". */
const TO_DO = /\bto\s+(?!(?:the|a|an|her|his|their|my|our|me|us|him|them)\b)\p{Ll}/u;
/** Whether the words in front of a date say the promise again whose day was moved by hand: "the list of three plumbers is coming by". Both speak of the same thing, and nobody else has to do anything by then. */
const saysItAgain = (before: string, promise: string) => ANY_DEADLINE.test(before) && !ASKS.test(before) && !DONE_BY.test(before) && !ANOTHERS.test(before) && !TO_DO.test(before) && ownThings(promise).some((w) => ownThings(before).includes(w));
const restOfSentence = (text: string, at: number) => text.slice(at).split(/[.!?](?:\s|$)|\n/)[0];
/** Any deadline, whoever it belongs to. A change of another note strikes none. */
const ANY_DEADLINE = /\b(?:by|due|until|no later than)\s+(?:on\s+)?(?:(?:this|next)\s+)?$/i;
const PLAIN = new Set("this that with from have will they them their there been were when what which would could should about into than then also only each more some your house home before after ready still please send make sure want wants planned place takes held happens starts begins going moved postponed rescheduled shifted pushed changed january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday".split(" "));
/** The words of a sentence that say what it is about. Names and dates say nothing. */
/** Behind a street: its unit, its kind of home and its city. "9 Elm Street, Closing on" names no city. */
const CITY_WORD = "(?!(?:Open|House|Closing|Inspection|Appraisal|Showing|Tour|Walk|Deadline|Contingency|Offer|Photos?)\\b)\\p{Lu}[\\p{L}'\u2019-]*(?![\\p{L}'\u2019-])";
const CITY = `${CITY_WORD}(?:\\s+${CITY_WORD}){0,2}`;
const KIND_OF_HOME = "(?:[Cc]ondo|[Tt]ownhouse|[Tt]ownhome|[Aa]partment)";
const OF_THE_STREET = `(?:,?\\s+(?:[Uu]nit|[Ss]uite|[Aa]pt\\.?|#)\\s*(?:\\d[\\p{L}\\d-]*|\\p{Lu}\\d*)(?![\\p{L}\\d]))?(?:\\s+${KIND_OF_HOME}(?![\\p{L}]))?(?:,?\\s+in\\s+${CITY}|,\\s+${CITY}(?=\\s*(?:,|$|(?:is|was|are|will|has|now|on)\\b)))?`;
/** Where a thing is: "9 Elm Street", "at 14 Bear Trail", "the condo on Birch Hollow Road", "9 Elm Street, Unit 3, in Burbank". It never carries a date: what stands in front of it does. */
export const withoutPlaces = (text: string) => text.replace(new RegExp(`(?:${KIND_OF_HOME}\\s+(?:on|at)\\s+)?(?:${ADDR}|(?<=\\b(?:at|of|for|in|on|near)\\s+)\\d+[A-Za-z]?(?:\\s+${NAME})+|(?:${NAME}\\s+)+${STREET}(?![\\p{L}])\\.?)${OF_THE_STREET}`, "gu"), " ");
/** The word that carries a date: the last one in front of it that says something. "The open house is on" and "flyer for the open house on" have the same one, "the final walkthrough on" has another, and so has "The inspection at 9 Elm Street is on": the inspection. */
export const carrier = (before: string) => (withoutPlaces(before).match(/\p{L}{4,}/gu) ?? []).map((w) => w.toLowerCase()).filter((w) => !PLAIN.has(w)).at(-1);
/** An open house, a showing: several homes can have theirs on the same day. A home that is bought or sold has one inspection and one closing. */
const SEVERAL_A_DAY = /^(?:open|showings?|tours?|visits?|viewings?)$/;
/** "10 AM" is an hour and no house. */
const houseNumbers = (text: string) => new Set(text.match(/\b\d{1,6}(?=\s+(?![AP]M\b)\p{Lu})/gu) ?? []);
/** What a sentence says of the thing its date belongs to, in small letters: "the sale closing", "the first showing". A name is written large. */
const saidOf = (before: string) => (withoutPlaces(before).match(/(?<![\p{L}'\u2019-])\p{Ll}{4,}(?![\p{L}'\u2019-])/gu) ?? []).filter((w) => !PLAIN.has(w));
const owners = (before: string) => (before.match(/\p{Lu}[\p{L}-]+(?=['\u2019]s\b)/gu) ?? []).map((w) => w.toLowerCase());
const LITTLE = new Set("the a an her his their our my this that for of on at in to and with new next".split(" "));
/** In front of a comma, what may make the thing behind it another one: "For the purchase, closing on". */
const WHICH_DEAL = /\b(?:sale|purchase|buying|selling|new|old|current|other|another|second|both|rental|counter)\b/i;
/** Who only agreed to a thing or set it says nothing of which one it is: "Nell agreed to the photo session", "The photographer moved the photo session". "The roofer moved the inspection" and "Nell confirmed the buyer's inspection" may tell of another one. */
const WHO_SET_IT = /(?<=^|[.!?]\s+)(?:\p{Lu}[\p{L}'\u2019-]*(?:\s+and\s+\p{Lu}[\p{L}'\u2019-]*)?|The\s+(?:photographer|inspector|appraiser|sellers?|buyers?|agent))\s+(?:agreed\s+to|confirmed|holds|will\s+hold|set|moved|booked|scheduled)\s+(?=(?:the|an?|her|his|their)\s)(?![^.!?]*(?<!\p{L})\p{Ll}+['\u2019])/gu;
/**
 * Whether a corrected note and an instruction speak of the same thing in front of their date. The same word carries
 * it, every word the note says of it stands in the instruction, and the instruction puts no other word or owner in
 * front: "the sale closing" is not "the purchase closing", "the home inspection" not "the sewer inspection".
 */
export function sameThing(note: string, instruction: string): boolean {
  const word = carrier(instruction);
  if (!word || word !== carrier(note)) return false;
  const has = (text: string, w: string) => new RegExp(`(?<![\\p{L}'\u2019-])${w}(?![\\p{L}-])`, "iu").test(text);
  if (!saidOf(note.replace(WHO_SET_IT, "")).every((w) => has(instruction, w))) return false;
  // The words that stand with the carrying word in the instruction, in front of it and between it and the date: "the counter offer deadline", "the closing on the new house".
  const at = [...instruction.matchAll(new RegExp(`(?<![\\p{L}'\u2019-])${word}(?![\\p{L}-])`, "giu"))].at(-1);
  if (!at) return false;
  const front: string[] = [];
  // "Offer price $450,000, closing on": what stands in front of the comma is another thing, unless it says whose closing it is.
  const cut = /^[^]*,\s+(?=[^,]*$)/u.exec(instruction.slice(0, at.index))?.[0] ?? "";
  for (const w of (instruction.slice(WHICH_DEAL.test(cut) ? 0 : cut.length, at.index).match(/[\p{L}'\u2019-]+/gu) ?? []).reverse()) {
    if (LITTLE.has(w.toLowerCase())) break;
    front.push(w);
  }
  const behind = (instruction.slice(at.index + at[0].length).match(/[\p{L}'\u2019-]{3,}/gu) ?? []).filter((w) => !LITTLE.has(w.toLowerCase()) && !/^(?:is|are|was|now|set)$/i.test(w));
  if ([...front, ...behind].some((w) => !has(note, w.toLowerCase().replace(/['\u2019]s$/, "")))) return false;
  const [theirs, mine] = [owners(note), owners(instruction)];
  return !(theirs.length && mine.length && !mine.every((w) => theirs.includes(w)));
}

/** A newer conversation often says only "January 12" for what stood before: that was the day of what its own sentence speaks of. */
function inItsSentence(change: ChangedSince, today: string): ChangedSince {
  const was = change.before ?? "";
  const [old, now] = [saidDays(was, today) ?? [], saidDays(change.statement, today) ?? []];
  if (old.length !== 1 || now.length !== 1 || /[\p{L}\d]/u.test((was.slice(0, old[0].start) + was.slice(old[0].end)).replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi, ""))) return change;
  return { ...change, before: change.statement.slice(0, now[0].start) + was + change.statement.slice(now[0].end) };
}

/** Whether a newer note gives its one day to the thing the older one gave its day to. "The inspection is done. The appraisal is on January 15" does not. */
function sameCarrier(change: ChangedSince, today: string): boolean {
  const [was, is] = [change.before ?? "", change.statement].map((text) => {
    const days = saidDays(text, today) ?? [];
    return days.length === 1 ? carrier(text.slice(0, days[0].start)) : undefined;
  });
  return !!was && was === is;
}

/** Where the sentence in front of a date begins. The point behind "St." ends none. */
function sentenceStart(prior: string): number {
  let from = 0;
  for (const m of prior.matchAll(/(\S*)[.!?]\s+(?=["\u201c]?[A-Z])|\n/g)) if (m[0] === "\n" || !/^(?:st|ave?|rd|dr|ct|ln|pl|blvd|mr|mrs|ms|no|apt|jr|sr|[a-z]|[ap]\.m)$/i.test(m[1] ?? "")) from = m.index + m[0].length;
  return from;
}

/** What a request for a vendor or an agent says around the thing it is about. Any other word in front of a date may carry it. */
const ASKING = new Set("draft write send prepare create make text email message note letter request requests booking book schedule reserve arrange confirm confirming asking ask requesting call contact time slot date with this that their house home condo unit property place townhouse listing please about".split(" "));
/** Something that has a day of its own, however it is written: "Open House". */
const HAS_ITS_DAY = /\b(?:open[- ]house|clos(?:ing|es?)|showings?|tours?|inspections?|appraisals?|walk-?throughs?|appointments?|meetings?|photo day|launch|preview|part(?:y|ies)|deadlines?|offers?|move)\b/i;
const PHOTOS = /^(?:photo|shoot)/;
const stem = (word: string) => (PHOTOS.test(word) ? "photo" : word.replace(/s$/, ""));
const smallWords = (text: string) => (text.match(/(?<![\p{L}'\u2019-])\p{Ll}{4,}(?![\p{L}'\u2019-])/gu) ?? []).map(stem);
/**
 * Whether the day that moved is certainly the one an instruction names in other words than the known ones: "Draft a
 * booking request to a photographer for the house on". Both sentences of the promise are about that day itself, and the
 * instruction speaks of what the promise speaks of and of nothing else that could have a day.
 */
function speaksOfIt(before: string, behind: string, was: string, is: string): boolean {
  const note = new Set([...smallWords(was), ...smallWords(is)]);
  const things = (text: string) => (text.match(new RegExp(HAS_ITS_DAY, "gi")) ?? []).map((w) => w.toLowerCase().replace(/s$/, ""));
  const known = things(`${was} ${is}`);
  const said = smallWords(before);
  return said.some((w) => note.has(w) && !ASKING.has(w)) && said.every((w) => note.has(w) || ASKING.has(w)) && things(`${before} ${behind}`).every((w) => known.includes(w));
}
/** Behind a day that surely moved a place may stand as well: "at the Birch Hollow Road house". */
const AT_PLACE = new RegExp(`^,?\\s+at\\s+${PLACE}`, "u");
/** "Walter will review it and send it to Tom by", "Paula's tax forms will reach Dana from Nora by", "ready to send to Nadia by". */
const REVIEWED = new RegExp(`(?<![\\p{L}'\u2019-])(${NAME})\\s+(?:will|can)\\s+review\\s+(?:(?:it|them)\\s+)?and\\s+(?:send|email|text)(?:\\s+(?:it|them))?(?:\\s+to\\s+${WHOM})?$`, "u");
const REACHES = new RegExp(`\\bwill\\s+reach\\s+${WHOM}(?:\\s+from\\s+(${NAME}))?$`, "u");
const TO_BE_SENT = new RegExp(`\\b(?:(?<!\\b(?:is|are|be)\\s+)ready\\s+to\\s+send|so\\s+(?:that\\s+)?(?:it|they)\\s+can\\s+be\\s+sent)(?:\\s+to\\s+${WHOM})?$`, "u");
const MY_OWN = new RegExp(`^(?:I|We)\\s+want\\s+to\\s+(?:send|mail|email|text)\\s+(?:it|them)(?:\\s+to\\s+${WHOM})?$`, "u");
/** What begins an order for this work or names what is made: "Draft an email", "Have the package", "Three sold homes". "The seller signs the offer" and "Tom will have the papers" are what somebody else does. */
const MAKES = /^(?:Have|Include|Keep|An?|One|Two|Three|Four|Five|Six|\d+)\s/;
const IT = /^\s+(?:it|them)(?=[\s,]|$)(?![^]*\b(?:or|then|and(?!\s+\p{Lu}))\b)[^,]*(?:,\s+with\s[^,]*,?)?$/u;
const ONLY_TO = new RegExp(`^(?:\\s+(?:(?:to|with)\\s+${WHOM}|him|her))?$`, "u");
/** "In a short message Ruth can send to Owen": what this work makes. */
const A_PAPER = /^(?!(?:Say|Tell|Mention|Remind|Explain|Thank|Let|Confirm)\b)(?:[^]*\s)?an?\s+(?:[\p{L}-]+\s+){0,3}?(?:message|text|email|note|letter|list|summary|table|sheet|draft)\s+(?:that\s+)?$/iu;
/** Whether these words name what a promise gives, and nothing the promise does not name: "the listing agreement" is not "the listing description". */
const namesIts = (said: string, promise: string) => thingsIn(said).length > 0 && thingsIn(said).every((w) => thingsIn(promise).includes(w));
const THE_WORK = new RegExp(`^(?:\\s+(${WHOM}))?\\s+(?:this|the\\s+(?:email|message|text|draft|(list)))(?:\\s+to\\s+(${WHOM}))?$`, "u");
/** "The email to Tess", "the draft", "this": the work itself, where the promise sends or writes something and names whoever gets it. "The list" only beside a shortlist or a list. */
function theWork(what: string, promise: string): boolean {
  const said = THE_WORK.exec(what);
  if (!said || !/^\S+ will (?:[^.]*\band )?(?:send|write|email|text|draft|mail|share|forward)\b/.test(promise) || (said[2] && !/\b(?:short)?list\b/.test(promise))) return false;
  return (`${said[1] ?? ""} ${said[3] ?? ""}`.match(/[\p{L}'\u2019-]+/gu) ?? []).every((w) => /^(?:him|her|them|the|his|their|and)$/.test(w) || new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, "u").test(promise));
}
/**
 * "So Ruth can send the names to June by", "Ruth will send it to June by": the deadline of this very work, when the promise says that Ruth will do it.
 * What she sends must be the thing itself: "an offer closing by" and "two homes ready by" end on somebody else's day.
 * Without "so" it is "it", "them", "the email" or the thing the promise names: "Ruth will send the net sheet by" is the day of another promise.
 * Somebody else counts only where the sentence begins with the one who reviews it and sends it, and it does not go to that person.
 */
function herDeadline(before: string, was: string, is: string): boolean {
  const word = BY_WORD.exec(before);
  if (!word) return false;
  const clause = before.slice(0, word.index);
  // The promise's own sentence, word for word, and the User's own request: "I want to mail it by".
  if ([was, is].some((said) => said.startsWith(before)) || MY_OWN.test(clause)) return true;
  const who = /^(\p{Lu}[\p{L}'\u2019-]*) will\b/u;
  const name = who.exec(was)?.[1];
  const promises = !!name && who.exec(is)?.[1] === name;
  const ready = TO_BE_SENT.exec(clause);
  if (ready) return (DO.test(clause) || MAKES.test(clause)) && !NOT_ITS_OWN.test(clause.slice(0, ready.index));
  const reviews = REVIEWED.exec(clause)?.[1];
  if (reviews) return reviews === name || (/^\p{Lu}[^\s]*\s+(?:will|can)\b/u.test(clause) && !new RegExp(`(?<!\\p{L})${reviews}(?!\\p{L})`, "u").test(`${was} ${is}`));
  const reaches = REACHES.exec(clause);
  if (reaches && !/\b(?:the|an?)\s+\p{Ll}+['\u2019]/u.test(clause)) {
    const thing = clause.slice(0, reaches.index).split(/\b(?:that|saying)\s|[,;:]\s/).at(-1) ?? "";
    return reaches[1] && !name ? true : (!reaches[1] || (promises && reaches[1] === name)) && (namesIts(thing, was) || /^(?:it|they)\s*$/i.test(thing));
  }
  // What a paper says of her by a day is another matter.
  if (!promises || /\b(?:says|said|states|requires?d?)\b/i.test(clause)) return false;
  const verb = "(?:send|email|text|give|share|order)";
  const sends = new RegExp(`^([^]*?)(?<![\\p{L}'\u2019-])(?:(so\\s+(?:that\\s+)?${name}\\s+can|for\\s+${name}\\s+to)\\s+(?:review\\s+(?:(?:it|them)\\s+)?and\\s+)?(?:${verb}|get)|${name}\\s+(?:will|can)\\s+(?:review\\s+(?:(?:it|them)\\s+)?and\\s+)?${verb}|${name}\\s+(?:reviews\\s+(?:it|them)\\s+and\\s+)?(?:sends|emails|texts))\\b((?:(?!(?<![\\p{L}'\u2019-])${name}\\s+(?:will|can)\\s)[^]){0,60}?)$`, "u").exec(clause);
  if (!sends) return false;
  const [, front, so, what] = sends;
  if (NOT_ITS_OWN.test(what) || ASKS.test(what) || /(?:\p{L}ing|ready|vacant|signed|signs?|accepts?|returns?|before|after|once)\b/u.test(what) || HAS_ITS_DAY.test(what)) return false;
  // Nothing is said of what is sent: it stands in front, or it is the work itself.
  return !!so || IT.test(what) || (ONLY_TO.test(what) ? !front || A_PAPER.test(front) || namesIts(front.replace(/^\S+/, ""), was) : namesIts(what, was) || (!front && theWork(what, was)));
}

/** The day of a request, for its instruction: what kind it is, the first day it had and the day it has now. */
export interface Hand {
  day_kind?: string | null;
  day_first?: string | null;
  promised?: string | null;
  /** What the request is called. */
  title?: string;
}

const ONE_THING = "(?:inspection|appraisal|closing|photo\\s+(?:session|shoot|visit)|walk-?through|showing)";
const SOMEBODY = `(?:${NAME}(?:\\s+(?:and\\s+)?${NAME}){0,3}|(?:the|her|his|their)\\s+(?:${OBJ}\\s+){0,2}?${OBJ})`;
const A_REMINDER = "(?:an?|the)\\s+(?:(?:short|quick|brief|friendly)\\s+)?reminder";
const A_LETTER = "(?:an?|the)\\s+(?:(?:short|quick|brief|friendly)\\s+)?(?:email|text|message|note|letter|reminder)";
/** A title whose own verb is about the one thing it ends on: "Write an email to Tom Beale to confirm the home inspection", "Remind Tess of the closing", "Call Abe to confirm the home inspection". In "Book the zoom about the closing" it is the zoom. */
const ABOUT_IT = new RegExp(`^((?:${cap("confirm|reschedule|move|attend")}|[Rr]emind\\s+${SOMEBODY}\\s+(?:of|about)|[Pp]repare\\s+(?:${SOMEBODY}\\s+)?for|(?:${cap("tell|email|text|call|write")}|[Ww]rite\\s+to)\\s+${SOMEBODY}\\s+about|(?:${cap("email|text|call")}|[Ww]rite\\s+to)\\s+${SOMEBODY}\\s+to\\s+(?:confirm|reschedule|move)|[Ll]et\\s+${SOMEBODY}\\s+know\\s+about|(?:${cap("write|draft|send")})\\s+(?:${SOMEBODY}\\s+)?${A_REMINDER}\\s+(?:to\\s+${SOMEBODY}\\s+)?of|(?:${cap("write|draft|send")})\\s+(?:${SOMEBODY}\\s+)?${A_LETTER}\\s+(?:to\\s+${SOMEBODY}\\s+)?(?:about|confirming|to\\s+confirm|rescheduling|to\\s+reschedule|moving|to\\s+move))\\s+(?:(?:the|her|his|their|our)\\s+)?(?:${ADDR}\\s+)?(?:(?!${FUNC}\\b)\\p{Ll}[\\p{L}-]*\\s+){0,2}?${ONE_THING})(?:\\s+(?:at|of|for)\\s+${PLACE})?\\.?\\s*$`, "u");
/** The first words of the details in front of a day, "It is on", said as the title says it: "confirm the home inspection on". Null when the title does not name exactly one thing with a day of its own. */
function itInTitle(title: string | undefined, text: string, from: number, before: string): string | null {
  if (!title || !new RegExp(`^It\\s+is\\s+(?:at\\s+${PLACE}\\s+)?on\\s+$`, "u").test(before) || withoutCorrection(text).length !== text.length - from) return null;
  const said = ABOUT_IT.exec(title.trim());
  return said && (title.match(new RegExp(HAS_ITS_DAY, "gi")) ?? []).length <= 1 && (title.match(new RegExp(ONE_THING, "gi")) ?? []).length === 1 ? `${said[1]} on ` : null;
}

/**
 * Each day in a text that has moved, to be struck with the new one behind it. Only what is certain:
 *
 * The request's own day, moved by her correction, by a later conversation or by hand, is struck where the text makes
 * that date the deadline of this very work (a request whose day is a deadline) or the day of the very thing asked
 * for (a request "for" a day), whatever words stand around it, see speaksOfIt and herDeadline. The date of an open
 * house or a closing the work is for is neither, and stays.
 *
 * A day in another note that she corrected, or that a checked newer note replaced with the day of the same thing, is
 * struck where the text speaks of the same thing, and never where it is the day of the request or any deadline.
 *
 * `own` needs `hand`: a title has none, and its day is not struck.
 */
function dayMarks(text: string, facts: Correction[], own: Correction[], today: string, hand: Hand | null | undefined): Mark[] {
  interface Move { day: string; time: string; to: string; now: string; whole?: boolean; fact?: Correction; own?: [was: string, is: string] }
  const moves = new Map<string, Move[] | null>();
  // The same new day, said once with its hour and once without, is one move.
  const agree = (a: Move, b: Move) => a.to === b.to || ((!!a.fact || !!b.fact) && a.to.slice(0, 11) === b.to.slice(0, 11) && [a.to, b.to].some((x) => x.length === 11));
  for (const [c, fact] of [...facts.map((c) => [c, true] as const), ...(hand ? own : []).map((c) => [c, false] as const)]) {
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
    const move: Move = { day: was[0].day, time: was[0].time, to: `${is[0].day} ${is[0].time}`, now: c.statement.slice(is[0].start, is[0].end), ...(fact ? { fact: c } : { own: [c.before ?? "", c.statement], ...(c.by_hand ? { whole: true } : {}) }) };
    const other = moves.get(move.day);
    // Two corrections that leave the same day for two others tell nothing for certain.
    moves.set(move.day, other === null || other?.some((x) => !agree(x, move)) ? null : move.fact ? [...(other ?? []), move] : [move, ...(other ?? []).filter((x) => x.fact)]);
  }
  // A day moved by hand, once or more.
  const line = hand?.day_first && hand.promised && hand.day_first !== hand.promised && (hand.day_kind === "for" || hand.day_kind === "by") ? BY_HAND.exec(text) : null;
  // The instruction was written with the first day, or, when a later conversation gave the request new words, with the day before this move.
  for (const day of line ? new Set([hand?.day_first, saidDays(line[1], today)?.[0]?.day]) : [])
    if (day && day !== hand?.promised && !moves.has(day)) moves.set(day, [{ day, time: "", to: `${hand?.promised} `, now: line![2], whole: true }]);
  const days = moves.size ? saidDays(text, today) ?? [] : [];
  // Of a deadline each place counts by itself: the words in front of it say whose it is.
  const marksOf = (move: Move): Mark[] => {
    const every = days.filter((d) => d.day === move.day);
    return move.own && every.length > 1 && hand?.day_kind !== "for" ? every.flatMap((d) => markOf(move, d)) : markOf(move);
  };
  const markOf = (move: Move, only?: (typeof days)[number]): Mark[] => {
    // "From December 29 to December 30" is right as it stands.
    const here = days.filter((d) => d.day === move.day && (!only || d === only) && !days.some((x) => (x.day === move.day ? `${x.day} ${x.time}` === move.to : move.to.startsWith(x.day)) && sentenceAt(text, x.start) === sentenceAt(text, d.start)));
    const [d] = here;
    const sure = () => {
      if (!move.own || !hand?.promised || !move.to.startsWith(hand.promised)) return false;
      const [front, behind] = [text.slice(sentenceStart(text.slice(0, d.start)), d.start), restOfSentence(text, d.end)];
      // "Before" can be the day a thing happens on. Only the same word directly in front of it counts there.
      if (hand.day_kind === "by" || (hand.day_kind === "before" && /\bbefore\s+$/i.test(front))) return herDeadline(front, ...move.own);
      const due = move.own.some((x) => (saidDays(x, today) ?? []).some((y) => ANY_DEADLINE.test(x.slice(0, y.start)) || /\bbefore\s+(?:\p{L}+\s+){0,3}$/iu.test(x.slice(0, y.start))));
      return hand.day_kind === "for" && !due && speaksOfIt(front, behind, ...move.own);
    };
    // Another time on that day may be another thing. A note that names no hour of a thing tells of none.
    if (here.length !== 1 || (!move.whole && d.time && d.time !== move.time && (move.time || (!move.fact && !sure()))) || (!d.time && move.to.startsWith(move.day))) return [];
    const from = sentenceStart(text.slice(0, d.start));
    const words = text.slice(from, d.start);
    const it = move.fact ? itInTitle(hand?.title, text, from, words) : null;
    const before = it ?? words;
    if (move.fact) {
      // The day of the request, or a deadline, did not move because something else did. The first day of a request that went to the same new day as the thing is over for both.
      if (d.day === hand?.promised || (d.day === hand?.day_first && !(hand.promised && move.to.startsWith(hand.promised))) || ANY_DEADLINE.test(before)) return [];
      // The same thing: the same word carries the date in both, and they do not name two addresses.
      const was = move.fact.before ?? "";
      const at = (saidDays(was, today) ?? []).find((x) => x.day === move.day);
      if (!at || !sameThing(was.slice(0, at.start), before)) return [];
      // A note about one address strikes nothing in a text that names another, nor, for what two homes can have on one day, in one that names none. The same hour is the same one.
      const [mine, all, theirs] = [houseNumbers(sentenceAt(text, d.start)), houseNumbers(it ? `${hand?.title}\n${text}` : text), houseNumbers(`${was} ${move.fact.statement}`)];
      const homes = mine.size ? mine : all;
      if (theirs.size && (homes.size || (SEVERAL_A_DAY.test(carrier(before) ?? "") && !(at.time && at.time === d.time))) && ![...homes].some((n) => theirs.has(n))) return [];
      return TIME_LEFT.test(withoutPlaces(restOfSentence(text, d.end))) ? [] : [{ start: d.start, end: d.end, now: move.now }];
    }
    const behind = text.slice(d.end);
    if (TIME_LEFT.test(restOfSentence(text, d.end)) || !(BEHIND.test(behind) || AT_PLACE.test(behind))) return [];
    if (sure()) return [{ start: d.start, end: d.end, now: move.now }];
    if (!BEHIND.test(behind)) return [];
    // "Submit the offer before" can be another matter, "Send it to Helen before" is this work.
    if (move.own && /\bbefore\s+(?:on\s+)?$/i.test(before) && thingsIn(before).length && !/\b(?:it|them)\b/.test(before) && !namesIts(before, move.own[0]) && !theWork(before.replace(/^\p{L}+|\s+before\s+(?:on\s+)?$/gu, ""), move.own[0])) return [];
    if (hand?.day_kind === "by" ? !itsDeadline(before) && !(move.own && move.whole && hand.promised && move.to.startsWith(hand.promised) && saysItAgain(before, move.own[0])) : hand?.day_kind !== "for" || !(ASKED_FOR.test(before) || ASKED_FOR.test(lastSentence(before)))) return [];
    // By hand, a thing asked for is struck only when the instruction names one day in all.
    if (move.whole && hand?.day_kind === "for" && new Set(days.filter((x) => x.start > text.indexOf("\n")).map((x) => x.day)).size !== 1) return [];
    return [{ start: d.start, end: d.end, now: move.now }];
  };
  // Two sentences can say the same move. One of them may use other words than the text.
  return [...moves.values()].flatMap((said) => (said ?? []).map(marksOf).find((marks) => marks.length > 0) ?? []);
}

/** The amounts and days of a note that is no longer true. The day of the request, and any deadline, is another matter. */
function goneMarks(text: string, away: CorrectedAway[], today: string, hand: Hand | null): Mark[] {
  if (!away.length) return [];
  const kind = (clause: string, said: string) => anotherFigure(clause, said) || KINDS.some(([here, there]) => here.test(clause) && !there.test(said));
  const money = [...text.matchAll(TYPED)].flatMap((m) => {
    const [start, end] = [m.index, m.index + m[0].length];
    const clause = clauseAt(text, start, end);
    return away.some((c) => c.was === worth(m[0]) && !kind(clause, c.said)) && !PAST.test(clause) ? [{ start, end, now: "" }] : [];
  });
  const days = (saidDays(text, today) ?? []).filter((d) => away.some((c) => c.was === d.day) && d.day !== hand?.promised && d.day !== hand?.day_first && !ANY_DEADLINE.test(text.slice(0, d.start)));
  return [...money, ...days.map((d) => ({ start: d.start, end: d.end, now: "" }))];
}

export interface AmountPart {
  text: string;
  /** Set on an older amount or day: what stands in its place now. Empty when nothing does. */
  now?: string;
}

/**
 * A text in parts, with each amount marked that one of the listed changes has replaced, and each day the User moved.
 * `corrected` are her corrections that are not among the changes: the note of the request itself. Its amounts are
 * struck by them too.
 */
export function amountParts(text: string, changes: ChangedSince[] | null | undefined, corrected: Correction[] = [], today = new Date().toLocaleDateString("en-CA"), /** The day of the request, when the text is its instruction: a day moved by hand is struck by this. */ hand: Hand | null = null): AmountPart[] {
  // A note that is no longer true says nothing of what stands. It strikes once the VA has removed it.
  const news = (changes ?? []).filter((c) => !c.away || c.before);
  // A price that the User corrected again: the one in between is over as well.
  const between = news.flatMap((c) => (c.by_user && c.earlier ? c.earlier.filter((x) => x !== c.before).map((x) => ({ ...c, before: x })) : []));
  const newer = [...amountMarks(text, [...news, ...between], corrected), ...dayMarks(text, [...news.map((c) => inItsSentence(c, today)).filter((c) => c.by_user || (c.checked && sameCarrier(c, today))), ...corrected.flatMap((c) => c.others ?? [])], corrected, today, hand)];
  // A note of a later conversation that gives the thing another day, and replaces none.
  for (const c of news) if (c.older_day) newer.push(...olderDayMarks(text, c.statement, c.older_day, c.at.slice(0, 10)).filter((d) => !newer.some((m) => m.start < d.end && d.start < m.end)));
  const gone = goneMarks(text, (changes ?? []).flatMap((c) => (c.checked && c.away) || []), today, hand).filter((g) => !newer.some((m) => m.start < g.end && g.start < m.end));
  const marks = [...newer, ...gone].sort((a, b) => a.start - b.start);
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

/* ---------- What a draft still says ---------- */

/** An amount or a day that the User corrected, as a draft must no longer say it. */
export interface CorrectedAway {
  /** What the amount is worth, the day as YYYY-MM-DD, or a year that stands alone: "2016". */
  was: number | string;
  /** What she put in its place. Null when that is not certain. */
  now: string | null;
  /** Her sentence before and after. */
  said: string;
  /** A newer note or the VA took it out, and not a correction of hers. */
  newer?: true;
  /** Who moved the day of a promise or a request by hand, by first name. */
  moved?: string;
  /** Words of the thing it is said of. With them only a sentence that speaks of that thing counts. */
  of?: string[];
  /** Words of other things that still have this day. A sentence that gives it to one of them does not count. */
  but?: string[];
  /** With `but`: other words for the thing. They count only in a sentence that has none of the words above. */
  also?: string[];
  /** An amount of another note than the one the request was written from. The price of another house does not count. */
  noted?: true;
  /** Other houses that a note which stands gives this very amount. A sentence that names only them does not count. */
  houses?: House[];
  /** What an older amount was, where a note which stands gives it to something else: an older list price that is also an offer. Only a clause that speaks of this and of no other figure counts. */
  shared?: string;
  /** What another note which stands calls this very amount: "earnest", "commission". A list line with that label does not count. */
  beside?: string[];
  /** It was the deadline of another promise. Only a sentence that promises this thing, with every word of it, by that day counts. */
  due?: true;
}

const A_DATE = /\b(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i;
/** The reader is asked for something: "Please choose one of the stagers by". */
const ASKS_READER = /\b(?:please|let\s+(?:me|us)|(?:can|could|would|will|should|must|may|might)\s+you|you\s+(?:can|could|should|may|might|have\s+to|choose|pick|decide|like|prefer|want|call|meet))\b|^\W*(?:choose|pick|decide|tell|call|meet|reply|answer|confirm)\b/i;
/** Whether these words promise something for a day, and ask nothing of anybody else for it. */
const promises = (words: string) => ![ASKS, DONE_BY, ANOTHERS, TO_DO, ASKS_READER].some((other) => other.test(words.trim()));
/** Up to the next part of its sentence. */
const REST = "[^,;:]*?(?=[,;:]|\\b(?:I|we)\\b|$)";
/** What something is for or about, and what comes when: "the photos for the brochure", "I will call the plumber about the estimate", "I will tell you when". */
const NOT_GIVEN = new RegExp(`(?:([\\p{L}'\u2019-]+)\\s+)?\\b(?:(?:for|about|with|on|from)\\s+(?!(?:me|us|you)\\b)|(?:what|when|who|whether|if|how|why|where|until|before|after|once|because|since)\\s+)${REST}`, "giu");
/** Who something goes to and who is only called: "will reach the stagers by". Not where the promise says the same. */
const REACHED = new RegExp(`\\b(call|phone|ask|remind|thank|pay|meet|visit|reach|to(?=\\s+(?:the|your|our|my|an?|both|two|three)\\b))\\s+${REST}`, "gi");
/** Whether these words promise this very thing, and not one that only has to do with it: "the price of the stagers", "the brochure photos", "the stagers the floor plan". */
function gives(part: string, of: string[], said: string): boolean {
  const other = (word: string) => ownThings(word).some((w) => !of.includes(w) && !/^(?:name|contact|number|couple|pair|copy|ready|complete|together|near|around|\p{L}+(?:ly|ed))$/u.test(w));
  const words = part
    .replace(NOT_GIVEN, (all, word = "") => (of.includes(ownThings(word)[0]) ? all : `${word} `))
    .replace(REACHED, (all, verb: string) => (new RegExp(`\\b${verb}\\b`, "i").test(said) ? all : " "))
    .replace(new RegExp(`([\\p{L}'\u2019-]+)\\s+of\\s+${REST}`, "gu"), (all, word: string) => (other(word) ? word : all));
  // The last word of the thing says what it is: "the brochure photos" are photos, and in "the stagers the floor plan" it only goes to them.
  const last = [...words.matchAll(/(?<![\p{L}'\u2019-])(\p{L}{4,})(?=(?:\s+(\p{Ll}+))?)/gu)].findLast((m) => of.includes(ownThings(m[1])[0]))?.[2] ?? "";
  return !other(last) && !/^(?:the|an?|your|our|my|their)$/.test(last) && of.every((w) => ownThings(words).includes(w));
}
/** Whether the day that stands here is the deadline of this very thing: "I will send you the names of two stagers by". */
function dueOfIt(front: string, behind: string, said: string, of: string[]): boolean {
  // Behind another date a new part begins: "the stagers by January 5, and the form by".
  const near = front.split(A_DATE).at(-1) ?? "";
  // "The stagers come next week, and I will send the form by": each part promises its own thing.
  const parts = (text: string) => text.split(/\band\s+(?=(?:I|we)\s)/).filter((x) => ownThings(x).length);
  const [here, there] = [houseNumbers(front + behind), houseNumbers(said)];
  if (!/\b(?:by|no later than)\s+$/i.test(front) || (here.size && there.size && ![...here].some((n) => there.has(n)))) return false;
  return ownThings(near).length ? gives(parts(near).at(-1)!, of, said) && promises(near) : near === front && !A_DATE.test(behind) && gives(parts(behind)[0] ?? "", of, said) && promises(`${near} ${behind}`);
}

/** The thing is what something else is for, what is sent, or somebody who is only called: "the lamps for the photographer", "I will send you the pictures". */
const ONLY_FOR = /\b(?:for|of|before|after|about|with|until|from)\s+(?:(?:the|your|our|my|a|an)\s+)?$|\b(?:send|email|text|share|upload|post|ready|message|call|tell|ask|remind|pay|contact|write|reply)\b/i;
/** Between a thing and a day, what gives the day to another one: "the photos are booked, and the listing goes live on". */
const ANOTHER_PART = /\b(?:and|but|so|because|since|while|before|after|off|from|until|week|which|why|that|when|then|if)\b/i;
/** What may stand between the photographer or the pictures and their day: "will be there on", "are set for". */
const COMING = /^(?:the|your|our|all|some|will|can|could|going|to|at|on|for|by|over|out|back|there|here|now|still|also|is|are|be|comes?|coming|arrives?|arriving|booked|scheduled|planned|moved|set|confirmed|visits?|takes?|taken|taking|photos?|pictures?|of|old|new|house|home|place|property)$/i;
/**
 * Whether the photographer comes or the pictures are taken on this day, by the words from the photographer or the pictures up to it. What the
 * photographer needs, gets or picks up by then is another matter, and so are pictures that go in the mail.
 */
function comesThen(ahead: string, from: string): boolean {
  const [, word, rest] = /^(\p{L}+)([^]*)$/u.exec(from) ?? [];
  if (!word || /^(?:shoot|session)/i.test(word)) return true;
  const said = (withoutPlaces(rest.replace(/\[[^\]]*\]/g, " ").replace(new RegExp(`^,?\\s+(?!I\\b)${NAME}(?:\\s+${NAME})?`, "u"), "").replace(/^\s+(?:visit|day|appointment|shoot|session)\b/, ""))
    .replace(new RegExp(`\\b(?:at|to)\\s+(?:the|your|our|${NAME}['\u2019]s)\\s+(?:old\\s+|new\\s+)?(?:house|home|property|place|condo|townhouse)\\b|\\bat\\s+\\d{1,2}(?::\\d\\d)?(?:\\s*[ap]\\.?m\\b\\.?)?|\\bin\\s+the\\s+(?:morning|afternoon)\\b`, "gu"), " ")
    .match(/[\p{L}'\u2019]+/gu) ?? []);
  if (!said.every((w) => COMING.test(w))) return false;
  // "Photos: Thursday", "I will book the photographer for Thursday" and "I would like to book you for the photos on Thursday".
  if ((!said.length && !/\p{L}/u.test(ahead)) || (/\bbook(?:ed|ing)?\s+(?:(?:the|a|your|our|you\s+for|listing|for)\s+)*$/i.test(ahead) && /\bfor\s*$/i.test(rest)) || /\bbook\s+you\s+for\s+(?:(?:the|a|listing)\s+)*$/i.test(ahead)) return true;
  const has = (words: RegExp) => said.some((w) => words.test(w));
  return /^photographer/i.test(word) ? has(/^(?:is|are|be|comes?|coming|arriv\w+|visits|moved|booked|scheduled|set|confirmed)$/i) || (has(/^tak/i) && has(/^(?:photo|picture)/i)) : has(/^(?:taken|moved)$/i) || (has(/^(?:is|are|be)$/i) && !has(/^(?:there|here|over|out|back|by)$/i)) || /\btak(?:e|es|ing)\s+(?:(?:the|your|our|some|all|new)\s+)*$/i.test(ahead);
}
/** Whether what stands here in a text is said of the thing itself, by the words in front of it, or without any by the ones behind it. */
function ofIt(text: string, start: number, end: number, c: CorrectedAway): boolean {
  if (!c.of) return true;
  const find = (words: string[], part: string) => words.flatMap((w) => [...part.matchAll(new RegExp(`(?<!\\p{L})${w}s?(?!\\p{L})`, "giu"))].map((m) => m.index));
  const all = text.slice(sentenceStart(text.slice(0, start)), start);
  // "The stager comes the day before the photos, December 30": where another thing that has this day stands there, the photos are not it.
  const cut = all.replace(/\bthe\s+day\s+(?:before|after)\s+[^,;:]+,\s*(?:on\s+)?$/i, "");
  const front = find(c.but ?? [], cut).length && !A_DATE.test(cut) ? cut : all;
  if (c.due && !dueOfIt(front, restOfSentence(text, end), c.said, c.of)) return false;
  const [mine, others] = [find(c.of, front), find(c.but ?? [], front)];
  // "I will call the inspector about the home inspection on": another promise is to call the inspector on this day.
  const called = c.but?.includes("call") && /\bcall\s+(?:\p{L}+\s+){0,2}?(\p{L}+)\s+about\s+(?:\p{L}+\s+){0,4}$/iu.exec(front)?.[1];
  if (called && find(c.but!, called).length) return false;
  if (mine.length || others.length) return Math.max(-1, ...mine) > Math.max(-1, ...others);
  const behind = restOfSentence(text, end);
  const [first, other] = [find(c.of, behind), find(c.but ?? [], behind)].map((at) => Math.min(Infinity, ...at));
  if (first < Infinity || other < Infinity || !c.also) return first < other;
  const [near, next] = [find(c.also, front), find(c.also, behind)].map((at) => at.sort((a, b) => a - b));
  const between = near.length ? front.slice(near.at(-1)) : next.length ? behind.slice(0, next[0]) : null;
  return between !== null && ![ANOTHER_PART, A_DATE].some((x) => x.test(between)) && !ANY_DEADLINE.test(front) && !ONLY_FOR.test(near.length ? front.slice(0, near[0]) : between) && (near.length ? comesThen(front.slice(0, near.at(-1)), between) : comesThen(between, behind.slice(next[0]).split(/[,;]/)[0].split(ANOTHER_PART)[0]));
}

/** What her correction of one sentence took out of it. The days need the day it is read on. */
export function correctedAway(before: string, statement: string, today: string): CorrectedAway[] {
  const said = `${before} ${statement}`;
  const [was, is] = [before, statement].map((t) => new Map((saidDays(t, today) ?? []).map((d) => [d.day, d])));
  const [gone, come] = [[...was.keys()].filter((d) => !is.has(d)), [...is.keys()].filter((d) => !was.has(d))];
  return [...[...takenOut(before, statement)].map(([amount, now]) => ({ was: amount, now, said })), ...gone.map((day) => ({ was: day, now: gone.length === 1 && come.length === 1 ? longDay(come[0]) : null, said }))];
}

/** Two things that have one day: "The inspection and the appraisal are both on". */
const TWO_ON = /\band\s+(?:the\s+)?\p{Ll}[^.;,]*\b(?:are|were|will(?:\s+both)?\s+be)\s+(?:both\s+)?(?:now\s+)?(?:(?:set|scheduled|booked|planned)\s+)?(?:on|for)\s+$/u;
/** What stands in both lists and less often in the newer one, where that one has something the older one had not. */
export function lessOften<T>(was: T[], is: T[], fresh = false, same = (a: T, b: T) => a === b): T[] {
  const times = (all: T[], x: T) => all.filter((y) => same(x, y)).length;
  return fresh || is.some((x) => times(is, x) > times(was, x)) ? [...new Set(was)].filter((x) => times(is, x) > 0 && times(was, x) > times(is, x)) : [];
}
/** An amount or a day that one sentence gave to two things and the newer one gives to one of them only: the roof credit changed, and the earnest money is still $10,000. Nobody can tell which of the two a text means, so nothing is struck by it. */
export function namedLess(before: string, statement: string, today: string): CorrectedAway[] {
  const said = `${before} ${statement}`;
  const [had, has] = [before, statement].map((t) => [...withoutLeftAmount(t).matchAll(TYPED)].map((m) => worth(m[0])));
  const [on, now] = [before, statement].map((t) => (saidDays(t, today) ?? []).flatMap((d) => (TWO_ON.test(t.slice(0, d.start)) ? [d.day, d.day] : [d.day])));
  return [...lessOften(had, has, has.length < had.length && typedSmall(before, statement).some((n) => !had.includes(n))), ...lessOften(on, now)].map((was) => ({ was, now: null, said }));
}

/** Whether a draft gives this amount to another house: "9 Oak Street is listed at $600,000". Beside a list price without an address it may be the client's own. */
function priceElsewhere(text: string, start: number, end: number, said: string): boolean {
  const budget = LIMIT.test(said) && !LISTED.test(said);
  if (priceOfHouse(text, start, end)) return (budget || housesIn(said).length > 0) && ofAnotherHouse(text, start, end, said, false);
  // "Our tour of 9 Oak Street is on Tuesday. It is listed at $600,000." A house that is listed is no budget.
  const from = sentenceStart(text.slice(0, start));
  if (!budget || housesIn(said).length || !/^\s*It(?:\s+is|['\u2019]s)\s+(?:now\s+|currently\s+)?(?:listed|priced)\s+(?:at|for)\s+$/.test(text.slice(from, start)) || /\n\s*$/.test(text.slice(0, from))) return false;
  const before = text.slice(0, from).trimEnd();
  return housesIn(before.slice(sentenceStart(before.slice(0, -1)))).length === 1;
}

interface House {
  number: string;
  /** Every word of its street. */
  words: string[];
}
/** The houses a sentence names with their number, "12 Fern Street", each with all the words of its street. */
const numbered = (text: string): House[] => housesIn(text).flatMap((h) => {
  const words = h.number && new RegExp(`(?<!\\d)${h.number}\\s+((?:\\p{Lu}[\\p{L}'\u2019-]*\\s*)+)`, "u").exec(text.slice(0, h.end))?.[1].trim().split(/\s+/).filter((w) => !new RegExp(`^${STREET}$`).test(w));
  return words && words.length ? [{ number: h.number as string, words }] : [];
});
/** The houses that other notes give this amount, each note one house and no other amount: "The list price of 12 Fern Street is $629,000". None of them is a house of the change itself, and a change that names no house has none. */
export function sameElsewhere(c: CorrectedAway, notes: string[]): House[] {
  const own = numbered(c.said);
  if (typeof c.was !== "number" || !own.length) return [];
  return notes.flatMap((n) => {
    const [house, second] = numbered(n);
    const all = amounts(n);
    return house && !second && all.size === 1 && all.has(c.was as number) && !own.some((h) => h.number === house.number || h.words.some((w) => house.words.includes(w))) ? [house] : [];
  });
}
/** Whether the sentence around an amount names only such a house, and no word of the street the change is about. */
function atOneOf(text: string, at: number, c: CorrectedAway): boolean {
  if (!c.houses?.length) return false;
  const sentence = sentenceAt(text, at);
  const [here, any] = [numbered(sentence), housesIn(sentence)];
  return here.length > 0 && here.length === any.length && here.every((h) => c.houses!.some((x) => x.number === h.number && x.words.some((w) => h.words.includes(w)))) && !numbered(c.said).some((h) => h.words.some((w) => new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, "u").test(sentence)));
}

/** Whether a text itself says that this amount is the older one. */
const leftIn = (text: string, at: number) => [...text.matchAll(LEFT_AMOUNT)].some((m) => at > m.index && at < m.index + m[0].length);

const ONE_FIGURE: Record<string, RegExp> = { list: /\b(?:list(?:ed|ing|s)?|asking|priced?)\b/i, budget: /\b(?:budget|ceiling|afford|spend)\b/i, offer: /\boffer(?:s|ed|ing)?\b/i };
/** Whether a clause speaks of this kind of figure and of nothing else that has a price. */
const ofOneFigure = (clause: string, kind: string) => !!ONE_FIGURE[kind]?.test(clause) && !Object.entries(ONE_FIGURE).some(([other, says]) => other !== kind && says.test(clause)) && !/\b(?:counter|floor|lowest|apprais|sold|paid|below|least|less|loan|owe|payoff)\w*/i.test(clause);

/** The words by which a sentence gives this amount to what is surely another figure than the changed one: "earnest" in "The earnest money is $10,000". */
export const besideIn = (sentence: string, c: CorrectedAway): string[] => whereNamed(sentence, c).filter((x) => x.another).flatMap((x) => {
  const clause = clauseAt(sentence, x.start, x.end);
  return KINDS.flatMap(([here, there]) => (there.test(c.said) ? [] : here.exec(clause)?.[0] ?? []));
});
/** Whether an amount stands behind a label that names what another note gives it to: "Earnest money: $10,000". A label that also names the changed figure says nothing for certain. */
function labelledBeside(text: string, at: number, c: CorrectedAway): boolean {
  const label = c.beside?.length ? /(?:^|\n)[^\S\n]*(?:[-*\u2022]|\d+[.)])?([^\n:.!?]*):[^\S\n]*$/.exec(text.slice(0, at))?.[1] : undefined;
  if (!label || KINDS.some(([here, there]) => here.test(label) && there.test(c.said))) return false;
  const name = label.split(CLAUSE)[0];
  return KINDS.some(([here]) => here.test(name) && c.beside!.some((word) => here.test(word)));
}

/** Those of them that a text still holds. is: as the text writes it. */
export function stillThere(text: string, away: CorrectedAway[] | undefined): (CorrectedAway & { is: string })[] {
  return (away ?? []).flatMap((c) => {
    const found = typeof c.was === "string" ? (c.was.length === 4 ? bareYears(text).filter((y) => y.year === c.was).map((y) => [y.start, y.year] as const) : [...text.matchAll(dayForm(c.was))].map((m) => [m.index, m[0]] as const)).find(([at, is]) => ofIt(text, at, at + is.length, c))?.[1] : [...text.matchAll(TYPED)].find((m) => worth(m[0]) === c.was && !leftIn(text, m.index) && !atOneOf(text, m.index, c) && (!c.shared || ofOneFigure(clauseAt(text, m.index, m.index + m[0].length), c.shared)) && !anotherFigure(clauseAt(text, m.index, m.index + m[0].length), c.said) && !labelledBeside(text, m.index, c) && !(c.noted && priceElsewhere(text, m.index, m.index + m[0].length, c.said)))?.[0];
    return found ? [{ ...c, is: found }] : [];
  });
}

/** Every place where a text names this amount or day. another: its clause surely speaks of another figure than the corrected sentence. */
export function whereNamed(text: string, c: CorrectedAway): { start: number; end: number; another: boolean }[] {
  const found = typeof c.was === "string" ? [...text.matchAll(dayForm(c.was))] : [...text.matchAll(TYPED)].filter((m) => worth(m[0]) === c.was);
  return found.map((m) => ({ start: m.index, end: m.index + m[0].length, another: typeof c.was === "number" && anotherFigure(clauseAt(text, m.index, m.index + m[0].length), c.said) }));
}

/** Whether a text names one of these amounts or days at all. */
export function namesGone(text: string, away: CorrectedAway[]): boolean {
  return away.some((c) => (typeof c.was === "string" ? dayForm(c.was).test(text) : [...text.matchAll(TYPED)].some((m) => worth(m[0]) === c.was)));
}

/** A text for the draft writer: what is struck gives way to what stands in its place, or to a gap to fill in. */
export const asItStands = (parts: AmountPart[]): string => parts.map((p) => (p.now === "" ? `[ADD: the ${/[a-z]{3}|\//i.test(p.text) ? "day" : "amount"}]` : p.now ?? p.text)).join("");
