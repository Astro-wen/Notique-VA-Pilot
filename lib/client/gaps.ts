/* A line under "Check before you deliver" was written with the draft. An amount or a day it names can have changed since. */
import type { ChangedSince } from "@/lib/types";
import { amountParts, stillThere, type AmountPart, type CorrectedAway, type Correction } from "./amounts";

/** Where one thing a line asks for ends and the next begins. */
const NEXT = /[;:]|[.,](?=\s|$)|\b(?:and|but)\b/i;
/** What the draft must not say. An older figure behind these words is right as it stands. */
const NOT_THERE = /\b(?:(?:not|never|no longer)|(?:does|do|is|are)n['’]t|without|instead of|rather than|remove|replace|delete)\b(?!\s+(?:before|later|after|more|less|known|yet)\b)/i;

/** Unverified, however the model puts it: "not yet verified", "currently unverified", "listed as unverified". */
const UNSURE = "(?:(?:currently|still|also|all|both|marked|listed)\\s+(?:as\\s+)?)*(?:unverified|not\\s+(?:yet\\s+)?(?:been\\s+)?verified(?:\\s+yet)?)(?!\\s+by\\b)";
const NOTES = "(?:unverified|unchecked)\\s+(?:AI\\s+)?notes?";
const WHY = new RegExp(`,?\\s+(?:since|because|as(?=\\s+(?:it|this|that|they|these|the|both)\\b))\\s+[^.;,\\d]{0,80}?(?:\\bunverified|\\b(?:not|none)\\b[^.;,\\d]{0,40}\\bverified(?:\\s+yet)?|\\b${NOTES})(?=[.;,]|$)`, "gi");
const ASIDE = new RegExp(`\\s*\\((?:${UNSURE}(?:\\s+(?:question|notes?))?|unverified,\\s+from\\s+[^()]*)\\)`, "gi");
const ASIDE_END = new RegExp(`[;,]\\s+${UNSURE}(?=\\))`, "gi");
/** Where a line came from, the VA's own message among it: "; this came from an unverified assistant message", "(the ticket note 'The seller.' is unverified)". */
const A_SOURCE = "(?:(?:AI|assistant|ticket|client)\\s+)?(?:notes?|messages?)";
const CAME_FROM = new RegExp(`(?:[.;]\\s+(?:this|it|that|these|they)|,\\s+which)\\s+(?:comes?|came|is|are)\\s+(?:only\\s+)?from\\s+(?:an?\\s+|the\\s+)?(?:unverified|unchecked)\\s+${A_SOURCE}(?=[.]|$)`, "gi");
const SOURCE_ASIDE = new RegExp(`\\s*\\((?:the|an?)\\s+${A_SOURCE}\\b[^()\\d]*\\s(?:is|are)\\s+${UNSURE}\\)`, "gi");
const SOURCE_AFTER = new RegExp(`[.;]\\s+(?:The\\s+${A_SOURCE}\\s+that\\s+(?:mentions?|says?|names?|states?)\\s+(?:it|this|that|them|these)|The\\s+source\\s+of\\s+this(?:\\s+\\p{Ll}+)?)\\s+(?:is|are)\\s+(?:${UNSURE}|not\\s+(?:yet\\s+)?checked(?:\\s+yet)?)(?=[.]|$)`, "giu");
const SOURCE_AND = new RegExp(`\\s+(?:comes?|came|is|are)\\s+from\\s+(?:an?\\s+)?(?:unverified|unchecked)\\s+${A_SOURCE}\\s+and(?=\\s+(?:must|needs?|should|has\\s+to|have\\s+to)\\s)`, "gi");
const WHICH = new RegExp(`,\\s+which\\s+(?:(?:is|are)\\s+${UNSURE}|(?:has|have)\\s+not\\s+(?:yet\\s+)?been\\s+verified(?:\\s+yet)?)(?:\\s+and\\s+came\\s+from\\s+${NOTES})?(?:,(?=\\s)|(?=[.;]|$))`, "gi");
const ONLY_THAT = new RegExp(`[.;]\\s+(?:(?:This|It|They|Both|These|All)(?:\\s+(?:fact|plan|detail|date))?\\s+(?:(?:is|are)\\s+(?:${UNSURE}|an\\s+unverified\\s+next\\s+step)|(?:comes?|came)\\s+from\\s+(?:an\\s+)?${NOTES})|The\\s+(?:facts|notes|profile)\\s+(?:lists?|marks?)\\s+(?:it|them|this(?:\\s+\\p{Ll}+)?)\\s+(?:as\\s+)?unverified)(?=[.]|$)`, "giu");
/** "The profile marks it unverified, though Tom reportedly confirmed it." */
const MARKED = /[.;]\s+The\s+(?:facts|notes?|profile)\s+(?:lists?|marks?)\s+(?:it|them|this)\s+(?:as\s+)?unverified,\s+(?:(?:even\s+)?though|although|but)\s+[^.;]*\bconfirmed\s+(?:it|them|this)(?=[.]|$)/gi;
/** "The unverified search details". A review or a source on the web is unverified by itself, and "Do not state the unverified size" is a warning. */
const THE_UNVERIFIED = /(?<=(?:^|[.;]\s+)(?:Confirm|Check|Verify)\s+)\b(the)\s+unverified\s+(?=\p{Ll})(?!(?:and|or|but)\b|(?:\p{L}+\s+)?(?:reviews?|sources?|listings?|claims?|contractors?|licen[cs]es?)\b)/giu;
const NEEDS = new RegExp(`\\s+(?:is|are)\\s+${UNSURE}\\s+and(?=\\s+needs?\\s)`, "gi");
const IS_UNSURE = new RegExp(`\\b(is|are)\\s+${UNSURE}(?:\\s+in\\s+the\\s+(?:client['’]s\\s+)?notes)?`, "gi");

/**
 * A line of that list says what to check, and not how far the notes were when the draft was written: they are checked
 * after it, and then "since the notes are unverified" is not true any more.
 */
export function toConfirm(line: string): string {
  const said = line
    .replace(WHY, "")
    .replace(ASIDE, "")
    .replace(ASIDE_END, "")
    .replace(WHICH, "")
    .replace(ONLY_THAT, "")
    .replace(MARKED, "")
    .replace(NEEDS, "")
    .replace(CAME_FROM, "")
    .replace(SOURCE_ASIDE, "")
    .replace(SOURCE_AFTER, "")
    .replace(SOURCE_AND, "")
    .replace(/\b(an?)\s+(?:unverified|unchecked)\s+(?=(?:assistant|ticket)\s+(?:notes?|messages?)\b)(\p{L})/giu, (_, the: string, next: string) => `${the[0]}${/a/i.test(next) ? "n" : ""} ${next}`)
    // "The verified note says", "An unverified note says". "A verified source" and "verified features" are the VA's own work.
    .replace(/\b(the)\s+(?:un)?verified\s+facts\b/gi, "$1 notes")
    .replace(/\b(the|an?)\s+(?:un)?verified\s+(?=(?:AI\s+)?(?:notes?|records?|entry)\b)(\p{L})/giu, (_, the: string, next: string) => `${/^the$/i.test(the) ? the : `${the[0]}${/[aeiou]/i.test(next) ? "n" : ""}`} ${next}`)
    .replace(/(^|[.]\s+)Unverified\s+notes\b/g, "$1Notes")
    .replace(/\bunverified\s+(?=notes\b)/g, "")
    .replace(THE_UNVERIFIED, "$1 ")
    .replace(IS_UNSURE, "$1 still to check")
    // No screen shows the VA such a file.
    .replace(/\s+against\s+the\s+(?:client(?:['’]s)?\s+)?file(?=[.,;]|\s+before\b|$)/gi, "")
    .trim()
    // "unverified notes used in the notes: ..." names them once. A line begins with a capital.
    .replace(/^notes used in the notes\b/i, "notes used")
    .replace(/^\p{Ll}+(?=\s)/u, (word) => word[0].toUpperCase() + word.slice(1));
  return /\p{L}{3}/u.test(said) ? said : line;
}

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
