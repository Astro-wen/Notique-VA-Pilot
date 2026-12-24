"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Check, ChevronRight, FileAudio, FileText, MessageSquareText, NotebookPen, Paperclip, Upload, X } from "lucide-react";
import { ApiError, MAX_UPLOAD_MB, rpc, supabase, uploadProblem } from "@/lib/client/api";
import { fileSize, toLocalInput } from "@/lib/client/format";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/config";
import type { EventRow, EventSource, Project } from "@/lib/types";
import { Button, ErrorNote, Field, IconButton, Input, Modal, Select, Textarea, cx } from "./ui";
import { useSession } from "./Session";

export type AddKind = "audio" | "transcript" | "texts" | "note" | "files";

/** `label` and `hint` are what staff read. `name` and `plain` are what the user reads. */
const KINDS: { key: AddKind; label: string; hint: string; name: string; plain: string; icon: React.ReactNode }[] = [
  { key: "audio", label: "Recording", hint: "Audio or video of a meeting, call, or voice memo", name: "Recording", plain: "A meeting, a call or a voice memo", icon: <FileAudio className="h-4 w-4" /> },
  { key: "transcript", label: "Transcript", hint: "A .vtt, .txt, or .docx file, or pasted text", name: "Transcript", plain: "A conversation that is already written out", icon: <FileText className="h-4 w-4" /> },
  { key: "texts", label: "Text messages", hint: "Screenshots or a pasted thread", name: "Text messages", plain: "Screenshots, or the messages pasted in", icon: <MessageSquareText className="h-4 w-4" /> },
  { key: "note", label: "Written note", hint: "A debrief or CRM note typed after the fact", name: "Note", plain: "What was said, in your own words", icon: <NotebookPen className="h-4 w-4" /> },
  { key: "files", label: "Reference files", hint: "Showing schedules, listing sheets, flyers, anything kept for reference. Stored on the project as is. Not turned into facts.", name: "Document or photo", plain: "A listing sheet, a schedule, a flyer", icon: <Paperclip className="h-4 w-4" /> },
];
/** The user's list starts with what they add most. */
const USER_ORDER: AddKind[] = ["audio", "texts", "note", "transcript", "files"];

const ACCEPT: Record<AddKind, string> = {
  audio: "audio/*,video/*,.mp3,.m4a,.wav,.mp4,.mov,.aac,.ogg,.webm,.flac",
  transcript: ".vtt,.txt,.docx,.srt,.md",
  texts: "image/*",
  note: "",
  files: "",
};
const MOST: Record<AddKind, number> = { audio: 1, transcript: 1, texts: 8, note: 0, files: 10 };

interface Props {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  agentId?: string;
  defaultProjectId?: string;
  defaultKind?: AddKind;
  onCreated: (event: EventRow) => void;
  onProjectCreated?: (project: Project) => void;
  /** Dialog heading. The user side calls this adding material. */
  heading?: string;
  /** Called after reference files were stored on a project. */
  onFilesAdded?: (projectId: string, count: number) => void;
}

interface Uploaded {
  path: string;
  name: string;
  size: number;
  mime: string;
}

/** The connection gave out before storage answered. Worth another try. */
class Dropped extends Error {}
const stopped = () => new DOMException("Stopped", "AbortError");

/**
 * Uploads one file straight to storage: the same request the storage client makes for a signed upload,
 * sent in a way that reports how much has gone and can be stopped.
 */
