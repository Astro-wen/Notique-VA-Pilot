import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { correctedByUser as byUser } from "@/components/criterion";
import type { Fact, Profile } from "@/lib/types";

// What a User's correction does to a note and to the work opened from it, who ticked which check, and the logged time.
// The real handlers of lib/server/rpc.ts run against a database held in memory.
const BASE = "http://database.invalid";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
/** True while the database refuses a new day on a submitted note, as it did before migration 20261224000000. */
let lockedDay = false;

const plain = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The parts of a list, not cut inside the brackets of one of them. */
const parts = (list: string) => list.match(/(?:[^,()]|\([^()]*(?:\([^()]*\)[^()]*)*\))+/g) ?? [];

function passes(row: Row, column: string, expr: string): boolean {
  if (column === "or") return parts(expr.slice(1, -1)).some((p) => (p.startsWith("and(") ? parts(p.slice(4, -1)) : [p]).every((x) => x.startsWith("or(") ? passes(row, "or", x.slice(2)) : passes(row, x.split(".")[0], x.slice(x.indexOf(".") + 1))));
  if (column.startsWith("tasks.")) return passes(tables.tasks.find((t) => t.id === row.task_id) ?? {}, column.slice(6), expr);
  if (column.startsWith("events.")) return passes(tables.events.find((e) => e.id === row.event_id) ?? {}, column.slice(7), expr);
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  const [field, key] = column.split("->>");
  const value = plain(key ? row[field]?.[key] : row[field]);
  if (expr === "is.null") return value === null;
  if (expr.startsWith("eq.")) return value === expr.slice(3);
  if (expr.startsWith("neq.")) return value !== null && value !== expr.slice(4);
  if (expr.startsWith("gte.")) return value !== null && value >= expr.slice(4);
  if (expr.startsWith("lte.")) return value !== null && value <= expr.slice(4);
  if (expr.startsWith("gt.")) return value !== null && value > expr.slice(3);
  if (expr.startsWith("like.%")) return value !== null && value.endsWith(expr.slice(6));
  if (expr.startsWith("in.(")) return value !== null && expr.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  if (expr.startsWith("imatch.")) return value !== null && new RegExp(expr.slice(8, -1).replace("[[:space:]]", "\\s"), "i").test(value);
  if (expr.startsWith("match.")) return value !== null && new RegExp(expr.slice(6)).test(value);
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
  if (method === "PATCH" && lockedDay && name === "facts" && out.some((r) => "follow_up_date" in body && body.follow_up_date !== r.follow_up_date)) return Response.json({ message: "EVENT_LOCKED" }, { status: 400 });
  if (method === "PATCH") for (const r of out) Object.assign(r, body);
  if (method === "DELETE") tables[name] = rows.filter((r) => !out.includes(r));
  if (url.searchParams.get("select")?.includes("events!inner")) out = out.map((r) => ({ ...r, events: tables.events.find((e) => e.id === r.event_id) }));
  const [column, direction] = (url.searchParams.get("order") ?? "").split(/[.,]/);
  if (column) out = [...out].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (direction === "desc" ? -1 : 1));
  if (url.searchParams.get("limit")) out = out.slice(0, Number(url.searchParams.get("limit")));
  const single = (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", message: "no single row" }, { status: 406 });
  return Response.json(single ? out[0] : out, { status: method === "POST" ? 201 : 200 });
}

process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
/** What is in file storage, by path. */
const stored = new Map<string, unknown>();
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!url.pathname.startsWith("/storage/v1/object")) return database(url, init);
  if (init?.method === "DELETE") for (const path of JSON.parse(String(init.body)).prefixes) stored.delete(path);
  else stored.set(decodeURIComponent(url.pathname.split("/").slice(5).join("/")), init?.body);
  return Response.json({ Key: "x", Id: "x" });
};

const { dueFollowUps, handlers, tickChecks } = await import("@/lib/server/rpc");
const { checksFor } = await import("@/lib/checks");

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
const ticket = (status: string, extra: Row = {}): Row => ({ id: randomUUID(), number: 1, project_id: PROJECT, agent_id: USER.id, title: "Send homes", description: "Three homes in Ballard.", status, category: "Research", origin_fact_id: NOTE, logged_ms: 600000, timer_started_at: null, eta: null, created_at: "2026-12-24T04:00:00Z", ...extra });

