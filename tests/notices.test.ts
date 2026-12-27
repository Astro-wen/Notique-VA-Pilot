import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Notice, Profile } from "@/lib/types";
import { makePhone, makeSiteKey } from "./phone.mjs";

// The notices to the User, from the VA's button to what her phone shows. The real handlers run against a database held
// in memory. The push services and the mail service are answered from here, and the clock stands where a test sets it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
let tick = 0;
/** What the push service of this address answers next, 201 when nothing is set. "silent" never answers. */
let push: Record<string, (number | "silent")[]> = {};
let pushed: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
let mailed: { to: string; subject?: string; text: string }[] = [];
let mailAnswer = 200;
let logged: string[] = [];

const KEYS: Record<string, string> = { push_devices: "endpoint", job_runs: "name", contact_prefs: "agent_id" };
const stamp = () => new Date(Date.now() + (tick += 1)).toISOString();

function passes(row: Row, column: string, expr: string): boolean {
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  const [table, field] = column.split("->>");
  const raw = field ? row[table]?.[field] : row[column];
  const value = raw === null || raw === undefined ? null : String(raw);
  if (expr === "is.null") return value === null;
  const [op, wanted] = [expr.slice(0, expr.indexOf(".")), expr.slice(expr.indexOf(".") + 1)];
  if (value === null) return false;
  if (op === "eq") return value === wanted;
  if (op === "neq") return value !== wanted;
  if (op === "lt") return value < wanted;
  if (op === "lte") return value <= wanted;
  if (op === "gt") return value > wanted;
  if (op === "gte") return value >= wanted;
  if (op === "in") return wanted.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  throw new Error(`unknown filter ${column}=${expr}`);
}

function database(url: URL, init: RequestInit | undefined): Response {
  const name = url.pathname.slice("/rest/v1/".length);
  if (!tables[name]) throw new Error(`unexpected table ${name}`);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const filters = [...url.searchParams].filter(([k]) => !["select", "order", "columns", "limit", "offset", "or", "on_conflict"].includes(k));
  let out = tables[name].filter((r) => filters.every(([k, v]) => passes(r, k, v)));
  if (method === "POST") {
    out = (Array.isArray(body) ? body : [body]).map((sent: Row) => {
      const same = KEYS[name] && tables[name].find((r) => r[KEYS[name]] === sent[KEYS[name]]);
      if (same) return Object.assign(same, sent);
      const at = stamp();
      const row = { id: randomUUID(), at, created_at: at, ...(name === "notifications" ? { channel: null, recipient: null, subject: null, task_id: null, event_id: null } : {}), ...sent };
      tables[name].push(row);
      return row;
    });
  }
  if (method === "PATCH") for (const r of out) Object.assign(r, body);
  if (method === "DELETE") tables[name] = tables[name].filter((r) => !out.includes(r));
  const [column, direction] = (url.searchParams.get("order") ?? "").split(/[.,]/);
  if (column) out = [...out].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (direction === "desc" ? -1 : 1));
  if (method === "GET") out = out.slice(0, Number(url.searchParams.get("limit") ?? 1000));
  const single = (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", message: "no single row" }, { status: 406 });
  // As it is now, not as it is once somebody else has changed it.
  return Response.json(single ? out[0] : out, { status: method === "POST" ? 201 : 200 });
}

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "database.invalid") return database(url, init);
  if (url.hostname === "api.resend.com") {
    const { to, subject, text } = JSON.parse(String(init?.body));
    mailed.push({ to: to[0], subject, text });
    return Response.json({}, { status: mailAnswer });
  }
  if (url.hostname === "api.twilio.com") {
    const form = new URLSearchParams(String(init?.body));
    mailed.push({ to: form.get("To") ?? "", text: form.get("Body") ?? "" });
    return Response.json({}, { status: 201 });
  }
  pushed.push({ url: url.href, headers: init?.headers as Record<string, string>, body: init?.body as Uint8Array });
  const status = push[url.href]?.shift() ?? 201;
  if (status === "silent") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  return new Response(null, { status });
};

const { handlers, sendMorningBriefs } = await import("@/lib/server/rpc");
const { sendAllDue, sendDue, sendOn } = await import("@/lib/server/notices");
const { deviceFrom, sendPush } = await import("@/lib/server/push");
const { outOfNight } = await import("@/lib/server/time");
const { severalWords } = await import("@/lib/server/notify");

const person = (role: Profile["role"], name: string, timezone: string) => ({ id: randomUUID(), role, name, email: `${name.split(" ")[0].toLowerCase()}@example.invalid`, timezone }) as unknown as Profile;
// She is in New York and he is in Manila.
const RUTH = person("agent", "Ruth Avery", "America/New_York");
const PATRICK = person("va", "Patrick Hale", "Asia/Manila");
const NELL = person("va", "Nell Ortiz", "Asia/Manila");
const ADMIN = person("admin", "Ada Boss", "America/Los_Angeles");
const PROJECT = randomUUID();
// What a handler and an answer of the memory hold are the same rows, so a copy is what a test compares.
const call = async (who: Profile, name: string, args: Row = {}) => JSON.parse(JSON.stringify((await handlers[name]({ profile: who }, args)) ?? null)) as Row;

const NOON = "2026-12-29T17:00:00.000Z";
const at = (iso: string) => mock.timers.setTime(Date.parse(iso));
const wait = (ms: number) => mock.timers.setTime(Date.now() + ms);
const MINUTES = 60000;
let phone = makePhone();
/** What her phones showed, oldest first. */
const shown = () => pushed.map((p) => phone.read(p.body).notification as { title: string; body: string; navigate: string; tag: string });
const send = () => sendDue(RUTH.id, new Date(), 0);
const states = () => tables.notifications.map((n) => `${n.kind} ${n.status}`);
const noticeOf = async (task: Row): Promise<Notice | null> => (await call(PATRICK, "getTask", { task_id: task.id })).notice as Notice | null;

