import test, { mock } from "node:test";
import assert from "node:assert/strict";
import type { Fact } from "@/lib/types";
import { FEEDBACK_LABEL, SOURCE_LABEL, ago, agoWords, byWhen, changedSinceWords, correctionForTicket, correctionForUser, dateTime, dayName, dayText, dayUnder, expected, expectedOpen, followUpText, noteDay, oldDay, phoneParts, plainDate, fromLocalInput, inSentence, noticeWords, projectLine, remaining, saidAbove, spanWords, taskState, toLocalInput, tzAbbr } from "@/lib/client/format";

const LA = "America/Los_Angeles";
// Wednesday, December 23, 2026, 10:00 AM in Los Angeles.
const NOW = Date.parse("2026-12-23T18:00:00Z");
mock.timers.enable({ apis: ["Date"], now: NOW });

const MIN = 60000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(NOW + ms).toISOString();

test("a phone number in a sentence can be called, and no other number", () => {
  const linked = (text: string) => phoneParts(text).flatMap((p) => (p.tel ? p.text : []));
  const calls = (text: string) => {
    const parts = phoneParts(text);
    assert.equal(parts.map((p) => p.text).join(""), text);
    return parts.flatMap((p) => p.tel ?? []);
  };
  assert.deepEqual(calls("Cell 206-555-0119. He is the one who can get out of work."), ["2065550119"]);
  assert.deepEqual(calls("Call (310) 555 0123 or 1-800-555-0199, or +1 206.555.0184."), ["3105550123", "+18005550199", "+12065550184"]);
  // uc3j-4: a bracket around the whole number stays outside, those around the area code belong to it.
  assert.deepEqual(linked("Glenn, Rosemary's brother (503-555-0169): helps decide."), ["503-555-0169"]);
  assert.deepEqual(linked("Glenn (503 555 0169, evenings), Ina ((503) 555-0170) and Hal (1-503-555-0171)"), ["503 555 0169", "(503) 555-0170", "1-503-555-0171"]);
  assert.deepEqual(linked("(503) 555-0169 or 503) 555-0170"), ["(503) 555-0169", "503) 555-0170"]);
  assert.deepEqual(calls("Up to $1,200,000 for MLS 2065550119, parcel 123-456-7890-12, by 2026-12-28 at 10:30."), []);
});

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
  assert.equal(ago(at(-40 * 24 * HOUR)), "Fri, Nov 13");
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

test("an ETA and a promised day are written in one way, also across the turn of the year", () => {
  assert.equal(dateTime("2027-01-07T01:00:00Z", LA), "Wed, Jan 6, 5:00 PM");
  assert.equal(dateTime("2027-01-07T01:00:00Z", LA, true), "Wed, Jan 6, 5:00 PM PST");
  assert.equal(expected({ eta: "2027-01-07T01:00:00Z" }, LA)?.text, "Expected Wed, Jan 6, 5:00 PM");
  assert.equal(expected({ eta: null, promised: "2027-01-07" }, LA)?.text, "Promised for Thu, Jan 7");
  // Given for the day before it moved: the day stands alone.
  assert.equal(expected({ eta: "2027-01-07T01:00:00Z", eta_older: true, promised: "2027-01-09" }, LA)?.text, "Promised for Sat, Jan 9");
  assert.equal(dateTime(at(-5 * 24 * HOUR), LA), "Fri, Dec 18, 10:00 AM");
  // One moment, two calendars: still December in Los Angeles, already January in New York.
  assert.equal(dateTime("2027-01-01T06:30:00Z", LA), "Thu, Dec 31, 10:30 PM");
  assert.equal(dateTime("2027-01-01T06:30:00Z", "America/New_York"), "Fri, Jan 1, 1:30 AM");
});

test("on New Year's Eve the User's own calendar says what today and tomorrow are", () => {
  // 10:00 PM on December 31 in Los Angeles, 1:00 AM on January 1 in New York.
  mock.timers.setTime(Date.parse("2027-01-01T06:00:00Z"));
  assert.equal(dateTime("2027-01-01T17:00:00Z", LA), "Tomorrow 9:00 AM");
  assert.equal(dateTime("2027-01-01T17:00:00Z", "America/New_York"), "Today 12:00 PM");
  assert.equal(dateTime("2026-12-31T01:00:00Z", LA), "Yesterday 5:00 PM");
  assert.equal(dateTime("2026-12-31T01:00:00Z", "America/New_York"), "Wed, Dec 30, 8:00 PM");
  mock.timers.setTime(NOW);
});

