"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { FileText, ImagePlus, Link2, Loader2, Pause, Pencil, Play, Send, Trash2 } from "lucide-react";
import { SEND_MS, rpc, uploadFile } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { CHANNEL_LABEL, FEEDBACK_LABEL, clock, dateOnly, dateTime, fromLocalInput, inSentence, minutes, remaining, taskNo, taskState, toLocalInput, tzAbbr, withoutHour } from "@/lib/client/format";
import { deliveryRounds, earlierLabel } from "@/lib/client/rounds";
import { REASON_MAX } from "@/lib/cancelled";
import { SEVERAL } from "@/lib/several";
import { lastWord, questionIn } from "@/lib/lastWord";
import { NONE, NO_CLIENT } from "@/lib/ownCard";
import { CLOSED, OPEN_WORK, RUN_KEPT_MS } from "@/lib/tickets";
import { sameTry, type Try } from "@/lib/client/tries";
import { TASK_CATEGORIES, type FileRow, type Task, type TaskDetail, type TaskMessage } from "@/lib/types";
import { AddFile, FileItem, fileTitle } from "../FileList";
import { Amounts } from "../Amounts";
import { ChangedAfter } from "../ChangedAfter";
import { useSession } from "../Session";
import { TaskThread, Linked } from "../TaskThread";
import { Badge, Button, ErrorNote, Field, Fold, IconButton, Input, Modal, Restored, Select, Spinner, Textarea, cx, useDelayedBusy, useLoad, useNow, useToast } from "../ui";
import { keepsPlace } from "../focus";
import type { VaNav } from "./Console";
import { DraftPanel, type DraftFile } from "./DraftPanel";
import { commitHeld, useHeld } from "./live";
import { etaPresets, laterThanPromised, whyIsOpen } from "./promisedHour";
import { NoticeLine } from "./NoticeLine";
import { OpenQuestions } from "./OpenQuestions";
import { DayForm } from "./SetDay";
import { MinutesField, Swap, afterPromise, copyWords, etaWords, heading, openDue, promisedFor, rowH, rowHSmall, useFlash } from "./ticketBits";

/** The line that opened a thread. The ticket says it under its text. */
const OPENED = /^(\S+ (promised|asked for) this in "|Opened automatically from ")/;

/** A timer that has run longer than this was most likely forgotten, so the VA says how long the work took. */
const LONG_RUN_MS = 4 * 3600 * 1000;

/* What is typed into a request is kept for this visit until it is sent or cancelled. A chosen screenshot stays only while the page is open. */
interface KeptRequest {
  pid: string;
  title: string;
  description: string;
  category: string;
  via: string;
  day: string;
  /** The last try to create it, so that the same words sent again are the same ticket. */
  tried?: Try | null;
}
const requestKey = (scope: string) => `notique.request.${scope}`;
function readRequest(scope: string): KeptRequest | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(requestKey(scope)) ?? "null") as Partial<KeptRequest> | null;
    const of = (key: Exclude<keyof KeptRequest, "tried">) => (typeof kept?.[key] === "string" ? (kept[key] as string) : "");
    return kept ? { pid: of("pid"), title: of("title"), description: of("description"), category: of("category") || "Research", via: of("via"), day: of("day"), tried: kept.tried } : null;
  } catch {
    return null;
  }
}
function keepRequest(scope: string, value: KeptRequest | null) {
  try {
    if (value) window.sessionStorage.setItem(requestKey(scope), JSON.stringify(value));
    else window.sessionStorage.removeItem(requestKey(scope));
  } catch {
    /* Storage is off. The form works without it. */
  }
}

/** Saves one choice at a time. A choice made meanwhile waits, and only the last one goes. `shown` is a choice that is not saved yet. */
function useSaveLast<T>(save: (value: T) => Promise<unknown>): { shown: T | null; choose: (value: T) => void } {
  const [shown, setShown] = useState<{ value: T } | null>(null);
  const latest = useRef(save);
  latest.current = save;
  const next = useRef<{ value: T } | null>(null);
  const out = useRef(false);
  async function choose(value: T) {
    setShown({ value });
    next.current = { value };
    if (out.current) return;
    out.current = true;
    while (next.current) {
      const now: { value: T } = next.current;
      next.current = null;
      await latest.current(now.value);
    }
    out.current = false;
    // The ticket has the saved one by now. After a failure that is the one before.
    setShown(null);
  }
  return { shown: shown ? shown.value : null, choose: (value) => void choose(value) };
}

