import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import type { Profile } from "@/lib/types";

// What a User's correction does to a note and to the work opened from it, who ticked which check, and the logged time.
// The real handlers of lib/server/rpc.ts run against a database held in memory.
const BASE = "http://database.invalid";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};

const plain = (v: unknown) => (v === null || v === undefined ? null : String(v));

function passes(row: Row, column: string, expr: string): boolean {
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  const value = plain(row[column]);
  if (expr === "is.null") return value === null;
  if (expr.startsWith("eq.")) return value === expr.slice(3);
  if (expr.startsWith("neq.")) return value !== null && value !== expr.slice(4);
  if (expr.startsWith("in.(")) return value !== null && expr.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  throw new Error(`unknown filter ${column}=${expr}`);
}

function database(url: URL, init: RequestInit | undefined): Response {
  const name = url.pathname.slice("/rest/v1/".length);
  const rows = tables[name];
  if (!rows) throw new Error(`unexpected table ${name}`);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const filters = [...url.searchParams].filter(([k]) => !["select", "order", "columns", "limit", "offset"].includes(k));
  let out = rows.filter((r) => filters.every(([k, v]) => passes(r, k, v)));
  if (method === "POST") {
    out = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: randomUUID(), at: new Date(Date.now() + rows.length).toISOString(), created_at: new Date().toISOString(), ...r }));
    rows.push(...out);
  }
  if (method === "PATCH") for (const r of out) Object.assign(r, body);
  if (method === "DELETE") tables[name] = rows.filter((r) => !out.includes(r));
  const [column, direction] = (url.searchParams.get("order") ?? "").split(".");
  if (column) out = [...out].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (direction === "desc" ? -1 : 1));
  if (url.searchParams.get("limit")) out = out.slice(0, Number(url.searchParams.get("limit")));
  const single = (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", message: "no single row" }, { status: 406 });
  return Response.json(single ? out[0] : out, { status: method === "POST" ? 201 : 200 });
}

process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => database(new URL(input instanceof Request ? input.url : String(input)), init);

const { handlers, checksFor, tickChecks } = await import("@/lib/server/rpc");

const person = (role: Profile["role"], name: string) => ({ id: randomUUID(), role, name, email: "x@example.invalid", timezone: "America/Los_Angeles" }) as unknown as Profile;
const USER = person("agent", "Jarvis Reed");
const VA = person("va", "Patrick Hale");
const PROJECT = randomUUID();
const EVENT = randomUUID();
const NOTE = randomUUID();
const WRONG = "Dana's budget is $900,000.";
const RIGHT = "Dana's budget is $950,000.";
const user = (name: string, args: Row) => handlers[name]({ profile: USER }, args) as Promise<Row>;
const va = (name: string, args: Row) => handlers[name]({ profile: VA }, args) as Promise<Row>;
const note = () => tables.facts[0];
const ticket = (status: string, extra: Row = {}): Row => ({ id: randomUUID(), number: 1, project_id: PROJECT, agent_id: USER.id, title: "Send homes", description: "Three homes in Ballard.", status, category: "Research", origin_fact_id: NOTE, logged_ms: 600000, timer_started_at: null, eta: null, ...extra });

beforeEach(() => {
  tables = {
    profiles: [USER, VA] as unknown as Row[],
    assignments: [{ agent_id: USER.id, va_id: VA.id }],
    projects: [{ id: PROJECT, agent_id: USER.id, client_name: "Dana Whitfield", deal_type: "buyer" }],
    events: [{ id: EVENT, project_id: PROJECT, agent_id: USER.id, source: "text_upload", status: "in_review", title: "Budget call", occurred_at: "2026-12-24T04:00:00Z", checks: {}, review_ms: 0, settles: [] }],
    facts: [{ id: NOTE, event_id: EVENT, project_id: PROJECT, section: "next_steps", tag: "User", statement: WRONG, ai_statement: WRONG, origin: "ai", confidence: 0.5, verdict: "pending", verified_by: null, verified_at: null, follow_up_date: "2026-12-24", suggested_task: { title: "Send homes", description: "Three homes in Ballard.", category: "Research" }, supersedes_id: null, resolved_at: null }],
    tasks: [ticket("received"), ticket("suggested"), ticket("delivered")],
    task_messages: [],
    task_drafts: [],
    files: [],
    audit_log: [],
  };
});

