"use client";
import { useState } from "react";
import { BadgeCheck, CalendarClock, Check, ChevronDown, CircleDashed } from "lucide-react";
import { namesOldAmount, saysAgain } from "@/lib/client/figures";
import { clock, dateOnly, dayUnder, inSentence, oldDay } from "@/lib/client/format";
import { OPEN_SECTIONS, PROFILE_GROUPS, type Fact } from "@/lib/types";
import { criterion } from "./criterion";
import { ordered, underTitles } from "./dealNote";
import { AnswerRow, useAnswered } from "./InPlace";
import { Badge, Button, Fold, cx } from "./ui";
import { AnsweredNote } from "./va/AnsweredNote";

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
    if (fact.tag === "User") return `${fact.subject || "User"} promised`;
    if (fact.tag === "Client") return `${fact.subject || "Client"} promised`;
    return fact.subject ? `${fact.subject} promised` : null;
  }
  return fact.tag === "Other" ? null : (fact.tag ?? null);
}

/**
 * `sourced` is for a note under a heading that already names its conversation: only the quote is left to open.
 * The User reads "Unverified" on a note only with `mixed`, when others beside it are checked, and never "Verified".
 * She reads no label either: the sentence says it. Only under Criteria she reads how firm a note is, beside its date. The VA reads a mark only on a note that is not simply verified, and none on one the User said is not true.
 */
