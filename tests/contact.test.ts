import assert from "node:assert/strict";
import { test } from "node:test";
import { briefText, checkinText, questionText, readyText } from "@/lib/server/notify";

// The assistant prepares, the User sends. The model is played by a function that keeps what it was told.
process.env.OPENROUTER_API_KEY = "unit-test";
let system = "";
let reply: object = {};
globalThis.fetch = async (_url, init) => {
  system = JSON.parse(String(init?.body)).messages[0].content;
  return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
};
const { draftDeliverable, extractFacts } = await import("@/lib/server/pipeline");

const read = async (over: object, writtenBy: { role: "agent"; name: string } | null = null) => {
  reply = { facts: [{ section: "next_steps", tag: "User", subject: "Morgan", lines: [1], confidence: 0.9, change_type: "new", statement: "Morgan will confirm the showing.", ...over }] };
  return (await extractFacts({ lines: [{ start_ms: null, speaker: "Morgan", text: "I will confirm the showing." }], eventTitle: "Texts", eventType: "messages", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", project: { client_name: "Owen Marsh", deal_type: "buyer", area: null, budget: null }, priorFacts: [], agentName: "Morgan", agentFullName: "Morgan Bailey", writtenBy })).facts[0];
};

test("who sends it is said once (ec-ec-4)", async () => {
  const text = async (description: string, agentName = "Patricia", client_name = "Harold Whitcomb") => {
    reply = { facts: [{ section: "next_steps", tag: "User", subject: agentName, lines: [1], confidence: 0.9, change_type: "new", statement: `${agentName} will send it.`, suggested_task: { title: "Build a net proceeds estimate", description, category: "Research" } }] };
    return (await extractFacts({ lines: [{ start_ms: null, speaker: agentName, text: "I will send it." }], eventTitle: "Texts", eventType: "messages", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", project: { client_name, deal_type: "seller", area: null, budget: null }, priorFacts: [], agentName, agentFullName: `${agentName} Doyle` })).facts[0].suggested_task?.description;
  };
  for (const same of ["Pat will review it and send it to Harold.", "Email Harold the estimate, so Patricia can send it to Harold.", "Draft a short list and send it to Harold. It is for Patricia to send to Harold by Tuesday, December 29."]) assert.equal(await text(same), same);
  // Nobody else says who sends it, or the assistant would.
  for (const open of ["Text Harold the hour the stager arrives.", "Tell Harold that Patricia knows whether Glen must sign.", "Send it to Harold for Patricia to review before you send it.", "Write the note for Patricia to check, then send it to Harold.", "Send it to Harold. Patricia will not send it.", "Call Harold about the lease. Patricia will send the keys on Monday."]) assert.equal(await text(open), `${open} Prepare it for Patricia to send.`);
  // Pat is the client here.
  assert.equal(await text("Send Pat the list. Pat will send it to Glen.", "Patricia", "Pat and Glen Moore"), "Send Pat the list. Pat will send it to Glen. Prepare it for Patricia to send.");
});

test("the model that suggests work is told that nobody outside hears from the assistant", async () => {
  await read({});
  const rule = system.split("\n").find((l) => l.startsWith("   i. ")) ?? "";
  for (const who of ["the client", "the other side's agent", "a lender", "an inspector", "a photographer", "a title officer", "an attorney", "a contractor"]) assert.ok(rule.includes(who), who);
  assert.match(rule, /"Draft the email to the listing agent asking to confirm the showing time", never "Confirm the time with the listing agent"/);
  assert.match(rule, /calling a public office such as the county/);
  // Work that needs somebody outside still opens a ticket: the rule words it and never takes it away.
  assert.match(system, /It never changes a tag and never leaves the task out/);
  // The examples the model copies must keep the rule themselves.
  assert.doesNotMatch(system, /itself: "Request the/);
  assert.doesNotMatch(system, /"Get the confirmed time from the listing agent and/);
});

test("the model that writes the first draft is told that the User sends and calls", async () => {
  reply = { draft: "Hi Dale, is 3 PM still good? Morgan", gaps: [] };
  await draftDeliverable({ title: "Call the listing agent and confirm 3 PM", description: "", category: "Other", clientName: "Owen Marsh", dealType: null, area: null, budget: null, facts: [], thread: [] });
  assert.match(system, /The agent sends every message and makes every call\./);
  assert.match(system, /"gaps" never tells the assistant to contact them/);
});

test("the words of a task about a third party are never changed after the model", async () => {
  const task = { title: "Confirm the time with the listing agent", description: "Call Dale Okafor and confirm 3 PM." };
  const said = (await read({ suggested_task: task })).suggested_task;
  assert.deepEqual([said?.title, said?.description], [task.title, task.description]);
  const asked = (await read({ tag: "Request", statement: "Call the listing agent and confirm 3 PM." }, { role: "agent", name: "Morgan" })).suggested_task;
  assert.deepEqual([asked?.title, asked?.description], ["Call the listing agent and confirm 3 PM", "Call the listing agent and confirm 3 PM."]);
});

test("a text or an email from Notique says where the answer goes, because nobody reads a reply to it", () => {
  const link = "https://notiqueva.vercel.app/agent?project=1&request=2";
  assert.equal(questionText("Paolo", "Draft the offer for 12 Elm St.", link), `Paolo needs your answer: Draft the offer for 12 Elm St. Answer in Notique: ${link}`);
  assert.equal(readyText("Pull three comparable sales.", link), `Pull three comparable sales is ready in Notique: ${link}`);
  // S9: a title that asks stays a question.
  assert.equal(readyText("Is the Cholla St house sold?", link), `Ready in Notique: Is the Cholla St house sold? ${link}`);
  assert.equal(checkinText("Hi Morgan, it's Paolo. Should I pull the sales?", link), `Hi Morgan, it's Paolo. Should I pull the sales?\n\nAnswer in Notique: ${link}`);
});

test("the morning brief ends with the link, also when its lines are long", () => {
  const link = "https://notiqueva.vercel.app/agent";
  assert.equal(briefText("Morgan", ["Coming today: Pull the sales (Owen Marsh)"], link), `Good morning Morgan. One thing for today:\n1. Coming today: Pull the sales (Owen Marsh)\nOpen Notique: ${link}`);
  for (const line of ["Can you confirm: A fenced yard. (Owen Marsh)", "Paolo needs your answer: Pull the sales", "Should Paolo do this? Pull the sales", "Should your assistant do this? Pull the sales", "Patrick asks: Nora asked whether the shed stays. Is it the metal shed or the wood one? (Nora Pell)", "Your assistant asks: Does the shed stay?"])
    assert.ok(briefText("Morgan", ["Ready for you: The list", line], link).endsWith(`\nAnswer in Notique: ${link}`), line);
  assert.ok(briefText("Morgan", ["Follow up today: The buyer asks: is the shed staying"], link).endsWith(`\nOpen Notique: ${link}`));
  const long = briefText("Morgan", Array.from({ length: 6 }, () => `Can you confirm: ${"a word ".repeat(80)}`), link);
  assert.ok(long.length <= 1500 && long.endsWith(link));
});

test("S5: the brief cuts the note and never the question behind it", () => {
  const link = "https://notiqueva.vercel.app/agent";
  const note = "Walter Nance is pre-approved with First Harbor Lending for up to $720,000 on a 30 year fixed loan at 6.1 percent, and he would like to stay under $4,300 a month including the HOA, the taxes and the insurance.";
  const line = (question: string, words = note, client = "Walter Nance") => ({ who: "Patrick", note: words, question, client });
  const [, asked, last] = briefText("Morgan", [line("Does that still hold after his job change?")], link).split("\n");
  assert.match(asked, /^1\. Patrick asks: Walter Nance is pre-approved .+ percent.*\.\.\. Does that still hold after his job change\? \(Walter Nance\)$/);
  assert.ok(asked.length <= 203, String(asked.length));
  assert.equal(last, `Answer in Notique: ${link}`);
  // One that is long by itself stands alone, and a short note is not cut.
  const long = `${"Is it the metal shed or the wood one ".repeat(5)}now?`;
  assert.equal(briefText("Morgan", [line(long)], link).split("\n")[1], `1. Patrick asks: ${long} (Walter Nance)`);
  assert.equal(briefText("Morgan", [line("Metal or wood?", "The shed stays.", "")], link).split("\n")[1], "1. Patrick asks: The shed stays. Metal or wood?");
  // The longest brief there is still ends with the link in one text, both questions whole.
  const q = `${"word ".repeat(39)}now?`;
  const full = briefText("Morgan", [line(q), line(q), ...Array.from({ length: 4 }, () => `Ready for you: ${"a word ".repeat(60)}`)], link);
  assert.ok(full.length <= 1500 && full.endsWith(link) && full.split(q).length === 3, String(full.length));
});

test("c5 c11: the reader uses names, and its own examples say neither he nor she", async () => {
  await extractFacts({ lines: [{ start_ms: null, speaker: "Kim", text: "We need a yard for the dog." }], eventTitle: "Texts with Kim", eventType: "messages", occurredAt: "2026-12-24T10:00:00-07:00", timezone: "America/Denver", project: { client_name: "Kim Doyle", deal_type: "buyer", area: null, budget: null } as never, priorFacts: [] });
  const rule = "use a person's name, and do not say he, she, his, or her unless the conversation itself does.";
  assert.ok(system.includes(`In every statement, in the summary, and in every suggested_task ${rule}`));
  assert.deepEqual(system.replace(rule, "").match(/\b(?:he|she|him|his|hers?)\b/gi), null);
});
