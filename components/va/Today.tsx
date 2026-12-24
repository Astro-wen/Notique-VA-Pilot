"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { rpc } from "@/lib/client/api";
import type { AgentSummary, WorkGroupKey, WorkItem, Worklist } from "@/lib/types";
import { Card, Empty, ErrorNote, Fold, Spinner, cx, useDelayedBusy } from "../ui";

const HEADING: Record<WorkGroupKey, string> = {
  tickets: "Tickets due",
  conversations: "Conversations to verify",
  dates: "Coming up",
  quiet: "Gone quiet",
  senders: "Who are these senders?",
};

/** Rows of a group shown before "Show more". */
const FIRST = 5;

/** A row on screen. One that was handled stays for a moment so it is seen leaving. */
type Row = { item: WorkItem; gone?: boolean; fresh?: boolean };
type Shown = { key: WorkGroupKey; rows: Row[]; total: number; fresh?: boolean }[];

// The last list this person saw, and the groups they had opened in full. Coming back to Today shows it at once,
// as they left it, and whatever was handled since is seen leaving. `scroll` is how far down they were.
let kept: { who: string; list: Worklist; open: WorkGroupKey[]; scroll?: number } | null = null;

/** The rows of a group that are on screen: the first `limit` that are still open, and the handled ones leaving among them. */
function onScreen(rows: Row[], limit: number): Row[] {
  const out: Row[] = [];
  let open = 0;
  for (const r of rows) {
    if (!r.gone && open >= limit) break;
    out.push(r);
    if (!r.gone) open += 1;
  }
  return out;
}

/**
 * The new list. A row that is no longer in it stays in its place until it has folded away, if it was on screen.
 * A row that was not on screen before opens into place. `limit` is how many rows of a group are on screen.
 */
function merge(before: Shown | null, list: Worklist, limit: (key: WorkGroupKey) => number): Shown {
  return list.groups.map((g) => {
    const old = (before?.find((b) => b.key === g.key)?.rows ?? []).filter((r) => !r.gone);
    const seen = new Set(old.slice(0, limit(g.key)).map((r) => r.item.key));
    const has = new Set(g.items.map((i) => i.key));
    const rows: Row[] = g.items.map((item, at) => ({ item, fresh: before !== null && at < limit(g.key) && !seen.has(item.key) }));
    old.forEach((r, at) => {
      if (!has.has(r.item.key) && at < limit(g.key)) rows.splice(Math.min(at, rows.length), 0, { item: r.item, gone: true });
    });
    return { key: g.key, rows, total: g.total, fresh: before !== null && old.length === 0 && g.items.length > 0 };
  });
}

