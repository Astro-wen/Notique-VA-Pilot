import assert from "node:assert/strict";
import { test } from "node:test";

// The day of a conversation is the day it was where the User is. The model is played by a function that does what the
// prompt says: it reads the event date and counts from there.
process.env.OPENROUTER_API_KEY = "unit-test";
let prompt = "";
let answer: (eventDay: string) => object = () => ({});
globalThis.fetch = async (_url, init) => {
  prompt = JSON.parse(String(init?.body)).messages[1].content;
  const eventDay = /^Event: .*, (\d{4}-\d{2}-\d{2})$/m.exec(prompt)?.[1] ?? "";
  return Response.json({ choices: [{ message: { content: JSON.stringify({ facts: [{ section: "next_steps", tag: "User", subject: "Morgan", lines: [1], confidence: 0.9, change_type: "new", ...answer(eventDay) }] }) } }] });
};
const { draftDeliverable, extractFacts, parseTranscriptText, sentencesOf, signed, userDay } = await import("@/lib/server/pipeline");

const read = async (occurredAt: string, timezone: string, text = "I will call the seller tomorrow at 10") =>
  (await extractFacts({ lines: [{ start_ms: null, speaker: "Morgan", text }], eventTitle: "Texts with Owen", eventType: "messages", occurredAt, timezone, project: { client_name: "Owen Marsh", deal_type: "buyer", area: null, budget: null }, priorFacts: [] })).facts[0];
const nextDay = (ymd: string) => new Date(Date.parse(ymd) + 86400000).toISOString().slice(0, 10);

test("tomorrow at 8 PM in Denver is the next day in Denver, not the one after", async () => {
  answer = (day) => ({ statement: "Morgan will call the seller tomorrow at 10.", follow_up_date: nextDay(day) });
  assert.equal((await read("2026-12-23T20:00:00-07:00", "America/Denver")).follow_up_date, "2026-12-24");
  assert.match(prompt, /^The event date is Wednesday, December 23\. The days after it: Thursday, December 24; Friday, December 25;/m);
  // A VA in Manila adds the same moment from a clock that already says 11 AM on Dec 24.
  assert.equal((await read("2026-12-24T11:00:00+08:00", "America/Denver")).follow_up_date, "2026-12-24");
  // And a User who is ahead of UTC: 7 AM on Dec 24 in Manila is still Dec 23 in UTC.
  assert.equal((await read("2026-12-23T23:00:00Z", "Asia/Manila")).follow_up_date, "2026-12-25");
  assert.deepEqual([userDay("2026-12-24T03:00:00Z", "America/Denver"), userDay("2026-12-24T03:00:00Z", "Asia/Manila")], ["2026-12-23", "2026-12-24"]);
});

test("the day of a note is the one the model gave, never one read out of its sentence", async () => {
  const day = async (said: object, at = "2026-12-24T10:00:00-07:00") => {
    answer = () => said;
    return (await read(at, "America/Denver")).follow_up_date;
  };
  for (const statement of [
    "Morgan will send Priya four homes by tomorrow, Thursday, December 24, at 5 PM.",
    "Diane will ask if the seller can close by January 29.",
    "Diane will tell Owen that the offer expires on December 28 at 5 PM.",
    "Diane will draft an offer to close on January 29.",
    "Diane will confirm the roof is repaired before January 15.",
    "Diane will schedule the showing on January 9.",
    "Diane will remind Owen that his lease ends on January 31.",
    "Diane asked on December 23 for the property tax record.",
    "Diane asked for a list of homes that can close by January 29.",
    "Morgan will book a photographer for the January 12 shoot.",
    "Morgan will confirm the closing moved to February 3.",
  ]) assert.equal(await day({ statement, follow_up_date: null }), null, statement);
  assert.equal(await day({ statement: "Morgan will send Priya some homes." }), null);
  // January, said in December, in the year that is about to end.
  assert.equal(await day({ statement: "Helen promised the list by Saturday, January 2.", follow_up_date: "2026-01-02" }), "2027-01-02");
  assert.equal(await day({ statement: "Send it in two years.", follow_up_date: "2028-12-24" }), null);
  // The day of the conversation is the User's: 11 PM on Dec 23 in Denver is Dec 24 in UTC, and Dec 23 is still today.
  assert.equal(await day({ statement: "Send it tonight.", follow_up_date: "2026-12-23" }, "2026-12-23T23:00:00-07:00"), "2026-12-23");
});

