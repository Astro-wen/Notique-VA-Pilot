import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToLeave } from "@/lib/client/asksToLeave";

test("R100: a dialog names what would be lost, and asks nothing when nothing would be", () => {
  assert.equal(asksToLeave({ words: true }), "Leave without saving? What you typed here will be lost.");
  assert.equal(asksToLeave({ file: true }), "Leave without saving? The file you chose will be lost.");
  assert.equal(asksToLeave({ words: true, file: true }), "Leave without saving? What you typed and the file you chose will be lost.");
  assert.equal(asksToLeave({}), false);
  assert.equal(asksToLeave({ words: false, file: false }), false);
});
