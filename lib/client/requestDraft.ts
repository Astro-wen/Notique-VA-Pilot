/* Words typed into New request are kept on the device until they are sent, so a reload, an ended session or a
   slip of the finger does not lose them. Chosen files cannot be kept that way. */

import type { Try } from "./tries";

const KEY = "notique.request.draft";
const KEEP_MS = 3 * 24 * 3600 * 1000;

export interface RequestDraft {
  /** Who types it, and on which client's page, if any. */
  scope: string;
  pid: string;
  title: string;
  description: string;
  needed: string;
  hour: string;
  /** The last try to send it. After a lost answer and a reload the same words are still the same request. */
  tried?: Try | null;
  at: number;
}

export function readRequestDraft(scope: string): RequestDraft | null {
  try {
    const draft = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as RequestDraft | null;
    if (!draft) return null;
    if (Date.now() - draft.at > KEEP_MS) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return draft.scope === scope && typeof draft.title === "string" && typeof draft.description === "string" ? draft : null;
  } catch {
    return null;
  }
}

export function writeRequestDraft(draft: Omit<RequestDraft, "at"> | null) {
  try {
    if (draft) window.localStorage.setItem(KEY, JSON.stringify({ ...draft, at: Date.now() }));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* Storage can be full or switched off. The form works without it. */
  }
}