function request(title: string, status = "in_progress"): Row {
  const row = { id: randomUUID(), number: 1, project_id: PROJECT, agent_id: RUTH.id, title, description: "", status, category: "Research", origin_fact_id: null, origin_event_id: null, created_by: RUTH.id, requested_via: "in_app", logged_ms: 0, timer_started_at: null, eta: null, delivered_at: null, agent_feedback: null, created_at: "2026-12-28T15:00:00.000Z" };
  tables.tasks.push(row);
  return row;
}
const ask = (task: Row, body = "Which three homes?", who = PATRICK) => call(who, "sendTaskMessage", { task_id: task.id, body, ask: true });
const write = (task: Row, body = "I start today.", who = PATRICK) => call(who, "sendTaskMessage", { task_id: task.id, body });
async function deliver(task: Row, who = PATRICK) {
  tables.files.push({ id: randomUUID(), task_id: task.id, project_id: PROJECT, name: `${task.title} list.pdf`, kind: "deliverable", status: "draft", created_at: stamp() });
  await call(who, "deliverTask", { task_id: task.id });
}
const reopen = (task: Row) => call(PATRICK, "setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
const opens = (task: Row) => call(RUTH, "getTask", { task_id: task.id });

/** A conversation the VA is about to submit, with this many notes left for her. */
function conversation(left: number): { id: string; notes: Row[] } {
  const id = randomUUID();
  tables.events.push({ id, project_id: PROJECT, agent_id: RUTH.id, source: "note", status: "in_review", title: "Kim called", occurred_at: "2026-12-29T15:00:00Z", created_at: "2026-12-29T15:00:00Z", submitted_at: null, checks: {}, review_ms: 0, settles: [] });
  const note = (verdict: string, n: number) => ({ id: randomUUID(), event_id: id, project_id: PROJECT, section: "client", tag: null, statement: `Note ${n}.`, verdict, verified_by: PATRICK.id, verified_at: stamp(), resolved_at: null, supersedes_id: null, suggested_task: null, follow_up_date: null, created_at: "2026-12-29T15:00:00Z" });
  const notes = [note("approved", 0), ...Array.from({ length: left }, (_, i) => note("insufficient", i + 1))];
  tables.facts.push(...notes);
  return { id, notes: notes.slice(1) };
}
const submit = (id: string) => call(PATRICK, "submitEvent", { event_id: id, checks: { consent: true, pii: true, fair_housing: true, type_match: true } });

const realError = console.error;
beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(NOON) });
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  [tick, push, pushed, mailed, mailAnswer, logged] = [0, {}, [], [], 200, []];
  phone = makePhone();
  process.env.VAPID_PRIVATE_KEY = makeSiteKey();
  tables = {
    profiles: [RUTH, PATRICK, NELL, ADMIN].map((p) => ({ ...p })) as unknown as Row[],
    assignments: [{ agent_id: RUTH.id, va_id: PATRICK.id, created_at: "2026-12-01T00:00:00Z" }],
    projects: [{ id: PROJECT, agent_id: RUTH.id, client_name: "Kim Garcia", deal_type: "buyer", area: null, budget: null, archived_at: null, created_at: "2026-12-01T00:00:00Z" }],
    push_devices: [{ endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth, agent_id: RUTH.id }],
    events: [], transcript_lines: [], facts: [], tasks: [], task_messages: [], audit_log: [], share_links: [], task_drafts: [], files: [], watches: [], client_contacts: [], mail_senders: [], contact_prefs: [], notifications: [], job_runs: [],
  };
});
afterEach(() => {
  mock.timers.reset();
  console.error = realError;
  for (const key of ["VAPID_PRIVATE_KEY", "RESEND_API_KEY", "EMAIL_FROM", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM", "CRON_SECRET"]) delete process.env[key];
  // Whatever went wrong, the address of a phone is in no log.
  assert.ok(!logged.join("\n").includes(phone.endpoint.split("/").at(-1) as string));
});

/* ---------- When it leaves ---------- */

test("nothing leaves from 8 PM to 8 AM on her clock, also on the days the clocks change", () => {
  const cases: [string, string, string, string][] = [
    // The zone, the moment on her clock, that moment, and when it leaves.
    ["America/New_York", "7:59 PM", "2026-12-29T00:59:00.000Z", "2026-12-29T00:59:00.000Z"],
    ["America/New_York", "8:00 PM", "2026-12-29T01:00:00.000Z", "2026-12-29T13:00:00.000Z"],
    ["America/New_York", "7:59 AM", "2026-12-29T12:59:00.000Z", "2026-12-29T13:00:00.000Z"],
    ["America/New_York", "8:00 AM", "2026-12-29T13:00:00.000Z", "2026-12-29T13:00:00.000Z"],
    ["America/Los_Angeles", "7:59 PM", "2026-12-29T03:59:00.000Z", "2026-12-29T03:59:00.000Z"],
    ["America/Los_Angeles", "8:00 PM", "2026-12-29T04:00:00.000Z", "2026-12-29T16:00:00.000Z"],
    ["America/Los_Angeles", "7:59 AM", "2026-12-29T15:59:00.000Z", "2026-12-29T16:00:00.000Z"],
    ["America/Los_Angeles", "8:00 AM", "2026-12-29T16:00:00.000Z", "2026-12-29T16:00:00.000Z"],
    ["Pacific/Honolulu", "7:59 PM", "2026-12-29T05:59:00.000Z", "2026-12-29T05:59:00.000Z"],
    ["Pacific/Honolulu", "8:00 PM", "2026-12-29T06:00:00.000Z", "2026-12-29T18:00:00.000Z"],
    ["Pacific/Honolulu", "7:59 AM", "2026-12-29T17:59:00.000Z", "2026-12-29T18:00:00.000Z"],
    ["Pacific/Honolulu", "8:00 AM", "2026-12-29T18:00:00.000Z", "2026-12-29T18:00:00.000Z"],
    // The night of March 14, 2027 has 11 hours until 8:00 AM, the night of November 7 has 13.
    ["America/New_York", "9 PM on Saturday", "2027-03-14T02:00:00.000Z", "2027-03-14T12:00:00.000Z"],
    ["America/New_York", "1:30 AM on Sunday", "2027-03-14T06:30:00.000Z", "2027-03-14T12:00:00.000Z"],
    ["America/New_York", "9 PM on Saturday", "2027-11-07T01:00:00.000Z", "2027-11-07T13:00:00.000Z"],
    ["America/Los_Angeles", "1:30 AM, the second time", "2027-11-07T09:30:00.000Z", "2027-11-07T16:00:00.000Z"],
  ];
  for (const [zone, said, now, leaves] of cases) assert.equal(outOfNight(new Date(now), zone).toISOString(), leaves, `${zone}, ${said}`);
});

test("a question waits two minutes, shows on her phone with his words, and opens the request", async () => {
  const task = request("Send three homes to Kim Garcia");
  await ask(task, "Which  three\nhomes?");
  assert.equal(tables.notifications[0].send_at, "2026-12-29T17:02:00.000Z");
  await send();
  assert.deepEqual([pushed.length, states()], [0, ["question waiting"]]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown(), [{ title: "Patrick has a question", body: "Which three homes?", navigate: `https://notiqueva.vercel.app/agent?project=${PROJECT}&request=${task.id}`, tag: task.id }]);
  assert.equal(phone.read(pushed[0].body).web_push, 8030);
  assert.deepEqual([pushed[0].headers.TTL, pushed[0].headers.Urgency, pushed[0].headers["Content-Encoding"]], ["172800", "high", "aes128gcm"]);
  assert.match(pushed[0].headers.Authorization, /^vapid t=/);
  const [row] = tables.notifications;
  assert.deepEqual([row.status, row.channel, row.recipient, row.subject, row.body], ["sent", "push", null, "Patrick has a question", "Which three homes?"]);
  await send();
  assert.equal(pushed.length, 1);
});

test("a long question is cut at a word", async () => {
  await ask(request("Homes"), `${"Would she rather see the bungalow ".repeat(8)}?`);
  wait(2 * MINUTES);
  await send();
  const [{ body }] = shown();
  assert.ok(body.length <= 140 && body.endsWith("...") && "Would she rather see the bungalow ".repeat(8).includes(`${body.slice(0, -3)} `), body);
});

test("what he does in his morning in Manila waits for hers, and an old job does not send in her night", async () => {
  // 10:30 AM on December 30 in Manila is 9:30 PM on December 29 in New York.
  at("2026-12-30T02:30:00.000Z");
  const task = request("Homes");
  await ask(task);
  assert.equal(tables.notifications[0].send_at, "2026-12-30T13:00:00.000Z");
  const held = await noticeOf(task);
  assert.deepEqual([held?.state, held?.at], ["held", "2026-12-30T13:00:00.000Z"]);
  assert.match(held?.words ?? "", /^Patrick needs your answer: Homes\. Answer in Notique: https/);
  // Due already, as after an outage, and it is still night.
  tables.notifications[0].send_at = "2026-12-30T01:00:00.000Z";
  await send();
  assert.deepEqual([pushed.length, tables.notifications[0].send_at, states()], [0, "2026-12-30T13:00:00.000Z", ["question waiting"]]);
  at("2026-12-30T13:00:00.000Z");
  assert.equal((await sendAllDue(Date.now() + 1000)).sent, 1);
  assert.equal(shown().length, 1);
});

test("the wait counts: at 7:59 PM the two minutes end in her night", async () => {
  at("2026-12-30T00:59:00.000Z");
  await ask(request("Homes"));
  assert.equal(tables.notifications[0].send_at, "2026-12-30T13:00:00.000Z");
});

/* ---------- What is still true ---------- */

test("three things within two minutes are one notice, and three messages on one request are one thing", async () => {
  const [one, two, three] = [request("One"), request("Two"), request("Three")];
  await ask(one);
  wait(MINUTES / 2);
  await deliver(two);
  await deliver(three);
  wait(1.5 * MINUTES);
  await send();
  const [notice, ...more] = shown();
  assert.deepEqual([more.length, notice.title, notice.body, notice.navigate], [0, "3 things from Patrick", "1 question and 2 finished requests.", "https://notiqueva.vercel.app/agent"]);
  assert.deepEqual(states(), ["question sent", "delivered sent", "delivered sent"]);
  for (const task of [one, two, three]) assert.equal((await noticeOf(task))?.state, "sent");

  for (const body of ["Hello.", "One more thing.", "The last one."]) await write(three, body);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().length, shown()[1].title, shown()[1].body], [2, "Patrick wrote to you", "The last one."]);
});

test("the words for several things, from one VA and from two", () => {
  const thing = (kind: string, count = 1) => ({ kind, count }) as Parameters<typeof severalWords>[0][number];
  assert.deepEqual(severalWords([thing("notes", 2), thing("question"), thing("delivered")], "Nell"), { title: "4 things from Nell", body: "3 questions and 1 finished request." });
  assert.deepEqual(severalWords([thing("message"), thing("message")], null), { title: "2 things in Notique", body: "2 messages." });
  assert.deepEqual(severalWords([thing("reopened"), thing("cancelled"), thing("assistant")], null).body, "1 cancelled request, 1 reopened request and 1 new assistant.");
});

test("two VAs in one notice: it comes from Notique", async () => {
  tables.assignments.push({ agent_id: RUTH.id, va_id: NELL.id, created_at: "2026-12-02T00:00:00Z" });
  await ask(request("One"));
  await write(request("Two"), "I help today.", NELL);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body], ["2 things in Notique", "1 question and 1 message."]);
});

test("she opened it or answered it first: nothing is sent", async () => {
  const [one, two, three] = [request("One"), request("Two"), request("Three")];
  await ask(one);
  await opens(one);
  await ask(two);
  await call(RUTH, "sendTaskMessage", { task_id: two.id, body: "Any three." });
  await deliver(three);
  await opens(three);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, states()], [0, ["question dropped", "question dropped", "delivered dropped"]]);
});

test("a question she has read does not come again with the next message", async () => {
  const task = request("Homes");
  await ask(task);
  wait(MINUTES / 2);
  await opens(task);
  wait(MINUTES / 2);
  await write(task, "Take your time.");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().length, shown()[0].title, shown()[0].body], [1, "Patrick wrote to you", "Take your time."]);
});

test("words added to a question leave the question in front, and one added after it went out is told too", async () => {
  tables.assignments.push({ agent_id: RUTH.id, va_id: NELL.id, created_at: "2026-12-02T00:00:00Z" });
  const task = request("Homes");
  await ask(task);
  await write(task, "Patrick is back at noon.", NELL);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body, states()], ["Patrick has a question", "Which three homes?", ["question sent", "message dropped"]]);
  assert.equal((await noticeOf(task))?.state, "sent");
  wait(10 * MINUTES);
  await write(task, "No hurry.");
  assert.equal((await noticeOf(task))?.state, "soon");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[1].title, shown()[1].body], ["Patrick wrote to you", "No hurry."]);
});

test("finished and at once opened again: she hears nothing, and the ticket says nothing", async () => {
  const task = request("Homes");
  await deliver(task);
  await reopen(task);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, states(), await noticeOf(task)], [0, ["delivered dropped", "reopened dropped"], null]);
  // Finished once more, and she had not heard of the first time.
  await deliver(task);
  wait(2 * MINUTES);
  await send();
  assert.equal(shown()[0].title, "Patrick finished a request");
  // She knows of it now, so opening it again is news.
  await reopen(task);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[1].title, shown()[1].body], ["Patrick is working on this again", "Homes"]);
});

test("a VA cancels: she is told. She cancels, or says that she wants changes: she knows", async () => {
  const [one, two, three] = [request("One"), request("Two"), request("Three")];
  await call(PATRICK, "cancelTask", { task_id: one.id });
  await call(RUTH, "cancelTask", { task_id: two.id });
  Object.assign(three, { status: "delivered", delivered_at: stamp() });
  await call(RUTH, "setTaskFeedback", { task_id: three.id, feedback: "revision_requested" });
  assert.deepEqual(states(), ["cancelled waiting"]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().length, shown()[0].title, shown()[0].body], [1, "Patrick cancelled a request", "One"]);
});

