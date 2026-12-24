"use client";
import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { dateOnly, dateTime, isPast, plainDate } from "@/lib/client/format";
import { figureParts, hasFigures } from "@/lib/client/figures";
import type { EventRow, Fact } from "@/lib/types";
import { Button, Card } from "../ui";

/** A list longer than this starts with its first rows and opens the rest on demand. */
const SHOW = 6;

/** "Tomorrow 9:00 AM" as it reads inside a sentence. */
export function inSentence(when: string): string {
  return when.replace(/^(Today|Tomorrow|Yesterday)\b/, (word) => word.toLowerCase());
}

/**
 * The newest conversation: what was said in a few lines, and its numbers and dates picked out, so they can
 * be checked at a glance while the assistant has not been through the notes yet.
 */
export function Latest({ event, facts, due, alsoChecking, who, verifiedBy, tz }: { event: EventRow; facts: Fact[]; due?: string | null; alsoChecking: number; who: string; verifiedBy?: string | null; tz: string }) {
  const [all, setAll] = useState(false);
  const fresh = event.status !== "submitted";
  const rows = fresh ? facts.filter((f) => f.event_id === event.id && f.unverified && (hasFigures(f.statement) || !!f.follow_up_date)) : [];
  const shown = all || rows.length <= SHOW + 2 ? rows : rows.slice(0, SHOW);
  const by = due ? inSentence(dateTime(due, tz, true)) : "9:00 AM the next business day";
  return (
    <Card className="p-4">
      <p className="text-[13px] tabular-nums text-ink-3">Latest conversation, {inSentence(dateOnly(event.occurred_at, tz))}</p>
      <h2 className="mt-0.5 text-[15px] font-semibold leading-snug">{event.title}</h2>
      {event.summary ? <p className="mt-1.5 text-sm text-ink-2">{event.summary}</p> : null}
      {rows.length ? (
        <>
          <h3 className="mt-4 text-[13px] font-semibold">Numbers and dates</h3>
          <ul className="mt-0.5 divide-y divide-line">
            {shown.map((f) => (
              <li key={f.id} className="py-2.5 text-sm text-ink-2">
                {figureParts(f.statement).map((part, i) =>
                  part.figure ? (
                    <strong key={i} className="font-semibold tabular-nums text-ink">
                      {part.text}
                    </strong>
                  ) : (
                    part.text
                  ),
                )}
                {f.change_type === "changed" && f.changed_from ? <span className="mt-0.5 block text-[13px] tabular-nums text-warn">Changed from {f.changed_from}</span> : null}
                {f.follow_up_date && !hasFigures(f.statement) ? <span className="mt-0.5 block text-[13px] tabular-nums text-ink-2">Due {plainDate(f.follow_up_date)}</span> : null}
              </li>
            ))}
          </ul>
          {shown.length < rows.length ? (
            <Button variant="link" size="sm" className="mt-1" onClick={() => setAll(true)}>
              Show all {rows.length}
            </Button>
          ) : null}
        </>
      ) : null}
      {fresh ? (
        <p className="mt-3 text-[13px] tabular-nums text-ink-3">
          {isPast(due) ? `${who} is late checking these notes. They were due ${by}.` : `${who} checks these notes by ${by}.`}
          {alsoChecking ? ` ${alsoChecking === 1 ? "1 earlier conversation is" : `${alsoChecking} earlier conversations are`} being checked too.` : ""}
        </p>
      ) : verifiedBy ? (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ok">
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
          Verified by {verifiedBy}
        </p>
      ) : null}
    </Card>
  );
}
