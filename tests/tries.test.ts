import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { sameTry } from "@/lib/client/tries";
import type { Profile } from "@/lib/types";

// What is sent a second time because the first answer was lost. The real handlers run against a database held in memory:
// every request the Supabase client sends is answered here, and the address below can never resolve.
type Row = Record<string, unknown>;
const BASE = "http://database.invalid";
const tables = new Map<string, Row[]>();
const rows = (table: string) => tables.get(table) ?? tables.set(table, []).get(table)!;
/** Runs once before the next insert into this table, to play the first try that is still on its way. */
let meanwhile: { table: string; run: () => void } | null = null;
/** Calls that fail. done: the database did it and only its answer was lost. run: nothing fails, and this happens just before. skip: so many go well first. */
let broken: { table: string; method: string; done?: boolean; run?: () => void; skip?: number }[] = [];
/** What was deleted from storage. */
let removed: string[] = [];

const answer = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function holds(row: Row, key: string, want: string): boolean {
  // A list of conditions in brackets, one of which may be a list again.
  if (key === "or" || key === "and") {
    const parts = want.slice(1, -1).split(/,(?![^(]*\))/).map((part) => (/^(or|and)\(/.test(part) ? holds(row, part.slice(0, part.indexOf("(")), part.slice(part.indexOf("("))) : holds(row, part.slice(0, part.indexOf(".")), part.slice(part.indexOf(".") + 1))));
    return key === "or" ? parts.some(Boolean) : parts.every(Boolean);
  }
  // A column, or one value inside it: detail->>try.
  const [column, inside] = key.split("->>");
  const found = inside ? (row[column] as Row | null)?.[inside] : row[column];
  const has = found === undefined || found === null ? null : String(found);
  if (want.startsWith("not.")) return !holds(row, key, want.slice(4));
  if (want === "is.null") return has === null;
  if (want.startsWith("in.(")) return want.slice(4, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(has ?? "");
  const [op, value] = [want.slice(0, want.indexOf(".")), want.slice(want.indexOf(".") + 1)];
  if (op === "eq") return has === value;
  if (op === "neq") return has !== value;
  if (op === "gte") return (has ?? "") >= value;
  if (op === "gt") return (has ?? "") > value;
  if (op === "lt") return (has ?? "") < value;
  if (op === "lte") return (has ?? "") <= value;
  throw new Error(`unexpected filter ${key}=${want}`);
}

async function standIn(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  assert.equal(url.origin, BASE);
  if (url.pathname.startsWith("/storage/")) {
    removed.push(...(JSON.parse(String(init?.body)) as { prefixes: string[] }).prefixes);
    return answer(200, []);
  }
  const table = url.pathname.slice("/rest/v1/".length);
  const method = init?.method ?? "GET";
  const one = String(new Headers(init?.headers).get("accept")).includes("vnd.pgrst.object");
  const said = (found: Row[]) => (one ? (found.length === 1 ? answer(200, found[0]) : answer(406, { code: "PGRST116", message: "no rows", details: "", hint: null })) : answer(200, found));
  const fault = broken.find((b) => b.table === table && b.method === method);
  if (fault?.skip) fault.skip -= 1;
  else if (fault) {
    broken.splice(broken.indexOf(fault), 1);
    if (fault.run) {
      fault.run();
      return standIn(input, init);
    }
    const held = broken;
    broken = [];
    if (fault.done) await standIn(input, init);
    broken = held;
    return answer(500, { code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null });
  }
  if (method === "POST") {
    if (meanwhile?.table === table) {
      const { run } = meanwhile;
      meanwhile = null;
      run();
    }
    const sent = JSON.parse(String(init?.body)) as Row | Row[];
    if (Array.isArray(sent)) {
      rows(table).push(...sent.map((r) => ({ id: randomUUID(), ...r })));
      return answer(201, sent.slice(0, 1));
    }
    const row: Row = { id: randomUUID(), created_at: new Date().toISOString(), at: new Date().toISOString(), ...sent };
    if (rows(table).some((r) => r.id === row.id)) return answer(409, { code: "23505", message: "duplicate key value violates unique constraint", details: null, hint: null });
    rows(table).push(row);
    return one ? answer(201, row) : answer(201, [row]);
  }
  const skip = ["select", "order", "limit", "offset", "columns", "on_conflict"];
  let found = rows(table).filter((r) => [...url.searchParams].every(([k, want]) => skip.includes(k) || holds(r, k, want)));
  if (method === "PATCH") found.forEach((r) => Object.assign(r, JSON.parse(String(init?.body))));
  const [by, way] = (url.searchParams.get("order") ?? "").split(".");
  if (by) found = [...found].sort((a, b) => String(a[by]).localeCompare(String(b[by])) * (way === "desc" ? -1 : 1));
  const most = Number(url.searchParams.get("limit"));
  return said(most ? found.slice(0, most) : found);
}

process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = standIn as typeof fetch;
const { handlers } = await import("@/lib/server/rpc");
const { SEND_MS } = await import("@/lib/client/api");

const person = (name: string, role: Profile["role"]) => ({ id: randomUUID(), role, name, email: `${name.split(" ")[0].toLowerCase()}@example.invalid`, timezone: "America/Los_Angeles" }) as Profile;
const [ruth, carol, grace] = [person("Ruth Hale", "agent"), person("Carol Poe", "agent"), person("Grace Lim", "va")];
const as = (p: Profile, fn: string, args: Row) => handlers[fn]({ profile: p, token: "screen" }, args) as Promise<Row>;
const [client, second] = [randomUUID(), randomUUID()];
const [request, other] = [randomUUID(), randomUUID()];
const task = (id: string, over: Row = {}): Row => ({ id, number: 1, project_id: client, agent_id: ruth.id, title: "Find painters", description: "", category: "Other", status: "received", logged_ms: 0, timer_started_at: null, delivered_at: null, eta: null, requested_via: "in_app", created_by: ruth.id, created_at: "2026-12-20T10:00:00Z", ...over });

beforeEach(() => {
  tables.clear();
  rows("profiles").push({ ...ruth }, { ...carol }, { ...grace });
  rows("assignments").push({ va_id: grace.id, agent_id: ruth.id });
  rows("projects").push(...[client, second].map((id) => ({ id, agent_id: ruth.id, client_name: "Dana Whitfield", is_own: false, archived_at: null })));
  rows("tasks").push(task(request), task(other, { title: "Book the stager" }));
  meanwhile = null;
  broken = [];
  removed = [];
});

/* ---------- a file ---------- */

test("a file whose first answer was lost is the file that is there", async () => {
  const path = `${ruth.id}/${client}/a-photo.jpg`;
  const file = { project_id: client, kind: "project", name: "photo.jpg", path, size: 9, mime: "image/jpeg" };
  const first = await as(ruth, "addFile", file);
  assert.equal((await as(ruth, "addFile", file)).id, first.id);
  assert.equal(rows("files").length, 1);
  // Not for another request, not from somebody else, and not what a conversation holds.
  await assert.rejects(as(ruth, "addFile", { ...file, task_id: request, kind: "attachment" }), { message: "That file is already here." });
  await assert.rejects(as(grace, "addFile", file), { message: "That file is already here." });
  rows("events").push({ id: randomUUID(), audio_path: `${ruth.id}/${client}/talk.m4a`, source_path: null });
  await assert.rejects(as(ruth, "addFile", { ...file, path: `${ruth.id}/${client}/talk.m4a` }), { message: "That file is already here." });
});

test("hu3-02: the phone can ask which of its uploads arrived, and hears nothing of anybody else's", async () => {
  const [photo, talk, shot, lost, theirs] = [`${ruth.id}/${client}/a-photo.jpg`, `${ruth.id}/${client}/talk.m4a`, `${ruth.id}/${client}/shot.png`, `${ruth.id}/${client}/lost.m4a`, `${carol.id}/${client}/talk.m4a`];
  await as(ruth, "addFile", { project_id: client, kind: "project", name: "photo.jpg", path: photo, size: 9, mime: "image/jpeg" });
  // Under another client by now, it arrived all the same.
  rows("events").push({ id: randomUUID(), project_id: second, audio_path: talk, source_path: null }, { id: randomUUID(), project_id: client, audio_path: null, source_path: shot }, { id: randomUUID(), audio_path: theirs, source_path: null });
  const ask = async (who: Profile, args: Row) => (await as(who, "uploadsHere", args)) as { paths: string[]; task: boolean };
  assert.deepEqual(await ask(ruth, { paths: [lost, talk, photo, shot, theirs, "../x", 7] }), { paths: [talk, photo, shot], task: false });
  assert.deepEqual(await ask(carol, { paths: [talk, photo, shot], task: request }), { paths: [], task: false });
  assert.deepEqual(await ask(ruth, { paths: [], task: request }), { paths: [], task: true });
  assert.deepEqual(await ask(ruth, { task: randomUUID() }), { paths: [], task: false });
});

test("a file chosen again after a lost answer stays one file, and what was uploaded the second time is cleared away", async () => {
  const id = randomUUID();
  const file = (path: string, over: Row = {}): Row => ({ id, project_id: client, task_id: request, kind: "attachment", name: "plan.pdf", path: `${ruth.id}/${client}/${path}`, size: 9, mime: "application/pdf", ...over });
  const first = await as(grace, "addFile", file("1-plan.pdf"));
  assert.equal((await as(grace, "addFile", file("2-plan.pdf"))).id, first.id);
  assert.deepEqual([rows("files").map((f) => f.path), removed], [[`${ruth.id}/${client}/1-plan.pdf`], [`${ruth.id}/${client}/2-plan.pdf`]]);
  // The very same upload is never cleared away, and another request or person gets nothing of it.
  await as(grace, "addFile", file("1-plan.pdf"));
  assert.equal(removed.length, 1);
  await assert.rejects(as(grace, "addFile", file("3-plan.pdf", { task_id: other })), { status: 500 });
  await assert.rejects(as(ruth, "addFile", file("3-plan.pdf")), { status: 500 });
  const link = { id: randomUUID(), project_id: client, kind: "project", name: "Listing", url: "https://docs.example.com/listing" };
  assert.equal((await as(ruth, "addFile", link)).id, (await as(ruth, "addFile", link)).id);
  // What stands on a row is never cleared away, whatever id comes with it.
  await assert.rejects(as(ruth, "addFile", file("1-plan.pdf", { id: link.id })), { message: "That file is already here." });
  assert.equal(removed.length, 1);
  // Chosen again on purpose it is another file.
  await as(grace, "addFile", file("4-plan.pdf", { id: randomUUID() }));
  assert.equal(rows("files").length, 3);
});

/* ---------- a message ---------- */

test("the same thing again keeps its id, and another thing gets a new one", () => {
  const first = sameTry(null, { text: "Yes", files: ["a 1 2"] });
  assert.equal(sameTry(first, { text: "Yes", files: ["a 1 2"] }).id, first.id);
  assert.notEqual(sameTry(first, { text: "Yes, please", files: ["a 1 2"] }).id, first.id);
  assert.notEqual(sameTry(null, { text: "Yes", files: ["a 1 2"] }).id, first.id);
});

test("a message sent again is kept once, for the User, for a question of the VA and for a reply that was logged", async () => {
  for (const [who, more, asks] of [[ruth, {}, 0], [grace, { ask: true, seen: null }, 1], [grace, { as_agent: true, channel: "call" }, 0]] as [Profile, Row, number][]) {
    for (const table of ["task_messages", "audit_log", "notifications"]) rows(table).length = 0;
    const id = randomUUID();
    const send = () => as(who, "sendTaskMessage", { id, task_id: request, body: "A shared wall is fine.", ...more });
    const first = await send();
    const [log, told] = [rows("audit_log").length, rows("notifications").length];
    const again = await send();
    assert.deepEqual([first.id, again.id, again.body, again.sender_name], [id, id, "A shared wall is fine.", first.sender_name]);
    assert.deepEqual([rows("task_messages").length, rows("audit_log").length, rows("notifications").length], [1, log, told]);
    assert.equal(rows("audit_log").filter((r) => r.action === "task.ask").length, asks);
  }
});

test("a second try is answered also when the request was cancelled since, or when the first is still on its way", async () => {
  const id = randomUUID();
  const send = () => as(ruth, "sendTaskMessage", { id, task_id: request, body: "By noon please." });
  // The first try writes its row between the look and the write of the second.
  meanwhile = { table: "task_messages", run: () => rows("task_messages").push({ id, task_id: request, sender_id: ruth.id, body: "By noon please." }) };
  assert.equal((await send()).id, id);
  assert.equal(rows("task_messages").length, 1);
  rows("tasks")[0].status = "cancelled";
  assert.equal((await send()).id, id);
  await assert.rejects(as(ruth, "sendTaskMessage", { task_id: request, body: "Another one." }), { status: 409 });
});

test("the id of somebody else's message, or of one on another request, gives nothing away", async () => {
  const theirs = await as(grace, "sendTaskMessage", { task_id: request, body: "Only for this request." });
  await assert.rejects(as(ruth, "sendTaskMessage", { id: theirs.id, task_id: request, body: "Mine" }), { status: 500, message: "That was not saved. Try again." });
  await assert.rejects(as(grace, "sendTaskMessage", { id: theirs.id, task_id: other, body: "Mine" }), { status: 500 });
  // Two on purpose are two, and a page from before this still sends.
  await as(ruth, "sendTaskMessage", { id: "none", task_id: request, body: "Yes" });
  await as(ruth, "sendTaskMessage", { task_id: request, body: "Yes" });
  assert.equal(rows("task_messages").length, 3);
});

/* ---------- a request and a conversation ---------- */

const later = (table: string) => rows(table).forEach((r) => (r.created_at = "2026-12-20T10:00:00Z"));
const files = ["a.pdf 1 2"];

test("a request sent again much later is the same request, and its day is set when the first try did not get that far", async () => {
  const id = randomUUID();
  const send = (over: Row = {}) => as(ruth, "createTask", { id, project_id: client, title: "Order lockboxes", description: "Two of them.", needed_by: "2027-01-08", files, ...over });
  assert.equal((await send()).id, id);
  const made = rows("tasks").length;
  later("tasks");
  assert.equal((await send()).id, id);
  assert.equal(rows("tasks").length, made);
  const days = () => rows("audit_log").filter((r) => JSON.stringify(r.detail ?? "").includes("needed_by"));
  assert.equal(days().length, 1);
  // The row was written and the day was not.
  tables.set("audit_log", rows("audit_log").filter((r) => !days().includes(r)));
  await send();
  assert.equal(days().length, 1);
  // Other words are another request, and nobody gets the request of somebody else.
  assert.notEqual((await send({ id: randomUUID(), title: "Order signs" })).id, id);
  await assert.rejects(as(grace, "createTask", { id, project_id: client, title: "Mine", requested_via: "text" }), { status: 500 });
  // Both tries at the same moment.
  const both = randomUUID();
  meanwhile = { table: "tasks", run: () => rows("tasks").push(task(both, { title: "Print flyers" })) };
  assert.equal((await send({ id: both, title: "Print flyers" })).id, both);
  assert.equal(rows("tasks").filter((t) => t.id === both).length, 1);
});

test("a note sent again much later is the same conversation and is read once, also when it was moved since", async () => {
  const id = randomUUID();
  const send = (over: Row = {}) => as(ruth, "createEvent", { id, project_id: client, title: "Note about Dana Whitfield", source: "note", text: "Dana wants a fenced yard and a quiet street.", ...over });
  assert.equal((await send()).id, id);
  later("events");
  assert.equal((await send()).id, id);
  rows("events")[0].project_id = second;
  assert.equal((await send()).id, id);
  assert.equal(rows("audit_log").filter((r) => r.action === "event.create").length, 1);
  assert.equal(rows("events").length, 1);
  assert.notEqual((await send({ id: randomUUID(), text: "Dana wants a fenced yard and two baths." })).id, id);
  await assert.rejects(as(grace, "createEvent", { id, project_id: client, title: "Mine", source: "note", text: "Words of somebody else entirely." }), { status: 500 });
  const both = randomUUID();
  meanwhile = { table: "events", run: () => rows("events").push({ id: both, created_by: ruth.id, project_id: client, title: "Note" }) };
  assert.equal((await send({ id: both, text: "Dana wants a view of the hills." })).id, both);
  assert.equal(rows("events").length, 3);
});

/* ---------- dismissed, and sent back for changes ---------- */

test("a suggestion that is dismissed already is dismissed, and one that was sent is not", async () => {
  Object.assign(rows("tasks")[0], { status: "suggested" });
  const dismiss = (over: Row = {}) => as(ruth, "dismissTask", { task_id: request, ...over });
  assert.deepEqual([await dismiss(), await dismiss()], [{ ok: true }, { ok: true }]);
  assert.equal(rows("audit_log").filter((r) => r.action === "task.dismiss").length, 1);
  await dismiss({ undo: true });
  assert.equal(rows("tasks")[0].status, "suggested");
  rows("tasks")[0].status = "received";
  // With 409 the list is read again.
  await assert.rejects(dismiss(), { status: 409, message: "This suggestion was already sent." });
});

test("changes that were asked for already are not refused, and other words are", async () => {
  Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: "2026-12-21T10:00:00Z" });
  const ask = (note: string) => as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note });
  await ask("Sign it Ruth.");
  const wrote = () => rows("task_messages").map((m) => m.body);
  assert.deepEqual(wrote(), ["Sign it Ruth.", "Ruth asked for changes."]);
  assert.equal((await ask(" Sign it Ruth. ")).status, "in_progress");
  assert.equal(wrote().length, 2);
  await assert.rejects(ask("And shorter."), { message: "This request is not delivered yet." });
  await assert.rejects(as(grace, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note: "Sign it Ruth." }), { message: "This ticket is not delivered yet." });
  // Delivered again, the same words ask for it again.
  rows("tasks")[0].status = "delivered";
  await ask("Sign it Ruth.");
  assert.equal(wrote().filter((b) => b === "Sign it Ruth.").length, 2);
});

