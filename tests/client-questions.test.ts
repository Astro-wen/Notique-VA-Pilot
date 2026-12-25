import assert from "node:assert/strict";
import { test } from "node:test";
import { openQuestions } from "@/lib/server/clientQuestions";
import type { Fact } from "@/lib/types";

const note = (id: string, created_at: string, more: Partial<Fact> = {}) =>
  ({ id, section: "questions", statement: `${id}?`, event_id: `e-${id}`, event_title: `Call ${id}`, event_occurred_at: created_at, created_at, resolved_at: null, ...more }) as Fact;

test("questions noted after the ticket opened come first, the newest first in each part", () => {
  const list = openQuestions(
    [note("old", "2026-12-10T10:00:00+00:00"), note("late", "2026-12-20T10:00:00+00:00"), note("older", "2026-12-08T10:00:00+00:00"), note("latest", "2026-12-21T10:00:00+00:00", { unverified: true })],
    "2026-12-15T10:00:00.000Z",
  );
  assert.deepEqual(list.map((q) => q.id), ["latest", "late", "old", "older"]);
  assert.deepEqual(list.map((q) => q.state), ["unverified", "verified", "verified", "verified"]);
  assert.deepEqual(list[0], { id: "latest", statement: "latest?", event_id: "e-latest", event_title: "Call latest", event_occurred_at: "2026-12-21T10:00:00+00:00", state: "unverified" });
});

test("a question left for the User waits on them only once its conversation is submitted", () => {
  const left = (id: string, more: Partial<Fact> = {}) => note(id, "2026-12-20T10:00:00Z", { verdict: "insufficient", ...more });
  assert.deepEqual(openQuestions([left("asked"), left("later", { unverified: true })], "2026-12-15T10:00:00Z").map((q) => q.state), ["waiting", "unverified"]);
});

test("a question she answered stays, with her words, and without an answer a closed one does not", () => {
  const closed = { verdict: "insufficient" as const, resolved_at: "2026-12-21T10:00:00Z" };
  const [q, ...rest] = openQuestions([note("told", "2026-12-20T10:00:00Z", { ...closed, answer: { text: "Yes, two.", question: null, at: closed.resolved_at } }), note("done", "2026-12-20T10:00:00Z", closed)], "2026-12-15T10:00:00Z");
  assert.deepEqual([q.id, q.state, q.answer, rest], ["told", "answered", "Yes, two.", []]);
});

test("only questions that are open are listed", () => {
  const list = openQuestions([note("risk", "2026-12-20T10:00:00Z", { section: "risks" }), note("done", "2026-12-20T10:00:00Z", { resolved_at: "2026-12-21T10:00:00Z" })], "2026-12-15T10:00:00Z");
  assert.deepEqual(list, []);
});
