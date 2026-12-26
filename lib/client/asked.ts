import type { Fact } from "@/lib/types";

/** A question gets the User's own words, not a yes: an open question, or a note the VA wrote a question on. The page and the server both ask here. */
export const wantsWords = (note: { section: string }, question: string | null | undefined) => note.section === "questions" || !!question;

/** The same sentence: letter case, spaces and a final period aside. */
export const sameWords = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => s.trim().replace(/\s+/g, " ").replace(/\s?\.$/, "").toLowerCase());
  return x === y;
};

/** What she can say is not right by herself. A promise has buttons of its own, and a question claims nothing. */
export const canSayNotRight = (note: { section: string }) => note.section !== "next_steps" && note.section !== "questions";

/** She answered a question, and the VA has not settled the note yet. Then it is her answer that she can put right, not the note. */
export const isAnswer = (note: Pick<Fact, "verdict" | "answer">) => note.verdict === "insufficient" && !!note.answer && !note.answer.not_right;
