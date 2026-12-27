import assert from "node:assert/strict";
import { test } from "node:test";
import { typedWords } from "@/lib/client/asked";
import { dayName } from "@/lib/client/format";

const note = { statement: "Dana wants to see 8 Birch Court on Saturday, January 2.", follow_up_date: "2027-01-02" };

test("hu2-09: what was typed about a note goes over whole into a place without a field for the day", () => {
  const long = "Dana wants to see 8 Birch Court on Sunday, January 3, in the morning, with her sister Paula and the inspector.";
  assert.equal(typedWords({ text: ` ${long} `, day: "2027-01-03" }, note, "2026-12-27"), long);
  assert.equal(typedWords({ text: long, day: "2027-01-02" }, note, "2026-12-27"), long);
});

test("hu2-09: a day that was only picked is not lost either", () => {
  assert.equal(typedWords({ text: note.statement, day: "2027-01-05" }, note, "2026-12-27"), dayName("2027-01-05"));
  assert.equal(typedWords({ text: "Dana wants to see it with Paula.", day: "2027-01-05" }, note, "2026-12-27"), `Dana wants to see it with Paula. ${dayName("2027-01-05")}`);
  assert.equal(typedWords({ text: note.statement, day: "" }, note, "2026-12-27"), "No day");
  assert.equal(typedWords({ text: note.statement, day: "2027-01-02" }, note, "2026-12-27"), "");
});

test("hu2-09: an emptied box holds no words to hand over", () => {
  assert.equal(typedWords({ text: " ", day: "" }, note, "2026-12-27"), "");
  assert.equal(typedWords({ text: "", day: "2027-01-02" }, note, "2026-12-27"), "");
});
