/**
 * What changed for a client while one of their tickets was open. The words of a ticket stay as they were written, so
 * the ticket and the User's request show this beside them: a corrected price, a requirement that moved.
 */
import type { ChangedSince } from "@/lib/types";
import { correctedAway, lessOften, namedLess, namesGone, type CorrectedAway } from "@/lib/client/amounts";
import { olderDay } from "@/lib/client/otherDay";
import { saidDays } from "@/lib/client/figures";
import { bareYears, ownThings } from "@/lib/client/years";
import { addresses, dayForm, longDay, samePlace, withoutCorrection } from "./work";

/** The most that is sent with a ticket. */
const MOST = 5;

/** The ticket whose changes are looked for. */
export interface ChangeTask {
  id: string;
  project_id: string;
  agent_id: string;
  title: string;
  description: string;
  status: string;
  created_at: string;
  delivered_at: string | null;
  /** What the User did with the finished work. Null until it was used. */
  agent_feedback?: string | null;
  origin_fact_id?: string | null;
  /** Its first draft, or the text it was delivered with. Null when there is none, or when the work is a file nobody here reads. */
  text?: string | null;
  /** The words of a delivered file that can hold a day or an amount in a form nobody here reads. It is a work without a text, and only who somebody is or a phone number is looked for in it. */
  file_words?: string | null;
  /** What the promise behind it says now. */
  promise?: string | null;
  /** The day of the conversation it was opened from, or the day it was written down without one. YYYY-MM-DD. */
  said_on?: string;
}

export interface ChangeNote {
  id: string;
  section: string;
  tag: string | null;
  subject?: string | null;
  statement: string;
  verdict: string;
  change_type: string;
  changed_from: string | null;
  supersedes_id: string | null;
  resolved_at: string | null;
  /** The conversation it is from. */
  event_title?: string;
  /** The day of that conversation, YYYY-MM-DD. */
  event_day?: string;
  created_at: string;
  /** Whether its conversation has been checked. */
  checked: boolean;
  /** The User said that it is not true, and the VA has not settled that yet. */
  denied?: { at: string; by: string };
}

/** One change of the words of a note, or that it was taken away as not true. */
export interface WordStep {
  at: string;
  /** What the note said until then. */
  from: string;
  /** What it says since. Null: it was taken away. */
  to: string | null;
  /** The User corrected it, or gave the answer it was changed after. Otherwise a VA changed it. */
  byUser: boolean;
  /** With byUser: the User only answered a question, and the VA wrote these words after it. */
  answered?: true;
  /** Another note said it until then, from this time on. That note is gone, and this one stands again. */
  since?: string;
  /** When it was taken back. */
  undone?: string;
  /** A VA wrote it while the conversation was checked for the first time. */
  early?: true;
}

type WordRow = { action: string; detail: { answer?: string; not_right?: string; verdict?: string; statement?: string | null; before_statement?: string; undo?: boolean; since?: string } | null; at: string };
/** The rows of the log that tell the words of a note. */
export const WORDS = ["fact.correct", "fact.correct_undo", "fact.answer", "fact.answer_undo", "fact.settle", "fact.not_true", "fact.words"];

/** The changes of the words of one note, from its rows, both oldest first. */
export function wordSteps(rows: WordRow[]): WordStep[] {
  const acts: { way: string; step: WordStep | null; back?: string }[] = [];
  let answered = false;
  for (const { action, detail: d, at } of rows) {
    const way = action.replace("_undo", "");
    const settles = action === "fact.settle" && answered;
    // Said again after Undo, the last row tells which kind of answer stands.
    if (way === "fact.answer") answered = way === action && d?.answer === "answer" && !d.not_right;
    if (way !== action || d?.undo) {
      const last = acts.findLast((a) => a.way === way && !a.back);
      if (last) last.back = at;
      continue;
    }
    const from = action === "fact.not_true" ? d?.statement : d?.before_statement;
    const to = action === "fact.not_true" || (action === "fact.settle" && d?.verdict === "declined") ? null : d?.statement;
    // An answer in her own words, and a yes or a no, change no words. The answer is taken back like any other.
    const none = typeof from !== "string" || to === undefined || from === to || (action === "fact.answer" && d?.answer !== "fix");
    acts.push({ way, step: none ? null : { at, from, to, byUser: action !== "fact.words", ...(settles ? { answered: true as const } : {}), ...(d?.since ? { since: d.since } : {}) } });
  }
  return acts.flatMap((a) => (a.step ? [a.back ? { ...a.step, undone: a.back } : a.step] : []));
}

/**
 * The steps between two times. One that was made and taken back between them is none, and one from before them that was
 * taken back between them is a step the other way. What another note said for a while counts only where that note was
 * there at the first of them.
 */
export function stepsIn(steps: WordStep[] | undefined, from: number, to = Infinity): WordStep[] {
  const during = (iso: string) => Date.parse(iso) > from && Date.parse(iso) <= to;
  const found: WordStep[] = [];
  let back = "";
  for (const s of steps ?? []) {
    if (s.since && during(s.since)) continue;
    if (!s.undone || !during(s.undone)) {
      if (during(s.at)) found.push(s);
      continue;
    }
    if (during(s.at)) back = s.undone;
    else if (s.to !== null) found.push({ at: s.undone, from: s.to, to: s.from, byUser: s.byUser, ...(s.answered ? { answered: s.answered } : {}), ...(s.early ? { early: s.early } : {}) });
  }
  const last = found.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  // What stands again was said again at that time.
  if (last && Date.parse(back) > Date.parse(last.at)) found[found.length - 1] = { ...last, at: back };
  return found;
}

const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim().toLowerCase();

/* ---------- Which notes can matter to a request ---------- */

/** Price and budget, criteria, properties and dates. A list price or an offer that was agreed is filed as a decision. */
const MATTERS = ["budget", "decisions", "needs", "properties", "timeline"];
/** A day that was arranged stands under Promises. It is told when a newer note gave it another day, hour or amount. */
const PROMISES = "next_steps";

const MONEY = /\$\s?\d|\b\d[\d,.]*\s?(?:k|percent)\b|\d\s?%/i;
const tidy = (amount: string) => amount.replace(/[\s,]|\.$/g, "").toLowerCase();
const amounts = (text: string) => (text.match(/\$\s?\d[\d,.]*\s?k?\b|\b\d[\d.]*\s?%/gi) ?? []).map(tidy);

/** What a change is about. */
type Topic = "price" | "list price" | "approval" | "loan" | "criteria" | "home" | "dates" | "open house" | "other";

const OPEN_HOUSE = /\bopen house\b/i;
/** A down payment is said behind an amount or in front of "payment". "Goes down to $479,000" is a price. */
const DOWN = /\bdown[ -]payment\b|(?:\$\s?\d[\d,.]*\s?k?|\d\s?%|\bpercent)\s+down\b(?!\s+to\b)/i;
const LOAN = /\b(?:loans?|mortgages?|pay-?off|owe[sd]?|balance|lender|refinanc\w*|financing|rate|gift|cash)\b/i;
const PRICE = /\b(?:pric(?:e|es|ed|ing)|list(?:ed|ing)?|asking|offers?|offered|budget|ceiling)\b/i;

const LISTED = /\b(?:list(?:ed|ing)?|asking)\b/i;
const BUDGET = /\b(?:budget|ceiling|afford|spend)\b/i;

function topicOf(n: { section: string; tag: string | null; statement: string }): Topic {
  if (OPEN_HOUSE.test(n.statement)) return "open house";
  if (n.section === "needs") return "criteria";
  if (n.section === "properties") return "home";
  if (/\bpre-?approv|\bqualif(?:y|ies|ied)\b/i.test(n.statement)) return "approval";
  if (LOAN.test(n.statement) || DOWN.test(n.statement) || n.tag === "Financing") return "loan";
  // What a home is listed at is the seller's figure.
  if (n.section === "budget" || (MONEY.test(n.statement) && PRICE.test(n.statement))) return LISTED.test(n.statement) && !BUDGET.test(n.statement) ? "list price" : "price";
  return n.section === "timeline" || /\b(?:clos(?:e|es|ing)|lease)\b/i.test(n.statement) ? "dates" : "other";
}

/** What work rests on, by the words of its title. A title can hold more than one kind. */
const RESTS_ON: [work: RegExp, on: Topic[]][] = [
  // What similar homes sold for.
  [/\b(?:comps?|comparables?|(?<!\bfor\s)sales?|sold|cma|valuation|pric(?:e|es|ing)|market)\b/i, ["price", "list price", "criteria", "home"]],
  // A search among homes.
  [/\b(?:shortlist|homes|houses|condos|townhomes|townhouses|listings|compar(?:e|ing|isons?)|side by side|budget)\b/i, ["price", "approval", "criteria", "home"]],
  // What the public is shown.
  [/\b(?:brochure|flyer|listing(?!(?<!\b(?:the|a|an|this|that|her|his|their|your|our|my|mls|new|active|pending|current)\s+listing)\s+(?:what|which|the|all|every|each|out|a|an)\b)|open house)\b/i, ["price", "list price", "home", "dates", "open house"]],
  // Getting a home ready to list, or moving. It rests on the days.
  [/\b(?:signs?|lockbox|photos?|photographer|stag(?:er|ing)|movers?|moving)\b/i, ["dates"]],
  // The money and the papers of the deal.
  [/\b(?:net sheet|proceeds|offers?|counter|mortgage|loan|lender|pre-?approval|financing|payments?|terms|contract|agreement|closing)\b/i, ["price", "list price", "approval", "loan", "home", "dates", "other"]],
];
const restsOn = (title: string): Set<Topic> => new Set(RESTS_ON.flatMap(([work, on]) => (work.test(title) ? on : [])));

