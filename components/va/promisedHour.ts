/** The ETA against the day and the hour the User promised. Only what is certain counts: a promise that shows no full hour has its day alone. */
import { dayText, fromLocalInput, toLocalInput } from "@/lib/client/format";
import type { Task } from "@/lib/types";
import { missedDay } from "./words";

type Promised = Pick<Task, "eta" | "promised" | "status" | "is_request" | "day_kind" | "day_time">;

/** "13:30" for "1:30 PM", "12:00" for "noon". Null for a bare "3", which may be either half of the day, and for midnight, which may be either end of it. */
export function hourOf(text: string | null | undefined): string | null {
  if (/^noon$/i.test(text ?? "")) return "12:00";
  const m = /^(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(text ?? "");
  return m ? `${String((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, "0")}:${m[2] ?? "00"}` : null;
}

/** The promised hour as a date and time field holds it. The time of a showing is no deadline, so it gives none. */
function promisedAt(task: Promised): string | null {
  const hour = (task.day_kind ?? "by") === "by" ? hourOf(task.day_time) : null;
  return task.promised && hour ? `${task.promised}T${hour}` : null;
}

/** "today", "tomorrow", "yesterday" or "Thu, Jan 7", where the User is. */
function nearDay(ymd: string, tz: string): string {
  const today = toLocalInput(null, tz).slice(0, 10);
  const away = Math.round((Date.parse(ymd) - Date.parse(today)) / 86400000);
  return { "-1": "yesterday", "0": "today", "1": "tomorrow" }[String(away)] ?? dayText(ymd, today);
}

/** The promised hour as the first ETA to choose, "Today 3 PM" or "Thu, Jan 7 at noon", while it is still ahead. */
export function promisedPreset(task: Promised, tz: string): { label: string; value: string } | null {
  const value = promisedAt(task);
  if (!value || (fromLocalInput(value, tz)?.getTime() ?? 0) <= Date.now()) return null;
  const day = nearDay(task.promised as string, tz);
  const near = /^to/.test(day) && !/noon/i.test(task.day_time as string);
  return { label: `${day.charAt(0).toUpperCase()}${day.slice(1)}${near ? "" : " at"} ${task.day_time}`, value };
}

/** "Later than promised: today at noon", or "Later than Thu, Jan 7 at 10 AM" for the day of a showing. Said of an ETA on a later day, or on that day after the promised hour. Null when it is in time. */
export function laterThanPromised(task: Promised, tz: string, eta: string | null): string | null {
  if (!eta || !task.promised) return null;
  const hour = promisedAt(task);
  if (!missedDay(task, tz, eta) && !(hour && toLocalInput(eta, tz) > hour)) return null;
  const day = nearDay(task.promised, tz);
  const time = task.day_time ? ` at ${task.day_time}` : "";
  // The day of a showing is not a day the work was promised by.
  if (task.day_kind === "for") return `Later than ${day}${time}`;
  return `Later than ${task.is_request ? "needed" : "promised"}: ${task.day_kind === "before" ? "before " : ""}${day}${task.day_kind === "before" ? "" : time}`;
}
