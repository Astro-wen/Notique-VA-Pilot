/** Offset in minutes between UTC and the given IANA zone at a given instant. */
function tzOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - date.getTime()) / 60000);
}

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "America/Los_Angeles";
  }
}

/** The day of the month of the nth weekday of a month. nth -1 is the last one. Sunday is 0. */
function nthWeekday(year: number, month: number, weekday: number, nth: number): number {
  if (nth < 0) {
    const last = new Date(Date.UTC(year, month, 0));
    return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
  }
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
}

/**
 * The US federal holidays, on which nobody works: New Year's Day, Martin Luther King Jr. Day, Presidents' Day, Memorial
 * Day, Juneteenth, July 4, Labor Day, Columbus Day, Veterans Day, Thanksgiving and Christmas Day. One that falls on a
 * weekend is taken on the nearest weekday, as offices do.
 * The day is given as a UTC date whose parts are the calendar day.
 */
export function isHoliday(day: Date): boolean {
  const [year, month, date, weekday] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), day.getUTCDay()];
  if (month === 1 && date === nthWeekday(year, 1, 1, 3)) return true;
  if (month === 2 && date === nthWeekday(year, 2, 1, 3)) return true;
  if (month === 5 && date === nthWeekday(year, 5, 1, -1)) return true;
  if (month === 9 && date === nthWeekday(year, 9, 1, 1)) return true;
  if (month === 10 && date === nthWeekday(year, 10, 1, 2)) return true;
  if (month === 11 && date === nthWeekday(year, 11, 4, 4)) return true;
  const fixed = (at: Date) => ["1-1", "6-19", "7-4", "11-11", "12-25"].includes(`${at.getUTCMonth() + 1}-${at.getUTCDate()}`);
  if (fixed(day)) return true;
  if (weekday === 1) return fixed(new Date(Date.UTC(year, month - 1, date - 1)));
  if (weekday === 5) return fixed(new Date(Date.UTC(year, month - 1, date + 1)));
  return false;
}

/**
 * Default SLA: 9:00 AM on the next business day in the agent's time zone. Weekends and holidays are skipped.
 */
export function nextBusinessDayNine(from: Date, tz: string): Date {
  const timeZone = safeZone(tz);
  const offset = tzOffsetMinutes(from, timeZone);
  const local = new Date(from.getTime() + offset * 60000);
  const target = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 9, 0, 0));
  do {
    target.setUTCDate(target.getUTCDate() + 1);
  } while (target.getUTCDay() === 0 || target.getUTCDay() === 6 || isHoliday(target));
  const guess = new Date(target.getTime() - offset * 60000);
  const offsetAtTarget = tzOffsetMinutes(guess, timeZone);
  return new Date(target.getTime() - offsetAtTarget * 60000);
}

/** The hour the assistant's day ends, on the User's clock. The morning it begins is the 9:00 AM above. */
const DAY_ENDS = 17;

/**
 * The day the assistant works next, as YYYY-MM-DD on the User's calendar. Null on a working day until it ends: then
 * they are there, or come in that morning.
 */
export function backOn(now: Date, tz: string): string | null {
  const timeZone = safeZone(tz);
  const local = new Date(now.getTime() + tzOffsetMinutes(now, timeZone) * 60000);
  const free = local.getUTCDay() === 0 || local.getUTCDay() === 6 || isHoliday(local);
  if (!free && local.getUTCHours() < DAY_ENDS) return null;
  return nextWorkDay(now, timeZone);
}

/** The first working day after today, as YYYY-MM-DD on the User's calendar. */
export function nextWorkDay(now: Date, tz: string): string {
  const next = nextBusinessDayNine(now, tz);
  return new Date(next.getTime() + tzOffsetMinutes(next, safeZone(tz)) * 60000).toISOString().slice(0, 10);
}

/** Monday 00:00 of the current week in the given time zone. */
export function startOfWeekIn(now: Date, tz: string): Date {
  const timeZone = safeZone(tz);
  const offset = tzOffsetMinutes(now, timeZone);
  const local = new Date(now.getTime() + offset * 60000);
  const monday = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const guess = new Date(monday.getTime() - offset * 60000);
  return new Date(monday.getTime() - tzOffsetMinutes(guess, timeZone) * 60000);
}

/** Nothing is sent to a User from this hour of her evening on, until the hour below of the morning. */
const [NIGHT_FROM, NIGHT_TO] = [20, 8];

/** The moment itself by day, and in the night the 8:00 AM that ends it, on the User's clock. */
export function outOfNight(at: Date, tz: string): Date {
  const timeZone = safeZone(tz);
  const offset = tzOffsetMinutes(at, timeZone);
  const local = new Date(at.getTime() + offset * 60000);
  const hour = local.getUTCHours();
  if (hour >= NIGHT_TO && hour < NIGHT_FROM) return at;
  const morning = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hour >= NIGHT_FROM ? 1 : 0), NIGHT_TO);
  // The clocks may change in that night.
  return new Date(morning - tzOffsetMinutes(new Date(morning - offset * 60000), timeZone) * 60000);
}
