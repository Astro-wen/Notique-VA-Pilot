import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import type { Fact, Profile } from "@/lib/types";
import { freeName, makeCopy, notesText, type ClientCopy } from "@/lib/client/copyOfUser";

// Somebody leaves. The real handlers run against a database, a storage and a sign in service held in memory.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
let tables: Record<string, Row[]> = {};
let stored: string[] = [];
let transcripts: Record<string, number> = {};
/** Runs once, right after this table was changed. */
let meanwhile: { table: string; run: () => void } | null = null;

function passes(row: Row, column: string, expr: string): boolean {
  if (column === "or") return expr.slice(1, -1).split(",").some((p) => passes(row, p.slice(0, p.indexOf(".")), p.slice(p.indexOf(".") + 1)));
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  const [field, inner] = column.split("->>");
  const raw = inner ? row[field]?.[inner] : row[field];
  const value = raw === null || raw === undefined ? null : String(raw);
  if (expr === "is.null") return value === null;
  const [op, wanted] = [expr.slice(0, expr.indexOf(".")), expr.slice(expr.indexOf(".") + 1)];
  if (op === "neq") return value !== wanted;
  if (value === null) return false;
  if (op === "eq") return value === wanted;
  if (op === "in") return wanted.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  throw new Error(`unknown filter ${column}=${expr}`);
}

function database(url: URL, init: RequestInit | undefined): Response {
  const name = url.pathname.slice("/rest/v1/".length);
  const rows = (tables[name] ??= []);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const filters = [...url.searchParams].filter(([k]) => !["select", "order", "columns", "limit", "offset", "on_conflict"].includes(k));
  let out = rows.filter((r) => filters.every(([k, v]) => passes(r, k, v)));
  if (method === "POST")
    out = (Array.isArray(body) ? body : [body]).map((sent: Row) => {
      const same = name === "assignments" && rows.find((r) => r.va_id === sent.va_id && r.agent_id === sent.agent_id);
      if (same) return Object.assign(same, sent);
      const row = { id: randomUUID(), ...sent };
      rows.push(row);
      return row;
    });
  if (method === "PATCH") for (const r of out) Object.assign(r, body);
  if (method === "DELETE") tables[name] = rows.filter((r) => !out.includes(r));
  if (method !== "GET" && meanwhile?.table === name) {
    const { run } = meanwhile;
    meanwhile = null;
    run();
  }
  const total = out.length;
  const from = Number(url.searchParams.get("offset") ?? 0);
  // At most 1000 at a time, as the real one, and only the columns that were asked for.
  if (method === "GET") out = out.slice(from, from + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000)));
  const columns = url.searchParams.get("select") ?? "*";
  if (method === "GET" && /^[\w,]+$/.test(columns)) out = out.map((r) => Object.fromEntries(columns.split(",").map((c) => [c, r[c] ?? null])));
  const single = (new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", message: "no single row" }, { status: 406 });
  if (method === "HEAD") return new Response(null, { headers: { "content-range": `*/${total}` } });
  return Response.json(single ? out[0] : out);
}

/** Lists one folder, as storage does: a folder has no id. */
function storage(url: URL, init: RequestInit | undefined): Response {
  const body = JSON.parse(String(init?.body));
  if (url.pathname.includes("/object/sign/")) return Response.json(body.paths.map((path: string) => (stored.includes(path) ? { path, error: null, signedURL: `/${path}` } : { path, error: "gone", signedURL: null })));
  if (init?.method === "DELETE") {
    stored = stored.filter((p) => !body.prefixes.includes(p));
    return Response.json([]);
  }
  const under = stored.filter((p) => p.startsWith(`${body.prefix}/`)).map((p) => p.slice(body.prefix.length + 1));
  const names = [...new Set(under.map((p) => p.split("/")[0]))].map((n) => ({ name: n, id: under.includes(n) ? randomUUID() : null }));
  return Response.json(names.slice(body.offset, body.offset + body.limit));
}

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
process.env.ASSEMBLYAI_API_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "files.invalid") return url.pathname === "/gone" ? new Response(null, { status: 404 }) : new Response(`bytes of ${url.pathname}`);
  if (url.hostname === "api.assemblyai.com") {
    const id = url.pathname.split("/").at(-1) as string;
    const status = transcripts[id] ?? 404;
    if (status === 200) delete transcripts[id];
    return Response.json({}, { status });
  }
  if (url.pathname.startsWith("/storage/")) return storage(url, init);
  if (url.pathname.startsWith("/auth/v1/admin/users/")) {
    const id = url.pathname.split("/").at(-1);
    tables.profiles = tables.profiles.filter((p) => p.id !== id);
    return Response.json({});
  }
  return database(url, init);
};
console.error = () => {};

const { handlers } = await import("@/lib/server/rpc");
const { reachFor } = await import("@/lib/server/notices");

