import test from "node:test";
import assert from "node:assert/strict";
import { dayAfterCorrection, dayToSave, deadlineMoved, keepWords, missingInFix, namesDay, namesOldAmount, openFix, pickFix, resumeFix, rewordedSince, saysAgain, typeFix, type Fix } from "@/lib/client/figures";

/* What the reviewers typed into the Fix box, each with its safe result. The box never writes a date nobody typed or
   tapped, and it never takes a day it is not sure of: undefined leaves Due alone, null asks her. */

const TODAY = "2026-12-24"; // a Thursday
const FRI = "2026-12-25";
const B = "Diane will send comps by Friday, December 25.";
const day = (after: string, before = B, due: string | null = FRI, today = TODAY, said = TODAY) => dayAfterCorrection({ text: before, day: due ?? "" }, after, said, today);
const comps = (when: string) => `Diane will send comps ${when}`;
const by = (text: string, to = "2026-12-30", from = FRI, today = TODAY) => deadlineMoved(text, from, to, TODAY, today);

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

const TOUR = comps("by Friday, December 25, for the tour on December 28.");

test("the same dates, or another one changed beside the due day: Due stays", () => {
  assert.equal(day(comps("by Friday, December 25, for the tour on December 29."), TOUR), undefined);
  assert.equal(day(comps("by Fri, Dec 25.")), undefined);
  assert.equal(day("Diane will send three comps by Friday, December 25."), undefined);
  assert.equal(day(comps("by Friday, December 25. They toured last Monday.")), undefined);
  assert.equal(day(comps("soon."), comps("some day."), FRI), undefined);
});

test("any other change of the dates asks her", () => {
  // The sentence never named the due day, and another day in it changed.
  assert.equal(day("Diane will send comps so Owen can close by February 5.", "Diane will send comps so Owen can close by January 29."), null);
  assert.equal(day("Send before the January 14 shoot.", "Send before the January 12 shoot.", "2027-01-10"), null);
  assert.equal(day("Send three comps by January 9.", "Send comps.", FRI), null);
  // Two days that can be due.
  assert.equal(day(comps("on December 30, for the tour on December 28."), TOUR), null);
  // One is the deadline.
  assert.equal(day(comps("by December 30, for the tour on December 28."), TOUR), "2026-12-30");
  assert.equal(day(comps("by December 28, for the tour on December 28."), TOUR), "2026-12-28");
});

test("no later than names the due day, and a date that only stays behind is not taken", () => {
  assert.equal(day(comps("no later than Wednesday, December 30.")), "2026-12-30");
  assert.equal(day(comps("later than Wednesday, December 30.")), null);
  // She deletes the deadline and the tour date is all that is left: Due is asked, the tour is not due.
  const tour = "Diane will send the brochure by Friday, December 25, for the tour on December 28.";
  assert.equal(day("Diane will send the brochure for the tour on December 28.", tour), null);
  assert.equal(day("Diane will send the brochure by Wednesday, December 30, for the tour on December 28.", tour), "2026-12-30");
});

test("DATES-7 B: the date behind by, before, until or due counts before any other", () => {
  const tour = comps("by December 25, for the tour on December 28.");
  for (const [before, due, after, want] of [
    // A4. DATES-8 C asks about the second: December 25 is still named beside the new deadline.
    [tour, FRI, comps("by December 30, not December 25."), "2026-12-30"],
    [comps("by December 25, before the closing on January 15."), FRI, comps("by December 30, after the inspection on December 25."), null],
    [tour, FRI, comps("by December 28, not December 25."), "2026-12-28"],
    ["Diane will set up the showing on December 26, instead of December 25.", "2026-12-26", "Diane will set up the showing on December 27, instead of December 26.", "2026-12-27"],
    // She changed another date.
    [tour, FRI, comps("by December 25, for the tour on December 29."), undefined],
    // K2, with one date in the old sentence.
    [B, FRI, comps("by Wednesday, December 30, not Friday, December 25."), "2026-12-30"],
    // The deadline is still the due day, whatever else goes or comes.
    [TOUR, FRI, comps("by Friday, December 25."), undefined],
    [B, FRI, comps("by Friday, December 25, not December 24."), undefined],
    [comps("on December 25, for the tour on December 28."), FRI, comps("on December 25, for the tour on December 29."), undefined],
    // The tour becomes the deadline only when she writes it behind by.
    [tour, FRI, comps("for the tour on December 28."), null],
    [tour, FRI, comps("for the tour on December 28, due December 28."), "2026-12-28"],
    // Two deadlines.
    [tour, FRI, comps("by December 30, before December 28."), null],
  ] as const) assert.equal(day(after, before, due), want, after);
  // Overdue: the due day has passed and still counts by its words.
  assert.equal(day(comps("by December 25, for the tour on January 4."), comps("by December 25, for the tour on January 3."), FRI, "2026-12-28"), undefined);
  assert.equal(day(comps("by Friday, December 25, not tomorrow."), B, FRI, "2026-12-27"), undefined);
});

