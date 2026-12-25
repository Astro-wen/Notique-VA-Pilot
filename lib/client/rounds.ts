import type { FileRow, TaskMessage } from "@/lib/types";

/**
 * The files of the latest delivery, newest first, and the ones an earlier delivery carried. The thread
 * records each delivery, so a file saved after the delivery before last belongs to the latest one.
 */
export function deliveryRounds(detail: { messages: Pick<TaskMessage, "sender_role" | "body" | "created_at">[] }, files: FileRow[]): { latest: FileRow[]; earlier: FileRow[] } {
  const newestFirst = [...files].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const delivered = detail.messages.filter((m) => m.sender_role === "system" && /^[^:"]+ delivered /.test(m.body)).map((m) => m.created_at).sort();
  const before = delivered.length > 1 ? delivered[delivered.length - 2] : null;
  if (!before) return { latest: newestFirst, earlier: [] };
  const latest = newestFirst.filter((f) => f.created_at > before);
  return latest.length ? { latest, earlier: newestFirst.filter((f) => f.created_at <= before) } : { latest: newestFirst, earlier: [] };
}

/** The press that shows the files of earlier deliveries, for the User and on the ticket. */
export const earlierLabel = (count: number, shown: boolean): string => (shown ? "Hide earlier versions" : count === 1 ? "Show 1 earlier version" : `Show ${count} earlier versions`);
