import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { readRequestDraft, writeRequestDraft } from "@/lib/client/requestDraft";
import { sameTry } from "@/lib/client/tries";

const kept = new Map<string, string>();
Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } } });
beforeEach(() => kept.clear());

const typed = { scope: "u1:", pid: "none", title: "Order the sign", description: "Two of them", needed: "2026-12-30", hour: "15:00" };

test("hu-05: what was typed in New request comes back for the same User on the same page, and nowhere else", () => {
  writeRequestDraft(typed);
  assert.deepEqual({ ...readRequestDraft("u1:"), at: 0 }, { ...typed, at: 0 });
  assert.equal(readRequestDraft("u1:p1"), null);
  assert.equal(readRequestDraft("u2:"), null);
  writeRequestDraft(null);
  assert.equal(readRequestDraft("u1:"), null);
});

test("hu-01: after a lost answer and a reload the same words are still the same try", () => {
  const words = { title: typed.title, needed: typed.needed };
  const tried = sameTry(null, words);
  writeRequestDraft({ ...typed, tried });
  const back = readRequestDraft("u1:")?.tried;
  assert.equal(sameTry(back, words).id, tried.id);
  assert.notEqual(sameTry(back, { ...words, title: "Order two signs" }).id, tried.id);
});

test("hu-05: after three days it is gone, and a broken one is nothing", () => {
  writeRequestDraft(typed);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 73 * 3600 * 1000 });
  assert.equal(readRequestDraft("u1:"), null);
  assert.equal(kept.size, 0);
  mock.timers.reset();
  kept.set("notique.request.draft", "{");
  assert.equal(readRequestDraft("u1:"), null);
});