async function sendFile(projectId: string, file: File, onSent: (bytes: number) => void, signal: AbortSignal): Promise<Uploaded> {
  const problem = uploadProblem(file);
  if (problem) throw new ApiError(problem, file.size === 0 ? 400 : 413);
  const done: Uploaded = { path: "", name: file.name, size: file.size, mime: file.type };
  let token = "";
  try {
    const made = await rpc<{ path: string; token: string }>("createUpload", { project_id: projectId, name: file.name });
    done.path = made.path;
    token = made.token;
  } catch (err) {
    throw (err as ApiError).status === 0 ? new Dropped() : err;
  }
  if (signal.aborted) throw stopped();
  const session = (await supabase().auth.getSession()).data.session;
  const url = new URL(`${SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/upload/sign/files/${done.path}`);
  url.searchParams.set("token", token);
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url.toString());
    xhr.setRequestHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
    xhr.setRequestHeader("authorization", `Bearer ${session?.access_token ?? SUPABASE_PUBLISHABLE_KEY}`);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onSent(Math.round((e.loaded / e.total) * file.size));
    };
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new Dropped());
    xhr.ontimeout = () => reject(new Dropped());
    xhr.onabort = () => reject(stopped());
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
  if (answer.status >= 200 && answer.status < 300) return done;
  if (answer.status === 413 || /exceed|too large|maximum allowed size/i.test(answer.text)) throw new ApiError(`"${file.name}" is larger than storage allows. Export it as M4A or MP3 and try again.`, 413);
  if (answer.status >= 500 || answer.status === 429) throw new Dropped();
  // Refused for another reason: let the storage client send it its own way before giving up.
  const res = await supabase().storage.from("files").uploadToSignedUrl(done.path, token, file, { contentType: file.type || undefined });
  if (res.error) throw new ApiError(`The upload did not finish (${res.error.message}). Check your connection and try again.`, 500);
  return done;
}

/** Waits until the phone is online and this page is on screen again, then a moment more. */
function whenBack(signal: AbortSignal, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer = 0;
    const clear = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
      signal.removeEventListener("abort", stop);
    };
    const stop = () => {
      clear();
      reject(stopped());
    };
    function check() {
      window.clearTimeout(timer);
      if (navigator.onLine === false || document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        clear();
        resolve();
      }, ms);
    }
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    signal.addEventListener("abort", stop);
    check();
  });
}

/* Words typed into this dialog are kept on the device until they are sent, so a reload or a phone that
   drops the page does not lose them. A chosen file cannot be kept that way. */
const DRAFT_KEY = "notique.add.draft";
const DRAFT_MS = 3 * 24 * 3600 * 1000;
interface Draft {
  scope: string;
  kind: AddKind;
  projectId: string;
  newClient: string;
  title: string;
  text: string;
  at: number;
}
function readDraft(scope: string): Draft | null {
  try {
    const draft = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
    if (!draft) return null;
    if (Date.now() - draft.at > DRAFT_MS) {
      window.localStorage.removeItem(DRAFT_KEY);
      return null;
    }
    return draft.scope === scope && typeof draft.text === "string" && draft.text.trim() ? draft : null;
  } catch {
    return null;
  }
}
function writeDraft(draft: Draft | null) {
  try {
    if (draft) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* Storage can be full or switched off. The dialog works without it. */
  }
}

const startOfToday = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
};
const DAY = 24 * 3600 * 1000;

