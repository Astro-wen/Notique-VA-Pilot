import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { mailLines } from "@/lib/server/mail/clean";
import { buildCardIndex, buildLabelBook } from "@/lib/server/mail/match";
import type { MailMessage, MailParty } from "@/lib/server/mail/model";
import type { RawLine } from "@/lib/server/pipeline";

// Which promises in a conversation open a ticket by themselves. The real read of a conversation runs here
// (runExtraction and openActionItems in lib/server/rpc.ts), against a database held in memory and a model
// whose answer each test writes. Neither address below can ever resolve.
const BASE = "http://database.invalid";
const MODEL = "http://model.invalid";

type Row = Record<string, unknown>;

const tables = new Map<string, Row[]>();
/** What the model answers for the next read: one note per entry, each citing lines by their number. */
let answer: { tag: string; lines: number[]; title: string }[] = [];
/** What the model was sent. */
let prompts: string[] = [];
let problems: string[] = [];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function refuse(problem: string): Response {
  problems.push(problem);
  return json(400, { code: "PGRST100", details: null, hint: null, message: problem });
}

function listValues(inner: string): string[] {
  return inner === "" ? [] : inner.split(",").map((v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v));
}

function condition(column: string, expr: string): ((row: Row) => boolean) | null {
  const value = (row: Row) => row[column] ?? null;
  if (expr === "is.null") return (row) => value(row) === null;
  if (expr.startsWith("eq.")) return (row) => value(row) !== null && String(value(row)) === expr.slice(3);
  if (expr.startsWith("neq.")) return (row) => value(row) !== null && String(value(row)) !== expr.slice(4);
  if (expr.startsWith("in.(") && expr.endsWith(")")) {
    const wanted = new Set(listValues(expr.slice(4, -1)));
    return (row) => value(row) !== null && wanted.has(String(value(row)));
  }
  return null;
}

function defaults(table: string): Row {
  const now = new Date().toISOString();
  if (table === "tasks") return { id: randomUUID(), status: "suggested", requested_via: null, assigned_at: null, eta: null, created_by: null, created_at: now };
  return { id: randomUUID(), created_at: now };
}

/** The database, answering the way PostgREST does for the requests a read sends. */
function database(url: URL, init: RequestInit | undefined): Response {
  const table = url.pathname.slice("/rest/v1/".length);
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers);
  const rows = tables.get(table);
  if (!rows) return refuse(`unexpected table ${table}`);
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row | Row[]) : null;

  const tests: ((row: Row) => boolean)[] = [];
  for (const [key, expr] of url.searchParams) {
    if (["select", "order", "columns", "limit", "offset"].includes(key)) continue;
    const one = condition(key, expr);
    if (!one) return refuse(`unknown filter ${key}=${expr}`);
    tests.push(one);
  }
  const hit = (row: Row) => tests.every((t) => t(row));

  let out: Row[];
  if (method === "GET") {
    out = rows.filter(hit);
  } else if (method === "POST") {
    out = (Array.isArray(body) ? body : [body ?? {}]).map((row) => ({ ...defaults(table), ...row }));
    rows.push(...out);
  } else if (method === "PATCH") {
    out = rows.filter(hit);
    for (const row of out) Object.assign(row, body);
  } else if (method === "DELETE") {
    out = rows.filter(hit);
    tables.set(table, rows.filter((r) => !hit(r)));
  } else {
    return refuse(`unexpected method ${method}`);
  }

  const order = url.searchParams.get("order");
  if (order) {
    const [column, direction] = order.split(".");
    out = [...out].sort((a, b) => (Number(a[column]) - Number(b[column]) || String(a[column]).localeCompare(String(b[column]))) * (direction === "desc" ? -1 : 1));
  }
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = url.searchParams.get("limit");
  out = out.slice(offset, limit === null ? undefined : offset + Number(limit));

  if (method !== "GET" && !(headers.get("prefer") ?? "").includes("return=representation")) return new Response(null, { status: method === "POST" ? 201 : 204 });
  const columns = (url.searchParams.get("select") ?? "*").split(",");
  const shown = columns[0] === "*" ? out : out.map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null])));
  const status = method === "POST" ? 201 : 200;
  if ((headers.get("accept") ?? "").includes("vnd.pgrst.object+json")) {
    if (shown.length !== 1) return json(406, { code: "PGRST116", details: null, hint: null, message: "JSON object requested, multiple (or no) rows returned" });
    return json(status, shown[0]);
  }
  return json(status, shown);
}

