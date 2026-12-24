import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import type { ServerKit } from "@/lib/server/kit";
import type { ClientContact, Profile, Project } from "@/lib/types";

// No network and no database. The module reads and writes through the Supabase client, and here every
// request it sends is answered from memory the way PostgREST answers. The address below can never resolve,
// so a request that slipped past the stand in would fail instead of reaching a real server.
const BASE = "http://database.invalid";

type Row = Record<string, unknown>;

/** The tables, held in memory. A table that is not here answers like one the migration has not created. */
const tables = new Map<string, Row[]>();
/** Every request the module sent, in order. */
let requests: { method: string; table: string; body: Row | null }[] = [];
/** Writes that fail with an error that is not the unique key, as "METHOD table". */
const broken = new Set<string>();
/** Runs once, just before the next insert into client_contacts, to play someone else's change. */
let beforeInsert: (() => void) | null = null;
/** What the stand in could not answer. The Supabase client swallows a throw from fetch, so these are checked after each test. */
let problems: string[] = [];
let clock = 0;

function stamp(): string {
  return new Date(Date.UTC(2026, 11, 23, 12, 0, 0) + clock++ * 1000).toISOString();
}

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function refuse(problem: string): Response {
  problems.push(problem);
  return answer(400, { code: "PGRST100", details: null, hint: null, message: problem });
}

async function standIn(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== BASE || !url.pathname.startsWith("/rest/v1/")) return refuse(`unexpected address ${url.origin}${url.pathname}`);
  const table = url.pathname.slice("/rest/v1/".length);
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers);
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : null;
  requests.push({ method, table, body });

  if (method === "POST" && table === "client_contacts" && beforeInsert) {
    const play = beforeInsert;
    beforeInsert = null;
    play();
  }
  const rows = tables.get(table);
  if (!rows) return answer(404, { code: "PGRST205", details: null, hint: null, message: `Could not find the table 'public.${table}' in the schema cache` });
  if (broken.has(`${method} ${table}`)) return answer(400, { code: "23514", details: null, hint: null, message: "new row violates a check constraint" });

  const filters: [string, string][] = [];
  for (const [key, condition] of url.searchParams) {
    if (key === "select" || key === "order" || key === "columns") continue;
    if (!condition.startsWith("eq.")) return refuse(`unknown filter ${key}=${condition}`);
    filters.push([key, condition.slice(3)]);
  }
  const hit = (row: Row) => filters.every(([column, wanted]) => String(row[column]) === wanted);

  let out: Row[];
  if (method === "GET") {
    out = rows.filter(hit);
  } else if (method === "POST") {
    const row: Row = { id: randomUUID(), created_at: stamp(), ...body };
    // The unique key of the migration: one address or number belongs to one card per user.
    if (table === "client_contacts" && rows.some((r) => r.agent_id === row.agent_id && r.kind === row.kind && r.value === row.value)) {
      return answer(409, { code: "23505", details: null, hint: null, message: 'duplicate key value violates unique constraint "client_contacts_one_project_per_value"' });
    }
    rows.push(row);
    out = [row];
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
    out = [...out].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (direction === "desc" ? -1 : 1));
  }
  if (method !== "GET" && !(headers.get("prefer") ?? "").includes("return=representation")) {
    return new Response(null, { status: method === "POST" ? 201 : 204 });
  }
  const columns = (url.searchParams.get("select") ?? "*").split(",");
  const shown = columns[0] === "*" ? out : out.map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null])));
  const status = method === "POST" ? 201 : 200;
  if ((headers.get("accept") ?? "").includes("vnd.pgrst.object+json")) {
    if (shown.length !== 1) return answer(406, { code: "PGRST116", details: null, hint: null, message: "JSON object requested, multiple (or no) rows returned" });
    return answer(status, shown[0]);
  }
  return answer(status, shown);
}

// Set before the module loads, because lib/config reads the address once, when it is first imported.
process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = standIn;
const { MAX_CONTACTS_PER_PROJECT, addContact, contactHandlers, notSetUp, projectContacts } = await import("@/lib/server/contacts");

