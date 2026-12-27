import assert from "node:assert/strict";
import { test } from "node:test";
import { askAboutNote, askAboutWork, askOnRequest, checkinItems, covers, markAsked, questionOn, withoutGreeting, type CheckinRows } from "@/lib/server/checkin";
import { conversationProblem, draftProblem, watchProblem } from "@/lib/server/log";
import { dayFor, docxToText, parseTranscriptText, textOf, withoutSource } from "@/lib/server/pipeline";
import { conversationTitle } from "@/lib/server/rpc";
import { afterLine, changeLine, corrected, correctionIn, correctionLine, cutItems, cutTitle, cutWords, lineWithoutDay, sameWork, withCorrection } from "@/lib/server/work";

const work = (title: string, description = "", category = "Research") => ({ title, description, category });

test("a suggestion about work that is already open is recognised", () => {
  assert.ok(sameWork(work("Pull neighbor sale prices for Tom's Tuesday visit"), work("Pull recent sold comparables for the Lake Forest Park home")));
  assert.ok(sameWork(work("Pull sales near 14 Maple St"), work("Find comps", "Around 14 Maple Street.")));
});

test("in doubt a suggestion is kept", () => {
  // Two addresses, another kind of work, another category, and homes to buy next to past sales.
  assert.ok(!sameWork(work("Pull sales near 14 Maple St"), work("Pull comps near 55 Alder Ct")));
  assert.ok(!sameWork(work("Read the HOA rules"), work("Check the property tax")));
  assert.ok(!sameWork(work("Pull comps"), work("Pull comps", "", "Documents")));
  assert.ok(!sameWork(work("Find homes for sale in Ballard"), work("Pull sold prices in Ballard")));
  assert.ok(!sameWork(work("Call the lender"), work("Call the lender")));
});

test("a correction line replaces the one before it and nothing else", () => {
  const first = withCorrection("Two lines.\nOf work.", correctionLine("Jarvis Reed", "It is\n$950,000"));
  assert.equal(first, "Corrected by Jarvis: It is $950,000\n\nTwo lines.\nOf work.");
  assert.equal(withCorrection(first, correctionLine("Jarvis Reed", "It is $960,000", null)), "Corrected by Jarvis: It is $960,000. No due date.\n\nTwo lines.\nOf work.");
  assert.equal(withCorrection(first, null), "Two lines.\nOf work.");
  assert.equal(correctionLine("Jarvis", "Send it by Tuesday, December 29", "2026-12-29"), "Corrected by Jarvis: Send it by Tuesday, December 29");
  assert.equal(correctionLine("Jarvis", "Send it by December 2", "2026-12-29"), "Corrected by Jarvis: Send it by December 2. Due Tuesday, December 29.");
  assert.equal(withCorrection("", correctionLine("Jarvis", "Yes.")), "Corrected by Jarvis: Yes.");
});

test("the day the model gives is kept only when it can be true", () => {
  const said = "2026-12-24";
  const same = (day: string) => assert.equal(dayFor(day, said), day);
  // The day of the conversation itself, tomorrow, and up to 366 days ahead.
  for (const day of ["2026-12-24", "2026-12-25", "2027-01-02", "2027-12-25"]) same(day);
  assert.equal(dayFor("2027-12-26", said), null);
  assert.equal(dayFor("2029-01-04", said), null);
  // "Saturday, January 2" with the year that is about to end.
  assert.equal(dayFor("2026-01-02", said), "2027-01-02");
  assert.equal(dayFor("2025-01-02", said), null);
  // A day that has just passed is not next year's. Nobody is shown a promise 364 days ahead.
  assert.equal(dayFor("2027-02-28", "2027-03-01"), null);
  assert.equal(dayFor("2026-12-23", said), null);
  assert.equal(dayFor("2026-05-01", said), null);
  assert.equal(dayFor("2026-03-15", said), "2027-03-15");
  for (const day of ["2026-02-31", "soon", "", null, undefined, 7, "2027-02-29"]) assert.equal(dayFor(day, said), null);
});

