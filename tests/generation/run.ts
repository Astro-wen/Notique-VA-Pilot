/**
 * Reads the conversations in tests/generation/conversations/ with the real model and checks what comes back.
 *
 *   On a laptop, with a real key in the environment:   OPENROUTER_API_KEY=... npm run test:gen
 *   Only some conversations, by the start of the name: npm run test:gen -- 01 09        (a second one brings the first)
 *   Behind a proxy that puts the key in:                NODE_USE_ENV_PROXY=1 OPENROUTER_API_KEY=proxy-injected npm run test:gen
 *
 * It costs money: every conversation is read once, with one or two first drafts each, and one watch is checked on the web.
 * The number of calls and the cost by OpenRouter's own figures stand at the end. Nothing is ever answered by a stand in.
 *
 * It goes through the product's own handlers (createEvent, redraftTask, createWatch, checkWatch) and so through its own
 * prompts, model order and rules. They need a database, so tests/generation/database.ts holds one in memory. The only
 * other thing in between is that the picture of a screenshot travels inside the request, because there is no file storage.
 *
 * Every text of a run is written to one file a person can read: in the system's temporary folder, or in GEN_OUT.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Profile } from "@/lib/types";
import { CASES, type Case } from "./cases";
import { type Draft, type Note, type Ticket, COMPANY, HELPER, USER, checkDraft, checkFollowUp, checkRead, givenTo, remarks, strangers } from "./checks";
import { type Row, answer, tables } from "./database";

function stop(line: string): never {
  console.error(line);
  process.exit(2);
}
if (!process.env.OPENROUTER_API_KEY) stop("OPENROUTER_API_KEY is not set, so nothing was tested. This test only runs against the real model.");
if (process.env.OPENROUTER_BASE_URL) stop("OPENROUTER_BASE_URL is set, so nothing was tested. This test only runs against the real model.");

const wanted = process.argv.slice(2);
const unknown = wanted.filter((w) => !CASES.some((c) => c.file.startsWith(w)));
if (unknown.length) stop(`There is no conversation ${unknown.join(", ")}.`);
const picked = new Set(CASES.filter((c) => !wanted.length || wanted.some((w) => c.file.startsWith(w))).flatMap((c) => [c.file, ...(c.after ? [c.after] : [])]));

/* ---------- What the product talks to ---------- */

// Never the real database, whatever the environment says. No mail and no text message can leave either: see fetch below.
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://database.invalid";
process.env.SUPABASE_SECRET_KEY = "generation-test";

const folder = path.join(import.meta.dirname, "conversations");
const kind = new AsyncLocalStorage<string>();
const calls: { kind: string; model: string; tokensIn: number; tokensOut: number; cost: number; seconds: number }[] = [];
const network = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "database.invalid") {
    if (url.pathname.startsWith("/rest/v1/")) return answer(url, init);
    // A picture gets a link. The link is exchanged for the picture itself on its way to the model.
    if (url.pathname.startsWith("/storage/v1/object/sign/")) return Response.json({ signedURL: `/object/sign/${path.basename(url.pathname)}` });
  }
  if (url.hostname !== "openrouter.ai") throw new Error(`nothing else may be reached from this test: ${url.hostname}`);
  const body = String(init?.body).replace(/http:\/\/database\.invalid\/[^"]*?([\w-]+\.png)/g, (_, file: string) => `data:image/png;base64,${readFileSync(path.join(folder, file)).toString("base64")}`);
  const from = Date.now();
  const res = await network(url, { ...init, body });
  const back = (await res.clone().json().catch(() => null)) as { model?: string; error?: { message?: string }; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } } | null;
  calls.push({ kind: kind.getStore() ?? "", model: back?.model ?? `no answer (${res.status} ${back?.error?.message ?? ""})`, tokensIn: back?.usage?.prompt_tokens ?? 0, tokensOut: back?.usage?.completion_tokens ?? 0, cost: back?.usage?.cost ?? 0, seconds: Math.round((Date.now() - from) / 1000) });
  return res;
};
const { handlers } = await import("@/lib/server/rpc");

const person = (role: Profile["role"], name: string) => ({ id: randomUUID(), role, name, email: `${name.split(" ")[0].toLowerCase()}@doylehomes.example`, company: role === "agent" ? COMPANY : null, timezone: "America/Denver", created_at: "2026-12-01T00:00:00Z" }) as unknown as Profile;
const user = person("agent", USER);
const va = person("va", `${HELPER} Hale`);
tables.profiles.push(user as unknown as Row, va as unknown as Row);
tables.assignments.push({ agent_id: user.id, va_id: va.id });
const as = (profile: Profile) => (name: string, args: Row) => handlers[name]({ profile }, args) as Promise<Row>;

/* ---------- One conversation ---------- */

interface Result { case: Case; failures: string[]; remarks?: string[]; report: string[] }
const events = new Map<string, string>();
const cards = new Map<string, string>();
const read = new Map<string, string>();
const textOf = (c: Case) => readFileSync(path.join(folder, `${c.file}.txt`), "utf8");
const notesOf = (event: string) => tables.facts.filter((f) => f.event_id === event) as unknown as Note[];
const before = (c: Case): { words: string; case: Case }[] => {
  const first = CASES.find((x) => x.file === c.after);
  return first ? [{ words: textOf(first), case: first }, ...before(first)] : [];
};

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 3000 && !done(); i += 1) await new Promise((r) => setTimeout(r, 100));
}

