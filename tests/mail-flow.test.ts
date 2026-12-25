import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { ServerKit } from "@/lib/server/kit";
import { bodyParagraphs, mailLines } from "@/lib/server/mail/clean";
import { zonedInstant } from "@/lib/server/mail/dates";
import { addressQuery, assertScopedQuery, getThread, nameQuery, searchThreadIds } from "@/lib/server/mail/gmail";
import { buildCardIndex, buildLabelBook, suggestFor } from "@/lib/server/mail/match";
import { createMcpClient } from "@/lib/server/mail/mcp";
import type { McpClient } from "@/lib/server/mail/mcp";
import { MAIL, senderKey } from "@/lib/server/mail/model";
import type { PracticeIdentity } from "@/lib/server/mail/model";
import { PRACTICE_SCRIPT, practiceId, practiceMailbox } from "@/lib/server/mail/practice/content";
import type { ScriptMessage } from "@/lib/server/mail/practice/content";
import { PRACTICE_PEOPLE } from "@/lib/server/mail/practice/people";
import { PRACTICE_MAIL_OFF } from "@/lib/server/mail/practice/allowed";
import { compileQuery } from "@/lib/server/mail/practice/query";
import type { RawLine } from "@/lib/server/pipeline";
import type { Ctx } from "@/lib/server/rpc";
import { nextBusinessDayNine } from "@/lib/server/time";
import type { MailStatus, Profile, Project } from "@/lib/types";

// No network and no database. Every request the modules send is answered from memory: the database the way
// PostgREST answers, the mailbox by the practice server itself. Neither address below can ever resolve,
// so a request that slipped past the stand in would fail instead of reaching a real server.
const BASE = "http://database.invalid";
const MAIL_ORIGIN = "https://mail.invalid";
const MAIL_URL = `${MAIL_ORIGIN}/api/mcp/practice-mail`;

// The pattern components/TaskThread.tsx turns into a link.
const LINKED = /((?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,;:!?'"])/;

const TZ = "America/Los_Angeles";
// 10:00 on Wednesday, December 23, 2026 in Los Angeles. That is the connect day, D.
const T0 = "2026-12-23T18:00:00.000Z";
/** 22:00 on a story day. Every message of that day is out by then, and the next one is hours away. */
const evening = (day: number) => zonedInstant(2026, 12, 23 + day, 22, 0, TZ);
const DAY_ONE = evening(0);
const LAST_DAY = evening(13);

type Row = Record<string, unknown>;

/* ------------------------------------------------------------------ */
/* The database, held in memory                                        */
/* ------------------------------------------------------------------ */

/** A table that is not here answers like one the migration has not created. */
const tables = new Map<string, Row[]>();
/** Everything that was written or asked, in order. Steps of the kit are listed too, as method "KIT". */
let requests: { method: string; table: string; query: string; body: Row | null }[] = [];
/** Requests that fail with this error code, as "METHOD table". */
const broken = new Map<string, string>();
/** Runs before every database request, to play someone else's change at an exact moment. */
let beforeRequest: ((method: string, table: string, body: Row | null) => void) | null = null;
/** What a stand in could not answer. The Supabase client swallows a throw from fetch, so these are checked after each test. */
let problems: string[] = [];

// The unique keys of the migration, plus the primary key of a conversation.
const UNIQUE: Record<string, string[]> = {
  mailboxes: ["agent_id"],
  mail_messages: ["agent_id", "message_id"],
  mail_senders: ["agent_id", "sender_key"],
  client_contacts: ["agent_id", "kind", "value"],
  events: ["id"],
};

function defaults(table: string): Row {
  const now = new Date().toISOString();
  if (table === "mailboxes") {
    return { provider: "practice", status: "on", connected_at: now, connected_by: null, sync_started_at: null, recheck_token: null, last_sync_at: null, last_result: null, last_error: null, created_at: now, updated_at: now };
  }
  if (table === "mail_messages") return { id: randomUUID(), project_id: null, event_id: null, batch_id: null, sent_at: null, claimed_at: null, created_at: now };
  if (table === "mail_senders") {
    return { state: "suggested", email: null, name: null, suggested_project_id: null, message_count: 0, last_sent_at: null, decided_by: null, decided_at: null, created_at: now };
  }
  if (table === "events") return { id: randomUUID(), status: "processing", status_changed_at: now, raw_text: null, created_by: null, error: null, created_at: now };
  if (table === "client_contacts") return { id: randomUUID(), person: null, created_by: null, created_at: now };
  return { id: randomUUID(), created_at: now };
}

/** The check constraints of the migration that these modules could break. Null when the row is fine. */
function violation(table: string, row: Row): string | null {
  if (table === "mail_senders") {
    const waiting = row.state === "suggested" && row.email !== null;
    const dismissed = row.state === "dismissed" && row.email === null && row.name === null && row.suggested_project_id === null && row.last_sent_at === null;
    if (!waiting && !dismissed) return "mail_senders_kept";
    if (typeof row.sender_key !== "string" || row.sender_key.length !== 64) return "mail_senders_sender_key_check";
    if (typeof row.name === "string" && row.name.length > 80) return "mail_senders_name_check";
  }
  if (table === "mail_messages" && !["filing", "filed", "empty"].includes(String(row.state))) return "mail_messages_state_check";
  if (table === "mailboxes") {
    if (row.status !== "on" && row.status !== "off") return "mailboxes_status_check";
    if (typeof row.address !== "string" || row.address !== row.address.trim().toLowerCase()) return "mailboxes_address_check";
    if (typeof row.last_error === "string" && row.last_error.length > 200) return "mailboxes_last_error_check";
  }
  return null;
}

function answer(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function refuse(problem: string): Response {
  problems.push(problem);
  return answer(400, { code: "PGRST100", details: null, hint: null, message: problem });
}

function listValues(inner: string): string[] {
  return inner === "" ? [] : inner.split(",").map((v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v));
}

/** One filter of a request as a test on a row, or null when this stand in does not know it. */
function condition(column: string, expr: string): ((row: Row) => boolean) | null {
  const value = (row: Row) => row[column] ?? null;
  if (expr === "is.null") return (row) => value(row) === null;
  if (expr.startsWith("eq.")) return (row) => value(row) !== null && String(value(row)) === expr.slice(3);
  if (expr.startsWith("lt.")) return (row) => value(row) !== null && Date.parse(String(value(row))) < Date.parse(expr.slice(3));
  if (expr.startsWith("in.(") && expr.endsWith(")")) {
    const wanted = new Set(listValues(expr.slice(4, -1)));
    return (row) => value(row) !== null && wanted.has(String(value(row)));
  }
  return null;
}

function database(url: URL, init: RequestInit | undefined): Response {
  if (!url.pathname.startsWith("/rest/v1/")) return refuse(`unexpected address ${url.pathname}`);
  const table = url.pathname.slice("/rest/v1/".length);
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers);
  const prefer = headers.get("prefer") ?? "";
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : null;
  requests.push({ method, table, query: url.search, body });
  beforeRequest?.(method, table, body);

  const rows = tables.get(table);
  if (!rows) {
    // A request for a count only has no body to carry the error, which is why the modules never rely on one.
    if (method === "HEAD") return new Response(null, { status: 404 });
    return answer(404, { code: "PGRST205", details: null, hint: null, message: `Could not find the table 'public.${table}' in the schema cache` });
  }
  const fault = broken.get(`${method} ${table}`);
  if (fault) return answer(400, { code: fault, details: null, hint: null, message: "the stand in was told to fail here" });

  const tests: ((row: Row) => boolean)[] = [];
  for (const [key, expr] of url.searchParams) {
    if (["select", "order", "columns", "limit", "offset"].includes(key)) continue;
    if (key === "or") {
      // or=(a.is.null,a.lt.2026-12-24T06:00:00.000Z)
      const options: ((row: Row) => boolean)[] = [];
      for (const part of expr.slice(1, -1).split(",")) {
        const dot = part.indexOf(".");
        const option = condition(part.slice(0, dot), part.slice(dot + 1));
        if (!option) return refuse(`unknown filter or=${expr}`);
        options.push(option);
      }
      tests.push((row) => options.some((option) => option(row)));
      continue;
    }
    const one = condition(key, expr);
    if (!one) return refuse(`unknown filter ${key}=${expr}`);
    tests.push(one);
  }
  const hit = (row: Row) => tests.every((t) => t(row));
  const taken = (row: Row, self: Row | null) =>
    UNIQUE[table] !== undefined && rows.some((r) => r !== self && UNIQUE[table].every((column) => r[column] === row[column]));
  const duplicate = () => answer(409, { code: "23505", details: null, hint: null, message: "duplicate key value violates unique constraint" });
  const check = (name: string) => answer(400, { code: "23514", details: null, hint: null, message: `new row violates check constraint "${name}"` });

  let out: Row[];
  if (method === "GET" || method === "HEAD") {
    out = rows.filter(hit);
  } else if (method === "POST") {
    const row: Row = { ...defaults(table), ...body };
    if (taken(row, null)) return duplicate();
    const bad = violation(table, row);
    if (bad) return check(bad);
    rows.push(row);
    out = [row];
  } else if (method === "PATCH") {
    out = rows.filter(hit);
    for (const row of out) {
      const bad = violation(table, { ...row, ...body });
      if (bad) return check(bad);
    }
    for (const row of out) Object.assign(row, body);
  } else if (method === "DELETE") {
    out = rows.filter(hit);
    tables.set(table, rows.filter((r) => !hit(r)));
    if (table === "events") {
      // What the foreign keys do: the lines go with the conversation, and a ledger row stays without it.
      const gone = new Set(out.map((r) => r.id));
      tables.set("transcript_lines", (tables.get("transcript_lines") ?? []).filter((l) => !gone.has(l.event_id)));
      for (const m of tables.get("mail_messages") ?? []) if (gone.has(m.event_id)) m.event_id = null;
    }
  } else {
    return refuse(`unexpected method ${method}`);
  }

  const total = out.length;
  const order = url.searchParams.get("order");
  if (order) {
    const [column, direction, nulls] = order.split(".");
    const nullsFirst = nulls ? nulls === "nullsfirst" : direction === "desc";
    out = [...out].sort((a, b) => {
      const [x, y] = [a[column] ?? null, b[column] ?? null];
      if (x === null || y === null) return x === y ? 0 : (x === null) === nullsFirst ? -1 : 1;
      return String(x).localeCompare(String(y)) * (direction === "desc" ? -1 : 1);
    });
  }
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = url.searchParams.get("limit");
  out = out.slice(offset, limit === null ? undefined : offset + Number(limit));

  const range = { "content-range": `${total === 0 ? "*" : `0-${total - 1}`}/${prefer.includes("count=exact") ? total : "*"}` };
  if (method === "HEAD") return new Response(null, { status: 200, headers: range });
  if (method !== "GET" && !prefer.includes("return=representation")) return new Response(null, { status: method === "POST" ? 201 : 204 });
  const columns = (url.searchParams.get("select") ?? "*").split(",");
  const shown = columns[0] === "*" ? out : out.map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null])));
  const status = method === "POST" ? 201 : 200;
  if ((headers.get("accept") ?? "").includes("vnd.pgrst.object+json")) {
    if (shown.length !== 1) return answer(406, { code: "PGRST116", details: null, hint: null, message: "JSON object requested, multiple (or no) rows returned" });
    return answer(status, shown[0], range);
  }
  return answer(status, shown, range);
}

/* ------------------------------------------------------------------ */
/* The mailbox: the practice server, answering from memory             */
/* ------------------------------------------------------------------ */

/** up: the practice server answers. refuse: it answers 401. down: the request never arrives. */
let mailMode: "up" | "refuse" | "down" = "up";
/** Every tool call the mailbox received. */
let mailCalls: { tool: string; args: Row }[] = [];
/** Changes the messages of a thread on their way out of the mailbox, to play mail the story does not hold. */
let rewriteThread: ((threadId: string, messages: Row[]) => void) | null = null;

// Set before the modules load, because lib/config reads the database address once, when it is first imported.
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
// Made fresh on every run, so no signing key is ever written down.
process.env.SUPABASE_SECRET_KEY = randomBytes(24).toString("hex");
process.env.APP_ORIGIN = MAIL_ORIGIN;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === BASE) return database(url, init);
  if (url.href === MAIL_URL) {
    if (mailMode === "down") throw new TypeError("fetch failed");
    if (mailMode === "refuse") return answer(401, { error: "Not allowed." });
    return mailServer(init, new Date());
  }
  problems.push(`unexpected address ${url.origin}`);
  throw new TypeError("fetch failed");
};