beforeEach(() => {
  lockedDay = false;
  tables = {
    profiles: [USER, VA] as unknown as Row[],
    assignments: [{ agent_id: USER.id, va_id: VA.id }],
    projects: [{ id: PROJECT, agent_id: USER.id, client_name: "Dana Whitfield", deal_type: "buyer" }],
    events: [{ id: EVENT, project_id: PROJECT, agent_id: USER.id, source: "text_upload", status: "in_review", title: "Budget call", occurred_at: "2026-12-24T04:00:00Z", created_at: "2026-12-24T04:00:00Z", checks: {}, review_ms: 0, settles: [] }],
    facts: [{ id: NOTE, event_id: EVENT, project_id: PROJECT, section: "next_steps", tag: "User", statement: WRONG, ai_statement: WRONG, origin: "ai", confidence: 0.5, verdict: "pending", verified_by: null, verified_at: null, follow_up_date: "2026-12-24", suggested_task: { title: "Send homes", description: "Three homes in Ballard.", category: "Research" }, supersedes_id: null, resolved_at: null }],
    tasks: [ticket("received"), ticket("suggested"), ticket("delivered")],
    task_messages: [],
    task_drafts: [],
    files: [],
    audit_log: [],
    watches: [],
    share_links: [],
    client_contacts: [],
    transcript_lines: [],
    contact_prefs: [],
    user_notes: [],
  };
  stored.clear();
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

test("the User reads the words of a note they sent while it is being read, and nobody else does", async () => {
  Object.assign(tables.events[0], { source: "note", status: "extracting", raw_text: "Inspector is Ray Holcomb, 206-555-0184.", created_by: USER.id });
  const texts = async (who: typeof user) => ((await who("getProject", { project_id: PROJECT })).pendingList as Row[]).map((e) => e.text);
  assert.deepEqual([await texts(user), await texts(va)], [["Inspector is Ray Holcomb, 206-555-0184."], [undefined]]);
  // What the assistant noted, and a transcript, are not repeated.
  tables.events[0].created_by = VA.id;
  assert.deepEqual(await texts(user), [undefined]);
  Object.assign(tables.events[0], { created_by: USER.id, source: "text_upload" });
  assert.deepEqual(await texts(user), [undefined]);
  tables.events[0].status = "in_review";
  assert.deepEqual(await texts(user), []);
});

test("a question the User has not been asked is on their page only once the assistant has checked it", async () => {
  const old = { ...note(), id: randomUUID(), event_id: randomUUID(), section: "questions", tag: null, statement: "How will Dana pay?", verdict: "approved", follow_up_date: null };
  tables.events.push({ ...tables.events[0], id: old.event_id, status: "submitted", occurred_at: "2026-12-20T04:00:00Z", submitted_at: "2026-12-20T05:00:00Z", submitted_by: VA.id });
  tables.facts.push(old);
  const asks = { ...note(), id: randomUUID(), section: "questions", tag: null, statement: "Does the purchase depend on the sale?", supersedes_id: old.id, follow_up_date: null };
  tables.facts.push(asks);
  const questions = async (who: typeof user, as = {}) => ((await who("getProject", { project_id: PROJECT, ...as })).facts as Row[]).filter((f) => f.section === "questions").map((f) => f.statement);
  assert.deepEqual([await questions(user), await questions(va, { as_agent: true })], [[old.statement], [old.statement]]);
  const page = await va("getEvent", { event_id: EVENT });
  assert.ok((page.facts as Row[]).some((f) => f.id === asks.id));
  // The User's own wording is no guess.
  tables.facts[2].verified_by = USER.id;
  assert.deepEqual(await questions(user), [asks.statement]);
  Object.assign(tables.facts[2], { verified_by: VA.id, verdict: "approved" });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T05:00:00Z", submitted_by: VA.id });
  assert.ok((await questions(user)).includes(asks.statement));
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
  // Taking the day away is told in the thread. The ticket has no line about a day it does not have.
  assert.deepEqual([tables.tasks[0].description, tables.task_messages.map((m) => m.body)], ["Three homes in Ballard.", ["Jarvis removed the day.", "Jarvis removed the day."]]);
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

/** What a ticket of ours keeps in the log when it opens. */
const opened = (t: Row) => tables.audit_log.push({ id: randomUUID(), action: "task.open", object_id: t.id, detail: { title: t.title, description: t.description }, at: "2026-12-24T05:00:00.000Z" });
const TEXT = "Pull three to five sales and send them by Friday, December 25.";
const CHANGED = "Jarvis changed the day from Friday, December 25 to Wednesday, December 30.";

test("a corrected day is stored and said once, and no word of the ticket moves", async () => {
  // The sentence with the day, and the day alone. The sentence is kept as she typed it.
  for (const [sent, says] of [[{ statement: MOVED, follow_up_date: "2026-12-30" }, MOVED], [{ follow_up_date: "2026-12-30" }, PROMISE], [{ statement: PROMISE, follow_up_date: "2026-12-30" }, PROMISE]] as [Row, string][]) {
    Object.assign(tables, { audit_log: [], task_messages: [] });
    Object.assign(note(), { verdict: "pending", verified_by: null });
    const open = promise();
    assert.deepEqual(await user("correctFact", { fact_id: NOTE, ...sent }), { ok: true, changed: true, requests: 1 });
    assert.deepEqual([note().statement, note().follow_up_date, note().suggested_task.description], [says, "2026-12-30", TEXT]);
    assert.deepEqual([open.title, open.description], ["Comps by Friday", `${CHANGED}\n\n${TEXT}`]);
    assert.equal(tables.task_messages.at(-1)?.body, CHANGED);
    assert.equal((await va("taskTimer", { task_id: open.id, action: "add", minutes: 1 })).promised, "2026-12-30");
  }
  // Without a day nothing is read out of the sentence.
  Object.assign(tables, { audit_log: [], task_messages: [] });
  Object.assign(note(), { verdict: "pending", verified_by: null });
  const open = promise();
  await user("correctFact", { fact_id: NOTE, statement: MOVED });
  assert.deepEqual([note().statement, note().follow_up_date, open.description], [MOVED, "2026-12-25", `Corrected by Jarvis: ${MOVED}\n\n${TEXT}`]);
});

test("a day that is not real, or outside 2000 to 2099, is refused in Verify too, and nothing is saved", async () => {
  // D4: the year typed as 26. The product erased the day and told the User that her assistant removed it.
  const open = promise();
  for (const day of ["0026-12-30", "2026-02-30", "1999-12-31", "2100-01-01", "soon"]) {
    await assert.rejects(va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: MOVED, follow_up_date: day }), { message: "Choose a day." });
    await assert.rejects(va("setVerdict", { ...DAY_ONLY, follow_up_date: day }), { message: "Choose a day." });
    await assert.rejects(user("correctFact", { fact_id: NOTE, follow_up_date: day }), { message: "Choose a day." });
  }
  assert.deepEqual([note().statement, note().follow_up_date, note().verdict, open.description, tables.task_messages], [PROMISE, "2026-12-25", "pending", TEXT, []]);
});

/* One promise has one day. "Every list" is the home, the client page, the VA's tickets and the ticket itself. */
const JAN4 = "2027-01-04";
async function everywhere(t: Row) {
  const page = await user("getProject", { project_id: PROJECT });
  return [
    (await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((x: Row) => x.id === t.id).promised,
    page.tasks.find((x: Row) => x.id === t.id).promised,
    [...page.facts, ...page.needsInput].find((f: Row) => f.id === NOTE).follow_up_date,
    (await user("getTask", { task_id: t.id })).task.promised,
    (await va("getEvent", { event_id: EVENT })).facts[0].follow_up_date,
  ];
}
const five = (day: string | null) => Array.from({ length: 5 }, () => day);
const threadEnd = () => tables.task_messages.at(-1)?.body;

test("D1 and D6: Edit request moves the one day a promise has, and the first line follows", async () => {
  const open = promise();
  await va("setVerdict", { ...DAY_ONLY, follow_up_date: "2026-12-30" });
  await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  const line = "Jarvis changed the day from Wednesday, December 30 to Monday, January 4.";
  assert.deepEqual([open.description, threadEnd(), note().follow_up_date, await everywhere(open)], [`${line}\n\n${TEXT}`, line, JAN4, five(JAN4)]);
  // The form sends the text it shows along with the day.
  await user("updateTask", { task_id: open.id, description: `${line}\n\n${TEXT} Fremont first.`, needed_by: "2027-01-05" });
  assert.equal(open.description, `Jarvis changed the day from Monday, January 4 to Tuesday, January 5.\n\n${TEXT} Fremont first.`);
  await user("updateTask", { task_id: open.id, needed_by: null });
  assert.deepEqual([open.description, threadEnd(), await everywhere(open)], [`${TEXT} Fremont first.`, "Jarvis removed the day.", five(null)]);
  // After her own Fix it is the same, and an approval taken back leaves the day alone.
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-30" });
  await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  assert.match(open.description, /^Jarvis changed the day from Wednesday, December 30 to Monday, January 4\.\n/);
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual(await everywhere(open), five(JAN4));
});

test("D6: a locked note shows the day of its request, and an answer keeps it", async () => {
  const open = promise();
  Object.assign(note(), { verdict: "insufficient", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z" });
  tables.events[0].status = "submitted";
  await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  assert.deepEqual([note().follow_up_date, await everywhere(open)], ["2026-12-25", five(JAN4)]);
  // She answers with the day the screen shows her: nothing moved.
  assert.deepEqual([(await user("answerFact", { fact_id: NOTE, answer: "fix", statement: PROMISE, follow_up_date: JAN4 })).follow_up_date, await everywhere(open)], [JAN4, five(JAN4)]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  // D2, through "Can you confirm?": another day, taken back again.
  await user("answerFact", { fact_id: NOTE, answer: "fix", follow_up_date: "2026-12-30" });
  assert.deepEqual([open.description.split("\n")[0], await everywhere(open)], ["Jarvis changed the day from Monday, January 4 to Wednesday, December 30.", five("2026-12-30")]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([open.description.split("\n")[0], await everywhere(open)], ["Jarvis changed the day from Friday, December 25 to Monday, January 4.", five(JAN4)]);
  // A day she set after the answer stands when the answer is taken back.
  await user("answerFact", { fact_id: NOTE, answer: "fix", follow_up_date: "2026-12-30" });
  await user("updateTask", { task_id: open.id, needed_by: "2027-01-08" });
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([open.description.split("\n")[0], await everywhere(open)], ["Jarvis changed the day from Wednesday, December 30 to Friday, January 8.", five("2027-01-08")]);
});

test("D2: Undo of a Fix returns the day she had set in Edit request", async () => {
  const open = promise();
  await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  const before = open.description;
  await user("correctFact", { fact_id: NOTE, statement: MOVED, follow_up_date: "2026-12-30" });
  assert.deepEqual(await everywhere(open), five("2026-12-30"));
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([open.description, note().statement, await everywhere(open)], [before, PROMISE, five(JAN4)]);
  // Moved on the request after the Fix, that day stands, with its line, also when it is the very day the Fix gave.
  for (const days of [["2027-01-08"], ["2027-01-08", "2026-12-30"]]) {
    await user("correctFact", { fact_id: NOTE, statement: MOVED, follow_up_date: "2026-12-30" });
    for (const day of days) await user("updateTask", { task_id: open.id, needed_by: day });
    const line = open.description;
    await user("correctFact", { fact_id: NOTE, undo: true });
    assert.deepEqual([note().statement, open.description, await everywhere(open)], [PROMISE, line, five(days.at(-1) as string)]);
    await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  }
});

test("D6: the morning brief goes by the day of the request", async () => {
  const open = promise();
  Object.assign(note(), { verdict: "approved" });
  tables.events[0].status = "submitted";
  const brief = async (today: string) => (await dueFollowUps([EVENT], tables.tasks as { id: string; origin_fact_id: string }[], today)).map((f) => f.statement);
  assert.deepEqual([await brief("2026-12-24"), await brief("2026-12-25")], [[], [PROMISE]]);
  await user("updateTask", { task_id: open.id, needed_by: JAN4 });
  assert.deepEqual([await brief("2026-12-25"), await brief(JAN4)], [[], [PROMISE]]);
  await user("updateTask", { task_id: open.id, needed_by: "2026-12-24" });
  assert.deepEqual(await brief("2026-12-24"), [PROMISE]);
  await user("updateTask", { task_id: open.id, needed_by: null });
  assert.deepEqual(await brief(JAN4), []);
});

test("nobody else's deadline on a ticket moves with a promise", async () => {
  // A2, every text the reviewer ran, through each of the ways a day changes.
  for (const text of [
    "The inspection contingency is due December 25. Send the repair list by December 25.",
    "Offer expires by December 25 at 5 PM. Draft the counter.",
    "The seller must respond by December 25. Send the comps by December 25.",
    "The rate lock is good until Friday, December 25.",
    "Earnest money is due by December 25, 2026.",
    "Pull sales closed before December 25 on Alder Ct.",
    "Dana is out of town until December 25. Draft a check-in.",
    "Pull comps by Friday, December 25. Dana tours 55 Alder on Friday, December 25 at noon.",
    'Denise wrote: "we need it by Friday, December 25".',
    "Send by 12/25.",
  ]) {
    tables.audit_log = [];
    Object.assign(note(), { verdict: "pending", verified_by: null });
    const open = Object.assign(promise(), { title: "Respond by December 25", description: text });
    note().suggested_task = { title: open.title, description: text, category: "Research" };
    opened(open);
    await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-30" });
    assert.deepEqual([open.title, open.description], ["Respond by December 25", `${CHANGED}\n\n${text}`]);
    await va("setVerdict", { ...DAY_ONLY, follow_up_date: "2026-12-23" });
    assert.equal(open.description, `Patrick set the day to Wednesday, December 23.\n\n${text}`);
    assert.equal(note().suggested_task.description, text);
    await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
    tables.events[0].status = "in_review";
    await va("submitEvent", { event_id: EVENT, checks });
    assert.deepEqual([open.title, open.description], ["Respond by December 25", `Patrick set the day to Wednesday, December 23.\n\n${text}`]);
    tables.events[0].status = "in_review";
  }
});

test("changing the day again tells one change, and Undo goes back one step at a time", async () => {
  const open = promise();
  const first = { title: open.title, description: open.description };
  await user("correctFact", { fact_id: NOTE, statement: MOVED, follow_up_date: "2026-12-30" });
  const second = { title: open.title, description: open.description };
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-31" });
  assert.equal(open.description, `Jarvis changed the day from Friday, December 25 to Thursday, December 31.\n\n${TEXT}`);
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([{ title: open.title, description: open.description }, note().follow_up_date], [second, "2026-12-30"]);
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2027-01-04" });
  // The ticket was edited in between, so its words stay and only the line goes back.
  open.description = `${open.description} Fremont first.`;
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.equal(open.description, `${second.description} Fremont first.`);

  const again = promise();
  tables.audit_log = [];
  await user("correctFact", { fact_id: NOTE, statement: MOVED, follow_up_date: "2026-12-30" });
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual({ title: again.title, description: again.description }, first);
  assert.deepEqual([note().statement, note().follow_up_date, note().suggested_task.title], [PROMISE, "2026-12-25", "Comps by Friday"]);
});

test("a day the VA set after a correction stands when the User takes the correction back", async () => {
  const open = promise();
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send Dana five comps." });
  await va("setVerdict", { ...DAY_ONLY, follow_up_date: "2026-12-29" });
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([note().statement, note().follow_up_date, open.description], [PROMISE, "2026-12-29", `Patrick set the day to Tuesday, December 29.\n\n${TEXT}`]);
});

test("new words and a new day in one correction, and the submit keeps the one day", async () => {
  const open = promise();
  opened(open);
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send Dana five comps by Wednesday, December 30.", follow_up_date: "2026-12-30" });
  const text = `Corrected by Jarvis: Jarvis will send Dana five comps by Wednesday, December 30.\n\n${TEXT}`;
  assert.equal(open.description, text);
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  await va("submitEvent", { event_id: EVENT, checks });
  assert.deepEqual([open.title, open.description], ["Comps by Friday", text]);
});

test("a correction that leaves the date alone leaves the day alone", async () => {
  Object.assign(note(), { statement: "The painters come January 12 for $900.", ai_statement: "The painters come January 12 for $900.", follow_up_date: "2027-01-05" });
  await user("correctFact", { fact_id: NOTE, statement: "The painters come January 12 for $950." });
  assert.equal(note().follow_up_date, "2027-01-05");
});

test("a day that does not exist is refused, and a VA cannot correct as the User", async () => {
  for (const day of ["2026-02-31", "soon", 7]) await assert.rejects(user("correctFact", { fact_id: NOTE, follow_up_date: day }), { message: "Choose a day." });
  await assert.rejects(va("correctFact", { fact_id: NOTE, statement: RIGHT }), { status: 403 });
  assert.equal(note().statement, WRONG);
});

test("submitting keeps the User's correction on top of the VA's wording", async () => {
  tables.tasks[0].requested_via = "auto";
  opened(tables.tasks[0]);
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

test("ra4-2, es4-2: both sides can tell a note the User put right from one the User only confirmed, in a checked conversation", async () => {
  const corrected = async () => {
    const [mine, theirs] = [(await user("getProject", { project_id: PROJECT })).facts[0], (await va("getProject", { project_id: PROJECT })).facts[0]];
    assert.deepEqual([mine.unverified, mine.confirmed_by_user, theirs.confirmed_by_user], [undefined, true, true]);
    assert.equal(byUser(mine as unknown as Fact), byUser(theirs as unknown as Fact));
    return byUser(mine as unknown as Fact);
  };
  tables.events[0].status = "submitted";
  note().verdict = "insufficient";
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: RIGHT });
  assert.equal(await corrected(), true);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  await user("answerFact", { fact_id: NOTE, answer: "yes" });
  assert.equal(await corrected(), false);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  // Saved with nothing changed in it.
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: WRONG });
  assert.equal(await corrected(), false);
});

test("es4-2: a note the User put right is still that after Submit", async () => {
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  await va("submitEvent", { event_id: EVENT, checks: { pii: true, fair_housing: true, type_match: true } });
  for (const who of [user, va]) {
    const fact = (await who("getProject", { project_id: PROJECT })).facts[0];
    assert.deepEqual([fact.statement, fact.unverified, byUser(fact as unknown as Fact)], [RIGHT, undefined, true]);
  }
});

/** A promise the VA could not settle, in a submitted conversation. locked plays a database without the newest migration. */
function unsettled(locked = false) {
  const open = promise();
  Object.assign(note(), { verdict: "insufficient", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z" });
  tables.events[0].status = "submitted";
  lockedDay = locked;
  return open;
}

test("an answer stores the day she gives with it, and Undo brings back the earlier one", async () => {
  // A7: she fixes the sentence and the day.
  const open = unsettled();
  const answered = await user("answerFact", { fact_id: NOTE, answer: "fix", statement: MOVED, follow_up_date: "2026-12-30" });
  assert.deepEqual([answered.verdict, answered.follow_up_date], ["edited", "2026-12-30"]);
  assert.deepEqual([note().statement, note().follow_up_date, open.description], [MOVED, "2026-12-30", `${CHANGED}\n\n${TEXT}`]);
  assert.equal((await user("listProjects", {}) as unknown as Row[])[0].with_assistant[0].promised, "2026-12-30");
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([note().verdict, note().statement, note().follow_up_date, open.description], ["insufficient", PROMISE, "2026-12-25", TEXT]);
  // The day alone, or none any more.
  await user("answerFact", { fact_id: NOTE, answer: "fix", follow_up_date: "2026-12-30" });
  assert.deepEqual([note().verdict, note().statement, note().follow_up_date, open.description], ["edited", PROMISE, "2026-12-30", `${CHANGED}\n\n${TEXT}`]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: PROMISE, follow_up_date: null });
  assert.equal(note().follow_up_date, null);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "fix", statement: MOVED, follow_up_date: "2026-02-31" }), { message: "Choose a day." });
  // Nothing is read out of the sentence, and a plain yes changes nothing.
  assert.equal((await user("answerFact", { fact_id: NOTE, answer: "fix", statement: MOVED })).follow_up_date, "2026-12-25");
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal((await user("answerFact", { fact_id: NOTE, answer: "yes", follow_up_date: "2026-12-25" })).verdict, "approved");
});

test("where the database still refuses the day, her words are saved and the day stays", async () => {
  const open = unsettled(true);
  const answered = await user("answerFact", { fact_id: NOTE, answer: "fix", statement: MOVED, follow_up_date: "2026-12-30" });
  assert.deepEqual([answered.verdict, answered.follow_up_date], ["edited", "2026-12-25"]);
  assert.deepEqual([note().statement, note().follow_up_date, open.description], [MOVED, "2026-12-25", `Corrected by Jarvis: ${MOVED}\n\n${TEXT}`]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([note().verdict, note().statement, open.description], ["insufficient", PROMISE, TEXT]);
  // The day alone cannot be saved there, so the answer reads as a yes and says which day the note has.
  const alone = await user("answerFact", { fact_id: NOTE, answer: "fix", statement: PROMISE, follow_up_date: "2026-12-30" });
  assert.deepEqual([alone.verdict, alone.follow_up_date, note().verdict, open.description], ["approved", "2026-12-25", "approved", TEXT]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal(note().verdict, "insufficient");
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

test("undoing the VA's edit brings back the day the User set", async () => {
  promise();
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-30" });
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Send comps.", follow_up_date: "2027-01-08" });
  const undone = await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual([undone.statement, undone.follow_up_date, undone.confirmed_by_user], [PROMISE, "2026-12-30", true]);

  // A correction of the words alone set no day. The edit is taken back whole, so the day it changed is as it was.
  promise();
  tables.audit_log = [];
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send Dana five comps by Friday, December 25." });
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Send comps.", follow_up_date: "2027-01-08" });
  assert.equal((await va("setVerdict", { fact_id: NOTE, verdict: "pending" })).follow_up_date, "2026-12-25");
});

test("a watch that had happened comes back as happened, with its ticket", async () => {
  const watch: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, condition: "Rates under 6%", status: "met", met_at: "2026-12-20T10:00:00Z", task_id: "t", last_result: { met: true } };
  tables.watches = [watch];
  await va("updateWatch", { watch_id: watch.id, status: "closed" });
  assert.equal((await va("updateWatch", { watch_id: watch.id, status: "met" })).status, "met");
  assert.deepEqual([watch.status, watch.met_at, watch.task_id], ["met", "2026-12-20T10:00:00Z", "t"]);
  // Only a watch that did happen can go back to it.
  Object.assign(watch, { status: "closed", met_at: null });
  assert.equal((await va("updateWatch", { watch_id: watch.id, status: "met" })).status, "closed");
});

test("saving the draft again replaces the file that is not sent yet, and a sent file stays", async () => {
  const task = Object.assign(tables.tasks[0], { status: "in_progress", requested_via: "auto" });
  tables.task_drafts = [{ task_id: task.id, status: "ready", body: "Sunday January 4", gaps: [], updated_at: "2026-12-24T10:00:00Z", edited_at: null }];
  const draft = async () => (await va("getTask", { task_id: task.id })).draft.saved_file;
  assert.equal(await draft(), null);
  tables.files.push({ id: randomUUID(), task_id: task.id, project_id: PROJECT, kind: "deliverable", status: "draft", name: "photo.pdf", path: "a/b/c-photo.pdf", created_at: "2026-12-24T09:00:00Z" });

  const first = await va("saveTextDeliverable", { task_id: task.id, text: "Sunday January 4", name: "Photographer" });
  assert.deepEqual(await draft(), { id: first.id, newer_draft: false });
  assert.deepEqual((await va("saveDraftText", { task_id: task.id, body: "Monday January 4" })).saved_file, { id: first.id, newer_draft: true });
  assert.deepEqual(await draft(), { id: first.id, newer_draft: true });

  const second = await va("saveTextDeliverable", { task_id: task.id, text: "Monday January 4", name: "Photographer" });
  assert.equal(second.id, first.id);
  assert.deepEqual(tables.files.map((f) => f.name), ["photo.pdf", "Photographer.txt"]);
  assert.deepEqual([...stored.keys()], [second.path]);
  assert.equal(String(stored.get(second.path)), "Monday January 4");
  assert.deepEqual(await draft(), { id: first.id, newer_draft: false });

  tables.files[1].status = "delivered";
  const third = await va("saveTextDeliverable", { task_id: task.id, text: "Tuesday January 5", name: "Photographer" });
  assert.notEqual(third.id, first.id);
  assert.deepEqual(tables.files.map((f) => f.status), ["draft", "delivered", "draft"]);
  assert.equal(stored.size, 2);
});

test("delivered by the day needed counts only tickets with such a day, and their first delivery", async () => {
  const task = Object.assign(tables.tasks[2], { origin_fact_id: null, delivered_at: "2026-12-24T18:00:00Z" });
  tables.tasks = [task];
  const rate = async () => (await va("vaQc", { agent_id: USER.id, range: "all" })).byDayRate;
  assert.equal(await rate(), null);
  const needed = (day: string, at: string) => tables.audit_log.push({ action: "task.needed_by", object_type: "task", object_id: task.id, detail: { needed_by: day }, at });
  needed("2026-12-24", "2026-12-20T10:00:00Z");
  assert.equal(await rate(), 100);
  // Noon in London is still the day before for this User, so it is the User's day that counts.
  task.delivered_at = "2026-12-25T07:59:00Z";
  assert.equal(await rate(), 100);
  task.delivered_at = "2026-12-25T08:01:00Z";
  assert.equal(await rate(), 0);
  // An ETA given early is no day the User needed, and a second delivery does not make the first one late.
  task.eta = "2027-01-30T10:00:00Z";
  assert.equal(await rate(), 0);
  for (const at of ["2026-12-23T18:00:00Z", "2026-12-25T08:01:00Z"]) tables.audit_log.push({ action: "task.deliver", object_type: "task", object_id: task.id, detail: {}, at });
  assert.equal(await rate(), 100);
  // The day of a showing is no deadline.
  tables.tasks.push(Object.assign(ticket("delivered"), { delivered_at: "2026-12-26T18:00:00Z" }));
  Object.assign(note(), { verdict: "approved", tag: "User", statement: "Jarvis will confirm the showing on Thursday, December 24 at 10 AM.", follow_up_date: "2026-12-24" });
  assert.equal(await rate(), 100);
});

test("ev2-4: an open ticket whose day has passed counts as missed, and one that has time does not", async () => {
  const now = new Date().toISOString();
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  tables.facts = [];
  tables.tasks = [];
  const rate = async (range = "all") => (await va("vaQc", { agent_id: USER.id, range })).byDayRate;
  let n = 0;
  const needed = (task: Row, by: string) => tables.audit_log.push({ action: "task.needed_by", object_type: "task", object_id: task.id, detail: { needed_by: by }, at: new Date(Date.parse("2026-01-01T10:00:00Z") + (n += 1000)).toISOString() });
  const add = (status: string, by: string, more: Row = {}) => {
    const task = Object.assign(ticket(status), { origin_fact_id: null, delivered_at: null, ...more });
    tables.tasks.push(task);
    needed(task, by);
    return task;
  };
  add("delivered", day(3), { delivered_at: now });
  assert.equal(await rate(), 100);
  const late = add("in_progress", day(-30));
  assert.equal(await rate(), 50);
  // This week it missed nothing: its day was a month ago.
  assert.equal(await rate("week"), 100);
  add("received", day(5));
  add("cancelled", day(-30));
  assert.equal(await rate(), 50);
  // The day was moved, so it has time again.
  needed(late, day(4));
  assert.equal(await rate(), 100);
  needed(late, day(-30));
  // Delivered in time and sent back: its first delivery counts, not that it is open again.
  tables.audit_log.push({ action: "task.deliver", object_type: "task", object_id: late.id, detail: {}, at: "2026-01-02T18:00:00Z" });
  assert.equal(await rate(), 100);
});

const checks = { pii: true, fair_housing: true, type_match: true };
const DAY_ONLY = { fact_id: NOTE, day_only: true };

test("a day the VA changes is said on the ticket, and its words stay", async () => {
  const open = promise();
  opened(open);
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Jarvis will send Dana three comps by Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: note().suggested_task });
  const text = `Patrick set the day to Monday, December 28.\n\n${TEXT}`;
  assert.deepEqual([open.description, note().suggested_task.description, tables.task_messages.at(-1)?.body], [text, TEXT, "Patrick set the day to Monday, December 28."]);
  await va("submitEvent", { event_id: EVENT, checks });
  assert.equal(open.description, text);
  // A request the VA typed anew goes onto the ticket as typed, under the line.
  const again = promise();
  opened(again);
  tables.events[0].status = "in_review";
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: PROMISE, follow_up_date: "2026-12-28", suggested_task: { ...note().suggested_task, description: "Five sales, by December 25 if you can." } });
  await va("submitEvent", { event_id: EVENT, checks });
  assert.equal(again.description, "Patrick set the day to Monday, December 28.\n\nFive sales, by December 25 if you can.");
});

test("the first line of a ticket never names a day the VA has moved or removed since", async () => {
  const open = promise();
  const thread = () => tables.task_messages.at(-1)?.body;
  await user("correctFact", { fact_id: NOTE, follow_up_date: "2026-12-30" });
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: PROMISE, subject: null, follow_up_date: "2027-01-04" });
  assert.equal(open.description, `Patrick set the day to Monday, January 4.\n\n${TEXT}`);
  // Taken back to the User's own correction, the line is there again.
  await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual([open.description, note().follow_up_date], [`${CHANGED}\n\n${TEXT}`, "2026-12-30"]);
  // A11: the day is emptied. The line goes and the thread says so.
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: PROMISE, subject: null, follow_up_date: null });
  assert.deepEqual([open.description, thread(), note().follow_up_date], [TEXT, "Patrick removed the day.", null]);
  // Behind a corrected sentence only the day goes.
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send five comps.", follow_up_date: "2026-12-30" });
  assert.match(open.description, /^Corrected by Jarvis: Jarvis will send five comps\. Due Wednesday, December 30\.\n/);
  await va("setVerdict", { ...DAY_ONLY, follow_up_date: null });
  assert.equal(open.description, `Corrected by Jarvis: Jarvis will send five comps.\n\n${TEXT}`);
});