test("text that is too long ends at a whole word, and a title never in half a day", () => {
  const asked = "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing by December 28";
  assert.equal(asked.slice(0, 140).endsWith("December 2"), true);
  assert.equal(cutTitle(asked), "Diane asked for the property tax record, the HOA rules and the last three sales near 22140 Ivanhoe St for the Alvarado listing");
  assert.equal(cutTitle(" Pull comps by December 28 "), "Pull comps by December 28");
  assert.equal(cutTitle("Pull comps near the park and the school by Friday", 40), "Pull comps near the park and the school");
  assert.equal(cutWords("one two three", 9), "one two");
  assert.equal(cutWords("one two three", 7), "one two");
  assert.equal(cutWords("a".repeat(12), 5), "aaaaa");
  assert.equal(cutItems("square feet, days on market, original price", 36), "square feet, days on market");
  assert.equal(cutItems("the original list price and nothing else", 30), "the original list price and");
});

const DATED = { statement: "Diane will send comps by Friday, December 25.", follow_up_date: "2026-12-25" };

test("a correction stores the sentence and the day as they were sent", () => {
  const fix = (note: typeof DATED | { statement: string; follow_up_date: null }, statement: string, due?: string | null) => {
    const now = corrected(note, { statement, due }, null);
    return now && [now.statement, now.follow_up_date];
  };
  assert.deepEqual(fix(DATED, "Diane will send comps by Monday 1/4.", "2027-01-04"), ["Diane will send comps by Monday 1/4.", "2027-01-04"]);
  assert.deepEqual(fix(DATED, "Diane will send comps by tomorrow.", "2026-12-25"), ["Diane will send comps by tomorrow.", "2026-12-25"]);
  // Without a day the one that is stored stays, whatever the sentence says.
  assert.deepEqual(fix(DATED, "Diane will send comps by Wednesday, December 30."), ["Diane will send comps by Wednesday, December 30.", "2026-12-25"]);
  for (const words of ["Diane will send comps so Owen can close by February 5.", "Carol will book two photographers for January 14.", "Carol will book two photographers by January 5."]) assert.deepEqual(fix({ statement: "x", follow_up_date: null }, words), [words, null]);
  assert.deepEqual(fix(DATED, DATED.statement, null), [DATED.statement, null]);
  assert.equal(fix(DATED, DATED.statement, "2026-12-25"), null);
});

test("a correction of the day alone reads as one, however the sentence writes it", () => {
  const line = (before: string, after: string) => changeLine("Diane Cole", corrected({ statement: before, follow_up_date: "2026-12-25" }, { statement: after, due: "2026-12-30" }, null)!);
  const moved = "Diane changed the day from Friday, December 25 to Wednesday, December 30.";
  assert.equal(line(DATED.statement, DATED.statement), moved);
  assert.equal(line(DATED.statement, "Diane will send comps by Wednesday, December 30."), moved);
  assert.equal(line("Send comps by Fri 12/25.", "Send comps by Wed 12/30."), moved);
  // More than the day changed: her sentence is the news, and the day behind it when it does not name it.
  assert.equal(line(DATED.statement, "Diane will send five comps by Wednesday, December 30."), "Corrected by Diane: Diane will send five comps by Wednesday, December 30.");
  assert.equal(line(DATED.statement, "Diane will send five comps by 12/30."), "Corrected by Diane: Diane will send five comps by 12/30.");
  assert.equal(line(DATED.statement, "Diane will send five comps."), "Corrected by Diane: Diane will send five comps. Due Wednesday, December 30.");
});

test("a ticket has one first line of ours at most, and an empty day takes the day out of it", () => {
  const text = "The inspection contingency is due December 25. Send the repair list by December 25.";
  const lines = ["Diane changed the day from Friday, December 25 to Wednesday, December 30.", "Patrick set the day to Wednesday, December 30.", afterLine("Connie called", "Diane will send it.", "2026-12-30"), correctionLine("Diane", "She will send it.", "2026-12-30")];
  let now = text;
  for (const line of lines) {
    now = withCorrection(now, line);
    assert.equal(now, `${line}\n\n${text}`);
    assert.equal(correctionIn(now), line);
  }
  assert.deepEqual(lines.map(lineWithoutDay), [null, null, 'After "Connie called": Diane will send it.', "Corrected by Diane: She will send it."]);
  assert.equal(lineWithoutDay(null), null);
  // Words a person wrote that only look like one.
  for (const own of ["Patrick set the day to whatever suits Dana.", "The seller changed the day from Friday to Monday."]) assert.equal(correctionIn(own), null);
});

