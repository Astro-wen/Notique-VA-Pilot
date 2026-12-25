import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import type { Profile } from "@/lib/types";

// The number of a User or a VA, from Add person. The accounts and the tables are held in memory.
type Row = Record<string, unknown>;
let accounts: string[] = [];
let contacts: Row[] = [];
let refuseContact = false;
/** The account that has the address already. */
let taken: Row | null = null;

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = `${init?.method ?? "GET"} ${url.pathname}`;
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  if (path === "POST /auth/v1/admin/users" && taken) return Response.json({ code: 422, msg: "A user with this email address has already been registered" }, { status: 422 });
  if (path === "GET /rest/v1/profiles") return Response.json(taken && url.searchParams.get("email") === `eq.${taken.email}` ? [taken] : []);
  if (path === "POST /auth/v1/admin/users") {
    accounts.push(randomUUID());
    return Response.json({ id: accounts.at(-1), email: body.email });
  }
  if (path.startsWith("GET /auth/v1/admin/users/")) return Response.json({ id: path.split("/").at(-1) });
  if (path.startsWith("DELETE /auth/v1/admin/users/")) {
    accounts = accounts.filter((id) => !path.endsWith(id));
    return Response.json({});
  }
  if (path === "POST /rest/v1/profiles") return Response.json(body, { status: 201 });
  if (path === "POST /rest/v1/contact_prefs") {
    if (refuseContact) return Response.json({ message: "refused" }, { status: 500 });
    contacts.push(body);
    return new Response(null, { status: 201 });
  }
  if (path === "POST /rest/v1/audit_log") return new Response(null, { status: 201 });
  throw new Error(`unexpected call ${path}`);
};

const { handlers } = await import("@/lib/server/rpc");
const admin = { id: randomUUID(), role: "admin", name: "Lena Park", email: "lena@example.invalid" } as Profile;
const create = (over: Row) => handlers.adminCreateUser({ profile: admin }, { name: "Ruth Hale", email: "ruth@example.invalid", role: "agent", password: "spring-2026", ...over }) as Promise<Row>;

beforeEach(() => {
  accounts = [];
  contacts = [];
  refuseContact = false;
  taken = null;
});

test("a User is added with her mobile number, or without one, and no notice is turned on", async () => {
  assert.deepEqual((await create({ phone: "310 555 0123" })).contact, { phone: "+13105550123", notify: "off", brief: "off" });
  assert.deepEqual(contacts, [{ agent_id: accounts[0], phone: "+13105550123" }]);
  assert.equal((await create({ phone: " " })).contact, null);
  // A VA has one too, for the Users they serve. An admin has none.
  assert.equal(((await create({ role: "va", phone: "310 555 0123" })).contact as Row).phone, "+13105550123");
  assert.equal((await create({ role: "admin", phone: "310 555 0123" })).contact, null);
  assert.deepEqual([accounts.length, contacts.length], [4, 2]);
});

test("a number that cannot be right, or cannot be saved, leaves no account behind", async () => {
  await assert.rejects(create({ phone: "555 0123" }), { message: "Enter the mobile number with area code, for example 310 555 0123." });
  refuseContact = true;
  await assert.rejects(create({ phone: "310 555 0123" }), { status: 500 });
  assert.deepEqual([accounts, contacts], [[], []]);
});

test("an address that is taken says whether its account is closed", async () => {
  taken = { email: "ruth@example.invalid", closed_at: null };
  await assert.rejects(create({}), { message: "An account with this email already exists." });
  taken.closed_at = "2026-12-25T10:00:00Z";
  await assert.rejects(create({ email: "Ruth@example.invalid" }), { message: "This email belongs to a closed account." });
});