test("rb3-4: whatever call fails once while changes are asked for, the same press again brings the words, and only once", async () => {
  const words = "Two bedrooms, not three.";
  const ask = () => as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note: words });
  const came = new Date(Date.now() - 3600000).toISOString();
  // The words are new, or they stand already as a message on the finished work.
  for (const before of [false, true]) {
    let faults = 0;
    for (const table of ["tasks", "task_messages", "audit_log", "facts", "projects", "files", "profiles"])
      for (const method of ["GET", "POST", "PATCH"])
        for (const done of method === "GET" ? [false] : [false, true])
          for (let skip = 0; ; skip++) {
            for (const t of ["task_messages", "audit_log"]) rows(t).length = 0;
            Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: came, agent_feedback: null, eta: null });
            rows("audit_log").push({ id: randomUUID(), action: "task.deliver", object_type: "task", object_id: request, actor_id: grace.id, at: came, detail: { files: 1 } });
            if (before) rows("task_messages").push({ id: randomUUID(), task_id: request, sender_id: ruth.id, sender_role: "agent", channel: "in_app", body: words, created_at: new Date(Date.now() - 60000).toISOString() });
            broken = [{ table, method, done, skip }];
            const first = await ask().then(() => "ok", () => "failed");
            const hit = !broken.length;
            broken = [];
            if (!hit) break;
            faults++;
            const where = `${table} ${method} ${done} ${skip} ${before} ${first}`;
            // Open without the words is a state that only the words can follow.
            if (first === "failed") assert.equal((await ask()).status, "in_progress", where);
            // Its last record alone was not stored: that says nothing on the screen, and nobody presses again.
            if (table === "audit_log" && method === "POST") continue;
            assert.equal((await ask()).status, "in_progress", where);
            const said = rows("task_messages").map((m) => m.body);
            assert.equal(said.filter((b) => b === words).length, 1, where);
            // A line of the product that is not stored is missed by nobody.
            if (table !== "task_messages") assert.deepEqual(said, [words, "Ruth asked for changes."], where);
            await assert.rejects(as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note: "And shorter." }), where);
          }
    assert.ok(faults > 10, String(faults));
  }
});