const person = (role: Profile["role"], name: string) => ({ id: randomUUID(), role, name, email: `${name.split(" ")[0].toLowerCase()}@example.invalid`, timezone: "America/Los_Angeles", closed_at: null }) as unknown as Profile;
const RUTH = person("agent", "Ruth Ames");
const DORA = person("agent", "Dora Lane");
const TESS = person("va", "Tess Moe");
const TOBY = person("va", "Toby Cole");
const LENA = person("admin", "Lena Park");
const ADA = person("admin", "Ada Boss");
const call = (who: Profile, name: string, args: Row = {}) => handlers[name]({ profile: who }, args) as Promise<Row>;
const row = (p: Profile) => tables.profiles.find((x) => x.id === p.id);
const links = () => tables.assignments.map((l) => [l.va_id === TOBY.id ? "Toby" : "Tess", l.agent_id === RUTH.id ? "Ruth" : "Dora", l.created_at]).sort();

beforeEach(() => {
  [stored, transcripts, meanwhile] = [[], {}, null];
  tables = {
    profiles: [RUTH, DORA, TESS, TOBY, LENA, ADA].map((p) => ({ ...p })) as unknown as Row[],
    assignments: [
      { va_id: TESS.id, agent_id: RUTH.id, created_at: "2026-11-01T00:00:00Z" },
      { va_id: TESS.id, agent_id: DORA.id, created_at: "2026-11-02T00:00:00Z" },
      { va_id: TOBY.id, agent_id: DORA.id, created_at: "2026-10-01T00:00:00Z" },
    ],
    audit_log: [],
  };
});

test("a VA who leaves hands the Users on with their days, and an earlier day of the new VA stays", async () => {
  await assert.rejects(call(LENA, "adminSetClosed", { user_id: TESS.id, closed: true }), { message: "Choose who takes over." });
  await assert.rejects(call(LENA, "adminSetClosed", { user_id: TESS.id, closed: true, successor_id: DORA.id }), { message: "Choose another VA." });
  assert.equal(row(TESS)?.closed_at, null);
  await call(LENA, "adminSetClosed", { user_id: TESS.id, closed: true, successor_id: TOBY.id });
  assert.deepEqual(links(), [["Toby", "Dora", "2026-10-01T00:00:00Z"], ["Toby", "Ruth", "2026-11-01T00:00:00Z"]]);
  assert.ok(row(TESS)?.closed_at);
  // A closed VA takes over nobody.
  await assert.rejects(call(LENA, "adminSetClosed", { user_id: TOBY.id, closed: true, successor_id: TESS.id }), { message: "Choose another VA." });
  await call(LENA, "adminSetClosed", { user_id: TOBY.id, closed: true, successor_id: null });
  assert.deepEqual(links(), []);
  await call(LENA, "adminSetClosed", { user_id: TESS.id, closed: false });
  assert.deepEqual([row(TESS)?.closed_at, links()], [null, []]);
});

test("R44: another assistant chosen for a User takes the place of the one before, and the User is told once", async () => {
  const NORA = person("va", "Nora Bell");
  tables.profiles.push({ ...NORA } as unknown as Row);
  const set = (u: Profile, va: Profile | null, was: Profile | null) => call(LENA, "adminSetAssistant", { agent_id: u.id, va_id: va?.id ?? null, was: was?.id ?? null });
  const of = (u: Profile) => tables.assignments.filter((l) => l.agent_id === u.id).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).map((l) => l.va_id);
  const acts = (action: string) => tables.audit_log.filter((r) => r.action === action).length;
  const started = new Date(Date.now() - 60000).toISOString();
  tables.tasks = [RUTH, DORA].map((u) => ({ id: randomUUID(), agent_id: u.id, logged_ms: 0, timer_started_at: started }));
  assert.deepEqual(await set(RUTH, TOBY, TESS), { served_by: [TOBY.id] });
  assert.deepEqual([of(RUTH), acts("assistant.changed"), acts("assignment.add"), acts("assignment.remove")], [[TOBY.id], 1, 1, 1]);
  // The timer of the one before stops, as under Who serves whom. The other User's runs on.
  assert.deepEqual(tables.tasks.map((t) => t.timer_started_at), [null, started]);
  // Pressed again after a lost answer.
  assert.deepEqual(await set(RUTH, TOBY, TESS), { served_by: [TOBY.id] });
  assert.deepEqual([acts("assistant.changed"), acts("assignment.add"), acts("assignment.remove")], [1, 1, 1]);
  // A page from before that change: nothing is overwritten.
  await assert.rejects(set(RUTH, NORA, TESS), { status: 409, message: "This just changed. Reload the page." });
  await assert.rejects(set(RUTH, null, TESS), { status: 409 });
  assert.deepEqual(of(RUTH), [TOBY.id]);
  // Dora has two. The one that is chosen is the assistant, and the other stays beside it.
  assert.deepEqual(await set(DORA, NORA, TOBY), { served_by: [NORA.id, TESS.id] });
  // One who served beside it takes the place, also when a first press broke off before the old one was taken off.
  tables.assignments.push({ va_id: TOBY.id, agent_id: DORA.id, created_at: "2026-12-01T00:00:00Z" });
  meanwhile = { table: "assignments", run: () => { throw new Error("cut off"); } };
  await assert.rejects(set(DORA, TOBY, NORA));
  assert.equal(of(DORA).length, 3);
  assert.deepEqual(await set(DORA, TOBY, NORA), { served_by: [TOBY.id, TESS.id] });
  await assert.rejects(set(DORA, null, TOBY), { status: 409 });
});

