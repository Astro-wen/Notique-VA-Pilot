/** The ETA against the day and the hour the User promised. Only what is certain counts: a promise that shows no full hour has its day alone. */
import { dayText, fromLocalInput, missesDay, promisedAt, toLocalInput } from "@/lib/client/format";
import { isHoliday } from "@/lib/server/time";
import type { Task, TaskMessage } from "@/lib/types";
import { missedDay } from "./words";

type Promised = Pick<Task, "eta" | "promised" | "day_met" | "status" | "is_request" | "day_kind" | "day_time">;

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

/** The promised hour, then common delivery times on the working days that follow in the User's day, so nobody has to fight the date picker. `value` is what the field holds. */
export function etaPresets(task: Promised, tz: string): { label: string; value: string }[] {
  const today = Date.parse(toLocalInput(null, tz).slice(0, 10));
  const day = (away: number) => new Date(today + away * 86400000);
  const works = (d: Date) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !isHoliday(d);
  const at = (away: number, hour: "9 AM" | "5 PM") => ({
    label: `${away === 0 ? "Today" : away === 1 ? "Tomorrow" : day(away).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${hour}`,
    value: `${day(away).toISOString().slice(0, 10)}T${hour === "9 AM" ? "09" : "17"}:00`,
  });
  const ahead = (p: { value: string }) => (fromLocalInput(p.value, tz)?.getTime() ?? 0) > Date.now() + 30 * 60 * 1000;
  const [next, second] = [1, 2, 3, 4, 5, 6, 7].filter((away) => works(day(away)));
  const promised = promisedPreset(task, tz);
  const rest = [...(works(day(0)) ? [at(0, "5 PM")] : []), at(next, "9 AM"), at(next, "5 PM"), at(second, "5 PM")].filter(ahead);
  // Of a day without an hour, on a day nobody works, every other choice may come after it. Then the end of that day leads.
  const last = task.promised && !promised && (task.day_kind ?? "by") !== "for" ? at((Date.parse(task.promised) - today) / 86400000 - (task.day_kind === "before" ? 1 : 0), "5 PM") : null;
  const misses = (p: { value: string }) => missesDay(task, (fromLocalInput(p.value, tz) as Date).toISOString(), tz);
  const first = promised ?? (last && ahead(last) && !misses(last) && rest.every(misses) ? last : null);
  return [...(first ? [first] : []), ...rest.filter((p) => p.value !== first?.value)];
}

/** "Later than promised: today at noon", or "Later than Thu, Jan 7 at 10 AM" for the day of a showing. Null when the ETA is in time. */
export function laterThanPromised(task: Promised, tz: string, eta: string | null): string | null {
  const missed = missedDay(task, tz, eta);
  if (!missed) return null;
  const day = nearDay(missed, tz);
  const time = task.day_time ? ` at ${task.day_time}` : "";
  // The day of a showing is not a day the work was promised by.
  if (task.day_kind === "for") return `Later than ${day}${time}`;
  return `Later than ${task.is_request ? "needed" : "promised"}: ${task.day_kind === "before" ? "before " : ""}${day}${task.day_kind === "before" ? "" : time}`;
}

/**
 * Whether the User still has to hear why it is late: the ETA that is set is later than promised, and no VA has written
 * since it was set. A time that is only
 * picked, or that was set for an earlier day, the User does not see: a reason would go out without the new day.
 */
export const whyIsOpen = (task: Promised & Pick<Task, "eta_older">, tz: string, picked: string | null, setAt: string | undefined, messages: Pick<TaskMessage, "sender_role" | "created_at">[]): boolean =>
  !picked && !task.eta_older && !!laterThanPromised(task, tz, task.eta) && !messages.some((m) => m.sender_role === "va" && !!setAt && Date.parse(m.created_at) > Date.parse(setAt));
