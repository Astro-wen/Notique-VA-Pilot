"use client";
import { useEffect, useRef, useState } from "react";
import { dayName, toLocalInput } from "@/lib/client/format";
import { dayToSave, keepWords, missingInFix, openFix, pickFix, resumeFix, typeFix, type Fix } from "@/lib/client/figures";
import type { Fact } from "@/lib/types";
import { EditInPlace } from "../InPlace";
import { Button, Fold, Input } from "../ui";

const MAX = 400;
const tall = "pointer-coarse:!h-11";

/** What is saved: the words as they stand in the box, and the day when it was moved there. Null is no day. */
export interface Correction {
  statement: string;
  follow_up_date?: string | null;
}

/** A note that has a day, or one she can be waiting on: her own promise, or what she asked for. */
const canHaveDay = (f: Fact) => !!f.follow_up_date || f.answer?.day !== undefined || (f.section === "next_steps" && (f.tag === "User" || f.tag === "Request"));

export interface Fixes {
  /** The note whose box is open. */
  open: string | null;
  start: (id: string) => void;
  /** Closes the box and forgets what was typed in it. */
  stop: (id: string) => void;
  /** Closes a box nothing was typed in, when she goes to look at something else. */
  tidy: () => void;
  of: (f: Fact) => Fix;
  type: (f: Fact, text: string) => void;
  pick: (f: Fact, day: string) => void;
  /** Puts her sentence back after the date in it followed the picked day. */
  keep: (f: Fact) => void;
  /** Nothing differs from what is saved. */
  same: (f: Fact) => boolean;
  /** Why it cannot be saved yet, or null. */
  missing: (f: Fact) => string | null;
  /** What to send. */
  result: (f: Fact) => Correction;
  /** The words that were typed about a note, or null. For one that is not on the page. */
  words: (id: string) => string | null;
  /** Every note something was typed about, also where its box is closed. */
  begun: string[];
  /** Opens the box of a note with what was typed about it in another list. */
  take: (f: Fact, typed: Fix) => void;
}

interface Kept {
  open: string | null;
  fixes: Record<string, Fix>;
}
const KEEP_MS = 14 * 24 * 3600 * 1000;
const keptKey = (list: string) => `notique.fixes.${list}`;
function readKept(list: string): Kept {
  try {
    const { open, fixes, at } = JSON.parse(window.localStorage.getItem(keptKey(list)) ?? "null") as Kept & { at: number };
    if (!(Date.now() - at < KEEP_MS)) return { open: null, fixes: {} };
    // A box nothing was typed in does not open again.
    return { open: open && fixes[open] ? open : null, fixes };
  } catch {
    return { open: null, fixes: {} };
  }
}
/** Writes what changed since `before`, so words that another tab keeps for this list stay. */
function keep(list: string, before: Kept, { open, fixes }: Kept) {
  try {
    const all = readKept(list).fixes;
    for (const id of Object.keys(before.fixes)) if (!fixes[id]) delete all[id];
    for (const [id, fix] of Object.entries(fixes)) if (fix !== before.fixes[id]) all[id] = fix;
    if (Object.keys(all).length) window.localStorage.setItem(keptKey(list), JSON.stringify({ open, fixes: all, at: Date.now() }));
    else window.localStorage.removeItem(keptKey(list));
  } catch {
    /* Storage can be full or switched off. Then the words last as long as the page. */
  }
}

/**
 * What is being typed into the Fix boxes of a list, by note. Kept on the device under the name of the list, so neither a
 * refresh behind, a look at another client nor closing the app wipes it: the lead can have a conversation for hours. When the sentence and the day follow each other is decided in lib/client/figures.ts.
 */
export function useFixes(list: string, tz?: string | null): Fixes {
  const [kept] = useState(() => readKept(list));
  const [open, setOpen] = useState<string | null>(kept.open);
  const [fixes, setFixes] = useState<Record<string, Fix>>(kept.fixes);
  const written = useRef(kept);
  useEffect(() => {
    const now = { open, fixes };
    if (now.open !== written.current.open || now.fixes !== written.current.fixes) keep(list, written.current, now);
    written.current = now;
  }, [list, open, fixes]);
  const today = () => toLocalInput(null, tz).slice(0, 10);
  const said = (f: Fact) => (f.event_occurred_at ? toLocalInput(f.event_occurred_at, tz).slice(0, 10) : today());
  // A box that was kept takes over the day the note has now.
  const goOn = (f: Fact, fix?: Fix) => (fix ? resumeFix(fix, f.statement, f.follow_up_date, canHaveDay(f), said(f), today()) : openFix(f.statement, f.follow_up_date));
  const of = (f: Fact) => goOn(f, fixes[f.id]);
  const change = (f: Fact, to: (fix: Fix) => Fix) => setFixes((all) => ({ ...all, [f.id]: to(goOn(f, all[f.id])) }));
  return {
    open,
    start: setOpen,
    stop: (id) => {
      setOpen((now) => (now === id ? null : now));
      setFixes((all) => {
        const rest = { ...all };
        delete rest[id];
        return rest;
      });
    },
    tidy: () => setOpen((now) => (now && fixes[now] ? now : null)),
    of,
    type: (f, text) => change(f, (fix) => typeFix(fix, text, canHaveDay(f), said(f), today())),
    pick: (f, day) => change(f, (fix) => pickFix(fix, day, said(f), today())),
    keep: (f) => change(f, keepWords),
    same: (f) => of(f).text.trim() === f.statement.trim() && of(f).day === (f.follow_up_date ?? "") && !of(f).asked,
    missing: (f) => missingInFix(of(f), f.day_kind === "for"),
    result: (f) => {
      const day = dayToSave(of(f));
      return { statement: of(f).text.trim(), ...(day === undefined ? {} : { follow_up_date: day }) };
    },
    words: (id) => fixes[id]?.text.trim() || null,
    begun: Object.keys(fixes),
    take: (f, typed) => {
      setFixes((all) => ({ ...all, [f.id]: typed }));
      setOpen(f.id);
    },
  };
}

