/*
 * Files that left the phone in Add conversation, kept on the device until the server has them. The page can go away while
 * one is on its way, and then nobody else knows that it was there.
 */
import type { AddKind } from "./addDraft";
import { SEND_MS, rpc } from "./api";
import { stillLeft } from "./filesLeft";

const KEY = "notique.add.files";
const KEEP_MS = 14 * 24 * 3600 * 1000;
const CHANGED = "notique:not-sent";
const LOCK = "notique.add.";

export interface NotSent {
  /** One for each sitting in the form and kind of thing sent. */
  id: string;
  user: string;
  kind: AddKind;
  /** The client it is for: "" for one that was not made yet, "none" for notes about several clients. */
  pid: string;
  client: string;
  /** path: it is uploaded, and only the answer that it stands somewhere is missing. No name: one of several, nobody can say which. */
  left: { name: string; size?: number; path?: string }[];
  /** When the server was last told of an upload. From then on only the server knows whether it has it. */
  asked?: number;
  /** The request that notes about several clients become. Once it is made, it says itself what is missing on it. */
  task?: string;
  /** Added again: the first line of all, under which the words typed there are kept. */
  words?: string;
  at: number;
}

function all(): NotSent[] {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as NotSent[];
    return kept.filter((x) => typeof x?.id === "string" && Array.isArray(x.left) && Date.now() - x.at < KEEP_MS);
  } catch {
    return [];
  }
}
function store(marks: NotSent[]) {
  try {
    if (marks.length) window.localStorage.setItem(KEY, JSON.stringify(marks));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* Storage can be full or switched off. Then only the form itself says it. */
  }
  window.dispatchEvent(new Event(CHANGED));
}

export const marksOf = (user: string): NotSent[] => all().filter((x) => x.user === user);
export const keepNotSent = (mark: Omit<NotSent, "at">) => store([...all().filter((x) => x.id !== mark.id), { ...mark, at: Date.now() }]);
export const dropNotSent = (id: string) => store(all().filter((x) => x.id !== id));

/** The line under which the words typed with its "Add again" are kept. */
export const wordsUnder = (mark: Pick<NotSent, "id" | "words">) => mark.words ?? mark.id;

/** One that was not made yet when the page went away is known by its name only. */
const sameClient = (a: Pick<NotSent, "pid" | "client">, b: Pick<NotSent, "pid" | "client">) => (a.pid && b.pid ? a.pid === b.pid : a.client.trim().toLowerCase() === b.client.trim().toLowerCase());

/**
 * What is left of an earlier try beside what goes now. `again` is the line whose "Add again" was pressed: whatever goes now
 * takes the place of one there. Elsewhere it has to be the same file for the same client, sent as whatever kind.
 */
function leftBeside(mark: NotSent, now: Omit<NotSent, "at">, again?: string): NotSent["left"] {
  if (mark.id === now.id) return mark.left;
  if (mark.id === again) {
    const names = stillLeft({ left: mark.left.map(({ name }) => ({ name })), here: [] }, now.left.map((l, i) => ({ name: l.name, path: `${i}`, uploaded_role: "agent" })));
    return names.map((name) => ({ name, size: mark.left.find((l) => name && l.name === name)?.size }));
  }
  return sameClient(mark, now) ? mark.left.filter((l) => !l.name || !now.left.some((x) => x.name === l.name && x.size === l.size)) : mark.left;
}

/** The marks that a try took the place of, without what arrived in it: stopped by hand, only the rest comes back. */
export const withoutArrived = (took: NotSent[], arrived: Omit<NotSent, "at">, again?: string): NotSent[] => took.map((mark) => ({ ...mark, left: leftBeside(mark, arrived, again) })).filter((mark) => mark.left.length);

/**
 * The files of an earlier try that go again now are told under the new one.
 * Answers the marks as they stood, for when the new try is stopped by hand.
 */
export function takeOver(now: Omit<NotSent, "at">, again?: string): NotSent[] {
  const changed: NotSent[] = [];
  for (const mark of marksOf(now.user)) {
    const left = leftBeside(mark, now, again);
    if (left.length === mark.left.length) continue;
    changed.push(mark);
    if (left.length) keepNotSent({ ...mark, left });
    else dropNotSent(mark.id);
  }
  return changed;
}

/** On their way from this page at this moment. */
const going = new Set<string>();
/** Nothing is missing while it is on its way, also not on a second page of the same phone. Call the answer when it ended. */
export function onItsWay(id: string): () => void {
  going.add(id);
  let end = () => {};
  const ended = new Promise<void>((resolve) => (end = resolve));
  // The browser lets go of it when the page goes away.
  const held = Promise.resolve(navigator.locks?.request(LOCK + id, () => ended)).catch(() => {});
  return () => {
    going.delete(id);
    end();
    // Until the browser let go of it, this page would still find it on its way.
    void held.then(() => window.dispatchEvent(new Event(CHANGED)));
  };
}

const LIVE = {
  rpc: (args: { paths: string[]; task?: string }) => rpc<{ paths: string[]; task: boolean }>("uploadsHere", args, { limitMs: SEND_MS }),
  elsewhere: async () => ((await navigator.locks?.query().catch(() => null))?.held ?? []).flatMap((l) => (l.name?.startsWith(LOCK) ? [l.name.slice(LOCK.length)] : [])),
};

/** What did not arrive for certain. Where the server has it, the mark goes. Where nobody can say, nothing is told. */
export async function notArrived(user: string, use = LIVE): Promise<NotSent[]> {
  const marks = marksOf(user);
  if (!marks.length) return [];
  const others = await use.elsewhere();
  const told: NotSent[] = [];
  for (const mark of marks) {
    if (going.has(mark.id) || others.includes(mark.id)) continue;
    let left = mark.left;
    // One that was never uploaded cannot be there.
    const maybe = () => !!mark.asked && left.some((l) => l.path);
    if (maybe()) {
      const paths = left.flatMap((l) => (l.path ? [l.path] : []));
      const here = await use.rpc({ paths, task: mark.task }).catch(() => null);
      if (!here) continue;
      // One conversation holds all of its files. Files of a client arrive one by one.
      left = here.task || (mark.kind !== "files" && here.paths.length) ? [] : left.filter((l) => !l.path || !here.paths.includes(l.path));
    }
    // It was sent again or removed while the server was asked.
    const now = marksOf(user).find((x) => x.id === mark.id);
    if (now?.at !== mark.at || going.has(mark.id)) continue;
    if (!left.length) dropNotSent(mark.id);
    else if (left.length < mark.left.length) keepNotSent({ ...mark, left });
    // The last call may still be at work on the server.
    if (left.length && (!maybe() || Date.now() - mark.asked! > SEND_MS)) told.push({ ...mark, left });
  }
  return told;
}

/** Calls `look` whenever a mark changed, on this page or another one. */
export function onNotSent(look: () => void): () => void {
  window.addEventListener(CHANGED, look);
  window.addEventListener("storage", look);
  return () => {
    window.removeEventListener(CHANGED, look);
    window.removeEventListener("storage", look);
  };
}
