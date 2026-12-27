/* Words typed into Add conversation are kept on the device until they are sent, so a reload or a phone that
   drops the page does not lose them. A chosen file cannot be kept that way. */

import { SEVERAL } from "@/lib/several";
import type { Try } from "./tries";

export type AddKind = "audio" | "transcript" | "texts" | "note" | "files";

export const DRAFT_KEY = "notique.add.draft";
/** The answer to an open question has its own place, so neither form touches the words of the other. */
export const ANSWER_KEY = "notique.answer.draft";
const DRAFT_MS = 3 * 24 * 3600 * 1000;

export interface Draft {
  /** Who types it, for which User, on which client's page, if any, and in which form. */
  scope: string;
  kind: AddKind;
  projectId: string;
  newClient: string;
  title: string;
  text: string;
  /** When it happened, as chosen in the form. Drafts from before this was kept have neither. */
  day?: "today" | "yesterday" | "other";
  when?: string;
  /** The last try to send it, so that the next one after a reload is still the same conversation. */
  tried?: Try | null;
  at: number;
}

type Drafts = Record<string, Draft>;
function store(key: string, drafts: Drafts) {
  try {
    if (Object.keys(drafts).length) window.localStorage.setItem(key, JSON.stringify(drafts));
    else window.localStorage.removeItem(key);
  } catch {
    /* Storage can be full or switched off. The dialog works without it. */
  }
}
/** At that time the only client of a User stood there from the start on home, and nobody can say whether it was meant. */
const chosen = (old: Draft): Draft => (old.scope.endsWith("::user") && old.projectId !== "new" && old.projectId !== SEVERAL ? { ...old, projectId: "" } : old);

/** Every draft by the place it was typed in, so that none takes the place of another. */
function allDrafts(key: string): Drafts {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) ?? "null") as Drafts | Draft | null;
    // Before there was one for each place, the one draft stood here alone.
    const drafts = kept && typeof kept.scope === "string" ? { [kept.scope]: chosen(kept as Draft) } : ((kept ?? {}) as Drafts);
    const good = Object.entries(drafts).filter(([, d]) => typeof d?.text === "string" && !!d.text.trim() && Date.now() - d.at <= DRAFT_MS);
    if (good.length < Object.keys(drafts).length) store(key, Object.fromEntries(good));
    return Object.fromEntries(good);
  } catch {
    return {};
  }
}

export const readDraft = (key: string, scope: string): Draft | null => allDrafts(key)[scope] ?? null;

/**
 * Words typed under "Add again" whose line is gone, removed or told under a new try, wait at the place itself, once nothing
 * typed there is in the way. `lines` are those that still stand: their words come back with them.
 */
export function adoptDraft(key: string, scope: string, lines: string[]): Draft | null {
  const drafts = allDrafts(key);
  if (drafts[scope]) return drafts[scope];
  const under = `${scope}:again:`;
  const lost = Object.keys(drafts)
    .filter((k) => k.startsWith(under) && !lines.includes(k.slice(under.length)))
    .sort((a, b) => drafts[b].at - drafts[a].at)[0];
  if (!lost) return null;
  const draft = { ...drafts[lost], scope };
  delete drafts[lost];
  store(key, { ...drafts, [scope]: draft });
  return draft;
}

/** Null when it was sent, cancelled or emptied. What was typed elsewhere stays. */
export function writeDraft(key: string, scope: string, draft: Omit<Draft, "at" | "scope"> | null) {
  const drafts = allDrafts(key);
  delete drafts[scope];
  if (draft) drafts[scope] = { ...draft, scope, at: Date.now() };
  store(key, drafts);
}
