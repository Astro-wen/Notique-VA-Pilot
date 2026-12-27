"use client";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { byWhen, dateOnly, inSentence, isPast, noteDay, oldDay, toLocalInput } from "@/lib/client/format";
import { changedFrom, figureParts, hasFigures, namesDay, namesOldAmount, saysAgain, withoutRepeats } from "@/lib/client/figures";
import { withOldDay } from "@/lib/client/promises";
import { stillSays, summaryNow } from "@/lib/client/summary";
import type { EventRow, Fact } from "@/lib/types";
import { Struck } from "../Amounts";
import { correctedByUser } from "../criterion";
import { Badge, Button, Card, Fold, cx } from "../ui";
import { FixNote, type Correction, type Fixes } from "./FixNote";

/** A list longer than this starts with its first rows and opens the rest on demand. */
const SHOW = 6;
/** How long Undo stays next to a correction, the same as the line under an answered item. */
const UNDO_MS = 8000;
/** What went wrong with taking a correction back stands under this name, apart from what went wrong with saving one. */
const undoOf = (id: string) => `undo ${id}`;
/** The summary of a conversation, as it was written. What she put right in a note since is struck in it. Where that cannot be done, one line says that it is older. read: the day of the conversation. */
export function Summary({ text, notes, read, className }: { text: string; notes: Fact[]; read: string; className?: string }) {
  const { parts, older } = summaryNow(text, notes, read);
  return (
    <div className={className}>
      <p className="text-sm text-ink-2">{parts.map((part, i) => (part.now !== undefined ? <Struck key={i} part={part} /> : part.text))}</p>
      <Fold open={older}>
        <p className="pt-1 text-[13px] text-ink-3 pointer-coarse:text-sm">Written before your correction.</p>
      </Fold>
    </div>
  );
}

/**
 * The newest conversation: what was said in a few lines, and its numbers and dates picked out, so they can
 * be checked at a glance while the assistant has not been through the notes yet. With `onCorrect` a wrong
 * one is fixed where it stands: the row keeps its place and shows the new wording.
 * With `earlier` it is an older one that waits to be checked too. Only its numbers and dates are here, and nothing without them.
 * A checked one shows its numbers and dates only when its summary is left out, and nothing when it has none.
 */
