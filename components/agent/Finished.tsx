"use client";
import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { dateOnly, inSentence } from "@/lib/client/format";
import type { ProjectListItem } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { Card, Fold, cx } from "../ui";

/** The requests of the User that were finished lately, on one row that opens. Nothing when there is none. */
export function Finished({ projects, tz, onOpen }: { projects: ProjectListItem[]; tz?: string; onOpen: (projectId: string, requestId: string) => void }) {
  const [open, setOpen] = useState(false);
  const done = projects.flatMap((p) => (p.finished ?? []).map((t) => ({ ...t, project_id: p.id, client: p.is_own ? "" : p.client_name }))).sort((a, b) => Date.parse(b.delivered_at) - Date.parse(a.delivered_at));
  if (done.length === 0) return null;
  return (
    <Card className="mt-3 overflow-hidden">
      <button className="btn flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-page" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="min-w-0 flex-1 text-sm font-medium pointer-coarse:text-[15px]">
          Finished in the last 14 days<span className="ml-2 text-[13px] font-normal tabular-nums text-ink-3">{done.length}</span>
        </span>
        <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <Fold open={open} enter>
        <ul className="divide-y divide-line border-t border-line">
          {done.map((t) => (
            <li key={t.id}>
              <button className="btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page" onClick={() => onOpen(t.project_id, t.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium [overflow-wrap:anywhere] pointer-coarse:text-[15px]">
                    <RowTitle title={t.title} parts={t.title_parts} />
                  </span>
                  <span className="mt-0.5 block text-[13px] tabular-nums text-ink-2 [overflow-wrap:anywhere] pointer-coarse:text-sm">
                    {t.client ? <span className="block">{t.client}</span> : null}
                    <span className="block">{t.by ? `${t.by}, ${inSentence(dateOnly(t.delivered_at, tz))}` : dateOnly(t.delivered_at, tz)}</span>
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </Fold>
    </Card>
  );
}
