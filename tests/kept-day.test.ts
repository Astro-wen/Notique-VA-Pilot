import assert from "node:assert/strict";
import { test } from "node:test";
import { dayOfAnEvent, hasItAlready, heardAbout, keepsDay, sameButDay, secondJob, withoutThingsDays } from "@/lib/server/keptday";

// When a promise made anew without a day keeps the one it had. The whole way is in tests/followed.test.ts.
const DALE = { statement: "Barbara will email Dale four homes that fit by noon on Friday, December 25.", day: "2026-12-25" };
const keeps = (statement: string, said: string[] = ["Ok, I will only send you homes with a garage."], around: string[] = ["Connie says they all need a garage."], condition: string | null = null, before: string[] = []) => keepsDay(DALE, { statement, said, before, around, condition });
const PLAIN = "Barbara will email Dale four homes with a garage.";

test("a detail changes no day", () => {
  assert.ok(keeps("Barbara will email Dale four homes that fit by noon on Friday, December 25, and will send only homes with a garage."));
  assert.ok(keeps("Barbara will email Dale four homes with a garage by noon."));
  assert.ok(keepsDay({ statement: "Joyce will send Marlene three recent sales near the Shoreline house by noon on Friday, December 25.", day: "2026-12-25" }, {
    statement: "Joyce will send Marlene three recent sales near the Shoreline house, limited to houses with a two-car garage and showing the days on market for each, instead of all recent sales.",
    said: ["Joyce, one more thing on those recent sales. Only houses with a two car garage please, ours has one.", "Sure, only with a two car garage."], before: [], around: ["Can you put the days on market too?"], condition: null,
  }));
  for (const statement of [PLAIN, "Barbara will email Dale five homes under $450,000 with a sun room.", "Barbara will email Dale homes that sold in the last six months.", "Barbara will email Dale the two homes at 12 May St and 1905 Elm St."]) assert.ok(keeps(statement), statement);
  for (const line of ["Connie told me today they all need a garage.", "We don't need the pool, only a garage.", "Don't worry, all of them will have a garage.", "Our house was 30 days on the market."]) assert.ok(keeps(PLAIN, [line], [line]), line);
});

test("ed2-7: a promise that is only repeated keeps its day, whatever day the next line gives to other work", () => {
  const old = { statement: "Judith will email the lender about Rhea's father's $20,000 down payment gift by Tuesday, December 29.", day: "2026-12-29" };
  const said = (...lines: string[]) => keepsDay(old, { statement: "Judith will put the $30,000 down payment gift into the email to the lender.", condition: null, ...heardAbout(["Rhea: And my father talked to his bank. It is $30,000 now, not $20,000.", ...lines].map((l) => ({ speaker: l.split(": ")[0], text: l.slice(l.indexOf(": ") + 2) })), [1], "Judith Payne", "Rhea Colton") });
  const PUT = "Judith: Good to know. I will put that into the email to the lender.";
  assert.ok(said(PUT));
  assert.ok(said(PUT, "Rhea: And can we close on February 5 instead of January 29?", "Judith: Yes, I will write February 5 into the offer."));
  assert.ok(said(PUT, "Rhea: And the sign?", "Judith: I will put the sign up on Friday."));
  // Her own words for this promise still move it.
  for (const line of ["I will send it on Wednesday.", "I will write the lender on Wednesday.", "I will write it on Wednesday."]) assert.ok(!said(PUT, "Rhea: Thank you.", `Judith: ${line}`), line);
  assert.ok(!said("Judith: I will put that into the email to the lender on Wednesday."));
});

