/* Where an open ticket stands on the screens of the VA: its group, its words and its place. Pure functions. */
import { dateTime, dayText, inSentence, isoDay, remaining, spanWords, written } from "@/lib/client/format";
import { nextWorkDay } from "@/lib/server/time";
import { hourPassed, inOrder, standsAt, type Standing } from "@/lib/ticketOrder";
import type { Task } from "@/lib/types";
import { dayLine, etaOf, missedDay, wantedText } from "./words";

export type DueGroup = "overdue" | "today" | "soon" | "new" | "later" | "waiting";

const ymd = (tz: string, at = new Date()) => {
  try {
    return isoDay(tz).format(at);
  } catch {
    return isoDay("America/Los_Angeles").format(at);
  }
};

const weekday = written("en-US", { weekday: "long" });

/** The next working day by zone and day. It is the same all day long, and a list asks for it many times for each ticket. */
const workDays = new Map<string, number>();
function nextWork(tz: string, now: Date, today: string): number {
  const key = `${tz} ${today}`;
  const known = workDays.get(key) ?? Date.parse(nextWorkDay(now, tz));
  workDays.set(key, known);
  return known;
}

/** The ETA as the VA reads it back: "tomorrow, Mon, Dec 28, at 11:00 AM PST". The User's tomorrow can be the VA's today, so the day is named as well. */
export function etaWords(eta: string, tz: string, withZone = false): string {
  return inSentence(dateTime(eta, tz, withZone)).replace(/^tomorrow at /, `tomorrow, ${dayText(ymd(tz, new Date(eta)), ymd(tz))}, at `);
}

/** The days after today that cannot wait for later: tomorrow, and every day before the next working day. */
const soonEnd = (tz: string) => {
  const now = new Date();
  const today = ymd(tz, now);
  return Math.max(Date.parse(today) + 86400000, nextWork(tz, now, today) - 86400000);
};

/** The heading over them: "Due tomorrow", or "Due before Monday" when that is further than tomorrow. */
export function soonLabel(tz: string): string {
  const [last, today] = [soonEnd(tz), Date.parse(ymd(tz))];
  return last === today + 86400000 ? "Due tomorrow" : `Due before ${weekday("UTC").format(last + 86400000)}`;
}

/** The day the User promised the client, for a ticket with no ETA that counts. */
export const promisedDay = (task: Task, tz: string) => (etaOf(task) ? null : promisedFor(task, tz));

/** The same whether or not there is an ETA. `text` says what that day is, `late` is how long ago it was, in words. */
export function promisedFor(task: Task, tz: string): { group: "overdue" | "today" | "soon" | "later"; text: string; late: string | null } | null {
  if (!task.promised || task.day_met) return null;
  // "Before Monday" is due the day before.
  const at = Date.parse(task.promised) - (task.day_kind === "before" ? 86400000 : 0);
  const today = Date.parse(ymd(tz));
  const text = wantedText(task, dayLine(task.promised, ymd(tz)), Date.parse(task.promised) < today);
  const passed = hourPassed(task, new Date(), tz);
  if (passed !== null) return { group: "overdue", text, late: spanWords(passed, Date.now(), tz) };
  return { group: at < today ? "overdue" : at === today ? "today" : at <= soonEnd(tz) ? "soon" : "later", text, late: at < today ? spanWords(at, today, "UTC") : null };
}

/** "Promised for today", on an open ticket whose ETA comes after the day the User gave. Null when it is in time. */
export function afterPromise(task: Task, tz: string): string | null {
  return missedDay(task, tz) ? promisedFor(task, tz)?.text ?? null : null;
}

/** Where an open ticket stands against its ETA, or without one against the promised day, in the User's own time. Closed tickets get a plain line. */
export function ticketDue(task: Task, tz: string, userFirst: string): { group: DueGroup | null; text: string; tone: "bad" | "warn" | "plain" } {
  const due = openDue(task, tz, userFirst);
  if (task.status !== "waiting") return due;
  // Whoever it waits on, the day it is due is still said, in the words of Today.
  return { group: "waiting", text: due.group === "new" ? `Waiting on ${userFirst}` : `${due.text}, waiting on ${userFirst}`, tone: "warn" };
}

/** The same without a word on who has the next move. */
export function openDue(task: Task, tz: string, userFirst: string): { group: DueGroup | null; text: string; tone: "bad" | "warn" | "plain" } {
  if (task.status === "delivered") return { group: null, text: `${task.no_file ? "Finished" : "Delivered"} ${inSentence(dateTime(task.delivered_at, tz))}`, tone: "plain" };
  if (task.status === "cancelled") return { group: null, text: "Cancelled", tone: "plain" };
  if (task.status === "dismissed") return { group: null, text: "Dismissed", tone: "plain" };
  if (task.status === "suggested") return { group: null, text: `${userFirst} has not sent it yet`, tone: "plain" };
  const eta = etaOf(task);
  if (!eta) {
    const promised = promisedDay(task, tz);
    if (!promised) return { group: "new", text: "No ETA yet", tone: "plain" };
    if (promised.late) return { group: "overdue", text: `Overdue by ${promised.late}`, tone: "bad" };
    return promised.group === "today" ? { group: "today", text: "Due today", tone: "warn" } : { group: promised.group, text: promised.text, tone: "plain" };
  }
  const when = dateTime(eta, tz);
  if (new Date(eta).getTime() < Date.now()) {
    // Late from the earlier of the two that have passed.
    const missed = missedDay(task, tz) ? promisedFor(task, tz)?.late : null;
    return { group: "overdue", text: missed ? `Overdue by ${missed}` : remaining(eta, tz)?.text ?? "Overdue", tone: "bad" };
  }
  // The ETA is still ahead, so it is said plainly. The day it misses stands beside it in colour.
  if (missedDay(task, tz)) return { group: promisedFor(task, tz)?.group ?? "later", text: `ETA ${etaWords(eta, tz)}`, tone: "plain" };
  return when.startsWith("Today") ? { group: "today", text: `Due ${etaWords(eta, tz)}`, tone: "warn" } : { group: Date.parse(ymd(tz, new Date(eta))) <= soonEnd(tz) ? "soon" : "later", text: `Due ${etaWords(eta, tz)}`, tone: "plain" };
}

/** Open tickets in the order to work them: what is overdue, due today and due before the next working day, the ones without a day, the rest, then what waits on the User. */
export const DUE_ORDER: DueGroup[] = ["overdue", "today", "soon", "new", "later", "waiting"];

/** Each ticket is placed once, however often the sort asks. */
export function byDue(tz: string, userFirst: string) {
  const now = new Date();
  const places = new Map<Task, { group: number; stands: Standing }>();
  const place = (t: Task) => {
    const known = places.get(t) ?? { group: DUE_ORDER.indexOf(ticketDue(t, tz, userFirst).group as DueGroup), stands: standsAt(t, now, tz) };
    places.set(t, known);
    return known;
  };
  return (a: Task, b: Task) => place(a).group - place(b).group || inOrder(place(a).stands, place(b).stands);
}
