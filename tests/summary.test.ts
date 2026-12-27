import assert from "node:assert/strict";
import { test } from "node:test";
import { profileNote } from "@/components/dealNote";
import { correctedAway } from "@/lib/client/amounts";
import { asNow, promiseParts, withOldDay } from "@/lib/client/promises";
import { inNoNote, staleIn, stillSays, summaryNow } from "@/lib/client/summary";
import { leavesIt } from "@/lib/server/lastTalk";
import type { Fact } from "@/lib/types";

const READ = "2026-12-25";
const note = (statement: string, more: Record<string, unknown> = {}) => ({ section: "decisions", statement, ai_statement: statement, verdict: "approved", changed_from: null, follow_up_date: null, follow_up_condition: null, ...more });

test("e3: only a certain yes leaves the note as it is", () => {
  const says = (statement: string, text: string, question: string | null = null, not_right?: string) => leavesIt({ section: "budget", statement, ai_statement: statement, verdict: "insufficient", verified_at: null, resolved_at: "x", answer: { text, question, not_right } });
  const TOP = "Top budget is $610,000.";
  for (const yes of ["Yes", "yes!", "Yep", "Yeah, that is right", "Correct.", "Right", "Right, 610", "That's right.", "That is correct", "Thats right", "Yes, $610K", "Yes, 610 thousand"]) assert.equal(says(TOP, yes), true, yes);
  for (const other of ["They want to spend less than that now.", "Less than that", "It is lower now", "Actually, no", "I never said that", "Cancelled", "610", "Three roofers please", "Yes, but they want to spend less.", "Yes, 640", "Yes, six hundred", "Yes, $610 million", "Yes?", "Yes and no", "Yes it isn't that any more", "Right now they want less", "Correct it to 600", "Yesterday it moved", "That is wrong, ask Cora."]) assert.equal(says(TOP, other), false, other);
  const LEASE = "The current lease ends on February 8.";
  for (const [text, holds] of [["Yes, Feb 8", true], ["Yes, the 8th", true], ["Yes, March 8", false], ["Yes, on Thu", false], ["Yes, the ninth", false], ["Yes, next week", false], ["It moved to March 8.", false], ["The lease was extended.", false]] as const) assert.equal(says(LEASE, text), holds, text);
  for (const [text, holds] of [["Yes, 3", true], ["Yes, three", true], ["Yes, four", false], ["They need four now.", false], ["That is not right any more.", false]] as const) assert.equal(says("The home needs three bedrooms.", text), holds, text);
  assert.equal(says("The showing is at 5 PM.", "Yes, 5 AM"), false);
  // A yes to a question that says something else than the note is no yes to the note.
  assert.equal(says(TOP, "Yes", "Is that the top?"), true);
  assert.equal(says(TOP, "Yes", "Is it $640,000 for both?"), false);
  assert.equal(says(TOP, "Yes", "Has that changed?"), false);
  // The note's own words turn nothing around.
  assert.equal(says("Their budget ceiling is now $655,000.", "Yes, now 655", "Is their ceiling now $655,000?"), true);
  assert.equal(says(TOP, "Yes, it is right", null, "words"), false);
});

test("e24 e30: the older amount or day that a summary still says", () => {
  const SAID = "Dana wants to list 22 Garnet Lane at $595,000 instead of $610,000. Ruth will send sales by Tuesday, December 29.";
  const was = "Dana wants to list 22 Garnet Lane at $595,000.";
  const now = note("Dana wants to list 22 Garnet Lane at $599,000.", { ai_statement: was, verdict: "edited" });
  assert.deepEqual(staleIn(SAID, [now], READ), ["$595,000"]);
  // Right once the summary names the new one, when another note still gives the older one, and when the note is declined or has its words back.
  assert.deepEqual(staleIn(SAID.replace("$595,000 instead of $610,000", "$599,000 instead of $595,000"), [now], READ), []);
  assert.deepEqual(staleIn(SAID, [now, note("The bank lends on $595,000.")], READ), []);
  assert.deepEqual(staleIn(SAID, [now, note("The bank lends on $595,000.", { verdict: "declined" })], READ), ["$595,000"]);
  assert.deepEqual(staleIn(SAID, [{ ...now, verdict: "declined" }], READ), []);
  assert.deepEqual(staleIn(SAID, [note(was)], READ), []);
  // A promise that only repeats the older one is no note that gives it. A promise about another thing is.
  const promise = (words: string) => note(words, { section: "next_steps" });
  assert.deepEqual(staleIn(SAID, [now, promise("Ruth will write the listing for 22 Garnet Lane at $595,000.")], READ), ["$595,000"]);
  assert.deepEqual(staleIn(SAID, [now, promise("Ruth will ask the bank about the loan of $595,000.")], READ), []);
  // An amount that only left the note is no wrong one.
  assert.deepEqual(staleIn(SAID, [{ ...now, statement: "Dana wants to list 22 Garnet Lane." }], READ), []);
  // The day alone was moved. The words of the note keep the older one.
  const sales = note("Ruth will send sales by Tuesday, December 29.", { follow_up_date: "2027-01-05", day_was: "2026-12-29" });
  assert.deepEqual(staleIn(SAID, [now, sales], READ), ["$595,000", "Tuesday, December 29"]);
  assert.deepEqual(staleIn(SAID, [{ ...sales, follow_up_date: "2026-12-29", day_was: null }], READ), []);
  assert.deepEqual(staleIn("The closing is on February 26.", [note("The closing is on February 20.", { ai_statement: "The closing is on February 26." })], READ), ["February 26"]);
});

test("e18: an amount or a day of the summary that is in no note", () => {
  const SAID = "Dora can spend up to $640,000 and needs three bedrooms. The inspection is on Wednesday, December 30, and the financing deadline is January 15.";
  const top = note("Dora can spend up to $640,000.");
  const names = (summary: string, ...notes: ReturnType<typeof note>[]) => inNoNote(summary, notes, READ);
  assert.deepEqual(names(SAID, top), ["Wednesday, December 30", "January 15"]);
  assert.deepEqual(names(SAID), ["$640,000", "Wednesday, December 30", "January 15"]);
  assert.deepEqual(names(SAID, top, note("The inspection is on December 30 at noon.", { verdict: "declined" }), note("Financing ends soon.", { follow_up_date: "2027-01-15" })), []);
  // Where a note may mean the same, nothing is said.
  const inspection = "The inspection is on Wednesday, December 30.";
  for (const said of ["The inspection is on Wednesday.", "The inspection is on the 30th.", "The inspection is on December 29 or 30."]) assert.deepEqual(names(inspection, note(said)), [], said);
  assert.deepEqual(names(inspection, note("Photos are on Wednesday, January 6.")), ["Wednesday, December 30"]);
  assert.deepEqual(names("The showing is on Saturday, December 26.", note("The showing is tomorrow.")), []);
  assert.deepEqual(names("The top is $640,000.", note("They can go up to 640.")), []);
  // What it was before, and the day of the conversation, are no lost notes.
  assert.deepEqual(names("Photos moved from January 5 to January 7. The top is $655,000, up from $640,000.", note("Photos are on January 7."), note("The top is $655,000.", { changed_from: "$640,000" })), []);
  assert.deepEqual(names("Ruth talked with Dora on Friday, December 25.", top), []);
});