test("approving keeps the day the VA just set on a note the User corrected", async () => {
  const words = "Jarvis will send Dana four comps.";
  Object.assign(note(), { statement: "Jarvis will send Dana comps.", ai_statement: "Jarvis will send Dana comps.", follow_up_date: null });
  await user("correctFact", { fact_id: NOTE, statement: words });
  // As the screen sends it now, without day_only.
  const set = () => va("setVerdict", { fact_id: NOTE, verdict: "edited", from: "edited", statement: words, follow_up_date: "2026-12-30" });
  await set();
  assert.equal((await va("setVerdict", { fact_id: NOTE, verdict: "approved" })).follow_up_date, "2026-12-30");
  // A12 and Q9: Undo takes back the approval, not the day that was saved by itself.
  assert.equal((await va("setVerdict", { fact_id: NOTE, verdict: "pending" })).follow_up_date, "2026-12-30");
  assert.deepEqual([(await va("setVerdict", { fact_id: NOTE, verdict: "approved" })).follow_up_date, note().statement], ["2026-12-30", words]);
});

test("setting only the day leaves who decided the note, and the User can still undo", async () => {
  Object.assign(note(), { statement: "Jarvis will send Dana comps.", ai_statement: "Jarvis will send Dana comps.", follow_up_date: null });
  await va("setVerdict", { ...DAY_ONLY, follow_up_date: "2026-12-29" });
  assert.deepEqual([note().verdict, note().verified_by, note().follow_up_date], ["pending", null, "2026-12-29"]);
  note().follow_up_date = null;
  await user("correctFact", { fact_id: NOTE, statement: "Jarvis will send Dana four comps." });
  const at = note().verified_at;
  const saved = await va("setVerdict", { ...DAY_ONLY, follow_up_date: "2026-12-30" });
  assert.deepEqual([saved.verified_by, saved.verified_at, saved.verdict, saved.confirmed_by_user], [USER.id, at, "edited", true]);
  await user("correctFact", { fact_id: NOTE, undo: true });
  // The words go back. The day was set by the VA, not by the correction.
  assert.deepEqual([note().statement, note().follow_up_date], ["Jarvis will send Dana comps.", "2026-12-30"]);
  await assert.rejects(va("setVerdict", { ...DAY_ONLY }), { message: "Choose a day." });
});

test("the User and their VA see what a note said before the correction", async () => {
  const seen = async () => {
    const mine = (await user("getProject", { project_id: PROJECT })).facts[0];
    const theirs = (await va("getEvent", { event_id: EVENT })).facts[0];
    assert.deepEqual([mine.corrected_from, mine.corrected_from_day], [theirs.corrected_from, theirs.corrected_from_day]);
    return [mine.corrected_from, mine.corrected_from_day];
  };
  assert.deepEqual(await seen(), [undefined, undefined]);
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  // Corrected twice, it is still the first wording, which is what the summary was written from.
  await user("correctFact", { fact_id: NOTE, statement: "Dana's budget is $960,000.", follow_up_date: "2026-12-28" });
  assert.deepEqual(await seen(), [WRONG, "2026-12-24"]);
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual(await seen(), [WRONG, "2026-12-24"]);
  // The VA's wording is not the User's correction.
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Dana can pay $950,000." });
  assert.deepEqual(await seen(), [undefined, undefined]);
});

/* ---------- The time zone of the User ---------- */

test("d2: the times follow the phone when the User says so, and only a zone that is kept is never asked about again", async () => {
  const other = { ...person("agent", "Morgan Bailey") };
  const admin = { ...person("admin", "Ada Lin") };
  tables.profiles = [{ ...USER }, { ...VA }, other, admin] as unknown as Row[];
  const as = (id: string) => (name: string, args: Row) => handlers[name]({ profile: { ...tables.profiles.find((p) => p.id === id) } as unknown as Profile }, args) as Promise<Row>;
  const [her, them] = [as(USER.id), as(other.id)];
  const zones = () => tables.profiles.map((p) => p.timezone);
  const LA = "America/Los_Angeles";
  assert.equal((await her("me", {})).timezone_answered, false);

  // Refused: nothing is changed and nothing counts as an answer.
  for (const id of [VA.id, admin.id]) await assert.rejects(as(id)("saveMyTimezone", { timezone: "America/Denver" }), { status: 403 });
  for (const timezone of ["Mars/Olympus", "Europe/London", "", null, undefined]) await assert.rejects(her("saveMyTimezone", { timezone }), { status: 400 });
  assert.deepEqual([zones(), tables.audit_log.length], [[LA, LA, LA, LA], 0]);

  // Moves, on her own row only, whoever else is named.
  await her("saveMyTimezone", { timezone: "America/Denver", user_id: other.id, id: other.id });
  assert.deepEqual(zones(), ["America/Denver", LA, LA, LA]);
  const answered = await her("me", {});
  assert.deepEqual([answered.timezone_answered, answered.profile.timezone], [false, "America/Denver"]);
  const { actor_id, action, object_type, object_id, detail } = tables.audit_log[0];
  assert.deepEqual({ actor_id, action, object_type, object_id, detail }, { actor_id: USER.id, action: "profile.timezone", object_type: "profile", object_id: USER.id, detail: { timezone: "America/Denver", before: LA } });

  // Keeps, also a zone that is not on the list.
  assert.equal((await them("me", {})).timezone_answered, false);
  tables.profiles[2].timezone = "America/Detroit";
  await them("saveMyTimezone", { timezone: "America/Detroit" });
  assert.deepEqual([(await them("me", {})).timezone_answered, zones()[2]], [true, "America/Detroit"]);
  // The last answer counts, whichever came before.
  await her("saveMyTimezone", { timezone: "America/Denver" });
  assert.equal((await her("me", {})).timezone_answered, true);
  await her("saveMyTimezone", { timezone: LA });
  assert.equal((await her("me", {})).timezone_answered, false);
  // ud2j-5: picked in Your details while the phone is elsewhere, it is an answer, until the next one.
  await her("saveMyTimezone", { timezone: "America/New_York", chosen: true });
  assert.equal((await her("me", {})).timezone_answered, true);
  await her("saveMyTimezone", { timezone: LA, chosen: "yes" });
  assert.equal((await her("me", {})).timezone_answered, false);
});

test("approving the clear notes in one step leaves out a promise or a request without a day", async () => {
  const base = { ...tables.facts[0], confidence: 0.9, follow_up_date: null };
  const add = (name: string, over: Row) => ({ ...base, id: randomUUID(), statement: name, ...over });
  tables.facts = [
    add("promise without a day", {}),
    add("request without a day", { tag: "Request" }),
    add("promise with a day", { follow_up_date: "2026-12-28" }),
    add("request with a day", { tag: "Request", follow_up_date: "2026-12-28" }),
    add("promise that waits on something", { follow_up_condition: "Lender sends pre-approval" }),
    add("the client's step", { tag: "Client" }),
    add("no tag", { tag: null }),
    add("another section", { section: "timeline", tag: null }),
    add("unsure", { tag: "Client", confidence: 0.7 }),
    // R19: the reading gives 0.8 and 0.85 to a guess, so those are read one by one. From 0.9 on a note is clear.
    add("nearly", { tag: "Client", confidence: 0.85 }),
    add("declined", { tag: "Client", verdict: "declined" }),
  ];
  const answer = await va("approveConfident", { event_id: EVENT });
  const approved = tables.facts.filter((f) => f.verdict === "approved").map((f) => f.statement);
  assert.deepEqual(approved, ["promise with a day", "request with a day", "promise that waits on something", "the client's step", "no tag", "another section"]);
  assert.equal(answer.approved, 6);
  assert.deepEqual([tables.facts[0].verdict, tables.facts[0].verified_by, tables.audit_log.at(-1)?.detail], ["pending", null, { count: 6 }]);
  // With nothing left but those, nothing happens.
  assert.equal((await va("approveConfident", { event_id: EVENT })).approved, 0);
});

test("a User with two VAs reads the name of the one who did it, everywhere", async () => {
  const second = person("va", "Paolo Santos");
  tables.profiles.push(second as unknown as Row);
  // The second VA's row comes first, as a database may give it.
  tables.assignments = [{ agent_id: USER.id, va_id: second.id, created_at: "2026-12-24T02:25:30+00:00" }, { agent_id: USER.id, va_id: VA.id, created_at: "2026-11-30T17:10:00+00:00" }];
  const [open] = tables.tasks;
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T18:00:00Z", submitted_by: second.id });
  Object.assign(note(), { verdict: "approved", verified_by: second.id });
  tables.files = [{ id: randomUUID(), project_id: PROJECT, task_id: open.id, kind: "deliverable", status: "delivered", name: "Homes", uploaded_by: second.id, created_at: "2026-12-24T18:00:00Z" }];
  // Paolo saved it, and Patrick delivered it.
  tables.audit_log.push({ actor_id: VA.id, action: "task.deliver", object_id: open.id, detail: {}, at: "2026-12-24T18:05:00Z" });
  tables.task_messages = [VA, second].map((p, i) => ({ id: randomUUID(), task_id: open.id, sender_id: p.id, sender_role: "va", channel: "in_app", body: "Hello", created_at: `2026-12-24T1${i}:00:00Z` }));

  assert.equal((await user("me", {})).assistant, "Patrick Hale");
  const page = await user("getProject", { project_id: PROJECT });
  assert.deepEqual([page.va.name, page.lastVerified.by, page.events[0].verified_by, page.files[0].delivered_by], ["Patrick Hale", "Paolo Santos", "Paolo Santos", "Patrick Hale"]);
  const card = await user("getTask", { task_id: open.id });
  assert.deepEqual([card.messages.map((m: Row) => m.sender_name), card.files[0].uploaded_by_name], [["Patrick Hale", "Paolo Santos"], "Paolo Santos"]);
  await assert.rejects(user("updateTask", { task_id: Object.assign(open, { status: "in_progress" }).id, title: "Other" }), { message: "Work on this has already started." });

  // The console keeps them.
  const staffed = await va("getProject", { project_id: PROJECT });
  assert.deepEqual([staffed.lastVerified.by, staffed.files[0].uploaded_by_name], ["Paolo Santos", "Paolo Santos"]);
  assert.deepEqual((await va("getTask", { task_id: open.id })).messages.map((m: Row) => m.sender_name), ["Patrick Hale", "Paolo Santos"]);
});