/* ---------- Notes left for her, and another assistant ---------- */

test("a conversation with notes for her is one notice, which counts only what she has not answered", async () => {
  const { id, notes } = conversation(3);
  await submit(id);
  assert.deepEqual(states(), ["notes waiting"]);
  notes[0].resolved_at = stamp();
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown(), [{ title: "Patrick has 2 questions", body: "About Kim Garcia.", navigate: `https://notiqueva.vercel.app/agent?project=${PROJECT}&show=notes`, tag: id }]);
  // Check-in knows it for each note.
  const { noticesOnNotes } = await import("@/lib/server/notices");
  assert.deepEqual([...(await noticesOnNotes(RUTH.id, notes.map((n) => n.id))).values()].map((n) => [n.kind, n.state, n.by]), Array(3).fill(["notes", "sent", "phone"]));
  // Opened again and submitted again with the same questions: she knows them.
  tables.events[0].status = "in_review";
  wait(MINUTES);
  await submit(id);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, states()], [1, ["notes sent", "notes dropped"]]);
});

test("one question is called one, all answered is no notice, and neither is a conversation without any", async () => {
  const one = conversation(1);
  await submit(one.id);
  wait(2 * MINUTES);
  await send();
  assert.equal(shown()[0].title, "Patrick has a question");
  const two = conversation(1);
  await submit(two.id);
  two.notes[0].resolved_at = stamp();
  await submit(conversation(0).id);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, states()], [1, ["notes sent", "notes dropped"]]);
});

test("another assistant is told, the first one is not, and neither is one that was changed back", async () => {
  const set = (va: Profile, on: boolean) => call(ADMIN, "adminSetAssignment", { va_id: va.id, agent_id: RUTH.id, on });
  // Patrick goes first, then Nell comes.
  await set(PATRICK, false);
  assert.deepEqual(states(), []);
  await set(NELL, true);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body, shown()[0].navigate], ["Nell is your assistant now", "Your clients and requests stay as they are.", "https://notiqueva.vercel.app/agent"]);
  // To Patrick and back to Nell within two minutes.
  await set(NELL, false);
  await set(PATRICK, true);
  await set(PATRICK, false);
  await set(NELL, true);
  wait(2 * MINUTES);
  await send();
  assert.equal(pushed.length, 1);
  // A second VA beside her assistant is no news.
  await set(PATRICK, true);
  assert.equal(tables.notifications.filter((n) => n.status === "waiting").length, 0);
  // Somebody who never had one.
  Object.assign(tables, { assignments: [], audit_log: [], notifications: [] });
  await set(PATRICK, true);
  assert.deepEqual(states(), []);
});

/* ---------- The way it goes ---------- */

const accounts = (notify: string) => {
  Object.assign(process.env, { RESEND_API_KEY: "unit-test", EMAIL_FROM: "x@example.invalid", TWILIO_ACCOUNT_SID: "x", TWILIO_AUTH_TOKEN: "x", TWILIO_FROM: "+13105550100" });
  tables.contact_prefs = [{ agent_id: RUTH.id, phone: "+13105550123", notify, brief: "off" }];
};

test("a phone that took it: no email and no text. A dead one is removed, and then the email goes", async () => {
  accounts("both");
  const task = request("Homes");
  await deliver(task);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, mailed.length], [1, 0]);
  await reopen(task);
  push[phone.endpoint] = [410];
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, tables.push_devices.length], [2, 0]);
  // "Both" is still one notice.
  assert.deepEqual(mailed.map((m) => [m.to, m.subject]), [["ruth@example.invalid", "Patrick is working on this again"]]);
  assert.match(mailed[0].text, /^Patrick reopened this request: Homes\. See it in Notique: https/);
  assert.deepEqual([tables.notifications[1].channel, tables.notifications[1].recipient, (await noticeOf(task))?.by], ["email", "ruth@example.invalid", "email"]);
  // The mail service refuses, so the text goes.
  mailAnswer = 500;
  await ask(task);
  wait(2 * MINUTES);
  await send();
  assert.equal(mailed.at(-1)?.to, "+13105550123");
  assert.match(mailed.at(-1)?.text ?? "", /^Patrick needs your answer: Homes\. Answer in Notique: https/);
  assert.equal((await noticeOf(task))?.by, "text");
});

test("each answer of the push service: taken, gone, tried once more, or given up", async () => {
  const message = { title: "Notices are on", body: "Patrick can reach you here.", navigate: "https://notiqueva.vercel.app/agent", tag: "on" };
  const cases: [(number | "silent")[], string, number][] = [
    [[201], "ok", 1],
    [[404], "gone", 1],
    [[410], "gone", 1],
    [[400], "failed", 1],
    [[302], "failed", 1],
    [[429, 201], "ok", 2],
    [[500, 500], "failed", 2],
    [["silent", 201], "ok", 2],
    [["silent", 410], "gone", 2],
    [["silent", "silent"], "failed", 2],
  ];
  for (const [answers, outcome, times] of cases) {
    pushed = [];
    push[phone.endpoint] = [...answers];
    assert.deepEqual([await sendPush(phone, message, "https://notiqueva.vercel.app", 0), pushed.length], [outcome, times], answers.join());
  }
});

test("nothing took it: the ticket says so with the text to copy, and nothing is tried again by itself", async () => {
  push[phone.endpoint] = [503, 503];
  const task = request("Homes");
  await deliver(task);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([states(), tables.push_devices.length], [["delivered failed"], 1]);
  const notice = await noticeOf(task);
  assert.deepEqual([notice?.kind, notice?.state], ["delivered", "none"]);
  assert.match(notice?.words ?? "", /^Homes list is ready in Notique: https/);
  wait(20 * MINUTES);
  await sendAllDue(Date.now() + 1000);
  assert.equal(pushed.length, 2);
});

test("hn2-3: the admin counts what the service failed to send, not a notice of a User who turned notices off", async () => {
  const task = request("Homes");
  const count = async () => (await call(ADMIN, "adminService")).notices_unsent;
  await ask(task);
  // Turned off within the two minutes.
  tables.push_devices = [];
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([states(), await count()], [["question failed"], 0]);
  // What the VA reads does not change.
  assert.equal((await noticeOf(task))?.state, "none");
  // A phone that was there and did not take it, and one that is gone, count.
  for (const [i, answer] of [[503, 503], [410]].entries()) {
    phone = makePhone();
    tables.push_devices = [{ agent_id: RUTH.id, ...phone }];
    push[phone.endpoint] = answer;
    await write(task, `Words ${i}.`);
    wait(2 * MINUTES);
    await send();
    assert.equal(await count(), i + 1);
  }
});

