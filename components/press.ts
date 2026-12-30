"use client";
import { useEffect } from "react";
import { motionMs } from "./ui";

/** What answers a press with the grey of app/globals.css: a row, a card, a tab. */
const ANSWERS = ".row-press, .tab";
/** What takes a press for itself inside such a row. */
const OWN = `a, button, input, select, textarea, summary, ${ANSWERS}`;
/** A finger that moves this far is not pressing. */
const SLOP = 10;
/** A finger that lands so soon after the page moved only stops it, and opens nothing. */
const STILL_MOVING = 100;

type Held = { row: HTMLElement; pointer: number | null; x: number; y: number; lit: boolean; timer: number };

/** The row that answers for what was pressed. A button inside a row answers for itself, a tick box belongs to its row. */
function rowOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest<HTMLElement>(ANSWERS);
  if (!row || row.matches(':disabled, [aria-disabled="true"]')) return null;
  return target.closest(OWN) === row || row.tagName === "LABEL" ? row : null;
}

/**
 * One listener for the whole page, so a row needs the class and nothing else. The mouse, a pen and the keys are answered
 * at once. A finger is answered once it rests, or at its tap, because most scrolls start on a row.
 */
export function usePress() {
  useEffect(() => {
    let held: Held | null = null;
    let key = false;
    let scrolled = -Infinity;
    const off = new AbortController();
    const on = <K extends keyof DocumentEventMap>(name: K, run: (e: DocumentEventMap[K]) => void) => document.addEventListener(name, run, { capture: true, passive: true, signal: off.signal });
    const light = () => {
      if (!held || held.lit) return;
      held.lit = true;
      held.row.dataset.pressed = "";
    };
    const drop = () => {
      if (!held) return;
      window.clearTimeout(held.timer);
      delete held.row.dataset.pressed;
      held = null;
    };
    const take = (row: HTMLElement, pointer: number | null, x = 0, y = 0) => {
      drop();
      held = { row, pointer, x, y, lit: false, timer: 0 };
      return held;
    };
    on("pointerdown", (e) => {
      key = false;
      // Only the main button, and one finger.
      const row = e.isPrimary && e.button === 0 ? rowOf(e.target) : null;
      const finger = e.pointerType === "touch";
      if (!row || (finger && e.timeStamp - scrolled < STILL_MOVING)) return drop();
      const now = take(row, e.pointerId, e.clientX, e.clientY);
      if (finger) now.timer = window.setTimeout(light, motionMs("--motion-touch-rest"));
      else light();
    });
    on("pointermove", (e) => {
      if (held?.pointer !== e.pointerId) return;
      const out = e.pointerType === "touch" ? Math.hypot(e.clientX - held.x, e.clientY - held.y) > SLOP : !(e.target instanceof Node && held.row.contains(e.target));
      if (out) drop();
    });
    on("pointerup", (e) => {
      if (!held || held.pointer !== e.pointerId || held.lit) return drop();
      // A tap shorter than the rest: the grey comes with the tap, and stays long enough to be seen.
      window.clearTimeout(held.timer);
      light();
      held.pointer = null;
      held.timer = window.setTimeout(drop, motionMs("--motion-press"));
    });
    // The browser takes the finger over the moment it scrolls, and the mouse when it opens a menu of its own.
    on("pointercancel", drop);
    on("contextmenu", drop);
    on("scroll", (e) => void (scrolled = e.timeStamp));
    on("keydown", (e) => {
      if (e.repeat || (e.key !== "Enter" && e.key !== " ")) return;
      const row = rowOf(e.target);
      // Space does not press a link, and Enter does not tick a box.
      if (!row || (e.key === " " && row.tagName === "A") || (e.key === "Enter" && row.tagName === "LABEL")) return;
      take(row, null);
      key = true;
      light();
    });
    const up = () => {
      if (!key) return;
      key = false;
      drop();
    };
    on("keyup", up);
    on("focusout", up);
    window.addEventListener("blur", drop, { signal: off.signal });
    return () => {
      off.abort();
      drop();
    };
  }, []);
}
