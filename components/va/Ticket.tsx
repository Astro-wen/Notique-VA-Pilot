"use client";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Pause, Play, Send, X } from "lucide-react";
import { rpc, uploadFile } from "@/lib/client/api";
import { CHANNEL_LABEL, FEEDBACK_LABEL, TASK_STATUS_LABEL, clock, dateOnly, dateTime, remaining, taskNo, toLocalInput, tzAbbr } from "@/lib/client/format";
import { TASK_CATEGORIES, type Task, type TaskDetail, type TaskStatus } from "@/lib/types";
import { AddFile, FileItem } from "../FileList";
import { TaskThread, Linked } from "../TaskThread";
import { Badge, Button, ErrorNote, Field, Input, Modal, Select, Spinner, Textarea, useLoad, useNow, useToast, type Tone } from "../ui";
import type { VaNav } from "./Console";
import { Coach, TOURS } from "../Coach";
import { DraftPanel } from "./DraftPanel";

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
  // Opened from Tickets there is no project yet: the VA picks the client.
  const [pid, setPid] = useState(projectId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Research");
  const [via, setVia] = useState("");
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<File[]>([]);
  const proofRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setPid(projectId);
      setProof([]);
      setTitle("");
      setDescription("");
      setCategory("Research");
      setVia("");
    }
  }, [open]);
  async function save() {
    if (!pid) return toast("Choose which client this is for.", { tone: "error" });
    if (!title.trim() || !description.trim()) return toast("Add a title and what the user asked for.", { tone: "error" });
    if (!via) return toast("Choose how the user asked for this.", { tone: "error" });
    setBusy(true);
    try {
      const task = await rpc<Task>("createTask", { project_id: pid, title, description, category, requested_via: via });
      let failed = 0;
      for (const file of proof) {
        try {
          const up = await uploadFile(pid, file);
          await rpc("addFile", { project_id: pid, task_id: task.id, kind: "attachment", name: up.name, path: up.path, size: up.size, mime: up.mime, note: "Proof of request" });
        } catch {
          failed += 1;
        }
      }
      if (failed) toast(`The ticket was created, but ${failed === 1 ? "one screenshot" : `${failed} screenshots`} did not upload. Add it from the ticket.`, { tone: "error" });
      onCreated(task);
      onClose();
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={`Log a request from ${userName?.split(" ")[0] ?? "the user"}`}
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
      <div className="mt-4 space-y-4">
        <p className="-mt-1 text-[13px] text-ink-3">Use this when {userName?.split(" ")[0] ?? "the user"} asks for something by text, email or phone, so nothing is lost. {userName?.split(" ")[0] ?? "The user"} sees it as a request. Set the ETA on the ticket next.</p>
        {projects ? (
          <Field label="Client">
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
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Shortlist 3 bed homes near Lincoln Elementary" />
        </Field>
        <Field label="What the user asked for">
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
          <Field label="Requested via">
            <Select value={via} onChange={(e) => setVia(e.target.value)}>
              <option value="" disabled>
                Choose
              </option>
              <option value="text">Text</option>
              <option value="email">Email</option>
              <option value="call">Call</option>
            </Select>
          </Field>
        </div>
        <Field label="Proof of the request" hint="Optional. Attach a screenshot of the text or email where the user asked.">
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
        </Field>
      </div>
    </Modal>
  );
}

export function Ticket({ nav, taskId, onChanged }: { nav: VaNav; taskId: string; onChanged: () => void }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => rpc<TaskDetail>("getTask", { task_id: taskId }), [taskId], { refreshMs: 15000 });
  const [eta, setEta] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"deliver" | "cancel" | null>(null);
  const [manualMinutes, setManualMinutes] = useState("");
  const [assignVia, setAssignVia] = useState("text");
  const task = data?.task;
  const now = useNow(!!task?.timer_started_at);
  const tz = nav.agent.timezone;

  const etaDirty = useRef(false);
  useEffect(() => {
    etaDirty.current = false;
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

  async function run(key: string, fn: string, args: Record<string, unknown>, done?: string) {
    setBusy(key);
    try {
      await rpc(fn, { task_id: taskId, ...args });
      if (done) toast(done);
      await reload(true);
      onChanged();
      nav.refreshCounts();
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
      // The user cancelled it or it moved on elsewhere: show the ticket as it is now.
      if ((err as { status?: number }).status === 409) {
        void reload(true);
        onChanged();
      }
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const open = ["received", "in_progress", "waiting"].includes(task.status);
  const logged = Number(task.logged_ms) + (task.timer_started_at ? Math.max(0, now - new Date(task.timer_started_at).getTime()) : 0);
  const attachments = data.files.filter((f) => f.kind !== "deliverable");
  const deliverables = data.files.filter((f) => f.kind === "deliverable");
  const etaLeft = remaining(task.eta);
  const label = "text-xs font-semibold uppercase tracking-wide text-ink-3";

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-ink-3">{taskNo(task.number)}</span>
          <Badge tone={STATUS_TONE[task.status]}>{TASK_STATUS_LABEL[task.status]}</Badge>
          {task.requested_via === "auto" ? <Badge tone="accent">Opened automatically from a conversation</Badge> : task.requested_via && task.requested_via !== "in_app" ? <Badge>Requested by {CHANNEL_LABEL[task.requested_via]?.toLowerCase()}</Badge> : null}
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
        {task.origin_event_title ? <p className="mt-1 text-xs text-ink-3">Came out of: {task.origin_event_title}</p> : null}
      </div>

      {task.status === "suggested" ? (
        <div className="rounded-lg bg-page p-3 text-[13px] text-ink-2">
          <p>The user has not assigned this yet. Do not start work.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span>If the user approved it outside the app:</span>
            <Select aria-label="How the user approved" className="!h-8 !w-auto" value={assignVia} onChange={(e) => setAssignVia(e.target.value)}>
              <option value="text">by text</option>
              <option value="email">by email</option>
              <option value="call">on a call</option>
            </Select>
            <Button size="sm" busy={busy === "assign"} onClick={() => run("assign", "assignTask", { requested_via: assignVia }, "Ticket assigned.")}>
              Assign for the user
            </Button>
          </div>
        </div>
      ) : null}

      {open ? (
        <div className="grid gap-4 rounded-xl border border-line p-4 xl:grid-cols-[170px_minmax(0,1fr)_auto]">
          <Field label="Category">
            <Select value={task.category} onChange={(e) => run("cat", "updateTask", { category: e.target.value })}>
              {[...new Set([...TASK_CATEGORIES, task.category])].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label={`ETA (${tzAbbr(Intl.DateTimeFormat().resolvedOptions().timeZone)}, your time)`} hint={task.eta ? `User sees ${dateTime(task.eta, tz, true)}${task.status === "waiting" ? ", while you wait for the user" : etaLeft ? `, ${etaLeft.text.toLowerCase()}` : ""}` : "Set this first. The user sees it right away."}>
            <div className="flex gap-2" data-tour="ticket-eta">
              <Input className="min-w-0" type="datetime-local" value={eta} min={toLocalInput(null)} max="2099-12-31T23:59" onChange={(e) => {
                etaDirty.current = true;
                setEta(e.target.value);
              }} />
              <Button className="!h-9 shrink-0" variant={task.eta ? "outline" : "primary"} disabled={!eta || (!!task.eta && toLocalInput(task.eta) === eta)} busy={busy === "eta"} onClick={() => run("eta", "setTaskEta", { eta: new Date(eta).toISOString() }, "ETA saved.")}>
                {task.eta ? "Update" : "Set"}
              </Button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {etaPresets().map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-2 hover:bg-page"
                  onClick={() => {
                    etaDirty.current = true;
                    setEta(toLocalInput(p.at.toISOString()));
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </Field>
          <div>
            <span className="mb-1 block text-[13px] font-medium text-ink-2">Time logged</span>
            <div className="flex w-fit items-center gap-2" data-tour="ticket-timer">
              <span className="font-mono text-lg">{clock(logged)}</span>
              {task.timer_started_at ? (
                <Button size="sm" icon={<Pause className="h-3.5 w-3.5" />} busy={busy === "timer"} onClick={() => run("timer", "taskTimer", { action: "pause" })}>
                  Pause
                </Button>
              ) : (
                <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} busy={busy === "timer"} disabled={task.status === "received"} title={task.status === "received" ? "Set an ETA first" : task.status === "waiting" ? "Starting the timer resumes this ticket" : undefined} onClick={() => run("timer", "taskTimer", { action: "start" })}>
                  Start
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-ink-2">
          <div>Category: {task.category}</div>
          {Number(task.logged_ms) > 0 ? <div>Time logged: {clock(Number(task.logged_ms))}</div> : null}
          {task.delivered_at ? <div>Delivered {dateTime(task.delivered_at, tz)}</div> : null}
        </dl>
      )}

      {data.contextEvents.length ? (
        <div>
          <h3 className={label}>Context</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {data.contextEvents.map((e) => (
              <button key={e.id} className="h-7 rounded-full border border-line px-2.5 text-xs text-accent hover:bg-accent-soft" onClick={() => nav.go("event", { id: e.id })}>
                {e.title}, {dateOnly(e.occurred_at, tz)}
              </button>
            ))}
            <button className="h-7 rounded-full border border-line px-2.5 text-xs text-accent hover:bg-accent-soft" onClick={() => nav.go("project", { id: task.project_id, tab: "profile" })}>
              Deal profile
            </button>
          </div>
        </div>
      ) : null}

      <div>
        <h3 className={label}>Files from the user</h3>
        <div className="mt-2 space-y-2">
          {attachments.length === 0 ? <p className="text-[13px] text-ink-3">None attached.</p> : attachments.map((f) => <FileItem key={f.id} file={f} />)}
          {!["delivered", "cancelled", "dismissed"].includes(task.status) ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" label="Add a file the user sent you" onAdded={() => reload(true)} /> : null}
        </div>
      </div>

      {data.draft !== undefined ? <div data-tour="ticket-draft"><DraftPanel taskId={task.id} draft={data.draft ?? null} open={open} onSaved={() => reload(true)} onChanged={() => reload(true)} /></div> : null}

      <div data-tour="ticket-deliverables">
        <h3 className={label}>Deliverables</h3>
        <div className="mt-2 space-y-2">
          {deliverables.length === 0 ? <p className="text-[13px] text-ink-3">{open ? "Upload the file or paste a link to the document. The user sees it only after you mark the ticket delivered." : "None."}</p> : null}
          {deliverables.map((f) => (
            <FileItem key={f.id} file={f} canDelete={f.status === "draft"} onDeleted={() => reload(true)} />
          ))}
          {open ? <AddFile projectId={task.project_id} taskId={task.id} kind="deliverable" allowLink label="Upload deliverable" onAdded={() => reload(true)} /> : null}
        </div>
      </div>

      {task.status === "delivered" ? (
        <div className="rounded-xl border border-line p-4">
          <h3 className={label}>User feedback</h3>
          {task.agent_feedback ? <p className="mt-2 text-sm font-medium">{FEEDBACK_LABEL[task.agent_feedback]}</p> : <p className="mt-2 text-[13px] text-ink-3">Not recorded yet. If the user told you outside the app, record it here.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {(["used_as_is", "edited", "not_used", "revision_requested"] as const).map((f) => (
              <Button key={f} size="sm" variant={task.agent_feedback === f ? "primary" : "outline"} busy={busy === f} onClick={() => run(f, "setTaskFeedback", { feedback: f }, f === "revision_requested" ? "Reopened for revision." : "Feedback recorded.")}>
                {FEEDBACK_LABEL[f]}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div data-tour="ticket-thread">
        <h3 className={label}>Messages with {nav.agent.name.split(" ")[0]}</h3>
        <div className="mt-2">
          <TaskThread
            taskId={task.id}
            messages={data.messages}
            viewer="va"
            otherName={nav.agent.name.split(" ")[0]}
            canAsk={task.status === "in_progress"}
            disabled={task.status === "suggested" ? "Messaging opens once the user assigns this task." : task.status === "cancelled" ? "This ticket was cancelled." : null}
            onSent={() => {
              reload(true);
              onChanged();
            }}
          />
        </div>
      </div>

      {open ? (
        <div className="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-white px-4 py-3">
          <span className="text-[13px] text-ink-3">{task.status === "received" ? "Set an ETA to start." : deliverables.length === 0 ? "Add a deliverable to finish." : "Deliverables are saved. Mark it delivered when you are done."}</span>
          <Button data-tour="ticket-deliver" variant="primary" icon={<Send className="h-4 w-4" />} disabled={task.status === "received" || deliverables.length === 0} onClick={() => setConfirm("deliver")}>
            Mark delivered
          </Button>
        </div>
      ) : null}

      {open ? <Coach name="va-ticket" steps={TOURS.vaTicket} /> : null}

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === "deliver" ? "Deliver to the user?" : "Cancel this ticket?"}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Go back</Button>
            {confirm === "deliver" ? (
              <Button variant="primary" busy={busy === "deliver"} onClick={() => run("deliver", "deliverTask", {}, "Delivered.")}>
                Deliver
              </Button>
            ) : (
              <Button variant="danger" busy={busy === "cancel"} onClick={() => run("cancel", "cancelTask", {}, "Ticket cancelled.")}>
                Cancel ticket
              </Button>
            )}
          </>
        }
      >
        <p className="text-sm text-ink-2">
          {confirm === "deliver"
            ? `${nav.agent.name} will see ${deliverables.length} ${deliverables.length === 1 ? "deliverable" : "deliverables"} and the timer stops at ${clock(logged)}. ${nav.agent.name.split(" ")[0]} sends this to the client. Make sure it does not read as if it was already sent.`
            : "The user sees it as cancelled. Use this only if the user no longer needs it."}
        </p>
        {confirm === "deliver" && logged < 60 * 1000 ? (
          // Time is how the pilot measures the work, so a forgotten timer is worth one question.
          <div className="mt-3 rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-ink-2">
            <div className="font-medium text-ink">No time is logged. How many minutes did this take?</div>
            <div className="mt-2 flex items-center gap-2">
              <Input className="!h-8 w-24" type="number" min={1} max={600} inputMode="numeric" aria-label="Minutes worked" value={manualMinutes} onChange={(e) => setManualMinutes(e.target.value)} />
              <Button
                size="sm"
                disabled={!manualMinutes || busy !== null}
                busy={busy === "time"}
                onClick={async () => {
                  // Stays in the deliver dialog: only the time is added.
                  setBusy("time");
                  try {
                    await rpc("taskTimer", { task_id: taskId, action: "add", minutes: Number(manualMinutes) });
                    setManualMinutes("");
                    toast("Time added.");
                    await reload(true);
                  } catch (err) {
                    toast((err as Error).message, { tone: "error" });
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                Add time
              </Button>
            </div>
            <p className="mt-1.5 text-xs text-ink-3">Next time, press Start when you begin work.</p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