const { handlePracticeMcp } = await import("@/lib/server/mail/practice/server");
const { mintPracticeToken } = await import("@/lib/server/mail/token");
const { mailStatus, pendingSenderCount, syncAllMailboxes, syncMailbox, takeMailLock } = await import("@/lib/server/mail/sync");
const { mailHandlers } = await import("@/lib/server/mail/handlers");

/** Hands one request to the practice server, exactly as the route does. */
function mailServer(init: RequestInit | undefined, now: Date): Response {
  const headers = new Headers(init?.headers);
  const bodyText = typeof init?.body === "string" ? init.body : "";
  const message = JSON.parse(bodyText) as { method?: string; params?: { name?: string; arguments?: Row } };
  if (message.method === "tools/call") mailCalls.push({ tool: message.params?.name ?? "", args: message.params?.arguments ?? {} });
  const res = handlePracticeMcp(
    {
      authorization: headers.get("authorization"),
      origin: headers.get("origin"),
      protocolVersion: headers.get("mcp-protocol-version"),
      mcpMethod: headers.get("mcp-method"),
      mcpName: headers.get("mcp-name"),
      bodyText,
    },
    now,
    MAIL_ORIGIN,
  );
  let body = res.body;
  if (rewriteThread && body && message.params?.name === "get_thread") {
    const envelope = JSON.parse(body) as { result?: { isError?: boolean; content?: { text?: string }[] } };
    const block = envelope.result?.content?.[0];
    if (block?.text && !envelope.result?.isError) {
      const thread = JSON.parse(block.text) as { id: string; messages: Row[] };
      rewriteThread(thread.id, thread.messages);
      block.text = JSON.stringify(thread);
      body = JSON.stringify(envelope);
    }
  }
  return new Response(body, { status: res.status, headers: res.headers });
}

/* ------------------------------------------------------------------ */
/* The people, the cards and the kit                                   */
/* ------------------------------------------------------------------ */

function person(name: string, email: string, role: Profile["role"]): Profile {
  return { id: randomUUID(), email, name, role, company: null, timezone: TZ, onboarded_at: null, created_at: "2026-12-01T00:00:00.000Z" };
}

function card(owner: Profile, clientName: string, archivedAt: string | null = null): Project {
  return { id: randomUUID(), agent_id: owner.id, client_name: clientName, deal_type: "buyer", area: null, budget: null, created_at: "2026-12-01T00:00:00.000Z", archived_at: archivedAt };
}

// The profile address is written in mixed case on purpose: the mailbox address is its lower case form.
const USER = person("Jarvis Cole", "Jarvis.Cole@Notique-Test.example", "agent");
const USER_ADDRESS = "jarvis.cole@notique-test.example";
const OTHER_USER = person("Riley Stone", "riley.stone@notique-test.example", "agent");
const VA = person("Mina Park", "mina.park@notique-test.example", "va");
const OTHER_VA = person("Theo Lang", "theo.lang@notique-test.example", "va");
const DANA = card(USER, "Dana Whitfield");
const MERCER = card(USER, "Evan and Natalie Mercer");
const ELLIS = card(USER, "Margaret Ellis");
const HAN = card(USER, "Victor Han");
const OLD_CARD = card(USER, "Paula Reyes", "2026-12-10T00:00:00.000Z");
const RILEYS_CARD = card(OTHER_USER, "Sam Okoro");
const CARDS = [DANA, MERCER, ELLIS, HAN];
const PEOPLE = PRACTICE_PEOPLE;
/** Which card each client address belongs on. */
const CLIENTS: [string, Project][] = [["dana", DANA], ["evan", MERCER], ["natalie", MERCER], ["margaret", ELLIS], ["victor", HAN]];

const WHO: PracticeIdentity = { sub: USER.id, email: USER_ADDRESS, name: USER.name, tz: TZ, t0: T0, iat: 0, exp: 0 };
const id = (key: string) => practiceId(USER.id, key);

class FakeRpcError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

let audits: { actor: string | null; action: string; type: string; id: string; detail: unknown }[] = [];
/** Every paid read: the conversation and the lines it had when the read began. */
let reads: { eventId: string; title: string; lines: RawLine[] }[] = [];
/** Work handed to kit.background. */
let jobs: Promise<void>[] = [];
/** Runs inside a paid read, to play what happens while the model is busy. A throw is a failed read. */
let duringRead: ((eventId: string, title: string) => void | Promise<void>) | null = null;
/** Makes the next write of lines fail. */
let linesFail = false;

function rowsOf(table: string): Row[] {
  return tables.get(table) ?? [];
}

const kit: ServerKit = {
  RpcError: FakeRpcError,
  me(ctx) {
    if (!ctx.profile) throw new FakeRpcError("Please sign in again.", 401);
    return ctx.profile;
  },
  staff(ctx) {
    const p = kit.me(ctx);
    if (p.role === "agent") throw new FakeRpcError("This action is only available to the VA team.", 403);
    return p;
  },
  async assertAgentAccess(p) {
    if (p.id === OTHER_VA.id) throw new FakeRpcError("This user is not assigned to you.", 403);
  },
  async loadProject(p, projectId) {
    const found = rowsOf("projects").find((c) => c.id === projectId) as Project | undefined;
    if (!found) throw new FakeRpcError("Client not found.", 404);
    await kit.assertAgentAccess(p, found.agent_id);
    return found;
  },
  async audit(p, action, type, objectId, detail) {
    audits.push({ actor: p?.id ?? null, action, type, id: objectId, detail: detail ?? null });
  },
  async insertLines(eventId, lines) {
    requests.push({ method: "KIT", table: "insertLines", query: eventId, body: null });
    if (linesFail) {
      linesFail = false;
      throw new FakeRpcError("Database error: the stand in was told to fail here", 500);
    }
    lines.forEach((l, idx) => rowsOf("transcript_lines").push({ id: randomUUID(), event_id: eventId, idx, start_ms: l.start_ms, speaker: l.speaker, text: l.text }));
  },
  async runExtraction(eventId) {
    requests.push({ method: "KIT", table: "runExtraction", query: eventId, body: null });
    const event = rowsOf("events").find((e) => e.id === eventId);
    assert.ok(event, "the conversation exists before it is read");
    const lines = linesOf(eventId);
    reads.push({ eventId, title: String(event.title), lines });
    // The order of writes: by the time the paid read starts, the lines are there and every claim is settled.
    assert.equal(event.status, "extracting");
    assert.ok(lines.length > 0, "a conversation is never read without lines");
    const claims = rowsOf("mail_messages").filter((m) => m.batch_id === eventId);
    assert.ok(claims.length > 0 && claims.every((m) => m.state === "filed" && m.event_id === eventId), "claims are filed before the read");
    await duringRead?.(eventId, String(event.title));
    if (event.status === "extracting") event.status = "ready";
  },
  async failEvent(eventId) {
    const event = rowsOf("events").find((e) => e.id === eventId);
    if (event && event.status === "extracting") event.status = "failed";
  },
  background(work) {
    jobs.push(work());
  },
};

const handlers = mailHandlers(kit);
const by = (profile: Profile): Ctx => ({ profile });

function linesOf(eventId: unknown): RawLine[] {
  return rowsOf("transcript_lines")
    .filter((l) => l.event_id === eventId)
    .sort((a, b) => Number(a.idx) - Number(b.idx))
    .map((l) => ({ start_ms: null, speaker: String(l.speaker), text: String(l.text) }));
}

function put(table: string, row: Row): Row {
  const full = { ...defaults(table), ...row };
  rowsOf(table).push(full);
  return full;
}

function connect(owner: Profile = USER, extra: Row = {}): Row {
  return put("mailboxes", { agent_id: owner.id, address: owner.email.toLowerCase(), connected_at: T0, ...extra });
}

/** Puts a practice person's address on a card, as a person would in the contacts dialog. */
function onCard(project: Project, key: string): void {
  put("client_contacts", { project_id: project.id, agent_id: project.agent_id, kind: "email", value: PEOPLE[key].email, person: PEOPLE[key].name });
}

function allOnCards(): void {
  for (const [key, project] of CLIENTS) onCard(project, key);
}

function mailbox(owner: Profile = USER): Row {
  const row = rowsOf("mailboxes").find((m) => m.agent_id === owner.id);
  assert.ok(row, "the mailbox row exists");
  return row;
}

function check(budgetMs = 190000) {
  return syncMailbox(kit, USER.id, { deadlineAt: Date.now() + budgetMs });
}

function travel(day: number): void {
  mock.timers.setTime(evening(day).getTime());
}

function conversation(title: string): Row {
  const found = rowsOf("events").filter((e) => e.title === title);
  assert.equal(found.length, 1, `one conversation titled ${title}`);
  return found[0];
}

/** The header lines of a conversation: one per message that has new text. */
function headers(lines: RawLine[]): RawLine[] {
  return lines.filter((l) => l.speaker === "Email" && l.text.startsWith("From "));
}

function textReads(): string[] {
  return mailCalls.filter((c) => c.tool === "get_thread" && c.args.messageFormat === "PLAIN_TEXT").map((c) => String(c.args.threadId));
}

/** Everything any table holds, as one string, to prove what was never stored. */
function everythingStored(): string {
  return JSON.stringify([...tables.entries()]) + JSON.stringify(audits);
}

async function refused(work: Promise<unknown>, status: number, message: string): Promise<void> {
  await assert.rejects(work, (err: unknown) => {
    assert.ok(err instanceof FakeRpcError, `expected a refusal, got ${String(err)}`);
    assert.equal(err.message, message);
    assert.equal(err.status, status);
    return true;
  });
}

/** Silences console.error and returns what the check itself logged. Node prints its own warnings the same way; those are not ours. */
function quietLog(): () => unknown[][] {
  const logged = mock.method(console, "error", () => {});
  return () => logged.mock.calls.map((call) => call.arguments as unknown[]).filter((args) => args[0] === "mail check failed");
}

const NOT_SET_UP = "This is not set up yet. Tell your admin.";
const MAIL_TABLES = ["mailboxes", "mail_messages", "mail_senders", "client_contacts"];

beforeEach(() => {
  mock.timers.enable({ apis: ["Date"], now: DAY_ONE.getTime() });
  tables.clear();
  tables.set("profiles", [{ ...USER }, { ...OTHER_USER }, { ...VA }, { ...OTHER_VA }]);
  tables.set("projects", [...CARDS, OLD_CARD, RILEYS_CARD].map((c) => ({ ...c })));
  for (const table of [...MAIL_TABLES, "events", "transcript_lines"]) tables.set(table, []);
  requests = [];
  broken.clear();
  beforeRequest = null;
  problems = [];
  mailMode = "up";
  mailCalls = [];
  rewriteThread = null;
  audits = [];
  reads = [];
  jobs = [];
  duringRead = null;
  linesFail = false;
});

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  assert.deepEqual(problems, []);
});

/* ------------------------------------------------------------------ */
/* The pure modules together                                           */
/* ------------------------------------------------------------------ */

/** A client of the practice mailbox as it stands at one moment, through the real MCP client. */
function practiceClient(now: Date): McpClient {
  return createMcpClient({ url: MAIL_URL, token: mintPracticeToken(WHO, now), fetchImpl: async (_input, init) => mailServer(init, now) });
}

const involves = (m: ScriptMessage, keys: string[]) => [m.from, ...m.to, ...(m.cc ?? [])].some((k) => keys.includes(k));
const keysOf = (list: ScriptMessage[]) => list.map((m) => m.key).sort();
const NOISE_THREADS = ["news-1", "news-2", "news-3", "coach-1", "dinner-1", "tom-1"];

function storyIndex(contactKeys: string[]) {
  const contacts = CLIENTS.filter(([key]) => contactKeys.includes(key)).map(([key, project]) => ({ project_id: project.id, value: PEOPLE[key].email, person: PEOPLE[key].name }));
  return buildCardIndex(CARDS, contacts, [USER_ADDRESS, null]);
}

