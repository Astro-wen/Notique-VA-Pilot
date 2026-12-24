"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, Clock, FileAudio, FileText, Loader2, MessageSquareText, NotebookPen, Plus, Trash2 } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { SOURCE_LABEL, ago, agoWords, dateTime, fromLocalInput, remaining } from "@/lib/client/format";
import type { EventRow, QueueEvent, QueueResult, Task, VerifyBy } from "@/lib/types";
import { AddEventDialog, type AddKind } from "../AddEventDialog";
import { Badge, Button, Card, Empty, ErrorNote, Fold, IconButton, PageHeader, SectionTitle, Spinner, cx, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";
import { HeldRow } from "./HeldRow";
import { useHeld, useLiveRows } from "./live";
import { MailCard, MailSenders, useMail, weekLine } from "./MailSource";
import { TicketList, TicketRow } from "./Projects";
import { byDue } from "./ticketBits";

function DueCell({ iso, tz, by }: { iso: string | null; tz: string; by?: VerifyBy | null }) {
  const left = remaining(iso, tz);
  // Work inside it comes before the check. Its day is the one day that shows, with the reason.
  if (by?.reason) {
    return (
      <div className="tabular-nums">
        <div className={by.tone === "late" ? "font-semibold text-bad" : by.tone === "today" ? "font-semibold text-warn" : "text-ink"}>{by.reason}</div>
        <div className="text-xs text-ink-3">{by.text}</div>
      </div>
    );
  }
  if (!iso || !left) return <span className="text-ink-3">No deadline</span>;
  return (
    <div className="tabular-nums">
      <div className={left.tone === "late" ? "font-semibold text-bad" : left.tone === "soon" ? "font-semibold text-warn" : "text-ink"}>{left.text}</div>
      <div className="text-xs text-ink-3">{dateTime(iso, tz, true)}</div>
    </div>
  );
}

/* ---------- A conversation that was just handled on the Verify screen ---------- */

export interface HandledConversation {
  row: QueueEvent;
  /** What happened to it, for example "Submitted. 9 notes verified." */
  result: string;
}

let handled: (HandledConversation & { at: number }) | null = null;
/** After this long it is old news, for example when the queue was not the next page after all. */
const HANDLED_MS = 15000;

/** Verify calls this before it goes back to the queue, so the queue can show the conversation leaving. */
export function conversationHandled(next: HandledConversation) {
  handled = { ...next, at: Date.now() };
}

/* ---------- Deleting with Undo ---------- */

function useDeletes(nav: VaNav, reload: () => Promise<void>) {
  const toast = useToast();
  const { hidden, hold, undo, waiting } = useHeld();
  const { refreshCounts } = nav;
  const remove = useCallback(
    (row: QueueEvent) =>
      hold(`event:${row.id}`, null, async (how) => {
        try {
          await rpc("deleteEvent", { event_id: row.id }, how);
        } catch (err) {
          // The row is back by itself. Its Undo ended a moment ago, so the VA may be looking elsewhere.
          toast((err as Error).message, { tone: "error" });
          throw err;
        }
        refreshCounts();
        await reload().catch(() => {});
      }),
    [hold, reload, refreshCounts, toast],
  );
  const held = (row: QueueEvent) => waiting(`event:${row.id}`);
  const deleted = (row: QueueEvent) => hidden.includes(`event:${row.id}`);
  return { remove, held, deleted, putBack: (row: QueueEvent) => undo(`event:${row.id}`) };
}
type Deletes = ReturnType<typeof useDeletes>;

const eventId = (e: QueueEvent) => e.id;
const rowId = (id: string) => `conversation-${id}`;

/* ---------- Loading ---------- */

const PREPARING = ["processing", "extracting"];
/** How long a conversation that has just been prepared stays under "Being prepared" as well, with the way to open it. */
const READY_SECONDS = 12;

function useQueue(nav: VaNav) {
  const state = useLoad(() => rpc<QueueResult>("vaQueue", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const working = (state.data?.processing ?? []).filter((e) => PREPARING.includes(e.status));
  const ids = working.map((e) => e.id).join(",");
  const { reload } = state;
  const { refreshCounts } = nav;
  // The row the VA was watching says that it is ready before it goes. It is in the list to verify by then.
  const [watched, setWatched] = useState<{ ids: string; ready: string[] }>({ ids: "", ready: [] });
  const toVerify = state.data?.events;
  if (watched.ids !== ids) {
    const done = watched.ids.split(",").filter((id) => id && !ids.split(",").includes(id) && toVerify?.some((e) => e.id === id));
    setWatched({ ids, ready: [...watched.ready, ...done] });
  }
  const readyIds = watched.ready.join(",");
  useEffect(() => {
    if (!readyIds) return;
    let left = READY_SECONDS;
    // Only time the VA can see it counts.
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible" && --left <= 0) setWatched((w) => ({ ...w, ready: w.ready.filter((r) => !readyIds.split(",").includes(r)) }));
    }, 1000);
    return () => window.clearInterval(id);
  }, [readyIds]);
  const ready = (toVerify ?? []).filter((e) => watched.ready.includes(e.id));
  useEffect(() => {
    if (!ids) return;
    const id = window.setInterval(async () => {
      try {
        const rows = await rpc<EventRow[]>("pollEvents", { event_ids: ids.split(",") });
        if (rows.some((r) => !PREPARING.includes(r.status))) {
          reload(true);
          refreshCounts();
        }
      } catch {
        /* Keep polling. */
      }
    }, 6000);
    return () => window.clearInterval(id);
  }, [ids, reload, refreshCounts]);
  return { ...state, ready };
}

/* ---------- Conversations that are not in the list to verify ---------- */

function without<T>(map: Record<string, T>, id: string): Record<string, T> {
  const rest = { ...map };
  delete rest[id];
  return rest;
}

type Group = "failed" | "preparing" | "escalated";

const GROUP_TITLE: Record<Group, string> = { failed: "Could not be prepared", preparing: "Being prepared", escalated: "Escalated" };

function groupOf(e: QueueEvent): Group {
  return e.status === "failed" ? "failed" : e.status === "escalated" ? "escalated" : "preparing";
}

/** Prepared a moment ago. It is in the list to verify too. */
const isReady = (e: QueueEvent) => e.status === "ready" || e.status === "in_review";

/** One kind of conversation that is not ready to verify: failed, still being prepared, or escalated. */
function NotReady({ group, rows, nav, reload, deletes, className }: { group: Group; rows: QueueEvent[]; nav: VaNav; reload: () => Promise<void>; deletes: Deletes; className?: string }) {
  // A row that was just deleted keeps its place while Undo is on offer.
  const mine = rows.filter((e) => groupOf(e) === group && (!deletes.deleted(e) || deletes.held(e)));
  const { list, gone } = useLiveRows(mine, eventId);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  // What went wrong with a row's own button, shown on that row.
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [retried, setRetried] = useState<Record<string, boolean>>({});
  if (list.length === 0) return null;

  async function act(fn: "retryEvent" | "reopenEvent", id: string) {
    setBusy((b) => ({ ...b, [id]: true }));
    setProblem((p) => without(p, id));
    try {
      await rpc(fn, { event_id: id });
      if (fn === "retryEvent") setRetried((r) => ({ ...r, [id]: true }));
      nav.refreshCounts();
      // The button stays busy until the list shows what came of it.
      await reload();
    } catch (err) {
      setProblem((p) => ({ ...p, [id]: (err as Error).message }));
    } finally {
      setBusy((b) => without(b, id));
    }
  }

  return (
    <Card className={className}>
      <SectionTitle className="border-b border-line px-4 py-3" count={mine.filter((e) => !deletes.held(e) && !isReady(e)).length || undefined}>
        {GROUP_TITLE[group]}
      </SectionTitle>
      <ul className="divide-y divide-line">
        {list.map(({ row: e, leaving, entering }) => (
          <HeldRow key={e.id} open={!leaving} held={deletes.held(e)} text={`Deleted "${e.title}".`} onUndo={() => deletes.putBack(e)} enter={entering} onGone={() => gone(e.id)} takeFocus>
            <div id={isReady(e) ? undefined : rowId(e.id)} className="flex scroll-mb-20 scroll-mt-20 flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <div className="truncate font-medium">{e.title}</div>
                <div className="truncate text-xs text-ink-3">
                  {e.project_name}, {SOURCE_LABEL[e.source]}, added {agoWords(e.created_at, nav.agent.timezone)}
                </div>
                {group === "failed" && e.error ? (
                  <div className="mt-1 text-[13px] text-bad">
                    {retried[e.id] && !busy[e.id] ? "Tried again. " : ""}
                    {e.error}
                  </div>
                ) : null}
                {group === "escalated" && e.escalation_note ? <div className="mt-1 text-[13px] text-ink-2">{e.escalation_note}</div> : null}
                {problem[e.id] ? (
                  <div role="alert" className="mt-1 text-[13px] text-bad">
                    {problem[e.id]}
                  </div>
                ) : null}
              </div>
              {isReady(e) ? (
                <div role="status" className="flex items-center gap-3">
                  <Badge tone="ok">Ready</Badge>
                  <Button size="sm" onClick={() => nav.go("event", { id: e.id })}>
                    Verify
                  </Button>
                </div>
              ) : group === "preparing" ? (
                <Badge tone="accent">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  {e.status === "processing" ? "Transcribing" : "Writing notes"}
                </Badge>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Button size="sm" busy={!!busy[e.id]} onClick={() => act(group === "failed" ? "retryEvent" : "reopenEvent", e.id)}>
                    {group === "failed" ? "Try again" : "Return to queue"}
                  </Button>
                  <IconButton label={`Delete ${e.title}`} disabled={!!busy[e.id]} onClick={() => deletes.remove(e)}>
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              )}
            </div>
          </HeldRow>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- The list to verify ---------- */

// Conversation, received, due, notes, and the button. The two narrow widths drop what matters least.
const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 md:grid-cols-[minmax(0,1fr)_12.25rem_7.25rem_5.5rem] xl:grid-cols-[minmax(0,1fr)_5.5rem_12.25rem_7.25rem_5.5rem]";

const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : Number.MAX_SAFE_INTEGER);

/** When a conversation is due: by its own time, or from the morning of the day of the work inside it when that comes first. */
const dueFrom = (e: QueueEvent, tz: string) => Math.min(time(e.due_at), e.early ? time(fromLocalInput(`${e.early.day}T00:00`, tz)?.toISOString() ?? null) : Number.MAX_SAFE_INTEGER);

/** The check itself is due within two hours, or late. */
const pressing = (e: QueueEvent, now: number) => !!e.due_at && time(e.due_at) - now < 2 * 3600 * 1000;

/** The same order as on Today: due within two hours first, by that time, then the earliest. Conversations due at the same time keep one order, the one that came in first on top, so no row changes place between two refreshes. */
function byDeadline(tz: string) {
  const now = Date.now();
  return (a: QueueEvent, b: QueueEvent) => {
    const [one, two] = [pressing(a, now), pressing(b, now)];
    if (one !== two) return one ? -1 : 1;
    return (one ? time(a.due_at) - time(b.due_at) : dueFrom(a, tz) - dueFrom(b, tz)) || time(a.created_at) - time(b.created_at) || a.id.localeCompare(b.id);
  };
}

function ToVerify({ rows: unsorted, nav, tz, preparing }: { rows: QueueEvent[]; nav: VaNav; tz: string; preparing: number }) {
  // The order holds until the list is loaded again.
  const [rows, order] = useMemo(() => {
    const by = byDeadline(tz);
    return [[...unsorted].sort(by), by] as const;
  }, [unsorted, tz]);
  const { list, gone } = useLiveRows(rows, eventId);
  // The conversation the VA has just dealt with shows its result for a moment, then leaves.
  const [done, setDone] = useState<HandledConversation | null>(() => (handled && Date.now() - handled.at < HANDLED_MS && handled.row.agent_id === nav.agent.id && !rows.some((r) => r.id === handled?.row.id) ? handled : null));
  const [doneOpen, setDoneOpen] = useState(true);
  useEffect(() => {
    handled = null;
  }, []);
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDoneOpen(false), 900);
    return () => window.clearTimeout(id);
  }, [done]);

  if (list.length === 0 && !done) {
    return <Empty icon={<Clock className="h-5 w-5" />} title="Nothing left to verify" body={preparing ? (preparing === 1 ? "1 conversation is still being prepared." : `${preparing} conversations are still being prepared.`) : undefined} />;
  }

  const first = rows[0]?.id;
  const items: React.ReactNode[] = list.map(({ row: e, leaving, entering }) => {
    const started = e.status === "in_review" && e.resolved_count > 0;
    return (
      <Fold as="li" key={e.id} open={!leaving} enter={entering} onGone={() => gone(e.id)}>
        <div id={rowId(e.id)} className={cx(ROW, "scroll-mb-20 scroll-mt-20 py-3 hover:bg-[#fafafa]")}>
          <div className="min-w-0">
            <button className="block max-w-full text-left font-medium text-ink hover:text-accent" onClick={() => nav.go("event", { id: e.id })}>
              {e.title}
            </button>
            <div className="truncate text-xs text-ink-3">
              <button className="hover:text-accent hover:underline" onClick={() => nav.go("project", { id: e.project_id })}>
                {e.project_name}
              </button>
              , {SOURCE_LABEL[e.source]}
            </div>
          </div>
          <div className="hidden text-ink-2 tabular-nums xl:block">{ago(e.created_at, { short: true, timeZone: tz })}</div>
          <div className="col-start-1 row-start-2 md:col-start-auto md:row-start-auto">
            <DueCell iso={e.due_at} tz={tz} by={e.verify_by} />
          </div>
          <div className="hidden whitespace-nowrap text-ink-2 tabular-nums md:block">{e.fact_count === 0 ? "None" : started ? `${e.resolved_count} of ${e.fact_count} decided` : e.fact_count}</div>
          <div className="col-start-2 row-span-2 row-start-1 text-right md:col-start-auto md:row-span-1 md:row-start-auto">
            <Button size="sm" variant={e.id === first ? "primary" : "outline"} onClick={() => nav.go("event", { id: e.id })}>
              {started ? "Continue" : "Verify"}
            </Button>
          </div>
        </div>
      </Fold>
    );
  });
  if (done) {
    const e = done.row;
    // It stands where it stood.
    const at = list.filter((l) => order(l.row, e) < 0).length;
    items.splice(
      at,
      0,
      <Fold as="li" key={`done-${e.id}`} open={doneOpen} onGone={() => setDone(null)}>
        <div className={cx(ROW, "py-3")}>
          <div className="min-w-0">
            <div className="truncate font-medium text-ink-3">{e.title}</div>
            <div className="truncate text-xs text-ink-3">
              {e.project_name}, {SOURCE_LABEL[e.source]}
            </div>
          </div>
          <div role="status" className="col-span-full flex items-center gap-1.5 text-[13px] font-medium text-ok md:col-[2/-1] md:justify-end">
            <Check className="h-4 w-4 shrink-0" aria-hidden />
            {done.result}
          </div>
        </div>
      </Fold>,
    );
  }

  return (
    <>
      <div className={cx(ROW, "hidden border-b border-line py-2 text-xs font-medium text-ink-3 md:grid")}>
        <span>Conversation</span>
        <span className="hidden xl:block">Received</span>
        <span>Due</span>
        <span>Notes</span>
        <span />
      </div>
      <ul className="divide-y divide-line">{items}</ul>
    </>
  );
}

/** "1 overdue, 3 due in the next 24 hours" */
function Urgency({ stats }: { stats: QueueResult["stats"] }) {
  const parts: React.ReactNode[] = [];
  if (stats.overdue)
    parts.push(
      <span key="late" className="font-semibold text-bad">
        {stats.overdue} overdue
      </span>,
    );
  if (stats.dueSoon)
    parts.push(
      <span key="soon" className="font-semibold text-warn">
        {stats.dueSoon} due within 2 hours
      </span>,
    );
  const later = stats.dueToday - stats.dueSoon;
  if (later > 0) parts.push(<span key="today">{later} due in the next 24 hours</span>);
  if (parts.length === 0) return null;
  return <span className="text-right text-[13px] tabular-nums text-ink-3">{parts.flatMap((p, i) => (i ? [", ", p] : [p]))}</span>;
}

/** What the Add dialog needs on this page, and where the new conversation landed: that row is brought into view once it is there. */
function useAdded(nav: VaNav, reload: () => Promise<void>, data: QueueResult | null) {
  const toast = useToast();
  const fresh = useRef<string | null>(null);
  useEffect(() => {
    const id = fresh.current;
    if (!id || !data || ![...data.events, ...data.processing].some((e) => e.id === id)) return;
    fresh.current = null;
    // The row opens into its place first.
    window.setTimeout(() => {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(rowId(id))?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
    }, 400);
  }, [data]);
  return {
    userName: nav.agent.name.split(" ")[0],
    onFilesAdded: (_pid: string, n: number) => toast(n === 1 ? "File added." : `${n} files added.`),
    onCreated: (e: EventRow) => {
      fresh.current = e.id;
      void reload();
      nav.refreshCounts();
      if (e.status === "failed") toast("This could not be prepared. Try again.", { tone: "error" });
      else toast("Added to the queue.");
    },
  };
}

/** The queue shows this many open tickets, the most pressing ones. Tickets has them all. */
const MOST_TICKETS = 12;

export function Queue({ nav }: { nav: VaNav }) {
  const { data, error, reload, ready } = useQueue(nav);
  const quietReload = useCallback(() => reload(true), [reload]);
  const deletes = useDeletes(nav, quietReload);
  const added = useAdded(nav, quietReload, data);
  const [add, setAdd] = useState<AddKind | null>(null);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const rows = data?.processing ?? [];
  // The same list as Tickets, so both have the same tickets in the same order.
  const tasks = useLoad(() => rpc<Task[]>("vaTasks", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const tickets = (tasks.data ?? []).filter((t) => ["received", "in_progress", "waiting"].includes(t.status)).sort(byDue(tz, first));
  const notReady = { rows: [...rows, ...ready], nav, reload: quietReload, deletes };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Queue"
        right={
          // The dark button on this page is the first conversation to verify.
          <Button data-tour="add-conversation" icon={<Plus className="h-4 w-4" />} disabled={!data} onClick={() => setAdd("audio")}>
            Add conversation
          </Button>
        }
      />
      {!data ? (
        error ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : <Spinner />
      ) : (
        <>
          <Card className="mt-4 overflow-hidden" data-tour="queue-table">
            <SectionTitle className="border-b border-line px-4 py-3" count={data.events.length} right={<Urgency stats={data.stats} />}>
              Conversations to verify
            </SectionTitle>
            <ToVerify rows={data.events} nav={nav} tz={tz} preparing={rows.filter((e) => groupOf(e) === "preparing").length} />
          </Card>

          <NotReady className="mt-5" group="failed" {...notReady} />
          <NotReady className="mt-5" group="preparing" {...notReady} />
          <NotReady className="mt-5" group="escalated" {...notReady} />

          {tickets.length ? (
            <section className="mt-6">
              <SectionTitle
                className="mb-2"
                count={tickets.length}
                right={
                  tickets.length > MOST_TICKETS ? undefined : (
                    <Button variant="link" size="sm" onClick={() => nav.go("tasks")}>
                      All tickets
                    </Button>
                  )
                }
              >
                Open tickets
              </SectionTitle>
              <TicketList>
                {tickets.slice(0, MOST_TICKETS).map((t) => (
                  <TicketRow key={t.id} task={t} tz={tz} userFirst={first} showProject onClick={() => nav.go("project", { id: t.project_id, tab: "tickets", task: t.id })} />
                ))}
                {tickets.length > MOST_TICKETS ? (
                  <button type="button" className="btn w-full px-3 py-2.5 text-left text-[13px] font-medium tabular-nums text-accent !-outline-offset-2 hover:bg-[#fafafa]" onClick={() => nav.go("tasks")}>
                    Show all {tickets.length}
                  </button>
                ) : null}
              </TicketList>
            </section>
          ) : null}
        </>
      )}

      <AddEventDialog open={add !== null} defaultKind={add ?? undefined} onClose={() => setAdd(null)} projects={data?.projects ?? []} agentId={nav.agent.id} {...added} />
    </div>
  );
}

/* ---------- Email and uploads ---------- */

type SourceKey = keyof QueueResult["sources"];

// The same four kinds, in the same words, as the Add conversation dialog.
const SOURCE_CARDS: { kind: AddKind; keys: SourceKey[]; title: string; action: string; icon: React.ReactNode }[] = [
  { kind: "audio", keys: ["recording", "voice_memo"], title: "Recording", action: "Add recording", icon: <FileAudio className="h-5 w-5" /> },
  { kind: "transcript", keys: ["transcript_upload"], title: "Transcript", action: "Add transcript", icon: <FileText className="h-5 w-5" /> },
  { kind: "texts", keys: ["text_upload"], title: "Text messages", action: "Add text messages", icon: <MessageSquareText className="h-5 w-5" /> },
  { kind: "note", keys: ["note", "crm"], title: "Note", action: "Add note", icon: <NotebookPen className="h-5 w-5" /> },
];

export function Sources({ nav }: { nav: VaNav }) {
  const { data, error, reload, ready } = useQueue(nav);
  const quietReload = useCallback(() => reload(true), [reload]);
  const deletes = useDeletes(nav, quietReload);
  const added = useAdded(nav, quietReload, data);
  const mail = useMail(nav, () => {
    reload(true);
    nav.refreshCounts();
  });
  const [add, setAdd] = useState<AddKind | null>(null);
  const toSenders = useSearchParams().get("focus") === "senders";
  const notReady = { rows: [...(data?.processing ?? []), ...ready], nav, reload: quietReload, deletes };
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Email and uploads" />
      {error && !data ? (
        <ErrorNote className="mt-4" message={error} onRetry={() => reload()} />
      ) : !data || !mail.ready ? (
        // The page comes up whole. The Email card is known before the first card is drawn, so nothing is pushed aside later.
        <Spinner />
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SOURCE_CARDS.map((s) => {
              const count = s.keys.reduce((sum, k) => sum + (data.sources[k]?.count_week ?? 0), 0);
              const last = s.keys
                .map((k) => data.sources[k]?.last_at)
                .filter(Boolean)
                .sort()
                .pop();
              return (
                <Card key={s.title} className="flex flex-col p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page text-ink-2">{s.icon}</div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{s.title}</div>
                      <div className="text-xs tabular-nums text-ink-3">{weekLine(count, last, nav.agent.timezone)}</div>
                    </div>
                  </div>
                  <div className="mt-auto pt-4">
                    <Button size="sm" onClick={() => setAdd(s.kind)}>
                      {s.action}
                    </Button>
                  </div>
                </Card>
              );
            })}
            <MailCard mail={mail} nav={nav} week={data.sources.email} />
          </div>
          <MailSenders mail={mail} nav={nav} projects={data.projects} inView={toSenders} />
          <NotReady className="mt-5" group="failed" {...notReady} />
          <NotReady className="mt-5" group="preparing" {...notReady} />
        </>
      )}
      <AddEventDialog open={add !== null} defaultKind={add ?? undefined} onClose={() => setAdd(null)} projects={data?.projects ?? []} agentId={nav.agent.id} {...added} />
    </div>
  );
}