test("e22 H37: a promise marks an older amount by any checked change, and so is a day of the same thing", () => {
  const promise = { id: "p", section: "next_steps", tag: "User", event_occurred_at: "2026-12-25T18:00:00Z", follow_up_date: "2026-12-28", day_kind: "by", follow_up_condition: null, statement: "Ruth will write the offer for 14 Birch Lane with $450,000 and closing on Friday, January 29." } as Fact;
  const change = (before: string, statement: string, by_user = true, checked = true) => ({ before, statement, at: "2026-12-25T19:00:00Z", by_user, checked });
  const price = (by_user = true, checked = true) => change("Leo wants to offer $450,000 for 14 Birch Lane.", "Leo wants to offer $440,000 for 14 Birch Lane.", by_user, checked);
  const closing = (by_user = true) => change("Leo is closing on Friday, January 29.", "Leo is closing on Friday, February 5.", by_user);
  const marks = (changes: ReturnType<typeof change>[], statement = promise.statement) => promiseParts({ ...promise, statement }, changes)?.filter((p) => p.now !== undefined).map((p) => [p.text, p.now]) ?? [];
  const [PRICE, CLOSING] = [["$450,000", "$440,000"], ["Friday, January 29", "Friday, February 5"]];
  assert.deepEqual(marks([price(), closing()]), [PRICE, CLOSING]);
  // A correction of the User counts before the VA has settled it. What nobody has checked otherwise does not.
  assert.deepEqual(marks([price(true, false)]), [PRICE]);
  assert.deepEqual(marks([price(false)]), [PRICE]);
  assert.deepEqual(marks([price(false, false)]), []);
  assert.deepEqual(marks([price(false), closing(false)]), [PRICE, CLOSING]);
  // eo-o5: a day that a newer note moved is marked where the same thing carries it, and nowhere else.
  const moved = change("The home inspection is on Tuesday, January 5 at 9 AM.", "The home inspection is on Friday, January 8 at 2 PM.", false);
  assert.deepEqual(marks([moved], "Connie will let the inspector in for the home inspection on Tuesday, January 5 at 9 AM."), [["Tuesday, January 5 at 9 AM", "Friday, January 8 at 2 PM"]]);
  for (const other of ["Ruth will meet the stager on Tuesday, January 5 at 9 AM.", "Ruth will send the forms by Tuesday, January 5."]) assert.deepEqual(marks([moved], other), [], other);
  // Another figure stays.
  assert.deepEqual(marks([price()], "Ruth will send three homes under $500,000."), []);
  assert.equal(promiseParts(promise, []), null);
  // The copy has what stands now in the place of what is struck, and everything else as it was.
  const copy = (statement_parts?: Fact["statement_parts"]) => profileNote("Leo Marsh", [{ ...promise, statement_parts }], null);
  assert.ok(copy(promiseParts(promise, [price(), closing()])!).includes("1. Ruth will write the offer for 14 Birch Lane with $440,000 and closing on Friday, February 5. (due Mon, Dec 28, 2026)"));
  assert.ok(copy().includes(`1. ${promise.statement} (due Mon, Dec 28, 2026)`));
  assert.equal(asNow([{ text: "At " }, { text: "$450,000", now: "" }]), "At $450,000");
  // Its own older day is marked too, without a new one behind it.
  const start = promise.statement.indexOf("Birch");
  assert.deepEqual(withOldDay(promise.statement, promiseParts(promise, [price(), closing()]), { start, end: start + 5 }).filter((p) => p.now !== undefined).map((p) => [p.text, p.now]), [["Birch", ""], PRICE, CLOSING]);
  assert.deepEqual(withOldDay("Ruth calls.", null, null), [{ text: "Ruth calls." }]);
});

test("f20: a summary that still says a corrected amount typed without its sign is known", () => {
  const budget = note("Their top budget is $650,000.", { section: "budget", ai_statement: "Their top budget is 640,000.", verdict: "edited" });
  assert.deepEqual(staleIn("Dora is buying with a top budget of 640,000.", [budget], "2026-12-25"), ["640,000"]);
  assert.deepEqual(staleIn("Dora is buying with a top budget of $650,000.", [budget], "2026-12-25"), []);
  assert.deepEqual(inNoNote("The top budget is 640,000.", [note("Their top budget is 640,000.")], "2026-12-25"), []);
});

test("f41: a yes with anything more behind it than the note's own words, or to a question whether something changed, waits", () => {
  const says = (statement: string, text: string, question: string | null = null) => leavesIt({ section: "budget", statement, ai_statement: statement, verdict: "insufficient", verified_at: null, resolved_at: "x", answer: { text, question } });
  const [TOP, LEASE, INSPECTION, POOL] = ["Top budget is $610,000.", "The current lease ends on February 8.", "The inspection is on Friday, January 8 at 2 PM.", "They do not want a pool."];
  for (const [statement, text] of [[TOP, "Yes, it dropped"], [TOP, "Yes, they increased it"], [LEASE, "Yes, they renewed it"], [LEASE, "Yes, it got pushed back"], [INSPECTION, "Yes, postponed"], [TOP, "Yes, for the moment"], [TOP, "Yes, still"], [TOP, "Yes, 610 for both."], [TOP, "Yes, I think so"], [TOP, "Yes?"], [TOP, "Yes, for the top"], [POOL, "Yes, they want a pool"], [INSPECTION, "Yes, at 3"]]) assert.equal(says(statement, text), false, text);
  for (const [statement, text] of [[TOP, "Yes, correct"], [TOP, "Yes please"], [TOP, "Yes, thank you!"], [TOP, "Yep, that's right, thanks"], [TOP, "Yes, top is 610k"], [LEASE, "Correct, Feb. 8th"], [INSPECTION, "Yes, Friday at 2 pm"], [INSPECTION, "Yes, Fri Jan 8, 2pm"], [POOL, "Yes, they do not want a pool"], [POOL, "Yes"]]) assert.equal(says(statement, text), true, text);
  for (const question of ["Has their budget increased?", "Is the inspection postponed?", "Is that still the top?", "Was it lowered?", "Did they push it?", "Is it cancelled?"]) assert.equal(says(TOP, "Yes", question), false, question);
  for (const question of ["Is that the top?", "Is this correct?", "Is $610,000 the top?"]) assert.equal(says(TOP, "Yes", question), true, question);
});

