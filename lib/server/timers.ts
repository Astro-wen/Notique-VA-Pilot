/**
 * The time worked, and who works. A ticket keeps only the sum of its minutes and when its timer started. The audit log
 * keeps who started it and when minutes were logged, from this wave on.
 */
import { everyOf, logRows, type LogRow } from "./needed";
import { db } from "./supabase";

type Fail = (error: unknown) => Error;

/** Somebody started the timer of a ticket. */
export const STARTED = "task.timer_start";
/** Minutes were logged on a ticket. ms: how many, less than zero when they were corrected down. */
export const LOGGED = "task.time";

export interface Running {
  id: string;
  logged_ms: number;
  timer_started_at: string;
}

/**
 * The running timers on this User's tickets that this VA started. One nobody is on record for is the VA's when nobody else
 * serves the User.
 */
export async function runningOf(vaId: string, userId: string, fail: Fail): Promise<Running[]> {
  const running = await everyOf<Running>([userId], (part) => db().from("tasks").select("id,logged_ms,timer_started_at").in("agent_id", part).not("timer_started_at", "is", null).order("id"), fail);
  if (running.length === 0) return [];
  const [starts, serving] = await Promise.all([logRows([STARTED], running.map((t) => t.id), fail), db().from("assignments").select("va_id").eq("agent_id", userId).neq("va_id", vaId)]);
  if (serving.error) throw fail(serving.error);
  const alone = (serving.data ?? []).length === 0;
  return running.filter((t) => {
    // The row is written right after the timer starts. An older one is about an earlier start.
    const start = starts.findLast((r) => r.object_id === t.id && r.detail?.at && Date.parse(r.detail.at) === Date.parse(t.timer_started_at));
    return start ? start.actor_id === vaId : alone;
  });
}

interface Work {
  id: string;
  ms: number;
  /** When it began, and when it was finished if it is. */
  began: string;
  done: string | null;
}

/** How much of the time on this work was logged since then, in milliseconds. rows: what the log says about it: LOGGED and `came`, the action that finished it. */
export function workedSince(work: Work[], rows: LogRow[], since: string, came: string): number {
  const from = Date.parse(since);
  const within = (at: string | null) => !!at && Date.parse(at) >= from;
  const by = new Map<string, LogRow[]>();
  for (const r of rows) by.set(r.object_id, [...(by.get(r.object_id) ?? []), r]);
  const sum = (list: LogRow[]) => list.reduce((n, r) => n + (Number(r.detail?.ms) || 0), 0);
  return Math.max(0, work.reduce((total, w) => {
    const mine = by.get(w.id) ?? [];
    const logged = mine.filter((r) => r.action === LOGGED);
    // Nobody wrote down when the rest was logged. It counts where the work was finished, as it always did, also when it is open again, and where all of it began since then.
    const counts = w.done ? within(w.done) : within(w.began) || mine.some((r) => r.action === came && within(r.at));
    return total + sum(logged.filter((r) => within(r.at))) + (counts ? Math.max(0, w.ms - sum(logged)) : 0);
  }, 0));
}
