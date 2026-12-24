"use client";
import { useCallback, useState, useSyncExternalStore } from "react";
import { motionMs, useToast } from "../ui";

/* ---------- Lists that change while they are on screen ---------- */

export interface LiveRow<T> {
  row: T;
  leaving: boolean;
  entering: boolean;
}

/**
 * The rows to draw for a list that changes under the person's eyes, each one for a `Fold`. A row that is
 * gone stays until it has folded away (`gone` is its onGone), and a row that is new folds in.
 * Nothing moves on the first load.
 */
export function useLiveRows<T>(rows: T[], keyOf: (row: T) => string): { list: LiveRow<T>[]; gone: (key: string) => void } {
  const keys = rows.map(keyOf).join("\n");
  const [snap, setSnap] = useState<{ keys: string; rows: T[]; leaving: { row: T; at: number }[]; entered: string[] }>({ keys, rows, leaving: [], entered: [] });
  let now = snap;
  if (snap.keys !== keys) {
    const here = new Set(rows.map(keyOf));
    const before = new Set(snap.rows.map(keyOf));
    now = {
      keys,
      rows,
      leaving: [...snap.leaving.filter((l) => !here.has(keyOf(l.row))), ...snap.rows.map((row, at) => ({ row, at })).filter((l) => !here.has(keyOf(l.row)))],
      entered: [...snap.entered.filter((key) => here.has(key)), ...rows.map(keyOf).filter((key) => !before.has(key))],
    };
    setSnap(now);
  }
  const list: LiveRow<T>[] = rows.map((row) => ({ row, leaving: false, entering: now.entered.includes(keyOf(row)) }));
  // A leaving row keeps the place it had.
  for (const l of [...now.leaving].sort((a, b) => a.at - b.at)) list.splice(Math.min(l.at, list.length), 0, { row: l.row, leaving: true, entering: false });
  const gone = useCallback(
    (key: string) => setSnap((s) => ({ ...s, leaving: s.leaving.filter((l) => keyOf(l.row) !== key) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return { list, gone };
}

/* ---------- Undo for what the server cannot take back ---------- */

/** How long Undo stays on offer. A toast with an action lasts this long. */
const UNDO_MS = 8000;

/** How a held call goes out. `keepalive` lets it finish after the page has closed: pass it on to rpc. */
export interface SendOptions {
  keepalive?: boolean;
}

/* The call is held back instead: the row hides at once, a toast offers Undo, and the call goes out when the
   offer ends. What is held is kept outside the screen, so leaving a page and coming back shows the same list. */
const held = new Map<string, { timer: number; commit: (how?: SendOptions) => Promise<void> }>();
/** Calls that went out and have not come back. Each one rejects when its call failed. */
const running = new Map<string, Promise<void>>();
let heldKeys: string[] = [];
const NONE_HELD: string[] = [];
const heldListeners = new Set<() => void>();

function setHeldKeys(next: string[]) {
  heldKeys = next;
  heldListeners.forEach((l) => l());
}

function watchHeld(listener: () => void) {
  heldListeners.add(listener);
  return () => {
    heldListeners.delete(listener);
  };
}

function send(entry: { timer: number; commit: (how?: SendOptions) => Promise<void> }, how?: SendOptions): Promise<void> {
  window.clearTimeout(entry.timer);
  return entry.commit(how);
}

/**
 * Sends what is held under keys that start with `prefix` now, and waits for it and for what was already on its way.
 * Rejects when one of them failed. For a step that must not run ahead of them.
 */
export async function commitHeld(prefix: string): Promise<void> {
  for (const [key, entry] of Array.from(held.entries())) if (key.startsWith(prefix)) void send(entry).catch(() => {});
  const calls = Array.from(running.entries()).filter(([key]) => key.startsWith(prefix));
  const failed = (await Promise.allSettled(calls.map(([, call]) => call))).find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}

// Closing the page while Undo is still on offer: the calls go out now, whichever screen is up.
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    for (const entry of Array.from(held.values())) void send(entry, { keepalive: true }).catch(() => {});
  });

/**
 * `hidden` lists the keys whose rows are hidden. `hold(key, message, commit)` hides one, says `message`
 * with Undo beside it, and runs `commit` when Undo is no longer on offer. A row whose call went through
 * stays hidden: it is gone, whichever screen still has it in an older list. A row whose call failed is
 * shown again, and the failure is said.
 *
 * A screen that offers Undo in the row's own place passes no message: nothing is said here, the screen
 * calls `undo(key)` from its own button, and `waiting(key)` tells it whether Undo is still on offer.
 */
export function useHeld(): {
  hidden: string[];
  hold: (key: string, message: string | null, commit: (how?: SendOptions) => Promise<unknown>) => void;
  undo: (key: string) => void;
  waiting: (key: string) => boolean;
  /** The list no longer holds this row, so its key need not hide anything. */
  forget: (key: string) => void;
} {
  const toast = useToast();
  const hidden = useSyncExternalStore(
    watchHeld,
    () => heldKeys,
    () => NONE_HELD,
  );

  const undo = useCallback((key: string) => {
    const entry = held.get(key);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    held.delete(key);
    setHeldKeys(heldKeys.filter((k) => k !== key));
  }, []);

  const waiting = useCallback((key: string) => held.has(key), []);

  const forget = useCallback((key: string) => {
    if (!held.has(key) && !running.has(key) && heldKeys.includes(key)) setHeldKeys(heldKeys.filter((k) => k !== key));
  }, []);

  const hold = useCallback(
    (key: string, message: string | null, commit: (how?: SendOptions) => Promise<unknown>) => {
      if (held.has(key) || running.has(key)) return;
      const show = () => setHeldKeys(heldKeys.filter((k) => k !== key));
      const run = (how?: SendOptions): Promise<void> => {
        if (!held.delete(key)) return running.get(key) ?? Promise.resolve();
        const call = commit(how).then(
          // The list is told again, so a screen that draws its own Undo sees that the offer has ended.
          () => {
            running.delete(key);
            setHeldKeys([...heldKeys]);
          },
          (err: Error) => {
            running.delete(key);
            // A screen with its own Undo says its own failures too.
            if (message !== null) toast(err.message, { tone: "error" });
            show();
            throw err;
          },
        );
        running.set(key, call);
        // The row's place is given up as soon as Undo is over, not when the answer is back.
        setHeldKeys([...heldKeys]);
        return call;
      };
      // A press on Undo in the toast's last moment still counts.
      const timer = window.setTimeout(() => void run().catch(() => {}), UNDO_MS + motionMs("--motion-toast-exit") + 100);
      held.set(key, { timer, commit: run });
      setHeldKeys([...heldKeys, key]);
      if (message !== null) toast(message, { action: { label: "Undo", run: () => undo(key) } });
    },
    [toast, undo],
  );

  return { hidden, hold, undo, waiting, forget };
}

/* ---------- Something typed that is not saved ---------- */

let guard: (() => boolean) | null = null;

/** A page with something half typed says so here. `ask` answers true when the page stays, and shows what is still open. */
export function guardLeaving(ask: () => boolean): () => void {
  guard = ask;
  return () => {
    if (guard === ask) guard = null;
  };
}

/** For the controls around a page: true when the page has to stay for now. */
export const mustStay = () => !!guard?.();
