import type { Profile } from "@/lib/types";
import { db } from "./supabase";

/* That a User has another assistant than before, until she has read it. Both rows are kept with her account. */

const CHANGED = "assistant.changed";
const KNOWN = "assistant.known";

const write = async (agentId: string, actor: string | null, action: string, detail: Record<string, string> | null) => {
  const { error } = await db().from("audit_log").insert({ actor_id: actor, action, object_type: "profile", object_id: agentId, detail });
  if (error) throw error;
};

/** An admin gave this User another assistant. */
export const noteAssistant = (agentId: string, va: string, former: string) => write(agentId, null, CHANGED, { va, former });

/** She has read who it is now. */
export async function sawAssistant(agentId: string, fail: (error: unknown) => Error): Promise<void> {
  await write(agentId, agentId, KNOWN, null).catch((error) => {
    throw fail(error);
  });
}

/**
 * Whether this assistant is news to her. A change from before she used Notique is not, and neither is one that was
 * undone before she came back.
 */
export async function newAssistant(user: Pick<Profile, "id" | "onboarded_at">, va: string, fail: (error: unknown) => Error): Promise<boolean> {
  if (!user.onboarded_at) return false;
  const { data, error } = await db().from("audit_log").select("action,detail,at").eq("object_id", user.id).in("action", [CHANGED, KNOWN]).gte("at", new Date(user.onboarded_at).toISOString()).order("at", { ascending: false }).limit(50);
  if (error) throw fail(error);
  const rows = (data ?? []) as { action: string; detail: { va: string; former: string } | null }[];
  const read = rows.findIndex((r) => r.action === KNOWN);
  const unread = read < 0 ? rows : rows.slice(0, read);
  return unread[0]?.detail?.va === va && unread[unread.length - 1].detail?.former !== va;
}
