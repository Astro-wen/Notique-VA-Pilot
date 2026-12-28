// One real journey: a User on her phone and her VA at a desk, real sign in, real database, REAL model (a few paid calls).
// Local:  set -a && . <local.env> && set +a && OPENROUTER_API_KEY=<key> npm run test:journey    add -- --build to build first
// A site: JOURNEY_BASE=https://<site> JOURNEY_USER_EMAIL= JOURNEY_USER_PASSWORD= JOURNEY_VA_EMAIL= JOURNEY_VA_PASSWORD= npm run test:journey
// Local makes and removes its own people. A site is touched through its screens only, and keeps the one client made here. Pictures: JOURNEY_SHOTS.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP, ROOT, Refusal, applyLaterMigrations, createRunner, ensureBuild, loadBrowser, localSettings, makePeople, removePeople, runMain, serviceClient, sleep, startApp } from "../integration/setup.mjs";

const SITE = (process.env.JOURNEY_BASE || "").trim().replace(/\/+$/, "");
/** Every run gets a folder of its own in here. */
const SHOTS_HOME = path.resolve(process.env.JOURNEY_SHOTS || path.join(os.tmpdir(), "notique-journey"));
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const DESK = { viewport: { width: 1440, height: 900 } };
const HOME_ZONE = "America/Los_Angeles";

const SECOND = 1000;
/** A screen answers a press. */
const SOON = 30 * SECOND;
/** Something the other person did shows up here. The screens look again every 15 or 30 seconds. */
const ARRIVES = 90 * SECOND;
/** The model reads a conversation or writes a draft: two tries of up to 150 seconds each. */
const MODEL = 330 * SECOND;

/* ---------- Who and where ---------- */

/** The two accounts of a running site, from the environment, or a Refusal that names what is missing. */
function siteAccounts() {
  let url = null;
  try {
    url = new URL(SITE);
  } catch {
    throw new Refusal("Refusing to run: JOURNEY_BASE is not an address. Example: https://notiqueva.vercel.app");
  }
  const here = ["127.0.0.1", "localhost"].includes(url.hostname);
  if (url.protocol !== "https:" && !here) throw new Refusal("Refusing to run: JOURNEY_BASE must start with https://, or the passwords would travel in the open.");
  const names = ["JOURNEY_USER_EMAIL", "JOURNEY_USER_PASSWORD", "JOURNEY_VA_EMAIL", "JOURNEY_VA_PASSWORD"];
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) throw new Refusal(`Refusing to run: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. The two accounts must exist on ${url.host}, and the VA must be assigned to the User.`);
  const [userEmail, userPassword, vaEmail, vaPassword] = names.map((name) => process.env[name]);
  return { user: { email: userEmail, password: userPassword }, va: { email: vaEmail, password: vaPassword } };
}

/** What the app needs to reach the real model from this shell: the key, and the way out when there is a proxy. */
function realModel() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Refusal("Refusing to run: OPENROUTER_API_KEY is not set. This test uses the real model.");
  const passed = ["OPENROUTER_MODEL", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"].filter((name) => process.env[name]);
  const proxied = process.env.HTTPS_PROXY || process.env.https_proxy;
  return { OPENROUTER_API_KEY: key, ...(proxied ? { NODE_USE_ENV_PROXY: "1" } : {}), ...Object.fromEntries(passed.map((name) => [name, process.env[name]])) };
}

