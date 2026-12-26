import { fromLocalInput, missesDay, toLocalInput } from "./client/format";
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
 * the promised day, it stands at that day, which runs to its end. "Before Monday" ends where Monday starts, and a day
 * that has passed is late as a whole, so both stand at the start. With neither it stands at the time it was
 * opened, and what no VA has opened yet comes first.
 */
export function standsAt(t: Placed, now: Date, tz: string): Standing {
  const eta = t.eta && !t.eta_older ? t.eta : null;
  if (t.promised && !t.day_met && (!eta || missesDay(t, eta, tz))) {
    const whole = t.day_kind === "before" || t.promised < toLocalInput(now.toISOString(), tz).slice(0, 10);
    const at = fromLocalInput(`${t.promised}T${whole ? "00:00" : "23:59"}`, tz)?.getTime() ?? 0;
    // An ETA that misses only the hour is still the earlier of the two.
    return { rank: 0, at: eta ? Math.min(at, Date.parse(eta)) : at, number: t.number };
  }
  return { rank: !eta && t.mark === "New" ? -1 : 0, at: Date.parse(eta ?? t.assigned_at ?? t.created_at), number: t.number };
}

export const inOrder = (a: Standing, b: Standing): number => a.rank - b.rank || a.at - b.at || a.number - b.number;
