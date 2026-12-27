import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";
import { serviceRows, serviceTrouble } from "@/lib/client/service";
import type { Profile, ServiceState } from "@/lib/types";

// What the owner reads at the bottom of Admin: did the jobs run, and what does the reading cost.
let jobs: { name: string; ran_at: string; failed: string[] }[] | null = [];
let failedNotices: { id: string; error?: string }[] | null = [];
/** When a conversation was read last, and what failed, the newest first. */
let lastRead: string | null = null;
let failures: { id?: string; error: string; status_changed_at: string; created_at?: string; /** The place of the recording. */ audio_path?: string }[] | null = [];
/** Recordings that have their lines, and when a recording was read last. */
let written: string[] = [];
let heard: string | null = null;
let answer: (() => Response) | null = null;
let asked: string[] = [];

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "unit-test";
process.env.OPENROUTER_BASE_URL = "http://model.invalid/api/v1";
process.env.OPENROUTER_API_KEY = "standin";
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/rest/v1/job_runs") return jobs ? Response.json(jobs) : Response.json({ code: "PGRST205", message: "no table" }, { status: 404 });
  const missing = () => Response.json({ code: "PGRST205", message: "no table" }, { status: 404 });
  if (url.pathname === "/rest/v1/notifications") {
    assert.equal(url.searchParams.get("status"), "eq.failed");
    return failedNotices ? Response.json(failedNotices) : missing();
  }
  if (url.pathname === "/rest/v1/audit_log") {
    const at = url.searchParams.has("object_id") ? heard : lastRead;
    return Response.json(at ? [{ at }] : []);
  }
  if (url.pathname === "/rest/v1/transcript_lines") return Response.json(written.map((event_id) => ({ event_id })));
  if (url.pathname === "/rest/v1/events" && url.searchParams.get("status") !== "eq.failed") return Response.json(heard ? [{ id: "read" }] : []);
  if (url.pathname === "/rest/v1/events") {
    const counted = url.searchParams.get("error") ?? "";
    const spoken = url.searchParams.get("audio_path") === "not.is.null";
    const found = failures?.filter((f) => counted.includes(f.error) && !!f.audio_path === spoken && f.status_changed_at > (url.searchParams.get("status_changed_at") ?? "").replace("gt.", ""));
    return found ? Response.json(found.slice(0, Number(url.searchParams.get("limit")))) : missing();
  }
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
  failedNotices = [];
  lastRead = null;
  failures = [];
  written = [];
  heard = null;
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