/** Work that came an hour ago and waits for the User, with the record of its delivery. */
function cameAnHourAgo() {
  const came = new Date(Date.now() - 3600000).toISOString();
  for (const t of ["task_messages", "audit_log"]) rows(t).length = 0;
  Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: came, agent_feedback: null, eta: null });
  rows("audit_log").push({ id: randomUUID(), action: "task.deliver", object_type: "task", object_id: request, actor_id: grace.id, at: came, detail: { files: 1 } });
}
const wroteOn = (from: string, body: string, ago = 0) => rows("task_messages").push({ id: randomUUID(), task_id: request, sender_id: from === "va" ? grace.id : ruth.id, sender_role: from, channel: "in_app", body, created_at: new Date(Date.now() - ago).toISOString() });
const changes = (note: string) => as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note });

test("rb3-4: a second press while the first is still at work writes nothing twice", async () => {
  const words = "Two bedrooms, not three.";
  const real = globalThis.fetch;
  let met = 0;
  // The second press comes just before each call of the first one, and runs to its end there.
  for (let at = 0; ; at++) {
    cameAnHourAgo();
    let [n, second]: [number, Promise<unknown> | null] = [at, null];
    globalThis.fetch = (async (input, init) => {
      if (!second && n-- === 0) {
        second = changes(words).catch((e) => e);
        await second;
      }
      return real(input, init);
    }) as typeof fetch;
    try {
      // One of them may be told that the request just changed.
      await changes(words).catch((e) => assert.equal(e.status, 409, `${at} ${e.message}`));
    } finally {
      globalThis.fetch = real;
    }
    if (!second) break;
    met++;
    assert.equal(rows("tasks")[0].status, "in_progress");
    assert.deepEqual(rows("task_messages").map((m) => m.body).sort(), ["Ruth asked for changes.", words], String(at));
  }
  assert.ok(met > 10, String(met));
});

