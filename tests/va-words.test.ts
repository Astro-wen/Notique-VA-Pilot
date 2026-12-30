import test from "node:test";
import assert from "node:assert/strict";
import { profileNote, underTitles } from "@/components/dealNote";
import type { Fact } from "@/lib/types";
import { workNames } from "@/lib/server/checkin";
import { afterSwitch, dayLine, dayMissing, daysNamed, etaOf, guessedInSummary, guessedOnNote, isCarried, listWords, missedDay, movedDay, notesIn, openGaps, openListLabel, passingIn, proofOf, quotesFor, relativeDay, settlesAfter, shownOf, submittedLine, summaryIsOlder, tabTitle, tickedRows, titleFrom, toDo, wantedText, whyClosely, workName, isOneThing, isOrder } from "@/components/va/words";

const PRUITT =
  "Linda called me last night after dinner. She has a new client, Joan Pruitt, who wants a condo in Edmonds, two bedrooms and no stairs, up to $520,000. Joan can go out on Saturday, January 2. Linda wants me to make a list of four condos and send it to her by Monday. She also asked me to find out if the Harbor Pointe building allows small dogs.";

test("a long quote is cut to the sentence that carries the note", () => {
  assert.equal(proofOf(PRUITT, "Does the Harbor Pointe building allow small dogs?"), "... She also asked me to find out if the Harbor Pointe building allows small dogs.");
  assert.match(proofOf(PRUITT, "Joan can go out to see condos on Saturday, January 2.") ?? "", /Joan can go out on Saturday, January 2\./);
  assert.match(proofOf(PRUITT, "Four Edmonds condo options to be sent to Linda by Monday, December 28.") ?? "", /list of four condos/);
});

test("a sentence that only shares the client or the street with the note is left out", () => {
  const desmond = "Morgan told Desmond she will send him a net sheet by tonight. She asked me to pull the tax record for the house, today if I can. She will also book a cleaner for the January 12 open house. Desmond wants to know if the HOA allows a sign in the front yard.";
  // The screen says who the client is: his name is in every other sentence and proves nothing.
  const client = { own: ["Morgan Bailey", "Desmond Hale"], lines: [] };
  assert.equal(proofOf(desmond, "Morgan will send Desmond a net sheet by tonight, Thursday, December 24.", client), "Morgan told Desmond she will send him a net sheet by tonight. ...");
  assert.equal(proofOf(desmond, "Does the HOA allow a sign in the front yard of 1188 Lowell Blvd? Desmond asked.", client), "... Desmond wants to know if the HOA allows a sign in the front yard.");
  const astrid = "Astrid called back about the listing. They now want to list 318 Yarrow St at $479,000, not $489,000. They do not need the house cleaners any more, her sister will do the cleaning.";
  assert.equal(proofOf(astrid, "Astrid's sister will do the cleaning at 318 Yarrow St, so the Novaks no longer need house cleaners."), "... They do not need the house cleaners any more, her sister will do the cleaning.");
});

const HOLLIS =
  "Hollis called. They can stretch to 560 if the garage fits two cars. Cancel seeing the Pearl St place Jan 2, he did not like the photos. Please set up 3 showings for Saturday Jan 2 after 1pm instead. I told him I would confirm the times by New Year's Eve. I need the comps for the Pearl St place by tomorrow night anyway.";

test("the passage stands whole when no sentence clearly carries the note", () => {
  // N5: the sentence about the photos names the same place as the one that asks for the sales.
  assert.equal(proofOf(HOLLIS, "Morgan asked for the Pearl St place comparable sales by Friday, December 25."), null);
  assert.equal(proofOf(HOLLIS, "Morgan asked for three showings on Saturday, January 2 after 1 PM to replace the Pearl St viewing."), "... Please set up 3 showings for Saturday Jan 2 after 1pm instead. ...");
  // Two sentences carry a half each: one of them alone would hide the other.
  const lot = "We walked the lot first thing. The furnace is from 1998 and has to be replaced. Nobody had the keys to the shed. The windows on the north side leak when it rains.";
  assert.equal(proofOf(lot, "The furnace has to be replaced and the north windows leak when it rains hard."), null);
});

test("a second quote that proves nothing of the note is left out", () => {
  // M7: the sentence about the moving company shared only "send" with the note.
  const first = { quote: "I promised Harriet the repair cost comparables for 412 Marlowe St by Wednesday, December 30, so she has them when the inspection contingency ends on December 30. A plumber is walking the house on Wednesday, December 30 at noon." };
  const second = { quote: 'I will also send her the name of a good moving company, but I did not say when. She wants a three bedroom house with a fenced yard. Harriet said: "I need the numbers by Wednesday, December 30".' };
  const moved = "Morgan will send Harriet the repair cost comparables for 412 Marlowe St by Tuesday, January 5, before the inspection contingency ends.";
  assert.deepEqual(quotesFor([first, second], moved), [first]);
  assert.match(proofOf(first.quote, moved) ?? "", /^I promised Harriet the repair cost comparables/);
  const asked = moved.replace("Tuesday, January 5", "Wednesday, December 30");
  assert.deepEqual(quotesFor([first, second], asked), [first, second]);
  assert.equal(proofOf(second.quote, asked), '... Harriet said: "I need the numbers by Wednesday, December 30".');
  assert.deepEqual(quotesFor([second], moved), [second]);
});

test("a short form of a street or a title does not end a sentence", () => {
  const otto = "Otto wants the roof papers of 77 Quince Ct. The seller at 9 Alder Ave. He lives with Dr. Lee near Main St. They asked about lot No. 4 as well. The kitchen and the bathroom are to be renovated before he moves in.";
  assert.equal(proofOf(otto, "Otto will renovate the kitchen and bathroom."), "... The kitchen and the bathroom are to be renovated before he moves in.");
  assert.match(proofOf(otto, "The roof papers are with the seller.") ?? "", /^Otto wants .* as well\. \.\.\.$/);
});

test("a short quote stands whole, and so does one that shares nothing with the note", () => {
  assert.equal(proofOf("Send it Monday. Thanks. Bye.", "Send it Monday."), null);
  assert.equal(proofOf(PRUITT, "Xylophone."), null);
});

test("a ticket title from a note", () => {
  assert.equal(titleFrom("Morgan will send Ruth a pricing summary by Friday.", "Morgan"), "Send Ruth a pricing summary");
  assert.equal(titleFrom("Diane wants three recent sales near Tulsa St by tomorrow night, Thursday, December 24.", "Diane"), "Three recent sales near Tulsa St");
  // K9: a long one ends at a whole word.
  const long = "Morgan will send Otto the property tax record, the HOA rules, the utility costs and the last three sales near 77 Quince Ct for his kitchenrenovation budget and the bathroom.";
  assert.equal(titleFrom(long, "Morgan"), "Send Otto the property tax record, the HOA rules, the utility costs and the last three sales near 77 Quince Ct for his kitchenrenovation");
  assert.equal(titleFrom("Four Edmonds condo options to be sent to Linda by Monday, December 28.", "Linda"), "Four Edmonds condo options to be sent to Linda");
});

test("a line to check goes once its gap is filled", () => {
  const draft = "Hi [ADD: listing agent's name], the dues are [ADD: monthly HOA dues].";
  const gaps = ["The listing agent's name", "Monthly dues from the HOA", "Confirm the closing date (unverified)"];
  const other = "Find [ADD: prices of the four condos]. Ask [ADD: listing agent's name].";
  assert.deepEqual(openGaps(["The listing agent's name", "The four condos"], other.replace(/\[ADD: l[^\]]*\]/, "Pat"), { notes: notesIn(other), all: true }), ["The four condos"]);
  const first = { notes: notesIn(draft), all: true };
  assert.deepEqual(openGaps(gaps, draft, first), gaps);
  assert.deepEqual(openGaps(gaps, draft.replace(/\[ADD: l[^\]]*\]/, "Pat"), first), gaps.slice(1));
  assert.deepEqual(openGaps(gaps, "Hi Pat, the dues are $310.", first), gaps.slice(2));
  assert.deepEqual(openGaps(gaps, "Hi Pat, the dues are $310.", { notes: [], all: false }), gaps.slice(2));
  // What no note says stays to be checked, also when every bracket is filled in.
  const doubts = ["No note says “four-bedroom”. Check it.", "Is the photographer booked? Ask Ruth."];
  assert.deepEqual(openGaps(doubts, "Hi Pat, the dues are $310.", first), doubts);
  assert.deepEqual(openGaps(["Roof age"], "A draft with no notes.", { notes: [], all: true }), ["Roof age"]);
});

test("K8, N4: only the rows on the screen are counted as ticked", () => {
  const rows = [{ id: "roof" }, { id: "dogs" }];
  assert.deepEqual(tickedRows(["roof", "old-price", "old-yard"], rows), ["roof"]);
  assert.deepEqual(tickedRows(["old-price"], rows), []);
});

test("R6: a summary is older than a correction only when words were corrected", () => {
  const note = { statement: "The pre-approval is $485,000.", verdict: "pending" as const };
  assert.equal(summaryIsOlder([{ ...note, corrected_from: "The pre-approval is $480,000." }]), true);
  assert.equal(summaryIsOlder([{ ...note, corrected_from: note.statement }]), false);
  assert.equal(summaryIsOlder([{ ...note, corrected_from: "The pre-approval is $480,000.", summary_newer: true }]), false);
  assert.equal(summaryIsOlder([note]), false);
});

