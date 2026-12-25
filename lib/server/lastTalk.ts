import type { EventRow } from "@/lib/types";
import { inParts } from "./needed";
import { readOnNotes } from "./questions";
import { db } from "./supabase";

/** A note of a conversation, as far as it tells whether the summary still holds. */
export interface SummaryNote {
  section: string;
  statement: string;
  ai_statement: string | null;
  verdict: string;
  verified_at: string | null;
  resolved_at: string | null;
  /** What the User answered in their own words. */
  answer?: { text: string; not_right?: string } | null;
}

/** The numbers and weekdays in a sentence. "660" and "$660,000" are the same. */
const told = (text: string) => (text.toLowerCase().match(/\d+(?:,\d{3})*|(?:mon|tues|wednes|thurs|fri|satur|sun)day/g) ?? []).map((x) => x.replace(/,/g, "").replace(/(?:000)+$/, ""));

/** Whether an answer in words leaves the note as it is: it does not begin with a no, and names no other number or day than the note does. */
function leavesIt(note: SummaryNote): boolean {
  if (!note.answer || note.answer.not_right) return false;
  const known = told(note.statement);
  return !/^\W*(?:no|nope|not|never|wrong)\b/i.test(note.answer.text) && (!known.length || told(note.answer.text).every((x) => known.includes(x)));
}

/**
 * Whether the summary of a conversation is shown. The one rule for the User's page, Deal status and the copy of a User's data.
 * 1. Submit is the VA's yes to the summary as it stands, and so is saving it by hand. A note decided before the later of the two (`confirmed`) never counts.
 * 2. A note declined, or given other words or another day, after that counts until the next yes. Before the first one every such note counts.
 * 3. A note the User is asked about counts until the User answers, and then until the VA has settled it, unless the answer leaves the note as it is.
 * 4. An open question that waits, was answered or was declined never counts.
 */
export function summaryHolds(notes: SummaryNote[], confirmed: string | null, submitted: boolean): boolean {
  return !notes.some((n) => {
    if (n.section === "questions" && (n.verdict === "insufficient" || n.verdict === "declined")) return false;
    if (n.verdict === "insufficient") return !n.resolved_at || !leavesIt(n);
    if (confirmed && !(n.verified_at && Date.parse(n.verified_at) > Date.parse(confirmed))) return false;
    const reworded = n.ai_statement !== null && n.ai_statement.trim() !== n.statement.trim();
    // On a submitted conversation an approval is the User's yes, or the VA's, to the words that stood there, also when the VA had written them.
    return n.verdict === "declined" || (n.verdict === "edited" && !!confirmed) || (reworded && !submitted);
  });
}

/** The newest verified conversation of a client, with its summary while that still holds. The events come newest first. */
export async function lastTalk(events: EventRow[], fail: (error: unknown) => Error): Promise<{ event_id: string; summary: string | null } | null> {
  const [event] = await withSummariesThatHold(events.filter((e) => e.status === "submitted").slice(0, 1), new Set(), fail);
  return event ? { event_id: event.id, summary: event.summary || null } : null;
}

/**
 * The conversations of a client as their User reads them: a summary that no longer agrees with its notes is left out.
 * hers: the notes the User put right. Until the conversation is verified the page says itself that the summary is older than those.
 */
export async function withSummariesThatHold(events: EventRow[], hers: Set<string>, fail: (error: unknown) => Error): Promise<EventRow[]> {
  const ids = events.filter((e) => e.summary).map((e) => e.id);
  const [notes, log] = await Promise.all([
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
      const res = await db().from("audit_log").select("object_id,action,at").in("action", ["event.summary", "event.submit"]).in("object_id", part).order("at", { ascending: false }).limit(1000);
      if (res.error) throw fail(res.error);
      return res.data as { object_id: string; action: string; at: string }[];
    }),
  ]);
  const answers = await readOnNotes(notes.filter((n) => n.verdict === "insufficient" && n.resolved_at).map((n) => n.id), fail);
  return events.map((e) => {
    if (!e.summary) return e;
    const of = (action: string) => log.find((r) => r.object_id === e.id && r.action === action)?.at ?? null;
    // Opened again, the conversation has lost the moment it was submitted, and the log still has it.
    const sent = e.submitted_at ?? of("event.submit");
    const confirmed = [sent, of("event.summary")].filter((at) => at !== null).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
    const mine = notes.filter((n) => n.event_id === e.id && (sent || !hers.has(n.id))).map((n) => ({ ...n, answer: answers.get(n.id)?.answer }));
    return summaryHolds(mine, confirmed, e.status === "submitted") ? e : { ...e, summary: null };
  });
}
