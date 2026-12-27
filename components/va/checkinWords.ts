import type { CheckinItem } from "@/lib/types";
import { toDo } from "./words";

/** What the check-in would ask now by itself. Today and the number beside Check-in count only this. */
export const askable = (it: CheckinItem): boolean => !it.asked_today && !it.here_today && !it.answered;

/** What the message asks first by itself: one that was never asked, else the one asked longest ago. What was asked today is not proposed again, nor what the User has had in Notique only since today, and what the User has answered already is not proposed at all. */
export function firstToAsk(items: CheckinItem[]): CheckinItem[] {
  const open = items.filter(askable);
  const never = open.find((it) => !it.asked_at);
  return (never ? [never] : [...open].sort((a, b) => Date.parse(a.asked_at ?? "") - Date.parse(b.asked_at ?? ""))).slice(0, 1);
}

export const keyOf = (item: CheckinItem) => `${item.kind}-${item.id}`;

/**
 * What the message asks about. asks: what the VA chose. Without a choice it is what stands in the message already (shown),
 * for as long as it is open: a newer question never takes its place, because the VA may be reading it out on the phone.
 * held: the words in the box stay as they are, so nothing new is asked in them.
 */
export function toAsk(items: CheckinItem[], asks: string[] | null, shown: string | null, held = false): CheckinItem[] {
  const chosen = asks?.flatMap((key) => items.find((it) => keyOf(it) === key) ?? []);
  // Everything the VA chose was answered meanwhile. What the VA took out by hand stays out.
  if (chosen && (chosen.length || !asks?.length || held)) return chosen;
  const still = items.find((it) => keyOf(it) === shown && !it.answered);
  return still ? [still] : firstToAsk(items);
}

/** The most one message asks about. More than that is no short reply from a phone. */
export const MOST_ASKED = 3;

