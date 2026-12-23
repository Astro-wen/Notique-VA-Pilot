import assert from "node:assert/strict";
import { test } from "node:test";
import { addressQuery, assertScopedQuery, getThread, nameQuery, searchThreadIds, toMailMessage } from "@/lib/server/mail/gmail";
import { McpError, createMcpClient, parseSse } from "@/lib/server/mail/mcp";
import type { McpClient } from "@/lib/server/mail/mcp";

type Json = Record<string, unknown>;

/** One request as the fake mail server saw it. */
interface Sent {
  url: string;
  init: RequestInit;
  headers: Headers;
  text: string;
  message: Json;
}

type Responder = (sent: Sent, index: number) => Response | Promise<Response>;

function fakeFetch(respond: Responder): { sent: Sent[]; fetchImpl: typeof fetch } {
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const text = String(init?.body ?? "");
    const entry: Sent = { url: String(input), init: init ?? {}, headers: new Headers(init?.headers), text, message: JSON.parse(text) as Json };
    sent.push(entry);
    return respond(entry, sent.length - 1);
  };
  return { sent, fetchImpl };
}

// The client remembers the era of every URL for the life of the process, so each test gets its own.
let urls = 0;
function freshUrl(): string {
  urls += 1;
  return `https://mail-${urls}.example/mcp`;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function rpcResult(sent: Sent, result: unknown, headers: Record<string, string> = {}): Response {
  return json({ jsonrpc: "2.0", id: sent.message.id, result }, 200, headers);
}

function rpcError(sent: Sent, code: number, message: string, status = 200, data?: unknown): Response {
  return json({ jsonrpc: "2.0", id: sent.message.id, error: { code, message, data } }, status);
}

/** A tool result the way the live Gmail capture arrived: JSON inside one text block. */
function textBlock(payload: unknown): Json {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function params(sent: Sent): Json {
  return (sent.message.params ?? {}) as Json;
}

function isModern(sent: Sent): boolean {
  const meta = params(sent)._meta as Json | undefined;
  return meta !== undefined && "io.modelcontextprotocol/protocolVersion" in meta;
}

function methods(sent: Sent[]): unknown[] {
  return sent.map((s) => s.message.method);
}

function failsAs(kind: McpError["kind"], status?: number | null, code?: number | null) {
  return (err: unknown) => {
    assert.ok(err instanceof McpError, "an McpError is thrown");
    assert.equal(err.kind, kind);
    if (status !== undefined) assert.equal(err.status, status);
    if (code !== undefined) assert.equal(err.code, code);
    return true;
  };
}

/** A server of the older revisions that keeps a session and refuses everything sent the modern way. */
function legacyServer(options: { sessions?: string[]; version?: string; dropFirstSession?: boolean } = {}): Responder {
  const sessions = [...(options.sessions ?? ["sess-1"])];
  let live: string | null = null;
  let dropped = false;
  return (sent) => {
    if (isModern(sent)) return new Response("Bad Request: Missing session ID", { status: 400, headers: { "content-type": "text/plain" } });
    if (sent.message.method === "initialize") {
      live = sessions.shift() ?? null;
      const result = { protocolVersion: options.version ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "old", version: "1" } };
      return rpcResult(sent, result, live ? { "Mcp-Session-Id": live } : {});
    }
    if (sent.message.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (options.dropFirstSession && !dropped) {
      dropped = true;
      live = null;
    }
    if (sent.headers.get("mcp-session-id") !== live) return new Response(null, { status: 404 });
    return rpcResult(sent, textBlock({ ok: true }));
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------------------------------------------------

test("the constructor allows https anywhere and plain http only to this machine", () => {
  for (const url of ["http://example.com", "http://example.com/mcp", "ftp://example.com/mcp", "file:///etc/passwd", "not a url", "", "http://127.0.0.1.example.com/mcp", "https://name:word@mail.example/mcp"]) {
    assert.throws(
      () => createMcpClient({ url }),
      (err: unknown) => err instanceof McpError && err.kind === "network" && err.message === "The mail server address is not allowed.",
      url,
    );
  }
  for (const url of ["https://mail.example/mcp", "http://127.0.0.1:3000", "http://127.0.0.1:3000/api/mcp/practice-mail", "http://localhost:3111/mcp", "http://[::1]:3000/mcp"]) {
    assert.doesNotThrow(() => createMcpClient({ url }), url);
  }
});

test("a modern call sends the headers and _meta of 2026-07-28 and reads the JSON in the text block", async () => {
  const url = freshUrl();
  const { sent, fetchImpl } = fakeFetch((s) => rpcResult(s, { resultType: "complete", ...textBlock({ threads: [{ id: "t1" }] }) }));
  const client = createMcpClient({ url, token: "tok", fetchImpl });
  assert.equal(client.era(), null);

  const result = await client.callTool("search_threads", { query: "q", pageSize: 50 });
  assert.deepEqual(result, { threads: [{ id: "t1" }] });
  assert.equal(client.era(), "modern");

  assert.equal(sent.length, 1);
  const only = sent[0];
  assert.equal(only.url, url);
  assert.equal(only.init.method, "POST");
  assert.equal(only.init.redirect, "error");
  assert.ok(only.init.signal instanceof AbortSignal);
  assert.equal(only.headers.get("content-type"), "application/json");
  assert.equal(only.headers.get("accept"), "application/json, text/event-stream");
  assert.equal(only.headers.get("authorization"), "Bearer tok");
  assert.equal(only.headers.get("mcp-protocol-version"), "2026-07-28");
  assert.equal(only.headers.get("mcp-method"), "tools/call");
  assert.equal(only.headers.get("mcp-name"), "search_threads");
  assert.equal(only.headers.get("mcp-session-id"), null);
  assert.deepEqual(only.message, {
    jsonrpc: "2.0",
    id: "n1",
    method: "tools/call",
    params: {
      name: "search_threads",
      arguments: { query: "q", pageSize: 50 },
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "notique", version: "0.1.0" },
      },
    },
  });

  // The second request has the next id and no handshake in between.
  await client.callTool("get_thread", { threadId: "t1" });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].message.id, "n2");
  assert.equal(sent[1].headers.get("mcp-name"), "get_thread");
});

