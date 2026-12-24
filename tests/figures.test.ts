import test from "node:test";
import assert from "node:assert/strict";
import { figureParts, hasFigures } from "@/lib/client/figures";

const found = (text: string) => figureParts(text).filter((p) => p.figure).map((p) => p.text);

test("money, with and without a word after it", () => {
  assert.deepEqual(found("The plan is to offer $758,000 with an escalation clause that beats other offers by $3,000 up to a cap, with $25,000 in earnest money."), ["$758,000", "$3,000", "$25,000"]);
  assert.deepEqual(found("About $1.2 million, or $550 for the scope."), ["$1.2 million", "$550"]);
});

test("dates with a weekday, a year or a time stay in one piece", () => {
  assert.deepEqual(found("Offers are due Monday, December 28 at noon and the seller decides that evening."), ["Monday, December 28 at noon"]);
  assert.deepEqual(found("Closing by January 29, 2027, the date the seller wants."), ["January 29, 2027"]);
  assert.deepEqual(found("Showings: 31 Alder Court at 10:30 AM and 9 Birchfield Row at 11:45 AM."), ["10:30 AM", "11:45 AM"]);
  assert.deepEqual(found("The bedroom was quiet at 7 am on Saturday."), ["7 am", "Saturday"]);
});

test("percentages and years", () => {
  assert.deepEqual(found("The rate falls to 6.25% or lower."), ["6.25%"]);
  assert.deepEqual(found("Her husband Tom died in spring 2024. The roof was done in 2021."), ["2024", "2021"]);
});

test("street numbers, counts and the word may are left alone", () => {
  assert.equal(hasFigures("Dana will make an offer on 13207 NE 129th Pl."), false);
  assert.equal(hasFigures("Is the house 58 Tamarack Lane or 2026 NE 47th Pl?"), false);
  assert.equal(hasFigures("He lives at 2010 Maple Street."), false);
  assert.equal(hasFigures("Susan may have her own lawyer review it."), false);
  assert.equal(hasFigures("Offer the seller up to five days of free rent back."), false);
  assert.equal(hasFigures("Evan would accept a 5,000 square foot lot."), false);
});

test("the pieces put back together are the note", () => {
  const note = "Jarvis will book a pre-inspection at 13207 NE 129th Pl for Saturday, December 26, about $550.";
  assert.equal(figureParts(note).map((p) => p.text).join(""), note);
  assert.deepEqual(found(note), ["Saturday, December 26", "$550"]);
});