class FakeRpcError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function person(name: string, email: string, role: Profile["role"]): Profile {
  return { id: randomUUID(), email, name, role, company: null, timezone: "America/Los_Angeles", onboarded_at: null, created_at: "2026-12-01T00:00:00.000Z" };
}

function card(owner: Profile, clientName: string, archivedAt: string | null = null): Project {
  return { id: randomUUID(), agent_id: owner.id, client_name: clientName, deal_type: "buyer", area: null, budget: null, created_at: "2026-12-01T00:00:00.000Z", archived_at: archivedAt };
}

// The profile address is written in mixed case on purpose: it must still be recognised as the user's own.
const USER = person("Jarvis Cole", "Jarvis.Cole@Cole-Realty.example", "agent");
const VA = person("Mina Park", "mina.park@notique-test.example", "va");
const DANA = card(USER, "Dana Whitfield");
const MERCER = card(USER, "Evan and Natalie Mercer");
const ELLIS = card(USER, "Margaret Ellis", "2026-12-10T00:00:00.000Z");

const DANA_EMAIL = "dana.whitfield@fernmail.example";
const DANA_PHONE = "+13105550123";

let audits: { actor: string | null; action: string; type: string; id: string; detail: unknown }[] = [];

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
  async assertAgentAccess() {},
  async loadProject(_p, projectId) {
    const found = [DANA, MERCER, ELLIS].find((c) => c.id === projectId);
    if (!found) throw new FakeRpcError("Project not found.", 404);
    return found;
  },
  async audit(p, action, type, id, detail) {
    audits.push({ actor: p?.id ?? null, action, type, id, detail: detail ?? null });
  },
  async insertLines() {},
  async runExtraction() {},
  async failEvent() {},
  background() {},
};

function contactRows(): Row[] {
  return tables.get("client_contacts") ?? [];
}

/** Puts a contact straight into the table, as if it had been saved earlier. */
function seed(project: Project, kind: "email" | "phone", value: string, who: string | null = null): Row {
  const row: Row = { id: randomUUID(), project_id: project.id, agent_id: project.agent_id, kind, value, person: who, created_by: USER.id, created_at: stamp() };
  contactRows().push(row);
  return row;
}

function sent(method: string, table: string): number {
  return requests.filter((r) => r.method === method && r.table === table).length;
}

async function refused(work: Promise<unknown>, status: number, message: string): Promise<void> {
  await assert.rejects(work, (err: unknown) => {
    assert.ok(err instanceof FakeRpcError, `expected a refusal, got ${String(err)}`);
    assert.equal(err.message, message);
    assert.equal(err.status, status);
    return true;
  });
}

beforeEach(() => {
  tables.clear();
  tables.set("profiles", [{ ...USER }, { ...VA }]);
  tables.set("projects", [{ ...DANA }, { ...MERCER }, { ...ELLIS }]);
  tables.set("client_contacts", []);
  tables.set("mailboxes", []);
  broken.clear();
  beforeInsert = null;
  requests = [];
  problems = [];
  audits = [];
});

afterEach(() => {
  assert.deepEqual(problems, []);
});

test("a card holds at most 12 contacts", () => {
  assert.equal(MAX_CONTACTS_PER_PROJECT, 12);
});

test("notSetUp is a 503 with the sentence shown to the person", () => {
  const err = notSetUp(kit);
  assert.ok(err instanceof FakeRpcError);
  assert.equal(err.status, 503);
  assert.equal(err.message, "Email and client contacts are not set up yet. Ask your admin to run the client contacts and email migration in Supabase.");
});

