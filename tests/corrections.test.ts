import test from "node:test";
import assert from "node:assert/strict";
import { dayAfterCorrection, deadlineIn, namesDay } from "@/lib/client/figures";

/* What the reviewers typed into the Fix box, each with its safe result. The box never writes a date nobody typed or
   tapped, and it never takes a day it is not sure of: undefined leaves Due alone, null asks her. */

const TODAY = "2026-12-24"; // a Thursday
const FRI = "2026-12-25";
const B = "Diane will send comps by Friday, December 25.";
const day = (after: string, before = B, due: string | null = FRI, today = TODAY, said = TODAY) => dayAfterCorrection(before, after, due, said, today);
const comps = (when: string) => `Diane will send comps ${when}`;
const by = (text: string, to = "2026-12-30", from: (string | null)[] = [FRI], today = TODAY) => deadlineIn(text, from, to, TODAY, today);

test("one full date in place of the due one moves Due", () => {
  for (const [when, want] of [
    ["by Wednesday, December 30.", "2026-12-30"],
    ["by wed, dec 30th.", "2026-12-30"],
    ["by Dec. 30th at noon.", "2026-12-30"],
    ["by December 30, 2026.", "2026-12-30"],
    ["by 12/30.", "2026-12-30"],
    ["by 12/30/2026.", "2026-12-30"],
    ["by January 5.", "2027-01-05"],
    ["on December 30, before noon.", "2026-12-30"],
    // A1: a weekday and a number are one date, read from the number.
    ["by Monday 1/4.", "2027-01-04"],
    ["by Monday, 1/4/2027.", "2027-01-04"],
    ["by Mon 1/4/27.", "2027-01-04"],
    ["by Friday 1/8.", "2027-01-08"],
    ["by Mon 12/28.", "2026-12-28"],
    ["before December 30. Dana tours in January.", "2026-12-30"],
  ] as const) assert.equal(day(comps(when)), want, when);
});

test("today, tonight and tomorrow count from today, not from the conversation", () => {
  assert.equal(day(comps("today.")), TODAY);
  assert.equal(day(comps("by tonight at 9.")), TODAY);
  assert.equal(day(comps("by midnight tonight.")), TODAY);
  // Tomorrow is the 25th, the day it was due already.
  assert.equal(day(comps("by tomorrow.")), undefined);
  assert.equal(day(comps("tomorrow.")), undefined);
  assert.equal(day(comps("tomorrow."), B, FRI, "2026-12-27"), "2026-12-28");
  assert.equal(day(comps("tomorrow morning, before Saturday."), comps("by Monday, December 28."), "2026-12-28"), FRI);
  // Said on Thursday, looked at on Saturday.
  assert.equal(day(comps("by December 30."), comps("by tomorrow."), FRI, "2026-12-26"), "2026-12-30");
  assert.equal(day("Diane will send three comps by tomorrow.", comps("by tomorrow."), FRI, "2026-12-26"), undefined);
});

test("words that are not read ask her for the day", () => {
  for (const when of [
    "by next Tuesday.", "by Tuesday.", "by tues", "by this Friday.", "by Friday.", "by Friday week.", "after Monday.", "by the 30th.",
    "by Monday the 4th.", "by Tuesday the 5th at noon.", "this afternoon.", "in two weeks.", "by the end of January.", "soon.", "with today's prices.",
  ]) assert.equal(day(comps(when)), null, when);
  // A9: typed on that Friday, for a promise due Monday.
  for (const when of ["by this Friday.", "by Friday."]) assert.equal(day(comps(when), comps("by Monday, December 28."), "2026-12-28", FRI), null, when);
  assert.equal(day("Sign next Wednesday at 2 p.m.", "Sign Tuesday, December 29 at 2 p.m.", "2026-12-29"), null);
});

test("two dates, a wrong weekday, a day that does not exist or one that is past ask her too", () => {
  for (const when of [
    "by December 30 or January 4.", "by Monday, December 30.", "by Thursday 1/4.", "by February 30.", "by December 5, 2026.", "by 12/1/2026.", "by Monday, December 25.",
  ]) assert.equal(day(comps(when)), null, when);
  assert.equal(day(comps("by December 30, December 30 at the latest.")), "2026-12-30");
});

test("while the due day is still named, or never was, Due stays", () => {
  const TOUR = comps("by Friday, December 25, for the tour on December 28.");
  assert.equal(day(comps("by Friday, December 25, for the tour on December 29."), TOUR), undefined);
  assert.equal(day(comps("by Fri, Dec 25.")), undefined);
  assert.equal(day("Diane will send three comps by Friday, December 25."), undefined);
  assert.equal(day(comps("by Friday, December 25. They toured last Monday.")), undefined);
  assert.equal(day(comps("by Friday, December 25, not tomorrow.")), undefined);
  // Both days are named. Nothing moves by itself, and Due says which one counts.
  assert.equal(day(comps("by Wednesday, December 30, not Friday, December 25.")), undefined);
  // A6 and N2: the day of a closing, a sale or a shoot is not the due day.
  assert.equal(day("Diane will send comps so Owen can close by February 5.", "Diane will send comps so Owen can close by January 29."), undefined);
  assert.equal(day("Diane will send comps for homes that sold by December 5.", "Diane will send comps for homes that sold by December 1.", "2026-12-28"), undefined);
  assert.equal(day("Send before the January 14 shoot.", "Send before the January 12 shoot.", "2027-01-10"), undefined);
  assert.equal(day("Send three comps by January 9.", "Send comps.", FRI), undefined);
  // The date that took its place stood there before, for the tour.
  assert.equal(day(comps("by December 28, for the tour on December 28."), TOUR), null);
});

