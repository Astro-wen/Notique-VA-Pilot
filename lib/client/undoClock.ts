/** How long Undo stays on offer. */
export const UNDO_MS = 8000;
/** The least that is left once the hand lets go, so the click of a finger that has just lifted still lands on Undo. */
const LEAST_MS = 500;

export interface UndoClock {
  /** The whole time again. Whatever holds the clock goes on holding it. */
  start: (ms?: number) => void;
  stop: () => void;
  /** The clock stands for as long as something holds it. */
  hold: (by: object) => void;
  release: (by: object) => void;
}

/** Counts how long Undo stays on offer, then runs `over` once. It counts with performance.now, which also runs where a test holds the date still. */
export function undoClock(over: () => void, now: () => number = () => performance.now()): UndoClock {
  const holding = new Set<object>();
  let left = 0;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let on = false;
  const run = () => {
    since = now();
    timer = setTimeout(() => {
      on = false;
      over();
    }, left);
  };
  return {
    start(ms = UNDO_MS) {
      clearTimeout(timer);
      on = true;
      left = ms;
      if (!holding.size) run();
    },
    stop() {
      clearTimeout(timer);
      on = false;
    },
    hold(by) {
      if (on && !holding.size) {
        clearTimeout(timer);
        left -= now() - since;
      }
      holding.add(by);
    },
    release(by) {
      if (!holding.delete(by) || holding.size || !on) return;
      left = Math.max(left, LEAST_MS);
      run();
    },
  };
}

/**
 * The focus was last moved by a key: Tab, or Enter or Space on a button or a link. Not by one typed in a field: Enter there can
 * send too, also from the keyboard of a phone, and nobody has a hand on Undo then. The browser goes on marking the focus as the
 * keyboard's in that case, and when a button that had it is pressed with the mouse.
 */
let keyed = false;
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (e) => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.key === "Tab" || ((e.key === "Enter" || e.key === " ") && at?.closest("a[href], button, summary"))) keyed = true;
      else if (at?.matches("input, textarea, select")) keyed = false;
    },
    true,
  );
  window.addEventListener("pointerdown", () => (keyed = false), true);
}

/**
 * Holds the clock while the mouse has moved on `line`, while a press is down on it, or while the keyboard is in it. A mouse
 * that only lies there, because the line opened under it, is no hand on Undo. Returns what ends that.
 */
export function holdUnder(line: HTMLElement, clock: UndoClock): () => void {
  const mouse = {}, press = {}, keys = {};
  const free = () => [mouse, press, keys].forEach(clock.release);
  const listeners = new AbortController();
  const how = { signal: listeners.signal };
  // What waits behind the line has to go out when the person is in another window, even with the mouse still over this one.
  const here = () => document.hasFocus();
  line.addEventListener("pointermove", (e) => e.pointerType !== "touch" && (e.movementX || e.movementY) && here() && clock.hold(mouse), how);
  line.addEventListener("pointerleave", () => clock.release(mouse), how);
  line.addEventListener("pointerdown", () => clock.hold(press), how);
  const lifted = () => clock.release(press);
  window.addEventListener("pointerup", lifted, how);
  window.addEventListener("pointercancel", lifted, how);
  // A press of the mouse or a finger leaves the focus on Undo too. Only the keyboard's own focus is a hand on it.
  line.addEventListener("focusin", () => here() && keyed && line.querySelector(":focus-visible") && clock.hold(keys), how);
  line.addEventListener("focusout", (e) => !line.contains(e.relatedTarget as Node | null) && clock.release(keys), how);
  window.addEventListener("blur", free, how);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && free(), how);
  return () => {
    listeners.abort();
    free();
  };
}
