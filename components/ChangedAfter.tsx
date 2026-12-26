import { changeForUser } from "@/lib/client/format";
import type { ChangedSince } from "@/lib/types";

export const CHANGED_AFTER = "Changed since this was finished";

/** Directly above finished work, also once it was used: what the notes of its client say differently since it was delivered. */
export function ChangedAfter({ changes, user }: { changes?: ChangedSince[]; /** The User's first name, for the VA. */ user?: string }) {
  if (!changes?.length) return null;
  return (
    <div className="rounded-lg bg-warn-soft px-3 py-2.5 text-sm">
      <h4 className="font-semibold text-ink">{CHANGED_AFTER}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-4 tabular-nums marker:text-ink-3">
        {changes.map((c) => (
          <li key={`${c.at}${c.statement}`} className="text-ink [overflow-wrap:anywhere]">
            {user ? c.statement : changeForUser(c)}
            <span className="flex flex-wrap gap-x-3 text-[13px] text-ink-2">
              {c.event_title ? <span>{c.event_title}</span> : null}
              {c.by_user || !c.checked ? <span>{c.answered ? `From ${user ? `${user}'s` : "your"} answer` : c.by_user ? `Corrected by ${user ?? "you"}` : "Not checked yet"}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
