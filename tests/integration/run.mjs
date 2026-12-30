// The integration test of client contacts and the email source: real Postgres, real sign in, real PostgREST,
// real HTTP between the app and its own practice mailbox. Only the AI is a stand in.
//
//   set -a && . <local.env> && set +a && npm run test:int            add -- --build to build first
//
// It refuses to run unless NEXT_PUBLIC_SUPABASE_URL starts with http://127.0.0.1. It makes its own three people
// and removes them at the end, so a shared local database needs no reset.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makePhone, makeSiteKey } from "../phone.mjs";
import { APP, applyLaterMigrations, allRows, call, createRunner, cronHeaders, ensureBuild, localSettings, makePeople, removePeople, requireMailTables, rpc, runMain, serviceClient, signIn, sleep, startApp, zoneAtTen } from "./setup.mjs";
import { startStandin } from "./standin.mjs";

// What components/TaskThread.tsx (Linked) turns into a link.
const LINKED = /((?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,;:!?'"])/;
const NEW_TABLES = ["client_contacts", "mailboxes", "mail_messages", "mail_senders"];
const NOT_ASSIGNED = "This User is not assigned to you.";
const STAFF_ONLY = "This action is only available to the VA team.";
const CHECKED_A_MOMENT_AGO = "Try again in a minute.";
const BEING_CHECKED = "Email is already being checked.";
const PRIYA = "Priya Nair (first-harbor-lending.example)";
const PRIYA_FOOTER_WORDS = "NMLS ID 2209417";

async function main() {
  const settings = localSettings();
  const admin = serviceClient(settings);
  await requireMailTables(admin);
  applyLaterMigrations();

  // The app's own modules are loaded only now, after the guard: lib/config.ts reads the database address when it is loaded.
  const { PRACTICE_SCRIPT, practiceId, practiceMailbox } = await import("@/lib/server/mail/practice/content");
  const { PRACTICE_PEOPLE } = await import("@/lib/server/mail/practice/people");
  const { senderKey } = await import("@/lib/server/mail/model");
  const { mintPracticeToken } = await import("@/lib/server/mail/token");
  const { createMcpClient } = await import("@/lib/server/mail/mcp");
  const { addressQuery, getThread, searchThreadIds } = await import("@/lib/server/mail/gmail");

  ensureBuild(settings, process.argv.includes("--build"));
  const standin = await startStandin(0);
  let app = null;
  let people = null;
  const runner = createRunner();
  // Where the stand in for the push services writes what it was sent, and reads what it answers.
  const pushDir = fs.mkdtempSync(path.join(os.tmpdir(), "notique-int-push-"));
  const { step } = runner;

  try {
    fs.writeFileSync(path.join(pushDir, "sent"), "");
    fs.writeFileSync(path.join(pushDir, "answer"), "201");
    app = await startApp(settings, standin.url, {
      VAPID_PRIVATE_KEY: makeSiteKey(),
      PUSH_SENT: path.join(pushDir, "sent"),
      PUSH_ANSWER: path.join(pushDir, "answer"),
      NODE_OPTIONS: `--import=${new URL("push-services.mjs", import.meta.url).href}`,
    });
    const tz = zoneAtTen();
    people = await makePeople(admin, tz);
    const { va, user, other } = people;
    for (const person of [va, user, other]) await signIn(settings, person);
    console.log(`App on ${APP} (pid ${app.pid}), stand in on ${standin.url}, run ${people.run}, the user's time zone is ${tz}.`);

    const address = (key) => PRACTICE_PEOPLE[key].email;
    const idOf = (key) => practiceId(user.id, key);
    const keyOf = new Map(PRACTICE_SCRIPT.map((entry) => [practiceId(user.id, entry.key), entry.key]));
    const cards = {};

    /* ---------- what a step reads ---------- */

    const mailStatus = () => call(va, "mailStatus", { agent_id: user.id });

    /** "Wait": until no check is running. Throws when one ends with an error sentence nobody expected. */
    async function settle() {
      const end = Date.now() + 150000;
      for (;;) {
        const status = await mailStatus();
        if (!status.mailbox?.syncing) return status;
        if (Date.now() > end) throw new Error("The check did not end within 150 seconds.");
        await sleep(250);
      }
    }

    async function mailboxRow() {
      const res = await admin.from("mailboxes").select("*").eq("agent_id", user.id).maybeSingle();
      if (res.error) throw new Error(res.error.message);
      return res.data;
    }

    /** Moves the last check ten minutes into the past, so Check now is accepted again. */
    async function rewind() {
      const res = await admin.from("mailboxes").update({ last_sync_at: new Date(Date.now() - 600000).toISOString() }).eq("agent_id", user.id);
      if (res.error) throw new Error(res.error.message);
    }

    /** "Travel N days": the connect date moves back, so N more story days are out. */
    async function travel(days) {
      const box = await mailboxRow();
      const res = await admin
        .from("mailboxes")
        .update({ connected_at: new Date(Date.parse(box.connected_at) - days * 86400000).toISOString(), last_sync_at: new Date(Date.now() - 600000).toISOString() })
        .eq("agent_id", user.id);
      if (res.error) throw new Error(res.error.message);
    }

    /** Check now, then wait. */
    async function checkNow() {
      await rewind();
      const started = await call(va, "checkMail", { agent_id: user.id });
      assert.equal(started.mailbox.syncing, true, "checkMail answers with syncing true");
      return settle();
    }

    /** The story messages that are out right now, by the same rule the practice mailbox uses. */
    async function released() {
      const box = await mailboxRow();
      const now = new Date();
      const iat = Math.floor(now.getTime() / 1000);
      const identity = { sub: user.id, email: box.address, name: user.name, tz, t0: box.connected_at, iat, exp: iat + 600 };
      return practiceMailbox(identity, now).flatMap((thread) => thread.messages);
    }

    /** The keys of the released messages that involve one of these addresses. This is the mail that must be on a card. */
    async function clientKeys(addresses) {
      const wanted = new Set(addresses);
      return (await released())
        .filter((m) => [m.from, ...m.to, ...m.cc].some((party) => wanted.has(party.email)))
        .map((m) => m.key)
        .sort();
    }

    /** Everything the checks look at, read with the service key. */
    async function snapshot() {
      const events = await allRows(() => admin.from("events").select("*").eq("agent_id", user.id).eq("source", "email").order("created_at").order("id"));
      const ledger = await allRows(() => admin.from("mail_messages").select("*").eq("agent_id", user.id).order("created_at").order("id"));
      const senders = await allRows(() => admin.from("mail_senders").select("*").eq("agent_id", user.id).order("sender_key"));
      const everyEvent = await allRows(() => admin.from("events").select("id").eq("agent_id", user.id).order("id"));
      const ids = everyEvent.map((e) => e.id);
      const lines = ids.length ? await allRows(() => admin.from("transcript_lines").select("*").in("event_id", ids).order("event_id").order("idx")) : [];
      const tasks = await allRows(() => admin.from("tasks").select("*").eq("agent_id", user.id).order("created_at").order("id"));
      const calls = await standin.calls();
      const snap = {
        events,
        ledger,
        senders,
        lines,
        tasks,
        calls,
        waiting: senders.filter((s) => s.state === "suggested"),
        autoTasks: tasks.filter((t) => t.requested_via === "auto"),
        row: (key) => ledger.find((r) => r.message_id === idOf(key)) ?? null,
        ledgerKeys: () => ledger.map((r) => keyOf.get(r.message_id) ?? `unknown:${r.message_id}`).sort(),
        linesOf: (eventId) => lines.filter((l) => l.event_id === eventId),
        textOf: (eventId) => lines.filter((l) => l.event_id === eventId).map((l) => l.text).join("\n"),
        /** The conversation that holds exactly these messages, or a reason why there is none. */
        conversation(keys) {
          const rows = keys.map((key) => snap.row(key));
          if (rows.some((r) => !r)) return { event: null, why: `no ledger row for ${keys.filter((_, i) => !rows[i]).join(", ")}` };
          const eventIds = [...new Set(rows.map((r) => r.event_id))];
          if (eventIds.length !== 1 || !eventIds[0]) return { event: null, why: `the messages are in ${eventIds.length} conversations (${eventIds.join(", ")})` };
          const inside = ledger.filter((r) => r.event_id === eventIds[0]).map((r) => keyOf.get(r.message_id)).sort();
          if (inside.join() !== [...keys].sort().join()) return { event: null, why: `the conversation holds ${inside.join(", ")}` };
          const event = events.find((e) => e.id === eventIds[0]) ?? null;
          return { event, why: event ? "" : "the conversation row is gone" };
        },
        counts: () => ({ conversations: events.length, ledger: ledger.length, lines: lines.length, calls: calls.length }),
      };
      return snap;
    }

    /** Every row of every table that belongs to this run, as text, for "this word is stored nowhere". */
    async function everything(only = null) {
      const described = await fetch(`${settings.url}/rest/v1/`, { headers: { apikey: settings.secretKey, authorization: `Bearer ${settings.secretKey}` } });
      const tables = Object.keys((await described.json()).definitions ?? {}).sort();
      assert.ok(tables.length >= 19, `the database describes ${tables.length} tables`);
      const projects = (await allRows(() => admin.from("projects").select("id").eq("agent_id", user.id).order("id"))).map((r) => r.id);
      const ledger = await allRows(() => admin.from("mail_messages").select("batch_id").eq("agent_id", user.id).order("id"));
      const events = (await allRows(() => admin.from("events").select("id").eq("agent_id", user.id).order("id"))).map((r) => r.id);
      // A deleted conversation is gone, but its id lives on in the ledger and in the audit log.
      const everyEvent = [...new Set([...events, ...ledger.map((r) => r.batch_id).filter(Boolean)])];
      const tasks = (await allRows(() => admin.from("tasks").select("id").eq("agent_id", user.id).order("id"))).map((r) => r.id);
      const persons = [va.id, user.id, other.id];
      const none = "00000000-0000-0000-0000-000000000000";
      const list = (ids) => (ids.length ? ids : [none]);
      const byAgent = (table, order) => () => admin.from(table).select("*").eq("agent_id", user.id).order(order);
      const scope = {
        profiles: () => admin.from("profiles").select("*").in("id", persons).order("id"),
        assignments: byAgent("assignments", "va_id"),
        site_settings: () => admin.from("site_settings").select("*").order("id"),
        projects: byAgent("projects", "id"),
        client_contacts: byAgent("client_contacts", "id"),
        contact_prefs: byAgent("contact_prefs", "agent_id"),
        mailboxes: byAgent("mailboxes", "agent_id"),
        mail_messages: byAgent("mail_messages", "id"),
        mail_senders: byAgent("mail_senders", "sender_key"),
        events: byAgent("events", "id"),
        tasks: byAgent("tasks", "id"),
        notifications: byAgent("notifications", "id"),
        push_devices: byAgent("push_devices", "endpoint"),
        user_notes: byAgent("user_notes", "agent_id"),
        job_runs: () => admin.from("job_runs").select("*").order("name"),
        watches: byAgent("watches", "id"),
        transcript_lines: () => admin.from("transcript_lines").select("*").in("event_id", list(events)).order("id"),
        facts: () => admin.from("facts").select("*").in("project_id", list(projects)).order("id"),
        files: () => admin.from("files").select("*").in("project_id", list(projects)).order("id"),
        share_links: () => admin.from("share_links").select("*").in("project_id", list(projects)).order("id"),
        task_messages: () => admin.from("task_messages").select("*").in("task_id", list(tasks)).order("id"),
        task_drafts: () => admin.from("task_drafts").select("*").in("task_id", list(tasks)).order("task_id"),
        audit_log: () =>
          admin
            .from("audit_log")
            .select("*")
            .or(`actor_id.in.(${persons.join(",")}),object_id.in.(${[...persons, ...projects, ...everyEvent, ...tasks].join(",")})`)
            .order("id"),
      };
      const out = {};
      for (const table of only ?? tables) {
        // A table added later must get a rule here, or its rows would be skipped without anyone noticing.
        assert.ok(scope[table], `the table ${table} has no rule in this test`);
        out[table] = JSON.stringify(await allRows(scope[table]));
      }
      return out;
    }

    /** The tables in which one of these words is stored, upper or lower case. */
    function holding(texts, words) {
      const found = [];
      for (const [table, text] of Object.entries(texts)) {
        const lower = text.toLowerCase();
        for (const word of words) if (lower.includes(word.toLowerCase())) found.push(`${table}: ${word}`);
      }
      return found;
    }

    const add = (key, card) => rpc(va, "resolveMailSender", { agent_id: user.id, email: address(key), action: "add", project_id: card.id });
    const refusal = (res) => `${res.status} ${res.error}`;

    /* ---------- the 28 steps of spec 9.4 ---------- */

    await step(1, "The VA creates four cards", async (check) => {
      for (const [key, client_name, deal_type] of [
        ["dana", "Dana Whitfield", "buyer"],
        ["mercer", "Evan and Natalie Mercer", "buyer"],
        ["margaret", "Margaret Ellis", "seller"],
        ["victor", "Victor Han", "buyer"],
      ]) {
        cards[key] = await call(va, "createProject", { agent_id: user.id, client_name, deal_type });
      }
      check("four cards with four ids", () => assert.equal(new Set(Object.values(cards).map((c) => c.id)).size, 4));
    });

    await step(2, "A new card has an empty contact list for both roles", async (check) => {
      const asVa = await call(va, "getProject", { project_id: cards.dana.id });
      const asUser = await call(user, "getProject", { project_id: cards.dana.id });
      check("contacts is [] for the VA", () => assert.deepEqual(asVa.contacts, []));
      check("contacts is [] for the user", () => assert.deepEqual(asUser.contacts, []));
    });

    await step(3, "The user adds a phone. Bad input is refused in plain sentences. A share link shows no contact", async (check) => {
      const project_id = cards.dana.id;
      const added = await rpc(user, "addClientContact", { project_id, kind: "phone", value: "(310) 555-0123" });
      check("the phone is saved as +13105550123", () => {
        assert.equal(added.status, 200, added.error ?? "");
        assert.deepEqual(added.data.map((c) => [c.kind, c.value, c.person]), [["phone", "+13105550123", null]]);
      });
      const asVa = await call(va, "getProject", { project_id });
      const asUser = await call(user, "getProject", { project_id });
      check("both roles get it back from getProject", () => {
        assert.deepEqual(asVa.contacts.map((c) => c.value), ["+13105550123"]);
        assert.deepEqual(asUser.contacts.map((c) => c.value), ["+13105550123"]);
      });
      check("a contact carries nothing but what a screen shows", () => assert.deepEqual(Object.keys(asUser.contacts[0]).sort(), ["created_at", "id", "kind", "person", "project_id", "value"]));

      const badAddress = await rpc(user, "addClientContact", { project_id, kind: "email", value: "dana@fernmail" });
      check("a bad address", () => assert.equal(refusal(badAddress), '400 "dana@fernmail" is not a full email address.'));
      const badPhone = await rpc(user, "addClientContact", { project_id, kind: "phone", value: "555-0123" });
      check("a bad phone", () => assert.equal(refusal(badPhone), '400 "555-0123" is not a full phone number. Include the area code.'));
      const badKind = await rpc(user, "addClientContact", { project_id, kind: "fax", value: "310 555 0123" });
      check("a kind that does not exist", () => assert.equal(refusal(badKind), "400 Choose email or phone."));
      const twice = await rpc(va, "addClientContact", { project_id, kind: "phone", value: "+1 310 555 0123" });
      // The spec wrote this sentence with the stored form (+13105550123). Every screen shows 310 555 0123, so the sentence does too.
      check("a phone added twice, written the way the screens write it", () => assert.equal(refusal(twice), "400 310 555 0123 is already saved for this client."));
      const ownAsUser = await rpc(user, "addClientContact", { project_id, kind: "email", value: user.email.toUpperCase() });
      check("the user's own address, said to the user", () => assert.equal(refusal(ownAsUser), "400 That is your own address. Add the client's address."));
      const ownAsVa = await rpc(va, "addClientContact", { project_id, kind: "email", value: `Jarvis Cole <${user.email}>` });
      check("the user's own address, said to the VA", () => assert.equal(refusal(ownAsVa), "400 That is Jarvis's own address. Add the client's address."));

      // Beyond the spec's list: an address that is added, added again and removed, through the real database.
      const sister = "renee.whitfield@fernmail.example";
      const withEmail = await rpc(va, "addClientContact", { project_id, kind: "email", value: ` ${sister.toUpperCase()} `, person: "Renee Whitfield" });
      check("an address is saved in lower case with its person, emails before phones", () => {
        assert.equal(withEmail.status, 200, withEmail.error ?? "");
        assert.deepEqual(withEmail.data.map((c) => [c.kind, c.value, c.person]), [["email", sister, "Renee Whitfield"], ["phone", "+13105550123", null]]);
      });
      const emailTwice = await rpc(user, "addClientContact", { project_id, kind: "email", value: sister });
      check("an address added twice", () => assert.equal(refusal(emailTwice), `400 ${sister} is already saved for this client.`));
      const contactId = withEmail.data?.find((c) => c.kind === "email")?.id;
      const removed = await rpc(user, "removeClientContact", { project_id, contact_id: contactId });
      check("removing it gives the list without it", () => {
        assert.equal(removed.status, 200, removed.error ?? "");
        assert.deepEqual(removed.data.map((c) => c.value), ["+13105550123"]);
      });
      const removedAgain = await rpc(va, "removeClientContact", { project_id, contact_id: contactId });
      check("removing a contact that is already gone is not an error", () => assert.deepEqual([removedAgain.status, removedAgain.data?.length], [200, 1]));
      const notAnId = await rpc(va, "removeClientContact", { project_id, contact_id: "first" });
      check("a contact id that is no id", () => assert.equal(refusal(notAnId), "400 This contact was already removed."));

      const link = await call(va, "createShareLink", { project_id });
      const shared = await rpc(null, "shareView", { token: link.token });
      check("the share link payload has no contacts key and no phone", () => {
        assert.equal(shared.status, 200, shared.error ?? "");
        const text = JSON.stringify(shared.data);
        assert.equal(text.includes('"contacts"'), false, "a contacts key");
        for (const form of ["3105550123", "310 555 0123", "555-0123", "555 0123"]) assert.equal(text.includes(form), false, form);
      });
      const audit = await everything(["audit_log"]);
      check("the audit log holds the kind of a contact, never its value", () => {
        assert.ok(audit.audit_log.includes("project.contact.add") && audit.audit_log.includes("project.contact.remove"));
        assert.deepEqual(holding(audit, ["3105550123", sister, "Renee"]), []);
      });
    });

    await step(4, "Somebody else's VA and the user are kept out", async (check) => {
      const contact = await rpc(other, "addClientContact", { project_id: cards.dana.id, kind: "phone", value: "415 555 0199" });
      const status = await rpc(other, "mailStatus", { agent_id: user.id });
      const connect = await rpc(user, "connectMailbox", { agent_id: user.id });
      check("addClientContact by a VA who does not serve this user", () => assert.equal(refusal(contact), `403 ${NOT_ASSIGNED}`));
      check("mailStatus by a VA who does not serve this user", () => assert.equal(refusal(status), `403 ${NOT_ASSIGNED}`));
      check("connectMailbox by the user", () => assert.equal(refusal(connect), `403 ${STAFF_ONLY}`));
      const box = await mailboxRow();
      check("nothing was connected", () => assert.equal(box, null));
    });

    await step(5, "Before the mailbox is connected", async (check) => {
      const status = await mailStatus();
      check("available with no mailbox", () => assert.deepEqual([status.available, status.mailbox, status.senders], [true, null, []]));
      check("no card has an address", () => assert.equal(status.projects_with_email, 0));
    });

    await step(6, "Day one on empty cards: five senders wait and nothing is filed", async (check) => {
      const started = await rpc(va, "connectMailbox", { agent_id: user.id });
      const box = await mailboxRow();
      check("connectMailbox answers with a check running", () => {
        assert.equal(started.status, 200, started.error ?? "");
        // The lock is taken with .or("sync_started_at.is.null,sync_started_at.lt.<timestamp>"). A check that runs is a real PostgREST accepting it.
        assert.deepEqual([started.data.mailbox.status, started.data.mailbox.syncing], ["on", true]);
        assert.deepEqual([box.provider, box.address], ["practice", user.email]);
      });
      const status = await settle();
      check("the check ended well", () => {
        assert.deepEqual([status.mailbox.status, status.mailbox.last_error], ["on", null]);
        assert.deepEqual(status.mailbox.last_result, { filed: 0, conversations: 0, suggested: 5, complete: true });
      });
      const expected = [
        [address("dana"), "Dana Whitfield", 2, cards.dana.id],
        [address("evan"), "Evan Mercer", 2, cards.mercer.id],
        [address("margaret"), "Margaret Ellis", 1, cards.margaret.id],
        [address("natalie"), "Natalie Mercer", 1, cards.mercer.id],
        [address("victor"), "Victor Han", 1, cards.victor.id],
      ];
      check("exactly five senders, each with its count and its client", () => {
        const got = status.senders.map((s) => [s.email, s.name, s.message_count, s.suggested_project_id]).sort((a, b) => a[0].localeCompare(b[0]));
        assert.deepEqual(got, expected);
      });
      const out = await released();
      check("12 emails in 7 threads are out by 22:00 on the connect day", () => assert.deepEqual([out.length, new Set(out.map((m) => m.threadId)).size], [12, 7]));
      const snap = await snapshot();
      const anyEvent = await allRows(() => admin.from("events").select("id").eq("agent_id", user.id).order("id"));
      check("no conversation, no ledger row, no line", () => assert.deepEqual([anyEvent.length, snap.ledger.length, snap.lines.length], [0, 0, 0]));
      check("the stand in received 0 requests", () => assert.equal(snap.calls.length, 0));
      const counts = await call(va, "vaCounts", { agent_id: user.id });
      check("vaCounts.mail is 5", () => assert.equal(counts.mail, 5));
    });

    await step(7, "Nothing of unmatched mail is kept but a name, an address, a count and a date", async (check) => {
      const subjects = PRACTICE_SCRIPT.map((entry) => entry.subject).filter(Boolean);
      check("the script has 22 subjects", () => assert.equal(subjects.length, 22));
      const texts = await everything(["mail_senders", "mailboxes", "audit_log"]);
      check("no subject and no word of a body in mail_senders, mailboxes or the audit log", () => {
        assert.deepEqual(holding(texts, [...subjects, "Moose", "Wren Hollow", "Lakemont", "Market Minute", "Snack", "Dinner Friday"]), []);
      });
      let columns = [];
      let source = "information_schema";
      const psql = process.env.LOCAL_DB_URL
        ? spawnSync("psql", [process.env.LOCAL_DB_URL, "-Atc", `select table_name || '.' || column_name from information_schema.columns where table_schema = 'public' and table_name in (${NEW_TABLES.map((t) => `'${t}'`).join(",")})`], { encoding: "utf8" })
        : null;
      if (psql && psql.status === 0) {
        columns = psql.stdout.split("\n").filter(Boolean);
      } else {
        // Without a direct database address the column names come from what PostgREST says about the same tables.
        source = "the PostgREST description";
        const described = await (await fetch(`${settings.url}/rest/v1/`, { headers: { apikey: settings.secretKey, authorization: `Bearer ${settings.secretKey}` } })).json();
        columns = NEW_TABLES.flatMap((table) => Object.keys(described.definitions?.[table]?.properties ?? {}).map((column) => `${table}.${column}`));
      }
      check(`the four new tables have no column for a subject or a text (read from ${source})`, () => {
        assert.deepEqual([...new Set(columns.map((c) => c.split(".")[0]))].sort(), [...NEW_TABLES].sort());
        assert.deepEqual(columns.filter((c) => ["subject", "body", "snippet", "text"].includes(c.split(".")[1])), []);
      });
    });

    await step(8, "Check now straight after a check", async (check) => {
      const res = await rpc(va, "checkMail", { agent_id: user.id });
      check("429 with the sentence", () => assert.equal(refusal(res), `429 ${CHECKED_A_MOMENT_AGO}`));
      const status = await mailStatus();
      check("the card knows when Check now works again", () => assert.ok(status.mailbox.check_again_at && Date.parse(status.mailbox.check_again_at) > Date.now()));
    });

    await step(9, "Add Dana while the AI is slow", async (check) => {
      await standin.delay(4000);
      const res = await add("dana", cards.dana);
      check("the answer no longer holds Dana and a check is running", () => {
        assert.equal(res.status, 200, res.error ?? "");
        assert.equal(res.data.senders.some((s) => s.email === address("dana")), false);
        assert.equal(res.data.senders.length, 4);
        assert.equal(res.data.mailbox.syncing, true);
      });
      for (let i = 0; i < 240 && (await standin.calls()).length < 1; i += 1) await sleep(125);
      const calls = await standin.calls();
      check("the stand in has 1 request", () => assert.equal(calls.length, 1));
      const project = await call(va, "getProject", { project_id: cards.dana.id });
      check("Dana's address is on her card with her name", () => {
        assert.deepEqual(project.contacts.filter((c) => c.kind === "email").map((c) => [c.value, c.person]), [[address("dana"), "Dana Whitfield"]]);
      });
      const snap = await snapshot();
      check("the sender row is gone", () => assert.equal(snap.senders.some((s) => s.sender_key === senderKey(user.id, address("dana"))), false));
    });

    await step(10, "Add Margaret while that read runs: the same check files both", async (check) => {
      const res = await add("margaret", cards.margaret);
      check("the check is still running", () => {
        assert.equal(res.status, 200, res.error ?? "");
        assert.equal(res.data.mailbox.syncing, true);
      });
      const during = await standin.calls();
      check("the first read had not been answered when Margaret was added", () => assert.equal(during.length, 1));
      // No checkMail from here on. The running check has to notice the new address by itself.
      const status = await settle();
      const snap = await snapshot();
      const dana = snap.conversation(["dana-showings-1", "dana-showings-2", "dana-showings-3"]);
      const margaret = snap.conversation(["ellis-listing-1"]);
      check("one conversation on Dana's card", () => assert.equal(dana.event?.project_id, cards.dana.id, dana.why));
      check("one conversation on Margaret's card", () => assert.equal(margaret.event?.project_id, cards.margaret.id, margaret.why));
      check("two conversations in all, from two reads", () => assert.deepEqual([snap.events.length, snap.calls.length], [2, 2]));
      check("both were filed in the same sitting", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.deepEqual(status.mailbox.last_result, { filed: 4, conversations: 2, suggested: 0, complete: true });
      });
    });

    await step(11, "Add Evan, Natalie and Victor: four conversations, nine emails, four reads", async (check) => {
      await standin.delay(0);
      for (const [key, card] of [["evan", cards.mercer], ["natalie", cards.mercer], ["victor", cards.victor]]) {
        const res = await add(key, card);
        check(`${key} is added`, () => assert.equal(res.status, 200, res.error ?? ""));
      }
      const status = await settle();
      const snap = await snapshot();
      const expected = [
        ["Seeing the two townhomes", ["dana-showings-1", "dana-showings-2", "dana-showings-3"], cards.dana.id],
        ["Inspection report for 2207 Wren Hollow", ["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"], cards.mercer.id],
        ["Getting the house ready to list", ["ellis-listing-1"], cards.margaret.id],
        ["Duplex on Calloway St", ["han-calloway-1"], cards.victor.id],
      ];
      check("four conversations in all", () => assert.equal(snap.events.length, 4));
      for (const [title, keys, projectId] of expected) {
        const found = snap.conversation(keys);
        check(`"${title}" is one conversation of ${keys.length} ${keys.length === 1 ? "email" : "emails"} on the right card`, () => {
          assert.ok(found.event, found.why);
          assert.deepEqual([found.event.title, found.event.project_id], [title, projectId]);
        });
        check(`"${title}" is filed as practice email, ready, with nobody as its author`, () => {
          const e = found.event ?? {};
          assert.deepEqual(
            { source: e.source, status: e.status, raw_text: e.raw_text, created_by: e.created_by, source_name: e.source_name, event_type: e.event_type, error: e.error },
            { source: "email", status: "ready", raw_text: null, created_by: null, source_name: "Practice mailbox", event_type: "email", error: null },
          );
          assert.ok(e.due_at && Date.parse(e.due_at) > Date.now(), "due_at is set");
          const newest = Math.max(...keys.map((key) => Date.parse(snap.row(key).sent_at)));
          assert.equal(Date.parse(e.occurred_at), newest, "occurred_at is the newest email");
        });
      }
      const nine = await clientKeys(["dana", "evan", "natalie", "margaret", "victor"].map(address));
      check("the ledger holds exactly the 9 client emails that are out", () => {
        assert.equal(nine.length, 9);
        assert.deepEqual(snap.ledgerKeys(), nine);
      });
      check("every ledger row is filed and points at its conversation and its card", () => {
        for (const row of snap.ledger) {
          const event = snap.events.find((e) => e.id === row.event_id);
          assert.ok(event, `${keyOf.get(row.message_id)} has a conversation`);
          assert.deepEqual([row.state, row.batch_id, row.project_id], ["filed", row.event_id, event.project_id], keyOf.get(row.message_id));
        }
      });
      check("the stand in received exactly 4 requests", () => assert.equal(snap.calls.length, 4));
      check("the three adds became one check", () => assert.deepEqual(status.mailbox.last_result, { filed: 5, conversations: 2, suggested: 0, complete: true }));
      check("nobody waits any more, and all four cards have an address", () => assert.deepEqual([status.senders.length, status.projects_with_email], [0, 4]));
    });

    await step(12, "The lines of those four conversations", async (check) => {
      const snap = await snapshot();
      check("speakers are the system, the user and the five clients", () => {
        assert.deepEqual([...new Set(snap.lines.map((l) => l.speaker))].sort(), ["Dana Whitfield", "Email", "Evan Mercer", "Jarvis Cole", "Margaret Ellis", "Natalie Mercer", "Victor Han"]);
      });
      check("each email has exactly one header line", () => {
        for (const event of snap.events) {
          const system = snap.linesOf(event.id).filter((l) => l.speaker === "Email");
          const messages = snap.ledger.filter((r) => r.event_id === event.id).length;
          assert.equal(system.length, messages, event.title);
          for (const line of system) assert.match(line.text, /^From .+\. Sent .+ at .+ Subject: /, event.title);
          assert.equal(snap.linesOf(event.id)[0].speaker, "Email", `${event.title} opens with a header line`);
        }
      });
      check("no line breaks, quote marks, quote headers or links", () => {
        for (const line of snap.lines) {
          assert.equal(/[\r\n]/.test(line.text), false, `a line break in: ${line.text.slice(0, 60)}`);
          assert.equal(line.text.startsWith(">"), false, `starts with >: ${line.text.slice(0, 60)}`);
          assert.equal(/wrote:$/.test(line.text), false, `ends with wrote: ${line.text.slice(-60)}`);
          assert.doesNotMatch(line.text, LINKED);
          assert.equal(line.start_ms, null);
        }
      });
      check("a list row stays inside a line of its sender", () => {
        const roof = snap.lines.filter((l) => l.text.includes("Roof: loose flashing at the chimney"));
        const showing = snap.lines.filter((l) => l.text.includes("10:30 AM at 31 Alder Court"));
        assert.deepEqual(roof.map((l) => l.speaker), ["Evan Mercer"]);
        assert.deepEqual(showing.map((l) => l.speaker), ["Jarvis Cole"]);
      });
      check("a reply holds its own text only", () => {
        const text = snap.lines.map((l) => l.text).join("\n");
        // Dana's first email is quoted in the user's reply, and that reply in her answer. Each sentence is stored once.
        assert.equal(text.split("He is 55 pounds of Labrador").length - 1, 1);
        assert.equal(text.split("Park on the street at Alder Court").length - 1, 1);
        assert.equal(text.includes("Sent from my iPhone"), false);
        assert.equal(text.includes("58 Tamarack Lane\nHome telephone"), false);
      });
      check("each header line appears in exactly one stand in request", () => {
        for (const line of snap.lines.filter((l) => l.speaker === "Email")) {
          const seen = snap.calls.filter((c) => c.rows.some((row) => row.speaker === "Email" && row.text === line.text)).length;
          assert.equal(seen, 1, line.text.slice(0, 80));
        }
      });
      check("the stand in saw the same numbered lines the database holds", () => {
        for (const event of snap.events) {
          const mine = snap.linesOf(event.id);
          const request = snap.calls.find((c) => c.rows.length === mine.length && c.rows.every((row, i) => row.speaker === mine[i].speaker && row.text === mine[i].text));
          assert.ok(request, event.title);
          assert.ok(request.event.startsWith(`${event.title} (email), `), request.event);
        }
      });
    });

    await step(13, "The user's own promises in sent mail open requests", async (check) => {
      const snap = await snapshot();
      const dana = snap.conversation(["dana-showings-1", "dana-showings-2", "dana-showings-3"]).event;
      const mercer = snap.conversation(["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"]).event;
      check("two requests were opened by the system", () => assert.equal(snap.autoTasks.length, 2));
      check("one comes from Dana's conversation and one from the Mercers'", () => {
        assert.deepEqual(snap.autoTasks.map((t) => t.origin_event_id).sort(), [dana?.id, mercer?.id].sort());
        for (const task of snap.autoTasks) assert.deepEqual([task.status, task.created_by], ["received", null]);
      });
      check("a client's own 'I will' opens nothing", () => assert.equal(snap.tasks.length, 2));
    });

    await step(14, "Checking again costs nothing: twice by hand, once by the daily job", async (check) => {
      const before = (await snapshot()).counts();
      for (const round of [1, 2]) {
        const status = await checkNow();
        check(`check ${round} ended well and filed nothing`, () => {
          assert.equal(status.mailbox.last_error, null);
          assert.deepEqual(status.mailbox.last_result, { filed: 0, conversations: 0, suggested: 0, complete: true });
        });
      }
      // Closed first, then opened: a refused request must not have checked the mailbox.
      const checkedBefore = (await mailboxRow()).last_sync_at;
      const stranger = await fetch(`${APP}/api/cron/daily`);
      check("the daily job is closed to anyone else", () => assert.equal(stranger.status, 401));
      const named = await fetch(`${APP}/api/cron/daily`, { headers: { "user-agent": "vercel-cron/1.0" } });
      const wrong = await fetch(`${APP}/api/cron/daily`, { headers: { ...cronHeaders(), authorization: "Bearer wrong" } });
      check("the name Vercel Cron gives itself opens nothing without the secret, and neither does a wrong secret", () => {
        assert.deepEqual([named.status, wrong.status], [401, 401]);
      });
      const untouched = (await mailboxRow()).last_sync_at;
      check("a refused request did not check the mailbox", () => assert.equal(untouched, checkedBefore));
      const cron = await fetch(`${APP}/api/cron/daily`, { headers: cronHeaders() });
      const body = await cron.json().catch(() => null);
      check("the daily job answers 200 with one mailbox and no conversation", () => {
        assert.equal(cron.status, 200);
        assert.equal(body?.ok, true);
        assert.deepEqual(body?.mail, { mailboxes: 1, filed: 0, conversations: 0, suggested: 0, skipped: 0 });
      });
      const ran = await admin.from("job_runs").select("*").eq("name", "daily").single();
      check("the job wrote down that it ran just now and that no step failed", () => {
        assert.deepEqual(ran.data?.failed, []);
        assert.ok(Date.now() - Date.parse(ran.data.ran_at) < 60000, ran.data.ran_at);
      });
      const checkedByJob = (await mailboxRow()).last_sync_at;
      check("with the secret it checked the mailbox", () => assert.ok(Date.parse(checkedByJob) > Date.parse(checkedBefore)));
      const after = (await snapshot()).counts();
      check("no new conversation, ledger row, line or read", () => assert.deepEqual(after, before));
      check("the stand in count is still 4", () => assert.equal(after.calls, 4));
    });

    await step(15, "Two presses of Check now at the same moment start one check", async (check) => {
      const before = (await snapshot()).counts();
      await rewind();
      const both = await Promise.all([rpc(va, "checkMail", { agent_id: user.id }), rpc(va, "checkMail", { agent_id: user.id })]);
      const started = both.filter((res) => res.status === 200);
      const refused = both.filter((res) => res.status !== 200);
      check("one answers with a check running", () => {
        assert.equal(started.length, 1, both.map(refusal).join(" | "));
        assert.equal(started[0].data.mailbox.syncing, true);
      });
      check("the other is refused with 409 or 429", () => {
        assert.equal(refused.length, 1);
        assert.ok([`409 ${BEING_CHECKED}`, `429 ${CHECKED_A_MOMENT_AGO}`].includes(refusal(refused[0])), refusal(refused[0]));
      });
      await settle();
      const after = (await snapshot()).counts();
      check("no new conversation, ledger row, line or read", () => assert.deepEqual(after, before));
      // The lock filter exactly as lib/server/mail/sync.ts writes it, sent to the real PostgREST for a mailbox that does not exist.
      const dead = new Date(Date.now() - 360000).toISOString();
      const probe = await admin.from("mailboxes").update({ sync_started_at: new Date().toISOString() }).eq("agent_id", randomUUID()).eq("status", "on").or(`sync_started_at.is.null,sync_started_at.lt.${dead}`).select("agent_id");
      check("PostgREST accepts the lock filter with an unquoted timestamp", () => assert.deepEqual([probe.error, probe.data], [null, []]));
    });

    await step(16, "The ledger key holds through PostgREST", async (check) => {
      const before = await snapshot();
      const taken = before.ledger[0];
      const res = await admin.from("mail_messages").insert({ agent_id: user.id, message_id: taken.message_id, thread_id: taken.thread_id, state: "filing", project_id: taken.project_id, batch_id: randomUUID(), sent_at: taken.sent_at, claimed_at: new Date().toISOString() });
      check("a second row for the same email is refused with 23505 and no data", () => assert.deepEqual([res.error?.code, res.data], ["23505", null]));
      const after = await snapshot();
      check("the ledger is unchanged", () => assert.equal(after.ledger.length, before.ledger.length));
    });

    await step(17, "Story day 1: the lender with the Mercers copied, and the user's reply to Margaret", async (check) => {
      await travel(1);
      const status = await checkNow();
      const snap = await snapshot();
      check("two new conversations from two new reads", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.deepEqual(status.mailbox.last_result, { filed: 2, conversations: 2, suggested: 0, complete: true });
        assert.deepEqual([snap.events.length, snap.calls.length], [6, 6]);
      });
      const loan = snap.conversation(["mercer-loan-1"]);
      check("the lender's email is on the Mercer card under its subject", () => {
        assert.ok(loan.event, loan.why);
        assert.deepEqual([loan.event.title, loan.event.project_id, loan.event.status], ["Mercer loan: appraisal ordered", cards.mercer.id, "ready"]);
      });
      check("the lender speaks under her own name and her firm's domain", () => {
        const speakers = [...new Set(snap.linesOf(loan.event?.id).map((l) => l.speaker))].sort();
        assert.deepEqual(speakers, ["Email", PRIYA]);
        assert.match(snap.linesOf(loan.event?.id)[0].text, /^From Priya Nair \(first-harbor-lending\.example\) to Jarvis Cole, copied to Evan Mercer and Natalie Mercer\. /);
      });
      const reply = snap.conversation(["ellis-listing-2"]);
      check("the user's reply to Margaret is a second conversation on her card, holding only that reply", () => {
        assert.ok(reply.event, reply.why);
        assert.equal(reply.event.project_id, cards.margaret.id);
        assert.notEqual(reply.event.id, snap.conversation(["ellis-listing-1"]).event?.id);
        assert.equal(snap.row("ellis-listing-2").thread_id, snap.row("ellis-listing-1").thread_id);
        assert.deepEqual([...new Set(snap.linesOf(reply.event.id).map((l) => l.speaker))].sort(), ["Email", "Jarvis Cole"]);
      });
      check("its lines hold the new text and nothing of the email it answers", () => {
        const text = snap.textOf(reply.event?.id);
        assert.ok(text.includes("prep checklist"));
        assert.equal(text.includes("$15,000"), false);
        assert.equal(text.includes("$1,200,000"), false);
      });
      check("a third request was opened by the system, from that reply", () => {
        assert.equal(snap.autoTasks.length, 3);
        assert.ok(snap.autoTasks.some((t) => t.origin_event_id === reply.event?.id));
      });
      // The lender writes "Please let the listing agent know", and the stand in answers as a careless model would:
      // with a promise tagged as the user's own. Somebody else's words never open a request by themselves.
      const asked = snap.tasks.filter((t) => t.origin_event_id === loan.event?.id);
      const notes = await allRows(() => admin.from("facts").select("id,section,tag,evidence").eq("event_id", loan.event?.id ?? randomUUID()).order("id"));
      check("the AI took the lender's ask for a promise of the user's", () => {
        const promise = notes.filter((n) => n.section === "next_steps" && n.tag === "User");
        assert.equal(promise.length, 1);
        assert.deepEqual(promise[0].evidence.map((e) => e.speaker), [PRIYA]);
        assert.ok(promise[0].evidence[0].quote.includes("Please let the listing agent know"));
        assert.deepEqual(asked.map((t) => t.origin_fact_id), [promise[0].id]);
      });
      check("it waits as a suggestion and was not opened by the system", () => {
        assert.deepEqual(asked.map((t) => [t.status, t.requested_via, t.assigned_at, t.created_by]), [["suggested", null, null, null]]);
      });
    });

    await step(18, "Story day 5: only new mail is filed, and two look alike senders wait", async (check) => {
      await travel(4);
      const status = await checkNow();
      const snap = await snapshot();
      check("four new conversations of six emails, and two new senders", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.deepEqual(status.mailbox.last_result, { filed: 6, conversations: 4, suggested: 2, complete: true });
        assert.equal(snap.events.length, 10);
      });
      const after = snap.conversation(["dana-after-1", "dana-after-2"]);
      const ellis = snap.conversation(["ellis-listing-3"]);
      const han = snap.conversation(["han-calloway-2", "han-calloway-3"]);
      const loan = snap.conversation(["mercer-loan-2"]);
      check("Dana's two emails after the showings are one conversation", () => assert.deepEqual([after.event?.title, after.event?.project_id], ["After the showings", cards.dana.id], after.why));
      check("Margaret's answer is alone in a third conversation on her thread", () => assert.deepEqual([ellis.event?.title, ellis.event?.project_id], ["Getting the house ready to list", cards.margaret.id], ellis.why));
      check("Victor's email and the user's reply are one conversation", () => assert.deepEqual([han.event?.title, han.event?.project_id], ["Duplex on Calloway St", cards.victor.id], han.why));
      check("the lender's second email is alone in a conversation", () => assert.deepEqual([loan.event?.title, loan.event?.project_id], ["Mercer loan: appraisal ordered", cards.mercer.id], loan.why));
      check("the Outlook quote is gone from the lender's second email, and her footer is not read twice", () => {
        const first = snap.textOf(snap.conversation(["mercer-loan-1"]).event?.id);
        const second = snap.textOf(loan.event?.id);
        assert.ok(first.includes("6.375%") && first.includes(PRIYA_FOOTER_WORDS), "the first email carries both");
        assert.ok(second.includes("$890,000"), "the second email carries its own text");
        assert.equal(second.includes("6.375%"), false);
        assert.equal(second.includes(PRIYA_FOOTER_WORDS), false);
        assert.equal(/^(From|Sent|To|Subject): /m.test(second), false, "an Outlook header row");
      });
      check("two senders wait: Dana's work address and another Victor Han", () => {
        const got = status.senders.map((s) => [s.email, s.name, s.message_count, s.suggested_project_id]).sort((a, b) => a[0].localeCompare(b[0]));
        assert.deepEqual(got, [
          [address("dana_work"), "Dana Whitfield", 1, cards.dana.id],
          [address("victor_other"), "Victor Han", 1, cards.victor.id],
        ]);
      });
      const clients = await clientKeys(["dana", "evan", "natalie", "margaret", "victor"].map(address));
      check("the ledger holds every client email that is out, each once", () => {
        assert.equal(new Set(snap.ledger.map((r) => r.message_id)).size, snap.ledger.length);
        assert.equal(clients.length, 17);
        assert.deepEqual(snap.ledgerKeys(), clients);
        assert.ok(snap.ledger.every((r) => r.state === "filed" && r.event_id === r.batch_id));
      });
      check("stand in requests equal email conversations", () => assert.deepEqual([snap.calls.length, snap.events.length], [10, 10]));
      check("five requests were opened by the system, one for each of the user's promises", () => assert.equal(snap.autoTasks.length, 5));
      const origins = snap.autoTasks.map((t) => t.origin_fact_id);
      const cited = await allRows(() => admin.from("facts").select("id,evidence").in("id", origins).order("id"));
      check("every one of them cites a line the user wrote in sent mail", () => {
        assert.equal(cited.length, 5);
        for (const note of cited) assert.ok(note.evidence.some((e) => e.speaker === user.name), JSON.stringify(note.evidence.map((e) => e.speaker)));
      });
    });

    await step(19, "Dana's work address is added, the other Victor Han is dismissed and stays away", async (check) => {
      const added = await add("dana_work", cards.dana);
      const dismissed = await rpc(va, "resolveMailSender", { agent_id: user.id, email: address("victor_other"), action: "dismiss" });
      check("both answers are 200 and nobody waits", () => {
        assert.deepEqual([added.status, dismissed.status], [200, 200], `${added.error} ${dismissed.error}`);
        assert.deepEqual(dismissed.data.senders, []);
      });
      const again = await rpc(va, "resolveMailSender", { agent_id: user.id, email: address("victor_other"), action: "dismiss" });
      check("a sender that was decided cannot be decided twice", () => assert.equal(refusal(again), "404 This sender is no longer waiting."));
      await settle();
      const status = await checkNow();
      const snap = await snapshot();
      const work = snap.conversation(["dana-work-1"]);
      check('"Quick one from work" is on Dana\'s card and she speaks under her name', () => {
        assert.ok(work.event, work.why);
        assert.deepEqual([work.event.title, work.event.project_id, work.event.status], ["Quick one from work", cards.dana.id, "ready"]);
        assert.deepEqual([...new Set(snap.linesOf(work.event.id).map((l) => l.speaker))].sort(), ["Dana Whitfield", "Email"]);
      });
      check("the dismissed sender keeps a fingerprint and nothing else", () => {
        const row = snap.senders.find((s) => s.sender_key === senderKey(user.id, address("victor_other")));
        assert.ok(row, "the fingerprint row exists");
        assert.deepEqual([row.state, row.email, row.name, row.suggested_project_id, row.last_sent_at, row.message_count, row.decided_by], ["dismissed", null, null, null, null, 0, va.id]);
      });
      check("it does not come back at the next check", () => {
        assert.deepEqual(status.senders, []);
        assert.equal(snap.waiting.length, 0);
        assert.deepEqual(status.mailbox.last_result, { filed: 0, conversations: 0, suggested: 0, complete: true });
      });
      const texts = await everything();
      check("the word greenline is stored in no table for this user", () => assert.deepEqual(holding(texts, ["greenline"]), []));
      check("11 conversations from 11 reads", () => assert.deepEqual([snap.events.length, snap.calls.length], [11, 11]));
    });

    await step(20, "Private mail and newsletters leave no trace", async (check) => {
      const out = await released();
      const noise = out.filter((m) => ["newsletter", "coach", "tom"].some((key) => [m.from, ...m.to].some((p) => p.email === address(key))));
      check("the newsletter twice, the coach and the dinner mail are in the mailbox", () => assert.deepEqual(noise.map((m) => m.key).sort(), ["coach-1", "dinner-1", "news-1", "news-2"]));
      const snap = await snapshot();
      const ids = new Set(noise.flatMap((m) => [m.id, m.threadId]));
      check("no ledger row for any of them", () => assert.deepEqual(snap.ledger.filter((r) => ids.has(r.message_id) || ids.has(r.thread_id)), []));
      check("no sender row for any of them", () => {
        const keys = new Set(["newsletter", "coach", "tom"].map((key) => senderKey(user.id, address(key))));
        assert.deepEqual(snap.senders.filter((s) => keys.has(s.sender_key)), []);
      });
      check("no conversation carries one of their subjects", () => {
        const subjects = new Set(noise.map((m) => m.subject));
        assert.deepEqual(snap.events.filter((e) => subjects.has(e.title)).map((e) => e.title), []);
      });
      check("no line contains Market Minute, Snack or Dinner Friday", () => {
        for (const word of ["Market Minute", "Snack", "Dinner Friday"]) assert.deepEqual(snap.lines.filter((l) => l.text.includes(word)).map((l) => l.text.slice(0, 60)), [], word);
      });
      const texts = await everything();
      check("their ids, their addresses and their words are stored in no table", () => {
        const words = [...ids, address("newsletter"), address("coach"), address("tom"), "Market Minute", "Snack schedule", "Dinner Friday", "Paloma", "Falcons"];
        assert.deepEqual(holding(texts, words), []);
      });
    });

    await step(21, "An address belongs to one client", async (check) => {
      const res = await rpc(va, "addClientContact", { project_id: cards.mercer.id, kind: "email", value: address("dana") });
      check("400 with the sentence that names the other client", () => assert.equal(refusal(res), `400 ${address("dana")} is already on Dana Whitfield. An address can belong to one client.`));
      const phone = await rpc(va, "addClientContact", { project_id: cards.mercer.id, kind: "phone", value: "310-555-0123" });
      check("the same for a phone number, written the way the screens write it", () => assert.equal(refusal(phone), "400 310 555 0123 is already on Dana Whitfield. A number can belong to one client."));

      // Beyond the spec's list: an archived card gives its address up, through the real unique key.
      const past = await call(va, "createProject", { agent_id: user.id, client_name: "Lena Ortiz", deal_type: "buyer" });
      const lena = "lena.ortiz@fernmail.example";
      await call(va, "addClientContact", { project_id: past.id, kind: "email", value: lena, person: "Lena Ortiz" });
      const held = await rpc(va, "addClientContact", { project_id: cards.dana.id, kind: "email", value: lena });
      check("while that card is open the address stays there", () => assert.equal(refusal(held), `400 ${lena} is already on Lena Ortiz. An address can belong to one client.`));
      await call(va, "updateProject", { project_id: past.id, archive: true });
      const moved = await rpc(va, "addClientContact", { project_id: cards.dana.id, kind: "email", value: lena, person: "Lena O." });
      check("once it is archived the address moves, and is listed as the newest address of its new card", () => {
        assert.equal(moved.status, 200, moved.error ?? "");
        const emails = moved.data.filter((c) => c.kind === "email");
        assert.deepEqual(emails.map((c) => [c.value, c.person]), [[address("dana"), "Dana Whitfield"], [address("dana_work"), "Dana Whitfield"], [lena, "Lena O."]]);
        assert.ok(Date.parse(emails[2].created_at) > Date.parse(emails[1].created_at), "it carries the time of the move");
      });
      const left = await call(va, "getProject", { project_id: past.id });
      check("the archived card no longer holds it", () => assert.deepEqual(left.contacts, []));
      const tidy = await rpc(va, "removeClientContact", { project_id: cards.dana.id, contact_id: moved.data?.find((c) => c.value === lena)?.id });
      check("and it can be taken off again", () => assert.deepEqual([tidy.status, tidy.data?.some((c) => c.value === lena)], [200, false]));
    });

    await step(22, "A deleted email conversation is final", async (check) => {
      const before = await snapshot();
      const work = before.conversation(["dana-work-1"]).event;
      const gone = await rpc(va, "deleteEvent", { event_id: work?.id });
      check("the VA deletes an unsubmitted email conversation", () => assert.equal(gone.status, 200, gone.error ?? ""));
      const status = await checkNow();
      const snap = await snapshot();
      check("its ledger row is still filed, with no conversation", () => {
        const row = snap.row("dana-work-1");
        assert.deepEqual([row?.state, row?.event_id, row?.batch_id, row?.project_id], ["filed", null, work?.id, cards.dana.id]);
      });
      check("it is not filed again and nothing is read", () => {
        assert.deepEqual(status.mailbox.last_result, { filed: 0, conversations: 0, suggested: 0, complete: true });
        assert.deepEqual([snap.events.length, snap.ledger.length, snap.calls.length], [before.events.length - 1, before.ledger.length, before.calls.length]);
      });
    });

    await step(23, "Story day 6: a failed read is the VA's to retry, and a fake Dana waits", async (check) => {
      await standin.fail("Closing date");
      await travel(1);
      const before = await snapshot();
      const status = await checkNow();
      const snap = await snapshot();
      const closing = snap.conversation(["mercer-closing-1"]);
      check('"Closing date" is filed, failed, and has its lines', () => {
        assert.ok(closing.event, closing.why);
        assert.deepEqual([closing.event.title, closing.event.status, closing.event.project_id], ["Closing date", "failed", cards.mercer.id]);
        assert.ok(snap.linesOf(closing.event.id).length > 3, "lines are stored");
        assert.ok(closing.event.error, "the reason is stored for the VA");
        assert.equal(snap.row("mercer-closing-1").state, "filed");
      });
      check("the model was asked twice for it, as for any upload", () => assert.equal(snap.calls.length, before.calls.length + 2));
      check("one failed read does not end the check with an error", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.deepEqual(status.mailbox.last_result, { filed: 1, conversations: 1, suggested: 1, complete: true });
      });
      const asUser = await call(user, "getProject", { project_id: cards.mercer.id });
      const userList = await call(user, "listProjects", {});
      check("the user is not told about it", () => {
        assert.deepEqual(asUser.failedUploads, []);
        assert.equal(userList.find((p) => p.id === cards.mercer.id)?.failed_events, 0);
        assert.equal(JSON.stringify(asUser).includes(closing.event?.id), false, "the failed conversation is nowhere in what the user gets");
      });
      const queue = await call(va, "vaQueue", { agent_id: user.id });
      check("the VA sees it under what is not ready", () => {
        assert.deepEqual(queue.processing.filter((e) => e.id === closing.event?.id).map((e) => [e.status, e.source, e.source_name]), [["failed", "email", "Practice mailbox"]]);
      });
      await standin.fail("");
      const retried = await rpc(va, "retryEvent", { event_id: closing.event?.id });
      check("Retry reads the stored lines and makes it ready", () => {
        assert.equal(retried.status, 200, retried.error ?? "");
        assert.deepEqual([retried.data.status, retried.data.error], ["ready", null]);
      });
      const after = await snapshot();
      check("the retry was one more read and filed nothing new", () => assert.deepEqual([after.calls.length, after.events.length, after.ledger.length], [snap.calls.length + 1, snap.events.length, snap.ledger.length]));
      check("one sender waits: the fake Dana", () => {
        assert.deepEqual(status.senders.map((s) => [s.email, s.name, s.message_count, s.suggested_project_id]), [[address("dana_fake"), "Dana Whitfield", 1, cards.dana.id]]);
      });
      const texts = await everything();
      check("no table holds the words wire details, or anything else of that email", () => assert.deepEqual(holding(texts, ["wire details", "earnest money must be sent", idOf("wire-1")]), []));
    });

    await step(24, "A check that died is tidied up, and its lock is taken over", async (check) => {
      const made = `made-up-${people.run}`;
      const stale = await admin.from("mail_messages").insert({ agent_id: user.id, message_id: made, thread_id: made, state: "filing", project_id: cards.dana.id, batch_id: randomUUID(), sent_at: new Date().toISOString(), claimed_at: new Date(Date.now() - 1200000).toISOString() });
      check("a stale claim is in place", () => assert.equal(stale.error, null));
      // The same process also left its lock behind, seven minutes ago. That is older than the six minutes a lock lasts.
      const lock = await admin.from("mailboxes").update({ sync_started_at: new Date(Date.now() - 420000).toISOString() }).eq("agent_id", user.id);
      check("a dead lock is in place", () => assert.equal(lock.error, null));
      const during = await mailStatus();
      check("a lock that old does not count as a running check", () => assert.equal(during.mailbox.syncing, false));
      const before = await snapshot();
      const status = await checkNow();
      const snap = await snapshot();
      check("the check ran and the claim is gone", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.equal(snap.ledger.some((r) => r.message_id === made), false);
        assert.equal(snap.ledger.length, before.ledger.length - 1);
      });
      check("nothing else changed", () => assert.deepEqual([snap.events.length, snap.calls.length], [before.events.length, before.calls.length]));
      const young = await admin.from("mail_messages").insert({ agent_id: user.id, message_id: `${made}-young`, thread_id: made, state: "filing", project_id: cards.dana.id, batch_id: randomUUID(), sent_at: new Date().toISOString(), claimed_at: new Date(Date.now() - 300000).toISOString() });
      await checkNow();
      const later = await snapshot();
      check("a claim younger than ten minutes is left alone", () => {
        assert.equal(young.error, null);
        assert.equal(later.ledger.some((r) => r.message_id === `${made}-young`), true);
      });
      await admin.from("mail_messages").delete().eq("agent_id", user.id).eq("message_id", `${made}-young`);
    });

    await step(25, "The queue and the sidebar count email", async (check) => {
      const snap = await snapshot();
      const queue = await call(va, "vaQueue", { agent_id: user.id });
      const counts = await call(va, "vaCounts", { agent_id: user.id });
      check("sources.email.count_week equals the number of email conversations", () => {
        assert.equal(snap.events.length, 11);
        assert.equal(queue.sources.email.count_week, snap.events.length);
        assert.ok(queue.sources.email.last_at);
      });
      check("mail equals the number of waiting senders", () => assert.deepEqual([counts.mail, snap.waiting.length], [1, 1]));
      check("every email conversation is in the queue, marked as practice email", () => {
        const listed = [...queue.events, ...queue.processing].filter((e) => e.source === "email");
        assert.equal(listed.length, snap.events.length);
        assert.ok(listed.every((e) => e.source_name === "Practice mailbox"));
      });
    });

    const mailUrl = `${APP}/api/mcp/practice-mail`;
    const goodToken = async () => {
      const box = await mailboxRow();
      return mintPracticeToken({ sub: user.id, email: box.address, name: user.name, tz, t0: box.connected_at });
    };

    await step(26, "The practice mailbox is closed without a token, to a foreign page, and to GET", async (check) => {
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
      const noToken = await fetch(mailUrl, { method: "POST", headers, body });
      const foreign = await fetch(mailUrl, { method: "POST", headers: { ...headers, authorization: `Bearer ${await goodToken()}`, origin: "http://evil.example" }, body });
      const get = await fetch(mailUrl);
      check("no token: 401", () => assert.equal(noToken.status, 401));
      check("a good token from another origin: 403", () => assert.equal(foreign.status, 403));
      check("GET: 405", () => assert.equal(get.status, 405));
      const tampered = (await goodToken()).replace(/.$/, (c) => (c === "A" ? "B" : "A"));
      const bad = await fetch(mailUrl, { method: "POST", headers: { ...headers, authorization: `Bearer ${tampered}` }, body });
      check("a token with a changed signature: 401", () => assert.equal(bad.status, 401));
    });

    await step(27, "The older protocol works over real HTTP", async (check) => {
      const client = createMcpClient({ url: mailUrl, token: await goodToken(), era: "legacy" });
      const tools = await client.listTools();
      const found = await searchThreadIds(client, addressQuery([address("dana")], new Date(Date.now() - 21 * 86400000)));
      const thread = await getThread(client, idOf("dana-showings-1"), "PLAIN_TEXT");
      check("the client spoke the older protocol", () => assert.equal(client.era(), "legacy"));
      check("the route lists its two tools", () => assert.deepEqual(tools.map((t) => t.name).sort(), ["get_thread", "search_threads"]));
      check("a search by Dana's address finds her threads and nothing else", () => {
        assert.equal(found.cut, false);
        assert.deepEqual([...found.ids].sort(), [idOf("dana-showings-1"), idOf("dana-after-1")].sort());
      });
      check("a thread comes back whole, with its text and the SENT label on the user's reply", () => {
        assert.deepEqual(thread.map((m) => m.id), ["dana-showings-1", "dana-showings-2", "dana-showings-3"].map(idOf));
        assert.ok(thread[0].body.includes("Moose"));
        assert.deepEqual([thread[1].from.email, thread[1].labelIds.includes("SENT")], [user.email, true]);
      });
      const modern = createMcpClient({ url: `${mailUrl}?era=modern`, token: await goodToken(), era: "modern" });
      const same = await getThread(modern, idOf("dana-showings-1"), "METADATA_ONLY");
      check("the current protocol answers the same thread, without text when none is asked for", () => {
        assert.equal(modern.era(), "modern");
        assert.deepEqual(same.map((m) => [m.id, m.body, m.subject]), ["dana-showings-1", "dana-showings-2", "dana-showings-3"].map((key) => [idOf(key), "", ""]));
      });
    });

    await step(28, "Disconnect and connect again: the story goes on and nothing is filed twice", async (check) => {
      const before = await snapshot();
      const connectedAt = (await mailboxRow()).connected_at;
      const off = await rpc(va, "disconnectMailbox", { agent_id: user.id });
      const afterOff = await snapshot();
      check("status off, and no waiting sender is kept", () => {
        assert.equal(off.status, 200, off.error ?? "");
        assert.deepEqual([off.data.mailbox.status, off.data.senders], ["off", []]);
        assert.equal(afterOff.waiting.length, 0);
        assert.equal(afterOff.senders.filter((s) => s.state === "dismissed").length, 1, "the fingerprint of the dismissed sender stays");
      });
      const texts = await everything(["mail_senders"]);
      check("no name or address of somebody who is not a client stays behind", () => assert.deepEqual(holding(texts, ["quickmail", "Dana", "@"]), []));
      const refused = await rpc(va, "checkMail", { agent_id: user.id });
      check("Check now on a disconnected mailbox", () => assert.equal(refusal(refused), "400 Connect a mailbox first."));
      const on = await rpc(va, "connectMailbox", { agent_id: user.id });
      check("connecting again starts a check", () => {
        assert.equal(on.status, 200, on.error ?? "");
        assert.deepEqual([on.data.mailbox.status, on.data.mailbox.syncing], ["on", true]);
      });
      const status = await settle();
      const snap = await snapshot();
      const connectedNow = (await mailboxRow()).connected_at;
      check("the connect date is unchanged", () => assert.equal((connectedNow ?? "").slice(0, 23), connectedAt.slice(0, 23)));
      check("the fake Dana waits again", () => {
        assert.equal(status.mailbox.last_error, null);
        assert.deepEqual(status.senders.map((s) => [s.email, s.message_count]), [[address("dana_fake"), 1]]);
      });
      check("no new conversation, no new ledger row and no new read", () => assert.deepEqual(snap.counts(), before.counts()));
      const clients = await clientKeys(["dana", "dana_work", "evan", "natalie", "margaret", "victor"].map(address));
      check("at the end the ledger holds every client email that is out, each once, all filed", () => {
        assert.equal(clients.length, 19);
        assert.deepEqual(snap.ledgerKeys(), clients);
        assert.ok(snap.ledger.every((r) => r.state === "filed"));
      });
    });

    /* ---------- round seven: what the lists read ---------- */

    await step(29, "A message from the user waits on Today, in Tickets and on the ticket until the VA answers it", async (check) => {
      const card = await call(va, "createProject", { agent_id: user.id, client_name: "Bettina Teller", deal_type: "seller" });
      const task = await call(user, "createTask", { project_id: card.id, title: "Prepare the listing agreement review sheet", description: "For 6420 Teller Street." });
      const today = async () => (await call(va, "vaWorklist", {})).groups;
      const row = async () => (await call(va, "vaTasks", { agent_id: user.id })).find((t) => t.id === task.id);
      const before = [await today(), await row()];
      const sent = await call(user, "sendTaskMessage", { task_id: task.id, body: "Bettina moved us up. I need this today by 3 please." });
      const [groups, listed, opened, hers] = [await today(), await row(), await call(va, "getTask", { task_id: task.id }), await call(user, "getTask", { task_id: task.id })];
      check("nothing is new before, and the counts are there", () => {
        assert.deepEqual([before[0][0].key, before[0][0].items.filter((i) => i.key === `message:${task.id}`).length], ["messages", 0]);
        // The VA has not opened it yet.
        assert.deepEqual([before[1].new_message, before[1].mark], [null, "New"]);
      });
      check("Today opens with it, in her words", () => {
        const item = groups[0].items[0];
        assert.deepEqual([item.key, item.title, item.new_message.text], [`message:${task.id}`, task.title, sent.body]);
        // The ticket's own row does not say it a second time.
        assert.equal(groups.find((g) => g.key === "eta").items.find((i) => i.key === `ticket:${task.id}`).new_message, null);
      });
      check("the ticket and its row say it, and she is not told", () => {
        assert.equal(listed.new_message.at, sent.created_at);
        assert.deepEqual(opened.messages.filter((m) => m.is_new).map((m) => m.id), [sent.id]);
        assert.ok(!("new_message" in hers.task) && hers.messages.every((m) => !("is_new" in m)));
      });
      const waiting = async () => (await call(va, "vaMessages", {})).waiting;
      const counted = await waiting();
      const more = await call(user, "sendTaskMessage", { task_id: task.id, body: "Skip Ballard. Send by noon." });
      const both = await waiting();
      await call(va, "sendTaskMessage", { task_id: task.id, body: "Starting on this now.", seen: sent.id });
      const [left, still] = [await waiting(), await row()];
      check("opening it cleared nothing, and a reply clears what was on the screen", () => {
        // One ticket is one row, however much she wrote on it.
        assert.deepEqual([both - counted, left - counted, still.new_message.text], [0, 0, more.body]);
      });
      await call(va, "noReplyNeeded", { task_id: task.id, message_id: more.id });
      const none = await waiting();
      check("the number for the sidebar follows", () => assert.equal(counted - none, 1));
      const after = [await today(), await row(), await call(va, "getTask", { task_id: task.id })];
      check("answered, it is gone everywhere", () => {
        assert.equal(after[0][0].items.filter((i) => i.key === `message:${task.id}`).length, 0);
        assert.equal(after[1].new_message, null);
        assert.ok(after[2].messages.every((m) => !m.is_new));
      });
      // A person who wrote a message can only be removed once the message is gone.
      const gone = await admin.from("projects").delete().eq("id", card.id);
      if (gone.error) throw new Error(gone.error.message);
    });

    await step(30, "A client's kind is stored as it was answered, and the three older kinds work as before", async (check) => {
      const kinds = ["buyer", "seller", "other", "both", "neither"];
      const ids = [];
      for (const [role, who] of [["the VA", va], ["the user", user]]) {
        const seen = [];
        for (const kind of kinds) {
          const card = await call(who, "createProject", { agent_id: user.id, client_name: `Kind ${kind} of ${role}`, deal_type: kind });
          ids.push(card.id);
          for (const next of kinds) seen.push([kind, next, (await call(who, "updateProject", { project_id: card.id, deal_type: next })).deal_type]);
          const back = await call(who, "updateProject", { project_id: card.id, deal_type: kind });
          seen.push([kind, kind, back.deal_type]);
        }
        check(`${role} creates and edits every kind`, () => assert.ok(seen.every(([, asked, stored]) => asked === stored), JSON.stringify(seen)));
      }
      const stored = await admin.from("projects").select("deal_type").in("id", ids);
      check("the database holds what was answered", () => assert.deepEqual(stored.data.map((p) => p.deal_type).sort(), [...kinds, ...kinds].sort()));
      // What the database itself takes, whatever code writes to it.
      const plain = await admin.from("projects").insert({ agent_id: user.id, client_name: "Kind left out" }).select("id,deal_type").single();
      ids.push(plain.data.id);
      const wrong = await admin.from("projects").update({ deal_type: "landlord" }).eq("id", plain.data.id);
      check("the default is unchanged and an unknown kind is refused", () => assert.deepEqual([plain.data.deal_type, wrong.error?.code], ["buyer", "23514"]));
      const gone = await admin.from("projects").delete().in("id", ids);
      if (gone.error) throw new Error(gone.error.message);
    });

    await step(31, "A conversation on the wrong client is moved, read again there, and nothing of it stays behind", async (check) => {
      const [wrong, right] = [await call(user, "createProject", { client_name: "Rhoda Quill" }), await call(user, "createProject", { client_name: "Abel Moreno" })];
      const first = user.name.split(" ")[0];
      const made = await call(user, "createEvent", { project_id: wrong.id, title: "Texts with Rhoda Quill", source: "text_upload", text: `Abel: We need a fenced yard.\n${first}: I will send three homes by Wednesday.` });
      const settled = async (id) => {
        for (let i = 0; i < 80; i += 1) {
          const { data } = await admin.from("events").select("*").eq("id", id).single();
          // The tickets open just after the conversation is ready.
          if (!["processing", "extracting"].includes(data.status) && (data.status !== "ready" || (await admin.from("tasks").select("id").eq("origin_event_id", id)).data.length)) return data;
          await sleep(100);
        }
        throw new Error("The conversation was not read within 8 seconds.");
      };
      const pages = async () => {
        const both = [];
        for (const card of [wrong, right]) for (const page of [await call(user, "getProject", { project_id: card.id, as_agent: true }), await call(va, "getProject", { project_id: card.id })]) both.push([page.events.length, page.tasks.length]);
        return both;
      };
      await settled(made.id);
      const before = await pages();
      check("it stands on the wrong client, for the user and for the VA", () => assert.deepEqual(before, [[1, 1], [1, 1], [0, 0], [0, 0]]));
      const [ticket] = (await call(va, "getProject", { project_id: wrong.id })).tasks;
      await call(va, "setTaskEta", { task_id: ticket.id, eta: new Date(Date.now() + 86400000).toISOString() });
      const refused = await rpc(user, "moveEvent", { event_id: made.id, project_id: right.id });
      check("work that has begun holds it there", () => assert.equal(refusal(refused), `409 Work on "${ticket.title}" has started. Ask ${va.name.split(" ")[0]} to cancel it first.`));
      const undeleted = await rpc(va, "deleteEvent", { event_id: made.id });
      check("the VA cannot delete it either", () => assert.equal(refusal(undeleted), `409 Work on "${ticket.title}" has started. Cancel the ticket first.`));
      const cleared = await admin.from("tasks").update({ eta: null, status: "received" }).eq("id", ticket.id);
      if (cleared.error) throw new Error(cleared.error.message);
      // Submitted, its notes are locked by the database. She can still move what she added herself.
      const verify = async () => {
        const open = await call(va, "getEvent", { event_id: made.id });
        for (const f of open.facts) await call(va, "setVerdict", { fact_id: f.id, verdict: "approved" });
        await call(va, "submitEvent", { event_id: made.id, checks: { consent: true, pii: true, fair_housing: true, type_match: true } });
      };
      await verify();
      await admin.from("events").update({ created_by: va.id }).eq("id", made.id);
      const hers = await rpc(user, "moveEvent", { event_id: made.id, project_id: right.id });
      check("once it is submitted she asks the VA to move what somebody else added", () => assert.equal(refusal(hers), `403 Ask ${va.name.split(" ")[0]} to move it.`));
      await admin.from("events").update({ created_by: user.id }).eq("id", made.id);
      const moved = await rpc(user, "moveEvent", { event_id: made.id, project_id: right.id });
      check("she moves what she added herself", () => assert.equal(moved.status, 200, moved.error ?? ""));
      const row = await settled(made.id);
      check("it was read again there, under the name of that client", () => assert.deepEqual([row.project_id, row.status, row.title, row.submitted_at], [right.id, "ready", "Texts with Abel Moreno", null]));
      const after = await pages();
      check("both client pages say so", () => assert.deepEqual(after, [[0, 0], [0, 0], [1, 1], [1, 1]]));
      const old = await admin.from("facts").select("id").eq("project_id", wrong.id);
      check("no note is left on the wrong client", () => assert.deepEqual(old.data, []));
      // Verified and long past the 24 hours to reopen.
      await verify();
      await admin.from("events").update({ submitted_at: "2026-11-01T00:00:00Z" }).eq("id", made.id);
      const deleted = await rpc(user, "deleteEvent", { event_id: made.id });
      const last = await pages();
      check("she deletes what she added, also once it is verified, and its work goes too", () => assert.deepEqual([deleted.status, last], [200, [[0, 0], [0, 0], [0, 0], [0, 0]]]));
      const gone = await admin.from("projects").delete().in("id", [wrong.id, right.id]);
      if (gone.error) throw new Error(gone.error.message);
    });

    await step(32, "A notice reaches her phone, not in her night, once, and a dead phone is removed", async (check) => {
      const phone = makePhone();
      const shown = () => fs.readFileSync(path.join(pushDir, "sent"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).map((r) => ({ url: r.url, ...phone.read(Buffer.from(r.body, "base64")).notification }));
      const write = async (query) => {
        const res = await query;
        if (res.error) throw new Error(res.error.message);
        return res.data;
      };
      const queue = () => write(admin.from("notifications").select("kind,status,channel,recipient,send_at").eq("agent_id", user.id).order("created_at"));
      const cutShort = () => write(admin.from("notifications").update({ send_at: new Date(Date.now() - 1000).toISOString() }).eq("agent_id", user.id).eq("status", "waiting"));
      const job = async (headers = cronHeaders()) => {
        const res = await fetch(`${APP}/api/cron/notices`, { headers });
        return { status: res.status, body: await res.json() };
      };
      const setZone = (zone) => write(admin.from("profiles").update({ timezone: zone }).eq("id", user.id));

      const before = await call(user, "me");
      check("her page gets the public key and knows that no phone is on", () => assert.deepEqual([before.push_key.length, before.notices], [87, { phone: 0, email: false, text: false }]));
      const { endpoint, p256dh, auth } = phone;
      const foreign = await rpc(user, "savePushDevice", { endpoint: "https://example.com/x", p256dh, auth });
      const byVa = await rpc(va, "savePushDevice", { endpoint, p256dh, auth });
      check("no other address is taken, and no VA's phone", () => assert.deepEqual([foreign.status, byVa.status], [400, 403]));
      await call(user, "savePushDevice", { endpoint, p256dh, auth });
      for (let i = 0; i < 50 && !(await queue()).length; i += 1) await sleep(100);
      const first = shown();
      check("the first notice comes at once, at 10 PM", () => assert.deepEqual(first.map((n) => [n.url, n.title, n.body]), [[endpoint, "Notices are on", `${va.name.split(" ")[0]} can reach you here.`]]));

      const client = await call(user, "createProject", { client_name: "Olive Marsh" });
      const task = await call(user, "createTask", { project_id: client.id, title: "Find three homes" });
      const notice = async () => (await call(va, "getTask", { task_id: task.id })).notice;
      await call(va, "sendTaskMessage", { task_id: task.id, body: "With a garage?", ask: true });
      const held = await notice();
      check("a question in her night is held until 8:00 AM, with the text to copy", () => {
        assert.equal(held.state, "held");
        assert.equal(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(held.at)).replace(/\s/, " "), "8:00 AM");
        assert.match(held.words, /needs your answer: Find three homes\./);
      });
      await cutShort();
      const [stranger, night] = [await job({}), await job()];
      const stillHeld = shown().length;
      check("the job answers only to its key, and sends nothing at night", () => assert.deepEqual([stranger.status, night.status, night.body.ok, stillHeld], [401, 200, true, 1]));

      // Half a day further round the world it is 10 AM.
      const offset = Number(tz.replace("Etc/GMT", "") || 0);
      const half = offset > 0 ? offset - 12 : offset + 12;
      await setZone(`Etc/GMT${half > 0 ? "+" : ""}${half || ""}`);
      await cutShort();
      const [one, two] = await Promise.all([job(), job()]);
      const [, second, ...more] = shown();
      check("by day two jobs at once send one notice, with his words and the request behind it", () => {
        assert.equal(one.body.sent + two.body.sent, 1);
        assert.deepEqual([more.length, second.title, second.body, second.navigate.endsWith(`/agent?project=${client.id}&request=${task.id}`)], [0, `${va.name.split(" ")[0]} has a question`, "With a garage?", true]);
      });
      const sent = await notice();
      const ran = await write(admin.from("job_runs").select("*").eq("name", "notices").single());
      check("the ticket says when it was sent to her phone, and the job that it ran", () => {
        assert.deepEqual([sent.state, sent.by, sent.words], ["sent", "phone", null]);
        assert.ok(Date.now() - Date.parse(sent.at) < 60000 && Date.now() - Date.parse(ran.ran_at) < 60000);
        assert.deepEqual(ran.failed, []);
      });
      await call(user, "getTask", { task_id: task.id });
      const opened = await notice();
      check("then the ticket says when she opened it", () => assert.ok(opened.state === "opened" && Date.parse(opened.at) >= Date.parse(sent.at) - 1000, JSON.stringify(opened)));

      fs.writeFileSync(path.join(pushDir, "answer"), "410");
      await call(va, "cancelTask", { task_id: task.id });
      const soon = await notice();
      await cutShort();
      await job();
      const none = await notice();
      const phones = await write(admin.from("push_devices").select("endpoint").eq("agent_id", user.id));
      check("a phone that is gone is removed, and the ticket says that she got no notice", () => {
        assert.deepEqual([soon.state, none.state, phones.length, shown().length], ["soon", "none", 0, 3]);
        assert.match(none.words, /cancelled this request: Find three homes\./);
      });
      await call(va, "markTold", { task_id: task.id });
      const told = await notice();
      check("I texted her: the ticket says who and when", () => assert.deepEqual([told.state, told.who], ["hand", va.name.split(" ")[0]]));
      const rows = await queue();
      check("what is on record names no address of her phone", () => {
        assert.deepEqual(rows.map((r) => [r.kind, r.status, r.channel]), [["on", "sent", "push"], ["question", "sent", "push"], ["cancelled", "failed", null], ["cancelled", "sent", "hand"]]);
        assert.ok(rows.every((r) => r.recipient === null) && !fs.readFileSync(app.logPath, "utf8").includes(endpoint));
      });
      await setZone(tz);
      await write(admin.from("projects").delete().eq("id", client.id));
    });

    await step(33, "A request about no client stands on one card of hers that is no client, with its hour, its opening and no draft where none is wanted", async (check) => {
      const ask = (title, more = {}) => call(user, "createTask", { project_id: "none", title, ...more });
      const [one, two] = await Promise.all([ask("Order a sign rider", { needed_by: "2030-01-10", needed_time: "15:00" }), ask("Book a car wash")]);
      const own = await admin.from("projects").select("id,is_own").eq("agent_id", user.id).eq("is_own", true);
      check("two sent at once make one card", () => assert.deepEqual([own.data.length, one.project_id, two.project_id], [1, own.data[0]?.id, own.data[0]?.id]));
      const card = own.data[0].id;
      const queue = await call(va, "vaQueue", { agent_id: user.id });
      check("the VA is not offered it as a client", () => assert.ok(!queue.projects.some((p) => p.id === card)));
      const refused = [await rpc(user, "createEvent", { project_id: card, title: "Note", source: "note", text: "A note that belongs to a client." }), await rpc(user, "updateProject", { project_id: card, client_name: "Somebody" }), await rpc(va, "createShareLink", { project_id: card })];
      check("nothing of a client can be done with it", () => assert.ok(refused.every((r) => /Choose a client\.$/.test(refusal(r))), JSON.stringify(refused.map(refusal))));
      const theirs = await rpc(other, "getTask", { task_id: one.id });
      check("another User cannot read it", () => assert.ok([403, 404].includes(theirs.status), String(theirs.status)));

      const row = async (id) => (await call(user, "listProjects", {})).flatMap((p) => p.with_assistant).find((t) => t.id === id);
      const sent = await row(one.id);
      check("home has its day and its hour, and nobody has seen it", () => assert.deepEqual([sent.promised, sent.day_time, sent.seen_by], ["2030-01-10", "3 PM", undefined]));
      await call(user, "updateTask", { task_id: one.id, title: "Order two sign riders" });
      const renamed = await row(one.id);
      check("a new title keeps the hour", () => assert.deepEqual([renamed.title, renamed.day_time], ["Order two sign riders", "3 PM"]));
      await call(user, "updateTask", { task_id: one.id, needed_by: "2030-01-10", needed_time: "09:30" });
      const later = await call(user, "getTask", { task_id: one.id });
      check("another hour is kept, and the thread says it", () => assert.deepEqual([later.task.day_time, later.messages.at(-1)?.body], ["9:30 AM", `${user.name.split(" ")[0]} set the hour to 9:30 AM.`]));
      const wrong = await rpc(user, "updateTask", { task_id: one.id, needed_by: "2030-01-10", needed_time: "soon" });
      check("what is no hour is refused", () => assert.match(refusal(wrong), /Choose an hour\.$/));

      const first = va.name.split(" ")[0];
      await call(va, "vaOpened", { project_id: card, place: "task", task_id: one.id });
      const [seen, hers, ticket] = [await row(one.id), await call(user, "getTask", { task_id: one.id }), await call(va, "getTask", { task_id: one.id })];
      check("opened by the VA, she reads that it was seen", () => assert.deepEqual([seen.seen_by, hers.task.seen_by, hers.va_opened], [first, first, undefined]));
      check("the ticket says who opened it", () => assert.equal(ticket.va_opened?.name, first));

      const several = await ask("Notes about several clients", { description: "Nora wants an estimate. The Jensens want a second visit.", several: true });
      const upload = await call(user, "createUpload", { project_id: "none", name: "Notes.txt" });
      check("a file for it goes to the same card", () => assert.equal(upload.path.split("/")[1], card));
      const read = await call(va, "getTask", { task_id: several.id });
      const drafts = await admin.from("task_drafts").select("task_id").eq("task_id", several.id);
      check("notes about several clients get no first draft", () => assert.deepEqual([several.requested_via, read.draft ?? null, drafts.data.length], ["several", null, 0]));
      const gone = await admin.from("projects").delete().eq("id", card);
      if (gone.error) throw new Error(gone.error.message);
    });

    const wrote = async (query) => {
      const res = await query;
      if (res.error) throw new Error(res.error.message);
      return res.data;
    };
    await step(34, "A client is made once by its name, moved to past clients and back, and deleted only while nothing hangs on it", async (check) => {
      const made = await call(user, "createProject", { client_name: "Petra Lindholm" });
      const [again, theirs] = [await rpc(user, "createProject", { client_name: " petra  LINDHOLM " }), await rpc(va, "createProject", { agent_id: user.id, client_name: "Petra Lindholm" })];
      // The same person within 30 seconds gets the first one back only for the very same name.
      check("the name is there already, for the User and for the VA", () => assert.deepEqual([refusal(again), refusal(theirs)], ["409 You already have a client named Petra Lindholm.", `409 ${user.name.split(" ")[0]} already has a client named Petra Lindholm.`]));
      const hers = async () => (await call(user, "listProjects", {})).find((p) => p.id === made.id);
      const stranger = [await rpc(other, "updateProject", { project_id: made.id, archive: true }), await rpc(other, "deleteProject", { project_id: made.id })];
      check("another User can neither move nor delete it", () => assert.deepEqual(stranger.map((r) => r.status), [403, 403]));
      const watch = await call(va, "createWatch", { project_id: made.id, condition: "A new listing on Fern St" });
      await call(va, "createShareLink", { project_id: made.id });
      const full = await rpc(user, "deleteProject", { project_id: made.id });
      check("with a watch on it, it is not deleted", () => assert.equal(full.status, 409));
      await call(user, "updateProject", { project_id: made.id, archive: true });
      const past = await call(va, "getProject", { project_id: made.id });
      check("in past clients its watch is paused and its link is off", () => assert.deepEqual([!!past.project.archived_at, past.watches.map((w) => w.status), past.shareLink], [true, ["paused"], null]));
      const queue = await call(va, "vaQueue", { agent_id: user.id });
      check("nobody is offered it", () => assert.ok(!queue.projects.some((p) => p.id === made.id)));
      const listed = await hers();
      check("her list still has it, as a past one", () => assert.ok(listed?.archived_at));
      const task = await call(user, "createTask", { project_id: made.id, title: "Find the old survey" });
      const back = await hers();
      check("a request brings it back", () => assert.equal(back.archived_at, null));
      const watching = (await call(va, "getProject", { project_id: made.id })).watches.map((w) => w.status);
      check("its watch goes on with it", () => assert.deepEqual(watching, ["active"]));
      await wrote(admin.from("tasks").delete().eq("id", task.id));
      await call(va, "updateWatch", { watch_id: watch.id, status: "closed" });
      const empty = await call(user, "getProject", { project_id: made.id });
      await call(user, "deleteProject", { project_id: made.id });
      const gone = await hers();
      check("empty again, it can be deleted", () => assert.deepEqual([empty.empty, gone], [true, undefined]));
    });

    await step(35, "Her home has the days of the next week and what was finished", async (check) => {
      const client = await call(user, "createProject", { client_name: "Tilda Brandt" });
      const day = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: user.timezone ?? "America/Los_Angeles" }).format(Date.now() + n * 86400000);
      const event = await wrote(admin.from("events").insert({ project_id: client.id, agent_id: user.id, title: "Call with Tilda", event_type: "note", source: "note", status: "in_review", occurred_at: new Date().toISOString(), due_at: new Date().toISOString() }).select("id").single());
      const note = (statement, follow_up_date) => ({ event_id: event.id, project_id: client.id, section: "next_steps", tag: "Client", statement, follow_up_date, verdict: "pending", evidence: [] });
      await wrote(admin.from("facts").insert([note("Tilda will sign the listing.", day(2)), note("Tilda will move out.", day(30))]));
      const of = async () => (await call(user, "listProjects", {})).find((p) => p.id === client.id);
      const row = await of();
      check("the note within the week stands there, unverified", () => assert.deepEqual(row.coming.map((c) => [c.day, c.text, c.unverified]), [[day(2), "Tilda will sign the listing.", true]]));
      // The day in the words of a home, and one a VA puts on a promise after the submit.
      const words = new Date(`${day(3)}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
      const talk = await wrote(admin.from("events").insert({ project_id: client.id, agent_id: user.id, title: "Second call", event_type: "note", source: "note", status: "in_review", occurred_at: new Date().toISOString() }).select("id").single());
      const of2 = (section, tag, statement, verdict) => ({ event_id: talk.id, project_id: client.id, section, tag, statement, verdict, evidence: [] });
      const [home, promise] = await wrote(admin.from("facts").insert([of2("properties", "Detail", `The inspection is ${words} at 10 AM.`, "approved"), of2("next_steps", "User", "She will come by next week.", "approved")]).select("id,statement"));
      await wrote(admin.from("events").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", talk.id));
      await call(va, "setVerdict", { fact_id: promise.id, day_only: true, from_follow_up_date: null, follow_up_date: day(4) });
      const soon = (await of()).coming.map((c) => [c.day, c.text]);
      check("the day in the words about a home, and the day set later, stand there too", () => assert.deepEqual(soon.slice(1), [[day(3), home.statement], [day(4), promise.statement]]));
      const locked = [await admin.from("facts").update({ statement: "Something else." }).eq("id", promise.id), await admin.from("facts").update({ follow_up_date: day(5) }).eq("id", home.id)];
      check("everything else of a submitted note is still locked", () => assert.ok(locked.every((x) => x.error?.message.includes("EVENT_LOCKED"))));
      const [sales, stager] = [await call(user, "createTask", { project_id: client.id, title: "Pull recent sales" }), await call(user, "createTask", { project_id: client.id, title: "Find a stager" })];
      await call(va, "sendTaskMessage", { task_id: sales.id, body: "Two of them are old." });
      await call(va, "cancelTask", { task_id: stager.id, reason: "Tilda has one." });
      const page = async (who, args = {}) => await call(who, "getProject", { project_id: client.id, ...args });
      const [seen, preview, desk] = [await page(user), await page(va, { as_agent: true }), await page(va)];
      const said = (d) => [d.tasks.map((t) => [t.title, t.wrote]), d.cancelled?.map((t) => t.title)];
      const vaFirst = va.name.split(" ")[0];
      check("her page says who wrote on a request, keeps the cancelled one apart, and the preview is the same", () => assert.deepEqual([said(seen), said(preview), desk.cancelled], [[[["Pull recent sales", vaFirst]], ["Find a stager"]], said(seen), undefined]));
      await call(user, "getTask", { task_id: sales.id });
      const read = await page(user);
      check("once she opened it, nobody wrote", () => assert.deepEqual(said(read), [[["Pull recent sales", undefined]], ["Find a stager"]]));
      const idea = (title, seconds) => ({ project_id: client.id, agent_id: user.id, title, status: "suggested", created_at: new Date(Date.now() - seconds * 1000).toISOString() });
      await wrote(admin.from("tasks").insert([idea("Find two movers", 20), idea("Compare two lenders", 10), idea("Ask about the fence", 30)]));
      const [home2, open2, staff2, list2] = [await of(), await page(user), await call(va, "previewHome", { agent_id: user.id }), await call(va, "listProjects", { agent_id: user.id })];
      const atTop = open2.tasks.find((t) => t.status === "suggested").title;
      check("her row names the offer at the top of her page, and so does the preview, and the list of the VA does not", () => assert.deepEqual([home2.suggested, home2.offer?.title, staff2.projects.find((p) => p.id === client.id)?.offer?.title, list2.find((p) => p.id === client.id)?.offer], [3, atTop, "Compare two lenders", undefined]));
      await call(user, "updateProject", { project_id: client.id, archive: true });
      const past = await of();
      check("not once the client is a past one", () => assert.deepEqual(past.coming, []));
      await wrote(admin.from("events").delete().in("id", [event.id, talk.id]));
      await wrote(admin.from("projects").delete().eq("id", client.id));
    });

    await step(37, "What is sent again after a lost answer is there once, however long the wait", async (check) => {
      const client = await call(user, "createProject", { client_name: "Vera Lindqvist" });
      const of = (table, column, value) => allRows(() => admin.from(table).select("*").eq(column, value).order("id"));
      const later = async (table, id) => {
        const res = await admin.from(table).update({ created_at: new Date(Date.now() - 3600000).toISOString() }).eq("id", id);
        if (res.error) throw new Error(res.error.message);
      };
      const [askId, noteId, sayId, questionId, linkId, tryId] = Array.from({ length: 6 }, () => randomUUID());

      const ask = { id: askId, project_id: client.id, title: "Order two lockboxes", needed_by: "2027-06-15" };
      // Both at the same moment, and once more an hour later.
      const both = await Promise.all([call(user, "createTask", ask), call(user, "createTask", ask)]);
      await later("tasks", askId);
      const again = await call(user, "createTask", ask);
      const days = (await of("audit_log", "object_id", askId)).filter((r) => r.action === "task.create").length;
      check("one request, with its day", () => assert.deepEqual([both.map((t) => t.id), again.id, again.promised, days], [[askId, askId], askId, "2027-06-15", 1]));
      await call(user, "createTask", { ...ask, id: randomUUID(), title: "Order three lockboxes" });
      const requests = (await of("tasks", "project_id", client.id)).length;
      check("other words are another request", () => assert.equal(requests, 2));

      const reads = (await standin.calls()).length;
      const note = { id: noteId, project_id: client.id, title: "Note about Vera Lindqvist", source: "note", text: "Vera is happy with the photographs of the garden." };
      await call(user, "createEvent", note);
      await later("events", noteId);
      const second = await call(user, "createEvent", note);
      for (let i = 0; i < 80 && ["processing", "extracting"].includes((await of("events", "id", noteId))[0].status); i += 1) await sleep(100);
      const [notes, read] = [(await of("events", "project_id", client.id)).length, (await standin.calls()).slice(reads).filter((c) => JSON.stringify(c).includes("photographs of the garden")).length];
      check("one conversation, read once", () => assert.deepEqual([second.id, notes, read <= 1], [noteId, 1, true], `${read} reads`));
      const foreign = await rpc(va, "createEvent", { ...note, text: "Something the VA heard about the garden." });
      check("the id of somebody else's conversation gives nothing away", () => assert.equal(refusal(foreign), "500 That was not saved. Try again."));

      const say = { id: sayId, task_id: askId, body: "For the front door and the garage." };
      const question = { id: questionId, task_id: askId, body: "Which color?", ask: true };
      for (let i = 0; i < 2; i += 1) {
        await call(user, "sendTaskMessage", say);
        await call(va, "sendTaskMessage", question);
      }
      const said = (await of("task_messages", "task_id", askId)).filter((m) => m.sender_role !== "system").map((m) => m.body).sort();
      const asked = (await of("audit_log", "object_id", askId)).filter((r) => r.action === "task.ask").length;
      check("one message and one question, asked once", () => assert.deepEqual([said, asked], [["For the front door and the garage.", "Which color?"], 1]));

      const upload = await call(user, "createUpload", { project_id: client.id, name: "door.jpg" });
      const file = { project_id: client.id, kind: "project", name: "door.jpg", path: upload.path };
      const first = await call(user, "addFile", file);
      const same = await call(user, "addFile", file);
      const link = { id: linkId, project_id: client.id, kind: "project", name: "Colors", url: "https://example.com/colors" };
      await call(user, "addFile", link);
      await call(user, "addFile", link);
      const taken = await rpc(va, "addFile", file);
      const files = (await of("files", "project_id", client.id)).length;
      check("one file and one link, and the upload of somebody else is refused", () => assert.deepEqual([same.id, files, refusal(taken)], [first.id, 2, "400 That file is already here."]));

      const mine = (rows) => rows.filter((r) => r.action === "checkin.sent" && r.detail?.try === tryId).length;
      for (let i = 0; i < 2; i += 1) await call(va, "logCheckin", { id: tryId, agent_id: user.id, channel: "text", asked: [] });
      const logged = mine(await of("audit_log", "object_id", user.id));
      check("one check-in", () => assert.equal(logged, 1));
      const cleared = await admin.from("projects").delete().eq("id", client.id);
      if (cleared.error) throw new Error(cleared.error.message);
    });

    await step(36, "Somebody leaves: closed everywhere, open again as before, a copy, then nothing is left and nobody else lost a row", async (check) => {
      const set = await makePeople(admin, "America/Los_Angeles");
      const { user: ruth, va: tess, other: boss } = set;
      let gone = false;
      const ok = async (query) => {
        const res = await query;
        if (res.error) throw new Error(res.error.message);
        return res.data;
      };
      try {
        await ok(admin.from("profiles").update({ role: "admin" }).eq("id", boss.id));
        for (const person of [ruth, tess, boss]) await signIn(settings, person);
        const client = await call(ruth, "createProject", { client_name: "Olive Marsh", deal_type: "buyer" });
        const task = await call(ruth, "createTask", { project_id: client.id, title: "Find three homes" });
        const upload = await call(ruth, "createUpload", { project_id: client.id, name: "Offer.txt" });
        await ok(admin.storage.from("files").uploadToSignedUrl(upload.path, upload.token, Buffer.from("The offer."), { contentType: "text/plain" }));
        await call(ruth, "addFile", { project_id: client.id, kind: "project", name: "Offer.txt", path: upload.path });
        await call(tess, "createWatch", { project_id: client.id, condition: "The price changes" });
        await call(tess, "saveUserNote", { agent_id: ruth.id, body: "Likes a call before noon." });
        await call(tess, "connectMailbox", { agent_id: ruth.id });
        await call(boss, "adminSetContact", { user_id: ruth.id, phone: "", notify: "off", brief: "email" });
        const link = await call(tess, "createShareLink", { project_id: client.id });
        // Verified notes that replace each other. The database locks them for as long as their conversation is there.
        const said = [];
        for (const [i, statement] of ["Olive can go to $370,000.", "Olive can go to $390,000."].entries()) {
          const event = await ok(admin.from("events").insert({ project_id: client.id, agent_id: ruth.id, title: `Call ${i + 1}`, event_type: "call", source: "note", occurred_at: new Date(Date.now() - (2 - i) * 3600000).toISOString(), status: "in_review", created_by: ruth.id }).select("id").single());
          await ok(admin.from("transcript_lines").insert({ event_id: event.id, idx: 0, speaker: "Olive", text: statement }));
          const fact = await ok(admin.from("facts").insert({ event_id: event.id, project_id: client.id, section: "budget", statement, verdict: "approved", verified_by: tess.id, verified_at: new Date().toISOString(), origin: "ai", supersedes_id: said.at(-1)?.fact ?? null, change_type: i ? "changed" : "new", evidence: [], position: i }).select("id").single());
          said.push({ event: event.id, fact: fact.id });
        }
        await ok(admin.from("events").update({ status: "submitted", submitted_at: new Date().toISOString(), submitted_by: tess.id }).in("id", said.map((s) => s.event)));
        await ok(admin.from("audit_log").insert({ actor_id: ruth.id, action: "fact.correct", object_type: "fact", object_id: said[1].fact, detail: { statement: "Olive can go to $395,000." } }));
        for (let i = 0; i < 80 && (await ok(admin.from("mailboxes").select("sync_started_at").eq("agent_id", ruth.id).single())).sync_started_at; i += 1) await sleep(250);
        await ok(admin.from("mailboxes").update({ last_sync_at: "2026-01-01T00:00:00Z" }).eq("agent_id", ruth.id));

        await call(boss, "adminSetClosed", { user_id: ruth.id, closed: true });
        const out = await rpc(ruth, "me");
        check("a closed User is turned away", () => assert.match(refusal(out), /^401 This account is closed\./));
        const shared = await rpc(null, "shareView", { token: link.token });
        const tried = await Promise.all([rpc(tess, "getProject", { project_id: client.id }), rpc(tess, "getTask", { task_id: task.id }), rpc(boss, "getProject", { project_id: client.id }), rpc(boss, "mailStatus", { agent_id: ruth.id })]);
        check("the share link is over, and neither the VA nor an admin works in the account", () => assert.deepEqual([shared.status, ...tried.map(refusal)], [404, ...tried.map(() => "403 This account is closed.")]));
        const lists = JSON.stringify([await call(tess, "me"), await call(tess, "vaWorklist"), await call(boss, "vaWorklist")]);
        check("no list has a closed User", () => assert.ok(!lists.includes(ruth.id)));
        const job = await fetch(`${APP}/api/cron/daily`, { headers: cronHeaders() });
        const [watch, box, notes] = [await ok(admin.from("watches").select("last_checked_at").eq("agent_id", ruth.id).single()), await ok(admin.from("mailboxes").select("last_sync_at").eq("agent_id", ruth.id).single()), await ok(admin.from("notifications").select("kind").eq("agent_id", ruth.id))];
        check("the daily job checks no watch and no mailbox, and sends no brief", () => assert.deepEqual([job.status, watch.last_checked_at, Date.parse(box.last_sync_at), notes], [200, null, Date.parse("2026-01-01T00:00:00Z"), []]));

        await call(boss, "adminSetClosed", { user_id: ruth.id, closed: false });
        const back = await call(ruth, "me");
        const again = await rpc(null, "shareView", { token: link.token });
        check("open again, all is as it was, the assistant too", () => assert.deepEqual([back.assistant, again.status], [tess.name, 200]));

        const refused = await rpc(boss, "adminSetClosed", { user_id: tess.id, closed: true });
        const since = (await ok(admin.from("assignments").select("created_at").eq("agent_id", ruth.id).single())).created_at;
        await call(tess, "setTaskEta", { task_id: task.id, eta: new Date(Date.now() + 86400000).toISOString() });
        await call(tess, "taskTimer", { task_id: task.id, action: "start" });
        await call(boss, "adminSetClosed", { user_id: tess.id, closed: true, successor_id: va.id });
        const links = await ok(admin.from("assignments").select("va_id,created_at").eq("agent_id", ruth.id));
        const timer = await ok(admin.from("tasks").select("timer_started_at").eq("id", task.id).single());
        check("a VA who leaves hands the Users on, with the day, and the timer stops", () => assert.deepEqual([refusal(refused), links, timer.timer_started_at], ["400 Choose who takes over.", [{ va_id: va.id, created_at: since }], null]));

        // A past client is left out of every list, and it is in the copy.
        await call(ruth, "updateProject", { project_id: client.id, archive: true });
        const list = await call(boss, "adminExport", { user_id: ruth.id });
        const copy = await call(boss, "adminExport", { user_id: ruth.id, project_id: client.id });
        const file = await (await fetch(copy.files[0].url)).text();
        check("the copy has the words, the notes and the files", () => assert.deepEqual([list.clients, copy.notes.map((n) => n.statement), copy.earlier.length, copy.conversations.map((c) => c.lines[0].text), copy.requests.map((r) => r.title), file], [[{ id: client.id, files: 1 }], ["Olive can go to $390,000.", "Olive can go to $370,000."], 0, ["Olive can go to $390,000.", "Olive can go to $370,000."], ["Find three homes"], "The offer."]));
        const byVa = await rpc(va, "adminExport", { user_id: ruth.id });
        check("only an admin gets it", () => assert.equal(byVa.status, 403));

        // Who served the one who left is in the log under the VA. That row goes too.
        const theirs = async () => {
          const rows = await everything();
          return { ...rows, audit_log: JSON.parse(rows.audit_log).filter((r) => r.detail?.agent_id !== ruth.id) };
        };
        const others = await theirs();
        const wrong = await rpc(boss, "adminDeleteUser", { user_id: ruth.id, confirm: "Ruth" });
        const worked = await rpc(boss, "adminDeleteUser", { user_id: tess.id });
        check("another name deletes nothing, and a VA who did work stays", () => assert.deepEqual([wrong.status, worked.status], [400, 400]));
        const holds = await call(boss, "adminAccountHolds", { user_id: ruth.id });
        await call(boss, "adminDeleteUser", { user_id: ruth.id, confirm: ruth.name });
        gone = true;
        const left = {};
        for (const table of ["projects", "events", "tasks", "watches", "mailboxes", "mail_messages", "mail_senders", "client_contacts", "contact_prefs", "assignments", "notifications", "push_devices", "user_notes"]) left[table] = (await ok(admin.from(table).select("agent_id").eq("agent_id", ruth.id))).length;
        for (const table of ["facts", "files", "share_links"]) left[table] = (await ok(admin.from(table).select("id").eq("project_id", client.id))).length;
        left.lines = (await ok(admin.from("transcript_lines").select("id").in("event_id", said.map((s) => s.event)))).length;
        left.profiles = (await ok(admin.from("profiles").select("id").eq("id", ruth.id))).length;
        left.storage = (await ok(admin.storage.from("files").list(ruth.id))).length;
        const signs = await admin.auth.admin.getUserById(ruth.id);
        check("nothing is left in any table, in storage or of the sign in", () => assert.deepEqual([Object.entries(left).filter(([, n]) => n), !!signs.data?.user], [[], false]));
        const log = await ok(admin.from("audit_log").select("actor_id,action,detail").or(`actor_id.eq.${ruth.id},object_id.in.(${[ruth.id, client.id, task.id, ...said.flatMap((s) => [s.event, s.fact])].join(",")})`));
        check("the log keeps one row, with the counts and no name", () => assert.deepEqual(log, [{ actor_id: boss.id, action: "user.delete", detail: { role: "agent", clients: 1, requests: 1, files: 1, conversations: holds.conversations } }]));
        const after = await theirs();
        check("the other User has every row", () => assert.deepEqual(after, others));
      } finally {
        // Notes stay locked until their conversation is gone.
        await admin.from("events").delete().eq("agent_id", ruth.id);
        await admin.from("projects").delete().eq("agent_id", ruth.id);
        await removePeople(admin, gone ? { ...set, user: null } : set);
      }
    });
  } finally {
    if (app) await app.stop();
    fs.rmSync(pushDir, { recursive: true, force: true });
    await standin.close();
    // --keep leaves the people and their mail in the database, for a look at what a run wrote.
    if (people && !process.argv.includes("--keep")) await removePeople(admin, people);
  }
  return runner.summary();
}

runMain(main);
