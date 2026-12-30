"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Clock, FileText, Pencil, Plus } from "lucide-react";
import { ApiError, rpc } from "@/lib/client/api";
import { canSayNotRight, isAnswer, typedWords, wantsWords } from "@/lib/client/asked";
import { MAYBE_DROPPED, SOURCE_LABEL, dateOnly, dateTime, dueOrder, expectedOpen, inSentence, projectLine, requestParts, toLocalInput } from "@/lib/client/format";
import { notStarted, withBack } from "@/lib/client/back";
import type { NotSent as Lost } from "@/lib/client/notSent";
import { namedAs, usedByOpening } from "@/lib/client/finished";
import { firstName, offers, sendTo, sentTo, whoActed } from "@/lib/client/who";
import { OPEN_WORK } from "@/lib/tickets";
import type { EventRow, Fact, FileRow, Project, ProjectDetail, Task } from "@/lib/types";
import { AddEventDialog } from "../AddEventDialog";
import { RowTitle } from "../Amounts";
import { ContactsDialog, ContactsLine } from "../ClientContacts";
import { DealFacts, FactRow, type NotRight } from "../DealFacts";
import { FindNotes } from "../FindNotes";
import { DeleteClientDialog, PastButton, PastLine } from "../PastClient";
import { ConfirmItems, keep as keepAnswer } from "./ConfirmItems";
import { AnswerRow, useAnswered } from "../InPlace";
import { useFixes, type Correction } from "./FixNote";
import { Latest, Summary } from "./Latest";
import { AddFile, FileItem, fileTitle } from "../FileList";
import { Badge, Button, Card, Empty, ErrorNote, Fold, IconButton, SectionTitle, Spinner, Tabs, cx, onOwnEntry, useLoad, useToast } from "../ui";
import { WrongClientDialog } from "../WrongClient";
import { Unsaved, askFor, useUnsaved, type UnsavedWords } from "./Unsaved";
import { NotSent } from "./NotSent";
import { StillNeeded, type Doubt } from "./StillNeeded";
import { FilesNotThrough } from "./RequestFiles";
import { TaskCard, TaskFormDialog, openedFromFiles } from "./TaskCard";

type Tab = "status" | "timeline" | "tasks" | "files";

/** How a conversation came in, and when. Its card holds notes, so it is not called a transcript. */
function cameOn(e: { source: string; occurred_at: string }, tz: string): string {
  const when = inSentence(dateTime(e.occurred_at, tz));
  return e.source === "transcript_upload" ? when[0].toUpperCase() + when.slice(1) : `${SOURCE_LABEL[e.source] ?? "Conversation"}, ${when}`;
}

/** When the work was or will be there, or was called off. */
function taskTime(task: Task, tz: string, vaName: string | null): { text: string; late?: boolean } | null {
  if (task.status === "suggested") return null;
  if (task.status === "delivered") return { text: `${task.no_file ? "Finished" : "Delivered"} ${inSentence(dateTime(task.delivered_at, tz))}` };
  if (task.status === "cancelled") return task.cancelled_at ? { text: `Cancelled ${inSentence(dateTime(task.cancelled_at, tz))}` } : null;
  const due = expectedOpen(task, tz);
  if (due) return { ...due, text: withBack(due.text, task, vaName, tz) };
  if (task.status === "in_progress") return { text: "In progress" };
  return task.status === "received" && !task.maybe_dropped ? { text: notStarted(task) } : null;
}

