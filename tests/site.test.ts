import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { askContact } from "@/lib/client/contact";
import type { Profile } from "@/lib/types";

// The contact at Notique, the ways to reach a VA and what a User changes about herself. The tables are held in memory.
type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let broken = "";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
const KEY: Record<string, string> = { contact_prefs: "agent_id", site_settings: "id" };
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const name = url.pathname.split("/").at(-1)!;
  if (name === broken) return Response.json({ message: "relation does not exist" }, { status: 404 });
  const rows = (tables[name] ??= []);
  const said = (v: unknown) => String(v);
  const hit = (r: Row) =>
    [...url.searchParams].every(([k, v]) => (v.startsWith("eq.") ? said(r[k]) === v.slice(3) : v.startsWith("in.") ? v.slice(4, -1).split(",").includes(said(r[k])) : k === "or" ? v.includes(said(r.va_id)) || v.includes(said(r.agent_id)) : true));
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const method = init?.method ?? "GET";
  let out: Row[] = [];
  if (method === "GET" || method === "HEAD") out = rows.filter(hit);
  else if (method === "PATCH") (out = rows.filter(hit)).forEach((r) => Object.assign(r, body));
  else if (method === "DELETE") tables[name] = rows.filter((r) => !hit(r));
  else {
    const old = KEY[name] ? rows.find((r) => r[KEY[name]] === body[KEY[name]]) : undefined;
    if (old) Object.assign(old, body);
    else rows.push({ ...body });
    out = [old ?? body];
  }
  const one = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
  return Response.json(one ? out[0] : out, { headers: { "content-range": `0-0/${out.length}` } });
};

const { handlers, PUBLIC_FUNCTIONS } = await import("@/lib/server/rpc");
const person = (name: string, role: Profile["role"]) => ({ id: randomUUID(), role, name, email: `${name.split(" ")[0].toLowerCase()}@example.invalid`, timezone: "America/Denver", company: "Hale Homes" }) as Profile;
const admin = person("Lena Park", "admin");
const va = person("Toby Quinn", "va");
const other = person("Nell Sato", "va");
const her = person("Ruth Hale", "agent");
const as = (p: Profile | null, fn: string, args: Row = {}) => handlers[fn]({ profile: p && ({ ...tables.profiles.find((r) => r.id === p.id) } as unknown as Profile) }, args) as Promise<Row>;

beforeEach(() => {
  broken = "";
  tables = { profiles: [admin, va, other, her].map((p) => ({ ...p })), assignments: [{ va_id: va.id, agent_id: her.id, created_at: "2026-12-01T00:00:00Z" }], contact_prefs: [], site_settings: [], audit_log: [], projects: [] };
});

test("the contact is what the admin named, and everybody reads only the way that is shown", async () => {
  assert.ok(PUBLIC_FUNCTIONS.has("notiqueContact"));
  assert.equal(await as(null, "notiqueContact"), null);
  assert.equal(askContact(null), "Ask your Notique contact.");
  await as(admin, "setNotiqueContact", { name: " Dora ", phone: "310 555 0123", email: "dora@example.invalid" });
  const contact = await as(null, "notiqueContact");
  assert.deepEqual(contact, { name: "Dora", phone: "+13105550123", email: null });
  assert.deepEqual(await as(admin, "adminContact"), { name: "Dora", phone: "+13105550123", email: "dora@example.invalid" });
  for (const p of [null, va, her]) await assert.rejects(async () => as(p, "adminContact"));
  assert.equal(askContact(contact as never), "Text or call Dora at (310) 555 0123.");
  await as(admin, "setNotiqueContact", { name: "Dora", phone: "", email: "dora@example.invalid" });
  assert.equal(askContact((await as(null, "notiqueContact")) as never), "Email Dora at dora@example.invalid.");
  assert.equal(await as(admin, "setNotiqueContact", { name: "", phone: "", email: "" }), null);
  assert.equal(await as(null, "notiqueContact"), null);
  assert.equal(tables.site_settings.length, 1);
});

test("half a contact is not saved, and only an admin names one", async () => {
  await assert.rejects(as(admin, "setNotiqueContact", { name: "Dora" }), { message: "Enter a mobile number or an email." });
  await assert.rejects(as(admin, "setNotiqueContact", { phone: "310 555 0123" }), { message: "Enter a name." });
  await assert.rejects(as(admin, "setNotiqueContact", { name: "Dora", phone: "555 0123" }), /area code/);
  await assert.rejects(as(admin, "setNotiqueContact", { name: "Dora", email: "dora" }), { message: "Enter an email address." });
  for (const p of [va, her]) await assert.rejects(as(p, "setNotiqueContact", { name: "Dora", phone: "310 555 0123" }), { status: 403 });
  assert.equal(tables.site_settings.length, 0);
});