test("a wrong kind, a bad address and a bad number are refused before the database is asked", async () => {
  await refused(addContact(kit, VA, DANA, { kind: "fax", value: DANA_EMAIL }), 400, "Choose email or phone.");
  await refused(addContact(kit, VA, DANA, { kind: undefined, value: DANA_EMAIL }), 400, "Choose email or phone.");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "dana@fernmail" }), 400, '"dana@fernmail" is not a full email address.');
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "310 555 0123" }), 400, '"310 555 0123" is not a full email address.');
  await refused(addContact(kit, VA, DANA, { kind: "phone", value: "555 0123" }), 400, '"555 0123" is not a full phone number. Include the area code.');
  await refused(addContact(kit, VA, DANA, { kind: "phone", value: 3105550123 }), 400, '"" is not a full phone number. Include the area code.');
  // What is quoted back is one line and at most 80 characters, whatever was sent.
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "not an\naddress" }), 400, '"not an address" is not a full email address.');
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "x".repeat(300) }), 400, `"${"x".repeat(80)}" is not a full email address.`);
  assert.equal(requests.length, 0);
  assert.deepEqual(audits, []);
});

test("an address is saved in lower case with the name of the person", async () => {
  const saved = await addContact(kit, VA, DANA, { kind: "email", value: "  Dana.Whitfield@FernMail.example ", person: "  Dana \n Whitfield " });
  assert.deepEqual(Object.keys(saved).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
  assert.equal(saved.kind, "email");
  assert.equal(saved.value, DANA_EMAIL);
  assert.equal(saved.person, "Dana Whitfield");
  assert.equal(saved.project_id, DANA.id);

  const rows = contactRows();
  assert.equal(rows.length, 1);
  // The row belongs to the card's user and remembers who added it.
  assert.equal(rows[0].agent_id, USER.id);
  assert.equal(rows[0].created_by, VA.id);
  // The audit log holds the kind and never the address.
  assert.deepEqual(audits, [{ actor: VA.id, action: "project.contact.add", type: "project", id: DANA.id, detail: { kind: "email" } }]);
});

test("a phone number is saved with its country code", async () => {
  const saved = await addContact(kit, USER, DANA, { kind: "phone", value: "(310) 555-0123", person: "   " });
  assert.equal(saved.value, DANA_PHONE);
  assert.equal(saved.person, null);
  assert.deepEqual(audits, [{ actor: USER.id, action: "project.contact.add", type: "project", id: DANA.id, detail: { kind: "phone" } }]);
  // A phone number is never compared with the user's own addresses.
  assert.equal(sent("GET", "profiles"), 0);
  assert.equal(sent("GET", "mailboxes"), 0);
});

test("the same value twice on one card is refused, or handed back when the caller allows it", async () => {
  const first = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL, person: "Dana Whitfield" });
  await addContact(kit, VA, DANA, { kind: "phone", value: "310 555 0123" });
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "DANA.WHITFIELD@fernmail.example" }), 400, `${DANA_EMAIL} is already on this project.`);
  // A sentence shows a phone number the way the screens do, not the way it is stored.
  await refused(addContact(kit, VA, DANA, { kind: "phone", value: "1 310 555 0123" }), 400, "310 555 0123 is already on this project.");

  const again = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL, person: "Someone Else" }, { allowExisting: true });
  assert.deepEqual(again, first);
  assert.equal(contactRows().length, 2);
  assert.equal(sent("POST", "client_contacts"), 2);
  assert.equal(audits.length, 2);
});

test("the thirteenth contact is refused", async () => {
  for (let i = 0; i < MAX_CONTACTS_PER_PROJECT; i++) seed(DANA, "email", `person${i}@fernmail.example`);
  await refused(addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }), 400, "A project can hold up to 12 contacts.");
  await refused(addContact(kit, VA, DANA, { kind: "phone", value: "310 555 0123" }), 400, "A project can hold up to 12 contacts.");
  assert.equal(sent("POST", "client_contacts"), 0);
  // A full card still answers for a value it already holds.
  const held = await addContact(kit, VA, DANA, { kind: "email", value: "person3@fernmail.example" }, { allowExisting: true });
  assert.equal(held.value, "person3@fernmail.example");
  // Another card is not full.
  assert.equal((await addContact(kit, VA, MERCER, { kind: "email", value: DANA_EMAIL })).project_id, MERCER.id);
});

