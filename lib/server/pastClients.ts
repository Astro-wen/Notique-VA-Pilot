import type { Project } from "@/lib/types";
import { db } from "./supabase";

/* A client is current or past. A past one keeps everything, and nobody is offered or reminded of it until it comes back. */

type Fail = (error: unknown) => Error;
type Answer = { error: unknown };

const must = async (write: PromiseLike<Answer>, fail: Fail) => {
  const { error } = await write;
  if (error) throw fail(error);
};

/** Moves a client to past clients, and says which watches it paused. They pause and the link stops first, so a write that fails leaves a client that is still current, and the next press does the rest. */
export async function toPast(project: Project, fail: Fail): Promise<string[]> {
  if (project.archived_at) return [];
  const now = new Date().toISOString();
  const paused = await db().from("watches").update({ status: "paused" }).eq("project_id", project.id).eq("status", "active").select("id");
  if (paused.error) throw fail(paused.error);
  await must(db().from("share_links").update({ revoked_at: now }).eq("project_id", project.id).is("revoked_at", null).select("id"), fail);
  await must(db().from("projects").update({ archived_at: now }).eq("id", project.id).select("id"), fail);
  return ((paused.data ?? []) as { id: string }[]).map((w) => w.id);
}

/** What the log says of a client that became a past one: `paused` are the watches that paused with it. */
export const PAST = "project.past";

/** Brings a past client back, also because something new was added. The watches that paused with it start again, one a person had paused does not. A new link is made by hand. */
export async function fromPast(project: Pick<Project, "id" | "archived_at">, fail: Fail): Promise<void> {
  if (!project.archived_at) return;
  const log = await db().from("audit_log").select("detail").eq("action", PAST).eq("object_id", project.id).order("at", { ascending: false }).limit(1);
  if (log.error) throw fail(log.error);
  const paused = (log.data as { detail: { paused?: string[] } | null }[])[0]?.detail?.paused ?? [];
  if (paused.length) await must(db().from("watches").update({ status: "active" }).eq("project_id", project.id).in("id", paused).eq("status", "paused").select("id"), fail);
  await must(db().from("projects").update({ archived_at: null }).eq("id", project.id).select("id"), fail);
}

/** A name as two of them are compared: capitals, extra spaces, accents and the kind of apostrophe do not count. A phone types O’Hara, a keyboard O'Hara. */
const plainName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u02bb\u02bc]/g, "'").trim().replace(/\s+/g, " ").toLowerCase();

/** The client of this User who has this name, a current one before a past one. */
export async function clientNamed(agentId: string, name: string, fail: Fail, /** This one gets the name, so only another client that is current counts. */ renamed?: string): Promise<{ id: string; client_name: string } | null> {
  const found = await db().from("projects").select("id,client_name,archived_at").eq("agent_id", agentId).eq("is_own", false).order("created_at", { ascending: false });
  if (found.error) throw fail(found.error);
  const same = ((found.data ?? []) as Pick<Project, "id" | "client_name" | "archived_at">[]).filter((p) => plainName(p.client_name) === plainName(name) && (!renamed || (p.id !== renamed && !p.archived_at)));
  const first = same.find((p) => !p.archived_at) ?? same[0];
  return first ? { id: first.id, client_name: first.client_name } : null;
}

/**
 * Whether nothing hangs on this client: no conversation, request, file or contact, and no watch somebody set up. Deleting
 * the card deletes all of that with it, so a count that could not be read counts as something.
 */
export async function hasNothing(projectId: string): Promise<boolean> {
  const count = (table: string) => db().from(table).select("id", { count: "exact", head: true }).eq("project_id", projectId);
  const counts = await Promise.all([...["events", "tasks", "files", "client_contacts"].map(count), count("watches").neq("status", "closed")]);
  return counts.every((c) => !c.error && c.count === 0);
}
