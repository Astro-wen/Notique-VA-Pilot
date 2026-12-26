/**
 * What a ticket hangs on: the note, the day it is wanted by and its first line (DATES-7 A). A promise that is made anew
 * in later conversations is a chain of notes with one ticket. hangsOn is the one place that decides. Nobody else
 * repairs a day or a first line.
 *
 * The acts by hand are read from the audit log. So is the day of a ticket, which has no column: the newest entry counts.
 */
import { dayKind, namesDay, type DayKind } from "./daykind";
import { sameTimes } from "./keptday";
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
  /** What that day is. Null without a day. One set by hand keeps what the day before it was, unless the sentence of the note names that very day. */
  kind: DayKind | null;
}

const SET_BY_HAND: DayKind = { day_kind: "by", day_time: null };
/**
 * What a day is. One the note decided: what its sentence says. One set by hand (`was`: the days this promise had before,
 * newest first): what her sentence says when it writes that day out, and else what it says of a day the promise had,
 * because the field she set it in was named after that. The time belonged to the old day.
 */
function kindOf(statement: string | undefined, day: string, was: string[] | null): DayKind {
  if (statement === undefined) return SET_BY_HAND;
  if (!was || namesDay(statement, day)) return dayKind(statement, day);
  for (const old of was) {
    const { day_kind } = dayKind(statement, old);
    if (day_kind !== "by") return { day_kind, day_time: null };
  }
  return SET_BY_HAND;
}

/** The ticket of this chain, oldest note first, after these acts, oldest act first. */
export function hangsOn(chain: ChainNote[], acts: Act[]): Hangs {
  const { hand, was, ...on } = decide(chain, acts);
  const at = chain.findIndex((n) => n.id === on.note);
  const statement = chain[at]?.statement;
  if (!on.day) return { ...on, kind: null };
  // A promise made anew without a word about time kept its day. What that day is, and its hour, the older sentence says.
  const old = chain.slice(0, Math.max(at, 0)).findLast((n) => !n.fallen);
  if (!hand && old && statement !== undefined && !namesDay(statement, on.day) && sameTimes(statement, old.statement, on.day)) {
    const before = hangsOn(chain.slice(0, at), acts.filter((a) => a.at < chain[at].at));
    if (before.day === on.day && before.kind) return { ...on, kind: before.kind };
  }
  return { ...on, kind: kindOf(statement, on.day, hand ? was : null) };
}

function decide(chain: ChainNote[], acts: Act[]): Omit<Hangs, "kind"> & { hand: boolean; was: string[] } {
  const all = decideDay(chain, acts);
  const standing = chain.findLast((n) => !n.fallen) ?? null;
  const fallen = new Set(chain.filter((n) => n.fallen).map((n) => n.id));
  // The days this promise had, newest first.
  const was = [...acts.filter((a) => a.day !== undefined && !(a.off && a.note && fallen.has(a.note))).flatMap((a) => [a.from, a.day]).reverse(), standing?.day].filter((d): d is string => !!d);
  return { ...all, was };
}

function decideDay(chain: ChainNote[], acts: Act[]): Omit<Hangs, "kind"> & { hand: boolean } {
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
  if (words && (!hand || words.at >= hand.at)) return { note: standing?.id ?? null, day, line: told, hand: !!hand };
  if (!hand) return { note: standing?.id ?? null, day, line: after, hand: false };
  // Without a day no line is about one.
  if (!hand.day) return { note: standing?.id ?? null, day, line: lineWithoutDay(told ?? after), hand: true };
  return { note: standing?.id ?? null, day, line: hand.from && hand.from !== hand.day ? dayChanged(hand.by, hand.from, hand.day) : daySet(hand.by, hand.day), hand: true };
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
      // An hour given to the day it already had moves no day.
      if (r.actor_id && !d.follows_note && !d.hour_only) acts.push({ ...act, note: null, ticket: r.object_id, day: d.needed_by ?? null, from: d.before ?? null });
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

/** The ids travel in the address of the request, so a long list is read in parts, side by side. */
export async function inParts<T>(ids: string[], size: number, read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  return (await Promise.all(Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => read(ids.slice(i * size, (i + 1) * size))))).flat();
}

