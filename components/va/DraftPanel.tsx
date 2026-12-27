"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { stillThere, type Correction } from "@/lib/client/amounts";
import { gapNow, toConfirm } from "@/lib/client/gaps";
import { markedIn, nobodySaid } from "@/lib/client/guessed";
import { wrongWeekdays } from "@/lib/client/weekdays";
import { rpc } from "@/lib/client/api";
import { dateTime, inSentence } from "@/lib/client/format";
import { DRAFT_FAILED } from "@/lib/server/log";
import { userGone } from "@/lib/words";
import type { ChangedSince, DraftSaved, FileRow, TaskDraft } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { Button, Fold, Input, Textarea, composing, cx } from "../ui";
import { useGrow } from "../TaskThread";
import { commitHeld } from "./live";
import { Swap, heading, rowH, useFlash } from "./ticketBits";
import { notesIn, openGaps, openNotes, workName, type FirstNotes } from "./words";

/* What the VA typed is also kept in this browser until the server has it, so a dropped connection,
   a reload or a closed tab loses nothing. `stamp` names the written draft the edits belong to,
   `base` the state of it that they were typed over. `sent`: the server had these words, and the VA asked for a new
   draft in their place. They are only there to be brought back once that draft has come. */
const keepKey = (taskId: string) => `notique.draft.${taskId}`;
interface KeptDraft {
  stamp: string;
  body: string;
  base?: string | null;
  sent?: boolean;
}
function readKept(taskId: string): KeptDraft | null {
  try {
    const raw = window.localStorage.getItem(keepKey(taskId));
    const kept = raw ? (JSON.parse(raw) as { stamp?: unknown; body?: unknown; base?: unknown; sent?: unknown }) : null;
    return kept && typeof kept.stamp === "string" && typeof kept.body === "string" ? { stamp: kept.stamp, body: kept.body, base: typeof kept.base === "string" ? kept.base : null, sent: kept.sent === true } : null;
  } catch {
    return null;
  }
}
function keep(taskId: string, value: KeptDraft | null) {
  try {
    if (value) window.localStorage.setItem(keepKey(taskId), JSON.stringify(value));
    else window.localStorage.removeItem(keepKey(taskId));
  } catch {
    /* Storage is off. The server copy and the leave warning still protect the text. */
  }
}

/* The bracketed notes a draft was written with, kept in this browser. Once the VA has filled one in,
   the text no longer says that it was there. */
const notesKey = (taskId: string) => `notique.notes.${taskId}`;
/** The notes of the draft as this browser first saw it, kept through every edit until it is written again. */
function firstNotes(taskId: string, draft: TaskDraft): FirstNotes {
  const seen: FirstNotes = { notes: notesIn(draft.body ?? ""), all: !draft.edited_at };
  try {
    const kept = JSON.parse(window.localStorage.getItem(notesKey(taskId)) ?? "null") as { stamp?: unknown; notes?: unknown; all?: unknown } | null;
    if (draft.edited_at && kept?.stamp === draft.updated_at && Array.isArray(kept.notes)) return { notes: kept.notes.filter((n): n is string => typeof n === "string"), all: kept.all !== false };
    window.localStorage.setItem(notesKey(taskId), JSON.stringify({ stamp: draft.updated_at, ...seen }));
  } catch {
    /* Storage is off. */
  }
  return seen;
}

