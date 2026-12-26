/* A later conversation can give a thing another day in a note of its own, which replaces none: the older day stood only in
   the request. Only things a deal has one of at a time count: the photos, the inspection, the appraisal, the closing, the walk-through. */
import { addresses, samePlace, type Address } from "@/lib/server/work";
import { sameThing } from "./amounts";
import { saidDays, type SaidDay } from "./figures";

/** "photo session" and "listing photos" are one thing, and so are "closing" and "closing date". */
const NAMES: [RegExp, string][] = [
  // "Send her the photos on Monday" is the day they are sent, not the day they are taken.
  [/(?<!\b(?:confirm(?:ing|s|ed)?|book(?:ing|s|ed)?|(?:re-?)?schedul(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|tak(?:e|es|ing)|shoot(?:s|ing)?|for|about|before|after)\s+(?:(?:the|her|his|their)\s+)?(?:listing\s+)?)\bphotos\b(?!\s+(?:is|are|will)\b)/gi, "pictures"],
  [/\b(?:listing\s+)?(?:photo(?:graphy)?[- ](?:session|shoot|visit|appointment|day)|photos)\b/gi, "photos"],
  [/\bwalk[- ]?through(?:\s+(?:date|appointment))?\b/gi, "walkthrough"],
  [/\b(inspection|appraisal|closing)\s+(?:date|appointment)\b/gi, "$1"],
];
const THING = /\b(?:photos|inspection|appraisal|closing|walkthrough)\b/i;
const KIND = "(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)";
/** An address says where, not what: "the photo session at 14 Birch Court", "the 118 Fern St inspection". */
const PLACE = new RegExp(`(?:\\s+(?:at|of|for))?\\s+\\d{1,6}\\s+(?:[NSEW]{1,2}\\.?\\s+)?(?:(?:[A-Z][\\p{L}'\u2019]*|\\d+(?:st|nd|rd|th))\\s+){1,3}${KIND}\\b\\.?`, "gu");
/** All that may stand between the thing and its day. Anything else could be what the day belongs to. */
const LINKED = /\b(?:photos|inspection|appraisal|closing|walkthrough)(?:\s+(?:is|are|was|were|has|have|been|will|be|now|set|booked|scheduled|rescheduled|moved|pushed|changed|confirmed|from|to|for|on))*\s*$/i;
/** Nothing certain is said, or it is another one of the kind. */
const UNSURE = /\?|\bmay\b(?!\s+\d)|\b(?:might|could|would|should|if|whether|unless|until|maybe|perhaps|possibly|probably|tentative(?:ly)?|or|either|ask(?:s|ed|ing)?|want(?:s|ed)?|hopes?|hoped|prefers?|suggest(?:s|ed)?|propos(?:es?|ed)|tr(?:y|ies|ied|ying)|not|no|never|cannot|off|cancell?ed|another|other|second|also|again|both|new)\b|n['\u2019]t\b/i;
/** Behind the day: a home the note means that has no address here, or a stretch of days. */
const MORE = /\b(?:house|home|condo|unit|property|townhome|townhouse|place|through|until)\b/i;

/** Where the sentence of a day begins. The point behind "Ct." ends none. */
const sentenceFrom = (text: string, at: number) => Math.max(0, ...[...text.slice(0, at).matchAll(/[.!?]["\u201d]?\s+(?=["\u201c]?\p{Lu})|\n/gu)].filter((m) => m[0] === "\n" || !new RegExp(`\\b${KIND}$`).test(text.slice(0, m.index))).map((m) => m.index + m[0].length));

/** The words of its sentence up to the thing that carries a day, without an address and the days said before. Null when no such thing does. */
function carried(text: string, days: SaidDay[], d: SaidDay): string | null {
  const start = sentenceFrom(text, d.start);
  let front = text.slice(start, d.start);
  for (const x of days.filter((x) => x.start >= start && x.end <= d.start).reverse()) front = front.slice(0, x.start - start) + front.slice(x.end - start);
  front = NAMES.reduce((said, [name, one]) => said.replace(name, one), front.replace(PLACE, "")).replace(/\s+/g, " ");
  const tail = LINKED.exec(front);
  return tail ? `${front.slice(0, tail.index)}${THING.exec(tail[0])![0]} on ` : null;
}

/** The end of the sentence a day stands in. */
const rest = (text: string, at: number) => text.slice(at).split(/[.!?](?:\s|$)|\n/)[0];

/** Whether these words name such a thing and a day at all. Without both there is nothing to look for. */
export const mayMove = (text: string) => /photo|shoot|inspection|appraisal|closing|walk[- ]?through/i.test(text) && /\d/.test(text);

const LITTLE = new Set("the a an her his their our my this that for of on at in to and with".split(" "));
const wordsOf = (text: string) => (text.match(/[\p{L}\d'\u2019-]+/gu) ?? []).map((w) => w.replace(/['\u2019]s?$/, ""));
/** The words directly in front of the thing, which say which one it is: "the buyer's inspection", "the pre-listing inspection". */
function kindOf(front: string): string[] {
  const said = wordsOf(front.replace(/\S+ on $/, "").split(/[,;:]/).at(-1) ?? "").reverse();
  const end = said.findIndex((w) => LITTLE.has(w.toLowerCase()));
  return (end < 0 ? said : said.slice(0, end)).filter((w) => !/^(?:home|house)$/i.test(w));
}
/** Behind the day: what or whom it is for or with, "for the septic tank", "with the roofer". */
const WHAT_FOR = /\b(?:for|with|of|on)\s+([^,;]*)/g;
/** The same in a request. "With the photographer" there is who is asked, and so is a name. */
const ASKED_FOR = /^\s*,?\s*(?:for|with(?!\s+(?:the|an?|her|his|their)\s+(?:[\p{L}]+\s+){0,2}?(?:photographer|inspector|appraiser|agent|office|company|escrow|attorney|lender)\b))\s+([^,;]*)/u;
const ONE_NAME = "\\p{Lu}[\\p{L}'\u2019-]*";
const SENDS = "(?:send|review|email|text|forward|mail)";
const TO_WHOM = `(?:him|them|the\\s+(?:photographer|inspector|appraiser|agent|office|company|escrow|attorney|lender|sellers?|buyers?|clients?)|${ONE_NAME}(?:\\s+${ONE_NAME})?)`;
const MONTH_DAY = "(?:January|February|March|April|May|June|July|August|September|October|November|December)\\s+\\d{1,2}";
const BY_THEN = `(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day(?:,\\s+${MONTH_DAY})?|${MONTH_DAY})(?:\\s+at\\s+(?:\\d{1,2}(?::\\d\\d)?\\s*[AP]M|noon))?`;
/** Who sends the work, to whom and by when: "Ruth to review and send to Abe" behind "for". It says nothing of the thing. user: the User's name, or null for anybody's. */
function withoutSender(asked: string, user: string | null): string {
  const [first, last = first] = user === null ? [ONE_NAME] : wordsOf(user).filter((w) => /^\p{Lu}/u.test(w));
  return first ? asked.replace(new RegExp(`^${first}(?:\\s+${last})?\\s+to\\s+${SENDS}(?:\\s+it)?(?:\\s+and\\s+${SENDS}(?:\\s+it)?|\\s+before\\s+sending(?:\\s+it)?)?(?![\\p{L}'\u2019-])(?:\\s+to\\s+${TO_WHOM}(?!\\p{L}))?(?:\\s+by\\s+${BY_THEN}(?=\\s*(?:[,;]|$)))?`, "u"), " ") : asked;
}
/**
 * Whether the note or the request says something of the thing that the other does not, so it may be another one. client: the
 * client's name, which tells nothing. Null in a note that was joined with this request already: a name in it is the client's.
 * user: the User's name, who sends the work.
 */
function another(note: string, end: number, front: string, text: string, from: number, own: string, client: string | null, user: string | null): boolean {
  const names = new Set(wordsOf(client ?? "").map((w) => w.toLowerCase()));
  const has = (all: string[], w: string) => all.some((x) => x.toLowerCase() === w.toLowerCase());
  const known = (w: string) => LITTLE.has(w.toLowerCase()) || (client === null ? /^\p{Lu}/u.test(w) : names.has(w.toLowerCase()));
  if (kindOf(front).some((w) => !known(w) && !has(kindOf(own), w))) return true;
  const [here, there] = [rest(note, end), rest(text, from)].map((x) => x.replace(PLACE, " "));
  if ([...here.matchAll(WHAT_FOR)].some((m) => wordsOf(m[1]).some((w) => !known(w) && !has(wordsOf(there), w)))) return true;
  return wordsOf(withoutSender(ASKED_FOR.exec(there)?.[1] ?? "", user)).some((w) => !LITTLE.has(w.toLowerCase()) && !/^\p{Lu}/u.test(w) && !has(wordsOf(note), w));
}

/** Ahead, and near. A day without a year that is over already is read as the one a year later. */
const ahead = (day: string, today: string) => day >= today && Date.parse(day) - Date.parse(today) < 200 * 86400000;

/** The one thing a note gives a day, for certain. today: the day the note is from. */
function given(note: string, today: string): { front: string; day: SaidDay; all: SaidDay[] } | null {
  const all = saidDays(note, today) ?? [];
  const day = all.at(-1);
  if (!day || all.length > 2 || !ahead(day.day, today) || UNSURE.test(note) || MORE.test(rest(note, day.end).replace(PLACE, ""))) return null;
  // Of two days the first is the one it left: "moved from December 28 to December 29".
  if (all.length === 2 && !/\bfrom\s+$/.test(note.slice(0, all[0].start))) return null;
  const front = carried(note, all, day);
  return front ? { front, day, all } : null;
}

/** The days in a text that belong to the thing this note gives another day. */
function places(text: string, note: string, today: string, client: string | null, user: string | null): SaidDay[] {
  const said = given(note, today);
  const days = said ? saidDays(text, today) ?? [] : [];
  return days.filter((d) => {
    const front = d.day !== said!.day.day && ahead(d.day, today) && carried(text, days, d);
    return !!front && sameThing(said!.front, front) && !another(note, said!.day.end, said!.front, text, d.end, front, client, user);
  });
}

/**
 * The older day in the words of a request, as they write it and as YYYY-MM-DD, when a later note certainly gives the same
 * thing another one. words: the title, the instruction and the promise. about: what the note is filed under. client: the client's name.
 * user: the User's.
 */
export function olderDay(words: string[], note: string, about: string | null | undefined, today: string, client = "", user = ""): { day: string; said: string; thing: string } | null {
  const found = words.flatMap((w) => places(w, note, today, client, user).map((d) => ({ day: d.day, said: w.slice(d.start, d.end), by: addresses(w.slice(sentenceFrom(w, d.start), d.end)) })));
  if (!found.length || new Set(found.map((d) => d.day)).size > 1) return null;
  const left = given(note, today)!.all;
  if (left.length === 2 && left[0].day !== found[0].day) return null;
  // Both speak of the same home, or neither names one.
  const every = addresses(words.join("\n"));
  const there = addresses(`${note}\n${about ?? ""}`);
  const same = (here: Address[]) => here.length > 0 && there.length > 0 && [here, there].every((x, i) => x.every((one) => [there, here][i].some((other) => samePlace(one, other))));
  const alike = found.every(({ by }) => (every.length ? same(by.length ? by : every) : !there.length && (!about?.trim() || words.join("\n").toLowerCase().includes(about.trim().toLowerCase()))));
  if (!alike) return null;
  return { day: found[0].day, said: found[0].said, thing: THING.exec(given(note, today)!.front.slice(-16))![0].toLowerCase() };
}

/** Where such a day stands in a text, with the one the note gives. Another time behind it that is not when the work is sent, or the new day beside it, leaves the sentence as it is. */
export function olderDayMarks(text: string, note: string, day: string, today: string): { start: number; end: number; now: string }[] {
  const said = given(note, today)?.day;
  const days = said ? saidDays(text, today) ?? [] : [];
  return places(text, note, today, null, null)
    .filter((d) => d.day === day && !/\b\d{1,2}(?::\d\d)?\s*[ap]\.?m\b|\b(?:noon|morning|afternoon|evening)\b/i.test(withoutSender(rest(text, d.end).replace(/^\s*,?\s*for\s+/, ""), null)) && !days.some((x) => x.day === said!.day && !/[.!?]\s|\n/.test(text.slice(Math.min(x.end, d.end), Math.max(x.start, d.start)))))
    .map((d) => ({ start: d.start, end: d.end, now: note.slice(said!.start, said!.end) }));
}