test("only the address of a known push service is taken, whole and with its keys", () => {
  const { p256dh, auth } = phone;
  const taken = (endpoint: unknown, keys: Row = { p256dh, auth }) => !!deviceFrom({ endpoint, ...keys });
  for (const good of ["https://web.push.apple.com/QOx", "https://fcm.googleapis.com/fcm/send/abc:def", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.ok(taken(good), good);
  for (const bad of ["http://web.push.apple.com/x", "https://example.com/x", "https://push.apple.com.example.com/x", "https://evilpush.apple.com/x", "https://web.push.apple.com:8443/x", "https://a:b@web.push.apple.com/x", "https://127.0.0.1/x", `https://web.push.apple.com/${"x".repeat(2000)}`, "", null]) assert.ok(!taken(bad), String(bad));
  assert.ok(!taken(phone.endpoint, { p256dh: "short", auth }) && !taken(phone.endpoint, { p256dh, auth: "short" }) && !taken(phone.endpoint, {}));
});

/* ---------- Her phone ---------- */

test("turning notices on saves the phone and shows one notice at once, also at night", async () => {
  at("2026-12-30T04:00:00.000Z");
  tables.push_devices = [];
  const { endpoint, p256dh, auth } = phone;
  assert.equal((await call(RUTH, "me")).notices.phone, 0);
  assert.deepEqual(await call(RUTH, "savePushDevice", { endpoint, p256dh, auth }), { ok: true });
  for (let i = 0; i < 100 && !tables.notifications.length; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([shown()[0].title, shown()[0].body, states()], ["Notices are on", "Patrick can reach you here.", ["on sent"]]);
  // The page saves it again whenever it is opened. That is quiet.
  await call(RUTH, "savePushDevice", { endpoint, p256dh, auth });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([pushed.length, tables.push_devices.length], [1, 1]);
  const hers = await call(RUTH, "me");
  assert.deepEqual([hers.notices, typeof hers.push_key], [{ phone: 1, email: false, text: false }, "string"]);
  assert.equal("push_key" in (await call(PATRICK, "me")), false);
  const users = (await call(ADMIN, "adminListUsers")) as unknown as Row[];
  assert.deepEqual([users.find((u) => u.id === RUTH.id)?.contact.devices, users.find((u) => u.id === PATRICK.id)?.contact], [1, null]);
  assert.ok(!JSON.stringify([hers, users]).includes(endpoint));
  // Somebody else cannot take her phone off the list, and she can.
  await call(PATRICK, "removePushDevice", { endpoint });
  assert.equal(tables.push_devices.length, 1);
  await call(RUTH, "removePushDevice", { endpoint });
  assert.equal(tables.push_devices.length, 0);
});

test("a phone whose address was lost is saved again without a word", async () => {
  tables.push_devices = [];
  const { endpoint, p256dh, auth } = phone;
  await call(RUTH, "savePushDevice", { endpoint, p256dh, auth, quiet: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([tables.push_devices.length, pushed.length, states()], [1, 0, []]);
});

test("her page learns the number a text goes to only where texts are on", async () => {
  accounts("both");
  tables.contact_prefs = [{ agent_id: RUTH.id, phone: "+13105550123", notify: "sms", brief: "off" }];
  assert.deepEqual((await call(RUTH, "me")).notices, { phone: tables.push_devices.length, email: false, text: true, number: "+13105550123" });
  tables.contact_prefs[0].notify = "off";
  assert.equal("number" in (await call(RUTH, "me")).notices, false);
});

test("without an assistant the first notice names nobody", async () => {
  tables.assignments = [];
  await sendOn(RUTH.id, phone);
  assert.equal(shown()[0].body, "Questions and finished work show here.");
});

test("only a User turns notices on, and only a User ever gets one", async () => {
  const { endpoint, p256dh, auth } = phone;
  for (const who of [PATRICK, ADMIN]) await assert.rejects(call(who, "savePushDevice", { endpoint, p256dh, auth }), /only available to Users/);
  await assert.rejects(call(RUTH, "savePushDevice", { endpoint: "https://example.com/x", p256dh, auth }), /do not work in this browser/);
  // A number or an address on a VA's row is not a way to send a notice. It is 11 AM where she is.
  at("2026-12-29T03:00:00.000Z");
  accounts("both");
  tables.contact_prefs = [{ agent_id: NELL.id, phone: "+13105550199", notify: "both", brief: "both" }];
  tables.push_devices = [{ endpoint, p256dh, auth, agent_id: NELL.id }];
  tables.notifications = [{ id: randomUUID(), agent_id: NELL.id, kind: "assistant", subject: RUTH.id, body: "", status: "waiting", sent_by: PATRICK.id, task_id: null, event_id: null, send_at: "2026-12-29T02:00:00.000Z", created_at: "2026-12-29T01:58:00.000Z" }];
  await sendAllDue(Date.now() + 1000);
  await sendMorningBriefs();
  assert.deepEqual([pushed.length, mailed.length, states()], [0, 0, ["assistant dropped"]]);
});

test("with no key set everything is as before: no key for her page, nothing in the queue, and the text to copy", async () => {
  delete process.env.VAPID_PRIVATE_KEY;
  const task = request("Homes");
  assert.equal((await call(RUTH, "me")).push_key, null);
  await ask(task);
  assert.match((await noticeOf(task))?.words ?? "", /^Patrick needs your answer: Homes\./);
  await write(task);
  assert.deepEqual([states(), (await noticeOf(task))?.state], [[], "none"]);
  await assert.rejects(call(RUTH, "savePushDevice", { endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth }), /not set up yet/);
});

/* ---------- What the VA reads ---------- */

test("the ticket follows a notice: soon, sent, the text again after four hours, and when she opened it", async () => {
  const task = request("Homes");
  await deliver(task);
  assert.deepEqual(await noticeOf(task), { kind: "delivered", given_at: task.delivered_at, state: "soon", at: null, by: null, who: null, words: null });
  wait(2 * MINUTES);
  await send();
  const sent = await noticeOf(task);
  assert.deepEqual([sent?.state, sent?.by, sent?.words, Math.round((Date.parse(sent?.at ?? "") - Date.parse(NOON)) / MINUTES)], ["sent", "phone", null, 2]);
  wait(4 * 60 * MINUTES);
  assert.match((await noticeOf(task))?.words ?? "", /^Homes list is ready in Notique/);
  await opens(task);
  const opened = await noticeOf(task);
  assert.deepEqual([opened?.state, opened?.at, opened?.words], ["opened", tables.audit_log.find((a) => a.action === "task.opened")?.at, null]);
  wait(MINUTES);
  await opens(task);
  assert.equal((await noticeOf(task))?.at, opened?.at);
  // She reacts, and the line goes.
  await call(RUTH, "setTaskFeedback", { task_id: task.id, feedback: "used_as_is" });
  assert.equal(await noticeOf(task), null);
  assert.equal("notice" in (await opens(task)), false);
});

test("a photo the VA adds for her answers the question, and no time of opening is made up", async () => {
  const task = request("Homes");
  await ask(task);
  await call(PATRICK, "addFile", { project_id: PROJECT, task_id: task.id, kind: "attachment", name: "a.jpg", url: "https://example.com/a.jpg" });
  assert.equal(await noticeOf(task), null);
  wait(2 * MINUTES);
  await send();
  assert.equal(pushed.length, 0);
});

test("a notice that should have left long ago is not said to leave soon", async () => {
  const task = request("Homes");
  await ask(task);
  // Vercel may start a run up to 15 minutes late, so two runs can be almost 30 minutes apart.
  wait(33 * MINUTES);
  assert.equal((await noticeOf(task))?.state, "due");
  wait(5 * MINUTES);
  assert.deepEqual([(await noticeOf(task))?.state, !!(await noticeOf(task))?.words], ["none", true]);
});

test("I texted her: the ticket names him, and what still waits does not go out as well", async () => {
  at("2026-12-30T02:30:00.000Z");
  const task = request("Homes");
  await ask(task);
  wait(MINUTES);
  await assert.rejects(call(RUTH, "markTold", { task_id: task.id }), /VA team/);
  await call(PATRICK, "markTold", { task_id: task.id });
  await call(PATRICK, "markTold", { task_id: task.id });
  assert.deepEqual(states(), ["question dropped", "question sent"]);
  const told = await noticeOf(task);
  assert.deepEqual([told?.state, told?.who, told?.at, told?.words], ["hand", "Patrick", "2026-12-30T02:31:00.000Z", null]);
  at("2026-12-30T13:00:00.000Z");
  await sendAllDue(Date.now() + 1000);
  assert.equal(pushed.length, 0);
  // Something new is something else to tell.
  await write(task, "Good morning.");
  assert.equal((await noticeOf(task))?.state, "soon");
  // Nothing to be told of: nothing is written.
  const quiet = request("Quiet");
  await call(PATRICK, "markTold", { task_id: quiet.id });
  assert.equal(tables.notifications.filter((n) => n.task_id === quiet.id).length, 0);
});

/* ---------- Two senders, and one that died ---------- */

test("two senders at once send one notice", async () => {
  await ask(request("Homes"));
  wait(2 * MINUTES);
  const done = await Promise.all([send(), send(), sendAllDue(Date.now() + 1000)]);
  assert.deepEqual([pushed.length, done.reduce((n, d) => n + d.sent, 0)], [1, 1]);
});

test("a function that died leaves its notice to the next run of the job", async () => {
  await ask(request("Homes"));
  Object.assign(tables.notifications[0], { status: "sending", send_at: new Date().toISOString() });
  wait(4 * MINUTES);
  await sendAllDue(Date.now() + 1000);
  assert.equal(pushed.length, 0);
  wait(2 * MINUTES);
  assert.deepEqual(await sendAllDue(Date.now() + 1000), { sent: 1, dropped: 0, failed: 0, errors: 0 });
  assert.equal(pushed.length, 1);
});

test("when what is true cannot be read nothing is sent, and it waits for the next run", async () => {
  await ask(request("Homes"));
  wait(2 * MINUTES);
  const { task_messages } = tables;
  delete tables.task_messages;
  assert.equal((await sendAllDue(Date.now() + 1000)).errors, 1);
  assert.deepEqual([pushed.length, states()], [0, ["question waiting"]]);
  tables.task_messages = task_messages;
  await sendAllDue(Date.now() + 1000);
  assert.equal(pushed.length, 1);
});

/* ---------- What never sends one ---------- */

test("a time that is set, a note that is taken, what she writes and a draft put nothing in the queue", async () => {
  const task = request("Homes", "received");
  const { id, notes } = conversation(1);
  await call(PATRICK, "setTaskEta", { task_id: task.id, eta: "2026-12-30T17:00:00Z" });
  await call(PATRICK, "taskTimer", { task_id: task.id, action: "start" });
  await call(RUTH, "sendTaskMessage", { task_id: task.id, body: "Any news?" });
  await call(PATRICK, "sendTaskMessage", { task_id: task.id, body: "She called.", as_agent: true, channel: "call" });
  await call(PATRICK, "createTask", { project_id: PROJECT, title: "Order the sign", requested_via: "call" });
  await call(PATRICK, "setVerdict", { fact_id: notes[0].id, verdict: "approved" });
  await submit(id);
  assert.deepEqual(states(), []);
});

/* ---------- The jobs ---------- */

test("the notices job answers only to its key, and writes down that it ran", async () => {
  const { GET } = await import("@/app/api/cron/notices/route");
  const knock = (headers: Record<string, string> = {}) => GET(new Request("http://app.invalid/api/cron/notices", { headers }));
  assert.equal((await knock({ authorization: "Bearer undefined" })).status, 401);
  process.env.CRON_SECRET = "unit-test-secret";
  assert.equal((await knock()).status, 401);
  assert.equal(tables.job_runs.length, 0);
  await ask(request("Homes"));
  wait(2 * MINUTES);
  const done = await knock({ authorization: "Bearer unit-test-secret" });
  assert.deepEqual([done.status, await done.json()], [200, { ok: true, failed: [], sent: 1, dropped: 0, not_sent: 0 }]);
  assert.deepEqual(tables.job_runs.map((r) => [r.name, r.failed, r.ran_at]), [["notices", [], new Date().toISOString()]]);
  delete tables.notifications;
  wait(15 * MINUTES);
  assert.deepEqual((await (await knock({ authorization: "Bearer unit-test-secret" })).json()).failed, ["notices"]);
  assert.deepEqual(tables.job_runs.map((r) => [r.name, r.failed, r.ran_at]), [["notices", ["notices"], new Date().toISOString()]]);
});

test("the daily job names the step that failed, does the others, and writes it down", async () => {
  const { GET } = await import("@/app/api/cron/daily/route");
  process.env.CRON_SECRET = "unit-test-secret";
  const run = async () => (await GET(new Request("http://app.invalid/api/cron/daily", { headers: { authorization: "Bearer unit-test-secret" } }))).json();
  assert.deepEqual([(await run()).ok, tables.job_runs[0].name, tables.job_runs[0].failed], [true, "daily", []]);
  delete tables.contact_prefs;
  const body = await run();
  assert.deepEqual([body.ok, body.failed, body.watches], [false, ["briefs"], { checked: 0, met: 0, skipped: 0, failed: 0 }]);
  assert.deepEqual(tables.job_runs.map((r) => r.failed), [["briefs"]]);
  assert.ok(logged.some((l) => l.startsWith("daily job, briefs: ")));
});

test("a brief that could not be made is a step that failed, and one with nothing to say is not", async () => {
  const { GET } = await import("@/app/api/cron/daily/route");
  process.env.CRON_SECRET = "unit-test-secret";
  const run = async () => (await GET(new Request("http://app.invalid/api/cron/daily", { headers: { authorization: "Bearer unit-test-secret" } }))).json();
  accounts("off");
  tables.contact_prefs[0].brief = "email";
  tables.tasks = [];
  const quiet = await run();
  assert.deepEqual([quiet.failed, quiet.briefs], [[], { sent: 0, skipped: 1, failed: 0 }]);
  delete tables.tasks;
  const body = await run();
  assert.deepEqual([body.ok, body.failed, body.briefs], [false, ["briefs"], { sent: 0, skipped: 0, failed: 1 }]);
  assert.deepEqual(tables.job_runs.map((r) => r.failed), [["briefs"]]);
});

test("the brief lists a suggestion only when a VA has checked its conversation, or made it", async () => {
  accounts("off");
  tables.contact_prefs[0].brief = "email";
  const [open, checked] = [conversation(0).id, conversation(0).id];
  tables.events[1].status = "submitted";
  Object.assign(request("Not checked", "suggested"), { origin_event_id: open, created_by: null });
  Object.assign(request("Checked", "suggested"), { origin_event_id: checked, created_by: null });
  Object.assign(request("Made by a VA", "suggested"), { created_by: PATRICK.id });
  Object.assign(request("From nowhere", "suggested"), { created_by: null });
  assert.equal((await sendMorningBriefs()).sent, 1);
  assert.deepEqual(mailed[0].text.match(/Should Patrick do this\? .+/g)?.sort(), ["Should Patrick do this? Checked (Kim Garcia)", "Should Patrick do this? Made by a VA (Kim Garcia)"]);
});

/* ---------- After the first check (round 29, second wave) ---------- */

/** 8:00 AM on her clock, on the morning after NOON. */
const MORNING = "2026-12-30T13:00:00.000Z";
const lineOf = async (task: Row) => {
  const n = await noticeOf(task);
  return n && [n.kind, n.state, n.words?.split(":")[0] ?? null];
};

test("finished work is told before the words written after it, by day and across a night", async () => {
  const task = request("Homes");
  await deliver(task);
  wait(MINUTES / 2);
  await write(task, "Let me know what you think.");
  assert.deepEqual(await lineOf(task), ["delivered", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().map((n) => [n.title, n.body]), states()], [[["Patrick finished a request", "Homes"]], ["delivered sent", "message dropped"]]);
  assert.deepEqual(await lineOf(task), ["delivered", "sent", null]);
  wait(4 * 60 * MINUTES);
  assert.match((await noticeOf(task))?.words ?? "", /^Homes list is ready in Notique/);
  // She was told of it, so what he writes now is news.
  await write(task, "Any thoughts?");
  assert.deepEqual(await lineOf(task), ["message", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[1].title, shown()[1].body], ["Patrick wrote to you", "Any thoughts?"]);

  // 9:00 PM and 9:30 PM where she is.
  at("2026-12-30T02:00:00.000Z");
  const late = request("Flyer");
  await deliver(late);
  wait(30 * MINUTES);
  await write(late, "Good night.");
  assert.deepEqual([(await noticeOf(late))?.state, (await noticeOf(late))?.words?.split(":")[0]], ["held", "Flyer list is ready in Notique"]);
  at(MORNING);
  await sendAllDue(Date.now() + 1000);
  assert.deepEqual([shown()[2].title, shown()[2].body, shown().length], ["Patrick finished a request", "Flyer", 3]);
});

test("a question, then finished, then words: finished is told. Finished work she opened is not told again with the words", async () => {
  const [one, two] = [request("One"), request("Two")];
  await ask(one);
  await deliver(one);
  await write(one, "Have a look.");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body], ["Patrick finished a request", "One"]);
  await deliver(two);
  await opens(two);
  await write(two, "Have a look.");
  assert.deepEqual(await lineOf(two), ["message", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[1].title, shown()[1].body], ["Patrick wrote to you", "Have a look."]);
});

test("finished work that found no way to her, and words after it: the words still go, and by hand she is told that it is ready", async () => {
  const { push_devices } = tables;
  tables.push_devices = [];
  const [one, two] = [request("One"), request("Two")];
  for (const task of [one, two]) {
    await deliver(task);
    await write(task, "Have a look.");
    assert.deepEqual(await lineOf(task), ["delivered", "none", "One list is ready in Notique".replace("One", task.title)]);
  }
  wait(MINUTES);
  await call(PATRICK, "markTold", { task_id: one.id });
  assert.deepEqual([await lineOf(one), tables.notifications[0].body.split(":")[0]], [["delivered", "hand", null], "One list is ready in Notique"]);
  // Now she has turned notices on.
  Object.assign(tables, { push_devices });
  await write(two, "And the photos.");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => [n.title, n.body]), [["Patrick wrote to you", "And the photos."]]);
  assert.deepEqual(await lineOf(two), ["message", "sent", null]);
});

test("opened again before she heard that it was finished or cancelled: no line on the ticket, by day and at night", async () => {
  for (const [now, leaves] of [[NOON, "2026-12-29T17:02:00.000Z"], ["2026-12-30T02:30:00.000Z", MORNING]]) {
    at(now);
    const task = request("Homes");
    await deliver(task);
    await reopen(task);
    assert.equal(await noticeOf(task), null);
    at(leaves);
    wait(1000);
    await sendAllDue(Date.now() + 1000);
    assert.deepEqual([pushed.length, await noticeOf(task)], [0, null]);
  }
  // She opened the finished work first, so opening it again is news.
  const seen = request("Seen");
  await deliver(seen);
  await opens(seen);
  await reopen(seen);
  assert.deepEqual(await lineOf(seen), ["reopened", "soon", null]);
  // Twice within two minutes, after she knew that it was finished: she hears that the work goes on.
  await deliver(seen);
  await reopen(seen);
  // He told her by hand that it is finished, so it is news as well.
  const told = request("Told");
  await deliver(told);
  wait(MINUTES);
  await call(PATRICK, "markTold", { task_id: told.id });
  wait(MINUTES);
  await reopen(told);
  assert.deepEqual(await lineOf(told), ["reopened", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => [n.title, n.body]), [["2 things from Patrick", "2 reopened requests."]]);
});

test("a message or a question from before still leaves when finished and opened again cancel each other out", async () => {
  const [one, two, three] = [request("One"), request("Two"), request("Three")];
  await write(one, "The seller moved out.");
  await deliver(one);
  await reopen(one);
  assert.deepEqual(await lineOf(one), ["message", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body, states()], ["Patrick wrote to you", "The seller moved out.", ["message sent", "delivered dropped", "reopened dropped"]]);
  assert.deepEqual(await lineOf(one), ["message", "sent", null]);

  await ask(two);
  await deliver(two);
  await reopen(two);
  assert.deepEqual(await lineOf(two), ["question", "soon", null]);
  wait(MINUTES);
  await call(PATRICK, "markTold", { task_id: two.id });
  assert.equal((await noticeOf(two))?.state, "hand");
  wait(2 * MINUTES);
  await send();
  assert.equal(pushed.length, 1);

  // What had left before is not told twice.
  await write(three, "I start today.");
  wait(2 * MINUTES);
  await send();
  await deliver(three);
  await reopen(three);
  assert.equal(await noticeOf(three), null);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([pushed.length, await noticeOf(three)], [2, null]);
});

test("a notice that waits for the job leaves soon, not in a minute or two", async () => {
  const task = request("Homes");
  await ask(task);
  assert.equal((await noticeOf(task))?.state, "soon");
  wait(2 * MINUTES + 1000);
  assert.equal((await noticeOf(task))?.state, "due");
  // Asked in her night. A minute before eight it is still said to leave at eight, and at 8:10 the job has not come yet.
  at("2026-12-30T02:30:00.000Z");
  const late = request("Late");
  await ask(late);
  at("2026-12-30T12:59:00.000Z");
  assert.deepEqual([(await noticeOf(late))?.state, (await noticeOf(late))?.at], ["held", MORNING]);
  at("2026-12-30T13:10:00.000Z");
  assert.equal((await noticeOf(late))?.state, "due");
});

test("told by hand while a sender that died still holds the notice: she is not told twice", async () => {
  const task = request("Homes");
  await ask(task);
  Object.assign(tables.notifications[0], { status: "sending", send_at: new Date().toISOString() });
  wait(4 * MINUTES);
  await call(PATRICK, "markTold", { task_id: task.id });
  // That one may still be on its way.
  assert.deepEqual(states(), ["question sending", "question sent"]);
  tables.notifications.pop();
  wait(21 * MINUTES);
  await call(PATRICK, "markTold", { task_id: task.id });
  assert.deepEqual(states(), ["question dropped", "question sent"]);
  await sendAllDue(Date.now() + 1000);
  assert.equal(pushed.length, 0);
});

test("a text is cut between whole characters", async () => {
  const { quoted } = await import("@/lib/server/notify");
  const whole = (one: string) => {
    const body = quoted(one.repeat(150));
    assert.ok(body.length <= 140 && body.endsWith("..."), body);
    assert.equal(body.slice(0, -3).replaceAll(one, ""), "", body);
  };
  // A house, a family of four that is one picture, a flag, and an e with its accent apart.
  for (const one of ["\u{1F3E0}", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}", "\u{1F1FA}\u{1F1F8}", "e\u0301"]) whole(one);
});

test("the brief says a request comes today only when a person stands behind it", async () => {
  accounts("off");
  tables.contact_prefs[0].brief = "email";
  const [open, checked] = [conversation(0).id, conversation(0).id];
  tables.events[1].status = "submitted";
  // The day is the one of the note the request was opened from.
  const due = (title: string, event: string | null, more: Row = {}) => {
    const note = { ...tables.facts[0], id: randomUUID(), event_id: event, section: "next_steps", statement: title, verdict: "pending", follow_up_date: "2026-12-29" };
    if (event) tables.facts.push(note);
    return Object.assign(request(title, "received"), { created_by: null, requested_via: "auto", origin_event_id: event, origin_fact_id: event ? note.id : null, ...more });
  };
  const sent = async () => {
    mailed = [];
    tables.notifications = [];
    await sendMorningBriefs();
    return mailed[0]?.text.match(/Coming today: .+/g) ?? [];
  };
  due("Send the comps", open);
  assert.deepEqual(await sent(), []);
  due("Checked", checked);
  due("Has a time", open, { eta: "2026-12-29T22:00:00.000Z" });
  assert.deepEqual((await sent()).sort(), ["Coming today: Checked (Kim Garcia)", "Coming today: Has a time (Kim Garcia)"]);
  tables.tasks = [];
  due("Made by a VA", open, { created_by: PATRICK.id });
  assert.deepEqual(await sent(), ["Coming today: Made by a VA (Kim Garcia)"]);
});

test("vr-5: a VA deletes a conversation with two open requests: she gets one notice of both. When she deletes one, she knows", async () => {
  const from = (id: string, note: Row, title: string) => Object.assign(request(title, "received"), { requested_via: "auto", assigned_at: "2026-12-28T15:00:00.000Z", origin_event_id: id, origin_fact_id: note.id });
  const one = conversation(2);
  one.notes.forEach((n, i) => from(one.id, n, `Request ${i + 1}`));
  await call(PATRICK, "deleteEvent", { event_id: one.id });
  assert.deepEqual([states(), tables.tasks.map((t) => t.status)], [["cancelled waiting", "cancelled waiting"], ["cancelled", "cancelled"]]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().length, shown()[0].body], [1, "2 cancelled requests."]);
  const two = conversation(1);
  Object.assign(tables.events[tables.events.length - 1], { created_by: RUTH.id });
  from(two.id, two.notes[0], "Request 3");
  await call(RUTH, "deleteEvent", { event_id: two.id });
  assert.equal(tables.notifications.length, 2);
});

/* ---------- A request that a VA cancels, and opens again ---------- */

test("V33: the reason stands in the text to copy, and the phone shows the title alone", async () => {
  tables.push_devices = [];
  const task = request("Order the yard sign");
  await call(PATRICK, "cancelTask", { task_id: task.id, reason: "  The seller has\none already  " });
  assert.equal(tables.task_messages.at(-1)?.body, "Patrick cancelled this request: The seller has\none already");
  const words = (await noticeOf(task))?.words ?? "";
  assert.match(words, /Order the yard sign\. The seller has one already\. /);
  // Without a reason, as from a page opened before there was one.
  const other = request("Homes");
  await call(PATRICK, "cancelTask", { task_id: other.id });
  assert.equal(tables.task_messages.at(-1)?.body, "Patrick cancelled this request.");
});

test("V78: cancelled and opened again, she is told that the work goes on", async () => {
  const task = request("Homes");
  await call(PATRICK, "cancelTask", { task_id: task.id, reason: "The sale is off." });
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body], ["Patrick cancelled a request", "Homes"]);
  await call(PATRICK, "reopenTask", { task_id: task.id });
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[1].title, shown()[1].body], ["Patrick is working on this again", "Homes"]);
  // Both before the first one left: she hears nothing.
  await call(PATRICK, "cancelTask", { task_id: task.id, reason: "Again." });
  await call(PATRICK, "reopenTask", { task_id: task.id });
  wait(2 * MINUTES);
  await send();
  assert.equal(pushed.length, 2);
});

