import type { ComingUp } from "@/lib/types";
import { inParts } from "./needed";
import { readOnNotes } from "./questions";
import { db } from "./supabase";
import { SOON_DAYS, comingFilter, localDay, noteDay, type Replaced } from "./worklist";

const DAY_MS = 86400000;

interface Row {
  id: string;
  project_id: string;
  section: string;
  statement: string;
  /** When she said these words, for a note she corrected. */
  said_at?: string;
  follow_up_date: string | null;
  verified_by: string | null;
  events: { status: string; occurred_at: string } | { status: string; occurred_at: string }[];
  tasks: { id: string; status: string }[] | null;
}

/**
 * The days that come up for a User, today and the next seven in her time zone, the soonest first. A note counts by the
 * rules of the VA's Coming up (noteDay). Hers also has the notes nobody has checked yet, and says so,
 * and a checked one she corrected with her own words, until the assistant has settled it.
 * settled: the notes a conversation that waits for its check has settled, which her page does not show any more.
 */
export async function comingUp(
  user: { id: string; timezone: string },
  projectIds: string[],
  settled: Set<string>,
  now: Date,
  { replaced, daysOn, fail }: { replaced: Replaced; /** The day somebody set on these tickets, by ticket. */ daysOn: (tasks: string[]) => Promise<Map<string, string | null>>; fail: (error: unknown) => Error },
): Promise<(ComingUp & { project_id: string })[]> {
  const today = localDay(now, user.timezone);
  const ymd = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const noted = await inParts(projectIds, 100, async (part) => {
    const res = await db()
      .from("facts")
      .select("id,project_id,section,statement,follow_up_date,verified_by,verdict,events!inner(status,occurred_at),tasks(id,status)")
      .in("project_id", part)
      .in("events.status", ["submitted", "ready", "in_review"])
      .in("verdict", ["pending", "approved", "edited"])
      .is("resolved_at", null)
      .or(comingFilter(today, today + SOON_DAYS))
      // The nearest days first, so a read that comes back full has kept the ones that come up soonest.
      .order("follow_up_date", { ascending: true, nullsFirst: false })
      .limit(1000);
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as unknown as Row[];
  });
  const rows = [...noted, ...(await corrected(projectIds, fail))];
  if (rows.length === 0) return [];
  // The day on a suggested request counts before the one of its note, as on the VA's list.
  const idea = (r: Row) => r.tasks?.find((t) => t.status === "suggested")?.id ?? "";
  const [old, days] = await Promise.all([replaced(rows.map((r) => r.id)), daysOn(rows.map(idea).filter(Boolean))]);
  return rows
    .flatMap((r) => {
      const heard = Array.isArray(r.events) ? r.events[0] : r.events;
      if (!heard || old.has(r.id) || settled.has(r.id)) return [];
      const day = noteDay({ ...r, agent_id: user.id, follow_up_date: days.has(idea(r)) ? (days.get(idea(r)) ?? null) : r.follow_up_date, said_at: r.said_at ?? heard.occurred_at, tickets: (r.tasks ?? []).map((t) => t.status) }, now, user.timezone);
      return day === null ? [] : [{ id: r.id, project_id: r.project_id, day: ymd(day), text: r.statement, ...(r.said_at ? { said: true } : {}), unverified: !r.said_at && heard.status !== "submitted" && r.verified_by !== user.id }];
    })
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** The checked notes she said are not right, as she put them right. The day is the one she gave with them, or else the one her words name. */
async function corrected(projectIds: string[], fail: (error: unknown) => Error): Promise<Row[]> {
  const rows = await inParts(projectIds, 100, async (part) => {
    const res = await db()
      .from("facts")
      .select("id,project_id,section,statement,follow_up_date,verified_by,events!inner(status,occurred_at),tasks(id,status)")
      .in("project_id", part)
      .eq("events.status", "submitted")
      .eq("verdict", "insufficient")
      .not("resolved_at", "is", null)
      .order("resolved_at", { ascending: false })
      .limit(1000);
    if (res.error) throw fail(res.error);
    return (res.data ?? []) as unknown as Row[];
  });
  const on = await readOnNotes(rows.map((r) => r.id), fail);
  return rows.flatMap((r) => {
    const { answer, settled } = on.get(r.id) ?? {};
    // One that had a day was on the list in any section, so her words are read there too.
    return answer?.not_right === "words" && !settled ? [{ ...r, section: r.follow_up_date ? "timeline" : r.section, statement: answer.text, follow_up_date: answer.day ?? null, said_at: answer.at }] : [];
  });
}
