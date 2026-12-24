import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { FEEDBACK_LABEL, SOURCE_LABEL, TASK_STATUS_LABEL, ago, agoWords, dateTime, inSentence, remaining, spanWords, taskState } from "@/lib/client/format";

const LA = "America/Los_Angeles";
// Wednesday, December 23, 2026, 10:00 AM in Los Angeles.
const NOW = Date.parse("2026-12-23T18:00:00Z");
mock.timers.enable({ apis: ["Date"], now: NOW });

const MIN = 60000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(NOW + ms).toISOString();

test("time left and time overdue are whole words in one unit", () => {
  assert.equal(remaining(at(7 * HOUR + 40 * MIN), LA)?.text, "7 hours left");
  assert.equal(remaining(at(45 * MIN), LA)?.text, "45 minutes left");
  assert.equal(remaining(at(HOUR), LA)?.text, "1 hour left");
  assert.equal(remaining(at(-10 * HOUR), LA)?.text, "Overdue by 10 hours");
  assert.equal(remaining(at(-20000), LA)?.text, "Overdue by 1 minute");
  assert.equal(remaining(at(-23 * HOUR - 59 * MIN), LA)?.text, "Overdue by 23 hours");
  assert.equal(remaining(null), null);
});

test("from 24 hours on, calendar days in the User's time zone are counted", () => {
  assert.equal(remaining(at(-24 * HOUR), LA)?.text, "Overdue by 1 day");
  // 33 hours ago is 1:00 AM yesterday. 35 hours ago is 11:00 PM the day before.
  assert.equal(remaining(at(-33 * HOUR), LA)?.text, "Overdue by 1 day");
  assert.equal(remaining(at(-35 * HOUR), LA)?.text, "Overdue by 2 days");
  // The same moment is still yesterday in New York.
  assert.equal(remaining(at(-35 * HOUR), "America/New_York")?.text, "Overdue by 1 day");
  assert.equal(remaining(at(39 * HOUR), LA)?.text, "2 days left");
  // The day the clocks go back has 25 hours, so a whole day apart can fall on one date. It never reads 0 days.
  assert.equal(spanWords(Date.parse("2026-11-01T07:00:00Z"), Date.parse("2026-11-02T07:30:00Z"), LA), "1 day");
});

test("the tone says late, soon or neither", () => {
  assert.equal(remaining(at(-MIN), LA)?.tone, "late");
  assert.equal(remaining(at(90 * MIN), LA)?.tone, "soon");
  assert.equal(remaining(at(2 * HOUR), LA)?.tone, "ok");
});

test("how long ago, in full and short", () => {
  assert.equal(ago(at(-30000)), "Just now");
  assert.equal(ago(at(-MIN)), "1 minute ago");
  assert.equal(ago(at(-3 * HOUR)), "3 hours ago");
  assert.equal(ago(at(-5 * 24 * HOUR)), "5 days ago");
  assert.equal(ago(at(-5 * 24 * HOUR), { short: true }), "5d ago");
  assert.equal(ago(at(-3 * HOUR), { short: true }), "3h ago");
  assert.equal(ago(at(-40 * 24 * HOUR)), "Fri, Nov 13, 2026");
  assert.equal(ago(null), "");
});

test("inside a sentence the day is lower case", () => {
  assert.equal(agoWords(at(-30000)), "just now");
  assert.equal(agoWords(at(-26 * HOUR)), "yesterday");
  assert.equal(agoWords(at(-5 * 24 * HOUR)), "5 days ago");
  assert.equal(inSentence("Today"), "today");
  assert.equal(inSentence(dateTime(at(-19 * HOUR), LA)), "yesterday at 3:00 PM");
  assert.equal(inSentence(dateTime(at(24 * HOUR), LA, true)), "tomorrow at 10:00 AM PST");
  assert.equal(inSentence("Dec 28, 9:00 AM"), "Dec 28, 9:00 AM");
});

test("one map names the states, for the VA and for the User", () => {
  const va = (s: string) => taskState(s, "va", "Jarvis");
  const user = (s: string) => taskState(s, "user", "Patrick");
  assert.deepEqual(va("received"), { label: "New", tone: "accent" });
  assert.deepEqual(user("received"), { label: "Sent to Patrick", tone: "accent" });
  assert.deepEqual(va("waiting"), { label: "Waiting on Jarvis", tone: "warn" });
  assert.deepEqual(user("waiting"), { label: "Needs your answer", tone: "warn" });
  for (const view of [va, user]) {
    assert.deepEqual(view("in_progress"), { label: "In progress", tone: "neutral" });
    assert.deepEqual(view("delivered"), { label: "Delivered", tone: "ok" });
    assert.deepEqual(view("cancelled"), { label: "Cancelled", tone: "neutral" });
    assert.deepEqual(view("suggested"), { label: "Suggested follow-up", tone: "neutral" });
  }
  assert.equal(taskState("received", "user").label, "Sent to your assistant");
  assert.equal(TASK_STATUS_LABEL.waiting, "Waiting on User");
  assert.equal(TASK_STATUS_LABEL.received, "New");
});

test("sources and feedback are named once", () => {
  assert.equal(SOURCE_LABEL.crm, "Note");
  assert.equal(SOURCE_LABEL.note, "Note");
  assert.equal(SOURCE_LABEL.transcript_upload, "Transcript");
  assert.equal(FEEDBACK_LABEL.edited, "Edited it");
  assert.equal(FEEDBACK_LABEL.revision_requested, "Asked for changes");
});
