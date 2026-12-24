/**
 * What changed for a client while one of their tickets was open. The words of a ticket stay as they were written, so
 * the ticket and the User's request show this beside them: a corrected price, a requirement that moved.
 */
import type { ChangedSince } from "@/lib/types";
import { addresses, samePlace } from "./work";

/** The most that is sent with a ticket. */
const MOST = 5;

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
  created_at: string;
  /** Whether its conversation has been checked. */
  checked: boolean;
}

/** What a User corrected on a note, and when. was is what the note said first. */
export interface NoteFix {
  at: string;
  was?: { statement: string };
}

const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim().toLowerCase();

/* ---------- Which notes can matter to a request ---------- */

/** Price and budget, criteria, properties and dates. A list price or an offer that was agreed is filed as a decision. */
const MATTERS = ["budget", "decisions", "needs", "properties", "timeline"];

/** Work that rests on the price, the criteria and the homes of a deal, by its title. */
const DEAL_WORK = /\b(?:comps?|comparables?|comparisons?|sales?|sold|cma|valuation|pric(?:e|ing)|list(?:ing)?|brochure|flyer|net sheet|offers?|counter|shortlist|homes|budget|mortgage|loan|lender|pre-?approval|financing|terms|contract|closing|market)\b/i;
const MONEY = /\$\s?\d|\b\d[\d,.]*\s?(?:k|percent)\b|\d\s?%/i;

const amounts = (text: string) => (text.match(/\$\s?\d[\d,.]*\s?k?\b|\b\d[\d.]*\s?%/gi) ?? []).map((a) => a.replace(/[\s,]|\.$/g, "").toLowerCase());

const COMMON = new Set("about after also been before both client date does each find from have into just make more must need needs next only other over same send should some than that their them then there they this those three through week weeks well were what when where which will with within would your want wants".split(" "));
const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((w) => w.replace(/s$/, "")).filter((w) => !COMMON.has(w)));

/**
 * Whether a change shares something with a request. A request for comparables, a brochure or a shortlist rests on every
 * price, criterion, home and date. Any other request shares a change of money when it names one of its figures, and any
 * other change when both use a word that is not somebody's name: a request for cleaners does not list the list price,
 * not even when both name the address.
 */
function shares(request: { title: string; text: string }, change: string, names: string[]): boolean {
  if (DEAL_WORK.test(request.title)) return true;
  if (MONEY.test(change)) return amounts(change).some((a) => amounts(request.text).includes(a));
  const known = words(names.join(" "));
  const mine = words(`${request.title} ${request.text}`);
  return [...words(change)].some((w) => mine.has(w) && !known.has(w));
}

/* ---------- One figure, one line ---------- */

const DAY = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/;
/** The kinds of figures a deal has one of at a time. The first that fits names the note. */
const FIGURES: [kind: string, says: RegExp, figure: RegExp][] = [
  ["hoa", /\bhoa\b|\bdues\b/i, MONEY],
  ["rate", /\brate\b/i, MONEY],
  ["down", /\bdown payment\b|\bdown\b/i, MONEY],
  ["approval", /\bpre-?approv/i, MONEY],
  ["monthly", /\bmonthly\b|\b(?:a|per) month\b/i, MONEY],
  ["offer", /\boffer/i, MONEY],
  ["budget", /\bbudget\b|\bceiling\b|\bup to\b|\bat most\b|\bcan (?:pay|spend|afford)\b/i, MONEY],
  ["list", /\blist(?:ed|ing)?\b|\basking\b|\bpriced?\b/i, MONEY],
  ["open house", /\bopen house\b/i, DAY],
  ["closing", /\bclos(?:e|es|ing)\b/i, DAY],
  ["lease", /\blease\b/i, DAY],
];
const figureOf = (text: string) => FIGURES.find(([, says, figure]) => says.test(text) && figure.test(text))?.[0] ?? null;

/** Two notes that give the same kind of figure for the same thing: two list prices of one home. */
function sameFigure(a: ChangeNote, b: ChangeNote): boolean {
  const kind = figureOf(a.statement);
  if (!kind || kind !== figureOf(b.statement)) return false;
  const [here, there] = [a, b].map((n) => addresses(`${n.statement} ${n.subject ?? ""}`));
  if (here.length && there.length) return here.some((x) => there.some((y) => samePlace(x, y)));
  // Two homes named without an address are told apart by the name they were given.
  if (a.section === "properties" && b.section === "properties" && a.subject && b.subject) return [...words(a.subject)].some((w) => words(b.subject as string).has(w));
  return true;
}

/**
 * The sentences that stand now, of notes that replaced an older one, or that the User corrected, after the ticket was
 * opened and before it was delivered. The newest first. Promises are left out: their tickets say it in the first line.
 * before is what was said until then, where a note carries that. names are the people whose names say nothing about the work.
 */
export function changedSince(
  task: { created_at: string; status: string; delivered_at: string | null; title: string; description: string },
  notes: ChangeNote[],
  fixes: Map<string, NoteFix>,
  names: string[] = [],
): ChangedSince[] {
  const from = Date.parse(task.created_at);
  // A delivery that was sent back is open again.
  const to = task.status === "delivered" && task.delivered_at ? Date.parse(task.delivered_at) : Infinity;
  const during = (iso: string) => Date.parse(iso) > from && Date.parse(iso) <= to;
  const known = new Map(notes.map((n) => [n.id, n]));
  const counts = (n: ChangeNote) => n.verdict !== "declined" && n.verdict !== "insufficient";
  const replaced = new Set(notes.filter(counts).map((n) => n.supersedes_id));
  const firstLine = plain(task.description.split("\n")[0]);
  const found: { note: ChangeNote; before: string | null; at: string; fixed: boolean }[] = [];
  for (const n of notes) {
    // Of a chain only the newest still stands.
    if (!counts(n) || n.resolved_at || replaced.has(n.id) || n.section === "people") continue;
    if (firstLine.includes(plain(n.statement))) continue;
    const fix = fixes.get(n.id);
    if (fix?.was && during(fix.at) && plain(fix.was.statement) !== plain(n.statement)) {
      if (MATTERS.includes(n.section)) found.push({ note: n, before: fix.was.statement, at: fix.at, fixed: true });
      continue;
    }
    if (!n.supersedes_id || !during(n.created_at)) continue;
    const old = known.get(n.supersedes_id);
    if (!MATTERS.includes((old ?? n).section)) continue;
    // What the assistant threw out was never said.
    const said = old && !counts(old) ? null : n.changed_from ?? old?.statement ?? null;
    found.push({ note: n, before: said, at: n.created_at, fixed: false });
  }
  const newest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);
  const kept: typeof found = [];
  // Of two list prices the one the User corrected counts, else the newest.
  for (const c of found.sort((a, b) => Number(b.fixed) - Number(a.fixed) || newest(a, b))) if (!kept.some((k) => sameFigure(k.note, c.note))) kept.push(c);
  const request = { title: task.title, text: `${task.title} ${task.description}` };
  return kept
    .filter((c) => shares(request, `${c.note.statement} ${c.before ?? ""}`, names))
    .sort(newest)
    .slice(0, MOST)
    .map((c) => ({ statement: c.note.statement, before: c.before, at: c.at, checked: c.note.checked }));
}
