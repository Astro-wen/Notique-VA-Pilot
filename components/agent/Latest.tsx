"use client";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { byWhen, dateOnly, dayName, inSentence, isPast, plainDate, toLocalInput } from "@/lib/client/format";
import { dayAfterCorrection, figureParts, hasFigures, summaryAfterCorrection, withDay, withRealDates, withoutRepeats } from "@/lib/client/figures";
import type { EventRow, Fact } from "@/lib/types";
import { EditInPlace } from "../InPlace";
import { Button, Card, Fold, Input } from "../ui";

/** A list longer than this starts with its first rows and opens the rest on demand. */
const SHOW = 6;
/** How long Undo stays next to a correction, the same as the line under an answered item. */
const UNDO_MS = 8000;
const MAX = 400;

export interface Correction {
  statement: string;
  /** The day that stood beside the words when they were saved. Null takes it off the note. */
  follow_up_date?: string | null;
}

/** The summary as it still holds. It was written before the User put a note right, and stays so until the assistant has checked it. */
export function summaryOf(event: EventRow, notes: Fact[], tz: string): string {
  if (!event.summary || event.status === "submitted") return event.summary ?? "";
  return summaryAfterCorrection(
    event.summary,
    notes.map((f) => ({ statement: f.statement, corrected: !!f.confirmed_by_user, before: f.corrected_from, day: f.follow_up_date, day_before: f.corrected_from_day, quotes: f.evidence.map((e) => e.quote).join(" ") })),
    toLocalInput(event.occurred_at, tz).slice(0, 10),
  );
}

/**
 * The newest conversation: what was said in a few lines, and its numbers and dates picked out, so they can
 * be checked at a glance while the assistant has not been through the notes yet. With `onCorrect` a wrong
 * one is fixed where it stands: the row keeps its place and shows the new wording.
 */
