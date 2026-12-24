import type { Profile, WorkGroup, WorkGroupKey, WorkItem, WorkTone, Worklist } from "@/lib/types";
import type { KitHandler, ServerKit } from "./kit";
import { clockTime, localParts, zonedInstant } from "./mail/dates";
import { db } from "./supabase";

// The VA's daily worklist: one list across every user the VA serves, read from what is already stored.
// The rules are the pure functions in the first half of this file. The handler at the end only fetches rows.

/** "Coming up" looks this many days past today. */
export const SOON_DAYS = 7;
/** A client with nothing happening for this many days has gone quiet. */
export const QUIET_DAYS = 14;
/** After this many days without anything a quiet client is no longer brought up. */
export const DORMANT_DAYS = 60;
/** The most rows sent for one group. The full count goes with them. */
export const GROUP_CAP = 30;

const DAY_MS = 86400000;
const OPEN_TICKET = ["received", "in_progress", "waiting"];
const TO_VERIFY = ["ready", "in_review"];
/** A conversation in one of these states is still in hand, so its client is not quiet. */
const UNFINISHED = ["processing", "extracting", "ready", "in_review", "failed", "escalated"];

/* ------------------------------------------------------------------ */
/* What the rules read                                                 */
/* ------------------------------------------------------------------ */

export interface WorkUser {
  id: string;
  name: string;
  timezone: string;
}

export interface TicketIn {
  id: string;
  number: number;
  project_id: string;
  agent_id: string;
  title: string;
  status: string;
  eta: string | null;
  created_at: string;
  /** When it became work for the VA: at once for most tickets, later for a suggestion the user sent on. */
  assigned_at: string | null;
  /** The day the user promised the client, as YYYY-MM-DD, when the ticket was opened from such a note. */
  promised: string | null;
}

export interface ConversationIn {
  id: string;
  project_id: string | null;
  agent_id: string;
  title: string | null;
  status: string;
  due_at: string | null;
  created_at: string;
}

export interface NoteIn {
  id: string;
  project_id: string;
  agent_id: string;
  section: string;
  statement: string;
  follow_up_date: string | null;
  /** When the conversation the note came from took place. */
  said_at: string;
  /** The status of every ticket opened from this note. */
  tickets: string[];
}

export interface ClientIn {
  id: string;
  agent_id: string;
  client_name: string;
  created_at: string;
  archived_at: string | null;
}

export interface SenderIn {
  agent_id: string;
  email: string | null;
  name: string | null;
  message_count: number | null;
  last_sent_at: string | null;
}

export interface WorklistInput {
  users: WorkUser[];
  clients: ClientIn[];
  tickets: TicketIn[];
  conversations: ConversationIn[];
  notes: NoteIn[];
  /** Clients with an active watch. */
  watched: string[];
  /** The latest thing that happened on a client, as a time in milliseconds. Clients with nothing recent are absent. */
  lastActivity: Map<string, number>;
  /** False when the recent activity could not be read in full. Then no client is called quiet. */
  activityComplete: boolean;
  senders: SenderIn[];
}

/* ------------------------------------------------------------------ */
/* Days and words                                                      */
/* ------------------------------------------------------------------ */

/** The calendar day of an instant in a time zone, as a count of days. Two of them subtract to a number of days. */
export function localDay(at: Date, tz: string): number {
  const p = localParts(at, tz);
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / DAY_MS);
}

/** "2026-12-28" as a day count. Null when the text is not a real date. */
export function dayOf(ymd: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "");
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? Math.floor(at.getTime() / DAY_MS) : null;
}

const dayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const dayFormatYear = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** "Mon, Dec 28". The year is added when the day is more than half a year away. */
export function dayText(day: number, today: number): string {
  return (Math.abs(day - today) > 180 ? dayFormatYear : dayFormat).format(new Date(day * DAY_MS));
}

