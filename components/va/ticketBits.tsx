"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ClipboardCopy } from "lucide-react";
import { dateTime, inSentence, remaining, spanWords } from "@/lib/client/format";
import type { Task, TicketMark } from "@/lib/types";
import { nextWorkDay } from "@/lib/server/time";
import { Badge, Button, Input, composing, cx } from "../ui";
import { dayLine, missedDay, wantedText } from "./words";

/** A label inside a card. A section of the page itself is a SectionTitle. */
export const heading = "text-[13px] font-semibold text-ink";

/** A field and the button beside it share one height, also on a touch screen where fields are taller. */
export const rowH = "!h-9 pointer-coarse:!h-11";
export const rowHSmall = "!h-8 pointer-coarse:!h-11";

/** Beside the title of a ticket until a VA opens it. */
export const NewMark = ({ mark, className }: { mark: TicketMark; className?: string }) => (
  <Badge tone={mark === "New" ? "accent" : "warn"} className={cx("!min-h-0 !py-0", className)}>
    {mark}
  </Badge>
);

/** For a moment after an action, the button that was pressed says what happened. */
export function useFlash(ms = 1800): [string | null, (key: string) => void] {
  const [key, setKey] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const flash = useCallback(
    (next: string) => {
      if (timer.current) window.clearTimeout(timer.current);
      setKey(next);
      timer.current = window.setTimeout(() => setKey(null), ms);
    },
    [ms],
  );
  return [key, flash];
}

/** Two labels in one place. Both take up room, so the button keeps its width when the label changes. */
export function Swap({ a, b, second }: { a: React.ReactNode; b: React.ReactNode; second: boolean }) {
  return (
    <span className="inline-grid justify-items-center">
      <span className={cx("col-start-1 row-start-1", second && "invisible")} aria-hidden={second || undefined}>
        {a}
      </span>
      <span className={cx("col-start-1 row-start-1", !second && "invisible")} aria-hidden={!second || undefined}>
        {b}
      </span>
    </span>
  );
}

/** Puts words on the clipboard. False when the browser does not allow it. */
export const copyWords = (words: string): Promise<boolean> => navigator.clipboard.writeText(words).then(() => true, () => false);

/** Copies text and answers on the button itself. */
export function CopyButton({ text, label, size = "sm", variant, className, disabled, onResult }: { text: () => string; label: string; size?: "sm" | "md"; variant?: "primary" | "outline" | "ghost"; className?: string; disabled?: boolean; onResult?: (ok: boolean) => void }) {
  const [flashed, flash] = useFlash(2000);
  async function copy() {
    let ok = true;
    try {
      await navigator.clipboard.writeText(text());
    } catch {
      ok = false;
    }
    flash(ok ? "done" : "failed");
    onResult?.(ok);
  }
  const icon = "h-3.5 w-3.5";
  return (
    <Button size={size} variant={variant} className={className} disabled={disabled} icon={flashed === "done" ? <Check className={icon} /> : <ClipboardCopy className={icon} />} onClick={copy}>
      <span aria-live="polite">
        <Swap a={label} b={flashed === "failed" ? "Not copied" : "Copied"} second={flashed !== null} />
      </span>
    </Button>
  );
}

export type DueGroup = "overdue" | "today" | "soon" | "new" | "later" | "waiting";

