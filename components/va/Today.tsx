"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { MAYBE_DROPPED, dateOnly, inSentence } from "@/lib/client/format";
import { serviceTrouble } from "@/lib/client/service";
import { NO_CLIENT } from "@/lib/ownCard";
import type { AgentSummary, WorkGroup, WorkGroupKey, WorkItem, Worklist } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { Button, Card, Empty, ErrorNote, Fold, PageHeader, SectionTitle, Spinner, cx } from "../ui";
import { DoneToday, FoldedLine, RowUser } from "./Done";
import { NewMark } from "./ticketBits";
import { FROM_VAS, openListLabel } from "./words";

const HEADING: Record<WorkGroupKey, string> = {
  messages: "New messages",
  tickets: "Tickets due",
  eta: "Needs an ETA",
  conversations: "Conversations to verify",
  failed: "Could not be prepared",
  checkins: "Check in with",
  dates: "Coming up",
  quiet: "Gone quiet",
  senders: "Who are these senders?",
  escalated: "Escalated",
  unserved: "No assistant yet",
  late: "Late",
  finished: "Finished in the last 14 days",
};

/** What is wrong. An admin sees this first, and the rest when asked for. */
const WRONG: WorkGroupKey[] = ["escalated", "unserved", "late", "failed"];

/** Rows of a group shown before "Show more". */
const FIRST = 5;

/** A row on screen. One that was handled stays for a moment so it is seen leaving. */
type Row = { item: WorkItem; gone?: boolean; fresh?: boolean };
type Shown = { key: WorkGroupKey; rows: Row[]; total: number; more: WorkGroup["more"]; fresh?: boolean }[];

// The last list this person saw, and the groups they had opened in full. Coming back to Today shows it at once,
// as they left it, and whatever was handled since is seen leaving. `scroll` is how far down they were.
let kept: { who: string; list: Worklist; open: WorkGroupKey[]; scroll?: number; /** An admin asked for all the work. */ all?: boolean } | null = null;

/** Remembers how far down Today was, for the way back. */
const markPlace = () => {
  if (kept) kept = { ...kept, scroll: window.scrollY };
};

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
    return { key: g.key, rows, total: g.total, more: g.more, fresh: before !== null && old.length === 0 && g.items.length > 0 };
  });
}

/** Whose work it is. For an admin that is the first thing to read, as it was typed. For a VA it helps to find the row. */
const Whose = ({ who, admin, names }: { who: string; admin: boolean; /** As RowUser asks. */ names: string[] }) =>
  admin ? (
    <span className="block w-40 shrink-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
      <span className="font-normal text-ink-3">User </span>
      {who}
    </span>
  ) : (
    <RowUser who={who} all={names} />
  );