test("the user's own address is refused, with a sentence that reads right for both roles", async () => {
  const own = "jarvis.cole@cole-realty.example";
  await refused(addContact(kit, USER, DANA, { kind: "email", value: own }), 400, "That is your own address. Add the client's address.");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "JARVIS.COLE@COLE-REALTY.EXAMPLE" }), 400, "That is Jarvis's own address. Add the client's address.");

  // The connected mailbox can have another address than the profile. Both are the user's own.
  tables.set("mailboxes", [{ agent_id: USER.id, address: "jarvis@practice-mail.example" }]);
  await refused(addContact(kit, USER, DANA, { kind: "email", value: "jarvis@practice-mail.example" }), 400, "That is your own address. Add the client's address.");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "jarvis@practice-mail.example" }), 400, "That is Jarvis's own address. Add the client's address.");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: own }), 400, "That is Jarvis's own address. Add the client's address.");

  assert.equal(sent("POST", "client_contacts"), 0);
  assert.deepEqual(audits, []);
});

test("a mailbox table that cannot be read does not stop a contact from being saved", async () => {
  tables.delete("mailboxes");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: USER.email }), 400, "That is Jarvis's own address. Add the client's address.");
  const saved = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL });
  assert.equal(saved.value, DANA_EMAIL);
});

test("a value on another card of the same user is refused with that client's name", async () => {
  seed(DANA, "email", DANA_EMAIL);
  seed(DANA, "phone", DANA_PHONE);
  await refused(
    addContact(kit, VA, MERCER, { kind: "email", value: DANA_EMAIL }),
    400,
    "dana.whitfield@fernmail.example is already on Dana Whitfield. An address can belong to one client.",
  );
  await refused(
    addContact(kit, VA, MERCER, { kind: "phone", value: "310 555 0123" }),
    400,
    "310 555 0123 is already on Dana Whitfield. A number can belong to one client.",
  );
  // The same holds when the caller would accept a value that is already on its own card.
  await refused(
    addContact(kit, VA, MERCER, { kind: "email", value: DANA_EMAIL }, { allowExisting: true }),
    400,
    "dana.whitfield@fernmail.example is already on Dana Whitfield. An address can belong to one client.",
  );
  assert.equal(contactRows().length, 2);
  assert.ok(contactRows().every((r) => r.project_id === DANA.id));
  assert.deepEqual(audits, []);
});

test("a value on an archived card moves to the card it is added to", async () => {
  const old = seed(ELLIS, "email", "margaret.ellis@fernmail.example", "M. Ellis");
  const moved = await addContact(kit, VA, DANA, { kind: "email", value: "margaret.ellis@fernmail.example", person: "Margaret Ellis" });
  assert.equal(moved.id, old.id);
  assert.equal(moved.project_id, DANA.id);
  assert.equal(moved.person, "Margaret Ellis");

  const rows = contactRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].project_id, DANA.id);
  assert.equal(rows[0].created_by, VA.id);
  assert.deepEqual(audits, [{ actor: VA.id, action: "project.contact.add", type: "project", id: DANA.id, detail: { kind: "email" } }]);
});

test("a value moved from an archived card is listed after the contacts that were on the card before it", async () => {
  const began = Date.now();
  // The archived card got its contact long ago. Dana's own address was added later.
  const old = seed(ELLIS, "email", "margaret.ellis@fernmail.example");
  old.created_at = "2026-12-01T09:00:00.000Z";
  seed(DANA, "email", DANA_EMAIL).created_at = "2026-12-10T09:00:00.000Z";

  const moved = await addContact(kit, VA, DANA, { kind: "email", value: "margaret.ellis@fernmail.example" });
  assert.equal(moved.id, old.id);
  assert.ok(Date.parse(moved.created_at) >= began, "the moved contact carries the time of the move");
  const list = (await projectContacts(DANA.id)) ?? [];
  assert.deepEqual(list.map((c) => c.value), [DANA_EMAIL, "margaret.ellis@fernmail.example"]);
});

