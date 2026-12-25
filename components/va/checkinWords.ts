import type { CheckinItem } from "@/lib/types";
import { toDo } from "./words";

/** The most one message asks about. More than that is no short reply from a phone. */
export const MOST_ASKED = 3;

const ended = (text: string) => (/[.?!]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** One thing the check-in asks, in a sentence that a short reply can answer. */
export function askLine(item: CheckinItem): string {
  const client = item.project_name || "your client";
  if (item.kind === "waiting") {
    // The question itself goes in the message, so a reply from the phone is enough. A very long one stays in Notique.
    const asked = item.question?.trim();
    return asked && asked.length <= 400 ? `A question about ${client}: ${ended(asked)}` : `I need your answer on ${client}: ${ended(item.title)}`;
  }
  if (item.kind === "suggested") {
    // "For Nora Blake, should I request two years of HOA minutes?" reads as one question. A title that names no work stays behind it.
    const work = toDo(item.title);
    return work ? `For ${client}, should I ${work}?` : `Should I do this for ${client}? ${ended(item.title)}`;
  }
  if (item.ask) return item.ask;
  if (item.kind === "unreviewed") return `Did this work for ${client}? ${ended(item.title)}`;
  return item.kind === "confirm" ? `Is this right about ${client}? ${ended(item.title)}` : `Have you asked ${client} yet? ${ended(item.title)}`;
}

/**
 * The message to the User, in the VA's own voice. It is read on a phone between two showings: one thing is one
 * sentence, and two or three are numbered, so each can be answered by its number.
 * mine: the first name of the VA, or null when she knows another one as her assistant.
 */
export function compose(items: CheckinItem[], userFirst: string, mine: string | null): string {
  if (items.length === 0) return "";
  const hello = mine ? `Hi ${userFirst}, it's ${mine}.` : `Hi ${userFirst}.`;
  return items.length === 1 ? `${hello} ${askLine(items[0])}` : [hello, ...items.map((it, i) => `${i + 1}. ${askLine(it)}`)].join("\n");
}

/** Words the VA wrote, with one more thing asked behind them. Behind a number stands the next one. */
export function withLine(text: string, item: CheckinItem): string {
  const last = /(?:^|\n)(\d)\. .*$/.exec(text.trimEnd());
  return `${text.trimEnd()}\n${last ? `${Number(last[1]) + 1}. ` : ""}${askLine(item)}`;
}

/** The same words without that thing, where it still stands as it was added. */
export const withoutLine = (text: string, item: CheckinItem) =>
  text
    .split("\n")
    .filter((line) => line.replace(/^\d\. /, "").trim() !== askLine(item))
    .join("\n");
