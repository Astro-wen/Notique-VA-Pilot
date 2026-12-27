import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { newPassword, passwordProblem } from "@/lib/password";
import type { Profile } from "@/lib/types";

// The sign-in service held in memory: one account, its password and its sessions. The real handler runs against it.
const ID = randomUUID();
const NOW = "spring-2026";
const NEXT = "harbor light 7";
let account = { password: NOW, sessions: new Set<string>() };
let log: Record<string, unknown>[] = [];
let calls: string[] = [];
let phones: { agent_id: string; endpoint: string }[] = [];
let refuse: { path: string; status: number; body: Record<string, unknown> } | null = null;

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "publishable";
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = `${init?.method ?? "GET"} ${url.pathname}`;
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const session = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
  calls.push(path);
  if (refuse?.path === path) return Response.json(refuse.body, { status: refuse.status });
  if (path === "POST /auth/v1/token") {
    if (body.email !== "ruth@example.invalid" || body.password !== account.password) return Response.json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, { status: 400 });
    account.sessions.add("check");
    return Response.json({ access_token: "check", refresh_token: "r", token_type: "bearer", expires_in: 3600, user: { id: ID } });
  }
  if (path === "PUT /auth/v1/user") {
    if (!account.sessions.has(session)) return Response.json({ error_code: "session_not_found" }, { status: 403 });
    // As the service does: the session that asked stays, every other one of this account ends.
    account = { password: body.password, sessions: new Set([session]) };
    return Response.json({ id: ID });
  }
  if (path === "POST /auth/v1/logout") {
    account.sessions.delete(session);
    return new Response(null, { status: 204 });
  }
  if (path === "GET /rest/v1/audit_log") {
    const is = (key: string, value: unknown) => url.searchParams.get(key) === `eq.${value}`;
    return Response.json(log.filter((r) => is("actor_id", r.actor_id) && is("action", r.action) && is("detail->>try", (r.detail as { try?: string } | null)?.try)));
  }
  if (path === "POST /rest/v1/audit_log") {
    log.push({ at: new Date().toISOString(), ...body });
    return new Response(null, { status: 201 });
  }
  if (path === "DELETE /rest/v1/push_devices") {
    const [whose, but] = [url.searchParams.get("agent_id"), url.searchParams.get("endpoint")];
    phones = phones.filter((d) => `eq.${d.agent_id}` !== whose || `neq.${d.endpoint}` === but);
    return Response.json([]);
  }
  throw new Error(`unexpected call ${path}`);
};

const { handlers, PUBLIC_FUNCTIONS } = await import("@/lib/server/rpc");
const person = (role: Profile["role"]) => ({ id: ID, role, name: "Ruth Hale", email: "ruth@example.invalid" }) as Profile;
const change = (args: Record<string, unknown>, role: Profile["role"] = "agent") => handlers.changePassword({ profile: person(role), token: "screen" }, args);
const refused = (args: Record<string, unknown>, status: number, message: string) => assert.rejects(change(args) as Promise<unknown>, { status, message });

beforeEach(() => {
  account = { password: NOW, sessions: new Set(["screen"]) };
  log = [];
  calls = [];
  refuse = null;
  phones = [];
});

test("every role changes the own password with the current one, and stays signed in on this screen", async () => {
  for (const role of ["agent", "va", "admin"] as const) {
    account = { password: NOW, sessions: new Set(["screen"]) };
    assert.deepEqual(await change({ current: NOW, password: NEXT }, role), { ok: true });
    assert.equal(account.password, NEXT);
    // The session of the check is gone too.
    assert.deepEqual([...account.sessions], ["screen"]);
  }
  assert.deepEqual([log.length, log[0].action, log[0].object_id], [3, "user.change_password", ID]);
  assert.equal(JSON.stringify(log).includes(NEXT) || JSON.stringify(log).includes(NOW), false);
});

test("a wrong or missing current password changes nothing", async () => {
  await refused({ current: "winter-2025", password: NEXT }, 403, "That is not your current password.");
  // Typed exactly, never trimmed.
  await refused({ current: `${NOW} `, password: NEXT }, 403, "That is not your current password.");
  assert.equal(calls.includes("PUT /auth/v1/user"), false);
  calls = [];
  for (const current of ["", undefined, null, 7, { password: NOW }]) await refused({ current, password: NEXT }, 403, "Enter your current password.");
  assert.deepEqual(calls, []);
  assert.deepEqual([account.password, log.length], [NOW, 0]);
});

