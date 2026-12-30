import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { UNDO_MS, undoClock } from "@/lib/client/undoClock";

/* The clock behind Undo: it stands while a hand is on the line, and what waits behind it goes once. */

let time = 0;
let over = 0;
const pass = (ms: number) => {
  time += ms;
  mock.timers.tick(ms);
};
const clock = () => undoClock(() => over++, () => time);
const mouse = {}, keys = {};

mock.timers.enable({ apis: ["setTimeout"] });
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
  time = over = 0;
});

test("Undo stays for eight seconds and is then over once", () => {
  clock().start();
  pass(UNDO_MS - 1);
  assert.equal(over, 0);
  pass(1);
  assert.equal(over, 1);
  pass(60000);
  assert.equal(over, 1);
});

test("a clock that was held goes on with the time that was left", () => {
  const c = clock();
  c.start();
  pass(3000);
  c.hold(mouse);
  pass(60000);
  assert.equal(over, 0);
  c.release(mouse);
  pass(4999);
  assert.equal(over, 0);
  pass(1);
  assert.equal(over, 1);
});

test("with two hands on it both have to go", () => {
  const c = clock();
  c.start();
  c.hold(mouse);
  c.hold(keys);
  c.hold(mouse);
  c.release(mouse);
  pass(60000);
  assert.equal(over, 0);
  c.release(keys);
  pass(8000);
  assert.equal(over, 1);
});

test("let go in the last moment, half a second is left for the click", () => {
  const c = clock();
  c.start();
  pass(7990);
  c.hold(mouse);
  c.release(mouse);
  pass(499);
  assert.equal(over, 0);
  pass(1);
  assert.equal(over, 1);
});

test("a clock that was stopped stays stopped when the hand goes", () => {
  const c = clock();
  c.start();
  c.hold(mouse);
  c.stop();
  c.release(mouse);
  pass(60000);
  assert.equal(over, 0);
});

test("started again it has the whole time, and the hand on it still counts", () => {
  const c = clock();
  c.start();
  pass(7000);
  c.start();
  pass(7000);
  assert.equal(over, 0);
  c.hold(keys);
  c.start();
  pass(60000);
  assert.equal(over, 0);
  c.release(keys);
  pass(7999);
  assert.equal(over, 0);
  pass(1);
  assert.equal(over, 1);
});

test("a hand that comes and goes once it is over brings nothing back", () => {
  const c = clock();
  c.start(3500);
  pass(3500);
  c.hold(mouse);
  c.release(mouse);
  pass(60000);
  assert.equal(over, 1);
});
