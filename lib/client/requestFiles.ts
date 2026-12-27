import type { Task } from "@/lib/types";
import { SEND_MS, rpc, uploadProblem } from "./api";
import { didNotGo, type FilesLeft } from "./filesLeft";
import { sendFileOnce, type Uploaded } from "./upload";
import { tooBigFor } from "./who";

/** How many files go with one request. */
export const MOST_FILES = 10;

/** What is known of the files of one request: how each was uploaded, and that it is on the request. Kept between two tries. */
export type FilesSent = Map<File, { up: Uploaded; done?: boolean }>;

/** Tells one file from another, for a request that is sent twice: the same words with other files are another request. */
export const fileMark = (f: File): string => `${f.name} ${f.size} ${f.lastModified}`;

/** Why the User cannot send this file, or null. She reads who can help, never formats. */
export function fileTrouble(file: File, assistant: string | null): string | null {
  if (!uploadProblem(file)) return null;
  return file.size === 0 ? `"${file.name}" is empty. Choose another one.` : tooBigFor(assistant, file.name);
}

/** The files she had with those she chose now, and what is wrong with the choice. Only what can go is taken. */
export function withChosen(had: File[], chosen: File[], assistant: string | null): { files: File[]; problem: string | null } {
  const fine = chosen.filter((f) => !fileTrouble(f, assistant));
  const files = [...had, ...fine].slice(0, MOST_FILES);
  const bad = chosen.find((f) => fileTrouble(f, assistant));
  return { files, problem: bad ? fileTrouble(bad, assistant) : had.length + fine.length > MOST_FILES ? `Up to ${MOST_FILES} files. Add the rest on the request.` : null };
}

/** What is kept on the device about them while they are on their way. */
export function filesLeft(files: File[], sent: FilesSent): FilesLeft {
  return {
    left: files.filter((f) => !sent.get(f)?.done).map((f) => ({ name: f.name, ...(sent.get(f) ? { path: sent.get(f)!.up.path } : {}) })),
    here: [...sent.values()].flatMap((s) => (s.done ? [s.up.path] : [])),
  };
}

const LIVE = { uploadFile: sendFileOnce as (projectId: string, file: File, signal?: AbortSignal) => Promise<Uploaded>, rpc: ((fn, args) => rpc(fn, args, { limitMs: SEND_MS })) as (fn: string, args: Record<string, unknown>) => Promise<unknown> };

/**
 * Puts the files on a request that was made. One that is there already is not sent again. Answers those that did not go through.
 * `at` hears of every step of a file. Once `signal` says stop, no other file is begun.
 */
export async function addToRequest(task: Pick<Task, "id" | "project_id">, files: File[], sent: FilesSent, at?: (file: File) => void, use = LIVE, signal?: AbortSignal): Promise<{ file: File; error: Error & { status?: number } }[]> {
  const missing: { file: File; error: Error }[] = [];
  for (const file of files) {
    if (sent.get(file)?.done) continue;
    if (signal?.aborted) break;
    at?.(file);
    try {
      const up = sent.get(file)?.up ?? (await use.uploadFile(task.project_id, file, signal));
      sent.set(file, { up });
      at?.(file);
      await use.rpc("addFile", { project_id: task.project_id, task_id: task.id, kind: "attachment", name: up.name, path: up.path, size: up.size, mime: up.mime });
      sent.set(file, { up, done: true });
      at?.(file);
    } catch (err) {
      missing.push({ file, error: err as Error });
    }
  }
  return missing;
}

/** What the form says when the request went and a file of it did not. */
export function notThrough(missing: { file: File; error: { status?: number } }[], assistant: string | null): string {
  const said = "Your request was sent.";
  const big = missing.find((m) => m.error.status === 413);
  if (big) return `${said} ${tooBigFor(assistant, big.file.name)}`;
  return `${said} ${didNotGo(missing.map((m) => m.file.name))}`;
}
