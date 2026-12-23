import { oneLine } from "./model";

export type McpEra = "modern" | "legacy";

export class McpError extends Error {
  /** auth: 401 or 403. tool: the tool answered isError. network: no usable answer. protocol: an answer we cannot use. */
  kind: "auth" | "tool" | "network" | "protocol";
  status: number | null;
  code: number | null;
  constructor(kind: McpError["kind"], message: string, status: number | null = null, code: number | null = null) {
    super(message);
    this.name = "McpError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export interface McpClientOptions {
  url: string;
  /** Sent as Authorization: Bearer on every request. Never placed in the URL. */
  token?: string | null;
  /** Per request. Default 20000. */
  timeoutMs?: number;
  /** For tests. Default globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Default "auto": try modern, fall back to legacy, remember per URL for the life of the process. */
  era?: "auto" | McpEra;
}

export interface McpClient {
  /** The parsed result of a tool: structuredContent when it is an object, else the JSON in the first text block. */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  listTools(): Promise<{ name: string }[]>;
  era(): McpEra | null;
}

/** The newest revision. It has no handshake: every request carries its version. */
const MODERN_VERSION = "2026-07-28";
/** The revisions that open with initialize, newest first. The first one is what we ask for. */
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const CLIENT_INFO = { name: "notique", version: "0.1.0" };
/** Errors only a modern server sends: unsupported version, missing capability, header mismatch. */
const MODERN_CODES = new Set([-32022, -32021, -32020]);
const UNSUPPORTED_VERSION = -32022;
const MAX_ANSWER_BYTES = 5 * 1024 * 1024;
const RETRY_WAIT_MS = 400;
const DEFAULT_TIMEOUT_MS = 20000;
/** A tools/list that never stops handing out cursors must not hold a check forever. */
const MAX_LIST_PAGES = 20;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Which era each mail server speaks. Found once per URL, kept for the life of the process.
const eras = new Map<string, McpEra>();

type Json = Record<string, unknown>;

/** A JSON-RPC response, already told apart from requests and notifications. */
type Answer = { ok: true; result: unknown } | { ok: false; code: number; message: string; data: unknown };

interface Reply {
  status: number;
  /** Null when the body held nothing we can read as a response. */
  answer: Answer | null;
  /** The Mcp-Session-Id header of the response, when there was one. */
  session: string | null;
}

interface LegacySession {
  version: string;
  id: string | null;
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Https anywhere, plain http only to this machine. A bearer token must never cross the network unencrypted. */
function allowedUrl(raw: string): URL {
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  const allowed =
    url !== null &&
    (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname))) &&
    // A name and password inside the address would end up in logs.
    url.username === "" &&
    url.password === "";
  if (!url || !allowed) throw new McpError("network", "The mail server address is not allowed.");
  return url;
}

