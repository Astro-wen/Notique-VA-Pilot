"use client";
import { useEffect, useState } from "react";
import { rpc } from "@/lib/client/api";
import { FEEDBACK_LABEL, dateTime, isPast } from "@/lib/client/format";
import type { FileRow, Task, TaskDetail } from "@/lib/types";
import { AddFile, FileItem, TextPreview, isShortText } from "../FileList";
import { TaskThread, Linked } from "../TaskThread";
import { useSession } from "../Session";
import { Badge, Button, ErrorNote, Field, Input, Modal, Select, Spinner, Textarea, useLoad, useToast, type Tone } from "../ui";

export const AGENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  suggested: { label: "Suggested", tone: "neutral" },
  received: { label: "Sent to assistant", tone: "accent" },
  in_progress: { label: "In progress", tone: "dark" },
  waiting: { label: "Needs your answer", tone: "warn" },
  delivered: { label: "Delivered", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** A heading inside the card: plain words, one size down from the title. */
const label = "text-[13px] font-semibold text-ink-2";

export function TaskFormDialog({ open, onClose, projectId, task, onSaved, projects }: { open: boolean; onClose: () => void; projectId: string; task?: Task | null; onSaved: (task: Task) => void; projects?: { id: string; client_name: string }[] }) {
  const toast = useToast();
  const { me } = useSession();
  const assistant = me?.assistant?.split(" ")[0];
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState<string | null>(null);
  const [pid, setPid] = useState(projectId);
  // What is missing shows under its own field. What the server refused shows above the buttons.
  const [missing, setMissing] = useState<{ client?: string; title?: string; details?: string }>({});
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setPid(projectId || (projects?.length === 1 ? projects[0].id : ""));
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setLocked(null);
    setMissing({});
    setFailed(null);
    // Only when the dialog opens or a different request is edited. The parent refreshes in the
    // background and hands in a new object each time, which must never wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);
  async function save() {
    const gaps = {
      client: !task && !pid ? "Choose a client." : undefined,
      title: title.trim() ? undefined : "Say what you need.",
      details: description.trim() ? undefined : "Add a few details.",
    };
    setMissing(gaps);
    if (gaps.client || gaps.title || gaps.details) return;
    setFailed(null);
    setBusy(true);
    try {
      const saved = task ? await rpc<Task>("updateTask", { task_id: task.id, title, description }) : await rpc<Task>("createTask", { project_id: pid, title, description });
      onSaved(saved);
      onClose();
    } catch (err) {
      // Someone else moved the request on while this was open. Keep what was typed and offer the next best path.
      if (task && (err as { status?: number }).status === 409) setLocked((err as Error).message);
      else setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const canMessage = !!task && !!locked && !/delivered|cancelled|dismissed/.test(locked);
  async function sendAsMessage() {
    if (!task) return;
    const parts = [title.trim() !== task.title ? `New title: ${title.trim()}` : "", description.trim() !== task.description ? description.trim() : ""].filter(Boolean);
    if (!parts.length) {
      onClose();
      return;
    }
    setFailed(null);
    setBusy(true);
    try {
      await rpc("sendTaskMessage", { task_id: task.id, body: `Change to this request:\n${parts.join("\n")}` });
      toast("Sent as a message.");
      onSaved({ ...task });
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
      onClose={onClose}
      title={task ? "Edit request" : "New request"}
      footer={
        <>
          <Button onClick={onClose}>{locked ? "Discard my change" : "Cancel"}</Button>
          {canMessage ? (
            <Button variant="primary" busy={busy} onClick={sendAsMessage}>
              Send my change as a message
            </Button>
          ) : locked ? null : (
            <Button variant="primary" busy={busy} onClick={save}>
              {task ? "Save" : assistant ? `Send to ${assistant}` : "Send request"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {locked ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">{locked}{canMessage ? " Your text is still here. Send it as a message instead." : ""}</p> : null}
        {projects && !task ? (
          <Field label="Client" error={missing.client}>
            <Select value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="" disabled>
                Choose a client
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="What do you need?" error={missing.title}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Draft a follow-up email after Saturday's showing" />
        </Field>
        <Field label="Details" error={missing.details}>
          <Textarea rows={4} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it should cover, tone, anything to avoid" />
        </Field>
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

/**
 * The files of the latest delivery, newest first, and the ones an earlier delivery carried. The thread
 * records each delivery, so a file saved after the delivery before last belongs to the latest one.
 */
function deliveryRounds(detail: TaskDetail, files: FileRow[]): { latest: FileRow[]; earlier: FileRow[] } {
  const newestFirst = [...files].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const delivered = detail.messages.filter((m) => m.sender_role === "system" && / delivered /.test(m.body)).map((m) => m.created_at).sort();
  const before = delivered.length > 1 ? delivered[delivered.length - 2] : null;
  if (!before) return { latest: newestFirst, earlier: [] };
  const latest = newestFirst.filter((f) => f.created_at > before);
  return latest.length ? { latest, earlier: newestFirst.filter((f) => f.created_at <= before) } : { latest: newestFirst, earlier: [] };
}

export function TaskCard({ taskId, vaName, tz, preview, startEditing, onClose, onChanged }: { taskId: string | null; vaName: string; tz: string; preview?: boolean; startEditing?: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => (taskId ? rpc<TaskDetail>("getTask", { task_id: taskId }) : Promise.resolve(null)), [taskId], { refreshMs: taskId ? 15000 : undefined });
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    if (taskId && startEditing) setEdit(true);
  }, [taskId, startEditing]);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [revision, setRevision] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // What went wrong, and which action it belongs to, so it shows beside that action.
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    setProblem(null);
    setShowEarlier(false);
  }, [taskId]);
  const task = data?.task;

  async function run(key: string, fn: string, args: Record<string, unknown>): Promise<boolean> {
    setBusy(key);
    setProblem(null);
    try {
      await rpc(fn, { task_id: taskId, ...args });
      // Close the small dialogs only once the action went through, so a typed note survives a failed save.
      setConfirmCancel(false);
      setRevision(null);
      await reload(true);
      onChanged();
      return true;
    } catch (err) {
      setProblem({ key, message: (err as Error).message });
      return false;
    } finally {
      setBusy(null);
    }
  }
  const trouble = (...keys: string[]) =>
    problem && keys.includes(problem.key) ? (
      <p role="alert" className="mt-2 text-xs text-bad">
        {problem.message}
      </p>
    ) : null;

  const status = task ? AGENT_STATUS[task.status] ?? AGENT_STATUS.suggested : null;
  const files = (data?.files ?? []).filter((f) => !(preview && f.kind === "deliverable" && f.status === "draft"));
  const deliverables = files.filter((f) => f.kind === "deliverable");
  const attachments = files.filter((f) => f.kind !== "deliverable");
  const canEdit = !preview && !!task && ["suggested", "received"].includes(task.status);
  const canCancel = !preview && !!task && ["received", "in_progress", "waiting"].includes(task.status);
  const canAttach = !preview && !!task && !["cancelled", "delivered", "dismissed"].includes(task.status);
  const Va = vaName === "your assistant" ? "Your assistant" : vaName;
  const suggested = task?.status === "suggested";
  const delivered = task?.status === "delivered";
  // When the assistant is waiting for an answer, or the work is in, that comes first and the request itself moves down.
  const answerFirst = task?.status === "waiting";
  const requestBelow = answerFirst || delivered;
  const rounds = data && deliverables.length ? (delivered ? deliveryRounds(data, deliverables) : { latest: [], earlier: [...deliverables].reverse() }) : null;

  const when = !task
    ? ""
    : delivered
      ? dateTime(task.delivered_at, tz)
      : task.status === "waiting"
        ? `${Va} continues once you answer.`
        : task.status === "in_progress" && task.eta
          ? `${isPast(task.eta) ? "Was expected" : "Expected"} ${dateTime(task.eta, tz, true)}`
          : task.status === "received"
            ? `${Va} will set a delivery time shortly.`
            : suggested && task.origin_event_title
              ? `From ${task.origin_event_title}`
              : "";

  const request = task ? (
    <p className="whitespace-pre-wrap break-words text-sm text-ink-2 [overflow-wrap:anywhere]">
      <Linked text={task.description} />
    </p>
  ) : null;

  const thread =
    task && !suggested ? (
      <TaskThread
        taskId={task.id}
        messages={data!.messages}
        viewer={preview ? "va" : "agent"}
        otherName={preview ? "User" : vaName}
        tz={tz}
        placeholder={answerFirst ? `Answer ${vaName}` : undefined}
        disabled={preview ? "Preview only. Messages are sent from the ticket." : task.status === "cancelled" ? "This request was cancelled." : null}
        onSent={() => {
          reload(true);
          onChanged();
        }}
      />
    ) : null;

  return (
    <Modal open={!!taskId} onClose={onClose} title={suggested ? "Suggested request" : "Your request"} wide>
      {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
      {loading && !data ? <Spinner /> : null}
      {task && status ? (
        <div className="space-y-5">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge tone={status.tone}>{status.label}</Badge>
              {when ? <span className={task.status === "in_progress" && isPast(task.eta) ? "text-[13px] tabular-nums text-warn" : "text-[13px] tabular-nums text-ink-2"}>{when}</span> : null}
            </div>
            <h3 className="mt-2 text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">{task.title}</h3>
            {requestBelow ? null : <div className="mt-1">{request}</div>}
          </div>

          {suggested && !preview ? (
            <div>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" busy={busy === "assign"} onClick={() => run("assign", "assignTask", {})}>
                  Send to {vaName}
                </Button>
                <Button onClick={() => setEdit(true)}>Edit</Button>
                <Button
                  variant="ghost"
                  busy={busy === "dismiss"}
                  onClick={async () => {
                    const id = task.id;
                    if (!(await run("dismiss", "dismissTask", {}))) return;
                    onClose();
                    toast("Suggestion dismissed.", { action: { label: "Undo", run: () => rpc("dismissTask", { task_id: id, undo: true }).then(onChanged, () => {}) } });
                  }}
                >
                  Dismiss
                </Button>
              </div>
              {trouble("assign", "dismiss")}
            </div>
          ) : null}

          {answerFirst ? thread : null}

          {rounds && delivered ? (
            <div>
              <div className="space-y-3">
                {rounds.latest.map((f) => (
                  <div key={f.id} className="space-y-1.5">
                    <FileItem file={f} tz={tz} />
                    {isShortText(f) ? <TextPreview file={f} /> : null}
                  </div>
                ))}
              </div>
              {!preview ? (
                <div className="mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <p className="text-sm text-ink-2">You send this to your client yourself.</p>
                    <Button size="sm" onClick={() => setRevision("")}>
                      Ask for changes
                    </Button>
                  </div>
                  <h4 className="mt-4 text-sm font-medium">Did you use it?</h4>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(["used_as_is", "edited", "not_used"] as const).map((f) => (
                      <Button key={f} size="sm" variant={task.agent_feedback === f ? "primary" : "outline"} aria-pressed={task.agent_feedback === f} busy={busy === f} onClick={() => run(f, "setTaskFeedback", { feedback: f })}>
                        {f === "edited" ? "Edited it" : FEEDBACK_LABEL[f]}
                      </Button>
                    ))}
                  </div>
                  {trouble("used_as_is", "edited", "not_used")}
                </div>
              ) : null}
              {rounds.earlier.length ? (
                <div className="mt-3">
                  <Button size="sm" variant="ghost" className="-ml-3" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                    {showEarlier ? "Hide earlier versions" : rounds.earlier.length === 1 ? "Show 1 earlier version" : `Show ${rounds.earlier.length} earlier versions`}
                  </Button>
                  {showEarlier ? (
                    <div className="mt-2 space-y-2">
                      {rounds.earlier.map((f) => (
                        <FileItem key={f.id} file={f} tz={tz} />
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {rounds && !delivered ? (
            <div>
              <h4 className={label}>Delivered earlier</h4>
              <div className="mt-2 space-y-2">
                {rounds.earlier.map((f) => (
                  <FileItem key={f.id} file={f} tz={tz} />
                ))}
              </div>
            </div>
          ) : null}

          {thread && !answerFirst ? <div className="border-t border-line pt-4">{thread}</div> : null}

          {requestBelow || attachments.length || canAttach || canCancel || (canEdit && !suggested) ? (
            <div className="space-y-3 border-t border-line pt-4">
              {requestBelow ? (
                <div>
                  <h4 className={label}>The request</h4>
                  <div className="mt-1">{request}</div>
                </div>
              ) : null}
              {attachments.length ? (
                <div>
                  <h4 className={label}>Attached</h4>
                  <div className="mt-2 space-y-2">
                    {attachments.map((f) => (
                      <FileItem key={f.id} file={f} tz={tz} canDelete={!preview && f.uploaded_role === "agent"} onDeleted={() => reload(true)} />
                    ))}
                  </div>
                </div>
              ) : null}
              {canAttach || canCancel || (canEdit && !suggested) ? (
                <div className="flex flex-wrap items-start gap-x-2 gap-y-3">
                  {canAttach ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" allowLink label="Attach file" onAdded={() => reload(true)} /> : null}
                  {canCancel || (canEdit && !suggested) ? (
                    <div className="flex gap-2">
                      {canEdit && !suggested ? (
                        <Button size="sm" onClick={() => setEdit(true)}>
                          Edit request
                        </Button>
                      ) : null}
                      {canCancel ? (
                        <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(true)}>
                          Cancel request
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <TaskFormDialog
        open={edit}
        onClose={() => {
          setEdit(false);
          // Opened straight into the editor from a suggestion's Edit: Cancel goes back to the list, not to the card.
          if (startEditing) onClose();
        }}
        projectId={task?.project_id ?? ""}
        task={task}
        onSaved={() => {
          reload(true);
          onChanged();
        }}
      />
      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel this request?"
        footer={
          <>
            <Button onClick={() => setConfirmCancel(false)}>Keep request</Button>
            <Button variant="danger" busy={busy === "cancel"} onClick={() => run("cancel", "cancelTask", {})}>
              Cancel request
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          {Va} stops working on it.{deliverables.length ? " What was already delivered stays in Files." : ""}
        </p>
        {trouble("cancel")}
      </Modal>
      <Modal
        open={revision !== null}
        onClose={() => setRevision(null)}
        title="Ask for changes"
        footer={
          <>
            <Button onClick={() => setRevision(null)}>Cancel</Button>
            <Button variant="primary" busy={busy === "rev"} disabled={!revision?.trim()} onClick={() => run("rev", "setTaskFeedback", { feedback: "revision_requested", note: revision })}>
              Send to {vaName}
            </Button>
          </>
        }
      >
        <Field label="What should change?">
          <Textarea rows={4} value={revision ?? ""} onChange={(e) => setRevision(e.target.value)} placeholder="Shorter, and lead with the price drop" />
        </Field>
        {trouble("rev")}
      </Modal>
    </Modal>
  );
}
