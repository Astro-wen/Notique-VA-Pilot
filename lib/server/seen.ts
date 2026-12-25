import type { Profile } from "@/lib/types";
import { logDetail } from "./log";
import { db } from "./supabase";

const HOUR = 3600 * 1000;

type Seen = Profile & { last_seen_at?: string | null };

/** Writes down that this person was here, at most once an hour. It runs after the answer is sent and never fails it. */
export async function markSeen(person: Seen, now = Date.now()): Promise<void> {
  const before = new Date(now - HOUR).toISOString();
  if (person.last_seen_at && Date.parse(person.last_seen_at) > now - HOUR) return;
  try {
    // A screen asks for several things at once. Only the first of them writes.
    const res = await db().from("profiles").update({ last_seen_at: new Date(now).toISOString() }).eq("id", person.id).or(`last_seen_at.is.null,last_seen_at.lt.${before}`);
    if (res.error) logDetail("last seen", res.error);
  } catch (err) {
    logDetail("last seen", err);
  }
}

/**
 * When each of these people was last here. Where nothing is written down yet, their last sign in counts.
 * null: never signed in. A person who is not in the answer: it could not be read, so nothing may be said.
 */
export async function lastHere(people: Seen[]): Promise<Map<string, string | null>> {
  const here = new Map<string, string | null>();
  for (const p of people) if (p.last_seen_at) here.set(p.id, p.last_seen_at);
  if (here.size === people.length) return here;
  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const res = await db().auth.admin.listUsers({ page, perPage });
    if (res.error) {
      logDetail("last sign in", res.error);
      return here;
    }
    for (const u of res.data.users) if (!here.has(u.id)) here.set(u.id, u.last_sign_in_at ?? null);
    if (res.data.users.length < perPage) return here;
  }
}