test("day one of the story holds 12 messages in 7 threads", () => {
  const threads = practiceMailbox(WHO, DAY_ONE);
  assert.equal(threads.length, 7);
  assert.equal(threads.flatMap((t) => t.messages).length, 12);
  assert.equal(practiceMailbox(WHO, LAST_DAY).flatMap((t) => t.messages).length, 36);
});

test("the queries the check sends compile in the practice mailbox and select the expected mail", () => {
  const everything = practiceMailbox(WHO, LAST_DAY).flatMap((t) => t.messages);
  const context = { now: LAST_DAY, tz: TZ };
  const after = new Date(Date.parse(T0) - 8 * 86400000);

  const byAddress = addressQuery([PEOPLE.dana.email, PEOPLE.evan.email], after);
  assert.doesNotThrow(() => assertScopedQuery(byAddress));
  const address = compileQuery(byAddress);
  const expected = PRACTICE_SCRIPT.filter((m) => involves(m, ["dana", "evan"]));
  assert.deepEqual(everything.filter((m) => address(m, context)).map((m) => m.key).sort(), keysOf(expected));
  // Every message between the user and Dana, and everything Evan wrote or was copied on, the lender's mail included.
  assert.ok(expected.some((m) => m.key === "mercer-loan-1") && expected.some((m) => m.key === "dana-showings-2"));
  assert.ok(!expected.some((m) => m.key === "dana-work-1"), "another address of the same person is not asked for");

  const names = ["Dana Whitfield", "Evan Mercer", "Natalie Mercer", "Margaret Ellis", "Victor Han"];
  const byName = nameQuery(names, after);
  assert.doesNotThrow(() => assertScopedQuery(byName));
  const name = compileQuery(byName);
  const written = PRACTICE_SCRIPT.filter((m) => m.from !== "user" && names.includes(PEOPLE[m.from].name));
  assert.deepEqual(everything.filter((m) => name(m, context)).map((m) => m.key).sort(), keysOf(written));
  // The look alikes are found by name. That is the point of the name look.
  for (const key of ["dana-work-1", "wire-1", "landscape-1"]) assert.ok(written.some((m) => m.key === key), key);

  // A start date in the future leaves nothing.
  const later = compileQuery(addressQuery([PEOPLE.dana.email], new Date(LAST_DAY.getTime() + 3 * 86400000)));
  assert.equal(everything.filter((m) => later(m, context)).length, 0);
});

test("an address query through the client returns only the threads of those clients", async () => {
  const client = practiceClient(LAST_DAY);
  const found = await searchThreadIds(client, addressQuery([PEOPLE.dana.email, PEOPLE.evan.email], new Date(Date.parse(T0) - 8 * 86400000)));
  assert.equal(found.cut, false);
  const expected = new Set(PRACTICE_SCRIPT.filter((m) => involves(m, ["dana", "evan"])).map((m) => m.thread));
  const threadKey = new Map(practiceMailbox(WHO, LAST_DAY).map((t) => [t.id, PRACTICE_SCRIPT.find((m) => m.key === t.messages[0].key)?.thread]));
  assert.deepEqual(found.ids.map((threadId) => threadKey.get(threadId)).sort(), [...expected].sort());
  for (const noise of NOISE_THREADS) assert.ok(!found.ids.includes(id(noise)), `${noise} was never asked for`);

  // The headers the adapter returns carry exact addresses and no text.
  const thread = await getThread(client, id("mercer-inspection-1"), "METADATA_ONLY");
  assert.ok(thread);
  assert.deepEqual(thread.map((m) => m.id), ["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"].map(id));
  assert.equal(thread[0].from.email, PEOPLE.evan.email);
  assert.deepEqual(thread[0].cc.map((p) => p.email), [PEOPLE.natalie.email]);
  assert.deepEqual(thread[2].labelIds, ["SENT"]);
  for (const m of thread) assert.equal(m.subject + m.body, "");
});

test("the name query finds the five day one senders and suggestFor picks them", async () => {
  const index = storyIndex([]);
  const client = practiceClient(DAY_ONE);
  const found = await searchThreadIds(client, nameQuery(index.names.map((n) => n.name), new Date(Date.parse(T0) - 8 * 86400000)));
  assert.deepEqual([...found.ids].sort(), ["dana-showings-1", "mercer-inspection-1", "ellis-listing-1", "han-calloway-1"].map(id).sort());

  const senders = new Map<string, { count: number; cards: string[] }>();
  for (const threadId of found.ids) {
    const thread = await getThread(client, threadId, "METADATA_ONLY");
    assert.ok(thread);
    for (const m of thread) {
      const cards = suggestFor(m, index);
      if (cards.length === 0) continue;
      senders.set(m.from.email, { count: (senders.get(m.from.email)?.count ?? 0) + 1, cards });
    }
  }
  assert.deepEqual(
    [...senders.entries()].sort(([a], [b]) => a.localeCompare(b)),
    [
      [PEOPLE.dana.email, { count: 2, cards: [DANA.id] }],
      [PEOPLE.evan.email, { count: 2, cards: [MERCER.id] }],
      [PEOPLE.margaret.email, { count: 1, cards: [ELLIS.id] }],
      [PEOPLE.natalie.email, { count: 1, cards: [MERCER.id] }],
      [PEOPLE.victor.email, { count: 1, cards: [HAN.id] }],
    ],
  );
  // The user's own replies in those threads are nobody waiting for a client.
  assert.ok(!senders.has(USER_ADDRESS));
});

test("a reply never brings the earlier message's text along, in both quote styles", async () => {
  const client = practiceClient(LAST_DAY);
  const book = buildLabelBook(storyIndex(CLIENTS.map(([key]) => key)), USER.name, USER_ADDRESS);
  const styles = { gmail: 0, outlook: 0 };
  for (const thread of practiceMailbox(WHO, LAST_DAY)) {
    const full = await getThread(client, thread.id, "PLAIN_TEXT");
    assert.ok(full);
    assert.equal(full.length, thread.messages.length);
    for (let i = 1; i < full.length; i += 1) {
      const key = thread.messages[i].key;
      const earlier = thread.messages[i - 1];
      styles[PRACTICE_SCRIPT.find((m) => m.key === key)?.quote ?? "gmail"] += 1;
      // The message as sent does carry the earlier text. That is what has to go.
      assert.ok(full[i].body.includes(earlier.fresh.split("\n")[0]), `${key} quotes the message before it`);

      const lines = mailLines([full[i]], full.slice(0, i), book, TZ);
      assert.equal(headers(lines).length, 1, `${key} has one header line`);
      assert.ok(lines.length >= 2, `${key} has new text`);
      const text = lines.map((l) => l.text);
      for (const paragraph of bodyParagraphs(earlier.fresh)) {
        if (paragraph.length < 40) continue;
        assert.ok(!text.some((t) => t.includes(paragraph)), `${key} repeats "${paragraph.slice(0, 50)}"`);
      }
      for (const t of text) {
        assert.doesNotMatch(t, /^>|wrote:$|^(From|Sent|To|Subject): /, key);
        assert.ok(!t.includes("\n"), key);
      }
    }
  }
  assert.ok(styles.gmail > 5 && styles.outlook >= 2, "both quote styles are in the story");
});

test("the lender's footer is read once, with her first message", async () => {
  const client = practiceClient(LAST_DAY);
  const book = buildLabelBook(storyIndex(CLIENTS.map(([key]) => key)), USER.name, USER_ADDRESS);
  const full = await getThread(client, id("mercer-loan-1"), "PLAIN_TEXT");
  assert.ok(full);
  assert.equal(full.length, 3);
  const footer = (lines: RawLine[]) => lines.filter((l) => l.text.includes("Equal Housing Lender")).length;
  const first = mailLines([full[0]], [], book, TZ);
  assert.equal(footer(first), 1);
  assert.equal(first[1].speaker, "Priya Nair (first-harbor-lending.example)");
  for (const i of [1, 2]) {
    const lines = mailLines([full[i]], full.slice(0, i), book, TZ);
    assert.ok(lines.length >= 2);
    assert.equal(footer(lines), 0, `message ${i + 1} repeats the footer`);
  }
});

test("no line made from the whole story can become a link", async () => {
  const client = practiceClient(LAST_DAY);
  const book = buildLabelBook(storyIndex(CLIENTS.map(([key]) => key)), USER.name, USER_ADDRESS);
  let count = 0;
  for (const thread of practiceMailbox(WHO, LAST_DAY)) {
    const full = await getThread(client, thread.id, "PLAIN_TEXT");
    assert.ok(full);
    for (const l of mailLines(full, [], book, TZ)) {
      count += 1;
      assert.doesNotMatch(l.text, LINKED);
      assert.doesNotMatch(l.speaker, LINKED);
    }
  }
  assert.ok(count > 100, "the whole story was read");
});

/* ------------------------------------------------------------------ */
/* The check                                                           */
/* ------------------------------------------------------------------ */

const STORY_WORDS = ["Moose", "Wren Hollow", "Lakemont", "Market Minute", "Snack", "Dinner Friday", "wire details", "Tamarack Lane"];

