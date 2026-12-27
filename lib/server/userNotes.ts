/**
 * What the VAs write down about a User: how the User likes things, and a word for the next VA. Only staff who serve the
 * User read or change it. It never goes to the User and never to a model, so nothing outside this file reads the table.
 */
import { db } from "./supabase";
import { logDetail } from "./log";
import { UUID, type KitHandler, type ServerKit } from "./kit";
import type { Profile, UserNote } from "@/lib/types";

const MAX = 4000;
/** The column that names who wrote last, for the count of what somebody did. */
export const WROTE_ABOUT: [table: string, column: string] = ["user_notes", "updated_by"];
type Row = { body: string; updated_by: string | null; updated_at: string };

export function userNoteHandlers(kit: ServerKit): Record<string, KitHandler> {
  const failed = (error: unknown, said: string) => {
    logDetail("user note", error);
    return new kit.RpcError(said, 500);
  };

  /** The User's profile, once it is certain that this person may read about the User. */
  async function served(p: Profile, agentId: unknown): Promise<Pick<Profile, "id" | "email">> {
    if (typeof agentId !== "string" || !UUID.test(agentId)) throw new kit.RpcError("User not found.", 404);
    await kit.assertAgentAccess(p, agentId);
    const res = await db().from("profiles").select("id,email").eq("id", agentId).eq("role", "agent").maybeSingle();
    if (res.error) throw failed(res.error, "That did not load. Try again.");
    if (!res.data) throw new kit.RpcError("User not found.", 404);
    return res.data as Pick<Profile, "id" | "email">;
  }

  /** Null while the table is not there yet. */
  async function read(user: Pick<Profile, "id" | "email">): Promise<UserNote | null> {
    const [note, prefs] = await Promise.all([
      db().from("user_notes").select("body,updated_by,updated_at").eq("agent_id", user.id).maybeSingle(),
      db().from("contact_prefs").select("phone").eq("agent_id", user.id).maybeSingle(),
    ]);
    if (note.error?.code === "PGRST205" || note.error?.code === "42P01") return null;
    if (note.error || prefs.error) throw failed(note.error ?? prefs.error, "That did not load. Try again.");
    const row = note.data as Row | null;
    const by = row?.updated_by ? await db().from("profiles").select("name").eq("id", row.updated_by).maybeSingle() : null;
    const name = (by?.data as { name: string } | null | undefined)?.name.trim().split(/\s+/)[0] || null;
    return { email: user.email, phone: (prefs.data as { phone: string | null } | null)?.phone ?? null, body: row?.body ?? "", updated_at: row?.updated_at ?? null, updated_by: name };
  }

  return {
    async userNote(ctx, args) {
      return read(await served(kit.staff(ctx), args.agent_id));
    },

    /** seen: updated_at of the text on the screen, or null. When somebody saved since, nothing is written and the newer text comes back. */
    async saveUserNote(ctx, args): Promise<{ saved: boolean; note: UserNote }> {
      const p = kit.staff(ctx);
      const user = await served(p, args.agent_id);
      const body = typeof args.body === "string" ? args.body.trim() : "";
      if (body.length > MAX) throw new kit.RpcError(`This is too long. Shorten it by ${body.length - MAX} ${body.length - MAX === 1 ? "character" : "characters"}.`);
      const notSaved = "That was not saved. Try again.";
      const seen = typeof args.seen === "string" ? args.seen : null;
      const now = await read(user);
      if (!now) throw new kit.RpcError(notSaved, 503);
      if (body === now.body) return { saved: true, note: now };
      if (now.updated_at !== seen) return { saved: false, note: now };
      const row = { body, updated_by: p.id, updated_at: new Date().toISOString() };
      // Two people may save in the same moment. The first one counts, and the other gets to read it.
      const res = seen ? await db().from("user_notes").update(row).eq("agent_id", user.id).eq("updated_at", seen).select("agent_id") : await db().from("user_notes").insert({ agent_id: user.id, ...row }).select("agent_id");
      const beaten = res.error?.code === "23505" || res.data?.length === 0;
      if (res.error && !beaten) throw failed(res.error, notSaved);
      const note = await read(user);
      if (!note) throw new kit.RpcError(notSaved, 503);
      if (!beaten) await kit.audit(p, "user.note", "profile", user.id);
      return { saved: !beaten, note };
    },
  };
}
