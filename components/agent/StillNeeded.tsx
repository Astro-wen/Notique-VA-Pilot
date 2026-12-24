"use client";
import { useState } from "react";
import { ApiError, rpc } from "@/lib/client/api";
import { stillNeed } from "@/lib/client/format";
import { AnswerRow, type Answered } from "../InPlace";
import { Button } from "../ui";
import { CancelRequestDialog } from "./TaskCard";

export interface Doubt {
  id: string;
  title: string;
  /** Named above the question where the list goes across clients. */
  client?: string;
  project_id?: string;
}

/** Says that a request is still needed, or with `undo` that the question stands again. */
export const keepRequest = (id: string, undo?: boolean) => rpc("keepTask", { task_id: id, ...(undo ? { undo: true } : {}) });

/**
 * Rows for a "Waiting on you" list: a later conversation may have made these requests unnecessary, and only the
 * User can say so. The parent holds `answered`, so its card stays while a last line still shows.
 */
export function StillNeeded({ answered, vaName, className, onOpen, onChanged }: { answered: Answered<Doubt>; vaName: string; className?: string; onOpen: (doubt: Doubt) => void; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [cancelling, setCancelling] = useState<Doubt | null>(null);

  async function answer(doubt: Doubt, key: string, call: () => Promise<unknown>, done: string, undo?: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    setFailed(null);
    answered.hold(doubt);
    try {
      await call();
      await onChanged();
      answered.settle(doubt.id, done, undo && (() => undo().then(onChanged)));
      return true;
    } catch (err) {
      answered.release(doubt.id);
      setFailed({ id: doubt.id, message: (err as Error).message });
      // The assistant settled it first. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {answered.list.map((d) => (
        <AnswerRow key={d.id} as="li" answered={answered} row={d} receiptClassName={className}>
          {() => (
            <div className={className}>
              <div className="py-3">
                <button className="btn block w-full text-left" onClick={() => onOpen(d)}>
                  {d.client ? <span className="block truncate text-[15px] font-semibold">{d.client}</span> : null}
                  <span className="mt-0.5 block text-sm">{stillNeed(d.title)}</span>
                </button>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" className="pointer-coarse:!h-11" busy={busy === `k${d.id}`} onClick={() => void answer(d, `k${d.id}`, () => keepRequest(d.id), `Still with ${vaName}.`, () => keepRequest(d.id, true))}>
                    Still need it
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:!h-11"
                    onClick={() => {
                      if (busy) return;
                      setFailed(null);
                      setCancelling(d);
                    }}
                  >
                    Cancel request
                  </Button>
                </div>
                {failed?.id === d.id && !cancelling ? (
                  <p role="alert" className="mt-2 text-[13px] text-bad">
                    {failed.message}
                  </p>
                ) : null}
              </div>
            </div>
          )}
        </AnswerRow>
      ))}
      <CancelRequestDialog
        open={!!cancelling}
        vaName={vaName}
        busy={!!cancelling && busy === `c${cancelling.id}`}
        error={cancelling && failed?.id === cancelling.id ? failed.message : null}
        onClose={() => setCancelling(null)}
        onConfirm={() => {
          const d = cancelling;
          // It cannot be taken back, so there is no Undo on the line.
          if (d) void answer(d, `c${d.id}`, () => rpc("cancelTask", { task_id: d.id }), "Request cancelled.").then((ok) => ok && setCancelling(null));
        }}
      />
    </>
  );
}
