import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { compose } from "@/components/va/checkinWords";
import { NO_CLIENT, OWN_CARD, clientOf, clientSaid, clientsOnly } from "@/lib/ownCard";
import type { CheckinRows } from "@/lib/server/checkin";
import type { WorklistInput } from "@/lib/server/worklist";

// What a User asks for: without a client, with files, seen by her assistant, with an hour. No network: every request the
// Supabase client sends is answered from memory, and the address below can never resolve.
type Row = Record<string, unknown>;
const BASE = "http://database.invalid";
const tables = new Map<string, Row[]>();
/** Runs once before the next insert, to play what somebody else does at that moment. */
let meanwhile: (() => void) | null = null;
let broken = false;

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

async function standIn(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  assert.equal(url.origin, BASE);
  const rows = tables.get(url.pathname.slice("/rest/v1/".length)) ?? [];
  const method = init?.method ?? "GET";
  if (broken) return answer(500, { code: "XX000", message: "down", details: null, hint: null });
  const hit = (row: Row) => [...url.searchParams].every(([key, want]) => key === "select" || key === "order" || (want.startsWith("in.(") ? want.slice(4, -1).split(",").includes(String(row[key])) : String(row[key]) === want.slice(3)));
  if (method === "HEAD") return answer(200, null, { "content-range": `*/${rows.filter(hit).length}` });
  if (method === "POST") {
    meanwhile?.();
    meanwhile = null;
    const row: Row = { id: randomUUID(), ...(JSON.parse(String(init?.body)) as Row) };
    if (row.is_own && rows.some((r) => r.is_own && r.agent_id === row.agent_id)) return answer(409, { code: "23505", message: "duplicate key value violates unique constraint", details: null, hint: null });
    rows.push(row);
    return answer(201, row);
  }
  return answer(200, rows.filter(hit));
}

process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = standIn as typeof fetch;
// Read only now: the address is taken when these are loaded.
const { askAboutWork, checkinItems } = await import("@/lib/server/checkin");
const { accountHolds, ownCard } = await import("@/lib/server/ownCard");
const { buildWorklist } = await import("@/lib/server/worklist");
const fail = (error: unknown) => new Error(`failed: ${(error as { message?: string } | null)?.message ?? "no answer"}`);

beforeEach(() => {
  tables.clear();
  tables.set("projects", []);
  tables.set("tasks", []);
  meanwhile = null;
  broken = false;
});

/* ---------- a request about no client ---------- */

test("the card for requests about no client is made once and then found", async () => {
  const first = await ownCard("u1", "u1", fail);
  assert.deepEqual([first.client_name, first.is_own, first.agent_id], [OWN_CARD, true, "u1"]);
  assert.equal((await ownCard("u1", "va1", fail)).id, first.id);
  assert.notEqual((await ownCard("u2", "va1", fail)).id, first.id);
  assert.equal(tables.get("projects")?.length, 2);
});

test("two requests at the same moment end on one card", async () => {
  meanwhile = () => tables.get("projects")?.push({ id: "theirs", agent_id: "u1", client_name: OWN_CARD, is_own: true });
  assert.equal((await ownCard("u1", "u1", fail)).id, "theirs");
  assert.equal(tables.get("projects")?.length, 1);
});

test("a card that cannot be read is a failure and never a second card", async () => {
  broken = true;
  await assert.rejects(ownCard("u1", "u1", fail), /failed: down/);
  await assert.rejects(accountHolds("u1", fail), /failed: down/);
});

test("an empty card of her own does not hold an account, and a request on it does", async () => {
  await ownCard("u1", "u1", fail);
  assert.deepEqual(await accountHolds("u1", fail), { clients: 0, requests: 0 });
  tables.get("tasks")?.push({ id: "t", agent_id: "u1" });
  assert.deepEqual(await accountHolds("u1", fail), { clients: 0, requests: 1 });
  tables.get("projects")?.push({ id: "p", agent_id: "u1", is_own: false });
  assert.deepEqual(await accountHolds("u1", fail), { clients: 1, requests: 1 });
});

test("no list and no sentence takes the card for a client", () => {
  const cards = [{ client_name: "Nora Blake", is_own: false }, { client_name: OWN_CARD, is_own: true }, { client_name: "Old card" }];
  assert.deepEqual(clientsOnly(cards).map((c) => c.client_name), ["Nora Blake", "Old card"]);
  assert.deepEqual(cards.map(clientOf), ["Nora Blake", NO_CLIENT, "Old card"]);
  assert.deepEqual(cards.map(clientSaid), ["Nora Blake", "", "Old card"]);
  assert.equal(clientOf(undefined), "");
});

const NOW = new Date("2026-12-23T20:00:00Z");

