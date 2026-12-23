import { reconcileEvents, runDueWatches, sendMorningBriefs, syncMail } from "@/lib/server/rpc";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Daily job, called by Vercel Cron (see vercel.json).
 * When CRON_SECRET is set in Vercel, only requests carrying it are accepted.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  // With CRON_SECRET set, only Vercel Cron can run this. Without it, at least require Vercel Cron's own user agent,
  // which keeps casual visitors and crawlers out. Set CRON_SECRET in Vercel for real protection.
  const allowed = secret ? request.headers.get("authorization") === `Bearer ${secret}` : (request.headers.get("user-agent") ?? "").includes("vercel-cron");
  if (!allowed) {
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
