import assert from "node:assert/strict";
import { test } from "node:test";
import { clockWithZone } from "@/lib/client/format";
import { dropsDay } from "@/lib/client/asked";
import { names, toReader } from "@/lib/client/who";

test("e74: several people are named with commas and one and", () => {
  assert.deepEqual([names([]), names(["Ruth"]), names(["Ruth", "Sam"]), names(["Ruth", "Sam", "Nell"])], ["", "Ruth", "Ruth and Sam", "Ruth, Sam and Nell"]);
});

test("e66: a finished row says its time where the User is, whatever the clock of the browser", () => {
  assert.deepEqual([clockWithZone("2026-12-26T02:01:00Z", "America/Los_Angeles"), clockWithZone("2026-12-26T02:01:00Z", "Pacific/Honolulu")], ["6:01 PM PST", "4:01 PM HST"]);
});

test("f56: a line about the one who reads it", () => {
  const me = ["Milo Hart", "Milo"];
  assert.equal(toReader('Milo is checking "Texts with Marian" again. This request is open again.', me), 'You are checking "Texts with Marian" again. This request is open again.');
  assert.equal(toReader('Milo checked "Texts with Marian". This request is still needed.', me), 'You checked "Texts with Marian". This request is still needed.');
  for (const line of ['Joan is checking "Texts" again. This request is open again.', "Milos is here.", "You still need this."]) assert.equal(toReader(line, ["", ...me]), line);
});

test("f17: words of the User that name no day, for a note that named one", () => {
  const SAID = "2026-12-26";
  const drops = (words: string, more: Record<string, unknown> = {}, answer: Record<string, unknown> = {}) => dropsDay({ section: "timeline", statement: "The financing contingency ends Wednesday, December 30.", follow_up_date: null, answer: { text: words, question: null, at: "", not_right: "words", ...answer }, ...more } as Parameters<typeof dropsDay>[0], words, SAID);
  for (const words of ["it's on tuesday", "It ends in 3 days", "It ends December 29 or 30."]) assert.equal(drops(words), true, words);
  for (const words of ["It ends December 29.", "it's 12/29"]) assert.equal(drops(words), false, words);
  // Stored, and no day at all.
  assert.equal(drops("it's on tuesday", { statement: "The contingency ends soon.", follow_up_date: "2026-12-30" }), true);
  assert.equal(drops("it's on tuesday", { statement: "The contingency ends soon." }), false);
  // The User set or cleared the day in the box, and an answer to a question.
  for (const day of ["2026-12-29", null]) assert.equal(drops("it's on tuesday", {}, { day }), false);
  assert.equal(drops("it's on tuesday", {}, { not_right: undefined }), false);
});
