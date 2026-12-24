"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Check, FileText, ImagePlus, Link2, Pause, Play, Send, X } from "lucide-react";
import { rpc, uploadFile } from "@/lib/client/api";
import { CHANNEL_LABEL, FEEDBACK_LABEL, TASK_STATUS_LABEL, clock, dateOnly, dateTime, minutes, remaining, taskNo, toLocalInput, tzAbbr } from "@/lib/client/format";
import { TASK_CATEGORIES, type FileRow, type Task, type TaskDetail, type TaskStatus } from "@/lib/types";
import { AddFile, FileItem } from "../FileList";
import { TaskThread, Linked } from "../TaskThread";
import { Badge, Button, ErrorNote, Field, Fold, Input, Modal, Select, Spinner, Textarea, composing, cx, useLoad, useNow, useToast, type Tone } from "../ui";
import type { VaNav } from "./Console";
import { Coach, TOURS } from "../Coach";
import { DraftPanel } from "./DraftPanel";
import { Swap, heading, inline, rowH, rowHSmall, ticketDue, useFlash } from "./ticketBits";

export const STATUS_TONE: Record<TaskStatus, Tone> = { suggested: "neutral", received: "accent", in_progress: "dark", waiting: "warn", delivered: "ok", cancelled: "neutral", dismissed: "neutral" };