export function Latest({
  event,
  earlier,
  older,
  facts,
  due,
  vaName,
  verifiedBy,
  tz,
  fixes,
  changes,
  onCorrect: correct,
  misfiled,
}: {
  event: EventRow;
  earlier?: boolean;
  /** A newer one is there and not on the page yet. */
  older?: boolean;
  facts: Fact[];
  due?: string | null;
  /** Her assistant's first name. */
  vaName: string | null;
  verifiedBy?: string | null;
  tz: string;
  fixes: Fixes;
  /** The line of the request of a promise that says what changed, by note. */
  changes?: Map<string, string | null>;
  /**
   * Saves the correction, or with null takes the last one back, and resolves once the page shows it.
   * Throws with a sentence for the person.
   */
  onCorrect?: (fact: Fact, to: Correction | null) => Promise<unknown>;
  /** The way out for a conversation that gave no notes here, because it may be about another client. */
  misfiled?: React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Notes corrected just now: Undo shows next to them for a while.
  const [recent, setRecent] = useState<string[]>([]);
  const timers = useRef<Record<string, number>>({});
  useEffect(() => {
    const running = timers.current;
    return () => Object.values(running).forEach((t) => window.clearTimeout(t));
  }, []);

  const fresh = event.status !== "submitted";
  // A checked note is put right among the notes below, with Not right.
  const onCorrect = fresh ? correct : undefined;
  const notes = fresh || !event.summary ? facts.filter((f) => f.event_id === event.id && !!f.unverified === fresh) : [];
  // A note the User corrected, or is correcting, never leaves the list.
  const stays = (f: Fact) => fresh && (correctedByUser(f) || fixes.open === f.id);
  // A promise that names an older figure is among the promises, where that is marked. Until it is checked she can put it right only here.
  const rows = withoutRepeats(
    notes.filter((f) => stays(f) || ((fresh || !f.statement_parts) && f.section !== "questions" && f.section !== "people" && (hasFigures(f.statement) || !!f.follow_up_date))),
    stays,
  );
  const shown = all || rows.length <= SHOW + 2 ? rows : rows.slice(0, SHOW);
  // The day the conversation took place.
  const said = toLocalInput(event.occurred_at, tz).slice(0, 10);

  const fail = (id: string, message: string | null) =>
    setErrors((e) => {
      const next = { ...e };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  const forget = (id: string) => {
    window.clearTimeout(timers.current[id]);
    setRecent((ids) => ids.filter((x) => x !== id));
  };

  async function save(fact: Fact) {
    if (!onCorrect || busy) return;
    if (fixes.same(fact)) return fixes.stop(fact.id);
    const missing = fixes.missing(fact);
    if (missing) return fail(fact.id, missing);
    setBusy(fact.id);
    fail(fact.id, null);
    try {
      await onCorrect(fact, fixes.result(fact));
      fixes.stop(fact.id);
      setRecent((ids) => [...ids.filter((x) => x !== fact.id), fact.id]);
      window.clearTimeout(timers.current[fact.id]);
      timers.current[fact.id] = window.setTimeout(() => forget(fact.id), UNDO_MS);
    } catch (err) {
      fail(fact.id, (err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function undo(fact: Fact) {
    if (!onCorrect || busy) return;
    window.clearTimeout(timers.current[fact.id]);
    setBusy(fact.id);
    fail(undoOf(fact.id), null);
    try {
      await onCorrect(fact, null);
      forget(fact.id);
    } catch (err) {
      fail(undoOf(fact.id), (err as Error).message);
      timers.current[fact.id] = window.setTimeout(() => forget(fact.id), UNDO_MS);
    } finally {
      setBusy(null);
    }
  }

  if ((earlier || (!fresh && !event.summary)) && !rows.length) return null;
  const day = dateOnly(event.occurred_at, tz);
  return (
    <Card className="p-4">
      <p className="text-[13px] tabular-nums text-ink-3 pointer-coarse:text-sm">{earlier || older ? day : `Latest conversation, ${inSentence(day)}`}</p>
      <h2 className="mt-0.5 text-[15px] font-semibold leading-snug">{event.title}</h2>
      {/* Above the numbers, so that nobody takes them for checked, and also where no note came out: its summary is not checked either. One that is with the lead waits for nobody here. */}
      {fresh && event.status !== "escalated" ? (
        <p className={cx("mt-1 text-[13px] tabular-nums pointer-coarse:text-sm", !earlier && vaName && isPast(due) ? "text-warn" : "text-ink-2")}>
          Not checked yet.{earlier || !vaName ? null : isPast(due) ? ` ${vaName} is late checking the notes.` : ` ${vaName} checks the notes by ${byWhen(due, tz)}.`}
        </p>
      ) : null}
      {event.summary && !earlier ? <Summary className="mt-1.5" text={event.summary} read={said} notes={facts.filter((f) => f.event_id === event.id)} /> : null}
      {rows.length ? (
        <div>
          <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[13px] font-semibold pointer-coarse:text-sm">Numbers and dates</h3>
            {/* Once more here: the line above stands before the summary, and these are what somebody acts on. */}
            {fresh ? <Badge className="pointer-coarse:text-[13px]">Not checked yet</Badge> : null}
          </div>
          <ul className="mt-0.5 divide-y divide-line">
            {shown.map((f) => {
              const old = oldDay(f, changes?.get(f.id), tz);
              const parts = withOldDay(f.statement, f.statement_parts, old);
              // Why it was not saved is over once nothing typed is left: the note says it now.
              const told = errors[undoOf(f.id)] ?? (fixes.begun.includes(f.id) ? errors[f.id] : undefined);
              const still = fresh ? stillSays(f, facts, said, parts) : null;
              return (
              <li key={f.id} className="py-2.5">
                {fixes.open === f.id && onCorrect ? (
                  <FixNote
                    fact={f}
                    fixes={fixes}
                    label="Correct this note"
                    busy={busy === f.id}
                    error={errors[f.id]}
                    onTyped={() => fail(f.id, null)}
                    onSave={() => void save(f)}
                    onCancel={() => {
                      fixes.stop(f.id);
                      fail(f.id, null);
                    }}
                  />
                ) : (
                  <>
                    <div className="flex items-start gap-3">
                      <p className="min-w-0 flex-1 text-sm text-ink-2">
                        {parts.flatMap((part, i) =>
                          part.now !== undefined ? (
                            <Struck key={i} part={part} />
                          ) : (
                            figureParts(part.text).map((p, n) =>
                              p.figure ? (
                                <strong key={`${i} ${n}`} className="font-semibold tabular-nums text-ink">
                                  {p.text}
                                </strong>
                              ) : (
                                p.text
                              ),
                            )
                          ),
                        )}
                      </p>
                      {onCorrect ? (
                        // Quiet on purpose: the figures are what the eye should land on.
                        <Button
                          variant="link"
                          size="sm"
                          className="shrink-0 leading-5"
                          aria-label={`Change: ${f.statement}`}
                          onClick={() => {
                            // One save at a time. The row being saved shows it.
                            if (busy) return;
                            fail(f.id, null);
                            fail(undoOf(f.id), null);
                            fixes.start(f.id);
                          }}
                        >
                          Change
                        </Button>
                      ) : null}
                    </div>
                    {still ? <p className="mt-0.5 text-[13px] tabular-nums text-warn pointer-coarse:text-sm">Still says {still}.</p> : null}
                    {f.change_type === "changed" && f.changed_from && !saysAgain(f) && !namesOldAmount(f) ? <p className="mt-0.5 text-[13px] tabular-nums text-warn pointer-coarse:text-sm">{changedFrom(f.changed_from)}</p> : null}
                    {old ? (
                      <p className="mt-0.5 text-[13px] tabular-nums text-ink pointer-coarse:text-sm">{noteDay(f, true)}</p>
                    ) : f.follow_up_date && !namesDay(f.statement, f.follow_up_date, said) ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">{noteDay(f)}</p> : null}
                    {/* Arrives softly when the correction was made just now. One that was already there is simply there. */}
                    <Fold open={fresh && correctedByUser(f)} enter={recent.includes(f.id)}>
                      <p className="flex items-center gap-1.5 pt-1 text-[13px] text-ok pointer-coarse:text-sm" role={recent.includes(f.id) ? "status" : undefined}>
                        <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
                        <span>{vaName ? `Corrected by you. ${vaName} has the change.` : "Corrected by you"}</span>
                        {onCorrect && recent.includes(f.id) ? (
                          <Button variant="link" size="sm" className="ml-1.5" busy={busy === f.id} onClick={() => void undo(f)}>
                            Undo
                          </Button>
                        ) : null}
                      </p>
                    </Fold>
                    {told ? (
                      <p role="alert" className="mt-1 text-[13px] text-bad pointer-coarse:text-sm">
                        {told}
                      </p>
                    ) : null}
                  </>
                )}
              </li>
              );
            })}
          </ul>
          {shown.length < rows.length ? (
            <Button variant="link" size="sm" className="mt-1" onClick={() => setAll(true)}>
              Show all {rows.length}
            </Button>
          ) : null}
        </div>
      ) : null}
      {earlier || fresh ? null : verifiedBy ? (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ok pointer-coarse:text-sm">
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
          Verified by {verifiedBy}
        </p>
      ) : null}
      {misfiled}
    </Card>
  );
}
