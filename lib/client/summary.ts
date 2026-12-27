/* What the summary of a conversation says that its notes do not. Nothing is stored and no model is asked. */
import type { Fact } from "@/lib/types";
import { hours, namesIn, NO_NAME, sameHour } from "@/lib/server/changes";
import { anotherOne, ofAnotherPart, otherThing, thingOf } from "@/lib/server/movedPromise";
import { addresses, dayForm, longDay, samePlace } from "@/lib/server/work";
import { amountParts, correctedAway, namesGone, stillThere, whereNamed, withoutPlaces, type AmountPart, type CorrectedAway } from "./amounts";
import { rewordedSince, saidDays } from "./figures";
import { CALLS_ABOUT } from "./promises";
import { thingsIn } from "./years";

type Note = Pick<Fact, "statement" | "ai_statement"> & { section: string; verdict: string } & Partial<Pick<Fact, "follow_up_date" | "day_was">>;

const NUMBER = /\d[\d,]*(?:\.\d+)?(?:\s?(?:million|thousand|mill?|mm|k|m)\b)?/gi;
/** What the numbers of a text are worth, also without the sign: "660", "1.2 million". */
const numbers = (text: string) => [...text.matchAll(NUMBER)].map((m) => parseFloat(m[0].replace(/,/g, "")) * (/m(?:ill?(?:ion)?|m)?$/i.test(m[0]) ? 1e6 : /(?:k|thousand)$/i.test(m[0]) ? 1e3 : 1));
const same = (a: number, b: number) => [a, a * 1000, a / 1000].some((x) => Math.abs(x - b) < 0.01);

/** What the summary itself calls the older one: "moved from January 5 to January 7", "instead of $610,000". */
const older = (summary: string, is: string) => /\b(?:from|instead of|not|off|was|were)\s+$/i.test(summary.slice(0, summary.indexOf(is)));

/**
 * The older amounts and days that a summary still says, as it writes them, though a note was given others in their
 * place. One that another note of the conversation still names, or that stands beside its new one, is left out. A
 * promise that only repeats the older one, where it is struck as on a ticket, does not count as naming it.
 * read: the day of the conversation.
 */
export function staleIn(summary: string, notes: Note[], read: string): string[] {
  const holdsNew = (c: CorrectedAway) => (typeof c.was === "string" ? (saidDays(c.now ?? "", read) ?? []).some((d) => dayForm(d.day).test(summary)) : numbers(summary).some((x) => numbers(c.now ?? "").includes(x)));
  const stale = notes.filter((n) => n.verdict === "approved" || n.verdict === "edited").flatMap((n) => {
    const words: CorrectedAway[] = n.ai_statement && n.ai_statement.trim() !== n.statement.trim() ? correctedAway(n.ai_statement, n.statement, read) : [];
    const day: CorrectedAway[] = n.day_was && n.follow_up_date && !words.some((c) => c.was === n.day_was) ? [{ was: n.day_was, now: longDay(n.follow_up_date), said: n.statement }] : [];
    const others = notes.filter((x) => x !== n && x.verdict !== "declined");
    const change = { statement: n.statement, before: n.ai_statement, at: "", checked: true, by_user: true };
    const stands = (x: Note) => (x.section === "next_steps" && words.length ? amountParts(x.statement, [change], [], read).map((p) => (p.now === undefined ? p.text : " ")).join("") : x.statement);
    const gone = [...words, ...day].filter((c) => c.now && !holdsNew(c) && !others.some((x) => x.follow_up_date === c.was || namesGone(stands(x), [c])));
    return stillThere(summary, gone).map((c) => c.is).filter((is) => !older(summary, is));
  });
  return Array.from(new Set(stale));
}

const MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
/** Whether a text may mean this day: by its date, "the 30th", "December 28 or 30", its weekday, or today and tomorrow. */
function mayMean(text: string, day: string, read: string): boolean {
  const [weekday, month, date] = longDay(day).split(/,?\s+/);
  const away = (Date.parse(day) - Date.parse(read)) / 86400000;
  const near = away === 0 ? "|today|tonight|this (?:morning|afternoon|evening)" : away === 1 ? "|tomorrow" : "";
  return dayForm(day).test(text) || new RegExp(`\\b(?:${date}(?:st|nd|rd|th)|${month.slice(0, 3)}[a-z]*\\b[^.]*\\b${date}${near})\\b|\\b${weekday}(?!,?\\s+(?:${MONTHS})[a-z]*\\.?\\s+\\d)`, "i").test(text);
}

