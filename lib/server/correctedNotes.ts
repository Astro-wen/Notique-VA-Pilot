import { oneDay } from "@/lib/client/figures";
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
  /** The note named a day, not yet past when she said these words. */
  had_day: boolean;
  verdict: string;
  verified_by: string | null;
  events: { agent_id: string; status: string; occurred_at: string } | { agent_id: string; status: string; occurred_at: string }[];
  tasks: { id: string; status: string }[] | null;
}

/**
 * The checked notes of these clients or Users that the User said are not right, as she put them right, until the VA has
 * settled them. The day is the one she gave with them, or else the one her words name (noteDay).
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
    if (answer?.not_right !== "words" || settled) return [];
    // A day early, so that the day itself counts in every zone.
    const had_day = !!r.follow_up_date || !!oneDay(r.statement, new Date(Date.parse(answer.at) - 86400000).toISOString().slice(0, 10), r.section === "timeline");
    return [{ ...r, section: r.follow_up_date ? "timeline" : r.section, statement: answer.text, follow_up_date: answer.day ?? null, said_at: answer.at, had_day }];
  });
}
