import type { ServiceState } from "@/lib/types";
import { NOT_FINISHED, STOPPED, logDetail } from "./log";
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

/** How many notices failed in the last 24 hours. Not known counts as none. */
async function unsent(now: number): Promise<number> {
  const res = await db().from("notifications").select("id").eq("status", "failed").gte("created_at", new Date(now - 24 * HOUR).toISOString()).limit(1000);
  if (res.error) logDetail("notices that failed", res.error);
  return res.data?.length ?? 0;
}

/**
 * Whether reading fails for everybody. Only what failed since the last conversation that was read counts, so the sign
 * goes by itself. A file that is broken in itself says nothing about the service.
 */
async function readingState(): Promise<ServiceState["reading"]> {
  const read = await db().from("audit_log").select("at").eq("action", "event.extract").order("at", { ascending: false }).limit(1);
  if (read.error) return void logDetail("the last conversation read", read.error);
  const since = (read.data as { at: string }[])[0]?.at ?? new Date(0).toISOString();
  const res = await db().from("events").select("error").eq("status", "failed").in("error", [STOPPED, NOT_FINISHED]).gt("status_changed_at", since).order("status_changed_at", { ascending: false }).limit(3);
  if (res.error) return void logDetail("conversations that failed", res.error);
  const failed = res.data as { error: string }[];
  return failed[0]?.error === STOPPED ? "stopped" : failed.length === 3 ? "failing" : undefined;
}

/** For the admin: did the jobs run, do notices go out, is reading possible, and what does it cost. */
export async function serviceState(now = Date.now()): Promise<ServiceState> {
  const [jobs, cost, notices_unsent, reading] = await Promise.all([db().from("job_runs").select("name,ran_at,failed").in("name", ["daily", "notices"]), readingCost(), unsent(now), readingState()]);
  if (jobs.error) {
    // Not known is not the same as never.
    logDetail("job runs", jobs.error);
    return { notices_unsent, reading, cost };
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
    reading,
    cost,
  };
}
