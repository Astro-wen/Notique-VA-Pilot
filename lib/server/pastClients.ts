import type { Project } from "@/lib/types";
import { db } from "./supabase";

/* A client is current or past. A past one keeps everything, and nobody is offered or reminded of it until it comes back. */

type Fail = (error: unknown) => Error;
type Answer = { error: unknown };

const must = async (write: PromiseLike<Answer>, fail: Fail) => {
  const { error } = await write;
  if (error) throw fail(error);
};

/** Moves a client to past clients. Its watches pause and its link stops first, so a write that fails leaves a client that is still current, and the next press does the rest. */
export async function toPast(project: Project, fail: Fail): Promise<void> {
  if (project.archived_at) return;
  const now = new Date().toISOString();
  await must(db().from("watches").update({ status: "paused" }).eq("project_id", project.id).eq("status", "active").select("id"), fail);
  await must(db().from("share_links").update({ revoked_at: now }).eq("project_id", project.id).is("revoked_at", null).select("id"), fail);
  await must(db().from("projects").update({ archived_at: now }).eq("id", project.id).select("id"), fail);
}

/** Brings a past client back, also because something new was added. Its watches stay paused, and a new link is made by hand. */
export async function fromPast(project: Pick<Project, "id" | "archived_at">, fail: Fail): Promise<void> {
  if (project.archived_at) await must(db().from("projects").update({ archived_at: null }).eq("id", project.id).select("id"), fail);
}

/** A name as two of them are compared: capitals and extra spaces do not count. */
const plainName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The client of this User who has this name, a current one before a past one. */
export async function clientNamed(agentId: string, name: string, fail: Fail): Promise<{ id: string; client_name: string } | null> {
  const found = await db().from("projects").select("id,client_name,archived_at").eq("agent_id", agentId).eq("is_own", false).order("created_at", { ascending: false });
  if (found.error) throw fail(found.error);
  const same = ((found.data ?? []) as Pick<Project, "id" | "client_name" | "archived_at">[]).filter((p) => plainName(p.client_name) === plainName(name));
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
