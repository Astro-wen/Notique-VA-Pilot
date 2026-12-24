"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Clock, FileText, Plus } from "lucide-react";
import { ApiError, rpc } from "@/lib/client/api";
import { SOURCE_LABEL, dateOnly, dateTime, projectLine } from "@/lib/client/format";
import type { EventRow, Fact, ProjectDetail, Task } from "@/lib/types";
import { AddEventDialog } from "../AddEventDialog";
import { ContactsDialog, ContactsLine } from "../ClientContacts";
import { DealFacts, FactRow } from "../DealFacts";
import { ConfirmItems } from "./ConfirmItems";
import { AnswerRow, useAnswered, type Answered } from "../InPlace";
import { Latest, inSentence } from "./Latest";
import { AddFile, FileItem } from "../FileList";
import { Badge, Button, Card, Empty, ErrorNote, Fold, Spinner, Tabs, useLoad, useToast } from "../ui";
import { AGENT_STATUS, TaskCard, TaskFormDialog } from "./TaskCard";
import { Coach, TOURS } from "../Coach";

type Tab = "status" | "timeline" | "tasks" | "files";

function TaskRow({ task, tz, onOpen, children }: { task: Task; tz: string; onOpen: () => void; children?: React.ReactNode }) {
  const status = AGENT_STATUS[task.status] ?? AGENT_STATUS.suggested;
  return (
    <div className="rounded-xl border border-line bg-white p-3.5">
      <button className="flex w-full items-start gap-2 text-left" onClick={onOpen}>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium leading-snug">{task.title}</span>
          <span className="mt-0.5 block text-xs tabular-nums text-ink-3">
            {task.status === "suggested"
              ? task.origin_event_title
                ? `From ${task.origin_event_title}`
                : task.category
              : task.status === "delivered"
                ? `Delivered ${inSentence(dateTime(task.delivered_at, tz))}`
                : task.eta
                  ? `Expected ${inSentence(dateTime(task.eta, tz))}`
                  : task.assigned_at
                    ? `${task.requested_via === "auto" ? "Opened" : "Sent"} ${inSentence(dateTime(task.assigned_at, tz))}, waiting for a delivery time`
                    : "Waiting for a delivery time"}
          </span>
        </span>
        {task.status !== "suggested" ? <Badge tone={status.tone}>{status.label}</Badge> : null}
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
      </button>
      {children}
    </div>
  );
}