test("a task loses the sentence that says where it came from, and only that", () => {
  assert.equal(withoutSource("Send three homes. Source: texts with the Dunnings, 2026-12-24."), "Send three homes.");
  assert.equal(withoutSource("Send three homes.\nSources: call with Dana"), "Send three homes.");
  assert.equal(withoutSource("Find the source: county or city."), "Find the source: county or city.");
  assert.equal(withoutSource("Source: call. Then send the list."), "Source: call. Then send the list.");
});

test("a stored reason is only ever one of the plain sentences", () => {
  const vendor = "AI extraction is not configured. Add OPENROUTER_API_KEY in Vercel and redeploy.";
  assert.equal(conversationProblem(vendor), "We could not read this conversation.");
  assert.equal(watchProblem(vendor), "The check did not work. Try again.");
  assert.equal(draftProblem(vendor), "The draft could not be written. Try again, or write it yourself.");
  assert.equal(conversationProblem("There is no text in this file. Ask for another copy."), "There is no text in this file. Ask for another copy.");
  assert.equal(conversationProblem(null), null);
});

test("the check-in asks for open answers first, then follow-ups", () => {
  const now = new Date("2026-12-24T18:00:00Z");
  const at = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();
  const task = (id: string, status: string, days: number, extra = {}) => ({ id, project_id: "p", agent_id: "u", title: id, status, agent_feedback: null, created_at: at(days), assigned_at: null, delivered_at: status === "delivered" ? at(days) : null, ...extra });
  const note = (id: string, verdict: string, days: number, agent_id = "u") => ({ id, project_id: "p", agent_id, verdict, statement: id, created_at: at(days), verified_at: null });
  const rows: CheckinRows = {
    projects: [{ id: "p", client_name: "Dana" }],
    tasks: [task("old", "delivered", 20), task("seen", "delivered", 2, { agent_feedback: "accepted" }), task("done", "delivered", 2), task("idea", "suggested", 1), task("asked", "waiting", 2)],
    notes: [note("question", "approved", 9), note("unsure", "insufficient", 3), note("theirs", "insufficient", 3, "someone else")],
  };
  assert.deepEqual(checkinItems(rows, "u", now, "UTC").map((i) => [i.kind, i.id]), [["confirm", "unsure"], ["waiting", "asked"], ["suggested", "idea"], ["unreviewed", "done"], ["question", "question"]]);
});

test("a wait is counted in the User's calendar days", () => {
  // Thursday, December 24, 1 PM in Phoenix. Delivered Wednesday at 7:57 PM, which is 17 hours ago.
  const now = new Date("2026-12-24T20:00:00Z");
  const task = (id: string, at: string) => ({ id, project_id: "p", agent_id: "u", title: id, status: "delivered", agent_feedback: null, created_at: at, assigned_at: null, delivered_at: at });
  const rows: CheckinRows = { projects: [], notes: [{ id: "note", project_id: "p", agent_id: "u", verdict: "insufficient", statement: "x", created_at: "2026-12-08T23:00:00Z", verified_at: null }], tasks: [task("last night", "2026-12-24T02:57:00Z"), task("today", "2026-12-24T15:00:00Z"), task("longest", "2026-12-10T23:00:00Z")] };
  assert.deepEqual(checkinItems(rows, "u", now, "America/Phoenix").map((i) => [i.id, i.days]), [["note", 16], ["longest", 14], ["last night", 1]]);
  // What came today is not asked about yet. The next morning it is.
  assert.ok(checkinItems(rows, "u", new Date(now.getTime() + 86400000), "America/Phoenix").some((i) => i.id === "today"));
});

