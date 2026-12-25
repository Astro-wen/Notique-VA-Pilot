/**
 * What the VA team can do with a user's mailbox: see it, connect it, disconnect it, check it now,
 * and decide about a sender whose name matches a client. Nobody ever types a mail server address here.
 */
import { randomUUID } from "node:crypto";
import type { Profile } from "@/lib/types";
import { addContact } from "../contacts";
import type { KitHandler, ServerKit } from "../kit";
import type { Ctx } from "../rpc";
import { NOT_SET_UP, logDetail } from "../log";
import { db } from "../supabase";
import { MAIL, normalizeEmail, senderKey } from "./model";
import { PRACTICE_MAIL_OFF, practiceMailAllowed } from "./practice/allowed";
import { mailStatus, syncMailbox, takeMailLock } from "./sync";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How long after the request began a check may still start a paid read. The work runs after the answer is sent,
 * inside the 300 seconds the request may live, so at least 110 seconds are left for the last read.
 */
const CHECK_BUDGET_MS = 190000;

/** mailStatus, connectMailbox, disconnectMailbox, checkMail, resolveMailSender. */
export function mailHandlers(kit: ServerKit): Record<string, KitHandler> {
  function userId(v: unknown): string {
    if (typeof v !== "string" || !UUID.test(v.trim())) throw new kit.RpcError("User not found.", 404);
    return v.trim();
  }

  /** Staff only, and only for a user this person serves. */
  async function staffFor(ctx: Ctx, args: Record<string, unknown>): Promise<{ p: Profile; agentId: string }> {
    const p = kit.staff(ctx);
    const agentId = userId(args.agent_id);
    await kit.assertAgentAccess(p, agentId);
    return { p, agentId };
  }

  /** On the live site there is no practice mail, so nothing about it can be started there. */
  function assertPractice(): void {
    if (!practiceMailAllowed()) throw new kit.RpcError(PRACTICE_MAIL_OFF, 403);
  }

  /** The mail tables could not be read, which is what a missing migration looks like. */
  function notSetUp(): Error {
    logDetail("mail", "the mail tables could not be read. Is the client contacts and email migration applied?");
    return new kit.RpcError(NOT_SET_UP, 503);
  }

  function mailboxNotSaved(): Error {
    return new kit.RpcError("That was not saved. Try again.", 500);
  }

  function senderNotSaved(): Error {
    return new kit.RpcError("That was not saved. Try again.", 500);
  }

  function senderGone(): Error {
    return new kit.RpcError("This sender is no longer waiting.", 404);
  }

  /** Runs a check after the answer is sent. The caller holds the lock already. */
  function checkLater(agentId: string, deadlineAt: number, startDelayMs?: number): void {
    kit.background(() => syncMailbox(kit, agentId, { deadlineAt, lockHeld: true, startDelayMs }).then(() => undefined));
  }

  return {
    async mailStatus(ctx, args) {
      const { agentId } = await staffFor(ctx, args);
      return mailStatus(agentId);
    },

    async connectMailbox(ctx, args) {
      const deadlineAt = Date.now() + CHECK_BUDGET_MS;
      const { p, agentId } = await staffFor(ctx, args);
      assertPractice();
      if (args.provider !== undefined && args.provider !== null && args.provider !== "practice") {
        throw new kit.RpcError("This mailbox cannot be connected yet.", 400);
      }

      // One small read of each new table. A read that asks for a count only would not report a missing table.
      const tables = await Promise.all([
        db().from("mailboxes").select("agent_id,status").eq("agent_id", agentId).maybeSingle(),
        db().from("mail_messages").select("id").limit(1),
        db().from("mail_senders").select("sender_key").limit(1),
        db().from("client_contacts").select("id").limit(1),
      ]);
      if (tables.some((res) => res.error)) throw notSetUp();
      const row = tables[0].data as { agent_id: string; status: string } | null;

      const found = await db().from("profiles").select("id,role,email").eq("id", agentId).maybeSingle();
      if (found.error) throw mailboxNotSaved();
      const target = found.data as { id: string; role: string; email: string | null } | null;
      if (!target) throw new kit.RpcError("User not found.", 404);
      if (target.role !== "agent") throw new kit.RpcError("Only a User can have a mailbox.", 400);
      const address = normalizeEmail(target.email);
      if (!address) throw new kit.RpcError("Add an email address for this User first.", 400);

      if (!row) {
        const added = await db().from("mailboxes").insert({ agent_id: agentId, provider: "practice", address, status: "on", connected_by: p.id });
        // 23505: someone connected it a moment ago. That is the same outcome.
        if (added.error && added.error.code !== "23505") throw mailboxNotSaved();
      } else if (row.status !== "on") {
        // connected_at is kept on purpose: the story goes on where it was, and no message is filed twice.
        const on = await db().from("mailboxes").update({ status: "on", address, updated_at: new Date().toISOString() }).eq("agent_id", agentId);
        if (on.error) throw mailboxNotSaved();
      }
      await kit.audit(p, "mailbox.connect", "profile", agentId, { provider: "practice" });

      if (await takeMailLock(agentId)) checkLater(agentId, deadlineAt);
      return mailStatus(agentId);
    },

    async disconnectMailbox(ctx, args) {
      const { p, agentId } = await staffFor(ctx, args);
      const found = await db().from("mailboxes").select("agent_id").eq("agent_id", agentId).maybeSingle();
      if (found.error) throw notSetUp();
      if (!found.data) throw new kit.RpcError("No mailbox is connected.", 400);

      // The row, its connect date, the ledger and every filed conversation stay. A running check stops before its next conversation.
      const off = await db().from("mailboxes").update({ status: "off", updated_at: new Date().toISOString() }).eq("agent_id", agentId);
      if (off.error) throw mailboxNotSaved();
      // No name or address of someone who is not a client stays behind. Dismissed senders keep their fingerprint only.
      const cleared = await db().from("mail_senders").delete().eq("agent_id", agentId).eq("state", "suggested");
      if (cleared.error) throw mailboxNotSaved();
      await kit.audit(p, "mailbox.disconnect", "profile", agentId);
      return mailStatus(agentId);
    },

    async checkMail(ctx, args) {
      const { agentId } = await staffFor(ctx, args);
      assertPractice();
      const found = await db().from("mailboxes").select("status,sync_started_at,last_sync_at").eq("agent_id", agentId).maybeSingle();
      if (found.error) throw notSetUp();
      const row = found.data as { status: string; sync_started_at: string | null; last_sync_at: string | null } | null;
      if (!row || row.status !== "on") throw new kit.RpcError("Connect a mailbox first.", 400);

      const now = Date.now();
      const busy = new kit.RpcError("Email is already being checked.", 409);
      if (row.sync_started_at && now - Date.parse(row.sync_started_at) < MAIL.SYNC_LOCK_MS) throw busy;
      if (row.last_sync_at && now - Date.parse(row.last_sync_at) < MAIL.CHECK_COOLDOWN_MS) {
        throw new kit.RpcError("Try again in a minute.", 429);
      }
      // The lock is one atomic update, so two presses at the same moment can never both start a check.
      if (!(await takeMailLock(agentId))) throw busy;
      checkLater(agentId, now + CHECK_BUDGET_MS);
      return mailStatus(agentId);
    },

    async resolveMailSender(ctx, args) {
      const { p, agentId } = await staffFor(ctx, args);
      assertPractice();
      if (args.action !== "add" && args.action !== "dismiss") throw new kit.RpcError("That did not work. Try again.", 400);
      const email = normalizeEmail(args.email);
      const key = email ? senderKey(agentId, email) : null;

      // The first read of a new table. An error here means the migration has not been applied.
      const found = await db().from("mail_senders").select("sender_key,state,name").eq("agent_id", agentId).eq("sender_key", key ?? "").maybeSingle();
      if (found.error) throw notSetUp();
      const sender = found.data as { sender_key: string; state: string; name: string | null } | null;
      if (!email || !key || !sender || sender.state !== "suggested") throw senderGone();

      if (args.action === "dismiss") {
        // Only the fingerprint remains, so the sender is never offered again and nothing about them is kept.
        const dismissed = await db()
          .from("mail_senders")
          .update({ state: "dismissed", email: null, name: null, suggested_project_id: null, last_sent_at: null, message_count: 0, decided_by: p.id, decided_at: new Date().toISOString() })
          .eq("agent_id", agentId)
          .eq("sender_key", key)
          .eq("state", "suggested")
          .select("sender_key");
        if (dismissed.error) throw senderNotSaved();
        if (((dismissed.data ?? []) as unknown[]).length === 0) throw senderGone();
        await kit.audit(p, "mail.sender.dismiss", "profile", agentId);
        return mailStatus(agentId);
      }

      if (typeof args.project_id !== "string" || !args.project_id.trim()) throw new kit.RpcError("Choose a client.", 400);
      const project = await kit.loadProject(p, args.project_id);
      if (project.agent_id !== agentId) throw new kit.RpcError("Choose another client.", 400);
      if (project.archived_at) throw new kit.RpcError("Choose another client.", 400);

      // Confirming a sender is nothing more than putting the address on the card.
      // The mail is then filed through the ordinary exact address match, whole threads together.
      await addContact(kit, p, project, { kind: "email", value: email, person: sender.name }, { allowExisting: true });
      const removed = await db().from("mail_senders").delete().eq("agent_id", agentId).eq("sender_key", key).eq("state", "suggested");
      if (removed.error) throw senderNotSaved();
      // This is what tells a running check to look once more.
      const marked = await db().from("mailboxes").update({ recheck_token: randomUUID() }).eq("agent_id", agentId);
      if (marked.error) throw senderNotSaved();
      await kit.audit(p, "mail.sender.add", "project", project.id);

      // Lock taken: no check was running, so one starts, after a short wait in case more senders follow.
      // Lock not taken while the mailbox is on: a check is running and picks the sender up through the token.
      // Mailbox off: the address is saved and nothing else happens.
      if (await takeMailLock(agentId)) checkLater(agentId, Date.now() + CHECK_BUDGET_MS, MAIL.ADD_SETTLE_MS);
      return mailStatus(agentId);
    },
  };
}