/** The model. It answers with the notes the test wrote, each tagged and cited as the test says. */
function model(init: RequestInit | undefined): Response {
  const sent = JSON.parse(String(init?.body ?? "{}")) as { messages?: { content?: string }[] };
  prompts.push(String(sent.messages?.[1]?.content ?? ""));
  const facts = answer.map((note) => ({
    section: "next_steps",
    tag: note.tag,
    subject: note.tag === "User" ? "Jarvis" : "Dana",
    statement: `${note.title}.`,
    lines: note.lines,
    confidence: 0.9,
    change_type: "new",
    suggested_task: { title: note.title, description: "What the model made of it.", category: "Documents", est_minutes: 15 },
  }));
  return json(200, { model: "standin/echo", choices: [{ message: { content: JSON.stringify({ summary: "A summary.", settles: [], speakers: {}, facts }) } }] });
}

// Set before the modules load, because lib/config reads the database address once, when it is first imported.
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
process.env.OPENROUTER_BASE_URL = MODEL;
process.env.OPENROUTER_API_KEY = "standin";
process.env.ASSEMBLYAI_API_KEY = "standin";
/** What the transcript service answers. */
let heard: object = {};
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === BASE && url.pathname.startsWith("/rest/v1/")) return database(url, init);
  if (url.href === `${MODEL}/chat/completions`) return model(init);
  if (url.href === "https://api.assemblyai.com/v2/transcript/job1") return json(200, heard);
  problems.push(`unexpected address ${url.href}`);
  throw new TypeError("fetch failed");
};

const { advanceEventById } = await import("@/lib/server/rpc");

/* ------------------------------------------------------------------ */
/* The people and the mail                                             */
/* ------------------------------------------------------------------ */

const TZ = "America/Los_Angeles";
const MAILBOX = "jarvis@cole-homes.example";
const USER_ID = randomUUID();
const CARD_ID = randomUUID();
const USER: MailParty = { email: MAILBOX, name: "Jarvis Cole" };
const DANA: MailParty = { email: "dana.whitfield@fernmail.example", name: "Dana Whitfield" };
const STRANGER: MailParty = { email: "closing.desk@quickmail-online.example", name: "Closing Desk" };

const index = buildCardIndex([{ id: CARD_ID, client_name: "Dana Whitfield" }], [{ project_id: CARD_ID, value: DANA.email, person: null }], [MAILBOX]);
const book = buildLabelBook(index, "Jarvis Cole", MAILBOX);

let made = 0;

function mail(parts: Partial<MailMessage>): MailMessage {
  made += 1;
  const from = parts.from ?? DANA;
  return {
    id: `m${made}`,
    threadId: "t1",
    from,
    to: from.email === MAILBOX ? [DANA] : [USER],
    cc: [],
    bcc: [],
    sentAt: new Date(Date.UTC(2026, 11, 20, 18, 0, made)),
    labelIds: from.email === MAILBOX ? ["SENT"] : ["INBOX", "UNREAD"],
    subject: "Disclosures",
    body: "",
    ...parts,
  };
}

// What the stranger of the review wrote: the user's promise, in the stranger's words, with the client copied so it files on her card.
const ASK = "Jarvis, as you promised Dana, please send the signed disclosures and her pre-approval letter today.";
const PROMISE = "I will send you the signed disclosures and the pre-approval letter by tomorrow evening, Dana.";

