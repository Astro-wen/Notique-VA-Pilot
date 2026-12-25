/** A question gets the User's own words, not a yes: an open question, or a note the VA wrote a question on. The page and the server both ask here. */
export const wantsWords = (note: { section: string }, question: string | null | undefined) => note.section === "questions" || !!question;

/** What she can say is not right by herself. A promise has buttons of its own, and a question claims nothing. */
export const canSayNotRight = (note: { section: string }) => note.section !== "next_steps" && note.section !== "questions";
