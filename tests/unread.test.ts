import assert from "node:assert/strict";
import { test } from "node:test";
import { ANSWERED, asNew, firstWords, newIn, questionIn, type Answered, type Said } from "@/lib/server/unread";

const PATRICK = "patrick";
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 24, hour, minute)).toISOString();
const said = (id: string, created_at: string, over: Partial<Said> = {}): Said => ({ id, task_id: "t", sender_id: "morgan", sender_role: "agent", body: "Bettina moved us up. I need this today by 3 please.", created_at, ...over });
const reply = (id: string, created_at: string, body = "Starting on this now.") => said(id, created_at, { sender_id: PATRICK, sender_role: "va", body });
/** The VA acted at that time, with this on the screen. */
const did = (time: string, detail: Answered["detail"] = {}): Answered => ({ object_id: "t", at: time, detail });
const ids = (messages: Said[], acts: Answered[] = []) => (newIn(messages, acts).get("t") ?? []).map((m) => m.id);

test("M1: what a User writes on a ticket waits until a VA answers it, and an opening of round seven is no answer", () => {
  assert.equal(ANSWERED, "task.answered");
  const ask = said("a", at(14, 41));
  assert.deepEqual(ids([ask]), ["a"]);
  assert.deepEqual(ids([ask, reply("b", at(15))]), []);
  // A question of the VA that came before it answers nothing.
  assert.deepEqual(ids([reply("b", at(13)), ask]), ["a"]);
  // The ETA or the day changed, it was delivered, or "No reply needed".
  assert.deepEqual([ids([ask], [did(at(15))]), ids([ask], [did(at(15), { up_to: at(14, 41) })])], [[], []]);
  // Changed before she wrote.
  assert.deepEqual(ids([ask], [did(at(14))]), ["a"]);
  // An older act never brings back what a newer one cleared.
  assert.deepEqual(ids([said("a", at(14)), said("b", at(15))], [did(at(15, 1)), did(at(14, 1))]), []);
  // The VA wrote down what she said on the phone.
  assert.deepEqual(ids([ask, said("b", at(15), { sender_id: null, body: "She called: by 3." })]), []);
});

test("B13: an answer clears only what the VA had on the screen", () => {
  const [first, skip] = [said("a", at(14)), said("b", at(14, 59), { body: "Skip Ballard. Send by noon." })];
  const thread = [first, skip, reply("r", at(15))];
  assert.deepEqual(ids(thread, [did(at(15), { message: "r", up_to: at(14) })]), ["b"]);
  assert.deepEqual(ids(thread, [did(at(15), { message: "r", up_to: at(14, 59) })]), []);
  // The thread was empty on the screen.
  assert.deepEqual(ids(thread, [did(at(15), { message: "r", up_to: null })]), ["a", "b"]);
  // The reply on record never arrived.
  assert.deepEqual(ids([first], [did(at(15), { message: "gone", up_to: at(14) })]), ["a"]);
  // The same for an ETA.
  assert.deepEqual(ids([first, skip], [did(at(15), { up_to: at(14) })]), ["b"]);
});

test("D8: the question is what the VA asked since the User last wrote", () => {
  const ask = reply("q", at(14), "There is an old oil tank.\nBook a $225 tank sweep or a $450 soil sample?");
  assert.equal(questionIn([reply("old", at(12), "Which house?"), said("a", at(13)), ask, reply("later", at(15), "Take your time.")])?.id, "q");
  assert.equal(questionIn([reply("a", at(12), "Tell me which one."), said("x", at(15), { sender_role: "system" })])?.id, "a");
  assert.equal(questionIn([ask, said("a", at(15))]), null);
});

test("I1: a row says since when, how many, and the first line of the last one", () => {
  const messages = newIn([said("b", at(15), { body: "It is Sunday at 2 now, not Saturday.\nI need the text today please." }), said("a", at(14))], []).get("t");
  assert.deepEqual(asNew(messages), { since: at(14), at: at(15), count: 2, text: "It is Sunday at 2 now, not Saturday…" });
  assert.equal(asNew(undefined), null);
  assert.equal(firstWords("Bettina moved us up. I need this today by 3 please."), "Bettina moved us up. I need this today by 3 please.");
  assert.equal(firstWords("Bettina moved us up tomorrow", 24), "Bettina moved us up…");
});
