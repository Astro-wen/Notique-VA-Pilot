import assert from "node:assert/strict";
import { test } from "node:test";
import { askedFor, asNotes, daysInDoubt, ofClient, onceEach, oneName, onlyMissing, ordersContact, saidOn, withoutGuessedNames, withoutPassing, withoutWeekday, workedOut } from "@/lib/server/certain";

// Every first example is what the real model wrote on December 25, 2026, word for word.
process.env.OPENROUTER_API_KEY = "unit-test";
let reply: object = {};
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
const { draftDeliverable, extractFacts } = await import("@/lib/server/pipeline");

test("a day word that nobody can place later is in doubt", () => {
  assert.ok(daysInDoubt("Adaeze, Priscilla's sister, will let the photographer into the house on Thursday.", "2026-12-14", null));
  assert.ok(daysInDoubt("Prepare a call sheet for Friday's call with Gwen", "2026-12-16", null));
  assert.ok(daysInDoubt("Marian will call Gwen tomorrow.", "2026-12-16", null));
  // The day the note carries is shown beside it.
  assert.equal(daysInDoubt("Desmond will wire the $9,500 earnest money on Monday morning.", "2026-12-30", "2027-01-04"), false);
  assert.ok(daysInDoubt("Desmond will wire the $9,500 earnest money on Monday morning.", "2026-12-30", "2027-01-05"));
  for (const fine of [
    "Marian will send it by Friday, December 18, and Gwen reads it on Friday.",
    "Diane will set up the second showing of the Wolcott bungalow for Sunday, December 27 at 2 PM, since Tom has to work Saturday.",
    "Leah works Monday to Friday, so showings are on weekends.",
    "Showings are possible every Saturday.",
    "They can see homes on Saturday mornings or Tuesday and Thursday evenings.",
    "June's sister visits next Tuesday.",
    "The seller signed on Thursday, December 17 in the evening.",
    "The house sold on Friday, March 6.",
    "The lease ends on Sunday, January 31, 2027.",
  ]) assert.equal(daysInDoubt(fine, "2026-12-16", null), false, fine);
});

test("a weekday that does not match its date is in doubt", () => {
  assert.ok(daysInDoubt("Desmond will send the $9,500 earnest money by wire Monday morning, January 5.", "2026-12-30", "2027-01-05"));
  assert.ok(daysInDoubt("Marian will send the checklist by Saturday, January 3.", "2026-12-30", "2027-01-03"));
  assert.ok(daysInDoubt("The lease ends on Monday, January 31, 2027.", "2026-12-16", null));
});

test("the wrong weekday of the conversation itself goes, its date is certain", () => {
  const ask = "Which weekend does June mean by next weekend, said on Wednesday, December 17?";
  assert.equal(saidOn(ask, "2026-12-17"), "Which weekend does June mean by next weekend, said on December 17?");
  assert.equal(saidOn(ask, "2026-12-18"), ask);
  assert.equal(saidOn(ask.replace("Wednesday", "Thursday"), "2026-12-17"), ask.replace("Wednesday", "Thursday"));
  assert.equal(saidOn("June visits by Wednesday, December 17.", "2026-12-17"), "June visits by Wednesday, December 17.");
});

test("an amount the model worked out is known from one that was said", () => {
  const said = "Marian: we have an offer! $472,000, and they want $6,000 toward their closing costs\nWalter: That's $17,000 under the list price. Tell them $482,000";
  assert.ok(workedOut("The list price of 36 Orchard Hill Rd is $489,000.", said));
  assert.equal(workedOut("Walter counters at $482,000, $17,000 under the list price.", said), false);
  // Said in words or without the dollar sign, or simply another amount: nothing is certain.
  assert.equal(workedOut("The list price is $489,000.", `${said}\nMarian: we listed at 489`), false);
  assert.equal(workedOut("Gwen wants $540,000.", "Gwen: I was thinking five forty"), false);
});

test("nobody gets the client's last name who was only called by a first name", () => {
  const said = "Priscilla: My sister Adaeze will let him in, her number is 303 555 0164. My husband Emeka keeps asking";
  const called = withoutGuessedNames(["Priscilla Okafor", "Emeka", "Adaeze"], "Priscilla Okafor", said);
  assert.equal(called("Adaeze Okafor, the seller's sister, will let him in; her number is 303 555 0164."), "Adaeze, the seller's sister, will let him in; her number is 303 555 0164.");
  assert.equal(called("Marian will send it to Priscilla Okafor. The Okafor house is empty."), "Marian will send it to Priscilla Okafor. The Okafor house is empty.");
  assert.equal(withoutGuessedNames(["Adaeze"], "Priscilla Okafor", `${said}\nWrite to adaeze.okafor@home.example`)("Adaeze Okafor"), "Adaeze Okafor");
  assert.equal(withoutGuessedNames(["Leah Pratt"], "Owen and Leah Pratt", "Leah and I love it")("Leah Pratt"), "Leah Pratt");
});

