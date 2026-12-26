/**
 * The detail of a failure goes here and nowhere else. The person reads a plain sentence instead.
 * Addresses are cut out: a signed link in a message from a service would open the file it points to.
 */
export function logDetail(where: string, detail: unknown): void {
  const e = detail as { message?: unknown; code?: unknown } | null | undefined;
  const text = typeof detail === "string" ? detail : typeof e?.message === "string" ? e.message : String(detail ?? "no detail");
  const code = e && typeof e === "object" && (typeof e.code === "string" || typeof e.code === "number") ? ` (${e.code})` : "";
  console.error(`${where}: ${text.replace(/https?:\/\/\S+/g, "[address]").slice(0, 500)}${code}`);
}

/** The plain sentences for work that could not be done. They are stored and shown, so nothing else may be. */
export const NO_TEXT = "There is no text in this file. Ask for another copy.";
export const NO_SPEECH = "There is no speech in this recording. Ask for another copy.";
/** Only where the file itself is broken for certain: trying again cannot help, so no screen offers it. */
export const UNREADABLE = "This file could not be read. Ask for another copy.";
export const NOT_FINISHED = "We could not read this conversation.";
export const FILE_MISSING = "The file is missing. Delete this and add it again.";
export const NOT_SET_UP = "This is not set up yet. Tell your admin.";
/** The service turns every request down: the account is empty, or the key is refused. */
export const STOPPED = "This is not working right now. Tell your admin.";
export const CHECK_FAILED = "The check did not work. Try again.";
export const DRAFT_FAILED = "The draft could not be written. Try again, or write it yourself.";
export const UNAVAILABLE = "Notique is not available right now. Try again in a few minutes.";

function oneOf(known: string[], otherwise: string) {
  // Rows written before these sentences existed still hold the text of a service. It is never shown. An older row may hold only the beginning of a sentence.
  return (stored: string | null | undefined): string | null => (stored ? known.find((k) => k.startsWith(stored)) ?? otherwise : null);
}

/** Why a conversation could not be prepared, safe to show. */
export const conversationProblem = oneOf([NO_TEXT, NO_SPEECH, UNREADABLE, FILE_MISSING, NOT_SET_UP, STOPPED], NOT_FINISHED);
/** Why the check of a watch did not work, safe to show. */
export const watchProblem = oneOf([NOT_SET_UP, STOPPED], CHECK_FAILED);
/** Why a first draft is missing, safe to show. */
export const draftProblem = oneOf([NOT_SET_UP, STOPPED], DRAFT_FAILED);
