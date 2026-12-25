// One pass through the screens of client contacts and email in a real browser, against the real local backend.
// A person signs in on /login with a real password and clicks. Only the AI is a stand in.
//
//   set -a && . <local.env> && set +a
//   node --import ./tests/alias-hooks.mjs --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/integration/screens.mjs
//
// It refuses to run unless NEXT_PUBLIC_SUPABASE_URL starts with http://127.0.0.1. Pictures go to INT_SHOTS, or to a
// folder in the system's temporary directory, never into the repo. INT_SHOTS_TAG names the state they show (after).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { APP, Refusal, applyLaterMigrations, call, createRunner, ensureBuild, localSettings, mailTablesExist, makePeople, migrationCommands, removePeople, serviceClient, signIn, sleep, startApp, zoneAtTen } from "./setup.mjs";
import { startStandin } from "./standin.mjs";

const SHOTS = process.env.INT_SHOTS || path.join(os.tmpdir(), "notique-int-screens");
const TAG = process.env.INT_SHOTS_TAG || "after";
const TOURS = ["va-home", "va-verify", "va-ticket", "agent-home", "agent-project", "admin"];
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

function loadBrowser() {
  try {
    return createRequire(import.meta.url)("playwright").chromium;
  } catch {
    throw new Refusal("Playwright for Node is not installed where this test can find it. Install it, or put its folder in NODE_PATH.");
  }
}

