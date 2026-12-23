// What the app does before the client contacts and email migration is applied: every old screen keeps working
// and every new feature says it is not set up yet. Run it once, before applying the migration locally.
//
//   set -a && . <local.env> && set +a
//   node --import ./tests/alias-hooks.mjs --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/integration/premigration.mjs
//
// It skips itself when the tables already exist. To run it again after the migration, on a LOCAL database only,
// remove the four tables first and tell PostgREST, then apply the migration again when it has passed:
//
//   psql "$LOCAL_DB_URL" -c "drop table public.mail_senders, public.mail_messages, public.mailboxes, public.client_contacts;"
//   psql "$LOCAL_DB_URL" -c "notify pgrst, 'reload schema'"
//
// These two statements are a comment on purpose. As a file somebody could paste them into production.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { APP, Refusal, call, createRunner, ensureBuild, localSettings, mailTablesExist, makePeople, removePeople, rpc, serviceClient, signIn, startApp } from "./setup.mjs";
import { startStandin } from "./standin.mjs";

const NOT_SET_UP = "Email and client contacts are not set up yet. Ask your admin to run the client contacts and email migration in Supabase.";

async function main() {
  const settings = localSettings();
  const admin = serviceClient(settings);
  if (await mailTablesExist(admin)) {
    console.log("Skipped: the client contacts and email tables already exist in this database, so there is no before the migration left to test.");
    return true;
  }

  ensureBuild(settings, process.argv.includes("--build"));
  const standin = await startStandin(0);
  let app = null;
  let people = null;
  const runner = createRunner();
  const { step } = runner;

  try {
    app = await startApp(settings, standin.url);
    people = await makePeople(admin, "America/Los_Angeles");
    const { va, user } = people;
    for (const person of [va, user]) await signIn(settings, person);
    console.log(`App on ${APP} (pid ${app.pid}), run ${people.run}, the four new tables are missing.`);
    const refusal = (res) => `${res.status} ${res.error}`;
    let card = null;

    await step(1, "Cards work as before, and say nothing about contacts", async (check) => {
      card = await call(va, "createProject", { agent_id: user.id, client_name: "Dana Whitfield", deal_type: "buyer" });
      const asVa = await rpc(va, "getProject", { project_id: card.id });
      const asUser = await rpc(user, "getProject", { project_id: card.id });
      check("getProject works for the VA and contacts is null", () => assert.deepEqual([asVa.status, asVa.data?.contacts], [200, null], asVa.error ?? ""));
      check("getProject works for the user and contacts is null", () => assert.deepEqual([asUser.status, asUser.data?.contacts], [200, null], asUser.error ?? ""));
      const renamed = await rpc(va, "updateProject", { project_id: card.id, client_name: "Dana M. Whitfield" });
      const again = await call(user, "getProject", { project_id: card.id });
      check("updateProject still saves a name change", () => assert.deepEqual([renamed.status, renamed.data?.client_name, again.project.client_name], [200, "Dana M. Whitfield", "Dana M. Whitfield"]));
      const list = await rpc(user, "listProjects", {});
      check("listProjects works", () => assert.deepEqual([list.status, list.data?.map((p) => [p.client_name, p.failed_events])], [200, [["Dana M. Whitfield", 0]]]));
    });

    await step(2, "The queue and the sidebar work, with no email in them", async (check) => {
      const queue = await rpc(va, "vaQueue", { agent_id: user.id });
      check("vaQueue works and counts zero email", () => assert.deepEqual([queue.status, queue.data?.sources?.email], [200, { count_week: 0, last_at: null }], queue.error ?? ""));
      const counts = await rpc(va, "vaCounts", { agent_id: user.id });
      check("vaCounts.mail is 0", () => assert.deepEqual([counts.status, counts.data?.mail], [200, 0], counts.error ?? ""));
    });

    await step(3, "The Email card stays hidden", async (check) => {
      const status = await rpc(va, "mailStatus", { agent_id: user.id });
      check("mailStatus says not available, and is not an error", () => {
        assert.equal(status.status, 200, status.error ?? "");
        assert.deepEqual(status.data, { available: false, mailbox: null, senders: [], projects_with_email: 0, projects_total: 0 });
      });
    });

    await step(4, "Every new action says it is not set up yet", async (check) => {
      // Well formed arguments on purpose: bad input is refused with its own sentence before any table is read.
      const calls = [
        ["addClientContact", user, { project_id: card.id, kind: "email", value: "dana.whitfield@fernmail.example" }],
        ["addClientContact", va, { project_id: card.id, kind: "phone", value: "310 555 0123" }],
        ["removeClientContact", va, { project_id: card.id, contact_id: randomUUID() }],
        ["connectMailbox", va, { agent_id: user.id }],
        ["disconnectMailbox", va, { agent_id: user.id }],
        ["checkMail", va, { agent_id: user.id }],
        ["resolveMailSender", va, { agent_id: user.id, email: "dana.whitfield@fernmail.example", action: "add", project_id: card.id }],
        ["resolveMailSender", va, { agent_id: user.id, email: "dana.whitfield@fernmail.example", action: "dismiss" }],
      ];
      for (const [fn, who, args] of calls) {
        const res = await rpc(who, fn, args);
        check(`${fn}${args.action ? ` (${args.action})` : args.kind ? ` (${args.kind})` : ""} answers 503 with the sentence`, () => assert.equal(refusal(res), `503 ${NOT_SET_UP}`));
      }
    });

    await step(5, "The daily job runs as before", async (check) => {
      const cron = await fetch(`${APP}/api/cron/daily`, { headers: { "user-agent": "vercel-cron/1.0" } });
      const body = await cron.json().catch(() => null);
      check("200 with zeros under mail", () => {
        assert.equal(cron.status, 200);
        assert.equal(body?.ok, true);
        assert.deepEqual(body?.mail, { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 });
        assert.deepEqual(Object.keys(body ?? {}), ["ok", "events", "briefs", "mail", "watches"]);
      });
    });
  } finally {
    if (app) await app.stop();
    await standin.close();
    if (people) await removePeople(admin, people);
  }
  return runner.summary();
}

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
