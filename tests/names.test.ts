import assert from "node:assert/strict";
import { test } from "node:test";
import { clockWithZone } from "@/lib/client/format";
import { names } from "@/lib/client/who";

test("e74: several people are named with commas and one and", () => {
  assert.deepEqual([names([]), names(["Ruth"]), names(["Ruth", "Sam"]), names(["Ruth", "Sam", "Nell"])], ["", "Ruth", "Ruth and Sam", "Ruth, Sam and Nell"]);
});

test("e66: a finished row says its time where the User is, whatever the clock of the browser", () => {
  assert.deepEqual([clockWithZone("2026-12-26T02:01:00Z", "America/Los_Angeles"), clockWithZone("2026-12-26T02:01:00Z", "Pacific/Honolulu")], ["6:01 PM PST", "4:01 PM HST"]);
});
