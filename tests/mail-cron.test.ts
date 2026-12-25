import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";

// Who may run the daily job. It checks every connected mailbox, so it answers only to the secret Vercel Cron sends.
// No network and no database: every request is answered from here, like a database with no tables, and counted.
const BASE = "http://database.invalid";
const URL_OF_JOB = "http://app.invalid/api/cron/daily";

/** Every request the job sent. A request that was refused must never get this far. */
let asked: string[] = [];

process.env.NEXT_PUBLIC_SUPABASE_URL = BASE;
process.env.SUPABASE_SECRET_KEY = "unit-test";
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  asked.push(`${url.origin}${url.pathname}`);
  return new Response(JSON.stringify({ code: "PGRST205", details: null, hint: null, message: "Could not find the table in the schema cache" }), { status: 404, headers: { "content-type": "application/json" } });
};

const { GET } = await import("@/app/api/cron/daily/route");

const kept = process.env.CRON_SECRET;

/** One request to the job with these headers: its status, its body, and how many requests the job sent because of it. */
async function knock(headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown>; work: number }> {
  asked = [];
  const res = await GET(new Request(URL_OF_JOB, { headers }));
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body, work: asked.length };
}

const REFUSED = { status: 401, body: { error: "Not allowed." }, work: 0 };

beforeEach(() => {
  delete process.env.CRON_SECRET;
});

afterEach(() => {
  if (kept === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = kept;
});

test("while no secret is set, the daily job runs for nobody", async () => {
  for (const secret of [undefined, "", "   "]) {
    if (secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = secret;
    const tries: Record<string, string>[] = [
      {},
      // What let anyone in before: the name Vercel Cron gives itself, which any caller can send.
      { "user-agent": "vercel-cron/1.0" },
      { "user-agent": "vercel-cron/1.0", authorization: "Bearer " },
      { authorization: "Bearer" },
      { authorization: "Bearer undefined" },
      { authorization: "Bearer null" },
      { authorization: `Bearer ${secret ?? ""}` },
    ];
    for (const headers of tries) assert.deepEqual(await knock(headers), REFUSED, `${JSON.stringify(secret)} ${JSON.stringify(headers)}`);
  }
});

test("with a secret set, only the request that carries it runs the job", async () => {
  // Made fresh on every run, so no secret is ever written down.
  const secret = randomBytes(24).toString("base64url");
  process.env.CRON_SECRET = secret;
  // The same letters in the other case are another secret.
  const otherCase = secret.replace(/[a-zA-Z]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  assert.notEqual(otherCase, secret);
  const tries: Record<string, string>[] = [
    {},
    { "user-agent": "vercel-cron/1.0" },
    { "user-agent": "vercel-cron/1.0", authorization: "Bearer wrong" },
    { authorization: secret },
    { authorization: `Basic ${secret}` },
    { authorization: `Bearer ${secret}x` },
    { authorization: `Bearer ${secret.slice(0, -1)}` },
    { authorization: `Bearer ${otherCase}` },
    { authorization: `Bearer ${secret} ${secret}` },
    { "x-cron-secret": secret },
  ];
  for (const headers of tries) assert.deepEqual(await knock(headers), REFUSED, JSON.stringify(Object.keys(headers)));

  const run = await knock({ authorization: `Bearer ${secret}` });
  assert.equal(run.status, 200);
  // This database has no tables, and the answer names the steps that could not read theirs.
  assert.deepEqual([run.body.ok, run.body.failed], [false, ["events", "briefs", "watches"]]);
  // The job ran: it asked the database, and reports the mail it checked.
  assert.ok(run.work > 0);
  assert.deepEqual(run.body.mail, { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 });
  // The name a caller gives itself changes nothing either way.
  assert.equal((await knock({ authorization: `Bearer ${secret}`, "user-agent": "curl/8.5.0" })).status, 200);
});

test("a refusal says nothing about the job, and the secret is never in an answer", async () => {
  const secret = randomBytes(24).toString("base64url");
  process.env.CRON_SECRET = secret;
  asked = [];
  const refused = await GET(new Request(URL_OF_JOB, { headers: { "user-agent": "vercel-cron/1.0" } }));
  assert.equal(refused.status, 401);
  assert.equal(await refused.text(), JSON.stringify({ error: "Not allowed." }));
  const run = await GET(new Request(URL_OF_JOB, { headers: { authorization: `Bearer ${secret}` } }));
  assert.ok(!(await run.text()).includes(secret));
});