let ids = 0;
const fact = (statement: string, before?: string, more: Record<string, unknown> = {}) => ({ id: `n${ids++}`, event_id: "e", statement, verdict: before ? "edited" : "pending", ...(before ? { corrected_from: before } : {}), ...more }) as unknown as Fact;
const DAY = "2026-12-26";
const now = (summary: string, ...notes: Fact[]) => {
  const { parts, older } = summaryNow(summary, notes, DAY);
  assert.equal(parts.map((p) => p.text).join(""), summary);
  return [parts.filter((p) => p.now !== undefined).map((p) => `${p.text} > ${p.now}`), older];
};

test("uaj-2: a summary strikes the older day or amount after a correction, and says it is older only where something else was corrected", () => {
  const PHOTOS = "Marilyn's photographer shoots the listing photos at 418 Larkmoor Lane on Tuesday, January 5 at 10 AM, and Denise will be home.";
  const SUMMARY = "Denise Farrow and Paul are ready to list 418 Larkmoor Lane at $735,000, which they both agreed to. Marilyn will send the net sheet by Wednesday, December 30, and the listing photos are set for Tuesday, January 5 at 10 AM.";
  const SHEET = fact("Marilyn will send Denise and Paul a net sheet by Wednesday, December 30 showing what they would walk away with after the loan and fees.");
  const LIST = "List 418 Larkmoor Lane at $735,000, which Denise and Paul both agreed to.";
  assert.deepEqual(now(SUMMARY, fact(PHOTOS), SHEET, fact(LIST)), [[], false]);
  assert.deepEqual(now(SUMMARY, fact(PHOTOS.replace("Tuesday, January 5", "Thursday, January 7"), PHOTOS), SHEET), [["Tuesday, January 5 > Thursday, January 7"], false]);
  assert.deepEqual(now(SUMMARY, fact(LIST.replace("735", "745"), LIST)), [["$735,000 > $745,000"], false]);
  // Two corrections.
  assert.deepEqual(now(SUMMARY, fact(PHOTOS.replace("Tuesday, January 5", "Thursday, January 7"), PHOTOS), fact(LIST.replace("735", "745"), LIST)), [["$735,000 > $745,000", "Tuesday, January 5 > Thursday, January 7"], false]);
  // An hour or a name cannot be struck.
  assert.deepEqual(now(SUMMARY, fact(PHOTOS.replace("10 AM", "2 PM"), PHOTOS)), [[], true]);
  assert.deepEqual(now(SUMMARY, fact(LIST.replace("Paul", "Peter"), LIST)), [[], true]);
  // ed3-3 (R36): the day and the hour are struck together.
  assert.deepEqual(now(SUMMARY, fact(PHOTOS.replace("Tuesday, January 5 at 10 AM", "Thursday, January 7 at 2 PM"), PHOTOS)), [["Tuesday, January 5 at 10 AM > Thursday, January 7 at 2 PM"], false]);
  // eu-F7: what was corrected is not in the summary.
  const FLOOR = "Tom won't go under $780,000.";
  assert.deepEqual(now("Susan and Tom Parker want to list their Alder Court house, starting at $815,000, with the listing going live Thursday, January 14.", fact("Tom won't go under $785,000.", FLOOR)), [[], false]);
  // The same amount as a list price is another one, where a note gives it to the list price.
  assert.deepEqual(now("They will list the house at $780,000.", fact("Tom won't go under $785,000.", FLOOR), fact("The house will be listed at $780,000.")), [[], false]);
  assert.deepEqual(now("They will list the house at $780,000.", fact("Tom won't go under $785,000.", FLOOR)), [[], true]);
  // The summary may mean it without writing it out.
  assert.deepEqual(now("The photographer comes on Tuesday.", fact("The photographer comes on Thursday, December 31.", "The photographer comes on Tuesday, December 29.")), [[], true]);
  // The assistant wrote the summary again.
  assert.deepEqual(now(SUMMARY, fact(LIST.replace("735", "745"), LIST, { summary_newer: true })), [[], false]);
  assert.deepEqual(now("He will send the list on Thursday, December 31.", fact("Jarvis will send Dana the list on Friday, January 1.", "Jarvis will send Dana the list on Thursday, December 31.")), [["Thursday, December 31 > Friday, January 1"], false]);
  assert.deepEqual(now("He will send the list on Thursday, December 31.", fact("Jarvis will send Dana the list.", "Jarvis will send Dana the list on Thursday, December 31.")), [[], true]);
  // Another thing on the same day keeps it.
  assert.deepEqual(now("The listing photos are set for Tuesday, January 5. The home inspection is on Tuesday, January 5.", fact("The home inspection is on Friday, January 8.", "The home inspection is on Tuesday, January 5."), fact("The listing photos are on Tuesday, January 5."))[1], true);
  assert.deepEqual(now("The photos were moved from Tuesday, January 5 to Wednesday, January 6.", fact("The listing photos are on Friday, January 8.", "The listing photos are on Wednesday, January 6.")), [["Wednesday, January 6 > Friday, January 8"], false]);
});

const [J4, J5, J6] = ["Monday, January 4", "Tuesday, January 5", "Wednesday, January 6"];
const LINE = [[], true];

test("hd2-1: two things that shared a day keep their own new one, or nothing is struck", () => {
  const inspection = (to: string) => fact(`The condo inspection is set for ${to} at 10 AM.`, `The condo inspection is set for ${J4} at 10 AM.`);
  const sheet = (to: string) => fact(`Colleen will send Maeve the net sheet on ${to}.`, `Colleen will send Maeve the net sheet on ${J4}.`);
  const said = (day: string) => `Maeve O'Donnell is selling her condo. The inspection is on ${day} at 10 AM, and Colleen promised the condo net sheet by ${day}.`;
  for (const notes of [[inspection(J5), sheet(J6)], [sheet(J6), inspection(J5)]]) assert.deepEqual(now(said(J4), ...notes), LINE);
  // One place, whose thing the summary does not say in the words of either note.
  const ONE = `Colleen promised the condo net sheet by ${J4}.`;
  assert.deepEqual(now(ONE, inspection(J5), sheet(J6)), LINE);
  assert.deepEqual(now(ONE, inspection(J5)), LINE);
  // Where the summary says it, each has its own.
  assert.deepEqual(now(`Colleen will send the net sheet on ${J4}.`, inspection(J5), sheet(J6)), [[`${J4} > ${J6}`], false]);
  assert.deepEqual(now(`After the inspection, Colleen will send the net sheet on ${J4}.`, inspection(J5), sheet(J6)), [[`${J4} > ${J6}`], false]);
  assert.deepEqual(now(`After the inspection, Colleen will send the net sheet on ${J4}.`, inspection(J5)), LINE);
  // The other thing has no note of its own.
  assert.deepEqual(now(`Colleen will send the net sheet by ${J4}. The inspection is on ${J4}.`, fact(`Colleen will send the net sheet by ${J6}.`, `Colleen will send the net sheet by ${J4}.`)), LINE);
  // R36: a sentence that names no thing is not certain. A second note of the same thing changes nothing.
  assert.deepEqual(now(`It is all on ${J4}.`, inspection(J5), sheet(J5)), LINE);
  assert.deepEqual(now(`The condo inspection is on ${J4}.`, inspection(J5), fact(`Maeve will be home for the condo inspection on ${J4}.`)), [[`${J4} > ${J5}`], false]);
  // The same thing was given two days. Nobody can say which one is right.
  assert.deepEqual(now(`The condo inspection is on ${J4}.`, inspection(J5), inspection(J6)), LINE);
});

