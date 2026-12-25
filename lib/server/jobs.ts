import { createHash, timingSafeEqual } from "node:crypto";
import { logDetail } from "./log";
import { db } from "./supabase";

/** What the jobs of Vercel share: who may run them, and the record that they ran. */

/** True when both texts are the same. How long this takes says nothing about where they differ. */
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Only Vercel may run a job. It sends CRON_SECRET with every run, once that variable is set in Vercel.
 * While no secret is set nobody may: a missing variable must never open a job to everyone.
 */
export function allowed(request: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  return sameText(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}

export function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Writes down that a job ran just now, and which of its steps failed. The job itself is done, so this never fails it. */
export async function ranJob(name: "daily" | "notices", failed: string[]): Promise<void> {
  try {
    const res = await db().from("job_runs").upsert({ name, ran_at: new Date().toISOString(), failed });
    if (res.error) logDetail(`the run of the job ${name} was not recorded`, res.error);
  } catch (err) {
    logDetail(`the run of the job ${name} was not recorded`, err);
  }
}