test("rb3-4: a press that broke off after the words is finished without a second copy, also when the VA has answered, and other words are refused", async () => {
  const words = "The open house ends at 3 PM.";
  let broke = 0;
  for (let skip = 0; ; skip++) {
    cameAnHourAgo();
    broken = [{ table: "audit_log", method: "GET", skip }];
    const first = await changes(words).then(() => "ok", () => "failed");
    const hit = !broken.length;
    broken = [];
    if (!hit) break;
    if (first === "ok" || !rows("task_messages").length) continue;
    broke++;
    await new Promise((r) => setTimeout(r, 3));
    wroteOn("va", "Got it, I am on it.");
    await assert.rejects(changes("And shorter."), { message: "This request is not delivered yet." });
    assert.equal((await changes(words)).status, "in_progress");
    assert.deepEqual(rows("task_messages").map((m) => m.body).sort(), ["Got it, I am on it.", "Ruth asked for changes.", words], String(skip));
    assert.equal(rows("audit_log").at(-1)?.action, "task.sent_back");
  }
  assert.ok(broke > 1, String(broke));
});

test("rb3-4: a remark on the finished work does not stand in the way of changes that broke off before their words", async () => {
  cameAnHourAgo();
  wroteOn("agent", "Thank you, Grace.", 60000);
  broken = [{ table: "tasks", method: "PATCH", done: true }];
  await assert.rejects(changes("Make it shorter."));
  assert.equal(rows("tasks")[0].status, "in_progress");
  await changes("Make it shorter.");
  assert.deepEqual(rows("task_messages").map((m) => m.body), ["Thank you, Grace.", "Make it shorter.", "Ruth asked for changes."]);
  // The next version is another piece of work: the same words ask for changes again.
  await new Promise((r) => setTimeout(r, 3));
  Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: new Date().toISOString(), agent_feedback: null });
  rows("audit_log").push({ id: randomUUID(), action: "task.deliver", object_type: "task", object_id: request, actor_id: grace.id, at: new Date().toISOString(), detail: { files: 1 } });
  await new Promise((r) => setTimeout(r, 3));
  await changes("Make it shorter.");
  assert.equal(rows("task_messages").filter((m) => m.body === "Make it shorter.").length, 2);
  assert.equal(rows("task_messages").filter((m) => m.body === "Ruth asked for changes.").length, 2);
});

