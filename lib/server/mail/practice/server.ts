import { oneLine } from "../model";
import type { PracticeIdentity } from "../model";
import { readPracticeToken } from "../token";
import { practiceMailbox } from "./content";
import type { PracticeMessage, PracticeThread } from "./content";
import { QueryError, compileQuery } from "./query";

export interface PracticeRequest {
  authorization: string | null;
  origin: string | null;
  protocolVersion: string | null;
  mcpMethod: string | null;
  mcpName: string | null;
  bodyText: string;
}
export interface PracticeResponse {
  status: number;
  headers: Record<string, string>;
  /** Null for 202 and for 403. */
  body: string | null;
}

type Json = Record<string, unknown>;
type RequestId = string | number;

const SERVER_INFO = { name: "notique-practice-mailbox", version: "0.1.0" };
const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";

const THREAD_VIEWS = ["THREAD_VIEW_UNSPECIFIED", "THREAD_VIEW_MINIMAL", "THREAD_VIEW_METADATA_ONLY", "THREAD_VIEW_IDS_ONLY", "THREAD_VIEW_SUMMARY"];
const MESSAGE_FORMATS = ["MESSAGE_FORMAT_UNSPECIFIED", "MINIMAL", "METADATA_ONLY", "PLAIN_TEXT", "FULL_CONTENT"];

// The same two tools, with the same argument names, as Google's Gmail server.
const TOOLS = [
  {
    name: "search_threads",
    description: "Lists the email threads that match a Gmail search query, newest first.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        pageSize: { type: "integer" },
        pageToken: { type: "string" },
        includeTrash: { type: "boolean" },
        view: { type: "string", enum: THREAD_VIEWS },
      },
    },
  },
  {
    name: "get_thread",
    description: "Returns one email thread with its messages, oldest first.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        threadId: { type: "string" },
        messageFormat: { type: "string", enum: MESSAGE_FORMATS },
      },
      required: ["threadId"],
    },
  },
];

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function json(status: number, payload: unknown): PracticeResponse {
  return { status, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) };
}

function success(id: RequestId, result: Json): PracticeResponse {
  return json(200, { jsonrpc: "2.0", id, result });
}

function failure(status: number, id: RequestId | null, code: number, message: string, data?: Json): PracticeResponse {
  const error = data ? { code, message, data } : { code, message };
  // An answer to something whose id could not be read carries none.
  return json(status, id === null ? { jsonrpc: "2.0", error } : { jsonrpc: "2.0", id, error });
}

/** What a tool hands back: JSON for a result, a plain sentence for a failure. */
interface ToolOutcome { text: string; isError: boolean }

function done(value: unknown): ToolOutcome {
  return { text: JSON.stringify(sorted(value)), isError: false };
}

function refused(message: string): ToolOutcome {
  return { text: message, isError: true };
}

/** The same value with every object's keys in alphabetical order, which is how the real mail server writes them. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isObject(value)) return value;
  const out: Json = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) out[key] = sorted(value[key]);
  }
  return out;
}

/** Search previews of the real server can drop the dots before the @. Ours always does, so nothing may rely on a preview address. */
function previewAddress(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 0 ? email : email.slice(0, at).replace(/\./g, "") + email.slice(at);
}

/** Gmail writes an id in a link as a decimal number. */
function decimal(id: string): string {
  return /^[0-9a-f]+$/i.test(id) ? BigInt(`0x${id}`).toString() : id;
}

