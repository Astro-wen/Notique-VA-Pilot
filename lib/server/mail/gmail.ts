import { gmailDate } from "./dates";
import { McpError } from "./mcp";
import type { McpClient } from "./mcp";
import { MAIL, normalizeEmail, oneLine } from "./model";
import type { MailMessage, MailParty } from "./model";

export type MessageFormat = "METADATA_ONLY" | "PLAIN_TEXT";

const YEAR_2000_MS = Date.UTC(2000, 0, 1);
const YEAR_2100_MS = Date.UTC(2100, 0, 1);
const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
// The whole shape of a query this app may send: named addresses or sender names, and a start date.
const SCOPED_QUERY = /^\{(?:(?:from|to|cc|bcc):"[^"{}()\\]+" ?)+\} after:\d{4}\/\d{2}\/\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Thread ids matching a query, newest first. cut is true when more pages existed than were read. */
export async function searchThreadIds(client: McpClient, query: string, maxPages = 4): Promise<{ ids: string[]; cut: boolean }> {
  assertScopedQuery(query);
  const ids: string[] = [];
  const seen = new Set<string>();
  const pages = Math.max(1, Math.floor(maxPages) || 1);
  let pageToken: string | null = null;
  let cut = false;
  for (let page = 0; page < pages; page++) {
    // Ids only on purpose: a search preview holds at most five messages of a thread, may miss the newest,
    // and may alter addresses, so nothing is ever decided from one.
    const args: Record<string, unknown> = { query, view: "THREAD_VIEW_IDS_ONLY", pageSize: 50 };
    if (pageToken !== null) args.pageToken = pageToken;
    const result = await client.callTool("search_threads", args);
    // No match comes back as the empty object.
    const threads = isRecord(result) && Array.isArray(result.threads) ? result.threads : [];
    for (const thread of threads) {
      const id = isRecord(thread) ? thread.id : null;
      if (typeof id !== "string" || id.length < 1 || id.length > 200 || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    const next = isRecord(result) ? result.nextPageToken : null;
    pageToken = typeof next === "string" && next !== "" ? next : null;
    // A token still in hand after the last page read means there was more than we took.
    cut = pageToken !== null;
    if (!cut) break;
  }
  return { ids, cut };
}

/** One thread with its messages oldest first, or null when the mail server could not give it. */
export async function getThread(client: McpClient, threadId: string, format: MessageFormat): Promise<MailMessage[] | null> {
  let result: unknown;
  try {
    result = await client.callTool("get_thread", { threadId, messageFormat: format });
  } catch (err) {
    // Whatever the tool says: an ids only search can list threads that other views leave out,
    // and one unreadable thread must not end the check.
    if (err instanceof McpError && err.kind === "tool") return null;
    throw err;
  }
  const raw = isRecord(result) && Array.isArray(result.messages) ? result.messages : [];
  const messages: MailMessage[] = [];
  for (const entry of raw) {
    const message = toMailMessage(entry, threadId);
    if (message) messages.push(message);
  }
  return messages.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
}

function operand(operator: string, value: string): string {
  return `${operator}:"${value}"`;
}

/** {from:"a" to:"a" cc:"a" bcc:"a" from:"b" …} after:2026/12/01 */
export function addressQuery(addresses: string[], after: Date): string {
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const raw of addresses) {
    // normalizeEmail allows only characters that are safe inside a quoted operand.
    const address = normalizeEmail(raw);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    for (const operator of ["from", "to", "cc", "bcc"]) terms.push(operand(operator, address));
  }
  return `{${terms.join(" ")}} after:${gmailDate(after)}`;
}

/** {from:"Dana Whitfield" from:"Evan Mercer"} after:2026/12/01 */
export function nameQuery(names: string[], after: Date): string {
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    // A quote, a brace or a bracket in a name could close the operand and widen the search.
    const name = oneLine(oneLine(raw, 60).replace(/[^\p{L}\p{N} .'-]/gu, ""), 60);
    if (!/[\p{L}\p{N}]/u.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    terms.push(operand("from", name));
  }
  return `{${terms.join(" ")}} after:${gmailDate(after)}`;
}

/** Throws unless the query asks only for named addresses or sender names and a start date. */
export function assertScopedQuery(query: string): void {
  // The last guard against asking for a whole mailbox.
  if (typeof query !== "string" || !SCOPED_QUERY.test(query)) throw new Error("Unscoped mail query refused.");
}

/** When the message was sent. The mail server's own clock is preferred over the Date header, which the sender writes. */
function sentAt(raw: Record<string, unknown>): Date | null {
  const internal = raw.internalDate;
  if ((typeof internal === "string" && /^\d{1,15}$/.test(internal)) || typeof internal === "number") {
    const ms = Number(internal);
    if (Number.isFinite(ms) && ms >= YEAR_2000_MS && ms < YEAR_2100_MS) return new Date(ms);
  }
  if (typeof raw.date === "string") {
    const text = raw.date.trim().toUpperCase();
    const ms = RFC_3339.test(text) ? Date.parse(text) : NaN;
    if (!Number.isNaN(ms)) return new Date(ms);
  }
  return null;
}

/** Validates one raw message. Null when a required field is missing or malformed. Exported for tests. */
export function toMailMessage(raw: unknown, threadId: string): MailMessage | null {
  if (!isRecord(raw)) return null;
  const id = raw.id;
  if (typeof id !== "string" || id.length < 1 || id.length > 200) return null;
  const sender = normalizeEmail(raw.sender);
  if (!sender) return null;
  const at = sentAt(raw);
  if (!at) return null;

  const names = new Map<string, string>();
  if (Array.isArray(raw.addressDisplayNames)) {
    for (const entry of raw.addressDisplayNames) {
      if (!isRecord(entry)) continue;
      const address = normalizeEmail(entry.emailAddress);
      const name = oneLine(entry.displayName, 120);
      if (address && name && !names.has(address)) names.set(address, name);
    }
  }
  const party = (email: string): MailParty => ({ email, name: names.get(email) ?? "" });
  // The recipient arrays are left out on the wire when they are empty.
  const parties = (value: unknown): MailParty[] => {
    if (!Array.isArray(value)) return [];
    const list: MailParty[] = [];
    for (const entry of value) {
      const address = normalizeEmail(entry);
      if (address) list.push(party(address));
    }
    return list;
  };

  // Only the fields named here are ever read. viewUrl, snippet and attachments never leave this function.
  return {
    id,
    // From the argument, never from the message: a METADATA_ONLY message may not carry its thread id.
    threadId,
    from: party(sender),
    to: parties(raw.toRecipients),
    cc: parties(raw.ccRecipients),
    bcc: parties(raw.bccRecipients),
    sentAt: at,
    labelIds: Array.isArray(raw.labelIds) ? raw.labelIds.filter((label): label is string => typeof label === "string") : [],
    subject: typeof raw.subject === "string" ? raw.subject.slice(0, 400) : "",
    body: typeof raw.plaintextBody === "string" ? raw.plaintextBody.slice(0, MAIL.MAX_BODY_CHARS) : "",
  };
}
