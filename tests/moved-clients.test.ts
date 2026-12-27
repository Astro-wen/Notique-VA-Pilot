import assert from "node:assert/strict";
import { test } from "node:test";
import { withMoves } from "@/lib/client/movedClients";

const NOW = "2026-12-27T10:00:00Z";
const rows = [
  { id: "a", archived_at: null },
  { id: "b", archived_at: "2026-12-01T00:00:00Z" },
];

test("uc2j-5: a client just moved leaves the list at once, and comes back when the move fails", () => {
  assert.deepEqual(withMoves(rows, [], [{ id: "a", past: true, key: 1 }], NOW)[0], { id: "a", archived_at: NOW });
  // The move was taken off the list again.
  assert.deepEqual(withMoves(rows, [], [], NOW), rows);
  assert.equal(withMoves(rows, [], [{ id: "b", past: false, key: 1 }], NOW)[1].archived_at, null);
});

test("uc2j-5: a list asked for after the move counts, also when it says something else", () => {
  // A new request on the client brought it back meanwhile.
  assert.deepEqual(withMoves(rows, [1], [{ id: "a", past: true, key: 1 }], NOW), rows);
  // Moved and back again: the last one counts, and the first being known changes nothing.
  assert.equal(withMoves(rows, [1], [{ id: "b", past: true, key: 1 }, { id: "b", past: false, key: 2 }], NOW)[1].archived_at, null);
});