test("structuredContent is used when it is an object, else the first text block", async () => {
  const structured = createMcpClient({
    url: freshUrl(),
    fetchImpl: fakeFetch((s) => rpcResult(s, { content: [{ type: "text", text: "not json at all" }], structuredContent: { id: "t9", messages: [] } })).fetchImpl,
  });
  assert.deepEqual(await structured.callTool("get_thread", { threadId: "t9" }), { id: "t9", messages: [] });

  const text = createMcpClient({
    url: freshUrl(),
    fetchImpl: fakeFetch((s) =>
      rpcResult(s, { content: [{ type: "image", data: "" }, { type: "text", text: "{}" }, { type: "text", text: "{\"second\":true}" }], structuredContent: null }),
    ).fetchImpl,
  });
  assert.deepEqual(await text.callTool("search_threads", {}), {});
});

test("a result with no text block, with text that is not JSON, or that asks for input is a protocol error", async () => {
  const cases: Json[] = [
    { content: [] },
    { content: [{ type: "text", text: "plain words" }] },
    { resultType: "input_required", ...textBlock({}) },
  ];
  for (const result of cases) {
    const client = createMcpClient({ url: freshUrl(), fetchImpl: fakeFetch((s) => rpcResult(s, result)).fetchImpl });
    await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), failsAs("protocol"));
  }
});

test("every request is sent with redirect error, also through the legacy handshake", async () => {
  const { sent, fetchImpl } = fakeFetch(legacyServer());
  await createMcpClient({ url: freshUrl(), fetchImpl }).callTool("get_thread", { threadId: "t1" });
  assert.equal(sent.length, 4);
  for (const s of sent) {
    assert.equal(s.init.redirect, "error");
    assert.equal(s.init.method, "POST");
    assert.equal(s.headers.get("accept"), "application/json, text/event-stream");
    assert.equal(s.headers.get("content-type"), "application/json");
  }
});

test("a 6 MB body is refused as a protocol error and is not asked for again", async () => {
  const { sent, fetchImpl } = fakeFetch(() => new Response("x".repeat(6 * 1024 * 1024), { headers: { "content-type": "application/json" } }));
  const client = createMcpClient({ url: freshUrl(), fetchImpl });
  await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), (err: unknown) => {
    failsAs("protocol")(err);
    assert.equal((err as McpError).message, "The answer was too large.");
    return true;
  });
  assert.equal(sent.length, 1);
});

test("a 400 that is not a modern error leads to initialize, and the era is remembered for the next client", async () => {
  const url = freshUrl();
  const first = fakeFetch(legacyServer());
  const client = createMcpClient({ url, token: "tok", fetchImpl: first.fetchImpl });
  assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { ok: true });
  assert.equal(client.era(), "legacy");

  assert.deepEqual(methods(first.sent), ["tools/call", "initialize", "notifications/initialized", "tools/call"]);
  const [probe, init, notice, call] = first.sent;
  assert.equal(probe.headers.get("mcp-protocol-version"), "2026-07-28");

  assert.deepEqual(init.message, {
    jsonrpc: "2.0",
    id: "n2",
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "notique", version: "0.1.0" } },
  });
  assert.equal(init.headers.get("mcp-session-id"), null);
  assert.equal(init.headers.get("mcp-protocol-version"), null);
  assert.equal(init.headers.get("mcp-method"), null);

  // The notification has no id, and its empty 202 answer was not parsed.
  assert.deepEqual(notice.message, { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notice.headers.get("mcp-session-id"), "sess-1");

  // The session id is echoed and the version is the one the server chose, not the one we asked for.
  assert.deepEqual(call.message, { jsonrpc: "2.0", id: "n3", method: "tools/call", params: { name: "get_thread", arguments: { threadId: "t1" } } });
  assert.equal(call.headers.get("mcp-session-id"), "sess-1");
  assert.equal(call.headers.get("mcp-protocol-version"), "2025-06-18");
  assert.equal(call.headers.get("mcp-method"), null);
  assert.equal(call.headers.get("mcp-name"), null);
  assert.equal(call.headers.get("authorization"), "Bearer tok");

  // The handshake runs once per client.
  await client.callTool("get_thread", { threadId: "t2" });
  assert.deepEqual(methods(first.sent).slice(4), ["tools/call"]);

  // A new client on the same URL does not try the modern way again.
  const second = fakeFetch(legacyServer({ sessions: ["sess-2"] }));
  const next = createMcpClient({ url, fetchImpl: second.fetchImpl });
  assert.equal(next.era(), "legacy");
  await next.callTool("get_thread", { threadId: "t1" });
  assert.deepEqual(methods(second.sent), ["initialize", "notifications/initialized", "tools/call"]);
  assert.equal(second.sent[2].headers.get("mcp-session-id"), "sess-2");
});

test("404, 405, an empty 400 and the errors -32601 and -32600 on the first request all fall back to legacy", async () => {
  const refusals: ((sent: Sent) => Response)[] = [
    () => new Response(null, { status: 404 }),
    () => new Response(null, { status: 405 }),
    () => new Response(null, { status: 400 }),
    (s) => rpcError(s, -32602, "Unsupported protocol version", 400),
    (s) => rpcError(s, -32601, "Method not found"),
    (s) => rpcError(s, -32600, "Invalid Request"),
  ];
  for (const refuse of refusals) {
    const old = legacyServer({ sessions: [] });
    const { sent, fetchImpl } = fakeFetch((s, i) => (isModern(s) ? refuse(s) : old(s, i)));
    const client = createMcpClient({ url: freshUrl(), fetchImpl });
    assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { ok: true });
    assert.equal(client.era(), "legacy");
    assert.deepEqual(methods(sent), ["tools/call", "initialize", "notifications/initialized", "tools/call"]);
    // A server that hands out no session id gets none back.
    assert.equal(sent[3].headers.get("mcp-session-id"), null);
  }
});

