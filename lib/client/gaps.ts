/* A line under "Check before you deliver" was written with the draft. An amount or a day it names can have changed since. */
import type { ChangedSince } from "@/lib/types";
import { amountParts, stillThere, type AmountPart, type CorrectedAway, type Correction } from "./amounts";

/** Where one thing a line asks for ends and the next begins. */
const NEXT = /[;:]|[.,](?=\s|$)|\b(?:and|but)\b/i;
/** What the draft must not say. An older figure behind these words is right as it stands. */
const NOT_THERE = /\b(?:(?:not|never|no longer)|(?:does|do|is|are)n['’]t|without|instead of|rather than|remove|replace|delete)\b(?!\s+(?:before|later|after|more|less|known|yet)\b)/i;

/**
 * A line of that list as it holds now, in parts, with an older amount or day struck and the new one behind it. Null
 * when the older one is the thing it asks for: the line would tell the VA to put it back. `away` is what the User
 * corrected, `changes` the newer notes, `corrected` the note of the request itself.
 */
export function gapNow(line: string, away: CorrectedAway[] | undefined, changes: ChangedSince[] = [], corrected: Correction[] = []): AmountPart[] | null {
  // What nobody has checked yet changes nothing here. Whoever made a change, the same rule finds its day.
  const sure = changes.filter((c) => c.checked || c.by_user).map((c) => ({ ...c, by_user: true }));
  const parts: (AmountPart & { old?: boolean })[] = amountParts(line, sure, corrected).flatMap((part) => {
    if (part.now !== undefined) return [{ ...part, old: true }];
    const found = (away ?? []).flatMap((c) => stillThere(part.text, [c])).sort((a, b) => part.text.indexOf(a.is) - part.text.indexOf(b.is))[0];
    if (!found) return [part];
    const at = part.text.indexOf(found.is);
    return [{ text: part.text.slice(0, at) }, { text: found.is, now: found.now ?? undefined, old: true }, { text: part.text.slice(at + found.is.length) }].filter((p) => p.text);
  });
  if (!parts.some((p) => p.old)) return [{ text: line }];
  // Both figures: what it asks is settled.
  const both = parts.some((p) => p.old && p.now && line.includes(p.now));
  // What stands in front of each older figure, up to the thing before it.
  const wrong = parts.map((p, i) => !!p.old && !NOT_THERE.test(parts.slice(0, i).map((x) => x.text).join("").split(NEXT).at(-1)!));
  if (!wrong.includes(true)) return [{ text: line }];
  const things = parts.map((p, i) => (wrong[i] ? "\0" : p.text)).join("").split(NEXT);
  const more = things.some((t) => !t.includes("\0") && /\p{L}{3}/u.test(t) && !NOT_THERE.test(t));
  if (!more || both || parts.some((p, i) => wrong[i] && !p.now)) return null;
  return parts.map((p, i) => (wrong[i] ? { text: p.text, now: p.now } : { text: p.text }));
}
