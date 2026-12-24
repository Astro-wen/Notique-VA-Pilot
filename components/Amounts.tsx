"use client";
import { amountParts } from "@/lib/client/amounts";
import type { ChangedSince } from "@/lib/types";
import { Linked } from "./TaskThread";

/** The words of a request, with an amount that has changed since struck through and the new one behind it. */
export function Amounts({ text, changes }: { text: string; changes?: ChangedSince[] | null }) {
  return (
    <>
      {amountParts(text, changes).map((part, i) =>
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