/** "PST" */
function zoneName(at: Date, tz: string): string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" });
  } catch {
    format = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", timeZoneName: "short" });
  }
  return format.formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
}

/** "5:00 PM PST" */
function timeText(at: Date, tz: string): string {
  return `${clockTime(at, tz)} ${zoneName(at, tz)}`.trim();
}

/** "40 minutes", "3 hours", "2 days": a length of time in the largest unit that fits. */
export function spanText(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60000));
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return count(minutes, "minute");
  if (minutes < 60 * 24) return count(Math.floor(minutes / 60), "hour");
  return count(Math.floor(minutes / (60 * 24)), "day");
}

/** Why now, for work due at an exact time. Days are the user's calendar days. */
export function dueText(at: Date, now: Date, tz: string): { reason: string; tone: WorkTone; when: string } {
  const today = localDay(now, tz);
  const day = localDay(at, tz);
  const time = timeText(at, tz);
  const full = `${dayText(day, today)}, ${time}`;
  if (at.getTime() <= now.getTime()) return { reason: `Overdue by ${spanText(now.getTime() - at.getTime())}`, tone: "late", when: day === today ? `Today, ${time}` : full };
  if (day === today) return { reason: "Due today", tone: "today", when: time };
  if (day === today + 1) return { reason: "Due tomorrow", tone: "plain", when: full };
  return { reason: `Due in ${day - today} days`, tone: "plain", when: full };
}

/** Why now, for a day without a time. */
export function dayReason(day: number, today: number): { reason: string; tone: WorkTone } {
  if (day === today) return { reason: "Today", tone: "today" };
  if (day === today + 1) return { reason: "Tomorrow", tone: "plain" };
  return { reason: `In ${day - today} days`, tone: "plain" };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WRITTEN_DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:,?\s+(\d{4})(?!\d))?/g;

/**
 * The days written in a sentence as a month and a day: "January 15", "Jan 15, 2027", "Friday, January 22".
 * Without a year it is the first such day on or after the day the words were said. A day that would then be
 * most of a year away was more likely a day already past, so it is dropped. Nothing vaguer is read:
 * "the end of January" and "next Friday" give no day.
 */