test("a note without a day never gets one from its words", () => {
  for (const when of ["by Monday 1/4.", "by tomorrow.", "about the closing on January 29.", "that sold on December 1.", "after the tour on Friday."]) assert.equal(day(comps(when), comps("."), null), undefined, when);
  // Q2: the photographer comes on the 9th. The cleaners are needed before that.
  assert.equal(day("Find two cleaners before the photographer comes on January 9.", "Find two cleaners before the photographer comes on January 8.", null), undefined);
});

test("Q3: a day that was only denied can become the due day again", () => {
  assert.equal(day(comps("by Friday, December 25."), comps("by Wednesday, December 30, not Friday, December 25."), "2026-12-30"), null);
  assert.equal(day(comps("by Monday, January 4."), comps("by Wednesday, December 30, not Friday, December 25."), "2026-12-30"), "2027-01-04");
});

test("a date saved with the wrong weekday or year still counts as the due day", () => {
  assert.equal(day(comps("by Saturday, January 9."), comps("by Friday, January 2."), "2027-01-02"), "2027-01-09");
  assert.equal(day(comps("by Saturday, January 9."), comps("by Saturday, January 2."), "2026-01-02"), "2027-01-09");
  // Overdue, and only the words around the date change.
  assert.equal(day("Diane will send three comps by December 25.", comps("by December 25."), FRI, "2026-12-28"), undefined);
});

test("numbers that are no dates", () => {
  for (const what of ["3/4 acre lots", "homes with 2 1/2 baths", "1/2 bath homes", "24/7 support", "a list Dana may 5 times refuse"]) assert.equal(day(`Diane will send ${what} by December 30.`), "2026-12-30", what);
  assert.equal(day("Diane will send May 5 comps by hand."), "2027-05-05");
});

test("Due changed by hand offers to change the date behind by, in the form it has", () => {
  for (const [text, says, changed, to] of [
    [B, "by Friday, December 25", comps("by Wednesday, December 30.")],
    [comps("by Fri, Dec. 25th, 2026 at noon."), "by Fri, Dec. 25th, 2026", comps("by Sat, Jan. 2nd, 2027 at noon."), "2027-01-02"],
    [comps("no later than 12/25."), "no later than 12/25", comps("no later than 12/30.")],
    [comps("by Friday 12/25/2026."), "by Friday 12/25/2026", comps("by Wednesday 12/30/2026.")],
    [comps("by tomorrow."), "by tomorrow", comps("by Wednesday, December 30.")],
    // Only that one date changes. The tour stays where it is.
    [comps("by December 25, for the tour on December 25."), "by December 25", comps("by December 30, for the tour on December 25.")],
    ["Owen's comps go out by December 25, that's Diane's plan.", "by December 25", "Owen's comps go out by December 30, that's Diane's plan."],
  ] as [string, string, string, string?][]) assert.deepEqual(by(text, to), { says, changed }, text);
  assert.deepEqual(deadlineIn("Send by May 5.", ["2027-05-05"], "2027-06-05", TODAY, TODAY), { says: "by May 5", changed: "Send by June 5." });
});

test("A4 and Q-notes: any other date stays, and nothing is asked", () => {
  for (const text of [
    comps("for the tour on Friday, December 25."),
    "Diane will send the counter before the offer expires on Friday, December 25.",
    "Diane will send the offer Owen signed December 25.",
    comps("for Friday's open house."),
    'Owen said "by Friday, December 25" is fine.',
    "Owen said “send it by Friday, December 25”.",
    "Owen said 'I'll need it by Friday, December 25' to Diane.",
    comps("before the January 12 shoot."),
    comps("by Friday."),
    comps("by December 28."),
    comps("by Wednesday, December 30."),
    comps("soon."),
  ]) assert.equal(by(text), null, text);
});

test("the day the words moved to is asked about as well when she then picks another", () => {
  assert.deepEqual(by(comps("by Monday 1/4."), "2027-01-05", [FRI, "2027-01-04"]), { says: "by Monday 1/4", changed: comps("by Tuesday 1/5.") });
});

test("a note that names its own day needs no second line for it", () => {
  assert.equal(namesDay(B, FRI, TODAY), true);
  assert.equal(namesDay(comps("by tomorrow."), "2026-12-26", TODAY), false);
  assert.equal(namesDay(comps("by Saturday, January 2."), "2026-01-02", TODAY), false);
  assert.equal(namesDay(comps("by Friday."), FRI, TODAY), false);
});
