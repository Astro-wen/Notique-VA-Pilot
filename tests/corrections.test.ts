import test from "node:test"; import assert from "node:assert/strict";
import { dayAfterCorrection as d, withDay as w, withRealDates as r, summaryAfterCorrection as sum } from "@/lib/client/figures";
const S="2026-12-24", F="2026-12-25";
test("a corrected sentence that names another day moves the due day", () => {
 assert.equal(d("Send comps by Friday, December 25.","Send comps by Wednesday, December 30.",F,S),"2026-12-30");
 assert.equal(d("Send comps by Friday, December 25.","Send comps by wed, dec 30th.",F,S),"2026-12-30");
 assert.equal(d("Send comps by Friday, December 25.","Send three comps by Friday, December 25.",F,S),undefined);
 assert.equal(d("Send comps by Friday, December 25.","Send comps by January 5.",F,S),"2027-01-05");
 assert.equal(d("Send comps by Friday, December 25.","Send comps soon.",F,S),null);
 assert.equal(d("Send by Friday.","Send by Wednesday.",F,S),"2026-12-30");
 assert.equal(d("Sign next Tuesday at 2 p.m.","Sign next Wednesday at 2 p.m.","2026-12-29","2026-12-21"),"2026-12-30");
 assert.equal(d("Sign next Tuesday at 2 p.m.","Sign Monday, January 4 at 2 p.m.","2026-12-29",S),"2027-01-04");
 assert.equal(d("Send before the January 12 shoot.","Send before the January 14 shoot.","2027-01-10",S),undefined);
 assert.equal(d("Met December 20, send by December 25.","Met December 21, send by December 30.",F,S),"2026-12-30");
 assert.equal(d("Send comps.","Send comps by 12/30.",null,S),"2026-12-30");
 assert.equal(d("Send by December 25.","Send 3/4 acre lots by December 31, 2026.",F,S),"2026-12-31");
 assert.equal(d("Send by December 25.","Send by February 30.",F,S),null);
});
test("a due day picked by hand rewrites the date in the sentence", () => {
 assert.equal(w("Send comps by Friday, December 25.",F,"2026-12-30",S),"Send comps by Wednesday, December 30.");
 assert.equal(w("Send by Fri, Dec. 25th, 2026 at noon.",F,"2027-01-02",S),"Send by Sat, Jan. 2nd, 2027 at noon.");
 assert.equal(w("Send by next Friday.",F,"2026-12-30",S),"Send by Wednesday, December 30.");
 assert.equal(w("Send by 12/25.",F,"2026-12-30",S),"Send by 12/30.");
 assert.equal(w("Before the January 12 shoot.","2027-01-10","2027-01-11",S),"Before the January 12 shoot.");
 assert.equal(w("Send by May 5.","2027-05-05","2027-06-05",S),"Send by June 5.");
});
test("the summary keeps everything a correction did not make untrue", () => {
 const t="Denise and Ray are listing Alder Court at $785,000, and would take $765,000. They still owe $212,000 on it. She signs at 2 p.m. at the house. Dr. Lee looks on Friday.";
 const n=(statement: string, quotes: string, corrected=true)=>({statement,quotes,corrected});
 assert.equal(sum(t,[n("They owe $221,000.","we still owe about 212"),n("List at $785K on Friday, December 25","",false)]),t.replace("They still owe $212,000 on it. ",""));
 assert.equal(sum("List at $785,000, maybe $765,000.",[n("They owe $221,000.","we still owe about 212k")]),"List at $785,000, maybe $765,000.");
 assert.equal(sum(t,[n("They owe $221,000.","212",false)]),t);
 assert.equal(sum("Ray wants $785,000, Denise $765,000.",[n("They owe $221,000.","Ray wants 785 but I would take 765. We owe 212,000 on it."),n("Ray wants $785,000.","",false)]),"Ray wants $785,000, Denise $765,000.");
 assert.equal(sum("Ray wants $785,000. They owe $212,000.",[n("They owe $221,000.","Ray wants 785 but I would take 765. We owe 212,000 on it."),n("Ray wants $785,000.","",false)]),"Ray wants $785,000.");
 assert.equal(sum("Send by Friday. All good.",[n("Send by Wednesday, December 30.","I will send 3 comps by tomorrow")]),"All good.");
 assert.equal(sum("Send by Friday. Photos January 12.",[n("Send by Wednesday, December 30.","I'll send comps by Friday")]),"Photos January 12.");
});

