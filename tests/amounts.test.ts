import test from "node:test";
import assert from "node:assert/strict";
import { amountParts } from "@/lib/client/amounts";
import type { ChangedSince } from "@/lib/types";

const change = (before: string | null, statement: string): ChangedSince => ({ before, statement, at: "2026-12-24T18:00:00Z", checked: false, by_user: false });
/** ~old~new, as the screen shows it. */
const read = (text: string, ...changes: ChangedSince[]) => amountParts(text, changes).map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
const PRICE = change("The Whitfields want to list at $615,000.", "The Whitfields will list at $599,000.");
const LOAN = change("The loan balance is $392,000.", "The loan balance is $397,000.");

test("G3: the title and the instruction mark the older price and the older loan", () => {
  assert.equal(read("Estimate net proceeds from selling the Cholla St house at $615,000", PRICE, LOAN), "Estimate net proceeds from selling the Cholla St house at ~$615,000~$599,000");
  assert.equal(read("After a $599,000 sale. Subtract the $392,000 payoff, commissions and closing costs from $615,000.", PRICE, LOAN), "After a $599,000 sale. Subtract the ~$392,000~$397,000 payoff, commissions and closing costs from ~$615,000~$599,000.");
});

test("P1: the price of the comps request", () => {
  const fix = change("Nadia agreed to list 415 Alder Ct at $519,000.", "Nadia agreed to list 415 Alder Ct at $515,000.");
  assert.equal(read("Pull comparable sales for 415 Alder Ct at the $519,000 list price", fix), "Pull comparable sales for 415 Alder Ct at the ~$519,000~$515,000 list price");
});

test("a short older value, and the same amount in another form", () => {
  assert.equal(read("Homes up to $900K, not $900.", change("$900,000", "Dana can pay $950,000.")), "Homes up to ~$900K~$950,000, not $900.");
  assert.equal(read("Homes near $1,200,000", change("$1.2 million", "Up to $1.3 million.")), "Homes near ~$1,200,000~$1.3 million");
});

test("a match that is not certain marks nothing", () => {
  const same = (text: string, ...changes: ChangedSince[]) => assert.equal(read(text, ...changes), text);
  // Two amounts differ, or none.
  same("Loan sheet at $480,000 with $60,000 down", change("Up to $480,000 with $60,000 down.", "Up to $500,000 with $80,000 down."));
  same("List at $615,000", change("The price is $615,000.", "The price is not settled."));
  same("List at $615,000", change(null, "The price is $599,000."));
  same("List at $615,000", change("The closing is January 8.", "The closing is January 15."));
  // The same older amount in two changes.
  same("The $500,000 offer", change("The offer on 14 Elm St is $500,000.", "The offer on 14 Elm St is $510,000."), change("The list price is $500,000.", "The list price is $490,000."));
  same("The $500,000 offer", change("The offer on 14 Elm St is $500,000.", "The offer on 14 Elm St is $510,000."), change("Owen's budget is $450,000.", "Owen's budget is $500,000."));
  // It already says both.
  same("The price went from $615,000 to $599,000.", PRICE);
  same("$6,150,000 and $615", PRICE);
  same("", PRICE);
  assert.deepEqual(amountParts("List at $615,000", undefined), [{ text: "List at $615,000" }]);
});

test("only the one amount that differs is taken from a sentence with two", () => {
  assert.equal(read("Net sheet: $615,000 less $392,000", change("List at $615,000 with a $392,000 payoff.", "List at $599,000 with a $392,000 payoff.")), "Net sheet: ~$615,000~$599,000 less $392,000");
});

test("B6: an amount is marked only where the match is certain", () => {
  const same = (text: string, ...changes: ChangedSince[]) => assert.equal(read(text, ...changes), text);
  const list = change("The list price is $489,000.", "The list price is $479,000.");
  same("14 Oak sold for $489,000. The list price is $489,000.", list);
  same("Compare with 14 Oak, which sold for $489,000.", list);
  same("Earnest money $10,000. Repair credit $10,000.", change("Earnest money is $10,000.", "Earnest money is $15,000."));
  same("Ask for the $10,000 repair credit.", change("Earnest money is $10,000.", "Earnest money is $15,000."));
  same("Connie's own budget for the next house is $500,000 too.", change("Connie will list at $500,000.", "Connie will list at $490,000."));
  same("List $599,000. Before it was $615,000.", PRICE);
  // The clause beside it does not count.
  assert.equal(read("List at $489,000, and 14 Oak sold for $470,000.", list), "List at ~$489,000~$479,000, and 14 Oak sold for $470,000.");
  assert.equal(read("Estimate the net at a $615,000 sale after paying off the roughly $392,000 owed", PRICE, LOAN), "Estimate the net at a ~$615,000~$599,000 sale after paying off the roughly ~$392,000~$397,000 owed");
});

