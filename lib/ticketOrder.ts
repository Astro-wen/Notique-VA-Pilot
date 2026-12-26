import { fromLocalInput, hourOf, missesDay, promisedAt, toLocalInput } from "./client/format";
import type { Task } from "./types";

type Placed = Pick<Task, "number" | "eta" | "eta_older" | "promised" | "day_met" | "day_kind" | "day_time" | "mark" | "assigned_at" | "created_at">;

/** Where an open ticket stands among those of its group: lower rank first, then earlier, then the lower number. */
export interface Standing {
  rank: number;
  at: number;
  number: number;
}

/**
 * The one place of an open ticket, for Today and Tickets alike. It stands at its ETA. Without one, or when the ETA misses
 * the promised day, it stands at the hour of that day, or without one at its end. "Before Monday" ends where Monday starts, and a day
 * that has passed is late as a whole, so both stand at the start. Once it is late, "before Monday" stands at the start of Sunday. With neither it stands at the time it was
 * opened, and what no VA has opened yet comes first.
 */
export function standsAt(t: Placed, now: Date, tz: string): Standing {
  const eta = t.eta && !t.eta_older ? t.eta : null;
  if (t.promised && !t.day_met && (!eta || missesDay(t, eta, tz))) {
    const today = toLocalInput(now.toISOString(), tz).slice(0, 10);
    const whole = t.day_kind === "before" || t.promised < today;
    // "Before Monday" is late from Monday on, and then the days are counted from Sunday.
    const day = t.day_kind === "before" && t.promised <= today ? new Date(Date.parse(t.promised) - 86400000).toISOString().slice(0, 10) : t.promised;
    // It is always the earlier of the two.
    const at = fromLocalInput(`${day}T${whole ? "00:00" : (hourOf(t.day_time) ?? "23:59")}`, tz)?.getTime() ?? 0;
    return { rank: 0, at, number: t.number };
  }
  return { rank: !eta && t.mark === "New" ? -1 : 0, at: Date.parse(eta ?? t.assigned_at ?? t.created_at), number: t.number };
}

/** The moment the work was needed or promised by, once it has passed: from then on it is late as with an ETA. Null without an hour, where the whole day is in time. */
export function hourPassed(t: Pick<Task, "promised" | "day_kind" | "day_time">, now: Date, tz: string): number | null {
  const at = promisedAt(t);
  const by = at ? fromLocalInput(at, tz)?.getTime() : undefined;
  return by !== undefined && by <= now.getTime() ? by : null;
}

export const inOrder = (a: Standing, b: Standing): number => a.rank - b.rank || a.at - b.at || a.number - b.number;
