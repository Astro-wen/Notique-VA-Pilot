import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { POST } from "@/app/api/mcp/practice-mail/route";
import type { ServerKit } from "@/lib/server/kit";
import { practiceMailAllowed } from "@/lib/server/mail/practice/allowed";
import type { Ctx } from "@/lib/server/rpc";
import type { Profile, Worklist } from "@/lib/types";

// Where the practice mailbox, which holds invented mail, may be used. tests/mail-flow.test.ts has what the VA then gets.
afterEach(() => {
  Object.assign(process.env, { NODE_ENV: "test" });
  delete process.env.PRACTICE_MAIL;
});

test("practice mail is off in every production build unless the owner turns it on", () => {
  // The live site, a preview, and a deployment that does not say what it is.
  for (const VERCEL_ENV of ["production", "preview", undefined]) {
    const NODE_ENV = "production";
    assert.equal(practiceMailAllowed({ VERCEL_ENV, NODE_ENV }), false, VERCEL_ENV);
    assert.equal(practiceMailAllowed({ VERCEL_ENV, NODE_ENV, PRACTICE_MAIL: "on" }), true, VERCEL_ENV);
    // Only "on" turns it on.
    for (const PRACTICE_MAIL of ["", "off", "ON", "false", "0", "1", "yes"]) assert.equal(practiceMailAllowed({ VERCEL_ENV, NODE_ENV, PRACTICE_MAIL }), false, PRACTICE_MAIL);
  }
  // On an engineer's own machine it is there.
  assert.equal(practiceMailAllowed({ NODE_ENV: "development" }), true);
  assert.equal(practiceMailAllowed({}), true);
});

test("the practice mail server is not there in a production build", async () => {
  const knock = async () => (await POST(new Request("http://app.invalid/api/mcp/practice-mail", { method: "POST", body: "{}" }))).status;
  const elsewhere = await knock();
  assert.notEqual(elsewhere, 404);
  Object.assign(process.env, { NODE_ENV: "production" });
  assert.equal(await knock(), 404);
  process.env.PRACTICE_MAIL = "on";
  assert.equal(await knock(), elsewhere);
});

test("Today lists no sender of practice mail in a production build", async () => {
  // A database with one User, one VA and one sender who waits. No network.
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
  process.env.SUPABASE_SECRET_KEY = "unit-test";
  const real = globalThis.fetch;
  const tables: Record<string, object[]> = {
    assignments: [{ agent_id: "user" }],
    profiles: [{ id: "user", name: "Morgan Bailey", timezone: "America/Denver" }],
    mail_senders: [{ agent_id: "user", email: "dana.whitfield@fernmail.example", name: "Dana Whitfield", message_count: 1, last_sent_at: new Date().toISOString() }],
  };
  globalThis.fetch = async (input) => Response.json(tables[new URL(input instanceof Request ? input.url : String(input)).pathname.split("/").pop() ?? ""] ?? []);
  try {
    const { worklistHandlers } = await import("@/lib/server/worklist");
    const va = { id: "va", role: "va", name: "Patrick" } as Profile;
    const { vaWorklist } = worklistHandlers({ staff: () => va, RpcError: Error } as unknown as ServerKit, async () => new Map(), async () => new Set(), async () => new Map(), async () => new Map());
    const senders = async () => ((await vaWorklist({ profile: va } as Ctx, {})) as Worklist).groups.find((g) => g.key === "senders")?.items.length ?? 0;
    assert.equal(await senders(), 1);
    Object.assign(process.env, { NODE_ENV: "production" });
    assert.equal(await senders(), 0);
    process.env.PRACTICE_MAIL = "on";
    assert.equal(await senders(), 1);
  } finally {
    globalThis.fetch = real;
  }
});