/**
 * Every row about these ids: the ids in parts, and each part page after page, because the database hands out at most 1000
 * rows at a time and does not say so. The read needs a fixed order, or a row can fall between two pages.
 * most: where a part stops, for a list of which only the first rows count.
 */
export async function everyOf<T>(ids: string[], read: (part: string[]) => { range(from: number, to: number): PromiseLike<{ data: unknown; error: unknown }> }, fail: (error: unknown) => Error, most = Infinity): Promise<T[]> {
  return inParts(ids, 100, async (part) => {
    const all: T[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await read(part).range(from, from + 999);
      if (res.error) throw fail(res.error);
      const page = (res.data ?? []) as T[];
      all.push(...page);
      if (page.length < 1000 || all.length >= most) return all;
    }
  });
}

/** Where a read for the lists of the VA stops, for a hundred Users. A list that is this long may lack something. */
export const MOST = 10000;

/** The rows of these Users as one answer of the database, however many Users there are: an admin has every one of them. */
export const ofUsers = (ids: string[], read: Parameters<typeof everyOf>[1], most = MOST): Promise<{ data: unknown; error: { message: string } | null }> =>
  everyOf(ids, read, (error) => error as Error, most).then((data) => ({ data, error: null }), (error) => ({ data: null, error }));

/** The rows of these kinds about these notes or tickets, oldest first. */
export async function logRows(actions: string[], ids: string[], fail: (error: unknown) => Error): Promise<LogRow[]> {
  const found = await everyOf<LogRow>(ids, (part) => db().from("audit_log").select("object_id,actor_id,action,detail,at").in("action", actions).in("object_id", part).order("at").order("id"), fail);
  return found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** A note as the database has it, as far as its promise goes. */
export interface PromiseRow {
  id: string;
  section: string;
  statement: string;
  verdict: string;
  follow_up_date: string | null;
  created_at: string;
}

/** The notes of one ticket as hangsOn reads them, oldest first. first: the one it was opened from. */
export function chainOf(first: string | null, notes: Set<string>, facts: PromiseRow[], arrived: Map<string, string | null>, title: (id: string) => string = () => "", gone: string[] = []): ChainNote[] {
  const chain = facts.filter((f) => notes.has(f.id)).sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : (a.created_at ?? "").localeCompare(b.created_at ?? ""))).map((f) => ({
    id: f.id,
    at: f.created_at ?? "",
    day: f.section === "next_steps" ? (arrived.has(f.id) ? (arrived.get(f.id) ?? null) : (f.follow_up_date ?? null)) : null,
    statement: f.statement,
    title: title(f.id),
    fallen: f.verdict === "declined" || gone.includes(f.id),
  }));
  // Its first conversation was deleted. What came after it is still the promise made anew.
  if (first && !facts.some((f) => f.id === first)) chain.unshift({ id: first, at: "", day: null, statement: "", title: "", fallen: true });
  return chain;
}

/* ---------- The day as the lists read it ---------- */

/** What the day of each of these tickets is, by ticket, as hangsOn decides it. days: the day each of them shows. */
export async function dayKinds(tickets: { id: string; origin_fact_id: string | null }[], days: Map<string, { day: string | null }>, fail: (error: unknown) => Error): Promise<Map<string, DayKind>> {
  const dated = tickets.filter((t) => days.get(t.id)?.day);
  if (dated.length === 0) return new Map();
  const follows = (await logRows(["task.follow"], dated.map((t) => t.id), fail)).filter((r) => r.detail?.from && r.detail?.to);
  const held = dated.map((t) => {
    const moves = follows.filter((r) => r.object_id === t.id).map((r) => r.detail as { from: string; to: string });
    return { id: t.id, first: moves[0]?.from ?? t.origin_fact_id, notes: new Set([...moves.flatMap((m) => [m.from, m.to]), ...(t.origin_fact_id ? [t.origin_fact_id] : [])]) };
  });
  const ids = Array.from(new Set(held.flatMap((h) => [...h.notes])));
  const [facts, byHand] = await Promise.all([
    inParts(ids, 150, async (part) => {
      const res = await db().from("facts").select("id,section,statement,verdict,follow_up_date,created_at").in("id", part);
      if (res.error) throw fail(res.error);
      return (res.data ?? []) as PromiseRow[];
    }),
    logRows(BY_HAND, [...ids, ...dated.map((t) => t.id)], fail),
  ]);
  const { acts, arrived } = actsIn(byHand, {});
  // The hour somebody gave with the day it has now. Set again without one, that day has the hour its sentence gives it.
  const hours = new Map(byHand.filter((r) => r.action === NEEDED_BY).map((r) => [r.object_id, r.detail as { needed_by?: string | null; needed_time?: string | null } | null]));
  return new Map(held.map((h) => {
    const set = hours.get(h.id);
    const now = hangsOn(chainOf(h.first, h.notes, facts, arrived), acts.filter((a) => (a.note ? h.notes.has(a.note) : a.ticket === h.id)));
    const kind = (now.day === days.get(h.id)?.day && now.kind) || SET_BY_HAND;
    return [h.id, kind.day_kind === "by" && set?.needed_time !== undefined && set.needed_by === days.get(h.id)?.day ? { ...kind, day_time: set.needed_time } : kind];
  }));
}