async function converse(c: Case): Promise<Result> {
  const failures: string[] = [];
  const words = textOf(c);
  const project = cards.get(c.client) ?? randomUUID();
  if (!cards.has(c.client)) {
    cards.set(c.client, project);
    tables.projects.push({ id: project, agent_id: user.id, client_name: c.client, deal_type: c.deal, area: null, budget: null, archived_at: null, created_at: "2026-12-01T00:00:00Z" });
  }
  const where = `${user.id}/${project}/`;
  const { id } = await kind.run(c.picture ? "picture and notes" : "notes", () =>
    as(c.by === "va" ? va : user)("createEvent", { project_id: project, title: c.title, source: c.source, event_type: c.eventType, occurred_at: c.at, ...(c.picture ? { image_paths: [`${where}${c.picture}`] } : { text: words }) }),
  );
  const event = () => tables.events.find((e) => e.id === id) as Row;
  // The last thing a read writes is its line in the log.
  await until(() => event().status === "failed" || tables.audit_log.some((a) => a.action === "event.extract" && a.object_id === id));
  events.set(c.file, id);
  if (event().status !== "ready") return { case: c, failures: [`the conversation was not read: ${event().status}, ${event().error}`], report: [] };

  const seen = c.picture ? String(event().raw_text) : words;
  read.set(c.file, seen);
  if (c.picture) {
    const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}$]+/gu, " ").trim();
    for (const row of words.trim().split("\n")) if (!plain(seen).includes(plain(row.slice(row.indexOf(":") + 1)))) failures.push(`the picture says "${row}" and that was not read: ${seen}`);
  }
  const given = givenTo(c, `${words}\n${seen}`, before(c));
  const notes = notesOf(id);
  const tickets = tables.tasks.filter((t) => t.project_id === project) as unknown as (Ticket & { id: string })[];
  const earlier = tables.facts.filter((f) => f.project_id === project && f.event_id !== id) as unknown as Note[];
  failures.push(...checkRead(c, seen, { summary: event().summary ?? "", notes, tickets, settles: event().settles ?? [], speakers: event().speaker_map ?? {}, deal: tables.projects.find((p) => p.id === project)?.deal_type, earlier }, given));

  // The first drafts, as a VA who opens the ticket gets them. Two at most: that is enough to judge, and each one is paid.
  const open = tickets.filter((t) => t.status === "received" && notes.some((n) => n.id === t.origin_fact_id)).slice(0, 2);
  const drafts = await Promise.all(open.map(async (t): Promise<Draft> => {
    const made = await kind.run("first draft", () => as(va)("redraftTask", { task_id: t.id }));
    return { title: t.title, description: t.description, category: t.category, body: made?.body ?? "", gaps: made?.gaps ?? [] };
  }));
  // The day the draft is written is known to it too, and a search can end on it.
  const now = { ...given, allowed: { ...given.allowed, days: new Set([...given.allowed.days, new Date().toISOString().slice(0, 10)]) } };
  for (const d of drafts) failures.push(...(d.body ? checkDraft(d, now) : [`draft of "${d.title}": it was not written`]));

  const report = [
    "What was said", "", ...seen.trim().split("\n").map((l) => `    ${l}`), "",
    `Summary: ${event().summary ?? "none"}`, "",
    ...notes.map((n) => `- ${n.section}${n.tag ? `, ${n.tag}` : ""}${n.subject ? ` (${n.subject})` : ""}: ${n.statement}${n.follow_up_date ? ` [day ${n.follow_up_date}]` : ""} ${Math.round(n.confidence * 100)}%${n.supersedes_id ? `\n  replaces: ${earlier.find((e) => e.id === n.supersedes_id)?.statement}` : ""}\n  said: ${n.evidence.map((e) => `"${e.quote}"`).join(" ")}`), "",
    ...((event().settles ?? []) as string[]).map((x) => `Settles: ${earlier.find((e) => e.id === x)?.statement}`),
    ...(tickets.length ? ["Work", "", ...tickets.map((t) => `- ${t.status === "received" ? "Ticket" : "Suggested"}: ${t.title}\n  ${t.description}`)] : ["No work."]), "",
    ...drafts.flatMap((d) => [`First draft: ${d.title}`, "", ...d.body.split("\n").map((l) => `    ${l}`), "", ...(d.gaps.length ? [`Still missing: ${d.gaps.map((g) => `${g}`).join(" | ")}`, ""] : [])]),
  ];
  return { case: c, failures, remarks: remarks(notes), report };
}

/* ---------- Something she is watching for ---------- */