test("R44: no assistant, the first one, and who cannot be one", async () => {
  const set = (va: unknown, was: unknown, who = LENA, u: Profile = RUTH) => call(who, "adminSetAssistant", { agent_id: u.id, va_id: va, was });
  assert.deepEqual([await set(null, TESS.id), await set(null, TESS.id)], [{ served_by: [] }, { served_by: [] }]);
  assert.deepEqual(await set(TESS.id, null), { served_by: [TESS.id] });
  assert.equal(tables.audit_log.filter((r) => r.action === "assistant.changed").length, 0);
  for (const id of [DORA.id, ADA.id, randomUUID()]) await assert.rejects(set(id, TESS.id), { message: "That was not saved. Try again." });
  await assert.rejects(set(TESS.id, null, LENA, TOBY));
  await assert.rejects(set(undefined, TESS.id));
  await assert.rejects(set(TOBY.id, TESS.id, TESS), { status: 403 });
  Object.assign(row(TOBY) as Row, { closed_at: "2026-12-26T00:00:00Z" });
  await assert.rejects(set(TOBY.id, TESS.id), { message: "That was not saved. Try again." });
  assert.deepEqual(tables.assignments.filter((l) => l.agent_id === RUTH.id).map((l) => l.va_id), [TESS.id]);
});

test("only the timers that can be this VA's are stopped", async () => {
  const started = new Date(Date.now() - 60000).toISOString();
  tables.tasks = [RUTH, DORA].map((u) => ({ id: randomUUID(), agent_id: u.id, logged_ms: 1000, timer_started_at: started }));
  await call(LENA, "adminSetClosed", { user_id: TESS.id, closed: true, successor_id: null });
  assert.equal(tables.tasks[0].timer_started_at, null);
  assert.ok(tables.tasks[0].logged_ms >= 61000 && tables.tasks[0].logged_ms < 70000);
  // Toby serves Dora as well.
  assert.equal(tables.tasks[1].timer_started_at, started);
  // The minutes are on record with their day, and a timer of this VA is known also where somebody else serves the User.
  const logged = () => tables.audit_log.filter((a) => a.action === "task.time").map((a) => a.object_id);
  assert.deepEqual(logged(), [tables.tasks[0].id]);
  tables.audit_log.push({ actor_id: TOBY.id, action: "task.timer_start", object_type: "task", object_id: tables.tasks[1].id, detail: { at: started }, at: started });
  tables.assignments.push({ va_id: TESS.id, agent_id: DORA.id, created_at: "2026-11-02T00:00:00Z" });
  await call(LENA, "adminSetClosed", { user_id: TOBY.id, closed: true, successor_id: null });
  assert.equal(tables.tasks[1].timer_started_at, null);
  assert.deepEqual(logged(), tables.tasks.map((t) => t.id));
});

test("nobody closes the own account, and one admin always stays", async () => {
  await assert.rejects(call(LENA, "adminSetClosed", { user_id: LENA.id, closed: true }), { message: "You cannot close your own account." });
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: LENA.id }), { message: "You cannot delete your own account." });
  await assert.rejects(call(TESS, "adminSetClosed", { user_id: RUTH.id, closed: true }), { status: 403 });
  // At the same moment the other one closes this one.
  const other = () => (meanwhile = { table: "profiles", run: () => Object.assign(row(LENA) as Row, { closed_at: "2026-12-26T00:00:00Z" }) });
  other();
  await assert.rejects(call(LENA, "adminSetClosed", { user_id: ADA.id, closed: true }), { message: "The last admin stays." });
  assert.equal(row(ADA)?.closed_at, null);
  Object.assign(row(LENA) as Row, { closed_at: null });
  other();
  await assert.rejects(call(LENA, "adminUpdateUser", { user_id: ADA.id, name: ADA.name, role: "va" }), { message: "The last admin stays." });
  assert.equal(row(ADA)?.role, "admin");
});

test("a closed User gets no notice, and no VA", async () => {
  process.env.RESEND_API_KEY = "unit-test";
  process.env.EMAIL_FROM = "Notique <hello@example.invalid>";
  tables.contact_prefs = [{ agent_id: RUTH.id, phone: null, notify: "email", brief: "email" }];
  assert.equal((await reachFor(RUTH.id)).email, true);
  await call(LENA, "adminSetClosed", { user_id: RUTH.id, closed: true });
  assert.equal((await reachFor(RUTH.id)).email, false);
  await assert.rejects(call(LENA, "adminSetAssignment", { va_id: TOBY.id, agent_id: RUTH.id, on: true }));
  // The old one is kept, so that opening the account again brings everything back.
  assert.equal(links().length, 3);
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
});