test("day one on empty cards lists five senders and keeps nothing else", async () => {
  connect();
  const result = await check();
  assert.deepEqual(result, { ok: true, busy: false, filed: 0, conversations: 0, suggested: 5, complete: true });

  const waiting = rowsOf("mail_senders").map((s) => [s.email, s.name, s.message_count, s.suggested_project_id, s.state]).sort();
  assert.deepEqual(waiting, [
    [PEOPLE.dana.email, "Dana Whitfield", 2, DANA.id, "suggested"],
    [PEOPLE.evan.email, "Evan Mercer", 2, MERCER.id, "suggested"],
    [PEOPLE.margaret.email, "Margaret Ellis", 1, ELLIS.id, "suggested"],
    [PEOPLE.natalie.email, "Natalie Mercer", 1, MERCER.id, "suggested"],
    [PEOPLE.victor.email, "Victor Han", 1, HAN.id, "suggested"],
  ]);
  for (const s of rowsOf("mail_senders")) assert.equal(s.sender_key, senderKey(USER.id, String(s.email)));
  const danaRow = rowsOf("mail_senders").find((s) => s.email === PEOPLE.dana.email);
  assert.equal(danaRow?.last_sent_at, practiceMailbox(WHO, DAY_ONE).flatMap((t) => t.messages).find((m) => m.key === "dana-showings-3")?.at.toISOString());

  // Nothing was filed, nothing was read, and no message text was ever asked for.
  assert.equal(rowsOf("events").length + rowsOf("mail_messages").length + rowsOf("transcript_lines").length, 0);
  assert.equal(reads.length, 0);
  assert.deepEqual(textReads(), []);
  // With no address on any card there is no address search at all. The one search is by name, ids only.
  const searches = mailCalls.filter((c) => c.tool === "search_threads");
  assert.equal(searches.length, 1);
  assert.doesNotThrow(() => assertScopedQuery(String(searches[0].args.query)));
  assert.match(String(searches[0].args.query), /^\{from:"/);
  assert.equal(searches[0].args.view, "THREAD_VIEW_IDS_ONLY");
  for (const call of mailCalls.filter((c) => c.tool === "get_thread")) assert.equal(call.args.messageFormat, "METADATA_ONLY");
  for (const noise of NOISE_THREADS) assert.ok(!mailCalls.some((c) => c.args.threadId === id(noise)), `${noise} was never asked for`);

  // Only name, address, count and date are kept for mail that is on no card.
  const stored = everythingStored();
  for (const word of [...STORY_WORDS, ...PRACTICE_SCRIPT.map((m) => m.subject).filter(Boolean)]) assert.ok(!stored.includes(word), `"${word}" was stored`);

  const row = mailbox();
  assert.equal(row.sync_started_at, null);
  assert.equal(row.last_sync_at, DAY_ONE.toISOString());
  assert.equal(row.last_error, null);
  assert.deepEqual(row.last_result, { filed: 0, conversations: 0, suggested: 5, complete: true });
  assert.equal(await pendingSenderCount(USER.id), 5);

  // A second look finds the same five and counts none of them as new.
  const again = await check();
  assert.deepEqual(again, { ok: true, busy: false, filed: 0, conversations: 0, suggested: 0, complete: true });
  assert.equal(rowsOf("mail_senders").length, 5);
});

test("addresses on the cards file four conversations, each message once, in the order of the design", async () => {
  connect();
  await check();
  requests = [];
  mailCalls = [];
  allOnCards();
  const result = await check();
  assert.deepEqual(result, { ok: true, busy: false, filed: 9, conversations: 4, suggested: 0, complete: true });
  // The senders are on cards now, so nobody waits.
  assert.equal(rowsOf("mail_senders").length, 0);

  // One at a time, oldest thread first, so a later conversation of a card sees the notes of an earlier one.
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Inspection report for 2207 Wren Hollow", "Getting the house ready to list", "Duplex on Calloway St"]);
  assert.deepEqual(reads.map((r) => headers(r.lines).length), [3, 4, 1, 1]);
  // Text was downloaded once per thread, and only for the four threads that had something to file.
  assert.deepEqual(textReads().sort(), ["dana-showings-1", "mercer-inspection-1", "ellis-listing-1", "han-calloway-1"].map(id).sort());

  const mail = practiceMailbox(WHO, DAY_ONE).flatMap((t) => t.messages);
  const expected: [string, Project, string[]][] = [
    ["Seeing the two townhomes", DANA, ["dana-showings-1", "dana-showings-2", "dana-showings-3"]],
    ["Inspection report for 2207 Wren Hollow", MERCER, ["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"]],
    ["Getting the house ready to list", ELLIS, ["ellis-listing-1"]],
    ["Duplex on Calloway St", HAN, ["han-calloway-1"]],
  ];
  assert.equal(rowsOf("events").length, 4);
  assert.equal(rowsOf("mail_messages").length, 9);
  for (const [title, project, keys] of expected) {
    const event = conversation(title);
    const newest = mail.find((m) => m.key === keys[keys.length - 1]);
    assert.ok(newest);
    assert.equal(event.project_id, project.id);
    assert.equal(event.agent_id, USER.id);
    assert.equal(event.source, "email");
    assert.equal(event.event_type, "email");
    assert.equal(event.source_name, "Practice mailbox");
    assert.equal(event.occurred_at, newest.at.toISOString());
    assert.equal(event.due_at, nextBusinessDayNine(DAY_ONE, TZ).toISOString());
    assert.equal(event.created_by, null);
    assert.equal(event.raw_text, null);
    assert.equal(event.status, "ready");
    for (const key of keys) {
      const row = rowsOf("mail_messages").find((m) => m.message_id === id(key));
      assert.ok(row, key);
      assert.deepEqual(
        [row.state, row.event_id, row.batch_id, row.project_id, row.thread_id, row.agent_id, row.sent_at],
        ["filed", event.id, event.id, project.id, id(keys[0]), USER.id, mail.find((m) => m.key === key)?.at.toISOString()],
        key,
      );
    }
  }
  // The conversation is created in the state that is read at once, and nothing is ever stored as raw text.
  for (const made of requests.filter((r) => r.method === "POST" && r.table === "events")) {
    assert.equal(made.body?.status, "extracting");
    assert.ok(!("raw_text" in (made.body ?? {})));
  }

  // The order of writes for the first batch: claims, conversation, lines, claims settled, paid read.
  const first = conversation("Seeing the two townhomes").id;
  const steps = requests.filter((r) => (r.table === "mail_messages" && r.method !== "GET") || r.table === "events" || r.method === "KIT");
  assert.deepEqual(
    steps.slice(0, 7).map((r) => `${r.method} ${r.table}`),
    ["POST mail_messages", "POST mail_messages", "POST mail_messages", "POST events", "KIT insertLines", "PATCH mail_messages", "KIT runExtraction"],
  );
  for (const claim of steps.slice(0, 3)) assert.deepEqual([claim.body?.state, claim.body?.batch_id, claim.body?.claimed_at], ["filing", first, DAY_ONE.toISOString()]);
  assert.equal(steps[3].body?.id, first);

  const all = rowsOf("transcript_lines");
  const speakers = new Set(all.map((l) => l.speaker));
  for (const speaker of speakers) assert.ok(["Email", "Jarvis Cole", "Dana Whitfield", "Evan Mercer", "Natalie Mercer", "Margaret Ellis", "Victor Han"].includes(String(speaker)), String(speaker));
  assert.equal(speakers.size, 7);
  for (const l of all) {
    const text = String(l.text);
    assert.ok(!text.includes("\n"));
    assert.doesNotMatch(text, /^>|wrote:$/);
    assert.doesNotMatch(text, LINKED);
    assert.equal(l.start_ms, null);
  }
  // A line shaped like a speaker label and a line that starts with a clock time stay inside their sender's text.
  assert.ok(all.some((l) => l.speaker === "Evan Mercer" && String(l.text).includes("Roof: loose flashing at the chimney")));
  assert.ok(all.some((l) => l.speaker === "Jarvis Cole" && String(l.text).includes("10:30 AM at 31 Alder Court")));
  assert.match(reads[0].lines[0].text, /^From Dana Whitfield to Jarvis Cole\. Sent Saturday, December 19, 2026 at 6:40 PM\. Subject: Seeing the two townhomes\.$/);

  // Counts and ids only in the audit log.
  assert.deepEqual(audits.map((a) => [a.actor, a.action, a.type, a.detail]), [3, 4, 1, 1].map((messages) => [null, "mail.file", "event", { messages }]));
  assert.ok(!JSON.stringify(audits).includes("@"));
  assert.deepEqual(mailbox().last_result, { filed: 9, conversations: 4, suggested: 0, complete: true });

  // Twice more: nothing is filed again, nothing is read again, and no text is downloaded.
  mailCalls = [];
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await check(), { ok: true, busy: false, filed: 0, conversations: 0, suggested: 0, complete: true });
  assert.equal(reads.length, 4);
  assert.equal(rowsOf("events").length, 4);
  assert.equal(rowsOf("mail_messages").length, 9);
  assert.deepEqual(textReads(), []);
});

test("later mail on a thread is a new conversation that holds only the new text", async () => {
  connect();
  allOnCards();
  await check();

  travel(1);
  assert.deepEqual(await check(), { ok: true, busy: false, filed: 2, conversations: 2, suggested: 0, complete: true });
  assert.deepEqual(reads.slice(4).map((r) => r.title), ["Mercer loan: appraisal ordered", "Getting the house ready to list"]);
  const loan = reads[4];
  assert.equal(rowsOf("events").find((e) => e.id === loan.eventId)?.project_id, MERCER.id);
  assert.ok(loan.lines.some((l) => l.speaker === "Priya Nair (first-harbor-lending.example)" && l.text.includes("6.375%")));
  assert.ok(loan.lines.some((l) => l.text.includes("Equal Housing Lender")));
  // The second conversation on Margaret's thread holds the user's reply and nothing of her first message.
  const reply = reads[5];
  assert.equal(rowsOf("events").find((e) => e.id === reply.eventId)?.project_id, ELLIS.id);
  assert.equal(headers(reply.lines).length, 1);
  assert.match(reply.lines[0].text, /^From Jarvis Cole to Margaret Ellis\. /);
  const replyText = reply.lines.map((l) => l.text).join(" ");
  assert.ok(replyText.includes("prep checklist"));
  assert.ok(!replyText.includes("$15,000") && !replyText.includes("$1,200,000"));
  assert.ok(reply.lines.slice(1).every((l) => l.speaker === "Jarvis Cole"));

  travel(5);
  assert.deepEqual(await check(), { ok: true, busy: false, filed: 6, conversations: 4, suggested: 2, complete: true });
  const dayFive = reads.slice(6);
  assert.deepEqual(dayFive.map((r) => [r.title, headers(r.lines).length]), [
    ["After the showings", 2],
    ["Getting the house ready to list", 1],
    ["Duplex on Calloway St", 2],
    ["Mercer loan: appraisal ordered", 1],
  ]);
  // The lender's second message quotes her first the Outlook way, with no mark on the quoted lines.
  const second = dayFive[3].lines.map((l) => l.text).join(" ");
  assert.ok(second.includes("$890,000"));
  assert.ok(!second.includes("6.375%") && !second.includes("Equal Housing Lender"));
  // Every message is in the ledger once.
  const ledger = rowsOf("mail_messages").map((m) => m.message_id);
  assert.equal(new Set(ledger).size, ledger.length);
  assert.equal(ledger.length, 17);
  assert.equal(reads.length, rowsOf("events").length);

  // Two look alikes wait: Dana's work address and another Victor Han. Nothing but their name, address, count and date is kept.
  assert.deepEqual(
    rowsOf("mail_senders").map((s) => [s.email, s.name, s.message_count, s.suggested_project_id]).sort(),
    [
      [PEOPLE.dana_work.email, "Dana Whitfield", 1, DANA.id],
      [PEOPLE.victor_other.email, "Victor Han", 1, HAN.id],
    ],
  );
  const stored = JSON.stringify(rowsOf("mail_senders")) + JSON.stringify(rowsOf("mailboxes"));
  for (const word of ["Quick one from work", "Yard cleanup", "office line"]) assert.ok(!stored.includes(word));
  // Noise never reached a table.
  const everything = everythingStored();
  for (const word of ["Market Minute", "Snack", "Dinner Friday", "homefront", "eastside", "beckerfamily"]) assert.ok(!everything.includes(word), word);
});

test("a check never files more than twelve conversations, and the next one takes the rest", async () => {
  connect();
  allOnCards();
  travel(13);
  const first = await check();
  assert.deepEqual(first, { ok: true, busy: false, filed: rowsOf("mail_messages").length, conversations: 12, suggested: 3, complete: false });
  assert.equal(mailbox().last_error, null);
  assert.deepEqual((mailbox().last_result as Row).complete, false);
  const second = await check();
  assert.deepEqual([second.conversations, second.complete, second.suggested], [1, true, 0]);
  // Everything a client wrote, received or was copied on: 36 messages less the noise and the look alikes.
  assert.equal(rowsOf("mail_messages").length, 27);
  assert.equal(rowsOf("mail_messages").filter((m) => m.state !== "filed").length, 0);
  assert.equal(rowsOf("events").length, 13);
  assert.equal(reads.length, 13);
  // Claire writes about her mother's listing with her mother in copy, so it lands on Margaret's card under an outsider's label.
  const claire = reads.find((r) => r.title === "Mom's listing, a few concerns");
  assert.ok(claire?.lines.some((l) => l.speaker === "Claire Ellis (brightwater-design.example)"));
  assert.deepEqual(rowsOf("mail_senders").map((s) => s.email).sort(), [PEOPLE.dana_fake.email, PEOPLE.dana_work.email, PEOPLE.victor_other.email].sort());
  assert.ok(!everythingStored().includes("wire details"));
});

test("a second person on a client's thread is filed with it and still waits until somebody answers", async () => {
  connect();
  onCard(MERCER, "evan");
  const natalie = () => rowsOf("mail_senders").filter((s) => s.email === PEOPLE.natalie.email).map((s) => [s.state, s.message_count, s.suggested_project_id]);
  await check();
  const inspection = conversation("Inspection report for 2207 Wren Hollow");
  const filed = rowsOf("mail_messages").filter((m) => m.event_id === inspection.id).length;
  assert.equal(filed, 4);
  assert.deepEqual(natalie(), [["suggested", 1, MERCER.id]]);
  // Her address is on no card: only a person puts it there.
  assert.ok(!rowsOf("client_contacts").some((c) => c.value === PEOPLE.natalie.email));

  // Her mail is in the ledger now. The next full look still asks, and files nothing twice.
  const again = await check();
  assert.deepEqual([again.filed, natalie()], [0, [["suggested", 1, MERCER.id]]]);

  // The answer ends the question.
  await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.natalie.email, action: "add", project_id: MERCER.id });
  await settle();
  assert.deepEqual(natalie(), []);
  assert.ok(rowsOf("client_contacts").some((c) => c.value === PEOPLE.natalie.email && c.project_id === MERCER.id));
});

