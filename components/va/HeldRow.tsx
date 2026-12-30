"use client";
import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import type { UndoClock } from "@/lib/client/undoClock";
import { UndoLine } from "../UndoLine";
import { Button, Fold } from "../ui";

/**
 * A row whose answer waits while Undo is on offer (see `useHeld`). The row gives way to one line that says what
 * happened, with Undo beside it, and that line folds away when the offer ends. `held` is true while Undo is on offer.
 */
export function HeldRow({ open, held, text, clock, onUndo, enter, onGone, children }: { open: boolean; held: boolean; text: string; clock: UndoClock; onUndo: () => void; enter?: boolean; onGone: () => void; children: React.ReactNode }) {
  // A row that comes back opens into its place.
  const wasHeld = useRef(false);
  useEffect(() => {
    if (held) wasHeld.current = true;
  }, [held]);
  return (
    <>
      <Fold as="li" open={open && !held} enter={enter || wasHeld.current} onGone={onGone}>
        {children}
      </Fold>
      <Fold as="li" open={open && held} enter onGone={onGone}>
        <UndoLine clock={clock} role="status" className="flex items-center gap-2 px-4 py-2.5 text-[13px] text-ink-2">
          <Check className="h-4 w-4 shrink-0 text-ok" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{text}</span>
          <Button size="sm" variant="ghost" onClick={onUndo}>
            Undo
          </Button>
        </UndoLine>
      </Fold>
    </>
  );
}
