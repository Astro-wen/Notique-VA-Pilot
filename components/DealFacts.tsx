"use client";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck, CalendarClock, Check, ChevronDown, CircleDashed } from "lucide-react";
import { changedFrom, namesOldAmount, saysAgain } from "@/lib/client/figures";
import { withOldDay } from "@/lib/client/promises";
import { canSayNotRight, isAnswer } from "@/lib/client/asked";
import { clock, dateOnly, dayUnder, inSentence, oldDay, phoneParts, toLocalInput } from "@/lib/client/format";
import { stillSays } from "@/lib/client/summary";
import { OPEN_SECTIONS, PROFILE_GROUPS, type Fact } from "@/lib/types";
import { sentTo } from "@/lib/client/who";
import { Struck } from "./Amounts";
import { FixNote, type Correction, type Fixes } from "./agent/FixNote";
import { correctedByUser, criterion, inUsersWords } from "./criterion";
import { ordered, underTitles } from "./dealNote";
import { AnswerRow, useAnswered } from "./InPlace";
import { Badge, Button, Fold, cx, motionMs } from "./ui";
import { AnsweredNote } from "./va/AnsweredNote";
import { SetDay } from "./va/SetDay";

const TAG_TONE: Record<string, "neutral" | "ok" | "accent" | "bad" | "warn"> = {
  "Deal breaker": "bad",
  Liked: "ok",
  Disliked: "bad",
  Concern: "warn",
  "Ruled out": "bad",
  Pays: "accent",
  "Can veto": "warn",
  Deadline: "warn",
};

/** The short label on an item, for the VA. Commitments say who made the promise, and work asked of the assistant who asked. `user` is the User's name. */
function tagLabel(fact: Fact, user?: string | null): string | null {
  if (fact.section === "next_steps") {
    if (fact.tag === "Request") return `${user?.split(" ")[0] || "User"} asked`;
    if (fact.tag === "User") return `${fact.subject || user?.split(" ")[0] || "User"} promised`;
    if (fact.tag === "Client") return `${fact.subject || "Client"} promised`;
    return fact.subject ? `${fact.subject} promised` : null;
  }
  return fact.tag === "Other" || (fact.section === "needs" && inUsersWords(fact)) ? null : (fact.tag ?? null);
}

