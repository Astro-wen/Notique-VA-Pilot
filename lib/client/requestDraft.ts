/* Words typed into New request are kept on the device until they are sent, so a reload, an ended session or a
   slip of the finger does not lose them. Chosen files cannot be kept that way. */

import { sameTry, type Try } from "./tries";

const KEY = "notique.request.draft";
const KEEP_MS = 3 * 24 * 3600 * 1000;

export interface RequestDraft {
  /** Who types it, on which client's page, if any, and whether the form opened with words of its own. */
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

type Drafts = Record<string, RequestDraft>;
function store(drafts: Drafts) {
  try {
    if (Object.keys(drafts).length) window.localStorage.setItem(KEY, JSON.stringify(drafts));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* Storage can be full or switched off. The form works without it. */
  }
}
/** Every draft by the place it was typed in, so that none takes the place of another. */
function allDrafts(): Drafts {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Drafts | RequestDraft | null;
    // Before there was one for each place, the one draft stood here alone.
    const drafts = kept && typeof kept.scope === "string" ? { [kept.scope]: kept as RequestDraft } : ((kept ?? {}) as Drafts);
    const good = Object.entries(drafts).filter(([, d]) => typeof d?.title === "string" && typeof d.description === "string" && Date.now() - d.at <= KEEP_MS);
    if (good.length < Object.keys(drafts).length) store(Object.fromEntries(good));
    return Object.fromEntries(good);
  } catch {
    return {};
  }
}

export const readRequestDraft = (scope: string): RequestDraft | null => allDrafts()[scope] ?? null;

/** Null when it was sent, cancelled or emptied. What was typed elsewhere stays. */
export function writeRequestDraft(scope: string, draft: Omit<RequestDraft, "at" | "scope"> | null) {
  const drafts = allDrafts();
  delete drafts[scope];
  if (draft) drafts[scope] = { ...draft, scope, at: Date.now() };
  store(drafts);
}

/** What tells one request from another: its words, client and day. The files are not part of it, or the same words without the photo that could not be kept would be a second request. */
export const tryOf = ({ pid, title, description, needed, hour }: Pick<RequestDraft, "pid" | "title" | "description" | "needed" | "hour">) => ({ pid, title, description, needed, hour });

/** That try has arrived: its words go, unless others were typed in their place since. */
export function dropSent(scope: string, sent: Try) {
  const kept = readRequestDraft(scope);
  if (kept && sameTry(kept.tried, tryOf(kept)).id === sent.id) writeRequestDraft(scope, null);
}

/** The most the name of a request holds, as the server cuts it. */
export const TITLE_MAX = 140;
/** The most its details hold. */
export const DETAILS_MAX = 2000;

/** Behind these a point ends no sentence. */
const SHORT_FORM = /(?:^|[\s("'“])(?:\p{L}|mrs?|ms|dr|prof|st|ave?|blvd|rd|apt|no|jr|sr|vs|etc|approx|inc|jan|feb|apr|aug|sept?|oct|nov|dec|ln|ct|ste|dept|sq|ft|e\.g|i\.e|[ap]\.m)\.$/iu;

/**
 * What "What do you need?" holds, as the request keeps it: the beginning as its name, up to the last end of a sentence that
 * fits, or else the last whole word, and the rest. Read one after the other they are the same words.
 */
export function splitRequest(words: string): { title: string; rest: string } {
  const text = words.trim();
  if (text.length <= TITLE_MAX) return { title: text, rest: "" };
  let sentence = 0;
  let word = 0;
  for (const gap of text.matchAll(/\s+/g)) {
    if (gap.index > TITLE_MAX) break;
    // A phone number stays in one piece.
    if (/[\d)]$/.test(text.slice(0, gap.index)) && /^\d/.test(text.slice(gap.index).trimStart()) && word) continue;
    word = gap.index;
    const before = text.slice(0, word);
    if (/[.!?]["'”’)\]]*$/.test(before) && !SHORT_FORM.test(before)) sentence = word;
  }
  // One word as long as that is cut, never through a sign that is stored in two halves.
  const at = sentence || word || (/[\uD800-\uDBFF]/.test(text[TITLE_MAX - 1]) ? TITLE_MAX - 1 : TITLE_MAX);
  return { title: text.slice(0, at), rest: text.slice(at).trim() };
}

/** The details with that rest above them. */
export const withRest = (rest: string, details: string): string => [rest, details.trim()].filter(Boolean).join("\n\n");

/**
 * The details of a request without the rest of a name that an earlier try has put above them already. Its answer was lost,
 * and the request has come again with both. `puts` are the names that were sent, each with its rest.
 */
export function withoutRest(details: string, title: string, puts: { title: string; rest: string }[]): string {
  const there = puts.find((p) => p.rest && p.title === title && (details === p.rest || details.startsWith(`${p.rest}\n\n`)));
  return there ? details.slice(there.rest.length).trim() : details;
}