test("a value someone else put on this card a moment ago is not saved twice", async () => {
  // The list was read before the other person's row landed, so the insert is what meets it.
  beforeInsert = () => void seed(DANA, "email", DANA_EMAIL, "Dana Whitfield");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }), 400, `${DANA_EMAIL} is already on this project.`);

  tables.set("client_contacts", []);
  beforeInsert = () => void seed(DANA, "email", DANA_EMAIL, "Dana Whitfield");
  const held = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }, { allowExisting: true });
  assert.equal(held.value, DANA_EMAIL);
  assert.equal(held.person, "Dana Whitfield");
  assert.equal(contactRows().length, 1);
  assert.deepEqual(audits, []);
});

test("a write that fails gives one plain sentence and leaves no audit entry", async () => {
  broken.add("POST client_contacts");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }), 500, "The contact could not be saved. Try again.");
  broken.clear();

  // The move from an archived card can fail too.
  seed(ELLIS, "phone", DANA_PHONE);
  broken.add("PATCH client_contacts");
  await refused(addContact(kit, VA, DANA, { kind: "phone", value: DANA_PHONE }), 500, "The contact could not be saved. Try again.");
  assert.equal(contactRows()[0].project_id, ELLIS.id);
  assert.deepEqual(audits, []);
});

test("before the migration the list is null and every change answers with the 503", async () => {
  tables.delete("client_contacts");
  tables.delete("mailboxes");
  const notYet = "Email and client contacts are not set up yet. Ask your admin to run the client contacts and email migration in Supabase.";
  assert.equal(await projectContacts(DANA.id), null);
  await refused(addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }), 503, notYet);

  const handlers = contactHandlers(kit);
  await refused(handlers.addClientContact({ profile: USER }, { project_id: DANA.id, kind: "phone", value: "310 555 0123" }), 503, notYet);
  await refused(handlers.removeClientContact({ profile: USER }, { project_id: DANA.id, contact_id: randomUUID() }), 503, notYet);
  assert.deepEqual(audits, []);
});