test("a promise filed under the client's own name is the client's", () => {
  assert.ok(ofClient("Desmond", "Desmond Avery", "Marian"));
  assert.ok(ofClient("June", "Hollis and June Barrett", "Marian"));
  for (const [who, client, user] of [["Yolanda", "Desmond Avery", "Marian"], ["Desmond Price", "Desmond Avery", "Marian"], [null, "Desmond Avery", "Marian"], ["Marian", "Marian Avery", "Marian"]] as const) assert.equal(ofClient(who, client, user), false);
});

test("the text under a message to draft says what the message asks for", () => {
  const title = "Draft the photographer booking request for 1260 Sandpiper Way";
  assert.equal(askedFor(title, "Book the photographer for Thursday, December 17 at 10 AM at 1260 Sandpiper Way."), "Ask to book the photographer for Thursday, December 17 at 10 AM at 1260 Sandpiper Way.");
  assert.equal(askedFor("Prepare the open house plan", "Book the photographer."), "Book the photographer.");
  assert.equal(askedFor(title, "Ask for Thursday, December 17."), "Ask for Thursday, December 17.");
  assert.ok(ordersContact("Draft the email to Beth", "Email Beth and ask for the letter."));
  assert.equal(ordersContact("Draft the email to Beth", "Text should be short."), false);
  assert.equal(ordersContact("Pull the tax record", "Call the county if it is not online."), false);
});

test("research carries no name, a message carries it once", () => {
  const plain = { title: "Build a side-by-side comparison of the Beacon and Ferry St condos", description: "Include the listed price and the monthly HOA dues for each condo, with the main differences in a short table Marian can send to Ingrid." };
  const sheet = "Beacon and Ferry St condos side by side\n\nListed price\nBeacon condo: $329,000";
  assert.equal(oneName(`${sheet}\n\nMarian`, "Marian", "Comparison table", plain), sheet);
  assert.equal(oneName(`${sheet}\n\nPrepared by Marian`, "Marian", "Comparison table", plain), sheet);
  assert.equal(oneName(`${sheet}\n\nMarian`, "Marian", "Document prep", plain), `${sheet}\n\nMarian`);
  assert.equal(oneName("Hi Ingrid,\n\nHere it is.\n\nMarian", "Marian", "Research", plain), "Hi Ingrid,\n\nHere it is.\n\nMarian");
  assert.equal(oneName("It is ready.\nMarian", "Marian", "Research", { ...plain, instructions: "Make it a text" }), "It is ready.\nMarian");
  assert.equal(oneName("Theo,\n\nHere is the offer.\n\nMarian\n\nMarian", "Marian", "Document prep", { title: "Draft the purchase offer", description: "" }), "Theo,\n\nHere is the offer.\n\nMarian");
});

test("what is missing never sends the assistant to somebody outside", () => {
  const same = (gap: string) => assert.equal(onlyMissing(gap, "Marian"), gap);
  assert.equal(onlyMissing("Current HOA budget for 55 Harbor Mist Dr to attach to the email (look up the HHOA or management company's published budget or ask the listing office for it).", "Marian"), "Current HOA budget for 55 Harbor Mist Dr to attach to the email (look up the HHOA or management company's published budget).");
  assert.equal(onlyMissing("Confirm with Walter Brandt that the porch swing is excluded from the sale (unverified).", "Marian"), "Whether the porch swing is excluded from the sale (unverified).");
  const people = "Simone Achterberg\npeople: Yolanda: Desmond's lender.\npeople: Marian and Doug Renfro talk.";
  assert.equal(onlyMissing("Confirm the showing on Saturday, December 19 at 11 AM with Simone Achterberg (not yet verified).", "Marian", people), "Confirm the showing on Saturday, December 19 at 11 AM (not yet verified).");
  assert.equal(onlyMissing("Confirm the rate lock expiration date of January 22 with Yolanda, and whether a longer lock is being priced", "Marian", people), "Confirm the rate lock expiration date of January 22, and whether a longer lock is being priced");
  for (const gap of ["Confirm the home is listed with Doug Renfro.", "Confirm the offer price with Marian.", "Confirm the price with Zillow.", "Confirm the limit with Yolanda's letter."]) assert.equal(onlyMissing(gap, "Marian", people), gap);
  same("Confirm with Marian that the price is final.");
  same("Confirm with the county that the permit was closed.");
  same("The permit number (look it up online or ask the county for it).");
  same("Whether Joan wants to sell first or ask the lender for more time.");
});

