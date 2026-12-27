import assert from "node:assert/strict";
import { test } from "node:test";
import { asThing, expectedWork, namedAs, onlyThanks, shareOf, usedByOpening } from "@/lib/client/finished";
import { dateTime } from "@/lib/client/format";

test("c4: an email goes to the share sheet with its subject as the title, any other text as it is", () => {
  assert.deepEqual(shareOf("Subject: Lender contact\n\nHi Kim,\n\nPriya can call you.\n\nRuth"), { title: "Lender contact", text: "Hi Kim,\n\nPriya can call you.\n\nRuth" });
  assert.deepEqual(shareOf("subject:Tour at 3: bring keys\r\nHi Kim."), { title: "Tour at 3: bring keys", text: "Hi Kim." });
  // An empty subject is no title, and the line does not go out either.
  assert.deepEqual(shareOf("Subject:\n\nHi Kim."), { text: "Hi Kim." });
  // Only the first line, and only when something stands under it.
  for (const text of ["Hi Kim,\nSubject: to change, the tour is at 3.", "Subject: Lender contact", "Subject to change, the tour is at 3.\nRuth", "  Hi Kim.\n"]) assert.deepEqual(shareOf(text), { text });
});

test("c22: a file named as its request is known as such", () => {
  assert.ok(namedAs("Find the HOA dues for 118 Fern St", "Find the HOA dues for 118 Fern St"));
  assert.ok(namedAs("Find the HOA dues for 118 Fern St.pdf", "find the HOA dues for 118 Fern St."));
  // The server leaves out what a file name cannot hold, and cuts a long one.
  assert.ok(namedAs("Compare taxes  Irvine Tustin", "Compare taxes: Irvine/Tustin?"));
  const long = `Write a letter to ${"the neighbors ".repeat(10)}`;
  assert.ok(namedAs(long.slice(0, 100), long));
  assert.ok(!namedAs("Lender email", "Email Kim about the lender"));
  assert.ok(!namedAs("Find the HOA dues", "Find the HOA dues for 118 Fern St"));
  assert.ok(!namedAs("...", "?"));
});

test("c34: a time with its zone has the zone of that moment", () => {
  assert.match(dateTime("2026-07-01T16:00:00Z", "America/New_York", true), /12:00 PM EDT$/);
  assert.match(dateTime("2026-01-07T17:00:00Z", "America/New_York", true), /12:00 PM EST$/);
});

test("ub-stage-ubs-2: finished work is named as the thing, not as the order to make it", () => {
  for (const [title, thing] of [
    ["Draft the pre-photo prep email for Harold Whitcomb", "Pre-photo prep email for Harold Whitcomb"],
    ["Put together a list of stagers", "List of stagers"],
    ["Prepare an estimate of the closing costs", "Estimate of the closing costs"],
    ...["Write to the lender", "Prepare for the visit", "Draft", "Draft the", "Find two plumbers", "Draft and send the email", "Draft the email and book the room"].map((t) => [t, t]),
  ]) assert.equal(asThing(title), thing);
});

test("ub2j-4: the line under a question names the work that is expected", () => {
  assert.equal(expectedWork("Prepare the net sheet for Raymond", "Expected Mon, Dec 28, 2:00 PM"), "Net sheet for Raymond expected Mon, Dec 28, 2:00 PM");
  assert.equal(expectedWork("Draft a reply", "Was expected yesterday at 2:00 PM. For Thu, Dec 17."), "Reply was expected yesterday at 2:00 PM. For Thu, Dec 17.");
  assert.equal(expectedWork("Draft the email to the listing agent for 41 Pine Street", "Expected today at 2:00 PM"), "Email to the listing agent for 41 Pine Street expected today at 2:00 PM");
  // No thing to name, or a title with an amount or a day that may not hold any more.
  assert.equal(expectedWork("Find two plumbers", "Expected today at 2:00 PM"), "Finished work expected today at 2:00 PM");
  assert.equal(expectedWork("Prepare the net sheet at $695,000", "Expected today at 2:00 PM"), "Finished work expected today at 2:00 PM");
  for (const title of ["Prepare the paperwork for the closing tomorrow", "Create a list of open houses this weekend"]) assert.equal(expectedWork(title, "Expected today at 2:00 PM"), "Finished work expected today at 2:00 PM");
  // The day of a promise says itself whose it is.
  for (const line of ["Promised for Thu, Dec 17", "Needed by Sun, Dec 27", "Now promised for Thu, Dec 17"]) assert.equal(expectedWork("Prepare the net sheet", line), line);
});

test("eu3-F1: opened from Files, finished work counts as used only while the User has said nothing about it", () => {
  assert.equal(usedByOpening({ status: "delivered", agent_feedback: null }), true);
  for (const agent_feedback of ["not_used", "used_as_is", "edited"] as const) assert.equal(usedByOpening({ status: "delivered", agent_feedback }), false, agent_feedback);
  // Changes were asked for and the new version is here.
  assert.equal(usedByOpening({ status: "delivered", agent_feedback: "revision_requested" }), true);
  assert.equal(usedByOpening({ status: "in_progress", agent_feedback: null }), false);
});

test("eu4-F3: only a plain thank you is one, whatever else is said may ask for a change", () => {
  for (const said of ["Thank you Nora", "Thank you, very nice", "thanks!", "Thank you so much, Nora.", "OK great, thanks a lot"]) assert.ok(onlyThanks(said, "Nora"), said);
  for (const said of ["Thank you, but the day is wrong", "Thanks. Make it Monday", "Thanks, not good", "Thank you?", "Thanks, 3 PM", "Thank you Kim", "Great", "Nora", "", "Thank you for this, can you add the price"]) assert.ok(!onlyThanks(said, "Nora"), said);
  assert.ok(onlyThanks("Thank you", null) && !onlyThanks("Thank you Nora", null));
});
