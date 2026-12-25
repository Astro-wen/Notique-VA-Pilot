"use client";
import { dateTime } from "@/lib/client/format";
import type { Fact } from "@/lib/types";

/** A note the User answered: what was asked, and what they said. */
export function AnsweredNote({ note, answer, tz, client, onClient, className }: { note: string; answer: Fact["answer"]; tz?: string; /** Named where the list goes across clients. */ client?: string; onClient?: () => void; className?: string }) {
  if (!answer) return null;
  return (
    <div className={className ?? "py-3"}>
      <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{answer.question ?? note}</p>
      {answer.question ? <p className="mt-0.5 text-[13px] text-ink-3 [overflow-wrap:anywhere]">{note}</p> : null}
      <p className="mt-0.5 text-sm font-medium [overflow-wrap:anywhere]">{answer.text}</p>
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] tabular-nums text-ink-3 pointer-coarse:text-sm">
        {client ? (
          <button className="btn hover:text-ink hover:underline" onClick={onClient}>
            {client}
          </button>
        ) : null}
        <span>{dateTime(answer.at, tz)}</span>
      </p>
    </div>
  );
}
