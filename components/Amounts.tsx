"use client";
import { amountParts, type Correction, type Hand } from "@/lib/client/amounts";
import type { ChangedSince } from "@/lib/types";
import { Linked } from "./TaskThread";

/** The words of a request, with an amount or a day that has changed since struck through and the new one behind it. */
export function Amounts({ text, changes, corrected, hand }: { text: string; changes?: ChangedSince[] | null; /** The note of the request, when the User corrected it. */ corrected?: Correction[]; /** The request, for its instruction: a day moved by hand is struck. */ hand?: Hand | null }) {
  return (
    <>
      {amountParts(text, changes, corrected, undefined, hand ?? null).map((part, i) =>
        part.now ? (
          <span key={i} className="tabular-nums">
            <s className="text-ink-3">{part.text}</s> {part.now}
          </span>
        ) : (
          <Linked key={i} text={part.text} />
        ),
      )}
    </>
  );
}
