import assert from "node:assert/strict";
import { test } from "node:test";
import { changedSince, type ChangeNote, type NoteFix } from "@/lib/server/changes";
import { doubtLine, doubtsIn, keepLine } from "@/lib/server/doubt";
import { ticketDay } from "@/lib/server/needed";

/* ---------- The day a ticket is wanted by ---------- */

test("a day set on a ticket is when the User needs it, a promise stays a promise", () => {
  const promise = { section: "next_steps", tag: "User", verdict: "pending", follow_up_date: "2026-12-28" };
  const request = { ...promise, tag: "Request" };
  const day = "2026-12-30";
  assert.deepEqual(ticketDay(null, undefined), { day: null, request: false });
  assert.deepEqual(ticketDay(null, day), { day, request: true });
  assert.deepEqual(ticketDay(null, null), { day: null, request: false });
  assert.deepEqual(ticketDay({ ...promise, section: "questions" }, day), { day, request: true });
  assert.deepEqual([ticketDay(promise, undefined), ticketDay(promise, day), ticketDay(promise, null)], [{ day: "2026-12-28", request: false }, { day, request: false }, { day: null, request: false }]);
  assert.deepEqual([ticketDay(request, undefined), ticketDay(request, day)], [{ day: "2026-12-28", request: true }, { day, request: true }]);
});

/* ---------- What changed since a ticket was opened ---------- */

const OPENED = "2026-12-20T10:00:00Z";
const task = (over = {}) => ({ created_at: OPENED, status: "in_progress", delivered_at: null, title: "Send three homes", description: "Three homes near the park.", ...over });
let n = 0;
const note = (over: Partial<ChangeNote>): ChangeNote => ({ id: `n${(n += 1)}`, section: "budget", tag: null, statement: "x", verdict: "approved", change_type: "new", changed_from: null, supersedes_id: null, resolved_at: null, created_at: "2026-12-19T10:00:00Z", checked: true, ...over });
const since = (notes: ChangeNote[], fixes: [string, NoteFix][] = [], over = {}) => changedSince(task(over), notes, new Map(fixes)).map((c) => [c.statement, c.before]);

test("nothing changed: a ticket carries nothing", () => {
  const old = note({ statement: "The budget is $900,000." });
  // Known before the ticket, new without replacing anything, or off the record.
  assert.deepEqual(since([old, note({ statement: "They like the park.", created_at: "2026-12-22T10:00:00Z" }), note({ statement: "The budget was $1.", supersedes_id: old.id, created_at: "2026-12-22T10:00:00Z", verdict: "declined" })]), []);
  assert.deepEqual(since([]), []);
});

test("a price the User corrected stands beside the ticket, with what the note said before", () => {
  const price = note({ statement: "The list price is $479,000." });
  const fix: [string, NoteFix] = [price.id, { at: "2026-12-21T10:00:00Z", was: { statement: "The list price is $489,000." } }];
  assert.deepEqual(since([price], [fix]), [["The list price is $479,000.", "The list price is $489,000."]]);
  // Before the ticket, or after it was delivered, it is not news for this ticket.
  assert.deepEqual(since([price], [[price.id, { ...fix[1], at: "2026-12-20T09:00:00Z" }]]), []);
  assert.deepEqual(since([price], [fix], { status: "delivered", delivered_at: "2026-12-21T09:00:00Z" }), []);
  assert.equal(since([price], [fix], { status: "in_progress", delivered_at: "2026-12-21T09:00:00Z" }).length, 1);
  // Only the day of the note was changed.
  assert.deepEqual(since([price], [[price.id, { ...fix[1], was: { statement: "The list price is $479,000" } }]]), []);
});

test("a later conversation that rules out a home says so on the ticket", () => {
  const liked = note({ section: "properties", tag: "Liked", statement: "They like 55 Alder Ct." });
  const out = note({ section: "properties", tag: "Ruled out", statement: "They ruled out 55 Alder Ct because of the stairs.", supersedes_id: liked.id, change_type: "changed", created_at: "2026-12-22T10:00:00Z" });
  assert.deepEqual(since([liked, out]), [[out.statement, liked.statement]]);
  // It replaced nothing, so it is a new note and no change.
  assert.deepEqual(since([liked, { ...out, supersedes_id: null }]), []);
});

const at = (day: number) => `2026-12-${day}T10:00:00Z`;