test("the year stands only behind a day more than 180 days away, in either direction", () => {
  assert.deepEqual([dayText("2027-06-21", "2026-12-23"), dayText("2027-06-22", "2026-12-23")], ["Mon, Jun 21", "Tue, Jun 22, 2027"]);
  assert.deepEqual([dayText("2026-12-30", "2027-01-02"), dayText("2026-01-02", "2026-12-24")], ["Wed, Dec 30", "Fri, Jan 2, 2026"]);
  assert.deepEqual([dayName("2027-06-21"), dayName("2027-06-22")], ["Mon, Jun 21", "Tue, Jun 22, 2027"]);
  assert.equal(dateTime("2027-07-15T19:00:00Z", LA), "Thu, Jul 15, 2027, 12:00 PM");
  assert.equal(byWhen("2027-07-15T19:00:00Z", LA), "12:00 PM on Thu, Jul 15, 2027");
  assert.equal(dayText("soon", "2026-12-23"), "");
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
  // Without an assistant nobody is named.
  assert.equal(taskState("received", "user").label, "Sent");
  // Finished without a file, on either side.
  for (const viewer of ["va", "user"] as const) assert.deepEqual([taskState("delivered", viewer, "Patrick", true).label, taskState("delivered", viewer, "Patrick").label], ["Finished", "Delivered"]);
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
  assert.equal(projectLine({ deal_type: "both", area: "Edmonds", budget: null }), "Buying and selling, Edmonds");
  assert.equal(projectLine({ deal_type: "neither", area: "Edmonds", budget: null }), "Edmonds");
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
  assert.equal(byWhen("2026-12-28T17:00:00Z", LA), "9:00 AM on Mon, Dec 28");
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
  const read = correctionForUser(kept, "Carol Winters");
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

test("CS: a request with changes says whether she promised it or asked for it", () => {
  assert.equal(changedSinceWords({ promised: "2027-01-04", is_request: false }), "Changed since you promised this");
  assert.equal(changedSinceWords({ promised: null, is_request: false, requested_via: "auto" }), "Changed since you promised this");
  assert.equal(changedSinceWords({ promised: "2027-01-04", is_request: true }), "Changed since you asked");
  assert.equal(changedSinceWords({ promised: null, is_request: false, requested_via: "in_app" }), "Changed since you asked");
  assert.equal(changedSinceWords({ promised: null, is_request: false }), null);
  // The day of a showing is no promise of the work around it.
  assert.equal(changedSinceWords({ promised: "2027-01-04", is_request: false, requested_via: "auto", day_kind: "for" }), "Changed since this was opened");
  // Nor did she ask for what a watch opened.
  for (const promised of [null, "2027-01-04"]) assert.equal(changedSinceWords({ promised, is_request: false, requested_via: "watch" }), "Changed since this was opened");
});

test("G11: a day that has passed says so", () => {
  const day = (more = {}) => expected({ eta: null, promised: "2020-12-21", description: "Pull comps.", ...more }, LA);
  assert.deepEqual(day(), { text: "Was promised for Mon, Dec 21, 2020", late: true });
  assert.equal(day({ is_request: true })?.text, "Was needed by Mon, Dec 21, 2020");
  assert.equal(day({ description: "Ruth changed the day from Friday, December 18 to Monday, December 21.\n\nPull comps." })?.text, "Was promised for Mon, Dec 21, 2020");
});

test("G6: the sentence of a promise no longer stands by the day it had", () => {
  const note = (statement: string, due: string | null, more = {}) => ({ section: "next_steps", statement, follow_up_date: due, event_occurred_at: "2026-12-24T18:00:00Z", ...more }) as Fact;
  const old = (f: Fact, change?: string) => {
    const at = oldDay(f, change, LA);
    return at && f.statement.slice(at.start, at.end);
  };
  const GLORIA = "Gloria will send the Whitfields sales prices of similar homes by Monday, December 28.";
  assert.equal(old(note(GLORIA, "2026-12-30", { corrected_from: GLORIA, corrected_from_day: "2026-12-28" })), "Monday, December 28");
  // Moved in Edit request, or by the assistant.
  assert.equal(old(note(GLORIA, "2026-12-30"), "Gloria changed the day from Monday, December 28 to Wednesday, December 30."), "Monday, December 28");
  assert.equal(old(note(GLORIA, "2026-12-30"), "Patrick set the day to Wednesday, December 30."), "Monday, December 28");
  // Moved twice, so the line names another day than the sentence. "Before" is a deadline as "by" is.
  assert.equal(old(note(GLORIA.replace("by", "before"), "2027-01-06"), "Patrick changed the day from Friday, January 8 to Wednesday, January 6."), "Monday, December 28");
  assert.equal(old(note("Gloria will send the list on December 28.", "2026-12-26"), "Gloria changed the day from Monday, December 28 to Saturday, December 26."), "December 28");
  assert.equal(old(note("Gloria will send the list tomorrow.", "2026-12-30", { corrected_from: "Gloria will send the list tomorrow.", corrected_from_day: "2026-12-25" })), "tomorrow");
  for (const f of [
    note(GLORIA, "2026-12-28"),
    note(GLORIA, null),
    note("Gloria will send the list by December 28, for the tour on January 4.", "2026-12-30"),
    // Another day than the due one: the shoot, a closing, a tour that was.
    note("Gloria will have Patrick book the photographer on Thursday, January 7 at 10 AM.", "2026-12-30", { corrected_from: "x", corrected_from_day: null }),
    note("Gloria will send comps so they can close by January 29.", "2026-12-30", { corrected_from: "x", corrected_from_day: "2026-12-28" }),
    note("Gloria will send notes on the tour of December 28.", "2026-12-30"),
    note("Gloria will send the list by tomorrow.", "2026-12-30", { corrected_from: GLORIA, corrected_from_day: "2026-12-25" }),
    note("The closing is by Monday, December 28.", "2026-12-30", { section: "timeline" }),
  ]) assert.equal(old(f), null, f.statement);
});

test("R7 and H8: the history does not repeat what stands above it", () => {
  const above = ["Ruth changed the day from Saturday, December 26 to Sunday, December 27.", "The price is $579,000."];
  assert.equal(saidAbove("Ruth changed the day from Saturday, December 26 to Sunday, December 27.", above), true);
  assert.equal(saidAbove("Corrected by Ruth: The price is $579,000.", above), true);
  assert.equal(saidAbove('After "Tom called": The price is $579,000.', above), true);
  assert.equal(saidAbove("Corrected by Ruth: The price is $585,000.", above), false);
  assert.equal(saidAbove('Ruth promised this in "Tom called".', above), false);
});

test("e27: a changed day is not said again because of its hour", () => {
  const above = ["Ruth changed the day from Monday, December 28 to Tuesday, December 29.", "The inspection is on Tuesday."];
  for (const hour of ["11 AM", "9:30 PM", "noon"]) assert.equal(saidAbove(`Ruth changed the day from Monday, December 28 to Tuesday, December 29 at ${hour}.`, above), true, hour);
  assert.equal(saidAbove("Ruth set the day to Friday, January 8 at 3 PM.", ["Ruth set the day to Friday, January 8."]), true);
  // Another day, only an hour, and a note with an hour of its own.
  assert.equal(saidAbove("Ruth changed the day from Monday, December 28 to Wednesday, December 30 at 11 AM.", above), false);
  assert.equal(saidAbove("Ruth set the hour to 3 PM.", above), false);
  assert.equal(saidAbove("Corrected by Ruth: The inspection is on Tuesday at 11 AM.", above), false);
});

test("a day her assistant moved never reads You, and goes back to the ticket as it was", () => {
  const read = (line: string) => correctionForUser(line, "Morgan Bailey");
  const his = "Patrick changed the day from Friday, January 8 to Tuesday, January 5.\n\nBook the stager.";
  assert.equal(read(his), his);
  assert.equal(correctionForUser(his), his);
  const hers = his.replace("Patrick", "Morgan");
  assert.equal(read(hers), his.replace("Patrick", "You"));
  assert.equal(correctionForTicket(read(hers), hers), hers);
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

test("a time after the promised day or hour says both, in the colour for late", () => {
  // It is Wednesday, December 23, 10:00 AM.
  const line = (eta: string, more: object = {}) => expected({ eta, promised: "2026-12-28", day_kind: "by", ...more }, LA);
  assert.deepEqual(line("2026-12-30T01:00:00Z"), { text: "Expected Tue, Dec 29, 5:00 PM. Promised for Mon, Dec 28.", late: true });
  assert.equal(line("2026-12-30T01:00:00Z", { is_request: true })?.text, "Expected Tue, Dec 29, 5:00 PM. Needed by Mon, Dec 28.");
  assert.deepEqual(line("2026-12-29T01:00:00Z"), { text: "Expected Mon, Dec 28, 5:00 PM", late: false });
  const noon = { promised: "2026-12-24", day_time: "noon" };
  assert.equal(line("2026-12-25T01:00:00Z", noon)?.text, "Expected tomorrow at 5:00 PM. Promised for Thu, Dec 24 at noon.");
  assert.equal(line("2026-12-24T20:00:00Z", noon)?.late, false);
  // "By 3" may be either half of the day, and the hour of a showing is no deadline. Then the day alone counts.
  for (const more of [{ day_time: "3" }, { day_kind: "for", day_time: "10 AM" }]) assert.equal(line("2026-12-25T01:00:00Z", { ...noon, ...more })?.late, false);
  assert.equal(line("2026-12-25T18:00:00Z", { ...noon, day_kind: "for", day_time: "10 AM" })?.text, "Expected Fri, Dec 25, 10:00 AM. For Thu, Dec 24 at 10 AM.");
  assert.equal(line("2026-12-27T18:00:00Z", { promised: "2026-12-27", day_kind: "before" })?.text, "Expected Sun, Dec 27, 10:00 AM. Promised before Sun, Dec 27.");
  assert.equal(line("2026-12-25T01:00:00Z", { promised: "2026-12-22", day_time: "noon" })?.text, "Expected tomorrow at 5:00 PM. Was promised for Tue, Dec 22.");
  assert.deepEqual(line("2026-12-22T18:00:00Z"), { text: "Was expected yesterday at 10:00 AM", late: true });
});

test("U75: a time that misses the promise is said while the request waits for her, a time that has passed is not", () => {
  const line = (status: string, more: object = {}) => expectedOpen({ status, eta: "2026-12-30T01:00:00Z", promised: "2026-12-28", day_kind: "by", ...more }, LA);
  assert.deepEqual(line("waiting"), { text: "Expected Tue, Dec 29, 5:00 PM. Promised for Mon, Dec 28.", late: true });
  const more = [{}, { promised: "2027-01-04" }, { eta: null }];
  for (const m of more) assert.deepEqual(line("waiting", m), line("in_progress", m));
  // Nothing to tell her client: the time was before the promised day, or only the day itself has passed.
  for (const m of [{ eta: "2026-12-22T18:00:00Z" }, { eta: null, promised: "2026-12-21" }, { eta_older: true, promised: "2026-12-21" }]) {
    assert.equal(line("waiting", m), null);
    assert.equal(line("in_progress", m)?.late, true);
  }
});

test("DATES-8 A: a day line says what kind of day it is", () => {
  const line = (more: object, promised = "2027-01-07") => expected({ eta: null, promised, description: "Do it.", ...more }, LA)?.text;
  const shoot = { day_kind: "for", day_time: "10 AM" } as const;
  assert.equal(line(shoot), "For Thu, Jan 7 at 10 AM");
  assert.equal(line({ ...shoot, is_request: true }), "For Thu, Jan 7 at 10 AM");
  assert.equal(line({ day_kind: "for", day_time: null }), "For Thu, Jan 7");
  assert.equal(line({ day_kind: "for", day_time: "11 AM", description: 'After "Tanya called": Dolores will set up the showing on Saturday, January 2 at 11 AM.\n\nCall.' }, "2027-01-02"), "Now for Sat, Jan 2 at 11 AM");
  assert.equal(line({ day_kind: "for", day_time: "10:30 AM" }, "2026-12-22"), "Was for Tue, Dec 22");
  const sunday = { day_kind: "before", day_time: null } as const;
  assert.equal(line(sunday, "2026-12-27"), "Promised before Sun, Dec 27");
  assert.equal(line({ ...sunday, is_request: true }, "2026-12-27"), "Needed before Sun, Dec 27");
  assert.equal(line(sunday, "2026-12-20"), "Was promised before Sun, Dec 20");
  assert.equal(line({ day_kind: "by", day_time: null }), "Promised for Thu, Jan 7");
  const note = (more: object) => noteDay({ follow_up_date: "2027-01-07", ...more });
  assert.deepEqual([note(shoot), note(sunday), note({}), noteDay({ follow_up_date: null })], ["For Thu, Jan 7 at 10 AM", "Due before Thu, Jan 7", "Due Thu, Jan 7", ""]);
  assert.deepEqual([shoot, sunday, {}].map((k) => noteDay({ follow_up_date: "2027-01-07", ...k }, true)), ["Now for Thu, Jan 7 at 10 AM", "Now due before Thu, Jan 7", "Now due Thu, Jan 7"]);
});

test("G3: a suggestion was neither promised nor asked for", () => {
  assert.equal(changedSinceWords({ status: "suggested", requested_via: null }), "Changed since this was suggested");
  assert.equal(changedSinceWords({ status: "received", requested_via: "auto" }), "Changed since you promised this");
});

test("P2: a day that was moved and moved back is not new", () => {
  const line = (day_moved?: boolean) => expected({ eta: null, promised: "2026-12-25", description: "Morgan changed the day from Wednesday, December 30 to Friday, December 25.\n\nPull comps.", day_moved }, LA)?.text;
  assert.deepEqual([line(false), line(true), line()], ["Promised for Fri, Dec 25", "Now promised for Fri, Dec 25", "Now promised for Fri, Dec 25"]);
});

test("the line under a note tells its day only when the sentence does not", () => {
  const note = (more: object) => ({ section: "next_steps", statement: "Betty will send three recent sales by Wednesday, December 30.", follow_up_date: "2026-12-30", follow_up_condition: null, event_occurred_at: "2026-12-23T20:00:00Z", ...more }) as unknown as Fact;
  assert.equal(dayUnder(note({}), LA), "");
  assert.equal(dayUnder(note({ statement: "Betty will send three recent sales." }), LA), "Due Wed, Dec 30");
  assert.equal(dayUnder(note({ statement: "Betty will send three recent sales." }), LA, false, plainDate), "Due Wed, Dec 30, 2026");
  assert.equal(dayUnder(note({ follow_up_date: "2026-12-31" }), LA), "Due Thu, Dec 31");
  assert.equal(dayUnder(note({}), LA, true), "Now due Wed, Dec 30");
  assert.equal(dayUnder(note({ follow_up_condition: "the lender calls" }), LA), "Follow up on Wed, Dec 30, or sooner when the lender calls");
  assert.equal(dayUnder(note({ section: "timeline", statement: "They want to move soon." }), LA), "Follow up on Wed, Dec 30");
  assert.equal(dayUnder(note({ follow_up_date: null }), LA), "");
});

test("the short name of a time zone is the one of that moment", () => {
  assert.deepEqual([tzAbbr(LA), tzAbbr(LA, new Date("2026-07-01T12:00:00Z")), tzAbbr("Not/AZone")], ["PST", "PDT", "PST"]);
});

test("the line about a notice says what is certain, with the day once it is another one", () => {
  const says = (n: Partial<Parameters<typeof noticeWords>[0]>) => noticeWords({ kind: "question", state: "none", at: null, by: null, who: null, words: null, ...n }, "Ruth", LA);
  // va22j-4: what follows from no notice. The text is named only where there is one to copy.
  assert.equal(says({ words: "Patrick needs your answer." }), "Ruth will see this on opening Notique. If it is urgent, send a text.");
  assert.equal(says({}), "Ruth will see this on opening Notique.");
  assert.equal(says({ state: "soon" }), "Ruth gets a notice in a minute or two.");
  assert.equal(says({ state: "due" }), "Ruth gets a notice soon.");
  assert.equal(says({ state: "held", at: "2026-12-24T16:00:00Z" }), "Ruth gets a notice at 8:00 AM PST.");
  assert.equal(says({ state: "sent", by: "phone", at: at(-20 * MIN) }), "Notice sent to Ruth at 9:40 AM.");
  assert.equal(says({ state: "sent", by: "email", at: at(-20 * MIN) }), "Emailed to Ruth at 9:40 AM.");
  assert.equal(says({ state: "sent", by: "text", at: at(-24 * HOUR) }), "Texted to Ruth yesterday at 10:00 AM.");
  assert.equal(says({ state: "hand", who: "Patrick", at: at(-72 * HOUR) }), "Patrick texted Ruth Sun, Dec 20 at 10:00 AM.");
  assert.equal(says({ state: "hand", by: "email", who: "Patrick", at: at(-20 * MIN) }), "Patrick emailed Ruth at 9:40 AM.");
  assert.equal(says({ state: "opened", at: at(-5 * MIN) }), "Ruth opened this at 9:55 AM.");
});