/** The same for the day a note has itself, by note. Notes without a day are not in the answer. */
export async function noteKinds(notes: { id: string; statement: string; follow_up_date?: string | null; supersedes_id?: string | null }[], fail: (error: unknown) => Error): Promise<Map<string, DayKind>> {
  const dated = notes.filter((n) => n.follow_up_date);
  // Of a promise that kept its day when it was made anew, the older sentence says what the day is.
  type Old = { id: string; statement: string; follow_up_date: string | null; supersedes_id: string | null };
  const olds = new Map<string, Old>();
  const unnamed = (n: { statement: string; follow_up_date?: string | null; supersedes_id?: string | null }) => (n.supersedes_id && !olds.has(n.supersedes_id) && !namesDay(n.statement, n.follow_up_date as string) ? [n.supersedes_id] : []);
  for (let next = Array.from(new Set(dated.flatMap(unnamed))); next.length; ) {
    const found = await inParts(next, 100, async (part) => {
      const res = await db().from("facts").select("id,statement,follow_up_date,supersedes_id").in("id", part);
      if (res.error) throw fail(res.error);
      return (res.data ?? []) as Old[];
    });
    for (const n of found) olds.set(n.id, n);
    next = Array.from(new Set(found.filter((n) => n.follow_up_date).flatMap(unnamed)));
  }
  const { acts, arrived } = actsIn(await logRows(BY_HAND, Array.from(new Set([...dated.map((n) => n.id), ...olds.keys()])), fail), {});
  const was = (id: string) => [...acts.filter((a) => a.note === id && a.day !== undefined).flatMap((a) => [a.from, a.day]).reverse(), arrived.get(id)].filter((d): d is string => !!d);
  const byHand = new Set(acts.filter((a) => a.day !== undefined).map((a) => a.note));
  const kind = (n: { id: string; statement: string; follow_up_date?: string | null; supersedes_id?: string | null }): DayKind => {
    const [day, old] = [n.follow_up_date as string, olds.get(n.supersedes_id ?? "")];
    if (old && old.follow_up_date === day && !byHand.has(n.id) && !namesDay(n.statement, day) && sameTimes(n.statement, old.statement, day)) return kind(old);
    return kindOf(n.statement, day, byHand.has(n.id) ? was(n.id) : null);
  };
  return new Map(dated.map((n) => [n.id, kind(n)]));
}

/** What a day kept for the ticket makes of the day its note has. set is undefined when the ticket goes by its note. */
export function ticketDay(note: TicketNote | null | undefined, set: string | null | undefined): TicketDay {
  if (set === undefined) return { day: promisedDay(note), request: isRequest(note) };
  const promise = note?.section === "next_steps" && !isRequest(note) && note.verdict !== "declined";
  return { day: set, request: isRequest(note) || (set !== null && !promise) };
}

/** The days kept for these tickets themselves, by ticket. Null means that the day was taken away. */
export async function daysSet(taskIds: string[], fail: (error: unknown) => Error): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  const rows = await everyOf<Pick<LogRow, "object_id" | "detail">>(taskIds, (part) => db().from("audit_log").select("object_id,detail,at").eq("action", NEEDED_BY).in("object_id", part).order("at", { ascending: false }).order("id", { ascending: false }), fail);
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.object_id)) continue;
    seen.add(r.object_id);
    if (!r.detail?.follows_note) found.set(r.object_id, r.detail?.needed_by ?? null);
  }
  return found;
}