test("everything of a User goes, a step that fails leaves the person closed, and the next try ends it", async () => {
  const mine = (u: Profile) => {
    const [project, event, deleted, note, oldNote, task, oldClient] = Array.from({ length: 7 }, () => randomUUID());
    (tables.projects ??= []).push({ id: project, agent_id: u.id, client_name: "Olive Marsh", is_own: false });
    (tables.events ??= []).push({ id: event, agent_id: u.id, project_id: project, stt_id: `stt-${u.name.split(" ")[0]}` });
    (tables.tasks ??= []).push({ id: task, agent_id: u.id, project_id: project });
    (tables.facts ??= []).push({ id: note, event_id: event, project_id: project });
    tables.audit_log.push(
      { id: 1, actor_id: u.id, action: "fact.correct", object_type: "fact", object_id: note, detail: { statement: "Olive has $395,000." } },
      { id: 2, actor_id: TESS.id, action: "task.open", object_type: "task", object_id: task, detail: { title: "Find a home" } },
      // Of a conversation that was deleted while the account was open: its notes, and its transcript that would not go.
      { id: 3, actor_id: TESS.id, action: "event.delete", object_type: "event", object_id: deleted, detail: { agent_id: u.id, title: "Call with Olive", gone: [oldNote], transcript_left: `old-${u.name.split(" ")[0]}` } },
      { id: 4, actor_id: TESS.id, action: "event.submit", object_type: "event", object_id: deleted, detail: {} },
      { id: 5, actor_id: TESS.id, action: "fact.settle", object_type: "fact", object_id: oldNote, detail: { statement: "Olive said more." } },
      { id: 6, actor_id: LENA.id, action: "assignment.add", object_type: "profile", object_id: TESS.id, detail: { agent_id: u.id } },
      // Of an empty client that was deleted.
      { id: 7, actor_id: TESS.id, action: "project.past", object_type: "project", object_id: oldClient, detail: null },
      { id: 8, actor_id: TESS.id, action: "project.delete", object_type: "project", object_id: oldClient, detail: { agent_id: u.id, client_name: "Olive Marsh Jr." } },
    );
    stored.push(`${u.id}/${project}/offer.pdf`, `${u.id}/${project}/more/plan.pdf`);
    transcripts[`stt-${u.name.split(" ")[0]}`] = transcripts[`old-${u.name.split(" ")[0]}`] = 200;
  };
  mine(RUTH);
  mine(DORA);
  const dora = () => JSON.stringify([...["projects", "events", "tasks", "facts"].map((t) => tables[t].at(-1)), tables.audit_log.filter((r) => r.action !== "user.close" && r.action !== "user.delete").slice(-8), stored.slice(-2), transcripts["stt-Dora"]]);
  const before = dora();
  assert.deepEqual(await call(LENA, "adminAccountHolds", { user_id: RUTH.id }), { clients: 1, conversations: 1, requests: 1, files: 2, work: false });
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: RUTH.id, confirm: "Ruth" }), { message: "Type Ruth Ames to delete." });
  assert.equal(row(RUTH)?.closed_at, null);

  transcripts["stt-Ruth"] = 500;
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: RUTH.id, confirm: "Ruth Ames" }), { message: "Not everything was deleted. Try again." });
  assert.ok(row(RUTH)?.closed_at);
  // The number of the transcript is still known.
  assert.equal(tables.events.length, 2);

  transcripts["stt-Ruth"] = 200;
  await call(LENA, "adminDeleteUser", { user_id: RUTH.id, confirm: " Ruth Ames " });
  assert.deepEqual([row(RUTH), tables.projects.length, tables.events.length, stored.length, Object.keys(transcripts).sort()], [undefined, 1, 1, 2, ["old-Dora", "stt-Dora"]]);
  assert.equal(dora(), before);
  const left = tables.audit_log.filter((r) => JSON.stringify(r).includes(RUTH.id));
  assert.deepEqual(left.map((r) => [r.actor_id, r.action, r.detail]), [[LENA.id, "user.delete", { role: "agent", clients: 1, conversations: 1, requests: 1, files: 2 }]]);
  assert.ok(!JSON.stringify(tables).includes("Ruth"));
  // What is left in the log about clients that are gone is the other User's.
  assert.deepEqual(tables.audit_log.filter((r) => r.object_type === "project").length, 2);
});

test("a VA who did work cannot be deleted, one who did none goes", async () => {
  tables.facts = [{ id: randomUUID(), verified_by: TESS.id }];
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: TESS.id, successor_id: null }), { message: "Tess Moe has done work here. Close the account instead." });
  tables.task_drafts = [{ task_id: randomUUID(), edited_by: TOBY.id }];
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: TOBY.id, successor_id: null }), { message: "Toby Cole has done work here. Close the account instead." });
  [tables.task_drafts, tables.user_notes] = [[], [{ agent_id: RUTH.id, updated_by: TOBY.id }]];
  await assert.rejects(call(LENA, "adminDeleteUser", { user_id: TOBY.id, successor_id: null }), { message: "Toby Cole has done work here. Close the account instead." });
  tables.user_notes = [];
  await call(LENA, "adminDeleteUser", { user_id: TOBY.id, successor_id: null });
  assert.equal(row(TOBY), undefined);
  assert.ok(row(TESS));
});

/* ---------- The copy ---------- */

const note = (more: Partial<Fact>) => ({ id: randomUUID(), section: "budget", statement: "Olive can go to $390,000.", event_occurred_at: "2026-12-24T20:00:00Z", follow_up_date: null, follow_up_condition: null, evidence: [], ...more }) as Fact;
const client = (more: Partial<ClientCopy> = {}): ClientCopy =>
  ({ project: { id: "p", client_name: "Olive Marsh", deal_type: "buyer", area: "Ballard", budget: null, is_own: false }, contacts: [], notes: [], unchecked: [], waiting: [], answered: [], earlier: [], watches: [], conversations: [], requests: [], files: [], links: [], ...more }) as unknown as ClientCopy;

