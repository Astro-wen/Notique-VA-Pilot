"use client";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";
import { dateOnly, dateTime, isPast, plainDate } from "@/lib/client/format";
import { figureParts, hasFigures } from "@/lib/client/figures";
import type { EventRow, Fact } from "@/lib/types";
import { EditInPlace } from "../InPlace";
import { Button, Card, Fold } from "../ui";

/** A list longer than this starts with its first rows and opens the rest on demand. */
const SHOW = 6;
/** How long Undo stays next to a correction, the same as the line under an answered item. */
const UNDO_MS = 8000;
const MAX = 400;

/** "Tomorrow 9:00 AM" as it reads inside a sentence. */
export function inSentence(when: string): string {
  return when.replace(/^(Today|Tomorrow|Yesterday)\b/, (word) => word.toLowerCase());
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
  /** Saves the new wording, or with null takes the last correction back, and resolves once the page shows it. Throws with a sentence for the person. */
  onCorrect?: (fact: Fact, statement: string | null) => Promise<unknown>;
}) {
  const [all, setAll] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  // What is being typed, by note. It lives here, so a refresh of the page behind never wipes it.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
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
  const rows = fresh ? facts.filter((f) => f.event_id === event.id && f.unverified && (hasFigures(f.statement) || !!f.follow_up_date || f.confirmed_by_user || fixing === f.id)) : [];
  const shown = all || rows.length <= SHOW + 2 ? rows : rows.slice(0, SHOW);
  const by = due ? inSentence(dateTime(due, tz)) : "9:00 AM the next business day";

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
    const text = (drafts[fact.id] ?? fact.statement).trim();
    if (!text) return fail(fact.id, "Write what is right, or cancel.");
    if (text === fact.statement.trim()) return setFixing(null);
    setBusy(fact.id);
    fail(fact.id, null);
    try {
      await onCorrect(fact, text);
      setFixing(null);
      setDrafts((d) => {
        const rest = { ...d };
        delete rest[fact.id];
        return rest;
      });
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
      {event.summary ? <p className="mt-1.5 text-sm text-ink-2">{event.summary}</p> : null}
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
                    onChange={(text) => {
                      setDrafts((d) => ({ ...d, [f.id]: text }));
                      fail(f.id, null);
                    }}
                    onSave={() => void save(f)}
                    onCancel={() => {
                      setFixing(null);
                      setDrafts((d) => ({ ...d, [f.id]: f.statement }));
                      fail(f.id, null);
                    }}
                  />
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
                    {f.follow_up_date && !hasFigures(f.statement) ? <p className="mt-0.5 text-[13px] tabular-nums text-ink-2">Due {plainDate(f.follow_up_date)}</p> : null}
                    {/* Arrives softly when the correction was made just now. One that was already there is simply there. */}
                    <Fold open={!!f.confirmed_by_user} enter={recent.includes(f.id)}>
                      <p className="flex items-center gap-1.5 pt-1 text-[13px] text-ok" role={recent.includes(f.id) ? "status" : undefined}>
                        <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
                        <span>Corrected by you</span>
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
        <p className="mt-3 text-[13px] tabular-nums text-ink-3">{isPast(due) ? `${who} is late checking these notes. They were due ${by}.` : `${who} checks these notes by ${by}.`}</p>
      ) : verifiedBy ? (
        <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ok">
          <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
          Verified by {verifiedBy}
        </p>
      ) : null}
    </Card>
  );
}
