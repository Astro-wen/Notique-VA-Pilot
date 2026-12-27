import type { Task } from "@/lib/types";

type Opened = Pick<Task, "status" | "requested_via" | "is_request" | "day_kind" | "origin_event_id" | "origin_event_title" | "created_by">;

/**
 * Whether the text of a request was written for the User to read: her own words, or the line about what the assistant
 * was watching for. The text of a request that a conversation or a suggestion opened is an instruction for the assistant.
 */
export const forHerToRead = (t: Opened): boolean => t.requested_via === "watch" || (!!t.created_by && !t.origin_event_id);

/**
 * Where a request came from, as the User reads it. "Promised" and "asked for" only where that is stored. The day of a
 * showing or an appointment is no promise of this work, so then the line only names the conversation. The title is the
 * work of the assistant, not the words of the promise, so the line never calls it that.
 */
export function originLine(t: Opened): string | null {
  if (!t.origin_event_title) return null;
  const from = `From "${t.origin_event_title}"`;
  if (t.status === "suggested") return `Suggested follow-up from "${t.origin_event_title}"`;
  if (t.requested_via !== "auto") return from;
  if (t.is_request) return `You asked for this in "${t.origin_event_title}".`;
  return t.day_kind === "for" ? from : `From a promise you made in "${t.origin_event_title}".`;
}

/** The line a ticket's thread starts with when a conversation or a watch opened it. The opened request says it at the top. */
export const OPENED_LINE = /^(?:Opened automatically from ".+", where this was promised to the client\.|\S+ (?:promised|asked for) this in ".+"\.|Opened automatically because a watched condition was met\.|Something you were watching for happened\.)/;
