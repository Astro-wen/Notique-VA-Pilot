import assert from "node:assert/strict";
import { test } from "node:test";
import { ticketDay } from "@/lib/server/needed";

/* ---------- The day a ticket is wanted by ---------- */

test("a day set on a ticket is when the User needs it, a promise stays a promise", () => {
  const promise = { section: "next_steps", tag: "User", verdict: "pending", follow_up_date: "2026-12-28" };
  const request = { ...promise, tag: "Request" };
  const day = "2026-12-30";
  assert.deepEqual(ticketDay(null, undefined), { day: null, request: false });
  assert.deepEqual(ticketDay(null, day), { day, request: true });
  assert.deepEqual(ticketDay(null, null), { day: null, request: false });
  assert.deepEqual(ticketDay({ ...promise, section: "questions" }, day), { day, request: true });
  assert.deepEqual([ticketDay(promise, undefined), ticketDay(promise, day), ticketDay(promise, null)], [{ day: "2026-12-28", request: false }, { day, request: false }, { day: null, request: false }]);
  assert.deepEqual([ticketDay(request, undefined), ticketDay(request, day)], [{ day: "2026-12-28", request: true }, { day, request: true }]);
});