export function FactRow({ fact, tz, action, asUser, userName, sourced, mixed = true, change, confirm, lineAction }: { fact: Fact; tz?: string; action?: React.ReactNode; /** On a phone this stands at the end of the date line, in place of `action`. */ lineAction?: React.ReactNode; asUser?: boolean; userName?: string; sourced?: boolean; mixed?: boolean; /** The line of its request that says what changed, for the User. */ change?: string | null; /** The User is asked about this note: the question stands above it, and the ways to answer above its source. */ confirm?: { question?: React.ReactNode; field?: React.ReactNode; buttons?: React.ReactNode } }) {
  const [open, setOpen] = useState(false);
  const label = asUser ? null : tagLabel(fact, userName);
  const firm = asUser ? criterion(fact) : null;
  const user = fact.verified_by_name?.split(" ")[0] ?? "User";
  const when = fact.event_occurred_at ? dateOnly(fact.event_occurred_at, tz) : "";
  const old = asUser && !fact.follow_up_condition ? oldDay(fact, change, tz) : null;
  const changed = fact.change_type === "changed" && !saysAgain(fact) && !(asUser && namesOldAmount(fact));
  const day = dayUnder(fact, tz, !!old);
  // The work of a promise was delivered. Whether the client has it only the User knows, so the promise stays open. For the VA, work the User asked for says it in place of the button.
  const delivered = fact.work_delivered_at && (asUser || !isDelivered(fact)) ? `Delivered ${inSentence(dateOnly(fact.work_delivered_at, tz))}` : null;
  // A row without a quote still tells which conversation it is from.
  const opens = fact.evidence.length > 0 || (!sourced && !!fact.event_title);
  const mark =
    fact.unverified && fact.confirmed_by_user ? (
      // The user put this one right before the assistant checked the conversation.
      <span className="inline-flex items-center gap-1 text-xs text-ok pointer-coarse:text-[13px]">
        <BadgeCheck className="h-3.5 w-3.5" />
        {asUser ? "Corrected by you" : `Corrected by ${user}`}
      </span>
    ) : fact.unverified && asUser ? (
      mixed ? <span className="text-xs text-ink-3 pointer-coarse:text-[13px]">Unverified</span> : null
    ) : fact.unverified ? (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
        <CircleDashed className="h-3.5 w-3.5" />
        {fact.unsure ? "Unverified, less certain" : "Unverified"}
      </span>
    ) : ["approved", "edited"].includes(fact.verdict) && fact.confirmed_by_user ? (
      <span className="inline-flex items-center gap-1 text-xs text-ok pointer-coarse:text-[13px]">
        <BadgeCheck className="h-3.5 w-3.5" />
        {asUser ? "Confirmed by you" : `Confirmed by ${user}`}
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
          {old ? (
            <>
              {fact.statement.slice(0, old.start)}
              <s className="text-ink-3">{fact.statement.slice(old.start, old.end)}</s>
              {fact.statement.slice(old.end)}
            </>
          ) : (
            fact.statement
          )}
          {quote && !beside ? <> {quote}</> : null}
        </p>
        {fact.answer && asUser ? <p className="mt-1 text-[15px] leading-snug [overflow-wrap:anywhere]">You answered: {fact.answer.text}</p> : null}
        {fact.answer && !asUser ? (
          <div className="mt-1.5 text-sm [overflow-wrap:anywhere]">
            {fact.answer.question ? <p className="text-ink-2">{fact.answer.question}</p> : null}
            <p className="font-medium">
              {userName ?? "User"} answered: {fact.answer.text}
            </p>
          </div>
        ) : null}
        {beside || changed ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            {label ? <Badge tone={TAG_TONE[fact.tag ?? ""] ?? (fact.section === "next_steps" && (fact.tag === "User" || fact.tag === "Request") ? "accent" : "neutral")}>{label}</Badge> : null}
            {changed ? (
              <Badge tone="warn" className="!whitespace-normal pointer-coarse:text-[13px]">
                {fact.changed_from ? `Changed from ${fact.changed_from}` : "Updated"}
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
              <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={sourced || !when ? undefined : `${when}, source`} className={cx("btn -mx-1 inline-flex h-7 items-center gap-1 rounded-md px-1 text-[13px] tabular-nums text-ink-3 hover:text-ink pointer-coarse:h-11 pointer-coarse:text-sm", confirm ? "pointer-coarse:-my-1" : "pointer-coarse:-my-2")}>
                {sourced || !when ? "Quote" : when}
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
          </div>
        </Fold>
      </div>
      {action ? <div className={cx("mt-2.5 shrink-0 sm:mt-0", !!lineAction && "hidden sm:block")}>{action}</div> : null}
    </div>
  );
}

/** Work the User asked for is done once its ticket is delivered. A promise still has to reach the client. */
const isDelivered = (f: Fact) => f.tag === "Request" && !!f.work_delivered_at;

/** What she promised comes first for the User. The rest keeps its order. */
const USER_GROUPS = [...PROFILE_GROUPS].sort((a, b) => Number(b.key === "next_steps") - Number(a.key === "next_steps"));

/**
 * The client profile grouped by section. Shared by the VA profile, the user view, and the share page.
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
}: {
  facts: Fact[];
  tz?: string;
  /** Closes the item, or with `undo` opens it again, and resolves once the page shows it. Throws with a sentence for the person. */
  resolveInPlace?: (fact: Fact, undo: boolean) => Promise<unknown>;
  asUser?: boolean;
  /** The User's name, for the VA: "Morgan asked". */
  userName?: string;
  collapsible?: boolean;
  mixed?: boolean;
  /** For the User: the line of the request of a promise that says what changed, by note. */
  changes?: Map<string, string | null>;
  /** The notes the User answered in her own words. They stay in their section. On her own page an open question goes to the end. */
  replies?: Fact[];
  /** For the VA: what stands under such a note to settle it. `close` marks it resolved. */
  settle?: (fact: Fact, how: { busy: boolean; close: () => void }) => React.ReactNode;
}) {
  const answered = useAnswered([...facts, ...replies.filter((f) => !asUser || f.section !== "questions")]);
  const questions = asUser ? replies.filter((f) => f.section === "questions") : [];
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const unanswered = new Set(answered.open.map((f) => f.id));

  async function close(fact: Fact) {
    if (!resolveInPlace) return;
    setBusy(fact.id);
    setFailed(null);
    answered.hold(fact);
    try {
      await resolveInPlace(fact, false);
      answered.settle(fact.id, fact.section === "next_steps" ? "Marked done." : "Marked resolved.", () => resolveInPlace(fact, true));
    } catch (err) {
      answered.release(fact.id);
      setFailed({ id: fact.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={collapsible ? "divide-y divide-line overflow-hidden rounded-xl border border-line bg-white" : "space-y-4"}>
      {(asUser ? USER_GROUPS : PROFILE_GROUPS).map((g) => {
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
                const canClose = !f.unverified && !unsettled && OPEN_SECTIONS.includes(f.section);
                const say = f.section === "next_steps" ? "Mark done" : "Mark resolved";
                if (!resolveInPlace) return <FactRow key={f.id} fact={f} tz={tz} asUser={asUser} mixed={mixed} change={changes?.get(f.id)} />;
                return (
                  <AnswerRow key={f.id} answered={answered} row={f}>
                    {(held) => (
                      <div id={`note-${f.id}`} className="-mx-2 rounded-lg px-2">
                        <FactRow
                          fact={f}
                          tz={tz}
                          asUser={asUser}
                          userName={userName}
                          sourced={!!one}
                          mixed={mixed}
                          change={changes?.get(f.id)}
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
                        {unsettled && settle ? settle(f, { busy: held || busy === f.id, close: () => void close(f) }) : null}
                        {failed?.id === f.id ? (
                          <p role="alert" className="-mt-1 pb-3 text-[13px] text-bad pointer-coarse:text-sm">
                            {failed.message}
                          </p>
                        ) : null}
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
                <SectionRow label={g.label} count={count} mark={mark} open={isOpen} onToggle={() => setChosen((c) => ({ ...c, [g.key]: !isOpen }))} />
                <Fold open={isOpen} enter>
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
        <section>
          <SectionRow label="You answered" count={questions.length} open={!!chosen.answered} onToggle={() => setChosen((c) => ({ ...c, answered: !c.answered }))} />
          <Fold open={!!chosen.answered} enter>
            <div className="divide-y divide-line px-4">
              {questions.map((f) => (
                <AnsweredNote key={f.id} note={f.statement} answer={f.answer} tz={tz} />
              ))}
            </div>
          </Fold>
        </section>
      ) : null}
    </div>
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
