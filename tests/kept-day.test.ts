import assert from "node:assert/strict";
import { test } from "node:test";
import { hasItAlready, keepsDay, sameButDay } from "@/lib/server/keptday";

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
  const has = (now: string, was: string, day: string | null = "2026-12-25") => hasItAlready(now, was, day, "2026-12-24");
  const [now, was] = ["Ruth will email Dale the four homes by Monday, January 4.", "Ruth will email Dale the four homes by Friday, December 25."];
  assert.ok(has(now, was));
  assert.ok(has(now, was, "2026-12-24"));
  assert.ok(has(now, "Ruth will email Dale the four homes.", null));
  // The old day is over: next week's list.
  assert.ok(!has(now, was, "2026-12-18"));
  assert.ok(!has("Ruth will book the photographer for Tuesday, January 12.", "Ruth will book the photographer for Friday, December 25."));
  assert.ok(!has("Ruth will call the lender by Monday, January 4.", "Ruth will call the lender by Friday, December 25."));
});