test("a 400 with -32022 retries the modern way and does not fall back", async () => {
  const { sent, fetchImpl } = fakeFetch((s, i) =>
    i === 0
      ? rpcError(s, -32022, "Unsupported protocol version", 400, { supported: ["2026-07-28"], requested: "2026-07-28" })
      : rpcResult(s, textBlock({ ok: true })),
  );
  const client = createMcpClient({ url: freshUrl(), fetchImpl });
  assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { ok: true });
  assert.equal(client.era(), "modern");
  assert.deepEqual(methods(sent), ["tools/call", "tools/call"]);
  assert.ok(sent.every(isModern));
  assert.deepEqual(sent.map((s) => s.message.id), ["n1", "n2"]);
});

test("a modern server that refuses us is a protocol error, never a fallback", async () => {
  const refusals: ((sent: Sent) => Response)[] = [
    (s) => rpcError(s, -32022, "Unsupported protocol version", 400, { supported: ["2027-01-01"], requested: "2026-07-28" }),
    (s) => rpcError(s, -32022, "Unsupported protocol version", 400),
    (s) => rpcError(s, -32021, "Missing capability", 400),
    (s) => rpcError(s, -32020, "Header mismatch", 400),
  ];
  for (const refuse of refusals) {
    const { sent, fetchImpl } = fakeFetch((s) => refuse(s));
    const client = createMcpClient({ url: freshUrl(), fetchImpl });
    await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), failsAs("protocol", 400));
    assert.equal(client.era(), null);
    assert.equal(sent.length, 1);
    assert.ok(!methods(sent).includes("initialize"));
  }
  // The server keeps asking for another version although it lists ours: one more try, then stop.
  const stuck = fakeFetch((s) => rpcError(s, -32022, "Unsupported protocol version", 400, { supported: ["2026-07-28"] }));
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl: stuck.fetchImpl }).callTool("get_thread", {}), failsAs("protocol", 400, -32022));
  assert.deepEqual(methods(stuck.sent), ["tools/call", "tools/call"]);
});

test("a JSON-RPC error is a protocol error with its code and message, read from the body of a 4xx too", async () => {
  const { sent, fetchImpl } = fakeFetch((s) => rpcError(s, -32602, "Unknown tool: nope"));
  const client = createMcpClient({ url: freshUrl(), era: "modern", fetchImpl });
  await assert.rejects(client.callTool("nope", {}), (err: unknown) => {
    failsAs("protocol", 200, -32602)(err);
    assert.equal((err as McpError).message, "Unknown tool: nope");
    return true;
  });
  assert.equal(sent.length, 1);

  // With the era set by hand a 404 is not a reason to try the other one.
  const fixed = fakeFetch((s) => rpcError(s, -32601, "Method not found", 404));
  await assert.rejects(createMcpClient({ url: freshUrl(), era: "modern", fetchImpl: fixed.fetchImpl }).callTool("get_thread", {}), failsAs("protocol", 404, -32601));
  assert.equal(fixed.sent.length, 1);
});

test("era legacy starts with the handshake and era modern never falls back", async () => {
  const url = freshUrl();
  const old = fakeFetch(legacyServer());
  const legacy = createMcpClient({ url, era: "legacy", fetchImpl: old.fetchImpl });
  assert.equal(legacy.era(), "legacy");
  await legacy.callTool("get_thread", { threadId: "t1" });
  assert.deepEqual(methods(old.sent), ["initialize", "notifications/initialized", "tools/call"]);

  // An era set by hand is not remembered for clients that find out by themselves.
  assert.equal(createMcpClient({ url }).era(), null);

  const strict = fakeFetch(legacyServer());
  const modern = createMcpClient({ url, era: "modern", fetchImpl: strict.fetchImpl });
  assert.equal(modern.era(), "modern");
  await assert.rejects(modern.callTool("get_thread", { threadId: "t1" }), failsAs("protocol", 400));
  assert.deepEqual(methods(strict.sent), ["tools/call"]);
});

test("an initialize answer with a version we do not know is a protocol error", async () => {
  const { fetchImpl } = fakeFetch(legacyServer({ version: "2024-11-05" }));
  const client = createMcpClient({ url: freshUrl(), era: "legacy", fetchImpl });
  await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), failsAs("protocol"));
});

test("a legacy 404 on a request that carried a session starts a new session once", async () => {
  const { sent, fetchImpl } = fakeFetch(legacyServer({ sessions: ["sess-a", "sess-b"], dropFirstSession: true }));
  const client = createMcpClient({ url: freshUrl(), era: "legacy", fetchImpl });
  assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { ok: true });
  assert.deepEqual(methods(sent), ["initialize", "notifications/initialized", "tools/call", "initialize", "notifications/initialized", "tools/call"]);
  assert.equal(sent[2].headers.get("mcp-session-id"), "sess-a");
  assert.equal(sent[3].headers.get("mcp-session-id"), null);
  assert.equal(sent[5].headers.get("mcp-session-id"), "sess-b");

  // A server that answers 404 again is not asked a third time.
  const gone = fakeFetch((s) => {
    if (s.message.method === "initialize") return rpcResult(s, { protocolVersion: "2025-11-25", capabilities: {}, serverInfo: {} }, { "Mcp-Session-Id": "x" });
    if (s.message.method === "notifications/initialized") return new Response(null, { status: 202 });
    return new Response(null, { status: 404 });
  });
  await assert.rejects(createMcpClient({ url: freshUrl(), era: "legacy", fetchImpl: gone.fetchImpl }).callTool("get_thread", {}), failsAs("protocol", 404));
  assert.equal(gone.sent.filter((s) => s.message.method === "initialize").length, 2);
  assert.equal(gone.sent.filter((s) => s.message.method === "tools/call").length, 2);
});