test("ed2-7: the User's own line moves a promise to write, though write alone ties no line to other work", () => {
  const said = (before: string, after: string, line: string) => keepsDay({ statement: before, day: "2026-12-29" }, { statement: after, condition: null, ...heardAbout(["Rhea: It is $30,000 now.", `Judith: ${after.replace("Judith will", "I will")}`, "Rhea: Thank you.", `Judith: ${line}`].map((l) => ({ speaker: l.split(": ")[0], text: l.slice(l.indexOf(": ") + 2) })), [1], "Judith Payne", "Rhea Colton") });
  const [writes, emails] = ["write to", "email"].map((w) => [`Judith will ${w} the lender about the $20,000 gift by Tuesday, December 29.`, `Judith will ${w} the lender about the $30,000 gift.`]);
  for (const line of ["I will write on Thursday, not Tuesday.", "I will write to him on Thursday.", "I will write on Thursday.", "I plan to write Thursday.", "I will write by Wednesday, December 30.", "I'll do the writing on Thursday.", "I am going to write on Thursday morning.", "I will write on Thursday when I am back in the office."]) assert.ok(!said(writes[0], writes[1], line), line);
  for (const line of ["I will write February 5 into the offer.", "I will write February 5 in.", "I will write February 5 down.", "I will write Dale on Thursday.", "I will write the listing description on Thursday.", "I will write on Tuesday.", "I will write soon."]) assert.ok(said(writes[0], writes[1], line), line);
  // Of a promise to email it says nothing.
  assert.ok(said(emails[0], emails[1], "I will write February 5 into the offer."));
});

test("a day that is moved, called off, left open or said anew does not stay", () => {
  for (const statement of [
    "Barbara will email Dale four homes with a garage after the holidays.",
    "Barbara will email Dale four homes with a garage by Saturday, December 26.",
    "Barbara will email Dale four homes with a garage, moved from Friday, December 25.",
    "Barbara will email Dale four homes with a garage by 5 PM.",
    "Barbara will email Dale four homes with a garage next week.",
    "Barbara will email Dale four homes with a garage on Sat.",
    "Barbara will email Dale four homes with a garage in January.",
    "Barbara will email Dale four homes with a garage when Connie is back.",
    "Barbara will email Dale four homes with a garage soon.",
    "Barbara will no longer email Dale four homes.",
  ]) assert.ok(!keeps(statement), statement);
  for (const line of ["No rush on those.", "It's not urgent.", "Take your time.", "Can we push it to the weekend?", "I need a few more days.", "Let's do another day.", "A day later is fine.", "Don't worry about noon.", "We don't need them anymore.", "Let's hold off on the homes.", "Sooner if you can."]) {
    assert.ok(!keeps(PLAIN, [line], []), line);
    assert.ok(!keeps(PLAIN, undefined, [line]), line);
  }
  for (const line of ["I will send them by Monday.", "Ok, for Sunday then, with a garage.", "I will send them next week.", "Sometime early next month."]) assert.ok(!keeps(PLAIN, [line]), line);
  assert.ok(!keeps(PLAIN, undefined, undefined, "the lender's answer"));
});

test("rs-6: a weekday, a weekend, an evening or an hour in the lines of the note, or just before them, drops the day", () => {
  for (const line of ["Ok, garage. It might be Saturday.", "Saturday then.", "You'll have it over the weekend.", "I can't make noon.", "That will take me longer though.", "Maybe tonight.", "Tomorrow then.", "Ok, 3 PM.", "Sat?"]) assert.ok(!keeps(PLAIN, [line], []), line);
  // The client asks and she only agrees.
  assert.ok(!keeps(PLAIN, ["Ok"], ["Can you do it Monday instead?"], null, ["Can you do it Monday instead?"]));
  // Two lines on, a weekday may be about anything.
  assert.ok(keeps(PLAIN, undefined, ["See you Saturday at the ball game."]));
  // That she cannot make it, or needs longer, counts in every line beside the note.
  for (const line of ["I can't make noon.", "I cannot make it by then.", "That will take me longer though.", "It needs a little longer.", "I won't be able to make Friday.", "I won't have it ready.", "I can't get it done by noon."]) assert.ok(!keeps(PLAIN, undefined, [line]), line);
  for (const line of ["We can't do that price.", "I will make it a short list.", "The drive is longer than I like.", "They can't make an offer yet."]) assert.ok(keeps(PLAIN, undefined, [line]), line);
});

