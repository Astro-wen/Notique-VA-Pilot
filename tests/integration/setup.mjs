// What the integration tests share: the guard that keeps them on a local database, the build, the app process,
// the three people of a run, and the calls a browser would make.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The app of a test run listens here. INT_PORT moves it when 3111 is taken. */
export const PORT = Number(process.env.INT_PORT || 3111);
export const APP = `http://127.0.0.1:${PORT}`;

const MIGRATION = "supabase/migrations/20261223000000_client_contacts_mail.sql";

/** A reason not to run at all. Printed as it is, with exit code 2. */
export class Refusal extends Error {}

/**
 * The local database settings, or a Refusal. Without NEXT_PUBLIC_SUPABASE_URL the app falls back to the
 * production database (lib/config.ts), so nothing here runs unless that variable names this machine.
 */
export function localSettings() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  if (!url.startsWith("http://127.0.0.1") || host !== "127.0.0.1") {
    throw new Refusal(
      [
        "Refusing to run: these tests create and delete people and mail, so they only run against a local database.",
        url ? "NEXT_PUBLIC_SUPABASE_URL does not start with http://127.0.0.1." : "NEXT_PUBLIC_SUPABASE_URL is not set, and the app would then use the production database.",
        "Load the local settings first:  set -a && . <your local.env> && set +a",
      ].join("\n"),
    );
  }
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "";
  const secretKey = process.env.SUPABASE_SECRET_KEY || "";
  if (!publishableKey || !secretKey) {
    throw new Refusal("Refusing to run: NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY of the local database are needed.");
  }
  return { url, publishableKey, secretKey };
}

/** The service key client. Test set up and reading results only. It is never a way to sign in. */
export function serviceClient(settings) {
  return createClient(settings.url, settings.secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Refuses to run on a local database without the client contacts and email tables. */
export async function requireMailTables(admin) {
  const res = await admin.from("client_contacts").select("id").limit(1);
  if (!res.error) return;
  throw new Refusal(
    [
      "Refusing to run: the client contacts and email tables are missing in the local database. Apply the migration first:",
      `  psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f ${MIGRATION}`,
      `  psql "$LOCAL_DB_URL" -c "notify pgrst, 'reload schema'"`,
    ].join("\n"),
  );
}

/**
 * Brings the local database up to the newest version of everything added since the mail tables. Only with LOCAL_DB_URL, and only on this machine. Each migration can run any number of times.
 */
export function applyLaterMigrations() {
  const url = process.env.LOCAL_DB_URL;
  if (!url) return;
  if (new URL(url).hostname !== "127.0.0.1") throw new Refusal("Refusing to run: LOCAL_DB_URL does not name this machine.");
  for (const file of ["20261224000000_user_answer_day.sql", "20261225000000_deal_type_both.sql", "20261226010000_notices.sql", "20261226020000_contact.sql", "20261226030000_accounts.sql", "20261226040000_requests.sql", "20261226050000_drafts.sql", "20261226060000_user_notes.sql", "20261226070000_closed.sql", "20261226080000_late_day.sql"]) {
    const done = spawnSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-f", path.join(ROOT, "supabase/migrations", file), "-c", "notify pgrst, 'reload schema'"], { encoding: "utf8" });
    if (done.status !== 0) throw new Refusal(`The migration ${file} could not be applied. ${(done.stderr || done.error?.message || "").trim()}`);
  }
}

function scriptFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...scriptFiles(full));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

/**
 * True when .next was built for this database. Next writes NEXT_PUBLIC_SUPABASE_URL into the server code
 * when it builds, so a build made with other settings keeps talking to that other database whatever the
 * environment says when it starts.
 */
export function builtFor(url) {
  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) return false;
  // The address the app falls back to when the variable is missing at build time.
  const fallbacks = fs.readFileSync(path.join(ROOT, "lib", "config.ts"), "utf8").match(/https:\/\/[a-z0-9-]+\.supabase\.co/g) ?? [];
  let found = false;
  for (const file of scriptFiles(path.join(ROOT, ".next", "server"))) {
    const text = fs.readFileSync(file, "utf8");
    if (fallbacks.some((address) => text.includes(address))) return false;
    if (text.includes(url)) found = true;
  }
  return found;
}

/**
 * What the daily job of this run's app answers to. The job runs for nobody without a secret, so the app gets one
 * of its own, made here on every run and never written down. A cron secret of this shell is not used.
 */
export const CRON_SECRET = randomBytes(24).toString("base64url");

/** The headers Vercel Cron sends to the daily job. */
export function cronHeaders() {
  return { authorization: `Bearer ${CRON_SECRET}`, "user-agent": "vercel-cron/1.0" };
}

/** The variables a build or the app gets. Nothing else of this shell reaches them: no mail key, no cron secret, no site address. */
function cleanEnv(settings, extra = {}) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? os.homedir(),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: settings.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: settings.publishableKey,
    SUPABASE_SECRET_KEY: settings.secretKey,
    ...extra,
  };
}