test("N2: a day more than 180 days away carries its year", () => {
  assert.equal(dayLine("2026-01-02", "2026-12-24"), "Fri, Jan 2, 2026");
  assert.equal(dayLine("2027-01-02", "2026-12-24"), "Sat, Jan 2");
  assert.equal(dayLine("2027-01-02", "2026-06-01"), "Sat, Jan 2, 2027");
  assert.equal(dayLine("2026-12-24", "2026-12-24"), "today");
});

test("N6, N7: another User keeps the place, and a link that leaves Today says where it goes", () => {
  assert.equal(afterSwitch("project", true), "tasks");
  assert.equal(afterSwitch("project", false), "projects");
  assert.equal(afterSwitch("event", false), "queue");
  assert.equal(afterSwitch("checkin", false), "checkin");
  assert.equal(openListLabel("tasks", "Morgan"), "Open Morgan's tickets");
});

test("R90: the words of a list go along to what is opened from it and back, and nowhere else", () => {
  const go = (was: string, next: string) => Object.entries(listWords(new URLSearchParams(was), new URLSearchParams(next))).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("&");
  const typed = "&agent=u1&find=juniper&list=suggested";
  const tickets = `view=tasks${typed}`;
  const ticket = "view=project&agent=u1&from=tasks&task=t1";
  assert.equal(go(tickets, ticket), "find=juniper&list=suggested");
  assert.equal(go(`${ticket}&find=juniper&list=suggested`, "view=preview&agent=u1&from=tasks"), "find=juniper&list=suggested");
  assert.equal(go(`view=preview&agent=u1&from=tasks&find=juniper`, ticket), "find=juniper");
  // A conversation opened from the ticket, and back.
  const talk = "view=event&agent=u1&from=ticket&project=p1&task=t1&via=tasks";
  assert.equal(go(`${ticket}&find=juniper`, talk), "find=juniper");
  assert.equal(go(`${talk}&find=juniper`, ticket), "find=juniper");
  assert.equal(go("view=projects&agent=u1&find=ali", "view=project&agent=u1&id=c1"), "find=ali");
  // The words of Tickets are not those of Clients.
  assert.equal(go(`${talk}&find=juniper`, "view=project&agent=u1&id=c1"), "");
  assert.equal(go(tickets, `view=projects&agent=u1`), "");
  // Opened from Today or from Conversations.
  assert.equal(go(tickets, "view=project&agent=u1&from=today"), "");
  assert.equal(go(tickets, "view=event&agent=u1"), "");
  // The section pressed, from a ticket and on the list itself, and another User chosen.
  assert.equal(go(`${ticket}&find=juniper&list=suggested`, "view=tasks&agent=u1"), "");
  assert.equal(go(tickets, "view=tasks&agent=u1"), "list=suggested");
  assert.equal(go(tickets, "view=tasks&agent=u2"), "list=suggested");
  assert.equal(go("view=projects&agent=u1&find=ali", "view=projects&agent=u1"), "");
  assert.equal(go("view=projects&agent=u1&find=ali", "view=project&agent=u2&id=c1"), "");
});

/* The conversation of Bettina Rowe, as Ivy checked it. */
const KIDS = { speaker: "Bettina", quote: "It is, I just got the kids down. So we talked it over and we do want to sell the house on Teller Street before we buy." };
const DOG = { speaker: "Bettina", quote: "Biscuit can go to my sister's, but she needs a day's notice. So no same day showings please." };
const PRICE = { speaker: "Bettina", quote: "Tom says five sixty. I'd be happy at five forty five if it goes fast. We wouldn't go under five thirty." };
const WRITING = { speaker: "Bettina", quote: "Yes please, Tom needs it in writing. Oh, and don't mention the sale to my neighbor Carla, she's a talker." };
const ROWE = { own: ["Morgan Bailey", "Bettina Rowe (ivy)"], lines: [KIDS, PRICE, DOG, WRITING].map((q) => ({ speaker: q.speaker, text: q.quote })) };

test("I7: the person note about a dog is clear only with the line that names the dog", () => {
  const statement = "Bettina Rowe: seller of 6420 Teller Street; has young kids and a dog named Biscuit.";
  assert.equal(isCarried({ statement, evidence: [KIDS] }, ROWE), false);
  // The line was there and the screen left it out.
  assert.deepEqual(quotesFor([KIDS, DOG], statement), [KIDS, DOG]);
  assert.equal(isCarried({ statement, evidence: [KIDS, DOG] }, ROWE), true);
  // As it was written, the note also names Tom, and no line under it does.
  assert.equal(isCarried({ statement: statement.replace(";", " with Tom;"), evidence: [KIDS, DOG] }, ROWE), false);
});

test("I7: the line that says Tom needs it in writing stands under the note about Tom", () => {
  const statement = "Tom: co-seller who sets the asking price with Bettina and needs the prep checklist in writing.";
  assert.deepEqual(quotesFor([PRICE, WRITING], statement), [PRICE, WRITING]);
  assert.equal(isCarried({ statement, evidence: [PRICE, WRITING] }, ROWE), true);
  assert.equal(isCarried({ statement, evidence: [KIDS] }, ROWE), false);
  // "five sixty" is $560,000 said short (R32 of round thirty).
  assert.equal(isCarried({ statement: "Tom says the list price should be $560,000.", evidence: [PRICE] }, ROWE), true);
});

test("I7: a tour at 10 AM is clear only with the lines that say 10", () => {
  const statement = "Morgan will tour homes with Marcus on Saturday, January 9 at 10 AM.";
  const day = { speaker: "Morgan", quote: "Ok. Let's do a tour the Saturday after you're back. I'll have four or five homes picked for you a couple days before" };
  const ask = { speaker: "Marcus", quote: "Works. 10ish?" };
  const yes = { speaker: "Morgan", quote: "10 it is" };
  const context = { own: ["Morgan Bailey", "Marcus Tran (ivy)"], lines: [day, ask, yes].map((q) => ({ speaker: q.speaker, text: q.quote })) };
  assert.equal(isCarried({ statement, evidence: [day] }, context), false);
  assert.deepEqual(quotesFor([day, ask, yes], statement), [day, ask, yes]);
  assert.equal(isCarried({ statement, evidence: [day, ask, yes] }, context), true);
  assert.equal(isCarried({ statement, evidence: [{ speaker: "Marcus", quote: "Saturday, January 10. Works at 10 pm" }] }, context), false);
});

test("I7: amounts, times, names and places against a quote", () => {
  const context = { own: ["Morgan Bailey", "Hollis Grant"], lines: [{ speaker: "Hollis", text: "My sister Elena saw the Zuni house." }] };
  const clear = (statement: string, quote: string, speaker = "Hollis") => isCarried({ statement, evidence: [{ speaker, quote }] }, context);
  assert.equal(clear("The budget is $560,000.", "we can do 560k"), true);
  assert.equal(clear("The budget is $560,000.", "up to 560,000 dollars."), true);
  assert.equal(clear("The budget is $1,200,000.", "about 1.2 million"), true);
  assert.equal(clear("The budget is $560,000.", "we can do 540k"), false);
  assert.equal(clear("The inspection is at 4 PM.", "come after four"), true);
  assert.equal(clear("The inspection is at 4 PM.", "there are 4 windows to look at"), false);
  assert.equal(clear("The open house starts at noon.", "at 12 pm then"), true);
  assert.equal(clear("Elena will see the condo.", "she will see the condo"), false);
  assert.equal(clear("Elena will see the condo.", "I will see the condo", "Elena"), true);
  // A place and the first word of a sentence are no names. The client needs no quote.
  assert.equal(clear("Hollis wants the Zuni house on Quitman Street in Denver.", "I want that house"), true);
  assert.equal(clear("Parking for two cars is a must.", "we need two spots for the cars"), true);
});

test("I3: a note that still says tomorrow is not clear", () => {
  const quote = "I'll email her this morning. Her name is Paulette";
  const context = { own: ["Morgan Bailey", "Marcus Tran"], lines: [{ speaker: "Morgan", text: quote }] };
  assert.equal(isCarried({ statement: "Morgan will email Paulette, the listing agent, this morning.", evidence: [{ speaker: "Morgan", quote }] }, context), false);
  assert.equal(isCarried({ statement: "Morgan will email Paulette, the listing agent.", evidence: [{ speaker: "Morgan", quote }] }, context), true);
  assert.equal(relativeDay("Morgan will send recent sales by Monday, December 28 and a prep text tomorrow."), "tomorrow");
  for (const words of ["tonight", "Today", "this afternoon", "this evening", "yesterday", "next week", "this weekend", "next weekend"]) assert.equal(relativeDay(`She calls ${words}.`), words);
  assert.equal(relativeDay("She calls on Monday, December 28."), null);
});

