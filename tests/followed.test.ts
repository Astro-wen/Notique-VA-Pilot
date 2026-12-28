import { lastWord } from "@/lib/lastWord";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { beforeEach, mock, test } from "node:test";
import { cutFinished } from "@/lib/tickets";
import type { Profile, Task } from "@/lib/types";
import { titleFrom } from "@/lib/server/work";
import { otherThing, sentenceNow, thingMoved, thingOf, withoutRepeated } from "@/lib/server/movedPromise";
import { yearReplaced } from "@/lib/client/years";
import { otherDays } from "@/components/va/words";
import { amountParts, stillThere } from "@/lib/client/amounts";
import { changeForUser, correctionForUser, dayNeededBy, expectedOpen } from "@/lib/client/format";
import { profileNote } from "@/components/dealNote";
import { askable } from "@/components/va/checkinWords";
import { cancelledFor } from "@/lib/cancelled";

// What one conversation after another does to the work: a request in a note, a promise made anew, a promise dropped.
// The real handlers run from createEvent to submitEvent, against a database held in memory and a model whose answer
// each test writes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
let answer: Row = {};
let asked: { system: string; user: string } = { system: "", user: "" };
let clock = Date.now();

const plain = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** The rows of another table that a query asks for beside its own. */
const JOINS: Record<string, (row: Row) => Row> = {
  facts: (r) => ({ events: tables.events.find((e) => e.id === r.event_id), tasks: tables.tasks.filter((t) => t.origin_fact_id === r.id) }),
  tasks: (r) => ({ note: tables.facts.find((f) => f.id === r.origin_fact_id) ?? null, heard: tables.events.find((e) => e.id === r.origin_event_id) ?? null }),
  task_messages: (r) => ({ tasks: tables.tasks.find((t) => t.id === r.task_id) }),
};

function passes(row: Row, column: string, expr: string): boolean {
  // The second half of "events.agent_id".
  const [table, joined] = column.split(".");
  const [field, key] = column.split("->>");
  const value = plain(key ? row[field]?.[key] : (row[column] ?? (joined ? row[table]?.[joined] : undefined)));
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  if (expr === "is.null") return value === null;
  if (expr.startsWith("eq.")) return value === expr.slice(3);
  if (expr.startsWith("neq.")) return value !== null && value !== expr.slice(4);
  if (expr.startsWith("gte.")) return value !== null && value >= expr.slice(4);
  if (expr.startsWith("lte.")) return value !== null && value <= expr.slice(4);
  if (expr.startsWith("gt.")) return value !== null && value > expr.slice(3);
  if (expr.startsWith("like.%")) return value !== null && value.endsWith(expr.slice(6));
  if (expr.startsWith("in.(")) return value !== null && expr.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  throw new Error(`unknown filter ${column}=${expr}`);
}

/** "a.is.null,b.eq.x,and(c.is.null,d.lte.y)": true when one of these holds for the row. */
function anyOf(row: Row, list: string): boolean {
  const holds = (one: string) => passes(row, one.slice(0, one.indexOf(".")), one.slice(one.indexOf(".") + 1));
  return (list.match(/and\([^)]*\)|[^,]+/g) ?? []).some((one) => (one.startsWith("and(") ? one.slice(4, -1).split(",").every(holds) : holds(one)));
}

function database(url: URL, init: RequestInit | undefined): Response {
  const name = url.pathname.slice("/rest/v1/".length);
  if (!tables[name]) throw new Error(`unexpected table ${name}`);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  // An "or" only narrows what is read, and the rules judge every row again.
  const filters = [...url.searchParams].filter(([k]) => !["select", "order", "columns", "limit", "offset", "or"].includes(k));
  if (filters.some(([k, v]) => k === "id" && /^in\.\(.*\bnull\b/.test(v))) return Response.json({ message: 'invalid input syntax for type uuid: "null"' }, { status: 400 });
  const join = method === "GET" && (url.searchParams.get("select") ?? "").includes("(") ? JOINS[name] : undefined;
  let out = (join ? tables[name].map((r) => ({ ...join(r), ...r })) : tables[name]).filter((r) => filters.every(([k, v]) => passes(r, k, v)));
  if (method === "POST") {
    const defaults: Row = name === "facts" ? { verdict: "pending", resolved_at: null, verified_by: null } : name === "tasks" ? { eta: null, logged_ms: 0, requested_via: null, created_by: null } : {};
    out = (Array.isArray(body) ? body : [body]).map((r: Row) => {
      const at = new Date((clock += 1000)).toISOString();
      return { id: randomUUID(), at, created_at: at, ...defaults, ...r };
    });
    tables[name].push(...out);
  }
  // The rules do not judge a write again, so there an "or" counts.
  const either = method === "PATCH" ? url.searchParams.get("or") : null;
  if (either) out = out.filter((r) => anyOf(r, either.slice(1, -1)));
  if (method === "PATCH") {
    // As the trigger does: the notes of a submitted conversation are locked, apart from the mark that closes them.
    // The User's answer to one that was left for them may change it, and be taken back.
    const answers = (r: Row) => !!body.verdict && (r.verdict === "insufficient") !== (body.verdict === "insufficient") && Object.keys(body).every((k) => ["verdict", "statement", "verified_by", "verified_at", "follow_up_date", "resolved_at"].includes(k));
    if (name === "facts" && out.some((r) => tables.events.find((e) => e.id === r.event_id)?.status === "submitted" && !answers(r)) && Object.keys(body).some((k) => k !== "resolved_at") && !(Object.keys(body).join() === "follow_up_date" && out.every((r) => r.section === "next_steps" && ["approved", "edited"].includes(r.verdict) && !r.resolved_at))) return Response.json({ message: "EVENT_LOCKED" }, { status: 400 });
    for (const r of out) Object.assign(r, body);
  }
  if (method === "DELETE") {
    const gone = new Set(name === "events" ? tables.facts.filter((f) => out.some((e) => e.id === f.event_id)).map((f) => f.id) : []);
    // A note that points at one that goes is written by the database itself, and the trigger judges that write too.
    if (tables.facts.some((f) => gone.has(f.supersedes_id) && !gone.has(f.id) && tables.events.find((e) => e.id === f.event_id)?.status === "submitted")) return Response.json({ message: "EVENT_LOCKED" }, { status: 400 });
    tables[name] = tables[name].filter((r) => !out.includes(r));
    if (name === "events") {
      tables.facts = tables.facts.filter((f) => !gone.has(f.id));
      // As the database does: the ticket outlives the note it was opened from.
      for (const t of tables.tasks) if (gone.has(t.origin_fact_id)) t.origin_fact_id = null;
      for (const t of tables.tasks) if (out.some((e) => e.id === t.origin_event_id)) t.origin_event_id = null;
      for (const f of tables.facts) if (gone.has(f.supersedes_id)) f.supersedes_id = null;
    }
  }
  const [column, direction, second, way] = (url.searchParams.get("order") ?? "").split(/[.,]/);
  const by = (a: Row, b: Row, c: string, to: string) => String(a[c]).localeCompare(String(b[c])) * (to === "desc" ? -1 : 1);
  // Of a second one only the time a row was added: the ids here are random.
  if (column) out = [...out].sort((a, b) => by(a, b, column, direction) || (second === "created_at" ? by(a, b, second, way) : 0));
  // The hosted database hands out at most 1000 rows, whatever was asked for.
  const from = Number(url.searchParams.get("offset") ?? 0);
  if (method === "GET") out = out.slice(from, from + Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000));
  const single = (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", message: "no single row" }, { status: 406 });
  // A count reads the number of rows and no row.
  if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-range": `*/${out.length}` } });
  return Response.json(single ? out[0] : out, { status: method === "POST" ? 201 : 200 });
}

/** What was asked of the service that writes recordings out, and what it answers. */
let wroteOut: { asked: string[]; status: number } = { asked: [], status: 200 };
function transcripts(url: URL, init: RequestInit | undefined): Response {
  wroteOut.asked.push(`${init?.method} ${url.pathname}`);
  return Response.json({}, { status: wroteOut.status });
}

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
process.env.OPENROUTER_BASE_URL = "http://model.invalid";
process.env.OPENROUTER_API_KEY = "standin";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  // The real one takes an address of about 200 ids and no longer one.
  if (url.hostname === "database.invalid" && url.href.length > 8000) return Response.json({ message: "URI too long" }, { status: 414 });
  if (url.hostname === "database.invalid") return database(url, init);
  if (url.hostname === "api.assemblyai.com") return transcripts(url, init);
  const { messages } = JSON.parse(String(init?.body));
  asked = { system: messages[0].content, user: messages[1].content };
  return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
};

const { handlers, runDueWatches, sendMorningBriefs, titleOnClient } = await import("@/lib/server/rpc");
const { doubtLine, doubtsIn } = await import("@/lib/server/doubt");

const person = (role: Profile["role"], name: string) => ({ id: randomUUID(), role, name, email: "x@example.invalid", timezone: "America/Phoenix" }) as unknown as Profile;
const USER = person("agent", "Diane Cole");
const VA = person("va", "Patrick Hale");
const PROJECT = randomUUID();
const CHECKS = { pii: true, fair_housing: true, type_match: true };
const as = (profile: Profile) => (name: string, args: Row) => handlers[name]({ profile }, args) as Promise<Row>;
const [user, va] = [as(USER), as(VA)];

/** Adds a conversation and waits until it has been read. facts and settles are what the model makes of it. */
async function add(who: typeof user, title: string, source: string, facts: Row[], settles: string[] = [], text = "Diane: some words that are long enough to be read", at = "2026-12-23T20:00:00-07:00"): Promise<string> {
  answer = { summary: "A summary.", settles, speakers: {}, facts: facts.map((f) => ({ lines: [1], confidence: 0.9, change_type: "new", ...f })) };
  const { id } = await who("createEvent", { project_id: PROJECT, title, source, event_type: source, text, occurred_at: at });
  for (let i = 0; i < 200 && ["processing", "extracting"].includes(tables.events.find((e) => e.id === id)?.status); i += 1) await new Promise((r) => setTimeout(r, 5));
  // The tickets open just after the conversation is ready. The last thing a read writes is its line in the log.
  for (let i = 0; i < 200 && !tables.audit_log.some((a) => a.action === "event.extract" && a.object_id === id); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(tables.events.find((e) => e.id === id)?.status, "ready");
  return id;
}
const factOf = (event: string, at = 0) => tables.facts.filter((f) => f.event_id === event)[at];
const threadOf = (task: Row) => tables.task_messages.filter((m) => m.task_id === task.id).map((m) => m.body);
/** The rows of the User's home page under "Waiting on you". */
const onHome = async () => (await user("listProjects", {}) as unknown as Row[])[0].waiting as Row[];
async function submit(event: string, declined: string[] = []) {
  for (const f of tables.facts.filter((x) => x.event_id === event)) await va("setVerdict", { fact_id: f.id, verdict: declined.includes(f.id) ? "declined" : "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
}

beforeEach(() => {
  tables = {
    profiles: [USER, VA] as unknown as Row[],
    assignments: [{ agent_id: USER.id, va_id: VA.id }],
    projects: [{ id: PROJECT, agent_id: USER.id, client_name: "Connie Alvarado", deal_type: "seller", area: null, budget: null, archived_at: null, is_own: false, created_at: "2026-12-01T00:00:00Z" }],
    events: [], transcript_lines: [], facts: [], tasks: [], task_messages: [], audit_log: [], share_links: [], task_drafts: [], files: [], watches: [], client_contacts: [], mail_senders: [], contact_prefs: [],
  };
});

/* ---------- A request in a note ---------- */

const ASKED = { section: "next_steps", tag: "Request", subject: "Diane", statement: "Diane asked for three recent sales near Tulsa St by Thursday, December 24.", follow_up_date: "2026-12-24" };
const SALES = { title: "Pull three recent sales near Tulsa St", description: "Send them to Diane by Thursday, December 24.", category: "Research", est_minutes: 40 };

test("the model is told who wrote a note, and what a request to the assistant is", async () => {
  await add(va, "Note on Gil", "note", []);
  assert.match(asked.user, /^Written by: the assistant$/m);
  // J10: the User reads the summary, and a name the model does not know it cannot put there.
  assert.doesNotMatch(asked.user, /Patrick/);
  assert.match(asked.system, /tag "Request", no subject/);
  await add(user, "My note", "note", []);
  assert.match(asked.user, /^Written by: Diane, the agent, for the assistant$/m);
  await add(user, "Texts", "text_upload", []);
  assert.doesNotMatch(asked.user, /Written by/);
});

test("what the User asked the VA for opens a ticket with its day, and is not a promise", async () => {
  const event = await add(va, "Note on Gil", "note", [{ ...ASKED, suggested_task: SALES }]);
  const [ticket] = await va("vaTasks", { agent_id: USER.id }) as unknown as Row[];
  assert.deepEqual([ticket.status, ticket.requested_via, ticket.title, ticket.promised, ticket.is_request], ["received", "auto", SALES.title, "2026-12-24", true]);
  // Her home reads another list. It has to know as well, or it says she promised it.
  const home = (await user("listProjects", {}) as unknown as Row[])[0].with_assistant;
  assert.deepEqual(home.map((t: Row) => [t.id, t.promised, t.is_request]), [[ticket.id, "2026-12-24", true]]);
  // No name on it, so no screen can read it as "Diane promised".
  assert.deepEqual([factOf(event).tag, factOf(event).subject], ["Request", null]);
  assert.deepEqual(threadOf(ticket), ['Diane asked for this in "Note on Gil".']);
  await submit(event);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["received"]);
});

test("a request never goes without a task, and only a note can hold one", async () => {
  const event = await add(user, "My note", "note", [ASKED]);
  assert.deepEqual([tables.tasks[0].title, tables.tasks[0].status], ["Diane asked for three recent sales near Tulsa St by Thursday, December 24", "received"]);
  await submit(event);
  assert.equal(tables.tasks.length, 1);
  tables.tasks = [];
  // The same answer for a conversation: somebody else's words open nothing.
  const talk = await add(user, "Texts", "text_upload", [{ ...ASKED, suggested_task: SALES }]);
  assert.deepEqual([factOf(talk).tag, tables.tasks.length], ["Other", 0]);
});

/* ---------- An appointment ---------- */

test("agreeing to meet opens no ticket: what could be prepared for it is a suggestion, for that day", async () => {
  const meet = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will meet Connie at the rambler on 104th Ave NE on Saturday, December 26 at 11 AM.", follow_up_date: "2026-12-26" };
  const event = await add(user, "Texts", "text_upload", [{ ...meet, suggested_task: { title: "Pull the listing details for the 104th Ave NE rambler", description: "Price and size.", category: "Research" } }]);
  const [idea] = tables.tasks;
  assert.deepEqual([tables.tasks.length, idea.status, idea.requested_via, threadOf(idea)], [1, "suggested", null, []]);
  // Nothing of it stands on her home, and the note is the appointment.
  const [client] = await user("listProjects", {}) as unknown as Row[];
  assert.deepEqual(client.with_assistant, []);
  const [note] = (await va("getEvent", { event_id: event })).facts;
  assert.deepEqual([note.day_kind, note.day_time], ["for", "11 AM"]);
  await submit(event);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["suggested"]);
  // Without an idea of the model nothing is made up. With other work in it, it is a promise of work.
  tables.tasks = [];
  await add(user, "More texts", "text_upload", [meet]);
  assert.equal(tables.tasks.length, 0);
  await add(user, "Last texts", "text_upload", [{ ...meet, statement: "Diane will meet Connie on Saturday, December 26 and bring the disclosures.", suggested_task: { title: "Print the disclosures", description: "", category: "Document prep" } }]);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["received"]);
});

/* ---------- A promise made anew, and one that was dropped ---------- */

const COMPS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send comps for a $489,000 list price by Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: { title: "Pull comps for the Ivanhoe house", description: "Three sales near a $489,000 list price. Deliver by Monday, December 28.", category: "Research" } };
const CLEANERS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send two house cleaners.", suggested_task: { title: "Find two house cleaners", description: "With prices.", category: "Other" } };
const NEW_COMPS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send comps for a $479,000 list price by Tuesday, December 29.", follow_up_date: "2026-12-29", change_type: "changed" };

/** The first conversation, and the one after which the comps moved and the cleaners are off. */
async function connie(over: Row = {}) {
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const [old, off] = [factOf(first), factOf(first, 1)];
  const second = await add(user, "Connie called", "text_upload", [{ ...NEW_COMPS, supersedes_id: old.id, ...over }], [old.id, off.id]);
  return { first, second, comps, cleaners, old, off };
}
const LINE = 'After "Connie called": Diane will send comps for a $479,000 list price by Tuesday, December 29.';

test("a promise made anew keeps its ticket: the day moves, one line says why, and no second one opens", async () => {
  const { first, second, comps, cleaners, old } = await connie({ suggested_task: { ...COMPS.suggested_task, description: "Three sales near a $479,000 list price." } });
  assert.equal(tables.tasks.length, 2);
  assert.equal(comps.description, `${LINE}\n\nThree sales near a $479,000 list price.`);
  assert.deepEqual(threadOf(comps), ['Diane promised this in "First meeting".', LINE]);
  assert.deepEqual(threadOf(cleaners).at(-1), '"Connie called" may have changed this. Check it first.');

  // Every list knows both: the new day, and which of the two may be off.
  const home = (await user("listProjects", {}) as unknown as Row[])[0].with_assistant;
  const mine = (await user("getProject", { project_id: PROJECT })).tasks;
  const theirs = await va("vaTasks", { agent_id: USER.id }) as unknown as Row[];
  for (const list of [home, mine, theirs]) {
    const by = (id: string) => list.find((t: Row) => t.id === id);
    assert.deepEqual([by(comps.id).promised, by(comps.id).maybe_dropped], ["2026-12-29", null]);
    assert.equal(by(comps.id).is_request, false);
    assert.deepEqual([by(cleaners.id).promised, by(cleaners.id).maybe_dropped], [null, "Connie called"]);
  }

  // The first conversation is checked last or first, nothing opens twice, and the VA's text for the new promise wins.
  await submit(first);
  assert.equal(tables.tasks.length, 2);
  await submit(second);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["received", "cancelled"]);
  assert.equal(comps.description, `${LINE}\n\nThree sales near a $479,000 list price.`);
  assert.ok(old.resolved_at);
});

/* R1 and R2: Ruth's showing, promised for Saturday and moved to Sunday. */
const SATURDAY = { ...COMPS, statement: "Diane will set up a second showing of the Wolcott bungalow for Saturday, December 26 at 11 AM.", follow_up_date: "2026-12-26", suggested_task: { title: "Draft showing request for the Wolcott bungalow on Saturday, December 26 at 11 AM", description: "A two line text to the listing agent asking for a second showing Saturday, December 26 at 11 AM.", category: "Follow-up draft" } };
const SUNDAY = { ...COMPS, change_type: "changed", statement: "Diane will set up the second showing of the Wolcott bungalow for Sunday, December 27 at 2 PM, since Tom has to work Saturday.", suggested_task: { title: "Draft the showing request for the Wolcott bungalow", description: "Two lines to the listing agent, asking for Sunday at 2 PM.", category: "Follow-up draft" } };
const RUTH = `After "Tom called": ${SUNDAY.statement}`;
async function ruth(between: (ticket: Row) => unknown = () => {}, day: string | null = "2026-12-27", statement = SUNDAY.statement) {
  const first = await add(user, "First meeting", "text_upload", [SATURDAY]);
  const [ticket] = tables.tasks;
  await between(ticket);
  const second = await add(user, "Tom called", "text_upload", [{ ...SUNDAY, statement, follow_up_date: day, supersedes_id: factOf(first).id }]);
  assert.equal(tables.tasks.length, 1);
  return { first, second, ticket };
}
const clean = () => { for (const name of ["events", "facts", "tasks", "task_messages", "audit_log", "files", "task_drafts"]) tables[name] = []; };

test("R1 and D5: a new promise has the day it was given, never the one of the old promise", async () => {
  const { second, ticket } = await ruth();
  assert.deepEqual([factOf(second).follow_up_date, await lists(ticket.id)], ["2026-12-27", all("2026-12-27", false)]);
  // No day, one before the conversation or one too far ahead: then nobody is told Saturday. The sentence that writes the
  // day out has it, and of one that does not the VA is asked.
  const vague = SUNDAY.statement.replace("Sunday, December 27 at 2 PM", "Sunday");
  for (const day of [null, "2026-12-22", "2028-01-05"]) {
    for (const [statement, has] of [[SUNDAY.statement, "2026-12-27"], [vague, null]] as const) {
      clean();
      const none = await ruth(undefined, day, statement);
      assert.deepEqual([factOf(none.second).follow_up_date, await lists(none.ticket.id)], [has, all(has, false)]);
    }
  }
  // Neither does a day she had set on the request before that conversation.
  clean();
  const moved = await ruth((t) => user("updateTask", { task_id: t.id, needed_by: DAY }), null, vague);
  assert.deepEqual(await lists(moved.ticket.id), all(null, false));
});

test("R2: a ticket nobody touched takes the words of the new promise, and gives them back", async () => {
  const { first, second, ticket } = await ruth();
  assert.deepEqual([ticket.title, ticket.description], [SUNDAY.suggested_task.title, `${RUTH}\n\n${SUNDAY.suggested_task.description}`]);
  // It still counts as nobody's edit: the VA's wording reaches it at submit.
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "approved", suggested_task: { ...SUNDAY.suggested_task, title: "Draft the showing request" } });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.equal(ticket.title, "Draft the showing request");
  await va("reopenEvent", { event_id: second });
  await submit(second, [factOf(second).id]);
  assert.deepEqual([ticket.title, ticket.description, ticket.origin_fact_id], [SATURDAY.suggested_task.title, SATURDAY.suggested_task.description, factOf(first).id]);
  // Back with its first note, that one's wording reaches it too.
  await va("setVerdict", { fact_id: factOf(first).id, verdict: "approved", suggested_task: { ...SATURDAY.suggested_task, title: "Ask for the showing" } });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.equal(ticket.title, "Ask for the showing");
});

test("R2: once a person has edited the ticket or work has begun, its words stay", async () => {
  const touched: [string, (t: Row) => unknown][] = [
    ["edited", (t) => user("updateTask", { task_id: t.id, title: "Ask for Wolcott" })],
    ["started", (t) => Object.assign(t, { status: "in_progress" })],
    ["drafted", (t) => tables.task_drafts.push({ task_id: t.id, status: "ready" })],
    ["a file", (t) => tables.files.push({ id: randomUUID(), task_id: t.id })],
    ["a message", (t) => user("sendTaskMessage", { task_id: t.id, body: "Before noon please." })],
  ];
  for (const [what, act] of touched) {
    clean();
    const { second, ticket } = await ruth(act);
    const title = what === "edited" ? "Ask for Wolcott" : SATURDAY.suggested_task.title;
    assert.deepEqual([ticket.title, ticket.description], [title, `${RUTH}\n\n${SATURDAY.suggested_task.description}`], what);
    await va("deleteEvent", { event_id: second });
    assert.deepEqual([ticket.title, ticket.description], [title, SATURDAY.suggested_task.description], what);
  }
});

test("D2: when the new note is declined, the day she had set in Edit request is back", async () => {
  for (const locked of [false, true]) {
    clean();
    const first = await add(user, "First meeting", "text_upload", [COMPS]);
    const [ticket] = tables.tasks;
    if (locked) await submit(first);
    await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-04" });
    const before = ticket.description;
    const second = await add(user, "Owen called", "text_upload", [{ ...NEW_COMPS, follow_up_date: "2026-12-30", supersedes_id: factOf(first).id }]);
    assert.deepEqual(await lists(ticket.id), all("2026-12-30", false));
    await submit(second, [factOf(second).id]);
    assert.deepEqual([ticket.description, threadOf(ticket).at(-1), await lists(ticket.id)], [before, 'Patrick checked "Owen called". The request has not changed.', all("2027-01-04", false)]);
    // Set again while the new note was open, the newest of her days stands.
    const third = await add(user, "Ray called", "text_upload", [{ ...NEW_COMPS, follow_up_date: "2026-12-30", supersedes_id: factOf(first).id }]);
    await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-08" });
    await va("deleteEvent", { event_id: third });
    assert.deepEqual([ticket.description.split("\n")[0], await lists(ticket.id)], ["Diane changed the day from Wednesday, December 30 to Friday, January 8.", all("2027-01-08", false)]);
  }
});

test("P5: a declined promise unticks the earlier one, and Submit leaves its ticket open", async () => {
  const first = await add(user, "First meeting", "text_upload", [{ ...COMPS, statement: "Diane will send comps by Wednesday, December 30.", follow_up_date: "2026-12-30" }]);
  await submit(first);
  const [ticket, old] = [tables.tasks[0], factOf(first)];
  const second = await add(user, "Silas called", "text_upload", [{ ...NEW_COMPS, statement: "Diane will send comps by Tuesday, January 12.", follow_up_date: "2027-01-12", supersedes_id: old.id }], [old.id]);
  const ticked = async () => (await va("getEvent", { event_id: second })).event.settles;
  assert.deepEqual(await ticked(), [old.id]);
  const fact_id = factOf(second).id;
  assert.deepEqual([(await va("setVerdict", { fact_id, verdict: "declined" })).settles, await ticked()], [[], []]);
  // Taken back, the row is ticked again. An approval says what is ticked too.
  assert.deepEqual([(await va("setVerdict", { fact_id, verdict: "pending" })).settles, await ticked()], [[old.id], [old.id]]);
  assert.deepEqual((await va("setVerdict", { fact_id, verdict: "approved" })).settles, [old.id]);
  await submit(second, [fact_id]);
  assert.deepEqual([ticket.status, old.resolved_at, await lists(ticket.id)], ["received", null, all("2026-12-30", false)]);
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => [f.id, f.follow_up_date]), [[old.id, "2026-12-30"]]);
});

test("P5: ticked again by hand, the earlier promise is settled", async () => {
  const { second, old, comps } = await connie();
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "declined" });
  await va("updateEventMeta", { event_id: second, settles: [old.id] });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, !!old.resolved_at], ["cancelled", true]);
});

test("a new promise without a task and without a day keeps those of the old promise", async () => {
  const statement = "Diane will use $479,000 for the comps.";
  const { second, comps } = await connie({ statement, follow_up_date: null });
  const note = factOf(second);
  assert.deepEqual([note.follow_up_date, note.suggested_task.title], ["2026-12-28", COMPS.suggested_task.title]);
  assert.equal(comps.description, `After "Connie called": ${statement} Due Monday, December 28.\n\n${COMPS.suggested_task.description}`);
  await submit(second);
  assert.equal(comps.status, "received");
});

test("her newer promise that the model filed under somebody else is hers, and stays on its ticket", async () => {
  // What a checker met: "I will have the flyers ready by Tuesday" came back as another person's promise, and the ticket kept the old day in doubt.
  const statement = "Diane will have the comps ready by Tuesday, December 29.";
  const { second, comps, old } = await connie({ tag: "Other", subject: "Diane", statement });
  const note = factOf(second);
  assert.deepEqual([note.tag, note.supersedes_id, tables.tasks.length], ["User", old.id, 2]);
  assert.ok(comps.description.startsWith(`After "Connie called": ${statement}`), comps.description);
  assert.ok(!threadOf(comps).some((line) => line.includes("may have changed this")));
  await submit(second);
  assert.deepEqual([comps.status, comps.origin_fact_id], ["received", note.id]);
});

test("a note the VA marks as the User's promise keeps the ticket of the promise it replaces", async () => {
  // Words the product does not read as hers. The VA does, with the form as Verify sends it: no task ticked.
  const statement = "The comps are with Diane until Tuesday, December 29.";
  const { second, comps } = await connie({ tag: "Other", subject: "Diane", statement, follow_up_date: "2026-12-29" });
  const note = factOf(second);
  assert.deepEqual([note.tag, note.suggested_task], ["Other", null]);
  const saved = await va("setVerdict", { fact_id: note.id, verdict: "edited", statement, tag: "User", subject: "Diane", follow_up_date: "2026-12-29", follow_up_condition: null, suggested_task: null });
  assert.equal(saved.suggested_task.title, COMPS.suggested_task.title);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, comps.origin_fact_id], ["received", note.id]);
  assert.ok(comps.description.startsWith(`After "Connie called": ${statement}`), comps.description);
  // Unticked afterwards, the task is off: the VA decided that.
  const third = await add(user, "Connie wrote", "text_upload", [{ section: "next_steps", tag: "Other", subject: "Diane", statement: "The comps stay with Diane until Wednesday, December 30.", supersedes_id: note.id }]);
  const last = factOf(third);
  await va("setVerdict", { fact_id: last.id, verdict: "edited", statement: last.statement, tag: "User", subject: "Diane", suggested_task: null });
  assert.ok(factOf(third).suggested_task);
  await va("setVerdict", { fact_id: last.id, verdict: "edited", statement: last.statement, tag: "User", subject: "Diane", suggested_task: null });
  assert.equal(factOf(third).suggested_task, null);
});

test("Add ticket on a note that replaces a promise starts from the ticket of that promise", async () => {
  // What a checker met: the editor fills in the note's sentence, and the ticket lost its instruction.
  const { second, comps } = await connie();
  const note = factOf(second);
  await va("setVerdict", { fact_id: note.id, verdict: "approved", suggested_task: null });
  assert.equal(factOf(second).suggested_task, null);
  const filled = { title: "Send comps for a $479,000 list price", description: note.statement, category: "Research", est_minutes: null };
  const saved = await va("setVerdict", { fact_id: note.id, verdict: "approved", suggested_task: filled });
  assert.deepEqual([saved.suggested_task.title, saved.suggested_task.description], [comps.title, COMPS.suggested_task.description]);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, comps.title, comps.description], ["received", COMPS.suggested_task.title, `${LINE}\n\n${COMPS.suggested_task.description}`]);
});

test("words the VA wrote for the ticket stay, field by field, and a tick the VA left on is kept", async () => {
  const statement = "The comps are with Diane until Tuesday, December 29.";
  const { second, old } = await connie({ tag: "Other", subject: "Diane", statement });
  const note = factOf(second);
  const form = { fact_id: note.id, verdict: "edited", statement, subject: "Diane" };
  // Her label, with a task the VA wrote: kept as written.
  const own = { title: "Refresh the comps", description: "Use $479,000.", category: "Research", est_minutes: null };
  assert.equal((await va("setVerdict", { ...form, tag: "User", suggested_task: own })).suggested_task.title, own.title);
  // Unticked, then the label set again: the note already was hers, so nothing is added.
  assert.equal((await va("setVerdict", { ...form, tag: "User", suggested_task: null })).suggested_task, null);
  assert.equal((await va("setVerdict", { ...form, tag: "User", suggested_task: null })).suggested_task, null);
  // Back to somebody else and to hers again: the ticket of the older promise. A label changed with the ticket still ticked keeps it.
  await va("setVerdict", { ...form, tag: "Other", suggested_task: null });
  const given = (await va("setVerdict", { ...form, tag: "User", suggested_task: null })).suggested_task;
  assert.equal(given.title, COMPS.suggested_task.title);
  assert.deepEqual((await va("setVerdict", { ...form, tag: "Client", suggested_task: given })).suggested_task, given);
  // Add ticket with only an instruction typed: the title and the category the editor filled in give way to the ticket's.
  await va("setVerdict", { ...form, tag: "User", suggested_task: null });
  const typed = (await va("setVerdict", { ...form, tag: "User", suggested_task: { title: titleFrom(statement, "Diane"), description: "Use the Newton St sale.", category: "Research", est_minutes: null } })).suggested_task;
  assert.deepEqual([typed.title, typed.description], [COMPS.suggested_task.title, "Use the Newton St sale."]);
  // Only a title typed, and the sentence corrected in the same save: the title stays and the instruction is the ticket's.
  await va("setVerdict", { ...form, tag: "User", suggested_task: null });
  const titled = (await va("setVerdict", { ...form, statement: "Diane will send the comps by Tuesday, December 29.", tag: "User", suggested_task: { title: "Refresh the comps at $479,000", description: statement, category: "Research", est_minutes: null } })).suggested_task;
  assert.deepEqual([titled.title, titled.description], ["Refresh the comps at $479,000", COMPS.suggested_task.description]);
  // Moved into next steps in the same save, the tie to the older promise is cut, and no task comes with the label.
  const third = await add(user, "Connie wrote", "text_upload", [{ section: "timeline", statement: "The comps go out on Wednesday, December 30.", supersedes_id: old.id }]);
  const moved = await va("setVerdict", { fact_id: factOf(third).id, verdict: "edited", statement: "The comps go out on Wednesday, December 30.", section: "next_steps", tag: "User", subject: "Diane", suggested_task: null });
  assert.deepEqual([moved.supersedes_id, moved.suggested_task], [null, null]);
});

test("the model's own label corrected with the ticket ticked keeps the ticket, and a declined note holds none", async () => {
  // T2 of the seventh check: the ticket had moved to the newer note, and the VA corrects only the label.
  const { second, comps } = await connie();
  const note = factOf(second);
  await va("setVerdict", { fact_id: note.id, verdict: "edited", statement: note.statement, tag: "Client", subject: "Connie", suggested_task: note.suggested_task });
  assert.ok(factOf(second).suggested_task);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.equal(comps.status, "received");
});

test("two notes replace one promise: the second takes the ticket once the first is declined", async () => {
  // T4 of the seventh check.
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const old = factOf(first);
  const other = { section: "next_steps", tag: "Other", subject: "Diane", supersedes_id: old.id };
  const second = await add(user, "Connie called", "text_upload", [{ ...other, statement: "The comps are with Diane until Tuesday, December 29." }, { ...other, statement: "The comps need the Newton St sale by Tuesday, December 29." }]);
  const [one, two] = [factOf(second), factOf(second, 1)];
  const label = (f: Row) => va("setVerdict", { fact_id: f.id, verdict: "edited", statement: f.statement, tag: "User", subject: "Diane", suggested_task: null });
  assert.ok((await label(one)).suggested_task);
  assert.equal((await label(two)).suggested_task, null);
  await va("setVerdict", { fact_id: one.id, verdict: "declined" });
  await va("setVerdict", { fact_id: two.id, verdict: "edited", statement: two.statement, tag: "Other", subject: "Diane", suggested_task: null });
  assert.ok((await label(two)).suggested_task);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, comps.origin_fact_id], ["received", two.id]);
});

test("a new promise the model did not tie to the old one still finds its ticket", async () => {
  const { comps, second } = await connie({ supersedes_id: undefined, suggested_task: { ...COMPS.suggested_task, title: "Update the comps for the Ivanhoe house" } });
  assert.equal(tables.tasks.length, 2);
  assert.equal(comps.origin_fact_id, factOf(second).id);
  assert.ok(comps.description.startsWith(LINE));
});

test("a third conversation changes the promise once more, on the same ticket", async () => {
  const { second, comps } = await connie();
  await add(user, "Ray called", "text_upload", [{ ...NEW_COMPS, statement: "Diane will send comps by Wednesday, December 30.", follow_up_date: "2026-12-30", supersedes_id: factOf(second).id }]);
  // The replaced note is no longer offered to the model as something that stands.
  assert.doesNotMatch(asked.user, /by Monday, December 28/);
  assert.equal(tables.tasks.length, 2);
  assert.equal(comps.description, 'After "Ray called": Diane will send comps by Wednesday, December 30.\n\nThree sales near a $489,000 list price. Deliver by Monday, December 28.');
});

test("when the new note is declined or its conversation deleted, the ticket is as it was", async () => {
  for (const back of ["decline", "delete"]) {
    for (const name of ["events", "facts", "tasks", "task_messages", "audit_log"]) tables[name] = [];
    const { second, comps, cleaners, old } = await connie();
    if (back === "delete") await va("deleteEvent", { event_id: second });
    else {
      await va("updateEventMeta", { event_id: second, settles: [] });
      await submit(second, [factOf(second).id]);
    }
    assert.deepEqual([comps.origin_fact_id, comps.title, comps.description, comps.status], [old.id, COMPS.suggested_task.title, COMPS.suggested_task.description, "received"]);
    assert.equal(threadOf(comps).at(-1), `Patrick ${back === "delete" ? "deleted" : "checked"} "Connie called". The request has not changed.`);
    if (back === "decline") {
      assert.equal(threadOf(cleaners).at(-1), 'Patrick checked "Connie called". This request is still needed.');
      assert.equal((await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === cleaners.id)?.maybe_dropped, null);
    }
  }
});

test("a promise the client's news dropped says so until the User answers", async () => {
  const { cleaners } = await connie();
  const doubt = async () => (await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === cleaners.id)?.maybe_dropped;
  assert.equal(await doubt(), "Connie called");
  await user("sendTaskMessage", { task_id: cleaners.id, body: "Still need these." });
  assert.equal(await doubt(), null);
});

test("a corrected day or sentence takes the place of the line, and Undo brings it back", async () => {
  const { second, comps } = await connie();
  const before = comps.description;
  const words = COMPS.suggested_task.description;
  const fact_id = factOf(second).id;
  await user("correctFact", { fact_id, follow_up_date: "2026-12-30" });
  assert.equal(comps.description, `Diane changed the day from Tuesday, December 29 to Wednesday, December 30.\n\n${words}`);
  assert.equal(factOf(second).statement, NEW_COMPS.statement);
  await user("correctFact", { fact_id, undo: true });
  assert.equal(comps.description, before);
  await user("correctFact", { fact_id, statement: "Diane will send comps for a $475,000 list price by Tuesday, December 29." });
  assert.match(comps.description, /^Corrected by Diane: Diane will send comps for a \$475,000/);
  await user("correctFact", { fact_id, undo: true });
  assert.equal(comps.description, before);
  // The VA's new day is the newest news.
  await va("setVerdict", { fact_id, day_only: true, follow_up_date: "2026-12-31" });
  assert.equal(comps.description, `Patrick set the day to Thursday, December 31.\n\n${words}`);
});

test("a ticket nobody edited takes the VA's wording at submit, an edited one is left alone", async () => {
  // Q6: the User rewrote her request before the VA submitted the conversation.
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  await user("updateTask", { task_id: comps.id, title: "Pull comps, Fremont only", description: "Fremont first, then Ballard." });
  const reworded = { title: "Two cleaners with prices", description: "One for Monday.", category: "Other" };
  await va("setVerdict", { fact_id: factOf(first).id, verdict: "edited", statement: "Diane will send comps.", suggested_task: { title: "Comps", description: "Three sales.", category: "Pricing" } });
  await va("setVerdict", { fact_id: factOf(first, 1).id, verdict: "approved", suggested_task: reworded });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.deepEqual([comps.title, comps.description, comps.category], ["Pull comps, Fremont only", "Fremont first, then Ballard.", "Research"]);
  assert.deepEqual([cleaners.title, cleaners.description], [reworded.title, reworded.description]);
  // Reopened and submitted again, what the submit wrote still counts as nobody's edit.
  await va("reopenEvent", { event_id: first });
  await va("setVerdict", { fact_id: factOf(first, 1).id, verdict: "approved", suggested_task: { ...reworded, title: "Three cleaners" } });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.deepEqual([comps.title, cleaners.title], ["Pull comps, Fremont only", "Three cleaners"]);
});

test("January promised in December is stored in January", async () => {
  // Q1 and Q5: the model wrote the year of the conversation.
  const event = await add(user, "Helen called", "text_upload", [{ ...COMPS, statement: "Helen promised the comps by Saturday, January 2.", follow_up_date: "2026-01-02" }]);
  assert.equal(factOf(event).follow_up_date, "2027-01-02");
  assert.equal((await va("vaTasks", { agent_id: USER.id }) as unknown as Row[])[0].promised, "2027-01-02");
});

test("another person's deadline in a new promise is not its day, and the day it had stays", async () => {
  // A5: the new sentence only names when Connie closes.
  const { second, comps } = await connie({ statement: "Diane will send comps so Connie can close by January 29.", follow_up_date: null });
  assert.equal(factOf(second).follow_up_date, "2026-12-28");
  assert.equal(comps.description, `After "Connie called": Diane will send comps so Connie can close by January 29. Due Monday, December 28.\n\n${COMPS.suggested_task.description}`);
});

test("more than a thousand notes are all counted, in the list to verify and in Quality review", async () => {
  const event = await add(user, "Listing consult", "text_upload", [COMPS]);
  tables.facts.push(...Array.from({ length: 1200 }, () => ({ ...factOf(event), id: randomUUID(), origin: "ai", verdict: "approved" })));
  const [row] = (await va("vaQueue", { agent_id: USER.id })).events;
  assert.deepEqual([row.fact_count, row.resolved_count], [1201, 1200]);
  Object.assign(tables.events[0], { status: "submitted", submitted_at: new Date().toISOString(), review_ms: 0 });
  assert.equal((await va("vaQc", { agent_id: USER.id, range: "all" })).verdicts.approved, 1200);
});

/* ---------- The day a request is needed by ---------- */

const DAY = "2027-01-06";
/** What each of the lists says about one ticket. */
async function lists(id: string) {
  const home = (await user("listProjects", {}) as unknown as Row[])[0].with_assistant;
  const mine = (await user("getProject", { project_id: PROJECT })).tasks;
  const theirs = await va("vaTasks", { agent_id: USER.id }) as unknown as Row[];
  const one = (await user("getTask", { task_id: id })).task;
  return [home, mine, theirs, [one]].map((list: Row[]) => list.find((t) => t.id === id)).map((t) => [t?.promised, t?.is_request]);
}
const all = (day: string | null, request: boolean) => Array.from({ length: 4 }, () => [day, request]);

/** What every place that shows the day of this promise says it is: the lists, the ticket, the client page and Verify. */
async function kinds(event: string, ticket: string) {
  const [mine, theirs] = [await user("getProject", { project_id: PROJECT }), await va("getProject", { project_id: PROJECT })];
  const note = factOf(event).id;
  const rows = [
    (await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === ticket),
    ...[mine.tasks, theirs.tasks, await va("vaTasks", { agent_id: USER.id })].map((list: Row[]) => list.find((t) => t.id === ticket)),
    (await user("getTask", { task_id: ticket })).task,
    mine.facts.find((f: Row) => f.id === note),
    (await va("getEvent", { event_id: event })).facts.find((f: Row) => f.id === note),
  ];
  return [...new Set(rows.map((r) => [r.promised ?? r.follow_up_date ?? null, r.day_kind, r.day_time].join(" ")))];
}

test("DATES-8 A: every list, the ticket, the client page and Verify say what the day is", async () => {
  const { second, ticket } = await ruth();
  assert.deepEqual(await kinds(second, ticket.id), ["2026-12-27 for 2 PM"]);
  // The decision on the note answers it too.
  const saved = await va("setVerdict", { fact_id: factOf(second).id, verdict: "approved" });
  assert.deepEqual([saved.follow_up_date, saved.day_kind, saved.day_time], ["2026-12-27", "for", "2 PM"]);
  // Moved by hand in a field named "Day", it is still the day of the thing. The time was the old day's.
  await user("updateTask", { task_id: ticket.id, needed_by: DAY });
  assert.deepEqual(await kinds(second, ticket.id), [`${DAY} for `]);
  await user("updateTask", { task_id: ticket.id, needed_by: null });
  assert.deepEqual(await kinds(second, ticket.id), ["  "]);
  clean();
  const event = await add(user, "First meeting", "text_upload", [{ ...COMPS, statement: "Diane will have the two companies ready before Sunday, December 27.", follow_up_date: "2026-12-27" }]);
  assert.deepEqual(await kinds(event, tables.tasks[0].id), ["2026-12-27 before "]);
  // A note without a ticket says it as well.
  tables.tasks = [];
  assert.equal((await user("getProject", { project_id: PROJECT })).facts[0].day_kind, "before");
});

test("DATES-8 E: the ticket says which note of its own the User corrected, also before the VA has checked it", async () => {
  const before = "Diane will have Patrick book the stager on Thursday, January 7 at 10 AM.";
  const now = "Diane will have Patrick book the stager on Friday, January 8 at 11 AM.";
  const event = await add(user, "First meeting", "text_upload", [{ ...COMPS, statement: before, follow_up_date: "2027-01-07" }]);
  const corrected = async (who: typeof user) => (await who("getTask", { task_id: tables.tasks[0].id })).task.corrected;
  assert.equal(await corrected(va), null);
  await user("correctFact", { fact_id: factOf(event).id, statement: now, follow_up_date: "2027-01-08" });
  assert.deepEqual([await corrected(va), await corrected(user)], [{ before, statement: now, day: "2027-01-08" }, { before, statement: now, day: "2027-01-08" }]);
});

test("the day the User needs a request by is on every list, also when the VA logs it for her", async () => {
  for (const [who, via] of [[user, undefined], [va, "text"]] as [typeof user, string | undefined][]) {
    const ask = { project_id: PROJECT, title: `Sign rider ${via ?? "in the app"}`, requested_via: via };
    const made = await who("createTask", { ...ask, needed_by: DAY });
    assert.deepEqual([made.promised, made.is_request], [DAY, true]);
    assert.deepEqual(await lists(made.id), all(DAY, true));
    // Sent twice, it is one ticket.
    assert.equal((await who("createTask", { ...ask, needed_by: DAY })).id, made.id);
    assert.equal(tables.audit_log.filter((a) => a.action === "task.needed_by" && a.object_id === made.id).length, 1);

    // Changed and taken away, with one line each. The same day again says nothing.
    await who("updateTask", { task_id: made.id, needed_by: "2027-01-08" });
    await who("updateTask", { task_id: made.id, needed_by: "2027-01-08" });
    assert.deepEqual(await lists(made.id), all("2027-01-08", true));
    await who("updateTask", { task_id: made.id, title: "Two sign riders", needed_by: null });
    assert.deepEqual(await lists(made.id), all(null, false));
    const name = who === user ? "Diane" : "Patrick";
    assert.deepEqual(threadOf(made), [`${name} changed the day from Wednesday, January 6 to Friday, January 8.`, `${name} removed the day.`]);
    await who("updateTask", { task_id: made.id, needed_by: DAY });
    assert.equal(threadOf(made).at(-1), `${name} set the day to Wednesday, January 6.`);
    // Words alone leave the day alone.
    assert.deepEqual([(await who("updateTask", { task_id: made.id, title: "Sign riders" })).promised, tables.tasks.find((t) => t.id === made.id)?.title], [DAY, "Sign riders"]);
  }
  for (const needed_by of ["2026-02-31", "Friday", 7]) await assert.rejects(user("createTask", { project_id: PROJECT, title: "x", needed_by }), { message: "Choose a day." });
  assert.equal(tables.tasks.length, 2);
  const plain = await user("createTask", { project_id: PROJECT, title: "No day" });
  assert.deepEqual([plain.promised, plain.is_request], [null, false]);
});

test("the newest of the two counts: a day set on the ticket, or a new day of its note", async () => {
  const event = await add(va, "Note on Gil", "note", [{ ...ASKED, suggested_task: SALES }]);
  const [ticket] = tables.tasks;
  assert.deepEqual(await lists(ticket.id), all("2026-12-24", true));
  await user("updateTask", { task_id: ticket.id, needed_by: DAY });
  assert.deepEqual(await lists(ticket.id), all(DAY, true));
  await user("correctFact", { fact_id: factOf(event).id, follow_up_date: "2026-12-29" });
  assert.deepEqual(await lists(ticket.id), all("2026-12-29", true));
  // A promise to a client stays one.
  await connie();
  const comps = tables.tasks[1];
  await user("updateTask", { task_id: comps.id, needed_by: DAY });
  assert.deepEqual(await lists(comps.id), all(DAY, false));
});

/* ---------- What changed since ---------- */

test("a ticket says what changed for the client since it was opened, and its words stay", async () => {
  const PRICE = { section: "budget", statement: "The list price is $489,000." };
  const LIKED = { section: "properties", tag: "Liked", subject: "55 Alder Ct", statement: "Connie likes 55 Alder Ct." };
  const first = await add(user, "First meeting", "text_upload", [PRICE, LIKED, COMPS, CLEANERS]);
  const [ticket, cleaners] = tables.tasks;
  const changes = async (who: typeof user) => (await who("getTask", { task_id: ticket.id })).task.changed_since.map((c: Row) => [c.statement, c.before, c.checked]);
  assert.deepEqual(await changes(user), []);
  await user("correctFact", { fact_id: factOf(first).id, statement: "The list price is $479,000." });
  const second = await add(user, "Connie called", "text_upload", [{ section: "properties", tag: "Ruled out", subject: "55 Alder Ct", statement: "Connie ruled out 55 Alder Ct.", supersedes_id: factOf(first, 1).id }, { section: "properties", tag: "Ruled out", subject: "9 Elm St", statement: "Connie ruled out 9 Elm St." }]);
  const price = ["The list price is $479,000.", "The list price is $489,000."];
  for (const who of [user, va]) assert.deepEqual(await changes(who), [["Connie ruled out 55 Alder Ct.", LIKED.statement, false], [...price, false]]);
  // D11: once its conversation is checked, a change says so.
  await submit(second);
  assert.deepEqual((await changes(user)).map((c: Row) => c[2]), [true, false]);
  assert.equal(ticket.description, COMPS.suggested_task.description);
  // K3: the cleaners do not read the list price.
  assert.deepEqual((await user("getTask", { task_id: cleaners.id })).task.changed_since, []);
});

test("CS: a correction of the User shows on what rests on it, on a suggestion like on a request", async () => {
  const first = await add(user, "First meeting", "text_upload", [{ section: "budget", statement: "The list price is $489,000." }, COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const changes = async () => Promise.all([comps, cleaners].map(async (t) => (await user("getTask", { task_id: t.id })).task.changed_since.map((c: Row) => [c.checked, c.by_user])));
  assert.deepEqual(await changes(), [[], []]);
  await user("correctFact", { fact_id: factOf(first).id, statement: "The list price is $479,000." });
  assert.deepEqual(await changes(), [[[false, true]], []]);
  comps.status = "suggested";
  assert.deepEqual(await changes(), [[[false, true]], []]);
});

test("M1: a message of the User waits in every list of the VA until it is answered, and the User never sees that", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const words = "I need this today by 3 please.";
  const lists = async () => {
    const all = [await va("vaTasks", { agent_id: USER.id }), (await va("getProject", { project_id: PROJECT })).tasks] as Row[][];
    return all.map((list) => [comps, cleaners].map((t) => list.find((x) => x.id === t.id)?.new_message?.text ?? null));
  };
  assert.deepEqual(await lists(), Array(2).fill([null, null]));
  const { id } = await user("sendTaskMessage", { task_id: comps.id, body: words });
  assert.deepEqual(await lists(), Array(2).fill([words, null]));
  const open = async () => (await va("getTask", { task_id: comps.id })).messages.filter((m: Row) => m.is_new).map((m: Row) => m.body);
  // Opening the ticket clears nothing, however often.
  assert.deepEqual([await open(), await open(), await lists()], [[words], [words], Array(2).fill([words, null])]);
  const hers = await user("getTask", { task_id: comps.id });
  assert.ok(!("new_message" in hers.task) && hers.messages.every((m: Row) => !("is_new" in m)));
  assert.ok((await user("getProject", { project_id: PROJECT })).tasks.every((t: Row) => !("new_message" in t)));
  await assert.rejects(user("noReplyNeeded", { task_id: comps.id, message_id: id }), { status: 403 });
  // B13: a second message arrives before the VA has it on the screen.
  const second = await user("sendTaskMessage", { task_id: comps.id, body: "Skip Ballard. Send by noon." });
  await va("sendTaskMessage", { task_id: comps.id, body: "Starting on this now.", seen: id });
  assert.deepEqual(await open(), ["Skip Ballard. Send by noon."]);
  await va("noReplyNeeded", { task_id: comps.id, message_id: id });
  assert.deepEqual(await open(), ["Skip Ballard. Send by noon."]);
  await va("noReplyNeeded", { task_id: comps.id, message_id: second.id });
  assert.deepEqual([await open(), await lists()], [[], Array(2).fill([null, null])]);
});

test("M1: a new ETA, a new day and a delivery answer what was on the screen, and the same ETA answers nothing", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const open = async () => (await va("getTask", { task_id: comps.id })).messages.filter((m: Row) => m.is_new).length;
  const ask = async () => (await user("sendTaskMessage", { task_id: comps.id, body: "I need this today by 3 please." })).id;
  const eta = "2026-12-24T22:00:00.000Z";
  let seen = await ask();
  await va("setTaskEta", { task_id: comps.id, eta, seen });
  assert.equal(await open(), 0);
  seen = await ask();
  await va("setTaskEta", { task_id: comps.id, eta, seen });
  assert.equal(await open(), 1);
  await va("updateTask", { task_id: comps.id, needed_by: "2026-12-26", seen });
  assert.equal(await open(), 0);
  seen = await ask();
  await ask();
  tables.files.push({ id: randomUUID(), task_id: comps.id, kind: "deliverable", status: "draft", created_at: eta });
  await va("deliverTask", { task_id: comps.id, seen });
  // HV-6: pressed again after a lost answer. The 409 is what closes the dialog.
  await assert.rejects(va("deliverTask", { task_id: comps.id, seen }), { status: 409, message: "This ticket was already delivered." });
  // One came in a moment before the delivery.
  assert.equal(await open(), 1);
  await va("sendTaskMessage", { task_id: comps.id, body: "Noted.", seen: "not an id" });
  assert.equal(await open(), 1);
  await va("sendTaskMessage", { task_id: comps.id, body: "You have it." });
  assert.equal(await open(), 0);
});

test("va3-F1: the VA moves a promised day from the ticket or from Deal status, also long after the submit, and a message not on the screen stays new", async () => {
  await submit(await add(user, "First meeting", "text_upload", [COMPS]));
  const [event, ticket] = [tables.events[0], tables.tasks[0]];
  event.submitted_at = new Date(Date.now() - 30 * 3600000).toISOString();
  const promise = async (who: typeof va) => (await who("getProject", { project_id: PROJECT })).facts.find((f: Row) => f.id === ticket.origin_fact_id)?.follow_up_date;
  const before = (await va("getTask", { task_id: ticket.id })).task.promised;
  assert.ok(before);
  await va("setTaskEta", { task_id: ticket.id, eta: "2026-12-30T22:00:00.000Z" });
  await user("sendTaskMessage", { task_id: ticket.id, body: "Take the next day." });
  // Deal status shows no thread, so nothing there counts as read.
  await va("updateTask", { task_id: ticket.id, needed_by: "2026-12-31", seen: null });
  const shown = await va("getTask", { task_id: ticket.id });
  assert.deepEqual([shown.task.promised, await promise(va), await promise(user)], Array(3).fill("2026-12-31"));
  assert.equal(shown.messages.filter((m: Row) => m.is_new).length, 1);
  // Undo.
  await va("updateTask", { task_id: ticket.id, needed_by: before, seen: null });
  assert.deepEqual([(await va("getTask", { task_id: ticket.id })).task.promised, await promise(va), await promise(user)], Array(3).fill(before));
});

test("D8: home carries the assistant's question and its request until she answers", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const questions = async () => (await onHome()).filter((r) => r.kind === "question").map((r) => [r.id, r.text]);
  for (const t of [comps, cleaners]) await va("setTaskEta", { task_id: t.id, eta: "2026-12-24T22:00:00.000Z" });
  assert.deepEqual(await questions(), []);
  await va("sendTaskMessage", { task_id: cleaners.id, body: "Diane, should I book a $225 tank sweep or a $450 soil sample?\nThe sweep is on Monday.", ask: true });
  await va("sendTaskMessage", { task_id: comps.id, body: "How many sales do you want?", ask: true });
  await va("sendTaskMessage", { task_id: cleaners.id, body: "No rush." });
  // The one that has waited longest first.
  assert.deepEqual(await questions(), [[cleaners.id, "Should I book a $225 tank sweep or a $450 soil sample?"], [comps.id, "How many sales do you want?"]]);
  // The check-in names the request the question is on.
  const ask = async (id: string) => (await va("vaCheckin", { agent_id: USER.id })).items.find((it: Row) => it.id === id).ask;
  assert.equal(await ask(comps.id), `A question about "${comps.title}" for ${tables.projects[0].client_name}: how many sales do you want?`);
  await user("sendTaskMessage", { task_id: cleaners.id, body: "The sweep." });
  assert.deepEqual(await questions(), [[comps.id, "How many sales do you want?"]]);
  // What Paolo wrote: the explanation first, the question at the end. Home shows the sentence that asks.
  await user("sendTaskMessage", { task_id: comps.id, body: "Five." });
  await va("sendTaskMessage", { task_id: cleaners.id, body: "Northlake Tank Services closed in 2011, so there is no copy to get. A tank sweep is $225 and a soil sample is $450. Do you want me to book either one near 14 Elm St. before the listing goes live?", ask: true });
  assert.deepEqual(await questions(), [[cleaners.id, "Do you want me to book either one near 14 Elm St. before the listing goes live?"]]);
});

test("a question on home carries its request, so an ETA that misses the promised day is still said", () => onDay("2026-12-24T17:00:00Z", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const said = async () => (await onHome()).map((r) => [r.id, expectedOpen(r.request, USER.timezone)]);
  await va("setTaskEta", { task_id: comps.id, eta: "2026-12-30T18:00:00.000Z" });
  await va("sendTaskMessage", { task_id: comps.id, body: "Tulsa St only?", ask: true });
  await va("sendTaskMessage", { task_id: cleaners.id, body: "For which day?", ask: true });
  const late = { text: "Expected Wed, Dec 30, 11:00 AM. Promised for Mon, Dec 28.", late: true };
  assert.deepEqual(await said(), [[comps.id, late], [cleaners.id, null]]);
  await va("setTaskEta", { task_id: comps.id, eta: "2026-12-27T18:00:00.000Z" });
  assert.equal((await said())[0][1]?.late, false);
}));

test("a message stands on home until she opens the request, with or without an ETA, and her own reply ends it too", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const wrote = async () => (await onHome()).filter((r) => r.kind === "wrote").map((r) => [r.id, r.text]);
  const openings = () => tables.audit_log.filter((a) => a.action === "task.opened").length;
  assert.deepEqual(await wrote(), []);
  await va("sendTaskMessage", { task_id: comps.id, body: "I found two painters who are free in March.\nPrices follow." });
  assert.deepEqual(await wrote(), [[comps.id, "I found two painters who are free in March…"]]);
  // The VA's lists do not carry what is hers, and the VA who opens the ticket has not read it for her.
  assert.equal("waiting" in (await va("listProjects", { agent_id: USER.id }) as unknown as Row[])[0], false);
  await va("getTask", { task_id: comps.id });
  assert.equal((await wrote()).length, 1);
  await user("getTask", { task_id: comps.id });
  await user("getTask", { task_id: comps.id });
  assert.deepEqual([await wrote(), openings()], [[], 1]);
  // The next one is new again. The newest message first.
  await va("sendTaskMessage", { task_id: comps.id, body: "One is cheaper." });
  await va("sendTaskMessage", { task_id: cleaners.id, body: "The cleaners can come on Monday." });
  assert.deepEqual(await wrote(), [[cleaners.id, "The cleaners can come on Monday."], [comps.id, "One is cheaper."]]);
  await user("sendTaskMessage", { task_id: comps.id, body: "Take that one." });
  assert.deepEqual(await wrote(), [[cleaners.id, "The cleaners can come on Monday."]]);
  // What she said in a call and the VA wrote down is her word as well.
  await va("sendTaskMessage", { task_id: cleaners.id, body: "Monday is fine.", as_agent: true, channel: "call" });
  assert.deepEqual([await wrote(), openings()], [[], 1]);
  // Nobody can say whether she saw what was written before openings were on record.
  tables.task_messages.push({ id: randomUUID(), task_id: cleaners.id, sender_id: VA.id, sender_role: "va", body: "An old line.", created_at: "2026-12-24T23:00:00Z" });
  tables.task_messages = tables.task_messages.filter((m) => m.task_id !== cleaners.id || m.body === "An old line.");
  assert.deepEqual(await wrote(), []);
});

test("a request the assistant cancelled stands on home until she opens it once, and one she cancelled does not", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  await va("sendTaskMessage", { task_id: comps.id, body: "I cannot get these." });
  await va("cancelTask", { task_id: comps.id });
  await user("cancelTask", { task_id: cleaners.id });
  assert.deepEqual(await onHome(), [{ kind: "cancelled", id: comps.id, text: comps.title, by: "Patrick" }]);
  assert.equal((await user("getTask", { task_id: comps.id })).task.status, "cancelled");
  await user("getTask", { task_id: cleaners.id });
  assert.deepEqual(await onHome(), []);
});

test("finished work is named on home, the newest first, until she says what became of it", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  await va("sendTaskMessage", { task_id: comps.id, body: "This is what I found." });
  Object.assign(comps, { status: "delivered", delivered_at: "2026-12-28T17:00:00.000Z" });
  Object.assign(cleaners, { status: "delivered", delivered_at: "2026-12-29T17:00:00.000Z" });
  assert.deepEqual(await onHome(), [cleaners, comps].map((t) => ({ kind: "ready", id: t.id, text: t.title })));
  await user("getTask", { task_id: comps.id });
  await user("setTaskFeedback", { task_id: comps.id, feedback: "used_as_is" });
  assert.deepEqual((await onHome()).map((r) => r.id), [cleaners.id]);
});

test("a note with a question is a question on home, and only the other ones are to confirm", async () => {
  const event = await add(user, "First meeting", "text_upload", [{ section: "questions", statement: "Has Connie been pre-approved for a loan?" }, { section: "budget", statement: "Connie can go up to $785,000." }, { section: "budget", statement: "Connie pays cash." }]);
  const [open, price, cash] = [/pre-approved/, /785,000/, /cash/].map((words) => tables.facts.find((f) => words.test(f.statement)) as Row);
  for (const f of [open, price, cash]) await va("setVerdict", { fact_id: f.id, verdict: "insufficient" });
  const home = async () => (await user("listProjects", {}) as unknown as Row[])[0];
  assert.deepEqual([(await home()).waiting, (await home()).to_confirm], [[], 0]);
  await va("submitEvent", { event_id: event, checks: CHECKS });
  assert.deepEqual([(await home()).waiting, (await home()).to_confirm], [[{ kind: "note", id: open.id, text: open.statement, by: "Patrick" }], 2]);
  await va("setQuestion", { fact_id: price.id, question: "Is that before closing costs?" });
  assert.deepEqual([(await home()).waiting.find((r: Row) => r.id === price.id)?.text, (await home()).to_confirm], ["Is that before closing costs?", 1]);
  await user("answerFact", { fact_id: open.id, answer: "answer", words: "Not yet." });
  await user("answerFact", { fact_id: cash.id, answer: "yes" });
  assert.deepEqual([(await home()).waiting.map((r: Row) => r.id), (await home()).to_confirm], [[price.id], 0]);
});

// The days are written out, so the day of this test stands still.
stillDay("va12s-3: a promise due before Monday has its conversation checked by Sunday, on Today, in the queue and with its ticket", async () => {
  const words = "Diane will email Connie the carpenter's name before Monday, December 28.";
  const open = async (over: Row = {}) => {
    clean();
    const id = await add(user, "Texts", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: words, follow_up_date: "2026-12-28", suggested_task: { title: "Look up the carpenter", description: "Name and number.", category: "Research" }, ...over }]);
    Object.assign(tables.events.find((e) => e.id === id) as Row, { created_at: "2026-12-26T17:00:00Z", due_at: "2026-12-28T16:00:00Z" });
    const queue = (await va("vaQueue", { agent_id: USER.id })).events.find((e: Row) => e.id === id);
    return [queue.verify_by.reason?.slice(0, 13), queue.early?.day ?? null];
  };
  assert.deepEqual(await open(), ["Has a promise", "2026-12-27"]);
  // Without a ticket, the note says the same.
  assert.deepEqual(await open({ suggested_task: null }), ["Has a promise", "2026-12-27"]);
  // Due on Monday itself, as is the check.
  assert.deepEqual(await open({ statement: words.replace("before", "by") }), [undefined, null]);
  // With another day by hand the queue goes by what the ticket says: a promise "before" stays one.
  await open();
  for (const [needed_by, day] of [["2026-12-29", null], ["2026-12-27", "2026-12-26"]]) {
    await user("updateTask", { task_id: tables.tasks[0].id, needed_by });
    const [t] = (await va("getProject", { project_id: PROJECT })).tasks;
    assert.deepEqual([t.promised, t.day_kind], [needed_by, "before"]);
    assert.equal((await va("vaQueue", { agent_id: USER.id })).events[0].early?.day ?? null, day);
  }
});

test("rule 5: the queue goes by the day of the ticket, not by the one its note arrived with", async () => {
  const { datedWork } = await import("@/lib/server/worklist");
  const none = async () => new Set<string>();
  // The database joins the conversation and the tickets. Here the row has them written out.
  const note = (id: string, status: string) => ({ id, event_id: id, section: "next_steps", tag: "User", verdict: "pending", supersedes_id: null, follow_up_date: "2026-12-25", "events.agent_id": USER.id, "events.status": "ready", tasks: [{ id: `ticket-${id}`, status }] });
  tables.facts.push(note("moved", "received"), note("removed", "received"), note("kept", "in_progress"), note("done", "delivered"));
  const set = (id: string, needed_by: string | null) => ({ id: randomUUID(), action: "task.needed_by", object_id: `ticket-${id}`, at: "2026-12-24T10:00:00Z", detail: { needed_by } });
  tables.audit_log.push(set("moved", "2027-01-08"), set("removed", null));
  // A newer note has replaced it, in whatever conversation that one is.
  assert.deepEqual([...(await datedWork([USER.id], async () => new Set(["moved"]))).keys()], ["kept"]);
  assert.deepEqual([...(await datedWork([USER.id], none))].map(([id, [w]]) => [id, w.day]), [["moved", "2027-01-08"], ["kept", "2026-12-25"]]);
});

/* ---------- Still needed ---------- */

test("the User says that she still needs it, once, and every list drops the doubt", async () => {
  const { cleaners } = await connie();
  assert.equal(cleaners.status, "received");
  await assert.rejects(va("keepTask", { task_id: cleaners.id }), { status: 403 });
  assert.equal((await user("keepTask", { task_id: cleaners.id })).maybe_dropped, null);
  await user("keepTask", { task_id: cleaners.id });
  assert.deepEqual(threadOf(cleaners).slice(-2), ['"Connie called" may have changed this. Check it first.', "Diane still needs this."]);
  assert.equal((await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === cleaners.id)?.maybe_dropped, null);
  await user("cancelTask", { task_id: cleaners.id });
  await assert.rejects(user("keepTask", { task_id: cleaners.id }), { status: 409 });
});

/* ---------- The check-in, and what became of a promise ---------- */

test("a promise or a request on the client page says when its work was delivered", async () => {
  const event = await add(user, "First meeting", "text_upload", [COMPS, { section: "budget", statement: "The list price is $489,000." }]);
  const facts = async () => Object.fromEntries((await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => [f.section, f.work_delivered_at]));
  assert.deepEqual(await facts(), { next_steps: null, budget: undefined });
  Object.assign(tables.tasks[0], { status: "delivered", delivered_at: "2026-12-28T17:00:00.000Z" });
  assert.equal((await facts()).next_steps, "2026-12-28T17:00:00.000Z");
  await submit(event);
  assert.equal((await facts()).next_steps, "2026-12-28T17:00:00.000Z");
  // Sent back for changes it is open again.
  tables.tasks[0].status = "in_progress";
  assert.equal((await facts()).next_steps, null);
});

test("a note added without a title is not called by its first sentence", async () => {
  await add(user, "Diane: some words that are long enough to be read", "note", []);
  assert.equal(tables.events[0].title, "Note about Connie Alvarado");
  assert.match(asked.system, /The summary of a note by the assistant never names the assistant/);
  // K6: the next ones can be told apart, and one that was sent twice is still one.
  const more = async (text: string) => (await user("createEvent", { project_id: PROJECT, source: "note", event_type: "note", text, occurred_at: "2026-12-24T06:46:00-07:00" })).title;
  assert.deepEqual([await more("A second note about the yard."), await more("A second note about the yard."), await more("A third note about the roof.")], ["Note about Connie Alvarado, Dec 24", "Note about Connie Alvarado, Dec 24", "Note about Connie Alvarado, Dec 24, 6:46 AM"]);
  assert.equal(tables.events.length, 3);
});

/* ---------- DATES-7 A: one function decides what a ticket hangs on ---------- */

const promised = (words: string, day: string | null, over: Row = {}) => ({ ...COMPS, statement: `Diane will send the comps ${words}.`, follow_up_date: day, ...over });
const says = (title: string, words: string) => `After "${title}": Diane will send the comps ${words}.`;
const [DEC25, DEC30, JAN4] = [["by Friday, December 25", "2026-12-25"], ["by Wednesday, December 30", "2026-12-30"], ["by Monday, January 4", "2027-01-04"]] as [string, string][];
const top = (ticket: Row) => ticket.description.split("\n")[0];
const TASK_TEXT = COMPS.suggested_task.description;
/** One promise, moved from one conversation to the next. */
async function moves(count: number, over: Row = {}) {
  const events = [await add(user, "First meeting", "text_upload", [promised(...DEC25)])];
  const ticket = tables.tasks[0];
  for (const [title, moved] of ([["Connie called", DEC30], ["Ray called", JAN4]] as [string, [string, string]][]).slice(0, count - 1)) events.push(await add(user, title, "text_upload", [promised(...moved, { supersedes_id: factOf(events.at(-1) as string).id, suggested_task: undefined, ...over })]));
  assert.equal(tables.tasks.length, 1);
  return { events, ticket, notes: events.map((e) => factOf(e)) };
}
/** The day on the four lists, and what the client page and Verify of these conversations say. */
async function days(ticket: Row, ...events: string[]) {
  const page = await user("getProject", { project_id: PROJECT });
  const shown = [...page.facts, ...page.needsInput].filter((f: Row) => f.section === "next_steps").map((f: Row) => f.follow_up_date);
  const verify = [];
  for (const e of events) verify.push((await va("getEvent", { event_id: e })).facts[0].follow_up_date);
  return Array.from(new Set([...(await lists(ticket.id)).map((x) => x[0]), ...shown, ...verify]));
}
const state = (ticket: Row) => [ticket.origin_fact_id, ticket.title, ticket.description, ticket.status];

test("A1: the User says that the newer promise is not true, and Undo brings it back", async () => {
  const { events: [first, second], ticket, notes: [old, note] } = await moves(2);
  await submit(first);
  await va("setVerdict", { fact_id: note.id, verdict: "insufficient" });
  // The AI had ticked the old promise. A note nobody has confirmed closes nothing yet.
  tables.events[1].settles = [old.id];
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.equal(old.resolved_at, null);
  const before = state(ticket);
  await user("answerFact", { fact_id: note.id, answer: "no" });
  assert.deepEqual([state(ticket), await days(ticket, first)], [[old.id, COMPS.suggested_task.title, TASK_TEXT, "received"], ["2026-12-25"]]);
  assert.equal(threadOf(ticket).at(-1), 'Diane said that "Connie called" is not right about this. The request has not changed.');
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  assert.deepEqual([state(ticket), top(ticket), await days(ticket, first, second)], [before, says("Connie called", DEC30[0]), ["2026-12-30"]]);
  // Yes closes the old one.
  await user("answerFact", { fact_id: note.id, answer: "yes" });
  assert.ok(old.resolved_at);
});

test("A1 and rule 6: a promise that replaced nothing is withdrawn however it falls, and Undo opens it again", async () => {
  const one = await moves(1);
  await va("setVerdict", { fact_id: one.notes[0].id, verdict: "insufficient" });
  await va("submitEvent", { event_id: one.events[0], checks: CHECKS });
  const before = state(one.ticket);
  await user("answerFact", { fact_id: one.notes[0].id, answer: "no" });
  assert.deepEqual([one.ticket.status, threadOf(one.ticket).at(-1)], ["cancelled", "Diane cancelled this. It was not promised."]);
  await user("answerFact", { fact_id: one.notes[0].id, answer: "undo" });
  assert.deepEqual([state(one.ticket), await days(one.ticket)], [before, ["2026-12-25"]]);
  for (const way of ["submit", "delete"]) {
    clean();
    const { events: [event], ticket, notes: [note] } = await moves(1);
    if (way === "submit") await submit(event, [note.id]);
    else await va("deleteEvent", { event_id: event });
    assert.deepEqual([ticket.status, threadOf(ticket).at(-1)], ["cancelled", way === "delete" ? 'Patrick deleted "First meeting".' : "Patrick cancelled this. It was not promised."], way);
    if (way === "delete") continue;
    // The submit is taken back, and so is what it called off.
    await va("reopenEvent", { event_id: event });
    assert.equal(ticket.status, "received");
    await va("setVerdict", { fact_id: note.id, verdict: "pending" });
    assert.deepEqual(await days(ticket, event), ["2026-12-25"]);
  }
});

test("B1: a note left for the User is still replaced by a newer conversation, on the same ticket", async () => {
  const [note, ticket] = [async (e: string) => { await va("setVerdict", { fact_id: factOf(e).id, verdict: "insufficient" }); await va("submitEvent", { event_id: e, checks: CHECKS }); }, () => tables.tasks[0]];
  const first = await add(user, "First meeting", "text_upload", [promised(...DEC25)]);
  await note(first);
  const again = { suggested_task: undefined };
  const second = await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: factOf(first).id, ...again })]);
  assert.match(asked.user, /by Friday, December 25/);
  assert.deepEqual([tables.tasks.length, ticket().origin_fact_id, await days(ticket())], [1, factOf(second).id, ["2026-12-30"]]);
  // Yes to the older note opens nothing beside it and moves nothing back.
  await user("answerFact", { fact_id: factOf(first).id, answer: "yes" });
  assert.deepEqual([tables.tasks.length, ticket().status, await days(ticket())], [1, "received", ["2026-12-30"]]);
  await submit(second);
  assert.deepEqual([tables.tasks.length, ticket().status, !!factOf(first).resolved_at], [1, "received", true]);

  // Three notes, the second one left for her. The third is checked, and both before it are closed.
  clean();
  const one = await add(user, "First meeting", "text_upload", [promised(...DEC25)]);
  await submit(one);
  const two = await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: factOf(one).id, ...again })]);
  await note(two);
  const three = await add(user, "Ray called", "text_upload", [promised(...JAN4, { supersedes_id: factOf(two).id, ...again })]);
  assert.deepEqual([tables.tasks.length, await days(ticket())], [1, ["2027-01-04"]]);
  await submit(three);
  assert.deepEqual([tables.tasks.length, ticket().status, !!factOf(one).resolved_at, !!factOf(two).resolved_at], [1, "received", true, true]);
  // A fourth one is offered the third only.
  await add(user, "Tom called", "text_upload", []);
  assert.doesNotMatch(asked.user, /December (25|30)\./);
  assert.match(asked.user, /by Monday, January 4/);
});

test("B1: a waiting note the model only calls settled can be ticked by the VA, and closes with it", async () => {
  const first = await add(user, "First meeting", "text_upload", [promised(...DEC25)]);
  await va("setVerdict", { fact_id: factOf(first).id, verdict: "insufficient" });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  const second = await add(user, "Connie called", "text_upload", [], [factOf(first).id]);
  assert.deepEqual((await va("getEvent", { event_id: second })).openItems.map((i: Row) => i.id), [factOf(first).id]);
  await submit(second);
  assert.deepEqual([!!factOf(first).resolved_at, tables.tasks.map((t) => t.status)], [true, ["cancelled"]]);
});

const AMOUNT = { section: "budget", tag: null, subject: null, statement: "Connie might stretch to $900,000 if the Fremont house sells well." };
const AGREED = { ...AMOUNT, statement: "Connie's budget is $900,000." };
const offeredOn = async (event: string) => (await va("getEvent", { event_id: event })).openItems.map((i: Row) => i.id);

test("ev-ev4: an older note of a section this conversation speaks of can be ticked, and is back after Reopen", async () => {
  const first = await add(user, "First meeting", "text_upload", [AMOUNT, { ...AMOUNT, section: "decisions", statement: "Connie lists the house in May." }]);
  await submit(first);
  const old = factOf(first);
  const second = await add(user, "Connie called", "text_upload", [AGREED]);
  // Offered, not ticked by itself. The decision is of no section that this conversation speaks of.
  assert.deepEqual([await offeredOn(second), (await va("getEvent", { event_id: second })).event.settles], [[old.id], []]);
  await va("updateEventMeta", { event_id: second, settles: [old.id] });
  await submit(second);
  const seen = async () => (await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement);
  assert.ok(old.resolved_at);
  assert.deepEqual([(await seen()).includes(AMOUNT.statement), (await seen()).includes(AGREED.statement), await offeredOn(second)], [false, true, [old.id]]);
  await va("reopenEvent", { event_id: second });
  await va("updateEventMeta", { event_id: second, settles: [] });
  assert.deepEqual([old.resolved_at, await offeredOn(second)], [null, [old.id]]);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([old.resolved_at, (await seen()).includes(AMOUNT.statement)], [null, true]);
});

test("ev-ev4: what a note replaces is not offered, a later conversation is not earlier, and 20 is the most", async () => {
  const first = await add(user, "First meeting", "text_upload", [AMOUNT]);
  await submit(first);
  const second = await add(user, "Connie called", "text_upload", [{ ...AGREED, supersedes_id: factOf(first).id, change_type: "changed" }]);
  assert.deepEqual([await offeredOn(second), (await va("getEvent", { event_id: second })).event.settles], [[], []]);
  // The note that would replace it is thrown out: then the VA can still say that the old one is over.
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "declined" });
  assert.deepEqual(await offeredOn(second), [factOf(first).id]);

  clean();
  const early = await add(user, "First meeting", "text_upload", [AGREED]);
  const late = await add(user, "Connie called", "text_upload", [AMOUNT]);
  Object.assign(tables.events.find((e) => e.id === late) as Row, { occurred_at: "2026-12-24T20:00:00-07:00" });
  // A note nobody has checked is no older note yet, and one from a later day is no earlier one.
  assert.deepEqual(await offeredOn(late), []);
  await submit(early);
  await submit(late);
  assert.deepEqual([await offeredOn(late), await offeredOn(early)], [[factOf(early).id], []]);

  clean();
  const many = await add(user, "First meeting", "text_upload", [AMOUNT]);
  await submit(many);
  for (let i = 1; i <= 24; i += 1) tables.facts.push({ ...factOf(many), id: `00000000-0000-4000-8000-0000000009${String(i).padStart(2, "0")}`, statement: `Connie's budget is $${800 + i},000.`, created_at: new Date(Date.parse("2026-12-24T00:00:00Z") + i * 60000).toISOString() });
  Object.assign(factOf(many), { created_at: "2026-12-23T00:00:00.000Z" });
  const next = await add(user, "Connie called", "text_upload", [AGREED]);
  const shown = (await va("getEvent", { event_id: next })).openItems.map((i: Row) => i.statement);
  assert.deepEqual([shown.length, shown[0], shown.at(-1)], [20, "Connie's budget is $824,000.", "Connie's budget is $805,000."]);
  // One that is ticked stays on the list, however old it is.
  Object.assign(tables.events.find((e) => e.id === next) as Row, { settles: [factOf(many).id] });
  assert.ok((await offeredOn(next)).includes(factOf(many).id));
});

test("HV-9: a summary that another VA has just written is not written over unseen", async () => {
  const id = await add(user, "First meeting", "text_upload", [AMOUNT]);
  const event = tables.events.find((e) => e.id === id) as Row;
  const save = (summary: string, from_summary?: string) => va("updateEventMeta", { event_id: id, summary, ...(from_summary === undefined ? {} : { from_summary }) });
  await save("Connie has a lender.", "A summary.");
  await assert.rejects(save("Connie wants two bedrooms.", "A summary."), { status: 409 });
  assert.equal(event.summary, "Connie has a lender.");
  // The same words once more are a press whose answer was lost.
  await save("Connie has a lender.", "A summary.");
  // Seen now, so it is written on purpose. An empty one counts like any other.
  await save("", "Connie has a lender.");
  assert.equal(event.summary, null);
  await assert.rejects(save("Connie wants two bedrooms.", "Connie has a lender."), { status: 409 });
  await save("Connie wants two bedrooms.", "");
  // A page from before this sends no such words.
  await save("Connie has a lender.");
  assert.equal(event.summary, "Connie has a lender.");
});

test("B11: a note that stands again has its ticket back", async () => {
  // a: "Not true", and the VA reopens the conversation and approves the note.
  const a = await moves(1);
  const [event, note] = [a.events[0], a.notes[0]];
  const refuse = async () => {
    await va("setVerdict", { fact_id: note.id, verdict: "insufficient" });
    await va("submitEvent", { event_id: event, checks: CHECKS });
    await user("answerFact", { fact_id: note.id, answer: "no" });
    assert.equal(a.ticket.status, "cancelled");
    await va("reopenEvent", { event_id: event });
    // Nothing stands yet.
    assert.equal(a.ticket.status, "cancelled");
  };
  await refuse();
  await va("setVerdict", { fact_id: note.id, verdict: "approved" });
  assert.deepEqual([a.ticket.status, threadOf(a.ticket).at(-1)], ["received", 'Patrick is checking "First meeting" again. This request is open again.']);
  await va("submitEvent", { event_id: event, checks: CHECKS });
  assert.deepEqual([tables.tasks.length, a.ticket.status, await days(a.ticket)], [1, "received", ["2026-12-25"]]);
  // A ticket she cancelled herself stays cancelled, whatever happens to the note.
  await va("reopenEvent", { event_id: event });
  await user("cancelTask", { task_id: a.ticket.id });
  await va("setVerdict", { fact_id: note.id, verdict: "declined" });
  await va("setVerdict", { fact_id: note.id, verdict: "pending" });
  assert.equal(a.ticket.status, "cancelled");

  // b: the first note is declined, the second conversation deleted, and then the decline is taken back.
  clean();
  const b = await moves(2);
  await va("setVerdict", { fact_id: b.notes[0].id, verdict: "declined" });
  await va("deleteEvent", { event_id: b.events[1] });
  assert.equal(b.ticket.status, "cancelled");
  await va("setVerdict", { fact_id: b.notes[0].id, verdict: "pending" });
  assert.deepEqual([state(b.ticket), await days(b.ticket, b.events[0])], [[b.notes[0].id, COMPS.suggested_task.title, TASK_TEXT, "received"], ["2026-12-25"]]);
  await submit(b.events[0]);
  assert.deepEqual([tables.tasks.length, b.ticket.status], [1, "received"]);

  // A suggestion comes back as one, and one she dismissed does not.
  clean();
  const c = await moves(1);
  c.ticket.status = "suggested";
  await submit(c.events[0], [c.notes[0].id]);
  assert.equal(c.ticket.status, "dismissed");
  // As after "Not true": the reopen itself brings nothing back.
  tables.audit_log = tables.audit_log.filter((r) => r.action !== "event.submit");
  await va("reopenEvent", { event_id: c.events[0] });
  await va("setVerdict", { fact_id: c.notes[0].id, verdict: "approved" });
  assert.equal(c.ticket.status, "suggested");
  await user("dismissTask", { task_id: c.ticket.id });
  await va("setVerdict", { fact_id: c.notes[0].id, verdict: "declined" });
  await va("setVerdict", { fact_id: c.notes[0].id, verdict: "approved" });
  assert.equal(c.ticket.status, "dismissed");
});

/* ---------- A conversation added to the wrong client ---------- */

const GIL = randomUUID();
const gil = () => { if (!tables.projects.some((r) => r.id === GIL)) tables.projects.push({ id: GIL, agent_id: USER.id, client_name: "Gil Navarro", deal_type: "buyer", area: "Laurelhurst", budget: null, archived_at: null, created_at: "2026-12-02T00:00:00Z" }); };
const eventOf = (id: string) => tables.events.find((e) => e.id === id) as Row;
/** Moves a conversation and waits until it has been read on its new client. facts is what the model makes of it there. */
async function move(who: typeof user, event: string, to: Row, facts: Row[] = []) {
  answer = { summary: "Read again.", settles: [], speakers: {}, facts: facts.map((f) => ({ lines: [1], confidence: 0.9, change_type: "new", ...f })) };
  const reads = () => tables.audit_log.filter((a) => a.action === "event.extract" && a.object_id === event).length;
  const before = reads();
  const moved = await who("moveEvent", { event_id: event, ...to });
  for (let i = 0; i < 200 && reads() === before; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(reads(), before + 1);
  return moved;
}
const snapshot = () => JSON.stringify([tables.events, tables.facts, tables.tasks, tables.projects, tables.task_messages]);

test("move: a conversation is read again under the right client, and nothing of it stays on the wrong one", async () => {
  gil();
  const event = await add(user, "Texts with Connie Alvarado", "text_upload", [COMPS, CLEANERS]);
  tables.task_drafts.push({ task_id: tables.tasks[0].id, status: "ready", edited_at: null });
  Object.assign(eventOf(event), { checks: { pii: true }, speaker_map: { A: "Connie" } });
  const old = [...tables.facts, ...tables.tasks].map((r) => r.id);
  assert.deepEqual(await move(user, event, { project_id: GIL }, [CLEANERS]), { project_id: GIL, client_name: "Gil Navarro" });
  // The model had the facts of the right client beside it, and the title the app made names him.
  assert.match(asked.user, /^Client: Gil Navarro/m);
  assert.doesNotMatch(asked.user, /Connie/);
  const row = eventOf(event);
  assert.deepEqual([row.project_id, row.title, row.status, row.summary, row.checks, row.speaker_map], [GIL, "Texts with Gil Navarro", "ready", "Read again.", {}, {}]);
  assert.ok([...tables.facts, ...tables.tasks].every((r) => r.project_id === GIL && !old.includes(r.id)));
  const [connies, gils] = [await user("getProject", { project_id: PROJECT }), await user("getProject", { project_id: GIL })];
  assert.deepEqual([connies.events.length, connies.facts.length, connies.tasks.length], [0, 0, 0]);
  assert.deepEqual([gils.events.map((e: Row) => [e.id, e.by_user]), gils.facts.length, gils.tasks.map((t: Row) => t.title)], [[[event, true]], 1, [CLEANERS.suggested_task.title]]);
  const log = tables.audit_log.filter((a) => a.action === "event.move");
  assert.deepEqual(log.map((a) => [a.actor_id, a.object_id, { ...a.detail, gone: [...a.detail.gone].sort() }]), [[USER.id, event, { agent_id: USER.id, from: PROJECT, to: GIL, title: "Texts with Connie Alvarado", gone: [...old].sort() }]]);
});

test("move: to a new client by name, and only to another client of the same User. A past one comes back", async () => {
  gil();
  const event = await add(va, "Saturday call", "text_upload", [COMPS]);
  const elsewhere = randomUUID();
  tables.projects.push({ id: elsewhere, agent_id: randomUUID(), client_name: "Not hers", archived_at: null });
  const before = snapshot();
  await assert.rejects(user("moveEvent", { event_id: event, project_id: elsewhere }), { message: "This is not on your list.", status: 403 });
  await assert.rejects(user("moveEvent", { event_id: event, project_id: PROJECT }), { message: "Choose another client." });
  await assert.rejects(user("moveEvent", { event_id: event }), { status: 400 });
  // The VA serves both Users, and still a client of one never takes a conversation of the other.
  tables.assignments.push({ agent_id: tables.projects.at(-1)?.agent_id, va_id: VA.id });
  await assert.rejects(va("moveEvent", { event_id: event, project_id: elsewhere }), { message: "Choose another client." });
  assert.equal(snapshot(), before);
  const moved = await move(va, event, { client_name: "Ona Reyes" }, [COMPS]);
  const made = tables.projects.at(-1) as Row;
  assert.deepEqual([made.client_name, made.agent_id, moved.project_id, eventOf(event).project_id, eventOf(event).title], ["Ona Reyes", USER.id, made.id, made.id, "Saturday call"]);
  assert.deepEqual(tables.tasks.map((t) => t.project_id), [made.id]);
  tables.projects[1].archived_at = "2026-12-20T00:00:00Z";
  await move(va, event, { project_id: GIL }, [COMPS]);
  assert.deepEqual([eventOf(event).project_id, tables.projects[1].archived_at], [GIL, null]);
});

test("rs-9, ru-6 and rv-5: move and delete are refused with the true reason, for the User and the VA, and nothing changes", async () => {
  const [started, messages, files, delivered] = ["started", "messages", "files", "delivered"];
  const says: Record<string, (way: string) => string> = {
    [started]: (way) => `Work on "Pull comps for the Ivanhoe house" has started. ${way}`,
    [messages]: () => 'There are messages on "Pull comps for the Ivanhoe house". Cancel that request first.',
    [files]: () => 'There are files on "Pull comps for the Ivanhoe house". Cancel that request first.',
    [delivered]: () => '"Pull comps for the Ivanhoe house" was delivered from this conversation, so it stays here.',
  };
  const begun: [string, (t: Row) => unknown, string?][] = [
    ["in progress", (t) => Object.assign(t, { status: "in_progress" })],
    ["waiting", (t) => Object.assign(t, { status: "waiting" })],
    ["delivered", (t) => Object.assign(t, { status: "delivered" }), delivered],
    ["an ETA", (t) => Object.assign(t, { eta: "2026-12-28T17:00:00Z" })],
    ["logged time", (t) => Object.assign(t, { logged_ms: 1000 })],
    ["an edited draft", (t) => tables.task_drafts.push({ task_id: t.id, status: "ready", edited_at: "2026-12-24T17:00:00Z" })],
    ["work of the VA", (t) => tables.files.push({ id: randomUUID(), task_id: t.id, kind: "deliverable" })],
    ["a file", (t) => tables.files.push({ id: randomUUID(), task_id: t.id, kind: "attachment" }), files],
    ["a message", (t) => user("sendTaskMessage", { task_id: t.id, body: "Any news?" }), messages],
    ["a question", (t) => va("sendTaskMessage", { task_id: t.id, body: "Which three?", ask: true }), messages],
    ["a message on work that began", (t) => (Object.assign(t, { eta: "2026-12-28T17:00:00Z" }), user("sendTaskMessage", { task_id: t.id, body: "Any news?" }))],
  ];
  for (const [what, act, reason = started] of begun) {
    clean();
    gil();
    const event = await add(user, "First meeting", "text_upload", [COMPS]);
    await act(tables.tasks[0]);
    const before = snapshot();
    const why = (way: string) => ({ status: 409, message: says[reason](way) });
    const [hers, theirs] = [why("Ask Patrick to cancel it first."), why("Cancel the ticket first.")];
    await assert.rejects(user("moveEvent", { event_id: event, project_id: GIL }), hers, what);
    await assert.rejects(va("moveEvent", { event_id: event, client_name: "Ona Reyes" }), theirs, what);
    // Finished work does not hold a delete by the VA, so she is told to ask for it.
    const done = reason === delivered;
    await assert.rejects(user("deleteEvent", { event_id: event }), done ? { status: 409, message: '"Pull comps for the Ivanhoe house" was delivered from this conversation. Ask Patrick to delete it.' } : hers, what);
    if (done) assert.deepEqual(await va("deleteRefused", { event_id: event }), { why: null });
    else await assert.rejects(va("deleteEvent", { event_id: event }), theirs, what);
    assert.equal(snapshot(), before, what);
  }
  // A User nobody is assigned to.
  tables.assignments = [];
  await assert.rejects(user("deleteEvent", { event_id: tables.events[0].id }), { message: says[started]("Ask Notique to cancel it first.") });
  // Once she cancels that request, the conversation can go. What was written there goes with it.
  await user("cancelTask", { task_id: tables.tasks[0].id });
  const [kept] = tables.tasks;
  await move(user, tables.events[0].id, { project_id: GIL });
  assert.deepEqual(tables.tasks.map((t) => [t.id, t.project_id, t.status]), [[kept.id, GIL, "cancelled"]]);
});

test("move: a submitted conversation somebody else added is the VA's to move, and what its submit did is taken back", async () => {
  gil();
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  await submit(first);
  const [comps, cleaners] = tables.tasks;
  // It answers one promise and drops the other.
  const second = await add(user, "Gil called", "text_upload", [{ ...NEW_COMPS, supersedes_id: factOf(first).id }], [factOf(first).id, factOf(first, 1).id]);
  await submit(second);
  assert.deepEqual([comps.origin_fact_id, cleaners.status, !!factOf(first).resolved_at], [factOf(second).id, "cancelled", true]);
  Object.assign(eventOf(second), { submitted_at: "2026-11-01T00:00:00Z", due_at: "2026-11-02T17:00:00Z" });
  eventOf(second).created_by = VA.id;
  const before = snapshot();
  await assert.rejects(user("moveEvent", { event_id: second, project_id: GIL }), { status: 403, message: "Ask Patrick to move it." });
  await assert.rejects(user("deleteEvent", { event_id: second }), { status: 403, message: "Ask Patrick to delete it." });
  await assert.rejects(va("moveEvent", { event_id: first, project_id: GIL }), { message: '"Gil called" changed a note from this conversation. This conversation can be deleted here and added again to the right client.' });
  assert.equal(snapshot(), before);
  await move(va, second, { project_id: GIL }, [NEW_COMPS]);
  assert.deepEqual([comps.origin_fact_id, comps.description, comps.project_id, cleaners.status], [factOf(first).id, COMPS.suggested_task.description, PROJECT, "received"]);
  assert.deepEqual([factOf(first).resolved_at, factOf(first, 1).resolved_at], [null, null]);
  assert.deepEqual(threadOf(cleaners).at(-1), 'Patrick moved "Gil called" to another client. The request has not changed.');
  const row = eventOf(second);
  assert.deepEqual([row.project_id, row.status, row.submitted_at, row.submitted_by, row.due_at > "2026-12"], [GIL, "ready", null, null, true]);
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).tasks.map((t: Row) => [t.id, t.maybe_dropped]).sort(), [[comps.id, null], [cleaners.id, null]].sort());
});

test("move: a promise a later conversation made anew stays there with its ticket", async () => {
  gil();
  const { events: [first, second], ticket, notes: [, note] } = await moves(2);
  await move(user, first, { project_id: GIL }, [promised(...DEC25)]);
  assert.deepEqual([ticket.project_id, ticket.origin_fact_id, ticket.origin_event_id, ticket.status, note.supersedes_id], [PROJECT, note.id, second, "received", null]);
  assert.deepEqual(tables.tasks.map((t) => t.project_id), [PROJECT, GIL]);
  // The User cannot reopen, so she reads whom to ask.
  await submit(second);
  await add(user, "Ray called", "text_upload", [promised(...JAN4, { supersedes_id: note.id, suggested_task: undefined })]);
  eventOf(second).status = "ready";
  tables.events.at(-1)!.status = "submitted";
  await assert.rejects(user("moveEvent", { event_id: second, project_id: GIL }), { message: '"Ray called" changed a note from this conversation. Ask Patrick to move it.' });
});

const TALK = "Connie: some words that are long enough to be read";
const [DEC10, DEC21, DEC23, DEC26] = ["10", "21", "23", "26"].map((d) => `2026-12-${d}T11:00:00-07:00`);
const budget = (amount: string, old?: Row, was?: string): Row => ({ section: "budget", tag: "Budget", statement: `Connie's budget is ${amount}.`, ...(old ? { supersedes_id: old.id, change_type: "changed", changed_from: was ?? null } : {}) });
const readsNow = async (who = user) => (await who("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement);

for (const order of ["the newer is submitted first", "the older is submitted first", "the newer was submitted before the older came", "nothing is submitted"]) {
  test(`hm3-1: what was said later stands when an older conversation is read after it, ${order}`, async () => {
    const newer = await add(user, "Saturday", "text_upload", [budget("$550,000")], [], TALK, DEC26);
    const b = factOf(newer);
    if (order.startsWith("the newer was")) await submit(newer);
    const older = await add(user, "Monday", "text_upload", [budget("$500,000", b, "$550,000")], [b.id], TALK, DEC21);
    const a = factOf(older);
    assert.deepEqual([a.supersedes_id, a.change_type, a.changed_from, b.supersedes_id], [null, "new", null, a.id]);
    assert.deepEqual(tables.events.find((e) => e.id === older)?.settles ?? [], []);
    assert.deepEqual([await readsNow(), await readsNow(va)], [["Connie's budget is $550,000."], order.startsWith("the newer was") ? ["Connie's budget is $550,000."] : []]);
    if (order.startsWith("nothing")) return;
    if (order.startsWith("the older")) await submit(older);
    if (!order.startsWith("the newer was")) await submit(newer);
    assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
    if (!order.startsWith("the older")) await submit(older);
    assert.deepEqual([await readsNow(), await readsNow(va)], [["Connie's budget is $550,000."], ["Connie's budget is $550,000."]]);
    assert.equal(tables.events.find((e) => e.id === newer)?.status, "submitted");
    // The one that says the newer amount is opened again, and then gone: the older one stands.
    await va("reopenEvent", { event_id: newer });
    assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
    await va("deleteEvent", { event_id: newer });
    assert.deepEqual(await readsNow(), ["Connie's budget is $500,000."]);
  });
}

test("hm3-1: an older conversation takes its place between the two it lies between, whoever falls", async () => {
  const first = await add(user, "First", "text_upload", [budget("$480,000")], [], TALK, DEC10);
  await submit(first);
  const last = await add(user, "Last", "text_upload", [budget("$550,000", factOf(first), "$480,000")], [], TALK, DEC26);
  const two = await add(user, "Two of one day", "text_upload", [budget("$500,000", factOf(last), "$550,000"), { ...budget("$510,000", factOf(last), "$550,000"), statement: "Connie's budget is $510,000 at the most." }], [], TALK, DEC21);
  const between = await add(user, "Between", "text_upload", [budget("$530,000", factOf(last), "$550,000")], [], TALK, DEC23);
  const chain: string[] = [];
  for (let id = factOf(last).id; id; id = tables.facts.find((f) => f.id === id)?.supersedes_id) chain.push(tables.facts.find((f) => f.id === id)?.statement);
  assert.deepEqual(chain.map((x) => /\d+/.exec(x)?.[0]), ["550", "530", "510", "500", "480"]);
  assert.equal(factOf(last).changed_from, "$480,000");
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  // The VA throws the ones between out: what they replaced does not come back beside the newest.
  for (const f of [factOf(two), factOf(two, 1), factOf(between)]) await va("setVerdict", { fact_id: f.id, verdict: "declined" });
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  for (const e of [two, between]) await va("submitEvent", { event_id: e, checks: CHECKS });
  await submit(last);
  assert.deepEqual([await readsNow(), !!factOf(first).resolved_at], [["Connie's budget is $550,000."], true]);
});

test("hm3-1: the middle one of three that is opened again brings the first one not back beside the last", async () => {
  const first = await add(user, "First", "text_upload", [budget("$480,000")], [], TALK, DEC10);
  await submit(first);
  const middle = await add(user, "Middle", "text_upload", [budget("$500,000", factOf(first), "$480,000")], [], TALK, DEC21);
  await submit(middle);
  const last = await add(user, "Last", "text_upload", [budget("$550,000", factOf(middle), "$500,000")], [], TALK, DEC26);
  await submit(last);
  await va("reopenEvent", { event_id: middle });
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  await va("submitEvent", { event_id: middle, checks: CHECKS });
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  await va("deleteEvent", { event_id: last });
  await va("deleteEvent", { event_id: middle });
  assert.deepEqual(await readsNow(), ["Connie's budget is $480,000."]);
});

test("hm3-1: a conversation of a later day, and one of the same day that is added later, replace as before", async () => {
  for (const [one, two] of [[DEC21, DEC26], [DEC26, "2026-12-26T07:00:00-07:00"]]) {
    Object.assign(tables, { events: [], facts: [], audit_log: [], transcript_lines: [] });
    const first = await add(user, "First", "text_upload", [budget("$500,000")], [], TALK, one);
    const second = await add(user, "Second", "text_upload", [budget("$550,000", factOf(first), "$500,000")], [], TALK, two);
    assert.deepEqual([factOf(second).supersedes_id, factOf(second).changed_from, factOf(first).supersedes_id], [factOf(first).id, "$500,000", null]);
    assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  }
});

test("hm3-1: an older conversation settles no later question, and the VA is not asked whether it does", async () => {
  const newer = await add(user, "Saturday", "text_upload", [{ section: "questions", statement: "What can Connie spend at the most?" }], [], TALK, DEC26);
  const asks = factOf(newer);
  await submit(newer);
  const older = await add(user, "Monday", "text_upload", [budget("$500,000", asks, null as unknown as string)], [asks.id], TALK, DEC21);
  // The question stands, and so does what was said before it.
  assert.deepEqual([factOf(older).supersedes_id, asks.supersedes_id], [null, null]);
  const seen = await va("getEvent", { event_id: older });
  assert.deepEqual([seen.event.settles, seen.openItems], [[], []]);
  await submit(older);
  assert.equal(asks.resolved_at, null);
  assert.deepEqual((await readsNow()).sort(), ["Connie's budget is $500,000.", "What can Connie spend at the most?"].sort());
});

test("hm3-1: a promise that a later conversation made anew opens no second ticket when the older one is read", async () => {
  const newer = await add(user, "Saturday", "text_upload", [{ ...COMPS, statement: "Diane will send Connie the sales by Thursday, December 31.", follow_up_date: "2026-12-31", suggested_task: SALES }], [], TALK, DEC26);
  const [ticket] = tables.tasks;
  const was = { ...ticket };
  const older = await add(user, "Monday", "text_upload", [{ ...COMPS, statement: "Diane will send Connie the sales by Wednesday, December 30.", follow_up_date: "2026-12-30", suggested_task: SALES, supersedes_id: factOf(newer).id, change_type: "changed" }], [factOf(newer).id], TALK, DEC21);
  assert.equal(factOf(newer).supersedes_id, factOf(older).id);
  assert.deepEqual([tables.tasks.length, tables.tasks[0]], [1, was]);
  assert.equal(threadOf(ticket).length, 1);
  await submit(older);
  await submit(newer);
  assert.deepEqual([tables.tasks.length, ticket.status, ticket.origin_fact_id], [1, "received", factOf(newer).id]);
});

/** A promise to send the sales by this day of December. */
const sales = (day: string, date: string, over: Row = {}): Row => ({ ...COMPS, statement: `Diane will send Connie the sales by ${day}.`, follow_up_date: date, suggested_task: { ...SALES, description: `Three sales by ${day}.` }, ...over });
const [WED, THU] = [["Wednesday, December 30", "2026-12-30"], ["Thursday, December 31", "2026-12-31"]] as const;
/** Every request of the client, with the sentence of its note, the day it is wanted by and its text. */
const requests = async () => (await va("getProject", { project_id: PROJECT })).tasks.map((t: Row) => [t.status, factById(t.origin_fact_id)?.statement, t.promised, t.description]);
const factById = (id: string) => tables.facts.find((f) => f.id === id);

for (const how of ["declined", "deleted by the VA", "deleted by the User", "moved by the VA"]) for (const checked of ["checked before", "checked after"]) {
  test(`hm3-1: the later promise is ${how}, and the older one, ${checked}, has its request`, async () => {
    const newer = await add(user, "Saturday", "text_upload", [sales(...THU)], [], TALK, DEC26);
    const [ticket] = tables.tasks;
    const older = await add(user, "Monday", "text_upload", [sales(...WED, { supersedes_id: factOf(newer).id, change_type: "changed" })], [], TALK, DEC21);
    const kept = factOf(older).id;
    const as = { ...ticket };
    if (checked === "checked before") await submit(older);
    // As long as the later one stands, nothing on its request tells of the older one.
    assert.deepEqual([tables.tasks.length, tables.tasks[0], threadOf(ticket).length], [1, as, 1]);
    if (how === "declined") await submit(newer, [factOf(newer).id]);
    else if (how === "moved by the VA") {
      const gil = randomUUID();
      tables.projects.push({ ...tables.projects[0], id: gil, client_name: "Gil Ortiz" });
      answer = { summary: "A summary.", settles: [], speakers: {}, facts: [] };
      await va("moveEvent", { event_id: newer, project_id: gil });
      await new Promise((r) => setTimeout(r, 100));
    } else await (how === "deleted by the VA" ? va : user)("deleteEvent", { event_id: newer });
    const right = [["received", "Diane will send Connie the sales by Wednesday, December 30.", "2026-12-30", "Three sales by Wednesday, December 30."]];
    assert.deepEqual([await requests(), ticket.origin_fact_id], [right, kept]);
    assert.equal(threadOf(ticket).at(-1), 'After "Monday": Diane will send Connie the sales by Wednesday, December 30.');
    if (checked === "checked after") await submit(older);
    assert.deepEqual([await requests(), await readsNow()], [right, ["Diane will send Connie the sales by Wednesday, December 30."]]);
    // It falls as well: then nobody needs it.
    if (checked === "checked before") await va("reopenEvent", { event_id: older });
    if (checked === "checked before") {
      await submit(older, [kept]);
      assert.equal(ticket.status, "cancelled");
    }
  });
}

test("hm3-1: a later promise that is declined and approved again has its request back, with its own day and words", async () => {
  const newer = await add(user, "Saturday", "text_upload", [sales(...THU)], [], TALK, DEC26);
  await add(user, "Monday", "text_upload", [sales(...WED, { supersedes_id: factOf(newer).id, change_type: "changed" })], [], TALK, DEC21);
  const at = (statement: string, day: string, text: string) => [["received", statement, day, text]];
  const [wed, thu] = [at("Diane will send Connie the sales by Wednesday, December 30.", "2026-12-30", "Three sales by Wednesday, December 30."), at("Diane will send Connie the sales by Thursday, December 31.", "2026-12-31", "Three sales by Thursday, December 31.")];
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual(await requests(), thu);
    await va("setVerdict", { fact_id: factOf(newer).id, verdict: "declined" });
    assert.deepEqual(await requests(), wed);
    await va("setVerdict", { fact_id: factOf(newer).id, verdict: "approved" });
  }
  assert.deepEqual(await requests(), thu);
  assert.equal(threadOf(tables.tasks[0]).at(-1), 'After "Saturday": Diane will send Connie the sales by Thursday, December 31.');
});

test("hm3-1: a middle promise read last gets the request when the last one falls, and not before", async () => {
  const first = await add(user, "First", "text_upload", [sales("Monday, December 28", "2026-12-28")], [], TALK, DEC10);
  await submit(first);
  const newer = await add(user, "Saturday", "text_upload", [sales(...THU, { supersedes_id: factOf(first).id, change_type: "changed" })], [], TALK, DEC26);
  await submit(newer);
  const middle = await add(user, "Monday", "text_upload", [sales(...WED, { supersedes_id: factOf(newer).id, change_type: "changed" })], [], TALK, DEC21);
  await submit(middle);
  assert.deepEqual((await requests()).map((r: Row) => r.slice(0, 3)), [["received", "Diane will send Connie the sales by Thursday, December 31.", "2026-12-31"]]);
  await va("deleteEvent", { event_id: newer });
  assert.deepEqual((await requests()).map((r: Row) => r.slice(0, 3)), [["received", "Diane will send Connie the sales by Wednesday, December 30.", "2026-12-30"]]);
});

test("hm3-1: an older promise that is tied to a later next step without work keeps its request, and both stand", async () => {
  for (const [later, tag] of [["Diane will call Connie about the sales on Monday, December 28.", "User"], ["Connie will look at the sales on Monday, December 28.", "Client"]]) {
    for (const k of ["events", "facts", "tasks", "task_messages", "audit_log"]) tables[k] = [];
    const newer = await add(user, "Saturday", "text_upload", [{ section: "next_steps", tag, statement: later }], [], TALK, DEC26);
    const older = await add(user, "Monday", "text_upload", [sales(...WED, { supersedes_id: factOf(newer).id, change_type: "changed" })], [], TALK, DEC21);
    assert.deepEqual([factOf(newer).supersedes_id ?? null, factOf(older).supersedes_id, factOf(older).change_type], [null, null, "new"]);
    await submit(older);
    await submit(newer);
    assert.deepEqual(new Set(await readsNow()), new Set([later, "Diane will send Connie the sales by Wednesday, December 30."]));
    assert.deepEqual((await requests()).map((r: Row) => r.slice(0, 3)), [["received", "Diane will send Connie the sales by Wednesday, December 30.", "2026-12-30"]]);
  }
});

test("hm3-1: an older meeting does not come up beside the later day it was moved to, also with a task to prepare for it", async () => {
  const newer = await add(user, "Saturday", "text_upload", [{ section: "next_steps", tag: "User", statement: "Diane will meet Connie at the house on Friday, January 8." }], [], TALK, DEC26);
  const older = await add(user, "Monday", "text_upload", [{ section: "next_steps", tag: "User", statement: "Diane will meet Connie at the house on Tuesday, January 5.", suggested_task: SALES, supersedes_id: factOf(newer).id, change_type: "changed" }], [], TALK, DEC21);
  assert.equal(factOf(newer).supersedes_id, factOf(older).id);
  assert.deepEqual([await readsNow(), tables.tasks], [["Diane will meet Connie at the house on Friday, January 8."], []]);
});

test("hm3-1: moved to a client whose newer conversation says otherwise, the older one stays behind it", async () => {
  const other = randomUUID();
  tables.projects.push({ ...tables.projects[0], id: other, client_name: "Dana Whitfield" });
  const newer = await add(user, "Saturday", "text_upload", [budget("$550,000")], [], TALK, DEC26);
  const older = await add(user, "Monday", "text_upload", [budget("$500,000")], [], TALK, DEC21);
  tables.projects.reverse();
  await user("moveEvent", { event_id: older, project_id: other });
  await new Promise((r) => setTimeout(r, 100));
  answer = { summary: "A summary.", settles: [], speakers: {}, facts: [{ lines: [1], confidence: 0.9, ...budget("$500,000", factOf(newer), "$550,000") }] };
  await user("moveEvent", { event_id: older, project_id: PROJECT });
  for (let i = 0; i < 200 && factOf(newer).supersedes_id !== factOf(older)?.id; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(factOf(newer).supersedes_id, factOf(older).id);
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
});

/** A conversation that was added first and is read last: its text came earlier, but the first read failed or its recording was still being written out. */
async function readLast(at: string, facts: (later: string) => Row[], between: () => Promise<string>, settles: (later: string) => string[] = () => []): Promise<[string, string]> {
  const first = randomUUID();
  tables.events.push({ id: first, project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title: "Morning", source: "transcript_upload", event_type: "call", status: "failed", audio_path: "a/x.m4a", source_path: null, raw_text: null, error: "x", occurred_at: at, created_at: new Date((clock += 1000)).toISOString(), status_changed_at: at });
  tables.transcript_lines.push({ id: randomUUID(), event_id: first, idx: 0, start_ms: 0, speaker: "Connie", text: "Some words that are long enough to be read." });
  const later = await between();
  answer = { summary: "A summary.", settles: settles(later), speakers: {}, facts: facts(later).map((f) => ({ lines: [1], confidence: 0.9, change_type: "new", ...f })) };
  await va("retryEvent", { event_id: first });
  for (let i = 0; i < 200 && !tables.audit_log.some((a) => a.action === "event.extract" && a.object_id === first); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(tables.events.find((e) => e.id === first)?.status, "ready");
  return [first, later];
}
// Two that were said "Yesterday" have the same hour, and an hour that was typed can be any.
const SAME_DAY = [["earlier by the clock", "2026-12-26T09:00:00-07:00"], ["at the same hour", DEC26], ["later by the clock", "2026-12-26T18:00:00-07:00"]] as const;

test("u4b-2: of two conversations with the same time the one that was added later comes first for the User, and a later time still comes before it", async () => {
  const talk = (title: string, at: string) => add(user, title, "text_upload", [budget("$560,000")], [], TALK, at);
  const titles = async (who = user) => (await who("getProject", { project_id: PROJECT })).events.map((e: Row) => e.title);
  for (const title of ["One", "Two", "Three"]) await talk(title, DEC26);
  assert.deepEqual([await titles(), await titles(va)], [["Three", "Two", "One"], ["Three", "Two", "One"]]);
  // Added last, and said a minute earlier or later than those.
  await talk("Before", new Date(Date.parse(DEC26) - 60000).toISOString());
  await talk("After", new Date(Date.parse(DEC26) + 60000).toISOString());
  await talk("Four", DEC26);
  assert.deepEqual(await titles(), ["After", "Four", "Three", "Two", "One", "Before"]);
});

for (const [how, at] of SAME_DAY) for (const order of ["first", "last"]) {
  test(`hm4-1 ep4-1: of two talks of one day the one that was added later stands, ${how}, whose own is checked ${order}`, async () => {
    const [a, b] = await readLast(at, (later) => [budget("$560,000", factOf(later), "$615,000"), { section: "timeline", tag: "Inspection", statement: "The inspection is on Thursday, January 7.", supersedes_id: factOf(later, 1).id, change_type: "changed", changed_from: "January 12" }], () => add(user, "Afternoon", "text_upload", [budget("$615,000"), { section: "timeline", tag: "Inspection", statement: "The inspection is on Tuesday, January 12." }], [], TALK, DEC26), (later) => [factOf(later).id]);
    const right = ["Connie's budget is $615,000.", "The inspection is on Tuesday, January 12."];
    assert.deepEqual([factOf(a).supersedes_id, factOf(a).changed_from, factOf(b).supersedes_id, factOf(b, 1).supersedes_id], [null, null, factOf(a).id, factOf(a, 1).id]);
    assert.deepEqual((await readsNow()).sort(), right);
    // Nothing of the later talk is offered as something earlier that this one settles, checked or not.
    assert.deepEqual((await va("getEvent", { event_id: a })).openItems, []);
    for (const e of order === "first" ? [a, b] : [b, a]) await submit(e);
    assert.deepEqual([(await readsNow()).sort(), (await readsNow(va)).sort()], [right, right]);
    assert.deepEqual((await va("getEvent", { event_id: a })).openItems, []);
  });
}

test("hm4-1 ep4-1: the first of two talks of one day settles no question of the second, whatever the clock says", async () => {
  for (const [, at] of SAME_DAY) {
    for (const k of ["events", "facts", "audit_log", "transcript_lines"]) tables[k] = [];
    const [a, b] = await readLast(at, () => [budget("$500,000")], async () => {
      const e = await add(user, "Afternoon", "text_upload", [{ section: "questions", statement: "What can Connie spend at the most?" }], [], TALK, DEC26);
      await submit(e);
      return e;
    }, (later) => [factOf(later).id]);
    const seen = await va("getEvent", { event_id: a });
    assert.deepEqual([seen.event.settles ?? [], seen.openItems], [[], []]);
    await submit(a);
    assert.equal(factOf(b).resolved_at, null);
  }
});

test("hm4-1 ep4-1: one day apart the day decides, whichever was added first", async () => {
  const [a, b] = await readLast(DEC23, (later) => [budget("$560,000", factOf(later), "$615,000")], () => add(user, "Afternoon", "text_upload", [budget("$615,000")], [], TALK, DEC26));
  assert.deepEqual([factOf(a).supersedes_id, factOf(b).supersedes_id, await readsNow()], [null, factOf(a).id, ["Connie's budget is $615,000."]]);
  for (const k of ["events", "facts", "audit_log", "transcript_lines"]) tables[k] = [];
  // Added first and said a day later: it is the newer one.
  const [c, d] = await readLast(DEC26, (later) => [budget("$615,000", factOf(later), "$560,000")], () => add(user, "Afternoon", "text_upload", [budget("$560,000")], [], TALK, DEC23));
  assert.deepEqual([factOf(c).supersedes_id, factOf(c).changed_from, factOf(d).supersedes_id, await readsNow()], [factOf(d).id, "$560,000", null, ["Connie's budget is $615,000."]]);
});

test("hm4-1 ep4-1: the day is the one of the User, also over midnight in London", async () => {
  // In Phoenix the 25th in the evening and the 26th in the morning, in London both the 26th.
  const [c, d] = await readLast("2026-12-26T08:00:00-07:00", (later) => [budget("$615,000", factOf(later), "$560,000")], () => add(user, "Evening", "text_upload", [budget("$560,000")], [], TALK, "2026-12-25T19:00:00-07:00"));
  assert.deepEqual([factOf(c).supersedes_id, factOf(d).supersedes_id, await readsNow()], [factOf(d).id, null, ["Connie's budget is $615,000."]]);
});

for (const [how, at] of SAME_DAY) test(`hm4-1 ep4-1: three talks of one day stand in the order they were added, the middle or the first one read last, ${how}`, async () => {
  const chain = (id: string) => {
    const all: string[] = [];
    for (let on: string | null = id; on; on = tables.facts.find((f) => f.id === on)?.supersedes_id ?? null) all.push(/\d+/.exec(tables.facts.find((f) => f.id === on)?.statement)![0]);
    return all;
  };
  const one = await add(user, "One", "text_upload", [budget("$480,000")], [], TALK, DEC26);
  const [, three] = await readLast(at, (later) => [budget("$500,000", factOf(later), "$550,000")], () => add(user, "Three", "text_upload", [budget("$550,000", factOf(one), "$480,000")], [], TALK, DEC26));
  assert.deepEqual([chain(factOf(three).id), await readsNow()], [["550", "500", "480"], ["Connie's budget is $550,000."]]);
  for (const e of tables.events.map((x) => x.id)) await submit(e);
  assert.deepEqual(await readsNow(), ["Connie's budget is $550,000."]);
  for (const k of ["events", "facts", "audit_log", "transcript_lines"]) tables[k] = [];
  const [, last] = await readLast(at, (later) => [budget("$480,000", factOf(later), "$550,000")], async () => {
    const two = await add(user, "Two", "text_upload", [budget("$500,000")], [], TALK, DEC26);
    return add(user, "Three", "text_upload", [budget("$550,000", factOf(two), "$500,000")], [], TALK, DEC26);
  });
  assert.deepEqual([chain(factOf(last).id), await readsNow()], [["550", "500", "480"], ["Connie's budget is $550,000."]]);
});

for (const [how, at] of SAME_DAY) for (const tied of ["tied by the model", "tied by nothing but its words"]) test(`hm4-1 ep4-1: a promise of one day that has its request keeps it when the earlier talk is read last, ${how}, ${tied}`, async () => {
  const [a, b] = await readLast(at, (later) => [sales(...WED, tied === "tied by the model" ? { supersedes_id: factOf(later).id, change_type: "changed" } : {})], () => add(user, "Afternoon", "text_upload", [sales(...THU)], [], TALK, DEC26));
  const [ticket] = tables.tasks;
  // By the clock the other one is the older already, and without a tie both stand as they did.
  if (tied !== "tied by the model" && at !== DEC26 && how === "earlier by the clock") return assert.equal(tables.tasks.length, 2);
  const thu = [["received", "Diane will send Connie the sales by Thursday, December 31.", "2026-12-31", "Three sales by Thursday, December 31."]];
  assert.deepEqual([factOf(b).supersedes_id, await requests(), threadOf(ticket).length], [factOf(a).id, thu, 1]);
  // Whatever a person does to the later one, the request stays there as long as it stands.
  await submit(a);
  assert.deepEqual(await requests(), thu);
  await submit(b);
  assert.deepEqual([await requests(), await readsNow()], [thu, ["Diane will send Connie the sales by Thursday, December 31."]]);
  await va("reopenEvent", { event_id: b });
  await submit(b);
  assert.deepEqual(await requests(), thu);
  await va("updateTask", { task_id: ticket.id, needed_by: "2027-01-04" });
  assert.deepEqual((await requests()).map((r: Row) => [r[1], r[2]]), [[thu[0][1], "2027-01-04"]]);
  // It falls: the request goes to the earlier one.
  await va("deleteEvent", { event_id: b });
  assert.deepEqual([tables.tasks.length, ticket.origin_fact_id], [1, factOf(a).id]);
});

test("hm3-3: a recording that is not written out after two hours has failed, whoever looks", async () => {
  const { reconcileEvents } = await import("@/lib/server/rpc");
  process.env.ASSEMBLYAI_API_KEY = "standin";
  const hours = (n: number) => new Date(Date.now() - n * 3600 * 1000).toISOString();
  const ways: [string, (id: string) => Promise<unknown>][] = [["VA", (id) => va("pollEvents", { event_ids: [id] })], ["User", () => user("pollProject", { project_id: PROJECT })], ["daily job", () => reconcileEvents()]];
  try {
    for (const [who, look] of ways) for (const status of [200, 503]) for (const [age, now] of [[1.9, "processing"], [2.1, "failed"], [30, "failed"]] as const) {
      wroteOut = { asked: [], status };
      const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title: "Call", source: "recording", event_type: "meeting", status: "processing", stt_id: "rec1", audio_path: "a/x.m4a", source_path: null, raw_text: null, error: null, occurred_at: hours(age), created_at: hours(age), status_changed_at: hours(age) };
      tables.events = [row];
      await look(row.id);
      assert.deepEqual([row.status, row.error, wroteOut.asked.length], [now, now === "failed" ? "We could not read this conversation." : null, now === "failed" && status === 503 ? 2 : 1], `${who} ${status} ${age}`);
    }
  } finally {
    wroteOut = { asked: [], status: 200 };
  }
});

test("hm3-3: one short trouble of the service, and a slow look at the try before, fail no recording", async () => {
  const { reconcileEvents } = await import("@/lib/server/rpc");
  process.env.ASSEMBLYAI_API_KEY = "standin";
  const inner = globalThis.fetch;
  let service: (init?: RequestInit) => Response | Promise<Response> = () => Response.json({});
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/storage/v1/object/sign/")) return Response.json({ signedURL: "/object/sign/x?token=t" });
    return url.includes("assemblyai") ? service(init) : inner(input, init);
  };
  const recording = (): Row => {
    const at = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title: "Call", source: "recording", event_type: "meeting", status: "processing", stt_id: "rec1", audio_path: "a/x.m4a", source_path: null, raw_text: null, error: null, occurred_at: at, created_at: at, status_changed_at: at };
    tables.events = [row];
    return row;
  };
  try {
    answer = { summary: "A summary.", settles: [], speakers: {}, facts: [] };
    const finished = () => Response.json({ status: "completed", audio_duration: 60, utterances: [{ start: 0, speaker: "A", text: "We will meet on Monday at noon at the house." }] });
    for (const trouble of [429, 503, 0]) for (const look of [() => user("pollProject", { project_id: PROJECT }), () => reconcileEvents()]) {
      const row = recording();
      let n = 0;
      service = () => {
        if (n++) return finished();
        if (!trouble) throw new Error("cut off");
        return Response.json({}, { status: trouble });
      };
      await look();
      for (let i = 0; i < 200 && row.status !== "ready"; i += 1) await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual([row.status, row.error, n], ["ready", null, 2], String(trouble));
    }
    for (const last of [{ status: "processing" }, { status: "error", error: "x" }]) {
      const row = recording();
      let [go, n] = [() => {}, 0];
      const gate = new Promise<void>((r) => (go = r));
      service = async (init) => {
        if (init?.method === "POST") return Response.json({ id: "rec2" });
        if (n++) return Response.json({ status: "processing" });
        await gate;
        return Response.json(last);
      };
      const slow = user("pollProject", { project_id: PROJECT });
      for (let i = 0; i < 200 && !n; i += 1) await new Promise((r) => setTimeout(r, 5));
      await va("pollEvents", { event_ids: [row.id] });
      assert.equal(row.status, "failed");
      await va("retryEvent", { event_id: row.id });
      go();
      await slow;
      assert.deepEqual([row.status, row.stt_id, row.error], ["processing", "rec2", null], last.status);
    }
  } finally {
    globalThis.fetch = inner;
  }
});

test("hm3-4: Try again reads every screenshot, or says that they are missing", async () => {
  const paths = [1, 2, 3].map((n) => `${USER.id}/${PROJECT}/s${n}.png`);
  const [inner, seen] = [globalThis.fetch, [] as number[]];
  let refuse: string | null = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/storage/v1/object/sign/")) return Response.json({ signedURL: "/object/sign/x?token=t" });
    if (url.includes("/audit_log") && (init?.method ?? "GET") === refuse) {
      if (refuse === "POST") refuse = null;
      return Response.json({ message: "down" }, { status: 503 });
    }
    if (url.startsWith("http://model.invalid")) {
      const content = JSON.parse(String(init?.body)).messages.at(-1).content;
      if (Array.isArray(content)) {
        seen.push(content.filter((c: Row) => c.type === "image_url").length);
        return Response.json({ choices: [{ message: { content: JSON.stringify({ messages: [{ sender: "Me", text: "Our tour is at three tomorrow." }] }) } }] });
      }
    }
    return inner(input, init);
  };
  try {
    answer = { summary: "A summary.", settles: [], speakers: {}, facts: [] };
    const failed = (over: Row = {}) => {
      const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title: "Texts", source: "text_upload", event_type: "messages", status: "failed", audio_path: null, source_path: paths[0], raw_text: null, error: "x", occurred_at: DEC21, created_at: DEC21, status_changed_at: DEC21, ...over };
      tables.events.push(row);
      return row;
    };
    const made = (row: Row, detail: Row) => tables.audit_log.push({ id: randomUUID(), at: DEC21, action: "event.create", object_type: "event", object_id: row.id, detail });
    const again = async (row: Row) => (await va("retryEvent", { event_id: row.id }), [row.status, row.error, seen.splice(0)]);
    const [three, one, lost] = [failed(), failed(), failed()];
    made(three, { image_paths: paths });
    made(one, { image_paths: [paths[0]] });
    assert.deepEqual([await again(three), await again(one)], [["ready", null, [3]], ["ready", null, [1]]]);
    // No record of how many there were.
    assert.deepEqual(await again(lost), ["failed", "The file is missing. Delete this and add it again.", []]);
    // The record is there and cannot be read now: it can be tried again.
    const down = failed();
    made(down, { image_paths: paths });
    refuse = "GET";
    assert.deepEqual(await again(down), ["failed", "We could not read this conversation.", []]);
    refuse = null;
    assert.deepEqual(await again(down), ["ready", null, [3]]);
    // A record that is not written the first time is written the second.
    refuse = "POST";
    const { id } = await user("createEvent", { project_id: PROJECT, title: "Texts", source: "text_upload", event_type: "messages", image_paths: paths.map((p) => p.replace("/s", "/t")), occurred_at: DEC21 });
    assert.equal(tables.audit_log.find((a) => a.action === "event.create" && a.object_id === id)?.detail.image_paths.length, 3);
    for (let i = 0; i < 200 && !tables.audit_log.some((a) => a.action === "event.extract" && a.object_id === id); i += 1) await new Promise((r) => setTimeout(r, 5));
  } finally {
    globalThis.fetch = inner;
  }
});

test("move: a doubt it had raised is over, and one that is read or held by the VA waits", async () => {
  gil();
  const { second, cleaners } = await connie();
  await move(user, second, { project_id: GIL });
  assert.equal(threadOf(cleaners).at(-1), 'Diane moved "Connie called" to another client. This request is still needed.');
  eventOf(second).status = "extracting";
  await assert.rejects(user("moveEvent", { event_id: second, project_id: PROJECT }), { message: "This conversation is still being read. Try again in a few minutes." });
  eventOf(second).status = "escalated";
  await assert.rejects(user("moveEvent", { event_id: second, project_id: PROJECT }), { message: "Ask Patrick to move it." });
  // One that failed is read as Try again reads it.
  Object.assign(eventOf(second), { status: "failed", error: "x" });
  await move(va, second, { project_id: PROJECT });
  assert.deepEqual([eventOf(second).status, eventOf(second).error], ["ready", null]);
});

test("delete: the User deletes a conversation she added, with the work nobody has begun", async () => {
  const hers = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const his = await add(va, "Call with Connie", "text_upload", []);
  await assert.rejects(user("deleteEvent", { event_id: his }), { status: 403, message: "Ask Patrick to delete it." });
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).events.map((e: Row) => [e.id, e.by_user]).sort(), [[hers, true], [his, false]].sort());
  await user("deleteEvent", { event_id: hers });
  assert.deepEqual([tables.events.map((e) => e.id), tables.facts, tables.tasks], [[his], [], []]);
  assert.deepEqual(tables.audit_log.filter((a) => a.action === "event.delete").map((a) => [a.actor_id, a.object_id]), [[USER.id, hers]]);
});

test("a title the app made takes the name of the new client, and any other stays", () => {
  for (const made of ["Texts with", "Recording with", "Conversation with", "Voice memo about", "Note about", "Email to"]) assert.equal(titleOnClient(`${made} Dan Whitfield, Dec 24`, "Dan Whitfield", "Ona Reyes"), `${made} Ona Reyes, Dec 24`);
  for (const own of ["Dan Whitfield called", "Texts with Daniel", "Call about Dan Whitfield"]) assert.equal(titleOnClient(own, "Dan Whitfield", "Ona Reyes"), own);
});

test("A2: whichever of three falls, and in any order, the ticket is on the newest that stands", async () => {
  // a: the second is declined and submitted, then the third.
  const a = await moves(3);
  await submit(a.events[1], [a.notes[1].id]);
  assert.deepEqual([a.ticket.origin_fact_id, top(a.ticket), await days(a.ticket, a.events[0], a.events[2])], [a.notes[2].id, says("Ray called", JAN4[0]), ["2027-01-04"]]);
  await submit(a.events[2], [a.notes[2].id]);
  assert.deepEqual([state(a.ticket), await days(a.ticket, a.events[0])], [[a.notes[0].id, COMPS.suggested_task.title, TASK_TEXT, "received"], ["2026-12-25"]]);
  // b: the second conversation is deleted, then the third is declined.
  clean();
  const b = await moves(3);
  await va("deleteEvent", { event_id: b.events[1] });
  assert.deepEqual([top(b.ticket), b.notes[2].supersedes_id], [says("Ray called", JAN4[0]), b.notes[0].id]);
  await submit(b.events[2], [b.notes[2].id]);
  assert.deepEqual([state(b.ticket), await days(b.ticket, b.events[0])], [[b.notes[0].id, COMPS.suggested_task.title, TASK_TEXT, "received"], ["2026-12-25"]]);
  // Once the third one is submitted its note is locked. It is opened for the one write and is verified again.
  clean();
  const d = await moves(3);
  await submit(d.events[2]);
  const before = state(d.ticket);
  await va("deleteEvent", { event_id: d.events[1] });
  assert.deepEqual([state(d.ticket), d.notes[2].supersedes_id, eventOf(d.events[2]).status, tables.events.length], [before, d.notes[0].id, "submitted", 2]);
  // The last one first, and each decline taken back.
  clean();
  const c = await moves(3);
  for (const n of [2, 1]) await va("setVerdict", { fact_id: c.notes[n].id, verdict: "declined" });
  assert.deepEqual(await days(c.ticket, c.events[0]), ["2026-12-25"]);
  await va("setVerdict", { fact_id: c.notes[1].id, verdict: "pending" });
  assert.deepEqual([top(c.ticket), await days(c.ticket, c.events[0], c.events[1])], [says("Connie called", DEC30[0]), ["2026-12-30"]]);
  await va("setVerdict", { fact_id: c.notes[2].id, verdict: "pending" });
  assert.deepEqual([top(c.ticket), await days(c.ticket, ...c.events)], [says("Ray called", JAN4[0]), ["2027-01-04"]]);
});

test("a middle note that fell leaves one promise on the client page, and the last one closes the first", async () => {
  for (const order of [[0, 1, 2], [2, 1, 0]]) {
    clean();
    const { events, notes, ticket } = await moves(3);
    for (const n of order) await submit(events[n], [notes[1].id]);
    assert.deepEqual([(await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.id), !!notes[0].resolved_at, ticket.status, tables.tasks.length], [[notes[2].id], true, "received", 1], order.join());
  }
});

test("A7: the first of three conversations is checked first, and no second suggestion opens", async () => {
  const { events, ticket } = await moves(3);
  for (const e of events) {
    await submit(e);
    assert.deepEqual([tables.tasks.length, ticket.status, await days(ticket)], [1, "received", ["2027-01-04"]]);
  }
});

/** The rows of Today about promises, and what brings each waiting conversation forward. */
async function today() {
  const { groups } = await va("vaWorklist", {});
  const dated = [];
  for (const e of tables.events.filter((x) => ["ready", "in_review"].includes(x.status))) dated.push((await va("getEvent", { event_id: e.id })).verify_by?.reason ?? null);
  return [groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => i.title), dated];
}
const onDay = async (iso: string, run: () => Promise<void>) => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });
  try {
    await run();
  } finally {
    mock.timers.reset();
  }
};

test("A7 and P3: once a newer conversation moves a promise, Today has no row for the old day", async () => {
  const { events, ticket, notes } = await moves(2);
  await submit(events[0]);
  // The check of the second one is days away, so work before it would bring it forward.
  for (const e of tables.events) Object.assign(e, { created_at: "2026-12-24T16:00:00Z", due_at: "2027-01-06T17:00:00Z" });
  await onDay("2026-12-24T17:00:00Z", async () => {
    assert.deepEqual(await today(), [[], ["Has a promise for Wed, Dec 30"]]);
    // Delivered, or left for the User, it does not come back.
    ticket.status = "delivered";
    assert.deepEqual((await today())[0], []);
    ticket.status = "received";
    tables.facts.find((f) => f.id === notes[1].id)!.verdict = "insufficient";
    assert.deepEqual((await today())[0], []);
  });
  // The newer note is thrown out: the ticket is back on the old one and has the row.
  await va("setVerdict", { fact_id: notes[1].id, verdict: "declined" });
  await onDay("2026-12-24T17:00:00Z", async () => assert.deepEqual((await today())[0], []));
  assert.equal(ticket.origin_fact_id, notes[0].id);
});

test("A7: a suggestion that the User moved shows its own day, not the one of the note", async () => {
  const { events, ticket } = await moves(1);
  ticket.status = "suggested";
  await submit(events[0]);
  const row = async () => (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => i.when);
  await onDay("2026-12-24T17:00:00Z", async () => assert.deepEqual(await row(), ["Fri, Dec 25"]));
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
  await onDay("2026-12-24T17:00:00Z", async () => assert.deepEqual(await row(), ["Wed, Dec 30"]));
});

test("B10: the newer conversation is submitted first, and the older one is not hurried by the old day", async () => {
  const { events } = await moves(2);
  for (const e of tables.events) e.due_at = "2026-12-28T17:00:00Z";
  await submit(events[1]);
  await onDay("2026-12-24T17:00:00Z", async () => {
    assert.deepEqual(await today(), [[], [null]]);
    const [first] = (await va("vaQueue", { agent_id: USER.id })).events;
    assert.deepEqual([first.id, first.early], [events[0], null]);
  });
  clean();
  // The same when the newer note is left for the User, so nothing has closed the old one.
  const left = await moves(2);
  for (const e of tables.events) e.due_at = "2026-12-28T17:00:00Z";
  await va("setVerdict", { fact_id: left.notes[1].id, verdict: "insufficient" });
  await va("submitEvent", { event_id: left.events[1], checks: CHECKS });
  assert.equal(left.notes[0].resolved_at, null);
  await onDay("2026-12-24T17:00:00Z", async () => assert.deepEqual(await today(), [[], [null]]));
});

const movedOn = async (id: string) => (await user("getTask", { task_id: id })).task.day_moved;
test("P2: a day that moved and moved back is not told as a new one", async () => {
  const { ticket, notes: [note] } = await moves(1);
  const moved = async () => [(await user("listProjects", {}) as unknown as Row[])[0].with_assistant[0].day_moved, (await user("getProject", { project_id: PROJECT })).tasks[0].day_moved, (await user("getTask", { task_id: ticket.id })).task.day_moved];
  assert.deepEqual(await moved(), [false, false, false]);
  await user("correctFact", { fact_id: note.id, statement: "Diane will send the comps by Wednesday, December 30.", follow_up_date: "2026-12-30" });
  assert.deepEqual(await moved(), [true, true, true]);
  await user("correctFact", { fact_id: note.id, statement: "Diane will send five comps by Friday, December 25.", follow_up_date: "2026-12-25" });
  assert.match(ticket.description, /^Corrected by Diane: .*December 25/);
  assert.deepEqual(await moved(), [false, false, false]);
  // Moved by a newer conversation, and back by the one after it.
  clean();
  const three = await moves(2);
  assert.deepEqual(await movedOn(three.ticket.id), true);
  await user("updateTask", { task_id: three.ticket.id, needed_by: "2026-12-25" });
  assert.deepEqual(await movedOn(three.ticket.id), false);
  // Asked for without a day: the first one she names is the first one it had.
  const typed = await user("createTask", { project_id: PROJECT, title: "Order the yard sign", description: "" });
  await user("updateTask", { task_id: typed.id, needed_by: "2026-12-28" });
  assert.equal(await movedOn(typed.id), false);
  await user("updateTask", { task_id: typed.id, needed_by: "2026-12-29" });
  assert.equal(await movedOn(typed.id), true);
});

test("P6: between Decline and Submit the ticket is already as it was, and Undo of the decline takes it forward", async () => {
  const { events: [first, second], ticket, notes: [old, note] } = await moves(2, { suggested_task: { ...COMPS.suggested_task, title: "Pull comps near $479,000" } });
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-12" });
  await user("correctFact", { fact_id: note.id, statement: "Diane will send five comps by Tuesday, January 12." });
  const before = state(ticket);
  await va("setVerdict", { fact_id: note.id, verdict: "declined" });
  // The day she set by hand stays, and says so itself. The words are the old ones.
  assert.deepEqual([state(ticket), await days(ticket, first)], [[old.id, COMPS.suggested_task.title, `Diane changed the day from Wednesday, December 30 to Tuesday, January 12.\n\n${TASK_TEXT}`, "received"], ["2027-01-12"]]);
  await va("setVerdict", { fact_id: note.id, verdict: "pending" });
  assert.deepEqual([state(ticket), await days(ticket, first, second)], [before, ["2027-01-12"]]);
  clean();
  const plain = await moves(2);
  await va("setVerdict", { fact_id: plain.notes[1].id, verdict: "declined" });
  assert.deepEqual([plain.ticket.description, await days(plain.ticket, plain.events[0])], [TASK_TEXT, ["2026-12-25"]]);
});

test("A3: the day is taken away three ways, and no first line names December 30", async () => {
  const ways: [string, (ticket: Row, note: Row) => unknown][] = [
    ["Diane", (t) => user("updateTask", { task_id: t.id, needed_by: null })],
    ["Diane", (_, n) => user("correctFact", { fact_id: n.id, follow_up_date: null })],
    ["Patrick", (_, n) => va("setVerdict", { fact_id: n.id, day_only: true, follow_up_date: null })],
  ];
  for (const [who, act] of ways) {
    clean();
    const { events, ticket, notes } = await moves(2);
    const line = ticket.description;
    await act(ticket, notes[1]);
    assert.deepEqual([ticket.description, threadOf(ticket).at(-1), await days(ticket, ...events)], [TASK_TEXT, `${who} removed the day.`, [null]]);
    if (ways[1][1] !== act) continue;
    await user("correctFact", { fact_id: notes[1].id, undo: true });
    assert.deepEqual([ticket.description, await days(ticket, ...events)], [line, ["2026-12-30"]]);
  }
});

test("A8: Verify shows the day of the request, and a day the VA sets there counts", async () => {
  const { events: [event], ticket, notes: [note] } = await moves(1);
  await submit(event);
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-08" });
  await va("reopenEvent", { event_id: event });
  assert.deepEqual([note.follow_up_date, await days(ticket, event)], ["2026-12-25", ["2027-01-08"]]);
  // As the screen sends it: the day it showed, and the one the VA chose, which is the one the note was stored with.
  const saved = await va("setVerdict", { fact_id: note.id, day_only: true, from_follow_up_date: "2027-01-08", follow_up_date: "2026-12-25" });
  assert.deepEqual([saved.follow_up_date, await days(ticket, event), top(ticket), threadOf(ticket).at(-1)], ["2026-12-25", ["2026-12-25"], "Patrick set the day to Friday, December 25.", "Patrick set the day to Friday, December 25."]);
  // An approval answers with the day of the request too.
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-08" });
  assert.equal((await va("setVerdict", { fact_id: note.id, verdict: "approved" })).follow_up_date, "2027-01-08");
});

test("A13: a day she fixes on a note reaches a request that was delivered, also when it comes back", async () => {
  const { events: [event], ticket, notes: [note] } = await moves(1);
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-04" });
  Object.assign(ticket, { status: "delivered", delivered_at: "2026-12-24T17:00:00.000Z" });
  await user("correctFact", { fact_id: note.id, follow_up_date: "2026-12-30" });
  const page = async () => { const p = await user("getProject", { project_id: PROJECT }); return [p.facts[0].follow_up_date, p.tasks[0].promised, (await va("getEvent", { event_id: event })).facts[0].follow_up_date]; };
  assert.deepEqual(await page(), ["2026-12-30", "2026-12-30", "2026-12-30"]);
  await user("setTaskFeedback", { task_id: ticket.id, feedback: "revision_requested" });
  assert.deepEqual([await days(ticket, event), top(ticket)], [["2026-12-30"], "Diane changed the day from Monday, January 4 to Wednesday, December 30."]);
});

test("A9: words the VA wrote in Verify, and a ticket with time on it, keep their words", async () => {
  const VA_TASK = { title: "Pull comps, Fremont only", description: "Skip Ballard. Connie hates it. Call Ray at the county first.", category: "Research", est_minutes: null };
  const NEW = { title: "Pull comps near $479,000", description: "New words.", category: "Research" };
  const first = await add(user, "First meeting", "text_upload", [promised(...DEC25)]);
  const [ticket] = tables.tasks;
  await va("setVerdict", { fact_id: factOf(first).id, verdict: "approved", suggested_task: VA_TASK });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.equal(ticket.title, VA_TASK.title);
  const second = await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: factOf(first).id, suggested_task: NEW })]);
  const kept = [VA_TASK.title, `${says("Connie called", DEC30[0])}\n\n${VA_TASK.description}`];
  assert.deepEqual([ticket.title, ticket.description], kept);
  await submit(second);
  assert.deepEqual([ticket.title, ticket.description], kept);
  // What the VA writes for the new note goes onto it.
  await va("reopenEvent", { event_id: second });
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "approved", suggested_task: { ...NEW, title: "Comps, my way" } });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.equal(ticket.title, "Comps, my way");
  // Thrown out after all, the VA's first words are back, and still theirs.
  await va("reopenEvent", { event_id: second });
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "declined" });
  assert.deepEqual([ticket.title, ticket.description], [VA_TASK.title, VA_TASK.description]);
  await add(user, "Ray called", "text_upload", [promised(...JAN4, { supersedes_id: factOf(first).id, suggested_task: NEW })]);
  assert.equal(ticket.title, VA_TASK.title);

  clean();
  const { ticket: timed, notes } = await moves(1);
  await va("taskTimer", { task_id: timed.id, action: "add", minutes: 20 });
  const later = await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: notes[0].id, suggested_task: NEW })]);
  await submit(later);
  assert.deepEqual([timed.title, timed.description], [COMPS.suggested_task.title, `${says("Connie called", DEC30[0])}\n\n${TASK_TEXT}`]);
});

test("A9: the VA rewrote the task before the next conversation came, and their words win", async () => {
  const { events: [first], ticket, notes: [note] } = await moves(1);
  await va("setVerdict", { fact_id: note.id, verdict: "approved", suggested_task: { title: "Comps, Fremont only", description: "Skip Ballard.", category: "Research" } });
  await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: note.id, suggested_task: { title: "New", description: "New words.", category: "Research" } })]);
  assert.equal(ticket.title, COMPS.suggested_task.title);
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.deepEqual([ticket.title, ticket.description], ["Comps, Fremont only", `${says("Connie called", DEC30[0])}\n\nSkip Ballard.`]);
});

test("rule 5: the morning brief goes by the day of the ticket, also for the note before", async () => {
  const { dueFollowUps } = await import("@/lib/server/rpc");
  const { events, ticket } = await moves(1);
  await submit(events[0]);
  await add(user, "Connie called", "text_upload", [promised(...DEC30, { supersedes_id: factOf(events[0]).id })]);
  const brief = async (day: string) => (await dueFollowUps([events[0]], [ticket] as never, day)).length;
  assert.deepEqual([await brief("2026-12-25"), await brief("2026-12-30")], [0, 1]);
});

test("rule 8: a promise that fell settles nothing after a reopen either", async () => {
  const { events: [first, second], ticket, notes: [old, note] } = await moves(2);
  tables.events[1].settles = [old.id];
  await submit(first);
  await submit(second);
  assert.ok(old.resolved_at);
  await va("reopenEvent", { event_id: second });
  await submit(second, [note.id]);
  assert.deepEqual([ticket.status, old.resolved_at, await days(ticket)], ["received", null, ["2026-12-25"]]);
});

test("G2: a later conversation is told what the User corrected, the newest wording only", async () => {
  const first = await add(user, "Texts", "text_upload", [{ section: "budget", tag: "Financing", statement: "They still owe about $392,000." }, { section: "motivation", statement: "They want a condo in Tucson." }]);
  const loan = tables.facts.find((f) => f.event_id === first && f.section === "budget")?.id;
  await user("correctFact", { fact_id: loan, statement: "They still owe about $397,000." });
  await add(user, "More texts", "text_upload", []);
  assert.match(asked.user, /Corrected by the agent:\n- now: They still owe about \$397,000\. \| before: They still owe about \$392,000\.\n\n/);
  // Once a later conversation replaced it, the correction is history.
  await add(user, "Bank called", "text_upload", [{ section: "budget", tag: "Financing", statement: "They still owe about $395,000.", supersedes_id: loan }]);
  await add(user, "Even more texts", "text_upload", []);
  assert.match(asked.user, /Corrected by the agent:\nNone\.\n/);
});

test("G4: a request the User typed can be put in doubt, and stays so until she answers", async () => {
  const flyer = await user("createTask", { project_id: PROJECT, title: "Write a one page flyer for the open house" });
  const sales = await user("createTask", { project_id: PROJECT, title: "Pull three recent sales" });
  const doubt = async (id: string) => ((await user("getProject", { project_id: PROJECT })).tasks as Row[]).find((t) => t.id === id)?.maybe_dropped ?? null;
  const event = await add(user, "Rosa texted", "text_upload", [{ section: "decisions", statement: "There will be no open house." }], [flyer.id, "made up"]);
  assert.match(asked.user, new RegExp(`^${flyer.id} \\| Write a one page flyer for the open house$`, "m"));
  assert.deepEqual([await doubt(flyer.id), await doubt(sales.id)], ["Rosa texted", null]);
  // The conversation keeps ids of notes only, and the VA is not asked about a request in Verify.
  assert.ok(!(tables.events.find((e) => e.id === event)?.settles ?? []).includes(flyer.id));
  await submit(event);
  assert.equal(await doubt(flyer.id), "Rosa texted");
  await user("keepTask", { task_id: flyer.id });
  assert.equal(await doubt(flyer.id), null);
});

test("G9: buyer or seller is filled in once, and never over an answer", async () => {
  const deal = () => tables.projects[0].deal_type;
  tables.projects[0].deal_type = "other";
  const say = async (title: string, value: unknown) => {
    const add2 = add(user, title, "text_upload", []);
    answer = { ...answer, deal: value };
    await add2;
  };
  await say("One", "landlord");
  assert.equal(deal(), "other");
  await say("Two", "seller");
  assert.equal(deal(), "seller");
  await say("Three", "buyer");
  assert.equal(deal(), "seller");
  // Both is an answer, and so is Other.
  for (const kind of ["both", "neither"]) {
    await user("updateProject", { project_id: PROJECT, deal_type: kind });
    await say(kind, "buyer");
    assert.equal(deal(), kind);
  }
});

test("the User corrects the name of her own client, by the rules the VA has", async () => {
  const before = tables.projects[0].client_name;
  for (const who of [user, va]) {
    assert.equal((await who("updateProject", { project_id: PROJECT, client_name: "  Rosalind Vega " })).client_name, "Rosalind Vega");
    assert.equal(tables.projects[0].deal_type, (await who("updateProject", { project_id: PROJECT, client_name: before })).deal_type);
    await assert.rejects(who("updateProject", { project_id: PROJECT, client_name: "  " }), /Client name/);
    assert.equal(tables.projects[0].client_name, before);
  }
  const other: Record<string, string> = { ...tables.projects[0], id: "99999999-9999-4999-8999-999999999999", agent_id: "88888888-8888-4888-8888-888888888888" };
  tables.projects.push(other);
  await assert.rejects(user("updateProject", { project_id: other.id, client_name: "Mine now" }));
  assert.equal(other.client_name, before);
  tables.projects.pop();
});

test("a client's kind is stored as it was answered, by the User and by the VA", async () => {
  for (const [who, more] of [[user, {}], [va, { agent_id: USER.id }]] as const) {
    for (const kind of ["buyer", "seller", "both", "neither", "other"]) {
      const card = await who("createProject", { client_name: `Client ${kind} ${more.agent_id ?? ""}`, deal_type: kind, ...more });
      assert.equal(card.deal_type, kind);
      assert.equal((await who("updateProject", { project_id: PROJECT, deal_type: kind })).deal_type, kind);
    }
    // An edit that says nothing about it, or something unknown, changes nothing. A new client nobody described has no answer yet.
    await who("updateProject", { project_id: PROJECT, deal_type: "both" });
    assert.equal((await who("updateProject", { project_id: PROJECT, area: "Mesa" })).deal_type, "both");
    assert.equal((await who("updateProject", { project_id: PROJECT, deal_type: "landlord" })).deal_type, "both");
    assert.equal((await who("createProject", { client_name: `Client none ${more.agent_id ?? ""}`, ...more })).deal_type, "other");
  }
});

test("the model is told of the sale and the purchase, and not to guess one", async () => {
  const line = async (kind: string) => {
    tables.projects[0].deal_type = kind;
    await add(user, `As ${kind}`, "text_upload", []);
    return /^Client: .*$/m.exec(asked.user)?.[0];
  };
  assert.equal(await line("seller"), "Client: Connie Alvarado (seller)");
  assert.equal(await line("buyer"), "Client: Connie Alvarado (buyer)");
  for (const kind of ["other", "neither"]) assert.equal(await line(kind), "Client: Connie Alvarado");
  assert.match((await line("both")) ?? "", /^Client: Connie Alvarado \(buyer and seller: .*the sale and the purchase.*never guess one\)$/);
});

test("G10: the second conversation with one title has its day behind it, and sent twice it is one", async () => {
  const title = "Texts with Dan and Rosa Whitfield";
  const send = (text: string) => user("createEvent", { project_id: PROJECT, title, source: "text_upload", event_type: "messages", text, occurred_at: "2026-12-24T14:36:00Z" });
  const [one, two] = [await send("Dan: we are ready to list the house"), await send("Rosa: we would rather list at $599,000")];
  assert.deepEqual([one.title, two.title], [title, `${title}, Dec 24`]);
  assert.equal((await send("Rosa: we would rather list at $599,000")).id, two.id);
  assert.equal((await send("Rosa: one more thing, the painters are late")).title, `${title}, Dec 24, 7:36 AM`);
});

test("a request whose day was moved by hand says which day it had first, however often it moved", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [ticket] = tables.tasks;
  const days = async () => { const { task } = await va("getTask", { task_id: ticket.id }); return [task.promised, task.day_first, task.day_moved]; };
  assert.deepEqual(await days(), ["2026-12-28", null, false]);
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-04" });
  assert.deepEqual(await days(), ["2027-01-04", "2026-12-28", true]);
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-05" });
  assert.deepEqual(await days(), ["2027-01-05", "2026-12-28", true]);
  assert.equal(ticket.description.split("\n")[0], "Diane changed the day from Monday, January 4 to Tuesday, January 5.");
  // Back on the first day: nothing to strike.
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-28" });
  assert.deepEqual((await days()).slice(0, 2), ["2026-12-28", null]);
});

/** One promise with its ticket, and a conversation in which the model filed two notes that replace it under somebody else. */
async function twoNotes() {
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const other = { section: "next_steps", tag: "Other", subject: "Diane", supersedes_id: factOf(first).id };
  const second = await add(user, "Connie called", "text_upload", ["The comps are with Diane until Tuesday, December 29.", "The comps need the Newton St sale by Tuesday, December 29."].map((statement) => ({ ...other, statement })));
  const label = (f: Row, tag = "User", suggested_task: unknown = null) => va("setVerdict", { fact_id: f.id, verdict: "edited", statement: f.statement, tag, subject: "Diane", suggested_task });
  return { comps, second, one: factOf(second), two: factOf(second, 1), label };
}

test("a note set back to somebody else with its tick on holds no ticket against a second note of the promise", async () => {
  // U1 of the eighth check.
  const { comps, second, one, two, label } = await twoNotes();
  const copy = (await label(one)).suggested_task;
  assert.equal(copy.title, COMPS.suggested_task.title);
  await label(one, "Other", copy);
  assert.equal((await label(two)).suggested_task.title, COMPS.suggested_task.title);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, comps.origin_fact_id], ["received", two.id]);
});

test("a note left for the User holds no ticket against a second note of the promise", async () => {
  // U5 of the eighth check.
  const { comps, second, one, two, label } = await twoNotes();
  assert.ok((await label(one)).suggested_task);
  await va("setVerdict", { fact_id: one.id, verdict: "insufficient" });
  assert.ok((await label(two)).suggested_task);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, comps.origin_fact_id], ["received", two.id]);
});

test("Add ticket: a title is the editor's own only when it is the one cut from the sentence", async () => {
  // U2 and U3 of the eighth check.
  const statement = "Diane needs new comps by Tuesday, December 29.";
  const { second } = await connie({ tag: "Other", subject: "Diane", statement });
  const form = { fact_id: factOf(second).id, verdict: "edited", statement, tag: "User", subject: "Diane" };
  const filled = { title: titleFrom(statement, "Diane"), description: statement, category: "Research", est_minutes: null };
  assert.equal(filled.title, "New comps");
  // Add ticket is offered on a note without a ticket, and the save carries her label.
  const save = async (task: Row) => { await va("setVerdict", { ...form, tag: "Other", suggested_task: null }); const t = (await va("setVerdict", { ...form, suggested_task: task })).suggested_task; return [t.title, t.description]; };
  // Nothing typed: two words the editor cut are nobody's title.
  assert.deepEqual(await save(filled), [COMPS.suggested_task.title, COMPS.suggested_task.description]);
  // A title the VA typed stays, also when its words stand in the sentence, with the instruction typed or left.
  assert.deepEqual(await save({ ...filled, title: "New comps by Tuesday", description: "Ranch homes only." }), ["New comps by Tuesday", "Ranch homes only."]);
  assert.deepEqual(await save({ ...filled, title: "New comps by Tuesday" }), ["New comps by Tuesday", COMPS.suggested_task.description]);
  // The sentence corrected in the same save, with a title that stands in the new sentence.
  const t = (await va("setVerdict", { ...form, tag: "Other", suggested_task: null }), await va("setVerdict", { ...form, statement: "Diane will send comps for a $479,000 list price by Tuesday, December 29.", suggested_task: { ...filled, title: "Send comps for a $479,000 list price", description: "Ranch homes only, with photos." } })).suggested_task;
  assert.deepEqual([t.title, t.description], ["Send comps for a $479,000 list price", "Ranch homes only, with photos."]);
});

test("words the VA gave the older note in the same check are the ones Add ticket starts from, and they stay", async () => {
  // U6 of the eighth check: both conversations are still unchecked.
  for (const early of [true, false]) {
    tables.tasks.length = 0;
    const statement = "The comps are with Diane until Tuesday, December 29.";
    const first = await add(user, `First meeting ${early}`, "text_upload", [COMPS]);
    const comps = tables.tasks.at(-1) as Row;
    const old = factOf(first);
    const second = await add(user, `Connie called ${early}`, "text_upload", [{ section: "next_steps", tag: "Other", subject: "Diane", statement, supersedes_id: old.id }]);
    const rewrite = () => va("setVerdict", { fact_id: old.id, verdict: "edited", statement: old.statement, tag: "User", subject: "Diane", suggested_task: { ...COMPS.suggested_task, description: "Skip Ballard. Fremont only.", est_minutes: null } });
    const press = () => va("setVerdict", { fact_id: factOf(second).id, verdict: "edited", statement, tag: "User", subject: "Diane", suggested_task: { title: titleFrom(statement, "Diane"), description: statement, category: "Research", est_minutes: null } });
    if (early) { await rewrite(); await press(); } else { await press(); await rewrite(); }
    await va("submitEvent", { event_id: first, checks: CHECKS });
    assert.ok(comps.description.endsWith("Skip Ballard. Fremont only."), `${early}: ${comps.description}`);
    await va("submitEvent", { event_id: second, checks: CHECKS });
    assert.deepEqual([comps.status, comps.title], ["received", COMPS.suggested_task.title]);
    assert.ok(comps.description.endsWith("Skip Ballard. Fremont only."), `${early}: ${comps.description}`);
  }
});

test("a newer note about the User under somebody else's label calls no ticket off: it stays in doubt", async () => {
  // V2 of the eighth check: the VA approves the note as the model filed it.
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  for (const f of [factOf(first), factOf(first, 1)]) await va("setVerdict", { fact_id: f.id, verdict: "approved" });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  const tie = (at: number) => ({ section: "next_steps", tag: "Other", supersedes_id: factOf(first, at).id });
  const second = await add(user, "Second call", "text_upload", [{ ...tie(0), subject: "Diane", statement: "Diane will know by Wednesday, December 30 whether the comps hold." }, { ...tie(1), subject: "Connie", statement: "Connie will find the cleaners herself." }]);
  for (const f of [factOf(second), factOf(second, 1)]) await va("setVerdict", { fact_id: f.id, verdict: "approved", suggested_task: null });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([comps.status, cleaners.status], ["received", "cancelled"]);
  const list = await va("vaTasks", { agent_id: USER.id }) as unknown as Row[];
  assert.equal(list.find((t) => t.id === comps.id)?.maybe_dropped, "Second call");
});

test("once the older conversation is submitted the ticket is the truth, not the note the VA rewrote there", async () => {
  // W3 of the ninth check: the User edited the ticket after the VA's words had reached it.
  const statement = "The comps are with Diane until Tuesday, December 29.";
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const old = factOf(first);
  await va("setVerdict", { fact_id: old.id, verdict: "edited", statement: old.statement, tag: "User", subject: "Diane", suggested_task: { ...COMPS.suggested_task, description: "Skip Ballard. Fremont only.", est_minutes: null } });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  await user("updateTask", { task_id: comps.id, title: comps.title, description: "Only ranch homes, with photos." });
  const second = await add(user, "Connie called", "text_upload", [{ section: "next_steps", tag: "Other", subject: "Diane", statement, supersedes_id: old.id }]);
  const saved = await va("setVerdict", { fact_id: factOf(second).id, verdict: "edited", statement, tag: "User", subject: "Diane", suggested_task: null });
  assert.equal(saved.suggested_task.description, "Only ranch homes, with photos.");
});

test("a spared ticket is always asked about, and a note thrown out in its own conversation is withdrawn in its own words", async () => {
  const doubt = async (t: Row) => (await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((x) => x.id === t.id)?.maybe_dropped ?? null;
  const newer = (old: Row, statement: string, subject: string | null = "Diane") => ({ section: "next_steps", tag: "Other", subject, statement, supersedes_id: old.id });
  // W4 of the ninth check: declined and submitted, then reopened and approved.
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  await submit(first);
  const second = await add(user, "Connie called", "text_upload", [newer(factOf(first), "Diane will also be sending the comps for a $479,000 list price by Wednesday, December 30."), newer(factOf(first, 1), "Diane will find out about the cleaners by Wednesday, December 30.", null)]);
  await submit(second, [factOf(second).id, factOf(second, 1).id]);
  assert.deepEqual([comps.status, await doubt(comps)], ["received", null]);
  await va("reopenEvent", { event_id: second });
  await submit(second);
  // The second note has no subject and begins with her name: spared as well.
  assert.deepEqual([comps.status, await doubt(comps), cleaners.status, await doubt(cleaners)], ["received", "Connie called", "received", "Connie called"]);
  // Her own answer stands through another check of the conversation.
  await user("keepTask", { task_id: comps.id });
  await va("reopenEvent", { event_id: second });
  await submit(second);
  assert.deepEqual([comps.status, await doubt(comps)], ["received", null]);
});

test("the promise itself thrown out after a newer note spared its ticket: cancelled as not promised", async () => {
  // W5 of the ninth check.
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const second = await add(user, "Connie called", "text_upload", [{ section: "next_steps", tag: "Other", subject: "Diane", statement: "Diane will know by Wednesday, December 30 whether the comps hold.", supersedes_id: factOf(first).id }]);
  await submit(second);
  assert.equal(comps.status, "received");
  await submit(first, [factOf(first).id]);
  assert.equal(comps.status, "cancelled");
  assert.equal(threadOf(comps).at(-1), "Patrick cancelled this. It was not promised.");
});

/* ---------- A User with more than 200 tickets ---------- */

const many = (n: number, status: string, day: string): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: randomUUID(), number: i, project_id: PROJECT, agent_id: USER.id, title: `${status} ${i}`, description: "", category: "Research", status, origin_fact_id: null, origin_event_id: null, eta: null, logged_ms: 0, agent_feedback: null, delivered_at: status === "delivered" ? `${day}T12:00:00Z` : null, created_at: new Date(Date.parse(`${day}T00:00:00Z`) + i * 60000).toISOString() }));

test("every open ticket is in the VA's list however many came after it, and only the newest finished ones are", async () => {
  const list = async () => cutFinished(await va("vaTasks", { agent_id: USER.id }) as unknown as Task[]);
  const [oldest] = many(1, "waiting", "2026-10-01");
  tables.tasks = [oldest, ...many(1, "suggested", "2026-10-02"), ...many(150, "delivered", "2026-11-01"), ...many(50, "cancelled", "2026-11-02"), ...many(210, "received", "2026-12-01"), ...many(3, "dismissed", "2026-12-02")];
  const all = await list();
  assert.deepEqual([all.tasks.length, all.older], [1 + 1 + 200 + 210, false]);
  assert.equal(all.tasks.at(-1)?.id, oldest.id);
  assert.equal(new Set(all.tasks.map((t) => t.id)).size, all.tasks.length);
  assert.ok(all.tasks.every((t, i) => !i || t.created_at <= all.tasks[i - 1].created_at));
  // One finished ticket more, and the oldest of them gives way.
  tables.tasks.push(...many(1, "delivered", "2026-10-05"));
  const cut = await list();
  assert.deepEqual([cut.tasks.length, cut.older], [412, true]);
  assert.deepEqual(new Set(cut.tasks.map((t) => t.id)), new Set(all.tasks.map((t) => t.id)));
});

test("the morning brief knows an old question behind 200 newer tickets", async () => {
  tables.contact_prefs = [{ agent_id: USER.id, phone: null, notify: "off", brief: "email" }];
  tables.notifications = [];
  tables.tasks = [{ ...many(1, "waiting", "2026-10-01")[0], title: "Old question" }, ...many(210, "delivered", "2026-11-01")];
  // The channel is on, and the letter itself fails: what it would have said is on record.
  Object.assign(process.env, { RESEND_API_KEY: "unit-test", EMAIL_FROM: "x@example.invalid" });
  await sendMorningBriefs().finally(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  });
  assert.match(tables.notifications[0]?.body ?? "", /needs your answer: Old question/);
});

/* P1: a detail added to an open promise. What the two texts of a checker did to the day, with the notes the model wrote. */
const HOMES = { ...COMPS, statement: "Diane will email Connie four homes that fit by noon on Friday, December 25.", follow_up_date: "2026-12-25", suggested_task: { title: "Pull four one-story homes", description: "Four that fit, by noon on Friday, December 25.", category: "Listing shortlist" } };
const GARAGE = { ...HOMES, change_type: "changed", follow_up_date: null, statement: "Diane will email Connie four homes that fit, and only homes with a garage.", lines: [2], suggested_task: { title: "Pull one-story homes with a garage", description: "Only homes with a garage.", category: "Listing shortlist" } };
const TEXT_1 = "Diane: I will email you four homes that fit by noon tomorrow.";
const TEXT_2 = "Connie: They all need a garage.\nDiane: Ok, I will only send you homes with a garage.";
async function garage(over: Row = {}, text = TEXT_2, tied = true, between: (ticket: Row) => unknown = () => {}) {
  clean();
  const first = await add(user, "Texts with Connie", "text_upload", [HOMES], [], TEXT_1);
  const [ticket] = tables.tasks;
  await between(ticket);
  const old = factOf(first);
  const second = await add(user, "Texts with Connie, Dec 24", "text_upload", [{ ...GARAGE, ...(tied ? { supersedes_id: old.id } : {}), ...over }], [old.id], text);
  return { first, second, ticket, old };
}

test("P1: a detail added to an open promise keeps its day, on the note and on the ticket", async () => {
  // As the model wrote it for Dale, with the day repeated and left out of its field, and without it in the sentence.
  for (const statement of ["Diane will email Connie four homes that fit by noon on Friday, December 25, and will send only homes with a garage.", GARAGE.statement]) {
    const { second, ticket } = await garage({ statement });
    for (const checked of [false, true]) {
      if (checked) await submit(second);
      assert.deepEqual([tables.tasks.length, ticket.status, factOf(second).follow_up_date, await lists(ticket.id)], [1, "received", "2026-12-25", all("2026-12-25", false)], statement);
      assert.deepEqual(await kinds(second, ticket.id), ["2026-12-25 by noon"], statement);
    }
  }
});

test("P1: the hour of the older promise stays with its day", async () => {
  // Marlene's sales, as the model wrote them.
  const [was, now] = ["Diane will send Connie three recent sales near the Shoreline house by noon on Friday, December 25.", "Diane will send Connie three recent sales near the Shoreline house, limited to houses with a two-car garage and showing the days on market for each, instead of all recent sales."];
  const first = await add(user, "Texts", "text_upload", [{ ...HOMES, statement: was }], [], "Diane: I will send you three recent sales near you by noon tomorrow so we can settle the price.");
  const [ticket] = tables.tasks;
  await submit(first);
  assert.deepEqual(await kinds(first, ticket.id), ["2026-12-25 by noon"]);
  const old = factOf(first).id;
  const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...GARAGE, statement: now, lines: [1, 2], supersedes_id: old }], [old], "Connie: Diane, one more thing on those recent sales. Only houses with a two car garage please, ours has one.\nDiane: Sure, only with a two car garage.");
  assert.deepEqual(await kinds(second, ticket.id), ["2026-12-25 by noon"]);
  await submit(second);
  assert.deepEqual(await kinds(second, ticket.id), ["2026-12-25 by noon"]);
  assert.equal(ticket.description.split("\n")[0], `After "Texts, Dec 24": ${now} Due Friday, December 25.`);
  // The day of a showing stays the day of the showing.
  clean();
  const { ticket: showing } = await ruth();
  const third = await add(user, "Tom wrote", "text_upload", [{ ...SUNDAY, statement: "Diane will set up the second showing of the Wolcott bungalow with the inspector there.", follow_up_date: null, supersedes_id: showing.origin_fact_id }]);
  assert.deepEqual(await kinds(third, showing.id), ["2026-12-27 for 2 PM"]);
});

test("P1: a third conversation keeps the day too, and so does the day she had set by hand", async () => {
  const { second, ticket } = await garage();
  const third = await add(user, "Connie wrote again", "text_upload", [{ ...GARAGE, statement: "Diane will email Connie four homes with a garage and a yard.", lines: [1], supersedes_id: factOf(second).id }], [], "Diane: And a yard, got it.");
  assert.deepEqual([factOf(third).follow_up_date, await kinds(third, ticket.id)], ["2026-12-25", ["2026-12-25 by noon"]]);
  const moved = await garage({}, TEXT_2, true, (t) => user("updateTask", { task_id: t.id, needed_by: "2026-12-30" }));
  assert.deepEqual([factOf(moved.second).follow_up_date, await lists(moved.ticket.id)], ["2026-12-30", all("2026-12-30", false)]);
  assert.deepEqual(await kinds(moved.second, moved.ticket.id), ["2026-12-30 by "]);
});

test("P1: the day goes when the new words move it, call it off or leave it open", async () => {
  for (const [statement, text] of [
    ["Diane will email Connie homes with a garage after the holidays.", "Connie: Ok\nDiane: After the holidays then."],
    ["Diane will email Connie homes with a garage next Tuesday.", "Connie: Ok\nDiane: I will send them next Tuesday."],
    [GARAGE.statement, "Connie: No rush on those, by the way.\nDiane: Ok, I will only send you homes with a garage."],
    [GARAGE.statement, "Connie: Only with a garage.\nDiane: Ok, but I need a few more days."],
    ["Diane will email Connie homes with a garage by 5 PM.", TEXT_2],
    ["Diane will email Connie homes with a garage once the lender answers.", TEXT_2],
  ]) {
    const { second, ticket } = await garage({ statement }, text);
    assert.deepEqual([factOf(second).follow_up_date, await lists(ticket.id)], [null, all(null, false)], `${statement} ${text}`);
  }
  // A new day is the day.
  const moved = await garage({ statement: "Diane will email Connie homes with a garage by Monday, December 28.", follow_up_date: "2026-12-28" }, "Connie: Ok\nDiane: Monday then.");
  assert.deepEqual(await lists(moved.ticket.id), all("2026-12-28", false));
});

test("P1: what waited on the old promise falls back when the new note is declined, and a day the VA takes away stays away", async () => {
  const off = await garage();
  await va("setVerdict", { fact_id: factOf(off.second).id, verdict: "approved", follow_up_date: null });
  assert.deepEqual(await lists(off.ticket.id), all(null, false));
  const { second, ticket, old } = await garage();
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "declined" });
  assert.deepEqual([ticket.origin_fact_id, await lists(ticket.id)], [old.id, all("2026-12-25", false)]);
});

test("P1: a promise of the client keeps its day too, and work that was delivered passes none on", async () => {
  const sign = { section: "next_steps", tag: "Client", subject: "Connie", statement: "Connie will send the survey by noon on Friday, December 25.", follow_up_date: "2026-12-25" };
  const first = await add(user, "Texts", "text_upload", [sign]);
  const second = await add(user, "Texts again", "text_upload", [{ ...sign, statement: "Connie will send the survey with the old plat.", follow_up_date: null, supersedes_id: factOf(first).id }]);
  const [note] = (await va("getEvent", { event_id: second })).facts;
  assert.deepEqual([note.follow_up_date, note.day_kind, note.day_time], ["2026-12-25", "by", "noon"]);
  const done = await garage({}, TEXT_2, true, (t) => Object.assign(t, { status: "delivered", delivered_at: "2026-12-24T20:00:00Z" }));
  assert.equal(factOf(done.second).follow_up_date, null);
});

test("P1: a new note the model only calls settled keeps the day as well", async () => {
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  const old = factOf(first);
  const second = await add(user, "Connie called", "text_upload", [{ ...COMPS, statement: "Diane will send comps with a garage.", follow_up_date: null }], [old.id]);
  const [ticket] = tables.tasks;
  assert.deepEqual([tables.tasks.length, factOf(second).supersedes_id, await lists(ticket.id)], [1, old.id, all("2026-12-28", false)]);
});

/* rs-1: what the two texts of Dale became, with the notes the model wrote. It named no older note and settled none. */
const SHORTLIST = { ...COMPS, statement: "Diane will email Connie four homes that fit by noon, Friday, December 25.", follow_up_date: "2026-12-25", suggested_task: { title: "Build a shortlist of four homes like the one by the park", description: "", category: "Listing shortlist" } };
const ONLY_GARAGE = { ...COMPS, lines: [2], statement: "Diane will send Connie only homes with a garage, four that fit by noon, Friday, December 25.", follow_up_date: null, suggested_task: { title: "Build a shortlist of four homes with a garage like the one by the park", description: "Find four homes for sale similar to the one in the neighborhood by the park", category: "Listing shortlist" } };
const TEXT_3 = "Connie: Tom says they all need a garage.\nDiane: Ok, I will only send you homes with a garage.";

test("rs-1: a promise made anew that the model tied to nothing keeps its one ticket, with its day and hour", async () => {
  for (const statement of [ONLY_GARAGE.statement, "Diane will send Connie only homes with a garage."]) {
    clean();
    const first = await add(user, "Texts with Connie", "text_upload", [SHORTLIST], [], TEXT_1);
    const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...ONLY_GARAGE, statement }], [], TEXT_3);
    const [ticket] = tables.tasks;
    for (const checked of [false, true]) {
      if (checked) for (const event of [first, second]) await submit(event);
      assert.deepEqual([tables.tasks.length, ticket.status, factOf(second).supersedes_id, factOf(second).follow_up_date], [1, "received", factOf(first).id, "2026-12-25"], statement);
      assert.deepEqual([await lists(ticket.id), await kinds(second, ticket.id)], [all("2026-12-25", false), ["2026-12-25 by noon"]], statement);
      // It says what was added.
      assert.ok(ticket.description.startsWith(`After "Texts, Dec 24": ${statement}`), ticket.description);
      assert.ok(threadOf(ticket).at(-1)?.startsWith(`After "Texts, Dec 24": ${statement}`));
    }
  }
});

test("rs-1: with two promises that fit none is taken, and the new ticket has the day its sentence names", async () => {
  await add(user, "Texts with Connie", "text_upload", [SHORTLIST, { ...SHORTLIST, statement: "Diane will email Connie homes with a view by noon, Friday, December 25.", suggested_task: { title: "Build a shortlist of homes with a garage and a view", description: "", category: "Listing shortlist" } }], [], TEXT_1);
  const second = await add(user, "Texts, Dec 24", "text_upload", [ONLY_GARAGE], [], TEXT_3);
  assert.equal(tables.tasks.length, 3);
  const ticket = tables.tasks[2];
  assert.deepEqual([factOf(second).supersedes_id, await lists(ticket.id), await kinds(second, ticket.id)], [null, all("2026-12-25", false), ["2026-12-25 by noon"]]);
});

test("rs-1: in an email only a line of her own is a promise of hers", async () => {
  for (const [speaker, tied] of [["Diane Cole", true], ["Ray Orton", false]] as const) {
    clean();
    const first = await add(user, "Texts with Connie", "text_upload", [SHORTLIST], [], TEXT_1);
    const mail = await add(user, "Re: homes", "text_upload", [], [], TEXT_3);
    Object.assign(tables.events.find((e) => e.id === mail) as Row, { source: "email", status: "failed" });
    tables.transcript_lines.forEach((l) => Object.assign(l, { speaker }));
    answer = { summary: "A summary.", settles: [], speakers: {}, facts: [{ ...ONLY_GARAGE, confidence: 0.9 }] };
    await va("retryEvent", { event_id: mail });
    assert.equal(factOf(mail).supersedes_id, tied ? factOf(first).id : null, speaker);
  }
});

/* anew A1: the model links nothing and settles nothing, and calls the task something else. */
const FOUR = { ...COMPS, statement: "Diane will email Connie the four homes by Monday, December 28 at noon.", follow_up_date: "2026-12-28", suggested_task: { title: "Pull four homes that fit Connie", description: "", category: "Listing shortlist" } };
const FOUR_ANEW = { ...COMPS, statement: "Diane will email Connie the four homes by Tuesday, December 29 at 3 PM.", follow_up_date: "2026-12-29" as string | null, suggested_task: { title: "Send the listings to Connie", description: "", category: "Research" } };

test("anew A1: the same promise with another day, tied to nothing by the model, moves its one ticket", async () => {
  // Also when the model left the day out of its field.
  for (const follow_up_date of ["2026-12-29", null]) {
    clean();
    const first = await add(user, "Texts with Connie", "text_upload", [FOUR], [], "Diane: I will email you the four homes Monday.");
    const [ticket] = tables.tasks;
    const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...FOUR_ANEW, follow_up_date }], [], "Diane: I will email you the four homes Tuesday.");
    for (const checked of [false, true]) {
      if (checked) for (const event of [first, second]) await submit(event);
      assert.deepEqual([tables.tasks.length, tables.tasks[0].id, ticket.status, ticket.origin_fact_id, factOf(second).supersedes_id], [1, ticket.id, "received", factOf(second).id, factOf(first).id]);
      assert.deepEqual([await lists(ticket.id), await kinds(second, ticket.id)], [all("2026-12-29", false), ["2026-12-29 by 3 PM"]]);
      assert.ok(ticket.description.startsWith(`After "Texts, Dec 24": ${FOUR_ANEW.statement}`), ticket.description);
    }
  }
});

test("anew A1: none is tied when two fit, or when the words were said before the open promise", async () => {
  await add(user, "Texts with Connie", "text_upload", [FOUR], []);
  await add(user, "Call with Connie", "text_upload", [{ ...FOUR, statement: "Diane will email Connie the comps by Monday, December 28." }]);
  tables.facts[1].statement = FOUR.statement;
  const third = await add(user, "Texts, Dec 24", "text_upload", [FOUR_ANEW]);
  assert.deepEqual([tables.tasks.length, factOf(third).supersedes_id, factOf(third).follow_up_date], [3, null, "2026-12-29"]);
  clean();
  const newer = await add(user, "Texts with Connie", "text_upload", [FOUR]);
  (tables.events.find((e) => e.id === newer) as Row).occurred_at = "2026-12-26T20:00:00-07:00";
  const older = await add(user, "Older texts", "text_upload", [FOUR_ANEW]);
  assert.deepEqual([tables.tasks.length, tables.tasks[0].origin_fact_id, factOf(older).supersedes_id], [2, factOf(newer).id, null]);
});

test("anew A2: delivered work promised once more after its day is over opens a ticket", async () => {
  const was = { ...FOUR, statement: "Diane will send Connie the new listings by Friday, December 18.", follow_up_date: "2026-12-18" };
  const first = await add(user, "Last week", "text_upload", [was]);
  Object.assign(tables.tasks[0], { status: "delivered", delivered_at: "2026-12-18T20:00:00Z" });
  Object.assign(tables.events[0], { occurred_at: "2026-12-16T20:00:00-07:00" });
  factOf(first).follow_up_date = "2026-12-18";
  await add(user, "This week", "text_upload", [{ ...was, statement: "Diane will send Connie the new listings by Monday, December 28.", follow_up_date: "2026-12-28", supersedes_id: factOf(first).id }]);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["delivered", "received"]);
});

test("seams-8, rs-4 and sw-3: another day for work that was delivered opens and suggests nothing, and new work still opens", async () => {
  const sales = { ...COMPS, statement: "Diane will send Connie three recent sales near 2214 Osage St before Sunday, December 27.", follow_up_date: "2026-12-27", suggested_task: { title: "Pull three recent comparable sales near 2214 Osage St", description: "Before Sunday, December 27.", category: "Research" } };
  const moved = { ...sales, change_type: "changed", statement: "Diane will send Connie three recent sales near 2214 Osage St on Monday, January 4.", follow_up_date: "2027-01-04", suggested_task: { title: "Pull three recent sales near 2214 Osage St", description: "With sale price, sale date and square footage.", category: "Research" } };
  const run = async (status: string, over: Row = {}, was: Row = sales) => {
    clean();
    const first = await add(user, "First meeting", "text_upload", [was]);
    Object.assign(tables.tasks[0], { status, ...(status === "delivered" ? { delivered_at: "2026-12-24T20:00:00Z" } : {}) });
    const second = await add(user, "Connie called", "text_upload", [{ ...moved, ...over, supersedes_id: factOf(first).id }]);
    const seen = tables.tasks.map((t) => t.status);
    await submit(second);
    assert.deepEqual(tables.tasks.map((t) => t.status), seen);
    // The new day stands on the note either way, and Verify says what was delivered.
    const detail = await va("getEvent", { event_id: second });
    assert.deepEqual([detail.facts[0].follow_up_date, detail.handed_over], ["2027-01-04", status === "delivered" ? [{ id: detail.facts[0].id, title: tables.tasks[0].title, at: "2026-12-24T20:00:00Z" }] : []]);
    return seen;
  };
  assert.deepEqual(await run("delivered"), ["delivered"]);
  // Nor when the model calls the same work something else, as it did for Dale.
  assert.deepEqual(await run("delivered", { statement: "Diane will email Connie four homes that fit by Monday, January 4.", suggested_task: { title: "Pull four listings that fit Connie Alvarado's search", description: "", category: "Listing shortlist" } }, SHORTLIST), ["delivered"]);
  assert.deepEqual(await run("received"), ["received"]);
  assert.deepEqual(await run("delivered", { statement: "Diane will send Connie three recent sales near 2214 Osage St with a garage on Monday, January 4." }), ["delivered", "received"]);
});

/* rs2-1: the two texts of Ida, with the notes the model wrote. */
const MAPLE = { ...COMPS, statement: "Diane will send Connie the recent Maplewood sales by Tuesday, December 29.", follow_up_date: "2026-12-29", suggested_task: { title: "Pull recent house sales in Maplewood", description: "", category: "Research" } };
const RIVER = { ...COMPS, lines: [2], statement: "Diane will send Connie the recent Riverside sales.", follow_up_date: null, suggested_task: { title: "Pull recent house sales in Riverside", description: "Pull recent house sales in Riverside so Diane can send them to Connie.", category: "Research" } };
const SISTER = "Connie: My sister is looking at Riverside. What are houses going for over there?\nDiane: I will send you the recent sales in Riverside too.";

test("rs2-1: a second job stands beside the first one, whatever the model links or settles", async () => {
  for (const [links, settles] of [[false, false], [true, false], [true, true], [false, true]]) {
    clean();
    const first = await add(user, "Texts with Connie", "text_upload", [MAPLE], [], "Diane: I will send you the recent sales in Maplewood by Tuesday.");
    const old = factOf(first);
    const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...RIVER, ...(links ? { supersedes_id: old.id, change_type: "changed" } : {}) }], settles ? [old.id] : [], SISTER);
    const [maple, river] = tables.tasks;
    for (const checked of [false, true]) {
      if (checked) for (const event of [first, second]) await submit(event);
      assert.deepEqual(tables.tasks.map((t) => [t.title, t.status]), [[MAPLE.suggested_task.title, "received"], [RIVER.suggested_task.title, "received"]], `${links} ${settles} ${checked}`);
      assert.deepEqual([maple.origin_fact_id, river.origin_fact_id, factOf(second).supersedes_id, old.resolved_at], [old.id, factOf(second).id, null, null]);
      assert.deepEqual([await lists(maple.id), threadOf(maple).length], [all("2026-12-29", false), 1]);
    }
  }
});

test("linked by the model: homes for his mother and sales in Riverside stand beside the older promise, and Riverside instead takes its place", async () => {
  const homes = { ...COMPS, statement: "Diane will send Connie homes by Tuesday, December 29.", follow_up_date: "2026-12-29", suggested_task: { title: "Find homes", description: "", category: "Listing shortlist" } };
  const mother = { ...homes, lines: [2], statement: "Diane will send Connie homes for his mother.", follow_up_date: null, suggested_task: { ...homes.suggested_task, title: "Find homes for his mother" } };
  const run = async (was: Row, now: Row, links: boolean, settles: boolean, text: string) => {
    clean();
    const first = await add(user, "Texts with Connie", "text_upload", [was], [], "Diane: I will send them by Tuesday.");
    const old = factOf(first);
    const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...now, ...(links ? { supersedes_id: old.id, change_type: "changed" } : {}) }], settles ? [old.id] : [], text);
    for (const event of [first, second]) await submit(event);
    return { old, note: factOf(second) };
  };
  for (const [links, settles] of [[true, false], [true, true], [false, true]]) for (const [was, now, text] of [
    [homes, mother, "Connie: Tom's mother is looking as well.\nDiane: I will send you some homes for his mother."],
    [MAPLE, RIVER, "Connie: What are houses going for in Riverside?\nDiane: I will send you the recent sales in Riverside."],
  ] as [Row, Row, string][]) {
    const { old, note } = await run(was, now, links, settles, text);
    assert.deepEqual(tables.tasks.map((t) => [t.title, t.status, t.origin_fact_id]), [[was.suggested_task.title, "received", old.id], [now.suggested_task.title, "received", note.id]], `${links} ${settles} ${text}`);
    assert.deepEqual([note.supersedes_id, note.follow_up_date, old.resolved_at, await lists(tables.tasks[0].id)], [null, null, null, all("2026-12-29", false)]);
  }
  const { note, old } = await run(MAPLE, RIVER, true, true, "Connie: Not Maplewood. Can you look in Riverside instead?\nDiane: I will send you the recent sales in Riverside.");
  assert.deepEqual([tables.tasks.length, note.supersedes_id, tables.tasks[0].origin_fact_id], [1, old.id, note.id]);
});

test("linked by the model: a place that an earlier note of the promise named is not new", async () => {
  const first = await add(user, "Texts with Connie", "text_upload", [MAPLE], [], "Diane: I will send you the recent sales in Maplewood by Tuesday.");
  const garage = { ...MAPLE, lines: [1], follow_up_date: null, change_type: "changed", statement: "Diane will send Connie the recent sales with a garage.", suggested_task: { ...MAPLE.suggested_task, title: "Pull recent sales with a garage" } };
  const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...garage, supersedes_id: factOf(first).id }], [], "Diane: Only with a garage, got it.");
  const third = await add(user, "Texts, later", "text_upload", [{ ...garage, statement: "Diane will send Connie the recent Maplewood sales with a garage and a yard.", supersedes_id: factOf(second).id }], [], "Diane: And a yard, got it.");
  assert.deepEqual([tables.tasks.length, factOf(third).supersedes_id, factOf(third).follow_up_date], [1, factOf(second).id, "2026-12-29"]);
});

test("ed2-7: the ticket keeps the day of a promise that a later talk only repeats", async () => {
  const mail = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will email the lender about the $20,000 down payment gift by Tuesday, December 29.", follow_up_date: "2026-12-29" as string | null, suggested_task: { title: "Draft the email to the lender about the down payment gift", description: "Say that the gift is $20,000.", category: "Follow-up draft" } };
  for (const [last, day] of [["I will write February 5 into the offer.", "2026-12-29"], ["And I will send it on Thursday instead.", null]] as const) {
    clean();
    const first = await add(user, "First talk", "text_upload", [mail], [], "Diane: I will send the lender an email about that by Tuesday, December 29.");
    await submit(first);
    const second = await add(user, "Second talk", "text_upload", [{ ...mail, lines: [2], follow_up_date: null, supersedes_id: factOf(first).id, change_type: "changed", statement: "Diane will put the $30,000 down payment gift into the email to the lender." }], [factOf(first).id], `Connie: It is $30,000 now, not $20,000.\nDiane: Good to know. I will put that into the email to the lender.\nConnie: Thank you.\nDiane: ${last}`);
    await submit(second);
    const { tasks } = await va("getProject", { project_id: PROJECT });
    assert.deepEqual(tasks.map((t: Row) => t.promised), [day], last);
    // Checked again, nothing changes.
    await va("reopenEvent", { event_id: second });
    await submit(second);
    assert.deepEqual((await va("getProject", { project_id: PROJECT })).tasks.map((t: Row) => t.promised), [day], last);
  }
});

test("ed2-7: a promise to write loses its day once the User says another one", async () => {
  const mail = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will write to the lender about the $20,000 gift by Tuesday, December 29.", follow_up_date: "2026-12-29" as string | null, suggested_task: { title: "Draft the letter to the lender", description: "Say that the gift is $20,000.", category: "Follow-up draft" } };
  for (const [last, day] of [["I will write on Thursday, not Tuesday.", null], ["I will write to him on Thursday.", null], ["I will write February 5 into the offer.", "2026-12-29"]] as const) {
    clean();
    const first = await add(user, "First talk", "text_upload", [mail], [], "Diane: I will write to the lender about that by Tuesday, December 29.");
    await submit(first);
    const second = await add(user, "Second talk", "text_upload", [{ ...mail, lines: [2], follow_up_date: null, supersedes_id: factOf(first).id, change_type: "changed", statement: "Diane will write to the lender about the $30,000 gift." }], [factOf(first).id], `Connie: It is $30,000 now, not $20,000.\nDiane: Good to know. I will write to the lender about the $30,000.\nConnie: Thank you.\nDiane: ${last}`);
    await submit(second);
    assert.deepEqual((await va("getProject", { project_id: PROJECT })).tasks.map((t: Row) => t.promised), [day], last);
  }
});

test("ub2s-1: what could be prepared for a visit is only suggested, and an errand opens its work", async () => {
  const packet = { title: "Prepare the seller disclosure packet", description: "For the visit.", category: "Document prep" };
  for (const [statement, status] of [
    ["Diane will come by the house on Tuesday, December 29 at 4 PM to go over the seller disclosures with Connie.", "suggested"],
    ["Diane will visit Connie at the house on Tuesday, December 29 at 4 PM to go over the seller disclosures.", "suggested"],
    ["Diane will stop by the title company to drop off the check on Tuesday, December 29.", "received"],
    ["Diane will come by the house on Tuesday, December 29 with the seller disclosures.", "received"],
    ["Diane will come by the house on Tuesday, December 29 at 4 PM to review the seller disclosures with Connie.", "suggested"],
    ["Diane will come by Connie and Ray's house on Tuesday, December 29 at 4 PM.", "suggested"],
    ["Diane will stop by the house on Tuesday, December 29, dropping off the disclosures.", "received"],
  ]) {
    clean();
    await add(user, "Texts with Connie", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement, follow_up_date: "2026-12-29", suggested_task: packet }]);
    assert.deepEqual(tables.tasks.map((t) => t.status), [status], statement);
  }
  // What the User asks the assistant for is work, whatever its words.
  clean();
  await add(user, "Note", "note", [{ section: "next_steps", tag: "Request", subject: "Diane", statement: "Diane will come by the house on Tuesday, December 29.", suggested_task: packet }]);
  assert.deepEqual(tables.tasks.map((t) => t.status), ["received"]);
});

test("uc2j-7: a note with only a person and a number is not the last conversation in the User's list", async () => {
  const at = (event: string, occurred_at: string) => Object.assign(tables.events.find((e) => e.id === event) as Row, { occurred_at });
  const last = async (who = user) => (await who("listProjects", who === va ? { agent_id: USER.id } : {}) as unknown as Row[])[0].last_activity;
  const DALE = { section: "people", tag: "Vendor", subject: "Dale Voss", statement: "Dale Voss is the inspector, at 206 555 0142." };
  // The only thing there is counts, as on the client's page.
  const only = await add(user, "Dale", "note", [DALE]);
  at(only, "2026-12-20T18:00:00Z");
  assert.equal(await last(), "2026-12-20T18:00:00Z");
  const call = await add(user, "Call", "text_upload", [{ section: "timeline", tag: "Other", statement: "The photos are on Monday, December 28." }]);
  at(call, "2026-12-24T18:00:00Z");
  const typed = await add(user, "Dale's number", "note", [DALE]);
  at(typed, "2026-12-26T18:00:00Z");
  assert.deepEqual([await last(), await last(va)], ["2026-12-24T18:00:00Z", "2026-12-26T18:00:00Z"]);
  await submit(typed);
  assert.equal(await last(), "2026-12-24T18:00:00Z");
  // One that says something of the deal counts, and so does a call that only names a person.
  tables.facts.push({ ...factOf(typed), id: randomUUID(), section: "timeline", statement: "The inspection is on Monday." });
  assert.equal(await last(), "2026-12-26T18:00:00Z");
  tables.facts.pop();
  Object.assign(tables.events.find((e) => e.id === typed) as Row, { source: "text_upload" });
  assert.equal(await last(), "2026-12-26T18:00:00Z");
  // Nothing came out of it: until the VA has checked it the page says so, and then it passes over it.
  const thanks = await add(user, "Thanks", "note", []);
  at(thanks, "2026-12-27T18:00:00Z");
  assert.equal(await last(), "2026-12-27T18:00:00Z");
  await submit(thanks);
  assert.equal(await last(), "2026-12-26T18:00:00Z");
});

test("vp-1: Ruth has the new day for the letter, and the letter keeps January 4", async () => {
  const letter = { ...COMPS, statement: "Diane will send the stager a letter saying the photos are on Thursday, January 14, by Monday, January 4.", follow_up_date: "2027-01-04" as string | null, suggested_task: { title: "Draft the letter to the stager confirming the photo date", description: "", category: "Follow-up draft" } };
  for (const [reply, day] of [["Thanks, I have the new day for the letter to the stager.", "2027-01-04"], ["Ok, I will tell the stager January 19 in the letter.", "2027-01-04"], ["I need until Wednesday for the letter.", null]]) {
    clean();
    const first = await add(user, "Texts", "text_upload", [letter], [], "Diane: I will send the stager a letter that says the photos are on January 14, by Monday, January 4.");
    const second = await add(user, "More texts", "text_upload", [{ ...letter, lines: [1, 2], change_type: "changed", follow_up_date: null, supersedes_id: factOf(first).id, statement: "Diane will send the stager a letter saying the photos are on Tuesday, January 19 at 10 AM." }], [], `Connie: The photographer moved the photos to Tuesday, January 19 at 10 AM.\nDiane: ${reply}`);
    const [note] = (await va("getEvent", { event_id: second })).facts;
    assert.deepEqual([tables.tasks.length, note.follow_up_date, otherDays(note, "2026-12-23")], [1, day, day ? ["2027-01-19"] : []], reply as string);
  }
});

test("rs2-2: the house by the park keeps the noon of the four homes", async () => {
  const first = await add(user, "Texts with Connie", "text_upload", [SHORTLIST], [], TEXT_1);
  const second = await add(user, "Texts, Dec 24", "text_upload", [{ ...ONLY_GARAGE, statement: "Diane will send Connie only homes with a garage, four homes that fit like the house by the park.", supersedes_id: factOf(first).id }], [factOf(first).id], TEXT_3);
  assert.deepEqual([tables.tasks.length, await lists(tables.tasks[0].id), await kinds(second, tables.tasks[0].id)], [1, all("2026-12-25", false), ["2026-12-25 by noon"]]);
});

test("rv2-3: the photos moved and the letter did not, also when the model takes the day of the photos for its own", async () => {
  for (const follow_up_date of [null, "2027-01-19"]) {
    clean();
    const letter = { ...COMPS, statement: "Diane will send the stager a letter saying the photos are on Thursday, January 14 by Monday, January 4.", follow_up_date: "2027-01-04", suggested_task: { title: "Draft the letter to the stager confirming the photo date", description: "", category: "Follow-up draft" } };
    const first = await add(user, "Meeting", "text_upload", [letter], [], "Diane: I will send the stager a letter that says the photos are on January 14, by Monday, January 4.");
    const second = await add(user, "Connie wrote", "text_upload", [{ ...letter, lines: [1, 2], change_type: "changed", follow_up_date, supersedes_id: factOf(first).id, statement: "Diane will send the stager a letter saying the photos are on Tuesday, January 19 at 10 AM." }], [], "Connie: The photographer moved the photos to Tuesday, January 19 at 10 AM.\nDiane: Thanks, I have the new day.\nDiane: The offer terms for 40 Oak Street will take longer. You will have them by Tuesday, January 5 instead of December 31.\nConnie: That is fine.");
    const [ticket] = tables.tasks;
    assert.deepEqual([tables.tasks.length, factOf(second).follow_up_date, await lists(ticket.id)], [1, "2027-01-04", all("2027-01-04", false)]);
    const [note] = (await va("getEvent", { event_id: second })).facts;
    assert.deepEqual(otherDays(note, "2026-12-23"), ["2027-01-19"]);
    // The VA takes the other day, and then nothing is left to choose.
    const saved = await va("setVerdict", { fact_id: note.id, day_only: true, follow_up_date: "2027-01-19" });
    assert.deepEqual([otherDays(saved as never, "2026-12-23"), await lists(ticket.id)], [[], all("2027-01-19", false)]);
  }
});

test("rs2-6, sw2-1 and left by anew: what she has already opens nothing by itself, and Verify offers it with what was delivered", async () => {
  const run = async (was: Row, now: Row, take = true) => {
    clean();
    const first = await add(user, "First meeting", "text_upload", [was]);
    Object.assign(tables.tasks[0], { status: "delivered", delivered_at: "2026-12-22T20:00:00Z" });
    const second = await add(user, "Connie called", "text_upload", [{ ...now, supersedes_id: factOf(first).id }]);
    if (tables.tasks.length > 1) return tables.tasks.map((t) => t.status);
    const detail = await va("getEvent", { event_id: second });
    const [note] = detail.facts;
    assert.deepEqual([note.suggested_task, detail.ticketed, detail.handed_over], [null, [], [{ id: note.id, title: tables.tasks[0].title, at: "2026-12-22T20:00:00Z" }]]);
    if (take) {
      // The VA presses Suggest a ticket and saves it: Submit sends it to the User.
      await va("setVerdict", { fact_id: note.id, verdict: "approved", suggested_task: { title: "Pull them again", description: "", category: "Research" } });
      assert.equal((await va("submitEvent", { event_id: second, checks: CHECKS })).suggested_tasks, 1);
    } else await submit(second);
    return tables.tasks.map((t) => t.status);
  };
  const sales = { ...COMPS, statement: "Diane will send three recent sales near 412 Alder Ct by Tuesday, December 29.", follow_up_date: "2026-12-29" as string | null, suggested_task: { title: "Pull three recent comparable sales near 412 Alder Ct", description: "", category: "Research" } };
  const moved = { ...sales, statement: "Diane will send Connie three recent sales near 412 Alder Ct by Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: { ...sales.suggested_task, title: "Pull three recent sales near 412 Alder Ct" } };
  assert.deepEqual(await run(sales, moved, false), ["delivered"]);
  assert.deepEqual(await run(sales, moved), ["delivered", "suggested"]);
  // It had no day the first time.
  assert.deepEqual(await run({ ...sales, statement: "Diane will send three recent sales near 412 Alder Ct.", follow_up_date: null }, moved), ["delivered", "suggested"]);
  // The update of the next week is new work.
  const update = { ...COMPS, statement: "Diane will send Connie a market update by Friday, January 1.", follow_up_date: "2027-01-01", suggested_task: { title: "Write the market update", description: "", category: "Research" } };
  assert.deepEqual(await run(update, { ...update, statement: "Diane will send Connie a market update by Friday, January 8.", follow_up_date: "2027-01-08" }), ["delivered", "received"]);
});

/** What the brief says today, with this VA as her assistant. The letter itself fails, and what it would have said is on record. */
async function briefToday(): Promise<string> {
  tables.contact_prefs = [{ agent_id: USER.id, phone: null, notify: "off", brief: "email" }];
  tables.notifications = [];
  Object.assign(process.env, { RESEND_API_KEY: "unit-test", EMAIL_FROM: "x@example.invalid" });
  await sendMorningBriefs().finally(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
  });
  return tables.notifications[0]?.body ?? "";
}

test("S5 and S6: the brief carries the whole question, and names the VA who asked", async () => {
  const second = person("va", "Paolo Santos");
  tables.profiles.push(second as unknown as Row);
  tables.assignments = [{ agent_id: USER.id, va_id: VA.id, created_at: "2026-11-30T17:10:00+00:00" }, { agent_id: USER.id, va_id: second.id, created_at: "2026-12-24T02:25:30+00:00" }];
  const statement = "Walter Nance is pre-approved with First Harbor Lending for up to $720,000 on a 30 year fixed loan at 6.1 percent, and he would like to stay under $4,300 a month including the HOA, the taxes and the insurance.";
  const question = "Does that still hold after his job change?";
  const event = await add(user, "Texts", "text_upload", [{ section: "budget", tag: "Financing", statement }]);
  const fact_id = factOf(event).id;
  await va("setVerdict", { fact_id, verdict: "insufficient" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  for (const [who, name] of [[va, "Patrick"], [as(second), "Paolo"]] as const) {
    await who("setQuestion", { fact_id, question: null });
    await who("setQuestion", { fact_id, question });
    tables.tasks = [{ ...many(1, "in_progress", "2026-12-20")[0], title: "Update the list" }];
    tables.task_messages = [];
    await who("sendTaskMessage", { task_id: tables.tasks[0].id, body: "Which three?", ask: true });
    const body = await briefToday();
    assert.match(body, new RegExp(`\\n1\\. ${name} asks: Walter Nance is pre-approved .*\\.\\.\\. Does that still hold after his job change\\? \\(Connie Alvarado\\)\\n`));
    assert.match(body, new RegExp(`\\n2\\. ${name} needs your answer: Update the list \\(Connie Alvarado\\)\\nAnswer in Notique: `));
  }
});

test("L6: no check of a watch starts that the end of the daily job could cut off", async () => {
  const watch = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, condition: "The rate falls under 6 percent", status: "active", last_checked_at: null, last_result: null, task_id: null, created_at: "2026-12-01T00:00:00Z" };
  answer = { met: false, summary: "Not yet.", sources: [] };
  tables.watches = [{ ...watch }];
  assert.deepEqual(await runDueWatches(Date.now() + 229000), { checked: 0, met: 0, skipped: 1, failed: 0 });
  assert.equal(tables.watches[0].last_checked_at, null);
  assert.deepEqual(await runDueWatches(Date.now() + 235000), { checked: 1, met: 0, skipped: 0, failed: 0 });
  assert.ok(tables.watches[0].last_checked_at);
});

test("the daily job says that watches did not work when every check failed, and not for one", async () => {
  const { GET } = await import("@/app/api/cron/daily/route");
  process.env.CRON_SECRET = "unit-test-secret";
  const run = async () => (await GET(new Request("http://app.invalid/api/cron/daily", { headers: { authorization: "Bearer unit-test-secret" } }))).json();
  const watch = (condition: string) => ({ id: randomUUID(), project_id: PROJECT, agent_id: USER.id, condition, status: "active", last_checked_at: null, last_result: null, task_id: null, created_at: "2026-12-01T00:00:00Z" });
  // An answer without a summary is no answer.
  answer = {};
  tables.job_runs = [];
  tables.watches = [watch("The rate falls"), watch("The permit comes")];
  const body = await run();
  assert.deepEqual([body.failed, body.watches], [["watches"], { checked: 2, met: 0, skipped: 0, failed: 2 }]);
  // One of them has nobody to ask for, so only that one fails.
  answer = { met: false, summary: "Not yet.", sources: [] };
  tables.watches = [watch("The rate falls"), { ...watch("The permit comes"), agent_id: randomUUID() }];
  const next = await run();
  assert.deepEqual([next.failed, next.watches], [[], { checked: 2, met: 0, skipped: 0, failed: 1 }]);
});

/* ---------- What a ticket picks up ---------- */

test("the ticket shows what a later conversation asked, checked or not, and changes nothing on it", async () => {
  const question = (statement: string) => ({ section: "questions", statement });
  const first = await add(user, "First meeting", "text_upload", [COMPS, question("Does the shed stay?")]);
  const [ticket] = tables.tasks;
  await submit(first);
  const second = await add(user, "Connie called", "text_upload", [question("Does she want the comps by square foot?")]);
  const before = JSON.stringify([ticket, tables.task_messages]);
  const read = () => va("clientQuestions", { task_id: ticket.id });
  assert.deepEqual((await read()).questions.map((x: Row) => [x.statement, x.event_id, x.event_title, x.state]), [["Does she want the comps by square foot?", second, "Connie called", "unverified"], ["Does the shed stay?", first, "First meeting", "verified"]]);
  assert.equal(JSON.stringify([ticket, tables.task_messages]), before);
  // One the VA cannot answer stays on the list. It waits on the User from the moment the conversation is submitted.
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "insufficient" });
  const state = async () => (await read()).questions.map((x: Row) => [x.event_title, x.state]);
  assert.deepEqual(await state(), [["Connie called", "unverified"], ["First meeting", "verified"]]);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual(await state(), [["Connie called", "waiting"], ["First meeting", "verified"]]);
  // One that is answered is gone, here as on the client page.
  await va("resolveFact", { fact_id: tables.facts.find((f) => f.statement === "Does the shed stay?")?.id });
  assert.equal((await read()).questions.length, 1);
  await assert.rejects(user("clientQuestions", { task_id: ticket.id }), /only available to the VA team/);
});

test("everyone is told whether this site has email, and the Email page counts the emails of the week", async (t) => {
  const env = process.env.NODE_ENV;
  t.after(() => {
    Object.assign(process.env, { NODE_ENV: env });
    if (env === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    delete process.env.PRACTICE_MAIL;
  });
  const told = async () => [(await user("me", {})).mail, (await va("me", {})).mail];
  assert.deepEqual(await told(), [true, true]);
  Object.assign(process.env, { NODE_ENV: "production" });
  assert.deepEqual(await told(), [false, false]);
  process.env.PRACTICE_MAIL = "on";
  assert.deepEqual(await told(), [true, true]);

  const count = async () => (await va("vaQueue", { agent_id: USER.id })).sources;
  await add(user, "Texts", "text_upload", []);
  assert.deepEqual(await count(), { email: { count_week: 0, last_at: null } });
  await add(user, "Email one", "note", []);
  await add(user, "Email two", "note", []);
  const [, one, two] = tables.events;
  one.source = two.source = "email";
  one.created_at = new Date(Date.now() - 3600000).toISOString();
  two.created_at = new Date(Date.now() - 9 * 24 * 3600000).toISOString();
  assert.deepEqual(await count(), { email: { count_week: 1, last_at: one.created_at } });
});

stillDay("rf3-3, va13j-7: Today and the number beside Check-in count only what the check-in would ask now", async () => {
  clean();
  tables.notifications = [];
  const later = (hours: number) => mock.timers.setTime((clock += hours * 3600000));
  const row = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "checkins").items.map((i: Row) => i.reason);
  // The two and what the page would put in its message are always the same.
  const counted = async () => {
    const open = (await va("vaCheckin", { agent_id: USER.id })).items.filter(askable).length;
    assert.equal((await va("vaCounts", { agent_id: USER.id })).checkin, open);
    assert.deepEqual(await row(), open ? [`${open} ${open === 1 ? "thing" : "things"} to ask`] : []);
    return open;
  };
  const talk = await add(user, "First call", "text_upload", [{ section: "timeline", tag: "Other", statement: "Connie moves in March." }]);
  await va("setVerdict", { fact_id: factOf(talk).id, verdict: "insufficient", question: "Is it March 2027?" });
  later(20);
  await va("submitEvent", { event_id: talk, checks: CHECKS });
  assert.equal(await counted(), 0);
  // Asked on a ticket as well, a moment later.
  const { id } = await user("createTask", { project_id: PROJECT, title: "Compare two rates" });
  await va("sendTaskMessage", { task_id: id, body: "Which two?", ask: true });
  assert.equal(await counted(), 0);
  // The day after, both wait for the check-in. One the User was told of that very day is not asked again.
  later(24);
  assert.equal(await counted(), 2);
  tables.notifications.push({ id: randomUUID(), agent_id: USER.id, kind: "notes", channel: "email", status: "sent", event_id: talk, task_id: null, send_at: new Date(clock).toISOString(), created_at: new Date(clock).toISOString() });
  assert.equal(await counted(), 1);
  tables.notifications.push({ id: randomUUID(), agent_id: USER.id, kind: "question", channel: "hand", status: "sent", event_id: null, task_id: id, send_at: new Date(clock).toISOString(), created_at: new Date(clock).toISOString() });
  assert.equal(await counted(), 0);
  later(24);
  assert.equal(await counted(), 2);
  // A question nobody answers for days stays counted. One with an answer goes.
  await user("sendTaskMessage", { task_id: id, body: "The 15 and the 30 year." });
  assert.equal(await counted(), 1);
  clean();
  tables.notifications = [];
});

test("va1s-5: the check-in raises work the AI suggested only once its conversation is checked", async () => {
  clean();
  tables.notifications = [];
  const day = Date.now() - 24 * 3600000;
  const [talk, hers] = [randomUUID(), randomUUID()];
  tables.events.push({ id: talk, agent_id: USER.id, project_id: PROJECT, title: "Call", status: "ready", occurred_at: new Date(day).toISOString(), created_at: new Date(day).toISOString() });
  const idea = (origin_event_id: string | null, over: Row = {}) => ({ id: randomUUID(), number: 1, project_id: PROJECT, agent_id: USER.id, title: "Draft the loan statement request", description: "", status: "suggested", origin_event_id, origin_fact_id: null, created_by: null, agent_feedback: null, eta: null, assigned_at: null, delivered_at: null, created_at: new Date(day).toISOString(), ...over });
  const [read, made] = [idea(talk), idea(null, { created_by: VA.id, title: "Order the sign" })];
  tables.tasks.push(read, made, idea(null, { id: hers, status: "waiting", title: "Compare two rates" }));
  // The page, the number in the sidebar and Today say the same.
  const raised = async () => {
    const [page, side, today] = [await va("vaCheckin", { agent_id: USER.id }), await va("vaCounts", { agent_id: USER.id }), await va("vaWorklist", {})];
    const reason = today.groups.find((g: Row) => g.key === "checkins").items[0].reason;
    assert.deepEqual([side.checkin, reason], [page.items.length, `${page.items.length} things to ask`]);
    return page.items.filter((it: Row) => it.kind === "suggested").map((it: Row) => it.id).sort();
  };
  for (const status of ["ready", "in_review", "escalated"]) {
    tables.events[0].status = status;
    assert.deepEqual(await raised(), [made.id], status);
  }
  tables.events[0].status = "submitted";
  assert.deepEqual(await raised(), [read.id, made.id].sort());
  clean();
});

test("a page opened before the release can still read the answers of Conversations and Check-in", async () => {
  const queue = await va("vaQueue", { agent_id: USER.id });
  assert.deepEqual([queue.agent.name, queue.agent.timezone, queue.ticketsDue, queue.stats], [USER.name, USER.timezone, [], { overdue: 0, dueSoon: 0, dueToday: 0, verifiedThisWeek: 0 }]);
  assert.equal((await va("vaCheckin", { agent_id: USER.id })).message, "");
});

/* ---------- What a ticket was made from, and what has changed since ---------- */

test("an ETA given before the day moved is not shown to the User until the VA gives one again", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const older = async () => [(await va("getTask", { task_id: comps.id })).task.eta_older, (await user("listProjects", {}) as unknown as Row[])[0].with_assistant[0].eta_older];
  const eta = "2027-01-05T22:00:00.000Z";
  await va("setTaskEta", { task_id: comps.id, eta });
  assert.deepEqual(await older(), [false, false]);
  await va("updateTask", { task_id: comps.id, needed_by: "2027-01-08" });
  assert.deepEqual([comps.eta, await older()], [eta, [true, true]]);
  // The same time again, meant for the new day. The thread says nothing about it.
  await va("setTaskEta", { task_id: comps.id, eta });
  assert.deepEqual([await older(), threadOf(comps).filter((m) => /ETA/.test(m))], [[false, false], []]);
  assert.equal(tables.audit_log.filter((a) => a.action === "task.eta").length, 2);
  await va("setTaskEta", { task_id: comps.id, eta });
  assert.equal(tables.audit_log.filter((a) => a.action === "task.eta").length, 2);
});

test("a draft remembers the request it was written from", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  answer = { draft: "Three sales.", gaps: [] };
  const changed = async () => (await va("getTask", { task_id: comps.id })).draft.request_changed;
  await va("redraftTask", { task_id: comps.id });
  assert.equal(await changed(), false);
  // Typing in the draft changes nothing about the request.
  await va("saveDraftText", { task_id: comps.id, body: "Three sales near Elm." });
  assert.equal(await changed(), false);
  await va("updateTask", { task_id: comps.id, needed_by: "2027-01-08" });
  assert.equal(await changed(), true);
  // The database writes over the one row of a ticket.
  tables.task_drafts = [];
  await va("redraftTask", { task_id: comps.id });
  assert.equal(await changed(), false);
  // rv-2: a line the product wrote in front of the request is no change of it. Other words are.
  const own = comps.description;
  comps.description = `Diane set the day to Friday, January 8.\n\n${COMPS.suggested_task.description}`;
  assert.equal(await changed(), false);
  comps.description = `${own} And two that are pending.`;
  assert.equal(await changed(), true);
  // One written before this was kept says nothing.
  tables.audit_log = tables.audit_log.filter((a) => a.action !== "task.draft");
  assert.equal(await changed(), false);
});

test("rv-2: a delivered request that is open again gets no line about a day that did not move", async () => {
  for (const [who, line] of [[user, "Diane asked for changes."], [va, "Patrick reopened this request."]] as const) {
    clean();
    const { id } = await user("createTask", { project_id: PROJECT, title: "Pull three recent sales", description: "Near Tulsa St.", needed_by: "2027-01-08" });
    const task = tables.tasks.find((t) => t.id === id) as Row;
    answer = { draft: "Three sales.", gaps: [] };
    await va("redraftTask", { task_id: id });
    tables.files.push({ id: randomUUID(), task_id: id, project_id: PROJECT, name: "Sales", kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
    await va("deliverTask", { task_id: id });
    // The log of these tests runs ahead of the clock.
    task.delivered_at = new Date((clock += 1000)).toISOString();
    await who("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
    assert.deepEqual([task.status, task.description, threadOf(task).at(-1)], ["in_progress", "Near Tulsa St.", line]);
    assert.equal((await va("getTask", { task_id: id })).draft.request_changed, false);
    // One that moved while it was delivered is told.
    Object.assign(task, { status: "delivered", delivered_at: new Date(clock).toISOString() });
    tables.audit_log.push({ id: randomUUID(), actor_id: USER.id, action: "task.needed_by", object_type: "task", object_id: id, detail: { needed_by: "2027-01-11", before: "2027-01-08" }, at: new Date((clock += 1000)).toISOString() });
    await who("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
    assert.equal(task.description, "Diane changed the day from Friday, January 8 to Monday, January 11.\n\nNear Tulsa St.");
    assert.equal((await va("getTask", { task_id: id })).draft.request_changed, true);
  }
});

test("hd-1: a long message and a long note for changes arrive whole, and one that is too long is refused before anything changes", async () => {
  const { id } = await user("createTask", { project_id: PROJECT, title: "Pull three recent sales" });
  const task = tables.tasks.find((t) => t.id === id) as Row;
  const [long, tooLong] = [`${"word ".repeat(1360)}stop`, `${"word ".repeat(4000)}stop`];
  for (const who of [user, va]) {
    await who("sendTaskMessage", { task_id: id, body: long });
    assert.equal(threadOf(task).at(-1), long);
    await assert.rejects(who("sendTaskMessage", { task_id: id, body: tooLong }), { message: "Message is too long. Shorten it by 4 characters." });
  }
  Object.assign(task, { status: "delivered", delivered_at: "2026-12-24T17:00:00.000Z" });
  const before = threadOf(task).length;
  await assert.rejects(user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: tooLong }), { message: "Your note is too long. Shorten it by 4 characters." });
  assert.deepEqual([task.status, threadOf(task).length], ["delivered", before]);
  await user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: long });
  assert.deepEqual([task.status, ...threadOf(task).slice(-2)], ["in_progress", long, "Diane asked for changes."]);
  // Sent again after a lost answer, the same long note is the one that arrived.
  const after = threadOf(task).length;
  await user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: long });
  assert.equal(threadOf(task).length, after);
  await assert.rejects(user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: `${long} now` }), { message: "This request is not delivered yet." });
});

test("also-p5: a note for changes that is not stored is not passed over in silence", async () => {
  const { id } = await user("createTask", { project_id: PROJECT, title: "Pull three recent sales" });
  const task = tables.tasks.find((t) => t.id === id) as Row;
  Object.assign(task, { status: "delivered", delivered_at: "2026-12-24T17:00:00.000Z" });
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => (String(init?.body).includes('"body":"Two bedrooms') ? Response.json({ message: "down" }, { status: 500 }) : real(input, init));
  try {
    await assert.rejects(user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: "Two bedrooms, not three." }));
  } finally {
    globalThis.fetch = real;
  }
  // Nothing was given up: the work is still there to be sent back, with the words.
  assert.equal(task.status, "delivered");
  await user("setTaskFeedback", { task_id: id, feedback: "revision_requested", note: "Two bedrooms, not three." });
  assert.equal(threadOf(task).filter((m) => m === "Two bedrooms, not three.").length, 1);
});

/* V31: the offer terms. She corrected the price while the first draft was there, and the rewrite kept the old one. */
const TERMS = { ...COMPS, statement: "Diane will send Connie the offer terms in plain words on Friday, December 25 so they can read them before signing.", follow_up_date: "2026-12-25", suggested_task: { title: "Draft the plain-language offer terms for Harbor Street", description: "Summarize the offer terms for the Harbor Street house at $485,000 in plain words that Connie can read before signing.", category: "Document prep" } };
const OFFERED = { section: "budget", tag: "Budget", statement: "Connie is comfortable offering $485,000 for the Harbor Street house." };
const draftOf = (id: string) => va("getTask", { task_id: id }).then((d) => d.draft.request_changed as boolean);
/** Writes the draft. The database writes over the one row of a ticket, and the log of these tests runs ahead of the clock. */
async function redraft(id: string) {
  tables.task_drafts = [];
  await va("redraftTask", { task_id: id });
  tables.audit_log.filter((a) => a.action === "task.draft").at(-1)!.detail.read_at = new Date((clock += 1000)).toISOString();
}

test("V31: a number the User corrected makes the draft older, and Rewrite writes with hers, checked or not", async () => {
  const event = await add(user, "Texts", "text_upload", [OFFERED, TERMS]);
  const [ticket] = tables.tasks;
  answer = { draft: "An offer of $485,000.", gaps: [] };
  await redraft(ticket.id);
  assert.equal(await draftOf(ticket.id), false);
  const price = tables.facts.find((f) => f.section === "budget") as Row;
  await user("correctFact", { fact_id: price.id, statement: "Connie is comfortable offering $480,000 for the Harbor Street house." });
  assert.equal(await draftOf(ticket.id), true);
  answer = { draft: "An offer of $480,000.", gaps: [] };
  for (const checked of [false, true]) {
    if (checked) await submit(event);
    await redraft(ticket.id);
    const sent = JSON.parse(asked.user);
    assert.ok(sent.request.details.startsWith("Corrected by Diane: Connie is comfortable offering $480,000 for the Harbor Street house.\n\n"), sent.request.details);
    assert.doesNotMatch(asked.user, /485,000/);
    assert.ok(sent.verified_facts.includes("budget: Connie is comfortable offering $480,000 for the Harbor Street house."), sent.verified_facts.join());
    assert.equal(await draftOf(ticket.id), false);
  }
});

/* rv2-1: the counter offer. She corrected the price on the promise the ticket itself was opened from. */
const COUNTER = { ...COMPS, statement: "Diane will write a counter offer letter to the buyer's agent for 12 Cedar Lane at $615,000 by Saturday, January 2.", follow_up_date: "2027-01-02", suggested_task: { title: "Draft the counter offer letter to the buyer's agent for 12 Cedar Lane", description: "Counter offer price is $615,000 for 12 Cedar Lane. Diane will review and send it to the buyer's agent.", category: "Document prep" } };
const ticketOf = async (who: typeof user, id: string) => (await who("getTask", { task_id: id })).task;
/** ~old~new, as both screens show the instruction. */
const struck = (t: Row) => amountParts(t.description, t.changed_since, t.corrected ? [t.corrected] : [], "2026-12-25", t as Task).map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
const oldIn = async (id: string) => { const { draft } = await va("getTask", { task_id: id }); return [draft.request_changed, stillThere(draft.body, draft.corrected_away).map((g) => [g.is, g.now])]; };

test("rv2-1: a price she corrected on the ticket's own promise is struck, the rewrite reads only hers, and a draft that keeps the old one is named", async () => {
  const event = await add(user, "Texts", "text_upload", [COUNTER]);
  const [ticket] = tables.tasks;
  answer = { draft: "My seller proposes a counter offer at $615,000.", gaps: ["Buyer's agent name."] };
  await redraft(ticket.id);
  assert.deepEqual(await oldIn(ticket.id), [false, []]);
  const fix = (price: string) => user("correctFact", { fact_id: factOf(event).id, statement: COUNTER.statement.replace("$615,000", price) });
  await fix("$612,000");
  for (const who of [user, va]) assert.match(struck(await ticketOf(who, ticket.id)), /^Corrected by Diane: [^\n]+ at \$612,000 by Saturday, January 2\.\n\nCounter offer price is ~\$615,000~\$612,000 for 12 Cedar Lane\. /);
  assert.deepEqual(await oldIn(ticket.id), [true, [["$615,000", "$612,000"]]]);
  await redraft(ticket.id);
  assert.match(JSON.parse(asked.user).request.details, /Counter offer price is \$612,000 for 12 Cedar Lane\./);
  assert.doesNotMatch(asked.user, /615,000/);
  // The model wrote the old price once more: nothing changed since, and the point says which price it is.
  assert.deepEqual(await oldIn(ticket.id), [false, [["$615,000", "$612,000"]]]);
  await va("saveDraftText", { task_id: ticket.id, body: "My seller proposes a counter offer at $612,000." });
  assert.deepEqual(await oldIn(ticket.id), [false, []]);
  // A second correction: neither of the two older prices may stay, also after the VA has checked it.
  await fix("$610,000");
  assert.deepEqual(await oldIn(ticket.id), [true, [["$612,000", "$610,000"]]]);
  await submit(event);
  await redraft(ticket.id);
  assert.doesNotMatch(asked.user, /61[25],000/);
  assert.deepEqual(await oldIn(ticket.id), [false, [["$615,000", "$610,000"]]]);
  answer = { draft: "A counter offer at $610,000.", gaps: [] };
  await redraft(ticket.id);
  assert.deepEqual(await oldIn(ticket.id), [false, []]);
});

stillDay("rv2-1: a day she corrected on the promise goes to the model as it is now, and a draft that names the old one is named", async () => {
  const run = async (others: Row[]) => {
    clean();
    const event = await add(user, "Texts", "text_upload", [{ ...COUNTER, suggested_task: { ...COUNTER.suggested_task, description: "Send the counter offer letter to the buyer's agent by Saturday, January 2." } }, ...others]);
    const ticket = tables.tasks[0];
    await user("correctFact", { fact_id: factOf(event).id, statement: COUNTER.statement.replace("Saturday, January 2", "Monday, January 4"), follow_up_date: "2027-01-04" });
    answer = { draft: "Please answer by January 2.", gaps: [] };
    await redraft(ticket.id);
    return ticket.id as string;
  };
  const id = await run([]);
  assert.match(JSON.parse(asked.user).request.details, /by Monday, January 4\.$/);
  assert.deepEqual(await oldIn(id), [false, [["January 2", "Monday, January 4"]]]);
  // That day also stands for something else, so the draft may mean that.
  assert.deepEqual(await oldIn(await run([{ section: "timeline", tag: "Deadline", statement: "The lease ends on January 2." }])), [false, []]);
});

test("rv2-1: a price in another note that she corrected is named in the draft too", async () => {
  await add(user, "Texts", "text_upload", [OFFERED, TERMS]);
  const [ticket] = tables.tasks;
  const price = tables.facts.find((f) => f.section === "budget") as Row;
  for (const now of ["$480,000", "$470,000"]) await user("correctFact", { fact_id: price.id, statement: OFFERED.statement.replace("$485,000", now) });
  for (const old of ["$485,000", "$480,000"]) {
    answer = { draft: `An offer of ${old}.`, gaps: [] };
    await redraft(ticket.id);
    assert.deepEqual(await oldIn(ticket.id), [false, [[old, "$470,000"]]]);
  }
});

test("rs2-8: a correction she took back is not newer than the draft, unless the draft was written with it", async () => {
  await add(user, "Texts", "text_upload", [OFFERED, TERMS]);
  const [ticket] = tables.tasks;
  const price = tables.facts.find((f) => f.section === "budget") as Row;
  const say = (now: string) => user("correctFact", { fact_id: price.id, statement: OFFERED.statement.replace("$485,000", now) });
  answer = { draft: "An offer.", gaps: [] };
  await say("$460,000");
  await redraft(ticket.id);
  await say("$470,000");
  assert.equal(await draftOf(ticket.id), true);
  await user("correctFact", { fact_id: price.id, undo: true });
  assert.equal(await draftOf(ticket.id), false);
  await say("$470,000");
  await redraft(ticket.id);
  await user("correctFact", { fact_id: price.id, undo: true });
  assert.equal(await draftOf(ticket.id), true);
});

test("V31: a later conversation that replaces a note under the draft makes it older, and the rewrite reads only the new one", async () => {
  const first = await add(user, "Texts", "text_upload", [OFFERED, TERMS]);
  const [ticket] = tables.tasks;
  answer = { draft: "An offer of $485,000.", gaps: [] };
  await redraft(ticket.id);
  const old = tables.facts.find((f) => f.section === "budget") as Row;
  await add(user, "Connie called", "text_upload", [{ ...OFFERED, statement: "Connie is comfortable offering $480,000 for the Harbor Street house.", supersedes_id: old.id, change_type: "changed", changed_from: "$485,000" }]);
  assert.equal(await draftOf(ticket.id), true);
  answer = { draft: "An offer of $480,000.", gaps: [] };
  await redraft(ticket.id);
  assert.match(asked.user, /After \\"a later conversation\\": Connie is comfortable offering \$480,000/);
  assert.doesNotMatch(asked.user, /485,000/);
  assert.equal(await draftOf(ticket.id), false);
  assert.ok(first);
});

test("V31: a day the draft names and another note moved makes it older", async () => {
  const photos = { ...COMPS, statement: "Photos at 418 Juniper Lane are set for Thursday, January 14 at 1 in the afternoon.", follow_up_date: "2027-01-14", suggested_task: { title: "Confirm the photographer", description: "", category: "Follow-up draft" } };
  const stager = { ...CLEANERS, statement: "Diane will ask two home stagers for a price.", suggested_task: { title: "Draft price request emails to two home stagers for 418 Juniper Lane", description: "Draft one email each to two local home stagers.", category: "Follow-up draft" } };
  const moved = { ...photos, statement: "Diane will shoot the photos at 418 Juniper Lane on Tuesday, January 19 at 2 PM.", follow_up_date: "2027-01-19" };
  const run = async (body: string, others: Row[], change: (note: Row) => unknown) => {
    clean();
    const first = await add(user, "First meeting", "text_upload", [photos, stager, ...others]);
    const letter = tables.tasks.find((t) => t.title.includes("stagers")) as Row;
    answer = { draft: body, gaps: [] };
    await redraft(letter.id);
    assert.equal(await draftOf(letter.id), false);
    await change(tables.facts.find((f) => f.event_id === first && f.statement === photos.statement) as Row);
    return { letter, is: await draftOf(letter.id) };
  };
  const later = (note: Row) => add(user, "Connie called", "text_upload", [{ ...moved, supersedes_id: note.id }]);
  const { letter, is } = await run("The photos are on January 14.", [], later);
  assert.equal(is, true);
  // The rewrite is told, once the request itself names the old day.
  letter.description = "Draft one email each to two local home stagers, before the January 14 photos.";
  await redraft(letter.id);
  assert.ok(JSON.parse(asked.user).request.details.startsWith('After "a later conversation": Diane will shoot the photos at 418 Juniper Lane on Tuesday, January 19 at 2 PM.\n\n'));
  // She moved the day herself, on the note or on the request.
  assert.equal((await run("The photos are on Jan 14.", [], (note) => user("correctFact", { fact_id: note.id, statement: moved.statement, follow_up_date: "2027-01-19" }))).is, true);
  assert.equal((await run("The photos are on Jan 14.", [], () => user("updateTask", { task_id: tables.tasks.find((t) => t.title.includes("photographer"))?.id, needed_by: "2027-01-19" }))).is, true);
  // A draft that does not name the day. One that does is told also where another thing is on that day.
  assert.equal((await run("The photos are in January.", [], later)).is, false);
  assert.equal((await run("The photos are on January 14.", [{ section: "timeline", tag: "Deadline", statement: "The lease ends on January 14." }], later)).is, true);
});

test("a draft whose run was lost says so, and what the VA types by hand is saved", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  tables.task_drafts = [{ task_id: comps.id, status: "working", body: null, gaps: [], error: null, edited_at: null, updated_at: at(2) }];
  const status = async () => (await va("getTask", { task_id: comps.id })).draft.status;
  assert.equal(await status(), "working");
  tables.task_drafts[0].updated_at = at(7);
  assert.equal(await status(), "failed");
  await va("saveDraftText", { task_id: comps.id, body: "By hand." });
  assert.equal(tables.task_drafts[0].body, "By hand.");
});

test("a ticket nobody gave an ETA can be asked about and delivered, and no ETA is made up", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  comps.timer_started_at = null;
  assert.equal(comps.status, "received");
  // No notice is set up, so the VA gets its words to send by hand.
  tables.notifications = [];
  const words = async () => (await va("getTask", { task_id: comps.id })).notice.words;
  await va("sendTaskMessage", { task_id: comps.id, body: "Which three?", ask: true });
  assert.equal(comps.status, "waiting");
  assert.match(await words(), /needs your answer: /);
  await va("sendTaskMessage", { task_id: comps.id, body: "And with a garage?", ask: true });
  assert.match(await words(), /needs your answer: /);
  assert.equal(comps.status, "waiting");
  await va("sendTaskMessage", { task_id: comps.id, body: "Take your time." });
  await user("sendTaskMessage", { task_id: comps.id, body: "Any three." });
  assert.deepEqual([comps.status, comps.eta], ["in_progress", null]);
  comps.status = "received";
  await assert.rejects(va("deliverTask", { task_id: comps.id }), /Add a file or a link/);
  const file = (name: string) => tables.files.push({ id: randomUUID(), task_id: comps.id, project_id: PROJECT, name, kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
  file("Sales list");
  await va("deliverTask", { task_id: comps.id });
  // The messages of these tests run ahead of the clock.
  comps.delivered_at = new Date((clock += 1000)).toISOString();
  assert.match(await words(), / is ready in Notique: /);
  assert.deepEqual([comps.status, comps.eta], ["delivered", null]);
});

test("the ticket says that she got no notice until she has opened the request", async () => {
  tables.notifications = [];
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const said = async () => (await va("getTask", { task_id: comps.id })).notice;
  assert.equal(await said(), null);
  await va("sendTaskMessage", { task_id: comps.id, body: "I start today." });
  assert.deepEqual([(await said()).kind, (await said()).state], ["message", "none"]);
  assert.match((await said()).words, /^Patrick wrote to you about this: .+ Read it in Notique: http/);
  // Another VA wrote last: the text names that one, as her screen does.
  const second = person("va", "Paolo Santos");
  tables.profiles.push(second as unknown as Row);
  tables.assignments.push({ va_id: second.id, agent_id: USER.id, created_at: "2026-12-02T00:00:00Z" });
  await as(second)("sendTaskMessage", { task_id: comps.id, body: "I help Patrick today." });
  assert.match((await said()).words, /^Paolo wrote to you about this: /);
  assert.equal("notice" in (await user("getTask", { task_id: comps.id })), false);
  assert.equal((await said()).state, "opened");
  await va("sendTaskMessage", { task_id: comps.id, body: "Which three?", ask: true });
  assert.match((await said()).words, /^Patrick needs your answer: /);
  // rv2-10: another VA adds a word. The question is still the one of the first.
  await as(second)("sendTaskMessage", { task_id: comps.id, body: "Patrick is back at noon." });
  assert.deepEqual([comps.status, (await said()).words.split(":")[0]], ["waiting", "Patrick needs your answer"]);
  await user("sendTaskMessage", { task_id: comps.id, body: "Any three." });
  assert.equal(await said(), null);
  tables.files.push({ id: randomUUID(), task_id: comps.id, project_id: PROJECT, name: "Sales list", kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
  await va("deliverTask", { task_id: comps.id });
  // The tables here run ahead of the clock the server reads.
  comps.delivered_at = new Date((clock += 1000)).toISOString();
  assert.equal((await said()).kind, "delivered");
  assert.match((await said()).words, / is ready in Notique: /);
  await user("getTask", { task_id: comps.id });
  assert.equal((await said()).state, "opened");
});

test("sw2-4: a request that the VA cancelled or opened again says that she got no notice, until she has opened it", async () => {
  tables.notifications = [];
  await add(user, "First meeting", "text_upload", [COMPS, TERMS]);
  const [one, two] = tables.tasks;
  const said = async (t: Row) => (await va("getTask", { task_id: t.id })).notice;
  await va("cancelTask", { task_id: one.id });
  assert.equal((await said(one)).kind, "cancelled");
  assert.match((await said(one)).words, /^Patrick cancelled this request: .+ See it in Notique: http/);
  await user("getTask", { task_id: one.id });
  assert.equal((await said(one)).state, "opened");
  tables.files.push({ id: randomUUID(), task_id: two.id, project_id: PROJECT, name: "Terms", kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
  await va("deliverTask", { task_id: two.id });
  // She has to know that it was finished. Else nothing has happened for her.
  await user("getTask", { task_id: two.id });
  await va("setTaskFeedback", { task_id: two.id, feedback: "revision_requested" });
  assert.equal((await said(two)).kind, "reopened");
  assert.match((await said(two)).words, /^Patrick reopened this request: /);
  await user("getTask", { task_id: two.id });
  assert.equal((await said(two)).state, "opened");
  // What she cancelled herself she knows.
  await user("cancelTask", { task_id: two.id });
  assert.equal(await said(two), null);
});

test("every list strikes an old price in a title as the opened request does, and only while it is old", async () => {
  const event = await add(user, "Texts", "text_upload", [{ ...COUNTER, suggested_task: { ...COUNTER.suggested_task, title: "Draft the $615,000 counter offer" } }, CLEANERS]);
  const [ticket] = tables.tasks;
  const parts = (t: Row) => t.title_parts?.map((p: Row) => (p.now ? `~${p.text}~${p.now}` : p.text)).join("");
  const lists = async () => {
    const home = (await user("listProjects", {}) as unknown as Row[])[0];
    const mine = (await user("getProject", { project_id: PROJECT })).tasks;
    return [[...home.with_assistant, ...home.waiting], mine].map((rows: Row[]) => rows.map(parts).filter(Boolean));
  };
  // The VA's Today, Tickets and the client's ticket list.
  const vas = async () => {
    const today = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items);
    return [today, await va("vaTasks", { agent_id: USER.id }), (await va("getProject", { project_id: PROJECT })).tasks].map((rows: Row[]) => rows.map(parts).filter(Boolean));
  };
  const both = (title: string) => [[title], [title]];
  assert.deepEqual([await lists(), await vas()], [[[], []], [[], [], []]]);
  const fix = (price: string) => user("correctFact", { fact_id: factOf(event).id, statement: COUNTER.statement.replace("$615,000", price) });
  await fix("$612,000");
  assert.deepEqual(await lists(), both("Draft the ~$615,000~$612,000 counter offer"));
  assert.deepEqual(await vas(), Array(3).fill(["Draft the ~$615,000~$612,000 counter offer"]));
  await fix("$610,000");
  assert.deepEqual(await lists(), both("Draft the ~$615,000~$610,000 counter offer"));
  // Finished work is named on home under what waits on her.
  Object.assign(ticket, { status: "delivered", delivered_at: new Date((clock += 1000)).toISOString() });
  assert.deepEqual(await lists(), both("Draft the ~$615,000~$610,000 counter offer"));
  await fix("$615,000");
  assert.deepEqual([await lists(), await vas()], [[[], []], [[], [], []]]);
});

test("rv2-2, rv2-7: her correction of the ticket's own promise marks it Changed, and the thread keeps only the newest", async () => {
  const event = await add(user, "Texts", "text_upload", [{ ...COUNTER, statement: COUNTER.statement.replace("Saturday, January 2", "Saturday, December 26"), follow_up_date: "2026-12-26" }]);
  const [ticket] = tables.tasks;
  const mark = async () => (await va("vaTasks", { agent_id: USER.id }))[0].mark ?? null;
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: ticket.id });
  assert.equal(await mark(), null);
  const fix = (price: string) => user("correctFact", { fact_id: factOf(event).id, statement: tables.facts[0].statement.replace(/\$\d+,\d+/, price) });
  await fix("$612,000");
  assert.equal(await mark(), "Changed");
  const today = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).find((i: Row) => i.key === `ticket:${ticket.id}`);
  assert.equal(today.mark, "Changed");
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: ticket.id });
  assert.equal(await mark(), null);
  await fix("$610,000");
  assert.equal(await mark(), "Changed");
  for (const who of [user, va]) assert.deepEqual((await who("getTask", { task_id: ticket.id })).messages.filter((m: Row) => m.body.startsWith("Corrected by")).map((m: Row) => m.body.match(/\$[\d,]+/)[0]), ["$610,000"]);
});

test("after a change request only the new version is delivered", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const file = (id: string) => tables.files.push({ id, task_id: comps.id, project_id: PROJECT, name: id, kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
  file("one");
  await va("deliverTask", { task_id: comps.id });
  await user("setTaskFeedback", { task_id: comps.id, feedback: "revision_requested" });
  const old = { ...tables.files[0] };
  await assert.rejects(va("deliverTask", { task_id: comps.id }), /Add the new version/);
  file("two");
  await va("deliverTask", { task_id: comps.id });
  assert.deepEqual(tables.files[0], old);
  assert.deepEqual(tables.files.map((f) => f.status), ["delivered", "delivered"]);
  assert.match(threadOf(comps).at(-1), / delivered the work\.$/);
});

test("the list of files holds what the latest delivery of a request carried, and the request keeps the earlier one", async () => {
  await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  const [comps, cleaners] = tables.tasks;
  const file = (id: string, task: Row, day: number) => tables.files.push({ id, task_id: task.id, project_id: PROJECT, name: id, kind: "deliverable", status: "delivered", created_at: `2026-12-${day}T18:00:00Z` });
  const deliver = (task: Row, day: number) => tables.audit_log.push({ actor_id: VA.id, action: "task.deliver", object_id: task.id, detail: {}, at: `2026-12-${day}T18:05:00Z` });
  file("map", comps, 20);
  file("list", comps, 20);
  file("first cleaner", cleaners, 20);
  file("second cleaner", cleaners, 20);
  deliver(comps, 20);
  deliver(cleaners, 20);
  const listed = async (who: typeof user) => (await who("getProject", { project_id: PROJECT, as_agent: true })).files.map((f: Row) => f.id).sort();
  const all = ["first cleaner", "list", "map", "second cleaner"];
  assert.deepEqual(await listed(user), all);
  file("bigger map", comps, 22);
  deliver(comps, 22);
  assert.deepEqual(await listed(user), ["bigger map", "first cleaner", "second cleaner"]);
  // The VA looks at the same page. The request itself still has every version.
  assert.deepEqual(await listed(va), await listed(user));
  assert.deepEqual((await user("getTask", { task_id: comps.id })).files.map((f: Row) => f.id).sort(), ["bigger map", "list", "map"]);
  // Without the new version the one before is the latest again.
  tables.files = tables.files.filter((f) => f.id !== "bigger map");
  assert.deepEqual(await listed(user), all);
});

test("a ticket names the later conversation that its first line speaks of", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const later = async () => (await va("getTask", { task_id: comps.id })).after_event_id;
  assert.equal(await later(), undefined);
  const second = await add(user, 'Connie "again"', "text_upload", []);
  tables.facts.push({ ...factOf(comps.origin_event_id), id: "newer", event_id: second });
  Object.assign(comps, { origin_fact_id: "newer", description: `After "Connie 'again'": five sales.\n\n${comps.description}` });
  assert.equal(await later(), second);
  comps.description = `After "Another call": five sales.`;
  assert.equal(await later(), undefined);
});

/* ---------- New until it is opened ---------- */

test("a request is New and then Changed in every list of the VA until it is opened, and the User never sees that", async () => {
  const first = await add(user, "First meeting", "text_upload", [{ section: "budget", statement: "The list price is $489,000." }, COMPS, CLEANERS]);
  const [comps] = tables.tasks;
  const open = (key: string, extra: Row = {}) => va("vaOpened", { project_id: PROJECT, place: key, ...extra });
  const marks = async () => {
    const page = await va("getProject", { project_id: PROJECT });
    const today = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).find((i: Row) => i.key === `ticket:${comps.id}`);
    return [page.tasks.find((t: Row) => t.id === comps.id).mark, (await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === comps.id)?.mark, today?.mark, page.unopened.includes(`task:${comps.id}`)];
  };
  assert.deepEqual(await marks(), ["New", "New", "New", true]);
  // Somebody else's ticket cannot be opened under this client.
  await assert.rejects(open("task", { task_id: randomUUID() }), { status: 404 });
  await open("task", { task_id: comps.id });
  assert.deepEqual(await marks(), [null, null, null, false]);
  await user("correctFact", { fact_id: factOf(first).id, statement: "The list price is $479,000." });
  assert.deepEqual(await marks(), ["Changed", "Changed", "Changed", true]);
  await open("task", { task_id: comps.id });
  assert.deepEqual(await marks(), [null, null, null, false]);
  const hers = await user("getProject", { project_id: PROJECT });
  assert.ok(!("unopened" in hers) && hers.tasks.every((t: Row) => !("mark" in t)));
  await assert.rejects(user("vaOpened", { project_id: PROJECT, place: "files" }), { status: 403 });
});

test("a cancelled request and a file she added wait on Today until they are opened, and the number beside Today counts them", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const news = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items.map((i: Row) => i.title);
  const waiting = async () => (await va("vaMessages", {})).waiting;
  assert.deepEqual([await news(), await waiting()], [[], 0]);
  await user("cancelTask", { task_id: comps.id });
  await user("addFile", { project_id: PROJECT, kind: "project", name: "roof.pdf", url: "https://example.com/roof.pdf" });
  // What the VA adds is no news.
  await va("addFile", { project_id: PROJECT, kind: "project", name: "mine.pdf", url: "https://example.com/mine.pdf" });
  assert.deepEqual([(await news()).sort(), await waiting()], [[`Diane cancelled: ${comps.title}`, "New file from Diane: roof.pdf"], 2]);
  await va("vaOpened", { project_id: PROJECT, place: "files" });
  assert.deepEqual([await news(), await waiting()], [[`Diane cancelled: ${comps.title}`], 1]);
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: comps.id });
  assert.deepEqual([await news(), await waiting()], [[], 0]);
});

test("H31: a file she adds to an open request is news until a VA opens it, and answers what was asked there", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const rows = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items.map((i: Row) => [i.title, i.about, i.open]);
  const file = (name: string) => user("addFile", { project_id: PROJECT, task_id: comps.id, kind: "attachment", name, url: `https://example.com/${name}` });
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: comps.id });
  await va("sendTaskMessage", { task_id: comps.id, body: "Do you have a photo of your last sign? Please add it here.", ask: true });
  assert.deepEqual([comps.status, (await onHome()).length, (await va("vaCheckin", { agent_id: USER.id })).items.length], ["waiting", 1, 1]);
  // She reads the question and adds the file there.
  await user("getTask", { task_id: comps.id });
  await file("sign.jpg");
  assert.deepEqual(await rows(), [["New file from Diane: sign.jpg", comps.title, { to: "ticket", project_id: PROJECT, task_id: comps.id }]]);
  assert.deepEqual([comps.status, (await onHome()).length, (await va("vaCheckin", { agent_id: USER.id })).items.length], ["in_progress", 0, 0]);
  assert.ok((await va("getProject", { project_id: PROJECT })).unopened.includes(`task:${comps.id}`));
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: comps.id });
  assert.deepEqual(await rows(), []);
  // Again on a ticket that was opened, and not once the request is closed.
  await file("sign two.jpg");
  assert.equal((await rows()).length, 1);
  // rs2-12: she sent the photo as a text, and the VA adds it for her. That answers the question as well.
  await va("sendTaskMessage", { task_id: comps.id, body: "And one of the lockbox?", ask: true });
  assert.deepEqual([comps.status, (await onHome()).length, (await va("vaCheckin", { agent_id: USER.id })).items.length], ["waiting", 1, 1]);
  // Finished work that the VA adds is no answer.
  await va("addFile", { project_id: PROJECT, task_id: comps.id, kind: "deliverable", name: "draft.pdf", url: "https://example.com/draft.pdf" });
  assert.equal(comps.status, "waiting");
  await va("addFile", { project_id: PROJECT, task_id: comps.id, kind: "attachment", name: "lockbox.jpg", url: "https://example.com/lockbox.jpg" });
  assert.deepEqual([comps.status, (await onHome()).length, (await va("vaCheckin", { agent_id: USER.id })).items.length], ["in_progress", 0, 0]);
  assert.equal((await va("getTask", { task_id: comps.id })).notice, null);
  comps.status = "delivered";
  assert.deepEqual(await rows(), []);
});

test("Verify knows which notes have a ticket already, so it only announces the ones Submit sends the User", async () => {
  const risk = { section: "risks", statement: "The deck may need a permit." };
  const task = { title: "List three deck contractors", description: "With typical prices.", category: "Research", est_minutes: null };
  const event = await add(user, "First meeting", "text_upload", [COMPS, risk]);
  const [promise, deck] = ["next_steps", "risks"].map((s) => tables.facts.find((f) => f.event_id === event && f.section === s) as Row);
  const ticketed = async () => (await va("getEvent", { event_id: event })).ticketed;
  assert.deepEqual(await ticketed(), [promise.id]);
  await va("setVerdict", { fact_id: promise.id, verdict: "approved" });
  await va("setVerdict", { fact_id: deck.id, verdict: "edited", statement: risk.statement, suggested_task: task });
  assert.deepEqual(await ticketed(), [promise.id]);
  assert.equal((await va("submitEvent", { event_id: event, checks: CHECKS })).suggested_tasks, 1);
  assert.deepEqual((await ticketed()).sort(), [promise.id, deck.id].sort());
  // Reopened, the suggestion is taken back, and the next submit sends it again.
  await va("reopenEvent", { event_id: event });
  assert.deepEqual(await ticketed(), [promise.id]);
});

test("a ticket added to a note that takes over a promise with a ticket is not announced as a new one", async () => {
  const { second, ticket } = await ruth();
  const note = factOf(second);
  assert.ok(ticket);
  assert.ok((await va("getEvent", { event_id: second })).ticketed.includes(note.id));
});

/* ---------- Round twenty-nine ---------- */

test("U79: home and the request say that something changed since finished work, home until she uses it and the request and its file also after", async () => {
  const INSPECTION = { section: "properties", tag: "Detail", subject: "118 Fern St", statement: "The inspection at 118 Fern St is Monday, December 28 at 10 AM." };
  const first = await add(user, "First meeting", "text_upload", [INSPECTION, CLEANERS]);
  const [ticket] = tables.tasks;
  // Finished now, by the clock the rows of this database have.
  Object.assign(ticket, { status: "delivered", delivered_at: new Date((clock += 1000)).toISOString(), agent_feedback: null });
  const seen = async (who = user) => [(await onHome()).filter((r) => r.kind === "ready").map((r) => !!r.changed), (await who("getTask", { task_id: ticket.id })).task.changed_after.map((c: Row) => `${c.event_title}: ${c.statement}`)];
  assert.deepEqual(await seen(), [[false], []]);
  const TUESDAY = "The inspection at 118 Fern St is moved to Tuesday, December 29 at 2 PM.";
  await add(user, "Connie called", "text_upload", [{ ...INSPECTION, statement: TUESDAY, supersedes_id: factOf(first).id, change_type: "changed" }]);
  assert.deepEqual([await seen(), await seen(va)], [[[true], [`Connie called: ${TUESDAY}`]], [[true], [`Connie called: ${TUESDAY}`]]]);
  // e25: home does not ask again once the work was used. The opened request still says it, and so does the file in Files.
  const file = { project_id: PROJECT, event_id: null, kind: "deliverable", status: "delivered", path: "x/work.txt", url: null, size: 9, mime: "text/plain", note: null, uploaded_by: VA.id, uploaded_role: "va" };
  tables.files.push({ ...file, id: randomUUID(), task_id: ticket.id, name: "Work", created_at: ticket.delivered_at }, { ...file, id: randomUUID(), task_id: null, kind: "project", name: "Deed", uploaded_role: "agent", created_at: ticket.delivered_at });
  const marked = async (who = user) => (await who("getProject", { project_id: PROJECT })).files.map((f: Row) => [f.name, !!f.changed]).sort();
  // eu4-F1: opened from Files it can say what changed, with the words of its request.
  const told = async (who = user) => (await who("getProject", { project_id: PROJECT })).files.find((f: Row) => f.name === "Work").changed_after;
  const words = { title: ticket.title, description: ticket.description };
  for (const used of ["used_as_is", "not_used"]) {
    // f5: two cleaners have nothing to do with an inspection. Work that names the old day has.
    Object.assign(ticket, words, { agent_feedback: used });
    assert.deepEqual([await seen(), await seen(va), await marked()], [[[], []], [[], []], [["Deed", false], ["Work", false]]]);
    ticket.description = "They come after the inspection on Monday, December 28.";
    assert.deepEqual([await seen(), await seen(va)], [[[], [`Connie called: ${TUESDAY}`]], [[], [`Connie called: ${TUESDAY}`]]]);
    assert.deepEqual([await marked(), await marked(va)], [[["Deed", false], ["Work", true]], [["Deed", false], ["Work", false]]]);
    assert.deepEqual([await told(), await told(va)], [(await user("getTask", { task_id: ticket.id })).task.changed_after, undefined]);
    assert.equal((await told()).length, 1);
  }
  // f38: sent back for changes, the file she has is still the old one, until the new version comes.
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "task.deliver", object_type: "task", object_id: ticket.id, detail: { files: 1 }, at: ticket.delivered_at });
  await user("setTaskFeedback", { task_id: ticket.id, feedback: "revision_requested" });
  assert.deepEqual([ticket.status, ticket.delivered_at, await marked()], ["in_progress", null, [["Deed", false], ["Work", true]]]);
  // Delivered anew since, it is up to date.
  Object.assign(ticket, words, { status: "delivered", agent_feedback: null, delivered_at: new Date((clock += 1000)).toISOString() });
  assert.deepEqual([await seen(), await marked()], [[[false], []], [["Deed", false], ["Work", false]]]);
});

/** Two submitted conversations of hers: the second answers one promise of the first and drops the other. */
async function verified() {
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  await submit(first);
  const [comps, cleaners] = tables.tasks;
  const second = await add(user, "Gil called", "text_upload", [{ ...NEW_COMPS, supersedes_id: factOf(first).id }], [factOf(first).id, factOf(first, 1).id]);
  await submit(second);
  // Long after the 24 hours to reopen.
  Object.assign(eventOf(second), { submitted_at: "2026-11-01T00:00:00Z" });
  return { first, second, comps, cleaners };
}

test("U45: she moves a verified conversation she added, and it is checked again there", async () => {
  gil();
  const { first, second, comps, cleaners } = await verified();
  await move(user, second, { project_id: GIL }, [NEW_COMPS]);
  assert.deepEqual([eventOf(second).project_id, eventOf(second).status, eventOf(second).submitted_at], [GIL, "ready", null]);
  assert.deepEqual([comps.origin_fact_id, cleaners.status, factOf(first).resolved_at, factOf(first, 1).resolved_at], [factOf(first).id, "received", null, null]);
  assert.equal(threadOf(cleaners).at(-1), 'Diane moved "Gil called" to another client. The request has not changed.');
});

test("U46, V52 and H13: a verified conversation is deleted by her and by the VA at any time, and what it had changed stands as before", async () => {
  for (const [who, name] of [[user, "Diane"], [va, "Patrick"]] as const) {
    clean();
    const { first, second, comps, cleaners } = await verified();
    assert.deepEqual(await who("deleteRefused", { event_id: second }), { why: null });
    await who("deleteEvent", { event_id: second });
    assert.deepEqual(tables.events.map((e) => [e.id, e.status]), [[first, "submitted"]]);
    assert.deepEqual(tables.facts.map((f) => [f.id, f.resolved_at]), [[factOf(first).id, null], [factOf(first, 1).id, null]]);
    assert.deepEqual([comps.origin_fact_id, comps.status, comps.description, cleaners.status], [factOf(first).id, "received", COMPS.suggested_task.description, "received"]);
    assert.equal(threadOf(cleaners).at(-1), `${name} deleted "Gil called". The request has not changed.`);
    // Nothing is left in doubt, for her and for the VA.
    for (const as of [user, va]) assert.deepEqual((await as("getProject", { project_id: PROJECT })).tasks.map((t: Row) => t.maybe_dropped ?? null), [null, null]);
  }
});

test("V52: the window knows before the press why a verified conversation cannot go, and nothing changes", async () => {
  const { first, second, comps } = await verified();
  const newer = 'changed a note from this conversation.';
  assert.deepEqual(await va("deleteRefused", { event_id: first }), { why: null });
  assert.deepEqual(await user("deleteRefused", { event_id: first }), { why: `"Gil called" ${newer} Ask Patrick to delete it.` });
  const own = tables.tasks.find((t) => t.origin_event_id === first && t.id === comps.id) as Row;
  Object.assign(own, { eta: "2026-12-28T17:00:00Z", origin_event_id: second });
  tables.facts = tables.facts.filter((f) => f.event_id !== first);
  const before = snapshot();
  for (const [who, way] of [[user, "Ask Patrick to cancel it first."], [va, "Cancel the ticket first."]] as const) {
    const why = `Work on "${own.title}" has started. ${way}`;
    assert.deepEqual(await who("deleteRefused", { event_id: second }), { why });
    await assert.rejects(who("deleteEvent", { event_id: second }), { status: 409, message: why });
  }
  assert.equal(snapshot(), before);
  eventOf(second).created_by = VA.id;
  assert.deepEqual(await user("deleteRefused", { event_id: second }), { why: "Ask Patrick to delete it." });
});

test("V52: the service that wrote a recording out is asked to delete it too, and its failure holds nothing up", async () => {
  process.env.ASSEMBLYAI_API_KEY = "standin";
  const silent = mock.method(console, "error", () => {});
  try {
    for (const [status, left] of [[200, undefined], [404, undefined], [500, "rec1"]] as const) {
      clean();
      wroteOut = { asked: [], status };
      const event = await add(user, "First meeting", "text_upload", []);
      eventOf(event).stt_id = "rec1";
      await va("deleteEvent", { event_id: event });
      assert.deepEqual([wroteOut.asked, tables.events.length, tables.audit_log.find((a) => a.action === "event.delete")?.detail.transcript_left], [["DELETE /v2/transcript/rec1"], 0, left]);
    }
    assert.deepEqual(silent.mock.calls.map((c) => String(c.arguments[0])).filter((x) => x.startsWith("transcript not deleted")).map((x) => /\(500\)$/.test(x)), [true]);
  } finally {
    silent.mock.restore();
    delete process.env.ASSEMBLYAI_API_KEY;
  }
});

test("H13: a doubt is over once the conversation behind it is checked, deleted or moved", async () => {
  const lines = (last: string) => [{ task_id: "t", sender_role: "system", body: doubtLine("Texts with Dora") }, { task_id: "t", sender_role: "system", body: last }];
  assert.equal(doubtsIn(lines("Ruth read this.")).size, 1);
  for (const did of ['checked "Texts with Dora".', 'deleted "Texts with Dora".', 'moved "Texts with Dora" to another client.']) for (const end of ["This request is still needed.", "The request has not changed.", "This is still needed.", "This stands as it was."]) assert.equal(doubtsIn(lines(`Ruth ${did} ${end}`)).size, 0, did);
  // What is stored with the older words counts as before: the User is not asked about it again.
  for (const end of ["This request is open again.", "This is open again."]) assert.deepEqual([doubtsIn(lines(`Ruth is checking "Texts with Dora" again. ${end}`)).size, doubtsIn(lines(`Ruth is checking "Texts with Dora" again. ${end}`), true).size], [1, 0], end);
  const { second, cleaners } = await connie();
  await user("deleteEvent", { event_id: second });
  assert.equal(threadOf(cleaners).at(-1), 'Diane deleted "Connie called". This request is still needed.');
  assert.equal((await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === cleaners.id).maybe_dropped ?? null, null);
});

test("V52: a delete that fails halfway leaves the conversation verified, and the next one goes through", async () => {
  const { first, second } = await verified();
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.pathname === "/rest/v1/events" && init?.method === "DELETE" ? Response.json({ message: "down" }, { status: 400 }) : real(input, init);
  };
  const silent = mock.method(console, "error", () => {});
  try {
    await assert.rejects(va("deleteEvent", { event_id: second }));
  } finally {
    globalThis.fetch = real;
    silent.mock.restore();
  }
  assert.equal(eventOf(second).status, "submitted");
  await va("deleteEvent", { event_id: second });
  assert.deepEqual([tables.events.map((e) => e.id), tables.tasks.map((t) => t.origin_fact_id)], [[first], [factOf(first).id, factOf(first, 1).id]]);
});

test("V80: what was closed is listed for the VA and can be opened again, without what a later note replaced", async () => {
  const PAY = { section: "next_steps", tag: "Client", subject: "Connie", statement: "Connie will send her pay stubs." };
  const ROOF = { section: "risks", tag: null, statement: "The roof may need work." };
  const first = await add(user, "First meeting", "text_upload", [COMPS, PAY, ROOF, { section: "budget", tag: "Budget", statement: "Connie asks $400,000." }]);
  await submit(first);
  const [ticket] = tables.tasks;
  const note = (words: string) => tables.facts.find((f) => f.statement === words) as Row;
  const promise = note(COMPS.statement);
  Object.assign(ticket, { status: "delivered", delivered_at: "2026-12-24T09:00:00Z" });
  const closed = async (who = va) => (await who("getProject", { project_id: PROJECT })).closed?.map((f: Row) => f.statement);
  assert.deepEqual([await closed(), await closed(user)], [[], undefined]);
  for (const [at, fact] of [promise, note(PAY.statement), note(ROOF.statement)].entries()) {
    await va("resolveFact", { fact_id: fact.id });
    fact.resolved_at = `2026-12-24T1${at}:00:00Z`;
  }
  assert.deepEqual(await closed(), [ROOF.statement, PAY.statement, promise.statement]);
  // Opened again it is back in its place, and its ticket is as it was.
  const before = JSON.stringify(tables.tasks);
  await va("resolveFact", { fact_id: promise.id, undo: true });
  assert.deepEqual([await closed(), JSON.stringify(tables.tasks)], [[ROOF.statement, PAY.statement], before]);
  assert.ok((await va("getProject", { project_id: PROJECT })).facts.some((f: Row) => f.id === promise.id));
  // A later note replaces the risk, through one that was thrown out.
  const second = await add(user, "Roofer called", "text_upload", [{ ...ROOF, statement: "The roof may leak." }]);
  factOf(second).supersedes_id = note(ROOF.statement).id;
  await submit(second, [factOf(second).id]);
  assert.deepEqual(await closed(), [ROOF.statement, PAY.statement]);
  const third = await add(user, "Roofer came", "text_upload", [{ ...ROOF, statement: "The roof needs $3,000 of work." }]);
  factOf(third).supersedes_id = factOf(second).id;
  await submit(third);
  assert.deepEqual(await closed(), [PAY.statement]);
});

/* ---------- A ticket that a VA cancelled ---------- */

test("V33: a VA says why, the User never does, and a suggestion that was taken back needs no reason", async () => {
  const [one, two] = [await user("createTask", { project_id: PROJECT, title: "One" }), await user("createTask", { project_id: PROJECT, title: "Two" })];
  await va("cancelTask", { task_id: one.id, reason: "Connie has a sign." });
  await user("cancelTask", { task_id: two.id, reason: "Not hers to give." });
  assert.deepEqual([threadOf(one).at(-1), threadOf(two).at(-1)], ["Patrick cancelled this request: Connie has a sign.", "Diane cancelled this request."]);
  assert.deepEqual(cancelledFor(threadOf(one).at(-1)), { line: "Patrick cancelled this request.", reason: "Connie has a sign." });
  assert.equal(cancelledFor(threadOf(two).at(-1)), null);
  // Words in quotes are a title, and no line of this kind.
  assert.equal(cancelledFor('Diane deleted "Bob cancelled this request: x"'), null);
});

test("V78: what a VA cancelled goes back to the state it had, and what the User or a note called off does not", async () => {
  const can = async (task: Row) => !!(await va("getTask", { task_id: task.id, peek: true })).can_reopen;
  const row = (task: Row) => tables.tasks.find((t) => t.id === task.id) as Row;
  const mine = await user("createTask", { project_id: PROJECT, title: "Order the yard sign" });
  assert.equal(await can(mine), false);
  Object.assign(row(mine), { status: "waiting" });
  await va("cancelTask", { task_id: mine.id, reason: "The sale is off." });
  assert.equal(await can(mine), true);
  assert.equal((await user("getTask", { task_id: mine.id })).can_reopen, undefined);
  await assert.rejects(user("reopenTask", { task_id: mine.id }));
  assert.equal((await va("reopenTask", { task_id: mine.id })).status, "waiting");
  assert.deepEqual([threadOf(mine).at(-1), tables.audit_log.at(-1)?.action, tables.audit_log.at(-1)?.actor_id], ["Patrick reopened this request.", "task.reopen", VA.id]);
  assert.equal(await can(mine), false);
  await assert.rejects(va("reopenTask", { task_id: mine.id }), { status: 409 });
  // The User calls it off now. It is hers.
  await user("cancelTask", { task_id: mine.id });
  assert.equal(await can(mine), false);
  await assert.rejects(va("reopenTask", { task_id: mine.id }), /cannot be opened again/);
  assert.equal(row(mine).status, "cancelled");
  // Cancelled before the state was kept: the time that was given says it was begun.
  const old = await user("createTask", { project_id: PROJECT, title: "Old" });
  Object.assign(row(old), { status: "cancelled", eta: "2026-12-28T20:00:00Z" });
  tables.audit_log.push({ actor_id: VA.id, action: "task.cancel", object_id: old.id, detail: {}, at: new Date((clock += 1000)).toISOString() });
  assert.equal((await va("reopenTask", { task_id: old.id })).status, "in_progress");
});

test("V78: a cancelled request is news on her home until it is opened, and no news once it goes on", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Order the yard sign" });
  const news = async () => (await onHome()).filter((w) => w.id === task.id).map((w) => w.kind);
  await va("cancelTask", { task_id: task.id, reason: "One." });
  assert.deepEqual(await news(), ["cancelled"]);
  await va("reopenTask", { task_id: task.id });
  assert.deepEqual(await news(), []);
  await va("cancelTask", { task_id: task.id, reason: "Two." });
  await user("getTask", { task_id: task.id });
  assert.deepEqual(await news(), []);
  await va("reopenTask", { task_id: task.id });
  await va("cancelTask", { task_id: task.id, reason: "Three." });
  assert.deepEqual(await news(), ["cancelled"]);
});

/* ---------- What is no request, and what was taken back ---------- */

test("vr-3: notes about several clients have no draft and are done without a file, and she reads what was done", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Notes about several clients" });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  const plain = await user("createTask", { project_id: PROJECT, title: "Homes" });
  await assert.rejects(va("deliverTask", { task_id: plain.id }), /Add a file or a link/);
  row.requested_via = "several";
  assert.equal("draft" in (await va("getTask", { task_id: task.id })), false);
  assert.equal(tables.task_drafts.some((d) => d.task_id === task.id), false);
  await assert.rejects(va("redraftTask", { task_id: task.id }), /need no draft/);
  await va("deliverTask", { task_id: task.id });
  assert.deepEqual([row.status, threadOf(task).at(-1)], ["delivered", "Patrick put each part with its client."]);
  assert.deepEqual((await onHome()).filter((w) => w.id === task.id).map((w) => w.kind), ["ready"]);
});

test("V72: a VA's suggestion waits for the User, who sends it or dismisses it, and it is no open work", async () => {
  const idea = await va("createTask", { project_id: PROJECT, suggest: true, title: "Call the school", description: "I would ask about the bus.", category: "Research" });
  assert.deepEqual([idea.status, idea.requested_via, idea.assigned_at, idea.created_by], ["suggested", null, null, VA.id]);
  // Pressed twice it is one, and a request with the same words is not that one.
  assert.equal((await va("createTask", { project_id: PROJECT, suggest: true, title: "Call the school", description: "I would ask about the bus." })).id, idea.id);
  const asked = await va("createTask", { project_id: PROJECT, title: "Call the school", description: "I would ask about the bus.", requested_via: "text" });
  assert.deepEqual([asked.id === idea.id, asked.status], [false, "received"]);
  assert.ok((await user("getProject", { project_id: PROJECT })).tasks.some((t: Row) => t.id === idea.id && t.status === "suggested"));
  assert.equal((await user("assignTask", { task_id: idea.id })).status, "received");
  const other = await va("createTask", { project_id: PROJECT, suggest: true, title: "Order a sign", description: "Two feet wide." });
  await user("dismissTask", { task_id: other.id });
  assert.equal(tables.tasks.find((t) => t.id === other.id)?.status, "dismissed");
  // Only a VA suggests. What the User writes is a request.
  assert.equal((await user("createTask", { project_id: PROJECT, suggest: true, title: "Mine" })).status, "received");
});

test("H23: a delivered file goes only from a ticket that is open again, and only a VA takes it back", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Write the offer summary" });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  Object.assign(row, { status: "delivered", delivered_at: "2026-12-24T09:00:00Z" });
  const file = { id: randomUUID(), project_id: PROJECT, task_id: task.id, kind: "deliverable", status: "delivered", name: 'The "best" offer.txt', path: null, url: "https://example.com", uploaded_by: VA.id, uploaded_role: "va", created_at: "2026-12-24T09:00:00Z" };
  tables.files.push(file);
  await assert.rejects(va("deleteFile", { file_id: file.id }), /Reopen the ticket first/);
  row.status = "in_progress";
  await assert.rejects(user("deleteFile", { file_id: file.id }), /cannot be removed/);
  await va("deleteFile", { file_id: file.id });
  assert.deepEqual([tables.files.length, threadOf(task).at(-1)], [0, "Patrick took back \"The 'best' offer\"."]);
  // A draft file leaves without a word, as before.
  tables.files.push({ ...file, id: randomUUID(), status: "draft" });
  await va("deleteFile", { file_id: tables.files[0].id });
  assert.equal(threadOf(task).length, 1);
});

/* ---------- Two VAs on one draft ---------- */

/** A ticket with a draft that Patrick and Gil have both open, as it was loaded. */
async function draftOfTwo() {
  const GIL = person("va", "Gil Boyd");
  tables.profiles.push(GIL as unknown as Row);
  tables.assignments.push({ agent_id: USER.id, va_id: GIL.id });
  const gil = as(GIL);
  const task = await user("createTask", { project_id: PROJECT, title: "Write the offer summary" });
  const written = new Date(Date.now() - 60000).toISOString();
  tables.task_drafts.push({ task_id: task.id, status: "ready", body: "As written.", gaps: [], sources: [], model: null, error: null, updated_at: written, edited_at: null, edited_by: null });
  const later = () => new Promise((r) => setTimeout(r, 3));
  return { GIL, gil, task, row: tables.task_drafts[0], written, later };
}

test("V68: a save over what somebody else changed since is refused, and writes nothing", async () => {
  const { gil, task, row, written, later } = await draftOfTwo();
  const first = await gil("saveDraftText", { task_id: task.id, body: "Gil's words.", base: written });
  assert.deepEqual([first.ok, first.version, row.body], [true, row.edited_at, "Gil's words."]);
  await later();
  const refused = await va("saveDraftText", { task_id: task.id, body: "Patrick's words.", base: written });
  assert.deepEqual(refused, { ok: false, changed: { by: "Gil", body: "Gil's words.", version: first.version } });
  assert.equal(row.body, "Gil's words.");
  // Who changed it last is told to the others, and not to Gil.
  const seen = async (who: typeof va) => (await who("getTask", { task_id: task.id })).draft.changed_by;
  assert.deepEqual([await seen(va), await seen(gil)], ["Gil", null]);
  // A page from before the release sends no state and saves as it did.
  assert.equal((await va("saveDraftText", { task_id: task.id, body: "Old page." })).ok, true);
});

test("V68: Keep mine writes over the text that was shown, and not over a later one", async () => {
  const { gil, task, row, written, later } = await draftOfTwo();
  await gil("saveDraftText", { task_id: task.id, body: "Gil's words.", base: written });
  const { changed } = await va("saveDraftText", { task_id: task.id, body: "Mine.", base: written });
  await later();
  await gil("saveDraftText", { task_id: task.id, body: "Gil's words, longer.", base: changed.version });
  const again = await va("saveDraftText", { task_id: task.id, body: "Mine.", base: changed.version });
  assert.deepEqual([again.ok, again.changed.body], [false, "Gil's words, longer."]);
  await later();
  assert.equal((await va("saveDraftText", { task_id: task.id, body: "Mine.", base: again.changed.version })).ok, true);
  assert.equal(row.body, "Mine.");
  assert.equal((await gil("saveDraftText", { task_id: task.id, body: "Gil's words, longer.", base: changed.version })).ok, false);
});

test("V68: after Gil's text is used, the own text can come back over it", async () => {
  const { gil, task, row, written, later } = await draftOfTwo();
  await gil("saveDraftText", { task_id: task.id, body: "Gil's words.", base: written });
  const { changed } = await va("saveDraftText", { task_id: task.id, body: "Mine.", base: written });
  await later();
  assert.equal((await va("saveDraftText", { task_id: task.id, body: "Mine.", base: changed.version })).ok, true);
  assert.equal(row.body, "Mine.");
});

test("V68: fast saves and two tabs of one person never raise the question", async () => {
  const { task, row, written, later } = await draftOfTwo();
  for (const body of ["O", "On", "One", "One tab."]) {
    assert.equal((await va("saveDraftText", { task_id: task.id, body, base: written })).ok, true);
    await later();
  }
  assert.equal((await va("saveDraftText", { task_id: task.id, body: "The other tab.", base: written })).ok, true);
  assert.equal(row.body, "The other tab.");
});

test("V68: a new draft is not written over what somebody else changed, and is itself a change to the others", async () => {
  const { GIL, gil, task, row, written, later } = await draftOfTwo();
  answer = { draft: "Written again.", gaps: [] };
  await gil("saveDraftText", { task_id: task.id, body: "Gil's words.", base: written });
  await assert.rejects(va("redraftTask", { task_id: task.id, base: written }), { message: "Gil changed this draft.", status: 409 });
  assert.deepEqual([row.body, row.status], ["Gil's words.", "ready"]);
  await later();
  const next = await gil("redraftTask", { task_id: task.id, base: row.edited_at });
  assert.deepEqual([next.status, next.body, row.edited_by, row.edited_at], ["ready", "Written again.", GIL.id, null]);
  await later();
  const refused = await va("saveDraftText", { task_id: task.id, body: "Mine.", base: written });
  assert.deepEqual([refused.ok, refused.changed.body], [false, "Written again."]);
  // While it is being written nobody saves, as before.
  row.status = "working";
  await assert.rejects(va("saveDraftText", { task_id: task.id, body: "Mine.", base: row.updated_at }), /being written again/);
});

/* ---------- Past clients, a name twice, and what comes up on the User's home ---------- */

const listOf = async (who = user) => (await who("listProjects", who === user ? {} : { agent_id: USER.id })) as unknown as Row[];
const herCard = async () => (await listOf()).find((p) => p.id === PROJECT) as Row;

test("U61: a past client pauses its watches, ends its link, keeps its requests, and comes back with new work", async () => {
  await submit(await add(user, "Texts", "text_upload", [COMPS]));
  const open = tables.tasks.filter((t) => t.status === "received").length;
  const watch = await va("createWatch", { project_id: PROJECT, condition: "A new listing on Tulsa St" });
  watch.status = "active";
  tables.watches[0].status = "active";
  await va("createShareLink", { project_id: PROJECT });
  await user("updateProject", { project_id: PROJECT, archive: true });
  const at = tables.projects[0].archived_at;
  assert.ok(at);
  assert.deepEqual([tables.watches[0].status, !!tables.share_links[0].revoked_at], ["paused", true]);
  // Twice is once.
  await va("updateProject", { project_id: PROJECT, archive: true });
  assert.equal(tables.projects[0].archived_at, at);
  // What the VA suggests, or a file the VA adds, is not her doing.
  await va("createTask", { project_id: PROJECT, title: "Send Connie a card", suggest: true });
  const file = { project_id: PROJECT, kind: "project", name: "deed.pdf", url: "https://example.com/deed.pdf" };
  await va("addFile", file);
  assert.equal(tables.projects[0].archived_at, at);
  const row = await herCard();
  assert.deepEqual([row.archived_at, row.with_assistant.length, row.coming], [at, open, []]);
  const refused = { message: "This is a past client. Move the client back first.", status: 409 };
  await assert.rejects(va("createWatch", { project_id: PROJECT, condition: "Another listing" }), refused);
  await assert.rejects(va("updateWatch", { watch_id: tables.watches[0].id, status: "active" }), refused);
  await assert.rejects(va("createShareLink", { project_id: PROJECT }), refused);
  const queue = await va("vaQueue", { agent_id: USER.id });
  assert.deepEqual(queue.projects, []);
  for (const work of [
    () => user("createTask", { project_id: PROJECT, title: "Find the deed" }),
    () => va("createEvent", { project_id: PROJECT, title: "Call", source: "note", event_type: "note", text: "Connie called and wants to know about the deed." }),
    () => user("updateProject", { project_id: PROJECT, archive: false }),
    () => user("addFile", file),
    () => user("assignTask", { task_id: tables.tasks.find((t) => t.title === "Send Connie a card")!.id }),
  ]) {
    tables.projects[0].archived_at = at;
    await work();
    assert.equal(tables.projects[0].archived_at, null);
  }
});

test("U61: nothing about a past client is in the check-in or the morning brief", async () => {
  const event = await add(user, "Texts", "text_upload", [{ section: "questions", tag: null, statement: "Does the washer stay?" }, { ...COMPS, follow_up_date: new Date().toISOString().slice(0, 10) }]);
  await va("setVerdict", { fact_id: factOf(event).id, verdict: "insufficient" });
  await va("setVerdict", { fact_id: factOf(event, 1).id, verdict: "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  assert.equal((await herCard()).waiting.length, 1);
  assert.match(await briefToday(), /washer/);
  tables.projects[0].archived_at = "2026-12-20T00:00:00Z";
  assert.equal((await herCard()).waiting.length, 0);
  assert.equal(await briefToday(), "");
});

test("U77: a name the User has already makes no client, whoever types it, and a double tap still makes one", async () => {
  const has = (message: string) => (err: Row) => {
    assert.deepEqual([err.message, err.status, err.client], [message, 409, { id: PROJECT, client_name: "Connie Alvarado" }]);
    return true;
  };
  await assert.rejects(user("createProject", { client_name: "  connie   ALVARADO " }), has("You already have a client named Connie Alvarado."));
  await assert.rejects(va("createProject", { agent_id: USER.id, client_name: "Connie Alvarado" }), has("Diane already has a client named Connie Alvarado."));
  tables.projects[0].archived_at = "2026-12-20T00:00:00Z";
  await assert.rejects(user("createProject", { client_name: "Connie Alvarado" }), has("You already have a client named Connie Alvarado."));
  assert.equal(tables.projects.length, 1);
  const real = Date.now;
  Date.now = () => clock;
  try {
    const [one, two] = [await user("createProject", { client_name: "Ona Reyes" }), await user("createProject", { client_name: "Ona Reyes" })];
    assert.deepEqual([one.id === two.id, tables.projects.length], [true, 2]);
  } finally {
    Date.now = real;
  }
});

test("U77: only a client nothing hangs on can be deleted", async () => {
  const made = await user("createProject", { client_name: "Typo" });
  Object.assign(tables.projects.at(-1) as Row, { is_own: false, archived_at: null });
  assert.equal((await user("getProject", { project_id: made.id })).empty, true);
  const others = as(person("agent", "Somebody Else"));
  await assert.rejects(others("deleteProject", { project_id: made.id }), { status: 403 });
  for (const table of ["events", "tasks", "files", "client_contacts"]) {
    tables[table].push({ id: randomUUID(), project_id: made.id, agent_id: USER.id, status: "dismissed", kind: "source" });
    await assert.rejects(user("deleteProject", { project_id: made.id }), { status: 409 }, table);
    tables[table].pop();
  }
  await va("deleteProject", { project_id: made.id });
  assert.deepEqual(tables.projects.map((p) => p.id), [PROJECT]);
});

test("U33: her home has the days of the next week, checked or not, and leaves out what was replaced", async () => {
  const day = (n: number) => new Date(Date.now() - 7 * 3600e3 + n * 86400000).toISOString().slice(0, 10);
  const due = (n: number, statement: string) => ({ section: "next_steps", tag: "Client", subject: "Connie", statement, follow_up_date: day(n) });
  await submit(await add(user, "One", "text_upload", [due(3, "Connie will sign."), due(0, "Connie will call."), due(7, "Connie will move."), due(8, "Connie will be gone."), due(-1, "Connie was here.")]));
  const second = await add(user, "Two", "text_upload", [due(5, "Connie will pay.")]);
  const coming = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text, c.unverified]);
  assert.deepEqual(await coming(), [[day(0), "Connie will call.", false], [day(3), "Connie will sign.", false], [day(5), "Connie will pay.", true], [day(7), "Connie will move.", false]]);
  // What the second conversation settled or replaced is off her page, and off this list.
  tables.events.find((e) => e.id === second)!.settles = [tables.facts.find((f) => f.statement === "Connie will sign.")!.id];
  factOf(second).supersedes_id = tables.facts.find((f) => f.statement === "Connie will call.")!.id;
  assert.deepEqual((await coming()).map((c: Row) => c[1]), ["Connie will pay.", "Connie will move."]);
  assert.equal((await listOf(va))[0].coming, undefined);
});

test("U29: what was finished in 14 days is on her home with who delivered it, never beside its Ready row", async () => {
  const ago = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
  const [ready, used, old, fresh] = many(4, "delivered", "2026-12-01");
  Object.assign(ready, { title: "Ready", delivered_at: ago(1), agent_feedback: null });
  Object.assign(used, { title: "Used", delivered_at: ago(13), agent_feedback: "used_as_is" });
  Object.assign(old, { title: "Old", delivered_at: ago(16), agent_feedback: "used_as_is" });
  Object.assign(fresh, { title: "Fresh", delivered_at: ago(2), agent_feedback: "not_used" });
  tables.tasks = [ready, used, old, fresh];
  tables.audit_log.push({ id: "x", action: "task.deliver", object_id: used.id, actor_id: VA.id, at: ago(13), detail: null });
  const row = await herCard();
  assert.deepEqual(row.finished.map((t: Row) => [t.title, t.by]).sort(), [["Fresh", null], ["Used", "Patrick"]]);
  assert.deepEqual(row.waiting.map((r: Row) => r.text), ["Ready"]);
});

test("U60: another assistant is said until she has read it. The first one, and one who came back, are no news", async () => {
  const admin = as(person("admin", "Aaron"));
  const second = person("va", "Paolo Santos");
  tables.profiles.push(second as unknown as Row);
  tables.assignments = [];
  const seen = { ...USER, onboarded_at: "2026-01-01T00:00:00Z" } as Profile;
  const card = async (who = seen) => (await as(who)("me", {})).new_assistant;
  const give = (who: Profile, on: boolean) => admin("adminSetAssignment", { va_id: who.id, agent_id: USER.id, on });
  await give(VA, true);
  assert.equal(await card(), undefined);
  await give(VA, false);
  await give(VA, true);
  assert.equal(await card(), undefined);
  await give(second, true);
  await give(VA, false);
  assert.equal(await card(), "Paolo");
  assert.equal(await card({ ...seen, onboarded_at: null }), undefined);
  await as(seen)("seenAssistant", {});
  assert.equal(await card(), undefined);
});

test("c25: what an answer closed after the submit stands again when the conversation is deleted, moved or opened again", async () => {
  const OLD = { section: "budget", tag: "Budget", statement: "Their budget is $640,000." };
  const NEW = { ...OLD, statement: "Their budget is $655,000.", change_type: "changed" };
  const standing = async () => (await user("getProject", { project_id: PROJECT })).facts.filter((f: Row) => f.section === "budget").map((f: Row) => f.statement);
  for (const how of ["delete", "move", "reopen"]) for (const by of ["VA", "User"]) {
    clean();
    gil();
    const first = await add(user, "First meeting", "text_upload", [OLD]);
    await submit(first);
    const second = await add(user, "They called", "text_upload", [{ ...NEW, supersedes_id: factOf(first).id }]);
    const { id } = factOf(second);
    await va("setVerdict", { fact_id: id, verdict: "insufficient" });
    await va("submitEvent", { event_id: second, checks: CHECKS });
    if (by === "User") await user("answerFact", { fact_id: id, answer: "yes" });
    else {
      await user("answerFact", { fact_id: id, answer: "not_right", from_statement: NEW.statement }).catch(() => undefined);
      Object.assign(factOf(second), { resolved_at: new Date((clock += 1000)).toISOString() });
      tables.audit_log.push({ id: randomUUID(), at: new Date((clock += 1000)).toISOString(), actor_id: USER.id, action: "fact.answer", object_id: id, detail: { answer: "answer", words: "Yes.", question: "Is it?" } });
      await va("settleAnswer", { fact_id: id, from_statement: NEW.statement });
    }
    assert.deepEqual([await standing(), !!factOf(first).resolved_at], [[NEW.statement], true], `${how} ${by}`);
    if (how === "delete") await va("deleteEvent", { event_id: second });
    else if (how === "move") await move(va, second, { project_id: GIL });
    else await va("reopenEvent", { event_id: second });
    assert.equal(factOf(first).resolved_at, null, `${how} ${by}`);
    // While it is open again, its own note stands in the place of the older one.
    assert.deepEqual(await standing(), [how === "reopen" ? NEW.statement : OLD.statement], `${how} ${by}`);
  }
});

test("c35: a price that was replaced and stands again is told on the tickets that were opened in between", async () => {
  const OLD = { section: "budget", tag: "Budget", statement: "Their budget is $640,000." };
  const first = await add(user, "First meeting", "text_upload", [OLD]);
  await submit(first);
  const ask = async (title: string) => ((await user("createTask", { project_id: PROJECT, title, description: "Up to what they can spend now." })) as Row).id as string;
  const before = await ask("Find homes for sale near the park");
  const second = await add(user, "They called", "text_upload", [{ ...OLD, statement: "Their budget is $655,000.", change_type: "changed", supersedes_id: factOf(first).id }]);
  await submit(second);
  const between = await ask("Find homes for sale near the lake");
  const list = async (id: string) => (await va("getTask", { task_id: id })).task.changed_since.map((c: Row) => [c.statement, c.before]);
  assert.deepEqual([await list(before), await list(between)], [[["Their budget is $655,000.", OLD.statement]], []]);
  await va("deleteEvent", { event_id: second });
  assert.deepEqual([await list(before), await list(between)], [[], [[OLD.statement, "Their budget is $655,000."]]]);
});

test("c26: an older note does not stand as checked while the newer one waits for the User or for the VA", async () => {
  const OLD = { section: "budget", tag: "Budget", statement: "Their budget is $640,000." };
  const NEW = { ...OLD, statement: "Their budget is $655,000.", change_type: "changed" };
  const first = await add(user, "First meeting", "text_upload", [OLD]);
  await submit(first);
  const second = await add(user, "They called", "text_upload", [{ ...NEW, supersedes_id: factOf(first).id }]);
  const { id } = factOf(second);
  await va("setVerdict", { fact_id: id, verdict: "insufficient" });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  const page = async (who: typeof user) => {
    const p = await who("getProject", { project_id: PROJECT });
    return [p.facts, p.needsInput, p.userAnswered, p.historyFacts].map((list: Row[]) => list.map((f) => f.statement));
  };
  for (const who of [user, va]) assert.deepEqual(await page(who), [[], [NEW.statement], [], [OLD.statement]]);
  tables.audit_log.push({ id: randomUUID(), at: new Date((clock += 1000)).toISOString(), actor_id: USER.id, action: "fact.answer", object_id: id, detail: { answer: "answer", words: "Yes, 655.", question: "Is it?" } });
  factOf(second).resolved_at = new Date((clock += 1000)).toISOString();
  for (const who of [user, va]) assert.deepEqual(await page(who), [[], [], [NEW.statement], [OLD.statement]]);
  await va("settleAnswer", { fact_id: id, from_statement: NEW.statement });
  assert.deepEqual((await page(va))[0], [NEW.statement]);
  // A question about the budget replaces no budget.
  Object.assign(factOf(second), { section: "questions", verdict: "insufficient", resolved_at: null });
  factOf(first).resolved_at = null;
  assert.deepEqual((await page(va)).slice(0, 2), [[OLD.statement], [NEW.statement]]);
});

test("c25: an older question that was answered with a newer one is open again when that conversation is deleted", async () => {
  const ASKED = { section: "questions", tag: null, statement: "Which lender do they use?" };
  const first = await add(user, "First meeting", "text_upload", [ASKED]);
  await submit(first);
  const second = await add(user, "They called", "text_upload", [{ ...ASKED, statement: "Which lender do they use now?", supersedes_id: factOf(first).id }]);
  const { id } = factOf(second);
  await va("setVerdict", { fact_id: id, verdict: "insufficient" });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  await user("answerFact", { fact_id: id, answer: "answer", asked: null, words: "First Coast." });
  assert.ok(factOf(first).resolved_at);
  await va("deleteEvent", { event_id: second });
  assert.equal(factOf(first).resolved_at, null);
});

test("U33: a day in the words of a note about a home is on her home and on the VA's list", async () => {
  const [ymd, words] = soonDay(3);
  await submit(await add(user, "Inspection", "text_upload", [{ section: "properties", tag: "Detail", subject: "118 Fern St", statement: `The inspection at 118 Fern St is ${words} at 10 AM.` }]));
  assert.deepEqual((await herCard()).coming.map((c: Row) => [c.day, c.unverified]), [[ymd, false]]);
  const dates = (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "dates").items;
  assert.deepEqual(dates.map((i: Row) => i.title), [`The inspection at 118 Fern St is ${words} at 10 AM.`]);
});

test("U33: a note she corrected stays among what comes up with her words and their day, until the VA settles it", async () => {
  const [[, old], [ymd, words], [, far]] = [soonDay(4), soonDay(3), soonDay(20)];
  const first = await add(user, "Money", "text_upload", [{ section: "timeline", tag: "Deadline", statement: `The financing contingency ends on ${old}.` }]);
  await submit(first);
  const f = factOf(first);
  const coming = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text, c.said ?? false, c.unverified]);
  const say = (statement?: string) => user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement, statement });
  const hers = `The financing contingency ends on ${words}.`;
  await say(hers);
  assert.deepEqual(await coming(), [[ymd, hers, true, true]]);
  await user("answerFact", { fact_id: f.id, answer: "undo" });
  assert.deepEqual((await coming()).map((c: unknown[]) => c[1]), [f.statement]);
  // Words without a day, with two, with a far one, and none at all.
  for (const said of ["The financing contingency is not agreed yet.", `It ends on ${words} or ${old}.`, `It ends on ${far}.`, undefined]) {
    await say(said);
    assert.deepEqual(await coming(), [], String(said));
    await user("answerFact", { fact_id: f.id, answer: "undo" });
  }
  await say(hers);
  await va("settleAnswer", { fact_id: f.id, from_statement: f.statement, statement: hers });
  assert.deepEqual(await coming(), [[ymd, hers, false, false]]);
});

/** The day so many days from today where the people of these tests live: as it is stored, and as a sentence says it. */
function soonDay(n: number): [string, string] {
  const at = new Date(Date.now() + n * 86400000);
  const format = (locale: string, more: Intl.DateTimeFormatOptions) => at.toLocaleDateString(locale, { timeZone: USER.timezone ?? "America/Los_Angeles", ...more });
  return [format("en-CA", {}), format("en-US", { weekday: "long", month: "long", day: "numeric" })];
}

test("U61: the watches that paused with a client start again with it, and one a person paused stays paused", async () => {
  tables.watches.push(...["with it", "by hand", "removed", "happened"].map((name) => ({ id: randomUUID(), project_id: PROJECT, agent_id: USER.id, condition: name, status: { "by hand": "paused", happened: "met" }[name] ?? "active", created_at: "2026-12-20T00:00:00Z" })));
  await va("createShareLink", { project_id: PROJECT });
  const status = () => tables.watches.map((w) => w.status);
  await user("updateProject", { project_id: PROJECT, archive: true });
  assert.deepEqual(status(), ["paused", "paused", "paused", "met"]);
  await va("updateWatch", { watch_id: tables.watches[2].id, status: "closed" });
  await user("createTask", { project_id: PROJECT, title: "Find the deed" });
  assert.deepEqual([...status(), !!tables.share_links[0].revoked_at], ["active", "paused", "closed", "met", true]);
  // The next time only what paused then counts.
  await va("updateWatch", { watch_id: tables.watches[0].id, status: "paused" });
  await user("updateProject", { project_id: PROJECT, archive: true });
  await user("updateProject", { project_id: PROJECT, archive: false });
  assert.deepEqual(status(), ["paused", "paused", "closed", "met"]);
});

test("hd-6: a name with another apostrophe or without its accents is the same client", async () => {
  const card = tables.projects[0];
  for (const [name, typed] of [["Kathleen O'Hara", "Kathleen O\u2019Hara"], ["Kathleen O\u2019Hara", "kathleen o'hara"], ["Jos\u00e9 N\u00fa\u00f1ez", "Jose Nunez"], ["Nalani Kealoha", "N\u0101lani Kealoha"], ["Keola Ka\u02bbai", "Keola Ka'ai"]]) {
    card.client_name = name;
    await assert.rejects(user("createProject", { client_name: typed }), { message: `You already have a client named ${name}.`, status: 409, client: { id: PROJECT, client_name: name } });
    // The same card can be given its name in the other way, and keeps it as typed.
    assert.equal((await user("updateProject", { project_id: PROJECT, client_name: typed })).client_name, typed);
  }
  // Another letter is another name, also in a script whose marks are letters.
  for (const [name, typed] of [["Jose Nunez", "Josie Nunez"], ["\u304b\u306a", "\u304c\u306a"]]) {
    card.client_name = name;
    assert.notEqual((await user("createProject", { client_name: typed })).id, PROJECT);
  }
});

test("U78: a client cannot get the name of another current client", async () => {
  const other = await user("createProject", { client_name: "Olive Park" });
  Object.assign(tables.projects.at(-1) as Row, { is_own: false, archived_at: null });
  const rename = (who: typeof user, client_name: string) => who("updateProject", { project_id: PROJECT, client_name });
  await assert.rejects(rename(user, " olive  park"), { message: "You already have a client named Olive Park.", status: 409, client: { id: other.id, client_name: "Olive Park" } });
  await assert.rejects(rename(va, "Olive Park"), { message: `${USER.name.split(" ")[0]} already has a client named Olive Park.`, status: 409 });
  // Its own name in other letters, and the name of a past client, are free.
  const own = tables.projects[0].client_name;
  assert.equal((await rename(user, own.toUpperCase())).client_name, own.toUpperCase());
  Object.assign(tables.projects.at(-1) as Row, { archived_at: "2026-12-20T00:00:00Z" });
  assert.equal((await rename(user, "Olive Park")).client_name, "Olive Park");
});

test("V48: the day of an open promise can be set after its conversation was submitted, once, and taken back", async () => {
  const [[ymd], [other]] = [soonDay(4), soonDay(5)];
  const first = await add(user, "Walk", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will come by the house at 10 on next Wednesday." }, { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call.", follow_up_date: other }]);
  await submit(first);
  const [open, dated] = [factOf(first), factOf(first, 1)];
  const put = (who: typeof va, note: Row, follow_up_date: string | null, more: Row = {}) => who("setVerdict", { fact_id: note.id, day_only: true, from_follow_up_date: note.follow_up_date ?? null, follow_up_date, ...more });
  const coming = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text]);
  const saved = await put(va, open, ymd);
  assert.deepEqual([saved.follow_up_date, saved.verdict], [ymd, "approved"]);
  assert.deepEqual((await coming())[0], [ymd, open.statement]);
  await put(va, open, null);
  assert.deepEqual((await coming()).map((c: string[]) => c[0]), [other]);
  // Nothing else about it can change, a day the note came with stays, and only the VA can do it.
  const locked = { message: "This was already submitted. Reopen it to make changes." };
  await assert.rejects(put(va, dated, ymd), locked);
  await assert.rejects(va("setVerdict", { fact_id: open.id, verdict: "edited", statement: "Diane will not come." }), locked);
  await assert.rejects(put(user, open, ymd), { status: 403 });
  await va("resolveFact", { fact_id: open.id });
  await assert.rejects(put(va, open, ymd), locked);
});

test("d27: an admin's Late has every request without an ETA, opened or not, until it has one or waits on the User", async () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
  const lena = person("admin" as "va", "Lena Hart");
  tables.profiles.push(lena as unknown as Row);
  tables.job_runs = [];
  const [left, seen] = [await user("createTask", { project_id: PROJECT, title: "Find a sign" }), await user("createTask", { project_id: PROJECT, title: "Pull the comps" })];
  for (const t of tables.tasks) Object.assign(t, { created_at: ago(72), assigned_at: ago(72) });
  tables.tasks.find((t) => t.id === left.id)!.assigned_at = ago(73);
  tables.audit_log.push(
    { id: randomUUID(), actor_id: VA.id, action: "va.opened", object_type: "task", object_id: seen.id, at: ago(60), detail: { role: "va" } },
    { id: randomUUID(), actor_id: null, action: "task.follow", object_type: "task", object_id: seen.id, at: ago(50), detail: { event_id: randomUUID() } },
    // The admin's own look counts for nothing here.
    { id: randomUUID(), actor_id: lena.id, action: "va.opened", object_type: "task", object_id: left.id, at: ago(1), detail: { role: "admin" } },
  );
  const { groups } = await as(lena)("vaWorklist", {});
  const late = groups.find((g: Row) => g.key === "late")?.items ?? [];
  assert.deepEqual(late.map((i: Row) => i.key), [`late:ticket:${left.id}`, `late:ticket:${seen.id}`]);
  assert.match(late[0].reason, /^Waiting since /);
  const keys = async () => ((await as(lena)("vaWorklist", {})).groups.find((g: Row) => g.key === "late")?.items ?? []).map((i: Row) => i.key);
  await va("setTaskEta", { task_id: left.id, eta: new Date(Date.now() + 3600000).toISOString() });
  await va("sendTaskMessage", { task_id: seen.id, body: "Which street?", ask: true });
  assert.deepEqual(await keys(), []);
  // Sent back for changes it waits from then on, not from the day it was first sent.
  await va("cancelTask", { task_id: seen.id });
  await va("addFile", { project_id: PROJECT, task_id: left.id, kind: "deliverable", name: "Sign", url: "https://example.com/sign" });
  await va("deliverTask", { task_id: left.id });
  await user("setTaskFeedback", { task_id: left.id, feedback: "revision_requested" });
  assert.deepEqual(await keys(), []);
  for (const m of tables.task_messages) if (/asked for changes\.$/.test(m.body)) m.created_at = ago(30);
  assert.deepEqual(await keys(), [`late:ticket:${left.id}`]);
});

test("d42: a file nobody opened for three weeks is late for the admin, and opening its place clears it", async () => {
  const lena = person("admin" as "va", "Lena Hart");
  tables.profiles.push(lena as unknown as Row);
  tables.job_runs = [];
  await user("addFile", { project_id: PROJECT, kind: "project", name: "roof.pdf", url: "https://example.com/roof.pdf" });
  tables.files[0].created_at = new Date(Date.now() - 21 * 86400000).toISOString();
  const late = async () => ((await as(lena)("vaWorklist", {})).groups.find((g: Row) => g.key === "late")?.items ?? []).map((i: Row) => i.title);
  assert.deepEqual(await late(), ["New file from Diane: roof.pdf"]);
  // e39: what is late with a VA stands on that VA's Today as well.
  assert.ok((await va("vaWorklist", {})).groups.some((g: Row) => g.key === "messages" && g.items.some((i: Row) => /roof\.pdf/.test(i.title))));
  assert.equal((await va("vaMessages", {})).waiting, 1);
  const { unopened } = await va("getProject", { project_id: PROJECT });
  assert.deepEqual(unopened, [`files:${PROJECT}`]);
  await va("vaOpened", { project_id: PROJECT, place: "files" });
  assert.deepEqual(await late(), []);
});

test("d8: the daily check is late 26 hours after the first account or the last run, and not before", async () => {
  const lena = person("admin" as "va", "Lena Hart");
  const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
  tables.profiles = [USER, VA, lena].map((p) => ({ ...(p as unknown as Row), created_at: ago(20) }));
  tables.job_runs = [];
  const late = async () => !!(await as(lena)("vaWorklist", {})).daily_late;
  assert.equal(await late(), false);
  tables.profiles[1].created_at = ago(27);
  assert.equal(await late(), true);
  tables.job_runs = [{ name: "daily", ran_at: ago(25) }];
  assert.equal(await late(), false);
  tables.job_runs[0].ran_at = ago(27);
  assert.equal(await late(), true);
});

test("ep2-2: an admin's Today has how the service runs only when something of it does not, and a VA's never", async () => {
  const lena = person("admin" as "va", "Lena Hart");
  const ago = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();
  tables.profiles.push({ ...(lena as unknown as Row), created_at: ago(20) });
  tables.notifications = [];
  tables.job_runs = [{ name: "daily", ran_at: ago(2), failed: [] }, { name: "notices", ran_at: ago(0), failed: [] }];
  const list = async (who = lena) => await as(who)("vaWorklist", {});
  assert.equal("service" in (await list()), false);
  const before = (await as(lena)("vaMessages", {})).waiting;
  tables.job_runs[1].ran_at = ago(5);
  tables.events.push({ id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title: "Call", source: "recording", status: "failed", audio_path: "a/x.m4a", source_path: null, occurred_at: ago(1), created_at: ago(1), status_changed_at: ago(1), error: "This is not working right now. Tell your admin.", settles: [] });
  const { service } = await list();
  assert.deepEqual([service.notices_since, service.recordings, service.reading], [tables.job_runs[1].ran_at, "stopped", undefined]);
  // The line counts once, beside the conversation that failed.
  assert.equal((await as(lena)("vaMessages", {})).waiting, before + 2);
  assert.equal("service" in (await list(VA)), false);
});

test("d23: a time set before the delivery counts no more once changes are asked, nor does a day that has passed", async () => {
  const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: USER.timezone ?? "America/Los_Angeles" });
  const { id } = await user("createTask", { project_id: PROJECT, title: "Find a sign", needed_by: day(3) });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  await va("addFile", { project_id: PROJECT, task_id: id, kind: "deliverable", name: "Sign", url: "https://example.com/sign" });
  await va("deliverTask", { task_id: id });
  await user("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
  const place = async () => (await va("vaWorklist", {})).groups.filter((g: Row) => g.items.some((i: Row) => i.key === `ticket:${id}`)).map((g: Row) => [g.key, g.items.find((i: Row) => i.key === `ticket:${id}`).reason]);
  const { task } = await user("getTask", { task_id: id });
  assert.deepEqual([task.eta, task.promised, task.day_met], [null, day(3), false]);
  assert.deepEqual(await place(), [["eta", "Due in 3 days"]]);
  // The day passes. The work came before it, so nobody is late by it.
  for (const a of tables.audit_log) if (a.object_id === id && a.action === "task.needed_by") Object.assign(a, { at: new Date(Date.now() - 9 * 86400000).toISOString(), detail: { ...a.detail, needed_by: day(-2) } });
  assert.deepEqual(await place(), [["eta", "Sent today"]]);
  const again = (await user("getTask", { task_id: id })).task;
  assert.deepEqual([again.promised, again.day_met], [day(-2), true]);
  assert.equal(expectedOpen(again, USER.timezone), null);
  // A new time counts, and so does a new day.
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() - 3600000).toISOString() });
  assert.match((await place())[0][1], /^Overdue by 1 hour/);
});

test("d48: done without a file needs an answer as the last word, and the server says the same", async () => {
  const { id } = await user("createTask", { project_id: "none", title: "I am away from Dec 28 to Jan 4" });
  await assert.rejects(va("deliverTask", { task_id: id }), /Write a message, or add a file or a link/);
  await va("sendTaskMessage", { task_id: id, body: "Which days?", ask: true });
  await assert.rejects(va("deliverTask", { task_id: id }), /Diane has not answered your question yet\./);
  await user("sendTaskMessage", { task_id: id, body: "Both of them." });
  await assert.rejects(va("deliverTask", { task_id: id }), /Write a message, or add a file or a link/);
  await va("sendTaskMessage", { task_id: id, body: "Noted, thank you." });
  await va("deliverTask", { task_id: id });
  assert.equal(tables.tasks.find((t) => t.id === id)?.status, "delivered");
});

test("d21: a VA is told once which User was taken away, and not of one who is back or closed", async () => {
  const removed = (agent_id: string, days: number, action = "assignment.remove") => tables.audit_log.push({ id: randomUUID(), action, object_type: "assignment", object_id: VA.id, detail: { agent_id }, at: new Date(Date.now() - days * 86400000).toISOString() });
  assert.deepEqual([(await va("me", {})).lost, (await va("me", {})).had_users], [undefined, true]);
  tables.assignments = [];
  assert.equal((await va("me", {})).had_users, false);
  removed(USER.id, 1);
  assert.deepEqual((await va("me", {})).lost.map((l: Row) => [l.id, l.name]), [[USER.id, "Diane"]]);
  assert.equal((await va("me", {})).had_users, true);
  assert.equal((await user("me", {})).lost, undefined);
  tables.audit_log = [];
  removed(USER.id, 15);
  assert.equal((await va("me", {})).lost, undefined);
  // Given and taken by turns, only where it stands now counts.
  tables.audit_log = [];
  removed(USER.id, 3); removed(USER.id, 2, "assignment.add");
  tables.assignments = [{ agent_id: USER.id, va_id: VA.id }];
  assert.equal((await va("me", {})).lost, undefined);
});

test("d63: staff read why a file could not be prepared, and are not offered a second try that cannot help", async () => {
  const read = async (over: Row) => {
    const id = randomUUID();
    tables.events.push({ id, project_id: PROJECT, agent_id: USER.id, title: "Blank", source: "transcript_upload", status: "failed", event_type: "call", audio_path: null, source_path: null, occurred_at: new Date().toISOString(), created_at: new Date().toISOString(), ...over });
    const { event } = await va("getEvent", { event_id: id });
    return [event.error, event.no_retry ?? false];
  };
  const NONE = "There is no text in this file. Ask for another copy.";
  assert.deepEqual(await read({ error: NONE, source_path: "a/Blank.txt" }), [NONE, true]);
  assert.deepEqual(await read({ error: NONE, source_path: "a/shot.png" }), [NONE, false]);
  assert.deepEqual(await read({ error: NONE, audio_path: "a/call.m4a" }), [NONE, false]);
  assert.deepEqual(await read({ error: "socket hang up", source_path: "a/Blank.txt" }), ["We could not read this conversation.", false]);
  // ec-ec-10: rows from before the sentences said what to do.
  assert.deepEqual(await read({ error: "This did not finish.", source_path: "a/Blank.txt" }), ["We could not read this conversation.", false]);
  const BROKEN = "This file could not be read. Ask for another copy.";
  for (const error of [BROKEN, "This file could not be read."]) assert.deepEqual(await read({ error, source_path: "a/Blank.docx" }), [BROKEN, true]);
});

test("c8: the ticket says who sent it or wrote it down, and when, for each way a request can come", async () => {
  const sent = async (id: string) => {
    const d = await va("getTask", { task_id: id });
    return d.sent ? [d.sent.name, d.sent.logged, d.sent.at] : null;
  };
  const rowOf = (id: string) => tables.tasks.find((t) => t.id === id) as Row;
  const app = await user("createTask", { project_id: PROJECT, title: "Homes" });
  assert.deepEqual(await sent(app.id), ["Diane", false, rowOf(app.id).assigned_at]);
  assert.equal("sent" in (await user("getTask", { task_id: app.id })), false);
  const logged = await va("createTask", { project_id: PROJECT, title: "Order a sign", description: "Two feet wide.", requested_via: "text" });
  assert.deepEqual(await sent(logged.id), ["Patrick", true, rowOf(logged.id).assigned_at]);
  // An idea of the VA: nobody sent it until the User says yes, here or by text.
  const idea = async (title: string) => (await va("createTask", { project_id: PROJECT, suggest: true, title, description: "I would ask." })).id as string;
  const [here, byText] = [await idea("Call the school"), await idea("Book a cleaner")];
  assert.equal(await sent(here), null);
  await user("assignTask", { task_id: here });
  assert.deepEqual(await sent(here), ["Diane", false, rowOf(here).assigned_at]);
  await va("assignTask", { task_id: byText, requested_via: "text" });
  assert.deepEqual(await sent(byText), ["Patrick", true, rowOf(byText).assigned_at]);
  rowOf(app.id).requested_via = "several";
  assert.equal((await sent(app.id))?.[0], "Diane");
  // What came out of a conversation or a watch, nobody sent.
  for (const via of ["auto", "watch"]) {
    Object.assign(rowOf(app.id), { requested_via: via, created_by: via === "watch" ? VA.id : null });
    assert.equal(await sent(app.id), null);
  }
});

test("c43: the ticket knows when its ETA was set", async () => {
  const { id } = await user("createTask", { project_id: PROJECT, title: "Homes" });
  assert.equal("eta_set_at" in (await va("getTask", { task_id: id })), false);
  await va("setTaskEta", { task_id: id, eta: "2027-01-08T17:00:00Z" });
  const at = tables.audit_log.findLast((a) => a.action === "task.eta")?.at;
  assert.equal((await va("getTask", { task_id: id })).eta_set_at, at);
  assert.equal("eta_set_at" in (await user("getTask", { task_id: id })), false);
});

test("c20: a request about no client is finished once a VA wrote on it, without a file, and she finds the words", async () => {
  tables.notifications = [];
  const own = randomUUID();
  tables.projects.push({ ...tables.projects[0], id: own, client_name: "Other requests", is_own: true });
  const task = await user("createTask", { project_id: own, title: "I am away from Dec 28 to Jan 4" });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  const finish = () => va("deliverTask", { task_id: task.id });
  await assert.rejects(finish(), /Write a message, or add a file or a link, before you finish this\./);
  // What the User wrote, or a VA wrote down for the User, is no answer.
  await user("sendTaskMessage", { task_id: task.id, body: "Back on the 5th." });
  await va("sendTaskMessage", { task_id: task.id, body: "And no calls.", as_agent: true, channel: "text" });
  await assert.rejects(finish(), /Write a message/);
  await va("sendTaskMessage", { task_id: task.id, body: "I will tell everybody who writes." });
  await finish();
  // The messages of these tests run ahead of the clock.
  row.delivered_at = new Date((clock += 1000)).toISOString();
  assert.deepEqual([row.status, threadOf(task).slice(-2)], ["delivered", ["I will tell everybody who writes.", "Patrick finished this request."]]);
  assert.match((await va("getTask", { task_id: task.id })).notice.words, /^Your request is done: I am away from Dec 28 to Jan 4\. See it in Notique: https/);
  const hers = async () => ((await user("listProjects", {})) as unknown as Row[]).find((p) => p.id === own) as Row;
  assert.deepEqual((await hers()).waiting.map((w: Row) => [w.kind, w.id]), [["ready", task.id]]);
  // Her screen says so when she reads it.
  await user("getTask", { task_id: task.id });
  row.delivered_at = new Date().toISOString();
  await user("setTaskFeedback", { task_id: task.id, feedback: "used_as_is" });
  assert.deepEqual((await hers()).finished.map((f: Row) => [f.id, f.by]), [[task.id, "Patrick"]]);
  // Opened again and finished with a file, it is a delivery as any other.
  await va("setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
  tables.files.push({ id: randomUUID(), task_id: task.id, project_id: own, name: "Reply", kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
  await finish();
  assert.equal(threadOf(task).at(-1), "Patrick Hale delivered the work.");
  await va("setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
  await assert.rejects(finish(), /Add the new version/);
  // A request about a client still needs a file or a link.
  const other = await user("createTask", { project_id: PROJECT, title: "Homes" });
  await va("sendTaskMessage", { task_id: other.id, body: "Here they are." });
  await assert.rejects(va("deliverTask", { task_id: other.id }), /Add a file or a link/);
});

test("c44: the warning that the request changed goes once a VA has written on the draft with the change on the screen", async () => {
  const { id } = await user("createTask", { project_id: PROJECT, title: "Order the yard sign", description: "For Friday.", needed_by: "2027-01-08" });
  answer = { draft: "A sign for Friday.", gaps: [] };
  await redraft(id);
  assert.equal(await draftOf(id), false);
  await user("updateTask", { task_id: id, needed_by: "2027-01-11" });
  assert.equal(await draftOf(id), true);
  // A page that did not know of the change yet: these words may be about the old day.
  await va("saveDraftText", { task_id: id, body: "A sign for Friday, two feet wide." });
  assert.equal(await draftOf(id), true);
  await va("saveDraftText", { task_id: id, body: "A sign for Monday, two feet wide.", seen_change: true });
  assert.equal(await draftOf(id), false);
  const kept = () => tables.audit_log.filter((a) => a.action === "task.draft" && a.object_id === id).length;
  const before = kept();
  await va("saveDraftText", { task_id: id, body: "A sign for Monday, three feet wide.", seen_change: true });
  assert.equal(kept(), before);
  // The next change is a change again.
  await user("updateTask", { task_id: id, needed_by: "2027-01-12" });
  assert.equal(await draftOf(id), true);
});

test("c44: words of the VA that still say what the User corrected keep the line about them", async () => {
  await add(user, "Texts", "text_upload", [OFFERED, TERMS]);
  const [ticket] = tables.tasks;
  answer = { draft: "An offer of $485,000.", gaps: [] };
  await redraft(ticket.id);
  const price = tables.facts.find((f) => f.section === "budget") as Row;
  await user("correctFact", { fact_id: price.id, statement: "Connie is comfortable offering $480,000 for the Harbor Street house." });
  assert.equal(await draftOf(ticket.id), true);
  await va("saveDraftText", { task_id: ticket.id, body: "They offer $485,000 in cash.", seen_change: true });
  assert.deepEqual(await oldIn(ticket.id), [false, [["$485,000", "$480,000"]]]);
  await va("saveDraftText", { task_id: ticket.id, body: "They offer $480,000 in cash.", seen_change: true });
  assert.deepEqual(await oldIn(ticket.id), [false, []]);
});

test("a newer price that waits for the User or for the VA is on the open tickets, not checked, and so is what the User put right", async () => {
  const OLD = { section: "budget", tag: "Budget", statement: "Their budget is $640,000." };
  const NOW = "Their budget is $655,000.";
  const first = await add(user, "First meeting", "text_upload", [OLD]);
  await submit(first);
  const { id } = (await user("createTask", { project_id: PROJECT, title: "Find homes for sale near the park", description: "Up to $640,000." })) as Row;
  const list = async () => (await va("getTask", { task_id: id })).task.changed_since.map((c: Row) => [c.statement, c.before, c.checked, c.by_user]);
  const second = await add(user, "They called", "text_upload", [{ ...OLD, statement: NOW, change_type: "changed", supersedes_id: factOf(first).id }]);
  const note = factOf(second);
  await va("setVerdict", { fact_id: note.id, verdict: "insufficient" });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  const waits = [[NOW, OLD.statement, false, false]];
  assert.deepEqual(await list(), waits);
  await user("answerFact", { fact_id: note.id, answer: "yes" });
  assert.deepEqual(await list(), [[NOW, OLD.statement, true, false]]);
  // She puts it right herself. Until the VA has saved it, it is not checked.
  const HERS = "Their budget is $660,000.";
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  await user("answerFact", { fact_id: note.id, answer: "yes" });
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: NOW, statement: HERS });
  assert.deepEqual(await list(), [[HERS, OLD.statement, false, true]]);
  await va("settleAnswer", { fact_id: note.id, from_statement: NOW, statement: HERS });
  assert.deepEqual(await list(), [[HERS, OLD.statement, true, true]]);
  // Only that it is not true: nothing newer is known yet.
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: HERS });
  assert.deepEqual(await list(), []);
});

/* ---------- Lists that grow ---------- */

/** So many rows made one by one, each a second newer than the one before. */
const manyOf = (n: number, of: (i: number) => Row): Row[] => Array.from({ length: n }, (_, i) => ({ id: randomUUID(), created_at: new Date(Date.parse("2026-12-20T10:00:00Z") + i * 1000).toISOString(), ...of(i) }));
const talk = (i: number, status: string, over: Row = {}): Row => ({ project_id: PROJECT, agent_id: USER.id, title: `Call ${i}`, source: "note", status, occurred_at: "2026-12-20T10:00:00Z", due_at: "2026-12-28T16:00:00Z", submitted_at: status === "submitted" ? "2026-12-20T12:00:00Z" : null, submitted_by: status === "submitted" ? VA.id : null, settles: [], speaker_map: {}, checks: {}, ...over });
const noted = (event_id: unknown, over: Row = {}): Row => ({ project_id: PROJECT, event_id, section: "needs", tag: null, subject: null, statement: "Wants a garage.", ai_statement: "Wants a garage.", verdict: "approved", confidence: 0.9, evidence: [], origin: "ai", position: 0, resolved_at: null, supersedes_id: null, change_type: "new", follow_up_date: null, suggested_task: null, verified_by: VA.id, ...over });

test("d35: an admin's Today and its number load with every User there is, and nobody is left out", async () => {
  const boss = as(person("admin", "Lena Park"));
  const others = manyOf(1204, (i) => ({ ...person("agent", `User ${i}`), closed_at: null }));
  tables.profiles.push(...others);
  tables.assignments = others.map((u) => ({ agent_id: u.id, va_id: VA.id, created_at: "2026-12-01T00:00:00Z", profiles: { name: VA.name } }));
  Object.assign(tables, { job_runs: [{ name: "daily", ran_at: new Date().toISOString() }], contact_prefs: [], push_devices: [] });
  tables.projects.push(...others.map((u) => ({ ...tables.projects[0], id: `card-${u.id}`, agent_id: u.id })));
  tables.tasks = manyOf(1204, (i) => ({ number: i, project_id: `card-${others[i].id}`, agent_id: others[i].id, title: `Compare homes ${i}`, description: "", status: "received", requested_via: "in_app", eta: null, origin_fact_id: null, origin_event_id: null, assigned_at: null, delivered_at: null, logged_ms: 0 }));
  tables.task_messages = tables.tasks.map((t) => ({ id: randomUUID(), task_id: t.id, sender_id: t.agent_id, sender_role: "agent", body: "And?", created_at: new Date().toISOString() }));
  const list = await boss("vaWorklist", {});
  const total = (key: string) => list.groups.find((g: Row) => g.key === key)?.total;
  // Diane has no assistant.
  assert.deepEqual([total("messages"), total("eta"), total("unserved")], [1204, 1204, 1]);
  assert.equal((await boss("vaMessages", {})).waiting, total("messages") + total("unserved"));
  assert.equal((await boss("me", {})).agents.length, 1205);
  assert.equal(((await boss("adminListUsers", {})) as unknown as Row[]).filter((u) => u.role === "agent").length, 1205);
});

test("d59: a client with hundreds of verified conversations opens, with every note in one order", async () => {
  tables.events = manyOf(1100, (i) => talk(i, "submitted"));
  tables.facts = tables.events.map((e, i) => ({ id: randomUUID(), created_at: e.created_at, ...noted(e.id, { statement: `Note ${i}.`, verdict: i % 2 ? "approved" : "insufficient" }) }));
  const one = await va("getProject", { project_id: PROJECT });
  assert.deepEqual([one.events.length, one.facts.length, one.needsInput.length], [1100, 550, 550]);
  assert.deepEqual(one.facts.slice(0, 2).map((f: Row) => f.statement), ["Note 1099.", "Note 1097."]);
  assert.equal((await user("getProject", { project_id: PROJECT })).needsInput.length, 550);
  const [home] = (await user("listProjects", {})) as unknown as Row[];
  assert.equal(home.event_count, 1100);
  // A new conversation is read against them, opens for its check and is submitted.
  const event = await add(user, "One more", "text_upload", [{ section: "needs", statement: "Wants a yard." }]);
  assert.equal((await va("getEvent", { event_id: event })).facts.length, 1);
  await submit(event);
  assert.equal((await va("getProject", { project_id: PROJECT })).facts.length, 551);
});

test("d59: one conversation with 1500 notes is shown whole, submitted and opened again", async () => {
  const [old, long] = [randomUUID(), randomUUID()];
  tables.events = [{ id: old, created_at: "2026-12-19T10:00:00Z", ...talk(0, "submitted") }, { id: long, created_at: "2026-12-20T10:00:00Z", ...talk(1, "in_review") }];
  const before = manyOf(1500, (i) => noted(old, { statement: `Older ${i}.` }));
  const notes = manyOf(1500, (i) => noted(long, { statement: `Newer ${i}.`, position: i, supersedes_id: before[i].id, ...(i < 300 ? { section: "next_steps", tag: "Other", suggested_task: { title: `Job ${i}`, description: "", category: "Research", est_minutes: null } } : {}) }));
  tables.facts = [...before, ...notes];
  assert.equal((await va("getEvent", { event_id: long })).facts.length, 1500);
  // The last note counts like the first.
  notes[1499].verdict = "pending";
  await assert.rejects(va("submitEvent", { event_id: long, checks: CHECKS }), { status: 400 });
  notes[1499].verdict = "approved";
  const sent = await va("submitEvent", { event_id: long, checks: CHECKS });
  assert.deepEqual([sent.accepted, sent.suggested_tasks], [1500, 300]);
  const closed = () => tables.facts.filter((f) => f.event_id === old && f.resolved_at).length;
  assert.equal(closed(), 1500);
  await va("reopenEvent", { event_id: long });
  assert.equal(closed(), 0);
});

test("the morning brief finds a day among hundreds of verified conversations", async () => {
  tables.events = manyOf(450, (i) => talk(i, "submitted"));
  const { dueFollowUps } = await import("@/lib/server/rpc");
  tables.facts = manyOf(1, () => noted(tables.events[449].id, { section: "timeline", statement: "The inspection is today.", follow_up_date: "2026-12-26" }));
  assert.deepEqual((await dueFollowUps(tables.events.map((e) => e.id as string), [], "2026-12-26")).map((f) => f.statement), ["The inspection is today."]);
});

/* ---------- A verified conversation goes at any time ---------- */

const PRICE = (statement: string, over: Row = {}) => ({ section: "budget", tag: "Budget", statement, ...over });
const said = async (who = va) => (await who("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement).sort();

/** Three verified conversations, long ago. Each of the later ones changes the price of the one before. */
async function prices() {
  const first = await add(user, "First meeting", "text_upload", [PRICE("Connie asks $400,000.")]);
  await submit(first);
  const second = await add(user, "Gil called", "text_upload", [PRICE("Connie asks $420,000.", { supersedes_id: factOf(first).id, change_type: "changed", changed_from: "$400,000" }), CLEANERS]);
  await submit(second);
  const third = await add(user, "Ray called", "text_upload", [PRICE("Connie asks $440,000.", { supersedes_id: factOf(second).id, change_type: "changed", changed_from: "$420,000" })]);
  await submit(third);
  for (const e of [first, second, third]) eventOf(e).submitted_at = "2026-11-01T00:00:00Z";
  return { first, second, third };
}

test("d50: a conversation whose notes a later verified one changed is deleted, and the later notes stand", async () => {
  const { first, second, third } = await prices();
  assert.deepEqual(await va("deleteRefused", { event_id: second }), { why: null, cancels: 1 });
  const was = { ...eventOf(third) };
  await va("deleteEvent", { event_id: second });
  assert.deepEqual(eventOf(third), was);
  // The newest price replaces the first one now, and nothing repeats the words that are gone.
  const note = factOf(third);
  assert.deepEqual([note.supersedes_id, note.changed_from, note.verdict], [factOf(first).id, null, "approved"]);
  for (const who of [user, va]) assert.deepEqual(await said(who), ["Connie asks $440,000."]);
  assert.ok(factOf(first).resolved_at);
  // c25: once that one goes too, the first price stands again.
  await va("deleteEvent", { event_id: third });
  for (const who of [user, va]) assert.deepEqual(await said(who), ["Connie asks $400,000."]);
});

test("d50: a promise that two later conversations closed stands again only when both are gone", async () => {
  const PAY = { section: "next_steps", tag: "Client", subject: "Connie" };
  const first = await add(user, "First meeting", "text_upload", [{ ...PAY, statement: "Connie will send her pay stubs." }]);
  await submit(first);
  const second = await add(user, "Gil called", "text_upload", [{ ...PAY, statement: "Connie will send her pay stubs and her taxes.", supersedes_id: factOf(first).id }]);
  await submit(second);
  const third = await add(user, "Ray called", "text_upload", [{ ...PAY, statement: "Connie will send her pay stubs, her taxes and her ID.", supersedes_id: factOf(second).id }]);
  await submit(third);
  await va("deleteEvent", { event_id: second });
  assert.deepEqual(await said(), ["Connie will send her pay stubs, her taxes and her ID."]);
  await va("deleteEvent", { event_id: third });
  assert.deepEqual(await said(), ["Connie will send her pay stubs."]);
});

test("d50: the first one goes, and the later note stands on its own as a new one", async () => {
  const { first, second, third } = await prices();
  await va("deleteEvent", { event_id: first });
  const note = factOf(second);
  assert.deepEqual([note.supersedes_id, note.change_type, note.changed_from], [null, "new", null]);
  assert.deepEqual([eventOf(second).status, eventOf(third).status], ["submitted", "submitted"]);
  assert.deepEqual(await said(), ["Connie asks $440,000.", CLEANERS.statement].sort());
});

test("d50: a delete that fails leaves the later notes as they were", async () => {
  const { second, third } = await prices();
  const [note, event] = [{ ...factOf(third) }, { ...eventOf(third) }];
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => (new URL(String(input)).pathname === "/rest/v1/events" && init?.method === "DELETE" ? Response.json({ message: "down" }, { status: 400 }) : real(input, init));
  const silent = mock.method(console, "error", () => {});
  try {
    await assert.rejects(va("deleteEvent", { event_id: second }));
  } finally {
    globalThis.fetch = real;
    silent.mock.restore();
  }
  assert.deepEqual([factOf(third), eventOf(third), eventOf(second).status], [note, event, "submitted"]);
});

test("d51: finished and cancelled work does not hold a conversation, and open work is named all at once", async () => {
  const more = (n: number) => ({ ...CLEANERS, statement: `Diane will do job ${n}.`, suggested_task: { ...CLEANERS.suggested_task, title: `Job ${n}` } });
  const event = await add(user, "First meeting", "text_upload", [COMPS, more(1), more(2), more(3)]);
  await submit(event);
  const [comps, one, two, three] = tables.tasks;
  Object.assign(comps, { status: "delivered", delivered_at: "2026-12-24T09:00:00Z", agent_feedback: "used_as_is" });
  tables.files.push({ id: randomUUID(), project_id: PROJECT, task_id: comps.id, kind: "deliverable", status: "delivered", name: "Comps.pdf" });
  Object.assign(one, { status: "in_progress" });
  Object.assign(two, { eta: "2026-12-28T17:00:00Z" });
  await user("sendTaskMessage", { task_id: three.id, body: "Any news?" });
  const before = snapshot();
  const why = 'Cancel these first: "Job 1", "Job 2" and "Job 3".';
  assert.deepEqual(await va("deleteRefused", { event_id: event }), { why });
  await assert.rejects(va("deleteEvent", { event_id: event }), { status: 409, message: why });
  assert.deepEqual(await user("deleteRefused", { event_id: event }), { why: `"${comps.title}" was delivered from this conversation. Ask Patrick to delete it.` });
  assert.equal(snapshot(), before);
  for (const t of [one, two]) await va("cancelTask", { task_id: t.id, reason: "Not needed." });
  assert.deepEqual(await va("deleteRefused", { event_id: event }), { why: 'There are messages on "Job 3". Cancel that request first.' });
  await va("cancelTask", { task_id: three.id, reason: "Not needed." });
  await va("deleteEvent", { event_id: event });
  assert.deepEqual(tables.tasks.map((t) => [t.title, t.status, t.origin_event_id, t.origin_fact_id]), [[comps.title, "delivered", null, null], ["Job 1", "cancelled", null, null], ["Job 2", "cancelled", null, null], ["Job 3", "cancelled", null, null]]);
  // She still has what was delivered.
  const task = await user("getTask", { task_id: comps.id });
  assert.deepEqual([task.task.status, task.files.map((f: Row) => f.name)], ["delivered", ["Comps.pdf"]]);
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).tasks.map((t: Row) => t.title), [comps.title]);
});

test("d51: the User reads which open work she can cancel and which her assistant can", async () => {
  const more = (n: number) => ({ ...CLEANERS, statement: `Diane will do job ${n}.`, suggested_task: { ...CLEANERS.suggested_task, title: `Job ${n}` } });
  const event = await add(user, "First meeting", "text_upload", [more(1), more(2), more(3)]);
  const [one, two, three] = tables.tasks;
  Object.assign(one, { status: "in_progress" });
  Object.assign(two, { status: "waiting" });
  await user("sendTaskMessage", { task_id: three.id, body: "Any news?" });
  assert.deepEqual(await user("deleteRefused", { event_id: event }), { why: 'There are messages on "Job 3". Cancel that request first. Ask Patrick to cancel these first: "Job 1" and "Job 2".' });
});

/* ---------- What a draft knows, fourth wave ---------- */

const LETTER = { ...COMPS, statement: "Diane will write the offer letter for 9 Elm Street.", follow_up_date: null, suggested_task: { title: "Write the offer letter", description: "State the offer amount of $455,000.", category: "Document prep" } };
const OFFER = { section: "decisions", statement: "Connie offers $455,000 for 9 Elm Street." };
/** The note, checked, the ticket for the letter, and what the ticket shows. */
async function offered() {
  const event = await add(user, "Offer call", "text_upload", [LETTER, OFFER]);
  await submit(event);
  const [ticket, note] = [tables.tasks[0], tables.facts.find((f) => f.section === "decisions") as Row];
  const open = () => va("getTask", { task_id: ticket.id });
  const say = async (statement: string) => {
    const from_statement = note.statement;
    await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement, statement });
    await va("settleAnswer", { fact_id: note.id, from_statement, statement });
  };
  return { ticket, note, open, say };
}

test("d65: a draft is held against what changed since it was written, also when the price is back at the first one", async () => {
  const { ticket, open, say } = await offered();
  await say(OFFER.statement.replace("455", "445"));
  answer = { draft: "Offer price: $445,000", gaps: [] };
  await redraft(ticket.id);
  assert.deepEqual([(await open()).draft.request_changed, stillThere("Offer price: $445,000", (await open()).draft.corrected_away)], [false, []]);
  await say(OFFER.statement);
  const { task, draft } = await open();
  assert.deepEqual(task.changed_since, []);
  assert.equal(draft.request_changed, true);
  assert.deepEqual(stillThere(draft.body, draft.corrected_away).map((c: Row) => [c.is, c.now]), [["$445,000", "$455,000"]]);
  // Saved with the older amount still in it, the line about it stays. Without it, it goes.
  await va("saveDraftText", { task_id: ticket.id, body: "Offer price: $445,000. Thank you.", seen_change: true });
  assert.deepEqual(await oldIn(ticket.id), [false, [["$445,000", "$455,000"]]]);
  await va("saveDraftText", { task_id: ticket.id, body: "Offer price: $455,000. Thank you.", seen_change: true });
  assert.deepEqual(await oldIn(ticket.id), [false, []]);
});

test("d65: a draft written while a newer conversation stood is older once that conversation is deleted", async () => {
  const BUDGET = { section: "budget", tag: "Budget", statement: "Their budget is $640,000." };
  const first = await add(user, "First meeting", "text_upload", [{ ...LETTER, statement: "Diane will send three homes.", suggested_task: { title: "Shortlist three homes", description: "Homes up to $640,000.", category: "Research" } }, BUDGET]);
  await submit(first);
  const [ticket] = tables.tasks;
  const second = await add(user, "They called", "text_upload", [{ ...BUDGET, statement: "Their budget is $655,000.", change_type: "changed", supersedes_id: tables.facts.find((f) => f.section === "budget")?.id }]);
  await submit(second);
  answer = { draft: "Homes up to $655,000: 12 Pine Street.", gaps: [] };
  await redraft(ticket.id);
  assert.equal(await draftOf(ticket.id), false);
  await va("deleteEvent", { event_id: second });
  assert.equal(await draftOf(ticket.id), true);
  await redraft(ticket.id);
  assert.equal(await draftOf(ticket.id), false);
});

test("d66: a checked note the User says is not true is on the ticket at once, and no draft states its amount any more", async () => {
  const { ticket, note, open } = await offered();
  answer = { draft: "Offer price: $455,000", gaps: [] };
  await redraft(ticket.id);
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement });
  const list = (d: Row) => d.task.changed_since.map((c: Row) => [c.statement, c.checked, c.by_user]);
  const waits = await open();
  assert.deepEqual(list(waits), [[`Diane said this is not true: ${OFFER.statement}`, false, false]]);
  assert.deepEqual([waits.draft.request_changed, waits.draft.corrected_away], [true, []]);
  assert.equal(changeForUser((await user("getTask", { task_id: ticket.id })).task.changed_since[0]), `You said this is not true: ${OFFER.statement}`);
  const strike = (d: Row) => amountParts(d.task.description, d.task.changed_since).filter((x) => x.now !== undefined).map((x) => [x.text, x.now]);
  assert.deepEqual(strike(waits), []);
  // A draft written now does not hear the amount from anywhere, and hears that it is open.
  const told = async () => { await redraft(ticket.id); return JSON.parse(asked.user); };
  const hands = async () => { const t = await told(); assert.doesNotMatch(JSON.stringify([t.request, t.verified_facts]), /455/); assert.match(t.request.details, /State the offer amount of \[ADD: the amount\]\./); return t.request.details.split("\n")[0]; };
  assert.equal(await hands(), 'After "a later conversation": Diane said this is not true: Connie offers [ADD: the amount] for 9 Elm Street.');
  await va("settleAnswer", { fact_id: note.id, from_statement: note.statement, remove: true });
  const removed = await open();
  assert.deepEqual(list(removed), [[`No longer true: ${OFFER.statement}`, true, false]]);
  assert.deepEqual(strike(removed), [["$455,000", ""]]);
  assert.deepEqual(stillThere("Offer price: $455,000", removed.draft.corrected_away).map((c: Row) => [c.is, c.now]), [["$455,000", null]]);
  await hands();
});

test("d66: not true, taken back, and an amount that another note still gives", async () => {
  const { ticket, note, open } = await offered();
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement });
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  assert.deepEqual((await open()).task.changed_since, []);
  tables.facts.push({ ...note, id: randomUUID(), verdict: "approved", resolved_at: null, statement: "Connie and Walt offer $455,000 together." });
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement });
  answer = { draft: "A letter.", gaps: [] };
  await redraft(ticket.id);
  assert.match(JSON.parse(asked.user).request.details, /State the offer amount of \$455,000\./);
});

test("d52: a draft is given what the User answered to the questions of the client, as the words of the User", async () => {
  const event = await add(user, "Offer call", "text_upload", [LETTER, { section: "questions", statement: "Which Wednesday is the walk through?" }]);
  const q1 = tables.facts.find((f) => f.section === "questions") as Row;
  await va("setVerdict", { fact_id: q1.id, verdict: "insufficient" });
  await va("setVerdict", { fact_id: tables.facts.find((f) => f.section === "next_steps")?.id, verdict: "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  const [ticket] = tables.tasks;
  const facts = async () => { answer = { draft: "A letter.", gaps: [] }; await redraft(ticket.id); return JSON.parse(asked.user).verified_facts.filter((f: string) => f.startsWith("answer on ")).map((f: string) => f.replace(/^answer on [^:]+/, "answer")); };
  assert.deepEqual(await facts(), []);
  await user("answerFact", { fact_id: q1.id, answer: "answer", asked: null, words: "Wednesday, December 30." });
  assert.deepEqual(await facts(), ['answer: "Which Wednesday is the walk through?" Diane answered: "Wednesday, December 30."']);
  await user("answerFact", { fact_id: q1.id, answer: "undo" });
  assert.deepEqual(await facts(), []);
});

test("d34 d41: what the User typed over a checked deadline stays in Coming up, hers and the VA's, until it is settled and after", async () => {
  const [[, old], [ymd, words]] = [soonDay(4), soonDay(3)];
  const first = await add(user, "Money", "text_upload", [{ section: "timeline", tag: "Deadline", statement: `The financing contingency ends on ${old}.` }]);
  await submit(first);
  const f = factOf(first);
  const hers = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text]);
  const dates = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "dates").items.map((i: Row) => [i.title, i.open.note ?? null]);
  for (const said of [`the financing contingency ends ${words.split(", ")[1].toLowerCase()}`, `It's ${Number(ymd.slice(5, 7))}/${ymd.slice(8)}`]) {
    await user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement, statement: said });
    await va("vaOpened", { project_id: PROJECT, place: "note", note_id: f.id });
    assert.deepEqual([await hers(), await dates()], [[[ymd, said]], [[`Diane said: ${said}`, f.id]]]);
    await user("answerFact", { fact_id: f.id, answer: "undo" });
  }
  const said = `the financing contingency ends ${words.split(", ")[1].toLowerCase()}`;
  await user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement });
  assert.deepEqual([await hers(), await dates()], [[], []]);
  await user("answerFact", { fact_id: f.id, answer: "undo" });
  await user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement, statement: said });
  // Without the day it is read from the words, and with it the same.
  await va("settleAnswer", { fact_id: f.id, from_statement: f.statement, statement: said });
  assert.deepEqual([await hers(), await dates()], [[[ymd, said]], [[said, null]]]);
});

test("d4: a moved day the VA asks about stays in Coming up, unverified, and goes when she answers no", async () => {
  const [[, old], [ymd, moved]] = [soonDay(2), soonDay(4)];
  const first = await add(user, "Inspection", "text_upload", [{ section: "timeline", tag: "Appointment", statement: `The inspection is ${old}.` }]);
  await submit(first);
  const second = await add(user, "Moved", "text_upload", [{ section: "timeline", tag: "Appointment", statement: `The inspection is ${moved}.`, change_type: "changed", supersedes_id: factOf(first).id }]);
  const { id } = factOf(second);
  const coming = async () => (await herCard()).coming.map((c: Row) => [c.day, c.unverified]);
  assert.deepEqual(await coming(), [[ymd, true]]);
  await va("setVerdict", { fact_id: id, verdict: "insufficient" });
  assert.deepEqual(await coming(), [[ymd, true]]);
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual(await coming(), [[ymd, true]]);
  await user("answerFact", { fact_id: id, answer: "yes" });
  assert.deepEqual(await coming(), [[ymd, false]]);
  await user("answerFact", { fact_id: id, answer: "undo" });
  assert.deepEqual(await coming(), [[ymd, true]]);
  await user("answerFact", { fact_id: id, answer: "no" });
  assert.equal((await coming()).some(([day]: [string]) => day === ymd), false);
});

test("d40: only a day that was put on a promise after the submit says that it can be changed, and it can", async () => {
  const [[ymd], [other]] = [soonDay(4), soonDay(5)];
  const first = await add(user, "Walk", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will come by the house." }, { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call.", follow_up_date: other }]);
  await submit(first);
  const open = factOf(first);
  const put = (follow_up_date: string | null) => va("setVerdict", { fact_id: open.id, day_only: true, from_follow_up_date: open.follow_up_date ?? null, follow_up_date });
  const late = async (who = va) => (await who("getProject", { project_id: PROJECT })).facts.sort((a: Row, b: Row) => (a.id === open.id ? -1 : b.id === open.id ? 1 : 0)).map((f: Row) => [f.follow_up_date ?? null, f.late_day ?? false]);
  assert.deepEqual(await late(), [[null, false], [other, false]]);
  await put(ymd);
  assert.deepEqual(await late(), [[ymd, true], [other, false]]);
  await put(other);
  assert.deepEqual([await late(), await late(user)], [[[other, true], [other, false]], [[other, false], [other, false]]]);
  await put(null);
  assert.deepEqual(await late(), [[null, false], [other, false]]);
});

test("d73, d74: the User reads that a VA has seen a request only while nothing changed on it since", async () => {
  const { id } = (await user("createTask", { project_id: PROJECT, title: "Order the yard sign", description: "For the lawn." })) as Row;
  const open = async () => {
    await va("getProject", { project_id: PROJECT });
    await va("vaOpened", { project_id: PROJECT, place: "task", task_id: id });
  };
  const seen = async () => {
    const home = (await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === id);
    const page = (await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === id);
    const one = await user("getTask", { task_id: id });
    assert.deepEqual([home.seen_by, page.seen_by], [one.task.seen_by, one.task.seen_by]);
    return [one.task.seen_by, one.va_read?.name];
  };
  const first = VA.name.split(" ")[0];
  assert.deepEqual(await seen(), [undefined, undefined]);
  await open();
  assert.deepEqual(await seen(), [first, undefined]);
  const changes: [string, () => Promise<unknown>, string | undefined][] = [
    ["a message", () => user("sendTaskMessage", { task_id: id, body: "Red, please." }), first],
    ["a day", () => user("updateTask", { task_id: id, needed_by: "2027-01-08" }), first],
    ["a title", () => user("updateTask", { task_id: id, title: "Order two yard signs" }), first],
    ["details", () => user("updateTask", { task_id: id, description: "For the lawn and the corner." }), first],
  ];
  for (const [what, change, read] of changes) {
    await change();
    // The message was read when it was read, whatever changed beside it since.
    assert.deepEqual(await seen(), [undefined, what === "a message" ? undefined : read], what);
    // The ticket loads again on the screen of the VA. That is an opening, with nothing New or Changed about it.
    await va("getTask", { task_id: id });
    assert.deepEqual(await seen(), [first, read], what);
  }
  // Nothing was changed, so nothing is taken back, and what the VA writes takes nothing back either.
  await user("updateTask", { task_id: id, title: "Order two yard signs" });
  assert.deepEqual(await seen(), [first, first]);
  await va("sendTaskMessage", { task_id: id, body: "On it." });
  assert.deepEqual(await seen(), [first, undefined]);
  // Once somebody works on it, the line under a new message still tells.
  Object.assign(tables.tasks.find((t) => t.id === id) as Row, { status: "in_progress" });
  await user("sendTaskMessage", { task_id: id, body: "Thank you." });
  assert.deepEqual(await seen(), [undefined, undefined]);
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [undefined, first]);
  assert.ok(!("va_read" in (await va("getTask", { task_id: id }))));
  // The ticket itself is loaded before the page of the client: that is an opening too.
  const direct = (await user("createTask", { project_id: PROJECT, title: "Find a plumber" })) as Row;
  await va("getTask", { task_id: direct.id });
  assert.equal((await user("getTask", { task_id: direct.id })).task.seen_by, first);
  // One the VA wrote down is never New. What the User writes on it is read there too.
  const logged = (await va("createTask", { project_id: PROJECT, title: "Call the painter", requested_via: "text" })) as Row;
  await user("sendTaskMessage", { task_id: logged.id, body: "After five." });
  assert.equal((await user("getTask", { task_id: logged.id })).va_read, undefined);
  await va("getTask", { task_id: logged.id });
  assert.equal((await user("getTask", { task_id: logged.id })).va_read?.name, first);
});

test("va32-F6: a day that the VA changed is not answered with who has seen it, and what the User does after it is", async () => {
  const { id } = (await user("createTask", { project_id: PROJECT, title: "Find the HOA rules", needed_by: "2027-01-07" })) as Row;
  const first = VA.name.split(" ")[0];
  const seen = async () => [(await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === id).seen_by, (await user("getTask", { task_id: id })).task.seen_by];
  const pause = () => new Promise((r) => setTimeout(r, 3));
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [first, first]);
  await pause();
  await va("updateTask", { task_id: id, needed_by: "2027-01-08" });
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [undefined, undefined]);
  // Words of the User, and a day of the User's own, are something that can have been seen.
  await pause();
  await user("sendTaskMessage", { task_id: id, body: "Thank you, that works." });
  await pause();
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [first, first]);
  await va("updateTask", { task_id: id, needed_by: "2027-01-11" });
  await pause();
  await user("updateTask", { task_id: id, needed_by: "2027-01-12" });
  await pause();
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [first, first]);
  // Without a day there is no new day to read.
  await pause();
  await va("updateTask", { task_id: id, needed_by: null });
  await pause();
  await va("getTask", { task_id: id });
  assert.deepEqual(await seen(), [first, first]);
});

test("d5, d49, d6: work finished without a file says so in every list, and a cancelled request when that was", async () => {
  const many = (await user("createTask", { project_id: PROJECT, title: "Notes about several clients" })) as Row;
  const sign = (await user("createTask", { project_id: PROJECT, title: "Order the yard sign", needed_by: "2027-01-08" })) as Row;
  const row = (id: string) => tables.tasks.find((t) => t.id === id) as Row;
  Object.assign(row(many.id), { requested_via: "several", status: "delivered", delivered_at: new Date((clock += 1000)).toISOString() });
  Object.assign(row(sign.id), { status: "delivered", delivered_at: new Date((clock += 1000)).toISOString() });
  const lists = async (id: string) => [
    (await user("listProjects", {}) as unknown as Row[])[0].waiting.find((r: Row) => r.id === id)?.no_file,
    (await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === id).no_file,
    (await user("getTask", { task_id: id })).task.no_file,
    (await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === id)?.no_file,
    (await va("getTask", { task_id: id })).task.no_file,
  ];
  assert.deepEqual([await lists(many.id), await lists(sign.id)], [Array(5).fill(true), Array(5).fill(undefined)]);
  tables.files.push({ id: randomUUID(), task_id: many.id, project_id: PROJECT, name: "All.pdf", kind: "deliverable", status: "delivered", created_at: new Date((clock += 1000)).toISOString() });
  assert.deepEqual(await lists(many.id), Array(5).fill(undefined));

  Object.assign(row(sign.id), { status: "received", delivered_at: null });
  await user("cancelTask", { task_id: sign.id });
  const cancelled = (await user("getProject", { project_id: PROJECT })).cancelled.find((t: Row) => t.id === sign.id);
  assert.equal(cancelled.cancelled_at, tables.audit_log.findLast((a) => a.action === "task.cancel" && a.object_id === sign.id)!.at);
});

test("a draft of a client with hundreds of verified conversations is written, with the answers of the User", async () => {
  const event = await add(user, "Offer call", "text_upload", [LETTER, { section: "questions", statement: "Which Wednesday is the walk through?" }]);
  const question = tables.facts.find((f) => f.section === "questions") as Row;
  await va("setVerdict", { fact_id: question.id, verdict: "insufficient" });
  await va("setVerdict", { fact_id: tables.facts.find((f) => f.section === "next_steps")?.id, verdict: "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  await user("answerFact", { fact_id: question.id, answer: "answer", asked: null, words: "Wednesday, December 30." });
  // The newer conversations alone fill more than one page.
  const more = manyOf(1100, (i) => talk(i, "submitted", { created_at: new Date(Date.now() + i).toISOString() }));
  tables.events.push(...more);
  tables.facts.push(...more.map((e, i) => ({ id: randomUUID(), created_at: e.created_at, ...noted(e.id, { statement: `Note ${i}.` }) })));
  answer = { draft: "A letter.", gaps: [] };
  await redraft(tables.tasks[0].id);
  assert.equal(tables.task_drafts[0].status, "ready");
  assert.deepEqual(JSON.parse(asked.user).verified_facts.filter((f: string) => f.startsWith("answer on ")).map((f: string) => f.replace(/^answer on [^:]+/, "answer")), ['answer: "Which Wednesday is the walk through?" Diane answered: "Wednesday, December 30."']);
});

/* ---------- Which day a promise and a correction have, fifth wave ---------- */

test("e6: the day of the inspection named in a promise is not the day of the promise, also when the model takes it for that", async () => {
  const summary = { ...COMPS, statement: "Diane will send Connie a short summary of the offer, with the price and the inspection day, by Tuesday, December 29.", follow_up_date: "2026-12-29" as string | null, suggested_task: { title: "Write a short summary of the offer", description: "For 9 Elm Street, with the price and the inspection day.", category: "Document prep" } };
  const now = "Diane will send Connie a short summary of the offer of $462,000 for 9 Elm Street and the inspection on Friday, January 15 at 2 PM.";
  const day = async (was: typeof summary, statement: string, follow_up_date: string | null, words: string) => {
    clean();
    const first = await add(user, "First call", "text_upload", [was], [], "Diane: I will send you a short summary of the offer by Tuesday.");
    const second = await add(user, "Second call", "text_upload", [{ ...summary, lines: [1, 2], change_type: "changed", follow_up_date, supersedes_id: factOf(first).id, statement }], [], words);
    return factOf(second).follow_up_date;
  };
  const moved = "Connie: The inspection moved to Friday, January 15 at 2 PM, and the offer is $462,000 now.\nDiane: Good. I will put both in the summary.";
  assert.equal(await day(summary, now, "2027-01-15", moved), "2026-12-29");
  // The summary itself moved to that day, or is for that day.
  assert.equal(await day(summary, "Diane will send Connie a short summary of the offer by Friday, January 15.", "2027-01-15", "Connie: The offer is $462,000 now.\nDiane: Then you will have the summary by Friday, January 15."), "2027-01-15");
  // The older day was the one of the inspection too, so nobody ever gave the summary a day.
  assert.equal(await day({ ...summary, statement: "Diane will send Connie a short summary of the offer and the inspection on Tuesday, January 12.", follow_up_date: "2027-01-12" }, now, "2027-01-15", moved), null);
});

test("e11: a correction is read as the Day field reads it, from the day it was typed, and one without a day stays on the VA's Today", async () => {
  // The rows of the tests before moved it on, near midnight to the next day.
  clock = Date.now();
  const [[, old], [ymd, words], [next]] = [soonDay(4), soonDay(3), soonDay(1)];
  const first = await add(user, "Dates", "text_upload", [{ section: "properties", statement: `The inspection at 9 Elm Street is ${old}.` }]);
  await submit(first);
  const f = factOf(first);
  const hers = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text, c.unverified]);
  const dates = async () => ((await va("vaWorklist", {})).groups.find((g: Row) => g.key === "dates")?.items ?? []).map((i: Row) => [i.title, i.reason, i.when, i.open.note]);
  const plainDay = (long: string) => long.split(", ")[1];
  for (const [said, day] of [["it is tomorrow at 10", next], [`The inspection is ${plainDay(words)}, not ${plainDay(old)}.`, ymd], [`it is ${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))} 10am`, ymd]]) {
    await user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement, statement: said });
    await va("vaOpened", { project_id: PROJECT, place: "note", note_id: f.id });
    assert.deepEqual(await hers(), [[day, said, true]]);
    assert.deepEqual((await dates()).map((x: Row) => [x[0], x[3]]), [[`Diane said: ${said}`, f.id]]);
    await user("answerFact", { fact_id: f.id, answer: "undo" });
  }
  const said = "The seller wants another inspector first.";
  await user("answerFact", { fact_id: f.id, answer: "not_right", from_statement: f.statement, statement: said });
  // Not opened yet: it stands under New messages.
  assert.deepEqual([await hers(), await dates()], [[], []]);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: f.id });
  assert.deepEqual([await hers(), await dates()], [[], [[`Diane said: ${said}`, "Not settled yet", null, f.id]]]);
  await va("settleAnswer", { fact_id: f.id, from_statement: f.statement, statement: said });
  assert.deepEqual([await hers(), await dates()], [[], []]);
});

/* ---------- What the draft writer is given, fifth wave ---------- */

const detailsOf = () => JSON.parse(asked.user).request.details as string;

// The days are written out, so the day of this test stands still.
stillDay("e2: the day a request is needed by never reaches the draft writer as a correction", async () => {
  const note = { section: "timeline", tag: "Milestone", statement: "The inspection of 1418 Alder Street is on Wednesday, December 30 at 10:00 AM." };
  await submit(await add(user, "Inspection", "text_upload", [note]));
  const { id } = await user("createTask", { project_id: PROJECT, title: "Write an email to Paula and Greg about the inspection on Wednesday", description: "Tell them when to be there.", needed_by: "2026-12-28" });
  const ticket = tables.tasks.find((t) => t.id === id) as Row;
  answer = { draft: "The inspection is on Wednesday, December 30 at 10 AM.", gaps: [] };
  await user("updateTask", { task_id: id, needed_by: "2026-12-29" });
  assert.match(ticket.description, /^Diane changed the day from Monday, December 28 to Tuesday, December 29\./);
  await redraft(id);
  assert.equal(detailsOf(), "Tell them when to be there.");
  assert.doesNotMatch(asked.user, /December 2[89]/);
  // Set by the VA, for the first time or again.
  await va("updateTask", { task_id: id, needed_by: "2026-12-31" });
  await redraft(id);
  assert.equal(detailsOf(), "Tell them when to be there.");
  // Nor behind another line that the product wrote.
  ticket.description = "Corrected by Diane: Diane will write to Paula and Greg. Due Tuesday, December 29.\n\nTell them when to be there.";
  await redraft(id);
  assert.equal(detailsOf(), "Corrected by Diane: Diane will write to Paula and Greg.\n\nTell them when to be there.");
  // Another request that is needed on another day says nothing about the inspection either.
  ticket.description = "Tell them about the inspection on December 30.";
  tables.facts = [];
  const sign = await user("createTask", { project_id: PROJECT, title: "Order the sign", description: "A yard sign.", needed_by: "2026-12-30" });
  await user("updateTask", { task_id: sign.id, needed_by: "2026-12-31" });
  await redraft(id);
  assert.equal(detailsOf(), "Tell them about the inspection on December 30.");
});

test("e2: the day of an appointment that a promise arranges is told when it moved", async () => {
  const event = await add(user, "Photos", "text_upload", [{ ...COMPS, statement: "Diane will book the photographer for Thursday, January 7.", follow_up_date: "2027-01-07", suggested_task: { title: "Draft the message to the photographer", description: "Ask for a time in the morning.", category: "Follow-up draft" } }]);
  await submit(event);
  const [ticket] = tables.tasks;
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-09" });
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  assert.match(detailsOf(), /^Diane changed the day from Thursday, January 7 to Saturday, January 9\./);
});

const MARSH = {
  letter: { ...COMPS, statement: "Diane will write the offer letter for 9 Elm Way by Monday, December 28, with $450,000 and a closing on Friday, January 29.", follow_up_date: "2026-12-28", suggested_task: { title: "Write the offer letter for Connie", description: "Offer price $450,000, closing on Friday, January 29.", category: "Document prep" } },
  price: { section: "decisions", statement: "Connie wants to offer $450,000 for 9 Elm Way." },
  day: { section: "timeline", tag: "Milestone", statement: "Connie wants the closing on Friday, January 29." },
};
/** The ticket for the letter, checked, with what the User puts right and what a draft with these words is told. */
async function marsh(...others: Row[]) {
  const event = await add(user, "Offer call", "text_upload", [MARSH.letter, MARSH.price, MARSH.day, ...others]);
  await submit(event);
  const ticket = tables.tasks[0];
  answer = { draft: "A letter.", gaps: [] };
  await redraft(ticket.id);
  const fix = async (from: string, to: string) => {
    const note = tables.facts.find((f) => f.statement === from) as Row;
    await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: from, statement: to });
    await va("settleAnswer", { fact_id: note.id, from_statement: from, statement: to });
  };
  const told = async (body: string, id = ticket.id) => stillThere(body, (await va("getTask", { task_id: id })).draft.corrected_away).map((c: Row) => [c.is, c.now, !!c.newer]);
  return { ticket, fix, told };
}
const OLD_LETTER = "Price: $450,000. Closing: January 29.";

test("e1: a price and a day the User corrected on another note are named in the draft, though the ticket's own promise still says them", async () => {
  const { ticket, fix, told } = await marsh();
  assert.deepEqual(await told(OLD_LETTER), []);
  await fix(MARSH.price.statement, "Connie offers $440,000 for 9 Elm Way.");
  assert.deepEqual(await told(OLD_LETTER), [["$450,000", "$440,000", false]]);
  await fix(MARSH.day.statement, "Closing is on Friday, February 5.");
  assert.deepEqual(await told(OLD_LETTER), [["January 29", "Friday, February 5", false], ["$450,000", "$440,000", false]]);
  assert.deepEqual(await told("Price: $440,000. Closing: February 5. Sent on December 28."), []);
  assert.equal(struck(await ticketOf(va, ticket.id)), "Offer price ~$450,000~$440,000, closing on ~Friday, January 29~Friday, February 5.");
});

stillDay("e1: the day is named on the client's other tickets too, and not where another note stands for it", async () => {
  const LISTING = { ...COMPS, statement: "Diane will write the summary of the offer.", follow_up_date: null, suggested_task: { title: "Write the summary of the offer", description: "Say when the closing is.", category: "Document prep" } };
  const { fix, told } = await marsh(LISTING);
  const other = tables.tasks.find((t) => t.title === LISTING.suggested_task.title) as Row;
  await redraft(other.id);
  await fix(MARSH.day.statement, "Closing is on Friday, February 5.");
  assert.deepEqual(await told(OLD_LETTER, other.id), [["January 29", "Friday, February 5", false]]);
  clean();
  const lease = await marsh({ section: "timeline", tag: "Deadline", statement: "The lease ends on January 29." });
  await lease.fix(MARSH.day.statement, "Closing is on Friday, February 5.");
  // The lease does end on that day. The closing is no longer on it (f31).
  assert.deepEqual(await lease.told(OLD_LETTER), [["January 29", "Friday, February 5", false]]);
  assert.deepEqual(await lease.told("The lease ends on January 29."), []);
  clean();
  const twice = await marsh({ section: "timeline", tag: "Milestone", statement: "The closing at Pine Title is on January 29." });
  await twice.fix(MARSH.day.statement, "Closing is on Friday, February 5.");
  assert.deepEqual(await twice.told(OLD_LETTER), []);
});

test("e1: what a newer checked note replaced is named as well, and a promise made after it counts again", async () => {
  const { ticket, told } = await marsh();
  const [price, day] = [MARSH.price, MARSH.day].map((x) => tables.facts.find((f) => f.statement === x.statement) as Row);
  const event = await add(user, "Connie called", "text_upload", [{ ...MARSH.price, statement: "Connie wants to offer $440,000 for 9 Elm Way.", supersedes_id: price.id, change_type: "changed", changed_from: "$450,000" }, { ...MARSH.day, statement: "Connie wants the closing on Friday, February 5.", supersedes_id: day.id, change_type: "changed", changed_from: "January 29" }]);
  // Nobody has checked it yet.
  assert.deepEqual(await told(OLD_LETTER), []);
  await submit(event);
  assert.deepEqual((await told(OLD_LETTER)).sort(), [["$450,000", "$440,000", true], ["January 29", "Friday, February 5", true]]);
  const promise = tables.facts.find((f) => f.id === ticket.origin_fact_id) as Row;
  await submit(await add(user, "Connie called again", "text_upload", [{ ...MARSH.letter, supersedes_id: promise.id }]));
  assert.deepEqual(await told(OLD_LETTER), []);
});

test("e1: a figure that only the promise ever said stands", async () => {
  const event = await add(user, "Offer call", "text_upload", [MARSH.letter]);
  await submit(event);
  answer = { draft: OLD_LETTER, gaps: [] };
  await redraft(tables.tasks[0].id);
  assert.deepEqual((await va("getTask", { task_id: tables.tasks[0].id })).draft.corrected_away, []);
});

test("e7: a price the User gave and then replaced is named in the draft, before and after the VA settles it, and when the User takes it back", async () => {
  const { ticket, note, open } = await offered();
  answer = { draft: "Price: $455,000", gaps: [] };
  await redraft(ticket.id);
  const say = (statement: string) => user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: OFFER.statement, statement });
  // The VA puts it into the draft while it stands.
  const write = (id: string) => va("saveDraftText", { task_id: id, body: "Price: $435,000", seen_change: true });
  const told = async () => stillThere("Price: $435,000", (await open()).draft.corrected_away).map((c: Row) => [c.is, c.now]);
  await say(OFFER.statement.replace("455", "435"));
  assert.deepEqual(await told(), []);
  await write(ticket.id);
  await say(OFFER.statement);
  assert.deepEqual(await told(), [["$435,000", "$455,000"]]);
  assert.deepEqual(stillThere("Price: $455,000", (await open()).draft.corrected_away), []);
  // The note's own words take the correction back, so there is nothing to settle. Other ones wait for the VA.
  await say(OFFER.statement.replace("455", "435"));
  const last = OFFER.statement.replace("455", "445");
  await say(last);
  assert.deepEqual(await told(), [["$435,000", "$445,000"]]);
  await va("settleAnswer", { fact_id: note.id, from_statement: OFFER.statement, statement: last });
  assert.deepEqual(await told(), [["$435,000", "$445,000"]]);
  clean();
  const again = await offered();
  answer = { draft: "Price: $455,000", gaps: [] };
  await redraft(again.ticket.id);
  await user("answerFact", { fact_id: again.note.id, answer: "not_right", from_statement: OFFER.statement, statement: OFFER.statement.replace("455", "435") });
  await write(again.ticket.id);
  await user("answerFact", { fact_id: again.note.id, answer: "undo" });
  assert.deepEqual(stillThere("Price: $435,000", (await again.open()).draft.corrected_away).map((c: Row) => [c.is, c.now]), [["$435,000", "$455,000"]]);
});

test("e52: the line that the request changed comes only when something changed after the draft was written", async () => {
  const { ticket, fix, told } = await marsh();
  await fix(MARSH.price.statement, "Connie offers $440,000 for 9 Elm Way.");
  assert.equal(await draftOf(ticket.id), true);
  answer = { draft: "Price: $440,000.", gaps: [] };
  await redraft(ticket.id);
  await va("saveDraftText", { task_id: ticket.id, body: "Price: $450,000." });
  assert.equal(await draftOf(ticket.id), false);
  assert.deepEqual(await told("Price: $450,000."), [["$450,000", "$440,000", false]]);
});

test("e34: each answer is handed to the draft writer with the day it was given, the oldest first", async () => {
  const ask = (statement: string) => ({ section: "questions", tag: null, statement });
  const event = await add(user, "Offer call", "text_upload", [LETTER, ask("How much does Connie want to offer?"), ask("Who holds the deposit?")]);
  const [one, two] = tables.facts.filter((f) => f.section === "questions");
  for (const n of [one, two]) await va("setVerdict", { fact_id: n.id, verdict: "insufficient" });
  await va("setVerdict", { fact_id: tables.facts.find((f) => f.section === "next_steps")?.id, verdict: "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  await user("answerFact", { fact_id: two.id, answer: "answer", asked: null, words: "Pine Title." });
  await user("answerFact", { fact_id: one.id, answer: "answer", asked: null, words: "$455,000." });
  const rows = tables.audit_log.filter((a) => a.action === "fact.answer");
  // Late in the evening for Diane is the next day in the log.
  [rows[0].at, rows[1].at] = ["2026-12-23T05:30:00.000Z", "2026-12-24T18:00:00.000Z"];
  answer = { draft: "A letter.", gaps: [] };
  await redraft(tables.tasks[0].id);
  assert.deepEqual(JSON.parse(asked.user).verified_facts.slice(0, 2), ['answer on Tuesday, December 22: "Who holds the deposit?" Diane answered: "Pine Title."', 'answer on Thursday, December 24: "How much does Connie want to offer?" Diane answered: "$455,000."']);
});

test("e70: he or she in a draft is named when nobody said it, and only then", async () => {
  await add(user, "Offer call", "text_upload", [MARSH.letter, MARSH.price], [], "Diane: I will write the offer letter for Connie by Monday.");
  await submit(tables.events[0].id);
  const [ticket] = tables.tasks;
  const guessed = async (draft: string) => {
    answer = { draft, gaps: [] };
    await redraft(ticket.id);
    return (await va("getTask", { task_id: ticket.id })).draft.guessed;
  };
  assert.deepEqual(await guessed("Connie would like to know. He can sign on Monday."), ["he"]);
  assert.deepEqual(await guessed("Connie would like to know. They can sign on Monday."), []);
  // Somebody wrote it on the ticket.
  await user("sendTaskMessage", { task_id: ticket.id, body: "He signs on Monday." });
  assert.deepEqual(await guessed("He can sign on Monday."), []);
  clean();
  tables.transcript_lines = [];
  // Said in the conversation, or in a checked note of another one.
  await add(user, "Offer call", "text_upload", [MARSH.letter], [], "Diane: Connie said he would sign the offer letter on Monday.");
  await submit(tables.events[0].id);
  answer = { draft: "He can sign on Monday.", gaps: [] };
  await redraft(tables.tasks[0].id);
  assert.deepEqual((await va("getTask", { task_id: tables.tasks[0].id })).draft.guessed, []);
  clean();
  tables.transcript_lines = [];
  await add(user, "Offer call", "text_upload", [MARSH.letter]);
  await submit(tables.events[0].id);
  answer = { draft: "He can sign on Monday.", gaps: [] };
  await redraft(tables.tasks[0].id);
  const id = tables.tasks[0].id;
  assert.deepEqual((await va("getTask", { task_id: id })).draft.guessed, ["he"]);
  await submit(await add(user, "Another call", "text_upload", [{ section: "people", statement: "Connie said that he works at the port." }], [], "Diane: He works at the port, Connie said."));
  assert.deepEqual((await va("getTask", { task_id: id })).draft.guessed, []);
  // Or the User wrote it in an answer.
  clean();
  tables.transcript_lines = [];
  await add(user, "Offer call", "text_upload", [MARSH.letter, { section: "questions", statement: "When can Connie sign?" }]);
  const question = tables.facts.find((f) => f.section === "questions") as Row;
  await va("setVerdict", { fact_id: question.id, verdict: "insufficient" });
  await va("setVerdict", { fact_id: tables.facts.find((f) => f.section === "next_steps")?.id, verdict: "approved" });
  await va("submitEvent", { event_id: tables.events[0].id, checks: CHECKS });
  answer = { draft: "He can sign on Monday.", gaps: [] };
  await redraft(tables.tasks[0].id);
  const now = async () => (await va("getTask", { task_id: tables.tasks[0].id })).draft.guessed;
  assert.deepEqual(await now(), ["he"]);
  await user("answerFact", { fact_id: question.id, answer: "answer", asked: null, words: "He can sign on Monday." });
  assert.deepEqual(await now(), []);
});

/* ---------- Round 29, fifth wave ---------- */

test("e64: a VA's edit before the first submit is no change on a ticket, and one after the conversation was opened again is", async () => {
  const ROOF = { section: "properties", tag: "Detail", subject: "118 Fern St", statement: "118 Fern St has a new roof that cost $18,000." };
  const event = await add(user, "First meeting", "text_upload", [ROOF]);
  const ask = async (description: string) => ((await user("createTask", { project_id: PROJECT, title: "Write the brochure for 118 Fern St", description })) as Row).id as string;
  const [free, named] = [await ask("Name the roof."), await ask("Name the $18,000 roof.")];
  const list = async (id: string) => (await va("getTask", { task_id: id })).task.changed_since.map((c: Row) => c.statement);
  const edit = (statement: string) => va("setVerdict", { fact_id: factOf(event).id, verdict: "edited", statement });
  await edit("118 Fern St has a new roof.");
  assert.deepEqual([await list(free), await list(named)], [[], ["118 Fern St has a new roof."]]);
  await va("submitEvent", { event_id: event, checks: CHECKS });
  assert.deepEqual([await list(free), await list(named)], [[], ["118 Fern St has a new roof."]]);
  await va("reopenEvent", { event_id: event });
  await edit("118 Fern St has a new roof from 2023.");
  assert.deepEqual(await list(free), ["118 Fern St has a new roof from 2023."]);
});

stillDay("e21: the photo day stood only in the promise, and a later conversation names another one in a note of its own", async () => {
  const WHEN = "Monday, December 28 at 2 PM";
  const PHOTOS = { section: "next_steps", tag: "User", statement: `Diane will message the photographer to confirm the photos at 14 Birch Court on ${WHEN}.`, suggested_task: { title: "Draft the message to the photographer", description: `Confirm the photo session at 14 Birch Court on ${WHEN}, and ask for the fee.`, category: "Follow-up draft", est_minutes: null } };
  await submit(await add(user, "First meeting", "text_upload", [PHOTOS]));
  const [ticket] = tables.tasks;
  // The clock of these rows runs in its own year. The days are read from there.
  const year = new Date(ticket.created_at as string).getUTCFullYear();
  const list = async () => (await va("getTask", { task_id: ticket.id })).task.changed_since as Row[];
  assert.deepEqual(await list(), []);
  const later = await add(user, "Connie called", "text_upload", [{ section: "properties", tag: "Detail", statement: "The photo session at 14 Birch Court is December 29 at 10 AM." }, { section: "timeline", statement: "The inspection at 14 Birch Court is December 30 at 9 AM." }]);
  // Nobody has checked it yet.
  assert.deepEqual(await list(), []);
  await submit(later);
  const found = await list();
  assert.deepEqual(found.map((c) => [c.statement, c.before, c.older_day]), [["The photo session at 14 Birch Court is December 29 at 10 AM.", WHEN, `${year}-12-28`]]);
  assert.match(amountParts(ticket.description as string, found as never).map((p) => (p.now ? `~${p.text}~${p.now}` : p.text)).join(""), /~Monday, December 28 at 2 PM~December 29 at 10 AM, and ask/);
});

/* ---------- The fifth wave: answers, corrections and Wrong client ---------- */

/** A verified note with this sentence, and what the User says about it. */
async function checkedNote(over: Row = {}) {
  const event = await add(user, "Price talk", "text_upload", [{ section: "budget", tag: "Budget", statement: "Offer $450,000 on 12 Pine Street.", ...over }]);
  await submit(event);
  const note = factOf(event);
  const say = (more: Row = {}) => user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement, ...more });
  const page = async () => {
    const d = await user("getProject", { project_id: PROJECT });
    return [d.facts.map((f: Row) => f.id), d.userAnswered.map((f: Row) => f.answer.text)];
  };
  const today = async () => (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => i.title);
  return { event, note, say, page, today };
}

test("e8 e19 e46: a correction back to the note's own words is taken back, as Undo does", async () => {
  const { event, note, say, page, today } = await checkedNote();
  const stands = async () => {
    assert.deepEqual([await page(), await today(), note.verdict, note.resolved_at], [[[note.id], []], [], "approved", null]);
    // Nothing of it is left for the VA who opens the conversation again.
    assert.equal((await va("getEvent", { event_id: event })).facts[0].answer, null);
  };
  await say({ statement: "Offer $435,000 on 12 Pine Street." });
  assert.deepEqual(await page(), [[], ["Offer $435,000 on 12 Pine Street."]]);
  assert.equal((await today()).length, 1);
  await say({ statement: " offer $450,000  on 12 Pine Street" });
  await stands();
  // Not true, and then the sentence as it was. And after two corrections.
  await say();
  await say({ statement: note.statement });
  await stands();
  for (const amount of ["435,000", "440,000", "450,000"]) await say({ statement: `Offer $${amount} on 12 Pine Street.` });
  await stands();
  // Undo of a second correction leaves the first one, and then it can still go.
  await say({ statement: "Offer $435,000 on 12 Pine Street." });
  await say({ statement: "Offer $440,000 on 12 Pine Street." });
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  assert.deepEqual(await page(), [[], ["Offer $435,000 on 12 Pine Street."]]);
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  await stands();
  // Other words are a correction again.
  await say({ statement: "Offer $460,000 on 12 Pine Street." });
  assert.deepEqual(await page(), [[], ["Offer $460,000 on 12 Pine Street."]]);
});

test("e19: the same words with another day are still a correction, and with the note's day none", async () => {
  const [[ymd, words], [other]] = [soonDay(4), soonDay(5)];
  const { note, say, page } = await checkedNote({ section: "timeline", tag: "Deadline", statement: `The financing deadline is ${words}.`, follow_up_date: ymd });
  await say({ statement: "The financing deadline is later.", follow_up_date: other });
  await say({ statement: note.statement });
  assert.deepEqual(await page(), [[], [note.statement]]);
  await say({ statement: note.statement, follow_up_date: ymd });
  assert.deepEqual(await page(), [[note.id], []]);
});

/** A note and an open question the User was asked about, with the answers. */
async function askedNotes(words: string) {
  const event = await add(user, "People talk", "text_upload", [{ section: "people", tag: "Decides", statement: "Dana signs alone." }, { section: "questions", statement: "When does Dana want to close?" }]);
  const [note, open] = [factOf(event), factOf(event, 1)];
  for (const f of [note, open]) await va("setVerdict", { fact_id: f.id, verdict: "insufficient" });
  await va("setQuestion", { fact_id: note.id, question: "Does Dana sign alone?" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  await user("answerFact", { fact_id: note.id, answer: "answer", asked: "Does Dana sign alone?", words });
  await user("answerFact", { fact_id: open.id, answer: "answer", asked: null, words: "In March." });
  const answer = async (id: string, who = user) => (await who("getProject", { project_id: PROJECT })).userAnswered.find((f: Row) => f.id === id)?.answer;
  const change = (id: string, to: string, at: string) => user("answerFact", { fact_id: id, answer: "answer", words: to, answer_at: at });
  return { event, note, open, answer, change };
}

test("e48: an answer can be changed until the VA has settled it, and Undo brings the one before back", async () => {
  const { note, open, answer, change } = await askedNotes("No, her sister signs too.");
  for (const f of [note, open]) {
    const first = await answer(f.id);
    await change(f.id, "Changed my mind.", first.at);
    const now = await answer(f.id, va);
    assert.deepEqual([now.text, now.question], ["Changed my mind.", first.question]);
    // What stood on another screen is no longer the answer.
    await assert.rejects(change(f.id, "Third.", first.at));
    await user("answerFact", { fact_id: f.id, answer: "undo" });
    assert.deepEqual([(await answer(f.id)).text, (await answer(f.id)).question], [first.text, first.question]);
  }
  // Taken back altogether, the question is asked as it was.
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  const asked = (await user("getProject", { project_id: PROJECT })).needsInput.find((f: Row) => f.id === note.id);
  assert.equal(asked.question, "Does Dana sign alone?");
  await assert.rejects(change(note.id, "Third.", new Date().toISOString()));
  // The VA is done with the other one.
  await va("resolveFact", { fact_id: open.id });
  const done = await answer(open.id);
  assert.equal(done.settled, true);
  await assert.rejects(change(open.id, "In April.", done.at));
});

test("e28: the VA's page knows which answers leave the note as it is", async () => {
  for (const [words, leaves] of [["Yes, that is right.", true], ["Yes, she does.", undefined], ["No, her sister signs too.", undefined]] as const) {
    clean();
    const { note, answer } = await askedNotes(words);
    assert.equal((await answer(note.id, va)).leaves, leaves);
    assert.equal("leaves" in (await answer(note.id)), false);
  }
  clean();
  const { note, say } = await checkedNote();
  await say({ statement: "Offer $455,000 on 12 Pine Street." });
  assert.equal((await va("getProject", { project_id: PROJECT })).userAnswered.find((f: Row) => f.id === note.id).answer.leaves, undefined);
});

test("e57: a request the submit had cancelled is not put to the User again while the conversation is only reopened", async () => {
  const { second, cleaners } = await connie();
  const doubts = async () => {
    const home = (await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === cleaners.id);
    const page = (await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === cleaners.id);
    const one = (await user("getTask", { task_id: cleaners.id })).task;
    const theirs = (await va("vaTasks", { agent_id: USER.id }) as unknown as Row[]).find((t) => t.id === cleaners.id);
    return [home?.maybe_dropped ?? null, page?.maybe_dropped ?? null, one.maybe_dropped ?? null, theirs?.maybe_dropped ?? null];
  };
  // Before the first check the User is asked, as ever.
  assert.deepEqual(await doubts(), Array(4).fill("Connie called"));
  await submit(second);
  assert.equal(cleaners.status, "cancelled");
  await va("reopenEvent", { event_id: second });
  assert.equal(cleaners.status, "received");
  assert.deepEqual(await doubts(), [null, null, null, "Connie called"]);
  await submit(second);
  assert.equal(cleaners.status, "cancelled");
  // The VA takes the tick off this time: it is needed, and nobody is asked.
  await va("reopenEvent", { event_id: second });
  await va("updateEventMeta", { event_id: second, settles: [] });
  await submit(second);
  assert.equal(cleaners.status, "received");
  assert.deepEqual(await doubts(), Array(4).fill(null));
  // A later conversation can still ask.
  await add(user, "Connie wrote", "text_upload", [], [factOf(cleaners.origin_event_id, 1).id]);
  assert.deepEqual(await doubts(), Array(4).fill("Connie wrote"));
});

test("e20: the window tells the User how many open requests go with a conversation", async () => {
  const event = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  await submit(event);
  const asks = async (who = user) => who("deleteRefused", { event_id: event });
  assert.deepEqual([await asks(), await asks(va)], [{ why: null, cancels: 2 }, { why: null, cancels: 2 }]);
  // One that is cancelled already is no news.
  await user("cancelTask", { task_id: tables.tasks[0].id });
  assert.deepEqual(await asks(), { why: null, cancels: 1 });
  await user("cancelTask", { task_id: tables.tasks[1].id });
  assert.deepEqual(await asks(), { why: null });
});

test("e17: the window never asks for a Reopen that is not offered any more", async () => {
  const first = await add(user, "First meeting", "text_upload", [COMPS]);
  await submit(first);
  const second = await add(user, "Connie called", "text_upload", [{ ...NEW_COMPS, supersedes_id: factOf(first).id }]);
  await submit(second);
  const move = () => va("moveEvent", { event_id: first, client_name: "Gil Ferris" });
  await assert.rejects(move(), { message: '"Connie called" changed a note from this conversation. Reopen "Connie called" first.' });
  Object.assign(tables.events.find((e) => e.id === second) as Row, { submitted_at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() });
  await assert.rejects(move(), { message: '"Connie called" changed a note from this conversation. This conversation can be deleted here and added again to the right client.' });
  await va("deleteEvent", { event_id: first });
  assert.equal(tables.events.length, 1);
});

test("e12: a question waits for the User's answer, also when the timer was started or words were added since", async () => {
  const { id } = await user("createTask", { project_id: "none", title: "I am away from Dec 28 to Jan 4" });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  const waits = /Diane has not answered your question yet\./;
  const seen = async () => { const { task, messages } = await va("getTask", { task_id: id }); return lastWord(task.status, messages); };
  await va("sendTaskMessage", { task_id: id, body: "Tell me whether the 28th counts.", ask: true });
  await va("taskTimer", { task_id: id, action: "start" });
  assert.equal(tables.tasks.find((t) => t.id === id)?.status, "in_progress");
  await assert.rejects(va("deliverTask", { task_id: id }), waits);
  await va("sendTaskMessage", { task_id: id, body: "No hurry." });
  await assert.rejects(va("deliverTask", { task_id: id }), waits);
  assert.equal(await seen(), "asked");
  await user("sendTaskMessage", { task_id: id, body: "It does." });
  await va("sendTaskMessage", { task_id: id, body: "Noted, thank you." });
  assert.equal(await seen(), "answer");
  await va("deliverTask", { task_id: id });
  assert.equal(tables.tasks.find((t) => t.id === id)?.status, "delivered");
});

test("e12: a file the User adds answers the question too", async () => {
  const { id } = await user("createTask", { project_id: "none", title: "I am away from Dec 28 to Jan 4" });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  await va("sendTaskMessage", { task_id: id, body: "Which days?", ask: true });
  await va("taskTimer", { task_id: id, action: "start" });
  tables.files.push({ id: randomUUID(), task_id: id, project_id: PROJECT, name: "Trip.pdf", kind: "attachment", status: "draft", created_at: new Date((clock += 1000)).toISOString() });
  await va("sendTaskMessage", { task_id: id, body: "Thank you, noted." });
  await va("deliverTask", { task_id: id });
  assert.equal(tables.tasks.find((t) => t.id === id)?.status, "delivered");
});

test("e26: the row of a request the User cancelled has the last words that wait on it", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  const row = async () => (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items.find((i: Row) => i.key === `cancelled:${comps.id}`);
  await user("sendTaskMessage", { task_id: comps.id, body: "I found the HOA dues myself. They are $310." });
  await user("cancelTask", { task_id: comps.id });
  assert.deepEqual([(await row()).title, (await row()).said], [`Diane cancelled: ${comps.title}`, "I found the HOA dues myself. They are $310."]);
});

test("e26: what a VA has answered before the request was cancelled is not on the row", async () => {
  await add(user, "First meeting", "text_upload", [COMPS]);
  const [comps] = tables.tasks;
  await user("sendTaskMessage", { task_id: comps.id, body: "Three is enough." });
  await va("sendTaskMessage", { task_id: comps.id, body: "Three it is." });
  await user("cancelTask", { task_id: comps.id });
  const row = (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items.find((i: Row) => i.key === `cancelled:${comps.id}`);
  assert.ok(row && !("said" in row));
});

/* ---------- Round 29, wave 5 ---------- */

test("e39: an answer nobody opened stays on the VA's Today after two weeks, and a cancelled request does not", async () => {
  const first = await add(user, "Walk", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call." }]);
  const note = factOf(first);
  Object.assign(note, { verdict: "insufficient", resolved_at: new Date(Date.now() - 20 * 86400000).toISOString() });
  tables.audit_log.push({ id: randomUUID(), actor_id: USER.id, action: "fact.answer", object_type: "fact", object_id: note.id, at: new Date(Date.now() - 20 * 86400000).toISOString(), detail: { answer: "answer", words: "No, there is only one loan.", question: null, resolved: [] } });
  const { id } = await user("createTask", { project_id: PROJECT, title: "Find a sign" });
  await user("cancelTask", { task_id: id });
  const news = async () => ((await va("vaWorklist", {})).groups.find((g: Row) => g.key === "messages").items as Row[]).map((i) => i.title);
  assert.deepEqual(await news(), ["Diane cancelled: Find a sign", "No, there is only one loan."]);
  for (const a of tables.audit_log) if (a.action === "task.cancel") a.at = new Date(Date.now() - 20 * 86400000).toISOString();
  assert.deepEqual(await news(), ["No, there is only one loan."]);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: note.id });
  assert.deepEqual([await news(), (await va("vaMessages", {})).waiting], [[], 0]);
});

test("e38: a ticket staff open again keeps an ETA that is still ahead, and it ends when the User asks for changes", async () => {
  const ahead = new Date(Date.now() + 6 * 86400000).toISOString();
  const { id } = await user("createTask", { project_id: PROJECT, title: "Find a sign" });
  const row = () => tables.tasks.find((t) => t.id === id) as Row;
  const deliver = async (name: string) => {
    await va("addFile", { project_id: PROJECT, task_id: id, kind: "deliverable", name, url: `https://example.com/${name}` });
    await va("deliverTask", { task_id: id });
  };
  await va("setTaskEta", { task_id: id, eta: ahead });
  await deliver("one");
  await va("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
  assert.equal(row().eta, ahead);
  await deliver("two");
  row().eta = new Date(Date.now() - 3600000).toISOString();
  await va("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
  assert.equal(row().eta, null);
  await va("setTaskEta", { task_id: id, eta: ahead });
  await deliver("three");
  await user("setTaskFeedback", { task_id: id, feedback: "revision_requested" });
  assert.equal(row().eta, null);
});

test("e41: a day moved more than a day ago takes the ETA with it, and the request is late for the admin", async () => {
  const lena = person("admin" as "va", "Lena Hart");
  tables.profiles.push(lena as unknown as Row);
  tables.job_runs = [];
  const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: USER.timezone ?? "America/Los_Angeles" });
  const { id } = await user("createTask", { project_id: PROJECT, title: "Compare lenders", needed_by: day(3) });
  for (const t of tables.tasks) Object.assign(t, { created_at: new Date(Date.now() - 9 * 86400000).toISOString(), assigned_at: new Date(Date.now() - 9 * 86400000).toISOString() });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 2 * 86400000).toISOString() });
  const late = async () => ((await as(lena)("vaWorklist", {})).groups.find((g: Row) => g.key === "late")?.items ?? []).map((i: Row) => i.key);
  await va("updateTask", { task_id: id, needed_by: day(6) });
  assert.deepEqual(await late(), []);
  for (const a of tables.audit_log) a.at = new Date(Date.parse(a.at) - 60 * 3600000).toISOString();
  assert.deepEqual(await late(), [`late:ticket:${id}`]);
  // Of a ticket opened again today it is counted from today.
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "task.reopen", object_type: "task", object_id: id, at: new Date().toISOString(), detail: null });
  assert.deepEqual(await late(), []);
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 86400000).toISOString() });
  tables.audit_log = tables.audit_log.filter((a) => a.action !== "task.reopen");
  assert.deepEqual(await late(), []);
});

test("e67: work that came in time and is sent back on the day it was promised before is not late", async () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: USER.timezone ?? "America/Los_Angeles" });
  const long = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
  const first = await add(user, "Walk", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: `Diane will find a piano mover before ${long}.`, follow_up_date: today }]);
  const note = factOf(first);
  Object.assign(note, { verdict: "approved" });
  const row: Row = { id: randomUUID(), number: 7, project_id: PROJECT, agent_id: USER.id, title: "Find a piano mover", description: "", status: "in_progress", origin_fact_id: note.id, requested_via: "auto", logged_ms: 0, timer_started_at: null, eta: null, created_at: new Date().toISOString(), assigned_at: new Date().toISOString() };
  tables.tasks.push(row);
  const place = async () => (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items.filter((i: Row) => i.key === `ticket:${row.id}`).map((i: Row) => [g.key, i.reason]));
  assert.deepEqual(await place(), [["tickets", "Overdue by 1 day"]]);
  await va("addFile", { project_id: PROJECT, task_id: row.id, kind: "deliverable", name: "Movers", url: "https://example.com/movers" });
  await va("deliverTask", { task_id: row.id });
  await user("setTaskFeedback", { task_id: row.id, feedback: "revision_requested" });
  assert.deepEqual(await place(), [["eta", "Since today"]]);
});

test("e16: a file that could not be read is no longer told of once a later conversation with its title could be", async () => {
  const at = (minute: number) => new Date(Date.parse("2026-12-26T02:00:00Z") + minute * 60000).toISOString();
  const talkOf = (title: string, status: string, minute: number, more: Row = {}) => {
    const row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, title, source: "transcript_upload", status, event_type: "call", audio_path: null, source_path: "a/x.docx", occurred_at: at(minute), created_at: at(minute), error: "This file could not be read.", ...more };
    tables.events.push(row);
    return row as Row;
  };
  const told = async () => {
    const [home, page] = [(await user("listProjects", {}) as unknown as Row[])[0], await user("getProject", { project_id: PROJECT })];
    assert.equal(home.failed_events, page.failedUploads.length);
    return page.failedUploads.map((f: Row) => f.title).sort();
  };
  talkOf("Porch notes", "failed", 1);
  assert.deepEqual(await told(), ["Porch notes"]);
  // An older one, one that is another conversation, and copies that are not read yet or could not be read either.
  talkOf("Porch notes", "submitted", 0);
  talkOf("Porch notes of the neighbor", "ready", 2);
  const second = talkOf("Porch notes, Dec 25", "extracting", 3);
  assert.deepEqual(await told(), ["Porch notes"]);
  second.status = "failed";
  assert.deepEqual(await told(), ["Porch notes", "Porch notes, Dec 25"]);
  const copy = talkOf("Porch notes, Dec 25, 6:03 PM", "ready", 4);
  assert.deepEqual(await told(), []);
  copy.status = "submitted";
  assert.deepEqual(await told(), []);
  // One that fails after it is told of again, and so is the first once the copy is gone.
  talkOf("Porch notes, Dec 26", "failed", 5);
  assert.deepEqual(await told(), ["Porch notes, Dec 26"]);
  tables.events = tables.events.filter((e) => e !== copy && e.title !== "Porch notes, Dec 26");
  assert.deepEqual(await told(), ["Porch notes", "Porch notes, Dec 25"]);
  // Two days a person wrote into two titles are two conversations.
  tables.events = [];
  talkOf("Showing, Dec 24", "failed", 1);
  talkOf("Showing, Dec 25", "ready", 2);
  assert.deepEqual(await told(), ["Showing, Dec 24"]);
  // So are two recordings that nobody gave a name.
  tables.events = [];
  talkOf("Recording with Connie Alvarado", "failed", 1);
  talkOf("Recording with Connie Alvarado, Dec 25", "ready", 2);
  assert.deepEqual(await told(), ["Recording with Connie Alvarado"]);
});

test("e45: only a VA who serves the User now is said to have seen a request", async () => {
  const ines = person("va", "Ines Dale");
  tables.profiles = [...tables.profiles, ines as unknown as Row];
  const { id } = (await user("createTask", { project_id: PROJECT, title: "Measure the porch", needed_by: "2027-01-08" })) as Row;
  await va("getTask", { task_id: id });
  const seen = async () => [(await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === id).seen_by, (await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === id).seen_by, (await user("getTask", { task_id: id })).task.seen_by];
  assert.deepEqual(await seen(), Array(3).fill(VA.name.split(" ")[0]));
  tables.assignments = [{ agent_id: USER.id, va_id: ines.id }];
  assert.deepEqual(await seen(), Array(3).fill(undefined));
  // Opened by the new one, it says so, although nothing on it changed.
  await as(ines)("getTask", { task_id: id });
  assert.deepEqual(await seen(), Array(3).fill("Ines"));
  // Both serve the User: the first one is named again.
  tables.assignments.push({ agent_id: USER.id, va_id: VA.id });
  assert.deepEqual(await seen(), Array(3).fill(VA.name.split(" ")[0]));
});

test("e60: under the last message stands when a VA first opened it, until the work is delivered", async () => {
  const { id } = (await user("createTask", { project_id: PROJECT, title: "Find three homes" })) as Row;
  await va("getTask", { task_id: id });
  await user("sendTaskMessage", { task_id: id, body: "Near the park." });
  const read = async () => (await user("getTask", { task_id: id })).va_read?.at;
  assert.equal(await read(), undefined);
  await va("getTask", { task_id: id });
  const first = await read();
  assert.ok(first);
  // The day changes, and the ticket is opened again. The message was read when it was read.
  await user("updateTask", { task_id: id, needed_by: "2027-01-08" });
  await va("getTask", { task_id: id });
  assert.equal(await read(), first);
  // A new message was not read yet.
  await user("sendTaskMessage", { task_id: id, body: "With a yard." });
  assert.equal(await read(), undefined);
  await va("getTask", { task_id: id });
  assert.ok(Date.parse((await read()) as string) > Date.parse(first as string));
  await va("addFile", { project_id: PROJECT, task_id: id, kind: "deliverable", name: "Homes", url: "https://example.com/homes" });
  await va("deliverTask", { task_id: id });
  await va("getTask", { task_id: id });
  assert.equal(await read(), undefined);
});

test("a question that stops the timer writes down the minutes with their day, as every other way does", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Set up the lockbox", description: "On the back door." });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  row.timer_started_at = new Date(Date.now() - 600000).toISOString();
  await va("sendTaskMessage", { task_id: task.id, body: "Which door?", ask: true });
  assert.deepEqual([row.status, row.timer_started_at], ["waiting", null]);
  assert.deepEqual(tables.audit_log.filter((a) => a.action === "task.time").map((a) => [a.object_id, a.detail.ms]), [[task.id, row.logged_ms]]);
});

/* ---------- Whose day it is, sixth wave ---------- */

test("f12 f14 f27 f33: the day of a thing is the day of a promise to be there, and never of one to send or tell", async () => {
  const work = (statement: string, follow_up_date: string | null, over: Row = {}) => ({ ...COMPS, statement, follow_up_date, ...over });
  const alone = async (statement: string, follow_up_date: string | null) => { clean(); return factOf(await add(user, "A call", "text_upload", [work(statement, follow_up_date)])).follow_up_date; };
  const anew = async (was: string, day: string, statement: string, follow_up_date: string | null, words: string) => {
    clean();
    const first = await add(user, "First call", "text_upload", [work(was, day)], [], "Diane: I will do that for you.");
    return factOf(await add(user, "Second call", "text_upload", [work(statement, follow_up_date, { lines: [1, 2], change_type: "changed", supersedes_id: factOf(first).id })], [], words)).follow_up_date;
  };
  const moved = "Connie: The inspection moved to Friday, January 15.\nDiane: Good. I will be there with you.";
  for (const rest of ["meet Connie at the house for the inspection", "be there for the inspection", "join Connie for the walkthrough", "help Connie with the walkthrough"]) assert.equal(await anew("Diane will meet Connie at the house on Tuesday, December 29.", "2026-12-29", `Diane will ${rest} on Friday, January 15.`, "2027-01-15", moved), "2027-01-15", rest);
  // A new promise to send or to tell has no day of its own there.
  assert.equal(await alone("Diane will send Walt the offer summary with the $462,000 offer on 9 Elm Street and the inspection on Friday, January 15 at 2 PM.", "2027-01-15"), null);
  assert.equal(await alone("Diane will tell the photographer that the photo visit for 41 Quail Ridge is now Tuesday, January 12 at 9 AM.", "2027-01-12"), null);
  assert.equal(await alone("Diane will meet Connie at the house for the inspection on Friday, January 15.", "2027-01-15"), "2027-01-15");
  // With a day of its own beside the thing it has that one, whichever the model took, or none.
  const nora = "Diane will email Nora by Monday, December 28 confirming the list price, the photo session on Wednesday, December 30 at 2 PM, and what to clear away.";
  for (const day of [null, "2026-12-30", "2026-12-28"]) assert.equal(await alone(nora, day), "2026-12-28");
  assert.equal(await anew("Diane will email Nora by Monday, December 28 confirming the list price and the photo session.", "2026-12-28", nora.replace("by Monday, December 28 ", ""), null, "Nora: The photo session is on Wednesday, December 30 at 2 PM.\nDiane: Good. I will put that in the email."), "2026-12-28");
  // A note that is no promise keeps its day.
  assert.equal(await alone("The inspection is on Friday, January 15.", "2027-01-15"), "2027-01-15");
  clean();
  assert.equal(factOf(await add(user, "A call", "text_upload", [work("The closing is on Friday, January 15.", "2027-01-15", { section: "timeline", tag: null, suggested_task: null })])).follow_up_date, "2027-01-15");
});

test("f19: a day the User was asked about stays in Coming up until the VA has settled the answer", async () => {
  const [[ymd, old], [other, words]] = [soonDay(4), soonDay(5)];
  const plainDay = (long: string) => long.split(", ")[1];
  const statement = `The inspection is on ${old} at 2 PM.`;
  const event = await add(user, "Dates", "text_upload", [{ section: "timeline", statement }]);
  const f = factOf(event);
  const question = "Is the inspection still on that day at 2 PM?";
  await va("setVerdict", { fact_id: f.id, verdict: "insufficient" });
  await va("setQuestion", { fact_id: f.id, question });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  const hers = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text, c.unverified, !!c.said]);
  const dates = async () => ((await va("vaWorklist", {})).groups.find((g: Row) => g.key === "dates")?.items ?? []).map((i: Row) => [i.title, i.about ?? null, i.open.note]);
  const waits = [[[ymd, statement, true, false]], [[statement, "Unverified", f.id]]];
  // While the question waits.
  assert.deepEqual([await hers(), await dates()], waits);
  const says = async (said: string, answer_at?: string) => user("answerFact", { fact_id: f.id, answer: "answer", words: said, ...(answer_at ? { answer_at } : { asked: question }) });
  // An answer that names no other day keeps the note as it is, also once the VA has opened it.
  await says("Yes, at 2 PM.");
  assert.deepEqual([await hers(), await dates()], waits);
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: f.id });
  assert.deepEqual([await hers(), await dates()], waits);
  const last = () => (tables.audit_log.filter((a) => a.action === "fact.answer" && a.object_id === f.id).at(-1) as Row).at;
  for (const same of [`Yes, ${plainDay(old)}.`, "The buyer will tell us next week."]) {
    await says(same, last());
    assert.deepEqual([await hers(), await dates()], waits, same);
  }
  // One other day: her words stand there with it.
  const moved = `It moved again, ${Number(other.slice(5, 7))}/${Number(other.slice(8))} at 9am.`;
  await says(moved, last());
  assert.deepEqual([await hers(), await dates()], [[[other, moved, true, true]], [[`Diane said: ${moved}`, null, f.id]]]);
  // Settled, it is a checked note again.
  await va("settleAnswer", { fact_id: f.id, from_statement: f.statement, statement: `The inspection is on ${words} at 9 AM.` });
  assert.deepEqual([await hers(), await dates()], [[[other, `The inspection is on ${words} at 9 AM.`, false, false]], [[`The inspection is on ${words} at 9 AM.`, null, undefined]]]);
});

test("f19: an answer about a note without a day, and one that says the note is not true, put nothing in Coming up", async () => {
  const [, long] = soonDay(4);
  const event = await add(user, "Dates", "text_upload", [{ section: "properties", statement: "The seller will repair the roof." }, { section: "timeline", statement: `The inspection is on ${long}.` }]);
  const [roof, day] = [factOf(event), factOf(event, 1)].sort((a) => (a.section === "properties" ? -1 : 1));
  await va("setVerdict", { fact_id: roof.id, verdict: "insufficient" });
  await va("setQuestion", { fact_id: roof.id, question: "When does the seller repair the roof?" });
  await va("setVerdict", { fact_id: day.id, verdict: "approved" });
  await va("submitEvent", { event_id: event, checks: CHECKS });
  await user("answerFact", { fact_id: roof.id, answer: "answer", words: `By ${long}.`, asked: "When does the seller repair the roof?" });
  await user("answerFact", { fact_id: day.id, answer: "not_right", from_statement: day.statement });
  assert.deepEqual([(await herCard()).coming, (await va("vaWorklist", {})).groups.find((g: Row) => g.key === "dates")?.items ?? []], [[], []]);
});

/* ---------- The open ticket, sixth wave: what the draft writer is given and what warns over the draft ---------- */

/** These dates are written out, so the day of these tests stands still. */
function stillDay(name: string, run: () => void | Promise<void>) {
  test(name, async () => {
    const before = clock;
    clock = Date.parse("2026-12-26T17:00:00Z");
    mock.timers.enable({ apis: ["Date"], now: clock });
    try {
      await run();
    } finally {
      mock.timers.reset();
      clock = before;
    }
  });
}

const PLUMBERS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will email Connie a list of three plumbers by Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: { title: "Find three plumbers", description: "Three plumbers near the house, so Diane can email them to Connie by Monday, December 28.", category: "Research" } };
/** What a draft with these words is told. */
const toldOf = async (id: string, body: string) => {
  // The helper that writes a draft keeps the one of one ticket only.
  if (!tables.task_drafts.some((d) => d.task_id === id)) tables.task_drafts.push({ task_id: id, status: "ready", body: "A draft.", gaps: [], sources: [], error: null, updated_at: new Date().toISOString(), edited_at: null, edited_by: null });
  return stillThere(body, (await va("getTask", { task_id: id })).draft.corrected_away).map((c: Row) => [c.is, c.now, c.moved ?? !!c.newer]);
};
const NEW_DAY = "Wednesday, December 30";

stillDay("f2: the draft writer reads the new day where a promise and its instruction name the one that was moved, and a draft with the old one is told", async () => {
  await submit(await add(user, "Call", "text_upload", [PLUMBERS]));
  const [ticket] = tables.tasks;
  answer = { draft: "Three plumbers.", gaps: [] };
  const other = await user("createTask", { project_id: PROJECT, title: "Write an email to Connie about the inspection", description: "Tell Connie what to bring." });
  await redraft(ticket.id);
  await redraft(other.id);
  assert.match(asked.user, /plumbers by Monday, December 28/);
  const says = "I will email you a list of three plumbers by Monday, December 28.";
  assert.deepEqual([await toldOf(ticket.id, says), await toldOf(other.id, says)], [[], []]);
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
  await redraft(ticket.id);
  assert.equal(detailsOf(), `Three plumbers near the house, so Diane can email them to Connie by ${NEW_DAY}.`);
  assert.match(asked.user, /list of three plumbers by Wednesday, December 30\./);
  assert.doesNotMatch(asked.user, /December 28/);
  // The VA reads the same on the ticket.
  assert.match(struck(await ticketOf(va, ticket.id)), /to Connie by ~Monday, December 28~Wednesday, December 30\.$/);
  await redraft(other.id);
  assert.match(asked.user, /list of three plumbers by Wednesday, December 30\./);
  assert.doesNotMatch(asked.user, /December 28/);
  assert.deepEqual([await toldOf(ticket.id, says), await toldOf(other.id, says)], [[["Monday, December 28", NEW_DAY, "Diane"]], [["Monday, December 28", NEW_DAY, "Diane"]]]);
  assert.deepEqual(await toldOf(ticket.id, says.replace("Monday, December 28", NEW_DAY)), []);
  // On another ticket that day can be about something else.
  assert.deepEqual(await toldOf(other.id, "I am back in the office on Monday, December 28."), []);
  assert.deepEqual(await toldOf(other.id, "The list of papers has to be signed by Monday, December 28."), []);
  // Moved back, nothing is told.
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-28" });
  assert.deepEqual([await toldOf(ticket.id, says), await toldOf(other.id, says)], [[], []]);
});

stillDay("f2: moved before the conversation is checked, twice, with an hour, and by the VA", async () => {
  const event = await add(user, "Call", "text_upload", [{ ...PLUMBERS, statement: PLUMBERS.statement.replace("28.", "28 at noon.") }]);
  const [ticket] = tables.tasks;
  answer = { draft: "Three plumbers.", gaps: [] };
  await redraft(ticket.id);
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-29" });
  await va("updateTask", { task_id: ticket.id, needed_by: "2026-12-30", needed_time: "15:00" });
  await redraft(ticket.id);
  assert.match(asked.user, /list of three plumbers by Wednesday, December 30 at 3 PM\./);
  assert.doesNotMatch(asked.user, /December 2[89]|noon/);
  assert.deepEqual(await toldOf(ticket.id, "By Monday, December 28."), [["Monday, December 28", NEW_DAY, "Patrick"]]);
  await submit(event);
  await redraft(ticket.id);
  assert.match(asked.user, /list of three plumbers by Wednesday, December 30 at 3 PM\./);
  assert.doesNotMatch(asked.user, /December 2[89]|noon/);
});

stillDay("f2: a request that names its own day in its words, and one whose words give that day to the inspection", async () => {
  answer = { draft: "Three sales.", gaps: [] };
  const own = await user("createTask", { project_id: PROJECT, title: "Send me the comps by Monday, December 28", description: "Three sales. Send them to me by Monday, December 28.", needed_by: "2026-12-28" });
  await redraft(own.id);
  await user("updateTask", { task_id: own.id, needed_by: "2026-12-30" });
  await redraft(own.id);
  const { request } = JSON.parse(asked.user);
  assert.deepEqual([request.title, request.details], [`Send me the comps by ${NEW_DAY}`, `Three sales. Send them to me by ${NEW_DAY}.`]);
  assert.deepEqual(await toldOf(own.id, "Here they are, as promised for Monday, December 28."), [["Monday, December 28", NEW_DAY, "Diane"]]);
  // The day of the inspection stays, in the words and in the draft.
  await submit(await add(user, "Inspection", "text_upload", [{ section: "timeline", tag: "Milestone", statement: "The inspection is on Monday, December 28 at 10 AM." }, { ...PLUMBERS, statement: "Diane will text Connie about the inspection on Monday, December 28.", suggested_task: { title: "Text Connie about the inspection", description: "The inspection is on Monday, December 28.", category: "Follow-up draft" } }]));
  const text = tables.tasks.find((t) => t.title === "Text Connie about the inspection") as Row;
  await redraft(text.id);
  await user("updateTask", { task_id: text.id, needed_by: "2026-12-27" });
  await redraft(text.id);
  assert.equal(detailsOf(), "The inspection is on Monday, December 28. Prepare it for Diane to send.");
  assert.doesNotMatch(asked.user, /December 27/);
  assert.deepEqual(await toldOf(text.id, "The inspection is on Monday, December 28."), []);
});

stillDay("f2: which day of a sentence is certainly the one of the promise", () => {
  const now = (s: string, hour: string | null = null) => sentenceNow(s, "2026-12-28", "2026-12-30", hour);
  assert.equal(now("Ruth will email Paula a list by noon on Monday, December 28."), `Ruth will email Paula a list by ${NEW_DAY}.`);
  assert.equal(now("Ruth will send the list on Monday, December 28, with prices."), `Ruth will send the list on ${NEW_DAY}, with prices.`);
  assert.equal(now("Ruth will send three homes that fit their budget by December 28 at 5 PM.", "11 AM"), `Ruth will send three homes that fit their budget by ${NEW_DAY} at 11 AM.`);
  assert.equal(now("Ruth will book the photographer for Monday, December 28 at 10 AM."), `Ruth will book the photographer for ${NEW_DAY}.`);
  assert.equal(now("Ruth will call Paula on Monday, December 28."), `Ruth will call Paula on ${NEW_DAY}.`);
  for (const same of [
    "Ruth will call Paula about the inspection on Monday, December 28.",
    "Ruth will text Paula about the inspection on Monday, December 28.",
    "Ruth will remind Connie to sign by Monday, December 28.",
    "Ruth will send the form that the lender needs by Monday, December 28.",
    "Ruth will tell Connie the offer expires by Monday, December 28.",
    "Ruth will send the list before the showing on Monday, December 28.",
    "Ruth will send the list.",
  ]) assert.equal(now(same), null, same);
});

stillDay("f28: a correction that was taken back is no figure the User replaced, unless the draft was written on while it stood", async () => {
  const { ticket, note, open } = await offered();
  answer = { draft: "A letter.", gaps: [] };
  await redraft(ticket.id);
  const say = (statement: string) => user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: OFFER.statement, statement });
  const undo = () => user("answerFact", { fact_id: note.id, answer: "undo" });
  const told = async (price: string) => stillThere(`Price: ${price}`, (await open()).draft.corrected_away).map((c: Row) => [c.is, c.now]);
  const [low, high] = [OFFER.statement.replace("455", "435"), OFFER.statement.replace("455", "445")];
  await say(low);
  await undo();
  assert.deepEqual(await told("$435,000"), []);
  await say(low);
  await say(OFFER.statement);
  assert.deepEqual(await told("$435,000"), []);
  // Two answers, and the note's own words take both back.
  await say(low);
  await say(high);
  assert.deepEqual([await told("$435,000"), await told("$445,000")], [[["$435,000", "$445,000"]], []]);
  // Undo brings the first one back.
  await undo();
  assert.deepEqual([await told("$435,000"), await told("$445,000")], [[], []]);
  await say(high);
  await say(OFFER.statement);
  assert.deepEqual([await told("$435,000"), await told("$445,000")], [[], []]);
});

const INSPECTION = { section: "timeline", tag: "Milestone", statement: "The inspection of 9 Elm Way is on Tuesday, January 12." };
stillDay("f15: while a correction waits for the VA, a day and a price that were older before it are still named, with the checked ones", async () => {
  const { ticket, told } = await marsh(INSPECTION);
  const [day, price] = [INSPECTION, MARSH.price].map((x) => tables.facts.find((f) => f.statement === x.statement) as Row);
  await submit(await add(user, "Connie called", "text_upload", [{ ...INSPECTION, statement: "The inspection of 9 Elm Way is on Friday, January 15.", supersedes_id: day.id, change_type: "changed", changed_from: "January 12" }, { ...MARSH.price, statement: "Connie wants to offer $462,000 for 9 Elm Way.", supersedes_id: price.id, change_type: "changed", changed_from: "$450,000" }]));
  const letter = "Inspection: Tuesday, January 12. Price: $450,000.";
  const checked = [["Tuesday, January 12", "Friday, January 15", true], ["$450,000", "$462,000", true]];
  assert.deepEqual((await told(letter)).sort(), [...checked].sort());
  const say = async (from: string, statement: string) => { const n = tables.facts.find((f) => f.statement === from) as Row; await user("answerFact", { fact_id: n.id, answer: "not_right", from_statement: from, statement }); return () => va("settleAnswer", { fact_id: n.id, from_statement: from, statement }); };
  const settle = [await say("The inspection of 9 Elm Way is on Friday, January 15.", "The inspection of 9 Elm Way is on Monday, January 18."), await say("Connie wants to offer $462,000 for 9 Elm Way.", "Connie wants to offer $470,000 for 9 Elm Way.")];
  assert.deepEqual((await told(letter)).sort(), [...checked].sort());
  // What the User corrected is named as before.
  assert.deepEqual(await told("Inspection: Friday, January 15."), [["Friday, January 15", "Monday, January 18", false]]);
  for (const s of settle) await s();
  assert.deepEqual((await told(letter)).map((c) => c[1]).sort(), ["$470,000", "Monday, January 18"]);
  assert.ok(ticket);
});

/** An email about the deal, a draft of it, and a second conversation whose notes replace these. What the page says over a draft with these words. */
async function movedIn(before: Row[], after: [old: Row, now: string, section?: string][], request = "Write an email to Connie about the home inspection and the photo session") {
  clean();
  await submit(await add(user, "First call", "text_upload", before));
  const task = await user("createTask", { project_id: PROJECT, title: request, description: "Say where things stand." });
  answer = { draft: "Hello.", gaps: [] };
  await redraft(task.id);
  await submit(await add(user, "Second call", "text_upload", after.map(([old, statement, section]) => ({ section: section ?? old.section, tag: section ? "Decision" : old.tag, statement, supersedes_id: (tables.facts.find((f) => f.statement === old.statement) as Row).id, change_type: "changed" }))));
  return async (body: string) => (await toldOf(task.id, body)).map((c) => c.slice(0, 2));
}
const CHECKUP: Row = { section: "timeline", tag: "Milestone", statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
const SHOOT: Row = { section: "timeline", tag: "Milestone", statement: "The photo session is on Wednesday, December 30 at 11 AM." };
stillDay("eo-o1: a day that moved is told also where the newer note names the day it left, or why", async () => {
  const old = "Home inspection: Tuesday, January 5 at 9 AM.";
  for (const now of [
    "The home inspection moved from Tuesday, January 5 to Friday, January 8 at 2 PM.",
    "The home inspection is on Friday, January 8 at 2 PM instead of Tuesday, January 5.",
    "The home inspection is on Friday, January 8 at 2 PM, because Dale cannot make Tuesday, January 5.",
    "The home inspection is on Friday, January 8 since Dale is away on Tuesday, January 5.",
  ]) {
    const told = await movedIn([CHECKUP], [[CHECKUP, now]]);
    assert.deepEqual([await told(old), await told("Home inspection: Friday, January 8.")], [[["Tuesday, January 5", "Friday, January 8"]], []], now);
  }
  // The day in a reason is another thing's where the reason says so.
  const told = await movedIn([{ ...SHOOT, statement: "The photo session is on Friday, January 29." }], [[{ ...SHOOT, statement: "The photo session is on Friday, January 29." }, "The photo session is on Wednesday, January 27, because the closing is on Friday, January 29."]]);
  assert.deepEqual(await told("The closing is on Friday, January 29."), []);
});

stillDay("eo-o2: a day that stood only in a note about a person is told once a decision gives another one", async () => {
  const WALT: Row = { section: "people", tag: "Vendor", subject: "Walt Dyer", statement: "Walt Dyer will do the home inspection on Tuesday, January 5 at 9 AM." };
  const told = await movedIn([WALT], [[WALT, "The home inspection with Walt Dyer is on Friday, January 8 at 2 PM.", "decisions"]]);
  const [task] = tables.tasks;
  assert.deepEqual((await ticketOf(va, task.id)).changed_since.map((c: Row) => c.statement), ["The home inspection with Walt Dyer is on Friday, January 8 at 2 PM."]);
  assert.deepEqual(await told("Home inspection: Tuesday, January 5 at 9 AM."), [["Tuesday, January 5", "Friday, January 8"]]);
  // A decision without a day that says nothing to this work stays out.
  const NORA: Row = { ...WALT, subject: "Nora Lind", statement: "Nora Lind looks after the piano for Connie." };
  await movedIn([NORA], [[NORA, "Connie decided to give the piano to Nora Lind.", "decisions"]]);
  assert.deepEqual((await ticketOf(va, tables.tasks[0].id)).changed_since, []);
});

stillDay("eo-o3: a note about a person that still says the older day keeps no line away, and one about another thing keeps its day", async () => {
  const DALE: Row = { section: "people", tag: "Vendor", subject: "Dale Voss", statement: "Dale Voss from Keystone Home Inspections will inspect 9 Elm Way on Tuesday, January 5 at 9 AM." };
  const GRACE: Row = { section: "people", tag: "Vendor", subject: "Grace Lee", statement: "Grace Lee will do the appraisal on Tuesday, January 5." };
  const now = "The home inspection is on Friday, January 8 at 2 PM.";
  const [line, said] = ["Home inspection: Tuesday, January 5 at 9 AM.", [["Tuesday, January 5", "Friday, January 8"]]];
  assert.deepEqual(await (await movedIn([CHECKUP, DALE], [[CHECKUP, now]]))(line), said);
  const told = await movedIn([CHECKUP, DALE, GRACE], [[CHECKUP, now]]);
  assert.deepEqual([await told(line), await told("The appraisal is on Tuesday, January 5.")], [said, []]);
  // Another inspection, or that of another house, may be the one that is meant.
  for (const statement of ["Rex Hall does the septic inspection on Tuesday, January 5.", "Rex Hall will inspect 40 Oak Street on Tuesday, January 5."]) assert.deepEqual(await (await movedIn([{ ...CHECKUP, statement: "The home inspection at 9 Elm Way is on Tuesday, January 5." }, { ...DALE, statement }], [[{ ...CHECKUP, statement: "The home inspection at 9 Elm Way is on Tuesday, January 5." }, now]]))(line), [], statement);
});

stillDay("eo-o4: two things that left one day for different ones are each told their own, and where they cannot be told apart no new day is named", async () => {
  const visit: Row = { ...SHOOT, statement: "The photo visit is on Friday, January 8 at 10 AM." };
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Friday, January 8 at 2 PM." };
  const told = await movedIn([visit, check], [[visit, "The photo visit is on Wednesday, January 20 at 10 AM."], [check, "The home inspection is on Monday, January 11 at 2 PM."]]);
  assert.deepEqual([await told("The home inspection is on Friday, January 8."), await told("Photo visit: Friday, January 8 at 10 AM."), await told("The home inspection is on Monday, January 11.")], [[["Friday, January 8", "Monday, January 11"]], [["Friday, January 8", "Wednesday, January 20"]], []]);
  // Both went to one day: one line.
  const both = await movedIn([visit, check], [[visit, "The photo visit is on Monday, January 11 at 10 AM."], [check, "The home inspection is on Monday, January 11 at 2 PM."]]);
  assert.deepEqual(await both("The photo visit and the home inspection are both on Friday, January 8."), [["Friday, January 8", "Monday, January 11"]]);
  // A third note that still names the day for one of the two takes the line of neither.
  const movers: Row = { ...SHOOT, section: "next_steps", tag: "User", statement: "Diane will send Connie two movers by Monday, January 4, a day before the home inspection on Friday, January 8." };
  const third = await movedIn([visit, check, movers], [[visit, "The photo visit is on Wednesday, January 20 at 10 AM."], [check, "The home inspection is on Monday, January 11 at 2 PM."]]);
  assert.deepEqual(await third("The home inspection is on Friday, January 8. The photo visit is on Friday, January 8."), [["Friday, January 8", "Monday, January 11"], ["Friday, January 8", "Wednesday, January 20"]]);
  // Which one it is stands nowhere.
  const loose: Row = { ...SHOOT, statement: "The photo session is on Friday, January 8." };
  const unsure = await movedIn([visit, loose], [[visit, "The photo visit is on Wednesday, January 20."], [loose, "The photo session is on Monday, January 11."]]);
  assert.deepEqual(await unsure("The photo visit is on Friday, January 8."), [["Friday, January 8", null]]);
});

stillDay("eo-o4: the checklist for the closing is told the day it was moved to, and the closing its own", async () => {
  const closing: Row = { section: "timeline", tag: "Milestone", statement: "The closing is on Friday, January 22." };
  const list = { ...PLUMBERS, statement: "Diane will send Connie the closing checklist by Friday, January 22.", follow_up_date: "2027-01-22", suggested_task: { title: "Write the closing checklist", description: "A checklist for the closing on Friday, January 22.", category: "Document prep" } };
  await submit(await add(user, "First call", "text_upload", [closing, list]));
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  await submit(await add(user, "Second call", "text_upload", [{ ...closing, statement: "The closing is on Wednesday, January 27.", supersedes_id: (tables.facts.find((f) => f.statement === closing.statement) as Row).id, change_type: "changed" }]));
  await user("updateTask", { task_id: ticket.id, needed_by: "2027-01-28" });
  const told = async (body: string) => (await toldOf(ticket.id, body)).map((c) => c.slice(0, 2));
  assert.deepEqual([await told("The closing is on Friday, January 22."), await told("The closing checklist is due by Friday, January 22.")], [[["Friday, January 22", "Wednesday, January 27"]], [["Friday, January 22", "Thursday, January 28"]]]);
});

stillDay("eo-o5: Deal status, the User's page and the shared page give one day for a thing that moved, also in a note about a person", async () => {
  const people = (statement: string): Row => ({ section: "people", tag: "Vendor", statement });
  const DOES = "will inspect 9 Elm Way on Tuesday, January 5 at 9 AM.";
  const DALE = people(`Dale Voss ${DOES}`);
  const stay = ["Grace Lee will do the appraisal on Tuesday, January 5.", "Nora Lind needs the inspection report by Tuesday, January 5.", "Rex Hall and the roofer are both at the inspection on Tuesday, January 5.", "Rex Hall cannot come to the inspection on Tuesday, January 5."].map(people);
  await movedIn([CHECKUP, DALE, ...stay, PLUMBERS], [[CHECKUP, "The home inspection is on Friday, January 8 at 2 PM.", "decisions"]]);
  await user("updateTask", { task_id: (tables.tasks.find((t) => t.title === PLUMBERS.suggested_task.title) as Row).id, needed_by: "2026-12-30" });
  const statements = async (who: typeof user) => ((await who("getProject", { project_id: PROJECT })).facts as Row[]).map((f) => (f.statement_parts ?? [{ text: f.statement }]).map((p: Row) => (p.now === undefined ? p.text : `~${p.text}~${p.now}`)).join(""));
  const inspects = "Dale Voss will inspect 9 Elm Way on ~Tuesday, January 5 at 9 AM~Friday, January 8 at 2 PM.";
  const list = "Diane will email Connie a list of three plumbers by ~Monday, December 28~Wednesday, December 30.";
  const hers = await statements(user);
  assert.ok(hers.includes(inspects) && hers.includes(PLUMBERS.statement), "the User's page marks the day of a promise by itself");
  const theirs = await statements(va);
  for (const x of [inspects, list, ...stay.map((n) => n.statement)]) assert.ok(theirs.includes(x), x);
  const { token } = await va("createShareLink", { project_id: PROJECT });
  const shared = ((await va("shareView", { token })) as Row).facts.map((f: Row) => f.statement);
  for (const x of ["Dale Voss will inspect 9 Elm Way on Friday, January 8 at 2 PM.", `Diane will email Connie a list of three plumbers by ${NEW_DAY}.`]) assert.ok(shared.includes(x), x);
  // Moved back, the sentence is right again.
  await user("updateTask", { task_id: (tables.tasks.find((t) => t.title === PLUMBERS.suggested_task.title) as Row).id, needed_by: "2026-12-28" });
  assert.ok((await statements(va)).includes(PLUMBERS.statement));
});

stillDay("eo-o5: two things that left one day for different ones are each marked with their own, also where the reader kept only the older day", async () => {
  const photo: Row = { ...SHOOT, statement: "The photo session is on Tuesday, January 5 at 11 AM." };
  const say = (statement: string, section = "next_steps"): Row => ({ section, tag: section === "people" ? "Other" : "User", statement });
  const [dale, movers, set, both] = [say("Dale Voss will do the home inspection on Tuesday, January 5 at 9 AM.", "people"), say("Diane will send Connie two movers by Monday, January 4, a day before the home inspection on Tuesday, January 5."), say("Diane will bring flowers to the photo session on Tuesday, January 5 at 11 AM."), say("Diane will be there on Tuesday, January 5.")];
  await movedIn([CHECKUP, photo, dale, movers, set, both], [[CHECKUP, "The home inspection is on Friday, January 8 at 9 AM."], [photo, "The photo session is on Monday, January 11 at 11 AM."]]);
  for (const f of tables.facts) if (f.supersedes_id) f.changed_from = f.statement.includes("photo") ? "Tuesday, January 5 at 11 AM" : "Tuesday, January 5 at 9 AM";
  const marks = ((await va("getProject", { project_id: PROJECT })).facts as Row[]).flatMap((f) => (f.statement_parts ?? []).filter((p: Row) => p.now).map((p: Row) => [f.statement, p.now]));
  assert.deepEqual(marks.sort(), [[dale.statement, "Friday, January 8 at 9 AM"], [movers.statement, "Friday, January 8 at 9 AM"], [set.statement, "Monday, January 11 at 11 AM"]].sort());
});

/** The sentences on Deal status with a struck part, each older day with the one behind it. */
const struckNotes = async () => ((await va("getProject", { project_id: PROJECT })).facts as Row[]).filter((f) => f.statement_parts).map((f) => f.statement_parts.map((p: Row) => (p.now === undefined ? p.text : `~${p.text}~${p.now}`)).join(""));
const visitor = (statement: string): Row => ({ section: "people", tag: "Vendor", statement });
stillDay("re-1 ed2-1: only the visit that moved gets the new day, and a day somebody still comes on stays on every page", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection at 62 Quarry Lane is on Tuesday, January 5 at 9 AM." };
  const now = "The home inspection at 62 Quarry Lane is on Friday, January 8 at 2 PM.";
  const same = ["Dale Voss: home inspector, coming to 62 Quarry Lane on Tuesday, January 5 at 9 AM.", "Walt Dyer is the home inspector Marian uses, doing the inspection of 62 Quarry Lane on Tuesday, January 5 at 9 AM.", "Dale Voss will inspect the house on Tuesday, January 5."].map(visitor);
  const others = [
    "Ann Wu: the roof inspector, coming to 62 Quarry Lane on Tuesday, January 5 at 1 PM.",
    "Ann Wu: the roof inspector, coming to 62 Quarry Lane on Tuesday, January 5.",
    "Rex Tate will inspect the furnace on Tuesday, January 5.",
    "Ed Moss: the pest inspector, coming to 62 Quarry Lane on Tuesday, January 5 at 4 PM.",
    "Luis Ortega is the roofer. Luis will inspect 62 Quarry Lane on Tuesday, January 5.",
    "Luis Ortega will inspect 62 Quarry Lane on Tuesday, January 5, for the roof.",
    "Luis Ortega will inspect the house on Tuesday, January 5 at 1 PM.",
    "Tom Reed will inspect the new house on Tuesday, January 5.",
  ].map(visitor);
  const calls: Row = { section: "next_steps", tag: "User", statement: "Diane will call Dale about the home inspection on Tuesday, January 5." };
  await movedIn([check, ...same, ...others, calls], [[check, now]]);
  const day = (s: string) => s.replace(/Tuesday, January 5(?: at 9 AM)?/, (was) => `~${was}~Friday, January 8 at 2 PM`);
  assert.deepEqual((await struckNotes()).sort(), same.map((n) => day(n.statement)).sort());
  const { token } = await va("createShareLink", { project_id: PROJECT });
  const shared = ((await va("shareView", { token })) as Row).facts.map((f: Row) => f.statement);
  for (const n of [...others, calls]) assert.ok(shared.includes(n.statement), n.statement);
  // A draft that is right about the roofer gets no line.
  const told = await movedIn([check, visitor("Luis Ortega will inspect the roof on Tuesday, January 5 at 1 PM.")], [[check, now]]);
  assert.deepEqual(await told("Luis will inspect the roof on Tuesday, January 5 at 1 PM."), []);
  // The other way round: the roof inspection moves, and the home inspector still comes.
  const roof: Row = { ...CHECKUP, statement: "The roof inspection is on Tuesday, January 5." };
  await movedIn([roof, visitor("Ann Wu will inspect the roof on Tuesday, January 5."), visitor("Dale Voss will inspect the house on Tuesday, January 5.")], [[roof, "The roof inspection is on Friday, January 8."]]);
  assert.deepEqual(await struckNotes(), ["Ann Wu will inspect the roof on ~Tuesday, January 5~Friday, January 8."]);
});

stillDay("re3-2: the client or the User who moves a visit is not somebody else who comes, and another inspector is", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const dale = visitor("Dale Voss will do the home inspection on Tuesday, January 5 at 9 AM.");
  const struck = "Dale Voss will do the home inspection on ~Tuesday, January 5 at 9 AM~Friday, January 8 at 2 PM.";
  for (const who of ["Connie moved the home inspection to", "Connie rescheduled the home inspection to", "Connie confirmed the home inspection for", "Connie Alvarado prefers the home inspection on", "Diane moved the home inspection to", "Connie and Diane set the home inspection for", "The home inspection for Connie is on"]) {
    const told = await movedIn([check, dale], [[check, `${who} Friday, January 8 at 2 PM.`]]);
    assert.deepEqual(await struckNotes(), [struck], who);
    assert.equal((await told("Dale does the home inspection on Tuesday, January 5 at 9 AM.")).length, 1, who);
    const { token } = await va("createShareLink", { project_id: PROJECT });
    assert.ok(!((await va("shareView", { token })) as Row).facts.some((f: Row) => /January 5/.test(f.statement)), who);
  }
  for (const now of ["The home inspection is on Friday, January 8 at 2 PM with Rita Sorenson.", "Connie moved the home inspection with Rita Sorenson to Friday, January 8 at 2 PM.", "Rita Sorenson will do the home inspection for Connie on Friday, January 8 at 2 PM."]) {
    await movedIn([check, dale], [[check, now]]);
    assert.deepEqual(await struckNotes(), [], now);
  }
});

stillDay("re3-2: nobody is given the new day of a visit once the change speaks of another one who comes, without a name", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const dale = visitor("Dale Voss will do the home inspection on Tuesday, January 5 at 9 AM.");
  const to = "Friday, January 8 at 2 PM";
  for (const now of [`Connie moved the home inspection to ${to}, because she found a new inspector.`, `The home inspection is on ${to} with a new inspector.`, `Connie moved the home inspection to ${to} and wants somebody else than Dale.`, `Connie booked a second home inspection for ${to}.`, `The home inspection moved to ${to} with a cheaper inspector.`, `Connie moved the home inspection to ${to} and switched inspectors.`, `The home inspection is on ${to}, without Dale.`]) {
    await movedIn([check, dale], [[check, now]]);
    assert.deepEqual(await struckNotes(), [], now);
    const { token } = await va("createShareLink", { project_id: PROJECT });
    assert.ok(!((await va("shareView", { token })) as Row).facts.some((f: Row) => /Dale.*January 8/.test(f.statement)), now);
  }
  // The same one comes on the new day, and who only opens the door does it for anybody.
  const door: Row = { section: "next_steps", tag: "User", statement: "Diane will be at the home inspection on Tuesday, January 5." };
  await movedIn([check, dale], [[check, `The home inspection moved to ${to}, because the inspector is busy.`]]);
  assert.equal((await struckNotes()).length, 1);
  await movedIn([check, door], [[check, `Connie moved the home inspection to ${to}, because she found a new inspector.`]]);
  assert.deepEqual(await struckNotes(), [`Diane will be at the home inspection on ~Tuesday, January 5~${to}.`]);
});

stillDay("ed3-4: the shared page and the copy give one moved appointment one day, and keep the day of a promise that did not move", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const promise = (statement: string): Row => ({ section: "next_steps", tag: "User", statement, follow_up_date: "2027-01-05" });
  const [there, other] = [promise("Diane will be at the home inspection on Tuesday, January 5 at 9 AM."), promise("Diane will send Connie the net sheet by Tuesday, January 5.")];
  await movedIn([check, there, other], [[check, "The home inspection is on Friday, January 8 at 2 PM."]]);
  const moved = "Diane will be at the home inspection on Friday, January 8 at 2 PM.";
  const { token } = await va("createShareLink", { project_id: PROJECT });
  const shared = ((await va("shareView", { token })) as Row).facts.filter((f: Row) => f.section === "next_steps").map((f: Row) => [f.statement, f.follow_up_date]);
  assert.deepEqual(shared.sort(), [[moved, null], [other.statement, "2027-01-05"]].sort());
  const copy = profileNote("Connie", (await va("getProject", { project_id: PROJECT })).facts, null);
  assert.match(copy, new RegExp(`${moved}$`, "m"));
  assert.match(copy, /net sheet by Tuesday, January 5\. \(due Tue, Jan 5, 2027\)$/m);
  // Only the hour moved: the older hour is not said either.
  await movedIn([check, there], [[check, "The home inspection is on Tuesday, January 5 at 2 PM."]]);
  assert.ok(!/9 AM/.test(profileNote("Connie", (await va("getProject", { project_id: PROJECT })).facts, null)));
});

stillDay("re3-3: the older list price that stands as an offer is told only where the draft says it of the list price", async () => {
  const D = (statement: string): Row => ({ section: "decisions", tag: "Decision", statement });
  const price = D("The list price of 9 Elm Way is $615,000.");
  const over = async (body: string) => {
    const id = tables.tasks[0].id;
    await toldOf(id, body);
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = body;
    const told = (await toldOf(id, body)).map((c: unknown[]) => c[1]);
    return [told, ((await va("getTask", { task_id: id })).draft.changed ?? []).map((c: Row) => c.statement)];
  };
  for (const now of ["The list price of 9 Elm Way is $625,000.", "The list price of 9 Elm Way is $625,000 instead of $615,000.", "The list price of 9 Elm Way was raised from $615,000 to $625,000."]) {
    for (const other of ["The buyers offered $615,000.", "The seller's floor is $615,000.", "The lowest offer the sellers take is $615,000."]) {
      await movedIn([price, D(other)], [[price, now]]);
      assert.deepEqual(await over(`${other} The list price is $625,000 now.`), [[], [now]], `${now} ${other}`);
      // A draft that is wrong keeps the clear line.
      assert.deepEqual(await over("The list price is $615,000."), [["$625,000"], []], `${now} ${other}`);
    }
    await movedIn([price], [[price, now]]);
    assert.deepEqual(await over("We list the house at $615,000."), [["$625,000"], []], now);
  }
  const budget: Row = { section: "budget", tag: "Budget", statement: "The budget is $600,000." };
  await movedIn([budget, D("The condo on Fern Street is listed at $600,000.")], [[budget, "The budget is $650,000."]]);
  assert.deepEqual([await over("Your budget is $600,000."), await over("The condo on Fern Street is listed at $600,000.")], [[["$650,000"], []], [[], ["The budget is $650,000."]]]);
});

stillDay("ed4-1: the list beside Deliver names a note that gave one amount or day to two things and changed it for one of them", async () => {
  const D = (statement: string): Row => ({ section: "decisions", tag: "Decision", statement });
  const over = async (body: string) => {
    const id = tables.tasks[0].id;
    await toldOf(id, body);
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = body;
    const told = (await toldOf(id, body)).map((c: unknown[]) => c[1]);
    return [told, ((await va("getTask", { task_id: id })).draft.changed ?? []).map((c: Row) => c.statement)];
  };
  const credit = D("Offer terms: the buyers get a $10,000 credit for the roof and put down $10,000 in earnest money.");
  const less = "Offer terms: the buyers get a $7,500 credit for the roof and put down $10,000 in earnest money.";
  await movedIn([credit], [[credit, less]], "Write an email to Connie about the offer terms");
  assert.equal((await va("getTask", { task_id: tables.tasks[0].id })).task.changed_since.length, 1);
  // The mild line only. Nothing says that the draft is wrong.
  assert.deepEqual(await over("They ask for a $10,000 credit for the roof."), [[], [less]]);
  assert.deepEqual(await over("They ask for a credit for the roof."), [[], []]);
  const both: Row = { ...CHECKUP, statement: "The home inspection and the appraisal are both on Tuesday, January 5." };
  const apart = "The home inspection is on Friday, January 8, and the appraisal stays on Tuesday, January 5.";
  await movedIn([both], [[both, apart]]);
  assert.deepEqual(await over("The home inspection is on Tuesday, January 5."), [[], [apart]]);
  assert.deepEqual(await struckNotes(), []);
  // The same day said once instead of twice is no change.
  const twice: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5. Dale comes on Tuesday, January 5 at 9 AM." };
  await movedIn([twice], [[twice, "Dale comes for the home inspection on Tuesday, January 5 at 9 AM."]]);
  assert.deepEqual(await over("The home inspection is on Tuesday, January 5 at 9 AM."), [[], []]);
});

stillDay("ed4-2: an amount that stands for another thing is never called old in a list line, and without such a note the clear line stays", async () => {
  const D = (statement: string): Row => ({ section: "decisions", tag: "Decision", statement });
  const over = async (body: string) => {
    const id = tables.tasks[0].id;
    await toldOf(id, body);
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = body;
    const told = (await toldOf(id, body)).map((c: unknown[]) => c[1]);
    return [told, ((await va("getTask", { task_id: id })).draft.changed ?? []).map((c: Row) => c.statement)];
  };
  const [credit, now] = [D("The roof credit is $10,000."), "The roof credit is $7,500."];
  for (const [other, line] of [["The earnest money is $10,000.", "Earnest money: $10,000"], ["The earnest money is $10,000.", "Earnest money deposit: $10,000 due at signing"], ["The commission is $10,000.", "Commission: $10,000"]]) {
    await movedIn([credit, D(other)], [[credit, now]], "Write the counter offer");
    assert.deepEqual(await over(`Roof credit: $7,500\n${line}`), [[], [now]], line);
    // A draft that is wrong keeps its clear line, also beside a right one.
    for (const wrong of ["Roof credit: $10,000", "The roof credit is $10,000.", "The seller gives a $10,000 credit for the roof.", `${line}\nRoof credit: $10,000`, "Roof credit and commission: $10,000", "The earnest money is due Friday. The roof credit is now: $10,000", "Our commission is unchanged. You get for the roof: $10,000"])
      assert.deepEqual(await over(wrong), [["$7,500"], []], `${other} ${wrong}`);
    assert.deepEqual(await over("Roof credit: $7,500"), [[], []], line);
  }
  // Nothing else has the amount, or another note says it of the credit itself.
  for (const notes of [[credit], [credit, D("The earnest money is $12,000.")]]) {
    await movedIn(notes, [[credit, now]], "Write the counter offer");
    assert.deepEqual(await over("Roof credit: $10,000"), [["$7,500"], []]);
  }
  // The older sentence has no word for the figure, and the label is not what the other note speaks of.
  const plain = D("The seller gives $10,000 for the roof.");
  await movedIn([plain, D("The commission is $10,000.")], [[plain, "The seller gives $7,500 for the roof."]], "Write the counter offer");
  assert.deepEqual([(await over("Roof credit: $10,000"))[0], (await over("Commission: $10,000"))[0]], [["$7,500"], []]);
  // A price that another note gives to the loan as well.
  const price = D("14 Elm Court will be listed at $625,000.");
  await movedIn([price, D("The list price of the house is fair, and the loan payoff is $625,000.")], [[price, "14 Elm Court will be listed at $620,000."]], "Write the listing email");
  for (const wrong of ["Price: $625,000", "14 Elm Court, $625,000", "We list at $625,000."]) assert.deepEqual((await over(wrong))[0], ["$620,000"], wrong);
  assert.deepEqual((await over("Loan payoff: $625,000"))[0], []);
  // A draft written after the change has no mild line: the clear one is all the VA gets.
  await movedIn([credit, D("The commission is $10,000.")], [[credit, now]], "Write the counter offer");
  mock.timers.tick(60000);
  answer = { draft: "Roof credit: $10,000", gaps: [] };
  await redraft(tables.tasks[0].id);
  for (const wrong of ["Roof credit: $10,000", "The roof credit is $10,000."]) assert.deepEqual(await over(wrong), [["$7,500"], []], wrong);
  assert.deepEqual(await over("Roof credit: $7,500\nCommission: $10,000"), [[], []]);
});

stillDay("ed3-6: a draft the VA put right by hand is told again when the day or the price changes a second time", async () => {
  const [day, price]: Row[] = [{ ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." }, { section: "decisions", tag: "Decision", statement: "62 Quarry Lane will be listed at $615,000." }];
  const [day2, price2] = ["The home inspection is on Friday, January 8 at 2 PM.", "62 Quarry Lane will be listed at $619,000."];
  const [day3, price3] = ["The home inspection is on Tuesday, January 12 at 10 AM.", "62 Quarry Lane will be listed at $625,000."];
  await movedIn([day, price], [[day, day2], [price, price2]]);
  const id = tables.tasks[0].id;
  const over = async (body: string) => {
    await toldOf(id, body);
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = body;
    const { draft } = await va("getTask", { task_id: id });
    assert.ok(!("between" in (draft.changed?.[0] ?? {})));
    return [stillThere(body, draft.corrected_away).map((c) => c.now).sort(), (draft.changed ?? []).map((c: Row) => c.statement).sort()];
  };
  const right = "The home inspection is on Friday, January 8 at 2 PM. The home will be listed at $619,000.";
  assert.deepEqual((await over(right))[0], []);
  const fact = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
  await submit(await add(user, "Third call", "text_upload", [{ ...day, statement: day3, supersedes_id: fact(day2), change_type: "changed" }, { ...price, statement: price3, supersedes_id: fact(price2), change_type: "changed" }]));
  const [strong, mild] = await over(right);
  assert.ok(mild.includes(day3) || strong.includes("Tuesday, January 12"));
  assert.ok(mild.includes(price3) || strong.includes("$625,000"));
  // Put right again, and nothing of the older ones is left: no clear line. The older ones of the first change still have theirs.
  assert.deepEqual((await over("The home inspection is on Tuesday, January 12 at 10 AM. The home will be listed at $625,000."))[0], []);
  assert.deepEqual((await over("The home inspection is on Tuesday, January 5 at 9 AM. The home will be listed at $615,000."))[0], ["$625,000", "Tuesday, January 12"]);
});

stillDay("re3-4: a promise to meet the roofer keeps its day when the home inspection moves, and one to meet the inspector does not", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const W = (statement: string): Row => ({ section: "next_steps", tag: "User", statement });
  const trades = ["Diane will meet the roofer for the inspection on Tuesday, January 5.", "Diane will let the plumber in for the inspection on Tuesday, January 5.", "Diane will meet the electrician at the house for the inspection on Tuesday, January 5."].map(W);
  const own = ["Diane will meet the inspector for the inspection on Tuesday, January 5.", "Diane will be at the home inspection on Tuesday, January 5."].map(W);
  const day = (n: Row) => n.statement.replace("Tuesday, January 5", "~Tuesday, January 5~Friday, January 8 at 2 PM");
  await movedIn([check, ...trades, ...own], [[check, "The home inspection is on Friday, January 8 at 2 PM."]]);
  assert.deepEqual((await struckNotes()).sort(), own.map(day).sort());
  // A change of the roof inspection is one of the roofer.
  const roof: Row = { ...CHECKUP, statement: "The roof inspection is on Tuesday, January 5 at 9 AM." };
  const meets = W("Diane will meet the roofer for the roof inspection on Tuesday, January 5.");
  await movedIn([roof, meets], [[roof, "The roof inspection is on Friday, January 8 at 2 PM."]]);
  assert.deepEqual(await struckNotes(), [day(meets)]);
});

stillDay("re3-4: a trade that is only named beside the inspection does not keep the older day in a promise about the inspection itself", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const W = (statement: string): Row => ({ section: "next_steps", tag: "User", statement });
  const day = (n: Row) => n.statement.replace("Tuesday, January 5", "~Tuesday, January 5~Friday, January 8 at 2 PM");
  const moved = ["Diane will meet Connie and her contractor at the home inspection on Tuesday, January 5.", "Diane will let Connie know that the home inspection is on Tuesday, January 5, and that the contractor comes along.", "Diane will be home for the home inspection on Tuesday, January 5 and pay the contractor.", "Diane will meet Connie at the home inspection on Tuesday, January 5 and bring the contractor's bid.", "Diane will be there with the roofer's report for the home inspection on Tuesday, January 5.", "Diane will meet the contractor at the inspection on Tuesday, January 5.", "Diane will let the contractor know that the inspection is on Tuesday, January 5."].map(W);
  const kept = ["Diane will meet the roofers for the inspection on Tuesday, January 5.", "Diane will let the handyman in for the inspection on Tuesday, January 5.", "Diane will be home for the plumber for the inspection on Tuesday, January 5."].map(W);
  await movedIn([check, ...moved, ...kept], [[check, "The home inspection is on Friday, January 8 at 2 PM."]]);
  assert.deepEqual((await struckNotes()).sort(), moved.map(day).sort());
});

stillDay("re4-3: a promise to meet a trade for a visit it names moves with that very visit, and any other keeps its day", async () => {
  const W = (statement: string): Row => ({ section: "next_steps", tag: "User", statement });
  const day = (n: Row) => n.statement.replace("Tuesday, January 5", "~Tuesday, January 5~Friday, January 8 at 2 PM");
  const moves = async (thing: string, own: string[], kept: string[]) => {
    const visit: Row = { ...CHECKUP, statement: `${thing} is on Tuesday, January 5 at 9 AM.` };
    const [moved, stay] = [own, kept].map((all) => all.map((x) => W(`Diane will ${x} on Tuesday, January 5.`)));
    await movedIn([visit, ...moved, ...stay], [[visit, `${thing} is on Friday, January 8 at 2 PM.`]]);
    assert.deepEqual((await struckNotes()).sort(), moved.map(day).sort(), thing);
  };
  await moves("The final walkthrough", ["meet the contractor for the final walkthrough"], ["let the plumber in", "meet the contractor for the inspection"]);
  await moves("The repair visit", ["meet the contractor for the repair visit"], ["let the plumber in"]);
  await moves("The furnace repair", ["meet the plumber for the furnace repair"], ["meet the roofer for the roof repair", "let the plumber in"]);
  await moves("The home inspection", [], ["meet the roofer for the inspection", "meet the roofer for inspection", "meet the roofer for this inspection", "meet the roofer for our inspection", "meet the roofer for an estimate and inspection", "meet the roofer for the roof inspection", "meet the plumber for the sewer inspection", "let the plumber in", "let the plumber into the house", "meet the roofer at the house"]);
});

stillDay("ed2-2 re-7: a draft that still names the older day is never without a line over it", async () => {
  const O: Row = { section: "timeline", tag: "Milestone", statement: "The home inspection at 62 Quarry Lane is on Tuesday, January 5 at 9 AM." };
  const W = (statement: string): Row => ({ section: "next_steps", tag: "User", statement, follow_up_date: "2027-01-05" });
  const [older, newer] = ["The home inspection is on Tuesday, January 5 at 9 AM.", "The home inspection is on Friday, January 8."];
  /** The days told as older, and the notes listed as changed since the draft. */
  const over = async (body: string) => {
    const id = tables.tasks[0].id;
    const told = (await toldOf(id, body)).map((c: unknown[]) => c[0]);
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = body;
    return [told, ((await va("getTask", { task_id: id })).draft.changed ?? []).map((c: Row) => c.statement)];
  };
  const H = "The home inspection at 62 Quarry Lane ";
  for (const now of ["moves from Tuesday, January 5 to Friday, January 8 at 2 PM.", "was changed from Tuesday, January 5 to Friday, January 8 at 2 PM.", "has been pushed back from Tuesday, January 5 at 9 AM to Friday, January 8 at 2 PM.", "is on Friday, January 8 at 2 PM, not Tuesday, January 5.", "is not on Tuesday, January 5 but on Friday, January 8 at 2 PM."]) {
    await movedIn([O], [[O, H + now]]);
    assert.deepEqual([await over(older), await over(newer)], [[["Tuesday, January 5"], []], [[], []]], now);
  }
  // Where it cannot be told, the note itself is there and says nothing of the draft.
  for (const now of ["is off for Tuesday, January 5 and will be on Friday, January 8.", "is on Tuesday, January 5 at 2 PM."]) {
    await movedIn([O], [[O, H + now]]);
    assert.deepEqual(await over(older), [[], [H + now]], now);
    assert.deepEqual(await over(now.includes("2 PM") ? "The home inspection is on Tuesday, January 5 at 2 PM." : newer), [[], []], now);
  }
  const now = H + "is on Friday, January 8 at 2 PM.";
  for (const [other, told] of [
    [W("Philip will meet Dale at the home inspection on Tuesday, January 5."), true],
    [{ section: "questions", tag: null, statement: "Is the home inspection on Tuesday, January 5 or Friday, January 8?" }, true],
    [W("Philip will call Dale about the home inspection on Tuesday, January 5."), false],
  ] as [Row, boolean][]) {
    await movedIn([O, other], [[O, now]]);
    assert.deepEqual(await over(older), told ? [["Tuesday, January 5"], []] : [[], [now]], other.statement);
    assert.deepEqual(await over(newer), [[], []], other.statement);
  }
});

stillDay("ed2-4: the draft is told of the older price where the newer note names it too", async () => {
  const P: Row = { section: "decisions", tag: "Decision", statement: "62 Quarry Lane will be listed at $615,000." };
  for (const end of [".", " instead of $615,000, after Connie looked at the new sales.", ", not $615,000."]) {
    await movedIn([P], [[P, `62 Quarry Lane will be listed at $619,000${end}`]]);
    const id = tables.tasks[0].id;
    (tables.task_drafts.find((d) => d.task_id === id) as Row).body = "The home will be listed at $615,000.";
    assert.deepEqual((await toldOf(id, "The home will be listed at $615,000.")).map((c: unknown[]) => c[1]), ["$619,000"], end);
    assert.deepEqual(await toldOf(id, `The home will be listed at $619,000${end}`), [], end);
  }
});

stillDay("re-4: the day of a reason belongs to what the reason speaks of", async () => {
  const other = (statement: string): Row => ({ section: "timeline", tag: "Milestone", statement });
  const now = "The home inspection is on Friday, January 8 at 2 PM.";
  for (const [note, right] of [
    ["The photo session is on Monday, January 4, since Connie travels Tuesday, January 5.", "Connie travels on Tuesday, January 5."],
    ["The photo session is on Monday, January 4, because Connie has surgery on Tuesday, January 5.", "Connie has surgery on Tuesday, January 5."],
    ["The deep clean is on Monday, January 4, because the painters come on Tuesday, January 5.", "The painters come on Tuesday, January 5."],
    ["The deep clean is on Monday, January 4, because Connie is away on Tuesday, January 5.", "Connie is away on Tuesday, January 5."],
  ]) {
    const told = await movedIn([CHECKUP, other(note)], [[CHECKUP, now]]);
    assert.deepEqual(await told(right), [], note);
  }
  // Of what moved itself, and has its older day in the reason.
  const movers = other("The movers come on Sunday, January 31.");
  const lease = await movedIn([movers], [[movers, "The movers come on Thursday, January 28, because the lease ends January 31."]]);
  assert.deepEqual(await lease("Your lease ends January 31."), []);
  // A day the reason gives to another thing, also with a word such as "not" in it.
  for (const [why, right] of [
    ["the stager is booked for Tuesday, January 5", "The stager comes on Tuesday, January 5."],
    ["the photographer is busy with the photos on Tuesday, January 5", "The photos are on Tuesday, January 5."],
    ["the painters are not done until Tuesday, January 5", "The painters are done on Tuesday, January 5."],
    ["the house is not empty before Tuesday, January 5", "The house is empty on Tuesday, January 5."],
    ["Connie does not get the keys until Tuesday, January 5", "You get the keys on Tuesday, January 5."],
    ["the lender could not move the appraisal from Tuesday, January 5", "The appraisal is on Tuesday, January 5."],
  ]) {
    const note = `The home inspection is on Friday, January 8 at 2 PM because ${why}.`;
    const told = await movedIn([CHECKUP], [[CHECKUP, note]]);
    assert.deepEqual(await told(right), [], note);
    // The older day is not without a line: the note itself stands there.
    (tables.task_drafts.find((d) => d.task_id === tables.tasks[0].id) as Row).body = "The home inspection is on Tuesday, January 5 at 9 AM.";
    assert.deepEqual((await va("getTask", { task_id: tables.tasks[0].id })).draft.changed.map((c: Row) => c.statement), [note]);
  }
  for (const why of ["because Dale cannot make Tuesday, January 5", "since Dale is away on Tuesday, January 5", "because Tuesday, January 5 does not work for Dale"]) {
    const told = await movedIn([CHECKUP], [[CHECKUP, `The home inspection is on Friday, January 8 at 2 PM, ${why}.`]]);
    assert.deepEqual(await told("The home inspection is on Tuesday, January 5 at 9 AM."), [["Tuesday, January 5", "Friday, January 8"]], why);
  }
});

stillDay("ed2-11: a promise moved by hand has one day where the hour stood in front of the older one", async () => {
  for (const [when, struck] of [["noon on Tuesday, December 29", "noon on Tuesday, December 29"], ["5 PM on Tuesday, December 29", "5 PM on Tuesday, December 29"], ["Tuesday, December 29 at noon", "Tuesday, December 29 at noon"], ["Tuesday, December 29", "Tuesday, December 29"]]) {
    clean();
    await submit(await add(user, "Call", "text_upload", [{ ...PLUMBERS, statement: `Diane will send Connie the tax bill by ${when}.`, follow_up_date: "2026-12-29", suggested_task: { title: "Send the tax bill", description: "The tax bill of the house.", category: "Email draft" } }]));
    await user("updateTask", { task_id: tables.tasks[0].id, needed_by: "2027-01-06" });
    assert.deepEqual(await struckNotes(), [`Diane will send Connie the tax bill by ~${struck}~Wednesday, January 6.`], when);
  }
});

stillDay("ed2-5: the price a note gives another house is right in a draft about that house", async () => {
  const say = (section: string, statement: string): Row => ({ section, tag: "Decision", statement });
  const [bend, fern] = [say("decisions", "The list price of 418 Larkspur Bend is $629,000."), say("decisions", "The list price of 12 Fern Street is $629,000.")];
  const over = async (notes: Row[], body: string, now = "The list price of 418 Larkspur Bend is $625,000.") => {
    await movedIn(notes, [[notes[0], now]], "Write the email about the $629,000 list price");
    return (await toldOf(tables.tasks[0].id, body)).length;
  };
  for (const body of ["List price of 12 Fern Street: $629,000.", "The list price of 12 Fern Street is $629,000.", "We ask $629,000 for 12 Fern Street."]) assert.deepEqual([await over([bend, fern], body), await over([bend], "The list price is $629,000. " + body)], [0, 1], body);
  for (const body of ["List price of 418 Larkspur Bend: $629,000.", "The list price is $629,000.", "The Larkspur home near 12 Fern Street lists at $629,000.", "12 Fern Street and 418 Larkspur Bend list at $629,000.", "We ask $629,000 for 7 Oak Street."]) assert.equal(await over([bend, fern], body), 1, body);
  // A note that names no house may speak of this very one.
  const plain = say("decisions", "The list price is $629,000.");
  assert.equal(await over([plain, fern], "We ask $629,000 for 12 Fern Street.", "The list price is $625,000."), 1);
});

stillDay("ed2-3: one day for one inspection, also where the newer note names the day it moved from", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection at 62 Quarry Lane is on Tuesday, January 5 at 9 AM." };
  const be: Row = { section: "next_steps", tag: "User", statement: "Diane will be at 62 Quarry Lane for the home inspection on Tuesday, January 5 at 9 AM." };
  const forms: Row = { ...be, statement: "Diane will send Connie the forms by Tuesday, January 5." };
  const [dale, grace] = ["Dale Voss is the home inspector and will inspect 62 Quarry Lane on Tuesday, January 5 at 9 AM.", "Grace Lee is the appraiser and will appraise 62 Quarry Lane on Tuesday, January 5 at 9 AM."].map(visitor);
  const day = (s: string, now: string) => s.replace(/Tuesday, January 5 at 9 AM/, (was) => `~${was}~${now}`);
  for (const [now, when] of [["is moved from Tuesday, January 5 to Friday, January 8 at 2 PM.", "Friday, January 8 at 2 PM"], ["is on Friday, January 8 at 2 PM instead of Tuesday, January 5.", "Friday, January 8 at 2 PM"], ["is on Friday, January 8 at 2 PM.", "Friday, January 8 at 2 PM"]]) {
    await movedIn([check, be, forms, dale, grace], [[check, `The home inspection at 62 Quarry Lane ${now}`]]);
    assert.deepEqual((await struckNotes()).sort(), [be, dale].map((n) => day(n.statement, when)).sort(), now);
  }
  // Whoever is let in comes on the day of the photos. A dinner on that day stays, and so does the photographer of another day.
  const shoot: Row = { ...SHOOT, statement: "The photo session at 62 Quarry Lane is on Wednesday, December 30 at 11 AM." };
  const lets = "Diane will let the photographer in at 62 Quarry Lane on Wednesday, December 30 at 11 AM.";
  const more = ["Diane will have dinner with Connie on Wednesday, December 30.", "Diane will let the plumber in on Wednesday, December 30 at 11 AM.", "Diane will let the photographer in at 9 Elm Court on Wednesday, December 30."];
  await movedIn([shoot, ...[lets, ...more].map((statement) => ({ ...be, statement }))], [[shoot, "The photo session at 62 Quarry Lane is on Saturday, January 2 at 11 AM instead of Wednesday, December 30."]]);
  assert.deepEqual(await struckNotes(), ["Diane will let the photographer in at 62 Quarry Lane on ~Wednesday, December 30 at 11 AM~Saturday, January 2 at 11 AM."]);
});

stillDay("re-1 ed2-1: words behind the day, another person and another company say that it is another visit", async () => {
  const [D, F] = ["Tuesday, January 5", "Friday, January 8 at 2 PM"];
  const check: Row = { ...CHECKUP, statement: `The home inspection is on ${D}.` };
  const now = `The home inspection is on ${F}.`;
  const day = (s: string) => s.replace(D, `~${D}~${F}`);
  const run = async (was: string, is: string, same: string[], others: string[]) => {
    const note = { ...check, statement: was };
    await movedIn([note, ...[...same, ...others].map(visitor)], [[note, is]]);
    assert.deepEqual((await struckNotes()).sort(), same.map(day).sort(), is);
    const { token } = await va("createShareLink", { project_id: PROJECT });
    const shared = ((await va("shareView", { token })) as Row).facts.map((f: Row) => f.statement);
    for (const n of others) assert.ok(shared.includes(n), n);
  };
  await run(check.statement, now, [`Dale Voss will inspect the house on ${D}.`, `Walt Dyer of Evergreen Home Inspections will inspect the house on ${D}.`], [
    ...[", only the well", " for the bank", " for the insurance company", " to quote the paint", " and give a price for the paint"].map((why) => `Tom Reed will inspect the house on ${D}${why}.`),
    ...["Tom Reed from Well Water Testing", "Tom Reed of Sound Stucco", "Tom Reed, Sound Stucco,", "Tom Reed with Sound Stucco"].map((who) => `${who} will inspect the house on ${D}.`),
  ]);
  const luis = [`Luis Ortega will inspect the house on ${D}.`, `Luis Ortega will do the inspection on ${D}.`];
  for (const [was, is] of [["The home inspection with Dale Voss is on", "The home inspection with Dale Voss is on"], ["The home inspection is on", "The home inspection with Dale is on"], ["Dale Voss will do the home inspection on", "Dale Voss will do the home inspection on"]]) await run(`${was} ${D}.`, `${is} ${F}.`, [`Dale Voss will inspect the house on ${D}.`], luis);
  // Whose home it is and who opens the door are not the one who comes.
  for (const who of ["Connie's home inspection is on", "Connie will be home for the home inspection on"]) await run(`${who} ${D}.`, `${who} ${F}.`, [`Dale Voss will inspect the house on ${D}.`], []);
});

stillDay("ed2-3: what moved twice has its last day everywhere, also where the note in between names the day it left", async () => {
  const [D, F, G] = ["Tuesday, January 5", "Friday, January 8", "Tuesday, January 12"];
  const H = "The home inspection is ";
  const check: Row = { ...CHECKUP, statement: `${H}on ${D} at 9 AM.` };
  const dale = visitor(`Dale Voss will do the home inspection on ${F} at 2 PM.`);
  const be: Row = { section: "next_steps", tag: "User", statement: `Diane will be at the home inspection on ${F} at 2 PM.` };
  for (const first of [`moved from ${D} to ${F} at 2 PM.`, `on ${F} at 2 PM instead of ${D}.`, `postponed to ${F} at 2 PM from ${D}.`, `on ${F} at 2 PM.`]) for (const then of [`on ${G} at 2 PM.`, `moved from ${F} to ${G} at 2 PM.`]) {
    clean();
    const next = async (title: string, was: string, statement: string) => submit(await add(user, title, "text_upload", [{ ...check, statement, supersedes_id: (tables.facts.find((f) => f.statement === was) as Row).id, change_type: "changed" }]));
    await submit(await add(user, "First call", "text_upload", [check]));
    await next("Second call", check.statement, H + first);
    await submit(await add(user, "Third call", "text_upload", [dale, be]));
    const ticket = await user("createTask", { project_id: PROJECT, title: "Write an email about the home inspection", description: `Say that the home inspection is on ${F} at 2 PM.` });
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await next("Fourth call", H + first, H + then);
    assert.deepEqual((await struckNotes()).sort(), [be, dale].map((n) => n.statement.replace(`${F} at 2 PM`, (was: string) => `~${was}~${G} at 2 PM`)).sort(), first + then);
    assert.deepEqual(await toldOf(ticket.id, `${H}on ${F} at 2 PM.`), [[F, G, true]], first + then);
    assert.deepEqual(await toldOf(ticket.id, `${H}on ${G} at 2 PM.`), []);
  }
  // The other ways to say which day it left.
  for (const now of [`postponed to ${F} at 2 PM from ${D}.`, `moved from 9 AM on ${D} to ${F} at 2 PM.`]) {
    await movedIn([check, visitor(`Dale Voss will do the home inspection on ${D} at 9 AM.`)], [[check, H + now]]);
    assert.deepEqual(await struckNotes(), [`Dale Voss will do the home inspection on ~${D} at 9 AM~${F} at 2 PM.`], now);
  }
});

stillDay("ed2-2 re-7 re-1: an hour with its minutes is one hour, and 9 AM is not 9 PM", async () => {
  const D = "Tuesday, January 5";
  // Only the hour changed: a draft with the older one is never without a line.
  for (const [was, now, draft] of [["9 AM", "2 PM", "9:00 AM"], ["9:00 AM", "2:00 PM", "9 AM"], ["9:00 AM", "9:30 AM", "9:00 AM"], ["9 AM", "9 PM", "9 AM"], ["noon", "2 PM", "12 PM"]]) {
    const check: Row = { ...CHECKUP, statement: `The home inspection is on ${D} at ${was}.` };
    const next = `The home inspection is on ${D} at ${now}.`;
    await movedIn([check], [[check, next]]);
    const row = tables.task_drafts.find((d) => d.task_id === tables.tasks[0].id) as Row;
    const over = async (hour: string) => { row.body = `The home inspection is on ${D} at ${hour}.`; return ((await va("getTask", { task_id: tables.tasks[0].id })).draft.changed ?? []).map((c: Row) => c.statement); };
    assert.deepEqual([await over(draft), await over(now)], [[next], []], `${was} ${now}`);
  }
  // Another hour of that day is another visit, also on the shared page.
  const check: Row = { ...CHECKUP, statement: `The home inspection is on ${D} at 9:00 AM.` };
  const others = ["at 1:00 PM", "at 9:30 AM", "at 9 PM"].map((hour) => visitor(`Luis Ortega will inspect the house on ${D} ${hour}.`));
  await movedIn([check, ...others, visitor(`Dale Voss will inspect the house on ${D} at 9 AM.`)], [[check, "The home inspection is on Friday, January 8 at 2:00 PM."]]);
  assert.deepEqual(await struckNotes(), [`Dale Voss will inspect the house on ~${D} at 9 AM~Friday, January 8 at 2:00 PM.`]);
  const { token } = await va("createShareLink", { project_id: PROJECT });
  const shared = ((await va("shareView", { token })) as Row).facts.map((f: Row) => f.statement);
  for (const n of others) assert.ok(shared.includes(n.statement), n.statement);
});

stillDay("also-p6: what comes up leaves out a note about a person whose day moved, and a promise names the new day of another thing", async () => {
  const check: Row = { ...CHECKUP, statement: "The home inspection is on Tuesday, December 29 at 10 AM.", follow_up_date: "2026-12-29" };
  const RULE: Row = { section: "people", tag: "Vendor", statement: "Dale Voss will do the home inspection on Tuesday, December 29 at 10 AM.", follow_up_date: "2026-12-29" };
  const GRACE: Row = { ...RULE, statement: "Grace Lee will do the appraisal on Tuesday, December 29 at 1 PM." };
  const KEYS: Row = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will bring the keys for the home inspection on Tuesday, December 29 at 10 AM, and call Dale by Monday, December 28.", follow_up_date: "2026-12-28" };
  const HOME: Row = { section: "next_steps", tag: "Client", subject: "Connie", statement: "Connie will be home for the home inspection on Tuesday, December 29.", follow_up_date: "2026-12-29" };
  const now = "The home inspection is on Thursday, December 31 at 2 PM.";
  await movedIn([check, RULE, GRACE, KEYS, HOME], [[check, now]]);
  (tables.facts.find((f) => f.statement === now) as Row).follow_up_date = "2026-12-31";
  const all = [now, GRACE.statement, KEYS.statement.replace("Tuesday, December 29 at 10 AM", "Thursday, December 31 at 2 PM")].sort();
  assert.deepEqual((await herCard()).coming.map((c: Row) => c.text).sort(), all);
  assert.deepEqual((await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => i.title).sort(), all);
});

/** What comes up on home and on the VA's Today, day by day, after the thing of the first note got another day. */
async function comesUp(thing: Row, now: string, day: string, promise: Row, hand?: (id: string) => Promise<unknown>) {
  await movedIn([thing, promise], [[thing, now]]);
  (tables.facts.find((f) => f.statement === now) as Row).follow_up_date = day;
  await hand?.((tables.facts.find((f) => f.statement === promise.statement) as Row).id);
  const hers = (await herCard()).coming.filter((c: Row) => c.text !== now).map((c: Row) => `${c.day} ${c.text}`);
  const vas = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note" && i.title !== now).map((i: Row) => `${i.when} ${i.title}`);
  return [hers, vas];
}
const MONDAYS: Row = { section: "timeline", tag: "Milestone", statement: "The home inspection is on Monday, December 28 at 10 AM.", follow_up_date: "2026-12-28" };
const HER_WORD: Row = { section: "next_steps", tag: "User", subject: "Diane", statement: "" };
stillDay("rf-2: a promise with two days comes up under a day that its sentence still names", async () => {
  const [far, soon] = ["The home inspection is on Thursday, January 7 at 2 PM.", "The home inspection is on Sunday, December 27 at 2 PM."];
  const statement = "Diane will attend the home inspection on Monday, December 28 at 10 AM, and meet the painter on Wednesday, December 30.";
  const says = (day: string) => statement.replace("Monday, December 28 at 10 AM", day);
  // With no day of its own, and with the older one as its follow-up date.
  for (const follow_up_date of [null, "2026-12-28"]) {
    assert.deepEqual(await comesUp(MONDAYS, far, "2027-01-07", { ...HER_WORD, statement, follow_up_date }), [[`2026-12-30 ${says("Thursday, January 7 at 2 PM")}`], [`Wed, Dec 30 ${says("Thursday, January 7 at 2 PM")}`]]);
    assert.deepEqual(await comesUp(MONDAYS, soon, "2026-12-27", { ...HER_WORD, statement, follow_up_date }), [[`2026-12-27 ${says("Sunday, December 27 at 2 PM")}`], [`Sun, Dec 27 ${says("Sunday, December 27 at 2 PM")}`]]);
  }
  // A follow-up date of its own stays.
  const [[hers]] = await comesUp(MONDAYS, far, "2027-01-07", { ...HER_WORD, statement, follow_up_date: "2026-12-30" });
  assert.ok(hers.startsWith("2026-12-30 "), hers);
});
stillDay("rf-2: a promise whose follow-up date moved with its thing stays on the list, also where its words name no one day", async () => {
  const A = "Monday, December 28 at 10 AM";
  const [B, C] = ["Thursday, December 31 at 2 PM", "Thursday, January 7 at 2 PM"];
  const up = (day: string, statement: string, follow_up_date: string | null) => comesUp(MONDAYS, `The home inspection is on ${day}.`, day === B ? "2026-12-31" : "2027-01-07", { ...HER_WORD, statement }, async (id) => void ((tables.facts.find((f) => f.id === id) as Row).follow_up_date = follow_up_date));
  for (const says of [
    (day: string) => `Diane will call Connie after the home inspection on ${day} and before the closing on Tuesday, January 5.`,
    (day: string) => `Diane will change the lockbox code for the home inspection on ${day} and for the photos on Wednesday, December 30.`,
    (day: string) => `Diane will order the radon test for the home inspection on ${day}, not the week of January 11.`,
    (day: string) => `Diane will ask Dale whether the radon kit can come to the home inspection on ${day}.`,
  ]) {
    assert.deepEqual(await up(B, says(A), "2026-12-28"), [[`2026-12-31 ${says(B)}`], [`Thu, Dec 31 ${says(B)}`]], says(A));
    // Out of the week it waits, and without a follow-up date nobody gave it a day.
    assert.deepEqual(await up(C, says(A), "2026-12-28"), [[], []], says(A));
    assert.deepEqual(await up(B, says(A), null), [[], []], says(A));
  }
  // The follow-up date of another thing in the sentence stays.
  const both = (day: string) => `Diane will call Connie after the home inspection on ${day} and before the closing on Saturday, January 2.`;
  assert.deepEqual((await up(B, both(A), "2027-01-02"))[0], [`2027-01-02 ${both(B)}`]);
});
stillDay("re-5: an appointment whose only day moved leaves the list, and a promise of work goes with the thing", async () => {
  const now = "The home inspection is on Thursday, December 31 at 2 PM.";
  for (const follow_up_date of [null, "2026-12-28"]) {
    for (const statement of ["Diane will meet Dale at the house for the home inspection on Monday, December 28 at 10 AM.", "Diane will be home for the home inspection on Monday, December 28 at 10 AM."]) assert.deepEqual(await comesUp(MONDAYS, now, "2026-12-31", { ...HER_WORD, statement, follow_up_date }), [[], []], statement);
    // Nothing else would say that the keys are due.
    const keys = "Diane will bring the keys for the home inspection on Thursday, December 31 at 2 PM.";
    assert.deepEqual(await comesUp(MONDAYS, now, "2026-12-31", { ...HER_WORD, statement: keys.replace("Thursday, December 31 at 2 PM", "Monday, December 28 at 10 AM"), follow_up_date }), [[`2026-12-31 ${keys}`], [`Thu, Dec 31 ${keys}`]]);
  }
  // Another inspection, and only another hour on the same day: the appointment stays.
  const meets = "Diane will meet Dale for the home inspection on Monday, December 28 at 10 AM.";
  assert.deepEqual((await comesUp({ ...MONDAYS, statement: "The septic inspection is on Monday, December 28 at 10 AM." }, "The septic inspection is on Thursday, December 31 at 2 PM.", "2026-12-31", { ...HER_WORD, statement: meets, follow_up_date: "2026-12-28" }))[0], [`2026-12-28 ${meets}`]);
  assert.deepEqual((await comesUp(MONDAYS, "The home inspection is on Monday, December 28 at 2 PM.", "2026-12-28", { ...HER_WORD, statement: meets, follow_up_date: "2026-12-28" }))[0].map((x: string) => x.slice(0, 10)), ["2026-12-28"]);
});
stillDay("re-5: an appointment leaves the list with the day of its thing, whatever its suggested request is about", async () => {
  const [A, B] = ["Monday, December 28 at 10 AM", "Thursday, December 31 at 2 PM"];
  const suggest = (title: string) => async (id: string) => void tables.tasks.push({ id: randomUUID(), project_id: PROJECT, agent_id: USER.id, title, description: "Have it ready.", status: "suggested", category: "Research", origin_fact_id: id, origin_event_id: tables.events[0].id, created_at: new Date(clock).toISOString() });
  for (const title of ["Prepare the seller disclosure packet", "Prepare questions for the home inspection"]) {
    for (const statement of [`Diane will meet Dale at the house for the home inspection on ${A}.`, `Diane will come by the house for the home inspection on ${A}.`]) {
      assert.deepEqual(await comesUp(MONDAYS, `The home inspection is on ${B}.`, "2026-12-31", { ...HER_WORD, statement, follow_up_date: "2026-12-28" }, suggest(title)), [[], []], `${title}: ${statement}`);
      // Deal status and the User's page strike the older day.
      for (const who of [va, user]) assert.deepEqual((await who("getProject", { project_id: PROJECT })).facts.find((f: Row) => f.statement === statement).statement_parts.filter((p: Row) => p.now).map((p: Row) => [p.text, p.now]), [[A, B]]);
    }
    const keys = (day: string) => `Diane will bring the keys for the home inspection on ${day}.`;
    assert.deepEqual((await comesUp(MONDAYS, `The home inspection is on ${B}.`, "2026-12-31", { ...HER_WORD, statement: keys(A), follow_up_date: "2026-12-28" }, suggest(title)))[0], [`2026-12-31 ${keys(B)}`]);
  }
  // Another inspection moves nothing here.
  const meets = `Diane will meet Dale for the home inspection on ${A}.`;
  assert.deepEqual((await comesUp({ ...MONDAYS, statement: `The septic inspection is on ${A}.` }, `The septic inspection is on ${B}.`, "2026-12-31", { ...HER_WORD, statement: meets, follow_up_date: "2026-12-28" }, suggest("Prepare the seller disclosure packet")))[0], [`2026-12-28 ${meets}`]);
});

stillDay("rf3-1: an inspection that moved within the week stands under its new day on home and on Today, also when its note names both days", async () => {
  const [A, B] = ["Monday, December 28", "Thursday, December 31 at 2 PM"];
  for (const now of [`The home inspection moved from ${A} to ${B}.`, `The home inspection is on ${B} instead of ${A}.`, `The home inspection is no longer on ${A}, it is on ${B}.`]) {
    for (const promise of ["Diane will meet Dale for the home inspection on Monday, December 28 at 10 AM.", "Diane will be home for the home inspection on Monday, December 28 at 10 AM."]) {
      await movedIn([MONDAYS, { ...HER_WORD, statement: promise, follow_up_date: "2026-12-28" }], [[MONDAYS, now]]);
      const hers = (await herCard()).coming.map((c: Row) => `${c.day} ${c.text}`);
      const vas = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => `${i.when} ${i.title}`);
      if (/no longer/.test(now)) assert.equal(hers.length, 1, now);
      else assert.deepEqual([hers, vas], [[`2026-12-31 ${now}`], [`Thu, Dec 31 ${now}`]], now);
    }
  }
});

stillDay("rf3-1: an inspection that moved is on a list whatever else its note says, and a move that is only on its way is under no new day", async () => {
  const [A, B] = ["Monday, December 28", "Thursday, December 31 at 2 PM"];
  const promise: Row = { ...HER_WORD, statement: `Diane will meet Dale for the home inspection on ${A} at 10 AM.`, follow_up_date: "2026-12-28" };
  const lists = async (now: string) => {
    await movedIn([MONDAYS, promise], [[MONDAYS, now]]);
    return [(await herCard()).coming.map((c: Row) => `${c.day} ${c.text}`), (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => `${i.when} ${i.title}`)];
  };
  for (const now of [`The home inspection was postponed from ${A} to ${B} because Dale asked for it.`, `The home inspection moved from ${A} to ${B}, as Dale wanted.`, `The home inspection moved from ${A} to ${B}, and Dale should bring the keys.`]) {
    const [hers, vas] = await lists(now);
    assert.deepEqual([hers.map((x: string) => x.slice(0, 27)), vas.map((x: string) => x.slice(0, 28))], [["2026-12-31 Diane will meet "], ["Thu, Dec 31 Diane will meet "]], now);
  }
  assert.deepEqual(await lists(`Ruth will get the home inspection moved from ${A} to ${B}.`), [[], []]);
});

stillDay("rf3-1: a move that is only recommended or possible strikes no day on the client's page, and the appointment keeps its own", async () => {
  const [A, B] = ["Monday, December 28", "Thursday, December 31 at 2 PM"];
  const promise: Row = { ...HER_WORD, statement: `Diane will meet Dale for the home inspection on ${A} at 10 AM.`, follow_up_date: "2026-12-28" };
  const struck = async (now: string) => {
    await movedIn([MONDAYS, promise], [[MONDAYS, now]]);
    const note = (await user("getProject", { project_id: PROJECT })).facts.find((f: Row) => f.statement === promise.statement);
    return [!!note.statement_parts, (await herCard()).coming.some((c: Row) => c.text === promise.statement && c.day === "2026-12-28")];
  };
  for (const now of [`The lender recommends that the home inspection be moved from ${A} to ${B}.`, `The home inspection may be moved from ${A} to ${B}.`, `Dale asked for the home inspection to be moved from ${A} to ${B}.`]) assert.deepEqual(await struck(now), [false, true], now);
  for (const now of [`The home inspection had to be moved from ${A} to ${B}.`, `Since Dale cannot make it the home inspection moved from ${A} to ${B}.`, `Dale asked for a new day, and the home inspection moved from ${A} to ${B}.`]) assert.deepEqual(await struck(now), [true, false], now);
});

stillDay("re4-2: a note that says why somebody could not come and moved the inspection strikes the older day, and a move that is still open does not", async () => {
  const [A, B] = ["Monday, December 28", "Thursday, December 31 at 2 PM"];
  const promise: Row = { ...HER_WORD, statement: `Diane will meet Dale for the home inspection on ${A} at 10 AM.`, follow_up_date: "2026-12-28" };
  const reads = async (now: string) => {
    await movedIn([MONDAYS, promise], [[MONDAYS, now]]);
    const { token } = await va("createShareLink", { project_id: PROJECT });
    const shared = (await as(USER)("shareView", { token })).facts.map((f: Row) => f.statement).find((s: string) => s.startsWith("Diane will meet"));
    return [shared.replace("Diane will meet Dale for the home inspection on ", ""), (await herCard()).coming.some((c: Row) => c.day === "2026-12-28")];
  };
  for (const now of [`Dale cannot come on Monday and moved the home inspection to ${B}.`, `Dale could not get there on Monday and moved the home inspection to ${B}.`, `The sellers can't be out on Monday and rescheduled the home inspection to ${B}.`, `Connie wanted a later day and moved the home inspection to ${B}.`, `Connie needs to be at work and pushed the home inspection to ${B}.`, `Dale cannot come that day and moved the home inspection to ${B}, and the sellers agreed.`]) assert.deepEqual(await reads(now), [`${B}.`, false], now);
  const open = [`Dale cannot come and wants to move the home inspection to ${B}.`, `The home inspection needs to be moved to ${B}.`, `The home inspection cannot stay on Monday and must be cancelled and moved to ${B}.`, `Dale has not agreed and Connie asked to have the home inspection moved to ${B}.`];
  const unsure = [`Dale may have called the sellers and moved the home inspection to ${B}.`, `Connie thinks Dale called and moved the home inspection to ${B}.`, `Dale cannot come and moved the home inspection to ${B}, if Connie agrees.`, `Did Dale say Monday cannot work and moved the home inspection to ${B}?`];
  // The move itself is in doubt, or somebody still has to agree to it.
  const moved = `moved the home inspection to ${B}`;
  unsure.push(...["Connie is not sure that Dale", "Connie is not sure Dale", "It is not confirmed that Dale", "It is unclear that Dale", "Connie does not know that Dale", "Connie cannot say that Dale", "Connie hopes Dale", "Connie thought Dale", "Connie suggested that Dale", "Dale has not yet", "Connie did not say that Dale", "Connie wants Dale to have"].map((x) => `${x} called the sellers and ${moved}.`));
  unsure.push(...["but Connie has not agreed yet", "but the sellers still need to confirm", "once Connie agrees", "waiting for Connie to confirm", "but Connie wants to keep Monday", "but it may change again", "but Connie objected", "as long as Connie agrees"].map((x) => `Dale cannot come on Monday and ${moved}, ${x}.`), `If Connie agrees, Dale cannot come on Monday and ${moved}.`);
  for (const now of [...open, ...unsure]) assert.deepEqual(await reads(now), [`${A} at 10 AM.`, true], now);
});

stillDay("re4-1 re4-2 re4-3: finished work is marked and the promise struck by the same note where a visit moved to another day and hour", async () => {
  const [A, B] = ["Tuesday, January 5 at 9 AM", "Friday, January 8 at 2 PM"];
  const C = "Closing\nFriday, January 29";
  const reads = async (name: string, who: string, now: string, body: string) => {
    clean();
    const [visit, promise]: Row[] = [{ ...CHECKUP, statement: `The ${name} is on ${A}.` }, { ...HER_WORD, statement: `Diane will meet ${who} for the ${name} on ${A}.`, follow_up_date: "2027-01-05" }];
    await submit(await add(user, "First call", "text_upload", [visit, promise]));
    const { id } = await user("createTask", { project_id: PROJECT, title: "Write the schedule of dates", description: "For Connie." });
    answer = { draft: body, gaps: [] };
    await va("redraftTask", { task_id: id });
    tables.files.push({ id: randomUUID(), task_id: id, project_id: PROJECT, name: "Dates", path: `a/b/c-text-${createHash("sha256").update(body).digest("hex").slice(0, 12)}-deliverable.txt`, kind: "deliverable", status: "draft", created_at: "2026-12-24T22:00:00.000Z" });
    await va("deliverTask", { task_id: id });
    (tables.tasks.find((t) => t.id === id) as Row).delivered_at = new Date((clock += 1000)).toISOString();
    await submit(await add(user, "Second call", "text_upload", [{ ...visit, statement: now, supersedes_id: (tables.facts.find((f) => f.statement === visit.statement) as Row).id, change_type: "changed" }]));
    const marks = (await user("getTask", { task_id: id })).task.changed_after.map((c: Row) => c.statement);
    return [marks, await struckNotes()];
  };
  for (const [name, who] of [["home inspection", "Dale"], ["final walkthrough", "the contractor"]]) {
    const struck = [`Diane will meet ${who} for the ${name} on ~${A}~${B}.`];
    const lines = `The ${name}\nTuesday, January 5\n9:00 AM\n\n${C}`;
    for (const now of [`The ${name} is on ${B}.`, `Dale cannot come on Tuesday and moved the ${name} to ${B}.`]) {
      assert.deepEqual(await reads(name, who, now, lines), [[now], struck], now);
      assert.deepEqual(await reads(name, who, now, C), [[], struck], now);
    }
    // Nobody agreed to it yet: the mark only shows the note, and the promise keeps its day.
    const open = `Dale cannot come on Tuesday and moved the ${name} to ${B}, but Connie has not agreed yet.`;
    assert.deepEqual(await reads(name, who, open, lines), [[open], []], open);
  }
});

stillDay("re-6: a day set by hand after another note moved it is the day Deal status, the User's page, the shared page and the lists give", async () => {
  const thing: Row = { section: "timeline", tag: "Milestone", statement: "The home inspection is on Tuesday, January 5 at 9 AM." };
  const promise: Row = { ...HER_WORD, statement: "Diane will meet Dale for the home inspection on Tuesday, January 5 at 9 AM.", follow_up_date: "2027-01-05", suggested_task: { title: "Prepare the questions for Dale", description: "For the inspection.", category: "Research" } };
  const tick = () => { clock += 60000; mock.timers.setTime(clock); };
  const moves = async (from: string, to: string) => { tick(); await submit(await add(user, "A call", "text_upload", [{ ...thing, statement: to, supersedes_id: (tables.facts.find((f) => f.statement === from) as Row).id, change_type: "changed" }])); tick(); };
  const set = async (needed_by: string) => { tick(); await user("updateTask", { task_id: tables.tasks[0].id, needed_by }); tick(); };
  const start = async () => { clean(); await submit(await add(user, "First call", "text_upload", [thing, promise])); };
  const reads = async () => {
    const row = async (who: typeof user) => { const f = (await who("getProject", { project_id: PROJECT })).facts.find((x: Row) => x.statement === promise.statement); return [f.follow_up_date, (f.statement_parts ?? []).filter((p: Row) => p.now).map((p: Row) => p.now).join()]; };
    const { token } = await va("createShareLink", { project_id: PROJECT });
    return [await row(va), await row(user), (await as(USER)("shareView", { token })).facts.map((f: Row) => f.statement).find((s: string) => s.startsWith("Diane will meet")).replace("Diane will meet Dale for the home inspection on ", "")];
  };
  const [friday, monday] = ["The home inspection is on Friday, January 8 at 2 PM.", "The home inspection is on Monday, January 18 at 1 PM."];
  // The User's own page strikes the older day by itself and has the new one under it.
  // On the lists it stands under the day it has, with that day in its words.
  const lists = async () => [(await herCard()).coming, (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items)].map((all) => all.map((x: Row) => x.text ?? x.title).filter((s: string) => /^Diane will meet/.test(s)));
  const hand = [["2027-01-11", "Monday, January 11"], ["2027-01-11", ""], "Monday, January 11."];
  await start();
  await moves(thing.statement, friday);
  await set("2027-01-08");
  assert.equal((await reads())[2], "Friday, January 8 at 2 PM.");
  await set("2027-01-11");
  assert.deepEqual(await reads(), hand);
  mock.timers.setTime((clock = Date.parse("2027-01-05T17:00:00Z")));
  const words = promise.statement.replace("Tuesday, January 5 at 9 AM", "Monday, January 11");
  assert.deepEqual(await lists(), [[words], [words]]);
  // A note that is newer than the hand has the last word.
  await moves(friday, monday);
  assert.deepEqual((await reads())[2], "Monday, January 18 at 1 PM.");
  await start();
  await set("2027-01-11");
  await moves(thing.statement, friday);
  assert.deepEqual((await reads())[2], "Friday, January 8 at 2 PM.");
  // Without the other note it is as it was.
  await start();
  await set("2027-01-11");
  assert.deepEqual(await reads(), hand);
});

const ASKS: Row = { section: "questions", tag: "Open", statement: "Which day can Connie show the house?" };
const ASKS_AGAIN: Row = { ...ASKS, statement: "Which day in January can Connie show the house?", change_type: "changed" };
const read = async () => { const d = await user("getProject", { project_id: PROJECT }); return [...d.facts, ...(d.needsInput ?? [])].map((f: Row) => f.statement).sort(); };
stillDay("rf-1: a checked question stays on the User's page until the VA has checked the one that replaces it", async () => {
  const first = await add(user, "First call", "text_upload", [ASKS, ASKED]);
  await submit(first);
  const [old, other] = [factOf(first), factOf(first, 1)].sort((a) => (a.section === "questions" ? -1 : 1));
  // The read calls what a note replaces settled too.
  const second = await add(user, "Second call", "text_upload", [{ ...ASKS_AGAIN, supersedes_id: old.id }], [old.id, other.id]);
  assert.deepEqual((tables.events.find((e) => e.id === second) as Row).settles, [old.id, other.id]);
  // What the conversation settled besides is gone.
  assert.deepEqual(await read(), [ASKS.statement]);
  // A third one, not checked either, asks it once more.
  const third = await add(user, "Third call", "text_upload", [{ ...ASKS_AGAIN, statement: "Which week can Connie show the house?", supersedes_id: factOf(second).id }], [old.id]);
  assert.deepEqual(await read(), [ASKS.statement]);
  tables.events.splice(tables.events.findIndex((e) => e.id === third), 1);
  tables.facts.splice(tables.facts.findIndex((f) => f.event_id === third), 1);
  // One that is really answered goes at once, by the newer question that nobody has seen.
  const answered = await add(user, "Fourth call", "text_upload", [{ section: "decisions", tag: "Decision", statement: "Connie will show the house in January.", supersedes_id: factOf(second).id, change_type: "changed" }], [factOf(second).id]);
  assert.deepEqual(await read(), ["Connie will show the house in January."]);
  tables.events.splice(tables.events.findIndex((e) => e.id === answered), 1);
  tables.facts.splice(tables.facts.findIndex((f) => f.event_id === answered), 1);
  await submit(second);
  assert.deepEqual(await read(), [ASKS_AGAIN.statement]);
});
stillDay("rf-4: a question nobody has checked is not on home by its day, and the one it replaces stays there", async () => {
  const coming = async () => (await herCard()).coming.map((c: Row) => [c.day, c.text]);
  const first = await add(user, "First call", "text_upload", [{ ...ASKS, follow_up_date: "2026-12-30" }]);
  assert.deepEqual(await coming(), []);
  await submit(first);
  assert.deepEqual(await coming(), [["2026-12-30", ASKS.statement]]);
  const old = factOf(first).id;
  const second = await add(user, "Second call", "text_upload", [{ ...ASKS_AGAIN, follow_up_date: "2026-12-31", supersedes_id: old }, { section: "timeline", tag: "Other", statement: "The painter comes on Tuesday, December 29.", follow_up_date: "2026-12-29" }], [old]);
  assert.deepEqual(await coming(), [["2026-12-29", "The painter comes on Tuesday, December 29."], ["2026-12-30", ASKS.statement]]);
  const answered = await add(user, "Third call", "text_upload", [{ section: "decisions", tag: "Decision", statement: "Connie will show the house in March.", supersedes_id: (tables.facts.find((f) => f.statement === ASKS_AGAIN.statement) as Row).id, change_type: "changed" }]);
  assert.deepEqual(await coming(), [["2026-12-29", "The painter comes on Tuesday, December 29."]]);
  tables.events.splice(tables.events.findIndex((e) => e.id === answered), 1);
  tables.facts.splice(tables.facts.findIndex((f) => f.event_id === answered), 1);
  await submit(second);
  assert.deepEqual(await coming(), [["2026-12-29", "The painter comes on Tuesday, December 29."], ["2026-12-31", ASKS_AGAIN.statement]]);
});

stillDay("rf3-2: a checked day stays on home while only an unchecked question puts it in doubt, as on the client's page", async () => {
  const closing: Row = { section: "timeline", tag: "Milestone", statement: "The closing is on Wednesday, December 30.", follow_up_date: "2026-12-30" };
  const keys: Row = { ...HER_WORD, tag: "Client", subject: "Connie", statement: "Connie will sign the disclosure on Tuesday, December 29.", follow_up_date: "2026-12-29" };
  const coming = async () => (await herCard()).coming.map((c: Row) => c.text);
  const page = async () => (await user("getProject", { project_id: PROJECT })).facts.map((f: Row) => f.statement);
  const first = await add(user, "First call", "text_upload", [closing, keys]);
  await submit(first);
  const [old, signs] = [closing, keys].map((n) => tables.facts.find((f) => f.statement === n.statement) as Row);
  const both = [keys.statement, closing.statement];
  assert.deepEqual(await coming(), both);
  const doubt = (statement: string, of: Row): Row => ({ section: "questions", tag: "Open", statement, supersedes_id: of.id, change_type: "changed" });
  const second = await add(user, "Second call", "text_upload", [doubt("Does the closing move to Thursday, December 31?", old), doubt("Does Connie sign on another day?", signs)], [old.id, signs.id]);
  assert.deepEqual([await coming(), (await page()).sort()], [both, [closing.statement, keys.statement].sort()]);
  // Another conversation, not checked either, says that the closing is done.
  const third = await add(user, "Third call", "text_upload", []);
  (tables.events.find((e) => e.id === third) as Row).settles = [old.id];
  assert.deepEqual([await coming(), await page()], [[keys.statement], [keys.statement]]);
  tables.events.splice(tables.events.findIndex((e) => e.id === third), 1);
  // A note that is no question takes its place at once, as before.
  const fourth = await add(user, "Fourth call", "text_upload", [{ ...closing, statement: "The closing is on Friday, January 1.", follow_up_date: "2027-01-01", supersedes_id: factOf(second).id, change_type: "changed" }]);
  assert.deepEqual(await coming(), [keys.statement, "The closing is on Friday, January 1."]);
  tables.events.splice(tables.events.findIndex((e) => e.id === fourth), 1);
  tables.facts.splice(tables.facts.findIndex((f) => f.event_id === fourth), 1);
  // Thrown out, the question changes nothing. Checked, it takes the place of the day.
  await va("setVerdict", { fact_id: factOf(second).id, verdict: "declined" });
  assert.deepEqual(await coming(), both);
  await submit(second);
  assert.deepEqual(await coming(), []);
});

stillDay("rf3-2: the checked day also stays, on home and on Today, while a question about it waits for the User", async () => {
  clean();
  tables.notifications = [];
  const closing: Row = { section: "timeline", tag: "Milestone", statement: "The closing is on Wednesday, December 30.", follow_up_date: "2026-12-30" };
  const asks = "Does the closing move to Thursday, December 31?";
  const coming = async () => (await herCard()).coming.map((c: Row) => c.text);
  const today = async () => (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note").map((i: Row) => i.title);
  const first = await add(user, "First call", "text_upload", [closing]);
  await submit(first);
  const old = factOf(first);
  const second = await add(user, "Second call", "text_upload", [{ section: "questions", tag: "Open", statement: asks, supersedes_id: old.id, change_type: "changed" }], [old.id]);
  const question = tables.facts.find((f) => f.statement === asks) as Row;
  await va("setVerdict", { fact_id: question.id, verdict: "insufficient" });
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual([await coming(), await today()], [[closing.statement], [closing.statement]]);
  // Answered in the User's own words, the older day is not said any more. Taken back, it is.
  await user("answerFact", { fact_id: question.id, answer: "answer", words: "Yes, it does.", asked: null });
  assert.deepEqual([await coming(), await today()], [[], ["Yes, it does."]]);
  await user("answerFact", { fact_id: question.id, answer: "undo" });
  assert.deepEqual([await coming(), await today()], [[closing.statement], [closing.statement]]);
  // The answer that it is not so leaves the day.
  await user("answerFact", { fact_id: question.id, answer: "no" });
  assert.deepEqual([await coming(), (await today()).includes(closing.statement)], [[closing.statement], true]);
});

stillDay("re-6: a day set by hand back to the one in the words is right again everywhere, and only a newer note takes it", async () => {
  const [A, B, C] = ["Tuesday, January 5 at 9 AM", "Friday, January 8 at 2 PM", "Saturday, January 9 at 1 PM"];
  const thing: Row = { section: "timeline", tag: "Milestone", statement: `The home inspection is on ${A}.` };
  const run = async (says: (day: string) => string, acts: string[]) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [thing, { ...HER_WORD, statement: says(A), follow_up_date: "2027-01-05", suggested_task: { title: "Prepare the questions for Dale", description: "For the inspection.", category: "Research" } }]));
    // The day somebody sets counts on the lists while the work is only suggested.
    tables.tasks[0].status = "suggested";
    let last = thing.statement;
    for (const act of acts) {
      mock.timers.setTime((clock += 60000));
      if (/^20/.test(act)) await user("updateTask", { task_id: tables.tasks[0].id, needed_by: act });
      else {
        const now = `The home inspection is on ${act}.`;
        await submit(await add(user, "A call", "text_upload", [{ ...thing, statement: now, supersedes_id: (tables.facts.find((f) => f.statement === last) as Row).id, change_type: "changed" }]));
        last = now;
      }
    }
    mock.timers.setTime((clock += 60000));
    const { token } = await va("createShareLink", { project_id: PROJECT });
    const shared = (await as(USER)("shareView", { token })).facts.map((f: Row) => f.statement).find((x: string) => x.startsWith("Diane will"));
    const parts = async (who: typeof user) => ((await who("getProject", { project_id: PROJECT })).facts.find((f: Row) => f.statement === says(A)).statement_parts ?? []).filter((p: Row) => p.now).map((p: Row) => p.now).join();
    const marks = [await parts(va), await parts(user)];
    mock.timers.setTime((clock = Date.parse("2027-01-04T17:00:00Z")));
    const home = (await herCard()).coming.map((c: Row) => `${c.day} ${c.text}`).filter((x: string) => x.includes("Diane will"));
    const today = (await va("vaWorklist", {})).groups.flatMap((g: Row) => g.items).filter((i: Row) => i.kind === "note" && i.title.startsWith("Diane will")).map((i: Row) => i.title);
    return { shared, marks, home, today };
  };
  const meets = (day: string) => `Diane will meet Dale for the home inspection on ${day}.`;
  const comes = (day: string) => `Diane will come by the house for the home inspection on ${day}.`;
  for (const says of [meets, comes]) {
    assert.deepEqual(await run(says, [B, "2027-01-11", "2027-01-05"]), { shared: says(A), marks: ["", ""], home: [`2027-01-05 ${says(A)}`], today: [says(A)] });
    // A note that is newer than the hand has the last word, and then the note about the inspection has the day.
    assert.deepEqual(await run(says, [B, "2027-01-11", "2027-01-05", C]), { shared: says(C), marks: [C, C], home: [], today: [] });
  }
  assert.deepEqual(await run(meets, ["2027-01-11", B]), { shared: meets(B), marks: [B, B], home: [], today: [] });
  // The keys can be due on January 5, and still the inspection is on January 8.
  const keys = (day: string) => `Diane will bring the keys for the home inspection on ${day}.`;
  assert.deepEqual(await run(keys, [B, "2027-01-11", "2027-01-05"]), { shared: keys(B), marks: [B, B], home: [`2027-01-05 ${keys(B)}`], today: [keys(B)] });
});

stillDay("R9 also-p6: every note that changed after a draft was written is told once before the work goes out, also a right day with the older hour", async () => {
  const roof: Row = { section: "properties", tag: "Detail", subject: "9 Elm Way", statement: "The furnace is from 2016." };
  const now = "The home inspection is on Tuesday, January 5 at 2 PM.";
  await movedIn([CHECKUP, roof], [[CHECKUP, now], [roof, "The furnace was replaced in 2019."]], "Write an email to Connie with an update");
  const [task] = tables.tasks;
  const list = async () => { const t = await va("getTask", { task_id: task.id }); return [t.task.changed_since.map((c: Row) => c.statement), (t.draft.changed ?? []).map((c: Row) => c.statement).sort()]; };
  assert.deepEqual(await list(), [[], [now, "The furnace was replaced in 2019."].sort()]);
  // Listed on the ticket already, it is not said twice.
  task.title = "Write an email to Connie about the home inspection";
  assert.deepEqual(await list(), [[now], ["The furnace was replaced in 2019."]]);
  // The User never gets it, and a draft written again knows them.
  assert.equal((await user("getTask", { task_id: task.id })).draft, undefined);
  await redraft(task.id);
  assert.deepEqual((await list())[1], []);
});

stillDay("re-2: a phone number or a person that changed after the draft is told before delivery, and only there", async () => {
  const [lender, escrow, brother] = ["Nora Hale is the lender, at 206 555 0110.", "Escrow is with Sam Ortiz at Puget Escrow.", "Abe Lind is the brother of Connie."].map(visitor);
  const [now, jill, right] = ["Nora Hale is the lender, at 206 555 0199.", "Escrow is with Jill Moss at Puget Escrow.", "Nora Hale is the lender, at 206 555 0177."];
  await movedIn([lender, escrow, brother], [[lender, now], [escrow, jill]]);
  const [task] = tables.tasks;
  const list = async () => { const t = await va("getTask", { task_id: task.id }); return [t.task.changed_since.map((c: Row) => c.statement), (t.draft.changed ?? []).map((c: Row) => c.statement).sort()]; };
  assert.deepEqual(await list(), [[], [jill, now].sort()]);
  // The User corrects it once more: one line, with the words that stand now.
  const note = tables.facts.find((f) => f.statement === now) as Row;
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: now, statement: right });
  assert.deepEqual((await list())[1], [jill, right].sort());
  await user("answerFact", { fact_id: note.id, answer: "undo" });
  assert.deepEqual((await list())[1], [jill, now].sort());
  // What the User says is not true is told as well.
  await user("answerFact", { fact_id: (tables.facts.find((f) => f.statement === brother.statement) as Row).id, answer: "not_right", from_statement: brother.statement });
  assert.deepEqual((await list())[1], ["Diane said this is not true: Abe Lind is the brother of Connie.", jill, now].sort());
  // A draft written after that knows them.
  await redraft(task.id);
  assert.deepEqual(await list(), [[], []]);
});

const CHECKLIST = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send Connie a checklist for the photo visit on Thursday, January 7 at 9 AM, by Wednesday, December 30.", follow_up_date: "2026-12-30", suggested_task: { title: "Write the checklist for the photo visit", description: "What to clear away for the photo visit on Thursday, January 7 at 9 AM. Send it to Connie by Wednesday, December 30.", category: "Document prep" } };
stillDay("f25: a promise made anew with another day for the thing it is for strikes the old one in the instruction and names it in the draft", async () => {
  const first = await add(user, "First call", "text_upload", [CHECKLIST]);
  await submit(first);
  const [ticket] = tables.tasks;
  answer = { draft: "A checklist.", gaps: [] };
  await redraft(ticket.id);
  const old = "Photo visit: Thursday, January 7 at 9 AM.";
  assert.deepEqual(await toldOf(ticket.id, old), []);
  const second = await add(user, "Second call", "text_upload", [{ ...CHECKLIST, statement: "Diane will send Connie the checklist for the photo visit on Tuesday, January 12 at 9 AM.", supersedes_id: factOf(first).id, change_type: "changed" }]);
  await submit(second);
  assert.equal(ticket.origin_fact_id, factOf(second).id);
  assert.match(struck(await ticketOf(va, ticket.id)), /for the photo visit on ~Thursday, January 7 at 9 AM~Tuesday, January 12 at 9 AM\. Send it to Connie by Wednesday, December 30\./);
  assert.deepEqual(await toldOf(ticket.id, old), [["Thursday, January 7", "Tuesday, January 12", true]]);
  assert.deepEqual(await toldOf(ticket.id, "Photo visit: Tuesday, January 12. By Wednesday, December 30."), []);
  await redraft(ticket.id);
  assert.doesNotMatch(asked.user, /January 7/);
});

stillDay("f25: a thing that is not certainly the same one moves nothing", () => {
  const moved = (a: string, b: string) => thingMoved(a, b, ["2026-12-30"], "2026-12-23")?.map((x) => [x.was, x.to]) ?? null;
  assert.deepEqual(moved("Ruth will send a checklist for the photo visit on January 7, by December 30.", "Ruth will send a checklist for the photo visit on January 12."), [["2027-01-07", "2027-01-12"]]);
  assert.equal(moved("Ruth will send a checklist for the photo visit on January 7.", "Ruth will send a checklist for the open house on January 12."), null);
  assert.equal(moved("Ruth will send the checklist by January 7.", "Ruth will send the checklist by January 12."), null);
  assert.equal(moved("Ruth will send a checklist for the photo visit on January 7.", "Ruth will send a checklist for the photo visit."), null);
});

stillDay("f31: another note makes an old day stand only when it gives that day to the same thing", async () => {
  const session = { section: "timeline", tag: "Milestone", statement: "The photo session at 27 Juniper Street is on Tuesday, December 29 at 10 AM." };
  const email = { ...COMPS, statement: "Diane will email Connie the plan for the week.", follow_up_date: null, suggested_task: { title: "Write the email about the photo session", description: "Say when the photo session is and what to clear out.", category: "Follow-up draft" } };
  const stagers = { ...CLEANERS, statement: "Diane will send three stagers by Tuesday, December 29.", follow_up_date: "2026-12-29", suggested_task: { title: "Find three stagers", description: "With prices.", category: "Research" } };
  const run = async (...others: Row[]) => {
    clean();
    const first = await add(user, "First call", "text_upload", [session, email]);
    await submit(first);
    const ticket = tables.tasks[0];
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await submit(await add(user, "Second call", "text_upload", [{ ...session, statement: "The photo session at 27 Juniper Street is on Wednesday, December 30 at 2 PM.", supersedes_id: factOf(first).id, change_type: "changed", changed_from: "Tuesday, December 29 at 10 AM" }, ...others]));
    return (body: string) => toldOf(ticket.id, body);
  };
  const says = "The photo session at 27 Juniper Street is set for Tuesday, December 29 at 10 AM.";
  const line = [["Tuesday, December 29", NEW_DAY, true]];
  assert.deepEqual(await (await run())(says), line);
  const told = await run(stagers);
  assert.deepEqual(await told(says), line);
  // The stagers do come by that day, and a sentence that names neither says nothing.
  assert.deepEqual(await told("I will send you three stagers by Tuesday, December 29."), []);
  assert.deepEqual(await told("After the photo session I will send three stagers by Tuesday, December 29."), []);
  assert.deepEqual(await told("I am away on Tuesday, December 29."), []);
  // The same thing in other words still has that day, and so may a day nobody says more of.
  assert.deepEqual(await (await run({ section: "timeline", statement: "The photo shoot with the drone is on Tuesday, December 29." }))(says), []);
});

stillDay("f22 f32: a year that a checked note replaced is named in a draft that gives it to the same thing", async () => {
  const [furnace, roof] = ["22 Alder Street has a furnace from 2016.", "The roof was replaced in 2019."].map((statement) => ({ section: "properties", tag: "Detail", statement }));
  const report = { ...COMPS, statement: "Diane will send the appraiser a list of the upgrades.", follow_up_date: null, suggested_task: { title: "Write to the appraiser", description: "List the upgrades.", category: "Document prep" } };
  const first = await add(user, "First call", "text_upload", [furnace, roof, report]);
  await submit(first);
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  const says = "Upgrades:\n- Furnace, from 2016\n- the 2019 roof replacement";
  const told = (body: string) => toldOf(ticket.id, body);
  assert.deepEqual(await told(says), []);
  const second = await add(user, "Second call", "text_upload", [{ ...furnace, statement: "22 Alder Street has a furnace from 2018.", supersedes_id: factOf(first).id, change_type: "changed", changed_from: "2016" }]);
  assert.deepEqual(await told(says), []);
  await submit(second);
  assert.deepEqual(await told(says), [["2016", "2018", true]]);
  const note = tables.facts.find((f) => f.statement === roof.statement) as Row;
  await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement, statement: "No, make it 2018." });
  await va("settleAnswer", { fact_id: note.id, from_statement: roof.statement, statement: "The roof was replaced in 2018." });
  assert.deepEqual((await told(says)).sort(), [["2016", "2018", true], ["2019", "2018", true]]);
  for (const none of [says.replace("2016", "2018").replace("2019", "2018"), "Furnace: checked on January 12, 2016.", "The furnace is at 2016 Oak Street.", "The kitchen is from 2016.", "Furnace seen on 1/12/2016.", "The furnace cost $2016."]) assert.deepEqual(await told(none), [], none);
});

test("va32-F1, R21: once the User's words replace a criterion its label is gone everywhere, and the conversation is verified as before", async () => {
  const [LIGHT, POOL] = ["They want a sunroom.", "They want a pool."];
  const first = await add(user, "Call", "text_upload", [{ section: "needs", tag: "Must have", statement: LIGHT }, { section: "needs", tag: "Must have", statement: POOL }]);
  await submit(first);
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const [light, pool] = [factOf(first), factOf(first, 1)];
  const was = { ...tables.events.find((e) => e.id === first) };
  const said = "A sunroom would be nice, but it is not a must.";
  const labels = async (id: string) => {
    const pages = [await va("getProject", { project_id: PROJECT }), await user("getProject", { project_id: PROJECT }), await handlers.shareView({ profile: null } as never, { token: "t" }) as Row];
    return pages.map((page) => page.facts.find((f: Row) => f.id === id)?.tag);
  };
  await user("answerFact", { fact_id: light.id, answer: "not_right", from_statement: LIGHT, statement: said });
  await va("settleAnswer", { fact_id: light.id, from_statement: LIGHT, statement: said });
  assert.deepEqual([light.statement, light.tag, light.verdict, await labels(light.id)], [said, null, "edited", [null, null, null]]);
  assert.deepEqual(tables.events.find((e) => e.id === first), was);
  // A second press changes nothing. A note that is kept as it was keeps its label.
  await assert.rejects(va("settleAnswer", { fact_id: light.id, from_statement: LIGHT, statement: said }), { status: 409 });
  assert.equal(tables.events.find((e) => e.id === first)?.status, "submitted");
  await user("answerFact", { fact_id: pool.id, answer: "not_right", from_statement: POOL, statement: "A pool is fine." });
  await va("settleAnswer", { fact_id: pool.id, from_statement: POOL });
  assert.deepEqual([pool.statement, await labels(pool.id)], [POOL, ["Must have", "Must have", "Must have"]]);
  // The label the VA chooses in Verify afterwards stands.
  await va("reopenEvent", { event_id: first });
  await va("setVerdict", { fact_id: light.id, verdict: "edited", statement: said, tag: "Nice to have" });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.deepEqual(await labels(light.id), ["Nice to have", "Nice to have", "Nice to have"]);
});

test("va32-F1, R21: the label is gone too when the User corrected the criterion during checking, or answered a question about it, and the VA approves it", async () => {
  const [LIGHT, POOL, YARD] = ["They want a sunroom.", "They want a pool.", "They want a yard."];
  const first = await add(user, "Call", "text_upload", [LIGHT, POOL, YARD].map((statement) => ({ section: "needs", tag: "Must have", statement })));
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const [light, pool, yard] = [0, 1, 2].map((at) => factOf(first, at));
  const said = "A sunroom would be nice, but it is not a must.";
  const seen = (f: Row) => ({ fact_id: f.id, from: f.verdict, from_statement: f.statement });
  await user("correctFact", { fact_id: light.id, statement: said, from_statement: LIGHT });
  // Until a VA decides, the User can take it back, and the label is there again.
  await user("correctFact", { fact_id: light.id, undo: true });
  assert.deepEqual([light.statement, light.tag], [LIGHT, "Must have"]);
  await user("correctFact", { fact_id: light.id, statement: said, from_statement: LIGHT });
  const press = { ...seen(light), verdict: "approved" };
  await va("setVerdict", press);
  assert.deepEqual([light.statement, light.tag, light.verdict], [said, null, "approved"]);
  // The answer was lost and the VA presses again.
  assert.equal((await va("setVerdict", press)).tag, null);
  // A label the VA chooses for these words stands, also when the note is approved once more.
  await va("setVerdict", { ...seen(light), verdict: "approved", statement: said, tag: "Nice to have" });
  await va("setVerdict", { ...seen(light), verdict: "approved" });
  assert.equal(light.tag, "Nice to have");
  // The User moves nothing but the day, and a note nobody corrected: the label stays.
  await user("correctFact", { fact_id: yard.id, follow_up_date: "2027-01-08" });
  await va("setVerdict", { ...seen(yard), verdict: "approved" });
  assert.deepEqual([yard.statement, yard.tag], [YARD, "Must have"]);
  // Asked by the VA, put right by the User after Submit, opened again and approved.
  await va("setVerdict", { ...seen(pool), verdict: "insufficient" });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  await user("answerFact", { fact_id: pool.id, answer: "fix", from_statement: POOL, statement: "A pool does not matter." });
  await va("reopenEvent", { event_id: first });
  await va("setVerdict", { ...seen(pool), verdict: "approved" });
  assert.deepEqual([pool.statement, pool.tag, pool.verdict], ["A pool does not matter.", null, "approved"]);
  await va("submitEvent", { event_id: first, checks: CHECKS });
  for (const page of [await va("getProject", { project_id: PROJECT }), await user("getProject", { project_id: PROJECT }), await handlers.shareView({ profile: null } as never, { token: "t" }) as Row]) assert.deepEqual([light, pool, yard].map((f) => page.facts.find((x: Row) => x.id === f.id)?.tag), ["Nice to have", null, "Must have"]);
});

stillDay("f22: a year is replaced only when the two sentences are certain", () => {
  const change = (a: string, b: string) => { const c = yearReplaced(a, b); return c && [c.was, c.now, c.of]; };
  assert.deepEqual(change("The house has a furnace from 2016.", "The house has a furnace from 2018."), ["2016", "2018", ["furnace"]]);
  assert.deepEqual(change("The home was built in 1998.", "The home was built in 1996."), ["1998", "1996", ["built"]]);
  assert.deepEqual(change("The home was built in 1998 and has a new roof.", "The home was built in 1996 and has a new roof."), ["1998", "1996", ["built"]]);
  assert.deepEqual(change("The HVAC is from 2016.", "The HVAC is from 2018."), ["2016", "2018", ["hvac"]]);
  for (const [a, b] of [
    ["The closing with the furnace is January 12, 2027.", "The closing with the furnace is January 12, 2028."],
    ["The furnace at 2019 Oak Street is old.", "The furnace at 2021 Oak Street is old."],
    ["The furnace from 2016 was serviced in 2019.", "The furnace from 2016 was serviced in 2020."],
    ["The furnace is from 2016.", "The furnace is new."],
    ["The deck is from 2016.", "The furnace is from 2018."],
    ["The deck is 2016 square feet.", "The deck is 2018 square feet."],
  ]) assert.equal(change(a, b), null, a);
});

stillDay("f29: a person reads which day was moved, where the words of the request name none, and the stored line stays as it is", async () => {
  const text = await user("createTask", { project_id: PROJECT, title: "Write a text to Connie about the inspection", description: "Tell Connie the day, the hour and the address.", needed_by: "2026-12-28" });
  const named = await user("createTask", { project_id: PROJECT, title: "Send me the comps by Monday, December 28", description: "Three sales.", needed_by: "2026-12-28" });
  const shown = async (id: string, as = va) => { const t = await ticketOf(as, id); return [t.only_needed ?? false, dayNeededBy(correctionForUser(t.description, as === user ? "Diane" : null), t).split("\n")[0]]; };
  assert.equal((await shown(text.id))[0], false);
  for (const t of [text, named]) await user("updateTask", { task_id: t.id, needed_by: "2026-12-29" });
  assert.deepEqual(await shown(text.id), [true, "Diane changed the day this is needed by from Monday, December 28 to Tuesday, December 29."]);
  assert.deepEqual(await shown(text.id, user), [true, "You changed the day this is needed by from Monday, December 28 to Tuesday, December 29."]);
  assert.match((tables.tasks.find((t) => t.id === text.id) as Row).description, /^Diane changed the day from Monday, December 28 to Tuesday, December 29\.\n/);
  assert.deepEqual(await shown(named.id), [false, "Diane changed the day from Monday, December 28 to Tuesday, December 29."]);
  // A promise is due on its day: that is no day it is needed by.
  await submit(await add(user, "Call", "text_upload", [PLUMBERS]));
  const promise = tables.tasks.at(-1) as Row;
  await user("updateTask", { task_id: promise.id, needed_by: "2026-12-30" });
  assert.equal((await shown(promise.id))[0], false);
});

stillDay("f2: an instruction that says the promise again in other words has the new day, and somebody else's deadline stays", async () => {
  const run = async (description: string) => {
    clean();
    await submit(await add(user, "Call", "text_upload", [{ ...PLUMBERS, suggested_task: { ...PLUMBERS.suggested_task, title: "Write the email about the plumbers", description } }]));
    const [ticket] = tables.tasks;
    await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    return detailsOf().replace(" Prepare it for Diane to send.", "");
  };
  for (const words of ["Tell Connie that the list of three plumbers is coming by ", "Find three plumbers near the house by ", "Say that Diane will have the plumbers by "]) assert.equal(await run(`${words}Monday, December 28.`), `${words}${NEW_DAY}.`);
  for (const same of ["Ask Connie to choose one of the plumbers by Monday, December 28.", "The lender needs the names of the plumbers by Monday, December 28.", "Tell Connie the offer of the plumbers expires by Monday, December 28.", "Tell Connie about the closing on Monday, December 28."]) assert.equal(await run(same), same);
});

/* f1: a promise to message the appraiser, and the texts in which the appraisal itself moved. */
const APPRAISER = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will message the appraiser to confirm Monday, December 28.", follow_up_date: "2026-12-28", suggested_task: { title: "Draft the appraiser confirmation message for 22 Alder Street", description: "Two lines.", category: "Follow-up draft" } };
const MOVED = { section: "timeline", tag: "Date", statement: "The appraisal is on Wednesday, December 30.", change_type: "changed", changed_from: "Monday, December 28" };
/** listed: the model also named the promise among what the conversation settles. */
async function appraisal(listed: boolean) {
  clean();
  await submit(await add(user, "First meeting", "text_upload", [APPRAISER]));
  const [ticket, old] = [tables.tasks[0], tables.facts[0]];
  const second = await add(user, "Texts about the changes", "text_upload", [{ ...MOVED, supersedes_id: old.id }], listed ? [old.id] : []);
  for (const f of tables.facts.filter((x) => x.event_id === second)) await va("setVerdict", { fact_id: f.id, verdict: "approved" });
  const ticks = async () => (await va("getEvent", { event_id: second })).event.settles as string[];
  const names = async () => (await va("submitCancels", { event_id: second })).titles as string[];
  const send = () => va("submitEvent", { event_id: second, checks: CHECKS });
  return { ticket, old, second, ticks, names, send };
}

test("f1: a promise the VA unticked keeps its ticket and stays, also when a note of the conversation replaces it", async () => {
  for (const listed of [true, false]) {
    const { ticket, old, second, ticks, names, send } = await appraisal(listed);
    // What Submit would close is ticked, also where the model only tied the note to the promise.
    assert.deepEqual([await ticks(), await names()], [[old.id], [APPRAISER.suggested_task.title]], String(listed));
    await va("updateEventMeta", { event_id: second, settles: [] });
    assert.deepEqual([await ticks(), await names()], [[], []]);
    // A decline and its Undo tick nothing that the VA had unticked.
    const fact_id = factOf(second).id;
    await va("setVerdict", { fact_id, verdict: "declined" });
    assert.deepEqual((await va("setVerdict", { fact_id, verdict: "approved" })).settles, []);
    await send();
    assert.deepEqual([ticket.status, old.resolved_at, threadOf(ticket).at(-1)], ["received", null, 'Patrick checked "Texts about the changes". This request is still needed.']);
    assert.ok((await va("getProject", { project_id: PROJECT })).facts.some((f: Row) => f.id === old.id));
    // The checker's way: open again, tick it, submit. Then it goes, and is back after another Reopen.
    await va("reopenEvent", { event_id: second });
    assert.deepEqual(await ticks(), []);
    await va("updateEventMeta", { event_id: second, settles: [old.id] });
    assert.deepEqual([await ticks(), await names()], [[old.id], [APPRAISER.suggested_task.title]]);
    await send();
    assert.deepEqual([ticket.status, !!old.resolved_at, threadOf(ticket).at(-1)], ["cancelled", true, 'Cancelled. "Texts about the changes" made this unnecessary.']);
  }
});

test("f1: a promise that a note really replaces is cancelled as before, and Reopen opens it again", async () => {
  for (const listed of [true, false]) {
    const { ticket, old, second, ticks, send } = await appraisal(listed);
    await send();
    assert.deepEqual([ticket.status, !!old.resolved_at], ["cancelled", true], String(listed));
    await va("reopenEvent", { event_id: second });
    assert.deepEqual([ticket.status, old.resolved_at, threadOf(ticket).at(-1), await ticks()], ["received", null, 'Patrick is checking "Texts about the changes" again. This request is open again.', [old.id]]);
    // Unticked now, it stays.
    await va("updateEventMeta", { event_id: second, settles: [] });
    await send();
    assert.deepEqual([ticket.status, old.resolved_at], ["received", null]);
  }
});

test("f1: the window names what Submit cancels, and nothing else", async () => {
  const { second, comps, cleaners, old, off } = await connie();
  const names = async () => (await va("submitCancels", { event_id: second })).titles;
  const note = factOf(second);
  await va("setVerdict", { fact_id: note.id, verdict: "approved" });
  // The comps go on in the new promise.
  assert.deepEqual(await names(), [cleaners.title]);
  // Work somebody has begun stays open.
  await va("setTaskEta", { task_id: cleaners.id, eta: new Date(Date.now() + 86400000).toISOString() });
  assert.deepEqual(await names(), []);
  Object.assign(cleaners, { eta: null, status: "received" });
  // A promise that is thrown out gives the ticket back to the older one, which is unticked with it.
  await va("setVerdict", { fact_id: note.id, verdict: "declined" });
  assert.deepEqual(await names(), [cleaners.title]);
  await va("updateEventMeta", { event_id: second, settles: [old.id, off.id] });
  assert.deepEqual((await names()).sort(), [cleaners.title, comps.title].sort());
  const told = await names();
  await va("submitEvent", { event_id: second, checks: CHECKS });
  assert.deepEqual(tables.tasks.filter((t) => t.status === "cancelled").map((t) => t.title).sort(), told.sort());
  // The work of a note that was thrown out, or whose ticket the VA took off, goes too.
  clean();
  const first = await add(user, "First meeting", "text_upload", [COMPS, CLEANERS]);
  await va("setVerdict", { fact_id: factOf(first).id, verdict: "approved", suggested_task: null });
  await va("setVerdict", { fact_id: factOf(first, 1).id, verdict: "approved" });
  assert.deepEqual((await va("submitCancels", { event_id: first })).titles, [COMPS.suggested_task.title]);
  await va("submitEvent", { event_id: first, checks: CHECKS });
  assert.deepEqual(tables.tasks.map((t) => t.status), ["cancelled", "received"]);
});

/* ---------- Round 29, wave 6 ---------- */

test("f24: a question sent with Ask stays on home, on the client page and in Check-in until it is answered", async () => {
  tables.notifications = [];
  const { id } = await user("createTask", { project_id: PROJECT, title: "Mail the brochure" });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  const seen = async () => {
    const [home] = (await user("listProjects", {})).filter((p: Row) => p.id === PROJECT);
    const page = (await user("getProject", { project_id: PROJECT })).tasks.find((t: Row) => t.id === id);
    const { items } = await va("vaCheckin", { agent_id: USER.id });
    return { home: home.waiting.filter((r: Row) => r.id === id).map((r: Row) => `${r.kind}: ${r.text}`), going: home.with_assistant.some((t: Row) => t.id === id), page: [page.status, page.question], checkin: items.filter((i: Row) => i.id === id).map((i: Row) => i.kind), va: tables.tasks.find((t) => t.id === id)?.status };
  };
  const waits = { home: ["question: What is the new address?"], going: false, page: ["waiting", "What is the new address?"], checkin: ["waiting"] };
  const goes = { going: true, page: ["in_progress", undefined], checkin: [], va: "in_progress" };
  await va("sendTaskMessage", { task_id: id, body: "What is the new address?", ask: true });
  assert.deepEqual(await seen(), { ...waits, va: "waiting" });
  await va("sendTaskMessage", { task_id: id, body: "The shop closes at 5 PM." });
  await va("taskTimer", { task_id: id, action: "start" });
  assert.deepEqual(await seen(), { ...waits, va: "in_progress" });
  await va("taskTimer", { task_id: id, action: "pause" });
  assert.deepEqual(await seen(), { ...waits, va: "in_progress" });
  // Her answer ends it, and a plain message of the VA after that is no question.
  await user("sendTaskMessage", { task_id: id, body: "4 Mill Road." });
  assert.deepEqual(await seen(), { ...goes, home: [] });
  await va("sendTaskMessage", { task_id: id, body: "Thank you. Is the back door fine?" });
  assert.deepEqual(await seen(), { ...goes, home: ["wrote: Thank you. Is the back door fine?"] });
});

test("f49: the message sent with Ask is the question, also when a later one has a question mark", async () => {
  tables.notifications = [];
  const { id } = await user("createTask", { project_id: PROJECT, title: "Order the yard sign" });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  await va("sendTaskMessage", { task_id: id, body: "Please tell me the wording for the sign.", ask: true });
  await va("sendTaskMessage", { task_id: id, body: "Did you have a good Christmas?" });
  const [home] = (await user("listProjects", {})).filter((p: Row) => p.id === PROJECT);
  assert.equal(home.waiting.find((r: Row) => r.id === id).text, "Please tell me the wording for the sign.");
  assert.match((await va("vaCheckin", { agent_id: USER.id })).items.find((i: Row) => i.id === id).ask, /: Please tell me the wording for the sign\.$/);
});

test("f54: a question of an assistant who does not serve the User any more is one for the User, and names nobody", async () => {
  tables.notifications = [];
  const { id } = await user("createTask", { project_id: PROJECT, title: "Order the yard sign" });
  await va("setTaskEta", { task_id: id, eta: new Date(Date.now() + 3600000).toISOString() });
  await va("sendTaskMessage", { task_id: id, body: "Which color?", ask: true });
  const first = await add(user, "Walk", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call." }]);
  Object.assign(factOf(first), { verdict: "insufficient", verified_by: VA.id });
  tables.events.find((e) => e.id === first)!.status = "submitted";
  tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "fact.ask", object_type: "fact", object_id: factOf(first).id, at: new Date().toISOString(), detail: { question: "When will Diane call?" } });
  const seen = async () => {
    const [home] = (await user("listProjects", {})).filter((p: Row) => p.id === PROJECT);
    const page = await user("getProject", { project_id: PROJECT });
    const task = page.tasks.find((t: Row) => t.id === id);
    const note = page.needsInput.find((f: Row) => f.id === factOf(first).id);
    return [...home.waiting.map((r: Row) => [r.kind, r.by, !!r.asker_left]), [task.question, task.asked_by, !!task.asker_left], [note.question, note.asked_by, !!note.asker_left]];
  };
  const rows = (left: boolean) => [["question", "Patrick", left], ["note", "Patrick", left], ["Which color?", "Patrick Hale", left], ["When will Diane call?", "Patrick Hale", left]];
  assert.deepEqual(await seen(), rows(false));
  tables.assignments[0].va_id = randomUUID();
  assert.deepEqual(await seen(), rows(true));
  tables.assignments = [];
  assert.deepEqual(await seen(), rows(true));
  // An admin who asks never served, and is named as before.
  VA.role = "admin";
  try {
    assert.deepEqual(await seen(), rows(false));
  } finally {
    VA.role = "va";
  }
});

test("f69: an answer the VA has opened stays on Today until it is settled, and only the mark as new goes", async () => {
  tables.notifications = [];
  const first = await add(user, "Walk", "text_upload", [{ section: "properties", statement: "The roof was replaced in 2019." }]);
  await submit(first);
  const note = factOf(first);
  Object.assign(note, { verdict: "insufficient", resolved_at: null });
  await va("vaCheckin", { agent_id: USER.id });
  tables.audit_log.push({ id: randomUUID(), at: new Date((clock += 1000)).toISOString(), actor_id: VA.id, action: "fact.ask", object_type: "fact", object_id: note.id, detail: { question: "Was the roof replaced in 2018 or 2019?" } });
  await user("answerFact", { fact_id: note.id, answer: "answer", asked: "Was the roof replaced in 2018 or 2019?", words: "No, make it 2018." });
  const seen = async (who = va) => {
    const { groups } = await who("vaWorklist", {});
    const of = (key: string) => (groups.find((g: Row) => g.key === key)?.items ?? []).filter((i: Row) => i.open.note === note.id).map((i: Row) => [i.title, i.about, i.reason]);
    return { fresh: of("messages"), still: of("dates"), late: of("late"), number: (await va("vaMessages", {})).waiting };
  };
  const about = "Was the roof replaced in 2018 or 2019?";
  assert.deepEqual(await seen(), { fresh: [["No, make it 2018.", about, "New"]], still: [], late: [], number: 1 });
  await va("vaOpened", { project_id: PROJECT, place: "note", note_id: note.id });
  const still = { fresh: [], still: [["Diane said: No, make it 2018.", about, "Not settled yet"]], late: [], number: 0 };
  assert.deepEqual(await seen(), still);
  // It never leaves by age, and it is not what an admin reads as late: somebody has it.
  const lena = person("admin" as "va", "Lena Hart");
  tables.profiles.push(lena as unknown as Row);
  tables.job_runs = [];
  for (const a of tables.audit_log) if (a.object_id === note.id) a.at = new Date(Date.parse(a.at) - 20 * 86400000).toISOString();
  assert.deepEqual(await seen(), still);
  assert.deepEqual((await seen(as(lena))).late, []);
  // While its conversation is open again, that is where the VA settles it.
  const event = tables.events.find((e) => e.id === first)!;
  event.status = "in_review";
  assert.deepEqual((await seen()).still, []);
  event.status = "submitted";
  tables.projects.find((p) => p.id === PROJECT)!.archived_at = new Date().toISOString();
  assert.deepEqual((await seen()).still, []);
  tables.projects.find((p) => p.id === PROJECT)!.archived_at = null;
  await va("settleAnswer", { fact_id: note.id, from_statement: note.statement, statement: "The roof was replaced in 2018." });
  assert.deepEqual(await seen(), { fresh: [], still: [], late: [], number: 0 });
});

test("f72: a note the User was asked about counts as asked in Quality review, also after it is settled", async () => {
  tables.notifications = [];
  const first = await add(user, "Walk", "text_upload", ["The roof was replaced in 2019.", "The furnace is from 2011.", "The fence stays.", "The shed stays."].map((statement) => ({ section: "properties", statement })));
  await submit(first);
  const [roof, furnace, fence, shed] = ["roof", "furnace", "fence", "shed"].map((w) => tables.facts.find((f) => f.event_id === first && f.statement.includes(w)) as Row);
  const log = (action: string, note: Row, detail: Row, by = VA.id) => tables.audit_log.push({ id: randomUUID(), at: new Date((clock += 1000)).toISOString(), actor_id: by, action, object_type: "fact", object_id: note.id, detail });
  const counts = async () => {
    const [qc, ...lists] = [await va("vaQc", { agent_id: USER.id, range: "all" }), await va("vaCorrected", { agent_id: USER.id, range: "all", verdict: "edited" }), await va("vaCorrected", { agent_id: USER.id, range: "all", verdict: "declined" })];
    const { approved, edited, declined, insufficient } = qc.verdicts;
    // As many as the list behind the line has.
    assert.deepEqual([edited, declined], lists.map((l) => l.notes.length + l.more + l.same_words));
    return [approved, edited, declined, insufficient];
  };
  assert.deepEqual(await counts(), [4, 0, 0, 0]);
  Object.assign(roof, { verdict: "insufficient", resolved_at: null });
  log("fact.ask", roof, { question: "2018 or 2019?", before: null });
  assert.deepEqual(await counts(), [3, 0, 0, 1]);
  await user("answerFact", { fact_id: roof.id, answer: "answer", asked: "2018 or 2019?", words: "No, make it 2018." });
  assert.deepEqual(await counts(), [3, 0, 0, 1]);
  await va("settleAnswer", { fact_id: roof.id, from_statement: roof.statement, statement: "The roof was replaced in 2018." });
  assert.deepEqual([roof.verdict, await counts()], ["edited", [3, 0, 0, 1]]);
  // Left for the User without words of the VA, and answered with a yes.
  Object.assign(furnace, { verdict: "insufficient", resolved_at: null });
  await user("answerFact", { fact_id: furnace.id, answer: "yes" });
  assert.deepEqual([furnace.verdict, await counts()], ["approved", [2, 0, 0, 2]]);
  // The question was taken away again, and what the User said about a checked note nobody had asked about.
  log("fact.ask", fence, { question: "Does it stay?", before: null });
  log("fact.ask", fence, { question: null, before: "Does it stay?" });
  assert.deepEqual(await counts(), [2, 0, 0, 2]);
  // Asked and approved before the conversation was submitted, so it never went out. After the submit it did.
  const at = () => new Date((clock += 1000)).toISOString();
  Object.assign(tables.events.find((e) => e.id === first)!, { status: "submitted" });
  tables.audit_log = tables.audit_log.filter((a) => !(a.object_id === first && a.action.startsWith("event.")));
  log("fact.ask", fence, { question: "Does it stay?", before: null });
  fence.verified_at = at();
  const turn = (action: string) => tables.audit_log.push({ id: randomUUID(), at: at(), actor_id: VA.id, action, object_type: "event", object_id: first, detail: null });
  turn("event.submit");
  assert.deepEqual(await counts(), [2, 0, 0, 2]);
  turn("event.reopen");
  fence.verified_at = at();
  assert.deepEqual(await counts(), [1, 0, 0, 3]);
  // Asked while it was open again, and decided before it went out.
  tables.audit_log = tables.audit_log.filter((a) => a.object_id !== fence.id);
  log("fact.ask", fence, { question: "Does it stay?", before: null });
  fence.verified_at = at();
  turn("event.submit");
  assert.deepEqual(await counts(), [2, 0, 0, 2]);
  await user("answerFact", { fact_id: shed.id, answer: "not_right", from_statement: shed.statement, statement: "The shed goes." });
  await va("settleAnswer", { fact_id: shed.id, from_statement: shed.statement, statement: "The shed goes." });
  assert.deepEqual([shed.verdict, await counts()], ["edited", [1, 1, 0, 2]]);
});

test("f52: the name a computer gives a second copy is the same name", async () => {
  const at = (minute: number) => new Date(Date.parse("2026-12-26T02:00:00Z") + minute * 60000).toISOString();
  const talkOf = (title: string, status: string, minute: number) => tables.events.push({ id: randomUUID(), project_id: PROJECT, agent_id: USER.id, title, source: "transcript_upload", status, event_type: "call", audio_path: null, source_path: "a/x.docx", occurred_at: at(minute), created_at: at(minute), error: "This file could not be read." });
  const told = async (...talks: [string, string][]) => {
    tables.events = [];
    talks.forEach(([title, status], minute) => talkOf(title, status, minute));
    return (await user("getProject", { project_id: PROJECT })).failedUploads.map((f: Row) => f.title);
  };
  assert.deepEqual(await told(["Porch notes", "failed"], ["Porch notes (1)", "ready"]), []);
  assert.deepEqual(await told(["Porch notes (1)", "failed"], ["Porch notes (2)", "submitted"]), []);
  assert.deepEqual(await told(["Porch notes (1)", "failed"], ["Porch notes", "ready"]), []);
  assert.deepEqual(await told(["Porch notes", "failed"], ["Porch notes (1), Dec 25, 6:03 PM", "ready"]), []);
  // An older one, another name, a year, and recordings that nobody named.
  assert.deepEqual(await told(["Porch notes (1)", "ready"], ["Porch notes", "failed"]), ["Porch notes"]);
  assert.deepEqual(await told(["Porch notes", "failed"], ["Porch notes (back)", "ready"]), ["Porch notes"]);
  assert.deepEqual(await told(["Taxes", "failed"], ["Taxes (2025)", "ready"]), ["Taxes"]);
  assert.deepEqual(await told(["Recording with Connie Alvarado", "failed"], ["Recording with Connie Alvarado (1)", "ready"]), ["Recording with Connie Alvarado"]);
});

stillDay("a later note that gives the appraisal another day names the old one in the draft too, also while the older note still stands", async () => {
  const run = async (older: string) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [{ section: "timeline", tag: "Milestone", statement: older }]));
    const ticket = await user("createTask", { project_id: PROJECT, title: "Write to the appraiser", description: "Confirm the appraisal at 14 Birch Court on Thursday, December 31 at 2 PM." });
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    const second = await add(user, "Second call", "text_upload", [{ section: "properties", tag: "Detail", statement: "The appraisal at 14 Birch Court is on Tuesday, January 5 at 9 AM." }]);
    (tables.events.find((e) => e.id === second) as Row).occurred_at = "2026-12-26T20:00:00Z";
    await submit(second);
    return toldOf(ticket.id, "Please confirm the appraisal at 14 Birch Court on Thursday, December 31 at 2 PM.");
  };
  assert.deepEqual(await run("The appraisal at 14 Birch Court is on Thursday, December 31 at 2 PM."), [["Thursday, December 31", "Tuesday, January 5", true]]);
  // The appraisal of another home still has that day.
  assert.deepEqual(await run("The appraisal at 9 Elm Street is on Thursday, December 31 at 2 PM."), []);
});

/* ---------- Round 29, the last repair ---------- */

const PRINT = (text: string) => createHash("sha256").update(text.trim()).digest("hex").slice(0, 12);

/** Finished work of hers, delivered with these texts, one version after the other. */
function deliveredTexts(...texts: string[]): { task: Row; send: (text: string) => void } {
  const at = () => new Date((clock += 1000)).toISOString();
  const task: Row = { id: randomUUID(), number: 90 + tables.tasks.length, project_id: PROJECT, agent_id: USER.id, title: "Write to Glenn about the dues", description: "Short.", status: "delivered", requested_via: "in_app", origin_fact_id: null, origin_event_id: null, eta: null, logged_ms: 0, assigned_at: at(), created_at: at(), delivered_at: null, agent_feedback: null };
  tables.tasks.push(task);
  const send = (text: string) => {
    tables.task_drafts = [...tables.task_drafts.filter((d) => d.task_id !== task.id), { task_id: task.id, status: "ready", body: text }];
    tables.files.push({ id: randomUUID(), project_id: PROJECT, task_id: task.id, event_id: null, kind: "deliverable", status: "delivered", name: "Work.txt", path: `x/y/${randomUUID()}-text-${PRINT(text)}-deliverable.txt`, url: null, size: 9, mime: "text/plain", note: null, uploaded_by: VA.id, uploaded_role: "va", created_at: at() });
    Object.assign(task, { status: "delivered", delivered_at: at(), agent_feedback: null });
    tables.audit_log.push({ id: randomUUID(), actor_id: VA.id, action: "task.deliver", object_type: "task", object_id: task.id, detail: { files: 1 }, at: task.delivered_at });
  };
  texts.forEach(send);
  return { task, send };
}
const CEDAR_THURSDAY = { section: "properties", tag: "Detail", subject: "27 Cedar Ln", statement: "The inspection at 27 Cedar Ln is on Thursday, December 31 at 9 AM." };
const CEDAR_SATURDAY = { ...CEDAR_THURSDAY, statement: "The inspection at 27 Cedar Ln is on Saturday, January 2 at 11 AM.", change_type: "changed" };
const changesOnIt = async (task: Row) => (await user("getTask", { task_id: task.id })).task.changed_after.map((c: Row) => c.statement);
const marksOnFiles = async (task: Row) => (await user("getProject", { project_id: PROJECT })).files.filter((f: Row) => f.task_id === task.id).map((f: Row) => !!f.changed);

stillDay("g13: the words of finished work are those of its newest version, however often it was delivered", async () => {
  const first = await add(user, "First call", "text_upload", [CEDAR_THURSDAY]);
  await submit(first);
  const old = "The dues are $210.";
  const names = "See you at the inspection on Thursday at 9.";
  const works = [[names], [old, names], [names, old], [old, names, names]].map((texts) => deliveredTexts(...texts).task);
  for (const task of works) await user("setTaskFeedback", { task_id: task.id, feedback: "used_as_is" });
  await submit(await add(user, "Second call", "text_upload", [{ ...CEDAR_SATURDAY, supersedes_id: factOf(first).id }]));
  // The day the first version named is not in the one she has.
  for (const [i, told] of [true, true, false, true].entries()) assert.deepEqual([await changesOnIt(works[i]), await marksOnFiles(works[i])], told ? [[CEDAR_SATURDAY.statement], [true]] : [[], [false]], String(i));
});

stillDay("re3-1 eu3-F3: a delivered file is quiet only where all it says is surely read, and a table or a long one is told as before", async () => {
  const first = await add(user, "First call", "text_upload", [CEDAR_THURSDAY]);
  await submit(first);
  const real = globalThis.fetch;
  const stored = new Map<string, string>();
  const read: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = decodeURIComponent(new URL(input instanceof Request ? input.url : String(input)).pathname);
    const at = [...stored.keys()].find((x) => path.startsWith("/storage/") && path.endsWith(x));
    if (at) read.push(at);
    return at ? new Response(stored.get(at)) : real(input, init);
  };
  try {
    const file = (name: string, text: string) => {
      const { task } = deliveredTexts("Another draft.");
      const row = tables.files.find((f) => f.task_id === task.id) as Row;
      Object.assign(row, { name, path: `x/y/${randomUUID()}-${name}`, size: text.length });
      stored.set(row.path, text);
      return { task, path: row.path as string };
    };
    const told = [
      file("dates.csv", "Item,Date\nInspection,2026-12-31\n"), file("dates.txt", "Inspection 2026-12-31"), file("table.md", "| Inspection | 12/31 |"), file("late.txt", "INSPECTION IN DECEMBER"),
      file("say.txt", "See you at the inspection on Thursday at 9."), file("homes.csv", "Address,City\n9 Elm Way,Tacoma\n"), file("picture.md", `Hello ${"Qm9v".repeat(3000)}`), file("long.txt", "Welcome to the house. ".repeat(2000)),
    ];
    const quiet = [file("listing.txt", "Welcome to a bright home with a big yard and 2.5 baths.\nPrice: $640,000"), file("list.md", "Trust sale checklist\n\n- [ ] Title report\n- [ ] Keys")];
    await submit(await add(user, "Second call", "text_upload", [{ ...CEDAR_SATURDAY, supersedes_id: factOf(first).id }]));
    for (const { task, path } of told) assert.deepEqual([await changesOnIt(task), await marksOnFiles(task)], [[CEDAR_SATURDAY.statement], [true]], path);
    for (const { task, path } of quiet) assert.deepEqual([await changesOnIt(task), await marksOnFiles(task)], [[], [false]], path);
    // A long one is not even fetched.
    assert.ok(!read.some((x) => x.endsWith("long.txt")) && read.some((x) => x.endsWith("listing.txt")));
  } finally {
    globalThis.fetch = real;
  }
});

stillDay("g22: work that is sent back keeps the state its row in Files had, until the new version comes", async () => {
  const first = await add(user, "First call", "text_upload", [CEDAR_THURSDAY]);
  await submit(first);
  // One names the day, and two have nothing to do with it, whether they were used or not (eu-F2).
  const named = deliveredTexts("See you at the inspection on Thursday at 9.");
  const apart = deliveredTexts("The drive takes 41 minutes at 6:15 PM.");
  const unopened = deliveredTexts("The drive takes 24 minutes at 6:15 PM.");
  const early = deliveredTexts("The inspection on Thursday at 9 is on.");
  for (const { task } of [named, apart, early]) await user("setTaskFeedback", { task_id: task.id, feedback: "used_as_is" });
  await user("setTaskFeedback", { task_id: early.task.id, feedback: "revision_requested" });
  await submit(await add(user, "Second call", "text_upload", [{ ...CEDAR_SATURDAY, supersedes_id: factOf(first).id }]));
  const marks = async () => (await Promise.all([named, apart, unopened, early].map(({ task }) => marksOnFiles(task)))).flat();
  const before = [true, false, false, false];
  assert.deepEqual(await marks(), before);
  for (const { task } of [named, apart, unopened]) await user("setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
  assert.deepEqual(await marks(), before);
  // What the VA writes on the draft meanwhile is not the file she has.
  for (const d of tables.task_drafts) d.body = "Something new.";
  assert.deepEqual(await marks(), before);
  // The new version has a state of its own, also when it is sent back again.
  named.send("The dues are $210.");
  assert.deepEqual(await marks(), [false, false, false, false]);
  await user("setTaskFeedback", { task_id: named.task.id, feedback: "revision_requested" });
  assert.deepEqual(await marks(), [false, false, false, false]);
});

stillDay("g24: a name like 41 Quail Ridge is a place where a checked note, the card or another request of the client says so", async () => {
  const FENCE = { section: "decisions", tag: null, subject: null, statement: "Connie wants the Quail Ridge fence painted." };
  const listed = async (how: string) => {
    clean();
    const first = await add(user, "First call", "text_upload", [FENCE, ...(how === "note" || how === "declined" ? [{ ...FENCE, section: "properties", statement: "The kitchen at 41 Quail Ridge is new." }] : [])]);
    const fence = tables.facts.find((f) => f.statement === FENCE.statement) as Row;
    await submit(first, how === "declined" ? tables.facts.filter((f) => f !== fence).map((f) => f.id) : []);
    if (how === "card") tables.projects[0].area = "41 Quail Ridge";
    if (how === "request") await user("createTask", { project_id: PROJECT, title: "Find movers for 41 Quail Ridge", description: "Two of them." });
    const own = await user("createTask", { project_id: PROJECT, title: "Draft the listing text for 41 Quail Ridge", description: "Warm." });
    const signs = await user("createTask", { project_id: PROJECT, title: "Order 25 Yard Signs", description: "Soon." });
    await submit(await add(user, "Second call", "text_upload", [{ ...FENCE, statement: "Connie wants no Quail Ridge fence painted, and no yard signs.", supersedes_id: fence.id, change_type: "changed" }]));
    return Promise.all([own, signs].map(async (t) => (await user("getTask", { task_id: t.id })).task.changed_since.length));
  };
  assert.deepEqual([await listed("nothing"), await listed("declined"), await listed("note"), await listed("card"), await listed("request")], [[1, 1], [1, 1], [0, 1], [0, 1], [0, 1]]);
});

const STAGERS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will find two home stagers.", suggested_task: { title: "Find two home stagers near Garnet Lane", description: "Two names.", category: "Research" } };
/** g1. replaces: a note of the second conversation replaces the promise. Otherwise the reader only ticked it as settled. */
async function stagers(replaces: boolean) {
  clean();
  await submit(await add(user, "First meeting", "text_upload", [STAGERS]));
  const [ticket, old] = [tables.tasks[0], tables.facts[0]];
  const second = await add(user, "Texts later", "text_upload", [{ section: "people", tag: "Influencer", statement: "Connie's sister may do the staging.", ...(replaces ? { supersedes_id: old.id, change_type: "changed", changed_from: "stagers" } : {}) }], replaces ? [] : [old.id]);
  for (const f of tables.facts.filter((x) => x.event_id === second)) await va("setVerdict", { fact_id: f.id, verdict: "approved" });
  const shown = async () => {
    const d = await va("getEvent", { event_id: second });
    return [d.event.settles, d.openItems.find((i: Row) => i.id === old.id)?.kept, (await va("submitCancels", { event_id: second })).titles];
  };
  const tick = (more: Row = {}) => va("updateEventMeta", { event_id: second, settles: [old.id], ...more });
  return { ticket, old, second, shown, tick, title: STAGERS.suggested_task.title, send: () => va("submitEvent", { event_id: second, checks: CHECKS }) };
}

test("rc-3: an older note that is listed only for its tick stays there when it is unticked, and can be ticked again", async () => {
  const first = await add(user, "First meeting", "text_upload", [{ section: "decisions", statement: "Connie lists the house in May." }, { section: "decisions", statement: "Connie keeps the piano." }]);
  await submit(first);
  const [old, piano] = [factOf(first), factOf(first, 1)];
  const second = await add(user, "Connie called", "text_upload", [{ section: "next_steps", tag: "Other", subject: "Connie", statement: "Connie will call the lender." }], [old.id]);
  const now = async () => {
    const d = await va("getEvent", { event_id: second });
    return [d.openItems.map((i: Row) => i.id), d.event.settles];
  };
  const set = (settles: string[]) => va("updateEventMeta", { event_id: second, settles });
  assert.deepEqual(await now(), [[old.id], [old.id]]);
  await set([]);
  assert.deepEqual(await now(), [[old.id], []]);
  await set([]);
  assert.deepEqual(await now(), [[old.id], []]);
  await set([old.id]);
  assert.deepEqual(await now(), [[old.id], [old.id]]);
  // Unticked, Submit leaves it. Ticked again, it closes it. The one that was never offered stays either way.
  await set([]);
  await submit(second);
  assert.equal(old.resolved_at, null);
  await va("reopenEvent", { event_id: second });
  await set([old.id, piano.id]);
  await submit(second);
  assert.deepEqual([!!old.resolved_at, piano.resolved_at], [true, null]);
});

test("hv2-3: two VAs who tick earlier notes on one conversation keep each other's ticks", async () => {
  await submit(await add(user, "First meeting", "text_upload", [{ section: "risks", statement: "The roof may leak." }, { section: "risks", statement: "The HOA may say no." }, { section: "risks", statement: "The well may be dry." }]));
  const [roof, hoa, well] = tables.facts.map((f) => f.id);
  const second = await add(user, "Connie called", "text_upload", [{ section: "next_steps", tag: "Other", subject: "Connie", statement: "Connie will call the lender." }]);
  const tick = (id: string, on: boolean) => va("updateEventMeta", { event_id: second, tick: id, on });
  const now = async () => (await va("getEvent", { event_id: second })).event.settles;
  await tick(roof, true);
  // The other page does not show that tick yet.
  await tick(hoa, true);
  assert.deepEqual(await now(), [roof, hoa]);
  await tick(roof, false);
  await tick(roof, false);
  assert.deepEqual(await now(), [hoa]);
  await tick(hoa, true);
  await tick(randomUUID(), true);
  assert.deepEqual(await now(), [hoa]);
  // A page that was opened before still sends the whole set.
  await va("updateEventMeta", { event_id: second, settles: [well] });
  assert.deepEqual(await now(), [well]);
  await submit(second);
  await assert.rejects(tick(roof, true), /submitted/);
  assert.deepEqual([roof, hoa, well].map((id) => !!tables.facts.find((f) => f.id === id)?.resolved_at), [false, false, true]);
});

test("hv2-5: the same press once more after a lost answer is saved, and a press on what somebody else decided is refused", async () => {
  const PROMISE = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send the comps.", follow_up_date: "2027-01-05", suggested_task: { title: "Send the comps", description: "Three.", category: "Research" } };
  await add(user, "Call", "text_upload", [PROMISE, { section: "budget", statement: "List at $500,000." }]);
  const [promise, budget] = ["next_steps", "budget"].map((k) => tables.facts.find((f) => f.section === k) as Row);
  const twice = async (args: Row) => {
    const first = await va("setVerdict", args);
    const log = tables.audit_log.length;
    const again = await va("setVerdict", args);
    assert.deepEqual([again, tables.audit_log.length], [{ day_was: null, ...first }, log], String(args.verdict));
  };
  const seen = (f: Row, from: string) => ({ fact_id: f.id, from, from_statement: f.statement, from_follow_up_date: f.follow_up_date ?? null });
  await twice({ ...seen(budget, "pending"), verdict: "approved" });
  await twice({ ...seen(budget, "approved"), verdict: "pending" });
  await twice({ ...seen(budget, "pending"), verdict: "declined" });
  await twice({ ...seen(budget, "declined"), verdict: "pending" });
  const wording = { ...seen(promise, "pending"), verdict: "edited", statement: "Diane will email the comps.", section: "next_steps", tag: "User", subject: "Diane", follow_up_date: "2027-01-08", suggested_task: { category: "Research", description: "Five.", title: "Email the comps" } };
  await twice(wording);
  await twice({ ...seen(promise, "edited"), verdict: "edited", day_only: true, follow_up_date: "2027-01-11" });
  // The older press comes again after the day was changed: it would bring the old day back.
  await assert.rejects(va("setVerdict", wording), { status: 409 });
  assert.equal(promise.follow_up_date, "2027-01-11");
  await twice({ ...seen(promise, "edited"), verdict: "pending" });
  assert.equal(promise.statement, PROMISE.statement);

  // Another VA has approved the same words, or this VA approved other ones.
  const other = person("va", "Lorna Reyes");
  tables.profiles.push(other as unknown as Row);
  tables.assignments.push({ agent_id: USER.id, va_id: other.id });
  await as(other)("setVerdict", { ...seen(budget, "pending"), verdict: "approved" });
  await assert.rejects(va("setVerdict", { ...seen(budget, "pending"), verdict: "approved" }), { status: 409 });
  await assert.rejects(as(other)("setVerdict", { ...seen(budget, "pending"), verdict: "declined" }), { status: 409 });
  await assert.rejects(as(other)("setVerdict", { ...seen(budget, "pending"), verdict: "edited", statement: "List at $510,000." }), { status: 409 });
  assert.deepEqual([budget.verdict, budget.statement, budget.verified_by], ["approved", "List at $500,000.", other.id]);
});

test("g1: Submit does not cancel a request the User said is still needed, unless the VA ticks it by hand after that", async () => {
  for (const replaces of [true, false]) {
    const { ticket, old, second, shown, tick, title, send } = await stagers(replaces);
    assert.deepEqual(await shown(), [[old.id], undefined, [title]], String(replaces));
    await user("keepTask", { task_id: ticket.id });
    assert.deepEqual(await shown(), [[], "said", []]);
    // A page that was opened before the answer sends its older ticks along, also a tick by hand, and does not know better.
    await tick();
    assert.deepEqual(await shown(), [[], "said", []]);
    await send();
    assert.deepEqual([ticket.status, old.resolved_at, threadOf(ticket).at(-1), (await va("getEvent", { event_id: second })).event.settles], ["received", null, "Diane still needs this.", []]);
    assert.ok((await va("getProject", { project_id: PROJECT })).facts.some((f: Row) => f.id === old.id));
    // Open again it is still not ticked. The VA who saw the line can tick it, untick it and tick it again.
    await va("reopenEvent", { event_id: second });
    assert.deepEqual(await shown(), [[], "said", []]);
    await tick({ over: old.id });
    assert.deepEqual(await shown(), [[old.id], "said", [title]]);
    await va("updateEventMeta", { event_id: second, settles: [] });
    assert.deepEqual(await shown(), [[], "said", []]);
    await tick({ over: old.id });
    await send();
    assert.deepEqual([ticket.status, !!old.resolved_at, threadOf(ticket).at(-1)], ["cancelled", true, 'Cancelled. "Texts later" made this unnecessary.']);
  }
});

test("g1: the answer counts after the tick by hand too, and what the User writes on the request holds it without the line", async () => {
  for (const replaces of [true, false]) {
    const { ticket, old, shown, tick, send } = await stagers(replaces);
    await user("sendTaskMessage", { task_id: ticket.id, body: "Two names are enough." });
    assert.deepEqual(await shown(), [[], "wrote", []], String(replaces));
    await tick({ over: old.id });
    assert.deepEqual((await shown())[0], [old.id]);
    await user("sendTaskMessage", { task_id: ticket.id, body: "Please still send them." });
    assert.deepEqual(await shown(), [[], "wrote", []]);
    await send();
    assert.deepEqual([ticket.status, old.resolved_at], ["received", null]);
  }
});

test("g1: another conversation asks anew, and does not undo what the User answered about the first one", async () => {
  const { ticket, old, shown } = await stagers(false);
  await user("keepTask", { task_id: ticket.id });
  const third = await add(user, "Connie called", "text_upload", [{ section: "people", tag: "Influencer", statement: "Connie's sister is a stager." }], [old.id]);
  const ticks = async (id: string) => (await va("getEvent", { event_id: id })).event.settles;
  assert.deepEqual([await shown(), await ticks(third)], [[[], "said", []], [old.id]]);
  await submit(third);
  assert.equal(ticket.status, "cancelled");
});

stillDay("g4: a promise the VA kept beside the note that replaces it is read with its moved day, for the draft writer and over a draft", async () => {
  const run = async (later: boolean, keep: boolean) => {
    clean();
    await submit(await add(user, "Call", "text_upload", [PLUMBERS]));
    const [ticket] = tables.tasks;
    if (later) {
      const second = await add(user, "Second call", "text_upload", [{ section: "properties", tag: "Detail", statement: "The list must hold only plumbers from Burbank.", supersedes_id: tables.facts[0].id, change_type: "changed", changed_from: "three plumbers" }]);
      if (keep) await va("updateEventMeta", { event_id: second, settles: [] });
      else await user("keepTask", { task_id: ticket.id });
      await submit(second);
    }
    await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
    answer = { draft: "Three plumbers.", gaps: [] };
    await redraft(ticket.id);
    return [ticket.status, detailsOf().split("\n\n").at(-1), await toldOf(ticket.id, "I will email you a list of three plumbers by Monday, December 28.")];
  };
  const moved = ["received", `Three plumbers near the house, so Diane can email them to Connie by ${NEW_DAY}.`, [["Monday, December 28", NEW_DAY, "Diane"]]];
  // Without a later note, with one the VA unticked, and with one the User still needs the request after.
  assert.deepEqual([await run(false, false), await run(true, true), await run(true, false)], [moved, moved, moved]);
});

/* ---------- The last repair: a place is no thing, a day moved by hand stands, and which year is older ---------- */

const PHOTOS = { section: "decisions", statement: "The photo session at 58 Lindell Avenue is set for Wednesday, December 30 at 11 AM, and Connie agreed to it." };
const PHOTOS_NOW = PHOTOS.statement.replace("Wednesday, December 30 at 11 AM", "Thursday, December 31 at 1 PM");
const PHOTO_EMAIL = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will email Connie by Monday, December 28 to confirm the list price, the photo session on Wednesday, December 30 at 11 AM, and what to clear away before the photos.", follow_up_date: "2026-12-28", suggested_task: { title: "Draft the confirmation email", description: "Draft an email confirming the photo session on Wednesday, December 30 at 11 AM, and a short list of what to clear away before the photos.", category: "Follow-up draft" } };
/** The photo session moves in a second conversation, which says these other things too. Gives the ticket of the email. */
const photosMoved = async (...others: Row[]) => {
  clean();
  await submit(await add(user, "First call", "text_upload", [PHOTOS, PHOTO_EMAIL]));
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
  await submit(await add(user, "Second call", "text_upload", [{ ...PHOTOS, statement: PHOTOS_NOW, supersedes_id: id(PHOTOS.statement), change_type: "changed", changed_from: "Wednesday, December 30 at 11 AM" }, ...others]));
  return ticket;
};
const PHOTO_DRAFT = "The photo session is set for Wednesday, December 30 at 11 AM at 58 Lindell Avenue.";
const PHOTO_LINE = [["Wednesday, December 30", "Thursday, December 31", true]];
const thatDay = (statement: string, more: Row = {}) => ({ section: "next_steps", tag: "User", subject: "Diane", statement, follow_up_date: "2026-12-30", suggested_task: { title: "Book it", description: "With a price.", category: "Other" }, ...more });

stillDay("g2: a promise to send or bring something to a place gives its day to that thing, not to the photo session", async () => {
  for (const work of [
    "send the stager to 58 Lindell Avenue on Wednesday, December 30 so the rooms are ready for the photos.",
    "send the stager on Wednesday, December 30.",
    "send the stager to the house on Wednesday, December 30.",
    "bring the lockbox to 58 Lindell Avenue on Wednesday, December 30.",
    "have the sign at the house on Wednesday, December 30.",
    "drop the lockbox over at the office on Wednesday, December 30.",
    "send the stager to the property on Wednesday, December 30.",
    "text Connie the exact morning hour the stager arrives on Wednesday, December 30.",
    // Nothing that has a day of its own is named at all.
    "come by the house on Wednesday, December 30.",
    "be at the house on Wednesday, December 30.",
    "go to the house on Wednesday, December 30.",
  ]) assert.deepEqual(await toldOf((await photosMoved(thatDay(`Diane will ${work}`))).id, PHOTO_DRAFT), PHOTO_LINE, work);
  const ticket = await photosMoved(thatDay("Diane will send the stager to the house on Wednesday, December 30."));
  for (const right of ["The photo session is on Thursday, December 31. I will send the stager to the house on Wednesday, December 30.", "Before the photo session the stager comes to the house on Wednesday, December 30.", "I am away on Wednesday, December 30."]) assert.deepEqual(await toldOf(ticket.id, right), [], right);
});

stillDay("g2: a note that gives the older day to the photo session itself still stands, also with a place in front of the day", async () => {
  for (const work of [
    "meet the photographer at the house on Wednesday, December 30.",
    "book the photographer for the house on Wednesday, December 30.",
    "open the house for the photos on Wednesday, December 30.",
    "come to the house on Wednesday, December 30 for the photo session.",
    "be at 58 Lindell Avenue on Wednesday, December 30 for the pictures.",
    "send the photographer to 58 Lindell Avenue on Wednesday, December 30.",
  ]) assert.deepEqual(await toldOf((await photosMoved(thatDay(`Diane will ${work}`))).id, PHOTO_DRAFT), [], work);
  // The day stands only beside the sentence, which speaks of the photos.
  assert.deepEqual(await toldOf((await photosMoved(thatDay("Diane will confirm the photographer for Wednesday."))).id, PHOTO_DRAFT), []);
  assert.deepEqual(await toldOf((await photosMoved({ section: "timeline", statement: "The photo shoot at the house is on Wednesday, December 30." })).id, PHOTO_DRAFT), []);
  const given = (s: string) => thingOf(s, "2026-12-30", "2026-12-26");
  const visit = given("The inspection at 9 Elm Way is on Wednesday, December 30.");
  assert.deepEqual(["send the inspector to the house", "send the stager to the house", "send the keys to the title office"].map((work) => otherThing(visit, given(`Diane will ${work} on Wednesday, December 30.`))), [false, true, true]);
  // An open house is a thing and no place.
  assert.equal(given("Diane will send the flyers to the open house on Wednesday, December 30.")?.word, "open");
  // A note that is no promise and names no thing may mean it.
  assert.deepEqual(await toldOf((await photosMoved({ section: "timeline", statement: "It is on Wednesday, December 30." })).id, PHOTO_DRAFT), []);
});

/* ---------- After the last check: somebody who is only called, paid or written to is not the thing ---------- */

const VISIT = { section: "timeline", statement: "The home inspection at 58 Lindell Avenue is on Wednesday, January 6 at 10 AM." };
const VISIT_EMAIL = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will email Connie by Monday, January 4 to confirm the home inspection on Wednesday, January 6 at 10 AM.", follow_up_date: "2027-01-04", suggested_task: { title: "Draft the confirmation email", description: "Draft an email confirming the home inspection on Wednesday, January 6 at 10 AM.", category: "Follow-up draft" } };
const VISIT_DRAFT = "I am confirming the home inspection at 58 Lindell Avenue on Wednesday, January 6 at 10 AM.";
const VISIT_LINE = [["Wednesday, January 6", "Friday, January 8", true]];
/** The inspection moves in a second conversation, while this other promise of the first one keeps the older day. Gives the ticket of the email. */
const visitMoved = async (other: string) => {
  clean();
  await submit(await add(user, "First call", "text_upload", [VISIT, VISIT_EMAIL, { section: "next_steps", tag: "User", subject: "Diane", statement: other, follow_up_date: "2027-01-06", suggested_task: { title: "Do it", description: "As said.", category: "Other" } }]));
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  const id = (tables.facts.find((f) => f.statement === VISIT.statement) as Row).id;
  await submit(await add(user, "Second call", "text_upload", [{ ...VISIT, statement: VISIT.statement.replace("Wednesday, January 6", "Friday, January 8"), supersedes_id: id, change_type: "changed", changed_from: "Wednesday, January 6" }]));
  return ticket;
};

stillDay("h3: a promise that only calls, pays or writes to the inspector by the older day does not hide that the inspection moved", async () => {
  for (const work of [
    "email the inspector the gate code for 58 Lindell Avenue by Wednesday, January 6.",
    "send the inspector the gate code by Wednesday, January 6.",
    "call the inspector on Wednesday, January 6.",
    "ask the inspector about the attic by Wednesday, January 6.",
    "pay the inspector by Wednesday, January 6.",
  ]) assert.deepEqual(await toldOf((await visitMoved(`Diane will ${work}`)).id, VISIT_DRAFT), VISIT_LINE, work);
  // Sent to the place or let in there on that day, the inspector is the inspection: the older day may still be meant.
  for (const work of ["send the inspector to the house on Wednesday, January 6.", "let the inspector in at the house on Wednesday, January 6.", "meet the inspector at 58 Lindell Avenue on Wednesday, January 6."]) assert.deepEqual(await toldOf((await visitMoved(`Diane will ${work}`)).id, VISIT_DRAFT), [], work);
  const given = (s: string) => thingOf(s, "2026-12-30", "2026-12-26");
  const value = given("The appraisal at 9 Elm Way is on Wednesday, December 30.");
  assert.deepEqual(["email the comps to the appraiser by", "call the appraiser on", "meet the appraiser at 9 Elm Way on", "send the appraiser to the house by"].map((work) => otherThing(value, given(`Diane will ${work} Wednesday, December 30.`))), [true, true, false, true]);
});

stillDay("zr1: the inspector who is called, paid or handed something at an office, or before the older day, is not the inspection either", async () => {
  for (const work of [
    "call the inspector at the office on Wednesday, January 6.",
    "call the inspector from the house on Wednesday, January 6.",
    "pay the inspector at the office on Wednesday, January 6.",
    "send the inspector the keys from the office on Wednesday, January 6.",
    "give the inspector the code for the property on Wednesday, January 6.",
    "write to the inspector at the office on Wednesday, January 6.",
    "send the inspector to the house before Wednesday, January 6.",
  ]) assert.deepEqual(await toldOf((await visitMoved(`Diane will ${work}`)).id, VISIT_DRAFT), VISIT_LINE, work);
  // Sent to the place, brought there or met there on that day, the inspector is still the inspection.
  for (const work of [
    "send the inspector over to the house on Wednesday, January 6.",
    "bring the inspector to the house on Wednesday, January 6.",
    "meet the inspector at the house on Wednesday, January 6.",
    "ask the inspector to come to the house on Wednesday, January 6.",
  ]) assert.deepEqual(await toldOf((await visitMoved(`Diane will ${work}`)).id, VISIT_DRAFT), [], work);
});

stillDay("g2: the older day is struck in the request also when the promise was made anew with other words around it", async () => {
  const again = (day: string) => ({ ...PHOTO_EMAIL, statement: PHOTO_EMAIL.statement.replace("Wednesday, December 30 at 11 AM", day), change_type: "changed", supersedes_id: undefined as string | undefined, suggested_task: undefined });
  for (const day of ["Thursday, December 31 at 1 PM", "Thursday, December 31"]) {
    const run = async () => {
      clean();
      await submit(await add(user, "First call", "text_upload", [PHOTOS, PHOTO_EMAIL]));
      const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
      await submit(await add(user, "Second call", "text_upload", [{ ...PHOTOS, statement: PHOTOS_NOW, supersedes_id: id(PHOTOS.statement), change_type: "changed", changed_from: "Wednesday, December 30 at 11 AM" }, { ...again(day), supersedes_id: id(PHOTO_EMAIL.statement) }]));
      return struck(await ticketOf(va, tables.tasks[0].id));
    };
    assert.match(await run(), /confirming the photo session on ~Wednesday, December 30 at 11 AM~Thursday, December 31 at 1 PM, and a short list/, day);
  }
});

stillDay("g8: the day a promise was moved to by hand stands for it, so a draft that names it is not told of another thing's day", async () => {
  const visit = { section: "timeline", tag: "Milestone", statement: "The inspection of 9 Elm Way is on Wednesday, December 30 at 10 AM." };
  const run = async (promise: Row, as: typeof user) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [promise, visit]));
    const [ticket] = tables.tasks;
    answer = { draft: "Hello.", gaps: [] };
    const other = await user("createTask", { project_id: PROJECT, title: "Write an email to Connie about the inspection", description: "Say when it is and what I will send." });
    await redraft(other.id);
    await as("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
    await submit(await add(user, "Second call", "text_upload", [{ ...visit, statement: "The inspection of 9 Elm Way is on Thursday, December 31 at 1 PM.", supersedes_id: (tables.facts.find((f) => f.statement === visit.statement) as Row).id, change_type: "changed" }]));
    return (body: string) => toldOf(other.id, body);
  };
  const right = "The inspection is on Thursday, December 31 at 1 PM. I will email you a list of three plumbers by Wednesday, December 30.";
  for (const as of [user, va]) {
    const told = await run(PLUMBERS, as);
    assert.deepEqual(await told(right), []);
    // The older day of the inspection, and the day the promise had before the move.
    assert.deepEqual(await told("The inspection is on Wednesday, December 30."), PHOTO_LINE);
    assert.deepEqual(await told(right.replace("Wednesday, December 30", "Monday, December 28")), [["Monday, December 28", NEW_DAY, as === user ? "Diane" : "Patrick"]]);
  }
  // The same for a promise whose sentence names no day.
  const told = await run({ ...PLUMBERS, statement: "Diane will email Connie a list of three plumbers." }, user);
  assert.deepEqual(await told(right), []);
  assert.deepEqual(await told("The inspection is on Wednesday, December 30."), PHOTO_LINE);
});

stillDay("g17: an open question that repeats the older year does not make it stand, a checked note of the thing does", async () => {
  const furnace = { section: "properties", tag: "Detail", statement: "The furnace at 58 Lindell Avenue was replaced in 2016." };
  const run = async (other: Row, check = true) => {
    clean();
    const first = await add(user, "First call", "text_upload", [furnace, { ...COMPS, statement: "Diane will send the listing description.", follow_up_date: null, suggested_task: { title: "Draft the listing description", description: "With the year of the furnace.", category: "Document prep" } }]);
    await submit(first);
    const second = await add(user, "Second call", "text_upload", [other]);
    if (check) await submit(second);
    answer = { draft: "Hello.", gaps: [] };
    const [ticket] = tables.tasks;
    await redraft(ticket.id);
    const note = tables.facts.find((f) => f.statement === furnace.statement) as Row;
    await user("answerFact", { fact_id: note.id, answer: "not_right", from_statement: note.statement, statement: "No, make it 2018." });
    await va("settleAnswer", { fact_id: note.id, from_statement: note.statement, statement: furnace.statement.replace("2016", "2018") });
    return toldOf(ticket.id, "The furnace was replaced in 2016.");
  };
  const line = [["2016", "2018", true]];
  assert.deepEqual(await run({ section: "questions", statement: "Can the Prances find the furnace paperwork to confirm the 2016 replacement at 58 Lindell Avenue?" }), line);
  assert.deepEqual(await run({ section: "properties", tag: "Detail", statement: "The guest house has a furnace from 2016." }, false), line);
  assert.deepEqual(await run({ section: "properties", tag: "Detail", statement: "The guest house has a furnace from 2016." }), []);
});

stillDay("g32: of two years in one note the one that left is named, on the thing it was said of", async () => {
  const home = { section: "properties", tag: "Detail", statement: "14 Cedar Lane has a roof from 2015 and a kitchen redone in 2020." };
  const first = await add(user, "First call", "text_upload", [home, { ...COMPS, statement: "Diane will send the listing description.", follow_up_date: null, suggested_task: { title: "Draft the listing description", description: "With the upgrades.", category: "Document prep" } }]);
  await submit(first);
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  await submit(await add(user, "Second call", "text_upload", [{ ...home, statement: home.statement.replace("2015", "2018"), supersedes_id: factOf(first).id, change_type: "changed", changed_from: "2015" }]));
  for (const old of ["The home has a roof from 2015 and a kitchen redone in 2020.", "Roof from 2015", "Confirm the three bedrooms, two bathrooms, 2015 roof, and 2020 kitchen."]) assert.deepEqual(await toldOf(ticket.id, old), [["2015", "2018", true]], old);
  for (const none of ["A roof from 2018 and a kitchen redone in 2020.", "The kitchen is from 2020 and the bathrooms are from 2015.", "The roof was seen on January 12, 2015.", "The roof of 2015 Oak Street."]) assert.deepEqual(await toldOf(ticket.id, none), [], none);
  const change = (a: string, b: string) => { const c = yearReplaced(a, b); return c && [c.was, c.now, c.of]; };
  assert.deepEqual(change("A 2015 roof and a 2020 kitchen.", "A 2018 roof and a 2020 kitchen."), ["2015", "2018", ["roof"]]);
  assert.deepEqual(change("A 2015 roof and a 2020 kitchen.", "A 2015 roof and a 2021 kitchen."), ["2020", "2021", ["kitchen"]]);
  assert.deepEqual(change("The home was built in 1998 and the kitchen redone in 2010.", "The home was built in 1996 and the kitchen redone in 2010."), ["1998", "1996", ["built"]]);
  for (const [a, b] of [
    // Two years left, or the one that came belongs to something else.
    ["A roof from 2015 and a kitchen redone in 2020.", "A roof from 2018 and a kitchen redone in 2021."],
    ["A roof from 2015 and a kitchen redone in 2020.", "A roof from 2020 and a kitchen redone in 2018."],
    ["A roof from 2015 and a kitchen redone in 2020.", "A roof from 2018."],
  ]) assert.equal(change(a, b), null, b);
});

stillDay("g2 g8: two things that left the same day are each named beside a promise that has it", async () => {
  const visit = { section: "timeline", tag: "Milestone", statement: "The inspection at 58 Lindell Avenue is on Wednesday, December 30 at 10 AM." };
  for (const to of ["Thursday, December 31", "Friday, January 8"]) {
    clean();
    const first = await add(user, "First call", "text_upload", [PHOTOS, visit, PHOTO_EMAIL]);
    await submit(first);
    const [ticket] = tables.tasks;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await user("updateTask", { task_id: ticket.id, title: "Draft the email about the photo session and the inspection" });
    const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
    await submit(await add(user, "Second call", "text_upload", [{ ...PHOTOS, statement: PHOTOS_NOW, supersedes_id: id(PHOTOS.statement), change_type: "changed" }, { ...visit, statement: `The inspection at 58 Lindell Avenue is on ${to} at 1 PM.`, supersedes_id: id(visit.statement), change_type: "changed" }, thatDay("Diane will send the stager to the house on Wednesday, December 30.")]));
    assert.deepEqual(await toldOf(ticket.id, PHOTO_DRAFT), PHOTO_LINE);
    assert.deepEqual(await toldOf(ticket.id, "The inspection is on Wednesday, December 30."), [["Wednesday, December 30", to, true]]);
    assert.deepEqual(await toldOf(ticket.id, "The stager comes on Wednesday, December 30."), []);
    assert.equal((await toldOf(ticket.id, `${PHOTO_DRAFT} The inspection is on Wednesday, December 30.`)).length, to.startsWith("Thursday") ? 1 : 2);
  }
});

stillDay("g8: a promise moved by hand is still told of its older day when another promise has that day, said or by hand", async () => {
  const says = "Here is the list of three plumbers I promised you by Monday, December 28.";
  const line = [["Monday, December 28", NEW_DAY, "Diane"]];
  const hour = { ...thatDay("Diane will text Connie the hour the stager comes on Monday, December 28."), follow_up_date: "2026-12-28" };
  const later = { ...thatDay("Diane will send the stager by Tuesday, December 29."), follow_up_date: "2026-12-29" };
  for (const [another, by] of [[hour, null], [later, "2026-12-28"]] as const) {
    clean();
    await submit(await add(user, "First call", "text_upload", [PLUMBERS, another]));
    const [ticket, second] = [PLUMBERS, another].map((x) => tables.tasks.find((t) => t.title === x.suggested_task.title) as Row);
    answer = { draft: "Hello.", gaps: [] };
    const other = await user("createTask", { project_id: PROJECT, title: "Write an email to Connie", description: "Say what is coming." });
    for (const t of [ticket, other]) await redraft(t.id);
    await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
    if (by) await user("updateTask", { task_id: second.id, needed_by: by });
    for (const t of [ticket, other]) {
      assert.deepEqual(await toldOf(t.id, says), line, by ?? "said");
      for (const none of ["The stager comes on Monday, December 28.", "After the plumbers the stager comes on Monday, December 28.", "Connie, I am away on Monday, December 28.", "The list of papers is due on Monday, December 28."]) assert.deepEqual(await toldOf(t.id, none), [], none);
    }
  }
  // Another promise of the same thing has that day: nothing is certain.
  clean();
  await submit(await add(user, "First call", "text_upload", [PLUMBERS, { ...thatDay("Diane will call the three plumbers on Monday, December 28."), follow_up_date: "2026-12-28" }]));
  const ticket = tables.tasks.find((t) => t.title === "Find three plumbers") as Row;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
  assert.deepEqual(await toldOf(ticket.id, says), []);
});

stillDay("g4 g8: the day given by hand to a promise the VA kept beside a newer note stands for it too", async () => {
  const visit = { section: "timeline", tag: "Milestone", statement: "The inspection of 9 Elm Way is on Wednesday, December 30 at 10 AM." };
  await submit(await add(user, "First call", "text_upload", [PLUMBERS, visit]));
  const [ticket] = tables.tasks;
  const other = await user("createTask", { project_id: PROJECT, title: "Write an email to Connie about the inspection", description: "Say when it is and what I will send." });
  answer = { draft: "Hello.", gaps: [] };
  await redraft(other.id);
  const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
  const second = await add(user, "Second call", "text_upload", [
    { section: "properties", tag: "Detail", statement: "The list must hold only plumbers from Burbank.", supersedes_id: id(PLUMBERS.statement), change_type: "changed", changed_from: "three plumbers" },
    { ...visit, statement: "The inspection of 9 Elm Way is on Thursday, December 31 at 1 PM.", supersedes_id: id(visit.statement), change_type: "changed" },
  ]);
  await va("updateEventMeta", { event_id: second, settles: [] });
  await submit(second);
  await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
  assert.deepEqual(await toldOf(other.id, "The inspection is on Thursday, December 31 at 1 PM. I will email you a list of three plumbers by Wednesday, December 30."), []);
  assert.deepEqual(await toldOf(other.id, "The inspection is on Wednesday, December 30."), PHOTO_LINE);
});

/* ---------- What staff see of the User's home ---------- */

test("A26: staff read the home of a User as it is on the phone, and looking leaves no trace", async () => {
  Object.assign(tables, { notifications: [], push_devices: [] });
  const sent = async (title: string) => ((await user("createTask", { project_id: PROJECT, title })) as Row).id as string;
  const [asked, wrote, done, off, waits] = [await sent("Find a stager"), await sent("Call the roofer"), await sent("Write the listing text"), await sent("Order a sign"), await sent("Measure the porch")];
  await va("sendTaskMessage", { task_id: asked, body: "Which room first?", ask: true });
  await va("sendTaskMessage", { task_id: wrote, body: "The roofer comes on Monday." });
  await va("addFile", { project_id: PROJECT, task_id: done, kind: "deliverable", name: "Text", url: "https://example.com/text" });
  await va("deliverTask", { task_id: done });
  await va("cancelTask", { task_id: off, reason: "The old one still stands." });
  // One the VA has opened, also after the User wrote on it. A file on it that was not delivered is not for the User.
  const known = await sent("Collect the tax papers");
  await user("sendTaskMessage", { task_id: known, body: "Any news on this?" });
  await va("addFile", { project_id: PROJECT, task_id: known, kind: "deliverable", name: "Half", url: "https://example.com/half" });
  await va("vaOpened", { project_id: PROJECT, place: "task", task_id: known });
  (USER as unknown as Row).onboarded_at = "2026-12-01T00:00:00Z";
  tables.audit_log.push({ id: randomUUID(), at: "2026-12-24T00:00:00Z", action: "assistant.changed", object_type: "profile", object_id: USER.id, actor_id: null, detail: { va: VA.id, former: randomUUID() } });

  const boss = person("admin", "Lena Park");
  const kim = person("va", "Kim Doe");
  tables.profiles.push(boss as unknown as Row, kim as unknown as Row);
  const phone = async () => ({ me: await user("me", {}), projects: await user("listProjects", {}) });
  const before = await phone();
  const kept = JSON.stringify(tables);
  const looks: [string, Row][] = [];
  for (const looker of [va, as(boss)]) {
    const home = await looker("previewHome", { agent_id: USER.id });
    assert.deepEqual(home, { timezone: "America/Phoenix", assistant: "Patrick Hale", new_assistant: "Patrick", projects: before.projects });
    assert.deepEqual((home.projects as Row[])[0].waiting.map((w: Row) => w.kind).sort(), ["cancelled", "question", "ready", "wrote"]);
    await looker("getProject", { project_id: PROJECT, as_agent: true });
    // Every request opened from there: read by nobody, no first draft begun, and the User is not told that the assistant saw it.
    for (const id of [asked, wrote, done, off, waits, known]) looks.push([id, await looker("getTask", { task_id: id, as_agent: true })]);
  }
  assert.equal(JSON.stringify(tables), kept);
  assert.deepEqual(await phone(), before);
  // B1: each of them is what the User gets, word for word, with who has seen it and who opened the last message.
  for (const [id, look] of looks) assert.deepEqual(look, await user("getTask", { task_id: id }));
  const [, look] = looks.find(([id]) => id === known)!;
  assert.deepEqual([look.task.seen_by, look.va_read.name, look.files], ["Patrick", "Patrick", []]);

  // Only who serves the User, and only the home of a User.
  await assert.rejects(as(kim)("previewHome", { agent_id: USER.id }), { status: 403 });
  await assert.rejects(user("previewHome", { agent_id: USER.id }), { status: 403 });
  await assert.rejects(as(boss)("previewHome", { agent_id: VA.id }), { status: 404 });
  await assert.rejects(as(boss)("previewHome", { agent_id: "x" }), { status: 404 });
  (USER as unknown as Row).closed_at = "2026-12-25T00:00:00Z";
  await assert.rejects(as(boss)("previewHome", { agent_id: USER.id }), { status: 403 });
  delete (USER as unknown as Row).closed_at;
  delete (USER as unknown as Row).onboarded_at;

  // What the home asks the User is answered by nobody else.
  const now = JSON.stringify(tables);
  for (const looker of [va, as(boss)]) for (const [name, args] of [["seenAssistant", {}], ["keepTask", { task_id: waits }], ["saveMyTimezone", { timezone: "America/Denver" }], ["answerFact", { fact_id: randomUUID(), answer: "yes" }], ["correctFact", { fact_id: randomUUID() }], ["savePushDevice", {}]] as const) await assert.rejects(looker(name, args), { status: 403 }, name);
  assert.equal(JSON.stringify(tables), now);

  // The ticket itself, opened by the VA to work on it, does what it did.
  await va("getTask", { task_id: waits });
  assert.ok(tables.task_drafts.length && tables.task_drafts.every((d) => d.task_id === waits));
  assert.equal((await user("listProjects", {}) as unknown as Row[])[0].with_assistant.find((t: Row) => t.id === waits).seen_by, "Patrick");
});

/* ---------- An older amount in a promise on Deal status ---------- */

stillDay("H37: a promise that names an older price shows the new one on Deal status and on the User's page, as its ticket does", async () => {
  const price = { section: "decisions", tag: "Client", statement: "Connie wants to list 18 Maple Court at $530,000." };
  const text = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will write the listing text for 18 Maple Court at $530,000.", suggested_task: { title: "Draft the listing text for 18 Maple Court", description: "Use the list price of $530,000.", category: "Listing" } };
  const homes = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call Connie about homes under $500,000." };
  const NOW = "Connie wants to list 18 Maple Court at $535,000.";
  const marks = (parts: { text: string; now?: string }[] = []) => parts.filter((p) => p.now !== undefined).map((p) => [p.text, p.now]);
  const read = async (who: typeof user) => {
    const page = await who("getProject", { project_id: PROJECT });
    const at = (statement: string) => marks(page.facts.find((f: Row) => f.statement === statement)?.statement_parts);
    assert.deepEqual(at(homes.statement), []);
    assert.deepEqual(page.facts.filter((f: Row) => f.section !== "next_steps" && f.statement_parts), []);
    return at(text.statement);
  };
  const onTicket = async () => {
    const { task } = await va("getTask", { task_id: tables.tasks[0].id });
    return marks(amountParts(task.description, task.changed_since, task.corrected ? [task.corrected] : [], undefined, task));
  };
  const LINE = [["$530,000", "$535,000"]];
  const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
  const all = async (want: string[][]) => { for (const seen of [await onTicket(), await read(va), await read(user)]) assert.deepEqual(seen, want); };
  // By the VA, after Reopen.
  const first = await add(user, "First call", "text_upload", [price, text, homes]);
  await submit(first);
  await all([]);
  await va("reopenEvent", { event_id: first });
  await va("setVerdict", { fact_id: id(price.statement), verdict: "edited", statement: NOW });
  await va("submitEvent", { event_id: first, checks: CHECKS });
  await all(LINE);
  assert.ok(tables.facts.some((f) => f.statement === text.statement));
  // By the User, with Not right: at once, no more after Undo, and after the VA has settled it.
  clean();
  await submit(await add(user, "First call", "text_upload", [price, text, homes]));
  const fact_id = id(price.statement);
  const wrong = () => user("answerFact", { fact_id, answer: "not_right", from_statement: price.statement, statement: NOW });
  await wrong();
  await all(LINE);
  await user("answerFact", { fact_id, answer: "undo" });
  await all([]);
  await wrong();
  const said = (await va("getProject", { project_id: PROJECT })).userAnswered[0];
  await va("settleAnswer", { fact_id, from_statement: said.statement, answer_at: said.answer.at, statement: NOW });
  await all(LINE);
  // By a newer note: not before it is checked.
  clean();
  await submit(await add(user, "First call", "text_upload", [price, text, homes]));
  const second = await add(user, "Second call", "text_upload", [{ ...price, statement: NOW, supersedes_id: id(price.statement), change_type: "changed", changed_from: "$530,000" }]);
  assert.deepEqual([await read(va), await read(user)], [[], []]);
  await submit(second);
  await all(LINE);
  // Work that is delivered leaves the promise open, and a promise without a ticket says it as well.
  Object.assign(tables.tasks[0], { status: "delivered", delivered_at: "2026-12-24T00:00:00Z" });
  assert.deepEqual(await read(va), LINE);
  tables.tasks = [];
  assert.deepEqual(await read(va), LINE);
  // A price of another home is another price.
  clean();
  await submit(await add(user, "First call", "text_upload", [price, text, homes]));
  const other = { ...price, statement: "Connie wants to offer $530,000 for 4 Birch Lane." };
  await submit(await add(user, "Second call", "text_upload", [other]));
  await submit(await add(user, "Third call", "text_upload", [{ ...other, statement: "Connie wants to offer $520,000 for 4 Birch Lane.", supersedes_id: id(other.statement), change_type: "changed", changed_from: "$530,000" }]));
  await all([]);
});

/* ---------- The line over a draft: the older deadline of another promise, and other words for the photo session ---------- */

const TWO_STAGERS = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send Connie the names of two home stagers by Wednesday, December 30.", follow_up_date: "2026-12-30", suggested_task: { title: "Find two home stagers", description: "Two names with phone numbers.", category: "Research" } };
const THREE_CLEANERS = { ...TWO_STAGERS, statement: "Diane will send Connie the names of three house cleaners by Wednesday, December 30.", suggested_task: { title: "Find three house cleaners", description: "Three names with phone numbers.", category: "Research" } };
const CLEAR_LIST = { ...TWO_STAGERS, statement: "Diane will send Connie a checklist of what to clear away.", follow_up_date: "2027-01-02", suggested_task: { title: "Write the checklist", description: "One short page.", category: "Follow-up draft" } };
const STAGERS_NOW = TWO_STAGERS.statement.replace("Wednesday, December 30", "Tuesday, January 5");
/** A draft of the checklist is written, then the stagers of the first conversation get this sentence. Gives the ticket of the checklist. */
const stagersMoved = async (statement = STAGERS_NOW, others: Row[] = [], check = true) => {
  clean();
  await submit(await add(user, "First call", "text_upload", [CLEAR_LIST, TWO_STAGERS, ...others]));
  const ticket = tables.tasks.find((t) => t.title === "Write the checklist") as Row;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  const second = await add(user, "Second call", "text_upload", [{ ...TWO_STAGERS, statement, follow_up_date: "2027-01-05", suggested_task: undefined, supersedes_id: (tables.facts.find((f) => f.statement === TWO_STAGERS.statement) as Row).id, change_type: "changed" }]);
  if (check) await submit(second);
  return ticket;
};
const STAGERS_LINE = [["Wednesday, December 30", "Tuesday, January 5", true]];

stillDay("h6: a draft that promises the thing of another promise by its older deadline is told the day it has now", async () => {
  const ticket = await stagersMoved();
  const told = (body: string) => toldOf(ticket.id, body);
  for (const old of [
    "I will send you the names of two home stagers by Wednesday, December 30.",
    "I will send you the names of two home stagers by Wednesday, December 30, and the names of three plumbers for the leaking tap by Thursday, December 31.",
    "Here is the list.\nThe home stagers: I will send you two names by December 30.",
    "By Wednesday, December 30 you will have the names of two stagers.",
  ]) assert.deepEqual((await told(old)).map((c) => [c[1], c[2]]), [["Tuesday, January 5", true]], old);
  for (const right of [
    "I will send you the names of two home stagers by Tuesday, January 5.",
    // Another thing, another day of the stagers, and what somebody else has to do.
    "I will send you the staging estimate by Wednesday, December 30.",
    "I will send you the names of three plumbers by Wednesday, December 30.",
    "I am away on Wednesday, December 30.",
    "The stagers come to the house on Wednesday, December 30.",
    "Please choose one of the stagers by Wednesday, December 30.",
    "Let me know which of the two stagers you like by Wednesday, December 30.",
    "By Wednesday, December 30, please choose one of the two stagers.",
    "I will send you the names of two home stagers by Tuesday, January 5, and the signed form by Wednesday, December 30.",
    // "The names" can be of anybody, and "due" is the day of the deposit.
    "I will send you the names of the inspectors by Wednesday, December 30.",
    "About the stagers: a deposit of $300, due Wednesday, December 30.",
    "By Wednesday, December 30 the boxes are gone, and the names of the stagers come by Tuesday, January 5.",
  ]) assert.deepEqual(await told(right), [], right);
  // The list on the ticket stays as it is.
  assert.deepEqual((await va("getTask", { task_id: ticket.id })).task.changed_since, []);
});

stillDay("h6: not before the newer conversation is checked, not for a promise that names no deadline now, and beside a promise that keeps the day", async () => {
  const old = "I will send you the names of two home stagers by Wednesday, December 30.";
  assert.deepEqual(await toldOf((await stagersMoved(STAGERS_NOW, [], false)).id, old), []);
  assert.deepEqual(await toldOf((await stagersMoved("Diane will send Connie the names of two home stagers before the visit on Tuesday, January 5.")).id, old), []);
  // A checklist alone can be of anything, and a promise that names two words is told only by both.
  const PAPERS = { ...CLEAR_LIST, statement: "Diane will send Connie the title papers.", suggested_task: { title: "Scan the title papers", description: "All pages.", category: "Document prep" } };
  const moving = { ...TWO_STAGERS, statement: "Diane will send Connie the moving checklist by Wednesday, December 30." };
  for (const [first, body, line] of [[moving, "I will send you the moving checklist by Wednesday, December 30.", STAGERS_LINE], [moving, "I will send you a closing checklist by Wednesday, December 30.", []], [{ ...moving, statement: moving.statement.replace("moving ", "") }, "I will send you a closing checklist by Wednesday, December 30.", []]] as const) {
    clean();
    await submit(await add(user, "First call", "text_upload", [PAPERS, first]));
    const [ticket, old] = [tables.tasks.find((t) => t.title === "Scan the title papers") as Row, tables.facts.find((f) => f.statement === first.statement) as Row];
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await submit(await add(user, "Second call", "text_upload", [{ ...first, statement: first.statement.replace("Wednesday, December 30", "Tuesday, January 5"), follow_up_date: "2027-01-05", suggested_task: undefined, supersedes_id: old.id, change_type: "changed" }]));
    assert.deepEqual(await toldOf(ticket.id, body), line, `${first.statement} ${body}`);
  }
  assert.deepEqual(await toldOf((await stagersMoved("Diane will bring the contract by Tuesday, January 5.")).id, old), []);
  const ticket = await stagersMoved(STAGERS_NOW, [THREE_CLEANERS]);
  assert.deepEqual(await toldOf(ticket.id, old), STAGERS_LINE);
  assert.deepEqual(await toldOf(ticket.id, "I will send you the names of three house cleaners by Wednesday, December 30."), []);
  assert.deepEqual(await toldOf(ticket.id, "I will send you the names of two home stagers by Tuesday, January 5, and the names of three house cleaners by Wednesday, December 30."), []);
});

stillDay("h6: a deadline that was moved by hand after that is told with the day it has now", async () => {
  const old = "I will send you the names of two home stagers by Wednesday, December 30.";
  for (const [day, line] of [["2027-01-08", [["Wednesday, December 30", "Friday, January 8", "Diane"]]], ["2026-12-30", []]] as const) {
    const ticket = await stagersMoved();
    await user("updateTask", { task_id: (tables.tasks.find((t) => t.title === "Find two home stagers") as Row).id, needed_by: day });
    assert.deepEqual(await toldOf(ticket.id, old), line, day);
  }
});

stillDay("h7: beside a promise that has the older day too, the other words for the photo session count where the sentence speaks of nothing else", async () => {
  const D = "Wednesday, December 30";
  const LAMPS = thatDay(`Diane will bring the lamps to the house on ${D}.`);
  const ticket = await photosMoved(LAMPS);
  for (const old of [
    `The photo session is ${D} at 11 AM.`,
    `The photographer will be at the house on ${D} at 11 AM.`,
    `The photographer can come to 58 Lindell Avenue on ${D} at 11 AM.`,
    `We will take the pictures on ${D} at 11 AM.`,
    `The shoot is on ${D}.`,
    `On ${D} the photographer comes to the house.`,
  ]) assert.deepEqual(await toldOf(ticket.id, old), PHOTO_LINE, old);
  for (const right of [
    `I will bring the lamps on ${D}.`,
    `I will bring the lamps for the photographer on ${D}.`,
    `On ${D} I will bring the lamps the photographer needs.`,
    `I will bring the lights for the pictures on ${D}.`,
    `Before the photographer comes, the cleaners will be there on ${D}.`,
    `I will send you the pictures on ${D}.`,
    `Please tell me the hour for the photographer by ${D}.`,
    `${D} at 2 PM: I will message the photographer.`,
    `I will call the photographer on ${D}.`,
    `The photographer is booked, and the listing goes live on ${D}.`,
    `The shoot moved off ${D}.`,
    `Dale has eye surgery on ${D}, which is why the shoot moved.`,
    `I will clean the kitchen on ${D}, before the photographer comes.`,
    `I am away on ${D}.`,
    "The photographer will be at the house on Thursday, December 31 at 1 PM.",
  ]) assert.deepEqual(await toldOf(ticket.id, right), [], right);
  // What moved is no photo session: these words say nothing of it.
  const visit = await visitMoved("Diane will bring the lamps to the house on Wednesday, January 6.");
  assert.deepEqual(await toldOf(visit.id, "The photographer will be at the house on Wednesday, January 6."), []);
  assert.deepEqual(await toldOf(visit.id, VISIT_DRAFT), VISIT_LINE);
});

stillDay("h12: a sentence about the stager who comes the day before the photos is not told of the photo session's older day", async () => {
  const D = "Wednesday, December 30";
  const ticket = await photosMoved(thatDay(`Diane will send the stager to the house on ${D}.`));
  for (const right of [
    `The stager will be at the house the day before the photos, ${D}.`,
    `The stager comes the day before the photo session, on ${D}.`,
    `The stager comes to the house on ${D}.`,
    `Before the photos, the stager comes to the house on ${D}.`,
  ]) assert.deepEqual(await toldOf(ticket.id, right), [], right);
  for (const old of [
    `The photo session is on ${D} at 11 AM.`,
    `The stager comes the day before, and the photo session is on ${D}.`,
    `The stager comes the day before the photos, and the photo session is on ${D}.`,
    `Clear the rooms the day before the photos, ${D}.`,
    `The stager comes on Tuesday, December 29, the day before the photos, ${D}.`,
  ]) assert.deepEqual(await toldOf(ticket.id, old), PHOTO_LINE, old);
});

stillDay("I1 g7: a draft that keeps the older day of its own promise is told, also when the promise says it inside another sentence", async () => {
  const FORMS = { ...PLUMBERS, statement: "Diane will write an email to Dana Price saying that Connie's signed tax forms will reach Dana from Diane by Monday, December 28 at 3 PM.", suggested_task: { title: "Draft the email to the lender about the tax forms", description: "Address the email to Dana Price. Say that Connie's signed tax forms will reach Dana from Diane by Monday, December 28 at 3 PM.", category: "Follow-up draft" } };
  const run = async (promise: Row, others: Row[] = []) => {
    clean();
    await submit(await add(user, "Call", "text_upload", [promise, ...others]));
    const ticket = tables.tasks.find((t) => t.title === promise.suggested_task.title) as Row;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    const says = "Connie's signed tax forms will reach you from me by Monday, December 28 at 3 PM.";
    assert.deepEqual(await toldOf(ticket.id, says), []);
    await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30", needed_time: "11:00" });
    return (body = says) => toldOf(ticket.id, body);
  };
  const told = await run(FORMS);
  assert.deepEqual(await told(), [["Monday, December 28", NEW_DAY, "Diane"]]);
  assert.deepEqual(await told(`Connie's signed tax forms will reach you from me by ${NEW_DAY} at 11 AM.`), []);
  // Another promise that left the same day for another one: each sentence is told the day of its own thing.
  const two = await run(FORMS, [PLUMBERS]);
  await user("updateTask", { task_id: (tables.tasks.find((t) => t.title === PLUMBERS.suggested_task.title) as Row).id, needed_by: "2026-12-31" });
  assert.deepEqual(await two("I will send you the names of three plumbers by Monday, December 28."), [["Monday, December 28", "Thursday, December 31", "Diane"]]);
  assert.deepEqual(await two(), [["Monday, December 28", NEW_DAY, "Diane"]]);
  // Somebody else's deadline in the promise stays, and so does the day of another promise.
  const offer = await run({ ...FORMS, statement: "Diane will tell Connie by Monday, December 28 that the offer expires by Monday, December 28.", suggested_task: { ...FORMS.suggested_task, description: "Say that the offer expires by Monday, December 28. Diane will review and send it by Monday, December 28." } });
  assert.deepEqual(await offer("The offer expires by Monday, December 28."), []);
  const beside = await run(FORMS, [{ ...thatDay("Diane will bring the lamps to the house on Monday, December 28."), follow_up_date: "2026-12-28" }]);
  assert.deepEqual(await beside("I will bring the lamps to the house on Monday, December 28."), []);
});

/* ---------- A corrected price while another promise changed for another reason ---------- */

stillDay("j2: a promise that got another day and still names the older price hides the new price neither on the request nor over the draft", async () => {
  const old = "Diane will write the listing text for 18 Maple Court at $530,000 and send it to Connie by Monday, January 4.";
  const moved = old.replace("Monday, January 4", "Friday, January 8");
  const NOW = "Connie wants to list 18 Maple Court at $535,000.";
  const price = { section: "decisions", tag: "Client", statement: "Connie wants to list 18 Maple Court at $530,000." };
  const listing = { section: "next_steps", tag: "User", subject: "Diane", statement: old, follow_up_date: "2027-01-04", suggested_task: { title: "Write the listing text", description: "One page.", category: "Listing" } };
  const mail = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send Connie a note that confirms the price.", suggested_task: { title: "Draft the note about the price", description: "Confirm the list price of $530,000 for 18 Maple Court.", category: "Follow-up draft" } };
  const id = (statement: string) => (tables.facts.find((f) => f.statement === statement) as Row).id;
  const correct = async () => { await user("answerFact", { fact_id: id(price.statement), answer: "not_right", from_statement: price.statement, statement: NOW }); };
  const start = async () => {
    clean();
    const first = await add(user, "First call", "text_upload", [price, listing, mail]);
    await submit(first);
    answer = { draft: "Hello.", gaps: [] };
    await redraft((tables.tasks.find((t) => t.title === mail.suggested_task.title) as Row).id);
    return first;
  };
  /** The price struck in the request, and the line over a draft that still has it. */
  const seen = async () => {
    const ticket = (tables.tasks.find((t) => t.title === mail.suggested_task.title) as Row).id;
    const { task } = await va("getTask", { task_id: ticket });
    const struck = amountParts(task.description, task.changed_since, [], undefined, task).filter((p) => p.now).map((p) => [p.text, p.now]);
    return [struck, (await toldOf(ticket, "The list price is $530,000.")).map((l) => l.slice(0, 2))];
  };
  const BOTH = [[["$530,000", "$535,000"]], [["$530,000", "$535,000"]]];
  const byHand = async (event: string, statement: string) => {
    await va("reopenEvent", { event_id: event });
    await va("setVerdict", { fact_id: id(old), verdict: "edited", statement });
    await va("submitEvent", { event_id: event, checks: CHECKS });
  };
  await start();
  await correct();
  assert.deepEqual(await seen(), BOTH);
  // The VA gives the promise another day, before and after the price is corrected.
  let first = await start();
  await byHand(first, moved);
  await correct();
  assert.deepEqual(await seen(), BOTH);
  first = await start();
  await correct();
  const said = (await va("getProject", { project_id: PROJECT })).userAnswered[0];
  await va("settleAnswer", { fact_id: id(price.statement), from_statement: said.statement, answer_at: said.answer.at, statement: NOW });
  await byHand(first, moved);
  assert.deepEqual(await seen(), BOTH);
  // A newer conversation gave the promise its day, and then the price changed.
  await start();
  await submit(await add(user, "Second call", "text_upload", [{ ...listing, statement: moved, follow_up_date: "2027-01-08", suggested_task: undefined, supersedes_id: id(old), change_type: "changed" }]));
  await correct();
  assert.deepEqual(await seen(), BOTH);
  // Said with the older price after the price was corrected: then nobody knows which one holds, and Deal status strikes nothing there either.
  await start();
  await correct();
  await submit(await add(user, "Second call", "text_upload", [{ ...listing, statement: moved, follow_up_date: "2027-01-08", suggested_task: undefined, supersedes_id: id(old), change_type: "changed" }]));
  assert.deepEqual(await seen(), [[], []]);
  // The price of another house that stands in the promise is its own.
  const other = old.replace("18 Maple Court", "9 Oak Street");
  first = await start();
  await correct();
  await byHand(first, other.replace("Monday, January 4", "Friday, January 8"));
  assert.deepEqual(await seen(), [[], []]);
});

stillDay("j11, j16: a promise under Coming up, and on the page behind the link, says the price that stands now", async () => {
  const price = { section: "decisions", tag: "Client", statement: "Connie wants to list 18 Maple Court at $530,000." };
  const promise = (statement: string) => ({ section: "next_steps", tag: "User", subject: "Diane", statement, follow_up_date: "2026-12-29" });
  const market = "Diane will put 18 Maple Court on the market at $530,000 on Tuesday, December 29.";
  const showing = "Diane will show Connie 9 Oak Street, listed at $530,000, on Tuesday, December 29.";
  await submit(await add(user, "First call", "text_upload", [price, promise(market), promise(showing)]));
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const seen = async () => {
    const home = (await user("listProjects", {}) as unknown as Row[]).find((p) => p.id === PROJECT)!.coming.map((c: Row) => c.text);
    const page = ((await handlers.shareView({ profile: null } as never, { token: "t" })) as Row).facts.filter((f: Row) => f.section === "next_steps").map((f: Row) => f.statement);
    return [(await today())[0], home, page].map((rows) => (rows as string[]).sort());
  };
  assert.deepEqual(await seen(), [[market, showing], [market, showing], [market, showing]]);
  const { id } = tables.facts.find((f) => f.statement === price.statement) as Row;
  await submit(await add(user, "Second call", "text_upload", [{ ...price, statement: "Connie wants to list 18 Maple Court at $535,000.", supersedes_id: id, change_type: "changed", changed_from: "$530,000" }]));
  const now = [market.replace("$530,000", "$535,000"), showing];
  assert.deepEqual(await seen(), [now, now, now]);
  assert.ok(tables.facts.some((f) => f.statement === market));
});

stillDay("hs3: the page behind the link holds no request to the assistant, and the User's own page does", async () => {
  const promise = { section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will call Connie on Tuesday, December 29.", follow_up_date: "2026-12-29" };
  const request = { section: "next_steps", tag: "Request", subject: "Diane", statement: "Diane asked for comparable sales in Glendale to be pulled." };
  const question = { section: "questions", statement: "Which day is the photographer coming?" };
  await submit(await add(user, "First call", "note", [promise, request, question]));
  tables.share_links.push({ id: randomUUID(), token: "t", project_id: PROJECT, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" });
  const said = (page: Row) => page.facts.map((f: Row) => f.statement).sort();
  const page = (await handlers.shareView({ profile: null } as never, { token: "t" })) as Row;
  const own = await user("getProject", { project_id: PROJECT });
  assert.deepEqual(said(page), [promise.statement, question.statement].sort());
  assert.deepEqual(said(own), [promise.statement, request.statement, question.statement].sort());
  assert.deepEqual([page.lastVerified?.at, page.events.length], [own.lastVerified.at, own.events.length]);
});

stillDay("j4: that a thing will reach or arrive says nothing of which thing it is", async () => {
  const [D, S] = ["Monday, December 28", "Diane will send Dana Connie's bank statements by Monday, December 28."];
  const FORMS = { ...PLUMBERS, statement: `Diane will write an email to Dana Price saying that Connie's signed tax forms will reach Dana from Diane by ${D} at 3 PM.`, suggested_task: { title: "Draft the email to the lender", description: `Say that Connie's signed tax forms will reach Dana from Diane by ${D} at 3 PM.`, category: "Follow-up draft" } };
  const BANK = { ...PLUMBERS, statement: S, suggested_task: { title: "Send the statements", description: "All pages.", category: "Other" } };
  const move = (title: string, day: string) => user("updateTask", { task_id: (tables.tasks.find((t) => t.title === title) as Row).id, needed_by: day });
  clean();
  await submit(await add(user, "Call", "text_upload", [FORMS, BANK]));
  const ticket = tables.tasks.find((t) => t.title === "Draft the email to the lender") as Row;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  await move("Draft the email to the lender", "2026-12-30");
  for (const right of [
    `Connie's signed tax forms will reach you by ${NEW_DAY}. The bank statements will reach you by ${D}.`,
    `Connie's bank statements will reach you by ${D}.`,
    `The appraiser's report will arrive by ${D}.`,
  ]) assert.deepEqual(await toldOf(ticket.id, right), [], right);
  assert.deepEqual(await toldOf(ticket.id, `Connie's signed tax forms will reach you by ${D}.`), [[D, NEW_DAY, "Diane"]]);
  // Both moved: each sentence is told the day of its own thing.
  await move("Send the statements", "2026-12-31");
  assert.deepEqual(await toldOf(ticket.id, `Connie's bank statements will reach you by ${D}.`), [[D, "Thursday, December 31", "Diane"]]);
});

stillDay("j5: the older deadline of a thing is told only where the sentence promises that thing", async () => {
  const [W, T] = ["Wednesday, December 30", "Tuesday, January 5"];
  const promise = (words: string, title: string): Row => ({ ...TWO_STAGERS, statement: `Diane will ${words} by ${W}.`, suggested_task: { title, description: "As said.", category: "Other" } });
  const moved = async (thing: string, beside: string) => {
    clean();
    const first = promise(thing, "Thing A");
    await submit(await add(user, "First call", "text_upload", [CLEAR_LIST, first, promise(beside, "Thing B")]));
    const ticket = tables.tasks.find((t) => t.title === CLEAR_LIST.suggested_task.title) as Row;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await submit(await add(user, "Second call", "text_upload", [{ ...first, statement: first.statement.replace(W, T), follow_up_date: "2027-01-05", suggested_task: undefined, supersedes_id: (tables.facts.find((f) => f.statement === first.statement) as Row).id, change_type: "changed" }]));
    return (body: string) => toldOf(ticket.id, body);
  };
  const LINE = [[W, T, true]];
  for (const [thing, beside, right, old] of [
    ["finish the brochure", "send Connie the photos", ["I will send you the photos for the brochure by", "The photos for the brochure will reach you by", "I will send you the brochure photos by"], ["I will finish the brochure by", "The brochure will reach you by", "The brochure will be ready by"]],
    ["send Connie the repair estimate", "call the plumber", ["I will call the plumber about the repair estimate by", "I will ask the plumber for the repair estimate by"], ["I will send you the repair estimate by"]],
    ["send Connie three roof estimates", "call the roofer", ["I will send you the photos of the leak for the roof estimates by"], ["Three estimates for the roof will reach you by", "I will send you three roof estimates by"]],
    ["send Connie the comps", "send Connie the price sheet", ["I will send you the price sheet with the comps by"], ["I will send you the comps by"]],
    ["send Connie the offer letter", "call the lender", ["I will check with the lender on the offer letter by"], ["You will have the offer letter from me by"]],
    ["send Connie the names of two home stagers", "send Connie the price for the staging", ["I will send you the price of the stagers by", "I will send you what the stagers charge by", "The floor plan will reach the stagers by", "I will send the stagers the floor plan by", "I will call the two stagers by", "The names of the stagers come next Tuesday, and I will send the listing text by"], ["The names of the two home stagers will reach you by", "For the living room, I will send you the names of two stagers by"]],
  ] as [string, string, string[], string[]][]) {
    const told = await moved(thing, beside);
    for (const x of right) assert.deepEqual(await told(`${x} ${W}.`), [], x);
    for (const x of old) assert.deepEqual(await told(`${x} ${W}.`), LINE, x);
  }
});

stillDay("j6: beside another promise with the older day, the photographer counts only where the photographer comes that day, and the pictures where they are taken", async () => {
  const D = "Wednesday, December 30";
  const lamps = await photosMoved(thatDay(`Diane will bring the lamps to the house on ${D}.`));
  for (const right of [
    `The photo session is on Thursday, December 31 at 1 PM. Everything the photographer needs will be at the house on ${D}.`,
    `The lights the photographer wants will be at the house on ${D}.`,
    `The photographer gets the lights on ${D}.`,
    `The photographer would like me to set up on ${D}.`,
    `The photographer picks up the key on ${D}.`,
    `The photographer will stop by my office on ${D}.`,
    `To help the photographer I will come by the house on ${D}.`,
    `I will see the photographer at my office on ${D}.`,
    `You will see the older pictures in print on ${D}.`,
    `A picture of the porch will be in the mail on ${D}.`,
  ]) assert.deepEqual(await toldOf(lamps.id, right), [], right);
  for (const old of [
    `The photographer comes on ${D}.`,
    `Your photographer, Dale Ortiz, will be there on ${D} at 11 AM.`,
    `The photographer arrives at 58 Lindell Avenue at 11 AM on ${D}.`,
    `On ${D} the photographer comes to the house at 11 AM to take the pictures.`,
    `The photos will be taken on ${D}.`,
    `Pictures are on ${D}.`,
    `On ${D} we will take the pictures, and the listing goes live after that.`,
    `Photographer: ${D} at 11 AM.`,
    `I will book the photographer for ${D} at 11 AM.`,
    `The photos are planned for ${D}.`,
    `I would like to book you for listing photos at the house on Birch Hollow Road, [ADD: full street address], on ${D} at 1 PM.`,
  ]) assert.deepEqual(await toldOf(lamps.id, old), PHOTO_LINE, old);
});

stillDay("j19: of two promises that left the same day and share a word, a draft is told only by the words that one of them has alone", async () => {
  const D = "Tuesday, December 29";
  const promise = (statement: string, title: string, description = "As said."): Row => ({ ...PLUMBERS, statement, follow_up_date: "2026-12-29", suggested_task: { title, description, category: "Other" } });
  const run = async (open: string) => {
    clean();
    await submit(await add(user, "Call", "text_upload", [
      ...(open === "Email the lender" ? [promise(`Diane will write an email to Dana Price saying that Connie's signed tax forms will reach Dana from Diane by ${D} at 3 PM.`, open, `Say that Connie's signed tax forms will reach Dana from Diane by ${D} at 3 PM.`)] : []),
      promise(`Diane will send Dana the signed loan forms by ${D}.`, "Send the loan forms"),
      promise(`Diane will send Connie the signed lease forms by ${D}.`, "Send the lease forms"),
      { ...CLEAR_LIST },
    ]));
    const ticket = tables.tasks.find((t) => t.title === open) as Row;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    for (const [title, day] of [["Email the lender", "2026-12-30"], ["Send the loan forms", "2026-12-31"], ["Send the lease forms", "2027-01-04"]].filter(([title]) => tables.tasks.some((t) => t.title === title))) await user("updateTask", { task_id: (tables.tasks.find((t) => t.title === title) as Row).id, needed_by: day });
    return (body: string) => toldOf(ticket.id, body);
  };
  const own = await run("Email the lender");
  assert.deepEqual(await own(`Connie's signed tax forms will reach you from me by ${D} at 3 PM.`), [[D, NEW_DAY, "Diane"]]);
  for (const other of [`I will send you the signed loan forms by ${D}.`, `The signed forms will reach you by ${D}.`]) assert.deepEqual(await own(other), [], other);
  // On another ticket each one has its own day, and not two lines over one sentence.
  const list = await run(CLEAR_LIST.suggested_task.title);
  assert.deepEqual(await list(`I will send you the signed loan forms by ${D}.`), [[D, "Thursday, December 31", "Diane"]]);
  assert.deepEqual(await list(`I will send you the signed lease forms by ${D}.`), [[D, "Monday, January 4", "Diane"]]);
  assert.deepEqual(await list(`I will send you the signed forms by ${D}.`), []);
});

stillDay("j8: a thing that a conversation moved and somebody moved by hand after that is told once, with the day it has now", async () => {
  // This request speaks of the stagers, so its own list of changes has them too.
  const ABOUT = { ...CLEAR_LIST, statement: "Diane will write to Connie about the home stagers.", suggested_task: { title: "Write to Connie about the home stagers", description: "Say that Diane will send the names of two home stagers by Wednesday, December 30.", category: "Follow-up draft" } };
  const run = async (hand?: string, first?: string, others: Row[] = []) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [ABOUT, TWO_STAGERS, ...others]));
    const ticket = tables.tasks.find((t) => t.title === ABOUT.suggested_task.title) as Row;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    const move = (day: string) => user("updateTask", { task_id: (tables.tasks.find((t) => t.title === "Find two home stagers") as Row).id, needed_by: day });
    if (first) await move(first);
    await submit(await add(user, "Second call", "text_upload", [{ ...TWO_STAGERS, statement: STAGERS_NOW, follow_up_date: "2027-01-05", suggested_task: undefined, supersedes_id: (tables.facts.find((f) => f.statement === TWO_STAGERS.statement) as Row).id, change_type: "changed" }]));
    if (hand) await move(hand);
    assert.ok((await va("getTask", { task_id: ticket.id })).task.changed_since.length > 0);
    return (day: string) => toldOf(ticket.id, `I will send you the names of two home stagers by ${day}.`);
  };
  assert.deepEqual(await (await run())("Wednesday, December 30"), STAGERS_LINE);
  const told = await run("2027-01-08");
  assert.deepEqual(await told("Wednesday, December 30"), [["Wednesday, December 30", "Friday, January 8", "Diane"]]);
  assert.deepEqual(await told("Friday, January 8"), []);
  // Also beside a promise that keeps the first day.
  assert.deepEqual(await (await run("2027-01-08", undefined, [thatDay("The cleaners come on Wednesday, December 30.")]))("Wednesday, December 30"), [["Wednesday, December 30", "Friday, January 8", "Diane"]]);
  // Back on the first day, that day is right. A move by hand before the conversation is over.
  assert.deepEqual(await (await run("2026-12-30"))("Wednesday, December 30"), []);
  assert.deepEqual(await (await run(undefined, "2027-01-08"))("Wednesday, December 30"), STAGERS_LINE);
});

stillDay("j7: a promise that names its own day in front of what the email says is told of the older day in a draft too", async () => {
  const D = "Tuesday, December 29";
  const run = async (says: string, description: string, others: Row[] = []) => {
    clean();
    await submit(await add(user, "Call", "text_upload", [{ ...PLUMBERS, statement: `Diane will email Dana Price at the bank by ${D}, ${says}.`, follow_up_date: "2026-12-29", suggested_task: { title: "Write to the bank", description, category: "Follow-up draft" } }, ...others]));
    const ticket = tables.tasks.find((t) => t.title === "Write to the bank") as Row;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await user("updateTask", { task_id: ticket.id, needed_by: "2026-12-30" });
    return (body: string) => toldOf(ticket.id, body);
  };
  const FORMS: [string, string] = [`saying Connie's signed tax forms will reach her from Diane by ${D} at 3 PM`, `Draft an email to Dana Price at the bank saying Connie Bell's signed tax forms will reach her from Diane by ${D} at 3 PM. Diane will review it and send it by ${D}.`];
  const told = await run(...FORMS);
  assert.deepEqual(await told(`Connie Bell's signed tax forms will reach you from me by ${D} at 3 PM.`), [[D, NEW_DAY, "Diane"]]);
  assert.deepEqual(await told(`Connie Bell's signed tax forms will reach you from me by ${NEW_DAY}.`), []);
  // Another promise that keeps the day, and somebody else's day in the same promise.
  const bank = await run(...FORMS, [{ ...PLUMBERS, statement: `Diane will send Dana Price Connie's bank statements by ${D}.`, follow_up_date: "2026-12-29", suggested_task: { title: "Send the statements", description: "All pages.", category: "Other" } }]);
  assert.deepEqual(await bank(`I will send you Connie's bank statements by ${D}.`), []);
  assert.deepEqual(await (await run(`asking for the closing on ${D}`, `Write to Dana about the closing. Diane will send it by ${D}.`))(`Could we close on ${D}?`), []);
});

stillDay("j22: the day somebody is called about the inspection is right beside the promise to call on that day", async () => {
  const D = "Wednesday, January 6";
  const call = await visitMoved(`Diane will call the inspector about the house on ${D}.`);
  for (const right of [`I will call the inspector about the home inspection on ${D}.`, `On ${D} I will call the inspector about the home inspection.`]) assert.deepEqual(await toldOf(call.id, right), [], right);
  for (const old of [VISIT_DRAFT, `I am writing to the inspector about the home inspection on ${D}.`, `The home inspection is on ${D}, so please call me before that.`]) assert.deepEqual(await toldOf(call.id, old), VISIT_LINE, old);
  // Nobody promised to call that day: then it may be the day of the inspection.
  const mail = await visitMoved(`Diane will email the inspector the gate code by ${D}.`);
  assert.deepEqual(await toldOf(mail.id, `I will call the inspector about the home inspection on ${D}.`), VISIT_LINE);
});

stillDay("k5: a draft that gives the older budget to a house on the tour is told nothing, and one that says it of the budget is", async () => {
  const budget = { section: "budget", tag: "Budget", statement: "Connie's budget is up to $600,000." };
  await submit(await add(user, "Call", "text_upload", [budget, { ...PLUMBERS, statement: "Diane will email Connie about the tour of 9 Oak Street, listed at $600,000, by Monday, December 28.", suggested_task: { title: "Write the tour email", description: "Say that 9 Oak Street is listed at $600,000.", category: "Follow-up draft" } }]));
  const [ticket] = tables.tasks;
  answer = { draft: "Hello.", gaps: [] };
  await redraft(ticket.id);
  await submit(await add(user, "Second call", "text_upload", [{ ...budget, statement: "Connie's budget is up to $650,000.", supersedes_id: tables.facts[0].id, change_type: "changed" }]));
  assert.deepEqual(await toldOf(ticket.id, "Our tour of 9 Oak Street is on Monday, December 28. It is listed at $600,000."), []);
  assert.deepEqual(await toldOf(ticket.id, "9 Oak Street is listed at $600,000."), []);
  assert.deepEqual(await toldOf(ticket.id, "9 Oak Street is listed at $600,000. Your budget is $600,000."), [["$600,000", "$650,000", true]]);
});

stillDay("k6: a note that still gives the older day to the very thing that moved does not keep the line away, and one that gives it to another thing does", async () => {
  const [D, N] = ["Wednesday, January 6 at 10 AM", "Friday, January 8 at 9 AM"];
  const EMAIL: Row = { section: "next_steps", tag: "User", subject: "Diane", statement: `Diane will email Abe Lowe by Monday, December 28 to confirm the home inspection at 31 Alder Lane on ${D}.`, follow_up_date: "2026-12-28", suggested_task: { title: "Draft the email to Abe Lowe confirming the home inspection", description: `Draft the email to Abe Lowe confirming the home inspection at 31 Alder Lane on ${D}, for Diane to review and send.`, category: "Follow-up draft" } };
  const HOME: Row = { section: "next_steps", tag: "Client", subject: "Connie", statement: `Connie will be home for the home inspection at 31 Alder Lane on ${D}.`, follow_up_date: "2027-01-06" };
  const said = (statement: string, section = "people"): Row => ({ section, tag: "Other", statement });
  const ABE = said(`Abe Lowe is the home inspector for 31 Alder Lane, with the inspection set for ${D}.`);
  const LINE = [["Wednesday, January 6", "Friday, January 8", true]];
  const draft = (thing: string) => `I am writing to confirm the ${thing} on Wednesday, January 6 at 10 AM.`;
  /** The first conversation, and the note that the second one replaces. */
  const run = async (others: Row[], moves: Row, second: Row[] = []) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [EMAIL, moves, ...others]));
    const [ticket] = tables.tasks;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await submit(await add(user, "Second call", "text_upload", [{ ...moves, statement: moves.statement.replace(D, N), ...(moves.follow_up_date ? { follow_up_date: "2027-01-08" } : {}), supersedes_id: (tables.facts.find((f) => f.statement === moves.statement) as Row).id, change_type: "changed" }, ...second]));
    const { task } = await va("getTask", { task_id: ticket.id });
    assert.ok(amountParts(task.description, task.changed_since, [], "2026-12-26", task as Task).some((p) => p.now), "the instruction strikes it");
    return (body: string) => toldOf(ticket.id, body);
  };
  const TIMELINE = said(`The home inspection at 31 Alder Lane is on ${D}.`, "timeline");
  for (const [others, moves] of [[[ABE], HOME], [[ABE, TIMELINE], HOME], [[ABE, HOME], TIMELINE], [[said(`The inspection is on ${D}.`, "timeline")], HOME]] as [Row[], Row][]) {
    const told = await run(others, moves);
    assert.deepEqual(await told(draft("home inspection")), LINE, others[0].statement);
    assert.deepEqual(await told(draft("home inspection").replace("Wednesday, January 6 at 10 AM", N)), []);
  }
  // The newer conversation may say itself which day is over.
  for (const x of [said("Should the email to Abe confirm the new Friday, January 8 at 9 AM inspection instead of Wednesday, January 6?", "questions"), said("The home inspection at 31 Alder Lane moved from Wednesday, January 6 to Friday, January 8 at 9 AM.", "timeline")]) assert.deepEqual(await (await run([ABE], HOME, [x]))(draft("home inspection")), LINE, x.statement);
  // Another thing on that day, the inspection of another house, and one note that gives the day to two things.
  for (const [other, right] of [
    [`The appraisal at 31 Alder Lane is on ${D}.`, "appraisal"],
    [`The septic inspection at 31 Alder Lane is on ${D}.`, "septic inspection"],
    [`The home inspection at 9 Oak Street is on ${D}.`, "home inspection at 9 Oak Street"],
    [`The home inspection and the appraisal are on ${D}.`, "appraisal"],
    [`The appraisal and the home inspection are on ${D}.`, "appraisal"],
  ]) assert.deepEqual(await (await run([ABE, said(other, "timeline")], HOME))(draft(right)), [], other);
});

stillDay("k6: the same where the User corrects the day in the promise of the request itself", async () => {
  const D = "Wednesday, January 6 at 10 AM";
  const statement = `Diane will email Abe Lowe to confirm the home inspection at 31 Alder Lane on ${D}.`;
  const run = async (other: string) => {
    clean();
    const event = await add(user, "First call", "text_upload", [{ section: "next_steps", tag: "User", subject: "Diane", statement, follow_up_date: "2027-01-06", suggested_task: { title: "Draft the email to Abe Lowe confirming the home inspection", description: `Draft the email to Abe Lowe confirming the home inspection at 31 Alder Lane on ${D}, for Diane to review and send.`, category: "Follow-up draft" } }, { section: "people", tag: "Other", statement: other }]);
    const [ticket] = tables.tasks;
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    await user("correctFact", { fact_id: (tables.facts.find((f) => f.statement === statement) as Row).id, statement: statement.replace(D, "Friday, January 8 at 9 AM"), follow_up_date: "2027-01-08" });
    await submit(event);
    return (body: string) => toldOf(ticket.id, body);
  };
  assert.deepEqual(await (await run(`Abe Lowe is the home inspector for 31 Alder Lane, with the inspection set for ${D}.`))("The home inspection is on Wednesday, January 6."), [["Wednesday, January 6", "Friday, January 8", false]]);
  assert.deepEqual(await (await run(`Abe Lowe has the septic inspection set for ${D}.`))("The septic inspection is on Wednesday, January 6."), []);
});

/** A recap that says the deadlines of two other promises again, and an email that says none. */
const [NET_29, LIST_31, RECAP_28, PRICE_28] = [
  ["Diane will send Gail the net sheet by Tuesday, December 29.", "2026-12-29", "Prepare the net sheet"],
  ["Diane will send Gail the listing description for 14 Birch Court by Thursday, December 31.", "2026-12-31", "Write the listing description"],
  ["Diane will send Gail a short recap email by Monday, December 28, confirming the net sheet by Tuesday, December 29 and the listing description by Thursday, December 31.", "2026-12-28", "Draft the recap email"],
  ["Diane will email Gail by Monday, December 28 to confirm the list price.", "2026-12-28", "Draft the confirmation email"],
].map(([statement, follow_up_date, title]): Row => ({ section: "next_steps", tag: "User", subject: "Diane", statement, follow_up_date, suggested_task: { title, description: `${title}, for Diane to send to Gail.`, category: "Other" } }));

stillDay("k1: a recap that only says the deadline of another promise again does not hide that this one was moved", async () => {
  const run = async (own: Row, talk: boolean, others: Row[] = []) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [NET_29, LIST_31, RECAP_28, PRICE_28, ...others]));
    const at = (title: string) => tables.tasks.find((t) => t.title === title) as Row;
    const ticket = at(own.suggested_task.title);
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    if (talk) await submit(await add(user, "Second call", "text_upload", ([[NET_29, "Tuesday, December 29", "Monday, January 4", "2027-01-04"], [LIST_31, "Thursday, December 31", "Tuesday, January 5", "2027-01-05"]] as [Row, string, string, string][]).map(([n, was, now, day]) => ({ ...n, statement: n.statement.replace(was, now), follow_up_date: day, suggested_task: undefined, supersedes_id: (tables.facts.find((f) => f.statement === n.statement) as Row).id, change_type: "changed" }))));
    else for (const [n, day] of [[NET_29, "2027-01-04"], [LIST_31, "2027-01-05"]] as [Row, string][]) await user("updateTask", { task_id: at(n.suggested_task.title).id, needed_by: day });
    return (body: string) => toldOf(ticket.id, body);
  };
  for (const own of [RECAP_28, PRICE_28]) for (const talk of [false, true]) {
    const by = talk ? true : "Diane";
    const told = await run(own, talk);
    assert.deepEqual(await told("I will send you the net sheet by Tuesday, December 29."), [["Tuesday, December 29", "Monday, January 4", by]], own.statement);
    assert.deepEqual(await told("I will send you the listing description by Thursday, December 31."), [["Thursday, December 31", "Tuesday, January 5", by]]);
    assert.deepEqual(await told("I will send you the net sheet by Monday, January 4 and the listing description by Tuesday, January 5. This recap is for Monday, December 28."), []);
    // What is due that day by itself keeps it for its own words.
    assert.deepEqual(await (await run(own, talk, [{ section: "next_steps", tag: "User", subject: "Diane", statement: "Diane will send Gail the repair list by Tuesday, December 29.", follow_up_date: "2026-12-29" }]))("I will send you the repair list by Tuesday, December 29."), []);
  }
  // A note that needs the same thing by that day has a reason of its own.
  assert.deepEqual(await (await run(PRICE_28, false, [{ section: "timeline", tag: "Other", statement: "The lender needs the net sheet by Tuesday, December 29." }]))("I will send you the net sheet by Tuesday, December 29."), []);
});

test("k1: only the very thing in front of its deadline is the other promise said again", () => {
  const left = (sentence: string, promise = NET_29.statement, day = "2026-12-29") => withoutRepeated(sentence, promise, day, "2026-12-26");
  for (const s of ["confirming the net sheet by Tuesday, December 29.", "to confirm that Gail gets the net sheet by Tuesday, December 29.", "to confirm that Diane will send Gail the net sheet by Tuesday, December 29.", "saying the net sheet is ready by Tuesday, December 29.", "confirming the listing description by Thursday, December 31 and the net sheet by Tuesday, December 29."]) assert.doesNotMatch(left(`Diane will email Gail, ${s}`), /December 29/, s);
  assert.equal(left(RECAP_28.statement, LIST_31.statement, "2026-12-31"), "Diane will send Gail a short recap email by Monday, December 28, confirming the net sheet by Tuesday, December 29 and .");
  for (const s of ["confirming the price sheet by Tuesday, December 29.", "confirming the net sheet for 9 Oak Street by Tuesday, December 29.", "confirming the net sheet and the repair list by Tuesday, December 29.", "confirming the repair list and the net sheet by Tuesday, December 29.", "saying that Tom will send the net sheet by Tuesday, December 29.", "saying that Gail signs the net sheet by Tuesday, December 29.", "confirming the net sheet on Tuesday, December 29."]) assert.match(left(`Diane will email Gail, ${s}`), /December 29/, s);
});

stillDay("k3: of a promise moved by hand after an earlier move, every day it had before is told, and a day it was moved back to is not", async () => {
  const STG = { ...TWO_STAGERS, suggested_task: { ...TWO_STAGERS.suggested_task, title: "Find two home stagers" } } as Row;
  const line = (day: string) => `I will send you the names of two home stagers by ${day}.`;
  const [W, M, T, F] = ["Wednesday, December 30", "Monday, January 4", "Tuesday, January 5", "Friday, January 8"];
  const DAY: Record<string, string> = { [W]: "2026-12-30", [M]: "2027-01-04", [T]: "2027-01-05", [F]: "2027-01-08" };
  /** talk: a conversation gives it Tuesday, January 5 after the first of these days. */
  const run = async (own: string, days: string[], talk = false, others: Row[] = []) => {
    clean();
    await submit(await add(user, "First call", "text_upload", [CLEAR_LIST, STG, ...others]));
    const at = (title: string) => tables.tasks.find((t) => t.title === title) as Row;
    const ticket = at(own);
    answer = { draft: "Hello.", gaps: [] };
    await redraft(ticket.id);
    if (talk) await submit(await add(user, "Second call", "text_upload", [{ ...STG, statement: STAGERS_NOW, follow_up_date: DAY[T], suggested_task: undefined, supersedes_id: (tables.facts.find((f) => f.statement === STG.statement) as Row).id, change_type: "changed" }]));
    for (const day of days) await user("updateTask", { task_id: at(STG.suggested_task.title).id, needed_by: DAY[day] });
    return (day: string) => toldOf(ticket.id, line(day));
  };
  for (const own of [CLEAR_LIST.suggested_task.title, STG.suggested_task.title]) {
    const twice = await run(own, [T, F]);
    for (const day of [W, T]) assert.deepEqual(await twice(day), [[day, F, "Diane"]], `${own}: ${day}`);
    assert.deepEqual(await twice(F), []);
    const three = await run(own, [M, T, F]);
    for (const day of [W, M, T]) assert.deepEqual(await three(day), [[day, F, "Diane"]], `${own}: ${day}`);
    // Back on a day it had: that one is right, and the one in between is over.
    const back = await run(own, [T, W]);
    assert.deepEqual([await back(W), await back(T)], [[], [[T, W, "Diane"]]], own);
    const again = await run(own, [M, T, M]);
    assert.deepEqual([await again(M), await again(T), await again(W)], [[], [[T, M, "Diane"]], [[W, M, "Diane"]]], own);
    // By a conversation, and by hand after that.
    const after = await run(own, [F], true);
    for (const day of [W, T]) assert.deepEqual(await after(day), [[day, F, "Diane"]], `${own}, a conversation: ${day}`);
    assert.deepEqual(await after(F), []);
    const returned = await run(own, [W], true);
    assert.deepEqual([await returned(W), await returned(T)], [[], [[T, W, "Diane"]]], own);
  }
  // Another thing that has the day in between, or had it once, keeps it for its own words. Without one the day alone is enough.
  const OPEN: Row = { section: "timeline", tag: "Other", statement: `The photo session is on ${T}.` };
  const beside = async (own: string, gone: boolean) => {
    await run(own, [T, F], false, [OPEN]);
    if (gone) await submit(await add(user, "Third call", "text_upload", [{ ...OPEN, statement: "The photo session is on Thursday, January 14.", supersedes_id: (tables.facts.find((f) => f.statement === OPEN.statement) as Row).id, change_type: "changed" }]));
    const { draft } = await va("getTask", { task_id: (tables.tasks.find((t) => t.title === own) as Row).id });
    return (body: string) => stillThere(body, draft.corrected_away).filter((c: Row) => c.moved).map((c: Row) => [c.is, c.now]);
  };
  for (const own of [CLEAR_LIST.suggested_task.title, STG.suggested_task.title]) for (const gone of [false, true]) {
    const told = await beside(own, gone);
    assert.deepEqual([told(`The photo session is on ${T}.`), told(line(T))], [[], [[T, F]]], `${own}, ${gone}`);
  }
  assert.deepEqual(await (await run(STG.suggested_task.title, [T, F]))(T), [[T, F, "Diane"]]);
  await run(STG.suggested_task.title, [T, F]);
  assert.deepEqual(await toldOf((tables.tasks.find((t) => t.title === STG.suggested_task.title) as Row).id, `You will have it by ${T}.`), [[T, F, "Diane"]]);
});

/* ---------- Round 30: a newer conversation that is with the lead ---------- */

stillDay("es-es-1, also-p6: while the newer conversation is escalated a request still has its change, and home does not go back to the older day", async () => {
  const PRICE = { section: "budget", tag: "Budget", statement: "Connie will list the house at $640,000." };
  const PHOTOS = { section: "timeline", tag: "Other", statement: "The photo session is on Monday, December 28.", follow_up_date: "2026-12-28" };
  const first = await add(user, "First call", "text_upload", [PRICE, PHOTOS]);
  await user("correctFact", { fact_id: factOf(first).id, statement: "Connie will list the house at $645,000." });
  await submit(first);
  const ticket = await user("createTask", { project_id: PROJECT, title: "Write the listing email", description: "Say that the house is listed at $645,000." });
  const second = await add(user, "Second call", "text_upload", [
    { ...PRICE, statement: "Connie will list the house at $629,000.", change_type: "changed", changed_from: "$645,000", supersedes_id: factOf(first).id },
    { ...PHOTOS, statement: "The photo session is on Wednesday, December 30.", follow_up_date: "2026-12-30", change_type: "changed", supersedes_id: factOf(first, 1).id },
  ]);
  await user("correctFact", { fact_id: factOf(second).id, statement: "Connie will list the house at $625,000." });
  const changes = async (who: typeof user) => (await who("getTask", { task_id: ticket.id })).task.changed_since.map((c: Row) => [c.statement, c.checked, c.by_user]);
  const coming = async () => (await listOf())[0].coming.map((c: Row) => c.day);
  const before = [await changes(user), await changes(va), await coming()];
  const both = [["Connie will list the house at $625,000.", false, true], ["The photo session is on Wednesday, December 30.", false, false]];
  assert.deepEqual(before, [both, both, ["2026-12-30"]]);
  await va("escalateEvent", { event_id: second, note: "Two prices." });
  assert.deepEqual([await changes(user), await changes(va)], before.slice(0, 2));
  // The older day was replaced, so it does not come back meanwhile.
  assert.deepEqual(await coming(), []);
  await va("reopenEvent", { event_id: second });
  assert.deepEqual([await changes(user), await changes(va), await coming()], before);
});

stillDay("es-es-2: work that was taken back stands on home until the User has opened the request", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Write the repair request" });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  const tick = () => { clock += 60000; mock.timers.setTime(clock); };
  const deliver = () => { tick(); Object.assign(row, { status: "delivered", delivered_at: new Date(clock).toISOString() }); const file = { id: randomUUID(), project_id: PROJECT, task_id: task.id, kind: "deliverable", status: "delivered", name: "Repair request.txt", path: null, url: "https://example.com", uploaded_by: VA.id, uploaded_role: "va", created_at: row.delivered_at }; tables.files.push(file); return file; };
  const kinds = async () => (await onHome()).filter((w) => w.id === task.id).map((w) => [w.kind, w.text, w.by ?? null]);
  const open = async (who = user) => { tick(); await who("getTask", { task_id: task.id }); };
  const file = deliver();
  await open();
  row.agent_feedback = "used_as_is";
  // Opened again, and she looks before the file goes.
  row.status = "in_progress";
  await open();
  assert.deepEqual(await kinds(), []);
  tick();
  await va("deleteFile", { file_id: file.id });
  const TOLD = [["taken_back", "Write the repair request", "Patrick"]];
  assert.deepEqual(await kinds(), TOLD);
  // The client page does not say that Patrick wrote, and a look of the VA changes nothing.
  assert.equal("wrote" in (await user("getProject", { project_id: PROJECT })).tasks[0], false);
  await open(va);
  assert.deepEqual(await kinds(), TOLD);
  // A message beside it is one row.
  tick();
  await va("sendTaskMessage", { task_id: task.id, body: "I found a mistake in it." });
  assert.deepEqual((await kinds()).map((k) => k[0]), ["wrote"]);
  await open();
  assert.deepEqual(await kinds(), []);
  // Again, and then the new version is there.
  const second = deliver();
  row.status = "in_progress";
  tick();
  await va("deleteFile", { file_id: second.id });
  assert.deepEqual(await kinds(), TOLD);
  row.agent_feedback = null;
  const third = deliver();
  assert.deepEqual((await kinds()).map((k) => k[0]), ["ready"]);
  // Without a message, opening it is enough.
  row.status = "in_progress";
  tick();
  await va("deleteFile", { file_id: third.id });
  assert.deepEqual(await kinds(), TOLD);
  await open();
  assert.deepEqual(await kinds(), []);
});

stillDay("hn2-4: that the work was taken back is said also when an older message was never opened, and what the VA wrote since the reopening stays", async () => {
  const task = await user("createTask", { project_id: PROJECT, title: "Make a flyer" });
  const row = tables.tasks.find((t) => t.id === task.id) as Row;
  const tick = () => { clock += 60000; mock.timers.setTime(clock); };
  const home = async () => (await onHome()).filter((w) => w.id === task.id).map((w) => w.kind);
  const wrote = async () => ((await user("getProject", { project_id: PROJECT })).tasks as Row[]).find((t) => t.id === task.id)?.wrote ?? null;
  const say = async (body: string) => { tick(); await va("sendTaskMessage", { task_id: task.id, body }); };
  const deliver = async () => {
    tick();
    const file = { id: randomUUID(), project_id: PROJECT, task_id: task.id, kind: "deliverable", status: "draft", name: "Flyer.pdf", path: null, url: "https://example.com", uploaded_by: VA.id, uploaded_role: "va", created_at: new Date(clock).toISOString() };
    tables.files.push(file);
    if (row.status === "received") row.status = "in_progress";
    await va("deliverTask", { task_id: task.id });
    return file.id;
  };
  const reopen = async () => { tick(); await va("setTaskFeedback", { task_id: task.id, feedback: "revision_requested" }); };
  const remove = async (id: string) => { tick(); await va("deleteFile", { file_id: id }); };
  await say("I start on this now.");
  assert.deepEqual(await home(), ["wrote"]);
  const first = await deliver();
  await reopen();
  await remove(first);
  assert.deepEqual([await home(), await wrote()], [["taken_back"], null]);
  // Words written after it are the newer thing, and opening it ends both.
  await say("The new one comes today.");
  assert.deepEqual(await home(), ["wrote"]);
  tick();
  await user("getTask", { task_id: task.id });
  assert.deepEqual(await home(), []);
  // A question asked after the reopening is not lost when the old file goes after it.
  const second = await deliver();
  await reopen();
  await say("Which photo do you want on it?");
  const mark = await wrote();
  assert.ok(mark);
  await remove(second);
  assert.deepEqual([await home(), await wrote()], [["wrote"], mark]);
  // Cancelled and opened again since: the question is still what she has not read.
  tick();
  await va("cancelTask", { task_id: task.id, reason: "Sent to the printer." });
  tick();
  await va("reopenTask", { task_id: task.id });
  assert.deepEqual(await home(), ["wrote"]);
  // Delivered, opened again and taken back once more: now that is the newer thing.
  const third = await deliver();
  await reopen();
  await remove(third);
  assert.deepEqual(await home(), ["taken_back"]);
});

test("eu-F4: a file of hers that nobody can read waits on home until it is added again or removed", async () => {
  const at = (minute: number) => new Date(Date.parse("2026-12-26T02:00:00Z") + minute * 60000).toISOString();
  const talkOf = (title: string, more: Row = {}) => {
    const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title, source: "transcript_upload", status: "failed", event_type: "call", audio_path: null, source_path: "a/x.docx", occurred_at: at(1), created_at: at(1), error: "This file could not be read.", settles: [], ...more };
    tables.events.push(row);
    return row;
  };
  const waits = async () => (await onHome()).filter((w) => w.kind === "unread").map((w) => [w.id, w.text]);
  const hers = talkOf("broken");
  // Of the VA, one that is read again by itself, and an email.
  const [other] = [talkOf("From Patrick", { created_by: VA.id }), talkOf("Walk", { error: "Reading was not finished." }), talkOf("Mail", { source: "email" })];
  assert.deepEqual(await waits(), [[hers.id, "broken"]]);
  assert.deepEqual((await user("getProject", { project_id: PROJECT })).failedUploads.filter((f: Row) => f.by_user && f.unreadable).map((f: Row) => f.id), [hers.id]);
  tables.projects[0].archived_at = at(5);
  assert.deepEqual(await waits(), []);
  tables.projects[0].archived_at = null;
  // Added again under its name, and that one gone.
  const again = talkOf("broken", { status: "ready", error: null, created_at: at(2) });
  assert.deepEqual(await waits(), []);
  tables.events = tables.events.filter((e) => e !== again);
  await assert.rejects(user("deleteEvent", { event_id: other.id }), /Ask Patrick to delete it/);
  await user("deleteEvent", { event_id: hers.id });
  assert.deepEqual(await waits(), []);
});

test("hm2-3: a recording without speech and a screenshot without text ask the User for another copy, and the VA can still try again", async () => {
  const at = "2026-12-26T02:01:00.000Z";
  const talkOf = (title: string, error: string, more: Row = {}) => {
    const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title, source: "recording", status: "failed", event_type: "call", audio_path: "a/x.m4a", source_path: null, occurred_at: at, created_at: at, error, settles: [], ...more };
    tables.events.push(row);
    return row;
  };
  const silent = talkOf("Walk through", "There is no speech in this recording. Ask for another copy.");
  const picture = talkOf("Texts of Sunday", "There is no text in this file. Ask for another copy.", { source: "text_thread", audio_path: null, source_path: "a/x.png" });
  const slip = talkOf("Kitchen talk", "We could not read this conversation.");
  const byVa = talkOf("From the VA", silent.error, { created_by: VA.id });
  // Nothing of it is kept that a second try could read.
  const gone = talkOf("Porch texts", "The file is missing. Delete this and add it again.", { source: "text_upload", audio_path: null, source_path: "a/y.png" });
  assert.deepEqual((await onHome()).filter((w) => w.kind === "unread").map((w) => w.id).sort(), [silent.id, picture.id, gone.id].sort());
  const page = async (who: typeof user) => ((await who("getProject", { project_id: PROJECT })).failedUploads as Row[]).filter((f) => f.unreadable).map((f) => f.id).sort();
  assert.deepEqual(await page(user), [silent.id, picture.id, byVa.id, gone.id].sort());
  assert.deepEqual(await page(va), []);
  const queue = await va("vaQueue", { agent_id: USER.id });
  assert.deepEqual([silent, picture, slip, gone].map((row) => "no_retry" in (queue.processing as Row[]).find((e) => e.id === row.id)!), [false, false, false, false]);
});

test("R71: home gets what could not be read and does not wait on the User, and which of it another copy ends", async () => {
  const at = "2026-12-26T02:01:00.000Z";
  const talkOf = (title: string, error: string, more: Row = {}) => {
    const row: Row = { id: randomUUID(), project_id: PROJECT, agent_id: USER.id, created_by: USER.id, title, source: "note", status: "failed", event_type: "note", audio_path: null, source_path: null, occurred_at: at, created_at: at, error, settles: [], ...more };
    tables.events.push(row);
    return row;
  };
  const card = async () => (await user("listProjects", {}) as unknown as Row[]).find((p) => p.id === PROJECT) as Row;
  assert.deepEqual((await card()).not_read, []);
  const slip = talkOf("Note about Ruth", "We could not read this conversation.");
  const byVa = talkOf("From the VA", "This file could not be read. Ask for another copy.", { created_by: VA.id, source_path: "a/x.docx" });
  const lost = talkOf("Offer letter", "This file could not be read. Ask for another copy.", { source_path: "a/y.docx" });
  talkOf("Closing date", "We could not read this conversation.", { source: "email", created_by: null });
  // The one to add again is said once, in what waits. Nobody is told of the email.
  const home = await card();
  assert.deepEqual([...home.not_read].sort((a: Row, b: Row) => a.title.localeCompare(b.title)), [{ id: byVa.id, title: "From the VA", unreadable: true }, { id: slip.id, title: "Note about Ruth" }]);
  assert.deepEqual(home.waiting.filter((w: Row) => w.kind === "unread").map((w: Row) => w.id), [lost.id]);
  assert.equal(home.failed_events, 3);
  // Home and the page of the client say the same of each.
  const page = (await user("getProject", { project_id: PROJECT })).failedUploads as Row[];
  assert.deepEqual(page.map((f) => [f.id, !!f.unreadable]).sort(), [[slip.id, false], [byVa.id, true], [lost.id, true]].sort());
  // Tried again it is gone while it is read, and it waits on the User once no try can help.
  slip.status = "extracting";
  assert.deepEqual((await card()).not_read.map((f: Row) => f.id), [byVa.id]);
  Object.assign(slip, { status: "failed", error: "There is no text in this file. Ask for another copy." });
  const after = await card();
  assert.deepEqual([after.not_read.map((f: Row) => f.id), after.waiting.filter((w: Row) => w.kind === "unread").map((w: Row) => w.id).sort()], [[byVa.id], [slip.id, lost.id].sort()]);
  // Several stand in the order of the client's page, so that a press on home marks the first of them there.
  const [older, newer] = ["1", "2"].map((n) => talkOf(`Talk ${n}`, "We could not read this conversation.", { id: `0000000${n}-0000-4000-8000-000000000000`, occurred_at: `2026-12-2${n}T02:01:00.000Z` }));
  const inOrder = ((await user("getProject", { project_id: PROJECT })).failedUploads as Row[]).map((f) => f.id).filter((id) => [older.id, newer.id].includes(id));
  assert.deepEqual([inOrder, (await card()).not_read.map((f: Row) => f.id).filter((id: string) => inOrder.includes(id))], [[newer.id, older.id], inOrder]);
  // Staff read of it on their own pages, and nobody is told of it for a past client.
  assert.equal("not_read" in (await va("listProjects", { agent_id: USER.id }) as unknown as Row[]).find((p) => p.id === PROJECT)!, false);
  const project = tables.projects.find((p) => p.id === PROJECT) as Row;
  project.archived_at = at;
  assert.equal((await card()).not_read.length, 0);
  project.archived_at = null;
});

test("es3-2: a question that was answered already closes the older one it replaces", async () => {
  const OLD = { section: "questions", statement: "Is the porch fixed before the photographer comes on Tuesday, January 5 at 1 PM?" };
  const NEW = { section: "questions", statement: "Is the porch fixed before the photographer comes on Thursday, January 7 at 1 PM?" };
  const asks = async (over: Row = {}) => {
    clean();
    const first = await add(user, "First meeting", "text_upload", [OLD]);
    await submit(first);
    const old = factOf(first);
    const second = await add(user, "Connie called", "text_upload", [{ ...NEW, ...over, supersedes_id: old.id }]);
    return { old, second, note: factOf(second), ticked: async () => ((await va("getEvent", { event_id: second })).event.settles as string[]).includes(old.id) };
  };
  const { old, second, note, ticked } = await asks();
  const saved = await va("setVerdict", { fact_id: note.id, verdict: "declined", from: "pending" });
  assert.deepEqual([saved.settles, await ticked()], [[old.id], true]);
  // The same press once more, and the way back and forth.
  assert.deepEqual((await va("setVerdict", { fact_id: note.id, verdict: "declined", from: "pending" })).settles, [old.id]);
  await va("setVerdict", { fact_id: note.id, verdict: "pending" });
  await va("setVerdict", { fact_id: note.id, verdict: "declined" });
  await submit(second, [note.id]);
  assert.ok(old.resolved_at);

  // The VA took the older one off the list by hand before: it stays open.
  const kept = await asks();
  await va("updateEventMeta", { event_id: kept.second, tick: kept.old.id, on: false });
  await va("setVerdict", { fact_id: kept.note.id, verdict: "declined" });
  assert.equal(await kept.ticked(), false);
  await submit(kept.second, [kept.note.id]);
  assert.equal(kept.old.resolved_at, null);

  // A note that is no question and is declined still answers nothing.
  const other = await asks({ section: "risks", statement: "The porch may not be fixed before Thursday, January 7." });
  await va("setVerdict", { fact_id: other.note.id, verdict: "declined" });
  assert.equal(await other.ticked(), false);
});