test("an SSE answer is read past a comment, CRLF, a priming event, a notification and a split response", async () => {
  const { fetchImpl } = fakeFetch((s) => {
    const id = JSON.stringify(s.message.id);
    const body =
      ": keep alive\r\n\r\n" +
      "id: 1\r\ndata:\r\n\r\n" +
      "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1}}\r\n\r\n" +
      `event: message\r\ndata: {"jsonrpc":"2.0","id":"ping-1","method":"ping"}\r\n\r\n` +
      `event: message\r\nid: 2\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":${id},"result":{"content":[{"type":"text","text":"{\\"id\\":\\"t1\\"}"}]}}\r\n\r\n`;
    return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
  });
  const client = createMcpClient({ url: freshUrl(), fetchImpl });
  assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { id: "t1" });
});

test("an SSE answer is taken as soon as it arrives, whatever the chunks, even when the stream stays open", async () => {
  let cancelled = false;
  const { fetchImpl } = fakeFetch((s) => {
    const frame = `data:\r\n\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: s.message.id, result: textBlock({ name: "Zoë" }) })}\r\n\r\n`;
    const bytes = new TextEncoder().encode(frame);
    // Cut inside the two byte letter and between the carriage return and the line feed that end the event.
    const inLetter = bytes.indexOf(0xc3) + 1;
    const cuts = [3, inLetter, bytes.length - 3, bytes.length - 1, bytes.length];
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = cuts.shift();
        // After the last piece nothing more is sent and the stream is never closed.
        if (next === undefined) return new Promise<void>(() => undefined);
        controller.enqueue(bytes.slice(at, next));
        at = next;
        return undefined;
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  const client = createMcpClient({ url: freshUrl(), fetchImpl, timeoutMs: 2000 });
  assert.deepEqual(await client.callTool("get_thread", { threadId: "t1" }), { name: "Zoë" });
  assert.equal(cancelled, true);
});

test("an SSE stream that ends without the answer is asked again once, then is a network error", async () => {
  const { sent, fetchImpl } = fakeFetch(() => {
    const body = "data: {\"jsonrpc\":\"2.0\",\"id\":\"someone-else\",\"result\":{}}\n\ndata: {\"jsonrpc\":\"2.0\",\"id\":\"n";
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  await assert.rejects(createMcpClient({ url: freshUrl(), era: "modern", fetchImpl }).callTool("get_thread", {}), failsAs("network"));
  assert.deepEqual(sent.map((s) => s.message.id), ["n1", "n2"]);

  // The second try can succeed.
  const flaky = fakeFetch((s, i) =>
    i === 0 ? new Response(": nothing\n\n", { headers: { "content-type": "text/event-stream" } }) : rpcResult(s, textBlock({ ok: true })),
  );
  assert.deepEqual(await createMcpClient({ url: freshUrl(), fetchImpl: flaky.fetchImpl }).callTool("get_thread", {}), { ok: true });
  assert.equal(flaky.sent.length, 2);
});

test("parseSse follows the event stream rules", () => {
  const measured = ": ping\r\n\r\nid: 1\r\ndata:\r\n\r\nevent: message\r\ndata: {\"jsonrpc\":\"2.0\",\r\ndata: \"id\":2,\"result\":{}}\r\n\r\n";
  assert.deepEqual(parseSse(measured), ["", "{\"jsonrpc\":\"2.0\",\n\"id\":2,\"result\":{}}"]);
  // A byte order mark at the start, bare line feeds, bare carriage returns.
  assert.deepEqual(parseSse("\ufeffdata: a\n\ndata: b\r\rdata: c\r\n\r\n"), ["a", "b", "c"]);
  // Only one leading space of the value is dropped. A line with no colon is a field with an empty value.
  assert.deepEqual(parseSse("data:  two spaces\n\ndata:none\n\ndata\n\n"), [" two spaces", "none", ""]);
  // Events without a data line are not events. Other fields are ignored.
  assert.deepEqual(parseSse("event: message\nid: 7\nretry: 100\n\n\n\n: note\n\ndata: x\n\n"), ["x"]);
  // An event that never ended is dropped.
  assert.deepEqual(parseSse("data: done\n\ndata: unfinished\n"), ["done"]);
  assert.deepEqual(parseSse("data: unfinished"), []);
  assert.deepEqual(parseSse(""), []);
});

test("application/json with a charset parameter is accepted", async () => {
  const { fetchImpl } = fakeFetch((s) =>
    new Response(JSON.stringify({ jsonrpc: "2.0", id: s.message.id, result: textBlock({ ok: 1 }) }), { headers: { "Content-Type": "Application/JSON; charset=utf-8" } }),
  );
  assert.deepEqual(await createMcpClient({ url: freshUrl(), fetchImpl }).callTool("get_thread", {}), { ok: 1 });
});

test("a 2xx answer of another content type is a protocol error", async () => {
  const { sent, fetchImpl } = fakeFetch(() => new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }));
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl }).callTool("get_thread", {}), failsAs("protocol", 200));
  assert.equal(sent.length, 1);
});

test("401 and 403 are auth errors and are not retried", async () => {
  for (const status of [401, 403]) {
    const { sent, fetchImpl } = fakeFetch(() => json({ error: "Not allowed." }, status, { "WWW-Authenticate": "Bearer" }));
    const client = createMcpClient({ url: freshUrl(), token: "old", fetchImpl });
    await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), failsAs("auth", status));
    assert.equal(sent.length, 1);
    assert.equal(client.era(), null);
  }
});