test("A10: loans, beds and baths behind on name no date", () => {
  for (const [after, before] of [
    [comps("next week on 3/2 homes in Oak Park.")], [comps("next week with a write-up on 2/1 buydowns.")], ["Diane will send comps on 4/2 homes under $500,000."], ["Diane will get a quote on 3/1 ARM loans soon."],
    [comps("on 3/1-ARM loans.")], [comps("by next week on 3/2 homes in Oak Park."), comps("by December 25.")],
  ]) assert.equal(day(after, before), null, after);
  assert.equal(day(comps("by December 30 on 3/2 homes.")), "2026-12-30");
  assert.equal(day("Diane will send comps on 4/2 homes by December 25."), undefined);
  // A slash date with one of the words a date can have behind it.
  for (const when of ["by 12/30 at noon.", "on 12/30 for the tour.", "on 12/30 morning.", "by 12/30, please.", "by 12/30/2026 please.", "Wed 12/30 not Friday."]) assert.equal(day(comps(when)), "2026-12-30", when);
  // With any other word it may still be one, so she is asked.
  for (const [after, before] of [["by 12/30 please.", B], ["by 12/30 please.", comps("by 12/25 please.")], ["on 12/30 please.", comps("on 12/25 please.")], ["Wed 12/30 please.", B]]) assert.equal(day(comps(after), before), null, after);
});

test("A11: a range is asked, and never taken or replaced", () => {
  for (const when of ["by December 28-30.", "by December 28 to 30.", "by December 28 or 30.", "by December 28 & 30.", "by December 28 and the 30th.", "by 12/28-30.", "by 12/28 or 12/30.", "by December 28 or January 2."]) assert.equal(day(comps(when)), null, when);
  for (const text of [comps("by December 25 or 26."), comps("by December 25-26."), comps("by December 25 \u2013 26."), comps("by 12/25-26."), comps("by 12/25 or 26."), comps("by December 25 or January 4.")]) {
    assert.equal(by(text), null, text);
    assert.deepEqual(seen(box(text, FRI, { pick: "2026-12-30" })), [text, "2026-12-30", null]);
  }
  assert.equal(by("Diane will host showings by December 26 and 27.", "2027-01-02", "2026-12-26"), null);
  // One that was there does not ask by itself, and it does not let another date in either.
  assert.equal(day("Diane will send three comps by December 25 or 26.", comps("by December 25 or 26.")), undefined);
  assert.equal(day(comps("by December 25 or 27."), comps("by December 25 or 26.")), null);
  assert.equal(day(comps("by December 25 or 26, for the tour on December 28."), comps("by December 25 or 26."), "2026-12-26"), null);
  assert.equal(day(comps("by December 26."), comps("by December 25 or 26.")), "2026-12-26");
});

test("A15: a picked day that is not the next such date is written with its year", () => {
  assert.equal(by(B, "2027-12-30")?.text, comps("by Thursday, December 30, 2027."));
  assert.equal(by(comps("by December 25."), "2028-01-10")?.text, comps("by January 10, 2028."));
  assert.equal(by(comps("by 12/25."), "2027-12-30")?.text, comps("by 12/30/2027."));
  assert.equal(by(comps("by tomorrow."), "2027-12-30")?.text, comps("by Thursday, December 30, 2027."));
  assert.equal(by(comps("by December 25, 2026."), "2027-12-30")?.text, comps("by December 30, 2027."));
  // And read back, it is the day she picked.
  assert.deepEqual(seen(box(B, FRI, { pick: "2027-12-30" }, comps("by Thursday, December 30, 2027, at noon."))), [comps("by Thursday, December 30, 2027, at noon."), "2027-12-30", null]);
});

