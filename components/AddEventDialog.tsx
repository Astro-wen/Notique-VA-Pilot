"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Check, ChevronRight, FileAudio, FileText, MessageSquareText, NotebookPen, Paperclip, Trash2, Upload } from "lucide-react";
import { ApiError, MAX_UPLOAD_MB, SEND_MS, rpc, supabase, tooBig, uploadProblem, uploadRefused } from "@/lib/client/api";
import { byWhen, fileSize, fromLocalInput, toLocalInput, tzAbbr } from "@/lib/client/format";
import { firstName, tooBigFor } from "@/lib/client/who";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/config";
import { NONE } from "@/lib/ownCard";
import { longDay } from "@/lib/server/work";
import { fileMark } from "@/lib/client/requestFiles";
import { sameTry, type Try } from "@/lib/client/tries";
import { SEVERAL, SEVERAL_TITLE, severalWords } from "@/lib/several";
import type { EventRow, EventSource, Project, Task } from "@/lib/types";
import { Button, ErrorNote, Field, IconButton, Input, Modal, Select, Textarea, cx } from "./ui";
import { NameTaken, takenBy, type Taken } from "./NameTaken";
import { useSession } from "./Session";

type AddKind = "audio" | "transcript" | "texts" | "note" | "files";

/** In the order people reach for them. */
const KINDS: { key: AddKind; name: string; /** Joins it to a client in a title: "Note about Dana Whitfield". */ link: string; icon: React.ReactNode }[] = [
  { key: "audio", name: "Recording", link: "with", icon: <FileAudio className="h-4 w-4" /> },
  { key: "texts", name: "Text messages", link: "with", icon: <MessageSquareText className="h-4 w-4" /> },
  { key: "note", name: "Note", link: "about", icon: <NotebookPen className="h-4 w-4" /> },
  { key: "transcript", name: "Email or transcript", link: "with", icon: <FileText className="h-4 w-4" /> },
  { key: "files", name: "File or photo", link: "for", icon: <Paperclip className="h-4 w-4" /> },
];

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
  onCreated: (event: EventRow) => void;
  onProjectCreated?: (project: Project) => void;
  /** Dialog heading. The user side calls this adding material. */
  heading?: string;
  /** On the VA side: whose client this is for, by first name. */
  userName?: string;
  /** Called after reference files were stored on a project. */
  onFilesAdded?: (projectId: string, count: number) => void;
  /** Called after notes about several clients went to the assistant. Without it that choice is not offered. */
  onSeveral?: () => void;
  /** On the VA side: the answer of the User to an open question. The form starts at pasted messages with the question and the User's first name, so whoever reads them knows what is answered. */
  answer?: { name: string; question: string };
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
  if (answer.status === 413 || /exceed|too large|maximum allowed size/i.test(answer.text)) throw new ApiError(tooBig(file), 413);
  if (answer.status >= 500 || answer.status === 429) throw new Dropped();
  // Refused for another reason: let the storage client send it its own way before giving up.
  const res = await supabase().storage.from("files").uploadToSignedUrl(done.path, token, file, { contentType: file.type || undefined });
  if (res.error) throw uploadRefused(file, res.error);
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
/** The answer to an open question has its own place, so neither form touches the words of the other. */
const ANSWER_KEY = "notique.answer.draft";
const DRAFT_MS = 3 * 24 * 3600 * 1000;
interface Draft {
  scope: string;
  kind: AddKind;
  projectId: string;
  newClient: string;
  title: string;
  text: string;
  /** When it happened, as chosen in the form. Drafts from before this was kept have neither. */
  day?: "today" | "yesterday" | "other";
  when?: string;
  /** The last try to send it, so that the next one after a reload is still the same conversation. */
  tried?: Try | null;
  at: number;
}
function readDraft(key: string, scope: string): Draft | null {
  try {
    const draft = JSON.parse(window.localStorage.getItem(key) ?? "null") as Draft | null;
    if (!draft) return null;
    if (Date.now() - draft.at > DRAFT_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return draft.scope === scope && typeof draft.text === "string" && draft.text.trim() ? draft : null;
  } catch {
    return null;
  }
}
function writeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  } catch {
    /* Storage can be full or switched off. The dialog works without it. */
  }
}

const DAY = 24 * 3600 * 1000;
/** When the day of this moment began, on the clock of `tz`. */
const dayStart = (at: number, tz?: string) => fromLocalInput(`${toLocalInput(new Date(at).toISOString(), tz).slice(0, 10)}T00:00`, tz)!.getTime();