/** A file name as a title: without the ending, with spaces. Empty when the phone made the name up. */
function spokenName(file: File | undefined): string {
  const name = (file?.name ?? "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const madeUp = /^(new recording|recording|voice|audio|aud|rec|img|image|photo|screen ?shot|vid|video|memo|untitled|scan|document|doc|file|pxl|signal|whatsapp)\b/i.test(name) || !/[a-z]{3}/i.test(name);
  return name.length >= 6 && !madeUp ? name.slice(0, 80) : "";
}

/** The user is never asked for a title. The assistant can rename it while checking. */
function titleFor(kind: AddKind, client: string, files: File[], text: string, memo: boolean): string {
  const named = kind === "audio" || kind === "transcript" ? spokenName(files[0]) : "";
  if (named) return named;
  if (kind === "audio") return (memo ? `Voice memo about ${client}` : `Recording with ${client}`).slice(0, 120);
  if (kind === "texts") return `Texts with ${client}`.slice(0, 120);
  if (kind === "note") {
    const line = text.trim().split("\n")[0].trim();
    const sentence = /^(.{12,70}?)[.!?](\s|$)/.exec(line)?.[1] ?? (line.length >= 12 && line.length <= 70 ? line : "");
    return sentence || `Note about ${client}`.slice(0, 120);
  }
  return `Conversation with ${client}`.slice(0, 120);
}

interface Problem {
  where: "client" | "name" | "title" | "when" | "file" | "text" | "send";
  message: string;
}
interface Outcome {
  event?: EventRow;
  files?: { pid: string; count: number };
  client: string;
}

export function AddEventDialog({ open, onClose, projects, agentId, defaultProjectId, defaultKind, onCreated, onProjectCreated, heading, onFilesAdded }: Props) {
  const { me } = useSession();
  // With a heading this is the user's own dialog: one thing at a time, plain words, and an ending that says who has it.
  const user = !!heading;
  const assistant = me?.assistant?.split(" ")[0] || "your assistant";
  const Assistant = assistant === "your assistant" ? "Your assistant" : assistant;
  const firstKind = user ? (defaultKind ?? null) : (defaultKind ?? "audio");
  const scope = [me?.profile.id ?? "", agentId ?? "", defaultProjectId ?? "", user ? "user" : "staff"].join(":");

  const [kind, setKind] = useState<AddKind | null>(firstKind);
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [newClient, setNewClient] = useState("");
  const [made, setMade] = useState<Project | null>(null);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState(toLocalInput(null));
  const [day, setDay] = useState<"today" | "yesterday" | "other">("today");
  // When the chosen recording was made, if the file says.
  const [stamp, setStamp] = useState<number | null>(null);
  const [memo, setMemo] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [help, setHelp] = useState(false);
  const [restored, setRestored] = useState(false);
  const [phase, setPhase] = useState<"form" | "sending" | "done">("form");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; total: number; at: number; of: number; waiting: boolean; finishing: boolean } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<AbortController | null>(null);
  // What already reached storage, so another try never sends it twice.
  const sent = useRef<{ pid: string; up: Map<File, Uploaded>; filed: Set<File> }>({ pid: "", up: new Map(), filed: new Set() });
  const hasDraft = useRef(false);
  const whenId = useId();

  // Bring a new problem into view once, so on a phone the button never looks like it did nothing.
  useEffect(() => {
    if (problem) problemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [problem]);

  function reset(keepClient: boolean) {
    setKind(firstKind);
    if (!keepClient) {
      setProjectId(defaultProjectId ?? (projects.length === 1 ? projects[0].id : projects.length === 0 ? "new" : ""));
      setMade(null);
    }
    setNewClient("");
    setTitle("");
    setWhen(toLocalInput(null));
    setDay("today");
    setStamp(null);
    setMemo(false);
    setFiles([]);
    setText("");
    setHelp(false);
    setRestored(false);
    setPhase("form");
    setBusy(false);
    setProgress(null);
    setProblem(null);
    sent.current = { pid: "", up: new Map(), filed: new Set() };
  }

  useEffect(() => {
    if (!open) return;
    reset(false);
    setOutcome(null);
    // Words left unsent when the page went away come back.
    const draft = readDraft(scope);
    hasDraft.current = !!draft;
    if (draft) {
      setKind(draft.kind);
      if (draft.projectId === "new" || projects.some((p) => p.id === draft.projectId)) setProjectId(draft.projectId);
      setNewClient(draft.newClient ?? "");
      setTitle(draft.title ?? "");
      setText(draft.text);
      setRestored(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || phase !== "form" || !kind) return;
    if (text.trim()) {
      writeDraft({ scope, kind, projectId, newClient, title, text, at: Date.now() });
      hasDraft.current = true;
    } else if (hasDraft.current) {
      writeDraft(null);
      hasDraft.current = false;
    }
  }, [open, phase, kind, projectId, newClient, title, text, scope]);

  // While a file is on its way the screen stays on, and closing the page asks first.
  useEffect(() => {
    if (phase !== "sending") return;
    let live = true;
    let lock: WakeLockSentinel | null = null;
    const hold = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock?.request("screen");
        if (!next) return;
        if (live) lock = next;
        else next.release().catch(() => {});
      } catch {
        /* The phone may refuse, for example on low battery. The upload goes on either way. */
      }
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", hold);
      window.removeEventListener("beforeunload", warn);
      lock?.release().catch(() => {});
    };
  }, [phase]);

  useEffect(() => {
    // The keyboard and screen readers land on the way out.
    if (phase === "done") document.querySelector<HTMLButtonElement>("[data-add-done]")?.focus();
  }, [phase]);

  function choose(next: AddKind | null) {
    if (next === kind) return;
    setKind(next);
    setFiles([]);
    setStamp(null);
    setHelp(false);
    if (fileRef.current) fileRef.current.value = "";
    setProblem(null);
    setRestored(false);
  }

  function pick(list: FileList | null) {
    if (!list || !kind) return;
    const all = Array.from(list);
    if (fileRef.current) fileRef.current.value = "";
    // Say right away when a file cannot go through, instead of after a long upload.
    const bad = all.map(uploadProblem).find(Boolean);
    const good = all.filter((f) => !uploadProblem(f));
    setProblem(bad ? { where: "file", message: bad } : null);
    if (good.length === 0) return;
    const most = MOST[kind];
    // One at a time replaces the choice. Several at a time adds to it.
    const next = most === 1 ? good.slice(0, 1) : [...files, ...good.filter((f) => !files.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified))].slice(0, most);
    setFiles(next);
    if (!user && kind !== "files" && !title && next[0]) setTitle(next[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 80));
    // A recording carries the time it was made. Start from that, where the user can see and change it.
    const at = next[0].lastModified;
    if (user && kind === "audio" && at && at <= Date.now() && at > Date.now() - 90 * DAY) {
      const start = startOfToday();
      setStamp(at);
      setDay(at >= start ? "today" : at >= start - DAY ? "yesterday" : "other");
      setWhen(toLocalInput(new Date(at).toISOString()));
    }
  }

  /** When the conversation happened, or null when the field does not hold a time. */
  function occurred(): Date | null {
    if (!user || day === "other") {
      const typed = new Date(when);
      return when && !Number.isNaN(typed.getTime()) ? typed : null;
    }
    const start = startOfToday();
    if (day === "today") return stamp && stamp >= start && stamp <= Date.now() ? new Date(stamp) : new Date();
    return stamp && stamp >= start - DAY && stamp < start ? new Date(stamp) : new Date(start - DAY / 2);
  }

  const clientName = () => (projectId === "new" ? newClient.trim() : (projects.find((p) => p.id === projectId)?.client_name ?? made?.client_name ?? "your client"));

  async function submit() {
    if (!kind || busy || phase !== "form") return;
    setProblem(null);
    const fail = (where: Problem["where"], message: string) => setProblem({ where, message });
    if (!projectId) return fail("client", user ? "Choose a client." : "Choose which client this is about.");
    if (projectId === "new" && !newClient.trim()) return fail("name", user ? "Enter the client's name." : "Enter the client name for the new project.");
    const empty = files.find((f) => f.size === 0);
    if (empty) return fail("file", `"${empty.name}" is empty. Remove it and try again.`);
    let at: Date | null = null;
    if (kind === "files") {
      if (files.length === 0) return fail("file", "Choose at least one photo or file.");
    } else {
      if (kind === "audio" && files.length === 0) return fail("file", user ? "Choose the recording." : "Choose a recording to upload.");
      const enough = text.trim().length >= 20 || (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text) && text.trim().length >= 6);
      if (kind !== "audio" && files.length === 0 && !enough) {
        if (text.trim()) return fail("text", user ? "Add a little more: a few sentences about what was said." : "This is too short to verify. Write a few sentences about what was said (at least 20 characters).");
        if (kind === "note") return fail("text", "Write the note first.");
        return fail("file", kind === "texts" ? (user ? "Add screenshots or paste the messages." : "Add screenshots or paste the thread.") : user ? "Choose the file or paste the text." : "Add a file or paste the text.");
      }
      if (!user && !title.trim()) return fail("title", "Give this a short title, for example Second showing recap.");
      at = occurred();
      if (!at) return fail("when", user ? "Enter the day and time." : "Enter when the conversation happened.");
      if (at.getTime() > Date.now() + 5 * 60000) return fail("when", user ? "That time has not happened yet." : "The conversation time cannot be in the future.");
    }

    const stop = new AbortController();
    stopRef.current = stop;
    const client = clientName();
    const total = files.reduce((sum, f) => sum + f.size, 0);
    setBusy(true);
    if (files.length) {
      setProgress({ sent: 0, total, at: 1, of: files.length, waiting: false, finishing: false });
      setPhase("sending");
    }
    try {
      let pid = projectId;
      if (pid === "new") {
        const project = await rpc<Project>("createProject", { agent_id: agentId, client_name: newClient.trim() });
        onProjectCreated?.(project);
        pid = project.id;
        setMade(project);
        setProjectId(pid);
      }
      if (sent.current.pid !== pid) sent.current = { pid, up: new Map(), filed: new Set() };
      const uploaded: Uploaded[] = [];
      let before = 0;
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const base = before;
        const show = (bytes: number, waiting = false) => setProgress({ sent: base + bytes, total, at: i + 1, of: files.length, waiting, finishing: false });
        let up = sent.current.up.get(file);
        for (let tries = 0; !up; tries += 1) {
          show(0);
          try {
            up = await sendFile(pid, file, show, stop.signal);
            sent.current.up.set(file, up);
          } catch (err) {
            // A dropped connection gets three more tries, each once the phone is back online and on this screen.
            if (!(err instanceof Dropped) || tries >= 3 || stop.signal.aborted) throw err;
            show(0, true);
            await whenBack(stop.signal, 1500 * (tries + 1));
          }
        }
        before += file.size;
        show(file.size);
        uploaded.push(up);
        if (kind === "files" && !sent.current.filed.has(file)) {
          await rpc("addFile", { project_id: pid, kind: "project", name: up.name, path: up.path, size: up.size, mime: up.mime, note: title.trim() || undefined });
          sent.current.filed.add(file);
        }
      }
      if (stop.signal.aborted) throw stopped();
      let event: EventRow | undefined;
      if (kind !== "files") {
        const source: EventSource = kind === "audio" ? (memo ? "voice_memo" : "recording") : kind === "transcript" ? "transcript_upload" : kind === "texts" ? "text_upload" : "note";
        const args: Record<string, unknown> = {
          project_id: pid,
          title: user ? titleFor(kind, client, files, text, memo) : title.trim(),
          source,
          event_type: kind === "audio" ? (memo ? "debrief" : "meeting") : kind === "texts" ? "messages" : kind === "note" ? "note" : "meeting",
          occurred_at: at!.toISOString(),
        };
        if (uploaded.length) {
          if (kind === "audio") args.audio_path = uploaded[0].path;
          else if (kind === "texts") args.image_paths = uploaded.map((u) => u.path);
          else args.file_path = uploaded[0].path;
          args.file_name = uploaded[0].name;
        } else {
          args.text = text;
        }
        // From here it cannot be stopped half way.
        setProgress((p) => (p ? { ...p, sent: p.total, finishing: true } : p));
        event = await rpc<EventRow>("createEvent", args);
      }
      writeDraft(null);
      hasDraft.current = false;
      const result: Outcome = { event, files: kind === "files" ? { pid, count: files.length } : undefined, client };
      if (!user) {
        // Staff go straight back to their list.
        tell(result);
        onClose();
        return;
      }
      setOutcome(result);
      setPhase("done");
    } catch (err) {
      // Whatever was already saved leaves the selection. The rest stays for another try.
      if (sent.current.filed.size) setFiles((list) => list.filter((f) => !sent.current.filed.has(f)));
      setPhase("form");
      // Stopped by hand: back to the form with everything in place, and nothing to explain.
      if (!stop.signal.aborted) fail("send", err instanceof Dropped ? "It did not go through. Check your connection and try again." : (err as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
      stopRef.current = null;
    }
  }

  function tell(result: Outcome | null) {
    if (result?.event) onCreated(result.event);
    else if (result?.files) onFilesAdded?.(result.files.pid, result.files.count);
  }
  /** Leaving on purpose: what is typed here is not kept. Anything sent earlier in this sitting still counts. */
  function leave() {
    if (hasDraft.current) writeDraft(null);
    hasDraft.current = false;
    tell(outcome);
    onClose();
  }
  /** Leaving after it went through: the page behind learns about it now. */
  function finish() {
    tell(outcome);
    onClose();
  }

  const current = KINDS.find((k) => k.key === kind) ?? null;
  const pct = progress ? (progress.total ? Math.min(100, Math.round((progress.sent / progress.total) * 100)) : 0) : 0;
  const failedRead = outcome?.event?.status === "failed";
  const note = (where: Problem["where"]) =>
    problem?.where === where ? (
      <p role="alert" className="mt-1.5 text-xs text-bad">
        {problem.message}
      </p>
    ) : null;
  const fieldError = (where: Problem["where"]) => (problem?.where === where ? problem.message : null);

  const clientFields = (
    <>
      <Field label="Client" error={fieldError("client")}>
        <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="" disabled>
            Choose a client
          </option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.client_name}
            </option>
          ))}
          {made && !projects.some((p) => p.id === made.id) ? <option value={made.id}>{made.client_name}</option> : null}
          <option value="new">New client</option>
        </Select>
      </Field>
      {projectId === "new" ? (
        <Field label="Client name" error={fieldError("name")}>
          <Input value={newClient} onChange={(e) => setNewClient(e.target.value)} placeholder="Michael and Jenny Chen" maxLength={120} />
        </Field>
      ) : null}
    </>
  );

  const many = kind ? MOST[kind] > 1 : false;
  const picker =
    kind && kind !== "note" ? (
      <div>
        <input ref={fileRef} type="file" hidden accept={ACCEPT[kind]} multiple={many} onChange={(e) => pick(e.target.files)} />
        {user && files.length ? (
          <ul className="mb-2 space-y-2">
            {files.map((f) => (
              <li key={`${f.name}:${f.size}:${f.lastModified}`} className="flex items-center gap-3 rounded-lg border border-line bg-white py-1.5 pl-3 pr-1.5">
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">{f.name}</div>
                  <div className="text-xs tabular-nums text-ink-3">{fileSize(f.size)}</div>
                </div>
                <IconButton label={`Remove ${f.name}`} onClick={() => setFiles((list) => list.filter((x) => x !== f))}>
                  <X className="h-4 w-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
        {user ? (
          files.length >= MOST[kind] && many ? null : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pick(e.dataTransfer.files);
              }}
              className={cx("btn btn-press flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong px-4 text-sm font-medium text-ink hover:bg-[#eceef1]", files.length ? "h-11" : "h-20 bg-page")}
            >
              <Upload className="h-4 w-4 text-ink-3" />
              {files.length ? (many ? "Add more" : "Choose a different one") : kind === "audio" ? "Choose the recording" : kind === "texts" ? "Choose screenshots" : kind === "files" ? "Choose photos or files" : "Choose the file"}
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files);
            }}
            className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-line-strong bg-page px-4 py-6 text-[13px] text-ink-2 hover:bg-[#eceef1]"
          >
            <Upload className="h-5 w-5 text-ink-3" />
            {files.length ? (
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{files.map((f) => f.name).join(", ")}</span>
            ) : (
              <span>
                <span className="font-medium text-ink">Choose {kind === "texts" ? "screenshots" : kind === "files" ? "photos or files" : "a file"}</span> or drop here
              </span>
            )}
            <span className="text-xs text-ink-3">{kind === "audio" ? `M4A, MP3, WAV or MP4, up to ${MAX_UPLOAD_MB} MB` : kind === "transcript" ? "VTT, TXT, or DOCX" : kind === "files" ? "Up to 10 at a time. Your assistant sees them on the project" : "Up to 8 images of a text thread"}</span>
          </button>
        )}
        {note("file")}
        {kind === "audio" && user ? (
          <div className="mt-1">
            <Button size="sm" variant="link" aria-expanded={help} onClick={() => setHelp((v) => !v)}>
              Recorded with Voice Memos on your iPhone?
            </Button>
            {help ? <p className="mt-1 text-[13px] text-ink-2">Open the recording in Voice Memos, tap Share, then Save to Files. Come back here and choose it.</p> : null}
          </div>
        ) : kind === "audio" ? (
          <p className="mt-1.5 text-xs text-ink-3">From iPhone Voice Memos: tap Share on the memo, choose Save to Files, then pick it here.</p>
        ) : null}
      </div>
    ) : null;

  const memoBox =
    kind === "audio" ? (
      <label className="flex min-h-9 items-center gap-2.5 text-sm text-ink-2 pointer-coarse:min-h-11">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#0d0d0d] pointer-coarse:h-5 pointer-coarse:w-5" checked={memo} onChange={(e) => setMemo(e.target.checked)} />
        {user ? "Just me talking after the meeting" : "This is the user talking alone after the meeting (voice memo)"}
      </label>
    ) : null;

  const words =
    kind && kind !== "audio" && kind !== "files" && files.length === 0 ? (
      <Field label={kind === "note" ? "Note" : kind === "texts" && user ? "Or paste the messages" : "Or paste the text"} error={fieldError("text")}>
        <Textarea
          rows={user && kind !== "note" ? 4 : 6}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setRestored(false);
          }}
          placeholder={kind === "texts" ? "Michael: Can we see the Maple St house again Saturday?" : kind === "note" ? "What was said, what was decided, and what happens next" : "Paste the full text here"}
        />
      </Field>
    ) : null;

  const body =
    phase === "done" && outcome ? (
      <div className="py-6 text-center" role="status">
        <div className={cx("mx-auto flex h-12 w-12 items-center justify-center rounded-full", failedRead ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok")}>{failedRead ? <AlertCircle className="h-6 w-6" aria-hidden /> : <Check className="h-6 w-6" aria-hidden />}</div>
        <h3 className="mt-4 text-[19px] font-semibold">{failedRead ? "We could not read it" : `${Assistant} has it`}</h3>
        <p className="mx-auto mt-1.5 max-w-xs text-sm text-ink-2">
          {failedRead
            ? `${Assistant} sees it and will try again. If it was the wrong file, add the right one.`
            : outcome.files
              ? `${outcome.files.count === 1 ? "It is" : "They are"} in the files for ${outcome.client}.`
              : `The notes show under ${outcome.client} in a few minutes. ${Assistant} checks them by 9:00 AM the next business day.`}
        </p>
      </div>
    ) : phase === "sending" && progress ? (
      <div className="py-8 text-center" role="status" aria-live="polite">
        <h3 className="text-[17px] font-semibold">{user ? `Sending to ${assistant}` : "Uploading"}</h3>
        <div className="mx-auto mt-5 h-1.5 max-w-xs overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="h-full rounded-full bg-ink transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-3 text-sm tabular-nums text-ink-2">{progress.waiting ? "The connection dropped. Trying again." : progress.finishing ? "Almost done" : `${pct}%${progress.of > 1 ? `, ${progress.at} of ${progress.of}` : ""}`}</p>
        {progress.finishing ? null : <p className="mt-1 text-[13px] text-ink-3">Keep this screen open until it finishes.</p>}
      </div>
    ) : user && !kind ? (
      <ul className="-mx-2 -my-1">
        {USER_ORDER.map((key) => {
          const k = KINDS.find((x) => x.key === key)!;
          return (
            <li key={key}>
              <button type="button" onClick={() => choose(key)} className="btn flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-page active:bg-page">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-page text-ink-2">{k.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium text-ink">{k.name}</span>
                  <span className="block text-[13px] text-ink-3">{k.plain}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    ) : user && kind ? (
      <div className="space-y-4">
        {restored ? <p className="text-[13px] text-ink-2">What you wrote earlier is still here.</p> : null}
        {kind === "note" ? words : picker}
        {memoBox}
        {kind === "note" ? null : words}
        {clientFields}
        {kind === "files" ? (
          <Field label="Note (optional)">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Saturday showing schedule" />
          </Field>
        ) : (
          <div>
            <div id={whenId} className="mb-1 text-[13px] font-medium text-ink-2">
              When was it?
            </div>
            <div role="radiogroup" aria-labelledby={whenId} className="inline-flex rounded-md border border-line-strong p-0.5">
              {(["today", "yesterday", "other"] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={day === d} onClick={() => setDay(d)} className={cx("btn h-8 rounded px-3.5 text-sm pointer-coarse:h-10", day === d ? "bg-ink text-white" : "text-ink-2 hover:bg-black/5")}>
                  {d === "today" ? "Today" : d === "yesterday" ? "Yesterday" : "Earlier"}
                </button>
              ))}
            </div>
            {day === "other" ? <Input type="datetime-local" aria-label="Day and time" className="mt-2" value={when} max={toLocalInput(null)} onChange={(e) => setWhen(e.target.value)} /> : null}
            {note("when")}
          </div>
        )}
        {problem?.where === "send" ? (
          <div ref={problemRef}>
            <ErrorNote message={problem.message} />
          </div>
        ) : null}
      </div>
    ) : current ? (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Source type">
          {KINDS.map((k) => (
            <button key={k.key} type="button" role="radio" aria-checked={kind === k.key} onClick={() => choose(k.key)} className={cx("flex h-11 items-center justify-center gap-1.5 rounded-lg border px-1 text-[13px] font-medium leading-tight", kind === k.key ? "border-accent bg-accent-soft text-[#2f55cc]" : "border-line text-ink-2 hover:bg-page")}>
              {k.icon}
              {k.label}
            </button>
          ))}
        </div>
        <p className="text-[13px] text-ink-3">{current.hint}</p>
        {restored ? <p className="text-[13px] text-ink-2">What you wrote earlier is still here.</p> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {clientFields}
          {kind === "files" ? (
            <Field label="Note" hint="Optional, for example Saturday showing schedule.">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
            </Field>
          ) : (
            <>
              <Field label="Title" error={fieldError("title")}>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Second showing recap" maxLength={120} />
              </Field>
              <Field label="When it happened" error={fieldError("when")}>
                <Input type="datetime-local" value={when} max={toLocalInput(null)} onChange={(e) => setWhen(e.target.value)} />
              </Field>
            </>
          )}
        </div>

        {picker}
        {memoBox}
        {words}
        {problem?.where === "send" ? (
          <div ref={problemRef}>
            <ErrorNote message={problem.message} />
          </div>
        ) : null}
      </div>
    ) : null;

  const footer =
    phase === "done" ? (
      <>
        <Button
          onClick={() => {
            // The page behind hears about everything when the dialog closes; here the form only starts again.
            reset(true);
          }}
        >
          Add another
        </Button>
        <Button data-add-done variant="primary" onClick={finish}>
          Done
        </Button>
      </>
    ) : phase === "sending" ? (
      <Button disabled={!!progress?.finishing} onClick={() => stopRef.current?.abort()}>
        Cancel
      </Button>
    ) : user && !kind ? undefined : (
      <>
        {user && !defaultKind ? (
          <Button onClick={() => choose(null)} disabled={busy}>
            Back
          </Button>
        ) : (
          <Button onClick={leave} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button variant="primary" onClick={submit} busy={busy}>
          {user ? (problem?.where === "send" ? "Try again" : `Send to ${assistant}`) : kind === "files" ? "Add to project" : "Add to queue"}
        </Button>
      </>
    );

  return (
    <Modal open={open} onClose={phase === "done" ? finish : busy ? () => {} : leave} title={user && kind && phase === "form" ? (current?.name ?? heading!) : (heading ?? "Add a conversation")} wide={!user} footer={footer}>
      {body}
    </Modal>
  );
}
