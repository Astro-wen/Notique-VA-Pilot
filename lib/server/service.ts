import type { ServiceState } from "@/lib/types";
import { NOT_FINISHED, NOT_SET_UP, NO_SPEECH, STOPPED, logDetail } from "./log";
import { NO_WAY } from "./notices";
import { OPENROUTER } from "./pipeline";
import { db } from "./supabase";

const HOUR = 3600 * 1000;
/** The daily job may start any time within its hour, so a good day can be almost 25 hours long. */
export const DAILY_LATE = 26 * HOUR;
const NOTICES_LATE = 2 * HOUR;

/** What the key that reads and drafts has cost this month, and what its own limit leaves. null when it cannot be had. */
async function readingCost(): Promise<ServiceState["cost"]> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return null;
  try {
    // This asks about the key. It calls no model and costs nothing.
    const res = await fetch(`${OPENROUTER()}/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) return null;
    const data = ((await res.json()) as { data?: { usage_monthly?: unknown; limit_remaining?: unknown } } | null)?.data;
    if (typeof data?.usage_monthly !== "number") return null;
    return { month: data.usage_monthly, left: typeof data.limit_remaining === "number" ? data.limit_remaining : null };
  } catch (err) {
    logDetail("cost of reading", err);
    return null;
  }
}

/** How many notices failed in the last 24 hours, without those of a User who turned them off meanwhile. Not known counts as none. */
async function unsent(now: number): Promise<number> {
  const res = await db().from("notifications").select("error").eq("status", "failed").gte("created_at", new Date(now - 24 * HOUR).toISOString()).limit(1000);
  if (res.error) logDetail("notices that failed", res.error);
  return ((res.data ?? []) as { error: string | null }[]).filter((r) => r.error !== NO_WAY).length;
}

interface Failed {
  id: string;
  error: string;
  status_changed_at: string;
  created_at: string;
}

/** What the newest failures say: every request is turned down, or three in a row went wrong. */
const said = (failed: Failed[]) => (failed.slice(0, 3).some((f) => f.error !== NOT_FINISHED) ? "stopped" : failed.length >= 3 ? "failing" : undefined);

/**
 * Whether reading fails for everybody. Only what failed since the last conversation that was read counts, so the sign
 * goes by itself. A file that is broken in itself says nothing about the service. A recording is written out by another
 * service first, and a text that was read says nothing about that one: its sign goes with the next recording that service answered for.
 */
async function readingState(): Promise<Pick<ServiceState, "reading" | "recordings">> {
  const none = (where: string, error: unknown) => (logDetail(where, error), {});
  const read = await db().from("audit_log").select("at").eq("action", "event.extract").order("at", { ascending: false }).limit(1);
  if (read.error) return none("the last conversation read", read.error);
  const since = (read.data as { at: string }[])[0]?.at ?? new Date(0).toISOString();
  const failures = (...also: string[]) => db().from("events").select("id,error,status_changed_at,created_at").eq("status", "failed").in("error", [STOPPED, NOT_SET_UP, NOT_FINISHED, ...also]).order("status_changed_at", { ascending: false });
  const [typed, spoken] = await Promise.all([failures().is("audio_path", null).gt("status_changed_at", since).limit(3), failures(NO_SPEECH).not("audio_path", "is", null).limit(20)]);
  if (typed.error || spoken.error) return none("conversations that failed", typed.error ?? spoken.error);
  const texts = typed.data as Failed[];
  const recordings = spoken.data as Failed[];
  if (!recordings.length) return { reading: said(texts) };
  // A recording that has its lines was written out, so what failed after that was the reading of them.
  const lines = await db().from("transcript_lines").select("event_id").eq("idx", 0).in("event_id", recordings.map((f) => f.id));
  if (lines.error) return none("the lines of recordings", lines.error);
  const written = new Set((lines.data as { event_id: string }[]).map((l) => l.event_id));
  const refused = recordings.filter((f) => !written.has(f.id) && f.error !== NO_SPEECH);
  const at = (f: Failed) => Date.parse(f.status_changed_at);
  const reading = said([...texts, ...recordings.filter((f) => written.has(f.id) && at(f) > Date.parse(since))].sort((a, b) => at(b) - at(a)));
  if (!refused.length) return { reading };
  const later = await db().from("events").select("id").not("audio_path", "is", null).in("status", ["ready", "in_review", "submitted", "escalated"]).gt("status_changed_at", refused[refused.length - 1].status_changed_at).order("status_changed_at", { ascending: false }).limit(100);
  if (later.error) return none("the recordings read", later.error);
  const ids = (later.data as { id: string }[]).map((e) => e.id);
  const heard = ids.length ? await db().from("audit_log").select("at").eq("action", "event.extract").in("object_id", ids).order("at", { ascending: false }).limit(1) : null;
  if (heard?.error) return none("the last recording read", heard.error);
  // That service also answered for one without speech, and for one that has its lines. When those were written is not kept, but it was not before the recording was there.
  const answered = recordings.map((f) => (f.error === NO_SPEECH ? at(f) : written.has(f.id) ? Date.parse(f.created_at) || 0 : 0));
  const last = Math.max(Date.parse((heard?.data as { at: string }[] | undefined)?.[0]?.at ?? "") || 0, ...answered);
  return { reading, recordings: said(refused.filter((f) => at(f) > last)) };
}

/** For the admin: did the jobs run, do notices go out, is reading possible, and what does it cost. */
export async function serviceState(now = Date.now()): Promise<ServiceState> {
  const [runs, cost] = await Promise.all([serviceRuns(now), readingCost()]);
  return { ...runs, cost };
}

/** The same without the cost, for a page that is read again all the time: this asks nobody outside. */
export async function serviceRuns(now = Date.now()): Promise<Omit<ServiceState, "cost">> {
  const [jobs, notices_unsent, reads] = await Promise.all([db().from("job_runs").select("name,ran_at,failed").in("name", ["daily", "notices"]), unsent(now), readingState()]);
  if (jobs.error) {
    // Not known is not the same as never.
    logDetail("job runs", jobs.error);
    return { notices_unsent, ...reads };
  }
  const rows = (jobs.data ?? []) as { name: string; ran_at: string; failed: string[] | null }[];
  const daily = rows.find((r) => r.name === "daily");
  const notices = rows.find((r) => r.name === "notices");
  const older = (iso: string, than: number) => now - Date.parse(iso) > than;
  return {
    daily: daily ? { ran_at: daily.ran_at, late: older(daily.ran_at, DAILY_LATE), failed: daily.failed ?? [] } : null,
    notices_since: notices && older(notices.ran_at, NOTICES_LATE) ? notices.ran_at : null,
    notices_failed_at: notices?.failed?.length ? notices.ran_at : null,
    notices_unsent,
    ...reads,
  };
}