test("Notes.txt says who the client is, the notes by section, the requests and the words", () => {
  const text = notesText(
    client({
      contacts: [{ kind: "phone", value: "+12065550188", person: "Olive" }] as ClientCopy["contacts"],
      notes: [note({}), note({ section: "next_steps", statement: "Ruth will send the plan.", follow_up_date: "2026-12-28" })],
      unchecked: [note({ section: "next_steps", statement: "Ruth will call the lender.", unverified: true })],
      files: [{ name: "IMG_2034.txt", url: null, note: "Inspection of the old roof" }, { name: "Photo list.txt", url: null, request: "Order photos" }, { name: "Plan.pdf", url: null, note: null, request: null }],
      conversations: [{ title: "First call", source: "recording", occurred_at: "2026-12-24T20:00:00Z", summary: "They talked.", lines: [{ speaker: "Olive", text: "We can go to 390." }] }],
      watches: [{ condition: "The price of 118 Fern St changes", status: "met", met_at: "2026-12-25T20:00:00Z" }, { condition: "A home with a fenced yard is listed", status: "active", met_at: null }],
      requests: [{ title: "Find a home", description: "Three of them.", status: "delivered", delivered_at: "2026-12-25T20:00:00Z", messages: [{ at: "2026-12-24T21:00:00Z", by: "Tess Moe", body: "Which area?" }] }] as unknown as ClientCopy["requests"],
      links: [{ name: "Listing", url: "https://example.com/1", request: "Find a home", note: "The one with the yard" }],
    }),
    "America/Los_Angeles",
    ["Offer.pdf"],
  );
  assert.equal(
    text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"),
    `Olive Marsh
Buyer, Ballard
206 555 0188 (Olive)


BUDGET AND FINANCING

- Olive can go to $390,000.
  Said Thu, Dec 24, 2026


PROMISES

- Ruth will send the plan.
  Due Mon, Dec 28, 2026
  Said Thu, Dec 24, 2026


NOT CHECKED YET

- Ruth will call the lender.
  Said Thu, Dec 24, 2026


WATCHING FOR

- The price of 118 Fern St changes
  Happened Fri, Dec 25, 2026
- A home with a fenced yard is listed


REQUESTS

- Find a home
  Delivered Fri, Dec 25, 2026
  Three of them.
  Thu, Dec 24, 2026, 1:00 PM, Tess Moe
    Which area?


CONVERSATIONS

First call
Recording, Thu, Dec 24, 2026, 12:00 PM

They talked.

Olive: We can go to 390.


FILES

- IMG_2034.txt
  Inspection of the old roof
- Photo list.txt
  Request: Order photos
- Plan.pdf


LINKS

- Listing
  https://example.com/1
  Request: Find a home
  The one with the yard


FILES THAT COULD NOT BE ADDED

- Offer.pdf
`,
  );
});

test("a file gets a name every computer takes, and no two are the same", () => {
  const taken = new Set<string>();
  assert.deepEqual(["a/b:c.pdf", "A b c.pdf", "..", "x".repeat(200) + ".pdf"].map((n) => freeName(n, taken)), ["a b c.pdf", "A b c 2.pdf", "File", `${"x".repeat(100)}.pdf`]);
});

test("the zip has a folder for each client, and names what could not be fetched", async () => {
  const cards: Record<string, ClientCopy> = {
    one: client({ files: [{ name: "Offer.pdf", url: "http://files.invalid/offer" }, { name: "offer.pdf", url: "http://files.invalid/offer2", note: "The second one" }, { name: "Lost.pdf", url: "http://files.invalid/gone", note: "Of the roof" }, { name: "Never.pdf", url: null }] }),
    two: client(),
    own: client({ project: { client_name: "Ruth", is_own: true } as ClientCopy["project"] }),
  };
  const heard: number[] = [];
  const { zip, missing } = await makeCopy({ name: "Ruth Ames", timezone: "America/Los_Angeles", clients: ["one", "two", "own"].map((id) => ({ id, files: 0 })) }, async (id) => cards[id], (n) => heard.push(n));
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ["Olive Marsh 2/Notes.txt", "Olive Marsh/Files/Offer.pdf", "Olive Marsh/Files/offer 2.pdf", "Olive Marsh/Notes.txt"]);
  assert.equal(strFromU8(files["Olive Marsh/Files/Offer.pdf"]), "bytes of /offer");
  assert.match(strFromU8(files["Olive Marsh/Notes.txt"]), /FILES\r\n\r\n- Offer\.pdf\r\n- offer 2\.pdf\r\n  The second one\r\n/);
  assert.match(strFromU8(files["Olive Marsh/Notes.txt"]), /- Lost\.pdf\r\n  Of the roof\r\n- Never\.pdf/);
  assert.deepEqual([missing, heard], [2, [1, 2, 3, 4]]);
});