test("work she copied, saved or sent counts as used, and never takes the place of Edited it", async () => {
  const work = ticket("delivered", { agent_feedback: null, delivered_at: "2026-12-24T17:00:00Z" });
  tables.tasks = [work];
  const waiting = async () => (await user("listProjects", {}))[0].waiting.filter((w: Row) => w.kind === "ready").length;
  const take = () => user("setTaskFeedback", { task_id: work.id, feedback: "used_as_is" });
  assert.equal(await waiting(), 1);
  assert.equal((await take()).agent_feedback, "used_as_is");
  assert.equal(await waiting(), 0);
  // Once more is no error.
  assert.equal((await take()).agent_feedback, "used_as_is");
  // She had set it aside, and took it after all.
  await user("setTaskFeedback", { task_id: work.id, feedback: "not_used" });
  assert.equal((await take()).agent_feedback, "used_as_is");
  // What the VA wrote down stays, whatever her screen still shows.
  await va("setTaskFeedback", { task_id: work.id, feedback: "edited" });
  assert.equal((await take()).agent_feedback, "edited");
  // A VA can still correct it.
  assert.equal((await va("setTaskFeedback", { task_id: work.id, feedback: "used_as_is" })).agent_feedback, "used_as_is");
});

test("a conversation the VA escalated stays with the User, without its notes and without the reason", async () => {
  await va("escalateEvent", { event_id: EVENT, note: "Two people, one voice." });
  const page = await user("getProject", { project_id: PROJECT });
  assert.deepEqual(page.events.map((e: Row) => [e.title, e.status, e.summary, e.escalation_note]), [["Budget call", "escalated", null, null]]);
  assert.deepEqual([page.facts, page.pendingEvents, page.processingEvents], [[], 0, 0]);
});

test("the notices name the VA who did it, whoever her assistant is", async () => {
  const second = person("va", "Paolo Santos");
  tables.profiles.push(second as unknown as Row);
  tables.assignments = [{ agent_id: USER.id, va_id: second.id, created_at: "2026-12-24T02:25:30+00:00" }, { agent_id: USER.id, va_id: VA.id, created_at: "2026-11-30T17:10:00+00:00" }];
  Object.assign(tables, { contact_prefs: [{ agent_id: USER.id, phone: null, notify: "email", brief: "off" }], notifications: [], mail_senders: [] });
  Object.assign(process.env, { RESEND_API_KEY: "unit-test", EMAIL_FROM: "x@example.invalid" });
  try {
    for (const who of [VA, second]) {
      const as = (name: string, args: Row) => handlers[name]({ profile: who }, args) as Promise<Row>;
      tables.notifications = [];
      const open = ticket("in_progress");
      tables.tasks = [open];
      tables.files = [{ id: randomUUID(), project_id: PROJECT, task_id: open.id, kind: "deliverable", status: "draft", name: "Homes", uploaded_by: who.id }];
      await as("sendTaskMessage", { task_id: open.id, body: "Which three?", ask: true });
      await as("deliverTask", { task_id: open.id });
      assert.deepEqual(tables.notifications.map((n) => [n.kind, n.sent_by, n.status]), [["question", who.id, "waiting"], ["delivered", who.id, "waiting"]]);
    }
  } finally {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  }
});

test("home and the client page say who asked, wrote and cancelled, and nobody when that person is not known", async () => {
  const bea = person("va", "Bea Lind");
  tables.profiles.push(bea as unknown as Row);
  const at = (minute: number) => `2026-12-25T18:0${minute}:00Z`;
  const [asked, wrote, gone] = ["waiting", "received", "cancelled"].map((s, i) => ticket(s, { title: `Request ${i}`, created_at: at(0), assigned_at: at(0) }));
  tables.tasks = [asked, wrote, gone];
  tables.task_messages = [asked, wrote].map((t) => ({ id: randomUUID(), task_id: t.id, sender_id: bea.id, sender_role: "va", channel: "in_app", body: "With the railing?", created_at: at(1) }));
  tables.audit_log.push({ actor_id: bea.id, action: "task.cancel", object_id: gone.id, detail: {}, at: at(2) });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: at(0), submitted_by: VA.id });
  // Bea wrote the question. Patrick left the other note open for her.
  const plain = { ...note(), id: randomUUID(), verdict: "insufficient", verified_by: VA.id, resolved_at: null, section: "questions", statement: "Does the shed stay?" };
  Object.assign(note(), { verdict: "insufficient", verified_by: VA.id, resolved_at: null });
  tables.facts.push(plain);
  tables.audit_log.push({ actor_id: bea.id, action: "fact.ask", object_id: NOTE, detail: { question: "By Tuesday?" }, at: at(2) });
  const rows = async () => (await user("listProjects", {}))[0].waiting.map((w: Row) => [w.kind, w.by]);
  const page = async () => {
    const p = await user("getProject", { project_id: PROJECT });
    return [p.tasks.find((t: Row) => t.id === asked.id).asked_by, ...[NOTE, plain.id].map((id) => p.needsInput.find((f: Row) => f.id === id).asked_by)];
  };
  assert.deepEqual((await rows()).sort(), [["cancelled", "Bea"], ["note", "Bea"], ["note", "Patrick"], ["question", "Bea"], ["wrote", "Bea"]]);
  assert.deepEqual(await page(), ["Bea Lind", "Bea Lind", "Patrick Hale"]);
  // Both read out the question.
  assert.equal((await user("listProjects", {}))[0].waiting.find((w: Row) => w.id === asked.id).text, "With the railing?");
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).tasks.map((t: Row) => [t.id, t.question]).filter(([, question]: string[]) => question), [[asked.id, "With the railing?"]]);
  // Her account is gone.
  tables.profiles = tables.profiles.filter((p) => p.id !== bea.id);
  assert.deepEqual((await rows()).sort(), [["cancelled", null], ["note", null], ["note", "Patrick"], ["question", null], ["wrote", null]]);
  assert.deepEqual(await page(), [null, null, "Patrick Hale"]);
});

test("the shared page has no label for what she put in other words, and no change that is none any more", async () => {
  Object.assign(note(), { section: "needs", tag: "Must have", statement: "A yard." });
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const shared = async () => {
    const f = ((await handlers.shareView({ profile: null } as never, { token: "t" })) as Row).facts.find((x: Row) => x.id === NOTE);
    assert.ok(!("corrected_from" in f));
    return [f.statement, f.tag, f.changed_from ?? null];
  };
  const submit = () => Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-25T18:00:00Z", submitted_by: VA.id });
  await user("correctFact", { fact_id: NOTE, statement: "A patio." });
  submit();
  assert.deepEqual(await shared(), ["A patio.", null, null]);
  tables.audit_log = [];
  Object.assign(note(), { verified_by: VA.id, verdict: "approved" });
  assert.deepEqual(await shared(), ["A patio.", "Must have", null]);

  Object.assign(tables.events[0], { status: "ready", submitted_at: null, submitted_by: null });
  Object.assign(note(), { section: "budget", tag: "Budget", statement: "List at $515,000.", change_type: "changed", changed_from: "$519,000", verdict: "pending", verified_by: null });
  await user("correctFact", { fact_id: NOTE, statement: "List at $519,000." });
  submit();
  assert.deepEqual(await shared(), ["List at $519,000.", "Budget", null]);
  await user("correctFact", { fact_id: NOTE, undo: true }).catch(() => null);
  Object.assign(note(), { statement: "List at $515,000." });
  assert.deepEqual(await shared(), ["List at $515,000.", "Budget", "$519,000"]);
});

/* ---------- a question to the User, and her answer in her own words ---------- */

const GARAGE = "Does unit 4 have a garage?";
const CHECKED = { consent: true, pii: true, fair_housing: true, type_match: true };
/** Everything an answer may never touch. */
const asItWas = () => JSON.stringify([tables.tasks, tables.task_messages, ...tables.facts.map((f) => ({ ...f, resolved_at: null }))]);
const openQuestion = () => Object.assign(note(), { section: "questions", tag: null, statement: GARAGE, ai_statement: GARAGE, follow_up_date: null, suggested_task: null });

test("the VA puts a line with a note she asks about, and changes or removes it until the User has answered", async () => {
  const ask = (question: string) => va("setQuestion", { fact_id: NOTE, question });
  await assert.rejects(ask("Before closing costs?"), { status: 409 });
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  assert.deepEqual(await ask("  Before\n closing costs?  "), { question: "Before closing costs?" });
  assert.equal((await va("getEvent", { event_id: EVENT })).facts[0].question, "Before closing costs?");
  // Nothing reaches the User before the conversation is submitted.
  assert.equal(JSON.stringify(await user("getProject", { project_id: PROJECT })).includes("closing costs"), false);
  await assert.rejects(ask("x".repeat(201)), /is too long\. Shorten it by 1 character\./);
  await assert.rejects(user("setQuestion", { fact_id: NOTE, question: "Mine?" }), { status: 403 });

  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  await ask("Does that include closing costs?");
  const shown = async () => (await user("getProject", { project_id: PROJECT })).needsInput[0];
  assert.equal((await shown()).question, "Does that include closing costs?");
  await ask("");
  assert.equal((await shown()).question, null);
  await ask("Does that include closing costs?");
  const before = asItWas();
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "Yes, all of it.", asked: "Does that include closing costs?" });
  await assert.rejects(ask("One more thing?"), { status: 409, message: "This was already answered." });
  assert.equal(asItWas(), before);
});

test("an answer closes the question in every list, is kept as her own words, and Undo brings the question back", async () => {
  openQuestion();
  const EARLIER = randomUUID();
  tables.events.push({ ...tables.events[0], id: randomUUID(), status: "submitted", title: "First call" });
  tables.facts.push({ ...note(), id: EARLIER, event_id: tables.events[1].id, statement: "Is there a garage?", verdict: "approved" });
  note().supersedes_id = EARLIER;
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  const mine = async () => ((await va("vaCheckin", { agent_id: USER.id })).items as Row[]).filter((it) => [NOTE, EARLIER].includes(it.id));
  assert.deepEqual((await mine()).map((it) => it.kind), ["confirm", "question"]);
  assert.equal((await mine())[0].ask, "A question about Dana: does unit 4 have a garage?");

  const before = asItWas();
  // A day and a price in her words are words.
  const words = "Yes, for $500 more, from January 9.";
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "answer", words: "  " }), { message: "Your answer is required." });
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "answer", words: "x".repeat(401) }), /is too long\. Shorten it by 1 character\./);
  await assert.rejects(va("answerFact", { fact_id: NOTE, answer: "answer", words }), { status: 403 });
  assert.deepEqual(await user("answerFact", { fact_id: NOTE, answer: "answer", words, asked: null }), { ok: true });
  assert.equal(asItWas(), before);
  assert.ok(note().resolved_at && tables.facts[1].resolved_at);

  assert.deepEqual(await mine(), []);
  const [said] = (await va("vaCheckin", { agent_id: USER.id })).answers;
  assert.deepEqual([said.title, said.project_name, said.answer.text], [GARAGE, "Dana Whitfield", words]);
  // Today has it too, until a VA has opened it.
  const today = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items.map((i: Row) => [i.title, i.about, i.client]);
  assert.deepEqual(await today(), [[words, GARAGE, "Dana Whitfield"]]);
  // Each answer is news by itself: opening the other one leaves this one, and only a note of this client can be opened here.
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: EARLIER });
  await assert.rejects(va("vaOpened", { project_id: PROJECT, place: "note", note_id: randomUUID() }), { status: 404 });
  assert.deepEqual([(await today()).length, (await va("vaMessages", {})).waiting, (await va("getProject", { project_id: PROJECT })).unopened.filter((x: string) => x.startsWith("note:"))], [1, 1, [`note:${NOTE}`]]);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: NOTE });
  assert.deepEqual([await today(), (await va("vaMessages", {})).waiting], [[], 0]);
  assert.equal((await va("getEvent", { event_id: EVENT })).facts.find((f: Row) => f.id === NOTE).answer.text, words);
  const page = await va("getProject", { project_id: PROJECT });
  assert.deepEqual([page.needsInput, page.userAnswered.map((f: Row) => [f.id, f.answer.text])], [[], [[NOTE, words]]]);
  // The page made for somebody else does not have her words, and nothing on hers says that the note is verified.
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  assert.equal(JSON.stringify(await handlers.shareView({ profile: null } as never, { token: "t" })).includes("$500"), false);
  const hers = await user("getProject", { project_id: PROJECT });
  assert.deepEqual([hers.facts, hers.needsInput, hers.userAnswered.map((f: Row) => [f.statement, f.answer.text])], [[], [], [[GARAGE, words]]]);
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "answer", words: "Again" }), { status: 409 });

  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal(asItWas(), before);
  assert.deepEqual((await mine()).map((it) => it.kind), ["confirm", "question"]);
  assert.deepEqual([(await va("vaCheckin", { agent_id: USER.id })).answers, (await va("getProject", { project_id: PROJECT })).userAnswered], [[], []]);
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "undo" }), { status: 409 });
});

test("a question on a statement: the answer moves no day, no ticket and no promise, and a question that changed is read again", async () => {
  Object.assign(note(), { verdict: "insufficient", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z" });
  tables.events[0].status = "submitted";
  // Without a question there is nothing to answer.
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "answer", words: "Yes" }));
  await va("setQuestion", { fact_id: NOTE, question: "Is that before closing costs?" });
  const row = (await va("vaCheckin", { agent_id: USER.id })).items.find((it: Row) => it.id === NOTE);
  assert.equal(row.ask, `I noted this about Dana: "${WRONG}" Is that before closing costs?`);
  // Its row shows the question and the note.
  assert.deepEqual([row.question, row.title], ["Is that before closing costs?", WRONG]);
  const changed = { status: 409, message: "The question just changed. Read it again." };
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "yes", asked: null }), changed);
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "answer", words: "Yes", asked: "Is it cash?" }), changed);
  const before = asItWas();
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "No, by December 30 it is $950,000.", asked: "Is that before closing costs?" });
  assert.equal(asItWas(), before);
  // Nobody said the note is right, so it does not stand as a verified one.
  assert.deepEqual((await va("getProject", { project_id: PROJECT })).facts, []);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal((await user("getProject", { project_id: PROJECT })).needsInput[0].question, "Is that before closing costs?");
  // Fix still works on it, settles the question and can be undone.
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: RIGHT });
  assert.equal((await va("getEvent", { event_id: EVENT })).facts[0].question, null);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal((await user("getProject", { project_id: PROJECT })).needsInput[0].question, "Is that before closing costs?");
});