/** Local mode: the app from this work tree on the local database, and people who exist for this run only. */
async function openLocal() {
  const settings = localSettings();
  const model = realModel();
  applyLaterMigrations();
  ensureBuild(settings, process.argv.includes("--build"));
  const admin = serviceClient(settings);
  const app = await startApp(settings, null, model);
  let people = null;
  const close = async () => {
    await app.stop();
    if (!people) return;
    const agent = people.user.id;
    // Files stay in storage when their rows go, and a person who wrote a message can only go once the message is gone.
    const files = await admin.from("files").select("path,projects!inner(agent_id)").eq("projects.agent_id", agent);
    const paths = (files.data ?? []).map((f) => f.path).filter(Boolean);
    if (paths.length) await admin.storage.from("files").remove(paths);
    const tasks = await admin.from("tasks").select("id").eq("agent_id", agent);
    const ids = (tasks.data ?? []).map((t) => t.id);
    if (ids.length) await admin.from("task_messages").delete().in("task_id", ids);
    await removePeople(admin, people);
  };
  try {
    // The helper makes a second VA as well. She has no part in this and goes with the others.
    people = await makePeople(admin, HOME_ZONE);
  } catch (err) {
    await close();
    throw err;
  }
  /** Which models answered. Only for the report: no step reads the database. */
  const models = async () => {
    const [events, tasks] = await Promise.all([admin.from("events").select("id").eq("agent_id", people.user.id), admin.from("tasks").select("id").eq("agent_id", people.user.id)]);
    const of = (rows) => (rows.data ?? []).map((r) => r.id);
    const [reads, drafts] = await Promise.all([admin.from("audit_log").select("detail").eq("action", "event.extract").in("object_id", of(events)), admin.from("task_drafts").select("model").in("task_id", of(tasks))]);
    return [...(reads.data ?? []).map((r) => `read a conversation: ${r.detail?.model}`), ...(drafts.data ?? []).map((r) => `wrote a draft: ${r.model}`)];
  };
  return { base: APP, user: people.user, va: people.va, zone: HOME_ZONE, models, close };
}

/** Site mode: two accounts that exist there, and nothing but a browser. */
function openSite() {
  return { base: SITE, ...siteAccounts(), zone: undefined, models: null, close: async () => {} };
}

/** A site on the internet is reached through the proxy of this shell, when there is one. */
function browserOptions(base) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  return base.startsWith("https://") && proxy ? { proxy: { server: proxy } } : {};
}

/* ---------- Days and words ---------- */

