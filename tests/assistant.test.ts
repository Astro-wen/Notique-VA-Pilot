import assert from "node:assert/strict";
import { test } from "node:test";
import { backLine } from "@/lib/client/back";
import { correctionForTicket, correctionForUser, oneAssistant } from "@/lib/client/format";
import { namesSheKnows, vasInOrder } from "@/lib/server/assistant";
import { backOn, isHoliday, nextBusinessDayNine } from "@/lib/server/time";

const LA = "America/Los_Angeles";

test("her assistant is the VA of the earliest assignment, then the lower id, in whatever order the rows come", () => {
  const rows = [
    { va_id: "c", created_at: "2026-12-24T10:00:00.5+00:00" },
    { va_id: "b", created_at: "2026-12-24T10:00:00+00:00" },
    { va_id: "a", created_at: "2026-12-24T10:00:00+00:00" },
    { va_id: "z", created_at: "2026-11-30T17:10:00.601556+00:00" },
  ];
  for (const order of [rows, [...rows].reverse()]) assert.deepEqual(vasInOrder(order), ["z", "a", "b", "c"]);
  assert.deepEqual(vasInOrder([]), []);
  assert.deepEqual(namesSheKnows({ her: "Morgan", first: "Patrick", second: "Paolo" }, "her", "first"), { her: "Morgan", first: "Patrick" });
  assert.deepEqual(namesSheKnows({ second: "Paolo" }, "her", null), {});
});

test("a line about what another VA did loses the name, and nothing else changes", () => {
  const as = (line: string) => oneAssistant(line, "Morgan Bailey", "Patrick Reyes");
  assert.equal(as("Paolo Santos delivered the work."), "Your assistant delivered the work.");
  assert.equal(as('Paolo is checking "Texts" again. This is open again.'), 'Your assistant is checking "Texts" again. This is open again.');
  assert.equal(as("Paolo cancelled this. It was not promised."), "Your assistant cancelled this. It was not promised.");
  assert.deepEqual([as("Paolo reopened this request."), as("Patrick reopened this request.")], ["Your assistant reopened this request.", "Patrick reopened this request."]);
  for (const same of ["Patrick Reyes delivered 2 items.", "Patrick set the day to Monday, December 28.", "Morgan removed the day.", "Morgan cancelled this request.", 'Cancelled. "Paolo checked it" made this unnecessary.', "Pull comps."]) assert.equal(as(same), same);
});

test("the first line of a request another VA set the day on goes back to the ticket as it was", () => {
  const kept = "Paolo set the day to Monday, December 28.\n\nPull comps.";
  const shown = correctionForUser(oneAssistant(kept, "Morgan Bailey", "Patrick Reyes"), "Morgan Bailey");
  assert.equal(shown, "Your assistant set the day to Monday, December 28.\n\nPull comps.");
  assert.equal(correctionForTicket(shown, kept), kept);
  assert.equal(correctionForTicket(`${shown} Three.`, kept), `${kept} Three.`);
});

test("every federal holiday is skipped, also one that falls on a weekend", () => {
  const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
  for (const d of ["2027-01-01", "2027-01-18", "2027-02-15", "2026-05-25", "2026-06-19", "2026-07-03", "2026-07-04", "2027-07-05", "2026-09-07", "2026-10-12", "2026-11-11", "2028-11-10", "2026-11-26", "2026-12-25", "2027-12-31"]) assert.ok(isHoliday(day(d)), d);
  for (const d of ["2027-01-04", "2027-01-11", "2027-02-08", "2026-05-18", "2026-07-06", "2026-09-14", "2026-10-05", "2026-11-12", "2026-11-19", "2026-11-27", "2026-12-24"]) assert.ok(!isHoliday(day(d)), d);
  const next = (iso: string) => nextBusinessDayNine(new Date(iso), LA).toISOString();
  // Thanksgiving is Thursday, November 26. The Friday behind it is a working day.
  assert.equal(next("2026-11-25T20:00:00Z"), "2026-11-27T17:00:00.000Z");
  // Christmas Eve 2026 is a Thursday: Friday is Christmas Day, then the weekend.
  assert.equal(next("2026-12-22T20:00:00Z"), "2026-12-23T17:00:00.000Z");
  assert.equal(next("2026-12-24T20:00:00Z"), "2026-12-28T17:00:00.000Z");
  // Christmas 2027 is a Saturday, so the Friday is off. In 2022 it was a Sunday, so the Monday was.
  assert.equal(next("2027-12-23T20:00:00Z"), "2027-12-27T17:00:00.000Z");
  assert.equal(next("2022-12-23T20:00:00Z"), "2022-12-27T17:00:00.000Z");
  // New Year's Day 2027 is a Friday. New Year's Day 2028 is a Saturday, so the last day of 2027 is off.
  assert.equal(next("2026-12-31T20:00:00Z"), "2027-01-04T17:00:00.000Z");
  assert.equal(next("2027-12-30T20:00:00Z"), "2028-01-03T17:00:00.000Z");
});

test("the assistant is back the next working day once the day has ended, and is there until then", () => {
  const back = (iso: string, tz = LA) => backOn(new Date(iso), tz);
  // Christmas Eve 2026 is a Thursday.
  assert.equal(back("2026-12-25T00:59:00Z"), null);
  assert.equal(back("2026-12-25T01:00:00Z"), "2026-12-28");
  assert.equal(back("2026-12-25T18:00:00Z"), "2026-12-28");
  assert.equal(back("2026-12-27T18:00:00Z"), "2026-12-28");
  // Early on a working day they come in that morning.
  assert.equal(back("2026-12-28T09:00:00Z"), null);
  // Her clock decides: at the same moment the day has ended in New York and not in Los Angeles.
  assert.deepEqual([back("2026-11-25T23:00:00Z", "America/New_York"), back("2026-11-25T23:00:00Z")], ["2026-11-27", null]);
});

test("a day before the assistant is back is said, in her words for days", () => {
  const now = new Date("2026-12-25T02:00:00Z"); // Thursday evening in Los Angeles
  const line = (day: string, kind: "by" | "before" | "for" | null = null, at = now) => backLine("Patrick", day, kind, LA, at);
  assert.equal(line("2026-12-27"), "Patrick is back Monday.");
  assert.equal(line("2026-12-28"), null);
  assert.equal(line("2026-12-28", "before"), "Patrick is back Monday.");
  assert.equal(line("2026-12-29", "before"), null);
  assert.equal(line(""), null);
  assert.equal(line("2026-12-27", null, new Date("2026-12-28T02:00:00Z")), "Patrick is back tomorrow.");
  assert.equal(line("2026-12-27", null, new Date("2026-12-24T18:00:00Z")), null);
});
