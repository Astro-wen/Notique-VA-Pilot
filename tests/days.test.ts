import assert from "node:assert/strict";
import { test } from "node:test";

// The day of a conversation is the day it was where the User is. The model is played by a function that does what the
// prompt says: it reads the event date and counts from there.
process.env.OPENROUTER_API_KEY = "unit-test";
let prompt = "";
let answer: (eventDay: string) => object = () => ({});
globalThis.fetch = async (_url, init) => {
  prompt = JSON.parse(String(init?.body)).messages[1].content;
  const eventDay = /^Event: .*, (\d{4}-\d{2}-\d{2})$/m.exec(prompt)?.[1] ?? "";
  return Response.json({ choices: [{ message: { content: JSON.stringify({ facts: [{ section: "next_steps", tag: "User", subject: "Morgan", lines: [1], confidence: 0.9, change_type: "new", ...answer(eventDay) }] }) } }] });
};
const { extractFacts, userDay } = await import("@/lib/server/pipeline");

const read = async (occurredAt: string, timezone: string, text = "I will call the seller tomorrow at 10") =>
  (await extractFacts({ lines: [{ start_ms: null, speaker: "Morgan", text }], eventTitle: "Texts with Owen", eventType: "messages", occurredAt, timezone, project: { client_name: "Owen Marsh", deal_type: "buyer", area: null, budget: null }, priorFacts: [] })).facts[0];
const nextDay = (ymd: string) => new Date(Date.parse(ymd) + 86400000).toISOString().slice(0, 10);

test("tomorrow at 8 PM in Denver is the next day in Denver, not the one after", async () => {
  answer = (day) => ({ statement: "Morgan will call the seller tomorrow at 10.", follow_up_date: nextDay(day) });
  assert.equal((await read("2026-12-23T20:00:00-07:00", "America/Denver")).follow_up_date, "2026-12-24");
  assert.match(prompt, /^The event date is Wednesday, December 23\. The days after it: Thursday, December 24; Friday, December 25;/m);
  // A VA in Manila adds the same moment from a clock that already says 11 AM on Dec 24.
  assert.equal((await read("2026-12-24T11:00:00+08:00", "America/Denver")).follow_up_date, "2026-12-24");
  // And a User who is ahead of UTC: 7 AM on Dec 24 in Manila is still Dec 23 in UTC.
  assert.equal((await read("2026-12-23T23:00:00Z", "Asia/Manila")).follow_up_date, "2026-12-25");
  assert.deepEqual([userDay("2026-12-24T03:00:00Z", "America/Denver"), userDay("2026-12-24T03:00:00Z", "Asia/Manila")], ["2026-12-23", "2026-12-24"]);
});

test("a promise without a day takes it from its own sentence", async () => {
  const day = async (said: object) => {
    answer = () => said;
    return (await read("2026-12-23T20:00:00-07:00", "America/Denver")).follow_up_date;
  };
  assert.equal(await day({ statement: "Morgan will send Priya four homes by tomorrow, Thursday, December 24, at 5 PM.", follow_up_date: null }), "2026-12-24");
  // The day the model gave stands, a sentence without a full date gives none, and only a promise is read this way.
  assert.equal(await day({ statement: "Morgan will send four homes by Thursday, December 24.", follow_up_date: "2026-12-23" }), "2026-12-23");
  assert.equal(await day({ statement: "Morgan will send Priya some homes." }), null);
  assert.equal(await day({ statement: "Morgan will book a photographer for the January 12 shoot.", follow_up_date: null }), null);
  assert.equal(await day({ statement: "Morgan will confirm the closing moved to February 3.", follow_up_date: null }), null);
  assert.equal(await day({ section: "timeline", tag: "Deadline", statement: "The lease ends January 31." }), null);
});