export function datesInText(text: string, said: { year: number; month: number; day: number }): number[] {
  const saidDay = Math.floor(Date.UTC(said.year, said.month - 1, said.day) / DAY_MS);
  const found: number[] = [];
  for (const m of text.matchAll(WRITTEN_DATE)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    const date = Number(m[2]);
    const pad = (n: number) => String(n).padStart(2, "0");
    const on = (year: number) => dayOf(`${year}-${pad(month)}-${pad(date)}`);
    if (m[3]) {
      const day = on(Number(m[3]));
      if (day !== null) found.push(day);
      continue;
    }
    let day = on(said.year);
    if (day === null || day < saidDay) day = on(said.year + 1);
    if (day !== null && day - saidDay <= 300) found.push(day);
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* The rules                                                           */
/* ------------------------------------------------------------------ */

/** A row with where it goes: its group, then the order inside the group (lower rank first, then earlier time). */
export interface Placed {
  group: WorkGroupKey;
  rank: number;
  at: number;
  reason: string;
  tone: WorkTone;
  when: string | null;
}

/**
 * Where an open ticket goes. A ticket is open while it is received, in progress or waiting on the user.
 * Overdue: its ETA has passed. Due today: its ETA falls on the user's today.
 * No ETA: it still needs one, so it is listed however new it is. When it was opened from a promise to the client,
 * the promised day stands in for the ETA: after that day the ticket is overdue by whole days, on it it is due today.
 * Waiting on the user: listed only once its ETA is today or past, after the tickets the VA can work on.
 * An ETA after today and within SOON_DAYS is coming up. A later one is not on the list.
 * Wherever a waiting ticket is listed, the row says who it waits on.
 */
export function placeTicket(t: TicketIn, now: Date, tz: string, userFirst: string): Placed | null {
  if (!OPEN_TICKET.includes(t.status)) return null;
  const today = localDay(now, tz);
  const waiting = t.status === "waiting";
  const eta = t.eta ? new Date(t.eta) : null;

  if (eta && !Number.isNaN(eta.getTime())) {
    const day = localDay(eta, tz);
    const due = dueText(eta, now, tz);
    const held = { reason: `${due.reason}, waiting on ${userFirst}`, tone: "waiting" as const, when: due.when };
    if (day > today) return day - today <= SOON_DAYS ? { group: "dates", rank: 0, at: eta.getTime(), ...(waiting ? held : due) } : null;
    if (waiting) return { group: "tickets", rank: 3, at: eta.getTime(), ...held };
    return { group: "tickets", rank: due.tone === "late" ? 0 : 1, at: eta.getTime(), ...due };
  }

  if (waiting) return null;
  const promised = dayOf(t.promised);
  if (promised !== null && promised <= today) {
    // The promise runs to the end of that day, so it sorts after anything due earlier on the same day.
    const end = new Date((promised + 1) * DAY_MS);
    const at = zonedInstant(end.getUTCFullYear(), end.getUTCMonth() + 1, end.getUTCDate(), 0, 0, tz).getTime();
    const late = today - promised;
    if (late === 0) return { group: "tickets", rank: 1, at, reason: "Due today", tone: "today", when: "Promised for today" };
    return { group: "tickets", rank: 0, at, reason: `Overdue by ${late === 1 ? "1 day" : `${late} days`}`, tone: "late", when: `Promised for ${dayText(promised, today)}` };
  }
  const opened = new Date(t.assigned_at ?? t.created_at);
  const openedDay = localDay(opened, tz);
  return {
    group: "tickets",
    rank: 2,
    at: opened.getTime(),
    reason: "No ETA yet",
    tone: "plain",
    when: promised !== null ? `Promised for ${dayText(promised, today)}` : `Opened ${openedDay === today ? "today" : dayText(openedDay, today)}`,
  };
}

/**
 * Where a conversation goes. It is to verify while it is ready or in review. Every one of those is listed,
 * by due time, overdue first.
 * One that could not be prepared comes after them. It opens the queue, where it can be tried again.
 * One that is still being prepared, or was escalated, is not the VA's move and is left out.
 */
export function placeConversation(e: ConversationIn, now: Date, tz: string): Placed | null {
  if (TO_VERIFY.includes(e.status)) {
    const due = e.due_at ? new Date(e.due_at) : null;
    if (due && !Number.isNaN(due.getTime())) return { group: "conversations", rank: 0, at: due.getTime(), ...dueText(due, now, tz) };
    return { group: "conversations", rank: 1, at: new Date(e.created_at).getTime(), reason: "Ready to verify", tone: "plain", when: null };
  }
  if (e.status === "failed") {
    const today = localDay(now, tz);
    const added = new Date(e.created_at);
    const addedDay = localDay(added, tz);
    return { group: "conversations", rank: 2, at: added.getTime(), reason: "Could not be prepared", tone: "plain", when: `Added ${addedDay === today ? "today" : dayText(addedDay, today)}` };
  }
  return null;
}

/**
 * The day a note comes up, or null when it does not. The notes given here are verified and still open.
 * A note comes up when its day falls from today to SOON_DAYS ahead on the user's calendar.
 * The day is the note's follow-up date. A timeline note has none, so the days written in its words are read.
 * A note with an open ticket is left to the ticket, and one whose ticket was delivered is done.
 * A day that has passed is not coming up, so it is not listed.
 */
export function noteDay(n: NoteIn, now: Date, tz: string): number | null {
  if (n.tickets.some((s) => OPEN_TICKET.includes(s) || s === "delivered")) return null;
  const today = localDay(now, tz);
  const near = (day: number) => day >= today && day - today <= SOON_DAYS;
  const dated = dayOf(n.follow_up_date);
  if (dated !== null) return near(dated) ? dated : null;
  if (n.section !== "timeline") return null;
  const said = new Date(n.said_at);
  if (Number.isNaN(said.getTime())) return null;
  const days = datesInText(n.statement, localParts(said, tz)).filter(near);
  return days.length ? Math.min(...days) : null;
}

/**
 * How many days a client has been quiet, or null when it is not quiet.
 * Quiet means nothing has happened on the card for QUIET_DAYS: no conversation, no ticket suggested, opened or
 * delivered, no message on a ticket. The count runs from the last of those, or from the day the card was made.
 * After DORMANT_DAYS the client is no longer brought up.
 * Whether something is already in hand for the client is decided in buildWorklist.
 */
export function quietDays(last: Date, now: Date, tz: string): number | null {
  const days = localDay(now, tz) - localDay(last, tz);
  return days >= QUIET_DAYS && days <= DORMANT_DAYS ? days : null;
}

/**
 * The clients something is already in hand for. None of them is quiet: an open ticket, a conversation that is
 * not verified yet, an active watch, or an open note with a follow-up date still ahead.
 */
export function clientsInHand(input: Pick<WorklistInput, "tickets" | "conversations" | "notes" | "watched">, now: Date, tzOf: (userId: string) => string): Set<string> {
  const busy = new Set<string>(input.watched);
  for (const t of input.tickets) if (OPEN_TICKET.includes(t.status)) busy.add(t.project_id);
  for (const e of input.conversations) if (e.project_id && UNFINISHED.includes(e.status)) busy.add(e.project_id);
  for (const n of input.notes) {
    const day = dayOf(n.follow_up_date);
    if (day !== null && day >= localDay(now, tzOf(n.agent_id)) && !n.tickets.includes("delivered")) busy.add(n.project_id);
  }
  return busy;
}

function cut(key: WorkGroupKey, rows: { item: WorkItem; rank: number; at: number }[]): WorkGroup {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || a.at - b.at || a.item.key.localeCompare(b.item.key));
  return { key, items: sorted.slice(0, GROUP_CAP).map((r) => r.item), total: sorted.length };
}

/** The whole list, group by group, most pressing first inside each group. */
export function buildWorklist(input: WorklistInput, now: Date): Worklist {
  const users = new Map(input.users.map((u) => [u.id, u]));
  const clients = new Map(input.clients.map((c) => [c.id, c]));
  const tzOf = (userId: string) => users.get(userId)?.timezone ?? "America/Los_Angeles";
  const rows: Record<WorkGroupKey, { item: WorkItem; rank: number; at: number }[]> = { tickets: [], conversations: [], dates: [], quiet: [], senders: [] };
  const whose = (userId: string, projectId: string | null) => ({
    user_id: userId,
    user_name: users.get(userId)?.name ?? "",
    project_id: projectId,
    client: (projectId && clients.get(projectId)?.client_name) || null,
  });
  const add = (placed: Placed, item: Omit<WorkItem, "reason" | "tone" | "when">) => rows[placed.group].push({ rank: placed.rank, at: placed.at, item: { ...item, reason: placed.reason, tone: placed.tone, when: placed.when } });

  for (const t of input.tickets) {
    const user = users.get(t.agent_id);
    if (!user) continue;
    const placed = placeTicket(t, now, user.timezone, user.name.split(" ")[0] || "the user");
    if (placed) add(placed, { key: `ticket:${t.id}`, kind: "ticket", ...whose(t.agent_id, t.project_id), title: t.title, open: { to: "ticket", project_id: t.project_id, task_id: t.id } });
  }

  for (const e of input.conversations) {
    const user = users.get(e.agent_id);
    if (!user) continue;
    const placed = placeConversation(e, now, user.timezone);
    if (placed) add(placed, { key: `conversation:${e.id}`, kind: "conversation", ...whose(e.agent_id, e.project_id), title: e.title || "Conversation", open: e.status === "failed" ? { to: "queue" } : { to: "conversation", event_id: e.id } });
  }

  for (const n of input.notes) {
    const user = users.get(n.agent_id);
    if (!user) continue;
    const day = noteDay(n, now, user.timezone);
    if (day === null) continue;
    const today = localDay(now, user.timezone);
    const start = new Date(day * DAY_MS);
    add(
      { group: "dates", rank: 0, at: zonedInstant(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate(), 0, 0, user.timezone).getTime(), ...dayReason(day, today), when: dayText(day, today) },
      { key: `note:${n.id}`, kind: "note", ...whose(n.agent_id, n.project_id), title: n.statement, open: { to: "client", project_id: n.project_id } },
    );
  }

  if (input.activityComplete) {
    const busy = clientsInHand(input, now, tzOf);
    for (const c of input.clients) {
      const user = users.get(c.agent_id);
      if (!user || c.archived_at || busy.has(c.id)) continue;
      const made = new Date(c.created_at).getTime();
      const last = new Date(Math.max(Number.isNaN(made) ? 0 : made, input.lastActivity.get(c.id) ?? 0));
      const days = quietDays(last, now, user.timezone);
      if (days === null) continue;
      const today = localDay(now, user.timezone);
      // The longest silence first.
      add(
        { group: "quiet", rank: 0, at: last.getTime(), reason: `Quiet for ${days} days`, tone: "plain", when: `Since ${dayText(localDay(last, user.timezone), today)}` },
        { key: `client:${c.id}`, kind: "client", ...whose(c.agent_id, c.id), title: c.client_name, open: { to: "client", project_id: c.id } },
      );
    }
  }

  // A sender waits while the mail check has left it for the VA to place. The newest mail first.
  for (const s of input.senders) {
    const user = users.get(s.agent_id);
    if (!user || !s.email) continue;
    const count = s.message_count ?? 0;
    const sent = s.last_sent_at ? new Date(s.last_sent_at) : null;
    const known = sent && !Number.isNaN(sent.getTime()) ? sent : null;
    const today = localDay(now, user.timezone);
    const sentDay = known ? localDay(known, user.timezone) : null;
    add(
      {
        group: "senders",
        rank: 0,
        at: known ? -known.getTime() : 0,
        reason: count > 1 ? `${count} emails waiting` : "1 email waiting",
        tone: "plain",
        when: known && sentDay !== null ? `Latest ${sentDay === today ? "today" : dayText(sentDay, today)}, ${timeText(known, user.timezone)}` : null,
      },
      { key: `sender:${s.agent_id}:${s.email}`, kind: "sender", ...whose(s.agent_id, null), title: s.name && s.name !== s.email ? `${s.name}, ${s.email}` : s.email, open: { to: "sources" } },
    );
  }

  return { groups: (["tickets", "conversations", "dates", "quiet", "senders"] as const).map((key) => cut(key, rows[key])) };
}

/* ------------------------------------------------------------------ */
/* Reading the rows                                                    */
/* ------------------------------------------------------------------ */

/** The most rows one query may return. PostgREST stops at 1000 without saying so. */
const ROWS = 1000;

/** The three-letter month names a stretch of days touches, for a first pass over timeline notes. */
export function monthsBetween(from: number, to: number): string[] {
  const names = new Set<string>();
  for (let day = from; day <= to; day += 1) names.add(MONTHS[new Date(day * DAY_MS).getUTCMonth()]);
  return [...names];
}

type Res = { data: unknown; error: { message: string } | null };

export function worklistHandlers(kit: ServerKit): Record<string, KitHandler> {
  function rows<T>(res: Res): T[] {
    if (res.error) {
      console.error("worklist:", res.error.message);
      throw new kit.RpcError("The list could not be loaded.", 500);
    }
    return (res.data ?? []) as T[];
  }

  /** The users a staff member works for: everyone for an admin, the assigned ones for a VA. */
  async function usersServed(p: Profile): Promise<WorkUser[]> {
    if (p.role === "admin") return rows<WorkUser>(await db().from("profiles").select("id,name,timezone").eq("role", "agent").order("name").limit(ROWS));
    const links = rows<{ agent_id: string }>(await db().from("assignments").select("agent_id").eq("va_id", p.id).limit(ROWS));
    if (links.length === 0) return [];
    return rows<WorkUser>(await db().from("profiles").select("id,name,timezone").in("id", links.map((l) => l.agent_id)).order("name"));
  }

  return {
    /**
     * Everything the VA has to do, across every user they serve. One request.
     * The number of queries is fixed: each one covers all the users at once and is bounded by a status or by time.
     */
    async vaWorklist(ctx): Promise<Worklist> {
      const p = kit.staff(ctx);
      const users = await usersServed(p);
      const empty: WorklistInput = { users, clients: [], tickets: [], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [] };
      const now = new Date();
      if (users.length === 0) return buildWorklist(empty, now);

      const ids = users.map((u) => u.id);
      const since = new Date(now.getTime() - (DORMANT_DAYS + 2) * DAY_MS).toISOString().slice(0, 19) + "Z";
      // Users sit in different time zones, so the database is asked from the earliest "today" to the latest
      // day that is still coming up. The rules then judge each note on its own user's calendar.
      const todays = users.map((u) => localDay(now, u.timezone));
      const firstDay = Math.min(...todays);
      const lastDay = Math.max(...todays) + SOON_DAYS;
      const ymd = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
      const monthFilter = monthsBetween(firstDay, lastDay).map((m) => `statement.ilike.*${m}*`).join(",");

      const [clientRes, ticketRes, ticketActivityRes, conversationRes, conversationActivityRes, messageRes, noteRes, watchRes, senderRes] = await Promise.all([
        db().from("projects").select("id,agent_id,client_name,created_at,archived_at").in("agent_id", ids).order("created_at", { ascending: false }).limit(ROWS),
        db().from("tasks").select("id,number,project_id,agent_id,title,status,eta,created_at,assigned_at,note:facts(section,verdict,follow_up_date)").in("agent_id", ids).in("status", OPEN_TICKET).order("created_at", { ascending: true }).limit(ROWS),
        db().from("tasks").select("project_id,created_at,assigned_at,delivered_at").in("agent_id", ids).or(`created_at.gte.${since},assigned_at.gte.${since},delivered_at.gte.${since}`).order("created_at", { ascending: false }).limit(ROWS),
        db().from("events").select("id,project_id,agent_id,title,status,due_at,created_at").in("agent_id", ids).in("status", UNFINISHED).order("due_at", { ascending: true }).limit(ROWS),
        db().from("events").select("project_id,occurred_at").in("agent_id", ids).gte("occurred_at", since).order("occurred_at", { ascending: false }).limit(ROWS),
        db().from("task_messages").select("created_at,tasks!inner(project_id,agent_id)").in("tasks.agent_id", ids).gte("created_at", since).order("created_at", { ascending: false }).limit(ROWS),
        db()
          .from("facts")
          .select("id,project_id,section,statement,follow_up_date,events!inner(agent_id,status,occurred_at),tasks(status)")
          .in("events.agent_id", ids)
          .eq("events.status", "submitted")
          .in("verdict", ["approved", "edited"])
          .is("resolved_at", null)
          .or(`follow_up_date.gte.${ymd(firstDay)},and(section.eq.timeline,or(${monthFilter}))`)
          // The nearest days first, so a read that comes back full has kept the ones that come up soonest.
          .order("follow_up_date", { ascending: true, nullsFirst: false })
          .limit(ROWS),
        db().from("watches").select("project_id").in("agent_id", ids).eq("status", "active").limit(ROWS),
        db().from("mail_senders").select("agent_id,email,name,message_count,last_sent_at").in("agent_id", ids).eq("state", "suggested").order("last_sent_at", { ascending: false }).limit(ROWS),
      ]);

      const clients = rows<ClientIn>(clientRes);
      type NoteRef = { section: string; verdict: string; follow_up_date: string | null };
      const tickets = rows<Omit<TicketIn, "promised"> & { note: NoteRef | NoteRef[] | null }>(ticketRes).map(({ note, ...t }): TicketIn => {
        const from = Array.isArray(note) ? note[0] : note;
        // Only what the user promised the client carries a promised day. A note the VA declined promises nothing.
        return { ...t, promised: from && from.section === "next_steps" && from.verdict !== "declined" ? from.follow_up_date : null };
      });
      const conversations = rows<ConversationIn>(conversationRes);
      type Heard = { agent_id: string; occurred_at: string };
      const notes = rows<Omit<NoteIn, "agent_id" | "said_at" | "tickets"> & { events: Heard | Heard[]; tasks: { status: string }[] | null }>(noteRes).flatMap(({ events, tasks, ...n }): NoteIn[] => {
        const heard = Array.isArray(events) ? events[0] : events;
        return heard ? [{ ...n, agent_id: heard.agent_id, said_at: heard.occurred_at, tickets: (tasks ?? []).map((t) => t.status) }] : [];
      });

      // The last thing that happened on each client, from three bounded reads.
      const ticketActivity = rows<{ project_id: string; created_at: string; assigned_at: string | null; delivered_at: string | null }>(ticketActivityRes);
      const conversationActivity = rows<{ project_id: string | null; occurred_at: string }>(conversationActivityRes);
      type OnTicket = { project_id: string };
      const messages = rows<{ created_at: string; tasks: OnTicket | OnTicket[] }>(messageRes);
      const lastActivity = new Map<string, number>();
      const seen = (projectId: string | null | undefined, iso: string | null | undefined) => {
        const at = iso ? Date.parse(iso) : NaN;
        // A conversation dated in the future has not happened yet.
        if (!projectId || Number.isNaN(at) || at > now.getTime()) return;
        if (at > (lastActivity.get(projectId) ?? 0)) lastActivity.set(projectId, at);
      };
      for (const t of ticketActivity) {
        seen(t.project_id, t.created_at);
        seen(t.project_id, t.assigned_at);
        seen(t.project_id, t.delivered_at);
      }
      for (const e of conversationActivity) seen(e.project_id, e.occurred_at);
      for (const m of messages) seen((Array.isArray(m.tasks) ? m.tasks[0] : m.tasks)?.project_id, m.created_at);
      // A read that came back full may have left out the activity that shows a client is not quiet.
      const activityComplete = [clients, tickets, conversations, notes, ticketActivity, conversationActivity, messages].every((list) => list.length < ROWS);

      // The mail tables arrive with a later migration. Without them there are no senders.
      let senders = senderRes.error ? [] : ((senderRes.data ?? []) as SenderIn[]);
      const emails = [...new Set(senders.flatMap((s) => (s.email ? [s.email] : [])))].slice(0, 300);
      if (emails.length) {
        // A sender whose address was put on a card a moment ago no longer waits, as on the Data sources page.
        const contacts = await db().from("client_contacts").select("agent_id,project_id,value").in("agent_id", ids).eq("kind", "email").in("value", emails);
        const open = new Set(clients.filter((c) => !c.archived_at).map((c) => c.id));
        const onCard = new Set(((contacts.data ?? []) as { agent_id: string; project_id: string; value: string }[]).filter((c) => open.has(c.project_id)).map((c) => `${c.agent_id} ${c.value}`));
        senders = senders.filter((s) => !onCard.has(`${s.agent_id} ${s.email}`));
      }

      return buildWorklist({ users, clients, tickets, conversations, notes, watched: rows<{ project_id: string }>(watchRes).map((w) => w.project_id), lastActivity, activityComplete, senders }, now);
    },
  };
}
