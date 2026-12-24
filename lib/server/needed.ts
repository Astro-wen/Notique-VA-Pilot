/**
 * What a ticket hangs on: the note, the day it is wanted by and its first line (DATES-7 A). A promise that is made anew
 * in later conversations is a chain of notes with one ticket. hangsOn is the one place that decides. Nobody else
 * repairs a day or a first line.
 *
 * The acts by hand are read from the audit log. So is the day of a ticket, which has no column: the newest entry counts.
 */
import { db } from "./supabase";
import { afterLine, changeLine, dayChanged, daySet, kept, lineWithoutDay, type Changed } from "./work";
import { isRequest, promisedDay, type TicketNote } from "./worklist";

export interface TicketDay {
  /** YYYY-MM-DD, or null when nobody named one. */
  day: string | null;
  /** The day is when the User needs it. False for a day promised to a client. */
  request: boolean;
}

export const NEEDED_BY = "task.needed_by";

/* ---------- The one decision ---------- */

/** One note of a promise. fallen: the VA declined it, the User answered "Not true", or its conversation is deleted. */
export interface ChainNote {
  id: string;
  /** When it arrived, and the day it arrived with. */
  at: string;
  day: string | null;
  statement: string;
  /** The title of its conversation. */
  title: string;
  fallen: boolean;
}

/** What a person did to a promise by hand. day is there when they set one, null when they took it away. */
export interface Act {
  at: string;
  by: string;
  /** The note it was done on. Null for a day set on the ticket itself. */
  note: string | null;
  ticket?: string;
  day?: string | null;
  /** The day before it, where the line names it. */
  from?: string | null;
  /** The User's correction of the note, which can change its words, its day or both. */
  changed?: Changed;
  /** Done on a note that had been thrown out. It counts only once that note stands again. */
  off?: boolean;
  /** The day came with a decision on the note in Verify, and goes when that decision is taken back. */
  decision?: boolean;
}

export interface Hangs {
  /** Null when no note of the chain stands. */
  note: string | null;
  day: string | null;
  line: string | null;
}

/** The ticket of this chain, oldest note first, after these acts, oldest act first. */
export function hangsOn(chain: ChainNote[], acts: Act[]): Hangs {
  const standing = chain.findLast((n) => !n.fallen) ?? null;
  const fallen = new Set(chain.filter((n) => n.fallen).map((n) => n.id));
  const counting = acts.filter((a) => !(a.off && a.note && fallen.has(a.note)));
  // The newest of the two decides the day: a person, or the standing note when it arrived.
  const newest = counting.findLast((a) => a.day !== undefined);
  const hand = newest && (!standing || newest.at > standing.at) ? newest : null;
  const day = hand ? (hand.day ?? null) : (standing?.day ?? null);
  const after = standing && standing !== chain[0] ? afterLine(standing.title, standing.statement, day) : null;
  // The User's own words for the standing note are told until somebody sets another day.
  const corrects = (a: Act) => a.changed && a.note === standing?.id && changeLine(a.by, a.changed)?.startsWith("Corrected by ") === true;
  const words = counting.findLast(corrects);
  const told = words?.changed ? changeLine(words.by, words.changed) : null;
  if (words && (!hand || words.at >= hand.at)) return { note: standing?.id ?? null, day, line: told };
  if (!hand) return { note: standing?.id ?? null, day, line: after };
  // Without a day no line is about one.
  if (!hand.day) return { note: standing?.id ?? null, day, line: lineWithoutDay(told ?? after) };
  return { note: standing?.id ?? null, day, line: hand.from && hand.from !== hand.day ? dayChanged(hand.by, hand.from, hand.day) : daySet(hand.by, hand.day) };
}

/* ---------- The record of what was done by hand ---------- */

export interface LogRow {
  object_id: string;
  actor_id: string | null;
  action: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail: any;
  at: string;
}

/** The actions that can change the day or the words of a note or a ticket. */
export const BY_HAND = [NEEDED_BY, "fact.day", "fact.correct", "fact.correct_undo", "fact.answer", "fact.answer_undo"];