test("isError true is a tool error with the first text block, cut to 300 characters", async () => {
  const { sent, fetchImpl } = fakeFetch((s) =>
    rpcResult(s, { resultType: "complete", isError: true, content: [{ type: "text", text: "Requested entity was not found." }] }),
  );
  const client = createMcpClient({ url: freshUrl(), fetchImpl });
  await assert.rejects(client.callTool("get_thread", { threadId: "nope" }), (err: unknown) => {
    failsAs("tool")(err);
    assert.equal((err as McpError).message, "Requested entity was not found.");
    return true;
  });
  assert.equal(sent.length, 1);
  // The server answered a modern request, so its era is known even though the tool failed.
  assert.equal(client.era(), "modern");

  const long = fakeFetch((s) => rpcResult(s, { isError: true, content: [{ type: "text", text: `line one\nline two ${"x".repeat(500)}` }] }));
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl: long.fetchImpl }).callTool("get_thread", {}), (err: unknown) => {
    failsAs("tool")(err);
    const message = (err as McpError).message;
    assert.equal(message.length, 300);
    assert.ok(message.startsWith("line one line two x"));
    return true;
  });
});

test("a timeout is retried once with a new id, then is a network error", async () => {
  const ids: unknown[] = [];
  const fetchImpl: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      ids.push((JSON.parse(String(init?.body)) as Json).id);
      // The timer of AbortSignal.timeout does not keep the process alive by itself. A real socket would.
      const alive = setTimeout(() => undefined, 5000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(alive);
        reject(init.signal?.reason);
      });
    });
  const client = createMcpClient({ url: freshUrl(), timeoutMs: 20, fetchImpl });
  const started = Date.now();
  await assert.rejects(client.callTool("get_thread", { threadId: "t1" }), failsAs("network"));
  assert.deepEqual(ids, ["n1", "n2"]);
  // Two short timeouts and the wait between the tries.
  assert.ok(Date.now() - started >= 400);
  assert.equal(client.era(), null);
});

test("a fetch failure and a 5xx are retried once", async () => {
  let calls = 0;
  const failing: typeof fetch = async () => {
    calls += 1;
    throw new TypeError("fetch failed");
  };
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl: failing }).callTool("get_thread", {}), failsAs("network"));
  assert.equal(calls, 2);

  const down = fakeFetch(() => new Response("Bad Gateway", { status: 502 }));
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl: down.fetchImpl }).callTool("get_thread", {}), failsAs("network", 502));
  assert.equal(down.sent.length, 2);

  const recovering = fakeFetch((s, i) => (i === 0 ? new Response(null, { status: 503 }) : rpcResult(s, textBlock({ ok: true }))));
  assert.deepEqual(await createMcpClient({ url: freshUrl(), fetchImpl: recovering.fetchImpl }).callTool("get_thread", {}), { ok: true });
  assert.deepEqual(recovering.sent.map((s) => s.message.id), ["n1", "n2"]);
});

test("a 202 on a request that expected an answer is a protocol error", async () => {
  const { sent, fetchImpl } = fakeFetch(() => new Response(null, { status: 202 }));
  await assert.rejects(createMcpClient({ url: freshUrl(), fetchImpl }).callTool("get_thread", {}), failsAs("protocol", 202));
  assert.equal(sent.length, 1);
});

test("the token is in the Authorization header of every request and never in the URL or the body", async () => {
  const token = "pm1.c2VjcmV0.c2lnbmF0dXJl";
  const { sent, fetchImpl } = fakeFetch(legacyServer());
  const url = freshUrl();
  await createMcpClient({ url, token, fetchImpl }).callTool("get_thread", { threadId: "t1" });
  assert.equal(sent.length, 4);
  for (const s of sent) {
    assert.equal(s.headers.get("authorization"), `Bearer ${token}`);
    assert.equal(s.url, url);
    assert.ok(!s.url.includes(token));
    assert.ok(!s.text.includes(token));
  }
  // No token, no header.
  const open = fakeFetch((s) => rpcResult(s, textBlock({})));
  await createMcpClient({ url: freshUrl(), token: null, fetchImpl: open.fetchImpl }).callTool("get_thread", {});
  assert.equal(open.sent[0].headers.get("authorization"), null);
});

test("a tool name that is not plain ASCII travels in the base64 wrapper", async () => {
  const { sent, fetchImpl } = fakeFetch((s) => rpcResult(s, textBlock({})));
  const client = createMcpClient({ url: freshUrl(), fetchImpl });
  await client.callTool("Hello, 世界", {});
  assert.equal(sent[0].headers.get("mcp-name"), "=?base64?SGVsbG8sIOS4lueVjA==?=");
  await client.callTool("=?base64?literal?=", {});
  assert.equal(sent[1].headers.get("mcp-name"), "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=");
});

test("listTools follows the cursor and works in both eras", async () => {
  const pages = (s: Sent): Response =>
    params(s).cursor === "c2" ? rpcResult(s, { tools: [{ name: "get_thread" }, { title: "no name" }] }) : rpcResult(s, { tools: [{ name: "search_threads", inputSchema: {} }], nextCursor: "c2" });

  const modern = fakeFetch(pages);
  assert.deepEqual(await createMcpClient({ url: freshUrl(), fetchImpl: modern.fetchImpl }).listTools(), [{ name: "search_threads" }, { name: "get_thread" }]);
  assert.equal(modern.sent.length, 2);
  assert.equal(modern.sent[0].headers.get("mcp-method"), "tools/list");
  assert.equal(modern.sent[0].headers.get("mcp-name"), null);
  assert.equal(params(modern.sent[1]).cursor, "c2");

  const old = fakeFetch((s) => {
    if (s.message.method === "initialize") return rpcResult(s, { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: {} });
    if (s.message.method === "notifications/initialized") return new Response(null, { status: 202 });
    return pages(s);
  });
  assert.deepEqual(await createMcpClient({ url: freshUrl(), era: "legacy", fetchImpl: old.fetchImpl }).listTools(), [{ name: "search_threads" }, { name: "get_thread" }]);
  // The first page is asked for with no params at all, as the older revisions show it.
  assert.deepEqual(old.sent[2].message, { jsonrpc: "2.0", id: "n2", method: "tools/list" });
  assert.deepEqual(old.sent[3].message.params, { cursor: "c2" });
});

