"use client";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { clockWithZone, dateOnly } from "@/lib/client/format";
import type { DoneItem } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { Button, Card, ErrorNote, Fold, Spinner, cx } from "../ui";

/** A heading that opens what is under it. */
export function FoldedLine({ title, count, open, onToggle, children }: { title: string; count?: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="pt-5">
      <button type="button" className="btn row-press -mx-1.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[15px] font-semibold hover:text-accent pointer-coarse:min-h-11" aria-expanded={open} onClick={onToggle}>
        <ChevronRight className={cx("h-3.5 w-3.5 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />
        <span>
          {title}
          {count === undefined ? null : <span className="ml-1.5 font-normal tabular-nums text-ink-3">{count}</span>}
        </span>
      </button>
      <Fold open={open} enter>
        <div className="pt-2">{children}</div>
      </Fold>
    </section>
  );
}

/** Whose work a row is, for a VA. The column is as wide as the longest name on `all`, so each is whole and the titles stand in one line. */
export const RowUser = ({ who, all }: { who: string; all: string[] }) => (
  <span className="hidden min-w-20 max-w-40 shrink-0 text-[13px] text-ink-2 [overflow-wrap:anywhere] sm:grid">
    <span className="[grid-area:1/1]">{who}</span>
    {all.map((name) => (
      <span key={name} aria-hidden className="invisible h-0 overflow-hidden [grid-area:1/1]">
        {name}
      </span>
    ))}
  </span>
);

// What this person had open here, for the way back from a row.
let kept: { who: string; week: boolean; items: DoneItem[] | null } | null = null;

/** The start of the VA's own day, so many days back. */
function dayStart(back: number): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).toISOString();
}

/** What was delivered and verified, by whoever did it. It loads when it is opened. */
export function DoneToday({ viewerId, label, names, onOpen }: { viewerId: string; /** As RowUser asks. */ names: string[]; /** The User's name on a row, or null with one User. */ label: (name: string) => string | null; onOpen: (item: DoneItem) => void }) {
  const mine = kept?.who === viewerId ? kept : null;
  const [open, setOpen] = useState(!!mine);
  const [week, setWeek] = useState(mine?.week ?? false);
  const [items, setItems] = useState<DoneItem[] | null>(mine?.items ?? null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await rpc<DoneItem[]>("vaDone", { since: dayStart(week ? 6 : 0) }));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [week]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);
  useEffect(() => {
    kept = open ? { who: viewerId, week, items } : null;
  }, [open, week, items, viewerId]);

  // In the time of the User, as on the ticket and in every other row.
  const day = (item: DoneItem) => dateOnly(item.at, item.timezone);
  const days = [...new Set((items ?? []).map(day))];

  const row = (item: DoneItem) => {
    const who = label(item.user_name);
    const about = [item.client, item.by ? `by ${item.by}` : null].filter(Boolean).join(", ");
    return (
      <button key={item.key} type="button" onClick={() => onOpen(item)} className="btn row-press flex w-full flex-col gap-x-4 gap-y-1 px-4 py-3 text-left !-outline-offset-2 sm:flex-row sm:items-baseline">
        {who ? <RowUser who={who} all={names} /> : null}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">
            <RowTitle title={item.title} parts={item.title_parts} />
          </span>
          <span className="block text-[13px] text-ink-3">
            {about}
            {who ? <span className="sm:hidden">{`, for ${who}`}</span> : null}
          </span>
        </span>
        <span className="shrink-0 text-[13px] tabular-nums text-ink-2">{`${week || day(item) === "Today" ? "" : `${day(item)}, `}${clockWithZone(item.at, item.timezone)}`}</span>
      </button>
    );
  };

  return (
    <FoldedLine title={week ? "Done in the last 7 days" : "Done today"} open={open} onToggle={() => setOpen(!open)}>
      {error && !items ? <ErrorNote message={error} onRetry={load} /> : !items ? <Spinner /> : null}
      {items && (!week || items.length === 0) ? items.length ? <Card className="divide-y divide-line overflow-hidden">{items.map(row)}</Card> : <p className="text-sm text-ink-2">{week ? "Nothing done in the last 7 days." : "Nothing done yet today."}</p> : null}
      {items && week
        ? days.map((d, at) => (
            <div key={d} className={cx(at > 0 && "pt-4")}>
              <h3 className="text-[13px] font-medium text-ink-2">{d}</h3>
              <Card className="mt-1.5 divide-y divide-line overflow-hidden">{items.filter((i) => day(i) === d).map(row)}</Card>
            </div>
          ))
        : null}
      {items && !week ? (
        <Button variant="link" size="sm" className="mt-3" onClick={() => setWeek(true)}>
          Show the last 7 days
        </Button>
      ) : null}
    </FoldedLine>
  );
}