test("I9: the finished work is named for what it is", () => {
  const names: [string, string][] = [
    ["Draft the pre-photo prep checklist text for Bettina", "Pre-photo prep checklist text for Bettina"],
    ["Prepare the listing agreement review sheet for 6420 Teller Street", "Listing agreement review sheet for 6420 Teller Street"],
    ["Look up the HOA fee", "HOA fee"],
    ["Send Caleb four homes in Arvada", "Four homes in Arvada"],
    ["Send the Mercers the list of three homes", "List of three homes"],
    ["Send the Mercers three homes near the park", "Three homes near the park"],
    ["Send the Zillow link to Dana", "Zillow link to Dana"],
    ["Photo captions", "Photo captions"],
    // Without the verb these would say something else.
    ["Find out whether the garage needs a permit", "Find out whether the garage needs a permit"],
    ["Compare the investor offer with a market listing", "Compare the investor offer with a market listing"],
    ["Check the seller disclosure is complete", "Check the seller disclosure is complete"],
    ["Ask the lender for the closing disclosure", "Ask the lender for the closing disclosure"],
  ];
  for (const [title, name] of names) assert.equal(workName(title), name);
});

test("I5: a ticket promised for today with an ETA of tomorrow goes by today", () => {
  const net = { status: "in_progress" as const, promised: "2026-12-24", eta: "2026-12-26T00:00:00Z" };
  assert.equal(missedDay(net, "America/Denver"), "2026-12-24");
  // 5 PM today in Denver is after midnight in UTC, and in time.
  assert.equal(missedDay({ ...net, eta: "2026-12-25T00:00:00Z" }, "America/Denver"), null);
  assert.equal(missedDay({ ...net, status: "delivered" }, "America/Denver"), null);
  assert.equal(missedDay({ ...net, eta: null }, "America/Denver"), null);
  // Given before the day changed, it neither counts nor misses anything, and the row says what the day is now.
  assert.deepEqual([etaOf({ ...net, eta_older: true }), etaOf(net), missedDay({ ...net, eta_older: true }, "America/Denver")], [null, net.eta, null]);
  assert.deepEqual([wantedText({ eta_older: true }, "Mon, Jan 4"), wantedText({ eta_older: true, is_request: true, day_kind: "before" }, "today"), wantedText({ eta_older: true }, "Mon, Dec 21", true)], ["Now promised for Mon, Jan 4", "Now needed before today", "Promised for Mon, Dec 21"]);
});

test("P5: declining the newer promise unticks the earlier one, and what the VA ticks stands", () => {
  assert.deepEqual(settlesAfter(["comps", "roof"], ["comps", "roof"], ["roof"]), ["roof"]);
  // Taken back: ticked again.
  assert.deepEqual(settlesAfter(["roof"], ["roof"], ["roof", "comps"]), ["roof", "comps"]);
  // Ticked by hand while the answer was on its way.
  assert.deepEqual(settlesAfter(["comps", "dogs"], ["comps"], []), ["dogs"]);
});

test("a suggested task is asked as one question in a check-in", () => {
  assert.equal(toDo("Request two years of HOA minutes from the management company."), "request two years of HOA minutes from the management company");
  assert.equal(toDo("Draft the offer terms sheet for 13207 NE 129th Pl"), "draft the offer terms sheet for 13207 NE 129th Pl");
  // A title that names no work is not bent into a question.
  assert.equal(toDo("HOA minutes"), null);
  assert.equal(toDo("Ask the lender for the closing disclosure"), null);
});

/* The passage under two notes of Bettina's texts, as the database holds it. */
const PHOTOS = "They have a dog named Biscuit and two kids, so showings only after 4 on weekdays. The photographer comes on Thursday, January 7, 10ish. Tom checked his calendar and said 10 it is.";
const NOTED = { own: ["Morgan Bailey", "Bettina Rowe"], lines: [{ speaker: "Note", text: PHOTOS }] };

test("I7: both sentences that prove the photos at 10 stand under the note", () => {
  const statement = "The photos are set for Thursday, January 7 at 10 AM, and Tom confirmed the time.";
  assert.equal(proofOf(PHOTOS, statement, NOTED), "... The photographer comes on Thursday, January 7, 10ish. Tom checked his calendar and said 10 it is.");
  assert.equal(isCarried({ statement, evidence: [{ speaker: "Note", quote: PHOTOS }] }, NOTED), true);
  // Without the sentence about Tom the note is not clear.
  assert.equal(isCarried({ statement, evidence: [{ speaker: "Note", quote: PHOTOS.replace(/ Tom checked.*/, "") }] }, NOTED), false);
});

test("I7: sentences apart from each other keep the dots between them, and the client's name brings in none", () => {
  const passage = "Astrid called about the house again this morning. The list price should be $479,000 for the house. She will water the plants. Her brother Nils agreed to 479,000 as well. Astrid has a cold.";
  const context = { own: ["Morgan Bailey", "Astrid Novak"], lines: [{ speaker: "Note", text: passage }] };
  assert.equal(proofOf(passage, "Astrid wants to list 318 Yarrow St at a list price of $479,000.", context), "... The list price should be $479,000 for the house. ... Her brother Nils agreed to 479,000 as well. ...");
});

test("I7: a long passage with no clear sentence is cut, and what is judged is what is shown", () => {
  const filler = "We talked for a while about the weather and the traffic on the way there. ".repeat(8);
  const passage = `${filler}The roof was done by Elena. ${filler}`;
  const context = { own: [], lines: [{ speaker: "Note", text: passage }] };
  const shown = shownOf(passage, "The neighbor is called Elena.", context);
  assert.ok(shown.length < 420 && shown.includes("The roof was done by Elena."), shown);
  assert.equal(shownOf("Send it Monday. Thanks.", "Send it Monday."), "Send it Monday. Thanks.");
});

test("P4: a date worked out from next weekend is not clear", () => {
  const quote = "Tom is the co-seller and wants everything in writing. Greta asked what list price Morgan will recommend to them for 57 Marlow Ct. Morgan did not know yet. Her sister Ida visits next weekend, so no showings then.";
  const context = { own: ["Morgan Bailey", "Greta Lind"], lines: [{ speaker: "Note", text: quote }] };
  const clear = (statement: string, q = quote) => isCarried({ statement, evidence: [{ speaker: "Note", quote: q }] }, context);
  assert.equal(clear("No showings the weekend of Saturday, December 26, because Greta's sister Ida visits."), false);
  assert.equal(clear("Ida: Greta's sister, visiting the weekend of Saturday, December 26."), false);
  assert.equal(clear("No showings while Greta's sister Ida visits."), true);
  assert.equal(clear("The walk through is on Tuesday, December 29.", "Let's do the walk through next Tuesday"), false);
  assert.equal(clear("The walk through is on Tuesday, December 29.", "Let's do the walk through Tuesday next door"), true);
});

test("va12j-2 (R20): a next Friday with no date beside it is no clear note, and the summary is named before Submit", () => {
  const quote = "We gave the buyers until next Friday at noon.";
  const clear = (statement: string) => isCarried({ statement, evidence: [{ speaker: "Paula", quote }] }, { own: ["Paula Reyes", "Phyllis Arden"], lines: [{ speaker: "Paula", text: quote }] });
  assert.equal(clear("Paula gave the buyers until next Friday at noon to answer."), false);
  assert.equal(clear("Paula gave the buyers until noon to answer."), true);
  for (const [statement, words] of [
    ["Next Friday the photos are taken.", "next Friday"],
    ["The photos are next Fri.", "next Fri"],
    ["Ida visits next weekend.", "next weekend"],
    ["Tomorrow the sign goes up.", "tomorrow"],
    ["The answer is due next Friday, January 8.", null],
    ["The answer is due next Friday at noon, January 8.", null],
    ["The answer is due next Friday at 12 p.m. (Jan 8).", null],
    ["The answer is due next Friday the 8th.", null],
    ["The answer is due January 8, next Friday.", null],
    ["Offers are due January 8. The photos are next Friday.", "next Friday"],
    ["The photos are next Friday, and offers are due January 20.", "next Friday"],
    ["The inspection is next Friday morning, January 8.", null],
    ["The walk through is next Friday from 10 to 12, January 8.", null],
    ["The walk through is next Friday 10-12, January 8.", null],
    ["The walk through is next Friday before noon, January 8.", null],
    ["The walk through is next Friday at 1 PM Pacific, January 8.", null],
    ["The walk through is next Friday at 12 Oak Street, January 8.", null],
    ["The closing is next Friday, which is January 8.", null],
    ["On January 8, which is next Friday, they sign.", null],
    ["The open house is next Saturday and Sunday, January 9 and 10.", null],
    ["The open house is next weekend, January 9 and 10.", null],
    ["The open house is the weekend of January 9 (next weekend).", null],
    // The date belongs to something else, or it is one of two days.
    ["The buyers answer next Friday. January 20 is the closing.", "next Friday"],
    ["The buyers answer next Friday and close Wednesday, January 20.", "next Friday"],
    ["The buyers answer next Friday and Monday, January 11.", "next Friday"],
    ["The buyers answer next Friday or January 8.", "next Friday"],
    ["The buyers can answer from next Friday until January 20.", "next Friday"],
    ["Next weekend they visit, and offers are due January 20.", "next weekend"],
    ["The closing is next month.", null],
    ["The Fridays next door are friendly.", null],
  ] as const) assert.equal(dayMissing(statement), words, statement);

  const summary = "Paula gave the buyers until next Friday at noon.";
  const question = { section: "questions", verdict: "approved", resolved_at: null, statement: "Is it Friday, January 1 or Friday, January 8?" } as Fact;
  assert.equal(passingIn(summary, []), "next Friday");
  assert.equal(passingIn(summary, [question]), null);
  for (const over of [{ verdict: "declined" }, { resolved_at: "2026-12-26T00:00:00Z" }, { section: "timeline" }, { statement: "Is it Tuesday, January 5 or Tuesday, January 12?" }]) assert.equal(passingIn(summary, [{ ...question, ...over } as Fact]), "next Friday");
  // Another word that only begins like the day is no question about it.
  for (const [day, words] of [["Monday", "How much money does Phyllis have, and what is the monthly fee?"], ["Sunday", "Does the sunroom have heat?"], ["Friday", "Can a friend see the home?"], ["Saturday", "Is Phyllis satisfied?"], ["Wednesday", "Where is the wedding?"]]) assert.equal(passingIn(`Phyllis signs next ${day}.`, [{ ...question, statement: words }]), `next ${day}`);
  const two = "The buyers answer next Friday. Phyllis signs next Monday.";
  assert.equal(passingIn(two, [question]), "next Monday");
  assert.equal(passingIn(two, [question, { ...question, statement: "Which Monday is it?" }]), null);
  assert.equal(passingIn("The inspection is next Friday morning, January 8.", []), null);
  assert.equal(passingIn("Today they met.", [question]), "today");
  assert.equal(passingIn("They met.", []), null);
});