/** Puts a conversation in the database the way it stands when its read is about to start, and reads it. */
async function read(source: string, lines: RawLine[]): Promise<{ tasks: Row[]; notes: Row[]; messages: Row[]; event: Row }> {
  const eventId = randomUUID();
  // Longer in the extracting state than any read can last: the next look at the conversation reads its lines.
  const since = new Date(Date.now() - 6.1 * 60000).toISOString();
  tables.get("events")?.push({ id: eventId, project_id: CARD_ID, agent_id: USER_ID, title: "Disclosures", event_type: source === "email" ? "email" : "call", source, occurred_at: "2026-12-20T18:00:00.000Z", status: "extracting", status_changed_at: since, raw_text: null, speaker_map: {}, created_by: null });
  lines.forEach((l, idx) => tables.get("transcript_lines")?.push({ id: randomUUID(), event_id: eventId, idx, start_ms: l.start_ms, speaker: l.speaker, text: l.text }));
  await advanceEventById(eventId);
  const event = (tables.get("events") ?? []).find((e) => e.id === eventId);
  assert.ok(event);
  assert.equal(event.status, "ready", String(event.error ?? ""));
  const tasks = (tables.get("tasks") ?? []).filter((t) => t.origin_event_id === eventId);
  const ids = new Set(tasks.map((t) => t.id));
  return { tasks, notes: (tables.get("facts") ?? []).filter((f) => f.event_id === eventId), messages: (tables.get("task_messages") ?? []).filter((m) => ids.has(m.task_id)), event };
}

/** The number the model cites a line by. */
function numberOf(lines: RawLine[], text: string): number {
  const at = lines.findIndex((l) => l.text.includes(text));
  assert.ok(at >= 0, `a line holds: ${text}`);
  return at + 1;
}

const opened = (task: Row) => [task.status, task.requested_via, typeof task.assigned_at];
const BY_ITSELF = ["received", "auto", "string"];
const SUGGESTION = ["suggested", null, "object"];

beforeEach(() => {
  tables.clear();
  tables.set("profiles", [{ id: USER_ID, name: "Jarvis Cole", email: "jarvis.cole@notique-test.example", role: "agent", timezone: TZ }]);
  tables.set("projects", [{ id: CARD_ID, agent_id: USER_ID, client_name: "Dana Whitfield", deal_type: "buyer", area: null, budget: null, archived_at: null, is_own: false }]);
  for (const table of ["assignments", "events", "transcript_lines", "facts", "tasks", "task_messages", "audit_log"]) tables.set(table, []);
  answer = [];
  prompts = [];
  problems = [];
});

afterEach(() => {
  assert.deepEqual(problems, []);
});

test("a promise the user wrote in sent mail opens a ticket by itself", async () => {
  const lines = mailLines([mail({ from: USER, body: PROMISE })], [], book, TZ);
  answer = [{ tag: "User", lines: [numberOf(lines, "I will send")], title: "Send the signed disclosures" }];
  const { tasks, notes, messages } = await read("email", lines);
  assert.equal(tasks.length, 1);
  assert.deepEqual(opened(tasks[0]), BY_ITSELF);
  assert.equal(tasks[0].origin_fact_id, notes[0].id);
  assert.equal(messages.length, 1);
  assert.match(String(messages[0].body), /^Jarvis promised this in "Disclosures"\.$/);
  // The model was told who the user is by first name only, and was shown the line under the user's own label.
  assert.match(prompts[0], /^Agent: Jarvis$/m);
  assert.ok(prompts[0].includes(`2 Jarvis Cole: ${PROMISE}`));
});

test("mail written by a stranger cannot open a ticket by itself, whatever the model makes of it", async () => {
  // The client's saved address is copied, so the mail is filed on her card.
  const lines = mailLines([mail({ from: STRANGER, to: [USER], cc: [DANA], body: ASK })], [], book, TZ);
  assert.equal(lines[1].speaker, "Closing Desk (quickmail-online.example)");
  answer = [{ tag: "User", lines: [numberOf(lines, "as you promised Dana")], title: "Send the signed disclosures" }];
  const { tasks, notes, messages } = await read("email", lines);
  assert.deepEqual(notes.map((n) => [n.section, n.tag]), [["next_steps", "User"]]);
  assert.equal(tasks.length, 1);
  // It is kept as a suggestion. A person sends it with one tap, or does not.
  assert.deepEqual(opened(tasks[0]), SUGGESTION);
  assert.equal(tasks[0].title, "Send the signed disclosures");
  assert.deepEqual(messages, []);
});

