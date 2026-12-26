"use client";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { byWhen, dateOnly, inSentence, isPast, noteDay, oldDay, toLocalInput } from "@/lib/client/format";
import { figureParts, hasFigures, namesDay, namesOldAmount, rewordedSince, saysAgain, withoutRepeats } from "@/lib/client/figures";
import { correctedParts, withOldDay } from "@/lib/client/promises";
import type { EventRow, Fact } from "@/lib/types";
import { Struck } from "../Amounts";
import { Button, Card, Fold } from "../ui";
import { FixNote, type Correction, type Fixes } from "./FixNote";

/** A list longer than this starts with its first rows and opens the rest on demand. */
const SHOW = 6;
/** How long Undo stays next to a correction, the same as the line under an answered item. */
const UNDO_MS = 8000;
/** The summary of a conversation, as it was written. A note whose words were put right after that does not change it, so one line says so. */
export function Summary({ text, notes, className }: { text: string; notes: Fact[]; className?: string }) {
  const corrected = notes.some((f) => rewordedSince(f));
  return (
    <div className={className}>
      <p className="text-sm text-ink-2">{text}</p>
      <Fold open={corrected}>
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
  facts,
  due,
  vaName,
  verifiedBy,
  tz,
  fixes,
  replies = [],
  changes,
  onCorrect: correct,
}: {
  event: EventRow;
  earlier?: boolean;
  facts: Fact[];
  due?: string | null;
  /** Her assistant's first name. */
  vaName: string | null;
  verifiedBy?: string | null;
  tz: string;
  fixes: Fixes;
  /** The notes the User answered or corrected, until the VA has settled that. */
  replies?: Fact[];
  /** The line of the request of a promise that says what changed, by note. */
  changes?: Map<string, string | null>;
  /**
   * Saves the correction, or with null takes the last one back, and resolves once the page shows it.
   * `requests` is how many open requests carry the correction too. Throws with a sentence for the person.
   */
  onCorrect?: (fact: Fact, to: Correction | null) => Promise<{ requests?: number }>;
}) {
  const [all, setAll] = useState(false);
  // Notes whose correction also went to an open request.
  const [passedOn, setPassedOn] = useState<string[]>([]);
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
  const stays = (f: Fact) => fresh && (!!f.confirmed_by_user || fixes.open === f.id);
  // A promise that names a figure she corrected on another note is among the promises, where that is marked. Until it is checked she can put it right only here.
  const news = (f: Fact) => correctedParts(f, [...facts, ...replies], tz);
  const rows = withoutRepeats(
    notes.filter((f) => stays(f) || ((fresh || !news(f)) && f.section !== "questions" && f.section !== "people" && (hasFigures(f.statement) || !!f.follow_up_date))),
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
      const { requests } = await onCorrect(fact, fixes.result(fact));
      setPassedOn((ids) => (requests ? [...ids.filter((x) => x !== fact.id), fact.id] : ids.filter((x) => x !== fact.id)));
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
    fail(fact.id, null);
    try {
      await onCorrect(fact, null);
      setPassedOn((ids) => ids.filter((x) => x !== fact.id));
      forget(fact.id);
    } catch (err) {
      fail(fact.id, (err as Error).message);
      timers.current[fact.id] = window.setTimeout(() => forget(fact.id), UNDO_MS);
    } finally {
      setBusy(null);
    }
  }

  if ((earlier || (!fresh && !event.summary)) && !rows.length) return null;
  const day = dateOnly(event.occurred_at, tz);
  return (
    <Card className="p-4">
      <p className="text-[13px] tabular-nums text-ink-3 pointer-coarse:text-sm">{earlier ? day : `Latest conversation, ${inSentence(day)}`}</p>
      <h2 className="mt-0.5 text-[15px] font-semibold leading-snug">{event.title}</h2>
      {event.summary && !earlier ? <Summary className="mt-1.5" text={event.summary} notes={facts.filter((f) => f.event_id === event.id)} /> : null}
      {rows.length ? (
        <div>
          <h3 className="mt-4 text-[13px] font-semibold pointer-coarse:text-sm">Numbers and dates</h3>
          <ul className="mt-0.5 divide-y divide-line">
            {shown.map((f) => {
              const old = oldDay(f, changes?.get(f.id), tz);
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
                        {withOldDay(f.statement, news(f), old).flatMap((part, i) =>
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
                          aria-label={`Fix: ${f.statement}`}
                          onClick={() => {
                            // One save at a time. The row being saved shows it.
                            if (busy) return;
                            fail(f.id, null);
                            fixes.start(f.id);
                          }}
                        >
                          Fix
                        </Button>
                      ) : null}
                    </div>
                    {f.change_type === "changed" && f.changed_from && !saysAgain(f) && !namesOldAmount(f) ? <p className="mt-0.5 text-[13px] tabular-nums text-warn pointer-coarse:text-sm">Changed from {f.changed_from}</p> : null}
                    {old ? (
                      <p className="mt-0.5 text-[13px] tabular-nums text-ink pointer-coarse:text-sm">{noteDay(f, true)}</p>
                    ) : f.follow_up_date && (f.confirmed_by_user || !namesDay(f.statement, f.follow_up_date, said)) ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">{noteDay(f)}</p> : null}
                    {/* Arrives softly when the correction was made just now. One that was already there is simply there. */}
                    <Fold open={fresh && !!f.confirmed_by_user} enter={recent.includes(f.id)}>
                      <p className="flex items-center gap-1.5 pt-1 text-[13px] text-ok pointer-coarse:text-sm" role={recent.includes(f.id) ? "status" : undefined}>
                        <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
                        <span>{vaName && passedOn.includes(f.id) ? `Corrected by you. ${vaName} has the change.` : "Corrected by you"}</span>
                        {onCorrect && recent.includes(f.id) ? (
                          <Button variant="link" size="sm" className="ml-1.5" busy={busy === f.id} onClick={() => void undo(f)}>
                            Undo
                          </Button>
                        ) : null}
                      </p>
                    </Fold>
                    {errors[f.id] ? (
                      <p role="alert" className="mt-1 text-[13px] text-bad pointer-coarse:text-sm">
                        {errors[f.id]}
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
      {earlier ? null : fresh ? (
        // Without a note there is nothing to say about checking them.
        !vaName || !facts.some((f) => f.event_id === event.id) ? null : isPast(due) ? (
          <p className="mt-3 text-[13px] text-warn pointer-coarse:text-sm">{vaName} is late checking the notes.</p>
        ) : (
          <p className="mt-3 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">
            {vaName} will check the notes by {byWhen(due, tz)}.
          </p>
        )
      ) : verifiedBy ? (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ok pointer-coarse:text-sm">
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
          Verified by {verifiedBy}
        </p>
      ) : null}
    </Card>
  );
}
