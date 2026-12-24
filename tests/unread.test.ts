import assert from "node:assert/strict";
import { test } from "node:test";
import { asNew, firstWords, newIn, type Opened, type Said } from "@/lib/server/unread";

const PATRICK = "patrick";
const PAOLO = "paolo";
const LEAD = "lead";
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 24, hour, minute)).toISOString();
const said = (id: string, created_at: string, over: Partial<Said> = {}): Said => ({ id, task_id: "t", sender_id: "morgan", sender_role: "agent", body: "Bettina moved us up. I need this today by 3 please.", created_at, ...over });
const opened = (up_to: string, over: Partial<Opened> = {}): Opened => ({ object_id: "t", actor_id: PATRICK, detail: { up_to, role: "va" }, ...over });
const ids = (messages: Said[], seen: Opened[] = [], viewer = PATRICK) => (newIn(messages, seen, viewer).get("t") ?? []).map((m) => m.id);

test("I1: what a User writes on a ticket is new until a VA opens it or writes on it", () => {
  const ask = said("a", at(14, 41));
  assert.deepEqual(ids([ask]), ["a"]);
  assert.deepEqual(ids([ask], [opened(at(14, 41))]), []);
  assert.deepEqual(ids([ask, said("b", at(15), { sender_id: PATRICK, sender_role: "va" })]), []);
  // An answer to the VA's question comes after it.
  assert.deepEqual(ids([said("b", at(13), { sender_id: PATRICK, sender_role: "va" }), ask]), ["a"]);
  // Written while the ticket was being opened: the screen did not show it.
  assert.deepEqual(ids([ask, said("c", at(14, 42))], [opened(at(14, 41))]), ["c"]);
  // Any VA who opened it counts, for every VA.
  assert.deepEqual(ids([ask], [opened(at(14, 41), { actor_id: PAOLO })]), []);
});

test("I1: a reply the VA wrote down for the User is known, and an admin who looks in clears it only for the admin", () => {
  assert.deepEqual(ids([said("a", at(14)), said("b", at(15), { sender_id: null, body: "She called: by 3." })]), []);
  const look = opened(at(14), { actor_id: LEAD, detail: { up_to: at(14), role: "admin" } });
  assert.deepEqual([ids([said("a", at(14))], [look]), ids([said("a", at(14))], [look], LEAD)], [["a"], []]);
  // An older opening never brings back what a newer one cleared.
  assert.deepEqual(ids([said("a", at(14)), said("b", at(15))], [opened(at(14)), opened(at(15))]), []);
});

test("I1: a row says since when, how many, and the first line of the last one", () => {
  const messages = newIn([said("b", at(15), { body: "It is Sunday at 2 now, not Saturday.\nI need the text today please." }), said("a", at(14))], [], PATRICK).get("t");
  assert.deepEqual(asNew(messages), { since: at(14), at: at(15), count: 2, text: "It is Sunday at 2 now, not Saturday…" });
  assert.equal(asNew(undefined), null);
  assert.equal(firstWords("Bettina moved us up. I need this today by 3 please."), "Bettina moved us up. I need this today by 3 please.");
  assert.equal(firstWords("Bettina moved us up tomorrow", 24), "Bettina moved us up…");
});