test("only the day changed: the words of the two promises decide, never the title of the task", () => {
  const same = (statement: string) => sameButDay(statement, "Morgan will send Gwen three recent sales near 2214 Osage St before Sunday, December 27.");
  assert.ok(same("Morgan will send Gwen three recent sales near 2214 Osage St on Monday, January 4."));
  assert.ok(same("Morgan will send Gwen the three recent sales near 2214 Osage St by noon tomorrow."));
  for (const statement of ["Morgan will send Gwen four recent sales near 2214 Osage St on Monday, January 4.", "Morgan will send Gwen three recent sales near 1840 Field Ct on Monday, January 4.", "Morgan will send Gwen three recent sales near 2214 Osage St with a garage on Monday, January 4.", "Morgan will send Gwen recent sales near 2214 Osage St on Monday, January 4."]) assert.ok(!same(statement), statement);
  // rs-4: Dale's shortlist, as the model wrote it both times.
  const dale = "Ruth will email Dale four homes that fit by noon, Friday, December 25.";
  assert.ok(sameButDay("Ruth will email Dale four homes that fit by Monday, January 4.", dale));
  assert.ok(sameButDay("Ruth will email Dale the four homes that fit on Monday, January 4 instead of Friday.", dale));
  assert.ok(!sameButDay("Ruth will email Dale four homes with a garage that fit by Monday, January 4.", dale));
});

test("anew A2: a day said without a weekday drops the old one too, and a greeting does not", () => {
  for (const line of ["I'll have it in a week.", "It will be the 28th.", "Probably end of the week.", "Sometime in January.", "After my trip.", "When I'm back from Tucson.", "I'll do it this afternoon.", "First thing in the morning.", "It'll take a while.", "Let me finish the closing first.", "Not this week.", "Let's wait on that."]) {
    assert.ok(!keeps(PLAIN, [line], []), line);
    assert.ok(!keeps(PLAIN, ["Ok"], [line], null, [line]), line);
  }
  for (const line of ["Good morning! Ok, only with a garage.", "Connie said this morning that they need a garage.", "Homes that sold in the last six months.", "The one at 12 5th Ave NE has a garage."]) assert.ok(keeps(PLAIN, [line], []), line);
});

test("anew A2: only the day of the work itself may differ", () => {
  for (const [now, was] of [
    ["Ruth will email Dale the four homes next Tuesday.", "Ruth will email Dale the four homes by Monday, December 28."],
    ["Ruth will email Dale the four homes by 3 PM Tuesday so he can decide.", "Ruth will email Dale the four homes by noon on Monday, December 28 so he can decide."],
    ["Ruth will book the photographer for Tuesday, January 12 at 10 AM.", "Ruth will book the photographer for Thursday, January 7 at 10 AM."],
    ["Ruth will call the lender on Thursday, December 31.", "Ruth will call the lender on Monday, December 28."],
  ]) assert.ok(sameButDay(now, was), now);
  for (const [now, was] of [
    ["Ruth will send Dale the notes for the January 21 inspection.", "Ruth will send Dale the notes for the January 14 inspection."],
    ["Ruth will print the flyers for the open house on Saturday, January 16.", "Ruth will print the flyers for the open house on Saturday, January 9."],
    ["Ruth will send Dale the homes listed on January 11.", "Ruth will send Dale the homes listed on January 4."],
    ["Ruth will send Dale homes sold within three months.", "Ruth will send Dale homes sold within six months."],
    ["Ruth will send Dale directions to the 3 PM showing.", "Ruth will send Dale directions to the 2 PM showing."],
    ["Ruth will send Dale the tax bill for next year.", "Ruth will send Dale the tax bill for this year."],
    ["Ruth will send Tom the offer from Dale by Friday.", "Ruth will send Dale the offer from Tom by Friday."],
    // It does not say what about.
    ["Ruth will get back to Dale by Thursday, December 31.", "Ruth will get back to Dale by Monday, December 28."],
  ]) assert.ok(!sameButDay(now, was), now);
});

test("anew A2: she has work that was delivered, unless it is a new round of it or something to do again", () => {
  const has = (now: string, was: string, day: string | null = "2026-12-25") => hasItAlready(now, was, day, "2027-01-04", "2026-12-24");
  const [now, was] = ["Ruth will email Dale the four homes by Monday, January 4.", "Ruth will email Dale the four homes by Friday, December 25."];
  assert.ok(has(now, was));
  assert.ok(has(now, was, "2026-12-24"));
  assert.ok(has(now, "Ruth will email Dale the four homes.", null));
  // The old day is over: next week's list.
  assert.ok(!has(now, was, "2026-12-18"));
  assert.ok(!has("Ruth will book the photographer for Tuesday, January 12.", "Ruth will book the photographer for Friday, December 25."));
  assert.ok(!has("Ruth will call the lender by Monday, January 4.", "Ruth will call the lender by Friday, December 25."));
});

