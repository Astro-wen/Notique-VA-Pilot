"use client";
import { useId, useState } from "react";
import { BadgeCheck, ChevronDown, CircleDashed, Clock } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dateOnly } from "@/lib/client/format";
import type { ClientQuestions } from "@/lib/types";
import { Fold, cx, useLoad } from "../ui";

/** What is still open about the client of a ticket, on one line that opens. It reads only, and is not there when nothing is open. */
export function OpenQuestions({ taskId, tz, userFirst, onOpen }: { taskId: string; tz: string; userFirst: string; onOpen: (eventId: string) => void }) {
  // One that cannot be read is left out. The ticket itself still works.
  const { data } = useLoad(() => rpc<ClientQuestions>("clientQuestions", { task_id: taskId }), [taskId], { refreshMs: 60000 });
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rows = data?.questions ?? [];
  const answered = rows.filter((q) => q.state === "answered").length;
  const waiting = rows.length - answered;
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  return (
    <Fold open={rows.length > 0} enter>
      <div>
        <button className="btn row-press -ml-1 inline-flex min-h-7 items-center gap-1 rounded-md px-1 text-[13px] font-medium tabular-nums text-ink" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
          {waiting ? `${count(waiting, "open question")}${answered ? `, ${answered} answered` : ""}` : `${count(answered, "question")} answered`}
          <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        <div id={listId}>
          <Fold open={open} enter>
            <ul className="divide-y divide-line">
              {rows.map((q) => (
                <li key={q.id} className="py-2.5">
                  <p className="text-sm text-ink [overflow-wrap:anywhere]">{q.statement}</p>
                  {q.state === "answered" ? (
                    <p className="mt-0.5 text-sm font-medium text-ink [overflow-wrap:anywhere]">
                      {userFirst} answered: {q.answer}
                    </p>
                  ) : null}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    <button className="row-press -mx-1 min-w-0 max-w-[calc(100%+0.5rem)] truncate rounded px-1 text-accent hover:underline" onClick={() => onOpen(q.event_id)}>
                      {q.event_title}
                    </button>
                    {q.event_occurred_at ? <span className="tabular-nums text-ink-3">{dateOnly(q.event_occurred_at, tz)}</span> : null}
                    {q.state === "answered" ? null : (
                      <span className={cx("inline-flex items-center gap-1 text-xs", q.state === "verified" ? "text-ok" : "font-medium text-warn")}>
                        {q.state === "verified" ? <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> : q.state === "waiting" ? <Clock className="h-3.5 w-3.5" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
                        {q.state === "verified" ? "Verified" : q.state === "waiting" ? `Waiting on ${userFirst}` : "Unverified"}
                      </span>
                    )}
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