test("a price she answered a question on stays on her page with her words, also while the VA has the conversation open again", async () => {
  Object.assign(note(), { section: "decisions", tag: null, statement: "The house is asking $785,000.", follow_up_date: null, suggested_task: null });
  tables.tasks = [];
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  await va("setQuestion", { fact_id: NOTE, question: "Do I use 785?" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "Use 785.", asked: "Do I use 785?" });
  const mine = async () => {
    const page = await user("getProject", { project_id: PROJECT, as_agent: true });
    return [page.facts.length, page.needsInput.length, page.userAnswered.map((f: Row) => [f.section, f.statement, f.verdict, f.answer.text])];
  };
  const kept = [0, 0, [["decisions", "The house is asking $785,000.", "insufficient", "Use 785."]]];
  assert.deepEqual(await mine(), kept);
  await va("reopenEvent", { event_id: EVENT });
  assert.deepEqual(await mine(), kept);
  // Once the VA has settled the note it stands as a note again, and only once.
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "The house is asking $785,000." });
  assert.equal((await user("getProject", { project_id: PROJECT, as_agent: true })).facts[0].answer.text, "Use 785.");
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  const after = await user("getProject", { project_id: PROJECT, as_agent: true });
  assert.deepEqual([after.facts.map((f: Row) => [f.statement, f.answer.text]), after.userAnswered], [[["The house is asking $785,000.", "Use 785."]], []]);
});

/** The note as the User answered it, in a conversation the VA submitted long ago. */
function answeredNote(over: Row) {
  Object.assign(note(), { verdict: "insufficient", follow_up_date: null, suggested_task: null, tag: null, resolved_at: "2026-12-20T09:00:00Z", ...over });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-19T09:00:00Z" });
  tables.tasks = [];
  tables.audit_log.push({ actor_id: USER.id, action: "fact.answer", object_type: "fact", object_id: NOTE, detail: { answer: "answer", words: "Use 785.", question: null }, at: "2026-12-20T09:00:00Z" });
}

test("the VA settles a note she answered from Deal status, also after the 24 hours to reopen", async () => {
  const PRICE = "The house is asking $785,000.";
  answeredNote({ section: "decisions", statement: PRICE });
  const page = async () => {
    const p = await va("getProject", { project_id: PROJECT });
    return [p.facts.map((f: Row) => [f.statement, f.verdict]), p.userAnswered.map((f: Row) => f.answer.text)];
  };
  assert.deepEqual(await page(), [[], ["Use 785."]]);
  const news = async () => (await va("vaMessages", {})).waiting;
  assert.equal(await news(), 1);
  await assert.rejects(user("settleAnswer", { fact_id: NOTE, from_statement: PRICE }), { status: 403 });
  await assert.rejects(va("settleAnswer", { fact_id: NOTE, from_statement: "Something older" }), { status: 409 });
  await assert.rejects(va("settleAnswer", { fact_id: NOTE, from_statement: PRICE, statement: "  " }), /required/);
  const WORDS = "The house is asking $785,000, says Jarvis.";
  assert.deepEqual(await va("settleAnswer", { fact_id: NOTE, from_statement: PRICE, statement: WORDS }), { ok: true });
  assert.deepEqual(await page(), [[[WORDS, "edited"]], []]);
  assert.equal(await news(), 0);
  // Her answer stays under it, for the VA and on her page.
  for (const as of [va, user]) assert.equal((await as("getProject", { project_id: PROJECT })).facts[0].answer.text, "Use 785.");
  // The page made for somebody else does not have it.
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  assert.equal(JSON.stringify(await handlers.shareView({ profile: null } as never, { token: "t" })).includes("Use 785"), false);
  assert.equal(note().verified_by, VA.id);
  // Settled is settled, for a second VA and for her.
  await assert.rejects(va("settleAnswer", { fact_id: NOTE, from_statement: WORDS }), { status: 409 });
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "undo" }), { status: 409 });
});

test("a promise she answered on gets its day and its one suggested ticket, and closes the promise it replaces", async () => {
  const EARLIER = randomUUID();
  const task = { title: "Send five homes", description: "", category: "Research", est_minutes: null };
  answeredNote({ section: "next_steps", tag: "User", statement: "Jarvis will send five homes.", suggested_task: task, supersedes_id: EARLIER });
  tables.facts.push({ ...note(), id: EARLIER, verdict: "approved", resolved_at: null, supersedes_id: null, suggested_task: null });
  await va("settleAnswer", { fact_id: NOTE, from_statement: "Jarvis will send five homes.", follow_up_date: "2027-01-08" });
  assert.deepEqual([note().verdict, note().follow_up_date, note().resolved_at], ["edited", "2027-01-08", null]);
  assert.ok(tables.facts.find((f) => f.id === EARLIER)?.resolved_at);
  assert.deepEqual(tables.tasks.map((t) => [t.title, t.status, t.origin_fact_id]), [["Send five homes", "suggested", NOTE]]);
});

test("a question she answered leaves the VA's lists once the VA is done with it, and stays on her page", async () => {
  answeredNote({ section: "questions", statement: GARAGE });
  const lists = async () => [(await va("getProject", { project_id: PROJECT })).userAnswered.length, (await va("vaCheckin", { agent_id: USER.id })).answers.length, (await user("getProject", { project_id: PROJECT })).userAnswered.length];
  const before = await lists();
  assert.deepEqual([before[0], before[2]], [1, 1]);
  // A question is no statement that could be approved.
  await assert.rejects(va("settleAnswer", { fact_id: NOTE, from_statement: GARAGE }), { status: 409 });
  assert.equal((await va("vaMessages", {})).waiting, 1);
  await va("resolveFact", { fact_id: NOTE });
  assert.deepEqual(await lists(), [0, 0, 1]);
  // Done with, it still says what she answered.
  assert.deepEqual((await va("getProject", { project_id: PROJECT })).closed.map((f: Row) => [f.id, f.answer?.text]), [[NOTE, "Use 785."]]);
  assert.equal((await va("vaMessages", {})).waiting, 0);
  await va("resolveFact", { fact_id: NOTE, undo: true });
  assert.deepEqual(await lists(), before);
  assert.ok(note().resolved_at);
});

test("a risk she answered can be done with, any other statement is approved or edited, and once she puts it right herself her old answer goes", async () => {
  answeredNote({ section: "risks", statement: "The deck may be soft." });
  assert.deepEqual(await va("resolveFact", { fact_id: NOTE }), { ok: true });
  for (const section of ["people", "next_steps"]) {
    answeredNote({ section, statement: "Glenn wants a say in the price." });
    await assert.rejects(va("resolveFact", { fact_id: NOTE }), { message: "Approve or edit this note." });
  }
  await va("settleAnswer", { fact_id: NOTE, from_statement: "Glenn wants a say in the price." });
  const shown = async () => (await user("getProject", { project_id: PROJECT })).facts[0].answer?.text;
  assert.equal(await shown(), "Use 785.");
  note().verified_by = USER.id;
  assert.equal(await shown(), undefined);
});

test("a price she answered on gives way to the newer note that replaces it, an answered question stays", async () => {
  const NEWER = randomUUID();
  Object.assign(note(), { section: "decisions", tag: null, statement: "The house is asking $785,000.", follow_up_date: null, suggested_task: null, verdict: "insufficient", resolved_at: "2026-12-24T09:00:00Z" });
  tables.tasks = [];
  tables.events[0].status = "submitted";
  tables.audit_log.push({ actor_id: USER.id, action: "fact.answer", object_type: "fact", object_id: NOTE, detail: { answer: "answer", words: "Use 785.", question: null }, at: "2026-12-24T09:00:00Z" });
  tables.facts.push({ ...note(), id: NEWER, statement: "The house is asking $770,000.", verdict: "approved", resolved_at: null, supersedes_id: NOTE });
  const mine = async () => (await user("getProject", { project_id: PROJECT })).userAnswered.length;
  assert.equal(await mine(), 0);
  Object.assign(note(), { section: "questions" });
  assert.equal(await mine(), 1);
});

test("a question of the notes is put to her as you, and the VA reads it as it was noted", async () => {
  openQuestion();
  const asked = "Which Wednesday does Jarvis mean by next Wednesday, said on Wednesday, December 23?";
  Object.assign(note(), { statement: asked, ai_statement: asked, verdict: "insufficient" });
  tables.events[0].status = "submitted";
  const [hers, theirs] = [await user("getProject", { project_id: PROJECT }), await va("getProject", { project_id: PROJECT })];
  assert.equal(hers.needsInput[0].statement, "Which Wednesday do you mean by next Wednesday, said on Wednesday, December 23?");
  assert.equal(theirs.needsInput[0].statement, asked);
});

test("until the VA has checked a later conversation, an old promise keeps its old day on the VA's page and the shared one", async () => {
  const LATER = randomUUID();
  Object.assign(note(), { statement: "Jarvis will send five homes by Tuesday, December 29.", verdict: "approved", follow_up_date: "2026-12-29", created_at: "2026-12-24T04:00:00Z" });
  tables.events[0].status = "submitted";
  tables.events.push({ ...tables.events[0], id: randomUUID(), status: "ready", title: "Second call", occurred_at: "2026-12-25T04:00:00Z" });
  tables.facts.push({ ...note(), id: LATER, event_id: tables.events[1].id, statement: "Jarvis will send five homes by Wednesday, December 30.", verdict: "pending", follow_up_date: "2026-12-30", supersedes_id: NOTE, created_at: "2026-12-25T04:00:00Z" });
  // The one ticket of the promise hangs on the newer note.
  const [open] = (tables.tasks = [ticket("received", { origin_fact_id: LATER })]);
  tables.audit_log.push({ actor_id: null, action: "task.follow", object_type: "task", object_id: open.id, detail: { from: NOTE, to: LATER, before: {}, after: {} }, at: "2026-12-25T04:00:00Z" });
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const days = (facts: Row[]) => facts.map((f) => [f.id, f.follow_up_date]);
  assert.deepEqual(days((await va("getProject", { project_id: PROJECT })).facts), [[NOTE, "2026-12-29"]]);
  assert.deepEqual(days((await handlers.shareView({ profile: null } as never, { token: "t" }) as Row).facts), [[NOTE, "2026-12-29"]]);
  assert.deepEqual(days((await user("getProject", { project_id: PROJECT, as_agent: true })).facts), [[LATER, "2026-12-30"]]);
});

test("a VA who opens the conversation again puts the answer into the note, or asks once more", async () => {
  openQuestion();
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "Yes, one car." });
  await va("reopenEvent", { event_id: EVENT });
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "undo" }), { status: 409 });
  // Submitted again as it is, it stays answered.
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  assert.equal((await user("getProject", { project_id: PROJECT })).needsInput.length, 0);
  await va("reopenEvent", { event_id: EVENT });
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", section: "properties", statement: "Unit 4 has a one car garage." });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement), ["Unit 4 has a one car garage."]);
  await va("reopenEvent", { event_id: EVENT });
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  assert.equal((await user("getProject", { project_id: PROJECT })).needsInput.length, 1);
});

test("U57 and V81: she says a verified note is not right, the VA is told and settles it, and Undo brings back the exact note", async () => {
  const [OLD, SAID, HERS] = ["Dana can go up to $370,000.", "Dana can go up to $385,000.", "Dana can go up to $380,000."];
  const EARLIER = randomUUID();
  Object.assign(note(), { section: "budget", tag: "Budget", statement: SAID, verdict: "edited", verified_by: VA.id, verified_at: "2026-12-20T09:00:00Z", follow_up_date: null, suggested_task: null, resolved_at: null, supersedes_id: EARLIER });
  tables.facts.push({ ...note(), id: EARLIER, statement: OLD, verdict: "approved", supersedes_id: null, resolved_at: "2026-12-20T09:00:00Z" });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-20T09:00:00Z" });
  tables.tasks = [];
  const [before, whole] = [JSON.stringify(note()), JSON.stringify(tables.facts)];
  const today = async () => ((await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages")?.items ?? []).map((i: Row) => [i.title, i.about, i.open.note]);
  const page = async (as: typeof va) => {
    const p = await as("getProject", { project_id: PROJECT });
    return [p.facts.map((f: Row) => f.statement), p.userAnswered.map((f: Row) => [f.statement, f.answer.text, f.answer.not_right])];
  };
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const shared = async () => JSON.stringify(await handlers.shareView({ profile: null } as never, { token: "t" }));

  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: "Something older", statement: HERS }), { status: 409 });
  await assert.rejects(va("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: SAID, statement: HERS }), { status: 403 });
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: SAID, statement: HERS });
  // The words, the checker and the time of the note are as they were. Neither it nor the note it replaced is shared.
  assert.deepEqual([note().statement, note().verified_by, note().verified_at], [SAID, VA.id, "2026-12-20T09:00:00Z"]);
  assert.deepEqual([await page(user), await page(va)], [[[], [[SAID, HERS, "words"]]], [[], [[SAID, HERS, "words"]]]]);
  assert.equal(/\$3[78][05],000/.test(await shared()), false);
  assert.deepEqual(await today(), [[`Jarvis said this is not true: ${SAID}`, HERS, NOTE]]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual([JSON.stringify(note()), JSON.stringify(tables.facts)], [before, whole]);
  assert.deepEqual([await today(), (await page(user))[0]], [[], [SAID]]);

  // Not true alone. Opened once, it leaves Today and stays on the client until the VA has settled it.
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: SAID });
  assert.deepEqual([await today(), (await page(va))[1]], [[[`Jarvis said this is not true: ${SAID}`, null, NOTE]], [[SAID, "This is not true.", "no"]]]);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: NOTE });
  assert.deepEqual([await today(), (await page(va))[1].length], [[], 1]);
  await va("settleAnswer", { fact_id: NOTE, from_statement: SAID, statement: HERS });
  assert.deepEqual([await page(user), await page(va)], [[[HERS], []], [[HERS], []]]);
  // What she said was about the old words.
  assert.equal((await user("getProject", { project_id: PROJECT })).facts[0].answer, undefined);
  await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "undo" }), { status: 409 });

  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: HERS });
  await va("settleAnswer", { fact_id: NOTE, from_statement: HERS, remove: true });
  assert.deepEqual([note().verdict, note().verified_by, await page(user), await page(va)], ["declined", VA.id, [[OLD], []], [[OLD], []]]);
  // A promise and a question have their own ways.
  for (const section of ["next_steps", "questions"]) {
    Object.assign(note(), { section, verdict: "approved", resolved_at: null });
    await assert.rejects(user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: HERS }), { status: 409 });
  }
});

