import assert from "node:assert/strict";
import { test } from "node:test";
import { anotherJob, madeAnew, ownDay, settledAnew, type OpenPromise } from "@/lib/server/anew";

// Which open promise a new one without a day is, and the day a sentence names. The whole way is in tests/followed.test.ts.
const task = (title: string, category = "Listing shortlist", description = "") => ({ title, category, description, est_minutes: null });
const DALE: OpenPromise = { id: "dale", statement: "Ruth will email Dale four homes that fit by noon, Friday, December 25.", day: "2026-12-25", suggested_task: task("Build a shortlist of four homes like the one by the park") };
const GARAGE = { statement: "Ruth will send Dale only homes with a garage, four that fit by noon, Friday, December 25.", suggested_task: task("Build a shortlist of four homes with a garage like the one by the park", undefined, "Find four homes for sale similar to the one in the neighborhood by the park"), said: ["Ok, I will only send you homes with a garage."], before: ["Connie says they all need a garage."], around: ["Connie says they all need a garage."], condition: null };
const is = (over: Partial<typeof GARAGE>, open: OpenPromise[] = [DALE]) => madeAnew({ ...GARAGE, ...over }, open, ["Ruth Ames", "Dale Finch"])?.id ?? null;

test("rs-1: a promise that names the day and hour of one open promise of the same work is that promise", () => {
  assert.equal(is({}), "dale");
  assert.equal(is({ statement: "Ruth will send Dale only homes with a garage." }), "dale");
  // Lines that would move the day do not count against a sentence that writes it out.
  assert.equal(is({ said: ["Friday at noon still works, but only with a garage."] }), "dale");
});

test("rs-1: two that fit, other work, another day or hour and another home are none", () => {
  assert.equal(is({}, [DALE, { ...DALE, id: "second" }]), null);
  // The day it names says which of two it is.
  assert.equal(is({}, [DALE, { ...DALE, id: "monday", statement: "Ruth will email Dale homes that fit by Monday, December 28.", day: "2026-12-28" }]), "dale");
  for (const over of [
    { statement: "Ruth will send Dale the name of a lender by noon, Friday, December 25.", suggested_task: task("Find a lender", "Research") },
    { statement: "Ruth will send Dale the flyers for the open house by noon, Friday, December 25.", suggested_task: task("Order the flyers") },
    { statement: "Ruth will send Dale only homes with a garage by Monday, December 28." },
    { statement: "Ruth will send Dale only homes with a garage by 5 PM, Friday, December 25." },
    { statement: "Ruth will send Dale only homes with a garage.", said: ["Ok, Saturday then."] },
  ]) assert.equal(is(over), null, over.statement);
  const [oak, elm] = ["12 Oak St", "40 Elm St"].map((home) => ({ statement: `Ruth will send Dale the disclosures for ${home} by Friday, December 25.`, suggested_task: task("Get the disclosures", "Document prep") }));
  assert.equal(is(oak, [{ ...elm, id: "elm", day: "2026-12-25" }]), null);
  assert.equal(is(oak, [{ ...oak, id: "oak", day: "2026-12-25" }]), "oak");
  assert.equal(is({}, [{ ...DALE, day: null }]), null);
});

test("rs-1: the day a promise names for its own work, and no other", () => {
  const day = (statement: string) => ownDay(statement, "2026-12-24");
  for (const [statement, ymd] of [
    [GARAGE.statement, "2026-12-25"],
    ["Ruth will send Dale the comps by Saturday, January 2.", "2027-01-02"],
    ["Ruth will call the lender on Monday, December 28.", "2026-12-28"],
    ["Ruth will set up the second showing of the Wolcott bungalow for Sunday, December 27 at 2 PM, since Tom has to work Saturday.", "2026-12-27"],
  ]) assert.equal(day(statement), ymd, statement);
  for (const statement of [
    "Ruth will send comps so Connie can close by January 29.",
    "Ruth will send Dale the notes for the January 14 inspection.",
    "Ruth will send Dale the two homes that were listed on January 4.",
    "Ruth will send Dale the comps by December 28 or 29.",
    "Ruth will send Dale the comps by Monday, December 28 and the flyers by Tuesday, December 29.",
    "Ruth will send Dale the comps, moved from Friday, December 25.",
    "Ruth will send Dale the comps next Tuesday.",
    "Ruth will send Dale the comps by Friday.",
  ]) assert.equal(day(statement), null, statement);
});