test("an open question that a ticket or a promise is about already is not asked again", () => {
  const washer = "Do the washer and dryer stay with the rambler on 104th Ave NE?";
  assert.ok(covers("Barbara will ask the listing agent whether the washer and dryer stay with the rambler on 104th Ave NE and tell Carl and Joan the answer.", washer));
  assert.ok(covers("Find out about the washer. Call the seller: do the washer and the dryer stay?", washer));
  // The same house, or one word, is something else.
  assert.ok(!covers("Pull the listing details for the 104th Ave NE rambler. Include the year built and the roof age.", washer));
  assert.ok(!covers("Draft the pre-photo clear-out list for 412 Larch St.", "Does the shed stay with 412 Larch St? Ed wants to take it, and Marian is not sure yet."));
  assert.ok(!covers("Draft the offer summary for 1845 Quitman St. Draft a summary of the offers received so far.", "Should the offer summary due Thursday, December 31 cover offers received before the open house on Saturday, January 9?"));
  assert.ok(covers("Hi Helen, does Teddy mean next Friday as January 1 or January 8?", '"Next Friday at one": is that Friday, January 1 or Friday, January 8?'));
  assert.ok(!covers("Morgan will book the stager for Friday, January 8 at 10 AM.", "Has Nell chosen a moving company?"));
  const note = (id: string, verdict: string, project_id = "p") => ({ id, project_id, agent_id: "u", verdict, statement: washer, created_at: "2026-12-20T00:00:00Z", verified_at: null });
  const rows: CheckinRows = { tasks: [], projects: [], notes: [note("open", "approved"), note("other client", "approved", "q"), note("hers", "insufficient")], underway: [{ project_id: "p", text: "Ask whether the washer and dryer stay" }] };
  // One that only the User can answer stays, whoever is asked beside.
  assert.deepEqual(checkinItems(rows, "u", new Date("2026-12-24T20:00:00Z"), "UTC").map((i) => i.id), ["hers", "other client"]);
});

test("a note is put to the User as something noted", () => {
  assert.equal(askAboutNote("Caleb Ortiz", "A fenced yard for a dog."), 'I noted this about Caleb: "A fenced yard for a dog." Is that still right?');
  assert.equal(askAboutNote("Denise and Ray Kowalski", 'Ray said "no HOA"'), "I noted this about Denise and Ray Kowalski: \"Ray said 'no HOA'.\" Is that still right?");
});

test("an open question is put to the User as a question", () => {
  assert.equal(askAboutNote("Grace Lin", "Would she take a one bedroom with a den if the price is right?"), "A question about Grace: would she take a one bedroom with a den if the price is right?");
  assert.equal(askAboutNote("Grace Lin", "Grace likes dens. Would one do?"), "Grace likes dens. Would one do?");
  assert.equal(askAboutNote("", "Cash?"), "A question about your client: Cash?");
  assert.equal(askAboutNote("Grace Lin", "Whether she needs a loan.", true), "A question about Grace: whether she needs a loan?");
  assert.equal(askAboutNote("Grace Lin", "The parking is not settled.", true), "Still open about Grace: The parking is not settled.");
  // Without a question mark a note to confirm stays something noted.
  assert.match(askAboutNote("Grace Lin", "May is when she moves."), /^I noted this about Grace: /);
});