test("projectContacts lists emails first, then phones, each in the order they were added", async () => {
  assert.deepEqual(await projectContacts(DANA.id), []);
  seed(DANA, "phone", "+13105550123");
  seed(MERCER, "email", "evan.mercer@mercer-home.example");
  seed(DANA, "email", "second@fernmail.example");
  seed(DANA, "phone", "+13105550199");
  seed(DANA, "email", "first@fernmail.example");
  const list = (await projectContacts(DANA.id)) ?? [];
  assert.deepEqual(list.map((c) => c.value), ["second@fernmail.example", "first@fernmail.example", "+13105550123", "+13105550199"]);
  // Nothing but the six fields a browser may see.
  assert.deepEqual(Object.keys(list[0]).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
});

test("addClientContact answers with the whole list of the card", async () => {
  const handlers = contactHandlers(kit);
  assert.deepEqual(Object.keys(handlers).sort(), ["addClientContact", "removeClientContact"]);

  await handlers.addClientContact({ profile: USER }, { project_id: DANA.id, kind: "phone", value: "310 555 0123" });
  const list = (await handlers.addClientContact({ profile: VA }, { project_id: DANA.id, kind: "email", value: DANA_EMAIL, person: "Dana Whitfield" })) as ClientContact[];
  assert.deepEqual(list.map((c) => [c.kind, c.value, c.person]), [["email", DANA_EMAIL, "Dana Whitfield"], ["phone", DANA_PHONE, null]]);
  assert.deepEqual(audits.map((a) => [a.actor, a.action]), [[USER.id, "project.contact.add"], [VA.id, "project.contact.add"]]);

  // The sentences of addContact come through the handler unchanged.
  await refused(handlers.addClientContact({ profile: USER }, { project_id: DANA.id, kind: "email", value: DANA_EMAIL }), 400, `${DANA_EMAIL} is already on this project.`);
  await refused(handlers.addClientContact({ profile: USER }, { project_id: DANA.id }), 400, "Choose email or phone.");
});

test("both handlers ask who is calling and for the card before anything else", async () => {
  const handlers = contactHandlers(kit);
  await refused(handlers.addClientContact({ profile: null }, { project_id: DANA.id, kind: "email", value: DANA_EMAIL }), 401, "Please sign in again.");
  await refused(handlers.removeClientContact({ profile: null }, { project_id: DANA.id, contact_id: randomUUID() }), 401, "Please sign in again.");
  await refused(handlers.addClientContact({ profile: USER }, { project_id: randomUUID(), kind: "email", value: DANA_EMAIL }), 404, "Project not found.");
  await refused(handlers.removeClientContact({ profile: USER }, { project_id: randomUUID(), contact_id: "nonsense" }), 404, "Project not found.");
  assert.equal(requests.length, 0);
});

test("removeClientContact takes one contact off the card and answers with the rest", async () => {
  const handlers = contactHandlers(kit);
  const email = seed(DANA, "email", DANA_EMAIL);
  const phone = seed(DANA, "phone", DANA_PHONE);
  const elsewhere = seed(MERCER, "email", "evan.mercer@mercer-home.example");

  await refused(handlers.removeClientContact({ profile: VA }, { project_id: DANA.id, contact_id: "not-an-id" }), 400, "Contact not found.");
  await refused(handlers.removeClientContact({ profile: VA }, { project_id: DANA.id }), 400, "Contact not found.");
  assert.equal(sent("DELETE", "client_contacts"), 0);

  const left = (await handlers.removeClientContact({ profile: VA }, { project_id: DANA.id, contact_id: email.id })) as ClientContact[];
  assert.deepEqual(left.map((c) => c.id), [phone.id]);
  assert.deepEqual(audits, [{ actor: VA.id, action: "project.contact.remove", type: "project", id: DANA.id, detail: { kind: "email" } }]);

  // A contact that is already gone is not an error and leaves no second audit entry.
  const same = (await handlers.removeClientContact({ profile: USER }, { project_id: DANA.id, contact_id: email.id })) as ClientContact[];
  assert.deepEqual(same.map((c) => c.id), [phone.id]);
  assert.equal(audits.length, 1);

  // A contact of another card is not removed through this one.
  await handlers.removeClientContact({ profile: VA }, { project_id: DANA.id, contact_id: elsewhere.id });
  assert.deepEqual(contactRows().map((r) => r.id).sort(), [phone.id, elsewhere.id].sort());
  assert.equal(audits.length, 1);
});

test("two adds at the same moment cannot leave a card with more than 12 contacts", async () => {
  for (let i = 0; i < MAX_CONTACTS_PER_PROJECT - 1; i++) seed(DANA, "email", `person${i}@fernmail.example`);
  // Somebody else's add lands after this request read the card and before it writes: both saw eleven.
  beforeInsert = () => void seed(DANA, "phone", "+14155550199");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL, person: "Dana Whitfield" }), 400, "A project can hold up to 12 contacts.");

  // The card rests at twelve. The row this request wrote is taken back, the other person's stays.
  const onDana = contactRows().filter((c) => c.project_id === DANA.id);
  assert.equal(onDana.length, MAX_CONTACTS_PER_PROJECT);
  assert.ok(onDana.some((c) => c.value === "+14155550199"));
  assert.ok(!contactRows().some((c) => c.value === DANA_EMAIL));
  // An add that did not stay is not in the audit log.
  assert.deepEqual(audits, []);
  // The address is free again, so it can go on another card, or on this one once there is room.
  assert.equal((await addContact(kit, VA, MERCER, { kind: "email", value: DANA_EMAIL })).project_id, MERCER.id);
});