test("saved again after a lost answer, the password that is changed already is called changed", async () => {
  const first = randomUUID();
  await change({ current: NOW, password: NEXT, try: first });
  calls = [];
  assert.deepEqual(await change({ current: NOW, password: NEXT, try: first }), { ok: true });
  assert.equal(calls.includes("PUT /auth/v1/user"), false);
  assert.deepEqual([account.password, [...account.sessions], log.length], [NEXT, ["screen"], 1]);
  // It opens another account than the one that asks: nothing is said about it.
  await assert.rejects(handlers.changePassword({ profile: { ...person("va"), id: randomUUID() }, token: "screen" }, { current: NOW, password: NEXT }) as Promise<unknown>, { status: 403, message: "That is not your current password." });
  assert.deepEqual([...account.sessions], ["screen"]);
  // However long the signal was gone, it is the same try.
  log[0].at = new Date(Date.now() - 6 * 60000).toISOString();
  assert.deepEqual(await change({ current: NOW, password: NEXT, try: first }), { ok: true });
});

const ALREADY = "This is already your password.";
test("rb3-3: the same words typed anew after a lost answer are told that this is the password already", async () => {
  await change({ current: NOW, password: NEXT, try: randomUUID() });
  for (const over of [{ try: randomUUID() }, {}, { try: "nothing" }, { try: 7 }]) await refused({ current: NOW, password: NEXT, ...over }, 422, ALREADY);
  assert.deepEqual([account.password, [...account.sessions], log.length], [NEXT, ["screen"], 1]);
  // Neither of the two is the password: then the current one is wrong, and nothing else is said.
  await refused({ current: "winter-2025", password: "summer-2027" }, 403, "That is not your current password.");
});

test("the two boxes swapped change nothing, and nobody is told that something was changed", async () => {
  const swapped = { current: NEXT, password: NOW, try: randomUUID() };
  // Never changed.
  await refused(swapped, 422, ALREADY);
  // hs3-a: changed a moment ago, by another try, with an id or from a page that sends none.
  const mine = { actor_id: ID, action: "user.change_password", at: new Date().toISOString() };
  for (const detail of [{ try: randomUUID() }, null]) {
    log = [{ ...mine, detail }];
    await refused(swapped, 422, ALREADY);
    await refused({ ...swapped, try: undefined }, 422, ALREADY);
  }
  // Somebody else's change says nothing, and neither does a record that cannot be read.
  log = [{ ...mine, actor_id: randomUUID(), detail: { try: swapped.try } }];
  await refused(swapped, 422, ALREADY);
  log = [{ ...mine, detail: { try: swapped.try } }];
  refuse = { path: "GET /rest/v1/audit_log", status: 500, body: {} };
  await refused(swapped, 422, ALREADY);
  assert.deepEqual([account.password, [...account.sessions], calls.includes("PUT /auth/v1/user")], [NOW, ["screen"], false]);
});

test("a new password that is too short or too long is turned down before anything is asked", async () => {
  await refused({ current: NOW, password: "seven77" }, 422, "Use at least 8 characters.");
  await refused({ current: NOW }, 422, "Use at least 8 characters.");
  await refused({ current: NOW, password: "x".repeat(73) }, 422, "Use at most 72 characters.");
  // The sign in service counts bytes, and an accented letter is two.
  await refused({ current: NOW, password: "\u00e9".repeat(37) }, 422, "This password is too long. Use a shorter one.");
  // The words everybody tries first, however they are written.
  for (const password of ["password", "PASSWORD", "Password1", "12345678"]) await refused({ current: NOW, password }, 422, "This password is too easy to guess. Choose another one.");
  assert.deepEqual([calls, account.password], [[], NOW]);
  assert.deepEqual(await change({ current: NOW, password: "x".repeat(72) }), { ok: true });
});

test("the current password is checked first, and only a right one is called the password you have now", async () => {
  await refused({ current: "winter-2025", password: "winter-2025" }, 403, "That is not your current password.");
  await refused({ current: NOW, password: NOW }, 422, "This is the password you have now.");
  assert.equal(calls.includes("PUT /auth/v1/user"), false);
  // The session of the check ends here too.
  assert.deepEqual([account.password, [...account.sessions]], [NOW, ["screen"]]);
});

