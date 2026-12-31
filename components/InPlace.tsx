"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { UndoClock } from "@/lib/client/undoClock";
import { useGrow } from "./TaskThread";
import { UndoLine, useUndoClocks } from "./UndoLine";
import { Button, Fold, Textarea, composing, cx, useBackGuard } from "./ui";

/* Lists that are answered where they stand. An answered row gives way to one line that says what
   happened, with Undo, and that line then folds away, so the list is seen getting shorter. */

/** Longer than a row takes to fold away. */
const GONE_MS = 600;

interface Handled<T> {
  row: T;
  /** Where the row stood, so it keeps its place after the list behind has dropped it. */
  at: number;
  /** held: the answer is on its way. done: the line shows. leaving: the line folds away. undone: the row is back. */
  phase: "held" | "done" | "leaving" | "undone";
  text: React.ReactNode;
  undo?: () => Promise<unknown>;
  over?: () => void | Promise<unknown>;
  /** What waited for the end of Undo is on its way. The list behind may still hold the row until it is back. */
  sending?: boolean;
  busy: boolean;
  error: string | null;
}

export interface Answered<T extends { id: string }> {
  /** The rows to draw: the ones the list holds, and the answered ones still on their way out. */
  list: T[];
  /** The rows nobody has answered yet. */
  open: T[];
  /** Keeps a row on screen as it is while its answer is on the way, even when the list behind drops it. */
  hold: (row: T) => void;
  /** The answer did not go through. The row is as it was. */
  release: (id: string) => void;
  /**
   * The answer went through. The row gives way to one line that says so. problem: it came too late, and this says what is true.
   * over: a call that waits until Undo is no longer on offer. It runs once then, and never after Undo. The row stays away until its promise is back.
   */
  settle: (id: string, text: React.ReactNode, undo?: () => Promise<unknown>, more?: { problem?: string; over?: () => void | Promise<unknown> }) => void;
  clock: (id: string) => UndoClock;
  /** For AnswerRow. */
  of: (id: string) => Handled<T> | undefined;
  takeBack: (id: string) => void;
  /** Undo ends now, before its time. */
  finish: (id: string) => void;
  forget: (id: string) => void;
  cameBack: (id: string) => boolean;
  /** True while a row is unanswered or a line still shows. A card around the list closes when this turns false. */
  live: boolean;
  /** Clears the answered rows whose line has gone, for a card that closed around them. */
  sweep: () => void;
}

export function useAnswered<T extends { id: string }>(rows: T[]): Answered<T> {
  const [handled, setHandled] = useState<Record<string, Handled<T>>>({});
  const timers = useRef<Record<string, number>>({});
  const back = useRef(new Set<string>());
  const latest = useRef(handled);
  latest.current = handled;

  const patch = useCallback((id: string, part: Partial<Handled<T>> | null) => {
    setHandled((h) => {
      if (!h[id]) return h;
      if (part) return { ...h, [id]: { ...h[id], ...part } };
      const rest = { ...h };
      delete rest[id];
      return rest;
    });
  }, []);

  useEffect(() => {
    const running = timers.current;
    return () => Object.values(running).forEach((t) => window.clearTimeout(t));
  }, []);

  const here = new Set(rows.map((r) => r.id));
  const list = [...rows];
  for (const h of Object.values(handled).filter((x) => !here.has(x.row.id)).sort((a, b) => a.at - b.at)) list.splice(Math.min(h.at, list.length), 0, h.row);
  const order = useRef(list);
  order.current = list;

  const forget = (id: string) =>
    setHandled((h) => {
      // A row answered again in the meantime keeps its new answer.
      if (!h[id] || h[id].sending || (h[id].phase !== "leaving" && h[id].phase !== "undone")) return h;
      const rest = { ...h };
      delete rest[id];
      return rest;
    });
  // The line tells the list when it has folded away. This is for a line that was taken off the page before it could.
  const forgetLater = (id: string) => {
    window.clearTimeout(timers.current[id]);
    timers.current[id] = window.setTimeout(() => forget(id), GONE_MS);
  };
  // Undo is no longer on offer, and the line folds away.
  const finish = (id: string) => {
    const sent = latest.current[id]?.over?.();
    patch(id, { phase: "leaving", over: undefined, sending: !!sent });
    if (!sent) return forgetLater(id);
    const back = () => {
      patch(id, { sending: false });
      forget(id);
    };
    sent.then(back, back);
  };
  const clock = useUndoClocks(finish);

  return {
    list,
    clock,
    open: list.filter((r) => !handled[r.id] || handled[r.id].phase === "held" || handled[r.id].phase === "undone"),
    hold: (row) => {
      window.clearTimeout(timers.current[row.id]);
      clock(row.id).stop();
      setHandled((h) => ({ ...h, [row.id]: { row, at: Math.max(0, order.current.findIndex((r) => r.id === row.id)), phase: "held", text: "", busy: false, error: null } }));
    },
    release: (id) => patch(id, null),
    settle: (id, text, undo, more) => {
      back.current.add(id);
      patch(id, { phase: "done", text, undo, over: more?.over, busy: false, error: more?.problem ?? null });
      window.clearTimeout(timers.current[id]);
      clock(id).start();
    },
    of: (id) => handled[id],
    takeBack: (id) => {
      const h = latest.current[id];
      if (!h?.undo || h.busy || h.phase !== "done") return;
      clock(id).stop();
      patch(id, { busy: true, error: null });
      h.undo().then(
        () => {
          patch(id, { phase: "undone", busy: false });
          forgetLater(id);
        },
        (err: Error) => {
          patch(id, { busy: false, error: err.message });
          clock(id).start();
        },
      );
    },
    finish: (id) => {
      clock(id).stop();
      finish(id);
    },
    forget,
    cameBack: (id) => back.current.has(id),
    live: list.some((r) => handled[r.id]?.phase !== "leaving"),
    sweep: () => setHandled((h) => Object.fromEntries(Object.entries(h).filter(([, x]) => x.phase !== "leaving" || x.sending))),
  };
}

