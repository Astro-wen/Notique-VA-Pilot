/**
 * The mail check. It asks the mail server for the threads that involve an address on one of a user's cards,
 * files the new messages of each thread as one conversation, and lists senders whose name matches a client
 * while their address is on no card yet. Message text is downloaded only for a thread that has something to file.
 * The ledger (mail_messages) is what makes a repeat free: a message is claimed there before anything else is written.
 */
import { randomUUID } from "node:crypto";
import type { MailCheckResult, MailSender, MailStatus } from "@/lib/types";
import type { ServerKit } from "../kit";
import { NOT_SET_UP } from "../log";
import { ConfigError, db } from "../supabase";
import { nextBusinessDayNine } from "../time";
import { mailLines, mailTitle, partyLabel } from "./clean";
import { addressQuery, getThread, nameQuery, searchThreadIds } from "./gmail";
import { buildCardIndex, buildLabelBook, matchByAddress, suggestFor } from "./match";
import { McpError, createMcpClient } from "./mcp";
import type { McpClient } from "./mcp";
import { MAIL, cleanPerson, isFromUser, normalizeEmail, senderKey } from "./model";
import type { CardIndex, LabelBook, MailMessage } from "./model";
import { practiceMailAllowed } from "./practice/allowed";
import { mailEndpoint } from "./token";

export interface SyncResult {
  /** False when the mail tables are missing or the check stopped on an error. */
  ok: boolean;
  /** True when another check holds the lock. Nothing was done. */
  busy: boolean;
  filed: number;
  conversations: number;
  suggested: number;
  complete: boolean;
}

const DAY_MS = 86400000;
/** Mail the mail server keeps apart. It is never matched, counted or filed. */
const IGNORED_LABELS = ["DRAFT", "SPAM", "TRASH"];
// A message id is put into a filter list when the ledger is read, so one that could break out of the list is left alone.
const SAFE_ID = /^[\w.:@+=/-]+$/;

/** What the Email card says about a check that stopped. Why it stopped is in the log. Trying again cannot help a missing setting. */
const NOT_CHECKED = "Email was not checked. Try again.";

/** A database step of the check that failed. It carries the step and the error code, never a row or a message. */
class StepError extends Error {
  step: string;
  code: string | null;
  constructor(step: string, error: { code?: string | null } | null) {
    super("A step of the mail check failed.");
    this.name = "StepError";
    this.step = step;
    this.code = error?.code || null;
  }
}

/** Two paid reads failed one after the other. The check stops so a broken model does not eat the whole mailbox. */
class ReadsFailed extends Error {}

interface MailboxRow {
  agent_id: string;
  provider: string;
  address: string;
  status: string;
  connected_at: string;
  recheck_token: string | null;
}

interface UserRow {
  id: string;
  name: string;
  email: string | null;
  timezone: string;
}

/** What one check keeps from its first pass to its last. */
interface Check {
  agentId: string;
  /** Epoch milliseconds after which no paid read and no further pass starts. */
  deadlineAt: number;
  /** Messages filed. */
  filed: number;
  conversations: number;
  /** Fingerprints of the senders this check put on the waiting list. */
  fresh: Set<string>;
  complete: boolean;
  /** Paid reads that failed one after the other. */
  failedReads: number;
}

interface CardRow {
  id: string;
  client_name: string;
}

interface ContactRow {
  project_id: string;
  value: string;
  person: string | null;
}

/** What one pass knows. */
interface Run {
  check: Check;
  mailbox: MailboxRow;
  user: UserRow;
  /** The open cards as they were when the pass began. */
  cards: CardRow[];
  /** Built from the cards and their addresses. Both are made again before every filing, from the addresses as they are then. */
  index: CardIndex;
  book: LabelBook;
  client: McpClient;
}

/** A new message that belongs on a card, known from its headers alone. */
interface Candidate {
  threadId: string;
  projectId: string;
  messageId: string;
  sentAt: Date;
  /** The message as its headers gave it. It holds no subject and no text. */
  header: MailMessage;
}

/** The new messages of one thread for one card, with their text. */
interface Batch {
  projectId: string;
  threadId: string;
  messages: MailMessage[];
}

