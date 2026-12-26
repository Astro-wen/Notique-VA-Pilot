/* A year that stands alone, "a furnace from 2016", is neither an amount nor a day. One that a checked note replaced is
   named over a draft that still says it. Only what is certain: in doubt a number is no year. */

const MONTH = "(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)[a-z]*\\.?";
/** Part of a date, an address, a unit, an amount or a longer number. */
const NOT_BEFORE = new RegExp(`[-\\u2013\\d$#/.,]$|\\b${MONTH},?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?$|\\$\\s$|\\b(?:unit|suite|apt|apartment|number|no|box|room|lot|mls)\\.?\\s+$`, "i");
/** "2019 Oak Street", "2019 square feet", "2016 to 2018". */
const NOT_BEHIND = /^(?:[-\u2013/%:]|[.,]\d|\d|\s+(?:[NSEW]\.?\s+)?(?:\p{Lu}(?!\p{Lu}{2})|\d)|\s*(?:sq\b|square\b|feet\b|foot\b|ft\b|acres?\b|miles?\b|people\b|dollars?\b|percent\b|units?\b|steps?\b|[AaPp]\.?[Mm]\b|(?:to|or|and)\s+\d))/u;

/** The years in a text that stand alone, in order. */
export function bareYears(text: string): { start: number; end: number; year: string }[] {
  return [...text.matchAll(/(?:19|20)\d\d/g)]
    .map((m) => ({ start: m.index, end: m.index + 4, year: m[0] }))
    .filter((y) => !/[\p{L}\d]$/u.test(text.slice(0, y.start)) && !/^\p{L}/u.test(text.slice(y.end)) && !NOT_BEFORE.test(text.slice(0, y.start)) && !NOT_BEHIND.test(text.slice(y.end)));
}

/** Words that say nothing about which thing a sentence is about: what was done to it, and by whom it is said. */
const IDLE = new Set("asked book call check copy deliver draft email find finish message prepare print pull review schedule send sent share show tell text write three four five seven eight nine today tomorrow tonight noon about after also around back been before being brand client could date does done from have here home homes house houses installed into just last made make more need needs only original originally other over owner owners place property purchased bought redone remodeled renovated repaired repainted painted replaced said says seller sellers since sold some still than that their them then there they this updated upgraded very want wants were what when which will with work year years your new street avenue court road drive lane".split(" "));
/** What a sentence can begin with, in a large letter, that is certainly no name. */
const BEGINS = /^\s*(?:(?:The|A|An|New)\s+)?(roof|furnace|boiler|kitchen|windows?|siding|deck|plumbing|wiring|heater|flooring|carpets?|garage|fence|driveway|foundation|bathrooms?)\b/i;
/** The things a sentence speaks of, in small letters. A name or a street is written large. */
export const thingsIn = (text: string): string[] => [...new Set([...(BEGINS.exec(text)?.slice(1) ?? []), ...(text.match(/(?<![\p{L}'\u2019-])(?:\p{Ll}{4,}|\p{Lu}{4,})(?![\p{L}'\u2019])/gu) ?? [])].map((w) => w.toLowerCase()).filter((w) => !IDLE.has(w)).map((w) => w.replace(/s$/, "")))];

/** The same without what can be of anything: "a list", "the details". */
export const ownThings = (text: string): string[] => thingsIn(text).filter((w) => !/^(?:list|detail|option|question|answer|information|info|note|thing|update|reply|everything|week|weekend|morning|afternoon|evening)$/.test(w));

/** The year a newer sentence took out of an older one, the one in its place, and the things both speak of. Null when one of these is not certain. */
export function yearReplaced(before: string, statement: string): { was: string; now: string; of: string[] } | null {
  const [old, now] = [before, statement].map((t) => [...new Set(bareYears(t).map((y) => y.year))]);
  const [gone, come] = [old.filter((y) => !statement.includes(y)), now.filter((y) => !before.includes(y))];
  if (old.length !== 1 || now.length !== 1 || !gone.length || !come.length) return null;
  const said = thingsIn(statement);
  const both = thingsIn(before).filter((w) => said.includes(w));
  // "Built in 1998" is the year of the house, whatever else the sentence names. Elsewhere "built" counts only where no thing is named.
  const house = [before, statement].every((t) => /\bbuilt\s+(?:in\s+)?$/i.test(t.slice(0, bareYears(t)[0].start)));
  const things = house ? ["built"] : both.filter((w) => w !== "built");
  const of = things.length ? things : both;
  return of.length ? { was: gone[0], now: come[0], of } : null;
}