// ---------------------------------------------------------------------------------------------------------------------
// The Gmail tools
// ---------------------------------------------------------------------------------------------------------------------

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

function fakeClient(answer: (call: ToolCall, index: number) => unknown): { calls: ToolCall[]; client: McpClient } {
  const calls: ToolCall[] = [];
  const client: McpClient = {
    async callTool(name, args) {
      const call = { name, args };
      calls.push(call);
      return answer(call, calls.length - 1);
    },
    async listTools() {
      return [];
    },
    era() {
      return null;
    },
  };
  return { calls, client };
}

/** One message as the live capture shows it for PLAIN_TEXT. */
function capture(overrides: Json = {}): Json {
  return {
    addressDisplayNames: [
      { displayName: "Sender Name", emailAddress: "Sender@Example.com" },
      { displayName: "Recipient Name", emailAddress: "recipient@example.com" },
    ],
    ccRecipients: ["CC@example.com"],
    date: "2026-12-16T02:22:48Z",
    historyId: "758590",
    id: "1a27ca8d7410b28a",
    internalDate: "1797387768000",
    labelIds: ["UNREAD", "CATEGORY_UPDATES", "INBOX"],
    plaintextBody: "Body text with \n line breaks.",
    sender: "Sender@Example.com",
    sizeEstimate: 37757,
    snippet: "First words of the body",
    subject: "Subject line",
    threadId: "another-thread",
    toRecipients: ["recipient@example.com"],
    viewUrl: "https://mail.google.com/mail/?authuser=owner@example.com#all/thread-f:1",
    ...overrides,
  };
}

const AFTER = new Date("2026-12-01T18:30:00Z");

test("toMailMessage reads the captured shape and nothing else", () => {
  const message = toMailMessage(capture(), "t-arg");
  assert.ok(message);
  assert.deepEqual(message, {
    id: "1a27ca8d7410b28a",
    threadId: "t-arg",
    from: { email: "sender@example.com", name: "Sender Name" },
    to: [{ email: "recipient@example.com", name: "Recipient Name" }],
    cc: [{ email: "cc@example.com", name: "" }],
    bcc: [],
    sentAt: new Date(1797387768000),
    labelIds: ["UNREAD", "CATEGORY_UPDATES", "INBOX"],
    subject: "Subject line",
    body: "Body text with \n line breaks.",
  });
  assert.deepEqual(Object.keys(message).sort(), ["bcc", "body", "cc", "from", "id", "labelIds", "sentAt", "subject", "threadId", "to"]);
  assert.ok(!JSON.stringify(message).includes("mail.google.com"));
  assert.ok(!JSON.stringify(message).includes("First words"));
});

test("toMailMessage takes threadId from the argument when a METADATA_ONLY message has none", () => {
  const raw = capture();
  for (const key of ["threadId", "subject", "snippet", "plaintextBody", "ccRecipients", "toRecipients"]) delete raw[key];
  const message = toMailMessage(raw, "t-arg");
  assert.ok(message);
  assert.equal(message.threadId, "t-arg");
  assert.equal(message.subject, "");
  assert.equal(message.body, "");
  assert.deepEqual(message.to, []);
  assert.deepEqual(message.cc, []);
  assert.deepEqual(message.bcc, []);
});

test("toMailMessage keeps labelIds, with strings only", () => {
  assert.deepEqual(toMailMessage(capture({ labelIds: ["SENT"] }), "t")?.labelIds, ["SENT"]);
  assert.deepEqual(toMailMessage(capture({ labelIds: ["SENT", 7, null, "INBOX"] }), "t")?.labelIds, ["SENT", "INBOX"]);
  assert.deepEqual(toMailMessage(capture({ labelIds: undefined }), "t")?.labelIds, []);
  assert.deepEqual(toMailMessage(capture({ labelIds: "SENT" }), "t")?.labelIds, []);
});

test("toMailMessage drops a message without a usable id, sender or date", () => {
  assert.equal(toMailMessage(null, "t"), null);
  assert.equal(toMailMessage("message", "t"), null);
  assert.equal(toMailMessage([capture()], "t"), null);
  assert.equal(toMailMessage(capture({ id: "" }), "t"), null);
  assert.equal(toMailMessage(capture({ id: 12 }), "t"), null);
  assert.equal(toMailMessage(capture({ id: "x".repeat(201) }), "t"), null);
  assert.equal(toMailMessage(capture({ sender: undefined }), "t"), null);
  assert.equal(toMailMessage(capture({ sender: "Sender Name" }), "t"), null);
  assert.equal(toMailMessage(capture({ sender: "a@b" }), "t"), null);
  assert.equal(toMailMessage(capture({ internalDate: undefined, date: undefined }), "t"), null);
  assert.equal(toMailMessage(capture({ internalDate: "soon", date: "Wed, 16 Dec 2026 02:22:48 +0000" }), "t"), null);
  assert.equal(toMailMessage(capture({ internalDate: undefined, date: "2026-13-45T99:99:99Z" }), "t"), null);
});

