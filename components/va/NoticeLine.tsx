"use client";
import { useEffect, useState } from "react";
import { noticeWords } from "@/lib/client/format";
import type { Notice } from "@/lib/types";

/** The margin keeps it clear of the bar with Deliver, which stays at the foot of the ticket. */
const press = "btn min-h-7 scroll-mb-20 font-medium text-accent hover:underline pointer-coarse:min-h-11";

/** That it was sent. It comes where the hand has just pressed, so in its first second it takes no press. */
function Texted({ first, onTold }: { first: string; onTold: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setReady(true), 1000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <button className={press} disabled={!ready} onClick={onTold}>
      I texted {first}
    </button>
  );
}

/**
 * Stands by what the User was given, and says what is certain: a notice leaves, left, or she opened the request. With a
 * text to send by hand, and once that was copied, under it, the press that says it was sent. Nothing above moves.
 */
export function NoticeLine({ notice, first, tz, copied, onCopy, onTold }: { notice: Notice; first: string; tz: string; /** The text was copied just now. */ copied: boolean; onCopy: (words: string) => void; onTold: () => void }) {
  const { words } = notice;
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 text-[13px] tabular-nums text-ink-3">
      <span>{noticeWords(notice, first, tz)}</span>
      {words ? (
        <div className="flex flex-col items-start">
          <button className={press} onClick={() => onCopy(words)}>
            Copy a text to send {first}
          </button>
          {copied ? <Texted first={first} onTold={onTold} /> : null}
        </div>
      ) : null}
    </div>
  );
}
