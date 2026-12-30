import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { compose } from "@/components/va/checkinWords";
import { NO_CLIENT, OWN_CARD, bySpoken, clientOf, clientSaid, clientsOnly } from "@/lib/ownCard";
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
  const hit = (row: Row) => [...url.searchParams].every(([key, want]) => ["select", "order", "limit", "offset"].includes(key) || (want.startsWith("in.(") ? want.slice(4, -1).split(",").includes(String(row[key])) : String(row[key]) === want.slice(3)));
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

test("R90: the client spoken to last stands first, one without a conversation at the day it was added", () => {
  const card = (client_name: string, last_activity: string | null, created_at: string) => ({ client_name, last_activity, created_at });
  const cards = [card("Old talk", "2026-12-01T10:00:00Z", "2026-11-01T00:00:00Z"), card("New, no talk", null, "2026-12-20T00:00:00Z"), card("Last talk", "2026-12-22T10:00:00Z", "2026-10-01T00:00:00Z"), card("Old, no talk", null, "2026-10-01T00:00:00Z")];
  assert.deepEqual(cards.sort(bySpoken).map((c) => c.client_name), ["Last talk", "New, no talk", "Old talk", "Old, no talk"]);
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
      // The answer for c is lost once: the server has it, and answers with it the next time.
      if (args.name === "c.pdf" && added.includes("c.pdf")) return;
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

/* ---------- somebody has seen it, and an hour ---------- */

const { hourChanged, hourSaid, withHour } = await import("@/lib/server/hour");
const { firstOpened } = await import("@/lib/server/opened");
const { NEEDED_BY, dayKinds, daysSet, actsIn } = await import("@/lib/server/needed");
const { dayGone, notStarted, notStartedBack, whatComes, withBack } = await import("@/lib/client/back");
const { hourOf } = await import("@/lib/client/format");

test("an hour is kept as a sentence writes it, and the field reads it back", () => {
  for (const [field, words] of [["15:00", "3 PM"], ["09:30", "9:30 AM"], ["12:00", "noon"], ["12:15", "12:15 PM"], ["00:00", "12 AM"], ["00:05", "12:05 AM"]]) {
    assert.equal(hourSaid(field), words);
    assert.equal(hourOf(words), field);
  }
  assert.deepEqual([hourSaid(""), hourSaid(null), hourSaid("25:00"), hourSaid("3 PM"), hourSaid(3)], [null, null, undefined, undefined, undefined]);
  assert.equal(withHour("Wren set the day to Friday, December 25.", "3 PM"), "Wren set the day to Friday, December 25 at 3 PM.");
  assert.equal(withHour("Wren removed the day.", undefined), "Wren removed the day.");
  assert.deepEqual([hourChanged("Wren Hill", "3 PM"), hourChanged("Wren Hill", null)], ["Wren set the hour to 3 PM.", "Wren removed the hour."]);
});

test("the hour goes with the day it was given to", async () => {
  const log = (at: number, detail: Row) => ({ object_id: "t", actor_id: "u", action: NEEDED_BY, at: `2026-12-2${at}T10:00:00Z`, detail });
  const time = async (...rows: Row[]) => {
    // The newest first, as the database answers it.
    tables.set("audit_log", [...rows].reverse());
    const days = await daysSet(["t"], fail);
    return (await dayKinds([{ id: "t", origin_fact_id: null }], new Map([["t", { day: days.get("t") ?? null }]]), fail)).get("t") ?? null;
  };
  const first = log(1, { needed_by: "2026-12-28", before: null, needed_time: "3 PM" });
  assert.deepEqual(await time(first), { day_kind: "by", day_time: "3 PM" });
  assert.deepEqual(await time(log(1, { needed_by: "2026-12-28", before: null })), { day_kind: "by", day_time: null });
  // Another day without an hour, another hour, and no day at all.
  assert.deepEqual(await time(first, log(2, { needed_by: "2026-12-29", before: "2026-12-28" })), { day_kind: "by", day_time: null });
  const hour = log(2, { needed_by: "2026-12-28", before: "2026-12-28", needed_time: "5 PM", hour_only: true });
  assert.deepEqual(await time(first, hour), { day_kind: "by", day_time: "5 PM" });
  assert.equal(await time(first, log(2, { needed_by: null, before: "2026-12-28" })), null);
  // A new hour is no new day, so no line of the ticket says that the day was set again.
  assert.deepEqual(actsIn([first, hour] as never, {}).acts.map((a) => a.day), ["2026-12-28"]);
});

test("the first VA who opened a ticket is named, never an admin", async () => {
  const row = (object_id: string, actor_id: string, role: string, at: string) => ({ action: "va.opened", object_type: "task", object_id, actor_id, at, "detail->>role": role });
  tables.set("audit_log", [row("t", "boss", "admin", "2026-12-25T08:00:00Z"), row("t", "tess", "va", "2026-12-25T09:00:00Z"), row("t", "toby", "va", "2026-12-25T10:00:00Z"), row("x", "boss", "admin", "2026-12-25T08:00:00Z")]);
  assert.deepEqual([...(await firstOpened(["t", "x"], fail))], [["t", { at: "2026-12-25T09:00:00Z", by: "tess" }]]);
  assert.deepEqual([notStarted({ seen_by: "Tess" }), notStarted({})], ["Tess has seen it", "Not started yet"]);
});

test("a promise for a day before her assistant is back says when that is", () => {
  const now = new Date("2026-12-25T17:00:00Z");
  const t = { status: "received" as const, eta: null, promised: "2026-12-26", day_kind: "by" as const, is_request: false };
  const line = (over: Partial<Parameters<typeof withBack>[1]> = {}, who: string | null = "Toby") => withBack("Promised for Sat, Dec 26 at noon", { ...t, ...over }, who, "America/Los_Angeles", now);
  const alone = "Promised for Sat, Dec 26 at noon";
  assert.equal(line(), `${alone}. Toby is back Monday.`);
  assert.equal(line({ status: "in_progress" }), `${alone}. Toby is back Monday.`);
  // A time was given, or it was given for another day.
  assert.equal(line({ eta: "2026-12-26T18:00:00Z" }), alone);
  assert.equal(line({ eta: "2026-12-24T18:00:00Z", eta_older: true }), `${alone}. Toby is back Monday.`);
  // He is there on that day, the day has passed, she asked for it herself, it waits for her, or there is no assistant.
  for (const over of [{ promised: "2026-12-28" }, { promised: "2026-12-24" }, { is_request: true }, { status: "waiting" as const }]) assert.equal(line(over), alone);
  assert.equal(line({}, null), alone);
  // Seen, and still without a time. That he is away comes first.
  assert.equal(line({ is_request: true, seen_by: "Tess" }), `${alone}. Tess has seen it.`);
  assert.equal(line({ seen_by: "Tess" }), `${alone}. Toby is back Monday.`);
  assert.equal(line({ is_request: true, seen_by: "Tess", eta: "2026-12-26T18:00:00Z" }), alone);
});

test("uc2j-3, ud2j-4: a request nobody has started says when the assistant is back and what comes next", () => {
  const saturday = new Date("2026-12-27T02:00:00Z");
  const say = (now: Date, seen_by?: string, who: string | null = "Toby") => notStartedBack({ seen_by }, who, "America/Los_Angeles", now);
  assert.equal(say(saturday), "Not started yet. Toby is back Monday.");
  // On a working day he is there, whoever has seen it is not away, and without an assistant nobody comes back.
  assert.equal(say(new Date("2026-12-22T20:00:00Z")), "Not started yet");
  assert.equal(say(saturday, "Toby"), "Toby has seen it");
  assert.equal(say(saturday, undefined, null), "Not started yet");
  const t = { status: "received" as const, eta: null, maybe_dropped: null, requested_via: "in_app" };
  const next = (over: Partial<Parameters<typeof whatComes>[0]> = {}, who: string | null = "Toby") => whatComes({ ...t, ...over } as Parameters<typeof whatComes>[0], who);
  assert.equal(next(), "Toby will give you a time and send the finished work here.");
  for (const over of [{ status: "in_progress" }, { status: "suggested" }, { status: "delivered" }, { eta: "2026-12-28T20:00:00Z" }, { maybe_dropped: "Call" }, { requested_via: "several" }]) assert.equal(next(over as never), null);
  assert.equal(next({}, null), null);
});

test("hd2-5: an hour of today that has passed is no day to need something by", () => {
  const now = "2026-12-26T21:24";
  assert.equal(dayGone("2026-12-26", "08:00", now), "That hour has passed. Choose another one.");
  assert.equal(dayGone("2026-12-25", "22:00", now), "That day has passed. Choose another one.");
  // Later today, this very minute, today without an hour, an early hour of another day, and no day.
  for (const [day, hour] of [["2026-12-26", "22:00"], ["2026-12-26", "21:24"], ["2026-12-26", ""], ["2026-12-27", "08:00"], ["", ""]]) assert.equal(dayGone(day, hour, now), null);
});

/* ---------- one note about several clients ---------- */

const { noDraft, severalWords } = await import("@/lib/several");

test("notes about several clients stay whole, in the details or as a file", () => {
  assert.deepEqual(severalWords(" Nora wants an estimate. ", null), { details: "Nora wants an estimate.", file: null });
  assert.deepEqual(severalWords("Nora wants an estimate.", "From Thursday, December 24."), { details: "From Thursday, December 24.\n\nNora wants an estimate.", file: null });
  assert.deepEqual(severalWords("", null), { details: null, file: null });
  assert.equal(severalWords("a".repeat(2000), null).file, null);
  assert.deepEqual(severalWords("a".repeat(2001), null), { details: null, file: "a".repeat(2001) });
  // The line about the day counts too.
  assert.deepEqual(severalWords("a".repeat(1990), "From Thursday, December 24."), { details: "From Thursday, December 24.", file: "a".repeat(1990) });
});

test("no first draft is written for them", () => {
  assert.deepEqual(["several", "watch", "in_app", "auto", "text", null].map(noDraft), [true, true, false, false, false, false]);
});

test("c20: how a request was finished last, and what the check-in asks when there was no file", async () => {
  const { doneWithout, finishedLine, partsPut } = await import("@/lib/several");
  const line = (body: string, sender_role = "system") => ({ body, sender_role });
  assert.equal(doneWithout([line("Toby reopened this request.")]), null);
  assert.equal(doneWithout([line(partsPut("Toby")), line("Thank you", "agent")]), "parts");
  assert.equal(doneWithout([line(finishedLine("Toby")), line("Toby Desk delivered the work.")]), null);
  assert.equal(doneWithout([line("Toby Desk delivered 2 items."), line(finishedLine("Toby"))]), "words");
  // What a person writes is no line of the product.
  assert.equal(doneWithout([line("Toby finished this request.", "agent")]), null);
  assert.equal(askAboutWork(null, [], "I am away from Dec 28 to Jan 4"), '"I am away from Dec 28 to Jan 4" is done. Did you see it in Notique?');
  assert.equal(askAboutWork("", [], "Homes"), "The work I sent you for your client is in Notique. Did it work for you?");
});
