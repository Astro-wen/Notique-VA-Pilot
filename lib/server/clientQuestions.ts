import type { ClientQuestions, Fact } from "@/lib/types";

/**
 * The open questions about a client: the notes that stand on the client page, and the ones a VA left for the User. The
 * ones noted since the ticket was opened come first, and the newest first in each part. A question waits on the User
 * once its conversation is submitted. Until then the User has not been asked. One she answered stays, with her words,
 * until the VA has settled it.
 */
export function openQuestions(notes: Fact[], ticketOpened: string): ClientQuestions["questions"] {
  const opened = Date.parse(ticketOpened);
  const at = (f: Fact) => Date.parse(f.created_at);
  return notes
    .filter((f) => f.section === "questions" && (!f.resolved_at || f.answer))
    .sort((a, b) => Number(at(b) > opened) - Number(at(a) > opened) || at(b) - at(a))
    .map((f) => ({ id: f.id, statement: f.statement, event_id: f.event_id, event_title: f.event_title ?? "", event_occurred_at: f.event_occurred_at ?? null, ...(f.answer ? { answer: f.answer.text } : {}), state: f.answer ? "answered" : f.unverified ? "unverified" : f.verdict === "insufficient" ? "waiting" : "verified" }));
}