/** The same row as on home. The heading of the group says the state. */
function TaskRow({ task, tz, vaName, onOpen }: { task: Task; tz: string; vaName: string | null; onOpen: () => void }) {
  const time = taskTime(task, tz, vaName);
  return (
    <button className="btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page" onClick={onOpen}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium pointer-coarse:text-[15px] [overflow-wrap:anywhere]"><RowTitle title={task.title} parts={task.title_parts} /></span>
        {task.wrote !== undefined ? <span className="mt-0.5 block text-[13px] font-medium pointer-coarse:text-sm">{whoActed(task.wrote, vaName)} wrote</span> : null}
        {time ? <span className={cx("mt-0.5 block text-[13px] tabular-nums pointer-coarse:text-sm", time.late ? "text-warn" : "text-ink-2")}>{time.text}</span> : null}
        {task.maybe_dropped ? <span className="mt-0.5 block text-[13px] text-warn pointer-coarse:text-sm">{MAYBE_DROPPED}</span> : null}
        {OPEN_WORK.includes(task.status) ? <FilesNotThrough taskId={task.id} /> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
    </button>
  );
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
function KindLine({ project, line, onSaved, onPast }: { project: Project; line: string; onSaved: () => Promise<unknown>; /** Moves the client to past clients. True once the page shows it. */ onPast: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  // The contacts stand beside this line when there is room. The choice opens under the row they share then.
  const [shared, setShared] = useState(true);
  const row = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The question stands until it has an answer, and Other is one.
  const picked = project.deal_type === "other" ? null : project.deal_type;
  const other = picked === "neither";
  const known = picked !== null && !other;
  function toggle() {
    const at = row.current;
    const last = at?.parentElement?.lastElementChild as HTMLElement | null | undefined;
    if (!open && at && last) setShared(last.offsetTop < at.offsetTop + at.offsetHeight);
    setOpen(!open);
  }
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
  async function toPast() {
    if (busy) return;
    setBusy("past");
    if (await onPast()) setOpen(false);
    setBusy(null);
  }
  return (
    <>
      <div ref={row} className="text-[13px] pointer-coarse:text-sm">
        <button className={cx("btn inline-flex items-center gap-1 text-left pointer-coarse:min-h-11", picked ? "text-ink-3" : "font-medium text-accent pointer-coarse:text-[15px]")} aria-expanded={open} onClick={toggle}>
          {known ? line : other ? "Other" : "Buyer or seller?"}
          <ChevronDown className={cx("h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {!known && line ? <span className="ml-2 text-ink-3">{line}</span> : null}
      </div>
      <Fold open={open} enter className={cx("basis-full", shared && "order-last")}>
        <div className="py-2 text-[13px] pointer-coarse:text-sm">
          <div role="radiogroup" aria-label="Buyer or seller" className="inline-flex rounded-md border border-line-strong bg-white p-0.5">
            {KINDS.map((k) => {
              const on = (busy && busy !== "past" ? busy : picked) === k.value;
              return (
                <button key={k.value} type="button" role="radio" aria-checked={on} className={cx("btn h-8 rounded px-3.5 text-sm pointer-coarse:h-10", on ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-black/5")} onClick={() => void pick(k.value)}>
                  {k.label}
                </button>
              );
            })}
          </div>
          {failed ? (
            <p role="alert" className="mt-1.5 text-bad">
              {failed}
            </p>
          ) : null}
          {project.archived_at ? null : (
            <Button variant="link" size="sm" className="mt-2 !flex pointer-coarse:!h-11" busy={busy === "past"} onClick={() => void toPast()}>
              Move to past clients
            </Button>
          )}
        </div>
      </Fold>
    </>
  );
}

/**
 * The Requests tab. Sending and dismissing a suggestion answer where the finger was: the row gives way to one
 * line that says what happened, with Undo where it can be undone, and the list is seen getting shorter.
 */
function Requests({
  tasks,
  cancelled,
  vaName,
  tz,
  preview,
  onOpen,
  onChanged,
  settled,
  ideasFirst,
  onAskUpdate,
}: {
  tasks: Task[];
  cancelled: Task[];
  /** Her assistant's first name. */
  vaName: string | null;
  tz: string;
  preview?: boolean;
  onOpen: (id: string) => void;
  onChanged: () => Promise<unknown>;
  /** A suggestion that was sent or dismissed from inside the open request. */
  settled: Settled | null;
  /** She came for the suggestions, so the list opens at them. */
  ideasFirst?: boolean;
  /** Opens a new request for a text that she can send to this client. */
  onAskUpdate?: () => void;
}) {
  const suggested = tasks.filter((t) => t.status === "suggested");
  const soonest = (a: Task, b: Task) => dueOrder(a, tz).localeCompare(dueOrder(b, tz));
  const asking = tasks.filter((t) => t.status === "waiting").sort(soonest);
  const active = tasks.filter((t) => ["received", "in_progress"].includes(t.status)).sort(soonest);
  const toReview = tasks.filter((t) => t.status === "delivered" && !t.agent_feedback);
  const delivered = tasks.filter((t) => t.status === "delivered" && t.agent_feedback);
  const ideas = useAnswered(suggested);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  // An answer that came too late, once the list is loaded anew.
  const [late, setLate] = useState<{ task: Task; message: string } | null>(null);
  useEffect(() => {
    if (!late) return;
    const { task, message } = late;
    const now = [...tasks, ...cancelled].find((t) => t.id === task.id);
    if (now?.status !== "suggested") return ideas.settle(task.id, null, undefined, now?.status === "cancelled" ? "This request was cancelled." : now ? (vaName ? `Already sent to ${vaName}.` : "This was already sent.") : "This was dismissed, not sent.");
    // The list could not be loaded, so the page knows no better than the server's own words.
    ideas.release(task.id);
    setFailed({ id: task.id, message });
    // Runs once for each such answer, with the list as it is at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [late]);
  const [busy, setBusy] = useState<string | null>(null);
  const suggestions = useRef<HTMLElement>(null);
  const [showCancelled, setShowCancelled] = useState(false);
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

  async function run(task: Task, key: string, fn: string, done: string, undo?: () => Promise<unknown>) {
    // One at a time. The button that was pressed shows it.
    if (busy) return;
    setBusy(key);
    setFailed(null);
    ideas.hold(task);
    try {
      await rpc(fn, { task_id: task.id });
      await onChanged();
      ideas.settle(
        task.id,
        done,
        undo &&
          (async () => {
            await undo();
            await onChanged();
          }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Someone else got there first. The row goes, and a line in its place says what is true now.
        await onChanged();
        return setLate({ task, message: err.message });
      }
      ideas.release(task.id);
      setFailed({ id: task.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const items = (rows: Task[]) =>
    rows.map((t) => (
      <li key={t.id}>
        <TaskRow task={t} tz={tz} vaName={vaName} onOpen={() => onOpen(t.id)} />
      </li>
    ));
  const group = (title: string, rows: Task[]) =>
    rows.length ? (
      <section>
        <SectionTitle className="mb-2">{title}</SectionTitle>
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">{items(rows)}</ul>
        </Card>
      </section>
    ) : null;

  const problem = (t: Task) =>
    failed?.id === t.id ? (
      <p role="alert" className="px-4 pb-3 text-[13px] text-bad pointer-coarse:text-sm">
        {failed.message}
      </p>
    ) : null;

  return (
    <div className="mt-4 space-y-5">
      {onAskUpdate ? (
        <Button variant="link" className="pointer-coarse:!h-11" onClick={onAskUpdate}>
          {vaName ? `Ask ${vaName} for an update to send` : "Ask for an update to send"}
        </Button>
      ) : null}
      {tasks.length === 0 && !ideas.live ? (
        <Card>
          <Empty title={cancelled.length ? "No open requests" : "No requests yet"} />
        </Card>
      ) : null}
      {group("Needs your answer", asking)}
      {group("Ready to review", toReview)}
      <Fold as="div" open={ideas.live} onGone={ideas.sweep}>
        {/* Clear of the bar that stays at the top of the page. */}
        <section ref={suggestions} className="scroll-mt-[4.5rem]">
          {ideas.open.length ? <SectionTitle className="mb-2">{vaName ? `${vaName} can do this for you` : "Suggested follow-ups"}</SectionTitle> : null}
          <div className="space-y-2">
            {ideas.list.map((t) => (
              <AnswerRow key={t.id} answered={ideas} row={t} receiptClassName={receipt}>
                {() => (
                  <Card className="overflow-hidden">
                    <TaskRow task={t} tz={tz} vaName={vaName} onOpen={() => onOpen(t.id)} />
                    {!preview ? (
                      <div className="flex flex-wrap gap-2 px-4 pb-3">
                        {/* Outlined: several of these stand on one screen, and none of them is the one next thing. */}
                        <Button size="sm" busy={busy === `s${t.id}`} onClick={() => void run(t, `s${t.id}`, "assignTask", sentTo(vaName))}>
                          {sendTo(vaName)}
                        </Button>
                        <Button size="sm" variant="ghost" busy={busy === `d${t.id}`} onClick={() => void run(t, `d${t.id}`, "dismissTask", "Suggestion dismissed.", () => rpc("dismissTask", { task_id: t.id, undo: true }))}>
                          Dismiss
                        </Button>
                      </div>
                    ) : null}
                    {problem(t)}
                  </Card>
                )}
              </AnswerRow>
            ))}
          </div>
        </section>
      </Fold>
      {group(vaName ? `With ${vaName}` : "Your requests", active)}
      {group(delivered.every((t) => t.no_file) ? "Finished" : "Delivered", delivered)}
      {/* The same folded row as Finished on home. */}
      {cancelled.length ? (
        <Card className="overflow-hidden">
          <button className="btn flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-page" aria-expanded={showCancelled} onClick={() => setShowCancelled(!showCancelled)}>
            <span className="min-w-0 flex-1 text-sm font-medium tabular-nums pointer-coarse:text-[15px]">
              {cancelled.length} cancelled {cancelled.length === 1 ? "request" : "requests"}
            </span>
            <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", showCancelled && "rotate-180")} aria-hidden />
          </button>
          <Fold open={showCancelled} enter>
            <ul className="divide-y divide-line border-t border-line">{items(cancelled)}</ul>
          </Fold>
        </Card>
      ) : null}
    </div>
  );
}

export function AgentProject({ projectId, preview, onBack, onDeleted, onMove, openRequest, show, onRequestClosed }: { projectId: string; preview?: boolean; onBack?: () => void; /** This client is on its way to past clients, or back. Tell it how that went. */ onMove?: (past: boolean) => (went: boolean) => void; /** This client was deleted. */ onDeleted?: () => void; /** The request named in the address. */ openRequest?: string | null; /** Opens the page at the notes that wait for her answer: "notes", or the id of the one she tapped, which stands on top. "offers": at what the assistant offers, on Requests. */ show?: string | null; /** That request was closed, so the address should drop it. */ onRequestClosed?: () => void }) {
  // There is no such client, or it is not hers. Another try would find the same.
  const [missing, setMissing] = useState(false);
  const { data, error, loading, reload } = useLoad(
    () =>
      rpc<ProjectDetail>("getProject", { project_id: projectId, as_agent: true }).catch((err) => {
        setMissing(err instanceof ApiError && (err.status === 404 || err.status === 403));
        throw err;
      }),
    [projectId],
    { refreshMs: 30000 },
  );
  // A request tapped on home opens right away.
  const [tab, setTab] = useState<Tab>(openRequest || show === "offers" ? "tasks" : "status");
  const [taskId, setTaskId] = useState<string | null>(openRequest ?? null);
  // What the new request says when it opens. Null while none is being written.
  const [newTask, setNewTask] = useState<string | null>(null);
  // It asks with words about a note that could not be saved. Once it is sent, those are done.
  const [asking, setAsking] = useState<UnsavedWords | null>(null);
  const [add, setAdd] = useState(false);
  const [addAgain, setAddAgain] = useState<Lost | null>(null);
  const [openEvent, setOpenEvent] = useState<string | null>(null);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const toast = useToast();
  const [misfiled, setMisfiled] = useState<EventRow | null>(null);
  // One that nobody could read, which she takes away.
  const [dropping, setDropping] = useState<{ id: string; title: string } | null>(null);
  // A conversation that was moved or deleted folds away before the list drops it.
  const [leftId, setLeftId] = useState<string | null>(null);
  const left = (id: string, said: string) => {
    setMisfiled(null);
    setLeftId(id);
    toast(said);
  };

  const [ideasFirst, setIdeasFirst] = useState(show === "offers");
  const [settled, setSettled] = useState<Settled | null>(null);
  // Where the page opens. After that it is hers to scroll.
  const toNotes = useRef(!!show && show !== "offers");
  useLayoutEffect(() => {
    if (!toNotes.current || !data) return;
    toNotes.current = false;
    const note = data.needsInput?.some((f) => f.id === show) ? null : document.getElementById(`note-${show}`);
    note?.classList.add("flash");
    if (note) note.scrollIntoView({ block: "center" });
    else document.getElementById("to-confirm")?.scrollIntoView({ block: "start" });
  }, [data, show]);
  // What she is typing into a Fix box stays while she looks at another tab or another client.
  const fixes = useFixes(`${projectId}.notes`, data?.agent.timezone);
  const answers = useFixes(`${projectId}.confirm`, data?.agent.timezone);
  const rights = useFixes(`${projectId}.right`, data?.agent.timezone);

  const unsaved = useUnsaved(projectId);

  // The assistant went on with the conversation while she was fixing a note of it. The box that fixes an unchecked note goes with that.
  // Her words move to where the note is asked about now, or into Not right on it. Of a note that is off the page while somebody
  // checks its conversation they are kept until it is back. This holds for every note she began, not only for the one whose box is open.
  // Only one box opens, and none while she writes in another: the words that find no box stand on their own at the top of Deal status.
  const fixing = useRef(new Map<string, Fact>());
  // Whose words wait for their note. Words from an earlier visit do too, and that was said then.
  const waits = useRef<Set<string> | null>(null);
  waits.current ??= new Set(fixes.begun.filter((id) => fixes.words(id)));
  const [handed, setHanded] = useState<{ words: Record<string, string>; look: boolean } | null>(null);
  useEffect(() => {
    const away = waits.current;
    if (!data || preview || !away) return;
    const assistant = firstName(data.va?.name);
    const today = toLocalInput(null, data.agent.timezone).slice(0, 10);
    const notes = new Map([...data.facts, ...(data.historyFacts ?? []), ...(data.needsInput ?? []), ...(data.userAnswered ?? [])].map((f) => [f.id, f]));
    // The box she can write in at this moment. One whose note is off the page is not drawn.
    let box = fixes.open && notes.has(fixes.open) ? fixes.open : null;
    const elsewhere = [answers, rights].some((x) => x.open && x.begun.includes(x.open) && notes.has(x.open));
    let alone = false;
    for (const id of new Set([...(fixes.open ? [fixes.open] : []), ...fixes.begun])) {
      const note = notes.get(id);
      if (note?.unverified) {
        const before = fixing.current.get(id);
        fixing.current.set(id, note);
        // It was saved, and she had left before the answer came, or the answer was lost: the note says what is in the box now.
        // Where it said so before too, she is only back at its words, and the box stays hers.
        if (fixes.begun.includes(id) && fixes.same(note) && !(before && fixes.same(before))) {
          away.delete(id);
          fixes.stop(id);
          if (box === id) box = null;
          continue;
        }
        if (away.has(id) && !box && !elsewhere) {
          fixes.start(id);
          box = id;
        }
        if (box === id) away.delete(id);
        continue;
      }
      const before = fixing.current.get(id);
      if (!note) {
        const words = before ? !fixes.same(before) && typedWords(fixes.of(before), before, today) : fixes.words(id);
        const at = data.events.find((e) => (!before || e.id === before.event_id) && ["ready", "in_review", "escalated"].includes(e.status));
        if (words && at) {
          if (!away.has(id)) toast(`Not saved yet. ${(at.status !== "escalated" && assistant) || "Notique"} is checking this conversation. Your words are kept.`, { tone: "error" });
          away.add(id);
          continue;
        }
        if (words) {
          unsaved.add({ id, words, said: before?.statement ?? null, gone: true });
          alone = true;
        }
      }
      fixing.current.delete(id);
      away.delete(id);
      fixes.stop(id);
      if (box === id) box = null;
      if (!note || fixes.same(note)) continue;
      const typed = fixes.of(note);
      const words = typedWords(typed, note, today);
      if (!words) continue;
      const asks = data.needsInput?.includes(note);
      const free = !elsewhere && !box;
      if (asks && wantsWords(note, note.question)) {
        keepAnswer(id, words);
        setHanded((h) => ({ words: { ...h?.words, [id]: words }, look: h?.look || free }));
        box ??= id;
      } else if (free && asks) {
        answers.take(note, typed);
        box = id;
      } else if (free && data.facts.includes(note) && canSayNotRight(note)) {
        rights.take(note, typed);
        box = id;
      } else {
        unsaved.add({ id, words, said: note.statement, gone: false });
        alone = true;
        continue;
      }
      // Of a note she put right herself the name on it is hers. Who checked it is the one who submitted the conversation.
      const checked = note.confirmed_by_user ? data.events.find((e) => e.id === note.event_id)?.verified_by : note.verified_by_name;
      const who = firstName(asks ? (note.asker_left ? null : note.asked_by) : checked) ?? assistant ?? "Notique";
      toast(`Not saved, because ${who} ${asks ? "has a question about" : "just checked"} this note. Your words are still in the box.`, { tone: "error" });
    }
    if (alone) toast("Not saved. Your words are at the top of Deal status.", { tone: "error" });
    // Only when the page has something new, or another box opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, fixes.open]);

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
    if (openRequest && onRequestClosed) onOwnEntry(onRequestClosed);
  };

  const pendingCount = data?.processingEvents ?? 0;
  useEffect(() => {
    if (!pendingCount || preview) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      rpc<{ working: number; changed: boolean }>("pollProject", { project_id: projectId })
        .then((r) => {
          // Nothing is being read any more: it ended between two looks.
          if (r.changed || r.working === 0) reload(true);
        })
        .catch(() => {});
    }, 10000);
    return () => window.clearInterval(id);
  }, [pendingCount, preview, projectId, reload]);

  // Requests that a later conversation may have made unnecessary. Only the user can say.
  const doubts = useAnswered<Doubt>((data?.tasks ?? []).filter((t) => t.maybe_dropped).map(({ id, title, status, maybe_dropped }) => ({ id, title, status, after: maybe_dropped })));

  const allClients = onBack ? (
    <button className="btn -ml-1 inline-flex h-8 items-center rounded-md pr-2 text-[13px] font-medium text-accent hover:underline pointer-coarse:text-sm" onClick={onBack}>
      <ChevronLeft className="h-4 w-4" aria-hidden />
      All clients
    </button>
  ) : null;
  if (error && !data)
    return missing ? (
      <>
        {allClients}
        <ErrorNote className="mt-2" message={error} />
      </>
    ) : (
      <ErrorNote message={error} onRetry={() => reload()} />
    );
  if (loading && !data) return <Spinner />;
  if (!data) return null;

  const tz = data.agent.timezone;
  const vaName = firstName(data.va?.name);
  // What she asked for that is about no client: only requests and their files.
  const own = !!data.project.is_own;
  const update = preview || own || data.project.archived_at || !data.facts.length ? undefined : `Write an update on where things stand that I can send to ${data.project.client_name}`;
  const at = own && tab !== "files" ? "tasks" : tab;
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
    try {
      await rpc("correctFact", to ? { fact_id: fact.id, ...to } : { fact_id: fact.id, undo: true });
    } catch (err) {
      // The assistant got to the note first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await reload(true);
      throw err;
    }
    await reload(true);
  };

  // The same for a note she opened herself. One that was verified goes back to the assistant with her words.
  const notRight: NotRight = {
    fixes: rights,
    vaName,
    say: async (fact, to) => {
      if (fact.unverified && to) return correct(fact, to);
      let saved: { back?: boolean };
      try {
        // Under an answer it is the answer that is not right, and she gives another one.
        saved = await (to && isAnswer(fact) ? rpc("answerFact", { fact_id: fact.id, answer: "answer", words: to.statement, answer_at: fact.answer?.at }) : fact.unverified ? rpc("correctFact", { fact_id: fact.id, not_true: true, from_statement: fact.statement }) : rpc("answerFact", { fact_id: fact.id, answer: "not_right", from_statement: fact.statement, ...to }));
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) await reload(true);
        throw err;
      }
      await reload(true);
      return saved;
    },
    undo: async (fact) => {
      if (fact.unverified) return correct(fact, null);
      await rpc("answerFact", { fact_id: fact.id, answer: "undo" });
      await reload(true);
    },
  };

  const rename = async (name: string) => {
    await rpc("updateProject", { project_id: projectId, client_name: name });
    await reload(true);
  };

  const toPast = async () => {
    const told = onMove?.(true);
    try {
      await rpc("updateProject", { project_id: projectId, archive: true }).catch((err) => {
        told?.(false);
        throw err;
      });
      told?.(true);
      await reload(true);
      setContactsOpen(false);
      return true;
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
      return false;
    }
  };

  const firstOf = (list: Task[]) => () => {
    setTab("tasks");
    if (list.length === 1) setTaskId(list[0].id);
  };
  // Conversations that arrived and are not notes yet.
  const reading = data.pendingEvents - data.events.filter((e) => e.status === "ready" || e.status === "in_review").length;
  const hasNotes = data.facts.length > 0 || !!data.userAnswered?.length;
  // Her own words while a note is being read, so it is plain on this tab too that they were kept.
  const beingRead = data.pendingList?.map((e) => (e.text ? <p key={e.id} className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">{e.text.replace(/\n\s*\n/g, "\n")}</p> : null));
  // What waits on the user in other places. Notes to confirm are answered right below, so they are not repeated here.
  const attention: { text: string; asks?: string; action: string; go: () => void; primary?: boolean }[] = [];
  const toConfirm = [...(data.needsInput ?? [])].sort((a, b) => Number(b.id === show) - Number(a.id === show));
  // One who does not serve her any more is not named.
  const askers = Array.from(new Set(waiting.map((t) => (t.asker_left ? null : whoActed(t.asked_by, vaName)))));
  const asker = askers.length === 1 ? askers[0] : null;
  if (waiting.length) attention.push({ text: waiting.length === 1 ? (asker ? `${asker} has a question` : "A question for you") : asker ? `${asker} has ${waiting.length} questions` : `You have ${waiting.length} questions to answer`, asks: waiting.length === 1 ? waiting[0].question : undefined, action: "Answer", go: firstOf(waiting), primary: true });
  if (toReview.length) attention.push({ text: `${toReview.length} finished ${toReview.length === 1 ? "request" : "requests"}`, action: "Review", go: firstOf(toReview), primary: !waiting.length });

  // What the first line of its request says about a promise.
  const changes = new Map(data.tasks.filter((t) => t.origin_fact_id).map((t) => [t.origin_fact_id as string, requestParts(t.description).change]));
  // The note a request came from, as she corrected it.
  const correctedNote = (task: Task | null) =>
    [...data.facts, ...(data.historyFacts ?? [])].filter((f) => f.id === task?.origin_fact_id && f.corrected_from).map((f) => ({ before: f.corrected_from, statement: f.statement }));
  const openTask = taskId ? [...data.tasks, ...(data.cancelled ?? [])].find((t) => t.id === taskId) ?? null : null;
  const line = projectLine(data.facts.some((f) => f.section === "budget") ? { ...data.project, budget: null } : data.project);

  // The newest conversation. A checked one where nothing came up is passed over. One nobody has checked yet says why it gave no notes.
  const everyNote = [...data.facts, ...(data.historyFacts ?? []), ...(data.needsInput ?? []), ...(data.userAnswered ?? [])];
  const withNotes = new Set(everyNote.map((f) => f.event_id));
  const tells = (e: EventRow) => withNotes.has(e.id) || e.status === "ready" || e.status === "in_review";
  // They come with the later one first, and of two with the same time the one that was added later. The sort keeps that.
  const recent = data.events.filter((e) => e.summary || tells(e)).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  // A note that only names a person, say an inspector and a number, does not take the place of the last real talk and its summary. The person stands under People and roles.
  const onlyPeople = (e: EventRow) => e.source === "note" && withNotes.has(e.id) && everyNote.every((f) => f.event_id !== e.id || f.section === "people");
  const talk = recent.find((e) => tells(e) && !onlyPeople(e));
  const latest = (talk?.summary ? talk : recent.find(tells)) ?? recent[0];
  const wrongClient = (e: EventRow, className: string) =>
    !preview && (e.status === "ready" || e.status === "in_review" || (e.status === "submitted" && e.by_user)) ? (
      <Button variant="ghost" size="sm" className={cx(className, "!font-normal !text-ink-3")} onClick={() => setMisfiled(e)}>
        {e.by_user ? "Move or delete" : "Wrong client"}
      </Button>
    ) : null;
  // One that gave no notes here is most often about somebody else, and its summary says so. The way to move it stands right there.
  const misfit = latest && !withNotes.has(latest.id) ? wrongClient(latest, "-mb-2 -ml-3 mt-1.5") : null;
  // Conversations that are with the lead are not on this page, so the one shown is not called the latest while a newer one is.
  const newer = latest ? data.events.filter((e) => e.status === "escalated" && (e.occurred_at > latest.occurred_at || (e.occurred_at === latest.occurred_at && e.created_at > latest.created_at))).length : 0;
  // Nothing is checked yet, and the newest conversation says so. Then the single notes need not say it.
  const mixed = !latest || latest.status === "submitted" || !withNotes.has(latest.id) || data.facts.some((f) => !f.unverified);

  const top = latest ? <Latest event={latest} older={newer > 0} facts={data.facts} due={latest.due_at ?? data.pendingDue} vaName={vaName} verifiedBy={firstName(latest.verified_by) ?? (vaName ? "your assistant" : "Notique")} tz={tz} fixes={fixes} changes={changes} onCorrect={preview ? undefined : correct} misfiled={misfit} /> : null;

  // Finished work stands under the name of the one who delivered it, the newest first.
  const done = data.files.filter((f) => f.kind === "deliverable");
  const deliverer = (f: FileRow) => firstName(f.delivered_by) ?? (vaName ? "your assistant" : "Notique");
  const deliverers = Array.from(new Set(done.map(deliverer)));

  // The request a file belongs to, once above the files that share it. One with the name of the request says it itself.
  const requestAbove = (rows: FileRow[], i: number): string | null => {
    const title = data.tasks.find((t) => t.id === rows[i].task_id)?.title;
    if (!title || namedAs(fileTitle(rows[i]), title)) return null;
    const before = rows[i - 1];
    return before?.task_id === rows[i].task_id && !namedAs(fileTitle(before), title) ? null : title;
  };

  // Finished work she opens on Files is used, as it is inside its request.
  const opened = async (file: FileRow) => {
    const of = data.tasks.find((t) => t.id === file.task_id);
    if (!of || !usedByOpening(of)) return;
    try {
      await openedFromFiles(file);
      await reload(true);
    } catch {
      /* She has the work. It stays on her list until the next time she takes it. */
    }
  };

  const unread =
    data.failedUploads?.length ? (
      <div className="space-y-1.5 text-[13px] text-ink-2 pointer-coarse:text-sm [overflow-wrap:anywhere]">
        {data.failedUploads.map((f) => (
          <div key={f.id} id={`note-${f.id}`} className="rounded-lg">
            <p>
              We could not read &quot;{f.title}&quot;.{f.unreadable ? (f.by_user ? null : " Add another copy.") : ` ${vaName ?? "We"} will try again.`}
            </p>
            {f.unreadable && f.by_user && !preview ? (
              <div className="mt-1.5 flex gap-2">
                <Button size="sm" onClick={() => setAdd(true)}>
                  Add again
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDropping({ id: f.id, title: f.title })}>
                  Remove
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    ) : null;

  return (
    <div>
      {allClients}
      <div className="mt-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5">
        <div className="min-w-0 grow basis-64">
          <div className="flex items-start gap-1">
            <h1 className="min-w-0 text-xl font-semibold [overflow-wrap:anywhere]">{data.project.client_name}</h1>
            {own || preview || !data.contacts ? null : (
              // For a finger it reaches up from the line of the name, not down, where the kind and the contacts begin.
              <IconButton label="Edit client" className="-my-0.5 shrink-0 pointer-coarse:-mt-4 pointer-coarse:mb-0 pointer-coarse:h-11 pointer-coarse:w-11 pointer-coarse:pt-4" onClick={() => setContactsOpen(true)}>
                <Pencil className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>
          {own ? null : <div className="flex flex-wrap items-center gap-x-4">
            {preview ? line ? <p className="text-[13px] text-ink-3 pointer-coarse:text-sm">{line}</p> : null : <KindLine key={projectId} project={data.project} line={line} onSaved={() => reload(true)} onPast={toPast} />}
            <ContactsLine contacts={data.contacts} client={data.project.client_name} canEdit={!preview} onEdit={() => setContactsOpen(true)} user={!preview} />
          </div>}
        </div>
        {!preview ? (
          // Quiet on purpose. The one dark button on this page belongs to what waits on the user.
          <div className="flex flex-wrap gap-2">
            {own ? null : <Button data-tour="add-conversation" size="sm" className="pointer-coarse:!h-11" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdd(true)}>
              Add conversation
            </Button>}
            <Button size="sm" className="pointer-coarse:!h-11" onClick={() => setNewTask("")}>
              New request
            </Button>
          </div>
        ) : null}
      </div>
      <PastLine client={data.project} plain={preview} onChanged={() => (onMove?.(false)(true), reload(true))} open={preview ? undefined : { count: data.tasks.filter((t) => ["received", "in_progress", "waiting"].includes(t.status)).length, waits: waiting.length > 0, va: vaName, see: at === "tasks" ? undefined : () => setTab("tasks") }} />

      <Tabs
        className="mt-3"
        value={at}
        onChange={(to) => {
          fixes.tidy();
          answers.tidy();
          setIdeasFirst(false);
          setTab(to);
        }}
        tabs={[
          ...(own ? [] : [{ key: "status", label: "Deal status" }, { key: "timeline", label: "Conversations" }] as const),
          { key: "tasks", label: "Requests" },
          { key: "files", label: "Files" },
        ]}
      />

      {own || preview ? null : (
        <NotSent
          className="mt-4"
          pid={projectId}
          onAgain={(lost) => {
            setAddAgain(lost);
            setAdd(true);
          }}
        />
      )}

      {at === "status" ? (
        <Fold open={attention.length > 0 || doubts.live} onGone={doubts.sweep}>
        <Card data-tour="waiting" className="mt-4 px-4 pb-1 pt-3">
          <h2 className="text-[15px] font-semibold">Waiting on you</h2>
          <ul className="mt-1 divide-y divide-line">
            {attention.map((a) => (
              <li key={a.text} className="flex items-center justify-between gap-3 py-2.5 text-sm tabular-nums">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {a.text}
                  {a.asks ? <span className="mt-0.5 block text-ink-2">{a.asks}</span> : null}
                </span>
                {preview ? null : (
                  <Button size="sm" variant={a.primary ? "primary" : "outline"} className="shrink-0" onClick={a.go}>
                    {a.action}
                  </Button>
                )}
              </li>
            ))}
            <StillNeeded answered={doubts} vaName={vaName} preview={preview} onOpen={(d) => setTaskId(d.id)} onChanged={() => reload(true)} />
          </ul>
        </Card>
        </Fold>
      ) : null}

      {at === "status" ? (
        <div className="mt-4 space-y-4">
          {preview ? null : (
            <Unsaved
              list={unsaved.list}
              vaName={vaName}
              onAsk={(one) => {
                setAsking(one);
                setNewTask(askFor(one).title);
              }}
              onDrop={unsaved.drop}
            />
          )}
          <ConfirmItems items={toConfirm} vaName={vaName} tz={tz} fixes={answers} lead={!waiting.length && !toReview.length} preview={preview} handed={handed} onHanded={() => setHanded(null)} onChanged={() => reload(true)} />
          {/* Without any notes yet, the empty page below says the same. */}
          {reading > 0 && hasNotes ? (
            <div className="flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13px] text-accent pointer-coarse:text-sm">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div className="min-w-0">
                <p>{reading === 1 ? "Reading your new conversation." : `Reading ${reading} new conversations.`} The notes show here in a few minutes.</p>
                {beingRead}
              </div>
            </div>
          ) : null}
          {unread}
          {newer ? (
            <div className="flex items-start gap-2 rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13px] text-accent pointer-coarse:text-sm">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{newer === 1 ? "Your newer conversation is still being checked. Something here may change." : `Your ${newer} newer conversations are still being checked. Something here may change.`}</span>
            </div>
          ) : null}
          {top && misfit ? (
            <Fold key={latest.id} open={leftId !== latest.id} onGone={() => void reload(true).finally(() => setLeftId(null))}>
              {top}
            </Fold>
          ) : top}
          {/* What the assistant has not checked yet in the ones before it can be put right as well. */}
          {data.events.filter((e) => e.id !== latest?.id && (e.status === "ready" || e.status === "in_review")).map((e) => <Latest key={e.id} earlier event={e} facts={data.facts} vaName={vaName} tz={tz} fixes={fixes} changes={changes} onCorrect={preview ? undefined : correct} />)}
          {suggested.length ? (
            // Quiet, as on home: a suggestion waits for nobody.
            <p className="flex items-center justify-between gap-3 px-4 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">
              {offers(suggested.length, vaName)}
              {preview ? null : (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => {
                    setIdeasFirst(true);
                    setTab("tasks");
                  }}
                >
                  See
                </Button>
              )}
            </p>
          ) : null}
          {data.watches?.length ? (
            <Card className="px-4 pb-1 pt-3">
              <h2 className="text-[15px] font-semibold">Watching for</h2>
              <ul className="mt-1 divide-y divide-line">
                {data.watches.map((w) => (
                  <li key={w.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="tabular-nums">{w.condition}</span>
                      {w.status === "met" ? <Badge tone="ok" className="pointer-coarse:text-[13px]">Happened {inSentence(dateOnly(w.met_at, tz))}</Badge> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {!hasNotes ? (
            (toConfirm.length || data.failedUploads?.length || data.events.some((e) => e.status !== "escalated")) && reading <= 0 ? null : (
              <Card>
                <Empty
                  icon={<FileText className="h-5 w-5" />}
                  title={reading > 1 ? `Reading ${reading} conversations` : reading === 1 ? "Reading your conversation" : data.events.length ? "Notique is checking your conversation" : "No conversations yet"}
                  body={reading > 0 ? <>The notes show here in a few minutes.{beingRead}</> : undefined}
                />
              </Card>
            )
          ) : (
            <FindNotes notes={[...data.facts, ...(data.needsInput ?? []), ...(data.userAnswered ?? [])]} earlier={data.historyFacts ?? []} tz={tz} asUser>
              <DealFacts facts={data.facts} tz={tz} resolveInPlace={preview ? undefined : resolve} asUser collapsible mixed={mixed} changes={changes} replies={data.userAnswered} notRight={preview ? undefined : notRight} at={show} />
            </FindNotes>
          )}
        </div>
      ) : null}

      {at === "timeline" ? (
        <div className="mt-4 space-y-2">
          {unread ? <div className="pb-2">{unread}</div> : null}
          {data.pendingList?.map((e) => (
            <Card key={e.id} className="p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 font-medium [overflow-wrap:anywhere]">{e.title}</div>
                <Badge className="pointer-coarse:text-[13px]">Being read</Badge>
              </div>
              <div className="mt-0.5 text-xs tabular-nums text-ink-3 pointer-coarse:text-sm">
                {cameOn(e, tz)}
              </div>
              {e.text ? <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-ink-2 [overflow-wrap:anywhere]">{e.text}</p> : null}
            </Card>
          ))}
          {data.events.length === 0 && !data.pendingList?.length && !data.failedUploads?.length ? (
            <Card>
              <Empty title="No conversations yet" />
            </Card>
          ) : null}
          {data.events.map((e) => {
            const facts = [...data.facts, ...(data.historyFacts ?? [])].filter((f) => f.event_id === e.id);
            const open = openEvent === e.id;
            return (
              <Fold key={e.id} open={leftId !== e.id} onGone={() => void reload(true).finally(() => setLeftId(null))}>
                <Card className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 font-medium [overflow-wrap:anywhere]">{e.title}</div>
                    {e.status === "submitted" ? <Badge tone="ok" className="pointer-coarse:text-[13px]">Verified</Badge> : e.status === "escalated" ? null : <Badge className="pointer-coarse:text-[13px]">Not checked yet</Badge>}
                  </div>
                  <div className="mt-0.5 text-xs tabular-nums text-ink-3 pointer-coarse:text-sm">
                    {cameOn(e, tz)}
                    {e.duration_sec ? `, ${Math.max(1, Math.round(e.duration_sec / 60))} min` : ""}
                  </div>
                  {e.summary ? <Summary className="mt-2" text={e.summary} read={toLocalInput(e.occurred_at, tz).slice(0, 10)} notes={facts} /> : null}
                  {e.status === "escalated" ? (
                    <p className="mt-2 text-sm text-ink-2">Notique is checking this conversation.</p>
                  ) : (
                    <div className="mt-1 -mb-1.5 flex min-h-8 flex-wrap items-center justify-between gap-x-3 pointer-coarse:-mb-2 pointer-coarse:min-h-11">
                      {facts.length ? (
                        <Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpenEvent(open ? null : e.id)}>
                          {open ? "Hide notes" : `Show ${facts.length === 1 ? "1 note" : `${facts.length} notes`}`}
                        </Button>
                      ) : e.status !== "submitted" ? (
                        // A question can still come once it is checked.
                        <span />
                      ) : (
                        <p className="text-[13px] text-ink-3 pointer-coarse:text-sm">No new notes.</p>
                      )}
                      {wrongClient(e, "-mr-3")}
                    </div>
                  )}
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
      ) : null}

      {at === "tasks" ? (
        <Requests
          tasks={data.tasks}
          cancelled={data.cancelled ?? []}
          vaName={vaName}
          tz={tz}
          preview={preview}
          onOpen={setTaskId}
          onChanged={() => reload(true)}
          settled={settled}
          ideasFirst={ideasFirst}
          onAskUpdate={update ? () => setNewTask(update) : undefined}
        />
      ) : null}

      {tab === "files" ? (
        <div className="mt-4 space-y-5">
          {(
            [
              ...deliverers.map((name) => ({ title: `Delivered by ${name}`, rows: done.filter((f) => deliverer(f) === name) })),
              own ? { title: "Files you added", rows: data.files.filter((f) => f.kind === "attachment" && f.uploaded_role === "agent") } : { title: "Client files", rows: data.files.filter((f) => f.kind === "project"), upload: true },
            ] as { title: string; rows: FileRow[]; upload?: boolean }[]
          ).map((group) =>
            group.rows.length === 0 && !group.upload ? null : (
              <section key={group.title}>
                <div className="mb-2">
                  {group.upload && !preview ? <AddFile projectId={projectId} kind="project" allowLink onAdded={() => reload(true)} title={<SectionTitle>{group.title}</SectionTitle>} /> : <SectionTitle>{group.title}</SectionTitle>}
                </div>
                {group.rows.length === 0 ? <p className="rounded-xl border border-dashed border-line-strong bg-white px-4 py-5 text-center text-[13px] text-ink-3 pointer-coarse:text-sm">No files yet</p> : null}
                {group.rows.length ? (
                  <Card className="overflow-hidden">
                    <ul className="divide-y divide-line">
                      {group.rows.map((f, i) => (
                        <li key={f.id}>
                          {requestAbove(group.rows, i) ? <p className="px-4 pt-3 text-[13px] text-ink-2 pointer-coarse:text-sm">{requestAbove(group.rows, i)}</p> : null}
                          <FileItem file={f} tz={tz} listed unnamed={!group.upload} canDelete={!preview && f.kind !== "deliverable" && f.uploaded_role === "agent"} onDeleted={() => reload(true)} onUsed={preview || f.kind !== "deliverable" ? undefined : () => void opened(f)} />
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}
              </section>
            ),
          )}
          {own && !data.files.some((f) => f.kind === "deliverable" || (f.kind === "attachment" && f.uploaded_role === "agent")) ? <p className="rounded-xl border border-dashed border-line-strong bg-white px-4 py-5 text-center text-[13px] text-ink-3 pointer-coarse:text-sm">No files yet</p> : null}
        </div>
      ) : null}

      <TaskCard
        taskId={taskId}
        // One that home opened goes back to home.
        atAddress={taskId === openRequest}
        row={openTask}
        corrected={correctedNote(openTask)}
        vaName={vaName}
        tz={tz}
        preview={preview}
        user={data.agent.name}
        onClose={closeTask}
        onChanged={() => reload(true)}
        onSettled={(id, text, undo) => setSettled({ id, text, undo })}
      />
      <WrongClientDialog event={misfiled} canDelete={!!misfiled?.by_user} checker={vaName} onClose={() => setMisfiled(null)} onMoved={(e, client) => left(e.id, `Moved to ${client}.`)} onDeleted={(e) => left(e.id, "Conversation deleted.")} />
      <WrongClientDialog
        event={dropping ? { id: dropping.id, project_id: projectId, agent_id: data.agent.id } : null}
        canDelete
        deleting
        unread={dropping?.title}
        checker={vaName}
        onClose={() => setDropping(null)}
        onMoved={() => {}}
        onDeleted={() => {
          setDropping(null);
          toast("Removed.");
          void reload(true);
        }}
      />
      {!preview && data.contacts ? <ContactsDialog open={contactsOpen} onClose={() => setContactsOpen(false)} projectId={projectId} client={data.project.client_name} contacts={data.contacts} onChanged={() => reload(true)} onRename={rename} past={({ busy, settle, none }) => (
        <PastButton
          client={data.project}
          empty={data.empty && none}
          disabled={busy}
          onPast={async () => {
            if (await settle()) await toPast();
          }}
          onDelete={() => {
            setContactsOpen(false);
            setDeleting(true);
          }}
        />
      )} /> : null}
      <DeleteClientDialog client={data.project} open={deleting} onClose={() => setDeleting(false)} onDeleted={() => onDeleted?.()} />
      <TaskFormDialog
        open={newTask !== null}
        onClose={() => {
          setNewTask(null);
          setAsking(null);
        }}
        projectId={projectId}
        start={newTask ?? undefined}
        details={asking ? askFor(asking).details : undefined}
        update={update}
        onUnsure={() => reload(true)}
        onSaved={(t, later) => {
          if (asking) unsaved.drop(asking);
          reload(true);
          if (later) return;
          setTab("tasks");
          setTaskId(t.id);
        }}
      />
      <AddEventDialog
        heading="Add conversation"
        open={add}
        onClose={() => {
          setAdd(false);
          setAddAgain(null);
        }}
        again={addAgain}
        projects={[data.project]}
        defaultProjectId={projectId}
        onFilesAdded={() => {
          reload(true);
          setTab("files");
        }}
        onCreated={() => reload(true)}
      />
    </div>
  );
}