function WorkRow({ item, who, admin, names, onOpen }: { item: WorkItem; who: string | null; admin: boolean; names: string[]; onOpen: (item: WorkItem) => void }) {
  const card = item.client && item.client !== item.title ? item.client : null;
  // An admin reads three names in a row, so each says who it is.
  const client = admin ? [card && (card === NO_CLIENT ? card : `Client ${card}`), item.va && `VA ${item.va}`].filter(Boolean).join(", ") : card;
  // A ticket whose ETA comes after the day the User gave. The ETA is not late yet, so that day carries the colour, as in Tickets.
  const missed = item.kind === "ticket" && item.tone === "late" && !/^(Overdue|Waiting since)/.test(item.reason);
  return (
    <button type="button" onClick={() => onOpen(item)} className="btn flex w-full flex-col gap-x-4 gap-y-1 px-4 py-3 text-left !-outline-offset-2 hover:bg-[#fafafa] sm:flex-row sm:items-baseline">
      {who ? <Whose who={who} admin={admin} names={names} /> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">
          {/* The gap belongs to the title, so a mark on a line of its own starts where the title starts. */}
          <span className={cx(item.mark && "mr-1")}><RowTitle title={item.title} parts={item.title_parts} /></span> {item.mark ? <NewMark mark={item.mark} /> : null}
        </span>
        {/* Of an answer: what was asked. */}
        {item.about ? <span className="block text-[13px] text-ink-3 [overflow-wrap:anywhere]">{item.about}</span> : null}
        {client || (who && !admin) ? (
          <span className={cx("block text-[13px] text-ink-3", !client && "sm:hidden")}>
            {client}
            {who && !admin ? <span className="sm:hidden">{client ? `, for ${who}` : `For ${who}`}</span> : null}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-wrap items-baseline gap-x-2 sm:block sm:text-right">
        <span className={cx("block text-[13px] font-medium tabular-nums", item.kind === "user" ? "text-accent" : item.tone === "late" && !missed ? "text-bad" : item.soon ? "text-warn" : item.tone === "today" || missed ? "text-ink" : "text-ink-2")}>{item.reason}</span>
        {item.new_message ? <span className="block text-xs font-medium text-warn">New message</span> : null}
        {item.back_from ? <span className="block text-xs font-medium text-warn">Back from {item.back_from}</span> : null}
        {item.maybe_dropped ? <span className="block text-xs text-warn">{MAYBE_DROPPED}</span> : null}
        {item.when ? <span className={cx("block text-xs tabular-nums", missed ? "font-medium text-warn" : "text-ink-3")}>{item.when}</span> : null}
      </span>
    </button>
  );
}

/**
 * What a User wrote on a ticket or answered on a note: her words are the row, and what they are about stands under them.
 * A request she cancelled and a file she added are rows here too, with the client under them.
 */
function MessageRow({ item, who, admin, names, onOpen }: { item: WorkItem; who: string; admin: boolean; names: string[]; onOpen: (item: WorkItem) => void }) {
  const several = (item.new_message?.count ?? 1) > 1;
  return (
    <button type="button" onClick={() => onOpen(item)} className="btn flex w-full flex-col gap-x-4 gap-y-1 px-4 py-3 text-left !-outline-offset-2 hover:bg-[#fafafa] sm:flex-row sm:items-baseline">
      <Whose who={who} admin={admin} names={names} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink [overflow-wrap:anywhere]">{item.new_message?.text ?? item.title}</span>
        {item.said ? <span className="block text-[13px] text-ink-2 [overflow-wrap:anywhere]">{item.said}</span> : null}
        {/* Words of the User too, so the client's name does not stand in front of them. */}
        {!item.new_message && item.about ? <span className="block text-[13px] text-ink-3 [overflow-wrap:anywhere]">{item.about}</span> : null}
        <span className="block text-[13px] text-ink-3">
          {admin ? null : <span className="sm:hidden">{who}, </span>}
          {item.new_message ? <RowTitle title={item.title} parts={item.title_parts} /> : item.about && item.client && item.client !== NO_CLIENT ? `Client ${item.client}` : item.client}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap items-baseline gap-x-2 sm:block sm:text-right">
        {several ? <span className="block text-[13px] font-medium tabular-nums text-ink">{item.reason}</span> : null}
        <span className={cx("block tabular-nums", several ? "text-xs text-ink-3" : "text-[13px] font-medium text-ink")}>{item.when}</span>
      </span>
    </button>
  );
}

/** The VA's list for the day, across every User they serve. */
export function Today({ viewerId, admin, users, onOpen, onList }: { viewerId: string; /** An admin sees what is wrong, not a list to work. */ admin: boolean; users: AgentSummary[]; onOpen: (item: Pick<WorkItem, "key" | "user_id" | "open">) => void; onList: (view: NonNullable<WorkGroup["more"]>["view"], userId: string) => void }) {
  const mine = kept?.who === viewerId ? kept : null;
  const [shown, setShown] = useState<Shown | null>(() => (mine ? merge(null, mine.list, (key) => (mine.open.includes(key) ? Infinity : FIRST)) : null));
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<WorkGroupKey[]>(() => mine?.open ?? []);
  const openNow = useRef(open);
  const [all, setAll] = useState(!!mine?.all);
  // Its rows open into place when they are asked for, not when the page comes back.
  const [allCame, setAllCame] = useState(false);
  const [dailyLate, setDailyLate] = useState(mine?.list.daily_late ?? null);
  const [service, setService] = useState(mine?.list.service ?? null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const turn = ++seq.current;
    try {
      const list = await rpc<Worklist>("vaWorklist");
      if (turn !== seq.current) return;
      const before = kept?.who === viewerId ? kept : null;
      kept = { who: viewerId, list, open: openNow.current, scroll: before?.scroll, all: before?.all };
      setDailyLate(list.daily_late ?? null);
      setService(list.service ?? null);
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

  function openRow(item: Pick<WorkItem, "key" | "user_id" | "open">) {
    markPlace();
    onOpen(item);
  }

  /** The rest of a long group is on the page that lists it, for one User at a time. */
  function openList(view: NonNullable<WorkGroup["more"]>["view"], userId: string) {
    markPlace();
    onList(view, userId);
  }

  const drop = (group: WorkGroupKey, key: string) => setShown((now) => now?.map((g) => (g.key === group ? { ...g, rows: g.rows.filter((r) => !(r.gone && r.item.key === key)) } : g)) ?? null);

  function showAll(group: WorkGroupKey) {
    openNow.current = [...openNow.current, group];
    setOpen(openNow.current);
    // The rows that were held back open into place.
    setShown((now) => now?.map((g) => (g.key === group ? { ...g, rows: g.rows.map((r, at) => (at >= FIRST ? { ...r, fresh: true } : r)) } : g)) ?? null);
  }

  function toggleFinished() {
    openNow.current = openNow.current.includes("finished") ? openNow.current.filter((key) => key !== "finished") : [...openNow.current, "finished"];
    setOpen(openNow.current);
  }

  // A first name is enough to tell the users apart, unless two of them share it.
  const first = (name: string) => name.split(" ")[0];
  const short = (name: string) => (users.filter((u) => first(u.name) === first(name)).length > 1 ? name : first(name));
  const label = (item: WorkItem) => (item.kind === "checkin" || item.kind === "user" ? null : admin ? item.user_name : users.length < 2 ? null : short(item.user_name));
  const names = admin ? [] : [...new Set(users.map((u) => short(u.name)))];
  const heading = (key: WorkGroupKey) => (admin && key === "escalated" ? FROM_VAS : HEADING[key]);

  const left = (g: Shown[number]) => g.rows.filter((r) => !r.gone).length;
  const leaving = (shown ?? []).some((g) => g.rows.some((r) => r.gone));
  const work = (shown ?? []).filter((g) => !admin || WRONG.includes(g.key));
  const rest = admin ? (shown ?? []).filter((g) => !WRONG.includes(g.key) && g.key !== "finished") : [];
  const finished = admin ? shown?.find((g) => g.key === "finished") : undefined;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const trouble = admin ? [...(dailyLate ? [dailyLate.since ? `The daily check has not run since ${inSentence(dateOnly(dailyLate.since, zone))}.` : "The daily check has not run yet."] : []), ...(service ? serviceTrouble(service, zone) : [])] : [];
  const allDone = shown !== null && work.every((g) => left(g) === 0) && trouble.length === 0;
  // What stands above "Coming up" is what there is to do now. So is a row under it that is due within two hours, past midnight for its User.
  const soon = (shown ?? []).some((g) => g.rows.some((r) => !r.gone && r.item.soon));
  const nothingDue = shown !== null && !admin && !allDone && !soon && shown.slice(0, shown.findIndex((g) => g.key === "dates")).every((g) => left(g) === 0);

  const part = (g: Shown[number], entering = false) => {
    const limit = open.includes(g.key) ? Infinity : FIRST;
    const rows = onScreen(g.rows, limit);
    const held = left(g) - rows.filter((r) => !r.gone).length;
    return (
      <Fold key={g.key} open={left(g) > 0} enter={g.fresh || entering}>
        <section aria-label={heading(g.key)} className="pt-5">
          <SectionTitle count={g.total}>{heading(g.key)}</SectionTitle>
          <Card data-tour={g === work.find((x) => left(x) > 0) ? "today" : undefined} className="mt-2 divide-y divide-line overflow-hidden">
            {rows.map((r) => (
              <Fold key={r.item.key} open={!r.gone} enter={r.fresh} onGone={() => drop(g.key, r.item.key)}>
                {g.key === "messages" ? <MessageRow item={r.item} who={admin ? r.item.user_name : short(r.item.user_name)} admin={admin} names={names} onOpen={openRow} /> : <WorkRow item={g.key === "failed" && r.item.when ? { ...r.item, reason: r.item.when, when: null } : r.item} who={label(r.item)} admin={admin} names={names} onOpen={openRow} />}
              </Fold>
            ))}
            {held > 0 ? (
              <button type="button" className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-accent !-outline-offset-2 hover:bg-[#fafafa]" onClick={() => showAll(g.key)}>
                Show {held} more
              </button>
            ) : (
              g.more?.users.map((u) => (
                <button key={u.user_id} type="button" className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium tabular-nums text-accent !-outline-offset-2 hover:bg-[#fafafa]" onClick={() => g.more && openList(g.more.view, u.user_id)}>
                  {openListLabel(g.more?.view ?? "tasks", short(u.user_name))}
                </button>
              ))
            )}
          </Card>
        </section>
      </Fold>
    );
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Today" />
      <div className="max-w-3xl">
        {error && !shown ? <ErrorNote className="mt-4" message={error} onRetry={load} /> : null}
        {!shown && !error ? <Spinner /> : null}
        <Fold open={nothingDue} enter={leaving}>
          <p className="pt-4 text-sm text-ink-2">Nothing is due right now.</p>
        </Fold>
        {trouble.length ? (
          <p role="status" className="mt-4 rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">
            {trouble.map((words) => (
              <span key={words} className="block">
                {words}
              </span>
            ))}
          </p>
        ) : null}
        {work.map((g) => part(g))}
        <Fold open={allDone} enter={leaving}>
          <div className="pt-4">
            <Card>
              <Empty icon={<Check className="h-5 w-5" />} title={admin ? "Nothing is late." : "Nothing needs you right now"} />
            </Card>
          </div>
        </Fold>
        {all ? rest.map((g) => part(g, allCame)) : null}
        {!all && rest.some((g) => left(g) > 0) ? (
          <Button
            variant="link"
            size="sm"
            className="mt-5"
            onClick={() => {
              setAllCame(true);
              setAll(true);
              if (kept) kept = { ...kept, all: true };
            }}
          >
            Show all work
          </Button>
        ) : null}
        {finished && left(finished) > 0 ? (
          <FoldedLine title={HEADING.finished} count={finished.total} open={open.includes("finished")} onToggle={toggleFinished}>
            <Card className="divide-y divide-line overflow-hidden">
              {finished.rows.map((r) => (r.gone ? null : <WorkRow key={r.item.key} item={r.item} who={label(r.item)} admin={admin} names={names} onOpen={openRow} />))}
            </Card>
          </FoldedLine>
        ) : null}
        {shown && !admin ? <DoneToday viewerId={viewerId} names={names} label={(name) => (users.length < 2 ? null : short(name))} onOpen={openRow} /> : null}
      </div>
    </div>
  );
}
