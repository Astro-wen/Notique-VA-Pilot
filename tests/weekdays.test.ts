import assert from "node:assert/strict";
import { test } from "node:test";
import { wrongWeekdays } from "@/lib/client/weekdays";

// A weekday beside a date that falls on another weekday, in a text that goes to a client.
const TODAY = "2026-12-25";
const wrong = (text: string, today = TODAY) => wrongWeekdays(text, today).map((w) => `${w.said}: ${w.is}`);

test("a weekday that does not fit its date is told with the calendar of the year it speaks of", () => {
  assert.deepEqual(wrong("See you Mon, Jan 5 at 10."), ["Mon, Jan 5: January 5, 2027 is a Tuesday. In 2026 it was a Monday"]);
  assert.deepEqual(wrong("Closing is on Thursday, January 28, 2027."), []);
  assert.deepEqual(wrong("Closing is on Friday, January 28, 2027."), ["Friday, January 28, 2027: January 28, 2027 is a Thursday"]);
  assert.deepEqual(wrong("Closing is on Friday, January 28, 2027 at 2:00 PM."), ["Friday, January 28, 2027: January 28, 2027 is a Thursday"]);
  assert.deepEqual(wrong("Friday, January 28, 2027: closing at the title office"), ["Friday, January 28, 2027: January 28, 2027 is a Thursday"]);
  assert.deepEqual(wrong("Due Tuesday December 31st."), ["Tuesday December 31st: December 31, 2026 is a Thursday"]);
  assert.deepEqual(wrong("See you Tues. Dec. 28 at 10."), ["Tues. Dec. 28: December 28, 2026 is a Monday. In 2027 it is a Tuesday"]);
  assert.deepEqual(wrong("Wednesday, January 4 2:00 PM at the house."), ["Wednesday, January 4: January 4, 2027 is a Monday"]);
  assert.deepEqual(wrong("The inspection on Wednesday, January 4 is at 10 AM."), ["Wednesday, January 4: January 4, 2027 is a Monday"]);
  assert.deepEqual(wrong("Sunday, January 9: open house, 1 to 3 PM"), ["Sunday, January 9: January 9, 2027 is a Saturday. In 2028 it is a Sunday"]);
  assert.deepEqual(wrong("It sold on Saturday, January 9, 2026."), ["Saturday, January 9, 2026: January 9, 2026 was a Friday"]);
  // The same wrong day twice is one point.
  assert.equal(wrong("Monday, December 25 at noon. Again: Monday, December 25.").length, 1);
});

test("a weekday of the year before is told as that, because the text may mean either year", () => {
  // The slips the small model made: each fits the calendar of the year before.
  assert.deepEqual(wrong("Search period: June 25 to Thursday, December 25."), ["Thursday, December 25: December 25, 2026 is a Friday. In 2025 it was a Thursday"]);
  assert.deepEqual(wrong("Send them to Teresa by Friday, January 2.", "2026-12-24"), ["Friday, January 2: January 2, 2027 is a Saturday. In 2026 it was a Friday"]);
  // Thirteen months back: nothing in the three years fits a Saturday but 2025.
  assert.deepEqual(wrong("6120 Dover Street sold for $612,000 on Saturday, November 1.", "2026-12-24"), ["Saturday, November 1: November 1, 2026 was a Sunday. In 2025 it was a Saturday"]);
  assert.deepEqual(wrong("Your lease ends Friday, January 14."), ["Friday, January 14: January 14, 2027 is a Thursday. In 2028 it is a Friday"]);
  assert.deepEqual(wrong("It sold on Friday, June 6."), ["Friday, June 6: June 6, 2026 was a Saturday. In 2025 it was a Friday"]);
});

test("a weekday that fits, a date without a weekday and words that are no date say nothing", () => {
  for (const text of [
    "The list goes to Friday, December 25.",
    "See you Tue, Jan 5 at 10.",
    "Closing is on Saturday, January 29, 2028.",
    "The inspection is on December 28.",
    "We meet Monday. December 30 is the deadline for the lender.",
    "Call on Friday, then send it by January 4.",
    "Monday, February 30 is no date.",
    "The house at Saturday, March 14:30 was a typo.",
    "We can meet on Monday.\nDecember 30 works for the lender.",
    "See you Mon. Dec 28 at 10.",
    "On Monday, may 5 people come?",
    "Friday\nDecember 26",
    "Monday, January 4 2:00 PM at the house.",
    "Thus, January 4 is the last day to respond.",
    "If you cannot do Saturday, January 4 also works.",
    "If you cannot do Saturday, January 4 is also open.",
    "If the appraisal is back by Friday, January 4 stays the closing date.",
    "We meet Mon. Dec 30 is the deadline.",
  ]) assert.deepEqual(wrong(text), [], text);
});

