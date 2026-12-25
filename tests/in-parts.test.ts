import assert from "node:assert/strict";
import test from "node:test";
import { inParts } from "@/lib/server/needed";

test("a long list is read in parts side by side and comes back in its order", async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `n${i}`);
  const sizes: number[] = [];
  let running = 0;
  let most = 0;
  const found = await inParts(ids, 100, async (part) => {
    sizes.push(part.length);
    most = Math.max(most, (running += 1));
    // The first part answers last.
    await new Promise((done) => setTimeout(done, part[0] === "n0" ? 20 : 1));
    running -= 1;
    return part;
  });
  assert.deepEqual(found, ids);
  assert.deepEqual(sizes, [100, 100, 50]);
  assert.equal(most, 3);
  assert.deepEqual(await inParts([], 100, async () => assert.fail("nothing to read")), []);
  await assert.rejects(inParts(ids, 100, async (part) => { if (part[0] === "n100") throw new Error("not read"); return part; }), /not read/);
});