const ymd = (tz: string, at = new Date()) => {
  const of = (zone?: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  try {
    return of(tz);
  } catch {
    return of("America/Los_Angeles");
  }
};

/** The days after today that cannot wait for later: tomorrow, and every day before the next working day. */
const soonEnd = (tz: string) => Math.max(Date.parse(ymd(tz)) + 86400000, Date.parse(nextWorkDay(new Date(), tz)) - 86400000);

/** The heading over them: "Due tomorrow", or "Due before Monday" when that is further than tomorrow. */
export function soonLabel(tz: string): string {
  const [last, today] = [soonEnd(tz), Date.parse(ymd(tz))];
  return last === today + 86400000 ? "Due tomorrow" : `Due before ${new Date(last + 86400000).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}`;
}

/** The day the User promised the client, for a ticket with no ETA yet. */
export const promisedDay = (task: Task, tz: string) => (task.eta ? null : promisedFor(task, tz));

/** The same whether or not there is an ETA. `text` says what that day is, `late` is how long ago it was, in words. */
export function promisedFor(task: Task, tz: string): { group: "overdue" | "today" | "soon" | "later"; text: string; late: string | null } | null {
  if (!task.promised) return null;
  const at = Date.parse(task.promised);
  const today = Date.parse(ymd(tz));
  const text = wantedText(task, dayLine(task.promised, ymd(tz)), at < today);
  return { group: at < today ? "overdue" : at === today ? "today" : at - (task.day_kind === "before" ? 86400000 : 0) <= soonEnd(tz) ? "soon" : "later", text, late: at < today ? spanWords(at, today, "UTC") : null };
}

/** "Promised for today", on an open ticket whose ETA comes after the day the User gave. Null when it is in time. */
export function afterPromise(task: Task, tz: string, eta = task.eta): string | null {
  return missedDay(task, tz, eta) ? promisedFor(task, tz)?.text ?? null : null;
}

/** Where an open ticket stands against its ETA, or without one against the promised day, in the User's own time. Closed tickets get a plain line. */
export function ticketDue(task: Task, tz: string, userFirst: string): { group: DueGroup | null; text: string; tone: "bad" | "warn" | "plain" } {
  const due = openDue(task, tz, userFirst);
  if (task.status !== "waiting") return due;
  // Whoever it waits on, a day that is here or has passed is still said, in the words of Today.
  const pressing = due.group === "overdue" || due.group === "today";
  return { group: "waiting", text: pressing ? `${due.text}, waiting on ${userFirst}` : `Waiting on ${userFirst}`, tone: "warn" };
}

/** The same without a word on who has the next move. */
export function openDue(task: Task, tz: string, userFirst: string): { group: DueGroup | null; text: string; tone: "bad" | "warn" | "plain" } {
  if (task.status === "delivered") return { group: null, text: `Delivered ${inSentence(dateTime(task.delivered_at, tz))}`, tone: "plain" };
  if (task.status === "cancelled") return { group: null, text: "Cancelled", tone: "plain" };
  if (task.status === "dismissed") return { group: null, text: "Dismissed", tone: "plain" };
  if (task.status === "suggested") return { group: null, text: `${userFirst} has not sent it yet`, tone: "plain" };
  if (!task.eta) {
    const promised = promisedDay(task, tz);
    if (!promised) return { group: "new", text: "No ETA yet", tone: "plain" };
    if (promised.late) return { group: "overdue", text: `Overdue by ${promised.late}`, tone: "bad" };
    return promised.group === "today" ? { group: "today", text: "Due today", tone: "warn" } : { group: promised.group, text: promised.text, tone: "plain" };
  }
  const when = dateTime(task.eta, tz);
  if (new Date(task.eta).getTime() < Date.now()) return { group: "overdue", text: remaining(task.eta, tz)?.text ?? "Overdue", tone: "bad" };
  // The ETA is still ahead, so it is said plainly. The day it misses stands beside it in colour.
  if (missedDay(task, tz)) return { group: promisedFor(task, tz)?.group ?? "later", text: `Due ${inSentence(when)}`, tone: "plain" };
  return when.startsWith("Today") ? { group: "today", text: `Due ${inSentence(when)}`, tone: "warn" } : { group: Date.parse(ymd(tz, new Date(task.eta))) <= soonEnd(tz) ? "soon" : "later", text: `Due ${inSentence(when)}`, tone: "plain" };
}

/** Open tickets in the order to work them: what is overdue, due today and due before the next working day, the ones without a day, the rest, then what waits on the User. */
export const DUE_ORDER: DueGroup[] = ["overdue", "today", "soon", "new", "later", "waiting"];

/** A promise runs to the end of its day, so it sorts after an ETA on the same day. Once missed it is late by the whole day, so it sorts before. */
const dueAt = (task: Task, tz: string, late: boolean) => {
  const day = task.eta ? missedDay(task, tz) : task.promised;
  return day ? Date.parse(day) + (late ? 8 : 36) * 3600 * 1000 : task.eta ? new Date(task.eta).getTime() : 0;
};

export function byDue(tz: string, userFirst: string) {
  return (a: Task, b: Task) => {
    const ga = DUE_ORDER.indexOf(ticketDue(a, tz, userFirst).group as DueGroup);
    const gb = DUE_ORDER.indexOf(ticketDue(b, tz, userFirst).group as DueGroup);
    return ga - gb || dueAt(a, tz, ga === 0) - dueAt(b, tz, gb === 0) || a.number - b.number;
  };
}

/** Minutes worked, as a field that can be corrected. */
export function MinutesField({ id, value, onChange, onEnter, label }: { id?: string; value: string; onChange: (next: string) => void; onEnter?: () => void; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Input
        id={id}
        aria-label={label}
        className={cx(rowH, "!w-20 tabular-nums")}
        inputMode="numeric"
        maxLength={4}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e)) onEnter?.();
        }}
      />
      <span className="text-[13px] text-ink-2">min</span>
    </span>
  );
}
