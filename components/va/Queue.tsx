"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock, FileAudio, FileText, Loader2, MessageSquareText, NotebookPen, Plus, Trash2 } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { CHANNEL_LABEL, SOURCE_LABEL, TASK_STATUS_LABEL, ago, dateTime, remaining, taskNo } from "@/lib/client/format";
import type { EventRow, QueueEvent, QueueResult } from "@/lib/types";
import { AddEventDialog, type AddKind } from "../AddEventDialog";
import { Badge, Button, Card, Empty, ErrorNote, Fold, IconButton, SectionTitle, Spinner, cx, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";
import { useHeld, useLiveRows } from "./live";
import { MailCard, MailSenders, useMail, weekLine } from "./MailSource";
import { Coach, TOURS } from "../Coach";

function DueCell({ iso, tz }: { iso: string | null; tz: string }) {
  const left = remaining(iso);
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

let handled: HandledConversation | null = null;

/** Verify calls this before it goes back to the queue, so the queue can show the conversation leaving. */
export function conversationHandled(next: HandledConversation) {
  handled = next;
}

/* ---------- Deleting with Undo ---------- */

function useDeletes(nav: VaNav, reload: () => Promise<void>) {
  const { hidden, hold } = useHeld();
  const { refreshCounts } = nav;
  const remove = useCallback(
    (row: QueueEvent) =>
      hold(`event:${row.id}`, `Deleted "${row.title}".`, async () => {
        await rpc("deleteEvent", { event_id: row.id });
        refreshCounts();
        await reload();
      }),
    [hold, reload, refreshCounts],
  );
  return { hidden, remove };
}

const eventId = (e: QueueEvent) => e.id;

/* ---------- Loading ---------- */

const PREPARING = ["processing", "extracting"];

function useQueue(nav: VaNav) {
  const state = useLoad(() => rpc<QueueResult>("vaQueue", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const working = (state.data?.processing ?? []).filter((e) => PREPARING.includes(e.status));
  const ids = working.map((e) => e.id).join(",");
  const { reload } = state;
  const { refreshCounts } = nav;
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
  return state;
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

/** One kind of conversation that is not ready to verify: failed, still being prepared, or escalated. */
function NotReady({ group, rows, nav, reload, onDelete, className }: { group: Group; rows: QueueEvent[]; nav: VaNav; reload: () => Promise<void>; onDelete: (row: QueueEvent) => void; className?: string }) {
  const mine = rows.filter((e) => groupOf(e) === group);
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
      <SectionTitle className="border-b border-line px-4 py-3">
        {GROUP_TITLE[group]}
        {mine.length > 1 ? <span className="ml-1.5 font-normal tabular-nums text-ink-3">{mine.length}</span> : null}
      </SectionTitle>
      <ul className="divide-y divide-line">
        {list.map(({ row: e, leaving, entering }) => (
          <Fold as="li" key={e.id} open={!leaving} enter={entering} onGone={() => gone(e.id)}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <div className="truncate font-medium">{e.title}</div>
                <div className="truncate text-xs text-ink-3">
                  {e.project_name}, {SOURCE_LABEL[e.source]}, added {ago(e.created_at).toLowerCase()}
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
              {group === "preparing" ? (
                <Badge tone="accent">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  {e.status === "processing" ? "Transcribing" : "Writing notes"}
                </Badge>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Button size="sm" busy={!!busy[e.id]} onClick={() => act(group === "failed" ? "retryEvent" : "reopenEvent", e.id)}>
                    {group === "failed" ? "Try again" : "Return to queue"}
                  </Button>
                  <IconButton label={`Delete ${e.title}`} disabled={!!busy[e.id]} onClick={() => onDelete(e)}>
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              )}
            </div>
          </Fold>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- The list to verify ---------- */

// Conversation, received, due, notes, and the button. The two narrow widths drop what matters least.
const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 md:grid-cols-[minmax(0,1fr)_9.5rem_6.5rem_5.5rem] xl:grid-cols-[minmax(0,1fr)_5.5rem_9.5rem_6.5rem_5.5rem]";

const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : Number.MAX_SAFE_INTEGER);

/** Earliest deadline first. Conversations due at the same time keep one order, the one that came in first on top, so no row changes place between two refreshes. */
function byDeadline(a: QueueEvent, b: QueueEvent): number {
  return time(a.due_at) - time(b.due_at) || time(a.created_at) - time(b.created_at) || a.id.localeCompare(b.id);
}

function ToVerify({ rows: unsorted, nav, tz, preparing }: { rows: QueueEvent[]; nav: VaNav; tz: string; preparing: number }) {
  const rows = useMemo(() => [...unsorted].sort(byDeadline), [unsorted]);
  const { list, gone } = useLiveRows(rows, eventId);
  // The conversation the VA has just dealt with shows its result for a moment, then leaves.
  const [done, setDone] = useState<HandledConversation | null>(() => (handled && handled.row.agent_id === nav.agent.id && !rows.some((r) => r.id === handled?.row.id) ? handled : null));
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
        <div className={cx(ROW, "py-3 hover:bg-[#fafafa]")}>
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
          <div className="hidden text-ink-2 tabular-nums xl:block">{ago(e.created_at)}</div>
          <div className="col-start-1 row-start-2 md:col-start-auto md:row-start-auto">
            <DueCell iso={e.due_at} tz={tz} />
          </div>
          <div className="hidden text-ink-2 tabular-nums md:block">{e.fact_count === 0 ? "None" : started ? `${e.resolved_count} of ${e.fact_count} decided` : e.fact_count}</div>
          <div className="col-start-2 row-span-2 row-start-1 text-right md:col-start-auto md:row-span-1 md:row-start-auto">
            <Button size="sm" variant={e.id === first ? "primary" : "outline"} className={e.id === first ? "border border-transparent" : undefined} onClick={() => nav.go("event", { id: e.id })}>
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
    const at = list.filter((l) => byDeadline(l.row, e) < 0).length;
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

function useAdded(nav: VaNav, reload: () => Promise<void>) {
  const toast = useToast();
  return {
    onFilesAdded: (_pid: string, n: number) => toast(n === 1 ? "File added. It is under Projects, Documents." : `${n} files added. They are under Projects, Documents.`),
    onCreated: (e: EventRow) => {
      void reload();
      nav.refreshCounts();
      // Where the new conversation lands can be far down the page, so the answer comes to the VA.
      if (e.status === "failed") toast(e.error ? `Could not be prepared. ${e.error}` : "Could not be prepared.", { tone: "error" });
      else toast("Added. It will show in the queue when it is ready.");
    },
  };
}

export function Queue({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useQueue(nav);
  const quietReload = useCallback(() => reload(true), [reload]);
  const { hidden, remove } = useDeletes(nav, quietReload);
  const added = useAdded(nav, quietReload);
  const [add, setAdd] = useState<AddKind | null>(null);
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const tz = data.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const notReady = data.processing.filter((e) => !hidden.includes(`event:${e.id}`));
  const preparing = notReady.filter((e) => groupOf(e) === "preparing").length;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Queue</h1>
        {/* The dark button on this page is the first conversation to verify. */}
        <Button data-tour="add-conversation" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd("audio")}>
          Add conversation
        </Button>
      </div>

      <NotReady className="mt-4" group="failed" rows={notReady} nav={nav} reload={quietReload} onDelete={remove} />

      <Card className="mt-4 overflow-hidden" data-tour="queue-table">
        <SectionTitle className="border-b border-line px-4 py-3" right={<Urgency stats={data.stats} />}>
          Conversations to verify
        </SectionTitle>
        <ToVerify rows={data.events} nav={nav} tz={tz} preparing={preparing} />
      </Card>

      <NotReady className="mt-5" group="preparing" rows={notReady} nav={nav} reload={quietReload} onDelete={remove} />
      <NotReady className="mt-5" group="escalated" rows={notReady} nav={nav} reload={quietReload} onDelete={remove} />
      <Coach name="va-home" steps={TOURS.vaHome} primary />

      {data.ticketsDue.length ? (
        <Card className="mt-5">
          <SectionTitle
            className="border-b border-line px-4 py-3"
            right={
              <Button variant="link" size="sm" onClick={() => nav.go("tasks")}>
                All tickets
              </Button>
            }
          >
            Open tickets
          </SectionTitle>
          <ul className="divide-y divide-line">
            {data.ticketsDue.map((t) => (
              <li key={t.id}>
                <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#fafafa]" onClick={() => nav.go("project", { id: t.project_id, tab: "tickets", task: t.id })}>
                  <span className="w-14 shrink-0 font-mono text-xs tabular-nums text-ink-3">{taskNo(t.number)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{t.title}</span>
                    <span className="block truncate text-xs text-ink-3">
                      {t.project_name}, {t.requested_via === "auto" ? `promised by ${first}` : t.requested_via === "watch" ? "opened by a watch" : t.requested_via && t.requested_via !== "in_app" ? `asked by ${CHANNEL_LABEL[t.requested_via]?.toLowerCase() ?? t.requested_via}` : "asked in the app"}
                    </span>
                  </span>
                  <Badge tone={t.status === "waiting" ? "warn" : t.status === "received" ? "accent" : "neutral"}>{TASK_STATUS_LABEL[t.status]}</Badge>
                  <span className="hidden w-40 text-right text-xs tabular-nums sm:block">{t.eta ? <span className={remaining(t.eta)?.tone === "late" ? "font-semibold text-bad" : "text-ink-2"}>ETA {dateTime(t.eta, tz)}</span> : <span className="font-medium text-warn">ETA not set</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <AddEventDialog open={add !== null} defaultKind={add ?? undefined} onClose={() => setAdd(null)} projects={data.projects} agentId={nav.agent.id} {...added} />
    </div>
  );
}

/* ---------- Data sources ---------- */

type SourceKey = keyof QueueResult["sources"];

// The same four kinds, in the same words, as the Add conversation dialog.
const SOURCE_CARDS: { kind: AddKind; keys: SourceKey[]; title: string; body: string; action: string; icon: React.ReactNode }[] = [
  { kind: "audio", keys: ["recording", "voice_memo"], title: "Recording", body: "Audio or video of a meeting, a call or a voice memo.", action: "Upload recording", icon: <FileAudio className="h-5 w-5" /> },
  { kind: "transcript", keys: ["transcript_upload"], title: "Transcript", body: "A .vtt, .txt or .docx file, or pasted text.", action: "Add transcript", icon: <FileText className="h-5 w-5" /> },
  { kind: "texts", keys: ["text_upload"], title: "Text messages", body: "Screenshots or a pasted thread.", action: "Add text messages", icon: <MessageSquareText className="h-5 w-5" /> },
  { kind: "note", keys: ["note", "crm"], title: "Written note", body: "A recap you type, or a note copied from a CRM.", action: "Write note", icon: <NotebookPen className="h-5 w-5" /> },
];

export function Sources({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useQueue(nav);
  const quietReload = useCallback(() => reload(true), [reload]);
  const { hidden, remove } = useDeletes(nav, quietReload);
  const added = useAdded(nav, quietReload);
  const mail = useMail(nav, () => {
    reload(true);
    nav.refreshCounts();
  });
  const [add, setAdd] = useState<AddKind | null>(null);
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  // The page comes up whole. The Email card is known before the first card is drawn, so nothing is pushed aside later.
  if ((loading && !data) || (data && !mail.ready)) return <Spinner />;
  if (!data) return null;
  const notReady = data.processing.filter((e) => !hidden.includes(`event:${e.id}`));
  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-xl font-semibold">Data sources</h1>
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
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page text-ink-2">{s.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{s.title}</div>
                  <div className="text-xs tabular-nums text-ink-3">{weekLine(count, last)}</div>
                </div>
              </div>
              <p className="mt-3 flex-1 text-[13px] text-ink-2">{s.body}</p>
              <Button className="mt-4 self-start" size="sm" onClick={() => setAdd(s.kind)}>
                {s.action}
              </Button>
            </Card>
          );
        })}
        <MailCard mail={mail} nav={nav} week={data.sources.email} />
      </div>
      <MailSenders mail={mail} nav={nav} projects={data.projects} />
      <NotReady className="mt-5" group="failed" rows={notReady} nav={nav} reload={quietReload} onDelete={remove} />
      <NotReady className="mt-5" group="preparing" rows={notReady} nav={nav} reload={quietReload} onDelete={remove} />
      <AddEventDialog open={add !== null} defaultKind={add ?? undefined} onClose={() => setAdd(null)} projects={data.projects} agentId={nav.agent.id} {...added} />
    </div>
  );
}
