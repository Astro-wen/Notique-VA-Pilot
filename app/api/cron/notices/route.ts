import { allowed, answer, ranJob } from "@/lib/server/jobs";
import { logDetail } from "@/lib/server/log";
import { sendAllDue } from "@/lib/server/notices";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Every 15 minutes (see vercel.json): sends the notices the night held, and those a function that died left behind. */
export async function GET(request: Request) {
  if (!allowed(request)) return answer({ error: "Not allowed." }, 401);
  const done = await sendAllDue(Date.now() + 200000).catch((err) => {
    logDetail("notices job", err);
    return null;
  });
  const failed = !done || done.errors ? ["notices"] : [];
  await ranJob("notices", failed);
  return answer({ ok: failed.length === 0, failed, sent: done?.sent ?? 0, dropped: done?.dropped ?? 0, not_sent: done?.failed ?? 0 });
}
