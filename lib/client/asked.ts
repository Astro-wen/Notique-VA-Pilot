import type { Fact } from "@/lib/types";
import { namesDay, oneDay, type Fix } from "./figures";
import { dayName } from "./format";

/** A question gets the User's own words, not a yes: an open question, or a note the VA wrote a question on. The page and the server both ask here. */
export const wantsWords = (note: { section: string }, question: string | null | undefined) => note.section === "questions" || !!question;

/** The same sentence: letter case, spaces and a final period aside. */
export const sameWords = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => s.trim().replace(/\s+/g, " ").replace(/\s?\.$/, "").toLowerCase());
  return x === y;
};

/** What she can say is not right by herself. A promise has buttons of its own, and a question claims nothing. */
export const canSayNotRight = (note: { section: string }) => note.section !== "next_steps" && note.section !== "questions";

/**
 * A note named a day, stored or only in its words, and the words the User gave in its place name none that can be read. The VA
 * sets it then, or leaves it empty on purpose. Not where the User set or cleared the day herself. said: the day the words were typed.
 */
export const dropsDay = (note: Pick<Fact, "section" | "statement" | "follow_up_date" | "answer">, words: string, said: string): boolean =>
  note.answer?.not_right === "words" && note.answer.day === undefined && !!(note.follow_up_date || oneDay(note.statement, said, note.section === "timeline")) && !oneDay(words, said);

/** She answered a question, and the VA has not settled the note yet. Then it is her answer that she can put right, not the note. */
export const isAnswer = (note: Pick<Fact, "verdict" | "answer">) => note.verdict === "insufficient" && !!note.answer && !note.answer.not_right;

/** What she typed about a note as one line, for a place that has no field for the day: her sentence where she changed it, and the day she picked where the sentence does not name it. An emptied box says nothing. today: the day she typed it. */
export function typedWords(typed: Pick<Fix, "text" | "day">, note: Pick<Fact, "statement" | "follow_up_date">, today: string): string {
  if (!typed.text.trim() && !typed.day) return "";
  const text = typed.text.trim() === note.statement.trim() ? "" : typed.text.trim();
  if (typed.day === (note.follow_up_date ?? "") || (text && (!typed.day || namesDay(text, typed.day, today)))) return text;
  return [text, typed.day ? dayName(typed.day) : "No day"].filter(Boolean).join(" ");
}
