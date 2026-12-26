import { oneDay } from "@/lib/client/figures";
import { everyOf } from "./needed";
import { readOnNotes } from "./questions";
import { db } from "./supabase";

export interface CorrectedNote {
  id: string;
  project_id: string;
  section: string;
  statement: string;
  /** When the User said these words. Not there while the note still stands in its own. */
  said_at?: string;
  follow_up_date: string | null;
  /** The note named a day, not yet past when she said these words. */
  had_day: boolean;
  verdict: string;
  verified_by: string | null;
  events: { agent_id: string; status: string; occurred_at: string } | { agent_id: string; status: string; occurred_at: string }[];
  tasks: { id: string; status: string }[] | null;
}

const ymd = (at: string, timezone: string) => new Date(at).toLocaleDateString("en-CA", { timeZone: timezone });

/**
 * The notes of these clients or Users that the VA has to settle: the checked ones that the User said are not right, as she
 * put them right, and the ones with a day that she was asked about and answered. The day is the one she gave with her
 * words, or else the one they name (noteDay). An answer that names no other day leaves the note with its own words and day.
 */
export async function correctedNotes(of: "project_id" | "events.agent_id", ids: string[], zone: (userId: string) => string, fail: (error: unknown) => Error): Promise<CorrectedNote[]> {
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
  return rows.flatMap((r): CorrectedNote[] => {
    const { answer, settled } = on.get(r.id) ?? {};
    // One that had a day was on the list in any section, so her words are read there too.
    if (!answer || answer.not_right === "no" || settled) return [];
    if (!answer.not_right) {
      const heard = Array.isArray(r.events) ? r.events[0] : r.events;
      const timezone = zone(heard.agent_id);
      const own = r.follow_up_date ?? oneDay(r.statement, ymd(heard.occurred_at, timezone), r.section === "timeline");
      const other = oneDay(answer.text, ymd(answer.at, timezone));
      if (!own) return [];
      if (!other || other === own) return [{ ...r, had_day: true }];
    }
    // A day early, so that the day itself counts in every zone.
    const had_day = !answer.not_right || !!r.follow_up_date || !!oneDay(r.statement, new Date(Date.parse(answer.at) - 86400000).toISOString().slice(0, 10), r.section === "timeline");
    return [{ ...r, section: r.follow_up_date ? "timeline" : r.section, statement: answer.text, follow_up_date: answer.day ?? null, said_at: answer.at, had_day }];
  });
}
