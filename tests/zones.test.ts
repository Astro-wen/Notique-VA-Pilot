import test from "node:test";
import assert from "node:assert/strict";
import { otherZone, zoneName } from "@/lib/client/zones";

test("a phone on another clock is asked about by the name people use", () => {
  assert.equal(otherZone("America/Chicago", "America/Los_Angeles", 2026), "America/Los_Angeles");
  assert.equal(otherZone("America/Los_Angeles", "America/Detroit", 2026), "America/New_York");
  assert.equal(zoneName("America/New_York"), "Eastern time");
});

test("the same clock under another name asks nothing", () => {
  assert.equal(otherZone("America/New_York", "America/Detroit", 2026), null);
  assert.equal(otherZone("America/Chicago", "America/Chicago", 2026), null);
  assert.equal(otherZone("America/Chicago", undefined, 2026), null);
});

test("a phone in a zone that cannot be saved asks nothing", () => {
  assert.equal(otherZone("America/Chicago", "Europe/London", 2026), null);
  assert.equal(otherZone("America/Chicago", "Not/A_Zone", 2026), null);
});