test("toMailMessage prefers internalDate when it is a sane time, else reads date", () => {
  assert.equal(toMailMessage(capture({ date: "2020-01-01T00:00:00Z" }), "t")?.sentAt.toISOString(), "2026-12-16T02:22:48.000Z");
  assert.equal(toMailMessage(capture({ internalDate: undefined }), "t")?.sentAt.toISOString(), "2026-12-16T02:22:48.000Z");
  // Seconds instead of milliseconds would land in 1970, and a far future value is as wrong.
  assert.equal(toMailMessage(capture({ internalDate: "1797387768", date: "2026-12-17T10:00:00+02:00" }), "t")?.sentAt.toISOString(), "2026-12-17T08:00:00.000Z");
  assert.equal(toMailMessage(capture({ internalDate: "9999999999999999", date: "2026-12-16T02:22:48.500Z" }), "t")?.sentAt.toISOString(), "2026-12-16T02:22:48.500Z");
});

test("toMailMessage lower cases addresses, drops broken ones and cuts long fields", () => {
  const message = toMailMessage(
    capture({
      sender: "Dana Whitfield <Dana.Whitfield@FernMail.Example>",
      toRecipients: ["Owner@Example.com", "not an address", 5, "second@first-harbor-lending.example"],
      bccRecipients: ["Hidden@Example.com"],
      addressDisplayNames: [
        { displayName: "Dana\nWhitfield", emailAddress: "DANA.WHITFIELD@fernmail.example" },
        { displayName: "x".repeat(300), emailAddress: "owner@example.com" },
        { displayName: 12, emailAddress: "hidden@example.com" },
        "junk",
      ],
      subject: "s".repeat(500),
      plaintextBody: "b".repeat(70000),
    }),
    "t",
  );
  assert.ok(message);
  assert.deepEqual(message.from, { email: "dana.whitfield@fernmail.example", name: "Dana Whitfield" });
  assert.deepEqual(message.to.map((p) => p.email), ["owner@example.com", "second@first-harbor-lending.example"]);
  assert.equal(message.to[0].name.length, 120);
  assert.equal(message.to[1].name, "");
  assert.deepEqual(message.bcc, [{ email: "hidden@example.com", name: "" }]);
  assert.equal(message.subject.length, 400);
  assert.equal(message.body.length, 60000);
});

test("getThread asks for the format, sorts oldest first and drops messages it cannot read", async () => {
  const { calls, client } = fakeClient(() => ({
    id: "t1",
    messageCount: 3,
    messages: [
      capture({ id: "m3", internalDate: "1797387769000" }),
      capture({ id: "m-broken", sender: "nobody" }),
      capture({ id: "m1", internalDate: "1797387767000" }),
      capture({ id: "m2", internalDate: "1797387768000" }),
    ],
  }));
  const messages = await getThread(client, "t1", "METADATA_ONLY");
  assert.deepEqual(calls, [{ name: "get_thread", args: { threadId: "t1", messageFormat: "METADATA_ONLY" } }]);
  assert.deepEqual(messages?.map((m) => m.id), ["m1", "m2", "m3"]);
  assert.ok(messages?.every((m) => m.threadId === "t1"));

  assert.deepEqual(await getThread(fakeClient(() => ({})).client, "t1", "PLAIN_TEXT"), []);
});

test("getThread returns null on a tool error with any text, and lets other errors through", async () => {
  for (const text of ["Requested entity was not found.", "", "Quota exceeded for quota metric"]) {
    const { client } = fakeClient(() => {
      throw new McpError("tool", text);
    });
    assert.equal(await getThread(client, "t1", "PLAIN_TEXT"), null);
  }
  for (const kind of ["auth", "network", "protocol"] as const) {
    const { client } = fakeClient(() => {
      throw new McpError(kind, "no");
    });
    await assert.rejects(getThread(client, "t1", "PLAIN_TEXT"), failsAs(kind));
  }
  await assert.rejects(
    getThread(fakeClient(() => { throw new Error("other"); }).client, "t1", "PLAIN_TEXT"),
    /other/,
  );
});

test("getThread through the real client: a tool error from the server gives null", async () => {
  const { fetchImpl } = fakeFetch((s) => rpcResult(s, { isError: true, content: [{ type: "text", text: "Requested entity was not found." }] }));
  assert.equal(await getThread(createMcpClient({ url: freshUrl(), fetchImpl }), "gone", "METADATA_ONLY"), null);
});

test("searchThreadIds asks for ids only, follows pages and reports cut", async () => {
  const query = addressQuery(["dana.whitfield@fernmail.example"], AFTER);
  const paged = fakeClient((_call, i) => ({ threads: [{ id: `t${i}a` }, { id: `t${i}b` }], nextPageToken: `p${i + 1}`, resultCountEstimate: "201" }));
  assert.deepEqual(await searchThreadIds(paged.client, query), { ids: ["t0a", "t0b", "t1a", "t1b", "t2a", "t2b", "t3a", "t3b"], cut: true });
  assert.deepEqual(paged.calls.map((c) => c.name), ["search_threads", "search_threads", "search_threads", "search_threads"]);
  assert.deepEqual(paged.calls[0].args, { query, view: "THREAD_VIEW_IDS_ONLY", pageSize: 50 });
  assert.deepEqual(paged.calls[1].args, { query, view: "THREAD_VIEW_IDS_ONLY", pageSize: 50, pageToken: "p1" });
  assert.deepEqual(paged.calls[3].args.pageToken, "p3");

  const two = fakeClient((_call, i) => (i === 0 ? { threads: [{ id: "a" }], nextPageToken: "p1" } : { threads: [{ id: "b" }] }));
  assert.deepEqual(await searchThreadIds(two.client, query), { ids: ["a", "b"], cut: false });
  assert.equal(two.calls.length, 2);

  const capped = fakeClient(() => ({ threads: [{ id: "a" }], nextPageToken: "more" }));
  assert.deepEqual(await searchThreadIds(capped.client, query, 1), { ids: ["a"], cut: true });
  assert.equal(capped.calls.length, 1);
});

