import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { FEEDBACK_LABEL, SOURCE_LABEL, TASK_STATUS_LABEL, ago, agoWords, byWhen, correctionForTicket, correctionForUser, dateTime, expected, followUpText, fromLocalInput, inSentence, projectLine, remaining, saidAbove, spanWords, taskState, toLocalInput } from "@/lib/client/format";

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

test("a client whose type is not known has no type in its line", () => {
  assert.equal(projectLine({ deal_type: "other", area: "Edmonds", budget: null }), "Edmonds");
  assert.equal(projectLine({ deal_type: "buyer", area: "Kirkland", budget: "$1.2M" }), "Buyer, Kirkland, $1.2M");
  assert.equal(projectLine({ deal_type: "other", area: null, budget: null }), "");
});

test("a condition that is a sentence of its own does not follow when", () => {
  assert.equal(followUpText(null, "depends on the condo in Edmonds"), "Depends on the condo in Edmonds");
  assert.equal(followUpText("Dec 28", "waiting on the lender"), "Follow up on Dec 28. Waiting on the lender");
  assert.equal(followUpText(null, "needs the HOA documents"), "Needs the HOA documents");
  assert.equal(followUpText("Nov 20, 2026", "once: the HOA documents arrive"), "Follow up on Nov 20, 2026, or sooner when the HOA documents arrive");
  assert.equal(followUpText(null, "after the inspection"), "Follow up after the inspection");
  assert.equal(followUpText("Dec 28", null), "Follow up on Dec 28");
});

test("a date and time field reads and writes the User's clock, on any device", () => {
  assert.equal(toLocalInput("2026-12-23T10:41:00Z", "America/Denver"), "2026-12-23T03:41");
  assert.equal(toLocalInput("2026-12-23T07:05:00Z", "America/Denver"), "2026-12-23T00:05");
  assert.equal(toLocalInput(null, LA), "2026-12-23T10:00");
  assert.equal(fromLocalInput("2026-12-23T03:41", "America/Denver")?.toISOString(), "2026-12-23T10:41:00.000Z");
  assert.equal(fromLocalInput("2026-12-24T00:30", "Asia/Manila")?.toISOString(), "2026-12-23T16:30:00.000Z");
  // The clocks go forward on March 8 and back on November 1.
  assert.equal(fromLocalInput("2026-03-08T00:30", LA)?.toISOString(), "2026-03-08T08:30:00.000Z");
  assert.equal(fromLocalInput("2026-03-08T03:30", LA)?.toISOString(), "2026-03-08T10:30:00.000Z");
  assert.equal(fromLocalInput("2026-11-01T00:00", LA)?.toISOString(), "2026-11-01T07:00:00.000Z");
  assert.equal(fromLocalInput("2026-11-01T12:00", LA)?.toISOString(), "2026-11-01T20:00:00.000Z");
  const here = "2026-07-04T09:15";
  assert.equal(fromLocalInput(here)?.getTime(), new Date(here).getTime());
  assert.equal(fromLocalInput(""), null);
});

test("when the notes will be checked, as it reads after by", () => {
  assert.equal(byWhen("2026-12-24T17:00:00Z", LA), "9:00 AM tomorrow");
  assert.equal(byWhen("2026-12-28T17:00:00Z", LA), "9:00 AM on Dec 28");
  assert.equal(byWhen(null, LA), "9:00 AM the next business day");
});

test("a User reads their own correction as theirs, and an edit keeps it as the ticket has it", () => {
  const kept = "Corrected by Jarvis: It costs $950,000.\n\nThree homes.";
  const read = "You corrected this: It costs $950,000.\n\nThree homes.";
  assert.equal(correctionForUser(kept), read);
  assert.equal(correctionForUser("Three homes."), "Three homes.");
  assert.equal(correctionForTicket(read, kept), kept);
  assert.equal(correctionForTicket(`${read} In Ballard.`, kept), `${kept} In Ballard.`);
  assert.equal(correctionForTicket("Three homes.", kept), "Three homes.");
  assert.equal(correctionForTicket(read, "Three homes."), read);
});

test("the User reads their own change of day as theirs, and the ticket keeps the name", () => {
  const kept = "Carol changed the day from Friday, December 25 to Wednesday, December 30.\n\nPull three to five sales.";
  const read = correctionForUser(kept);
  assert.equal(read, "You changed the day from Friday, December 25 to Wednesday, December 30.\n\nPull three to five sales.");
  assert.equal(correctionForTicket(read, kept), kept);
});

test("R2: a request whose day was changed says so in its day line", () => {
  const day = (description: string, promised: string | null = "2026-12-27", more = {}) => expected({ eta: null, promised, description, ...more }, LA)?.text;
  const REQUEST = "Ask for a second showing on Saturday, December 26 at 11 AM.";
  assert.equal(day(REQUEST), "Promised for Sun, Dec 27");
  assert.equal(day(`Ruth changed the day from Saturday, December 26 to Sunday, December 27.\n\n${REQUEST}`), "Now promised for Sun, Dec 27");
  assert.equal(day(`Patrick set the day to Wednesday, December 30.\n\n${REQUEST}`, "2026-12-30", { is_request: true }), "Now needed by Wed, Dec 30");
  assert.equal(day(`After "Denise called": Ruth will set up the second showing for Sunday, December 27 at 2 PM.\n\n${REQUEST}`), "Now promised for Sun, Dec 27");
  assert.equal(day(`Corrected by Ruth: The comps go out soon. Due Sunday, December 27.\n\n${REQUEST}`), "Now promised for Sun, Dec 27");
  // Something else was corrected, or there is no day any more.
  assert.equal(day(`Corrected by Ruth: They can pay $485,000.\n\n${REQUEST}`), "Promised for Sun, Dec 27");
  assert.equal(day(`Ruth changed the day from Saturday, December 26 to Sunday, December 27.\n\n${REQUEST}`, null), undefined);
});

test("R7 and H8: the history does not repeat what stands above it", () => {
  const above = ["Ruth changed the day from Saturday, December 26 to Sunday, December 27.", "The price is $579,000."];
  assert.equal(saidAbove("Ruth changed the day from Saturday, December 26 to Sunday, December 27.", above), true);
  assert.equal(saidAbove("Corrected by Ruth: The price is $579,000.", above), true);
  assert.equal(saidAbove('After "Tom called": The price is $579,000.', above), true);
  assert.equal(saidAbove("Corrected by Ruth: The price is $585,000.", above), false);
  assert.equal(saidAbove('Ruth promised this in "Tom called".', above), false);
});

test("a day she set herself reads You, and goes back to the ticket as it was", () => {
  const kept = "Ruth set the day to Tuesday, December 29.\n\nFind a stager.";
  const read = correctionForUser(kept, "Ruth Kowalski");
  assert.equal(read, "You set the day to Tuesday, December 29.\n\nFind a stager.");
  assert.equal(correctionForTicket(read, kept), kept);
  const his = "Patrick set the day to Tuesday, December 29.\n\nFind a stager.";
  assert.equal(correctionForUser(his, "Ruth Kowalski"), his);
  assert.equal(correctionForTicket(read, "Find a stager."), read);
});