test("a request without a task gets a title that ends at a whole word", async () => {
  const statement = "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing by December 28.";
  answer = () => ({ tag: "Request", statement, follow_up_date: "2026-12-28" });
  const { facts } = await extractFacts({ lines: [{ start_ms: null, speaker: "Note", text: "Diane asked me" }], eventTitle: "Note", eventType: "note", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", project: { client_name: "Connie", deal_type: "seller", area: null, budget: null }, priorFacts: [], writtenBy: { role: "assistant", name: "Patrick" } });
  assert.equal(facts[0].suggested_task?.title, "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing");
  assert.equal(facts[0].suggested_task?.description, statement);
});

test("K1: a promise of the User that the model filed under somebody else is still hers", async () => {
  // Helen's own note. Both came back as Other, no request opened, and her assistant got nothing.
  const read = async (fact: object, over: object = {}) => {
    answer = () => ({ tag: "Other", subject: "Helen", ...fact });
    return (await extractFacts({ lines: [{ start_ms: null, speaker: "Note", text: "I promised Teddy three recent sales" }], eventTitle: "Note about Teddy Vance", eventType: "note", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", agentName: "Helen", project: { client_name: "Teddy Vance", deal_type: "seller", area: null, budget: null }, priorFacts: [], writtenBy: { role: "agent", name: "Helen" }, ...over })).facts[0];
  };
  const statement = "Helen will send Teddy three recent sales by Saturday, January 2.";
  const sales = await read({ statement, follow_up_date: "2027-01-02" });
  assert.deepEqual([sales.tag, sales.subject, sales.follow_up_date], ["User", "Helen", "2027-01-02"]);
  assert.deepEqual(sales.suggested_task, { title: statement.slice(0, -1), description: statement, category: "Other", est_minutes: null });
  // Its own task comes first when there is one.
  assert.equal((await read({ statement: "Helen will pull the tax record by January 4.", suggested_task: { title: "Get the tax record" } })).suggested_task?.title, "Get the tax record");
  // Round seven: the subject alone is never enough.
  assert.equal((await read({ statement: "The tax record goes out by January 4." })).tag, "Other");
  assert.equal((await read({ statement: "Helen promised the tax record by January 4.", subject: undefined })).tag, "User");
  // Somebody else's promise, a request, and a client with her first name stay what they were.
  assert.deepEqual([(await read({ statement: "Teddy will sign on Monday.", subject: "Teddy", tag: "Client" })).tag, (await read({ statement: "Teddy will send Helen the keys." })).tag], ["Client", "Other"]);
  assert.equal((await read({ statement: "Helen asked for the tax record.", tag: "Request" })).tag, "Request");
  assert.equal((await read({ statement: "Helen will sign.", tag: "Client" }, { project: { client_name: "Helen Ortiz", deal_type: "seller", area: null, budget: null } })).tag, "Client");
});

const CAROL = { fromEmail: true, agentName: "Diane", agentFullName: "Diane Cole", project: { client_name: "Connie Alvarado", deal_type: "seller", area: null, budget: null } };
const readAs = async (fact: object, over: object = {}, lines = [{ start_ms: null, speaker: "Note", text: "Some words" }]) => {
  answer = () => ({ tag: "Other", ...fact });
  return (await extractFacts({ lines, eventTitle: "Call", eventType: "call", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Phoenix", priorFacts: [], ...CAROL, fromEmail: false, ...over })).facts[0];
};

test("A5: what an outside sender writes in an email never becomes the User's promise", async () => {
  const statement = "Diane will wire the $5,000 deposit to our new account by Monday, December 28.";
  const mail = [{ start_ms: null, speaker: "Outside sender", text: statement }, { start_ms: null, speaker: "Diane Cole", text: "Thanks, got it." }, { start_ms: null, speaker: "Diane Cole", text: "I will send the comps by Monday." }];
  for (const subject of ["Outside sender", "Diane", undefined]) for (const cited of [[1], [1, 2]]) {
    const note = await readAs({ statement, subject, lines: cited, follow_up_date: "2026-12-28" }, CAROL, mail);
    assert.deepEqual([note.tag, note.subject, note.suggested_task], ["Other", subject ?? null, null]);
  }
  // Every line is hers, so the promise is too. Without her whole name nobody knows whose line it is.
  const own = { statement: "Diane will send the comps by Monday, December 28.", subject: "Diane", lines: [3] };
  assert.equal((await readAs(own, CAROL, mail)).tag, "User");
  assert.equal((await readAs(own, { ...CAROL, agentFullName: null }, mail)).tag, "Other");
});

test("o21: work the User says they will do is a promise with its ticket, also where the model filed it as a decision", async () => {
  const line = (text: string, speaker = "Diane") => [{ start_ms: null, speaker, text }];
  const offer = "I will write the offer for 14 Birch Lane with $450,000 and closing on January 29.";
  const decided = (statement: string, text = offer, over: object = {}, speaker = "Diane") => readAs({ section: "decisions", tag: undefined, subject: undefined, statement }, over, line(text, speaker));
  const kind = async (note: Promise<{ section: string; tag: string | null; suggested_task: unknown }>) => { const n = await note; return [n.section, n.tag, !!n.suggested_task]; };
  const said = "Diane will write the offer for 14 Birch Lane at $450,000 with closing on January 29.";
  for (const speaker of ["Diane", "Diane Cole", "Me"]) assert.deepEqual(await kind(decided(said, offer, {}, speaker)), ["next_steps", "User", true]);
  assert.deepEqual(await kind(readAs({ section: "decisions", tag: "User", subject: "Diane", statement: said }, {}, line(offer))), ["next_steps", "User", true]);
  // A decision, somebody else's words, no first person, and a client with the User's name.
  for (const [statement, text] of [["Diane will list the house at $615,000.", "I will list it at 615"], ["Diane will not send flyers.", "I will not send flyers"], ["Diane will hire movers.", "I will hire movers"], ["Connie will write the offer.", offer], ["Diane will get $20,000 at closing.", "I'll get 20,000"], [said, "Diane writes the offer"]]) assert.deepEqual(await kind(decided(statement, text)), ["decisions", null, false], statement);
  assert.deepEqual(await kind(decided(said, offer, {}, "Connie")), ["decisions", null, false]);
  assert.deepEqual(await kind(decided(said, offer, { project: { client_name: "Diane Moore", deal_type: "seller", area: null, budget: null } })), ["decisions", null, false]);
  assert.deepEqual(await kind(decided(said, offer, CAROL)), ["decisions", null, false]);
  assert.deepEqual(await kind(decided(said, offer, CAROL, "Diane Cole")), ["next_steps", "User", true]);
});

test("o21: a promise the model wrote down as well opens one ticket", async () => {
  const both = [{ section: "decisions", statement: "Diane will write the offer at $450,000.", lines: [1], confidence: 0.9 }, { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will write the offer for 14 Birch Lane.", lines: [1], confidence: 0.9 }];
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ facts: both }) } }] });
  const out = await extractFacts({ lines: [{ start_ms: null, speaker: "Diane", text: "I will write the offer for 14 Birch Lane" }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Phoenix", priorFacts: [], ...CAROL, fromEmail: false });
  // Two promises in one line are two.
  both[1].statement = "Diane will book the photographer for 14 Birch Lane.";
  const two = await extractFacts({ lines: [{ start_ms: null, speaker: "Diane", text: "I will write the offer for 14 Birch Lane. And I will book the photographer" }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Phoenix", priorFacts: [], ...CAROL, fromEmail: false });
  // rd-3: the verb alone makes them no twins, and where nothing else is named it still does.
  const pair = async (decision: string, promise: string, text: string) => {
    both[0].statement = decision;
    both[1].statement = promise;
    return (await extractFacts({ lines: [{ start_ms: null, speaker: "Diane", text }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Phoenix", priorFacts: [], ...CAROL, fromEmail: false })).facts.map((f) => f.section);
  };
  assert.deepEqual(await pair("Diane will send the offer to the sellers.", "Diane will send Carol three comps by Monday, December 28.", "I will send the offer to the sellers tonight and I will send you three comps on Monday."), ["next_steps", "next_steps"]);
  assert.deepEqual(await pair("Diane will email the lender about the rate.", "Diane will email Carol the comps.", "I will email the lender and I will email you the comps."), ["next_steps", "next_steps"]);
  assert.deepEqual(await pair("Diane will email Teri.", "Diane will email Teri about the rate.", "I will email Teri about the rate."), ["decisions", "next_steps"]);
  globalThis.fetch = real;
  assert.deepEqual(out.facts.map((f) => f.section), ["decisions", "next_steps"]);
  assert.deepEqual(two.facts.map((f) => [f.section, f.tag, f.suggested_task?.title]), [["next_steps", "User", "Diane will write the offer at $450,000"], ["next_steps", "User", undefined]]);
});

test("A6: somebody else's promise, and a sentence that promises no work, stay as the model filed them", async () => {
  for (const [statement, subject] of [
    ["Diane Park will send the loan estimate by December 29.", "Diane Park"],
    ["Diane Park will send the loan estimate by December 29.", "Diane"],
    ["Diane Park will send the loan estimate by December 29.", undefined],
    ["Diane will send the loan estimate by December 29.", "Diane Park"],
    ["Diane Alvarado will sign the listing agreement on December 28.", "Diane Alvarado"],
    ["Diane Alvarado will sign the listing agreement on December 28.", undefined],
    ["The lender will send Diane the loan estimate by December 29.", "Diane"],
    ["Connie agreed to send Diane the HOA papers by December 28.", "Diane"],
    ["Owen (the inspector) will call Diane on December 28.", "Diane"],
    ["Diane will not send the brochure any more.", "Diane"],
    ["Diane will no longer need the comps.", "Diane"],
    ["Diane will be out of town from December 28 to January 2.", "Diane"],
    ["Diane won't send the comps.", "Diane"],
    ["Diane's lender will send the estimate.", "Diane"],
    ["Diane and her lender will meet.", "Diane"],
    ["Park Diane will sign.", undefined],
  ]) {
    const note = await readAs({ statement, subject });
    assert.deepEqual([note.tag, note.subject, note.suggested_task], ["Other", subject ?? null, null], statement);
  }
  for (const [statement, subject] of [
    ["Diane will send Connie the comps by December 29.", "Diane"],
    ["Diane Cole will send Connie the comps by December 29.", "Diane Cole"],
    ["Diane promised Connie the comps by December 29.", undefined],
    ["Diane and Owen will send the comps by December 29.", "Diane"],
    ["Diane and Owen Marsh will send the comps by December 29.", "Diane and Owen"],
  ]) {
    const note = await readAs({ statement, subject });
    assert.deepEqual([note.tag, note.subject, note.suggested_task?.description], ["User", "Diane", statement], statement);
  }
});

test("K1 with her whole name: Helen's two promises are still hers", async () => {
  const helen = { agentName: "Helen", agentFullName: "Helen Brooks", project: { client_name: "Teddy Vance", deal_type: "seller", area: null, budget: null }, writtenBy: { role: "agent", name: "Helen" } };
  for (const statement of ["Helen will send Teddy three recent sales by Saturday, January 2.", "Helen promised the tax record by Monday, January 4."]) assert.equal((await readAs({ statement, subject: "Helen" }, helen)).tag, "User");
});

test("DATES-8 A1, M3, B8: the day of what is arranged is kept as the model gives it", async () => {
  for (const [statement, day] of [
    ["Gloria will have Patrick book the photographer for the Cholla St house on Thursday, January 7 at 10 AM.", "2027-01-07"],
    ["Diane will set up a showing of the Wolcott bungalow on Saturday, January 9 at 11 AM.", "2027-01-09"],
    ["Diane will book the inspector and send Connie the confirmation on Thursday, January 7.", "2027-01-07"],
    ["Morgan will meet Colleen at 1187 Fenton Street on Sunday, December 27 at 1 PM.", "2026-12-27"],
    ["Morgan will have the two companies ready before Sunday, December 27.", "2026-12-27"],
  ]) assert.equal((await readAs({ statement, follow_up_date: day, tag: "User" })).follow_up_date, day, statement);
});

test("P4: next weekend and next Tuesday get no day, unless a date stands beside them", async () => {
  const day = async (statement: string, follow_up_date: string) => (await readAs({ statement, follow_up_date, tag: "User" })).follow_up_date;
  assert.equal(await day("Her sister Ida visits next weekend, so no showings then.", "2026-12-26"), null);
  assert.equal(await day("Diane will send the comps next Tuesday.", "2026-12-29"), null);
  assert.equal(await day("Diane will send the comps next Tuesday, December 29.", "2026-12-29"), "2026-12-29");
  assert.equal(await day("Diane will send the comps next Tuesday the 29th.", "2026-12-29"), "2026-12-29");
  assert.equal(await day("Diane will send the comps on the next open Tuesday.", "2026-12-29"), "2026-12-29");
});

test("B7: waiting, stopping and the client's family are no promise of the User's", async () => {
  for (const [statement, subject] of [
    ["Diane will receive the loan estimate by Monday, December 28.", "Diane"],
    ["Diane will hold off on sending the brochure.", "Diane"],
    ["Diane will need the signed disclosures by December 28.", "Diane"],
    ["Diane and Ray Alvarado will sign the listing agreement on December 28.", "Diane and Ray Alvarado"],
    ["Diane and Ray Alvarado will sign the listing agreement on December 28.", undefined],
    ["Diane and Ray will sign the listing agreement on December 28.", "Diane and Ray Alvarado"],
    ["Diane will likely not send the brochure.", "Diane"],
    ["Diane will probably not send the brochure.", "Diane"],
    ["Diane will stop sending the brochure.", "Diane"],
    ["Diane will skip the open house on December 28.", "Diane"],
    ["Diane will miss the inspection.", "Diane"],
    ["Diane will hear from the lender by December 28.", "Diane"],
    ["Diane will wait for the appraisal.", "Diane"],
    ["Diane promised to wait for the appraisal.", "Diane"],
    ["Diane will get the estimate from the lender on Monday.", "Diane"],
    ["Diane will have the keys on Monday.", "Diane"],
    ["Diane promised nothing.", "Diane"],
  ]) {
    const note = await readAs({ statement, subject });
    assert.deepEqual([note.tag, note.subject, note.suggested_task], ["Other", subject ?? null, null], statement);
  }
  assert.equal((await readAs({ statement: "Diane and Ray Alvarez will send the comps.", subject: "Diane" })).tag, "User");
  // Work she gives out is hers. Seen with the real model: filed under somebody else, and no request was moved.
  for (const statement of ["Diane will have Paolo move the showing of 2417 Newton St to Saturday, January 2 at 11 AM.", "Diane will have Patrick Reyes book the stager.", "Diane will get Paolo to pull the tax record."])
    assert.equal((await readAs({ statement, subject: "Diane" })).tag, "User", statement);
  // A3: whatever the assistant is called. A month or a weekday is nobody.
  for (const name of ["Maria", "Mark", "Jane", "Janet", "Maya", "April", "June", "Julia", "Augustin", "DeShawn", "McKenna", "Mary-Ann", "O'Neil", "Paolo Reyes", "Maria de la Cruz", "Paolo and June", "her assistant", "her assistant Paolo"]) {
    assert.equal((await readAs({ statement: `Diane will have ${name} move the showing of 2417 Newton St to Saturday, January 2 at 11 AM.`, subject: "Diane" })).tag, "User", name);
    assert.equal((await readAs({ statement: `Diane will get ${name} to book the photographer.`, subject: "Diane" })).tag, "User", name);
  }
  for (const statement of ["Diane will have June open the lockbox.", "Diane will have April open escrow by Monday.", "Diane will have Paolo meet the inspector.", "Diane will have Paolo help Connie.", "Diane will have Paolo drive the signs over.", "Diane will have Paolo go to the house.", "Diane will have Paolo attend the inspection.", "Diane will have Paolo double check the comps.", "Diane will have Connie read the contract.", "Diane will have Paolo and June call the lender.", "Diane will have her assistant send comps.", "Diane will have Paolo pull comps.", "Diane will have Paolo pull three comps.", "Diane will have her assistant book movers.", "Diane will have her assistant order flyers.", "Diane will have Paolo schedule showings.", "Diane will have Paolo print brochures.", "Diane will have Paolo research lenders.", "Diane will have Paolo draft two emails.", "Diane will have her assistant pull comps.",
    // What the checker met: the model filed her own newer promise under somebody else.
    "Diane will have the flyers ready by Tuesday, January 5.", "Diane will have the brochure printed by Thursday.", "Diane will have the CMA done before the listing appointment.", "Diane will have all three offers summarized and sent by noon.",
    // The sixth check: as the model wrote them, with an address in between and without an article.
    // The eighth check: a thing made for her client, or of a time, is still hers to make.
    "Diane will have the comps packet for the appraiser ready by Tuesday, January 5.", "Diane will have the email to the listing agent drafted by Friday.", "Diane will have the lender list ready by Friday.", "Diane will have the offer sent right away.", "Diane will have the comps sent in the morning.",
    "Diane will have the seller's net sheet ready by Wednesday, December 30.", "Diane will have the buyers' shortlist ready by Friday.", "Diane will have the client's CMA ready by Monday.", "Diane will have this month's newsletter ready by Friday.",
    "Diane will have the open house flyers for 1720 Lowell Blvd ready by Tuesday, January 5.", "Diane will have flyers ready for the open house at 1720 Lowell Blvd by Friday, January 8.", "Diane will have the net sheet done by noon.", "Diane will have the offer summary sent by 5 PM on Monday.", "Diane will have the contract ready for the buyers on Friday.", "Diane will have Facebook post drafts ready.", "Diane will have the flyers and the sign-in sheet ready by Friday.", "Diane will have Connie's net sheet ready by Friday.", "Diane will have the counter ready by noon.", "Diane will also have Paolo pull comps."])
    assert.equal((await readAs({ statement, subject: "Diane" })).tag, "User", statement);
  for (const statement of ["Diane will have January free.", "Diane will have June free.", "Diane will have June and July free.", "Diane will have June mostly free.", "Diane will have April to find a new place.", "Diane will have May as a backup.", "Diane will have June closings on the books.", "Diane will have MLS access by Monday.", "Diane will have FHA approval by Friday.", "Diane will have Zoom set up by Monday.", "Diane will have DocuSign set up by Monday.", "Diane will have Christmas open.", "Diane will have Thanksgiving open.", "Diane will have Canva design work done.", "Diane will have Instagram post ideas by Monday.", "Diane will have Redfin search results by Monday.", "Diane will have Google review links by Monday.", "Diane will have Costco order forms.", "Diane will have Zoom call notes by Monday.", "Diane will have Paolo book movers.", "Diane will have the keys by Friday.",
    // Q1 of the sixth check: "done" and "signed" that belong to another thing, to somebody else, or to her own life. And a thing nobody here makes.
    "Diane will have the house cleaned before the showing.", "Diane will have the appraisal report once the inspection is completed.", "Diane will have an answer once the appraisal is done.", "Diane will have the keys once the papers are signed.", "Diane will have the check once the closing papers are signed.",
    "Diane will have the appraisal results when the appraiser is done.", "Diane will have the photos as soon as they are ready.", "Diane will have a better idea once the comps are pulled.", "Diane will have two showings after the house is staged.", "Diane will have the MLS sheet that Paolo sent.",
    "Diane will have the appraisal completed by January 8.", "Diane will have the loan documents signed by January 20.", "Diane will have the repairs done by the seller before closing.", "Diane will have the survey ordered by the title company.", "Diane will have the report sent by the inspector.", "Diane will have the buyers signed by Friday.",
    "Diane will have the keys ready for Connie on Monday.", "Diane will have a buyer ready to make an offer.", "Diane will have the afternoon booked with another client.", "Diane will have it done by her broker.", "Diane will have the flyers printed by FedEx.", "Diane will have the offer signed by Friday.", "Diane will have the disclosures completed by the sellers.", "Diane will have the addendum prepared by the attorney.", "Diane will have three offers on the table by Monday.",
    // The seventh check: somebody else sends it over, it comes from somebody, it is somebody else's, there is none, and an adverb behind "will".
    "Diane will have the contract sent over by the title company.", "Diane will have the net sheet sent over by escrow.", "Diane will have the flyers delivered on Friday by FedEx.", "Diane will have the offer ready from the buyers.", "Diane will have the loan packet ready from the lender by Friday.",
    "Diane will have the buyer's offer sent right over.", "Diane will have the seller's agent counter ready by Friday.", "Diane will have the client's accountant letter ready by Monday.",
    "Diane will have the seller's answer on the offer ready by Friday.", "Diane will have the buyer's response to the counter ready by noon.", "Diane will have the seller's signature on the contract done by Friday.", "Diane will have the seller's disclosures sent in by Friday.", "Diane will have the seller's attorney draft ready by Monday.", "Diane will have the buyer's inspector summary ready by Friday.",
    "Diane will have Tom's counter-offer sent over by Friday.", "Diane will have her daughter's invitations ready by Friday.", "Diane will have the lender's letter ready by Monday.", "Diane will find out whether the HOA allows rentals by Wednesday, December 30.", "Diane will also be in Denver on Friday.",
    "Diane will have the attorney's draft ready by Monday.", "Diane will have the buyers' offer sent over tonight.", "Diane will have all offers submitted by Monday at 5 PM.", "Diane will have no comps ready until Monday.", "Diane will have no flyers ready by Friday.", "Diane will have trouble getting the flyers ready.",
    "Diane will have the kitchen counters done by Friday.", "Diane will have the fence posts done by Friday.", "Diane will also have the keys by Friday.", "Diane will also need the HOA documents by Friday.", "Diane will probably have an answer by Monday.", "Diane will still be in Phoenix on Friday.", "Diane will know more by Friday.",
    "Diane will have her hair done before the photo shoot on Tuesday, January 5.", "Diane will have her taxes filed by April 15.", "Diane will have her knee surgery done on January 5.", "Diane will have the inspection report by Friday.", "Diane will have an answer from the lender by Monday.", "Diane will have the week off.", "Diane will have Christmas off.", "Diane will have Thanksgiving dinner with her family.", "Diane will have Zoom access by Monday.", "Diane will have Zillow leads by Monday.", "Diane will have Rotary lunch on Friday.", "Diane will have Airbnb guests until January 3.", "Diane will have May numbers by Friday.", "Diane will have March numbers by Friday.", "Diane will have Monday free.", "Diane will have Connie's answer by Monday.", "Diane will get Connie the keys."])
    assert.equal((await readAs({ statement, subject: "Diane" })).tag, "Other", statement);
});

test("D1: a task that tells the assistant to reach the client ends with giving it back to the User", async () => {
  const task = async (description: string, title = "Request a showing at 1482 Beecher St", client = "Tanya and Reggie Moore") =>
    (await readAs({ statement: "Dolores will have Patrick set up a showing.", tag: "User", suggested_task: { title, description } }, { agentName: "Dolores", agentFullName: "Dolores Vega", project: { client_name: client, deal_type: "buyer", area: null, budget: null } })).suggested_task?.description;
  const last = " Prepare it for Dolores to send.";
  for (const text of [
    "Confirm the time with the listing agent and send the confirmation to Tanya and Reggie.",
    "Call the Moores.",
    "Email the buyers the list.",
    "Book it, then call Mr. Moore.",
    "Remember to text Tanya the time.",
    "Confirm the time with Tanya.",
    "Send the list, the map and the times to the client.",
    "Let Reggie know the time.",
    "Include the property address and access details to confirm with Tanya.",
  ]) assert.equal(await task(text), text + last, text);
  assert.equal(await task("text Rosa the time", undefined, "Rosa Whitfield"), "text Rosa the time." + last);
  // The title alone can say it. The text of the note stays in front when the task has none.
  assert.equal(await task("Give the address.", "Text Tanya the time"), "Give the address." + last);
  assert.equal(await task("", "Text Tanya the time"), "Dolores will have Patrick set up a showing." + last);
  // Said once, and never longer than a task may be.
  assert.equal(await task("Call the Moores." + last), "Call the Moores." + last);
  const long = (await task(`Call the Moores. ${"Say the time. ".repeat(60)}`)) ?? "";
  assert.ok(long.length <= 600 && long.endsWith(last));
  for (const text of [
    "Draft the showing confirmation for Tanya and Reggie",
    "Confirm the time with the listing agent",
    "Pull comparable sales for the Moores",
    "Ask the listing agent for a showing at 1482 Beecher St for Tanya and Reggie Moore on Saturday, January 2 at 11 AM, and get the confirmed time in writing.",
    "Draft a text to Tanya with the time.",
    "Confirm the time with the listing agent, draft a text to Tanya with it.",
    "Text message to Tanya with the time.",
    "Call the seller's agent and the Moores' lender.",
    "Draft the confirmation so I can check it and send it to Tanya.",
    "Draft the confirmation for Dolores to check and send to Tanya.",
    "Find the HOA dues and list the source of each figure so it can be sent to Tanya.",
    "Call Tanya's lender about the letter.",
    "Confirm the time with the listing agent and send the confirmed time back to me for the draft to Tanya.",
    "Send the confirmed time to Dolores, with a draft to Tanya.",
    "Send the request to the listing agent and pull the sales near the Moore house.",
  ]) assert.equal(await task(text), text, text);
  assert.equal(await task("", "Draft the confirmation"), "");
});

test("D1: a request without a task of its own is handed back the same way", async () => {
  const note = await readAs({ tag: "Request", statement: "Diane asked Patrick to text Connie the time." }, { writtenBy: { role: "assistant", name: null } });
  assert.equal(note.suggested_task?.description, "Diane asked Patrick to text Connie the time. Prepare it for Diane to send.");
});

test("G2, G4, G5: the model is told what was corrected, which requests came from no note, and who the assistant is", async () => {
  answer = () => ({ statement: "A note." });
  const texts = (text: string, over: object = {}) => extractFacts({ lines: [{ start_ms: null, speaker: "Me", text }], eventTitle: "Texts", eventType: "messages", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Phoenix", priorFacts: [], ...CAROL, fromEmail: false, agentName: "Gloria", agentFullName: "Gloria Mendez", assistants: ["Patrick", "Ivy"], ...over });
  await texts("I'll have my assistant Patrick book the photographer", { corrections: [{ now: "The Whitfields still owe about $397,000.", before: "The Whitfields still owe about $392,000." }], looseRequests: [{ id: "r1", title: "Write a one page flyer for the open house" }] });
  assert.match(prompt, /^Agent: Gloria\nAssistant: Patrick$/m);
  assert.match(prompt, /^- now: The Whitfields still owe about \$397,000\. \| before: The Whitfields still owe about \$392,000\.$/m);
  assert.match(prompt, /^r1 \| Write a one page flyer for the open house$/m);
  // A name nobody said is not told, and neither is one the client has too.
  await texts("I'll book the photographer");
  assert.doesNotMatch(prompt, /^Assistant:/m);
  await texts("Patrick will sign", { project: { client_name: "Patrick Boone", deal_type: "buyer", area: null, budget: null } });
  assert.doesNotMatch(prompt, /^Assistant:/m);
});

test("P8: a typed note is not cut behind a short form or before a small letter", () => {
  const note = "Morgan rang me last night about Silas Renner and the duplex he wants to sell before the end of the winter, when the tenants move out for good. She promised him the comparable sales for 88 Juniper Ct. by Tuesday, January 12 instead. The lot next door at 12 Fremont Ave. No. 4 sold to Dr. Hale last year. He asked whether St. Vrain Blvd. Rd. work is over. They spoke at 5 p.m. and again later. Is it? Yes! Then we list.";
  const lines = parseTranscriptText(note).map((l) => l.text);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(" "), note);
  for (const l of lines) {
    assert.doesNotMatch(l, /\b(?:Ct|St|Dr|Ave|Blvd|Rd|No)\.$/);
    assert.match(l, /^[A-Z]/);
  }
  assert.ok(lines.some((l) => l.includes("88 Juniper Ct. by Tuesday, January 12 instead.")));
  assert.deepEqual(sentencesOf("It is $1.2M. Fine."), ["It is $1.2M. ", "Fine."]);
  assert.deepEqual(sentencesOf("好的。再见"), ["好的。", "再见"]);
});

test("N1: a first draft is signed with the User's name, never with a role", async () => {
  assert.equal(signed("Hi Sam,\nCan we see it?\n\nThank you,\nagent", "Helen"), "Hi Sam,\nCan we see it?\n\nThank you,\nHelen");
  assert.equal(signed("One\nThe agent.\n\nTwo\n[agent]", "Helen"), "One\nHelen\n\nTwo\nHelen");
  assert.equal(signed("Best,\nAgent", null), "Best,\n[ADD: your name]");
  assert.equal(signed("The listing agent will call.\nAsk the agent", "Helen"), "The listing agent will call.\nAsk the agent");
  globalThis.fetch = async (_url, init) => {
    prompt = JSON.parse(String(init?.body)).messages.map((m: { content: string }) => m.content).join("\n");
    return Response.json({ choices: [{ message: { content: JSON.stringify({ draft: "Thank you,\nagent", gaps: [] }) } }] });
  };
  const draft = await draftDeliverable({ title: "Ask for a showing", description: "", category: "Follow-up draft", clientName: "Tasha", dealType: null, area: null, budget: null, facts: [], thread: [], agentName: "Helen" });
  assert.equal(draft.body, "Thank you,\nHelen");
  assert.match(prompt, /"signed_by":"Helen"/);
});

/* ---------- c56: a pasted email ---------- */

const rowsOf = (text: string) => parseTranscriptText(text).map((l) => [l.speaker, l.text]);

test("c56: the header lines of a pasted email are nobody who speaks, and the text keeps one line per row", () => {
  const body = ["Hi Ruth,", "We can go up to $370,000. We have a pre-approval letter from Sam Doyle at First Coast Lending.", "We do not want a busy street.", "PS: the roof at 118 Fern St is old.", "Thanks, Walt"];
  assert.deepEqual(rowsOf(`From: Walt Jensen\nTo: Ruth Ames\nSubject: Our plans\n\n${body.join("\n")}`), ["From: Walt Jensen", "To: Ruth Ames", "Subject: Our plans", ...body].map((t) => ["Walt Jensen", t]));
  // Outlook and Gmail write them in their own ways. An address alone is no name.
  const other = ["From: \"Walt Jensen\" <walt@example.com>", "Sent: Friday, December 25, 2026 9:05 AM", "To: Ruth Ames <ruth@example.com>", "Cc: Carla", "Subject: RE: Our plans"];
  assert.deepEqual([...new Set(rowsOf(`${other.join("\n")}\n\n${body.join("\n")}`).map(([who]) => who))], ["Walt Jensen"]);
  assert.deepEqual([...new Set(rowsOf(`From: walt@example.com\nSubject: Our plans\n${body.join("\n")}`).map(([who]) => who))], ["Note"]);
  // Without a From line nobody is named.
  assert.deepEqual(rowsOf(`Subject: Our plans\nHi Ruth,\nWe do not want a busy street.`), [["Note", "Subject: Our plans"], ["Note", "Hi Ruth,"], ["Note", "We do not want a busy street."]]);
});

test("c56: a forwarded email has a second sender, and a quoted answer is not the sender's", () => {
  const text = `From: Ruth Ames <ruth@example.com>\nTo: Notique\nSubject: Fwd: Our plans\n\nPlease read this one.\n\n---------- Forwarded message ---------\n*From:* Walt Jensen <walt@example.com>\n*Date:* Fri, Dec 25, 2026 at 9:05 AM\n*Subject:* Our plans\n*To:* Ruth Ames <ruth@example.com>\n\nWe can go up to $370,000.\nBudget: that is the most.\n\nOn Thu, Dec 24, 2026 at 8:00 PM Ruth Ames wrote:\n> How high can you go?`;
  assert.deepEqual(rowsOf(text).filter(([, t]) => !/(?:From|To|Date|Subject):/.test(t)), [
    ["Ruth Ames", "Please read this one."],
    ["Ruth Ames", "---------- Forwarded message ---------"],
    ["Walt Jensen", "We can go up to $370,000."],
    ["Walt Jensen", "Budget: that is the most."],
    ["Walt Jensen", "On Thu, Dec 24, 2026 at 8:00 PM Ruth Ames wrote:"],
    ["Note", "How high can you go?"],
  ]);
});

test("c56: a conversation keeps its speakers, also inside an email or under a date", () => {
  const talk = ["Ellen: The dishwasher stopped working.", "It was fine in May.", "Ruth: I will send the comps by Friday.", "Ellen: Thank you.", "Ruth: Of course."];
  const said = [["Ellen", "The dishwasher stopped working. It was fine in May."], ["Ruth", "I will send the comps by Friday."], ["Ellen", "Thank you."], ["Ruth", "Of course."]];
  assert.deepEqual(rowsOf(talk.join("\n")), said);
  assert.deepEqual(rowsOf(`Date: December 24\nSubject: Call with Ellen\n\n${talk.join("\n")}`), [["Note", "Date: December 24"], ["Note", "Subject: Call with Ellen"], ...said]);
  assert.deepEqual(rowsOf(`From: Gia Holt\nTo: Ruth Ames\nSubject: The call\n\n${talk.join("\n")}`).slice(3), said);
  // Screenshots and calls where somebody says "from" are left alone.
  assert.deepEqual(rowsOf("Me: Where is he from?\nWalt: From Ohio, to be exact."), [["Me", "Where is he from?"], ["Walt", "From Ohio, to be exact."]]);
});
