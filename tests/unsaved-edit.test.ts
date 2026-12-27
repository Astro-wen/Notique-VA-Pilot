import assert from "node:assert/strict";
import { test } from "node:test";
import { dropEdit, dropForm, keepEdit, keepForm, readEdit, readForm } from "@/components/va/unsavedEdit";

const store = new Map<string, string>();
const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
Object.assign(globalThis, { window: { sessionStorage } });

const NOTE = { id: "n1", statement: "The asking price is $799,000." };

test("HV-1 and HV-11: the words of an open edit come back to the VA who typed them, and to nobody else", () => {
  keepEdit("lorna", NOTE, { statement: "The asking price is $789,000." });
  assert.deepEqual(readEdit("lorna", NOTE), { draft: { statement: "The asking price is $789,000." }, moved: false });
  assert.deepEqual([readEdit("paolo", NOTE), readEdit("lorna", { ...NOTE, id: "n2" })], [null, null]);
  dropEdit("lorna", NOTE.id);
  assert.equal(readEdit("lorna", NOTE), null);
});

test("HV-1: words typed over an older wording are not used once the User has corrected the note", () => {
  keepEdit("lorna", NOTE, { statement: "The asking price is $789,000." });
  assert.equal(readEdit("lorna", { ...NOTE, statement: "The asking price is $805,000." }), null);
});

test("rc-2: kept words never bring back the day the note had before the User moved it", () => {
  const promise = { id: "n3", statement: "Diane will send the net sheet.", follow_up_date: "2027-01-05" as string | null };
  const draft = { statement: "Diane will send the net sheet by email.", follow_up_date: "2027-01-05" };
  keepEdit("lorna", promise, draft);
  assert.deepEqual(readEdit("lorna", promise), { draft, moved: false });
  assert.deepEqual(readEdit("lorna", { ...promise, follow_up_date: "2027-01-12" }), { draft: { ...draft, follow_up_date: "2027-01-12" }, moved: true });
  assert.deepEqual(readEdit("lorna", { ...promise, follow_up_date: null }), { draft: { ...draft, follow_up_date: "" }, moved: true });
  // A day the VA typed comes back with the words while the note still has the day it was typed over.
  keepEdit("lorna", promise, { ...draft, follow_up_date: "2027-01-08" });
  assert.equal(readEdit<typeof draft>("lorna", promise)?.draft.follow_up_date, "2027-01-08");
  // That save arrived though its answer was lost: nothing was moved by anybody else.
  assert.equal(readEdit("lorna", { ...promise, follow_up_date: "2027-01-08" })?.moved, false);
  dropEdit("lorna", promise.id);
});

test("hv2-4: a note that is being added and a summary come back to who typed them, on their conversation", () => {
  const added = { note: { id: "a1", section: "decisions", statement: "Connie keeps the piano." }, lines: ["l1"] };
  keepForm("lorna", "add", "e1", added);
  keepForm("lorna", "summary", "e1", { text: "New.", from: "Old." });
  assert.deepEqual([readForm("lorna", "add", "e1"), readForm("lorna", "summary", "e1")], [added, { text: "New.", from: "Old." }]);
  assert.deepEqual([readForm("paolo", "add", "e1"), readForm("lorna", "add", "e2")], [null, null]);
  dropForm("lorna", "add", "e1");
  assert.deepEqual([readForm("lorna", "add", "e1"), !!readForm("lorna", "summary", "e1")], [null, true]);
});

test("HV-1: without storage the form works as before", () => {
  Object.assign(globalThis, { window: {} });
  assert.doesNotThrow(() => keepEdit("lorna", NOTE, {}));
  assert.doesNotThrow(() => dropEdit("lorna", NOTE.id));
  assert.equal(readEdit("lorna", NOTE), null);
});
