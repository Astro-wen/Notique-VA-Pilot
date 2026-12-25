import type { EventRow } from "@/lib/types";
import { inParts } from "./needed";
import { db } from "./supabase";

/** A note of a conversation, as far as it tells whether the summary still holds. */
export interface SummaryNote {
  section: string;
  statement: string;
  ai_statement: string | null;
  verdict: string;
  verified_at: string | null;
  resolved_at: string | null;
}

/**
 * Whether the summary says what the notes say. It was written with them, and rewritten by hand at `rewritten`, if ever.
 * After that a note got other words or was declined, or the User answered it in words nobody has worked in yet.
 */
export function summaryHolds(notes: SummaryNote[], rewritten: string | null): boolean {
  return !notes.some((n) => {
    if (n.verdict === "insufficient") return n.section !== "questions" && !!n.resolved_at;
    const changed = n.verdict === "declined" || (n.ai_statement !== null && n.ai_statement.trim() !== n.statement.trim());
    return changed && !(rewritten && n.verified_at && Date.parse(n.verified_at) <= Date.parse(rewritten));
  });
}

/** The newest verified conversation of a client, with its summary while that still holds. The events come newest first. */
export async function lastTalk(events: EventRow[], fail: (error: unknown) => Error): Promise<{ event_id: string; summary: string | null } | null> {
  const event = events.find((e) => e.status === "submitted");
  if (!event) return null;
  if (!event.summary) return { event_id: event.id, summary: null };
  const [notes, edits] = await Promise.all([
    db().from("facts").select("section,statement,ai_statement,verdict,verified_at,resolved_at").eq("event_id", event.id).eq("origin", "ai"),
    db().from("audit_log").select("at").eq("action", "event.summary").eq("object_id", event.id).order("at", { ascending: false }).limit(1),
  ]);
  if (notes.error || edits.error) throw fail(notes.error ?? edits.error);
  return { event_id: event.id, summary: summaryHolds(notes.data as SummaryNote[], (edits.data as { at: string }[])[0]?.at ?? null) ? event.summary : null };
}

/**
 * The conversations of a client as their User reads them: a summary that no longer agrees with its notes is left out.
 * hers: the notes the User put right. Until the conversation is verified the page says itself that the summary is older than those.
 */
export async function withSummariesThatHold(events: EventRow[], hers: Set<string>, fail: (error: unknown) => Error): Promise<EventRow[]> {
  const ids = events.filter((e) => e.summary).map((e) => e.id);
  const [notes, edits] = await Promise.all([
    inParts(ids, 50, async (part) => {
      // The database hands out at most 1000 rows at a time and does not say so.
      const all: (SummaryNote & { id: string; event_id: string })[] = [];
      for (let from = 0; ; from += 1000) {
        const res = await db().from("facts").select("id,event_id,section,statement,ai_statement,verdict,verified_at,resolved_at").in("event_id", part).eq("origin", "ai").order("id").range(from, from + 999);
        if (res.error) throw fail(res.error);
        all.push(...(res.data as typeof all));
        if (res.data.length < 1000) return all;
      }
    }),
    inParts(ids, 100, async (part) => {
      const res = await db().from("audit_log").select("object_id,at").eq("action", "event.summary").in("object_id", part).order("at", { ascending: false }).limit(1000);
      if (res.error) throw fail(res.error);
      return res.data as { object_id: string; at: string }[];
    }),
  ]);
  return events.map((e) => {
    const mine = notes.filter((n) => n.event_id === e.id && (e.status === "submitted" || !hers.has(n.id)));
    return !e.summary || summaryHolds(mine, edits.find((r) => r.object_id === e.id)?.at ?? null) ? e : { ...e, summary: null };
  });
}
