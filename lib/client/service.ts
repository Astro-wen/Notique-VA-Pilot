import type { ServiceState } from "@/lib/types";
import { dateOnly, dateTime, inSentence } from "./format";

/** The steps of the daily job, as the owner knows them. */
const STEP: Record<string, string> = { events: "Reading", briefs: "Morning brief", mail: "Email", watches: "Watches" };

/** Below this many dollars there may not be enough left for the rest of the month. */
const LOW = 2;

function notWorking(failed: string[]): string {
  const known = failed.map((step) => STEP[step]).filter(Boolean);
  if (!known.length) return "One step did not work.";
  const [first, ...rest] = known;
  const others = rest.map((name) => name.toLowerCase());
  const last = others.pop();
  return `${[first, ...others].join(", ")}${last ? ` and ${last}` : ""} did not work.`;
}

const dollars = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

/** The rows of the section Service. What is not known has no row. */
export function serviceRows({ daily, notices_since, notices_failed_at, notices_unsent, reading, recordings, cost }: Omit<ServiceState, "cost"> & { cost?: ServiceState["cost"] }, tz: string): { label: string; text: string; warn: boolean }[] {
  const rows: { label: string; text: string; warn: boolean }[] = [];
  if (daily === null) rows.push({ label: "Daily check", text: "Has not run yet", warn: true });
  else if (daily?.late) rows.push({ label: "Daily check", text: `Has not run since ${inSentence(dateOnly(daily.ran_at, tz))}`, warn: true });
  else if (daily) {
    const ran = `Ran ${inSentence(dateTime(daily.ran_at, tz))}`;
    rows.push(daily.failed.length ? { label: "Daily check", text: `${ran}. ${notWorking(daily.failed)}`, warn: true } : { label: "Daily check", text: ran, warn: false });
  }
  if (notices_since) rows.push({ label: "Notices", text: `Have not gone out since ${inSentence(dateTime(notices_since, tz)).replace(/^today at /, "")}`, warn: true });
  else if (notices_failed_at) rows.push({ label: "Notices", text: `Did not go out ${inSentence(dateTime(notices_failed_at, tz))}`, warn: true });
  else if (notices_unsent) rows.push({ label: "Notices", text: `${notices_unsent} did not go out in the last 24 hours`, warn: true });
  if (reading) rows.push({ label: "Reading", text: reading === "stopped" ? "Stopped. Check the account at OpenRouter." : "The last 3 conversations could not be read.", warn: true });
  if (recordings) rows.push({ label: "Recordings", text: recordings === "stopped" ? "Stopped. Check the account at AssemblyAI." : "The last 3 recordings could not be read.", warn: true });
  if (cost) rows.push({ label: "Reading and drafts, this month", text: cost.left === null ? dollars(cost.month) : `${dollars(cost.month)}, ${dollars(cost.left)} left`, warn: cost.left !== null && cost.left < LOW });
  return rows;
}

/** What does not work, each as one sentence for Today. That the daily check is late is said there by itself. */
export function serviceTrouble(state: Omit<ServiceState, "cost">, tz: string): string[] {
  const { daily, ...rest } = state;
  return serviceRows({ ...rest, daily: daily?.late ? undefined : (daily ?? undefined) }, tz).flatMap(({ label, text, warn }) => {
    if (!warn) return [];
    const said = text.endsWith(".") ? text : `${text}.`;
    if (/^The last/.test(said)) return said;
    const count = said.match(/^(\d+) (.*)$/);
    if (count) return `${count[1]} ${count[1] === "1" ? "notice" : "notices"} ${count[2]}`;
    return `${label === "Daily check" ? "The daily check" : label} ${said[0].toLowerCase()}${said.slice(1)}`;
  });
}
