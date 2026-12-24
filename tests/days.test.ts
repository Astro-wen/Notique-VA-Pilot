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
  assert.equal((await read({ statement: "Helen will get the tax record by January 4.", suggested_task: { title: "Get the tax record" } })).suggested_task?.title, "Get the tax record");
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

test("G1: the day of a thing that is being arranged is not the day the work is due", async () => {
  const day = async (statement: string, follow_up_date: string, over: object = {}) => (await readAs({ statement, follow_up_date, tag: "User", ...over })).follow_up_date;
  for (const statement of [
    "Gloria will have Patrick book the photographer for the Cholla St house on Thursday, January 7 at 10 AM.",
    "Gloria will book the photographer for Thursday, January 7.",
    "Gloria will schedule the inspection for Jan 7 at 10 AM.",
    "Gloria will reschedule the photographer to Thursday, January 7 at 10 AM.",
    "Gloria will have the photographer booked for 1/7.",
    "Gloria asked Patrick to arrange the movers for Thursday at 10 AM.",
    "Gloria promised to call the club and reserve a table for Thursday, January 7.",
    "Gloria will order the yard sign for January 7, 2027.",
  ]) assert.equal(await day(statement, "2027-01-07"), null, statement);
  for (const statement of [
    // She does this herself on that day.
    "Morgan will tour homes with Marcus on Thursday, January 7 at 10 AM.",
    "Gloria will book the photographer by Thursday, January 7.",
    "Gloria will book the photographer no later than January 7.",
    "Gloria will book the photographer before January 7, for the open house.",
    "Gloria will book the photographer until January 7.",
    // A schedule, a book and an order are things here, and the date is hers.
    "Gloria will send the inspection schedule on January 7.",
    "Gloria will send the Cholla St schedule on January 7.",
    "Gloria will call the lender in order to confirm the rate on January 7.",
    "The showing is scheduled for Thursday, January 7 at 10 AM.",
    "On January 7 Gloria will book the photographer.",
    "Gloria will book the photographer.",
  ]) assert.equal(await day(statement, "2027-01-07"), "2027-01-07", statement);
  // Two days: only the one the model gave counts, and a date is never moved to the other one.
  const both = "Gloria will book the photographer by Monday, December 28 for the shoot on Thursday, January 7.";
  assert.deepEqual([await day(both, "2026-12-28"), await day(both, "2027-01-07")], ["2026-12-28", null]);
  // Not a promise or a request: a target date of the client stays.
  assert.equal(await day("They want to schedule the closing for January 7.", "2027-01-07", { section: "timeline", tag: "Target" }), "2027-01-07");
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
