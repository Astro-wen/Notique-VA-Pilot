import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { ANSWER_KEY, DRAFT_KEY, adoptDraft, readDraft, writeDraft } from "@/lib/client/addDraft";

const kept = new Map<string, string>();
Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } } });
beforeEach(() => kept.clear());

const typed = { kind: "note" as const, projectId: "", newClient: "", title: "", text: "Conrad will come down to $480,000 if they close before March." };
const HOME = "u1:::user";
const PAGE = "u1::p1:user";

test("hu3-03: what is typed in one place never takes away what was typed in another", () => {
  writeDraft(DRAFT_KEY, HOME, typed);
  writeDraft(DRAFT_KEY, PAGE, { ...typed, kind: "texts", projectId: "p1", text: "Edith will call" });
  writeDraft(DRAFT_KEY, "u1::p2:user", { ...typed, text: "Irma is away" });
  const texts = () => [HOME, PAGE, "u1::p2:user"].map((s) => readDraft(DRAFT_KEY, s)?.text);
  assert.deepEqual(texts(), [typed.text, "Edith will call", "Irma is away"]);
  // Sent, cancelled or emptied there, only that one goes.
  writeDraft(DRAFT_KEY, PAGE, null);
  assert.deepEqual(texts(), [typed.text, undefined, "Irma is away"]);
  writeDraft(DRAFT_KEY, "u1::p2:user", null);
  writeDraft(DRAFT_KEY, HOME, null);
  assert.equal(kept.size, 0);
});

test("hu3-03: nobody gets the words of somebody else, and an answer has its own place", () => {
  writeDraft(DRAFT_KEY, HOME, typed);
  writeDraft(ANSWER_KEY, "u1:a1::answer:Which day?", { ...typed, text: "Which day?\nIrma: Friday" });
  assert.equal(readDraft(DRAFT_KEY, "u2:::user"), null);
  assert.equal(readDraft(ANSWER_KEY, HOME), null);
  assert.equal(readDraft(ANSWER_KEY, "u1:a1::answer:Which hour?"), null);
  writeDraft(ANSWER_KEY, "u1:a1::answer:Which day?", null);
  assert.equal(readDraft(DRAFT_KEY, HOME)?.text, typed.text);
});

test("hu3-03: the one draft from before there was a place for each is still there, under its own", () => {
  kept.set(DRAFT_KEY, JSON.stringify({ ...typed, scope: PAGE, at: Date.now() }));
  assert.equal(readDraft(DRAFT_KEY, HOME), null);
  writeDraft(DRAFT_KEY, HOME, { ...typed, text: "Another" });
  assert.deepEqual([readDraft(DRAFT_KEY, HOME)?.text, readDraft(DRAFT_KEY, PAGE)?.text], ["Another", typed.text]);
});

test("hu3-03: each goes after its own three days, and a broken store is nothing", () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  writeDraft(DRAFT_KEY, HOME, typed);
  mock.timers.tick(48 * 3600 * 1000);
  writeDraft(DRAFT_KEY, PAGE, { ...typed, text: "Edith will call" });
  mock.timers.tick(25 * 3600 * 1000);
  assert.equal(readDraft(DRAFT_KEY, HOME), null);
  assert.equal(readDraft(DRAFT_KEY, PAGE)?.text, "Edith will call");
  mock.timers.reset();
  kept.set(DRAFT_KEY, "{");
  assert.equal(readDraft(DRAFT_KEY, HOME), null);
  writeDraft(DRAFT_KEY, HOME, typed);
  assert.equal(readDraft(DRAFT_KEY, HOME)?.text, typed.text);
});

test("beside-1: words typed under Add again come back at the place once their line is gone, and nothing takes the place of another", () => {
  const open = (lines: string[] = [], scope = HOME) => adoptDraft(DRAFT_KEY, scope, lines)?.text;
  writeDraft(DRAFT_KEY, `${HOME}:again:m`, typed);
  // The line stands, or it was another place.
  assert.deepEqual([open(["m"]), open([], PAGE), open([], "u2:::user")], [undefined, undefined, undefined]);
  // Something else is typed there: both stay.
  writeDraft(DRAFT_KEY, HOME, { ...typed, text: "Another note" });
  assert.equal(open(), "Another note");
  assert.equal(readDraft(DRAFT_KEY, `${HOME}:again:m`)?.text, typed.text);
  writeDraft(DRAFT_KEY, HOME, null);
  assert.deepEqual([open(), open()], [typed.text, typed.text]);
  assert.equal(readDraft(DRAFT_KEY, `${HOME}:again:m`), null);
  writeDraft(DRAFT_KEY, HOME, null);
  assert.equal(kept.size, 0);
});

test("ua3j-4: a client that stood in the form on home by itself is not taken for a choice", () => {
  const old = (scope: string, projectId: string) => {
    kept.set(DRAFT_KEY, JSON.stringify({ ...typed, projectId, scope, at: Date.now() }));
    return readDraft(DRAFT_KEY, scope)?.projectId;
  };
  assert.deepEqual([old(HOME, "p1"), old(HOME, "new"), old(HOME, "several"), old(PAGE, "p1"), old("va:a1::staff", "p1")], ["", "new", "several", "p1", "p1"]);
  // One that is chosen now stays.
  writeDraft(DRAFT_KEY, HOME, { ...typed, projectId: "p1" });
  assert.equal(readDraft(DRAFT_KEY, HOME)?.projectId, "p1");
});