test("a sender added while a check runs is picked up by that same check", async () => {
  connect();
  onCard(DANA, "dana");
  const answers: MailStatus[] = [];
  duringRead = async (_eventId, title) => {
    if (title !== "Seeing the two townhomes") return;
    // The VA picks the client for Margaret while Dana's conversation is being read.
    answers.push((await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.margaret.email, action: "add", project_id: ELLIS.id })) as MailStatus);
  };
  const result = await check();
  assert.deepEqual(result, { ok: true, busy: false, filed: 4, conversations: 2, suggested: 3, complete: true });
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Getting the house ready to list"]);
  // The handler did not start a second check. The running one held the lock and saw the token change.
  assert.equal(jobs.length, 0);
  assert.equal(answers.length, 1);
  const seen = answers[0];
  assert.equal(seen.mailbox?.syncing, true);
  assert.ok(!seen.senders.some((s) => s.email === PEOPLE.margaret.email));
  assert.equal(mailbox().sync_started_at, null);
  assert.equal(typeof mailbox().recheck_token, "string");
  assert.deepEqual(rowsOf("mail_senders").map((s) => s.email).sort(), [PEOPLE.evan.email, PEOPLE.natalie.email, PEOPLE.victor.email].sort());
  // Two passes: the cards were loaded twice.
  assert.equal(requests.filter((r) => r.method === "GET" && r.table === "projects" && r.query.includes("client_name")).length, 2);

  // With nothing added, one pass is all there is.
  requests = [];
  await check();
  assert.equal(requests.filter((r) => r.method === "GET" && r.table === "projects" && r.query.includes("client_name")).length, 1);
});

test("a sender added when no pass is left waits for the next check, and the result says so", async () => {
  connect();
  onCard(DANA, "dana");
  duringRead = () => {
    onCard(ELLIS, "margaret");
    mailbox().recheck_token = randomUUID();
  };
  // Less time than a further pass needs.
  const result = await check(MAIL.MIN_PASS_MS - 1000);
  assert.deepEqual([result.ok, result.conversations, result.complete], [true, 1, false]);
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes"]);
  assert.equal(mailbox().sync_started_at, null);
  duringRead = null;
  assert.deepEqual([(await check()).conversations, reads[1].title], [1, "Getting the house ready to list"]);
});

test("claims of a check that died are tidied up before anything is filed", async () => {
  connect();
  allOnCards();
  const longAgo = new Date(DAY_ONE.getTime() - 20 * 60000).toISOString();
  const claim = (messageId: string, batchId: string, claimedAt = longAgo) =>
    put("mail_messages", { agent_id: USER.id, message_id: messageId, thread_id: "t", state: "filing", project_id: HAN.id, batch_id: batchId, claimed_at: claimedAt });

  // It got as far as the lines: the conversation stays and the claims become filed.
  const withLines = String(put("events", { project_id: HAN.id, agent_id: USER.id, title: "Got as far as the lines", status: "extracting" }).id);
  put("transcript_lines", { event_id: withLines, idx: 0, speaker: "Email", text: "From somebody." });
  claim("stale-a1", withLines);
  claim("stale-a2", withLines);
  // It died between the conversation and its lines: the conversation goes and the mail is filed afresh.
  const noLines = String(put("events", { project_id: HAN.id, agent_id: USER.id, title: "Died before the lines", status: "extracting" }).id);
  claim(id("han-calloway-1"), noLines);
  // It died before the conversation: the claim goes.
  claim("stale-c", randomUUID());
  // A conversation with no lines that somebody already works on is left alone, and so is its mail.
  const inReview = String(put("events", { project_id: HAN.id, agent_id: USER.id, title: "Somebody is on it", status: "in_review" }).id);
  claim("stale-e", inReview);
  // A young claim belongs to a check that may still be running. Nobody touches it.
  const young = new Date(DAY_ONE.getTime() - 5 * 60000).toISOString();
  claim(id("ellis-listing-1"), randomUUID(), young);

  const result = await check();
  assert.deepEqual([result.ok, result.conversations, result.filed], [true, 3, 8]);
  const row = (messageId: string) => rowsOf("mail_messages").find((m) => m.message_id === messageId);
  assert.deepEqual([row("stale-a1")?.state, row("stale-a1")?.event_id, row("stale-a2")?.state], ["filed", withLines, "filed"]);
  assert.ok(rowsOf("events").some((e) => e.id === withLines));
  assert.ok(!rowsOf("events").some((e) => e.id === noLines));
  const han = conversation("Duplex on Calloway St");
  assert.deepEqual([row(id("han-calloway-1"))?.state, row(id("han-calloway-1"))?.event_id], ["filed", han.id]);
  assert.equal(row("stale-c"), undefined);
  assert.deepEqual([row("stale-e")?.state, row("stale-e")?.event_id], ["filed", inReview]);
  assert.deepEqual([row(id("ellis-listing-1"))?.state, row(id("ellis-listing-1"))?.claimed_at], ["filing", young]);
  assert.ok(!rowsOf("events").some((e) => e.title === "Getting the house ready to list"));
  // No paid read for anything that was only tidied.
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Inspection report for 2207 Wren Hollow", "Duplex on Calloway St"]);
});

test("a message another check already holds is left out of the conversation", async () => {
  connect();
  onCard(DANA, "dana");
  const theirs = randomUUID();
  beforeRequest = (method, table, body) => {
    if (method !== "POST" || table !== "mail_messages" || body?.message_id !== id("dana-showings-2")) return;
    beforeRequest = null;
    put("mail_messages", { agent_id: USER.id, message_id: id("dana-showings-2"), thread_id: id("dana-showings-1"), state: "filing", project_id: DANA.id, batch_id: theirs, claimed_at: new Date().toISOString() });
  };
  const result = await check();
  assert.deepEqual([result.filed, result.conversations], [2, 1]);
  assert.equal(headers(reads[0].lines).length, 2);
  assert.ok(!reads[0].lines.some((l) => l.speaker === "Jarvis Cole"));
  assert.equal(rowsOf("mail_messages").find((m) => m.message_id === id("dana-showings-2"))?.batch_id, theirs);
  assert.deepEqual(audits[0].detail, { messages: 2 });

  // When every message of a batch is taken between the look and the claim, nothing is created at all.
  for (const table of ["events", "transcript_lines", "mail_messages"]) tables.set(table, []);
  reads = [];
  beforeRequest = (method, table) => {
    if (method !== "POST" || table !== "mail_messages") return;
    beforeRequest = null;
    for (const key of ["dana-showings-1", "dana-showings-2", "dana-showings-3"]) {
      put("mail_messages", { agent_id: USER.id, message_id: id(key), thread_id: id("dana-showings-1"), state: "filing", project_id: DANA.id, batch_id: theirs, claimed_at: new Date().toISOString() });
    }
  };
  assert.deepEqual([(await check()).conversations, rowsOf("events").length, reads.length], [0, 0, 0]);
  assert.ok(rowsOf("mail_messages").every((m) => m.batch_id === theirs));
});

test("a message with nothing but quoted text is marked empty and never read", async () => {
  connect();
  allOnCards();
  travel(1);
  await check();
  travel(5);
  // The lender's second message, as if she had sent the quoted block and not a word of her own.
  rewriteThread = (threadId, messages) => {
    const second = messages.find((m) => m.id === id("mercer-loan-2"));
    if (threadId === id("mercer-loan-1") && second && typeof second.plaintextBody === "string") {
      second.plaintextBody = second.plaintextBody.slice(second.plaintextBody.indexOf("From: "));
    }
  };
  const result = await check();
  assert.deepEqual([result.ok, result.filed, result.conversations, result.complete], [true, 5, 3, true]);
  const row = rowsOf("mail_messages").find((m) => m.message_id === id("mercer-loan-2"));
  assert.deepEqual([row?.state, row?.project_id, row?.event_id, row?.batch_id], ["empty", MERCER.id, null, null]);
  // No conversation and no paid read for it.
  assert.equal(reads.filter((r) => r.title === "Mercer loan: appraisal ordered").length, 1);
  assert.equal(rowsOf("events").filter((e) => e.title === "Mercer loan: appraisal ordered").length, 1);

  // It is never looked at again, not even when the mailbox would now give the real text.
  rewriteThread = null;
  mailCalls = [];
  assert.equal((await check()).conversations, 0);
  assert.deepEqual(textReads(), []);
});

test("mail in the trash, in spam or in drafts is ignored", async () => {
  connect();
  onCard(DANA, "dana");
  rewriteThread = (_threadId, messages) => {
    for (const m of messages) if (m.id === id("dana-showings-3")) m.labelIds = ["TRASH"];
  };
  const result = await check();
  assert.deepEqual([result.filed, result.conversations], [2, 1]);
  assert.equal(headers(reads[0].lines).length, 2);
  assert.ok(!reads[0].lines.some((l) => l.text.includes("Renee")));
  assert.ok(!rowsOf("mail_messages").some((m) => m.message_id === id("dana-showings-3")));
});

test("when the lines cannot be written, the conversation and the claims are taken back", async () => {
  connect();
  allOnCards();
  const logged = quietLog();
  linesFail = true;
  const result = await check();
  assert.deepEqual(result, { ok: false, busy: false, filed: 0, conversations: 0, suggested: 0, complete: false });
  assert.equal(rowsOf("events").length + rowsOf("mail_messages").length + rowsOf("transcript_lines").length, 0);
  assert.equal(reads.length, 0);
  const row = mailbox();
  assert.deepEqual([row.sync_started_at, row.last_sync_at, row.last_error], [null, DAY_ONE.toISOString(), "Email was not checked. Try again."]);
  // What is logged names the kind of error and nothing a mail server or a database wrote.
  assert.equal(logged().length, 1);
  const said = JSON.stringify(logged()[0]);
  assert.ok(!said.includes("stand in") && !said.includes("@") && !said.includes("Database error"), said);

  // The next check starts clean.
  assert.deepEqual([(await check()).conversations, rowsOf("mail_messages").length, mailbox().last_error], [4, 9, null]);
});

test("when a claim cannot be written, the claims of that batch are taken back", async () => {
  connect();
  onCard(DANA, "dana");
  quietLog();
  let claims = 0;
  beforeRequest = (method, table) => {
    if (method === "POST" && table === "mail_messages" && (claims += 1) === 3) broken.set("POST mail_messages", "57014");
  };
  const result = await check();
  assert.deepEqual([result.ok, result.conversations], [false, 0]);
  assert.equal(rowsOf("mail_messages").length + rowsOf("events").length, 0);
  assert.equal(mailbox().last_error, "Email was not checked. Try again.");
});

test("two failed reads in a row end the check and leave the rest unclaimed", async () => {
  connect();
  allOnCards();
  quietLog();
  duringRead = () => {
    throw new Error("AI extraction failed");
  };
  const result = await check();
  assert.deepEqual(result, { ok: false, busy: false, filed: 7, conversations: 2, suggested: 0, complete: false });
  assert.equal(mailbox().last_error, "Email was not checked. Try again.");
  // The two conversations show as failed and keep their lines, so Retry reads them. Their mail stays filed.
  assert.deepEqual(rowsOf("events").map((e) => e.status), ["failed", "failed"]);
  assert.ok(rowsOf("events").every((e) => linesOf(e.id).length > 0));
  assert.deepEqual(rowsOf("mail_messages").map((m) => m.state), Array(7).fill("filed"));
  assert.equal(mailbox().sync_started_at, null);

  // The next check takes what was left.
  duringRead = null;
  const next = await check();
  assert.deepEqual([next.ok, next.conversations, mailbox().last_error], [true, 2, null]);
});

test("a failed read followed by a good one is not two in a row", async () => {
  connect();
  allOnCards();
  duringRead = (_eventId, title) => {
    if (title === "Seeing the two townhomes" || title === "Getting the house ready to list") throw new Error("AI extraction failed");
  };
  const result = await check();
  assert.deepEqual(result, { ok: true, busy: false, filed: 9, conversations: 4, suggested: 0, complete: true });
  assert.deepEqual(rowsOf("events").map((e) => e.status), ["failed", "ready", "failed", "ready"]);
  assert.equal(mailbox().last_error, null);
});

test("a waiting sender whose mail is gone is dropped, but only after a full look", async () => {
  connect();
  const gone = { agent_id: USER.id, sender_key: senderKey(USER.id, "dana.w@old-address.example"), email: "dana.w@old-address.example", name: "Dana Whitfield", suggested_project_id: DANA.id, message_count: 1, last_sent_at: T0 };
  put("mail_senders", gone);
  // A check that ran out of time before it looked has not seen the whole mailbox, so it removes nobody.
  const late = await syncMailbox(kit, USER.id, { deadlineAt: Date.now() - 1 });
  assert.deepEqual([late.complete, rowsOf("mail_senders").length], [false, 1]);

  const full = await check();
  assert.deepEqual([full.complete, full.suggested], [true, 5]);
  assert.equal(rowsOf("mail_senders").length, 5);
  assert.ok(!rowsOf("mail_senders").some((s) => s.email === gone.email));
});

