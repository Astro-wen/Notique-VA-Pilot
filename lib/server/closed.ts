/**
 * Who is open. An admin closes the account of somebody who left: nobody signs in with it, nothing is sent, checked or
 * paid for it, and no list has it. What it holds stays. Every place that lists or serves people asks here.
 */
import { db } from "./supabase";

export const isClosed = (person: { closed_at?: string | null } | null | undefined): boolean => !!person?.closed_at;

/** Only the open ones of a query on profiles. */
export const openOnly = <Q extends { is(column: "closed_at", value: null): Q }>(people: Q): Q => people.is("closed_at", null);

/** Whether this account is closed. Throws when it cannot be read: not known is not open. */
export async function closedAccount(id: string): Promise<boolean> {
  const res = await db().from("profiles").select("closed_at").eq("id", id).limit(1);
  if (res.error) throw res.error;
  return isClosed((res.data as { closed_at: string | null }[])[0]);
}

/** Leaves the rows of closed Users out of a query on a table with agent_id. For a job, whose limit must not fill up with them. */
export async function ofOpenUsers(): Promise<<Q extends { not(column: "agent_id", operator: "in", value: string): Q }>(rows: Q) => Q> {
  const res = await db().from("profiles").select("id").eq("role", "agent").not("closed_at", "is", null);
  if (res.error) throw res.error;
  const ids = (res.data as { id: string }[]).map((p) => p.id);
  return (rows) => (ids.length ? rows.not("agent_id", "in", `(${ids.join(",")})`) : rows);
}