/** Dale's homes as Ruth promised them, and what the model made of the garage. */
const NOON = { statement: "Ruth will email Dale four homes that fit by noon on Saturday, December 26.", day: "2026-12-26" };
const GARAGE = "Ruth will only send Dale homes with a garage.";
const stays = (statement: string, said: string[], over: Partial<Parameters<typeof keepsDay>[1]> = {}, old = NOON) => keepsDay(old, { statement, said, before: [], around: [], condition: null, ...over });

test("rs2-2: by the park, in the evening sun and built after 2000 are no times", () => {
  const near = { before: ["Connie says they all need a garage."], around: ["Perfect. I will send you our bank letter by noon tomorrow."], others: ["Connie says they all need a garage.", "Perfect. I will send you our bank letter by noon tomorrow."] };
  for (const which of ["only homes with a garage, four homes that fit like the house by the park.", "only homes with a garage, four homes that fit like the house near the park.", "only homes with a garage by the lake.", "only homes in the evening sun.", "homes that were built after 2000.", "homes built before 1990."]) assert.ok(stays(`Ruth will send Dale ${which}`, ["Ok, I will only send you homes with a garage."], near), which);
  for (const when of ["by the end of the week", "by the 5th", "after 5 PM", "this evening", "in the evening", "by the weekend", "after the closing", "over the weekend", "after the holidays"]) assert.ok(!stays(`Ruth will send Dale homes with a garage ${when}.`, ["Ok"]), when);
});

test("rs2-7: the 11th, the end of the week, to push it, and a day in her own next line drop the old day", () => {
  for (const line of ["Garage. Let's say the 11th.", "Garage. End of the week.", "Garage. I'll have to push it."]) assert.ok(!stays(GARAGE, [line]), line);
  const lines = (next: string, between?: string) => [{ speaker: "Dale", text: "Connie wants a garage." }, { speaker: "Ruth", text: "Garage." }, ...(between ? [{ speaker: "Dale", text: between }] : []), { speaker: "Ruth", text: next }];
  const after = (next: string, between?: string) => stays(GARAGE, [], { ...heardAbout(lines(next, between), [1], "Ruth Ames", "Dale Finch") });
  assert.ok(!after("Actually it will be Monday."));
  assert.ok(!after("Actually it will be Monday.", "Great."));
  // Her next line about anything else.
  for (const line of ["See you Monday!", "The inspection is Monday.", "I'll call the lender Monday.", "I am off Monday."]) assert.ok(after(line), line);
  assert.ok(after("It will be Monday.", "When is the closing?"));
});

test("rv2-3: a day that moved for something else leaves the day of the promise alone", () => {
  // Ruth's letter to the stager, as the model wrote it before and after the photographer moved the photos.
  const letter = { statement: "Ruth will send the stager a letter saying the photos are on Thursday, January 14 by Monday, January 4.", day: "2027-01-04" };
  const now = "Ruth will send the stager a letter saying the photos are on Tuesday, January 19 at 10 AM.";
  const texts = [
    ["Harold", "The photographer moved the photos to Tuesday, January 19 at 10 AM."], ["Ruth", "Thanks, I have the new day."],
    ["Ruth", "The offer terms for 40 Oak Street will take longer. You will have them by Tuesday, January 5 instead of December 31."], ["Harold", "That is fine."],
  ].map(([speaker, text]) => ({ speaker, text }));
  assert.ok(stays(now, [], heardAbout(texts, [0, 1], "Ruth Ames", "Harold Benning"), letter));
  assert.ok(dayOfAnEvent(now, "2027-01-19"));
  assert.ok(!dayOfAnEvent(letter.statement, letter.day));
  for (const line of ["Garage. The inspection moved to Tuesday.", "Garage, got it. I'll call the lender Monday.", "Garage. Saturday at noon still works."]) assert.ok(stays(GARAGE, [line]), line);
  // His own Monday is not hers, and a day he asks for is.
  const his = (line: string) => stays(GARAGE, [line, "Ok"], { others: [line] });
  assert.ok(his("My mother comes on Monday. Only with a garage please."));
  assert.ok(!his("Only with a garage. Can you do it Monday instead?"));
  // Where the work is the photos or the showing itself, its day did move.
  assert.ok(!stays("Ruth will send Dale the photos.", ["The photos will be Monday."], {}, { ...NOON, statement: "Ruth will send Dale the photos by Saturday, December 26." }));
  assert.ok(!stays("Ruth will set up the showing of the condo.", ["The showing has to be Sunday."], {}, { ...NOON, statement: "Ruth will set up a showing of the condo for Saturday, December 26 at 2 PM." }));
});

