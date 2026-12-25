import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { POST } from "@/app/api/mcp/practice-mail/route";
import type { ServerKit } from "@/lib/server/kit";
import { practiceMailAllowed } from "@/lib/server/mail/practice/allowed";
import type { Ctx } from "@/lib/server/rpc";
import type { Profile, Worklist } from "@/lib/types";

// Where the practice mailbox, which holds invented mail, may be used. tests/mail-flow.test.ts has what the VA then gets.
afterEach(() => {
  delete process.env.VERCEL_ENV;
  delete process.env.PRACTICE_MAIL;
});

test("practice mail is off on the live site unless the owner turns it on, and on everywhere else", () => {
  assert.equal(practiceMailAllowed({ VERCEL_ENV: "production" }), false);
  assert.equal(practiceMailAllowed({ VERCEL_ENV: "production", PRACTICE_MAIL: "on" }), true);
  assert.equal(practiceMailAllowed({}), true);
  assert.equal(practiceMailAllowed({ VERCEL_ENV: "preview" }), true);
  // Only "on" turns it on, and nothing turns it off elsewhere.
  for (const PRACTICE_MAIL of ["", "off", "false", "0", "1", "yes"]) assert.equal(practiceMailAllowed({ VERCEL_ENV: "production", PRACTICE_MAIL }), false, PRACTICE_MAIL);
  assert.equal(practiceMailAllowed({ PRACTICE_MAIL: "off" }), true);
});

test("the practice mail server is not there on the live site", async () => {
  const knock = async () => (await POST(new Request("http://app.invalid/api/mcp/practice-mail", { method: "POST", body: "{}" }))).status;
  const elsewhere = await knock();
  assert.notEqual(elsewhere, 404);
  process.env.VERCEL_ENV = "production";
  assert.equal(await knock(), 404);
  process.env.PRACTICE_MAIL = "on";
  assert.equal(await knock(), elsewhere);
});

test("Today lists no sender of practice mail on the live site", async () => {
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
    const { vaWorklist } = worklistHandlers({ staff: () => va, RpcError: Error } as unknown as ServerKit, async () => new Map(), async () => new Set());
    const senders = async () => ((await vaWorklist({ profile: va } as Ctx, {})) as Worklist).groups.find((g) => g.key === "senders")?.items.length ?? 0;
    assert.equal(await senders(), 1);
    process.env.VERCEL_ENV = "production";
    assert.equal(await senders(), 0);
    process.env.PRACTICE_MAIL = "on";
    assert.equal(await senders(), 1);
  } finally {
    globalThis.fetch = real;
  }
});
