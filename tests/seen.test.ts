import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import type { AdminUser, Profile } from "@/lib/types";

// When a person was last here: written once an hour at most, and never said without knowing it.
type Row = Record<string, unknown>;
let people: Row[] = [];
let signIns: { id: string; last_sign_in_at?: string | null }[] = [];
let writes: { body: Row; query: string }[] = [];
let refuse = "";
let pages = 0;

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = `${init?.method ?? "GET"} ${url.pathname}`;
  if (path === refuse) return Response.json({ message: "refused" }, { status: 400 });
  if (path === "PATCH /rest/v1/profiles") {
    writes.push({ body: JSON.parse(String(init?.body)), query: decodeURIComponent(url.search) });
    return new Response(null, { status: 204 });
  }
  if (path === "GET /rest/v1/profiles") return Response.json(people);
  if (path === "GET /rest/v1/assignments" || path === "GET /rest/v1/contact_prefs") return Response.json([]);
  if (path === "GET /auth/v1/admin/users") {
    pages += 1;
    const [page, size] = [Number(url.searchParams.get("page")), Number(url.searchParams.get("per_page"))];
    return Response.json({ users: signIns.slice((page - 1) * size, page * size), aud: "authenticated" });
  }
  throw new Error(`unexpected call ${path}`);
};

const { markSeen } = await import("@/lib/server/seen");
const { handlers } = await import("@/lib/server/rpc");
const NOW = Date.parse("2026-12-26T18:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60000).toISOString();
const person = (last_seen_at?: string | null) => ({ id: randomUUID(), role: "agent", name: "Ruth Hale", last_seen_at }) as unknown as Profile;
const list = async () => (await handlers.adminListUsers({ profile: { id: randomUUID(), role: "admin" } as Profile }, {})) as AdminUser[];

beforeEach(() => {
  people = [];
  signIns = [];
  writes = [];
  refuse = "";
  pages = 0;
});

test("a person who is here is written down once an hour", async () => {
  await markSeen(person(ago(59)), NOW);
  assert.equal(writes.length, 0);
  const back = person(ago(61));
  await markSeen(back, NOW);
  await markSeen(person(null), NOW);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0].body, { last_seen_at: new Date(NOW).toISOString() });
  // Of several calls that leave together only the first one finds an old time to replace.
  assert.ok(writes[0].query.includes(back.id) && writes[0].query.includes(`last_seen_at.is.null,last_seen_at.lt.${ago(60)}`), writes[0].query);
});

test("a write that fails is nobody's problem", async () => {
  refuse = "PATCH /rest/v1/profiles";
  await markSeen(person(null), NOW);
});

test("the list says when each one was last here, from the sign in where nothing is written down", async () => {
  const [seen, signedIn, never] = [person(ago(5)), person(null), person(null)];
  people = [seen, signedIn, never] as unknown as Row[];
  // More accounts than one page holds, with the two in question behind them.
  signIns = [...Array.from({ length: 1000 }, () => ({ id: randomUUID(), last_sign_in_at: ago(1) })), { id: seen.id, last_sign_in_at: ago(9000) }, { id: signedIn.id, last_sign_in_at: ago(300) }, { id: never.id }];
  assert.deepEqual((await list()).map((u) => u.last_seen_at), [ago(5), ago(300), null]);
  assert.equal(pages, 2);
});

test("the sign ins are read only when somebody needs one", async () => {
  people = [person(ago(5))] as unknown as Row[];
  await list();
  assert.equal(pages, 0);
});

test("nobody is said not to have signed in when that could not be read", async () => {
  people = [person(ago(5)), person(null)] as unknown as Row[];
  refuse = "GET /auth/v1/admin/users";
  assert.deepEqual((await list()).map((u) => u.last_seen_at), [ago(5), undefined]);
});
