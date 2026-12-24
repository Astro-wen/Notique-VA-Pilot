"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ClipboardCopy } from "lucide-react";
import { dateTime, remaining } from "@/lib/client/format";
import type { Task } from "@/lib/types";
import { Button, cx } from "../ui";

/** A section heading inside a screen. Plain sentence case, never small capitals. */
export const heading = "text-[13px] font-semibold text-ink";

/** A field and the button beside it share one height, also on a touch screen where fields are taller. */
export const rowH = "!h-9 pointer-coarse:!h-11";
export const rowHSmall = "!h-8 pointer-coarse:!h-11";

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

/** A date and time that sits inside a sentence: "Delivered today 3:00 PM", not "Delivered Today 3:00 PM". */
export const inline = (when: string) => when.replace(/^(Today|Tomorrow|Yesterday)/, (day) => day.toLowerCase());

export type DueGroup = "overdue" | "today" | "new" | "later" | "waiting";

/** Where an open ticket stands against its promise, in the user's own time. Closed tickets get a plain line. */
export function ticketDue(task: Task, tz: string, userFirst: string): { group: DueGroup | null; text: string; tone: "bad" | "warn" | "plain" } {
  if (task.status === "delivered") return { group: null, text: `Delivered ${inline(dateTime(task.delivered_at, tz))}`, tone: "plain" };
  if (task.status === "cancelled") return { group: null, text: "Cancelled", tone: "plain" };
  if (task.status === "dismissed") return { group: null, text: "Dismissed", tone: "plain" };
  if (task.status === "suggested") return { group: null, text: `${userFirst} has not sent it yet`, tone: "plain" };
  if (task.status === "waiting") return { group: "waiting", text: `Waiting on ${userFirst}`, tone: "warn" };
  if (!task.eta) return { group: "new", text: "No ETA yet", tone: "plain" };
  const when = dateTime(task.eta, tz);
  if (new Date(task.eta).getTime() < Date.now()) return { group: "overdue", text: remaining(task.eta)?.text ?? "Overdue", tone: "bad" };
  if (when.startsWith("Today")) return { group: "today", text: `Due today ${when.slice("Today ".length)}`, tone: "warn" };
  return { group: "later", text: `Due ${inline(when)}`, tone: "plain" };
}

/** Open tickets in the order to work them: what is overdue, what is due today, new ones, the rest, then what waits on the user. */
export const DUE_ORDER: DueGroup[] = ["overdue", "today", "new", "later", "waiting"];

export function byDue(tz: string, userFirst: string) {
  return (a: Task, b: Task) => {
    const ga = DUE_ORDER.indexOf(ticketDue(a, tz, userFirst).group as DueGroup);
    const gb = DUE_ORDER.indexOf(ticketDue(b, tz, userFirst).group as DueGroup);
    return ga - gb || (a.eta ?? "").localeCompare(b.eta ?? "") || a.number - b.number;
  };
}
