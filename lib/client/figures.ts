/* Finds the numbers and dates in a note, so a screen can make them stand out: money, percentages, dates,
   weekdays, clock times, years, and soft dates such as "end of June". A street number is not one of them. */

const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const SEASON = "(?:[sS]pring|[sS]ummer|[fF]all|[aA]utumn|[wW]inter)";
const DAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day";
const TIME = "\\d{1,2}(?::\\d{2})?\\s?(?:[aApP][mM]\\b|[aApP]\\.[mM]\\.)";
const STREET = "(?:St|Ave|Pl|Rd|Dr|Ln|Ct|Way|Blvd|Row|Lane|Court|Street|Avenue|Place|Road|Drive|Terrace|Circle)";
/** A month with no day behind it: "June", "June 2027". "June 12" is a date of its own. */
const MONTH_ALONE = `${MONTH}\\b(?!\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b)(?:\\s+\\d{4}\\b)?`;

const FIGURE = [
  // $758,000   $1.2 million   $550
  "\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:million|thousand)\\b|[kKmM]\\b)?",
  // 6.25%   5 percent
  "\\d+(?:\\.\\d+)?\\s?(?:%|percent\\b)",
  // Monday, December 28 at noon   January 29, 2027   Dec 3
  `(?:${DAY},?\\s+)?\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,\\s+\\d{4}\\b)?(?:\\s+at\\s+(?:${TIME}|noon|midnight))?`,
  // end of June   the end of the month
  `\\b(?:[eE]nd|[mM]iddle|[bB]eginning|[sS]tart)\\s+of\\s+(?:(?:the|this|next)\\s+(?:week|month|year)\\b|(?:the\\s+)?${SEASON}\\b|${MONTH_ALONE})`,
  // early January   mid March 2027
  `\\b(?:[eE]arly|[mM]id|[lL]ate)[\\s-]+(?:${SEASON}\\b|${MONTH_ALONE})`,
  // by spring   before the summer
  `\\b(?:[bB]y|[bB]efore|[aA]fter|[uU]ntil|[tT]his|[nN]ext)\\s+(?:the\\s+)?${SEASON}\\b`,
  // in June   by March 2027
  `\\b(?:[bB]y|[bB]efore|[aA]fter|[uU]ntil|[iI]n|[sS]ince|[tT]his|[nN]ext)\\s+${MONTH_ALONE}`,
  // June 2027
  `\\b${MONTH}\\.?\\s+\\d{4}\\b`,
  // 12/28   12/28/2026
  "\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b",
  // 10:30 AM   7 am
  `\\b${TIME}`,
  // Saturday
  `\\b${DAY}\\b`,
  // 2024, unless it is a house number
  `\\b(?:19|20)\\d{2}\\b(?!\\s+(?:[NSEW]{1,2}\\s|(?:[A-Z][a-z]+\\s+){1,2}${STREET}\\b))`,
].join("|");

export interface FigurePart {
  text: string;
  figure: boolean;
}

/** The note cut into plain text and figures, in order. */
export function figureParts(text: string): FigurePart[] {
  const parts: FigurePart[] = [];
  let at = 0;
  for (const m of text.matchAll(new RegExp(FIGURE, "g"))) {
    const start = m.index ?? 0;
    if (start > at) parts.push({ text: text.slice(at, start), figure: false });
    parts.push({ text: m[0], figure: true });
    at = start + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), figure: false });
  return parts;
}

export function hasFigures(text: string): boolean {
  return new RegExp(FIGURE).test(text);
}

/**
 * What a figure says: `needs` is what a reader must already know for it to be nothing new, `tells` is what it
 * adds. "$758K" says the same as "$758,000", and "December 28" is part of "Monday, December 28 at noon".
 */
function meaning(figure: string): { needs: string[]; tells: string[] } {
  const text = figure.toLowerCase().replace(/\s+/g, " ").trim();
  if (text.startsWith("$")) {
    const times = /(million|m)$/.test(text) ? 1e6 : /(thousand|k)$/.test(text) ? 1e3 : 1;
    const money = [`$${Math.round(parseFloat(text.replace(/[$,\s]/g, "")) * times * 100)}`];
    return { needs: money, tells: money };
  }
  const date = figure.match(new RegExp(`(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,\\s+(\\d{4}))?`));
  if (!date) return { needs: [text], tells: [text] };
  const at = figure.match(new RegExp(`\\bat\\s+(${TIME}|noon|midnight)`))?.[1].toLowerCase().replace(/[\s.]/g, "");
  const needs = [`${date[1].slice(0, 3).toLowerCase()} ${Number(date[2])}`];
  if (date[3]) needs.push(date[3]);
  if (at) needs.push(at);
  // The weekday belongs to the date, so it is nothing new once the date is known.
  const day = figure.match(new RegExp(DAY))?.[0].toLowerCase();
  return { needs, tells: day ? [...needs, day] : needs };
}

/** Leaves out a note when every figure in it is already in a note above. `keep` names the notes that always stay. */
export function withoutRepeats<T extends { statement: string }>(notes: T[], keep: (note: T) => boolean): T[] {
  const told = new Set<string>();
  return notes.filter((note) => {
    const figures = figureParts(note.statement).filter((p) => p.figure).map((p) => meaning(p.text));
    const repeats = figures.length > 0 && figures.every((f) => f.needs.every((x) => told.has(x)));
    if (repeats && !keep(note)) return false;
    figures.forEach((f) => f.tells.forEach((x) => told.add(x)));
    return true;
  });
}
