import type { ClientQuestions, Fact } from "@/lib/types";

/**
 * The open questions among the notes that stand for a client. The caller hands over the notes of the client page, so
 * what is open is decided there. The ones noted since the ticket was opened come first, and the newest first in each part.
 */
export function openQuestions(standing: Fact[], ticketOpened: string): ClientQuestions["questions"] {
  const opened = Date.parse(ticketOpened);
  const at = (f: Fact) => Date.parse(f.created_at);
  return standing
    .filter((f) => f.section === "questions" && !f.resolved_at)
    .sort((a, b) => Number(at(b) > opened) - Number(at(a) > opened) || at(b) - at(a))
    .map((f) => ({ id: f.id, statement: f.statement, event_id: f.event_id, event_title: f.event_title ?? "", event_occurred_at: f.event_occurred_at ?? null, verified: !f.unverified }));
}