test("V81: a note she was asked about and says is not true is told on Today, one row each, until it is opened or taken back", async () => {
  Object.assign(note(), { section: "people", tag: null, statement: "Glenn pays.", verdict: "insufficient", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z", resolved_at: null, follow_up_date: null, suggested_task: null, supersedes_id: null });
  const SECOND = randomUUID();
  tables.facts.push({ ...note(), id: SECOND, statement: "Glenn is her brother." });
  tables.events[0].status = "submitted";
  tables.tasks = [];
  const today = async () => ((await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages")?.items ?? []).map((i: Row) => i.title).sort();
  const [ONE, TWO] = ["Jarvis said this is not true: Glenn is her brother.", "Jarvis said this is not true: Glenn pays."];
  for (const fact_id of [NOTE, SECOND]) await user("answerFact", { fact_id, answer: "no" });
  assert.deepEqual(await today(), [ONE, TWO]);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: SECOND });
  assert.deepEqual(await today(), [TWO]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual(await today(), []);
});

test("U57: a note nobody has checked goes when she says it is not true, the older one stands again, and Undo brings it back", async () => {
  const EARLIER = randomUUID();
  Object.assign(note(), { section: "budget", tag: "Budget", statement: "Dana can go up to $385,000.", verdict: "pending", verified_by: null, verified_at: null, follow_up_date: null, suggested_task: null, resolved_at: null, supersedes_id: EARLIER });
  const first = { ...tables.events[0], id: randomUUID(), title: "First call", status: "submitted" };
  tables.events.push(first);
  tables.events[0].status = "ready";
  tables.tasks = [];
  tables.facts.push({ ...note(), id: EARLIER, event_id: first.id, statement: "Dana can go up to $370,000.", verdict: "approved", supersedes_id: null });
  const [before, FROM] = [JSON.stringify(tables.facts), "Dana can go up to $385,000."];
  const mine = async () => (await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement);
  assert.deepEqual(await mine(), [FROM]);
  await user("correctFact", { fact_id: NOTE, not_true: true, from_statement: FROM });
  assert.deepEqual([note().verdict, note().verified_by, await mine()], ["declined", USER.id, ["Dana can go up to $370,000."]]);
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual([JSON.stringify(tables.facts), await mine()], [before, [FROM]]);
  await assert.rejects(user("correctFact", { fact_id: EARLIER, not_true: true, from_statement: "Dana can go up to $370,000." }), { status: 409 });
});

const chainOf = (...said: string[]) => {
  const ids = [NOTE, ...said.slice(1).map(() => randomUUID())].reverse();
  const at = (i: number) => `2026-12-2${i}T09:00:00Z`;
  const last = said.length - 1;
  Object.assign(note(), { section: "budget", tag: "Budget", verified_by: VA.id, verified_at: at(last), follow_up_date: null, suggested_task: null });
  tables.tasks = [];
  Object.assign(tables.events[0], { status: "submitted", submitted_at: at(last) });
  said.forEach((statement, i) => {
    const row = { statement, verdict: "approved", supersedes_id: i ? ids[i - 1] : null, resolved_at: i < last ? at(i + 1) : null };
    if (i === last) return void Object.assign(note(), row);
    const event = { ...tables.events[0], id: randomUUID(), title: `Call ${i}`, submitted_at: at(i) };
    tables.events.push(event);
    tables.facts.push({ ...note(), ...row, id: ids[i], event_id: event.id });
  });
  return ids;
};
const onPage = async (as: typeof va) => (await as("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement);

test("vr-1: when the VA removes a note she said is not true, the verified one it had replaced stands again", async () => {
  const [ONE, TWO, THREE] = ["Walt can go up to $370,000.", "Walt can go up to $380,000.", "Walt can go up to $395,000."];
  const [first, second] = chainOf(ONE, TWO, THREE);
  const remove = async () => {
    await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: THREE });
    await va("settleAnswer", { fact_id: NOTE, from_statement: THREE, remove: true });
  };
  await remove();
  assert.deepEqual([note().verdict, await onPage(user), await onPage(va)], ["declined", [TWO], [TWO]]);
  assert.ok(tables.facts.find((f) => f.id === first)?.resolved_at);

  // Another conversation that counts has replaced it too: it stays closed.
  chainOf(ONE, TWO, THREE);
  const [, again] = tables.facts.filter((f) => f.statement === TWO);
  Object.assign(note(), { supersedes_id: again.id });
  const event = { ...tables.events[0], id: randomUUID(), title: "Texts" };
  tables.events.push(event);
  tables.facts.push({ ...note(), id: randomUUID(), event_id: event.id, statement: "Walt can go up to $390,000.", supersedes_id: again.id });
  await remove();
  assert.ok(again.resolved_at);
  assert.notEqual(again.id, second);

  // A risk somebody marked done stays done, and one the submit had closed is open again.
  for (const [resolved, open] of [[[], false], [[again.id], true]] as const) {
    chainOf("The roof may leak.", "The roof leaks.");
    const old = tables.facts.findLast((f) => f.statement === "The roof may leak.")!;
    for (const f of [note(), old]) f.section = "risks";
    tables.audit_log.push({ id: randomUUID(), at: new Date().toISOString(), action: "event.submit", object_id: EVENT, detail: { resolved: resolved.length ? [old.id] : [] } });
    await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: "The roof leaks." });
    await va("settleAnswer", { fact_id: NOTE, from_statement: "The roof leaks.", remove: true });
    assert.equal(old.resolved_at === null, open);
  }
});

test("vr-4: Verify knows that she said a note is not true, also after the VA took the decline back", async () => {
  tables.tasks = [];
  Object.assign(note(), { section: "budget", tag: "Budget", confidence: 0.9 });
  const seen = async () => {
    const f = (await va("getEvent", { event_id: EVENT })).facts[0];
    return [f.verdict, f.not_true === f.statement, f.confirmed_by_user];
  };
  assert.deepEqual(await seen(), ["pending", false, false]);
  await user("correctFact", { fact_id: NOTE, not_true: true, from_statement: WRONG });
  assert.deepEqual(await seen(), ["declined", true, true]);
  await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  // Her no is no correction, so nothing says that the words are hers.
  assert.deepEqual([await seen(), note().verified_by], [["pending", true, false], null]);
  // The step for all clear notes at once leaves it for the VA to decide.
  assert.deepEqual(await va("approveConfident", { event_id: EVENT }), { approved: 0 });
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  assert.deepEqual([(await seen())[1], note().verified_by], [true, VA.id]);
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: RIGHT });
  assert.equal((await seen())[1], false);

  // She takes it back herself.
  Object.assign(note(), { statement: WRONG, verdict: "pending", verified_by: null });
  await user("correctFact", { fact_id: NOTE, not_true: true, from_statement: WRONG });
  await user("correctFact", { fact_id: NOTE, undo: true });
  assert.deepEqual(await seen(), ["pending", false, false]);
});

test("vr-5: a conversation the VA deletes says so on its open requests, and she sees them as cancelled", async () => {
  const [open, suggested, begun] = [ticket("received", { requested_via: "auto", assigned_at: "2026-12-24T04:00:00Z", logged_ms: 0, origin_event_id: EVENT }), ticket("suggested", { logged_ms: 0, origin_event_id: EVENT }), ticket("received", { requested_via: "auto", logged_ms: 0, origin_event_id: EVENT, eta: "2026-12-28T17:00:00Z" })];
  tables.tasks = [open, suggested, begun];
  tables.events[0].created_by = USER.id;
  assert.match((await va("deleteRefused", { event_id: EVENT })).why, /has started/);
  tables.tasks.pop();
  assert.deepEqual(await va("deleteRefused", { event_id: EVENT }), { why: null, cancels: 1 });
  assert.deepEqual(await user("deleteRefused", { event_id: EVENT }), { why: null, cancels: 1 });
  await va("deleteEvent", { event_id: EVENT });
  assert.deepEqual([open.status, suggested.status], ["cancelled", "dismissed"]);
  assert.deepEqual(tables.task_messages.map((m) => [m.task_id, m.body]), [[open.id, 'Patrick deleted "Budget call".']]);
  assert.deepEqual((await user("listProjects", {}))[0].waiting.map((w: Row) => [w.kind, w.id, w.by]), [["cancelled", open.id, "Patrick"]]);
});

test("vr-9: the same words with other files are another request, and a second press is not", async () => {
  tables.tasks = [];
  const send = async (files?: string[]) => (await user("createTask", { project_id: PROJECT, title: "Notes about several clients", ...(files ? { files } : {}) })).id;
  const one = await send(["memo.m4a 100 1"]);
  assert.equal(await send(["memo.m4a 100 1"]), one);
  const two = await send(["Notes.txt 3000 2"]);
  assert.notEqual(two, one);
  assert.notEqual(await send(), two);
  assert.equal(tables.tasks.length, 3);
});

test("vr-4: a verified note she says is not true reads so in Verify once the VA opens the conversation again", async () => {
  tables.tasks = [];
  Object.assign(note(), { section: "needs", tag: null, statement: WRONG, verdict: "approved", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z", follow_up_date: null, suggested_task: null });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: new Date().toISOString() });
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: WRONG });
  await va("reopenEvent", { event_id: EVENT });
  const seen = async () => (await va("getEvent", { event_id: EVENT })).facts[0].not_true;
  assert.equal(await seen(), WRONG);
  await va("setVerdict", { fact_id: NOTE, verdict: "declined" });
  assert.equal(await seen(), WRONG);
});

test("an admin answers an escalated conversation, the VA reads it with the name, and the User never gets it", async () => {
  const lena = person("va", "Lena Hart");
  Object.assign(lena, { role: "admin" });
  tables.profiles.push(lena as unknown as Row);
  const boss = (name: string, args: Row) => handlers[name]({ profile: lena }, args) as Promise<Row>;
  await va("escalateEvent", { event_id: EVENT, note: "Two people, one voice." });
  assert.equal((await boss("getEvent", { event_id: EVENT })).escalated_by.id, VA.id);
  await boss("reopenEvent", { event_id: EVENT, answer: "Use the second voice." });
  const back = await va("getEvent", { event_id: EVENT });
  assert.deepEqual([back.event.status, back.event.escalation_note, back.lead_answer, back.escalated_by], ["in_review", null, { by: "Lena", text: "Use the second voice." }, null]);
  assert.equal((await va("vaQueue", { agent_id: USER.id })).events[0].back_from, "Lena");
  assert.ok(!JSON.stringify(await user("getProject", { project_id: PROJECT })).includes("second voice"));
  // Passed on again, the earlier answer no longer counts. A VA who takes it back answers nothing.
  await va("escalateEvent", { event_id: EVENT, note: "And the third?" });
  await va("reopenEvent", { event_id: EVENT, answer: "Mine." });
  assert.equal((await va("getEvent", { event_id: EVENT })).lead_answer, null);
});

test("what a VA writes about a User is read by the next VA, and a newer text is never written over unread", async () => {
  tables.contact_prefs = [{ agent_id: USER.id, phone: "+13105550142" }];
  const read = () => va("userNote", { agent_id: USER.id });
  assert.deepEqual(await read(), { email: USER.email, phone: "+13105550142", body: "", updated_at: null, updated_by: null });
  const first = await va("saveUserNote", { agent_id: USER.id, body: " Short texts, never calls before 10. ", seen: null });
  assert.deepEqual([first.saved, first.note.body, first.note.updated_by], [true, "Short texts, never calls before 10.", "Patrick"]);
  // The same words again are no change.
  assert.equal((await va("saveUserNote", { agent_id: USER.id, body: first.note.body, seen: null })).note.updated_at, first.note.updated_at);
  // Somebody else saved in between.
  const gil = person("va", "Gil Marsh");
  tables.profiles.push(gil as unknown as Row);
  Object.assign(tables.user_notes[0], { body: "Emails only.", updated_by: gil.id, updated_at: "2026-12-26T10:00:00Z" });
  const beaten = await va("saveUserNote", { agent_id: USER.id, body: "Mine.", seen: first.note.updated_at });
  assert.deepEqual([beaten.saved, beaten.note.body, beaten.note.updated_by], [false, "Emails only.", "Gil"]);
  assert.equal(tables.user_notes[0].body, "Emails only.");
  assert.equal((await va("saveUserNote", { agent_id: USER.id, body: "Mine.", seen: beaten.note.updated_at })).saved, true);
  // A person who left has no name here.
  tables.user_notes[0].updated_by = null;
  assert.deepEqual([(await read()).body, (await read()).updated_by], ["Mine.", null]);
  assert.equal(tables.audit_log.some((r) => JSON.stringify(r).includes("Mine.")), false);
  await assert.rejects(va("saveUserNote", { agent_id: USER.id, body: "x".repeat(4001), seen: null }), /This is too long\. Shorten it by 1 character\./);
});

test("a text about a User reaches neither the User nor a VA who does not serve the User, and no other code reads it", async () => {
  await va("saveUserNote", { agent_id: USER.id, body: "SECRETWORDS", seen: null });
  tables.push_devices = [];
  for (const name of ["userNote", "saveUserNote"]) await assert.rejects(user(name, { agent_id: USER.id, body: "Mine", seen: null }), /only available to the VA team/);
  await assert.rejects(handlers.userNote({ profile: person("va", "Olga Lund") }, { agent_id: USER.id }), /not assigned to you/);
  for (const [name, args] of [["me", {}], ["listProjects", {}], ["getProject", { project_id: PROJECT }]] as const) assert.equal(JSON.stringify(await user(name, args)).includes("SECRETWORDS"), false, name);
  const { readdirSync, readFileSync } = await import("node:fs");
  const files = ["lib", "app"].flatMap((dir) => readdirSync(dir, { recursive: true }).map((f) => `${dir}/${f}`)).filter((f) => /\.tsx?$/.test(f));
  assert.deepEqual(files.filter((f) => readFileSync(f, "utf8").includes("user_notes")), ["lib/server/userNotes.ts"]);
});

test("Quality review shows what the notes said before, the newest decision first, and leaves out unchanged words", async () => {
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T10:00:00Z" });
  const row = (n: number, extra: Row): Row => ({ ...note(), id: randomUUID(), verdict: "edited", statement: `Now ${n}`, ai_statement: `Was ${n}`, verified_at: `2026-12-24T09:00:${String(n).padStart(2, "0")}Z`, ...extra });
  tables.facts = [...Array.from({ length: 23 }, (_, n) => row(n, {})), row(30, { ai_statement: "Now 30" }), row(31, { origin: "va" }), row(32, { verdict: "declined", statement: "Not so" , ai_statement: "Not so" })];
  const get = (verdict: string, from = 0) => va("vaCorrected", { agent_id: USER.id, range: "all", verdict, from });
  const page = await get("edited");
  assert.deepEqual([page.notes.length, page.more, page.same_words], [20, 3, 1]);
  const { id, ...top } = page.notes[0];
  assert.ok(id);
  assert.deepEqual(top, { event_id: EVENT, was: "Was 22", now: "Now 22", client: "Dana Whitfield", title: "Budget call", occurred_at: "2026-12-24T04:00:00Z" });
  assert.deepEqual([(await get("edited", 20)).notes.map((n: Row) => n.now), (await get("edited", 20)).more], [["Now 2", "Now 1", "Now 0"], 0]);
  assert.deepEqual((await get("declined")).notes.map((n: Row) => n.was), ["Not so"]);
  // As many as the count beside the line.
  assert.equal((await va("vaQc", { agent_id: USER.id, range: "all" })).verdicts.edited, page.notes.length + page.more + page.same_words);
  await assert.rejects(user("vaCorrected", { agent_id: USER.id }), /only available to the VA team/);
});

