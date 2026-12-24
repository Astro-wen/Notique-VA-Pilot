/* What the VA's screens read out of a text: the sentences behind a note, the day a promise names,
   the title for a ticket, and which lines of a first draft are still to fill in. Pure functions. */

const DAY_MS = 86400000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const COMMON = new Set("the and for are was has had his her him she its you our not but can who how why any all may did per about after also been before being both could does each from have here into just more need needs once only other over said some such than that their them then there these they this those want wants were what when where whether which while will with would your".split(" "));

/** The words that carry a text, each cut to its stem, so "listing" and "listings" are one. Numbers count as they are. */
function stems(text: string): string[] {
  const words = text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").match(/\d+|[\p{L}]{3,}/gu) ?? [];
  return Array.from(new Set(words.filter((w) => !COMMON.has(w)).map((w) => (/\d/.test(w) ? w : w.replace(/s$/, "").slice(0, 5)))));
}

/** Cuts a text into sentences. "2 p.m. at the house" and "Dr. Lee" are no place to cut. */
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

/** A quote up to this long is shown as it is. */
const SHORT = 160;

/**
 * The sentence or two of a long quote that carry the note: the ones that share the most words with it. A word that
 * is said all over the quote counts for little. Null when the quote is short enough to stand whole.
 */
export function proofOf(quote: string, note: string): string | null {
  const all = sentences(quote);
  if (quote.length <= SHORT || all.length < 3) return null;
  const said = all.map((s) => new Set(stems(s)));
  const worth = new Map(stems(note).map((w) => [w, 1 / Math.max(1, said.filter((s) => s.has(w)).length)]));
  const score = (at: number, told: Set<string>) => [...said[at]].reduce((sum, w) => sum + (told.has(w) ? 0 : (worth.get(w) ?? 0)), 0);
  const best = (told: Set<string>, not: number) => all.reduce<{ at: number; score: number }>((top, _, at) => (at !== not && score(at, told) > top.score ? { at, score: score(at, told) } : top), { at: -1, score: 0 });
  const one = best(new Set(), -1);
  if (one.at < 0) return null;
  const two = best(said[one.at], one.at);
  const picked = (two.at >= 0 && two.score >= 1 ? [one.at, two.at] : [one.at]).sort((a, b) => a - b);
  const words = picked.map((at) => all[at]).join(picked.length === 2 && picked[1] - picked[0] > 1 ? " ... " : " ");
  return `${picked[0] > 0 ? "... " : ""}${words}${picked[picked.length - 1] < all.length - 1 ? " ..." : ""}`;
}

/**
 * The day a promise names in full behind "by", "before" or "on", as YYYY-MM-DD: "by tomorrow, Thursday, December 24,
 * at 5 PM". `said` is the day of the conversation and gives the year. Null when it names none, or more than one.
 */
export function promisedIn(statement: string, said: string): string | null {
  const names = /\b(?:by|before|on)\s+(?:(?:today|tonight|tomorrow),?\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s+(?:shoot|closing|showing|tour|inspection|open house|deadline|meeting|appointment))(?:,?\s+(20\d{2})\b)?/g;
  const from = Date.parse(`${said}T00:00:00Z`);
  const days = new Set<string>();
  for (const m of statement.matchAll(names)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    const on = (year: number) => new Date(Date.UTC(year, month, Number(m[2])));
    let at = on(m[3] ? Number(m[3]) : Number(said.slice(0, 4)));
    if (!m[3] && at.getTime() < from) at = on(Number(said.slice(0, 4)) + 1);
    if (at.getUTCMonth() !== month) continue;
    // Most of a year away it was a day already past, not a promise.
    if (!m[3] && at.getTime() - from > 300 * DAY_MS) continue;
    days.add(at.toISOString().slice(0, 10));
  }
  return days.size === 1 ? [...days][0] : null;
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
  return (rest.charAt(0).toUpperCase() + rest.slice(1)).slice(0, 140);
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