test("rb3-4: a request that is simply open takes no words as changes", async () => {
  const ask = () => as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note: "Two bedrooms, not three." });
  const deliver = { id: randomUUID(), action: "task.deliver", object_type: "task", object_id: request, actor_id: grace.id, at: "2026-12-21T10:00:00Z", detail: {} };
  const back = { ...deliver, id: randomUUID(), action: "task.sent_back", at: "2026-12-21T11:00:00Z" };
  for (const [over, log] of [
    // Never delivered, sent back by a VA, not known when it came, and one the VA has asked about since.
    [{ status: "in_progress", agent_feedback: null }, [deliver]],
    [{ status: "in_progress", agent_feedback: "revision_requested" }, [deliver, back]],
    [{ status: "in_progress", agent_feedback: "revision_requested" }, []],
    [{ status: "waiting", agent_feedback: "revision_requested" }, [deliver]],
  ] as [Row, Row[]][]) {
    tables.set("audit_log", [...log]);
    Object.assign(rows("tasks")[0], over);
    await assert.rejects(ask(), { message: "This request is not delivered yet." });
    assert.equal(rows("task_messages").length, 0);
  }
});

test("R24: changes asked for in the words of a message on finished work are not written twice, while the VA has not dealt with it", async () => {
  const came = new Date(Date.now() - 3600000).toISOString();
  const deliver = () => Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: came });
  const words = "The open house ends at 3 PM, not at 4 PM.";
  const ask = () => as(ruth, "setTaskFeedback", { task_id: request, feedback: "revision_requested", note: words });
  const wrote = () => rows("task_messages").map((m) => m.body);
  deliver();
  await as(ruth, "sendTaskMessage", { task_id: request, body: words });
  assert.equal(rows("tasks")[0].status, "delivered");
  assert.equal((await ask()).status, "in_progress");
  assert.deepEqual(wrote(), [words, "Ruth asked for changes."]);
  // The answer was lost: the same again changes nothing.
  assert.equal((await ask()).status, "in_progress");
  assert.equal(wrote().length, 2);
  // The VA said that no reply is needed. Then the words have to come as new ones.
  deliver();
  await new Promise((r) => setTimeout(r, 5));
  rows("audit_log").push({ id: randomUUID(), action: "task.answered", object_type: "task", object_id: request, actor_id: grace.id, at: new Date().toISOString(), detail: {} });
  await ask();
  assert.deepEqual(wrote(), [words, "Ruth asked for changes.", words, "Ruth asked for changes."]);
  // A message from before the work came is about something else.
  Object.assign(rows("tasks")[0], { status: "delivered", delivered_at: new Date(Date.now() + 1000).toISOString() });
  await ask();
  assert.equal(wrote().filter((b) => b === words).length, 3);
});

/* ---------- a note of the VA and a check-in ---------- */