test("notices that fail have one row, the worst first", async () => {
  const daily = { name: "daily", ran_at: hoursAgo(0), failed: [] };
  const notices = async () => (await rows()).slice(1);
  jobs = [daily, { name: "notices", ran_at: hoursAgo(0), failed: [] }];
  failedNotices = [{ id: "1" }];
  assert.deepEqual(await notices(), ["! Notices: 1 did not go out in the last 24 hours"]);
  failedNotices = [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4", error: "no way left" }];
  assert.deepEqual(await notices(), ["! Notices: 3 did not go out in the last 24 hours"]);
  jobs[1].failed = ["notices"];
  assert.match((await notices()).join(), /^! Notices: Did not go out today at \d{1,2}:\d\d [AP]M$/);
  jobs[1].ran_at = hoursAgo(2.1);
  assert.match((await notices()).join(), /^! Notices: Have not gone out since [^!]*$/);
  jobs = [daily];
  failedNotices = null;
  assert.deepEqual(await notices(), []);
});

test("the owner reads when reading fails for everybody, and it goes once one was read again", async () => {
  jobs = null;
  const [STOPPED, SLIP, BROKEN] = ["This is not working right now. Tell your admin.", "We could not read this conversation.", "This file could not be read. Ask for another copy."];
  const row = async (errors: string[]) => {
    failures = errors.map((error, i) => ({ error, status_changed_at: hoursAgo(1 + i) }));
    return (await rows()).join();
  };
  const stopped = "! Reading: Stopped. Check the account at OpenRouter.";
  const failing = "! Reading: The last 3 conversations could not be read.";
  assert.equal(await row([]), "");
  assert.equal(await row([STOPPED]), stopped);
  assert.equal(await row([STOPPED, SLIP, SLIP]), stopped);
  assert.equal(await row([SLIP, SLIP]), "");
  // An account that is turned down is said although something else went wrong after it.
  assert.equal(await row([SLIP, STOPPED, SLIP]), stopped);
  assert.equal(await row([SLIP, STOPPED]), stopped);
  assert.equal(await row([SLIP, SLIP, SLIP]), failing);
  assert.equal(await row(["This is not set up yet. Tell your admin."]), stopped);
  assert.equal(await row([BROKEN, BROKEN, BROKEN, BROKEN]), "");
  // One was read in between: only what failed after it counts.
  lastRead = hoursAgo(2.5);
  assert.equal(await row([SLIP, SLIP, SLIP]), "");
  lastRead = hoursAgo(0.5);
  assert.equal(await row([STOPPED, STOPPED, STOPPED]), "");
  failures = null;
  assert.deepEqual(await rows(), []);
});

test("hm2-4: recordings are judged by themselves, and a text that was read does not take their sign away", async () => {
  jobs = null;
  const [STOPPED, SLIP] = ["This is not working right now. Tell your admin.", "We could not read this conversation."];
  const recording = (error: string, hours: number, id = String(hours)) => ({ id, error, status_changed_at: hoursAgo(hours), audio_path: "a/call.m4a" });
  const stopped = "! Recordings: Stopped. Check the account at AssemblyAI.";
  const reading = "! Reading: Stopped. Check the account at OpenRouter.";
  failures = [recording(STOPPED, 3)];
  assert.deepEqual(await rows(), [stopped]);
  lastRead = hoursAgo(1);
  assert.deepEqual(await rows(), [stopped]);
  // A recording was read before it, and then after it.
  heard = hoursAgo(4);
  assert.deepEqual(await rows(), [stopped]);
  heard = hoursAgo(2);
  assert.deepEqual(await rows(), []);
  heard = null;
  // Written out, and then the reading was turned down: that is the other account, and a text that was read clears it.
  written = ["3"];
  assert.deepEqual(await rows(), []);
  lastRead = hoursAgo(5);
  assert.deepEqual(await rows(), [reading]);
  // Both.
  failures = [recording(STOPPED, 2), recording(STOPPED, 3)];
  assert.deepEqual(await rows(), [reading, stopped]);
  written = [];
  failures = [recording(SLIP, 1), recording(SLIP, 2)];
  assert.deepEqual(await rows(), []);
  failures.push(recording(SLIP, 3));
  assert.deepEqual(await rows(), ["! Recordings: The last 3 recordings could not be read."]);
});

test("hm2-4: a later recording that was written out, or that had no speech, takes the sign of recordings away", async () => {
  jobs = null;
  const [STOPPED, SILENT] = ["This is not working right now. Tell your admin.", "There is no speech in this recording. Ask for another copy."];
  const recording = (id: string, error: string, failed: number, added = failed) => ({ id, error, status_changed_at: hoursAgo(failed), created_at: hoursAgo(added), audio_path: "a/call.m4a" });
  const stopped = "! Recordings: Stopped. Check the account at AssemblyAI.";
  const reading = "! Reading: Stopped. Check the account at OpenRouter.";
  // Written out after the refusal, and only its reading was turned down: one account to check, not two.
  failures = [recording("later", STOPPED, 1, 2), recording("refused", STOPPED, 3)];
  written = ["later"];
  assert.deepEqual(await rows(), [reading]);
  // Added before the refusal: its lines can be older than that, and Try again does not write it out anew.
  failures = [recording("later", STOPPED, 1, 4), recording("refused", STOPPED, 3)];
  assert.deepEqual(await rows(), [reading, stopped]);
  written = [];
  failures = [recording("silent", SILENT, 1), recording("refused", STOPPED, 3)];
  assert.deepEqual(await rows(), []);
  failures = [recording("refused", STOPPED, 1), recording("silent", SILENT, 3)];
  assert.deepEqual(await rows(), [stopped]);
  // By itself it is no trouble of the service.
  failures = [recording("a", SILENT, 1), recording("b", SILENT, 2), recording("c", SILENT, 3)];
  assert.deepEqual(await rows(), []);
});

test("ep2-2: Today says in one sentence each what does not work, and nothing of what does", () => {
  const now = hoursAgo(0);
  const daily = { ran_at: now, late: false, failed: [] as string[] };
  const at = /\d{1,2}:\d\d [AP]M/g;
  const said = (state: Omit<ServiceState, "cost">) => serviceTrouble(state, TZ).map((words) => words.replace(at, "9:00 AM"));
  assert.deepEqual(said({ daily, notices_since: null, notices_failed_at: null, notices_unsent: 0 }), []);
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ daily, reading: "stopped", recordings: "stopped" }), ["Reading stopped. Check the account at OpenRouter.", "Recordings stopped. Check the account at AssemblyAI."]);
  assert.deepEqual(said({ daily, reading: "failing", recordings: "failing" }), ["The last 3 conversations could not be read.", "The last 3 recordings could not be read."]);
  assert.deepEqual(said({ notices_since: hoursAgo(100) })[0].replace(/\w{3}, \w{3} \d+/, "Mon, Dec 21"), "Notices have not gone out since Mon, Dec 21, 9:00 AM.");
  assert.deepEqual(said({ notices_failed_at: now }), ["Notices did not go out today at 9:00 AM."]);
  assert.deepEqual([said({ notices_unsent: 1 }), said({ notices_unsent: 3 })], [["1 notice did not go out in the last 24 hours."], ["3 notices did not go out in the last 24 hours."]]);
  assert.deepEqual(said({ daily: { ...daily, failed: ["mail"] } }), ["The daily check ran today at 9:00 AM. Email did not work."]);
  // Late or never run: Today has its own sentence for that.
  assert.deepEqual([said({ daily: { ...daily, late: true } }), said({ daily: null })], [[], []]);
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
