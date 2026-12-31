"use client";
import { amountParts, type AmountPart, type Correction, type Hand } from "@/lib/client/amounts";
import { dayNeededBy } from "@/lib/client/format";
import { numbersHeld } from "@/lib/client/words";
import type { ChangedSince } from "@/lib/types";
import { Linked } from "./TaskThread";

/** The words of a request, with an amount or a day that has changed since struck through and the new one behind it. */
export function Amounts({ text, changes, corrected, hand, onAfter }: { text: string; changes?: ChangedSince[] | null; /** The note of the request, when the User corrected it. */ corrected?: Correction[]; /** The request, for its instruction: a day moved by hand is struck. */ hand?: (Hand & { only_needed?: boolean }) | null; /** Opens the later conversation the text begins with: After "...": */ onAfter?: () => void }) {
  return (
    <>
      {amountParts(text, changes, corrected, undefined, hand ?? null).map((part, i) =>
        part.now !== undefined ? (
          <Struck key={i} part={part} />
        ) : (
          <AfterLinked key={i} text={i === 0 ? dayNeededBy(part.text, hand) : part.text} onAfter={i === 0 ? onAfter : undefined} />
        ),
      )}
    </>
  );
}

export const Struck = ({ part }: { part: AmountPart }) => (
  <span className="tabular-nums">
    <s className="text-ink-3">{part.text}</s>{part.now ? ` ${part.now}` : null}
  </span>
);

/** The title of a request in a list, struck where the server found a new amount or day. */
export function RowTitle({ title, parts }: { title: string; parts?: AmountPart[] }) {
  return numbersHeld(parts ?? [{ text: title }]).map((part, i) => (part.now !== undefined ? <Struck key={i} part={part} /> : part.text));
}

/** The title in `After "...": ` leads to that conversation. */
function AfterLinked({ text, onAfter }: { text: string; onAfter?: () => void }) {
  const title = onAfter ? /^After "([^"\n]+)": /.exec(text)?.[1] : undefined;
  if (!title) return <Linked text={text} />;
  return (
    <>
      After &quot;
      <button className="text-left text-accent hover:underline" onClick={onAfter}>
        {title}
      </button>
      <Linked text={text.slice(7 + title.length)} />
    </>
  );
}