test("a note added again after a lost answer is one note, in the words that were sent last", async () => {
  const [event, line, id] = [randomUUID(), randomUUID(), randomUUID()];
  rows("events").push({ id: event, project_id: client, agent_id: ruth.id, status: "in_review" });
  rows("transcript_lines").push({ id: line, event_id: event, idx: 1, start_ms: null, speaker: "Dana", text: "I want a fenced yard." });
  const add = (statement: string, over: Row = {}) => as(grace, "addFact", { id, event_id: event, section: "needs", statement, line_ids: [line], ...over });
  assert.equal((await add("Dana wants a yard.")).id, id);
  assert.equal((await add("Dana wants a yard.")).id, id);
  const last = await add("Dana wants a fenced yard.");
  assert.deepEqual([last.id, last.verified_by_name, rows("facts").map((f) => f.statement)], [id, "Grace Lim", ["Dana wants a fenced yard."]]);
  assert.notEqual((await add("Dana wants a fenced yard.", { id: randomUUID() })).id, id);
  // Submitted since: the note went with it.
  rows("events")[0].status = "submitted";
  assert.equal((await add("Dana wants a fenced yard.")).id, id);
  await assert.rejects(add("Another", { id: randomUUID() }));
  assert.equal(rows("facts").length, 2);
});

test("a check-in logged or sent again after a lost answer is one check-in", async () => {
  const id = randomUUID();
  const log = (over: Row = {}) => as(grace, "logCheckin", { id, agent_id: ruth.id, channel: "text", asked: [], ...over });
  const sent = () => rows("audit_log").filter((r) => r.action === "checkin.sent").length;
  assert.equal((await log()).doneToday, true);
  await log();
  assert.equal(sent(), 1);
  await log({ id: randomUUID() });
  assert.equal(sent(), 2);
  // The message of this id went out already. Nothing is sent again: here nothing can be, so a second sending would be refused.
  const out = randomUUID();
  rows("audit_log").push({ actor_id: grace.id, action: "checkin.sent", object_id: ruth.id, at: new Date().toISOString(), detail: { channel: "text", try: out } });
  const again = await as(grace, "sendCheckin", { id: out, agent_id: ruth.id, channel: "sms", message: "Hi Ruth, did the work do?" });
  assert.deepEqual([again.delivery, sent()], [{ sent: ["sms"], failed: [] }, 3]);
  await assert.rejects(as(grace, "sendCheckin", { id: randomUUID(), agent_id: ruth.id, channel: "sms", message: "Hi Ruth" }), { status: 502 });
});

test("the service that writes a recording out is not waited for longer than the form waits", async (t) => {
  const { startTranscription } = await import("@/lib/server/pipeline");
  process.env.ASSEMBLYAI_API_KEY = "unit-test";
  let limit = 0;
  t.mock.method(AbortSignal, "timeout", (ms: number) => ((limit = ms), AbortSignal.abort(new DOMException("too long", "TimeoutError"))));
  // A service that never answers: only the limit ends it.
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => (init.signal?.aborted ? Promise.reject(init.signal.reason) : Response.json({ id: "hung" })));
  await assert.rejects(startTranscription("https://files.invalid/talk.m4a"), { name: "TimeoutError" });
  assert.ok(limit < SEND_MS);
});

/* ---------- a write that fails in the middle ---------- */

const draft = (over: Row = {}): Row => ({ id: randomUUID(), task_id: request, project_id: client, name: "Net sheet", kind: "deliverable", status: "draft", created_at: "2026-12-20T11:00:00Z", ...over });
const phone = () => {
  Object.assign(process.env, { RESEND_API_KEY: "unit-test", EMAIL_FROM: "Notique <n@example.invalid>" });
  rows("contact_prefs").push({ agent_id: ruth.id, phone: null, notify: "email", brief: "off" });
};
const queued = (kind: string) => rows("notifications").filter((n) => n.kind === kind).length;

test("hn2-1: when the files cannot be published nothing is delivered, and the next press delivers once", async () => {
  phone();
  Object.assign(rows("tasks")[0], { status: "in_progress", agent_feedback: "revision_requested" });
  rows("files").push(draft({ status: "delivered" }), draft());
  const deliver = () => as(grace, "deliverTask", { task_id: request });
  const now = () => [rows("tasks")[0].status, ...rows("files").map((f) => f.status), queued("delivered"), rows("audit_log").filter((r) => r.action === "task.deliver").length];
  broken = [{ table: "files", method: "PATCH" }];
  await assert.rejects(deliver(), { status: 500, message: "That was not saved. Try again." });
  assert.deepEqual([now(), rows("tasks")[0].delivered_at, rows("tasks")[0].agent_feedback], [["in_progress", "delivered", "draft", 0, 0], null, "revision_requested"]);
  assert.equal((await deliver()).status, "delivered");
  assert.deepEqual(now(), ["delivered", "delivered", "delivered", 1, 1]);
  await assert.rejects(deliver(), { status: 409, message: "This ticket was already delivered." });
  assert.deepEqual(now(), ["delivered", "delivered", "delivered", 1, 1]);
});

test("hn2-1: files that went out although the answer was lost are delivered with that press", async () => {
  phone();
  rows("tasks")[0].status = "waiting";
  rows("files").push(draft(), draft());
  broken = [{ table: "files", method: "PATCH", done: true }];
  assert.equal((await as(grace, "deliverTask", { task_id: request })).status, "delivered");
  assert.deepEqual([queued("delivered"), rows("task_messages").map((m) => m.body)], [1, ["Grace Lim delivered 2 items."]]);
});