/**
 * One row of a list that is answered in place. `children` gets true while the answer is on its way.
 * The row and the line that replaces it are two rows of the list, so each folds on its own.
 */
export function AnswerRow<T extends { id: string }>({ answered, row, as = "div", receiptClassName, children }: { answered: Answered<T>; row: T; as?: "div" | "li"; /** For a list whose rows are cards: the line gets the same box. */ receiptClassName?: string; children: (held: boolean) => React.ReactNode }) {
  const h = answered.of(row.id);
  return (
    <>
      <Fold as={as} open={!h || h.phase === "held" || h.phase === "undone"} enter={answered.cameBack(row.id)}>
        {children(h?.phase === "held")}
      </Fold>
      <Fold as={as} open={h?.phase === "done"} enter onGone={() => answered.forget(row.id)}>
        {h ? (
          <UndoLine clock={answered.clock(row.id)} className={cx("flex items-start gap-2 py-3 text-read-sm text-ink-2", receiptClassName)} role="status">
            <Check className={cx("mt-0.5 h-4 w-4 shrink-0", h.error ? "invisible" : "text-ok")} aria-hidden />
            <span className={cx("min-w-0 flex-1", h.error && "text-bad")}>{h.error ?? h.text}</span>
            {h.undo && !h.error ? (
              <Button variant="link" size="sm" className="shrink-0" busy={h.busy} onClick={() => answered.takeBack(row.id)}>
                Undo
              </Button>
            ) : null}
          </UndoLine>
        ) : null}
      </Fold>
    </>
  );
}

/**
 * A note edited where it stands. The text is the caller's, so a refresh of the page behind never wipes it.
 * While the text differs from what was there, the Back button stays on the page and says why.
 */
export function EditInPlace({ label, value, original, onChange, onSave, onCancel, busy, error, max = 400, alsoChanged, children, beside }: { label: string; value: string; original: string; onChange: (text: string) => void; onSave: () => void; onCancel: () => void; busy?: boolean; error?: string | null; max?: number; /** Something in `children` differs from what was there. */ alsoChanged?: boolean; /** Another field of the same note, between the text and the buttons. */ children?: React.ReactNode; /** Another way to answer, between Save and Cancel. */ beside?: React.ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  const changed = value.trim() !== original.trim() || !!alsoChanged;
  useBackGuard(changed, () => setBlocked(true));
  // As tall as its sentence: the end of it is often what is wrong.
  const box = useRef<HTMLDivElement>(null);
  useGrow(box, value, 600);
  const note = error ?? (blocked && changed ? "This change is not saved yet. Save it or cancel." : null);
  return (
    <div ref={box}>
      <Textarea
        autoFocus
        aria-label={label}
        rows={3}
        maxLength={max}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          setBlocked(false);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSave();
          if (e.key === "Escape") onCancel();
        }}
      />
      {note ? (
        <p role="alert" className="mt-1 text-read-sm text-bad">
          {note}
        </p>
      ) : max - value.length <= 40 ? (
        <p className="mt-1 text-note-sm tabular-nums text-ink-3">
          {value.length} of {max}
        </p>
      ) : null}
      {children}
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="primary" busy={busy} onClick={onSave}>
          Save
        </Button>
        {beside}
        {/* Not greyed for the moment a save takes: it would only flicker. */}
        <Button size="sm" variant="ghost" onClick={() => !busy && onCancel()}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