test("the date behind a list of weekdays belongs to the first of them", () => {
  for (const text of [
    "Open house Saturday and Sunday, January 9 and 10, 1 to 3 PM.",
    "Open house Sat-Sun, Jan 9-10",
    "Saturday and Sunday, January 9-10, 2027",
    "Showings run Monday through Friday, January 4-8.",
    "Monday through Friday, December 28 to January 1",
    "The office is closed Thursday and Friday, December 31 and January 1.",
    "Monday, Tuesday and Wednesday, January 4, 5 and 6",
    "Friday or Saturday, January 1 or 2",
    "Saturday afternoon and Sunday, January 9 and 10",
    "The office is closed from Thursday afternoon through Sunday, December 31 to January 3.",
    "Open Saturday 1-3 and Sunday, January 9 and 10",
    "Open house Saturday 1 to 3 p.m. and Sunday, January 9 and 10.",
    "Can you do Tuesday at 10:30 a.m. or Wednesday, January 5 or 6?",
    "Saturday and\nSunday, January 9 and 10",
    "from Thursday night until Sunday, January 7 until January 10",
    "Open houses every Saturday, January 1 to March 31.",
    // The weekday behind its date.
    "Tour days: Jan 4 Mon, Jan 6 Wed, Jan 8 Fri",
    "January 9, Saturday, January 10, Sunday",
    "Dec 26 Sat, Dec 27 Sun, Dec 28 Mon",
  ]) assert.deepEqual(wrong(text), [], text);
  // Two dates, each with its own weekday.
  assert.deepEqual(wrong("From Monday, December 28 to Wednesday, January 1."), ["Wednesday, January 1: January 1, 2027 is a Friday"]);
  assert.deepEqual(wrong("Saturday, January 9, 3 PM and Monday, January 10"), ["Monday, January 10: January 10, 2027 is a Sunday. In 2028 it is a Monday"]);
});

test("a number behind the date that may be a house or a count leaves a doubt, and nothing is said", () => {
  for (const text of [
    // January 9, 2027 is a Saturday. 2026 was a Friday.
    "Open house Saturday, January 9, 2026 Elm Street.",
    "Open house Sunday, January 9, 2026 Elm Street.",
    "Saturday, January 9, 2015 Broadway at 10 AM",
    "Saturday, January 9, 2026 Martin Luther King Jr Blvd",
    "On Saturday, January 9, 2000 postcards go out",
    "Saturday, January 9, 2000 to 2500 postcards go out",
    "Saturday, January 9, 2015 is vacant so go any time",
    "Friday, December 25, 2030 hours",
    "Please send me by Monday, January 11, 2025 and 2026 tax returns.",
    "Saturday, January 9, 2026-2030 Elm St",
    "On Friday, June 27 Harbor Ln gets a new sign.",
  ]) assert.deepEqual(wrong(text), [], text);
  // A year at the end of a line or before a colon is a year: each of these is right for the year written.
  for (const text of ["Sold Friday, January 9, 2026\nMaple Ave, 3 beds", "Friday, January 9, 2026\n\nDear Dr. Chen,", "Closing: Friday, January 28, 2028\nElm Court", "Friday, January 9, 2026: sold for $612,000", "Lease end date: Friday, January 14, 2028: no renewal option"])
    assert.deepEqual(wrong(text), [], text);
  assert.deepEqual(wrong("Sold Thursday, January 9, 2026\nMaple Ave, 3 beds"), ["Thursday, January 9, 2026: January 9, 2026 was a Friday"]);
});

test("a year that stands once, nearby, counts for the dates around it", () => {
  for (const text of [
    "Open houses were held Saturday, January 10 and Sunday, January 11, 2026.",
    "Sales from Friday, January 9 through Friday, January 16, 2026",
    "Friday, January 9 to 11, 2026",
    "The lease runs Friday, January 14 to Sunday, January 16, 2028",
    "Sales in January 2026: Friday, January 9 and Friday, January 16",
  ]) assert.deepEqual(wrong(text), [], text);
});

test("without a year the date near today counts, and one that fits in either year says nothing", () => {
  // In July, December 25 of last year (a Thursday) and of this year (a Friday) are both near.
  assert.deepEqual(wrong("Thursday, December 25", "2026-07-01"), []);
  assert.deepEqual(wrong("Friday, December 25", "2026-07-01"), []);
  assert.deepEqual(wrong("Monday, December 25", "2026-07-01"), ["Monday, December 25: December 25, 2026 is a Friday"]);
  // In January the date just past is last year's.
  assert.deepEqual(wrong("Thursday, December 31", "2027-01-04"), []);
  assert.deepEqual(wrong("Friday, December 31", "2027-01-04"), ["Friday, December 31: December 31, 2026 was a Thursday. In 2027 it is a Friday"]);
});

test("a sale of almost a year ago is told without its year", () => {
  // January 10, 2026 was a Saturday, 349 days back. January 10, 2027 is a Sunday.
  for (const text of [
    "6120 Dover Street sold on Saturday, January 10.",
    "6120 Dover Street sold for $612,000 on Saturday, January 10.",
    "The sale closed for $505,000 on Friday, January 16.",
    "Listed Saturday, January 10 at $500,000.",
    "Sale date: Friday, January 16",
    "Last sale: Saturday, January 10",
    "Saturday, January 10: sold for $612,000",
  ]) assert.deepEqual(wrong(text), [], text);
  // What is still to come is told, with both years.
  assert.deepEqual(wrong("The open house is on Saturday, January 10."), ["Saturday, January 10: January 10, 2027 is a Sunday. In 2026 it was a Saturday"]);
  // A past word in another clause says nothing about this day.
  assert.deepEqual(wrong("It sold fast.\nSee you Saturday, January 10."), ["Saturday, January 10: January 10, 2027 is a Sunday. In 2026 it was a Saturday"]);
  assert.deepEqual(wrong("The house sold, so we meet Saturday, January 10."), ["Saturday, January 10: January 10, 2027 is a Sunday. In 2026 it was a Saturday"]);
});