function WorkRow({ item, who, onOpen }: { item: WorkItem; who: string | null; onOpen: (item: WorkItem) => void }) {
  const client = item.client && item.client !== item.title ? item.client : null;
  return (
    <button type="button" onClick={() => onOpen(item)} className="btn flex w-full flex-col gap-x-4 gap-y-1 px-4 py-3 text-left !-outline-offset-2 hover:bg-[#fafafa] sm:flex-row sm:items-baseline">
      {who ? <span className="hidden w-20 shrink-0 truncate text-[13px] text-ink-2 sm:block">{who}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">{item.title}</span>
        {client || who ? (
          <span className={cx("block text-[13px] text-ink-3", !client && "sm:hidden")}>
            {client}
            {who ? <span className="sm:hidden">{client ? `, for ${who}` : `For ${who}`}</span> : null}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-wrap items-baseline gap-x-2 sm:block sm:text-right">
        <span className={cx("block text-[13px] font-medium tabular-nums", item.tone === "late" ? "text-bad" : item.tone === "today" ? "text-ink" : "text-ink-2")}>{item.reason}</span>
        {item.when ? <span className="block text-xs tabular-nums text-ink-3">{item.when}</span> : null}
      </span>
    </button>
  );
}

/** The VA's list for the day, across every User they serve. */
export function Today({ viewerId, users, onOpen }: { viewerId: string; users: AgentSummary[]; onOpen: (item: WorkItem) => void }) {
  const mine = kept?.who === viewerId ? kept : null;
  const [shown, setShown] = useState<Shown | null>(() => (mine ? merge(null, mine.list, (key) => (mine.open.includes(key) ? Infinity : FIRST)) : null));
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<WorkGroupKey[]>(() => mine?.open ?? []);
  const openNow = useRef(open);
  const seq = useRef(0);
  // A list that arrives at once shows no spinner at all.
  const slow = useDelayedBusy(!shown && !error);

  const load = useCallback(async () => {
    const turn = ++seq.current;
    try {
      const list = await rpc<Worklist>("vaWorklist");
      if (turn !== seq.current) return;
      kept = { who: viewerId, list, open: openNow.current, scroll: kept?.who === viewerId ? kept.scroll : undefined };
      setShown((before) => merge(before, list, (key) => (openNow.current.includes(key) ? Infinity : FIRST)));
      setError(null);
    } catch (err) {
      if (turn === seq.current) setError((err as Error).message);
    }
  }, [viewerId]);

  useEffect(() => {
    load();
    const again = () => document.visibilityState === "visible" && load();
    const id = window.setInterval(again, 30000);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  // The groups opened in full are kept with the list.
  useEffect(() => {
    if (kept?.who === viewerId) kept = { ...kept, open };
  }, [open, viewerId]);

  // Back at the row that was opened, before the new list arrives and a handled row folds.
  useLayoutEffect(() => {
    window.scrollTo({ top: kept?.who === viewerId ? (kept.scroll ?? 0) : 0, behavior: "instant" });
    if (kept) kept = { ...kept, scroll: undefined };
  }, [viewerId]);

  function openRow(item: WorkItem) {
    if (kept) kept = { ...kept, scroll: window.scrollY };
    onOpen(item);
  }

  const drop = (group: WorkGroupKey, key: string) => setShown((now) => now?.map((g) => (g.key === group ? { ...g, rows: g.rows.filter((r) => !(r.gone && r.item.key === key)) } : g)) ?? null);

  function showAll(group: WorkGroupKey) {
    openNow.current = [...openNow.current, group];
    setOpen(openNow.current);
    // The rows that were held back open into place.
    setShown((now) => now?.map((g) => (g.key === group ? { ...g, rows: g.rows.map((r, at) => (at >= FIRST ? { ...r, fresh: true } : r)) } : g)) ?? null);
  }

  // A first name is enough to tell the users apart, unless two of them share it.
  const first = (name: string) => name.split(" ")[0];
  const label = (item: WorkItem) => (users.length < 2 ? null : users.filter((u) => first(u.name) === first(item.user_name)).length > 1 ? item.user_name : first(item.user_name));

  const left = (g: Shown[number]) => g.rows.filter((r) => !r.gone).length;
  const leaving = (shown ?? []).some((g) => g.rows.some((r) => r.gone));
  const allDone = shown !== null && shown.every((g) => left(g) === 0);
  const nothingDue = shown !== null && !allDone && shown.every((g) => (g.key !== "tickets" && g.key !== "conversations") || left(g) === 0);

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="text-xl font-semibold">Today</h1>
      {error && !shown ? <ErrorNote className="mt-4" message={error} onRetry={load} /> : null}
      {slow && !shown && !error ? <Spinner /> : null}
      <Fold open={nothingDue} enter={leaving}>
        <p className="pt-4 text-sm text-ink-2">Nothing is due right now.</p>
      </Fold>
      {(shown ?? []).map((g) => {
        const limit = open.includes(g.key) ? Infinity : FIRST;
        const rows = onScreen(g.rows, limit);
        const held = left(g) - rows.filter((r) => !r.gone).length;
        // The server sends the first rows of a long group. The rest are counted, not listed.
        const beyond = Math.max(0, g.total - left(g));
        return (
          <Fold key={g.key} open={left(g) > 0} enter={g.fresh}>
            <section aria-labelledby={`today-${g.key}`} className="pt-5">
              <h2 id={`today-${g.key}`} className="flex items-baseline gap-2 text-[15px] font-semibold">
                {HEADING[g.key]}
                <span className="text-[13px] font-normal tabular-nums text-ink-3">{g.total}</span>
              </h2>
              <Card data-tour={g === shown?.find((x) => left(x) > 0) ? "today" : undefined} className="mt-2 divide-y divide-line overflow-hidden">
                {rows.map((r) => (
                  <Fold key={r.item.key} open={!r.gone} enter={r.fresh} onGone={() => drop(g.key, r.item.key)}>
                    <WorkRow item={r.item} who={label(r.item)} onOpen={openRow} />
                  </Fold>
                ))}
                {held > 0 ? (
                  <button type="button" className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-accent !-outline-offset-2 hover:bg-[#fafafa]" onClick={() => showAll(g.key)}>
                    Show {held} more
                  </button>
                ) : beyond > 0 ? (
                  <p className="px-4 py-2.5 text-[13px] tabular-nums text-ink-3">{beyond} more</p>
                ) : null}
              </Card>
            </section>
          </Fold>
        );
      })}
      <Fold open={allDone} enter={leaving}>
        <div className="pt-4">
          <Card data-tour="today-clear">
            <Empty icon={<Check className="h-5 w-5" />} title="Nothing needs you right now" />
          </Card>
        </div>
      </Fold>
    </div>
  );
}
