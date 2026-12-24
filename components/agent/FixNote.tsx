"use client";
import { useRef, useState } from "react";
import { dayName, toLocalInput } from "@/lib/client/format";
import { dayAfterCorrection, deadlineIn, fullDay } from "@/lib/client/figures";
import type { Fact } from "@/lib/types";
import { EditInPlace } from "../InPlace";
import { Button, Input } from "../ui";

const MAX = 400;
const tall = "pointer-coarse:!h-11";

/** What is saved: the words as she typed them, and the day beside them. Null is no day. */
export interface Correction {
  statement: string;
  follow_up_date: string | null;
}

interface Fix {
  text: string;
  /** YYYY-MM-DD, or empty. */
  day: string;
  /** The words named the due day and no longer name one. Only she can say when it is due now. */
  asked: boolean;
  /** The day was picked by hand. It stays until the words name another one. */
  byHand: boolean;
  /** The day the words moved Due to. */
  worded: string | null;
  /** She kept the date in the sentence beside this day. */
  keptAt: string | null;
}

const asSaved = (f: Fact): Fix => ({ text: f.statement, day: f.follow_up_date ?? "", asked: false, byHand: false, worded: null, keptAt: null });
/** A note that has a day, or one she can be waiting on: her own promise, or what she asked for. */
const canHaveDay = (f: Fact) => !!f.follow_up_date || (f.section === "next_steps" && (f.tag === "User" || f.tag === "Request"));

export interface Fixes {
  of: (f: Fact) => Fix;
  type: (f: Fact, text: string) => void;
  pick: (f: Fact, day: string) => void;
  /** Puts the date the sentence has on the picked day, or with false keeps the sentence. */
  settle: (f: Fact, change: boolean) => void;
  /** The sentence says "by" one day while another one was picked beside it. */
  clash: (f: Fact) => { says: string; changed: string } | null;
  /** Nothing differs from what is saved. */
  same: (f: Fact) => boolean;
  /** Why it cannot be saved yet, or null. */
  missing: (f: Fact) => string | null;
  /** What to send. */
  result: (f: Fact) => Correction;
  drop: (id: string) => void;
}

/**
 * What is being typed into the Fix boxes of a list, by note. It lives with the list, so a refresh of the page behind
 * never wipes it. The sentence and the day are two things she controls: see lib/client/figures.ts for the only two
 * times one of them follows the other.
 */
export function useFixes(tz: string): Fixes {
  const [fixes, setFixes] = useState<Record<string, Fix>>({});
  const of = (f: Fact) => fixes[f.id] ?? asSaved(f);
  const put = (f: Fact, part: Partial<Fix>) => setFixes((all) => ({ ...all, [f.id]: { ...(all[f.id] ?? asSaved(f)), ...part } }));
  const today = () => toLocalInput(null, tz).slice(0, 10);
  const said = (f: Fact) => (f.event_occurred_at ? toLocalInput(f.event_occurred_at, tz).slice(0, 10) : today());
  const clash = (f: Fact) => {
    const now = of(f);
    // While a year is being typed it reads as year 2 or 20.
    if (!now.byHand || now.day < "2000" || now.keptAt === now.day) return null;
    return deadlineIn(now.text, [f.follow_up_date, now.worded], now.day, said(f), today());
  };
  return {
    of,
    clash,
    type: (f, text) => {
      const now = of(f);
      const day = dayAfterCorrection(f.statement, text, f.follow_up_date, said(f), today());
      if (now.byHand && (!day || day === now.worded || day === now.day)) return put(f, { text });
      put(f, { text, byHand: false, keptAt: null, worded: day ?? null, asked: day === null, day: day === undefined ? (f.follow_up_date ?? "") : (day ?? "") });
    },
    pick: (f, day) => put(f, { day, byHand: true, asked: false }),
    settle: (f, change) => {
      const at = clash(f);
      if (!at) return;
      const { day } = of(f);
      put(f, change ? { text: at.changed, worded: day } : { keptAt: day });
    },
    same: (f) => of(f).text.trim() === f.statement.trim() && of(f).day === (f.follow_up_date ?? ""),
    missing: (f) => (!of(f).text.trim() ? "Write what is right." : of(f).asked ? "Set the day it is due." : clash(f) ? "Change the sentence or keep it." : null),
    result: (f) => ({ statement: of(f).text.trim(), follow_up_date: of(f).day || null }),
    drop: (id) =>
      setFixes((all) => {
        const rest = { ...all };
        delete rest[id];
        return rest;
      }),
  };
}

/** One note being fixed where it stands: the sentence, and Due for a note that can have a day. */
export function FixNote({ fact, fixes, label, busy, error, onSave, onCancel, onTyped }: { fact: Fact; fixes: Fixes; label: string; busy?: boolean; error?: string | null; onSave: () => void; onCancel: () => void; /** Something changed, so an error said before has been heard. */ onTyped: () => void }) {
  const { text, day, asked } = fixes.of(fact);
  const was = fact.follow_up_date;
  const clash = fixes.clash(fact);
  const box = useRef<HTMLDivElement>(null);
  const pick = (to: string) => {
    fixes.pick(fact, to);
    onTyped();
  };
  const settle = (change: boolean) => {
    fixes.settle(fact, change);
    onTyped();
    // The two buttons are gone now. The hand is next at Save, and a keyboard stays in the box.
    box.current?.querySelector<HTMLInputElement>("input[type=date]")?.focus({ preventScroll: true });
  };
  return (
    <EditInPlace
      label={label}
      value={text}
      original={fact.statement}
      max={MAX}
      busy={busy}
      error={error}
      onChange={(next) => {
        fixes.type(fact, next);
        onTyped();
      }}
      onSave={onSave}
      onCancel={onCancel}
      alsoChanged={day !== (was ?? "")}
    >
      {canHaveDay(fact) ? (
        <div ref={box} className="mt-2">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium tabular-nums text-ink-2">{asked ? "When is it due?" : day >= "2000" ? `Due ${dayName(day)}` : "Due"}</span>
              <Input type="date" className="!w-44 tabular-nums" value={day} onChange={(e) => pick(e.target.value)} />
            </label>
            {day ? (
              <Button variant="ghost" onClick={() => pick("")}>
                Clear
              </Button>
            ) : asked && was ? (
              <span className="flex gap-2 py-1">
                <Button size="sm" className={tall} onClick={() => pick(was)}>
                  Keep {dayName(was)}
                </Button>
                <Button size="sm" className={tall} onClick={() => pick("")}>
                  No due day
                </Button>
              </span>
            ) : null}
          </div>
          {clash ? (
            <div className="mt-2.5" role="group" aria-label="The date in the sentence">
              <p className="text-sm">The sentence says &quot;{clash.says}&quot;.</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Button size="sm" className={tall} onClick={() => settle(true)}>
                  Change it to {fullDay(day)}
                </Button>
                <Button size="sm" className={tall} onClick={() => settle(false)}>
                  Keep the sentence
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </EditInPlace>
  );
}