/** Scrolls the box so the text that ends at `end` stands in the middle of it. A selection alone does not move it. */
function showGap(area: HTMLTextAreaElement, end: number) {
  // A copy that holds only the text up to there is as high as that text.
  const copy = area.cloneNode() as HTMLTextAreaElement;
  copy.value = area.value.slice(0, end);
  copy.rows = 1;
  copy.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  // As wide as the text in the box, beside its scroll bar.
  copy.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;height:0;min-height:0;box-sizing:border-box;overflow:hidden;width:${area.clientWidth + 2}px`;
  area.after(copy);
  const bottom = copy.scrollHeight;
  copy.remove();
  area.scrollTop = bottom - area.clientHeight / 2;
  // The box can be taller than what is left of the screen between the header and the bar with Deliver.
  const line = area.getBoundingClientRect().top + bottom - area.scrollTop;
  if (line > 120 && line < window.innerHeight - 120) return;
  window.scrollBy({ top: line - window.innerHeight / 2, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** The name of the file: the first line of the draft when that is a title, else what the ticket asks for. */
function nameFrom(text: string, ticket: string): string {
  const [head, ...rest] = text.trim().split("\n");
  const line = head.replace(/^subject:\s*/i, "").replace(/:$/, "").trim();
  const isTitle = line.length > 0 && line.length <= 70 && rest.some((l) => l.trim()) && !/^(hi|hello|hey|dear|good (morning|afternoon|evening))\b/i.test(line) && !/[.!?,;]$/.test(line) && !/\[(ADD|NEEDS?)[:\]]/i.test(line);
  return isTitle ? line : workName(ticket);
}

/** The same name as the server gives the file. */
const asFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 100);

const point = "relative pb-0.5 pl-5 before:absolute before:left-1.5 before:top-2 before:h-1 before:w-1 before:rounded-full before:bg-current";

/** What the ticket can do with the draft from outside this panel. */
export interface DraftFile {
  /** The file that holds older words than the draft, by id. Null when the file and the draft agree, or there is no file. */
  stale: string | null;
  /** The request changed after the draft was written. */
  outdated: boolean;
  /** An amount or a day in the draft that has changed, one sentence for each. */
  old: string[];
  /** Weekdays in the draft that do not fit their date: "Thursday, December 25. December 25, 2026 is a Friday." */
  days: string[];
  /** Why the draft could not be saved just now, until the VA types again. */
  problem: string | null;
  /** Puts the words of the draft in the file. */
  update: () => Promise<void>;
}

/**
 * First draft of the deliverable, written for the VA. The VA edits it here and saves it as a deliverable.
 * The user never sees this panel or its text until the VA delivers.
 */
export function DraftPanel({ taskId, title, deliverables, next, draft, changes, corrected, open, userFirst, tz, onFile, onSaved, onChanged }: { taskId: string; title: string; /** The files on the ticket now. */ deliverables: { id: string; title: string }[]; /** Saving the draft is the next thing to do on this ticket. */ next: boolean; draft: TaskDraft | null; /** What changed for the client since the request, and on its own note. */ changes: ChangedSince[]; corrected: Correction[]; open: boolean; userFirst: string; tz: string; /** Told each time the draft and its file part or meet again. */ onFile: (file: DraftFile) => void; onSaved: () => void | Promise<void>; onChanged: () => void | Promise<void> }) {
  const [text, setText] = useState("");
  const textRef = useRef(text);
  textRef.current = text;
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [flashed, flash] = useFlash();
  const dirty = useRef(false);
  /** The VA has typed in the box since the page opened. */
  const typed = useRef(false);
  // Writing again is asked for in two steps: open the row, then confirm on a button that says what it replaces.
  const [rewrite, setRewrite] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed" | "local">("idle");
  /** The save was refused because the VA no longer serves this User. */
  const [notYours, setNotYours] = useState(false);
  const [problem, setProblem] = useState<{ at: "save" | "redraft"; message: string } | null>(null);
  // The text that Write again replaced, so it can be brought back.
  const [replaced, setReplaced] = useState<string | null>(null);
  // Writing again did not work just now. Said once, under the button, not on every later visit.
  const [rewriteFailed, setRewriteFailed] = useState(false);
  // The file made from this draft that is not sent yet, and the words in it. Null words: not known here, only that the draft has changed since.
  const [file, setFile] = useState<{ id: string; text: string | null; seen: boolean } | null>(null);
  // Null until the VA names the file. Until then the name follows the draft.
  const [fileName, setFileName] = useState<string | null>(null);
  const pending = useRef<{ taskId: string; body: string } | null>(null);
  const timer = useRef<number | null>(null);
  const saving = useRef(false);
  /** The new draft that was asked for and has not come yet: the words it takes the place of, and the draft they belong to. */
  const awaited = useRef<{ stamp: string | null; body: string | null } | null>(null);
  /** The panel is on the screen. */
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const box = useRef<HTMLDivElement>(null);
  const hasBody = !!draft?.body;
  // No draft could be written and the box started empty. This holds while the VA writes it by hand,
  // so the note above the box and the size of the box do not change under the typing.
  const startedEmpty = useRef(false);
  if (draft?.status === "failed" && !hasBody) startedEmpty.current = true;
  else if (draft?.status !== "failed") startedEmpty.current = false;
  // The service turns everything down until an admin acts, so trying again on the next ticket is lost time.
  const adminOnly = draft?.error && draft.error !== DRAFT_FAILED ? `${draft.error} You can write it yourself.` : null;
  const byHand = draft?.status === "failed" && startedEmpty.current;
  // A draft that could not be written again still holds the earlier text, and that text stays on screen.
  // When no draft could be written at all, the VA can still write the text by hand.
  const editable = draft?.status === "ready" || draft?.status === "failed";
  const stamp = editable ? draft.updated_at : null;
  const stampRef = useRef(stamp);
  stampRef.current = stamp;
  // The server keeps the text whenever there is a draft to keep it on, written or not.
  const serverSaves = editable;
  const serverSavesRef = useRef(serverSaves);
  serverSavesRef.current = serverSaves;
  // The state of the draft that the box was filled from or saved to last. The server refuses to write over a later one of somebody else.
  const version = editable ? draft.edited_at ?? draft.updated_at : null;
  const base = useRef<string | null>(null);
  // Somebody else changed the draft under words typed here. Nothing is saved until the VA has chosen.
  const [theirs, setTheirs] = useState<{ by: string; body: string; version: string } | null>(null);
  /** Whose newer text the VA just chose to write over. That person can have saved once more meanwhile. */
  const over = useRef<string | null>(null);
  const [again, setAgain] = useState(false);
  const theirsChanged = `${theirs?.by} changed this draft${again ? " again" : ""}.`;
  const asking = useRef(false);
  function ask(changed: { by: string; body: string; version: string }) {
    asking.current = true;
    setTheirs(changed);
    setAgain(over.current === changed.by);
    setSaveState("idle");
    if (textRef.current.trim() && stampRef.current) keep(taskId, { stamp: stampRef.current, body: textRef.current, base: base.current });
  }
  /** The box takes this text, which is what the draft says now. */
  function take(body: string, at: string, edited = true) {
    asking.current = false;
    over.current = null;
    setTheirs(null);
    base.current = at;
    typed.current = false;
    dirty.current = edited;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    keep(taskId, null);
    setText(body);
    setSaveState("idle");
  }

  /** The warning that the request changed is on the screen. */
  const warned = useRef(false);
  warned.current = !!draft?.request_changed;
  // Edits go to the server about a second after typing stops, and right away when leaving.
  // One save runs at a time, so an older one can never land on top of a newer one.
  const flush = useRef(async () => {});
  flush.current = async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (saving.current || asking.current) return;
    while (pending.current) {
      const job = pending.current;
      if (!serverSavesRef.current) {
        setSaveState("local");
        return;
      }
      pending.current = null;
      saving.current = true;
      setSaveState("saving");
      try {
        const answer = await rpc<DraftSaved>("saveDraftText", { task_id: job.taskId, body: job.body, base: base.current, ...(warned.current ? { seen_change: true } : {}) });
        if (!answer.ok) {
          // The same words from two people are no question.
          if (answer.changed.body === textRef.current) take(answer.changed.body, answer.changed.version);
          else {
            pending.current ??= job;
            ask(answer.changed);
          }
          void onChanged();
          return;
        }
        base.current = answer.version;
        over.current = null;
        // These words were written with the change on the screen, so the warning goes.
        if (warned.current) void onChanged();
        const now = answer.saved_file;
        if (now && !now.newer_draft && job.body.trim()) setFile((f) => (f?.id === now.id && f.text === null ? { ...f, text: job.body } : f));
        if (!awaited.current && readKept(job.taskId)?.body === job.body) keep(job.taskId, null);
        setNotYours(false);
        if (!pending.current) setSaveState("saved");
      } catch (err) {
        setNotYours(userGone((err as Error).message));
        // Nothing is dropped: the text stays in the box and in this browser, and the save is tried again.
        if (!pending.current) pending.current = job;
        setSaveState("failed");
        timer.current = window.setTimeout(() => void flush.current(), 8000);
        return;
      } finally {
        saving.current = false;
      }
    }
  };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!pending.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void flush.current();
    };
  }, [taskId]);

  // Load a new draft into the editor, but never over text the VA is changing.
  useEffect(() => {
    if (!editable || !draft || !version) return;
    const body = draft.body ?? "";
    const other = draft.changed_by ? { by: draft.changed_by, body, version } : null;
    if (base.current !== null) {
      // Asked for here, in another tab, or before the VA left this ticket and came back.
      const stored = readKept(taskId);
      const asked = awaited.current ?? (stored?.sent ? stored : null);
      if (asked && asked.stamp !== draft.updated_at && Date.parse(version) > Date.parse(base.current)) {
        awaited.current = null;
        if (draft.status === "ready" && !(other && typed.current)) {
          // The new draft came without its answer. It takes the place of the words here, as it does with one.
          take(body, version, !!draft.edited_at);
          setProblem(null);
          setInstructions("");
          setRewrite(false);
          const back = asked.body ? asked : stored?.sent ? stored : null;
          if (back?.body && back.body !== body) {
            setReplaced(back.body);
            if (back.stamp) keep(taskId, { stamp: back.stamp, body: back.body, sent: true });
          }
          return;
        }
        // It could not be written, so the words were never replaced.
        if (stored?.sent && stored.body === body) keep(taskId, null);
      }
      const kept = readKept(taskId);
      if (Date.parse(version) > Date.parse(base.current)) {
        // Newer than what stands here. A box nobody typed in takes it, and so does one that says the same.
        if ((!typed.current && !pending.current && !saving.current) || textRef.current === body) return take(body, version, !!draft.edited_at);
        if (other) return ask(other);
        base.current = version;
        if (asking.current) {
          // Answered in another tab.
          asking.current = false;
          setTheirs(null);
          void flush.current();
        }
      }
      // Writing again failed, or the VA changed it in another tab: the text here is still the VA's own, and the kept copy follows.
      if (kept && !kept.sent) keep(taskId, { stamp: draft.updated_at, body: textRef.current, base: base.current });
      return;
    }
    base.current = version;
    const kept = readKept(taskId);
    // The new draft has not come yet, or never will. The words are the ones that stand here.
    const early = !!kept?.sent && kept.stamp === draft.updated_at;
    if (kept && !early && other && kept.stamp === draft.updated_at && kept.body !== body && !(kept.base && Date.parse(kept.base) >= Date.parse(version))) {
      // Typed earlier and never saved, and somebody else changed the draft since.
      setText(kept.body);
      textRef.current = kept.body;
      dirty.current = true;
      typed.current = true;
      base.current = kept.base ?? draft.updated_at;
      pending.current = { taskId, body: kept.body };
      return ask(other);
    }
    if (kept && !early && kept.stamp === draft.updated_at && kept.body !== (draft.body ?? "")) {
      // Typed earlier and never reached the server. It comes back as it was left, and is saved now.
      setText(kept.body);
      dirty.current = true;
      pending.current = { taskId, body: kept.body };
      void flush.current();
      return;
    }
    // Typed against an earlier draft and never saved, and the draft was written again since. It is offered back, not dropped.
    if (kept && kept.stamp !== draft.updated_at && kept.body.trim() && kept.body !== (draft.body ?? "")) setReplaced(kept.body);
    else if (kept && !early) keep(taskId, null);
    setText(draft.body ?? "");
    // Edits saved earlier, even in another visit, count as the VA's work: writing again must say so first.
    if (draft.edited_at) dirty.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, stamp, version]);

  const [began, setBegan] = useState<FirstNotes & { of: string }>({ notes: [], all: false, of: "" });
  const editedAt = draft?.edited_at ?? null;
  useEffect(() => {
    if (!draft || draft.status !== "ready") return;
    const known = firstNotes(taskId, draft);
    const of = `${taskId} ${stamp}`;
    // What this visit saw first stands, also in a browser that keeps nothing.
    setBegan((b) => (b.of === of ? b : { ...known, of }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, stamp, editedAt]);

  // The server knows which file was made from this draft, also after a reload or in another browser.
  const savedId = draft?.saved_file?.id;
  const savedText = draft?.saved_file && !draft.saved_file.newer_draft && draft.body?.trim() ? draft.body : null;
  useEffect(() => {
    if (savedId) setFile((f) => ({ id: savedId, text: savedText ?? (f?.id === savedId ? f.text : null), seen: true }));
  }, [savedId, savedText]);

  // While the draft is being written, look again every few seconds.
  const working = draft?.status === "working";
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => changed.current(), 4000);
    return () => window.clearInterval(id);
  }, [working]);

  const onTicket = file ? deliverables.find((d) => d.id === file.id) : undefined;
  const sameAsSaved = !!file && file.text?.trim() === text.trim() && (!file.seen || !!onTicket);
  const stale = open && onTicket && text.trim() && !sameAsSaved ? onTicket.id : null;
  const notSaved = problem?.at === "save" ? problem.message : null;
  // The words of the User come first, whoever wrote the older ones into the draft.
  const away = (draft?.corrected_away ?? []).map((c) => ({ ...c, found: stillThere(text, [c])[0]?.is ?? null }));
  const old = away.filter((c) => c.found);
  /** The other notes that changed after the draft was written, whether or not it names them. */
  const others = draft?.changed ?? [];
  // He or she where nobody said it. The line keeps its words while it folds away.
  const guessed = (draft?.guessed ?? []).filter((w) => markedIn(text, [w]).some((p) => p.guess));
  const guessedLine = useRef("");
  if (guessed.length) guessedLine.current = nobodySaid(guessed);
  // A weekday beside a date that is another weekday. The calendar settles it, whoever wrote it.
  const dayLines = wrongWeekdays(text, new Date().toISOString().slice(0, 10)).map((d) => `${d.said}. ${d.is}.`).join("\n");
  const [dayShown, setDayShown] = useState("");
  // A line leaves at once: only what the text still says is shown.
  const days = useMemo(() => dayShown.split("\n").filter((l) => l && dayLines.split("\n").includes(l)), [dayShown, dayLines]);
  // A new line waits for a pause in the typing: "January 1" on the way to "January 11" says nothing. Each key starts the wait again.
  useEffect(() => {
    const has = dayShown.split("\n");
    const fresh = typed.current && dayLines.split("\n").some((l) => l && !has.includes(l));
    const id = window.setTimeout(() => setDayShown(dayLines), fresh ? 700 : 0);
    return () => window.clearTimeout(id);
  }, [text, dayLines, dayShown]);
  const outdated = !!draft?.request_changed;
  const oldLine = (c: (typeof away)[number]) => `The draft says ${c.found ?? c.was}. ${c.moved ? `${c.moved} moved it to ${c.now}` : c.newer ? `The notes now say ${c.now ?? "another day"}` : `${userFirst} ${c.now ? `corrected it to ${c.now}` : "took it out"}`}.`;
  const oldLines = old.map(oldLine).join("\n");
  const saveRef = useRef<(quiet: boolean) => Promise<void>>(async () => {});
  const tell = useRef(onFile);
  useEffect(() => {
    tell.current = onFile;
  });
  useEffect(() => {
    tell.current({ stale, outdated, old: oldLines ? oldLines.split("\n") : [], days, problem: notSaved, update: () => saveRef.current(true) });
  }, [stale, outdated, oldLines, days, notSaved]);
  useEffect(() => () => tell.current({ stale: null, outdated: false, old: [], days: [], problem: null, update: async () => {} }), []);

  const writing = working || busy === "redraft";
  // As high as the whole text: an email that is cut between two lines looks complete, and the name under it is missed.
  useGrow(box, text, Infinity, open && (editable || writing));
  if (!open) return null;
  // Each line leaves once the VA has filled in what it speaks of. One that asks for an amount or a day that has changed since is not shown.
  const gaps = [...new Set((draft?.gaps ?? []).map(toConfirm))].flatMap((line) => {
    const parts = gapNow(line, draft?.corrected_away?.filter((c) => typeof c.was !== "string" || c.was.length > 4), changes, corrected);
    return parts ? [{ line, parts }] : [];
  });
  const toCheck = openGaps(gaps.map((g) => g.line), text, began);

  function edit(next: string) {
    dirty.current = true;
    typed.current = true;
    // The VA goes on with these words. A draft that still comes does not take their place.
    awaited.current = null;
    setText(next);
    setProblem(null);
    pending.current = { taskId, body: next };
    if (stampRef.current) keep(taskId, { stamp: stampRef.current, body: next, base: base.current });
    setSaveState("idle");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush.current(), 1200);
  }

  async function redraft() {
    setProblem(null);
    const mine = dirty.current && text.trim() ? text : null;
    setBusy("redraft");
    try {
      // What was typed reaches the server first, so the server never holds the older of two copies.
      await flush.current();
      if (asking.current) return;
      awaited.current = { stamp: stampRef.current, body: mine };
      // Kept on the device as well: the answer can be lost, or the page left before it comes. Words that did not reach the server are kept there already.
      if (mine && stampRef.current && !pending.current && !saving.current) keep(taskId, { stamp: stampRef.current, body: mine, base: base.current, sent: true });
      const next = await rpc<TaskDraft | null>("redraftTask", { task_id: taskId, instructions, base: base.current });
      // Whoever comes back to this ticket is offered the kept words.
      if (!here.current) return void (await onChanged());
      awaited.current = null;
      if (next?.status !== "ready" && mine && readKept(taskId)?.sent) keep(taskId, null);
      setRewriteFailed(next?.status === "failed");
      if (next?.status === "ready") {
        // The new draft takes the place of what was in the box. The earlier words can be brought back.
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = null;
        pending.current = null;
        dirty.current = false;
        typed.current = false;
        base.current = next.updated_at;
        if (mine || replaced === null) keep(taskId, null);
        setText(next.body ?? "");
        // Written again without a word of the VA in between: the words from before are still the ones to bring back.
        setReplaced(mine ?? replaced);
        setInstructions("");
        setRewrite(false);
        setSaveState("idle");
      }
      // When it could not be written, the box still holds the VA's own text and the reason shows above it.
      await onChanged();
    } catch (err) {
      setProblem({ at: "redraft", message: (err as Error).message });
      const { status = 0 } = err as { status?: number };
      if (status >= 400 && status < 500) {
        // Turned down, so nothing was replaced.
        awaited.current = null;
        if (here.current && mine && readKept(taskId)?.sent) keep(taskId, null);
      }
      // Only the answer may be lost: then the server holds another text by now, or soon.
      else setSaveState((now) => (now === "saved" ? "idle" : now));
      // Somebody else changed it a moment ago: the box shows their words.
      if (status === 409 || status === 0 || status >= 500) void onChanged();
    } finally {
      setBusy(null);
    }
  }

  function takeTheirs() {
    if (!theirs) return;
    if (text.trim()) setReplaced(text);
    take(theirs.body, theirs.version);
  }

  function keepMine() {
    if (!theirs) return;
    base.current = theirs.version;
    over.current = theirs.by;
    asking.current = false;
    setTheirs(null);
    pending.current = { taskId, body: text };
    void flush.current();
  }

  function bringBack() {
    if (replaced === null) return;
    const back = replaced;
    setReplaced(null);
    edit(back);
    void flush.current();
  }

  // A file the VA named keeps its name. One that was named after the draft goes on following it.
  const follows = !onTicket || (!!file?.text && asFileName(nameFrom(file.text, title)) === onTicket.title);
  const shownName = fileName ?? (onTicket && !follows ? onTicket.title : nameFrom(text, title));
  const name = shownName.trim() || workName(title);

  /** Saves the draft to its file. `quiet` leaves the hand where it is, for a button outside this panel. */
  async function save(quiet = false): Promise<void> {
    const fail = (message: string) => setProblem({ at: "save", message });
    setProblem(null);
    if (theirs) return fail(theirsChanged);
    if (!text.trim()) return fail("The draft is empty.");
    const notes = openNotes(text);
    if (notes.length) {
      // Take the VA to the first thing still to fill in.
      const area = box.current?.querySelector("textarea");
      if (!quiet) {
        area?.focus();
        area?.setSelectionRange(notes[0][0], notes[0][1]);
        if (area) showGap(area, notes[0][1]);
      }
      return fail(notes.length === 1 ? "Fill in the blank in brackets first." : `Fill in the ${notes.length} blanks in brackets first.`);
    }
    setBusy("save");
    try {
      await flush.current();
      if (asking.current) return;
      // The file made from this draft was removed a moment ago. It goes first, or the removal would take the new words with it.
      await commitHeld("file:");
      const saved = await rpc<FileRow>("saveTextDeliverable", { task_id: taskId, text, name });
      setFile({ id: saved.id, text, seen: false });
      flash("save");
      await onSaved();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  saveRef.current = save;
  // Once the saved file is gone from the ticket, the same words can be saved again.
  if (file && !file.seen && onTicket) setFile({ ...file, seen: true });

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className={heading}>First draft</h3>
        {editable || writing ? <span className="text-xs text-ink-3">{userFirst} cannot see this.</span> : null}
      </div>

      {writing && !text.trim() ? (
        // Same height as the finished draft, so nothing below it jumps when it arrives.
        <div className="mt-2 flex min-h-[290px] items-start gap-2 rounded-md border border-dashed border-line-strong px-3 py-2.5 text-[13px] text-ink-3" role="status">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden />
          Writing the draft. About half a minute.
        </div>
      ) : null}
      {!writing && byHand && !rewriteFailed ? (
        // Grey once the VA writes it by hand: it keeps its line, so the box does not move under the typing.
        <p role="alert" className={cx("mt-2 text-[13px]", text.trim() ? "text-ink-3" : "text-bad")}>
          {adminOnly ?? DRAFT_FAILED}
        </p>
      ) : null}

      {!writing && outdated && text.trim() ? <p className="mt-2 text-[13px] font-medium text-warn">The request changed after this draft was written.</p> : null}

      {editable || (writing && text.trim()) ? (
        <div ref={box}>
          {/* Above the box, where it is seen: the lower edge is often under the bar with Deliver. */}
          <Fold open={!writing && !!theirs}>
            <div className="pt-2">
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-warn-soft px-3 py-2">
                <p className="min-w-0 flex-1 basis-40 text-[13px] font-medium text-ink">{theirsChanged}</p>
                <Button size="sm" onClick={takeTheirs}>
                  Use {theirs?.by}&apos;s text
                </Button>
                <Button size="sm" onClick={keepMine}>
                  Keep mine
                </Button>
              </div>
            </div>
          </Fold>
          {/* While a new draft is being written the current text stays in view, and cannot be typed into. */}
          <Textarea className={cx("mt-2 font-[450]", writing && "opacity-60")} rows={byHand ? 6 : 12} aria-label="First draft" readOnly={writing} value={text} onChange={(e) => edit(e.target.value)} onBlur={() => void flush.current()} />
          <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 text-xs text-ink-3" aria-live="polite">
            {writing ? (
              <span className="flex items-center gap-1.5" role="status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Writing the draft. About half a minute.
              </span>
            ) : null}
            {!writing && saveState === "saving" ? <span>Saving</span> : null}
            {!writing && saveState === "saved" ? <span>Saved</span> : null}
            {!writing && (saveState === "failed" || saveState === "local") ? (
              notYours ? <span className="text-bad">You no longer work with {userFirst}, so this was not saved.</span> :
              <span className="text-bad">
                Not saved.{" "}
                <button className="font-medium underline" onClick={() => void flush.current()}>
                  Try again
                </button>
              </span>
            ) : null}
            {!writing && replaced !== null ? (
              <span>
                Your text was replaced.{" "}
                <button className="font-medium text-accent hover:underline" onClick={bringBack}>
                  Restore my text
                </button>
              </span>
            ) : null}
            {!writing && !theirs && saveState === "idle" && draft?.changed_by && version && !typed.current ? (
              <span className="tabular-nums">{`Last changed by ${draft.changed_by} ${inSentence(dateTime(version, tz)).replace(/, (?=\d+:)/, " at ")}.`}</span>
            ) : null}
          </div>
          {!writing && (draft?.status === "ready" || old.length + days.length + guessed.length + others.length > 0) ? (
            <Fold open={old.length + days.length + guessed.length + others.length + toCheck.length > 0}>
              <div className="pt-2">
                <div className="rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-ink-2">
                  <div className="mb-1 font-medium text-ink">Check before you deliver</div>
                  <ul>
                    {away.map((c) => (
                      <Fold as="li" key={`${c.was} ${c.now}`} open={!!c.found}>
                        <div className={cx(point, "font-medium text-ink")}>{oldLine(c)}</div>
                      </Fold>
                    ))}
                    {days.map((d) => (
                      <li key={d} className={cx(point, "font-medium text-ink")}>{`The draft says ${d}`}</li>
                    ))}
                    {others.map((c) => (
                      <li key={`${c.at} ${c.statement}`} className={cx(point, "text-ink")}>
                        Changed since this draft: {c.statement}
                        {c.by_user || !c.checked ? <span className="ml-1.5 whitespace-nowrap text-xs text-ink-3">{c.answered ? `From ${userFirst}'s answer` : c.by_user ? `Corrected by ${userFirst}` : "Not checked yet"}</span> : null}
                      </li>
                    ))}
                    {draft?.guessed?.length ? (
                      <Fold as="li" open={guessed.length > 0}>
                        <div className={point}>{guessedLine.current}</div>
                      </Fold>
                    ) : null}
                    {gaps.map((g) => (
                      <Fold as="li" key={g.line} open={toCheck.includes(g.line)}>
                        <div className={point}>
                          <RowTitle title={g.line} parts={g.parts} />
                        </div>
                      </Fold>
                    ))}
                  </ul>
                </div>
              </div>
            </Fold>
          ) : null}
        </div>
      ) : null}

      {!writing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {rewrite || !draft ? (
            <>
              <Input
                className={cx(rowH, "min-w-0 flex-1 basis-56")}
                aria-label="What should change"
                placeholder={draft ? "What should change? For example: shorter" : "Anything to keep in mind? For example: as a text message"}
                value={instructions}
                maxLength={400}
                autoFocus={rewrite}
                onChange={(e) => setInstructions(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !composing(e)) void redraft();
                  if (e.key === "Escape" && !composing(e) && draft) {
                    e.stopPropagation();
                    setRewrite(false);
                  }
                }}
              />
              <Button className={rowH} icon={<RefreshCw className="h-3.5 w-3.5" />} disabled={!!theirs} onClick={redraft}>
                {!draft ? "Write a draft" : dirty.current && text.trim() ? "Replace my text" : "Rewrite draft"}
              </Button>
              {draft ? (
                <Button className={rowH} variant="ghost" onClick={() => setRewrite(false)}>
                  Cancel
                </Button>
              ) : null}
            </>
          ) : (
            <Button className={rowH} icon={<RefreshCw className="h-3.5 w-3.5" />} disabled={!!theirs} onClick={() => setRewrite(true)}>
              Rewrite draft
            </Button>
          )}
          {editable && !rewrite ? (
            <div className="ml-auto flex min-w-0 flex-1 basis-80 flex-wrap items-center justify-end gap-2">
              <div className="flex min-w-0 flex-1 basis-60 items-center justify-end gap-2">
                <label htmlFor={`file-name-${taskId}`} className="shrink-0 text-[13px] text-ink-2">
                  File name
                </label>
                <Input id={`file-name-${taskId}`} className={cx(rowH, "min-w-0 flex-1 xl:max-w-80")} maxLength={100} value={shownName} disabled={sameAsSaved} onChange={(e) => setFileName(e.target.value)} />
              </div>
              <Button className={cx(rowH, "shrink-0")} variant={next ? "primary" : "outline"} busy={busy === "save"} disabled={sameAsSaved || !!theirs} onClick={() => void save()}>
                <Swap a={stale ? "Update file" : "Save as finished work"} b="Saved as finished work" second={(flashed === "save" && !stale) || sameAsSaved} />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {/* Under the button that was pressed: writing again did not work, and nothing was replaced. */}
      {!writing && !problem && rewriteFailed && draft?.status === "failed" ? (
        <p role="alert" className="mt-2 text-[13px] text-bad">
          {adminOnly ?? "The draft could not be written. Try again."}
        </p>
      ) : null}
      {problem && !writing ? (
        <p role="alert" className="mt-2 text-[13px] text-bad">
          {problem.message}
        </p>
      ) : null}
    </div>
  );
}