/* ---------- After the second check (round 29, third wave) ---------- */

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** The Check-in page: what it holds, and the log of it with what the VA picked. The message is the lines as the page puts them, unless it was changed. */
async function checkin(tasks: Row[], channel: string, changed?: string, page?: Row) {
  const items = (page ?? (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id }))).items.filter((i: Row) => tasks.some((t) => t.id === i.id)) as Row[];
  assert.equal(items.length, tasks.length);
  const message = changed ?? `Hi Ruth, it's Patrick.\n${items.map((i, n) => `${n + 1}. ${i.ask ?? i.title}`).join("\n")}`;
  return call(PATRICK, "logCheckin", { agent_id: RUTH.id, channel, asked: items.map((i) => i.id), message, lines: Object.fromEntries(items.map((i) => [i.id, i.ask ?? i.title])) });
}

test("c1: a password set by an admin and a closed account take the phones off the list", async () => {
  tables.push_devices.push({ endpoint: "https://web.push.apple.com/other", p256dh: "x", auth: "y", agent_id: NELL.id });
  const { fetch: before } = globalThis;
  let answer = 200;
  globalThis.fetch = async (input, init) => (String(input instanceof Request ? input.url : input).includes("/auth/v1/admin/users/") ? Response.json(answer === 200 ? { id: RUTH.id, email: RUTH.email } : { msg: "no" }, { status: answer }) : before(input, init));
  try {
    const task = request("Homes");
    await ask(task);
    // Not changed, so nobody was signed out.
    answer = 500;
    await assert.rejects(call(ADMIN, "adminResetPassword", { user_id: RUTH.id, password: "harbor light 7" }), /not changed/);
    assert.equal(tables.push_devices.length, 2);
    answer = 200;
    await call(ADMIN, "adminResetPassword", { user_id: RUTH.id, password: "harbor light 7" });
    assert.deepEqual(tables.push_devices.map((d) => d.agent_id), [NELL.id]);
    wait(2 * MINUTES);
    await send();
    assert.deepEqual([pushed.length, (await noticeOf(task))?.state], [0, "none"]);
  } finally {
    globalThis.fetch = before;
  }
  tables.push_devices = [{ endpoint: phone.endpoint, p256dh: phone.p256dh, auth: phone.auth, agent_id: RUTH.id }];
  await call(ADMIN, "adminSetClosed", { user_id: RUTH.id, closed: true });
  await call(ADMIN, "adminSetClosed", { user_id: RUTH.id, closed: false });
  assert.deepEqual(tables.push_devices, []);
});

