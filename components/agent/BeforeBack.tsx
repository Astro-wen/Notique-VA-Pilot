"use client";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "../ui";

export interface AwayRow {
  id: string;
  project_id: string;
  client: string;
  title: string;
  /** "Patrick is back Monday. Walter was promised this Sunday." */
  line: string;
}

/** Rows shown before "Show all". */
const SHOWN = 3;

/** Rows for "Waiting on you": work whose day falls before the assistant is back. It opens the request, where she can move the day or do it herself. */
export function BeforeBack({ rows, onOpen }: { rows: AwayRow[]; onOpen: (row: AwayRow) => void }) {
  const [all, setAll] = useState(false);
  const shown = all || rows.length <= SHOWN + 1 ? rows : rows.slice(0, SHOWN);
  return (
    <>
      {shown.map((r) => (
        <li key={r.id}>
          <button className="btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page" onClick={() => onOpen(r)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{r.client}</span>
              <span className="mt-0.5 block text-sm font-medium">{r.line}</span>
              <span className="mt-0.5 block text-sm text-ink-2 [overflow-wrap:anywhere]">{r.title}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
          </button>
        </li>
      ))}
      {shown.length < rows.length ? (
        <li className="px-4 py-1.5">
          <Button variant="link" size="sm" className="pointer-coarse:!h-11" onClick={() => setAll(true)}>
            Show all {rows.length}
          </Button>
        </li>
      ) : null}
    </>
  );
}