/** Common delivery times in the VA's own clock, so nobody has to fight the date picker. */
function etaPresets(): { label: string; at: Date }[] {
  const at = (days: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const now = new Date();
  const list = [
    { label: "Today 5 PM", at: at(0, 17) },
    { label: "Tomorrow 9 AM", at: at(1, 9) },
    { label: "Tomorrow 5 PM", at: at(1, 17) },
    { label: "In 2 days, 5 PM", at: at(2, 17) },
  ];
  return list.filter((p) => p.at.getTime() > now.getTime() + 30 * 60 * 1000);
}

export function NewTicketDialog({ open, onClose, projectId, onCreated, projects, userName }: { open: boolean; onClose: () => void; projectId: string; onCreated: (task: Task) => void; projects?: { id: string; client_name: string }[]; userName?: string }) {
  const toast = useToast();
  const first = userName?.split(" ")[0] ?? "the user";
  // Opened from Tickets there is no project yet: the VA picks the client.
  const [pid, setPid] = useState(projectId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Research");
  const [via, setVia] = useState("");
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<File[]>([]);
  // What is missing shows on the field itself, once Create was pressed.
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const proofRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setPid(projectId);
      setProof([]);
      setTitle("");
      setDescription("");
      setCategory("Research");
      setVia("");
      setChecked(false);
      setFailed(null);
    }
  }, [open, projectId]);
  async function save() {
    setChecked(true);
    if (!pid || !title.trim() || !description.trim() || !via) return;
    setBusy(true);
    setFailed(null);
    try {
      const task = await rpc<Task>("createTask", { project_id: pid, title, description, category, requested_via: via });
      let lost = 0;
      for (const file of proof) {
        try {
          const up = await uploadFile(pid, file);
          await rpc("addFile", { project_id: pid, task_id: task.id, kind: "attachment", name: up.name, path: up.path, size: up.size, mime: up.mime, note: "Proof of request" });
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
      title={`Log a request from ${first}`}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={save}>
            Create ticket
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {projects ? (
          <Field label="Client" error={checked && !pid ? "Choose the client." : null}>
            <Select value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="">Choose a client</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Title" error={checked && !title.trim() ? "Add a short title." : null}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Shortlist 3 bed homes near Lincoln Elementary" />
        </Field>
        <Field label={`What ${first} asked for`} error={checked && !description.trim() ? `Write what ${first} asked for.` : null}>
          <Textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {TASK_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label={`How ${first} asked`} error={checked && !via ? "Choose one." : null}>
            <Select value={via} onChange={(e) => setVia(e.target.value)}>
              <option value="" disabled>
                Choose
              </option>
              <option value="text">By text</option>
              <option value="email">By email</option>
              <option value="call">On a call</option>
            </Select>
          </Field>
        </div>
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
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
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

function FileLine({ file }: { file: FileRow }) {
  const Icon = file.url ? Link2 : FileText;
  return (
    <li className="flex items-center gap-2.5 rounded-lg bg-page px-3 py-2 text-ink">
      <Icon className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
      <span className="min-w-0 truncate font-medium">{file.name}</span>
    </li>
  );
}

export function Ticket({ nav, taskId, onChanged }: { nav: VaNav; taskId: string; onChanged: () => void }) {
  const { data, error, loading, reload } = useLoad(() => rpc<TaskDetail>("getTask", { task_id: taskId }), [taskId], { refreshMs: 15000 });
  const [eta, setEta] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<{ key: string; message: string } | null>(null);
  const [flashed, flash] = useFlash();
  const [confirm, setConfirm] = useState<"deliver" | "cancel" | "delivered" | null>(null);
  const [manualMinutes, setManualMinutes] = useState("");
  const [assignVia, setAssignVia] = useState("text");
  // A deliverable that was just removed folds away before the list is read again.
  const [removed, setRemoved] = useState<string[]>([]);
  const known = useRef<Set<string> | null>(null);
  const etaId = useId();
  const task = data?.task;
  const now = useNow(!!task?.timer_started_at);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];

  const etaDirty = useRef(false);
  useEffect(() => {
    etaDirty.current = false;
    setFail(null);
  }, [task?.id]);
  useEffect(() => {
    // A background refresh must not replace a time the VA is in the middle of entering.
    if (task?.eta && toLocalInput(task.eta) === eta) etaDirty.current = false;
    if (!etaDirty.current) setEta(task?.eta ? toLocalInput(task.eta) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.eta]);

  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data || !task) return null;

  /** Runs one change on the ticket. The answer shows where the hand was: the control itself, or a line under it. */
  async function run(key: string, fn: string, args: Record<string, unknown>): Promise<boolean> {
    setBusy(key);
    setFail(null);
    try {
      await rpc(fn, { task_id: taskId, ...args });
      await reload(true);
      onChanged();
      nav.refreshCounts();
      flash(key);
      return true;
    } catch (err) {
      const gone = (err as { status?: number }).status === 409;
      // The user cancelled it or it moved on elsewhere: show the ticket as it is now, with the reason on top.
      setFail({ key: gone ? "ticket" : key, message: (err as Error).message });
      if (gone) {
        setConfirm(null);
        void reload(true);
        onChanged();
      }
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** Stays in the deliver dialog: only the time is added. */
  async function addTime() {
    setBusy("time");
    setFail(null);
    try {
      await rpc("taskTimer", { task_id: taskId, action: "add", minutes: Number(manualMinutes) });
      setManualMinutes("");
      await reload(true);
    } catch (err) {
      setFail({ key: "time", message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const open = ["received", "in_progress", "waiting"].includes(task.status);
  const closed = ["delivered", "cancelled", "dismissed"].includes(task.status);
  const logged = Number(task.logged_ms) + (task.timer_started_at ? Math.max(0, now - new Date(task.timer_started_at).getTime()) : 0);
  const attachments = data.files.filter((f) => f.kind !== "deliverable");
  const deliverables = data.files.filter((f) => f.kind === "deliverable");
  // Files that were there when the ticket opened do not move. One saved or uploaded since then folds in.
  if (!known.current) known.current = new Set(deliverables.map((f) => f.id));
  const due = ticketDue(task, tz, first);
  const etaLeft = remaining(task.eta);
  const client = data.project.client_name;
  const things = deliverables.some((f) => f.url) ? "items" : "files";
  const origin = task.origin_event_id && task.origin_event_title ? { id: task.origin_event_id, title: task.origin_event_title } : null;
  const asked = task.requested_via && ["text", "email", "call"].includes(task.requested_via) ? `${first} asked ${task.requested_via === "call" ? "on a call" : `by ${CHANNEL_LABEL[task.requested_via].toLowerCase()}`}` : null;

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs tabular-nums text-ink-3">{taskNo(task.number)}</span>
          <Badge tone={STATUS_TONE[task.status]}>{task.status === "waiting" ? `Waiting on ${first}` : TASK_STATUS_LABEL[task.status]}</Badge>
          {due.group === "overdue" || due.group === "today" ? <Badge tone={due.tone === "bad" ? "bad" : "warn"}>{due.group === "today" && etaLeft ? `${due.text}, ${etaLeft.text.toLowerCase()}` : due.text}</Badge> : null}
          {open || task.status === "suggested" ? (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setConfirm("cancel")}>
              Cancel ticket
            </Button>
          ) : null}
        </div>
        <h2 className="mt-2 break-words text-lg font-semibold [overflow-wrap:anywhere]">{task.title}</h2>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-2 [overflow-wrap:anywhere]">
          <Linked text={task.description} />
        </p>
        {origin || asked || task.requested_via === "watch" ? (
          <p className="mt-1.5 text-[13px] text-ink-3">
            {task.requested_via === "watch" ? (
              <>
                Opened by a watch.{" "}
                <button className="text-accent hover:underline" onClick={() => nav.go("project", { id: task.project_id, tab: "watches" })}>
                  See its drafted message
                </button>
              </>
            ) : (
              <>
                {asked ?? (task.requested_via === "auto" ? `${first} promised this in` : "From")}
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
        <Failed fail={fail} keys={["ticket"]} className="mt-2" />
      </div>

      {task.status === "suggested" ? (
        <div className="border-y border-line py-4">
          <p className="text-sm">{first} has not sent this yet. Wait before you start.</p>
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
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 min-[1400px]:grid-cols-[190px_minmax(0,1fr)_auto]">
            <Field label="Category" hint={flashed === "cat" ? "Saved" : undefined}>
              <Select value={task.category} disabled={busy === "cat"} onChange={(e) => run("cat", "updateTask", { category: e.target.value })}>
                {[...new Set([...TASK_CATEGORIES, task.category])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <div>
              <label htmlFor={etaId} className="mb-1 block text-[13px] font-medium text-ink-2">
                ETA in your time ({tzAbbr(Intl.DateTimeFormat().resolvedOptions().timeZone)})
              </label>
              <div className="flex gap-2" data-tour="ticket-eta">
                <Input
                  id={etaId}
                  className="min-w-0 tabular-nums"
                  type="datetime-local"
                  value={eta}
                  min={toLocalInput(null)}
                  max="2099-12-31T23:59"
                  onChange={(e) => {
                    etaDirty.current = true;
                    setEta(e.target.value);
                  }}
                />
                <Button className={cx(rowH, "shrink-0")} variant={task.eta ? "outline" : "primary"} disabled={!eta || (!!task.eta && toLocalInput(task.eta) === eta)} busy={busy === "eta"} onClick={() => run("eta", "setTaskEta", { eta: new Date(eta).toISOString() })}>
                  <Swap a={task.eta ? "Update" : "Set ETA"} b="Saved" second={flashed === "eta"} />
                </Button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {etaPresets().map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="btn rounded-full border border-line px-2.5 py-0.5 text-xs tabular-nums text-ink-2 hover:bg-page pointer-coarse:py-2"
                    onClick={() => {
                      etaDirty.current = true;
                      setEta(toLocalInput(p.at.toISOString()));
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs tabular-nums text-ink-3" aria-live="polite">
                {task.eta ? `${first} sees ${inline(dateTime(task.eta, tz, true))}` : `Set this first. ${first} sees it right away.`}
              </p>
            </div>
            <div>
              <span className="mb-1 block text-[13px] font-medium text-ink-2">Time logged</span>
              <div className="flex w-fit items-center gap-2" data-tour="ticket-timer">
                <span className="font-mono text-lg tabular-nums">{clock(logged)}</span>
                {task.timer_started_at ? (
                  <Button size="sm" icon={<Pause className="h-3.5 w-3.5" />} busy={busy === "timer"} onClick={() => run("timer", "taskTimer", { action: "pause" })}>
                    Pause
                  </Button>
                ) : (
                  // On a ticket that waits on the user, starting the timer also takes it back to In progress, so the button says so.
                  <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} busy={busy === "timer"} disabled={task.status === "received"} title={task.status === "received" ? "Set an ETA first" : undefined} onClick={() => run("timer", "taskTimer", { action: "start" })}>
                    {task.status === "waiting" ? "Resume" : "Start"}
                  </Button>
                )}
              </div>
            </div>
          </div>
          <Failed fail={fail} keys={["cat", "eta", "timer"]} className="mt-3" />
        </div>
      ) : (
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] tabular-nums text-ink-2">
          {task.delivered_at ? (
            <span>
              Delivered to {first} {inline(dateTime(task.delivered_at, tz))}
            </span>
          ) : null}
          {Number(task.logged_ms) >= 30 * 1000 ? <span>{minutes(Number(task.logged_ms))} logged</span> : null}
          <span>{task.category}</span>
        </p>
      )}

      <div>
        <h3 className={heading}>About {client}</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn h-7 rounded-full border border-line px-2.5 text-xs text-accent hover:bg-accent-soft" onClick={() => nav.go("project", { id: task.project_id, tab: "profile" })}>
            Deal profile
          </button>
          {data.contextEvents.map((e) => (
            <button key={e.id} className="btn h-7 max-w-full truncate rounded-full border border-line px-2.5 text-xs tabular-nums text-accent hover:bg-accent-soft" onClick={() => nav.go("event", { id: e.id })}>
              {e.title}, {dateOnly(e.occurred_at, tz)}
            </button>
          ))}
        </div>
      </div>

      {attachments.length || !closed ? (
        <div>
          <h3 className={heading}>Files from {first}</h3>
          <div className="mt-2 space-y-2">
            {attachments.map((f) => (
              <FileItem key={f.id} file={f} />
            ))}
            {!closed ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" label={`Add a file ${first} sent you`} onAdded={() => reload(true)} /> : null}
          </div>
        </div>
      ) : null}

      {data.draft !== undefined ? (
        <div data-tour="ticket-draft">
          <DraftPanel key={task.id} taskId={task.id} draft={data.draft ?? null} open={open} userFirst={first} onSaved={() => reload(true)} onChanged={() => reload(true)} />
        </div>
      ) : null}

      {deliverables.length || open ? (
        <div data-tour="ticket-deliverables">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h3 className={heading}>Deliverables</h3>
            {open ? <span className="text-xs text-ink-3">{first} sees these only after you deliver.</span> : null}
          </div>
          <div className="mt-2 space-y-2">
            {deliverables.map((f) => (
              <Fold key={f.id} open={!removed.includes(f.id)} enter={!known.current?.has(f.id)} onGone={() => reload(true)}>
                <FileItem file={f} canDelete={f.status === "draft"} onDeleted={() => setRemoved((ids) => [...ids, f.id])} />
              </Fold>
            ))}
            {open ? <AddFile projectId={task.project_id} taskId={task.id} kind="deliverable" allowLink label="Upload a file" onAdded={() => reload(true)} /> : null}
          </div>
        </div>
      ) : null}

      {task.status === "delivered" ? (
        <div>
          <h3 className={heading}>Did {first} use it?</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {(["used_as_is", "edited", "not_used", "revision_requested"] as const).map((f) => (
              <Button key={f} size="sm" variant={task.agent_feedback === f ? "primary" : "outline"} aria-pressed={task.agent_feedback === f} busy={busy === f} onClick={() => run(f, "setTaskFeedback", { feedback: f })}>
                {f === "revision_requested" ? "Wants changes, reopen ticket" : FEEDBACK_LABEL[f]}
              </Button>
            ))}
          </div>
          <Failed fail={fail} keys={["used_as_is", "edited", "not_used", "revision_requested"]} className="mt-2" />
        </div>
      ) : null}

      <div data-tour="ticket-thread">
        <h3 className={heading}>Messages with {first}</h3>
        <div className="mt-2">
          <TaskThread
            taskId={task.id}
            messages={data.messages}
            viewer="va"
            otherName={first}
            canAsk={task.status === "in_progress"}
            disabled={task.status === "suggested" ? `Messages open once ${first} sends this request.` : task.status === "cancelled" ? "This ticket was cancelled." : null}
            onSent={() => {
              reload(true);
              onChanged();
            }}
          />
        </div>
      </div>

      {open ? (
        <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-white px-4 py-3">
          <span className="min-w-0 truncate text-[13px] tabular-nums text-ink-3">
            {task.status === "received" ? "Set an ETA to start." : deliverables.length === 0 ? (task.status === "waiting" ? `Waiting on ${first}'s answer.` : "Nothing to deliver yet.") : deliverables.length === 1 ? `Ready for ${first}: ${deliverables[0].name}` : `${deliverables.length} ${things} ready for ${first}.`}
          </span>
          <Button data-tour="ticket-deliver" variant="primary" icon={<Send className="h-4 w-4" />} disabled={task.status === "received" || deliverables.length === 0} onClick={() => setConfirm("deliver")}>
            Deliver to {first}
          </Button>
        </div>
      ) : null}

      {open ? <Coach name="va-ticket" steps={TOURS.vaTicket} /> : null}

      <Modal
        open={confirm !== null}
        onClose={() => {
          if (busy !== "deliver" && busy !== "cancel") setConfirm(null);
        }}
        title={confirm === "deliver" ? `Deliver to ${nav.agent.name}` : confirm === "delivered" ? `Delivered to ${nav.agent.name}` : "Cancel this ticket?"}
        footer={
          confirm === "deliver" ? (
            <>
              <Button onClick={() => setConfirm(null)} disabled={busy === "deliver"}>
                Not yet
              </Button>
              <Button
                variant="primary"
                icon={<Send className="h-4 w-4" />}
                busy={busy === "deliver"}
                disabled={busy === "time"}
                onClick={async () => {
                  if (await run("deliver", "deliverTask", {})) setConfirm("delivered");
                }}
              >
                Deliver {deliverables.length === 1 ? "" : `${deliverables.length} ${things} `}to {first}
              </Button>
            </>
          ) : confirm === "delivered" ? (
            <Button variant="primary" autoFocus onClick={() => setConfirm(null)}>
              Done
            </Button>
          ) : (
            <>
              <Button onClick={() => setConfirm(null)} disabled={busy === "cancel"}>
                Keep ticket
              </Button>
              <Button
                variant="danger"
                busy={busy === "cancel"}
                onClick={async () => {
                  if (await run("cancel", "cancelTask", {})) setConfirm(null);
                }}
              >
                Cancel ticket
              </Button>
            </>
          )
        }
      >
        {confirm === "delivered" ? (
          <div className="rise space-y-3 text-sm text-ink-2">
            <p className="flex items-center gap-2 font-medium text-ok">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ok-soft">
                <Check className="h-4 w-4" aria-hidden />
              </span>
              {first} has {deliverables.length === 1 ? "it" : deliverables.length === 2 ? "both" : `all ${deliverables.length}`} in Notique now.
            </p>
            <ul className="space-y-1.5">
              {deliverables.map((f) => (
                <FileLine key={f.id} file={f} />
              ))}
            </ul>
            <p className="tabular-nums">
              {first} sends {deliverables.length === 1 ? "it" : "them"} to {client}.{Number(task.logged_ms) >= 30 * 1000 ? ` ${minutes(Number(task.logged_ms))} logged.` : ""}
            </p>
          </div>
        ) : confirm === "deliver" ? (
          <div className="space-y-3 text-sm text-ink-2">
            <p className="text-ink">
              {first} sees {deliverables.length === 1 ? "this" : deliverables.length === 2 ? "both of these" : `these ${deliverables.length}`} in Notique right away:
            </p>
            <ul className="space-y-1.5">
              {deliverables.map((f) => (
                <FileLine key={f.id} file={f} />
              ))}
            </ul>
            <p>
              {first} sends {deliverables.length === 1 ? "it" : "them"} to {client}. Check that nothing reads as already sent.
            </p>
            {logged < 60 * 1000 ? (
              // Time is how the pilot measures the work, so a forgotten timer is worth one question.
              <div className="rounded-lg bg-warn-soft px-3 py-2.5 text-[13px]">
                <label htmlFor={`${etaId}-min`} className="font-medium text-ink">
                  No time is logged. How many minutes did this take?
                </label>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    id={`${etaId}-min`}
                    className={cx(rowHSmall, "!w-24 tabular-nums")}
                    type="number"
                    min={1}
                    max={600}
                    inputMode="numeric"
                    value={manualMinutes}
                    onChange={(e) => setManualMinutes(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !composing(e) && manualMinutes && busy === null) void addTime();
                    }}
                  />
                  <Button size="sm" className="pointer-coarse:!h-11" disabled={!manualMinutes || (busy !== null && busy !== "time")} busy={busy === "time"} onClick={addTime}>
                    Add time
                  </Button>
                </div>
              </div>
            ) : (
              <p className="tabular-nums">{task.timer_started_at ? `The timer stops at ${clock(logged)}.` : `${minutes(logged)} logged.`}</p>
            )}
            <Failed fail={fail} keys={["deliver", "time"]} />
          </div>
        ) : (
          <div className="space-y-3 text-sm text-ink-2">
            <p>{first} will see this request as cancelled. It cannot be opened again.</p>
            <Failed fail={fail} keys={["cancel"]} />
          </div>
        )}
      </Modal>
    </div>
  );
}