test("the client page gives the summary of the last verified conversation only while the notes still say the same", async () => {
  const talk = async () => (await va("getProject", { project_id: PROJECT })).last_talk;
  assert.equal(await talk(), null);
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T10:00:00Z", summary: "Dana has $900,000." });
  Object.assign(note(), { verdict: "approved", verified_at: "2026-12-24T09:00:00Z" });
  assert.deepEqual(await talk(), { event_id: EVENT, summary: "Dana has $900,000." });
  // A conversation nobody has verified yet is not the one that is told.
  tables.events.unshift({ ...tables.events[0], id: randomUUID(), status: "in_review", summary: "Not checked.", occurred_at: "2026-12-25T04:00:00Z" });
  assert.equal((await talk()).event_id, EVENT);
  // The VA submitted it with other words that keep the figure, and that is a yes to the summary. With another figure it names one the notes no longer give.
  Object.assign(note(), { verdict: "edited", statement: "Dana can spend $900,000 on a house." });
  assert.equal((await talk()).summary, "Dana has $900,000.");
  Object.assign(note(), { statement: RIGHT });
  assert.equal((await talk()).summary, null);
  Object.assign(note(), { verified_at: "2026-12-24T10:30:00Z" });
  assert.deepEqual(await talk(), { event_id: EVENT, summary: null });
  Object.assign(note(), { verdict: "declined", verified_at: "2026-12-24T11:00:00Z" });
  assert.equal((await talk()).summary, null);
  // She said that it is not right, and nobody has settled it yet.
  Object.assign(note(), { verdict: "insufficient", statement: WRONG, resolved_at: "2026-12-24T12:00:00Z" });
  tables.audit_log.push({ id: randomUUID(), action: "fact.answer", object_type: "fact", object_id: NOTE, detail: { answer: "answer", words: "This is not true.", not_right: "no" }, at: "2026-12-24T12:00:00Z" });
  assert.equal((await talk()).summary, null);
  assert.equal("last_talk" in (await user("getProject", { project_id: PROJECT })), false);
});

/** A verified offer of $455,000, and an open ticket with a draft that rest on it. */
const offerTicket = () => {
  const SAID = "Dana offers $455,000 for 12 Pine St.";
  Object.assign(note(), { section: "decisions", tag: null, statement: SAID, ai_statement: SAID, verdict: "approved", verified_by: VA.id, verified_at: "2026-12-20T09:00:00Z", follow_up_date: null, suggested_task: null, resolved_at: null, confidence: 0.9, created_at: "2026-12-20T09:00:00Z", change_type: "new", changed_from: null });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-20T09:00:00Z" });
  const t = ticket("in_progress", { title: "Write the offer letter for 12 Pine St", description: "State the offer amount of $455,000.", origin_fact_id: null, requested_via: "app", created_at: "2026-12-21T09:00:00Z" });
  tables.tasks = [t];
  tables.task_drafts = [{ task_id: t.id, status: "ready", body: "Offer price: $455,000", gaps: [], sources: [], updated_at: "2026-12-21T10:00:00Z", edited_at: null, edited_by: null }];
  tables.audit_log.push({ id: randomUUID(), actor_id: null, action: "task.draft", object_type: "task", object_id: t.id, at: "2026-12-21T10:00:00Z", detail: { title: t.title, description: t.description, day: null, note: null, changes: [], read_at: "2026-12-21T10:00:00Z" } });
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "va.opened", object_type: "task", object_id: t.id, at: "2026-12-21T11:00:00Z", detail: { role: "va" } });
  const seen = async () => {
    const d = await va("getTask", { task_id: t.id });
    const row = (await va("vaTasks", { agent_id: USER.id })).find((x: Row) => x.id === t.id);
    return { list: d.task.changed_since.map((c: Row) => [c.statement, c.before, c.by_user]), draft: [d.draft.request_changed, d.draft.corrected_away.map((c: Row) => [c.was, c.now])], mark: row.mark };
  };
  return { SAID, seen };
};

test("c35: a price the VA saves from the User's Not right counts as her correction on the open tickets", async () => {
  const { SAID, seen } = offerTicket();
  const HERS = "Dana offers $445,000 for 12 Pine St.";
  assert.deepEqual(await seen(), { list: [], draft: [false, []], mark: null });
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: SAID, statement: HERS });
  await va("settleAnswer", { fact_id: NOTE, from_statement: SAID, statement: HERS });
  assert.deepEqual(await seen(), { list: [[HERS, SAID, true]], draft: [true, [[45500000, "$445,000"]]], mark: "Changed" });
  // Opened again and approved, the note keeps her words and does not go back to the first reading.
  await va("reopenEvent", { event_id: EVENT }).catch(() => Object.assign(tables.events[0], { status: "in_review" }));
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  assert.deepEqual([note().statement, (await seen()).list], [HERS, [[HERS, SAID, true]]]);
  // She says no to it alone, and the VA removes it.
  Object.assign(tables.events[0], { status: "submitted" });
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: HERS });
  await va("settleAnswer", { fact_id: NOTE, from_statement: HERS, remove: true });
  const after = await seen();
  assert.deepEqual([after.list, after.draft[0], after.mark], [[[`No longer true: ${HERS}`, null, false]], true, "Changed"]);
});

test("c35: a price a VA changes with Save and approve reaches the open tickets too, and taken back it is gone", async () => {
  const { SAID, seen } = offerTicket();
  Object.assign(tables.events[0], { status: "in_review" });
  const NOW = "Dana offers $445,000 for 12 Pine St.";
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: NOW });
  const after = await seen();
  assert.deepEqual([after.list, after.draft[0], after.mark], [[[NOW, SAID, false]], true, "Changed"]);
  await va("setVerdict", { fact_id: NOTE, verdict: "pending" });
  assert.deepEqual((await seen()).list, []);
});

test("c47: the User reads no summary that a note the VA changed no longer agrees with", async () => {
  const TOLD = "Dana can spend $900,000.";
  const said = async (more: Row = {}) => (await user("getProject", { project_id: PROJECT, ...more })).events.map((e: Row) => e.summary);
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T10:00:00Z", summary: TOLD });
  Object.assign(note(), { verdict: "approved", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z" });
  assert.deepEqual(await said(), [TOLD]);
  Object.assign(note(), { verdict: "edited", statement: RIGHT, verified_at: "2026-12-24T11:00:00Z" });
  assert.deepEqual(await said(), [null]);
  // The VA reads the same page as the User does.
  assert.equal((await va("getProject", { project_id: PROJECT, as_agent: true })).events[0].summary, null);
  // Opened again it stays away, and it is back once somebody has rewritten it.
  Object.assign(tables.events[0], { status: "in_review", submitted_at: null });
  tables.audit_log.push({ id: randomUUID(), action: "event.submit", object_type: "event", object_id: EVENT, detail: null, at: "2026-12-24T10:00:00Z" });
  assert.deepEqual(await said(), [null]);
  tables.audit_log.push({ id: randomUUID(), action: "event.summary", object_type: "event", object_id: EVENT, detail: null, at: "2026-12-24T11:30:00Z" });
  assert.deepEqual(await said(), [TOLD]);
  // What the User put right before anybody checked it: the page says that the summary is older.
  tables.audit_log = [];
  Object.assign(note(), { verdict: "pending", statement: WRONG, verified_by: null, verified_at: null });
  await user("correctFact", { fact_id: NOTE, statement: RIGHT });
  assert.deepEqual(await said(), [TOLD]);
  // The VA approved it and submitted. The summary still names the figure the User took out, so it is out until it is saved again.
  await va("setVerdict", { fact_id: NOTE, verdict: "approved" });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: new Date(Date.now() + 1).toISOString() });
  assert.deepEqual(await said(), [null]);
  tables.audit_log.push({ id: randomUUID(), action: "event.summary", object_type: "event", object_id: EVENT, detail: null, at: new Date(Date.now() + 2).toISOString() });
  assert.deepEqual(await said(), [TOLD]);
});

test("the average time on a ticket counts only tickets with time logged", async () => {
  tables.events = [];
  tables.facts = [];
  const done = (logged_ms: number) => Object.assign(ticket("delivered"), { origin_fact_id: null, delivered_at: "2026-12-24T18:00:00Z", logged_ms });
  const times = async () => {
    const qc = await va("vaQc", { agent_id: USER.id, range: "all" });
    return [qc.tasksDelivered, qc.avgTaskMinutes, qc.totalMinutes];
  };
  tables.tasks = [done(0), done(0)];
  assert.deepEqual(await times(), [2, null, null]);
  tables.tasks.push(done(30 * 60000));
  assert.deepEqual(await times(), [3, 30, 30]);
  // A few seconds are time too. The page says "Under 1 min".
  tables.tasks = [done(2000)];
  assert.deepEqual(await times(), [1, 0, 0]);
});

/** A submitted conversation: a budget the User is asked about or not, a need, and an open question. All decided at nine, submitted at ten. */
const summed = (more: Row = {}) => {
  const TOLD = "They can go up to $660,000.";
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T10:00:00Z", summary: TOLD });
  const at = { suggested_task: null, tag: null, follow_up_date: null, verdict: "approved", verified_by: VA.id, verified_at: "2026-12-24T09:00:00Z" };
  Object.assign(note(), { ...at, section: "budget", statement: TOLD, ai_statement: TOLD, ...more });
  const other = (section: string, statement: string) => ({ ...note(), ...at, id: randomUUID(), section, statement, ai_statement: statement });
  tables.facts.push(other("needs", "They want a yard."), other("questions", "Does the seller pay for the roof?"));
  tables.tasks = [];
  const [, need, question] = tables.facts;
  /** The User's page and Deal status always say the same. */
  const shows = async () => {
    const hers = !!(await user("getProject", { project_id: PROJECT })).events[0].summary;
    if (tables.events[0].status === "submitted") assert.equal(!!(await va("getProject", { project_id: PROJECT })).last_talk.summary, hers);
    return hers;
  };
  return { TOLD, need, question, shows };
};

test("d14 d71: what the VA changed or declined before Submit does not take the summary away, what changes after it does", async () => {
  const { need, question, shows } = summed();
  Object.assign(need, { verdict: "edited", statement: "They want a yard for the dog." });
  assert.equal(await shows(), true);
  need.verdict = "declined";
  assert.equal(await shows(), true);
  // An open question never counts, at any time.
  Object.assign(question, { verdict: "declined", verified_at: "2026-12-24T11:00:00Z" });
  assert.equal(await shows(), true);
  // Opened again, what was submitted stays, and what is changed now counts until the next Submit.
  Object.assign(tables.events[0], { status: "in_review", submitted_at: null });
  tables.audit_log.push({ id: randomUUID(), action: "event.submit", object_type: "event", object_id: EVENT, detail: null, at: "2026-12-24T10:00:00Z" });
  assert.equal(await shows(), true);
  Object.assign(need, { verdict: "edited", verified_at: "2026-12-24T11:00:00Z" });
  assert.equal(await shows(), false);
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-24T12:00:00Z" });
  assert.equal(await shows(), true);
  Object.assign(need, { verdict: "declined", verified_at: "2026-12-24T13:00:00Z" });
  assert.equal(await shows(), false);
});

test("d11 d68 d24: the summary is out while a note waits for the User, and back at once with an answer that leaves the note as it is", async () => {
  const { TOLD, question, shows } = summed({ verdict: "insufficient" });
  assert.equal(await shows(), false);
  await user("answerFact", { fact_id: NOTE, answer: "yes" });
  assert.equal(await shows(), true);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal(await shows(), false);
  // The VA had reworded the note before asking. The yes is to those words, and the VA submitted the summary beside them.
  note().ai_statement = "They can go up to $600,000.";
  await user("answerFact", { fact_id: NOTE, answer: "yes" });
  assert.equal(await shows(), true);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  await user("answerFact", { fact_id: NOTE, answer: "fix", statement: "They can go up to $640,000." });
  assert.equal(await shows(), false);
  // An open question that waits is no reason.
  Object.assign(note(), { verdict: "approved", statement: TOLD, verified_at: "2026-12-24T09:00:00Z" });
  question.verdict = "insufficient";
  assert.equal(await shows(), true);
});

test("d24 d11 e3: an answer in the User's own words brings the summary back only when it is certainly a yes", async () => {
  const { TOLD, shows } = summed({ verdict: "insufficient" });
  const ask = "How many roofers do you want on the list?";
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "fact.ask", object_type: "fact", object_id: NOTE, detail: { question: ask }, at: "2026-12-24T09:30:00Z" });
  const said = async (words: string) => {
    await user("answerFact", { fact_id: NOTE, answer: "answer", words, asked: ask });
    const now = await shows();
    await user("answerFact", { fact_id: NOTE, answer: "undo" });
    assert.equal(await shows(), false);
    return now;
  };
  assert.deepEqual([await said("Yes, 660."), await said("That's right.")], [true, true]);
  for (const other of ["Yes, 660 for both.", "Three roofers please", "They want to spend less than that now.", "No. 640 is the top.", "640 is the top", "Not Morgan."]) assert.equal(await said(other), false, other);
  // The VA settles it as it stands, and it is back. Not right takes it away again, also when only the day was wrong.
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "640 is the top", asked: ask });
  await va("settleAnswer", { fact_id: NOTE, from_statement: TOLD });
  assert.equal(await shows(), true);
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: TOLD });
  assert.equal(await shows(), false);
  await va("settleAnswer", { fact_id: NOTE, from_statement: TOLD, follow_up_date: "2027-01-08" });
  assert.equal(await shows(), false);
});

test("e31: Mark resolved settles a note the User was asked about, and the summary is back, but not for a note the User said is not right", async () => {
  const { TOLD, shows } = summed({ verdict: "insufficient", section: "risks" });
  assert.equal(await shows(), false);
  await va("resolveFact", { fact_id: NOTE });
  assert.equal(await shows(), true);
  await va("resolveFact", { fact_id: NOTE, undo: true });
  assert.equal(await shows(), false);
  // Answered in other words, it waits for the VA, and Mark resolved is the VA's settling then too.
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "fact.ask", object_type: "fact", object_id: NOTE, detail: { question: "Is that still so?" }, at: "2026-12-24T09:30:00Z" });
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "I will ask them.", asked: "Is that still so?" });
  assert.equal(await shows(), false);
  await va("resolveFact", { fact_id: NOTE });
  assert.equal(await shows(), true);
  tables.audit_log = [];
  Object.assign(note(), { verdict: "approved", resolved_at: null });
  await user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: TOLD });
  await va("resolveFact", { fact_id: NOTE });
  assert.equal(await shows(), false);
});