/** The newest change among the files a build is made from. */
function newestSource() {
  let newest = 0;
  const walk = (target) => {
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory()) {
      newest = Math.max(newest, stat.mtimeMs);
      return;
    }
    for (const entry of fs.readdirSync(target)) walk(path.join(target, entry));
  };
  for (const name of ["app", "components", "lib", "next.config.ts", "package.json", "tsconfig.json"]) walk(path.join(ROOT, name));
  return newest;
}

/** Builds when there is no build, when it was made for another database, when the code changed since, or when asked. */
export function ensureBuild(settings, force = false) {
  const builtAt = fs.statSync(path.join(ROOT, ".next", "BUILD_ID"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  // A test that passes against yesterday's build proves nothing about today's code.
  if (!force && builtFor(settings.url) && builtAt >= newestSource()) return false;
  console.log("Building the app for the local database (about a minute) ...");
  const res = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: ROOT, env: cleanEnv(settings), encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`The build failed.\n${`${res.stdout ?? ""}\n${res.stderr ?? ""}`.split("\n").slice(-30).join("\n")}`);
  }
  if (!builtFor(settings.url)) throw new Refusal("Refusing to run: the build does not point at the local database.");
  return true;
}

async function answers(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.status > 0;
  } catch {
    return false;
  }
}

/**
 * Starts the built app as one process on PORT, with the stand in as its AI. APP_ORIGIN is left unset on purpose,
 * so the app has to find its own address, as it does on a plain local run. Without a stand in the app talks to the
 * real model, with what `extra` holds for that (tests/journey).
 */
