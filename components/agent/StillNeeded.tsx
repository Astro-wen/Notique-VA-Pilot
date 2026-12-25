"use client";
import { useEffect, useRef, useState } from "react";
import { ApiError, rpc } from "@/lib/client/api";
import { stillNeed } from "@/lib/client/format";
import { AnswerRow, type Answered } from "../InPlace";
import { Button } from "../ui";
import { CancelRequestDialog } from "./TaskCard";

export interface Doubt {
  id: string;
  title: string;
  /** Of the request. */
  status: string;
  /** The title of the conversation that raised the question. */
  after?: string | null;
  /** Named above the question where the list goes across clients. */
  client?: string;
  project_id?: string;
}

/** A little shorter than the line with Undo stays. */
const SEND_MS = 7000;

function Question({ doubt }: { doubt: Doubt }) {
  const { ask, title } = stillNeed(doubt.title);
  return (
    <>
      {doubt.client ? <span className="block [overflow-wrap:anywhere] text-[15px] font-semibold">{doubt.client}</span> : null}
      <span className="mt-0.5 block text-sm [overflow-wrap:anywhere]">{ask}</span>
      {title ? <span className="mt-0.5 block text-sm font-medium [overflow-wrap:anywhere]">{title}</span> : null}
      {doubt.after ? <span className="mt-0.5 block text-[13px] text-ink-3 pointer-coarse:text-sm">After &quot;{doubt.after}&quot;</span> : null}
    </>
  );
}

/**
 * Rows for a "Waiting on you" list: a later conversation may have made these requests unnecessary, and only the
 * User can say so. The parent holds `answered`, so its card stays while a last line still shows.
 */
export function StillNeeded({ answered, vaName, className, preview, onOpen, onChanged }: { answered: Answered<Doubt>; vaName: string | null; className?: string; /** For staff who look at her page: the rows without anything to press. */ preview?: boolean; onOpen: (doubt: Doubt) => void; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [cancelling, setCancelling] = useState<Doubt | null>(null);

  // "Still need it" cannot be taken back once the assistant has it, so it leaves when Undo is about to go. Leaving the
  // page sends it at once.
  const waiting = useRef(new Map<string, number>());
  useEffect(() => {
    const kept = waiting.current;
    const sendNow = () => {
      for (const [id, timer] of kept) {
        window.clearTimeout(timer);
        void rpc("keepTask", { task_id: id }, { keepalive: true }).catch(() => {});
      }
      kept.clear();
    };
    const hidden = () => document.visibilityState === "hidden" && sendNow();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", sendNow);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", sendNow);
      sendNow();
    };
  }, []);

  function keep(doubt: Doubt) {
    if (busy) return;
    setFailed(null);
    answered.hold(doubt);
    const timer = window.setTimeout(() => {
      waiting.current.delete(doubt.id);
      rpc("keepTask", { task_id: doubt.id }).then(onChanged, (err: Error) => {
        // The question stands again, with the reason under it.
        answered.release(doubt.id);
        setFailed({ id: doubt.id, message: err.message });
        if (err instanceof ApiError && err.status === 409) void onChanged();
      });
    }, SEND_MS);
    waiting.current.set(doubt.id, timer);
    answered.settle(doubt.id, vaName ? `Still with ${vaName}.` : "You still need this.", async () => {
      if (!waiting.current.has(doubt.id)) throw new Error("This can no longer be undone.");
      window.clearTimeout(timer);
      waiting.current.delete(doubt.id);
    });
  }

  async function answer(doubt: Doubt, key: string, call: () => Promise<unknown>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(key);
    setFailed(null);
    answered.hold(doubt);
    try {
      await call();
      await onChanged();
      answered.settle(doubt.id, done);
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

  if (preview)
    return answered.list.map((d) => (
      <li key={d.id} className="py-3">
        <Question doubt={d} />
      </li>
    ));

  return (
    <>
      {answered.list.map((d) => (
        <AnswerRow key={d.id} as="li" answered={answered} row={d} receiptClassName={className}>
          {() => (
            <div className={className}>
              <div className="py-3">
                <button className="btn block w-full text-left" onClick={() => onOpen(d)}>
                  <Question doubt={d} />
                </button>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" className="pointer-coarse:!h-11" onClick={() => keep(d)}>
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
        title={cancelling?.title}
        begun={!!cancelling && cancelling.status !== "received"}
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
