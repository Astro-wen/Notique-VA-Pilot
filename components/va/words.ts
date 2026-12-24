/* What the VA's screens read out of a text: the sentences behind a note,
   the title for a ticket, and which lines of a first draft are still to fill in. Pure functions. */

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
 * The sentence of a long quote that carries the note: the one that shares the most words with it. A word that is said
 * all over the quote counts for little. A second sentence comes along only when the first leaves out much of what the
 * note says. Null when the quote is short enough to stand whole.
 */
export function proofOf(quote: string, note: string): string | null {
  const all = sentences(quote);
  if (quote.length <= SHORT || all.length < 3) return null;
  const said = all.map((s) => new Set(stems(s)));
  // Only words the quote has can be covered by it. How often it has them says how much they tell.
  const told = stems(note).flatMap((w) => {
    const times = said.filter((s) => s.has(w)).length;
    return times ? [{ w, worth: 1 / times }] : [];
  });
  const best = (words: typeof told) =>
    said.reduce(
      (top, has, at) => {
        const score = words.reduce((sum, t) => sum + (has.has(t.w) ? t.worth : 0), 0);
        return score > top.score ? { at, score } : top;
      },
      { at: -1, score: 0 },
    );
  const one = best(told);
  if (one.at < 0) return null;
  const left = told.filter((t) => !said[one.at].has(t.w));
  const covered = left.length * 3 < told.length;
  const two = covered ? null : best(left);
  // A client, a street or a number in common is no proof: every sentence may name them. It takes two other words.
  const names = new Set(stems((note.trim().replace(/^\S+/, "").match(/\b(?:\p{Lu}[\p{L}'’]*|\d[\d,]*)/gu) ?? []).join(" ")));
  const second = two && left.filter((t) => !names.has(t.w) && said[two.at]?.has(t.w)).length >= 2 ? two.at : -1;
  const picked = (second >= 0 ? [one.at, second] : [one.at]).sort((x, y) => x - y);
  const words = picked.map((at) => all[at]).join(picked.length === 2 && picked[1] - picked[0] > 1 ? " ... " : " ");
  return `${picked[0] > 0 ? "... " : ""}${words}${picked[picked.length - 1] < all.length - 1 ? " ..." : ""}`;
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

/**
 * What changed for the client since a ticket was opened, without the change its first line already tells: "Carol changed
 * the day from Friday, December 25 to Wednesday, December 30." A sentence that differs by more than that day stays.
 */
export function changesUnder<T extends { statement: string; before: string | null }>(description: string, changes: T[]): T[] {
  const day = description.split("\n")[0].match(/ changed the day from (.+) to (.+)\.\s*$/);
  return day ? changes.filter((c) => !c.before?.includes(day[1]) || c.statement !== c.before.replace(day[1], day[2])) : changes;
}
