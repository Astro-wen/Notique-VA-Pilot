import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { readRequestDraft, writeRequestDraft } from "@/lib/client/requestDraft";
import { sameTry } from "@/lib/client/tries";

const kept = new Map<string, string>();
Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } } });
beforeEach(() => kept.clear());

const typed = { pid: "none", title: "Order the sign", description: "Two of them", needed: "2026-12-30", hour: "15:00" };

test("hu-05: what was typed in New request comes back for the same User on the same page, and nowhere else", () => {
  writeRequestDraft("u1:", typed);
  assert.deepEqual({ ...readRequestDraft("u1:"), at: 0 }, { ...typed, scope: "u1:", at: 0 });
  assert.equal(readRequestDraft("u1:p1"), null);
  assert.equal(readRequestDraft("u2:"), null);
  writeRequestDraft("u1:", null);
  assert.equal(readRequestDraft("u1:"), null);
});

test("hu-01: after a lost answer and a reload the same words are still the same try", () => {
  const words = { title: typed.title, needed: typed.needed };
  const tried = sameTry(null, words);
  writeRequestDraft("u1:", { ...typed, tried });
  const back = readRequestDraft("u1:")?.tried;
  assert.equal(sameTry(back, words).id, tried.id);
  assert.notEqual(sameTry(back, { ...words, title: "Order two signs" }).id, tried.id);
});

test("hu-05: after three days it is gone, and a broken one is nothing", () => {
  writeRequestDraft("u1:", typed);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 73 * 3600 * 1000 });
  assert.equal(readRequestDraft("u1:"), null);
  assert.equal(kept.size, 0);
  mock.timers.reset();
  kept.set("notique.request.draft", "{");
  assert.equal(readRequestDraft("u1:"), null);
});

test("hu2-03, rb-2: what is typed in one place never takes away what was typed in another", () => {
  writeRequestDraft("u1:", typed);
  writeRequestDraft("u1:p1", { ...typed, title: "For Nora" });
  writeRequestDraft("u1:p1:start", { ...typed, title: "Write an update" });
  const titles = () => ["u1:", "u1:p1", "u1:p1:start"].map((s) => readRequestDraft(s)?.title);
  assert.deepEqual(titles(), ["Order the sign", "For Nora", "Write an update"]);
  // Sent or cancelled there, only that one goes.
  writeRequestDraft("u1:p1:start", null);
  assert.deepEqual(titles(), ["Order the sign", "For Nora", undefined]);
  writeRequestDraft("u1:p1", null);
  assert.deepEqual(titles(), ["Order the sign", undefined, undefined]);
  writeRequestDraft("u1:", null);
  assert.equal(kept.size, 0);
});

test("rb-2: words that were kept before there was a place for each are still there", () => {
  kept.set("notique.request.draft", JSON.stringify({ ...typed, scope: "u1:p1", at: Date.now() }));
  assert.equal(readRequestDraft("u1:p1")?.title, typed.title);
  writeRequestDraft("u1:", { ...typed, title: "Another" });
  assert.deepEqual([readRequestDraft("u1:")?.title, readRequestDraft("u1:p1")?.title], ["Another", typed.title]);
});
