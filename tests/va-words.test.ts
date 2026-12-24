import test from "node:test";
import assert from "node:assert/strict";
import { afterSwitch, changesUnder, dayLine, notesIn, openGaps, openListLabel, proofOf, quotesFor, summaryIsOlder, tickedRows, titleFrom } from "@/components/va/words";

const PRUITT =
  "Linda called me last night after dinner. She has a new client, Joan Pruitt, who wants a condo in Edmonds, two bedrooms and no stairs, up to $520,000. Joan can go out on Saturday, January 2. Linda wants me to make a list of four condos and send it to her by Monday. She also asked me to find out if the Harbor Pointe building allows small dogs.";

test("a long quote is cut to the sentence that carries the note", () => {
  assert.equal(proofOf(PRUITT, "Does the Harbor Pointe building allow small dogs?"), "... She also asked me to find out if the Harbor Pointe building allows small dogs.");
  assert.match(proofOf(PRUITT, "Joan can go out to see condos on Saturday, January 2.") ?? "", /Joan can go out on Saturday, January 2\./);
  assert.match(proofOf(PRUITT, "Four Edmonds condo options to be sent to Linda by Monday, December 28.") ?? "", /list of four condos/);
});

test("a sentence that only shares the client or the street with the note is left out", () => {
  const desmond = "Morgan told Desmond she will send him a net sheet by tonight. She asked me to pull the tax record for the house, today if I can. She will also book a cleaner for the January 12 open house. Desmond wants to know if the HOA allows a sign in the front yard.";
  assert.equal(proofOf(desmond, "Morgan will send Desmond a net sheet by tonight, Thursday, December 24."), "Morgan told Desmond she will send him a net sheet by tonight. ...");
  assert.equal(proofOf(desmond, "Does the HOA allow a sign in the front yard of 1188 Lowell Blvd? Desmond asked."), "... Desmond wants to know if the HOA allows a sign in the front yard.");
  const astrid = "Astrid called back about the listing. They now want to list 318 Yarrow St at $479,000, not $489,000. They do not need the house cleaners any more, her sister will do the cleaning.";
  assert.equal(proofOf(astrid, "Astrid's sister will do the cleaning at 318 Yarrow St, so the Novaks no longer need house cleaners."), "... They do not need the house cleaners any more, her sister will do the cleaning.");
});

const HOLLIS =
  "Hollis called. They can stretch to 560 if the garage fits two cars. Cancel seeing the Pearl St place Jan 2, he did not like the photos. Please set up 3 showings for Saturday Jan 2 after 1pm instead. I told him I would confirm the times by New Year's Eve. I need the comps for the Pearl St place by tomorrow night anyway.";

test("the passage stands whole when no sentence clearly carries the note", () => {
  // N5: the sentence about the photos names the same place as the one that asks for the sales.
  assert.equal(proofOf(HOLLIS, "Morgan asked for the Pearl St place comparable sales by Friday, December 25."), null);
  assert.equal(proofOf(HOLLIS, "Morgan asked for three showings on Saturday, January 2 after 1 PM to replace the Pearl St viewing."), "... Please set up 3 showings for Saturday Jan 2 after 1pm instead. ...");
  // Two sentences carry a half each: one of them alone would hide the other.
  const lot = "We walked the lot first thing. The furnace is from 1998 and has to be replaced. Nobody had the keys to the shed. The windows on the north side leak when it rains.";
  assert.equal(proofOf(lot, "The furnace has to be replaced and the north windows leak when it rains hard."), null);
});

test("a second quote that proves nothing of the note is left out", () => {
  // M7: the sentence about the moving company shared only "send" with the note.
  const first = { quote: "I promised Harriet the repair cost comparables for 412 Marlowe St by Wednesday, December 30, so she has them when the inspection contingency ends on December 30. A plumber is walking the house on Wednesday, December 30 at noon." };
  const second = { quote: 'I will also send her the name of a good moving company, but I did not say when. She wants a three bedroom house with a fenced yard. Harriet said: "I need the numbers by Wednesday, December 30".' };
  const moved = "Morgan will send Harriet the repair cost comparables for 412 Marlowe St by Tuesday, January 5, before the inspection contingency ends.";
  assert.deepEqual(quotesFor([first, second], moved), [first]);
  assert.match(proofOf(first.quote, moved) ?? "", /^I promised Harriet the repair cost comparables/);
  const asked = moved.replace("Tuesday, January 5", "Wednesday, December 30");
  assert.deepEqual(quotesFor([first, second], asked), [first, second]);
  assert.equal(proofOf(second.quote, asked), '... Harriet said: "I need the numbers by Wednesday, December 30".');
  assert.deepEqual(quotesFor([second], moved), [second]);
});

