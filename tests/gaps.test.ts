import assert from "node:assert/strict";
import { test } from "node:test";
import { notesIn, openGaps } from "@/components/va/words";
import { correctedAway, type CorrectedAway } from "@/lib/client/amounts";
import { gapNow, toConfirm } from "@/lib/client/gaps";
import { plainly } from "@/lib/server/certain";
import type { ChangedSince } from "@/lib/types";

const TODAY = "2026-12-25";
/** A line as it reads, with an older figure as <old>new. */
const read = (line: string, away: CorrectedAway[], changes: ChangedSince[] = []) => gapNow(line, away, changes)?.map((p) => (p.now ? `<${p.text}>${p.now}` : p.text)).join("") ?? null;
const change = (before: string, statement: string, more: Partial<ChangedSince> = {}): ChangedSince => ({ before, statement, at: "2026-12-25T10:00:00Z", checked: true, by_user: false, ...more });

test("d19: a line that asks for the price the User has corrected is not shown", () => {
  const away = correctedAway("Mark offers $450,000 for 12 Pine Street.", "Mark offers $440,000 for 12 Pine Street.", TODAY);
  assert.equal(read("Check that the draft shows the $450,000 offer price and does not contain the $465,000 figure anywhere.", away), null);
  assert.equal(read("Make sure the letter says $450K and not $465,000.", away), null);
  assert.equal(read("Confirm which price to use: the request says $450,000, but a note says $440,000.", away), null);
  // What must not be there, and another figure, stand as they are.
  for (const line of ["Check that the draft does not contain the $450,000 figure anywhere.", "Confirm the $10,000 deposit.", "Check that $440,000 is used instead of $450,000.", "Confirm the loan of $450,000 with the lender."]) assert.equal(read(line, away), line);
  assert.equal(read("Check that the $450,000 price is there.", []), "Check that the $450,000 price is there.");
});

test("d19: a line that asks for something else as well stays, with the older price struck", () => {
  const away = correctedAway("Mark offers $450,000 for 12 Pine Street.", "Mark offers $440,000 for 12 Pine Street.", TODAY);
  assert.equal(read("Confirm the offer price of $450,000 and the February 26 closing date against the offer paperwork before the draft goes out.", away), "Confirm the offer price of <$450,000>$440,000 and the February 26 closing date against the offer paperwork before the draft goes out.");
  // Taken out without a new one: nothing can stand behind it.
  assert.equal(read("Confirm the offer price of $450,000 and the closing date.", [{ was: 45000000, now: null, said: "Mark offers $450,000." }]), null);
});

test("d19: the same for a day, and for what a newer note says", () => {
  const away = correctedAway("Mark closes on Friday, February 26.", "Mark closes on Friday, March 5.", TODAY);
  assert.equal(read("Check that the draft names February 26 as the closing date.", away), null);
  assert.equal(read("Confirm Friday, February 26 for the closing, and the deposit.", away), "Confirm <Friday, February 26>Friday, March 5 for the closing, and the deposit.");
  assert.equal(read("Confirm the closing no later than February 26.", away), null);
  const newer = change("Mark offers $450,000 for 12 Pine Street.", "Mark offers $445,000 for 12 Pine Street.");
  assert.equal(read("Check that the draft shows the $450,000 offer price.", [], [newer]), null);
  // Nobody has checked it yet.
  const line = "Check that the draft shows the $450,000 offer price.";
  assert.equal(read(line, [], [{ ...newer, checked: false }]), line);
});

test("a line that asks for the price of a note the VA removed is not shown", () => {
  const removed = { ...change("", "Ruth said this is not true: Mark offers $450,000 for 12 Pine Street."), before: null, away: correctedAway("Mark offers $450,000 for 12 Pine Street.", "", TODAY) } as ChangedSince;
  assert.equal(read("Check that the draft shows the $450,000 offer price.", [], [removed]), null);
  assert.equal(read("Confirm the $10,000 deposit.", [], [removed]), "Confirm the $10,000 deposit.");
});

const at = (gaps: string[], draft: string, now: string) => openGaps(gaps, now, { notes: notesIn(draft), all: true });