test("ra-2: the same amount of another thing in the summary stays", () => {
  const ROOF = ["The roof repair costs $6,000.", "The roof repair costs $5,000."] as const;
  const BOTH = "The seller gives a $5,000 credit, and the roof repair costs $5,000.";
  assert.deepEqual(now(BOTH, fact(...ROOF), fact("The seller gives a $5,000 credit.")), LINE);
  assert.deepEqual(now(BOTH, fact(...ROOF)), LINE);
  assert.deepEqual(now("They have $60,000 saved and put $60,000 down.", fact("They put $50,000 down.", "They put $60,000 down."), fact("They have $60,000 saved.")), LINE);
  assert.deepEqual(now("The buyers put $10,000 in earnest money.", fact("The roof credit is $8,000.", "The roof credit is $10,000."), fact("The earnest money is $10,000."))[0], []);
  assert.deepEqual(now("27 Tanner Street is listed at $540,000. Walter will ask the bank for the letter.", fact("Walter will ask the bank for the letter for $520,000.", "Walter will ask the bank for the letter for $540,000."), fact("27 Tanner Street is listed at $540,000."))[0], []);
  // Alone in the conversation it is struck as before. R36: beside another note that stands with the same amount nothing is.
  assert.deepEqual(now("The roof repair costs $5,000.", fact(...ROOF)), [["$5,000 > $6,000"], false]);
  assert.deepEqual(now("They can spend up to $450K.", fact("Their top budget is $475,000.", "Their top budget is $450,000.")), [["$450K > $475,000"], false]);
  assert.deepEqual(now("They will list at $540,000, and the bank approved $540,000.", fact("The list price is $560,000.", "The list price is $540,000."), fact("The bank approved them for $540,000.")), LINE);
  // The amount is a part of a longer one.
  assert.deepEqual(now("The estate is worth $5,000,000. The roof repair costs $5,000.", fact(...ROOF)), [["$5,000 > $6,000"], false]);
});

test("ra-1: an older day or amount that stays plain in the summary has the line", () => {
  assert.deepEqual(now("Otto wants two bedrooms under $400,000.", fact("Otto's budget is $425,000.", "Otto's budget is $400,000.")), LINE);
  assert.deepEqual(now("The tour of 27 Tanner Street is on Saturday, January 2.", fact("Walter will show Hugo 27 Tanner Street on Sunday, January 3.", "Walter will show Hugo 27 Tanner Street on Saturday, January 2.")), LINE);
  assert.deepEqual(now(`Nora Quill is under contract and closing is set for ${J6}.`, fact("Nora closes on Friday, January 8.", `Nora closes on ${J6}.`)), [[`${J6} > Friday, January 8`], false]);
  // Another note gives it to the thing the summary names: nothing is out of date.
  assert.deepEqual(now(`The home inspection is on ${J5}.`, fact("Judith will send the net sheet by Friday, January 8.", `Judith will send the net sheet by ${J5}.`), fact(`The home inspection is on ${J5} at 9 AM.`)), [[], false]);
  assert.deepEqual(now(`The home inspection is on ${J5}.`, fact("Judith will send the net sheet by Friday, January 8.", `Judith will send the net sheet by ${J5}.`), fact(`The home inspection is on ${J5} at 9 AM.`, undefined, { verdict: "declined" })), LINE);
});

test("ra-1: what a bank or an office does on a day is not the closing", () => {
  const closing = fact(`The closing is on ${J5}.`, `The closing is on ${J4}.`);
  assert.deepEqual(now(`The bank is closed on ${J4}.`, closing, fact(`The bank is closed on ${J4}.`)), [[], false]);
  for (const said of ["The bank is closed on", "The offer window closes on", "The office on Main Street closes on", "Dana wants to see a home close to work on", "Her close friend arrives on"]) assert.deepEqual(now(`${said} ${J4}.`, closing), LINE, said);
  for (const said of ["They close on", "The sale of 14 Birch Court closes on", "They hope to close escrow on", "Leo wants to offer $450,000 for 14 Birch Lane and close on"]) assert.deepEqual(now(`${said} ${J4}.`, closing), [[`${J4} > ${J5}`], false], said);
  const bank = fact(`The bank is closed on ${J4}.`);
  assert.equal(stillSays(bank, [closing, bank], DAY), null);
});

test("hd2-1, ra-1: one day said for two things is struck for neither, and the line stands", () => {
  const moved = (thing: string, to: string) => fact(`The ${thing} is on ${to}.`, `The ${thing} is on ${J4}.`);
  const stays = (thing: string) => fact(`The ${thing} is on ${J4}.`);
  for (const said of ["The inspection and the appraisal are on", "The inspection and appraisal are both set for", "The inspection, the appraisal, and the photos are on", "Margaret booked the inspection and the appraisal for", "The inspection as well as the appraisal are"])
    for (const notes of [[moved("inspection", J5), moved("appraisal", J6)], [moved("inspection", J5), stays("appraisal")], [stays("inspection"), moved("appraisal", J6)], [moved("inspection", J5)], [moved("appraisal", J6)]]) assert.deepEqual(now(`${said} ${J4}.`, ...notes), LINE, said);
  const promise = (what: string, to: string = J4) => fact(`Margaret will send the ${what} by ${to}.`, to === J4 ? undefined : `Margaret will send the ${what} by ${J4}.`);
  for (const notes of [[promise("comps", J6), promise("net sheet")], [promise("comps"), promise("net sheet", J6)]]) assert.deepEqual(now(`Margaret will send the comps and the net sheet by ${J4}.`, ...notes), LINE);
  // The inspection only says when.
  assert.deepEqual(now(`After the inspection Colleen will send the net sheet on ${J4}.`, moved("inspection", J5)), LINE);
  // A part of its own behind "and", and a note that speaks of both.
  for (const said of ["The roof is new and the inspection is on", "The stagers are not needed, and the inspection moved to", "Margaret and Tom will do the inspection on", "They toured the condo and booked the inspection for"]) assert.deepEqual(now(`${said} ${J4}.`, moved("inspection", J5)), [[`${J4} > ${J5}`], false], said);
  assert.deepEqual(now(`The inspection and the appraisal are on ${J4}.`, fact(`The inspection and the appraisal are on ${J5}.`, `The inspection and the appraisal are on ${J4}.`)), [[`${J4} > ${J5}`], false]);
  const both = fact(`The inspection and the appraisal are on ${J4}.`);
  assert.equal(stillSays(both, [moved("inspection", J5), both], DAY), J4);
});