test("anew A1: the same sentence with another day is the one open promise it fits, whatever the task is called", () => {
  const open: OpenPromise = { id: "monday", statement: "Ruth will email Dale the four homes by Monday, December 28.", day: "2026-12-28", suggested_task: task("Pull four homes for Dale") };
  const note = { statement: "Ruth will email Dale the four homes by Tuesday, December 29.", follow_up_date: "2026-12-29" as string | null, suggested_task: task("Send the listings", "Research"), said: ["I will email you the four homes Tuesday."], before: [], around: [], condition: null };
  const to = (over: Partial<typeof note>, all: OpenPromise[] = [open]) => madeAnew({ ...note, ...over }, all, ["Ruth Ames", "Dale Finch"])?.id ?? null;
  assert.equal(to({}), "monday");
  // The day is in the sentence and not in its field, or it can be two days.
  assert.equal(to({ follow_up_date: null }), "monday");
  assert.equal(to({ follow_up_date: null, statement: "Ruth will email Dale the four homes next Tuesday." }), "monday");
  assert.equal(to({}, [open, { ...open, id: "second", day: "2026-12-30" }]), null);
  assert.equal(to({}, [open, { ...open, id: "other", statement: "Ruth will email Dale the comps by Monday, December 28." }]), "monday");
  // With a day of its own nothing but the same words will do.
  assert.equal(to({ statement: "Ruth will email Dale the four homes with a garage by Tuesday, December 29." }), null);
  assert.equal(to({ statement: "Ruth will email Dale the five homes by Tuesday, December 29." }), null);
  // Not a word of another day.
  const bare = { ...open, statement: "Ruth will email Dale the four homes.", day: null };
  assert.equal(to({ statement: bare.statement, follow_up_date: null }, [bare]), null);
  assert.equal(to({}, [bare]), "monday");
  // The same words about two homes.
  const papers = { ...open, statement: "Ruth will send Dale the disclosures by Monday, December 28.", suggested_task: task("Get the disclosures for 12 Oak St") };
  assert.equal(to({ statement: "Ruth will send Dale the disclosures by Tuesday, December 29.", suggested_task: task("Get the disclosures for 40 Elm St") }, [papers]), null);
});

test("anew A2: further work, a part of the work and work with the same kind of title are not the open promise", () => {
  const same = (statement: string, title: string, was: string, before: string, category = "Research") =>
    madeAnew({ statement, suggested_task: task(title, category), said: ["Ok."], before: [], around: [], condition: null }, [{ id: "x", statement: was, day: "2026-12-25", suggested_task: task(before, category) }], ["Ruth Ames", "Dale Finch"])?.id ?? null;
  for (const [now, title, was, before] of [
    ["Ruth will also send Dale three more homes with a garage.", "Find homes with a garage", "Ruth will send Dale homes by Friday, December 25.", "Find homes"],
    ["Ruth will send Dale the contract for the second house.", "Get the contract", "Ruth will send Dale the contract by Friday, December 25.", "Get the contract"],
    ["Ruth will tell Dale what prices in Tacoma look like.", "Research prices in Tacoma", "Ruth will send Dale recent sales near his house by Friday, December 25.", "Pull recent sales near the house"],
    ["Ruth will send Dale the disclosures.", "Get the disclosures", "Ruth will send Dale the comps and the disclosures by Friday, December 25.", "Pull the comps and the disclosures"],
    ["Ruth will call Dale.", "Call Dale", "Ruth will call Dale's lender by Friday, December 25.", "Call the lender"],
  ]) assert.equal(same(now, title, was, before), null, now);
  assert.equal(same("Ruth will send Dale homes for no more than $450,000.", "Find homes", "Ruth will send Dale homes by Friday, December 25.", "Find homes"), "x");
});

test("anew A2: the day of a listing, of an open house or of somebody else is not the day of the work", () => {
  const day = (statement: string) => ownDay(statement, "2026-12-24");
  for (const statement of [
    "Ruth will send Dale the homes listed on January 4.",
    "Ruth will send Dale the notes for the inspection on January 14.",
    "Ruth will send Dale the numbers for the closing on January 29.",
    "Ruth will send the comps and Dale will answer by January 4.",
  ]) assert.equal(day(statement), null, statement);
  for (const statement of ["Ruth will have the papers delivered on January 4.", "Ruth will get the photos and will send them by January 4.", "Ruth will send Dale the forms on January 4.", "Ruth will hold the open house on January 4.", "Ruth will send the flyers before the open house on January 4."]) assert.equal(day(statement), "2027-01-04", statement);
});

