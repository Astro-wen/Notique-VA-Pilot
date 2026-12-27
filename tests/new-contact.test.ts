import test from "node:test";
import assert from "node:assert/strict";
import { missingInContact, type NewContact } from "@/lib/client/newContact";

const typed = (part: Partial<NewContact>) => missingInContact({ other: false, person: "", saved: null, email: "", phone: "", ...part });

test("uc3j-1: somebody else needs a name, and a name needs an email or a phone number", () => {
  assert.equal(typed({ other: true, person: "Russell Dorn" }), "value");
  assert.equal(typed({ other: true, person: "Russell Dorn", phone: " " }), "value");
  assert.equal(typed({ other: true, phone: "503-555-0178" }), "name");
  assert.equal(typed({ other: true, person: "  ", email: "r@example.com" }), "name");
  assert.equal(typed({ other: true, person: "Russell Dorn", phone: "503-555-0178" }), null);
  assert.equal(typed({ other: true, person: "Russell Dorn", email: "r@example.com" }), null);
});

test("uc3j-1: the client's own number needs no name, and an empty window closes", () => {
  assert.equal(typed({ phone: "503-555-0178" }), null);
  assert.equal(typed({}), null);
  assert.equal(typed({ other: true }), null);
  // Typed before the client was chosen again.
  assert.equal(typed({ person: "Russell Dorn", phone: "503-555-0178" }), null);
});

test("uc3j-1: a name that a contact was saved with is not left over, another name is", () => {
  assert.equal(typed({ other: true, person: "Russell Dorn ", saved: "Russell Dorn" }), null);
  assert.equal(typed({ other: true, person: "Omar Reyes", saved: "Russell Dorn" }), "value");
});