test("c48: nothing is said about the notes of a client who is a past client when the notice is due", async () => {
  const { id } = conversation(2);
  await submit(id);
  tables.projects[0].archived_at = new Date().toISOString();
  const task = request("Homes");
  await ask(task);
  wait(2 * MINUTES);
  await send();
  // Only what she finds is counted.
  assert.deepEqual([shown().map((n) => n.title), states()], [["Patrick has a question"], ["notes dropped", "question sent"]]);
  // Back before it is due: she finds them.
  const other = conversation(1);
  await submit(other.id);
  tables.projects[0].archived_at = null;
  wait(2 * MINUTES);
  await send();
  assert.equal(shown().length, 2);
});

test("c41: a question that went out in a check-in by text or email counts as told by hand on its ticket", async () => {
  const [one, two, three, four] = ["Order the yard sign", "Write the listing text", "Book the photographer", "Call the lender"].map((t) => request(t));
  await ask(one, "Which size should the sign have?");
  await ask(two, "With a garage for two cars?");
  await ask(three, "Inside and outside?");
  await ask(four, "Is Tuesday fine?");
  wait(MINUTES / 2);
  await checkin([one, two], "text");
  await checkin([three], "email");
  await checkin([four], "call");
  const lines = await Promise.all([one, two, three, four].map(noticeOf));
  assert.deepEqual(lines.map((n) => [n?.state, n?.by, n?.who, n?.words]), [["hand", null, "Patrick", null], ["hand", null, "Patrick", null], ["hand", "email", "Patrick", null], ["soon", null, null, null]]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => n.body), ["Is Tuesday fine?"]);
  // It was asked once, and the next question is news.
  await write(one, "One more word.");
  assert.equal((await noticeOf(one))?.state, "soon");
});

test("c41: only a question the check-in really held is told", async () => {
  const [gone, older, near] = [request("Order the yard sign"), request("Write the listing text"), request("Book the photographer")];
  await ask(gone, "Which size should the sign have?");
  await ask(older, "With a garage for two cars?");
  await ask(near, "Do you want photos of the kitchen and the garden?");
  wait(MINUTES / 2);
  // The VA took the question out of the message.
  await checkin([gone], "text", "Hi Ruth, how was your weekend?");
  // Another question was asked while the page stood open.
  const page = await call(PATRICK, "vaCheckin", { agent_id: RUTH.id });
  await ask(older, "Which colour is the front door?");
  await checkin([older], "text", undefined, page);
  // A word was changed.
  const { ask: line } = page.items.find((i: Row) => i.id === near.id);
  await checkin([near], "text", `Hi Ruth! ${line.replace("Do you want", "do you need")} Thanks!`, page);
  // A page from before sends no message.
  await call(PATRICK, "logCheckin", { agent_id: RUTH.id, channel: "text", asked: [gone.id] });
  assert.deepEqual([(await noticeOf(gone))?.state, (await noticeOf(older))?.state, (await noticeOf(near))?.state], ["soon", "soon", "hand"]);
  // Opened before the check-in was logged: that stays what is said.
  await opens(gone);
  await checkin([gone], "text");
  assert.equal((await noticeOf(gone))?.state, "opened");
});

test("hv2-2: what was settled during the call is on record as asked, and nothing of another User", async () => {
  const mine = request("Book the mover");
  const other = request("Sell the boat");
  other.agent_id = randomUUID();
  mine.status = "dismissed";
  await call(PATRICK, "logCheckin", { agent_id: RUTH.id, channel: "call", asked: [mine.id, other.id, "not an id"], message: "Hi" });
  assert.deepEqual(tables.audit_log.filter((r) => r.action === "checkin.sent").at(-1)?.detail.asked, [{ id: mine.id, title: "Book the mover" }]);
});

