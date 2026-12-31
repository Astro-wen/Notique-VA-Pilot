"use client";
import { useEffect } from "react";

/** Two presses this close, in time and in place, are one double press. */
const TWICE_MS = 500;
const APART_PX = 24;

/** What a press is for. The words of a field belong to the field. */
const controlOf = (target: EventTarget | null) => (target instanceof Element ? (target.closest("label") ?? target.closest("a[href], button, input, select, textarea, summary")) : null);

/**
 * The second tap of a double tap can land on something that has just moved under the finger: the next note after an answer, or
 * the row behind a sheet that closed. Nobody meant that, so it does nothing. A second press on the same button is a press.
 */
export function useSecondTap() {
  useEffect(() => {
    let last: { control: Element | null; x: number; y: number; at: number } | null = null;
    const click = (e: MouseEvent) => {
      // A click without a press comes from a key, or from the page itself.
      if (!e.isTrusted || e.detail === 0) return;
      const twice = !!last && e.timeStamp - last.at < TWICE_MS && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= APART_PX;
      const fell = twice && !!last?.control && !last.control.contains(document.elementFromPoint(last.x, last.y));
      last = { control: fell ? last!.control : controlOf(e.target), x: e.clientX, y: e.clientY, at: e.timeStamp };
      if (!fell) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // A key, words or a chosen file in between, and the two presses have nothing to do with each other. Dictated words come without a key.
    const between = (e: Event) => {
      if (e.type === "keydown" || !(e.target instanceof Element && e.target.matches("select, [type=checkbox], [type=radio]"))) last = null;
    };
    const off = new AbortController();
    window.addEventListener("click", click, { capture: true, signal: off.signal });
    for (const kind of ["keydown", "input"]) window.addEventListener(kind, between, { capture: true, passive: true, signal: off.signal });
    return () => off.abort();
  }, []);
}