test("R20 and R28 together: a next Friday that the talk settles needs no look, and the reasons use the same rules as the reading", () => {
  const statement = "Dana will come to the showing on Friday, January 8 at one.";
  const quote = "Next Friday at one?";
  const talk = (...texts: string[]) => ({ own: ["Nora Vance", "Dana Whitfield"], lines: texts.map((text) => ({ speaker: "Nora", text })), said: "2026-12-26" });
  const note = (over: Partial<Fact> = {}) => ({ section: "timeline" as const, subject: "Dana", statement, follow_up_date: null, suggested_task: null, ...over, evidence: [{ speaker: "Nora", quote }] });
  const settled = talk("Not this Friday, that's New Year's Day.", quote);
  assert.equal(isCarried(note(), settled), true);
  assert.equal(whyClosely(note(), settled, settled.said, [statement]), null);
  // The nearer day is not what the talk settled, nothing rules it out here, and here it is taken back.
  const reason = 'The quote says "next Friday" and no date.';
  for (const [n, context] of [[note({ statement: statement.replace("January 8", "January 1") }), settled], [note(), talk(quote)], [note(), talk("Not this Friday, that's New Year's Day.", quote, "Actually, Friday works after all.")]] as const) {
    assert.equal(isCarried(n, context), false);
    assert.equal(whyClosely(n, context, context.said, []), reason);
  }
  // The question that quotes the words is about that day too.
  assert.equal(passingIn("The showing is next Friday.", [{ section: "questions", verdict: "pending", resolved_at: null, statement: '"Next Friday at one": is that Friday, January 1 or Friday, January 8?' } as Fact]), null);
  // Who sets the condition was never said.
  const they = talk("They said they will pay the closing fees if the inspection is done this week.");
  const lender = { ...note({ section: "decisions", statement: "Puget Credit Union will pay the fees if the inspection is done this week." }), evidence: [{ speaker: "Nora", quote: "Puget Credit Union. " + they.lines[0].text }] };
  assert.equal(whyClosely(lender, they, they.said, []), 'The conversation says "they". Check who is meant.');
  assert.equal(whyClosely({ ...lender, statement: "The fees are paid if the inspection is done this week." }, they, they.said, []), null);
});

test("va12j-6 and rd-5 (R28): a note to look at closely says why wherever it can be told", () => {
  const said = "2026-12-26";
  const context = { own: ["Nora Vance", "Dana Whitfield"], lines: [{ speaker: "Dana", text: "I am moving from Tucson, my number is 206-555-0142." }, { speaker: "Nora", text: "Then Teri comes by." }] };
  const why = (statement: string, quotes: string[], over: Partial<Fact> = {}, notes = [statement]) =>
    whyClosely({ section: "people", subject: "Dana", statement, follow_up_date: null, suggested_task: null, ...over, evidence: quotes.map((quote) => ({ speaker: "Dana", quote })) }, context, said, notes);
  const MOVING = "I am moving from Tucson, my number is 206-555-0142.";
  assert.equal(why("Dana is moving from Tucson.", [MOVING]), "The phone number 206-555-0142 is not in these notes.");
  // It stands in this note or in another one, however it is written.
  assert.equal(why("Dana is moving from Tucson.", [MOVING], {}, ["Reach Dana at (206) 555-0142."]), null);
  assert.equal(why("Dana is moving from Tucson.", ["I am moving from Tucson."]), null);
  assert.equal(why("Dana is moving from Tucson.", [MOVING], { section: "timeline" }), null);
  const other = (statement: string, quote: string, over: Partial<Fact> = {}) => why(statement, [quote], { section: "timeline", ...over });
  assert.equal(other("The roofer comes on Thursday.", "He comes Thursday"), 'Write the date for "Thursday".');
  assert.equal(other("The roofer comes on Thursday.", "He comes Thursday", { follow_up_date: "2026-12-31" }), null);
  assert.equal(other("Ida works every Saturday and Sunday.", "Every Saturday and Sunday I work"), null);
  assert.equal(other("Ida works every Saturday and Sunday, and the roofer comes on Thursday.", "He comes Thursday"), 'Write the date for "Thursday".');
  assert.equal(other("The roofer comes on Wednesday, December 31.", "He comes Wednesday the 31st"), "The weekday and the date do not match.");
  assert.equal(other("Ida visits on Saturday, January 2.", "Ida visits next weekend"), 'The quote says "next weekend" and no date.');
  assert.equal(other("The inspection is next Friday morning, January 8.", "The inspection is next Friday morning, January 8."), null);
  assert.equal(other("The price is $489,000.", "The price is 498"), "The quote does not say $489,000.");
  assert.equal(other("The walk through is at 3:30 PM.", "The walk through is at 2"), "The quote does not say 3:30 PM.");
  assert.equal(other("The price is right, says Teri.", "The price is right"), "The quote does not name Teri.");
  assert.equal(why("The price of the lake house by the marina is $489,000.", ["The price is 498", "The lake house by the marina"], { section: "budget" }), "The quotes do not say $489,000.");
  assert.equal(other("They will list the home.", "We list it", { suggested_task: { title: "Book the photos", description: "For Thursday.", category: "Research", est_minutes: null } }), 'Write the date for "Thursday" on the ticket.');
  assert.equal(other("They will list the home.", "We list it"), null);
  assert.equal(other("Which Thursday does the roofer come?", "He comes Thursday", { section: "questions" }), null);
});

test("P5: after Submit the line says who really has the notes", () => {
  assert.equal(submittedLine("Morgan", "Lionel Park", 3, 0), "Morgan has the notes for Lionel Park.");
  assert.equal(submittedLine("Morgan", "Lionel Park", 3, 1), "Morgan has the notes for Lionel Park and your question.");
  assert.equal(submittedLine("Morgan", "Lionel Park", 3, 2), "Morgan has the notes for Lionel Park and your 2 questions.");
  assert.equal(submittedLine("Morgan", "Lionel Park", 0, 1), "Morgan has 1 note to look at.");
  assert.equal(submittedLine("Morgan", "Lionel Park", 0, 2), "Morgan has 2 notes to look at.");
  assert.equal(submittedLine("Morgan", "Lionel Park", 0, 0), "Submitted. No notes for Morgan.");
});

test("M6: the copied deal status has the real date and no brackets", () => {
  const day = new Date();
  const note = (section: string, tag: string, statement: string) => ({ section, tag, subject: "Morgan", statement, follow_up_date: null, follow_up_condition: null }) as Fact;
  const text = profileNote("Colleen Ward", [note("budget", "Financing", "About $88,000 is still owed."), note("next_steps", "User", "Morgan will meet Colleen at 1187 Fenton Street.")], { at: day.toISOString(), by: "Mateo Vargas" }, "America/Denver");
  const said = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", weekday: "short", month: "short", day: "numeric" }).format(day);
  assert.equal(text.split("\n")[1], `Verified by Mateo Vargas, ${said}`);
  assert.ok(text.includes("1. About $88,000 is still owed.") && text.includes("1. Morgan will meet Colleen"), text);
  assert.doesNotMatch(text, /[[\]]|Today/);
});

test("a property reads what the home is before what was thought of it, and a need the must haves first", () => {
  const note = (section: string, tag: string) => ({ section, tag, statement: tag, follow_up_date: null, follow_up_condition: null }) as Fact;
  const text = profileNote("Colleen Ward", [...["Ruled out", "Concern", "Disliked", "Liked", "Detail"].map((tag) => note("properties", tag)), ...["Nice to have", "Deal breaker", "Must have"].map((tag) => note("needs", tag))], null);
  const order = text.split("\n").filter((l) => /^\d/.test(l)).map((l) => l.replace(/^\d+\. /, ""));
  assert.deepEqual(order.filter((x) => /have|breaker/.test(x)), ["Must have", "Deal breaker", "Nice to have"]);
  assert.deepEqual(order.filter((x) => !/have|breaker/.test(x)), ["Detail", "Liked", "Disliked", "Concern", "Ruled out"]);
});