test("an admin sets no password that is too long, and none on the own account", async () => {
  const reset = (user_id: string, password: string) => handlers.adminResetPassword({ profile: person("admin"), token: "screen" }, { user_id, password }) as Promise<unknown>;
  await assert.rejects(reset(randomUUID(), "x".repeat(73)), { message: "New password must be at most 72 characters." });
  await assert.rejects(reset(randomUUID(), "\u00e9".repeat(37)), { message: "This password is too long. Use a shorter one." });
  await assert.rejects(reset(ID, NEXT), { status: 403, message: "Change your own password in the account menu." });
  assert.deepEqual([calls, account.password], [[], NOW]);
});

test("nobody signed in changes nothing, and no argument names another account", async () => {
  await assert.rejects(handlers.changePassword({ profile: null }, { current: NOW, password: NEXT }) as Promise<unknown>, { status: 401 });
  assert.equal(PUBLIC_FUNCTIONS.has("changePassword"), false);
  // The password fits, but the account it opens is not the one that asks.
  const other = { ...person("va"), id: randomUUID() };
  await assert.rejects(handlers.changePassword({ profile: other, token: "screen" }, { current: NOW, password: NEXT, user_id: ID }) as Promise<unknown>, { status: 500 });
  assert.equal(account.password, NOW);
});

test("when the service does not do it, the person reads that, and the session of the check ends", async () => {
  refuse = { path: "PUT /auth/v1/user", status: 422, body: { error_code: "weak_password" } };
  await refused({ current: NOW, password: "harborlight" }, 422, "This password is too easy to guess. Choose another one.");
  refuse = { path: "PUT /auth/v1/user", status: 500, body: {} };
  await refused({ current: NOW, password: NEXT }, 500, "The password was not changed. Try again.");
  assert.deepEqual([[...account.sessions], log.length], [["screen"], 0]);
  refuse = { path: "POST /auth/v1/token", status: 429, body: { error_code: "over_request_rate_limit" } };
  await refused({ current: NOW, password: NEXT }, 429, "Too many tries. Wait a minute, then try again.");
  refuse = { path: "POST /auth/v1/token", status: 500, body: { error_code: "unexpected_failure" } };
  await refused({ current: NOW, password: NEXT }, 500, "The password was not changed. Try again.");
});

test("the password that is filled in is three words and three digits, long enough, and another one every time", () => {
  const made = Array.from({ length: 2000 }, newPassword);
  for (const password of made) {
    assert.match(password, /^[a-z]{9,21}\d{3}$/);
    assert.equal(passwordProblem(password), null);
  }
  assert.ok(new Set(made).size > 1990);
});

test("the phones that were signed out get no notice any more, and only the one in hand stays", async () => {
  const other = randomUUID();
  const saved = () => (phones = ["one", "two", "three"].map((endpoint) => ({ agent_id: ID, endpoint })).concat({ agent_id: other, endpoint: "four" }));
  const left = () => phones.map((d) => d.endpoint);
  // Nothing was changed, so nobody was signed out.
  saved();
  await refused({ current: "winter-2025", password: NEXT, endpoint: "two" }, 403, "That is not your current password.");
  refuse = { path: "PUT /auth/v1/user", status: 500, body: {} };
  await refused({ current: NOW, password: NEXT, endpoint: "two" }, 500, "The password was not changed. Try again.");
  refuse = null;
  assert.equal(phones.length, 4);
  await change({ current: NOW, password: NEXT, endpoint: "two" });
  assert.deepEqual(left(), ["two", "four"]);
  // Changed on a computer without notices, and with an address that is not theirs.
  saved();
  await change({ current: NEXT, password: NOW });
  assert.deepEqual(left(), ["four"]);
  saved();
  await change({ current: NOW, password: NEXT, endpoint: "four" });
  assert.deepEqual(left(), ["four"]);
  // The password is changed by then, so that is what the person reads.
  saved();
  refuse = { path: "DELETE /rest/v1/push_devices", status: 500, body: {} };
  assert.deepEqual(await change({ current: NEXT, password: NOW }), { ok: true });
});
