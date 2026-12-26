/** Who sent a request, or wrote it down for the User, and when: the first line of what the ticket knows of its way here. */
import type { Task } from "@/lib/types";
import type { LogRow } from "./needed";

/** A person sent these. What came out of a conversation or a watch, nobody sent. */
export const SENT = ["in_app", "several", "text", "email", "call"];

/**
 * yes: the log row of the yes to a suggestion, whoever gave it or wrote it down. Null when nobody sent it, when it is
 * a suggestion that still waits, or when it is not known who did.
 */
export function sentBy(task: Pick<Task, "agent_id" | "status" | "requested_via" | "assigned_at" | "created_at" | "created_by">, yes: Pick<LogRow, "actor_id"> | undefined): { id: string; at: string; logged: boolean } | null {
  if (!task.assigned_at && task.status === "cancelled") return null;
  if (task.status === "suggested" || !SENT.includes(task.requested_via ?? "")) return null;
  const id = yes ? yes.actor_id : task.created_by;
  return id ? { id, at: task.assigned_at ?? task.created_at, logged: id !== task.agent_id } : null;
}
