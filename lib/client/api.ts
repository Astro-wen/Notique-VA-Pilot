"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { userGone } from "@/lib/words";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/config";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    client.auth.onAuthStateChange((_event, session) => {
      token = session?.access_token ?? null;
    });
  }
  return client;
}

/** The access token as last seen, for a call that cannot wait for the session to be read. */
let token: string | null = null;

export class ApiError extends Error {
  status: number;
  /** The client that has this name already. */
  client?: { id: string; client_name: string };
  /** "closed": an admin closed this account. */
  code?: string;
  constructor(message: string, status: number, { client, code }: { client?: { id: string; client_name: string }; code?: string } = {}) {
    super(message);
    this.status = status;
    this.client = client;
    this.code = code;
  }
}

/** Sent on the window when a request comes back 401. */
export const SESSION_REFUSED = "notique:session-refused";

/** Sent on the window when something of a User was asked for that this VA no longer serves. */
export const USER_REFUSED = "notique:user-refused";

/** What a person reads when a request never reached the server. */
export const OFFLINE = "You are offline. Check your connection.";

/** What a person reads when the answer took longer than a form waits. It may be the connection or the server. */
export const TOO_SLOW = "This is taking too long. Try again.";

/** How long a form waits for the server before it gives its words back. */
export const SEND_MS = 30_000;

/** The slowest line a form still waits for, in bytes a millisecond. A long transcript gets the time it needs there. */
const SLOWEST = 2;

/** Browsers refuse a bigger keepalive request. */
const KEEPALIVE_BYTES = 60_000;

/** A renewal that failed counts this long. The library itself keeps it for 60 seconds. */
const FAILED_MS = 5_000;

/**
 * The session as it is stored, renewed when it ran out. The library answers for a minute from memory after a renewal that
 * failed, so without this "Try again" would do nothing for a minute after the signal is back.
 */
export function readSession() {
  const memory = supabase().auth as unknown as { lastRefreshFailure?: { expiresAt: number } | null };
  if (memory.lastRefreshFailure && memory.lastRefreshFailure.expiresAt - Date.now() <= 60_000 - FAILED_MS) memory.lastRefreshFailure = null;
  return supabase().auth.getSession();
}

/**
 * Calls the server. `keepalive` is for a call made while the page closes: it leaves at once, with the token
 * already in memory, and the browser finishes it after the page is gone.
 * `limitMs` is for what a person waits for: after that long, and what the length of the words adds, it counts as not arrived. Only for a call that may be sent twice.
 */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}, options: { keepalive?: boolean; limitMs?: number } = {}): Promise<T> {
  const body = JSON.stringify({ fn, args });
  // Nothing may be awaited before the request leaves, or a closing page never sends it.
  let access = options.keepalive ? token : null;
  if (!access) {
    const { data, error } = await readSession();
    // Signed in, but the session could not be renewed without a connection. Without it the server would ask to sign in again.
    if (!data.session && error?.name === "AuthRetryableFetchError") throw new ApiError(OFFLINE, 0);
    access = data.session?.access_token ?? null;
  }
  const signal = options.limitMs ? AbortSignal.timeout(options.limitMs + Math.round(new Blob([body]).size / SLOWEST)) : undefined;
  // Status 0 in both: whether it arrived is not known, so the same thing may be sent again.
  const lost = () => new ApiError(signal?.aborted ? TOO_SLOW : OFFLINE, 0);
  let res: Response;
  try {
    res = await fetch("/api/rpc", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(access ? { authorization: `Bearer ${access}` } : {}),
      },
      body,
      keepalive: !!options.keepalive && new Blob([body]).size < KEEPALIVE_BYTES,
      signal,
    });
  } catch {
    throw lost();
  }
  const answer = (await res.json().catch(() => null)) as { data?: T; error?: string; client?: { id: string; client_name: string }; code?: string } | null;
  // Cut off in the middle, or by the limit while it was read.
  if (res.ok && !answer) throw lost();
  if (!res.ok || !answer) {
    // The server no longer accepts this session. The session keeper hears it and decides what the person sees.
    if (res.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_REFUSED));
    if (res.status === 403 && userGone(answer?.error) && typeof window !== "undefined") window.dispatchEvent(new Event(USER_REFUSED));
    throw new ApiError(answer?.error ?? "That did not work. Try again in a moment.", res.status, { client: answer?.client, code: answer?.code });
  }
  return answer.data as T;
}

/** Storage rejects bigger files. The Supabase Free plan is fixed at 50 MB; raise NEXT_PUBLIC_MAX_UPLOAD_MB after upgrading. */
export const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB) || 50;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/** Why a file cannot be uploaded, in words a user can act on, or null when it is fine. */
export function uploadProblem(file: File): string | null {
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size <= MAX_UPLOAD_BYTES) return null;
  // Rounded up, so a file just over the limit never reads as exactly the limit.
  const said = `"${file.name}" is ${Math.ceil(file.size / 1024 / 1024)} MB. The most is ${MAX_UPLOAD_MB} MB.`;
  // Already small for its length, so another format would not help.
  if (/\.(m4a|mp3|aac)$/i.test(file.name)) return `${said} Split it into two parts.`;
  const audio = /^audio\/|^video\//.test(file.type) || /\.(wav|mp4|caf|aiff?)$/i.test(file.name);
  return audio ? `${said} Save it as an M4A.` : said;
}

/** Storage would not take a file for its size, though it passed the check here. */
export const tooBig = (file: File) => `"${file.name}" is too big. The most is ${MAX_UPLOAD_MB} MB.`;

/** What a person reads when storage turned an upload down. Its own text goes to the console. */
export function uploadRefused(file: File, error: { message: string }): ApiError {
  console.error(error);
  return /exceed|too large|maximum allowed size|413/i.test(error.message) ? new ApiError(tooBig(file), 413) : new ApiError("The upload did not finish. Check your connection and try again.", 500);
}

/** Uploads straight to storage with a signed URL, so large recordings never pass through the app server. */
export async function uploadFile(projectId: string, file: File): Promise<{ path: string; name: string; size: number; mime: string }> {
  const problem = uploadProblem(file);
  if (problem) throw new ApiError(problem, file.size === 0 ? 400 : 413);
  const { path, token } = await rpc<{ path: string; token: string }>("createUpload", { project_id: projectId, name: file.name });
  const res = await supabase().storage.from("files").uploadToSignedUrl(path, token, file, { contentType: file.type || undefined });
  if (res.error) throw uploadRefused(file, res.error);
  return { path, name: file.name, size: file.size, mime: file.type };
}

export async function openFile(fileId: string, download = false) {
  // Open the tab during the click so popup blockers allow it, then point it at the signed URL.
  const tab = window.open("", "_blank");
  try {
    const { url } = await rpc<{ url: string }>("fileUrl", { file_id: fileId, download });
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.location.href = url;
    }
  } catch (err) {
    tab?.close();
    throw err;
  }
}
