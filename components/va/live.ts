"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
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

/* The call is held back instead: the row hides at once, a toast offers Undo, and the call goes out when the
   offer ends. What is held is kept outside the screen, so leaving a page and coming back shows the same list. */
const held = new Map<string, { timer: number; commit: () => Promise<void> }>();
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

/** Sends what is held under keys that start with `prefix` now, and waits for it. For a step that must not run ahead of them. */
export function commitHeld(prefix: string): Promise<void> {
  const entries = Array.from(held.entries()).filter(([key]) => key.startsWith(prefix));
  return Promise.all(
    entries.map(([, entry]) => {
      window.clearTimeout(entry.timer);
      return entry.commit();
    }),
  ).then(() => undefined);
}

/**
 * `hidden` lists the keys whose rows are hidden. `hold(key, message, commit)` hides one, says `message`
 * with Undo beside it, and runs `commit` when Undo is no longer on offer. A row whose call went through
 * stays hidden: it is gone, whichever screen still has it in an older list. A row whose call failed is
 * shown again, and the failure is said.
 */
export function useHeld(): { hidden: string[]; hold: (key: string, message: string, commit: () => Promise<unknown>) => void } {
  const toast = useToast();
  const hidden = useSyncExternalStore(
    watchHeld,
    () => heldKeys,
    () => NONE_HELD,
  );

  // Closing the tab while Undo is still on offer: the calls go out now, as far as the browser lets them.
  useEffect(() => {
    const flush = () => {
      for (const entry of Array.from(held.values())) {
        window.clearTimeout(entry.timer);
        void entry.commit();
      }
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  const hold = useCallback(
    (key: string, message: string, commit: () => Promise<unknown>) => {
      if (held.has(key)) return;
      const show = () => setHeldKeys(heldKeys.filter((k) => k !== key));
      const run = (): Promise<void> => {
        if (!held.delete(key)) return Promise.resolve();
        return commit().then(
          () => undefined,
          (err: Error) => {
            toast(err.message, { tone: "error" });
            show();
          },
        );
      };
      // A press on Undo in the toast's last moment still counts.
      const timer = window.setTimeout(() => void run(), UNDO_MS + motionMs("--motion-toast-exit") + 100);
      held.set(key, { timer, commit: run });
      setHeldKeys([...heldKeys, key]);
      toast(message, {
        action: {
          label: "Undo",
          run: () => {
            const entry = held.get(key);
            if (!entry) return;
            window.clearTimeout(entry.timer);
            held.delete(key);
            show();
          },
        },
      });
    },
    [toast],
  );

  return { hidden, hold };
}
