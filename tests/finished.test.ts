import assert from "node:assert/strict";
import { test } from "node:test";
import { namedAs, shareOf } from "@/lib/client/finished";
import { dateTime, stillNeed } from "@/lib/client/format";

test("c4: an email goes to the share sheet with its subject as the title, any other text as it is", () => {
  assert.deepEqual(shareOf("Subject: Lender contact\n\nHi Kim,\n\nPriya can call you.\n\nRuth"), { title: "Lender contact", text: "Hi Kim,\n\nPriya can call you.\n\nRuth" });
  assert.deepEqual(shareOf("subject:Tour at 3: bring keys\r\nHi Kim."), { title: "Tour at 3: bring keys", text: "Hi Kim." });
  // An empty subject is no title, and the line does not go out either.
  assert.deepEqual(shareOf("Subject:\n\nHi Kim."), { text: "Hi Kim." });
  // Only the first line, and only when something stands under it.
  for (const text of ["Hi Kim,\nSubject: to change, the tour is at 3.", "Subject: Lender contact", "Subject to change, the tour is at 3.\nRuth", "  Hi Kim.\n"]) assert.deepEqual(shareOf(text), { text });
});

test("c22: a file named as its request is known as such", () => {
  assert.ok(namedAs("Find the HOA dues for 118 Fern St", "Find the HOA dues for 118 Fern St"));
  assert.ok(namedAs("Find the HOA dues for 118 Fern St.pdf", "find the HOA dues for 118 Fern St."));
  // The server leaves out what a file name cannot hold, and cuts a long one.
  assert.ok(namedAs("Compare taxes  Irvine Tustin", "Compare taxes: Irvine/Tustin?"));
  const long = `Write a letter to ${"the neighbors ".repeat(10)}`;
  assert.ok(namedAs(long.slice(0, 100), long));
  assert.ok(!namedAs("Lender email", "Email Kim about the lender"));
  assert.ok(!namedAs("Find the HOA dues", "Find the HOA dues for 118 Fern St"));
  assert.ok(!namedAs("...", "?"));
});

test("c40: the question about a request reads as a person would ask it, and what is not sure stands under a plain one", () => {
  const says = (title: string) => stillNeed(title).ask;
  assert.equal(says("Find me two stagers near Juniper Lane"), "Still need two stagers near Juniper Lane?");
  assert.equal(says("Get me the HOA dues"), "Still need the HOA dues?");
  assert.equal(says("Get us a table"), "Still need a table?");
  assert.equal(says("Pull recent sales on Juniper Lane."), "Still need recent sales on Juniper Lane?");
  assert.equal(says("Find two house cleaners"), "Still need two house cleaners?");
  for (const title of [
    "Send her the disclosures",
    "Book a photographer",
    "Can you find me two stagers?",
    "Which lender did Kim use?",
    "Find her a lender",
    "Get Kim the disclosures",
    "Find Walt a lender",
    "Get us approved for the tour",
    "Get me in touch with Priya",
    "Get back to Kim",
    "Pull together comps for Fern St",
    "Get my keys from Tess",
    "Get the keys, then call Kim",
    "Order a sign, call the painter",
    "Find a lender and send it to Kim",
    "Find out whether the roof leaks",
    "Find me",
  ])
    assert.deepEqual(stillNeed(title), { ask: "Still need this?", title }, title);
});

test("c34: a time with its zone has the zone of that moment", () => {
  assert.match(dateTime("2026-07-01T16:00:00Z", "America/New_York", true), /12:00 PM EDT$/);
  assert.match(dateTime("2026-01-07T17:00:00Z", "America/New_York", true), /12:00 PM EST$/);
});
