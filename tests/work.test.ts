import assert from "node:assert/strict";
import { test } from "node:test";
import { askAboutNote, checkinItems, type CheckinRows } from "@/lib/server/checkin";
import { conversationProblem, draftProblem, watchProblem } from "@/lib/server/log";
import { withoutSource } from "@/lib/server/pipeline";
import { isHoliday, nextBusinessDayNine } from "@/lib/server/time";
import { corrected, correctionLine, dayNamed, moveDay, sameWork, withCorrection } from "@/lib/server/work";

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

test("a sentence names one day, or none", () => {
  const named = (t: string) => dayNamed(t, "2026-12-23");
  assert.equal(named("Morgan will send Priya four homes by tomorrow, Thursday, December 24, at 5 PM."), "2026-12-24");
  assert.equal(named("Morgan will call on Jan 4."), "2027-01-04");
  assert.equal(named("Send comps by Friday, December 25 for the signing on January 3."), "2026-12-25");
  for (const t of ["Send four homes by tomorrow at 5.", "Send it by Friday.", "Tour between December 28 and December 30.", "Pull the sales since December 2."]) assert.equal(named(t), null, t);
});

const SAID = "2026-12-24";
/** Friday, December 25 to Wednesday, December 30. */
const moved = (t: string) => moveDay(t, "2026-12-25", "2026-12-30");

test("a deadline is changed the way the text writes it", () => {
  assert.equal(moved("By Fri, Dec. 25 at 5 PM, or before December 25th, 2026."), "By Wed, Dec. 30 at 5 PM, or before December 25th, 2026.");
  assert.equal(moved("Due December 25th, 2026."), "Due December 30, 2026.");
  assert.equal(moved("No later than Friday, December 25. Due 12/25/26 or by 12/25/2026."), "No later than Wednesday, December 30. Due 12/30/26 or by 12/30/2026.");
  assert.equal(moved("Send by 12/25."), "Send by 12/30.");
  assert.equal(moved("Wait until December 25."), "Wait until December 30.");
  assert.equal(moved("Send by tomorrow, Friday, December 25, at 5."), "Send by Wednesday, December 30, at 5.");
  assert.equal(moveDay("Send by Friday, January 1.", "2027-01-01", "2027-01-05"), "Send by Tuesday, January 5.");
  assert.equal(moveDay("Send by 1/2 or by 01/02.", "2027-01-02", "2027-01-05"), "Send by 1/5 or by 1/5.");
});

test("only the deadline moves, never another day in the text", () => {
  // What the reviewer ran, a to e.
  assert.equal(moved("Pull comps by Friday, December 25. Dana tours 55 Alder on Friday, December 25 at noon."), "Pull comps by Wednesday, December 30. Dana tours 55 Alder on Friday, December 25 at noon.");
  assert.equal(moved("Pull comps by Friday, December 25. The open house is on Friday."), "Pull comps by Wednesday, December 30. The open house is on Friday.");
  assert.equal(moveDay("The inspection is on Friday. Send comps by Friday, January 1.", "2027-01-01", "2027-01-05"), "The inspection is on Friday. Send comps by Tuesday, January 5.");
  const same = (t: string, from = "2026-12-25") => assert.equal(moveDay(t, from, "2026-12-30"), t);
  same("Compare the 2nd bedroom sizes.", "2027-01-02");
  same('Denise wrote: "we need it by Friday, December 25".');
  // A client's words in every kind of quotation mark, and in one that is never closed.
  same("Denise wrote \u201cby December 25, please\u201d.");
  same("Denise said 'we'd need it by December 25' on the phone.");
  same('She wrote: "by December 25 at noon');
  assert.equal(moved(`Denise wrote "by December 25". Dana's comps by December 25, and Ray's too.`), `Denise wrote "by December 25". Dana's comps by December 30, and Ray's too.`);
  // Two deadlines in one ticket, and the same day twice with only one of them behind by.
  assert.equal(moved("Pull comps by December 25. Book the stager by December 28."), "Pull comps by December 30. Book the stager by December 28.");
  assert.equal(moved("Dana is away until December 25. Pull comps by December 25. Closing is December 25."), "Dana is away until December 25. Pull comps by December 30. Closing is December 25.");
  // Weekdays alone, spans, events and other years.
  for (const t of ["Send by Friday to Denise.", "Send comps Friday.", "Ready by tomorrow, the 25th.", "By December 25 to 28.", "Send by December 25 or 26.", "Before the December 25 shoot.", "Before December 25 closing.", "Not due until December 25.", "Built by December 25, 1998.", "December 25 works."]) same(t);
});

test("the first day a note had is looked for as well as the last", () => {
  assert.equal(moveDay("Send by Friday, December 25.", ["2026-12-28", "2026-12-25"], "2026-12-30"), "Send by Wednesday, December 30.");
  // A day that was already moved is not moved twice.
  assert.equal(moveDay("Comps by December 28, photos by December 25.", ["2026-12-25", "2026-12-28"], "2026-12-28"), "Comps by December 28, photos by December 28.");
});