test("ev-ev2: the copied deal status says how firm a criterion is and which home a note is about", () => {
  const note = (section: string, tag: string | null, statement: string, over: Partial<Fact> = {}) => ({ section, tag, statement, subject: null, verdict: "approved", follow_up_date: null, follow_up_condition: null, ...over }) as Fact;
  const line = (f: Fact) => profileNote("Dana Whitfield", [f], null).split("\n").at(-1)?.slice(3);
  assert.equal(line(note("needs", "Deal breaker", "HOA dues over $450 a month.")), "Deal breaker: HOA dues over $450 a month.");
  assert.equal(line(note("needs", "Must have", "A garage is a must have.")), "A garage is a must have.");
  assert.equal(line(note("needs", null, "A quiet street.")), "A quiet street.");
  // The User put it in other words since, and the label was given to the old ones.
  assert.equal(line(note("needs", "Deal breaker", "Dues up to $500 are fine.", { confirmed_by_user: true, corrected_from: "HOA dues over $450 a month." })), "Dues up to $500 are fine.");
  const home = (tag: string, subject: string | null, statement: string, over: Partial<Fact> = {}) => line(note("properties", tag, statement, { subject, ...over }));
  assert.equal(home("Liked", "13207 NE 129th Pl", "Two floors and a fenced yard."), "13207 NE 129th Pl: Two floors and a fenced yard.");
  assert.equal(home("Ruled out", "7315 NE 182nd St", "Ruled out after the tour. The furnace room smelled of oil."), "7315 NE 182nd St: Ruled out after the tour. The furnace room smelled of oil.");
  assert.equal(home("Ruled out", "19120 112th Ave NE #B", "Three floors with the bedrooms on top."), "19120 112th Ave NE #B, ruled out: Three floors with the bedrooms on top.");
  assert.equal(home("Ruled out", null, "The one by the school."), "Ruled out: The one by the school.");
  assert.equal(home("Ruled out", "5 Oak St", "They would see it again.", { confirmed_by_user: true, corrected_from: "Too dark." }), "5 Oak St: They would see it again.");
  // A home that the sentence names is not said twice.
  assert.equal(home("Detail", "8 Birch Court", "Dana wants to see 8 Birch Court on Thursday."), "Dana wants to see 8 Birch Court on Thursday.");
  assert.equal(home("Detail", "412 Fir St, Shoreline", "412 Fir St in Shoreline is the house Harold is selling."), "412 Fir St in Shoreline is the house Harold is selling.");
  assert.equal(home("Detail", "12 Elm St", "It is cheaper than 412 Elm St."), "12 Elm St: It is cheaper than 412 Elm St.");
  assert.equal(home("Detail", "12 Elm St", "It is near 12 Elmwood Dr."), "12 Elm St: It is near 12 Elmwood Dr.");
  // Another section keeps its sentence as it is.
  assert.equal(line(note("people", "Pays", "She pays half.", { subject: "Elena" })), "She pays half.");
});

test("ev-ev2: a condition in the copied deal status reads as on the screen", () => {
  const line = (follow_up_condition: string, follow_up_date: string | null = null) => /\(.*\)$/.exec(profileNote("Dana Whitfield", [{ section: "next_steps", tag: "Other", subject: "Rachel", statement: "Rachel will reissue the letter.", follow_up_date, follow_up_condition } as Fact], null))?.[0];
  assert.equal(line("once the gift is documented"), "(follow up when the gift is documented)");
  assert.equal(line("the garage is permitted"), "(follow up when the garage is permitted)");
  assert.equal(line("as soon as the buyers answer"), "(follow up as soon as the buyers answer)");
  assert.equal(line("depends on the condo in Edmonds"), "(depends on the condo in Edmonds)");
  assert.equal(line("before the photos", "2026-12-30"), "(follow up on Wed, Dec 30, 2026, or sooner before the photos)");
});

test("M1: the browser tab says how many messages wait, and nothing when none does", () => {
  assert.deepEqual([tabTitle(0), tabTitle(1), tabTitle(19)], ["Notique", "(1) Notique", "(19) Notique"]);
});

test("A: the day line of a ticket says what kind of day it is, in the words of Today", () => {
  const shoot = { day_kind: "for", day_time: "10 AM", is_request: false } as const;
  assert.deepEqual([wantedText(shoot, "Thu, Jan 7"), wantedText({ ...shoot, day_time: null }, "today"), wantedText(shoot, "Mon, Dec 21", true)], ["For Thu, Jan 7 at 10 AM", "For today", "Was for Mon, Dec 21 at 10 AM"]);
  const sunday = { day_kind: "before", day_time: null } as const;
  assert.deepEqual([false, true].map((is_request) => wantedText({ ...sunday, is_request }, "Sun, Dec 27")), ["Promised before Sun, Dec 27", "Needed before Sun, Dec 27"]);
  assert.deepEqual([false, true].map((is_request) => wantedText({ day_kind: "by", is_request }, "Wed, Dec 30")), ["Promised for Wed, Dec 30", "Needed by Wed, Dec 30"]);
  assert.equal(wantedText({}, "Wed, Dec 30"), "Promised for Wed, Dec 30");
});

test("A7: the days a note names are offered when it has none", () => {
  const days = (text: string) => daysNamed(text, "2026-12-24");
  assert.deepEqual(days("Morgan will meet Colleen at 1187 Fenton Street on Sunday, December 27 at 1 PM."), ["2026-12-27"]);
  assert.deepEqual(days("Morgan will call the photographer about Thursday, January 7, 10ish, or Tue, Dec 29."), ["2027-01-07", "2026-12-29"]);
  assert.deepEqual(days("Morgan will send it by December 29 or December 30. December 29 is better."), ["2026-12-29", "2026-12-30"]);
  assert.deepEqual(days("Morgan will send the letter next week, before Sunday."), []);
  // The weekday does not fit the date, so nobody can tell which one is meant.
  assert.deepEqual(days("Morgan will meet Colleen on Sunday, December 28."), []);
});

test("A: the copied deal status says a day the way the client card does", () => {
  const note = (day_kind: "by" | "before" | "for", day: string, day_time: string | null = null) => ({ section: "next_steps", tag: "User", subject: "Morgan", statement: "Morgan will book the photographer.", follow_up_date: day, follow_up_condition: null, day_kind, day_time }) as Fact;
  const told = { ...note("by", "2026-12-30"), section: "budget", tag: null, statement: "The house is asking $785,000.", follow_up_date: null, answer: { text: "Use 785.", question: "Do I use 785?", at: "2026-12-24T09:00:00Z" } } as Fact;
  assert.match(profileNote("Greta Lind", [told], null, undefined, "Morgan"), /1\. The house is asking \$785,000\. Do I use 785\? Morgan answered: Use 785\.$/);
  const text = profileNote("Greta Lind", [note("for", "2027-01-07", "10 AM"), note("before", "2026-12-27"), note("by", "2026-12-30")], null);
  assert.deepEqual(text.match(/\(.*\)/g), ["(for Thu, Jan 7 at 10 AM)", "(due before Sun, Dec 27, 2026)", "(due Wed, Dec 30, 2026)"]);
});

test("notes stand under their property once, whatever its capitals, and under Other without one", () => {
  const note = (id: string, subject: string | null) => ({ id, subject }) as Fact;
  const blocks = underTitles([note("a", "12 Elm St"), note("b", null), note("c", "12 ELM ST "), note("d", " ")], (f) => f.subject);
  assert.deepEqual(blocks.map((b) => [b.title, b.rows.map((f) => f.id)]), [["12 Elm St", ["a", "c"]], ["Other", ["b", "d"]]]);
  // Said in lower case in the note, it is a heading here.
  assert.deepEqual(underTitles([note("a", "house on Juniper Way"), note("b", "House on Juniper Way"), note("c", "412 Fir St")], (f) => f.subject).map((b) => [b.title, b.rows.length]), [["House on Juniper Way", 2], ["412 Fir St", 1]]);
});

test("c15: a line that asks to confirm something stays when another gap that shares a word with it is filled", () => {
  const draft = "The offer is $512,000 with a closing on February 26. Deposit: [ADD: deposit amount in the offer]. Conditions: [ADD: conditions of the offer].";
  const lines = ["Fill in the deposit and the conditions of the offer.", "Confirm the offer price of $512,000 and the February 26 closing date against the offer paperwork before the draft goes out."];
  const first = { notes: notesIn(draft), all: true };
  const one = draft.replace(/\[ADD: d[^\]]*\]/, "$10,000");
  const filled = one.replace(/\[ADD: c[^\]]*\]/, "inspection");
  assert.deepEqual([openGaps(lines, draft, first), openGaps(lines, one, first), openGaps(lines, filled, first)], [lines, lines, [lines[1]]]);
  assert.deepEqual(openGaps(["Check the offer for a home warranty."], filled, first), ["Check the offer for a home warranty."]);
  // What it asks about was itself filled in, and it speaks of nothing else.
  const name = "Hi [ADD: listing agent's name].";
  assert.deepEqual(openGaps(["Confirm the listing agent's name"], "Hi Pat.", { notes: notesIn(name), all: true }), []);
  assert.deepEqual(openGaps(["Confirm the listing agent's name and phone"], "Hi Pat.", { notes: notesIn(name), all: true }), ["Confirm the listing agent's name and phone"]);
});

