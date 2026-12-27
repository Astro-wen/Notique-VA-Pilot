import type { Task } from "@/lib/types";
import { hasFigures } from "./figures";

/** Finished work as the User takes it: what the phone's share sheet gets, and whether a file is named as its request. */

/** A finished text for the share sheet. An email that begins with its subject gives it as the title, so a text message never says "Subject:". */
export function shareOf(text: string): { title?: string; text: string } {
  const m = /^\s*subject:[^\S\n]*([^\n]*)\n([\s\S]*)$/i.exec(text);
  const rest = m?.[2].trim();
  // With nothing under it, that line is all there is to send.
  if (!m || !rest) return { text };
  const title = m[1].trim();
  return title ? { title, text: rest } : { text: rest };
}

/** Whether opening this work from Files makes it used. What the User answered about it stays until the User changes it: "I will not use this" too. */
export const usedByOpening = (t: Pick<Task, "status" | "agent_feedback">): boolean => t.status === "delivered" && !["used_as_is", "edited", "not_used"].includes(t.agent_feedback ?? "");

const THANKS = /^(?:thank|thanks|you|so|very|much|a|lot|again|ok|okay|great|good|nice|perfect|wonderful|lovely)$/;
/** Whether a message on finished work only says thank you, to nobody or to the assistant by first name. With any other word, a figure or a question mark it may ask for something. */
export function onlyThanks(body: string, name: string | null): boolean {
  if (/[^\p{L}\s.,!]/u.test(body)) return false;
  const words = body.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.some((w) => w.startsWith("thank")) && words.every((w) => THANKS.test(w) || w === name?.toLowerCase());
}

/** The most the name of a text saved in the app holds, as the server cuts it. */
export const NAME_MAX = 100;
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Whether a file says the same as its request: an ending such as ".pdf" and the signs a file cannot have make no difference. */
export function namedAs(file: string, request: string): boolean {
  const name = file.replace(/\.[a-z][a-z0-9]{1,4}$/i, "");
  const [a, b] = [letters(name), letters(request)];
  return !!a && (a === b || (name.length >= NAME_MAX && b.startsWith(a)));
}

/** The title of finished work as the name of the thing: "Draft the prep email for Harold" is done, so it is the "Prep email for Harold". One that asks for more than that keeps its words. */
export function asThing(title: string): string {
  const m = /^(?:draft|write|prepare|create|put\s+together)\s+(?:the|an?)\s+(?=\S)/i.exec(title);
  if (!m || /\b(?:and|then)\s+(?:add|ask|book|call|check|confirm|create|draft|email|find|get|make|order|post|prepare|print|review|schedule|send|set|share|text|update|write)\b/i.test(title)) return title;
  return title[m[0].length].toUpperCase() + title.slice(m[0].length + 1);
}

/** A day that is another one tomorrow. */
const PASSING = /\b(?:today|tonight|tomorrow|(?:this|next)\s+(?:morning|afternoon|evening|week|weekend|month))\b/i;

/**
 * The line that says when work is there, under a question about it: "Expected Monday" alone reads as the time by which the
 * User must answer. A title with an amount or a day in it is not repeated: here nothing says whether that still holds.
 */
export function expectedWork(title: string, line: string): string {
  const thing = hasFigures(title) || PASSING.test(title) ? title : asThing(title);
  return line.replace(/^(?:Was expected|Expected)\b/, (word) => `${thing === title ? "Finished work" : thing} ${word.toLowerCase()}`);
}
