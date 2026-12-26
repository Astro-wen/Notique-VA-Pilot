/** The Users who were taken from a VA, from the log of assignments. */
import { firstName } from "@/lib/client/who";
import { openOnly } from "./closed";
import { inParts } from "./needed";
import { db } from "./supabase";

/** After this many days it is no news to anybody, also on another computer. */
const DAYS = 14;

/** has: the Users this VA has now. A User whose account was closed is not named: nothing of theirs may be left. */
export async function lostUsers(vaId: string, has: string[], fail: (error: unknown) => Error, now = Date.now()): Promise<{ lost?: { id: string; name: string; at: string }[]; had_users: boolean }> {
  const res = await db().from("audit_log").select("action,detail,at").eq("object_id", vaId).in("action", ["assignment.add", "assignment.remove"]).order("at", { ascending: false }).limit(1000);
  if (res.error) throw fail(res.error);
  const acts = (res.data ?? []) as { action: string; detail: { agent_id?: string } | null; at: string }[];
  const last = new Map<string, { action: string; at: string }>();
  for (const a of acts) if (a.detail?.agent_id && !last.has(a.detail.agent_id)) last.set(a.detail.agent_id, a);
  const gone = [...last].filter(([id, a]) => a.action === "assignment.remove" && !has.includes(id) && now - Date.parse(a.at) < DAYS * 86400000);
  const people = await inParts(gone.map(([id]) => id), 100, async (part) => {
    const read = await openOnly(db().from("profiles").select("id,name").in("id", part));
    if (read.error) throw fail(read.error);
    return (read.data ?? []) as { id: string; name: string }[];
  });
  const lost = people.map((p) => ({ id: p.id, name: firstName(p.name) ?? p.name, at: last.get(p.id)?.at as string }));
  return { ...(lost.length ? { lost } : {}), had_users: has.length > 0 || acts.length > 0 };
}