test("e14: an order is told from the name of a thing", () => {
  for (const name of ["Find out whether the roof was replaced", "Write to the landlord about the lease end", "Draft the prep list", "Look up the taxes", "Text the landlord", "Email Kim three homes for sale", "Set up the lockbox", "List three painters", "Follow up with the lender"]) assert.ok(isOrder(name), name);
  for (const name of ["List of three photographers", "Text to Walt about schools", "Email to the listing agent", "Call sheet for Nora", "Follow up text to each visitor", "Request to a stager", "Estimate from the roofer", "Draft net sheet for 12 Alder Ct", "Two stagers near Juniper Lane", "HOA dues"]) assert.ok(!isOrder(name), name);
});

/* ---------- Round 29, wave 6 ---------- */

test("f18: a name that is no thing gives way to the title of the request", () => {
  // The panel keeps the whole title where the name would say something else.
  for (const title of ["Write the seller a note about 118 Fern St", "Send the lender the approval letter", "Write the buyers a thank you note", "Get hold of the listing agent", "Book the photographer for January 12 at 10 and send me his name", "Pull the HOA documents for 31 Alder Court and summarize the pet rules and dues"]) assert.equal(workName(title), title);
  assert.deepEqual([workName("Send the lender list to Dana"), workName("Draft the seller net sheet"), workName("Write the listing text and flyer")], ["Lender list to Dana", "Seller net sheet", "Listing text and flyer"]);
  const yes = (name: string, title = "Find photographers") => assert.equal(isOneThing(name, title), true, name);
  const no = (name: string, title = "Find photographers") => assert.equal(isOneThing(name, title), false, name);
  yes("List of three photographers");
  yes("HOA review for 31 Alder Court");
  yes("Email to the sellers");
  yes("HOA address");
  yes("Homes list");
  yes("Lease analysis");
  yes("Net sheet for 88 Juniper Ct. at two prices");
  yes("Listing text for 5 Bay Rd", "Draft the listing text for 5 Bay Rd");
  // Files that were saved with such a name before.
  no("Seller a note about 118 Fern St");
  no("Lender the approval letter");
  no("Hold of the listing agent");
  no("Photographer for January 12 at 10 and send me his name");
  // Several, whatever stands behind them.
  no("HOA documents for 31 Alder Court");
  no("Three exterior painters near 52 Mill Road");
  no("Comparable sales");
  no("Moving companies serving Lakewood");
  no("Property taxes and garage permit for the bungalow");
  // Cut at its limit.
  no("Two pages on the garden of the house in Arvada, on the path that leads to the back gate and on the ol".slice(4).padEnd(100, "d"));
  // Booked or ordered, and nothing that is ready in Notique.
  no("Cleaner before the photos", "Book a cleaner before the photos");
  no("HOA fee", "Look up the HOA fee");
  yes("HOA fee", "What are the dues at Alder Court?");
});

/* ---------- Round 29, the last repair ---------- */

test("g29: a second order behind the thing, and a person who is to be told something, are no name of a thing", () => {
  const names = (file: string, title: string) => workNames([{ name: `${file}.txt`, kind: "deliverable", status: "delivered", created_at: "2026-12-26" }] as never, title);
  // Such a title is kept whole by the panel, and a file that was saved with the rest of it gives way to the title as well.
  for (const [title, saved] of [
    ["Update Dana on the inspection", "Dana on the inspection"],
    ["Update Dana and Joe about the photos", "Dana and Joe about the photos"],
    ["Update Mrs. Lee", "Mrs. Lee"],
    ["Update the seller on the inspection", "Seller on the inspection"],
    ["Write a letter to the seller and mail it", "Letter to the seller and mail it"],
    ["Write a welcome letter, then mail it", "Welcome letter, then mail it"],
    ["Draft the letter to Nora and email her", "Letter to Nora and email her"],
    ["Draft the letter to Nora and then text Joe", "Letter to Nora and then text Joe"],
    ["Prepare the sign for the yard and print two copies", "Sign for the yard and print two copies"],
    ["Prepare the letter for the lender and post it", "Letter for the lender and post it"],
    ["Prepare the letter for the lender and call", "Letter for the lender and call"],
  ]) assert.deepEqual([workName(title), names(title, title), names(saved, title)], [title, [""], [""]], title);
  for (const title of ["Remind Dana of the visit", "Tell Dana about the visit", "Ask Dana for the keys", "Thank Dana for the tour", "Email Dana about the visit", "Text Dana the address", "Call Dana about the keys", "Text the photographer for 14 Birch Court", "Tell the neighbors when it is"]) assert.deepEqual(names(title, title), [""], title);
  assert.deepEqual(names("Thank Dana for the tour", "Write to Dana"), [""]);
  assert.deepEqual(names("Text to the photographer", "Text the photographer for 14 Birch Court"), [""]);
  // What is updated, and a text that is one, are things.
  for (const [title, name] of [
    ["Update the listing price", "Listing price"],
    ["Update the listing text for 5 Bay Rd", "Listing text for 5 Bay Rd"],
    ["Update Dana's net sheet", "Dana's net sheet"],
    ["Draft a thank you note to Dana", "Thank you note to Dana"],
    ["Draft the text to Walt about schools", "Text to Walt about schools"],
    ["Write a letter to the seller", "Letter to the seller"],
    ["Prepare the call sheet for Nora", "Call sheet for Nora"],
  ]) assert.deepEqual([workName(title), names(name, title)], [name, [name]], title);
  // The file of an email and a text is still named after them.
  assert.equal(workName("Draft an email and text to the sellers"), "Email and text to the sellers");
  assert.deepEqual(names("List of three photographers", "Find photographers"), ["List of three photographers"]);
});

/* The third repair round of round thirty. The words are of the conversations its walks and reviews were made with. */
const talk = (own: [string, string], ...lines: [string, string][]) => ({ own, lines: lines.map(([speaker, text]) => ({ speaker, text })), said: "2026-12-26" });
type Said = { speaker: string; quote: string };
const reasonOf = (statement: string, evidence: Said[], context: Parameters<typeof whyClosely>[1], over: Partial<Fact> = {}) =>
  whyClosely({ section: "timeline", subject: null, statement, follow_up_date: null, suggested_task: null, ...over, evidence }, context, "2026-12-26", [statement]);

test("va13j-1 and hd3-7 (R32): an amount said short is said", () => {
  const amount = (statement: string, quote: string, more = "The list price was $575,000.") => reasonOf(statement, [{ speaker: "Leonard", quote }], talk(["Harriet Sloane", "Leonard Buckley"], ["Leonard", quote], ["Harriet", more]));
  for (const [statement, quote] of [
    ["The price is $562,000.", "562. Well, Dottie will ask why."],
    ["The price is $562,000.", "Make it 562k then"],
    ["The top is $1,200,000.", "Up to 1.2 million, no more"],
    ["The top is $1.2 million.", "Up to 1.2 million, no more"],
    ["The list price is $560,000.", "Tom says five sixty for the house"],
    ["The asking price is $615,000, and the shed stays.", "We ask 615,000 for it"],
  ]) assert.equal(amount(statement, quote), null, statement);
  // One that the quote does not say still gets its line, with no comma behind the amount.
  assert.equal(amount("The asking price is $615,000, and the shed stays.", "The shed stays, whatever we ask"), "The quote does not say $615,000.");
  assert.equal(amount("The price is $489,000.", "The price is 498"), "The quote does not say $489,000.");
  assert.equal(amount("The price is $562,000.", "I live at 562 Juniper Court"), "The quote does not say $562,000.");
  assert.equal(amount("The price is $562,000.", "It was 5.62 percent"), "The quote does not say $562,000.");
});

test("va13j-6 (R32): a next Friday about something else is no reason, and what is not on the screen is not spoken of", () => {
  const mason: Said = { speaker: "Adele", quote: "I know a mason. He fixed mine two winters ago. I'll email you his name and phone number, and you can call him yourself." };
  const before: Said = { speaker: "Adele", quote: "You'll have it before that. The buyers get until next Friday at five to answer about the furnace." };
  const context = talk(["Adele Marsh", "Marian Foss"], ["Adele", mason.quote], ["Marian", "Can I have it before Monday?"], ["Adele", before.quote]);
  const statement = "Adele will email Marian the name and phone number of the mason before Monday, December 28.";
  assert.equal(reasonOf(statement, [mason, before], context), null);
  // About that Friday the line stays.
  assert.equal(reasonOf("The buyers answer about the furnace by Friday, January 8 at 5 PM.", [before], context), 'The quote says "next Friday" and no date.');
});

test("hd3-1, rc3-2 and va23j-6 (R32): a name is read and written whole", () => {
  const context = talk(["Peggy Lane", "Marian Foss"], ["Peggy", "I will call them on Monday."], ["Marian", "Thanks."]);
  const line = (name: string, quote = "I will call them on Monday.", rest = "will call back.") => reasonOf(`The User heard that ${name} ${rest}`, [{ speaker: "Peggy", quote }], context);
  for (const name of ["Siobhan O'Brien", "Siobhan O’Brien", "Rosa D'Amico", "Pat O'Donnell", "Kim O'Dell", "Marc L'Heureux", "Kimo Ka'auwai", "Íñigo Muñoz", "José Núñez-O'Brien", "Valley Crest Credit Union"]) {
    assert.equal(line(name), `The quote does not name ${name}.`);
    assert.equal(line(name, `I will call ${name} on Monday.`), null, name);
  }
  // Typed with the other apostrophe or without accents it is the same name.
  assert.equal(line("Siobhan O'Brien", "Siobhan O’Brien calls"), null);
  assert.equal(line("José Núñez", "Jose Nunez calls"), null);
  // Whose it is belongs to no name, and neither does the next sentence.
  assert.equal(line("Karen's", undefined, "sister calls."), "The quote does not name Karen.");
  assert.equal(line("Karen’s", "Karen's sister calls", "sister calls."), null);
  assert.equal(reasonOf("They like Victor. She calls back.", [{ speaker: "Peggy", quote: "They like him." }], context), "The quote does not name Victor.");
  // The client is known whatever the name is made of.
  const obrien = talk(["Peggy Lane", "Siobhan O'Brien"], ["Siobhan", "I want a garage."]);
  assert.equal(reasonOf("What Siobhan O'Brien wants is a garage.", [{ speaker: "Peggy", quote: "a garage" }], obrien), null);
  assert.equal(reasonOf("What O’Brien wants is a garage.", [{ speaker: "Peggy", quote: "a garage" }], obrien), null);
});

