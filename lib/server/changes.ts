/**
 * What changed for a client while one of their tickets was open. The words of a ticket stay as they were written, so
 * the ticket and the User's request show this beside them: a corrected price, a requirement that moved.
 */
import type { ChangedSince } from "@/lib/types";
import { addresses, samePlace, withoutCorrection } from "./work";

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
  created_at: string;
  /** Whether its conversation has been checked. */
  checked: boolean;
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
  /** Another note said it until then, from this time on. That note is gone, and this one stands again. */
  since?: string;
  /** When it was taken back. */
  undone?: string;
}

type WordRow = { action: string; detail: { answer?: string; verdict?: string; statement?: string | null; before_statement?: string; undo?: boolean; since?: string } | null; at: string };
/** The rows of the log that tell the words of a note. */
export const WORDS = ["fact.correct", "fact.correct_undo", "fact.answer", "fact.answer_undo", "fact.settle", "fact.not_true", "fact.words"];

/** The changes of the words of one note, from its rows, both oldest first. */
export function wordSteps(rows: WordRow[]): WordStep[] {
  const acts: { way: string; step: WordStep | null; back?: string }[] = [];
  for (const { action, detail: d, at } of rows) {
    const way = action.replace("_undo", "");
    if (way !== action || d?.undo) {
      const last = acts.findLast((a) => a.way === way && !a.back);
      if (last) last.back = at;
      continue;
    }
    const from = action === "fact.not_true" ? d?.statement : d?.before_statement;
    const to = action === "fact.not_true" || (action === "fact.settle" && d?.verdict === "declined") ? null : d?.statement;
    // An answer in her own words, and a yes or a no, change no words. The answer is taken back like any other.
    const none = typeof from !== "string" || to === undefined || from === to || (action === "fact.answer" && d?.answer !== "fix");
    acts.push({ way, step: none ? null : { at, from, to, byUser: action !== "fact.words", ...(d?.since ? { since: d.since } : {}) } });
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
    else if (s.to !== null) found.push({ at: s.undone, from: s.to, to: s.from, byUser: s.byUser });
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

const COMMON = new Set("listing listed pre about after also back been before both client date does each find from have home house into just make more must need needs next only open other over property same send should some street than that their them then there they this those three through week weeks well were what when where which will with within would your want wants monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december".split(" "));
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
 */
/** Work that writes to the other side about a home, where its price is quoted: a showing asked for, its papers. */
const TO_THE_OTHER_SIDE = /\b(?:showings?|tours?|hoa|disclosures?)\b/i;
/** The address of an office is no home: "at the title office, 400 Main St". */
const OFFICE = /\b(?:office|company|escrow|bank|attorney|courthouse|city hall|notary|title|lender|branch)s?,?\s+(?:at\s+|on\s+)?\d{1,6}\s+[^,.;]+/gi;
/** A house number, a street name and a street word: "88 Dahlia Court". */
const FULL = /\b(\d{1,6})\s+(?:[NSEW]\.?\s+)?(?:[A-Z][A-Za-z']+\s+|\d+(?:st|nd|rd|th)\s+){1,3}(?:Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy)\b/g;
/** A search among homes to buy. "Similar homes that sold nearby" is none. */
const SEARCH = /\b(?:shortlist|for\s+sale|to\s+tour|to\s+see)\b/i;
/** A step in the sale of one home. A search among other homes does not rest on it. */
const STEP = /\b(?:inspections?|pre-?listing|stag(?:ing|er)|photographer|photo\s+shoot|yard\s+sign|lockbox|appraisals?|walk-?through)\b/i;

/** "Add the sale of 90 Dahlia Ct to the comps": the address is one to compare with. */
const comparing = (title: string) => /\b(?:sale|price)\s+of\s+\d/i.test(title) && /\bcomp(?:s|arables?|ar(?:e|ing|isons?))\b/i.test(title);

function shares(request: { title: string; text: string; words: string }, note: ChangeNote, before: string | null, names: string[]): boolean {
  const change = `${note.statement} ${before ?? ""}`;
  const named = amounts(request.text);
  if (amounts(change).some((a) => named.includes(a))) return true;
  const topic = topicOf(note);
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
  const known = words([...names, ...[...here, ...there].map((x) => x.street)].join(" "));
  const mine = words(request.words);
  const both = [...words(change)].filter((w) => mine.has(w) && !known.has(w));
  if (isDetail(topic, change) && !DESCRIBES.test(request.title) && !(topic === "criteria" && AMONG_HOMES.test(request.title))) {
    const streets = words((`${change} ${note.subject ?? ""}`.match(STREET) ?? []).join(" "));
    return both.some((w) => !streets.has(w));
  }
  if (rests.has(topic)) return true;
  // A search for homes to buy rests on a list price, and so does what goes to the other side about a home, unless it is the price of a home the request does not name: the one they sell.
  const listed = topic === "list price" || (topic === "home" && MONEY.test(change) && LISTED.test(change));
  if (listed && (rests.has("price") || TO_THE_OTHER_SIDE.test(request.title)) && (!there.length || same)) return true;
  if (MONEY.test(change)) return false;
  if (topic === "home" && same) return true;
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

interface Change {
  note: ChangeNote;
  before: string | null;
}

/** Two notes that replaced two different ones, where what stood before gives other numbers: two closings, two condos. */
function twoReplaced(a: Change, b: Change): boolean {
  const [one, two] = [a, b].map((c) => c.note.supersedes_id ?? c.note.id);
  const [was, were] = [a, b].map((c) => numbers(c.before ?? ""));
  return one !== two && !!was && !!were && was !== were;
}

/** Whether a change that is listed already tells this one. */
const sameChange = (a: Change, b: Change) => plain(a.note.statement) === plain(b.note.statement) || (!!a.note.supersedes_id && a.note.supersedes_id === b.note.supersedes_id) || (!twoReplaced(a, b) && (sameFigure(a.note, b.note) || sameAmount(a.note, b.note)));

type Found = Change & { at: string; byUser: boolean; earlier?: string[]; /** It stands again. */ again?: boolean };
type AnyTask = Omit<ChangeTask, "id" | "project_id" | "agent_id">;
const newest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);

/**
 * The notes that stand now and replaced an older one, or that the User corrected, between these two times. Each change once.
 * Promises are left out: their tickets say it in the first line. before is what was said until then, where a note carries that.
 */
function changesIn(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>, from: number, to: number): Found[] {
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
  for (const n of notes) {
    // Of a chain only the newest still stands.
    if (!counts(n) || n.resolved_at || replaced.has(n.id) || n.section === "people") continue;
    if (firstLine.includes(plain(n.statement))) continue;
    const made = stepsOf(n);
    const last = made.at(-1);
    // What a VA changed on a note that came after the ticket was never on it in other words.
    if (last && plain(made[0].from) !== plain(n.statement) && (made.some((s) => s.byUser) || !during(n.created_at) || n.supersedes_id)) {
      const byUser = last.byUser && plain(last.to ?? "") === plain(n.statement);
      if (MATTERS.includes(n.section)) found.push({ note: n, before: atOpening(n) ?? made[0].from, at: last.at, byUser, earlier: [...new Set(made.map((s) => s.from))].filter((x) => x !== n.statement) });
      continue;
    }
    if (!n.supersedes_id || !during(n.created_at)) continue;
    const old = known.get(n.supersedes_id);
    if (!MATTERS.includes((old ?? n).section)) continue;
    found.push({ note: n, before: atOpening(n), at: n.created_at, byUser: false });
  }
  // A note that was there and was taken away since. The one before it stands again. Without one, only what the User said is not true is told.
  for (const n of notes) {
    const gone = steps.get(n.id)?.findLast((s) => !s.undone);
    if (n.verdict !== "declined" || !gone || gone.to !== null || !during(gone.at) || during(n.created_at) || replaced.has(n.id) || !MATTERS.includes(n.section)) continue;
    let old = known.get(n.supersedes_id ?? "");
    for (const seen = new Set([n.id]); old && old.verdict === "declined" && !seen.has(old.id); old = known.get(old.supersedes_id ?? "")) seen.add(old.id);
    if (old ? counts(old) && !old.resolved_at && !replaced.has(old.id) : gone.byUser) found.push({ note: old ?? { ...n, statement: `No longer true: ${gone.from}` }, before: old ? gone.from : null, at: gone.at, byUser: false, again: true });
  }
  const kept: Found[] = [];
  // Of two list prices the one the User corrected counts, else the newest.
  // Back at what was said at first is no change.
  const back = (c: Found) => (!!c.before && saysSame(c.note, c.before)) || (!c.again && plain(stood(c.note) ?? "") === plain(c.note.statement));
  for (const c of found.filter((c) => !back(c)).sort((a, b) => Number(b.byUser) - Number(a.byUser) || newest(a, b))) if (!kept.some((k) => sameChange(k, c))) kept.push(c);
  return kept;
}

const told = (changes: Found[]): ChangedSince[] =>
  changes
    .sort(newest)
    .slice(0, MOST)
    .map((c) => ({ statement: c.note.statement, before: c.before, at: c.at, checked: c.note.checked, by_user: c.byUser, ...(c.note.event_title ? { event_title: c.note.event_title } : {}), ...(c.byUser && c.earlier ? { earlier: c.earlier } : {}) }));

/**
 * What changed after the ticket was opened and before it was delivered, the newest first, where it touches the work.
 * names are the people whose names say nothing about the work.
 */
export function changedSince(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>, names: string[] = []): ChangedSince[] {
  // A delivery that was sent back is open again.
  const to = task.status === "delivered" && task.delivered_at ? Date.parse(task.delivered_at) : Infinity;
  const kept = changesIn(task, notes, steps, Date.parse(task.created_at), to);
  const request = { title: task.title, text: `${task.title} ${task.description}`, words: `${task.title}. ${withoutCorrection(task.description)}` };
  return told(kept.filter((c) => !elsewhere(request, c.note, c.before) && shares(request, c.note, c.before, names)));
}

/** Finished work the User has not used yet. */
export const unused = (t: { status: string; agent_feedback?: string | null }) => t.status === "delivered" && !t.agent_feedback;

/**
 * What changed after work was delivered, the newest first. Everything is told, also what may not touch this work: a
 * change that is left out sends her client a wrong day.
 */
export function changedAfter(task: AnyTask, notes: ChangeNote[], steps: Map<string, WordStep[]>): ChangedSince[] {
  return task.delivered_at ? told(changesIn(task, notes, steps, Date.parse(task.delivered_at), Infinity)) : [];
}
