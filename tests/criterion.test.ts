import assert from "node:assert/strict";
import { test } from "node:test";
import { correctedByUser, criterion, inUsersWords } from "@/components/criterion";
import type { Fact } from "@/lib/types";

const note = { section: "needs" as const, tag: "Deal breaker", statement: "No busy street.", verdict: "approved" as const };

test("a note under Criteria tells the User how firm it is, and no other note does", () => {
  for (const tag of ["Must have", "Nice to have", "Deal breaker"]) assert.equal(criterion({ ...note, tag }), tag);
  assert.equal(criterion({ ...note, tag: null }), null);
  assert.equal(criterion({ ...note, tag: "Liked" }), null);
  assert.equal(criterion({ ...note, section: "properties" }), null);
});

test("a sentence that says it itself gets no second word for it", () => {
  for (const statement of ["The home must have three bedrooms.", "A garage is Nice to have.", "Stairs are a deal breaker.", "Stairs are a dealbreaker.", "A yard is a must-have."]) assert.equal(criterion({ ...note, statement }), null);
  assert.equal(criterion({ ...note, tag: "Must have", statement: "A garage they must see." }), "Must have");
});

test("the tag of the old words does not stand beside the User's own", () => {
  const corrected = { ...note, statement: "A busy street is fine.", corrected_from: note.statement };
  assert.equal(criterion({ ...corrected, confirmed_by_user: true }), null);
  assert.deepEqual([true, false].map((confirmed_by_user) => inUsersWords({ ...corrected, confirmed_by_user })), [true, false]);
  const answer = { text: "She changed her mind.", question: null, at: "2026-12-20T10:00:00Z" };
  assert.equal(criterion({ ...note, verdict: "insufficient", answer }), null);
  assert.equal(criterion({ ...note, answer }), "Deal breaker");
  // Confirmed as it stands, only the day corrected, or checked by the VA since then.
  assert.equal(criterion({ ...note, confirmed_by_user: true }), "Deal breaker");
  assert.equal(criterion({ ...note, confirmed_by_user: true, corrected_from: note.statement }), "Deal breaker");
  assert.equal(criterion({ ...corrected, confirmed_by_user: false }), "Deal breaker");
});

test("eu3-F5: a note the User only confirmed is not one the User corrected", () => {
  const note = { statement: "The porch swing does not stay.", follow_up_date: null, confirmed_by_user: true } as Fact;
  assert.equal(correctedByUser(note), false);
  assert.equal(correctedByUser({ ...note, corrected_from: note.statement, corrected_from_day: null }), false);
  assert.equal(correctedByUser({ ...note, corrected_from: "The porch swing stays.", corrected_from_day: null }), true);
  // Only the day was moved, or taken out.
  assert.equal(correctedByUser({ ...note, follow_up_date: "2027-01-06", corrected_from: note.statement, corrected_from_day: "2027-01-05" }), true);
  assert.equal(correctedByUser({ ...note, corrected_from: note.statement, corrected_from_day: "2027-01-05" }), true);
  // A record without the day says nothing about it.
  assert.equal(correctedByUser({ ...note, follow_up_date: "2027-01-06", corrected_from: note.statement }), false);
  // The VA decided it since.
  assert.equal(correctedByUser({ ...note, confirmed_by_user: false, corrected_from: "The porch swing stays." }), false);
});