export async function startApp(settings, standinUrl, extra = {}) {
  if (await answers(`${APP}/api/version`)) {
    throw new Refusal(`Refusing to run: something already answers on port ${PORT}. Stop it, or set INT_PORT to a free port.`);
  }
  const logPath = process.env.INT_APP_LOG || path.join(os.tmpdir(), `notique-int-app-${PORT}.log`);
  const log = fs.openSync(logPath, "w");
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], {
    cwd: ROOT,
    env: cleanEnv(settings, { NODE_ENV: "production", PRACTICE_MAIL: "on", ...(standinUrl ? { OPENROUTER_BASE_URL: standinUrl, OPENROUTER_API_KEY: "standin" } : {}), CRON_SECRET, ...extra }),
    stdio: ["ignore", log, log],
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const stop = async () => {
    if (exited) return;
    // Exactly the process started here.
    child.kill("SIGTERM");
    for (let i = 0; i < 50 && !exited; i += 1) await sleep(100);
    if (!exited) child.kill("SIGKILL");
  };
  for (let i = 0; i < 150; i += 1) {
    if (exited) break;
    if (await answers(`${APP}/api/version`)) return { pid: child.pid, logPath, stop };
    await sleep(200);
  }
  await stop();
  const tail = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8").split("\n").slice(-20).join("\n") : "";
  throw new Error(`The app did not start on port ${PORT}.\n${tail}`);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The time zone in which it is 22:00 something right now. Every email of the current story day is out by then
 * (none is later than 21:30) and the next one is hours away, so what the practice mailbox holds does not
 * depend on when the test runs.
 */
export function zoneAtTen(now = new Date()) {
  for (let offset = -14; offset <= 12; offset += 1) {
    const tz = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset < 0 ? "-" : "+"}${Math.abs(offset)}`;
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(now));
    if (hour === 22) return tz;
  }
  throw new Error("No time zone has 22:00 right now.");
}

/**
 * Three people for one run: a VA, the user Jarvis Cole, and a VA who does not serve Jarvis.
 * The addresses carry the run's timestamp, so a shared database needs no reset. Passwords are made here and never written down.
 */
export async function makePeople(admin, timezone) {
  const run = Date.now();
  const make = async (label, name, role, zone) => {
    const email = `${label}.${run}@notique-test.example`;
    const password = randomBytes(24).toString("base64url");
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error(`Could not create ${label}: ${created.error?.message ?? "no user"}`);
    const id = created.data.user.id;
    // Onboarded already, so no first visit tour covers a screen.
    const row = await admin.from("profiles").insert({ id, email, name, role, timezone: zone, onboarded_at: new Date().toISOString() });
    if (row.error) throw new Error(`Could not create the profile of ${label}: ${row.error.message}`);
    return { id, email, name, role, password, token: "" };
  };
  const va = await make("va", "Patrick Lane", "va", "America/Los_Angeles");
  const user = await make("user", "Jarvis Cole", "agent", timezone);
  const other = await make("other", "Robin Hale", "va", "America/Los_Angeles");
  const link = await admin.from("assignments").insert({ va_id: va.id, agent_id: user.id });
  if (link.error) throw new Error(`Could not assign the VA: ${link.error.message}`);
  return { run, va, user, other };
}

/** Signs in the way the browser does: email and password, with the publishable key. */
export async function signIn(settings, person) {
  const client = createClient(settings.url, settings.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const res = await client.auth.signInWithPassword({ email: person.email, password: person.password });
  if (res.error || !res.data.session) throw new Error(`Sign in failed for ${person.name}: ${res.error?.message ?? "no session"}`);
  person.token = res.data.session.access_token;
  return person.token;
}

/**
 * Removes the people of a run. The user goes first: everything a user owns goes with them, and the VAs are then free to go.
 * The audit log is tied to nobody, so the rows this run wrote are removed by the ids they name.
 */
export async function removePeople(admin, people) {
  const persons = [people?.user, people?.va, people?.other].filter((person) => person?.id);
  const ids = persons.map((person) => person.id);
  const userId = people?.user?.id;
  if (userId) {
    // The ledger keeps the id of a conversation that was deleted. Before the migration it does not exist, and that is fine.
    for (const [table, column] of [["projects", "id"], ["events", "id"], ["tasks", "id"], ["mail_messages", "batch_id"]]) {
      try {
        const rows = await allRows(() => admin.from(table).select(column).eq("agent_id", userId).order(column));
        ids.push(...rows.map((row) => row[column]).filter(Boolean));
      } catch {
        // Nothing to add from a table that cannot be read.
      }
    }
  }
  for (const person of persons) {
    const res = await admin.auth.admin.deleteUser(person.id);
    if (res.error) console.error(`Could not remove ${person.email}: ${res.error.message}`);
  }
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 100) {
    const part = unique.slice(i, i + 100).join(",");
    const res = await admin.from("audit_log").delete().or(`actor_id.in.(${part}),object_id.in.(${part})`);
    if (res.error) console.error(`Could not tidy the audit log: ${res.error.message}`);
  }
}

/** One call to /api/rpc, exactly as the browser makes it. */
export async function rpc(person, fn, args = {}) {
  const headers = { "content-type": "application/json" };
  if (person?.token) headers.authorization = `Bearer ${person.token}`;
  const res = await fetch(`${APP}/api/rpc`, { method: "POST", headers, body: JSON.stringify({ fn, args }) });
  const body = await res.json().catch(() => null);
  return { status: res.status, data: body?.data ?? null, error: typeof body?.error === "string" ? body.error : null };
}

/** A call that must work. Returns its data. */
export async function call(person, fn, args = {}) {
  const res = await rpc(person, fn, args);
  if (res.status !== 200) throw new Error(`${fn} answered ${res.status}: ${res.error ?? "no message"}`);
  return res.data;
}

/** Every row of a query, in pages, because the database hands out at most 1000 rows at a time. */
export async function allRows(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const res = await build().range(from, from + 999);
    if (res.error) throw new Error(`Read failed: ${res.error.message}`);
    out.push(...(res.data ?? []));
    if ((res.data ?? []).length < 1000) return out;
  }
}

/**
 * Runs the steps of a test one after another and keeps count. A check that fails is recorded and the step goes on,
 * so one run shows everything that is wrong.
 */
export function createRunner() {
  const steps = [];
  return {
    async step(number, title, body) {
      const failures = [];
      let checks = 0;
      const check = (label, test) => {
        checks += 1;
        try {
          test();
        } catch (err) {
          failures.push(`${label}\n      ${String(err?.message ?? err).split("\n").slice(0, 12).join("\n      ")}`);
        }
      };
      const started = Date.now();
      try {
        await body(check);
      } catch (err) {
        failures.push(`The step stopped: ${String(err?.stack ?? err).split("\n").slice(0, 6).join("\n      ")}`);
      }
      steps.push({ number, title, checks, failures });
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${failures.length ? "FAIL" : "ok  "} ${String(number).padStart(2)}  ${title}  (${checks} checks, ${seconds} s)`);
      for (const failure of failures) console.log(`      ${failure}`);
    },
    summary() {
      const failed = steps.filter((s) => s.failures.length > 0);
      const checks = steps.reduce((sum, s) => sum + s.checks, 0);
      const wrong = steps.reduce((sum, s) => sum + s.failures.length, 0);
      console.log("");
      console.log(`${steps.length} steps, ${steps.length - failed.length} passed, ${failed.length} failed. ${checks} checks, ${wrong} failed.`);
      if (failed.length) console.log(`Failed steps: ${failed.map((s) => s.number).join(", ")}`);
      return failed.length === 0;
    },
  };
}

export function loadBrowser() {
  try {
    return createRequire(import.meta.url)("playwright").chromium;
  } catch {
    throw new Refusal("Playwright for Node is not installed where this test can find it. Install it, or put its folder in NODE_PATH.");
  }
}

/** Runs a test and ends with 0 when all of it passed, 1 when something failed, and 2 when it refused to run. */
export function runMain(main) {
  main().then(
    (ok) => process.exit(ok ? 0 : 1),
    (err) => {
      if (err instanceof Refusal) {
        console.error(err.message);
        process.exit(2);
      }
      console.error(err);
      process.exit(1);
    },
  );
}
