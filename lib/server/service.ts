import type { ServiceState } from "@/lib/types";
import { logDetail } from "./log";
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

/** For the admin: did the jobs run, and what does the reading cost. */
export async function serviceState(now = Date.now()): Promise<ServiceState> {
  const [jobs, cost] = await Promise.all([db().from("job_runs").select("name,ran_at,failed").in("name", ["daily", "notices"]), readingCost()]);
  if (jobs.error) {
    // Not known is not the same as never.
    logDetail("job runs", jobs.error);
    return { cost };
  }
  const rows = (jobs.data ?? []) as { name: string; ran_at: string; failed: string[] | null }[];
  const daily = rows.find((r) => r.name === "daily");
  const notices = rows.find((r) => r.name === "notices");
  const older = (iso: string, than: number) => now - Date.parse(iso) > than;
  return {
    daily: daily ? { ran_at: daily.ran_at, late: older(daily.ran_at, DAILY_LATE), failed: daily.failed ?? [] } : null,
    notices_since: notices && older(notices.ran_at, NOTICES_LATE) ? notices.ran_at : null,
    cost,
  };
}