test("d16 d76: a line that asks to fill a placeholder goes with the last bracket", () => {
  const draft = "Address: [ADD: street address on Mill Street]\nPrice: [ADD: offer price]";
  const lines = ["Confirm the Mill Street street address and fill in the placeholder.", "Open house date and time are not known yet. Check the ticket or calendar and fill the placeholder.", "Rooms are not known yet; placeholders are in the draft.", "Confirm the closing date with the lender."];
  assert.deepEqual(at(lines, draft, draft), lines);
  // Its own gap is filled.
  assert.deepEqual(at(lines, draft, draft.replace(/\[ADD: s[^\]]*\]/, "4 Mill Street")), lines.slice(1));
  assert.deepEqual(at(lines, draft, "All new words."), lines.slice(3));
  // A gap in the VA's own form is still one.
  assert.deepEqual(at(lines.slice(1, 2), draft, "Date: [date]"), lines.slice(1, 2));
});

test("d47: a line goes when every gap it speaks of is filled, whatever it is for", () => {
  const draft = "Size: [ADD: sign size]\nWording: [ADD: sign wording]\nMaterial and frame: [ADD: material and frame]\nPrice: [ADD: price per sign]";
  const all = ["Confirm the sign size, exact wording, and material/frame to use in the order.", "Look up Delta Signs' order email address or phone number so the order can be sent."];
  const some = draft.replace("[ADD: sign wording]", "For sale");
  assert.deepEqual(at(all, draft, some), all);
  const filled = "Size: 24 by 18\nWording: For sale\nMaterial and frame: steel\nPrice: [ADD: price per sign]";
  // The price of the sign is another gap, and nobody has looked up the address yet.
  assert.deepEqual(at(all, draft, filled), all.slice(1));
  assert.deepEqual(at(all, draft, filled.replace(/\[.*\]/, "$45")), all.slice(1));
  // A gap that says no more than the line does is its own.
  const two = "[ADD: deposit] [ADD: date the deposit is due]";
  assert.deepEqual(at(["The deposit and its due date"], two, "[ADD: deposit] January 8"), ["The deposit and its due date"]);
});

test("d47: what a line asks to look up goes once it was filled in, wherever it is looked up", () => {
  const draft = "Dues: [ADD: monthly HOA dues]\nRoof: [ADD: roof age]";
  const lines = ["Look up the monthly HOA dues on the association's website.", "Find out the roof's age.", "Look up the listing agent's phone number."];
  assert.deepEqual(at(lines, draft, draft), lines);
  assert.deepEqual(at(lines, draft, "Dues: $310\nRoof: [ADD: roof age]"), lines.slice(1));
  assert.deepEqual(at(lines, draft, "Dues: $310\nRoof: 9 years"), lines.slice(2));
});

test("d55: not known yet is said with one yet", () => {
  assert.equal(plainly("The other rooms are not in the facts yet; placeholders are in the draft.", null), "The other rooms are not known yet; placeholders are in the draft.");
  assert.equal(plainly("Roof age: not in the facts", null), "Roof age: not known yet");
});

test("d47: a thing to look up goes when it was filled in under other words, and with the last bracket when it asks to fill in", () => {
  const draft = "[ADD: seller name]\n[ADD: city and state]\n[ADD: price]";
  const lines = ["Look up the name of the inspector.", "Look up the city, state, and county for 9 Quarry Rd so the right records are used.", "Look up recent sales on Juniper Lane and fill in each row."];
  assert.deepEqual(at(lines, draft, "Joan\nReno\n[ADD: price]"), [lines[0], lines[2]]);
  assert.deepEqual(at(lines, draft, "Joan\nReno\n$5"), [lines[0]]);
  // A tax bracket is no bracket of the draft.
  assert.deepEqual(at(["Confirm the income tax bracket with the client."], draft, "Joan"), ["Confirm the income tax bracket with the client."]);
});

test("e5: a line that asks for the older day of a note with an address is not shown", () => {
  const moved = change("The inspection at 9 Elm Street is on Tuesday, January 12.", "The inspection at 9 Elm Street is on Friday, January 15.");
  assert.equal(read("The inspection on January 12 is not confirmed.", [], [moved]), null);
  assert.equal(read("The inspection on January 12 is not confirmed.", [], [{ ...moved, before: "January 12", by_user: false, checked: true }]), null);
  assert.equal(read("Confirm the inspection on January 12 with the seller.", [], [moved]), null);
  for (const line of ["Confirm the closing on January 12.", "Confirm the inspection at 40 Oak Road on January 12."]) assert.equal(read(line, [], [moved]), line);
});