const B = "Send comps by Friday, December 25.";
test("words typed now count from today, not from the note's old day", () => {
 for (const [typed, day, today = S] of [
  ["Send comps tomorrow.", "2026-12-28", "2026-12-27"], ["Send comps today.", S], ["Send comps tonight at 8 PM.", S], ["Send comps this afternoon.", S],
  ["Send comps the day after tomorrow.", "2026-12-26"], ["Send comps by next Tuesday.", "2026-12-29"], ["Send comps by tues", "2026-12-29"], ["Send comps by next Friday.", "2027-01-01"],
  ["Send comps by the 30th.", "2026-12-30"], ["Send comps by end of day Monday", "2026-12-28"], ["Send tomorrow's comps by December 30.", "2026-12-30"],
 ] as const) assert.equal(d(B, typed, F, S, today), day, typed);
 assert.equal(d(B, "Send comps by tomorrow.", F, S), undefined);
 assert.equal(d("Send by Monday, January 11.", "Send by next Tuesday.", "2027-01-11", S), "2026-12-29");
 assert.equal(d("Send by Wednesday, January 6.", "Send by next Tuesday.", "2027-01-06", S), "2026-12-29");
 assert.equal(d(B, "Send by next Tuesday.", F, S), "2026-12-29");
 // "Next Tuesday" was in the note already and still means what it did.
 assert.equal(d("Sign the papers next Tuesday.", "Sign the paper next Tuesday.", "2027-01-05", "2026-12-22", S), undefined);
 assert.equal(d("Walt will sign next Tuesday at 2 PM.", "Walt will sign tomorrow at 2 PM.", "2026-12-29", "2026-12-22", S), F);
 assert.equal(d(B, "Send comps by Friday, December 25. They toured last Monday.", F, S), undefined);
});
test("with the old day still in the sentence the one behind by or before decides", () => {
 for (const typed of ["Send comps by Wednesday, December 30, not Friday, December 25.", "Send comps, not by Friday, December 25 but by Dec 30.", "Pull comps before December 30. Dana tours on Friday, December 25.", "Dana tours on Friday, December 25. Pull comps by December 30.", "Send comps no later than Dec 30, instead of Friday, December 25.", "Moved from Friday, December 25 to December 30.", "Send comps on December 30 for the December 25 tour."])
  assert.equal(d(B, typed, F, S), "2026-12-30", typed);
 assert.equal(d(B, "Send comps by Friday, December 25. Dana tours on December 30.", F, S), undefined);
 assert.equal(d("Sign on December 29, before January 5.", "Sign on December 29, before January 6.", "2026-12-29", S), undefined);
});
test("a sentence that no longer names its day keeps none", () => {
 for (const typed of ["Send comps.", "Send comps by the end of January.", "Send comps, not on Friday, December 25."]) assert.equal(d(B, typed, F, S), null, typed);
 assert.equal(d("Send comps.", "Send three comps.", F, S), undefined);
});
test("the day of an event is not the day of a promise", () => {
 assert.equal(d("Book a photographer.", "Book a photographer for the January 12 shoot.", null, S), undefined);
 assert.equal(d("Confirm the closing.", "Confirm the closing moved to February 3.", null, S), undefined);
 assert.equal(d("Book a photographer.", "Book a photographer tomorrow for the January 12 shoot.", null, S), F);
});
test("a relative word is saved as the real date", () => {
 assert.equal(r(B, "Send comps tomorrow.", F, S), "Send comps Friday, December 25.");
 assert.equal(r(B, "Send comps by tonight.", F, S), "Send comps by Thursday, December 24 at night.");
 assert.equal(r(B, "Sign tomorrow afternoon at 2 PM.", F, S), "Sign Friday, December 25 at 2 PM.");
 assert.equal(r(B, "Send comps by Tuesday.", F, S), "Send comps by Tuesday, December 29.");
 assert.equal(r(B, "Send comps by Friday.", F, S), "Send comps by Friday, December 25.");
 assert.equal(r(B, "Send comps by Friday, December 25. They toured Monday.", F, S), "Send comps by Friday, December 25. They toured Monday.");
 assert.equal(r(B, "Send comps by Friday, December 25 with today's prices.", F, S), "Send comps by Friday, December 25 with today's prices.");
 assert.equal(w("Send by tomorrow.", F, "2026-12-30", S, { before: B, due: F, today: S }), "Send by Wednesday, December 30.");
 assert.equal(w("Send by December 25. Dana tours on December 25.", F, "2026-12-30", S), "Send by December 30. Dana tours on December 25.");
});
test("with the old wording known the summary takes the new figure or word", () => {
 const after = (t: string, before: string, statement: string, ...others: string[]) => sum(t, [{ statement, before, corrected: true, quotes: "" }, ...others.map((o) => ({ statement: o, corrected: false, quotes: "" }))], S);
 for (const [t, before, now, want, ...others] of [
  ["Dana wants 3 bedrooms under $900,000. She has a dog.", "Dana wants 3 bedrooms under $900,000.", "Dana wants 4 bedrooms under $900,000.", "Dana wants 4 bedrooms under $900,000. She has a dog."],
  ["Dana wants a three-bedroom home. She has a dog.", "Dana wants 3 bedrooms.", "Dana wants 4 bedrooms.", "Dana wants a four-bedroom home. She has a dog."],
  ["June wants to list at $489,000 and owes $187,000. They want to be out by March.", "They will list at $489,000.", "They will list at $479,000, not $489,000.", "June wants to list at $479,000 and owes $187,000. They want to be out by March.", "They owe $187,000."],
  ["Morgan will send comps by Friday, and a quote by January 6, 2027.", B, "Send comps by Wednesday, December 30.", "Morgan will send comps by Wednesday, December 30, and a quote by January 6, 2027."],
  ["Joan wants a condo. Joan has a dog.", "Joan wants a condo.", "Joann wants a condo.", "Joann wants a condo. Joann has a dog."],
  ["Dana wants to rent in Edmonds.", "Dana wants to rent in Edmonds.", "Dana wants to buy in Edmonds.", "Dana wants to buy in Edmonds."],
  ["Ray wants $785,000. The house next door sold for $785,000.", "Ray wants $785,000.", "Ray wants $795,000.", "Ray wants $795,000. The house next door sold for $785,000.", "The house next door sold for $785,000."],
 ] as const) assert.equal(after(t, before, now, ...others), want);
});
test("a sentence that cannot be put right goes, and nothing starts in mid air", () => {
 const after = (t: string, before: string, statement: string) => sum(t, [{ statement, before, corrected: true, quotes: "" }], S);
 assert.equal(after("Dana has a dog. The budget is $900,000.", "Dana has a dog.", "Dana has no dog."), "The budget is $900,000.");
 assert.equal(after("Dana has a dog. She wants a yard.", "Dana has a dog.", "Dana has no dog."), "");
 assert.equal(after("Dana lives in Edmonds. The rate is 6.25%. It may drop.", "The rate is 6.25%.", "The rate is not known."), "Dana lives in Edmonds.");
 assert.equal(after("They list at $489,000, down to $479,000 later. All good.", "They list at $489,000.", "They list at $479,000."), "All good.");
 assert.equal(after("Dana wants a pool.", "Dana wants a pool.", "Dana wants a pool and a shed."), "Dana wants a pool.");
});
test("a day that changed without a word in the note changes in the summary too", () => {
 assert.equal(sum("Morgan will send comps by Friday.", [{ statement: "Send comps.", before: B, corrected: true, quotes: "", day_before: F, day: "2026-12-30" }], S), "Morgan will send comps by Wednesday, December 30.");
 const note = { statement: "Morgan will send the comps to Mavis.", before: "Morgan will send the comps to Mavis.", corrected: true, quotes: "", day_before: F };
 assert.equal(sum("Morgan will send comps to Mavis by Friday, December 25.", [{ ...note, day: "2026-12-30" }], S), "Morgan will send comps to Mavis by Wednesday, December 30.");
 assert.equal(sum("Morgan will send comps to Mavis by Friday, December 25.", [{ ...note, day: null }], S), "");
});