test("Q3: a day that was only denied can become the due day again", () => {
  assert.equal(day(comps("by Friday, December 25."), comps("by Wednesday, December 30, not Friday, December 25."), "2026-12-30"), FRI);
  assert.equal(day(comps("by Monday, January 4."), comps("by Wednesday, December 30, not Friday, December 25."), "2026-12-30"), "2027-01-04");
});

test("K4: a day behind not, after, instead of, from or than is never taken", () => {
  for (const when of ["after Monday, December 28.", "after December 28.", "not December 30.", "not by December 30.", "instead of December 30.", "a week from December 30.", "later than December 30.", "after the December 28 tour."]) assert.equal(day(comps(when)), null, when);
  // DATES-8 C: January 4 is new in the sentence as well, so she is asked.
  assert.equal(day(comps("by December 30 instead of January 4.")), null);
  assert.equal(day(comps("by December 30 instead of December 25.")), "2026-12-30");
});

test("D3: a date without a year that has just passed asks her", () => {
  assert.equal(day(comps("by January 4."), comps("by January 2."), "2027-01-02", "2027-01-05"), null);
  assert.equal(day(comps("by December 22."), comps("by December 21."), "2026-12-21"), null);
  assert.equal(day(comps("by December 22.")), null);
  assert.equal(day(comps("by 12/23.")), null);
  // With its year she means it.
  assert.equal(day(comps("by December 22, 2027.")), "2027-12-22");
});

