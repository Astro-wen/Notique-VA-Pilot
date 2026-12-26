import test from "node:test";
import assert from "node:assert/strict";
import { changedFrom, figureParts, hasFigures, withoutRepeats } from "@/lib/client/figures";
import { datesInText, namesMore } from "@/lib/server/worklist";
import { daysNamed } from "@/components/va/words";

const found = (text: string) => figureParts(text).filter((p) => p.figure).map((p) => p.text);
const left = (statements: string[], keep: string[] = []) => withoutRepeats(statements.map((statement) => ({ statement })), (n) => keep.includes(n.statement)).map((n) => n.statement);

test("soft dates count as dates", () => {
  assert.deepEqual(found("They want to be moved in by the end of June."), ["end of June"]);
  assert.deepEqual(found("Carol hopes to be settled by spring."), ["by spring"]);
  assert.deepEqual(found("The lease ends in early January, or mid March 2027 at the latest."), ["early January", "mid March 2027"]);
  assert.deepEqual(found("Dana moves in with her sister in February."), ["in February"]);
  assert.deepEqual(found("She decides at the end of the month."), ["end of the month"]);
});

test("a day behind the month stays with it, and a season alone is not a date", () => {
  assert.deepEqual(found("Send it by June 12, or late June 20."), ["June 12", "June 20"]);
  assert.equal(hasFigures("The garden is full of spring flowers."), false);
});

test("a note that repeats the figures above it is left out", () => {
  assert.deepEqual(left(["List at $1,249,000.", "The price is $1,249,000 for now.", "$1,249,000 or $1.2 million?"]), ["List at $1,249,000.", "$1,249,000 or $1.2 million?"]);
  assert.deepEqual(left(["Offer $758,000.", "Up to $758K."]), ["Offer $758,000."]);
  assert.deepEqual(left(["Offers are due Monday, December 28 at noon.", "Decide by Dec 28.", "Be ready Monday."]), ["Offers are due Monday, December 28 at noon."]);
});

test("a note that adds something stays, and so does one without figures", () => {
  assert.equal(left(["Offers are due December 28.", "Offers are due December 28 at noon."]).length, 2);
  assert.equal(left(["Close by January 29.", "Close by January 29, 2027."]).length, 2);
  assert.equal(left(["Send the list.", "Call the lender."]).length, 2);
});

test("a note the User corrected is never left out", () => {
  assert.equal(left(["Offer $758,000.", "The cap is $758,000."], ["The cap is $758,000."]).length, 2);
});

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

test("K7: a promise, a request or a note with a day is never a repeat", () => {
  const notes = [
    { statement: "The inspection contingency ends December 30.", section: "timeline", follow_up_date: null },
    { statement: "Morgan will send comparables by December 30.", section: "next_steps", follow_up_date: "2026-12-30" },
    { statement: "Morgan asked for the tax record by December 30.", section: "next_steps", follow_up_date: null },
    { statement: "Decide on the roof by December 30.", section: "questions", follow_up_date: "2026-12-30" },
    { statement: "The contingency runs to December 30.", section: "timeline", follow_up_date: null },
  ];
  assert.deepEqual(withoutRepeats(notes, () => false), notes.slice(0, 4));
});

test("sw2-5: a client called June and a house number are no date, on the screen and on the server", () => {
  const note = "Ruth will show June 27 Harbor Ln on Saturday, January 2 at 11 AM.";
  assert.deepEqual(found(note), ["Saturday, January 2 at 11 AM"]);
  assert.deepEqual([datesInText(note, { year: 2026, month: 12, day: 25 }).length, namesMore(note), daysNamed(note, "2026-12-25")], [1, false, ["2027-01-02"]]);
  // Behind a weekday it is one, and so it is where no street follows.
  assert.deepEqual(found("Main St closes Monday, December 28. Send June 5 homes by June 27, or on Dec 28 at Harbor Ln."), ["Monday, December 28", "June 5", "June 27", "Dec 28"]);
  assert.deepEqual(found("On Monday, December 28 Main St closes."), ["Monday, December 28"]);
});

test("f20: an amount typed without its sign is a figure in a sentence about money, as it was typed", () => {
  assert.deepEqual(found("Their top budget is 640,000."), ["640,000"]);
  assert.deepEqual(found("They sold for 1,250,000, and her sister will pay 20,000 of it."), ["1,250,000", "20,000"]);
  for (const text of ["The house has 2,400 square feet and is priced to sell.", "They offer on a 12,000 sq ft lot.", "The price is fair for a 12,000-square-foot lot.", "45,000 people live there and rents are low.", "She walks about 15,000 steps at no cost.", "A lot of 10,000 to 12,000 square feet at that price.", "The fee is 9,500.", "The offer stands. The town has 45,000."]) assert.equal(hasFigures(text), false, text);
  assert.deepEqual(left(["Their top budget is $640,000.", "The budget is 640,000."]), ["Their top budget is $640,000."]);
});

test("j27: the line under a note that changed names the older day without by, on or before", () => {
  for (const was of ["by Thursday, December 31", "on Thursday, December 31", "Before Thursday, December 31", "on or before Thursday, December 31", "Thursday, December 31"]) assert.equal(changedFrom(was), "Changed from Thursday, December 31");
  assert.equal(changedFrom("$900,000"), "Changed from $900,000");
  assert.equal(changedFrom("before the open house"), "Changed from before the open house");
  assert.equal(changedFrom("One bath"), "Changed from One bath");
});