const COMMON = new Set("listing listed pre about after also back been before both client date does each find from have home house into just last make more must need needs next only open other over property same send should some street than that their them then there they this those three through week weeks well were what when where which will with within would your want wants monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december".split(" "));
/** The words that can be shared. A house number is none: "2280 Perry St". */
const words = (text: string) => new Set((text.replace(/\bopen house\b/gi, "openhouse").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((w) => !COMMON.has(w) && !/^\d+$/.test(w)).map((w) => w.replace(/s$/, "")).filter((w) => !COMMON.has(w)));

/** Somebody chose, called off or let go of something. It is told like a decision, wherever it was filed. */
const DECIDED = /\b(?:no longer|any ?more|rul(?:ed|es) out|wants?|wanted|likes?|liked|loves?|loved|prefers?|favorites?|decided|agreed|accepted|rejected|declined|chose|chosen|needed|needs?|called off|cancell?ed|withdr[ae]wn?|off|sold|under contract|pending|(?:un)?available|instead|will)\b/i;
const WEEKDAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/i;
/** A street named without a number: "the Birch Hollow Road house". */
const STREET = /\b(?:[A-Z][A-Za-z']+\s+){1,3}(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy)\b/g;
/** A search among homes rests on what the client asks of a home. */
const AMONG_HOMES = /\b(?:shortlist|homes|houses|condos|townhomes|townhouses|listings|for\s+sale)\b/i;
/** Work that tells others about the home itself, where any detail of it may stand. */
const DESCRIBES = /\b(?:brochures?|flyers?|descriptions?|remarks|disclosures?|fact\s+sheets?|listing\s+(?:text|copy|page|sheet))\b|\b(?:write|draft)\b.*\blisting\b(?!\s+(?:agent|appointment|price|date|agreement|photo))/i;

/** How large a home is. Prices, homes and texts about it all rest on that. */
const SIZE = /\b(?:\d[\d,.]*|one|two|three|four|five|six)[\s-]+(?:bed(?:room)?s?|bath(?:room)?s?|square\s+(?:feet|foot)|sq\.?\s*ft|acres?)\b/i;

/** A detail of a home or of what the client looks for: the year of a roof. No size, no amount, no day and nothing anybody decided. */
function isDetail(topic: Topic, change: string): boolean {
  return (topic === "home" || topic === "criteria") && ![SIZE, MONEY, DAY, WEEKDAY, DECIDED].some((says) => says.test(change));
}

/**
 * Whether a change shares something with a request. Three ways, any of them is enough:
 * 1. The request names an amount that the change names, old or new.
 * 2. The work rests on that kind of thing, by its title: sales prices rest on prices, criteria and homes, and not on
 *    a loan balance or an open house.
 * 3. The change is not about money, and both use a word that is no name, address, weekday, month or common word, or
 *    it is about a home whose address the request names. A house that both speak of is not enough: a request for the
 *    photographer lists the open house only when it speaks of the open house.
 * A detail of a home, such as the year of its roof, needs a shared word, whatever the work rests on.
 * This rule is for every change that names no old day and no old amount of the request: see namesOld, which comes first.
 * So a decision, "no stager is needed", stands only on work that speaks of a stager or rests on that kind of thing, a
 * promise that moved only on work that speaks of the same thing, and who the people are is never told.
 */
/** What a promise does, and what a request asks for: "Ruth will email the list". It says nothing about the work. */
const DOING = new Set("asked book call check copy draft email find finish letter list look message note prepare print pull review schedule share show tell text write".split(" "));
/** Work that writes to the other side about a home, where its price is quoted: a showing asked for, its papers. */
const TO_THE_OTHER_SIDE = /\b(?:showings?|tours?|hoa|disclosures?)\b/i;
/** The address of an office is no home: "at the title office, 400 Main St". */
const OFFICE = /\b(?:office|company|escrow|bank|attorney|courthouse|city hall|notary|title|lender|branch)s?,?\s+(?:at\s+|on\s+)?\d{1,6}\s+[^,.;]+/gi;
/** A house number, a street name and a street word: "88 Dahlia Court". */
const FULL = /\b(\d{1,6})\s+(?:[NSEW]\.?\s+)?(?:[A-Z][A-Za-z']+\s+|\d+(?:st|nd|rd|th)\s+){1,3}(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)\b/g;
/**
 * A number and the next two capital words, without a street word: "41 Quail Ridge", and as well "25 Yard Signs". The day of
 * a month is no house number. It is a place only where a text says so. See placesIn.
 */
const NUMBERED = /(?<!\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)\b\d{1,6}(?!\s*[AP]M\b)(?:\s+[NSEW]\.?)?(?:\s+[A-Z][A-Za-z']+){1,2}/g;
const nameOfPlace = (text: string) => text.replace(/'s$/, "").replace(/\s+/g, " ").toLowerCase();
/** Whether a request names something like this, that only another text can tell to be a place. */
export const maybePlace = (text: string) => text.replace(FULL, " ").search(NUMBERED) >= 0;
/**
 * The places without a street word that these texts name: "41 quail ridge". Behind "at", "near" and "from", or alone, it is one.
 * Several of a thing are none. Otherwise a note writes only names large, and a request can write everything large, so there
 * it has to be what the work is for.
 */
export function placesIn(texts: string[], notes: boolean): string[] {
  return texts.flatMap((text) =>
    [...text.matchAll(NUMBERED)]
      .filter((m) => {
        const [front, behind] = [text.slice(0, m.index), text.slice(m.index + m[0].length)];
        if (/\b(?:at|near|from)\s+$/i.test(front) || m[0] === text.trim()) return true;
        const whole = nameOfPlace(m[0] + (/^(?:\s+[A-Z][A-Za-z']+)*/.exec(behind)?.[0] ?? ""));
        return !/[^s]s$/.test(whole) && (notes || /\b(?:for|of)\s+$/i.test(front));
      })
      .map((m) => nameOfPlace(m[0])),
  );
}
/** A search among homes to buy. "Similar homes that sold nearby" is none. */
const SEARCH = /\b(?:shortlist|for\s+sale|to\s+tour|to\s+see)\b/i;
/** A step in the sale of one home. A search among other homes does not rest on it. */
const STEP = /\b(?:inspections?|pre-?listing|stag(?:ing|er)|photographer|photo\s+shoot|yard\s+sign|lockbox|appraisals?|walk-?through)\b/i;

/** "Add the sale of 90 Dahlia Ct to the comps": the address is one to compare with. */
const comparing = (title: string) => /\b(?:sale|price)\s+of\s+\d/i.test(title) && /\bcomp(?:s|arables?|ar(?:e|ing|isons?))\b/i.test(title);

function shares(request: { title: string; text: string; words: string }, note: ChangeNote, before: string | null, names: string[], places: string[], used = false): boolean {
  const change = `${note.statement} ${before ?? ""}`;
  const named = amounts(request.text);
  if (amounts(change).some((a) => named.includes(a))) return true;
  // The day of an appointment that stands under Promises is a day like one on the timeline.
  const topic = note.section === PROMISES && topicOf(note) === "other" && before && otherDay(before, note) && arranged(note.statement) ? "dates" : topicOf(note);
  const rests = restsOn(request.title);
  const [here, there] = [addresses(request.words), addresses(`${change} ${note.subject ?? ""}`.replace(OFFICE, " "))];
  const same = here.some((x) => there.some((y) => samePlace(x, y)));
  // The request names its home, and the change is filed under another house number: comps for 88 Dahlia Ct and the roof, filed under 2417 Newton St.
  // An address in the sentence itself may be a buyer's, a place or a comparison, and a home called by a name may be this one: those are listed.
  // Only the title says which home the request is for: an address in its text may be a comp or a print shop.
  // And only at its start or behind "for" and "of": "comps near 90 Dahlia Ct" and "print it at 400 Main St" name another place.
  const numbers = (text: string, title: boolean) => [...new Set([...text.matchAll(FULL)].filter((m) => !title || /(?:^|\b(?:for|of)\s+)$/i.test(text.slice(0, m.index))).map((m) => m[1]))];
  // A title that also speaks of "the house" names its address as a comparison, and so does "the sale of".
  const compared = /\bthe\s+(?:house|home)\b/i.test(request.title) || comparing(request.title);
  const [home, filed] = [compared ? [] : numbers(request.title, true), numbers((note.subject ?? "").replace(OFFICE, " "), false)];
  if (home.length === 1 && filed.length > 0 && !filed.includes(home[0]) && !same) return false;
  // A search names no home, and the change is a step in the sale of a named one.
  if (!here.length && there.length > 0 && topic === "home" && SEARCH.test(request.title) && STEP.test(change) && !STEP.test(request.title)) return false;
  const said = `${request.words}\n${change}`;
  const stand = [...places, ...placesIn([before ?? "", ...(note.checked ? [note.statement, note.subject ?? ""] : [])], true)];
  const numbered = (said.match(NUMBERED) ?? []).map(nameOfPlace);
  const known = words([...names, ...[...here, ...there].map((x) => x.street), ...(said.match(FULL) ?? []), ...stand.filter((x) => numbered.some((n) => n === x || n.startsWith(`${x} `)))].join(" "));
  const mine = words(request.words);
  // Of a promise neither the street nor what is done with the thing says what it is about.
  const idle = note.section === PROMISES ? words((change.match(STREET) ?? []).join(" ")) : new Set<string>();
  const both = [...words(change)].filter((w) => mine.has(w) && !known.has(w) && !(note.section === PROMISES && (DOING.has(w) || idle.has(w))));
  if (isDetail(topic, change) && !DESCRIBES.test(request.title) && !(topic === "criteria" && AMONG_HOMES.test(request.title))) {
    const streets = words((`${change} ${note.subject ?? ""}`.match(STREET) ?? []).join(" "));
    return both.some((w) => !streets.has(w));
  }
  if (rests.has(topic) && !(note.section === PROMISES && topic === "other")) return true;
  // A search for homes to buy rests on a list price, and so does what goes to the other side about a home, unless it is the price of a home the request does not name: the one they sell.
  const listed = topic === "list price" || (topic === "home" && MONEY.test(change) && LISTED.test(change));
  if (listed && (rests.has("price") || TO_THE_OTHER_SIDE.test(request.title)) && (!there.length || same)) return true;
  if (MONEY.test(change)) return false;
  // That a client loved the home says nothing to a drive time or its papers that were used long ago. That it is sold or ruled out does.
  if (topic === "home" && same && (!used || TURNS.test(note.statement))) return true;
  return both.length > 0;
}

/** In front of an address that a sentence only compares with, gives as a reason or moves to. */
const IN_PASSING = /\b(?:to|because|like|unlike|than|near|with|from)\s+$/i;
/** In front of the address a request is for: "for 40 Oak Street", "for the condo at 40 Oak Street". Behind another word it is a comparison or a print shop. */
const IS_FOR = /(?:^|\b(?:for|of)\s+(?:(?:the|a|an|her|his|their)\s+(?:\w+\s+){1,2}(?:at|on)\s+)?)$/i;
/** With this in it, a sentence may mean another home than the address it names. */
const THE_HOUSE = /\b(?:the|this|our|her|his|their)\s+(?:house|home)\b(?!\s+at\s+\d)/i;
const fullOf = (text: string, front: (before: string) => boolean) => [...text.matchAll(FULL)].filter((m) => front(text.slice(0, m.index))).map((m) => m[0]);

/** Whether a request is for a street address and a change is about another one, and neither names the other's. The address of an office is no home. */
function elsewhere(request: { title: string; words: string }, note: ChangeNote, before: string | null): boolean {
  const change = [note.statement, before ?? "", note.subject ?? ""].join(". ").replace(OFFICE, " ");
  if (THE_HOUSE.test(request.words) || THE_HOUSE.test(change) || comparing(request.title)) return false;
  if (!fullOf(request.words.replace(OFFICE, " "), (x) => IS_FOR.test(x)).length || !fullOf(change, (x) => !IN_PASSING.test(x)).length) return false;
  const [here, there] = [addresses(request.words), addresses(change)];
  // The same number on a street written another way: "55 Seventh St", "55 7th St".
  return !here.some((x) => there.some((y) => samePlace(x, y) || (x.number && x.number === y.number)));
}

/* ---------- One figure, one line ---------- */

const DAY = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/;
/** The kinds of figures a deal has one of at a time. The first that fits names the note. */
const FIGURES: [kind: string, says: RegExp, figure: RegExp][] = [
  ["hoa", /\bhoa\b|\bdues\b/i, MONEY],
  ["rate", /\brate\b/i, MONEY],
  ["down", DOWN, MONEY],
  ["approval", /\bpre-?approv/i, MONEY],
  ["monthly", /\bmonthly\b|\b(?:a|per) month\b/i, MONEY],
  ["offer", /\boffer/i, MONEY],
  ["budget", /\bbudget\b|\bceiling\b|(?<!\b(?:go|goes|going|went|gone|moves|moved|comes|came)\s)\bup to\b|\bat most\b|\bnot go (?:over|above)\b|\bcan (?:pay|spend|afford)\b/i, MONEY],
  ["list", /\blist(?:ed|ing)?\b|\basking\b|\bpriced?\b/i, MONEY],
  ["open house", OPEN_HOUSE, DAY],
  ["closing", /\bclos(?:e|es|ing)\b/i, DAY],
  ["lease", /\blease\b/i, DAY],
];
const figureOf = (text: string) => FIGURES.find(([, says, figure]) => says.test(text) && figure.test(text))?.[0] ?? null;
/** Money that is none of the above. A deal can have several of these, so they only keep two notes apart. */
const OTHER_MONEY = /\b(?:loans?|mortgages?|pay-?off|owe[sd]?|balance|deposit|earnest|repairs?|credits?|commissions?|fees?|tax(?:es)?|gift|net|proceeds|costs?|sold|rent)\b/i;

const placesOf = (n: ChangeNote) => addresses(`${n.statement} ${n.subject ?? ""}`);

/** Two notes that give the same kind of figure for the same thing: two list prices of one home. */
function sameFigure(a: ChangeNote, b: ChangeNote): boolean {
  const kind = figureOf(a.statement);
  if (!kind || kind !== figureOf(b.statement)) return false;
  const [here, there] = [placesOf(a), placesOf(b)];
  // An offer on 14 Elm St and an offer on "the Pearl place" are two offers.
  if (here.length || there.length) return here.some((x) => there.some((y) => samePlace(x, y)));
  // Two homes named without an address are told apart by the name they were given.
  if (a.section === "properties" && b.section === "properties" && a.subject && b.subject) return [...words(a.subject)].some((w) => words(b.subject as string).has(w));
  return true;
}

/** A sentence without the amounts it left: "$80,000 down, up from $60,000". */
const withoutOld = (text: string) => text.replace(/\b(?:from|instead of|not|than|was)\s+(?:about\s+)?(?:\$\s?\d[\d,.]*\s?k?\b|\d[\d.]*\s?%)/gi, " ");
const amountsNow = (text: string) => amounts(withoutOld(text));

/**
 * Two notes that tell one change in different words: "The list price is $479,000." and "Connie decided to drop to
 * $479,000 this week." They name the same amount for the same kind of figure. A sentence that does not say which
 * kind is taken for the same only with a large amount, and never when the two name different addresses.
 */
function sameAmount(a: ChangeNote, b: ChangeNote): boolean {
  const [now, then] = [amountsNow(a.statement), amountsNow(b.statement)];
  const both = now.filter((x) => then.includes(x));
  if (both.length === 0) return false;
  const [here, there] = [placesOf(a), placesOf(b)];
  if (here.length && there.length && !here.some((x) => there.some((y) => samePlace(x, y)))) return false;
  const [one, two] = [a, b].map((n) => figureOf(n.statement) ?? (OTHER_MONEY.test(n.statement) ? "other" : null));
  if (one && two) return one === two && one !== "other";
  const large = both.some((x) => x.startsWith("$") && (x.endsWith("k") ? 1000 : 1) * Number(x.replace(/[$k]/g, "")) >= 10000);
  return large && one !== "other" && two !== "other";
}

const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/gi;
/** Every number a sentence gives now, days with their month, in one order: "$615,000", "jan 15". */
const numbers = (text: string) => [...new Set(withoutOld(text).replace(MONTH_DAY, "$1$2").toLowerCase().match(/\$?[a-z]*\d[\d,.:]*(?:\s?(?:k|%|percent|am|pm)\b)?/g) ?? [])].map((x) => x.replace(/[\s,]|[.:]$/g, "")).sort().join(" ");
/** Whether two sentences give the same amounts, days and other numbers. */
export const sameFigures = (a: string, b: string) => numbers(a) === numbers(b);
const NOT = /\b(?:not|no|never|without)\b|n't\b/i;

/** Whether a note says what stood before: the same words, or the same kind of figure with nothing but the same numbers. */
function saysSame(n: ChangeNote, before: string): boolean {
  if (plain(n.statement) === plain(before)) return true;
  const given = numbers(before);
  if (!given || given !== numbers(n.statement) || NOT.test(withoutOld(before)) !== NOT.test(withoutOld(n.statement))) return false;
  // A value alone, such as "$615,000".
  if (!/[a-z]{3}/i.test(before.replace(MONTH_DAY, "").replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi, ""))) return true;
  const old = { ...n, statement: before };
  return sameFigure(old, n) || sameAmount(old, n);
}

/* ---------- What a change took away ---------- */

const CLOCK = /\b(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\b|\b(noon|midnight)\b|\bat\s+(\d{1,2})(?::(\d{2}))?\b(?!:\d|\s?[ap]\.?m\b|\s+(?:[NSEW]\.?\s+)?[A-Z\d])/gi;
const WEEKDAYS = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi;
/** The hours a sentence gives: "10am", "10" when it says no more, "noon". */
export const hours = (text: string) => [...text.matchAll(CLOCK)].map((m) => (m[4] ? m[4].toLowerCase() : `${m[1] ?? m[5]}${(m[2] ?? m[6] ?? "00") === "00" ? "" : `:${m[2] ?? m[6]}`}${m[3] ? `${m[3].toLowerCase()}m` : ""}`));
const inFigures = (h: string) => (h === "noon" ? "12pm" : h === "midnight" ? "12am" : h);
/** Whether two hours can be the same one: "9" and "9am", "noon" and "12pm". "9am" and "9pm" are not. */
export const sameHour = (a: string, b: string) => { const [x, y] = [inFigures(a), inFigures(b)]; return x === y || x === y.replace(/[ap]m$/, "") || y === x.replace(/[ap]m$/, ""); };
/** The hours that two things had in the older sentence and only one of them has in the newer. */
const hoursLess = (before: string, now: string) => lessOften(hours(before), hours(now), false, sameHour);
const weekdaysIn = (text: string) => (text.match(WEEKDAYS) ?? []).map((d) => d.toLowerCase());
const readOn = (n: ChangeNote) => n.created_at.slice(0, 10);

/** Whether the newer sentence gives another day than the older one. A weekday alone counts only where neither says the date. */
function otherDay(before: string, n: ChangeNote): boolean {
  if (correctedAway(before, n.statement, readOn(n)).some((c) => typeof c.was === "string")) return true;
  const now = weekdaysIn(n.statement);
  return !DAY.test(before) && now.length > 0 && weekdaysIn(before).some((d) => !now.includes(d));
}

/** Whether the newer sentence gives another day, hour or amount than the older one. A promise in other words is no change. */
function movedFigure(before: string, n: ChangeNote): boolean {
  const now = hours(n.statement);
  return otherDay(before, n) || amounts(before).some((a) => !amounts(n.statement).includes(a)) || hours(before).some((h) => !now.some((x) => sameHour(x, h)));
}

/** What another promise was due by is no day this work rests on: "Ruth will send the comps by Monday". */
const DUE_BY = /\b(?:by|due|until|no later than)\s+(?:noon\s+)?(?:on\s+)?(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?$/i;
/** Whether a sentence names a day that is no deadline: "the inspection is on Tuesday". */
const arranged = (text: string) => [...text.matchAll(new RegExp(`(?:${WEEKDAY.source},?\\s+)?(?:${DAY.source})|${WEEKDAY.source}`, "gi"))].some((m) => !DUE_BY.test(text.slice(0, m.index)));
/** Whether a text of that moment means this day by its weekday alone: "the inspection on Tuesday", within the week before it. A deadline is the request's own. */
function meansDay(text: string, day: string, written: string): boolean {
  const ahead = (Date.parse(`${day}T12:00:00Z`) - Date.parse(written)) / 86400000;
  if (!(ahead > -1 && ahead < 7)) return false;
  const name = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }).toLowerCase();
  return [...text.matchAll(WEEKDAYS)].some((m) => m[0].toLowerCase() === name && !DUE_BY.test(text.slice(0, m.index)) && !new RegExp(`^,?\\s+(?:the\\s+\\d|${DAY.source})`).test(text.slice(m.index + m[0].length)));
}
/** Whether these words still name a day or an amount that the change took away. written: when the words were. */
function namesOld(text: string, c: Change, written: string): boolean {
  const old = (c.old ?? []).map((x) => (c.note.section === PROMISES ? x.replace(new RegExp(DAY, "g"), (day, at: number) => (DUE_BY.test(x.slice(0, at)) ? " " : day)) : x));
  const gone = old.flatMap((x) => correctedAway(x, standing(c.note).statement, readOn(c.note)));
  return namesGone(text, gone) || gone.some((x) => typeof x.was === "string" && meansDay(text, x.was, written));
}

/** A turn in the deal: with one of these in only one of the two sentences, more changed than the money. */
const TURNS = /\b(?:no longer|any ?more|ruled out|agreed|accepted|rejected|declined|called off|cancell?ed|withdr[ae]wn?|off|sold|under contract|pending|available|signed)\b/i;
/** Whether a change is another amount for the same kind of figure and nothing else, for certain. */
function onlyMoney(c: Change): boolean {
  const was = c.stood ?? c.before;
  if (!was || c.gone) return false;
  const [now, kind] = [c.note.statement, figureOf(c.note.statement)];
  const value = !/[a-z]{4}/i.test(was);
  if (!kind || (!value && figureOf(was) !== kind)) return false;
  const [mine, theirs] = [amounts(now), amounts(was)];
  if (!theirs.length || !mine.some((a) => !theirs.includes(a))) return false;
  const rest = (text: string) => numbers(text.replace(/\$\s?\d[\d,.]*\s?k?\b|\b\d[\d.]*\s?%/gi, " "));
  return TURNS.test(now) === TURNS.test(was) && NOT.test(now) === NOT.test(was) && (value || (rest(now) === rest(was) && weekdaysIn(now).join() === weekdaysIn(was).join()));
}
/** Whether a text names any amount, in figures or in words. */
const namesMoney = (text: string) => MONEY.test(text) || /\$|\b\d{1,3},\d{3}\b|\b(?:hundred|thousand|million|dollars?|percent|grand)\b/i.test(text);

interface Change {
  note: ChangeNote;
  before: string | null;
  /** The whole sentence that stood at the first of the two times, where that is known. */
  stood?: string | null;
  /** Everything that was said until now since then. */
  old?: string[];
  /** What the note said that is no longer true. */
  gone?: string;
}

/** Two notes that replaced two different ones, where what stood before gives other numbers: two closings, two condos. */
function twoReplaced(a: Change, b: Change): boolean {
  const [one, two] = [a, b].map((c) => c.note.supersedes_id ?? c.note.id);
  const [was, were] = [a, b].map((c) => numbers(c.before ?? ""));
  return one !== two && !!was && !!were && was !== were;
}

/** Whether a change that is listed already tells this one. */
const sameChange = (a: Change, b: Change) => plain(a.note.statement) === plain(b.note.statement) || (!!a.note.supersedes_id && a.note.supersedes_id === b.note.supersedes_id) || (!twoReplaced(a, b) && (sameFigure(a.note, b.note) || sameAmount(a.note, b.note)));

type Found = Change & { at: string; byUser: boolean; /** As in WordStep. */ answered?: true; earlier?: string[]; /** It stands again. */ again?: boolean; /** What the screen says instead of the note. */ say?: string; /** Nothing but what a VA wrote in the first check. */ early?: boolean; /** The day the request names. */ older_day?: string };
type AnyTask = Omit<ChangeTask, "id" | "project_id" | "agent_id">;
const newest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);

/**
 * The notes that stand now and replaced an older one, or that the User corrected, between these two times. Each change once.
 * A promise counts when a newer note gave it another day, hour or amount. The promise of an open ticket is left out: its
 * first line says it. before is what was said until then, where a note carries that. people: the notes about a person count too.
 */
function changesIn(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>, from: number, to: number, people = false): Found[] {
  const during = (iso: string) => Date.parse(iso) > from && Date.parse(iso) <= to;
  const stepsOf = (n: ChangeNote) => stepsIn(steps.get(n.id), from, to);
  const known = new Map(notes.map((n) => [n.id, n]));
  const counts = (n: ChangeNote) => n.verdict !== "declined" && n.verdict !== "insufficient";
  const replaced = new Set(notes.filter(counts).map((n) => n.supersedes_id));
  const firstLine = plain(task.description.split("\n")[0]);
  const found: Found[] = [];
  /**
   * What the chain of a note said at the first of the two times, for a note that came later: a price that changed twice is
   * compared with the price the ticket names, not with the one in between. Null when no older note counts.
   */
  const atOpening = (n: ChangeNote): string | null => {
    let said: string | null = null;
    const seen = new Set<string>();
    for (let at: ChangeNote | undefined = n; at && at.supersedes_id && during(at.created_at) && !seen.has(at.id); ) {
      seen.add(at.id);
      const old = known.get(at.supersedes_id);
      // What the assistant threw out was never said.
      if (old && !counts(old)) return null;
      said = (old && stepsOf(old)[0]?.from) ?? at.changed_from ?? old?.statement ?? null;
      at = old;
    }
    return said;
  };
  /** The whole sentence that stood at the first of the two times. Null where that is not certain. */
  const stood = (n: ChangeNote): string | null => {
    let at: ChangeNote | undefined = n;
    for (const seen = new Set<string>(); at && during(at.created_at); at = known.get(at.supersedes_id ?? "")) {
      if (seen.has(at.id)) return null;
      seen.add(at.id);
    }
    if (!at || !counts(at)) return null;
    return stepsOf(at)[0]?.from ?? at.statement;
  };
  /** Every other sentence of the chain since the first of the two times, and the one that stood then. */
  const saidBefore = (n: ChangeNote): string[] => {
    const said: string[] = [];
    const seen = new Set<string>();
    for (let at: ChangeNote | undefined = n; at && !seen.has(at.id); at = known.get(at.supersedes_id ?? "")) {
      seen.add(at.id);
      if (at !== n && counts(at)) said.push(at.statement);
      said.push(...stepsOf(at).map((s) => s.from));
      if (!during(at.created_at)) break;
      if (at.changed_from && counts(known.get(at.supersedes_id ?? "") ?? at)) said.push(at.changed_from);
    }
    return [...new Set(said)];
  };
  const own = (n: ChangeNote) => n.section === PROMISES && task.status !== "delivered" && n.id === task.origin_fact_id;
  const told = (n: ChangeNote, section: string, before: string | null) => MATTERS.includes(section) || (people && section === "people") || (section === PROMISES && !own(n) && movedFigure(stood(n) ?? before ?? "", n));
  for (const n of notes) {
    // Of a chain only the newest still stands.
    if (!counts(n) || n.resolved_at || replaced.has(n.id) || (n.section === "people" && !people)) continue;
    if (firstLine.includes(plain(n.statement))) continue;
    const made = stepsOf(n);
    const last = made.at(-1);
    // What a VA changed on a note that came after the ticket was never on it in other words.
    if (last && plain(made[0].from) !== plain(n.statement) && (made.some((s) => s.byUser) || !during(n.created_at) || n.supersedes_id)) {
      const byUser = last.byUser && plain(last.to ?? "") === plain(n.statement);
      const opening = atOpening(n);
      const before = opening ?? made[0].from;
      if (told(n, n.section, before)) found.push({ note: n, before, stood: stood(n), old: saidBefore(n), at: last.at, byUser, ...(byUser && last.answered ? { answered: true } : {}), ...(opening === null && made.every((s) => s.early) ? { early: true } : {}), earlier: [...new Set(made.map((s) => s.from))].filter((x) => x !== n.statement) });
      continue;
    }
    if (!n.supersedes_id || !during(n.created_at)) continue;
    const old = known.get(n.supersedes_id);
    const before = atOpening(n);
    // What stood only in a note about a person counts by what the newer one is.
    if (!told(n, (old && old.section !== "people" ? old : n).section, before)) continue;
    found.push({ note: n, before, stood: stood(n), old: saidBefore(n), at: n.created_at, byUser: false });
  }
  // A note that was there and was taken away since. The one before it stands again. Without one, only what the User said is not true is told.
  for (const n of notes) {
    if (replaced.has(n.id) || during(n.created_at) || ![...MATTERS, PROMISES, ...(people ? ["people"] : [])].includes(n.section)) continue;
    // Said by the User, and still with the VA.
    if (n.denied && during(n.denied.at) && n.section !== PROMISES) found.push({ note: { ...n, checked: false }, say: `${n.denied.by} said this is not true: ${n.statement}`, before: null, old: [n.statement], gone: n.statement, at: n.denied.at, byUser: false, again: true });
    const gone = steps.get(n.id)?.findLast((s) => !s.undone);
    if (n.verdict !== "declined" || !gone || gone.to !== null || !during(gone.at)) continue;
    let old = known.get(n.supersedes_id ?? "");
    for (const seen = new Set([n.id]); old && old.verdict === "declined" && !seen.has(old.id); old = known.get(old.supersedes_id ?? "")) seen.add(old.id);
    // A promise that is alone and goes takes its own ticket along.
    if (old ? !counts(old) || old.resolved_at || replaced.has(old.id) || (n.section === PROMISES && (own(old) || !movedFigure(gone.from, old))) : !gone.byUser || n.section === PROMISES) continue;
    found.push({ note: old ?? { ...n, statement: gone.from }, ...(old ? {} : { say: `No longer true: ${gone.from}` }), before: old ? gone.from : null, old: [gone.from], ...(gone.byUser ? { gone: gone.from } : {}), at: gone.at, byUser: false, again: true });
  }
  const kept: Found[] = [];
  // Of two list prices the one the User corrected counts, else the newest.
  // Back at what was said at first is no change.
  const back = (c: Found) => (!!c.before && saysSame(c.note, c.before)) || (!c.again && plain(stood(c.note) ?? "") === plain(c.note.statement));
  for (const c of found.filter((c) => !back(c)).sort((a, b) => Number(b.byUser) - Number(a.byUser) || newest(a, b))) if (!kept.some((k) => sameChange(k, c))) kept.push(c);
  return kept;
}

const shown = (changes: Found[], most = MOST): ChangedSince[] =>
  changes
    .sort(newest)
    .slice(0, most)
    .map((c) => ({ statement: c.say ?? c.note.statement, before: c.before, at: c.at, checked: c.note.checked, by_user: c.byUser, ...(c.answered ? { answered: true as const } : {}), ...(c.note.event_title ? { event_title: c.note.event_title } : {}), ...(c.older_day ? { older_day: c.older_day } : {}), ...(c.byUser && c.earlier ? { earlier: c.earlier } : {}), ...awayWith(c), ...(c.note.denied && c.say ? { not_true: true as const } : {}), ...(c.note.section === PROMISES && !c.say ? { promised_at: c.note.created_at } : {}) }));

/** The amounts and the days of a note that is no longer true, as a request must no longer say them. */
function awayWith(c: Found): Pick<ChangedSince, "away"> {
  const away: CorrectedAway[] = c.gone ? correctedAway(c.gone, c.say ? "" : c.note.statement, readOn(c.note)).map((x) => ({ ...x, now: null, said: c.gone as string })) : [];
  return away.length ? { away } : {};
}

/** Whether a sentence surely or possibly speaks of another figure than a change does: an offer beside a list price. In two sentences that both name no kind nobody can tell. */
export const otherFigure = (sentence: string, change: string[]): boolean => figureOf(sentence) !== kindOfChange(change);
/** The kind of figure a change is about, by the first of its sentences that tells. */
export const kindOfChange = (change: string[]) => change.map(figureOf).find((k) => k) ?? null;

/** Whether another note that stands still says what this one took away: the same day, or the amount as the same kind of figure. A promise only repeats what was agreed. */
export function stillStands(away: CorrectedAway, notes: { section: string; statement: string }[]): boolean {
  const kind = figureOf(away.said);
  return notes.some((n) => namesGone(n.statement, [away]) && (typeof away.was === "string" || (MATTERS.includes(n.section) && (!kind || !figureOf(n.statement) || kind === figureOf(n.statement)))));
}

/**
 * What changed after the ticket was opened and before it was delivered, the newest first, where it touches the work.
 * names are the people whose names say nothing about the work. places: see placesIn, from the checked notes, the card and the
 * other requests of this client.
 */
export function changedSince(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>, names: string[] = [], places: string[] = []): ChangedSince[] {
  // A delivery that was sent back is open again.
  const to = task.status === "delivered" && task.delivered_at ? Date.parse(task.delivered_at) : Infinity;
  const request = requestOf(task);
  // What the draft says counts for the old day and the old amount only: its other words can be about anything.
  const says = ownWords(task);
  const kept = changesIn(task, notes, steps, Date.parse(task.created_at), to).filter((c) => (!c.early || namesFigure(says, c)) && !elsewhere(request, c.note, c.before) && (namesOld(says, c, task.created_at) || shares(request, c.note, c.before, names, places)));
  return shown(withOtherDays({ ...task, text: null }, notes, kept, Date.parse(task.created_at), to, names[0], names[1]));
}

/** All that changed for the client since a draft of this open ticket was written, whether or not it seems to touch the work, also a phone number or who somebody is. The ticket's own promise has its words on top. */
export function changedAll(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>): (ChangedSince & { between: string[] })[] {
  // between: all that was said since the draft and is replaced by now. A VA can have put the day in between into the draft.
  return changesIn(task, notes, steps, Date.parse(task.created_at), Infinity, true).filter((c) => !c.early && c.note.id !== task.origin_fact_id).sort(newest).map((c) => ({ ...shown([c])[0], between: c.old ?? [] }));
}

/**
 * Whether a draft still names a day, an amount or an hour that this change took away, and none of the lines over the draft tells
 * it: told are the ones it shows. Then the note itself is repeated there, which says nothing of whether the draft is wrong.
 */
export function untold(body: string, c: ChangedSince & { between?: string[] }, told: CorrectedAway[]): boolean {
  const now = withoutLeftDay(c.statement);
  const older = [...new Set([...(c.before ? [c.before] : []), ...(c.earlier ?? []), ...(c.between ?? []).map((x) => withoutLeftDay(x))])];
  const gone = [...older.flatMap((x) => correctedAway(x, now, c.at.slice(0, 10))), ...(c.away ?? [])];
  if (gone.some((g) => namesGone(body, [g]) && !told.some((t) => t.was === g.was && (t.now === g.now || !g.now)))) return true;
  // Two things had this amount or day, and one of them has another now. No line over the draft speaks of that.
  if (older.some((x) => namesGone(body, namedLess(withoutLeftDay(x), now, c.at.slice(0, 10))))) return true;
  // The day stands, and only its hour is another.
  const past = older.flatMap((x) => [...hours(x).filter((h) => !hours(now).some((y) => sameHour(y, h))), ...hoursLess(withoutLeftDay(x), now)]);
  return !gone.length && past.some((h) => hours(body).some((x) => sameHour(x, h)));
}

/** The older deadline of another promise, and the note that gives it a new one. */
export type DueMoved = CorrectedAway & { note: string; /** Its sentence with the older one, and when that changed. */ before: string; at: string };
/** What a promise gives, up to what it is for: "the names of two home stagers", "the closing checklist". A checklist or a sale alone can be of anything. */
function given(text: string, day: number): string[] {
  const words = ownThings(text.slice(0, day).split(/\b(?:for|near|on|with|that|which|so|from|in|at|before|after|about|of\s+what|by|due|until)\b/i)[0]).filter((w) => !/^(?:name|contact|ready|together)$/.test(w));
  return words.length === 1 && /^(?:checklist|summary|sheet|letter|form|quote|estimate|report|price|pricing|payment|fee|document|number|copy|sale|offer|photo|picture|description)$/.test(words[0]) ? [] : words;
}
/**
 * The deadlines of other promises that changed after the ticket was opened, for its draft alone: the list of the ticket
 * leaves them out. Only where the older and the newer sentence each make their day a deadline and speak of one thing.
 */
export function dueMoved(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>): DueMoved[] {
  return changesIn(task, notes, steps, Date.parse(task.created_at), Infinity).filter((c) => c.note.section === PROMISES && !c.say && (c.note.checked || c.byUser)).flatMap((c) => {
    const now = standing(c.note).statement;
    const due = (text: string) => (saidDays(text, readOn(c.note)) ?? []).filter((d) => DUE_BY.test(text.slice(0, d.start)));
    return (c.old ?? []).flatMap((was) => {
      const [first] = due(was);
      const of = first ? given(was, first.start) : [];
      if (!of.length || !of.every((w) => ownThings(now).includes(w))) return [];
      return correctedAway(was, now, readOn(c.note)).filter((x) => x.was === first.day && due(now).some((d) => longDay(d.day) === x.now)).map((x) => ({ ...x, note: c.note.id, before: was, at: c.at, of, due: true as const, ...(c.byUser ? {} : { newer: true as const }) }));
    });
  });
}

const requestOf = (task: AnyTask) => ({ title: task.title, text: `${task.title} ${task.description}`, words: `${task.title}. ${withoutCorrection(task.description)}` });

/** All that a request or finished work says itself: its title, its instruction, and its draft or the text that was delivered. */
const ownWords = (task: AnyTask) => `${task.title}\n${withoutCorrection(task.description)}\n${task.text ?? ""}`;

/** "$610K" and "$1.2M" are read as the figures they stand for. */
const figures = (text: string) =>
  text
    .replace(/\$\s?(\d[\d,.]*)\s?([km])\b/gi, (_, n: string, unit: string) => `$${Math.round(parseFloat(n.replace(/,/g, "")) * (/k/i.test(unit) ? 1e3 : 1e6))}`)
    .match(/\$?\d[\d,.]*/g)
    ?.map((x) => x.replace(/,|\.$/g, "")) ?? [];
/** Whether these words name an amount, a day or another number that the change took away. */
const namesFigure = (says: string, c: Found) => {
  const [now, named] = [figures(c.note.statement), figures(says)];
  return (c.old ?? []).flatMap(figures).some((x) => !now.includes(x) && named.includes(x));
};

/**
 * With the checked notes of later conversations that replace none and certainly give a thing another day than the request
 * names for it: the older day stood only in the request, or in the text that was delivered. See olderDay. One that is
 * listed already keeps its line. from and to: the time it is looked for in. client: the client's name. user: the User's.
 */
function withOtherDays(task: AnyTask, notes: ChangeNote[], kept: Found[], from: number, to: number, client?: string, user?: string): Found[] {
  if (!task.said_on) return kept;
  const request = [task.title, withoutCorrection(task.description), task.promise ?? ""];
  const later = (n: ChangeNote) => Date.parse(n.created_at) > from && Date.parse(n.created_at) <= to;
  const known = new Map(notes.map((n) => [n.id, n]));
  /** Whether no note from before the request stands behind it. */
  const alone = (n: ChangeNote): boolean => {
    const seen = new Set<string>();
    for (let at: ChangeNote | undefined = n; at && !seen.has(at.id); at = known.get(at.supersedes_id)) {
      if (!later(at)) return false;
      if (!at.supersedes_id) return true;
      seen.add(at.id);
    }
    return false;
  };
  const stands = (n: ChangeNote) => ["approved", "edited"].includes(n.verdict) && !n.resolved_at && !notes.some((x) => x.supersedes_id === n.id && x.verdict !== "declined" && x.verdict !== "insufficient");
  const found = notes
    .filter((n) => n.checked && n.id !== task.origin_fact_id && [...MATTERS, PROMISES].includes(n.section) && !!n.event_day && n.event_day >= (task.said_on as string) && stands(n) && alone(n))
    .flatMap((n) => {
      const day = (words: string[]) => olderDay(words, n.statement, n.subject, readOn(n), client ?? "", user);
      const older = day(request) ?? (task.text ? day([...request, task.text]) : null);
      return older ? [{ thing: older.thing, at: n.created_at, change: { note: n, before: older.said, at: n.created_at, byUser: false, older_day: older.day } }] : [];
    })
    .sort(newest);
  const list = [...kept];
  // Of two such notes about one thing the newest counts.
  for (const { change: c } of found.filter((c, i) => found.findIndex((x) => x.thing === c.thing) === i)) {
    const at = list.findIndex((k) => k.note.id === c.note.id);
    if (at < 0) list.push(c);
    else if (!list[at].byUser) list[at] = { ...list[at], older_day: c.older_day };
  }
  return list;
}

/** Finished work the User has not used yet: only that is marked on home. */
export const unused = (t: { status: string; agent_feedback?: string | null }) => t.status === "delivered" && !t.agent_feedback;

/** Whether a change is another day or hour for the same thing and nothing else, for certain. */
function onlyDay(c: Change): boolean {
  const was = c.stood ?? c.before;
  const now = c.note.statement;
  if (!was || c.gone || !(DAY.test(now) || WEEKDAY.test(now)) || !movedFigure(was, standing(c.note))) return false;
  // Another place, number, person or thing is more than another day, in a promise as in any other note.
  if (/[a-z]{4}/i.test(was.replace(DATED, " "))) return withoutDays(now) === withoutDays(was);
  // Only the old day is known: "January 22".
  const said = withoutDays(now);
  return ![TURNS, NOT, ASKS_MORE].some((says) => says.test(said)) && amounts(now).sort().join() === amounts(was).sort().join();
}
const ASKS_MORE = /\b(?:only|with|without|must|except|instead|least|most|under|over|also)\b/i;
const DATED = new RegExp(`(?:${WEEKDAY.source},?\\s+)?(?:${DAY.source})(?:,?\\s+\\d{4}\\b)?|${WEEKDAY.source}`, "gi");
const PEOPLE = "\\p{Lu}[\\p{L}'\u2019-]*(?:\\s+(?:and\\s+)?\\p{Lu}[\\p{L}'\u2019-]*){0,3}";
const DAYS_BEFORE = `(?:(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?(?:${DAY.source})(?:,\\s+\\d{4}\\b)?|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)(?:,?\\s+(?:at\\s+)?(?:\\d{1,2}(?::\\d{2})?\\s?[AaPp]\\.?[Mm]\\b|noon\\b))?`;
/** Who agreed to a day. It only tells of the day itself. */
const AGREED = new RegExp(`,?\\s+(?:which\\s+${PEOPLE}\\s+agreed\\s+to|and\\s+${PEOPLE}\\s+(?:agreed|(?:is|are)\\s+free\\s+then))(?=\\s*(?:[,.]|$))`, "gu");
/** Somebody cannot, or is away: the only reason that gives no other thing its day. Whoever is booked or busy has something else on that day. */
const CANNOT = "(?:can(?:no|['\u2019])t|could\\s*(?:not|n['\u2019]t)|is\\s+not|isn['\u2019]t|are\\s+not|aren['\u2019]t|does\\s+not|doesn['\u2019]t|did\\s+not|didn['\u2019]t|no\\s+longer|away|out\\s+of\\s+town|unavailable)";
/** Which day it was before. */
const LEFT_DAY = new RegExp(`,?\\s+(?:(?:instead\\s+of|rather\\s+than|(?:moved|moves|changed|changes|pushed|rescheduled|shifted|switched|postponed)(?:\\s+(?:back|up|out))?\\s+from)\\s+(?:(?:\\d{1,2}(?::\\d{2})?\\s?[AaPp]\\.?[Mm]\\.?|noon)\\s+on\\s+)?${DAYS_BEFORE}|(?<=\\b(?:moved|changed|pushed|rescheduled|shifted|switched|postponed)(?:\\s+(?:back|up|out))?\\s+(?:to|for)\\s+${DAYS_BEFORE},?\\s+)from\\s+${DAYS_BEFORE}|\\(was\\s+${DAYS_BEFORE}\\)|not\\s+(?:on\\s+)?${DAYS_BEFORE},?\\s+but(?=\\s)|(?<=${DAYS_BEFORE},?\\s+)(?:and\\s+)?(?:not|no\\s+longer)\\s+(?:on\\s+)?${DAYS_BEFORE})`, "gu");
/** The same where a reason behind the new day tells why it was left: "because Dale cannot make January 5". "Because the lease ends January 31" gives the lease its day, and "is not done until January 5" the work. */
const LEFT_FOR = new RegExp(`,?\\s+(?:(?<=${DAYS_BEFORE},?\\s+)(?:because|since)\\s(?=(?:(?!\\b(?:and|but|so)\\b)[^.;])*\\b${CANNOT}(?!\\p{L}))(?:(?!\\b(?:and|but|so)\\b)[^.;,])*?(?<!\\b(?:is|are|was|were|now|set|moved|due|stays?|falls?)\\s+(?:on|for|to|by)\\s+)(?<!\\p{L}|day,?\\s+)(?<!\\b(?:until|till|before|after|from|for)\\s+(?:on\\s+)?)${DAYS_BEFORE})`, "gu");
/** A sentence without the day it says something moved from. moved: it is known to tell of a move. In any other note the day of a reason is a day of its own. */
export const withoutLeftDay = (text: string, moved = true) => (moved ? text.replace(LEFT_FOR, " ") : text).replace(LEFT_DAY, " ");
/** A note as it stands, without the day it says it moved from. */
const standing = (n: ChangeNote): ChangeNote => ({ ...n, statement: withoutLeftDay(n.statement) });
/** Setting a day up and passing on a new one: "will book the photographer for", "will tell the photographer that the photo visit is now". No place, number, person or thing. */
const ARRANGES = /\bwill\s+(?:book|schedule|confirm|tell|ask|remind)\b/gi;
/** Setting a thing for a day, in front of that day: "Ruth set the inspection for", "Ruth has the inspection set for", "is set up for". */
const FOR_DAY = `(?=(?:(?![.;]\\s+\\p{Lu}).)*?\\bfor\\s+(?:(?:\\d{1,2}(?::\\d{2})?\\s?[AaPp]\\.?[Mm]\\.?|noon)\\s+on\\s+)?${DAYS_BEFORE})`;
const SETS = new RegExp(`\\b(?:${PEOPLE}\\s+)?(?:(?:has|have|had)\\s+)?set\\s+(?:up\\s+)?${FOR_DAY}|\\b${PEOPLE}\\s+(?:has|have|had)\\s+(?=(?:(?![.;]\\s+\\p{Lu}).)*?\\bset\\s+(?:up\\s+)?${FOR_DAY})`, "gu");
/** A sentence without its days and hours, and without what only tells of them. */
const withoutDays = (text: string) => plain(
  text.replace(LEFT_DAY, " ").replace(AGREED, " ").replace(SETS, " ").replace(DATED, " ").replace(CLOCK, " ").replace(ARRANGES, "will").replace(/\bphoto (?:visit|session|shoot|appointment)\b/gi, "photographer")
    .replace(/\b(?:is|are|was|were|has|have|been|now|set|moved|to|for|on|at|the|an?|that)\b|[,.]/gi, " "),
).replace(/(?<=\bphotographer\b.*)\bphotographer\s?/g, "");
/** Whether a text names any day or hour, in any way. */
const namesDay = (text: string) => [DAY, WEEKDAY, ANY_DAY, SHORT_DAY, IN_WORDS, HOLIDAY].some((says) => says.test(text));
const ANY_DAY = /\b(?:january|february|april|june|july|august|september|october|november|december|today|tonight|tomorrow|yesterday|weekend|noon|midnight|days?\s+(?:before|after)|in\s+the\s+(?:morning|afternoon|evening))\b|\b(?:this|next|same|that)\s+(?:day|week|month|morning|afternoon|evening)\b|\b\d{1,2}(?:st|nd|rd|th)\b(?!\s+(?:floor|street|avenue))|\b\d{1,2}(?::\d{2})?\s?[ap]\.?m\b|\b\d{1,2}:\d{2}\b|\bat\s+\d{1,2}\b(?!\s+[a-z\d])/i;
const NUMBER = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
/** "At ten", "ten o'clock", "10 sharp", "in three days", "the end of the month". */
const IN_WORDS = new RegExp(`\\b(?:at|half\\s+past)\\s+${NUMBER}\\b|\\b(?:\\d{1,2}|${NUMBER})\\s*(?:[ap]\\.?m\\b|o\\s?['\u2019]?\\s?clock\\b|sharp\\b)|\\bin\\s+(?:an?|\\d+|${NUMBER}|a\\s+few|a\\s+couple\\s+of)\\s+(?:days?|weeks?)\\b|\\bend\\s+of\\s+(?:the|this|next)\\s+(?:week|month|year)\\b`, "i");
const HOLIDAY = /\b(?:new\s+year|christmas|thanksgiving|hanukkah|kwanzaa|easter|passover|halloween|juneteenth|fourth\s+of\s+july|(?:memorial|labor|independence|veterans|presidents|columbus|mlk|martin\s+luther\s+king(?:\s+jr\.?)?|valentine|mother|father)(?:['\u2019]?s?['\u2019]?)\s+day)\b/i;
/** Written large only, as "sun room" and "you may" are no days. */
const SHORT_DAY = /\b(?:March|May|Mon|Tues?|Wed|Thu(?:rs)?|Fri|Sat|Sun)\b/;

/** A day a text means without its date: "next week", "tomorrow at ten". The name of a month or an hour alone is none. */
const LOOSE_DAY = /\b(?:today|tonight|tomorrow|yesterday|weekend|days?\s+(?:before|after))\b|\b(?:this|next|same|that)\s+(?:day|week|month)\b|\bin\s+(?:an?|\d+|one|two|three|four|five|six|ten|a\s+few|a\s+couple\s+of)\s+(?:days?|weeks?)\b|\bend\s+of\s+(?:the|this|next)\s+(?:week|month|year)\b/i;
const HOUR_IN_WORDS = new RegExp(`\\b(?:at|half\\s+past)\\s+${NUMBER}\\b|\\b${NUMBER}\\s*(?:[ap]\\.?m\\b|o\\s?['\u2019]?\\s?clock\\b|sharp\\b)`, "i");
const LOOSE_AMOUNT = /(?<!\d\s?)\b(?:hundred|thousand|million|grand)\b|\b\d+0s\b/i;
/** Whether a text can mean this day by "today" or "next week": as far from the day it was written as such words reach. */
function nearDay(text: string, was: string, written: string): boolean {
  const away = Math.abs(Date.parse(was) - Date.parse(written)) / 864e5;
  const weekend = [0, 5, 6].includes(new Date(was).getUTCDay());
  return [...text.matchAll(new RegExp(LOOSE_DAY, "gi"))].some(([m]) => (/^(?:today|tonight|tomorrow|yesterday)$/i.test(m) ? away <= 2 : /^weekend$/i.test(m) ? weekend && away <= 10 : /week|\bin\s/i.test(m) ? away <= 45 : true));
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** What can stand in front of a month, also where a sentence starts. */
const LEAD_TO_MONTH = "in of by early mid late until during from to and or for before after since between this next a the around".split(" ").map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join("|");
/** Whether a text names this month without a date: "in late January". "June Park" is a person, and the month of another year another one. "May" and "March" need a word in front. A new line is another matter: "Closing: January", and "2 keys" under it. */
function bareMonth(text: string, month: string, written: string): boolean {
  const front = month === "May" || month === "March" ? `(?:\\b(?:${LEAD_TO_MONTH})[\\s-]+|:[^\\S\\n]*(?!May\\s+\\p{Ll}))` : "\\b";
  const year = Number(written.slice(0, 4));
  if ((month === "May" || month === "March") && new RegExp(`\\b${month}\\s+(?:or|and|to|through)\\s+(?:${MONTH_NAMES.join("|")})\\b`).test(text)) return true;
  const person = /^(?:April|May|June|August)$/.test(month) ? "(?![^\\S\\n]+\\p{Lu})" : "";
  const said = month === "May" || month === "March" ? month : `[${month[0]}${month[0].toLowerCase()}]${month.slice(1)}`;
  return new RegExp(`${front}${said}\\b${person}(?!,?[^\\S\\n]+(?!(?:${year}|${year + 1})\\b)\\d)`, "u").test(text);
}
/** Around which day of a year each holiday is, and how many days next to it can be meant by its name: "right after New Year's". */
const HOLIDAYS: [name: RegExp, month: number, date: number, near: number][] = [
  [/\bnew\s+year/i, 1, 1, 3], [/\bchristmas/i, 12, 25, 3], [/\bhalloween/i, 10, 31, 3], [/\bjuneteenth/i, 6, 19, 3], [/\b(?:fourth\s+of\s+july|independence)/i, 7, 4, 3], [/\bveterans/i, 11, 11, 3], [/\bvalentine/i, 2, 14, 3], [/\bkwanzaa/i, 12, 29, 5],
  [/\b(?:mlk|martin\s+luther)/i, 1, 18, 7], [/\bpresidents/i, 2, 18, 7], [/\bmother/i, 5, 11, 7], [/\bmemorial/i, 5, 28, 7], [/\bfather/i, 6, 18, 7], [/\blabor/i, 9, 4, 7], [/\bcolumbus/i, 10, 11, 7], [/\bthanksgiving/i, 11, 25, 7], [/\bhanukkah/i, 12, 14, 24], [/\b(?:easter|passover)/i, 4, 8, 24],
];
const nearHoliday = (text: string, day: string) => HOLIDAY.test(text) && HOLIDAYS.some(([name, month, date, near]) => name.test(text) && [-1, 0, 1].some((y) => Math.abs(Date.parse(day) - Date.UTC(Number(day.slice(0, 4)) + y, month - 1, date)) / 864e5 <= near));
/**
 * Whether a finished text may hold this older amount or day, in any form: "815K", "eight hundred thousand", "the 5th", "on Tuesday".
 * loose: the part of it in which a weekday alone counts. soon: the part in which "next week" does.
 */
function mayHold(text: string, was: number | string, now = "", written = was, loose = text, soon = text): boolean {
  if (typeof was === "number") {
    const forms = [was / 100, was / 1e5, was / 1e8].map(String).filter((x) => x.replace(".", "").length > 2);
    return LOOSE_AMOUNT.test(text) || new RegExp(`(?<![\\d.,-])${was / 100}\\s+dollars?\\b`, "i").test(text) || namesGone(text, [{ was, now: null, said: "" }]) || forms.some((x) => new RegExp(`(?<![\\d.,-])${x.replace(".", "\\.")}(?![-\\d]|[.,]\\d)`).test(text));
  }
  if (was.length === 4) return text.includes(was);
  const [weekday, month, date] = longDay(was).split(/,?\s+/);
  // "In late January", when it is in February now. The month of another date is none.
  if (!now.includes(month) && bareMonth(text, month, String(written))) return true;
  return dayForm(was).test(text) || nearDay(soon, was, String(written)) || nearHoliday(soon, was) || new RegExp(`\\b${date}(?:st|nd|rd|th)\\b(?!\\s+(?:\\p{Lu}\\p{L}*\\s+)?(?:St|Ave|Pl|Ct|Rd|Dr|Ln|floor|grade))|\\b${date}\\s+${month}\\b|(?:\\|\\s*(?:and|or|to|through|&|,|-|\u2013)\\s*|\\bthe\\s+)${date}\\b(?!\\s*(?:%|[.,]?\\d|\\p{L}{3,}))`, "u").test(text) || [new RegExp(`\\b${weekday}s?\\b`, "i"), new RegExp(`\\b${weekday.slice(0, 3)}(?:s|rs?|nes)?\\b`)].some((says) => says.test(loose));
}

/** A date with its month and what belongs to it: "Tuesday, January 12 at 9 AM", "1 PM on Sunday, January 17", "1/12". */
const HOUR_OF = "(?:\\d{1,2}(?::\\d{2})?(?:\\s?[AaPp]\\.?[Mm]\\b)?|noon|midnight)";
const FULL_DATE = new RegExp(`(?:\\b(?:at\\s+)?(?:\\d{1,2}(?::\\d{2})?\\s?[AaPp]\\.?[Mm]\\.?|noon)\\s+on\\s+)?(?:\\b(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\.?,?\\s+)?(?:\\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?[^\\S\\n]+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?!\\s+(?:\\p{Lu}\\p{Ll}+\\s+){1,2}(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Way)\\b)|(?<![\\d/])(?:0?[1-9]|1[0-2])/(\\d{1,2})(?![\\d/]*\\d*\\s*(?:acres?|baths?|inch|mile)\\b)(?:/\\d{2,4})?(?!\\d))(?:,?\\s+\\d{4}\\b)?(?:,?\\s+(?:at|from)\\s+${HOUR_OF}(?:\\s*(?:to|until|-|\u2013)\\s*${HOUR_OF})?|,?\\s+\\d{1,2}(?::\\d{2})?\\s?[AaPp]\\.?[Mm]\\b)?`, "gu");
const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));
const dateOf = (said: string) => {
  const slash = /(\d{1,2})\/(\d{1,2})/.exec(said);
  const named = new RegExp(`\\b(${SHORT_MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})`).exec(said);
  return named ? `${SHORT_MONTHS.indexOf(named[1]) + 1}/${Number(named[2])}` : slash ? `${Number(slash[1])}/${Number(slash[2])}` : "";
};
/** A wish that names no day: "Have a good weekend." */
const GREETS = /\b(?:(?:a|your)\s+(?:good|great|nice|lovely|wonderful|happy|safe|long|restful|relaxing)|enjoy\s+(?:the|your)(?:\s+long)?)\s+(?:rest\s+of\s+(?:the|your)\s+)?(?:day|week|weekend)\b/gi;
/** One word for what is said in several. */
const asOne = (w: string) => (/^(?:photo|picture|shoot)/.test(w) ? "photo" : /^(?:list|market)/.test(w) ? "list" : /^(?:inspect|apprais)/.exec(w)?.[0] ?? stemOf(w));
/** The words by which a sentence is known to speak of a thing. known: the names that stand in every work. */
const wordsOfThings = (text: string, known: Set<string>) => new Set(ownThings(text.toLowerCase().replace(/\bopen\s+house\b/g, "openhouse").replace(/\b(?:we|you|to|will)\s+list\b|\blist(?:ing)?\s+(?:date|day)\b|\blisting\s+(?:goes|starts)\b/g, "marketing")).filter((w) => !COMMON.has(w) && !SAYS_LITTLE.has(w) && !FILLS_IN.has(w) && ![...known].some((k) => k.toLowerCase() === w)).map(asOne));
/** A thing a sentence names: "the roofer", "your last invoice". The day itself is none: "the end of the month". */
const namesThing = (sentence: string) => [...sentence.matchAll(/(?<!\p{L})(?:the|an?|his|her|their|your|our|my|its|some|two|three|four)\s+(\p{Ll}[\p{L}-]*(?:\s+\p{Ll}[\p{L}-]*)?)/giu)].some(([, words]) => ownThings(words).some((w) => !COMMON.has(w) && !SAYS_LITTLE.has(w) && !/^(?:day|month|year|couple|coming|new)$/.test(w)));

/**
 * The parts of a finished text in which a day that is not written out can be the one that was replaced. dates: the older ones.
 * bare: without its other full dates, as "January 12" does not name the 12th of another month. loose: where a weekday or an hour
 * alone counts. With another full date in the text it may be of that day, so then only a sentence that speaks of the same thing
 * counts, or one that stands below the older date and above the next other one. soon: where "next week" does: not in a sentence that names another thing.
 */
function partsWithDays(text: string, said: string[], dates: string[], known: Set<string>): { bare: string; loose: string; soon: string; speaking: string } {
  const about = new Set(said.flatMap((x) => [...wordsOfThings(x, known)]));
  const speaks = (s: string) => [...wordsOfThings(s, known)].some((w) => about.has(w));
  const OTHER = "\0";
  // The day a letter is written on stands alone in its first line.
  const bare = text.replace(/^\s*[^\n]*\n/, (line) => (/^[\s,.]*$/.test(line.replace(FULL_DATE, "")) ? "\n" : line)).replace(GREETS, " ").replace(/\b([ap])\.\s?m\b\.?/gi, "$1m").replace(new RegExp(`\\b(${SHORT_MONTHS.join("|")}|Sept|Mr|Mrs|Ms|Dr|St|Ave)\\.`, "g"), "$1").replace(FULL_DATE, (d) => (dates.includes(dateOf(d)) ? d : OTHER));
  const sentences = bare.split(/[.!?;\n]+(?=\s|$)|\n/).filter((s) => s.trim());
  const dated = bare.includes(OTHER);
  // The day each sentence ends on, where it names one in full: an hour on a line below the older date is one of that day.
  const last = sentences.map((s) => { const at = [...s.matchAll(FULL_DATE)].findLast((m) => dates.includes(dateOf(m[0])))?.index ?? -1; return at < 0 && !s.includes(OTHER) ? "" : at > s.lastIndexOf(OTHER) ? "same" : "other"; });
  const loose = !dated ? [bare] : sentences.flatMap((s, i) => {
    if (dates.some((d) => [...s.matchAll(FULL_DATE)].some((m) => dateOf(m[0]) === d))) return [s];
    if (!s.includes(OTHER) && last.slice(0, i).findLast((x) => x) === "same") return [s];
    const before = sentences[i - 1] ?? OTHER;
    if (!s.includes(OTHER)) return speaks(s) || (!namesThing(s) && !before.includes(OTHER) && speaks(before)) ? [s] : [];
    return s.split(/,\s+|\s(?:and|but|while|then)\s/).filter((x) => !x.includes(OTHER) && speaks(x));
  });
  const today = /\b(?:today|tonight|tomorrow|yesterday)\b/gi;
  const soon = sentences.map((s) => (speaks(s) || !namesThing(s) ? s : (s.match(today) ?? []).join(" ")));
  return { bare: bare.replaceAll(OTHER, " | "), loose: loose.join("\n"), soon: soon.join("\n"), speaking: sentences.filter(speaks).length ? text.split(/[.!?;\n]+(?=\s|$)/).filter(speaks).join("\n") : "" };
}

/** When something is, in any way: also "on weekdays", "in the fall", "any time". */
const TELLS_WHEN = /\b(?:weekdays?|weekends?|any\s?time|any\s+day|every\s+day|daily|spring|summer|fall|autumn|winter|year)\b/i;
const namesWhen = (text: string) => namesDay(text) || TELLS_WHEN.test(text);
const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const emailsIn = (text: string) => (text.match(EMAIL) ?? []).map((x) => x.toLowerCase());
const STREET_WORDS: Record<string, string> = { street: "st", avenue: "ave", court: "ct", road: "rd", drive: "dr", lane: "ln", place: "pl", boulevard: "blvd", terrace: "ter", circle: "cir", parkway: "pkwy", highway: "hwy" };
/** The streets of a text with their street word: "14 Elm Court" is not "14 Elm Lane", "Ave" and "Avenue" are one. */
const streetsIn = (text: string) =>
  [...text.matchAll(/(?<![\p{L}\d])(?:(\d{1,6})\s+)?((?:(?:[NSEW]{1,2}\.?|\p{Lu}[\p{L}'\u2019-]*|\d+(?:st|nd|rd|th))\s+){1,4}?)(Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)(?!\p{L})/gu)].map((m) => ({
    number: m[1] ?? null,
    street: m[2].trim().split(/\s+/).filter((w, i, all) => !/^(?:[NSEW]{1,2}\.?|North|South|East|West)$/.test(w) && !(!m[1] && i === 0 && NO_NAME.has(w) && all.length > 1)).join(" ").toLowerCase(),
    // Without a number the first word can be the start of a sentence: "Visit Elm Court".
    rest: m[1] ? null : m[2].trim().split(/\s+/).slice(1).join(" ").toLowerCase() || null,
    kind: STREET_WORDS[m[3].toLowerCase()] ?? m[3].toLowerCase(),
  }));
/** Words written as a name is: "ELM COURT" and "elm court" as "Elm Court", "NE" and "5th" as they are. */
const asNames = (text: string, which: RegExp) => text.replace(which, (w, at: number) => (/^[nsew]{1,2}$/i.test(w) ? w.toUpperCase() : /\d/.test(text[at - 1] ?? "") ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()));
/** The streets of a finished text, also in capitals, and in small letters where a house number stands in front: a flyer has "14 ELM COURT". */
const streetsInWork = (text: string) => [...streetsIn(text), ...streetsIn(asNames(text, /\p{Lu}{2,}/gu)), ...streetsIn(asNames(text, /\p{L}+/gu)).filter((x) => x.number)];
type Street = ReturnType<typeof streetsIn>[number];
const sameStreet = (a: Street, b: Street) => a.kind === b.kind && (!a.number || !b.number || a.number === b.number) && (a.street === b.street || a.rest === b.street || a.street === b.rest);

/** What has a day or is there on it. In other words, or with another day, nothing else was replaced. */
const HAS_A_DAY = new Set("visit session appointment slot photo photographer picture shoot inspection inspector appraisal appraiser closing showing signing".split(" "));
/** Words that say who said a thing, or how. */
const SAYS_LITTLE = new Set("time agreed agree decided decide confirmed confirm plan planned hope think like liked prefer prefers asks asking worry worries come comes coming goes going about until while between where whether which should would could must might near just again still soon later early late right good great well listed listing price amount cost morning afternoon evening named called careful long first last next".split(" "));
/** What a sentence can begin with that is no name, and what stands in the name of a place. */
export const NO_NAME = new Set("The An Our Their His Her They She He It We You This That These There When If Before After On In At By For With Please Also Both No Not Now All Mr Mrs Ms Dr PM AM Budget Offer Offers List Price Photos Home House Open First Second New Title Company Street St Avenue Ave Court Ct Road Rd Drive Dr Lane Ln Place Pl Boulevard Blvd Way Terrace Ter Circle Cir Parkway Pkwy Highway Hwy January February March April May June July August September October November December Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split(" "));
/** An address with its number. "Greg Lane" is a person. */
const WITH_NUMBER = new RegExp(`\\b\\d{1,6}\\s+(?:[NSEW]{1,2}\\.?\\s+)?(?:(?:\\p{Lu}[\\p{L}'\u2019-]*|\\d+(?:st|nd|rd|th))\\s+){1,3}?(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)(?!\\p{L})`, "gu");
/** The names in a sentence, "First Title", "Greg Lane". */
export const namesIn = (text: string) => (text.replace(WITH_NUMBER, " . ").replace(DATED, " . ").match(/(?<![\p{L}\d])\p{Lu}[\p{L}-]+(?:\s+\p{Lu}[\p{L}-]+)*/gu) ?? []);
/** "Stager", "stage" and "staging" are one word. */
const stemOf = (w: string) => { const bare = w.replace(/(?:ing|ers?|ed|es?|s)$/, ""); return bare.length > 3 ? bare : w.replace(/s$/, ""); };
/** The older words behind "from" or "instead of" are no words of the newer sentence. */
const OLDER_WORDS = /\b(?:instead\s+of|rather\s+than|in\s+place\s+of|no\s+longer(?:\s+(?:at|with))?|not\s+(?:at|with)|(?:moved|moves|changed|switched)\s+from)\s+(?:the\s+)?\p{Lu}[\p{L}'\u2019-]*(?:\s+\p{Lu}[\p{L}'\u2019-]*)*/gu;
/** Other numbers with what they count: "6 percent", "30 day", and a phone number. */
const COUNTED = /(?<![\d$.,/-])(\d+(?:\.\d+)?)[\s-]?(%|\p{Ll}{3,})/gu;
const NUMBER_WORDS = ["zero", ...NUMBER.slice(3, -1).split("|")];
const PHONE = /(?<!\d)\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g;
const TENS = "(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)";
const TEENS = "(?:thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)";
/** "Thirty" and "forty-five" in figures. */
const figureOfWords = (said: string) => {
  const [first, second] = said.toLowerCase().split(/[\s-]/);
  const teen = TEENS.slice(3, -1).split("|").indexOf(first);
  return String(teen >= 0 ? 13 + teen : (TENS.slice(3, -1).split("|").indexOf(first) + 2) * 10 + (second ? NUMBER_WORDS.indexOf(second) : 0));
};
function numbersIn(text: string): string[] {
  const bare = text.replace(WITH_NUMBER, " ").replace(DATED, " ").replace(CLOCK, " ");
  const said = bare.replace(new RegExp(`\\b(?:${TENS}(?:[\\s-]${NUMBER})?|${TEENS})(?=[\\s-](?:percent|days?|weeks?|months?|years?)\\b)`, "gi"), figureOfWords).replace(new RegExp(`\\b${NUMBER}(?=[\\s-](?:percent|days?|weeks?|months?|years?)\\b)`, "gi"), (w) => String(NUMBER_WORDS.indexOf(w.toLowerCase())));
  return [...[...said.matchAll(COUNTED)].map((m) => `${m[1]} ${m[2] === "%" ? "percent" : m[2].replace(/s$/, "")}`), ...bareYears(bare).map((y) => y.year), ...(text.match(PHONE) ?? []).map((x) => x.replace(/\D/g, ""))];
}

/** A number of three digits or more that no word counts: a lockbox code, "1,850 sq ft". No price, address, phone number or part of one. */
const LONG_NUMBER = /(?<![\p{L}\d$.,/-]|\$\s)(?:\d{1,3}(?:,\d{3})+|\d{3,})(?![\d/]|[-.,:]\d|\s+(?!Sq)\p{Lu}\p{Ll})/gu;
const longNumbers = (text: string) => [...text.replace(PHONE, " ").replace(WITH_NUMBER, " ").replace(DATED, " ").matchAll(LONG_NUMBER)].map((m) => m[0].replace(/,/g, ""));
/** A small number with what it counts, in figures or in words: "3 bd", "three-bedroom" and "3 bedrooms" are one. */
const SMALL_NUMBER = new RegExp(`(?<![\\p{L}\\d$.,/-])(\\d{1,2}(?:\\.\\d+)?|${NUMBER})[\\s-]*(\\p{L}+)`, "giu");
const COUNTS_NOTHING = new Set("more other of and or to in on at for from by with is are was were good great big nice last first next new the a an we i you they it that this not no so but if as time thing way question st nd rd th".split(" "));
function smallNumbers(text: string): { n: string; unit: string }[] {
  const bare = text.replace(WITH_NUMBER, " . ").replace(DATED, " . ").replace(CLOCK, " . ");
  return [...bare.matchAll(SMALL_NUMBER)].map((m) => {
    const [word, unit] = [NUMBER_WORDS.indexOf(m[1].toLowerCase()), m[2].toLowerCase().replace(/s$/, "")];
    return { n: word < 0 ? m[1] : String(word), unit: /^(?:bd|br|bdrm|bed|bedroom)$/.test(unit) ? "bedroom" : /^(?:ba|bath|bathroom)$/.test(unit) ? "bath" : unit };
  }).filter((x) => !COUNTS_NOTHING.has(x.unit));
}
/** Who stands on one side of the deal: "the seller pays" is no longer so once "the buyer pays". */
const rolesIn = (text: string) => (text.toLowerCase().match(/\b(?:seller|buyer|tenant|landlord|lender|agent)(?=s?\b)/g) ?? []) as string[];
/** What stays with the house and what goes. One in the place of the other turns the whole sentence. */
const STAYS = /\b(?:stays?|leaves?|includ(?:es?|ed)|remains?|keeps?)\b/i;
const GOES = /\b(?:go(?:es)?|takes?|excluded|removes?|removed)\b/i;
const FILLS_IN = new Set("with will have that this from your their they them were been when what which into would could should there then than also each some about".split(" "));
/**
 * Whether a text repeats three words in a row of the older sentence, and among them one in whose place the newer sentence has
 * another: "the seller pays". One more word of weight stands beside it, and neither is a name in known. Or the whole older sentence.
 */
function repeatsReplaced(text: string, was: string, now: string, known: Set<string>): boolean {
  const words = (t: string) => (t.replace(WITH_NUMBER, " | ").replace(DATED, " | ").replace(CLOCK, " | ").toLowerCase().match(/\p{L}[\p{L}'\u2019]*|\d+(?:[.,]\d+)*|[^\s\p{L}\d]/gu) ?? []).map((w) => (/^\p{L}/u.test(w) ? stemOf(w) : w));
  const [a, b, body] = [words(was), words(now), ` ${words(text).join(" ")} `];
  const isWord = (w: string | undefined) => !!w && /^[\p{L}\d]/u.test(w);
  const names = new Set([...known].map((w) => stemOf(w.toLowerCase())));
  const weighs = (w: string) => (w.length > 3 || /^\d/.test(w) || NUMBER_WORDS.includes(w)) && !FILLS_IN.has(w) && !names.has(w);
  // The words both sentences have in one order. What stands between two of them in each was replaced.
  const same = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const replaced = new Set<number>();
  let [i, j, swapped] = [0, 0, false];
  while (i < a.length && j < b.length) {
    const [from, to] = [i, j];
    while (i < a.length && j < b.length && a[i] !== b[j]) if (same[i + 1][j] >= same[i][j + 1]) i++; else j++;
    if (i >= a.length || j >= b.length) [i, j] = [a.length, b.length];
    swapped ||= a.slice(from, i).some(isWord) && b.slice(to, j).some(isWord);
    if (b.slice(to, j).some(weighs)) for (let k = from; k < i; k++) if (weighs(a[k])) replaced.add(k);
    i++;
    j++;
  }
  const whole = a.filter((w) => w !== ".");
  return (swapped && whole.length > 2 && whole.every(isWord) && body.includes(` ${whole.join(" ")} `)) || a.some((_, k) => {
    const piece = a.slice(k, k + 3);
    return piece.length === 3 && piece.every(isWord) && piece.filter(weighs).length > 1 && piece.some((_w, n) => replaced.has(k + n)) && body.includes(` ${piece.join(" ")} `) && !` ${b.join(" ")} `.includes(` ${piece.join(" ")} `);
  });
}

/**
 * Whether finished work holds a trace of what a change replaced: the older day, hour, amount, year or number, or a word of the
 * older sentence in whose place the newer one has another: a place, a person, a colour. What the newer sentence only leaves out
 * was not replaced. After a turn in the deal, and for what is no longer true, all that the older sentence spoke of counts.
 * names: the client and the User, who stand in every work. written: the day it was delivered.
 */
function holdsTrace(text: string, c: Found, names: string[], written: string): boolean {
  const said = [...new Set([...(c.old ?? []), ...(c.before ? [c.before] : [])])];
  const known = new Set(names.flatMap((n) => n.split(/[^\p{L}-]+/u)).flatMap((w) => [w, `${w}s`]));
  const dates = [...said.flatMap((x) => [...x.matchAll(FULL_DATE)].map((m) => dateOf(m[0]))), ...(c.older_day ? [`${Number(c.older_day.slice(5, 7))}/${Number(c.older_day.slice(8))}`] : [])];
  const { bare, loose, soon, speaking } = partsWithDays(text, [...said, c.note.statement], dates, known);
  if (c.older_day && mayHold(bare, c.older_day, "", written, loose, soon)) return true;
  if (!said.length) return false;
  const over = !!(c.gone || c.say);
  const person = c.note.section === "people";
  const now = over ? "" : standing(c.note).statement.replace(OLDER_WORDS, " ");
  const then = c.stood ?? c.before ?? "";
  const turned = over || (person ? /\b(?:no longer|any ?more)\b/i.test(now) : TURNS.test(now) !== TURNS.test(then) || NOT.test(now) !== NOT.test(then) || (STAYS.test(then) && !STAYS.test(now) && GOES.test(now)) || (GOES.test(then) && !GOES.test(now) && STAYS.test(now)));
  const gone = said.flatMap((x) => [...correctedAway(x, now, readOn(c.note)), ...namedLess(withoutLeftDay(x), now, readOn(c.note))]);
  if (gone.some((x) => mayHold(typeof x.was === "number" ? text : bare, x.was, now, written, loose, soon))) return true;
  const past = [...said.flatMap(hours).filter((h) => !hours(now).some((x) => sameHour(x, h))), ...said.flatMap((x) => hoursLess(withoutLeftDay(x), now))];
  if (past.length && (HOUR_IN_WORDS.test(loose) || hours(loose).some((h) => past.some((x) => sameHour(x, h))))) return true;
  // A month without a date, and "on weekends", where the newer sentence says another time.
  if (over || namesWhen(now)) {
    const months = MONTH_NAMES.filter((m) => !known.has(m) && !new RegExp(`\\b${m}\\b`).test(now) && said.some((x) => bareMonth(x, m, written)));
    if (months.some((m) => bareMonth(bare, m, written) || [...speaking.matchAll(FULL_DATE)].some(([d]) => d.includes(m) || dateOf(d).split("/")[0] === String(MONTH_NAMES.indexOf(m) + 1)))) return true;
    if (["weekend", "weekday"].some((w) => { const has = new RegExp(`\\b${w}s?\\b`, "i"); return !has.test(now) && said.some((x) => has.test(x)) && (new RegExp(`\\b${w}s\\b`, "i").test(bare) || has.test(soon)); })) return true;
  }
  // A phone number or an email address is replaced only by another one.
  const [has, stays] = [numbersIn(text), numbersIn(now)];
  const phone = (x: string) => /^\d{10}$/.test(x);
  if (said.flatMap(numbersIn).some((x) => !stays.includes(x) && has.includes(x) && (!phone(x) || turned || stays.some(phone)))) return true;
  const [mail, mail_now] = [emailsIn(text), emailsIn(now)];
  if ((turned || mail_now.length > 0) && said.flatMap(emailsIn).some((x) => !mail_now.includes(x) && mail.includes(x))) return true;
  // Another number for the same: a code, a size, the bedrooms.
  const [long, small] = [longNumbers(now), smallNumbers(now)];
  const past_long = said.flatMap(longNumbers).filter((n) => !long.includes(n));
  if (past_long.length && long.length && longNumbers(text).some((n) => past_long.includes(n))) return true;
  const past_small = said.flatMap(smallNumbers).filter((x) => small.some((y) => y.unit === x.unit) && !small.some((y) => y.unit === x.unit && y.n === x.n));
  if (past_small.length && smallNumbers(text).some((x) => past_small.some((y) => y.unit === x.unit && y.n === x.n))) return true;
  // Another place.
  const [were, are, here] = [said.flatMap(addresses), addresses(now), addresses(text)];
  if (were.some((x) => are.length > 0 && !are.some((y) => samePlace(x, y)) && here.some((y) => samePlace(x, y)))) return true;
  const [roads, roads_now, roads_here] = [said.flatMap(streetsIn), streetsIn(now), streetsInWork(text)];
  if (roads_now.length > 0 && roads.some((x) => !roads_now.some((y) => sameStreet(x, y)) && roads_here.some((y) => sameStreet(x, y)))) return true;
  // Another person or thing.
  if (!over && !person && said.some((x) => repeatsReplaced(text, x, now, known))) return true;
  // The other side of the deal, in a sentence about the same.
  const [sides, sides_now] = [said.flatMap(rolesIn), rolesIn(now)];
  const lost_sides = sides_now.some((r) => !sides.includes(r)) ? sides.filter((r) => !sides_now.includes(r)) : [];
  const matter = said.flatMap(ownThings).filter((w) => !rolesIn(w).length).map(stemOf);
  if (lost_sides.length && text.split(/[.!?;\n]+/).some((s) => rolesIn(s).some((r) => lost_sides.includes(r)) && (s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).some((w) => matter.includes(stemOf(w))))) return true;
  const people = (words: string) => namesIn(words).map((run) => run.split(/\s+/)).filter((run) => run.some((w) => !known.has(w)));
  const things = (words: string) => ownThings(words.replace(WITH_NUMBER, " ").replace(DATED, " ")).filter((w) => !SAYS_LITTLE.has(w) && (turned || (!person && !HAS_A_DAY.has(w))));
  const [people_now, things_now] = [people(now), things(now)];
  const kept = new Set([...people_now.flat().map((w) => w.toLowerCase()), ...(now.toLowerCase().match(/\p{L}{3,}/gu) ?? [])].map(stemOf));
  const things_then = said.flatMap(things);
  // Who a turn speaks of counts only where it names no thing.
  const lost = { people: turned && things_then.length ? [] : said.flatMap(people), things: things_then };
  const had = new Set(said.flatMap((x) => (x.toLowerCase().match(/\p{L}{3,}/gu) ?? []).map(stemOf)));
  const other = [...people_now.flat().filter((w) => !NO_NAME.has(w) && !known.has(w)), ...things_now].some((w) => !had.has(stemOf(w.toLowerCase())));
  if (!turned && !other) return false;
  const names_text = (w: string) => new RegExp(`(?<![\\p{L}-])${w}(?![\\p{L}-])`, "u").test(text);
  const wordsOfText = new Set((text.toLowerCase().replace(/\bout of the blue\b/g, " ").match(/\p{L}{3,}/gu) ?? []).map(stemOf));
  return lost.people.some((run) => (turned || run.some((w) => !kept.has(stemOf(w.toLowerCase())))) && (run.some((w) => (turned || !kept.has(stemOf(w.toLowerCase()))) && !NO_NAME.has(w) && !known.has(w) && names_text(w)) || (run.length > 1 && names_text(run.join(" ")))))
    || lost.things.some((w) => (turned || !kept.has(stemOf(w))) && wordsOfText.has(stemOf(w)))
    // "Ruled out after the tour" is said of the home itself.
    || (turned && (c.note.section === "properties" || !(lost.people.length + lost.things.length)) && [...were, ...addresses(c.note.subject ?? "")].some((x) => here.some((y) => samePlace(x, y))));
}

/**
 * What changed after work was delivered, the newest first. While the User has not used it everything is told, also what may
 * not touch this work: a change that is left out sends her client a wrong day. Where the text that was delivered is known,
 * only another amount for the same thing is left out when it names no amount at all, and only another day when it names no
 * day at all. Work that names the old day or the old amount anywhere is always told. Of work she has used only that is
 * told, and what touches it by the rule of an open ticket, where the address of the home alone is not enough.
 */
export const changedAfter: typeof changedSince = (...of) => afterDelivery(false, ...of);
/** The same for the User, who reads it on the work itself. Where the delivered text is known, only what it holds a trace of is told. */
export const changedAfterForUser: typeof changedSince = (...of) => afterDelivery(true, ...of);

function afterDelivery(forUser: boolean, task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>, names: string[] = [], places: string[] = []): ChangedSince[] {
  if (!task.delivered_at) return [];
  const from = Date.parse(task.delivered_at);
  const used = !!task.agent_feedback;
  const request = requestOf(task);
  const says = used ? `${ownWords(task)}\n${task.promise ?? ""}` : ownWords(task);
  const apart = (c: Found) => !!task.text && ((!forUser && !namesMoney(task.text) && onlyMoney(c)) || (!namesDay(task.text) && onlyDay(c)));
  // Nobody here knows what a file says, so what the first check put right in an amount or a day may stand in it.
  const inFile = (c: Found) => !task.text && movedFigure(c.stood ?? c.before ?? "", c.note);
  const touches = (c: Found) => !used || (!elsewhere(request, c.note, c.before) && shares(request, c.note, c.before, names, places, true));
  const written = task.delivered_at.slice(0, 10);
  // Who somebody is, or a phone number, is told only where the text is known to hold the older one.
  const holds = (c: Found, text = task.text) => !!text && holdsTrace(text, c, names, written);
  const less = (c: Found) => (c.old ?? []).some((x) => namesGone(says, namedLess(withoutLeftDay(x), standing(c.note).statement, readOn(c.note))));
  const kept = changesIn(task, notes, steps, from, Infinity, true).filter((c) => (c.note.section === "people" ? !c.early && holds(c, task.text || task.file_words) : (!c.early || namesFigure(says, c) || inFile(c)) && (namesOld(says, c, task.created_at) || less(c) || (!apart(c) && touches(c)))));
  return shown(withOtherDays(task, notes, kept, from, Infinity, names[0], names[1]).filter((c) => !forUser || !task.text || holds(c)));
}

const MONTH_IN_FILE = `(?:${MONTH_NAMES.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|Sept)`;
const SMALL_MONTH = MONTH_IN_FILE.toLowerCase().replace(/\b(?:march|mar|may)\|/g, "");
/** What a day or an amount can look like in a file without the check above reading it: a table with tabs or lines, "2027-01-05", "5-Jan", "1-5-2027", "Jan-05", "JANUARY", "late Jan", "the fifth", "615000.00", ",615000", "1.2 mil". */
const NOT_READ = [
  /\S[^\S\n]*[\t|]/, /(?<!\d)\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)/, /(?<![\d.-])\d{1,2}([-.])\d{1,2}\1\d{2,4}(?!\d)/, /(?<![\d$.,/-])\d{1,2}-\d{1,2}(?![\d-])(?!\s*\p{L})/u,
  new RegExp(`\\d(?:st|nd|rd|th)?(?:\\s*(?:of\\s+)?|[./-])${MONTH_IN_FILE}\\b|\\b${MONTH_IN_FILE}[/-]?\\d|\\b(?:${MONTH_NAMES.map((m) => m.slice(0, 3)).filter((m) => m !== "May").join("|")}|Sept)\\b(?!\\.?\\s*\\d)`),
  new RegExp(`\\b(?:${MONTH_IN_FILE.toUpperCase().replace("MAY|MAY|", "")}|${SMALL_MONTH})\\b`),
  /\b(?:fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|\w+teenth|twentieth|thirtieth|(?:twenty|thirty)-\w+(?:st|nd|rd|th))\b/i,
  /\d\.\d{3}(?![.\d])/, /\d{3}\.\d{2}(?!\d)/, /,\d{4,}/, /\d\s?(?:mil|mln|mm|m)\b/i,
];
/** How much of a file is read: as much as a text written in the app can have. */
export const FILE_WORDS = 20000;
/** Whether a file can be read here at all in a moment: not a picture inside a text, or one long line of signs. */
export const readable = (text: string): boolean => text.length <= FILE_WORDS && !/\S{200}|[^\S\n]{200}/.test(text);
/** Whether every day and amount in a file is surely in a form the check above reads. If not, nobody knows what the file says. */
export const surelyRead = (text: string): boolean => !NOT_READ.some((form) => form.test(text));

/** Whether anything at all changed after delivery. Only then what a delivered file says has to be read. */
export const anyAfter = (task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>): boolean => !!task.delivered_at && changesIn(task, notes, steps, Date.parse(task.delivered_at), Infinity, true).length > 0;