test("no paid read starts after the deadline", async () => {
  connect();
  allOnCards();
  const deadline = Date.now() + 190000;
  duringRead = () => mock.timers.setTime(deadline + 1);
  const result = await syncMailbox(kit, USER.id, { deadlineAt: deadline });
  assert.deepEqual(result, { ok: true, busy: false, filed: 3, conversations: 1, suggested: 0, complete: false });
  // What did not fit is not half filed: no claim, no conversation.
  assert.equal(rowsOf("mail_messages").length, 3);
  assert.equal(rowsOf("events").length, 1);
  assert.deepEqual([mailbox().last_error, mailbox().sync_started_at], [null, null]);

  // A check that begins after its deadline looks at nothing and says that mail is waiting.
  mailCalls = [];
  duringRead = null;
  const late = await syncMailbox(kit, USER.id, { deadlineAt: Date.now() - 1 });
  assert.deepEqual([late.ok, late.conversations, late.complete, mailCalls.length], [true, 0, false, 0]);
});

test("a mailbox that is disconnected stops the check before its next conversation", async () => {
  connect();
  allOnCards();
  duringRead = () => {
    mailbox().status = "off";
  };
  const result = await check();
  assert.deepEqual([result.ok, result.conversations, result.complete], [true, 1, false]);
  assert.equal(reads.length, 1);
  assert.equal(mailbox().sync_started_at, null);
  // A mailbox that is off is not checked at all.
  assert.deepEqual(await check(), { ok: true, busy: true, filed: 0, conversations: 0, suggested: 0, complete: true });
});

test("a failed check says why in a fixed sentence and logs no detail", async () => {
  connect();
  const logged = quietLog();

  mailMode = "refuse";
  assert.deepEqual(await check(), { ok: false, busy: false, filed: 0, conversations: 0, suggested: 0, complete: false });
  assert.equal(mailbox().last_error, "Email was not checked. Try again.");
  assert.deepEqual(logged()[0], ["mail check failed", { error: "McpError", kind: "auth", status: 401, code: null }]);

  mailMode = "down";
  assert.equal((await check()).ok, false);
  assert.equal(mailbox().last_error, "Email was not checked. Try again.");
  assert.deepEqual(logged()[1], ["mail check failed", { error: "McpError", kind: "network", status: null, code: null }]);

  // With no signing key the server cannot sign in to the practice mailbox at all.
  mailMode = "up";
  const key = process.env.SUPABASE_SECRET_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  try {
    assert.equal((await check()).ok, false);
  } finally {
    process.env.SUPABASE_SECRET_KEY = key;
  }
  assert.equal(mailbox().last_error, NOT_SET_UP);
  assert.deepEqual(logged()[2], ["mail check failed", { error: "ConfigError" }]);

  // Every failure still ends the check: the lock is free and the time is written.
  assert.deepEqual([mailbox().sync_started_at, mailbox().last_sync_at], [null, DAY_ONE.toISOString()]);
  assert.equal((await check()).ok, true);
  assert.equal(mailbox().last_error, null);
});

test("the lock is one atomic update", async () => {
  assert.equal(await takeMailLock(USER.id), false, "no mailbox, no lock");
  connect();
  assert.equal(await takeMailLock(USER.id), true);
  assert.equal(mailbox().sync_started_at, DAY_ONE.toISOString());
  assert.equal(await takeMailLock(USER.id), false);
  // A check finds the lock held and does nothing at all.
  mailCalls = [];
  assert.deepEqual(await check(), { ok: true, busy: true, filed: 0, conversations: 0, suggested: 0, complete: true });
  assert.equal(mailCalls.length, 0);
  assert.equal(mailbox().last_sync_at, null);

  // A check that started more than six minutes ago is treated as dead.
  mock.timers.setTime(DAY_ONE.getTime() + MAIL.SYNC_LOCK_MS - 1000);
  assert.equal(await takeMailLock(USER.id), false);
  mock.timers.setTime(DAY_ONE.getTime() + MAIL.SYNC_LOCK_MS + 1000);
  assert.equal(await takeMailLock(USER.id), true);

  mailbox().status = "off";
  mailbox().sync_started_at = null;
  assert.equal(await takeMailLock(USER.id), false);

  // The caller that holds the lock passes it on, and the check gives it back.
  mailbox().status = "on";
  assert.equal(await takeMailLock(USER.id), true);
  const result = await syncMailbox(kit, USER.id, { deadlineAt: Date.now() + 190000, lockHeld: true });
  assert.deepEqual([result.busy, result.suggested, mailbox().sync_started_at], [false, 5, null]);
});

test("the daily job checks every connected mailbox, the one that waited longest first", async () => {
  connect(USER, { last_sync_at: "2026-12-23T20:00:00.000Z" });
  connect(OTHER_USER, { last_sync_at: null });
  put("mailboxes", { agent_id: VA.id, address: VA.email, status: "off" });
  const totals = await syncAllMailboxes(kit, Date.now() + 170000);
  assert.deepEqual(totals, { mailboxes: 2, filed: 0, conversations: 0, suggested: 5, skipped: 0 });
  const locks = requests.filter((r) => r.method === "PATCH" && r.table === "mailboxes" && typeof r.body?.sync_started_at === "string").map((r) => r.query);
  assert.equal(locks.length, 2);
  assert.ok(locks[0].includes(OTHER_USER.id) && locks[1].includes(USER.id));
  assert.equal(mailbox(OTHER_USER).last_sync_at, DAY_ONE.toISOString());

  // With too little time left nothing is started.
  requests = [];
  assert.deepEqual(await syncAllMailboxes(kit, Date.now() + MAIL.MIN_PASS_MS - 1), { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 2 });
  assert.equal(requests.filter((r) => r.method === "PATCH").length, 0);
});

test("mailStatus shows the mailbox, the waiting senders and the cards with an address", async () => {
  assert.deepEqual(await mailStatus(USER.id), { available: true, mailbox: null, senders: [], projects_with_email: 0, projects_total: 4 });

  connect();
  await check();
  onCard(DANA, "dana");
  // An address on an archived card counts for nothing.
  put("client_contacts", { project_id: OLD_CARD.id, agent_id: USER.id, kind: "email", value: PEOPLE.victor.email, person: null });
  const status = await mailStatus(USER.id);
  assert.equal(status.available, true);
  assert.deepEqual(status.mailbox, {
    provider: "practice",
    address: USER_ADDRESS,
    status: "on",
    connected_at: T0,
    last_sync_at: DAY_ONE.toISOString(),
    syncing: false,
    last_error: null,
    last_result: { filed: 0, conversations: 0, suggested: 5, complete: true },
    check_again_at: new Date(DAY_ONE.getTime() + MAIL.CHECK_COOLDOWN_MS).toISOString(),
  });
  // Dana is on a card now, so she no longer waits, even before the next check tidies her row. Newest mail first.
  assert.deepEqual(status.senders.map((s) => s.email), [PEOPLE.evan.email, PEOPLE.victor.email, PEOPLE.margaret.email, PEOPLE.natalie.email]);
  assert.deepEqual(status.senders[0], {
    email: PEOPLE.evan.email,
    name: "Evan Mercer",
    message_count: 2,
    last_sent_at: zonedInstant(2026, 12, 23, 15, 30, TZ).toISOString(),
    suggested_project_id: MERCER.id,
  });
  assert.deepEqual([status.projects_with_email, status.projects_total], [1, 4]);

  // After the cooldown the check can run again. A lock is shown as running only while it is young.
  mock.timers.setTime(DAY_ONE.getTime() + MAIL.CHECK_COOLDOWN_MS);
  assert.equal((await mailStatus(USER.id)).mailbox?.check_again_at, null);
  mailbox().sync_started_at = new Date().toISOString();
  assert.equal((await mailStatus(USER.id)).mailbox?.syncing, true);
  mock.timers.setTime(Date.now() + MAIL.SYNC_LOCK_MS);
  assert.equal((await mailStatus(USER.id)).mailbox?.syncing, false);
  mailbox().last_result = { filed: 1 };
  assert.equal((await mailStatus(USER.id)).mailbox?.last_result, null);
});

/* ------------------------------------------------------------------ */
/* Before the migration                                                */
/* ------------------------------------------------------------------ */

test("before the migration nothing breaks and every mail action says what is missing", async () => {
  for (const table of MAIL_TABLES) tables.delete(table);
  assert.deepEqual(await mailStatus(USER.id), { available: false, mailbox: null, senders: [], projects_with_email: 0, projects_total: 0 });
  assert.equal(await pendingSenderCount(USER.id), 0);
  assert.equal(await takeMailLock(USER.id), false);
  assert.deepEqual(await check(), { ok: false, busy: false, filed: 0, conversations: 0, suggested: 0, complete: false });
  assert.deepEqual(await syncAllMailboxes(kit, Date.now() + 170000), { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 });

  assert.deepEqual(await handlers.mailStatus(by(VA), { agent_id: USER.id }), { available: false, mailbox: null, senders: [], projects_with_email: 0, projects_total: 0 });
  await refused(handlers.connectMailbox(by(VA), { agent_id: USER.id }), 503, NOT_SET_UP);
  await refused(handlers.disconnectMailbox(by(VA), { agent_id: USER.id }), 503, NOT_SET_UP);
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 503, NOT_SET_UP);
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.dana.email, action: "dismiss" }), 503, NOT_SET_UP);
  assert.equal(jobs.length, 0);

  // One missing table is enough for connect to refuse, also when the mailbox table itself is there.
  tables.set("mailboxes", []);
  tables.set("mail_senders", []);
  tables.set("client_contacts", []);
  await refused(handlers.connectMailbox(by(VA), { agent_id: USER.id }), 503, NOT_SET_UP);
  assert.equal(rowsOf("mailboxes").length, 0);
});

/* ------------------------------------------------------------------ */
/* The handlers                                                        */
/* ------------------------------------------------------------------ */

async function settle(): Promise<void> {
  await Promise.all(jobs);
  jobs = [];
}

test("mail actions are for the VA team, and only for a user they serve", async () => {
  for (const fn of ["mailStatus", "connectMailbox", "disconnectMailbox", "checkMail", "resolveMailSender"]) {
    await refused(handlers[fn](by(USER), { agent_id: USER.id }), 403, "This action is only available to the VA team.");
    await refused(handlers[fn](by(OTHER_VA), { agent_id: USER.id }), 403, "This user is not assigned to you.");
    await refused(handlers[fn](by(VA), { agent_id: "nobody" }), 404, "User not found.");
    await refused(handlers[fn]({ profile: null }, { agent_id: USER.id }), 401, "Please sign in again.");
  }
  assert.equal(requests.length, 0);
});

