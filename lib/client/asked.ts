/** A question gets the User's own words, not a yes: an open question, or a note the VA wrote a question on. The page and the server both ask here. */
export const wantsWords = (note: { section: string }, question: string | null | undefined) => note.section === "questions" || !!question;