/** Ruth with one client, two conversations and three requests. */
function ruthsClient() {
  const [project, checked, fresh] = [randomUUID(), randomUUID(), randomUUID()];
  tables.projects = [{ id: project, agent_id: RUTH.id, client_name: "Olive Marsh", deal_type: "buyer", is_own: false, created_at: "2026-12-01T00:00:00Z" }];
  const talk = (id: string, title: string, more: Row) => ({ id, agent_id: RUTH.id, project_id: project, title, source: "transcript_upload", occurred_at: "2026-12-24T20:00:00Z", settles: [], speaker_map: {}, ...more });
  tables.events = [
    talk(checked, "First call", { status: "submitted", submitted_at: "2026-12-24T21:00:00Z", source_path: `${RUTH.id}/${project}/first.docx`, source_name: "Olive call.docx" }),
    talk(fresh, "Second call", { status: "ready", source_path: `${RUTH.id}/${project}/lost.vtt`, source_name: "Second.vtt" }),
  ];
  stored = [`${RUTH.id}/${project}/first.docx`];
  const task = (title: string, status: string, more: Row = {}) => ({ id: randomUUID(), agent_id: RUTH.id, project_id: project, title, description: "", status, is_request: true, created_at: "2026-12-24T22:00:00Z", assigned_at: "2026-12-25T20:00:00Z", origin_fact_id: null, delivered_at: null, ...more });
  tables.tasks = [task("Find a notary", "cancelled"), task("Find a price for a yard sign", "received"), task("Compare two lenders", "in_progress"), task("Never sent", "cancelled", { assigned_at: null }), task("Not wanted", "dismissed")];
  tables.task_messages = [{ id: randomUUID(), task_id: tables.tasks[0].id, sender_id: null, sender_role: "system", body: "Tess cancelled this request: Olive has one.", created_at: "2026-12-25T21:00:00Z" }];
  const fact = (event: string, n: number, verdict: string) => ({ id: randomUUID(), project_id: project, event_id: event, section: "needs", statement: `Note ${n} of ${verdict}.`, verdict, evidence: [], position: n, confidence: 0.9, resolved_at: null, supersedes_id: null, created_at: "2026-12-24T20:10:00Z", follow_up_date: null });
  tables.facts = [...Array.from({ length: 2300 }, (_, i) => fact(checked, i, "approved")), ...Array.from({ length: 1001 }, (_, i) => fact(fresh, i, "pending"))];
  return project;
}

test("the copy has every note of a client, the file a conversation was read from, and what was cancelled", async () => {
  const project = ruthsClient();
  const copy = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  assert.deepEqual([copy.notes, copy.unchecked].map((list) => new Set(list.map((n) => n.statement)).size), [2300, 1001]);
  assert.deepEqual(copy.files.map((f) => [f.name, !!f.url]).sort(), [["Olive call.docx", true], ["Second.vtt", false]]);
  // The last of the 2300 notes of the first call got other words after it was submitted. That summary is left out.
  tables.events.forEach((e) => Object.assign(e, { summary: "They talked." }));
  tables.facts.forEach((f) => Object.assign(f, { origin: "ai", ai_statement: f.statement }));
  Object.assign(tables.facts.filter((f) => f.event_id === tables.events[0].id).sort((a, b) => a.id.localeCompare(b.id)).at(-1)!, { verdict: "edited", ai_statement: "Other words.", verified_at: "2026-12-24T22:00:00Z" });
  const again = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  assert.deepEqual(again.conversations.map((c) => [c.title, c.summary]).sort(), [["First call", null], ["Second call", "They talked."]]);
  const list = (await call(LENA, "adminExport", { user_id: RUTH.id })) as Row;
  assert.deepEqual(list.clients, [{ id: project, files: 2 }]);
  const text = notesText(copy, "America/Los_Angeles").replace(/\r\n/g, "\n");
  assert.ok(text.includes(`- Find a notary
  Cancelled
  Fri, Dec 25, 2026, 1:00 PM
    Tess cancelled this request: Olive has one.`));
  assert.ok(text.includes(`- Find a price for a yard sign
  Sent Fri, Dec 25, 2026
`));
  assert.ok(text.includes(`- Compare two lenders
  In progress
  Sent Fri, Dec 25, 2026
`));
  assert.ok(!/Never sent|Not wanted/.test(text));
});