test("c41: finished work a check-in asked about is told as well, and words after it are not", async () => {
  tables.push_devices = [];
  const task = request("Homes");
  await deliver(task);
  wait(25 * 60 * MINUTES);
  Object.assign(task, { files: [{ name: "Homes", kind: "deliverable", status: "delivered", created_at: ago(0) }] });
  assert.equal((await noticeOf(task))?.state, "none");
  await checkin([task], "text");
  const told = await noticeOf(task);
  assert.deepEqual([told?.kind, told?.state, told?.who], ["delivered", "hand", "Patrick"]);
  await write(task, "Have a look.");
  await checkin([task], "text");
  assert.deepEqual([(await noticeOf(task))?.kind, (await noticeOf(task))?.state], ["message", "none"]);
});

test("c41: a check-in that Notique sends counts too", async () => {
  accounts("off");
  const task = request("Order the yard sign");
  await ask(task, "Which size should the sign have?");
  wait(MINUTES / 2);
  const [item] = (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id })).items;
  await call(PATRICK, "sendCheckin", { agent_id: RUTH.id, channel: "email", message: `Hi Ruth. ${item.ask}`, asked: [task.id], lines: { [task.id]: item.ask } });
  const told = await noticeOf(task);
  assert.deepEqual([told?.state, told?.by, mailed.length], ["hand", "email", 1]);
  wait(2 * MINUTES);
  await send();
  assert.equal(pushed.length, 0);
});

test("c51: without notices, finished or cancelled and opened again before she knew: no line. What waited before is still offered", async () => {
  tables.push_devices = [];
  const [one, two, three] = [request("Sign"), request("Homes"), request("Photos")];
  await call(PATRICK, "cancelTask", { task_id: one.id });
  await call(PATRICK, "reopenTask", { task_id: one.id });
  await deliver(two);
  await reopen(two);
  assert.deepEqual([await noticeOf(one), await noticeOf(two)], [null, null]);
  await ask(three);
  await call(PATRICK, "cancelTask", { task_id: three.id });
  await call(PATRICK, "reopenTask", { task_id: three.id });
  assert.deepEqual(await lineOf(three), ["question", "none", "Patrick needs your answer"]);
  wait(MINUTES);
  await call(PATRICK, "markTold", { task_id: three.id });
  assert.deepEqual(await lineOf(three), ["question", "hand", null]);
  await deliver(three);
  await reopen(three);
  assert.equal(await noticeOf(three), null);

  // Told by hand, or opened: then it is news.
  await call(PATRICK, "cancelTask", { task_id: one.id });
  await call(PATRICK, "markTold", { task_id: one.id });
  await call(PATRICK, "reopenTask", { task_id: one.id });
  assert.deepEqual(await lineOf(one), ["reopened", "none", "Patrick reopened this request"]);
  await deliver(two);
  await opens(two);
  await reopen(two);
  assert.deepEqual(await lineOf(two), ["reopened", "none", "Patrick reopened this request"]);
});

test("c51: she asked for changes herself, so finished and opened again before she knew is no news either", async () => {
  tables.push_devices = [];
  const task = request("Homes");
  await deliver(task);
  await opens(task);
  await call(RUTH, "setTaskFeedback", { task_id: task.id, feedback: "revision_requested" });
  await deliver(task);
  await reopen(task);
  assert.equal(await noticeOf(task), null);
});

test("c52: a question that was on its way when the work was finished has not told that it is finished", async () => {
  const task = request("Homes");
  await ask(task);
  wait(2 * MINUTES);
  // The push service takes six seconds. In them the work is finished.
  Object.assign(tables.notifications[0], { status: "sending", send_at: new Date().toISOString() });
  wait(3000);
  await deliver(task);
  wait(3000);
  Object.assign(tables.notifications[0], { status: "sent", channel: "push", send_at: new Date().toISOString() });
  wait(20000);
  await write(task, "Have a look.");
  assert.deepEqual(await lineOf(task), ["delivered", "soon", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => [n.title, n.body]), [["Patrick finished a request", "Homes"]]);
});

test("c53: cancelled once more before she heard that it was open again: she is not told a second time", async () => {
  const task = request("Order the sign");
  const [off, on] = ["cancelTask", "reopenTask"].map((name) => () => call(PATRICK, name, { task_id: task.id }));
  await off();
  wait(2 * MINUTES);
  await send();
  await on();
  wait(MINUTES / 3);
  await off();
  assert.equal(await noticeOf(task), null);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().map((n) => n.title), await noticeOf(task)], [["Patrick cancelled a request"], null]);
  // Once more, and this time she sees it open in between.
  await on();
  await opens(task);
  await off();
  wait(2 * MINUTES);
  await send();
  assert.equal(shown().length, 2);
  // And told that it goes on before it is cancelled again.
  await on();
  wait(2 * MINUTES);
  await send();
  await off();
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => n.title).slice(2), ["Patrick is working on this again", "Patrick cancelled a request"]);
  // Three times before anything left: she hears of the one that stands.
  const other = request("Homes");
  for (const name of ["cancelTask", "reopenTask", "cancelTask"]) await call(PATRICK, name, { task_id: other.id });
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown().length, shown()[4].title], [5, "Patrick cancelled a request"]);
});

test("c49: each thing the line speaks of has its own moment, also when its words are the same", async () => {
  tables.push_devices = [];
  const task = request("Order the yard sign");
  const line = async () => { const n = await noticeOf(task); return [n?.given_at, n?.words] as const; };
  const cancel = () => call(PATRICK, "cancelTask", { task_id: task.id, reason: "The seller has one." });
  await cancel();
  const one = await line();
  assert.deepEqual(await line(), one);
  wait(MINUTES);
  await call(PATRICK, "reopenTask", { task_id: task.id });
  const back = await line();
  wait(MINUTES);
  await cancel();
  const two = await line();
  assert.equal(two[1], one[1]);
  assert.equal(new Set([one[0], back[0], two[0]]).size, 3);
  // Two questions on one request read the same in the text, and are two questions.
  const other = request("Homes");
  const asked = async (body: string) => { await ask(other, body); return noticeOf(other); };
  const [first, next] = [await asked("Which three?"), await asked("With a garage?")];
  assert.deepEqual([first?.words === next?.words, first?.given_at === next?.given_at], [true, false]);
});

test("c50, c20: finished without a file has words of its own, on the phone, in an email and in the text to copy", async () => {
  tables.projects[0].is_own = true;
  const [several, away] = [Object.assign(request("Notes about several clients"), { requested_via: "several" }), request("I am away from Dec 28 to Jan 4")];
  await call(PATRICK, "deliverTask", { task_id: several.id });
  wait(2 * MINUTES);
  await send();
  await write(away, "I will tell everybody who writes.");
  await call(PATRICK, "deliverTask", { task_id: away.id });
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => [n.title, n.body]), [["Patrick filed your notes", "Each part is with its client."], ["Patrick finished a request", "I am away from Dec 28 to Jan 4"]]);
  // By email, and by hand.
  tables.push_devices = [];
  Object.assign(process.env, { RESEND_API_KEY: "k", EMAIL_FROM: "a@example.invalid" });
  tables.contact_prefs = [{ agent_id: RUTH.id, phone: null, notify: "email", brief: "off" }];
  const link = (task: Row) => `https://notiqueva.vercel.app/agent?project=${PROJECT}&request=${task.id}`;
  for (const task of [several, away]) {
    await reopen(task);
    await call(PATRICK, "deliverTask", { task_id: task.id });
    tables.notifications.filter((n) => n.kind === "reopened").forEach((n) => (n.status = "dropped"));
    wait(2 * MINUTES);
    await send();
  }
  assert.deepEqual(mailed.map((m) => [m.subject, m.text]), [
    ["Patrick filed your notes", `Your notes about several clients are filed, each part with its client. See them in Notique: ${link(several)}`],
    ["Patrick finished: I am away from Dec 28 to Jan 4", `Your request is done: I am away from Dec 28 to Jan 4. See it in Notique: ${link(away)}`],
  ]);
  wait(5 * 60 * MINUTES);
  assert.deepEqual([(await noticeOf(several))?.words, (await noticeOf(away))?.words], mailed.map((m) => m.text));
});

/* ---------- After the third check (round 29, fourth wave) ---------- */

test("s-2: the same run started twice at one moment sends each User one notice, by day and after a night", async () => {
  const { GET } = await import("@/app/api/cron/notices/route");
  process.env.CRON_SECRET = "unit-test-secret";
  const run = async () => (await GET(new Request("http://app.invalid/api/cron/notices", { headers: { authorization: "Bearer unit-test-secret" } }))).json();
  const twice = async () => (await Promise.all([run(), run()])).map((r) => r.sent).reduce((a, b) => a + b, 0);
  const [one, two] = [request("Homes"), request("Sign")];
  await ask(one);
  wait(2 * MINUTES);
  assert.deepEqual([await twice(), pushed.length, states()], [1, 1, ["question sent"]]);
  // Two that waited for the morning, and one a sender that died left behind.
  at("2026-12-30T02:30:00.000Z");
  await ask(two);
  await write(one, "Good night.");
  assert.deepEqual([await twice(), pushed.length], [0, 1]);
  at(MORNING);
  Object.assign(tables.notifications[1], { status: "sending", send_at: ago(6 * MINUTES) });
  assert.deepEqual([await twice(), pushed.length, states()], [1, 2, ["question sent", "question sent", "message sent"]]);
});

const texted = async (task: Row) => {
  wait(1000);
  await checkin([task], "text");
};

test("d30: the check-in puts the open question to her, not the words added to it, and only what it held is dropped", async () => {
  const task = request("Book the photographer");
  await ask(task, "Inside and outside?");
  await write(task, "No hurry.");
  const [item] = (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id })).items;
  assert.equal(item.ask, 'A question about "Book the photographer" for Kim Garcia: Inside and outside?');
  await texted(task);
  assert.deepEqual(states(), ["question dropped", "message waiting", "question sent"]);
  assert.deepEqual(await lineOf(task), ["question", "hand", null]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => [n.title, n.body]), [["Patrick wrote to you", "No hurry."]]);
  assert.deepEqual(await lineOf(task), ["question", "sent", null]);
});