test("D8: beds and baths, a buydown and a rating are no dates", () => {
  for (const when of ["next week, for the 3/2 in Oak Park.", "soon with a 2/1 buydown.", "next week. Owen rated it 9/10."]) assert.equal(day(comps(when)), null, when);
  // And they do not stand in the way of one.
  assert.equal(day(comps("by Wednesday, December 30, for the 3/2 in Oak Park.")), "2026-12-30");
  assert.equal(day(comps("by Friday, December 25, for the 3/2 in Oak Park.")), undefined);
  for (const when of ["by 12/30.", "on 12/30.", "before 12/30.", "until 12/30.", "due 12/30.", "Wed 12/30."]) assert.equal(day(comps(when)), "2026-12-30", when);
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

test("the deadline in the sentence follows a day picked by hand, in the form it has", () => {
  for (const [text, says, changed, to] of [
    [B, "by Wednesday, December 30", comps("by Wednesday, December 30.")],
    [comps("by Fri, Dec. 25th, 2026 at noon."), "by Sat, Jan. 2nd, 2027", comps("by Sat, Jan. 2nd, 2027 at noon."), "2027-01-02"],
    [comps("no later than 12/25."), "no later than 12/30", comps("no later than 12/30.")],
    [comps("by Friday 12/25/2026."), "by Wednesday 12/30/2026", comps("by Wednesday 12/30/2026.")],
    [comps("by tomorrow."), "by Wednesday, December 30", comps("by Wednesday, December 30.")],
    // Only that one date changes. The tour stays where it is.
    [comps("by December 25, for the tour on December 28."), "by December 30", comps("by December 30, for the tour on December 28.")],
    ["Owen's comps go out by December 25, that's Diane's plan.", "by December 30", "Owen's comps go out by December 30, that's Diane's plan."],
  ] as [string, string, string, string?][]) assert.deepEqual(by(text, to), { text: changed, says }, text);
  assert.deepEqual(deadlineMoved("Send by May 5.", "2027-05-05", "2027-06-05", TODAY, TODAY), { text: "Send by June 5.", says: "by June 5" });
});

test("A4, D9 and Q-notes: any other sentence stays", () => {
  for (const text of [
    "The seller must answer by December 25. Diane will send comps by December 25.",
    comps("by December 25, for the tour on December 25."),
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

/* The box from opening to Save: strings are typed, days are picked. */
const NOW = [TODAY, TODAY] as const;
const box = (start: string, due: string | null, ...steps: (string | { pick: string })[]): Fix =>
  steps.reduce<Fix>((fix, step) => (typeof step === "string" ? typeFix(fix, step, true, ...NOW) : pickFix(fix, step.pick, ...NOW)), openFix(start, due));
const seen = (fix: Fix) => [fix.text, fix.day, missingInFix(fix)];

test("R4: only the day changes, the sentence follows, and Save saves", () => {
  const fix = box(B, FRI, { pick: "2026-12-30" });
  assert.deepEqual(seen(fix), [comps("by Wednesday, December 30."), "2026-12-30", null]);
  assert.equal(fix.hers?.says, "by Wednesday, December 30");
  const own = keepWords(fix);
  assert.deepEqual(seen(own), [B, "2026-12-30", null]);
  assert.equal(own.hers, null);
  // Her words stay hers while the box is open.
  assert.deepEqual(seen(pickFix(own, "2026-12-31", ...NOW)), [B, "2026-12-31", null]);
});

test("passing through other days leaves no trace, and the old day brings her sentence back", () => {
  const T = comps("by tomorrow.");
  assert.deepEqual(seen(box(T, FRI, { pick: "2026-01-25" }, { pick: "0002-12-30" }, { pick: "" }, { pick: "2026-12-30" })), [comps("by Wednesday, December 30."), "2026-12-30", null]);
  assert.deepEqual(seen(box(T, FRI, { pick: "2026-12-30" }, { pick: FRI })), [T, FRI, null]);
  assert.equal(box(T, FRI, { pick: "2026-12-30" }, { pick: FRI }).hers, null);
});

test("D9: two deadlines on the old day both stay, and nothing is asked", () => {
  const TWO = "The seller must answer by December 25. Diane will send comps by December 25.";
  assert.deepEqual(seen(box(TWO, FRI, { pick: "2026-12-30" })), [TWO, "2026-12-30", null]);
});

test("the day the words moved to follows a pick as well", () => {
  assert.deepEqual(seen(box(B, FRI, comps("by Monday 1/4."), { pick: "2027-01-05" })), [comps("by Tuesday 1/5."), "2027-01-05", null]);
});

test("K5: after a pick, the sentence and the day as they are then count", () => {
  const BROCHURE = "Diane will finish the brochure by Monday, December 28.";
  // DATES-8 C: with a second new date beside it she is asked.
  assert.equal(box(BROCHURE, "2026-12-28", { pick: "2026-12-30" }, "Diane will finish the brochure by Tuesday, December 29, for the open house on Sunday, January 10.").asked, true);
  const typed = box(BROCHURE, "2026-12-28", { pick: "2026-12-30" }, "Diane will finish the brochure by Tuesday, December 29.");
  assert.deepEqual([typed.day, typed.asked, typed.base.day], ["2026-12-29", false, "2026-12-30"]);
  assert.deepEqual(seen(box(BROCHURE, "2026-12-28", { pick: "2026-12-30" }, "Diane will finish the brochure by Monday, January 4.")), ["Diane will finish the brochure by Monday, January 4.", "2027-01-04", null]);
});

test("her answer to the question stands, and her sentence with it", () => {
  const EITHER = comps("by December 25, or by December 30.");
  const asked = box(B, FRI, EITHER);
  assert.equal(asked.asked, true);
  assert.deepEqual(seen(pickFix(asked, "2026-12-30", ...NOW)), [EITHER, "2026-12-30", null]);
  assert.deepEqual(seen(pickFix(asked, "", ...NOW)), [EITHER, "", null]);
  // Taking the change back takes the question back.
  assert.deepEqual(seen(typeFix(asked, B, true, ...NOW)), [B, FRI, null]);
});

test("a note without a day never takes one from its words", () => {
  const some = typeFix(openFix(comps("soon."), null), comps("by December 30."), true, ...NOW);
  assert.deepEqual([some.day, some.asked, some.base.day], ["", true, ""]);
  assert.deepEqual(seen(typeFix(openFix(comps("soon."), null), comps("shortly."), true, ...NOW)), [comps("shortly."), "", null]);
  // A closing date in a note that has no Due field.
  assert.deepEqual(seen(typeFix(openFix("Closing is January 29.", null), "Closing is February 5.", false, ...NOW)), ["Closing is February 5.", "", null]);
});

test("a day that is not real, or outside 2000 to 2099, is refused", () => {
  for (const bad of ["0026-12-30", "1999-12-31", "2100-01-01", "2026-02-30"]) assert.deepEqual(seen(box(B, FRI, { pick: bad })), [B, bad, "Choose a date."], bad);
});

test("R6: the summary is older than a correction only when the words of a note changed", () => {
  assert.equal(rewordedSince({ statement: B, corrected_from: B }), false);
  assert.equal(rewordedSince({ statement: B }), false);
  assert.equal(rewordedSince({ statement: "Up to $485,000.", corrected_from: "Up to $480,000." }), true);
  assert.equal(rewordedSince({ statement: "Up to $485,000.", corrected_from: "Up to $480,000.", summary_newer: true }), false);
});

test("a note that names its own day needs no second line for it", () => {
  assert.equal(namesDay(B, FRI, TODAY), true);
  assert.equal(namesDay(comps("by tomorrow."), "2026-12-26", TODAY), false);
  assert.equal(namesDay(comps("by Saturday, January 2."), "2026-01-02", TODAY), false);
  assert.equal(namesDay(comps("by Friday."), FRI, TODAY), false);
});

test("P4: Changed from is left out when she says that value again", () => {
  const note = (statement: string, changed_from: string, follow_up_date: string | null = null, corrected_from: string | undefined = "Before.") => saysAgain({ statement, changed_from, follow_up_date, corrected_from });
  const WED = "Wednesday, December 30";
  assert.equal(note(comps("by Wednesday, December 30."), WED, "2026-12-30"), true);
  // Only the day went back, and only the day did not.
  assert.equal(note(comps("soon."), WED, "2026-12-30"), true);
  assert.equal(note(comps("by January 4, not December 30."), WED, "2027-01-04"), false);
  assert.equal(note("List at $519,000.", "$519K"), true);
  assert.equal(note("List at $515,000.", "$519,000"), false);
  assert.equal(note("Dana wants three bedrooms.", "Three bedrooms"), true);
  // Nobody corrected it.
  assert.equal(saysAgain({ statement: "From $519,000 to $515,000.", changed_from: "$519,000" }), false);
  assert.equal(note("List at $515,000.", ""), false);
});

test("Changed from is left out when the sentence says the older amount itself", () => {
  const says = (statement: string, changed_from: string | null) => namesOldAmount({ statement, changed_from });
  assert.equal(says("The seller will give a $2,500 credit, down from the $6,500 credit Evan first proposed.", "$6,500 credit"), true);
  assert.equal(says("Renee will list at $655,000 instead of $640K.", "$640,000"), true);
  assert.equal(says("Her ceiling is now $655,000.", "$640,000"), false);
  assert.equal(says("List at $1,249,000, not $1,225,000.", "$1,225,000 to $1,275,000"), false);
  // Only an amount is left out.
  assert.equal(says("Comps by Tuesday, December 29, moved from Monday, December 28.", "Monday, December 28"), false);
  assert.equal(says("No gift.", "a gift"), false);
  assert.equal(says("List at $655,000.", null), false);
});

test("DATES-8 C, B2: another date she writes beside the due day never takes its place", () => {
  const TOUR_9 = "Morgan will tour homes with Marcus on Saturday, January 9 at 10 AM.";
  for (const [before, due, after] of [
    [TOUR_9, "2027-01-09", `${TOUR_9} He is away until January 8.`],
    [TOUR_9, "2027-01-09", "Morgan will tour homes with Marcus on Sunday, January 10, if he is pre-approved by January 6."],
    [B, FRI, comps("on Monday, December 28. Connie is away until January 3.")],
    [B, FRI, comps("on Friday, December 25, for the listing due January 4.")],
    [comps("on Friday, December 25."), FRI, comps("on Friday, December 25, for the listing due January 4.")],
  ] as const) assert.equal(day(after, before, due), null, after);
  assert.equal(day(`${TOUR_9} He is away until next week.`, TOUR_9, "2027-01-09"), undefined);
});

test("D2: a showing moved in her words takes the day at once and can be saved", () => {
  const showing = (when: string) => `Dolores will set up a showing of 905 Glenmoor Ct for Walter on ${when}.`;
  const fix = box(showing("Tuesday, December 29 at 10:30 AM"), "2026-12-29", showing("Wednesday, December 30 at 1 PM"));
  assert.deepEqual(seen(fix), [showing("Wednesday, December 30 at 1 PM"), "2026-12-30", null]);
  assert.equal(dayToSave(fix), "2026-12-30");
  const asked = box(showing("Tuesday, December 29 at 10:30 AM"), "2026-12-29", showing("Wednesday at 1 PM"));
  assert.equal(missingInFix(asked, true), "Set the day.");
});

test("DATES-8 C, B3: a kept box does not bring back a day that has moved since", () => {
  const FIVE = "Diane will send five comps by Friday, December 25.";
  const again = (fix: Fix, now: string | null, text = B) => resumeFix(fix, text, now, true, ...NOW);
  const words = box(B, FRI, FIVE);
  assert.equal(dayToSave(words), undefined);
  const later = again(words, "2026-12-30");
  assert.deepEqual([...seen(later), later.base.day, dayToSave(later)], [FIVE, "2026-12-30", null, "2026-12-30", undefined]);
  assert.equal(dayToSave(again(words, null)), undefined);
  assert.equal(again(words, FRI), words);
  // A day she picked in the box herself is hers. So is the day she took away.
  assert.equal(dayToSave(again(box(B, FRI, { pick: "2027-01-08" }), "2026-12-30")), "2027-01-08");
  assert.equal(dayToSave(again(box(B, FRI, { pick: "" }), "2026-12-30")), null);
  // Her words named another day than the note has now, so she is asked.
  assert.equal(again(box(B, FRI, comps("by January 4.")), "2026-12-30").asked, true);
  // Saved, and the page has the new words and day already.
  const moved = box(B, FRI, comps("by January 4."));
  assert.equal(dayToSave(again(moved, "2027-01-04", comps("by January 4."))), undefined);
});

test("a weekday she writes anew with no date beside it is asked about", () => {
  // Seen live: "next week" became "by Monday", the old day stayed and nothing was asked.
  assert.equal(day("Diane will send Connie the list by Monday.", "Diane will send Connie the list next week.", "2026-12-30"), null);
  assert.equal(day("Diane will send Connie the list by Fri.", "Diane will send Connie the list next week.", "2026-12-30"), null);
  // The weekday was there before, or it has its date: as it was.
  assert.equal(day("Diane will send Connie the short list by Friday.", "Diane will send Connie the list by Friday.", "2026-12-25"), undefined);
  assert.equal(day("Diane will send Connie the short list by Wednesday, December 30.", "Diane will send Connie the list by Wednesday, December 30.", "2026-12-30"), undefined);
  // A note without a day: she is asked as well.
  assert.equal(day("Diane will send Connie the list before next Tuesday.", "Diane will send Connie the list.", null), null);
  // A weekday that is no deadline, and a date that says more, ask nothing.
  assert.equal(day("Diane will send Connie the list next week. They toured last Monday.", "Diane will send Connie the list next week.", "2026-12-30"), undefined);
  assert.equal(day("Diane will send Connie the list. They met last Sunday.", "Diane will send Connie the list.", null), undefined);
  // R13: the sentence named no date, so any weekday she writes anew may be the day.
  for (const words of ["on Monday.", "Monday."]) assert.equal(day(`Diane will send the comps ${words}`, "Diane will send the comps next week.", "2026-12-31"), null, words);
  // A8: the way it is typed on a phone.
  for (const words of ["on Sat.", "on Sun.", "on mon.", "on MONDAY."]) assert.equal(day(`Diane will send the comps ${words}`, "Diane will send the comps next week.", "2026-12-31"), null, words);
  // N11: wherever in the promise the weekday stands, and however the promise is worded.
  for (const [now, was] of [
    ["On Monday, Diane will send the comps.", "Diane will send the comps next week."],
    ["Diane is sending the comps on Monday.", "Diane is sending the comps next week."],
    ["Send the comps on Monday.", "Send the comps next week."],
    ["Diane will call Dr. Lee on Monday.", "Diane will call Dr. Lee next week."],
  ]) assert.equal(day(now, was, "2026-12-31"), null, now);
  // A weekday outside the promise moves nothing.
  assert.equal(day("Diane will send the comps next week. She closes her office on Sunday.", "Diane will send the comps next week.", "2026-12-31"), undefined);
  assert.equal(day("Diane will send the comps next week. The sun room photos come too.", "Diane will send the comps next week.", "2026-12-31"), undefined);
});