test("connectMailbox writes one row, starts a check and answers at once", async () => {
  await refused(handlers.connectMailbox(by(VA), { agent_id: USER.id, provider: "gmail" }), 400, "This mailbox cannot be connected yet.");
  await refused(handlers.connectMailbox(by(VA), { agent_id: VA.id }), 400, "Only a User can have a mailbox.");
  await refused(handlers.connectMailbox(by(VA), { agent_id: randomUUID() }), 404, "User not found.");
  const profile = rowsOf("profiles").find((p) => p.id === USER.id);
  assert.ok(profile);
  profile.email = "not an address";
  await refused(handlers.connectMailbox(by(VA), { agent_id: USER.id }), 400, "Add an email address for this User first.");
  profile.email = USER.email;
  assert.equal(rowsOf("mailboxes").length, 0);

  const status = (await handlers.connectMailbox(by(VA), { agent_id: USER.id, url: "https://elsewhere.example/mcp" })) as MailStatus;
  assert.deepEqual([status.available, status.mailbox?.status, status.mailbox?.syncing, status.mailbox?.address], [true, "on", true, USER_ADDRESS]);
  assert.equal(status.mailbox?.connected_at, DAY_ONE.toISOString());
  const row = mailbox();
  assert.deepEqual([row.provider, row.address, row.status, row.connected_by], ["practice", USER_ADDRESS, "on", VA.id]);
  // Nobody can point the server at a mail server address. None is stored.
  assert.ok(!JSON.stringify(row).includes("elsewhere"));
  assert.deepEqual(audits, [{ actor: VA.id, action: "mailbox.connect", type: "profile", id: USER.id, detail: { provider: "practice" } }]);
  assert.equal(jobs.length, 1);
  await settle();
  const after = (await handlers.mailStatus(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.deepEqual([after.mailbox?.syncing, after.mailbox?.last_error, after.senders.length], [false, null, 5]);
  assert.deepEqual(after.mailbox?.last_result, { filed: 0, conversations: 0, suggested: 5, complete: true });

  // Connecting a mailbox that is on changes nothing. A check that is running is not doubled.
  mailbox().sync_started_at = new Date().toISOString();
  const again = (await handlers.connectMailbox(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.equal(again.mailbox?.syncing, true);
  assert.equal(jobs.length, 0);
  assert.equal(rowsOf("mailboxes").length, 1);
});

test("on the live site practice mail is off, and nothing invented reaches a User's record", async (t) => {
  t.after(() => {
    Object.assign(process.env, { NODE_ENV: "test" });
    delete process.env.PRACTICE_MAIL;
  });
  // Connected before the site went live, with senders waiting.
  connect();
  await check();
  assert.equal(await pendingSenderCount(USER.id), 5);
  const stood = structuredClone({ mailboxes: rowsOf("mailboxes"), senders: rowsOf("mail_senders"), events: rowsOf("events") });
  requests = [];
  audits = [];

  Object.assign(process.env, { NODE_ENV: "production" });
  const nothing = { available: false, mailbox: null, senders: [], projects_with_email: 0, projects_total: 0 };
  assert.deepEqual(await handlers.mailStatus(by(VA), { agent_id: USER.id }), nothing);
  assert.equal(await pendingSenderCount(USER.id), 0);
  await refused(handlers.connectMailbox(by(VA), { agent_id: USER.id }), 403, PRACTICE_MAIL_OFF);
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 403, PRACTICE_MAIL_OFF);
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.dana.email, action: "add" }), 403, PRACTICE_MAIL_OFF);
  assert.deepEqual(await syncAllMailboxes(kit, Date.now() + 170000), { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 });
  assert.equal(requests.length, 0);
  assert.equal(jobs.length, 0);
  assert.deepEqual({ mailboxes: rowsOf("mailboxes"), senders: rowsOf("mail_senders"), events: rowsOf("events") }, stood);
  // The rights are asked first, as before.
  await refused(handlers.connectMailbox(by(USER), { agent_id: USER.id }), 403, "This action is only available to the VA team.");

  // Turned on by the owner, everything is as anywhere else.
  process.env.PRACTICE_MAIL = "on";
  const status = (await handlers.mailStatus(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.deepEqual([status.available, status.senders.length, await pendingSenderCount(USER.id)], [true, 5, 5]);
  assert.equal((await syncAllMailboxes(kit, Date.now() + 170000)).mailboxes, 1);
});

test("disconnect keeps the row and the connect date, and no waiting sender stays behind", async () => {
  await refused(handlers.disconnectMailbox(by(VA), { agent_id: USER.id }), 400, "No mailbox is connected.");
  connect();
  await check();
  await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "dismiss" });
  audits = [];

  const off = (await handlers.disconnectMailbox(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.deepEqual([off.mailbox?.status, off.mailbox?.connected_at, off.senders.length], ["off", T0, 0]);
  assert.deepEqual(rowsOf("mail_senders").map((s) => [s.state, s.email, s.name]), [["dismissed", null, null]]);
  assert.deepEqual(audits.map((a) => [a.actor, a.action, a.type, a.id]), [[VA.id, "mailbox.disconnect", "profile", USER.id]]);
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 400, "Connect a mailbox first.");

  // Connecting again goes on where the story was. The dismissed sender is not offered again.
  travel(1);
  const on = (await handlers.connectMailbox(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.deepEqual([on.mailbox?.status, on.mailbox?.connected_at, on.mailbox?.syncing], ["on", T0, true]);
  await settle();
  assert.deepEqual(
    rowsOf("mail_senders").filter((s) => s.state === "suggested").map((s) => s.email).sort(),
    [PEOPLE.dana.email, PEOPLE.evan.email, PEOPLE.margaret.email, PEOPLE.natalie.email].sort(),
  );
  assert.equal(rowsOf("mail_senders").filter((s) => s.state === "dismissed").length, 1);
});

test("checkMail refuses in a fixed order and lets one press through", async () => {
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 400, "Connect a mailbox first.");
  connect(USER, { sync_started_at: DAY_ONE.toISOString(), last_sync_at: DAY_ONE.toISOString() });
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 409, "Email is already being checked.");
  mailbox().sync_started_at = null;
  await refused(handlers.checkMail(by(VA), { agent_id: USER.id }), 429, "Try again in a minute.");
  assert.equal(jobs.length, 0);

  mock.timers.setTime(DAY_ONE.getTime() + MAIL.CHECK_COOLDOWN_MS);
  // Two presses at the same moment: one starts the check, the other is told it is running.
  const presses = await Promise.allSettled([handlers.checkMail(by(VA), { agent_id: USER.id }), handlers.checkMail(by(VA), { agent_id: USER.id })]);
  const went = presses.filter((p) => p.status === "fulfilled");
  const stopped = presses.filter((p) => p.status === "rejected");
  assert.deepEqual([went.length, stopped.length, jobs.length], [1, 1, 1]);
  assert.equal(((went[0] as PromiseFulfilledResult<unknown>).value as MailStatus).mailbox?.syncing, true);
  const reason = (stopped[0] as PromiseRejectedResult).reason as FakeRpcError;
  assert.deepEqual([reason.status, reason.message], [409, "Email is already being checked."]);
  await settle();
  assert.deepEqual([mailbox().sync_started_at, rowsOf("mail_senders").length], [null, 5]);
});

test("Not a client keeps a fingerprint only, and the sender never comes back", async () => {
  connect();
  await check();
  audits = [];
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: "nobody@nowhere.example", action: "dismiss" }), 404, "This sender is no longer waiting.");
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: "not an address", action: "dismiss" }), 404, "This sender is no longer waiting.");
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "keep" }), 400, "That did not work. Try again.");

  const status = (await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "dismiss" })) as MailStatus;
  assert.ok(!status.senders.some((s) => s.email === PEOPLE.victor.email));
  assert.equal(status.senders.length, 4);
  const row = rowsOf("mail_senders").find((s) => s.sender_key === senderKey(USER.id, PEOPLE.victor.email));
  assert.deepEqual(
    [row?.state, row?.email, row?.name, row?.suggested_project_id, row?.last_sent_at, row?.message_count, row?.decided_by, row?.decided_at],
    ["dismissed", null, null, null, null, 0, VA.id, DAY_ONE.toISOString()],
  );
  assert.deepEqual(audits, [{ actor: VA.id, action: "mail.sender.dismiss", type: "profile", id: USER.id, detail: null }]);
  assert.ok(!JSON.stringify(rowsOf("mail_senders")).includes("hancapital"));
  assert.equal(jobs.length, 0);
  await refused(handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "dismiss" }), 404, "This sender is no longer waiting.");

  const next = await check();
  assert.equal(next.suggested, 0);
  assert.equal(rowsOf("mail_senders").filter((s) => s.state === "suggested").length, 4);
  assert.equal(await pendingSenderCount(USER.id), 4);
});

test("Add to client puts the address on the card and the next check files the mail", async () => {
  connect();
  await check();
  audits = [];
  const add = (extra: Row) => handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.dana.email, action: "add", ...extra });
  await refused(add({}), 400, "Choose a client.");
  await refused(add({ project_id: RILEYS_CARD.id }), 400, "Choose another client.");
  await refused(add({ project_id: OLD_CARD.id }), 400, "Choose another client.");
  await refused(add({ project_id: randomUUID() }), 404, "Client not found.");
  assert.equal(rowsOf("client_contacts").length, 0);
  assert.equal(mailbox().recheck_token, null);

  // The settle time is played by the test, so several senders clicked one after another get one pass.
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: DAY_ONE.getTime() + MAIL.CHECK_COOLDOWN_MS });
  mailCalls = [];
  const status = (await add({ project_id: DANA.id })) as MailStatus;
  assert.ok(!status.senders.some((s) => s.email === PEOPLE.dana.email));
  assert.deepEqual([status.senders.length, status.mailbox?.syncing, status.projects_with_email], [4, true, 1]);
  const contact = rowsOf("client_contacts")[0];
  assert.deepEqual([contact.project_id, contact.agent_id, contact.kind, contact.value, contact.person, contact.created_by], [DANA.id, USER.id, "email", PEOPLE.dana.email, "Dana Whitfield", VA.id]);
  assert.ok(!rowsOf("mail_senders").some((s) => s.email === PEOPLE.dana.email));
  const token = mailbox().recheck_token;
  assert.match(String(token), /^[0-9a-f-]{36}$/);
  assert.deepEqual(audits.map((a) => [a.action, a.type, a.id, a.detail]), [
    ["project.contact.add", "project", DANA.id, { kind: "email" }],
    ["mail.sender.add", "project", DANA.id, null],
  ]);

  // A second sender while the first check waits: no second check, the token moves on.
  await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.margaret.email, action: "add", project_id: ELLIS.id });
  assert.equal(jobs.length, 1);
  assert.notEqual(mailbox().recheck_token, token);
  assert.equal(mailCalls.length, 0, "the check waits before it looks");

  mock.timers.tick(MAIL.ADD_SETTLE_MS);
  await settle();
  // Both senders' mail was filed in the same sitting, through the ordinary exact address match.
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Getting the house ready to list"]);
  assert.ok(reads[0].lines.some((l) => l.speaker === "Dana Whitfield"));
  assert.deepEqual(mailbox().last_result, { filed: 4, conversations: 2, suggested: 0, complete: true });
  assert.equal(mailbox().sync_started_at, null);

  // With the mailbox off the address is saved and nothing else happens.
  mailbox().status = "off";
  await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "add", project_id: HAN.id });
  assert.equal(jobs.length, 0);
  assert.ok(rowsOf("client_contacts").some((c) => c.value === PEOPLE.victor.email && c.project_id === HAN.id));
});

test("an address that is on another client's card is refused with the sentence of the contacts dialog", async () => {
  connect();
  await check();
  onCard(MERCER, "dana");
  await refused(
    handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.dana.email, action: "add", project_id: DANA.id }),
    400,
    `${PEOPLE.dana.email} is already on Evan and Natalie Mercer. An address can belong to one client.`,
  );
  // The sender still waits in the table, and no check was started.
  assert.ok(rowsOf("mail_senders").some((s) => s.email === PEOPLE.dana.email));
  assert.equal(jobs.length, 0);
  assert.equal(mailbox().recheck_token, null);
});

/* ------------------------------------------------------------------ */
/* Contacts that change while a check runs                             */
/* ------------------------------------------------------------------ */

/** The contact row of a practice person, as the contacts dialog left it. */
function contactOf(key: string): Row {
  const row = rowsOf("client_contacts").find((c) => c.value === PEOPLE[key].email);
  assert.ok(row, `${key} has an address on a card`);
  return row;
}

test("mail of an address that moved to another card while a check runs goes to the card that holds it now", async () => {
  connect();
  allOnCards();
  // While the first conversation is read, the VA takes Victor's address off his card and puts it on Dana's.
  duringRead = (_eventId, title) => {
    if (title === "Seeing the two townhomes") contactOf("victor").project_id = DANA.id;
  };
  const result = await check();

  const duplex = conversation("Duplex on Calloway St");
  assert.equal(duplex.project_id, DANA.id);
  assert.deepEqual(rowsOf("events").filter((e) => e.project_id === HAN.id), []);
  assert.deepEqual(rowsOf("mail_messages").filter((m) => m.project_id === HAN.id), []);
  const row = rowsOf("mail_messages").find((m) => m.message_id === id("han-calloway-1"));
  assert.deepEqual([row?.state, row?.project_id, row?.event_id], ["filed", DANA.id, duplex.id]);
  // The same check went round once more, so nothing is left for later and the result says so.
  assert.deepEqual(result, { ok: true, busy: false, filed: 9, conversations: 4, suggested: 0, complete: true });
  assert.equal(requests.filter((r) => r.method === "GET" && r.table === "projects" && r.query.includes("client_name")).length, 2);
  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Inspection report for 2207 Wren Hollow", "Getting the house ready to list", "Duplex on Calloway St"]);
  // Its text was downloaded once, by the pass that filed it.
  assert.equal(textReads().filter((thread) => thread === id("han-calloway-1")).length, 1);
  assert.deepEqual([mailbox().sync_started_at, mailbox().last_error], [null, null]);

  // Nothing is filed twice afterwards.
  duringRead = null;
  assert.deepEqual(await check(), { ok: true, busy: false, filed: 0, conversations: 0, suggested: 0, complete: true });
});