test("ra-2: two things with the same kind of amount are not both struck", () => {
  const condo = fact("The condo is listed at $520,000.", "The condo is listed at $500,000.");
  const TWO = "The condo is listed at $500,000 and the cabin is listed at $500,000.";
  assert.deepEqual(now(TWO, condo, fact("The cabin is listed at $500,000.")), LINE);
  assert.deepEqual(now(TWO, condo), LINE);
  assert.deepEqual(now("Dana's budget is $500,000 and Marcus has a budget of $500,000.", fact("Dana's budget is $520,000.", "Dana's budget is $500,000."), fact("Marcus has a budget of $500,000.")), LINE);
  assert.deepEqual(now("They are approved for $600,000 and want to spend up to $600,000.", fact("They want to spend up to $550,000.", "They want to spend up to $600,000."), fact("They are approved for $600,000.")), LINE);
  // Said once, a promise that repeats it changes nothing.
  assert.deepEqual(now("The condo is listed at $500,000.", condo, fact("Margaret will email the $500,000 list price.")), [["$500,000 > $520,000"], false]);
});

test("ed3-2, ra3-2 (R36): an amount or a day of another thing is not struck, and the line stands", () => {
  const all = (cases: [summary: string, before: string, was: string, is: string, other?: string][]) => {
    for (const [summary, before, was, is, other] of cases) {
      const others = other ? [fact(other)] : [];
      const notes = [fact(before.replace(was, is), before), ...others];
      assert.deepEqual(now(summary, ...notes), LINE, summary);
      // The note that is right as it stands is not called older either.
      for (const o of others) assert.equal(stillSays(o, notes, DAY), null, other);
    }
  };
  const [A, B, P, Q] = ["$12,000", "$13,000", "$610,000", "$600,000"];
  all([
    ["Edith Lowe sells 9 Elm Court. A new roof costs $12,000, and Gerald will send the comps.", `The furnace costs ${A}.`, A, B],
    [`A new roof costs ${A}.`, `The furnace costs ${A}.`, A, B, `A new roof costs ${A}.`],
    [`It costs ${A}.`, `The furnace costs ${A}.`, A, B],
    [`The roof and the furnace cost ${A}.`, `The furnace costs ${A}.`, A, B],
    [`Ruth Kemp sells 14 Birch Lane and wants to net ${P}.`, `The list price is ${P}.`, P, Q],
    [`Ruth Kemp sells 14 Birch Lane and wants to net ${P}.`, `The list price is ${P}.`, P, Q, `Ruth wants to net ${P}.`],
    ["The bank approved them for $425,000, the top price, and they can put $40,000 down.", "Their top price is $425,000.", "$425,000", "$410,000", "The bank approved them for $425,000, the top price, though they asked for $445,000."],
    [`They are approved for ${P}.`, `Their budget is up to ${P}.`, P, Q, `They are approved for ${P}.`],
    [`Their top price is ${P}, and the bank approved them for that amount.`, `Their top price is ${P}.`, P, Q],
    [`The seller countered at ${P}.`, `The buyers offered ${P}.`, P, Q, `The seller countered at ${P}.`],
    [`The second offer is ${P}.`, `The first offer is ${P}.`, P, Q, `The second offer is ${P}.`],
    [`The neighbor listed at ${P}.`, `The home will be listed at ${P}.`, P, Q, `The neighbor listed at ${P}.`],
    [`The cabin is listed at ${P}.`, `The condo is listed at ${P}.`, P, Q],
    [`Marcus has a budget of ${P}.`, `Dana's budget is ${P}.`, P, Q, `Marcus has a budget of ${P}.`],
    [`The home inspection is on ${J4}.`, `The septic inspection is on ${J4}.`, J4, J6, `The home inspection is on ${J4}.`],
    [`The home inspection is on ${J4}.`, `The roof inspection is on ${J4}.`, J4, J6],
    [`The inspection is on ${J4}.`, `The septic inspection is on ${J4}.`, J4, J6, `The home inspection is on ${J4}.`],
    [`The home and septic inspections are on ${J4}.`, `The septic inspection is on ${J4}.`, J4, J6, `The home inspection is on ${J4}.`],
    [`The second showing is on ${J4}.`, `The first showing is on ${J4}.`, J4, J6, `The second showing is on ${J4}.`],
    [`The home inspection cannot be on ${J4}.`, `The home inspection is on ${J4}.`, J4, J6],
    [`The report of the home inspection comes on ${J4}.`, `The home inspection is on ${J4}.`, J4, J6],
    [`Walter will send the photos on ${J4}.`, `The photos are on ${J4}.`, J4, J6],
    [`The list price is ${P}, down from ${Q}.`, `The list price is ${P}.`, P, Q],
    ["They cut the list price by $20,000.", "The list price credit is $20,000.", "$20,000", "$25,000"],
    [`The tour of the condo is on ${J4}.`, `The tour of the cabin is on ${J4}.`, J4, J6],
  ]);
  // The other way: the same thing in other words, also beside a second note of it.
  for (const [summary, before, was, is, other] of [
    [`The new furnace will cost ${A}.`, `A new furnace costs ${A}.`, A, B],
    [`Dana Cole wants to list the Larkin Street condo at ${P}.`, `Dana will list the Larkin Street condo at ${P}.`, P, Q, `Ruth will email Dana the ${P} list price.`],
    [`They are approved up to ${P}.`, `The bank approved them up to ${P}.`, P, Q],
    [`The septic inspection is on ${J4}.`, `The septic inspection is on ${J4}.`, J4, J6],
    [`Listing photos are set for ${J4} at 10 AM.`, `The listing photos are on ${J4} at 10 AM.`, J4, J6],
    [`The photo visit is set for ${J4}.`, `The photo visit at 22 Alder Street is on ${J4}.`, J4, J6, `Ruth will send Grace a checklist before the photo visit on ${J4}.`],
  ]) assert.deepEqual(now(summary, fact(before!.replace(was!, is!), before), ...(other ? [fact(other)] : [])), [[`${was} > ${is}`], false], summary);
});