/**
 * The acts that still count, from these rows of the log, oldest first. What was taken back is left out.
 * arrived: the day each note had before anybody changed it. Notes nobody changed are not in it.
 */
export function actsIn(rows: LogRow[], names: Record<string, string>): { acts: Act[]; arrived: Map<string, string | null> } {
  let acts: (Act & { way?: string })[] = [];
  const arrived = new Map<string, string | null>();
  for (const r of rows) {
    const d = r.detail ?? {};
    const act = { at: r.at, by: names[r.actor_id ?? ""] ?? "" };
    if (r.action === NEEDED_BY) {
      // Without a name the product kept what it found. That is no act.
      if (r.actor_id && !d.follows_note) acts.push({ ...act, note: null, ticket: r.object_id, day: d.needed_by ?? null, from: d.before ?? null });
      continue;
    }
    const note = r.object_id;
    const before = r.action === "fact.day" ? d.before : d.before_follow_up_date;
    if (before !== undefined && !arrived.has(note)) arrived.set(note, before);
    const mine = (a: Act) => a.note === note;
    if (r.action === "fact.day") {
      const last = acts.findLast((a) => mine(a) && a.day !== undefined);
      if (d.undo) {
        // The User has seen and corrected the note since: what the VA had decided before that stays.
        const seen = acts.findLast((a) => mine(a) && a.changed)?.at ?? "";
        acts = acts.filter((a) => !(mine(a) && a.decision && a.at > seen));
      } else if (d.same ?? d.day === d.before) {
        // Saved by itself with the day it already had. From then on that day is no part of a decision.
        if (last?.decision && d.only) last.decision = false;
      } else acts.push({ ...act, note, day: d.day ?? null, decision: !d.only, off: d.off === true });
      continue;
    }
    const way = r.action.replace("_undo", "");
    if (way !== r.action) {
      const last = acts.findLast((a) => mine(a) && a.way === way);
      acts = acts.filter((a) => a !== last);
      continue;
    }
    if (typeof d.statement !== "string" || (way === "fact.answer" && d.answer !== "fix")) {
      acts.push({ ...act, note, way });
      continue;
    }
    // Rows from before round seven do not say whether the day moved. The day that is left does.
    const moved = d.moved ?? ("due" in d && (d.due !== d.before_follow_up_date || Object.keys(d.days ?? {}).length > 0));
    acts.push({ ...act, note, way, changed: kept(d), ...(moved ? { day: d.due ?? null, from: d.day_from ?? ("held" in d ? d.held : d.before_follow_up_date) ?? null } : {}) });
  }
  return { acts, arrived };
}

/* ---------- The day as the lists read it ---------- */

/** What a day kept for the ticket makes of the day its note has. set is undefined when the ticket goes by its note. */
export function ticketDay(note: TicketNote | null | undefined, set: string | null | undefined): TicketDay {
  if (set === undefined) return { day: promisedDay(note), request: isRequest(note) };
  const promise = note?.section === "next_steps" && !isRequest(note) && note.verdict !== "declined";
  return { day: set, request: isRequest(note) || (set !== null && !promise) };
}

/** The days kept for these tickets themselves, by ticket. Null means that the day was taken away. */
export async function daysSet(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  // The ids travel in the address of the request, so a long list is read in parts.
  for (let i = 0; i < taskIds.length; i += 150) {
    const res = await db().from("audit_log").select("object_id,detail,at").eq("action", NEEDED_BY).in("object_id", taskIds.slice(i, i + 150)).order("at", { ascending: false }).limit(1000);
    if (res.error) throw fail(res.error);
    const seen = new Set<string>();
    for (const r of (res.data ?? []) as Pick<LogRow, "object_id" | "detail">[]) {
      if (seen.has(r.object_id)) continue;
      seen.add(r.object_id);
      if (!r.detail?.follows_note) found.set(r.object_id, r.detail?.needed_by ?? null);
    }
  }
  return found;
}