/** An iPhone tells every day its date field passes through, so there the day counts once she leaves the field. */
const wheels = () => window.CSS?.supports?.("-webkit-touch-callout", "none") ?? false;

/** One note being fixed where it stands: the sentence, and Due for a note that can have a day. */
export function FixNote({ fact, fixes, label, busy, error, onSave, onCancel, onTyped, beside }: { fact: Fact; fixes: Fixes; label: string; busy?: boolean; error?: string | null; onSave: () => void; onCancel: () => void; /** Something changed, so an error said before has been heard. */ onTyped: () => void; /** Another way to answer, between Save and Cancel. */ beside?: React.ReactNode }) {
  const { text, day, asked, base, hers } = fixes.of(fact);
  // The day of a showing or a shoot is no deadline.
  const arranged = fact.day_kind === "for";
  const name = arranged ? "Day" : fact.day_kind === "before" ? "Due before" : "Due";
  const date = useRef<HTMLInputElement>(null);
  // Half a date, or February 30. The field holds it and tells the page nothing.
  const [halfDate, setHalfDate] = useState(false);
  // She pressed Save and was asked for the day, so her answer saves.
  const pressed = useRef(false);
  const answered = useRef(false);
  const touched = () => {
    setHalfDate(false);
    onTyped();
  };
  const pick = (to: string, whole = true) => {
    answered.current = pressed.current && whole;
    fixes.pick(fact, to);
    touched();
  };
  // Once the box holds the answer.
  useEffect(() => {
    if (!answered.current || asked) return;
    answered.current = pressed.current = false;
    onSave();
  });
  return (
    <EditInPlace
      label={label}
      value={text}
      original={fact.statement}
      max={MAX}
      busy={busy}
      error={error ?? (halfDate ? "Choose a day." : null)}
      onChange={(next) => {
        pressed.current = false;
        fixes.type(fact, next);
        touched();
      }}
      onSave={() => {
        if (date.current?.validity.badInput) return setHalfDate(true);
        pressed.current = asked;
        onSave();
      }}
      onCancel={onCancel}
      beside={beside}
      alsoChanged={day !== (fact.follow_up_date ?? "")}
    >
      {canHaveDay(fact) ? (
        <>
          <Fold open={!!hers} enter>
            <p className="pt-1.5 text-[13px] tabular-nums text-ink-2" role="status">
              The sentence now says &quot;{hers?.says}&quot;.{" "}
              <Button
                variant="link"
                size="sm"
                className="pointer-coarse:-my-2 pointer-coarse:py-2"
                onClick={() => {
                  fixes.keep(fact);
                  touched();
                }}
              >
                Keep my words
              </Button>
            </p>
          </Fold>
          <div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-1">
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium tabular-nums text-ink-2">{asked ? (arranged ? "Which day?" : "When is it due?") : day >= "2000" ? `${name}${arranged ? ":" : ""} ${dayName(day)}` : name}</span>
              <Input ref={date} type="date" className="!w-44 tabular-nums" value={day} onChange={(e) => pick(e.target.value, !wheels() && e.target.value >= "2000")} onBlur={() => pressed.current && day >= "2000" && pick(day)} />
            </label>
            {day ? (
              <Button variant="ghost" className={tall} onClick={() => pick("")}>
                Clear
              </Button>
            ) : asked ? (
              <span className="flex gap-2 py-1">
                {base.day ? (
                  <Button size="sm" className={tall} onClick={() => pick(base.day)}>
                    Keep {dayName(base.day)}
                  </Button>
                ) : null}
                <Button size="sm" className={tall} onClick={() => pick("")}>
                  {arranged ? "No day" : "No due day"}
                </Button>
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </EditInPlace>
  );
}