test("ra3-3 (R36): one day behind two things to do is struck for neither, whichever moved", () => {
  const promise = (what: string, to: string = J4) => fact(`Walter will ${what} by ${to}.`, to === J4 ? undefined : `Walter will ${what} by ${J4}.`);
  for (const [a, b] of [["send comps", "call the lender"], ["send the net sheet", "call Dale"], ["email the net sheet", "schedule photos"]])
    for (const said of [`Walter will ${a} and ${b} by ${J4}.`, `Walter will ${b} and ${a} by ${J4}.`, `Walter will ${a}, then ${b} by ${J4}.`, `Walter promised to ${a} and ${b} by ${J4}.`])
      for (const notes of [[promise(a, J6), promise(b)], [promise(a), promise(b, J6)], [promise(a, J6)], [promise(b, J6)]]) assert.deepEqual(now(said, ...notes), LINE, said);
  // The other way: a note that says both, a day of its own for each, and a part of its own behind "and".
  const both = "send comps and call the lender";
  assert.deepEqual(now(`Walter will ${both} by ${J4}.`, promise(both, J6)), [[`${J4} > ${J6}`], false]);
  assert.deepEqual(now(`Walter will send comps by ${J5} and call the lender by ${J4}.`, promise("call the lender", J6)), [[`${J4} > ${J6}`], false]);
  assert.deepEqual(now(`Walter will send comps by ${J4} and call the lender.`, promise("send comps", J6)), [[`${J4} > ${J6}`], false]);
  assert.deepEqual(now(`They want to sell the condo, and the inspection is on ${J4}.`, fact(`The inspection is on ${J6}.`, `The inspection is on ${J4}.`)), [[`${J4} > ${J6}`], false]);
});

/** A summary, the corrected note, what was changed in it, and the notes that stand. */
type Case = [summary: string, before: string, was: string, is: string, ...others: string[]];
const seen = ([summary, before, was, is, ...others]: Case) => {
  const rest = others.map((o) => fact(o));
  const notes = [fact(before.replace(was, is), before), ...rest];
  return [now(summary, ...notes), rest.map((o) => stillSays(o, notes, DAY))];
};
const [P, Q] = ["$610,000", "$600,000"];

test("d1g 1 (R36): a day to close by is not the day of the closing", () => {
  const CLOSING = `The closing is on ${J4}.`;
  for (const said of ["They have to close by", "Ruth will ask whether they can close by", "They have to close by 5 PM on", "Closing is due by"]) {
    const by = `${said} ${J4}.`;
    assert.deepEqual(seen([by, CLOSING, J4, J6]), [LINE, []], said);
    assert.deepEqual(seen([by, CLOSING, J4, J6, by]), [LINE, [null]], said);
    assert.deepEqual(seen([CLOSING, by, J4, J6, CLOSING]), [LINE, [null]], said);
    // The other way: the deadline itself moved.
    assert.deepEqual(seen([by, by, J4, J6]), [[[`${J4} > ${J6}`], false], []], said);
  }
});

test("d1g 2 (R36): a place that fits a note that stands better than the corrected one is not struck", () => {
  for (const [other, before] of [
    [`The backup offer is ${P}.`, `The offer is ${P}.`],
    [`The Kims offered ${P}.`, `The offer is ${P}.`],
    [`The cash offer is ${P}.`, `The offer is ${P}.`],
    [`The rental is listed at ${P}.`, `The list price is ${P}.`],
    [`Her mother has a budget of ${P}.`, `The budget is ${P}.`],
    [`The budget for the rental is ${P}.`, `The budget is ${P}.`],
    [`The house across the street is listed at ${P}.`, `The list price is ${P}.`],
    [`The tour of 9 Oak Street is on ${J4}.`, `The tour is on ${J4}.`],
    [`The open house at 9 Oak Street is on ${J4}.`, `The open house is on ${J4}.`],
    [`The showing for the Kims is on ${J4}.`, `The showing is on ${J4}.`],
    [`Dana's appraisal is on ${J4}.`, `The appraisal is on ${J4}.`],
    [`Walter will send the condo net sheet by ${J4}.`, `Walter will send the net sheet by ${J4}.`],
  ]) {
    const [was, is] = before.includes(P) ? [P, Q] : [J4, J6];
    // The summary says it in the words of the note that stands, whichever of the two was corrected.
    assert.deepEqual(seen([other, before, was, is, other])[0], LINE, other);
    assert.deepEqual(seen([before, other, was, is, before])[0], LINE, other);
    // The other way: in the words of the corrected one, with nothing beside it.
    assert.deepEqual(seen([other, other, was, is])[0], [[`${was} > ${is}`], false], other);
  }
  // The note of the backup offer is right as it stands.
  assert.deepEqual(seen([`The offer is ${P}.`, `The offer is ${P}.`, P, Q, `The backup offer is ${P}.`]), [LINE, [null]]);
  // Both corrected, each to its own: the summary gets the one it names.
  const both = [fact(`The offer is ${Q}.`, `The offer is ${P}.`), fact("The backup offer is $590,000.", `The backup offer is ${P}.`)];
  for (const notes of [both, [...both].reverse()]) assert.ok(!(now(`The backup offer is ${P}.`, ...notes)[0] as string[]).includes(`${P} > ${Q}`));
  // A second note of the same thing in other words changes nothing.
  assert.deepEqual(seen([`The inspection is on ${J4}.`, `The inspection is on ${J4}.`, J4, J6, `Dana will be home for the inspection on ${J4}.`]), [[[`${J4} > ${J6}`], false], [J4]]);
});

test("d1g 3 (R36): an older gift or deposit that another note tells in other words does not stay without the line", () => {
  const GIFT = "Walt Whitfield, Dana's father: now giving $60,000 toward the down payment.";
  const RAISED = "Her father raised the gift to $60,000, so the down payment is $155,000.";
  assert.deepEqual(seen(["Her father raised his gift to $60,000, so her ceiling moves to $785,000.", GIFT, "$60,000", "$50,000", RAISED])[0], LINE);
  assert.deepEqual(seen(["The earnest money is $10,000.", "Sam puts $10,000 down as a deposit.", "$10,000", "$12,000", "The earnest money is $10,000."])[0], LINE);
  // The other way: said of the same thing it is still struck.
  assert.deepEqual(seen(["The earnest money is $10,000.", "The earnest money is $10,000.", "$10,000", "$12,000"])[0], [["$10,000 > $12,000"], false]);
});