test("a VA who approves or undoes a corrected note keeps the User's wording", async () => {
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });

  const approved = await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  assert.deepEqual([approved.statement, approved.verified_by_name, approved.confirmed_by_user], [RIGHT, "Patrick Hale", false]);

  const undone = await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual([undone.statement, undone.verified_by, undone.verified_by_name, undone.confirmed_by_user], [RIGHT, USER.id, "Jarvis Reed", true]);

  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Something else." });
  assert.equal((await va("setVerdict", { fact_id: NOTE, verdict: "pending" })).statement, RIGHT);
});

test("an old page cannot save over a newer correction by the User", async () => {
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  // The page as the VA has it open now: the first correction.
  const page = { fact_id: NOTE, from: "edited", from_statement: RIGHT, from_follow_up_date: "2026-12-24" };
  const newer = "Dana's budget is $960,000.";
  await user("correctFact", { fact_id: NOTE, statement: newer });
  const late = { status: 409, message: "Someone just changed this note. Check it again." };
  for (const verdict of ["approved", "edited", "declined", "pending"]) await assert.rejects(va("setVerdict", { ...page, verdict, statement: "The VA's words." }), late);
  assert.deepEqual([note().statement, note().verdict, note().verified_by], [newer, "edited", USER.id]);

  // The day alone counts as a correction too.
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-28" });
  await assert.rejects(va("setVerdict", { ...page, from_statement: newer, verdict: "approved" }), late);
  assert.equal(note().follow_up_date, "2026-12-28");
  await user("correctFact", { fact_id: NOTE, follow_up_date: null });
  await assert.rejects(va("setVerdict", { ...page, from_statement: newer, from_follow_up_date: "2026-12-28", verdict: "approved" }), late);

  // Once the page shows what the note says now, the decision goes through.
  const saved = await va("setVerdict", { ...page, from_statement: newer, from_follow_up_date: null, verdict: "edited", statement: "Dana's budget is $960,000 in cash." });
  assert.deepEqual([saved.statement, saved.verified_by], ["Dana's budget is $960,000 in cash.", VA.id]);
});

test("a note nobody corrected goes back to its first reading, and an unsure one is not approved as it is", async () => {
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: RIGHT });
  const undone = await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual([undone.statement, undone.verified_by], [WRONG, null]);
  await assert.rejects(va("setVerdict", { fact_id: NOTE, verdict: "approved" }), { message: "Fix the wording before you approve this note." });
  // A correction that was taken back does not count either.
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  await user("correctFact", { fact_id: NOTE, undo: true });
  await assert.rejects(va("setVerdict", { fact_id: NOTE, verdict: "approved" }), { message: "Fix the wording before you approve this note." });
});

test("a correction reaches the open work, once, and leaves again with Undo", async () => {
  const [open, suggested, delivered] = tables.tasks;
  assert.deepEqual(await user("correctFact", { fact_id: NOTE, statement: RIGHT }), { ok: true, changed: true, requests: 1 });
  assert.equal(open.description, `Corrected by Jarvis: ${RIGHT}\n\nThree homes in Ballard.`);
  assert.equal(suggested.description, open.description);
  assert.equal(delivered.description, "Three homes in Ballard.");
  assert.equal(open.title, "Send homes");

  await user("correctFact", { fact_id: NOTE, statement: "Dana's budget is $960,000.", follow_up_date: "2026-12-28" });
  assert.equal(open.description, "Corrected by Jarvis: Dana's budget is $960,000. Due Monday, December 28.\n\nThree homes in Ballard.");
  assert.equal(note().follow_up_date, "2026-12-28");

  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.equal(open.description, `Corrected by Jarvis: ${RIGHT}\n\nThree homes in Ballard.`);
  assert.deepEqual([note().statement, note().follow_up_date], [RIGHT, "2026-12-24"]);
  assert.deepEqual(
    tables.task_messages.filter((m) => m.task_id === open.id).map((m) => m.body),
    [`Corrected by Jarvis: ${RIGHT}`, "Corrected by Jarvis: Dana's budget is $960,000. Due Monday, December 28.", `Corrected by Jarvis: ${RIGHT}`],
  );
});

