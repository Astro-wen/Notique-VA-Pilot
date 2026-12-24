import { createHash, timingSafeEqual } from "node:crypto";
import { reconcileEvents, runDueWatches, sendMorningBriefs, syncMail } from "@/lib/server/rpc";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** True when both texts are the same. How long this takes says nothing about where they differ. */
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Only Vercel Cron may run the job. It sends CRON_SECRET with every run, once that variable is set in Vercel.
 * While no secret is set nobody may: a missing variable must never open the job to everyone.
 */
function allowed(request: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  return sameText(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}

/**
 * Daily job, called by Vercel Cron (see vercel.json).
 * A request that does not carry CRON_SECRET gets 401 and nothing runs.
 */
export async function GET(request: Request) {
  if (!allowed(request)) {
    return new Response(JSON.stringify({ error: "Not allowed." }), { status: 401, headers: { "content-type": "application/json" } });
  }
  try {
    const started = Date.now();
    const events = await reconcileEvents().catch(() => ({ advanced: 0 }));
    const briefs = await sendMorningBriefs().catch(() => ({ sent: 0, skipped: 0 }));
    // New client email. No paid read starts later than 170 seconds into the job.
    const mail = await syncMail(started + 170000).catch(() => ({ mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 }));
    const left = 285000 - (Date.now() - started);
    const watches = left > 15000 ? await runDueWatches(Math.min(150000, left - 5000)) : { checked: 0, met: 0, skipped: 0 };
    return new Response(JSON.stringify({ ok: true, events, briefs, mail, watches }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (err) {
    console.error("daily job failed", err);
    return new Response(JSON.stringify({ error: "The daily job failed." }), { status: 500, headers: { "content-type": "application/json" } });
  }
}
