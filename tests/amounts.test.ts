import test from "node:test";
import assert from "node:assert/strict";
import { amountParts } from "@/lib/client/amounts";
import type { ChangedSince } from "@/lib/types";

const change = (before: string | null, statement: string): ChangedSince => ({ before, statement, at: "2026-12-24T18:00:00Z", checked: false, by_user: false });
/** ~old~new, as the screen shows it. */
const read = (text: string, ...changes: ChangedSince[]) => amountParts(text, changes).map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
const PRICE = change("The Whitfields want to list at $615,000.", "The Whitfields will list at $599,000.");
const LOAN = change("The loan balance is $392,000.", "The loan balance is $397,000.");

test("G3: the title and the instruction mark the older price and the older loan", () => {
  assert.equal(read("Estimate net proceeds from selling the Cholla St house at $615,000", PRICE, LOAN), "Estimate net proceeds from selling the Cholla St house at ~$615,000~$599,000");
  assert.equal(read("After a $599,000 sale. Subtract the $392,000 payoff, commissions and closing costs from $615,000.", PRICE, LOAN), "After a $599,000 sale. Subtract the ~$392,000~$397,000 payoff, commissions and closing costs from ~$615,000~$599,000.");
});

test("P1: the price of the comps request", () => {
  const fix = change("Nadia agreed to list 415 Alder Ct at $519,000.", "Nadia agreed to list 415 Alder Ct at $515,000.");
  assert.equal(read("Pull comparable sales for 415 Alder Ct at the $519,000 list price", fix), "Pull comparable sales for 415 Alder Ct at the ~$519,000~$515,000 list price");
});

test("a short older value, and the same amount in another form", () => {
  assert.equal(read("Homes up to $900K, not $900.", change("$900,000", "Dana can pay $950,000.")), "Homes up to ~$900K~$950,000, not $900.");
  assert.equal(read("Homes near $1,200,000", change("$1.2 million", "Up to $1.3 million.")), "Homes near ~$1,200,000~$1.3 million");
});

test("a match that is not certain marks nothing", () => {
  const same = (text: string, ...changes: ChangedSince[]) => assert.equal(read(text, ...changes), text);
  // Two amounts differ, or none.
  same("Loan sheet at $480,000 with $60,000 down", change("Up to $480,000 with $60,000 down.", "Up to $500,000 with $80,000 down."));
  same("List at $615,000", change("The price is $615,000.", "The price is not settled."));
  same("List at $615,000", change(null, "The price is $599,000."));
  same("List at $615,000", change("The closing is January 8.", "The closing is January 15."));
  // The same older amount in two changes.
  same("The $500,000 offer", change("The offer on 14 Elm St is $500,000.", "The offer on 14 Elm St is $510,000."), change("The list price is $500,000.", "The list price is $490,000."));
  same("The $500,000 offer", change("The offer on 14 Elm St is $500,000.", "The offer on 14 Elm St is $510,000."), change("Owen's budget is $450,000.", "Owen's budget is $500,000."));
  // It already says both.
  same("The price went from $615,000 to $599,000.", PRICE);
  same("$6,150,000 and $615", PRICE);
  same("", PRICE);
  assert.deepEqual(amountParts("List at $615,000", undefined), [{ text: "List at $615,000" }]);
});

test("only the one amount that differs is taken from a sentence with two", () => {
  assert.equal(read("Net sheet: $615,000 less $392,000", change("List at $615,000 with a $392,000 payoff.", "List at $599,000 with a $392,000 payoff.")), "Net sheet: ~$615,000~$599,000 less $392,000");
});
