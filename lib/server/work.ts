/**
 * Small rules about work that is opened from notes: what a User's correction looks like on a ticket,
 * and when a suggestion is work the VA already has. Pure functions, so they can be tested as they are.
 */

/* ---------- A correction on a ticket ---------- */

const CORRECTION = /^Corrected by [^\n:]{1,60}: [^\n]*(?:\n+|$)/;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** True for "by Tuesday, December 29" or "on Dec 29" and 2026-12-29. */
function namesDay(text: string, ymd: string): boolean {
  const [month, date] = longDay(ymd).split(", ")[1].split(" ");
  return new RegExp(`\\b(${month}|${month.slice(0, 3)}\\.?) ${date}(?!\\d)`, "i").test(text);
}

/** "Monday, December 28" for 2026-12-28. */
function longDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * "Corrected by Jarvis: Dana's budget is $950,000."
 * With a due day that the User changed: "... Due Monday, December 28." or "... No due date."
 * A sentence that names the day itself is not told it twice.
 */
export function correctionLine(name: string | null | undefined, statement: string, due?: string | null): string {
  const first = oneLine((name ?? "").replace(/:/g, " ")).split(" ")[0] || "the User";
  const said = oneLine(statement);
  if (due === undefined || (due && namesDay(said, due))) return `Corrected by ${first}: ${said}`;
  return `Corrected by ${first}: ${/[.!?]$/.test(said) ? said : `${said}.`} ${due ? `Due ${longDay(due)}.` : "No due date."}`;
}

/** The first line of a ticket when it is a correction, or null. */
export function correctionIn(description: string): string | null {
  return CORRECTION.exec(description)?.[0].trimEnd() || null;
}

/** The ticket's text with this correction as its first line, in place of an earlier one. Null takes the line away. */
export function withCorrection(description: string, line: string | null): string {
  const rest = description.replace(CORRECTION, "");
  if (!line) return rest;
  return rest ? `${line}\n\n${rest}` : line;
}

/* ---------- The same work twice ---------- */

const SUBJECTS: [string, RegExp][] = [
  ["sales", /\b(sales?|sold|comparables?|comps?|prices?|pricing)\b/i],
  ["hoa", /\bhoa\b/i],
  ["permit", /\bpermits?\b/i],
  ["tax", /\btax(es)?\b/i],
  ["school", /\bschools?\b/i],
  ["inspection", /\binspect(ions?|ors?)\b/i],
  ["mortgage", /\bmortgages?\b/i],
];

const SUFFIX: Record<string, string> = { street: "st", avenue: "ave", court: "ct", road: "rd", drive: "dr", lane: "ln", place: "pl", boulevard: "blvd", terrace: "ter", circle: "cir", parkway: "pkwy", highway: "hwy" };
const KIND = "Street|St|Avenue|Ave|Court|Ct|Road|Rd|Drive|Dr|Lane|Ln|Place|Pl|Boulevard|Blvd|Way|Terrace|Ter|Circle|Cir|Parkway|Pkwy|Highway|Hwy";
/** "1840 S Field Ct", "55 Alder", "Alder Court". A number alone, such as "3 recent sales", is not an address. */
const ADDRESS = new RegExp(`\\b(?:(\\d{1,6})\\s+)?((?:(?:[NSEW]{1,2}|North|South|East|West)\\.?\\s+)?(?:(?:[A-Z][A-Za-z']+|\\d+(?:st|nd|rd|th))\\s+){1,3}(?:${KIND})\\b|(?:[A-Z][a-z']+))`, "g");

interface Address {
  number: string | null;
  street: string;
}

function addresses(text: string): Address[] {
  const found: Address[] = [];
  for (const m of text.matchAll(ADDRESS)) {
    const words = m[2].toLowerCase().replace(/\./g, "").split(/\s+/);
    const typed = words.length > 1;
    // One capitalised word is a street only behind a number: "55 Alder". A sentence is full of the other kind.
    if (!typed && !m[1]) continue;
    const kept = words.filter((w) => !/^(n|s|e|w|ne|nw|se|sw|north|south|east|west)$/.test(w));
    const last = kept[kept.length - 1];
    const street = typed && (SUFFIX[last] || Object.values(SUFFIX).includes(last) || last === "way") ? kept.slice(0, -1).join(" ") : kept.join(" ");
    if (street) found.push({ number: m[1] ?? null, street });
  }
  return found;
}

const samePlace = (a: Address, b: Address) => a.street === b.street && (!a.number || !b.number || a.number === b.number);

export interface Work {
  title: string;
  category?: string | null;
  description?: string | null;
}

const subjects = (title: string) => {
  // Homes for sale are a search, not a look at past sales.
  const text = title.replace(/\bfor[ -]sale\b/gi, " ");
  return SUBJECTS.filter(([, words]) => words.test(text)).map(([key]) => key);
};

/**
 * True when a suggestion is work that is already open: the same category, the same subject, and not about two
 * different addresses. In doubt it says no. One suggestion too many is dismissed in a tap, a missing one is never seen.
 */
export function sameWork(a: Work, b: Work): boolean {
  if ((a.category || "Research") !== (b.category || "Research")) return false;
  const [one, two] = [subjects(a.title), subjects(b.title)];
  if (one.length === 0 || one.join() !== two.join()) return false;
  const [here, there] = [a, b].map((w) => addresses(`${w.title}. ${w.description ?? ""}`));
  return here.length === 0 || there.length === 0 || here.some((x) => there.some((y) => samePlace(x, y)));
}