test("N3, I2: the User is addressed as you where that is certain, else the note is quoted to her", () => {
  const morgan = (client: string, note: string, question = false) => askAboutNote(client, note, question, "Morgan Bailey");
  // Her own promise.
  assert.equal(morgan("Nadine Brooks", "Morgan will send the brochure by Friday, December 25, for the tour on December 28."), "About Nadine: you said you would send the brochure by Friday, December 25, for the tour on December 28. Is that still right?");
  assert.equal(morgan("Nadine Brooks", "Morgan Bailey will send Morgan's brochure"), "About Nadine: you said you would send your brochure. Is that still right?");
  // An open question.
  assert.equal(morgan("Silas Renner", "What list price will Morgan recommend to Silas for 88 Juniper Ct.?", true), "What list price will you recommend to Silas for 88 Juniper Ct.?");
  assert.equal(morgan("Dennis and Ama Okoye", "Morgan, do you want the 30 year rate or the 15 year rate?"), "A question about Dennis and Ama Okoye: do you want the 30 year rate or the 15 year rate?");
  assert.equal(morgan("Nora Vance", "Her sister Elena will see the condo with her next weekend. Elena does not pay."), 'I noted this about Nora: "Her sister Elena will see the condo with her next weekend. Elena does not pay." Is that still right?');
  const gil = (note: string, question = true) => askAboutNote("Gil Reyes", note, question, "Diane Cole");
  assert.equal(gil("Whether Diane's lender agrees."), "A question about Gil: whether your lender agrees?");
  assert.equal(gil("Does Diane need the survey?"), "A question about Gil: do you need the survey?");
  assert.equal(gil("When does Diane Cole want the keys, and has Diane signed?"), "A question about Gil: when do you want the keys, and have you signed?");
  assert.equal(gil("Is Diane free on Monday?"), "A question about Gil: are you free on Monday?");
  for (const verb of ["would", "should", "can", "could", "did"]) assert.equal(gil(`What ${verb} Diane send?`), `A question about Gil: what ${verb} you send?`);
  assert.equal(gil("Does the piano stay? The stager wants it out."), "A question about Gil: does the piano stay? The stager wants it out.");
  assert.equal(gil("Is the roof new?"), "A question about Gil: is the roof new?");
  // Where her name still stands, or a "she" would be left without it, the words are quoted.
  assert.equal(gil("What list price will Diane recommend when she calls Gil on Monday, December 28?"), 'An open question about Gil: "What list price will Diane recommend when she calls Gil on Monday, December 28?" Do you know yet?');
  assert.equal(gil("Will the seller let Diane in?"), 'An open question about Gil: "Will the seller let Diane in?" Do you know yet?');
  assert.equal(gil("Will Diane Park send the estimate?"), 'An open question about Gil: "Will Diane Park send the estimate?" Do you know yet?');
  assert.equal(gil("Who is Diane?"), 'An open question about Gil: "Who is Diane?" Do you know yet?');
  assert.equal(gil("Diane likes the yard.", false), 'I noted this about Gil: "Diane likes the yard." Is that still right?');
  assert.equal(gil("Diane Park will send the estimate.", false), 'I noted this about Gil: "Diane Park will send the estimate." Is that still right?');
  assert.equal(gil("Diane will call Gil when she lands.", false), 'I noted this about Gil: "Diane will call Gil when she lands." Is that still right?');
  assert.equal(askAboutNote("Diane Alvarado", "Diane will sign on Monday.", false, "Diane Cole"), 'I noted this about Diane: "Diane will sign on Monday." Is that still right?');
  const rows: CheckinRows = { tasks: [], projects: [{ id: "p", client_name: "Gil Reyes" }], notes: [{ id: "n", project_id: "p", agent_id: "u", verdict: "approved", statement: "What will Diane recommend?", created_at: "2026-12-24T00:00:00Z", verified_at: null }] };
  assert.equal(checkinItems(rows, "u", new Date("2026-12-24T20:00:00Z"), "UTC", "Diane Cole")[0].ask, "A question about Gil: what will you recommend?");
});

test("I2, round eight: the User is you behind a semicolon, a comma or and, and no capital stands behind the colon", () => {
  const morgan = (client: string, note: string) => askAboutNote(client, note, false, "Morgan Bailey");
  assert.equal(morgan("Colleen Barrett", "Colleen and Dale will not accept less than $460,000 for 1187 Fenton Street; Morgan will keep this private."), 'I noted this about Colleen: "Colleen and Dale will not accept less than $460,000 for 1187 Fenton Street; you will keep this private." Is that still right?');
  assert.equal(morgan("Colleen Barrett", "Dale signs on Monday, and Morgan Bailey will send the form."), 'I noted this about Colleen: "Dale signs on Monday, and you will send the form." Is that still right?');
  assert.equal(morgan("Colleen Barrett", "On Sunday, Morgan will meet Dale."), 'I noted this about Colleen: "On Sunday, you will meet Dale." Is that still right?');
  assert.equal(morgan("Colleen Barrett", "Morgan will send the list, and Morgan will call Dale."), "About Colleen: you said you would send the list, and you will call Dale. Is that still right?");
  // Somebody is left in doubt: the note stays as it was written.
  for (const note of ["Dale told Morgan the price; Morgan will keep it private.", "Dale agrees; Morgan will call when she lands.", "Dale agrees; Morgan Park will call."]) assert.equal(morgan("Colleen Barrett", note), `I noted this about Colleen: "${note}" Is that still right?`);
  assert.equal(questionOn("Morgan, do you want the 30 year rate or the 15 year rate?", "Morgan Bailey"), "do you want the 30 year rate or the 15 year rate?");
  assert.equal(questionOn("Do you want it? I can ask.", "Morgan Bailey"), "do you want it? I can ask.");
  assert.deepEqual(["The dock needs work. Do you want it?", "Dennis wants 30 years?", ""].map((x) => questionOn(x, "Morgan Bailey")), ["The dock needs work. Do you want it?", "Dennis wants 30 years?", ""]);
});

