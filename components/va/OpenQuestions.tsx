"use client";
import { useId, useState } from "react";
import { BadgeCheck, ChevronDown, CircleDashed } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dateOnly } from "@/lib/client/format";
import type { ClientQuestions } from "@/lib/types";
import { Fold, cx, useLoad } from "../ui";

/** What is still open about the client of a ticket, on one line that opens. It reads only, and is not there when nothing is open. */
export function OpenQuestions({ taskId, tz, onOpen }: { taskId: string; tz: string; onOpen: (eventId: string) => void }) {
  // One that cannot be read is left out. The ticket itself still works.
  const { data } = useLoad(() => rpc<ClientQuestions>("clientQuestions", { task_id: taskId }), [taskId], { refreshMs: 60000 });
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rows = data?.questions ?? [];
  return (
    <Fold open={rows.length > 0} enter>
      <div className="pt-2.5">
        <button className="btn -ml-1 inline-flex min-h-7 items-center gap-1 rounded-md px-1 text-[13px] font-medium tabular-nums text-ink hover:bg-page" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
          {rows.length === 1 ? "1 open question" : `${rows.length} open questions`} about {data?.about}
          <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        <div id={listId}>
          <Fold open={open} enter>
            <ul className="divide-y divide-line">
              {rows.map((q) => (
                <li key={q.id} className="py-2.5">
                  <p className="text-sm text-ink [overflow-wrap:anywhere]">{q.statement}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    <button className="min-w-0 max-w-full truncate text-accent hover:underline" onClick={() => onOpen(q.event_id)}>
                      {q.event_title}
                    </button>
                    {q.event_occurred_at ? <span className="tabular-nums text-ink-3">{dateOnly(q.event_occurred_at, tz)}</span> : null}
                    <span className={cx("inline-flex items-center gap-1 text-xs", q.verified ? "text-ok" : "font-medium text-warn")}>
                      {q.verified ? <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
                      {q.verified ? "Verified" : "Unverified"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </Fold>
        </div>
      </div>
    </Fold>
  );
}
