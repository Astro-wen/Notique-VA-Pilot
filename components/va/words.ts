/* What the VA's screens read out of a text: the sentence behind a note,
   the title for a ticket, and which lines of a first draft are still to fill in. Pure functions. */
export { titleFrom } from "@/lib/server/work";
export { wantedText } from "@/lib/client/format";
import { daysInDoubt, laterDays, numbersLeftOut, onlyThey, phonesIn } from "@/lib/server/certain";
import { saidDays, STREET_NEXT } from "@/lib/client/figures";
import { ENGLISH, guessedIn } from "@/lib/client/guessed";
import { NAME_MAX, namedAs } from "@/lib/client/finished";
import { dayText, missesDay } from "@/lib/client/format";
import { OPEN_WORK } from "@/lib/tickets";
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
  const amounts = Array.from(note.matchAll(MONEY)).map(worth);
  const shown: T[] = [];
  for (const ev of evidence) {
    const before = shown.map((s) => s.quote).join("\n");
    const adds = held(said, ev.quote, before) > 0 || names.some((n) => holdsWord(ev.quote, n) && !holdsWord(before, n)) || amounts.some((a) => saysAmount(ev.quote, a, []) && !saysAmount(before, a, [])) || noteTimes(note).some((t) => clockTimes(ev.quote).some((q) => sameTime(t, q)));
    if (!shown.length || adds || sentences(ev.quote).some((s) => held(said, s) >= ENOUGH)) shown.push(ev);
  }
  return shown;
}

/* ---------- Which notes are clear ---------- */

/** A word that is only right on the day it was said. */
const RELATIVE = /\b(?:tomorrow|tonight|today|yesterday|this (?:morning|afternoon|evening|weekend)|next (?:week|weekend))\b/i;

/** The first such word in a text, as it is written there. Null when it has none. */
export const relativeDay = (text: string): string | null => text.match(RELATIVE)?.[0] ?? null;

/** "Next Friday" as it stands in the middle of a sentence. */
const inside = (words: string) => words[0].toLowerCase() + words.slice(1);