/** A header value as the modern revision wants it: plain when it is safe, else in its base64 wrapper. */
function headerValue(value: string): string {
  const plain = /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value);
  const looksWrapped = value.startsWith("=?base64?") && value.endsWith("?=");
  if (plain && !looksWrapped) return value;
  return `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** Reads a parsed message as a response. With an id, only the response to that request counts. */
function asAnswer(value: unknown, id: string | null): Answer | null {
  if (!isRecord(value)) return null;
  // A message with a method is a notification or a request from the server, never our answer.
  if (typeof value.method === "string") return null;
  if (id !== null && value.id !== id) return null;
  if (isRecord(value.error) && typeof value.error.code === "number") {
    const message = typeof value.error.message === "string" ? value.error.message : "";
    return { ok: false, code: value.error.code, message, data: value.error.data };
  }
  if ("result" in value) return { ok: true, result: value.result };
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The data payloads of complete events. The text must not end inside an event the caller still wants. */
function eventPayloads(text: string): string[] {
  const payloads: string[] = [];
  const lines = text.split(/\r\n|\n|\r/);
  // What follows the last line break is a line that never ended, so it is not read.
  lines.pop();
  let data: string[] | null = null;
  for (const line of lines) {
    if (line === "") {
      // A blank line ends an event. An event with no data line is not an event.
      if (data) payloads.push(data.join("\n"));
      data = null;
      continue;
    }
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    if (field !== "data") continue;
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (data) data.push(value);
    else data = [value];
  }
  return payloads;
}

/** The data payloads of a Server-Sent Events body, in order. Exported for tests. */
export function parseSse(text: string): string[] {
  return eventPayloads(text.startsWith("\ufeff") ? text.slice(1) : text);
}

/** Where the last finished event ends, looking from an offset. The offset itself when none ends after it. */
function lastEventEnd(text: string, from: number): number {
  const blankLine = /(?:\r\n|\r|\n)(?:\r\n|\r|\n)/g;
  blankLine.lastIndex = from;
  let end = from;
  for (let match = blankLine.exec(text); match; match = blankLine.exec(text)) end = match.index + match[0].length;
  return end;
}

function mediaType(res: Response): string {
  return (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

/** Lets go of a body we will not read, so the connection is not held open. */
function discard(res: Response): void {
  res.body?.cancel().catch(() => undefined);
}

/**
 * Reads the body of a response to the request with this id. Never more than 5 MB.
 * An event stream is read only until our answer arrives, because a server may keep the stream open after it.
 */
async function readAnswer(res: Response, id: string): Promise<Answer | null> {
  const type = mediaType(res);
  const stream = type === "text/event-stream";
  let text = "";
  // An error with no id in a stream. A server sends one when it could not read the id of our request.
  const unaddressed: { answer: Answer | null } = { answer: null };

  const scan = (chunk: string): Answer | null => {
    for (const payload of eventPayloads(chunk)) {
      // Empty data is the priming event of the 2025-11-25 revision.
      if (payload === "") continue;
      const message = parseJson(payload);
      const answer = asAnswer(message, id);
      if (answer) return answer;
      if (!unaddressed.answer && isRecord(message) && (message.id === undefined || message.id === null)) {
        const loose = asAnswer(message, null);
        if (loose && !loose.ok) unaddressed.answer = loose;
      }
    }
    return null;
  };

  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let scanned = 0;
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch {
          throw new McpError("network", "The mail server stopped answering.", res.status);
        }
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_ANSWER_BYTES) throw new McpError("protocol", "The answer was too large.", res.status);
        text += decoder.decode(chunk.value, { stream: true });
        if (!stream) continue;
        const end = lastEventEnd(text, scanned);
        if (end === scanned) continue;
        const answer = scan(text.slice(scanned, end));
        scanned = end;
        if (answer) return answer;
      }
      text += decoder.decode();
    } finally {
      reader.cancel().catch(() => undefined);
    }
  }

  if (stream) {
    if (unaddressed.answer) return unaddressed.answer;
    // The stream closed before our answer. The request is lost and may be sent again.
    throw new McpError("network", "The mail server ended its answer early.", res.status);
  }
  if (type !== "application/json") return null;
  // One JSON object. An error may come without an id, so the id is not compared here.
  return asAnswer(parseJson(text), null);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One more try after a short wait when no usable answer came. Both mail tools only read, so a repeat is safe. */
async function twice<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof McpError) || err.kind !== "network") throw err;
    await sleep(RETRY_WAIT_MS);
    return run();
  }
}

/** The result of a reply, or the error it stands for. */
function finish(reply: Reply): Json {
  const answer = reply.answer;
  if (!answer) throw new McpError("protocol", `The mail server answered with status ${reply.status} and nothing readable.`, reply.status);
  if (!answer.ok) {
    throw new McpError("protocol", oneLine(answer.message, 300) || "The mail server refused the request.", reply.status, answer.code);
  }
  if (!isRecord(answer.result)) throw new McpError("protocol", "The mail server sent an empty result.", reply.status);
  // Older servers leave resultType out, which means complete. Any other value asks for something this client cannot do.
  const resultType = answer.result.resultType;
  if (resultType !== undefined && resultType !== "complete") {
    throw new McpError("protocol", "The mail server sent a result this client cannot use.", reply.status);
  }
  return answer.result;
}

/** True when the answer to a first modern request says the server wants the initialize handshake. */
function looksLegacy(reply: Reply): boolean {
  const code = reply.answer && !reply.answer.ok ? reply.answer.code : null;
  // A modern server refusing us also answers 400, so the body decides before the status does.
  if (code !== null && MODERN_CODES.has(code)) return false;
  return reply.status === 400 || reply.status === 404 || reply.status === 405 || code === -32601 || code === -32600;
}

export function createMcpClient(options: McpClientOptions): McpClient {
  const url = allowedUrl(options.url).href;
  const token = options.token || null;
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const fixedEra = options.era === "modern" || options.era === "legacy" ? options.era : null;
  let lastId = 0;
  // The legacy handshake, shared by every call of this client. Null until the first call needs it.
  let session: Promise<LegacySession> | null = null;

  /** One POST. With wantAnswer false the message is a notification and no body is read. */
  async function post(method: string, params: Json | undefined, extraHeaders: Record<string, string>, wantAnswer: boolean): Promise<Reply> {
    // A new id for every try, so an answer to an earlier try can never be taken for this one.
    const id = wantAnswer ? `n${++lastId}` : null;
    const message: Json = { jsonrpc: "2.0" };
    if (id !== null) message.id = id;
    message.method = method;
    if (params) message.params = params;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...extraHeaders,
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    let res: Response;
    try {
      res = await (options.fetchImpl ?? globalThis.fetch)(url, {
        method: "POST",
        headers,
        body: JSON.stringify(message),
        // A bearer token is never sent on to another host.
        redirect: "error",
        // Mail must never land in a cache.
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // The cause is left out on purpose: nothing about a request belongs in a log.
      throw new McpError("network", "The mail server could not be reached.");
    }

    if (res.status === 401 || res.status === 403) {
      discard(res);
      throw new McpError("auth", "The mail server refused the sign in.", res.status);
    }
    if (res.status >= 500) {
      discard(res);
      throw new McpError("network", `The mail server answered with status ${res.status}.`, res.status);
    }
    if (id === null) {
      // A notification is answered with 202 and no body. There is nothing to parse.
      discard(res);
      if (res.status >= 400) throw new McpError("protocol", `The mail server refused a notice with status ${res.status}.`, res.status);
      return { status: res.status, answer: null, session: null };
    }
    if (res.status === 202) {
      discard(res);
      throw new McpError("protocol", "The mail server accepted the request without answering it.", 202);
    }
    const sessionHeader = res.headers.get("mcp-session-id");
    // The body is read before the status is judged: modern servers send their errors with 400 and 404.
    const answer = await readAnswer(res, id);
    return { status: res.status, answer, session: sessionHeader };
  }

  /** The handshake of the older revisions: initialize, then the initialized notification. */
  async function initialize(): Promise<LegacySession> {
    const reply = await twice(() =>
      post("initialize", { protocolVersion: LEGACY_VERSIONS[0], capabilities: {}, clientInfo: CLIENT_INFO }, {}, true),
    );
    const version = finish(reply).protocolVersion;
    if (typeof version !== "string" || !LEGACY_VERSIONS.includes(version)) {
      throw new McpError("protocol", "The mail server speaks a version this client does not.", reply.status);
    }
    // A session id is optional. A server that hands one out wants it back on every later request.
    const id = reply.session !== null && /^[\x21-\x7e]+$/.test(reply.session) ? reply.session : null;
    const headers: Record<string, string> = { "MCP-Protocol-Version": version };
    if (id !== null) headers["Mcp-Session-Id"] = id;
    await twice(() => post("notifications/initialized", undefined, headers, false));
    return { version, id };
  }

  function handshake(): Promise<LegacySession> {
    if (session) return session;
    const run = initialize();
    session = run;
    // A failed handshake is forgotten, so the next call tries again.
    run.catch(() => {
      if (session === run) session = null;
    });
    return run;
  }

  async function legacyRequest(method: string, params: Json): Promise<Json> {
    const ask = async () => {
      const used = handshake();
      const { version, id } = await used;
      const headers: Record<string, string> = { "MCP-Protocol-Version": version };
      if (id !== null) headers["Mcp-Session-Id"] = id;
      const reply = await twice(() => post(method, Object.keys(params).length ? params : undefined, headers, true));
      return { reply, used, carriedSession: id !== null };
    };
    let turn = await ask();
    if (turn.reply.status === 404 && turn.carriedSession) {
      // The server ended our session. Start a new one and ask once more.
      if (session === turn.used) session = null;
      turn = await ask();
    }
    return finish(turn.reply);
  }

  async function modernRequest(method: string, params: Json): Promise<Reply> {
    const headers: Record<string, string> = { "MCP-Protocol-Version": MODERN_VERSION, "Mcp-Method": method };
    if (method === "tools/call" && typeof params.name === "string") headers["Mcp-Name"] = headerValue(params.name);
    const body: Json = {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MODERN_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
      },
    };
    const ask = () => twice(() => post(method, body, headers, true));
    const reply = await ask();
    if (reply.answer && !reply.answer.ok && reply.answer.code === UNSUPPORTED_VERSION) {
      // A modern server that wants another version. It lists the ones it takes.
      const supported = isRecord(reply.answer.data) ? reply.answer.data.supported : null;
      if (!Array.isArray(supported) || !supported.includes(MODERN_VERSION)) {
        throw new McpError("protocol", "The mail server speaks a version this client does not.", reply.status, UNSUPPORTED_VERSION);
      }
      return ask();
    }
    return reply;
  }

  async function request(method: string, params: Json): Promise<Json> {
    const known = fixedEra ?? eras.get(url) ?? null;
    if (known === "legacy") return legacyRequest(method, params);
    const reply = await modernRequest(method, params);
    if (known === "modern") return finish(reply);
    // Era not known yet: this was the first request, sent the modern way.
    if (looksLegacy(reply)) {
      eras.set(url, "legacy");
      return legacyRequest(method, params);
    }
    const result = finish(reply);
    eras.set(url, "modern");
    return result;
  }

  return {
    async callTool(name, args) {
      const result = await request("tools/call", { name, arguments: args });
      let text: string | null = null;
      if (Array.isArray(result.content)) {
        for (const block of result.content) {
          if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
            text = block.text;
            break;
          }
        }
      }
      if (result.isError === true) {
        throw new McpError("tool", oneLine(text ?? "", 300) || "The mail server could not do that.");
      }
      const structured = result.structuredContent;
      if (typeof structured === "object" && structured !== null) return structured;
      if (text === null) throw new McpError("protocol", "The mail server sent a result with no text.");
      const parsed = parseJson(text);
      if (parsed === undefined) throw new McpError("protocol", "The mail server sent a result that is not JSON.");
      return parsed;
    },

    async listTools() {
      const tools: { name: string }[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_LIST_PAGES; page++) {
        const result = await request("tools/list", cursor === null ? {} : { cursor });
        if (Array.isArray(result.tools)) {
          for (const tool of result.tools) {
            if (isRecord(tool) && typeof tool.name === "string" && tool.name) tools.push({ name: tool.name });
          }
        }
        if (typeof result.nextCursor !== "string" || !result.nextCursor) break;
        cursor = result.nextCursor;
      }
      return tools;
    },

    era() {
      return fixedEra ?? eras.get(url) ?? null;
    },
  };
}