test("hn2-1: a ticket that was closed and whose files stayed behind is finished by the next press, whoever presses", async () => {
  phone();
  rows("tasks")[0].status = "in_progress";
  rows("files").push(draft());
  // Closing it was done and the answer was lost, so nobody could put it back.
  broken = [{ table: "tasks", method: "PATCH", done: true }];
  await assert.rejects(as(grace, "deliverTask", { task_id: request }), { status: 500 });
  assert.deepEqual([rows("tasks")[0].status, rows("files")[0].status], ["delivered", "draft"]);
  // It fails once more: the ticket is not opened by a press that found it closed.
  broken = [{ table: "files", method: "PATCH" }];
  await assert.rejects(as(grace, "deliverTask", { task_id: request }), { status: 500 });
  assert.equal(rows("tasks")[0].status, "delivered");
  await as(grace, "deliverTask", { task_id: request });
  assert.deepEqual([rows("files")[0].status, queued("delivered")], ["delivered", 1]);
  // Cancelled is never finished so.
  rows("tasks")[0].status = "cancelled";
  rows("files")[0].status = "draft";
  await assert.rejects(as(grace, "deliverTask", { task_id: request }), { status: 409, message: "This ticket was already cancelled." });
});

test("hn2-1: a delivery that cannot read the last message on the screen changes nothing, and the next press tells the User", async () => {
  phone();
  rows("tasks")[0].status = "in_progress";
  rows("files").push(draft());
  const seen = randomUUID();
  rows("task_messages").push({ id: seen, task_id: request, sender_role: "agent", sender_id: ruth.id, body: "The white one.", created_at: "2026-12-20T11:00:00Z" });
  const deliver = () => as(grace, "deliverTask", { task_id: request, seen });
  broken = [{ table: "task_messages", method: "GET" }];
  await assert.rejects(deliver(), { status: 500 });
  assert.deepEqual([rows("tasks")[0].status, rows("files")[0].status, queued("delivered")], ["in_progress", "draft", 0]);
  assert.equal((await deliver()).status, "delivered");
  const log = rows("audit_log").filter((r) => r.action === "task.deliver").map((r) => r.detail);
  assert.deepEqual([rows("files")[0].status, queued("delivered"), log], ["delivered", 1, [{ files: 1, up_to: "2026-12-20T11:00:00Z" }]]);
});

test("hn2-1: two at the same moment deliver once, and a file removed in that moment opens the ticket again", async () => {
  phone();
  rows("tasks")[0].status = "in_progress";
  rows("files").push(draft());
  // The other press found the ticket closed and published the file first.
  broken = [{ table: "files", method: "PATCH", run: () => (rows("files")[0].status = "delivered") }];
  assert.equal((await as(grace, "deliverTask", { task_id: request })).status, "delivered");
  assert.deepEqual([rows("tasks")[0].status, queued("delivered"), rows("task_messages").length], ["delivered", 0, 0]);
  Object.assign(rows("tasks")[0], { status: "in_progress", delivered_at: null });
  rows("files").push(draft());
  broken = [{ table: "files", method: "PATCH", run: () => rows("files").pop() }];
  await assert.rejects(as(grace, "deliverTask", { task_id: request }), { status: 409, message: "The last file was removed. Add one and deliver again." });
  assert.equal(rows("tasks")[0].status, "in_progress");
});

test("hm2-2: of a long conversation all lines are kept or none, so Try again reads the whole of it", async () => {
  const id = randomUUID();
  const text = Array.from({ length: 1100 }, (_, i) => `Dana: This is line ${i + 1}.`).join("\n");
  rows("events").push({ id, project_id: client, agent_id: ruth.id, title: "Call with Dana", source: "transcript_upload", status: "failed", error: "We could not read this conversation.", raw_text: text, audio_path: null, source_path: null, created_by: ruth.id, status_changed_at: "2026-12-20T10:00:00Z" });
  const again = () => as(grace, "retryEvent", { event_id: id });
  for (const skip of [0, 1]) {
    broken = [{ table: "transcript_lines", method: "POST", skip }];
    await again();
    assert.ok([0, 1100].includes(rows("transcript_lines").length), `${rows("transcript_lines").length} lines`);
  }
  broken = [];
  // The model is out of reach here, so it fails once more, with every line in place.
  await again();
  assert.deepEqual([rows("transcript_lines").length, rows("transcript_lines").at(-1)?.text], [1100, "This is line 1100."]);
});

test("hn2-2: an answer sent again after a failed save ends the waiting, once", async () => {
  const id = randomUUID();
  const send = (over: Row = {}) => as(ruth, "sendTaskMessage", { id, task_id: request, body: "White please.", ...over });
  rows("tasks")[0].status = "waiting";
  // One failure is made good at once, two are said and the next press does what is missing.
  broken = [{ table: "tasks", method: "PATCH" }];
  await send({ id: randomUUID() });
  assert.equal(rows("tasks")[0].status, "in_progress");
  await new Promise((done) => setTimeout(done, 5));
  rows("tasks")[0].status = "waiting";
  broken = [{ table: "tasks", method: "PATCH" }, { table: "tasks", method: "PATCH" }];
  await assert.rejects(send(), { status: 500, message: "That was not saved. Try again." });
  assert.equal(rows("tasks")[0].status, "waiting");
  await send();
  assert.deepEqual([rows("tasks")[0].status, rows("task_messages").filter((m) => m.id === id).length], ["in_progress", 1]);
  // Asked again since: the old answer sent once more does not answer that.
  await new Promise((done) => setTimeout(done, 5));
  await as(grace, "sendTaskMessage", { task_id: request, body: "Which white?", ask: true });
  await send();
  assert.equal(rows("tasks")[0].status, "waiting");
});

