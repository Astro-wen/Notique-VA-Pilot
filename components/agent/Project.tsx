"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Clock, FileText, Plus } from "lucide-react";
import { ApiError, rpc } from "@/lib/client/api";
import { amountParts, type Hand } from "@/lib/client/amounts";
import { MAYBE_DROPPED, SOURCE_LABEL, changedSinceWords, correctionForUser, dateOnly, dateTime, dueOrder, expected, inSentence, projectLine, requestParts, taskState } from "@/lib/client/format";
import type { EventRow, Fact, FileRow, Project, ProjectDetail, Task } from "@/lib/types";
import { AddEventDialog } from "../AddEventDialog";
import { ContactsDialog, ContactsLine } from "../ClientContacts";
import { DealFacts, FactRow } from "../DealFacts";
import { ConfirmItems } from "./ConfirmItems";
import { AnswerRow, useAnswered, type Answered } from "../InPlace";
import { useFixes, type Correction } from "./FixNote";
import { Latest, Summary } from "./Latest";
import { AddFile, FileItem, useStanding } from "../FileList";
import { Badge, Button, Card, Empty, ErrorNote, Fold, SectionTitle, Spinner, Tabs, cx, useBackCloses, useLoad, useToast } from "../ui";
import { WrongClientDialog } from "../WrongClient";
import { StillNeeded, type Doubt } from "./StillNeeded";
import { CancelRequestDialog, TaskCard, TaskFormDialog } from "./TaskCard";

type Tab = "status" | "timeline" | "tasks" | "files";

/** What the assistant's console writes on the picture of a text or an email that asked for something. */
const FILING_NOTE = /^(Proof of request|Screenshot of the request)$/i;

/** When the work was or will be there. Nothing while the assistant waits for an answer: that comes first then. */
function taskTime(task: Task, tz: string): { text: string; late?: boolean } | null {
  if (task.status === "suggested") return task.origin_event_title ? { text: `From "${task.origin_event_title}"` } : null;
  if (task.status === "delivered") return { text: `Delivered ${inSentence(dateTime(task.delivered_at, tz))}` };
  const due = expected(task, tz);
  if (due) return due.late && task.status === "waiting" ? null : due;
  return task.status === "received" && !task.maybe_dropped ? { text: "Not started yet" } : null;
}

function TaskRow({ task, tz, onOpen, children }: { task: Task; tz: string; onOpen: () => void; children?: React.ReactNode }) {
  const time = taskTime(task, tz);
  // The heading of the group says the state. Only work that is under way has more to say.
  const state = task.status === "in_progress" ? taskState(task.status, "user") : null;
  return (
    <div className="rounded-xl border border-line bg-white p-3.5">
      <button className="btn flex w-full items-start gap-2 text-left" onClick={onOpen}>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium leading-snug">{task.title}</span>
          {time ? <span className={cx("mt-0.5 block text-[13px] tabular-nums", time.late ? "text-warn" : "text-ink-3")}>{time.text}</span> : null}
          {task.changed_count && !task.agent_feedback ? <span className="mt-0.5 block text-[13px] text-ink-3">{changedSinceWords(task)}</span> : null}
          {task.maybe_dropped ? <span className="mt-0.5 block text-[13px] text-warn">{MAYBE_DROPPED}</span> : null}
        </span>
        {state ? <Badge tone={state.tone}>{state.label}</Badge> : null}
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
      </button>
      {children}
    </div>
  );
}

/** The heading of a group of files. A file removed a moment ago is out of the count. */
function FilesTitle({ files, children }: { files: FileRow[]; children: React.ReactNode }) {
  return <SectionTitle count={useStanding(files).length}>{children}</SectionTitle>;
}

const receipt = "rounded-xl border border-line bg-white px-3.5";

/** What was asked from inside an open request, told to the row it came from. */
type Settled = { id: string; text: string; undo?: () => Promise<unknown> };

const KINDS = [
  { value: "buyer", label: "Buyer" },
  { value: "seller", label: "Seller" },
  { value: "both", label: "Both" },
  { value: "neither", label: "Other" },
] as const;