/** The category of a ticket. It stands as chosen from the first moment and can be chosen again while it saves. */
function Category({ value, save }: { value: string; save: (value: string) => Promise<unknown> }) {
  const { shown, choose } = useSaveLast(save);
  const spin = useDelayedBusy(shown !== null);
  return (
    <span className="relative inline-flex">
      <select
        aria-label="Category"
        aria-busy={shown !== null || undefined}
        className={cx("btn select h-7 cursor-pointer rounded-md bg-transparent bg-[position:right_4px_center] pl-1 pr-6 text-[13px] text-ink-2 [field-sizing:content] hover:bg-page pointer-coarse:h-11 pointer-coarse:text-base", spin && "!bg-none")}
        value={shown ?? value}
        onChange={(e) => choose(e.target.value)}
      >
        {[...new Set([...TASK_CATEGORIES, value])].map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      {/* In the place of the arrow. */}
      {spin ? <Loader2 className="pointer-events-none absolute inset-y-0 right-1 my-auto h-4 w-4 animate-spin text-ink-3" aria-hidden /> : null}
    </span>
  );
}

/** suggest: an idea of the VA instead of a request. The User sends it or dismisses it. */
export function NewTicketDialog({ open, suggest = false, onClose, projectId, agentId, tz, onCreated, projects, userName }: { open: boolean; suggest?: boolean; onClose: () => void; projectId: string; agentId: string; tz: string; onCreated: (task: Task) => void; projects?: { id: string; client_name: string }[]; userName?: string }) {
  const toast = useToast();
  const first = userName?.split(" ")[0] ?? "User";
  // Opened from Tickets there is no project yet: the VA picks the client.
  const [pid, setPid] = useState(projectId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Research");
  const [via, setVia] = useState("");
  const [day, setDay] = useState("");
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<File[]>([]);
  // What is missing shows on the field itself, once Create was pressed.
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const proofRef = useRef<HTMLInputElement>(null);
  const tried = useRef<Try | null>(null);
  // Two VAs can use one browser tab, one after the other.
  const { me } = useSession();
  const scope = `${me?.profile.id ?? ""}.${agentId}.${projectId}${suggest ? ".suggest" : ""}`;
  // Before it is drawn, so what stood there the last time never shows.
  useLayoutEffect(() => {
    if (!open) return;
    // Closed by accident: what was typed is there again.
    const kept = readRequest(scope);
    setPid(projectId || kept?.pid || "");
    if (!kept) setProof([]);
    setTitle(kept?.title ?? "");
    setDescription(kept?.description ?? "");
    setCategory(kept?.category ?? "Research");
    setVia(kept?.via ?? "");
    setDay(kept?.day ?? "");
    setRestored(!!kept);
    tried.current = kept?.tried ?? null;
    setChecked(false);
    setFailed(null);
  }, [open, projectId, scope]);
  // Screenshots belong to the client they were chosen for.
  useEffect(() => setProof([]), [scope]);

  /** One field changed. The whole form is kept, or forgotten once nothing is typed in it. */
  function change(part: Partial<KeptRequest>) {
    const next = { pid, title, description, category, via, day, ...part };
    setPid(next.pid);
    setTitle(next.title);
    setDescription(next.description);
    setCategory(next.category);
    setVia(next.via);
    setDay(next.day);
    keepRequest(scope, next.title.trim() || next.description.trim() || next.day ? next : null);
  }

  function clear() {
    change({ pid: projectId, title: "", description: "", category: "Research", via: "", day: "" });
    setProof([]);
    setRestored(false);
  }

  function cancel() {
    keepRequest(scope, null);
    setProof([]);
    onClose();
  }
  async function save() {
    setChecked(true);
    if (!pid || !title.trim() || !description.trim() || (!via && !suggest)) return;
    setBusy(true);
    setFailed(null);
    try {
      const ask = { project_id: pid, agent_id: agentId, title, description, category, ...(suggest ? { suggest } : { requested_via: via, needed_by: day || null }) };
      tried.current = sameTry(tried.current, ask);
      keepRequest(scope, { pid, title, description, category, via, day, tried: tried.current });
      const task = await rpc<Task>("createTask", { id: tried.current.id, ...ask }, { limitMs: SEND_MS });
      keepRequest(scope, null);
      let lost = 0;
      for (const file of proof) {
        try {
          const up = await uploadFile(task.project_id, file);
          await rpc("addFile", { project_id: task.project_id, task_id: task.id, kind: "attachment", name: up.name, path: up.path, size: up.size, mime: up.mime, note: "Screenshot of the request" });
        } catch {
          lost += 1;
        }
      }
      // The dialog is gone by then, so this one is a toast.
      if (lost) toast(`The ticket was created, but ${lost === 1 ? "one screenshot" : `${lost} screenshots`} did not upload. Add it from the ticket.`, { tone: "error" });
      onCreated(task);
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      // The words are kept. A screenshot cannot be, and Discard then clears both.
      losing={busy ? false : asksToLeave({ words: proof.length > 0 && !!(title.trim() || description.trim() || day), file: proof.length > 0 })}
      onDiscard={cancel}
      title={suggest ? `Suggest to ${first}` : `Log a request from ${first}`}
      footer={
        <>
          <Button onClick={cancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={save}>
            {suggest ? "Suggest" : "Create ticket"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {restored ? <Restored label="Start over" onClear={clear} /> : null}
        {projects ? (
          <Field label="Client" error={checked && !pid ? "Choose the client." : null}>
            <Select value={pid} onChange={(e) => change({ pid: e.target.value })}>
              <option value="">Choose a client</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
              <option value={NONE}>{NO_CLIENT}</option>
            </Select>
          </Field>
        ) : null}
        <Field label="Title" error={checked && !title.trim() ? "Add a short title." : null}>
          <Input value={title} onChange={(e) => change({ title: e.target.value })} maxLength={140} placeholder="Shortlist 3 bed homes near Lincoln Elementary" />
        </Field>
        <Field label={suggest ? "What you would do" : `What ${first} asked for`} error={checked && !description.trim() ? (suggest ? "Write what you would do." : `Write what ${first} asked for.`) : null}>
          <Textarea rows={3} value={description} onChange={(e) => change({ description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Select value={category} onChange={(e) => change({ category: e.target.value })}>
              {TASK_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          {suggest ? null : (
            <Field label={`How ${first} asked`} error={checked && !via ? "Choose one." : null}>
              <Select value={via} onChange={(e) => change({ via: e.target.value })}>
                <option value="" disabled>
                  Choose
                </option>
                <option value="text">By text</option>
                <option value="email">By email</option>
                <option value="call">On a call</option>
              </Select>
            </Field>
          )}
        </div>
        {suggest ? null : <><Field label="Needed by (optional)">
          <Input type="date" className="!w-auto tabular-nums" min={toLocalInput(null, tz).slice(0, 10)} max="2099-12-31" value={day} onChange={(e) => change({ day: e.target.value })} />
        </Field>
        <div>
          <span className="mb-1 block text-[13px] font-medium text-ink-2">Screenshot of the request (optional)</span>
          <input ref={proofRef} type="file" hidden multiple accept="image/*,.pdf" onChange={(e) => setProof([...proof, ...Array.from(e.target.files ?? [])].slice(0, 4))} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={<ImagePlus className="h-3.5 w-3.5" />} onClick={() => proofRef.current?.click()}>
              Attach screenshot
            </Button>
            {proof.map((f, i) => (
              <span key={`${f.name}-${i}`} className="inline-flex h-7 max-w-[220px] items-center gap-1 rounded-full bg-page pl-2.5 pr-1 text-xs text-ink-2">
                <span className="truncate">{f.name}</span>
                <button aria-label={`Remove ${f.name}`} className="rounded-full p-0.5 hover:bg-line" onClick={() => setProof(proof.filter((_, j) => j !== i))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        </div></>}
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

/** One line under an action that failed, where the hand was. */
function Failed({ fail, keys, className }: { fail: { key: string; message: string } | null; keys: string[]; className?: string }) {
  if (!fail || !keys.includes(fail.key)) return null;
  return (
    <p role="alert" className={cx("text-[13px] text-bad", className)}>
      {fail.message}
    </p>
  );
}

/** What the User wrote, with its time. */
function Wrote({ message, first, tz }: { message: TaskMessage; first: string; tz: string }) {
  return (
    <div>
      <h3 className="text-[13px] font-semibold text-ink">
        {first} wrote <span className="font-normal tabular-nums text-ink-2">{inSentence(dateTime(message.created_at, tz))}</span>
      </h3>
      <p className="whitespace-pre-wrap text-sm text-ink [overflow-wrap:anywhere]">
        <Linked text={message.body} />
      </p>
    </div>
  );
}

function FileLine({ file }: { file: FileRow }) {
  const Icon = file.url ? Link2 : FileText;
  return (
    <li className="flex items-center gap-2.5 rounded-lg bg-page px-3 py-2 text-ink">
      <Icon className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
      <span className="min-w-0 truncate font-medium">{fileTitle(file)}</span>
    </li>
  );
}

/** The field for a message to the User. */
const messageField = () => document.querySelector<HTMLTextAreaElement>('[data-tour="ticket-thread"] textarea');

/**
 * While the hand is in the message field, it keeps its place on the screen with the buttons under it: a message that was
 * just sent, the line about its notice, or a draft that comes above it moves the page and not the field. Only a field that is
 * in sight is held. `moving`: until when the page is on its way to the field by itself.
 */
function useFieldStays(root: React.RefObject<HTMLElement | null>, moving: React.RefObject<number>, ready: boolean) {
  useEffect(() => {
    const box = root.current;
    if (!ready || !box) return;
    let top: number | null = null;
    // Where the page stood when the field was last put back. The event of that scroll comes a frame later, when what opens above has already grown again.
    let put = -1;
    const look = () => {
      const el = messageField();
      const at = el && el === document.activeElement ? el.getBoundingClientRect().top : null;
      top = at !== null && at >= 0 && at < window.innerHeight ? at : null;
    };
    const grown = new ResizeObserver(() => {
      const el = messageField();
      if (el && top !== null && el === document.activeElement && Date.now() > moving.current) {
        const by = el.getBoundingClientRect().top - top;
        if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: "instant" });
      } else look();
      put = window.scrollY;
    });
    const scrolled = () => {
      if (window.scrollY === put) return;
      put = -1;
      look();
    };
    grown.observe(box);
    look();
    box.addEventListener("focusin", look);
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      grown.disconnect();
      box.removeEventListener("focusin", look);
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("resize", look);
    };
  }, [root, moving, ready]);
}

export function Ticket({ nav, taskId, onChanged }: { nav: VaNav; taskId: string; onChanged: () => void }) {
  const { data, error, loading, reload } = useLoad(() => rpc<TaskDetail>("getTask", { task_id: taskId }), [taskId], { refreshMs: 15000 });
  const [eta, setEta] = useState("");
  // The time choice that was pressed last. The press saves it, so while it is saved, or its failure stands there, nothing says about it what a typed time says before it is saved.
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<{ key: string; message: string } | null>(null);
  // The thing whose text for the User was copied, by when it happened. Something new she is given starts over.
  const [copied, setCopied] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [flashed, flash] = useFlash();
  const [confirm, setConfirm] = useState<"deliver" | "cancel" | null>(null);
  // The newest message when the dialog to deliver was opened. What came since is not answered by the delivery, and shows in the dialog.
  const [seenAtOpen, setSeenAtOpen] = useState<string | null>(null);
  // The dialog was opened by Done on a request that words had answered.
  const [doneByWords, setDoneByWords] = useState(false);
  // Why the ticket is cancelled, for the User. A press without it says so on the field.
  const [reason, setReason] = useState("");
  const [noReason, setNoReason] = useState(false);
  // Minutes as typed. Null while the field shows what is logged.
  const [typedMinutes, setTypedMinutes] = useState<string | null>(null);
  // The question about a timer left running, or the correction on a closed ticket.
  const [askTime, setAskTime] = useState(false);
  // The file that holds older words than the draft it was made from, and the way to bring it up to date.
  const [draftFile, setDraftFile] = useState<DraftFile | null>(null);
  const { hidden } = useHeld();
  const toast = useToast();
  const [assignVia, setAssignVia] = useState("text");
  const known = useRef<Set<string> | null>(null);
  const etaId = useId();
  const task = data?.task;
  const now = useNow(!!task?.timer_started_at);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];

  /** The promised day in its field while it is changed. */
  const [day, setDay] = useState<string | null>(null);

  // What the User wrote stays on top, and in the lists, until it is answered. Only what is on the screen counts as answered.
  const waiting = data ? data.messages.filter((m) => m.is_new).map((m) => m.id).join() : null;
  const seen = data?.messages[data.messages.length - 1]?.id ?? null;
  const before = useRef<string | null>(null);
  // The words stay while the block folds away.
  const wroteLast = useRef<TaskMessage[]>([]);
  const tellLists = useRef(() => {});
  useEffect(() => {
    tellLists.current = () => {
      onChanged();
      nav.refreshCounts();
    };
  });
  useEffect(() => {
    if (waiting === null) return;
    // One that came or went while the ticket is open: the lists and the counts say the same.
    if (before.current !== null && before.current !== waiting) tellLists.current();
    before.current = waiting;
  }, [waiting]);
  // Opened from a message on Today: the thread comes into view.
  const toThread = useRef(typeof window !== "undefined" && new URLSearchParams(window.location.search).get("at") === "thread");
  const loaded = !!task;
  useEffect(() => {
    if (!loaded || !toThread.current) return;
    toThread.current = false;
    document.querySelector('[data-tour="ticket-thread"]')?.scrollIntoView({ block: "center", behavior: "auto" });
  }, [loaded]);

  const root = useRef<HTMLDivElement>(null);
  const moving = useRef(0);
  useFieldStays(root, moving, loaded);

  // Those words are no longer the last ones, so there is nothing to finish: the dialog closes, and the hand is at the new message. A ticket that is closed already is another matter.
  const reopened = !!task && confirm === "deliver" && doneByWords && busy === null && OPEN_WORK.includes(task.status) && lastWord(task.status, data.messages) !== "answer" && !data.files.some((f) => f.kind === "deliverable");
  const thenReply = useRef(false);
  useEffect(() => {
    if (!reopened) return;
    thenReply.current = true;
    setConfirm(null);
    if (lastWord(task.status, data.messages) === null) toast(`${first} wrote a new message.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reopened]);
  useEffect(() => {
    // After the dialog has given the focus back.
    if (confirm !== null || !thenReply.current) return;
    thenReply.current = false;
    reply();
  }, [confirm]);

  // The answer to Deliver was lost, or somebody else delivered it: the dialog has nothing left to send. One that broke off halfway still has its files, and minutes that were typed and not sent stay.
  const delivering = useRef(false);
  const overtaken = !!task && confirm === "deliver" && busy === null && !delivering.current && task.status === "delivered" && !data.files.some((f) => f.kind === "deliverable" && f.status === "draft") && (typedMinutes === null || fail?.key === "deliver");
  useEffect(() => {
    if (!overtaken) return;
    setConfirm(null);
    setFail(null);
    setTypedMinutes(null);
    toast("This ticket was already delivered.");
    tellLists.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overtaken]);

  const etaDirty = useRef(false);
  const etaSending = useRef(false);
  // The same for the eye. The ETA has a sign of its own, so nothing else that is pressed on the ticket makes it look idle while its answer is out.
  const [etaOut, setEtaOut] = useState(false);
  useEffect(() => {
    etaDirty.current = false;
    setFail(null);
    setTypedMinutes(null);
    setAskTime(false);
    setShowEarlier(false);
  }, [task?.id]);
  useEffect(() => {
    // A background refresh must not replace a time the VA is in the middle of entering.
    if (task?.eta && toLocalInput(task.eta, tz) === eta) etaDirty.current = false;
    if (!etaDirty.current) setEta(task?.eta ? toLocalInput(task.eta, tz) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.eta]);

  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data || !task) return null;

  /** Runs one change on the ticket. The answer shows where the hand was: the control itself, or a line under it. Null when it failed. */
  async function run(key: string, fn: string, args: Record<string, unknown>, before?: () => Promise<unknown>): Promise<{ answer: unknown } | null> {
    setBusy(key);
    setFail(null);
    try {
      await before?.();
      const answer = await rpc<unknown>(fn, { task_id: taskId, ...args });
      await reload(true);
      onChanged();
      nav.refreshCounts();
      flash(key);
      return { answer };
    } catch (err) {
      const gone = (err as { status?: number }).status === 409;
      // The user cancelled it or it moved on elsewhere: show the ticket as it is now, with the reason on top.
      setFail({ key: gone ? "ticket" : key, message: (err as Error).message });
      if (gone) {
        // The line at the top can be off the screen, so it is also said where it is always seen.
        toast((err as Error).message, { tone: "error" });
        setConfirm(null);
        void reload(true);
        onChanged();
      }
      return null;
    } finally {
      // Only its own: something else on the ticket may have been pressed since, and is still out.
      setBusy((now) => (now === key ? null : now));
    }
  }

  const open = OPEN_WORK.includes(task.status);
  // Notes about several clients: each part goes to its client, and nothing is delivered.
  const several = task.requested_via === SEVERAL;
  const closed = CLOSED.includes(task.status);
  // Never more than a pause would keep.
  const logged = Number(task.logged_ms) + (task.timer_started_at ? Math.min(RUN_KEPT_MS, Math.max(0, now - new Date(task.timer_started_at).getTime())) : 0);
  const longRun = !!task.timer_started_at && now - new Date(task.timer_started_at).getTime() > LONG_RUN_MS;
  const loggedBefore = Math.round(Number(task.logged_ms) / 60000);
  // What the field holds before anything is typed. After a forgotten timer it is empty: only the VA knows.
  const shownMinutes = longRun ? "" : String(Math.round(logged / 60000));
  const minutesText = typedMinutes ?? shownMinutes;
  /** The window of Deliver or Cancel ticket is left, and what was typed in it goes. */
  const throwAway = () => {
    // Minutes typed in the ticket itself stay behind the window of Cancel ticket.
    if (confirm === "deliver") setTypedMinutes(null);
    setConfirm(null);
    setReason("");
  };
  const minutesChanged = typedMinutes !== null && typedMinutes !== "" && typedMinutes !== shownMinutes;
  const from = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("from") ?? undefined : undefined;
  const attachments = data.files.filter((f) => f.kind !== "deliverable");
  const listed = data.files.filter((f) => f.kind === "deliverable");
  // A file that was removed is not part of the delivery, also while its Undo is still on offer.
  const deliverables = listed.filter((f) => !hidden.includes(`file:${f.id}`));
  // What goes out with the next delivery. A file the User sent back for changes is not part of it.
  const ready = deliverables.filter((f) => f.status === "draft");
  // A delivery that broke off: the ticket is closed and its files are not with the User. Deliver finishes it, and nothing says that it arrived.
  const cut = task.status === "delivered" && ready.length > 0;
  // It was delivered before and came back: the time that is logged holds the first round too.
  const back = open && task.agent_feedback === "revision_requested";
  // After a second delivery: what the User has now, and what the first one carried, as on her side.
  const rounds = task.status === "delivered" ? deliveryRounds(data, listed) : null;
  const stale = ready.find((f) => f.id === draftFile?.stale) ?? null;
  // What is about no client can need only an answer: once that is the last word, it is done without a file, as such notes are.
  const own = !!data.project.is_own;
  const byWords = own && !several && !deliverables.length;
  const last = byWords ? lastWord(task.status, data.messages) : null;
  const answered = last === "answer";
  const noFile = several || answered;
  // The file was made from a draft that was written before the request changed.
  const fromDraft = ready.some((f) => f.id === data.draft?.saved_file?.id);
  const outdated = !!draftFile?.outdated && fromDraft;
  // There is a draft to save. The line beside Deliver then says it in the words of that button.
  const toSave = !own && !!data.draft?.body?.trim();
  // That line says whose answer the ticket waits for. Then the thread does not say it as well.
  const saysAsked = open && !stale && !ready.length && !noFile && !toSave && !deliverables.length && last === "asked";
  // Files that were there when the ticket opened do not move. One saved or uploaded since then folds in.
  if (!known.current) known.current = new Set(listed.map((f) => f.id));
  // The badge beside it already says whom a waiting ticket waits on.
  const due = openDue(task, tz, first);
  const etaLeft = remaining(task.eta, tz);
  // The time in the field, while it is not the one that is saved.
  const picked = eta && !(task.eta && toLocalInput(task.eta, tz) === eta) ? fromLocalInput(eta, tz)?.toISOString() ?? null : null;
  const promised = promisedFor(task, tz);
  // Its colour tells how it stands only while no ETA does.
  const byDay = !task.eta || !!task.eta_older;
  // The time in the field or the one that is saved, when it is after what the User promised the client.
  const tooLate = laterThanPromised(task, tz, picked ?? task.eta);
  const state = taskState(task.status, "va", first, task.no_file);
  const client = data.project.client_name;
  // What the first line of the ticket or the line with its conversation says is not said again in the history under it.
  const firstLine = task.description.split("\n")[0].trim();
  const history = data.messages.filter((m) => m.sender_role !== "system" || !(withoutHour(m.body.trim()) === firstLine || (task.origin_event_title && OPENED.test(m.body))));
  const changed = task.changed_since ?? [];
  const corrected = task.corrected ? [task.corrected] : [];
  if (waiting) wroteLast.current = data.messages.filter((m) => m.is_new);
  const wrote = wroteLast.current;
  const since = data.messages.slice(data.messages.findIndex((m) => m.id === seenAtOpen) + 1).filter((m) => m.sender_role === "agent" && m.sender_id);
  const things = ready.some((f) => f.url) ? "items" : "files";
  const origin = task.origin_event_id && task.origin_event_title ? { id: task.origin_event_id, title: task.origin_event_title } : null;
  const asked = task.requested_via && ["text", "email", "call"].includes(task.requested_via) ? `${first} asked ${task.requested_via === "call" ? "on a call" : `by ${CHANNEL_LABEL[task.requested_via].toLowerCase()}`}` : null;

  // The conversations behind this ticket are already linked above.
  const others = data.contextEvents.filter((e) => e.id !== task.origin_event_id && e.id !== data.after_event_id);
  const later = data.after_event_id;

  /** "today at 11:56 AM" */
  const when = (at: string) => inSentence(dateTime(at, tz)).replace(/, (?=\d+:)/, " at ");

  /** The hand goes to the message box, with the thread in view. */
  function reply() {
    const box = messageField();
    moving.current = Date.now() + 800;
    box?.focus({ preventScroll: true });
    box?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  async function saveMinutes() {
    if (minutesText === "" || busy !== null) return;
    if (await run("time", "taskTimer", { action: "set", minutes: Number(minutesText) })) {
      setTypedMinutes(null);
      setAskTime(false);
    }
  }

  function pause() {
    if (!longRun) return void run("timer", "taskTimer", { action: "pause" });
    setTypedMinutes(null);
    setAskTime(true);
  }

  /** One at a time, also while something else on the ticket is saved. */
  async function saveEta(at: string | null) {
    if (etaSending.current) return;
    etaSending.current = true;
    setEtaOut(true);
    // Nobody is entering a time any more: after the save the field takes what the ticket holds, also when somebody else saved another time right after.
    const entered = etaDirty.current;
    etaDirty.current = false;
    if (await run("eta", "setTaskEta", { eta: at, seen })) setChosen(null);
    else if (at && entered && !etaDirty.current) {
      // It failed and nothing was typed since: the time stays in the field, also when a refresh brought another one.
      etaDirty.current = true;
      setEta(toLocalInput(at, tz));
    }
    etaSending.current = false;
    setEtaOut(false);
  }

  /** A press on a time choice is the ETA. The one that is saved already only puts the field back, unless it was given for an older day, or the last try failed: then it is not certain what is saved. */
  function choose(value: string) {
    if (etaSending.current) return;
    const saved = task?.eta && toLocalInput(task.eta, tz) === value ? task.eta : null;
    etaDirty.current = !saved;
    setEta(value);
    if (saved && !task?.eta_older && fail?.key !== "eta") return;
    setChosen(value);
    void saveEta(saved ?? fromLocalInput(value, tz)?.toISOString() ?? null);
  }

  async function saveDay() {
    if (busy !== null || day === null) return;
    if (!day) return setFail({ key: "day", message: "Choose a day." });
    if (day === task?.promised || (await run("day", "updateTask", { needed_by: day, seen }))) setDay(null);
  }

  async function updateFile() {
    if (busy !== null) return;
    setBusy("file");
    setFail(null);
    await draftFile?.update();
    setBusy(null);
  }

  async function deliver() {
    if (longRun && minutesText === "") return setFail({ key: "deliver", message: "Enter the minutes you worked." });
    delivering.current = true;
    const done = await run("deliver", "deliverTask", { seen: seenAtOpen }, async () => {
      // A file that was removed must be gone before the rest is sent.
      await commitHeld("file:").catch(() => {
        throw new Error("The removed file could not be deleted. Try again.");
      });
      if (minutesChanged || longRun) {
        await rpc("taskTimer", { task_id: taskId, action: "set", minutes: Number(minutesText) });
      }
    });
    if (done) {
      setTypedMinutes(null);
      setConfirm(null);
    }
    delivering.current = false;
    if (!done) return;
    toast(noFile ? "Done." : `${first} has "${task?.title}" in Notique now.`);
  }

  function copyText(words: string) {
    void copyWords(words).then((ok) => {
      if (ok) setCopied(data?.notice?.given_at ?? null);
      toast(ok ? "Copied." : "Not copied.", ok ? undefined : { tone: "error" });
    });
  }

  /** Under what she was last given: whether she was told of it, and when she opened it. */
  const noticeLine = data.notice ? <NoticeLine notice={data.notice} first={first} tz={tz} copied={!!copied && copied === data.notice.given_at} onCopy={copyText} onTold={() => void run("told", "markTold", {})} /> : null;

  /** The question after a timer was left running. Earlier time counts too, so the answer is the whole of it. */
  const timeQuestion = loggedBefore ? "How long did you work in all?" : "How long did you work?";
  const timeForm = (
    <div>
      <label htmlFor={`${etaId}-work`} className="mb-1 block text-[13px] font-medium text-ink">
        {closed ? "Time logged" : timeQuestion}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <MinutesField id={`${etaId}-work`} value={minutesText} onChange={setTypedMinutes} onEnter={() => void saveMinutes()} />
        <Button size="sm" className={rowH} busy={busy === "time"} disabled={minutesText === ""} onClick={() => void saveMinutes()}>
          Save
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={rowH}
          onClick={() => {
            setTypedMinutes(null);
            setAskTime(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );

  return (
    <div ref={root} className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs tabular-nums text-ink-3">{taskNo(task.number)}</span>
          <Badge tone={state.tone}>{state.label}</Badge>
          {/* A promised day with no ETA is said beside Set ETA instead. */}
          {task.eta && (due.group === "overdue" || due.group === "today") ? <Badge tone={due.tone === "bad" && task.status !== "waiting" ? "bad" : "warn"}>{afterPromise(task, tz) && due.tone !== "bad" ? afterPromise(task, tz) : due.group === "today" && etaLeft && !task.eta_older ? `${due.text}, ${etaLeft.text}` : due.text}</Badge> : null}
          {open || task.status === "suggested" ? (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                setReason("");
                setNoReason(false);
                setFail(null);
                setConfirm("cancel");
              }}
            >
              Cancel ticket
            </Button>
          ) : null}
          {data.can_reopen ? (
            <Button size="sm" className="ml-auto" busy={busy === "reopen"} onClick={() => void run("reopen", "reopenTask", {})}>
              Open again
            </Button>
          ) : null}
        </div>
        <h2 className="mt-2 break-words text-lg font-semibold [overflow-wrap:anywhere]">
          <Amounts text={task.title} changes={changed} corrected={corrected} hand={task} />
        </h2>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-2 [overflow-wrap:anywhere]">
          <Amounts text={task.description} changes={changed} corrected={corrected} hand={task} onAfter={later ? () => nav.go("event", { id: later }) : undefined} />
        </p>
        {origin || asked || task.requested_via === "watch" ? (
          <p className="mt-1.5 text-[13px] text-ink-3">
            {task.requested_via === "watch" ? (
              <>
                Something you were watching for happened.{" "}
                <button className="text-accent hover:underline" onClick={() => nav.go("project", { id: task.project_id, tab: "watches", from })}>
                  See the message
                </button>
              </>
            ) : (
              <>
                {asked ?? (task.requested_via === "auto" ? `${first} ${task.is_request ? "asked for" : "promised"} this in` : "From")}
                {origin ? (
                  <>
                    {asked ? ", after " : " "}
                    <button className="text-accent hover:underline" onClick={() => nav.go("event", { id: origin.id })}>
                      {origin.title}
                    </button>
                  </>
                ) : null}
              </>
            )}
          </p>
        ) : null}
        {data.sent ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-3">{`${data.sent.name} ${data.sent.logged ? "logged" : "sent"} it ${when(data.sent.at)}.`}</p> : null}
        {data.va_opened && ["in_app", "several"].includes(task.requested_via ?? "") ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-3">{data.va_opened.name} opened it {when(data.va_opened.at)}.</p> : null}
        <div className="-ml-1 mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 empty:hidden">
          {open ? (
            <Category value={task.category} save={(category) => run("cat", "updateTask", { category })} />
          ) : null}
          {/* In a tab of its own, so what is being written here stays. */}
          {!closed && !own ? (
            <a className="btn inline-flex min-h-7 items-center rounded-md px-1 text-[13px] text-accent hover:underline pointer-coarse:min-h-11" href={`/va?${new URLSearchParams({ view: "project", agent: nav.agent.id, id: task.project_id, tab: "profile" })}`} target="_blank" rel="noopener">
              Notes about {client}
            </a>
          ) : null}
          {!closed && !attachments.length ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" label={`Add a file from ${first}`} quiet onAdded={() => reload(true)} /> : null}
        </div>
        <Failed fail={fail} keys={["ticket", "cat", "reopen"]} className="mt-2" />
      </div>

      <Fold open={!!waiting} enter={before.current !== null}>
        <div data-tour="ticket-message" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warn-soft px-3 py-2.5">
          <div className="min-w-0 flex-1 basis-60 space-y-2">
            {wrote.map((m) => (
              <Wrote key={m.id} message={m} first={first} tz={tz} />
            ))}
          </div>
          {task.status !== "cancelled" ? (
            <div className="-mr-2 flex flex-wrap items-center gap-1">
              <Button size="sm" onClick={reply}>
                Reply
              </Button>
              <Button size="sm" variant="ghost" busy={busy === "answered"} onClick={() => void run("answered", "noReplyNeeded", { message_id: wrote[wrote.length - 1]?.id })}>
                No reply needed
              </Button>
            </div>
          ) : null}
          <Failed fail={fail} keys={["answered"]} className="w-full" />
        </div>
      </Fold>

      {task.status === "suggested" ? (
        <div className="border-y border-line py-4">
          <p className="text-sm">{first} has not sent this yet.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Select aria-label={`How ${first} said yes`} className={cx(rowHSmall, "!w-auto")} value={assignVia} onChange={(e) => setAssignVia(e.target.value)}>
              <option value="text">Said yes by text</option>
              <option value="email">Said yes by email</option>
              <option value="call">Said yes on a call</option>
            </Select>
            <Button size="sm" className="pointer-coarse:!h-11" busy={busy === "assign"} onClick={() => run("assign", "assignTask", { requested_via: assignVia })}>
              {first} wants me to do it
            </Button>
          </div>
          <Failed fail={fail} keys={["assign"]} className="mt-2" />
        </div>
      ) : null}

      {open ? (
        <div className="border-y border-line py-4">
          {/* Side by side only where the date field keeps room for the whole date and time. */}
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 min-[1200px]:grid-cols-[minmax(0,1fr)_auto]">
            <div data-tour={task.eta || several ? undefined : "ticket-eta"}>
              <label htmlFor={etaId} className="mb-1 block text-[13px] font-medium text-ink-2">
                ETA in {first}&apos;s time ({tzAbbr(tz)})
              </label>
              <div className="flex gap-2">
                <Input
                  id={etaId}
                  className="min-w-0 tabular-nums"
                  type="datetime-local"
                  value={eta}
                  min={toLocalInput(null, tz)}
                  max="2099-12-31T23:59"
                  onChange={(e) => {
                    etaDirty.current = true;
                    setChosen(null);
                    setEta(e.target.value);
                  }}
                />
                <Button className={cx(rowH, "shrink-0")} variant={task.eta ? "outline" : "primary"} disabled={!picked && !(eta && etaOut)} busy={etaOut} onClick={() => void saveEta(picked)}>
                  <Swap a={task.eta ? "Update" : "Set ETA"} b="Saved" second={flashed === "eta"} />
                </Button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {etaPresets(task, tz).map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="btn min-h-7 rounded-full border border-control px-2.5 py-0.5 text-xs tabular-nums text-ink-2 hover:bg-page pointer-coarse:py-2 aria-disabled:!cursor-default"
                    aria-disabled={etaOut || undefined}
                    onClick={() => choose(p.value)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs tabular-nums text-ink-3" aria-live="polite">
                {picked ? (
                  eta === chosen && (etaOut || fail?.key === "eta") ? null : `${first} will see ${etaWords(picked, tz, true)}`
                ) : task.eta_older ? (
                  <>
                    This ETA is older than the new day, so {first} does not see it.{" "}
                    <button ref={keepsPlace} className="font-medium text-accent hover:underline aria-disabled:!cursor-default" aria-disabled={etaOut || undefined} onClick={() => !etaOut && void saveEta(task.eta)}>
                      Keep this ETA
                    </button>
                  </>
                ) : flashed === "eta" ? (
                  // The button says it for the eye. The hand is on the choice, so it is said here for a screen reader.
                  <span className="sr-only">Saved</span>
                ) : null}
              </p>
              {promised ? (
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums text-ink-3" aria-live="polite">
                  <span className={cx(tooLate || (byDay && promised.group === "today") ? "font-medium text-warn" : byDay && promised.group === "overdue" && "font-medium text-bad")}>{tooLate ?? `${promised.text}${byDay && promised.late ? `, overdue by ${promised.late}` : ""}`}</span>
                  {day === null ? (
                    <button className="font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => setDay(task.promised ?? "")}>
                      Change the day
                    </button>
                  ) : null}
                </p>
              ) : null}
              {promised && day !== null ? (
                <div className="mt-1.5">
                  <DayForm
                    day={day}
                    busy={busy === "day"}
                    onChange={(to) => {
                      setFail(null);
                      setDay(to);
                    }}
                    onSave={() => void saveDay()}
                    onCancel={() => {
                      setFail(null);
                      setDay(null);
                    }}
                  />
                </div>
              ) : null}
              {whyIsOpen(task, tz, picked, data.eta_set_at, data.messages) ? (
                <Button size="sm" variant="link" onClick={reply}>
                  Tell {first} why it is late
                </Button>
              ) : null}
            </div>
            <div>
              {askTime && task.timer_started_at ? (
                timeForm
              ) : (
                <>
                  <span className="mb-1 block text-[13px] font-medium text-ink-2">Time logged</span>
                  <div className="flex w-fit items-center gap-2">
                    {task.timer_started_at ? (
                      <>
                        <span className="font-mono text-lg tabular-nums">{clock(logged)}</span>
                        <Button size="sm" className={rowH} icon={<Pause className="h-3.5 w-3.5" />} busy={busy === "timer"} onClick={pause}>
                          Pause
                        </Button>
                      </>
                    ) : (
                      <>
                        <MinutesField label="Time logged, in minutes" value={minutesText} onChange={setTypedMinutes} onEnter={() => minutesChanged && void saveMinutes()} />
                        {minutesChanged || busy === "time" || flashed === "time" ? (
                          <Button size="sm" className={rowH} busy={busy === "time"} disabled={!minutesChanged} onClick={() => void saveMinutes()}>
                            <Swap a="Save" b="Saved" second={flashed === "time"} />
                          </Button>
                        ) : (
                          // On a ticket that waits on the User, starting the timer also takes it back to In progress, so the button says so.
                          <Button size="sm" className={rowH} icon={<Play className="h-3.5 w-3.5" />} busy={busy === "timer"} disabled={task.status === "received"} title={task.status === "received" ? "Set an ETA first" : undefined} onClick={() => run("timer", "taskTimer", { action: "start" })}>
                            {task.status === "waiting" ? "Resume" : "Start"}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
          <Failed fail={fail} keys={["eta", "day", "timer", "time"]} className="mt-3" />
        </div>
      ) : !cut && (task.delivered_at || task.status === "delivered") ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] tabular-nums text-ink-2">
          {task.delivered_at ? (
            <span>
              {several || byWords ? "Finished" : `Delivered to ${first}`} {inSentence(dateTime(task.delivered_at, tz, true))}
            </span>
          ) : null}
          {task.status === "delivered" && !askTime ? (
            <span className="inline-flex items-center gap-1">
              {Number(task.logged_ms) >= 30 * 1000 ? `${minutes(Number(task.logged_ms))} logged` : "No time logged"}
              <IconButton
                label="Correct the time"
                onClick={() => {
                  setTypedMinutes(null);
                  setAskTime(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
              </IconButton>
            </span>
          ) : null}
          {task.status === "delivered" && askTime ? <div className="w-full">{timeForm}</div> : null}
          <Failed fail={fail} keys={["time"]} />
          {data.notice?.kind === "delivered" ? <div className="w-full">{noticeLine}<Failed fail={fail} keys={["told"]} /></div> : null}
        </div>
      ) : null}

      {open || task.status === "suggested" ? <OpenQuestions taskId={task.id} tz={tz} userFirst={first} onOpen={(id) => nav.go("event", { id })} /> : null}

      {others.length ? (
        <div>
          <h3 className={heading}>Other conversations</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {others.map((e) => (
              <button key={e.id} className="btn h-7 max-w-full truncate rounded-full border border-control px-2.5 text-xs tabular-nums text-accent hover:bg-accent-soft" onClick={() => nav.go("event", { id: e.id })}>
                {e.title}, {dateOnly(e.occurred_at, tz)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {attachments.length ? (
        <div>
          <h3 className={heading}>Files from {first}</h3>
          <div className="mt-2 space-y-2">
            {attachments.map((f) => (
              <FileItem key={f.id} file={f} tz={tz} plain />
            ))}
            {!closed ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" onAdded={() => reload(true)} /> : null}
          </div>
        </div>
      ) : null}

      <ChangedAfter changes={task.changed_after} user={first} />
      {open && changed.length > 0 ? (
        <div className="rounded-lg bg-warn-soft px-3 py-2.5 text-[13px]">
          <h3 className="font-semibold text-ink">Changed since this ticket was opened</h3>
          <ul className="mt-1 list-disc space-y-1 pl-4 marker:text-ink-3">
            {changed.map((c, i) => (
              <li key={i} className="text-ink [overflow-wrap:anywhere]">
                {c.statement}
                {c.by_user || !c.checked ? <span className="ml-1.5 whitespace-nowrap text-xs text-ink-3">{c.answered ? `From ${first}'s answer` : c.by_user ? `Corrected by ${first}` : "Not checked yet"}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.draft !== undefined ? (
        <DraftPanel key={task.id} taskId={task.id} title={task.title} deliverables={ready.map((f) => ({ id: f.id, title: fileTitle(f) }))} next={ready.length === 0} draft={data.draft ?? null} changes={changed} corrected={corrected} open={open} userFirst={first} tz={tz} onFile={setDraftFile} onSaved={() => reload(true)} onChanged={() => reload(true)} />
      ) : null}

      {deliverables.length || open ? (
        <div>
          <h3 className={heading}>Finished work</h3>
          <div className="mt-2 space-y-2">
            {(rounds?.latest ?? listed).map((f) => (
              <Fold key={f.id} open enter={!known.current?.has(f.id)}>
                <FileItem file={f} tz={tz} plain canDelete={f.status === "draft" || open} onDeleted={() => reload(true)} />
              </Fold>
            ))}
            {rounds?.earlier.length ? (
              <Button size="sm" variant="ghost" className="-ml-3" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                {earlierLabel(rounds.earlier.length, showEarlier)}
              </Button>
            ) : null}
            {showEarlier ? rounds?.earlier.map((f) => <FileItem key={f.id} file={f} tz={tz} plain />) : null}
            {open ? <AddFile projectId={task.project_id} taskId={task.id} kind="deliverable" allowLink onAdded={() => reload(true)} /> : null}
          </div>
        </div>
      ) : null}

      {task.status === "delivered" && !cut ? (
        <div>
          {several || byWords ? null : <h3 className={heading}>Did {first} use it?</h3>}
          <div className="mt-2 flex flex-wrap gap-2">
            {(["used_as_is", "edited", "not_used", "revision_requested"] as const).filter((f) => !(several || byWords) || f === "revision_requested").map((f) => (
              <Button key={f} size="sm" className={cx(task.agent_feedback === f && "!border-accent !bg-accent-soft !text-accent")} aria-pressed={task.agent_feedback === f} busy={busy === f} onClick={() => run(f, "setTaskFeedback", { feedback: f })}>
                {f === "revision_requested" ? "Reopen ticket" : FEEDBACK_LABEL[f]}
              </Button>
            ))}
          </div>
          <Failed fail={fail} keys={["used_as_is", "edited", "not_used", "revision_requested"]} className="mt-2" />
        </div>
      ) : null}

      {/* The User has not sent a suggestion, so there is nothing to talk about yet. */}
      {task.status !== "suggested" ? (
        <div data-tour="ticket-thread">
          <h3 className={heading}>Messages with {first}</h3>
          <div className="mt-2">
            <TaskThread
              taskId={task.id}
              messages={history}
              viewer="va"
              request={task}
              struck={(line) => <Amounts text={line} changes={changed} corrected={corrected} hand={task} />}
              otherName={first}
              tz={tz}
              canAsk={open}
              waitsOn={task.status === "waiting" && !saysAsked ? questionIn(data.messages)?.id : null}
              disabled={task.status === "cancelled" ? "This ticket was cancelled." : null}
              below={data.notice && data.notice.kind !== "delivered" ? <div className={cx("mt-1.5 flex flex-col", ["question", "message"].includes(data.notice.kind) ? "items-end" : "items-center")}>{noticeLine}<Failed fail={fail} keys={["told"]} /></div> : null}
              onSent={() => {
                reload(true);
                onChanged();
              }}
            />
          </div>
        </div>
      ) : null}

      {open || cut ? (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-white px-4 py-3">
          <span className={cx("min-w-0 flex-1 basis-40 text-[13px] tabular-nums", stale ? "text-warn" : "truncate text-ink-3")} aria-live="polite">
            {stale && draftFile?.problem ? <span className="text-bad">{draftFile.problem}</span> : stale ? (ready.length === 1 ? "The draft is newer than the file." : `The draft is newer than ${fileTitle(stale)}.`) : ready.length || noFile ? null : toSave ? (deliverables.length ? "Save the new version as finished work first." : "Save the draft as finished work first.") : deliverables.length ? "Add the new version first." : saysAsked ? `${first} has not answered your question yet.` : own ? `Write to ${first} or add the finished work first.` : "Add the finished work first."}
          </span>
          {stale ? (
            <Button variant="primary" busy={busy === "file"} onClick={() => void updateFile()}>
              Update file
            </Button>
          ) : null}
          <Button data-tour={several || own ? undefined : "ticket-deliver"} variant={(ready.length || several) && !stale ? "primary" : "outline"} icon={noFile ? undefined : <Send className="h-4 w-4" />} disabled={ready.length === 0 && !noFile} onClick={() => {
              setTypedMinutes(null);
              setAskTime(false);
              setFail(null);
              setSeenAtOpen(seen);
              setDoneByWords(answered);
              setConfirm("deliver");
            }}>
            {noFile ? "Done" : `Deliver to ${first}`}
          </Button>
        </div>
      ) : null}

      <Modal
        open={confirm !== null}
        onClose={() => {
          if (busy !== "deliver" && busy !== "cancel" && busy !== "file") setConfirm(null);
        }}
        losing={busy === "deliver" || busy === "cancel" || busy === "file" ? false : asksToLeave({ words: confirm === "deliver" ? minutesChanged : open && !!reason.trim() })}
        onDiscard={throwAway}
        title={confirm === "deliver" ? (noFile ? task.title : `Deliver to ${nav.agent.name}`) : "Cancel this ticket?"}
        footer={
          confirm === "deliver" ? (
            <>
              <Button onClick={throwAway} disabled={busy === "deliver"}>
                Cancel
              </Button>
              <Button
                variant={stale ? "outline" : "primary"}
                icon={noFile ? undefined : <Send className="h-4 w-4" />}
                busy={busy === "deliver"}
                onClick={() => void deliver()}
              >
                {noFile ? "Done" : stale ? "Deliver the older text" : `Deliver ${ready.length === 1 ? "" : `${ready.length} ${things} `}to ${first}`}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={throwAway} disabled={busy === "cancel"}>
                Keep ticket
              </Button>
              <Button
                variant="danger"
                busy={busy === "cancel"}
                onClick={async () => {
                  if (open && !reason.trim()) return setNoReason(true);
                  if (await run("cancel", "cancelTask", open ? { reason } : {})) setConfirm(null);
                }}
              >
                Cancel ticket
              </Button>
            </>
          )
        }
      >
        {confirm === "deliver" ? (
          <div className="space-y-3 text-sm text-ink-2">
            <div aria-live="polite" className="space-y-2 rounded-lg bg-warn-soft px-3 py-2.5 empty:hidden">
              {since.map((m) => (
                <Wrote key={m.id} message={m} first={first} tz={tz} />
              ))}
            </div>
            {noFile ? <p>{several ? `Done tells ${first} that each part is with its client.` : `Done tells ${first} that this request is finished.`}</p> : null}
            {ready.length ? (
              <ul className="space-y-1.5">
                {ready.map((f) => (
                  <FileLine key={f.id} file={f} />
                ))}
              </ul>
            ) : null}
            {stale ? (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2">
                <span className="min-w-0 flex-1 basis-48 text-ink">
                  {ready.length === 1 ? "The draft is newer than this file." : `The draft is newer than ${fileTitle(stale)}.`}
                </span>
                <Button size="sm" variant="primary" busy={busy === "file"} onClick={() => void updateFile()}>
                  Update file
                </Button>
                {draftFile?.problem ? (
                  <p role="alert" className="w-full text-[13px] text-bad">
                    {draftFile.problem}
                  </p>
                ) : null}
              </div>
            ) : null}
            {task.status === "waiting" ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-ink">{first} has not answered your question yet.</p> : null}
            {outdated ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-ink">The request changed after this draft was written.</p> : null}
            {(fromDraft ? draftFile?.old ?? [] : []).map((o) => (
              <p key={o} className="rounded-lg bg-warn-soft px-3 py-2 text-ink">{o}</p>
            ))}
            {fromDraft
              ? (draftFile?.days ?? []).map((d) => (
                  <p key={d} className="rounded-lg bg-warn-soft px-3 py-2 text-ink">{`The draft says ${d}`}</p>
                ))
              : null}
            <div>
              {/* Time is how the pilot measures the work, so a forgotten timer is worth one question. */}
              <label htmlFor={`${etaId}-min`} className="mb-1 block text-[13px] font-medium text-ink">
                {longRun || back || (logged < 60 * 1000 && !minutesChanged) ? timeQuestion : "Time logged"}
                {/* Only after a forgotten timer are they asked for. */}
                {longRun ? null : " (optional)"}
              </label>
              <MinutesField id={`${etaId}-min`} value={typedMinutes === null && minutesText === "0" ? "" : minutesText} onChange={setTypedMinutes} onEnter={() => busy === null && !stale && void deliver()} />
            </div>
            <Failed fail={fail} keys={["deliver"]} />
          </div>
        ) : (
          <div className="space-y-3 text-sm text-ink-2">
            {open ? (
              <Field label="Why?" hint={`${first} will read this.`} error={noReason && !reason.trim() ? `Write why, so ${first} knows.` : null}>
                <Textarea rows={3} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            ) : (
              <p>{first} will no longer see this suggestion.</p>
            )}
            <Failed fail={fail} keys={["cancel"]} />
          </div>
        )}
      </Modal>
    </div>
  );
}
