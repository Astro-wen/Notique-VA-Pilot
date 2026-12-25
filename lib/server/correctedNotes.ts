import { everyOf } from "./needed";
import { readOnNotes } from "./questions";
import { db } from "./supabase";

export interface CorrectedNote {
  id: string;
  project_id: string;
  section: string;
  statement: string;
  /** When the User said these words. */
  said_at: string;
  follow_up_date: string | null;
  verdict: string;
  verified_by: string | null;
  events: { agent_id: string; status: string; occurred_at: string } | { agent_id: string; status: string; occurred_at: string }[];
  tasks: { id: string; status: string }[] | null;
}

/**
 * The checked notes of these clients or Users that the User said are not right, as she put them right, until the VA has
 * settled them. The day is the one she gave with them, or else the one her words name.
 */
export async function correctedNotes(of: "project_id" | "events.agent_id", ids: string[], fail: (error: unknown) => Error): Promise<CorrectedNote[]> {
  const rows = await everyOf<CorrectedNote>(ids, (part) =>
    db()
      .from("facts")
      .select("id,project_id,section,statement,follow_up_date,verdict,verified_by,events!inner(agent_id,status,occurred_at),tasks(id,status)")
      .in(of, part)
      .eq("events.status", "submitted")
      .eq("verdict", "insufficient")
      .not("resolved_at", "is", null)
      .order("resolved_at", { ascending: false })
      .order("id"),
    fail,
  );
  const on = await readOnNotes(rows.map((r) => r.id), fail);
  return rows.flatMap((r) => {
    const { answer, settled } = on.get(r.id) ?? {};
    // One that had a day was on the list in any section, so her words are read there too.
    return answer?.not_right === "words" && !settled ? [{ ...r, section: r.follow_up_date ? "timeline" : r.section, statement: answer.text, follow_up_date: answer.day ?? null, said_at: answer.at }] : [];
  });
}