test("d1g beside 1: a promise made at the corrected price still says the older one", () => {
  const LIST = `Astrid and Paul will list 318 Yarrow St at ${P}.`;
  const says = (other: string, before = LIST) => seen(["Astrid sells.", before, P, Q, other])[1];
  for (const other of [`Walter will send Astrid a net sheet at the ${P} list price by Friday, January 8.`, `Walter will send Astrid comparable sales for 318 Yarrow St at the ${P} list price by Friday, January 8.`, `Walter will send Astrid a comps sheet for a ${P} list price.`, `Walter will write the listing description for 318 Yarrow St at ${P}.`]) {
    assert.deepEqual(says(other), [P], other);
    assert.deepEqual(says(other, `Astrid decided to list 318 Yarrow St at ${P}.`), [P], other);
  }
  // The other way: what is left for the seller, and what other homes sell for.
  for (const other of [`Astrid wants to net ${P}.`, `The comps are listed at ${P}.`, `Walter will send Astrid comps listed at ${P}.`, `Walter will send Astrid comparable sales that sold for ${P}.`]) assert.deepEqual(says(other), [null], other);
  for (const said of [`The comps are listed at ${P}.`, `Walter will send comps listed at ${P}.`, `Astrid wants to net ${P}.`]) assert.deepEqual(seen([said, `The list price is ${P}.`, P, Q])[0], LINE, said);
});

test("ra3-3 (R36): one day behind two promises has the line in other wordings too, whichever moved", () => {
  const [COMPS, LENDER] = [`Walter will send comps by ${J4}.`, `Walter will call the lender by ${J4}.`];
  for (const said of ["Next steps: send comps and call the lender by", "Walter will send comps and will call the lender by", "Walter will send comps, and will call the lender by", "Walter agreed on sending comps and calling the lender by", "Walter Pell promised comps and will call the lender by", "Comps will be sent and the lender will be called by", "Walter will send comps, call the lender by"]) {
    assert.deepEqual(seen([`${said} ${J4}.`, COMPS, J4, J6, LENDER]), [LINE, [null]], said);
    assert.deepEqual(seen([`${said} ${J4}.`, LENDER, J4, J6, COMPS]), [LINE, [null]], said);
  }
  // The other way: the comps have a day of their own, or stand in another sentence, so the summary is right.
  for (const said of [`Walter will send comps by ${J5} and will call the lender by`, "Walter sent comps. Walter will call the lender by"]) assert.deepEqual(seen([`${said} ${J4}.`, COMPS, J4, J6, LENDER])[0], [[], false], said);
});

test("d1g beside 2: an amount that the summary denies or only weighs is not struck", () => {
  for (const said of [`The list price cannot be ${P}.`, `They will not list at ${P}.`, `Walter advised against listing at ${P}.`, `If the list price is ${P}, they net $560,000.`, `Walter will ask whether the list price can be ${P}.`]) assert.deepEqual(seen([said, `The list price is ${P}.`, P, Q])[0], LINE, said);
  // The other way: the corrected note says it with the same words, and "instead of" only names the older one.
  for (const [said, before] of [[`They will not go under ${P}.`, `They will not go under ${P}.`], [`They will list at ${P} instead of $650,000.`, `The list price is ${P}.`], [`They will spend no more than ${P}.`, `They can spend no more than ${P}.`]]) assert.deepEqual(seen([said, before, P, Q])[0], [[`${P} > ${Q}`], false], said);
});

test("d1g beside 3: a day that is only a limit, one of two, or counted from is not struck", () => {
  const IS = `The inspection is on ${J4}`;
  for (const said of [`The inspection has to happen before ${J4}.`, `The inspection must be after ${J4}.`, `The inspection has to happen before 5 PM on ${J4}.`, `${IS} or ${J5}.`, `${IS} or later.`, `The inspection is on ${J5} or ${J4}.`, `The inspection is on ${J5} and ${J4}.`, `${IS} and ${J5}.`, `${IS}, two days before the photos on ${J6}.`, `The inspection is two days before the photos, on ${J4}.`]) assert.deepEqual(seen([said, `${IS}.`, J4, "Friday, January 8"])[0], LINE, said);
  // The other way: what stands behind the day says nothing of it.
  for (const said of [`${IS}, and Dana or Paul will be home.`, `${IS}, and the photos are on ${J6}.`]) assert.deepEqual(seen([said, `${IS}.`, J4, "Friday, January 8"])[0], [[`${J4} > Friday, January 8`], false], said);
});

test("ed3-3 (R36): a day and its hour are struck together, or nothing is", () => {
  const IS = "The home inspection is on";
  const moved = (from: string, to: string) => fact(`${IS} ${to}.`, `${IS} ${from}.`);
  const both = moved(`${J5} at 9 AM`, "Friday, January 8 at 2 PM");
  assert.deepEqual(now(`${IS} ${J5} at 9 AM.`, both), [[`${J5} at 9 AM > Friday, January 8 at 2 PM`], false]);
  assert.deepEqual(now(`${IS} ${J5}, at 9:00 AM, and Dale comes.`, both), [[`${J5}, at 9:00 AM > Friday, January 8 at 2 PM`], false]);
  // The older hour a second time is not right yet.
  assert.deepEqual(now(`${IS} ${J5} at 9 AM. Dale rings at 9 AM.`, both), [[`${J5} at 9 AM > Friday, January 8 at 2 PM`], true]);
  // No hour in the summary: the day alone, and the line for the hour.
  assert.deepEqual(now(`${IS} ${J5}.`, both), [[`${J5} > Friday, January 8`], true]);
  for (const said of [`The home inspection is at 9 AM on ${J5}.`, `${IS} ${J5}. It starts at 9 AM.`, `At 9 AM, Dale Voss does the home inspection on ${J5}.`, `${IS} ${J5} in the morning.`, `${IS} ${J5} from 9 AM to 11 AM.`, `${IS} ${J5} at 10 AM.`]) assert.deepEqual(now(said, both), LINE, said);
  // An hour that only one of the two sentences has.
  assert.deepEqual(now(`${IS} ${J5} at 9 AM.`, moved(`${J5} at 9 AM`, "Friday, January 8")), LINE);
  assert.deepEqual(now(`${IS} ${J5} at 9 AM.`, moved(J5, "Friday, January 8 at 2 PM")), LINE);
  // The same hour stays where it is, and an hour alone cannot be struck.
  assert.deepEqual(now(`${IS} ${J5} at 9 AM.`, moved(`${J5} at 9 AM`, "Friday, January 8 at 9 AM")), [[`${J5} > Friday, January 8`], false]);
  assert.deepEqual(now(`${IS} ${J5} at 9 AM.`, moved(`${J5} at 9 AM`, `${J5} at 2 PM`)), LINE);
});