test("rs2-1: the same kind of work is not the same job", () => {
  const to = (now: string, title: string, said: string, was: string, before: string, category = "Research") => {
    const note = { statement: now, suggested_task: task(title, category), said: [said], before: [], around: [], condition: null };
    const old = { statement: was, suggested_task: task(before, category) };
    const names = ["Ruth Ames", "Dale Finch"];
    return [madeAnew(note, [{ ...old, id: "x", day: "2027-01-08" }], names)?.id ?? null, settledAnew(note, note, old, names)];
  };
  // The checker's five pairs, and the two texts of Ida. The second answer is for an older promise the model calls settled.
  for (const [now, title, said, was, before, category] of [
    ["Ruth will send Dale the recent Riverside sales.", "Pull recent house sales in Riverside", "I will send you the recent sales in Riverside too.", "Ruth will send Dale the recent Maplewood sales by Friday, January 8.", "Pull recent house sales in Maplewood"],
    ["Ruth will send Dale recent sales in Riverside.", "Pull recent sales in Riverside", "I will pull the recent sales in Riverside.", "Ruth will send Dale recent sales in Maplewood by Friday, January 8.", "Pull recent sales in Maplewood"],
    ["Ruth will send Dale the HOA pet rules.", "Find the HOA pet rules", "I'll send you the HOA pet rules.", "Ruth will send Dale the HOA fee history by Friday, January 8.", "Find the HOA fee history"],
    ["Ruth will send Dale three inspectors.", "List three inspectors", "I'll send you three inspectors.", "Ruth will send Dale the inspection repair list by Friday, January 8.", "Write the inspection repair list"],
    ["Ruth will send Dale a price reduction plan for his home.", "Draft a price reduction plan", "I'll send you a price plan for your place.", "Ruth will send Dale recent sales near his home by Friday, January 8.", "Pull recent sales near his home"],
  ]) assert.deepEqual(to(now, title, said, was, before, category), [null, false], now);
  const fit = "Ruth will email Dale four homes that fit by noon on Friday, January 8.";
  assert.deepEqual(to("Ruth will send Dale homes for his mother.", "Build a shortlist of homes for Dale's mother", "I'll send you some homes for your mother.", fit, "Build a shortlist of four homes like the one by the park", "Listing shortlist"), [null, false]);
  // The garage is a detail of the same homes, also when the model writes the old day into its field.
  assert.deepEqual(to("Ruth will only send Dale homes with a garage.", "Find homes with a garage", "Ok, I will only send you homes with a garage.", fit, "Build a shortlist of four homes like the one by the park", "Listing shortlist"), ["x", true]);
  assert.equal(is({ statement: "Ruth will email Dale four homes with a garage that fit by noon, Friday, December 25.", follow_up_date: "2026-12-25" } as Partial<typeof GARAGE>), "dale");
  // Less than the old one is not the old one.
  assert.equal(to("Ruth will send Dale the sales.", "Pull the sales", "I'll send the sales.", "Ruth will send Dale the recent Maplewood sales by Friday, January 8.", "Pull recent sales in Maplewood")[0], null);
});