/** The words of a note, where a phone number calls. */
const withPhones = (text: string) =>
  phoneParts(text).map((p, i) =>
    p.tel ? (
      <a key={i} href={`tel:${p.tel}`} className="whitespace-nowrap text-accent hover:underline">
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );

/** What a note that nobody has checked yet still says as it was before the User put it right in another one, for the row of the User that shows it. What is struck in the row is not said. */
export const stillIn = (f: Fact, facts: Fact[], tz?: string, change?: string | null): string | null => (f.unverified && f.event_occurred_at ? stillSays(f, facts, toLocalInput(f.event_occurred_at, tz).slice(0, 10), withOldDay(f.statement, f.statement_parts, f.follow_up_condition ? null : oldDay(f, change, tz))) : null);

/**
 * `sourced` is for a note under a heading that already names its conversation: only the quote is left to open.
 * The User reads "Not checked yet" on a note only with `mixed`, when others beside it are checked, and never "Verified".
 * She reads no label either: the sentence says it. Only under Criteria she reads how firm a note is, beside its date. The VA reads a mark only on a note that is not simply verified, and none on one the User said is not true.
 */
export function FactRow({ fact, tz, action, asUser, userName, sourced, mixed = true, change, still, confirm, lineAction, inside, opened = false }: { fact: Fact; /** The quote stands open from the start. */ opened?: boolean; tz?: string; action?: React.ReactNode; /** On a phone this stands at the end of the date line, in place of `action`. */ lineAction?: React.ReactNode; /** Stands under the quote of an opened note. */ inside?: React.ReactNode; asUser?: boolean; userName?: string; sourced?: boolean; mixed?: boolean; /** The line of its request that says what changed. */ change?: string | null; /** What the User put right in another note and this one still says as it was. */ still?: string | null; /** The User is asked about this note: the question stands above it, and the ways to answer above its source. */ confirm?: { question?: React.ReactNode; field?: React.ReactNode; buttons?: React.ReactNode } }) {
  const [open, setOpen] = useState(opened);
  const label = asUser ? null : tagLabel(fact, userName);
  const firm = asUser ? criterion(fact) : null;
  const user = fact.verified_by_name?.split(" ")[0] ?? "User";
  const when = fact.event_occurred_at ? dateOnly(fact.event_occurred_at, tz) : "";
  const old = (asUser || change) && !fact.follow_up_condition ? oldDay(fact, change, tz) : null;
  const changed = fact.change_type === "changed" && !saysAgain(fact) && !(asUser && namesOldAmount(fact));
  const day = dayUnder(fact, tz, !!old);
  // The work of a promise was delivered. Whether the client has it only the User knows, so the promise stays open. For the VA, work the User asked for says it in place of the button.
  const delivered = fact.work_delivered_at && (asUser || !isDelivered(fact)) ? `Delivered ${inSentence(dateOnly(fact.work_delivered_at, tz))}` : null;
  // A row without a quote still tells which conversation it is from.
  const opens = fact.evidence.length > 0 || (!sourced && !!fact.event_title);
  const mark =
    fact.unverified && fact.confirmed_by_user ? (
      // The user put this one right, or confirmed it, and the assistant has not checked the conversation since.
      <span className="inline-flex items-center gap-1 text-xs text-ok pointer-coarse:text-[13px]">
        <BadgeCheck className="h-3.5 w-3.5" />
        {correctedByUser(fact) ? "Corrected" : "Confirmed"} by {asUser ? "you" : user}
      </span>
    ) : fact.unverified && asUser ? (
      mixed ? <span className="text-xs text-ink-3 pointer-coarse:text-[13px]">Not checked yet</span> : null
    ) : fact.unverified ? (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
        <CircleDashed className="h-3.5 w-3.5" />
        {fact.unsure ? "Unverified, less certain" : "Unverified"}
      </span>
    ) : ["approved", "edited"].includes(fact.verdict) && fact.confirmed_by_user ? (
      <span className="inline-flex items-center gap-1 text-xs text-ok pointer-coarse:text-[13px]">
        <BadgeCheck className="h-3.5 w-3.5" />
        {correctedByUser(fact) ? "Corrected" : "Confirmed"} by {asUser ? "you" : user}
      </span>
    ) : null;
  // For the VA everything beside the sentence stands on one line, with the quote at its end. A note with nothing beside it has the quote behind the sentence.
  const beside = !asUser && !!(label || changed || day || delivered || mark);
  const quote =
    !asUser && opens ? (
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className={cx("btn rounded text-[13px] font-normal text-accent hover:underline pointer-coarse:min-h-11 pointer-coarse:px-1", !beside && "ml-1")}>
        {fact.evidence.length ? "Quote" : "Source"}
      </button>
    ) : null;
  const chevron = <ChevronDown className={cx("h-3 w-3 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />;
  return (
    // On a phone the action sits under the note, so the note keeps the full width.
    <div className="py-3 sm:flex sm:items-start sm:gap-3">
      <div className="min-w-0 flex-1">
        {confirm?.question ? <p className="mb-1 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{confirm.question}</p> : null}
        <p className={cx("text-[15px] leading-snug", confirm?.question ? "text-ink-2" : confirm && fact.section === "questions" ? "font-semibold" : "font-medium")}>
          {withOldDay(fact.statement, fact.statement_parts, old).map((part, i) => (part.now !== undefined ? <Struck key={i} part={part} /> : asUser ? withPhones(part.text) : part.text))}
          {quote && !beside ? <> {quote}</> : null}
        </p>
        {/* What the User put in its place can be half a sentence. */}
        {!asUser && fact.confirmed_by_user && fact.corrected_from && fact.corrected_from.trim() !== fact.statement.trim() ? <p className="mt-1 text-[13px] text-ink-3 [overflow-wrap:anywhere]">Before: {fact.corrected_from}</p> : null}
        {still ? <p className="mt-1 text-[13px] tabular-nums text-warn pointer-coarse:text-sm">Still says {still}.</p> : null}
        {fact.answer && asUser ? <p className="mt-1 text-[15px] leading-snug [overflow-wrap:anywhere]">You {fact.answer.not_right ? "said" : "answered"}: {fact.answer.text}</p> : null}
        {fact.answer && !asUser ? (
          <div className="mt-1.5 text-sm [overflow-wrap:anywhere]">
            {fact.answer.question ? <p className="text-ink-2">{fact.answer.question}</p> : null}
            <p className="font-medium">
              {userName ?? "User"} {fact.answer.not_right ? "said" : "answered"}: {fact.answer.text}
            </p>
          </div>
        ) : null}
        {beside || changed ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            {label ? <Badge tone={TAG_TONE[fact.tag ?? ""] ?? (fact.section === "next_steps" && (fact.tag === "User" || fact.tag === "Request") ? "accent" : "neutral")}>{label}</Badge> : null}
            {changed ? (
              <Badge tone="warn" className="!whitespace-normal pointer-coarse:text-[13px]">
                {fact.changed_from ? changedFrom(fact.changed_from) : "Updated"}
              </Badge>
            ) : null}
            {beside ? (
              <>
                {day ? <span className="text-[13px] tabular-nums text-ink-2">{day}</span> : null}
                {delivered ? <span className="text-[13px] tabular-nums text-ink-2">{delivered}</span> : null}
                {mark}
                {quote}
              </>
            ) : null}
          </div>
        ) : null}
        {asUser && (day || delivered) ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-ink-3" />
            <span className="flex flex-wrap gap-x-3">
              {day ? <span>{day}</span> : null}
              {delivered ? <span>{delivered}</span> : null}
            </span>
          </p>
        ) : null}
        {confirm?.field ? <div className="mt-2.5">{confirm.field}</div> : null}
        {asUser && (confirm?.buttons || lineAction || opens || firm || mark) ? (
          <div className={cx("flex flex-wrap items-center gap-x-3", confirm ? "mt-2.5" : "mt-1 gap-y-1.5")}>
            {confirm?.buttons}
            {opens ? (
              <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={sourced || !when ? undefined : `${when}, source`} className={cx("btn -mx-1 inline-flex h-7 items-center gap-1 rounded-md px-1 text-[13px] tabular-nums pointer-coarse:h-11 pointer-coarse:text-sm", sourced || !when ? "text-accent hover:underline" : "text-ink-3 hover:text-ink", confirm ? "pointer-coarse:-my-1" : "pointer-coarse:-my-2")}>
                {!sourced && when ? when : fact.evidence.length ? (open ? "Hide what was said" : "Show what was said") : "Source"}
                {chevron}
              </button>
            ) : null}
            {firm ? <span className="text-[13px] text-ink-2 pointer-coarse:text-sm">{firm}</span> : null}
            {mark}
            {lineAction ? <span className="ml-auto sm:hidden">{lineAction}</span> : null}
          </div>
        ) : null}
        <Fold open={open} enter>
          <div className={cx("space-y-1.5", asUser ? "pt-1" : "pt-2")}>
            {!sourced && fact.event_title ? <p className="text-[13px] font-medium text-ink-2 [overflow-wrap:anywhere] pointer-coarse:text-sm">{asUser || !when ? fact.event_title : `${fact.event_title}, ${when}`}</p> : null}
            {asUser && fact.answer?.question ? <p className="text-[13px] text-ink-2 [overflow-wrap:anywhere] pointer-coarse:text-sm">You were asked: {fact.answer.question}</p> : null}
            {fact.evidence.map((ev, i) => (
              <blockquote key={i} className="rounded-lg bg-page px-3 py-2 text-[13px] text-ink-2 pointer-coarse:text-sm">
                <span className="font-medium text-ink">{ev.speaker}</span>
                {ev.start_ms !== null ? <span className="ml-1.5 font-mono text-xs text-ink-3">{clock(ev.start_ms)}</span> : null}
                <span className="block">{ev.quote}</span>
              </blockquote>
            ))}
            {inside}
          </div>
        </Fold>
      </div>
      {action ? <div className={cx("mt-2.5 shrink-0 sm:mt-0", !!lineAction && "hidden sm:block")}>{action}</div> : null}
    </div>
  );
}

/** Work the User asked for is done once its ticket is delivered. A promise still has to reach the client. */
const isDelivered = (f: Fact) => f.tag === "Request" && !!f.work_delivered_at;

/** What she corrects: the note, or what she said or answered herself while her assistant has not settled that. An answer has no day. */
const asSaid = (f: Fact): Fact => (isAnswer(f) ? { ...f, section: "questions", statement: f.answer?.text ?? "", follow_up_date: null, answer: null } : f.answer?.not_right === "words" ? { ...f, statement: f.answer.text, follow_up_date: f.answer.day === undefined ? f.follow_up_date : f.answer.day } : f);

/** Nothing should move by itself on this device. */
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How long Undo stays beside what she just said about a note. */
const UNDO_MS = 8000;

/** What the User says about a note by herself: what is right, or that nothing in it is. */
export interface NotRight {
  fixes: Fixes;
  /** Her assistant's first name. */
  vaName: string | null;
  /** Saves what is right, or null for not true. Both resolve once the page shows it, and throw with a sentence for the person. `back`: they were the words of the note, so what she had said is taken back. */
  say: (fact: Fact, to: Correction | null) => Promise<unknown>;
  undo: (fact: Fact) => Promise<unknown>;
}

/** What she promised comes first for the User. The rest keeps its order. */
const USER_GROUPS = [...PROFILE_GROUPS].sort((a, b) => Number(b.key === "next_steps") - Number(a.key === "next_steps"));
/** For the VA the promises, the price and the homes. The rest keeps its order. */
const VA_FIRST = ["next_steps", "budget", "properties"];
const VA_GROUPS = [...VA_FIRST.flatMap((key) => PROFILE_GROUPS.filter((g) => g.key === key)), ...PROFILE_GROUPS.filter((g) => !VA_FIRST.includes(g.key))];

/**
 * The client profile grouped by section. Shared by the VA profile and the user view.
 * With `resolveInPlace` an open item is closed where it stands: the row gives way to one line with Undo.
 * With `collapsible` the sections are the rows of one card and open on demand.
 * `mixed` is false when the page already says, once, that nothing here is checked yet.
 */
export function DealFacts({
  facts,
  tz,
  resolveInPlace,
  asUser,
  userName,
  collapsible,
  mixed,
  changes,
  replies = [],
  settle,
  notRight,
  stillOpen,
  setDay,
  movable,
  addAnswer,
  at,
}: {
  facts: Fact[];
  /** The note the page was opened at. Its section stands open. */
  at?: string | null;
  tz?: string;
  /** Closes the item, or with `undo` opens it again, and resolves once the page shows it. Throws with a sentence for the person. */
  resolveInPlace?: (fact: Fact, undo: boolean) => Promise<unknown>;
  asUser?: boolean;
  /** The User's name, for the VA: "Morgan asked". */
  userName?: string;
  collapsible?: boolean;
  mixed?: boolean;
  /** The line of the request of a promise that says what changed, by note. */
  changes?: Map<string, string | null>;
  /** The notes the User answered in her own words. They stay in their section. On her own page an open question goes to the end. */
  replies?: Fact[];
  /** For the VA: what stands under such a note to settle it. `close` marks it resolved. */
  settle?: (fact: Fact, how: { busy: boolean; close: () => void }) => React.ReactNode;
  /** For the VA: what the line of a promise that was marked done says of its request, while that is open. */
  stillOpen?: (fact: Fact) => React.ReactNode;
  /** For the VA: an open promise without a day can get one. */
  setDay?: (fact: Fact, day: string | null) => Promise<unknown>;
  /** For the VA: whether the day of this promise can be moved, because its ticket is open. */
  movable?: (fact: Fact) => boolean;
  /** For the VA: what the line of a question that was marked resolved offers beside Undo. `reopen` opens the question again. */
  addAnswer?: (question: string, reopen: () => void) => React.ReactNode;
  /** For the User: an opened note has "Not right". */
  notRight?: NotRight;
}) {
  const answered = useAnswered([...facts, ...replies.filter((f) => !asUser || f.section !== "questions")]);
  const questions = asUser ? replies.filter((f) => f.section === "questions") : [];
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  // It is open without the movement of a tap, so the page can go to the note at once.
  const [arrived] = useState(() => PROFILE_GROUPS.find((g) => g.sections.some((s) => [...facts, ...replies].some((f) => f.id === at && f.section === s)))?.key);
  const [chosen, setChosen] = useState<Record<string, boolean>>(arrived ? { [arrived]: true } : {});
  // A section stands open while a note in it has an open box, so what she typed is in sight. She can still close it.
  const boxed = notRight?.fixes.open;
  useEffect(() => {
    const fact = collapsible && boxed ? [...facts, ...replies].find((f) => f.id === boxed) : null;
    const key = fact && PROFILE_GROUPS.find((g) => g.sections.includes(fact.section))?.key;
    if (!key || chosen[key]) return;
    setChosen((c) => ({ ...c, [key]: true }));
    window.setTimeout(() => document.getElementById(`note-${boxed}`)?.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" }), calm() ? 50 : motionMs("--motion-list-collapse"));
    // Once for each box that opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxed]);
  const unanswered = new Set(answered.open.map((f) => f.id));
  // What she said about a note that stays where it is. The note is kept as it was then, for Undo.
  const [said, setSaid] = useState<{ fact: Fact; text: string } | null>(null);
  const saidFor = useRef(0);
  useEffect(() => () => window.clearTimeout(saidFor.current), []);

  /** Opens or closes a section. One that opens low on the screen comes to the top once its notes are there, so they are not below the edge. */
  function toggle(key: string, open: boolean) {
    setChosen((c) => ({ ...c, [key]: open }));
    const section = document.getElementById(`section-${key}`);
    if (!open || !section || section.getBoundingClientRect().top < window.innerHeight * 0.6) return;
    window.setTimeout(() => section.scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" }), calm() ? 50 : motionMs("--motion-list-collapse"));
  }

  /** Sends what she says about a note, or with null takes it back. A note nobody has checked goes when it is not true. Any other one stays, with her words. */
  async function tell(fact: Fact, to: Correction | "no" | null) {
    if (!notRight || busy) return;
    const { fixes, vaName, say, undo } = notRight;
    if (to && to !== "no") {
      // After "Not true" the sentence as it stands says that it is true after all.
      if (fixes.same(asSaid(fact)) && fact.answer?.not_right !== "no") return fixes.stop(fact.id);
      const missing = fixes.missing(asSaid(fact));
      if (missing) return setFailed({ id: fact.id, message: missing });
    }
    const goes = to === "no" && !!fact.unverified;
    setBusy(`${fact.id}:${to === "no" ? "no" : "say"}`);
    setFailed(null);
    window.clearTimeout(saidFor.current);
    if (goes) answered.hold(fact);
    try {
      const saved = to ? ((await say(fact, to === "no" ? null : to)) as { back?: boolean } | undefined) : await undo(fact).then(() => undefined);
      if (to) fixes.stop(fact.id);
      if (goes) answered.settle(fact.id, "Removed.", () => undo(fact));
      setSaid(to && !goes && !saved?.back ? { fact, text: fact.unverified ? "Saved." : sentTo(vaName) } : null);
      if (to && !goes) saidFor.current = window.setTimeout(() => setSaid(null), UNDO_MS);
    } catch (err) {
      if (goes) answered.release(fact.id);
      setFailed({ id: fact.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function close(fact: Fact) {
    if (!resolveInPlace) return;
    setBusy(fact.id);
    setFailed(null);
    answered.hold(fact);
    const still = fact.section === "next_steps" ? stillOpen?.(fact) : null;
    try {
      await resolveInPlace(fact, false);
      answered.settle(fact.id, fact.section === "next_steps" ? (still ? <>Marked done. {still}</> : "Marked done.") : fact.section === "questions" && !fact.answer && addAnswer ? <>Marked resolved. {addAnswer(fact.statement, () => answered.takeBack(fact.id))}</> : "Marked resolved.", () => resolveInPlace(fact, true));
    } catch (err) {
      answered.release(fact.id);
      setFailed({ id: fact.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const still = (f: Fact) => (asUser ? stillIn(f, facts, tz, changes?.get(f.id)) : null);
  const fixBox = (f: Fact, fixes: Fixes) => (
    <div className="py-3">
      {/* What she answers stays in sight. */}
      {isAnswer(f) ? [f.statement, f.answer?.question].map((said) => (said ? <p key={said} className="mb-1 text-[15px] leading-snug text-ink-2 [overflow-wrap:anywhere]">{said}</p> : null)) : null}
      <p className="mb-2 text-[15px] font-semibold">What is right?</p>
      <FixNote
        fact={asSaid(f)}
        fixes={fixes}
        label="What is right?"
        busy={busy === `${f.id}:say`}
        onTyped={() => setFailed(null)}
        onSave={() => void tell(f, fixes.result(asSaid(f)))}
        onCancel={() => {
          fixes.stop(f.id);
          setFailed(null);
        }}
        beside={
          f.answer?.not_right === "no" || isAnswer(f) ? null : (
            <Button size="sm" variant="ghost" busy={busy === `${f.id}:no`} onClick={() => void tell(f, "no")}>
              Not true
            </Button>
          )
        }
      />
    </div>
  );
  const notRightButton = (f: Fact, fixes: Fixes) => (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-3 !font-normal !text-ink-3"
      onClick={() => {
        if (busy) return;
        setFailed(null);
        fixes.start(f.id);
      }}
    >
      Not right
    </Button>
  );
  const justSaid = (f: Fact) => (
    <Fold open={said?.fact.id === f.id} enter>
      <p className="flex items-center gap-2 pb-3 text-[13px] text-ink-2 pointer-coarse:text-sm" role="status">
        <Check className="h-4 w-4 shrink-0 text-ok" aria-hidden />
        {said?.fact.id === f.id ? said.text : null}
        <Button variant="link" size="sm" busy={busy === `${f.id}:say`} onClick={() => said && void tell(said.fact, null)}>
          Undo
        </Button>
      </p>
    </Fold>
  );
  const notSaved = (f: Fact) =>
    failed?.id === f.id ? (
      <p role="alert" className="-mt-1 pb-3 text-[13px] text-bad pointer-coarse:text-sm">
        {failed.message}
      </p>
    ) : null;

  return (
    <div className={collapsible ? "divide-y divide-line overflow-hidden rounded-xl border border-line bg-white" : "space-y-4"}>
      {(asUser ? USER_GROUPS : VA_GROUPS).map((g) => {
        const rows = ordered(answered.list.filter((f) => g.sections.includes(f.section)), g.sections);
        if (rows.length === 0) return null;
        const count = rows.filter((f) => unanswered.has(f.id)).length;
        const unchecked = rows.filter((f) => f.unverified && !f.confirmed_by_user).length;
        const isOpen = chosen[g.key] ?? !collapsible;
        // Properties read best one home at a time.
        const blocks = g.key === "properties" ? underTitles(rows, (f) => f.subject) : [{ title: null, rows }];
        // The user reads it once, on the note itself.
        const mark = unchecked && !asUser ? <span className="text-xs text-warn">{unchecked === rows.length ? "Unverified" : `${unchecked} unverified`}</span> : null;
        // The VA reads the name of the conversation once when every note here comes from the same one.
        const one = !asUser && rows.length > 1 && rows.every((f) => f.event_id === rows[0].event_id) ? rows[0] : null;
        const notes = blocks.map((b, i) => (
          <div key={b.title ?? i} className={cx(b.title && "pt-3")}>
            {b.title ? <div className="text-[13px] font-semibold text-ink pointer-coarse:text-sm">{b.title}</div> : null}
            <div className="divide-y divide-line">
              {b.rows.map((f) => {
                // She answered, and the VA has not approved or edited the note since.
                const unsettled = !!f.answer && f.verdict === "insufficient";
                // Until then she can put her own words right.
                const canSay = unsettled ? !f.answer?.settled : canSayNotRight(f);
                const canClose = !f.unverified && !unsettled && OPEN_SECTIONS.includes(f.section);
                const say = f.section === "next_steps" ? "Mark done" : "Mark resolved";
                if (!resolveInPlace) return <FactRow key={f.id} fact={f} tz={tz} asUser={asUser} mixed={mixed} change={changes?.get(f.id)} still={still(f)} />;
                return (
                  <AnswerRow key={f.id} answered={answered} row={f}>
                    {(held) => (
                      <div id={`note-${f.id}`} className="-mx-2 rounded-lg px-2">
                        {notRight?.fixes.open === f.id && canSay ? (
                          fixBox(f, notRight.fixes)
                        ) : (
                        <FactRow
                          fact={f}
                          tz={tz}
                          asUser={asUser}
                          userName={userName}
                          sourced={!!one}
                          mixed={mixed}
                          change={changes?.get(f.id)}
                          still={still(f)}
                          inside={notRight && canSay ? notRightButton(f, notRight.fixes) : null}
                          lineAction={
                            asUser && canClose ? (
                              <Button variant="link" size="sm" className="!text-ink-2" busy={busy === f.id} disabled={held} onClick={() => void close(f)}>
                                {say}
                              </Button>
                            ) : null
                          }
                          action={
                            !asUser && isDelivered(f) ? (
                              <span className="inline-flex min-h-8 items-center gap-1.5 text-[13px] tabular-nums text-ok">
                                <Check className="h-3.5 w-3.5" aria-hidden />
                                Delivered {inSentence(dateOnly(f.work_delivered_at, tz))}
                              </span>
                            ) : canClose ? (
                              <Button size="sm" busy={busy === f.id} disabled={held} onClick={() => void close(f)}>
                                {say}
                              </Button>
                            ) : null
                          }
                        />
                        )}
                        {justSaid(f)}
                        {canClose && setDay ? <SetDay fact={f} movable={movable?.(f)} onSave={setDay} /> : null}
                        {unsettled && settle ? settle(f, { busy: held || busy === f.id, close: () => void close(f) }) : null}
                        {notSaved(f)}
                      </div>
                    )}
                  </AnswerRow>
                );
              })}
            </div>
          </div>
        ));
        return (
          <section key={g.key} id={`section-${g.key}`} className={cx("scroll-mt-20", !collapsible && "rounded-xl border border-line bg-white")}>
            {collapsible ? (
              <>
                <SectionRow label={g.label} count={count} mark={mark} open={isOpen} onToggle={() => toggle(g.key, !isOpen)} />
                <Fold open={isOpen} enter={g.key !== arrived}>
                  <div className="px-4">{notes}</div>
                </Fold>
              </>
            ) : (
              <div className="px-4 pt-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-semibold">{g.label}</h3>
                  {mark}
                </div>
                {one?.event_title ? (
                  <p className="mt-0.5 text-xs tabular-nums text-ink-3 [overflow-wrap:anywhere]">
                    {one.event_title}
                    {one.event_occurred_at ? `, ${dateOnly(one.event_occurred_at, tz)}` : ""}
                  </p>
                ) : null}
                {notes}
              </div>
            )}
          </section>
        );
      })}
      {questions.length ? (
        <section id="section-answered" className="scroll-mt-20">
          <SectionRow label="You answered" count={questions.length} open={!!chosen.answered} onToggle={() => toggle("answered", !chosen.answered)} />
          <Fold open={!!chosen.answered} enter>
            <div className="divide-y divide-line px-4">
              {questions.map((f) => (
                <div key={f.id}>
                  {notRight?.fixes.open === f.id && !f.answer?.settled ? (
                    fixBox(f, notRight.fixes)
                  ) : (
                    <>
                      <AnsweredNote note={f.statement} answer={f.answer} tz={tz} />
                      {notRight && !f.answer?.settled ? <div className="-mt-2 pb-1.5">{notRightButton(f, notRight.fixes)}</div> : null}
                    </>
                  )}
                  {justSaid(f)}
                  {notSaved(f)}
                </div>
              ))}
            </div>
          </Fold>
        </section>
      ) : null}
    </div>
  );
}

/** How many closed notes stand at once. Of answers that stand open over the deal only the newest, so the promises stay near the top. */
const DONE_SHOWN = 20;
const ANSWERS_SHOWN = 3;

/** For the VA: the promises, risks and questions that were closed, folded, or with `answers` what the User answered, open from the start. Each can be opened again, and is then back in its place. */
export function DoneNotes({ facts, answers, tz, userName, onResolved }: { facts: Fact[]; /** The heading over the answers. */ answers?: string; tz?: string; userName?: string; /** Opens the note again, or with false closes it, and resolves once the page shows it. */ onResolved: (fact: Fact, undo: boolean) => Promise<unknown> }) {
  const answered = useAnswered(facts);
  const [open, setOpen] = useState(!!answers);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  if (answered.list.length === 0) return null;
  const shown = all ? answered.list : answered.list.slice(0, answers ? ANSWERS_SHOWN : DONE_SHOWN);

  async function openAgain(fact: Fact) {
    if (busy) return;
    setBusy(fact.id);
    setFailed(null);
    answered.hold(fact);
    try {
      await onResolved(fact, true);
      answered.settle(fact.id, "Open again.", () => onResolved(fact, false));
    } catch (err) {
      answered.release(fact.id);
      setFailed({ id: fact.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-white">
      <SectionRow label={answers ?? "Done"} count={answered.open.length} open={open} onToggle={() => setOpen(!open)} />
      <Fold open={open} enter>
        <div className="divide-y divide-line px-4">
          {shown.map((f) => (
            <AnswerRow key={f.id} answered={answered} row={f}>
              {(held) => (
                <>
                  <FactRow
                    fact={f}
                    tz={tz}
                    userName={userName}
                    action={
                      <Button size="sm" busy={busy === f.id} disabled={held} onClick={() => void openAgain(f)}>
                        Open again
                      </Button>
                    }
                  />
                  {failed?.id === f.id ? (
                    <p role="alert" className="-mt-1 pb-3 text-[13px] text-bad">
                      {failed.message}
                    </p>
                  ) : null}
                </>
              )}
            </AnswerRow>
          ))}
          {shown.length < answered.list.length ? (
            <Button variant="link" size="sm" className="my-2" onClick={() => setAll(true)}>
              Show all {answered.list.length}
            </Button>
          ) : null}
        </div>
      </Fold>
    </section>
  );
}

/** The heading of a section that opens on demand. */
function SectionRow({ label, count, mark, open, onToggle }: { label: string; count: number; mark?: React.ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <h3>
      <button className="btn flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left" aria-expanded={open} onClick={onToggle}>
        <span className="min-w-0 flex-1 text-sm font-semibold">
          {label}
          <span className="ml-2 text-[13px] font-normal tabular-nums text-ink-3">{count}</span>
        </span>
        {mark}
        <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
    </h3>
  );
}