test("I2, e14: finished work is named by its file, whole, and a file that is called as its task by the task", () => {
  const file = (name: string, over: object = {}) => ({ name, kind: "deliverable", status: "delivered", created_at: "2026-12-24T00:00:00Z", ...over });
  assert.equal(askAboutWork("Bettina Rowe (ivy)", [file("Pre-photo prep checklist.txt"), file("notes.pdf", { kind: "attachment" }), file("Old.txt", { status: "draft" })]), '"Pre-photo prep checklist" for Bettina is ready in Notique. Did it work for you?');
  assert.equal(askAboutWork("Bettina Rowe", [file("One.pdf"), file("Two.pdf", { created_at: "2026-12-24T01:00:00Z" })]), '"Two" and one more file for Bettina are ready in Notique. Did they work for you?');
  // Files that were saved under the title of their task.
  assert.equal(askAboutWork("Bettina Rowe (ivy)", [file("Draft the pre-photo prep checklist text for Bettina.txt")], "Draft the pre-photo prep checklist text for Bettina"), "Your request is done: Draft the pre-photo prep checklist text for Bettina. Did it work for you?");
  assert.equal(askAboutWork("Pat Moss", [file("List three storage units near Lakewood.txt")]), "The work I sent you for Pat is in Notique. Did it work for you?");
  assert.equal(askAboutWork("Pat Moss", [file("List of three photographers.pdf")], "Find photographers"), '"List of three photographers" for Pat is ready in Notique. Did it work for you?');
  assert.equal(askAboutWork("Pat Moss", [file("Find the dues.txt"), file("HOA summary.pdf")], "Find the dues"), '"HOA summary" and one more file for Pat are ready in Notique. Did they work for you?');
  // f18: several things, or what the title alone names, are said by the request.
  assert.equal(askAboutWork("Pat Moss", [file("HOA documents for 31 Alder Court.pdf")], "Read the rules"), "Your request for Pat is done: Read the rules. Did it work for you?");
  assert.equal(askAboutWork("Pat Moss", [file("Lender the approval letter.txt")], "Send the lender the approval letter"), "Your request for Pat is done: Send the lender the approval letter. Did it work for you?");
  assert.equal(askAboutWork("Caleb Ortiz", [file("Ask the listing agent for the video.txt")], "Ask the listing agent for the video"), "Your request for Caleb is done: Ask the listing agent for the video. Did it work for you?");
  assert.equal(askAboutWork("Bettina Rowe", null), "The work I sent you for Bettina is in Notique. Did it work for you?");
  assert.equal(withoutGreeting("Hi Morgan, do you want the 30 year rate?", "Morgan Bailey"), "Do you want the 30 year rate?");
  assert.equal(withoutGreeting("Morgan's rate?", "Morgan Bailey"), "Morgan's rate?");
});

test("an item says when a check-in last asked about it, by the User's day", () => {
  const now = new Date("2026-12-24T20:00:00Z");
  const items = ["today", "last night", "never"].map((id) => ({ id })) as Parameters<typeof markAsked>[0];
  // 7:57 PM on the 23rd in Phoenix. In UTC that is already the 24th.
  markAsked(items, [{ at: "2026-12-24T16:00:00Z", asked: ["today"] }, { at: "2026-12-24T02:57:00Z", asked: ["today", "last night"] }], now, "America/Phoenix");
  assert.deepEqual(items.map((i) => [i.asked_at, i.asked_today]), [["2026-12-24T16:00:00Z", true], ["2026-12-24T02:57:00Z", false], [null, false]]);
});

test("a note nobody named is called after its client, never by its first sentence", () => {
  const text = "Ama called about the dock. She wants it repaired before closing.\nMore tomorrow.";
  const title = (given: unknown, source = "note", words = text) => conversationTitle(given, source, words, "Dennis and Ama Okoye");
  for (const given of [undefined, null, "", "  ", "Ama called about the dock", "Ama called about the dock."]) assert.equal(title(given), "Note about Dennis and Ama Okoye");
  assert.equal(title("Buy a sign for the yard", "note", "Buy a sign for the yard"), "Note about Dennis and Ama Okoye");
  // A name somebody gave stays, also a word the note happens to start with.
  assert.deepEqual([title("Dock repair"), title("Ama")], ["Dock repair", "Ama"]);
  assert.equal(title("Ama called about the dock", "text_upload"), "Ama called about the dock");
  assert.throws(() => title("", "text_upload"), { status: 400 });
});

