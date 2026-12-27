import assert from "node:assert/strict";
import { test } from "node:test";
import { criterion, inUsersWords } from "@/components/criterion";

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
