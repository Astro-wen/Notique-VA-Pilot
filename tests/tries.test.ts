import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import type { Profile } from "@/lib/types";

// What is sent a second time because the first answer was lost. The real handlers run against a database held in memory:
// every request the Supabase client sends is answered here, and the address below can never resolve.
type Row = Record<string, unknown>;
const BASE = "http://database.invalid";
const tables = new Map<string, Row[]>();
const rows = (table: string) => tables.get(table) ?? tables.set(table, []).get(table)!;
/** Runs once before the next insert into this table, to play the first try that is still on its way. */
let meanwhile: { table: string; run: () => void } | null = null;
/** What was deleted from storage. */
let removed: string[] = [];

const answer = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function holds(row: Row, key: string, want: string): boolean {
  if (key === "or") return want.slice(1, -1).split(",").some((part) => holds(row, part.slice(0, part.indexOf(".")), part.slice(part.indexOf(".") + 1)));
  const has = row[key] === undefined || row[key] === null ? null : String(row[key]);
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
  if (method === "POST") {
    if (meanwhile?.table === table) {
      const { run } = meanwhile;
      meanwhile = null;
      run();
    }
    const row: Row = { id: randomUUID(), created_at: new Date().toISOString(), ...(JSON.parse(String(init?.body)) as Row) };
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
