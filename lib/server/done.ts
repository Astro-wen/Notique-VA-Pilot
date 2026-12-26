/** What was finished since a day: the tickets that were delivered and the conversations that were verified, newest first. */
import { clientOf } from "@/lib/ownCard";
import { firstName } from "@/lib/client/who";
import type { AmountPart } from "@/lib/client/amounts";
import { SEVERAL } from "@/lib/several";
import type { DoneItem, Task, WorkTarget } from "@/lib/types";
import { everyOf, inParts, logRows } from "./needed";
import { db } from "./supabase";

type Fail = (error: unknown) => Error;
type Card = { client_name: string; is_own?: boolean };

/** One thing that was finished, with who did it. */
export interface Finished {
  id: string;
  kind: "ticket" | "conversation";
  agent_id: string;
  client: string;
  title: string;
  at: string;
  actor_id: string | null;
  /** The first name of that person. */
  by: string | null;
  open: WorkTarget;
}

/** The tickets of these Users that are delivered now and were delivered since then, each once, with who delivered it last. */
export async function deliveredSince(userIds: string[], since: string, fail: Fail): Promise<Finished[]> {
  if (userIds.length === 0) return [];
  const tasks = await everyOf<{ id: string; agent_id: string; project_id: string; title: string; delivered_at: string; projects: Card | Card[] | null }>(userIds, (part) => db().from("tasks").select("id,agent_id,project_id,title,delivered_at,projects(client_name,is_own)").in("agent_id", part).eq("status", "delivered").gte("delivered_at", since).order("delivered_at", { ascending: false }).order("id"), fail);
  const acts = await logRows(["task.deliver"], tasks.map((t) => t.id), fail);
  const who = new Map(acts.map((a) => [a.object_id, a.actor_id]));
  return withNames(
    tasks.map((t) => ({ id: t.id, kind: "ticket", agent_id: t.agent_id, client: clientOf(Array.isArray(t.projects) ? t.projects[0] : t.projects), title: t.title, at: t.delivered_at, actor_id: who.get(t.id) ?? null, open: { to: "ticket", project_id: t.project_id, task_id: t.id } })),
    fail,
  );
}

/** The conversations of these Users that are verified now and were submitted since then. One that was opened again is not in it. */
async function verifiedSince(userIds: string[], since: string, fail: Fail): Promise<Finished[]> {
  const events = await everyOf<{ id: string; agent_id: string; title: string | null; submitted_at: string; submitted_by: string | null; projects: Card | Card[] | null }>(userIds, (part) => db().from("events").select("id,agent_id,title,submitted_at,submitted_by,projects(client_name,is_own)").in("agent_id", part).eq("status", "submitted").gte("submitted_at", since).order("submitted_at", { ascending: false }).order("id"), fail);
  return withNames(
    events.map((e) => ({ id: e.id, kind: "conversation", agent_id: e.agent_id, client: clientOf(Array.isArray(e.projects) ? e.projects[0] : e.projects), title: e.title || "Conversation", at: e.submitted_at, actor_id: e.submitted_by, open: { to: "conversation", event_id: e.id } })),
    fail,
  );
}

async function withNames(done: Omit<Finished, "by">[], fail: Fail): Promise<Finished[]> {
  const people = await inParts([...new Set(done.flatMap((d) => d.actor_id ?? []))], 100, async (ids) => {
    const res = await db().from("profiles").select("id,name").in("id", ids);
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as { id: string; name: string }[];
  });
  const names = new Map(people.map((p) => [p.id, firstName(p.name)]));
  return done.map((d) => ({ ...d, by: names.get(d.actor_id ?? "") ?? null }));
}

/** The finished tickets among these that carry no file: notes about several clients, and an answer on what is about no client (ownIds: those cards). */
export async function withoutFile(tasks: Pick<Task, "id" | "status" | "project_id" | "requested_via">[], ownIds: string[], fail: Fail): Promise<Set<string>> {
  const may = tasks.filter((t) => t.status === "delivered" && (t.requested_via === SEVERAL || ownIds.includes(t.project_id))).map((t) => t.id);
  const files = await inParts(may, 100, async (ids) => {
    const res = await db().from("files").select("task_id").in("task_id", ids).eq("kind", "deliverable");
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as { task_id: string }[];
  });
  const has = new Set(files.map((f) => f.task_id));
  return new Set(may.filter((id) => !has.has(id)));
}

/** Both kinds together, as Today lists them for this viewer. */
export async function doneSince(users: { id: string; name: string }[], since: string, viewerId: string, struck: (tickets: { id: string; title: string }[]) => Promise<Map<string, AmountPart[]>>, fail: Fail): Promise<DoneItem[]> {
  if (users.length === 0) return [];
  const ids = users.map((u) => u.id);
  const [tickets, conversations] = await Promise.all([deliveredSince(ids, since, fail), verifiedSince(ids, since, fail)]);
  const titles = await struck(tickets);
  const names = new Map(users.map((u) => [u.id, u.name]));
  return [...tickets, ...conversations]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((d) => ({ key: `${d.kind}:${d.id}`, title: d.title, ...(titles.has(d.id) ? { title_parts: titles.get(d.id) } : {}), user_id: d.agent_id, user_name: names.get(d.agent_id) ?? "", client: d.client, at: d.at, by: d.actor_id === viewerId ? null : d.by, open: d.open }));
}