test("on Today the ticket stands with No client, and the card is never a quiet client", () => {
  const made = "2026-12-01T00:00:00Z";
  const input: WorklistInput = {
    users: [{ id: "u", name: "Wren Hill", timezone: "UTC" }],
    clients: [{ id: "own", agent_id: "u", client_name: OWN_CARD, created_at: made, archived_at: null, is_own: true }, { id: "c", agent_id: "u", client_name: "Nora Blake", created_at: made, archived_at: null }],
    tickets: [], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [],
  };
  const rows = (over: Partial<WorklistInput>) => buildWorklist({ ...input, ...over }, NOW).groups.flatMap((g) => g.items.map((i) => [g.key, i.title, i.client]));
  assert.deepEqual(rows({}), [["quiet", "Nora Blake", "Nora Blake"]]);
  const ticket = { id: "t", number: 1, project_id: "own", agent_id: "u", title: "Make a flyer", status: "received", eta: null, created_at: "2026-12-23T10:00:00Z", assigned_at: null, promised: null };
  assert.deepEqual(rows({ tickets: [ticket] }), [["eta", "Make a flyer", NO_CLIENT], ["quiet", "Nora Blake", "Nora Blake"]]);
});

test("the check-in names no client where there is none", () => {
  const task = { project_id: "own", agent_id: "u", agent_feedback: null, created_at: "2026-12-20T10:00:00Z", assigned_at: "2026-12-20T10:00:00Z" };
  const rows: CheckinRows = {
    tasks: [{ ...task, id: "a", title: "Find painters", status: "waiting", delivered_at: null }, { ...task, id: "b", title: "Make a flyer", status: "delivered", delivered_at: "2026-12-21T10:00:00Z" }],
    notes: [],
    projects: [{ id: "own", client_name: OWN_CARD, is_own: true }],
  };
  const items = checkinItems(rows, "u", NOW, "UTC");
  assert.deepEqual(items.map((i) => [i.project_name, i.no_client]), [[NO_CLIENT, true], [NO_CLIENT, true]]);
  assert.equal(compose(items, "Wren", "Toby"), "Hi Wren, it's Toby.\n1. I need your answer: Find painters.\n2. The work I sent you is in Notique. Did it work for you?");
  assert.equal(askAboutWork(null, [{ name: "Flyer.pdf", kind: "deliverable", status: "delivered", created_at: "2026-12-21T10:00:00Z" }]), '"Flyer" is ready in Notique. Did it work for you?');
  assert.equal(askAboutWork("", []), "The work I sent you for your client is in Notique. Did it work for you?");
});

/* ---------- a photo or file with a new request ---------- */

const { MOST_FILES, addToRequest, notThrough, withChosen } = await import("@/lib/client/requestFiles");
const file = (name: string, size = 10) => ({ name, size, type: "" }) as File;
const TASK = { id: "t", project_id: "p" };

test("only what can go is taken, ten at most, and the rest is said", () => {
  const big = file("tour.mp4", 60 * 1024 * 1024);
  assert.deepEqual(withChosen([], [file("a.pdf"), big], "Toby"), { files: [file("a.pdf")], problem: '"tour.mp4" is too big. Ask Toby how to send it.' });
  assert.equal(withChosen([], [file("a.pdf", 0)], "Toby").problem, '"a.pdf" is empty. Choose another one.');
  const many = Array.from({ length: 12 }, (_, i) => file(`${i}.jpg`));
  assert.equal(withChosen([], many.slice(0, MOST_FILES), null).problem, null);
  const over = withChosen(many.slice(0, 9), many.slice(9), null);
  assert.deepEqual([over.files.length, over.problem], [10, "Up to 10 files. Add the rest on the request."]);
});

test("trying again sends only what is missing, and never a file twice", async () => {
  const [a, b, c] = [file("a.pdf"), file("b.pdf"), file("c.pdf")];
  const [uploads, added]: [string[], string[]] = [[], []];
  let down = true;
  const use = {
    uploadFile: async (_: string, f: File) => {
      uploads.push(f.name);
      if (down && f === b) throw new Error("offline");
      return { path: `x/${f.name}`, name: f.name, size: f.size, mime: "" };
    },
    rpc: async (_: string, args: Record<string, unknown>) => {
      // The answer for c is lost once: the server has it, and says so the next time.
      if (args.name === "c.pdf" && added.includes("c.pdf")) throw new Error("That file is already here.");
      added.push(String(args.name));
      if (args.name === "c.pdf") throw new Error("offline");
    },
  };
  const sent = new Map();
  const first = await addToRequest(TASK, [a, b, c], sent, undefined, use);
  assert.deepEqual(first.map((m) => m.file.name), ["b.pdf", "c.pdf"]);
  down = false;
  assert.deepEqual(await addToRequest(TASK, [a, b, c], sent, undefined, use), []);
  assert.deepEqual([uploads, added], [["a.pdf", "b.pdf", "c.pdf", "b.pdf"], ["a.pdf", "c.pdf", "b.pdf"]]);
});

test("the form says that the request went and which file did not", () => {
  const miss = (name: string, status = 500) => ({ file: file(name), error: { status } });
  assert.equal(notThrough([miss("report.pdf")], "Toby"), 'Your request was sent. "report.pdf" did not go through.');
  assert.equal(notThrough([miss("a.pdf"), miss("b.pdf")], "Toby"), "Your request was sent. 2 files did not go through.");
  assert.equal(notThrough([miss("a.pdf"), miss("tour.mp4", 413)], "Toby"), 'Your request was sent. "tour.mp4" is too big. Ask Toby how to send it.');
});
