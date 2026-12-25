import assert from "node:assert/strict";
import { test } from "node:test";
import { askedFor, asNotes, daysInDoubt, endsWithHer, herName, ofClient, onceEach, oneName, onePlace, onlyMissing, onlySaid, ordersContact, plainly, roomsNobodySaid, roomsToFill, saidOn, toCheck, withoutAmount, withoutGuessedNames, withoutPassing, withoutWeekday, workedOut } from "@/lib/server/certain";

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
  assert.equal(asNotes("Photos: January 14 [CONFIRM: photo date]"), "Photos: January 14 [ADD: photo date]");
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

test("a message ends with her name, and a paper stays where a person goes", () => {
  assert.equal(endsWithHer("Thank you,\nMarian\nDoyle Homes", "Marian", "Doyle Homes"), "Thank you,\nMarian");
  for (const same of ["Prepared by\nDoyle Homes", "Thank you,\nMarian"]) assert.equal(endsWithHer(same, "Marian", "Doyle Homes"), same);
  assert.equal(onlyMissing("Confirm the mortgage payoff of about $212,000 (unverified) with the lender or a current statement.", "Marian"), "Confirm the mortgage payoff of about $212,000 (unverified) with a current statement.");
});

test("a sentence names the house once", () => {
  assert.equal(onePlace("I'd like to book photos of 418 Juniper Lane on Tuesday, January 19 at 2 PM at 418 Juniper Lane."), "I'd like to book photos of 418 Juniper Lane on Tuesday, January 19 at 2 PM.");
  const two = "I am writing about 418 Juniper Lane. Please meet me at 418 Juniper Lane.";
  assert.equal(onePlace(two), two);
});

test("a title loses the weekday in front of a thing", () => {
  assert.equal(withoutWeekday("Prepare a call sheet for the Friday call with Gwen"), "Prepare a call sheet for the call with Gwen");
  assert.equal(withoutWeekday("Prepare a call sheet for Friday's call with Gwen"), "Prepare a call sheet for the call with Gwen");
  for (const fine of ["Pull the sales near the Friday Harbor condo", "Draft the flyer for the open house on Sunday, December 27"]) assert.equal(withoutWeekday(fine), fine);
});

test("a message ends with her name, and a paper stays where a person goes", () => {
  assert.equal(endsWithHer("Thank you,\nMarian\nDoyle Homes", "Marian", "Doyle Homes"), "Thank you,\nMarian");
  for (const same of ["Prepared by\nDoyle Homes", "Thank you,\nMarian"]) assert.equal(endsWithHer(same, "Marian", "Doyle Homes"), same);
  assert.equal(onlyMissing("Confirm the mortgage payoff of about $212,000 (unverified) with the lender or a current statement.", "Marian"), "Confirm the mortgage payoff of about $212,000 (unverified) with a current statement.");
});

test("a sentence names the house once", () => {
  assert.equal(onePlace("I'd like to book photos of 418 Juniper Lane on Tuesday, January 19 at 2 PM at 418 Juniper Lane."), "I'd like to book photos of 418 Juniper Lane on Tuesday, January 19 at 2 PM.");
  const two = "I am writing about 418 Juniper Lane. Please meet me at 418 Juniper Lane.";
  assert.equal(onePlace(two), two);
});