const WATCH = "The average 30 year fixed mortgage rate is below 9%";
async function watching(): Promise<{ failures: string[]; report: string[] }> {
  const failures: string[] = [];
  const c = CASES[0];
  // The note to the client uses checked notes only, so the VA checks them first.
  const event = events.get(c.file) as string;
  for (const f of notesOf(event)) await as(va)("setVerdict", { fact_id: f.id, verdict: "approved" });
  await as(va)("submitEvent", { event_id: event, checks: { pii: true, fair_housing: true, type_match: true } });
  const made = await as(va)("createWatch", { project_id: cards.get(c.client) as string, condition: WATCH, note: "They worry about the monthly payment" });
  const watch = await kind.run("watch", () => as(va)("checkWatch", { watch_id: made.id }));
  const found = watch.last_result ?? {};
  // Freddie Mac has not seen 9% since 1995. If this ever fails, read what was found before anything else.
  if (found.error || !found.met) failures.push(`the watch did not find that this is true: ${found.error ?? found.summary}`);
  if (!found.sources?.length) failures.push("the watch names no source");
  if (!/\d(?:\.\d+)?\s?%/.test(found.summary ?? "")) failures.push(`the watch names no figure: ${found.summary}`);
  const names = strangers(found.summary ?? "", "Freddie Mac Mortgage News Daily Bankrate").filter((w) => /^(?:Owen|Leah|Pratt|Marian|Doyle)$/.test(w));
  if (names.length) failures.push(`a private name is in what was found: ${names.join(", ")}`);
  if (found.met) failures.push(...checkFollowUp(found.draft ?? "", c.client, found.summary ?? "", givenTo(c, textOf(c), [])));
  return {
    failures,
    report: [`Watching for: ${WATCH}`, `Found: ${found.met ? "yes" : "no"}. ${found.summary ?? found.error}`, ...(found.sources ?? []).map((s: { title: string; url: string }) => `Source: ${s.title}, ${s.url}`), "", "Note to the client", "", ...String(found.draft ?? "none").split("\n").map((l) => `    ${l}`), ""],
  };
}

/* ---------- The run ---------- */

const results: Result[] = [];
const guard = (c: Case) => converse(c).catch((err): Result => ({ case: c, failures: [`it stopped: ${(err as Error).stack}`], report: [] }));
// A second conversation needs the first one read. Four at a time, so no provider is flooded.
for (const wave of [CASES.filter((c) => !c.after), CASES.filter((c) => c.after)]) {
  const todo = wave.filter((c) => picked.has(c.file));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let c = todo.shift(); c; c = todo.shift()) results.push(await guard(c)); }));
}
results.sort((a, b) => a.case.file.localeCompare(b.case.file));
const watched = !wanted.length || wanted.includes("01") ? await watching().catch((err) => ({ failures: [`it stopped: ${(err as Error).stack}`], report: [] as string[] })) : null;

const parts: (Omit<Result, "case"> & { name: string })[] = [...results.map((r) => ({ name: r.case.file, ...r })), ...(watched ? [{ name: "a watch", ...watched }] : [])];
const failed = parts.reduce((n, p) => n + p.failures.length, 0);
const sum = (key: "tokensIn" | "tokensOut" | "cost") => calls.reduce((n, x) => n + x[key], 0);
const money = [
  `${calls.length} model calls, ${sum("tokensIn")} tokens in, ${sum("tokensOut")} tokens out, $${sum("cost").toFixed(4)} by OpenRouter's own figures.`,
  ...[...new Set(calls.map((x) => `${x.kind}, ${x.model}`))].sort().map((k) => { const of = calls.filter((x) => `${x.kind}, ${x.model}` === k); return `  ${k}: ${of.length} calls, $${of.reduce((n, x) => n + x.cost, 0).toFixed(4)}, ${Math.max(...of.map((x) => x.seconds))} seconds at most`; }),
];
const verdict = failed ? `${failed} checks failed in ${parts.filter((p) => p.failures.length).length} of ${parts.length} parts.` : `Every check held in ${parts.length} parts.`;

const out = process.env.GEN_OUT || path.join(tmpdir(), "notique-generation");
mkdirSync(out, { recursive: true });
const file = path.join(out, `generation-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`);
writeFileSync(file, [
  "# What the model wrote", "", "Every person and every figure in here is invented.", "", verdict, ...money, "",
  ...parts.flatMap((p) => [`## ${p.name}`, "", ...(p.failures.length ? ["Failed", "", ...p.failures.map((f) => `- ${f}`), ""] : []), ...(p.remarks?.length ? ["Remarks", "", ...p.remarks.map((f) => `- ${f}`), ""] : []), ...p.report]),
].join("\n"));
writeFileSync(file.replace(/\.md$/, ".json"), JSON.stringify({ calls, events: [...events], read: [...read], tables: { projects: tables.projects, events: tables.events, facts: tables.facts, tasks: tables.tasks, task_drafts: tables.task_drafts, watches: tables.watches } }, null, 1));

for (const p of parts) {
  console.log(`${p.failures.length ? "FAILED" : "ok    "} ${p.name}`);
  for (const f of p.failures) console.log(`         ${f}`);
  for (const f of p.remarks ?? []) console.log(`  remark ${f}`);
}
console.log(`\n${verdict}\n${money.join("\n")}\nEverything it wrote: ${file}`);
process.exit(failed ? 1 : 0);
