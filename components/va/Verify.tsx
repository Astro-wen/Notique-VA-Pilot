"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CircleHelp, Flag, Loader2, MessageSquare, Pencil, Plus, Quote, RotateCcw, Search, Timer, Trash2, X } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { CLEAR_FROM, checksFor, isRecorded } from "@/lib/checks";
import { namesOldAmount, changedFrom } from "@/lib/client/figures";
import { markedIn, nobodySaid, quoted } from "@/lib/client/guessed";
import { inNoNote, staleIn, stillSays } from "@/lib/client/summary";
import { attends } from "@/lib/server/daykind";
import { NOT_FINISHED } from "@/lib/server/log";
import { SOURCE_LABEL, clock, dateTime, dayName, followUpText, inSentence, noteDay, remaining, toLocalInput } from "@/lib/client/format";
import { foundIn } from "@/lib/client/found";
import { SECTIONS, SECTION_TAGS, TASK_SECTIONS, TASK_CATEGORIES, type CheckKey, type EventChecks, type EventDetail, type EventSource, type Evidence, type Fact, type OpenItem, type Section, type SuggestedTask, type Verdict } from "@/lib/types";
import { Badge, Button, ErrorNote, Field, Fold, IconButton, Input, Kbd, Modal, Select, Spinner, Textarea, composing, cx, isTyping, motionMs, useBackGuard, useToast } from "../ui";
import { useSession } from "../Session";
import { inUsersWords } from "../criterion";
import { AnswerButton, useAnswers } from "./LeadAnswer";
import type { VaNav } from "./Console";
import { commitHeld, guardLeaving, useHeld } from "./live";
import { byArrow } from "../wayBack";
import { WrongClientDialog } from "../WrongClient";
import { dropEdit, dropForm, keepEdit, keepForm, readEdit, readForm } from "./unsavedEdit";
import { stand } from "../focus";
import { UndoLine, useUndoClocks } from "../UndoLine";
import { conversationHandled } from "./Queue";
import { dayMissing, daysNamed, guessedInSummary, guessedOnNote, isCarried, movedDay, otherDays, passingIn, quotesFor, settlesAfter, shownOf, submittedLine, summaryIsOlder, tickedRows, titleFrom, whyClosely, writeTheDay, type NoteContext } from "./words";

const CHECKS: { key: CheckKey; label: string }[] = [
  { key: "consent", label: "Everyone agreed to be recorded" },
  { key: "pii", label: "No bank, card or SSN numbers" },
  { key: "fair_housing", label: "Everything here was said" },
  { key: "type_match", label: "This is the right client" },
];

/** A typed note has no speakers. What it reads as one is a word before a colon, or this stand in. */
const isTyped = (source: EventSource) => source === "note" || source === "crm";
const NOBODY = "Note";

const firstName = (name: string) => name.split(" ")[0];

