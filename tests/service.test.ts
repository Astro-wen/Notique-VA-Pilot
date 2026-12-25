import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { serviceRows } from "@/lib/client/service";
import type { Profile, ServiceState } from "@/lib/types";

// What the owner reads at the bottom of Admin: did the jobs run, and what does the reading cost.
let jobs: { name: string; ran_at: string; failed: string[] }[] | null = [];
let answer: (() => Response) | null = null;
let asked: string[] = [];

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
process.env.OPENROUTER_BASE_URL = "http://model.invalid/api/v1";
process.env.OPENROUTER_API_KEY = "standin";
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/rest/v1/job_runs") return jobs ? Response.json(jobs) : Response.json({ code: "PGRST205", message: "no table" }, { status: 404 });
  asked.push(url.href);
  if (!answer) throw new TypeError("fetch failed");
  return answer();
};

const { handlers } = await import("@/lib/server/rpc");
const read = (role: Profile["role"] = "admin") => handlers.adminService({ profile: { id: randomUUID(), role } as Profile }, {}) as Promise<ServiceState>;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600 * 1000).toISOString();
const TZ = "America/Los_Angeles";
const rows = async () => serviceRows(await read(), TZ).map((r) => `${r.warn ? "! " : ""}${r.label}: ${r.text}`);
const key = (data: Record<string, unknown>) => () => Response.json({ data });

beforeEach(() => {
  jobs = [];
  answer = null;
  asked = [];
});

test("the daily check says when it ran, and is amber when it did not", async () => {
  assert.deepEqual(await rows(), ["! Daily check: Has not run yet"]);
  jobs = [{ name: "daily", ran_at: hoursAgo(0), failed: [] }];
  assert.match((await rows())[0], /^Daily check: Ran today at \d{1,2}:\d\d [AP]M$/);
  jobs = [{ name: "daily", ran_at: hoursAgo(25), failed: [] }];
  assert.match((await rows())[0], /^Daily check: Ran /);
  jobs = [{ name: "daily", ran_at: hoursAgo(27), failed: ["mail"] }];
  assert.match((await rows())[0], /^! Daily check: Has not run since (yesterday|\w{3}, \w{3} \d+)$/);
  jobs = [{ name: "daily", ran_at: hoursAgo(80), failed: [] }];
  assert.match((await rows())[0], /^! Daily check: Has not run since \w{3}, \w{3} \d+$/);
});

test("a step that failed is named in plain words", async () => {
  const said = async (failed: string[]) => {
    jobs = [{ name: "daily", ran_at: hoursAgo(0), failed }];
    const [row] = await rows();
    assert.match(row, /^! Daily check: Ran today at /);
    return row.split("M. ")[1];
  };
  assert.equal(await said(["mail"]), "Email did not work.");
  assert.equal(await said(["events", "briefs"]), "Reading and morning brief did not work.");
  assert.equal(await said(["events", "mail", "watches"]), "Reading, email and watches did not work.");
  assert.equal(await said(["something new"]), "One step did not work.");
});

test("notices have a row only when they stand still", async () => {
  const daily = { name: "daily", ran_at: hoursAgo(0), failed: [] };
  jobs = [daily, { name: "notices", ran_at: hoursAgo(1.9), failed: [] }];
  assert.equal((await rows()).length, 1);
  jobs = [daily, { name: "notices", ran_at: hoursAgo(2.1), failed: [] }];
  assert.match((await rows())[1], /^! Notices: Have not gone out since (yesterday at )?\d{1,2}:\d\d [AP]M$/);
  jobs = [daily, { name: "notices", ran_at: hoursAgo(100), failed: [] }];
  assert.match((await rows())[1], /^! Notices: Have not gone out since \w{3}, \w{3} \d+, \d{1,2}:\d\d [AP]M$/);
});

test("the cost comes from the answer about the key, with what its limit leaves", async () => {
  jobs = null;
  // Runs that cannot be read are no runs that did not happen: only the cost has a row.
  answer = key({ usage_monthly: 3.2000362, limit: null, limit_remaining: null });
  assert.deepEqual(await rows(), ["Reading and drafts, this month: $3.20"]);
  assert.deepEqual(asked, ["http://model.invalid/api/v1/key"]);
  answer = key({ usage_monthly: 3.2, limit: 10, limit_remaining: 6.8 });
  assert.deepEqual(await rows(), ["Reading and drafts, this month: $3.20, $6.80 left"]);
  answer = key({ usage_monthly: 8.1, limit: 10, limit_remaining: 1.9 });
  assert.deepEqual(await rows(), ["! Reading and drafts, this month: $8.10, $1.90 left"]);
});

test("without an answer about the key there is no cost row", async () => {
  jobs = null;
  for (const none of [null, () => new Response("not here", { status: 404 }), () => Response.json({ error: { message: "no" } }, { status: 401 }), key({}), key({ usage_monthly: "3" })]) {
    answer = none;
    assert.deepEqual(await rows(), []);
  }
});

test("only an admin reads it", async () => {
  await assert.rejects(read("va"), { status: 403 });
  await assert.rejects(read("agent"), { status: 403 });
  assert.deepEqual(asked, []);
});