test("a question on a request names the request, and the client only where the title does not", () => {
  assert.equal(askOnRequest("Olive Grant", "Write a thank you note to Olive", "should it mention her dog?"), 'A question about "Write a thank you note to Olive": should it mention her dog?');
  assert.equal(askOnRequest("Harold Finch", "Check the monthly payment at $640,000", "which rate"), 'A question about "Check the monthly payment at $640,000" for Harold Finch: which rate.');
  // Part of another word is not her name, and a couple is named whole.
  assert.equal(askOnRequest("Olive Grant", 'Call "Oliver" about the keys.', "today?"), `A question about "Call 'Oliver' about the keys" for Olive Grant: today?`);
  assert.equal(askOnRequest("Dana and Luis Ortiz", "Write to Dana", "today?"), 'A question about "Write to Dana" for Dana and Luis Ortiz: today?');
  assert.equal(askOnRequest("Dana & Luis Ortiz", "Write to Dana & Luis Ortiz", "today?"), 'A question about "Write to Dana & Luis Ortiz": today?');
  assert.equal(askOnRequest("", "Write a letter", "today?"), 'A question about "Write a letter": today?');
});

test("a document that cannot be opened says so, and nothing about trying again", async () => {
  for (const broken of ["this is no document", ""]) await assert.rejects(docxToText(Buffer.from(broken)), { message: "This file could not be read. Ask for another copy." });
  assert.equal(conversationProblem("This file could not be read. Ask for another copy."), "This file could not be read. Ask for another copy.");
});

test("hd2-4: a text saved in the older form of Windows keeps its letters", () => {
  const old = (text: string) => Buffer.from([...text].map((c) => (c === "’" ? 0x92 : c === "“" ? 0x93 : c === "”" ? 0x94 : c.charCodeAt(0))));
  for (const text of ["Mañana llamo al inspector Iñaki. ¿Cómo están?", "Dana: I’ll call Peña, the “good” one."]) assert.equal(textOf(old(text)), text);
  // hd3-2
  for (const text of ["¿Él viene, señora Peña?", "¡Órale! Mañana llamo a Iñaki.", "¡¿Qué?! dijo Peña", "¿Últimamente? ¡Ándale!", "José\u00a0Núñez viene", "«¿Él viene?» dijo Peña", "Dana: “¿Él?” she said", "El jardín lo cuida Íñigo Muñoz, y Zúñiga.", "LUCÍA IBÁÑEZ: ¿Él?"]) assert.equal(textOf(old(text)), text);
  assert.equal(textOf(Buffer.from("Mañana llamo a Iñaki, I’ll wait")), "Mañana llamo a Iñaki, I’ll wait");
  // One broken letter in a Unicode text costs that letter only. Chinese in its own older form was never read.
  assert.equal(textOf(Buffer.concat([Buffer.from("李丽：下周五"), Buffer.from([0xe5])])), "李丽：下周五\ufffd");
  assert.ok(textOf(Buffer.from([0xc0, 0xee, 0xc0, 0xf6, 0xa3, 0xba, 0xcf, 0xc2, 0xd6, 0xdc])).includes("\ufffd"));
  assert.equal(textOf(Buffer.from("A sign that was lost before: \ufffd")), "A sign that was lost before: \ufffd");
  // A name in another alphabet inside an English text is lost, and no look-alike. So is a cut picture sign and the form of an old Mac.
  const inside = (...bytes: number[]) => textOf(Buffer.concat([Buffer.from("Kevin: My wife "), Buffer.from(bytes), Buffer.from(" and her father. We will come on Monday at nine to see the house.")]));
  for (const name of [[0xcd, 0xf5, 0xd0, 0xa1, 0xc3, 0xf7], [0xc0, 0xee], [0xc8, 0xe2, 0xe0, 0xed], [0xf0, 0x9f, 0x99], [0x49, 0xd5, 0x6c, 0x6c]]) assert.ok(inside(...name).includes("\ufffd") && !/[\u0080-\u024f\u2000-\u20ff]/.test(inside(...name)), inside(...name));
  assert.equal(textOf(Buffer.concat([Buffer.from("Peña said: Mu"), Buffer.from([0xf1]), Buffer.from("oz")])), "Peña said: Mu\ufffdoz");
  for (const text of ["Dana: “¿Qué?” she said", "Café at nine", "He said “no”’ then"]) assert.equal(textOf(old(text)), text);
});

