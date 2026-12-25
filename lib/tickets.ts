import type { Task } from "./types";

/** A ticket that needs nothing more from anybody. */
export const FINISHED = ["delivered", "cancelled"];

/** How many finished tickets a list holds, the newest ones. The others are always all there. */
export const FINISHED_SHOWN = 200;

/** A list as vaTasks sends it, newest first, without the finished ticket that is one too many. `older` says that there was one. */
export function cutFinished<T extends Pick<Task, "status">>(tasks: T[]): { tasks: T[]; older: boolean } {
  let finished = 0;
  const shown = tasks.filter((t) => !FINISHED.includes(t.status) || (finished += 1) <= FINISHED_SHOWN);
  return { tasks: shown, older: finished > FINISHED_SHOWN };
}