const ymd = (at, timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** A working day at least `from` days ahead: as a person writes it, and a pattern for it on any screen ("Fri, Jan 2", "January 2, 2027"). */
function workday(from) {
  const start = Date.parse(ymd(new Date(), HOME_ZONE));
  let at = new Date(start + from * 86400000);
  while ([0, 6].includes(at.getUTCDay())) at = new Date(at.getTime() + 86400000);
  const part = (options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(at);
  const month = part({ month: "long" });
  const day = at.getUTCDate();
  const seen = `${month.slice(0, 3)}(?:${month.slice(3) || "(?!)"})?\\.? ${day}(?!\\d)`;
  return { at, said: `${part({ weekday: "long" })}, ${month} ${day}`, seen: new RegExp(seen), promised: new RegExp(`(?:Promised|Due|For|Needed)[^\\n]{0,24}${seen}`, "i") };
}

const flat = (text) => text.replace(/\s+/g, " ").trim();
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The bracketed places a draft leaves for the VA, such as [ADD: price]. */
const OPEN_PLACE = /\[(?:ADD|NEEDS?)\b[^\]]*\]/gi;

/* ---------- The journey ---------- */

async function main() {
  const inside = path.relative(ROOT, SHOTS_HOME);
  if (!inside.startsWith("..") && !path.isAbsolute(inside)) throw new Refusal("Refusing to run: JOURNEY_SHOTS must be a folder outside the repo.");
  const chromium = loadBrowser();
  const place = SITE ? openSite() : await openLocal();
  const { base, user, va } = place;

  const secrets = [user.password, va.password];
  const scrub = (text) => secrets.reduce((clean, secret) => clean.split(secret).join("(password)"), String(text));
  /** Playwright quotes what it typed in its errors, so an error goes out without the passwords. */
  const safe = (err) => {
    const clean = new Error(scrub(err?.message ?? err));
    clean.stack = scrub(err?.stack ?? err);
    return clean;
  };

  const now = new Date();
  const stamp = `${ymd(now, HOME_ZONE)} ${new Intl.DateTimeFormat("en-GB", { timeZone: HOME_ZONE, hour: "2-digit", minute: "2-digit" }).format(now)}`;
  const CLIENT = `Dana Whitfield (journey ${stamp})`;
  const FIRST_DAY = workday(6);
  const NEW_DAY = workday(9);
  const FIRST_NOTE = `Just got off the phone with Dana. She wants to offer $640,000 on 12 Cedar Street, close in 30 days, and have the home inspection done in the first 10 days. I promised her a short email that sums up the offer, and she will have it by ${FIRST_DAY.said}.`;
  const SECOND_NOTE = `Dana called again. Her sister is visiting, so I told her she will have the email that sums up the offer by ${NEW_DAY.said} instead of ${FIRST_DAY.said}. Nothing else about the offer changes.`;
  // The time tells it apart from the message of an earlier journey on the same site.
  const HER_MESSAGE = `This reads well. Did you leave out the washer and dryer on purpose? (${stamp})`;
  const HIS_ANSWER = "Yes, your note did not mention them. I can add a line if you want them in.";
  const HER_CHANGE = "Please add that the washer and dryer stay with the home.";

  const SHOTS = path.join(SHOTS_HOME, now.toISOString().slice(0, 19).replace(/:/g, "-"));
  fs.mkdirSync(SHOTS, { recursive: true });

  const runner = createRunner();
  const rows = [];
  const written = [];
  const left = { conversations: 0, tickets: new Set() };
  const open = [];
  let stopped = false;
  let shots = 0;
  let browser = null;

  async function shot(page, what) {
    // Dialogs and toasts move into place first.
    await sleep(500);
    shots += 1;
    await page.screenshot({ path: path.join(SHOTS, `${String(shots).padStart(2, "0")}-${what}.png`) });
  }

  /** One step. A check that fails is kept and the step goes on. A step that cannot go on ends the journey, because the next one stands on it. */
  async function step(title, body) {
    const number = rows.length + 1;
    if (stopped) return void rows.push({ number, title, result: "not run", seconds: "" });
    const started = Date.now();
    let wrong = 0;
    await runner.step(number, title, async (check) => {
      try {
        await body((label, test) =>
          check(label, () => {
            try {
              test();
            } catch (err) {
              wrong += 1;
              throw safe(err);
            }
          }),
        );
      } catch (err) {
        wrong += 1;
        stopped = true;
        for (const [who, page] of open) await shot(page, `stopped-${who}`).catch(() => {});
        throw safe(err);
      }
    });
    rows.push({ number, title, result: wrong ? "FAIL" : "pass", seconds: ((Date.now() - started) / 1000).toFixed(1) });
  }

  /** Waits until `look` answers something true, and says in plain words what never came. */
  async function until(what, ms, look) {
    for (const end = Date.now() + ms; ; ) {
      const seen = await look();
      if (seen) return seen;
      if (Date.now() > end) throw new Error(`Waited ${Math.round(ms / 1000)} seconds, and this did not happen: ${what}`);
      await sleep(500);
    }
  }

  /** A browser of one person, signed in on /login. */
  async function signInAs(who, person, device, home) {
    const context = await browser.newContext({ ...device, ...(place.zone ? { timezoneId: place.zone } : {}) });
    const page = await context.newPage();
    page.setDefaultTimeout(SOON);
    page.problems = [];
    page.on("pageerror", (err) => page.problems.push(scrub(err)));
    // The first days' tips stand beside a control. A person reads one and closes it, and some close by themselves.
    // One that is closing already is left alone: it takes no click, and the browser tool then waits on it without end.
    await page.addLocatorHandler(page.locator("[data-coach] [role=status]:not([data-closing])").getByRole("button", { name: "Got it" }), (button) => button.click({ timeout: 2000 }).catch(() => {}), { noWaitAfter: true });
    open.push([who, page]);
    await page.goto(`${base}/login`);
    await page.getByLabel("Email").fill(person.email);
    await page.getByRole("textbox", { name: "Password" }).fill(person.password);
    await press(page, page.getByRole("button", { name: "Sign in" }));
    const refused = page.getByRole("alert").filter({ hasText: /\S/ }).first();
    await Promise.race([page.waitForURL(home, { timeout: SOON }), refused.waitFor({ timeout: SOON }).then(async () => Promise.reject(new Error(`Sign in of the ${who} was refused: ${await refused.innerText()}`)), () => new Promise(() => {}))]);
    return page;
  }

  /** A finger on the phone, a mouse at the desk. */
  const press = (page, target) => (page.viewportSize().width < 500 ? target.tap() : target.click());
  const main = (page) => page.locator("main").innerText();

  /* ---------- the User, on her phone ---------- */

  let phone = null;
  let desk = null;
  /** The first name of the VA as the User reads it. */
  let assistant = "";

  /** Her note goes in, and the screen says who has it. The dialog is already open. */
  async function sendNote(text, client) {
    const dialog = phone.getByRole("dialog");
    await press(phone, dialog.getByRole("button", { name: "Note", exact: true }));
    await dialog.getByRole("textbox", { name: "Note", exact: true }).fill(text);
    if (client) {
      const name = dialog.getByLabel("Client name");
      // A User who has clients picks from them first. The name of that field holds the chosen client too.
      if (!(await name.isVisible())) await dialog.getByRole("combobox", { name: /^Client(?! name)/ }).selectOption("new");
      await name.fill(client);
    }
  }
  async function handOver() {
    const dialog = phone.getByRole("dialog");
    const send = dialog.getByRole("button", { name: /^Send to / });
    assistant ||= (await send.innerText()).replace(/^Send to /, "").trim();
    await press(phone, send);
    const done = dialog.getByRole("button", { name: "Done", exact: true });
    await done.waitFor({ timeout: 2 * SOON });
    left.conversations += 1;
    return done;
  }
  const herTab = (name) => press(phone, phone.getByRole("tab", { name }));
  /** Her request, in its own sheet. */
  const herSheet = () => phone.getByRole("dialog").first();
  /** The requests on the client's page, one row each. */
  const herRequests = () => phone.locator("main li > button").filter({ hasText: /offer|Cedar|email|summar/i });

  /** Waits until a new conversation has been read, as she sees it: the notes of the newest one are on the page. */
  async function readByModel(before) {
    const latest = phone.locator("main").getByText(/^Latest conversation/).locator("xpath=..");
    return until("the notes of the new conversation show on her phone", MODEL, async () => {
      const text = await main(phone);
      if (/We could not read/i.test(text)) throw new Error("Her phone says the conversation could not be read.");
      if (/Reading your|Reading \d+/.test(text) || !(await latest.count())) return null;
      const now = await latest.innerText();
      return now === before ? null : now;
    });
  }

  /* ---------- the VA, at a desk ---------- */

  const section = (name) => press(desk, desk.getByRole("navigation", { name: "Sections" }).first().getByRole("button", { name }));
  const queueRow = () => desk.locator("main li").filter({ hasText: CLIENT }).filter({ has: desk.getByRole("button", { name: /^(Verify|Continue)$/ }) }).first();
  /** The open tickets of this client, as the list of tickets shows them: "NQ-12" and its words. */
  async function openTickets() {
    await section(/^Tickets/);
    await desk.getByRole("heading", { name: "Tickets", level: 1 }).waitFor();
    await desk.getByRole("tab", { name: /^Open/ }).waitFor();
    // The list and its count come together.
    await until("the list of tickets is there", SOON, async () => /NQ-\d+|No open tickets/.test(await main(desk)));
    const list = desk.locator("main button").filter({ hasText: /NQ-\d+/ }).filter({ hasText: CLIENT });
    const texts = await list.allInnerTexts();
    return { list, texts: texts.map(flat), numbers: texts.map((t) => /NQ-\d+/.exec(t)[0]) };
  }

  /** The ticket that is open beside the list: its title, the text under it, and all of it. */
  const ticketTitle = () => desk.locator("main h2:has(+ p)").first();
  const ticketAbout = async () => flat(await ticketTitle().locator("xpath=following-sibling::p[1]").innerText());
  const ticketText = () => ticketTitle().locator("xpath=../..").innerText();

  /** Goes through one conversation the way the VA does: every note decided, every check ticked, submitted. */
  async function verify(what, picture) {
    await section(/^(Queue|Conversations)/);
    await queueRow().waitFor({ timeout: ARRIVES });
    await shot(desk, `${picture}-list`);
    await press(desk, queueRow().getByRole("button", { name: /^(Verify|Continue)$/ }));
    const notes = desk.locator('[id^="fact-"]');
    await notes.first().waitFor({ timeout: SOON });
    const title = flat(await desk.getByRole("heading", { level: 1 }).innerText());
    const statements = (await notes.evaluateAll((cards) => cards.map((card) => card.querySelector("p")?.textContent ?? ""))).map(flat);
    const summary = flat(await desk.getByRole("heading", { name: "Summary", exact: true }).locator("xpath=../..").innerText()).replace(/^Summary( Edit)?\s*/, "");
    written.push([`${what}, summary`, summary], [`${what}, notes`, statements.map((s) => `- ${s}`).join("\n")]);
    const transcript = flat(await desk.getByRole("region", { name: "Transcript" }).innerText());
    await shot(desk, `${picture}-notes`);

    const pending = desk.locator("[data-pending-fact]");
    const clear = desk.getByRole("button", { name: /^Approve \d+ clear notes?$/ });
    if (await clear.isVisible()) {
      const before = await pending.count();
      await press(desk, clear);
      const approveAll = desk.getByRole("button", { name: /^Approve \d+ notes?$/ });
      await approveAll.waitFor();
      // The window takes no click for a moment after it opens either, so that a double click approves nothing unread. A person reads the list first.
      await sleep(500);
      await press(desk, approveAll);
      await until("the clear notes are approved", SOON, async () => (await pending.count()) < before);
    }
    for (let rest = await pending.count(); rest > 0; rest = await pending.count()) {
      // Verify takes no click for a moment after a decision, so that a double click cannot decide the next note. A person reads that one first.
      await sleep(500);
      const card = pending.first();
      const id = await card.getAttribute("id");
      const approve = card.getByRole("button", { name: /^(Approve|Still open)\b/ });
      if (await approve.count()) await press(desk, approve);
      else {
        await press(desk, card.getByRole("button", { name: /^Edit and (approve|keep open)/ }));
        await press(desk, desk.locator(`#${id}`).getByRole("button", { name: /^Save( and approve)?$/ }));
      }
      await until(`the note is approved: ${statements[0]}`, SOON, async () => (await pending.count()) < rest);
    }
    for (const box of await desk.locator("#verify-checks").getByRole("checkbox").all()) await box.check();
    await shot(desk, `${picture}-decided`);
    await press(desk, desk.getByRole("button", { name: "Submit", exact: true }));
    await press(desk, desk.getByRole("dialog").getByRole("button", { name: /^Submit to / }));
    await desk.getByRole("heading", { name: /^(Queue|Conversations)/, level: 1 }).waitFor();
    await until("the conversation has left the list to verify", SOON, async () => (await queueRow().count()) === 0);
    await shot(desk, `${picture}-submitted`);
    return { title, statements, transcript };
  }

  const NAMES_THE_WORK = /offer|cedar|email|summar|recap/i;
  let ticket = "";
  let delivered = "";

  try {
    browser = await chromium.launch(browserOptions(base));
    console.log(`${SITE ? "Running site" : "Local app"}: ${base}. Client: ${CLIENT}. Promised for ${FIRST_DAY.said}, then ${NEW_DAY.said}.`);
    console.log(`Pictures go to ${SHOTS}.`);

    await step("The User signs in on her phone, adds a client and a note with a promise", async (check) => {
      phone = await signInAs("user", user, PHONE, /\/agent/);
      const add = phone.getByRole("button", { name: "Add conversation" }).first();
      await add.waitFor();
      await sleep(1500);
      await shot(phone, "user-home");
      await press(phone, add);
      await sendNote(FIRST_NOTE, CLIENT);
      await shot(phone, "user-note-written");
      const done = await handOver();
      await shot(phone, "user-note-sent");
      await press(phone, done);
      await phone.getByRole("heading", { name: CLIENT, level: 1 }).waitFor();
      const width = await phone.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      check("her client's page does not scroll sideways", () => assert.ok(width[0] <= width[1], `${width[0]} wide in ${width[1]}`));
    });

    await step("The real model reads it, and she sees the notes and the promised day", async (check) => {
      const latest = await readByModel("");
      await shot(phone, "user-notes-read");
      check("the promised day is on the page", () => assert.match(latest, FIRST_DAY.seen));
      check("the price she gave is on the page", () => assert.match(latest, /640,000|640K/i));
      await herTab(/^Requests/);
      await herRequests().first().waitFor();
      const text = await main(phone);
      await shot(phone, "user-request-opened");
      check("the request says the day she promised", () => assert.match(text, FIRST_DAY.promised));
      const count = await herRequests().count();
      check("one promise is one request", () => assert.equal(count, 1));
    });

    await step("The VA signs in at a desk, verifies the notes and submits", async (check) => {
      desk = await signInAs("va", va, DESK, /\/va/);
      await desk.getByRole("heading", { name: "Today", level: 1 }).waitFor();
      await sleep(1500);
      await shot(desk, "va-today");
      await section(/^(Queue|Conversations)/);
      // The sidebar names the User on Today too, so the page itself has to be there before a User is chosen.
      await desk.getByRole("heading", { name: "Conversations", level: 1 }).waitFor();
      await desk.locator('[data-tour="agent-select"]:visible').waitFor();
      // A VA with several Users picks the one whose client this is. With one User there is nothing to pick.
      const users = desk.getByRole("combobox", { name: "User", exact: true });
      const choices = await users.locator("option").evaluateAll((all) => all.map((o) => o.value));
      for (const choice of choices.length > 1 ? choices : []) {
        if ((await users.inputValue()) !== choice) await users.selectOption(choice);
        if (await queueRow().waitFor({ timeout: 8 * SECOND }).then(() => true, () => false)) break;
      }
      const { statements, transcript } = await verify("First conversation", "va-first");
      check("the note she wrote stands beside the notes, word for word", () => assert.ok(transcript.includes("I promised her a short email that sums up the offer"), transcript.slice(0, 600)));
      check("a note says the promise and its day", () => assert.ok(statements.some((s) => FIRST_DAY.seen.test(s)), statements.join("\n")));
    });

    await step("A ticket is there: it names the work, the day and her words", async (check) => {
      const { list, texts, numbers } = await openTickets();
      for (const n of numbers) left.tickets.add(n);
      await shot(desk, "va-tickets");
      check("there is one open ticket", () => assert.equal(numbers.length, 1, texts.join("\n")));
      const at = Math.max(0, texts.findIndex((t) => NAMES_THE_WORK.test(t.replace(CLIENT, ""))));
      check("the list shows the promised day", () => assert.match(texts[at] ?? "", FIRST_DAY.seen));
      assert.ok(numbers.length, "No ticket opened from the promise.");
      ticket = numbers[at];
      await press(desk, list.nth(at));
      await ticketTitle().waitFor();
      const title = flat(await ticketTitle().innerText());
      const about = await ticketAbout();
      written.push(["Ticket, title", title], ["Ticket, text", about]);
      check("the title names the work", () => assert.match(title, NAMES_THE_WORK));
      const text = await ticketText();
      check("the ticket says the promised day", () => assert.match(text, FIRST_DAY.promised));
      check("the ticket carries what she said: the house and the price", () => {
        assert.match(`${title} ${about}`, /Cedar/i);
        assert.match(`${title} ${about}`, /640,?000|640K/i);
      });
      await shot(desk, "va-ticket-new");
      // One press from the ticket to her own words, and back.
      await press(desk, desk.locator("main p button").filter({ hasText: /Dana/ }).first());
      const hers = desk.getByRole("region", { name: "Transcript" });
      await hers.waitFor();
      const words = await until("her note opens from the ticket", SOON, async () => ((await hers.innerText()).includes("promised her") ? flat(await hers.innerText()) : null));
      check("her words open from the ticket", () => assert.ok(words.includes("I promised her a short email that sums up the offer"), words.slice(0, 600)));
      await press(desk, desk.getByRole("button", { name: "Back to the ticket" }));
      await desk.getByRole("textbox", { name: /^ETA/ }).waitFor();
    });

    await step("The VA sets an ETA", async (check) => {
      await press(desk, desk.getByRole("button", { name: / 5 PM$/ }).last());
      await press(desk, desk.getByRole("button", { name: "Set ETA" }));
      await desk.locator("main").getByRole("button", { name: "Update", exact: true }).waitFor();
      const text = await ticketText();
      check("the ticket is in progress", () => assert.match(text, /In progress/));
      await shot(desk, "va-eta-set");
    });

    await step("The real model writes the first draft", async (check) => {
      const box = desk.getByRole("textbox", { name: "First draft" });
      const ask = desk.getByRole("button", { name: "Write a draft" });
      // The draft is written once the ticket is open. When it is not, the VA asks for it.
      await until("the first draft is written", MODEL, async () => {
        if (await ask.isVisible()) await press(desk, ask);
        if (await desk.getByText("The draft could not be written. Try again, or write it yourself.").isVisible()) throw new Error("The ticket says the draft could not be written.");
        return (await box.isVisible()) && (await box.isEditable()) && (await box.inputValue()).trim().length > 0;
      });
      const draft = await box.inputValue();
      written.push(["First draft", draft]);
      await box.scrollIntoViewIfNeeded();
      await shot(desk, "va-first-draft");
      check("it is about her offer", () => assert.match(draft, /640,?000|640K/i));
      const places = draft.match(OPEN_PLACE) ?? [];
      if (places.length) {
        written.push(["Left open in the draft, filled in by the VA", places.join("\n")]);
        await box.fill(draft.replace(OPEN_PLACE, "to be confirmed"));
      }
      delivered = await box.inputValue();
    });

    await step("The VA delivers it", async (check) => {
      await press(desk, desk.getByRole("button", { name: "Save as finished work", exact: true }));
      const deliver = desk.locator("main").getByRole("button", { name: /^Deliver to / });
      await until("the ticket is ready to deliver", SOON, () => deliver.isEnabled());
      await shot(desk, "va-ready-to-deliver");
      await press(desk, deliver);
      const dialog = desk.getByRole("dialog");
      await dialog.getByRole("textbox").fill("12");
      await press(desk, dialog.getByRole("button", { name: /^Deliver/ }));
      await desk.getByText(/ in Notique now\.$/).waitFor();
      await dialog.waitFor({ state: "hidden" });
      await shot(desk, "va-delivered");
      const text = await ticketText();
      check("the ticket is delivered", () => assert.match(text, /Delivered to/));
    });

    await step("She sees the result on her phone and writes a message", async (check) => {
      await phone.goto(`${base}/agent`);
      const row = phone.locator("main li button").filter({ hasText: CLIENT }).filter({ hasText: /Ready: / });
      await row.waitFor({ timeout: ARRIVES });
      await shot(phone, "user-home-finished");
      // The row opens the finished work itself.
      await press(phone, row);
      const line = flat(delivered.split("\n").reduce((long, l) => (l.length > long.length ? l : long), ""));
      const text = await until("the delivered text shows on her phone", SOON, async () => {
        const all = flat(await herSheet().innerText());
        return all.includes(line) ? all : null;
      });
      check("she reads what the VA delivered", () => assert.ok(text.includes(line)));
      check("it is called delivered", () => assert.match(text, /Delivered/));
      await shot(phone, "user-result");
      const box = herSheet().getByRole("textbox", { name: new RegExp(`^(Message|Answer) ${escaped(assistant)}`) });
      await box.fill(HER_MESSAGE);
      await press(phone, herSheet().getByRole("button", { name: "Send", exact: true }));
      await herSheet().getByText(HER_MESSAGE).waitFor();
      await until("her message is sent", SOON, async () => !/Sending|Not sent/.test(await herSheet().innerText()) && (await box.inputValue()) === "");
      await box.scrollIntoViewIfNeeded();
      await shot(phone, "user-message-sent");
    });

    await step("The VA sees her message and answers", async (check) => {
      await section(/^Today/);
      const row = desk.locator("main button").filter({ hasText: HER_MESSAGE });
      await row.waitFor({ timeout: ARRIVES });
      await shot(desk, "va-today-message");
      await press(desk, row);
      await desk.locator("main").getByText(HER_MESSAGE).first().waitFor();
      const text = await ticketText();
      check("the message opens the same ticket", () => assert.ok(text.includes(ticket), ticket));
      await desk.getByRole("textbox", { name: /^Message / }).fill(HIS_ANSWER);
      await press(desk, desk.getByRole("button", { name: "Send", exact: true }));
      await until("the answer stands in the thread and her message no longer waits", ARRIVES, async () => (await desk.locator("main").getByText(HIS_ANSWER).count()) > 0 && !(await desk.getByRole("button", { name: "No reply needed" }).isVisible()));
      await shot(desk, "va-answered");
    });

    await step("She sees the answer, and asks for a change", async (check) => {
      await herSheet().getByText(HIS_ANSWER).waitFor({ timeout: ARRIVES });
      await herSheet().getByText(HIS_ANSWER).scrollIntoViewIfNeeded();
      await shot(phone, "user-answer");
      // Work that is delivered is done. The change opens it again, so there is open work whose day can move.
      await press(phone, phone.getByRole("button", { name: "Ask for changes" }));
      const ask = phone.getByRole("dialog", { name: "Ask for changes" });
      await ask.getByRole("textbox").fill(HER_CHANGE);
      await press(phone, ask.getByRole("button", { name: /^Send to / }));
      await ask.waitFor({ state: "hidden" });
      await herSheet().getByText(HER_CHANGE).waitFor();
      const text = await herSheet().innerText();
      check("the request is open again", () => assert.match(text, /In progress/));
      await shot(phone, "user-asked-for-change");
      await press(phone, herSheet().getByRole("button", { name: "Close" }).first());
      await phone.getByRole("dialog").first().waitFor({ state: "hidden" });
    });

    await step("A second conversation moves the day, and the real model reads it", async (check) => {
      await herTab(/^Deal status/);
      const before = await phone.locator("main").getByText(/^Latest conversation/).locator("xpath=..").innerText();
      await press(phone, phone.locator("main").getByRole("button", { name: "Add conversation" }));
      await sendNote(SECOND_NOTE);
      await shot(phone, "user-second-note");
      await press(phone, await handOver());
      const latest = await readByModel(before);
      await shot(phone, "user-second-notes-read");
      check("the new day is on the page", () => assert.match(latest, NEW_DAY.seen));
    });

    await step("The VA verifies it. The same ticket has the new day, and no second one opened", async (check) => {
      await verify("Second conversation", "va-second");
      const { list, texts, numbers } = await openTickets();
      for (const n of numbers) left.tickets.add(n);
      await shot(desk, "va-tickets-after");
      check("the open tickets are the ones from before", () => assert.deepEqual(numbers, [ticket], texts.join("\n")));
      assert.ok(numbers.includes(ticket), `${ticket} is no longer open.`);
      await press(desk, list.nth(numbers.indexOf(ticket)));
      await ticketTitle().waitFor();
      const about = await ticketAbout();
      written.push(["Ticket after the second conversation, title", flat(await ticketTitle().innerText())], ["Ticket after the second conversation, text", about]);
      check("the ticket says the new day", () => assert.match(about, NEW_DAY.seen));
      await shot(desk, "va-ticket-new-day");
    });

    await step("She sees the new day on the same request", async (check) => {
      await phone.goto(`${base}/agent`);
      await press(phone, phone.locator('main [data-tour="project-list"] button').filter({ hasText: CLIENT }));
      await phone.getByRole("heading", { name: CLIENT, level: 1 }).waitFor();
      // What was promised stands under its own heading, which opens with a tap.
      const promises = phone.locator("main").getByRole("button", { name: /^Promises/ });
      await promises.waitFor();
      if ((await promises.getAttribute("aria-expanded")) !== "true") await press(phone, promises);
      const status = await until("the new day shows among the promises", SOON, async () => (NEW_DAY.seen.test(await main(phone)) ? main(phone) : null));
      check("the promise is due on the new day, not the old one", () => {
        // The day has a line of its own only when the sentence does not name it.
        assert.match(status.slice(status.search(/^Promises/m)), NEW_DAY.seen);
        assert.doesNotMatch(status, new RegExp(`(?:Due|Promised for) [^\\n]{0,12}${FIRST_DAY.seen.source}`));
      });
      await shot(phone, "user-deal-status-new-day");
      await herTab(/^Requests/);
      await herRequests().first().waitFor();
      const count = await herRequests().count();
      check("there is still one request", () => assert.equal(count, 1));
      await press(phone, herRequests().first());
      await until("her request says the new day", SOON, async () => NEW_DAY.seen.test(await herSheet().innerText()));
      await shot(phone, "user-request-new-day");
      check("nothing broke in either browser", () => assert.deepEqual([...phone.problems, ...desk.problems], []));
    });

    const models = place.models ? await place.models() : [];
    console.log("\nWhat the model wrote\n");
    for (const [what, text] of written) console.log(`${what}:\n${scrub(text).replace(/^/gm, "    ")}\n`);
    if (models.length) console.log(`Models that answered:\n${models.map((m) => `    ${m}`).join("\n")}\n`);
    console.log("Steps\n");
    for (const r of rows) console.log(`${String(r.number).padStart(2)}  ${r.result.padEnd(7)}  ${r.seconds.padStart(6)}${r.seconds ? " s" : "  "}  ${r.title}`);
    console.log(`\n${shots} pictures in ${SHOTS}`);
    const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
    if (SITE) console.log(left.conversations ? `Left behind on ${base}: the client "${CLIENT}" with ${count(left.conversations, "conversation")} and ${left.tickets.size ? `the ${left.tickets.size === 1 ? "ticket" : "tickets"} ${[...left.tickets].join(", ")}` : "whatever the model opened from it"}.` : `Nothing was left behind on ${base}.`);
    return runner.summary() && rows.every((r) => r.result === "pass");
  } catch (err) {
    throw safe(err);
  } finally {
    if (browser) await browser.close().catch(() => {});
    await place.close();
  }
}

runMain(main);
