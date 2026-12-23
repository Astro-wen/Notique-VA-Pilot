const FALLBACK_TZ = "America/Los_Angeles";

type Style = "parts" | "long" | "short" | "weekday" | "clock";

const STYLES: Record<Style, Intl.DateTimeFormatOptions> = {
  parts: { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" },
  long: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
  short: { month: "long", day: "numeric" },
  weekday: { weekday: "long" },
  clock: { hour: "numeric", minute: "2-digit" },
};

// Building a formatter is slow and one check asks for hundreds of dates in the same few zones, so they are kept.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(style: Style, tz: string): Intl.DateTimeFormat {
  const key = `${style}|${tz}`;
  const kept = formatters.get(key);
  if (kept) return kept;
  let made: Intl.DateTimeFormat;
  try {
    made = new Intl.DateTimeFormat("en-US", { ...STYLES[style], timeZone: tz });
  } catch {
    // A time zone this server does not know.
    made = new Intl.DateTimeFormat("en-US", { ...STYLES[style], timeZone: FALLBACK_TZ });
  }
  // Zone names come from profiles and are few. The cap only guards against a flood of made up ones.
  if (formatters.size < 2000) formatters.set(key, made);
  return made;
}

/** Minutes between UTC and the zone at an instant. Los Angeles in winter is -480. */
function offsetMinutes(at: Date, tz: string): number {
  const parts = formatter("parts", tz).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The instant moved by the zone's offset, so its UTC fields read as the local wall clock. */
function shifted(at: Date, tz: string): Date {
  return new Date(at.getTime() + offsetMinutes(at, tz) * 60000);
}

/**
 * Calendar parts of an instant in a time zone. An invalid zone falls back to America/Los_Angeles.
 * month is 1 to 12. weekday is 0 for Sunday to 6 for Saturday.
 */
export function localParts(at: Date, tz: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const local = shifted(at, tz);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    weekday: local.getUTCDay(),
  };
}

/**
 * The instant of a wall clock time in a time zone. Correct across daylight saving changes.
 * month is 1 to 12. A day outside the month rolls over, so day 0 is the last day of the month before.
 */
export function zonedInstant(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offset is only known for an instant, so guess the instant, then correct it with the offset found there.
  const first = new Date(wall - offsetMinutes(new Date(wall), tz) * 60000);
  const second = new Date(wall - offsetMinutes(first, tz) * 60000);
  if (shifted(second, tz).getTime() === wall) return second;
  if (shifted(first, tz).getTime() === wall) return first;
  // A time the clocks skip in spring. Read it as the same time on the old offset, which lands after the change.
  return second.getTime() > first.getTime() ? second : first;
}

/** "Monday, December 28, 2026" */
export function longDate(at: Date, tz: string): string {
  return formatter("long", tz).format(at);
}

/** "December 28" */
export function shortDate(at: Date, tz: string): string {
  return formatter("short", tz).format(at);
}

/** "Monday" */
export function weekdayName(at: Date, tz: string): string {
  return formatter("weekday", tz).format(at);
}

/** "4:12 PM" */
export function clockTime(at: Date, tz: string): string {
  // Newer runtimes put a narrow no-break space before AM and PM. Stored text gets a plain one.
  return formatter("clock", tz).format(at).replace(/[\u00a0\u202f]/g, " ");
}

/** "2026/12/28", the UTC calendar date, for Gmail after: and before:. */
export function gmailDate(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getUTCFullYear()}/${pad(at.getUTCMonth() + 1)}/${pad(at.getUTCDate())}`;
}