const ended = (text: string) => (/[.?!]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** One thing the check-in asks, in a sentence that a short reply can answer. */
function askLine(item: CheckinItem): string {
  if (item.no_client) return item.ask ?? (item.kind === "waiting" ? `I need your answer: ${ended(item.title)}` : `Did this work for you? ${ended(item.title)}`);
  const client = item.project_name || "your client";
  if (item.kind === "suggested") {
    // "For Nora Blake, should I request two years of HOA minutes?" reads as one question. A title that names no work stays behind it.
    const work = toDo(item.title);
    return work ? `For ${client}, should I ${work}?` : `Should I do this for ${client}? ${ended(item.title)}`;
  }
  if (item.ask) return item.ask;
  if (item.kind === "waiting") return `I need your answer on ${client}: ${ended(item.title)}`;
  if (item.kind === "unreviewed") return `Did this work for ${client}? ${ended(item.title)}`;
  return item.kind === "confirm" ? `Is this right about ${client}? ${ended(item.title)}` : `Have you asked ${client} yet? ${ended(item.title)}`;
}

/**
 * The message to the User, in the VA's own voice. It is read on a phone between two showings: one thing is one
 * sentence, and two or three are numbered, so each can be answered by its number.
 * mine: the first name of the VA.
 */
export function compose(items: CheckinItem[], userFirst: string, mine: string): string {
  if (items.length === 0) return "";
  const hello = `Hi ${userFirst}, it's ${mine}.`;
  return items.length === 1 ? `${hello} ${askLine(items[0])}` : [hello, ...items.map((it, i) => `${i + 1}. ${askLine(it)}`)].join("\n");
}

/** The questions numbered from 1 on again. A number far from the one before it, as in "7. January", is the VA's own. */
function numbered(lines: string[]): { lines: string[]; last: number; next: number } {
  let was = 0;
  let next = 1;
  let last = -1;
  const out = lines.map((line, at) => {
    const n = Number(/^(\d)\. /.exec(line)?.[1] ?? 0);
    if (n <= was || n > was + 2) return line;
    was = n;
    last = at;
    return line.replace(/^\d/, String(next++));
  });
  return { lines: out, last, next };
}

/** The words in the box as the VA took them up, with what they ask. */
export interface TookUp {
  message: string;
  items: AskedItem[];
}
/** on_call: the VA wrote down the answer to it during the call. */
export type AskedItem = CheckinItem & { on_call?: boolean };

/**
 * What the words in the box ask: what is picked, and what they asked when the VA took them up, also once the User has
 * answered it. One whose sentence the VA takes out of the words is no longer asked. took: before the last change.
 */
export function asksIn(text: string, picked: CheckinItem[], took: TookUp | null): AskedItem[] {
  if (!text.trim()) return [];
  const before = (took?.items ?? []).filter((it) => picked.some((p) => keyOf(p) === keyOf(it)) || text.includes(askLine(it)) || !took?.message.includes(askLine(it)));
  return [...before, ...picked.filter((p) => !before.some((it) => keyOf(it) === keyOf(p)))];
}

/** Words the VA wrote, with one more thing asked behind the last question. asked: what the message asks about already. */
export function withLine(text: string, item: CheckinItem, asked: CheckinItem[] = []): string {
  const { lines, last, next } = numbered(text.trimEnd().split("\n"));
  const known = asked.map(askLine);
  const after = last < 0 ? lines.findLastIndex((line) => known.some((ask) => line.includes(ask))) : last;
  // Where no question is left as it was written, the new one stands at the end.
  lines.splice(after < 0 ? lines.length : after + 1, 0, `${last < 0 ? "" : `${next}. `}${askLine(item)}`);
  return lines.join("\n");
}

/** The same words without that thing, where it still stands as it was added. */
export function withoutLine(text: string, item: CheckinItem): string {
  const ask = askLine(item);
  const lines = text.split("\n").flatMap((line) => {
    if (!line.includes(ask)) return [line];
    // Words of the VA on the same line stay, the greeting too.
    const rest = line.replace(ask, "").replace(/ {2,}/g, " ").trim();
    return /^(\d\.)?$/.test(rest) ? [] : [rest];
  });
  return numbered(lines).lines.join("\n");
}

/** Whether the User answered what was asked and has another question there since: it reached them today, and the one in the words did not. A sentence that only reads differently may still ask the same. */
const askedAnew = (was: CheckinItem, now: CheckinItem) => !!now.here_today && !was.here_today && askLine(now) !== askLine(was);

/** Whether everything that the ready words ask has left the list, or gave way to another question on the same ticket: they were answered, or settled another way. Words the VA wrote themselves are not judged. */
export const nothingOpen = (message: string, asked: CheckinItem[], live: CheckinItem[], userFirst: string, mine: string): boolean =>
  asked.length > 0 && message === compose(asked, userFirst, mine) && !asked.some((it) => live.some((l) => keyOf(l) === keyOf(it) && !askedAnew(it, l)));

/** What the message asked when the VA wrote down the answer to it, and when that was. */
export interface Heard {
  items: CheckinItem[];
  at: number;
}
/** An answer that was written down longer ago than this may come from another call than the one that is logged. */
const SAME_CALL_MS = 2 * 60 * 1000;

/**
 * The VA wrote down the answer to an item before saying how it was asked. picked: what the message asked then. One that was
 * asked before may have been answered to that earlier message, so it is not taken for asked now.
 */
export function heardWith(last: Heard | null, item: CheckinItem, picked: CheckinItem[], at = Date.now()): Heard | null {
  if (item.asked_at || !picked.some((it) => keyOf(it) === keyOf(item))) return last;
  const before = heardOn(last, at) ?? [];
  return { items: [...before, ...picked.filter((it) => !before.some((b) => keyOf(b) === keyOf(it)))].slice(-MOST_ASKED), at };
}

/** What was asked on the call that the VA now says they made. Null when nothing was answered just before. */
export const heardOn = (last: Heard | null, at = Date.now()): CheckinItem[] | null => (last && at - last.at <= SAME_CALL_MS ? last.items : null);

/** Opens the VA's own mail with the message in it. */
export const mailTo = (address: string, message: string): string => `mailto:${encodeURIComponent(address).replace(/%40/g, "@")}${message.trim() ? `?body=${encodeURIComponent(message.replace(/\r?\n/g, "\r\n"))}` : ""}`;

/** The step beside the message that the VA takes themselves, by what is on file for the User. */
export const sendStep = (userFirst: string, phone: boolean, email: boolean): string => (phone || email ? `${phone && email ? "Text or email" : phone ? "Text" : "Email"} this to ${userFirst}, then log it.` : "Send it yourself, then log it.");
/** The step stands only over words that can go out: not over an empty box, a call, or a question that is no longer open. */
export const showsStep = (message: string, over: boolean, how: string | null): boolean => !!message.trim() && !over && how !== "call";
