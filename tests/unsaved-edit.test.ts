import assert from "node:assert/strict";
import { test } from "node:test";
import { dropEdit, keepEdit, readEdit } from "@/components/va/unsavedEdit";

const store = new Map<string, string>();
const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
Object.assign(globalThis, { window: { sessionStorage } });

const NOTE = { id: "n1", statement: "The asking price is $799,000." };

test("HV-1 and HV-11: the words of an open edit come back to the VA who typed them, and to nobody else", () => {
  keepEdit("lorna", NOTE, { statement: "The asking price is $789,000." });
  assert.deepEqual(readEdit("lorna", NOTE), { statement: "The asking price is $789,000." });
  assert.deepEqual([readEdit("paolo", NOTE), readEdit("lorna", { ...NOTE, id: "n2" })], [null, null]);
  dropEdit("lorna", NOTE.id);
  assert.equal(readEdit("lorna", NOTE), null);
});

test("HV-1: words typed over an older wording are not used once the User has corrected the note", () => {
  keepEdit("lorna", NOTE, { statement: "The asking price is $789,000." });
  assert.equal(readEdit("lorna", { ...NOTE, statement: "The asking price is $805,000." }), null);
});

test("HV-1: without storage the form works as before", () => {
  Object.assign(globalThis, { window: {} });
  assert.doesNotThrow(() => keepEdit("lorna", NOTE, {}));
  assert.doesNotThrow(() => dropEdit("lorna", NOTE.id));
  assert.equal(readEdit("lorna", NOTE), null);
});