test("va23j-1 (R32): who speaks is named, and we is both of them", () => {
  const WE: Said = { speaker: "Tom", quote: "No. $600,000 is our limit on that one. We're approved for more." };
  const MINE: Said = { speaker: "Tom", quote: "No. $600,000 is my limit on that one." };
  const context = talk(["Diane Marsh", "Tom Hadley"], ["Tom", "Karen and I liked it."], ["Tom", WE.quote], ["Karen", "I liked the yard."]);
  const statement = "Tom and Karen's limit is $600,000.";
  assert.equal(reasonOf(statement, [WE], context), null);
  assert.equal(reasonOf("Karen liked the yard.", [{ speaker: "Karen", quote: "I liked the yard." }], context), null);
  // A speaker the VA gave the name to.
  assert.equal(reasonOf("What Karen liked is the yard.", [{ speaker: "Speaker C", quote: "I liked the yard." }], { ...context, names: { "Speaker C": "Karen Hadley" } }), null);
  // Without a we, or about somebody who does not decide with the client, it is still said.
  assert.equal(reasonOf(statement, [MINE], context), "The quote does not name Karen.");
  assert.equal(reasonOf("The limit that Anita knows is $600,000.", [WE], context), "The quote does not name Anita.");
  // The wrong note about the lender keeps its mark, for the "they" it was made from.
  const THEY: Said = { speaker: "Diane", quote: "Then we stay at $600,000. They said they'll take it if we get the inspection done this week." };
  const lender = talk(["Diane Marsh", "Tom Hadley"], ["Tom", "Valley Crest Credit Union, up to $640,000."], ["Diane", "The sellers called me back."], ["Tom", "And?"], ["Diane", THEY.quote]);
  const wrong = "Valley Crest Credit Union will take $600,000 if the inspection is done this week.";
  assert.equal(reasonOf(wrong, [THEY], lender), 'The conversation says "they". Check who is meant.');
  assert.equal(isCarried({ statement: wrong, evidence: [{ speaker: "Tom", quote: lender.lines[0].text }, THEY] }, lender), false);
});

test("rc3-3 (R32): a day with its date beside it is not asked for", () => {
  for (const [text, words] of [
    ["The call is tonight, Thursday, December 24.", null],
    ["The papers go out tomorrow, Friday, December 25.", null],
    ["The papers go out tomorrow (Friday, December 25) at noon.", null],
    ["The open house is this weekend, January 2 and 3.", null],
    ["The papers go out on December 25, tomorrow.", null],
    ["The papers go out tomorrow.", "tomorrow"],
    // The date is of another thing.
    ["The papers go out tomorrow and they close on January 20.", "tomorrow"],
    ["Tonight, Thursday, December 24 is the call, and the papers go out tomorrow.", "tomorrow"],
    ["They meet on December 20, tomorrow they decide.", "tomorrow"],
  ] as const) {
    assert.equal(dayMissing(text), words, text);
    assert.equal(passingIn(text, []), words, text);
  }
  const context = talk(["Diane Marsh", "Tom Hadley"], ["Diane", "I will call you tonight."]);
  const quote = { speaker: "Diane", quote: "I will call you tonight." };
  assert.equal(reasonOf("Diane will call Tom tonight, Thursday, Dec 24.", [quote], context), null);
  assert.equal(reasonOf("Diane will call Tom tonight.", [quote], context), 'Write the day in place of "tonight".');
});

test("rd3-6: several phone numbers are not in these notes", () => {
  const quote = "Call me at 206-555-0142 or 206-555-0190.";
  assert.equal(reasonOf("Dana can be called.", [{ speaker: "Dana", quote }], talk(["Nora Vance", "Dana Whitfield"], ["Dana", quote]), { section: "people", subject: "Dana" }), "The phone numbers 206-555-0142 and 206-555-0190 are not in these notes.");
});

test("va13j-5 and ev3-3 (R32): he and she are no guess about somebody who speaks in the quote or is named there", () => {
  const guess = (statement: string, evidence: Said[], context: Parameters<typeof whyClosely>[1], subject: string | null = null) => guessedOnNote({ statement, subject, evidence }, context);
  const OWES: Said = { speaker: "Leonard", quote: "Close to 205,000, I think." };
  const context = talk(["Harriet Sloane", "Leonard Buckley"], ["Leonard", OWES.quote], ["Harriet", "I will send you the terms, so you can read them."], ["Harriet", "My mason is Curtis Bell."]);
  assert.deepEqual(guess("Leonard thinks he still owes close to $205,000.", [OWES], context), []);
  assert.deepEqual(guess("Walter's cell is 425-555-0147, his old number is gone.", [{ speaker: "Speaker B", quote: "My cell is 425-555-0147, the old one is gone." }], { ...context, names: { "Speaker B": "Walter Dunn" } }), []);
  assert.deepEqual(guess("Curtis Bell brings his own ladder.", [{ speaker: "Harriet", quote: "Curtis Bell brings a ladder." }], context), []);
  // Nobody is named, so it cannot be told who is meant.
  assert.deepEqual(guess("The mason brings his own ladder.", [{ speaker: "Harriet", quote: "The mason brings a ladder." }], context), []);
  // Somebody else is meant, and nobody said it.
  assert.deepEqual(guess("Harriet will send Leonard the terms so he can read them.", [{ speaker: "Harriet", quote: "I will send you the terms, so you can read them." }], context, "Harriet"), ["he"]);
  assert.deepEqual(guess("Curtis Bell brings his own ladder.", [{ speaker: "Harriet", quote: "The mason brings a ladder." }], context), ["his"]);
  // The summary: who speaks in the conversation is known, and with no name it is about the client.
  assert.deepEqual(guessedInSummary("Leonard is moving to his cabin. He sells in May.", context), []);
  assert.deepEqual(guessedInSummary("He sells in May.", context), []);
  assert.deepEqual(guessedInSummary("Leonard Buckley and his wife Dottie want to list in March. He thinks they owe $205,000.", context), []);
  assert.deepEqual(guessedInSummary("Leonard sells in May. Curtis Bell is the mason, and he comes in May.", context), ["he"]);
});

test("eu3-F4: a new day in the sentence takes the follow up with it, and only then", () => {
  const said = "2026-12-24";
  const was = "Harriet has the home inspection set for Wednesday, January 6 at 10 AM.";
  const moved = (after: string, kept: string | null = "2027-01-06", before = was) => movedDay(before, after, kept, said);
  assert.equal(moved(was.replace("Wednesday, January 6", "Friday, January 8")), "2027-01-08");
  assert.equal(moved("Harriet has the home inspection set for Jan 8 at 10 AM."), "2027-01-08");
  // The same day, no day, two days, a day that is over, no day kept, and one kept for something else.
  assert.equal(moved(was.replace("10 AM", "11 AM")), null);
  assert.equal(moved("Harriet has the home inspection."), null);
  assert.equal(moved(was.replace("Wednesday, January 6", "January 8 or January 9")), null);
  assert.equal(moved(was.replace("Wednesday, January 6", "Tuesday, December 22")), null);
  assert.equal(moved(was.replace("Wednesday, January 6", "Friday, January 8"), null), null);
  assert.equal(moved(was.replace("Wednesday, January 6", "Friday, January 8"), "2027-01-04"), null);
  // The day it had is still named.
  assert.equal(moved("The home inspection moved from January 6 to January 8."), null);
});