/** Whether the line still stands once these notes are filled in. */
const stands = (line: string, notes: string[], filled: string[]) => {
  const draft = notes.map((n) => `Row: [ADD: ${n}]`).join("\n");
  return at([line], draft, filled.reduce((t, n) => t.replace(`[ADD: ${n}]`, "done"), draft)).length > 0;
};

test("e36: a line that asks to look something up stays until that thing itself is filled in", () => {
  const reviews = "Look up recent online reviews for each company.";
  assert.equal(stands(reviews, ["company name", "price"], ["company name"]), true);
  assert.equal(stands(reviews, ["company name", "price"], ["company name", "price"]), true);
  assert.equal(stands(reviews, ["company name", "recent reviews"], ["company name", "recent reviews"]), false);
  const agent = "Look up the listing agent's phone number and email address.";
  const both = ["listing agent's phone number", "listing agent's email address", "price"];
  assert.equal(stands(agent, both.filter((n) => !/email/.test(n)), [both[0]]), true);
  assert.equal(stands(agent, both, both.slice(0, 2)), false);
});

test("e35: the home a line is about is no thing of its own, and what else it asks still is", () => {
  const line = "Confirm the city and ZIP code for 14 Birch Court.";
  assert.equal(stands(line, ["city and ZIP", "price"], []), true);
  assert.equal(stands(line, ["city and ZIP", "price"], ["city and ZIP"]), false);
  assert.equal(stands("Confirm the city, ZIP and HOA dues for 14 Birch Court.", ["city and ZIP", "price"], ["city and ZIP"]), true);
  assert.equal(stands("Check the offer for a home warranty.", ["offer", "price"], ["offer"]), true);
});