test("hd-5: a file that is no text says so, and a text saved as Unicode is read", () => {
  const talk = "Dana: Can we see it on Friday?";
  for (const bytes of [Buffer.from(talk), Buffer.from(`\ufeff${talk}`), Buffer.from(`\ufeff${talk}`, "utf16le")]) assert.deepEqual(parseTranscriptText(textOf(bytes)).map((l) => [l.speaker, l.text]), [["Dana", "Can we see it on Friday?"]]);
  assert.equal(textOf(Buffer.from("李丽：下周五")), "李丽：下周五");
  assert.equal(textOf(Buffer.from("")), "");
  for (const file of [Buffer.from("%PDF-1.7\n%âãÏÓ"), Buffer.from([80, 75, 3, 4, 20, 0, 0, 0])]) assert.throws(() => textOf(file), { message: "This file could not be read. Ask for another copy." });
});

test("e53: a question that names the client has no words in front that name the client again", () => {
  assert.equal(askAboutNote("Dana Whitfield", "Which day is the walk-through with Dana?", true, "Ruth Avery"), "Which day is the walk-through with Dana?");
  assert.equal(askAboutNote("Dana Whitfield (yt)", "does Dana Whitfield's sister agree?", true), "Does Dana Whitfield's sister agree?");
  assert.equal(askAboutNote("Paula and Greg Sorrell", "What do Paula and Greg Sorrell pay now?", true), "What do Paula and Greg Sorrell pay now?");
  // Somebody else, a part of a couple, a client called like the User, and words that are no question alone.
  assert.equal(askAboutNote("Dana Whitfield", "Did Dana Smith call?", true), "A question about Dana: did Dana Smith call?");
  assert.equal(askAboutNote("Paula and Greg Sorrell", "Does Paula agree?", true), "A question about Paula and Greg Sorrell: does Paula agree?");
  assert.equal(askAboutNote("Dana Whitfield", "Does Dana want the loan?", true, "Dana Cole"), 'An open question about Dana: "Does Dana want the loan?" Do you know yet?');
  assert.equal(askAboutNote("Dana Whitfield", "Whether Dana agrees.", true), "A question about Dana: whether Dana agrees?");
});

/* ---------- Round 29, wave 6 ---------- */

test("f50: a question that names both of a couple needs no words in front that name them again", () => {
  const ask = (client: string, q: string, user = "Ruth Avery") => askAboutNote(client, q, true, user);
  assert.equal(ask("Carl and Joan Petersen", "When do Carl and Joan need to move, and do they need the house sold before they buy?"), "When do Carl and Joan need to move, and do they need the house sold before they buy?");
  assert.equal(ask("Harriet and Paul Lindgren (su)", "what size home do Harriet and Paul want?"), "What size home do Harriet and Paul want?");
  assert.equal(ask("Carl Petersen & Joan Miles", "Do Joan and Carl agree on the price?"), "Do Joan and Carl agree on the price?");
  // Only one of the two, somebody else of that name, and a family.
  assert.equal(ask("Carl and Joan Petersen", "Does Joan's mother agree?"), "A question about Carl and Joan Petersen: does Joan's mother agree?");
  assert.equal(ask("Carl and Joan Petersen", "Did Carl Webb and Joan call?"), "A question about Carl and Joan Petersen: did Carl Webb and Joan call?");
  assert.equal(ask("Mr. and Mrs. Vance", "Did Mr. Webb and Mrs. Lee call?"), "A question about Mr. and Mrs. Vance: did Mr. Webb and Mrs. Lee call?");
  assert.equal(ask("The Vance family", "Does the family want a yard?"), "A question about The Vance family: does the family want a yard?");
  assert.equal(ask("Carl and Joan Petersen", "Do Carl and Joan want the loan?", "Joan Cole"), 'An open question about Carl and Joan Petersen: "Do Carl and Joan want the loan?" Do you know yet?');
});
