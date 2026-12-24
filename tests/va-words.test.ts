import test from "node:test";
import assert from "node:assert/strict";
import { notesIn, openGaps, promisedIn, proofOf, titleFrom } from "@/components/va/words";

const PRUITT =
  "Linda called me last night after dinner. She has a new client, Joan Pruitt, who wants a condo in Edmonds, two bedrooms and no stairs, up to $520,000. Joan can go out on Saturday, January 2. Linda wants me to make a list of four condos and send it to her by Monday. She also asked me to find out if the Harbor Pointe building allows small dogs.";

test("a long quote is cut to the sentence that carries the note", () => {
  assert.equal(proofOf(PRUITT, "Does the Harbor Pointe building allow small dogs?"), "... She also asked me to find out if the Harbor Pointe building allows small dogs.");
  assert.match(proofOf(PRUITT, "Joan can go out to see condos on Saturday, January 2.") ?? "", /Joan can go out on Saturday, January 2\./);
  assert.match(proofOf(PRUITT, "Four Edmonds condo options to be sent to Linda by Monday, December 28.") ?? "", /list of four condos/);
});

test("a short quote stands whole, and so does one that shares nothing with the note", () => {
  assert.equal(proofOf("Send it Monday. Thanks. Bye.", "Send it Monday."), null);
  assert.equal(proofOf(PRUITT, "Xylophone."), null);
});

test("the day a promise names in full", () => {
  assert.equal(promisedIn("Morgan will send Priya four homes by tomorrow, Thursday, December 24, at 5 PM.", "2026-12-23"), "2026-12-24");
  assert.equal(promisedIn("Morgan will show Priya homes on Saturday, January 2.", "2026-12-23"), "2027-01-02");
  assert.equal(promisedIn("Morgan will send it before Dec 30th.", "2026-12-23"), "2026-12-30");
  assert.equal(promisedIn("Carol will book a photographer for the January 12 shoot.", "2026-12-24"), null);
  assert.equal(promisedIn("Carol will confirm the closing moved to February 3.", "2026-12-24"), null);
  assert.equal(promisedIn("Morgan will send Ruth a pricing summary by Friday.", "2026-12-24"), null);
  assert.equal(promisedIn("Send comps by December 28 and the quote by January 4.", "2026-12-24"), null);
});

test("a ticket title from a note", () => {
  assert.equal(titleFrom("Morgan will send Ruth a pricing summary by Friday.", "Morgan"), "Send Ruth a pricing summary");
  assert.equal(titleFrom("Diane wants three recent sales near Tulsa St by tomorrow night, Thursday, December 24.", "Diane"), "Three recent sales near Tulsa St");
  assert.equal(titleFrom("Four Edmonds condo options to be sent to Linda by Monday, December 28.", "Linda"), "Four Edmonds condo options to be sent to Linda");
});

test("a line to check goes once its gap is filled", () => {
  const draft = "Hi [ADD: listing agent's name], the dues are [ADD: monthly HOA dues].";
  const gaps = ["The listing agent's name", "Monthly dues from the HOA", "Confirm the closing date (unverified)"];
  const other = "Find [ADD: prices of the four condos]. Ask [ADD: listing agent's name].";
  assert.deepEqual(openGaps(["The listing agent's name", "The four condos"], other.replace(/\[ADD: l[^\]]*\]/, "Pat"), { notes: notesIn(other), all: true }), ["The four condos"]);
  const first = { notes: notesIn(draft), all: true };
  assert.deepEqual(openGaps(gaps, draft, first), gaps);
  assert.deepEqual(openGaps(gaps, draft.replace(/\[ADD: l[^\]]*\]/, "Pat"), first), gaps.slice(1));
  assert.deepEqual(openGaps(gaps, "Hi Pat, the dues are $310.", first), gaps.slice(2));
  assert.deepEqual(openGaps(gaps, "Hi Pat, the dues are $310.", { notes: [], all: false }), gaps.slice(2));
  assert.deepEqual(openGaps(["Roof age"], "A draft with no notes.", { notes: [], all: true }), ["Roof age"]);
});
