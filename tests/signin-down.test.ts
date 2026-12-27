import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// The sign in service and the table of the accounts, when they are down for a moment. No network: every answer comes from here.
const PERSON = "11111111-1111-4111-8111-111111111111";
let user: () => Response;
let profile: () => Response;

process.env.SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.invalid";
process.env.SUPABASE_SECRET_KEY = "sb_secret_unit";
globalThis.fetch = async (input) => {
  const { pathname, searchParams } = new URL(input instanceof Request ? input.url : String(input));
  if (pathname === "/auth/v1/user") return user();
  if (pathname === "/rest/v1/profiles" && searchParams.has("id")) return profile();
  return new Response("[]", { headers: { "content-type": "application/json", "content-range": "*/1" } });
};

const { POST } = await import("@/app/api/rpc/route");
const DID_NOT_WORK = "That did not work. Try again in a moment.";
const call = async (fn = "me") => {
  const res = await POST(new Request("http://app.invalid/api/rpc", { method: "POST", headers: { authorization: "Bearer a.b.c" }, body: JSON.stringify({ fn }) }));
  return { status: res.status, ...((await res.json()) as { error?: string; code?: string }) };
};
const refuses = (status: number) => () => Response.json({ code: status, msg: "no" }, { status });

beforeEach(() => {
  console.error = () => {};
  user = () => Response.json({ id: PERSON, aud: "authenticated", email: "a@homes.example" });
  profile = () => Response.json([]);
});

test("a sign in service that is down for a moment is no account that is not ready", async () => {
  const offline = () => {
    throw new TypeError("fetch failed");
  };
  for (const [name, answer] of [["offline", offline], ["500", refuses(500)], ["503", refuses(503)], ["429", refuses(429)], ["a page", () => new Response("<html>", { status: 502 })]] as const) {
    user = answer;
    assert.deepEqual(await call(), { status: 503, error: DID_NOT_WORK }, name);
  }
  user = refuses(503);
  assert.equal((await call("setupStatus")).status, 200, "the sign in page still answers");
});

test("accounts that cannot be read are no missing account", async () => {
  profile = () => Response.json({ code: "XX000", message: "down" }, { status: 500 });
  assert.deepEqual(await call(), { status: 503, error: DID_NOT_WORK });
});

test("a refused token, a missing account and a closed one still read as they are", async () => {
  for (const status of [401, 403]) {
    user = refuses(status);
    assert.equal((await call()).status, 401);
  }
  user = () => Response.json({ id: PERSON, aud: "authenticated", email: "a@homes.example" });
  const none = await call();
  assert.equal(none.status, 401);
  assert.match(none.error ?? "", /^This account is not ready yet\./);
  profile = () => Response.json([{ id: PERSON, role: "va", name: "Ana", closed_at: "2026-12-01T00:00:00Z" }]);
  const closed = await call();
  assert.deepEqual([closed.status, closed.code], [401, "closed"]);
});
