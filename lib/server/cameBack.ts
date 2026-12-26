/** What is open again after it came once: a User asked for changes on finished work, or it was opened again by hand. */
import { OPEN_WORK } from "@/lib/tickets";
import { BY_HAND, dayKinds, everyOf, inParts, logRows, NEEDED_BY, type TicketDay } from "./needed";
import { REOPENED } from "./opened";
import { db } from "./supabase";
import { localDay, dayOf } from "./worklist";

type Fail = (error: unknown) => Error;

/**
 * The open tickets whose day counts no more: the work came once, and that day has passed since. Nobody is late with the
 * changes until somebody gives a time for them. A day that was set after the delivery counts. Quality review does not
 * ask here: there the first delivery is held against the day.
 */
export async function metDays(tasks: { id: string; agent_id: string; status: string; origin_fact_id: string | null }[], days: Map<string, TicketDay>, fail: Fail, now = new Date()): Promise<Set<string>> {
  // A day is over somewhere up to 14 hours before it is over in London, and "before Sunday" is over when Sunday starts. Most tickets end here, so nothing is read for them.
  const latest = new Date(now.getTime() + 14 * 3600 * 1000).toISOString().slice(0, 10);
  const past = tasks.filter((t) => OPEN_WORK.includes(t.status) && (days.get(t.id)?.day ?? "9999") <= latest);
  if (past.length === 0) return new Set();
  const acts = await logRows(["task.deliver", NEEDED_BY], past.map((t) => t.id), fail);
  // An hour given to the day it already had is no new day.
  const came = past.filter((t) => acts.findLast((a) => a.object_id === t.id && !a.detail?.hour_only)?.action === "task.deliver");
  if (came.length === 0) return new Set();
  const zones = await inParts([...new Set(came.map((t) => t.agent_id))], 100, async (part) => {
    const res = await db().from("profiles").select("id,timezone").in("id", part);
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as { id: string; timezone: string }[];
  });
  const zone = new Map(zones.map((z) => [z.id, z.timezone]));
  const kinds = await dayKinds(came, days, fail);
  return new Set(came.filter((t) => (dayOf(days.get(t.id)?.day) as number) - (kinds.get(t.id)?.day_kind === "before" ? 1 : 0) < localDay(now, zone.get(t.agent_id) ?? "America/Los_Angeles")).map((t) => t.id));
}

/** How often this User asked for changes on finished work since then. */
export async function sentBack(userId: string, since: string, fail: Fail): Promise<number> {
  return (await everyOf<{ id: string }>([userId], (part) => db().from("task_messages").select("id,tasks!inner(agent_id)").in("tasks.agent_id", part).eq("sender_role", "system").like("body", "% asked for changes.").gte("created_at", since).order("id"), fail)).length;
}

/**
 * Since when the ETA of these open tickets counts no more: when their day became what it is, or when they were opened
 * again after that. One nobody can say it of is not in it.
 */
export async function lapsedAt(tasks: { id: string; origin_fact_id: string | null }[], fail: Fail): Promise<Map<string, string>> {
  if (tasks.length === 0) return new Map();
  const [on, notes] = await Promise.all([logRows([NEEDED_BY, "task.follow", REOPENED], tasks.map((t) => t.id), fail), logRows(BY_HAND, tasks.flatMap((t) => t.origin_fact_id ?? []), fail)]);
  const found = new Map<string, string>();
  for (const t of tasks) {
    const last = [on.findLast((r) => r.object_id === t.id && !r.detail?.hour_only)?.at, notes.findLast((r) => r.object_id === t.origin_fact_id)?.at].filter((at): at is string => !!at).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    if (last) found.set(t.id, last);
  }
  return found;
}

/** The lines the product writes when a ticket is opened again. */
const BACK = / (?:asked for changes|reopened this request)\.$/;

/** When these tickets were last opened again. One that never was is not in it. */
export async function backAt(taskIds: string[], fail: Fail): Promise<Map<string, string>> {
  const lines = await everyOf<{ task_id: string; body: string; created_at: string }>(taskIds, (part) => db().from("task_messages").select("task_id,body,created_at").eq("sender_role", "system").in("task_id", part).order("created_at", { ascending: false }).order("id"), fail);
  const found = new Map<string, string>();
  for (const m of lines) if (BACK.test(m.body) && !found.has(m.task_id)) found.set(m.task_id, m.created_at);
  return found;
}