test("d3: every note is in the copy once, whatever a waiting conversation would change", async () => {
  const project = ruthsClient();
  const [checked, fresh] = tables.events;
  const waits = { ...fresh, id: randomUUID(), title: "Third call", status: "escalated" };
  tables.events.push(waits);
  const fact = (event: Row, statement: string, verdict: string, more: Row = {}): Row => ({ id: randomUUID(), project_id: project, event_id: event.id, section: "next_steps", tag: "User", statement, verdict, evidence: [], position: 0, confidence: 0.9, resolved_at: null, supersedes_id: null, created_at: "2026-12-24T20:10:00Z", follow_up_date: null, ...more });
  const plan = fact(checked, "Ruth will send the plan.", "approved");
  const visit = fact(checked, "The visit is on Monday.", "approved", { section: "timeline", tag: null });
  const taxes = fact(checked, "The taxes are $4,000.", "edited", { section: "budget", tag: null });
  const pat = fact(checked, "Who is Pat?", "insufficient", { section: "questions", tag: null });
  const price = fact(checked, "Olive can go to $380,000.", "approved", { section: "budget", tag: null, resolved_at: "2026-12-24T21:00:00Z" });
  const newVisit = fact(fresh, "The visit is on Tuesday.", "pending", { section: "timeline", tag: null, supersedes_id: visit.id });
  const newPlan = fact(fresh, "Ruth will send the new plan.", "approved", { supersedes_id: plan.id });
  const asked = fact(fresh, "Does Olive have a lender?", "insufficient", { section: "questions", tag: null });
  tables.facts = [plan, visit, taxes, pat, price, newVisit, newPlan, asked, fact(waits, "Olive is upset.", "pending", { section: "risks", tag: null }), fact(checked, "Nobody said this.", "declined"), fact(fresh, "Nor this.", "declined")];
  Object.assign(fresh, { settles: [plan.id, visit.id, taxes.id, pat.id] });
  // The promise has its ticket, and the ticket went on to the new note.
  Object.assign(tables.tasks[1], { origin_fact_id: newPlan.id });
  tables.audit_log.push({ id: "1", action: "task.follow", object_type: "task", object_id: tables.tasks[1].id, at: "2026-12-24T22:00:00Z", detail: { from: plan.id, to: newPlan.id, before: {}, after: {} } });
  const copy = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  const said = (list: Fact[]) => list.map((f) => f.statement).sort();
  assert.deepEqual(
    [copy.notes, copy.unchecked, copy.waiting, copy.answered, copy.earlier].map(said),
    [["Ruth will send the plan.", "The taxes are $4,000.", "The visit is on Monday."], ["Does Olive have a lender?", "Olive is upset.", "Ruth will send the new plan.", "The visit is on Tuesday."], [copy.waiting[0].statement], [], ["Olive can go to $380,000."]],
  );
  assert.equal(copy.waiting[0].id, pat.id);
  const text = notesText(copy, "America/Los_Angeles").replace(/\r\n/g, "\n");
  for (const f of tables.facts) assert.equal(text.split(`- ${f.statement}\n`).length - 1, f.verdict === "declined" ? 0 : 1, f.statement);
  assert.match(text, /PROMISES\n\n- Ruth will send the plan\./);
  // Once everything is checked, what was replaced is an earlier note.
  Object.assign(fresh, { status: "submitted", submitted_at: "2026-12-25T21:00:00Z" });
  for (const f of [plan, visit, taxes, pat]) f.resolved_at = "2026-12-25T21:00:00Z";
  newVisit.verdict = "approved";
  const later = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  const all = [later.notes, later.unchecked, later.waiting, later.answered, later.earlier].flat();
  assert.deepEqual([all.length, new Set(all.map((f) => f.id)).size, said(later.notes)], [9, 9, ["Ruth will send the new plan.", "The visit is on Tuesday."]]);
});

test("d60 and d61: a file has its words and its request, and a cancelled request its day", async () => {
  const project = ruthsClient();
  tables.facts = [];
  const [notary, sign] = tables.tasks;
  const file = (name: string, more: Row) => ({ id: randomUUID(), project_id: project, task_id: null, kind: "project", status: "delivered", name, note: null, url: null, path: `${RUTH.id}/${project}/${name}`, created_at: "2026-12-24T20:10:00Z", ...more });
  tables.files = [file("IMG_2034.txt", { note: "Inspection of the old roof" }), file("Photo list.txt", { kind: "deliverable", task_id: sign.id }), file("First try.txt", { kind: "deliverable", status: "draft", task_id: sign.id }), file("Listing", { path: null, url: "https://example.com/1", task_id: notary.id, note: "The one with the yard" })];
  stored.push(`${RUTH.id}/${project}/IMG_2034.txt`, `${RUTH.id}/${project}/Photo list.txt`);
  tables.audit_log.push({ id: "1", action: "task.needed_by", object_type: "task", object_id: notary.id, at: "2026-12-24T22:00:00Z", detail: { needed_by: "2026-12-30" } });
  const copy = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  const text = notesText(copy, "America/Los_Angeles").replace(/\r\n/g, "\n");
  for (const lines of [
    "- IMG_2034.txt\n  Inspection of the old roof\n",
    `- Photo list.txt\n  Request: ${sign.title}\n`,
    "- Listing\n  https://example.com/1\n  Request: Find a notary\n  The one with the yard\n",
    "- Find a notary\n  Cancelled\n  Needed by Wed, Dec 30, 2026\n",
  ]) assert.ok(text.includes(lines), lines);
  assert.doesNotMatch(text, /First try/);
});

test("e47, e50, e72: an unchecked summary, one older than a correction and work without a file say so", async () => {
  const text = notesText(
    client({
      requests: [{ title: "Which day is trash pickup?", description: "", status: "delivered", delivered_at: "2026-12-25T20:00:00Z", no_file: true, messages: [] }, { title: "Find a home", description: "", status: "delivered", delivered_at: "2026-12-25T20:00:00Z", messages: [] }] as unknown as ClientCopy["requests"],
      conversations: [{ title: "First call", source: "recording", occurred_at: "2026-12-24T20:00:00Z", summary: "They talked.", lines: [] }, { title: "Second call", source: "recording", occurred_at: "2026-12-24T20:00:00Z", summary: "They wrote.", unchecked: true, older: true, lines: [] }, { title: "Third call", source: "recording", occurred_at: "2026-12-24T20:00:00Z", summary: null, unchecked: true, older: true, lines: [] }],
    }),
    "America/Los_Angeles",
  ).replace(/\r\n/g, "\n");
  assert.ok(text.includes("- Which day is trash pickup?\n  Finished Fri, Dec 25, 2026\n"));
  assert.ok(text.includes("- Find a home\n  Delivered Fri, Dec 25, 2026\n"));
  assert.ok(text.includes("First call\nRecording, Thu, Dec 24, 2026, 12:00 PM\n\nThey talked.\n"));
  assert.ok(text.includes("Second call\nRecording, Thu, Dec 24, 2026, 12:00 PM\n\nNot checked yet\nThey wrote.\nWritten before your correction.\n"));
  assert.match(text, /Third call\nRecording, Thu, Dec 24, 2026, 12:00 PM\n$/);
});

