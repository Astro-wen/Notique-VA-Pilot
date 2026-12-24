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

const marked = (parts: ReturnType<typeof amountParts>) => parts.map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");

test("H3: a newer sentence that names a second date moves the day, when the request has that day now", () => {
  const mark = (text: string, before: string, statement: string, day?: string) => marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24"));
  // What Harold met: the reason names the old day again.
  const harold = ["Harold will have Paolo book the inspection for Tuesday, January 5 at 10 AM.", "Harold will have Paolo move the inspection to Thursday, January 7 at 2 PM because the couple has a doctor's appointment on January 5."] as const;
  assert.equal(mark("Ask the inspector for Tuesday, January 5 at 10 AM.", ...harold, "2027-01-07"), "Ask the inspector for ~Tuesday, January 5 at 10 AM~Thursday, January 7 at 2 PM.");
  const morgan = ["Morgan will have Paolo set up a showing for Wednesday, December 30 at 1 PM.", "Morgan will have Paolo move the showing to Saturday, January 2 at 11 AM, because Wednesday, December 30 no longer works."] as const;
  assert.equal(mark("Ask for a showing on Wednesday, December 30 at 1 PM.", ...morgan, "2027-01-02"), "Ask for a showing on ~Wednesday, December 30 at 1 PM~Saturday, January 2 at 11 AM.");
  // Without the day of the request, two dates tell nothing for certain.
  assert.equal(mark("Ask for a showing on Wednesday, December 30 at 1 PM.", ...morgan), "Ask for a showing on Wednesday, December 30 at 1 PM.");
  const two = "Diane will send the list on Tuesday, December 29 or on Wednesday, December 30.";
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two), "Send the list by Monday, December 28.");
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two, "2026-12-30"), "Send the list by ~Monday, December 28~Wednesday, December 30.");
  // Two dates each, and the deadline moved.
  assert.equal(mark("Send the list by December 28 for the tour on January 9.", "Diane will send the list by December 28 for the tour on January 9.", "Diane will send the list by December 30 for the tour on January 9.", "2026-12-30"), "Send the list by ~December 28~December 30 for the tour on January 9.");
});

test("N1 and N3: a date that is only mentioned, or only left out, strikes nothing", () => {
  const same = (text: string, before: string, statement: string, day?: string) => assert.equal(marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24")), text, statement);
  const comps = "Three sales. Deliver by Tuesday, December 29.";
  // The day of the work stays, the newer sentence mentions one more date.
  same(comps, "Diane will send comps by Tuesday, December 29.", "Diane will send comps by Tuesday, December 29, before the listing appointment on January 5.", "2026-12-29");
  same(comps, "Diane will send comps by Tuesday, December 29.", "Diane will send comps by Tuesday, December 29, before the listing appointment on January 5.");
  same(comps, "Diane will send comps by Tuesday, December 29.", "Diane will send comps by Tuesday, December 29, so Connie can decide before January 5.", "2026-12-29");
  same(comps, "Diane will send comps by Tuesday, December 29.", "Diane will send comps with the two that closed since December 15.", "2026-12-29");
  same("Ask the listing agent for a showing of 14 Elm St on Tuesday, January 5 at 10 AM.", "Diane will set up a showing for Tuesday, January 5 at 10 AM.", "Diane will set up a showing for Tuesday, January 5 at 2 PM, because Connie flies out on January 8.", "2027-01-05");
  // A date that was only left out.
  same("List for the tour on January 9. Deliver by December 28.", "Diane will send the list by December 28 for the tour on January 9.", "Diane will send the list by December 28.", "2026-12-28");
  same("The tour is on January 9. Net sheet by January 11.", "Diane will send the net sheet by January 11, after the tour on January 9.", "Diane will send the net sheet by January 11 and call the lender by January 5.", "2027-01-11");
  same("The inspection is on January 6 at 9 AM.", "Diane will send it by January 4, before the inspection on January 6 at 9 AM.", "Diane will send it by January 4, before the closing on January 20.");
  // The date of the tour moved and the deadline did not: the day of the request is no new date, so nothing is certain.
  same("Send the list by Monday, December 28 for the tour on Saturday, January 9.", "Diane will send the list by Monday, December 28 for the tour on Saturday, January 9.", "Diane will send the list by Monday, December 28 for the tour on Sunday, January 10.", "2026-12-28");
});

test("a day moved by hand strikes the first day in the instruction, when that day is the thing arranged or a deadline", () => {
  const mark = (text: string, hand: { day_kind: string; day_first: string | null; promised: string }) => marked(amountParts(text, null, [], "2026-12-24", hand));
  const showing = "Ask the listing agent for a showing of 4127 Vallejo St on Saturday, January 2 at 11 AM.";
  const once = "You changed the day from Saturday, January 2 to Sunday, January 3.";
  assert.equal(mark(`${once}\n\n${showing}`, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-03" }), `${once}\n\n${showing.replace("Saturday, January 2 at 11 AM", "~Saturday, January 2 at 11 AM~Sunday, January 3")}`);
  // Moved a second time: the line names the day in between, the instruction still the first one.
  const twice = "Morgan changed the day from Sunday, January 3 to Monday, January 4.";
  assert.equal(mark(`${twice}\n\n${showing}`, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-04" }), `${twice}\n\n${showing.replace("Saturday, January 2 at 11 AM", "~Saturday, January 2 at 11 AM~Monday, January 4")}`);
  // A deadline, directly behind "by".
  assert.equal(mark(`${once}\n\nSend the list by January 2.`, { day_kind: "by", day_first: "2027-01-02", promised: "2027-01-03" }), `${once}\n\nSend the list by ~January 2~Sunday, January 3.`);
  // N2: the date of the open house or the appointment the work is for stays.
  const early = "You changed the day from Saturday, January 2 to Thursday, December 31.";
  const brochure = `${early}\n\nOne page brochure for the open house on Saturday, January 2 at 1 PM. Photos on the front.`;
  for (const day_kind of ["before", "by"]) assert.equal(mark(brochure, { day_kind, day_first: "2027-01-02", promised: "2026-12-31" }), brochure, day_kind);
  const cma = "You changed the day from Tuesday, January 5 to Monday, January 4.\n\nPrepare a CMA for the listing appointment with Connie on Tuesday, January 5 at 4 PM.";
  assert.equal(mark(cma, { day_kind: "by", day_first: "2027-01-05", promised: "2027-01-04" }), cma);
  // No line of a day moved by hand, no first day, or back on the first day: as it stands.
  assert.equal(mark(showing, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-03" }), showing);
  assert.equal(mark(`${once}\n\n${showing}`, { day_kind: "for", day_first: null, promised: "2027-01-03" }), `${once}\n\n${showing}`);
  assert.equal(mark(`${once}\n\n${showing}`, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-02" }), `${once}\n\n${showing}`);
});