test("rs2-1: too, also, as well, another, in addition, plus and more are a second job", () => {
  const second = (line: string) => secondJob("Ruth will send Ida the recent Riverside sales.", [line]);
  for (const line of ["I will send you the recent sales in Riverside too.", "I'll also pull Riverside.", "Riverside as well.", "I'll pull another set for Riverside.", "In addition I'll do Riverside.", "Plus Riverside.", "I will send you more sales.", "I'll do that one too."]) assert.ok(second(line), line);
  for (const line of ["It is too late for that.", "I need more time for Riverside.", "Another day then.", "No more than $450,000 in Riverside.", "Tuesday works too.", "I will send you Riverside. I'll also call the lender."]) assert.ok(!second(line), line);
});

test("rs2-6 and sw2-1: work she does again is new with a later day, and a name is no difference", () => {
  const has = (now: string, was: string, day: string | null, next: string, people: string[] = []) => hasItAlready(now, was, day, next, "2026-12-25", people);
  assert.ok(!has("Ruth will send Ida a market update by Friday, January 8.", "Ruth will send Ida a market update by Friday, January 1.", "2027-01-01", "2027-01-08"));
  assert.ok(has("Ruth will send Ida a market update by Thursday, December 31.", "Ruth will send Ida a market update by Friday, January 1.", "2027-01-01", "2026-12-31"));
  for (const what of ["send Ida the weekly report", "do a check in with Ida", "call Ida with an update", "book the photographer", "set up a showing of the condo"]) assert.ok(!has(`Ruth will ${what} on Friday, January 8.`, `Ruth will ${what} on Friday, January 1.`, "2027-01-01", "2027-01-08"), what);
  const [was, now] = ["Ruth will send three recent sales near 412 Alder Ct by Tuesday, December 29.", "Ruth will send June three recent sales near 412 Alder Ct by Monday, December 28."];
  assert.ok(!has(now, was, "2026-12-29", "2026-12-28"));
  assert.ok(has(now, was, "2026-12-29", "2026-12-28", ["Ruth Ames", "June Abbott"]));
  assert.ok(has(now.replace("June", "Lorna"), was, "2026-12-29", "2026-12-28", ["Ruth Ames", "Lorna Finch"]));
  // Two names that change places are a difference.
  assert.ok(!sameButDay("Ruth will send Tom the offer from Dale by Friday.", "Ruth will send Dale the offer from Tom by Friday.", ["Ruth Ames", "Dale Finch"]));
});

test("vp-1: what the letter says or holds is no day of the letter, and when it is sent is", () => {
  // Cora's two texts, with both notes as the model wrote them.
  const letter = { statement: "Ruth will send the stager a letter saying the photos are on Thursday, January 14, by Monday, January 4.", day: "2027-01-04" };
  const now = "Ruth will send the stager a letter saying the photos are on Tuesday, January 19 at 10 AM.";
  const after = (reply: string, cited: number[], cora = "The photographer moved the photos to Tuesday, January 19 at 10 AM.") => stays(now, [], heardAbout([{ speaker: "Cora", text: cora }, { speaker: "Ruth", text: reply }], cited, "Ruth Ames", "Cora Lane"), letter);
  for (const reply of [
    "Thanks, I have the new day for the letter to the stager.",
    "Ok, I will tell the stager January 19 in the letter.",
    "Got it, the letter will say January 19.",
    "I will put the new date in the letter to the stager.",
    "I will update the letter with the new time.",
    "I will update the letter with the new date.",
    "I will say in the letter that the photos are on January 19.",
    "Ok, I will change the date in the letter to January 19.",
    "Perfect, I will let the stager know it is January 19.",
    "January 19, noted for the letter.",
  ]) for (const cited of [[0, 1], [1], [0]]) assert.ok(after(reply, cited), `${reply} ${cited}`);
  for (const reply of [
    "I will send the letter on the 19th instead.",
    "I need until Wednesday for the letter.",
    "Let's move the letter to Tuesday.",
    "I will need another day for the letter.",
    "I will write the letter Tuesday.",
    // It says the new day, and it is done on another one.
    "I will update the letter with the new date by Wednesday.",
    "I will send the letter with the new date on Wednesday.",
    "The letter will say January 19 and go out Wednesday.",
    "I need until Wednesday to put the new date in the letter.",
  ]) for (const cited of [[0, 1], [1]]) assert.ok(!after(reply, cited), `${reply} ${cited}`);
  assert.ok(!after("Thanks, I have the new day for the letter.", [0, 1], "Can you send the letter to the stager on Wednesday instead?"));
});