test("e49: a note the VA added and asks about takes the summary away like any other", async () => {
  const { shows } = summed();
  const own: Row = { ...note(), id: randomUUID(), origin: "va", ai_statement: null, statement: "They have $660,000 in cash.", verdict: "approved" };
  tables.facts.push(own);
  assert.equal(await shows(), true);
  own.verdict = "insufficient";
  assert.equal(await shows(), false);
  await user("answerFact", { fact_id: own.id, answer: "yes" });
  assert.equal(await shows(), true);
});

test("e30: Verify knows the day a note came with once another one is set, and forgets it with Undo", async () => {
  Object.assign(tables.events[0], { status: "in_review" });
  Object.assign(note(), { section: "next_steps", tag: "User", statement: "Morgan will send the sales by December 29.", ai_statement: "Morgan will send the sales by December 29.", verdict: "approved", follow_up_date: "2026-12-29", suggested_task: null, confidence: 0.9 });
  tables.tasks = [];
  const was = async () => (await va("getEvent", { event_id: EVENT })).facts.find((f: Row) => f.id === NOTE).day_was;
  assert.equal(await was(), null);
  const saved = await va("setVerdict", { fact_id: NOTE, day_only: true, follow_up_date: "2027-01-05" });
  assert.deepEqual([saved.day_was, await was()], ["2026-12-29", "2026-12-29"]);
  const back = await va("setVerdict", { fact_id: NOTE, day_only: true, follow_up_date: "2026-12-29" });
  assert.deepEqual([back.day_was, await was()], [null, null]);
  // A day where there was none replaces nothing.
  Object.assign(note(), { follow_up_date: null });
  tables.audit_log = [];
  assert.equal((await va("setVerdict", { fact_id: NOTE, day_only: true, follow_up_date: "2027-01-05" })).day_was, null);
});

test("d20: a promise without a day does not hide the question about its day from Check-in, one with a day does", async () => {
  tables.events[0].status = "submitted";
  const note = (section: string, tag: string | null, statement: string, day: string | null): Row => ({ id: randomUUID(), event_id: EVENT, project_id: PROJECT, section, tag, statement, verdict: "approved", verified_at: "2026-12-24T05:00:00Z", created_at: "2026-12-24T04:00:00Z", follow_up_date: day, resolved_at: null });
  const promise = note("next_steps", "User", "Carla will come by at 10 for the walk-through on next Wednesday.", null);
  const question = note("questions", null, "Which Wednesday is meant by next Wednesday for the walk-through, said on Friday, December 25?", null);
  tables.facts = [promise, question];
  tables.tasks = [];
  const listed = async () => ((await va("vaCheckin", { agent_id: USER.id })).items as Row[]).map((it) => it.id);
  assert.deepEqual(await listed(), [question.id]);
  // The day is known, so the question is answered.
  promise.follow_up_date = "2026-12-30";
  assert.deepEqual(await listed(), []);
  // The same with the two days in the question, also when little else is said.
  for (const [said, asks] of [["Carla will come by at 10 for the walk-through on next Wednesday.", "Is it Wednesday, December 30 or Wednesday, January 6 for the walk-through?"], ["Carla will book the photos for next Wednesday.", "Does Denise mean Wednesday, December 30 or Wednesday, January 6 for the photos?"]]) {
    Object.assign(promise, { statement: said, follow_up_date: null });
    question.statement = asks;
    assert.deepEqual(await listed(), [question.id], asks);
    promise.follow_up_date = "2026-12-30";
    assert.deepEqual(await listed(), [], asks);
  }
});

test("d25: until the VA has settled it, the User says again what is right, and Undo brings back what was said before", async () => {
  const [SAID, FIRST, SECOND] = ["The house has two bedrooms.", "The house has three bedrooms.", "The house has four bedrooms."];
  Object.assign(note(), { section: "property", tag: null, statement: SAID, verdict: "approved", verified_by: VA.id, verified_at: "2026-12-20T09:00:00Z", follow_up_date: null, suggested_task: null, resolved_at: null, supersedes_id: null });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-20T09:00:00Z" });
  tables.tasks = [];
  const say = (statement?: string, extra: Row = {}) => user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: SAID, ...(statement ? { statement } : {}), ...extra });
  const page = async (as: typeof va) => (await as("getProject", { project_id: PROJECT })).userAnswered.map((f: Row) => [f.statement, f.answer.text, f.answer.not_right, f.answer.day]);
  await say(FIRST, { follow_up_date: "2027-01-08" });
  const seen = (await va("getProject", { project_id: PROJECT })).userAnswered[0].answer.at;
  await say(SECOND);
  // The day she gave before stays with her new words.
  for (const who of [user, va]) assert.deepEqual(await page(who), [[SAID, SECOND, "words", "2027-01-08"]]);
  assert.deepEqual([note().statement, note().verdict], [SAID, "insufficient"]);
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.deepEqual(await page(user), [[SAID, FIRST, "words", "2027-01-08"]]);
  await say();
  assert.deepEqual(await page(user), [[SAID, "This is not true.", "no", undefined]]);
  await say(SECOND);
  // The VA cannot settle words that are not on the screen any more.
  await assert.rejects(va("settleAnswer", { fact_id: NOTE, from_statement: SAID, statement: FIRST, answer_at: seen }), { status: 409 });
  await va("settleAnswer", { fact_id: NOTE, from_statement: SAID, statement: SECOND, answer_at: (await va("getProject", { project_id: PROJECT })).userAnswered[0].answer.at });
  assert.deepEqual([note().statement, note().verdict, await page(user)], [SECOND, "edited", []]);
  // Settled: what she says about the old words comes too late.
  await assert.rejects(say(FIRST), { status: 409 });
});

test("e51: a suggestion whose own question the User answered is not chosen by itself, one that came after the answer is", async () => {
  openQuestion();
  await va("setVerdict", { fact_id: NOTE, verdict: "insufficient" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  const idea = async () => ((await va("vaCheckin", { agent_id: USER.id })).items as Row[]).find((it) => it.kind === "suggested") as Row;
  assert.equal((await idea()).answered, undefined);
  await user("answerFact", { fact_id: NOTE, answer: "answer", words: "Yes, one space." });
  assert.equal((await idea()).answered, true);
  const row = tables.tasks.find((t) => t.status === "suggested") as Row;
  const was = row.created_at;
  row.created_at = "2999-01-01T00:00:00Z";
  assert.equal((await idea()).answered, undefined);
  row.created_at = was;
  // Undo, and it waits for an answer again.
  await user("answerFact", { fact_id: NOTE, answer: "undo" });
  assert.equal((await idea()).answered, undefined);
});

/* ---------- Round 29, wave 5 ---------- */

const loggedNow = async (range: "week" | "all" = "week") => (await va("vaQc", { agent_id: USER.id, range })) as Row;
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

test("e29: time worked keeps the minutes of work that is sent back, and Quality review counts the sending back", async () => {
  const task = ticket("in_progress", { logged_ms: 0, created_at: new Date().toISOString(), origin_fact_id: null });
  tables.tasks = [task];
  tables.files.push({ id: randomUUID(), task_id: task.id, project_id: PROJECT, name: "Sign", kind: "deliverable", status: "draft", created_at: new Date().toISOString() });
  await va("taskTimer", { task_id: task.id, action: "add", minutes: 12 });
  assert.deepEqual([(await loggedNow()).totalMinutes, (await loggedNow()).tasksDelivered, (await loggedNow()).avgTaskMinutes], [12, 0, null]);
  await va("deliverTask", { task_id: task.id });
  const came = await loggedNow();
  assert.deepEqual([came.totalMinutes, came.tasksDelivered, came.avgTaskMinutes, came.feedback.none, came.feedback.revision_requested], [12, 1, 12, 1, 0]);
  await user("setTaskFeedback", { task_id: task.id, feedback: "revision_requested", note: "Bigger, please." });
  for (const range of ["week", "all"] as const) {
    const back = await loggedNow(range);
    assert.deepEqual([back.totalMinutes, back.tasksDelivered, back.avgTaskMinutes, back.feedback.none, back.feedback.revision_requested], [12, 0, null, 0, 1]);
  }
  // Delivered again it is a delivery, and that it was sent back stays.
  tables.files.push({ id: randomUUID(), task_id: task.id, project_id: PROJECT, name: "Sign 2", kind: "deliverable", status: "draft", created_at: new Date().toISOString() });
  await va("deliverTask", { task_id: task.id });
  const again = await loggedNow();
  assert.deepEqual([again.totalMinutes, again.tasksDelivered, again.feedback.none, again.feedback.revision_requested], [12, 1, 1, 1]);
  // What staff open again nobody sent back.
  await va("setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
  assert.equal((await loggedNow()).feedback.revision_requested, 1);
});

test("e29: this week has the minutes that were logged this week, not the older ones of open work", async () => {
  const task = ticket("in_progress", { logged_ms: 0, created_at: daysAgo(40), assigned_at: daysAgo(40), origin_fact_id: null });
  tables.tasks = [task];
  await va("taskTimer", { task_id: task.id, action: "add", minutes: 60 });
  for (const a of tables.audit_log) a.at = daysAgo(20);
  await va("taskTimer", { task_id: task.id, action: "add", minutes: 5 });
  assert.deepEqual([(await loggedNow()).totalMinutes, (await loggedNow("all")).totalMinutes], [5, 65]);
  // Corrected, the difference counts.
  await va("taskTimer", { task_id: task.id, action: "set", minutes: 62 });
  assert.deepEqual([(await loggedNow()).totalMinutes, (await loggedNow("all")).totalMinutes], [2, 62]);
  // From before minutes were on record: with the week it was finished in, as always, and not at all where nobody can say.
  tables.audit_log = [];
  assert.deepEqual([(await loggedNow()).totalMinutes, (await loggedNow("all")).totalMinutes], [null, 62]);
  Object.assign(task, { status: "delivered", delivered_at: new Date().toISOString() });
  assert.equal((await loggedNow()).totalMinutes, 62);
  // A conversation counts from the first minute, also before it is submitted.
  Object.assign(tables.events[0], { review_ms: 180000, created_at: new Date().toISOString() });
  assert.deepEqual([(await loggedNow()).totalMinutes, (await loggedNow()).eventsVerified], [65, 0]);
});

test("e71: taking a User away from a VA stops the timer of that VA, and not one somebody else started", async () => {
  const [lena, owen] = [person("admin", "Lena Park"), person("va", "Owen Pratt")];
  tables.profiles.push(lena as unknown as Row, owen as unknown as Row);
  tables.notices = [];
  tables.assignments = [{ agent_id: USER.id, va_id: VA.id, created_at: daysAgo(9) }, { agent_id: USER.id, va_id: owen.id, created_at: daysAgo(1) }];
  const [mine, his, old] = [ticket("in_progress", { logged_ms: 0 }), ticket("in_progress", { logged_ms: 0 }), ticket("in_progress", { logged_ms: 0, timer_started_at: daysAgo(0.01) })];
  tables.tasks = [mine, his, old];
  await va("taskTimer", { task_id: mine.id, action: "start" });
  await handlers.taskTimer({ profile: owen }, { task_id: his.id, action: "start" });
  const take = (va_id: string) => handlers.adminSetAssignment({ profile: lena }, { va_id, agent_id: USER.id, on: false });
  mine.timer_started_at = daysAgo(1 / 24);
  tables.audit_log.find((a) => a.action === "task.timer_start" && a.object_id === mine.id)!.detail.at = mine.timer_started_at;
  await take(VA.id);
  assert.equal(mine.timer_started_at, null);
  assert.equal(Math.round(mine.logged_ms / 60000), 60);
  // Another VA still serves the User, so nobody can say whose the old one is.
  assert.ok(his.timer_started_at && old.timer_started_at);
  await take(owen.id);
  assert.deepEqual([his.timer_started_at, old.timer_started_at], [null, null]);
});

test("f46: the note's own words and day, said not to be right, send nothing", async () => {
  Object.assign(note(), { section: "properties", tag: "Property", statement: "The roof is eleven years old.", verdict: "approved", verified_by: VA.id, verified_at: "2026-12-20T09:00:00Z", follow_up_date: "2026-12-30", suggested_task: null, resolved_at: null, supersedes_id: null });
  Object.assign(tables.events[0], { status: "submitted", submitted_at: "2026-12-20T09:00:00Z" });
  tables.tasks = [];
  const say = (more: Row) => user("answerFact", { fact_id: NOTE, answer: "not_right", from_statement: note().statement, ...more });
  const [before, rows] = [JSON.stringify(note()), tables.audit_log.length];
  for (const more of [{ statement: "The roof is eleven years old" }, { statement: " the roof  is eleven years OLD ." }, { statement: note().statement, follow_up_date: "2026-12-30" }]) {
    assert.deepEqual(await say(more), { ok: true, back: true });
    assert.deepEqual([JSON.stringify(note()), tables.audit_log.length], [before, rows]);
  }
  // Another day, other words and "not true" are sent as before.
  assert.deepEqual(await say({ statement: note().statement, follow_up_date: "2026-12-31" }), { ok: true });
  assert.equal(note().verdict, "insufficient");
});

/* ---------- Round 29, wave 6 ---------- */

test("f57: a suggestion whose own question was marked resolved is not chosen by itself, until that is taken back", async () => {
  tables.notifications = [];
  openQuestion();
  await va("setVerdict", { fact_id: NOTE, verdict: "edited", statement: "Does the HOA allow two dogs?" });
  await va("submitEvent", { event_id: EVENT, checks: CHECKED });
  tables.tasks = [ticket("suggested")];
  const idea = async () => ((await va("vaCheckin", { agent_id: USER.id })).items as Row[]).find((it) => it.kind === "suggested") as Row;
  assert.equal((await idea()).answered, undefined);
  await user("resolveFact", { fact_id: NOTE });
  assert.equal((await idea()).answered, true);
  // Suggested after that, it still has to be asked about.
  const row = tables.tasks.find((t) => t.status === "suggested") as Row;
  const was = row.created_at;
  row.created_at = "2999-01-01T00:00:00Z";
  assert.equal((await idea()).answered, undefined);
  row.created_at = was;
  // A later note that asks the same in other words closes the first one. The question is still open.
  tables.facts.push({ ...note(), id: randomUUID(), supersedes_id: NOTE, resolved_at: null });
  assert.equal((await idea()).answered, undefined);
  tables.facts.pop();
  await user("resolveFact", { fact_id: NOTE, undo: true });
  assert.equal((await idea()).answered, undefined);
});