test("d30: at night the ticket offers no text for a question that was in the check-in, also when words were added", async () => {
  at("2026-12-30T02:30:00.000Z");
  const task = request("Book the photographer");
  await ask(task, "Inside and outside?");
  await write(task, "No hurry.");
  assert.equal((await noticeOf(task))?.state, "held");
  await texted(task);
  assert.deepEqual(await lineOf(task), ["question", "hand", null]);
});

test("d30: of two questions the one that was not in the message still goes out", async () => {
  const task = request("Book the photographer");
  await ask(task, "Inside and outside?");
  await ask(task, "Is Tuesday fine?");
  await texted(task);
  assert.deepEqual([states(), await lineOf(task)], [["question waiting", "question dropped", "question sent"], ["question", "soon", null]]);
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(shown().map((n) => n.body), ["Inside and outside?"]);
});

test("d30: a question too long for the check-in is not in it, so its notice still goes", async () => {
  const task = request("Book the photographer");
  await ask(task, `${"The photographer has a long list of rooms. ".repeat(12)}Inside and outside?`);
  await texted(task);
  assert.deepEqual(states(), ["question waiting"]);
});

test("d30: she answered and was asked again: the check-in asks the new question", async () => {
  const task = request("Book the photographer");
  await ask(task, "Inside and outside?");
  await call(RUTH, "sendTaskMessage", { task_id: task.id, body: "Both." });
  await ask(task, "Fine. Tuesday or Friday?");
  await write(task, "The light is better on Friday.");
  const [item] = (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id })).items;
  assert.match(item.ask, /: Fine\. Tuesday or Friday\?$/);
});

test("d31: when no way to her is left the ticket says so at once, by day and at night, and offers the text", async () => {
  const { push_devices } = tables;
  for (const hour of [NOON, "2026-12-30T02:30:00.000Z"]) {
    at(hour);
    tables.push_devices = push_devices;
    const task = request("Homes");
    await ask(task);
    tables.push_devices = [];
    assert.deepEqual(await lineOf(task), ["question", "none", "Patrick needs your answer"]);
    // Email is on, or the phone is back: it still goes.
    accounts("email");
    assert.notEqual((await noticeOf(task))?.state, "none");
    accounts("off");
    assert.equal((await noticeOf(task))?.state, "none");
    tables.push_devices = push_devices;
    assert.notEqual((await noticeOf(task))?.state, "none");
  }
});

test("d31: she was told before: that line stays when her phones are gone", async () => {
  const task = request("Homes");
  await ask(task);
  wait(2 * MINUTES);
  await send();
  tables.push_devices = [];
  assert.deepEqual(await lineOf(task), ["question", "sent", null]);
});

test("d32: a notice that was on its way before the work was finished is not the one of the finished work", async () => {
  const slow = async (then: (task: Row) => Promise<unknown>) => {
    const task = request("Homes");
    await ask(task);
    wait(2 * MINUTES);
    const first = tables.notifications.at(-1) as Row;
    Object.assign(first, { status: "sending", send_at: new Date().toISOString() });
    wait(3000);
    await then(task);
    wait(3000);
    Object.assign(first, { status: "sent", channel: "push", send_at: new Date().toISOString() });
    // The next one finds no phone that takes it.
    push[phone.endpoint] = [500, 500];
    wait(2 * MINUTES);
    await send();
    assert.equal(tables.notifications.at(-1)?.status, "failed");
    return lineOf(task);
  };
  assert.deepEqual(await slow((task) => deliver(task)), ["delivered", "none", "Homes list is ready in Notique"]);
  assert.deepEqual(await slow((task) => ask(task, "With a garage?")), ["question", "none", "Patrick needs your answer"]);
});

test("d32: a question that took the words behind it along is still said to have been sent", async () => {
  const task = request("Homes");
  await ask(task);
  wait(MINUTES);
  await write(task, "No hurry.");
  wait(MINUTES);
  await send();
  assert.deepEqual([states(), await lineOf(task)], [["question sent", "message dropped"], ["question", "sent", null]]);
});

test("d56: the text names the file that was delivered, not the title of the request", async () => {
  tables.push_devices = [];
  const words = async (task: Row) => (await noticeOf(task))?.words?.split(": http")[0];
  const file = (task: Row, name: string) => tables.files.push({ id: randomUUID(), task_id: task.id, project_id: PROJECT, name, kind: "deliverable", status: "draft", created_at: stamp() });
  const finish = async (title: string, ...names: string[]) => {
    const task = request(title);
    for (const name of names) file(task, name);
    await call(PATRICK, "deliverTask", { task_id: task.id });
    return task;
  };
  const prep = await finish("Draft the room-by-room prep list before the photos", "Room-by-room prep list before the photos.pdf");
  assert.equal(await words(prep), "Room-by-room prep list before the photos is ready in Notique");
  assert.equal(await words(await finish("Draft the prep list", "Draft the prep list.txt")), "Your request is done: Draft the prep list. See it in Notique");
  // e14: nothing is cut off a name, and an order is no name.
  assert.equal(await words(await finish("Get photographers", "List of three photographers.pdf")), "List of three photographers is ready in Notique");
  assert.equal(await words(await finish("Look at the roof", "Find out whether the roof was replaced.txt")), "Your request is done: Look at the roof. See it in Notique");
  assert.equal(await words(await finish("Get the papers", "Survey.pdf", "Deed.pdf")), "Deed and one more file are ready in Notique");
  assert.equal(await words(await finish("Get the papers", "A.pdf", "B.pdf", "C.pdf")), "C and 2 more files are ready in Notique");
  // The file has the title of the request and no name of its own.
  assert.equal(await words(await finish("Research the HOA rules", "Research the HOA rules.txt")), "Your request is done: Research the HOA rules. See it in Notique");
  // Delivered again: only what is new.
  wait(MINUTES);
  await opens(prep);
  await call(RUTH, "setTaskFeedback", { task_id: prep.id, feedback: "revision_requested" });
  wait(MINUTES);
  file(prep, "Prep list, shorter.pdf");
  await call(PATRICK, "deliverTask", { task_id: prep.id });
  assert.equal(await words(prep), "Prep list, shorter is ready in Notique");
});

/* ---------- After the fourth wave (round 29, fifth wave) ---------- */

test("e15: without a question mark the question is the message that was sent as one", async () => {
  tables.push_devices = [];
  const task = request("Set up the lockbox");
  await ask(task, "Please tell me the code of the lockbox.");
  await write(task, "No hurry.");
  const itemOf = async () => (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id })).items.find((i: Row) => i.id === task.id) as Row;
  const home = async () => ((await call(RUTH, "listProjects")) as unknown as Row[]).flatMap((p) => p.waiting ?? []).find((w: Row) => w.id === task.id);
  assert.equal((await itemOf()).ask, 'A question about "Set up the lockbox" for Kim Garcia: Please tell me the code of the lockbox.');
  assert.deepEqual([(await home()).text, (await home()).by], ["Please tell me the code of the lockbox.", "Patrick"]);
  await texted(task);
  assert.deepEqual(await lineOf(task), ["question", "hand", null]);
  // From before this was kept: nobody can say which one it is. Only the ticket is named, and she was not told.
  tables.audit_log = tables.audit_log.filter((a) => a.action !== "task.ask");
  tables.notifications = [];
  assert.equal((await itemOf()).ask, undefined);
  assert.deepEqual([(await home()).text, (await home()).by], ["", "Patrick"]);
  await texted(task);
  assert.deepEqual([states(), (await lineOf(task))?.slice(0, 2)], [[], ["question", "none"]]);
});

test("e15: words with a question mark that were added are the question only where nobody can say what was sent as one, and so is a lone message", async () => {
  tables.push_devices = [];
  const task = request("Set up the lockbox");
  await ask(task, "Please tell me the code.");
  tables.audit_log = [];
  const line = async () => (await call(PATRICK, "vaCheckin", { agent_id: RUTH.id })).items[0].ask.split(": ").at(-1);
  assert.equal(await line(), "Please tell me the code.");
  await ask(task, "I need the code of the front door.");
  await write(task, "Or is there a key?");
  assert.equal(await line(), "I need the code of the front door.");
  tables.audit_log = [];
  assert.equal(await line(), "Or is there a key?");
});

test("e42: words that reached her say nothing about a question whose own notice failed", async () => {
  const task = request("Book the photographer");
  await ask(task, "Inside and outside?");
  push[phone.endpoint] = [500, 500];
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(await lineOf(task), ["question", "none", "Patrick needs your answer"]);
  await write(task, "Just asking.");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([states(), shown().at(-1)?.body], [["question failed", "message sent"], "Just asking."]);
  assert.deepEqual(await lineOf(task), ["question", "none", "Patrick needs your answer"]);
  // Asked again with a notice that left, she has the question.
  wait(1000);
  await ask(task, "Inside only?");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(await lineOf(task), ["question", "sent", null]);
  // One that failed before she wrote is about an earlier question.
  const other = request("Order the sign");
  await ask(other, "Red?");
  push[phone.endpoint] = [500, 500];
  wait(2 * MINUTES);
  await send();
  await call(RUTH, "sendTaskMessage", { task_id: other.id, body: "Yes." });
  wait(1000);
  await write(other, "Thank you.");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual(await lineOf(other), ["message", "sent", null]);
});

/* ---------- Round 29, wave 6 ---------- */

test("f24: the timer that was started since leaves the question in front, on her phone and in the text to copy", async () => {
  const task = request("Homes");
  await ask(task);
  await write(task, "The shop closes at 5 PM.");
  await call(PATRICK, "taskTimer", { task_id: task.id, action: "start" });
  assert.equal((await noticeOf(task))?.kind, "question");
  wait(2 * MINUTES);
  await send();
  assert.deepEqual([shown()[0].title, shown()[0].body, states()], ["Patrick has a question", "Which three homes?", ["question sent", "message dropped"]]);
});