test("a short form of a street or a title does not end a sentence", () => {
  const otto = "Otto wants the roof papers of 77 Quince Ct. The seller at 9 Alder Ave. He lives with Dr. Lee near Main St. They asked about lot No. 4 as well. The kitchen and the bathroom are to be renovated before he moves in.";
  assert.equal(proofOf(otto, "Otto will renovate the kitchen and bathroom."), "... The kitchen and the bathroom are to be renovated before he moves in.");
  assert.match(proofOf(otto, "The roof papers are with the seller.") ?? "", /^Otto wants .* as well\. \.\.\.$/);
});

test("a short quote stands whole, and so does one that shares nothing with the note", () => {
  assert.equal(proofOf("Send it Monday. Thanks. Bye.", "Send it Monday."), null);
  assert.equal(proofOf(PRUITT, "Xylophone."), null);
});

test("a ticket title from a note", () => {
  assert.equal(titleFrom("Morgan will send Ruth a pricing summary by Friday.", "Morgan"), "Send Ruth a pricing summary");
  assert.equal(titleFrom("Diane wants three recent sales near Tulsa St by tomorrow night, Thursday, December 24.", "Diane"), "Three recent sales near Tulsa St");
  // K9: a long one ends at a whole word.
  const long = "Morgan will send Otto the property tax record, the HOA rules, the utility costs and the last three sales near 77 Quince Ct for his kitchenrenovation budget and the bathroom.";
  assert.equal(titleFrom(long, "Morgan"), "Send Otto the property tax record, the HOA rules, the utility costs and the last three sales near 77 Quince Ct for his kitchenrenovation");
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

test("a changed day that the first line of a ticket tells is not told again under it", () => {
  const line = "Morgan changed the day from Tuesday, December 29 to Wednesday, December 30.\n\nSend four condos.";
  const day = { before: "Morgan will send four condos by Tuesday, December 29.", statement: "Morgan will send four condos by Wednesday, December 30." };
  const price = { before: "$489,000", statement: "The list price is $479,000." };
  const both = { before: day.before, statement: "Morgan will send five condos by Wednesday, December 30." };
  assert.deepEqual(changesUnder(line, [price, day, both]), [price, both]);
  assert.deepEqual(changesUnder("Send four condos.", [day]), [day]);
});

test("K8, N4: only the rows on the screen are counted as ticked", () => {
  const rows = [{ id: "roof" }, { id: "dogs" }];
  assert.deepEqual(tickedRows(["roof", "old-price", "old-yard"], rows), ["roof"]);
  assert.deepEqual(tickedRows(["old-price"], rows), []);
});

test("R6: a summary is older than a correction only when words were corrected", () => {
  const note = { statement: "The pre-approval is $485,000.", verdict: "pending" as const };
  assert.equal(summaryIsOlder([{ ...note, corrected_from: "The pre-approval is $480,000." }]), true);
  assert.equal(summaryIsOlder([{ ...note, corrected_from: note.statement }]), false);
  assert.equal(summaryIsOlder([{ ...note, corrected_from: "The pre-approval is $480,000.", summary_newer: true }]), false);
  assert.equal(summaryIsOlder([note]), false);
});

test("N2: a day more than 180 days away carries its year", () => {
  assert.equal(dayLine("2026-01-02", "2026-12-24"), "Fri, Jan 2, 2026");
  assert.equal(dayLine("2027-01-02", "2026-12-24"), "Sat, Jan 2");
  assert.equal(dayLine("2027-01-02", "2026-06-01"), "Sat, Jan 2, 2027");
  assert.equal(dayLine("2026-12-24", "2026-12-24"), "today");
});

test("N6, N7: another User keeps the place, and a link that leaves Today says where it goes", () => {
  assert.equal(afterSwitch("project", true), "tasks");
  assert.equal(afterSwitch("project", false), "projects");
  assert.equal(afterSwitch("event", false), "queue");
  assert.equal(afterSwitch("checkin", false), "checkin");
  assert.equal(openListLabel("tasks", "Morgan"), "Open Morgan's tickets");
});
