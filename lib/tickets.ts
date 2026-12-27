import type { Task } from "./types";

/** A ticket somebody still works on or waits for. */
export const OPEN_WORK = ["received", "in_progress", "waiting"];

/** A ticket that needs nothing more from anybody. */
export const FINISHED = ["delivered", "cancelled"];

/** The same with a suggestion that was dismissed: nothing can be done on these any more. */
export const CLOSED = [...FINISHED, "dismissed"];

/** A conversation that is being checked, from the moment it was added. */
export const BEING_CHECKED = ["processing", "extracting", "ready", "in_review"];

/** A conversation that is still in hand: also one that could not be read, or that went to Notique. */
export const OPEN_CONVERSATION = [...BEING_CHECKED, "failed", "escalated"];

/** How many finished tickets a list holds, the ones finished last. The others are always all there. */
export const FINISHED_SHOWN = 200;

/** The most one run of the timer adds to a ticket. A longer one was forgotten. */
export const RUN_KEPT_MS = 12 * 3600 * 1000;

type Listed = Pick<Task, "id" | "status" | "created_at" | "delivered_at">;

/** The one finished last first. Nothing says when a ticket was cancelled, so there the day it was opened stands in. */
const finishedAt = (t: Listed) => Date.parse(t.delivered_at ?? t.created_at);
export const byFinished = (a: Listed, b: Listed) => finishedAt(b) - finishedAt(a);

/** One list, newest first, from reads that ran side by side. A ticket that was finished in between is in both and counts as finished. */
export function joinTickets<T extends Listed>(going: T[], finished: T[]): T[] {
  const done = new Set(finished.map((t) => t.id));
  return [...going.filter((t) => !done.has(t.id)), ...finished].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** A list as vaTasks sends it, without the finished ticket that is one too many. `older` says that there was one. */
export function cutFinished<T extends Listed>(tasks: T[]): { tasks: T[]; older: boolean } {
  const finished = tasks.filter((t) => FINISHED.includes(t.status)).sort(byFinished);
  const over = new Set(finished.slice(FINISHED_SHOWN).map((t) => t.id));
  return { tasks: tasks.filter((t) => !over.has(t.id)), older: over.size > 0 };
}
