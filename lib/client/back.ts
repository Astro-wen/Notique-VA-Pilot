import { backOn } from "@/lib/server/time";
import { SEVERAL } from "@/lib/several";
import type { DayWord, Task } from "@/lib/types";
import { dayName, toLocalInput } from "./format";

/** A day in the days ahead inside a sentence: "today", "tomorrow", "Monday". */
function dayAhead(ymd: string, today: string): string {
  const days = Math.round((Date.parse(ymd) - Date.parse(today)) / 86400000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  // A weekday alone names one day only within the week.
  return days > 1 && days < 7 ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(new Date(ymd)) : dayName(ymd);
}

/** What is wrong with a day somebody chooses, with its hour, or null. `now` is that person's time as the fields hold it: "2026-12-26T21:24". */
export function dayGone(day: string, hour: string, now: string): string | null {
  const today = now.slice(0, 10);
  if (!day || day > today) return null;
  if (day < today) return "That day has passed. Choose another one.";
  return hour && hour < now.slice(11, 16) ? "That hour has passed. Choose another one." : null;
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

/** Where a request stands that nobody has started: "Patrick has seen it" once a VA opened it. */
export const notStarted = (t: Pick<Task, "seen_by">): string => (t.seen_by ? `${t.seen_by} has seen it` : "Not started yet");

/** What a new request that names no day says where it stands: also when the assistant is back, while that is not now and no VA opened it. "Not started yet. Patrick is back Monday." */
export function notStartedBack(t: Pick<Task, "seen_by">, assistant: string | null | undefined, tz?: string | null, now = new Date()): string {
  const zone = tz ?? "America/Los_Angeles";
  const back = assistant && !t.seen_by ? backOn(now, zone) : null;
  return back ? `${notStarted(t)}. ${assistant} is back ${dayAhead(back, toLocalInput(now.toISOString(), zone).slice(0, 10))}.` : notStarted(t);
}

/** What comes next on a request that nobody has started. Null once a time was given, while it may be off, and for notes about several clients, which come back without work. */
export const whatComes = (t: Pick<Task, "status" | "eta" | "maybe_dropped" | "requested_via">, assistant: string | null | undefined): string | null =>
  assistant && t.status === "received" && !t.eta && !t.maybe_dropped && t.requested_via !== SEVERAL ? `${assistant} will give you a time and send the finished work here.` : null;

/**
 * The day a request is wanted by, while no time was given for it, with what she would ask next in one sentence behind it.
 * Of a promise whose day comes before her assistant is back: "Promised for Sat, Dec 26 at noon. Toby is back Monday."
 * What she asked for herself said so in the form. Of any that nobody has started, that it was seen.
 */
export function withBack(text: string, t: Pick<Task, "status" | "eta" | "eta_older" | "promised" | "day_kind" | "is_request" | "seen_by">, assistant: string | null | undefined, tz?: string | null, now = new Date()): string {
  if (!t.promised || (t.eta && !t.eta_older) || !["received", "in_progress"].includes(t.status)) return text;
  const zone = tz ?? "America/Los_Angeles";
  const ahead = t.promised >= toLocalInput(now.toISOString(), zone).slice(0, 10);
  const back = assistant && ahead && !t.is_request ? backLine(assistant, t.promised, t.day_kind, zone, now) : null;
  const more = back ?? (t.status === "received" && t.seen_by ? `${notStarted(t)}.` : null);
  return more ? `${text}. ${more}` : text;
}