test("the twelfth contact is kept, also when it was the other add that came first", async () => {
  for (let i = 0; i < MAX_CONTACTS_PER_PROJECT - 2; i++) seed(DANA, "email", `person${i}@fernmail.example`);
  // Two adds meet on a card with ten contacts. There is room for both.
  beforeInsert = () => void seed(DANA, "phone", "+14155550199");
  const kept = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL });
  assert.equal(kept.value, DANA_EMAIL);
  assert.equal(contactRows().filter((c) => c.project_id === DANA.id).length, MAX_CONTACTS_PER_PROJECT);
  assert.deepEqual(audits.map((a) => a.action), ["project.contact.add"]);
  assert.deepEqual(Object.keys(kept).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
});

test("a value moved from an archived card goes back there when the card filled up at the same moment", async () => {
  for (let i = 0; i < MAX_CONTACTS_PER_PROJECT - 1; i++) seed(DANA, "email", `person${i}@fernmail.example`);
  const old = seed(ELLIS, "email", "margaret.ellis@fernmail.example", "M. Ellis");
  old.created_at = "2026-12-01T09:00:00.000Z";
  beforeInsert = () => void seed(DANA, "phone", "+14155550199");
  await refused(addContact(kit, VA, DANA, { kind: "email", value: "margaret.ellis@fernmail.example", person: "Margaret Ellis" }), 400, "A project can hold up to 12 contacts.");

  assert.equal(contactRows().filter((c) => c.project_id === DANA.id).length, MAX_CONTACTS_PER_PROJECT);
  // The archived card has its contact back exactly as it was.
  const back = contactRows().find((c) => c.id === old.id);
  assert.deepEqual([back?.project_id, back?.person, back?.created_by, back?.created_at], [ELLIS.id, "M. Ellis", USER.id, "2026-12-01T09:00:00.000Z"]);
  assert.deepEqual(audits, []);
});

test("a value that is handed back or moved never shows who added it", async () => {
  // Read from the table with more than a browser may see, the row must still leave the server without it.
  seed(DANA, "email", DANA_EMAIL, "Dana Whitfield");
  beforeInsert = null;
  const same = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }, { allowExisting: true });
  assert.deepEqual(Object.keys(same).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
  tables.set("client_contacts", []);
  beforeInsert = () => void seed(DANA, "email", DANA_EMAIL, "Dana Whitfield");
  const raced = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL }, { allowExisting: true });
  assert.deepEqual(Object.keys(raced).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
  seed(ELLIS, "email", "margaret.ellis@fernmail.example", "M. Ellis");
  const moved = await addContact(kit, VA, DANA, { kind: "email", value: "margaret.ellis@fernmail.example" });
  assert.deepEqual(Object.keys(moved).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]);
});

test("when the card cannot be counted after a write, the contact that was saved stays saved", async () => {
  let reads = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    // The first read of the card is the one before the write. The second, after it, fails.
    if ((init?.method ?? "GET") === "GET" && url.pathname.endsWith("/client_contacts") && url.searchParams.has("project_id") && ++reads === 2) {
      return answer(400, { code: "57014", details: null, hint: null, message: "canceling statement due to statement timeout" });
    }
    return real(input, init);
  };
  try {
    const kept = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL });
    assert.equal(kept.value, DANA_EMAIL);
    assert.equal(reads, 2);
    assert.equal(contactRows().length, 1);
    assert.deepEqual(audits.map((a) => a.action), ["project.contact.add"]);
  } finally {
    globalThis.fetch = real;
  }
});

test("an add that cannot be taken back is answered as the contact it is", async () => {
  for (let i = 0; i < MAX_CONTACTS_PER_PROJECT - 1; i++) seed(DANA, "email", `person${i}@fernmail.example`);
  beforeInsert = () => void seed(DANA, "phone", "+14155550199");
  broken.add("DELETE client_contacts");
  // The row is on the card and could not be removed, so saying it was refused would be untrue.
  const kept = await addContact(kit, VA, DANA, { kind: "email", value: DANA_EMAIL });
  assert.equal(kept.value, DANA_EMAIL);
  assert.ok(contactRows().some((c) => c.value === DANA_EMAIL));
  assert.deepEqual(audits.map((a) => a.action), ["project.contact.add"]);
});