test("the day of an event is not the day of a promise", () => {
  for (const t of ["Carol will book a photographer for the January 12 shoot.", "Carol will confirm the closing moved to February 3.", "Carol will book a photographer for the shoot on January 12.", "Carol will send photos before the January 12 shoot.", 'Carol will answer Dana, who wrote "by January 12".', "Two photographers for January 14.", "Not before January 12."]) assert.equal(dayNamed(t, SAID), null, t);
  assert.equal(dayNamed("Carol will send it no later than January 12.", SAID), "2027-01-12");
  assert.equal(dayNamed("Carol will book a photographer by January 5 for the January 12 shoot.", SAID), "2027-01-05");
  const note = { section: "next_steps", statement: "Carol will book a photographer for January 12.", follow_up_date: null };
  assert.equal(corrected(note, { statement: "Carol will book two photographers for January 14." }, SAID, null)?.follow_up_date, null);
  assert.equal(corrected(note, { statement: "Carol will book two photographers by January 5." }, SAID, null)?.follow_up_date, "2027-01-05");
});

test("a task loses the sentence that says where it came from, and only that", () => {
  assert.equal(withoutSource("Send three homes. Source: texts with the Dunnings, 2026-12-24."), "Send three homes.");
  assert.equal(withoutSource("Send three homes.\nSources: call with Dana"), "Send three homes.");
  assert.equal(withoutSource("Find the source: county or city."), "Find the source: county or city.");
  assert.equal(withoutSource("Source: call. Then send the list."), "Source: call. Then send the list.");
});

test("work is not promised for a holiday or a weekend", () => {
  const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
  for (const d of ["2027-01-01", "2026-05-25", "2026-06-19", "2026-07-04", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25", "2027-12-31", "2027-07-05"]) assert.ok(isHoliday(day(d)), d);
  for (const d of ["2026-12-24", "2026-05-18", "2026-09-14", "2026-11-19", "2026-11-27", "2027-01-04", "2026-07-06"]) assert.ok(!isHoliday(day(d)), d);
  // Christmas Eve 2026 is a Thursday: Friday is Christmas Day, then the weekend.
  const next = (iso: string) => new Date(nextBusinessDayNine(new Date(iso), "America/Los_Angeles")).toISOString();
  assert.equal(next("2026-12-24T20:00:00Z"), "2026-12-28T17:00:00.000Z");
  assert.equal(next("2026-12-22T20:00:00Z"), "2026-12-23T17:00:00.000Z");
});

test("a stored reason is only ever one of the plain sentences", () => {
  const vendor = "AI extraction is not configured. Add OPENROUTER_API_KEY in Vercel and redeploy.";
  assert.equal(conversationProblem(vendor), "This did not finish. Try again.");
  assert.equal(watchProblem(vendor), "The check did not work. Try again.");
  assert.equal(draftProblem(vendor), "The draft could not be written.");
  assert.equal(conversationProblem("There is no text in this file. Ask for another copy."), "There is no text in this file. Ask for another copy.");
  assert.equal(conversationProblem(null), null);
});

test("the check-in asks for open answers first, then follow-ups", () => {
  const now = new Date("2026-12-24T18:00:00Z");
  const at = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();
  const task = (id: string, status: string, days: number, extra = {}) => ({ id, number: 1, project_id: "p", agent_id: "u", title: id, status, agent_feedback: null, created_at: at(days), assigned_at: null, delivered_at: status === "delivered" ? at(days) : null, ...extra });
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
  const task = (id: string, at: string) => ({ id, number: 1, project_id: "p", agent_id: "u", title: id, status: "delivered", agent_feedback: null, created_at: at, assigned_at: null, delivered_at: at });
  const rows: CheckinRows = { projects: [], notes: [{ id: "note", project_id: "p", agent_id: "u", verdict: "insufficient", statement: "x", created_at: "2026-12-08T23:00:00Z", verified_at: null }], tasks: [task("last night", "2026-12-24T02:57:00Z"), task("today", "2026-12-24T15:00:00Z"), task("longest", "2026-12-10T23:00:00Z")] };
  assert.deepEqual(checkinItems(rows, "u", now, "America/Phoenix").map((i) => [i.id, i.days]), [["note", 16], ["longest", 14], ["last night", 1], ["today", 0]]);
});

test("a note is put to the User as something noted", () => {
  assert.equal(askAboutNote("Caleb Ortiz", "A fenced yard for a dog."), 'I noted this about Caleb: "A fenced yard for a dog." Is that still right?');
  assert.equal(askAboutNote("Denise and Ray Kowalski", 'Ray said "no HOA"'), "I noted this about Denise and Ray Kowalski: \"Ray said 'no HOA'.\" Is that still right?");
  assert.equal(askAboutNote("", "Cash?"), 'I noted this about your client: "Cash?" Is that still right?');
});