async function main() {
  const settings = localSettings();
  const admin = serviceClient(settings);
  if (!(await mailTablesExist(admin))) {
    throw new Refusal(["Refusing to run: the client contacts and email tables are missing in the local database. Apply the migration first:", ...migrationCommands().map((c) => `  ${c}`)].join("\n"));
  }
  applyLaterMigrations();
  const chromium = loadBrowser();
  const { PRACTICE_PEOPLE } = await import("@/lib/server/mail/practice/people");
  fs.mkdirSync(SHOTS, { recursive: true });

  ensureBuild(settings, process.argv.includes("--build"));
  const standin = await startStandin(0);
  let app = null;
  let people = null;
  let browser = null;
  const runner = createRunner();
  const { step } = runner;
  const pictures = [];

  try {
    app = await startApp(settings, standin.url);
    people = await makePeople(admin, zoneAtTen());
    const { va, user } = people;
    for (const person of [va, user]) await signIn(settings, person);
    console.log(`App on ${APP} (pid ${app.pid}), run ${people.run}. Pictures go to ${SHOTS}.`);

    // What is there before anybody looks: four cards, and one phone number the user put on Dana's card.
    const cards = {};
    for (const [key, client_name, deal_type] of [
      ["dana", "Dana Whitfield", "buyer"],
      ["mercer", "Evan and Natalie Mercer", "buyer"],
      ["margaret", "Margaret Ellis", "seller"],
      ["victor", "Victor Han", "buyer"],
    ]) {
      cards[key] = await call(va, "createProject", { agent_id: user.id, client_name, deal_type });
    }
    await call(user, "addClientContact", { project_id: cards.dana.id, kind: "phone", value: "(310) 555-0123" });
    const DANA = PRACTICE_PEOPLE.dana.email;
    const EVAN = PRACTICE_PEOPLE.evan.email;

    browser = await chromium.launch();

    /** A browser of one person, signed in through the sign in page. */
    async function openAs(person, viewport) {
      const context = await browser.newContext({ viewport });
      // These people have used the product before, so no first visit tour stands in front of a screen.
      await context.addInitScript(
        ({ id, tours }) => {
          for (const name of tours) window.localStorage.setItem(`notique.tour.${id}.${name}`, "1");
        },
        { id: person.id, tours: TOURS },
      );
      const page = await context.newPage();
      const problems = [];
      page.on("pageerror", (err) => problems.push(String(err)));
      page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
      await page.goto(`${APP}/login`);
      await page.getByLabel("Email").fill(person.email);
      await page.getByRole("textbox", { name: "Password" }).fill(person.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL(person.role === "va" ? /\/va/ : /\/agent/, { timeout: 30000 });
      return { page, context, problems };
    }

    let count = 0;
    async function shot(page, what) {
      // Dialogs and toasts move into place first.
      await sleep(450);
      count += 1;
      const file = path.join(SHOTS, `${String(count).padStart(2, "0")}-${TAG}-${what}.png`);
      await page.screenshot({ path: file });
      pictures.push(file);
    }
    const widths = (page) => page.evaluate(() => ({ page: document.documentElement.scrollWidth, window: window.innerWidth }));
    async function fits(check, page, label) {
      const w = await widths(page);
      check(`${label} does not scroll sideways`, () => assert.ok(w.page <= w.window, `the page is ${w.page} wide in a window of ${w.window}`));
    }
    const section = (page, name) => page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name });
    const senders = (page) => page.getByRole("heading", { name: /^Who are these senders\?/ });
    const sendersLeft = (page, n) => page.getByRole("heading", { name: new RegExp(`^Who are these senders\\?\\s*${n}$`) }).waitFor({ timeout: 15000 });
    const emailsOn = async (projectId) => ((await admin.from("client_contacts").select("value").eq("project_id", projectId).eq("kind", "email")).data ?? []).map((r) => r.value);
    async function until(met, ms = 15000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await met()) return;
    }
    const emailCard = (page) => page.locator("main div.rounded-xl", { has: page.getByText("Email", { exact: true }) }).first();
    const clean = (problems, allowed = []) => problems.filter((p) => !allowed.some((a) => p.includes(a)));

    /* ---------- the VA, at a desk ---------- */

    const desk = await openAs(va, DESK);
    const page = desk.page;

    await step(1, "The VA signs in and finds Email on Email and uploads, not connected", async (check) => {
      await page.getByRole("heading", { name: "Today", level: 1 }).waitFor();
      await section(page, /^Email and uploads/).click();
      await page.getByRole("heading", { name: "Email and uploads", level: 1 }).waitFor();
      await page.getByRole("button", { name: "Connect practice mailbox" }).waitFor();
      const text = await emailCard(page).innerText();
      check("the card says Not connected and what it is", () => assert.match(text, /Email\s+Practice mailbox\s+Not connected\s+Simulated client email for Jarvis, for testing\.\s+Connect practice mailbox/));
      const waiting = await senders(page).count();
      check("no sender waits", () => assert.equal(waiting, 0));
      await shot(page, "va-sources-not-connected");
    });

    await step(2, "Connect practice mailbox: one press, then the first check", async (check) => {
      await page.getByRole("button", { name: "Connect practice mailbox" }).click();
      await emailCard(page).getByText(/^Checked .+\. 5 senders need a client\.$/).waitFor({ timeout: 60000 });
      await sendersLeft(page, 5);
      await shot(page, "va-first-check-five-senders");
      const card = await emailCard(page).innerText();
      check("the card is the practice mailbox, checked, with Check now and Disconnect", () => assert.match(card, /Email\s+Practice mailbox\s+None this week\s+Checked [a-z0-9 ]+\. 5 senders need a client\.\s+Check now\s+Disconnect/));
      const rows = await page.locator("main ul li", { has: page.getByRole("button", { name: "Add to client" }) }).allInnerTexts();
      check("five rows, each with a name, an address and a count", () => {
        assert.equal(rows.length, 5);
        for (const row of rows) assert.match(row, /^.+\n\S+@\S+\n(1 email, .+|\d+ emails, last one .+)\n/);
      });
      const picked = await page.getByLabel("Client for Dana Whitfield").inputValue();
      check("Dana's row already offers Dana's card", () => assert.equal(picked, cards.dana.id));
      const badge = await section(page, /^Email and uploads/).innerText();
      check("the sidebar counts the five", () => assert.match(badge, /Email and uploads\s*5/));
    });

    await step(3, "Add to client: Undo is offered, then the address is saved and the email is filed", async (check) => {
      const row = page.locator("main ul li", { hasText: DANA });
      await row.getByRole("button", { name: "Add to client" }).click();
      const line = page.locator("main").getByText("Added to Dana Whitfield.", { exact: true });
      await line.waitFor({ timeout: 15000 });
      await sendersLeft(page, 4);
      const undos = await page.locator("main").getByRole("button", { name: "Undo" }).count();
      check("the line in its place offers Undo", () => assert.equal(undos, 1));
      // Nothing is sent while Undo stands there.
      const early = await emailsOn(cards.dana.id);
      check("the address is not on the card yet", () => assert.deepEqual(early, []));
      await line.waitFor({ state: "detached", timeout: 20000 });
      const left = await row.count();
      check("Dana's row is gone", () => assert.equal(left, 0));
      await until(async () => (await emailsOn(cards.dana.id)).length > 0);
      const now = await emailsOn(cards.dana.id);
      check("the address is on the card once Undo is gone", () => assert.deepEqual(now, [DANA]));
      await shot(page, "va-sender-added");
      // The check waits a few seconds for more addresses, reads the conversation and files it.
      await emailCard(page).getByText(/^1 this week/).waitFor({ timeout: 90000 });
      await emailCard(page).getByText(/^Checked /).waitFor({ timeout: 30000 });
      await shot(page, "va-email-filed");
      const badge = await section(page, /^Conversations/).innerText();
      check("the queue counts one conversation", () => assert.match(badge, /Conversations\s*1/));
    });

    await step(4, "The email conversation opens in Verify and says where it came from", async (check) => {
      await section(page, /^Conversations/).click();
      const row = page.locator("main li", { hasText: "Dana Whitfield", has: page.getByRole("button", { name: "Verify" }) });
      await row.waitFor();
      const cells = await row.innerText();
      check("the queue row names the source", () => assert.match(cells, /Seeing the two townhomes\s+Dana Whitfield\s*, Email\s/));
      await shot(page, "va-queue-email-row");
      await row.getByRole("button", { name: "Verify" }).click();
      await page.getByRole("heading", { name: "Seeing the two townhomes", level: 1 }).waitFor({ timeout: 30000 });
      const header = await page.getByRole("heading", { name: "Seeing the two townhomes", level: 1 }).locator("xpath=..").innerText();
      check("the header reads Email, practice mailbox", () => assert.match(header, /Dana Whitfield, Email, practice mailbox, /));
      await page.getByText(/^From Dana Whitfield/).first().waitFor({ timeout: 15000 });
      await shot(page, "va-verify-email-conversation");
    });

    await step(5, "A card gets an address and a number in the contacts dialog", async (check) => {
      await page.goto(`${APP}/va?view=projects`);
      await page.getByRole("button", { name: /Evan and Natalie Mercer/ }).click();
      await page.getByRole("heading", { name: "Evan and Natalie Mercer", level: 1 }).waitFor();
      await page.getByRole("button", { name: "Add email", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Client contacts" });
      await dialog.waitFor();
      await shot(page, "va-contacts-dialog-empty");
      const email = dialog.getByRole("group", { name: "Email" });
      const phone = dialog.getByRole("group", { name: "Phone" });
      await email.getByLabel("Email address").fill(EVAN);
      await email.getByLabel("Name").fill("Evan Mercer");
      const buttons = await dialog.getByRole("button", { name: "Add" }).count();
      check("a first contact has one button, the one that saves", () => assert.equal(buttons, 0));
      await email.getByLabel("Name").press("Enter");
      await dialog.getByRole("button", { name: `Remove ${EVAN}` }).waitFor({ timeout: 15000 });
      await phone.getByLabel("Phone number").fill("310 555 0188");
      await phone.getByLabel("Phone number").press("Enter");
      await dialog.getByRole("button", { name: "Remove 310 555 0188" }).waitFor({ timeout: 15000 });
      const fields = [await email.getByLabel("Email address").inputValue(), await phone.getByLabel("Phone number").inputValue()];
      check("both fields are empty again", () => assert.deepEqual(fields, ["", ""]));

      // Dana's number, typed another way. The sentence shows it the way this dialog does.
      await phone.getByLabel("Phone number").fill("+1 (310) 555-0123");
      await phone.getByRole("button", { name: "Add" }).click();
      const refusal = phone.getByText(/is already on Dana Whitfield/);
      await refusal.waitFor({ timeout: 15000 });
      const sentence = await refusal.innerText();
      check("the refusal names the number as the screens write it", () => assert.equal(sentence, "310 555 0123 is already on Dana Whitfield. A number can belong to one client."));
      await shot(page, "va-contacts-dialog-number-taken");
      const typed = await phone.getByLabel("Phone number").inputValue();
      check("what was typed is still there to fix", () => assert.equal(typed, "+1 (310) 555-0123"));
      await phone.getByLabel("Phone number").fill("");
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "hidden" });
      await refusal.waitFor({ state: "hidden", timeout: 15000 });
      const head = await page.getByRole("heading", { name: "Evan and Natalie Mercer", level: 1 }).locator("xpath=../..").innerText();
      check("the card shows the address with its name, and the number", () => {
        assert.ok(head.replace(/\u00a0/g, " ").includes(`${EVAN} (Evan Mercer)`), head);
        assert.ok(head.replace(/\u00a0/g, " ").includes("310 555 0188"), head);
      });
      const openers = [await page.getByRole("button", { name: "Edit contacts" }).count(), await page.getByRole("button", { name: "Add email", exact: true }).count()];
      check("the link became the pencil", () => assert.deepEqual(openers, [1, 0]));
      await shot(page, "va-card-with-contacts");
    });

    await step(6, "The VA's mail screens on a phone", async (check) => {
      await page.setViewportSize(PHONE);
      await page.goto(`${APP}/va?view=sources`);
      await senders(page).waitFor({ timeout: 30000 });
      await emailCard(page).scrollIntoViewIfNeeded();
      await fits(check, page, "Email and uploads at 390");
      await shot(page, "va-phone-sources-email-card");
      const rows = page.locator("main ul li", { has: page.getByRole("button", { name: "Not a client" }) });
      await rows.last().scrollIntoViewIfNeeded();
      const row = await rows.last().boundingBox();
      const controls = [await rows.last().getByRole("combobox").boundingBox(), await rows.last().getByRole("button", { name: "Add to client" }).boundingBox(), await rows.last().getByRole("button", { name: "Not a client" }).boundingBox()];
      check("a sender's row keeps its picker and both answers inside the card", () => {
        for (const box of controls) assert.ok(box && row && box.x >= row.x && box.x + box.width <= row.x + row.width + 0.5, JSON.stringify({ row, box }));
      });
      await shot(page, "va-phone-senders");
      await page.goto(`${APP}/va?view=project&id=${cards.mercer.id}`);
      await page.getByRole("button", { name: "Edit contacts" }).click();
      await page.getByRole("dialog", { name: "Client contacts" }).waitFor();
      await fits(check, page, "The contacts dialog at 390");
      await shot(page, "va-phone-contacts-dialog");
      await page.getByRole("dialog", { name: "Client contacts" }).getByRole("button", { name: "Done" }).click();
      check("nothing went wrong in the VA's browser", () => assert.deepEqual(clean(desk.problems, ["status of 400"]), []));
    });
    await desk.context.close();

    /* ---------- the user, on a phone ---------- */

    const hand = await openAs(user, PHONE);
    const mine = hand.page;

    await step(7, "The user's project shows the contacts and the email under Conversations", async (check) => {
      await mine.getByRole("button", { name: /^Dana Whitfield/ }).first().click();
      await mine.getByRole("heading", { name: "Dana Whitfield", level: 1 }).waitFor({ timeout: 30000 });
      await mine.getByRole("button", { name: "Edit contacts" }).waitFor();
      const head = (await mine.getByRole("heading", { name: "Dana Whitfield", level: 1 }).locator("xpath=../..").innerText()).replace(/\u00a0/g, " ");
      check("the contacts line holds the number and the address", () => {
        assert.ok(head.includes("310 555 0123"), head);
        assert.ok(head.includes(DANA), head);
      });
      await fits(check, mine, "The user's project at 390");
      await shot(mine, "user-phone-project-contacts-line");
      await mine.getByRole("tab", { name: /^Conversations/ }).click();
      const entry = mine.locator("main div.rounded-xl", { hasText: "Seeing the two townhomes" }).first();
      await entry.waitFor({ timeout: 15000 });
      const words = await entry.innerText();
      // The mailbox name is for the VA. The user reads only that it is an email.
      check("the entry reads Email, without the name of the mailbox", () => assert.match(words, /Seeing the two townhomes\s+Email, [A-Z][a-z]{2} \d/));
      check("and does not claim to be verified", () => assert.doesNotMatch(words, /Verified/));
      await entry.scrollIntoViewIfNeeded();
      await fits(check, mine, "The user's conversations at 390");
      await shot(mine, "user-phone-timeline-email");
    });

    await step(8, "The user edits contacts on a phone", async (check) => {
      await mine.getByRole("button", { name: "Edit contacts" }).click();
      const dialog = mine.getByRole("dialog", { name: "Client contacts" });
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Remove 310 555 0123" }).waitFor();
      await dialog.getByRole("button", { name: `Remove ${DANA}` }).waitFor();
      await fits(check, mine, "The user's contacts dialog at 390");
      await shot(mine, "user-phone-contacts-dialog");
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "hidden" });
      await mine.setViewportSize(DESK);
      await mine.getByText("Seeing the two townhomes").first().waitFor();
      await shot(mine, "user-desk-timeline-email");
      check("nothing went wrong in the user's browser", () => assert.deepEqual(clean(hand.problems), []));
    });
    await hand.context.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (app) await app.stop();
    await standin.close();
    if (people) await removePeople(admin, people);
  }
  console.log(`${pictures.length} pictures in ${SHOTS}`);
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
