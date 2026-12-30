"use client";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { SEND_MS, rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { MAYBE_DROPPED, changeForUser, changedSinceWords, correctionForTicket, correctionForUser, dateTime, dayName, expectedOpen, hourOf, inSentence, openedLine, requestParts, taskState, toLocalInput } from "@/lib/client/format";
import { backLine, dayGone, notStartedBack, whatComes, withBack } from "@/lib/client/back";
import { OPENED_LINE, forHerToRead, originLine } from "@/lib/client/origin";
import { hourSaid } from "@/lib/server/hour";
import { DETAILS_MAX, dropSent, readRequestDraft, splitRequest, tryOf, withRest, withoutRest, writeRequestDraft } from "@/lib/client/requestDraft";
import { addToRequest, fileMark, filesLeft, notThrough, type FilesSent } from "@/lib/client/requestFiles";
import { addedLeft, didNotGo, filesGoing, keepAdded, keepFilesLeft, readFilesLeft, stillLeft } from "@/lib/client/filesLeft";
import { onlyThanks, usedByOpening } from "@/lib/client/finished";
import { useKeepOpen } from "@/lib/client/keepOpen";
import { sameTry, type Try } from "@/lib/client/tries";
import { firstName, sendTo, sentTo } from "@/lib/client/who";
import type { Correction } from "@/lib/client/amounts";
import { NONE, NO_CLIENT, currentClients } from "@/lib/ownCard";
import { deliveryRounds, earlierLabel } from "@/lib/client/rounds";
import { PARTS_PUT, SEVERAL } from "@/lib/several";
import { stillAsked } from "@/lib/lastWord";
import { CLOSED, OPEN_WORK } from "@/lib/tickets";
import type { FileRow, Task, TaskDetail, TaskMessage } from "@/lib/types";
import { RequestFiles } from "./RequestFiles";
import { AddFile, FileItem, TextPreview, fileTitle, isShortText } from "../FileList";
import { Amounts } from "../Amounts";
import { ChangedAfter } from "../ChangedAfter";
import { TaskThread, keepUnsent, readUnsent, useGrow } from "../TaskThread";
import { useSession } from "../Session";
import { Badge, Button, ErrorNote, Field, Input, Modal, Restored, Select, Spinner, Textarea, composing, cx, useLoad, useToast } from "../ui";

/** What the assistant's console writes on the picture of a text or an email that asked for something. How it was filed is not for the User. */
const FILING_NOTE = /^(Proof of request|Screenshot of the request)$/i;

const TOO_LONG = "This is too long. Put the rest in a file or a message.";

/** A heading inside the card: plain words, one size down from the title. */
const label = "text-note-up font-semibold text-ink-2";

export function TaskFormDialog({ open, onClose, projectId, task, start, details: startDetails = "", update, onSaved, onUnsure, projects }: { open: boolean; onClose: () => void; projectId: string; task?: Task | null; /** What a new request says when it opens. */ start?: string; /** What its details say then. */ details?: string; /** On a client's page: the words that ask for an update, offered while nothing is typed. */ update?: string; /** `later`: the form was closed before the answer came and stands open again with other words, so it stays. */ onSaved: (task: Task, later?: boolean) => void; /** Closed, and the answer was lost: it may be there. */ onUnsure?: () => void; projects?: { id: string; client_name: string; is_own?: boolean }[] }) {
  const toast = useToast();
  const { me } = useSession();
  const assistant = firstName(me?.assistant);
  const user = me?.profile.id ?? "";
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // The day is optional. Its field opens on demand, or when the request has one.
  const [needed, setNeeded] = useState("");
  const [dated, setDated] = useState(false);
  // As they were when the window opened. The request may change elsewhere while it is open, and that is no change of the User here.
  const [began, setBegan] = useState({ title: "", description: "", day: "", hour: "" });
  const { day: was, hour: wasHour } = began;
  // A day that has passed can stand on an old request. It cannot be chosen anew.
  const today = toLocalInput(null, me?.profile.timezone).slice(0, 10);
  // Its hour is what the field holds. The day of a showing and the day before one keep what their sentence says.
  const timed = !task || (task.day_kind ?? "by") === "by";
  const [hour, setHour] = useState("");
  const dayMoved = needed !== was || (!!needed && hour !== wasHour);
  /** With the hour as it is when Send is pressed. A day that stays may have passed. A field left open and empty is no answer. */
  const gone = () => (dated && !needed ? "Choose a day or remove it." : dayMoved ? dayGone(needed === was && needed < today ? "" : needed, hour, toLocalInput(null, me?.profile.timezone)) : null) ?? undefined;
  // The field has just been asked for, so the hand goes there.
  const [byHand, setByHand] = useState(false);
  // The field was taken out again, so the hand goes back to what opened it.
  const [undated, setUndated] = useState(false);
  const dayRow = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState<string | null>(null);
  const clients = currentClients(projects ?? []).sort((a, b) => a.client_name.localeCompare(b.client_name));
  const [pid, setPid] = useState(projectId);
  // What is missing shows under its own field. What the server refused shows above the buttons.
  const [missing, setMissing] = useState<{ client?: string; title?: string; details?: string; day?: string }>({});
  const [failed, setFailed] = useState<string | null>(null);
  // What goes with a new request. Once the request is made only what is missing is sent again, never the request.
  const [files, setFiles] = useState<File[]>([]);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  // Which photos to choose again for the words that came back. It stands as long as they are those words.
  const [again, setAgain] = useState<string | null>(null);
  const [made, setMade] = useState<Task | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  // The button keeps the name it was pressed under, and with it its place.
  const [retry, setRetry] = useState(false);
  const sent = useRef<FilesSent>(new Map());
  const stop = useRef<AbortController | null>(null);
  useKeepOpen(open && busy && files.length > 0);
  // The same words sent again are the same request, however long she waited.
  const tried = useRef<Try | null>(null);
  // What this window has sent as the name of a request that is there already, each with the rest that went into its details.
  const puts = useRef<{ title: string; rest: string }[]>([]);
  // What was typed for a new request waits on the device until it is sent. An edit has its request to start from.
  // One that opens with words of its own has a place of its own, and one about a note is never another note's.
  const scope = `${me?.profile.id ?? ""}:${projectId}${start ? ":start" : ""}${startDetails ? `:${startDetails}` : ""}`;
  const [restored, setRestored] = useState(false);
  const keeps = task ? undefined : true;
  // On the way in, the fields still hold what stood there the last time the dialog was open. They are set before the dialog is drawn, so the old words never show.
  const opening = useRef(false);
  // An answer can come when the form was closed since, or opened again for something else.
  const openings = useRef(0);
  const shown = useRef(open);
  useLayoutEffect(() => {
    shown.current = open;
    if (!open) return;
    opening.current = true;
    openings.current += 1;
    setBusy(false);
    setFiles([]);
    setFileProblem(null);
    setMade(null);
    setRetry(false);
    sent.current = new Map();
    puts.current = [];
    // With one client there is nothing to choose, and with none it is about no client.
    setPid(projectId || (clients.length === 1 ? clients[0].id : clients.length ? "" : NONE));
    const words = { title: task?.title ?? start ?? "", description: task ? correctionForUser(task.description, me?.profile.name) : startDetails };
    setTitle(words.title);
    setDescription(words.description);
    const day = task?.promised ?? "";
    const at = (task && timed && hourOf(task.day_time)) || "";
    setBegan({ ...words, day, hour: at });
    setNeeded(day);
    setHour(at);
    setDated(!!day);
    setByHand(false);
    setUndated(false);
    setLocked(null);
    setMissing({});
    setFailed(null);
    const found = task ? null : readRequestDraft(scope);
    // The words it opens with anyway are a new request, not one from earlier.
    const draft = found && start && found.title === start && !found.description.trim() && !found.needed ? null : found;
    tried.current = draft?.tried ?? null;
    // The words came back and the photo that went with them could not.
    const photos = draft?.tried && sameTry(draft.tried, tryOf(draft)).id === draft.tried.id ? (readFilesLeft(user, draft.tried.id)?.left ?? []) : [];
    setAgain(!photos.length ? null : photos.length === 1 ? `Choose "${photos[0].name}" again.` : `Choose the ${photos.length} files again.`);
    setRestored(!!draft);
    if (draft) {
      if (projects && (draft.pid === NONE || clients.some((c) => c.id === draft.pid))) setPid(draft.pid);
      setTitle(draft.title);
      setDescription(draft.description);
      setNeeded(draft.needed);
      setHour(draft.hour);
      setDated(!!draft.needed);
    }
    // Only when the dialog opens or a different request is edited. The parent refreshes in the
    // background and hands in a new object each time, which must never wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);
  // The words it opened with are not typed, so alone they are not kept, and nobody is asked about them.
  const typed = task
    ? title.trim() !== began.title.trim() || description.trim() !== began.description.trim() || (!!needed && dayMoved)
    : title.trim() !== (start ?? "").trim() || description.trim() !== startDetails.trim() || !!needed;
  useEffect(() => {
    if (opening.current) {
      opening.current = false;
      return;
    }
    if (!open || task || made) return;
    if (typed && (title.trim() || description.trim() || needed)) keepDraft();
    else dropDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task, start, startDetails, made, scope, pid, title, description, needed, hour]);
  function keepDraft() {
    writeRequestDraft(scope, { pid, title, description, needed, hour, tried: tried.current });
  }
  /** Sent, cancelled or emptied: nothing of it is kept. What an edit leaves is not this, and the words of a new request stay. */
  function dropDraft() {
    if (!task) writeRequestDraft(scope, null);
  }
  // Nothing was sent because of the day, and it may be scrolled out of sight.
  useEffect(() => {
    if (missing.day) dayRow.current?.scrollIntoView({ block: "nearest" });
  }, [missing.day]);
  const titleBox = useRef<HTMLDivElement>(null);
  useGrow(titleBox, title, 168, open);
  // The text of a request or a suggestion that a conversation opened is written for the assistant. She changes its name and its day here.
  const theirs = !!task && !forHerToRead(task);
  // What the ticket keeps, whichever words its first line uses here.
  const details = () => correctionForTicket(description, task?.description ?? "");
  /** Left with Cancel, the words go. The X, Escape or a tap outside can be a slip, so then they wait for the next time. */
  function cancel() {
    dropDraft();
    onClose();
  }
  function finish(saved: Task) {
    onSaved(saved);
    onClose();
  }
  /** Closed with the request sent. A file still on its way stops, and the request says that it did not go through. */
  function leave() {
    if (!made) return;
    stop.current?.abort();
    // One that is uploaded may be arriving at this moment. Until its answer is here nothing is called missing.
    if (!filesLeft(files, sent.current).left.some((l) => l.path)) filesGoing(user, made.id, false);
    setSending(null);
    setBusy(false);
    finish(made);
  }
  async function sendFiles(to: Task) {
    const going = new AbortController();
    stop.current = going;
    const have = sent.current;
    const keep = () => keepFilesLeft(user, to.id, filesLeft(files, have));
    setMade(to);
    setBusy(true);
    setFailed(null);
    keep();
    filesGoing(user, to.id, true);
    const left = new Promise<null>((resolve) => going.signal.addEventListener("abort", () => resolve(null), { once: true }));
    const all = addToRequest(to, files, have, (f) => {
      keep();
      if (!going.signal.aborted) setSending(f.name);
    }, undefined, going.signal);
    void all.then(() => filesGoing(user, to.id, false));
    const missing = await Promise.race([all, left]);
    // Closed in the meantime: what the page shows now is not about this any more.
    if (!missing) return;
    setSending(null);
    setBusy(false);
    if (missing.length === 0) return finish(to);
    setFiles(missing.map((m) => m.file));
    setFailed(notThrough(missing, assistant));
    setRetry(true);
  }
  async function save() {
    const marks = files.map(fileMark);
    // The same again after a lost answer may have arrived in time, so its hour is not asked for anew.
    const next = task ? null : sameTry(tried.current, tryOf({ pid, title, description, needed, hour }));
    const repeat = !!next && next.id === tried.current?.id && needed >= today;
    // Details nobody touched here are the ones that stand on the request now.
    const stands = !task ? description : description === began.description ? task.description : details();
    // What is longer than the name of a request goes on in its details, under the line that says what changed.
    const { title: name, rest } = splitRequest(title);
    const under = task ? requestParts(stands) : { change: null, request: stands };
    // After a lost answer the rest may stand there already.
    const bare = task ? withoutRest(under.request, task.title, [...puts.current, { title: name, rest }]) : under.request;
    const typed = bare === under.request ? stands : [under.change, bare].filter(Boolean).join("\n");
    const text = rest ? [under.change, withRest(rest, bare)].filter(Boolean).join("\n") : typed;
    const fits = (words: string) => words.trim().length <= DETAILS_MAX;
    const gaps = {
      client: !task && !pid ? "Choose a client." : undefined,
      title: !name ? "Say what you need." : rest && (theirs || (fits(typed) && !fits(text))) ? TOO_LONG : undefined,
      details: theirs || fits(typed) ? undefined : TOO_LONG,
      day: repeat ? undefined : gone(),
    };
    setMissing(gaps);
    if (Object.values(gaps).some(Boolean)) return;
    const mine = openings.current;
    const asked = next ? { id: next.id, project_id: pid, title: name, description: text, ...(files.length ? { files: marks } : {}), ...(needed ? { needed_by: needed, ...(hour ? { needed_time: hour } : {}) } : {}) } : null;
    const create = () => rpc<Task>("createTask", asked!, { limitMs: SEND_MS });
    /** It arrived, and what the form shows now is not about it. */
    const late = (saved: Task) => {
      if (next) dropSent(scope, next);
      onSaved(saved, true);
    };
    const notSent = (err: unknown) => {
      // Without an answer nobody knows whether it is there.
      const unsure = (err as { status?: number }).status === 0;
      if (unsure) onUnsure?.();
      const start = name.length > 60 ? `${name.slice(0, 60).trimEnd()}...` : name;
      // The press sends this same try, so a request that did arrive is found there and not made twice.
      toast(unsure ? `We could not tell if "${start}" was sent.` : `Not sent: "${start}"`, { tone: "error", action: { label: unsure ? "Send again" : "Try again", run: () => void create().then((saved) => { late(saved); if (projectId) toast("Sent."); }, notSent) } });
    };
    setFailed(null);
    setBusy(true);
    if (task) puts.current.push({ title: name, rest });
    if (next) {
      tried.current = next;
      keepDraft();
      // The page can go away before the answer is here, with the request made all the same.
      if (files.length) keepFilesLeft(user, tried.current.id, filesLeft(files, sent.current));
    }
    try {
      const saved = task ? await rpc<Task>("updateTask", { task_id: task.id, ...(title !== began.title ? { title: name } : {}), ...(!theirs && (rest || typed !== stands || description !== began.description) ? { description: text } : {}), ...(dayMoved ? { needed_by: needed || null, ...(hour || wasHour ? { needed_time: hour || null } : {}) } : {}) }) : await create();
      // Sent again without the photo, nothing of it is missing any more.
      if (next && (next.id !== saved.id || !files.length)) keepFilesLeft(user, next.id, null);
      if (mine !== openings.current) return late(saved);
      // Closed since: another window may stand there now, so the request does not open itself.
      if (!shown.current && !files.length) {
        if (projectId && !task) toast(sentTo(assistant));
        return late(saved);
      }
      if (next) dropSent(scope, next);
      if (!task && files.length) return await sendFiles(saved);
      finish(saved);
    } catch (err) {
      // Closed since, nobody would read it in the form.
      if (mine !== openings.current || !shown.current) {
        if (!task) return notSent(err);
        const unsure = (err as { status?: number }).status === 0;
        if (unsure) onUnsure?.();
        return toast(`${unsure ? "" : "Not saved. "}${(err as Error).message}`, { tone: "error" });
      }
      // Someone else moved the request on while this was open. Keep what was typed and offer the next best path.
      if (task && (err as { status?: number }).status === 409) setLocked((err as Error).message);
      else setFailed((err as Error).message);
    } finally {
      if (mine === openings.current) setBusy(false);
    }
  }
  // Said, never in the way: she may still choose that day, and do it herself.
  const away = assistant && needed ? backLine(assistant, needed, task?.day_kind, me?.profile.timezone) : null;
  const canMessage = !!task && !!locked && !/delivered|cancelled|dismissed/.test(locked);
  async function sendAsMessage() {
    if (!task) return;
    const day = gone();
    setMissing({ day });
    if (day) return;
    const parts = [title.trim() !== began.title.trim() ? `New title: ${title.trim()}` : "", !theirs && description.trim() !== began.description.trim() ? details().trim() || "Leave out the details." : "", dayMoved ? (needed ? `Needed by ${dayName(needed)}${hour ? ` at ${hourSaid(hour)}` : ""}` : "No day it is needed by.") : ""].filter(Boolean);
    if (!parts.length) {
      onClose();
      return;
    }
    setFailed(null);
    setBusy(true);
    tried.current = sameTry(tried.current, parts);
    try {
      await rpc("sendTaskMessage", { id: tried.current.id, task_id: task.id, body: `Change to this request:\n${parts.join("\n")}` });
      toast("Sent as a message.");
      onSaved({ ...task });
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // The request is with the assistant already. Only its files are still to go.
  if (made)
    return (
      <Modal
        open={open}
        // The window is lower than the form was, so on a computer the second click of a double click lands beside it.
        onClose={(how) => (busy && how === "beside" ? undefined : leave())}
        // The request itself says which of its files did not go.
        losing={false}
        title="New request"
        footer={
          <>
            <Button onClick={leave}>Close</Button>
            {/* It stays where it was pressed, so a second tap never lands on Close. */}
            <Button variant="primary" busy={busy} onClick={() => void sendFiles(made)}>
              {retry ? "Try again" : sendTo(assistant)}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {failed ? <ErrorNote message={failed} /> : <p className="text-read text-ink-2">Your request was sent.</p>}
          {busy ? (
            <div>
              <p role="status" className="flex items-center gap-2 text-read text-ink">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-3" aria-hidden />
                <span className="truncate">Sending {sending ?? files[0]?.name}</span>
              </p>
              <p className="mt-1 text-read-sm-up text-ink-3">Keep this screen open until it finishes.</p>
            </div>
          ) : (
            <RequestFiles
              files={files}
              assistant={assistant}
              onChange={(left) => {
                keepFilesLeft(user, made.id, filesLeft(left, sent.current));
                if (left.length) setFiles(left);
                else finish(made);
              }}
            />
          )}
        </div>
      </Modal>
    );
  return (
    <Modal
      open={open}
      onClose={busy && files.length ? () => {} : onClose}
      title={task ? "Edit request" : "New request"}
      // The words of a new request are kept. A photo cannot be, and Discard then clears both. What an edit changed is kept nowhere.
      losing={busy ? false : asksToLeave({ words: typed && (!!task || files.length > 0), file: files.length > 0 })}
      onDiscard={cancel}
      footer={
        <>
          <Button disabled={busy && files.length > 0} onClick={cancel}>{locked ? "Discard change" : "Cancel"}</Button>
          {canMessage ? (
            <Button variant="primary" busy={busy} onClick={sendAsMessage}>
              Send as message
            </Button>
          ) : locked ? null : (
            <Button variant="primary" busy={busy} onClick={save}>
              {task ? "Save" : sendTo(assistant)}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {locked ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-read-sm text-warn">{locked}</p> : null}
        {restored ? (
          <Restored
            onClear={() => {
              setTitle("");
              setDescription("");
              setNeeded("");
              setHour("");
              setDated(false);
              setRestored(false);
            }}
          />
        ) : null}
        {/* Without a client there is nothing to choose, and it is about no client. */}
        {projects && !task && clients.length ? (
          <Field label="Client" error={missing.client}>
            <Select value={pid} onChange={(e) => {
                setPid(e.target.value);
                setMissing((m) => ({ ...m, client: undefined }));
              }}>
              <option value="" disabled>
                Choose a client
              </option>
              {clients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
              <option value={NONE}>{NO_CLIENT}</option>
            </Select>
          </Field>
        ) : null}
        <div ref={titleBox}>
          <Field label="What do you need?" error={missing.title}>
            {/* It becomes the name of the request, so it wraps but holds no line breaks. */}
            <Textarea
              data-kept={keeps}
              rows={2}
              className="resize-none"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value.replace(/\s*\n\s*/g, " "));
                setRestored(false);
                setMissing((m) => ({ ...m, title: undefined }));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !composing(e)) e.preventDefault();
              }}
              placeholder="Draft a follow-up email after Saturday's showing"
            />
          </Field>
          {update && !task && !start && !title.trim() && !description.trim() ? (
            <Button variant="link" size="sm" disabled={busy} onClick={() => setTitle(update)}>
              {assistant ? `Ask ${assistant} for an update to send` : "Ask for an update to send"}
            </Button>
          ) : null}
        </div>
        {theirs ? null : (
          <Field label="Details (optional)" error={missing.details}>
            <Textarea data-kept={keeps} rows={4} value={description} onChange={(e) => {
                setDescription(e.target.value);
                setMissing((m) => ({ ...m, details: undefined }));
                setRestored(false);
              }} placeholder="What it should cover, tone, anything to avoid" />
          </Field>
        )}
        {task ? null : <RequestFiles files={files} assistant={assistant} busy={busy} problem={fileProblem ?? (restored ? again : null)} onChange={setFiles} onProblem={(p) => {
              setAgain(null);
              setFileProblem(p);
            }} />}
        {dated ? (
          <div ref={dayRow}>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={task?.day_kind === "for" ? "Day" : task && was && !task.is_request ? (task.day_kind === "before" ? "Promised before" : "Promised for") : task?.day_kind === "before" ? "Needed before" : "Needed by"}>
                <Input type="date" className="!w-44 tabular-nums" autoFocus={byHand} aria-invalid={missing.day ? true : undefined} min={was && needed === was ? undefined : today} max="2099-12-31" value={needed} onChange={(e) => {
                    setNeeded(e.target.value);
                    setMissing((m) => ({ ...m, day: undefined }));
                  }} />
              </Field>
              {needed && timed ? (
                <Field label="Hour (optional)">
                  <Input type="time" className="!w-32 tabular-nums" value={hour} onChange={(e) => {
                      setHour(e.target.value);
                      setMissing((m) => ({ ...m, day: undefined }));
                    }} />
                </Field>
              ) : null}
            </div>
            {/* Under both fields, so the hour keeps its place beside the day. */}
            {missing.day ? (
              <p role="alert" className="mt-1 text-read-sm text-bad">
                {missing.day}
              </p>
            ) : null}
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setNeeded("");
                setHour("");
                setDated(false);
                setUndated(true);
                setMissing((m) => ({ ...m, day: undefined }));
              }}
            >
              Remove day
            </Button>
            <p role="status" className={away ? "mt-1.5 text-read-sm text-ink-2" : undefined}>
              {away}
            </p>
          </div>
        ) : (
          <Button
            variant="link"
            size="sm"
            autoFocus={undated}
            onClick={() => {
              setByHand(true);
              setDated(true);
            }}
          >
            Add a day you need it by
          </Button>
        )}
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

/** She opened finished work from the list of files. It counts as used as it does inside the request: only the latest delivery does. */
export async function openedFromFiles(file: FileRow): Promise<void> {
  const detail = await rpc<TaskDetail>("getTask", { task_id: file.task_id });
  if (!usedByOpening(detail.task)) return;
  if (!deliveryRounds(detail, detail.files.filter((f) => f.kind === "deliverable")).latest.some((f) => f.id === file.id)) return;
  await rpc("setTaskFeedback", { task_id: file.task_id, feedback: "used_as_is" }, { keepalive: true });
}

/** Asks before a request is cancelled, from the request itself and from its card in the list. */
export function CancelRequestDialog({ open, title, vaName, begun, busy, error, onClose, onConfirm }: { open: boolean; /** Of the request. */ title?: string; vaName: string | null; /** Somebody works on it. */ begun: boolean; busy?: boolean; error?: string | null; onClose: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cancel this request?"
      footer={
        <>
          <Button onClick={onClose}>Keep request</Button>
          <Button variant="danger" busy={busy} onClick={onConfirm}>
            Cancel request
          </Button>
        </>
      }
    >
      <p className="text-read text-ink-2 [overflow-wrap:anywhere]">{vaName && begun ? `${vaName} will stop working on it.` : title}</p>
      {error ? (
        <p role="alert" className="mt-2 text-read-sm text-bad">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}

/** Who a finished text goes to: the first name when the client is one person, otherwise plain words. */
function clientFirst(name: string): string {
  if (/[&,+/]|\b(and|the|family|trust|estate|llc|inc)\b/i.test(name)) return "your client";
  return name.trim().split(/\s+/).find((w) => !/^(mr|mrs|ms|dr|prof)\.?$/i.test(w)) ?? "your client";
}

/**
 * One request, opened. `row` is the tapped row of the list: its title and state show while the rest loads.
 * `onSettled` is told when a suggestion was sent or dismissed here. The card is closed by then, and the list
 * puts the line (and Undo) where the row was, then loads itself again.
 */
export function TaskCard({ taskId, atAddress, row, corrected, vaName, tz, preview, user, onClose, onChanged, onSettled }: { taskId: string | null; /** The address of the page opened it. */ atAddress?: boolean; row?: Task | null; /** The note it came from, when the User corrected it. */ corrected?: Correction[]; /** Her assistant's first name. */ vaName: string | null; tz: string; preview?: boolean; /** The name of the User whose request it is. */ user: string; onClose: () => void; onChanged: () => void; onSettled?: (id: string, text: string, undo?: () => Promise<unknown>) => void }) {
  const toast = useToast();
  const { me } = useSession();
  const { data: loaded, error, loading, reload } = useLoad(() => (taskId ? rpc<TaskDetail>("getTask", { task_id: taskId, ...(preview ? { as_agent: true } : {}) }) : Promise.resolve(null)), [taskId], { refreshMs: taskId ? 15000 : undefined });
  const [edit, setEdit] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // What should change, and where those words wait on the device until they are sent.
  const [revision, setRevision] = useState<{ words: string; kept: string; /** Typed here at an earlier time, and never sent. */ restored: boolean } | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  // The newest message when this was opened, null for none.
  const [before, setBefore] = useState<string | null>();
  const [busy, setBusy] = useState<string | null>(null);
  // What went wrong, and which action it belongs to, so it shows beside that action.
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    setProblem(null);
    setShowEarlier(false);
    setBefore(undefined);
  }, [taskId]);
  // For a moment after the switch to another request, the last one is still loaded.
  const data = loaded && loaded.task.id === taskId ? loaded : null;
  // A question waits for her answer until she gives it, also when the assistant went on with other parts since.
  const loadedTask = data && ["received", "in_progress"].includes(data.task.status) && stillAsked(data.messages) ? { ...data.task, status: "waiting" as const } : data?.task;
  const task = loadedTask ?? (row && row.id === taskId ? row : undefined);
  /** She copied, saved or sent the finished work, so it counts as used and no longer waits on her. */
  async function markUsed() {
    if (!task || preview || task.agent_feedback === "used_as_is" || task.agent_feedback === "edited") return;
    try {
      // The next thing she does may be to leave for her messages.
      await rpc("setTaskFeedback", { task_id: task.id, feedback: "used_as_is" }, { keepalive: true });
      await reload(true);
      onChanged();
    } catch {
      /* She has the work. It stays on her list until the next time she takes it. */
    }
  }

  /** A suggestion answered from here: the card closes, and the answer shows where its row was. */
  async function settle(key: string, fn: string, text: string, undo?: () => Promise<unknown>) {
    if (!task) return;
    const id = task.id;
    setBusy(key);
    setProblem(null);
    try {
      await rpc(fn, { task_id: id });
    } catch (err) {
      setProblem({ key, message: (err as Error).message });
      return;
    } finally {
      setBusy(null);
    }
    onClose();
    if (onSettled) return onSettled(id, text, undo);
    onChanged();
    toast(text, undo ? { action: { label: "Undo", run: () => void undo().then(onChanged, () => toast("That did not work. Try again in a moment.", { tone: "error" })) } } : undefined);
  }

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
  const reader = me?.profile.id ?? "";
  /** `said`: a message that was written on the finished work. Its words are there to start from, in a place of their own. */
  function askForChanges(said?: TaskMessage) {
    if (!data) return;
    setProblem(null);
    // Words for one version are never offered for the next one, also when they were sent and only the answer was lost.
    const kept = `${reader}:${data.task.id}:changes:${data.task.delivered_at}${said ? `:${said.id}` : ""}`;
    const typed = readUnsent(kept).send;
    setRevision({ words: typed || (said?.body ?? ""), kept, restored: !!typed.trim() });
  }
  const typeChanges = (words: string, kept: string) => {
    setRevision((now) => ({ words, kept, restored: !!now?.restored && !!words.trim() }));
    keepUnsent(kept, { send: words, log: "" });
  };
  async function sendChanges({ words, kept }: { words: string; kept: string }) {
    const text = words.trim();
    if (!text) return;
    if (await run("rev", "setTaskFeedback", { feedback: "revision_requested", note: text })) keepUnsent(kept, { send: "", log: "" });
  }
  const trouble = (...keys: string[]) =>
    problem && keys.includes(problem.key) ? (
      <p role="alert" className="mt-2 text-read-sm text-bad">
        {problem.message}
      </p>
    ) : null;

  const status = task ? taskState(task.status, "user", vaName, task.no_file) : null;
  const files = data?.files ?? [];
  const deliverables = files.filter((f) => f.kind === "deliverable");
  const attachments = files.filter((f) => f.kind !== "deliverable");
  const canEdit = !preview && !!task && ["suggested", "received"].includes(task.status);
  const canCancel = !preview && !!task && OPEN_WORK.includes(task.status);
  const canAttach = !preview && !!task && !CLOSED.includes(task.status);
  // A photo that was to go with it and never arrived. The page went away, or the form was closed.
  const kept = !preview && data && OPEN_WORK.includes(data.task.status) ? readFilesLeft(reader, data.task.id) : null;
  // And one that was added here since.
  const added = canAttach && data ? addedLeft(reader, data.task.id) : [];
  const hasCome = (a: (typeof added)[number]) => attachments.some((f) => f.id === a.id || (!!a.path && f.path === a.path));
  const left = [...(kept ? stillLeft(kept, attachments) : []), ...added.filter((a) => !hasCome(a)).map((a) => a.name)];
  useEffect(() => {
    const news = added.filter((a) => !a.told || hasCome(a));
    for (const a of news) keepAdded(a.id, hasCome(a) ? null : { user: a.user, task: a.task, name: a.name, path: a.path, told: true });
    if (news.length) onChanged();
    if (kept && data && (!stillLeft(kept, attachments).length || !kept.told)) {
      keepFilesLeft(reader, data.task.id, stillLeft(kept, attachments).length ? { ...kept, told: true } : null);
      onChanged();
    }
    // Once for each time this was loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const suggested = task?.status === "suggested";
  const delivered = task?.status === "delivered";
  // Notes about several clients come back without a file: that each part is with its client is all there is to read. What
  // is about no client can be finished with an answer, which stands in the messages.
  const read = !!data && delivered && (task?.requested_via === SEVERAL || !!data.project.is_own) && deliverables.length === 0;
  const parts = read ? data.messages.findLast((m) => m.sender_role === "system" && PARTS_PUT.test(m.body)) : undefined;
  const take = useRef(markUsed);
  useEffect(() => {
    take.current = markUsed;
  });
  useEffect(() => {
    if (read) void take.current();
  }, [read]);
  // Loaded here, a message counts as read, and the row behind stops saying that it is there.
  const unread = !preview && row?.wrote !== undefined;
  useEffect(() => {
    if (data && unread) onChanged();
    // Once for each time this was loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, unread]);
  // When the assistant is waiting for an answer, or the work is in, that comes first and the request itself moves down.
  const answerFirst = task?.status === "waiting";
  const requestBelow = answerFirst || delivered;
  // What is about no client has nobody to be sent to. She copies it.
  const client = data?.project.is_own ? undefined : clientFirst(data?.project.client_name ?? "");
  const rounds = data && deliverables.length ? (delivered ? deliveryRounds(data, deliverables) : { latest: [], earlier: [...deliverables].reverse() }) : null;

  const due = task && ["suggested", "received", "in_progress", "waiting"].includes(task.status) ? expectedOpen(task, tz) : null;
  // A text shows no name of its own, as a file or a link does.
  const writer = delivered ? firstName(rounds?.latest.find(isShortText)?.uploaded_by_name) : null;
  // Sent back for changes, until there is a time for the new version.
  const again = vaName && task?.agent_feedback === "revision_requested" && ["received", "in_progress"].includes(task.status) && !task.eta ? `${vaName} will send the new version here.` : null;
  const when = !task
    ? ""
    : delivered
      ? writer
        ? `${writer}, ${inSentence(dateTime(task.delivered_at, tz))}`
        : dateTime(task.delivered_at, tz)
      : again
        ? [due?.text, again].filter(Boolean).join(". ")
      : due && !suggested
        ? withBack(due.text, task, vaName, tz)
        : task.status === "received"
          ? task.maybe_dropped
            ? ""
            : notStartedBack(task, vaName, tz)
          : suggested
            ? originLine(task) ?? "Suggested follow-up"
            : "";

  const next = task ? whatComes(task, vaName) : null;

  const amounts = (text: string) =>
    task ? <Amounts text={text} changes={task.changed_since} corrected={[...(corrected ?? []).map((c) => ({ ...c, day: task.promised })), ...(task.corrected ? [task.corrected] : [])]} hand={task} /> : null;
  // What was written for the assistant stays with the assistant. Of that text she reads the line that says what changed.
  const words = !task ? "" : forHerToRead(task) ? task.description.trim() : suggested ? "" : (requestParts(task.description).change ?? "");
  const origin = task && !suggested ? originLine(task) : null;
  const request =
    words || origin ? (
      <div className="space-y-1 text-read text-ink-2 [overflow-wrap:anywhere]">
        {words ? <p className="whitespace-pre-wrap">{amounts(correctionForUser(words, user))}</p> : null}
        {origin ? <p>{origin}</p> : null}
      </div>
    ) : null;

  // The words of the request stay as they were. What the client's notes say now stands under them.
  // Finished work says above itself what changed since. What changed before was the assistant's to work in.
  // A cancelled request is over, so nothing that changed matters to it.
  const changed = task?.changed_since?.length && !delivered && task.status !== "cancelled" ? (
    <div className="mt-3">
      <h4 className={label}>{changedSinceWords(task)}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-read text-ink marker:text-ink-3">
        {task.changed_since.map((c) => (
          <li key={`${c.at}${c.statement}`} className="[overflow-wrap:anywhere]">
            {changeForUser(c)}{" "}
            {c.by_user || !c.checked ? <span className="whitespace-nowrap text-note-up text-ink-3">{c.answered ? "From your answer" : c.by_user ? "Corrected by you" : "Not checked yet"}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  // A message does not open finished work again. Right under one written in this visit, the way that does. A thank you asks for nothing, and takes nothing back that was written before it.
  const lastSaid = data?.messages.findLast((m) => m.sender_role !== "system");
  const asked = data?.messages.findLast((m) => m.sender_role !== "system" && (m.id === before || m.sender_id !== reader || !onlyThanks(m.body, vaName)));
  const onFinished = !preview && delivered && rounds?.latest.length && task?.delivered_at && asked?.sender_id === reader && Date.parse(asked.created_at) > Date.parse(task.delivered_at) && before !== undefined && asked.id !== before ? asked : null;
  const newestSaid = data ? (lastSaid?.id ?? null) : undefined;
  useEffect(() => {
    if (newestSaid !== undefined) setBefore((id) => (id === undefined ? newestSaid : id));
  }, [newestSaid]);

  const thread =
    task && data && !suggested ? (
      <TaskThread
        taskId={task.id}
        // Where it came from stands above.
        messages={data.messages.filter((m) => m !== parts && (m.sender_role !== "system" || !OPENED_LINE.test(m.body)))}
        viewer="agent"
        look={preview ? { user, assistant: vaName } : undefined}
        request={task}
        struck={amounts}
        tz={tz}
        above={[requestParts(task.description).change ?? [], (task.changed_since ?? []).map((c) => c.statement)].flat()}
        placeholder={[answerFirst ? "Answer" : "Message", vaName].filter(Boolean).join(" ")}
        below={onFinished ? (
          <p className="mt-1.5 flex flex-wrap items-center justify-end gap-x-2 text-read-sm-up text-ink-2">
            Need this changed?
            <Button variant="link" size="sm" className="pointer-coarse:!h-11" onClick={() => askForChanges(onFinished)}>
              Ask for changes
            </Button>
          </p>
        ) : data.va_read ? <p className="mt-1.5 text-right text-note-sm-up tabular-nums text-ink-3">{openedLine(data.va_read.name, data.va_read.at, tz)}</p> : null}
        disabled={task.status === "cancelled" ? "This request was cancelled." : null}
        onSent={() => {
          reload(true);
          onChanged();
        }}
      />
    ) : null;

  // Old amounts in the name are struck through.
  const title = task ? <span className="block pr-3 [overflow-wrap:anywhere]">{amounts(task.title)}</span> : "Request";

  return (
    <Modal open={!!taskId} onClose={onClose} title={title} atAddress={atAddress} wide>
      {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
      {loading && !task && !error ? <Spinner /> : null}
      {task && status ? (
        // The thread keeps one place in here whatever the state, so words being typed survive a change of state. Only its order moves.
        // While the rest loads the sheet already has about the height it will need.
        <div className={cx("flex flex-col gap-5", !data && !error && !suggested && (delivered ? "min-h-[60vh]" : "min-h-68"))}>
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {suggested ? null : <Badge tone={status.tone}>{status.label}</Badge>}
              {when ? <span className={cx("text-read-sm-up tabular-nums [overflow-wrap:anywhere]", due?.late && !suggested ? "text-warn" : "text-ink-2")}>{when}</span> : null}
              {task.maybe_dropped ? <span className="text-read-sm-up text-warn">{MAYBE_DROPPED}</span> : null}
            </div>
            {next ? <p className="mt-1 text-read-sm-up text-ink-2">{next}</p> : null}
            {suggested && due ? <p className={cx("mt-1 text-read-sm-up tabular-nums", due.late ? "text-warn" : "text-ink-2")}>{due.text}</p> : null}
            {requestBelow || !request ? null : <div className="mt-2">{request}</div>}
            {requestBelow ? null : changed}
            {task.maybe_dropped && canCancel ? (
              <div className="mt-3">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" className="pointer-coarse:!h-11" busy={busy === "keep"} onClick={() => run("keep", "keepTask", {})}>
                    Still need it
                  </Button>
                  <Button size="sm" variant="ghost" className="pointer-coarse:!h-11" onClick={() => setConfirmCancel(true)}>
                    Cancel request
                  </Button>
                </div>
                {trouble("keep")}
              </div>
            ) : null}
          </div>

          {suggested && !preview ? (
            <div>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" busy={busy === "assign"} onClick={() => settle("assign", "assignTask", sentTo(vaName))}>
                  {sendTo(vaName)}
                </Button>
                <Button onClick={() => setEdit(true)}>Edit</Button>
                <Button
                  variant="ghost"
                  busy={busy === "dismiss"}
                  onClick={() => {
                    const id = task.id;
                    void settle("dismiss", "dismissTask", "Suggestion dismissed.", () => rpc("dismissTask", { task_id: id, undo: true }));
                  }}
                >
                  Dismiss
                </Button>
              </div>
              {trouble("assign", "dismiss")}
            </div>
          ) : null}

          {/* A suggestion is whole from its row, so nothing seems to be missing while the rest loads. */}
          {loading && !data && !error && !suggested ? <Spinner /> : null}

          {parts ? <p className="text-read">{parts.body}</p> : null}

          {rounds && delivered ? (
            <div>
              {task.changed_after?.length ? <div className="mb-3"><ChangedAfter changes={task.changed_after} /></div> : null}
              <div className="space-y-3">
                {rounds.latest.map((f) => {
                  const row = <FileItem file={f} tz={tz} onUsed={() => void markUsed()} />;
                  if (!isShortText(f)) return <Fragment key={f.id}>{row}</Fragment>;
                  return (
                    <div key={f.id}>
                      {/* With one text there is nothing to tell apart. */}
                      {rounds.latest.filter(isShortText).length > 1 ? <p className="mb-1 text-read font-medium [overflow-wrap:anywhere]">{fileTitle(f).replace(/\.(txt|md)$/i, "")}</p> : null}
                      <TextPreview file={f} sendTo={preview ? undefined : client} onUsed={() => void markUsed()} instead={row} />
                    </div>
                  );
                })}
              </div>
              {!preview ? (
                <div className="mt-4">
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => askForChanges()}>
                      Ask for changes
                    </Button>
                    {/* Read and set aside: without this, work nobody copied would wait for a review for good. */}
                    {task.agent_feedback === "not_used" ? (
                      <span role="status" className="self-center px-3 text-read text-ink-2">
                        You will not use this.
                      </span>
                    ) : (
                      <Button size="sm" variant="ghost" busy={busy === "not_used"} onClick={() => run("not_used", "setTaskFeedback", { feedback: "not_used" })}>
                        I will not use this
                      </Button>
                    )}
                  </div>
                  {trouble("not_used")}
                </div>
              ) : null}
              {rounds.earlier.length ? (
                <div className="mt-3">
                  <Button size="sm" variant="ghost" className="-ml-3" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                    {earlierLabel(rounds.earlier.length, showEarlier)}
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
            <div className="order-2">
              <h4 className={label}>Delivered earlier</h4>
              <div className="mt-2 space-y-2">
                {rounds.earlier.map((f) => (
                  <FileItem key={f.id} file={f} tz={tz} />
                ))}
              </div>
            </div>
          ) : null}

          {thread ? <div className={answerFirst ? "order-1" : "order-3 border-t border-line pt-4 empty:hidden"}>{thread}</div> : null}

          {data && ((requestBelow && (request || changed)) || attachments.length || canAttach || canCancel || (canEdit && !suggested)) ? (
            <div className="order-4 space-y-3 border-t border-line pt-4">
              {requestBelow && (request || changed) ? (
                <div>
                  <h4 className={label}>The request</h4>
                  <div className="mt-1">{request}</div>
                  {changed}
                </div>
              ) : null}
              {attachments.length ? (
                <div>
                  <h4 className={label}>Attached</h4>
                  <div className="mt-2 space-y-2">
                    {attachments.map((f) => (
                      <FileItem key={f.id} file={FILING_NOTE.test(f.note ?? "") ? { ...f, note: null } : f} tz={tz} canDelete={!preview && f.uploaded_role === "agent"} onDeleted={() => reload(true)} />
                    ))}
                  </div>
                </div>
              ) : null}
              {left.length ? (
                <p role="alert" className="text-read text-warn [overflow-wrap:anywhere]">
                  {didNotGo(left)}
                </p>
              ) : null}
              {canAttach || canCancel || (canEdit && !suggested) ? (
                <div className="flex flex-wrap items-start gap-x-2 gap-y-3">
                  {canAttach ? <AddFile projectId={task.project_id} taskId={task.id} kind="attachment" onAdded={() => { reload(true); onChanged(); }} /> : null}
                  {canCancel || (canEdit && !suggested) ? (
                    // Cancel request stands at the other end, away from the buttons a thumb uses every day.
                    <div className="flex grow justify-between gap-10">
                      {canEdit && !suggested ? (
                        <Button size="sm" onClick={() => setEdit(true)}>
                          Edit request
                        </Button>
                      ) : null}
                      {canCancel && !task.maybe_dropped ? (
                        <Button size="sm" variant="ghost" className={canEdit || canAttach ? "-mr-3 ml-auto" : "-ml-3"} onClick={() => setConfirmCancel(true)}>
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
        onClose={() => setEdit(false)}
        projectId={task?.project_id ?? ""}
        task={task}
        onSaved={() => {
          reload(true);
          onChanged();
        }}
        onUnsure={() => {
          reload(true);
          onChanged();
        }}
      />
      <CancelRequestDialog
        open={confirmCancel}
        vaName={vaName}
        title={task?.title}
        begun={!!task && task.status !== "received"}
        busy={busy === "cancel"}
        error={problem?.key === "cancel" ? problem.message : null}
        onClose={() => setConfirmCancel(false)}
        onConfirm={() => run("cancel", "cancelTask", {})}
      />
      <Modal
        open={revision !== null}
        onClose={() => setRevision(null)}
        title="Ask for changes"
        footer={
          <>
            <Button
              onClick={() => {
                if (revision) keepUnsent(revision.kept, { send: "", log: "" });
                setRevision(null);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" busy={busy === "rev"} disabled={!revision?.words.trim()} onClick={() => revision && sendChanges(revision)}>
              {vaName ? `Send to ${vaName}` : "Send"}
            </Button>
          </>
        }
      >
        {revision?.restored ? (
          <div className="mb-4">
            <Restored onClear={() => typeChanges("", revision.kept)} />
          </div>
        ) : null}
        <Field label="What should change?">
          <Textarea data-kept rows={4} value={revision?.words ?? ""} onChange={(e) => revision && typeChanges(e.target.value, revision.kept)} />
        </Field>
        {trouble("rev")}
      </Modal>
    </Modal>
  );
}