test("e47, e50, e55: the copy knows what is checked, what was corrected, and which request has another day now", async () => {
  const project = ruthsClient();
  const [checked, fresh] = tables.events;
  for (const e of tables.events) e.summary = "Olive can go to $380,000.";
  const fact = (event: Row, statement: string, verdict: string, more: Row = {}): Row => ({ id: randomUUID(), project_id: project, event_id: event.id, section: "next_steps", tag: "User", statement, ai_statement: statement, origin: "ai", verdict, evidence: [], position: 0, confidence: 0.9, resolved_at: null, supersedes_id: null, verified_at: null, created_at: "2026-12-24T20:10:00Z", follow_up_date: null, ...more });
  const [was, budget] = ["Olive can go to $380,000.", "Olive can go to $390,000."];
  const photos = fact(checked, "Ruth will book the photos for Friday, January 8.", "approved", { follow_up_date: "2027-01-08", resolved_at: "2026-12-25T21:00:00Z" });
  const plan = fact(checked, "Ruth will send the plan.", "approved", { follow_up_date: "2027-01-05", resolved_at: "2026-12-25T21:00:00Z" });
  const moved = fact(checked, "Ruth will book the photos for Monday, January 11.", "approved", { follow_up_date: "2027-01-11", supersedes_id: photos.id });
  const mine = fact(fresh, budget, "edited", { section: "budget", tag: null, ai_statement: was, verified_by: RUTH.id, verified_at: "2026-12-25T20:00:00Z" });
  tables.facts = [photos, plan, moved, mine];
  Object.assign(tables.tasks[1], { origin_fact_id: moved.id });
  Object.assign(tables.tasks[2], { origin_fact_id: plan.id });
  tables.audit_log.push(
    { id: "1", action: "task.follow", object_type: "task", object_id: tables.tasks[1].id, at: "2026-12-24T22:00:00Z", detail: { from: photos.id, to: moved.id, before: {}, after: {} } },
    { id: "2", action: "fact.correct", object_type: "fact", object_id: mine.id, actor_id: RUTH.id, at: "2026-12-25T20:00:00Z", detail: { before_statement: was, statement: budget } },
  );
  const copy = (await call(LENA, "adminExport", { user_id: RUTH.id, project_id: project })) as unknown as ClientCopy;
  assert.deepEqual(copy.conversations.map((c) => [c.title, c.summary, c.unchecked, c.older]).sort(), [["First call", was, undefined, undefined], ["Second call", was, true, true]]);
  const text = notesText(copy, "America/Los_Angeles").replace(/\r\n/g, "\n");
  assert.ok(text.includes(`- ${photos.statement}\n  Said `), text);
  // The day a request still has stays under its earlier note, and the new day under the new one.
  assert.ok(text.includes("- Ruth will send the plan.\n  Due Tue, Jan 5, 2027\n"), text);
  assert.deepEqual(copy.notes.find((f) => f.id === moved.id)?.follow_up_date, "2027-01-11");
});

test("f55: the copy says which day a promise has now, as the page does", () => {
  const promise = (more: Row = {}) => ({ id: "p1", section: "next_steps", tag: "User", statement: "Ruth will order the lockbox by Monday, January 4.", follow_up_date: "2027-01-06", day_time: "3 PM", event_occurred_at: "2026-12-24T20:00:00Z", verdict: "approved", evidence: [], ...more });
  const said = (note: Row, description = "Ruth changed the day from Monday, January 4 to Wednesday, January 6 at 3 PM.\n\nFor the house.") => {
    const text = notesText(client({ notes: [note] as unknown as ClientCopy["notes"], requests: [{ title: "Order the lockbox", description, origin_fact_id: "p1", status: "received", messages: [] }] as unknown as ClientCopy["requests"] }), "America/Los_Angeles").replace(/\r\n/g, "\n");
    return text.split("PROMISES\n\n")[1].split("\n").slice(0, 3);
  };
  assert.deepEqual(said(promise()), ["- Ruth will order the lockbox by Monday, January 4.", "  Now due Wed, Jan 6, 2027 at 3 PM", "  Said Thu, Dec 24, 2026"]);
  // One whose sentence names no day, or the day it has, was not written with another one.
  assert.equal(said(promise({ statement: "Ruth will order the lockbox." }), "For the house.")[1], "  Due Wed, Jan 6, 2027 at 3 PM");
  assert.equal(said(promise({ statement: "Ruth will order the lockbox by Wednesday, January 6." }), "For the house.")[1], "  Said Thu, Dec 24, 2026");
});
