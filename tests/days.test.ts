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

test("the day of a note is the one the model gave, never one read out of its sentence", async () => {
  const day = async (said: object, at = "2026-12-24T10:00:00-07:00") => {
    answer = () => said;
    return (await read(at, "America/Denver")).follow_up_date;
  };
  for (const statement of [
    "Morgan will send Priya four homes by tomorrow, Thursday, December 24, at 5 PM.",
    "Diane will ask if the seller can close by January 29.",
    "Diane will tell Owen that the offer expires on December 28 at 5 PM.",
    "Diane will draft an offer to close on January 29.",
    "Diane will confirm the roof is repaired before January 15.",
    "Diane will schedule the showing on January 9.",
    "Diane will remind Owen that his lease ends on January 31.",
    "Diane asked on December 23 for the property tax record.",
    "Diane asked for a list of homes that can close by January 29.",
    "Morgan will book a photographer for the January 12 shoot.",
    "Morgan will confirm the closing moved to February 3.",
  ]) assert.equal(await day({ statement, follow_up_date: null }), null, statement);
  assert.equal(await day({ statement: "Morgan will send Priya some homes." }), null);
  // January, said in December, in the year that is about to end.
  assert.equal(await day({ statement: "Helen promised the list by Saturday, January 2.", follow_up_date: "2026-01-02" }), "2027-01-02");
  assert.equal(await day({ statement: "Send it in two years.", follow_up_date: "2028-12-24" }), null);
  // The day of the conversation is the User's: 11 PM on Dec 23 in Denver is Dec 24 in UTC, and Dec 23 is still today.
  assert.equal(await day({ statement: "Send it tonight.", follow_up_date: "2026-12-23" }, "2026-12-23T23:00:00-07:00"), "2026-12-23");
});

test("a request without a task gets a title that ends at a whole word", async () => {
  const statement = "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing by December 28.";
  answer = () => ({ tag: "Request", statement, follow_up_date: "2026-12-28" });
  const { facts } = await extractFacts({ lines: [{ start_ms: null, speaker: "Note", text: "Diane asked me" }], eventTitle: "Note", eventType: "note", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", project: { client_name: "Connie", deal_type: "seller", area: null, budget: null }, priorFacts: [], writtenBy: { role: "assistant", name: "Patrick" } });
  assert.equal(facts[0].suggested_task?.title, "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing");
  assert.equal(facts[0].suggested_task?.description, statement);
});
