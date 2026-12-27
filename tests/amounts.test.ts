import test from "node:test";
import assert from "node:assert/strict";
import { amountParts, asItStands, correctedAway, stillThere } from "@/lib/client/amounts";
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

test("es-es-3: a price that the User corrected twice strikes the one in between as well", () => {
  const twice = (before: string, between: string, statement: string): ChangedSince => ({ ...change(before, statement), by_user: true, earlier: [before, between] });
  const doris = twice("Doris wants to list 41 Alder Street at $640,000.", "Doris wants to list 41 Alder Street at $629,000.", "Doris wants to list 41 Alder Street at $625,000.");
  assert.equal(read('After "Note": Marjorie will email Doris the $629,000 list price and the 5 percent commission.', doris), 'After "Note": Marjorie will email Doris the ~$629,000~$625,000 list price and the 5 percent commission.');
  assert.equal(read("Confirm the list price of $640,000 for 41 Alder Street", doris), "Confirm the list price of ~$640,000~$625,000 for 41 Alder Street");
  // The promise that says it again is a change of its own.
  const promise = { ...change("Marjorie will email Doris the $640,000 list price.", "Marjorie will email Doris the $629,000 list price."), promised_at: "2026-12-24T17:00:00Z" };
  assert.equal(read("Marjorie will email Doris the $629,000 list price.", doris, promise), "Marjorie will email Doris the ~$629,000~$625,000 list price.");
  // Another home, and a figure that stands for something else.
  assert.equal(read("9 Oak Street is listed at $629,000.", doris), "9 Oak Street is listed at $629,000.");
  assert.equal(read("Send the $629,000 figure", doris, change("Lou lists 22 Garnet Lane at $650,000.", "Lou lists 22 Garnet Lane at $629,000.")), "Send the $629,000 figure");
});

test("hd-3: a price typed in another form was not taken out, and one that changed was", () => {
  const out = (before: string, statement: string, draft = before) => stillThere(draft, correctedAway(before, statement, "2026-12-24")).map((c) => [c.is, c.now]);
  const budget = "Budget is $1.1 million, with a maximum of $1.15 million.";
  for (const now of ["Budget is 1.1 million, 1.15M at the very most.", "Budget is 1.1 mil, 1.15 mm at most.", "Budget is $1.1 mil, 1150000 at most."]) assert.deepEqual(out(budget, now), [], now);
  assert.deepEqual(out("The most they will pay is $640,000.", "The most they will pay is 640000, all cash."), []);
  assert.deepEqual(out("The most they will pay is $640,000.", "The most they will pay is 640 thousand."), []);
  assert.deepEqual(out("The most they will pay is $1.2 million.", "The most they will pay is 1.3 million."), [["$1.2 million", null]]);
  // Minutes and months are no amounts.
  assert.deepEqual(out("They pay $3 million.", "They come in 3 minutes."), [["$3 million", null]]);
  assert.deepEqual(out("They pay $12 million.", "The lease runs 12 months."), [["$12 million", null]]);
});

test("hd2-2: a small amount typed without its sign was not taken out", () => {
  const away = (before: string, after: string) => correctedAway(before, after, "2026-12-26").map((c) => [c.was, c.now]);
  const CREDIT = "The sellers would give a $5,000 credit for the condo's roof.";
  for (const typed of ["5000", "5,000", "$5000", "5k"]) assert.deepEqual(away(CREDIT, CREDIT.replace("$5,000", typed)), [], typed);
  for (const typed of ["450 a month", "450.", "450, paid monthly"]) assert.deepEqual(away("The HOA dues are $450 a month.", `The HOA dues are ${typed}`), [], typed);
  assert.deepEqual(away("The credit is $2,000.", "The credit is 2000."), []);
  // Another amount is still told.
  assert.deepEqual(away(CREDIT, CREDIT.replace("$5,000", "7000")), [[500000, null]]);
  assert.deepEqual(away(CREDIT, CREDIT.replace("$5,000", "$7,000")), [[500000, "$7,000"]]);
  // A house, a unit, a year, a zip code, a telephone number and a measure are no amounts.
  assert.deepEqual(away("The dues for 450 Oak Street are $450.", "The dues for 450 Oak Street are $500."), [[45000, "$500"]]);
  assert.deepEqual(away("The dues are $450.", "The dues at 450 Oak Street are $500."), [[45000, "$500"]]);
  assert.deepEqual(away("The dues are $450.", "The dues of unit 450 are $500."), [[45000, "$500"]]);
  assert.deepEqual(away("The credit is $2,016.", "The roof was done in 2016."), [[201600, null]]);
  assert.deepEqual(away("The credit is $9,021.", "The house is in 90210."), [[902100, null]]);
  assert.deepEqual(away("The fee is $555.", "The fee is $600, call 206 555 0148."), [[55500, "$600"]]);
  assert.deepEqual(away("The fee is $550.", "The fee is $600, call 206-550-0148."), [[55000, "$600"]]);
  assert.deepEqual(away("The rent is $1,200.", "The house has 1200 sq ft."), [[120000, null]]);
});

test("re-8: a price typed as $1.2 mil is a million", () => {
  const LIST = "The list price is $1.1 million.";
  for (const typed of ["$1.2 mil", "$1.2mil", "$1.2 mill", "$1.2 mm", "$1.2 MM", "$1.2 Mil", "$1.2M", "$1.2 million"]) {
    assert.deepEqual(correctedAway(LIST, `The list price is ${typed}.`, "2026-12-26").map((c) => [c.was, c.now]), [[110000000, typed]], typed);
    assert.deepEqual(correctedAway(`The list price is ${typed}.`, "The list price is $1,200,000.", "2026-12-26"), [], typed);
  }
  // A mill is no unit.
  assert.deepEqual(correctedAway("The $400,000 mill house is gone.", "The $420,000 mill house is gone.", "2026-12-26").map((c) => c.now), ["$420,000"]);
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
  // The request is for a day: the showing itself.
  const days = (text: string, before: string, statement: string) => amountParts(text, [], [{ before, statement }], "2026-12-24", { day_kind: "for" }).map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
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
  assert.equal(amountParts("Have it ready before the closing on January 8.", [closing], [], "2026-12-24").find((p) => p.now)?.now, "January 15");
  assert.equal(amountParts("Have it ready before the closing on January 8.", [{ ...closing, by_user: false }], [], "2026-12-24").length, 1);
  // Nothing says that January 8 is the closing here.
  assert.equal(amountParts("Have it ready before January 8.", [closing], [], "2026-12-24").length, 1);
});

const marked = (parts: ReturnType<typeof amountParts>) => parts.map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");

test("several dates in a sentence move the day only when the old one is gone and the new one is the day of the request", () => {
  const mark = (text: string, before: string, statement: string, day?: string | null, day_kind = "by") => marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24", { day_kind, promised: day }));
  const two = "Diane will send the list on Tuesday, December 29 or on Wednesday, December 30.";
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two), "Send the list by Monday, December 28.");
  assert.equal(mark("Send the list by Monday, December 28.", "Diane will send the list by Monday, December 28.", two, "2026-12-30"), "Send the list by ~Monday, December 28~Wednesday, December 30.");
  // Two dates each, and the deadline moved.
  assert.equal(mark("Send the list by December 28. It is for the tour on January 9.", "Diane will send the list by December 28 for the tour on January 9.", "Diane will send the list by December 30 for the tour on January 9.", "2026-12-30"), "Send the list by ~December 28~December 30. It is for the tour on January 9.");
  // With the tour behind the date in the same sentence, the words behind it may describe the old day: as it stands.
  assert.equal(mark("Send the list by December 28 for the tour on January 9.", "Diane will send the list by December 28 for the tour on January 9.", "Diane will send the list by December 30 for the tour on January 9.", "2026-12-30"), "Send the list by December 28 for the tour on January 9.");
  // What Harold met: the newer sentence still names the old day, in its reason. Nothing is certain, so nothing is struck.
  const harold = ["Harold will have Paolo book the inspection for Tuesday, January 5 at 10 AM.", "Harold will have Paolo move the inspection to Thursday, January 7 at 2 PM because the couple has a doctor's appointment on January 5."] as const;
  assert.equal(mark("Book the inspection for Tuesday, January 5 at 10 AM.", ...harold, "2027-01-07", "for"), "Book the inspection for Tuesday, January 5 at 10 AM.");
  // The request has no day now: no date goes behind a struck one.
  assert.equal(mark("Deliver by Tuesday, December 29.", "Diane will send comps by Tuesday, December 29.", "Diane will send comps after the closing on January 8.", null), "Deliver by Tuesday, December 29.");
});

