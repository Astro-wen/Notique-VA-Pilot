import { OWN_CARD } from "@/lib/ownCard";
import type { Project } from "@/lib/types";
import { db } from "./supabase";

type Fail = (error: unknown) => Error;

/** The User's card for requests about no client, made the first time one is sent. Two sent at once find the same one: the index lets only one be made. */
export async function ownCard(agentId: string, by: string, fail: Fail): Promise<Project> {
  const read = async () => {
    const found = await db().from("projects").select("*").eq("agent_id", agentId).eq("is_own", true).maybeSingle();
    if (found.error) throw fail(found.error);
    return found.data as Project | null;
  };
  const known = await read();
  if (known) return known;
  const made = await db().from("projects").insert({ agent_id: agentId, client_name: OWN_CARD, deal_type: "neither", is_own: true, created_by: by }).select("*").single();
  if (!made.error) return made.data as Project;
  const other = made.error.code === "23505" ? await read() : null;
  if (!other) throw fail(made.error);
  return other;
}

/** What an account still holds, before it is deleted or gets another role. The card of her own counts only for the requests on it, never as a client. */
export async function accountHolds(agentId: string, fail: Fail): Promise<{ clients: number; requests: number }> {
  const [cards, work] = await Promise.all([
    db().from("projects").select("id", { count: "exact", head: true }).eq("agent_id", agentId).eq("is_own", false),
    db().from("tasks").select("id", { count: "exact", head: true }).eq("agent_id", agentId),
  ]);
  // A count that could not be read must never be taken for none.
  if (cards.error || work.error || cards.count === null || work.count === null) throw fail(cards.error ?? work.error);
  return { clients: cards.count, requests: work.count };
}