test("sw2-1: the names of the client and the User are no difference between two promises", () => {
  const open: OpenPromise = { id: "sales", statement: "Ruth will send three recent sales near 412 Alder Ct by Tuesday, December 29.", day: "2026-12-29", suggested_task: task("Pull three recent comparable sales near 412 Alder Ct", "Research") };
  const note = { statement: "Ruth will send June three recent sales near 412 Alder Ct by Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: task("Pull three recent sales near 412 Alder Ct", "Comparison table"), said: ["Yes, I will send you the three sales by Monday, December 28."], before: [], around: [], condition: null };
  assert.equal(madeAnew(note, [open], ["Ruth Ames", "June Abbott"])?.id, "sales");
  assert.equal(madeAnew(note, [open], ["Ruth Ames", "Lorna Finch"]), null);
});

test("vp-2: somebody or somewhere a bare promise does not name is a second job, also in small letters", () => {
  const bare = (statement: string, title: string): OpenPromise => ({ id: "bare", statement, day: "2026-12-25", suggested_task: task(title) });
  const next = (statement: string, title: string, open: OpenPromise) => madeAnew({ statement, suggested_task: task(title), said: [], before: [], around: [], condition: null }, [open], ["Ruth Ames", "Dale Finch"])?.id ?? null;
  const homes = bare("Ruth will send Dale homes by Friday, December 25.", "Find homes");
  for (const [statement, title] of [
    ["Ruth will send Dale homes for his tenant by Friday, December 25.", "Find homes for his tenant"],
    ["Ruth will send Dale homes for his coworker by Friday, December 25.", "Find homes for his coworker"],
    ["Ruth will send Dale homes for a summer place at the lake by Friday, December 25.", "Find homes at the lake"],
  ]) assert.equal(next(statement, title, homes), null, statement);
  const sales = bare("Ruth will send Dale recent sales by Friday, December 25.", "Pull recent sales");
  assert.equal(next("Ruth will send Dale recent sales in downtown by Friday, December 25.", "Pull recent sales in downtown", sales), null);
  // A detail of the same work is still the same promise.
  assert.equal(next("Ruth will send Dale only homes with a garage by Friday, December 25.", "Find homes with a garage", homes), "bare");
});

test("vp-2: another kind, person or place is a second job, and a price, a time or the client's own name is a detail", () => {
  const next = (was: string, now: string) => madeAnew({ statement: `Ruth will ${now}.`, suggested_task: task("Pull them"), said: ["Ok."], before: [], around: [], condition: null }, [{ id: "old", statement: `Ruth will ${was} by Friday, December 25.`, day: "2026-12-25", suggested_task: task("Pull them") }], ["Ruth Ames", "Dale Finch"])?.id ?? null;
  for (const [was, now] of [
    ["send Dale recent sales in Maplewood", "send Dale recent condo sales in Maplewood"],
    ["email Dale four homes that fit", "email Dale four rental homes that fit"],
    ["send Dale recent sales", "send Dale recent downtown sales"],
    ["send Dale homes", "send Dale homes for Dale's tenant"],
    ["send Dale homes", "send Dale homes for two friends"],
    ["send Dale homes", "send Dale homes for his tenant in the morning"],
  ]) assert.equal(next(was, now), null, now);
  for (const [was, now] of [
    ["send Dale homes", "send Dale homes for no more than $450,000"],
    ["send Dale homes", "send Dale homes for under $450,000"],
    ["send Dale homes", "send Dale homes at or under $450,000"],
    ["send Dale homes", "send Dale homes in his price range"],
    ["send Dale homes", "send Dale homes in the morning"],
    ["send Dale homes", "send Dale homes at noon"],
    ["send Dale homes", "send Dale homes in two weeks"],
    ["send the homes", "send the homes for Dale"],
    ["send Dale recent sales in Maplewood", "send Dale recent sales in Maplewood with a garage"],
    ["send Dale homes", "send Dale homes with more storage"],
    ["send Dale homes", "send Dale and Connie homes with a garage"],
  ]) assert.equal(next(was, now), "old", now);
});

test("linked by the model: somebody or somewhere else is another job, unless she says it takes the place of the old one", () => {
  const other = (was: string, now: string, said = "Ok.") => anotherJob({ statement: `Ruth will ${now}.`, suggested_task: task("Pull them"), said: [said] }, { statement: `Ruth will ${was} by Friday, December 25.`, suggested_task: task("Pull them") }, ["Ruth Ames", "Dale Finch"]);
  for (const [was, now] of [["send Dale homes", "send Dale homes for his mother"], ["send Dale recent sales in Maplewood", "send Dale recent sales in Riverside"], ["send Dale homes", "send Joan three homes"]]) assert.ok(other(was, now), now);
  for (const [was, now, said] of [
    ["send Dale recent sales in Maplewood", "send Dale recent sales in Riverside", "I will look in Riverside instead."],
    ["send Dale homes", "send Dale only homes near a school"],
    ["send Dale homes", "send Dale homes near a school", "Ok, I'll only send you homes near a school."],
    ["send Dale the comps", "send Dale the comps by Monday, December 28, since Tom has to work"],
    ["send the stager a letter saying the photos are on January 14", "send the stager a letter saying the photos are at the lake house"],
    ["send Dale comps", "send Dale comps for a $479,000 list price"],
  ]) assert.ok(!other(was, now, said), now);
});
