import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import type { Profile } from "@/lib/types";

// An admin puts a wrong email right. The sign in service and the profile must never disagree.
const ID = randomUUID();
const OLD = "ruht@example.invalid";
const NEW = "ruth@example.invalid";
let signIn = OLD;
let profile: Record<string, unknown> = {};
let log: Record<string, unknown>[] = [];
let calls: string[] = [];
let refuseProfile = false;
let refuseSignIn = false;

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = `${init?.method ?? "GET"} ${url.pathname}`;
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  calls.push(path);
  if (path === `PUT /auth/v1/admin/users/${ID}`) {
    if (refuseSignIn) return Response.json({ code: 500, error_code: "unexpected_failure", msg: "Error updating user" }, { status: 500 });
    if (!body.password) assert.equal(body.email_confirm, true);
    if (body.email) signIn = body.email;
    return Response.json({ id: ID, email: signIn });
  }
  if (path === "GET /rest/v1/profiles") {
    const asked = url.searchParams.get("email");
    return Response.json(asked ? (asked === "eq.taken@example.invalid" ? [{ id: randomUUID() }] : []) : [profile]);
  }
  if (path === "GET /rest/v1/projects") return new Response(null, { status: 206, headers: { "content-range": "*/0" } });
  if (path === "HEAD /rest/v1/projects" || path === "HEAD /rest/v1/tasks") return new Response(null, { headers: { "content-range": "*/0" } });
  if (path === "PATCH /rest/v1/profiles") {
    if (refuseProfile) return Response.json({ message: "refused" }, { status: 400 });
    profile = { ...profile, ...body };
    return Response.json([{ id: ID }]);
  }
  if (path === "DELETE /rest/v1/assignments") return new Response(null, { status: 204 });
  if (path === "DELETE /rest/v1/contact_prefs" || path === "DELETE /rest/v1/push_devices") return Response.json([]);
  if (path === "POST /rest/v1/audit_log") {
    log.push(body);
    return new Response(null, { status: 201 });
  }
  throw new Error(`unexpected call ${path}`);
};

const { handlers } = await import("@/lib/server/rpc");
const admin = { id: randomUUID(), role: "admin", name: "Lena Park" } as Profile;
const update = (args: Record<string, unknown>) => handlers.adminUpdateUser({ profile: admin }, { user_id: ID, name: "Ruth Hale", ...args }) as Promise<unknown>;

beforeEach(() => {
  signIn = OLD;
  profile = { id: ID, email: OLD, role: "agent" };
  log = [];
  calls = [];
  refuseProfile = false;
  refuseSignIn = false;
});

test("a new email changes the sign in and the profile together", async () => {
  await update({ email: " Ruth@Example.invalid " });
  assert.deepEqual([signIn, profile.email, profile.name], [NEW, NEW, "Ruth Hale"]);
  // The log says that it happened, with no address in it.
  assert.deepEqual(log.map((l) => [l.action, l.object_id, l.actor_id, l.detail]), [["user.email", ID, admin.id, null]]);
});

test("the email it has already, and no email at all, leave the sign in alone", async () => {
  await update({ email: OLD.toUpperCase() });
  await update({});
  assert.equal(calls.some((c) => c.startsWith("PUT")), false);
  assert.deepEqual([profile.email, log], [OLD, []]);
});

test("when the profile does not take it, the sign in goes back", async () => {
  refuseProfile = true;
  await assert.rejects(update({ email: NEW }), { status: 500, message: "That was not saved. Try again." });
  assert.deepEqual([signIn, profile.email, log], [OLD, OLD, []]);
});

test("a taken or wrong address changes nothing, also not the role that was sent with it", async () => {
  await assert.rejects(update({ email: "taken@example.invalid", role: "va" }), { message: "An account with this email already exists." });
  for (const email of ["ruth", "ruth@example"]) await assert.rejects(update({ email }), { message: "Enter an email address." });
  assert.deepEqual([signIn, profile], [OLD, { id: ID, email: OLD, role: "agent" }]);
  assert.equal(calls.some((c) => c.startsWith("DELETE")), false);
});

test("when the sign in service refuses, the profile keeps the old one", async () => {
  refuseSignIn = true;
  await assert.rejects(update({ email: NEW }), { message: "The email was not changed. Check it and try again." });
  assert.deepEqual([profile.email, log], [OLD, []]);
});

test("a new role takes the person off Who serves whom, and their number and phones with it", async () => {
  await update({ role: "va" });
  assert.equal(profile.role, "va");
  assert.deepEqual(calls.filter((c) => c.startsWith("DELETE")), ["DELETE /rest/v1/contact_prefs", "DELETE /rest/v1/push_devices", "DELETE /rest/v1/assignments"]);
});

test("a password reset answers with the email the account has now", async () => {
  await update({ email: NEW });
  assert.deepEqual(await handlers.adminResetPassword({ profile: admin }, { user_id: ID, password: "winter-2026-x" }), { email: NEW });
});
