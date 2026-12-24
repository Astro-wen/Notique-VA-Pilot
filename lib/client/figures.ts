/* Finds the numbers and dates in a note, so a screen can make them stand out: money, percentages, dates,
   weekdays, clock times and years. A street number is not one of them. */

const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day";
const TIME = "\\d{1,2}(?::\\d{2})?\\s?(?:[aApP][mM]\\b|[aApP]\\.[mM]\\.)";
const STREET = "(?:St|Ave|Pl|Rd|Dr|Ln|Ct|Way|Blvd|Row|Lane|Court|Street|Avenue|Place|Road|Drive|Terrace|Circle)";

const FIGURE = [
  // $758,000   $1.2 million   $550
  "\\$\\s?\\d[\\d,]*(?:\\.\\d+)?(?:\\s?(?:million|thousand)\\b|[kKmM]\\b)?",
  // 6.25%   5 percent
  "\\d+(?:\\.\\d+)?\\s?(?:%|percent\\b)",
  // Monday, December 28 at noon   January 29, 2027   Dec 3
  `(?:${DAY},?\\s+)?\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,\\s+\\d{4}\\b)?(?:\\s+at\\s+(?:${TIME}|noon|midnight))?`,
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