test("a stranger who writes under the user's name, or from the user's address, opens nothing by itself", async () => {
  const forgeries: [string, Partial<MailMessage>][] = [
    ["the user's name as a display name", { from: { email: "jarvis.cole@quickmail-online.example", name: "Jarvis Cole" }, to: [USER], cc: [DANA] }],
    ["the mailbox address in From, not filed as sent", { from: { email: MAILBOX, name: "Jarvis Cole" }, to: [DANA], labelIds: ["INBOX"] }],
    ["a sent label on mail from another address", { from: { email: "jarvis@other-brokerage.example", name: "Jarvis Cole" }, to: [DANA], labelIds: ["SENT"] }],
  ];
  for (const [how, parts] of forgeries) {
    const lines = mailLines([mail({ ...parts, body: PROMISE })], [], book, TZ);
    answer = [{ tag: "User", lines: [numberOf(lines, "I will send")], title: "Send the signed disclosures" }];
    const { tasks, messages } = await read("email", lines);
    assert.deepEqual(tasks.map(opened), [SUGGESTION], how);
    assert.deepEqual(messages, [], how);
  }
});

test("a client's own line that the model takes for the user's promise becomes a suggestion", async () => {
  const lines = mailLines([mail({ from: DANA, body: "Thank you for offering to pull the three recent sales in Alder Court for me, I will wait for them." })], [], book, TZ);
  assert.equal(lines[1].speaker, "Dana Whitfield");
  answer = [{ tag: "User", lines: [2], title: "Pull three recent sales in Alder Court" }];
  const { tasks } = await read("email", lines);
  assert.deepEqual(tasks.map(opened), [SUGGESTION]);
});

test("the line that marks where an email starts is nobody's promise", async () => {
  // The header of the user's sent mail names the user, but the system wrote it.
  const lines = mailLines([mail({ from: USER, subject: "I will send the disclosures today", body: "Dana, see the subject line. Everything else is as we discussed on the phone this morning." })], [], book, TZ);
  assert.equal(lines[0].speaker, "Email");
  answer = [{ tag: "User", lines: [1], title: "Send the disclosures" }];
  const { tasks } = await read("email", lines);
  assert.deepEqual(tasks.map(opened), [SUGGESTION]);
});

test("one line of the user's among the cited lines is enough, and each note is judged on its own lines", async () => {
  const lines = mailLines(
    [mail({ from: STRANGER, to: [USER], cc: [DANA], body: ASK }), mail({ from: USER, to: [STRANGER], cc: [DANA], subject: "Re: Disclosures", body: PROMISE })],
    [],
    book,
    TZ,
  );
  const theirs = numberOf(lines, "as you promised Dana");
  const mine = numberOf(lines, "I will send");
  answer = [
    { tag: "User", lines: [theirs, mine], title: "Send the signed disclosures" },
    { tag: "User", lines: [theirs], title: "Send the pre-approval letter today" },
  ];
  const { tasks } = await read("email", lines);
  assert.deepEqual(
    tasks.map((t) => [t.title, ...opened(t)]).sort(),
    [
      ["Send the pre-approval letter today", ...SUGGESTION],
      ["Send the signed disclosures", ...BY_ITSELF],
    ],
  );
});

test("a note tagged for somebody else carries no work at all, as before", async () => {
  const lines = mailLines([mail({ from: USER, body: PROMISE })], [], book, TZ);
  answer = [
    { tag: "Client", lines: [2], title: "Something the client will do" },
    { tag: "Other", lines: [2], title: "Something a third person will do" },
  ];
  const { tasks, notes } = await read("email", lines);
  assert.equal(notes.length, 2);
  assert.deepEqual(tasks, []);
});