test("a note for the VA in another form is one the screen knows", () => {
  assert.equal(asNotes("Preapproved for up to $420,000 [CONFIRM PREAPPROVAL LETTER]\nPrice: [ADD: price]"), "Preapproved for up to $420,000 [ADD: CONFIRM PREAPPROVAL LETTER]\nPrice: [ADD: price]");
  assert.equal(asNotes("[Repeat the four lines above for each tax year found.]"), "[ADD: Repeat the four lines above for each tax year found.]");
  assert.equal(asNotes("See [Exhibit A] and [CHECK the map](https://a.example)"), "See [Exhibit A] and [CHECK the map](https://a.example)");
});

test("tonight goes when its date stands behind it", () => {
  const said = "Marian will write up the counteroffer at $482,000 with no credit and the porch swing excluded, and have it ready for Walter to sign tonight, Friday, December 18.";
  assert.equal(withoutPassing(said), said.replace("tonight, ", ""));
  assert.equal(withoutPassing("Walter signs tonight."), "Walter signs tonight.");
});

test("the same sentence under two sections stands once", () => {
  const statement = "Marian asked for the HOA rules for 930 Bramble Court, especially parking, by Tuesday, December 22.";
  const promise = { section: "next_steps", statement, suggested_task: { title: "Pull the HOA rules" } };
  const other = { section: "needs", statement: "A gas stove.", suggested_task: null };
  assert.deepEqual(onceEach([{ section: "needs", statement, suggested_task: null }, other, promise]), [other, promise]);
});

test("a title loses the weekday in front of a thing", () => {
  assert.equal(withoutWeekday("Prepare a call sheet for the Friday call with Gwen"), "Prepare a call sheet for the call with Gwen");
  assert.equal(withoutWeekday("Prepare a call sheet for Friday's call with Gwen"), "Prepare a call sheet for the call with Gwen");
  for (const fine of ["Pull the sales near the Friday Harbor condo", "Draft the flyer for the open house on Sunday, December 27"]) assert.equal(withoutWeekday(fine), fine);
});

test("in a reading the note is marked, the words are cleaned, and a certain note is left alone", async () => {
  const read = async (text: string, fact: object, occurredAt = "2026-12-14T11:45:00-07:00") => {
    reply = { summary: "Adaeze Okafor lets the photographer in.", facts: [{ lines: [1], confidence: 0.9, change_type: "new", ...fact }] };
    const out = await extractFacts({ lines: [{ start_ms: null, speaker: "Priscilla", text }], eventTitle: "Emails", eventType: "messages", occurredAt, timezone: "America/Denver", project: { client_name: "Priscilla Okafor", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Marian", agentFullName: "Marian Doyle" });
    return { ...out.facts[0], summary: out.summary };
  };
  const sister = await read("The photographer can come Thursday at 10 AM. My sister Adaeze will let him in", { section: "people", tag: "Other", subject: "Adaeze Okafor", statement: "Adaeze Okafor will let the photographer into the house on Thursday." });
  assert.deepEqual([sister.subject, sister.statement, sister.confidence, sister.summary], ["Adaeze", "Adaeze will let the photographer into the house on Thursday.", 0.5, "Adaeze lets the photographer in."]);
  const sure = await read("My sister Adaeze will let him in", { section: "people", tag: "Other", subject: "Adaeze", statement: "Adaeze will let the photographer in on Thursday, December 17." });
  assert.equal(sure.confidence, 0.9);
  const price = await read("$472,000 is $17,000 under the list price", { section: "properties", tag: "Detail", subject: "36 Orchard Hill Rd", statement: "The list price of 36 Orchard Hill Rd is $489,000." });
  assert.equal(price.confidence, 0.5);
  const booking = await read("Thursday at 10 AM works for the photos", { section: "next_steps", tag: "User", subject: "Marian", statement: "Marian will book the photographer for Thursday, December 17 at 10 AM.", follow_up_date: "2026-12-17", suggested_task: { title: "Draft the photographer booking request for 1260 Sandpiper Way", description: "Book the photographer for Thursday, December 17 at 10 AM at 1260 Sandpiper Way." } });
  assert.deepEqual([booking.confidence, booking.suggested_task?.description], [0.9, "Ask to book the photographer for Thursday, December 17 at 10 AM at 1260 Sandpiper Way."]);
});

test("a first draft goes through the same", async () => {
  reply = { draft: "Beacon and Ferry St condos side by side\n\nBeacon condo: $329,000\n\nMarian", gaps: ["Confirm with Ingrid that both are still open."] };
  const draft = await draftDeliverable({ title: "Compare the two condos", description: "", category: "Comparison table", clientName: "Ingrid Solano", dealType: null, area: null, budget: null, facts: [], thread: [], agentName: "Marian" });
  assert.deepEqual([draft.body, draft.gaps], ["Beacon and Ferry St condos side by side\n\nBeacon condo: $329,000", ["Whether both are still open."]]);
});