test("a title loses the amount that the text below names", () => {
  assert.equal(withoutAmount("Build a Fairmont shortlist away from the highway, up to $560,000", "Listings priced up to $560,000."), "Build a Fairmont shortlist away from the highway");
  assert.equal(withoutAmount("Find four one-level homes under $340,000 for Nadine", "A price under $340,000."), "Find four one-level homes for Nadine");
  for (const same of ["Find four homes under $340,000", "Explain the $9,500 earnest money"]) assert.equal(withoutAmount(same, "Four homes. Earnest money $9,500."), same);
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

test("a home has only what somebody said, and a search only the limits somebody set", () => {
  const given = "Peggy: So you want to sell the house on 418 Juniper Lane.\nMarian: The upstairs bath leaks a little. My sister in Tucson has a place for me.";
  const says = (text: string, want: string, said = given) => assert.equal(onlySaid(text, said), want);
  says("Draft one email each asking for a staging price quote for a three-bedroom house at 418 Juniper Lane.", "Draft one email each asking for a staging price quote for a house at 418 Juniper Lane.");
  says("Include any package options for a single-family home.", "Include any package options for a home.");
  says("a typical 3-bedroom, two-bath, single-family home", "a typical home");
  says("An ideal single-family unit with an empty two-car garage", "An ideal unit with an empty garage");
  says("Three-bedroom homes near Juniper Lane", "Homes near Juniper Lane");
  says("Find three recent sales on Juniper Lane, ideally in the last six months, that compare to it.", "Find three recent sales on Juniper Lane that compare to it.");
  says("Pull three sales near 412 Fir St from the last four months, a short list.", "Pull three sales near 412 Fir St, a short list.");
  says("List the homes that sold near Cedar Crest Dr in the recent past, with the days each one took.", "List the homes that sold near Cedar Crest Dr, with the days each one took.");
  // It was said, in whatever words.
  const told = "Carl: one level, 3 beds and no stairs\nJoan: we have a two car garage. Get the minutes of the last 2 years\nCarl: a single family house\nBarbara: How many baths?\nJoan: Two";
  for (const same of ["Find one-story, three-bedroom homes.", "a single-family home with two-bath layout and a two-car garage", "Summarize the minutes from the last two years."]) says(same, same, told);
  // The start of a line is no limit behind something.
  says("In the last six months it was empty.", "In the last six months it was empty.");
  says("Price per square foot\nfrom the last sale", "Price per square foot\nfrom the last sale");
});

test("a number of rooms nobody said is a gap in a draft and a doubt in a note", () => {
  assert.equal(roomsToFill("Bedrooms: 3\nThe house has three bedrooms and 2 baths.\n[ADD: 3 bedrooms or more]", "418 Juniper Lane"), "Bedrooms: [ADD: number of bedrooms]\nThe house has [ADD: number of bedrooms] bedrooms and [ADD: number of bathrooms] baths.\n[ADD: 3 bedrooms or more]");
  assert.equal(roomsToFill("The house has three bedrooms.", "Dana: it's a 3BR"), "The house has three bedrooms.");
  assert.ok(roomsNobodySaid("Find homes with three bedrooms.", "Dana: something small"));
  assert.equal(roomsNobodySaid("Find homes with three bedrooms.", "Dana: 3 bedrooms please"), false);
});

test("she is called by her name, and somebody else's agent is not her", () => {
  assert.equal(herName("a short list the agent can send to Carl and Joan Petersen", "Barbara"), "a short list Barbara can send to Carl and Joan Petersen");
  assert.equal(herName("for the agent to send to the photographer", "Barbara"), "for Barbara to send to the photographer");
  for (const same of ["Ask whether the agent will share the comps.", "Write to the agent for 12 Elm St.", "The listing agent can send it."]) assert.equal(herName(same, "Barbara"), same);
});

test("the list to check speaks to a person", () => {
  const says = (text: string, want: string) => assert.equal(plainly(text, "Peggy"), want);
  says("Pre-photo fix list items for 418 Juniper Lane: not in the facts.", "Pre-photo fix list items for 418 Juniper Lane: not known yet.");
  says("Which city or county issues building permits for 418 Larch Street. The facts do not give the jurisdiction.", "Which city or county issues building permits for 418 Larch Street. Not known yet: the jurisdiction.");
  says("Whether the day should be named or left out, since the facts do not say it is a booked time.", "Whether the day should be named or left out.");
  says("Current condition of 418 Juniper Lane from the agent's notes, for the comparison.", "Current condition of 418 Juniper Lane from Peggy's notes, for the comparison.");
  says("The city and county for 212 Larch Street are not in the deal profile. Confirm them first.", "The city and county for 212 Larch Street are not known yet. Confirm them first.");
  says("Confirm the roof was replaced in 2019 (unverified, from AI notes).", "Confirm the roof was replaced in 2019 (unverified).");
  says("The one-story need is from unverified notes; confirm it.", "The one-story need is unverified; confirm it.");
  says("Confirm the April 15 target, since it comes from unverified notes.", "Confirm the April 15 target.");
  says("Confirm the limits, which are unverified and came from unchecked notes.", "Confirm the limits, which are unverified.");
  says("Confirm that Tamarind St is too close to the highway, since this is recorded only in unverified notes.", "Confirm that Tamarind St is too close to the highway.");
  says("Confirm 55 Harbor Mist Dr is a townhouse in an HOA community (unverified notes say so).", "Confirm 55 Harbor Mist Dr is a townhouse in an HOA community (unverified).");
  says("Check the deal profile for it before searching.", "Check the client's notes for it before searching.");
  says("The gas stove need is recorded only in unverified notes.", "The gas stove need is unverified.");
  says("Doug Renfro's email address for sending this message: [ADD: Doug Renfro's email address]", "Doug Renfro's email address for sending this message");
  says("These came from AI notes.", "These are unverified.");
});

test("what the message asks, and what only somebody outside can answer, is nothing to check", () => {
  const body = "Hi Carla,\n\nWould the sellers be able to close on February 19?\n\nIf February 19 doesn't work for the sellers, could you share the earliest closing date they would consider?\n\nJoyce";
  const left = (gap: string) => toCheck([gap], body, "Joyce").length === 1;
  for (const gone of [
    "Whether the sellers of 4417 Linden Ave N can close on February 19, and if not, their earliest closing date. Carla Dunn must answer this.",
    "Whether the sellers of 4417 Linden Ave N can close on February 19, and if not, their earliest closing date.",
    "Which papers Beth Foss has for 412 Larch St (Beth to answer).",
    "Whether Nell wants any parking requirement beyond having parking. Only Nell can answer this.",
    "Insurance status. Public sources may not show this, so the painter must confirm it.",
  ]) assert.equal(left(gone), false, gone);
  for (const stays of [
    "Confirm that Carla Dunn is the listing agent for 4417 Linden Ave N, and get her email address for sending.",
    "Confirm the February 28 rental move-out deadline before it is shared with Carla Dunn.",
    "Whether 4417 Linden Ave N is still for sale.",
    "Which day Joyce prefers. Only Joyce can answer this.",
  ]) assert.ok(left(stays), stays);
});

test("a request and a draft go through these too, and an appointment gets no work of its own", async () => {
  reply = { summary: "Marian Holt sells. The agent will call her.", facts: [{ section: "next_steps", tag: "User", subject: "Peggy", statement: "Peggy will get prices from two stagers.", lines: [1], confidence: 0.9, suggested_task: { title: "Draft the email to two stagers", description: "Ask for a quote for a three-bedroom house, so the agent can send it.", category: "Follow-up draft" } }, { section: "next_steps", tag: "Other", subject: "Peggy", statement: "Peggy will meet Marian at the house.", lines: [1], confidence: 0.9 }] };
  const out = await extractFacts({ lines: [{ start_ms: null, speaker: "Peggy", text: "I will get you prices from two stagers. I'll meet you at the house." }], eventTitle: "Visit", eventType: "meeting", occurredAt: "2026-12-23T11:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Marian Holt", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Peggy", agentFullName: "Peggy Sutter" });
  assert.equal(out.summary, "Marian Holt sells. Peggy will call her.");
  assert.equal(out.facts[0].suggested_task?.description, "Ask for a quote for a house, so Peggy can send it.");
  assert.deepEqual([out.facts[1].tag, out.facts[1].suggested_task], ["User", null]);

  let sent = "";
  const answer = globalThis.fetch;
  globalThis.fetch = async (_, init) => { sent = String(init?.body); return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }); };
  reply = { draft: "Hello,\n\nCould you quote a price for staging a three-bedroom house?\n\nPeggy", gaps: ["What the stager would charge to quote a price for staging. Only the stager can answer this.", "The stager's email address: not in the facts."] };
  const draft = await draftDeliverable({ title: "Draft the email to two stagers", description: "Ask for a quote.", category: "Follow-up draft", clientName: "Marian Holt", dealType: "seller", area: null, budget: null, facts: [], thread: [], agentName: "Peggy", company: "Sutter Homes", today: "Friday, December 25" });
  globalThis.fetch = answer;
  assert.equal(draft.body, "Hello,\n\nCould you quote a price for staging a house?\n\nPeggy");
  assert.deepEqual(draft.gaps, ["The stager's email address: not known yet."]);
  assert.match(sent, /Sutter Homes/);
  assert.match(sent, /Friday, December 25/);
});
