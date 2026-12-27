import { allowed, answer, ranJob } from "@/lib/server/jobs";
import { logDetail } from "@/lib/server/log";
import { reconcileEvents, runDueWatches, sendMorningBriefs, syncMail } from "@/lib/server/rpc";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Daily job, called by Vercel Cron (see vercel.json).
 * A request that does not carry CRON_SECRET gets 401 and nothing runs. A step that fails does not hold up the others.
 */
export async function GET(request: Request) {
  if (!allowed(request)) return answer({ error: "Not allowed." }, 401);
  const started = Date.now();
  const failed: string[] = [];
  async function step<T>(name: string, run: () => Promise<T>, otherwise: T): Promise<T> {
    try {
      return await run();
    } catch (err) {
      logDetail(`daily job, ${name}`, err);
      failed.push(name);
      return otherwise;
    }
  }
  const events = await step("events", reconcileEvents, { advanced: 0 });
  const briefs = await step("briefs", sendMorningBriefs, { sent: 0, skipped: 0, failed: 0 });
  if (briefs.failed) failed.push("briefs");
  // New client email. No paid read starts later than 170 seconds into the job.
  const mail = await step("mail", () => syncMail(started + 170000), { mailboxes: 0, filed: 0, conversations: 0, suggested: 0, skipped: 0 });
  const watches = await step("watches", () => runDueWatches(started + maxDuration * 1000), { checked: 0, met: 0, skipped: 0, failed: 0 });
  // One that fails says so on its client. All of them say that the search is down.
  if (watches.checked && watches.failed === watches.checked) failed.push("watches");
  await ranJob("daily", failed);
  return answer({ ok: failed.length === 0, failed, events, briefs, mail, watches });
}