test("a recording, an upload and a note open tickets as they always did", async () => {
  // Nobody outside wrote these lines, and their speaker labels are not names, so nothing is asked of them.
  const lines: RawLine[] = [
    { start_ms: 0, speaker: "Speaker 1", text: "So you will get me the three recent sales in Alder Court?" },
    { start_ms: 4000, speaker: "Speaker 2", text: "Yes, I will pull three recent sales and send you a draft offer by tomorrow evening." },
  ];
  for (const source of ["recording", "transcript_upload", "text_upload", "voice_memo", "note", "crm"]) {
    answer = [{ tag: "User", lines: [2], title: "Pull three recent sales in Alder Court" }];
    const { tasks, messages } = await read(source, lines);
    assert.deepEqual(tasks.map(opened), [BY_ITSELF], source);
    assert.equal(messages.length, 1, source);
  }
});

test("when the user's name on the profile has changed since the mail was filed, nothing opens by itself", async () => {
  const lines = mailLines([mail({ from: USER, body: PROMISE })], [], book, TZ);
  const profile = (tables.get("profiles") ?? [])[0];
  profile.name = "Jarvis Cole-Whitman";
  answer = [{ tag: "User", lines: [2], title: "Send the signed disclosures" }];
  const { tasks } = await read("email", lines);
  // The stored line still says Jarvis Cole. The safe side of a doubt is a suggestion.
  assert.deepEqual(tasks.map(opened), [SUGGESTION]);
});

test("no more than six tickets open by themselves from one email, and the rest wait as suggestions", async () => {
  const body = Array.from({ length: 8 }, (_, n) => `Promise number ${n + 1}: I will send you document ${n + 1} of the closing package before the end of this week.`).join("\n\n");
  const lines = mailLines([mail({ from: USER, body })], [], book, TZ);
  assert.equal(lines.length, 9);
  answer = lines.slice(1).map((_, n) => ({ tag: "User", lines: [n + 2], title: `Send document ${n + 1}` }));
  const { tasks } = await read("email", lines);
  assert.equal(tasks.filter((t) => t.status === "received" && t.requested_via === "auto").length, 6);
  assert.equal(tasks.filter((t) => t.status === "suggested").length, 2);
});

test("hm-5: a read that can still be running is not started a second time", async () => {
  const id = randomUUID();
  const row: Row = { id, project_id: CARD_ID, agent_id: USER_ID, title: "Call", event_type: "call", source: "text_upload", occurred_at: "2026-12-20T18:00:00.000Z", status: "extracting", status_changed_at: new Date(Date.now() - 5 * 60000).toISOString(), raw_text: "Dana: Hello", stt_id: null };
  tables.get("events")?.push(row);
  await advanceEventById(id);
  assert.deepEqual([row.status, prompts.length], ["extracting", 0]);
  row.status_changed_at = new Date(Date.now() - 6.1 * 60000).toISOString();
  await advanceEventById(id);
  assert.deepEqual([row.status, prompts.length], ["ready", 1]);
});

test("hm-3: a recording without sound asks for another copy, and any other trouble does not", async () => {
  const after = async (answer: object) => {
    heard = answer;
    const id = randomUUID();
    const row: Row = { id, project_id: CARD_ID, agent_id: USER_ID, title: "Call", event_type: "call", source: "audio_upload", occurred_at: "2026-12-20T18:00:00.000Z", status: "processing", status_changed_at: new Date().toISOString(), audio_path: "a/b.wav", stt_id: "job1" };
    tables.get("events")?.push(row);
    await advanceEventById(id);
    return [row.status, row.error];
  };
  const ANOTHER = ["failed", "There is no speech in this recording. Ask for another copy."];
  assert.deepEqual(await after({ status: "error", error: "Transcoding failed. File does not appear to contain audio. File type is text/plain (ASCII text)." }), ANOTHER);
  assert.deepEqual(await after({ status: "error", error: "language_detection cannot be performed on files with no spoken audio." }), ANOTHER);
  assert.deepEqual(await after({ status: "completed", utterances: [], text: "" }), ANOTHER);
  assert.deepEqual(await after({ status: "error", error: "Internal server error." }), ["failed", "We could not read this conversation."]);
});
