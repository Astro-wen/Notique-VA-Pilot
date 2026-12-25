import { backOn } from "@/lib/server/time";
import type { DayWord } from "@/lib/types";
import { dayName, toLocalInput } from "./format";

/** A day in the days ahead inside a sentence: "today", "tomorrow", "Monday". */
function dayAhead(ymd: string, today: string): string {
  const days = Math.round((Date.parse(ymd) - Date.parse(today)) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  // A weekday alone names one day only within the week.
  return days > 1 && days < 7 ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(new Date(ymd)) : dayName(ymd);
}

/** The last day on which work for this day is still in time: the day itself, or the one in front of it for "before Sunday". */
const lastDay = (day: string, kind?: DayWord | null) => (kind === "before" ? new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10) : day);

/** "Patrick is back Monday." when work for this day would have to be done before the assistant is back. Null when they are there in time. */
export function backLine(assistant: string, day: string, kind: DayWord | null | undefined, tz?: string | null, now = new Date()): string | null {
  const zone = tz ?? "America/Los_Angeles";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const back = backOn(now, zone);
  return back && lastDay(day, kind) < back ? `${assistant} is back ${dayAhead(back, toLocalInput(now.toISOString(), zone).slice(0, 10))}.` : null;
}
