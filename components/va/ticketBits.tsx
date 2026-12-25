"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ClipboardCopy } from "lucide-react";
import type { TicketMark } from "@/lib/types";
import { Badge, Button, Input, composing, cx } from "../ui";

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

export * from "./due";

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