const receipt = "rounded-xl border border-line bg-white px-3.5";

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
}: {
  tasks: Task[];
  vaName: string;
  tz: string;
  preview?: boolean;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onNew: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const suggested = tasks.filter((t) => t.status === "suggested");
  // Opened from what the user promised in a conversation, and not started yet: the user can still call it off in one tap.
  const autoOpened = tasks.filter((t) => t.status === "received" && t.requested_via === "auto");
  const active = tasks.filter((t) => ["received", "in_progress", "waiting"].includes(t.status) && !autoOpened.includes(t));
  const delivered = tasks.filter((t) => t.status === "delivered");
  const auto = useAnswered(autoOpened);
  const ideas = useAnswered(suggested);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);

  async function run(list: Answered<Task>, task: Task, key: string, fn: string, done: string, undo?: () => Promise<unknown>) {
    // One at a time. The button that was pressed shows it.
    if (busy) return;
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
    } catch (err) {
      list.release(task.id);
      setFailed({ id: task.id, message: (err as Error).message });
      // Someone else got there first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await onChanged();
    } finally {
      setBusy(null);
    }
  }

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
          <Empty title="No requests yet" body="Follow-up work suggested from your conversations shows here." action={!preview ? <Button onClick={onNew}>Submit a request</Button> : null} />
        </Card>
      ) : null}
      <Fold as="div" open={auto.live} onGone={auto.sweep}>
        <section data-tour="auto-opened">
          {auto.open.length ? (
            <>
              <h2 className="text-sm font-semibold tabular-nums">Opened from your conversations ({auto.open.length})</h2>
              <p className="mb-2 mt-0.5 text-[13px] text-ink-2">
                You promised these to your client, so {vaName} already has them. Cancel any you do not need.
              </p>
            </>
          ) : null}
          <div className="space-y-2">
            {auto.list.map((t) => (
              <AnswerRow key={t.id} answered={auto} row={t} receiptClassName={receipt}>
                {() => (
                  <TaskRow task={t} tz={tz} onOpen={() => onOpen(t.id)}>
                    <p className="mt-1.5 line-clamp-2 text-[13px] text-ink-2">{t.description}</p>
                    {!preview ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => onEdit(t.id)}>
                          Edit
                        </Button>
                        {/* It cannot be taken back, so the button says the whole of what it does. */}
                        <Button size="sm" variant="ghost" busy={busy === `c${t.id}`} onClick={() => void run(auto, t, `c${t.id}`, "cancelTask", "Request cancelled.")}>
                          Cancel request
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
      <Fold as="div" open={ideas.live} onGone={ideas.sweep}>
        <section>
          {ideas.open.length ? <h2 className="mb-2 text-sm font-semibold tabular-nums">Suggested for you ({ideas.open.length})</h2> : null}
          <div className="space-y-2">
            {ideas.list.map((t) => (
              <AnswerRow key={t.id} answered={ideas} row={t} receiptClassName={receipt}>
                {() => (
                  <TaskRow task={t} tz={tz} onOpen={() => onOpen(t.id)}>
                    <p className="mt-1.5 line-clamp-2 text-[13px] text-ink-2">{t.description}</p>
                    {!preview ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" variant="primary" busy={busy === `s${t.id}`} onClick={() => void run(ideas, t, `s${t.id}`, "assignTask", `Sent to ${vaName}.`)}>
                          Send to {vaName}
                        </Button>
                        <Button size="sm" onClick={() => onEdit(t.id)}>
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
      {delivered.length ? (
        <section>
          <h2 className="mb-2 text-sm font-semibold tabular-nums">Delivered ({delivered.length})</h2>
          <div className="space-y-2">
            {delivered.map((t) => (
              <TaskRow key={t.id} task={t} tz={tz} onOpen={() => onOpen(t.id)}>
                {!t.agent_feedback ? <p className="mt-1.5 text-[13px] font-medium text-accent">Ready for your review</p> : null}
              </TaskRow>
            ))}
          </div>
        </section>
      ) : null}
      {active.length ? (
        <section>
          <h2 className="mb-2 text-sm font-semibold tabular-nums">
            Sent to {vaName} ({active.length})
          </h2>
          <div className="space-y-2">
            {active.map((t) => (
              <TaskRow key={t.id} task={t} tz={tz} onOpen={() => onOpen(t.id)} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function AgentProject({ projectId, preview, onBack, openRequest }: { projectId: string; preview?: boolean; onBack?: () => void; openRequest?: string | null }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectDetail>("getProject", { project_id: projectId, as_agent: true }), [projectId], { refreshMs: 30000 });
  // Arriving from Submit a request opens that request, so it is clear where it went.
  const [tab, setTab] = useState<Tab>(openRequest ? "tasks" : "status");
  const [taskId, setTaskId] = useState<string | null>(openRequest ?? null);
  const [editFirst, setEditFirst] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [add, setAdd] = useState(false);
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const [contactsOpen, setContactsOpen] = useState(false);

  useEffect(() => {
    setTab("status");
    setTaskId(null);
  }, [projectId]);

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

  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;

  const tz = data.agent.timezone;
  const vaName = data.va?.name.split(" ")[0] ?? "your assistant";
  const suggested = data.tasks.filter((t) => t.status === "suggested");
  // Opened from what the user promised in a conversation, and not started yet: the user can still call it off in one tap.
  const autoOpened = data.tasks.filter((t) => t.status === "received" && t.requested_via === "auto");
  const active = data.tasks.filter((t) => ["received", "in_progress", "waiting"].includes(t.status) && !autoOpened.includes(t));
  const delivered = data.tasks.filter((t) => t.status === "delivered");
  const needsAnswer = active.filter((t) => t.status === "waiting").length;
  const unreviewed = delivered.filter((t) => !t.agent_feedback).length;

  // The row answers where it stands, so this only has to make the change and show the page as it now is.
  const resolve = async (fact: Fact, undo: boolean) => {
    await rpc("resolveFact", { fact_id: fact.id, undo: undo || undefined });
    await reload(true);
  };
  // A number or a date the user puts right before the assistant has checked the conversation. Null takes it back.
  const correct = async (fact: Fact, statement: string | null) => {
    try {
      await rpc("correctFact", statement === null ? { fact_id: fact.id, undo: true } : { fact_id: fact.id, statement });
    } catch (err) {
      // The assistant got to the note first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await reload(true);
      throw err;
    }
    await reload(true);
  };

  const firstOf = (list: Task[]) => () => {
    setTab("tasks");
    if (list.length === 1) setTaskId(list[0].id);
  };
  const waiting = active.filter((t) => t.status === "waiting");
  const toReview = delivered.filter((t) => !t.agent_feedback);
  const who = vaName === "your assistant" ? "Your assistant" : vaName;
  // What waits on the user in other places. Items to confirm are answered right below, so they are not repeated here.
  const attention: { text: string; action: string; go: () => void; primary?: boolean }[] = [];
  const toConfirm = data.needsInput ?? [];
  if (waiting.length) attention.push({ text: `${who} has ${waiting.length === 1 ? "a question" : `${waiting.length} questions`} for you`, action: "Answer", go: firstOf(waiting), primary: true });
  if (toReview.length) attention.push({ text: `${toReview.length} finished ${toReview.length === 1 ? "request is" : "requests are"} ready to review`, action: "Review", go: firstOf(toReview), primary: !waiting.length });
  if (autoOpened.length) attention.push({ text: `${autoOpened.length === 1 ? "1 request was" : `${autoOpened.length} requests were`} opened for ${vaName} from what you promised`, action: "See requests", go: () => setTab("tasks") });
  if (suggested.length) attention.push({ text: `${suggested.length} suggested ${suggested.length === 1 ? "follow-up" : "follow-ups"} from your conversations`, action: "See suggestions", go: () => setTab("tasks") });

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
          All Projects
        </button>
      ) : null}
      <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5">
        <div className="min-w-0 grow basis-64">
          <h1 className="text-xl font-semibold">{data.project.client_name}</h1>
          <p className="text-[13px] text-ink-3">{projectLine(data.facts.some((f) => f.section === "budget") ? { ...data.project, budget: null } : data.project)}</p>
          <ContactsLine contacts={data.contacts} canEdit={!preview} onEdit={() => setContactsOpen(true)} />
        </div>
        {!preview ? (
          // Quiet on purpose. The one dark button on this page belongs to what waits on the user.
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setNewTask(true)}>
              Submit a request
            </Button>
            <Button data-tour="add-conversation" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdd(true)}>
              Add conversation
            </Button>
          </div>
        ) : null}
      </div>

      <Tabs
        className="mt-3"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "status", label: "Deal status", tour: "tab-status" },
          { key: "timeline", label: "Timeline", tour: "tab-timeline" },
          { key: "tasks", label: "Requests", count: suggested.length + needsAnswer + unreviewed, tour: "tab-tasks" },
          { key: "files", label: "Files", tour: "tab-files" },
        ]}
      />

      {!preview && tab === "status" && attention.length ? (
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
          </ul>
        </Card>
      ) : null}

      {tab === "status" ? (
        <div className="mt-4 space-y-4">
          {(() => {
            const unchecked = data.events.filter((e) => e.status !== "submitted").length;
            const reading = data.pendingEvents - unchecked;
            return reading > 0 ? (
              <div className="flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13px] text-[#2f55cc]">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{reading === 1 ? "Reading your new conversation." : `Reading ${reading} new conversations.`} The notes show here in a few minutes.</span>
              </div>
            ) : null;
          })()}
          {!preview && data.failedUploads?.length ? (
            <div className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-[13px] text-bad">
              We could not read {data.failedUploads.length === 1 ? `"${data.failedUploads[0].title}"` : `${data.failedUploads.length} uploads`}. {who} will try again. If it was the wrong file, add the right one.
            </div>
          ) : null}
          <ConfirmItems items={toConfirm} tz={tz} vaName={vaName} preview={preview} onChanged={() => reload(true)} />
          {(() => {
            // The newest conversation that added something to the profile, not a call where nothing came up.
            const withNotes = new Set([...data.facts, ...(data.historyFacts ?? [])].map((f) => f.event_id));
            const recent = [...data.events].filter((e) => e.summary).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
            const latest = recent.find((e) => withNotes.has(e.id)) ?? recent[0];
            if (!latest) return null;
            return <Latest event={latest} facts={data.facts} due={latest.due_at ?? data.pendingDue} who={who} verifiedBy={data.lastVerified?.by.split(" ")[0]} tz={tz} onCorrect={preview ? undefined : correct} />;
          })()}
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
          {data.facts.length === 0 ? (
            toConfirm.length && !data.pendingEvents ? null : (
              <Card>
                <Empty
                  icon={<FileText className="h-5 w-5" />}
                  title={data.pendingEvents ? "Reading your conversation" : "Nothing added yet"}
                  body={data.pendingEvents ? "The notes show here in a few minutes." : "Add a recording, a transcript or a text thread."}
                  action={!preview && !data.pendingEvents ? <Button onClick={() => setAdd(true)}>Add conversation</Button> : null}
                />
              </Card>
            )
          ) : (
            <DealFacts facts={data.facts} tz={tz} resolveInPlace={preview ? undefined : resolve} asUser collapsible />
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
                    <Card key={e.id} className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium">{e.title}</div>
                          <div className="text-xs tabular-nums text-ink-3">
                            {SOURCE_LABEL[e.source]}
                            {e.source === "email" && e.source_name ? `, ${e.source_name.toLowerCase()}` : ""}, {inSentence(dateTime(e.occurred_at, tz))}
                            {e.duration_sec ? `, ${Math.max(1, Math.round(e.duration_sec / 60))} min` : ""}
                          </div>
                        </div>
                        {e.status === "submitted" ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}
                      </div>
                      {e.summary ? <p className="mt-2 text-sm text-ink-2">{e.summary}</p> : null}
                      {facts.length && !open ? (
                        <ul className="mt-2 space-y-1">
                          {facts.slice(0, 3).map((f) => (
                            <li key={f.id} className="flex gap-2 text-sm text-ink-2">
                              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ink-3" />
                              <span className={f.resolved_at ? "text-ink-3" : undefined}>
                                {f.statement}
                                {f.resolved_at ? " (done or updated since)" : ""}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {facts.length ? (
                        <button className="mt-2 text-[13px] font-medium text-accent hover:underline" aria-expanded={open} onClick={() => setOpenEvent(open ? null : e.id)}>
                          {open ? "Show less" : facts.length > 3 ? `Show all ${facts.length} notes` : "Show sources"}
                        </button>
                      ) : (
                        <p className="mt-2 text-[13px] text-ink-3">Nothing new came out of this one.</p>
                      )}
                      {open ? (
                        <div className="mt-1 divide-y divide-line">
                          {facts.map((f) => (
                            <FactRow key={f.id} fact={f} tz={tz} />
                          ))}
                        </div>
                      ) : null}
                    </Card>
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
        />
      ) : null}

      {tab === "files" ? (
        <div className="mt-4 space-y-5">
          {(
            [
              { title: `Delivered by ${vaName}`, rows: data.files.filter((f) => f.kind === "deliverable"), empty: "Finished work shows here." },
              { title: "Project files", rows: data.files.filter((f) => f.kind === "project"), empty: `Add documents ${vaName} should have, such as disclosures or a buyer questionnaire.`, upload: true },
              { title: "Attached to requests", rows: data.files.filter((f) => f.kind === "attachment"), empty: "" },
            ] as const
          ).map((group) =>
            group.rows.length === 0 && !group.empty ? null : (
              <section key={group.title}>
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-sm font-semibold">{group.title}</h2>
                  {"upload" in group && !preview ? <AddFile projectId={projectId} kind="project" allowLink onAdded={() => reload(true)} /> : null}
                </div>
                <div className="space-y-2">
                  {group.rows.length === 0 ? <p className="rounded-xl border border-dashed border-line-strong bg-white px-4 py-5 text-center text-[13px] text-ink-3">{group.empty}</p> : null}
                  {group.rows.map((f) => (
                    <div key={f.id}>
                    {f.task_id && data.tasks.find((t) => t.id === f.task_id) ? <p className="mb-1 text-xs text-ink-3">For: {data.tasks.find((t) => t.id === f.task_id)?.title}</p> : null}
                    <FileItem file={f} canDelete={!preview && f.kind !== "deliverable" && f.uploaded_role === "agent"} onDeleted={() => reload(true)} />
                    </div>
                  ))}
                </div>
              </section>
            ),
          )}
        </div>
      ) : null}

      {!preview ? <Coach name="agent-project" steps={TOURS.agentProject} /> : null}
      <TaskCard taskId={taskId} vaName={vaName} tz={tz} preview={preview} startEditing={editFirst} onClose={() => { setTaskId(null); setEditFirst(false); }} onChanged={() => reload(true)} />
      {!preview && data.contacts ? <ContactsDialog open={contactsOpen} onClose={() => setContactsOpen(false)} projectId={projectId} contacts={data.contacts} onChanged={() => reload(true)} /> : null}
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
        onFilesAdded={(pid, n) => {
          // Saved to a project created in the dialog: go there instead of staying on this one.
          if (pid !== projectId) return window.location.assign(`/agent?project=${pid}`);
          reload(true);
          setTab("files");
          toast(n === 1 ? "File added." : `${n} files added.`);
        }}
        onCreated={(e) => {
          if (e.project_id !== projectId) return window.location.assign(`/agent?project=${e.project_id}`);
          reload(true);
          toast(e.status === "failed" ? `We could not read it: ${e.error}` : "Received. The notes show here in a few minutes.", e.status === "failed" ? { tone: "error" } : undefined);
        }}
      />
    </div>
  );
}