export function Latest({
  event,
  facts,
  due,
  who,
  verifiedBy,
  tz,
  onCorrect,
}: {
  event: EventRow;
  facts: Fact[];
  due?: string | null;
  who: string;
  verifiedBy?: string | null;
  tz: string;
  /**
   * Saves the correction, or with null takes the last one back, and resolves once the page shows it.
   * `requests` is how many open requests carry the correction too. Throws with a sentence for the person.
   */
  onCorrect?: (fact: Fact, to: Correction | null) => Promise<{ requests?: number }>;
}) {
  const [all, setAll] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  // What is being typed, by note. It lives here, so a refresh of the page behind never wipes it.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // The same for the day on the note. Empty means it was cleared.
  const [days, setDays] = useState<Record<string, string>>({});
  // Notes whose day was picked by hand. The others follow the date in the words.
  const byHand = useRef(new Set<string>());
  // The day the words name now, once they were changed.
  const worded = useRef<Record<string, string>>({});
  // Notes whose words named the day and no longer do. Only she can say when it is due now.
  const [undated, setUndated] = useState<string[]>([]);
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
  const notes = fresh ? facts.filter((f) => f.event_id === event.id && f.unverified) : [];
  // A note the User corrected, or is correcting, never leaves the list.
  const stays = (f: Fact) => !!f.confirmed_by_user || fixing === f.id;
  const rows = withoutRepeats(
    notes.filter((f) => stays(f) || (f.section !== "questions" && f.section !== "people" && (hasFigures(f.statement) || !!f.follow_up_date))),
    stays,
  );
  const shown = all || rows.length <= SHOW + 2 ? rows : rows.slice(0, SHOW);
  const summary = summaryOf(event, facts.filter((f) => f.event_id === event.id), tz);
  // The day the conversation took place, which "Friday" in a note is counted from.
  const said = toLocalInput(event.occurred_at, tz).slice(0, 10);
  // The day she types on, which "tomorrow" is counted from.
  const today = () => toLocalInput(null, tz).slice(0, 10);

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

  const without = (kept: Record<string, string>, id: string) => {
    const rest = { ...kept };
    delete rest[id];
    return rest;
  };
  const stopFixing = (id: string) => {
    setFixing(null);
    setDrafts((d) => without(d, id));
    setDays((d) => without(d, id));
    setUndated((ids) => ids.filter((x) => x !== id));
    byHand.current.delete(id);
    delete worded.current[id];
  };

  /** New words. When they name another day, the day on the note goes along. */
  function type(f: Fact, text: string) {
    setDrafts((d) => ({ ...d, [f.id]: text }));
    fail(f.id, null);
    // A note that never had a day only gets one when it is a promise.
    const day = f.follow_up_date || f.section === "next_steps" ? dayAfterCorrection(f.statement, text, f.follow_up_date, said, today()) : undefined;
    // A day picked by hand stays until the words name another one.
    if (byHand.current.has(f.id) && (!day || day === worded.current[f.id])) return;
    byHand.current.delete(f.id);
    if (day) worded.current[f.id] = day;
    else delete worded.current[f.id];
    setDays((d) => (day === undefined ? without(d, f.id) : { ...d, [f.id]: day ?? "" }));
    setUndated((ids) => [...ids.filter((x) => x !== f.id), ...(day === null ? [f.id] : [])]);
  }

  /** Another day, picked by hand. The words that name the old one go along. */
  function pickDay(f: Fact, day: string) {
    const from = worded.current[f.id] ?? f.follow_up_date;
    byHand.current.add(f.id);
    setUndated((ids) => ids.filter((x) => x !== f.id));
    setDays((d) => ({ ...d, [f.id]: day }));
    fail(f.id, null);
    // While a year is being typed it reads as year 2 or 20.
    if (day < "2000" || !from) return;
    const text = drafts[f.id] ?? f.statement;
    const moved = withDay(text, from, day, said, { before: f.statement, due: f.follow_up_date, today: today() });
    if (moved === text) return;
    worded.current[f.id] = day;
    setDrafts((d) => ({ ...d, [f.id]: moved }));
  }

  async function save(fact: Fact) {
    if (!onCorrect || busy) return;
    const text = (drafts[fact.id] ?? fact.statement).trim();
    const day = days[fact.id] ?? fact.follow_up_date ?? "";
    const newDay = day !== (fact.follow_up_date ?? "");
    if (!text) return fail(fact.id, "Write what is right.");
    if (undated.includes(fact.id)) return fail(fact.id, "Set the day it is due.");
    if (text === fact.statement.trim() && !newDay) return stopFixing(fact.id);
    const dated = withRealDates(fact.statement, text, fact.follow_up_date, said, today());
    setBusy(fact.id);
    fail(fact.id, null);
    try {
      const { requests } = await onCorrect(fact, { statement: dated.length <= MAX ? dated : text, ...(day || fact.follow_up_date || fact.section === "next_steps" ? { follow_up_date: day || null } : {}) });
      setPassedOn((ids) => (requests ? [...ids.filter((x) => x !== fact.id), fact.id] : ids.filter((x) => x !== fact.id)));
      stopFixing(fact.id);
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

  return (
    <Card className="p-4">
      <p className="text-[13px] tabular-nums text-ink-3">Latest conversation, {inSentence(dateOnly(event.occurred_at, tz))}</p>
      <h2 className="mt-0.5 text-[15px] font-semibold leading-snug">{event.title}</h2>
      {event.summary ? (
        <Fold open={!!summary}>
          <p className="pt-1.5 text-sm text-ink-2">{summary}</p>
        </Fold>
      ) : null}
      {rows.length ? (
        <div>
          <h3 className="mt-4 text-[13px] font-semibold">Numbers and dates</h3>
          <ul className="mt-0.5 divide-y divide-line">
            {shown.map((f) => (
              <li key={f.id} className="py-2.5">
                {fixing === f.id && onCorrect ? (
                  <EditInPlace
                    label="Correct this note"
                    value={drafts[f.id] ?? f.statement}
                    original={f.statement}
                    max={MAX}
                    busy={busy === f.id}
                    error={errors[f.id]}
                    onChange={(text) => type(f, text)}
                    onSave={() => void save(f)}
                    onCancel={() => {
                      stopFixing(f.id);
                      fail(f.id, null);
                    }}
                    alsoChanged={(days[f.id] ?? f.follow_up_date ?? "") !== (f.follow_up_date ?? "")}
                  >
                    {f.follow_up_date || days[f.id] ? (
                      <div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-1">
                        <label className="block">
                          <span className="mb-1 block text-[13px] font-medium text-ink-2">{undated.includes(f.id) ? "When is it due?" : "Due"}</span>
                          <Input
                            type="date"
                            className="!w-44 tabular-nums"
                            value={days[f.id] ?? f.follow_up_date ?? ""}
                            onChange={(e) => pickDay(f, e.target.value)}
                          />
                        </label>
                        {(days[f.id] ?? f.follow_up_date) ? (
                          <Button variant="ghost" onClick={() => pickDay(f, "")}>
                            Clear
                          </Button>
                        ) : undated.includes(f.id) && f.follow_up_date ? (
                          <span className="flex gap-2 py-1">
                            <Button size="sm" className="pointer-coarse:!h-11" onClick={() => pickDay(f, f.follow_up_date ?? "")}>
                              Keep {dayName(f.follow_up_date)}
                            </Button>
                            <Button size="sm" className="pointer-coarse:!h-11" onClick={() => pickDay(f, "")}>
                              No due day
                            </Button>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </EditInPlace>
                ) : (
                  <>
                    <div className="flex items-start gap-3">
                      <p className="min-w-0 flex-1 text-sm text-ink-2">
                        {figureParts(f.statement).map((part, i) =>
                          part.figure ? (
                            <strong key={i} className="font-semibold tabular-nums text-ink">
                              {part.text}
                            </strong>
                          ) : (
                            part.text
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
                            setFixing(f.id);
                          }}
                        >
                          Fix
                        </Button>
                      ) : null}
                    </div>
                    {f.change_type === "changed" && f.changed_from ? <p className="mt-0.5 text-[13px] tabular-nums text-warn">Changed from {f.changed_from}</p> : null}
                    {f.follow_up_date && (f.confirmed_by_user || !hasFigures(f.statement)) ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-2">Due {plainDate(f.follow_up_date)}</p> : null}
                    {/* Arrives softly when the correction was made just now. One that was already there is simply there. */}
                    <Fold open={!!f.confirmed_by_user} enter={recent.includes(f.id)}>
                      <p className="flex items-center gap-1.5 pt-1 text-[13px] text-ok" role={recent.includes(f.id) ? "status" : undefined}>
                        <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
                        <span>{passedOn.includes(f.id) ? `Corrected by you. ${who} has the change.` : "Corrected by you"}</span>
                        {onCorrect && recent.includes(f.id) ? (
                          <Button variant="link" size="sm" className="ml-1.5" busy={busy === f.id} onClick={() => void undo(f)}>
                            Undo
                          </Button>
                        ) : null}
                      </p>
                    </Fold>
                    {errors[f.id] ? (
                      <p role="alert" className="mt-1 text-[13px] text-bad">
                        {errors[f.id]}
                      </p>
                    ) : null}
                  </>
                )}
              </li>
            ))}
          </ul>
          {shown.length < rows.length ? (
            <Button variant="link" size="sm" className="mt-1" onClick={() => setAll(true)}>
              Show all {rows.length}
            </Button>
          ) : null}
        </div>
      ) : null}
      {fresh ? (
        isPast(due) ? (
          <p className="mt-3 text-[13px] text-warn">{who} is late checking the notes.</p>
        ) : (
          <p className="mt-3 text-[13px] tabular-nums text-ink-2">
            {who} will check the notes by {byWhen(due, tz)}.
          </p>
        )
      ) : verifiedBy ? (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ok">
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
          Verified by {verifiedBy}
        </p>
      ) : null}
    </Card>
  );
}