test("the newest five, only what stands now, and not what the ticket already says or another ticket is for", () => {
  const old = note({ statement: "The budget is $800,000." });
  const second = note({ statement: "The budget is $850,000.", supersedes_id: old.id, change_type: "changed", changed_from: "$800,000", created_at: at(21) });
  const third = note({ statement: "The budget is $900,000.", supersedes_id: second.id, change_type: "changed", changed_from: "$850,000", created_at: at(22) });
  assert.deepEqual(since([old, second, third]), [[third.statement, "$850,000"]]);
  assert.deepEqual(since([old, second, third], [], { description: `After "Connie called": ${third.statement}\n\nHomes.` }), []);
  // The answer to a question changes nothing that stood, and a promise stands in the first line of its own ticket.
  const asked = note({ section: "questions", statement: "Do they need a loan?" });
  assert.deepEqual(since([asked, note({ statement: "They pay cash.", supersedes_id: asked.id, created_at: at(22) })]), []);
  const promised = note({ section: "next_steps", tag: "User", statement: "Send the forms by Monday." });
  assert.deepEqual(since([promised, note({ section: "next_steps", tag: "User", statement: "Send the forms by Friday.", supersedes_id: promised.id, created_at: at(22) })]), []);
  const many = Array.from({ length: 7 }, (_, i) => [note({ id: `old${i}`, section: "needs", statement: `Wish ${i}.` }), note({ section: "needs", statement: `Change ${i}.`, supersedes_id: `old${i}`, created_at: `2026-12-22T1${i}:00:00Z` })]).flat();
  assert.deepEqual(since(many).map(([s]) => s), ["Change 6.", "Change 5.", "Change 4.", "Change 3.", "Change 2."]);
});

test("K3: one list price is listed, the one the User corrected, and nothing about who the people are", () => {
  const first = note({ section: "decisions", statement: "214 Larkspur Ln is to be listed at $612,000." });
  const price = note({ section: "decisions", statement: "214 Larkspur Ln is to be listed at $579,000.", supersedes_id: first.id, changed_from: "$612,000", created_at: at(21) });
  const fix: [string, NoteFix] = [price.id, { at: at(22), was: { statement: "214 Larkspur Ln is to be listed at $589,000." } }];
  const role = note({ section: "people", statement: "Harriet Boone: owner and seller, wants to list it at $612,000." });
  const people = note({ section: "people", statement: "Harriet Boone: owner and seller, wants to list it at $589,000.", supersedes_id: role.id, created_at: at(21) });
  const spoken = note({ section: "properties", subject: "214 Larkspur Ln", statement: "The asking price is $612,000." });
  const again = note({ section: "properties", subject: "214 Larkspur Ln", statement: "The asking price is $589,000.", supersedes_id: spoken.id, created_at: at(23) });
  const all = [first, price, role, people, spoken, again];
  assert.deepEqual(since(all, [fix]), [[price.statement, fix[1].was?.statement]]);
  // Without a correction the newest counts.
  assert.deepEqual(since(all).map(([s]) => s), [again.statement]);
  // Two homes have two prices.
  const alder = note({ section: "properties", subject: "55 Alder Ct", statement: "55 Alder Ct is listed at $700,000.", supersedes_id: "gone", created_at: at(20).replace("T10", "T12") });
  assert.equal(since([...all, alder]).length, 2);
});

test("K3 and R7: a change that shares nothing with the request is left out", () => {
  const old = note({ statement: "214 Larkspur Ln is to be listed at $612,000." });
  const price = note({ statement: "214 Larkspur Ln is to be listed at $579,000.", supersedes_id: old.id, created_at: at(21) });
  const open = note({ section: "timeline", statement: "The open house at 214 Larkspur Ln is on Saturday, January 9." });
  const moved = note({ section: "timeline", statement: "The open house is on Sunday, January 10.", supersedes_id: open.id, created_at: at(22) });
  const on = (title: string, description = "") => changedSince(task({ title, description }), [old, price, open, moved], new Map(), ["Harriet Boone", "Morgan Bailey"]).map((c) => c.statement);
  for (const title of ["Pull three comparable sales near 214 Larkspur Ln", "Draft the listing brochure", "Prepare a seller net sheet"]) assert.deepEqual(on(title), [moved.statement, price.statement], title);
  assert.deepEqual(on("Find two house cleaners", "Two cleaners who can come to 214 Larkspur Ln, with prices, for Harriet."), [moved.statement]);
  assert.deepEqual(on("Write two lines for Harriet Boone", "She asked about parking."), []);
  // It names the old price, so the new one matters.
  assert.deepEqual(on("Write two lines for Harriet Boone", "Say that we start at $612,000."), [price.statement]);
});

test("D11 and D12: a change says whether it was checked, and never what the assistant threw out", () => {
  const thrown = note({ statement: "Owen can pay $900,000 after his divorce.", verdict: "declined" });
  const now = note({ statement: "Owen can pay $580,000.", supersedes_id: thrown.id, changed_from: "$900,000", created_at: at(21), checked: false });
  assert.deepEqual(changedSince(task(), [thrown, now], new Map()), [{ statement: now.statement, before: null, at: at(21), checked: false }]);
  assert.equal(changedSince(task(), [thrown, { ...now, checked: true }], new Map())[0].checked, true);
});

/* ---------- Still needed ---------- */

test("the User's answer clears a doubt, and a later conversation can raise it again", () => {
  const line = (body: string, sender_role = "system") => ({ task_id: "t", sender_role, body });
  const raised = line(doubtLine("Connie called"));
  assert.equal(keepLine("Helen Park"), "Helen still needs this.");
  assert.equal(doubtsIn([raised]).get("t"), "Connie called");
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park"))]).size, 0);
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park")), line(doubtLine("Ray called"))]).get("t"), "Ray called");
  // Said by the VA in the thread, it is not the User's answer.
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park"), "va")]).size, 1);
});