/** A sender whose name matches a client while the address is on no card. */
interface Waiting {
  email: string;
  name: string;
  count: number;
  lastSentAt: Date;
  /** The cards the name on the newest message matched. */
  projects: string[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function usable(message: MailMessage): boolean {
  return SAFE_ID.test(message.id) && !message.labelIds.some((label) => IGNORED_LABELS.includes(label));
}

function resultOf(check: Check): MailCheckResult {
  return { filed: check.filed, conversations: check.conversations, suggested: check.fresh.size, complete: check.complete };
}

/** The sentence the Email card shows for a check that stopped. */
function sentenceFor(err: unknown): string {
  return err instanceof ConfigError ? NOT_SET_UP : NOT_CHECKED;
}

/**
 * What may be logged about a failed check: the kind of error, its codes and where in the code it was raised.
 * Never the error itself. Its message can carry text the mail server or the database wrote, and with it
 * an address, a name or a piece of an email.
 */
function describe(err: unknown): Record<string, unknown> {
  if (err instanceof McpError) return { error: "McpError", kind: err.kind, status: err.status, code: err.code };
  if (err instanceof StepError) return { error: "StepError", step: err.step, code: err.code };
  if (err instanceof ReadsFailed) return { error: "ReadsFailed" };
  if (err instanceof ConfigError) return { error: "ConfigError" };
  if (!(err instanceof Error)) return { error: typeof err };
  const where = (err.stack ?? "")
    .split("\n")
    .filter((row) => /^\s+at /.test(row))
    .slice(0, 3)
    .map((row) => row.trim());
  return { error: err.name, where };
}

/** Takes the lock, and tells a lock that is held apart from a table that could not be written. */
async function lockMailbox(agentId: string): Promise<"taken" | "busy" | "error"> {
  try {
    const now = new Date();
    // A check that started longer ago than this is treated as dead, and its lock may be taken over.
    const dead = new Date(now.getTime() - MAIL.SYNC_LOCK_MS).toISOString();
    const res = await db()
      .from("mailboxes")
      .update({ sync_started_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("agent_id", agentId)
      .eq("status", "on")
      .or(`sync_started_at.is.null,sync_started_at.lt.${dead}`)
      .select("agent_id");
    if (res.error) return "error";
    return ((res.data ?? []) as unknown[]).length === 1 ? "taken" : "busy";
  } catch {
    return "error";
  }
}

/** Takes the check lock for a connected mailbox. False when another check holds it or no mailbox is on. One atomic update. */
export async function takeMailLock(agentId: string): Promise<boolean> {
  return (await lockMailbox(agentId)) === "taken";
}

/**
 * Gives the lock back at the end of a pass, but only when no sender was added to a card while the pass ran.
 * False means one was, and the check must look once more.
 */
async function giveBack(check: Check, token: string | null): Promise<boolean> {
  const now = new Date().toISOString();
  const update = db()
    .from("mailboxes")
    .update({ sync_started_at: null, last_sync_at: now, last_result: resultOf(check), last_error: null, updated_at: now })
    .eq("agent_id", check.agentId);
  const res = await (token === null ? update.is("recheck_token", null) : update.eq("recheck_token", token)).select("agent_id");
  if (res.error) throw new StepError("give the lock back", res.error);
  return ((res.data ?? []) as unknown[]).length > 0;
}

/** True when a sender was added to a card after the pass with this token began. Also true when that cannot be read. */
async function tokenMoved(agentId: string, token: string | null): Promise<boolean> {
  const res = await db().from("mailboxes").select("recheck_token").eq("agent_id", agentId).maybeSingle();
  if (res.error) return true;
  const row = res.data as { recheck_token: string | null } | null;
  return (row?.recheck_token ?? null) !== token;
}

/** True while the mailbox is connected. False when it was disconnected, or is gone. */
async function mailboxOn(agentId: string): Promise<boolean> {
  const res = await db().from("mailboxes").select("status").eq("agent_id", agentId).maybeSingle();
  if (res.error) throw new StepError("read the mailbox", res.error);
  return (res.data as { status: string } | null)?.status === "on";
}

/** Ends a check whose lock is still held: the lock is freed and the outcome is written, whatever happened. */
async function finish(check: Check, lastError: string | null): Promise<void> {
  try {
    const now = new Date().toISOString();
    const res = await db()
      .from("mailboxes")
      .update({ sync_started_at: null, last_sync_at: now, last_result: resultOf(check), last_error: lastError, updated_at: now })
      .eq("agent_id", check.agentId);
    if (res.error) console.error("mail check could not be closed", { code: res.error.code || null });
  } catch (err) {
    console.error("mail check could not be closed", describe(err));
  }
}

/**
 * One check of one user's mailbox. Never throws.
 * deadlineAt: epoch milliseconds after which no paid read and no further pass starts.
 * lockHeld: the caller already took the lock with takeMailLock.
 * startDelayMs: wait this long before the first pass (used after a sender was added).
 */
export async function syncMailbox(
  kit: ServerKit,
  agentId: string,
  options: { deadlineAt: number; lockHeld?: boolean; startDelayMs?: number },
): Promise<SyncResult> {
  if (!options.lockHeld) {
    const lock = await lockMailbox(agentId);
    if (lock === "error") return { ok: false, busy: false, filed: 0, conversations: 0, suggested: 0, complete: false };
    if (lock === "busy") return { ok: true, busy: true, filed: 0, conversations: 0, suggested: 0, complete: true };
  }

  const check: Check = { agentId, deadlineAt: options.deadlineAt, filed: 0, conversations: 0, fresh: new Set(), complete: true, failedReads: 0 };
  let ok = true;
  let lastError: string | null = null;
  let released = false;
  try {
    if (options.startDelayMs && options.startDelayMs > 0) await sleep(options.startDelayMs);
    for (let passes = 1; ; passes += 1) {
      const pass = await runPass(kit, check);
      // The mailbox was disconnected. There is nothing more to do, and nobody this check had listed still waits.
      if (pass.stopped) {
        check.fresh.clear();
        break;
      }
      if (passes < MAIL.MAX_PASSES && Date.now() < check.deadlineAt - MAIL.MIN_PASS_MS) {
        // Mail that was left because its address changed cards is filed by one more pass, on the card that holds it now.
        // A sender added before this update lands makes it miss, and the check looks once more.
        // A sender added after it finds the lock free and starts a check of its own.
        if (!pass.changed && (await giveBack(check, pass.token))) {
          released = true;
          break;
        }
        continue;
      }
      // No time or no pass left. What changed meanwhile waits for the next check, and the card says so.
      if (pass.changed || (await tokenMoved(agentId, pass.token))) check.complete = false;
      break;
    }
  } catch (err) {
    ok = false;
    check.complete = false;
    lastError = sentenceFor(err);
    console.error("mail check failed", describe(err));
  } finally {
    if (!released) await finish(check, lastError);
  }
  return { ok, busy: false, ...resultOf(check) };
}

/** The start of the window every check looks at. There is no cursor: the ledger makes a repeat free. */
function windowStart(connectedAt: string, now: Date): Date {
  const connected = Date.parse(connectedAt);
  const lookback = (Number.isNaN(connected) ? now.getTime() : connected) - MAIL.LOOKBACK_DAYS * DAY_MS;
  const window = now.getTime() - MAIL.WINDOW_DAYS * DAY_MS;
  // One more day back, because which zone the mail server uses for midnight is not known.
  return new Date(Math.max(lookback, window) - MAIL.WINDOW_MARGIN_DAYS * DAY_MS);
}

/** Up to max ids, one from each list in turn so no list is starved. left is true when some did not fit. */
function takeTurns(lists: string[][], max: number, skip: Set<string>): { ids: string[]; left: boolean } {
  const ids: string[] = [];
  const seen = new Set(skip);
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < longest; i += 1) {
    for (const list of lists) {
      const id = list[i];
      if (id === undefined || seen.has(id)) continue;
      if (ids.length >= max) return { ids, left: true };
      seen.add(id);
      ids.push(id);
    }
  }
  return { ids, left: false };
}

/**
 * Tidies up after a check that died (the process was killed between two writes). A claim older than ten minutes
 * belongs to no running check. The claim carries the id its conversation was going to get, so we can see how far it came.
 */
async function tidyClaims(agentId: string, now: Date): Promise<void> {
  const before = new Date(now.getTime() - MAIL.STALE_CLAIM_MS).toISOString();
  const stale = await db().from("mail_messages").select("id,batch_id").eq("agent_id", agentId).eq("state", "filing").lt("claimed_at", before).limit(1000);
  if (stale.error) throw new StepError("read stale claims", stale.error);
  const byBatch = new Map<string, string[]>();
  for (const row of (stale.data ?? []) as { id: string; batch_id: string | null }[]) {
    const key = row.batch_id ?? "";
    byBatch.set(key, [...(byBatch.get(key) ?? []), row.id]);
  }

  for (const [batchId, ids] of byBatch) {
    let conversationStays = false;
    if (batchId) {
      const found = await db().from("events").select("id").eq("id", batchId).maybeSingle();
      if (found.error) throw new StepError("look for a conversation", found.error);
      if (found.data) {
        const lines = await db().from("transcript_lines").select("id").eq("event_id", batchId).limit(1);
        if (lines.error) throw new StepError("look for lines", lines.error);
        if (((lines.data ?? []) as unknown[]).length > 0) {
          // The filing got as far as the lines. Its read happened, or is done once by the four minute rule.
          conversationStays = true;
        } else {
          // The process died before the lines were written. No read was ever paid for this conversation.
          const gone = await db().from("events").delete().eq("id", batchId).in("status", ["extracting", "failed"]).select("id");
          if (gone.error) throw new StepError("remove an empty conversation", gone.error);
          // In any other state somebody is working on it. It stays, and its mail is not filed a second time.
          conversationStays = ((gone.data ?? []) as unknown[]).length === 0;
        }
      }
    }
    if (conversationStays) {
      const kept = await db().from("mail_messages").update({ state: "filed", event_id: batchId }).in("id", ids).eq("state", "filing");
      if (kept.error) throw new StepError("keep stale claims", kept.error);
    } else {
      // The mail is free again and is filed afresh in this pass.
      const freed = await db().from("mail_messages").delete().in("id", ids).eq("state", "filing");
      if (freed.error) throw new StepError("free stale claims", freed.error);
    }
  }
}

/** Takes senders off the waiting list whose address is on a card by now. */
async function tidySenders(check: Check, index: CardIndex): Promise<void> {
  for (const chunk of chunks([...index.byEmail.keys()], 50)) {
    const res = await db().from("mail_senders").delete().eq("agent_id", check.agentId).eq("state", "suggested").in("email", chunk);
    if (res.error) throw new StepError("tidy senders", res.error);
    // A sender this check listed and a person then put on a card no longer waits, so it is not counted.
    for (const email of chunk) check.fresh.delete(senderKey(check.agentId, email));
  }
}

/** The fingerprints of the senders someone marked as not a client. They are never listed again. */
async function dismissedKeys(agentId: string): Promise<Set<string>> {
  const keys = new Set<string>();
  for (let from = 0; from < 20000; from += 1000) {
    const res = await db()
      .from("mail_senders")
      .select("sender_key")
      .eq("agent_id", agentId)
      .eq("state", "dismissed")
      .order("sender_key")
      .range(from, from + 999);
    if (res.error) throw new StepError("read dismissed senders", res.error);
    const rows = (res.data ?? []) as { sender_key: string }[];
    for (const row of rows) keys.add(row.sender_key);
    if (rows.length < 1000) break;
  }
  return keys;
}

/** The message ids among these that the ledger already holds, in any state. */
async function ledgerIds(agentId: string, ids: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (const chunk of chunks(ids, 200)) {
    const res = await db().from("mail_messages").select("message_id").eq("agent_id", agentId).in("message_id", chunk);
    if (res.error) throw new StepError("read the ledger", res.error);
    for (const row of (res.data ?? []) as { message_id: string }[]) known.add(row.message_id);
  }
  return known;
}

/** Writes the waiting list. With a full look, senders that were not seen this time leave it. */
async function writeTally(check: Check, tally: Map<string, Waiting>, fullLook: boolean): Promise<void> {
  const seen = new Set<string>();
  for (const sender of tally.values()) {
    const key = senderKey(check.agentId, sender.email);
    seen.add(key);
    // Name, address, count and date. No subject and no text is ever kept for mail that is on no card.
    const fields = {
      name: cleanPerson(sender.name),
      message_count: sender.count,
      last_sent_at: sender.lastSentAt.toISOString(),
      suggested_project_id: sender.projects.length === 1 ? sender.projects[0] : null,
    };
    const added = await db().from("mail_senders").insert({ agent_id: check.agentId, sender_key: key, state: "suggested", email: sender.email, ...fields });
    if (!added.error) {
      check.fresh.add(key);
      continue;
    }
    // 23505: the sender is on the list already, or was marked as not a client a moment ago.
    if (added.error.code !== "23505") throw new StepError("list a sender", added.error);
    const kept = await db().from("mail_senders").update(fields).eq("agent_id", check.agentId).eq("sender_key", key).eq("state", "suggested");
    if (kept.error) throw new StepError("update a sender", kept.error);
  }
  if (!fullLook) return;

  // The list always shows what the last full look found.
  const listed = await db().from("mail_senders").select("sender_key").eq("agent_id", check.agentId).eq("state", "suggested").limit(1000);
  if (listed.error) throw new StepError("read the waiting senders", listed.error);
  const gone = ((listed.data ?? []) as { sender_key: string }[]).map((row) => row.sender_key).filter((key) => !seen.has(key));
  for (const chunk of chunks(gone, 50)) {
    const res = await db().from("mail_senders").delete().eq("agent_id", check.agentId).eq("state", "suggested").in("sender_key", chunk);
    if (res.error) throw new StepError("clear old senders", res.error);
    for (const key of chunk) check.fresh.delete(key);
  }
}

/** Removes the ledger rows of a batch that did not become a conversation. Best effort: stale claims are tidied later anyway. */
async function dropClaims(agentId: string, eventId: string, filingOnly: boolean): Promise<void> {
  try {
    const all = db().from("mail_messages").delete().eq("agent_id", agentId).eq("batch_id", eventId);
    await (filingOnly ? all.eq("state", "filing") : all);
  } catch {
    // Nothing more can be done here.
  }
}

/**
 * Files one batch as one conversation and reads it once. The order of the writes is the design:
 * the claim comes first, so two checks can never file the same message, and the conversation is created
 * only when its read is about to start, so it never waits behind another one.
 */
async function fileBatch(kit: ServerKit, run: Run, batch: Batch, earlier: MailMessage[]): Promise<"nothing" | "read" | "failed"> {
  const { check } = run;
  const agentId = check.agentId;
  // Chosen before anything is written, and stored with every claim, so a check that dies halfway can be tidied up.
  const eventId = randomUUID();

  const claimed: MailMessage[] = [];
  const taken: MailMessage[] = [];
  for (const message of batch.messages) {
    // One insert per message, so the answer for each is unambiguous.
    const claim = await db().from("mail_messages").insert({
      agent_id: agentId,
      message_id: message.id,
      thread_id: batch.threadId,
      state: "filing",
      project_id: batch.projectId,
      batch_id: eventId,
      sent_at: message.sentAt.toISOString(),
      claimed_at: new Date().toISOString(),
    });
    if (!claim.error) {
      claimed.push(message);
    } else if (claim.error.code === "23505") {
      // Another check has the message, or it is filed already.
      taken.push(message);
    } else {
      await dropClaims(agentId, eventId, true);
      throw new StepError("claim a message", claim.error);
    }
  }
  if (claimed.length === 0) return "nothing";

  // A message somebody else holds is only looked at to drop what the claimed ones repeat from it.
  const lines = mailLines(claimed, [...earlier, ...taken], run.book, run.user.timezone);
  if (lines.length === 0) {
    // Only quoted text. No conversation and no paid read, and the messages are never read again.
    const empty = await db().from("mail_messages").update({ state: "empty", batch_id: null }).eq("agent_id", agentId).eq("batch_id", eventId).eq("state", "filing");
    if (empty.error) {
      await dropClaims(agentId, eventId, true);
      throw new StepError("mark empty messages", empty.error);
    }
    return "nothing";
  }

  const first = claimed[0];
  const newest = claimed[claimed.length - 1];
  const clientName = run.index.projects.get(batch.projectId)?.clientName ?? "the client";
  const fallback = isFromUser(first, run.mailbox.address) ? `Email to ${clientName}` : `Email from ${partyLabel(first.from, first, run.book)}`;
  try {
    const made = await db().from("events").insert({
      id: eventId,
      project_id: batch.projectId,
      agent_id: agentId,
      title: mailTitle(first.subject, fallback),
      event_type: "email",
      source: "email",
      // How Verify and the user's timeline say the mail is simulated.
      source_name: run.mailbox.provider === "practice" ? "Practice mailbox" : null,
      occurred_at: newest.sentAt.toISOString(),
      // Never "processing": a conversation in that state with no recording is failed after five minutes.
      status: "extracting",
      due_at: nextBusinessDayNine(new Date(), run.user.timezone).toISOString(),
      // The system filed it. raw_text stays empty on purpose, so a retry reads the lines and never parses mail as a transcript.
      created_by: null,
    });
    if (made.error) throw new StepError("create a conversation", made.error);
    await kit.insertLines(eventId, lines);
    const filed = await db().from("mail_messages").update({ state: "filed", event_id: eventId }).eq("agent_id", agentId).eq("batch_id", eventId).eq("state", "filing").select("id");
    if (filed.error || ((filed.data ?? []) as unknown[]).length === 0) throw new StepError("mark messages filed", filed.error);
  } catch (err) {
    // The next check starts clean: no conversation (its lines go with it) and no claim.
    try {
      await db().from("events").delete().eq("id", eventId);
    } catch {
      // The stale claims lead the next check to whatever is left.
    }
    await dropClaims(agentId, eventId, false);
    throw err;
  }

  check.filed += claimed.length;
  check.conversations += 1;
  // Counts and ids only. No address and no subject goes into the audit log.
  await kit.audit(null, "mail.file", "event", eventId, { messages: claimed.length }).catch(() => undefined);

  // The one paid read of these messages. While it runs, the status clock is kept fresh, so an open queue
  // or project page does not take the conversation for stuck after four minutes and pay for a second read.
  // If this process dies the heartbeat stops with it, and that same rule reads the lines once.
  let failed = false;
  const beat = setInterval(() => {
    void db()
      .from("events")
      .update({ status_changed_at: new Date().toISOString() })
      .eq("id", eventId)
      .eq("status", "extracting")
      .then(
        () => {},
        () => {},
      );
  }, 60000);
  try {
    await kit.runExtraction(eventId);
  } catch (err) {
    // The conversation shows as failed with Retry, which reads the lines that are already there.
    // The ledger rows stay filed, so the mail is not collected again.
    await kit.failEvent(eventId, err).catch(() => {});
    failed = true;
  } finally {
    clearInterval(beat);
  }
  return failed ? "failed" : "read";
}

/** The addresses on a user's cards, oldest first, so the first card that held an address keeps it. */
async function emailContacts(agentId: string): Promise<ContactRow[]> {
  const res = await db().from("client_contacts").select("project_id,value,person").eq("agent_id", agentId).eq("kind", "email").order("created_at");
  if (res.error) throw new StepError("read the contacts", res.error);
  return (res.data ?? []) as ContactRow[];
}

/** The cards ready for matching, and the names their addresses are shown under. */
function cardBook(cards: CardRow[], contacts: ContactRow[], mailbox: MailboxRow, user: UserRow): { index: CardIndex; book: LabelBook } {
  // The user's own addresses never match a card, or the whole mailbox would.
  const index = buildCardIndex(cards, contacts, [mailbox.address, normalizeEmail(user.email)]);
  return { index, book: buildLabelBook(index, user.name, mailbox.address) };
}

/** Reads the headers of threads, never their text. cut is true when the deadline ended the reading. */
async function readHeaders(client: McpClient, ids: string[], check: Check): Promise<{ threads: { id: string; messages: MailMessage[] }[]; cut: boolean }> {
  const threads: { id: string; messages: MailMessage[] }[] = [];
  for (const id of ids) {
    if (Date.now() > check.deadlineAt) return { threads, cut: true };
    const messages = await getThread(client, id, "METADATA_ONLY");
    // A thread the mail server could not give is skipped. One unreadable thread must not end the check.
    if (messages) threads.push({ id, messages: messages.filter(usable) });
  }
  return { threads, cut: false };
}

/** The candidates as batches: one per card and thread, oldest mail first, long ones split. */
function groupCandidates(candidates: Candidate[]): Candidate[][] {
  const byKey = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const key = `${candidate.projectId} ${candidate.threadId}`;
    byKey.set(key, [...(byKey.get(key) ?? []), candidate]);
  }
  const oldestFirst = (a: Candidate, b: Candidate) => a.sentAt.getTime() - b.sentAt.getTime() || a.messageId.localeCompare(b.messageId);
  const groups: Candidate[][] = [];
  for (const list of byKey.values()) groups.push(...chunks([...list].sort(oldestFirst), MAIL.MAX_MESSAGES_PER_CONVERSATION));
  // Oldest first, and strictly one at a time, so the second conversation of a card sees the notes of the first.
  return groups.sort((a, b) => oldestFirst(a[0], b[0]));
}

/**
 * Files the groups in order. off is true when the mailbox was disconnected meanwhile. changed is true when mail
 * was left unfiled because its address is no longer on the card the pass had matched it to.
 */
async function fileGroups(kit: ServerKit, run: Run, groups: Candidate[][]): Promise<{ off: boolean; changed: boolean }> {
  const { check } = run;
  let changed = false;
  // The text of a thread, kept only while one of its groups is still waiting.
  const texts = new Map<string, MailMessage[] | null>();
  const waiting = new Map<string, number>();
  for (const group of groups) waiting.set(group[0].threadId, (waiting.get(group[0].threadId) ?? 0) + 1);

  for (const group of groups) {
    const { threadId, projectId } = group[0];
    // What does not fit stays unclaimed, not half filed, and is found again by the next check.
    if (Date.now() > check.deadlineAt || check.conversations >= MAIL.MAX_CONVERSATIONS_PER_CHECK) {
      check.complete = false;
      return { off: false, changed };
    }
    if (check.failedReads >= 2) {
      check.complete = false;
      throw new ReadsFailed();
    }
    if (!(await mailboxOn(check.agentId))) {
      check.complete = false;
      return { off: true, changed };
    }
    const left = (waiting.get(threadId) ?? 1) - 1;
    waiting.set(threadId, left);

    // A paid read takes a while, and a person may take an address off a card or move it to another one meanwhile.
    // So the addresses are read again next to every filing, and mail is only ever filed on the card that holds its address now.
    const fresh = cardBook(run.cards, await emailContacts(check.agentId), run.mailbox, run.user);
    run.index = fresh.index;
    run.book = fresh.book;
    const still = group.filter((candidate) => matchByAddress(candidate.header, run.index) === projectId);
    // What no longer belongs here stays unclaimed. The check looks once more and files it where it belongs now.
    if (still.length < group.length) changed = true;
    if (still.length === 0) {
      if (left === 0) texts.delete(threadId);
      continue;
    }

    // The first and only time message text is downloaded, and only for a thread that has something to file.
    let full = texts.get(threadId);
    if (full === undefined) {
      const read = await getThread(run.client, threadId, "PLAIN_TEXT");
      full = read ? read.filter(usable) : null;
      texts.set(threadId, full);
    }
    if (left === 0) texts.delete(threadId);
    if (!full) {
      check.complete = false;
      continue;
    }

    const wanted = new Set(still.map((candidate) => candidate.messageId));
    // Matched again on the full read, so a message is filed on what the mail server says now.
    const messages = full.filter((message) => wanted.has(message.id) && matchByAddress(message, run.index) === projectId);
    if (messages.length === 0) continue;
    const newest = messages[messages.length - 1].sentAt.getTime();
    // Text of the other messages is used only to drop paragraphs the batch repeats, and is not kept.
    const earlier = full.filter((message) => !wanted.has(message.id) && message.sentAt.getTime() <= newest);
    const outcome = await fileBatch(kit, run, { projectId, threadId, messages }, earlier);
    if (outcome === "failed") check.failedReads += 1;
    else if (outcome === "read") check.failedReads = 0;
  }
  // A disconnect during the last read is noticed here, so the result never counts senders that Disconnect removed.
  const off = groups.length > 0 && !(await mailboxOn(check.agentId));
  return { off, changed };
}

/**
 * One pass of a check. stopped is true when the mailbox is off or gone. token is what recheck_token held when the
 * pass began. changed is true when an address left its card while the pass was filing, and mail was left for another pass.
 */
async function runPass(kit: ServerKit, check: Check): Promise<{ stopped: boolean; token: string | null; changed: boolean }> {
  const passStart = new Date();
  const agentId = check.agentId;

  // Read before the cards are loaded: a sender added after this read changes the token and causes one more pass.
  const box = await db().from("mailboxes").select("agent_id,provider,address,status,connected_at,recheck_token").eq("agent_id", agentId).maybeSingle();
  if (box.error) throw new StepError("read the mailbox", box.error);
  const mailbox = box.data as MailboxRow | null;
  if (!mailbox || mailbox.status !== "on") return { stopped: true, token: null, changed: false };
  const token = mailbox.recheck_token ?? null;

  const person = await db().from("profiles").select("id,name,email,timezone").eq("id", agentId).maybeSingle();
  if (person.error || !person.data) throw new StepError("read the user", person.error);
  const user = person.data as UserRow;

  await tidyClaims(agentId, passStart);

  const [open, contacts] = await Promise.all([db().from("projects").select("id,client_name").eq("agent_id", agentId).is("archived_at", null), emailContacts(agentId)]);
  if (open.error) throw new StepError("read the cards", open.error);
  const cards = (open.data ?? []) as CardRow[];
  const { index, book } = cardBook(cards, contacts, mailbox, user);

  await tidySenders(check, index);
  const dismissed = await dismissedKeys(agentId);

  // A fresh sign in for every pass. Nothing about it is stored.
  const client = createMcpClient(mailEndpoint(mailbox, user));
  const run: Run = { check, mailbox, user, cards, index, book, client };
  const after = windowStart(mailbox.connected_at, passStart);

  // False once a search was cut, a cap was reached or the deadline passed: the waiting list is then left as it is.
  let fullLook = true;
  const search = async (queries: string[]): Promise<string[][]> => {
    const lists: string[][] = [];
    for (const query of queries) {
      if (Date.now() > check.deadlineAt) {
        fullLook = false;
        break;
      }
      const found = await searchThreadIds(client, query);
      if (found.cut) fullLook = false;
      lists.push(found.ids);
    }
    return lists;
  };
  // A search is built only from a list that holds something. An empty one would ask for nothing and is refused on purpose.
  const queriesFor = (items: string[], size: number, build: (chunk: string[], after: Date) => string) =>
    chunks(items, size)
      .map((chunk) => build(chunk, after))
      .filter((query) => !query.startsWith("{}"));

  // Threads that involve an address on a card. Ids and address fields only.
  const addressLists = await search(queriesFor([...index.byEmail.keys()], MAIL.ADDRESSES_PER_QUERY, addressQuery));
  const addressIds = takeTurns(addressLists, MAIL.MAX_THREADS_PER_CHECK, new Set());
  if (addressIds.left) fullLook = false;

  // One look for senders whose display name matches a client. These threads are only ever counted.
  const names = [...new Map(index.names.map((entry) => [entry.name.toLowerCase(), entry.name])).values()];
  const nameLists = await search(queriesFor(names, MAIL.NAMES_PER_QUERY, nameQuery));
  const nameIds = takeTurns(nameLists, MAIL.MAX_NAME_THREADS, new Set(addressLists.flat()));
  if (nameIds.left) fullLook = false;

  const addressThreads = await readHeaders(client, addressIds.ids, check);
  const nameThreads = addressThreads.cut ? { threads: [], cut: true } : await readHeaders(client, nameIds.ids, check);
  if (addressThreads.cut || nameThreads.cut) fullLook = false;
  if (!fullLook) check.complete = false;

  const seenIds = [...addressThreads.threads, ...nameThreads.threads].flatMap((thread) => thread.messages.map((message) => message.id));
  const known = await ledgerIds(agentId, [...new Set(seenIds)]);

  const candidates: Candidate[] = [];
  const tally = new Map<string, Waiting>();
  const count = (message: MailMessage) => {
    const projects = suggestFor(message, index);
    if (projects.length === 0 || dismissed.has(senderKey(agentId, message.from.email))) return;
    const sender = tally.get(message.from.email);
    if (!sender) {
      tally.set(message.from.email, { email: message.from.email, name: message.from.name, count: 1, lastSentAt: message.sentAt, projects });
      return;
    }
    sender.count += 1;
    if (message.sentAt.getTime() > sender.lastSentAt.getTime()) {
      sender.lastSentAt = message.sentAt;
      sender.name = message.from.name;
      sender.projects = projects;
    }
  };
  for (const thread of addressThreads.threads) {
    for (const message of thread.messages) {
      const projectId = matchByAddress(message, index);
      // A second person on a client's thread is filed with that client, and is still asked about until somebody answers:
      // only a person puts an address on a card, and without it her next mail alone would not be found.
      if (projectId || !known.has(message.id)) count(message);
      // A row in any state means the message was dealt with, or is being dealt with right now.
      if (projectId && !known.has(message.id)) candidates.push({ threadId: thread.id, projectId, messageId: message.id, sentAt: message.sentAt, header: message });
    }
  }
  for (const thread of nameThreads.threads) {
    for (const message of thread.messages) {
      // Nothing from these threads is kept but the count. No text was ever asked for.
      if (!known.has(message.id) && !matchByAddress(message, index)) count(message);
    }
  }
  await writeTally(check, tally, fullLook);

  // Disconnect turns the mailbox off and then clears the waiting list, once. A pass that was still looking through
  // the mailbox at that moment has just written senders back. So the mailbox is looked at again after the write,
  // never before it: if it is off, the list is cleared here, and if Disconnect comes later, its own clearing does it.
  if (!(await mailboxOn(agentId))) {
    const cleared = await db().from("mail_senders").delete().eq("agent_id", agentId).eq("state", "suggested");
    if (cleared.error) throw new StepError("clear the waiting senders", cleared.error);
    check.complete = false;
    return { stopped: true, token, changed: false };
  }

  const filing = await fileGroups(kit, run, groupCandidates(candidates));
  return { stopped: filing.off, token, changed: filing.changed };
}

/** Daily job: every connected mailbox, least recently checked first, each inside its own slice of the time left. */
export async function syncAllMailboxes(
  kit: ServerKit,
  deadlineAt: number,
): Promise<{ mailboxes: number; filed: number; conversations: number; suggested: number; skipped: number }> {
  const totals = { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 };
  if (!practiceMailAllowed()) return totals;
  let rows: { agent_id: string }[];
  try {
    const res = await db().from("mailboxes").select("agent_id").eq("status", "on").order("last_sync_at", { ascending: true, nullsFirst: true }).limit(50);
    // Before the migration there is no table, and the job behaves as it did.
    if (res.error) return totals;
    rows = (res.data ?? []) as { agent_id: string }[];
  } catch {
    return totals;
  }
  for (let i = 0; i < rows.length; i += 1) {
    const now = Date.now();
    if (deadlineAt - now < MAIL.MIN_PASS_MS) {
      totals.skipped += 1;
      continue;
    }
    // An equal share of what is left, so one busy mailbox cannot use up the day for the others.
    const own = Math.min(deadlineAt, now + Math.max(MAIL.MIN_PASS_MS, (deadlineAt - now) / (rows.length - i)));
    const result = await syncMailbox(kit, rows[i].agent_id, { deadlineAt: own });
    totals.mailboxes += 1;
    totals.filed += result.filed;
    totals.conversations += result.conversations;
    totals.suggested += result.suggested;
  }
  return totals;
}

/** The most senders the list shows at once. The sidebar never counts more. */
const SENDERS_SHOWN = 50;

/** The open cards that have an address, and the addresses on them. A contact of an archived card matches nothing and counts for nothing. */
function onOpenCards(cards: { id: string }[], contacts: { project_id: string; value: string }[]): { open: Set<string>; withEmail: Set<string>; onCard: Set<string> } {
  const open = new Set(cards.map((card) => card.id));
  const withEmail = new Set<string>();
  const onCard = new Set<string>();
  for (const contact of contacts) {
    if (!open.has(contact.project_id)) continue;
    withEmail.add(contact.project_id);
    onCard.add(contact.value);
  }
  return { open, withEmail, onCard };
}

/**
 * The senders a person still has to decide about. The list and the sidebar count both come from here, so they cannot differ.
 * A sender whose address was put on a card a moment ago no longer waits, even before the next check tidies the row.
 */
function stillWaiting<T extends { email: string | null }>(rows: T[], onCard: Set<string>): (T & { email: string })[] {
  return rows.filter((row): row is T & { email: string } => Boolean(row.email) && !onCard.has(row.email as string));
}

function checkResult(raw: unknown): MailCheckResult | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { filed, conversations, suggested, complete } = raw as Record<string, unknown>;
  if (typeof filed !== "number" || typeof conversations !== "number" || typeof suggested !== "number" || typeof complete !== "boolean") return null;
  return { filed, conversations, suggested, complete };
}

/** What the page of email and uploads shows. available is false when the tables are missing, and where practice mail is off. Never throws. */
export async function mailStatus(agentId: string): Promise<MailStatus> {
  const unavailable: MailStatus = { available: false, mailbox: null, senders: [], projects_with_email: 0, projects_total: 0 };
  if (!practiceMailAllowed()) return unavailable;
  try {
    const [box, waiting, cards, contacts] = await Promise.all([
      db().from("mailboxes").select("address,status,connected_at,sync_started_at,last_sync_at,last_result,last_error").eq("agent_id", agentId).maybeSingle(),
      db().from("mail_senders").select("email,name,message_count,last_sent_at,suggested_project_id").eq("agent_id", agentId).eq("state", "suggested").limit(1000),
      db().from("projects").select("id").eq("agent_id", agentId).is("archived_at", null),
      db().from("client_contacts").select("project_id,value").eq("agent_id", agentId).eq("kind", "email"),
    ]);
    if (box.error || waiting.error || cards.error || contacts.error) return unavailable;

    const { open, withEmail, onCard } = onOpenCards((cards.data ?? []) as { id: string }[], (contacts.data ?? []) as { project_id: string; value: string }[]);

    const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);
    const rows = (waiting.data ?? []) as { email: string | null; name: string | null; message_count: number | null; last_sent_at: string | null; suggested_project_id: string | null }[];
    const senders: MailSender[] = stillWaiting(rows, onCard)
      .map((row) => ({
        email: row.email,
        name: row.name ?? "",
        message_count: row.message_count ?? 0,
        last_sent_at: row.last_sent_at,
        suggested_project_id: row.suggested_project_id && open.has(row.suggested_project_id) ? row.suggested_project_id : null,
      }))
      .sort((a, b) => time(b.last_sent_at) - time(a.last_sent_at) || a.email.localeCompare(b.email))
      .slice(0, SENDERS_SHOWN);

    const row = box.data as {
      address: string;
      status: string;
      connected_at: string;
      sync_started_at: string | null;
      last_sync_at: string | null;
      last_result: unknown;
      last_error: string | null;
    } | null;
    const now = Date.now();
    const again = row?.last_sync_at ? time(row.last_sync_at) + MAIL.CHECK_COOLDOWN_MS : 0;
    return {
      available: true,
      mailbox: row
        ? {
            provider: "practice",
            address: row.address,
            status: row.status === "on" ? "on" : "off",
            connected_at: row.connected_at,
            last_sync_at: row.last_sync_at,
            // A check that started longer ago than the lock lasts is dead, not running.
            syncing: Boolean(row.sync_started_at) && now - time(row.sync_started_at) < MAIL.SYNC_LOCK_MS,
            // A row from before these sentences still holds another one.
            last_error: row.last_error && row.last_error !== NOT_SET_UP ? NOT_CHECKED : row.last_error,
            last_result: checkResult(row.last_result),
            check_again_at: again > now ? new Date(again).toISOString() : null,
          }
        : null,
      senders,
      projects_with_email: withEmail.size,
      projects_total: open.size,
    };
  } catch {
    return unavailable;
  }
}

/**
 * Senders waiting for a client, for the sidebar: as many as the list of mailStatus shows, by the same rule.
 * 0 when a table is missing. One read while nobody waits, three when somebody does.
 */
export async function pendingSenderCount(agentId: string): Promise<number> {
  if (!practiceMailAllowed()) return 0;
  try {
    const waiting = await db().from("mail_senders").select("email").eq("agent_id", agentId).eq("state", "suggested").limit(1000);
    if (waiting.error) return 0;
    const rows = (waiting.data ?? []) as { email: string | null }[];
    if (rows.length === 0) return 0;
    const [cards, contacts] = await Promise.all([
      db().from("projects").select("id").eq("agent_id", agentId).is("archived_at", null),
      db().from("client_contacts").select("project_id,value").eq("agent_id", agentId).eq("kind", "email"),
    ]);
    // The list shows nobody when it cannot read these, so nobody is counted.
    if (cards.error || contacts.error) return 0;
    const { onCard } = onOpenCards((cards.data ?? []) as { id: string }[], (contacts.data ?? []) as { project_id: string; value: string }[]);
    return Math.min(stillWaiting(rows, onCard).length, SENDERS_SHOWN);
  } catch {
    return 0;
  }
}