function threadUrl(identity: PracticeIdentity, threadId: string): string {
  return `https://mail.google.com/mail/?authuser=${identity.email}#all/thread-f:${decimal(threadId)}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function htmlBody(body: string): string {
  return body
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

type Detail = "metadata" | "minimal" | "plain" | "full";

/** One message as the mail server writes it. Fields that are empty are left out, as on the real wire. */
function wireMessage(
  m: PracticeMessage,
  identity: PracticeIdentity,
  detail: Detail,
  options: { preview: boolean; threadId: boolean },
): Json {
  const address = options.preview ? previewAddress : (email: string) => email;
  const names: { displayName: string; emailAddress: string }[] = [];
  for (const p of [m.from, ...m.to, ...m.cc]) {
    if (!names.some((n) => n.emailAddress === address(p.email))) names.push({ displayName: p.name, emailAddress: address(p.email) });
  }
  const out: Json = {
    id: m.id,
    sender: address(m.from.email),
    addressDisplayNames: names,
    date: m.at.toISOString().replace(/\.\d{3}Z$/, "Z"),
    internalDate: String(m.at.getTime()),
    // A number in a string, taken from the id so it never changes.
    historyId: String(parseInt(m.id.slice(0, 6), 16)),
    labelIds: m.labelIds,
    sizeEstimate: m.body.length + 900,
    viewUrl: `${threadUrl(identity, m.threadId)}|msg-f:${decimal(m.id)}`,
  };
  if (m.to.length) out.toRecipients = m.to.map((p) => address(p.email));
  if (m.cc.length) out.ccRecipients = m.cc.map((p) => address(p.email));
  if (options.threadId) out.threadId = m.threadId;
  if (detail !== "metadata") {
    out.subject = m.subject;
    out.snippet = oneLine(m.fresh, 100);
  }
  if (detail === "plain" || detail === "full") out.plaintextBody = m.body;
  if (detail === "full") out.htmlBody = htmlBody(m.body);
  return out;
}

function searchThreads(identity: PracticeIdentity, now: Date, args: Json): ToolOutcome {
  const { query, pageSize, pageToken, view } = args;
  if (query !== undefined && query !== null && typeof query !== "string") return refused("query must be a string.");

  let size = 20;
  if (pageSize !== undefined && pageSize !== null) {
    if (typeof pageSize !== "number" || !Number.isInteger(pageSize) || pageSize < 0) return refused("pageSize must be between 0 and 50.");
    // 0 means the default. More than 50 is quietly brought down to 50.
    if (pageSize > 0) size = Math.min(pageSize, 50);
  }

  // The token is simply how many threads came before.
  let offset = 0;
  if (pageToken !== undefined && pageToken !== null && pageToken !== "") {
    if (typeof pageToken !== "string" || !/^\d{1,9}$/.test(pageToken)) return refused("Invalid pageToken.");
    offset = Number(pageToken);
  }

  let chosen = "THREAD_VIEW_MINIMAL";
  if (view !== undefined && view !== null) {
    if (typeof view !== "string" || !THREAD_VIEWS.includes(view)) return refused("Unsupported view.");
    if (view !== "THREAD_VIEW_UNSPECIFIED") chosen = view;
  }

  let matches;
  try {
    matches = compileQuery(query ?? "");
  } catch (err) {
    if (err instanceof QueryError) return refused(err.message);
    throw err;
  }

  const context = { now, tz: identity.tz };
  const newest = (t: PracticeThread) => t.messages[t.messages.length - 1].at.getTime();
  // A thread is found when any one of its messages matches, as in Gmail.
  const found = practiceMailbox(identity, now)
    .filter((t) => t.messages.some((m) => matches(m, context)))
    .sort((a, b) => newest(b) - newest(a) || a.id.localeCompare(b.id));

  // The real server answers with an empty object when nothing matches.
  if (found.length === 0) return done({});
  if (offset >= found.length) return refused("Invalid pageToken.");

  const page = found.slice(offset, offset + size);
  const threads = page.map((t) => {
    if (chosen === "THREAD_VIEW_IDS_ONLY") return { id: t.id };
    // A preview shows the newest messages only: one in a summary, up to five otherwise.
    const shown = t.messages.slice(chosen === "THREAD_VIEW_SUMMARY" ? -1 : -5);
    const detail: Detail = chosen === "THREAD_VIEW_METADATA_ONLY" ? "metadata" : "minimal";
    return {
      id: t.id,
      messageCount: t.messages.length,
      messages: shown.map((m) => wireMessage(m, identity, detail, { preview: true, threadId: true })),
      viewUrl: threadUrl(identity, t.id),
    };
  });
  return done({
    threads,
    nextPageToken: offset + size < found.length ? String(offset + size) : undefined,
    resultCountEstimate: String(found.length),
  });
}

function getThread(identity: PracticeIdentity, now: Date, args: Json): ToolOutcome {
  const { threadId, messageFormat } = args;
  if (typeof threadId !== "string" || !threadId) return refused("threadId is required.");

  let detail: Detail = "plain";
  if (messageFormat !== undefined && messageFormat !== null) {
    if (typeof messageFormat !== "string" || !MESSAGE_FORMATS.includes(messageFormat)) return refused("Unsupported messageFormat.");
    if (messageFormat === "METADATA_ONLY") detail = "metadata";
    else if (messageFormat === "MINIMAL") detail = "minimal";
    else if (messageFormat === "FULL_CONTENT") detail = "full";
  }

  // A thread whose first message is not out yet does not exist for the reader.
  const thread = practiceMailbox(identity, now).find((t) => t.id === threadId);
  if (!thread) return refused("Requested entity was not found.");

  return done({
    id: thread.id,
    messageCount: thread.messages.length,
    // The header only format has no thread id on its messages. The real field list does not name one there.
    messages: thread.messages.map((m) => wireMessage(m, identity, detail, { preview: false, threadId: detail !== "metadata" })),
    viewUrl: threadUrl(identity, thread.id),
  });
}

/** The result of tools/call, or null when the request does not name one of the two tools. */
function callTool(identity: PracticeIdentity, now: Date, params: Json): Json | null {
  const run = params.name === "search_threads" ? searchThreads : params.name === "get_thread" ? getThread : null;
  if (!run) return null;
  const args = params.arguments;
  // Bad arguments are the tool's own failure, not a protocol error.
  const outcome = args === undefined || args === null ? run(identity, now, {}) : isObject(args) ? run(identity, now, args) : refused("arguments must be an object.");
  const content = [{ type: "text", text: outcome.text }];
  return outcome.isError ? { content, isError: true } : { content };
}

function unknownTool(id: RequestId, params: Json): PracticeResponse {
  if (typeof params.name !== "string") return failure(200, id, -32602, "Invalid params");
  return failure(200, id, -32602, `Unknown tool: ${oneLine(params.name, 80)}`);
}

/** The protocol of 2026-07-28: no handshake, every request says who is asking and in which version. */
function modern(request: PracticeRequest, id: RequestId, method: string, params: Json, meta: Json, identity: PracticeIdentity, now: Date): PracticeResponse {
  const version = meta[META_VERSION];
  const headersAgree =
    request.protocolVersion !== null &&
    request.protocolVersion === version &&
    request.mcpMethod !== null &&
    request.mcpMethod === method &&
    (method !== "tools/call" || (request.mcpName !== null && request.mcpName === params.name));
  if (!headersAgree) return failure(400, id, -32020, "Header mismatch");
  if (version !== MODERN_VERSION) {
    return failure(400, id, -32022, "Unsupported protocol version", { supported: [MODERN_VERSION], requested: version });
  }
  if (meta[META_CAPABILITIES] === undefined) return failure(400, id, -32602, "Invalid params");

  const stamp = { [META_SERVER]: SERVER_INFO };
  if (method === "server/discover") {
    return success(id, {
      resultType: "complete",
      supportedVersions: [MODERN_VERSION],
      capabilities: { tools: {} },
      ttlMs: 3600000,
      cacheScope: "public",
      _meta: stamp,
    });
  }
  if (method === "tools/list") {
    return success(id, { resultType: "complete", tools: TOOLS, ttlMs: 3600000, cacheScope: "public", _meta: stamp });
  }
  if (method === "tools/call") {
    const result = callTool(identity, now, params);
    return result ? success(id, { resultType: "complete", ...result, _meta: stamp }) : unknownTool(id, params);
  }
  return failure(404, id, -32601, "Method not found");
}

/** The protocol of 2025: a handshake first. Nothing is remembered here, so the handshake is answered and not checked. */
function legacy(request: PracticeRequest, id: RequestId, method: string, params: Json, identity: PracticeIdentity, now: Date): PracticeResponse {
  if (request.protocolVersion !== null && !LEGACY_VERSIONS.includes(request.protocolVersion)) {
    return failure(400, id, -32602, "Unsupported protocol version");
  }
  if (method === "initialize") {
    const asked = params.protocolVersion;
    return success(id, {
      protocolVersion: typeof asked === "string" && LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
  }
  if (method === "ping") return success(id, {});
  if (method === "tools/list") return success(id, { tools: TOOLS });
  if (method === "tools/call") {
    const result = callTool(identity, now, params);
    return result ? success(id, result) : unknownTool(id, params);
  }
  return failure(200, id, -32601, "Method not found");
}

/** Answers one MCP request. Stateless. now and allowedOrigin are passed in so tests control them. */
export function handlePracticeMcp(request: PracticeRequest, now: Date, allowedOrigin: string): PracticeResponse {
  // A browser page on another site must never reach the mailbox. Server to server calls carry no Origin.
  if (request.origin !== null && request.origin.toLowerCase() !== allowedOrigin.toLowerCase()) {
    return { status: 403, headers: {}, body: null };
  }

  // The token is all the state there is: who the mailbox belongs to and when it was first connected.
  const bearer = /^Bearer +(\S+)$/i.exec(request.authorization ?? "");
  const identity = bearer ? readPracticeToken(bearer[1], now) : null;
  if (!identity) {
    return { status: 401, headers: { "WWW-Authenticate": "Bearer", "content-type": "application/json" }, body: JSON.stringify({ error: "Not allowed." }) };
  }

  let message: unknown;
  try {
    message = JSON.parse(request.bodyText);
  } catch {
    return failure(400, null, -32700, "Parse error");
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") return failure(400, null, -32600, "Invalid Request");

  // No id: a notification. It is accepted and gets no answer.
  if (message.id === undefined) return { status: 202, headers: {}, body: null };
  const id = message.id;
  if (typeof id !== "string" && typeof id !== "number") return failure(400, null, -32600, "Invalid Request");
  const method = message.method;
  if (typeof method !== "string") {
    // An answer to something this server never asked. Taken and dropped, as the protocol wants.
    if (message.result !== undefined || message.error !== undefined) return { status: 202, headers: {}, body: null };
    return failure(400, id, -32600, "Invalid Request");
  }
  const given = message.params;
  if (given !== undefined && !isObject(given)) return failure(400, id, -32602, "Invalid params");
  const params: Json = given ?? {};
  const meta = isObject(params._meta) ? params._meta : {};
  // A request that states its protocol version inside itself speaks the new protocol. Any other speaks the old one.
  if (meta[META_VERSION] !== undefined) return modern(request, id, method, params, meta, identity, now);
  return legacy(request, id, method, params, identity, now);
}