test("M1 to M3 and the fourth check: only the deadline of this work, or the day of the very thing asked for, is struck", () => {
  const read = (text: string, before: string, statement: string, day: string, day_kind: string) => marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24", { day_kind, promised: day }));
  const same = (text: string, before: string, statement: string, day: string) => {
    for (const kind of ["by", "for", "before"]) assert.equal(read(text, before, statement, day, kind), text, `${kind}: ${text}`);
  };
  const brochure = "One page brochure for the open house on Saturday, January 2 at 1 PM.";
  const was = "Diane will have the brochure printed before the open house on Saturday, January 2 at 1 PM.";
  same(brochure, was, "Diane will have the brochure printed by Thursday, December 31, for the open house on Saturday, January 2 at 1 PM.", "2026-12-31");
  same(brochure, was, "Diane will have the brochure printed by Thursday, December 31.", "2026-12-31");
  const cma = "Prepare a CMA for the listing appointment with Connie on Tuesday, January 5 at 4 PM.";
  same(cma, "Diane will bring a CMA to the listing appointment on Tuesday, January 5 at 4 PM.", "Diane will send the CMA by Tuesday, January 5 at 9 AM.", "2027-01-05");
  same(cma, "Diane will bring a CMA to the listing appointment on Tuesday, January 5 at 4 PM.", "Diane will send the CMA by Monday, January 4.", "2027-01-04");
  // The date in front of the event, "a" in front of it, an event nobody listed, a date on a line of its own, somebody else's deadline.
  const flyers = ["Diane will have flyers ready for the open house on Saturday, January 2 at 1 PM.", "Diane will have the flyers ready by Wednesday, December 30.", "2026-12-30"] as const;
  for (const text of [
    "Create a one page flyer for the January 2 open house at 88 Dahlia Ct.",
    "Make flyers for the January 2 open house",
    "Create a flyer for an open house on Saturday, January 2 at 1 PM at 88 Dahlia Ct.",
    "Order 50 flyers for an open house on Saturday, January 2.",
    "Order six signs for the open house. It is on Saturday, January 2.",
    "Create a flyer for the open house.\nAddress: 88 Dahlia Ct\nDate: Saturday, January 2 at 1 PM",
    "Get the house ready for photos on Saturday, January 2 at 1 PM.",
    "The listing goes live on Saturday, January 2.",
    "Invitation for the client party on Saturday, January 2.",
    "Connie moves out on January 2.",
    "Connie closes on January 2.",
    "Notes for the consultation on Saturday, January 2 at 1 PM.",
    "The open-house is on Saturday, January 2.",
    "Offers are due by Saturday, January 2 at 1 PM.",
    "Connie is away until January 2.",
    "The inspection objection is due by January 2.",
    "Remind Connie to sign the disclosures by Saturday, January 2 at 1 PM.",
    "Tell Connie the lender needs the pay stubs by January 2.",
    "Ask for an extension until January 2.",
    "Escrow closes by January 2.",
    "Send Connie the list, escrow closes by January 2.",
    "Find two cleaners. The photos are on Saturday, January 2.",
    "Find a photographer. The listing goes live on Saturday, January 2.",
    "Draft a text to the cleaners to confirm the open house on Saturday, January 2.",
    "Book the photographer for the open house on Saturday, January 2 at 1 PM.",
    "Book the photographer for the broker preview on Saturday, January 2.",
    "Schedule the cleaners for the photo shoot on Saturday, January 2.",
    "Request a showing for the Parkers before the open house on Saturday, January 2.",
    "Book the photographer for Open House on Saturday, January 2.",
    "Book the photographer for the Open House on Saturday, January 2.",
    "Draft the showing request to the listing agent for 5514 Tennyson St for Bettina Kroll on Saturday, January 2.",
    "By Saturday, January 2, the lender needs the form.",
    "Send Connie the HOA documents the seller promised by Saturday, January 2.",
    "Pull the comps, so I can send them to Rosalie before she signs by Saturday, January 2.",
    "Send the inspection report on Saturday, January 2.",
    // The fifth check, P1: a thing with a deadline of its own in front of "by".
    "Write a week by week plan for listing 88 Dahlia Ct by Saturday, January 2.",
    "Write a plan for getting 88 Dahlia Ct on the market by Saturday, January 2.",
    "Draft the offer for 14 Elm St with a closing by Saturday, January 2.",
    "Find three rentals in Lakewood available by Saturday, January 2.",
    "Find three condos for a move by Saturday, January 2.",
    "Get quotes from stagers for an install by Saturday, January 2.",
    "Post the listing with offers due Saturday, January 2.",
    "Create a flyer saying offers by Saturday, January 2.",
    "Pull the disclosures Connie owes the buyers by Saturday, January 2.",
    "Pull comps before Connie lists by Saturday, January 2.",
    "Get the keys to 14 Elm St. Connie moves in by Saturday, January 2.",
    "Draft a short text to Connie about the inspection objection due Saturday, January 2.",
    "Summarize the offers with responses by Saturday, January 2.",
    // Q2 of the sixth check: what a letter asks of somebody else, by that person's day.
    "Draft a text for me to send Connie asking for her pay stubs by Saturday, January 2.",
    "Email Connie the disclosure packet for signature and return by Saturday, January 2.",
    "Draft the offer for 14 Elm St so I can send Tom an offer with a closing by Saturday, January 2.",
    "Send Connie a text requesting her signature by Saturday, January 2.",
    "Send the seller a letter offering closing by Saturday, January 2.",
    "Send Connie a letter confirming possession by Saturday, January 2.",
    "Draft a letter requesting the tenants sign and return the form by Saturday, January 2.",
    "Draft a message for us to send the agents calling for offers by Saturday, January 2.",
    // T5 and T7 of the seventh check: what the other person has to do by a day.
    "Draft a text for me to send Connie to remind her to sign by Saturday, January 2.",
    "Draft a letter for me to send the tenants to move out by Saturday, January 2.",
    "Draft a note so I can send it to Tom to accept by Saturday, January 2.",
    "Send the listing agent an offer closing by Saturday, January 2.",
    "Email two vendors the scope and submit a bid by Saturday, January 2.",
    "Send Tom the contract Connie signs by Saturday, January 2.",
    "Send Connie two homes ready by Saturday, January 2.",
    "Email Connie the paperwork and return by Saturday, January 2.",
    // T6: a showing that stands, told to somebody who does not hold it.
    "Draft a message to Rosa Diaz confirming the showing on Saturday, January 2 and asking for a cleaning before it.",
    "Draft a message to the photographer for the showing on Saturday, January 2.",
    "Text Maria Lopez for the showing on Saturday, January 2.",
    "Draft a message confirming the final walkthrough on Saturday, January 2.",
    // Q3: somebody is written to about an event that is not theirs.
    "Text Maria Lopez about the showing at 88 Dahlia Ct on Saturday, January 2. She cleans before it.",
    "Draft a message to Rosa Diaz confirming the final walkthrough on Saturday, January 2 and asking for a cleaning before it.",
    "Email the stager about the appraisal of 88 Dahlia Ct on Saturday, January 2.",
    // P2 and P6: a looser time, or words about the old day, behind the date.
    "Book the photographer for 88 Dahlia Ct for Saturday, January 2 at 10 and send me his name.",
    "Ask the listing agent for a showing of 14 Elm St on Saturday, January 2 after 1 PM.",
    "Ask the listing agent for a showing of 14 Elm St on Saturday, January 2 in the morning.",
    "Ask the listing agent for a showing of 14 Elm St on Saturday, January 2, any time after 3 PM.",
    "Send it by Saturday, January 2 in the morning.",
    "Deliver by Saturday, January 2, the day of the open house.",
    "Send it by Saturday, January 2 before the 4 PM listing appointment.",
    "Ask the listing agent for a showing of 14 Elm St on Saturday, January 2 before the open house at noon.",
    "Deliver by Saturday, January 2, when the open house starts.",
    "Send it by Saturday, January 2 for the tour that afternoon.",
    // P3: a vendor booked for somebody else's event, an address that swallows the next sentence, no word of asking.
    "Draft a booking request to the stager for the photo shoot on Saturday, January 2.",
    "Draft a message to the stager about the photo shoot at 88 Dahlia Ct on Saturday, January 2.",
    "Book the photographer for 88 Dahlia Ct. Open house on Saturday, January 2.",
    "Book the photographer for 88 Dahlia Ct open house on Saturday, January 2.",
    "Book the photographer for 88 Dahlia Ct launch on Saturday, January 2.",
    "Schedule the cleaners. Final walkthrough on Saturday, January 2.",
    "Book a handyman. The home inspection on Saturday, January 2.",
    "Order the sign. Photo shoot on Saturday, January 2.",
    "Book the photographer for 14 Elm St. Listing appointment on Saturday, January 2.",
    "Book the photographer with Open House on Saturday, January 2.",
    "Book the stager with Photo Day on Saturday, January 2.",
    "Ask the listing agent for feedback after the showing on Saturday, January 2.",
    "Draft the request for the Saturday, January 2 showing.",
  ])
    same(text, ...flyers);
  // The very thing asked for, in the words the model writes.
  const move = ["Diane will have Patrick book a showing for Tuesday, December 29 at 10:30 AM.", "Diane will have Patrick book a showing for Wednesday, December 30 at 1 PM.", "2026-12-30"] as const;
  for (const ask of [
    "Ask the listing agent for a showing of 4127 Vallejo St on",
    "Call the listing agent and book a showing of 905 Glenmoor Ct number 12 for",
    "Contact the listing agent to book a showing of 905 Glenmoor Ct number 12 for",
    "Draft a showing request for 3306 Ivy St for",
    "Request a showing of the brick house at 518 Monroe St for",
    "Ask the listing agent to confirm a showing of the ranch at 3380 Hudson St for",
    "Draft a message to Carl Jensen asking him to move the pre-listing inspection of 1650 Xavier St to",
    "Draft the showing request to the listing agent for the Maple St condo on",
    "Draft the showing request to the Ballard condo listing agent for",
    "Book the stager for 9 Alder Way for",
    "Draft a booking request to an inspector for an inspection at the 41st Ave house on",
    "Draft the booking request for a listing photo shoot at the 12 Alder Ct condo on",
    "Book the photographer for 57 Marlow Ct for",
    "Draft a message to the inspector confirming the home inspection at 1427 Quince St for",
    "Move the pre-listing inspection of 1650 Xavier St to",
    "Book the photographer for",
  ]) {
    const text = `${ask} Tuesday, December 29 at 10:30 AM, for Morgan to send.`;
    assert.equal(read(text, ...move, "for"), `${ask} ~Tuesday, December 29 at 10:30 AM~Wednesday, December 30 at 1 PM, for Morgan to send.`, ask);
    // A request whose day is a deadline now says nothing of the day of the showing.
    assert.equal(read(text, ...move, "by"), text, ask);
    assert.equal(read(text, ...move, "before"), text, ask);
  }
  // The deadline of this very work.
  const late = ["Diane will send the list by Monday, December 28.", "Diane will send the list by Wednesday, December 30.", "2026-12-30"] as const;
  for (const ask of ["Send the list to Connie by", "Three sales near 88 Dahlia Ct. Deliver by", "Pull three comps and send them to Connie by", "Pull three comps, so I can send them to Connie by", "Draft the email, for me to send by", "Due", "Send it by", "Send Connie the HOA documents by", "Email the signed disclosure packet to the title company by", "Pull the comps, then send them by"]) {
    assert.equal(read(`${ask} Monday, December 28.`, ...late, "by"), `${ask} ~Monday, December 28~Wednesday, December 30.`, ask);
    assert.equal(read(`${ask} Monday, December 28.`, ...late, "for"), `${ask} Monday, December 28.`, ask);
  }
  // A title has no request with it: its day is not struck.
  assert.equal(marked(amountParts("Send the list by Monday, December 28", null, [{ before: late[0], statement: late[1], day: late[2] }], "2026-12-24")), "Send the list by Monday, December 28");
});

