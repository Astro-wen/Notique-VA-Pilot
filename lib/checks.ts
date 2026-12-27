/** What a VA has to tick before a conversation is submitted. The page shows these, and the server asks for the same. */
import type { CheckKey, EventSource } from "./types";

export const CHECK_KEYS: CheckKey[] = ["consent", "pii", "fair_housing", "type_match"];

export const isRecorded = (source: EventSource | undefined) => source === "recording" || source === "voice_memo";

/** The checks a conversation needs. Only a recording asks for everyone's consent. */
export function checksFor(source: EventSource | undefined): CheckKey[] {
  return CHECK_KEYS.filter((k) => k !== "consent" || isRecorded(source));
}

/** How sure the reading has to be of a note for one press to approve it with the others. Below this the VA reads it by itself. */
export const CLEAR_FROM = 0.9;
