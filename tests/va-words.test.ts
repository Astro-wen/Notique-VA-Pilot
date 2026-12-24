import test from "node:test";
import assert from "node:assert/strict";
import { changesUnder, notesIn, openGaps, proofOf, titleFrom } from "@/components/va/words";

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

test("a second sentence comes along when the first leaves out much of the note", () => {
  const lot = "We walked the lot first thing. The furnace is from 1998 and has to be replaced. Nobody had the keys to the shed. The windows on the north side leak when it rains.";
  assert.equal(proofOf(lot, "The furnace has to be replaced and the north windows leak when it rains hard."), "... The furnace is from 1998 and has to be replaced. ... The windows on the north side leak when it rains.");
});

test("a short quote stands whole, and so does one that shares nothing with the note", () => {
  assert.equal(proofOf("Send it Monday. Thanks. Bye.", "Send it Monday."), null);
  assert.equal(proofOf(PRUITT, "Xylophone."), null);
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

test("a changed day that the first line of a ticket tells is not told again under it", () => {
  const line = "Morgan changed the day from Tuesday, December 29 to Wednesday, December 30.\n\nSend four condos.";
  const day = { before: "Morgan will send four condos by Tuesday, December 29.", statement: "Morgan will send four condos by Wednesday, December 30." };
  const price = { before: "$489,000", statement: "The list price is $479,000." };
  const both = { before: day.before, statement: "Morgan will send five condos by Wednesday, December 30." };
  assert.deepEqual(changesUnder(line, [price, day, both]), [price, both]);
  assert.deepEqual(changesUnder("Send four condos.", [day]), [day]);
});
