"use client";
import { dateTime } from "@/lib/client/format";
import type { Fact } from "@/lib/types";

/** What the User answered, in their own words. */
export function AnswerWords({ answer, first }: { answer: Fact["answer"]; first: string }) {
  if (!answer) return null;
  return (
    <p className="mt-1 text-sm [overflow-wrap:anywhere]">
      <span className="text-ink-2">{first} answered:</span> <span className="font-medium">{answer.text}</span>
    </p>
  );
}

/** A note the User answered: what was asked, and what they said. */
export function AnsweredNote({ note, answer, first, tz, client, onClient, className }: { note: string; answer: Fact["answer"]; first: string; tz?: string; /** Named where the list goes across clients. */ client?: string; onClient?: () => void; className?: string }) {
  if (!answer) return null;
  return (
    <div className={className ?? "py-3"}>
      <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{answer.question ? `${/[.?!]$/.test(note.trim()) ? note.trim() : `${note.trim()}.`} ${answer.question}` : note}</p>
      <AnswerWords answer={answer} first={first} />
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] tabular-nums text-ink-3">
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