/** The line under the client's name. Tapping it opens the choice between buyer and seller right there. */
function KindLine({ project, line, onSaved }: { project: Project; line: string; onSaved: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The question stands until it has an answer, and Other is one.
  const picked = project.deal_type === "other" ? null : project.deal_type;
  const other = picked === "neither";
  const known = picked !== null && !other;
  async function pick(value: string) {
    if (busy) return;
    if (value === picked) return setOpen(false);
    setBusy(value);
    setFailed(null);
    try {
      await rpc("updateProject", { project_id: project.id, deal_type: value });
      await onSaved();
      setOpen(false);
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <div className="text-[13px]">
        <button className={cx("btn inline-flex items-center gap-1 text-left pointer-coarse:min-h-11", picked ? "text-ink-3" : "font-medium text-accent pointer-coarse:text-[15px]")} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {known ? line : other ? "Other" : "Buyer or seller?"}
          <ChevronDown className={cx("h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {!known && line ? <span className="ml-2 text-ink-3">{line}</span> : null}
      </div>
      {/* The choice opens under the whole row, which the contacts share. */}
      <Fold open={open} enter className="order-last basis-full">
        <div className="py-2 text-[13px]">
          <div className="flex gap-2" role="group" aria-label="Buyer or seller">
            {KINDS.map((k) => (
              <Button key={k.value} size="sm" busy={busy === k.value} aria-pressed={picked === k.value} className={picked === k.value ? "!border-accent !text-accent" : undefined} onClick={() => void pick(k.value)}>
                {k.label}
              </Button>
            ))}
          </div>
          {failed ? (
            <p role="alert" className="mt-1.5 text-bad">
              {failed}
            </p>
          ) : null}
        </div>
      </Fold>
    </>
  );
}

/**
 * The Requests tab. Sending, dismissing and cancelling answer where the finger was: the row gives way to one
 * line that says what happened, with Undo where it can be undone, and the list is seen getting shorter.
 */
function Requests({
  tasks,
  vaName,
  tz,
  preview,
  onOpen,
  onEdit,
  onNew,
  onChanged,
  settled,
  ideasFirst,
}: {
  tasks: Task[];
  vaName: string;
  tz: string;
  preview?: boolean;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onNew: () => void;
  onChanged: () => Promise<unknown>;
  /** A suggestion that was sent or dismissed from inside the open request. */
  settled: Settled | null;
  /** She came for the suggestions, so the list opens at them. */
  ideasFirst?: boolean;
}) {
  const suggested = tasks.filter((t) => t.status === "suggested");
  const soonest = (a: Task, b: Task) => dueOrder(a, tz).localeCompare(dueOrder(b, tz));
  // Opened from what the user promised in a conversation, and not started yet: the user can still call it off.
  const autoOpened = tasks.filter((t) => t.status === "received" && t.requested_via === "auto" && !t.is_request).sort(soonest);
  const asking = tasks.filter((t) => t.status === "waiting").sort(soonest);
  const active = tasks.filter((t) => ["received", "in_progress"].includes(t.status) && !autoOpened.includes(t)).sort(soonest);
  const toReview = tasks.filter((t) => t.status === "delivered" && !t.agent_feedback);
  const delivered = tasks.filter((t) => t.status === "delivered" && t.agent_feedback);
  const auto = useAnswered(autoOpened);
  const ideas = useAnswered(suggested);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [cancelling, setCancelling] = useState<Task | null>(null);
  const suggestions = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ideasFirst) suggestions.current?.scrollIntoView({ block: "start" });
    // Where the list opens. After that the page is hers to scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The row gives way to its line before the list behind drops it, so the line stands where the row was.
  const told = useRef<Settled | null>(settled);
  useEffect(() => {
    if (!settled || told.current === settled) return;
    told.current = settled;
    const row = tasks.find((t) => t.id === settled.id);
    if (row) {
      const undo = settled.undo;
      ideas.hold(row);
      ideas.settle(settled.id, settled.text, undo && (() => undo().then(onChanged)));
    }
    void onChanged();
    // Runs once for each answer, with the list as it is at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  async function run(list: Answered<Task>, task: Task, key: string, fn: string, done: string, undo?: () => Promise<unknown>): Promise<boolean> {
    // One at a time. The button that was pressed shows it.
    if (busy) return false;
    setBusy(key);
    setFailed(null);
    list.hold(task);
    try {
      await rpc(fn, { task_id: task.id });
      await onChanged();
      list.settle(
        task.id,
        done,
        undo &&
          (async () => {
            await undo();
            await onChanged();
          }),
      );
      return true;
    } catch (err) {
      list.release(task.id);
      setFailed({ id: task.id, message: (err as Error).message });
      // Someone else got there first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    const task = cancelling;
    // It cannot be taken back, so there is no Undo on the line.
    if (task && (await run(auto, task, `c${task.id}`, "cancelTask", "Request cancelled."))) setCancelling(null);
  }

  const group = (title: string, rows: Task[]) =>
    rows.length ? (
      <section>
        <SectionTitle count={rows.length} className="mb-2">
          {title}
        </SectionTitle>
        <div className="space-y-2">
          {rows.map((t) => (
            <TaskRow key={t.id} task={t} tz={tz} onOpen={() => onOpen(t.id)} />
          ))}
        </div>
      </section>
    ) : null;

  const problem = (t: Task) =>
    failed?.id === t.id ? (
      <p role="alert" className="mt-2 text-[13px] text-bad">
        {failed.message}
      </p>
    ) : null;

  return (
    <div className="mt-4 space-y-5">
      {tasks.length === 0 && !auto.live && !ideas.live ? (
        <Card>
          <Empty title="No requests yet" action={!preview ? <Button onClick={onNew}>New request</Button> : null} />
        </Card>
      ) : null}
      {group("Needs your answer", asking)}
      {group("Ready to review", toReview)}
      <Fold as="div" open={auto.live} onGone={auto.sweep}>
        <section data-tour="auto-opened">
          {auto.open.length ? (
            <SectionTitle count={auto.open.length} className="mb-2">
              Promised to your client
            </SectionTitle>
          ) : null}
          <div className="space-y-2">
            {auto.list.map((t) => (
              <AnswerRow key={t.id} answered={auto} row={t} receiptClassName={receipt}>
                {() => (
                  <TaskRow task={t} tz={tz} onOpen={() => onOpen(t.id)}>
                    <p className="mt-1.5 line-clamp-2 text-[13px] text-ink-2">{cardText(t.description, t)}</p>
                    {!preview ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => onEdit(t.id)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setFailed(null);
                            setCancelling(t);
                          }}
                        >
                          Cancel request
                        </Button>
                      </div>
                    ) : null}
                  </TaskRow>
                )}
              </AnswerRow>
            ))}
          </div>
        </section>
      </Fold>
      <Fold as="div" open={ideas.live} onGone={ideas.sweep}>
        {/* Clear of the bar that stays at the top of the page. */}
        <section ref={suggestions} className="scroll-mt-[4.5rem]">
          {ideas.open.length ? (
            <SectionTitle count={ideas.open.length} className="mb-2">
              Suggested follow-ups
            </SectionTitle>
          ) : null}
          <div className="space-y-2">
            {ideas.list.map((t) => (
              <AnswerRow key={t.id} answered={ideas} row={t} receiptClassName={receipt}>
                {() => (
                  <TaskRow task={t} tz={tz} onOpen={() => onOpen(t.id)}>
                    <p className="mt-1.5 line-clamp-2 text-[13px] text-ink-2">{cardText(t.description, t)}</p>
                    {!preview ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {/* Outlined: several of these stand on one screen, and none of them is the one next thing. */}
                        <Button size="sm" busy={busy === `s${t.id}`} onClick={() => void run(ideas, t, `s${t.id}`, "assignTask", `Sent to ${vaName}.`)}>
                          Send to {vaName}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => onEdit(t.id)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" busy={busy === `d${t.id}`} onClick={() => void run(ideas, t, `d${t.id}`, "dismissTask", "Suggestion dismissed.", () => rpc("dismissTask", { task_id: t.id, undo: true }))}>
                          Dismiss
                        </Button>
                      </div>
                    ) : null}
                    {problem(t)}
                  </TaskRow>
                )}
              </AnswerRow>
            ))}
          </div>
        </section>
      </Fold>
      {group(`With ${vaName}`, active)}
      {group("Delivered", delivered)}
      <CancelRequestDialog open={!!cancelling} vaName={vaName} busy={!!cancelling && busy === `c${cancelling.id}`} error={cancelling && failed?.id === cancelling.id ? failed.message : null} onClose={() => setCancelling(null)} onConfirm={() => void cancel()} />
    </div>
  );
}

/** Under the title of a card: the newest words of the promise when a later conversation or her correction gave it some, else the request. */
function cardText(description: string, task: Hand): ReactNode {
  const { change, request } = requestParts(description);
  if (!change) return request;
  if (!/^[^\s:]{1,60} (?:changed the day from|set the day to) /.test(change)) return correctionForUser(change);
  // A day moved by hand: the request, and where it is certain the old day struck with the new one behind it, as in the opened request.
  const from = description.length - description.slice(description.indexOf("\n") + 1).trimStart().length;
  const parts = amountParts(description, null, [], undefined, task);
  return parts.map((p, i) => {
    const start = parts.slice(0, i).reduce((n, q) => n + q.text.length, 0);
    const text = p.text.slice(Math.max(0, from - start));
    if (!text) return null;
    return p.now ? (
      <span key={i} className="tabular-nums">
        <s className="text-ink-3">{text}</s> {p.now}
      </span>
    ) : (
      text
    );
  });
}

export function AgentProject({ projectId, preview, onBack, openRequest, suggestions, onRequestClosed }: { projectId: string; preview?: boolean; onBack?: () => void; /** The request named in the address. */ openRequest?: string | null; /** Opens the requests at the suggested ones. */ suggestions?: boolean; /** That request was closed, so the address should drop it. */ onRequestClosed?: () => void }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectDetail>("getProject", { project_id: projectId, as_agent: true }), [projectId], { refreshMs: 30000 });
  // A request tapped on home opens right away.
  const [tab, setTab] = useState<Tab>(openRequest || suggestions ? "tasks" : "status");
  const [taskId, setTaskId] = useState<string | null>(openRequest ?? null);
  const [editFirst, setEditFirst] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [add, setAdd] = useState(false);
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [misfiled, setMisfiled] = useState<EventRow | null>(null);
  // A conversation that was moved or deleted folds away before the list drops it.
  const [leftId, setLeftId] = useState<string | null>(null);
  const left = (id: string, said: string) => {
    setMisfiled(null);
    setLeftId(id);
    toast(said);
  };

  const [ideasFirst, setIdeasFirst] = useState(!!suggestions && !openRequest);
  const [settled, setSettled] = useState<Settled | null>(null);
  // What she is typing into a Fix box stays while she looks at another tab or another client.
  const fixes = useFixes(`${projectId}.notes`, data?.agent.timezone);
  const answers = useFixes(`${projectId}.confirm`, data?.agent.timezone);

  // Closing the request takes it out of the address. The person stays on Requests, where it was.
  const shownProject = useRef(projectId);
  useEffect(() => {
    const another = shownProject.current !== projectId;
    shownProject.current = projectId;
    if (openRequest) {
      setTab("tasks");
      setTaskId(openRequest);
    } else if (another) {
      setTab("status");
      setTaskId(null);
    }
  }, [projectId, openRequest]);

  const closeTask = () => {
    setTaskId(null);
    setEditFirst(false);
    if (openRequest) onRequestClosed?.();
  };
  // Opened from this page: Back closes it and stays here. One that home opened goes back to home.
  useBackCloses(!!taskId && taskId !== openRequest, closeTask);

  const pendingCount = data?.processingEvents ?? 0;
  useEffect(() => {
    if (!pendingCount || preview) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      rpc<{ changed: boolean }>("pollProject", { project_id: projectId })
        .then((r) => {
          if (r.changed) reload(true);
        })
        .catch(() => {});
    }, 10000);
    return () => window.clearInterval(id);
  }, [pendingCount, preview, projectId, reload]);

  // Requests that a later conversation may have made unnecessary. Only the user can say.
  const doubts = useAnswered<Doubt>((data?.tasks ?? []).filter((t) => t.maybe_dropped).map(({ id, title, maybe_dropped }) => ({ id, title, after: maybe_dropped })));

  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;

  const tz = data.agent.timezone;
  const vaName = data.va?.name.split(" ")[0] ?? "your assistant";
  const suggested = data.tasks.filter((t) => t.status === "suggested");
  const waiting = data.tasks.filter((t) => t.status === "waiting");
  const toReview = data.tasks.filter((t) => t.status === "delivered" && !t.agent_feedback);

  // The row answers where it stands, so this only has to make the change and show the page as it now is.
  const resolve = async (fact: Fact, undo: boolean) => {
    await rpc("resolveFact", { fact_id: fact.id, undo: undo || undefined });
    await reload(true);
  };
  // A number or a date the user puts right before the assistant has checked the conversation. Null takes it back.
  const correct = async (fact: Fact, to: Correction | null) => {
    let answer: { requests?: number };
    try {
      answer = await rpc<{ requests?: number }>("correctFact", to ? { fact_id: fact.id, ...to } : { fact_id: fact.id, undo: true });
    } catch (err) {
      // The assistant got to the note first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await reload(true);
      throw err;
    }
    await reload(true);
    return answer;
  };

  const firstOf = (list: Task[]) => () => {
    setTab("tasks");
    if (list.length === 1) setTaskId(list[0].id);
  };
  const who = vaName === "your assistant" ? "Your assistant" : vaName;
  // Conversations that arrived and are not notes yet.
  const reading = data.pendingEvents - data.events.filter((e) => e.status !== "submitted").length;
  // What waits on the user in other places. Notes to confirm are answered right below, so they are not repeated here.
  const attention: { text: string; action: string; go: () => void; primary?: boolean }[] = [];
  const toConfirm = data.needsInput ?? [];
  if (waiting.length) attention.push({ text: `${who} has ${waiting.length === 1 ? "a question" : `${waiting.length} questions`} for you`, action: "Answer", go: firstOf(waiting), primary: true });
  if (toReview.length) attention.push({ text: `${toReview.length} finished ${toReview.length === 1 ? "request is" : "requests are"} ready to review`, action: "Review", go: firstOf(toReview), primary: !waiting.length });
  if (suggested.length)
    attention.push({
      text: `${suggested.length} suggested ${suggested.length === 1 ? "follow-up" : "follow-ups"} from your conversations`,
      action: "See suggestions",
      go: () => {
        setIdeasFirst(true);
        setTab("tasks");
      },
    });

  // What the first line of its request says about a promise.
  const changes = new Map(data.tasks.filter((t) => t.origin_fact_id).map((t) => [t.origin_fact_id as string, requestParts(t.description).change]));
  // The note a request came from, as she corrected it.
  const correctedNote = (task: Task | null) =>
    [...data.facts, ...(data.historyFacts ?? [])].filter((f) => f.id === task?.origin_fact_id && f.corrected_from).map((f) => ({ before: f.corrected_from, statement: f.statement }));
  const openTask = taskId ? data.tasks.find((t) => t.id === taskId) ?? null : null;
  const line = projectLine(data.facts.some((f) => f.section === "budget") ? { ...data.project, budget: null } : data.project);

  // The newest conversation that added something to the profile, not a call where nothing came up.
  const withNotes = new Set([...data.facts, ...(data.historyFacts ?? [])].map((f) => f.event_id));
  const recent = data.events.filter((e) => e.summary).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const latest = recent.find((e) => withNotes.has(e.id)) ?? recent[0];
  // Nothing is checked yet, and the newest conversation says when it will be. Then the single notes need not say it.
  const mixed = !latest || latest.status === "submitted" || data.facts.some((f) => !f.unverified);

  const byDay = new Map<string, EventRow[]>();
  for (const e of data.events) {
    const key = dateOnly(e.occurred_at, tz);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }

  return (
    <div>
      {onBack ? (
        <button className="btn -ml-1 inline-flex h-8 items-center rounded-md pr-2 text-[13px] font-medium text-accent hover:underline" onClick={onBack}>
          <ChevronLeft className="h-4 w-4" aria-hidden />
          All clients
        </button>
      ) : null}
      <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5">
        <div className="min-w-0 grow basis-64">
          <h1 className="text-xl font-semibold">{data.project.client_name}</h1>
          <div className="flex flex-wrap items-center gap-x-4">
            {preview ? line ? <p className="text-[13px] text-ink-3">{line}</p> : null : <KindLine key={projectId} project={data.project} line={line} onSaved={() => reload(true)} />}
            <ContactsLine contacts={data.contacts} client={data.project.client_name} canEdit={!preview} onEdit={() => setContactsOpen(true)} user={!preview} />
          </div>
        </div>
        {!preview ? (
          // Quiet on purpose. The one dark button on this page belongs to what waits on the user.
          <div className="flex gap-2">
            <Button data-tour="add-conversation" size="sm" className="pointer-coarse:!h-11" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdd(true)}>
              Add conversation
            </Button>
            <Button size="sm" className="pointer-coarse:!h-11" onClick={() => setNewTask(true)}>
              New request
            </Button>
          </div>
        ) : null}
      </div>

      <Tabs
        className="mt-3"
        value={tab}
        onChange={(to) => {
          fixes.tidy();
          answers.tidy();
          setIdeasFirst(false);
          setTab(to);
        }}
        tabs={[
          { key: "status", label: "Deal status", tour: "tab-status" },
          { key: "timeline", label: "Conversations", tour: "tab-timeline" },
          { key: "tasks", label: "Requests", count: suggested.length + waiting.length + toReview.length, tour: "tab-tasks" },
          { key: "files", label: "Files", tour: "tab-files" },
        ]}
      />

      {!preview && tab === "status" ? (
        <Fold open={attention.length > 0 || doubts.live} onGone={doubts.sweep}>
        <Card data-tour="waiting" className="mt-4 px-4 pb-1 pt-3">
          <h2 className="text-[15px] font-semibold">Waiting on you</h2>
          <ul className="mt-1 divide-y divide-line">
            {attention.map((a) => (
              <li key={a.text} className="flex items-center justify-between gap-3 py-2.5 text-sm tabular-nums">
                <span>{a.text}</span>
                <Button size="sm" variant={a.primary ? "primary" : "outline"} className="shrink-0" onClick={a.go}>
                  {a.action}
                </Button>
              </li>
            ))}
            <StillNeeded answered={doubts} vaName={vaName} onOpen={(d) => setTaskId(d.id)} onChanged={() => reload(true)} />
          </ul>
        </Card>
        </Fold>
      ) : null}

      {tab === "status" ? (
        <div className="mt-4 space-y-4">
          <ConfirmItems items={toConfirm} who={who} tz={tz} fixes={answers} lead={!waiting.length && !toReview.length} preview={preview} onChanged={() => reload(true)} />
          {/* Without any notes yet, the empty page below says the same. */}
          {reading > 0 && data.facts.length ? (
            <div className="flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13px] text-[#2f55cc]">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{reading === 1 ? "Reading your new conversation." : `Reading ${reading} new conversations.`} The notes show here in a few minutes.</span>
            </div>
          ) : null}
          {!preview && data.failedUploads?.length ? (
            <p className="text-[13px] text-ink-2 [overflow-wrap:anywhere]">
              We could not read {data.failedUploads.length === 1 ? `"${data.failedUploads[0].title}"` : `${data.failedUploads.length} files`}. {who} will try again.
            </p>
          ) : null}
          {latest ? <Latest event={latest} facts={data.facts} due={latest.due_at ?? data.pendingDue} who={who} verifiedBy={data.lastVerified ? data.lastVerified.by.split(" ")[0] || "your assistant" : null} tz={tz} fixes={fixes} changes={changes} onCorrect={preview ? undefined : correct} /> : null}
          {data.watches?.length ? (
            <Card className="px-4 pb-1 pt-3">
              <h2 className="text-[15px] font-semibold">{who} is watching for</h2>
              <ul className="mt-1 divide-y divide-line">
                {data.watches.map((w) => (
                  <li key={w.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="tabular-nums">{w.condition}</span>
                      {w.status === "met" ? <Badge tone="ok">Happened {inSentence(dateOnly(w.met_at, tz))}</Badge> : null}
                    </div>
                    {w.status === "met" ? <p className="mt-0.5 text-[13px] text-ink-3">A follow-up is on its way under Requests.</p> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {data.facts.length === 0 && !data.userAnswered?.length ? (
            (toConfirm.length || data.events.length) && reading <= 0 ? null : (
              <Card>
                <Empty
                  icon={<FileText className="h-5 w-5" />}
                  title={reading > 1 ? `Reading ${reading} conversations` : reading === 1 ? "Reading your conversation" : "No conversations yet"}
                  body={reading > 0 ? "The notes show here in a few minutes." : undefined}
                />
              </Card>
            )
          ) : (
            <DealFacts facts={data.facts} tz={tz} resolveInPlace={preview ? undefined : resolve} asUser collapsible mixed={mixed} changes={changes} replies={data.userAnswered} />
          )}
        </div>
      ) : null}

      {tab === "timeline" ? (
        <div className="mt-4 space-y-5">
          {data.pendingList?.length ? (
            <div>
              <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-ink-2">
                <span className="h-2 w-2 rounded-full bg-warn" />
                Being read
              </div>
              <div className="space-y-2">
                {data.pendingList.map((e) => (
                  <Card key={e.id} className="p-3.5">
                    <div className="text-sm font-medium">{e.title}</div>
                    <p className="mt-0.5 text-[13px] tabular-nums text-ink-3">
                      {SOURCE_LABEL[e.source as keyof typeof SOURCE_LABEL] ?? "Conversation"}, {inSentence(dateOnly(e.occurred_at, tz))}
                    </p>
                  </Card>
                ))}
              </div>
            </div>
          ) : null}
          {data.events.length === 0 && !data.pendingList?.length ? (
            <Card>
              <Empty title="No conversations yet" />
            </Card>
          ) : null}
          {Array.from(byDay.entries()).map(([day, events]) => (
            <div key={day}>
              <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-ink-2">
                <span className="h-2 w-2 rounded-full bg-accent" />
                {day}
              </div>
              <div className="space-y-2 border-l border-line pl-4 ml-[3px]">
                {events.map((e) => {
                  const facts = [...data.facts, ...(data.historyFacts ?? [])].filter((f) => f.event_id === e.id);
                  const open = openEvent === e.id;
                  return (
                    <Fold key={e.id} open={leftId !== e.id} onGone={() => void reload(true).finally(() => setLeftId(null))}>
                    <Card className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium">{e.title}</div>
                          <div className="text-xs tabular-nums text-ink-3">
                            {SOURCE_LABEL[e.source]}
                            {", "}
                            {inSentence(dateTime(e.occurred_at, tz))}
                            {e.duration_sec ? `, ${Math.max(1, Math.round(e.duration_sec / 60))} min` : ""}
                          </div>
                        </div>
                        {e.status === "submitted" ? <Badge tone="ok">Verified</Badge> : null}
                      </div>
                      {e.summary ? <Summary className="mt-2" text={e.summary} notes={facts} /> : null}
                      {facts.length && !open ? (
                        <ul className="mt-2 space-y-1">
                          {facts.slice(0, 3).map((f) => (
                            <li key={f.id} className="flex gap-2 text-sm text-ink-2">
                              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-3" />
                              <span className={f.resolved_at ? "text-ink-3" : undefined}>
                                {f.statement}
                                {f.resolved_at ? " (no longer current)" : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <div className="mt-2 flex items-center justify-between gap-3 pointer-coarse:-mb-2 pointer-coarse:mt-1">
                        {facts.length ? (
                          <Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpenEvent(open ? null : e.id)}>
                            {open ? "Show less" : facts.length > 3 ? `Show all ${facts.length} notes` : "Show sources"}
                          </Button>
                        ) : (
                          <p className="text-[13px] text-ink-3">No new notes.</p>
                        )}
                        {!preview && (e.status === "ready" || e.status === "in_review") ? (
                          <Button variant="ghost" size="sm" className="-mr-3 !font-normal !text-ink-3" onClick={() => setMisfiled(e)}>
                            Wrong client
                          </Button>
                        ) : null}
                      </div>
                      {open ? (
                        <div className="mt-1 divide-y divide-line">
                          {facts.map((f) => (
                            <FactRow key={f.id} fact={f} tz={tz} asUser sourced mixed={mixed} change={changes.get(f.id)} />
                          ))}
                        </div>
                      ) : null}
                    </Card>
                    </Fold>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "tasks" ? (
        <Requests
          tasks={data.tasks}
          vaName={vaName}
          tz={tz}
          preview={preview}
          onOpen={setTaskId}
          onEdit={(id) => {
            setEditFirst(true);
            setTaskId(id);
          }}
          onNew={() => setNewTask(true)}
          onChanged={() => reload(true)}
          settled={settled}
          ideasFirst={ideasFirst}
        />
      ) : null}

      {tab === "files" ? (
        <div className="mt-4 space-y-5">
          {(
            [
              { title: `Delivered by ${vaName}`, rows: data.files.filter((f) => f.kind === "deliverable") },
              { title: "Client files", rows: data.files.filter((f) => f.kind === "project"), upload: true },
              { title: "Attached to requests", rows: data.files.filter((f) => f.kind === "attachment") },
            ] as { title: string; rows: FileRow[]; upload?: boolean }[]
          ).map((group) =>
            group.rows.length === 0 && !group.upload ? null : (
              <section key={group.title}>
                <div className="mb-2">
                  {group.upload && !preview ? <AddFile projectId={projectId} kind="project" allowLink onAdded={() => reload(true)} title={<FilesTitle files={group.rows}>{group.title}</FilesTitle>} /> : <FilesTitle files={group.rows}>{group.title}</FilesTitle>}
                </div>
                <div className="space-y-2">
                  {group.rows.length === 0 ? <p className="rounded-xl border border-dashed border-line-strong bg-white px-4 py-5 text-center text-[13px] text-ink-3">No files yet</p> : null}
                  {group.rows.map((f, i) => (
                    <div key={f.id}>
                    {/* The request a file belongs to, once above the files that share it. */}
                    {f.task_id && group.rows[i - 1]?.task_id !== f.task_id && data.tasks.find((t) => t.id === f.task_id) ? <p className="mb-1 text-[13px] text-ink-2">{data.tasks.find((t) => t.id === f.task_id)?.title}</p> : null}
                    {/* How the assistant filed it is not for the user. */}
                    <FileItem file={FILING_NOTE.test(f.note ?? "") ? { ...f, note: null } : f} canDelete={!preview && f.kind !== "deliverable" && f.uploaded_role === "agent"} onDeleted={() => reload(true)} />
                    </div>
                  ))}
                </div>
              </section>
            ),
          )}
        </div>
      ) : null}

      <TaskCard
        taskId={taskId}
        row={openTask}
        corrected={correctedNote(openTask)}
        vaName={vaName}
        tz={tz}
        preview={preview}
        startEditing={editFirst}
        onClose={closeTask}
        onChanged={() => reload(true)}
        onSettled={(id, text, undo) => setSettled({ id, text, undo })}
      />
      <WrongClientDialog event={misfiled} canDelete={!!misfiled?.by_user} onClose={() => setMisfiled(null)} onMoved={(e, client) => left(e.id, `Moved to ${client}.`)} onDeleted={(e) => left(e.id, "Conversation deleted.")} />
      {!preview && data.contacts ? <ContactsDialog open={contactsOpen} onClose={() => setContactsOpen(false)} projectId={projectId} client={data.project.client_name} contacts={data.contacts} onChanged={() => reload(true)} /> : null}
      <TaskFormDialog
        open={newTask}
        onClose={() => setNewTask(false)}
        projectId={projectId}
        onSaved={(t) => {
          reload(true);
          toast(`Sent to ${vaName}.`);
          setTab("tasks");
          setTaskId(t.id);
        }}
      />
      <AddEventDialog
        heading="Add conversation"
        open={add}
        onClose={() => setAdd(false)}
        projects={[data.project]}
        defaultProjectId={projectId}
        onFilesAdded={(_pid, n) => {
          reload(true);
          setTab("files");
          toast(n === 1 ? "File added." : `${n} files added.`);
        }}
        onCreated={() => reload(true)}
      />
    </div>
  );
}
