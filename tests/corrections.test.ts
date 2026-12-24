import test from "node:test"; import assert from "node:assert/strict";
import { dayAfterCorrection as d, withDay as w, summaryAfterCorrection as sum } from "@/lib/client/figures";
const S="2026-12-24", F="2026-12-25";
test("a corrected sentence that names another day moves the due day", () => {
 assert.equal(d("Send comps by Friday, December 25.","Send comps by Wednesday, December 30.",F,S),"2026-12-30");
 assert.equal(d("Send comps by Friday, December 25.","Send comps by wed, dec 30th.",F,S),"2026-12-30");
 assert.equal(d("Send comps by Friday, December 25.","Send three comps by Friday, December 25.",F,S),undefined);
 assert.equal(d("Send comps by Friday, December 25.","Send comps by January 5.",F,S),"2027-01-05");
 assert.equal(d("Send comps by Friday, December 25.","Send comps soon.",F,S),undefined);
 assert.equal(d("Send by Friday.","Send by Wednesday.",F,S),"2026-12-30");
 assert.equal(d("Sign next Tuesday at 2 p.m.","Sign next Wednesday at 2 p.m.","2026-12-29","2026-12-21"),"2026-12-30");
 assert.equal(d("Sign next Tuesday at 2 p.m.","Sign Monday, January 4 at 2 p.m.","2026-12-29",S),"2027-01-04");
 assert.equal(d("Send before the January 12 shoot.","Send before the January 14 shoot.","2027-01-10",S),undefined);
 assert.equal(d("Met December 20, send by December 25.","Met December 21, send by December 30.",F,S),"2026-12-30");
 assert.equal(d("Send comps.","Send comps by 12/30.",null,S),"2026-12-30");
 assert.equal(d("Send by December 25.","Send 3/4 acre lots by December 31, 2026.",F,S),"2026-12-31");
 assert.equal(d("Send by December 25.","Send by February 30.",F,S),undefined);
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
