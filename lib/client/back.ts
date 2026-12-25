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

/** A request the assistant has, as the home page gets it. */
interface Open {
  eta: string | null;
  promised?: string | null;
  day_kind?: DayWord | null;
  is_request?: boolean;
}

/**
 * "Patrick is back Monday. Walter was promised this Sunday." for a request whose day falls before the assistant is
 * back. Null once that day has passed, and when the assistant gave a time on or before it. `client` is how a sentence names the client.
 */
export function backBeforeDay(t: Open, assistant: string, client: string, tz?: string | null, now = new Date()): string | null {
  if (!t.promised) return null;
  const back = backLine(assistant, t.promised, t.day_kind, tz, now);
  const today = toLocalInput(now.toISOString(), tz ?? "America/Los_Angeles").slice(0, 10);
  const last = lastDay(t.promised, t.day_kind);
  if (!back || last < today || (t.eta && toLocalInput(t.eta, tz ?? "America/Los_Angeles").slice(0, 10) <= last)) return null;
  const day = dayAhead(t.promised, today);
  if (t.day_kind === "for") return `${back} This is for ${day}.`;
  // "Walter was promised this today" would tell when he was promised it.
  const when = t.day_kind === "before" ? `before ${day}` : /^to/.test(day) ? `by ${day}` : day;
  if (t.is_request) return `${back} You need this ${t.day_kind === "before" ? "before" : "by"} ${day}.`;
  return `${back} ${client[0].toUpperCase()}${client.slice(1)} was promised this ${when}.`;
}