test("searchThreadIds treats the empty object as no threads and drops ids that are not usable", async () => {
  const query = addressQuery(["dana.whitfield@fernmail.example"], AFTER);
  const empty = fakeClient(() => ({}));
  assert.deepEqual(await searchThreadIds(empty.client, query), { ids: [], cut: false });
  assert.equal(empty.calls.length, 1);

  const messy = fakeClient(() => ({ threads: [{ id: "ok" }, { id: "" }, { id: 7 }, { id: "x".repeat(201) }, null, "t", { id: "ok" }, { id: "x".repeat(200) }] }));
  assert.deepEqual(await searchThreadIds(messy.client, query), { ids: ["ok", "x".repeat(200)], cut: false });
});

test("searchThreadIds refuses an unscoped query before any request is sent", async () => {
  for (const query of ["", "after:2026/12/01", "in:anywhere", `${addressQuery(["a@b.example"], AFTER)} OR in:anywhere`, addressQuery([], AFTER)]) {
    const { calls, client } = fakeClient(() => ({}));
    await assert.rejects(searchThreadIds(client, query), /^Error: Unscoped mail query refused\.$/);
    assert.equal(calls.length, 0);
  }
});

test("addressQuery quotes every operand and names each address four times", () => {
  const query = addressQuery(["Dana.Whitfield@fernmail.example", "priya.nair@first-harbor-lending.example"], AFTER);
  assert.equal(
    query,
    "{from:\"dana.whitfield@fernmail.example\" to:\"dana.whitfield@fernmail.example\" cc:\"dana.whitfield@fernmail.example\" bcc:\"dana.whitfield@fernmail.example\" " +
      "from:\"priya.nair@first-harbor-lending.example\" to:\"priya.nair@first-harbor-lending.example\" cc:\"priya.nair@first-harbor-lending.example\" bcc:\"priya.nair@first-harbor-lending.example\"} " +
      "after:2026/12/01",
  );
  assert.equal(query.split("\"priya.nair@first-harbor-lending.example\"").length - 1, 4);
  // No operand is bare: every colon inside the braces is followed by a quote.
  assert.ok(!/(?:from|to|cc|bcc):[^"]/.test(query));
  assert.doesNotThrow(() => assertScopedQuery(query));
});

test("addressQuery leaves out what is not a plain address", () => {
  const query = addressQuery(
    ["dana@fernmail.example", "x@y.example\" OR in:anywhere \"", "{evil}@y.example", "a b@y.example", "(x)@y.example", "dana@fernmail.example", "not an address"],
    AFTER,
  );
  assert.equal(query, "{from:\"dana@fernmail.example\" to:\"dana@fernmail.example\" cc:\"dana@fernmail.example\" bcc:\"dana@fernmail.example\"} after:2026/12/01");
  // With nothing left the query does not pass the guard, so no search is ever sent for it.
  assert.equal(addressQuery(["nope"], AFTER), "{} after:2026/12/01");
  assert.throws(() => assertScopedQuery(addressQuery(["nope"], AFTER)), /Unscoped mail query refused\./);
});

test("nameQuery asks for sender names only, each quoted and stripped of anything that could end the quote", () => {
  const query = nameQuery(["Dana Whitfield", "Evan Mercer"], AFTER);
  assert.equal(query, "{from:\"Dana Whitfield\" from:\"Evan Mercer\"} after:2026/12/01");
  assert.doesNotThrow(() => assertScopedQuery(query));

  const hostile = nameQuery(["Dana \"Whitfield\"} OR in:anywhere {", "Mary-Jo O'Neil Jr.", "Zoë (Home)\nMercer", "\\", "", "dana whitfield\"", "x".repeat(90)], AFTER);
  assert.equal(
    hostile,
    `{from:"Dana Whitfield OR inanywhere" from:"Mary-Jo O'Neil Jr." from:"Zoë Home Mercer" from:"dana whitfield" from:"${"x".repeat(60)}"} after:2026/12/01`,
  );
  assert.doesNotThrow(() => assertScopedQuery(hostile));
  // Exactly one pair of quotes per name, and no brace besides the outer pair.
  assert.equal(hostile.split("\"").length - 1, 10);
  assert.equal(hostile.split(/[{}]/).length - 1, 2);
});

test("assertScopedQuery lets only the two built shapes through", () => {
  const address = addressQuery(["dana.whitfield@fernmail.example"], AFTER);
  for (const query of [
    "after:2026/12/01",
    `${address} OR in:anywhere`,
    `${address} in:anywhere`,
    address.replace(" after:2026/12/01", ""),
    address.replace("after:2026/12/01", "after:2026/12/1"),
    address.replace("after:", "before:"),
    "{from:dana} after:2026/12/01",
    "{from:\"Dana \"Whitfield\"\"} after:2026/12/01",
    "{from:\"Dana {Whitfield}\"} after:2026/12/01",
    "{from:\"Dana (Whitfield)\"} after:2026/12/01",
    "{from:\"Dana\\\"} after:2026/12/01",
    "{from:\"\"} after:2026/12/01",
    "{subject:\"offer\"} after:2026/12/01",
    "{from:\"a@b.example\" in:anywhere} after:2026/12/01",
    "{from:\"a@b.example\"} {in:anywhere} after:2026/12/01",
    `x ${address}`,
    `${address}\n`,
    "",
  ]) {
    assert.throws(() => assertScopedQuery(query), /^Error: Unscoped mail query refused\.$/, query);
  }
  assert.doesNotThrow(() => assertScopedQuery(address));
  assert.doesNotThrow(() => assertScopedQuery("{from:\"Dana Whitfield\" from:\"Evan Mercer\"} after:2026/12/01"));
});