/* What the person who tried to break the third repair round got through. */
test("va13j-1 (R32), again: a number that counts something else is no price, and one that is read in part silences no other", () => {
  const amount = (value: string, quote: string, more = "Thanks.") => {
    const context = talk(["Harriet Sloane", "Leonard Buckley"], ["Leonard", quote], ["Harriet", more]);
    const statement = `The price is ${value}.`;
    return [isCarried({ statement, evidence: [{ speaker: "Leonard", quote }] }, context), reasonOf(statement, [{ speaker: "Leonard", quote }], context)];
  };
  for (const [value, quote, more] of [
    ["$840,000", "It has two and a half baths, and we ask 480,000 for it."],
    ["$250,000", "It has two and a half baths."],
    ["$650,000", "They need two and a half weeks. The offer is 605,000."],
    ["$840,000", "It sits on one and a quarter acres. We ask 480,000."],
    ["$840,000", "We ask 480,000, a mil less than next door."],
    ["$530,000", "Come at five thirty. The offer is 503,000."],
    ["$530,000", "The answer is due by five thirty."],
    ["$1,800,000", "It has 1,800 square feet and we ask 1,080,000."],
    ["$1,200,000", "It has 1.2 acres."],
    ["$450,000", "The dues are $450 a month and we ask 405,000."],
    ["$450,000", "The dues are four fifty a month."],
    ["$620,000", "The inspection costs $620."],
    ["$555,000", "Call 206-555-0142. We ask 505,000."],
    ["$512,000", "It is unit 512."],
    ["$2,500,000", "We pay two point five percent."],
    ["$650,000", "The rate is six and a half."],
    ["$20,000", "Give us twenty days.", "The roof is 20,000."],
  ]) assert.deepEqual(amount(value, quote, more), [false, `The quote does not say ${value}.`], quote);
  for (const [value, quote, more] of [
    ["$925,000", "He thinks more like 9 and a quarter."],
    ["$500,000", "Half a million is the top."],
    ["$1,500,000", "A million and a half, tops."],
    ["$2,500,000", "Two and a half million."],
    ["$1,200,000", "1.2 mil and no more"],
    ["$530,000", "List it at five thirty."],
    ["$530,000", "We wouldn't go under five thirty."],
    ["$545,000", "I'd be happy at five forty five if it goes fast."],
    ["$140,000", "About 140, I think."],
    ["$760,000", "The neighbors got 760 last summer"],
    ["$785,000", "Preapproved to 785 with Banner Bank"],
    ["$20,000", "Twenty, for the roof.", "It is 20,000."],
    ["$450", "The dues are 450 a month."],
  ]) assert.deepEqual(amount(value, quote, more), [true, null], quote);
  const hour = (statement: string, quote: string) => reasonOf(statement, [{ speaker: "Leonard", quote }], talk(["Harriet Sloane", "Leonard Buckley"], ["Leonard", quote], ["Harriet", "Thanks."]));
  assert.equal(hour("The tour is at 10:20 AM.", "I saw ten twenty dollar bills. The tour is at 9."), "The quote does not say 10:20 AM.");
  assert.equal(hour("The tour is at 10 AM.", "Lunch is a la carte. The tour is at 9."), "The quote does not say 10 AM.");
  assert.equal(hour("The tour is at 10:30 AM.", "Ten thirty works."), null);
});

test("rc4-1 (R65): no line says an amount is missing where the quote writes it with grand or as a range", () => {
  const amount = (statement: string, ...quotes: string[]) => {
    const context = talk(["Dana Whitlow", "Ruth Arden"], ...quotes.map((q): [string, string] => ["Ruth", q]), ["Dana", "Thanks, that helps."]);
    const evidence = quotes.map((quote) => ({ speaker: "Ruth", quote }));
    return [isCarried({ statement, evidence }, context), reasonOf(statement, evidence, context)];
  };
  // Silence only: the note is still decided by hand.
  for (const [statement, quote] of [
    ["The credit can be $5,000.", "The credit can be 5 grand, no more."],
    ["The credit can be $5,000.", "A 5-grand credit is fine."],
    ["Repairs cost $7,500.", "It was 7.5 grand."],
    ["The roof cost $5,000.", "It was 5 grand total for the roof."],
    ["The credit can be $5,000.", "I would give them 5 grand I think."],
    ["Ruth has $40,000 to put down.", "I have 40 grand to put down."],
    ["The range is $600,000 to $650,000.", "The range is $600-650k for the next one."],
    ["The range is $600,000 to $650,000.", "$600 to $650k"],
    ["The range is $1,000,000 to $2,000,000.", "1 to 2 million"],
    ["Ruth has $10,000 to $15,000 for it.", "10 to 15 grand"],
    ["Ruth has $10,000 to $15,000 for it.", "10-15k"],
    ["Ruth has $10,000 to $15,000 for it.", "Between 10 and 15 grand."],
  ]) assert.deepEqual(amount(statement, quote), [false, null], quote);
  // An amount that is truly not there keeps its line, also beside one that is.
  for (const [statement, quote, missing] of [
    ["The credit can be $6,000.", "The credit can be 5 grand, no more.", "$6,000"],
    ["The credit can be $50,000.", "5 grand, tops.", "$50,000"],
    ["The range is $600,000 to $660,000.", "The range is $600-650k.", "$660,000"],
    ["The range is $500,000 to $650,000.", "The range is $600-650k.", "$500,000"],
    ["The credit is $5,000 and the price $700,000.", "5 grand, and we ask 690,000.", "$700,000"],
    ["The credit can be $5,000.", "I live at 5 Grand Avenue.", "$5,000"],
    ["The credit can be $5,000.", "We have 5 grand pianos.", "$5,000"],
    ["The credit can be $5,000.", "Nobody spoke of a credit.", "$5,000"],
    ["The price is $10,000.", "Come on the 10 and bring 15 grand.", "$10,000"],
  ]) assert.deepEqual(amount(statement, quote), [false, `The quote does not say ${missing}.`], quote);
  // Another true reason is still told.
  assert.deepEqual(amount("Ruth pays $5,000 at 3 PM.", "5 grand, and I come at 2 PM."), [false, "The quote does not say 3 PM."]);
  // What was read before is read as before.
  for (const quote of ["Five grand, tops.", "5K, tops.", "$5k is fine."]) assert.deepEqual(amount("The credit can be $5,000.", quote), [true, null], quote);
  assert.deepEqual(amount("The range is $600,000 to $650,000.", "600-650k"), [true, null]);
});

test("va13j-6 (R32), again: a next Friday written as another weekday keeps its line", () => {
  const F = "The buyers get until next Friday at five to answer.";
  const line = (statement: string, quote: string, more = "Thanks.") => reasonOf(statement, [{ speaker: "Harriet", quote }], talk(["Harriet Sloane", "Leonard Buckley"], ["Harriet", quote], ["Leonard", more]));
  const wrong = "The buyers have until Thursday, January 7 at 5 PM to answer.";
  assert.equal(line(wrong, F), 'The quote says "next Friday" and no date.');
  assert.equal(line(wrong, F, "See you Thursday."), 'The quote says "next Friday" and no date.');
  assert.equal(line(wrong, `${F} See you tomorrow.`), 'The quote says "next Friday" and no date.');
  // The day of the note stands beside it.
  assert.equal(line("Harriet calls on Sunday, December 27.", `I call tomorrow. ${F}`), null);
  assert.equal(line("Harriet calls on Monday, December 28.", `I call on Monday. ${F}`), null);
  assert.equal(line("Harriet calls on Monday, December 28.", `I call on the 28th. ${F}`), null);
});

test("va23j-1 (R32), again: we is nobody who only comes along", () => {
  const line = (statement: string, speaker: string, quote: string, ...more: [string, string][]) => reasonOf(statement, [{ speaker, quote }], talk(["Harriet Sloane", "Leonard Buckley"], [speaker, quote], ...more, ["Harriet", "Thanks."]));
  const MEET = "Harriet will meet Leonard and Curtis at the house.";
  const missing = "The quote does not name Curtis.";
  assert.equal(line(MEET, "Harriet", "We will meet at the house."), missing);
  assert.equal(line(MEET, "Leonard", "We will meet you at the house.", ["Leonard", "Curtis Bell is the inspector."]), missing);
  assert.equal(line(MEET, "Leonard", "We will meet you at the house.", ["Leonard", "My inspector, Curtis, comes too."]), missing);
  assert.equal(line(MEET, "Harriet", "We will meet at the house.", ["Harriet", "I see Leonard and Curtis then."], ["Leonard", "Curtis is our roofer."]), missing);
  assert.equal(line("Curtis wants the furnace replaced.", "Leonard", "We want the furnace replaced.", ["Leonard", "Me and Curtis looked at the attic."]), missing);
  // The two who sell are still we, also when only the note names both.
  assert.equal(line("Leonard and Dottie want to sell.", "Leonard", "We want to sell."), null);
  assert.equal(line("Dottie wants to sell.", "Leonard", "We want to sell.", ["Leonard", "My wife Dottie met the inspector."]), null);
  assert.equal(line("Dottie wants to sell.", "Leonard", "We want to sell.", ["Leonard", "Dottie and I bought it in 1993."]), null);
});

test("eu3-F4, again: the day of another thing does not take the follow up with it", () => {
  const moved = (before: string, after: string, kept: string) => movedDay(before, after, kept, "2026-12-26");
  const sheet = "Harriet will send Marian a net sheet by Thursday, December 31.";
  assert.equal(moved(sheet, "Harriet will send Marian a net sheet for the closing on January 20.", "2026-12-31"), null);
  assert.equal(moved(sheet, "Harriet will send Marian a net sheet for the January 20 closing.", "2026-12-31"), null);
  assert.equal(moved(sheet, "Harriet will send Marian a net sheet by January 20 closing.", "2026-12-31"), null);
  assert.equal(moved("Harriet will call Leonard on December 28.", "Harriet will call Leonard about the lease that ends March 31.", "2026-12-28"), null);
  assert.equal(moved("January 6 is the tour.", "January 20 is the closing.", "2027-01-06"), null);
  assert.equal(moved(sheet, "Harriet will send Marian a net sheet by Monday, January 4 at noon.", "2026-12-31"), "2027-01-04");
  assert.equal(moved("On January 6 Tom calls.", "On January 8 Tom calls.", "2027-01-06"), "2027-01-08");
});