test("N2 of the fourth check: a day she corrected in another note strikes the same thing, and never the day or a deadline of the request", () => {
  const fact = (before: string, statement: string) => ({ ...change(statement, before), before, statement, by_user: true });
  const read = (text: string, changes: ChangedSince[], hand: { day_kind: string; promised: string; day_first?: string } | null = null) => marked(amountParts(text, changes, [], "2026-12-24", hand));
  const closing = [fact("The closing is on Friday, January 15.", "The closing is on Wednesday, January 20.")];
  const open = [fact("The open house is on Saturday, January 2 at 1 PM.", "The open house is on Saturday, January 9 at 1 PM.")];
  const checklist = "One page closing checklist for Connie. Send it by Friday, January 15.";
  assert.equal(read(checklist, closing, { day_kind: "by", promised: "2027-01-15" }), checklist);
  assert.equal(read(checklist, closing), checklist);
  assert.equal(read("Printed by Saturday, January 2.", open, { day_kind: "by", promised: "2027-01-02" }), "Printed by Saturday, January 2.");
  // The day of the request, wherever it stands.
  assert.equal(read("Find cleaners for the open house on Saturday, January 2.", open, { day_kind: "for", promised: "2027-01-02" }), "Find cleaners for the open house on Saturday, January 2.");
  assert.equal(read("Find cleaners for the open house on Saturday, January 2.", open, { day_kind: "for", promised: "2026-12-30", day_first: "2027-01-02" }), "Find cleaners for the open house on Saturday, January 2.");
  // The same thing, on another day than the request.
  assert.equal(read("Flyer for the open house on Saturday, January 2 at 1 PM.", open, { day_kind: "by", promised: "2026-12-30" }), "Flyer for the open house on ~Saturday, January 2 at 1 PM~Saturday, January 9 at 1 PM.");
  // The date in front of the event: nothing in front of it carries it. As it stands.
  assert.equal(read("Make flyers for the January 2 open house", open, { day_kind: "by", promised: "2026-12-30" }), "Make flyers for the January 2 open house");
  // The fifth check, P4: another home, another thing with one word in common, and an hour written twice.
  const elm = [fact("The open house at 14 Elm St is on Saturday, January 2.", "The open house at 14 Elm St is on Saturday, January 9.")];
  assert.equal(read("Create a flyer for the open house at 88 Dahlia Ct on Saturday, January 2.", elm, { day_kind: "by", promised: "2026-12-30" }), "Create a flyer for the open house at 88 Dahlia Ct on Saturday, January 2.");
  assert.equal(read("Create a flyer for the open house at 14 Elm St on Saturday, January 2.", elm, { day_kind: "by", promised: "2026-12-30" }), "Create a flyer for the open house at 14 Elm St on ~Saturday, January 2~Saturday, January 9.");
  const close = [fact("The buyers want to close on Friday, January 15.", "The buyers want to close on Wednesday, January 20.")];
  assert.equal(read("The buyers do the final walkthrough on Friday, January 15.", close), "The buyers do the final walkthrough on Friday, January 15.");
  const loan = [fact("The loan closing is on Friday, January 15.", "The loan closing is on Friday, January 22.")];
  assert.equal(read("The loan rate lock ends on Friday, January 15.", loan), "The loan rate lock ends on Friday, January 15.");
  // Q4 of the sixth check: two things with the same last word on one day.
  const still = (text: string, was: string, is: string) => assert.equal(read(text, [fact(was, is)]), text);
  still("Checklist for the purchase closing on Friday, January 15.", "The sale closing is on Friday, January 15.", "The sale closing is on Wednesday, January 20.");
  still("Write a checklist for the sewer inspection on Thursday, January 7.", "The home inspection is on Thursday, January 7.", "The home inspection is on Monday, January 11.");
  still("Send tips for the drone photos on Thursday, January 7.", "The photos are on Thursday, January 7.", "The photos are on Monday, January 11.");
  still("Remind Connie that the inspection deadline is on Monday, January 4 at 5 PM.", "The offer deadline is on Monday, January 4 at 5 PM.", "The offer deadline is on Tuesday, January 5 at 5 PM.");
  still("Prepare notes for Diane's meeting with the lender on Monday, January 4.", "Connie's meeting with the lender is on Monday, January 4.", "Connie's meeting with the lender is on Tuesday, January 5.");
  still("Confirm the second showing on Monday, January 4.", "The first showing is on Monday, January 4.", "The first showing is on Tuesday, January 5.");
  still("The buyer signs on Monday, January 4.", "Connie signs on Monday, January 4.", "Connie signs on Tuesday, January 5.");
  still("Create a flyer for the open house on Saturday, January 2.", "The open house at 14 Elm St is on Saturday, January 2.", "The open house at 14 Elm St is on Saturday, January 9.");
  // T8 of the seventh check: words that stand with the carrying word only in the instruction.
  still("Checklist for the closing on the new house on Thursday, January 7.", "The closing is on Thursday, January 7.", "The closing is on Monday, January 11.");
  still("Remind Connie of the counter offer deadline on Monday, January 4.", "The offer deadline is on Monday, January 4.", "The offer deadline is on Tuesday, January 5.");
  still("Meet the appraiser for the appraisal on Thursday, January 7 at 9 AM, arrive 1:30.", "The appraisal is on Thursday, January 7 at 9 AM.", "The appraisal is on Monday, January 11 at 9 AM.");
  assert.equal(read("Checklist for the sale closing on Friday, January 15.", [fact("The sale closing is on Friday, January 15.", "The sale closing is on Wednesday, January 20.")]), "Checklist for the sale closing on ~Friday, January 15~Wednesday, January 20.");
  // V1 of the eighth check: a word with a capital letter in front of the carrying word is compared like any other.
  still("One page checklist for the Dahlia closing on Friday, January 15. Include the wire details.", "The Newton closing is on Friday, January 15.", "The Newton closing is on Wednesday, January 20.");
  still("One page checklist for the Dahlia closing on Friday, January 15.", "The closing is on Friday, January 15.", "The closing is on Wednesday, January 20.");
  still("Purchase closing on Friday, January 15. One page checklist for Connie.", "The closing is on Friday, January 15.", "The closing is on Wednesday, January 20.");
  still("One page on what to expect. Sewer inspection on Thursday, January 7.", "The home inspection is on Thursday, January 7.", "The home inspection is on Monday, January 11.");
  still("One page on what to expect at the FHA inspection on Thursday, January 7.", "The home inspection is on Thursday, January 7.", "The home inspection is on Monday, January 11.");
  still("Checklist and flyer for the Dahlia open house on Saturday, January 2.", "The Newton open house is on Saturday, January 2.", "The Newton open house is on Saturday, January 9.");
  still("Agenda for the HOA meeting on Monday, January 4.", "The meeting is on Monday, January 4.", "The meeting is on Tuesday, January 5.");
  const hours = [fact("The open house is on Saturday, January 2 at 1 PM.", "The open house is on Saturday, January 9 at 11 AM.")];
  assert.equal(read("Flyer for the open house on Saturday, January 2, 1 to 3 PM.", hours), "Flyer for the open house on Saturday, January 2, 1 to 3 PM.");
  // Another thing on the same day.
  assert.equal(read("Remind Connie. The appraisal is on Saturday, January 2.", open, { day_kind: "by", promised: "2026-12-30" }), "Remind Connie. The appraisal is on Saturday, January 2.");
});

