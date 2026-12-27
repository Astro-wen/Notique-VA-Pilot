import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/config";
import { ApiError, rpc, supabase, tooBig, uploadProblem, uploadRefused } from "./api";

export interface Uploaded {
  path: string;
  name: string;
  size: number;
  mime: string;
}

/** The connection gave out before storage answered. Worth another try. */
export class Dropped extends Error {}
export const stopped = () => new DOMException("Stopped", "AbortError");

/**
 * Uploads one file straight to storage: the same request the storage client makes for a signed upload,
 * sent in a way that reports how much has gone and can be stopped.
 */
export async function sendFile(projectId: string, file: File, onSent: (bytes: number) => void, signal: AbortSignal): Promise<Uploaded> {
  const problem = uploadProblem(file);
  if (problem) throw new ApiError(problem, file.size === 0 ? 400 : 413);
  const done: Uploaded = { path: "", name: file.name, size: file.size, mime: file.type };
  let token = "";
  try {
    const made = await rpc<{ path: string; token: string }>("createUpload", { project_id: projectId, name: file.name });
    done.path = made.path;
    token = made.token;
  } catch (err) {
    throw (err as ApiError).status === 0 ? new Dropped() : err;
  }
  if (signal.aborted) throw stopped();
  const session = (await supabase().auth.getSession()).data.session;
  const url = new URL(`${SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/upload/sign/files/${done.path}`);
  url.searchParams.set("token", token);
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url.toString());
    xhr.setRequestHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
    xhr.setRequestHeader("authorization", `Bearer ${session?.access_token ?? SUPABASE_PUBLISHABLE_KEY}`);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onSent(Math.round((e.loaded / e.total) * file.size));
    };
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new Dropped());
    xhr.ontimeout = () => reject(new Dropped());
    xhr.onabort = () => reject(stopped());
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
  if (answer.status >= 200 && answer.status < 300) return done;
  if (answer.status === 413 || /exceed|too large|maximum allowed size/i.test(answer.text)) throw new ApiError(tooBig(file), 413);
  if (answer.status >= 500 || answer.status === 429) throw new Dropped();
  // Refused for another reason: let the storage client send it its own way before giving up.
  const res = await supabase().storage.from("files").uploadToSignedUrl(done.path, token, file, { contentType: file.type || undefined });
  if (res.error) throw uploadRefused(file, res.error);
  return done;
}

/** An upload of which nothing moves for this long is given up. */
const STALL_MS = 45_000;

/** The same, once: given up when nothing moves any more, and at once when `signal` says so, whatever it was waiting for. */
export async function sendFileOnce(projectId: string, file: File, signal?: AbortSignal, use = { sendFile, stallMs: STALL_MS }): Promise<Uploaded> {
  if (signal?.aborted) throw stopped();
  const stop = new AbortController();
  const end = () => stop.abort();
  let timer = setTimeout(end, use.stallMs);
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(end, use.stallMs);
  };
  signal?.addEventListener("abort", end, { once: true });
  const given = new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(signal?.aborted ? stopped() : new Dropped()), { once: true }));
  try {
    return await Promise.race([use.sendFile(projectId, file, moved, stop.signal), given]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", end);
  }
}