test("Undo of the only correction takes the line away and says so", async () => {
  await user("correctFact", { fact_id: NOTE, follow_up_date: null });
  assert.deepEqual([note().statement, note().follow_up_date], [WRONG, null]);
  assert.match(tables.tasks[0].description, /^Corrected by Jarvis: Dana's budget is \$900,000\. No due date\.\n\n/);
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([tables.tasks[0].description, note().follow_up_date, note().verdict], ["Three homes in Ballard.", "2026-12-24", "pending"]);
  assert.equal(tables.task_messages.filter((m) => m.task_id === tables.tasks[0].id).at(-1)?.body, "Jarvis took the correction back.");
  await assert.rejects(user("correctFact", { fact_id: NOTE, undo: true }), { message: "This correction can no longer be undone." });
});

const PROMISE = "Jarvis will send Dana three comps by Friday, December 25.";
const MOVED = "Jarvis will send Dana three comps by Wednesday, December 30.";
/** A promise due Friday, December 25, and the ticket that opened from it. */
function promise() {
  Object.assign(note(), { statement: PROMISE, ai_statement: PROMISE, follow_up_date: "2026-12-25", suggested_task: { title: "Comps by Friday", description: "Pull three to five sales and send them by Friday, December 25.", category: "Research" } });
  tables.tasks = [ticket("received", { requested_via: "auto", title: "Comps by Friday", description: "Pull three to five sales and send them by Friday, December 25." })];
  return tables.tasks[0];
}

test("a corrected day replaces the old one on the note and everywhere on the ticket", async () => {
  // The sentence alone, the sentence with the day, and the day alone all end the same way.
  for (const sent of [{ statement: MOVED }, { statement: MOVED, follow_up_date: "2026-12-30" }, { follow_up_date: "2026-12-30" }, { statement: PROMISE, follow_up_date: "2026-12-30" }]) {
    Object.assign(tables, { audit_log: [], task_messages: [] });
    Object.assign(note(), { verdict: "pending", verified_by: null });
    const open = promise();
    assert.deepEqual(await user("correctFact", { fact_id: NOTE, ...sent }), { ok: true, changed: true, requests: 1 });
    assert.deepEqual([note().statement, note().follow_up_date], [MOVED, "2026-12-30"]);
    assert.equal(open.title, "Comps by Wednesday, December 30");
    assert.equal(open.description, "Jarvis changed the day from Friday, December 25 to Wednesday, December 30.\n\nPull three to five sales and send them by Wednesday, December 30.");
    assert.equal(tables.task_messages.at(-1)?.body, "Jarvis changed the day from Friday, December 25 to Wednesday, December 30.");
    assert.equal((await va("taskTimer", { task_id: open.id, action: "add", minutes: 1 })).promised, "2026-12-30");
  }
});

test("changing the day again tells one change, and Undo goes back one step at a time", async () => {
  const open = promise();
  const first = { title: open.title, description: open.description };
  await user("correctFact", { fact_id: NOTE, statement: MOVED });
  const second = { title: open.title, description: open.description };
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-31" });
  assert.equal(open.description, "Jarvis changed the day from Friday, December 25 to Thursday, December 31.\n\nPull three to five sales and send them by Thursday, December 31.");
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([{ title: open.title, description: open.description }, note().follow_up_date], [second, "2026-12-30"]);
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2027-01-04" });
  // The ticket was edited in between, so its words stay and only the day goes back.
  open.description = `${open.description} Fremont first.`;
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.equal(open.description, `${second.description} Fremont first.`);

  const again = promise();
  tables.audit_log = [];
  await user("correctFact", { fact_id: NOTE, statement: MOVED });
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual({ title: again.title, description: again.description }, first);
  assert.deepEqual([note().statement, note().follow_up_date, note().suggested_task.title], [PROMISE, "2026-12-25", "Comps by Friday"]);
});

test("new words and a new day in one correction, and the submit keeps the one day", async () => {
  const open = promise();
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send Dana five comps by Wednesday, December 30." });
  const text = "Corrected by Jarvis: Jarvis will send Dana five comps by Wednesday, December 30.\n\nPull three to five sales and send them by Wednesday, December 30.";
  assert.equal(open.description, text);
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  await va("submitEvent", { event_id: EVENT, checks: { pii: true, fair_housing: true, type_match: true } });
  assert.deepEqual([open.title, open.description], ["Comps by Wednesday, December 30", text]);
});

test("a correction that leaves the date alone leaves the day alone", async () => {
  Object.assign(note(), { statement: "The painters come January 12 for $900.", ai_statement: "The painters come January 12 for $900.", follow_up_date: "2027-01-05" });
  await user("correctFact", { fact_id: NOTE, statement: "The painters come January 12 for $950." });
  assert.equal(note().follow_up_date, "2027-01-05");
});

test("a day that does not exist is refused, and a VA cannot correct as the User", async () => {
  for (const day of ["2026-02-31", "soon", 7]) await assert.rejects(user("correctFact", { fact_id: NOTE, follow_up_date: day }), { message: "Choose a date." });
  await assert.rejects(va("correctFact", { fact_id: NOTE, statement: RIGHT }), { status: 403 });
  assert.equal(note().statement, WRONG);
});

test("submitting keeps the User's correction on top of the VA's wording", async () => {
  tables.tasks[0].requested_via = "auto";
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  await va("setVerdict", { fact_id: NOTE, verdict: "approved", suggested_task: { title: "Send three homes", description: "Ballard only.", category: "Research" } });
  await va("submitEvent", { event_id: EVENT, checks: { pii: true, fair_housing: true, type_match: true } });
  assert.deepEqual([tables.tasks[0].title, tables.tasks[0].description], ["Send three homes", `Corrected by Jarvis: ${RIGHT}\n\nBallard only.`]);
});

test("a suggestion made at submit from a corrected note carries the correction", async () => {
  tables.tasks = [];
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  await va("submitEvent", { event_id: EVENT, checks: { pii: true, fair_housing: true, type_match: true } });
  assert.deepEqual(tables.tasks.map((t) => [t.status, t.description]), [["suggested", `Corrected by Jarvis: ${RIGHT}\n\nThree homes in Ballard.`]]);
});

test("an answer that fixes a note carries the fix, and Undo takes it back", async () => {
  tables.events[0].status = "submitted";
  note().verdict = "insufficient";
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: RIGHT });
  assert.equal(tables.tasks[0].description, `Corrected by Jarvis: ${RIGHT}\n\nThree homes in Ballard.`);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([tables.tasks[0].description, note().statement, note().verdict], ["Three homes in Ballard.", WRONG, "insufficient"]);
});

