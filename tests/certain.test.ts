import assert from "node:assert/strict";
import { test } from "node:test";
import { asDaySaid, askedFor, asNotes, daysInDoubt, endsWithHer, herContact, herName, herPurpose, laterDays, numbersLeftOut, phonesIn, ofClient, onceEach, oneName, onePlace, onlyMissing, onlyPromised, onlySaid, onlyThey, ordersContact, plainly, roomsToFill, saidOn, stillUnsaid, takenOut, toCheck, whichDay, withoutAmount, withoutClause, withoutGuessedNames, withoutGuessedStreets, withoutOnFile, withoutPassing, withoutWeekday, withoutWrongDate, workedOut, withoutWrongDays } from "@/lib/server/certain";

// Every first example is what the real model wrote on December 25, 2026, word for word.
process.env.OPENROUTER_API_KEY = "unit-test";
let reply: object = {};
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
const { draftDeliverable, extractFacts, transcribeScreenshots } = await import("@/lib/server/pipeline");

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

test("a date that is not on the weekday that was said goes, and the note stays in doubt", async () => {
  const LAURA = "We have her preapproval letter since last Friday.";
  const is = (text: string, want = text, given = LAURA) => assert.equal(withoutWrongDate(text, "2026-12-22", given), want);
  is("Laura and Steve have a preapproval letter, received since last Friday, December 19.", "Laura and Steve have a preapproval letter, received since last Friday.");
  is("Received on Friday morning, December 19, 2026, so it is new.", "Received on Friday morning, so it is new.");
  // Somebody said that date, or the two belong together, or there is no weekday.
  is("Received on Friday, December 19.", undefined, "It came Friday the 19th");
  is("Received on Friday, December 19.", undefined, "It came 12/19");
  for (const same of ["Received on Friday, December 18.", "Received on December 19.", "The lease ends on Sunday, January 31, 2027."]) is(same);

  // Twenty lines, so the number 19 stands in front of one of them.
  const lines = [LAURA, ...Array.from({ length: 19 }, () => "Yes.")].map((text) => ({ start_ms: null, speaker: "Laura", text }));
  const read = async (statement: string, follow_up_date: string | null = null) => {
    reply = { summary: statement, facts: [{ section: "next_steps", tag: "User", subject: "Janet", statement, lines: [1], confidence: 0.95, follow_up_date, suggested_task: { title: "Draft the email", description: statement } }] };
    const out = await extractFacts({ lines, eventTitle: "Call", eventType: "call", occurredAt: "2026-12-22T19:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Laura Brandt", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Janet", agentFullName: "Janet Kowalski" });
    return [out.facts[0].statement, out.facts[0].confidence, out.facts[0].suggested_task?.description, out.summary];
  };
  const kept = "Janet has the letter since last Friday.";
  assert.deepEqual(await read("Janet has the letter since last Friday, December 19."), [kept, 0.5, kept, kept]);
  // The day beside it may be right, and the VA looks all the same.
  assert.deepEqual((await read("Janet will send it by Monday, December 27.", "2026-12-28")).slice(0, 2), ["Janet will send it by Monday.", 0.5]);
  assert.deepEqual((await read("Janet will send it by Monday, December 28.", "2026-12-28")).slice(0, 2), ["Janet will send it by Monday, December 28.", 0.95]);
});

test("the wrong weekday of the conversation itself goes, its date is certain", () => {
  const ask = "Which weekend does June mean by next weekend, said on Wednesday, December 17?";
  assert.equal(saidOn(ask, "2026-12-17"), "Which weekend does June mean by next weekend, said on December 17?");
  assert.equal(saidOn(ask, "2026-12-18"), ask);
  assert.equal(saidOn(ask.replace("Wednesday", "Thursday"), "2026-12-17"), ask.replace("Wednesday", "Thursday"));
  assert.equal(saidOn("June visits by Wednesday, December 17.", "2026-12-17"), "June visits by Wednesday, December 17.");
});

test("a past weekday is no date of the talk itself in the summary", () => {
  const talk = ["What did you think of 4412 Sunnyside Avenue on Saturday?", "I loved the kitchen.", "I'll text it to you tonight."];
  const is = (text: string, want = text, lines = talk, said = "2026-12-26") => assert.equal(asDaySaid(text, said, lines), want);
  is("Helen wants one level. They saw 4412 Sunnyside Avenue on December 26. Helen likes the kitchen.", "Helen wants one level. They saw 4412 Sunnyside Avenue on Saturday. Helen likes the kitchen.");
  is("They saw 4412 Sunnyside Avenue on Saturday, December 26.", "They saw 4412 Sunnyside Avenue on Saturday.");
  is("They saw 4412 Sunnyside Avenue on Saturday morning, December 26.", "They saw 4412 Sunnyside Avenue on Saturday morning.");
  // Another date, the day the talk was, and a sentence no line with that weekday is about.
  for (const same of ["They saw 4412 Sunnyside Avenue on December 19.", "They talked on December 26.", "Which weekend is meant for 4412 Sunnyside Avenue, said on Saturday, December 26?", "Helen sends the number on December 26."]) is(same);
  const saw = "They saw 4412 Sunnyside Avenue on December 26.";
  // Said for that home: today, the date itself, or next Saturday. Or another weekday.
  is(saw, saw, [...talk, "We saw Sunnyside this morning."]);
  is(saw, saw, [...talk, "That was the 26th."]);
  is(saw, saw, ["Did you like 4412 Sunnyside Avenue? We go again next Saturday."]);
  is(saw, saw, ["What did you think of 4412 Sunnyside Avenue on Friday?"]);
});

test("the question which day was meant names the two days", () => {
  const asks = (text: string, want: string, said = "2026-12-26") => assert.equal(whichDay(text, said), want);
  asks("Which Friday is meant by next Friday for the showing at 418 Larkspur Bend, said on Saturday, December 26?", "Is it Friday, January 1 or Friday, January 8 for the showing at 418 Larkspur Bend?");
  asks("Which Friday does Denise mean by next Friday, said on Saturday, December 26?", "\"Next Friday\": is that Friday, January 1 or Friday, January 8?");
  asks("Which Friday does Gloria mean by next Friday at 3 PM, said on December 26?", "\"Next Friday at 3 PM\": is that Friday, January 1 or Friday, January 8?");
  // Said on the weekday itself, and about a weekend.
  asks("Which Friday is meant by next Friday for the HOA documents, said on Friday, December 25?", "Is it Friday, January 1 or Friday, January 8 for the HOA documents?", "2026-12-25");
  asks("Which weekend does Nora mean by next weekend, said on Thursday, December 24?", "\"Next weekend\": is that the weekend of Saturday, December 26 or the weekend of Saturday, January 2?", "2026-12-24");
  asks("Which day does Wang Lijuan want to see 52 Willow Ct again, said on Saturday, December 26?", "Which day does Wang Lijuan want to see 52 Willow Ct again?");
  // No day is worked out from words that were said on another day, and none where the question names one.
  for (const same of ["Which Friday is meant by next Friday, said on Thursday, December 24?", "Is next Friday, said on Saturday, December 26, Friday, January 8 for the photos?", "Which lender does Denise use?"]) asks(same, same);
  asks("Which Friday is meant by next Friday, January 8, said on Saturday, December 26?", "Which Friday is meant by next Friday, January 8?");
});

test("ec2-1: a question about next Friday that names no thing quotes the words, with their hour", () => {
  const ask = "Which Friday is meant by next Friday, said on Saturday, December 26?";
  const two = "is that Friday, January 1 or Friday, January 8?";
  for (const [line, words] of [["Next Friday, at nine in the morning, if the carpet people are done.", "Next Friday, at nine in the morning"], ["How about next Friday at 11 AM.", "Next Friday at 11 AM"], ["We could go next Friday at the house.", "Next Friday"], ["Next Friday, by noon.", "Next Friday, by noon"]]) assert.equal(whichDay(ask, "2026-12-26", [line]), `"${words}": ${two}`);
  assert.equal(whichDay("Which Friday is meant by next Friday at 3 for 14 Maple?", "2026-12-26"), "Is it Friday, January 1 or Friday, January 8 at 3 for 14 Maple?");
});

test("ec2-2, va12s-1: a talk that rules this Friday out right before means the later one", () => {
  const write = (lines: string[], text = "Helen will show the house next Friday at one.", said = "2026-12-26", cited = [lines.length - 1]) => laterDays(lines, said).write(text, cited);
  const LATER = "Helen will show the house on Friday, January 8 at one.";
  for (const lines of [
    ["Not this Friday, that's New Year's Day. Next Friday at one?"],
    ["This Friday is New Year’s Day, so not then. Next Friday, at one, if the carpet people are done."],
    ["This coming Friday is a holiday, so they get until next Friday at one."],
    ["This coming Friday is New Year's Day, so that one is out.", "Too bad.", "Next Friday at one then."],
    ["Can we do this Friday?", "I can't make it this Friday. Next Friday?"],
    ["Not this Friday, next Friday at one?"],
  ]) assert.equal(write(lines), LATER, lines.join(" / "));
  // Nothing rules it out for certain, another day is ruled out, it comes back, or it is said too far away.
  for (const lines of [
    ["Next Friday at one?"],
    ["Next Friday at one?", "This Friday is New Year's Day, so no."],
    ["Why not this Friday? Or next Friday at one."],
    ["Is this Friday out? Next Friday at one?"],
    ["Not this Thursday. Next Friday at one."],
    ["This Friday is Christmas Day. Next Friday at one."],
    ["Not this Friday. No wait, this Friday works after all. Next Friday at one I am away."],
    ["This Friday is New Year's Day.", "Yes.", "How is the roof?", "Next Friday at one."],
  ]) assert.equal(write(lines), "Helen will show the house next Friday at one.", lines.join(" / "));
  // Said on a Friday, "this Friday" can be the day itself.
  assert.equal(write(["Not this Friday. Next Friday at one?"], undefined, "2026-12-25"), "Helen will show the house next Friday at one.");
  const day = ["Not this Friday, that's New Year's Day. Next Friday at one?"];
  for (const [text, want] of [["The buyers have until next Friday at noon.", "The buyers have until Friday, January 8 at noon."], ["Next Friday at one, Helen shows it.", "Friday, January 8 at one, Helen shows it."], ["Comps by Tuesday, December 29. The photos are set for next Friday.", "Comps by Tuesday, December 29. The photos are set for Friday, January 8."], ["Helen will bring keys to next Friday's showing.", ""], ["It is next Friday, January 8.", ""], ["This Friday or next Friday.", ""], ["Ida visits next weekend.", ""], ["Dale paints next Wednesday.", ""]]) assert.equal(write(day, text), want || text);
  // One of two lines that say it is not certain, so a note about both is not either.
  const both = [day[0], "a", "b", "c", "My sister comes next Friday."];
  assert.deepEqual([write(both, undefined, undefined, [0]), write(both, undefined, undefined, [0, 4]), laterDays(both, "2026-12-26").write("Next Friday.")], [LATER, "Helen will show the house next Friday at one.", "Next Friday."]);
  assert.equal(laterDays(["Hello."], "2026-12-26").write("Next Friday."), "Next Friday.");
});

test("rd3-2: the day is only certain where nothing behind it takes it back or names another one", () => {
  const D = "2026-12-26";
  const NOTE = "Harold will send the offer next Friday.";
  const Q = "Which Friday does Nadia mean by next Friday, said on Saturday, December 26?";
  const OUT = ["Not this Friday, that is New Year's Day. Next Friday?", "I will send the offer then."];
  const open = (lines: string[]) => {
    const later = laterDays(lines, D);
    assert.equal(later.write(NOTE, [0]), NOTE, lines.join(" / "));
    assert.equal(later.answered(Q, [0], [later.write(NOTE, [0])]), false, lines.join(" / "));
  };
  for (const back of [
    "Can you do it the week before?", "Could we do it a week early?", "Let us do January first then.", "New Years works for me too.", "Oh, this one coming is fine too.", "Could you do Wednesday instead?",
    "Can you do it the 30th?", "Make it December 30 please.", "Can you do it tomorrow?", "Monday is better for me.", "That is too late. Can you do it before the holiday?", "Can I have it before New Year's?", "Dec 30 is good.", "The thirtieth would be better.",
    "12/30 works.", "How about Wed?", "Sat at 2?", "I need it within six days.", "Can you do it earlier?", "Let us push it a week.", "Two days before is better.", "Let us do the weekend.", "Can we do it next week?", "The holiday is fine with me.", "I would rather do it before then.", "Mejor el miércoles.",
    "The photographer can come Wednesday.", "The painter could do Monday.", "I will send it by Tuesday.", "I will email you the offer by Tuesday.", "Jan one is fine.", "OK then, this Friday it is.", "Back to the original date.", "I got that wrong, we are home then.", "1st works.", "1-4 works.", "The upcoming one, right?", "Same day as the inspection.", "That is two weeks away!", "So six days from now?", "Can you send it now?",
  ]) {
    open([...OUT, back, "Yes, that works."]);
    open([...OUT, "And the roof?", "It is new.", "Good.", back]);
    open([`${OUT[0]} ${back}`]);
  }
  // Another word for the same visit, or a work that can be the thing itself.
  open(["And the pictures?", OUT[0], "The photographer comes Wednesday."]);
  open(["When is the painter done?", OUT[0], "The painter comes Wednesday."]);
  open(["When can we see it?", OUT[0], "I'll call you tomorrow and we pick a day."]);
  open(["I see.", OUT[0], "I'll email you the offer by Tuesday."]);
  open(["Can we see it?", ...OUT, "I'll email you the offer by Tuesday."]);
  open(["When can the inspector come?", OUT[0], "I'll send you the inspector on Tuesday."]);

  // Nothing takes it back: said again, thanks, a month, a day of something that is certainly another work.
  const sure = (lines: string[]) => assert.equal(laterDays(lines, D).write(NOTE), "Harold will send the offer on Friday, January 8.", lines.join(" / "));
  for (const more of ["Next Friday is good. I'll take the afternoon off.", "Friday the 8th, good.", "We still move at the end of February.", "I'll send you the disclosures before then.", "Happy New Year!", "This Friday is a holiday anyway.", "We close on January 29.", "I'll call you as soon as I hear.", "The painter needs two days.", "It is on 5th Avenue."]) sure([...OUT, more]);
  for (const more of ["The repair man comes Tuesday. It's only a spring.", "The painter comes on Monday. He needs two days.", "I'll email Curtis the address and the gate code by Tuesday.", "Yes, the movers are booked for the 28th."]) sure(["And when does the photographer come?", OUT[0], more]);
});

test("rd3-2: a message that moves the visit, and a no without a day, keep the question", () => {
  const NOTE = "The photographer comes to 14 Maple next Friday at one.";
  const Q = "Which Friday is meant by next Friday for the photographer?";
  const TALK = ["This Friday is New Year's Day. Next Friday at one for the photos?", "Sounds good, thank you."];
  const written = (...lines: string[]) => laterDays(lines, "2026-12-26").write(NOTE, [0]);
  for (const back of [
    "I'll text Dana to come Wednesday.", "I'll call them and ask for Tuesday.", "I'll text Dana to be there tomorrow.", "I'll call Dana and move it to Thursday.", "I will text Dana to make it Monday.", "I'll text Dana for Wednesday.", "I'll text Dana the new time by Wednesday.", "I'll send you the crew by Wednesday.", "I'll text Dana, Wednesday.", "I'll call the crew in on Wednesday.",
    "Could we do it another day?", "That does not work for me.", "That doesn't work.", "Weds is better.", "Two weeks out is better.", "In two weeks.", "Right after Christmas is better.", "The eve is better.", "Not then.", "Next wk?", "I can't then.", "We're out of town that day.", "Let's hold off.", "The photographer has moved it.", "Before the open house.", "Any day but that.", "Can it be later?", "Mid January?", "Let me check with Tom first.", "Dana is booked that day.", "She can't.",
  ]) {
    assert.equal(written(...TALK, back), NOTE, back);
    assert.equal(written(TALK[0], back), NOTE, back);
    assert.equal(laterDays([...TALK, back], "2026-12-26").answered(Q, [0], [NOTE]), false, back);
  }
  // Only as the answer itself: later on it answers something else.
  for (const no of ["No.", "Maybe.", "I'm not sure.", "We'll be in Hawaii."]) assert.equal(written(TALK[0], no), NOTE, no);
  for (const more of ["I'm not sure. I'll ask and let you know.", "I'll email Curtis the address and the gate code by Tuesday.", "And I will call your lender Noe Kealoha on the 2nd.", "We have to be out of the rental in two weeks.", "It can't be helped.", "Half of them are out of town.", "All right. We move to Tucson at the end of February.", "I'm off that day.", "No problem.", "The glass man comes Wednesday."]) assert.equal(written(...TALK, more), "The photographer comes to 14 Maple Friday, January 8 at one.", more);
  // A question whose second sentence says something new about the later day is not answered.
  assert.equal(laterDays(TALK, "2026-12-26").answered(`${Q} Friday, January 8 does not suit Dana, ask for another day.`, [0], ["The photographer comes Friday, January 8 at one."]), false);
});

test("rd3-2: a day said twice is judged by the first time", () => {
  const talk = ["The next thing is their inspector.", "Not this Friday, because of the holiday. Next Friday at ten.", "Next Friday at ten. The house is empty then.", "He can use the lockbox on the back door.", "I'll email Neil the address and the lockbox code by Tuesday."];
  const NOTE = "Neil Farrow inspects the house next Friday at ten.";
  assert.equal(laterDays(talk, "2026-12-26").write(NOTE), "Neil Farrow inspects the house Friday, January 8 at ten.");
  assert.equal(laterDays([...talk, "Tuesday is better for the inspection."], "2026-12-26").write(NOTE), NOTE);
});

test("va13s-2: everybody off for the holiday rules this Friday out", () => {
  const write = (line: string) => laterDays([line], "2026-12-26").write("Roger will meet Kevin next Friday at two.");
  for (const line of ["This Friday everybody is off for New Year's. Next Friday at two?", "This Friday everyone's off for the holiday, so not then. Next Friday at two?"]) assert.equal(write(line), "Roger will meet Kevin on Friday, January 8 at two.", line);
  for (const line of ["This Friday everybody is off for New Year's, so that would be good. Or next Friday at two?", "This Friday everybody is off for Christmas. Next Friday at two?", "Is this Friday everybody is off for New Year's? Next Friday at two?", "This Friday everybody is off. Next Friday at two?"]) assert.equal(write(line), "Roger will meet Kevin next Friday at two.", line);
});

test("ec3-1, va13s-1: a sentence behind the question does not hide it", () => {
  const Q = "Which Friday is meant by next Friday for the photographer, said on Saturday, December 26? Friday, January 1 is New Year's Day.";
  assert.equal(whichDay(Q, "2026-12-26"), "Is it Friday, January 1 or Friday, January 8 for the photographer? Friday, January 1 is New Year's Day.");
  // One that names the days itself, one more question, and any other question stay as they are.
  for (const same of ["Which Friday is meant by next Friday, said on Saturday, December 26? It could mean January 1 or January 8.", "Which Friday is meant by next Friday? Who pays?", "Which lender does Denise use? Nadia did not say."]) assert.equal(whichDay(same, "2026-12-26"), same);
  const later = laterDays(["This Friday is New Year's Day, so not then. Next Friday, at one in the afternoon."], "2026-12-26");
  const told = ["The photographer comes to Tamarack Bend Friday, January 8 at 1 PM."];
  assert.equal(later.answered(Q, [0], told), true);
  // What says something else is not lost.
  for (const more of ["Which Friday is meant by next Friday for the photographer? The price is also open.", "Which Friday is meant by next Friday for the photographer? Friday, January 1 is New Year's Day. Who pays?"]) assert.equal(later.answered(more, [0], told), false, more);
});

test("rd3-3: a number the talk takes back is not written into the note, the VA looks at it", () => {
  const left = (...lines: string[]) => numbersLeftOut([{ subject: "Paul Reyes", statement: "Paul Reyes is the inspector.", lineIdx: [0] }], lines.map((text) => ({ speaker: "Nadia", text })), ["Paul Reyes is the inspector."], "Harold Quist").get(0);
  const N = "Paul Reyes, 206-555-0190";
  for (const lines of [
    [`${N}. That is the old number, do not use it.`], [`${N}, no longer works.`], [`${N} (old number)`], [N, "Wrong number, sorry, it ends in 0191"], [N, "Sorry, that is Ken's number."], ["The new inspector sits next to Paul Reyes, 206-555-0190."],
    [N, "Thanks.", "Oh wait, that number is wrong."], [`${N}. Don't call it.`], [`${N}. Old number though.`], [N, "That one is disconnected."], [N, "That's Ken's cell."], [`${N}. It doesn’t work.`], [N, "Paul has a new number now."],
  ]) assert.equal(left(...lines), null, lines.join(" / "));
  for (const lines of [["The inspector is Paul Reyes, 206-555-0190."], [N], [`${N}.`, "Thanks, I will call him on Monday."], [`${N}. He is very good.`, "Great.", "The house needs a new roof."], [`${N}, call him after five.`], ["Is that Ken's number?", "a"].reverse().map((l) => (l === "a" ? `${N}.` : "When can he come?"))]) assert.equal(left(...lines), "Phone 206-555-0190.", lines.join(" / "));
});

test("rd3-3: a number that is somebody else's, or taken back in plain words, is not written either", () => {
  const left = (...lines: string[]) => numbersLeftOut([{ subject: "Paul Reyes", statement: "Paul Reyes is the inspector.", lineIdx: [0] }], lines.map((text) => ({ speaker: "Nadia", text })), ["Paul Reyes is the inspector."], "Harold Quist").get(0);
  const N = "The inspector is Paul Reyes, 206-555-0190";
  for (const back of ["That's his wife's number.", "That is his assistant's cell.", "That's his wife's.", "That's Ken's.", "It's Ken.", "That's not it.", "No, that's not it.", "Hold on, that's not the one.", "Ignore that number.", "Strike that.", "Delete that.", "That one is outdated.", "It's out of date.", "It is not in service.", "I mean 0191.", "It should be 0191.", "The last four are 0191.", "That is my number.", "That's the front desk.", "Check that number."]) {
    assert.equal(left(`${N}. ${back}`), null, back);
    assert.equal(left(`${N}.`, back), null, back);
  }
  for (const tail of [", his wife's cell.", " (his wife).", " (office).", " (Ken).", ", outdated.", ", I think."]) assert.equal(left(N + tail), null, tail);
  for (const more of ["That's his cell.", "That is Paul's cell.", "Call his cell after five.", "It's 20 miles away.", "It's 400 for the visit.", "We're at my sister's.", "That's great.", "It's Monday today.", "I'll phone him tomorrow.", "My cell is 425-555-0111."]) assert.equal(left(`${N}.`, more), "Phone 206-555-0190.", more);
  for (const tail of [" (cell).", " (his cell).", ", he is great.", ", call him after five."]) assert.equal(left(N + tail), "Phone 206-555-0190.", tail);
});

test("rd3-5: a number somebody gave the User is not the User's own", () => {
  const left = (text: string) => numbersLeftOut([{ subject: "Paul Reyes", statement: "Paul Reyes is the inspector.", lineIdx: [0] }], [{ speaker: "Harold Quist", text }], ["Paul Reyes is the inspector."], "Harold Quist").get(0);
  for (const text of ["Paul Reyes does my inspections, 206-555-0190.", "Paul Reyes gave me this number, 206-555-0190.", "Paul Reyes called me from a new cell, 206-555-0190.", "Paul sent me the new number, it is 206-555-0190."]) assert.equal(left(text), null, text);
  for (const text of ["My number is 206-555-0190, Paul Reyes has it too.", "Paul Reyes can call me any time at 206-555-0190.", "I gave Paul Reyes my new cell, 206-555-0190.", "Paul Reyes called my cell, 206-555-0190.", "Paul told me you lost my number, it is 206-555-0190."]) assert.equal(left(text), undefined, text);
});

test("ec3-3: the check list calls the User by name, and another agent stays", () => {
  const says = (gap: string, want: string, draft = "Welcome to Maple Street!") => assert.equal(herContact(gap, "Helen", draft), want);
  says("Agent phone number and email address to include for questions.", "Helen's phone number and email address to include for questions.");
  says("Fill it with figures from a lender's estimate or the agent's standard cost schedule.", "Fill it with figures from a lender's estimate or Helen's standard cost schedule.");
  for (const same of ["Agent name for the greeting.", "Listing agent's phone number.", "Seller's mailing address or the agent contact the offer should be sent to.", "Agent phone number, or the buyer's agent."]) says(same, same);
  says("Agent phone number.", "Agent phone number.", "Hello,\n\nCould the listing agent send the disclosures?");
  assert.equal(herContact("Agent phone number.", null, ""), "Agent phone number.");
  // Another agent, however the draft says it, or any agent in the request and the notes: it may be that one's number.
  for (const draft of ["The agent for the seller, Tom Hale, opens the door at 1 PM.", "The agent representing the seller is Tom Hale.", "Please ask the agent at Windermere.", "Send this to Tom Hale, Realtor at Compass."]) says("Agent phone number.", "Agent phone number.", draft);
  for (const given of ["Email to the listing agent of 14 Maple", "people: Tom Hale is the agent for the seller.", "Tom Hale is an agent."]) assert.equal(herContact("Agent phone number.", "Helen", "Hi Tom, has the seller received other offers?", given), "Agent phone number.", given);
  assert.equal(herContact("Agent phone number.", "Helen", "Call for a showing.", "Flyer for 14 Maple\nOne page."), "Helen's phone number.");
});

test("va13j-10: words behind what is not known yet go with it", () => {
  for (const [text, want] of [
    ["The mason's full name, which Adele fills in (not in the facts known so far).", "The mason's full name, which Adele fills in (not known yet)."],
    ["The rooms are not in the notes yet; placeholders are in the draft.", "The rooms are not known yet; placeholders are in the draft."],
    ["The price is not in the facts yet known.", "The price is not known yet."],
    ["The roof year is not in the facts given, so ask.", "The roof year is not known yet, so ask."],
    ["The fee is not in the notes and must be read.", "The fee is not known yet and must be read."],
  ]) assert.equal(plainly(text, "Adele"), want);
});

test("rd3-4: a party that a question has just named is who \"they\" are", () => {
  const TERM = "They like it. They'll sign if we waive the inspection contingency.";
  const doubt = (who: string, ...lines: string[]) => onlyThey(lines, "Harold Quist Nadia Farrow")(`The ${who} will sign if Nadia waives the inspection contingency.`);
  const ASK = "Did the seller see our offer?";
  assert.equal(doubt("seller", ASK, "I am curious too.", "Yes, this morning.", TERM), false);
  assert.equal(doubt("seller", "Hi Tom.", ASK, "I am curious too.", "Yes.", "This morning.", TERM), false);
  // Another party came up since, the question is about two, it is too far back, or it was no question.
  assert.equal(doubt("lender", "Did the lender see it?", "Not yet.", "And the sellers?", "Yes, this morning.", TERM), true);
  assert.equal(doubt("lender", "Did the lender hear from the seller?", "a", "b", TERM), true);
  assert.equal(doubt("seller", ASK, "a", "b", "c", "d", TERM), true);
  assert.equal(doubt("seller", "The seller has a big dog.", "a", "b", TERM), true);
});

test("rd3-4: anybody else who came up since the question can be meant by \"they\"", () => {
  const doubt = (...lines: string[]) => onlyThey([...lines, "They'll sign if we waive the inspection contingency."], "Harold Quist Nadia Farrow")("The seller will sign if Nadia waives the inspection contingency.");
  const ASK = "Did the seller see our offer?";
  for (const who of ["I talked to Ken and Maria yesterday.", "Cascade Funding called about the loan.", "Cascade called.", "The title people called.", "The Hendersons made an offer on theirs too.", "My aunt and uncle called.", "Those two are difficult.", "ken and maria called.", "I spoke with ken."]) {
    assert.equal(doubt(ASK, "No idea.", who), true, who);
    assert.equal(doubt(ASK, who, "Yes."), true, who);
    assert.equal(doubt(`${ASK} ${who}`, "Yes.", "OK"), true, who);
  }
  assert.equal(doubt("Did the seller talk to Ken?", "Yes.", "OK"), true);
  for (const none of ["I am curious too.", "Yes, this morning.", "OK", "They like it.", "Harold, any news?", "It went out on Monday."]) assert.equal(doubt(ASK, none, "Yes."), false, none);
});

test("ec2-2: the later day stands in the sentence as a person writes it", () => {
  const { write } = laterDays(["Not this Friday, that's New Year's Day. Next Friday at one?"], "2026-12-26");
  for (const [text, want] of [
    ["Nadia wants next Friday at one.", "Nadia wants Friday, January 8 at one."],
    ["Next Friday is the deadline for the offer.", "Friday, January 8 is the deadline for the offer."],
    ["Nadia's next Friday showing is at one.", "Nadia's Friday, January 8 showing is at one."],
    ["The showing was moved to next Friday at one.", "The showing was moved to Friday, January 8 at one."],
    ["Nadia is free Thursday and next Friday.", "Nadia is free Thursday and Friday, January 8."],
    ["Next Friday Helen will show the house.", "On Friday, January 8 Helen will show the house."],
    ["Helen will take the photos next Friday morning.", "Helen will take the photos on Friday, January 8 in the morning."],
    ["Helen will offer Nadia next Friday.", "Helen will offer Nadia Friday, January 8."],
    ["Helen will send the list Nadia wants next Friday.", "Helen will send the list Nadia wants Friday, January 8."],
  ]) assert.equal(write(text, [0]), want);
});

test("ec2-2: the day is open where the talk takes it back or is of several days, and another question stays", () => {
  const OUT = "Not this Friday, that's New Year's Day. Next Friday at one?";
  const D = "2026-12-26";
  const NOTE = "Helen will show the house next Friday at one.";
  const WHICH = "Which Friday is meant by next Friday?";
  for (const back of ["Actually, Friday works after all.", "Sorry, I do have time on New Year's Day. Let's do that one.", "Hm, I would rather do the first one.", "Hm, the first.", "I can do the 1st.", "Friday is fine too.", "Can we do 1/1?", "那就第一个吧"]) {
    for (const lines of [[OUT, back, "Great."], [OUT, "Fine.", "And the roof?", "It is new.", back]]) {
      const later = laterDays(lines, D);
      assert.equal(later.write(NOTE, [0]), NOTE, back);
      assert.equal(later.answered(WHICH, [0], [NOTE]), false, back);
    }
  }
  for (const more of ["Great, see you then.", "Happy New Year!", "The first offer was low.", "See you Friday the 8th.", "We close on January 29."]) assert.notEqual(laterDays([OUT, more], D).write(NOTE, [0]), NOTE, more);
  // A chat pasted later: its days are not counted from today.
  for (const lines of [[`[12/21/26, 2:30:11 PM] Nadia: ${OUT}`, "[12/26/26, 9:00:11 AM] Nadia: Hello."], [`21/12/2026, 14:30 - Nadia: ${OUT}`], [`2026-12-21 14:30 Nadia: ${OUT}`], ["Date: December 21, 2026", OUT], ["Yesterday 2:30 PM", OUT]]) assert.equal(laterDays(lines, D).write(NOTE), NOTE, lines[0]);
  assert.equal(laterDays([OUT], D, ["Nadia, Mon Dec 21"]).write(NOTE), NOTE);
  assert.notEqual(laterDays([`[12/26/26, 2:30:11 PM] Nadia: ${OUT}`], D).write(NOTE), NOTE);

  const later = laterDays(["The lender needs my papers by Friday.", "Which Friday?", "I will ask them.", OUT], D);
  const told = [later.write(NOTE, [3])];
  assert.equal(later.answered(WHICH, [3], told), true);
  for (const cited of [[0], [0, 3]]) assert.equal(later.answered("Which Friday does the lender need the papers, January 1 or January 8?", cited, told), false);
  // The day has to be told somewhere, and nowhere left open.
  assert.deepEqual([later.answered(WHICH, [3], ["Helen will call."]), later.answered(WHICH, [3], [...told, "The next Friday is fine."])], [false, false]);
});

test("ec2-2: then nobody is asked, and the note, its work and the summary carry the day", async () => {
  const read = async (text: string, facts: object[]) => {
    reply = { summary: "Helen will show Teddy the house next Friday at one.", facts };
    return extractFacts({ lines: [{ start_ms: null, speaker: "Helen", text }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-26T12:10:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Teddy Nolan", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Helen", agentFullName: "Helen Ortiz" });
  };
  const show = { section: "next_steps", tag: "User", subject: "Helen", statement: "Helen will show Teddy the house next Friday at one.", lines: [1], confidence: 0.9, follow_up_date: "2027-01-01", suggested_task: { title: "Draft the showing request", description: "Ask for next Friday at one." } };
  const ask = (statement: string) => ({ section: "questions", statement, lines: [1], confidence: 0.9 });
  const which = ask("Which Friday is meant by next Friday at one, said on Saturday, December 26?");
  const out = await read("Not this Friday, that's New Year's Day. Next Friday at one?", [show, which, ask("Which Friday does Helen mean by next Friday, and who brings the keys?")]);
  assert.deepEqual(out.facts.map((f) => f.statement), ["Helen will show Teddy the house on Friday, January 8 at one.", "Which Friday does Helen mean by next Friday, and who brings the keys?"]);
  // The day the model worked out is not taken over.
  assert.deepEqual([out.facts[0].follow_up_date, out.facts[0].confidence, out.facts[0].suggested_task?.description, out.summary], [null, 0.9, "Ask for Friday, January 8 at one.", "Helen will show Teddy the house on Friday, January 8 at one."]);
  // The question alone is still a finished read.
  assert.deepEqual((await read("Not this Friday. Next Friday at one?", [which])).facts, []);
  const open = await read("Next Friday at one?", [show, which]);
  assert.deepEqual([open.facts.map((f) => f.statement), open.summary], [["Helen will show Teddy the house next Friday at one.", "\"Next Friday at one\": is that Friday, January 1 or Friday, January 8?"], "Helen will show Teddy the house next Friday at one."]);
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

test("a street gets no kind that nobody said", () => {
  const plain = withoutGuessedStreets("Gloria called. she may see 14 Maple next fri 3pm. also 62 Quarry Lane and 9 oak. The Elm Street house, 12 Elm. Then 12 5th and E 20 Birch and 5 Vista Terrace, 7 Park, 8 Lake View");
  const is = (text: string, want = text) => assert.equal(plain(text), want);
  is("She may see 14 Maple St next Friday at 3 PM.", "She may see 14 Maple next Friday at 3 PM.");
  is("Call sheet for 14 Maple Street", "Call sheet for 14 Maple");
  is("9 Oak Ct. is nice.", "9 Oak is nice.");
  is("Draft the showing request for 14 Maple St., with the time.", "Draft the showing request for 14 Maple, with the time.");
  is("The house is at 12 5th Ave.", "The house is at 12 5th.");
  // The full stop of the sentence stays.
  is("She may see 14 Maple St. Gloria called.", "She may see 14 Maple. Gloria called.");
  is("8 Lake View Dr", "8 Lake View");
  // Said in another form, or nowhere at all.
  for (const same of ["62 Quarry Ln at 3", "12 Elm St", "77 Birch Ct", "5 Vista Ter", "14 Maple Row Street"]) is(same);
  // An earlier note counts as said, and so does "Maple" with its kind elsewhere.
  assert.equal(withoutGuessedStreets("14 Maple next Friday\nshe liked 14 Maple Street")("14 Maple St"), "14 Maple St");
  assert.equal(withoutGuessedStreets("E 14 Maple works")("E 14 Maple St"), "E 14 Maple");
  assert.equal(withoutGuessedStreets("14 E Maple works")("14 E Maple St"), "14 E Maple");
  // hd2-3: a Chinese talk has no space beside the address, and can say its kind in either language.
  for (const talk of ["她想下周五下午3点看14 Maple那套房子", "想看14 Maple", "14 Maple 也想看"]) assert.equal(withoutGuessedStreets(talk)("14 Maple St"), "14 Maple", talk);
  for (const talk of ["看14 Maple Street那套", "看14 Maple街那套", "看14 Mapleton那套", "看114 Maple那套"]) assert.equal(withoutGuessedStreets(talk)("14 Maple St"), "14 Maple St", talk);
  // What follows in the talk belongs to no address: "14 Maple, Court is closed", "14 Maple is on a lane".
  assert.equal(withoutGuessedStreets("I like 14 Maple, it is a street with trees")("14 Maple Street"), "14 Maple");
});

test("the street nobody said stands in no note, no summary and no request", async () => {
  reply = { summary: "Gloria may see 14 Maple Street.", facts: [{ section: "next_steps", tag: "User", subject: "Joan", statement: "Joan will show Gloria 14 Maple St.", lines: [1], confidence: 0.9, suggested_task: { title: "Draft the call sheet for 14 Maple Street", description: "Give the time at 14 Maple St, and the drive to 62 Quarry Ln." } }, { section: "properties", tag: "Liked", subject: "14 Maple Street", statement: "Gloria likes 14 Maple Street.", lines: [1], confidence: 0.9 }] };
  const read = (text: string) => extractFacts({ lines: [{ start_ms: null, speaker: "Joan", text }], eventTitle: "Note", eventType: "messages", occurredAt: "2026-12-26T10:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Gloria Benson", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Joan", agentFullName: "Joan Hart" });
  const out = await read("I will show you 14 maple after 62 quarry lane");
  assert.deepEqual([out.summary, out.facts[0].statement, out.facts[0].suggested_task?.title, out.facts[0].suggested_task?.description, out.facts[1].subject], ["Gloria may see 14 Maple.", "Joan will show Gloria 14 Maple.", "Draft the call sheet for 14 Maple", "Give the time at 14 Maple, and the drive to 62 Quarry Ln.", "14 Maple"]);
  assert.equal((await read("I will show you 14 maple st")).summary, "Gloria may see 14 Maple Street.");
});

test("a phone number that was said for somebody stands in the note, or the VA looks at it closely", async () => {
  const TERI = "Almost. I'm working with Teri Vance at Cascade Credit Union, 206-555-0172.";
  const ALAN = "My brother Alan. He knows buildings. His number is 206-555-0175.";
  const left = (text: string, notes: [string, string][], more: string[] = [], speaker = "Monica") => [...numbersLeftOut(notes.map(([subject, statement]) => ({ subject, statement, lineIdx: [0] })), [{ speaker, text }], [...notes.map((n) => n[1]), ...more], "Joan Hart")];
  assert.deepEqual(left(TERI, [["Teri Vance", "Teri Vance at Cascade Credit Union: Monica's lender."]]), [[0, "Phone 206-555-0172."]]);
  assert.deepEqual(left("Teri's cell is (206) 555-0172", [["Teri Vance", "Teri Vance: lender."]]), [[0, "Phone (206) 555-0172."]]);
  // Nothing says for certain whose it is, or the name stands in another sentence.
  for (const [text, who] of [[ALAN, "Alan"], ["Call Teri Vance or Bob, 206-555-0172.", "Teri Vance"], ["Bob and Teri, 206-555-0172", "Teri"], ["Teri said to use my number, 206-555-0172", "Teri"], ["Teri, 206-555-0172 or 206-555-0173", "Teri"], ["Teri is off, use Bob Lane, 206-555-0172", "Teri"], ["My number is 206-555-0172", "Monica"]]) assert.deepEqual([...new Map(left(text, [[who, `${who}: helps.`]]))][0], [0, null], text);
  // Two people on one line: it is about the one who is named there.
  assert.deepEqual(left(TERI, [["Monica Sayers", "Monica Sayers buys."], ["Teri Vance", "Teri Vance: lender."]]), [[1, "Phone 206-555-0172."]]);
  // In a note already, however it is written there. Her own number, and what is no phone number.
  assert.deepEqual(left(TERI, [["Teri Vance", "Teri Vance: lender."]], ["Monica's lender is at 206 555 0172."]), []);
  assert.deepEqual(left("My cell is 720 555 0188 if you get lost, Monica.", [["Monica Sayers", "Monica buys."]], [], "Joan"), []);
  for (const none of ["Teri, MLS 206-555-0172", "Teri, parcel number 206-555-0172", "Teri owes $206,555,0172", "Teri, 12-206-555-0172-9", "Teri, 2065550172 4"]) assert.deepEqual(left(none, [["Teri", "Teri: lender."]]), [], none);

  const people = (subject: string, statement: string, line: number) => ({ section: "people", tag: "Other", subject, statement, lines: [line], confidence: 0.95 });
  reply = { facts: [people("Teri Vance", "Teri Vance at Cascade Credit Union: Monica's lender, working on her loan.", 1), people("Alan", "Alan, Monica's brother: helps her decide and knows buildings", 2)] };
  const out = await extractFacts({ lines: [TERI, ALAN].map((text) => ({ start_ms: null, speaker: "Monica", text })), eventTitle: "Texts", eventType: "messages", occurredAt: "2026-12-26T10:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Monica Sayers", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Joan", agentFullName: "Joan Hart" });
  assert.deepEqual(out.facts.map((f) => [f.statement, f.confidence]), [["Teri Vance at Cascade Credit Union: Monica's lender, working on her loan. Phone 206-555-0172.", 0.95], ["Alan, Monica's brother: helps her decide and knows buildings", 0.5]]);
});

test("rdv-1: a phone number in brackets is one", () => {
  const read = (text: string) => phonesIn(text).map((p) => p.number);
  assert.deepEqual(read("Howard Lim (206-555-0168), Glenn ((206) 555-0133), Paula (+1 425 555 0169)"), ["206-555-0168", "(206) 555-0133", "+1 425 555 0169"]);
  assert.deepEqual(read("They owe ($206,555,0172), and (12-206-555-0172-9), (MLS 206-555-0172)"), []);
  const left = (text: string, subject: string, statement: string) => [...numbersLeftOut([{ subject, statement, lineIdx: [0] }], [{ speaker: "Denise", text }], [statement], "Joan Hart")];
  // It stands in the note already.
  assert.deepEqual(left("Almost. I'm working with Howard Lim at Puget Credit Union, 206-555-0168.", "Howard Lim", "Howard Lim at Puget Credit Union (206-555-0168): Denise's lender on her loan."), []);
  assert.deepEqual(left("My brother Glenn. He knows buildings. His number is 206-555-0169.", "Glenn", "Glenn, Denise's brother (206-555-0169): helping her decide."), []);
  assert.deepEqual(left("I'm working with Howard Lim, 206-555-0168.", "Howard Lim", "Howard Lim: the lender on her loan (206-555-0168)."), []);
  assert.deepEqual(left("I'm working with Howard Lim, 206-555-0168.", "Howard Lim", "Howard Lim: the lender on her loan, 206-555-0168."), []);
  // Said in brackets and left out.
  assert.deepEqual(left("I'm working with Howard Lim (206-555-0168).", "Howard Lim", "Howard Lim: Denise's lender."), [[0, "Phone 206-555-0168."]]);
  assert.deepEqual(left("I'm working with Howard Lim ((206) 555-0168).", "Howard Lim", "Howard Lim: Denise's lender."), [[0, "Phone (206) 555-0168."]]);
});

test("rd-2: a number is nobody's for certain when somebody else is named before", () => {
  const left = (text: string) => [...new Map(numbersLeftOut([{ subject: "Paul Reyes", statement: "Paul Reyes is the inspector.", lineIdx: [0] }], [{ speaker: "Dana", text }], ["Paul Reyes is the inspector."], "Joan Hart"))][0][1];
  for (const text of ["Ken took over from Paul Reyes, 206-555-0190.", "ken took over from Paul Reyes, 206-555-0190.", "Ken works with Paul Reyes, 206-555-0190", "Ken replaced Paul Reyes, 206-555-0190.", "Ken works alongside Paul Reyes, 206-555-0190.", "Call Ken, he works with Paul Reyes, 206-555-0190.", "He covers for Paul Reyes, 206-555-0190.", "Ken took over from Dr. Paul Reyes, 206-555-0190.", "Joan took over from Paul Reyes, 206-555-0190.", "Paul Reyes, 206-555-0190 is Ken's cell."]) assert.equal(left(text), null, text);
  for (const text of ["Almost. I'm working with Paul Reyes at Cascade Credit Union, 206-555-0190.", "Paul Reyes, 206-555-0190.", "Inspector is Paul Reyes, 206-555-0190. Call before noon.", "Call Paul Reyes, 206-555-0190", "For the inspection I use Paul Reyes, 206-555-0190.", "Hi Joan, the inspector is Paul Reyes, 206-555-0190.", "He is Paul Reyes, 206-555-0190.", "We talked to Paul Reyes (206-555-0190)."]) assert.equal(left(text), "Phone 206-555-0190.", text);
});

test("rd-2: words around the name or behind the number that give it to somebody else", () => {
  const left = (text: string) => numbersLeftOut([{ subject: "Gail Moreno", statement: "Gail Moreno is a lender.", lineIdx: [0] }], [{ speaker: "Nadia", text }], [], "Harold Quist").get(0);
  for (const text of ["I took over for Gail Moreno, 206-555-0133.", "I'm filling in for Gail Moreno, 206-555-0133.", "omar took over for Gail Moreno, 206-555-0133.", "The wife of Gail Moreno, 206-555-0133.", "The assistant for Gail Moreno, 206-555-0133.", "Gail Moreno, 206-555-0133, is Omar's number.", "Gail Moreno, 206-555-0133 (Omar's cell).", "Gail Moreno, 206-555-0133, ask for Omar.", "The new lender for Gail Moreno, 206-555-0133."]) assert.equal(left(text), null, text);
  for (const text of ["Gail Moreno, 206-555-0133, is our lender.", "Gail Moreno, 206-555-0133, is Nadia's lender.", "Gail Moreno, 206-555-0133, That's her cell.", "Ask for Gail Moreno, 206-555-0133.", "The number for Gail Moreno, 206-555-0133.", "Call Gail Moreno (206-555-0133)."]) assert.equal(left(text), "Phone 206-555-0133.", text);
});

test("rd-1: the User's own number marks no note about somebody else, however it is given", () => {
  const marked = (text: string) => numbersLeftOut([{ subject: "Mark", statement: "Mark is Nadia's husband.", lineIdx: [0] }], [{ speaker: "Harold Quist", text }], [], "Harold Quist").size;
  for (const text of ["Tell Mark my number is now 206-555-0100.", "Tell Mark my number is still 206-555-0100.", "Give Mark my contact number, 206-555-0100.", "Mark has my old number, the new one is 206-555-0100.", "Mark, my cell changed, it is 206-555-0100.", "Have Mark send it to me at 206-555-0100.", "Mark can call me any time, day or night, at 206-555-0100.", "Mark, this is my WhatsApp number 206-555-0100.", "My cell, for Mark, is 206-555-0100.", "Mark saw listing 2212345678, escrow number 2212345679, Parcel No. 2212345670, https://www.zillow.com/homedetails/14-Maple/2212345678_zpid/"]) assert.equal(marked(text), 0, text);
  for (const text of ["My lender is Mark, 206-555-0133.", "Mark is my lender, 206-555-0133.", "Mark is my favorite, 206-555-0133.", "Text me when you reach Mark at 206-555-0133.", "Reach me through my office at 206-555-0133, ask for Mark.", "Call me or his sister at 206-555-0133.", "My lender's number is 206-555-0133, Mark.", "Mark is at 2065550133."]) assert.equal(marked(text), 1, text);
});

test("rd-1: only the User's own number is passed over, and one without separators is one", async () => {
  const left = (text: string, speaker: string) => [...numbersLeftOut([{ subject: "Paul Reyes", statement: "Paul Reyes is the inspector.", lineIdx: [0] }], [{ speaker, text }], ["Paul Reyes is the inspector."], "Joan Hart")].map((x) => x[1]);
  for (const text of ["My inspector is Paul Reyes, 206-555-0190.", "Paul Reyes is my inspector, 206-555-0190.", "My inspector's number is 206-555-0190.", "Text me when you reach Paul Reyes at 206-555-0190.", "Call me after you talk to Paul Reyes, 206-555-0190"]) for (const speaker of ["Joan Hart", "Me", "Dana"]) assert.deepEqual(left(text, speaker), [null], `${speaker}: ${text}`);
  for (const text of ["My cell is 206-555-0100, and Paul Reyes will call.", "My new cell number is (206) 555-0100", "You can reach me at 206-555-0100 after Paul Reyes calls.", "Call Paul Reyes or call my cell 206-555-0100.", "Call me anytime at 2065550100 about Paul Reyes.", "Text me on my cell: 206-555-0100", "Paul Reyes is booked. Joan Hart, 206-555-0100"]) assert.deepEqual(left(text, "Joan Hart"), [], text);
  assert.deepEqual(left("Call Paul Reyes 2065550190, he is the inspector.", "Dana"), ["Phone 2065550190."]);
  assert.deepEqual(left("The inspector picks up at +12065550190.", "Dana"), [null]);
  assert.deepEqual(phonesIn("MLS 2065550190, order number 2065550190, 1798108977639, 1234567890, $2065550190, loan 2065550190"), []);
  assert.equal(phonesIn("My loan officer Al Vance, 206-555-0190").length, 1);

  // It stands in a question only: the note about her still lacks it.
  const read = async (section: string) => {
    reply = { facts: [{ section: "people", subject: "Carol", statement: "Carol, Leonard's wife, is on the title.", lines: [1], confidence: 0.9 }, { section, statement: "Can Raymond reach Carol at 206-555-0152?", lines: [1], confidence: 0.9 }] };
    return (await extractFacts({ lines: [{ start_ms: null, speaker: "Leonard", text: "Yes, my wife is on the title. If you need her to sign, call her at 206-555-0152." }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-08T10:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Leonard Voss", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Raymond", agentFullName: "Raymond Cole" })).facts.map((f) => f.confidence);
  };
  assert.deepEqual([await read("questions"), await read("next_steps")], [[0.5, 0.9], [0.9, 0.9]]);
});

test("va22j-1: who sets a condition is not certain where the talk only says they", async () => {
  const BANK = "Valley Crest Credit Union, up to $640,000. We're putting 20 percent down from savings.";
  const THEY = "Then we stay at $600,000. They said they'll take it if we get the inspection done this week.";
  const doubt = onlyThey([BANK, THEY], "Diane Webb Tom Hadley");
  for (const text of ["Valley Crest Credit Union will take the loan only if the inspection is done this week.", "Valley Crest Credit Union: Tom's lender, which will proceed if the inspection is done this week.", "Tom's lender needs the inspection done this week.", "If the inspection is done this week, the sellers will take $600,000.", "Diane said that the lender will go on if the inspection is done this week."]) assert.ok(doubt(text), text);
  for (const text of ["Valley Crest Credit Union approved Tom for up to $640,000.", "Tom will stay at $600,000 if the inspection is done this week.", "The offer stands if the inspection is done this week.", "The lender needs two pay stubs.", "The inspection is done this week.", "The sellers will fix the roof if the buyers pay half."]) assert.equal(doubt(text), false, text);
  // The line itself says who they are, or nobody says "they".
  for (const line of ["The sellers called. They'll take it if we get the inspection done this week.", "The sellers will take it if we get the inspection done this week."]) assert.equal(onlyThey([BANK, line], "")("The sellers will take $600,000 if the inspection is done this week."), false, line);
  assert.equal(onlyThey(["They talked to her dad and can go to $480,000 now if the garage is permitted."], "Ruth Dent Denise and Tom Marsh")("Denise and Tom can go up to $480,000 for the Wolcott bungalow if the garage is permitted."), false);

  const SUMMARY = "Tom and Karen want the Larkmere house. The sellers countered at $612,000, but Tom's limit is $600,000, and the lender needs the inspection done this week.";
  assert.equal(withoutClause(SUMMARY, doubt), "Tom and Karen want the Larkmere house. The sellers countered at $612,000, but Tom's limit is $600,000.");
  assert.equal(withoutClause("The lender needs the inspection done this week. Tom's limit is $600,000.", doubt), "Tom's limit is $600,000.");
  // Not certain where it ends, or nothing would be left.
  for (const same of ["The lender needs the inspection done this week, and Tom agreed.", "The lender needs the inspection done this week.", "Tom's limit is $600,000, and Diane will email the details."]) assert.equal(withoutClause(same, doubt), same);

  const note = (section: string, statement: string, lines: number[]) => ({ section, statement, lines, confidence: 0.9 });
  reply = { summary: SUMMARY, facts: [note("risks", "Valley Crest Credit Union will take the loan only if the inspection is done this week.", [2]), { ...note("people", "Valley Crest Credit Union: Tom's lender, which will proceed if the inspection is done this week.", [1, 2]), subject: "Valley Crest Credit Union" }, note("budget", "Valley Crest Credit Union approved Tom for up to $640,000.", [1])] };
  const out = await extractFacts({ lines: [{ start_ms: null, speaker: "Tom", text: BANK }, { start_ms: null, speaker: "Diane", text: THEY }], eventTitle: "Call", eventType: "call", occurredAt: "2026-12-26T10:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Tom Hadley", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Diane", agentFullName: "Diane Webb" });
  assert.deepEqual(out.facts.map((f) => f.confidence), [0.7, 0.7, 0.9]);
  assert.ok(!/lender/.test(out.summary));
});

test("va22j-1: a true note and a true sentence about another condition, or of a party that spoke, are left alone", () => {
  const same = (lines: string[], summary: string, note = summary) => {
    const doubt = onlyThey(lines, "Harold Quist Nadia Farrow");
    assert.equal(doubt(note), false, note);
    assert.equal(withoutClause(`Nadia wants 14 Maple. ${summary}`, doubt), `Nadia wants 14 Maple. ${summary}`);
  };
  same(["Try the roofers, they stay open late if you call.", "Teri Vance needs a call before Friday, January 1."], "Teri Vance needs a call before Friday, January 1.");
  same(["Puget Credit Union wants two pay stubs before closing.", "And the sellers?", "They said they'd pay the fees if we close."], "Puget Credit Union wants two pay stubs before closing.");
  same(["The roof inspection is Monday. They will take it if we get the inspection done this week.", "Ken Osei, the inspector, needs the inspection fee this week."], "Ken Osei needs the inspection fee this week.");
  same(["They will take it if we get the inspection done this week.", "The lender needs the inspection done by Friday too."], "The lender needs the inspection done this week.");
  const THEY = "They said they'll take $600,000 if we get the inspection done this week.";
  for (const before of [["The sellers called me back."], ["The sellers called me back.", "And?"], ["The sellers came back at $612,000.", "No.", "Fine.", "Who is the loan with?"], ["Did you hear from the sellers?", "Yes.", "And?"], ["And the sellers?"], ["I have news about the sellers."]]) same([...before, THEY], "The sellers will take it if the inspection is done this week.");
  // The sentence behind it would lose who it speaks of.
  const doubt = onlyThey([THEY], "");
  const text = "Nadia wants 14 Maple. The lender needs the inspection done this week. They also want two pay stubs.";
  assert.ok(doubt("The lender needs the inspection done this week."));
  assert.equal(withoutClause(text, doubt), text);
  const two = "Nadia wants 14 Maple. The lender needs the inspection done this week; Nadia will wait.";
  assert.equal(withoutClause(two, doubt), two);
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
  assert.equal(onlyMissing("Confirm the showing on Saturday, December 19 at 11 AM with Simone Achterberg (not yet verified).", "Marian", people), "The showing on Saturday, December 19 at 11 AM is not confirmed.");
  assert.equal(onlyMissing("Confirm the rate lock expiration date of January 22 with Yolanda, and whether a longer lock is being priced", "Marian", people), "Confirm the rate lock expiration date of January 22, and whether a longer lock is being priced");
  for (const gap of ["Confirm the home is listed with Doug Renfro.", "Confirm the offer price with Marian.", "Confirm the price with Zillow.", "Confirm the limit with Yolanda's letter."]) assert.equal(onlyMissing(gap, "Marian", people), gap);
  assert.equal(onlyMissing("Doug Renfro's email address for sending this message: [ADD: Doug Renfro's email address]", "Marian"), "Doug Renfro's email address for sending this message");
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
  assert.equal(withoutPassing("Marian will send Harlan the recent sales on his street by Monday, Monday, December 21."), "Marian will send Harlan the recent sales on his street by Monday, December 21.");
  assert.equal(withoutPassing("Open Saturday, Sunday, December 20 is off."), "Open Saturday, Sunday, December 20 is off.");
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

test("a price is not called on file beside itself", () => {
  assert.equal(withoutOnFile("One net sheet at $529,000 with no closing costs paid by the seller, and one at Renata's lowest acceptable price, the floor price on file, so she can compare the two."), "One net sheet at $529,000 with no closing costs paid by the seller, and one at Renata's lowest acceptable price, so she can compare the two.");
  assert.equal(withoutOnFile("Estimate it at the lowest price, the floor price on file."), "Estimate it at the lowest price.");
  for (const same of ["Use the cost quotes already on file and the property details.", "If no copy is on file, say so.", "Use the condo address on file for Olive.", "Show the photos, the property details on file, and a map.", "Compare the list price, the floor price on file, and the last sale."]) assert.equal(withoutOnFile(same), same);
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
  const booking = await read("Thursday at 10 AM works for the photos", { section: "next_steps", tag: "User", subject: "Marian", statement: "Marian will book the photographer for Thursday, December 17 at 10 AM.", follow_up_date: "2026-12-17", suggested_task: { title: "Draft the photographer booking request for 1260 Sandpiper Way", description: "Book the photographer for tomorrow, Thursday, December 17 at 10 AM at 1260 Sandpiper Way." } });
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
  says("Ask for a staging price for 27 Quarry Ln, a single-family house, with the address.", "Ask for a staging price for 27 Quarry Ln, a house, with the address.");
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
  assert.deepEqual(stillUnsaid("Find homes with three bedrooms.", "Dana: something small"), ["three bedrooms"]);
  assert.deepEqual(stillUnsaid("Find homes with three bedrooms.", "Dana: 3 bedrooms please"), []);
});

// What a checker saw on December 25: the nets took out figures that were said, in other words.
const net = (text: string, given: string) => roomsToFill(onlySaid(text, given, 2026), given);
const stays = (text: string, given: string) => { assert.equal(net(text, given), text, given); assert.deepEqual(stillUnsaid(text, given, 2026), [], given); };

test("a figure is said in any of the ways people say it", () => {
  for (const given of ["Dana: it has 3 bedrooms and 2.5 baths", "Dana: three bedrooms, two and a half baths", "It's a 3/2.5", "It's a 3 / 2.5 on Oak", "3 bed 2.5 bath", "3BR, two-and-a-half bath", "3 bd, 2 1/2 ba", "3 bed, 2½ bath", "3 br with two full baths and a half bath"])
    for (const text of ["a 3-bedroom, 2.5-bath house on Oak", "The house has 3 bedrooms and 2.5 baths.", "a 2.5-bath house", "Bedrooms: 3\nBathrooms: 2.5"]) stays(text, given);
  stays("Condos with a ground-floor bedroom, 2.5 baths\nBathrooms: two and a half", "Abel: at least a bedroom downstairs for my mother, and two and a half baths");
  stays("a 3-bedroom, 2-bath house", "3 bed 2 bath");
  stays("a 1.5-bath condo", "one and a half baths");
  stays("A home with four bedrooms.", "Rosa: we need three bedrooms plus one for my mom");
  stays("She wants two bedrooms downstairs", "Rosa: a bedroom for mom and one for us downstairs");
  stays("Homes with 3 to 4 bedrooms.", "Rosa: 3 to 4 bedrooms");
  stays("Homes with 3+ bedrooms and 2+ baths.", "Rosa: 3 bedrooms or more, 2 baths or more");
  stays("two bathrooms", "Rosa: we need a second bathroom");
  stays("a two-car garage", "Rosa: garage for both cars");
  stays("Two baths.", "Marian: How many baths? Rosa: 2.");
});

test("one is no figure, whoever said it how", () => {
  for (const text of ["Homes with at least one bathroom on the main floor.", "We need at least one bedroom downstairs.", "Bedroom: at least one on the ground floor", "Bedrooms: 1", "a one-story home", "The master has one bath and a bedroom"]) stays(text, "Rosa: I need a bathroom on the main floor");
});

test("a figure nobody said still goes, and a sentence stays whole", () => {
  const given = "Dana: something small, 3 bed";
  assert.equal(net("a 3-bedroom, 2.5-bath house on Oak", given), "a 3-bedroom house on Oak");
  assert.equal(net("a two-bath, 3-bedroom house", given), "a 3-bedroom house");
  assert.equal(net("an eight-bedroom, one-story rambler", given), "a one-story rambler");
  assert.equal(net("Five-bedroom, two-bath homes near Oak", given), "Homes near Oak");
  assert.equal(net("The house has 3 bedrooms and 2.5 baths.", given), "The house has 3 bedrooms and [ADD: number of bathrooms] baths.");
  // Nothing whole would be left, so the words stay and the VA is told.
  for (const [text, left] of [["at least four-bedroom homes", "four-bedroom"], ["a four-bedroom in Reno", "four-bedroom"], ["5-6 bedroom homes", "6 bedroom"], ["Homes with five or six bedrooms.", "six bedrooms"], ["Do not include four-bedroom homes.", "four-bedroom"], ["The data is from the last six months.", "from the last six months"]]) {
    assert.equal(net(text, given), text);
    assert.deepEqual(stillUnsaid(text, given), [left]);
  }
});

test("a title gets no gap", () => {
  const given = "Abel: a bedroom downstairs";
  assert.equal(net("Condos with a ground-floor bedroom, 2.5 baths\n\nBathrooms: 2.5", given), "Condos with a ground-floor bedroom\n\nBathrooms: [ADD: number of bathrooms]");
  assert.equal(net("Condos with three bedrooms and two baths\n\nNone yet.", given), "Condos\n\nNone yet.");
  assert.equal(net("Subject: Homes with 3 bedrooms\n\nHi Abel,\n\nHere they are.", given), "Subject: Homes\n\nHi Abel,\n\nHere they are.");
  const whole = "The 3 bedrooms on Oak and their windows\n\nNone yet.";
  assert.equal(net(whole, given), whole);
  assert.deepEqual(stillUnsaid(whole, given), ["3 bedrooms"]);
});

test("a limit somebody set in other words stays", () => {
  for (const [text, given] of [
    ["three sales from the last 12 months", "Rosa: comps from the past year"],
    ["Pull the utility bills for the last 12 months.", "Rosa: the buyers want a year of utility bills"],
    ["Find sales in the past 30 days", "Rosa: from the last month only"],
    ["Three sales from the last six months", "Dana: nothing older than half a year"],
    ["Compare sales over the past year.", "Dana: the last 12 months"],
    ["Pull sales in the last 90 days.", "Dana: the last three months"],
    ["List the repairs made in the last ten years.", "Rosa: the repairs we did since 2016"],
    ["List homes within the last month of the lease.", "x"],
  ]) stays(text, given);
  // Another length, or a price by the month, is no such limit.
  assert.equal(net("Three sales from the last six months.", "Dana: comps from the past year"), "Three sales.");
  assert.equal(net("Three sales from the last month.", "Dana: dues are $400 a month"), "Three sales.");
});

test("a kind of home that a sentence leaves out, asks or compares stays", () => {
  for (const text of ["Do not include single-family homes.", "Whether it is a single-family home.", "Ask whether it is a single-family home or a condo.", "Find a detached house or a condo.", "Condos instead of single-family homes.", "Homes with a one-car garage or a two-car garage", "Homes with a three-car garage or a two-car garage"]) assert.equal(net(text, "Rosa: no houses, only condos"), text);
  assert.equal(net("a single-family home", "Dana: we want a house, SFH only"), "a single-family home");
  assert.equal(net("Find a single-family home in Reno.", "Rosa: a home"), "Find a home in Reno.");
});

test("what is only promised and stands there as done is a point to check", () => {
  const notes = ["next_steps: Nell will book the photographer for Thursday, January 14 at 1 PM. (unverified)", "next_steps: Nell will ask a stager to come by and give a quote before the photos, using stagers she already likes.", "next_steps: Nell will send Beth the letter by Friday, January 8."];
  const says = (body: string, more: string[] = []) => onlyPromised(body, [...notes, ...more], "Nell Hart");
  assert.deepEqual(says("Hi Marge,\n\nThe photographer is booked for Thursday, January 14 at 1 PM."), ["Is the photographer booked? Ask Nell."]);
  assert.deepEqual(says("The photos are booked for Tuesday, January 19 at 10 AM, so the staging needs to be done before then."), ["Are the photos booked? Ask Nell."]);
  assert.deepEqual(says("Professional photos are booked. I've booked the photographer."), ["Are the photos booked? Ask Nell.", "Is the photographer booked? Ask Nell."]);
  assert.deepEqual(says("The letter has been sent."), ["Has the letter been sent? Ask Nell."]);
  for (const fine of ["I will book the photographer for Thursday.", "I will send the arrival time once the photographer is booked.", "Is the photographer booked?", "The photographer is not booked yet.", "[ADD: whether the photographer is booked]", "Closing is scheduled for Friday, January 22.", "Exterior paint is scheduled for 2028 and is funded.", "Let me know when each item is done."]) assert.deepEqual(says(fine), [], fine);
  // Somebody said that it happened, or when it is.
  for (const said of ["User: I booked the photographer today", "decisions: The photographer is confirmed.", "timeline: The photographer comes on Thursday, January 14."]) assert.deepEqual(says("The photographer is booked.", [said]), [], said);
  assert.equal(says("The photographer is booked.", ["questions: Has the photographer been booked?"]).length, 1);
});

test("she is called by her name, and somebody else's agent is not her", () => {
  assert.equal(herName("a short list the agent can send to Carl and Joan Petersen", "Barbara"), "a short list Barbara can send to Carl and Joan Petersen");
  assert.equal(herName("for the agent to send to the photographer", "Barbara"), "for Barbara to send to the photographer");
  assert.equal(herName("Confirm the $340,000 price ceiling and the one-level requirement with the agent.", "Marian"), "Confirm the $340,000 price ceiling and the one-level requirement with Marian.");
  assert.equal(herName("Area for the comparable search is not known; confirm the neighborhood or radius with the agent before searching.", "Marian"), "Area for the comparable search is not known; confirm the neighborhood or radius with Marian before searching.");
  assert.equal(herName("Check with the agent first, then review the list with the agent so she can pick three.", "Marian"), "Check with Marian first, then review the list with Marian so she can pick three.");
  assert.equal(herName("Confirm the budget with the agent by Friday.", "Marian"), "Confirm the budget with Marian by Friday.");
  assert.equal(herName("The search area is not known yet. The agent needs to supply it before listings are searched.", "Marian"), "The search area is not known yet. Marian needs to supply it before listings are searched.");
  assert.equal(herName("Confirm with the agent the spring listing month Harlan wants before the bracketed timing is filled in (the spring timeline is unverified).", "Marian"), "Confirm with Marian the spring listing month Harlan wants before the bracketed timing is filled in (the spring timeline is unverified).");
  assert.equal(herName("If no document mentions the washer, write that in each of the three rows so the agent knows the answer is not in the paperwork.", "Marian"), "If no document mentions the washer, write that in each of the three rows so Marian knows the answer is not in the paperwork.");
  assert.equal(herName("so the checklist can note expected ranges if the agent wants them.", "Joyce"), "so the checklist can note expected ranges if Joyce wants them.");
  assert.equal(herName("Confirm the inspector's name, if the agent wants it in the message to Nell.", "Joyce"), "Confirm the inspector's name, if Joyce wants it in the message to Nell.");
  assert.equal(herName("The time of the visit, from the agent's calendar.", "Ruth"), "The time of the visit, from Ruth's calendar.");
  assert.equal(herName("The commission rate, from the agent's own records.", "Ruth"), "The commission rate, from Ruth's own records.");
  assert.equal(herName("Confirm the 2022 kitchen date with the agent or the seller's records.", "Diane"), "Confirm the 2022 kitchen date with Diane or the seller's records.");
  for (const same of [
    "Confirm with the agent whether the showing is still on.",
    "Confirm the kitchen date with the agent or the listing office.",
    "The time of the visit, from the listing agent's calendar.",
    "Ask the lender if the agent wants the letter.",
    "Ask Carla Dunn if the agent wants to see it first.",
    "Confirm the dues of 12 Elm St with the agent or the county records.",
    "The insurance agent quoted $1,900, see the agent's file.",
    "Ask whether the agent will share the comps.",
    "Write to the agent for 12 Elm St.",
    "The listing agent can send it.",
    "Carla Dunn lists 4417 Linden Ave N. The agent wants to review offers on Monday.",
    "Call the listing office for 12 Elm St. The agent will send the disclosures by Friday.",
    "Ask Carla Dunn for the seller's disclosure, which the agent will share after the offer.",
    "Ask Carla Dunn for a time so the agent can show it.",
    "Carla Dunn has the keys. The agent will call back.",
    "The listing is held by Compass and the agent needs to show the home by appointment only.",
    "Find the listing agent's phone number so the agent can answer about parking.",
    "The buyer's side has its own agent. The agent will give an answer tomorrow.",
    "Draft an email that asks the seller side when the agent can meet.",
    "The insurance agent quoted $1,900. The agent will call back.",
    "Hi Carla, please let me know when the agent can show the unit.",
    "Confirm the showing time with the agent.",
    "Confirm the home is listed with the agent.",
    // Plain words behind "the agent", and it may still be somebody else.
    "Confirm with the agent that sold 12 Elm St what it closed for.",
    "Confirm that 12 Elm St is still available with the agent before the list goes out.",
    "Confirm the area with the agent before the showing.",
    "Confirm the lockbox code with the agent before Saturday.",
    "Confirm the closing date with the lender or the agent before Friday.",
    "Call Pine Street Realty about the condo, and confirm the dues with the agent before Friday.",
    "Check with the agent for 12 Elm St, then confirm the price with the agent.",
    "Write down the name of the agent to call about 12 Elm St.",
  ]) assert.equal(herName(same, "Barbara"), same);
  // The title names the other one, the text does not.
  assert.equal(herName("So the agent can send it.", "Barbara", "Draft the email to the lender. So the agent can send it."), "So the agent can send it.");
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
  says("Confirm the target date. It came from unverified notes.", "Confirm the target date. It is unverified.");
  says("Confirm the rate lock with the letter. This came from unchecked AI notes.", "Confirm the rate lock with the letter. This is unverified.");
  says("Confirm the $460,000 floor. It appears in the request but not in the verified facts.", "Confirm the $460,000 floor. It appears in the request but not in the notes.");
  says("Confirm the search area, since the request and facts do not name one.", "Confirm the search area, since the request and the notes do not name one.");
  says("The client profile lists no area.", "The client's notes list no area.");
  says("The bank's address, which is not in the facts provided.", "The bank's address, which is not known yet.");
  says("Confirm that Theo wants three choices sent to him, since this comes from AI notes not yet checked", "Confirm that Theo wants three choices sent to him");
  says("These came from AI notes.", "These are unverified.");
  says("The verified facts say the buyers offered $472,000, but the request says to counter at $482,000.", "The notes say the buyers offered $472,000, but the request says to counter at $482,000.");
  says("Work for rooms other than the kitchen. None is in the facts, so the placeholder stays.", "Work for rooms other than the kitchen. None is in the notes, so the placeholder stays.");
  says("Confirm the year 1990 (from the unverified facts).", "Confirm the year 1990 (unverified).");
  says("The facts about the leak come from Owen.", "The facts about the leak come from Owen.");
});

test("what the message asks, and what only somebody outside can answer, is nothing to check", () => {
  const body = "Hi Carla,\n\nWould the sellers be able to close on February 19?\n\nIf February 19 doesn't work for the sellers, could you share the earliest closing date they would consider?\n\nJoyce";
  const left = (gap: string) => toCheck([gap], body, "Joyce").length === 1;
  for (const gone of [
    "Whether the sellers of 4417 Linden Ave N can close on February 19, and if not, their earliest closing date. Carla Dunn must answer this.",
    "Whether the sellers of 4417 Linden Ave N can close on February 19, and if not, their earliest closing date.",
    "Which papers Beth Foss has for 412 Larch St (Beth to answer).",
    "Whether Nell wants any parking requirement beyond having parking. Only Nell can answer this.",
    "The buyers need to confirm their budget.",
    "The listing agent must confirm the date.",
    "Insurance status. Public sources may not show this, so the painter must confirm it.",
  ]) assert.equal(left(gone), false, gone);
  for (const stays of [
    "Confirm that Carla Dunn is the listing agent for 4417 Linden Ave N, and get her email address for sending.",
    "Confirm the February 28 rental move-out deadline before it is shared with Carla Dunn.",
    "Whether 4417 Linden Ave N is still for sale.",
    "Which day Joyce prefers. Only Joyce can answer this.",
    "The assistant has to confirm the MLS number.",
    "Permit status for the finished basement: check the city or county permit records. Only the permit office can confirm this.",
    "The listing must say 1,840 square feet.",
    "The square footage to confirm on the county site",
    "Square footage to confirm.",
    "The disclosure must say when the roof was done.",
    "The agent needs to confirm the search area.",
  ]) assert.ok(left(stays), stays);
});

test("an answer of the model that holds no notes to read is no finished read (hm-1)", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  const read = async (...answers: unknown[]) => {
    calls = 0;
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(answers[Math.min(calls++, answers.length - 1)]) } }] });
    return (await extractFacts({ lines: [{ start_ms: null, speaker: "Peggy", text: "I will send you prices." }], eventTitle: "Visit", eventType: "meeting", occurredAt: "2026-12-23T11:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Marian Holt", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Peggy", agentFullName: "Peggy Sutter" })).facts.length;
  };
  const note = (lines: unknown) => ({ section: "next_steps", tag: "User", subject: "Peggy", statement: "Peggy will send prices.", lines, confidence: 0.9 });
  const good = { summary: "Marian sells.", facts: [note([1])] };
  const FAILED = { message: "We could not read this conversation." };
  try {
    for (const bad of [{}, { summary: "I cannot process this conversation." }, { data: good }, [note([1])]]) {
      await assert.rejects(read(bad), FAILED);
      assert.equal(calls, 2);
      // The second try that was there already is enough.
      assert.equal(await read(bad, good), 1);
    }
    await assert.rejects(read({ facts: [note(["L1"])] }), FAILED);
    assert.equal(await read({ facts: [note(["1"])] }), 1);
    // A list that is really empty is a finished read.
    assert.deepEqual([await read({ summary: "The same texts again.", facts: [] }), calls], [0, 1]);
  } finally {
    globalThis.fetch = real;
  }
});

test("hm2-5: an answer for screenshots without a list of messages gets the second try, and an empty list is no text", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  const read = (...answers: unknown[]) => {
    calls = 0;
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(answers[Math.min(calls++, answers.length - 1)]) } }] });
    return transcribeScreenshots(["https://example.com/a.png"]);
  };
  const good = { messages: [{ sender: "Dana", text: "Can we see it on Friday?" }] };
  try {
    for (const bad of [{}, { data: good }]) {
      await assert.rejects(read(bad), { message: "We could not read this conversation." });
      assert.equal(calls, 2);
      assert.equal(await read(bad, good), "Dana: Can we see it on Friday?");
    }
    assert.deepEqual([await read({ messages: [] }), calls], ["", 1]);
  } finally {
    globalThis.fetch = real;
  }
});

test("a request and a draft go through these too, and an appointment gets no work of its own", async () => {
  reply = { summary: "Marian Holt sells. The agent will call her.", facts: [{ section: "next_steps", tag: "User", subject: "Peggy", statement: "Peggy will get prices from two stagers.", lines: [1], confidence: 0.9, suggested_task: { title: "Draft the email to two stagers", description: "Ask for a quote for a three-bedroom house, so the agent can send it.", category: "Follow-up draft" } }, { section: "next_steps", tag: "Other", subject: "Peggy", statement: "Peggy will meet Marian at the house.", lines: [1], confidence: 0.9 }] };
  const out = await extractFacts({ lines: [{ start_ms: null, speaker: "Peggy", text: "I will get you prices from two stagers. I'll meet you at the house." }], eventTitle: "Visit", eventType: "meeting", occurredAt: "2026-12-23T11:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Marian Holt", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Peggy", agentFullName: "Peggy Sutter" });
  // Read from a conversation: who "the agent" is there is not certain.
  assert.equal(out.summary, "Marian Holt sells. The agent will call her.");
  assert.equal(out.facts[0].suggested_task?.description, "Ask for a quote for a house, so Peggy can send it.");
  // The figure nobody said is gone from the work, so the VA looks at the note by itself and can approve it. The note beside it is as sure as before.
  assert.deepEqual(out.facts.map((f) => f.confidence), [0.7, 0.9]);
  // Where no whole sentence would be left the figure stays, and with it the doubt.
  const facts = (reply as { facts: { suggested_task?: { description: string } }[] }).facts;
  facts[0].suggested_task!.description = "Do not quote for at least three-bedroom homes.";
  const stays = await extractFacts({ lines: [{ start_ms: null, speaker: "Peggy", text: "I will get you prices from two stagers." }], eventTitle: "Visit", eventType: "meeting", occurredAt: "2026-12-23T11:00:00-08:00", timezone: "America/Los_Angeles", project: { client_name: "Marian Holt", deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName: "Peggy", agentFullName: "Peggy Sutter" });
  assert.deepEqual([stays.facts[0].confidence, stays.facts[0].suggested_task?.description], [0.5, "Do not quote for at least three-bedroom homes."]);
  assert.deepEqual([out.facts[1].tag, out.facts[1].suggested_task], ["User", null]);

  let sent = "";
  const answer = globalThis.fetch;
  globalThis.fetch = async (_, init) => { sent = String(init?.body); return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] }); };
  reply = { draft: "Hello,\n\nCould you quote a price for staging a three-bedroom house?\n\nPeggy", gaps: ["What the stager would charge to quote a price for staging. Only the stager can answer this.", "The stager's email address: not in the facts."] };
  const draft = await draftDeliverable({ title: "Draft the email to two stagers", description: "Ask for a quote.", category: "Follow-up draft", clientName: "Marian Holt", dealType: "seller", area: null, budget: null, facts: [], thread: [], agentName: "Peggy", company: "Sutter Homes", today: "Friday, December 25" });
  globalThis.fetch = answer;
  assert.equal(draft.body, "Hello,\n\nCould you quote a price for staging a house?\n\nPeggy");
  assert.deepEqual(draft.gaps, ["No note says “three-bedroom”. Check it.", "The stager's email address: not known yet."]);
  assert.match(sent, /Sutter Homes/);
  assert.match(sent, /Friday, December 25/);
});

test("a first draft keeps what was said, never renames an agent in a letter, and tells the VA what is in doubt", async () => {
  const base = { category: "Follow-up draft", clientName: "Dale Hart", dealType: "buyer", area: null, budget: null, thread: [], agentName: "Barbara", company: "Sutter Homes" };
  const letter = "Hi Carla,\n\nDale would like to see 4417 Linden Ave N. Could you tell me when the agent can meet us there?\n\nThe house he sold was a 3-bedroom, 2.5-bath house. The photographer is booked for Friday.\n\nBarbara";
  reply = { draft: letter, gaps: ["The verified facts give no phone number for Carla."] };
  const mail = await draftDeliverable({ ...base, title: "Draft an email to Carla", description: "Ask Carla Dunn for a showing time.", facts: ["properties: His old house had three bedrooms and two and a half baths.", "next_steps: Barbara will book the photographer for Friday."] });
  assert.deepEqual([mail.body, mail.gaps], [letter, ["Is the photographer booked? Ask Barbara.", "The notes give no phone number for Carla."]]);
  // Its last line keeps its gap.
  reply = { draft: "Three sales near 9 Oak Ct\n\nPrice: [ADD: sale price]\nSource: [ADD: county record]", gaps: [] };
  assert.equal((await draftDeliverable({ ...base, category: "Research", title: "Pull three sales", description: "", facts: [] })).body, "Three sales near 9 Oak Ct\n\nPrice: [ADD: sale price]\nSource: [ADD: county record]");
  const list = "Condos with at least one bedroom on the main floor\n\n1. [ADD: address]\nDo not include single-family homes or at least four-bedroom homes.";
  reply = { draft: list, gaps: [] };
  const short = await draftDeliverable({ ...base, category: "Research", title: "Find condos", description: "No houses.", facts: ["needs: Dale needs a bedroom on the main floor for his mother."] });
  assert.deepEqual([short.body, short.gaps], [list, ["No note says “four-bedroom”. Check it."]]);
});

// Round twenty-five: sentences of our own that the nets took apart, each beside one they must still catch.
test("days that are no single day are not in doubt, and one day still is", () => {
  for (const fine of ["The painters work Monday-Friday.", "She prefers a Friday closing.", "Monday, Wednesday and Friday mornings work for Rosa."]) assert.equal(daysInDoubt(fine, "2026-12-16", null), false, fine);
  for (const open of ["Rosa will call on Friday.", "Monday, Wednesday and Friday work for the photos."]) assert.ok(daysInDoubt(open, "2026-12-16", null), open);
});

test("a last name said for two people is hers too", () => {
  for (const said of ["Leah and Owen Pratt want to sell.", "Leah & Owen Pratt want to sell."]) assert.equal(withoutGuessedNames(["Leah Pratt"], "Owen Pratt", said)("Leah Pratt will sign."), "Leah Pratt will sign.");
  assert.equal(withoutGuessedNames(["Leah Pratt"], "Owen Pratt", "Owen Pratt: my wife Leah will sign")("Leah Pratt will sign."), "Leah will sign.");
});

test("a title stays a sentence without its weekday or its amount", () => {
  assert.equal(withoutWeekday("Prepare a call sheet for this Friday's call with Gwen"), "Prepare a call sheet for the call with Gwen");
  assert.equal(withoutWeekday("Draft a recap of last Sunday's open house"), "Draft a recap of the open house");
  for (const same of ["Prepare the sheet for the Friday and Saturday showings", "Plan the Monday after Christmas", "Confirm Friday's and Saturday's tours", "Plan for the Tuesday at 2 PM tour", "Find the Sunday hours of the county office"]) assert.equal(withoutWeekday(same), same);
  const text = "$300,000 $340,000 $15,000";
  assert.equal(withoutAmount("Find homes priced at around $340,000", text), "Find homes");
  assert.equal(withoutAmount("Draft the offer at $340,000 for Theo", text), "Draft the offer for Theo");
  for (const same of ["Find homes over $300,000 and under $340,000 near Reno", "Find homes from $300,000 up to $340,000 in Reno", "Tell Rosa the home is under $340,000", "Draft a reply that Theo will not go over $340,000", "Draft a letter asking for a credit of around $15,000 for the roof"]) assert.equal(withoutAmount(same, text), same);
});

test("another unit on the same street is another place", () => {
  for (const same of ["12 Elm Street sold for less than the home at 12 Elm Street, Unit 4.", "The offer for 12 Elm Street is higher than the one at 12 Elm Street North."]) assert.equal(onePlace(same), same);
  assert.equal(onePlace("Photos of 12 Elm Street on Tuesday at 12 Elm Street."), "Photos of 12 Elm Street on Tuesday.");
});

test("an answer under its label and an hour in brackets stay in a draft", () => {
  const plain = { title: "Pull the sales", description: "" };
  assert.equal(oneName("Sales\n\nSeller's side:\nMarian", "Marian", "Research", plain), "Sales\n\nSeller's side:\nMarian");
  assert.equal(oneName("Sales\n\nSource: county\nMarian", "Marian", "Research", plain), "Sales\n\nSource: county");
  // Written to somebody in its first line, so it is a message and is signed.
  const table = "Beacon and Ferry St condos side by side\n\nIngrid, here is the comparison for you and your brother.\n\nMarian";
  assert.equal(oneName(table, "Marian", "Comparison table", plain), table);
  assert.equal(oneName("Homes\n\nReno, near the river\n\nMarian", "Marian", "Research", plain), "Homes\n\nReno, near the river");
  assert.equal(asNotes("[Check-in at 3 PM] [Check the price]"), "[Check-in at 3 PM] [ADD: Check the price]");
});

test("a paper to look in and a public office stay in what is missing", () => {
  for (const same of ["Confirm with the preapproval letter that the limit is $420,000.", "Confirm with the HOA website that dogs are allowed.", "Check with the listing whether the washer stays.", "Confirm with the permit office that the deck permit was closed."]) assert.equal(onlyMissing(same, "Marian"), same);
  assert.equal(onlyMissing("Monday, December 21 is before today. Confirm the showing date and time with Camille Ferris before this email is sent.", "Marian", "Camille Ferris"), "Monday, December 21 is before today. Confirm the showing date and time before this email is sent.");
  assert.equal(onlyMissing("Confirm the price with Marian before this email is sent.", "Marian", "Camille Ferris"), "Confirm the price with Marian before this email is sent.");
  assert.equal(onlyMissing("Confirm with Beth that the letter is ready.", "Marian"), "Whether the letter is ready.");
  assert.equal(onlyMissing("Confirm with the listing agent that the washer stays.", "Marian"), "Whether the washer stays.");
  assert.equal(onlyMissing("Confirm with the building manager that dogs are allowed.", "Marian"), "Whether dogs are allowed.");
});

test("a kind of home asked for in other words stays", () => {
  stays("Find single-family homes in Reno.", "Rosa: a house, no condos and no townhomes");
  stays("Find a detached home in Reno.", "Rosa: no shared walls");
  stays("Find a waterfront home in Reno.", "Rosa: something on the water");
  stays("Find move-in ready homes in Reno.", "Rosa: no fixer uppers please");
  assert.equal(net("Find a detached, waterfront home in Reno.", "Rosa: a condo is fine"), "Find a home in Reno.");
});

test("a sentence means the same without its limit, or keeps it", () => {
  stays("List repairs from the last six months.", "Rosa: everything we fixed since June");
  assert.equal(net("Find three sales from the last six months or so near Oak.", "Rosa: what sold"), "Find three sales near Oak.");
  for (const [text, left] of [["Do not include sales from the last month.", "from the last month"], ["No home on Fir St sold in the last six months.", "in the last six months"], ["Pull sales from within the last six months.", "within the last six months"]]) {
    assert.equal(net(text, "Rosa: what sold"), text);
    assert.deepEqual(stillUnsaid(text, "Rosa: what sold"), [left]);
  }
});

test("what a point tells stays when the notes behind it go", () => {
  for (const [text, want] of [
    ["Beth's email (beth@foss.example, from unverified notes).", "Beth's email (beth@foss.example, unverified)."],
    ["Confirm the roof year (unverified notes say 2019).", "Confirm the roof year (2019, unverified)."],
    ["Confirm the photographer (the name is Lena Ortiz, from AI notes).", "Confirm the photographer (the name is Lena Ortiz, unverified)."],
    ["Confirm the date (this comes from unverified notes).", "Confirm the date (unverified)."],
    ["Confirm the earnest money, since the $9,500 is recorded only in unverified notes.", "Confirm the earnest money, since the $9,500 is unverified."],
    ["Confirm the address, which came from unverified notes.", "Confirm the address, which is unverified."],
    ["Confirm the showing day against the listing, since the facts are unverified.", "Confirm the showing day against the listing, since the notes are unverified."],
    ["Confirm the wording for the windows, so the description matches the facts before the draft goes out.", "Confirm the wording for the windows, so the description matches the notes before the draft goes out."],
    ["The survey is not in the notes from Tom.", "The survey is not in the notes from Tom."],
  ]) assert.equal(plainly(text, "Marian"), want);
  for (const letter of ["Those are the facts.", "Stick to the facts in the disclosure.", "I am writing because the fence is in the notes from the survey."]) assert.equal(plainly(letter, null), letter);
});

test("e63: only it, one or them is no thing to name, and a small letter stands behind a semicolon", () => {
  for (const [text, want] of [
    ["Confirm which property the pipe inspection is for; the notes do not state it.", "Confirm which property the pipe inspection is for."],
    ["Confirm the fee. The facts do not give one.", "Confirm the fee."],
    ["Confirm the fee; the notes do not list them; then call.", "Confirm the fee; then call."],
    ["Confirm the fee; the notes do not state it, so ask.", "Confirm the fee; not known yet, so ask."],
    ["The notes do not give one.", "Not known yet."],
    ["Email (the notes do not give one)", "Email (not known yet)"],
    ["Confirm the fee; the notes do not state the amount.", "Confirm the fee; not known yet: the amount."],
    ["The notes do not state the amount.", "Not known yet: the amount."],
  ]) assert.equal(plainly(text, "Marian"), want);
});

test("e68: the User's name where the agent makes the calls or confirms the figures", () => {
  assert.equal(herName("Do not contact them; the agent will make those calls.", "Barbara"), "Do not contact them; Barbara will make those calls.");
  assert.equal(herName("Record the source and date of every figure so the agent can confirm them before sending.", "Barbara"), "Record the source and date of every figure so Barbara can confirm them before sending.");
  for (const same of ["Email the listing agent so the agent can confirm it.", "Ask Carla Dunn for a time so the agent can confirm it.", "Find out whether the agent can confirm it.", "Ask when the agent will make those calls.", "Write to 12 Elm St so the agent can confirm it."]) assert.equal(herName(same, "Barbara"), same);
});

test("what a paper must say is for the assistant to check", () => {
  const body = "Hi Beth,\n\nCould you send the letter?\n\nMarian";
  for (const gap of ["Disclosures must say when the roof was done.", "Contract must say who pays the title fee."]) assert.deepEqual(toCheck([gap], body, "Marian"), [gap]);
  assert.deepEqual(toCheck(["Rosa must say which bank she uses."], body, "Marian"), []);
});

// Round twenty-six: what a checker ran through the nets on December 25, word for word, each beside what they must still catch.
test("bedrooms and baths count as said the way people text them", () => {
  for (const said of ["4 BRs", "4BRs please", "4BR", "4 bdrm", "4 bdrms", "4bdrms", "4-bdrm", "4 bdr", "4 bd", "4 bds", "4b/2b", "4b2b", "4 x 2", "4x2", "4/2", "4/2/2"]) stays("Find a four-bedroom home in Fairmont.", `Dale: ${said}`);
  for (const said of ["2 BAs", "2BAs", "2 bths", "2 bathrms", "2.0 bath", "4b/2b", "4 x 2", "4/2", "4 BRs, 2 BAs", "more than one bath"]) stays("Find a two-bath home in Fairmont.", `Dale: ${said}`);
  for (const said of ["a bath and a half", "one full bath and a powder room", "a powder room and a full bath", "a full bath and a half bath", "1 1/2 bths", "4b/1.5b"]) stays("The house has 1.5 baths.", `Dale: ${said}.`);
  stays("The house has 2.5 baths.", "Dale: two full baths upstairs and a half bath down.");
  stays("The house has 0.5 baths.", "Dale: a half bath");
  stays("The house has five bedrooms.", "Dale: They turned the den into a fifth bedroom.");
  // Another number, or a word that only begins like one of these.
  for (const said of ["3 BRs", "3b/2b", "4 brothers", "4 blocks from school", "4 basements", "a half bath"]) assert.equal(net("Find a four-bedroom home in Fairmont.", `Dale: ${said}`), "Find a home in Fairmont.", said);
  for (const said of ["one full bath", "3/1", "1 bath, a half acre", "a half hour away"]) assert.equal(net("The house has 1.5 baths.", `Dale: ${said}`), "The house has [ADD: number of bathrooms] baths.", said);
});

test("what is taken out is named", () => {
  assert.deepEqual(takenOut("Find a four-bedroom, two-bath home in Fairmont.", "Dale: 2 BAs"), ["four-bedroom"]);
  assert.deepEqual(takenOut("Find a two-story home with a two-car garage.", "Dale: a home"), ["two-story", "two-car"]);
  assert.deepEqual(takenOut("Pull three sales from the last six months.", "Dale: what sold?"), ["from the last six months"]);
  assert.deepEqual(takenOut("Condos with three bedrooms and two baths\n\nNone yet.", "Dale: a condo"), ["two baths", "three bedrooms"]);
  // What was said, what still stands there and what became a gap are not among it.
  for (const [text, said] of [["Find a four-bedroom home.", "Dale: 4 BRs"], ["Do not include four-bedroom homes.", "x"], ["Homes\n\nThe house has 3 bedrooms.", "x"]]) assert.deepEqual(takenOut(text, said), []);
});

test("a kind of home stays behind the words that leave it out", () => {
  for (const text of ["Skip single-family homes.", "Leave out single-family homes.", "Leave single-family homes out.", "Rule out detached homes.", "Drop detached homes from the list.", "Remove any single-family homes.", "Exclude detached homes.", "Find condos; single-family homes are out.", "Single-family homes are not wanted.", "Single-family homes won't work."]) assert.equal(net(text, "Dale: only condos please"), text);
  assert.equal(net("Find a detached home that is out of the flood zone.", "Dale: a home"), "Find a home that is out of the flood zone.");
  assert.equal(net("Find a detached home that is not on a busy road.", "Dale: a home"), "Find a home that is not on a busy road.");
});

test("this week, month, quarter and year, a named year and since a month are limits", () => {
  for (const [text, given] of [["Three sales from the last 7 days.", "what sold this week"], ["Three sales from the last 30 days.", "what sold this month"], ["Three sales from the last 90 days.", "only this quarter"], ["Three sales from the last year.", "what sold this year"], ["Three sales from the last 12 months.", "sales in 2026"], ["Three sales from the last 3 months.", "since September"]]) stays(text, given);
  for (const given of ["what sold this month", "the roof was replaced in 2019", "a house built in 1999"]) assert.equal(net("Three sales from the last 12 months.", given), "Three sales.", given);
});

test("beside a home somebody else may have listed, the agent keeps no name", () => {
  for (const same of [
    "Confirm the HOA fee for 12 Elm St with the agent.",
    "Confirm the asking price for 12 Elm St with the agent.",
    "Confirm whether 12 Elm St is still active with the agent.",
    "Compass has the unit. The agent can send the floor plan.",
    "Find the square footage of 12 Elm St. The agent can share it.",
    "Get the disclosures. The agent can send them.",
  ]) assert.equal(herName(same, "Marian"), same);
  // Only she fills in a draft that is hers.
  assert.equal(herName("The features are not known yet. Leave that placeholder until the agent fills it in.", "Ruth"), "The features are not known yet. Leave that placeholder until Ruth fills it in.");
  assert.equal(herName("Leave the HOA fee for 12 Elm St open until the agent has filled it in.", "Ruth"), "Leave the HOA fee for 12 Elm St open until Ruth has filled it in.");
  assert.equal(herName("Confirm the budget of $340,000 with the agent.", "Ruth"), "Confirm the budget of $340,000 with Ruth.");
});

test("a promise about something else asks nothing", () => {
  assert.deepEqual(onlyPromised("The kitchen is done in oak.", ["Nell will do the kitchen photos first."]), []);
  assert.deepEqual(onlyPromised("The kitchen is done.", ["Nell will do the painting after the kitchen."]), []);
  assert.deepEqual(onlyPromised("The roof is done.", ["The roof was replaced in 2019.", "Nell will do the roof certificate request."]), []);
  assert.deepEqual(onlyPromised("The roof is done.", ["The roof was replaced in 2019.", "Nell will do the roof."]), []);
  for (const promise of ["Nell will finish the kitchen by Friday.", "Nell will have the kitchen done by Friday."]) assert.deepEqual(onlyPromised("The kitchen is done.", [promise]), ["Is the kitchen done? Ask the User."]);
  assert.deepEqual(onlyPromised("The inspection is scheduled for Friday.", ["Nell will schedule the inspection for Friday, January 8."]), ["Is the inspection scheduled? Ask the User."]);
  assert.deepEqual(onlyPromised("The disclosures have been sent.", ["Nell will send the disclosures by Monday."]), ["Have the disclosures been sent? Ask the User."]);
});

test("the client is no one to confirm with, wherever the name stands", () => {
  const says = (gap: string) => onlyMissing(gap, "Ruth", "Dale Finch");
  assert.equal(says("Confirm with Dale the budget ceiling of $480,000 before the search is run."), "Confirm the budget ceiling of $480,000 before the search is run.");
  assert.equal(says("The date is open. Confirm with Dale Finch his budget."), "The date is open. Confirm his budget.");
  for (const same of ["Confirm with Ruth the budget ceiling.", "Confirm with the county the tax for 2025.", "Check with Zillow the price."]) assert.equal(says(same), same);
});

test("no comma is left before a full stop", () => {
  assert.equal(onePlace("The photos at 418 Juniper Lane are set for Tuesday, January 19 at 10 AM, at 418 Juniper Lane."), "The photos at 418 Juniper Lane are set for Tuesday, January 19 at 10 AM.");
  assert.equal(onePlace("Photos at 418 Juniper Lane on Tuesday, at 418 Juniper Lane, and bring the keys."), "Photos at 418 Juniper Lane on Tuesday, and bring the keys.");
});

test("an open item in brackets is a gap that holds back the delivery", () => {
  assert.equal(asNotes("Earnest money: [OPEN: not set yet]"), "Earnest money: [ADD: not set yet]");
  assert.equal(asNotes("Sunday [Open house 1 to 3 PM]"), "Sunday [Open house 1 to 3 PM]");
});

// Round twenty-seven: the sentences a checker and the last generation run left behind, each beside one that must stay or must still be caught.
test("beds and baths in one word, and a bath and a half without its article", () => {
  for (const said of ["4br2ba in Fairmont", "4bd2ba", "4br/2ba", "4 BR2BA", "4bed2bath"]) stays("Find a four-bedroom, two-bath home in Fairmont.", `Dale: ${said}`);
  stays("The house has 2.5 baths.", "Dale: 4bd2.5ba");
  for (const said of ["3 beds, bath and a half in Fairmont", "bath and a half", "3 bed and bath and a half"]) stays("The house has 1.5 baths.", `Dale: ${said}`);
  assert.equal(net("Find a four-bedroom, two-bath home in Fairmont.", "Dale: 3br1ba"), "Find a home in Fairmont.");
  for (const said of ["the bath and a half acre", "the master bath and a half wall", "3 beds, bath, and a half acre lot", "two bath and a half"]) assert.equal(net("The house has 1.5 baths.", `Dale: ${said}`), "The house has [ADD: number of bathrooms] baths.", said);
});

test("only the year of the conversation or the one before it is a limit", () => {
  const text = "Three sales from the last 12 months.";
  assert.equal(onlySaid(text, "we moved here in 2019", 2026), "Three sales.");
  assert.deepEqual(takenOut(text, "we moved here in 2019", 2026), ["from the last 12 months"]);
  assert.equal(onlySaid(text, "sales in 2024", 2026), "Three sales.");
  for (const said of ["sales in 2026", "2025 comps", "anything from 2025"]) assert.equal(onlySaid(text, said, 2026), text, said);
});

test("what is done for the agent to see, send or review is done for her", () => {
  const says = (text: string, want: string) => assert.equal(herName(text, "Marian"), want);
  says("Record the date of the search and the number of Fairmont listings reviewed so the agent can see how the five were chosen.", "Record the date of the search and the number of Fairmont listings reviewed so Marian can see how the five were chosen.");
  says("Get the disclosures so the agent can send them.", "Get the disclosures so Marian can send them.");
  says("List the HOA fee for 12 Elm St so that the agent can review it.", "List the HOA fee for 12 Elm St so that Marian can review it.");
  for (const same of [
    "Confirm the square footage with the agent.",
    "Confirm the property taxes with the agent.",
    "Confirm the lot size with the agent.",
    "Confirm the year built with the agent.",
    "Confirm the HOA dues with the agent.",
    "Put the lockbox code in the email so the agent can see the home.",
    "Give the address, 12 Elm St, so the agent can see the house.",
    "Ask Carla Dunn for the disclosures so the agent can review them.",
    "Email the listing agent so the agent can send the floor plan.",
  ]) says(same, same);
  says("Confirm the budget with the agent.", "Confirm the budget with Marian.");
});

test("the purpose line of a draft names her, and no other line of it does", () => {
  const line = "Purpose: list every item in the seller's disclosure for 418 Larkspur Ln that concerns water, moisture, flooding, or basement issues, with the page or section for each item, so the agent can send the summary to the buyer, Owen Pratt.";
  assert.equal(herPurpose(`Water entries\n\n${line}\n\nEntry 1`, "Marian"), `Water entries\n\n${line.replace("the agent", "Marian")}\n\nEntry 1`);
  const letter = "Hi Carla,\n\nHere is the form so the agent can send it back.\n\nMarian";
  assert.equal(herPurpose(letter, "Marian"), letter);
  const other = "Purpose: the call sheet, so the agent can review the terms.\nWho to call: the listing agent, Carla Dunn";
  assert.equal(herPurpose(other, "Marian"), other);
});

test("what is missing names nobody to get it from", () => {
  const says = (gap: string, want: string) => assert.equal(onlyMissing(gap, "Ruth", "Dale Finch\npeople: Connie is his wife."), want);
  says("Confirm with Dale and Connie the budget ceiling.", "Confirm the budget ceiling.");
  says("Before the search, confirm with Dale the budget ceiling.", "Before the search, confirm the budget ceiling.");
  says("Before the search, confirm with Dale that the limit is $480,000.", "Before the search, confirm that the limit is $480,000.");
  says("Confirm with Dale: budget and area.", "Confirm budget and area.");
  says("Ask Dale for the budget ceiling.", "The budget ceiling.");
  says("Confirm the mortgage balance of about $212,000 with a current payoff statement from the lender.", "The mortgage balance of about $212,000 is not confirmed.");
  says("Confirm the closing date of Friday, January 29 with the title company or closing contact.", "The closing date of Friday, January 29 is not confirmed.");
  says("Verify the mortgage payoff of about $212,000 with the lender; it comes from Ray's lookup last week and is unverified.", "The mortgage payoff of about $212,000 is not confirmed; it comes from Ray's lookup last week and is unverified.");
  says("Confirm the financing terms with Dale and Connie (unverified).", "The financing terms are not confirmed.");
  // More than one thing: the name goes, and nothing else is said of them.
  says("Confirm the budget and the area with Dale.", "Confirm the budget and the area.");
  for (const same of [
    "Confirm with Dale and Ruth the budget ceiling.",
    "Confirm with Dale and Zillow the budget ceiling.",
    "Ask Ruth for the budget ceiling.",
    "Ask Dale for the key and let the painter in.",
    "Ask the county for the permit number.",
    "Confirm the rate lock end date of January 22 with the lender's written terms.",
    "Confirm the list price of $389,900 with the current listing.",
    "Confirm the $420,000 limit with Theo's preapproval letter.",
    "Confirm the preapproval details with the credit union: the $420,000 limit and the loan type.",
    "Confirm the closing date and the wire method with the title company.",
    "Confirm the budget with Ruth.",
  ]) says(same, same);
});


test("f61: what waits for the User's yes names the User, and a listing agent is left alone", () => {
  assert.equal(herName("Card wording, which the agent must approve", "June"), "Card wording, which June must approve");
  // ec2-5
  assert.equal(herName("Confirm that the agent still plans to send the net sheet by Friday, January 1.", "Beverly"), "Confirm that Beverly still plans to send the net sheet by Friday, January 1.");
  for (const same of ["Confirm that the listing agent still plans to send the disclosures.", "Confirm that the agent still plans to show 12 Elm St on Friday.", "Ask Carla Dunn whether it is true that the agent still plans to send it.", "Confirm that the agent still plans to send the disclosures for 12 Elm St."]) assert.equal(herName(same, "Beverly"), same);
  for (const verb of ["has to approve", "needs to approve", "should approve"]) assert.equal(herName(`The basket total, which the agent ${verb}.`, "June"), `The basket total, which June ${verb}.`);
  for (const same of ["The showing time, which the agent must approve.", "Ask Carla Dunn about the sign, which the agent must approve.", "The listing agent must approve the time."]) assert.equal(herName(same, "June"), same);
});

test("also-p3a: a point about next Friday names no two days that are no Fridays", () => {
  const point = "Which Friday is meant by next Friday at noon. Saturday, December 26 could mean either January 2 or January 9. Confirm the date from the offer.";
  assert.equal(withoutWrongDays(point, "2026-12-26"), "Which Friday is meant by next Friday at noon. Confirm the date from the offer.");
  for (const same of [
    point.replace("January 2 or January 9", "January 1 or January 8"),
    "Confirm the calendar date of next Wednesday.",
    "Confirm which day next Friday is. The closing is on January 9.",
    "Next Friday could mean January 2 or January 9.",
    "Saturday, December 26 could mean either January 2 or January 9.",
  ]) assert.equal(withoutWrongDays(same, "2026-12-26"), same);
});

test("hd2-3: a kind said in Chinese, also as 大道, 大街, 车道 or 胡同, stays", () => {
  for (const [said, note] of [["她想看14 Maple大道那套", "See 14 Maple Ave."], ["她想看14 Maple 大道那套", "See 14 Maple Ave."], ["她想看14 Maple大街那套", "See 14 Maple St."], ["她想看14 Maple车道", "See 14 Maple Dr."], ["她想看14 Maple胡同", "See 14 Maple Ln."], ["她想看14 Maple街那套", "See 14 Maple St."]]) assert.equal(withoutGuessedStreets(said)(note), note, said);
  assert.equal(withoutGuessedStreets("她想看14 Maple那套大房子")("See 14 Maple St."), "See 14 Maple.");
});