test("a User knows the number and the address of the VA she has now", async () => {
  const ways = async () => {
    const m = await as(her, "me");
    return [m.assistant, m.phone, m.assistant_phone, m.assistant_email];
  };
  assert.deepEqual(await ways(), ["Toby Quinn", null, null, null]);
  // A VA never gets a notice, whatever is asked for.
  assert.deepEqual(await as(admin, "adminSetContact", { user_id: va.id, phone: "310 555 0123", notify: "both", brief: "email" }), { agent_id: va.id, phone: "+13105550123", notify: "off", brief: "off", updated_at: tables.contact_prefs[0].updated_at });
  await as(admin, "adminUpdateUser", { user_id: va.id, name: va.name, write_to: " toby@example.invalid " });
  assert.deepEqual(await ways(), ["Toby Quinn", null, "+13105550123", "toby@example.invalid"]);
  await assert.rejects(as(admin, "adminUpdateUser", { user_id: va.id, write_to: "toby" }), { message: "Enter an email address." });
  tables.assignments = [{ va_id: other.id, agent_id: her.id, created_at: "2026-12-02T00:00:00Z" }];
  assert.deepEqual(await ways(), ["Nell Sato", null, null, null]);
  await assert.rejects(as(admin, "adminSetContact", { user_id: admin.id, phone: "310 555 0123" }), { message: "Only a User or a VA has contact settings." });
  // Not being able to read them keeps nobody out.
  broken = "contact_prefs";
  assert.deepEqual(await ways(), ["Nell Sato", null, null, null]);
});

test("a number given for one role does not follow the person into another", async () => {
  tables.contact_prefs = [{ agent_id: her.id, phone: "+13105550123", notify: "both", brief: "off" }];
  await as(admin, "adminUpdateUser", { user_id: her.id, role: "va" });
  assert.deepEqual(tables.contact_prefs, []);
  assert.equal(tables.profiles.find((p) => p.id === her.id)?.role, "va");
});

test("a User changes her name and her number, and nothing else about the account", async () => {
  tables.contact_prefs = [{ agent_id: her.id, phone: "+13105550123", notify: "both", brief: "sms" }];
  await as(her, "updateMe", { name: " Ruth Vale ", role: "admin", company: "X", email: "x@example.invalid", user_id: va.id });
  assert.deepEqual(tables.profiles.find((p) => p.id === her.id), { ...her, name: "Ruth Vale" });
  assert.equal(tables.contact_prefs[0].phone, "+13105550123");
  await as(her, "updateMe", { name: "Ruth Vale", phone: "(303) 555 0188" });
  assert.deepEqual([tables.contact_prefs[0].phone, tables.contact_prefs[0].notify, tables.contact_prefs[0].brief], ["+13035550188", "both", "sms"]);
  // Without a number no text can go out.
  await as(her, "updateMe", { name: "Ruth Vale", phone: "" });
  assert.deepEqual([tables.contact_prefs[0].phone, tables.contact_prefs[0].notify, tables.contact_prefs[0].brief], [null, "email", "off"]);
  await assert.rejects(as(her, "updateMe", { name: " " }), { message: "Enter a name." });
  await assert.rejects(as(her, "updateMe", { name: "Ruth", phone: "555" }), /area code/);
  await assert.rejects(as(va, "updateMe", { name: "Toby" }), { status: 403 });
});

test("the contact settings that are not sent stay as they are", async () => {
  tables.contact_prefs = [{ agent_id: her.id, phone: "+13105550123", notify: "both", brief: "off" }];
  const now = () => [tables.contact_prefs[0].phone, tables.contact_prefs[0].notify, tables.contact_prefs[0].brief];
  await as(admin, "adminSetContact", { user_id: her.id, brief: "email" });
  assert.deepEqual(now(), ["+13105550123", "both", "email"]);
  await as(admin, "adminSetContact", { user_id: her.id, phone: "303 555 0188" });
  assert.deepEqual(now(), ["+13035550188", "both", "email"]);
  await assert.rejects(as(admin, "adminSetContact", { user_id: her.id, phone: "" }), { message: "Add a mobile number before turning on texts." });
});

test("an edit in Admin changes only what was sent, also when the person changed the rest meanwhile", async () => {
  await as(her, "updateMe", { name: "Ruth Vance" });
  await as(admin, "adminUpdateUser", { user_id: her.id, company: "Vance Homes" });
  await as(admin, "adminUpdateUser", { user_id: her.id, timezone: "America/Chicago" });
  assert.deepEqual(tables.profiles.find((p) => p.id === her.id), { ...her, name: "Ruth Vance", company: "Vance Homes", timezone: "America/Chicago" });
});

test("when the old number cannot be taken away the role stays, and the next Save does all of it", async () => {
  tables.contact_prefs = [{ agent_id: va.id, phone: "+13105550123", notify: "off", brief: "off" }];
  tables.profiles.find((p) => p.id === va.id)!.write_to = "toby@example.invalid";
  const now = () => { const p = tables.profiles.find((r) => r.id === va.id)!; return [p.role, p.write_to, tables.assignments.length, tables.contact_prefs.length]; };
  broken = "push_devices";
  tables.push_devices = [];
  await assert.rejects(as(admin, "adminUpdateUser", { user_id: va.id, role: "agent" }), { message: "That was not saved. Try again." });
  assert.deepEqual(now().slice(0, 3), ["va", "toby@example.invalid", 1]);
  broken = "";
  await as(admin, "adminUpdateUser", { user_id: va.id, role: "agent" });
  assert.deepEqual(now(), ["agent", null, 0, 0]);
});