test("vp-1: a goodbye in the same line names no day", () => {
  for (const line of ["Ok, homes with a garage. See you Monday!", "Ok, homes with a garage. Have a great weekend!"]) assert.ok(stays(GARAGE, [line]), line);
  for (const line of ["Ok, homes with a garage. I will have them when I see you Monday.", "Ok, homes with a garage. See you Monday with the list."]) assert.ok(!stays(GARAGE, [line]), line);
});

test("vp-3: more of what a home has is a detail, and more homes are a second job", () => {
  const second = (line: string) => secondJob("Ruth will send Dale homes with more storage and bedrooms.", [line]);
  for (const line of ["Ok, I will only send you homes with more storage.", "Ok, only homes with more bedrooms.", "Ok, homes with more than three bedrooms."]) assert.ok(!second(line), line);
  // "Too" cannot be told from "Riverside too".
  for (const line of ["Ok, a garage too then.", "I will send you three more homes.", "I'll come back with more homes."]) assert.ok(second(line), line);
});

test("e6: the day of a thing that is named beside the work is not the day of the promise", () => {
  const is = (statement: string, day = "2027-01-15") => dayOfAnEvent(statement, day);
  for (const statement of [
    "Ruth will send Vera a short summary of the offer of $462,000 for 9 Elm Street and the inspection on Friday, January 15 at 2 PM.",
    "Ruth will send Vera the price and the closing on January 15.",
    "Ruth will send Vera a note about the home inspection at 9 Elm Street on Friday, January 15.",
    "Ruth will send Vera a checklist for the open house on January 15.",
  ]) assert.ok(is(statement), statement);
  for (const statement of [
    "Ruth will send Vera a short summary of the offer by Friday, January 15.",
    "Ruth will send Vera the summary on Friday, January 15.",
    "Ruth will send Vera a summary before the inspection on January 15.",
    "Ruth will hold the open house on January 15.",
    "Ruth will book the photographer and the inspection on January 15.",
    "Ruth will send the comps and hold the open house on January 15.",
    "Ruth will send the notes about the inspection on January 12 by January 15.",
  ]) assert.ok(!is(statement), statement);
  const old = { statement: "Ruth will send Vera a short summary of the offer by Tuesday, December 29.", day: "2026-12-29" };
  const now = "Ruth will send Vera a short summary of the offer and the inspection on Friday, January 15 at 2 PM.";
  assert.ok(stays(now, ["The inspection moved to Friday, January 15 at 2 PM."], {}, old));
  assert.ok(!stays(now, ["The summary will take until Friday."], {}, old));
});