test("hn2-2: a question sent again waits and is told once, and changes nothing that came after it", async () => {
  phone();
  const task = rows("tasks")[0];
  const start = (over: Row = {}) => {
    Object.assign(task, { status: "in_progress", timer_started_at: null, ...over });
    for (const table of ["notifications", "audit_log", "files", "task_messages"]) rows(table).length = 0;
    return randomUUID() as string;
  };
  const ask = (id: unknown, over: Row = {}) => as(grace, "sendTaskMessage", { id, task_id: request, body: "Which gate?", ask: true, ...over });
  const cut = async (id: unknown) => {
    broken = [{ table: "tasks", method: "PATCH" }, { table: "tasks", method: "PATCH" }];
    await assert.rejects(ask(id), { status: 500 });
    assert.deepEqual([task.status, queued("question")], ["in_progress", 0]);
  };
  let id = start({ timer_started_at: new Date(Date.now() - 60000).toISOString(), logged_ms: 0 });
  await cut(id);
  await ask(id);
  await ask(id);
  assert.deepEqual([task.status, task.timer_started_at, queued("question")], ["waiting", null, 1]);
  // The timer was started since: the work goes on.
  await as(grace, "taskTimer", { task_id: request, action: "start" });
  await ask(id);
  assert.deepEqual([task.status, !!task.timer_started_at, queued("question")], ["in_progress", true, 1]);
  // The User added a file, which answers it.
  id = start();
  await cut(id);
  rows("files").push({ id: randomUUID(), task_id: request, kind: "attachment", created_at: new Date(Date.now() + 5).toISOString() });
  await ask(id);
  assert.deepEqual([task.status, queued("question")], ["in_progress", 0]);
  // Delivered or cancelled since.
  for (const status of ["delivered", "cancelled"]) {
    id = start();
    await ask(id);
    rows("audit_log").push({ action: "task.deliver", object_id: request, at: new Date(Date.now() + 5).toISOString() });
    task.status = status;
    await ask(id);
    assert.deepEqual([task.status, rows("notifications").length], [status, 1]);
  }
  // A plain message whose notice was never queued gets it, and one that has it gets no second.
  id = start();
  await ask(id, { ask: false });
  assert.equal(queued("message"), 1);
  await ask(id, { ask: false });
  assert.equal(queued("message"), 1);
  rows("notifications").length = 0;
  await ask(id, { ask: false });
  assert.deepEqual([queued("message"), task.status], [1, "in_progress"]);
});

test("hu2-05: a move pressed again after a lost answer says what the first one did", async () => {
  const id = randomUUID();
  Object.assign(rows("projects")[1], { client_name: "Lucy Ferraro" });
  rows("events").push({ id, project_id: client, agent_id: ruth.id, title: "Call with Dana", source: "note", status: "submitted", created_by: ruth.id, audio_path: null, source_path: null, raw_text: "Dana wants a yard.", occurred_at: "2026-12-20T10:00:00Z", settles: [] });
  const move = (args: Row, who = ruth) => as(who, "moveEvent", { event_id: id, ...args });
  const lucy = { project_id: second, client_name: "Lucy Ferraro" };
  assert.deepEqual(await move({ project_id: second }), lucy);
  const event = rows("events")[0];
  // Still being read, read, and verified there.
  for (const status of ["extracting", "ready", "submitted"]) {
    event.status = status;
    assert.deepEqual(await move({ project_id: second }), lucy);
    assert.deepEqual([event.status, rows("audit_log").filter((r) => r.action === "event.move").length], [status, 1]);
  }
  // To a new client, whose name only the window knows.
  const made = await move({ client_name: "Max Orr" });
  event.status = "extracting";
  assert.deepEqual(await move({ client_name: " Max Orr " }), made);
  // Another client is another move, and so is the name of the client it stands at when nobody moved it there under that name.
  await assert.rejects(move({ project_id: client }), { status: 409, message: "This conversation is still being read. Try again in a few minutes." });
  await assert.rejects(move({ client_name: "Max Orr" }, grace), { status: 409 });
  await assert.rejects(move({ client_name: "Somebody" }), { status: 409 });
});

test("rb-6: a request that was cancelled is asked for anew when it is sent again, once", async () => {
  const id = randomUUID();
  const send = (over: Row = {}) => as(ruth, "createTask", { id, project_id: client, title: "Order a sign", description: "For the yard.", files, ...over });
  await send();
  await as(ruth, "cancelTask", { task_id: id });
  const anew = await send();
  assert.notEqual(anew.id, id);
  assert.match(String(anew.id), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  later("tasks");
  assert.equal((await send()).id, anew.id);
  const made = () => rows("tasks").filter((t) => t.title === "Order a sign").map((t) => t.status);
  assert.deepEqual([anew.status, made()], ["received", ["cancelled", "received"]]);
  // Cancelled once more.
  await as(ruth, "cancelTask", { task_id: anew.id });
  const third = await send();
  assert.deepEqual([third.status, made()], ["received", ["cancelled", "cancelled", "received"]]);
  // One that was delivered is still the one that was sent.
  rows("tasks").find((t) => t.id === third.id)!.status = "delivered";
  assert.equal((await send()).id, third.id);
});
