"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import type { Fact } from "@/lib/types";
import { Button, Input } from "../ui";

/** The User promised or asked for something, no day is known, and the work is not delivered. */
const lacksDay = (f: Fact) => f.section === "next_steps" && (f.tag === "User" || f.tag === "Request") && !f.follow_up_date && !f.follow_up_condition && !f.work_delivered_at;

/** The field for a day, with the ways to save it and to leave it. */
export function DayForm({ day, busy, onChange, onSave, onCancel }: { day: string; busy: boolean; onChange: (day: string) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        autoFocus
        type="date"
        aria-label="Day"
        className="!h-8 !w-auto tabular-nums pointer-coarse:!h-11"
        min="2000-01-01"
        max="2099-12-31"
        value={day}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSave();
          if (e.key === "Escape") onCancel();
        }}
      />
      <Button size="sm" variant={day ? "primary" : "outline"} busy={busy} onClick={onSave}>
        Save day
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

/** Under an open promise on Deal status that has no day, as in Verify. A day that was told later is put on it here, and can be changed, as can the day of a promise whose ticket is open. Undo goes back to what stood before, while the page is open. */
export function SetDay({ fact, movable = false, onSave }: { fact: Fact; /** Its ticket is open and has a day. */ movable?: boolean; /** Saves the day, or null for none, and resolves once the page shows it. */ onSave: (fact: Fact, day: string | null) => Promise<unknown> }) {
  const [day, setDay] = useState<string | null>(null);
  /** The day before the one just saved, or null for none. */
  const [saved, setSaved] = useState<{ before: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function save(to: string | null, undoing = false) {
    if (busy) return;
    if (to === "") return setFailed("Choose a day.");
    const before = fact.follow_up_date ?? null;
    if (to === before) return setDay(null);
    setBusy(true);
    setFailed(null);
    try {
      await onSave(fact, to);
      setSaved(undoing ? null : { before });
      setDay(null);
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const undo = saved && !!fact.follow_up_date && day === null;
  const change = (!!fact.late_day || movable) && !!fact.follow_up_date && !fact.work_delivered_at;
  if (!undo && !change && !lacksDay(fact)) return null;
  return (
    <div className="-mt-1.5 pb-3 text-[13px]">
      {undo ? (
        <p className="flex items-center gap-2 text-ink-2" role="status">
          <Check className="h-4 w-4 shrink-0 text-ok" aria-hidden />
          Day saved.
          <Button variant="link" size="sm" busy={busy} onClick={() => void save(saved.before, true)}>
            Undo
          </Button>
        </p>
      ) : day === null && change ? (
        <button className="font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => setDay(fact.follow_up_date ?? "")}>
          Change the day
        </button>
      ) : day === null ? (
        <p className="flex flex-wrap items-center gap-2 text-warn">
          No day yet
          <button className="font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => setDay("")}>
            Set the day
          </button>
        </p>
      ) : (
        <DayForm
          day={day}
          busy={busy}
          onChange={(to) => {
            setFailed(null);
            setDay(to);
          }}
          onSave={() => void save(day)}
          onCancel={() => {
            setFailed(null);
            setDay(null);
          }}
        />
      )}
      {failed ? (
        <p role="alert" className="mt-1.5 text-bad">
          {failed}
        </p>
      ) : null}
    </div>
  );
}