test("only a recording asks for consent, and a check remembers who ticked it", async () => {
  assert.deepEqual(checksFor("email"), ["pii", "fair_housing", "type_match"]);
  assert.deepEqual(checksFor("voice_memo"), ["consent", "pii", "fair_housing", "type_match"]);
  const ticked = tickChecks({ pii: true, by: { pii: "first" } }, { pii: true, consent: true, by: { pii: "forged" } }, "second");
  assert.deepEqual(ticked, { pii: true, consent: true, by: { pii: "first", consent: "second" } });
  assert.deepEqual(tickChecks(ticked, { pii: false, consent: false }, "second"), { pii: false, consent: false });

  tables.events[0].source = "recording";
  await va("setVerdict", { fact_id: NOTE, verdict: "declined" });
  await assert.rejects(va("submitEvent", { event_id: EVENT, checks: { pii: true, fair_housing: true, type_match: true } }), { message: "Tick every check first." });
});

test("the logged time can be set, and the old value stays on record", async () => {
  const task = tables.tasks[0];
  Object.assign(task, { status: "in_progress", timer_started_at: "2026-12-23T10:00:00.000Z" });
  const saved = await va("taskTimer", { task_id: task.id, action: "set", minutes: 45 });
  assert.deepEqual([saved.logged_ms, saved.timer_started_at], [45 * 60000, null]);
  assert.deepEqual(tables.audit_log.at(-1)?.detail, { before_ms: 600000, before_timer_started_at: "2026-12-23T10:00:00.000Z", after_ms: 2700000 });
  assert.equal((await va("taskTimer", { task_id: task.id, action: "set", minutes: 0 })).logged_ms, 0);
  for (const minutes of ["", null, -1, 6001, "abc"]) await assert.rejects(va("taskTimer", { task_id: task.id, action: "set", minutes }), { message: "Enter the minutes you worked, between 0 and 6000." });
});

test("a ticket carries the day promised by its note, until the note is declined", async () => {
  const read = async () => (await va("taskTimer", { task_id: tables.tasks[0].id, action: "add", minutes: 1 })).promised;
  assert.equal(await read(), "2026-12-24");
  note().verdict = "declined";
  assert.equal(await read(), null);
});

test("a VA who does not serve the User is refused", async () => {
  tables.assignments = [];
  for (const [name, args] of [["setVerdict", { fact_id: NOTE, verdict: "declined" }], ["taskTimer", { task_id: tables.tasks[0].id, action: "set", minutes: 1 }], ["submitEvent", { event_id: EVENT }]] as [string, Row][]) await assert.rejects(va(name, args), { status: 403, message: "This User is not assigned to you." });
});