test("f12 f14 f27 f33: whose day it is, by what the work is", () => {
  const is = (statement: string) => dayOfAnEvent(statement, "2027-01-15");
  // To be there, to book it, or with a day of its own.
  for (const statement of [
    "Ruth will meet Connie at the house for the inspection on January 15.",
    "Ruth will be there for the inspection on January 15.",
    "Ruth will join Connie for the walkthrough on January 15.",
    "Ruth will help Connie with the walkthrough on January 15.",
    "Ruth will go with Connie to the inspection on January 15.",
    "Ruth will attend the closing on January 15.",
    "Ruth will be at the closing on January 15 at 2 PM.",
    "Ruth will come to the open house on January 15.",
    "Ruth will hold the open house on January 15.",
    "Ruth will host an open house on January 15.",
    "Ruth will meet Connie and Walt at 9 Elm Street for the appraisal on January 15.",
    "Ruth will send Walt the comps and meet Connie at the house for the inspection on January 15.",
    "Ruth will meet Connie at 2 PM for the inspection on January 15.",
    "Ruth will tour the condo with Connie and Walt on January 15.",
    "Ruth will show Connie the house on January 15.",
    "Ruth will have Patrick meet Connie at the house for the photo session on January 15.",
    "Ruth will walk through the house with Connie for the final walk-through on January 15.",
    "Ruth will be at the house with the inspector for the photos on January 15.",
    "Ruth will send Connie the summary on January 15.",
    "Ruth will send the summary by January 15.",
    "Ruth will send a summary before the inspection on January 15.",
    "Ruth will schedule the inspection on January 15.",
    "Ruth will book the photographer and the inspection on January 15.",
    "Ruth will book the photographer for the photo session on January 15.",
    "Ruth will ask the listing agent for a showing on January 15.",
    "Ruth will set up a showing for Connie on January 15.",
    "Ruth will have the inspection moved to January 15.",
    "Ruth will get the closing scheduled for January 15.",
    "Ruth will move the closing to January 15.",
    "Ruth will bring the papers to the closing on January 15.",
    "Ruth will email Walt the papers and sign at the closing on January 15.",
    "Ruth will send the flyers in time for the open house on January 15.",
    "Ruth will call the lender about the loan on January 15.",
    "Ruth will send the notes about the inspection on January 12 by January 15.",
    "Ruth will email Connie on January 15 about the closing.",
    "Ruth will send the listing for 9 Elm Street on January 15.",
    "Ruth will send Connie the inspection report on January 15.",
    "Ruth will email Connie the photos on January 15.",
    "Ruth will call Connie after the inspection on January 15.",
    "Ruth will pick up the keys at the closing on January 15.",
    "Ruth will meet Connie to go over the offer on January 15.",
    "Ruth will run the open house on January 15.",
    "Ruth will be at Connie's closing on January 15.",
    "Ruth will ask for a second showing of 13207 NE 129th Pl on January 15.",
    "Connie asked for a showing on January 15.",
    "Ruth will send a request for a showing on January 15.",
  ]) assert.ok(!is(statement), statement);
  // To send, to tell, to prepare or to find out: the day is the one of the thing.
  for (const statement of [
    "Ruth will tell the photographer that the photo visit for 41 Quail Ridge is now January 15 at 9 AM.",
    "Ruth will send Walt the offer summary with the $462,000 offer on 9 Elm Street and the inspection on January 15 at 2 PM.",
    "Ruth will send Vera the price and the closing on January 15.",
    "Ruth will send Vera a note about the home inspection at 9 Elm Street on January 15.",
    "Ruth will send Vera a checklist for the open house on January 15.",
    "Ruth will email Nora confirming the list price, the photo session on January 15 at 2 PM.",
    "Ruth will confirm the inspection on January 15.",
    "Ruth will remind Walt to be at the closing on January 15.",
    "Ruth will remind Walt of the closing on January 15.",
    "Ruth will remind Walt to attend the closing on January 15.",
    "Ruth will text Walt to meet the inspector for the inspection on January 15.",
    "Ruth will email Connie the summary of the offer and the inspection at 9 Elm Street, Unit 3, on January 15.",
    "Ruth will call the inspector about Connie's inspection on January 15.",
    "Ruth will prepare a checklist for the photo session at the Cholla St house on January 15.",
    "Ruth will look up the time of the appraisal on January 15.",
    "Ruth will order flyers for the open house on January 15.",
    "Ruth will book the stager for the open house on January 15.",
    "Ruth will meet Connie and send her the summary of the inspection on January 15.",
    "Ruth will ask Walt whether the closing on January 15 still works.",
    "Ruth will send a summary with the price and the inspection day, January 15.",
    "Ruth will send a summary of the price and the inspection, which is on January 15.",
    "Ruth will find a cleaner for the showing on January 15.",
    "Ruth will meet Connie with the checklist for the inspection on January 15.",
    "Ruth will ask Walt to sign the papers and attend the closing on January 15.",
    "Ruth will draft an email inviting neighbors to the open house on January 15.",
    "Ruth will send invitations to the open house on January 15.",
    "Ruth will write the text for the walk-through on January 15.",
    "Ruth will check the photos on January 15.",
    "Ruth will let Walt know the inspection is on January 15.",
    "Ruth will tell Connie the inspection moved to January 15.",
    "Ruth will get the address of the appraisal on January 15.",
    "Ruth will bring lunch for the open house on January 15.",
  ]) assert.ok(is(statement), statement);
  assert.equal(withoutThingsDays("Ruth will email Nora by Monday, December 28 confirming the photo session on Wednesday, December 30 at 2 PM.").replace(/\s+/g, " "), "Ruth will email Nora by Monday, December 28 confirming the photo session on ");
});

