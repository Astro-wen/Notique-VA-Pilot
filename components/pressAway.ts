"use client";
import { useEffect, useRef } from "react";

const PARTS = ["pointerdown", "pointerup", "pointercancel", "mousedown", "mouseup", "click", "auxclick", "contextmenu", "keydown"] as const;

/** Keeps one press from the page, from the finger going down to the click. The next press, a key or a scroll is the page's again. */
function keepPress(first: PointerEvent) {
  const listeners = new AbortController();
  const end = () => listeners.abort();
  const eat = (e: Event) => {
    if ((e.type === "pointerdown" && e !== first) || e.type === "pointercancel" || e.type === "keydown") return end();
    e.stopImmediatePropagation();
    // Or a field takes the focus, a select opens and a link is followed, although no one hears of the press.
    if (e.type !== "pointerdown") e.preventDefault();
    // After a finger the click comes a moment later. After a drag it may never come.
    if (e.type === "pointerup") window.setTimeout(end, 400);
    if (e.type === "click" || e.type === "auxclick") end();
  };
  for (const part of PARTS) window.addEventListener(part, eat, { capture: true, signal: listeners.signal });
  first.stopImmediatePropagation();
}

/**
 * While something is open, a press outside of it only closes it. The press is caught at the window, before the page hears of it,
 * so nothing has to lie over the page. A message with Undo still takes its own press.
 */
export function usePressAway(open: boolean, inside: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Element;
      if (inside.current?.contains(at)) return;
      if (!at.closest("[data-toast]")) keepPress(e);
      close.current();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open, inside]);
}
