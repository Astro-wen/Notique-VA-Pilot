/* What the VA's screens read out of a text: the sentence behind a note,
   the title for a ticket, and which lines of a first draft are still to fill in. Pure functions. */
import { cutTitle } from "@/lib/server/work";
import type { Fact } from "@/lib/types";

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

/**
 * The one sentence of a long quote that carries the note. Null when none of them clearly does: the passage is then
 * shown whole. A sentence wins when it is well ahead of the others and no other one proves what it leaves out.
 */
export function proofOf(quote: string, note: string): string | null {
  const all = sentences(quote);
  if (quote.length <= SHORT || all.length < 2) return null;
  const said = points(note);
  const scores = all.map((s) => held(said, s));
  const top = Math.max(...scores);
  const at = scores.indexOf(top);
  if (top < ENOUGH || all.some((s, i) => i !== at && (top - scores[i] < ENOUGH || held(said, s, all[at]) >= ENOUGH))) return null;
  return `${at > 0 ? "... " : ""}${all[at]}${at < all.length - 1 ? " ..." : ""}`;
}

/** The quotes to show under a note: the first one, and each other one that has a sentence which proves something of the note. */
export function quotesFor<T extends { quote: string }>(evidence: T[], note: string): T[] {
  const said = points(note);
  return evidence.filter((ev, i) => i === 0 || sentences(ev.quote).some((s) => held(said, s) >= ENOUGH));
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

/**
 * What changed for the client since a ticket was opened, without the change its first line already tells: "Carol changed
 * the day from Friday, December 25 to Wednesday, December 30." A sentence that differs by more than that day stays.
 */
export function changesUnder<T extends { statement: string; before: string | null }>(description: string, changes: T[]): T[] {
  const day = description.split("\n")[0].match(/ changed the day from (.+) to (.+)\.\s*$/);
  return day ? changes.filter((c) => !c.before?.includes(day[1]) || c.statement !== c.before.replace(day[1], day[2])) : changes;
}

/* ---------- Small rules of the screens ---------- */

/** The ticked rows under "Did this answer any earlier questions?". A note this conversation replaces is no row there, so it is not counted. */
export const tickedRows = (settles: string[], rows: { id: string }[]): string[] => settles.filter((id) => rows.some((r) => r.id === id));

/** The summary may still say what the User has corrected: the words of a note changed, not only its day, and nobody rewrote the summary since. */
export const summaryIsOlder = (notes: Pick<Fact, "statement" | "verdict" | "corrected_from" | "summary_newer">[]): boolean =>
  notes.some((f) => !!f.corrected_from && f.corrected_from !== f.statement && !f.summary_newer && f.verdict !== "declined");

/** "today" or "Fri, Dec 25". The year shows when the day is more than 180 days away, as on Today. */
export function dayLine(ymd: string, today: string): string {
  if (ymd === today) return "today";
  const far = Math.abs(Date.parse(ymd) - Date.parse(today)) > 180 * 86400000;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) }).format(Date.parse(ymd));
}

/** Where the console goes when another User is chosen. What is open belongs to one User, so it gives way to the list it came from. */
export function afterSwitch<V extends string>(view: V, ticketOpen: boolean): V | "queue" | "tasks" | "projects" {
  if (view === "event") return "queue";
  if (view === "project" || view === "preview") return view === "project" && ticketOpen ? "tasks" : "projects";
  return view;
}

const PLACE = { tasks: "tickets", queue: "queue", sources: "email and uploads" };

/** The link at the end of a long group on Today. It leaves the page, so it says where it goes. */
export const openListLabel = (view: keyof typeof PLACE, name: string): string => `Open ${name}'s ${PLACE[view]}`;
