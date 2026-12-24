// A stand in for OpenRouter, for the integration tests. It answers the one request the app makes when it reads
// a conversation, with notes built from the transcript in that request. No model, no network, no cost.
// The app is started with OPENROUTER_BASE_URL=http://127.0.0.1:<port> and OPENROUTER_API_KEY=standin.
//
//   POST /chat/completions   the answer described below
//   POST /_fail { "title" }  while set, a request whose Event row contains that text gets 500. {} clears it
//   POST /_delay { "ms" }    every answer waits that long. { "ms": 0 } clears it
//   GET  /_calls             every request so far, recorded on arrival: { event, rows: [{ n, speaker, text }] }
//   POST /_reset             clears the list
import http from "node:http";

const TRANSCRIPT_MARK = "Transcript, one numbered line per turn:";

/** What the app's prompt says: who the agent is, which conversation this is, and its numbered lines. */
export function readPrompt(content) {
  const text = typeof content === "string" ? content : "";
  const header = (name) => {
    const row = text.split("\n").find((line) => line.startsWith(`${name}: `));
    return row ? row.slice(name.length + 2).trim() : "";
  };
  const at = text.indexOf(TRANSCRIPT_MARK);
  const rows = [];
  if (at >= 0) {
    for (const line of text.slice(at + TRANSCRIPT_MARK.length).split("\n")) {
      const m = line.match(/^(\d+) (.*?): (.*)$/);
      if (m) rows.push({ n: Number(m[1]), speaker: m[2], text: m[3] });
    }
  }
  return { agent: header("Agent"), event: header("Event"), rows };
}

/** The notes for one transcript. Every note cites a line that exists, so the app keeps all of them. */
export function answerFor(prompt) {
  const firstName = prompt.agent.split(" ")[0] || "";
  const facts = [];
  for (const row of prompt.rows.filter((r) => r.speaker !== "Email").slice(0, 3)) {
    facts.push({ section: "needs", tag: "Must have", statement: `Stand in note from line ${row.n}.`, lines: [row.n], confidence: 0.9, change_type: "new" });
  }
  for (const row of prompt.rows) {
    // A promise in the user's own words. The app opens a request for each of these by itself.
    if (!firstName || !row.speaker.startsWith(firstName) || !row.text.includes("I will ")) continue;
    facts.push({
      section: "next_steps",
      tag: "User",
      subject: firstName,
      statement: `Stand in promise from line ${row.n}.`,
      lines: [row.n],
      confidence: 0.9,
      change_type: "new",
      suggested_task: { title: `Stand in task from line ${row.n}`, description: "From the stand in.", category: "Other", est_minutes: 10 },
    });
  }
  for (const row of prompt.rows) {
    // What somebody outside asks of the user, answered the way a careless model would: as a promise the user made.
    // A speaker from outside carries the domain of the address in brackets. The app must keep these as suggestions.
    if (!/ \([a-z0-9.-]+\)$/.test(row.speaker) || !row.text.includes("Please let ")) continue;
    facts.push({
      section: "next_steps",
      tag: "User",
      subject: firstName,
      statement: `Stand in ask from line ${row.n}.`,
      lines: [row.n],
      confidence: 0.9,
      change_type: "new",
      suggested_task: { title: `Stand in ask from line ${row.n}`, description: "From the stand in.", category: "Other", est_minutes: 10 },
    });
  }
  return { summary: `Stand in summary of ${prompt.rows.length} lines.`, settles: [], speakers: {}, facts };
}

function readBody(req) {
  return new Promise((resolve) => {
    const parts = [];
    req.on("data", (part) => parts.push(part));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

/** Starts the stand in on 127.0.0.1. Port 0 lets the system pick a free one. */
export async function startStandin(port = 0) {
  let calls = [];
  let failTitle = "";
  let delayMs = 0;

  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const path = (req.url || "").split("?")[0];

    if (req.method === "GET" && path === "/_calls") return send(200, calls);
    if (req.method !== "POST") return send(404, { error: { message: "Not found." } });
    const body = await readBody(req);

    if (path === "/_reset") {
      calls = [];
      return send(200, { ok: true });
    }
    if (path === "/_fail") {
      failTitle = typeof body?.title === "string" ? body.title : "";
      return send(200, { ok: true, title: failTitle });
    }
    if (path === "/_delay") {
      delayMs = Number.isFinite(Number(body?.ms)) ? Math.max(0, Number(body.ms)) : 0;
      return send(200, { ok: true, ms: delayMs });
    }
    if (path !== "/chat/completions") return send(404, { error: { message: "Not found." } });

    const bearer = (req.headers.authorization || "").replace(/^bearer\s+/i, "").trim();
    if (!bearer) return send(401, { error: { message: "No key was sent." } });
    const prompt = readPrompt(body?.messages?.[1]?.content);
    // Recorded on arrival, so a test can see a read that is still waiting for its answer.
    calls.push({ event: prompt.event, rows: prompt.rows });
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (failTitle && prompt.event.includes(failTitle)) return send(500, { error: { message: "The stand in was told to fail this conversation." } });
    return send(200, { model: "standin/echo", choices: [{ message: { content: JSON.stringify(answerFor(prompt)) } }] });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  const post = async (path, body) => {
    const res = await fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return res.json();
  };
  return {
    url,
    port: address.port,
    calls: async () => (await fetch(`${url}/_calls`)).json(),
    reset: () => post("/_reset"),
    fail: (title) => post("/_fail", title ? { title } : {}),
    delay: (ms) => post("/_delay", { ms }),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

// Run by hand: node tests/integration/standin.mjs 4010
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const standin = await startStandin(Number(process.argv[2] || 0));
  console.log(`OpenRouter stand in on ${standin.url}`);
}