/** A file name as a title: without the ending, with spaces. Empty when the phone made the name up. */
function spokenName(file: File | undefined): string {
  const name = (file?.name ?? "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const madeUp = /^(new recording|recording|voice|audio|aud|rec|img|image|photo|screen ?shot|vid|video|memo|untitled|scan|document|doc|file|pxl|signal|whatsapp)\b/i.test(name) || !/[a-z]{3}/i.test(name);
  return name.length >= 6 && !madeUp ? name.slice(0, 80) : "";
}

/** The user is never asked for a title, and the VA may leave it out. It can be renamed while checking. */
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
  where: "client" | "name" | "when" | "file" | "text" | "send";
  message: string;
}
/** From A to Z, for the choice of a client. */
const byName = (a: { client_name: string }, b: { client_name: string }) => a.client_name.localeCompare(b.client_name);
interface Outcome {
  event?: EventRow;
  files?: { pid: string; count: number };
  several?: boolean;
  client: string;
}

export function AddEventDialog({ open, onClose, projects, agentId, defaultProjectId, onCreated, onProjectCreated, heading, userName, onFilesAdded, onSeveral, answer }: Props) {
  const { me } = useSession();
  // With a heading this is the user's own dialog: one thing at a time, plain words, and an ending that says who has it.
  const user = !!heading;
  const assistant = firstName(me?.assistant);
  // The day and time are the User's, whatever clock the device keeps. The VA often sits on another side of the world.
  const theirs = me?.agents.find((a) => a.id === agentId);
  const tz = user ? me?.profile.timezone : theirs?.timezone;
  const firstKind = user ? null : answer ? "texts" : "audio";
  // Opened on a client's own page: the client is known and stands in the title instead of a field.
  const known = user && defaultProjectId ? (projects.find((p) => p.id === defaultProjectId)?.client_name ?? null) : null;
  // Only somebody can take one note apart, so it is offered where there is an assistant.
  const canSeveral = user && !known && !!assistant && !!onSeveral;
  const scope = [me?.profile.id ?? "", agentId ?? "", defaultProjectId ?? "", user ? "user" : answer ? `answer:${answer.question}` : "staff"].join(":");
  const slot = answer ? ANSWER_KEY : DRAFT_KEY;
  const start = answer ? `${answer.question}\n${answer.name}: ` : "";

  const [kind, setKind] = useState<AddKind | null>(firstKind);
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const several = canSeveral && projectId === SEVERAL;
  const [newClient, setNewClient] = useState("");
  const [made, setMade] = useState<Pick<Project, "id" | "client_name"> | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState(toLocalInput(null));
  const [day, setDay] = useState<"today" | "yesterday" | "other">("today");
  // When the chosen recording was made, if the file says.
  const [stamp, setStamp] = useState<number | null>(null);
  const [memo, setMemo] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  // Nothing was typed yet.
  const blank = !text.trim() || text.trim() === start.trim();
  // With words in the box the whole form is kept on the device, so the name and the title beside them are not lost either.
  const keptToo = blank ? undefined : true;
  const [help, setHelp] = useState(false);
  const [restored, setRestored] = useState(false);
  const [phase, setPhase] = useState<"form" | "sending" | "done">("form");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; total: number; at: number; of: number; waiting: boolean; finishing: boolean } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<AbortController | null>(null);
  // What already reached storage, so another try never sends it twice.
  const sent = useRef<{ pid: string; up: Map<File, Uploaded>; filed: Set<File>; /** Notes about several clients: the request, and the words that went as a file. */ task?: Task; words?: File }>({ pid: "", up: new Map(), filed: new Set() });
  // The same words and files sent again are the same conversation, however long the wait. Other words are another one.
  const [tried, setTried] = useState<Try | null>(null);
  const hasDraft = useRef(false);
  // On the way in, the fields still hold what stood there the last time the dialog was open.
  const opening = useRef(false);
  const [openings, setOpenings] = useState(0);
  const whenId = useId();

  // Bring a new problem into view once, so on a phone the button never looks like it did nothing.
  useEffect(() => {
    if (problem) formRef.current?.querySelector(`[data-where="${problem.where}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [problem]);
  useEffect(() => {
    if (taken) formRef.current?.querySelector(`[data-where="name"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [taken]);

  /** Something under this problem was just changed, so it has been heard. */
  const fixed = (where: Problem["where"]) => setProblem((p) => (p?.where === where ? null : p));

  function reset(keepClient: boolean) {
    setKind(firstKind);
    if (!keepClient) {
      // The User with one client means that client. The VA says whose notes these are.
      setProjectId(defaultProjectId ?? (projects.length === 0 ? "new" : user && projects.length === 1 ? projects[0].id : ""));
      setMade(null);
    }
    setNewClient("");
    setTaken(null);
    setTitle(answer ? `${answer.name}'s answer` : "");
    setWhen(toLocalInput(null, tz));
    setDay("today");
    setStamp(null);
    setMemo(false);
    setFiles([]);
    setText(start);
    setHelp(false);
    setRestored(false);
    setPhase("form");
    setBusy(false);
    setProgress(null);
    setProblem(null);
    sent.current = { pid: "", up: new Map(), filed: new Set() };
    setTried(null);
  }

  useEffect(() => {
    if (!open) return;
    opening.current = true;
    setOpenings((n) => n + 1);
    reset(false);
    setOutcome(null);
    // Words left unsent when the page went away come back.
    const draft = readDraft(slot, scope);
    hasDraft.current = !!draft;
    if (draft) {
      setKind(draft.kind);
      if (!known && (draft.projectId === "new" || (canSeveral && draft.projectId === SEVERAL) || projects.some((p) => p.id === draft.projectId))) setProjectId(draft.projectId);
      setNewClient(draft.newClient ?? "");
      setTitle(draft.title ?? "");
      setText(draft.text);
      setTried(draft.tried ?? null);
      if (draft.when) {
        // "Today" and "yesterday" were said on the day it was typed. Later on they are a date.
        const start = dayStart(draft.at, tz);
        const still = !draft.day || draft.day === "other" || start === dayStart(Date.now(), tz);
        setDay(still ? (draft.day ?? "today") : "other");
        setWhen(still ? draft.when : toLocalInput(new Date(draft.day === "today" ? draft.at : start - DAY / 2).toISOString(), tz));
      }
      setRestored(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (opening.current) {
      opening.current = false;
      return;
    }
    if (!open || phase !== "form" || !kind) return;
    if (!blank) {
      writeDraft(slot, { scope, kind, projectId, newClient, title, text, ...(user ? { day } : {}), when, tried, at: Date.now() });
      hasDraft.current = true;
    } else if (hasDraft.current) {
      writeDraft(slot, null);
      hasDraft.current = false;
    }
  }, [open, phase, kind, projectId, newClient, title, text, blank, day, when, tried, user, scope, slot]);

  // The answer is typed behind the name.
  useEffect(() => {
    const box = open && answer ? formRef.current?.querySelector("textarea") : null;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openings]);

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
    const bad = all.map(fileTrouble).find(Boolean);
    const good = all.filter((f) => !fileTrouble(f));
    const most = MOST[kind];
    // One at a time replaces the choice. Several at a time adds to it.
    const wanted = most === 1 ? good.slice(0, 1) : [...files, ...good.filter((f) => !files.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified))];
    const next = wanted.slice(0, most);
    const message = bad ?? (wanted.length > most ? `Up to ${most} at a time. Add the rest after this.` : null);
    setProblem(message ? { where: "file", message } : null);
    if (good.length === 0) return;
    setFiles(next);
    // A recording carries the time it was made. Start from that, where the user can see and change it.
    const at = next[0].lastModified;
    if (user && kind === "audio" && at && at <= Date.now() && at > Date.now() - 90 * DAY) {
      const start = dayStart(Date.now(), tz);
      setStamp(at);
      setDay(at >= start ? "today" : at >= dayStart(start - DAY / 2, tz) ? "yesterday" : "other");
      setWhen(toLocalInput(new Date(at).toISOString(), tz));
    }
  }

  /** When the conversation happened, or null when the field does not hold a time. */
  function occurred(): Date | null {
    if (!user || day === "other") return fromLocalInput(when, tz);
    const start = dayStart(Date.now(), tz);
    if (day === "today") return stamp && stamp >= start && stamp <= Date.now() ? new Date(stamp) : new Date();
    return stamp && stamp >= dayStart(start - DAY / 2, tz) && stamp < start ? new Date(stamp) : new Date(start - DAY / 2);
  }

  const clientName = () => (projectId === "new" ? newClient.trim() : (projects.find((p) => p.id === projectId)?.client_name ?? made?.client_name ?? "your client"));

  const tooLarge = (file: File) => tooBigFor(assistant, file.name);
  /** The user reads who can help with a file that cannot go, never formats or limits to work out. */
  function fileTrouble(file: File): string | null {
    const said = uploadProblem(file);
    // The file field offers only the right kinds. A file that is dropped can be any, most often a PDF.
    if (!said && kind === "transcript" && !/\.(?:vtt|txt|docx|srt|md)$/i.test(file.name) && !file.type.startsWith("text/")) return "This file cannot be read here. Copy its text and paste it below.";
    if (!said || !user) return said;
    if (file.size === 0) return `"${file.name}" is empty. Choose another one.`;
    return tooLarge(file);
  }

  /** What is missing, in the order of the screen, so the first thing to fix is the first thing said. */
  function missing(): { problem: Problem | null; at: Date | null } {
    if (!kind) return { problem: null, at: null };
    const say = (where: Problem["where"], message: string): Problem => ({ where, message });
    const who = !projectId
      ? say("client", user ? "Choose a client." : "Choose which client this is about.")
      : projectId === "new" && !newClient.trim()
        ? say("name", user ? "Enter the client's name." : "Enter the client name.")
        : null;
    const empty = files.find((f) => f.size === 0);
    const enough = (!blank && text.trim().length >= 20) || (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text) && text.trim().length >= 6);
    const what = empty
      ? say("file", `"${empty.name}" is empty. Remove it and try again.`)
      : kind === "files"
        ? files.length === 0
          ? say("file", "Choose at least one photo or file.")
          : null
        : kind === "audio"
          ? files.length === 0
            ? say("file", user ? "Choose the recording." : "Choose a recording to upload.")
            : null
          : files.length || enough
            ? null
            : !blank
              ? say("text", "Write a few sentences about what was said.")
              : kind === "note"
                ? say("text", "Write the note first.")
                : say("file", kind === "texts" ? (user ? "Add screenshots or paste the messages." : "Add screenshots or paste the thread.") : user ? "Choose the file or paste the text." : "Add a file or paste the text.");
    if (kind === "files") return { problem: user ? (what ?? who) : (who ?? what), at: null };
    const at = occurred();
    const time = !at
      ? say("when", user ? "Enter the day and time." : "Enter when the conversation happened.")
      : at.getTime() > Date.now() + 5 * 60000
        ? say("when", user ? "That time has not happened yet." : "The conversation time cannot be in the future.")
        : null;
    return { problem: user ? (what ?? who ?? time) : (who ?? time ?? what), at };
  }

  async function submit() {
    if (!kind || busy || phase !== "form") return;
    const fail = (where: Problem["where"], message: string) => setProblem({ where, message });
    const check = missing();
    setProblem(check.problem);
    setTaken(null);
    if (check.problem) return;
    const at = check.at;

    const stop = new AbortController();
    stopRef.current = stop;
    const client = clientName();
    // Her words go in the details of the request, or as a file when they are too long for them. Another day than today is said first.
    const from = several && at && day !== "today" ? `From ${longDay(toLocalInput(at.toISOString(), tz).slice(0, 10))}.` : null;
    const note = several ? severalWords(kind === "files" ? title : files.length ? "" : text, from) : null;
    if (note?.file && (await sent.current.words?.text()) !== note.file) sent.current.words = new File([note.file], "Notes.txt", { type: "text/plain" });
    const going = note?.file ? [sent.current.words!] : files;
    const total = going.reduce((sum, f) => sum + f.size, 0);
    setBusy(true);
    if (going.length) {
      setProgress({ sent: 0, total, at: 1, of: going.length, waiting: false, finishing: false });
      setPhase("sending");
    }
    // With a file on its way, a call that never reached us waits for the connection and goes again, like the upload itself.
    const steady = async <T,>(call: () => Promise<T>): Promise<T> => {
      for (let tries = 0; ; tries += 1) {
        try {
          return await call();
        } catch (err) {
          if (!going.length || (err as ApiError).status !== 0 || tries >= 3 || stop.signal.aborted) throw err;
          setProgress((p) => (p ? { ...p, waiting: true } : p));
          await whenBack(stop.signal, 1500 * (tries + 1));
          setProgress((p) => (p ? { ...p, waiting: false } : p));
        }
      }
    };
    // The list behind reads a new client together with the conversation, so it never says that there is none.
    let fresh: Project | null = null;
    try {
      let pid = several ? NONE : projectId;
      if (pid === "new") {
        const project = await steady(() => rpc<Project>("createProject", { agent_id: agentId, client_name: newClient.trim() }, { limitMs: SEND_MS }));
        fresh = project;
        pid = project.id;
        setMade(project);
        setProjectId(pid);
      }
      if (sent.current.pid !== pid) sent.current = { pid, up: new Map(), filed: new Set(), words: sent.current.words };
      const uploaded: Uploaded[] = [];
      let before = 0;
      for (let i = 0; i < going.length; i += 1) {
        const file = going[i];
        const base = before;
        const show = (bytes: number, waiting = false) => setProgress({ sent: base + bytes, total, at: i + 1, of: going.length, waiting, finishing: false });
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
        if (kind === "files" && !several && !sent.current.filed.has(file)) {
          await steady(() => rpc("addFile", { project_id: pid, kind: "project", name: up.name, path: up.path, size: up.size, mime: up.mime, note: title.trim() || undefined }));
          sent.current.filed.add(file);
        }
      }
      if (stop.signal.aborted) throw stopped();
      let event: EventRow | undefined;
      if (several) {
        // From here it cannot be stopped half way.
        setProgress((p) => (p ? { ...p, sent: p.total, finishing: true } : p));
        const ask = { project_id: NONE, title: SEVERAL_TITLE, description: note?.details ?? "", several: true, ...(going.length ? { files: note?.file ? [note.file] : going.map(fileMark) } : {}) };
        const next = sameTry(tried, ask);
        setTried(next);
        const task = (sent.current.task ??= await steady(() => rpc<Task>("createTask", { id: next.id, ...ask }, { limitMs: SEND_MS })));
        for (let i = 0; i < going.length; i += 1) {
          if (sent.current.filed.has(going[i])) continue;
          const up = uploaded[i];
          await steady(() => rpc("addFile", { project_id: task.project_id, task_id: task.id, kind: "attachment", name: up.name, path: up.path, size: up.size, mime: up.mime }));
          sent.current.filed.add(going[i]);
        }
      } else if (kind !== "files") {
        const source: EventSource = kind === "audio" ? (memo ? "voice_memo" : "recording") : kind === "transcript" ? "transcript_upload" : kind === "texts" ? "text_upload" : "note";
        const args: Record<string, unknown> = {
          project_id: pid,
          title: (user ? "" : title.trim()) || titleFor(kind, client, files, text, memo),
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
        // Today is another moment at every try, so the day goes in as it was chosen.
        const next = sameTry(tried, { ...args, occurred_at: user && day !== "other" ? day : when, text });
        setTried(next);
        args.id = next.id;
        // From here it cannot be stopped half way.
        setProgress((p) => (p ? { ...p, sent: p.total, finishing: true } : p));
        event = await steady(() => rpc<EventRow>("createEvent", args, { limitMs: SEND_MS }));
      }
      writeDraft(slot, null);
      hasDraft.current = false;
      const result: Outcome = { event, files: kind === "files" && !several ? { pid, count: files.length } : undefined, several, client };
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
      if (!stop.signal.aborted) {
        const same = takenBy(err);
        if (same) return setTaken(same);
        const big = user && (err as ApiError).status === 413 ? files.find((f) => !sent.current.up.has(f)) : undefined;
        fail("send", big ? tooLarge(big) : err instanceof Dropped ? "It did not go through. Check your connection and try again." : (err as Error).message);
      }
    } finally {
      setBusy(false);
      setProgress(null);
      stopRef.current = null;
      if (fresh) onProjectCreated?.(fresh);
    }
  }

  function tell(result: Outcome | null) {
    if (result?.several) onSeveral?.();
    else if (result?.event) onCreated(result.event);
    else if (result?.files) onFilesAdded?.(result.files.pid, result.files.count);
  }
  /** Leaving with Cancel: what is typed here is not kept. Anything sent earlier in this sitting still counts. */
  function leave() {
    if (hasDraft.current) writeDraft(slot, null);
    hasDraft.current = false;
    tell(outcome);
    onClose();
  }
  /** Closed with the X, Escape or a tap outside, which can be a slip: a note of some length waits on the device for next time. */
  function dismiss() {
    if (!blank && text.trim().length >= 20) {
      tell(outcome);
      onClose();
    } else leave();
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
      <p role="alert" className="mt-1.5 text-[13px] text-bad">
        {problem.message}
      </p>
    ) : null;
  const fieldError = (where: Problem["where"]) => (problem?.where === where ? problem.message : null);

  // Before the first client there is nothing to choose from, only a name to type.
  const firstClient = user && !projects.length && !made;
  const clientFields = known ? null : (
    <>
      {firstClient ? null : (
        <div data-where="client">
          <Field label="Client" error={fieldError("client")}>
            <Select value={projectId} onChange={(e) => {
                setProjectId(e.target.value);
                setTaken(null);
                fixed("client");
              }}>
              <option value="" disabled>
                Choose a client
              </option>
              {[...projects].sort(byName).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
              {made && !projects.some((p) => p.id === made.id) ? <option value={made.id}>{made.client_name}</option> : null}
              {canSeveral ? <option value={SEVERAL}>Several clients</option> : null}
              <option value="new">New client</option>
            </Select>
          </Field>
        </div>
      )}
      {projectId === "new" ? (
        <div data-where="name">
          <Field label="Client name" error={fieldError("name")}>
            <Input data-kept={keptToo} value={newClient} onChange={(e) => {
                setNewClient(e.target.value);
                setTaken(null);
                fixed("name");
              }} placeholder="Michael and Jenny Chen" maxLength={120} />
          </Field>
          <NameTaken
            taken={taken}
            verb="Use"
            onPick={(c) => {
              setMade(c);
              setProjectId(c.id);
              setTaken(null);
            }}
          />
        </div>
      ) : null}
    </>
  );

  // Until the client is known there is no title to offer.
  const ready = projectId === "new" ? !!newClient.trim() : !!projectId;
  const many = kind ? MOST[kind] > 1 : false;
  const browse = () => fileRef.current?.click();
  const drop = {
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      pick(e.dataTransfer.files);
    },
  };
  const picker =
    kind && kind !== "note" ? (
      <div data-where="file">
        <input ref={fileRef} type="file" hidden accept={ACCEPT[kind]} multiple={many} onChange={(e) => pick(e.target.files)} />
        {user && files.length ? (
          <ul className="space-y-2" {...drop}>
            {files.map((f) => (
              <li key={`${f.name}:${f.size}:${f.lastModified}`} className="flex items-center gap-3 rounded-lg border border-line bg-white py-2 pl-3 pr-2">
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">{f.name}</div>
                  <div className="text-xs tabular-nums text-ink-3">{fileSize(f.size)}</div>
                </div>
                {many ? (
                  <IconButton label={`Remove ${f.name}`} onClick={() => setFiles((list) => list.filter((x) => x !== f))}>
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                ) : (
                  <Button size="sm" onClick={browse}>
                    Change
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {user ? (
          files.length && (!many || files.length >= MOST[kind]) ? null : (
            <button type="button" onClick={browse} {...drop} className={cx("btn btn-press flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong px-4 text-sm font-medium text-ink hover:bg-[#eceef1]", files.length ? "mt-2 h-11" : "h-20 bg-page")}>
              <Upload className="h-4 w-4 text-ink-3" />
              {files.length ? "Add more" : kind === "audio" ? "Choose the recording" : kind === "texts" ? "Choose screenshots" : kind === "files" ? "Choose photos or files" : "Choose the file"}
            </button>
          )
        ) : (
          <button type="button" onClick={browse} {...drop} className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-line-strong bg-page px-4 py-6 text-[13px] text-ink-2 hover:bg-[#eceef1]">
            <Upload className="h-5 w-5 text-ink-3" />
            {files.length ? (
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{files.map((f) => f.name).join(", ")}</span>
            ) : (
              <span>
                <span className="font-medium text-ink">Choose {kind === "texts" ? "screenshots" : kind === "files" ? "photos or files" : "a file"}</span> or drop here
              </span>
            )}
            <span className="text-xs tabular-nums text-ink-3">{kind === "audio" ? `M4A, MP3, WAV or MP4, up to ${MAX_UPLOAD_MB} MB` : kind === "transcript" ? "VTT, TXT or DOCX" : `Up to ${MOST[kind]} at a time`}</span>
          </button>
        )}
        {note("file")}
        {kind === "audio" && user && !files.length ? (
          <div className="mt-1">
            <Button size="sm" variant="link" className="!h-auto min-h-8 !justify-start !whitespace-normal text-left pointer-coarse:min-h-11" aria-expanded={help} onClick={() => setHelp((v) => !v)}>
              Recorded with Voice Memos on your iPhone?
            </Button>
            {help ? <p className="mt-1 text-[13px] text-ink-2">Open the recording in Voice Memos, tap Share, then Save to Files. Come back here and choose it.</p> : null}
          </div>
        ) : null}
      </div>
    ) : null;

  const memoBox =
    // The User is asked about a recording once there is one.
    kind === "audio" && !several && (!user || files.length) ? (
      <label className="flex min-h-9 items-center gap-2.5 text-sm text-ink-2 pointer-coarse:min-h-11">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#0d0d0d] pointer-coarse:h-5 pointer-coarse:w-5" checked={memo} onChange={(e) => setMemo(e.target.checked)} />
        {user ? "Just me talking after the meeting" : `${userName ?? "User"} talking alone after the meeting`}
      </label>
    ) : null;

  // With somebody else in it. A recording for several clients is the User talking alone.
  const consent =
    kind === "audio" && !several && !(memo && memoBox) ? <p className="text-[13px] text-ink-2">Everyone in the conversation must agree to be recorded.</p> : null;

  const wordsBox = (label?: string) => (
    <Textarea
      data-kept
      aria-label={label}
      rows={user && kind !== "note" ? 4 : 6}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        setRestored(false);
        fixed("text");
        fixed("file");
      }}
      placeholder={kind === "texts" ? "Michael: Can we see the Maple St house again Saturday?" : kind === "note" ? "What was said, what was decided, and what happens next" : user ? undefined : "Paste the full text here"}
    />
  );
  const words =
    kind && kind !== "audio" && kind !== "files" && files.length === 0 ? (
      <div data-where="text">
        {user && kind === "note" ? (
          // The heading already says Note.
          <>
            {wordsBox("Note")}
            {note("text")}
          </>
        ) : (
          <Field label={kind === "note" ? "Note" : kind === "texts" && user ? "Or paste the messages" : "Or paste the text"} error={fieldError("text")}>
            {wordsBox()}
          </Field>
        )}
      </div>
    ) : null;

  const kept = restored ? (
    <p className="flex flex-wrap items-baseline gap-x-3 text-[13px] text-ink-2">
      Restored from earlier.
      <Button
        size="sm"
        variant="link"
        onClick={() => {
          setText(start);
          setRestored(false);
        }}
      >
        Clear text
      </Button>
    </p>
  ) : null;
  const sendTrouble =
    problem?.where === "send" ? (
      <div data-where="send">
        <ErrorNote message={problem.message} />
      </div>
    ) : null;

  const body =
    phase === "done" && outcome ? (
      <div className="py-6 text-center" role="status">
        <div className={cx("mx-auto flex h-12 w-12 items-center justify-center rounded-full", failedRead ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok")}>{failedRead ? <AlertCircle className="h-6 w-6" aria-hidden /> : <Check className="h-6 w-6" aria-hidden />}</div>
        <h3 className="mt-4 text-[19px] font-semibold">{failedRead ? "We could not read it" : outcome.several ? `Sent to ${assistant}` : assistant ? `${assistant} has it` : "We have it"}</h3>
        <p className="mx-auto mt-1.5 max-w-xs text-balance text-sm tabular-nums text-ink-2 [overflow-wrap:anywhere]">
          {failedRead
            ? `${assistant ?? "We"} will try again.`
            : outcome.several
              ? `${assistant} puts each part with its client.`
              : outcome.files
              ? `${outcome.files.count === 1 ? "It is" : "They are"} in the files for ${outcome.client}.`
              : assistant
                ? `${assistant} checks the notes for ${outcome.client} by ${byWhen(outcome.event?.due_at, me?.profile.timezone)}.`
                : `The notes show under ${outcome.client} in a few minutes.`}
        </p>
      </div>
    ) : phase === "sending" && progress ? (
      <div className="py-8 text-center" role="status" aria-live="polite">
        <h3 className="text-[17px] font-semibold">{!user ? "Uploading" : assistant ? `Sending to ${assistant}` : "Sending"}</h3>
        <div className="mx-auto mt-5 h-1.5 max-w-xs overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="h-full rounded-full bg-ink transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-3 text-sm tabular-nums text-ink-2">{progress.waiting ? "The connection dropped. Trying again." : progress.finishing ? "Almost done" : `${pct}%${progress.of > 1 ? `, ${progress.at} of ${progress.of}` : ""}`}</p>
        {progress.finishing && !progress.waiting ? null : <p className="mt-1 text-[13px] text-ink-3">Keep this screen open until it finishes.</p>}
      </div>
    ) : user && !kind ? (
      <ul className="-mx-2 -my-1">
        {KINDS.map((k) => (
          <li key={k.key}>
            <button type="button" onClick={() => choose(k.key)} className="btn flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-page active:bg-page">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-page text-ink-2">{k.icon}</span>
              <span className="min-w-0 flex-1 text-[15px] font-medium text-ink">{k.name}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    ) : user && kind ? (
      <div ref={formRef} className="space-y-4">
        {kept}
        {kind === "note" ? words : picker}
        {memoBox}
        {consent}
        {kind === "note" ? null : words}
        {clientFields}
        {kind === "files" ? (
          <Field label="Note (optional)">
            <Input data-kept={keptToo} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Saturday showing schedule" />
          </Field>
        ) : (
          <div data-where="when">
            <div id={whenId} className="mb-1 text-[13px] font-medium text-ink-2">
              When was it?
            </div>
            <div role="radiogroup" aria-labelledby={whenId} className="inline-flex max-w-full flex-wrap rounded-md border border-line-strong p-0.5">
              {(["today", "yesterday", "other"] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={day === d} onClick={() => setDay(d)} className={cx("btn h-8 rounded px-3.5 text-sm pointer-coarse:h-10", day === d ? "bg-accent-soft text-[#2f55cc]" : "text-ink-2 hover:bg-black/5")}>
                  {d === "today" ? "Today" : d === "yesterday" ? "Yesterday" : "Earlier"}
                </button>
              ))}
            </div>
            {day === "other" ? <Input type="datetime-local" aria-label="Day and time" className="mt-2" value={when} max={toLocalInput(null, tz)} onChange={(e) => setWhen(e.target.value)} /> : null}
            {note("when")}
          </div>
        )}
        {sendTrouble}
      </div>
    ) : current ? (
      <div ref={formRef} className="space-y-4">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Source type">
          {KINDS.map((k) => (
            <button key={k.key} type="button" role="radio" aria-checked={kind === k.key} onClick={() => choose(k.key)} className={cx("btn h-9 rounded-md border px-3 text-[13px] font-medium", kind === k.key ? "border-accent bg-accent-soft text-[#2f55cc]" : "border-line text-ink-2 hover:bg-page")}>
              {k.name}
            </button>
          ))}
        </div>
        {kept}

        <div className="grid gap-4 sm:grid-cols-2">
          {clientFields}
          {kind === "files" ? (
            <Field label="Note (optional)">
              <Input data-kept={keptToo} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Saturday showing schedule" />
            </Field>
          ) : (
            <>
              <Field label="Title (optional)">
                <Input data-kept={keptToo} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind && ready ? titleFor(kind, clientName(), files, text, memo) : undefined} maxLength={120} />
              </Field>
              <div data-where="when">
                <Field label={tz ? `When it happened (${(userName ?? theirs?.name ?? "User").split(" ")[0]}'s time, ${tzAbbr(tz)})` : "When it happened"} error={fieldError("when")}>
                  <Input type="datetime-local" value={when} max={toLocalInput(null, tz)} onChange={(e) => setWhen(e.target.value)} />
                </Field>
              </div>
            </>
          )}
        </div>

        {picker}
        {memoBox}
        {consent}
        {words}
        {sendTrouble}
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
      // The last step cannot be stopped half way, unless it is only waiting for the connection.
      <Button disabled={!!progress?.finishing && !progress.waiting} onClick={() => stopRef.current?.abort()}>
        Cancel
      </Button>
    ) : user && !kind ? undefined : (
      <>
        {user ? (
          <Button onClick={() => choose(null)} disabled={busy}>
            Back
          </Button>
        ) : (
          <Button onClick={leave} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button variant="primary" onClick={submit} busy={busy}>
          {user ? (problem?.where === "send" ? "Try again" : assistant ? `Send to ${assistant}` : "Send") : kind === "files" ? "Add to client" : "Add conversation"}
        </Button>
      </>
    );

  return (
    <Modal open={open} onClose={phase === "done" ? finish : busy ? () => {} : dismiss} title={user && kind && phase === "form" ? (known ? `${current!.name} ${current!.link} ${known}` : current!.name) : (heading ?? (userName ? `Add a conversation for ${userName}` : "Add conversation"))} wide={!user} footer={footer}>
      {body}
    </Modal>
  );
}