test("a struck day that another thing takes its day from has the line", () => {
  const inspection = fact(`The home inspection is on ${J6} at 10 AM.`, `The home inspection is on ${J4} at 10 AM.`);
  const appraisal = fact(`The appraisal of 31 Alder Lane is set for ${J4} at 2 PM.`);
  const said = (rest: string, ...others: Fact[]) => now(`The home inspection is ${J4} at 10 AM${rest}`, inspection, ...others);
  // R36: the other thing would seem to move with it, so nothing is struck.
  for (const rest of [", and the appraisal is the same day at 2 PM.", ". Ruth will send the code by that day.", ". The appraisal is the day after."]) for (const others of [[], [appraisal]]) assert.deepEqual(said(rest, ...others), LINE, rest);
  assert.deepEqual(said(" with Abe Lowe.", appraisal), LINE);
  // The weekday alone may mean the struck day.
  assert.deepEqual(said(". Be home on Monday."), [[`${J4} > ${J6}`], true]);
  for (const rest of [" with Abe Lowe.", ". Photos are Friday, January 15, and Tom comes that day."]) assert.deepEqual(said(rest), [[`${J4} > ${J6}`], false], rest);
});

test("hd2-2: a small number that stands for something else does not hide a changed amount", () => {
  const away = (before: string, statement: string) => correctedAway(before, statement, DAY).map((c) => [(c.was as number) / 100, c.now]);
  const CREDIT = "The sellers give a $5,000 roof credit.";
  assert.deepEqual(away(CREDIT, "The sellers give a $6,000 roof credit instead of 5000."), [[5000, "$6,000"]]);
  assert.deepEqual(away("The rent is $2,025 a month.", "The rent is $2,100 a month for 2025."), [[2025, "$2,100"]]);
  assert.deepEqual(away("The dues are $450.", "The dues for condo 450 are $500."), [[450, "$500"]]);
  assert.deepEqual(away("The credit is $5,000 and the fee is $300.", "The credit is $6,000 instead of 5000, with no fee.").map(([was]) => was), [5000, 300]);
  for (const [before, statement] of [[CREDIT, "The sellers give a 5000 roof credit."], ["The dues are $450 a month.", "The dues are 450 a month."], ["The credit is $5,000 and the fee is $300.", "The credit is 5000 and the fee is $300."]]) assert.deepEqual(away(before, statement), [], statement);
});

test("re-8: a million in large letters is read whole", () => {
  for (const typed of ["$1.2MIL", "$1.2 Mil", "$1.2 Million", "$1.2 MILLION"]) assert.equal(correctedAway("The list price is $1.1 million.", `The list price is ${typed}.`, DAY)[0].now, typed);
});

test("es2-1: what is struck in the note is not said any more", () => {
  const WAS = "27 Fernwood Lane is to be listed at $640,000.";
  const fixed = fact(WAS.replace("640", "645"), WAS);
  const mail = fact("Margo will email Eleanor the $640,000 list price by Monday, December 28.");
  const struck = [{ text: "Margo will email Eleanor the " }, { text: "$640,000", now: "$645,000" }, { text: " list price by Monday, December 28." }];
  assert.equal(stillSays(mail, [fixed, mail], DAY), "$640,000");
  assert.equal(stillSays(mail, [fixed, mail], DAY, struck), null);
  // Another place that is not struck, and another thing that is.
  const twice = fact("The list price is $640,000. The flyer has the $640,000 list price.");
  assert.equal(stillSays(twice, [fixed, twice], DAY, [{ text: "The list price is " }, { text: "$640,000", now: "$645,000" }, { text: ". The flyer has the $640,000 list price." }]), "$640,000");
  assert.equal(stillSays(mail, [fixed, mail], DAY, [{ text: "Margo will email Eleanor the $640,000 list price by " }, { text: "Monday, December 28", now: "" }, { text: "." }]), "$640,000");
});

test("uaj-3, eu-F3: another note that still says the older day or amount is named", () => {
  const says = (before: string, statement: string, other: string, more: Record<string, unknown> = {}) => { const o = fact(other, undefined, more); return stillSays(o, [fact(statement, before), o], DAY); };
  const [WAS, IS] = ["Judith's photographer comes for the listing photos on Wednesday, January 6 at 1 PM.", "Judith's photographer comes for the listing photos on Friday, January 8 at 1 PM."];
  const HOME = "Carolyn will be home, park the cars down the street, and clear the kitchen counters for the photos on Wednesday, January 6 at 1 PM.";
  assert.equal(says(WAS, IS, HOME), "Wednesday, January 6");
  assert.equal(says(WAS, IS, HOME.replace("Wednesday, January 6", "Friday, January 8")), null);
  assert.equal(says(WAS, IS, HOME, { verdict: "declined" }), null);
  assert.equal(says(WAS, IS, HOME, { event_id: "another" }), null);
  // Another thing on that day, a deadline on it, and another address.
  assert.equal(says(WAS, IS, "The home inspection is on Wednesday, January 6 at 9 AM."), null);
  assert.equal(says(WAS, IS, "Judith will send Carolyn the net sheet by Wednesday, January 6."), null);
  assert.equal(says(WAS, IS, "Judith will send the checklist for the photos by Wednesday, January 6."), null);
  assert.equal(says("The showing at 12 Oak Street is on Wednesday, January 6.", "The showing at 12 Oak Street is on Friday, January 8.", "The showing at 48 Pine Street is on Wednesday, January 6."), null);
  const [FLOOR, NOW] = ["Tom won't go under $780,000.", "Tom won't go under $785,000."];
  const PEOPLE = "Tom Parker is a co-seller of the Alder Court house and set the price floor at $780,000. He is the contact for calls, at 206 555 0148.";
  assert.equal(says(FLOOR, NOW, PEOPLE), "$780,000");
  assert.equal(says(FLOOR, NOW, PEOPLE.replace("780", "785")), null);
  assert.equal(says(FLOOR, NOW, "Susan and Tom will list the house at $780,000."), null);
  assert.equal(says(FLOOR, NOW, "A neighboring house sold last summer for $780,000."), null);
});

test("hd2-1 with re-1: the summary and the notes agree on what is the same visit", () => {
  const [was, now] = ["The home inspection is on Tuesday, January 5 at 9 AM.", "The home inspection is on Friday, January 8 at 2 PM."];
  const read = "2026-12-26";
  const shown = (summary: string) => {
    const { parts, older } = summaryNow(summary, [{ id: "1", event_id: "e", statement: now, verdict: "approved", corrected_from: was, summary_newer: false }] as never, read);
    return [parts.some((p) => p.now !== undefined), older];
  };
  // Another visit, and a call about the visit, keep their day, and the line says that the summary is older.
  for (const other of ["Luis Ortega will inspect the roof on Tuesday, January 5 at 1 PM.", "The septic inspection is on Tuesday, January 5.", "Diane will call Dale about the home inspection on Tuesday, January 5."]) assert.deepEqual(shown(other), [false, true], other);
  for (const same of ["Dale Voss will do the home inspection on Tuesday, January 5 at 9 AM.", "The seller fixes the roof, and the home inspection is on Tuesday, January 5."]) assert.equal(shown(same)[0], true, same);
});