/** What kind of amount stands in these words. */
const AMOUNT_KINDS = [/\b(?:list(?:ed|ing|s)?|asking)\b/i, /\b(?:floor|under|below|less\s+than|lower\s+than|lowest|minimum|at\s+least)\b/i, /\b(?:budget|up\s+to|at\s+most|more\s+than|maximum|max|ceiling|approved|top)\b/i, /\b(?:offer\w*|counter\w*)\b/i];
const kindsIn = (words: string) => AMOUNT_KINDS.filter((k) => k.test(words));
/** The part of a sentence around these signs: up to "and", "but", "with", a comma or the end of the sentence. A comma inside an amount is none. */
function partAround(text: string, start: number, end: number): string {
  const edge = /,(?=\s)|[;:]|[.!?](?=\s|$)|\b(?:and|but|with)\b/gi;
  const [front, behind] = [text.slice(0, start), text.slice(end)];
  const from = [...front.matchAll(edge)].at(-1);
  return `${front.slice(from ? from.index + from[0].length : 0)} ${behind.slice(0, behind.search(edge) < 0 ? undefined : behind.search(edge))}`;
}

/** Which one of several is meant: "the second showing". "First Bank" is a name. */
const WHICH = [/\b(?:first|1st|initial)\b|^\s*First\s+(?=\p{Ll})/u, /\b(?:second|2nd)\b|^\s*Second\s+(?=\p{Ll})/u, /\b(?:third|3rd)\b/, /\b(?:other|another|neighbou?r(?:s|ing|['\u2019]s)?|comps?|comparables?|similar|nearby|next\s+door|across\s+the\s+street|down\s+the\s+(?:street|road)|back-?up|rentals?|re-?inspections?)\b/i, /\bcounter[- ]?offer/i, /\b(?:old|current|former)\s+(?:house|home|place|condo)\b/i, /\bnew\s+(?:house|home|place|condo)\b/i];
/** What the bank approved is no budget, a counter is no offer, and what is left for the seller is no price. */
const WHICH_AMOUNT = [...WHICH, /approv/i, /\bcounter/i, /\bnet(?:s|ted|ting)?\b/i];
/** A paper made at a price is no other price: "Walter will send a net sheet at the $489,000 list price". Comps that sold or are listed at one are. */
const PAPERS = /\bnet\s+sheets?\b|(?<=\b(?:sends?|sending|emails?|emailing|texts?|brings?|shares?|gives?|gets?|makes?|builds?|runs?|pulls?|prepares?|preparing|puts?|finish(?:es)?|updates?|reviews?)\s[^,;.]*)\b(?:comps?(?:\s+sheets?)?|comparable\s+sales|comparables)\b(?!\s+(?:(?:that|which)\s+)?(?:are|is|were|was|have|sold|sell|selling|list(?:ed)?|priced|going|went|came|under|over|around|near|between|up|below|above|for\s+\$|at\s+\$)(?!\p{L}))/giu;
const differs = (a: string, b: string, which: RegExp[]) => which.some((w) => w.test(a) !== w.test(b));
/** Said of any amount. What is left tells which one it is: the roof, the condo. */
const OF_ANY_AMOUNT = new Set("list listed listing price priced asking budget ceiling floor maximum minimum lowest under below least most more than less approved approval preapproved offer offered offering counter countered cost costing total amount agreed ready willing spend afford paying pays going goes takes worth roughly nearly start starting buying selling sells sell both they their would only currently write writes prepare prepares send sends email emails confirm confirms description text letter summary sheet decided wants".split(" "));
const tellsOf = (words: string) => thingsIn(withoutPlaces(words)).filter((w) => !OF_ANY_AMOUNT.has(w));
/** Said of any day, and of any promise with one. */
const OF_ANY_DAY = new Set("scheduled planned moved moving postponed pushed rescheduled booked confirmed confirm happens happening takes taking comes coming goes going starts begins held promised promises agreed plans available ready both either morning afternoon evening they their there would could should also gets give gives giving provide sends sending emails finish free".split(" "));
const kindOfDay = (w: string) => (/^(?:photo|picture|shoot|session)/.test(w) ? "photo" : /^(?:inspect|apprais|clos|show|tour|sign)/.exec(w)?.[0] ?? w);
const dayTellsOf = (words: string) => thingsIn(withoutPlaces(words)).filter((w) => !OF_ANY_DAY.has(w)).map(kindOfDay);
/** What makes another matter of a day when only the summary says it: "cannot be on", "the report of the inspection", "will send the photos". In "the checklist before the photo visit on" the day is still that of the visit. */
const STILL_ITS_DAY = "(?![^]*\\b(?:before|for|about|confirm\\p{L}*|that|when)\\b)";
const ANOTHER_MATTER = [/\b(?:not|no|never|cannot|unless|if|until|instead)\b|n['\u2019]t\b/iu, new RegExp(`\\b(?:reports?|results?|invoices?|bills?|cop(?:y|ies)|ready|paid|pays?|costs?|fees?|contingency|deadline|sends?|sent|emails?|emailed|delivers?|delivered|uploads?|shares?|gets?|texts?|mails?)\\b${STILL_ITS_DAY}`, "iu")];
/** An amount that a text denies or only weighs: "cannot be", "advised against", "if the list price is". */
const ONLY_WEIGHED = /\b(?:not|no(?!\s+(?:more|less|lower|higher)\s+than)|never|cannot|unless|if|until|against|refus\w*|reject\w*|whether|would|could|may|might|too)\b|n['\u2019]t\b/i;
const namesOf = (words: string) => namesIn(withoutPlaces(words)).flatMap((n) => n.split(/\s+/)).filter((n) => !NO_NAME.has(n));
/** Whose it is: "Dana's budget", "Marcus has a budget". */
const whose = (words: string) => [...words.matchAll(/(\p{Lu}[\p{L}-]+)(?=['\u2019]s\b|\s+has\b)/gu)].map((m) => m[1]);
/** Both lists say something, and nothing the same. */
const noneShared = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && !a.some((w) => b.includes(w));
const lacks = (a: string[], b: string[]) => a.some((w) => !b.includes(w));

/** In front of an amount or a day that the text itself calls the older one: "moved from January 5". */
const WAS_BEFORE = /\b(?:from|instead of|not|off|was|were)\s+$/i;

/** "Nora closes on", "The sale closed by", "They will close escrow on" tell of the closing. */
const CLOSES = /\bclos(?:es?|ed)\b(?=\s+(?:escrow\s+|the\s+(?:sale|deal|purchase)\s+)?(?:on|by|before)\s)/gi;
/** Who or what closes, where that is a closing. A bank, an office or an offer window that closes on a day is another matter, and so is what "is closed". */
const closing = (text: string) => text.replace(CLOSES, (word, at: number) => {
  const front = text.slice(0, at).split(/[,;.]\s|\b(?:and|but|while|whether|if|that|when|until|because|so)\s/).at(-1)!;
  return /\b(?:is|are|be|been|was|were)\s+$/i.test(front) || thingsIn(front.replace(/\b(?:sale|deal|purchase|escrow|condo|townhouse|property|quick|fast|buyers?|able|hopes?|hoping|plans?|planning|ready|expects?|expected|scheduled|set)\b/gi, " ")).length ? word : "closing";
});

/** Where a new sentence begins, or what stands behind another day. */
const AFTER_A_DAY = new RegExp(`[.;!?]\\s|\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d{1,2}\\b`);
/** One day for two things: "The inspection and the appraisal are on", "send the comps and the net sheet by". A verb behind "and" begins a part of its own: "and close by", "and the photo visit moved to". */
const NO_VERB = "(?!(?:is|was|has|had|goes|comes|starts|begins|happens|takes|ends|moves|moved|can|could|should|would|must|may|might|needs?|wants?|close|go|list|sell|send|move|start|finish|sign|visit|meet|see|tour|have|get|buy|be)\\b)";
const A_THING = `(?:the|an?|his|her|their|its|our|\\p{L}+['\u2019]s)\\s+(?:${NO_VERB}[^\\s,;]+\\s+){1,8}?`;
const JOINT = new RegExp(`^(.*?)(,)?\\s+(?:and|as\\s+well\\s+as|plus|&)\\s+(${A_THING}|(?:${NO_VERB}\\p{L}+\\s+){1,2})((?:are|were|will)\\s+(?:[^\\s,;]+\\s+){0,4})?(?:(?:on|by|for|before|to|until)\\s+)?$`, "isu");
/** In front of a comma and "and" only a list: "The inspection, the appraisal, and the photos are on". */
const A_LIST = /^(?:[^\s,]+\s+){0,5}[^\s,]+(?:,\s+(?:[^\s,]+\s+){0,3}[^\s,]+)+$/;
/** Whether the words in front of a day give it to two things, of which the corrected sentence names only one. */
function forTwo(front: string, before: string): boolean {
  const both = JOINT.exec(front.split(new RegExp(`[.;!?]\\s|\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d{1,2}\\b`)).at(-1)!);
  if (!both || (both[2] && !A_LIST.test(both[1].trim()))) return false;
  const [a, b, mine] = [both[1], both[3], before].map(thingsIn);
  return a.length > 0 && b.length > 0 && !(a.some((w) => !b.includes(w) && mine.includes(w)) && b.some((w) => !a.includes(w) && mine.includes(w)));
}
/** One day behind two things to do: "Walter will send comps and call the lender by". Who closes on a day does only that on it, and "and booked the inspection for" tells of something else. */
const TWO_TO_DO = /\b(?:will|can|should|must|has\s+to|have\s+to|needs?\s+to|wants?\s+to|to|\p{Lu}[\p{L}-]*\s+(?=\p{Ll}+s\s))\s*([^;]*?),?\s+(?:and|then|&)\s+((?:then\s+|also\s+)?(?!(?:the|an?|his|her|their|its|our|two|three|four|five|clos\p{L}*|\p{L}+ed)\s)\p{Ll}[^;,]*?)\s+(?:(?:on|by|for|before|until)\s+)?$/u;
/** Whether the words in front of a day give it to two things to do, and the corrected sentence does not say both. In doubt it does. */
function twoToDo(front: string, before: string): boolean {
  const both = TWO_TO_DO.exec(front.split(new RegExp(`[.;!?]\\s|\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d{1,2}\\b`)).at(-1)!);
  // What has a verb of its own behind it is a part of its own: "and inspectors will come on".
  if (!both || /\b(?:is|are|was|were|will|has|have|had|can)\b/.test(both[2])) return false;
  return !both.slice(1).every((part) => (part.match(/\p{L}{4,}/gu) ?? []).every((w) => before.toLowerCase().includes(w.toLowerCase())));
}
/** "After the inspection Colleen will send the net sheet on": the inspection only says when. */
const onlyWhen = (front: string, word: string) => new RegExp(`\\b(?:after|before|following|once)\\s+(?:\\p{L}+\\s+){0,3}?${word}(?!\\p{L})`, "iu").test(front);

/** In front of a day that only ends the time for a thing: "by", "by 5 PM on". What has to close by a day does not close on it. */
const DEADLINE = /\b(?:by|due|until|no\s+later\s+than)\s+(?:(?:on|the\s+end\s+of|noon|midnight|\d{1,2}(?::\d\d)?(?:\s?[ap]\.?m\.?)?),?\s+)*$/i;

/** In front of a day that is only a limit: "has to happen before". */
const LIMIT = /\b(before|after|since|through)\s+(?:(?:on|noon|midnight|\d{1,2}(?::\d\d)?(?:\s?[ap]\.?m\.?)?),?\s+)*$/i;
/** Whether a day is one of two, or another day is counted from it: "on Monday, January 4 or", "two days before the photos". */
const loose = (text: string, p: { start: number; end: number }) => {
  const front = text.slice(0, p.start).split(/[.;!?]\s/).at(-1)!;
  const behind = text.slice(p.end).split(/[.;!?](?=\s|$)/)[0];
  const date = `(?:\\p{L}+day\\b|(?:${MONTHS})[a-z]*\\.?\\s+\\d)`;
  return /\b(?:(?:or|either|between)|(?<=\b\d{1,2}(?:st|nd|rd|th)?,?\s+)and)\s+(?:on\s+)?$/i.test(front)
    || new RegExp(`^(?:,?\\s+|[^,]*\\b)or\\b|^,?\\s+(?:and|to|through|until)\\s+(?:on\\s+)?${date}|\\bat\\s+the\\s+(?:earliest|latest)\\b`, "iu").test(behind)
    || [front, behind].some((t) => /\b(?:days?|weeks?|right|just|shortly)\s+(?:before|after|earlier|later|ahead)\b|\bahead\s+of\b/i.test(t));
};

/** shared: it is said once for this thing and for another one. apart: it is most likely of another one of the same kind. sure: nothing around it speaks against the same. */
type Place = { start: number; end: number; about: "same" | "other" | "unsure" | "shared" | "apart"; sure: boolean };
/** Where a text says what a correction took out of a sentence, and whether it says it of the same thing there. */
function placesOf(text: string, before: string, c: CorrectedAway, read: string): Place[] {
  const by = (sentence: string, at: number) => DEADLINE.test(sentence.slice(0, at));
  const homes = [before, text].map(addresses);
  const elsewhere = homes[0].length > 0 && homes[1].length > 0 && !homes[0].some((a) => homes[1].some((b) => samePlace(a, b)));
  const own = whereNamed(before, c)[0];
  const about = (p: { start: number; end: number; another: boolean }): Place["about"] => {
    if (elsewhere || p.another) return "other";
    if (typeof c.was === "string") {
      const thing = (words: string) => thingOf(closing(words), c.was as string, read);
      const [mine, theirs] = [thing(before), thing(text)];
      if (!mine?.word || !theirs?.word) return "unsure";
      if (twoToDo(text.slice(0, p.start), before)) return "shared";
      const part = partAround(text, p.start, p.end);
      // Of a sentence with several parts the one the day stands in says whose it is: "After the inspection, Colleen will send the net sheet on".
      const from = [...text.slice(0, p.start).matchAll(/[,;]\s|\b(?:and|but|while)\s/g)].at(-1);
      const near = from && thing(text.slice(from.index + from[0].length));
      // As in the notes: who inspects the roof, and a call about the inspection, keep their day when the inspection moves.
      if (ofAnotherPart(part, before) || (CALLS_ABOUT.test(text.slice(0, p.start)) && !CALLS_ABOUT.test(before.slice(0, own?.start)))) return "other";
      if (!otherThing(mine, theirs) && forTwo(text.slice(0, p.start), before)) return "shared";
      // "Next steps: send comps and call the lender by": the day may be that of the comps too, which stand in front of "and" or a comma without a day of their own.
      if (from && /^(?:and|,)\s$/.test(from[0]) && near?.words.length && otherThing(mine, near) && own && by(before, own.start) && by(text, p.start)) {
        const front = thingsIn(text.slice(0, from.index).split(AFTER_A_DAY).at(-1)!.toLowerCase());
        if ([mine.word, ...mine.words].some((w) => front.includes(w.replace(/s$/, "")))) return "shared";
      }
      if (otherThing(mine, theirs) || (near?.words.length && otherThing(mine, near))) return "other";
      if (mine.word !== theirs.word && onlyWhen(closing(text).slice(0, p.start), mine.word)) return "other";
      // "The home inspection is on" beside a septic inspection that moved, and "the inspections are on" beside one of them.
      if (ofAnotherPart(before, part) || (own && differs(partAround(before, own.start, own.end), part, WHICH))) return "apart";
      if (theirs.word === `${mine.word}s`) return "shared";
      if (own && by(before, own.start) === by(text, p.start)) return "same";
      // "The condo inspection on" and "the condo net sheet by": one is due by a day, the other is on it, and only the condo is in both.
      return mine.word.replace(/s$/, "") === theirs.word.replace(/s$/, "") ? "unsure" : "other";
    }
    const [mine, theirs] = [own ? partAround(before, own.start, own.end) : "", partAround(text, p.start, p.end)];
    const [kinds, others] = [mine, theirs].map(kindsIn);
    const [things, those] = [mine, theirs].map(tellsOf);
    if (kinds.length && others.length ? !kinds.some((k) => others.includes(k)) : !kinds.length && !others.length && !thingsIn(mine).some((w) => thingsIn(theirs).includes(w))) return "other";
    if (forTwo(text.slice(0, p.start), before)) return "shared";
    if (differs(mine.replace(PAPERS, " "), theirs.replace(PAPERS, " "), WHICH_AMOUNT) || (lacks(things, those) && lacks(those, things)) || noneShared(whose(mine), whose(theirs))) return "apart";
    return kinds.length && others.length ? "same" : "unsure";
  };
  /** Words that name no kind of amount say it only by the thing itself: "The roof repair costs". That is enough for a strike, and not to say that a place is of another note: a gift can be told in two ways. */
  const sameThings = (p: { start: number; end: number }) => {
    const [mine, theirs] = [own ? partAround(before, own.start, own.end) : "", partAround(text, p.start, p.end)];
    const [things, those] = [mine, theirs].map(tellsOf);
    return typeof c.was === "number" && !kindsIn(mine).length && !kindsIn(theirs).length && things.length > 0 && !lacks(things, those) && !lacks(those, things);
  };
  /** In doubt it is not the same: another person, another hour, another kind of amount beside this one. */
  const certain = (p: { start: number; end: number }) => {
    const part = partAround(text, p.start, p.end);
    // A word that both say is no name of somebody else, also where the sentence begins with it: "Listing photos are set for".
    const said = part.replace(/^\s*\p{Lu}[\p{L}-]*/u, (w) => (c.said.toLowerCase().includes(w.trim().toLowerCase()) ? w.toLowerCase() : w));
    const mine = own ? partAround(before, own.start, own.end) : "";
    if (typeof c.was === "string") {
      if (!own || LIMIT.exec(text.slice(0, p.start))?.[1].toLowerCase() !== LIMIT.exec(before.slice(0, own.start))?.[1].toLowerCase() || (loose(text, p) && !loose(before, own))) return false;
      const [things, those] = [mine, part].map((x) => dayTellsOf(closing(x)));
      return !ANOTHER_MATTER.some((w) => w.test(part) && !w.test(before)) && !(lacks(things, those) && lacks(those, things)) && !noneShared(whose(mine), whose(part)) && [said, closing(said)].some((x) => !anotherOne(x, thingOf(closing(text), c.was as string, read), undefined, before, c.said));
    }
    if (ONLY_WEIGHED.test(part) && !ONLY_WEIGHED.test(before)) return false;
    // "They cut the list price by $20,000" is no price.
    if (/\bby\s+$/i.test(text.slice(0, p.start)) !== /\bby\s+$/i.test(before.slice(0, own?.start))) return false;
    return !lacks(kindsIn(mine).map(String), kindsIn(part).map(String)) && !lacks(kindsIn(part).map(String), kindsIn(mine).map(String)) && !noneShared(namesOf(before), namesOf(part));
  };
  return whereNamed(text, c).map((p) => ({ start: p.start, end: p.end, about: about(p) })).map((p) => ({ ...p, sure: (p.about === "same" || (p.about === "unsure" && sameThings(p))) && certain(p) }));
}

/** What a client has at more than one home, so that an address tells which one it is. */
const SEVERAL_HOMES = /\b(?:tours?|showings?|open\s+houses?)\b/i;
/**
 * Whether what the summary says around a place fits another note better than the corrected one: it names a word, a person or a home
 * that this note has and the corrected one lacks, "The backup offer is", or the corrected one names one that neither has.
 */
function fitsBetter(summary: string, p: Place, other: string, before: string, c: CorrectedAway, read: string): boolean {
  const at = whereNamed(other, c)[0];
  if (!at) return false;
  const [here, there] = [partAround(summary, p.start, p.end), other];
  const words = (text: string) => [...(typeof c.was === "string" ? dayTellsOf : tellsOf)(text), ...namesOf(text)];
  const own = whereNamed(before, c)[0];
  const mine = own ? partAround(before, own.start, own.end) : "";
  const mayBeIts = placesOf(summary, other, c, read).some((o) => o.start === p.start && (o.about === "same" || o.about === "unsure"));
  return words(here).some((w) => words(there).includes(w) && !words(before).includes(w)) || (mayBeIts && (words(mine).some((w) => !words(here).includes(w) && !words(there).includes(w)) || (SEVERAL_HOMES.test(mine) && addresses(mine).length > 0 && !addresses(here).length && !addresses(there).length))) || addresses(here).some((a) => addresses(there).some((b) => samePlace(a, b)) && !addresses(before).some((b) => samePlace(a, b)));
}

/** Whether words behind an amount take it from there: "and the bank has approved Dana for that amount". */
const sameAmount = (text: string, p: Place) => /\b(?:that|the\s+same|this)\s+(?:amount|price|figure|number|much)\b/i.test(text.slice(p.end));

/** Whether words of a text take their day from this place: "the appraisal is the same day". Behind another date they mean that one. */
const sameDay = (text: string, p: Place) => /\bsame\s+day\s+as\b/i.test(text) || /\b(?:same\s+(?:day|date|morning|afternoon|evening)|that\s+(?:day|morning|afternoon|evening)|the\s+(?:next|following)\s+day|(?:the|a)\s+day\s+(?:before|after|earlier|later))\b/i.test(text.slice(p.end).split(new RegExp(`\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d`))[0]);

/** Every hour and part of the day that a text names. */
const clock = (text: string) => [...hours(text), ...(text.toLowerCase().match(/\b(?:morning|afternoon|evening|tonight|night|o['\u2019]clock|around|between)\b/g) ?? [])];
/** Each hour of the first text stands in the second one. */
const within = (a: string[], b: string[]) => a.every((x) => b.some((y) => sameHour(x, y)));
/**
 * How far a struck day reaches, and what stands in its place. The hour goes with it when the note was given both: "Tuesday, January 5 at
 * 9 AM". Null where the summary would give the new day an hour that nobody said. whole: the older and the newer sentence without them.
 */
function dayWithHour(summary: string, p: Place, was: string, before: string, n: Reworded, now: string, read: string): { end: number; now: string; whole?: [string, string] } | null {
  const [had, has] = [before, n.statement].map(clock);
  // "January 5, at 9 AM" is one part.
  const joined = `${summary.slice(0, p.end)}${summary.slice(p.end).replace(/^,(?=\s+(?:at|from|between|around|about|in|noon|midnight|\d))/i, " ")}`;
  const kept = within(had, has) && within(has, had);
  // Another hour can also stand at the head of the sentence: "At 9 AM, Dale inspects the home on".
  const head = summary.slice(0, p.start).split(new RegExp(`[.!?]\\s+(?=\\p{Lu})|\\b(?:${MONTHS})[a-z]*\\.?\\s+\\d{1,2}\\b`, "u")).at(-1)!;
  const part = clock(partAround(joined, p.start, p.end));
  const here = kept ? part : [...new Set([...clock(head), ...part])];
  // "It starts at 9 AM" in the next sentence would seem to be the hour of the new day.
  if (!here.length && !kept && clock(summary).some((x) => within([x], had))) return null;
  if (!here.length || (kept && within(here, had))) return { end: p.end, now };
  const only = (text: string, is: (day: string) => boolean) => { const found = (saidDays(text, read) ?? []).filter((d) => is(d.day)); return found.length === 1 && found[0].time ? found[0] : null; };
  const [s, b, w] = [only(summary, (d) => d === was), only(before, (d) => d === was), only(n.statement, (d) => longDay(d) === now)];
  if (!s || !b || !w || s.start !== p.start || s.time !== b.time) return null;
  // One hour in all three, the one behind the day: "at 9 AM until noon" is more than that.
  if ([here, had, has].some((x) => x.length !== 1)) return null;
  return { end: s.end, now: n.statement.slice(w.start, w.end), whole: [before.slice(0, b.start) + before.slice(b.end), n.statement.slice(0, w.start) + n.statement.slice(w.end)] };
}

type Reworded = Pick<Fact, "id" | "event_id" | "statement" | "verdict" | "corrected_from" | "summary_newer">;

/** The words of a sentence without what a correction took out of it. */
const withoutGone = (text: string, away: CorrectedAway[]) => away.reduce((rest, c) => stillThere(rest, [c]).reduce((t, { is }) => t.split(is).join(" "), rest), text).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";

/**
 * A summary beside the notes the User corrected since it was written: an older amount or day is struck, with the new one
 * behind it. older: it may still say something else that was corrected, so the page says that it was written before.
 */
export function summaryNow(summary: string, notes: Reworded[], read: string): { parts: AmountPart[]; older: boolean } {
  const marks: { start: number; end: number; now: string }[] = [];
  let older = false;
  for (const n of notes.filter((f) => rewordedSince(f))) {
    const before = n.corrected_from as string;
    const away = correctedAway(before, n.statement, read);
    let [had, has] = [before, n.statement];
    for (const c of away) {
      const named = placesOf(summary, before, c, read);
      const holdsNew = c.now !== null && namesGone(summary, correctedAway(n.statement, before, read));
      // The other notes that had this day or amount when the summary was written, by where the summary says it of them.
      const others = notes.filter((x) => x !== n && x.verdict !== "declined").flatMap((x) => {
        const words = rewordedSince(x) ? (x.corrected_from as string) : x.statement;
        if (!namesGone(words, [c])) return [];
        const moved = rewordedSince(x) ? correctedAway(words, x.statement, read).find((o) => o.was === c.was) : undefined;
        const theirs = placesOf(words, before, c, read);
        // One that says it of this thing and of another one leaves open whose a place is.
        if (!moved && theirs.some((p) => p.about === "shared")) return [[]];
        // One that was given the same new one, or that speaks of the same thing, changes nothing here.
        if (moved ? moved.now === c.now : theirs.length && theirs.every((p) => p.about === "same")) return [];
        return [placesOf(summary, words, c, read).filter((p) => p.about === "same").map((p) => p.start)];
      });
      const ofAnother = (p: Place) => others.some((o) => o.includes(p.start));
      // A note that stands and gives it to another thing: whose the place in the summary is cannot be known for certain.
      const rival = notes.some((x) => x !== n && x.verdict !== "declined" && namesGone(x.statement, [c]) && !placesOf(x.statement, before, c, read).every((p) => p.sure));
      const better = (p: Place) => notes.some((x) => x !== n && x.verdict !== "declined" && fitsBetter(summary, p, rewordedSince(x) ? (x.corrected_from as string) : x.statement, before, c, read));
      const only = named.filter((p) => !WAS_BEFORE.test(summary.slice(0, p.start))).length === 1;
      const reach = (p: Place) => (typeof c.was === "string" ? dayWithHour(summary, p, c.was, before, n, c.now ?? "", read) : { end: p.end, now: c.now ?? "" });
      // A strike is drawn only where all of it is certain. In every other case the line stands.
      const sure = (p: Place) => p.sure && c.now !== null && !holdsNew && only && !rival && !better(p) && !ofAnother(p) && !(typeof c.was === "string" ? sameDay : sameAmount)(summary, p) && reach(p) !== null;
      // What the summary itself calls the older one is right as it stands, and so is what it surely says of another note.
      const places = named.filter((p) => !WAS_BEFORE.test(summary.slice(0, p.start)) && !(p.about === "other" && ofAnother(p)));
      if (places.length ? !places.every(sure) : !named.length && (typeof c.was === "number" ? numbers(summary).some((x) => same((c.was as number) / 100, x)) : mayMean(summary, c.was, read))) older = true;
      // "Be home on Monday" may mean the day that is struck in front of it.
      if (typeof c.was === "string" && places.some((p) => sure(p) && mayMean(summary.slice(0, p.start) + " " + summary.slice(p.end), c.was as string, read))) older = true;
      for (const p of places.filter(sure)) {
        const { end, now, whole } = reach(p)!;
        if (marks.some((m) => m.start < end && p.start < m.end)) continue;
        marks.push({ start: p.start, end, now });
        // The hour is right again too, unless the summary says it once more: "Dale rings at 9 AM".
        if (whole && !clock(summary.slice(0, p.start) + summary.slice(end)).some((h) => hours(before).some((x) => sameHour(h, x)))) [had, has] = whole;
      }
    }
    if (withoutGone(had, away) !== withoutGone(has, correctedAway(n.statement, before, read))) older = true;
  }
  const parts: AmountPart[] = [];
  let at = 0;
  for (const m of marks.sort((a, b) => a.start - b.start)) {
    parts.push({ text: summary.slice(at, m.start) }, { text: summary.slice(m.start, m.end), now: m.now });
    at = m.end;
  }
  return { parts: [...parts, { text: summary.slice(at) }].filter((p) => p.text), older };
}

/**
 * The amount or day that this note, which nobody has checked yet, still says as it was before the User corrected it in another
 * note of the same conversation. parts: the note as the screen shows it. What is struck there is not said any more.
 */
export function stillSays(note: Reworded, notes: Reworded[], read: string, parts: AmountPart[] = [{ text: note.statement }]): string | null {
  if (note.verdict === "declined") return null;
  const said = parts.map((p) => (p.now === undefined ? p.text : "_".repeat(p.text.length))).join("");
  for (const n of notes) {
    if (n.id === note.id || n.event_id !== note.event_id || n.verdict === "declined" || !n.corrected_from || n.corrected_from === n.statement) continue;
    for (const c of correctedAway(n.corrected_from, n.statement, read)) {
      const place = placesOf(said, n.corrected_from, c, read).find((p) => p.about === "same" || p.about === "shared" || (p.about === "unsure" && typeof c.was === "number"));
      if (place && !WAS_BEFORE.test(said.slice(0, place.start))) return said.slice(place.start, place.end);
    }
  }
  return null;
}

/**
 * The amounts and full dates that a summary names and no note of its conversation does, as the summary writes them.
 * Declined notes count, and so do the day of a note and the value it changed from. Where a note may mean the same, and
 * for the day of the conversation itself, nothing is said.
 */
export function inNoNote(summary: string, notes: Pick<Fact, "statement" | "changed_from" | "follow_up_date" | "follow_up_condition">[], read: string): string[] {
  const said = notes.flatMap((n) => [n.statement, n.changed_from ?? "", n.follow_up_condition ?? ""]);
  const known = said.flatMap(numbers);
  const missing = stillThere(summary, correctedAway(summary, "", read)).filter(({ was }) =>
    typeof was === "number" ? !known.some((k) => same(was / 100, k)) : was !== read && !notes.some((n) => n.follow_up_date?.slice(5) === was.slice(5)) && !said.some((text) => mayMean(text, was, read)),
  );
  return missing.map((m) => m.is).filter((is) => !older(summary, is)).sort((a, b) => summary.indexOf(a) - summary.indexOf(b));
}