/** What a decided note says in the place where its buttons were. */
function Decided({ verdict, children }: { verdict: Verdict; children: React.ReactNode }) {
  const Icon = verdict === "declined" ? X : verdict === "insufficient" ? CircleHelp : Check;
  return (
    <span role="status" className={cx("mr-1 inline-flex min-h-8 items-center gap-1.5 text-[13px] font-semibold", verdict === "declined" ? "text-bad" : verdict === "insufficient" ? "text-warn" : "text-ok")}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

/** The key that does the same as a button. Left out where the row of buttons has no room, so a note keeps its height when it takes the focus. */
function Key({ children }: { children: string }) {
  return (
    <span className="hidden xl:inline-flex">
      <Kbd>{children}</Kbd>
    </span>
  );
}

/** The wording may be wrong, so it is fixed before it is approved. */
const isUnsure = (f: Fact) => f.origin === "ai" && f.confidence !== null && f.confidence < 0.6;

/** The words on screen are not the ones first prepared: the User or a VA has changed them. */
const isReworded = (f: Fact) => f.origin === "ai" && !!f.ai_statement && f.ai_statement !== f.statement;

/** The User said that the note, as it reads now, is not true. */
const saidNotTrue = (f: Fact) => f.not_true === f.statement;

/** The User corrected the note, its wording or only its day, and no VA has decided on it since. A plain yes from the User is no correction. */
const isCorrectedBy = (f: Fact, userId: string) => f.verified_by === userId && !saidNotTrue(f) && (isReworded(f) || f.verdict === "edited" || f.verdict === "pending");

/** What the buttons do to an open question, and to any other note. */
const wordsFor = (section: Section) =>
  section === "questions" ? { approve: "Still open", decline: "Already answered", edit: "Edit and keep open", save: "Save" } : { approve: "Approve", decline: "Decline", edit: "Edit and approve", save: "Save and approve" };

/** The User asked the assistant for this. It is no promise to the client. */
const isRequest = (f: Fact) => f.section === "next_steps" && f.tag === "Request";

/** The User promised or asked for something and the note names no day for it, so its ticket would have none either. */
const lacksDay = (f: Fact) => f.section === "next_steps" && (f.tag === "User" || isRequest(f)) && !f.follow_up_date && !f.follow_up_condition && ["pending", "approved", "edited"].includes(f.verdict);

/** He or she in a note as it was prepared, though the conversation says neither, until the note is decided. Words the User or a VA wrote are their own. */
const guessedOn = (f: Fact, context: NoteContext): { note: string[]; ticket: string[] } => ({
  note: f.origin === "ai" && f.verdict === "pending" ? guessedOnNote(f, context).filter((w) => guessedOnNote(f, context, f.ai_statement ?? f.statement).includes(w)) : [],
  ticket: f.origin === "ai" && f.verdict === "pending" && f.suggested_task && TASK_SECTIONS.includes(f.section) ? guessedOnNote(f, context, `${f.suggested_task.title}\n${f.suggested_task.description}`) : [],
});

/** What Verify says about a marked word of a ticket, beside it. */
const onlyOnTicket = (words: string[]) => `Check ${quoted(words, "or")} on the ticket. Nobody said ${words.length > 1 ? "them" : "it"}.`;
const inNone = (figure: string) => `The summary says ${figure}, but no note does. Fix the summary.`;

/** A text with these words marked. */
const Marked = ({ text, words }: { text: string; words: string[] }) => markedIn(text, words).map((p, i) => (p.guess ? <mark key={i} className="rounded-sm bg-warn-soft text-warn">{p.text}</mark> : p.text));

/** The notes one press of the bulk button approves: undecided, prepared from the transcript, and clear. A promise with no day, or with a choice of days, is no part of it, or nobody would set the day. Nor is a note its quotes do not carry, one that guesses he or she, or one that still says what another note changed. */
const isConfident = (f: Fact, facts: Fact[], context: NoteContext, said: string) => f.verdict === "pending" && f.origin === "ai" && f.confidence !== null && f.confidence >= CLEAR_FROM && !lacksDay(f) && otherDays(f, said).length === 0 && isCarried(f, context) && !Object.values(guessedOn(f, context)).flat().length && !stillSays(f, facts, said);

/** The User promised or asked for something by a day, and no ticket comes from it. What a client promised is not the VA's work. */
const lacksTicket = (f: Fact, userFirst: string) => f.section === "next_steps" && !f.suggested_task && (isRequest(f) || (!attends(f.statement) && !!f.follow_up_date && (f.tag === "User" || (!!f.subject && firstName(f.subject) === userFirst)))) && ["pending", "approved", "edited"].includes(f.verdict);

/** What a decision was made on: the server refuses it when the User has corrected the note since. */
interface Seen {
  from_statement: string;
  from_follow_up_date: string | null;
}
const seenOf = (f: Fact): Seen => ({ from_statement: f.statement, from_follow_up_date: f.follow_up_date ?? null });

/** What is kept of a note that was not added yet, and of a summary that was not saved. */
interface KeptNote {
  note: { id: string; section: Section; statement: string };
  lines: string[];
}
interface KeptSummary {
  text: string;
  from: string;
}

/** Said when somebody else changed the day of a note while it was being edited. */
const dayNow = (day: string | null) => (day ? `The follow-up is now ${dayName(day)}.` : "The follow-up date was removed.");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const calm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Draft {
  section: Section;
  tag: string;
  subject: string;
  statement: string;
  follow_up_date: string;
  follow_up_condition: string;
  withTask: boolean;
  task: SuggestedTask;
}

/** The label of a note. One on a criterion was given to the words before the User's own. */
const labelOf = (f: Fact) => (f.section === "needs" && inUsersWords(f) ? null : f.tag);

function toDraft(f: Fact): Draft {
  return {
    section: f.section,
    tag: labelOf(f) ?? "",
    subject: f.subject ?? "",
    statement: f.statement,
    follow_up_date: f.follow_up_date ?? "",
    follow_up_condition: f.follow_up_condition ?? "",
    withTask: !!f.suggested_task,
    task: f.suggested_task ?? { title: "", description: "", category: "Research", est_minutes: null },
  };
}

/** Whether the edit form opens with all its fields: this draft has something in them. */
const fillsMore = (d: Draft) => !!d.follow_up_date || !!d.follow_up_condition || (d.withTask && TASK_SECTIONS.includes(d.section));

/** Said in the submit box while a tick or untick under earlier notes has not reached the server. */
const TICKS_NOT_SAVED = "What you ticked under earlier notes was not saved. Submit again.";

/** Said on a note whose edit was not saved while another one is open. */
const WORDS_WAIT = "Press Edit to get your words back.";

/** What the server says to a day it cannot keep. In the edit form it stands under the field. */
const NO_DATE = "Choose a day.";

/** One quote under a note: the sentences that carry the note, or else the passage. The rest of a long one is a press away. */
function QuoteLine({ ev, note, context, speaker, onJump }: { ev: Evidence; note: string; context: NoteContext; speaker: string | null; onJump: () => void }) {
  const [whole, setWhole] = useState(false);
  const shown = useMemo(() => shownOf(ev.quote, note, context), [ev.quote, note, context]);
  return (
    <div className="-mx-2.5 text-[13px] text-ink-2">
      <button onClick={onJump} className="row-press flex w-full gap-2 rounded-lg px-2.5 py-1 text-left" title="Show in transcript">
        <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
        <span className="min-w-0">
          {speaker ? <span className="font-medium text-ink">{speaker}</span> : null}
          {ev.start_ms !== null ? <span className="ml-1.5 font-mono text-xs text-ink-3">{clock(ev.start_ms)}</span> : null}
          <span className="block">{whole ? ev.quote : shown}</span>
        </span>
      </button>
      {shown !== ev.quote ? (
        <button className="mb-1.5 ml-[1.875rem] rounded font-medium text-accent hover:underline pointer-coarse:min-h-11" aria-expanded={whole} onClick={() => setWhole((w) => !w)}>
          {whole ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

/** The quotes under a note. They fold away once the note is decided and out of the hand, and open again when it is taken up. */
function Quotes({ open, children }: { open: boolean; children: React.ReactNode }) {
  // Nothing moves while the page opens.
  const [moves, setMoves] = useState(false);
  useEffect(() => setMoves(true), []);
  return (
    <Fold open={open} enter={moves}>
      <div className="pt-1.5">{children}</div>
    </Fold>
  );
}

/** The kinds of a note under Promises, in the words of its label. */
const promiseKind = (tag: string, first: string) => (tag === "Request" ? `${first} asked` : `${tag === "User" ? first : tag} promised`);
const OPEN_LABEL: Record<string, string> = { questions: "Open question", risks: "Risk", next_steps: "Promise" };
const SUBJECT_LABEL: Partial<Record<Section, string>> = { people: "Person", properties: "Property", next_steps: "Who promised" };

/**
 * Earlier open questions, concerns and next steps for this client. The VA ticks the ones this
 * conversation answers or makes no longer true; Submit retires them and withdraws their suggestions.
 */
function SettlesPanel({ items, settles, first: name, readOnly, problem, onChange }: { items: OpenItem[]; settles: string[]; first: string; readOnly: boolean; problem?: string; onChange: (id: string, on: boolean) => void }) {
  const picked = new Set(tickedRows(settles, items));
  const [open, setOpen] = useState(picked.size > 0 || items.some((i) => i.kept === "said"));
  // The AI's picks first, with what the User still needs, then by section. The order is set once, so nothing moves while the VA ticks.
  const [order] = useState(() => {
    const first = new Set([...settles, ...items.filter((i) => i.kept === "said").map((i) => i.id)]);
    const rank: Record<string, number> = { questions: 0, risks: 1, next_steps: 2 };
    return [...items].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || (rank[a.section] ?? 3) - (rank[b.section] ?? 3)).map((i) => i.id);
  });
  const sorted = [...items].sort((a, b) => (order.indexOf(a.id) + 1 || 999) - (order.indexOf(b.id) + 1 || 999));
  return (
    <section className="mt-5 rounded-xl border border-line bg-white">
      <button className={cx("row-press flex w-full items-center gap-2 px-4 py-3 text-left", open || problem ? "rounded-t-xl" : "rounded-xl")} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="flex-1 text-[13px] font-semibold">
          Did this settle or change anything earlier?
          {picked.size ? <span className="ml-1.5 font-normal tabular-nums text-ink-3">{picked.size} ticked</span> : null}
        </span>
        <span className="text-[13px] text-accent">{open ? "Hide" : "Show"}</span>
      </button>
      {problem ? (
        <p role="alert" className="border-t border-line px-4 py-2 text-[13px] text-bad">
          {problem}
        </p>
      ) : null}
      {open ? (
        <ul className="divide-y divide-line overflow-hidden rounded-b-xl border-t border-line">
          {sorted.map((it) => (
            <li key={it.id}>
              <label className={cx("flex items-start gap-3 px-4 py-2.5 text-[13px]", !readOnly && "row-press cursor-pointer")}>
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#177245]"
                  checked={picked.has(it.id)}
                  disabled={readOnly}
                  onChange={(e) => onChange(it.id, e.target.checked)}
                />
                <span className="min-w-0">
                  <span className={cx("block", picked.has(it.id) ? "text-ink-3 line-through" : "text-ink")}>{it.statement}</span>
                  <span className="block text-xs text-ink-3">
                    {OPEN_LABEL[it.section] ?? SECTIONS.find((s) => s.key === it.section)?.label}
                    {it.event_title ? `, from ${it.event_title}` : ""}
                  </span>
                  {it.kept === "said" ? <span className="block text-xs text-ink-2">{name} said this is still needed.</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function Verify({ nav, eventId }: { nav: VaNav; eventId: string }) {
  // A note the VA removed leaves one line with Undo in its place. It is deleted when the offer ends.
  const { hidden, hold, clock: undoClockOf, undo, waiting } = useHeld();
  const toast = useToast();
  const me = useSession().me?.profile;
  const myId = me?.id;
  const typist = myId ?? "";
  const myFirst = me ? firstName(me.name) : "";
  // Where the conversation was opened, and so where it goes back to. Console reads the same address.
  const params = useSearchParams();
  const from = params.get("from") === "today" ? "today" : params.get("from") === "ticket" ? "ticket" : params.get("from") === "qc" ? "qc" : null;
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const answers = useAnswers(detail);
  const [error, setError] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState<{ id: string; section: Section; statement: string } | null>(null);
  const [search, setSearch] = useState("");
  const [hot, setHot] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  // The open requests that Submit would cancel, by title. Null while they are looked up.
  const [cancels, setCancels] = useState<string[] | null>([]);
  const lookedUp = useRef(0);
  const [escalate, setEscalate] = useState<string | null>(null);
  const [misfiled, setMisfiled] = useState<"move" | "delete" | null>(null);
  // The notes the bulk button has just approved, while Undo for them is on offer.
  const [bulk, setBulk] = useState<{ ids: string[]; undoing: boolean } | null>(null);
  // The window that shows what the bulk button approves, and when it opened.
  const [listing, setListing] = useState(false);
  const listedAt = useRef(0);
  // Gives the notes that were approved.
  const bulkRun = useRef<Promise<string[]>>(Promise.resolve([]));
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [nudge, setNudge] = useState(false);
  // The edit form opens on the wording. Section, follow up and ticket wait behind one button.
  const [more, setMore] = useState(false);
  const moreByHand = useRef(false);
  // The edit form was opened to add a ticket, so the hand goes to its title.
  const toTicket = useRef(false);
  // A note that was just added, to bring into view once it is on the page.
  const reveal = useRef<string | null>(null);
  // What the User corrected a note to, by note. The server never goes back past these words, so neither does the screen.
  const corrected = useRef<Record<string, string>>({});
  // What went wrong, said where the hand was: on a note (by its id), or in the place named here.
  const [problems, setProblems] = useState<Record<string, string>>({});
  const say = useCallback((where: string, message: string | null) => {
    setProblems((p) => {
      if ((p[where] ?? null) === message) return p;
      const next = { ...p };
      if (message) next[where] = message;
      else delete next[where];
      return next;
    });
  }, []);
  // The hint at "Add note" goes with whatever is pressed next.
  const hinted = !!problems.lines;
  useEffect(() => {
    if (!hinted) return;
    const next = (e: Event) => {
      if ((e as KeyboardEvent).key === "Tab") return;
      // A box that is drawn again in the middle of its own click loses the tick, so there the hint goes right after it.
      if (e.type === "click" && (e.target as Element).closest("input, label")) window.setTimeout(() => say("lines", null));
      else say("lines", null);
    };
    window.addEventListener("click", next, true);
    window.addEventListener("keydown", next, true);
    return () => {
      window.removeEventListener("click", next, true);
      window.removeEventListener("keydown", next, true);
    };
  }, [hinted, say]);
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null);
  // The summary as it was when the edit began. The server refuses to write over another one.
  const summaryFrom = useRef("");
  // The summary was saved by hand on this visit, so it is newer than any correction.
  const [ownSummary, setOwnSummary] = useState(false);
  // The day being set on a promise that names none.
  const [day, setDay] = useState<{ id: string; value: string } | null>(null);
  // The question being written on a note the User is asked about.
  const [asking, setAsking] = useState<{ id: string; value: string; was: string } | null>(null);
  const askingOpen = !!asking && asking.value.trim() !== asking.was;
  const [elapsed, setElapsed] = useState(0);
  const unsent = useRef(0);
  const checksRef = useRef<EventChecks | null>(null);
  // The browser's own Back or a trackpad swipe must not drop an open edit either.
  useBackGuard(!!editId || summaryDraft !== null || !!adding || !!day?.value || askingOpen, () => openEdit());
  const checkQueue = useRef<Promise<unknown>>(Promise.resolve());
  const settleQueue = useRef<Promise<unknown>>(Promise.resolve());
  // The ticks under earlier notes that have not reached the server, by note. They stand on the screen and are sent again with the next one, and before Submit.
  const unsentTicks = useRef(new Map<string, { on: boolean; over?: string }>());
  const withTicks = (settles: string[]) => {
    const waiting = unsentTicks.current;
    return [...settles.filter((id) => !waiting.has(id)), ...Array.from(waiting).flatMap(([id, t]) => (t.on ? [id] : []))];
  };
  const lastInput = useRef<"key" | "mouse">("mouse");
  useEffect(() => {
    const onKey = () => (lastInput.current = "key");
    const onPointer = () => (lastInput.current = "mouse");
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  const saving = useRef<Record<string, Promise<boolean>>>({});
  // The wording and the day of each note as the server last gave them. A decision says what it was made on.
  const seen = useRef<Record<string, Seen>>({});
  // The same for the note being edited, as it was when the edit began.
  // day: the one the form was filled with. When the note has another one by the time the kept words come back, the note's counts.
  const editing = useRef<(Seen & { id: string; day: string | null }) | null>(null);
  // The decisions of this window whose answer never came. Each may have reached the server.
  const lost = useRef<Record<string, Verdict[]>>({});
  // What the VA was told a note says now, after a save that was refused. The next save is made on that.
  const told = useRef<Record<string, Seen>>({});
  // The note whose edit form is open, known to a save that fails after the VA has gone on to another note.
  const openEditId = useRef<string | null>(null);
  useEffect(() => {
    openEditId.current = editId;
  });
  // A decision moves the focus on to the next note. The click that made it must not bring the focus back.
  const movedOn = useRef(false);
  // When the mouse last decided a note, and the note that was last brought into view.
  const decidedAt = useRef(0);
  const broughtIn = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const jumpedAt = useRef(0);

  const quiet = !editId && summaryDraft === null && !adding && !day?.value && !askingOpen;

  /** Something is being typed and the VA tried to leave or submit: the open form says so itself. */
  function openEdit() {
    const form = document.querySelector<HTMLElement>("[data-editing]") ?? document.querySelector<HTMLElement>("[data-day]") ?? document.querySelector<HTMLElement>("[data-asking]");
    if (!form) return;
    say(form.dataset.editing ?? form.dataset.day ?? form.dataset.asking ?? "", "Save or cancel this first.");
    form.scrollIntoView({ block: "nearest" });
    form.querySelector<HTMLElement>("textarea, input")?.focus();
  }

  // The header around this page asks before it leads away.
  const askOpen = useRef<() => boolean>(() => false);
  useEffect(() => {
    askOpen.current = () => {
      if (!quiet) openEdit();
      return !quiet;
    };
  });
  useEffect(() => guardLeaving(() => askOpen.current()), []);

  const serving = useRef(nav.serve);
  useEffect(() => {
    serving.current = nav.serve;
  });
  const show = useCallback((data: EventDetail) => {
    checksRef.current = data.event.checks ?? {};
    for (const f of data.facts) if (isCorrectedBy(f, data.event.agent_id)) corrected.current[f.id] = f.statement;
    for (const f of data.facts) seen.current[f.id] = seenOf(f);
    // Submitted meanwhile, so no tick can follow.
    if (!["ready", "in_review"].includes(data.event.status)) unsentTicks.current.clear();
    const settles = withTicks(data.event.settles ?? []);
    // The minutes of this visit are counted here already, so they are not taken once more from the server.
    setDetail((d) => ({ ...data, event: { ...data.event, settles, ...(d?.event.id === data.event.id ? { review_ms: d.event.review_ms } : {}) } }));
    // Opened from an address that names nobody, or the wrong User.
    serving.current(data.event.agent_id);
    setError(null);
    setFocusId((cur) => cur ?? data.facts.find((f) => f.verdict === "pending")?.id ?? data.facts[0]?.id ?? null);
  }, []);
  const load = useCallback(async () => {
    try {
      const data = await rpc<EventDetail>("getEvent", { event_id: eventId });
      show(data);
      return data;
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  }, [eventId, show]);

  useEffect(() => {
    setDetail(null);
    setFocusId(null);
    setEditId(null);
    setDay(null);
    setAsking(null);
    setAdding(null);
    setSummaryDraft(null);
    setSelected([]);
    setElapsed(0);
    setBulk(null);
    setListing(false);
    setOwnSummary(false);
    setProblems({});
    unsentTicks.current = new Map();
    unsent.current = 0;
    load();
  }, [load]);

  // Coming back to this tab shows what changed elsewhere (another window, a submit), unless an edit is open.
  const quietRef = useRef(quiet);
  const shown = useRef(detail);
  useEffect(() => {
    quietRef.current = quiet;
    shown.current = detail;
  });
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === "visible" && quietRef.current) load();
    };
    // And every 30 seconds, as Today does. What was decided or ticked here meanwhile is newer than the answer.
    const again = async () => {
      const before = shown.current;
      if (document.visibilityState !== "visible" || !quietRef.current || !before) return;
      await Promise.all([checkQueue.current, settleQueue.current, bulkRun.current, ...Object.values(saving.current)]);
      const data = await rpc<EventDetail>("getEvent", { event_id: eventId }).catch(() => null);
      // The recording keeps its address, or it would start anew.
      if (data && shown.current === before && quietRef.current) show({ ...data, audioUrl: before.audioUrl ?? data.audioUrl });
    };
    const timer = window.setInterval(() => void again(), 30000);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load, show, eventId]);

  const loadedId = detail?.event.id;
  // Words that were typed and not saved, before a sign in or a reload: their note opens again with them.
  const reopenEdit = useRef<() => boolean>(() => false);
  useEffect(() => {
    reopenEdit.current = () => {
      if (!detail || readOnly) return false;
      const note = facts.find(unsaved);
      if (note) startEdit(note);
      const [added, words] = [readForm<KeptNote>(typist, "add", detail.event.id), readForm<KeptSummary>(typist, "summary", detail.event.id)];
      // One whose save arrived though its answer was lost is there already, unless its words were changed after that.
      const wasAdded = !!added && detail.facts.some((f) => f.id === added.note.id && f.section === added.note.section && f.statement === added.note.statement.trim());
      if (wasAdded) dropForm(typist, "add", detail.event.id);
      else if (added) {
        setAdding(added.note);
        setSelected(added.lines.filter((id) => detail.lines.some((l) => l.id === id)));
      }
      const wasSaved = !!words && words.text.trim() === (detail.event.summary ?? "").trim();
      if (wasSaved) dropForm(typist, "summary", detail.event.id);
      else if (words) {
        summaryFrom.current = words.from;
        setSummaryDraft(words.text);
      }
      return !!note || (!!added && !wasAdded) || (!!words && !wasSaved);
    };
  });
  useEffect(() => {
    if (!loadedId || reopenEdit.current()) return;
    const first = document.querySelector<HTMLElement>("[data-pending-fact]");
    first?.scrollIntoView({ block: "center" });
  }, [loadedId]);

  const event = detail?.event;
  // Still being prepared: look again every few seconds until the notes are there.
  const preparing = event?.status === "processing" || event?.status === "extracting";
  const { refreshCounts } = nav;
  useEffect(() => {
    if (!preparing) return;
    const id = window.setInterval(() => document.visibilityState === "visible" && void load(), 4000);
    return () => {
      window.clearInterval(id);
      refreshCounts();
    };
  }, [preparing, load, refreshCounts]);
  const readOnly = !event || !["ready", "in_review"].includes(event.status);
  // Submitted from another window: close any open edit so nothing looks editable that is not.
  useEffect(() => {
    if (!readOnly || !event) return;
    setEditId(null);
    setDraft(null);
    setSummaryDraft(null);
    setAdding(null);
    setDay(null);
  }, [readOnly, event]);
  const tz = nav.agent.timezone;

  /* Review timer. Counts only while this tab is visible. */
  useEffect(() => {
    if (readOnly) return;
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      unsent.current += 1000;
      setElapsed((v) => v + 1000);
    }, 1000);
    const flush = () => {
      const ms = unsent.current;
      if (ms < 1000) return;
      unsent.current = 0;
      rpc("updateEventMeta", { event_id: eventId, add_ms: ms }).catch(() => {
        unsent.current += ms;
      });
    };
    const push = window.setInterval(flush, 30000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(push);
      flush();
    };
  }, [readOnly, eventId]);

  // Every note in its place on the page, the ones just removed among them.
  const listed = useMemo(() => {
    const order = SECTIONS.map((s) => s.key);
    return [...(detail?.facts ?? [])].sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || a.position - b.position || a.created_at.localeCompare(b.created_at));
  }, [detail?.facts]);
  // The notes that count: what is decided, approved in one step and submitted.
  const facts = useMemo(() => listed.filter((f) => !hidden.includes(`fact:${f.id}`)), [listed, hidden]);

  useEffect(() => {
    const el = reveal.current ? document.getElementById(`fact-${reveal.current}`) : null;
    if (!el) return;
    reveal.current = null;
    el.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [facts]);

  // The edit form is taller than the note was. All of it comes into view, its buttons too.
  useEffect(() => {
    const card = editId ? document.getElementById(`fact-${editId}`) : null;
    // On a small laptop it can be taller than the list. Then the wording is on top, and the buttons stay at the edge.
    const tall = !!card && card.offsetHeight > (card.closest<HTMLElement>("[data-notes]")?.clientHeight ?? 0) - 24;
    card?.scrollIntoView({ block: tall ? "start" : "nearest", behavior: calm() ? "auto" : "smooth" });
    if (!toTicket.current) return;
    toTicket.current = false;
    const title = card?.querySelector<HTMLInputElement>("[data-ticket-title]");
    title?.focus({ preventScroll: true });
    // The bar with Save lies over the end of the form, so the ticket stands in the middle.
    title?.scrollIntoView({ block: "center", behavior: "auto" });
  }, [editId]);

  // The rest of the edit form was asked for: the hand moves into it, and Save stays in view.
  useEffect(() => {
    if (!more || !moreByHand.current) return;
    moreByHand.current = false;
    const form = document.querySelector<HTMLElement>("[data-editing] select")?.closest<HTMLElement>("[data-editing]");
    form?.querySelector<HTMLElement>("select")?.focus({ preventScroll: true });
    form?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [more]);
  const pending = facts.filter((f) => f.verdict === "pending").length;
  // Undecided notes that are clear. They can be approved together.
  const saidOn = event ? toLocalInput(event.occurred_at, tz).slice(0, 10) : "";
  const context = useMemo<NoteContext>(() => ({ own: [nav.agent.name, detail?.project.client_name ?? ""], lines: detail?.lines ?? [], said: saidOn, names: event?.speaker_map ?? {} }), [nav.agent.name, detail?.project.client_name, detail?.lines, saidOn, event?.speaker_map]);
  const clear = useMemo(() => facts.filter((f) => !saidNotTrue(f) && isConfident(f, facts, context, saidOn)).map((f) => f.id), [facts, context, saidOn]);
  // One with words that wait to be saved is not approved in its old ones. The words are not in the state, so this is read each time.
  const unsaved = (f: Fact) => {
    const kept = f.verdict === "declined" ? null : readEdit<Draft>(typist, f);
    return !!kept && (kept.moved || JSON.stringify(kept.draft) !== JSON.stringify(toDraft(f)));
  };
  const ready = clear.filter((id) => id !== editId && !problems[id] && !facts.some((f) => f.id === id && unsaved(f)));
  const confident = ready.length;
  useEffect(() => {
    if (!confident || readOnly) setListing(false);
  }, [confident, readOnly]);
  const checks = event?.checks ?? {};
  const shownChecks = CHECKS.filter((c) => checksFor(event?.source).includes(c.key));
  const checksLeft = shownChecks.filter((c) => !checks[c.key]).length;
  const checksDone = checksLeft === 0;
  const first = firstName(nav.agent.name);
  const byUser = (f: Fact) => !!event && isCorrectedBy(f, event.agent_id);
  const summary = event?.summary ?? "";
  // The summary stands as it was written. Only the VA changes its words.
  const olderThanCorrection = !!summary && !ownSummary && summaryIsOlder(facts);

  /* The transcript follows the note in hand: its lines are marked there and brought into view,
     so the note and what was said can be read side by side without a click. */
  const proofIds = useMemo(() => {
    const note = (detail?.facts ?? []).find((f) => f.id === focusId);
    return note ? note.evidence.map((ev) => ev.line_id) : [];
  }, [detail?.facts, focusId]);
  const proofKey = proofIds.join(",");
  const linesReady = !!detail;
  const showLines = useCallback((ids: string[]) => {
    const box = transcriptRef.current;
    const lines = ids.map((id) => document.getElementById(`line-${id}`)).filter((el): el is HTMLElement => !!el);
    if (!box || lines.length === 0) return;
    const frame = box.getBoundingClientRect();
    const top = Math.min(...lines.map((el) => el.getBoundingClientRect().top));
    const bottom = Math.max(...lines.map((el) => el.getBoundingClientRect().bottom));
    if (top >= frame.top && bottom <= frame.bottom) return;
    // Only the transcript moves. The page and the list of notes stay where they are.
    box.scrollTo({ top: box.scrollTop + top - frame.top - Math.max(12, (frame.height - (bottom - top)) / 3), behavior: calm() ? "auto" : "smooth" });
  }, []);
  useEffect(() => {
    // A quote that was just clicked has already taken the transcript to its own line.
    if (proofKey && Date.now() - jumpedAt.current >= 400) showLines(proofKey.split(","));
  }, [proofKey, linesReady, showLines]);
  const settlesRef = useRef<string[]>([]);
  useEffect(() => {
    settlesRef.current = event?.settles ?? [];
  });
  const speakerMap = event?.speaker_map ?? {};
  const typedNote = !!event && isTyped(event.source);
  // The lines that hold what is searched. The first comes into view while it is typed, Enter goes on to the next.
  const needle = typedNote ? "" : search.trim().toLowerCase();
  const hits = needle ? (detail?.lines ?? []).filter((l) => foundIn(l.text, needle).some((p) => p.found)).map((l) => l.id) : [];
  const firstHit = hits[0];
  const atHit = useRef(0);
  useEffect(() => {
    atHit.current = 0;
    if (needle && firstHit) showLines([firstHit]);
  }, [needle, firstHit, showLines]);
  const nameOf = (raw: string) => (typedNote && raw === NOBODY ? null : speakerMap[raw] || raw);
  const speakers = useMemo(() => Array.from(new Set((detail?.lines ?? []).map((l) => l.speaker))).slice(0, 8), [detail?.lines]);

  // What is typed into a note outlives a failed save and a sign in.
  useEffect(() => {
    const note = editId && draft ? detail?.facts.find((f) => f.id === editId) : null;
    if (!note) return;
    if (JSON.stringify(draft) === JSON.stringify(toDraft(note))) dropEdit(typist, note.id);
    else {
      const made = editing.current?.id === note.id ? editing.current : null;
      keepEdit(typist, made ? { id: note.id, statement: made.from_statement, follow_up_date: made.day } : note, draft);
    }
  }, [editId, draft, detail?.facts, typist]);

  // Once the note has other words, the typed ones are over, and the line that offers them goes.
  useEffect(() => {
    for (const f of detail?.facts ?? []) if (problems[f.id]?.endsWith(WORDS_WAIT) && !readEdit(typist, f)) say(f.id, null);
  }, [detail?.facts, problems, typist, say]);

  // The same for a note that is being added, and for the summary. They go once they are saved or cancelled.
  useEffect(() => {
    if (!loadedId || !adding) return;
    if (adding.statement.trim()) keepForm<KeptNote>(typist, "add", loadedId, { note: adding, lines: selected });
    else dropForm(typist, "add", loadedId);
  }, [adding, selected, loadedId, typist]);
  useEffect(() => {
    if (loadedId && summaryDraft !== null) keepForm<KeptSummary>(typist, "summary", loadedId, { text: summaryDraft, from: summaryFrom.current });
  }, [summaryDraft, loadedId, typist]);

  function patchFact(next: Fact) {
    setDetail((d) => (d ? { ...d, facts: d.facts.map((f) => (f.id === next.id ? { ...f, ...next } : f)) } : d));
  }

  /** Brings a note into view, and once more when the quotes around it have folded and moved it. */
  function bringIn(id: string) {
    const scroll = () => broughtIn.current === id && document.getElementById(`fact-${id}`)?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    broughtIn.current = id;
    scroll();
    window.setTimeout(scroll, motionMs("--motion-list-collapse") + 50);
  }

  /** Whether a note is on the screen: all of it but its margin, or as much of a long one as there is room for. */
  function inView(id: string): boolean {
    const card = document.getElementById(`fact-${id}`);
    if (!card) return true;
    const [box, frame] = [card.getBoundingClientRect(), card.closest("[data-notes]")!.getBoundingClientRect()];
    const [top, bottom] = [Math.max(frame.top, 0), Math.min(frame.bottom, window.innerHeight)];
    const seen = Math.min(box.bottom, bottom) - Math.max(box.top, top);
    return seen > 0 && seen >= Math.min(box.height, bottom - top) - 14;
  }

  function focusNextPending(afterId: string) {
    const index = facts.findIndex((f) => f.id === afterId);
    const rest = [...facts.slice(index + 1), ...facts.slice(0, index)];
    const next = rest.find((f) => f.verdict === "pending");
    if (next) {
      setFocusId(next.id);
      // Scroll only for keyboard work. With a mouse, moving the page would put a different button under the pointer.
      if (lastInput.current === "key") bringIn(next.id);
    }
  }

  /** Moves on right away, not when the save comes back, so quick key presses each land on a different note. */
  function moveOn(fact: Fact) {
    focusNextPending(fact.id);
    movedOn.current = true;
    window.setTimeout(() => (movedOn.current = false), 0);
    if (lastInput.current === "mouse") decidedAt.current = Date.now();
  }

  /** Approves the words on screen, whoever wrote them. A note with words that were not saved opens with them first. */
  function approve(fact: Fact) {
    if (!readOnly && !(fact.id in saving.current) && unsaved(fact)) return say(fact.id, startEdit(fact) ?? "Save or cancel this first.");
    // An edited note is approved already. Approving it as first prepared would bring the old words back.
    if (fact.verdict === "edited" && !byUser(fact)) return focusNextPending(fact.id);
    // Words a VA wrote are sent along. The first ones and the User's own are known to the server.
    if (isReworded(fact) && !byUser(fact) && corrected.current[fact.id] !== fact.statement && fact.verdict !== "approved") return void decide(fact, "edited", { statement: fact.statement });
    void decide(fact, "approved");
  }

  /** Takes the VA's own decision back. A correction by the User is not the VA's to take back. */
  function takeBack(fact: Fact) {
    if (byUser(fact) || fact.verdict === "pending") return;
    const words = corrected.current[fact.id];
    // Declining a note the VA had edited, then Undo: the edit is still there.
    if (!words && isReworded(fact) && (fact.verdict === "declined" || fact.verdict === "insufficient")) return void decide(fact, "edited", { statement: fact.statement });
    void decide(fact, "pending");
  }

  async function decide(fact: Fact, verdict: Verdict, extra: Record<string, unknown> = {}): Promise<boolean> {
    if (readOnly) return false;
    if (verdict === "approved" && isUnsure(fact) && !isReworded(fact) && !byUser(fact)) {
      say(fact.id, "Fix the wording before you approve.");
      return false;
    }
    say(fact.id, null);
    // What stopped the bulk button is over once a note is decided by hand.
    say("bulk", null);
    // The same key pressed again on a note that already has this decision only moves on.
    if (fact.verdict === verdict && Object.keys(extra).length === 0) {
      if (verdict !== "pending") focusNextPending(fact.id);
      return true;
    }
    const before = fact;
    patchFact({ ...fact, verdict, verified_by: verdict === "pending" ? null : myId, ...(verdict === "edited" && typeof extra.statement === "string" ? { statement: extra.statement } : {}) });
    if (verdict !== "pending") moveOn(fact);
    // Saves for one fact go out one at a time, so a slow earlier save can never land on top of a later decision.
    const prior = saving.current[fact.id] ?? Promise.resolve();
    const mine = prior.then(async () => {
      try {
        // What was ticked by hand a moment ago reaches the server first.
        await settleQueue.current;
        const ticked = settlesRef.current;
        const made = { ...(seen.current[fact.id] ?? seenOf(before)), ...extra };
        const send = (from: Verdict) => rpc<Fact & { settles?: string[] }>("setVerdict", { fact_id: fact.id, verdict, ...made, from });
        const { settles, ...saved } = await send(before.verdict).catch(async (err) => {
          // This VA's own press got through though its answer was lost, and nothing else changed: the new decision is made on that one.
          const sent = lost.current[fact.id];
          if (err.status !== 409 || !sent) throw err;
          const now = (await rpc<EventDetail>("getEvent", { event_id: eventId })).facts.find((f) => f.id === fact.id);
          if (!now || now.verified_by !== myId || !sent.includes(now.verdict) || now.statement !== before.statement || now.statement !== made.from_statement || (now.follow_up_date ?? null) !== made.from_follow_up_date) throw err;
          return send(now.verdict);
        });
        delete lost.current[fact.id];
        // A declined note answers nothing, so the server has unticked the note it replaced. What the VA ticked meanwhile stands.
        if (settles) setDetail((d) => (d ? { ...d, event: { ...d.event, settles: withTicks(settlesAfter(d.event.settles ?? [], ticked, settles)) } } : d));
        if (event && isCorrectedBy(saved, event.agent_id)) corrected.current[saved.id] = saved.statement;
        seen.current[saved.id] = seenOf(saved);
        // This VA's own save changed the note under an edit that was already open.
        if (editing.current?.id === saved.id) editing.current = { id: saved.id, ...seenOf(saved), day: saved.follow_up_date ?? null };
        patchFact(saved);
        if (openEditId.current !== saved.id) dropEdit(typist, saved.id);
        return true;
      } catch (err) {
        if ((err as { status?: number }).status === 0) lost.current[fact.id] = [...(lost.current[fact.id] ?? []), verdict];
        patchFact(before);
        setFocusId(fact.id);
        say(fact.id, (err as Error).message);
        // Another window got there first, or the conversation was submitted: show what is true now.
        if ((err as { status?: number }).status === 409 || /already submitted/.test((err as Error).message)) {
          const old = { ...(seen.current[fact.id] ?? seenOf(before)), ...extra } as Seen;
          await load();
          const now = seen.current[fact.id];
          // An open edit covers the note, so the new wording is said beside it.
          if (typeof extra.statement === "string" && now) {
            const words = now.from_statement !== old.from_statement ? `This note now says "${now.from_statement.replace(/\.$/, "")}."` : "";
            const day = now.from_follow_up_date !== old.from_follow_up_date ? dayNow(now.from_follow_up_date) : "";
            if (words || day) {
              told.current[fact.id] = now;
              say(fact.id, [words, day, "Check it again."].filter(Boolean).join(" "));
            }
          }
        }
        return false;
      }
    });
    saving.current[fact.id] = mine;
    // Only what is still on its way is kept, for the submit to wait for.
    void mine.then(() => {
      if (saving.current[fact.id] === mine) delete saving.current[fact.id];
    });
    return mine;
  }

  /** Opens the edit form. Answers what the VA has to know first: that the note has another day now. */
  function startEdit(fact: Fact): string | null {
    if (readOnly) return null;
    setFocusId(fact.id);
    setEditId(fact.id);
    editing.current = { id: fact.id, ...(seen.current[fact.id] ?? seenOf(fact)), day: fact.follow_up_date ?? null };
    const back = readEdit<Draft>(typist, fact);
    const [plain, kept] = [toDraft(fact), back?.draft];
    setDraft(kept ?? plain);
    // What the note already carries is shown, and what was typed. The rest opens on demand.
    setMore(fillsMore(plain) || (!!kept && (fillsMore(kept) || kept.section !== plain.section || kept.tag !== plain.tag || kept.subject !== plain.subject)));
    const news = back?.moved ? `${dayNow(fact.follow_up_date ?? null)} Check it again.` : null;
    say(fact.id, news);
    return news;
  }

  /** Before Submit: a note with words that were not saved opens with them. A save that is on its way is waited for. */
  function openUnsaved(): boolean {
    const note = facts.find((f) => !(f.id in saving.current) && unsaved(f));
    if (note) say(note.id, startEdit(note) ?? "Save or cancel this first.");
    return !!note;
  }

  /** Opens the note with a ticket already filled in from its words. */
  function addTicket(fact: Fact) {
    startEdit(fact);
    toTicket.current = true;
    setMore(true);
    // Work for the assistant hangs on her promise: a note about the User that the model filed under somebody else gets her label with its ticket.
    const hers = fact.section === "next_steps" && fact.tag !== "User" && fact.tag !== "Request" && (fact.subject ?? "").trim().split(/\s+/)[0].toLowerCase() === first.toLowerCase();
    setDraft({ ...(readEdit<Draft>(typist, fact)?.draft ?? toDraft(fact)), ...(hers ? { tag: "User" } : {}), withTask: true, task: { title: titleFrom(fact.statement, first), description: fact.statement, category: "Research", est_minutes: null } });
  }

  function cancelEdit() {
    if (editId) {
      say(editId, null);
      dropEdit(typist, editId);
    }
    setEditId(null);
    setDraft(null);
  }

  async function saveEdit(fact: Fact) {
    if (!draft) return;
    if (!draft.statement.trim()) return say(fact.id, "Write the note first.");
    const canTask = TASK_SECTIONS.includes(draft.section);
    if (canTask && draft.withTask && !draft.task.title.trim()) {
      setMore(true);
      return say(fact.id, "Give the ticket a title, or untick it.");
    }
    // A day that is half typed, or too far off, reads as no day. It must not take the day away.
    const picked = document.querySelector<HTMLInputElement>('[data-editing] input[type="date"]');
    if (picked && !picked.validity.valid) {
      picked.focus();
      return say(fact.id, NO_DATE);
    }
    const text = draft.statement.trim();
    // Nothing changed in the wording: the note is approved as it was prepared, or as the User corrected it.
    const users = corrected.current[fact.id];
    const approved = fact.origin === "ai" && (users ? text === users.trim() : !isUnsure(fact) && !isReworded(fact) && text === fact.statement.trim());
    const kept = draft;
    const base = editing.current?.id === fact.id ? editing.current : null;
    editing.current = null;
    delete told.current[fact.id];
    setEditId(null);
    // A new day in the sentence takes the day of the note with it, unless that was changed in the form.
    const moved = draft.follow_up_date === (fact.follow_up_date ?? "") ? movedDay(fact.statement, text, fact.follow_up_date ?? null, saidOn) : null;
    const ok = await decide(fact, approved ? "approved" : "edited", {
      ...(base ? { from_statement: base.from_statement, from_follow_up_date: base.from_follow_up_date } : {}),
      ...(draft.section !== fact.section ? { section: draft.section } : {}),
      statement: text,
      tag: (SECTION_TAGS[draft.section] ?? []).includes(draft.tag) ? draft.tag : null,
      subject: SUBJECT_LABEL[draft.section] && !(draft.section === "next_steps" && draft.tag === "Request") ? draft.subject.trim() || null : null,
      follow_up_date: moved ?? (draft.follow_up_date || null),
      follow_up_condition: draft.follow_up_condition || null,
      suggested_task: canTask && draft.withTask ? draft.task : null,
    });
    if (ok) return;
    // Another note is being edited by now. It is left alone, and what was typed here waits behind Edit.
    if (openEditId.current && openEditId.current !== fact.id) {
      keepEdit(typist, base ? { id: fact.id, statement: base.from_statement, follow_up_date: base.day } : fact, kept);
      // A note that was changed meanwhile says so instead. With another day only, the words still wait.
      const now = told.current[fact.id];
      if (!now || now.from_statement === fact.statement) say(fact.id, ["Not saved.", now ? dayNow(now.from_follow_up_date) : "", WORDS_WAIT].filter(Boolean).join(" "));
      return;
    }
    // A failed save reopens the editor with what was typed, instead of throwing it away. One that is open again already goes on.
    // It is made on what it was made on before, unless the VA has just been told what the note says now.
    const [now, had] = [told.current[fact.id], base ? base.day : (fact.follow_up_date ?? null)];
    editing.current = { id: fact.id, ...(base ?? seen.current[fact.id] ?? seenOf(fact)), ...now, day: now ? now.from_follow_up_date : had };
    // The day in the form is the one the VA was told, unless the VA had chosen another. The old one would be saved over it.
    const withDay = (d: Draft) => (now && d.follow_up_date === (had ?? "") ? { ...d, follow_up_date: now.from_follow_up_date ?? "" } : d);
    if (openEditId.current) return setDraft((d) => d && withDay(d));
    setEditId(fact.id);
    setDraft(withDay(kept));
  }

  /** Sets the day of a promise and leaves the decision on the note as it is. */
  function saveDay(fact: Fact, value: string) {
    if (!value) return say(fact.id, "Choose a day.");
    say(fact.id, null);
    setDay(null);
    patchFact({ ...fact, follow_up_date: value, day_kind: "by", day_time: null });
    // After a decision on the same note that is still on its way.
    const prior = saving.current[fact.id] ?? Promise.resolve();
    const send = () => rpc<Fact>("setVerdict", { fact_id: fact.id, day_only: true, ...(seen.current[fact.id] ?? seenOf(fact)), follow_up_date: value });
    const mine: Promise<boolean> = prior.then(send).then(
      (saved) => {
        seen.current[saved.id] = seenOf(saved);
        // A decision made meanwhile stands. Only the day is taken from this answer.
        setDetail((d) => (d ? { ...d, facts: d.facts.map((f) => (f.id !== saved.id ? f : f.verdict === saved.verdict ? { ...f, ...saved } : { ...f, follow_up_date: saved.follow_up_date, day_kind: saved.day_kind, day_time: saved.day_time, day_was: saved.day_was })) } : d));
        return true;
      },
      async (err: Error & { status?: number }) => {
        patchFact(fact);
        if (err.status === 409) await load();
        // Another day or question that is being typed by now is left alone.
        setDay((now) => now ?? { id: fact.id, value });
        say(fact.id, err.message);
        return false;
      },
    );
    saving.current[fact.id] = mine;
    void mine.then(() => {
      if (saving.current[fact.id] === mine) delete saving.current[fact.id];
    });
  }

  /** Saves the question the User reads with this note, or takes it away when the line is empty. */
  function saveQuestion(fact: Fact, value: string) {
    const question = value.trim().replace(/\s+/g, " ") || null;
    const before = fact.question ?? null;
    say(fact.id, null);
    setAsking(null);
    if (question === before) return;
    const put = (next: string | null) => setDetail((d) => (d ? { ...d, facts: d.facts.map((f) => (f.id === fact.id ? { ...f, question: next } : f)) } : d));
    put(question);
    // After the decision to ask, which may still be on its way.
    const prior = saving.current[fact.id] ?? Promise.resolve();
    const mine: Promise<boolean> = prior
      .then(() => rpc<{ question: string | null }>("setQuestion", { fact_id: fact.id, question: question ?? "" }))
      .then(
        (saved) => {
          put(saved.question);
          return true;
        },
        async (err: Error & { status?: number }) => {
          put(before);
          // The hand comes back to this note, unless something else is being typed by now.
          if (!isTyping()) setFocusId(fact.id);
          // Answered meanwhile: show the answer. Else the line waits in its field.
          if (err.status === 409) await load();
          else setAsking((now) => now ?? { id: fact.id, value, was: before ?? "" });
          say(fact.id, err.message);
          return false;
        },
      );
    saving.current[fact.id] = mine;
    void mine.then(() => {
      if (saving.current[fact.id] === mine) delete saving.current[fact.id];
    });
  }

  function jump(lineId: string, startMs: number | null) {
    jumpedAt.current = Date.now();
    setHot(lineId);
    document.getElementById(`line-${lineId}`)?.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" });
    if (startMs !== null && audioRef.current) {
      audioRef.current.currentTime = startMs / 1000;
    }
    window.setTimeout(() => setHot((cur) => (cur === lineId ? null : cur)), 1800);
  }

  function setCheck(key: CheckKey, value: boolean) {
    if (!detail || readOnly) return;
    // Send the whole set every time, one request after another, so fast clicks can never undo each other.
    const now = checksRef.current ?? {};
    const next: EventChecks = { ...now, [key]: value, by: { ...now.by, [key]: undefined } };
    checksRef.current = next;
    setDetail((d) => (d ? { ...d, event: { ...d.event, checks: next } } : d));
    checkQueue.current = checkQueue.current.then(() =>
      rpc("updateEventMeta", { event_id: eventId, checks: next }).then(
        () => say("checks", null),
        (err) => {
          say("checks", (err as Error).message);
          load();
        },
      ),
    );
  }

  /** Sends the ticks that wait, one after another. One leaves the list only when it was saved itself and not changed meanwhile. */
  function sendTicks(): Promise<unknown> {
    const waiting = unsentTicks.current;
    settleQueue.current = settleQueue.current.then(async () => {
      let failed: string | null = null;
      for (const [id, tick] of Array.from(waiting)) {
        try {
          await rpc("updateEventMeta", { event_id: eventId, tick: id, ...tick });
          if (waiting.get(id) === tick) waiting.delete(id);
        } catch (err) {
          failed = (err as Error).message;
        }
      }
      // Another conversation is open by now.
      if (waiting !== unsentTicks.current) return;
      say("settles", waiting.size ? failed : null);
      if (failed) await load();
    });
    return settleQueue.current;
  }

  function editSummary(from: string) {
    summaryFrom.current = from;
    setSummaryDraft(from);
  }

  async function saveSummary() {
    if (!detail || summaryDraft === null) return;
    say("summary", null);
    const next = summaryDraft.trim();
    const before = detail.event.summary;
    if (next === (before ?? "").trim()) return closeSummary();
    setDetail((d) => (d ? { ...d, event: { ...d.event, summary: next || null } } : d));
    setSummaryDraft(null);
    try {
      await rpc("updateEventMeta", { event_id: eventId, summary: next, from_summary: summaryFrom.current });
      setOwnSummary(true);
      dropForm(typist, "summary", eventId);
    } catch (err) {
      // Keep what was typed so it can be saved again.
      setDetail((d) => (d ? { ...d, event: { ...d.event, summary: before } } : d));
      setSummaryDraft(next);
      const now = (err as { status?: number }).status === 409 ? await load() : null;
      const theirs = now?.event.summary ?? "";
      if (!now || theirs.trim() === summaryFrom.current.trim()) return say("summary", (err as Error).message);
      // Somebody else changed it. What was typed stays, and can be saved over the summary that is named here.
      summaryFrom.current = theirs;
      keepForm<KeptSummary>(typist, "summary", eventId, { text: next, from: theirs });
      say("summary", theirs ? `The summary now says "${theirs.replace(/\.$/, "")}." Check it again.` : "The summary is empty now. Check it again.");
    }
  }

  function closeSummary() {
    say("summary", null);
    dropForm(typist, "summary", eventId);
    setSummaryDraft(null);
  }

  async function renameSpeaker(raw: string, name: string) {
    setRenaming(null);
    if (!detail) return;
    const next = { ...speakerMap };
    if (name.trim()) next[raw] = name.trim();
    else delete next[raw];
    setDetail({ ...detail, event: { ...detail.event, speaker_map: next } });
    say("speakers", null);
    try {
      await rpc("updateEventMeta", { event_id: eventId, speaker_map: next });
    } catch (err) {
      say("speakers", (err as Error).message);
      load();
    }
  }

  async function addFact() {
    if (!adding || !detail) return;
    if (busy) return;
    if (!adding.statement.trim()) return say("adding", "Write the note first.");
    say("adding", null);
    setBusy(true);
    try {
      const fact = await rpc<Fact>("addFact", { id: adding.id, event_id: eventId, section: adding.section, statement: adding.statement, line_ids: selected });
      // Append to the latest state. Other decisions may have been saved while this request was running.
      setDetail((d) => (d ? { ...d, facts: [...d.facts.filter((f) => f.id !== fact.id), fact] } : d));
      dropForm(typist, "add", eventId);
      setAdding(null);
      setSelected([]);
      setFocusId(fact.id);
      // The new note is shown where it landed.
      reveal.current = fact.id;
    } catch (err) {
      say("adding", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Takes a note the VA added off the list at once. Undo is offered, and the note is deleted when the offer ends. */
  function removeFact(fact: Fact) {
    if (!detail || readOnly) return;
    say(fact.id, null);
    // The hand moves to the note that takes its place.
    const at = facts.findIndex((f) => f.id === fact.id);
    const next = (facts[at + 1] ?? facts[at - 1])?.id ?? null;
    setFocusId(next);
    // So does the keyboard. On Undo, the next Enter would bring the note back.
    const card = document.getElementById(`fact-${next}`) ?? document.querySelector("main");
    if (card) stand(card);
    // The click on Remove also reaches the note it sits in. That must not take the hand back.
    movedOn.current = true;
    window.setTimeout(() => (movedOn.current = false), 0);
    hold(`fact:${fact.id}`, async (how) => {
      try {
        await rpc("deleteFact", { fact_id: fact.id }, how);
        setDetail((d) => (d ? { ...d, facts: d.facts.filter((f) => f.id !== fact.id) } : d));
      } catch (err) {
        // The note is back, and says why.
        say(fact.id, (err as Error).message);
        throw err;
      }
    });
  }

  function putBack(fact: Fact) {
    // On the page before the line with Undo is gone, so the keyboard goes to the note itself and not to its first button.
    flushSync(() => {
      undo(`fact:${fact.id}`);
      setFocusId(fact.id);
    });
    const card = document.getElementById(`fact-${fact.id}`);
    if (card) stand(card);
  }

  async function submit() {
    if (!detail || !event) return;
    // A save that failed while this box was open has brought its form back, or left its words waiting.
    if (!quiet || openUnsaved()) {
      setConfirm(false);
      return quiet ? undefined : openEdit();
    }
    setBusy(true);
    say("submit", null);
    try {
      // Count the review time up to this moment. After submission the server no longer accepts it.
      const ms = unsent.current;
      if (ms >= 1000) {
        unsent.current = 0;
        await rpc("updateEventMeta", { event_id: eventId, add_ms: ms }).catch(() => {});
      }
      // Everything done here must have reached the server first. What did not says so on its own note.
      const [, , ...saved] = await Promise.all([checkQueue.current, settleQueue.current, bulkRun.current, ...Object.values(saving.current)]);
      if (saved.includes(false)) throw new Error("A decision was not saved. Check the notes and submit again.");
      if (unsentTicks.current.size) {
        // The box was shown without them. What they cancel is looked up again, and the next press submits.
        await lookUpCancels();
        throw new Error(unsentTicks.current.size ? TICKS_NOT_SAVED : "What you ticked under earlier notes is saved now. Submit again.");
      }
      // A note that was removed a moment ago must be gone before the rest is submitted.
      await commitHeld("fact:").catch(() => {
        throw new Error("The removed note could not be deleted. Try again.");
      });
      const res = await rpc<{ suggested_tasks: number; accepted: number }>("submitEvent", { event_id: eventId, checks: checksRef.current ?? undefined });
      const asked = facts.filter((f) => f.verdict === "insufficient" && !f.resolved_at).length;
      const verified = res.accepted ? `${plural(res.accepted, "note")} verified` : "No notes verified";
      leave(`Submitted. ${verified}${asked ? `, ${asked} for ${first}` : ""}.`, { message: submittedLine(first, detail.project.client_name, res.accepted, asked), reopen: true });
    } catch (err) {
      // It was submitted already, by the press whose answer was lost or by another VA, or a note changed: show what is true now.
      if ((err as { status?: number }).status === 409) {
        setConfirm(false);
        await load();
        nav.refreshCounts();
        toast((err as Error).message);
      } else say("submit", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Back to where the conversation was opened. The queue shows it leaving the list with `result` on it.
   * Today and a ticket have no such row, so there a toast says who has the notes now.
   */
  function leave(result: string, elsewhere: { message: string; reopen?: boolean }) {
    if (!detail || !event) return;
    nav.refreshCounts();
    if (from) {
      const back = { ...Object.fromEntries(params.entries()), view: undefined, agent: event.agent_id };
      const again = () =>
        rpc("reopenEvent", { event_id: eventId }).then(
          () => {
            nav.refreshCounts();
            nav.go("event", back);
          },
          (err: Error) => toast(err.message, { tone: "error" }),
        );
      toast(elsewhere.message, elsewhere.reopen ? { also: { label: `See what ${first} sees`, run: () => nav.go("preview", { id: detail.project.id, agent: event.agent_id }) }, action: { label: "Reopen", run: () => void again() } } : undefined);
    } else {
      conversationHandled({ row: { ...event, project_name: detail.project.client_name, fact_count: facts.length, resolved_count: facts.length - pending }, result, place: detail.position.index });
    }
    nav.go("queue");
  }

  /** The conversation is on another client now, or deleted. */
  function gone(said: string) {
    toast(said);
    nav.refreshCounts();
    nav.go("queue");
  }

  /** Approves the clear notes the window shows, in one step. Undo is offered in the same place. */
  function approveConfident() {
    const ids = ready;
    // The second click of a double click on the button behind the window has not read it.
    if (readOnly || !listing || ids.length === 0 || Date.now() - listedAt.current < 400) return;
    setListing(false);
    say("bulk", null);
    for (const id of ids) say(id, null);
    // The notes answer at once.
    setDetail((d) => (d ? { ...d, facts: d.facts.map((f) => (ids.includes(f.id) ? { ...f, verdict: "approved" as Verdict } : f)) } : d));
    setBulk({ ids, undoing: false });
    const next = facts.find((f) => f.verdict === "pending" && !ids.includes(f.id));
    if (next) {
      setFocusId(next.id);
      // The hand is on the bar below the list, so the list may move: the first note still to decide comes into view.
      bringIn(next.id);
    }
    bulkRun.current = Promise.all(ids.map((id) => saving.current[id]))
      // Each of the counted notes is approved by itself. Those left out are not touched.
      .then(() => Promise.allSettled(ids.map((id) => rpc<Fact>("setVerdict", { fact_id: id, verdict: "approved", from: "pending", ...seen.current[id] }))))
      .then(async (all) => {
        const failed = ids.filter((_, i) => all[i].status === "rejected");
        if (!failed.length) return ids;
        const reasons = all.flatMap((r) => (r.status === "rejected" ? [r.reason as Error & { status?: number }] : []));
        // One whose answer was lost may be approved all the same.
        const unheard = failed.filter((_, i) => reasons[i].status === 0);
        for (const id of unheard) lost.current[id] = [...(lost.current[id] ?? []), "approved"];
        // Those that failed are open again, also when nothing can be read now.
        setDetail((d) => (d ? { ...d, facts: d.facts.map((f) => (failed.includes(f.id) && f.verdict === "approved" ? { ...f, verdict: "pending" as Verdict } : f)) } : d));
        // Another window may have decided some of them first: show what is true now.
        const now = await load();
        const done = ids.filter((id) => !failed.includes(id) || (unheard.includes(id) && now?.facts.some((f) => f.id === id && f.verdict === "approved" && f.verified_by === myId)));
        setBulk((b) => (b?.ids === ids ? (done.length ? { ...b, ids: done } : null) : b));
        if (!done.length) say("bulk", reasons[0].message);
        return done;
      });
  }

  async function undoBulk() {
    if (!bulk || bulk.undoing) return;
    const rows = facts.filter((f) => bulk.ids.includes(f.id) && f.verdict === "approved");
    setBulk({ ids: bulk.ids, undoing: true });
    // The approval may still be on its way. It lands first, then it is taken back.
    const landed = await bulkRun.current;
    setBulk(null);
    const back = rows.filter((f) => landed.includes(f.id));
    if (back.length === 0) return;
    setFocusId(back[0].id);
    // Each note goes back the same way as with its own Undo button.
    for (const f of back) takeBack(f);
  }

  async function doEscalate() {
    if (!escalate?.trim()) return say("escalate", "Say why this cannot be verified.");
    setBusy(true);
    say("escalate", null);
    try {
      await rpc("escalateEvent", { event_id: eventId, note: escalate });
      leave("Escalated.", { message: "Escalated." });
    } catch (err) {
      say("escalate", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    say("reopen", null);
    try {
      await rpc("reopenEvent", { event_id: eventId });
      await load();
      nav.refreshCounts();
    } catch (err) {
      say("reopen", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Undo for the bulk approval is offered for a while. After that each note still has its own.
  const bulkClock = useUndoClocks(() => setBulk(null))("bulk");
  useEffect(() => {
    if (!bulk || bulk.undoing) return;
    bulkClock.start();
    return () => bulkClock.stop();
  }, [bulk, bulkClock]);

  /** Submit was pressed. Whatever still stands in the way says so itself. */
  function askSubmit() {
    if (readOnly) return;
    // The S key with notes still open: the first of them comes into the hand.
    const open = facts.find((f) => f.verdict === "pending");
    if (open) {
      setFocusId(open.id);
      document.getElementById(`fact-${open.id}`)?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
      return;
    }
    if (!quiet) return openEdit();
    if (openUnsaved()) return;
    if (!checksDone) {
      setNudge(true);
      window.setTimeout(() => setNudge(false), 2200);
      const row = document.getElementById("verify-checks");
      row?.scrollIntoView({ block: "nearest" });
      // The hand goes to the first check still open, so the keyboard can tick it.
      row?.querySelector<HTMLInputElement>("input[type=checkbox]:not(:checked)")?.focus();
      return;
    }
    say("submit", null);
    setConfirm(true);
    void lookUpCancels();
  }

  /** What Submit cancels hangs on the decisions and the ticks, so those must have reached the server first. */
  async function lookUpCancels() {
    const mine = ++lookedUp.current;
    setCancels(null);
    let titles: string[] = [];
    try {
      await Promise.all([unsentTicks.current.size ? sendTicks() : settleQueue.current, bulkRun.current, ...Object.values(saving.current)]);
      if (unsentTicks.current.size) throw new Error(TICKS_NOT_SAVED);
      const ticked = settlesRef.current;
      const now = await rpc<{ titles: string[]; settles?: string[]; openItems?: OpenItem[] }>("submitCancels", { event_id: eventId });
      titles = now.titles;
      // The User may have said meanwhile that a request is still needed.
      if (mine === lookedUp.current && now.openItems) setDetail((d) => (d ? { ...d, event: { ...d.event, settles: withTicks(settlesAfter(d.event.settles ?? [], ticked, now.settles ?? [])) }, openItems: now.openItems } : d));
    } catch (err) {
      if (mine === lookedUp.current) say("submit", (err as Error).message);
    }
    if (mine === lookedUp.current) setCancels(titles);
  }

  /** Keys inside an open form: Ctrl or Cmd with Enter saves it, Escape closes it when nothing was changed. */
  function formKeys(e: React.KeyboardEvent, save: () => void, cancel: () => void, changed: boolean) {
    if (composing(e)) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape" && !changed) {
      e.stopPropagation();
      cancel();
    }
  }

  /* Keyboard shortcuts. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || composing(e)) return;
      // Enter approves what the window shows, also when no button there has the focus.
      if (listing && e.key === "Enter" && !e.repeat && (e.target as HTMLElement)?.tagName !== "BUTTON") {
        e.preventDefault();
        return approveConfident();
      }
      if (document.querySelector("[data-modal]")) return;
      // A held key must not decide several facts in a row.
      if (e.repeat && !isTyping(e.target)) return;
      if (isTyping(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      const key = e.key.toLowerCase();
      // A form that was left with Escape is one key away again.
      if ((key === "e" || key === "enter") && document.querySelector("[data-editing]") && !["BUTTON", "A", "SUMMARY"].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        document.querySelector<HTMLElement>("[data-editing] textarea, [data-editing] input")?.focus();
        return;
      }
      if (key === "/" && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
        return;
      }
      if (key === "?") {
        setShowKeys(true);
        return;
      }
      if (facts.length === 0) return;
      const index = Math.max(0, facts.findIndex((f) => f.id === focusId));
      const current = facts[index];
      if (key === "j" || key === "k") {
        e.preventDefault();
        const next = facts[Math.min(facts.length - 1, Math.max(0, index + (key === "j" ? 1 : -1)))];
        setFocusId(next.id);
        bringIn(next.id);
        return;
      }
      if (readOnly || !current || editId) return;
      // Nothing is decided unseen: the first press on a note that is out of sight only shows it.
      if (["a", "d", "i", "u", "e"].includes(key) && !inView(current.id)) {
        e.preventDefault();
        setFocusId(current.id);
        bringIn(current.id);
        return;
      }
      // S and A can open a form and put the hand into it. The letter must not land there.
      if (key === "s" || key === "a") e.preventDefault();
      if (key === "s") askSubmit();
      // A and D only where the card shows them, so they never undo what was decided or asked.
      else if ((key === "a" || key === "d") && current.verdict !== "pending" && !byUser(current)) return;
      else if (key === "a") approve(current);
      else if (key === "d") decide(current, "declined");
      else if (key === "i") decide(current, "insufficient");
      else if (key === "u") takeBack(current);
      else if (key === "e") {
        e.preventDefault();
        startEdit(current);
      } else if (key === "enter" && !["BUTTON", "A", "SUMMARY"].includes((e.target as HTMLElement)?.tagName) && current.evidence[0]) jump(current.evidence[0].line_id, current.evidence[0].start_ms);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const backLabel = from === "today" ? "Back to Today" : from === "ticket" ? "Back to the ticket" : from === "qc" ? "Back to Quality review" : "Back to Conversations";
  if (error && !detail) {
    return (
      <div className="mx-auto w-full max-w-md p-6">
        <ErrorNote message={error} onRetry={load} />
        <Button className="mt-4" onClick={() => nav.go("queue")}>
          {backLabel}
        </Button>
      </div>
    );
  }
  if (!detail || !event) return <Spinner label="Opening conversation" />;

  const due = remaining(event.due_at, tz);
  // The same one day as in the Queue and on Today.
  const by = detail.verify_by;
  const count = (...of: Verdict[]) => facts.filter((f) => of.includes(f.verdict)).length;
  const verified = count("approved", "edited");
  // A question that was answered already is thrown out too, but what it asks about may well stand in the summary.
  const declined = facts.filter((f) => f.verdict === "declined" && f.section !== "questions").length;
  // What the User is asked with Send or not, once this is submitted. A ticket that is there already is not sent again.
  const toDecide = facts.filter((f) => (f.verdict === "approved" || f.verdict === "edited") && f.suggested_task && TASK_SECTIONS.includes(f.section) && !detail.ticketed?.includes(f.id)).length;
  const toConfirm = facts.filter((f) => f.verdict === "insufficient" && !f.resolved_at).length;
  // The summary was written before these words were corrected, or another day was set.
  const changed = facts.some((f) => (isReworded(f) || !!f.day_was) && (f.verdict === "approved" || f.verdict === "edited"));
  const stale = staleIn(summary, facts, saidOn).slice(0, 2);

  // The User reads the summary on another day, when "tomorrow" is wrong.
  const passing = passingIn(summary, facts);
  const guessed = readOnly ? [] : guessedInSummary(summary, context);
  const missing = readOnly ? [] : inNoNote(summary, facts, saidOn).slice(0, 2);
  // Before Submit the lines about the summary stand once more over its text, three at most: the figures, and the words that nobody said.
  const unsaid = guessed.length ? nobodySaid(guessed) : null;
  const figures = [...stale.map((x) => `The summary still says ${x}.`), ...missing.filter((x) => !stale.includes(x)).map(inNone)].slice(0, unsaid ? 2 : 3);

  /** Answered, by the User or in the conversation itself. */
  const settled = (f: Fact) => (f.verdict === "insufficient" && !!f.resolved_at) || (f.verdict === "declined" && f.section === "questions" && !saidNotTrue(f));
  /** What a decided note says: what was decided, and by whom when it was not this VA. */
  const outcome = (f: Fact): string => {
    if (f.verdict === "declined") return saidNotTrue(f) ? `${first} said this is not true.` : f.section === "questions" ? wordsFor(f.section).decline : "Declined";
    if (f.verdict === "insufficient" && f.resolved_at) return f.answer ? `Answered by ${first}` : "Resolved";
    // Nobody is asked before the conversation is submitted.
    if (f.verdict === "insufficient") return event.status === "submitted" ? `Waiting on ${first}` : readOnly ? `To ask ${first}` : `Will ask ${first} when you submit`;
    if (byUser(f)) return `Corrected by ${first}`;
    if (f.section === "questions") return wordsFor(f.section).approve;
    if (f.verdict !== "edited" || (f.origin === "ai" && !isReworded(f)) || corrected.current[f.id] === f.statement) return "Approved";
    if (f.verified_by === myId) return "Approved with your edit";
    return f.verified_by_name ? `Approved with ${firstName(f.verified_by_name)}'s edit` : "Approved with an edit";
  };
  const addedBy = (f: Fact) => (byUser(f) ? "Added by hand" : f.verified_by === myId || !f.verified_by_name ? "Added by you" : `Added by ${firstName(f.verified_by_name)}`);

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col lg:h-auto lg:min-h-0 lg:flex-1">
      {/* Header */}
      <div className="border-b border-line bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <IconButton
            label={backLabel}
            onClick={() => {
              if (!quiet) return openEdit();
              byArrow();
              nav.go("queue");
            }}
          >
            <ArrowLeft className="h-4 w-4" />
          </IconButton>
          <div className="min-w-[60%] flex-1 sm:min-w-0">
            <h1 className="truncate text-base font-semibold">{event.title}</h1>
            <div className="text-xs tabular-nums text-ink-3">
              <button
                className="text-accent hover:underline"
                onClick={() => {
                  if (!quiet) return openEdit();
                  nav.go("project", { id: detail.project.id, tab: "profile" });
                }}
              >
                {detail.project.client_name}
              </button>
              {", "}
              {SOURCE_LABEL[event.source]}
              {event.source === "email" && event.source_name ? `, ${event.source_name.toLowerCase()}` : ""}, {inSentence(dateTime(event.occurred_at, tz))}
              {!readOnly && detail.position.total > 1 ? (
                <>
                  , <span className="whitespace-nowrap">{`${detail.position.index} of ${detail.position.total} to verify`}</span>
                </>
              ) : null}
            </div>
          </div>
          {nav.waiting ? (
            <Button
              size="sm"
              className="rise tabular-nums"
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              onClick={() => {
                if (!quiet) return openEdit();
                nav.go("today");
              }}
            >
              {nav.waiting} new on Today
            </Button>
          ) : null}
          {!readOnly && by?.reason ? (
            <>
              <span className="text-[13px] tabular-nums text-ink-2">{by.reason}</span>
              <Badge tone={by.tone === "late" ? "bad" : by.tone === "today" ? "warn" : "neutral"}>{by.text}</Badge>
            </>
          ) : !readOnly && due ? (
            <Badge tone={due.tone === "late" ? "bad" : due.tone === "soon" ? "warn" : "neutral"}>{due.tone === "late" ? due.text : (by?.text ?? `Verify by ${inSentence(dateTime(event.due_at, tz))}`)}</Badge>
          ) : null}
          {!readOnly ? (
            <Badge>
              <Timer className="h-3 w-3" />
              <span className="hidden sm:inline">Review time </span>{clock(event.review_ms + elapsed)}
            </Badge>
          ) : null}
          {!preparing ? (
            // Delete stands apart, so a hand that slips does not land on it.
            <span className="flex gap-6 pr-3">
              <Button size="sm" variant="ghost" onClick={() => (quiet ? setMisfiled("move") : openEdit())}>
                Wrong client
              </Button>
              <Button size="sm" variant="ghost" onClick={() => (quiet ? setMisfiled("delete") : openEdit())}>
                Delete
              </Button>
            </span>
          ) : null}
          <IconButton label="Keyboard shortcuts" onClick={() => setShowKeys(true)}>
            <CircleHelp className="h-4 w-4" />
          </IconButton>
        </div>
        {detail.lead_answer ? (
          <p className="mt-3 rounded-lg bg-accent-soft px-3 py-2 text-[13px] text-ink [overflow-wrap:anywhere]">
            <span className="font-semibold">{detail.lead_answer.by}:</span> {detail.lead_answer.text}
          </p>
        ) : null}
        {event.status === "submitted" ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-ok-soft px-3 py-2 text-[13px] text-ok">
            <Check className="h-4 w-4" />
            <span className="flex-1 tabular-nums">Submitted {inSentence(dateTime(event.submitted_at, tz))}</span>
            <Button size="sm" onClick={() => nav.go("preview", { id: detail.project.id })}>
              See what {first} sees
            </Button>
            {detail.canReopen ? (
              <Button size="sm" busy={busy} onClick={reopen}>
                Reopen to edit
              </Button>
            ) : (
              <span className="text-ink-3">It can no longer be reopened.</span>
            )}
            {problems.reopen ? (
              <span role="alert" className="w-full text-bad">
                {problems.reopen}
              </span>
            ) : null}
          </div>
        ) : event.status === "escalated" ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn">
            <Flag className="h-4 w-4" />
            <span className="flex-1">Escalated: {event.escalation_note}</span>
            {answers ? (
              <AnswerButton
                detail={detail}
                onDone={async () => {
                  await load();
                  nav.refreshCounts();
                }}
              />
            ) : (
              <Button size="sm" busy={busy} onClick={reopen}>
                Reopen
              </Button>
            )}
            {problems.reopen ? (
              <span role="alert" className="w-full text-bad">
                {problems.reopen}
              </span>
            ) : null}
          </div>
        ) : event.status === "failed" ? (
          <ErrorNote className="mt-3" message={!event.error || event.error === NOT_FINISHED ? `${event.error ?? "This could not be prepared."} Try again from Conversations.` : event.error} />
        ) : preparing ? (
          <p role="status" className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
            <Loader2 className="h-4 w-4 animate-spin text-ink-3" aria-hidden />
            Being prepared. The notes show here when they are ready.
          </p>
        ) : (
          <div id="verify-checks" className={cx("-mx-2 mt-2 rounded-lg px-2 py-1", nudge && !checksDone && "flash ring-2 ring-warn")}>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
              <span className={cx("font-semibold", checksDone ? "text-ok" : "text-ink")}>Confirm before you submit</span>
              {shownChecks.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center gap-2 pointer-coarse:min-h-11">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#177245]" checked={!!checks[c.key]} onChange={(e) => setCheck(c.key, e.target.checked)} />
                  <span className={cx("font-medium", checks[c.key] ? "text-ink" : "text-ink-2")}>{c.label}</span>
                  {checks[c.key] && checks.by?.[c.key] && checks.by[c.key] !== myFirst ? <span className="text-ink-3">Ticked by {checks.by[c.key]}</span> : null}
                </label>
              ))}
              {problems.checks ? (
                <span role="alert" className="text-bad">
                  {problems.checks}
                </span>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="grid flex-1 grid-rows-[55dvh_auto] lg:min-h-0 lg:grid-cols-2 lg:grid-rows-1">
        {/* Transcript */}
        <section aria-label="Transcript" className="flex min-h-0 flex-col border-b border-line bg-white lg:border-b-0 lg:border-r">
          {typedNote ? null : (
            <div className="space-y-2 border-b border-line px-4 py-2.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-3" />
                  <Input
                    ref={searchRef}
                    aria-label="Search transcript"
                    className="!pl-8"
                    placeholder="Search transcript"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" || composing(e) || hits.length === 0) return;
                      atHit.current = (atHit.current + 1) % hits.length;
                      jump(hits[atHit.current], null);
                    }}
                  />
                </div>
                {needle ? <span className="text-xs tabular-nums text-ink-3">{plural(hits.length, "line")}</span> : null}
              </div>
              {speakers.length ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {speakers.map((raw) =>
                    renaming === raw ? (
                      <Input
                        key={raw}
                        autoFocus
                        aria-label={`Name for ${raw}`}
                        defaultValue={speakerMap[raw] ?? ""}
                        placeholder={raw}
                        className="!h-7 !w-36 !text-xs"
                        onBlur={(e) => renameSpeaker(raw, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !composing(e)) (e.target as HTMLInputElement).blur();
                          if (e.key === "Escape" && !composing(e)) setRenaming(null);
                        }}
                      />
                    ) : (
                      <button key={raw} disabled={readOnly} onClick={() => setRenaming(raw)} title="Rename this speaker" className="inline-flex h-7 items-center gap-1 rounded-full border border-control px-2.5 text-xs text-ink-2 hover:bg-page disabled:border-line">
                        {speakerMap[raw] && speakerMap[raw] !== raw ? (
                          <>
                            <span className="text-ink-3">{raw} =</span> <span className="font-medium text-ink">{speakerMap[raw]}</span>
                          </>
                        ) : (
                          raw
                        )}
                        {!readOnly ? <Pencil className="h-3 w-3 text-ink-3" /> : null}
                      </button>
                    ),
                  )}
                  {problems.speakers ? (
                    <span role="alert" className="text-[13px] text-bad">
                      {problems.speakers}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {detail.audioUrl ? <audio ref={audioRef} controls preload="metadata" src={detail.audioUrl} className="h-9 w-full" /> : null}
            </div>
          )}
          <div ref={transcriptRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {detail.lines.length === 0 && !preparing ? <p className="p-4 text-[13px] text-ink-3">This conversation has no transcript.</p> : null}
            {detail.lines.map((l) => {
              const isSelected = selected.includes(l.id);
              // The lines the note in hand rests on carry the same blue as that note's frame.
              const proof = proofIds.includes(l.id);
              return (
                <div
                  key={l.id}
                  id={`line-${l.id}`}
                  className={cx("group flex gap-2 rounded-md px-2 py-1.5", hot === l.id && "flash", isSelected ? "bg-accent-soft" : proof && "bg-page", proof && "shadow-[inset_3px_0_0_var(--color-accent)]")}
                >
                  {!readOnly ? (
                    <input
                      type="checkbox"
                      aria-label={`Select line ${l.idx + 1}`}
                      className={cx("mt-1 h-3.5 w-3.5 shrink-0 accent-accent", isSelected || problems.lines ? "" : "lg:opacity-0 lg:focus:opacity-100 lg:group-hover:opacity-100")}
                      checked={isSelected}
                      onChange={(e) => {
                        setSelected((cur) => (e.target.checked ? [...cur, l.id].slice(-4) : cur.filter((id) => id !== l.id)));
                      }}
                    />
                  ) : null}
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="flex items-baseline gap-2 text-xs empty:hidden">
                      {nameOf(l.speaker) ? <span className="font-semibold text-ink-2">{nameOf(l.speaker)}</span> : null}
                      {l.start_ms !== null ? (
                        <button
                          className="font-mono text-ink-3 hover:text-accent"
                          title={detail.audioUrl ? "Play from here" : undefined}
                          onClick={() => {
                            if (audioRef.current) {
                              audioRef.current.currentTime = (l.start_ms ?? 0) / 1000;
                              audioRef.current.play().catch(() => {});
                            }
                          }}
                        >
                          {clock(l.start_ms)}
                        </button>
                      ) : null}
                    </div>
                    <div className="text-ink">{needle ? foundIn(l.text, needle).map((p, i) => (p.found ? <mark key={i} className="rounded-sm bg-found text-ink">{p.text}</mark> : p.text)) : l.text}</div>
                  </div>
                </div>
              );
            })}
          </div>
          {!readOnly ? (
            <div className="border-t border-line px-4 py-2.5">
              {adding ? (
                <div data-editing="adding" className="space-y-2">
                  <div className="flex gap-2">
                    <Select aria-label="Section" className="!w-44 shrink-0" value={adding.section} onChange={(e) => setAdding({ ...adding, section: e.target.value as Section })}>
                      {SECTIONS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </Select>
                    <Input
                      autoFocus
                      maxLength={400}
                      aria-label="Note"
                      aria-invalid={problems.adding ? true : undefined}
                      placeholder="Write the note in one sentence"
                      value={adding.statement}
                      onChange={(e) => {
                        say("adding", null);
                        setAdding({ ...adding, statement: e.target.value });
                      }}
                      onKeyDown={(e) => {
                        if (composing(e)) return;
                        if (e.key === "Enter") void addFact();
                        else if (e.key === "Escape" && !adding.statement.trim()) {
                          e.stopPropagation();
                          setAdding(null);
                        }
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    {problems.adding ? (
                      <span role="alert" className="mr-auto text-[13px] text-bad">
                        {problems.adding}
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      onClick={() => {
                        say("adding", null);
                        dropForm(typist, "add", eventId);
                        setAdding(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" busy={busy} onClick={addFact}>
                      Add note
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-end gap-3">
                  {problems.lines ? (
                    <span role="alert" className="text-[13px] text-bad">
                      {problems.lines}
                    </span>
                  ) : selected.length === 4 ? (
                    <span className="hidden text-[13px] text-ink-3 sm:inline">4 lines is the most.</span>
                  ) : null}
                  <div className="flex shrink-0 gap-2">
                    {selected.length ? (
                      <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                        Clear
                      </Button>
                    ) : null}
                    <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => (selected.length ? setAdding({ id: crypto.randomUUID(), section: "decisions", statement: "" }) : say("lines", "Tick the lines that say it."))}>
                      {selected.length ? `Add note from ${plural(selected.length, "line")}` : "Add note"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>

        {/* Notes */}
        <section aria-label="Notes" className="flex min-h-0 flex-col">
          <div data-notes className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <div className={cx("mb-4 rounded-lg bg-white px-3 py-2 ring-1 ring-line", preparing && "hidden")}>
              <div className="flex min-h-8 items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-ink">Summary</h2>
                {!readOnly && summaryDraft === null ? (
                  <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => editSummary(summary)}>
                    Edit
                  </Button>
                ) : null}
              </div>
              {summaryDraft !== null ? (
                <div data-editing="summary" className="mt-1 space-y-2" onKeyDown={(e) => formKeys(e, saveSummary, closeSummary, summaryDraft.trim() !== summary.trim())}>
                  <Textarea
                    autoFocus
                    rows={3}
                    maxLength={800}
                    aria-label="Summary"
                    value={summaryDraft}
                    onChange={(e) => {
                      say("summary", null);
                      setSummaryDraft(e.target.value);
                    }}
                  />
                  <div className="flex items-center justify-end gap-2">
                    {problems.summary ? (
                      <span role="alert" className="mr-auto text-[13px] text-bad">
                        {problems.summary}
                      </span>
                    ) : null}
                    <Button size="sm" onClick={closeSummary}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" onClick={saveSummary}>
                      Save summary
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className={cx("pb-1 text-[13px]", summary ? "text-ink-2" : "text-ink-3")}>{summary ? <Marked text={summary} words={[...guessed, ...missing.map((x) => x.replace(/[.$*+?^(){}|[\]\\]/g, "\\$&"))]} /> : "No summary yet."}</p>
                  {guessed.length ? <p className="pb-1 text-[13px] text-warn">{nobodySaid(guessed)}</p> : null}
                  {missing.map((x) => (
                    <p key={x} className="pb-1 text-[13px] text-warn">{inNone(x)}</p>
                  ))}
                  {olderThanCorrection ? <p className="pb-1 text-[13px] text-ink-3">Written before {first}&apos;s correction.</p> : null}
                </>
              )}
            </div>
            {facts.length === 0 && !preparing && event.status !== "failed" ? (
              <div className="rounded-xl border border-dashed border-line-strong bg-white p-6 text-center">
                <div className="font-semibold">No notes from this conversation</div>
              </div>
            ) : null}
            {SECTIONS.map((s) => {
              const gone = (f: Fact) => hidden.includes(`fact:${f.id}`);
              // A note whose removal went through has no line left. One that can still be put back has.
              const rows = listed.filter((f) => f.section === s.key && (!gone(f) || waiting(`fact:${f.id}`)));
              if (rows.length === 0) return null;
              const count = rows.filter((f) => !gone(f)).length;
              return (
                <div key={s.key} className="mb-4">
                  <h2 className="mb-2 text-[13px] font-semibold text-ink">
                    {s.label} {count ? <span className="ml-0.5 font-normal tabular-nums text-ink-3">{count}</span> : null}
                  </h2>
                  <div className="space-y-2">
                    {rows.map((f) => {
                      if (gone(f))
                        return (
                          <UndoLine key={f.id} clock={undoClockOf(`fact:${f.id}`)} role="status" className="flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-line-strong px-3.5 text-[13px] text-ink-3">
                            <span className="font-medium text-ink-2">Removed</span>
                            <span className="min-w-0 flex-1 truncate">{f.statement}</span>
                            <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => putBack(f)}>
                              Undo
                            </Button>
                          </UndoLine>
                        );
                      const focused = f.id === focusId;
                      const editing = editId === f.id && draft;
                      const canTask = TASK_SECTIONS.includes(editing && draft ? draft.section : f.section);
                      const done = f.verdict !== "pending";
                      const words = wordsFor(f.section);
                      const given = detail.handed_over?.find((h) => h.id === f.id);
                      const offered = (days: string[]) =>
                        days.map((d) => (
                          <button key={d} className="btn rounded-full border border-control px-2.5 py-0.5 text-xs tabular-nums text-ink-2 hover:border-ink-3 pointer-coarse:min-h-11 pointer-coarse:px-3.5" onClick={() => saveDay(f, d)}>
                            {dayName(d)}
                          </button>
                        ));
                      const unsure = isUnsure(f) && !isReworded(f) && !done;
                      const guesses = readOnly || f.verdict === "declined" ? { note: [], ticket: [] } : guessedOn(f, context);
                      // A question may ask which day it is.
                      const undated = !readOnly && f.verdict === "pending" && f.section !== "questions" ? dayMissing(f.statement) : null;
                      // The bulk button leaves this note out and no line of its own says why, so the eye is sent to it.
                      const closer = !unsure && !done && !readOnly && f.origin === "ai" && f.section !== "questions" && !isReworded(f) && !saidNotTrue(f) && !clear.includes(f.id) && !lacksDay(f) && otherDays(f, saidOn).length === 0 && !guesses.note.length && !guesses.ticket.length && !stillSays(f, facts, saidOn);
                      const why = undated ? writeTheDay(undated) : unsure || closer ? whyClosely(f, context, saidOn, facts.filter((x) => x.verdict !== "declined" && x.section !== "questions").map((x) => x.statement)) : null;
                      // A source of one line stands beside the notes as it is.
                      const quotes = f.evidence.length && detail.lines.length > 1 ? (
                        <div className="space-y-1.5">
                          {quotesFor(f.evidence, f.statement).map((ev) => (
                            <QuoteLine key={ev.line_id} ev={ev} note={f.statement} context={context} speaker={nameOf(ev.speaker)} onJump={() => jump(ev.line_id, ev.start_ms)} />
                          ))}
                        </div>
                      ) : null;
                      const problem = problems[f.id] ? (
                        <span role="alert" className="block text-[13px] text-bad">
                          {problems[f.id]}
                        </span>
                      ) : null;
                      return (
                        <div
                          key={f.id}
                          id={`fact-${f.id}`}
                          data-place
                          data-pending-fact={!done && !readOnly ? "" : undefined}
                          data-tour={f.id === (facts.find((x) => x.verdict === "pending") ?? facts[0])?.id ? "fact" : undefined}
                          onClickCapture={(e) => {
                            // The notes move up after a decision. The second click of a double click must not decide the one that came under the hand.
                            if (Date.now() - decidedAt.current < 400) e.stopPropagation();
                          }}
                          onClick={() => {
                            if (!movedOn.current) setFocusId(f.id);
                          }}
                          className={cx("scroll-mb-20 scroll-mt-3 rounded-xl border bg-white p-3.5 transition-shadow lg:scroll-mb-3", focused ? "border-accent shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_15%,transparent)]" : "border-line", done && !editing && f.verdict === "declined" && "opacity-60")}
                        >
                          <div className="mb-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                            {f.origin === "va" ? <Badge>{addedBy(f)}</Badge> : f.change_type === "changed" && !namesOldAmount(f) ? <Badge tone="warn" className="!whitespace-normal">{f.changed_from ? changedFrom(f.changed_from) : "Changed"}</Badge> : null}
                            {unsure || closer ? <Badge tone="warn">Check closely</Badge> : null}
                            {f.section === "next_steps" && f.tag && (f.tag !== "Other" || f.subject) ? <Badge tone={f.tag === "User" || isRequest(f) ? "accent" : "neutral"}>{f.subject && !isRequest(f) ? `${f.subject} promised` : promiseKind(f.tag, first)}</Badge> : labelOf(f) && f.tag !== "Other" ? <Badge>{f.tag}</Badge> : null}
                            {f.subject && f.section !== "next_steps" && !f.statement.toLowerCase().startsWith(f.subject.toLowerCase()) ? <Badge>{f.subject}</Badge> : null}
                          </div>

                          {editing ? (
                            <div data-editing={f.id} className="space-y-3" onKeyDown={(e) => formKeys(e, () => void saveEdit(f), cancelEdit, JSON.stringify(draft) !== JSON.stringify(toDraft(f)))}>
                              <Textarea
                                autoFocus
                                rows={3}
                                maxLength={400}
                                aria-label="Note"
                                value={draft.statement}
                                onChange={(e) => {
                                  say(f.id, null);
                                  setDraft({ ...draft, statement: e.target.value });
                                }}
                              />
                              {draft.statement.length > 340 ? <p className="text-xs tabular-nums text-ink-3">{plural(400 - draft.statement.length, "character")} left</p> : null}
                              {quotes}
                              {more ? (
                                <>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <Field label="Section" className={SECTION_TAGS[draft.section] && SUBJECT_LABEL[draft.section] ? "sm:col-span-2" : undefined}>
                                      <Select value={draft.section} onChange={(e) => setDraft({ ...draft, section: e.target.value as Section, tag: "" })}>
                                        {SECTIONS.map((sec) => (
                                          <option key={sec.key} value={sec.key}>
                                            {sec.label}
                                          </option>
                                        ))}
                                      </Select>
                                    </Field>
                                    {SECTION_TAGS[draft.section] ? (
                                      <Field label="Label">
                                        <Select value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })}>
                                          <option value="">None</option>
                                          {(SECTION_TAGS[draft.section] ?? []).map((t) => (
                                            <option key={t} value={t}>
                                              {draft.section === "next_steps" ? promiseKind(t, first) : t}
                                            </option>
                                          ))}
                                        </Select>
                                      </Field>
                                    ) : null}
                                    {SUBJECT_LABEL[draft.section] && !(draft.section === "next_steps" && draft.tag === "Request") ? (
                                      <Field label={SUBJECT_LABEL[draft.section] ?? ""}>
                                        <Input maxLength={80} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
                                      </Field>
                                    ) : null}
                                  </div>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <Field label="Follow up on">
                                        <Input
                                          type="date"
                                          min="2000-01-01"
                                          max="2099-12-31"
                                          value={draft.follow_up_date}
                                          onChange={(e) => {
                                            if (problems[f.id] === NO_DATE) say(f.id, null);
                                            setDraft({ ...draft, follow_up_date: e.target.value });
                                          }}
                                        />
                                      </Field>
                                      {problems[f.id] === NO_DATE ? <div className="mt-1">{problem}</div> : null}
                                    </div>
                                    <Field label="Or follow up when">
                                      <Input placeholder="Lender sends pre-approval" value={draft.follow_up_condition} onChange={(e) => setDraft({ ...draft, follow_up_condition: e.target.value })} />
                                    </Field>
                                  </div>
                                  {canTask ? (
                                    <div className="space-y-2">
                                      <label className="flex items-center gap-2 text-[13px] font-medium">
                                        <input type="checkbox" className="h-4 w-4 accent-[#0d0d0d]" checked={draft.withTask} onChange={(e) => setDraft({ ...draft, withTask: e.target.checked })} />
                                        {detail.ticketed?.includes(f.id) ? "Ticket from this note" : `Suggest a ticket to ${first}`}
                                      </label>
                                      {draft.withTask ? (
                                        <>
                                          <Input
                                            data-ticket-title
                                            aria-label="Ticket title"
                                            placeholder="Compare HOA fees for the three shortlisted condos"
                                            value={draft.task.title}
                                            onChange={(e) => {
                                              say(f.id, null);
                                              setDraft({ ...draft, task: { ...draft.task, title: e.target.value } });
                                            }}
                                          />
                                          <Textarea rows={2} aria-label="Ticket details" placeholder="What it should contain" value={draft.task.description} onChange={(e) => setDraft({ ...draft, task: { ...draft.task, description: e.target.value } })} />
                                          <Select aria-label="Category" value={draft.task.category} onChange={(e) => setDraft({ ...draft, task: { ...draft.task, category: e.target.value } })}>
                                            {TASK_CATEGORIES.map((c) => (
                                              <option key={c}>{c}</option>
                                            ))}
                                          </Select>
                                        </>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </>
                              ) : null}
                              <div className="flex flex-wrap items-center gap-2 bg-white lg:sticky lg:-bottom-3 lg:-mb-3.5 lg:pb-3.5 lg:pt-2">
                                {/* It stands with the buttons, which stay in view when the form is taller than the list. */}
                                {!problem || (more && problems[f.id] === NO_DATE) ? null : <div className="w-full">{problem}</div>}
                                {more ? null : (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="-ml-2"
                                    onClick={() => {
                                      moreByHand.current = true;
                                      setMore(true);
                                    }}
                                  >
                                    {canTask ? "Change section, follow up or ticket" : "Change section or follow up"}
                                  </Button>
                                )}
                                <span className="flex-1" />
                                <Button size="sm" onClick={cancelEdit}>
                                  Cancel
                                </Button>
                                <Button size="sm" variant="primary" onClick={() => saveEdit(f)}>
                                  {wordsFor(draft.section).save}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className={cx("text-[15px] font-medium leading-snug", f.verdict === "declined" && "line-through")}>
                                <Marked text={f.statement} words={guesses.note} />
                              </p>
                              {guesses.note.length ? <p className="mt-1 text-[13px] text-warn">{nobodySaid(guesses.note)}</p> : null}
                              {why ? <p className="mt-1 text-[13px] tabular-nums text-warn">{why}</p> : null}
                              {f.verdict === "pending" && stillSays(f, facts, saidOn) ? <p className="mt-1 text-[13px] tabular-nums text-warn">Still says {stillSays(f, facts, saidOn)}.</p> : null}
                              {saidNotTrue(f) && f.verdict !== "declined" ? <p className="mt-1 text-[13px] text-ink-3">{first} said this is not true.</p> : null}
                              {byUser(f) && !done && !isReworded(f) ? <p className="mt-1 text-[13px] text-ink-3">Corrected by {first}.</p> : null}
                              {isReworded(f) && f.verdict !== "declined" ? <p className="mt-1 text-[13px] text-ink-3">{byUser(f) && !done ? `Corrected by ${first}. ` : ""}Before: {f.ai_statement}</p> : null}
                              {f.follow_up_date || f.follow_up_condition ? (
                                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] tabular-nums text-ink-2">
                                  {f.section === "next_steps" && f.follow_up_date && !f.follow_up_condition ? noteDay(f) : followUpText(f.follow_up_date ? dayName(f.follow_up_date) : null, f.follow_up_condition)}
                                  {readOnly ? null : offered(otherDays(f, saidOn))}
                                </p>
                              ) : null}
                              {!readOnly && lacksDay(f) ? (
                                day?.id === f.id ? (
                                  <div data-day={f.id} className="mt-2 flex flex-wrap items-center gap-2">
                                    <Input
                                      autoFocus
                                      type="date"
                                      aria-label="Day"
                                      className="!h-8 !w-auto tabular-nums pointer-coarse:!h-11"
                                      min="2000-01-01"
                                      max="2099-12-31"
                                      value={day.value}
                                      onChange={(e) => {
                                        say(f.id, null);
                                        setDay({ id: f.id, value: e.target.value });
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") saveDay(f, day.value);
                                        if (e.key === "Escape") {
                                          e.stopPropagation();
                                          setDay(null);
                                        }
                                      }}
                                    />
                                    <Button size="sm" variant={day.value ? "primary" : "outline"} onClick={() => saveDay(f, day.value)}>
                                      Save day
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        say(f.id, null);
                                        setDay(null);
                                      }}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                ) : (
                                  <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-warn">
                                    No day yet
                                    {offered(daysNamed(f.statement, saidOn))}
                                    <button className="font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => setDay({ id: f.id, value: "" })}>
                                      Set the day
                                    </button>
                                  </p>
                                )
                              ) : null}
                              {quotes ? <Quotes open={!done || focused}>{quotes}</Quotes> : null}
                              {/* Only that the note is not true is said above. */}
                              {f.answer && !(saidNotTrue(f) && f.answer.not_right === "no") ? (
                                <div className="mt-2.5 space-y-1 text-sm [overflow-wrap:anywhere]">
                                  {f.answer.question ? (
                                    <p className="text-ink-2">
                                      <span className="font-medium text-ink">Question:</span> {f.answer.question}
                                    </p>
                                  ) : null}
                                  <p>
                                    <span className="font-medium">{first}&apos;s answer:</span> {f.answer.text}
                                  </p>
                                </div>
                              ) : null}
                              {f.verdict === "insufficient" && !f.resolved_at && (!readOnly || event.status === "submitted") ? (
                                asking?.id === f.id ? (
                                  <div data-asking={f.id} className="mt-2.5 flex flex-wrap items-center gap-2">
                                    <Input
                                      // It may come back after a save that failed, while another note is being edited.
                                      autoFocus={!isTyping()}
                                      aria-label={`Question for ${first}`}
                                      placeholder={`Question for ${first}`}
                                      className="!h-8 min-w-40 flex-1 basis-56 pointer-coarse:!h-11"
                                      maxLength={200}
                                      value={asking.value}
                                      onChange={(e) => {
                                        say(f.id, null);
                                        setAsking({ ...asking, value: e.target.value });
                                      }}
                                      onKeyDown={(e) => {
                                        if (composing(e)) return;
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          saveQuestion(f, asking.value);
                                          moveOn(f);
                                        }
                                        if (e.key === "Escape") {
                                          e.stopPropagation();
                                          say(f.id, null);
                                          setAsking(null);
                                        }
                                      }}
                                    />
                                    <Button
                                      size="sm"
                                      variant={askingOpen ? "primary" : "outline"}
                                      onClick={() => {
                                        saveQuestion(f, asking.value);
                                        moveOn(f);
                                      }}
                                    >
                                      Save question
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        say(f.id, null);
                                        setAsking(null);
                                      }}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                ) : (
                                  <p className="mt-2 text-[13px] text-ink-2 [overflow-wrap:anywhere]">
                                    {f.question ? (
                                      <>
                                        <span className="font-medium text-ink">Question:</span> {f.question}{" "}
                                      </>
                                    ) : null}
                                    <button className={cx("font-medium text-accent hover:underline pointer-coarse:min-h-11", f.question && "ml-1")} onClick={() => setAsking({ id: f.id, value: f.question ?? "", was: f.question ?? "" })}>
                                      {f.question ? "Change" : "Add a question"}
                                    </button>
                                    {f.question ? (
                                      <button className="ml-3 font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => saveQuestion(f, "")}>
                                        Remove
                                      </button>
                                    ) : null}
                                  </p>
                                )
                              ) : null}
                              {canTask && f.suggested_task && f.verdict !== "declined" ? (
                                <p className="mt-2 text-[13px] text-ink-2">
                                  <span className="font-medium text-ink">Ticket:</span> <Marked text={f.suggested_task.title} words={guesses.ticket} />
                                  {guesses.ticket.length ? <span className="mt-1 block text-warn">{onlyOnTicket(guesses.ticket)}</span> : null}
                                </p>
                              ) : !readOnly && lacksTicket(f, first) ? (
                                <p className="mt-2 text-[13px] text-ink-3 [overflow-wrap:anywhere]">
                                  {given ? `Delivered ${dayName(toLocalInput(given.at, tz).slice(0, 10))}: ${given.title}` : "No ticket"}
                                  <button className="ml-2 font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => addTicket(f)}>
                                    Suggest a ticket
                                  </button>
                                </p>
                              ) : null}

                              {readOnly ? (
                                done ? (
                                  <div className="mt-2">
                                    <Decided verdict={settled(f) ? "approved" : f.verdict}>{outcome(f)}</Decided>
                                  </div>
                                ) : null
                              ) : (
                                done ? (
                                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
                                    {/* The answer stands where the button was. A second click by mistake lands on words, not on Undo. */}
                                    <Decided verdict={settled(f) ? "approved" : f.verdict}>{outcome(f)}</Decided>
                                    {byUser(f) ? (
                                      // The User's correction counts as it is. The VA can still answer it like any other note.
                                      <Button size="sm" variant="ghost" icon={<Check className="h-3.5 w-3.5" />} onClick={() => approve(f)}>
                                        {words.approve} {focused ? <Key>A</Key> : null}
                                      </Button>
                                    ) : (
                                      <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => takeBack(f)}>
                                        Undo {focused ? <Key>U</Key> : null}
                                      </Button>
                                    )}
                                    {f.verdict !== "declined" ? (
                                      <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => startEdit(f)}>
                                        Edit {focused && byUser(f) ? <Key>E</Key> : null}
                                      </Button>
                                    ) : null}
                                    {byUser(f) ? (
                                      <>
                                        <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => decide(f, "declined")}>
                                          {words.decline} {focused ? <Key>D</Key> : null}
                                        </Button>
                                        <Button size="sm" variant="ghost" icon={<CircleHelp className="h-3.5 w-3.5" />} onClick={() => decide(f, "insufficient")}>
                                          Ask {first} {focused ? <Key>I</Key> : null}
                                        </Button>
                                      </>
                                    ) : null}
                                    {f.origin === "va" ? (
                                      <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => removeFact(f)}>
                                        Remove
                                      </Button>
                                    ) : null}
                                  </div>
                                ) : (
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    {/* One dark button in the list: the next step on the note in hand. */}
                                    {unsure ? (
                                      <Button size="sm" variant={focused && quiet ? "primary" : "outline"} icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => startEdit(f)} title="Fix the wording before you approve.">
                                        {words.edit} {focused ? <Key>E</Key> : null}
                                      </Button>
                                    ) : (
                                      <>
                                        <Button size="sm" variant={focused && quiet ? "primary" : "outline"} icon={<Check className="h-3.5 w-3.5" />} onClick={() => approve(f)}>
                                          {words.approve} {focused ? <Key>A</Key> : null}
                                        </Button>
                                        <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => startEdit(f)}>
                                          Edit {focused ? <Key>E</Key> : null}
                                        </Button>
                                      </>
                                    )}
                                    <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => decide(f, "declined")}>
                                      {words.decline} {focused ? <Key>D</Key> : null}
                                    </Button>
                                    <Button size="sm" variant="ghost" icon={<CircleHelp className="h-3.5 w-3.5" />} onClick={() => decide(f, "insufficient")}>
                                      Ask {first} {focused ? <Key>I</Key> : null}
                                    </Button>
                                  </div>
                                )
                              )}
                              {problem ? <div className="mt-2">{problem}</div> : null}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {detail.openItems?.length ? (
              <SettlesPanel
                items={detail.openItems}
                settles={event.settles ?? []}
                first={first}
                readOnly={readOnly}
                problem={problems.settles}
                onChange={(id, on) => {
                  const over = on && detail.openItems?.some((i) => i.id === id && i.kept) ? id : undefined;
                  setDetail((d) => (d ? { ...d, event: { ...d.event, settles: [...(d.event.settles ?? []).filter((x) => x !== id), ...(on ? [id] : [])] } } : d));
                  unsentTicks.current.set(id, { on, over });
                  void sendTicks();
                }}
              />
            ) : null}
          </div>

          {!readOnly ? (
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t border-line bg-white px-4 py-3 lg:static">
              {/* Escalate sits apart on the left, away from Submit. */}
              <Button
                variant="ghost"
                className="-ml-3"
                onClick={() => {
                  say("escalate", null);
                  setEscalate("");
                }}
              >
                Escalate
              </Button>
              {bulk ? (
                // The answer stands where the button was, with the way back beside it.
                <UndoLine as="span" clock={bulkClock} role="status" className="inline-flex items-center gap-1.5 text-[13px] font-semibold tabular-nums text-ok">
                  <Check className="h-4 w-4" aria-hidden />
                  {plural(bulk.ids.length, "note")} approved
                  <Button size="sm" variant="ghost" className="ml-1" icon={<RotateCcw className="h-3.5 w-3.5" />} busy={bulk.undoing} onClick={() => void undoBulk()}>
                    Undo
                  </Button>
                </UndoLine>
              ) : confident > 0 ? (
                <Button
                  onClick={() => {
                    listedAt.current = Date.now();
                    setListing(true);
                  }}
                >
                  Approve {plural(confident, "clear note")}
                </Button>
              ) : null}
              {problems.bulk && !bulk ? (
                <span role="alert" className="text-[13px] text-bad">
                  {problems.bulk}
                </span>
              ) : null}
              {/* What still stands between the VA and Submit, next to Submit. On a narrow column the two move to their own line together. */}
              <div className="ml-auto flex items-center gap-3">
                <span className={cx("whitespace-nowrap text-[13px] tabular-nums", bulk && "hidden xl:inline", pending === 0 && !checksDone ? "font-medium text-warn" : "text-ink-3")}>
                  {pending > 0 ? `${facts.length - pending} of ${facts.length} decided` : !checksDone ? `${plural(checksLeft, "check")} left to confirm` : facts.length ? `All ${facts.length} decided` : ""}
                </span>
                <Button variant={pending === 0 && quiet ? "primary" : "outline"} disabled={pending > 0} onClick={askSubmit}>
                  Submit
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <Modal
        open={listing}
        onClose={() => setListing(false)}
        title={plural(confident, "clear note")}
        wide
        footer={
          <>
            <Button onClick={() => setListing(false)}>Not yet</Button>
            {/* The Enter that opened the window, still held, must not press this one too. */}
            <Button data-autofocus variant="primary" onKeyDown={(e) => e.repeat && e.preventDefault()} onClick={approveConfident}>
              Approve {plural(confident, "note")}
            </Button>
          </>
        }
      >
        <ul className="space-y-4">
          {facts
            .filter((f) => ready.includes(f.id))
            .map((f) => (
              <li key={f.id} data-clear-note={f.id} className="[overflow-wrap:anywhere]">
                <p className="text-sm font-medium text-ink">{f.statement}</p>
                {quotesFor(f.evidence, f.statement).map((ev) => (
                  <p key={ev.line_id} className="mt-1 text-[13px] text-ink-2">
                    {nameOf(ev.speaker) ? <span className="font-medium text-ink">{nameOf(ev.speaker)} </span> : null}
                    {shownOf(ev.quote, f.statement, context)}
                  </p>
                ))}
              </li>
            ))}
        </ul>
      </Modal>

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Submit to ${first}?`}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>Keep reviewing</Button>
            {/* Until it is known what this cancels, the button waits in its own words. It turns only while it submits. */}
            <Button data-autofocus variant="primary" busy={busy} aria-disabled={busy || cancels === null || undefined} className={cancels === null && !busy ? "cursor-default opacity-50" : undefined} onClick={cancels === null ? undefined : submit}>
              Submit to {first}
            </Button>
          </>
        }
      >
        <div className="space-y-1.5 text-sm tabular-nums text-ink">
          <p>{verified ? `${first} will see ${plural(verified, "verified note")}.` : `${first} will see no verified notes.`}</p>
          {toConfirm ? <p>{`You ask ${first} about ${plural(toConfirm, "note")}.`}</p> : null}
          {toDecide ? <p>{`${plural(toDecide, "ticket goes", "tickets go")} to ${first} to decide.`}</p> : null}
          {cancels?.slice(0, 3).map((title, i) => (
            <p key={i} className="[overflow-wrap:anywhere]">{`This cancels the request "${title}".`}</p>
          ))}
          {cancels && cancels.length > 3 ? <p>{`This cancels ${plural(cancels.length - 3, "more request")}.`}</p> : null}
        </div>
        {(summary && (declined || changed || passing || figures.length)) || unsaid ? (
          <div className="mt-4 text-sm">
            {summary && declined ? <p className="text-ink">Check that the summary does not mention what you declined.</p> : null}
            {summary && changed ? <p className="text-ink">Check that the summary still matches the notes.</p> : null}
            {figures.map((line) => (
              <p key={line} className="text-ink">{line}</p>
            ))}
            {unsaid ? <p className="text-ink">{unsaid}</p> : null}
            {passing ? <p className="text-ink">{`The summary says "${passing}". Write the date.`}</p> : null}
            {summary && (declined || changed || passing || figures.length || guessed.length) ? <p className="mt-1.5 text-[13px] text-ink-2"><Marked text={summary} words={guessed} /></p> : null}
          </div>
        ) : null}
        {problems.submit ? (
          <p role="alert" className="mt-3 text-[13px] text-bad">
            {problems.submit}
          </p>
        ) : null}
      </Modal>

      <Modal
        open={escalate !== null}
        onClose={() => !busy && setEscalate(null)}
        losing={busy ? false : asksToLeave({ words: !!escalate?.trim() })}
        title="Escalate this conversation"
        footer={
          <>
            <Button onClick={() => setEscalate(null)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={doEscalate}>
              Escalate
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">{first} still sees it and reads &quot;Notique is checking this conversation.&quot;</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {[...(isRecorded(event.source) ? ["Not everyone agreed to be recorded", "The recording is too poor to check"] : []), "Bank, card or SSN numbers in it"].map((r) => (
            <button
              key={r}
              onClick={() => {
                say("escalate", null);
                setEscalate(r);
              }}
              className="h-8 rounded-full border border-control px-3 text-[13px] hover:bg-page"
            >
              {r}
            </button>
          ))}
        </div>
        <Field label="Reason" className="mt-3" error={problems.escalate}>
          <Textarea
            rows={3}
            value={escalate ?? ""}
            onChange={(e) => {
              say("escalate", null);
              setEscalate(e.target.value);
            }}
          />
        </Field>
      </Modal>

      <WrongClientDialog
        event={misfiled ? event : null}
        deleting={misfiled === "delete"}
        onClose={() => setMisfiled(null)}
        onMoved={(_, client) => gone(`Moved to ${client}.`)}
        onDeleted={() => gone("Conversation deleted.")}
      />

      <Modal open={showKeys} onClose={() => setShowKeys(false)} title="Keyboard shortcuts">
        <dl className="space-y-2 text-sm">
          {[
            ["J", "Next note"],
            ["K", "Previous note"],
            ["A", "Approve, or still open"],
            ["E", "Edit"],
            ["D", "Decline, or already answered"],
            ["I", `Ask ${first}`],
            ["U", "Undo"],
            ["Enter", "Show the quote in the transcript"],
            ...(typedNote ? [] : [["/", "Search the transcript"]]),
            ["S", "Submit"],
            [typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd Enter" : "Ctrl Enter", "Save what you are typing"],
            ["Esc", "Leave a field"],
          ].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-4">
              <dt className="text-ink-2">{v}</dt>
              <dd>
                <Kbd>{k}</Kbd>
              </dd>
            </div>
          ))}
        </dl>
      </Modal>
    </div>
  );
}