/** Without accents, and with one kind of apostrophe: "José" is typed "Jose", and "O’Brien" is O'Brien. */
const bareLetters = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
const bareName = (word: string) => bareLetters(word).replace(/'s?$/i, "").toLowerCase();
/** Whether a text has this word, also as "Biscuit's" or "the Novaks". */
const holdsWord = (text: string, word: string) => (bareLetters(text).match(/\p{L}[\p{L}'-]*/gu) ?? []).map(bareName).some((w) => w === word || w === `${word}s` || `${w}s` === word || `${w}es` === word);

/** The words of a text that start with a capital inside a sentence, where only a name does. */
function capitals(text: string): string[] {
  return Array.from(text.normalize("NFC").matchAll(/(?<=[\p{L}\d,'’)]\s+)\p{Lu}(?:\p{Ll}|['’]\p{Lu})[\p{L}'’-]*/gu)).map((m) => bareName(m[0]));
}

const NO_PERSON = new RegExp(`^(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|Mrs?\\.?|Ms\\.?|Dr\\.?|Unit|I)$`);
const STREET = /^(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Ct|Court|Ln|Lane|Dr|Drive|Pl|Place|Way|Ter|Terrace|Cir|Circle|Pkwy|Hwy)$/;

/** A word that begins a sentence and is no part of the name behind it: "Both Tom and Karen", "Buyer Tom". */
const OPENS = /^(?:an?|as|at|by|he|i|if|in|is|it|its|my|no|of|on|or|so|to|we|both|since|until|because|should|earlier|later|today|yesterday|tomorrow|confirmed|buyers?|sellers?|clients?|agents?|owners?|lenders?|inspectors?|co|please|send|call|ask|tell|email|text|wants?|likes?|listed|unit|homes?|houses?)$/i;
const isOpening = (word: string) => OPENS.test(word) || COMMON.has(word.toLowerCase());
/** One word of a name: O'Brien, D'Amico, Ka'auwai, Núñez, but Karen of "Karen's" and He of "He'll". */
const NAME_WORD = "\\p{Lu}(?:[\\p{L}-]|['’](?!(?:s|ll|d|re|ve|t|m)(?!\\p{L}))(?=\\p{L}))*";
const NAME = new RegExp(`${NAME_WORD}(?:(?:(?<=(?<!\\p{L})(?:Mr|Mrs|Ms|Dr|\\p{Lu}))\\.)?\\s+(?:(?:de|del|la|las|los|van|der|den|von|di|da|dos|(?<=\\bBank\\s+)of)\\s+)*${NAME_WORD})*`, "gu");

/** The people and pets a note names: the words of each name, and the whole name as it stands there. `known` has the words that are names: the first word of a sentence stands alone as one only when it is there. */
function peopleIn(text: string, known: Set<string>): { words: string[]; name: string }[] {
  const found: { words: string[]; name: string }[] = [];
  const note = text.normalize("NFC");
  for (const m of note.matchAll(NAME)) {
    const before = note.slice(0, m.index);
    const all = m[0].split(/\s+/);
    const the = /\bthe\s+$/i.test(before) || (all.length > 1 && all[0] === "The");
    const run = the && all[0] === "The" ? all.slice(1) : all;
    // A street, a house with its number, a town and "the Zuni house" are places. "The Webbs" are people.
    if (run.some((w) => STREET.test(w)) || /\d\s+$/.test(before) || /\b(?:in|near)\s+$/i.test(before) || (the && !/s$/.test(m[0]))) continue;
    const starts = /(?:^|[.!?:;]\s+|["“(])$/.test(before);
    // "June Pike", but "in June Walt moves".
    const June = run.length > 1 && /^(?:April|May|June|August|Jan)$/.test(run[0]) && !/\b(?:in|by|of|since|until|before|after|early|late|mid|this|next|last)[\s-]+$/i.test(before);
    const of = run.filter((w, i) => (!NO_PERSON.test(w) || (June && i === 0)) && !(starts && i === 0 && !known.has(bareName(w)) && (run.length === 1 || isOpening(w))));
    const words = of.filter((w) => !/^\p{Lu}+\.?$/u.test(w) && /^\p{Lu}/u.test(w) && !(starts && w === run[0] && isOpening(w))).map(bareName);
    if (words.length) found.push({ words, name: of.join(" ") });
  }
  return found;
}

/** What a note is checked against: its own people, who need no quote, and every line of the conversation, which tells what is a name. */
export interface NoteContext {
  /** The User's and the client's names. */
  own: string[];
  /** The transcript, and the names of its speakers. */
  lines: { speaker: string; text: string }[];
  /** The day of the conversation, where it is known. */
  said?: string;
  /** Who a speaker is, where the VA gave the name: "Speaker A" is Tom. */
  names?: Record<string, string>;
}

const NOBODY: NoteContext = { own: [], lines: [] };

/** The words that are names in this conversation. */
const namesOf = (context: NoteContext) => new Set([...context.lines.flatMap((l) => capitals(l.text)), ...context.lines.flatMap((l) => `${l.speaker} ${context.names?.[l.speaker] ?? ""}`.trim().split(/\s+/).map(bareName))]);

/** Tells of a sentence whether it has a name, an amount or a time of the note. */
function carrying(note: string, context: NoteContext): (sentence: string) => boolean {
  const own = new Set(context.own.flatMap((name) => name.split(/\s+/).map(bareName)));
  const names = peopleIn(note, namesOf(context)).flatMap((p) => p.words).filter((w) => !own.has(w));
  const amounts = Array.from(note.matchAll(MONEY)).map(worth);
  const times = noteTimes(note);
  const talk = context.lines.map((l) => l.text);
  return (s) => names.some((n) => holdsWord(s, n)) || amounts.some((a) => saysAmount(s, a, talk)) || clockTimes(s).some((q) => times.some((t) => sameTime(t, q)));
}

/** A comma behind an amount is no part of it: "$615,000, not a penny less". */
const MONEY = /\$\s?(\d+(?:,\d{3})*(?:\.\d+)?)\s?(k|m|thousand|million)?\b(?!,?\d)/gi;
const NUMBER = /(?<![\d.,])(\d+(?:,\d{3})*(?:\.\d+)?)\s?(k|m|thousand|million)?\b(?!,?\d|\s?(?:%|percent\b))/gi;
const worth = (m: RegExpMatchArray) => Math.round(Number(m[1].replace(/,/g, "")) * (/^k|^t/i.test(m[2] ?? "") ? 1000 : /^m/i.test(m[2] ?? "") ? 1000000 : 1));

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** A number and where it stands. `part`: "nine and a quarter", which is $925,000 or $9,250,000. */
type Told = { n: number; at: number; end: number; part?: boolean };
/** The numbers a text says in words: "five sixty", "three hundred eighty", "one point two million", "a million two". */
function spoken(text: string): Told[] {
  const found: Told[] = [];
  const run = new RegExp(`\\b(?:a[\\s-]+(?=hundred|thousand|million)|${SMALL.join("\\b|")}\\b|${TENS.join("\\b|")}\\b)(?:[\\s-]*\\b(?:and\\s+(?=${[...SMALL, ...TENS].join("|")})|oh|point|hundred|thousand|grand|million|${[...SMALL, ...TENS].join("|")})\\b)*`, "gi");
  for (const m of text.matchAll(run)) {
    let [total, now, last] = [0, "", ""];
    for (const word of m[0].toLowerCase().split(/[\s-]+/)) {
      const [small, ten] = [SMALL.indexOf(word), TENS.indexOf(word)];
      if (word === "hundred") now = String(Number(now || 1) * 100);
      else if (/^(?:thousand|grand|million)$/.test(word)) [total, now] = [total + Number(now || 1) * (word === "million" ? 1000000 : 1000), ""];
      else if (word === "point") now += ".";
      else if (word === "oh") now += "0";
      else if (small < 0 && ten < 0) continue;
      else {
        const n = small < 0 ? (ten + 2) * 10 : small;
        // "Sixty two" and "five hundred sixty" go together, "five sixty" stands side by side.
        if (now && !now.includes(".") && (last === "hundred" || (TENS.includes(last) && n < 10))) now = String(Number(now) + n);
        else now += `${/^\d{3}$/.test(now) ? "." : ""}${n}`;
      }
      last = word;
    }
    const values = [total + Number(now || 0), ...(total >= 1000000 && now ? [total + Number(now) * 1000, total + Number(now) * 100000] : [])];
    found.push(...values.filter(Number.isFinite).map((n) => ({ n, at: m.index, end: m.index + m[0].length })));
  }
  return found;
}
/** "61万5" is 615,000. */
const inWan = (text: string) => [...text.matchAll(/(\d+(?:\.\d+)?)\s?万\s?(\d(?!\d))?/g)].map((m) => Math.round(Number(m[1]) * 10000 + Number(m[2] ?? 0) * 1000));

const PART: Record<string, number> = { half: 0.5, quarter: 0.25, quarters: 0.75 };
const SCALE = (word = "") => (/^m/i.test(word) ? 1000000 : /^t/i.test(word) ? 1000 : 1);
/** "Nine and a quarter", "two and a half million", "a million and a half", "half a million". */
function inParts(text: string): Told[] {
  const part = "and\\s+(?:a\\s+(half|quarter)|three\\s+(quarters))\\b";
  const number = `(?<!(?:${TENS.join("|")}|hundred)[\\s-]+|[\\d.,])\\b(an?|${SMALL.slice(1).join("|")}|\\d{1,3})`;
  const read = (word: string) => (/^an?$/i.test(word) ? 1 : SMALL.indexOf(word.toLowerCase()) + 1 ? SMALL.indexOf(word.toLowerCase()) : Number(word));
  const place = (m: RegExpMatchArray) => ({ at: m.index!, end: m.index! + m[0].length });
  return [
    ...Array.from(text.matchAll(new RegExp(`${number}\\s+${part}(?:\\s+(thousand|million)\\b)?`, "gi"))).flatMap((m) => (/^an?$/i.test(m[1]) ? [] : [{ n: (read(m[1]) + PART[(m[2] ?? m[3]).toLowerCase()]) * SCALE(m[4]), part: !m[4], ...place(m) }])),
    ...Array.from(text.matchAll(new RegExp(`${number}\\s+million\\s+${part}`, "gi"))).map((m) => ({ n: (read(m[1]) + PART[(m[2] ?? m[3]).toLowerCase()]) * 1000000, ...place(m) })),
    ...Array.from(text.matchAll(/(?<!\band\s+a\s+)\b(?:(half)|(quarter)|three\s+(quarters))\s+(?:of\s+)?(?:a\s+)?million\b/gi)).map((m) => ({ n: PART[(m[1] ?? m[2] ?? m[3]).toLowerCase()] * 1000000, ...place(m) })),
  ];
}

/** What can stand behind a price said short. Any other word is what was counted: "two and a half baths", "1,800 square feet". */
const BEHIND_PRICE = /^[\s-]*(?:$|[^\s\p{L}\d'’%°#/-]|[-–—]{1,2}(?=\s|$|\d)|\p{Lu}|(?:a(?!\s+(?:month|week|year|day|night|foot|head|person|piece|square)\b)|grand|and|or|to|through|for|on|in|at|if|as|is|was|but|not|now|then|than|so|with|without|we|you|i|he|she|they|it|that|this|which|who|when|while|where|what|how|because|since|until|by|from|before|after|here|there|last|would|should|could|can|will|might|may|must|does|did|has|had|have|are|were|be|been|works?|feels?|sounds?|seems?|firm|max|maximum|tops|total|even|flat|list|asking|minimum|cash|net|plus|minus|instead|rather|maybe|probably|about|right|still|also|too|again|though|although|only|just|well|ok|okay|please|yeah|yes|no|all|start|price|limit|range|today|over|under|down)(?![\p{L}'’]))/u;
/** "Unit 512" and "$620" are whole as they stand. */
const NO_PRICE = /(?:\$\s?|#\s?|\b(?:unit|apt|apartment|suite|room|number|lot|box|code|route|highway|hwy|page|building|channel|extension|ext|area)\.?\s+)$/i;
/** "The rate is six and a half". */
const A_RATE = /\b(?:rate|interest|percent|commission|points?|apr)\b/i;
const TIME_OF_DAY = /^\s*(?:[ap]\.?\s?m\b|o['’]?clock|sharp\b|in\s+the\s+(?:morning|afternoon|evening)|tonight\b|tomorrow\b|(?:on\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day)/i;
/** "List it at five thirty" is a price, "come at five thirty" is an hour. */
const PRICED = /\b(?:list(?:ed)?|listing\s+(?:it|this|that)|pric(?:e|ed|ing)|sell(?:s|ing)?|sold|valued?|apprais\w+|sheet|stay(?:s|ing)?|settled?|offered)(?:\s+(?!(?:is|are|was|due|come|call|meet|and|or)\b)[\p{L}'’]+){0,2}\s+(?:at|around|about)\s+$/iu;
/** What is done at an hour: "come around five thirty". */
const DONE_AT = /\b(?:come|comes|coming|came|meet(?:s|ing)?|be\s+(?:there|here|home|back)|see\s+(?:you|it|them)|call|drop\s+by|drops?|stop|swing|pick|tours?|showings?|visits?|starts?|starting|opens?|open\s+house|photos?|photographer|due|appointment|inspection|inspector|walkthrough|arrives?|leaves?|leaving|ready|finish(?:es)?|done|answer|sign|signing|closing|expires?)\b/i;
/** Whether a short number is an hour where it stands. */
function isHour(n: number, before: string, after: string): boolean {
  const minutes = n % 100;
  if (!Number.isInteger(n) || n < 100 || n > 1259 || minutes > 59 || minutes % 5) return false;
  return TIME_OF_DAY.test(after) || /\b(?:by|until|till|before|after)\s+$/i.test(before) || (/\b(?:at|around|about)\s+$/i.test(before) && !PRICED.test(before) && DONE_AT.test(before.split(/[.!?]\s/).at(-1)!));
}

/**
 * Whether a text says an amount, also as people say it: "562", "562k" and "five sixty two" are $562,000, "1.2" is $1,200,000. A number
 * below a hundred, "twenty", is $20,000 only where the talk says that amount in full. A number that counts something else is no price.
 */
function saysAmount(whole: string, amount: number, talk: string[]): boolean {
  // The digits of a phone number and "562 Juniper Court" are no amounts.
  const text = whole.replace(/(?:\(\d{3}\)\s?|\b\d{3}[-. ])?\b\d{3}[-. ]\d{4}\b/g, (m) => "_".repeat(m.length)).replace(/(?<=\d)-?ish\b/gi, (m) => " ".repeat(m.length)).replace(new RegExp(`\\b\\d+(?=${STREET_NEXT})`, "g"), (m) => "_".repeat(m.length));
  if ([...Array.from(text.matchAll(NUMBER)).map(worth), ...inWan(text), ...Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s?mil\b/gi)).flatMap((m) => [Math.round(Number(m[1]) * 1000), Math.round(Number(m[1]) * 1000000)])].includes(amount)) return true;
  const parts = inParts(text);
  const told: Told[] = [
    ...parts,
    // The two of "two and a half" is no number of its own.
    ...[...Array.from(text.matchAll(NUMBER)).flatMap((m) => (m[2] ? [] : [{ n: Number(m[1].replace(/,/g, "")), at: m.index, end: m.index + m[0].length }])), ...spoken(text)].filter((t) => !parts.some((p) => t.at < p.end && t.end > p.at)),
  ];
  const full = () => talk.some((line) => Array.from(line.matchAll(NUMBER)).some((m) => worth(m) === amount));
  return told.some(({ n, at, end, part }) => {
    const [before, after] = [text.slice(0, at), text.slice(end)];
    if (isHour(n, before, after)) return false;
    if (n === amount) return true;
    const [thousands, millions] = [Math.round(n * 1000) === amount, Math.round(n * 1000000) === amount];
    const short = (thousands && n >= 100 && n < 1000) || (millions && n < 100 && !Number.isInteger(n)) || (part && Math.round(n * 100000) === amount) || (((thousands && n >= 10 && n < 1000) || (millions && n < 100)) && full());
    if (!short || NO_PRICE.test(before) || !BEHIND_PRICE.test(after)) return false;
    return n >= 100 || Number.isInteger(n) || !A_RATE.test(`${before.split(/[.!?]\s/).at(-1)} ${after.split(/[.!?](?:\s|$)/)[0]}`);
  });
}
/** The amounts of a text written with "grand", and the first one of a range that has its thousand or million only at the end: "5 grand", "$600-650k". */
function inGrand(whole: string): number[] {
  const text = whole.replace(new RegExp(`\\b\\d+(?=${STREET_NEXT})`, "g"), (m) => "_".repeat(m.length));
  const grand = [...text.matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)[\s-]*[Gg]rand\b(?!\s+(?:\p{Lu}\p{Ll}|piano|child|kid|son|daughter|opening))/gu)].map((m) => Number(m[1]) * 1000);
  const ranges = [...text.matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)\s*(?:to|[-–—]|(?<=\bbetween\s+\$?[\d.]+\s+)and)\s*\$?(\d+(?:\.\d+)?)\s?(k|m|thousand|grand|million)\b/gi)];
  return [...grand, ...ranges.filter((m) => Number(m[1]) < Number(m[2])).map((m) => Number(m[1]) * (/^m/i.test(m[3]) ? 1000000 : 1000))].map(Math.round);
}
/** A number said in a way that is not read here: "六十一万", and "seiscientos mil". */
const NOT_READ = /\b(?:(?:dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|veinte|(?:tre|cuare|cincue|sese|sete|oche|nove)nta)\s+mil|millones|cien|\p{L}*cient[oa]s?|quinient[oa]s)\b|millón|[〇零一二两三四五六七八九十百]\s?[万千百]/iu;
/** A talk in another language of our alphabet. */
const OTHER_WORDS = /\b(?:el|la|los|las|es|una?|que|con|por|para|le|les|est|et|und|der|ist|n[aã]o|uma?)\b/i;
/** Letters of another alphabet, in which names and hours are written another way. */
const OTHER_LETTERS = /(?![\p{Script=Latin}ªº])\p{L}/u;

type Clock = { hour: number; minute: number; half: string | null };
const HOURS = "one two three four five six seven eight nine ten eleven twelve".split(" ");
const sameTime = (a: Clock, b: Clock) => a.hour === b.hour && a.minute === b.minute && (!a.half || !b.half || a.half === b.half);
const NOON = (text: string): Clock[] => [...(/\bnoon\b/i.test(text) ? [{ hour: 12, minute: 0, half: "p" }] : []), ...(/\bmidnight\b/i.test(text) ? [{ hour: 12, minute: 0, half: "a" }] : [])];
/** The clock times a note gives. */
function noteTimes(note: string): Clock[] {
  return [...NOON(note), ...Array.from(note.matchAll(/(?<![\d$.,/:])(\d{1,2})(?::(\d{2})(?:\s?([ap])\.?m\b)?|\s?([ap])\.?m\b)/gi)).map((m) => ({ hour: Number(m[1]), minute: Number(m[2] ?? 0), half: (m[3] ?? m[4])?.toLowerCase() ?? null }))];
}
/** "Ten thirty", "half past ten", "a quarter to ten". */
function inWords(quote: string): Clock[] {
  const hour = `(${HOURS.join("|")}|\\d{1,2})\\b`;
  const at = (h: string, minute: number, less = 0): Clock => ({ hour: ((HOURS.indexOf(h.toLowerCase()) + 1 || Number(h)) + 11 - less) % 12 + 1, minute, half: null });
  const MINUTES: Record<string, number> = { fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
  return [
    ...Array.from(quote.matchAll(new RegExp(`\\b${hour}[\\s-]+(fifteen|twenty|thirty|forty|fifty)(?:[\\s-]+(five))?\\b(?!\\s+(?:dollars?|bucks|grand|thousand|hundred|percent|years?|months?|weeks?|days?|minutes?|people|feet|square)\\b)`, "gi"))).map((m) => at(m[1], MINUTES[m[2].toLowerCase()] + (m[3] ? 5 : 0))),
    ...Array.from(quote.matchAll(new RegExp(`\\b(half|quarter)\\s+(past|after|to|till|before|of)\\s+${hour}`, "gi"))).map((m) => (m[1].toLowerCase() === "half" ? at(m[3], 30) : /past|after/i.test(m[2]) ? at(m[3], 15) : at(m[3], 45, 1))),
  ];
}
/** The times people say: "10 AM", "10ish?", "10 it is", "after four". A number of anything else is no time. */
function clockTimes(quote: string): Clock[] {
  const text = quote.replace(new RegExp(`\\b(?:${HOURS.join("|")})\\b`, "gi"), (w) => String(HOURS.indexOf(w.toLowerCase()) + 1));
  const said = [...NOON(text), ...inWords(quote)];
  for (const m of text.matchAll(/(?<![\d$.,/:])(\d{1,2})(?::(\d{2}))?(?:\s?([ap])\.?\s?m\b\.?|\s?(ish\b|o['’]?clock\b))?(?![\d/%:]|[.,]\d)/gi)) {
    const [before, after] = [text.slice(0, m.index), text.slice(m.index + m[0].length)];
    const plainly = m[2] || m[3] || m[4];
    const meant = /\b(?:at|by|around|after|before|until|till|from|between)\s+$/i.test(before) && !/^\s*(?:k\b|percent|minutes?|min\b|hours?|days?|weeks?|months?|years?|homes?|houses?|people)/i.test(after);
    const agreed = /^\s*(?:it is\b|works\b|is (?:fine|good|perfect)\b|[?!.]|$)/i.test(after) && !new RegExp(`${MONTH}\\s+$`).test(before);
    // "Five on Tuesday it is", "from 1 to 3 in the afternoon".
    const beside = /^\s+(?:on\s|in\s+the\s+(?:morning|afternoon|evening)|tomorrow\b|today\b|tonight\b|sharp\b|to\s+\d)/i.test(after) || (/\d\s*(?:to|[-–])\s*$/i.test(before) && /^\s*(?:[,.]|$|in\s+the\s|on\s)/.test(after));
    if (plainly || meant || agreed || beside) said.push({ hour: Number(m[1]), minute: Number(m[2] ?? 0), half: m[3]?.toLowerCase() ?? null });
  }
  return said;
}

/** A day that two people can take for two dates. */
const WHICH_DAY = /\bnext\s+(?:weekend|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?)\b/i;
const FULL_DATE = new RegExp(`\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}/\\d{1,2}\\b`);
/** The date of such a day behind it, "next Friday at noon, January 8", or in front of it, "January 8 (next Friday)". */
const A_DATE = `(?:${FULL_DATE.source}|\\b20\\d{2}-\\d{2}-\\d{2}\\b|\\bthe\\s+\\d{1,2}(?:st|nd|rd|th)\\b)`;
const WEEKDAY_WORD = "(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\\b";
const HOUR = `(?:noon\\b|midnight\\b|(?:${HOURS.join("|")})\\b|\\d{1,2}(?::\\d{2})?(?:\\s?[ap]\\.?m\\b\\.?)?)(?:\\s+o['’]clock)?`;
/** What can stand between the day and its date and belongs to the same day: a part of it, its hours, a place up to the comma. */
const SAME_DAY = `(?:${[
  ",?\\s+(?:in\\s+the\\s+)?(?:morning|afternoon|evening|night)\\b",
  `,?\\s+(?:at|by|around|about|from|before|after|between|until|till|to|and|or)\\s+${HOUR}`,
  `,?\\s+${HOUR}(?=\\s?[-–])`,
  `\\s?[-–]\\s?${HOUR}`,
  "\\s+(?:(?:Pacific|Mountain|Central|Eastern)(?:\\s+time)?|[PMCE][SD]?T)\\b",
  `,?\\s+(?:at|in|with)\\s+(?:(?!(?:and|or|but|then|so|if|until|before|after)\\b|${WEEKDAY_WORD})[\\w'’#&-]+(?:\\s+|(?=,))){1,6}(?=,)`,
].join("|")})*[\\s,(]*`;
const AND_DAY = "\\s*(?:and|or|to|through|&|[-–])\\s*";
const DATED_AFTER = new RegExp(`^${SAME_DAY}(?:(?:which|that)\\s+is\\s+)?(?:on\\s+)?${A_DATE}`, "i");
/** "next Saturday and Sunday, January 9 and 10": two days with two dates. */
const BOTH_DATED = new RegExp(`^${AND_DAY}(?:next\\s+)?${WEEKDAY_WORD}${SAME_DAY}(?:on\\s+)?${A_DATE}${AND_DAY}(?:the\\s+)?(?:${MONTH}\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\s?[ap]\\.?m\\b|:)`, "i");
const DATED_BEFORE = new RegExp(`${A_DATE}(?:${AND_DAY}\\d{1,2})?(?:,?\\s+20\\d{2})?[\\s,(]*(?:(?:which|that)\\s+is\\s+)?$`, "i");

/** Every "next Friday" and "next weekend" of a text that has no date beside it, as it stands inside a sentence. Read a week later it is another day. */
const undatedAll = (text: string): string[] =>
  [...text.matchAll(new RegExp(WHICH_DAY.source, "gi"))]
    .filter((m) => {
      const after = text.slice(m.index + m[0].length);
      return !DATED_AFTER.test(after) && !BOTH_DATED.test(after) && !DATED_BEFORE.test(text.slice(0, m.index));
    })
    .map((m) => inside(m[0]));
export const undatedNext = (text: string): string | null => undatedAll(text)[0] ?? null;

/** "Tonight, Thursday, December 24": the date stands beside the word. */
const PASSING_DATED = new RegExp(`^${SAME_DAY}(?:(?:which|that)\\s+is\\s+)?(?:on\\s+)?(?:${WEEKDAY_WORD}[\\s,]*)?${A_DATE}`, "i");
/** "Tomorrow" and its like. "Next weekend" can have its date beside it, so it is looked at with "next Friday". */
const passingWord = (text: string): string | null => {
  const word = [...text.matchAll(new RegExp(RELATIVE.source, "gi"))].find((m) => {
    const [before, after] = [text.slice(0, m.index), text.slice(m.index + m[0].length)];
    return !/^next\s+weekend$/i.test(m[0]) && !PASSING_DATED.test(after) && !(DATED_BEFORE.test(before) && /^\s*(?:[),.;]|$)/.test(after));
  });
  return word ? inside(word[0]) : null;
};

/** What a note asks to have a day written for: "tomorrow", "next Friday". */
export const dayMissing = (statement: string): string | null => passingWord(statement) ?? undatedNext(statement);
export const writeTheDay = (words: string) => `Write the day in place of "${words}".`;

const WEEKDAYS = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
/** The word of the summary that is wrong on another day. "Next Friday" waits while a question about that day is still open among the notes. */
export function passingIn(summary: string, notes: Pick<Fact, "section" | "verdict" | "resolved_at" | "statement">[]): string | null {
  const asked = (words: string) => {
    const day = WEEKDAYS.find((d) => d.slice(0, 3) === words.split(/\s+/)[1].slice(0, 3).toLowerCase());
    return !!day && notes.some((f) => f.section === "questions" && f.verdict !== "declined" && !f.resolved_at && new RegExp(`\\b${day}s?\\b`, "i").test(f.statement));
  };
  return passingWord(summary) ?? undatedAll(summary).find((words) => !asked(words)) ?? null;
}

/**
 * Whether the quotes under a note carry it, as they are shown: every amount of money, every clock time and every person
 * or pet in it is found there, no word in it goes out of date ("tomorrow", a "next Friday" with no date), and no date in it was worked out from "next weekend". The speaker stands beside each quote, so that name is found as well.
 */
export const isCarried = (note: Quoted, context: NoteContext): boolean => !dayMissing(note.statement) && !onlyTheySaid(note, context) && notCarried(note, context) === null;

/** Who sets a condition was not said: "They'll take it if". */
const onlyTheySaid = (note: Quoted, context: NoteContext): boolean => onlyThey(context.lines.map((l) => l.text), context.own.join(" "))(note.statement);

type Quoted = Pick<Fact, "statement"> & { evidence: { speaker: string; quote: string }[] };

/** The quotes under a note as they are on the screen. */
const shownUnder = (note: Quoted, context: NoteContext) => quotesFor(note.evidence, note.statement).map((q) => ({ ...q, quote: shownOf(q.quote, note.statement, context) }));

/** The first thing of a note that its quotes do not carry, as Verify says it. Empty when it is nothing the quotes on the screen show. */
function notCarried(note: Quoted, context: NoteContext): string | null {
  // "Not this Friday. Next Friday at one?" is one day, and the note holds it as it was worked out.
  const settled = (words: string) => {
    const day = context.said && laterDays(context.lines.map((l) => l.text), context.said, context.lines.map((l) => l.speaker)).write(words).match(FULL_DATE)?.[0];
    return !!day && new RegExp(`\\b${day}\\b`).test(note.statement);
  };
  // "Next Friday" is no matter of a note about a Monday.
  const isItsDay = (words: string) => {
    const day = words.split(/\s+/)[1].slice(0, 3).toLowerCase();
    const named = context.said ? daysNamed(note.statement, context.said).map((d) => new Date(`${d}T00:00:00Z`).getUTCDay()) : [];
    const on = named.length ? named.map((d) => WEEKDAYS[d].slice(0, 3)) : WEEKDAYS.map((d) => d.slice(0, 3)).filter((d) => new RegExp(`\\b${d}`, "i").test(note.statement));
    return !on.length || on.some((d) => (day === "wee" ? /sat|sun|fri/.test(d) : d === day));
  };
  const quotes = shownUnder(note, context);
  // It is of another thing only where the day of the note was said by itself: beside it on the screen, or else anywhere in the talk.
  const saidItself = (words: string) => (quotes.some((q) => undatedAll(q.quote).includes(words)) ? quotes.map((q) => q.quote) : context.lines.map((l) => l.text)).some((text) => namesDayOf(text, note.statement, context.said));
  const which = FULL_DATE.test(note.statement) ? note.evidence.flatMap((q) => undatedAll(q.quote)).filter((words) => (isItsDay(words) || !saidItself(words)) && !settled(words)) : [];
  // A quote that is not on the screen is not spoken of.
  if (which.length) {
    const read = quotes.flatMap((q) => undatedAll(q.quote)).find((words) => which.includes(words));
    return read ? `The quote says "${read}" and no date.` : "";
  }
  const text = quotes.map((q) => q.quote).join("\n");
  const talk = context.lines.map((l) => l.text);
  // What is said in another language is not compared where it cannot be read.
  const foreign = talk.length > 0 && !ENGLISH.test(talk.join("\n")) && OTHER_WORDS.test(talk.join("\n"));
  const unread = NOT_READ.test(text) || (foreign && !/\p{Script=Han}/u.test(text)) || (OTHER_LETTERS.test(text) && !/\p{Script=Han}/u.test(text));
  // One source of one line stands beside the notes, with no quote under them.
  const [does, name] = quotes.length > 1 ? ["The quotes do not say", "The quotes do not name"] : context.lines.length === 1 ? ["The text does not say", "The text does not name"] : ["The quote does not say", "The quote does not name"];
  const missing = Array.from(note.statement.matchAll(MONEY)).filter((m) => !unread && !saysAmount(text, worth(m), talk));
  // "5 grand" and "$600-650k" are not read for certain: the note is still looked at by hand, and no line says that the amount is not there.
  const short = note.evidence.flatMap((q) => inGrand(q.quote));
  const amount = missing.find((m) => !short.includes(worth(m)));
  if (amount) return `${does} ${amount[0].trim()}.`;
  const times = quotes.flatMap((q) => clockTimes(q.quote));
  // "A las diez" and "下午三点" are not read here.
  const elsewhere = foreign || OTHER_LETTERS.test(text) || /\ba (?:las (?:\p{L}+|\d)|la una\b)/iu.test(text);
  const time = noteTimes(note.statement).find((t) => !elsewhere && !times.some((q) => sameTime(t, q)));
  if (time) return `${does} ${time.hour}${time.minute || !time.half ? `:${String(time.minute).padStart(2, "0")}` : ""}${time.half ? ` ${time.half.toUpperCase()}M` : ""}.`;
  const found = `${text}\n${quotes.map((q) => `${q.speaker} ${context.names?.[q.speaker] ?? ""}`).join("\n")}\n${context.own.join("\n")}`;
  const we = quotes.filter((q) => /\b(?:[Ww]e|[Oo]urs?|[Uu]s)\b/.test(q.quote)).map((q) => speakerOf(q.speaker, context));
  const person = foreign || OTHER_LETTERS.test(text) ? undefined : peopleIn(note.statement, namesOf(context)).find((p) => !p.words.some((w) => holdsWord(found, w)) && !(we.length && isWith(p.words, note.statement, we, context)));
  return person ? `${name} ${person.name}.` : missing.length ? "" : null;
}

/** Whether a text says a day of the note without "next": its weekday, its date, or a word such as tomorrow. */
function namesDayOf(text: string, statement: string, said?: string): boolean {
  const plain = text.replace(new RegExp(WHICH_DAY.source, "gi"), " ");
  const days = said ? daysNamed(statement, said) : [];
  const next = said && new Date(Date.parse(`${said}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  if ((days.includes(said ?? "") && /\b(?:today|tonight)\b/i.test(text)) || (days.includes(next ?? "") && /\b(?:tomorrow|tmrw|tmw)\b/i.test(text))) return true;
  const on = days.length ? days.map((d) => new Date(`${d}T00:00:00Z`).getUTCDay()) : WEEKDAYS.flatMap((d, i) => (new RegExp(`\\b${d}\\b`, "i").test(statement) ? [i] : []));
  return on.some((d) => new RegExp(`\\b${WEEKDAYS[d].slice(0, 3)}(?:s|nes|rs?|ur)?(?:day)?s?\\b`, "i").test(plain)) || (!!said && daysNamed(plain, said).some((d) => days.includes(d))) || days.some((d) => new RegExp(`\\b(?:${Number(d.slice(8))}(?:st|nd|rd|th)|0?${Number(d.slice(5, 7))}/0?${Number(d.slice(8))})\\b`).test(plain));
}

/** Whether a person decides with the client: "Tom and Karen", "my wife Karen". Then "we" is Karen as well. The note itself tells it only where the client says "we" (`we` has who says it). */
function isWith(words: string[], statement: string, we: string[], context: NoteContext): boolean {
  const client = (context.own[1] ?? "").split(/[^\p{L}'’-]+/u).filter((w) => /^\p{Lu}/u.test(w)).map(bareName);
  const [who, theirs] = [words, client].map((of) => `(?:${of.map((w) => w.replace(/[^\p{L}'-]/gu, "").replace(/'/g, "['’]")).join("|")})`);
  if (!client.length || words.some((w) => client.some((c) => w === `${c}s` || w === `${c}es`))) return !!client.length;
  const last = "(?:\\s+[\\p{L}'’-]+)?";
  const pair = new RegExp(`(?<!\\p{L})(?:${theirs}${last}\\s+(?:and|&)\\s+${who}|${who}${last}\\s+(?:and|&)\\s+${theirs})(?!\\p{L})`, "iu");
  const mine = new RegExp(`(?<!\\p{L})(?:my\\s+(?:wife|husband|partner|spouse|fianc[eé]e?),?\\s+${who}|(?:${who}${last}\\s+and\\s+I|(?:me|I)\\s+and\\s+${who})\\s+(?:(?:both|really|would|also|just|have|had)\\s+){0,2}(?:want|own|buy|bought|sell|sold|decide|live|like|love)[ds]?)(?!\\p{L})`, "iu");
  // "Curtis Bell is the inspector": somebody with a trade does not decide with the client.
  const trade = "(?:inspector|lender|agent|realtor|broker|banker|contractor|builder|roofer|plumber|electrician|painter|mason|photographer|stager|appraiser|attorney|lawyer|neighbou?r|tenant|landlord|mover|cleaner|handyman|gardener|loan\\s+officer)(?!\\p{L})";
  const works = new RegExp(`(?<!\\p{L})(?:${who}(\\s+(?!(?:is|was|at|from|with)\\b)[\\p{L}'’-]+)?(?:,|\\s+(?:is|was)|['’]s)?\\s+(?:(?:the|my|our|your|an?|home|house)\\s+){1,2}${trade}|${who}(\\s+(?!(?:is|was|at|from|with)\\b)[\\p{L}'’-]+)?(?:,|\\s+(?:is|was))?\\s+(?:at|from|with)\\s+the\\s+(?:bank|title|lender|office)|${trade},?\\s+(?:is\\s+|named\\s+|called\\s+)?${who})(?!\\p{L})`, "giu");
  const isClient = (speaker: string) => speaker.split(/\s+/).some((w) => client.includes(bareName(w)));
  const lines = context.lines.map((l) => ({ client: isClient(speakerOf(l.speaker, context)), text: bareLetters(l.text) }));
  return !lines.some((l) => [...l.text.matchAll(works)].some((m) => !/^\s+\p{Ll}/u.test(m[1] ?? m[2] ?? ""))) && ((we.some(isClient) && pair.test(bareLetters(statement))) || lines.some((l) => pair.test(l.text) || (l.client && mine.test(l.text))));
}

const WEEKDAY = /(?<!\b(?:next|every|each|any|most|an?)\s)(?<!\b(?:every|each|any|most)\s(?:\w+day(?:,|\sand|\sor)*\s)+)\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/;
const LONG_DATE = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d/;

/** Why the VA has to look closely at a note that was prepared from the conversation, in one line. Null when nothing here can tell. */
export function whyClosely(note: Quoted & Pick<Fact, "section" | "subject" | "follow_up_date" | "suggested_task">, context: NoteContext, said: string, notes: string[]): string | null {
  // A question may ask for just that.
  if (note.section === "questions") return null;
  const day = (text: string, on: string) => {
    if (!daysInDoubt(text, said, note.follow_up_date)) return null;
    if (LONG_DATE.test(text)) return `The weekday and the date do not match${on}.`;
    // "Thursday, Dec 24" has its date.
    if (FULL_DATE.test(text)) return null;
    const [words, passing] = [text.match(WEEKDAY)?.[0], passingWord(text)];
    return words ? `Write the date for "${words}"${on}.` : passing ? `Write the day in place of "${passing}"${on}.` : null;
  };
  const task = note.suggested_task;
  const shown = shownUnder(note, context);
  return (
    day(note.statement, "") ??
    (note.section === "people" && numbersLeftOut([{ subject: note.subject ?? null, statement: note.statement, lineIdx: note.evidence.map((_, i) => i) }], note.evidence.map((q) => ({ speaker: q.speaker, text: q.quote })), notes, context.own[0]).size ? leftOut(shown.map((q) => q.quote), notes) : null) ??
    (onlyTheySaid(note, context) && /\bthey\b/i.test(shown.map((q) => q.quote).join("\n")) ? 'The conversation says "they". Check who is meant.' : null) ??
    (notCarried(note, context) || null) ??
    (task ? day(`${task.title}. ${task.description}`, " on the ticket") : null)
  );
}

/**
 * The words he and she of a note that nobody said. None is a guess where the one the note is about, or anybody named
 * just before the word, speaks in its quotes or is named there. "Morgan will send Walt the terms so he can read
 * them" is about Walt by then. Where nobody is named nothing is said.
 */
export function guessedOnNote(note: Quoted & Pick<Fact, "subject">, context: NoteContext, text = note.statement): string[] {
  const words = guessedIn(text, context.lines);
  if (!words.length) return [];
  const known = [...note.evidence.map((q) => speakerOf(q.speaker, context)), ...shownUnder(note, context).map((q) => q.quote)].join("\n");
  // A name in the letters of another alphabet cannot be compared.
  if (OTHER_LETTERS.test(known)) return [];
  const about = nameWords(note.subject);
  const first = peopleIn(note.statement, namesOf(context))[0]?.words ?? [];
  return guessedAbout(text, words, about, known, context, [...about, ...first].some((w) => holdsWord(known, w)));
}

/** The same in the summary: everybody who speaks in the conversation is known there. Without a name it is about the client. */
export const guessedInSummary = (summary: string, context: NoteContext): string[] =>
  guessedAbout(summary, guessedIn(summary, context.lines), nameWords(context.own[1]), context.lines.map((l) => speakerOf(l.speaker, context)).join("\n"), context);

const speakerOf = (speaker: string, context: NoteContext) => `${speaker} ${context.names?.[speaker] ?? ""}`;
const nameWords = (name: string | null | undefined) => (name ?? "").split(/\s+/).filter((w) => /^\p{Lu}/u.test(w)).map(bareName);
/** Of these words, the ones that stand for somebody whom `known` does not hold. certain: the one the text is about is known, so only "so he can" can mean another. */
function guessedAbout(text: string, words: string[], about: string[], known: string, context: NoteContext, certain = false): string[] {
  const names = namesOf(context);
  return words.filter((word) =>
    [...text.matchAll(new RegExp(`(?<![\\p{L}'’])${word}(?!\\p{L})`, "giu"))].some((m) => {
      const before = text.slice(0, m.index);
      const forAnother = /\bso\s+(?:that\s+)?$/i.test(before);
      if (certain && !forAnother) return false;
      // Those named in the same sentence, or else in the last one that names anybody. It can be any of them.
      const near = before.split(/[.!?]\s+|\n/).map((s) => peopleIn(s, names).map((p) => p.words)).findLast((s) => s.length) ?? [about];
      const who = forAnother ? near[near.length - 1] : near.flat();
      return who.length > 0 && !who.some((w) => holdsWord(known, w));
    }),
  );
}

/** The phone number of these quotes that stands in no note. */
function leftOut(quotes: string[], notes: string[]): string | null {
  const digits = (n: string) => n.replace(/\D/g, "").slice(-10);
  const known = new Set(notes.flatMap((n) => phonesIn(n).map((p) => digits(p.number))));
  const all = Array.from(new Map(quotes.flatMap(phonesIn).filter((p) => !known.has(digits(p.number))).map((p) => [digits(p.number), p.number.trim()])).values());
  return all.length === 1 ? `The phone number ${all[0]} is not in these notes.` : all.length ? `The phone numbers ${all.slice(0, -1).join(", ")} and ${all[all.length - 1]} are not in these notes.` : null;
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

const bare = (note: string) => note.replace(/^\[(?:ADD|NEEDS?):?/i, "").replace(/\]$/, "");

/**
 * The bracketed notes a line speaks of: each one it has a word in common with. "The sign size" does not speak of [ADD: price per sign]
 * while there is [ADD: sign size], which has that word and more.
 */
function spokenOf(line: string, notes: string[]): string[] {
  const said = stems(line);
  const all = notes.map((note) => ({ note, words: stems(bare(note)) })).map((n) => ({ ...n, common: n.words.filter((w) => said.includes(w)) }));
  return all.filter((n) => n.common.length && (n.common.length === n.words.length || !all.some((x) => x.common.length > n.common.length && n.common.every((w) => x.common.includes(w))))).map((n) => n.note);
}

const ASKS_TO_CHECK = /\b(?:(?:re|double[- ]?)?check(?:ed)?|confirm(?:ed)?|verify|verified|make sure|unverified|no note says|only a promise|\w+\? ask)\b/i;
const ASKS_TO_CHECK_ALL = new RegExp(ASKS_TO_CHECK.source, "gi");
/** "And fill in the placeholder in the draft" */
const PLACEHOLDER = /(?:\b(?:and\s+)?(?:fill(?:s|ed)?|replace|leave|add|note\s+(?:it|them))\s+(?:(?:it|them)\s+)?(?:in|into|out)?\s*)?(?:the|that|this|each|every|any|an?|its)?\s*(?:\w+\s+)?\b(?:placeholders?|(?<!\b(?:tax|income|price)\s)brackets?|bracketed\s+\w+)\b/gi;
/** "And fill in the greeting", "and fill each row" */
const FILL_IN = /\bfill\s+(?:in|it|them|out|the|each|every|all)\b/i;
/** What a thing is for, and how it is to be: "the exact wording to use in the order, so it can be sent". None of it is a thing to fill in. */
const FILLER = /\bto\s+(?:use|include|put|write|show|print|list|name|state|give)\b(?:\s+(?:in|on|for|with)\s+(?:the|this|your|an?)\s+[\p{L}-]+)?|\b(?:in|into|on|for)\s+(?:the|this|your)\s+(?:draft|order|letter|email|message|text|flyer|document|list|table|summary|request|checklist|brief)\b|\bso\s+(?:that\s+)?(?:the|this|it|you|they)\s+[^.;]*|\bbefore\s+(?:(?:you|the\s+[\p{L}-]+|this|it)\s+)?(?:send|sending|deliver|delivering|goes|is\s+sent|is\s+delivered)\b[^.;,]*|\b(?:exact|correct|right|final|actual|current|full)\b/giu;
/** "Confirm the city and ZIP for 14 Birch Court": which home it is about, and no thing of its own. */
const FOR_A_HOME = /\bfor\s+\d+\w?\s+(?:\p{Lu}[\p{L}'’]*\.?\s*)+/gu;
/** The words of the things such a line speaks of. */
const thingsIn = (line: string): string[] => stems(line.replace(PLACEHOLDER, " ").replace(FILLER, " ").replace(FOR_A_HOME, " ").replace(/\bZIP code\b/gi, "ZIP").replace(ASKS_TO_CHECK_ALL, " "));

const LOOK_UP = /^\s*(?:look(?:ing)?\s+up|find(?:ing)?\s+out)\b/i;
/** Behind these words stand where to look, what it is for and what else to do. The thing itself stands in front. */
const BEHIND_IT = /[.;,]|\b(?:on|from|at|in|with|through|against|using|of|for|near|that|which|who|so|since|before|including|if|and\s+(?:fill|record|note|add|use|check|put))\b/i;
/** Said of any thing that is looked up. */
const ANY = /\b(?:each|every|recent|latest|typical|usual|average|published|public|online|local|names?)\b/gi;
/** "For each company", "of every mover" */
const FOR_EACH = /\b(?:for|of|from|on)\s+(?:each|every|all|both)\b[^.;,]*/gi;
/** The words of the one thing a line asks to look up: "Look up the monthly HOA dues on the website" asks for the monthly HOA dues. The phone number and the email address are two things, each with its own words. */
function lookedUp(line: string): string[][] {
  // Whose it is does not count: once the company has a name, "Look up the reviews for each company" is still to be done.
  const parts = line.replace(LOOK_UP, "").replace(FILLER, " ").replace(FOR_EACH, " ").replace(ANY, " ").split(BEHIND_IT);
  // "The name of the inspector" is no thing until it says whose.
  let thing = "";
  for (const part of parts) if (stems(thing).length < 2) thing += ` ${part}`;
  return thing.split(/\band\b/i).map(stems);
}

/** The bracketed notes a draft was written with. `all` is false when some may have been filled in before they were seen. */
export interface FirstNotes {
  notes: string[];
  all: boolean;
}

/**
 * The lines under "Check before you deliver" that still stand for this text. A line goes once every bracketed note it
 * speaks of is gone from the text. A line that had no note of its own goes with the last one, and so does each one that
 * asks to fill in something. One that asks to confirm, check or look up something stays, unless what it asks about was itself filled in.
 */
export function openGaps(gaps: string[], text: string, first: FirstNotes): string[] {
  const now = notesIn(text);
  return gaps.filter((gap) => {
    if (!/\[[^\]\n]+\]/.test(text) && (gap.search(PLACEHOLDER) >= 0 || FILL_IN.test(gap))) return false;
    const own = spokenOf(gap, first.notes);
    // Filling in a note settles what a line asks to confirm only where the line speaks of nothing else.
    const filled = (w: string) => own.some((n) => stems(bare(n)).includes(w));
    // A thing to look up is seldom named with the very words of its note, so half of them are enough. A note without a word can have been for anything.
    if (LOOK_UP.test(gap) && !own.some((n) => now.includes(n))) {
      return lookedUp(gap).some((thing) => thing.filter(filled).length * 2 < thing.length) && !(!now.length && first.notes.some((n) => !bare(n).trim()));
    }
    if (ASKS_TO_CHECK.test(gap) && !own.some((n) => now.includes(n))) return !own.length || thingsIn(gap).some((w) => !filled(w));
    if (own.length) return own.some((n) => now.includes(n));
    if (first.all && !first.notes.length) return true;
    return now.length > 0;
  });
}

/* ---------- The name of the finished work ---------- */

/** What a request tells the assistant to do, and for whom. The work itself is what follows. */
const MAKE = /^(?:draft|write|prepare|create|make|build|compile|find|get|pull|gather|collect|look up|research|request|order|book|schedule|check|confirm|compare|estimate|calculate|update|revise|rewrite|review|summarize|list|shortlist|send|share)\s+/i;
const FOR_WHOM = /^(?:(?:me|(?:\p{Lu}\p{Ll}+\s+){0,1}\p{Lu}\p{Ll}+)\s+(?=(?:a|an|the|some|\p{Ll}+)\s)|the\s+\p{Lu}\p{Ll}+\s+(?=(?:a|an|the|some|two|three|four|five|six|\d+)\s))/u;

/** "Seller a note", "buyers the approval letter": who gets it stands in front of the thing. */
const GETS_IT = /^(?:\p{Ll}+\s+){1,3}(?:a|an|the|some|my|our|his|her|their|two|three|four|five|six|\d+)\s/iu;
const BEHIND_THING = /\s(?:for|of|in|at|about|near|with|from|to|on|up to|out of|by|until|since|during|under|over|before|after|between|within|without|that|which|who|whose|so|if|as|per|(?<=[^siu]s\s)\p{Ll}+ing)\s/iu;
/** "HOA documents and summarize the dues": a second thing to do. */
const AND_DO = new RegExp(`(?:,|\\band|\\bthen)\\s+(?:then\\s+|also\\s+)?${MAKE.source.slice(1)}`, "i");

/** "And mail it", ", then call": sending it on is a second thing to do as well. */
const AND_SEND = /\b(?:and|then)\s+(?:then\s+|also\s+)?(?:mail|email|text|call|print|send|post)(?=\s|$)/i;
/** The same where it is certainly no thing: "An email and text to the sellers" are two. */
const AND_SEND_IT = new RegExp(`\\bthen\\s+(?:also\\s+)?(?:mail|email|text|call|print|send|post)\\b|${AND_SEND.source}(?:$|\\s+(?:(?:it|them|this|these|him|her|one|a|an|the|my|our|their|all|both|two|three|four|five|six|\\d+|copies)\\b|\\p{Lu}\\p{Ll}))`, "u");
const PERSON = "\\p{Lu}[\\p{L}'\u2019-]*\\p{Ll}\\.?(?:\\s+(?:(?:and|&)\\s+)?\\p{Lu}[\\p{L}'\u2019-]*\\p{Ll})*";
const ROLE = "(?:the|my|our|both)\\s+(?:seller|buyer|client|owner|tenant|landlord|lender|agent|inspector|photographer|stager|appraiser|contractor|neighbor|couple|family)s?";
/** Somebody is to be told something: "Remind Dana", "Update Dana on the inspection". "Update Dana's net sheet" and "Update the listing price" are about a thing. */
const TO_SOMEBODY = new RegExp(`^(?:(?:[Rr]emind|[Tt]ell|[Aa]sk|[Tt]hank|[Ee]mail|[Tt]ext|[Cc]all)\\s+(?:${PERSON}|${ROLE}\\b)|[Uu]pdate\\s+(?:${PERSON}|${ROLE})(?=[.\\s]*$|\\s+(?:on|about|that|when|if|with|for|by|before|after)\\s))`, "u");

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
  // "Write the seller a note", "Get hold of the listing agent", "Pull the HOA documents and summarize the dues".
  const gets = /^the\s+(?=\p{Ll})/u.test(rest) && GETS_IT.test(rest.replace(/^the\s+/, "").split(BEHIND_THING)[0] + " ");
  if (gets || /^hold\s/i.test(rest) || AND_DO.test(rest) || AND_SEND_IT.test(rest) || TO_SOMEBODY.test(title)) return title;
  rest = rest.replace(/^(?:a|an|the|some)\s+(?=\S)/i, "");
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : title;
}

/** Words that begin the name of a file as often as an order: "Text to Walt", "Call sheet for Nora". They tell somebody to do something only in front of what it is done to: "Text the landlord", "Call Nora". */
const EITHER = /^(?:[Dd]raft|[Cc]all|[Ee]mail|[Tt]ext|[Pp]rint|[Ss]can|[Rr]ead|[Pp]ick|[Tt]urn|[Aa]nswer|[Aa]dd|[Pp]lan|[Pp]ut|[Ss]ort|[Mm]easure|[Cc]ount|[Pp]rice|[Rr]ent|[Mm]ap|[Hh]ang|[Hh]old)\s+(?:(?:the|a|an|each|every|all|my|our|both|two|three|four|five|six|\d+)\s|\p{Lu}\p{Ll})/u;
const TELL = /^(?:find out|follow up (?:with|on)|look for|set up|put together|sum up|work out|assemble|ask|tell|remind)\s/i;
/** "List of three photographers" and "Request to a stager" are things, not orders. */
const THING = /^(?:\S+\s+of|(?:estimate|request|order|schedule|list|review)\s+(?:to|for|from|by|form|email|text|letter))\s/i;

/** Whether a name begins with an order. "Find out whether the roof was replaced is ready" is no sentence. */
export function isOrder(name: string): boolean {
  const text = name.trim();
  return !THING.test(text) && (EITHER.test(text) || TELL.test(text) || (MAKE.test(text) && !/^draft\s/i.test(text)));
}

/** What these make, find or bring is a text or a paper. "Book a cleaner" and "Order lunch" are done, and no cleaner is ready in Notique. */
const MAKES_IT = /^(?:draft|write|prepare|create|make|build|compile|pull|send|revise|rewrite|update)\s/i;
const PLURAL = /(?:[^siu]s|people)$/i;
const SEVERAL = /^(?:two|three|four|five|six|seven|eight|nine|ten|several|some|all|any|both|\d{1,2})\s/i;

/**
 * Whether a name certainly stands in "<name> is ready": the whole name of one thing. "HOA documents for 31 Alder Court" are
 * several, "Seller a note" is none, and what a title alone names has to be something that its request asks to make. Where the request is to tell somebody something, no name is certain.
 */
export function isOneThing(name: string, title: string): boolean {
  const text = name.trim();
  // What stands in front of "for 31 Alder Court" says what it is.
  const thing = text.split(BEHIND_THING)[0];
  const words = thing.replace(/\([^)]*\)/g, " ").match(/[\p{L}'\u2019]+/gu) ?? [];
  if (!words.length || text.length >= NAME_MAX - 1 || /^hold\s/i.test(text) || (SEVERAL.test(text) && words.some((w) => PLURAL.test(w))) || /[.!?]\s+\p{Lu}/u.test(text)) return false;
  if (GETS_IT.test(`${thing} `) || AND_DO.test(text) || AND_SEND.test(text) || TO_SOMEBODY.test(text) || TO_SOMEBODY.test(title.trim()) || /&|\sand\s/i.test(thing) || PLURAL.test(words[words.length - 1])) return false;
  return MAKES_IT.test(title.trim()) || namedAs(name, title) || !namedAs(name, workName(title));
}

/* ---------- Small rules of the screens ---------- */

/** The ticked rows under "Did this settle or change anything earlier?". A note this conversation replaces is no row there, so it is not counted. */
export const tickedRows = (settles: string[], rows: { id: string }[]): string[] => settles.filter((id) => rows.some((r) => r.id === id));

/** The ticks on the screen after a decision: what the server changed on the ones it was sent with (`before`) is changed here, and a tick made meanwhile stays. */
export const settlesAfter = (now: string[], before: string[], answer: string[]): string[] => [...now.filter((id) => answer.includes(id) || !before.includes(id)), ...answer.filter((id) => !before.includes(id) && !now.includes(id))];

/** Who has the notes after Submit. Only a verified note is one the User has. */
export function submittedLine(first: string, client: string, verified: number, toConfirm: number): string {
  const asked = toConfirm === 1 ? " and your question" : toConfirm ? ` and your ${toConfirm} questions` : "";
  if (verified) return `${first} has the notes for ${client}${asked}.`;
  return toConfirm ? `${first} has ${toConfirm} ${toConfirm === 1 ? "note" : "notes"} to look at.` : `Submitted. No notes for ${first}.`;
}

/** The summary may still say what the User has corrected: the words of a note changed, not only its day, and nobody rewrote the summary since. */
export const summaryIsOlder = (notes: Pick<Fact, "statement" | "verdict" | "corrected_from" | "summary_newer">[]): boolean =>
  notes.some((f) => !!f.corrected_from && f.corrected_from !== f.statement && !f.summary_newer && f.verdict !== "declined");

/** "today" or "Fri, Dec 25". */
export const dayLine = (ymd: string, today: string): string => (ymd === today ? "today" : dayText(ymd, today));

/** The ETA the lists go by. One given before the day changed no longer counts, and only the ticket itself shows it. */
export const etaOf = (task: Pick<Task, "eta" | "eta_older">): string | null => (task.eta_older ? null : task.eta);

/** The day the User gave, on an open ticket whose ETA misses it. That day comes first then, so the ticket is listed by it, as on Today. */
export const missedDay = (task: Pick<Task, "eta" | "eta_older" | "promised" | "day_met" | "status" | "day_kind" | "day_time">, tz: string, eta = etaOf(task)): string | null =>
  eta && task.promised && OPEN_WORK.includes(task.status) && missesDay(task, eta, tz) ? task.promised : null;

const DATES = new RegExp(`(?:\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?\\s+)?(?:${FULL_DATE.source})(?:,?\\s+20\\d{2}\\b)?`, "gi");

/** The days a note names by their date, each once, to choose from when it has none. `said` is the day of the conversation. */
export function daysNamed(statement: string, said: string): string[] {
  // "June 27 Harbor Ln" is a client and a house.
  const house = (m: RegExpMatchArray) => /^[A-Z][a-z]+ \d+$/.test(m[0]) && new RegExp(`^${STREET_NEXT}`).test(statement.slice((m.index ?? 0) + m[0].length));
  return Array.from(new Set([...statement.matchAll(DATES)].flatMap((m) => (house(m) ? [] : (saidDays(m[0], said)?.map((x) => x.day) ?? [])))));
}

/**
 * A promise made anew that kept its day, while its sentence names another one: "a letter saying the photos are on January
 * 19", due January 4. The days it names, for the VA to choose from until the note is decided.
 */
export function otherDays(note: Pick<Fact, "section" | "tag" | "verdict" | "statement" | "supersedes_id" | "follow_up_date" | "follow_up_condition">, said: string): string[] {
  if (note.section !== "next_steps" || (note.tag !== "User" && note.tag !== "Request") || note.verdict !== "pending" || !note.supersedes_id || !note.follow_up_date || note.follow_up_condition) return [];
  const named = daysNamed(note.statement, said);
  return named.includes(note.follow_up_date) ? [] : named;
}

/**
 * The day the follow up goes to with an edit: the sentence named the day the note has, and now it names one other in its
 * place, behind the very same words. Null when it cannot be told, or the new one is over already.
 */
export function movedDay(before: string, after: string, kept: string | null, said: string): string | null {
  if (!kept) return null;
  const [was, now] = [daysNamed(before, said), daysNamed(after, said)];
  const fresh = now.filter((d) => !was.includes(d));
  if (!was.includes(kept) || now.includes(kept) || fresh.length !== 1 || fresh[0] < said) return null;
  // "By December 31" that became "for the closing on January 20" or "by January 20 closing" has the day of another thing.
  const around = (text: string, day: string) => {
    const m = [...text.matchAll(DATES)].find((d) => saidDays(d[0], said)?.some((x) => x.day === day));
    return m ? [text.slice(0, m.index), text.slice(m.index + m[0].length)].map((t) => t.replace(/\s+/g, " ").trim().toLowerCase()) : null;
  };
  const [old, fits] = [around(before, kept), around(after, fresh[0])];
  if (!old || !fits || old[0] !== fits[0]) return null;
  const same = fits[0] ? old[1].split(" ")[0] === fits[1].split(" ")[0] : old[1] === fits[1];
  return same || (!!fits[0] && /^(?:$|[.,;:!?)]|(?:at|by|around|about|before|after|between|from|and|so|if|because|instead)\b)/.test(fits[1])) ? fresh[0] : null;
}

/** The name of the browser tab, with the messages that wait in front of it. */
export const tabTitle = (waiting: number): string => (waiting ? `(${waiting}) Notique` : "Notique");

/** Where the console goes when another User is chosen. What is open belongs to one User, so it gives way to the list it came from. */
export function afterSwitch<V extends string>(view: V, ticketOpen: boolean): V | "queue" | "tasks" | "projects" {
  if (view === "event") return "queue";
  if (view === "project" || view === "preview") return view === "project" && ticketOpen ? "tasks" : "projects";
  return view;
}

type Address = { get(name: string): string | null };

/** The list a page was opened from and goes back to. Null where it is neither Tickets nor Clients. */
function listOf(at: Address): "tasks" | "projects" | null {
  const view = at.get("view");
  if (view === "tasks" || view === "projects") return view;
  // A conversation opened from a ticket goes back through that ticket.
  const from = view === "project" || view === "preview" ? at.get("from") : view === "event" && at.get("from") === "ticket" ? at.get("via") : undefined;
  return from === undefined ? null : from === null ? "projects" : from === "tasks" ? "tasks" : null;
}

/**
 * What was typed (find) and chosen (list) on that list, from one address of the console to the next: it goes along to
 * a client, a ticket and what is opened from there, so the way back finds the list as it was left. Pressing the
 * section, or choosing another User, starts without words. The tab of Tickets stays.
 */
export function listWords(was: Address, next: Address): { find?: string; list?: string } {
  const kept = (key: string) => was.get(key) ?? undefined;
  const list = listOf(was);
  if (was.get("view") === "tasks" && next.get("view") === "tasks") return { list: kept("list") };
  if (!list || list !== listOf(next) || next.get("view") === list) return {};
  if (was.get("agent") && was.get("agent") !== next.get("agent")) return {};
  return { find: kept("find"), list: kept("list") };
}

const PLACE = { tasks: "tickets", queue: "conversations", sources: "email" };

/** The link at the end of a long group on Today. It leaves the page, so it says where it goes. */
export const openListLabel = (view: keyof typeof PLACE, name: string): string => `Open ${name}'s ${PLACE[view]}`;

/** What an admin reads over the conversations a VA escalated. The VA reads "Escalated". */
export const FROM_VAS = "Questions from VAs";
