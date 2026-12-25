import assert from "node:assert/strict";
import { test } from "node:test";
import { madeAnew, ownDay, type OpenPromise } from "@/lib/server/anew";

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
