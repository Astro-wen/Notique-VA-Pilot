import type { ComingUp } from "@/lib/types";
import { correctedNotes } from "./correctedNotes";
import { everyOf } from "./needed";
import { db } from "./supabase";
import { SOON_DAYS, comingFilter, daysUp, localDay, type PromisesNow, type Replaced } from "./worklist";

const DAY_MS = 86400000;

interface Row {
  id: string;
  project_id: string;
  section: string;
  statement: string;
  /** When she said these words, for a note she corrected. */
  said_at?: string;
  had_day?: boolean;
  follow_up_date: string | null;
  verdict: string;
  verified_by: string | null;
  events: { status: string; occurred_at: string } | { status: string; occurred_at: string }[];
  tasks: { id: string; status: string }[] | null;
}

/**
 * The days that come up for a User, today and the next seven in her time zone, the soonest first. A note counts by the
 * rules of the VA's Coming up (daysUp). Hers also has the notes nobody has checked yet and the ones the VA asks her about, and says so,
 * and one she corrected or answered with her own words, until the assistant has settled it.
 * settled: the notes that conversations waiting for their check have settled, each with those conversations. Her page does not show them any more.
 */
export async function comingUp(
  user: { id: string; timezone: string },
  projectIds: string[],
  settled: Map<string, string[]>,
  now: Date,
  { replaced, daysOn, promisesNow, fail }: { replaced: Replaced; promisesNow: PromisesNow; /** The day somebody set on these tickets, by ticket. */ daysOn: (tasks: string[]) => Promise<Map<string, string | null>>; fail: (error: unknown) => Error },
): Promise<(ComingUp & { project_id: string })[]> {
  const today = localDay(now, user.timezone);
  const ymd = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const noted = await everyOf<Row>(projectIds, (part) =>
    db()
      .from("facts")
      .select("id,project_id,section,statement,follow_up_date,verified_by,verdict,events!inner(status,occurred_at),tasks(id,status)")
      .in("project_id", part)
      .in("events.status", ["submitted", "ready", "in_review"])
      .in("verdict", ["pending", "approved", "edited", "insufficient"])
      .is("resolved_at", null)
      .or(comingFilter(today, today + SOON_DAYS))
      .order("follow_up_date", { ascending: true, nullsFirst: false })
      .order("id"),
    fail,
  );
  const rows = [...noted, ...(await correctedNotes("project_id", projectIds, () => user.timezone, fail))];
  if (rows.length === 0) return [];
  // The day on a suggested request counts before the one of its note, as on the VA's list.
  const idea = (r: Row) => r.tasks?.find((t) => t.status === "suggested")?.id ?? "";
  // A question nobody has checked may be one that nobody asked. The one it replaces stands until the VA has, as on the client's page.
  const guessed = (n: Pick<Row, "section" | "verified_by" | "events" | "said_at">) => n.section === "questions" && !n.said_at && n.verified_by !== user.id && (Array.isArray(n.events) ? n.events[0] : n.events)?.status !== "submitted";
  // It stands whatever it is: also a day that only such a question puts in doubt.
  const ids = rows.map((r) => r.id);
  const later = await everyOf<Pick<Row, "section" | "verdict" | "verified_by" | "events"> & { id: string; event_id: string; supersedes_id: string; resolved_at: string | null }>(ids, (part) => db().from("facts").select("id,event_id,supersedes_id,section,verdict,resolved_at,verified_by,events!inner(status)").in("supersedes_id", part).neq("verdict", "declined").order("id"), fail);
  // One the VA left for the User replaces nothing until the User answers, as on the client's page.
  const waits = (n: (typeof later)[number]) => guessed(n) || (n.section === "questions" && n.verdict === "insufficient" && !n.resolved_at);
  // Once that one is answered itself, nothing waits for it any more.
  const over = await replaced(later.map((n) => n.id));
  // The read calls what such a question replaces settled as well. Another conversation that settled it did.
  const settledElse = (id: string) => (settled.get(id) ?? []).some((e) => !later.some((n) => n.supersedes_id === id && n.event_id === e));
  const stands = new Set(ids.filter((id) => later.some((n) => n.supersedes_id === id) && !settledElse(id) && later.every((n) => n.supersedes_id !== id || (waits(n) && !over.has(n.id) && !settled.has(n.id)))));
  const [old, days, said] = await Promise.all([replaced(rows.map((r) => r.id)), daysOn(rows.map(idea).filter(Boolean)), promisesNow(rows)]);
  const notes = rows.flatMap((r) => {
    const heard = Array.isArray(r.events) ? r.events[0] : r.events;
    if (!heard || guessed(r) || (!stands.has(r.id) && (old.has(r.id) || settled.has(r.id))) || said.get(r.id) === "") return [];
    const typed = !!r.said_at || r.verdict === "edited" || r.verified_by === user.id;
    return [{ r, heard, note: { ...r, said: !!r.said_at, agent_id: user.id, follow_up_date: days.has(idea(r)) ? (days.get(idea(r)) ?? null) : r.follow_up_date, day_off: days.has(idea(r)) && !days.get(idea(r)), day_set: days.has(idea(r)), as_now: said.get(r.id), typed, said_at: r.said_at ?? heard.occurred_at, tickets: (r.tasks ?? []).map((t) => t.status) } }];
  });
  const up = daysUp(notes.map((n) => n.note), now, () => user.timezone);
  return notes
    .flatMap(({ r, heard }) => {
      const day = up.get(r.id);
      return day === undefined ? [] : [{ id: r.id, project_id: r.project_id, day: ymd(day), text: said.get(r.id) ?? r.statement, ...(r.said_at ? { said: true } : {}), unverified: !!r.said_at || (r.verdict === "insufficient" || (heard.status !== "submitted" && r.verified_by !== user.id)) }];
    })
    .sort((a, b) => a.day.localeCompare(b.day));
}