test("g11: to be at the thing is work for its day, whatever place or person stands between", () => {
  const is = (statement: string) => dayOfAnEvent(statement, "2027-01-15");
  for (const statement of [
    "Ida will meet Walt at the title company for the closing on Friday, January 15.",
    "Ruth will meet Vera at the escrow office for the closing on Friday, January 15.",
    "Ruth will meet Vera at the lawyer's office for the closing on Friday, January 15.",
    "Ruth will meet Vera at the bank for the closing on Friday, January 15.",
    "Ruth will meet Vera and the buyer's agent at the house for the inspection on Friday, January 15.",
    "Ruth will meet Walt and the buyer's agent at the house for the inspection on January 15.",
    "Ruth will meet Vera in the lobby for the showing on Friday, January 15.",
    "Ruth will meet Vera at the front door for the inspection on Friday, January 15.",
    "Ruth will meet Vera at the new house for the final walk-through on Friday, January 15.",
    "Ruth will be there early for the open house on Friday, January 15.",
    "Ruth will be present for the appraisal on January 15.",
    "Ruth will pick Vera up for the closing on Friday, January 15.",
    "Ruth will be at the title company with Vera for the closing on January 15.",
    "Ruth will join Vera by phone for the inspection on January 15.",
    "Ruth will meet the home inspector in front of the house for the inspection on January 15.",
    "Ruth will meet Vera at the condo on Oak Lane for the second showing on January 15.",
    "Ruth will come to the house for the inspection on January 15.",
    "Ruth will send Walt the papers and meet Vera at the title company for the closing on January 15.",
  ]) assert.ok(!is(statement), statement);
  // Work of its own beside it, or a time and no place.
  for (const statement of [
    "Ruth will meet Vera at the office to go over the checklist for the inspection on January 15.",
    "Ruth will meet Vera at the title company with the papers for the closing on January 15.",
    "Ruth will meet Vera and send her the checklist for the inspection on January 15.",
    "Ruth will meet Vera at the bank by Monday, January 4 for the closing on January 15.",
    "Ruth will meet Vera at the bank on Monday for the closing on January 15.",
    "Ruth will meet the deadline for the closing on January 15.",
    "Ruth will be in touch for the closing on January 15.",
    "Ruth will be at the office preparing the flyers for the open house on January 15.",
    "Ruth will pick up the keys for the closing on January 15.",
    "Ruth will pick a photographer for the photo session on January 15.",
    "Ruth will ask Walt to meet Vera at the title company for the closing on January 15.",
    "Ruth will remind Walt to be at the title company for the closing on January 15.",
  ]) assert.ok(is(statement), statement);
});

test("ed2-8: the closing day an offer names is not the day it has to be written", () => {
  for (const s of ["Judith will write the offer for 14 Birch Lane at $450,000 with closing on January 29.", "Ruth will write the offer for 14 Birch Lane with $450,000 and closing on Friday, January 29.", "Ruth will write an offer closing on January 29.", "Ruth will write the offer at $450,000, closing by January 29.", "Ruth will write the offer with a closing date of January 29."]) assert.ok(dayOfAnEvent(s, "2027-01-29"), s);
  // Its own day stays, also beside the closing, and so does the day Ruth is at the closing.
  assert.equal(withoutThingsDays("Ruth will send the offer by Monday, December 28 with closing on January 29.").replace(/\s+/g, " "), "Ruth will send the offer by Monday, December 28 with closing on .");
  assert.equal(dayOfAnEvent("Ruth will send the offer by Monday, December 28 with closing on January 29.", "2026-12-28"), false);
  for (const s of ["Ruth will be at closing on January 29.", "Ruth will attend the signing and closing on January 29.", "Ruth will be there for the walk-through and closing on January 29.", "Ruth will handle the paperwork and closing on January 29.", "Ruth will bring the contract with the disclosures to the signing and closing on January 29.", "Ruth will help Walt with closing on January 29.", "Ruth will schedule the walk-through and closing on January 29.", "Ruth will meet Walt at the title company for the closing on January 29.", "Ruth will send the closing checklist on January 29.", "Ruth will send the offer on January 29."]) assert.equal(dayOfAnEvent(s, "2027-01-29"), false, s);
});