test("D5: the day she corrected is marked in the instruction, with its time", () => {
  const showing = (when: string) => `Dolores will set up a showing of 905 Glenmoor Ct for ${when}.`;
  const days = (text: string, before: string, statement: string) => amountParts(text, [], [{ before, statement }], "2026-12-24").map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
  const [WAS, IS] = [showing("Tuesday, December 29 at 10:30 AM"), showing("Wednesday, December 30 at 1 PM")];
  const ask = (when: string) => `Call the listing agent and book a showing of 905 Glenmoor Ct number 12 for ${when}. Then report back.`;
  const marked = `You corrected this: ${IS}\n\n${ask("~Tuesday, December 29 at 10:30 AM~Wednesday, December 30 at 1 PM")}`;
  assert.equal(days(`You corrected this: ${IS}\n\n${ask("Tuesday, December 29 at 10:30 AM")}`, WAS, IS), marked);
  assert.equal(days(ask("Dec 29, 10:30 am"), WAS, IS), ask("~Dec 29, 10:30 am~Wednesday, December 30 at 1 PM"));
  assert.equal(days(ask("Dec 29"), WAS, IS), ask("~Dec 29~Wednesday, December 30 at 1 PM"));
  // Only the time moved.
  assert.equal(days(ask("Tuesday, December 29 at 10:30 AM"), WAS, showing("Tuesday, December 29 at 1 PM")), ask("~Tuesday, December 29 at 10:30 AM~Tuesday, December 29 at 1 PM"));
  // The line that tells both days stays.
  const line = "You changed the day from Tuesday, December 29 to Wednesday, December 30.";
  assert.equal(days(`${line}\n\n${ask("December 29")}`, WAS, IS), `${line}\n\n${ask("~December 29~Wednesday, December 30 at 1 PM")}`);
  for (const [text, before, now] of [
    // Twice, another time, a range, two dates in her sentence, none in the older one.
    [ask("December 29, or the evening of December 29"), WAS, IS],
    [ask("December 29 at 2 PM"), WAS, IS],
    [ask("December 29 at 10:30 AM to 11 AM"), WAS, IS],
    [ask("December 29 or 30"), WAS, IS],
    [ask("December 29 at 10:30 AM"), WAS, showing("December 30 at 1 PM, or December 31 at 1 PM")],
    [ask("December 29 at 10:30 AM"), showing("Tuesday"), IS],
    [ask("December 29 at 10:30 AM"), WAS, showing("tomorrow at 1 PM")],
    [ask("December 28 at 10:30 AM"), WAS, IS],
  ]) assert.equal(days(text, before, now), text);
  // One she corrected that stands in the list of changes. A newer conversation is not a correction.
  const closing = { ...change("Closing is January 8.", "Closing is January 15."), by_user: true };
  assert.equal(amountParts("Have it ready before January 8.", [closing], [], "2026-12-24").find((p) => p.now)?.now, "January 15");
  assert.equal(amountParts("Have it ready before January 8.", [{ ...closing, by_user: false }], [], "2026-12-24").length, 1);
});

test("H3: a newer sentence that names a second date still moves the day", () => {
  const mark = (text: string, before: string, statement: string, day?: string) => amountParts(text, null, [{ before, statement, day }], "2026-12-24").map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
  // What Harold met: the reason names the old day again.
  assert.equal(
    mark("Ask the inspector for Tuesday, January 5 at 10 AM.", "Harold will have Paolo book the inspection for Tuesday, January 5 at 10 AM.", "Harold will have Paolo move the inspection to Thursday, January 7 at 2 PM because the couple has a doctor's appointment on January 5.", "2027-01-07"),
    "Ask the inspector for ~Tuesday, January 5 at 10 AM~Thursday, January 7 at 2 PM.",
  );
  assert.equal(
    mark("Ask for a showing on Wednesday, December 30 at 1 PM.", "Morgan will have Paolo set up a showing for Wednesday, December 30 at 1 PM.", "Morgan will have Paolo move the showing to Saturday, January 2 at 11 AM, because Wednesday, December 30 no longer works."),
    "Ask for a showing on ~Wednesday, December 30 at 1 PM~Saturday, January 2 at 11 AM.",
  );
  // Two dates each: the one that went and the one that came. The deadline stays.
  assert.equal(
    mark("Send the list by Monday, December 28 for the tour on Saturday, January 9.", "Diane will send the list by Monday, December 28 for the tour on Saturday, January 9.", "Diane will send the list by Monday, December 28 for the tour on Sunday, January 10.", "2026-12-28"),
    "Send the list by Monday, December 28 for the tour on ~Saturday, January 9~Sunday, January 10.",
  );
  // Two that came and no day to tell them apart: nothing is struck.
  const two = "Diane will send the list on Tuesday, December 29 or on Wednesday, December 30.";
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two), "Send the list by Monday, December 28.");
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two, "2026-12-30"), "Send the list by ~Monday, December 28~Wednesday, December 30.");
});

test("a day moved by hand is struck in the instruction, with the time that went with it", () => {
  const line = "You changed the day from Saturday, January 2 to Sunday, January 3.";
  const mark = (text: string) => amountParts(text, null, [], "2026-12-24").map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
  assert.equal(mark(`${line}\n\nAsk the listing agent for a showing of 4127 Vallejo St on Saturday, January 2 at 11 AM.`), `${line}\n\nAsk the listing agent for a showing of 4127 Vallejo St on ~Saturday, January 2 at 11 AM~Sunday, January 3.`);
  assert.equal(mark(`Morgan changed the day from Saturday, January 2 to Sunday, January 3.\n\nSend the list by January 2.`), `Morgan changed the day from Saturday, January 2 to Sunday, January 3.\n\nSend the list by ~January 2~Sunday, January 3.`);
  // No such line, or the day is not in the instruction: as it stands.
  const plain = "Ask the listing agent for a showing of 4127 Vallejo St on Saturday, January 2 at 11 AM.";
  assert.equal(mark(plain), plain);
  assert.equal(mark(`${line}\n\nAsk the listing agent for a showing of 4127 Vallejo St.`), `${line}\n\nAsk the listing agent for a showing of 4127 Vallejo St.`);
});
