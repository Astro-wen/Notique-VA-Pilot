import assert from "node:assert/strict";
import { test } from "node:test";

/* What counts as a hand on the line with Undo, and what ends it. The browser's window is stood in for by plain event targets. */

const win = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => true });
Object.assign(globalThis, { window: win, document: doc, Element: class {} });
const { holdUnder } = await import("@/lib/client/undoClock");

/** A line, and how many hands are on its clock. */
function line() {
  const hands = new Set<object>();
  const el = Object.assign(new EventTarget(), { contains: () => false, querySelector: () => null });
  const end = holdUnder(el as unknown as HTMLElement, { start() {}, stop() {}, hold: (by) => void hands.add(by), release: (by) => void hands.delete(by) });
  const on = (at: EventTarget, type: string, more = {}) => at.dispatchEvent(Object.assign(new Event(type), more));
  return { el, end, on, move: (movementX: number, movementY = 0) => on(el, "pointermove", { pointerType: "mouse", movementX, movementY }), held: () => hands.size };
}

test("a mouse that only lies on the line is no hand on it. One that moves is", () => {
  const l = line();
  l.move(0);
  assert.equal(l.held(), 0);
  l.move(0, 1);
  assert.equal(l.held(), 1);
  l.on(l.el, "pointerleave");
  assert.equal(l.held(), 0);
});

test("a press holds the line until it is lifted, without any move", () => {
  const l = line();
  l.on(l.el, "pointerdown");
  assert.equal(l.held(), 1);
  l.on(win, "pointerup");
  assert.equal(l.held(), 0);
});

test("a window that is hidden lets the line go", () => {
  const l = line();
  l.move(3);
  l.on(l.el, "pointerdown");
  l.on(doc, "visibilitychange");
  assert.equal(l.held(), 2);
  doc.visibilityState = "hidden";
  l.on(doc, "visibilitychange");
  doc.visibilityState = "visible";
  assert.equal(l.held(), 0);
});

test("a line that leaves the page lets go, and hears nothing after that", () => {
  const l = line();
  l.move(3);
  l.on(l.el, "pointerdown");
  l.end();
  assert.equal(l.held(), 0);
  l.move(3);
  assert.equal(l.held(), 0);
});