test("mail of an address that was taken off its card while a check runs is not filed, and its text is never downloaded", async () => {
  connect();
  allOnCards();
  // While the first conversation is read, the VA removes Victor's address in the contacts dialog.
  duringRead = (_eventId, title) => {
    if (title !== "Seeing the two townhomes") return;
    tables.set("client_contacts", rowsOf("client_contacts").filter((c) => c.value !== PEOPLE.victor.email));
  };
  const result = await check();

  assert.deepEqual(reads.map((r) => r.title), ["Seeing the two townhomes", "Inspection report for 2207 Wren Hollow", "Getting the house ready to list"]);
  assert.deepEqual(rowsOf("events").filter((e) => e.project_id === HAN.id), []);
  assert.ok(!rowsOf("mail_messages").some((m) => m.message_id === id("han-calloway-1")));
  assert.ok(!textReads().includes(id("han-calloway-1")));
  assert.ok(!everythingStored().includes("Calloway"));
  // One more pass saw him as what he is now: a sender whose name matches a client and whose address is on no card.
  assert.deepEqual(rowsOf("mail_senders").map((s) => [s.email, s.state, s.suggested_project_id]), [[PEOPLE.victor.email, "suggested", HAN.id]]);
  assert.deepEqual(result, { ok: true, busy: false, filed: 8, conversations: 3, suggested: 1, complete: true });
});

test("when an address changes cards and no pass is left, the result says mail is waiting and the next check files it", async () => {
  connect();
  allOnCards();
  duringRead = (_eventId, title) => {
    if (title === "Seeing the two townhomes") contactOf("victor").project_id = DANA.id;
  };
  // Less time than a further pass needs.
  const result = await check(MAIL.MIN_PASS_MS - 1000);
  assert.deepEqual(result, { ok: true, busy: false, filed: 8, conversations: 3, suggested: 0, complete: false });
  assert.deepEqual(rowsOf("events").filter((e) => e.title === "Duplex on Calloway St"), []);
  assert.ok(!rowsOf("mail_messages").some((m) => m.message_id === id("han-calloway-1")));
  assert.deepEqual([mailbox().sync_started_at, mailbox().last_error], [null, null]);
  assert.deepEqual(mailbox().last_result, { filed: 8, conversations: 3, suggested: 0, complete: false });

  duringRead = null;
  const next = await check();
  assert.deepEqual(next, { ok: true, busy: false, filed: 1, conversations: 1, suggested: 0, complete: true });
  assert.equal(conversation("Duplex on Calloway St").project_id, DANA.id);
});

test("an address that left its card during a check is no longer named from the card in mail filed after that", async () => {
  connect();
  allOnCards();
  // Evan's address leaves the Mercer card while Dana's conversation is read. Natalie's stays.
  duringRead = (_eventId, title) => {
    if (title !== "Seeing the two townhomes") return;
    tables.set("client_contacts", rowsOf("client_contacts").filter((c) => c.value !== PEOPLE.evan.email));
  };
  const result = await check();
  const inspection = conversation("Inspection report for 2207 Wren Hollow");
  assert.equal(inspection.project_id, MERCER.id);
  // Every message of that thread still involves Natalie, whose address is on the card, so all four are filed there.
  const filed = rowsOf("mail_messages").filter((m) => m.event_id === inspection.id).map((m) => m.message_id).sort();
  assert.deepEqual(filed, ["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"].map(id).sort());
  // Evan is no longer named from the card. He is shown as an outsider, with the domain his mail came from.
  assert.deepEqual([...new Set(linesOf(inspection.id).map((l) => l.speaker))].sort(), ["Email", "Jarvis Cole", "Natalie Mercer", "Outside sender (mercer-home.example)"]);
  // Nothing was left behind, so the check did not need another pass for this.
  assert.deepEqual([result.filed, result.conversations, result.complete], [9, 4, true]);
  // His filed mail is in the ledger, so he is not listed as a sender who waits for a client either.
  assert.deepEqual(rowsOf("mail_senders"), []);
});

/* ------------------------------------------------------------------ */
/* Disconnect while a check runs                                       */
/* ------------------------------------------------------------------ */

test("a check that is still looking when the mailbox is disconnected leaves no waiting sender behind", async () => {
  connect();
  // Nobody is on a card, so this check has nothing to file. Its last read before it writes the waiting list is the ledger.
  // Disconnect lands right there: the mailbox goes off and the waiting list is cleared, as disconnectMailbox does it.
  let played = 0;
  beforeRequest = (method, table) => {
    if (method !== "GET" || table !== "mail_messages" || played > 0) return;
    played += 1;
    mailbox().status = "off";
    tables.set("mail_senders", rowsOf("mail_senders").filter((s) => s.state !== "suggested"));
  };
  const result = await check();
  beforeRequest = null;
  assert.equal(played, 1);

  // Without the second look at the mailbox, the five day one senders would be written back here and stay.
  assert.deepEqual(rowsOf("mail_senders"), []);
  assert.deepEqual(result, { ok: true, busy: false, filed: 0, conversations: 0, suggested: 0, complete: false });
  assert.deepEqual([mailbox().status, mailbox().sync_started_at, mailbox().last_error], ["off", null, null]);
  assert.deepEqual(mailbox().last_result, { filed: 0, conversations: 0, suggested: 0, complete: false });
  const status = (await handlers.mailStatus(by(VA), { agent_id: USER.id })) as MailStatus;
  assert.deepEqual([status.mailbox?.status, status.senders], ["off", []]);
  assert.equal(await pendingSenderCount(USER.id), 0);
  for (const key of ["dana", "evan", "natalie", "margaret", "victor"]) assert.ok(!everythingStored().includes(PEOPLE[key].email), key);
});

test("a fingerprint of a sender who is not a client survives a disconnect during a check, and nothing else of anyone does", async () => {
  connect();
  put("mail_senders", { agent_id: USER.id, sender_key: senderKey(USER.id, PEOPLE.victor.email), state: "dismissed", decided_by: VA.id, decided_at: T0 });
  beforeRequest = (method, table) => {
    if (method !== "GET" || table !== "mail_messages" || mailbox().status === "off") return;
    mailbox().status = "off";
    tables.set("mail_senders", rowsOf("mail_senders").filter((s) => s.state !== "suggested"));
  };
  await check();
  beforeRequest = null;
  assert.deepEqual(rowsOf("mail_senders").map((s) => [s.state, s.email, s.name]), [["dismissed", null, null]]);
});

test("Disconnect pressed while a conversation is being read leaves no waiting sender, and the result counts none", async () => {
  connect();
  onCard(DANA, "dana");
  let off: MailStatus | null = null;
  duringRead = async () => {
    // The waiting list was written before this read began. The real handler clears it.
    assert.equal(rowsOf("mail_senders").filter((s) => s.state === "suggested").length, 4);
    off = (await handlers.disconnectMailbox(by(VA), { agent_id: USER.id })) as MailStatus;
  };
  const result = await check();
  assert.deepEqual([off!.mailbox?.status, off!.senders], ["off", []]);
  assert.deepEqual(rowsOf("mail_senders"), []);
  // The conversation that was being read stays. The senders the check had listed are gone, so it reports none.
  assert.deepEqual(result, { ok: true, busy: false, filed: 3, conversations: 1, suggested: 0, complete: true });
  assert.deepEqual(mailbox().last_result, { filed: 3, conversations: 1, suggested: 0, complete: true });
  assert.equal(mailbox().sync_started_at, null);
});

test("when the waiting list cannot be cleared after a disconnect, the check ends with its fixed sentence", async () => {
  const logged = quietLog();
  connect();
  beforeRequest = (method, table) => {
    if (method !== "GET" || table !== "mail_messages" || mailbox().status === "off") return;
    mailbox().status = "off";
    broken.set("DELETE mail_senders", "57014");
  };
  const result = await check();
  beforeRequest = null;
  assert.deepEqual([result.ok, result.complete], [false, false]);
  assert.equal(mailbox().last_error, "Email was not checked. Try again.");
  assert.deepEqual(logged(), [["mail check failed", { error: "StepError", step: "clear the waiting senders", code: "57014" }]]);
});

/* ------------------------------------------------------------------ */
/* The sidebar count                                                   */
/* ------------------------------------------------------------------ */

/** What the page lists and what the sidebar counts, read the way the screens read them. */
async function listedAndCounted(): Promise<[number, number]> {
  const status = (await handlers.mailStatus(by(VA), { agent_id: USER.id })) as MailStatus;
  return [status.senders.length, await pendingSenderCount(USER.id)];
}

test("the sidebar counts exactly the senders the list shows", async () => {
  connect();
  await check();
  assert.deepEqual(await listedAndCounted(), [5, 5]);

  // Dana's address is typed on her card in the contacts dialog. No check runs, so her row stays until the next one.
  onCard(DANA, "dana");
  assert.equal(rowsOf("mail_senders").filter((s) => s.state === "suggested").length, 5);
  assert.deepEqual(await listedAndCounted(), [4, 4]);

  // An address on an archived card is on no card. Its sender still waits and still counts.
  onCard(OLD_CARD, "evan");
  assert.deepEqual(await listedAndCounted(), [4, 4]);
  // Another user's card with the same address changes nothing for this user.
  put("client_contacts", { project_id: RILEYS_CARD.id, agent_id: OTHER_USER.id, kind: "email", value: PEOPLE.natalie.email, person: null });
  assert.deepEqual(await listedAndCounted(), [4, 4]);
  // A phone number that reads like nothing here changes nothing either.
  put("client_contacts", { project_id: ELLIS.id, agent_id: USER.id, kind: "phone", value: "+13105550123", person: null });
  assert.deepEqual(await listedAndCounted(), [4, 4]);

  // A sender marked as not a client is counted by neither.
  await handlers.resolveMailSender(by(VA), { agent_id: USER.id, email: PEOPLE.victor.email, action: "dismiss" });
  assert.deepEqual(await listedAndCounted(), [3, 3]);

  // The next check tidies Dana's row away, and the two still agree.
  mailbox().last_sync_at = null;
  await check();
  assert.equal(rowsOf("mail_senders").filter((s) => s.state === "suggested").length, 3);
  assert.deepEqual(await listedAndCounted(), [3, 3]);
});

test("the sidebar count never passes what the list can show", async () => {
  connect();
  for (let n = 0; n < 60; n += 1) {
    const email = `dana.whitfield.${n}@quickmail-online.example`;
    put("mail_senders", { agent_id: USER.id, sender_key: senderKey(USER.id, email), email, name: "Dana Whitfield", suggested_project_id: DANA.id, message_count: 1, last_sent_at: T0 });
  }
  assert.deepEqual(await listedAndCounted(), [50, 50]);
});

test("counting senders costs one read while nobody waits", async () => {
  connect();
  allOnCards();
  requests = [];
  assert.equal(await pendingSenderCount(USER.id), 0);
  assert.deepEqual(requests.map((r) => `${r.method} ${r.table}`), ["GET mail_senders"]);

  // With somebody waiting, the cards and their addresses are read as well, as the list does.
  put("mail_senders", { agent_id: USER.id, sender_key: senderKey(USER.id, PEOPLE.dana_work.email), email: PEOPLE.dana_work.email, name: "Dana Whitfield", suggested_project_id: DANA.id, message_count: 1, last_sent_at: T0 });
  requests = [];
  assert.equal(await pendingSenderCount(USER.id), 1);
  assert.deepEqual(requests.map((r) => `${r.method} ${r.table}`).sort(), ["GET client_contacts", "GET mail_senders", "GET projects"]);

  // When the cards cannot be read the list is empty, and so is the count.
  broken.set("GET projects", "57014");
  assert.deepEqual(await listedAndCounted(), [0, 0]);
});
