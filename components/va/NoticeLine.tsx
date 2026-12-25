"use client";
import { noticeWords } from "@/lib/client/format";
import type { Notice } from "@/lib/types";

const press = "btn min-h-7 font-medium text-accent hover:underline pointer-coarse:min-h-11";

/**
 * Stands by what the User was given, and says what is certain: a notice leaves, left, or she opened the request. With a
 * text to send by hand, and once that was copied the press that says it was sent.
 */
export function NoticeLine({ notice, first, tz, copied, onCopy, onTold }: { notice: Notice; first: string; tz: string; /** The text was copied just now. */ copied: boolean; onCopy: (words: string) => void; onTold: () => void }) {
  const { words } = notice;
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-[13px] tabular-nums text-ink-3">
      <span>{noticeWords(notice, first, tz)}</span>
      {words ? (
        <button className={press} onClick={() => onCopy(words)}>
          Copy a text for {first}
        </button>
      ) : null}
      {words && copied ? (
        <button className={press} onClick={onTold}>
          I texted her
        </button>
      ) : null}
    </p>
  );
}