test("ec-1 ec-3: a line says what to check, and not that its notes were unverified when the draft was written", () => {
  for (const [line, want] of [
    ["Check that 62 Quarry Lane and the Tuesday, January 5 at 9 AM inspection time are correct against the file, since the appointment details are not yet verified.", "Check that 62 Quarry Lane and the Tuesday, January 5 at 9 AM inspection time are correct."],
    ["Confirm the 40% down payment and that Chen Jianguo is paying it, since the notes are unverified.", "Confirm the 40% down payment and that Chen Jianguo is paying it."],
    ["Confirm the Birch Lane showing on Tuesday, December 29 at 4 PM, since it is unverified. Add the house address.", "Confirm the Birch Lane showing on Tuesday, December 29 at 4 PM. Add the house address."],
    ["Confirm the bedroom count against county records, since none of these details have been verified yet.", "Confirm the bedroom count against county records."],
    ["Confirm Ruth's $620,000 limit (unverified)", "Confirm Ruth's $620,000 limit"],
    ["Confirm the roof was replaced in 2019 (unverified, from AI notes).", "Confirm the roof was replaced in 2019."],
    ["Confirm the roof year (2019, unverified).", "Confirm the roof year (2019)."],
    ["Confirm that $465,000 is the price and $450,000 the lowest (both unverified).", "Confirm that $465,000 is the price and $450,000 the lowest."],
    ["Confirm the January 29 closing date, which is listed as unverified, before the brief is shared.", "Confirm the January 29 closing date before the brief is shared."],
    ["Confirm the two-bedroom limit, which is unverified and came from unchecked notes.", "Confirm the two-bedroom limit."],
    ["Confirm that the condo and the budget are correct. Both are unverified.", "Confirm that the condo and the budget are correct."],
    ["Confirm that Otto Lindqvist is the buyer. The profile marks this as unverified.", "Confirm that Otto Lindqvist is the buyer."],
    ["The deadline conflicts. The verified note says Tuesday, but an unverified note says Wednesday.", "The deadline conflicts. The note says Tuesday, but a note says Wednesday."],
    ["An unverified AI note says $479,000. Confirm the price.", "An AI note says $479,000. Confirm the price."],
    ["Confirm the deadline. Unverified notes say Saturday.", "Confirm the deadline. Notes say Saturday."],
    ["The booking is unverified. Confirm it with Harold.", "The booking is still to check. Confirm it with Harold."],
    ["The lease end date is marked unverified in the client's notes; confirm it.", "The lease end date is still to check; confirm it."],
    ["The April target is unverified and needs confirming.", "The April target needs confirming."],
    ["The fenced yard need is unverified. Check it against the client's file before this goes out.", "The fenced yard need is still to check. Check it before this goes out."],
    // rd-4, ec2-3
    ["Confirm the $640,000 budget, which has not been verified.", "Confirm the $640,000 budget."],
    ["Confirm the dues, which have not yet been verified, before it goes out.", "Confirm the dues before it goes out."],
    ["Check the unverified search details (three bedrooms, Pasadena) against Beverly's records before the email goes out.", "Check the search details (three bedrooms, Pasadena) against Beverly's records before the email goes out."],
    ["Confirm the photo time with the photographer before sending. The profile marks it unverified, though Tom reportedly confirmed it.", "Confirm the photo time with the photographer before sending."],
  ]) assert.equal(toConfirm(line), want);
  // What the VA looks up is verified there, and a reason that says something stays.
  for (const line of [
    "Confirm the condo address from a verified source, if one is available.",
    "Sales data must be pulled and verified from MLS or public records.",
    "Confirm the property address, since no verified address is on this ticket.",
    "Confirm the price, since the survey was verified by the county.",
    "Check the dues against the file number on the letter.",
    "This is unverified by the county.",
    "Confirm the lot size, which has not been verified by the county.",
    "Leave out the unverified reviews of each mover.",
    "Do not state the unverified square footage.",
    "Say that the unverified amount is a guess.",
    "The profile marks it unverified, though Tom confirmed it.",
    "Unverified",
  ]) assert.equal(toConfirm(line), line);
  assert.equal(toConfirm("Confirm the earnest money, since the $9,500 is unverified."), "Confirm the earnest money, since the $9,500 is still to check.");
  // Struck prices and filled in gaps are found in the clean line too.
  const away = correctedAway("Mark offers $450,000 for 12 Pine Street.", "Mark offers $440,000 for 12 Pine Street.", TODAY);
  assert.equal(read(toConfirm("Confirm the $450,000 offer price, since it is unverified."), away), null);
  const draft = "Dues: [ADD: monthly HOA dues]";
  assert.deepEqual(at([toConfirm("Look up the monthly HOA dues, since they are unverified.")], draft, "Dues: $310"), []);
});

test("ec3-3: a line does not say where it came from", () => {
  for (const [line, want] of [
    ["Confirm that six months is the listing term used by Helen; this came from an unverified assistant message.", "Confirm that six months is the listing term used by Helen."],
    ["Confirm Otto's closing date of January 29. This came from unchecked AI notes.", "Confirm Otto's closing date of January 29."],
    ["Look up the law and confirm who pays (the ticket note 'The seller.' is unverified).", "Look up the law and confirm who pays."],
    ["Check the 30% down payment. The notes that mention it are unverified.", "Check the 30% down payment."],
    ["Confirm District 12 on the map. The source of this answer is not yet checked.", "Confirm District 12 on the map."],
    ["The $500 figure comes from an unchecked ticket message and must be confirmed with a quote.", "The $500 figure must be confirmed with a quote."],
    ["An unverified assistant message says six months. Check it.", "An assistant message says six months. Check it."],
  ]) assert.equal(toConfirm(line), want);
  // What it tells is more than that, or it is somebody else's word.
  for (const line of ["Look up the fence rule (the note of June 2019 is from the seller).", "Confirm the roof year; this came from the county.", "Confirm the price (the seller's letter names $500)."]) assert.equal(toConfirm(line), line);
});

test("also-p3a: a line begins with a capital and names the notes once", () => {
  assert.equal(toConfirm("unverified notes used in the notes: the $518,000 offer and the $4,000 request. Check each against the listing."), "Notes used: the $518,000 offer and the $4,000 request. Check each against the listing.");
  assert.equal(toConfirm("confirm the roof year"), "Confirm the roof year");
  // An address is written the way it is.
  for (const line of ["beth@foss.example may be an old address.", "Roof age"]) assert.equal(toConfirm(line), line);
});