test("N1 and N3: a date that is only mentioned, or only left out, strikes nothing", () => {
  const same = (text: string, before: string, statement: string, day?: string) => {
    for (const day_kind of ["by", "for", "before"]) assert.equal(marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24", { day_kind, promised: day })), text, statement);
  };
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
  // A later conversation gave the request new words with its own day, and then she moved it: the day before the move is the one in the instruction.
  const after = "You changed the day from Saturday, January 2 to Sunday, January 3.";
  assert.equal(mark(`${after}\n\n${showing}`, { day_kind: "for", day_first: "2026-12-30", promised: "2027-01-03" }), `${after}\n\n${showing.replace("Saturday, January 2 at 11 AM", "~Saturday, January 2 at 11 AM~Sunday, January 3")}`);
  // Moved once more, and back to the day of the instruction: neither day of the line is in it, and the day it names is the day it has.
  assert.equal(mark(`You changed the day from Sunday, January 3 to Monday, January 4.\n\n${showing}`, { day_kind: "for", day_first: "2026-12-30", promised: "2027-01-04" }), `You changed the day from Sunday, January 3 to Monday, January 4.\n\n${showing}`);
  assert.equal(mark(`You changed the day from Monday, January 4 to Saturday, January 2.\n\n${showing}`, { day_kind: "for", day_first: "2026-12-30", promised: "2027-01-02" }), `You changed the day from Monday, January 4 to Saturday, January 2.\n\n${showing}`);
  // A deadline, directly behind "by".
  assert.equal(mark(`${once}\n\nSend the list by January 2.`, { day_kind: "by", day_first: "2027-01-02", promised: "2027-01-03" }), `${once}\n\nSend the list by ~January 2~Sunday, January 3.`);
  // N2: the date of the open house or the appointment the work is for stays.
  const early = "You changed the day from Saturday, January 2 to Thursday, December 31.";
  const brochure = `${early}\n\nOne page brochure for the open house on Saturday, January 2 at 1 PM. Photos on the front.`;
  for (const day_kind of ["before", "by"]) assert.equal(mark(brochure, { day_kind, day_first: "2027-01-02", promised: "2026-12-31" }), brochure, day_kind);
  const cma = "You changed the day from Tuesday, January 5 to Monday, January 4.\n\nPrepare a CMA for the listing appointment with Connie on Tuesday, January 5 at 4 PM.";
  assert.equal(mark(cma, { day_kind: "by", day_first: "2027-01-05", promised: "2027-01-04" }), cma);
  // The fourth check: every wording of an event the work is for, and other people's deadlines, moved by hand.
  const moved2 = "You changed the day from Saturday, January 2 to Wednesday, December 30.";
  for (const ask of [
    "Order 50 flyers for an open house on Saturday, January 2.",
    "Order 50 flyers for the Saturday, January 2 open house.",
    "Order six signs for the open house. It is on Saturday, January 2.",
    "Find two cleaners. The photos are on Saturday, January 2.",
    "Find a photographer. The listing goes live on Saturday, January 2.",
    "Draft a text to the cleaners to confirm the open house on Saturday, January 2.",
    "Connie is away until January 2.",
    "Offers are due by January 2 at 5 PM.",
    "The inspection objection is due by January 2.",
    "Book the photographer for the open house on Saturday, January 2.",
  ])
    for (const day_kind of ["for", "by"]) assert.equal(mark(`${moved2}\n\n${ask}`, { day_kind, day_first: "2027-01-02", promised: "2026-12-30" }), `${moved2}\n\n${ask}`, `${day_kind}: ${ask}`);
  // M2: things ordered or booked for an event are "For" too, and the event keeps its date.
  const moved = "You changed the day from Saturday, January 2 to Wednesday, December 30.";
  for (const ask of ["Order 50 flyers for the open house on Saturday, January 2 at 1 PM.", "Design the open house flyers for Saturday, January 2 at 1 PM.", "Book the cleaners for the open house on Saturday, January 2.", "Schedule the social posts for the open house on Saturday, January 2 at 1 PM."])
    assert.equal(mark(`${moved}\n\n${ask}`, { day_kind: "for", day_first: "2027-01-02", promised: "2026-12-30" }), `${moved}\n\n${ask}`, ask);
  // M9: the instruction names two days. Which one is the first day is not certain.
  const later = "You changed the day from Wednesday, January 6 to Thursday, January 7.\n\nAsk for a showing of 14 Elm St on Wednesday, January 6 at 2 PM. Not January 5, Connie works.";
  assert.equal(mark(later, { day_kind: "for", day_first: "2027-01-05", promised: "2027-01-07" }), later);
  // M10: somebody else's deadline.
  const lender = "You changed the day from Tuesday, December 29 to Wednesday, December 30.\n\nThree sales. The lender needs the form by December 29.";
  assert.equal(mark(lender, { day_kind: "by", day_first: "2026-12-29", promised: "2026-12-30" }), lender);
  // No line of a day moved by hand, no first day, or back on the first day: as it stands.
  assert.equal(mark(showing, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-03" }), showing);
  assert.equal(mark(`${once}\n\n${showing}`, { day_kind: "for", day_first: null, promised: "2027-01-03" }), `${once}\n\n${showing}`);
  assert.equal(mark(`${once}\n\n${showing}`, { day_kind: "for", day_first: "2027-01-02", promised: "2027-01-02" }), `${once}\n\n${showing}`);
});

test("V31: what somebody is comfortable offering is an offer", () => {
  assert.equal(read("Summarize the offer terms at $485,000", change("Walt is comfortable offering $485,000 for the house.", "Walt is comfortable offering $480,000 for the house.")), "Summarize the offer terms at ~$485,000~$480,000");
});

/** The same with her correction of the note the request was written from. */
const own = (text: string, before: string, statement: string, ...changes: ChangedSince[]) => amountParts(text, changes, [{ before, statement }], "2026-12-25").map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
const LETTER = "Ruth will write a counter offer letter for 12 Cedar Lane at $615,000 by Saturday, January 2.";

test("rv2-1: an amount she corrected on the promise itself is struck wherever the request means it", () => {
  const to = (price: string) => LETTER.replace("$615,000", price);
  assert.equal(own("Counter offer price is $615,000. Say $615,000 twice.", LETTER, to("$612,000")), "Counter offer price is ~$615,000~$612,000. Say ~$615,000~$612,000 twice.");
  assert.equal(own("Counter at $615K", LETTER, to("612,000")), "Counter at ~$615K~612,000");
  // Another figure of the same size, what was, and a price another note gives now.
  for (const text of ["The list price is $615,000.", "14 Oak sold for $615,000.", "It was $615,000."]) assert.equal(own(text, LETTER, to("$612,000")), text);
  assert.equal(own("Counter at $615,000", LETTER, to("$612,000"), change("The list price is $620,000.", "The list price is $615,000.")), "Counter at $615,000");
  // She corrected the price and the note beside it.
  assert.equal(own("Counter at $615,000", LETTER, to("$612,000"), change("Harold will counter at $615,000.", "Harold will counter at $612,000.")), "Counter at ~$615,000~$612,000");
  // Two amounts, each in its place. In a new sentence nobody can tell which is which.
  assert.equal(own("$615,000 with $10,000 earnest money", "Counter at $615,000 with $10,000 earnest money.", "Counter at $612,000 with $12,000 earnest money."), "~$615,000~$612,000 with ~$10,000~$12,000 earnest money");
  assert.equal(own("Counter at $615,000", "Counter at $615,000 with $10,000 earnest money.", "Go to $612,000 and $12,000 earnest money."), "Counter at $615,000");
});

test("rv2-1: what a draft still says of a price or a day she corrected", () => {
  const says = (draft: string, statement: string) => stillThere(draft, correctedAway(LETTER, statement, "2026-12-25")).map((c) => [c.is, c.now]);
  const fixed = LETTER.replace("$615,000", "$612,000");
  assert.deepEqual(says("My seller proposes a counter offer at $615,000.", fixed), [["$615,000", "$612,000"]]);
  assert.deepEqual(says("We counter at 615,000 dollars net of closing costs.", fixed), [["615,000", "$612,000"]]);
  assert.deepEqual(says("We counter at $612,000. The home was listed at $615,000 and 9 Elm St sold for $615,000.", fixed), []);
  assert.deepEqual(says("Terms by Jan 2, please.", LETTER.replace("Saturday, January 2", "Monday, January 4")), [["Jan 2", "Monday, January 4"]]);
  // She took the price out of it.
  assert.deepEqual(says("We counter at $615,000.", LETTER.replace(" at $615,000", "")), [["$615,000", null]]);
});

test("d54: the day a request is for is struck in the words the model writes around it, and never the day of something else", () => {
  const read = (text: string, before: string, statement: string, day: string, day_kind = "for") => marked(amountParts(text, null, [{ before, statement, day }], "2026-12-24", { day_kind, promised: day }));
  const [old, now] = ["Thursday, January 14 at 1 PM", "Tuesday, January 19 at 10 AM"];
  const shoot = [`Edith will book the photographer for ${old}.`, `Edith will book the photographer for ${now}.`, "2027-01-19"] as const;
  for (const text of [
    "Draft a booking request to a photographer for the Birch Hollow Road house on #. Ask them to confirm the time and their fee.",
    "Draft the request asking a photographer to shoot the Quarry Hill Road house on #, so June can send it.",
    "Draft the request to the photographer for photos at the Birch Hollow Road house on #, for Ruth to send.",
    "Draft the booking request for a photo shoot at the Birch Hollow Road house on #, for Ruth to send to the photographer.",
    "Ask the photographer for # at the Birch Hollow Road house, for the listing photos, and ask them to confirm the slot.",
  ])
    assert.equal(read(text.replace("#", old), ...shoot), text.replace("#", `~${old}~${now}`), text);
  // The older sentence said the hour in words.
  assert.equal(read(`Draft a booking request to a listing photographer for photos of 418 Juniper Lane on ${old}. Ask for their rate.`, "Photos at 418 Juniper Lane are set for Thursday, January 14 at 1 in the afternoon.", `Peggy will shoot the photos at 418 Juniper Lane on ${now}.`, "2027-01-19"), `Draft a booking request to a listing photographer for photos of 418 Juniper Lane on ~${old}~${now}. Ask for their rate.`);
  for (const text of [
    `Draft a booking request to a photographer for the open house on ${old}.`,
    `Draft a booking request to a photographer for the Open House on ${old}.`,
    `Draft a booking request to a photographer for Nora's closing on ${old}.`,
    `Find a photographer. The painters come on ${old}.`,
    `Order a sign. It is on ${old}.`,
    `Draft a booking request to a photographer for the house on Thursday, January 14 at 3 PM.`,
    `Draft a booking request to a photographer for the house on Thursday, January 14 in the morning.`,
  ])
    assert.equal(read(text, ...shoot), text);
  // The same words when the day is a deadline: that one did not move.
  assert.equal(read(`Draft a booking request to a photographer for the house on ${old}.`, ...shoot.slice(0, 2) as [string, string], "2027-01-19", "by"), `Draft a booking request to a photographer for the house on ${old}.`);
  // "So Ruth can send them by": the deadline of the promise, by the name in it.
  const names = ["Ruth will send June the names of three painters by Thursday, January 7.", "Ruth will send June the names of three painters by Wednesday, December 30.", "2026-12-30", "by"] as const;
  assert.equal(read("Look up three painters, in a short list Ruth can send. Reviews too, so Ruth can send the list to June by Thursday, January 7.", ...names), "Look up three painters, in a short list Ruth can send. Reviews too, so Ruth can send the list to June by ~Thursday, January 7~Wednesday, December 30.");
  for (const text of ["Look up three painters, so June can send them to Tom by Thursday, January 7.", "Draft it, so Ruth can send Tom an offer closing by Thursday, January 7.", "Draft it, so Ruth can send June two homes ready by Thursday, January 7.", "Look up three painters. June needs them by Thursday, January 7."]) assert.equal(read(text, ...names), text);
});

test("d66: the figures of a note that is no longer true are struck with nothing in their place, once the VA has removed it", () => {
  const said = "Nora offers $455,000 for 12 Pine Street on January 12.";
  const gone = (checked: boolean): ChangedSince => ({ ...change(null, `No longer true: ${said}`), checked, away: correctedAway(said, "", "2026-12-24") });
  const parts = (text: string, checked = true) => amountParts(text, [gone(checked)], [], "2026-12-24");
  const struck = (text: string, checked = true) => parts(text, checked).filter((p) => p.now !== undefined).map((p) => [p.text, p.now]);
  assert.deepEqual(struck("State the offer amount of $455,000. Visit on January 12."), [["$455,000", ""], ["January 12", ""]]);
  assert.deepEqual(struck("State the offer amount of $455,000.", false), []);
  // Another figure that happens to be the same, and a deadline.
  assert.deepEqual(struck("Their budget is $455,000. The house is listed at $455,000. Send it by January 12."), []);
  assert.equal(asItStands(parts("State the offer amount of $455,000. Visit on January 12.")), "State the offer amount of [ADD: the amount]. Visit on [ADD: the day].");
});

test("e4: an address in the changed note never carries its day, and a checked newer note strikes it as her own correction does", () => {
  const read = (text: string, was: string, is: string, more: Partial<ChangedSince> = { by_user: true }) => marked(amountParts(text, [{ ...change(was, is), ...more }], [], "2026-12-25"));
  const [was, is] = ["The inspection at 9 Elm Street is on Tuesday, January 12.", "The inspection at 9 Elm Street is on Friday, January 15."];
  const ask = "State the offer amount of $455,000 and the inspection on January 12.";
  const struck = "State the offer amount of $455,000 and the inspection on ~January 12~Friday, January 15.";
  assert.equal(read(ask, was, is), struck);
  assert.equal(read(ask, was, is, { checked: true }), struck);
  // The reading of a newer conversation often keeps only the day of what stood before.
  for (const day of ["January 12", "Tuesday, January 12"]) {
    assert.equal(read(ask, day, is, { checked: true }), struck, day);
    assert.equal(read("Say that the closing is on January 12.", day, is, { checked: true }), "Say that the closing is on January 12.");
    assert.equal(read(ask, day, is, { checked: false }), ask);
  }
  // Nobody has checked the newer conversation yet.
  assert.equal(read(ask, was, is, { checked: false }), ask);
  for (const place of ["at 14 Bear Trail", "for 9 Elm St.", "at Birch Hollow Road", "at 22 Garnet"]) assert.equal(read(ask, was.replace("at 9 Elm Street", place), is.replace("at 9 Elm Street", place)), struck, place);
  // The address stands in the instruction too, in front of the day or behind it.
  assert.equal(read("Remind Vera of the inspection at 9 Elm Street on January 12.", was, is), "Remind Vera of the inspection at 9 Elm Street on ~January 12~Friday, January 15.");
  assert.equal(read("Remind Vera of the inspection on January 12 at 9 Elm Street.", was, is), "Remind Vera of the inspection on ~January 12~Friday, January 15 at 9 Elm Street.");
  // Another home, another thing on that day, and what two homes can have on one day.
  for (const text of ["Remind Vera of the inspection at 40 Oak Road on January 12.", "Say that the closing is on January 12.", "Remind Vera of the sewer inspection on January 12."]) assert.equal(read(text, was, is), text);
  const showing = "Remind Vera of the showing on January 12.";
  assert.equal(read(showing, was.replace("inspection", "showing"), is.replace("inspection", "showing")), showing);
  // The newer note gives its day to something else.
  assert.equal(read(ask, was, "The inspection at 9 Elm Street is done and the appraisal is on Friday, January 15.", { checked: true }), ask);
});

test("e1: what stands in front of a comma is another thing than the day behind it, unless it says which deal it is", () => {
  const closing = { ...change("Leo wants the closing on Friday, January 29.", "Closing is on Friday, February 5."), by_user: true };
  const strike = (text: string) => amountParts(text, [closing], [], "2026-12-25").map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
  assert.equal(strike("Offer price $450,000, closing on Friday, January 29."), "Offer price $450,000, closing on ~Friday, January 29~Friday, February 5.");
  for (const text of ["For the purchase on Oak Street, closing on Friday, January 29.", "Offer price $450,000, inspection on Friday, January 29.", "Offer price $450,000, purchase closing on Friday, January 29."]) assert.equal(strike(text), text);
});

test("f11: a unit, a city and a condo belong to the place and carry no day either", () => {
  const read = (text: string, place: string, thing = "closing") => {
    const said = (day: string) => `The ${thing} ${place} is on ${day}.`;
    return marked(amountParts(text, [{ ...change(said("Friday, January 15"), said("Friday, January 22")), by_user: true }], [], "2026-12-25"));
  };
  const places = ["at 118 Fern St, Unit 3", "at 9 Elm Street Unit 3", "at 55 Ocean Blvd Unit 1204", "at 9 Elm Street, Suite 2", "at 9 Elm Street in Burbank", "at 9 Elm Street, Burbank,", "at 9 Elm Street, Unit 3, Studio City,", "at 9 Elm Street condo", "at the condo on Elm Street", "at the condo at 9 Elm Street"];
  for (const place of places) {
    assert.equal(read("Remind Walt of the closing on January 15.", place), "Remind Walt of the closing on ~January 15~Friday, January 22.", place);
    // Another thing on that day stays.
    assert.equal(read("Remind Walt of the inspection on January 15.", place), "Remind Walt of the inspection on January 15.", place);
  }
  assert.equal(read(`Remind Walt of the closing ${places[0]} on January 15.`, places[0]), `Remind Walt of the closing ${places[0]} on ~January 15~Friday, January 22.`);
  // The condo is no place there, and a thing written large behind an address is no city.
  assert.equal(read("Remind Walt of the closing on January 15.", "at 9 Elm Street", "condo closing"), "Remind Walt of the closing on January 15.");
  const large = { ...change("For 9 Elm Street, Inspection is on January 15.", "For 9 Elm Street, Inspection is on January 22."), by_user: true };
  assert.equal(marked(amountParts("Remind Walt of the closing on January 15.", [large], [], "2026-12-25")), "Remind Walt of the closing on January 15.");
});

test("f20: an amount typed without its sign is struck, and one that is a size is not", () => {
  const own = { before: "Their top budget is 640,000.", statement: "Their top budget is $650,000." };
  const read = (text: string) => marked(amountParts(text, [], [own], "2026-12-25"));
  assert.equal(read("Find three homes within Dora's top budget of 640,000."), "Find three homes within Dora's top budget of ~640,000~$650,000.");
  assert.equal(read("Find three homes within Dora's top budget of $640,000."), "Find three homes within Dora's top budget of ~$640,000~$650,000.");
  assert.equal(marked(amountParts("Their top budget is 640,000.", [{ ...change(own.before, "Their top budget is 650,000."), by_user: true }], [], "2026-12-25")), "Their top budget is ~640,000~650,000.");
  const lot = { before: "They want a 12,000 sq ft lot at a good price.", statement: "They want a 15,000 sq ft lot at a good price." };
  assert.equal(marked(amountParts("Find a 12,000 sq ft lot at a good price.", [], [lot], "2026-12-25")), "Find a 12,000 sq ft lot at a good price.");
});

/** An instruction whose promise moved by hand, with the day of both sentences written where # stands. */
const movedByHand = (text: string, promise: string, [old, now]: [string, string], [from, to]: [string, string], day_kind = "by") => marked(amountParts(text.replaceAll("#", old), null, [{ before: promise.replace("#", old), statement: promise.replace("#", now), day: to, by_hand: true }], "2026-12-26", { day_kind, day_first: from, promised: to }));

test("I1: the older day of a promise is struck behind by, whoever sends it, and its hour goes with it", () => {
  const days = [["Tuesday, December 29 at 3 PM", "Thursday, December 31 at 11 AM"], ["2026-12-29", "2026-12-31"]] as [[string, string], [string, string]];
  const promise = "Ruth will send Helen the listing description by #.";
  const read = (text: string, said = promise, kind = "by") => movedByHand(text, said, ...days, kind);
  const struck = `~${days[0][0]}~${days[0][1]}`;
  for (const text of [
    "Write a listing description. Ruth will review it and send it to Helen by #.",
    "Jarvis will review and send it by #.",
    "Ruth will send the listing description to Helen by #.",
    "Ruth reviews it and sends it by #.",
    "Put it in a short message Ruth can send to Owen and Priya by #.",
    "Two paragraphs, ready to send to Helen by #.",
    "Ask the agent for the text, so it can be sent to Helen by #.",
    "Say that the listing description will reach Dana from Ruth by #.",
    "Say that the listing description will reach Dana by #.",
    "Ruth will send it to Helen no later than #.",
    "Ruth will send it to Helen not later than #.",
    "Ruth will send it to Helen on or before #.",
    "Ruth will send it to Helen before #.",
    "Send it to Helen before #.",
    "Order it by #.",
  ]) assert.equal(read(text), text.replace("#", struck), text);
  // No promise sentence is known for certain: only what names no other work.
  const due = (text: string) => read(text, "Due #.");
  for (const text of ["Say that Paula's signed tax forms will reach Dana from Nora by #.", "Nora will review and send it by #."]) assert.equal(due(text), text.replace("#", struck), text);
  // The line of her correction and the deadline below it are both the promise.
  assert.equal(read("Corrected by Ruth: Ruth will send Helen the listing description by #.\n\nThree paragraphs. Deliver by #."), `Corrected by Ruth: Ruth will send Helen the listing description by ${struck}.\n\nThree paragraphs. Deliver by ${struck}.`);
  // The same day, given to somebody or something else.
  for (const text of [
    "June will send it to Tom by #.",
    "Helen will review it and send it to Tom by #.",
    "Helen will sign it and return it by #.",
    "The lender needs it by #.",
    "Say that the appraiser's report will reach Dana by #.",
    "Say that the keys will reach Dana from Tom by #.",
    "Remind Paula that Tom will review and send it by #.",
    "The contract says Ruth will send the deposit by #.",
    "Ask the lender for papers that are ready to send to Tom by #.",
    "Ask if they can be sent by #.",
    "Say that Ruth will send the offer closing by #.",
    "Ruth will have an answer from the lender by #.",
    "Write a listing description for the open house on #.",
    "The inspection is on #. Ruth will send it.",
    "Offers are due by #.",
  ]) assert.equal(read(text), text.replace("#", days[0][0]), text);
  // Before a day can be the day a thing happens on. The word has to be the same.
  assert.equal(read("Put it in a message Ruth can send to Gwen before #.", "Ruth will send Gwen three sales before #.", "before"), `Put it in a message Ruth can send to Gwen before ${struck}.`);
  assert.equal(read("Put it in a message Ruth can send to Gwen before the closing on #.", "Ruth will send Gwen three sales before the closing on #.", "before"), `Put it in a message Ruth can send to Gwen before the closing on ${days[0][0]}.`);
});

test("I2: the hour behind the older day of a thing is struck with it", () => {
  const note = (before: string, statement: string): ChangedSince => ({ ...change(before, statement), checked: true });
  const read = (text: string, before: string, statement: string) => marked(amountParts(text, [note(before, statement)], [], "2026-12-26"));
  const ask = "Draft an email to Abe confirming the home inspection at 58 Lindell Avenue on Wednesday, January 6 at 10 AM.";
  const [with_hour, without] = ["The home inspection at 58 Lindell Avenue is set for Friday, January 8 at 1 PM.", "The home inspection at 58 Lindell Avenue is set for Friday, January 8."];
  // The older note gives the day alone, or with the same hour. The new day has the hour the newer note gives, or none.
  for (const was of ["Wednesday, January 6", "Wednesday, January 6 at 10 AM"]) {
    assert.equal(read(ask, was, with_hour), ask.replace("Wednesday, January 6 at 10 AM", "~Wednesday, January 6 at 10 AM~Friday, January 8 at 1 PM"), was);
    assert.equal(read(ask, was, without), ask.replace("Wednesday, January 6 at 10 AM", "~Wednesday, January 6 at 10 AM~Friday, January 8"), was);
  }
  assert.equal(read("Remind Vera of the inspection on January 12 at 9 AM.", "The inspection at 9 Elm Street is on Tuesday, January 12.", "The inspection at 9 Elm Street is on Friday, January 15."), "Remind Vera of the inspection on ~January 12 at 9 AM~Friday, January 15.");
  // The hour is no house number: the same one does not make two homes one, and another one does not make one home two.
  const elm = "Confirm the home inspection at 9 Elm Street on Wednesday, January 6 at 10 AM.";
  for (const was of ["Wednesday, January 6", "Wednesday, January 6 at 10 AM"]) assert.equal(read(elm, was, "The home inspection at 58 Lindell Avenue is set for Friday, January 8 at 10 AM."), elm);
  assert.equal(read("Confirm the home inspection on Wednesday, January 6 at 10 AM.", "Wednesday, January 6", with_hour), "Confirm the home inspection on ~Wednesday, January 6 at 10 AM~Friday, January 8 at 1 PM.");
  // Two homes can have an open house on one day. The same hour tells that it is this one.
  const open = (hour: string) => read(`Flyer for the open house on Saturday, January 2${hour}.`, "The open house at 14 Elm St is on Saturday, January 2 at 1 PM.", "The open house at 14 Elm St is on Saturday, January 9 at 1 PM.");
  assert.equal(open(" at 1 PM"), "Flyer for the open house on ~Saturday, January 2 at 1 PM~Saturday, January 9 at 1 PM.");
  assert.equal(open(""), "Flyer for the open house on Saturday, January 2.");
  // Another hour than the older note gives, an hour left over, another thing and another home.
  assert.equal(read(ask, "Wednesday, January 6 at 9 AM", with_hour), ask);
  for (const text of ["Meet Abe for the home inspection on Wednesday, January 6 at 10 AM, arrive 9:30.", "Confirm the sewer inspection on Wednesday, January 6 at 10 AM.", "Confirm the appraisal on Wednesday, January 6 at 10 AM.", "Confirm the home inspection at 9 Elm Street on Wednesday, January 6 at 10 AM."]) assert.equal(read(text, "Wednesday, January 6", with_hour), text);
});

test("H33: the older day of a thing is struck when the request that has to be done before it moved to the same day", () => {
  const [old, now] = ["Monday, January 4 at 10 AM", "Tuesday, January 12 at 10 AM"];
  const visit: ChangedSince = { ...change(`Grace will be home for the photo visit at 22 Alder Street on ${old}.`, `The photo visit at 22 Alder Street is set for ${now}.`), checked: true };
  const own = (day: string) => ({ before: `Ruth will send Grace a checklist of what to clear away before the photo visit on ${old}.`, statement: `Ruth will send Grace the checklist of what to clear away before the photo visit on ${day}.` });
  const read = (text: string, promised = "2027-01-12", said = own(now)) => marked(amountParts(text, [visit], [{ ...said, day: promised }], "2026-12-26", { day_kind: "before", day_first: "2027-01-04", promised }));
  const ask = `Draft a checklist for Grace Kemp of what to clear away at 22 Alder Street before the photo visit on ${old}. Ruth will review it and send it to Grace.`;
  const struck = ask.replace(old, `~${old}~${now}`);
  assert.equal(read(ask), struck);
  // The promise gives the new day without its hour.
  assert.equal(read(ask, "2027-01-12", own("Tuesday, January 12")), struck);
  // The request went to another day than the visit, or the day belongs to something else.
  assert.equal(read(ask, "2027-01-08", own("Friday, January 8 at 10 AM")), ask);
  for (const text of [`Find cleaners for the open house on ${old}.`, `Send the list to Grace by ${old}.`]) assert.equal(read(text), text);
});

test("I3: who agreed to a thing, confirmed it or moved it does not stop the mark, and what says which one it is does", () => {
  const day = "Thursday, December 31 at 1 PM";
  const read = (text: string, statement: string) => marked(amountParts(text, [{ ...change("Wednesday, December 30 at 11 AM", statement), checked: true }], [], "2026-12-26"));
  const ask = "Draft an email to Nell confirming the photo session on Wednesday, December 30 at 11 AM, and the list price.";
  const struck = ask.replace("Wednesday, December 30 at 11 AM", `~Wednesday, December 30 at 11 AM~${day}`);
  for (const who of ["Nell agreed to the photo session at 58 Lindell Avenue on", "Connie confirmed the photo session for", "The photographer moved the photo session to", "Nora will hold the photo session at 58 Lindell Avenue on", "Nora holds the photo session on", "Ruth set the photo session for", "Nell and Bo scheduled the photo session for", "Nora booked the photo session for", "The photo session is now on"]) assert.equal(read(ask, `${who} ${day}.`), struck, who);
  const visit = "Write a checklist to get 18 Maple Court ready for the photo visit on Friday, January 8 at 10 AM.";
  assert.equal(marked(amountParts(visit, [{ ...change("Friday, January 8 at 10 AM", "Nora will hold the photo visit at 18 Maple Court on Wednesday, January 20 at 10 AM."), checked: true }], [], "2026-12-26")), visit.replace("Friday, January 8 at 10 AM", "~Friday, January 8 at 10 AM~Wednesday, January 20 at 10 AM"));
  // Another one of the kind, somebody whose trade tells which one, and a thing that is only planned.
  for (const other of ["Nell agreed to the second photo session on", "Nell agreed to the drone photo session on", "The drone pilot moved the photo session to", "Nell will move the photo session to", "Nell agreed to the inspection on", "Nell agreed to pay for the photo session on"]) assert.equal(read(ask, `${other} ${day}.`), ask, other);
  const inspection = "Confirm the inspection on Wednesday, December 30 at 11 AM.";
  for (const other of ["The roofer moved the inspection to", "Nell agreed to the sewer inspection on", "Nell confirmed the buyer's inspection for"]) assert.equal(read(inspection, `${other} ${day}.`), inspection, other);
});

test("I4: the day of details that begin with It is on belongs to the one thing the title names", () => {
  const [old, now] = ["Wednesday, December 30 at 10 AM", "Thursday, December 31 at 1 PM"];
  const read = (title: string, text: string, thing = "Home inspection is set for") => marked(amountParts(text, [{ ...change(`${thing} ${old} with inspector Tom Beale.`, `${thing} ${now} with inspector Tom Beale.`), by_user: true }], [], "2026-12-26", { title }));
  const title = "Write an email to Tom Beale to confirm the home inspection";
  const ask = `It is on ${old}. Ask him to look at the roof well.`;
  const struck = ask.replace(old, `~${old}~${now}`);
  assert.equal(read(title, ask), struck);
  for (const same of [`${title} at 9 Elm Street`, "Call Tom Beale about the home inspection", "Confirm the inspection"]) assert.equal(read(same, ask), struck, same);
  assert.equal(read("Remind Tom Beale of the photo visit", ask, "The photo visit is set for"), struck);
  assert.equal(read(title, ask.replace("on", "at 9 Elm Street on")), struck.replace("on", "at 9 Elm Street on"));
  assert.equal(read(title, `Ruth changed the day from Monday, December 28 to Tuesday, December 29.\n\n${ask}`), `Ruth changed the day from Monday, December 28 to Tuesday, December 29.\n\n${struck}`);
  // Another thing, several things, none, a paper about it, and a sentence that may speak of something said before it.
  for (const other of ["Write an email to Tom Beale to confirm the appraisal", "Write an email to Tom Beale to confirm the sewer inspection", "Write an email to Tom Beale about the inspection and the appraisal", "Order a cake for the open house after the inspection", "Write an email to Tom Beale", "Set up a call about the inspection", "Order lunch for after the inspection", "Send the inspection report"]) assert.equal(read(other, ask), ask, other);
  assert.equal(read(title, `Bring the ladder to the meeting. ${ask}`), `Bring the ladder to the meeting. ${ask}`);
  assert.equal(read(`${title} at 9 Elm Street`, ask, "The home inspection at 40 Oak Road is set for"), ask);
});

test("j9: an amount said of a house by its address is not the budget, and not the price of another house", () => {
  const budget = change("Connie's budget is up to $600,000.", "Connie's budget is now up to $650,000.");
  const maple = change("Connie wants to list 18 Maple Court at $600,000.", "Connie wants to list 18 Maple Court at $650,000.");
  const listed = change("They want to list at $600,000.", "They want to list at $650,000.");
  const shown = "Diane will show Connie 9 Oak Street, listed at $600,000, on Saturday.";
  for (const text of [shown, "Diane will show Connie the $600,000 condo on Pine Street.", "Diane will ask whether the sellers of 9 Oak Street would take $600,000.", "Tour 41 Quail Ridge, listed at $600,000, on December 30 at 2 PM.", "Tour 9 Oak Street listed at $600,000 within the budget."]) for (const c of [budget, maple, listed]) assert.equal(read(text, c), text);
  for (const c of [budget, maple]) assert.equal(read("Show 9 Oak St. at $600,000.", c), "Show 9 Oak St. at $600,000.");
  assert.equal(marked(amountParts(shown, [], [{ before: maple.before, statement: maple.statement }], "2026-12-26")), shown);
  // Without an address, with the address of the note, and where the clause says the same kind of figure as the note.
  const strikes = (text: string, c: ChangedSince) => assert.equal(read(text, c), text.replace("$600,000", "~$600,000~$650,000"));
  for (const text of ["Diane will send Connie homes under $600,000.", "9 Oak Street sold. Find homes under $600,000 by December 30 at 2 PM.", "Find homes under $600,000 with a yard, similar to 27 Cedar Ln.", "Find homes similar to 27 Cedar Ln, within the top budget of $600,000."]) strikes(text, budget);
  for (const text of ["Diane will write the listing text for 18 Maple Court at $600,000.", "Comps for 18 Maple Ct at $600,000", "The Maple Court house at $600,000", "Use the list price of $600,000."]) strikes(text, maple);
  for (const text of ["Diane will write the listing text for 18 Maple Court at $600,000.", "Diane will put 18 Maple Court on the market at $600,000."]) strikes(text, listed);
  strikes("Write the offer for 14 Birch Lane with $600,000 and closing on January 29", change("The offer price is $600,000.", "The offer price is $650,000."));
});

test("N2: the deadline of another thing keeps its day where Ruth will send it, give it or have it sent", () => {
  const days = [["Tuesday, December 29", "Thursday, December 31"], ["2026-12-29", "2026-12-31"]] as [[string, string], [string, string]];
  const read = (text: string, said = "Ruth will send Helen the listing description by #.") => movedByHand(text, said, ...days);
  const struck = `~${days[0][0]}~${days[0][1]}`;
  const recap = "Ruth will send Tess a recap email by # that lays out the next steps.";
  const forms = "Ruth will write an email to Dana Price saying that Paula's signed tax forms will reach Dana from Ruth by #.";
  for (const [text, said] of [
    ["Say that Ruth will send the net sheet to Paul by #."],
    ["Say that Ruth will send the net sheet to Paul by #.", recap],
    ["Tell Helen that Ruth will email the roofer by #."],
    ["Ruth will email Abe Lowe by #."],
    ["Ruth can get the loan papers by #."],
    ["Ruth will give the keys to Tom by #."],
    ["Remind Helen that Ruth will send the deposit by #."],
    ["Ruth will send the lender's form by #."],
    ["Write a text to Helen that Ruth will order the lockbox by #."],
    ["Mention the net sheet Ruth will send to Paul by #."],
    ["Ruth will send it to Helen and order the lockbox by #."],
    ["Say that the net sheet will reach Paul from Ruth by #."],
    // Somebody else has it ready, or does something first.
    ["Tom will have the disclosures ready to send to Dana by #."],
    ["Say that the lender will have the papers ready to send to Dana by #."],
    ["The seller signs the offer so it can be sent to the bank by #."],
    ["Ask Helen to sign the form so it can be sent to the bank by #."],
    ["Submit the offer before #."],
    ["Send the photos to the paper before #."],
  ] as [string, string?][]) assert.equal(read(text, said), text.replace("#", days[0][0]), text);
  for (const [text, said] of [
    ["Ruth will review it and send it to Helen by #."],
    ["Jarvis will review and send it by #."],
    ["Ruth will send them to Helen by #."],
    ["Ruth will give it to Helen by #."],
    ["Ruth will review it and send it, with the statements attached, by #."],
    ["Ruth will send Helen the listing description by #."],
    ["Ruth will review and send the recap by #.", recap],
    ["Ruth will send the list to Abel by #.", "Ruth will send Abel a list of three lenders by #."],
    ["Put them in a short message Ruth can send to Tess by #."],
    ["Build the list of four homes that Ruth will email to Dot by #.", "Ruth will email Dot a list of four homes by #."],
    ["Find three painters so Ruth can send the names to June by #."],
    ["Say that Paula's signed tax forms will reach Dana from Ruth by #.", forms],
    ["Have the package ready to send to Desmond by #."],
    ["Three sold homes near 77 Garfield Street, ready to send to Nadia by #."],
    ["Draft an email from Ruth asking for the disclosures, so they can be sent to Nora by #."],
    ["Send it to Helen before #."],
  ] as [string, string?][]) assert.equal(read(text, said), text.replace("#", struck), text);
  // Moved by a later conversation: every word of what is sent stands in the promise.
  const told = (text: string) => marked(amountParts(text.replace("#", days[0][0]), null, [{ before: `Ruth will send Helen the price summary by ${days[0][0]}.`, statement: `Ruth will send Helen the price summary by ${days[0][1]}.`, day: days[1][1] }], "2026-12-26", { day_kind: "by", day_first: days[1][0], promised: days[1][1] }));
  for (const [text, right] of [["Ruth will send the price summary to Helen by #.", true], ["Ruth will send the price sheet to Helen by #.", false], ["Say that the price sheet will reach Dana by #.", false]] as const) assert.equal(told(text), text.replace("#", right ? struck : days[0][0]), text);
  // Beside the day of another thing the request's own is struck alone.
  assert.equal(read("Write the recap. Say that Ruth will send Dana the loan forms by #. Ruth will review and send it by #.", recap), `Write the recap. Say that Ruth will send Dana the loan forms by ${days[0][0]}. Ruth will review and send it by ${struck}.`);
});

test("N3: It is on belongs to the thing of the title only behind a verb that is about the thing itself", () => {
  const [old, now] = ["Wednesday, December 30 at 11 AM", "Thursday, December 31 at 1 PM"];
  const ask = `It is on ${old}. Ask about parking.`;
  const read = (title: string, thing: string) => marked(amountParts(ask, [{ ...change(`The ${thing} is on ${old}.`, `The ${thing} is on ${now}.`), by_user: true }], [], "2026-12-26", { title }));
  for (const [title, thing] of [
    ["Confirm the home inspection", "home inspection"], ["Remind Tess of the closing", "closing"], ["Remind Tess and Paul about their closing", "closing"], ["Reschedule the appraisal", "appraisal"], ["Move the photo session at 9 Elm Street", "photo session"],
    ["Prepare Tess for the photo session", "photo session"], ["Attend the closing", "closing"], ["Tell the neighbors about the photo session", "photo session"], ["Email Tom Beale about the home inspection", "home inspection"], ["Text Paul about the appraisal at 31 Alder Lane", "appraisal"],
    ["Call the inspector about the home inspection", "home inspection"], ["Write to Paul about the appraisal", "appraisal"], ["Write an email to Tom Beale to confirm the home inspection", "home inspection"], ["Write a text to Owen and Priya about the home inspection", "home inspection"],
    ["Write Hal a text about the inspection", "inspection"], ["Draft the email to Abe Lowe confirming the home inspection", "home inspection"], ["Draft a text to Walt about the 118 Fern St inspection", "118 Fern St inspection"],
  ]) assert.equal(read(title, thing), ask.replace(old, `~${old}~${now}`), title);
  for (const [title, thing] of [
    ["Book the zoom about the closing", "closing"], ["Meet Paul about the appraisal", "appraisal"], ["Webinar on the home inspection", "home inspection"], ["Send Tess the listing for the talk on the appraisal", "appraisal"], ["Order flowers for the closing", "closing"],
    ["Order a gift basket for the closing", "closing"], ["Book the cleaners for the showing", "showing"], ["Pay the invoice for the home inspection", "home inspection"], ["Hire a van for the closing", "closing"], ["Get the keys from Paul for the home inspection", "home inspection"],
    ["Reserve a table for the closing", "closing"], ["Schedule a phone call about the closing", "closing"], ["Set up a meeting about the closing", "closing"], ["Confirm the zoom about the closing", "closing"], ["Remind Tess of the talk about the closing", "closing"], ["Email Paul about lunch before the closing", "closing"], ["Email Paul to meet about the closing", "closing"],
  ]) assert.equal(read(title, thing), ask, title);
});

test("N4: the older day is struck where the instruction says the promise again word for word, and in the User's own words", () => {
  const days = [["Monday, January 4", "Friday, January 8"], ["2027-01-04", "2027-01-08"]] as [[string, string], [string, string]];
  const read = (text: string, said: string) => movedByHand(text, said, ...days);
  const struck = `~${days[0][0]}~${days[0][1]}`;
  // The later conversation says the promise in other words than the first one. The instruction has the words of one of them.
  const [first, later] = ["Martha will send Hilda the listing description for 27 Heron Lane by #.", "Martha will write the listing description for 27 Heron Lane at $485,000 and send it to Hilda by #."];
  const told = (text: string) => marked(amountParts(text.replace("#", days[0][0]), null, [{ before: first.replace("#", days[0][0]), statement: later.replace("#", days[0][1]), day: days[1][1] }], "2026-12-26", { day_kind: "by", day_first: days[1][0], promised: days[1][1] }));
  for (const same of [first, later, `Ben set the day to Friday, January 8.\n\n${later}`]) assert.equal(told(same), same.replace("#", struck), same);
  for (const other of ["Martha will write the net sheet for 27 Heron Lane at $485,000 and send it to Paul by #.", "Martha will write the listing description for 27 Heron Lane at $485,000 and have the net sheet by #.", "Hilda says that Martha will write the listing description for 27 Heron Lane at $485,000 and pay for it by #."]) assert.equal(told(other), other.replace("#", days[0][0]), other);
  for (const own of ["I want to mail it by #.", "A card for Helen. I want to send it to Helen by #.", "We want to email them by #."]) assert.equal(read(own, "Due #."), own.replace("#", struck), own);
  for (const other of ["I want to mail the contract by #.", "I want to move by #.", "Helen says I want to mail it by #.", "Helen wants to mail it by #."]) assert.equal(read(other, "Due #."), other.replace("#", days[0][0]), other);
});

test("k4: a changed list price without an address strikes the older one in the work for the client's own house", () => {
  const own = [
    "Diane will send Connie comparable sales for 318 Yarrow St at the # list price by Monday, December 28.", "Diane will send Connie comparable sales for 318 Yarrow St that support the # price by Monday.",
    "Diane will change the list price of 318 Yarrow St to #.", "Diane will send Connie the net sheet for 318 Yarrow St at #.", "Diane will make the flyer for 318 Yarrow St at #.", "Diane will enter 318 Yarrow St in the MLS at #.",
    "Diane will write the listing text for 318 Yarrow St at #.", "Diane will write the listing for 318 Yarrow St at #.", "Diane will write the MLS text for 318 Yarrow St at #.", "Diane will list 318 Yarrow St at #.",
    "Diane will email Connie to confirm the # list price for 318 Yarrow St.", "Confirm the list price of # for 318 Yarrow St.", "Prepare the open house sign for 318 Yarrow St with the price of #.", "Announce the open house at 318 Yarrow St, listed at #.",
  ];
  for (const note of ["The list price is #.", "Connie wants to list at #.", "Connie wants the house listed at #.", "The Yarrow St house is to be listed at #.", "Connie wants to list 318 Yarrow St at #."]) {
    const c = change(note.replace("#", "$489,000"), note.replace("#", "$479,000"));
    for (const text of own) assert.equal(read(text.replace("#", "$489,000"), c), text.replace("#", "~$489,000~$479,000"), `${note} ${text}`);
    for (const text of ["Show Connie 9 Oak Street, listed at $489,000, on Tuesday.", "9 Oak Street is on Tuesday and is priced at $489,000.", "Tour 9 Oak St. in Ballard on Tuesday, December 29 at 2 PM, listed at $489,000.", "Show Connie the $489,000 condo on Pine Street.", "Ask whether the sellers of 9 Oak Street would take $489,000."]) assert.equal(read(text, c), text);
  }
  const c = change("The list price is $489,000.", "The list price is $479,000.");
  for (const text of ["Print the flyer for 318 Yarrow St with the home listed at #.", "Put the # open house at 318 Yarrow St on the sign."]) assert.equal(read(text.replace("#", "$489,000"), c), text.replace("#", "~$489,000~$479,000"));
  // The budget in other words, and an offer without an address, are the client's own as well.
  assert.equal(read("Draft the offer letter to buy 118 Fern Street, with the price ceiling of $370,000.", change("Connie can go up to $370,000.", "Connie can go up to $380,000.")), "Draft the offer letter to buy 118 Fern Street, with the price ceiling of ~$370,000~$380,000.");
  assert.equal(read("Ask whether the seller of 12 Cedar Lane would take $489,000.", change("Connie wants to offer $489,000.", "Connie wants to offer $479,000.")), "Ask whether the seller of 12 Cedar Lane would take ~$489,000~$479,000.");
});

test("ed2-4: the older amount goes where the newer note names it too", () => {
  const before = "48 Alder Lane will be listed at $615,000.";
  const net = "Estimate the net proceeds at the $615,000 list price.";
  const look = (statement: string) => [
    correctedAway(before, statement, "2026-12-24").map((c) => c.now),
    stillThere("The home will be listed at $615,000.", correctedAway(before, statement, "2026-12-24")).length,
    stillThere(statement, correctedAway(before, "48 Alder Lane will be listed at $619,000.", "2026-12-24")).length,
    amountParts(net, [{ before, statement, at: "2026-12-24T10:00:00Z", checked: true, by_user: false }]).filter((p) => p.now).map((p) => `${p.text}~${p.now}`),
  ];
  for (const now of ["48 Alder Lane will be listed at $619,000.", "48 Alder Lane will be listed at $619,000 instead of $615,000, after Judith looked at the new sales.", "The list price of 48 Alder Lane changed from $615,000 to $619,000.", "48 Alder Lane will be listed at $619,000, not $615,000.", "48 Alder Lane will not be listed at $615,000 but at $619,000.", "The list price is $619,000, up from $615,000.", "The list price is $619,000 (was $615,000).", "48 Alder Lane will be listed at $619,000 instead of the $615,000 first planned.", "48 Alder Lane will be listed at $619,000 instead of at $615,000."])
    assert.deepEqual(look(now), [["$619,000"], 1, 0, ["$615,000~$619,000"]], now);
  // The price changed a second time, and the note in between names the first one.
  const between = "48 Alder Lane will be listed at $619,000 instead of $615,000.";
  for (const now of ["48 Alder Lane will be listed at $625,000.", "48 Alder Lane will be listed at $625,000 instead of $619,000."]) {
    assert.deepEqual(correctedAway(between, now, "2026-12-24").map((c) => [c.was, c.now]).sort(), [[61500000, null], [61900000, "$625,000"]], now);
    assert.deepEqual(amountParts(net.replace("$615,000", "$619,000"), [{ before: between, statement: now, at: "2026-12-24T10:00:00Z", checked: true, by_user: false }]).filter((p) => p.now).map((p) => `${p.text}~${p.now}`), ["$619,000~$625,000"], now);
  }
  assert.deepEqual(correctedAway(between, "48 Alder Lane will be listed at $615,000, not $619,000.", "2026-12-24").map((c) => [c.was, c.now]), [[61900000, "$615,000"]]);
  // Here the older amount still stands.
  for (const now of ["The list price is between $615,000 and $619,000.", "The list price will be from $615,000 to $619,000.", "48 Alder Lane is listed at $619,000 and will not go below $615,000."]) assert.deepEqual([look(now)[0], look(now)[1], look(now)[3]], [[], 0, []], now);
});

test("k5: a draft that gives the older amount to another house gets no line, and one that gives it to the client's own keeps it", () => {
  const line = (body: string, before: string, statement: string, noted = true) => stillThere(body, correctedAway(before, statement, "2026-12-26").map((c) => ({ ...c, newer: true as const, ...(noted ? { noted: true as const } : {}) }))).length;
  const budget = ["Dana's budget is up to $600,000.", "Dana's budget is up to $650,000."] as const;
  const maple = ["Dana wants to list 18 Maple Court at $600,000.", "Dana wants to list 18 Maple Court at $650,000."] as const;
  const listed = ["The list price is $600,000.", "The list price is $650,000."] as const;
  for (const body of ["9 Oak Street is listed at $600,000.", "We will see 9 Oak Street, listed at $600,000, on Tuesday.", "Hi Dana,\n\nWe start at 9 Oak St. in Ballard, listed at $600,000.\n\nRuth", "You liked the $600,000 condo on Pine Street."]) {
    for (const note of [budget, maple]) assert.equal(line(body, note[0], note[1]), 0, body);
    // The house of a price note without an address may be this one. And the note of the request itself speaks of the house of the request.
    assert.equal(line(body, ...listed), 1, body);
    assert.equal(line(body, maple[0], maple[1], false), 1, body);
  }
  // It, right behind the one house. A house that is listed is no budget.
  const tour = "Our tour of 9 Oak Street is on Tuesday, December 29 at 2 PM. It is listed at $600,000.";
  assert.deepEqual([budget, maple, listed].map((note) => line(tour, note[0], note[1])), [0, 1, 1]);
  assert.equal(line("9 Oak Street fits your budget. It is listed at $600,000.", ...budget), 0);
  for (const body of ["Your budget is $600,000.", "9 Oak Street is listed at $600,000. Your budget is $600,000.", "I will send you homes up to $600,000 like 9 Oak Street.", "We tour 9 Oak Street and look at homes listed at $600,000.", "Here is the plan.\n\nIt is listed at $600,000.", "We tour 9 Oak Street and 12 Elm Street. It is listed at $600,000.", "Price: $600,000"]) assert.equal(line(body, ...budget), 1, body);
  for (const body of ["18 Maple Court will be listed at $600,000.", "18 Maple Court is listed at $600,000.", "Your home will be listed at $600,000.", "After 9 Oak Street sold, your home is listed at $600,000.", "After 9 Oak Street sold, the home is listed at $600,000.", "9 Oak Street and 18 Maple Court, listed at $600,000.", "I was at 9 Oak Street, and we list at $600,000."]) assert.equal(line(body, ...maple), 1, body);
});

test("U2: the email, the text, the draft, the list and this are the work itself where the promise is to send or write something", () => {
  const days = [["Tuesday, December 29", "Thursday, December 31"], ["2026-12-29", "2026-12-31"]] as [[string, string], [string, string]];
  const recap = "Ruth will send Tess a recap email by #.";
  const description = "Ruth will send Helen the listing description by #.";
  const shortlist = "Ruth will send Abel a shortlist of condos by #.";
  const told = (text: string, said: string, by_hand?: true) => marked(amountParts(text.replaceAll("#", days[0][0]), null, [{ before: said.replace("#", days[0][0]), statement: said.replace("#", days[0][1]), day: days[1][1], ...(by_hand ? { by_hand } : {}) }], "2026-12-26", { day_kind: "by", day_first: days[1][0], promised: days[1][1] }));
  for (const by_hand of [undefined, true] as const) {
    for (const [text, said] of [
      ["Ruth will send the email to Tess by #.", recap], ["Ruth will send the email by #.", recap], ["Ruth will send Tess the message by #.", recap], ["Ruth will send the message to Tess by #.", recap], ["Ruth will review it and send the draft by #.", recap], ["Ruth will send this by #.", recap],
      ["Two paragraphs. Ruth will send the text to Helen by #.", description], ["Ruth will send the email to the lender by #.", "Ruth will write an email to the lender about the tax forms by #."],
      ["Include only condos, no houses. Ruth will send the list to Abel by #.", shortlist], ["Send Abel the list before #.", shortlist],
    ]) assert.equal(told(text, said, by_hand), text.replace("#", `~${days[0][0]}~${days[0][1]}`), text);
    for (const [text, said] of [
      // Something else is named, it goes to somebody else, or a letter says it of another one.
      ["Ruth will send the net sheet to Paul by #.", recap], ["Ruth will send the email with the net sheet by #.", recap], ["Ruth will send the text about the keys to Helen by #.", description], ["Ruth will send this form to Tess by #.", recap],
      ["Ruth will send the email to Paul by #.", recap], ["Ruth will send Paul the draft by #.", recap], ["Ruth will send the email to the lender by #.", recap], ["Say that Ruth will send the draft to Tess by #.", recap],
      // Another list, and a promise that sends nothing.
      ["Ruth will send the list to Helen by #.", description], ["Ruth will send the list to Paul by #.", shortlist], ["Ruth will send the list of repairs to Abel by #.", shortlist], ["Send Helen the list before #.", description], ["Send Paul the list before #.", shortlist],
      ["Ruth will send the email by #.", "Ruth will call the roofer by #."],
    ]) assert.equal(told(text, said, by_hand), text.replace("#", days[0][0]), text);
  }
});

test("U3: It is on belongs to the thing of the title where somebody is written to or called to confirm it, reminded of it or let know about it", () => {
  const [old, now] = ["Wednesday, December 30 at 11 AM", "Thursday, December 31 at 1 PM"];
  const ask = `It is on ${old}. Ask about parking.`;
  const read = (title: string, thing: string) => marked(amountParts(ask, [{ ...change(`The ${thing} is on ${old}.`, `The ${thing} is on ${now}.`), by_user: true }], [], "2026-12-26", { title }));
  for (const [title, thing] of [
    ["Email Abe to confirm the home inspection", "home inspection"], ["Text Tess to confirm the photo session", "photo session"], ["Call Abe to confirm the home inspection", "home inspection"], ["Email Tom Beale to reschedule the appraisal", "appraisal"], ["Call the photographer to move the photo session at 9 Elm Street", "photo session"],
    ["Write to Abe to confirm the home inspection", "home inspection"], ["Send Tess a reminder of the closing", "closing"], ["Send a short reminder to Tess and Paul of the closing", "closing"], ["Let Tess know about the closing", "closing"], ["Let the sellers know about the appraisal", "appraisal"],
  ]) assert.equal(read(title, thing), ask.replace(old, `~${old}~${now}`), title);
  for (const [title, thing] of [
    ["Email Abe to confirm the zoom about the closing", "closing"], ["Call Abe to confirm lunch after the closing", "closing"], ["Text Tess to confirm the cleaners for the photo session", "photo session"], ["Call Tess to book the caterer for the closing", "closing"], ["Email Paul to move the meeting about the appraisal", "appraisal"], ["Call Tess to meet at the closing", "closing"],
    ["Send Tess a reminder of the talk on the closing", "closing"], ["Send Tess a reminder of the dinner after the closing", "closing"], ["Send Tess a photo of the closing", "closing"], ["Let Tess know about the party after the closing", "closing"], ["Let Tess know about the class on the closing", "closing"], ["Let Tess know the caterer for the closing", "closing"],
  ]) assert.equal(read(title, thing), ask, title);
});
