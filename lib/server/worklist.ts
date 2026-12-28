import type { DayWord, DoneItem, EarlyWork, NewMessage, Profile, TicketMark, WorkGroup, WorkGroupKey, WorkItem, WorkTone, Worklist, VerifyBy } from "@/lib/types";
import { clientOf } from "@/lib/ownCard";
import type { KitHandler, ServerKit } from "./kit";
import { askable } from "@/components/va/checkinWords";
import { checkinItems, checkinRows, markAll } from "./checkin";
import { openOnly } from "./closed";
import { clockTime, localParts, zonedInstant } from "./mail/dates";
import { nextWorkDay } from "./time";
import { attends, namesDay } from "./daykind";
import { doubtsOn } from "./doubt";
import { MOST, dayKinds, daysSet, inParts, logRows, noteKinds, ofUsers, ticketDay } from "./needed";
import { olderEtas } from "./ticketBasis";
import { logDetail } from "./log";
import { otherThing, thingOf } from "./movedPromise";
import type { ChangeTask } from "./changes";
import { keepOpened, marksOn, newsFrom, type News } from "./news";
import { asNew, newMessagesOn } from "./unread";
import { db } from "./supabase";
import { deliveredSince, doneSince, type Finished } from "./done";
import { leadAnswers } from "./escalation";
import { vasInOrder } from "./assistant";
import { correctedNotes } from "./correctedNotes";
import { DAILY_LATE, serviceRuns } from "./service";
import { SENT } from "./sentBy";
import { backAt, lapsedAt, metDays } from "./cameBack";
import { firstName } from "@/lib/client/who";
import { practiceMailAllowed } from "./mail/practice/allowed";
import { dayText as dayIn, fromLocalInput, missesDay, promisedAt, spanWords, tzAbbr, wantedText } from "@/lib/client/format";
import type { AmountPart } from "@/lib/client/amounts";
import { CALLED_OFF, HAPPENED, NOT_THEN, STREET_NEXT, WEEK_OF, oneDay, writtenDates } from "@/lib/client/figures";
import { hourPassed, standsAt } from "@/lib/ticketOrder";
import { CLOSED, FINISHED, OPEN_CONVERSATION, OPEN_WORK } from "@/lib/tickets";

// The VA's daily worklist: one list across every user the VA serves, read from what is already stored.
// The rules are the pure functions in the first half of this file. The handler at the end only fetches rows.

/** "Coming up" looks this many days past today. */
export const SOON_DAYS = 7;
/** A client with nothing happening for this many days has gone quiet. */
export const QUIET_DAYS = 14;
/** After this many days without anything a quiet client is no longer brought up. */
export const DORMANT_DAYS = 60;
/** The most rows sent for a group that has a full list on another screen. The full count goes with them. */
export const GROUP_CAP = 30;
/** That screen. The other groups are listed nowhere else, so they are sent whole. */
const FULL_LIST: Partial<Record<WorkGroupKey, "tasks" | "queue" | "sources">> = { tickets: "tasks", eta: "tasks", conversations: "queue", failed: "queue", escalated: "queue", senders: "sources" };
/** A conversation is checked before the work that came out of it gets its day, so those stand above. */
const GROUPS: WorkGroupKey[] = ["messages", "tickets", "conversations", "eta", "failed", "checkins", "dates", "quiet", "senders", "escalated"];
/** What is wrong comes first for an admin. Nobody else can go on with an escalated conversation, so it leads. */
const WRONG: WorkGroupKey[] = ["escalated", "unserved", "late", "failed"];
const ADMIN_GROUPS: WorkGroupKey[] = [...WRONG, ...GROUPS.filter((key) => !WRONG.includes(key)), "finished"];

/** How much is wrong on the list of an admin. The number beside Today says it. */
export const wrongOn = (list: Worklist): number => list.groups.reduce((n, g) => n + (WRONG.includes(g.key) ? g.total : 0), list.daily_late || list.service ? 1 : 0);

/** A message that waits longer than this is late. */
const WAITED_MS = 24 * 3600 * 1000;
/** Work due sooner than this says how long is left. The same limit as in remaining(), which the Conversations page uses. */
const SOON_MS = 2 * 3600 * 1000;
/** An admin reads what was finished in this many days. */
const FINISHED_DAYS = 14;

const DAY_MS = 86400000;
/** Looks as nobody in particular, so only what a VA opened counts as opened. */
const NO_VIEWER = { id: "", role: "" };
const TO_VERIFY = ["ready", "in_review"];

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
  /** The ETA was given before the day in `promised` became what it is, so the ticket goes by that day. */
  eta_older?: boolean;
  created_at: string;
  /** When it became work for the VA: at once for most tickets, later for a suggestion the user sent on. */
  assigned_at: string | null;
  /** The day the user promised the client, as YYYY-MM-DD, when the ticket was opened from such a note. */
  promised: string | null;
  /** What that day is, and for the day of a showing or a shoot its time. Without a kind it is the day it is due by. */
  day_kind?: DayWord | null;
  day_time?: string | null;
  /** Opened from something the user asked the VA for. Then that day is when they need it, and nobody was promised anything. */
  is_request?: boolean;
  /** The later conversation after which it may no longer be needed. */
  maybe_dropped?: string | null;
  /** What the User wrote on it that still waits for a VA. A delivered ticket is given only when it has this. */
  new_message?: NewMessage | null;
  /** When the first of those was written. */
  waits_since?: string | null;
  /** The title in parts, as on a Task. */
  title_parts?: AmountPart[];
  /** What is new on it since a VA opened it. */
  mark?: TicketMark | null;
  /** How it was asked for. Null for a ticket the product opened. */
  requested_via?: string | null;
  /** When it was opened again after it was finished or cancelled. Read for an admin only, where it has no ETA. */
  back_at?: string | null;
  /** Since when its ETA counts no more. Read for an admin only, with eta_older. */
  lapsed_at?: string | null;
}

export interface ConversationIn {
  id: string;
  project_id: string | null;
  agent_id: string;
  title: string | null;
  status: string;
  due_at: string | null;
  created_at: string;
  /** What is due before the check itself, from earlyWork. */
  early?: EarlyWork | null;
  /** The first name of the admin who answered and gave it back. */
  back_from?: string | null;
}

/** A promise by the User or a request to the VA, with its day, in a conversation that is still to verify. */
export interface DatedWork {
  day: string;
  what: "promise" | "request";
  /** Promised before that day, so it is due the day before. */
  before?: true;
}

export interface NoteIn {
  id: string;
  project_id: string;
  agent_id: string;
  section: string;
  statement: string;
  /** What the row says of a promise that names an older amount or day. Its day is read from this sentence. */
  as_now?: string;
  /** Somebody gave its suggested ticket the day in follow_up_date. */
  day_set?: boolean;
  follow_up_date: string | null;
  /** When the conversation the note came from took place. */
  said_at: string;
  /** The status of every ticket opened from this note. */
  tickets: string[];
  /** A person typed these words, so "december 29" and "12/29" are read as well. */
  typed?: boolean;
  /** Somebody took the day off its suggested ticket. */
  day_off?: boolean;
  /** The User's own words on a checked note, until the VA has settled it. */
  said?: boolean;
  /** With said: the note named a day ahead before. */
  had_day?: boolean;
  /** The User is asked about it, and the VA has not settled it. */
  asked?: boolean;
}

export interface ClientIn {
  id: string;
  agent_id: string;
  client_name: string;
  created_at: string;
  archived_at: string | null;
  /** The card for what is about no client. It is no client, so it is never quiet. */
  is_own?: boolean;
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
  /** What there is to raise with each user, and when the last check-in was. */
  checkins?: { user_id: string; count: number; last_at: string | null }[];
  /** What the Users did on their own that no VA has opened yet, newest first. */
  news?: News[];
  /** The answers of the Users that a VA has opened and nobody has settled yet. */
  unsettled?: News[];
  /** The list is for an admin, who settles what is escalated. */
  admin?: boolean;
  /** For an admin: the first name of the assistant of each User who has one, and what was delivered lately. */
  assistants?: Map<string, string>;
  /** For an admin: the files and the answers no VA has opened, whoever else looked at them. */
  unopened?: News[];
  finished?: (Finished & { title_parts?: AmountPart[] })[];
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

/** "Mon, Dec 28", as every screen writes a day. */
export function dayText(day: number, today: number): string {
  const ymd = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);
  return dayIn(ymd(day), ymd(today));
}

/** The same inside a sentence: "today", "yesterday", "Mon, Dec 21". */
function dayWords(day: number, today: number): string {
  return day === today ? "today" : day === today - 1 ? "yesterday" : dayText(day, today);
}

/** "5:00 PM PST" */
function timeText(at: Date, tz: string): string {
  return `${clockTime(at, tz)} ${tzAbbr(tz, at)}`.trim();
}

export interface PromiseNote {
  section: string;
  verdict: string;
  follow_up_date: string | null;
}

/** The day the user promised the client, for a ticket opened from this note. A note the VA declined promises nothing. */
export function promisedDay(note: PromiseNote | null | undefined): string | null {
  return note && note.section === "next_steps" && note.verdict !== "declined" ? note.follow_up_date : null;
}

/** A note with its tag, as a ticket opened from it reads it. */
export type TicketNote = PromiseNote & { tag: string | null };

/** Whether the note a ticket was opened from is something the user asked the VA for, and not a promise to a client. */
export function isRequest(note: TicketNote | null | undefined): boolean {
  return note?.section === "next_steps" && note.tag === "Request";
}

/** Why now, for work due at an exact time. Days are the user's calendar days. Under two hours it says how long is left, in the words of the Conversations page. */
export function dueText(at: Date, now: Date, tz: string): { reason: string; tone: WorkTone; when: string; soon?: true } {
  const today = localDay(now, tz);
  const day = localDay(at, tz);
  const time = timeText(at, tz);
  const full = `${dayText(day, today)}, ${time}`;
  if (at.getTime() <= now.getTime()) return { reason: `Overdue by ${spanWords(at.getTime(), now.getTime(), tz)}`, tone: "late", when: day === today ? `Today, ${time}` : full };
  // The tone stays that of its day: only the words and the mark say that it is near.
  const soon = at.getTime() - now.getTime() < SOON_MS ? { reason: `${spanWords(now.getTime(), at.getTime(), tz)} left`, soon: true as const } : {};
  if (day === today) return { reason: "Due today", tone: "today", when: time, ...soon };
  if (day === today + 1) return { reason: "Due tomorrow", tone: "plain", when: full, ...soon };
  return { reason: `Due in ${day - today} days`, tone: "plain", when: full };
}

/** Why now, for a day without a time. */
export function dayReason(day: number, today: number): { reason: string; tone: WorkTone } {
  if (day === today) return { reason: "Today", tone: "today" };
  if (day === today + 1) return { reason: "Tomorrow", tone: "plain" };
  return { reason: `In ${day - today} days`, tone: "plain" };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** June who is shown 27 Harbor Ln names no date, unless a weekday stands in front. */
const WRITTEN_DATE = new RegExp(`${/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+(\d{1,2})(?!\d)/.source}(?!(?<!day,?\\s+[A-Z][a-z]+\\.?\\s+\\d{1,2})${STREET_NEXT})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4})(?!\\d))?`, "g");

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

const BESIDE = new RegExp(`${WRITTEN_DATE.source}\\s*(?:-|\u2013|to|or|and|through|until|not)\\s*(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?(?![\\d,/:$%]|\\s*[ap]\\.?m\\b)`, "i");
const SLASHED = /\b(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|by|on|before|until|due|from|to|not|or|and),?\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?![\d/])/i;

/** True when a sentence names more than one day, also one that datesInText leaves out: a day long past, "December 28 or 29", "12/28". */
export function namesMore(text: string): boolean {
  const written = [...text.matchAll(WRITTEN_DATE)];
  const [days, years] = [new Set(written.map((m) => `${m[1].slice(0, 3)} ${Number(m[2])}`)), new Set(written.flatMap((m) => m[3] ?? []))];
  return days.size > 1 || years.size > 1 || BESIDE.test(text) || SLASHED.test(text);
}

/** The sections whose words are read for a day. Left out: a question, and the ones that say who somebody is, why they move, what they wish for and what may go wrong. Their days are mostly not days to be ready for. */
const DAY_SECTIONS = ["timeline", "properties", "decisions", "budget", "next_steps"];
/** Of these a note is a deadline or a promise, so a bare 12/29 in it is a day. */
const OF_A_DAY = ["timeline", "next_steps"];
const DATE = "(?:[A-Z][a-z]+day,?\\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d";
/** "the week of January 4", "the January 2 showing is cancelled", "not January 2", and what NOT_THEN has. */
const NO_ONE_DAY = [WEEK_OF, CALLED_OFF, ...NOT_THEN, new RegExp(`\\b(?:not(?: on| by)?|instead of|[Mm]ov(?:e|es|ed|ing)\\s(?:[^.]*\\s)?from)\\s+${DATE}`)];
/** Outside Timeline a day is often one something happened on, or a guess: "the roof was replaced December 28", "around January 5". */
const NOT_AHEAD = [/\b(?:ago|since|last year|every year|birthday|anniversary)\b/i, HAPPENED, new RegExp(`\\b(?:around|about|roughly|sometime)\\s+${DATE}`)];

/** What asks the database for the notes that can come up between two days: one with such a day, or one whose words may name one. */
export const comingFilter = (from: number, to: number): string =>
  `follow_up_date.gte.${new Date(from * DAY_MS).toISOString().slice(0, 10)},and(section.in.(${DAY_SECTIONS.join(",")}),or(${monthsBetween(from, to).flatMap((m) => [`statement.imatch."${m}[a-z]*[.]?[[:space:]]+[0-9]"`, `statement.imatch."[[:<:]]0?${MONTHS.indexOf(m) + 1}/[0-9]"`]).join(",")}))`;

/** Words that make one of two days the older one, the end of a stretch, or a guess. */
const ONE_OF_TWO = /\b(?:mov|push|postpon|resched|chang|delay|extend|swap|switch|original|previous|former|earl(?:y|ier)\b|late(?:r|st)?\b|(?:from|instead|not|nor|or|to|through|thru|until|till|before|after|between|either|was|were|now|new|old|if|unless|could|would|should|might|may|maybe|perhaps|possibly|probably|hop(?:es?|ing)|cannot)\b)|n['\u2019]t\b/i;

/** "January 5 and 6, and", "January 5, 6": a third day that BESIDE leaves to a sum of money or an hour. */
const ONE_MORE = new RegExp(`${WRITTEN_DATE.source},?\\s*(?:-|\u2013|&|,|and)\\s*(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?(?!\\d|,\\d|[/:%]|\\s*[ap]\\.?m\\b)`, "i");

/** "Photos are set for January 5, and the listing goes live January 7": two things, each on its own day. Null when one of the two may be the older day of the other, or nobody can tell. */
function twoDays(text: string, said: { year: number; month: number; day: number }): number[] | null {
  const written = [...text.matchAll(WRITTEN_DATE)];
  if (written.length !== 2 || BESIDE.test(text) || ONE_MORE.test(text) || SLASHED.test(text) || NOT_AHEAD.some((not) => not.test(text))) return null;
  const between = text.slice(written[0].index + written[0][0].length, written[1].index).replace(/\b([ap])\.m\./gi, "$1m");
  // The month May is no "may".
  if (!/\band\b/i.test(between) || /[.;!?]/.test(between) || ONE_OF_TWO.test(text.replace(WRITTEN_DATE, " "))) return null;
  const days = datesInText(text, said);
  return days.length === 2 ? days : null;
}

const WRITTEN = WRITTEN_DATE.source.replace(/\((?!\?)/g, "(?:");
const HOUR = "(?:noon|midnight|\\d{1,2}(?::\\d{2})?(?:\\s*[AaPp]\\.?[Mm]\\b\\.?)?)";
const WITH_HOUR = `(?:${HOUR}\\s+on\\s+)?((?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${WRITTEN})(?:,?\\s+(?:at\\s+)?${HOUR})?`;
/** What moves, where the sentence says who moved it: "moved the home inspection from". "Moved the boxes from" is no other day of a thing. */
const MOVED_THING = "(?:\\s+(?:the|their|her|his)\\s+(?:[a-z-]+\\s+){0,2}(?:closing|inspection|appraisal|walk-?through|showing|open house|photos|photo session|shoot|tour|meeting|appointment|signing|deadline|visit|call))?";
/** "Moved from December 29 to December 31", "on December 31 instead of December 29". The first says the older day first. */
const MOVED_TO = new RegExp(`(\\b(?:moved|rescheduled|pushed|changed)${MOVED_THING}(?:\\s+(?:back|up|out))?)\\s+from\\s+${WITH_HOUR},?(?=\\s+to\\s+${WITH_HOUR}(?![\\w/:]))`);
const IN_PLACE_OF = new RegExp(`(\\bon\\s+${WITH_HOUR}),?\\s+instead\\s+of\\s+(?:on\\s+)?${WITH_HOUR}(?![\\w/:])`);
/** Nobody has settled the other day: it is only wanted, asked for or possible. */
const MAYBE = "may|maybe|almost|nearly|requires?|might|could|would|should|perhaps|possibl[ey]|probably|likely|if|whether|unless|until|wants?|wanted|asks?|asked|asking|prefers?|preferred|propos\\w+|suggest\\w*|requests|requested|offered|hop(?:es?|ed|ing)|tr(?:y|ies|ied|ying) to|thinks?|thought|believes?|guess\\w*|sure|seems?|tentativ\\w*|pending|subject to|await\\w*|unclear|unknown|in case|refus\\w*|declin\\w*|reject\\w*|consider\\w*|discuss\\w*|talk(?:s|ed|ing)? about";
const UNSURE = new RegExp(`[?]|\\b(?:${MAYBE})\\b`, "i");
/** The same, or the new day is only passed on, taken back or not so. */
const NOT_SETTLED = new RegExp(`${UNSURE.source}|\\b(?:not|never|cannot|can|once|or|nor|needs?|plan(?:s|ned) to|wait\\w*|still|to be|tell|let|remind|inform|notify|confirm|check|then|again|back to|back on|wrong|mistake|nobody|no one|neither|without)\\b|n['\u2019]t\\b`, "i");

/** "The home inspection at 62 Quarry Lane", "Ruth": one thing or person and where it is, with no verb and no second thing. */
const PLACED = "(?:\\s+(?:at|of|for|with)(?:\\s+(?:the\\s+)?(?:[A-Z0-9#][\\w.#'\u2019-]*|home|house|property|condo)){1,5})?";
const ONE_THING = `\\s*(?:(?:[Tt]he|[Tt]heir|[Hh]er|[Hh]is|[Aa]n?|[\\w-]+['\u2019]s?)\\s+)?(?:(?!(?:the|an?|their|her|his|its?|this|that|which|who|to|be|gets?|getting|got|must|will|has|have|had|is|are|was|were)\\b)[\\w-]+\\s*){1,4}${PLACED}`;
/** Nothing stands in front of the move but the thing itself: "was moved", not "must be moved" or "will get it moved". */
const ONLY_MOVED = new RegExp(`^${ONE_THING}(?:\\s+(?:is|are|was|were|has|have|had|been|now|just))*\\s*$`);
const ONLY_ON = new RegExp(`^${ONE_THING}\\s+(?:is|are|is now|are now|will be|takes place|is set|is scheduled|is booked)\\s*$`);
/** Nothing follows the days but an hour, a place and what somebody will do: "and Dale will bring the keys". Anything else may take the day back: "and is on hold", "and later to Monday". */
const ONLY_HOURS = `(?:\\s+[A-Z]{2,3}T)?(?:,?\\s+(?:from|between)\\s+${HOUR}\\s+(?:to|and)\\s+${HOUR})?${PLACED}(?:,?\\s+(?:and|so)\\s+[A-Z][\\w'\u2019-]+\\s+will\\s(?!.*\\b(?:mov|chang|push|reschedul|postpon|it\\b)).*)?[\\s.]*$`;
const [TO_THE_DAY, AFTER_BOTH] = [new RegExp(`^\\s+to\\s+${WITH_HOUR}${ONLY_HOURS}`), new RegExp(`^${ONLY_HOURS}`)];
/** An offer or a draft that moves a day has not moved it. */
const ON_PAPER = /\b(?:counter\w*|offers?|drafts?|contracts?|requests?|addend\w+|amendments?)\b/i;

/** The sentence without the day it left, where it says for certain that a thing moved from one day to another and names no third. Null for any other. */
export function withoutDayLeft(text: string): string | null {
  const [moved, other] = [MOVED_TO.exec(text), IN_PLACE_OF.exec(text)];
  const [m, day] = moved ? [moved, moved[2]] : [other, other?.[3]];
  if (!m || !day || (moved && other)) return null;
  const key = (d: RegExpMatchArray) => `${d[1].slice(0, 3)} ${Number(d[2])}`;
  // Why it moved may name the day it left once more, or say who could not come.
  const [front, behind] = [text.slice(0, m.index), text.slice(m.index + m[0].length).replace(/,?\s+(?:because|since)\s(?:(?!\sand\s+(?:it|is|was|then|now|later)\b)[^.;,]|(?<=day),(?=\s+[A-Z][a-z]+\.?\s+\d))*/, "")];
  const said = `${front}${m[1]}${behind}`;
  const [left] = [...day.matchAll(WRITTEN_DATE)].map(key);
  const [all, now] = [text, said].map((t) => new Set([...t.matchAll(WRITTEN_DATE)].map(key)));
  if (all.size !== 2 || now.size !== 1 || now.has(left) || namesMore(said) || namesMore(day) || NOT_SETTLED.test(`${front} ${behind}`.replace(WRITTEN_DATE, " "))) return null;
  if (!(moved ? ONLY_MOVED.test(front) && TO_THE_DAY.test(behind) : ONLY_ON.test(front) && AFTER_BOTH.test(behind)) || (moved && /\s(?:the|their|her|his)\s/.test(m[1]) && ON_PAPER.test(front))) return null;
  return said;
}

const A_MOVE = new RegExp(`\\b(?:mov(?:e[ds]?|ing)|reschedul(?:e[ds]?|ing)|push(?:e[ds]|ing)?|chang(?:e[ds]?|ing)|postpon(?:e[ds]?|ing))\\b(?=[^.;]*\\b(?:from|to)\\s+${DATE})|\\bon\\s+${WITH_HOUR},?\\s+instead\\s+of\\b`);
/** In the words in front of a move: it is only wanted, asked for, possible or denied. "Will be moved" is none of these. */
const MOVE_IN_DOUBT = new RegExp(`\\b(?:${MAYBE}|must|needs?|recommend\\w*|insist\\w*|demand\\w*|request (?:to|for|that)|open to|agreed to|accept\\w*|expect\\w*|trying|option|offer(?! deadline)|counter\\w*|ha(?:ve|s) the|to (?:have|get|move)|(?<!will |had to )be|gets?|getting|not|never|cannot|can)\\b|n['\u2019]t\\b`, "i");
/** Of these, the ones by which the thing certainly has not moved yet. */
const NOT_MOVED = new RegExp(`\\b(?:${MAYBE}|must|needs?|recommend\\w*|insist\\w*|demand\\w*|request (?:to|for|that)|(?<!will |had to )be|not|never|cannot|can)\\b|n['\u2019]t\\b`, "i");
/** Behind it: "if Dale agrees", "then back to December 29", "and was cancelled". */
const MOVE_TAKEN_BACK = new RegExp(`${WITH_HOUR},?\\s+(?:if|unless|pending|subject to)\\b|\\b(?:then|and|but|moved)\\s+back\\s+(?:to|on)\\s+${DATE}|\\b(?:then|later|now)\\s+to\\b|\\b(?:error|typo|incorrect|is off)\\b|\\b(?:and|but|then|it)\\s+(?:(?:was|is|has|been|then|now|later|since)\\s+)*(?:cancel\\w*|postpon\\w*|moved|called off|fell through|on hold|off)\\b`);
/** The move a sentence speaks of: the words in front of it, those of its own clause, and the ones behind. */
function moveIn(text: string): { front: string; clause: string; behind: string; asks: boolean } | null {
  const m = A_MOVE.exec(text);
  if (!m) return null;
  // 12 May Street is no "may".
  const front = text.slice(0, m.index).replace(WRITTEN_DATE, " ").replace(/(?<=\S\s)May\b/g, " ");
  const behind = text.slice(m.index);
  return { front, clause: front.split(/[.;,!?]\s|\sso\s|\sand\s(?=the\s)/).pop() as string, behind, asks: /^(?:[^.!?]|\.(?!\s+[A-Z]))*\?/.test(behind) };
}
/** Whether the sentence speaks of a move that nobody has settled. Why a thing moved ("because Dale asked"), and what else is said beside it, puts it in no doubt. */
export function moveInDoubt(text: string): boolean {
  const m = moveIn(text);
  return !!m && (m.asks || MOVE_IN_DOUBT.test(m.clause) || /\b(?:if|unless|whether|once)\b/i.test(m.front) || MOVE_TAKEN_BACK.test(m.behind));
}
/** "Dale cannot come on Tuesday and moved the inspection to": the doubt in front is why it moved, not whether it did. */
const DID_MOVE_IT = /^(?:moved|rescheduled|pushed|changed|postponed)\s+(?:the|their|his|her)\b/;
/** In front of it, words that doubt the move as well: "may have called and moved the inspection to". "Is not sure that Dale", "did not call the sellers": there the doubt is no reason why it moved. */
const DOUBTS_BOTH = /\b(?:if|unless|whether|maybe|perhaps|possibl[ey]|probably|likely|almost|nearly|thinks?|believes?|guess\w*|seems?|(?:may|might|could|would|should|must)(?:n['\u2019]t|\s+not)?\s+have|to have|sure|certain|true|clear|confirmed|thought|hop(?:es?|ed|ing)|wish\w*|suggest\w*|tentativ\w*|never|(?:does|do|did)(?:n['\u2019]t|\s+not)\s+know|ha(?:s|ve|d)(?:n['\u2019]t|\s+not)|call(?:s|ed|ing)?|that(?!\s+(?:day|date|time|hour|morning|afternoon|evening|week)))\b/i;
/** Behind it, what NOT_SETTLED does not name: "as long as Connie agrees", "but Connie objected". */
const ON_TERMS = /\b(?:but|as long as|provided|assuming|depend\w*|when|said no|for now|drafts?)\b/i;
/** Whether the move is only recommended, wanted, asked for or possible, so the older day still stands. "Since Dale cannot come the inspection moved" says why it did. */
export function notMovedYet(text: string): boolean {
  const m = moveIn(text);
  if (m && !m.asks && /\band\s+$/.test(m.clause) && DID_MOVE_IT.test(m.behind) && !DOUBTS_BOTH.test(m.front) && !MOVE_TAKEN_BACK.test(m.behind) && !NOT_SETTLED.test(m.behind.replace(WRITTEN_DATE, " ")) && !ON_TERMS.test(m.behind)) return false;
  return !!m && (m.asks || (NOT_MOVED.test(m.clause) && !/^\s*(?:since|because|as|after|when)\b/i.test(m.clause)));
}

/* ------------------------------------------------------------------ */
/* The rules                                                           */
/* ------------------------------------------------------------------ */

/** A row with where it goes: its group, then the order inside the group (lower rank first, then earlier time). */
export interface Placed {
  group: WorkGroupKey;
  rank: number;
  at: number;
  /** Coming up only: the day the row shows, as a day count. The group is sorted by it. */
  day?: number;
  reason: string;
  tone: WorkTone;
  when: string | null;
  soon?: true;
}

/**
 * Where an open ticket goes. A ticket is open while it is received, in progress or waiting on the user.
 * Overdue: its ETA has passed. The one that is the most days late comes first. Due today: its ETA falls on the user's today.
 * No ETA: when it was opened from a promise to the client, the promised day stands in for the ETA in every rule here,
 * and after that day the ticket is overdue by whole days. With neither it is listed under what it needs, an ETA, however new it is.
 * Before the next working day: its ETA is after today, on a day nobody works or the one before it comes to the same, so it
 * stands with what is due, after what is due today. "Before Monday" means the day before it.
 * Waiting on the user with an ETA: listed only once its due day is today or past, after the tickets the VA can work on.
 * An ETA after today and within SOON_DAYS is coming up. A later one is not on the list.
 * A ticket without an ETA stays on the list until it has one, whatever its state. While its day is still ahead it is listed under
 * what it needs, an ETA, however near that day is: the nearest day first, then the ones without a day by age. Of those, what no VA
 * has opened comes first and what waits on the user last. What is new is always sent, also from behind the cut.
 * An ETA that misses the promised day (missesDay) gives way to it. The row goes by the promised day then: it is due
 * on that day and overdue after it, or after its hour when it has one, whatever the ETA says. It names both. An ETA given before the day changed plays no part.
 * Inside a group the tickets stand as on the page Tickets (standsAt).
 * Wherever a waiting ticket is listed, the row says who it waits on.
 */
export function placeTicket(t: TicketIn, now: Date, tz: string, userFirst: string): Placed | null {
  if (!OPEN_WORK.includes(t.status)) return null;
  const today = localDay(now, tz);
  const waiting = t.status === "waiting";
  const eta = t.eta && !t.eta_older ? new Date(t.eta) : null;
  const back = dayOf(nextWorkDay(now, tz)) as number;
  /** Due after today: with the tickets due when the next working day would be too late, else coming up. */
  const ahead = (day: number, row: Omit<Placed, "group" | "rank">): Placed | null => (day < back ? { group: "tickets", rank: waiting ? 3 : 2, ...row } : day - today <= SOON_DAYS ? { group: "dates", rank: 0, day, ...row } : null);
  /** The hour as every row says one, "6 PM HST". */
  const hour = (day: number) => ({ day_time: t.day_time ? `${t.day_time} ${tzAbbr(tz, new Date(day * DAY_MS + DAY_MS / 2))}` : null });
  const passed = hourPassed(t, now, tz);
  /** The hour it is needed or promised by, while that is still to come. The same moment hourPassed goes by. */
  const byHour = passed === null ? (fromLocalInput(promisedAt(t) ?? "", tz)?.getTime() ?? null) : null;
  /** What the row says of the last day it is in time. With an hour less than two hours away it says how long is left, as an ETA does. */
  const dueOn = (day: number): { reason: string; tone: WorkTone; soon?: true } => {
    const left = byHour !== null && day >= today && byHour - now.getTime() < SOON_MS ? `${spanWords(now.getTime(), byHour, tz)} left` : null;
    const { reason, tone }: { reason: string; tone: WorkTone } = passed !== null ? { reason: `Overdue by ${spanWords(passed, now.getTime(), tz)}`, tone: "late" } : day < today ? { reason: `Overdue by ${today - day === 1 ? "1 day" : `${today - day} days`}`, tone: "late" } : { reason: left ?? `Due ${dayReason(day, today).reason.toLowerCase()}`, tone: day === today ? "today" : "plain" };
    return waiting ? { reason: `${reason}, waiting on ${userFirst}`, tone: "waiting" } : { reason, tone, ...(left ? { soon: true as const } : {}) };
  };

  const { rank, at } = standsAt(t, now, tz);
  const promised = dayOf(t.promised);
  /** "Before Monday" has to be done the day before, so that is the day it is due. */
  const last = promised !== null && t.day_kind === "before" ? promised - 1 : promised;
  if (eta) {
    const day = localDay(eta, tz);
    const due = dueText(eta, now, tz);
    const first = missesDay(t, t.eta as string, tz) ? last : null;
    // On the last day itself an ETA that has passed is late by the hour, unless the hour of that day passed before it.
    const byDay = first !== null && !(first === today && due.tone === "late" && passed === null);
    const row = {
      at,
      ...(byDay ? dueOn(first) : { reason: waiting ? `${due.reason}, waiting on ${userFirst}` : due.reason, tone: waiting ? ("waiting" as const) : due.tone }),
      ...(byDay && first >= today && passed === null ? { tone: "late" as const } : {}),
      // Only where the row goes by its hour, and the next move is the VA's.
      ...(due.soon && !byDay && !waiting ? { soon: true as const } : {}),
      // Both are named. The time of the ETA is said when it is all that misses.
      when: first === null || promised === null ? due.when : `ETA ${dayWords(day, today)}${day === promised ? `, ${timeText(eta, tz)}` : ""}. ${wantedText({ ...t, ...hour(promised) }, dayWords(promised, today), promised < today)}.`,
    };
    const shown = first ?? day;
    if (shown > today) return ahead(shown, row);
    if (waiting) return { group: "tickets", rank: 3, ...row };
    return { group: "tickets", rank: (byDay ? first < today || passed !== null : due.tone === "late") ? 0 : 1, ...row };
  }

  const opened = new Date(t.assigned_at ?? t.created_at);
  if (promised !== null && last !== null) {
    const row = { at, ...dueOn(last), when: wantedText({ ...t, ...hour(promised) }, promised === today ? "today" : dayText(promised, today), promised < today) };
    if (last > today) return { group: "eta", rank: -2, ...row };
    if (waiting) return { group: "tickets", rank: 3, ...row };
    return { group: "tickets", rank: last < today || passed !== null ? 0 : 1, ...row };
  }
  // "Opened" is what a VA does, here and on the ticket. What came out of a conversation, nobody sent.
  const since = `${SENT.includes(t.requested_via ?? "") ? "Sent" : "Since"} ${dayWords(localDay(opened, tz), today)}`;
  return { group: "eta", rank: waiting ? 1 : rank, at, reason: waiting ? `${since}, waiting on ${userFirst}` : since, tone: waiting ? "waiting" : "plain", when: null };
}

/** "Yesterday, 5:00 PM PST" */
function whenText(at: Date, now: Date, tz: string): string {
  const words = dayWords(localDay(at, tz), localDay(now, tz));
  return `${words[0].toUpperCase()}${words.slice(1)}, ${timeText(at, tz)}`;
}

/** Something from a User that waits too long for a VA. */
const waitingSince = (at: number, now: Date, tz: string): Pick<Placed, "at" | "reason" | "tone" | "when"> => ({ at, reason: `Waiting since ${dayText(localDay(new Date(at), tz), localDay(now, tz))}`, tone: "late", when: null });

/** A request somebody sent that waits for its ETA. One given before its day changed is none. */
const lacksEta = (t: Pick<TicketIn, "status" | "eta" | "eta_older" | "requested_via">) => (!t.eta || !!t.eta_older) && ["received", "in_progress"].includes(t.status) && SENT.includes(t.requested_via ?? "");
/** Since when: when it was sent, or opened again, or when its ETA counted no more. Where nobody can say when that was, it is not late. */
const askedAt = (t: Pick<TicketIn, "eta_older" | "assigned_at" | "created_at" | "back_at" | "lapsed_at">) => (t.eta_older ? Date.parse(t.lapsed_at ?? "") : Date.parse(t.back_at ?? t.assigned_at ?? t.created_at));

/** A ticket the User wrote on, until a VA has answered. The newest message first. The ticket keeps its own row as well. */
function placeMessage(m: NewMessage, now: Date, tz: string): Placed {
  const at = new Date(m.at);
  return { group: "messages", rank: 0, at: -at.getTime(), reason: m.count > 1 ? `${m.count} new messages` : "New message", tone: "today", when: whenText(at, now, tz) };
}

/** What a User did on her own, as a row among the new messages: her answer in her words, a note she says is not true, a request she cancelled, work she will not use, the files she added. */
function newsRow(n: News, userFirst: string): Pick<WorkItem, "key" | "kind" | "title" | "about" | "said" | "open"> {
  if (n.kind === "not_used") return { key: `not_used:${n.id}`, kind: "ticket", title: `${userFirst} will not use this: ${n.text}`, open: { to: "ticket", project_id: n.project_id, task_id: n.id } };
  if (n.kind === "cancelled") return { key: `cancelled:${n.id}`, kind: "ticket", title: `${userFirst} cancelled: ${n.text}`, ...(n.said ? { said: n.said } : {}), open: { to: "ticket", project_id: n.project_id, task_id: n.id } };
  if (n.kind === "file") return { key: `file:${n.id}`, kind: "client", title: n.count ? `${n.count} new files from ${userFirst}` : `New file from ${userFirst}: ${n.text}`, about: n.about, open: n.task_id ? { to: "ticket", project_id: n.project_id, task_id: n.task_id } : { to: "client", project_id: n.project_id, tab: "documents" } };
  if (n.kind === "not_true") return { key: `not_true:${n.id}`, kind: "note", title: `${userFirst} said this is not true: ${n.text}`, about: n.about, open: { to: "client", project_id: n.project_id, note: n.id } };
  return { key: `answer:${n.id}`, kind: "note", title: n.text, about: n.about, open: { to: "client", project_id: n.project_id, note: n.id } };
}

/**
 * The first work in a conversation that is due before the day the conversation has to be verified by, or null.
 * A day from before the conversation was added is an old story and not work.
 */
export function earlyWork(e: Pick<ConversationIn, "due_at" | "created_at">, work: DatedWork[], now: Date, tz: string): EarlyWork | null {
  if (work.length === 0) return null;
  const check = e.due_at ? localDay(new Date(e.due_at), tz) : Infinity;
  const added = localDay(new Date(e.created_at), tz);
  // "Before Monday" is due on Sunday. Added on that Monday, only the day itself is left.
  const due = work.map(({ day, what, before }) => { const at = dayOf(day); return { what, at: at !== null && before && at > added ? at - 1 : at }; });
  const first = due.filter((w): w is { what: DatedWork["what"]; at: number } => w.at !== null && w.at < check && w.at >= added).sort((a, b) => a.at - b.at || b.what.localeCompare(a.what))[0];
  if (!first) return null;
  const [day, today] = [first.at, localDay(now, tz)];
  return { day: new Date(day * DAY_MS).toISOString().slice(0, 10), what: first.what, text: `Has a ${first.what} for ${day === today + 1 ? "tomorrow" : dayWords(day, today)}` };
}

/** Whether the check itself is due within two hours, or late. These come before everything that is only due some time today. */
export function pressing(e: Pick<ConversationIn, "due_at">, now: Date): boolean {
  return !!e.due_at && new Date(e.due_at).getTime() - now.getTime() < SOON_MS;
}

/** Where a conversation to verify stands in its list: by its due time, or by the start of the day of the work inside it when that comes first. */
function verifyBy(e: Pick<ConversationIn, "due_at" | "early">, tz: string): number {
  const due = e.due_at ? new Date(e.due_at).getTime() : NaN;
  const day = dayOf(e.early?.day);
  const start = day === null ? Infinity : startOf(day, tz);
  return Math.min(Number.isNaN(due) ? Infinity : due, start);
}

/**
 * The one day a conversation has to be verified by, for the Queue, Today and the top of the conversation. The day of
 * the work inside it when that comes before its own check, with the reason beside it. A check that is late already, or
 * due within two hours, says so itself. Null when nothing gives a day.
 */
export function checkBy(e: Pick<ConversationIn, "due_at" | "early">, now: Date, tz: string): VerifyBy | null {
  const due = e.due_at ? new Date(e.due_at) : null;
  const known = due && !Number.isNaN(due.getTime()) ? due : null;
  const today = localDay(now, tz);
  if (e.early && !pressing(e, now)) {
    const day = dayOf(e.early.day) as number;
    return { text: day === today ? "Verify today" : `Verify by ${dayText(day, today)}`, reason: e.early.text, tone: day < today ? "late" : day === today ? "today" : "plain" };
  }
  if (!known) return null;
  const { when, tone } = dueText(known, now, tz);
  return { text: `Verify by ${when.replace(/^Today, /, "today, ")}`, reason: null, tone };
}

/** The first moment of a calendar day in a time zone. */
function startOf(day: number, tz: string): number {
  const at = new Date(day * DAY_MS);
  return zonedInstant(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), 0, 0, tz).getTime();
}

/** The order of the conversations to verify, on Today, in the Queue and in "4 of 5" alike: due within two hours first, by that time. */
export function byVerify(tz: string, now: Date) {
  return (a: Pick<ConversationIn, "id" | "due_at" | "early" | "created_at">, b: typeof a) => {
    const [one, two] = [pressing(a, now), pressing(b, now)];
    if (one !== two) return one ? -1 : 1;
    const [x, y] = one ? [a, b].map((e) => new Date(e.due_at as string).getTime()) : [verifyBy(a, tz), verifyBy(b, tz)];
    return (x === y ? 0 : x - y) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  };
}

/**
 * Where a conversation goes. It is to verify while it is ready or in review. Every one of those is listed,
 * by due time, overdue first and then what is due within two hours. One that holds work due before that comes up on the day of that work and says so.
 * One that could not be prepared has a group of its own. It opens the queue, where it can be tried again.
 * An escalated one is not the VA's move, so it has the last group and says who it waits on. For an admin it is the first.
 * One that is still being prepared is left out.
 */
export function placeConversation(e: ConversationIn, now: Date, tz: string, admin = false): Placed | null {
  if (TO_VERIFY.includes(e.status)) {
    const due = e.due_at ? new Date(e.due_at) : null;
    const known = due && !Number.isNaN(due.getTime()) ? due : null;
    const by = checkBy(e, now, tz);
    if (by?.reason) return { group: "conversations", rank: 0, at: verifyBy(e, tz), reason: by.reason, tone: by.tone, when: by.text };
    if (known) return { group: "conversations", rank: pressing(e, now) ? -1 : 0, at: pressing(e, now) ? known.getTime() : verifyBy(e, tz), ...dueText(known, now, tz) };
    return { group: "conversations", rank: 1, at: new Date(e.created_at).getTime(), reason: "Ready to verify", tone: "plain", when: null };
  }
  if (e.status === "failed") {
    const today = localDay(now, tz);
    const added = new Date(e.created_at);
    const addedDay = localDay(added, tz);
    return { group: "failed", rank: 0, at: added.getTime(), reason: "Could not be prepared", tone: "plain", when: `Added ${dayWords(addedDay, today)}` };
  }
  if (e.status === "escalated") {
    const added = new Date(e.created_at);
    return { group: "escalated", rank: 0, at: added.getTime(), reason: admin ? "Waiting on you" : "Waiting on your admin", tone: "waiting", when: `Added ${dayWords(localDay(added, tz), localDay(now, tz))}` };
  }
  return null;
}

/**
 * The check-in with one user: listed until it is done on the user's today, as long as there is something to raise.
 * The most to raise comes first.
 */
export function placeCheckin(count: number, last: Date | null, now: Date, tz: string): Placed | null {
  if (count === 0) return null;
  const today = localDay(now, tz);
  const day = last ? localDay(last, tz) : null;
  if (day === today) return null;
  return { group: "checkins", rank: 0, at: -count, reason: `${count} ${count === 1 ? "thing" : "things"} to ask`, tone: "plain", when: day === null ? null : `Last check-in ${dayWords(day, today)}` };
}

/**
 * The day a note comes up, or null when it does not. The notes given here are verified, or the User was asked about them, and still open.
 * A note comes up when its day falls from today to SOON_DAYS ahead on the user's calendar.
 * The day is the note's follow-up date. Without one the words of a note in DAY_SECTIONS are read, when they name exactly one day, or two things on two days.
 * A promise is read by its words like the others, unless they only say that something will be asked, or somebody took its day off.
 * A note with an open ticket is left to the ticket, and one whose ticket was delivered is done.
 * A day that has passed is not coming up, so it is not listed.
 * What the User typed over a checked note is read as the Day field beside it reads it (oneDay), from the day it was typed.
 * A promise that names a day another note moved since is read as it stands now, also where the older day was its follow-up date.
 * One that names no one day then comes up under the day that took the place of its follow-up date.
 * Where that was its only day and somebody is only there with the thing, it does not come up: the note that moved the thing does. When none does, it stays under the new day (daysUp).
 */
export function noteDay(n: NoteIn, now: Date, tz: string, stays = false): number | null {
  if (n.tickets.some((s) => OPEN_WORK.includes(s) || s === "delivered")) return null;
  const today = localDay(now, tz);
  const near = (day: number) => day >= today && day - today <= SOON_DAYS;
  const dated = dayOf(n.follow_up_date);
  const statement = n.as_now ?? n.statement;
  /** The sentence names this day no more. */
  const left = (day: number) => [n.statement, statement].map((text) => namesDay(text, new Date(day * DAY_MS).toISOString().slice(0, 10))).join() === "true,false";
  const over = dated !== null && !n.day_set && left(dated);
  if (dated !== null && !over) return near(dated) ? dated : null;
  if (!DAY_SECTIONS.includes(n.section) || (n.section === "next_steps" && n.day_off)) return null;
  const said = new Date(n.said_at);
  if (Number.isNaN(said.getTime())) return null;
  if (!stays && statement !== n.statement && !namesMore(n.statement) && onlyThere(n.statement) && (over || datesInText(n.statement, localParts(said, tz)).some(left))) return null;
  /** The day that took the place of its follow-up date, where the words name no one day. The work must not leave the list without a word. */
  const moved = () => {
    if (!over) return null;
    const [had, has] = [n.statement, statement].map((text) => datesInText(text, localParts(said, tz)));
    const day = has.length === had.length && had.includes(dated) ? has[had.indexOf(dated)] : has.find((d) => !had.includes(d));
    return day !== undefined && near(day) ? day : null;
  };
  if (n.section === "next_steps" && /\b(?:whether|if)\b/i.test(statement)) return moved();
  if (n.said) {
    const day = saidDay(n, tz);
    return day !== null && near(day) ? day : null;
  }
  const typed = n.typed ? writtenDates(statement, OF_A_DAY.includes(n.section)) : statement;
  // "The closing moved from December 28 to January 15" is on January 15. In every other sentence with an older day, which one counts is not for us to guess.
  const words = withoutDayLeft(typed) ?? typed;
  if ([...NO_ONE_DAY, ...(n.section === "timeline" ? [] : NOT_AHEAD)].some((not) => not.test(words))) return moved();
  // Two things on two days: the nearest one that is not over.
  const days = namesMore(words) ? (twoDays(words, localParts(said, tz)) ?? []) : datesInText(words, localParts(said, tz)).slice(0, 1);
  const day = Math.min(...days.filter((d) => d >= today));
  return near(day) ? day : days.length ? null : moved();
}

/**
 * The day each of these notes comes up, by note. An appointment whose day moved gives way only to another note of its
 * client that comes up on the new day and is not certainly about another thing. It also goes where such a note only says
 * that the new day may be: "may be moved from December 29 to December 31" (moveInDoubt).
 */
export function daysUp(notes: NoteIn[], now: Date, tzOf: (userId: string) => string): Map<string, number> {
  const sure = new Map(notes.flatMap((n) => { const day = noteDay(n, now, tzOf(n.agent_id)); return day === null ? [] : [[n.id, day] as const]; }));
  const ymd = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const maybe = (n: NoteIn, day: number) => namesDay(n.statement, ymd(day)) && moveInDoubt(n.statement);
  const thing = (n: NoteIn, day: number) => Number.isNaN(Date.parse(n.said_at)) ? null : thingOf(withoutDayLeft(n.as_now ?? n.statement) ?? n.as_now ?? n.statement, ymd(day), new Date(localDay(new Date(n.said_at), tzOf(n.agent_id)) * DAY_MS).toISOString().slice(0, 10));
  const kept = notes.flatMap((n) => {
    const day = sure.has(n.id) ? null : noteDay(n, now, tzOf(n.agent_id), true);
    if (day === null || notes.some((x) => x.id !== n.id && x.project_id === n.project_id && (sure.get(x.id) === day || maybe(x, day)) && !otherThing(thing(n, day), thing(x, day)))) return [];
    return [[n.id, day] as const];
  });
  return new Map([...sure, ...kept]);
}

/** Whether somebody only is at the thing the sentence names: "Diane will meet Dale for the inspection", "Connie will be home for it". No work is lost without it. */
export const onlyThere = (statement: string) => attends(statement) || (/^[^.!?;,]*?\swill\s+(?:also\s+)?be\s+(?:there|at|home|present)\b/.test(statement) && !/\b(?:and|with|then)\b|;|,\s+(?!\p{Lu}|\d|at\b)/u.test(statement));

/** The one day that a correction of the User names, as its words read. */
const saidDay = (n: Pick<NoteIn, "statement" | "section" | "had_day" | "said_at">, tz: string) => dayOf(oneDay(n.statement, new Date(localDay(new Date(n.said_at), tz) * DAY_MS).toISOString().slice(0, 10), n.had_day || OF_A_DAY.includes(n.section)));

/** A correction of a note that had a day, and the new words name none that can be read. Only the VA can tell, so it stays on the list. */
const dayUnread = (n: NoteIn, tz: string) => !!n.said && !!n.had_day && !n.follow_up_date && !n.tickets.some((s) => OPEN_WORK.includes(s) || s === "delivered") && saidDay(n, tz) === null;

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
  for (const t of input.tickets) if (OPEN_WORK.includes(t.status)) busy.add(t.project_id);
  // A client with a conversation still in hand is not quiet.
  for (const e of input.conversations) if (e.project_id && OPEN_CONVERSATION.includes(e.status)) busy.add(e.project_id);
  for (const n of input.notes) {
    const day = dayOf(n.follow_up_date);
    if (day !== null && day >= localDay(now, tzOf(n.agent_id)) && !n.tickets.includes("delivered")) busy.add(n.project_id);
  }
  return busy;
}

interface Ranked {
  item: WorkItem;
  rank: number;
  day: number;
  at: number;
  tie: Tie;
}

/** What decides between two rows due at the same moment, as in the full lists: a ticket's number, or when a conversation came in. */
interface Tie {
  number?: number;
  created_at?: string;
}

function cut(key: WorkGroupKey, rows: Ranked[]): WorkGroup {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || a.day - b.day || a.at - b.at || (a.tie.number ?? 0) - (b.tie.number ?? 0) || (a.tie.created_at ?? "").localeCompare(b.tie.created_at ?? "") || a.item.key.localeCompare(b.item.key));
  const view = FULL_LIST[key];
  // A new request is never cut off, wherever it stands. It is here until a VA has opened it.
  const sent = (r: Ranked, at: number) => !view || at < GROUP_CAP || r.item.mark === "New";
  const items = sorted.filter(sent).map((r) => r.item);
  const users = new Map<string, { user_id: string; user_name: string; total: number; hidden: number }>();
  for (const [at, row] of sorted.entries()) {
    const { item } = row;
    const u = users.get(item.user_id) ?? { user_id: item.user_id, user_name: item.user_name, total: 0, hidden: 0 };
    users.set(item.user_id, { ...u, total: u.total + 1, hidden: u.hidden + (sent(row, at) ? 0 : 1) });
  }
  return { key, items, total: sorted.length, more: view && items.length < sorted.length ? { view, users: [...users.values()].filter((u) => u.hidden > 0).sort((a, b) => b.hidden - a.hidden || a.user_name.localeCompare(b.user_name)) } : null };
}

/** The whole list, group by group, most pressing first inside each group. */
export function buildWorklist(input: WorklistInput, now: Date): Worklist {
  const users = new Map(input.users.map((u) => [u.id, u]));
  const clients = new Map(input.clients.map((c) => [c.id, c]));
  const tzOf = (userId: string) => users.get(userId)?.timezone ?? "America/Los_Angeles";
  const rows: Record<WorkGroupKey, Ranked[]> = { messages: [], tickets: [], eta: [], conversations: [], failed: [], checkins: [], dates: [], quiet: [], senders: [], escalated: [], unserved: [], late: [], finished: [] };
  const whose = (userId: string, projectId: string | null) => ({
    user_id: userId,
    user_name: users.get(userId)?.name ?? "",
    client: (projectId && clientOf(clients.get(projectId))) || null,
  });
  const add = (placed: Placed, item: Omit<WorkItem, "reason" | "tone" | "when">, tie: Tie = {}) => rows[placed.group].push({ rank: placed.rank, day: placed.day ?? 0, at: placed.at, tie, item: { ...item, reason: placed.reason, tone: placed.tone, when: placed.when, ...(placed.soon ? { soon: true } : {}) } });

  /** For an admin the row stands under what is late as well, with the VA it is with. */
  const late = (placed: Pick<Placed, "at" | "reason" | "tone" | "when">, item: Omit<WorkItem, "reason" | "tone" | "when">, tie: Tie) => add({ ...placed, group: "late", rank: 0 }, { ...item, key: `late:${item.key}`, va: input.assistants?.get(item.user_id) ?? null }, tie);

  for (const t of input.tickets) {
    const user = users.get(t.agent_id);
    if (!user) continue;
    const placed = placeTicket(t, now, user.timezone, user.name.split(" ")[0] || "the User");
    const row = { kind: "ticket" as const, ...whose(t.agent_id, t.project_id), title: t.title, ...(t.title_parts ? { title_parts: t.title_parts } : {}), maybe_dropped: t.maybe_dropped ?? null, new_message: t.new_message ?? null, mark: t.mark ?? null, open: { to: "ticket" as const, project_id: t.project_id, task_id: t.id } };
    // What the User wrote stands among the new messages already.
    if (placed) add(placed, { key: `ticket:${t.id}`, ...row, new_message: null }, { number: t.number });
    if (t.new_message) add(placeMessage(t.new_message, now, user.timezone), { key: `message:${t.id}`, ...row }, { number: t.number });
    if (!input.admin) continue;
    const since = Date.parse(t.waits_since ?? "");
    if (placed?.reason.startsWith("Overdue")) late(placed, { key: `ticket:${t.id}`, ...row }, { number: t.number });
    // On a ticket that is late already the row says that there is a new message.
    else if (now.getTime() - since > WAITED_MS) late(waitingSince(since, now, user.timezone), { key: `message:${t.id}`, ...row, new_message: null }, { number: t.number });
    // A request that still has no ETA, opened or not. While it waits on the User's answer it is not the VA's move.
    else if (lacksEta(t) && now.getTime() - askedAt(t) > WAITED_MS) late(waitingSince(askedAt(t), now, user.timezone), { key: `ticket:${t.id}`, ...row }, { number: t.number });
  }

  for (const n of input.unopened ?? []) {
    const user = users.get(n.agent_id);
    const since = Date.parse(n.since ?? n.at);
    if (!user || !["file", "answer", "not_true"].includes(n.kind) || now.getTime() - since <= WAITED_MS) continue;
    late(waitingSince(since, now, user.timezone), { ...whose(n.agent_id, n.project_id), ...newsRow(n, user.name.split(" ")[0] || "the User") }, {});
  }

  for (const n of input.news ?? []) {
    const user = users.get(n.agent_id);
    if (!user) continue;
    const at = new Date(n.at);
    add({ group: "messages", rank: 0, at: -at.getTime(), reason: "New", tone: "today", when: whenText(at, now, user.timezone) }, { ...whose(n.agent_id, n.project_id), ...newsRow(n, user.name.split(" ")[0] || "the User") });
  }

  for (const e of input.conversations) {
    const user = users.get(e.agent_id);
    if (!user) continue;
    const placed = placeConversation(e, now, user.timezone, input.admin);
    if (!placed) continue;
    const row = { key: `conversation:${e.id}`, kind: "conversation" as const, ...whose(e.agent_id, e.project_id), title: e.title || "Conversation", back_from: e.back_from ?? null, open: e.status === "failed" ? ({ to: "queue" } as const) : ({ to: "conversation", event_id: e.id } as const) };
    add(placed, row, { created_at: e.created_at });
    if (input.admin && placed.tone === "late") late(placed, row, { created_at: e.created_at });
  }

  if (input.admin) {
    for (const user of input.users) if (!input.assistants?.has(user.id)) add({ group: "unserved", rank: 0, at: 0, reason: "Choose one", tone: "plain", when: null }, { key: `unserved:${user.id}`, kind: "user", ...whose(user.id, null), title: user.name, open: { to: "admin", user_id: user.id } });
    for (const f of input.finished ?? []) {
      const user = users.get(f.agent_id);
      if (!user) continue;
      const day = dayWords(localDay(new Date(f.at), user.timezone), localDay(now, user.timezone));
      add({ group: "finished", rank: 0, at: -Date.parse(f.at), reason: day[0].toUpperCase() + day.slice(1), tone: "plain", when: null }, { key: `finished:${f.id}`, kind: f.kind, ...whose(f.agent_id, null), client: f.client, title: f.title, ...(f.title_parts ? { title_parts: f.title_parts } : {}), va: f.by, open: f.open });
    }
  }

  for (const user of input.users) {
    const ask = input.checkins?.find((c) => c.user_id === user.id);
    const placed = ask && placeCheckin(ask.count, ask.last_at ? new Date(ask.last_at) : null, now, user.timezone);
    if (placed) add(placed, { key: `checkin:${user.id}`, kind: "checkin", ...whose(user.id, null), title: user.name, open: { to: "checkin" } });
  }

  const past = new Set(input.clients.filter((c) => c.archived_at).map((c) => c.id));
  const up = daysUp(input.notes, now, tzOf);
  for (const n of input.notes) {
    const user = users.get(n.agent_id);
    if (!user || past.has(n.project_id)) continue;
    const today = localDay(now, user.timezone);
    // Until a VA has opened it, it stands under New messages.
    if (dayUnread(n, user.timezone) && !input.news?.some((x) => x.id === n.id)) add({ group: "dates", rank: 0, day: today, at: 0, reason: "Not settled yet", tone: "plain", when: null }, { key: `note:${n.id}`, kind: "note", ...whose(n.agent_id, n.project_id), title: `${user.name.split(" ")[0] || "the User"} said: ${n.statement}`, open: { to: "client", project_id: n.project_id, note: n.id } });
    const day = up.get(n.id);
    if (day === undefined) continue;
    const start = new Date(day * DAY_MS);
    add(
      { group: "dates", rank: 0, day, at: zonedInstant(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate(), 0, 0, user.timezone).getTime(), ...dayReason(day, today), when: dayText(day, today) },
      { key: `note:${n.id}`, kind: "note", ...whose(n.agent_id, n.project_id), title: n.said ? `${user.name.split(" ")[0] || "the User"} said: ${n.statement}` : (n.as_now ?? n.statement), ...(n.asked && !n.said ? { about: "Unverified" } : {}), open: { to: "client", project_id: n.project_id, ...(n.said || n.asked ? { note: n.id } : {}) } },
    );
  }

  // An answer that was opened stays until it is settled. One that has a row here by its day needs no second one, and a conversation that is open again brings the VA to it.
  const [dated, reopened] = [new Set(rows.dates.map((r) => r.item.key)), new Set(input.conversations.map((e) => e.id))];
  for (const n of input.unsettled ?? []) {
    const user = users.get(n.agent_id);
    if (!user || past.has(n.project_id) || dated.has(`note:${n.id}`) || reopened.has(n.event_id ?? "")) continue;
    const [first, row] = [user.name.split(" ")[0] || "the User", newsRow(n, user.name.split(" ")[0] || "the User")];
    add({ group: "dates", rank: 0, day: localDay(now, user.timezone), at: 0, reason: "Not settled yet", tone: "plain", when: null }, { ...whose(n.agent_id, n.project_id), ...row, key: `note:${n.id}`, title: n.kind === "answer" ? `${first} said: ${n.text}` : row.title });
  }

  if (input.activityComplete) {
    const busy = clientsInHand(input, now, tzOf);
    for (const c of input.clients) {
      const user = users.get(c.agent_id);
      if (!user || c.archived_at || c.is_own || busy.has(c.id)) continue;
      const made = new Date(c.created_at).getTime();
      const last = new Date(Math.max(Number.isNaN(made) ? 0 : made, input.lastActivity.get(c.id) ?? 0));
      const days = quietDays(last, now, user.timezone);
      if (days === null) continue;
      const today = localDay(now, user.timezone);
      // The longest silence first.
      add(
        { group: "quiet", rank: 0, at: last.getTime(), reason: `Quiet for ${days} days`, tone: "plain", when: `Since ${dayText(localDay(last, user.timezone), today)}` },
        { key: `client:${c.id}`, kind: "client", ...whose(c.agent_id, c.id), title: c.client_name, open: { to: "client", project_id: c.id, tab: "tickets" } },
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
        when: known && sentDay !== null ? `Latest ${dayWords(sentDay, today)}, ${timeText(known, user.timezone)}` : null,
      },
      { key: `sender:${s.agent_id}:${s.email}`, kind: "sender", ...whose(s.agent_id, null), title: s.name && s.name !== s.email ? `${s.name}, ${s.email}` : s.email, open: { to: "sources" } },
    );
  }

  return { groups: (input.admin ? ADMIN_GROUPS : GROUPS).map((key) => cut(key, rows[key])) };
}

/* ------------------------------------------------------------------ */
/* Reading the rows                                                    */
/* ------------------------------------------------------------------ */

/** Of what grows for ever, the newest rows this many Users can have here. PostgREST stops at 1000 without saying so. */
const ROWS = 1000;

/** The three-letter month names a stretch of days touches, for a first pass over the notes. */
export function monthsBetween(from: number, to: number): string[] {
  const names = new Set<string>();
  for (let day = from; day <= to; day += 1) names.add(MONTHS[new Date(day * DAY_MS).getUTCMonth()]);
  return [...names];
}

/** Which of these notes a newer note that stands has replaced, also one in a conversation that still waits for its check. */
export type Replaced = (ids: string[], answered?: boolean) => Promise<Set<string>>;
/** The sentences of the promises among these notes that name an older amount, with the one that stands now, by note. */
export type PromisesNow = (notes: { id: string; section: string; statement: string; verdict: string }[]) => Promise<Map<string, string>>;

/**
 * The dated promises and requests in the conversations these users have to verify, by conversation.
 * The day is the one its ticket shows, where there is an open one, so the queue says the same as Tickets (DATES-7 A5).
 * Work that is done or called off no longer counts, and neither does a promise that a newer one replaced, wherever that one is.
 * They only bring a conversation forward, so a read that fails leaves the list by due time.
 */
export async function datedWork(agentIds: string[], replacedNotes: Replaced): Promise<Map<string, DatedWork[]>> {
  const res = await ofUsers(agentIds, (part) => db()
    .from("facts")
    .select("id,event_id,tag,statement,supersedes_id,follow_up_date,events!inner(agent_id,status),tasks(id,status)")
    .in("events.agent_id", part)
    .in("events.status", TO_VERIFY)
    .eq("section", "next_steps")
    .in("tag", ["User", "Request"])
    .neq("verdict", "declined")
    .is("resolved_at", null)
    .order("follow_up_date", { ascending: true, nullsFirst: false })
    .order("id"));
  if (res.error) logDetail("dated work", res.error);
  const read = (res.data ?? []) as { id: string; event_id: string; tag: string; statement: string; supersedes_id: string | null; follow_up_date: string | null; tasks: { id: string; status: string }[] | null }[];
  const replaced = await replacedNotes(read.map((f) => f.id)).catch((error) => (logDetail("dated work", error), new Set<string>()));
  const ticketOf = (f: (typeof read)[number]) => f.tasks?.find((t) => !CLOSED.includes(t.status))?.id ?? "";
  const set = await daysSet(read.map(ticketOf).filter(Boolean), (error) => new Error(String((error as Error)?.message))).catch((error) => (logDetail("dated work", error), new Map<string, string | null>()));
  const dayOn = (f: (typeof read)[number]) => (set.has(ticketOf(f)) ? (set.get(ticketOf(f)) ?? null) : f.follow_up_date);
  // "Before Monday" is due the day before, as on the ticket.
  const [held, loose] = [read.filter((f) => ticketOf(f)), read.filter((f) => !ticketOf(f))];
  const failed = (error: unknown) => new Error(String((error as Error)?.message));
  const kinds = await Promise.all([dayKinds(held.map((f) => ({ id: ticketOf(f), origin_fact_id: f.id })), new Map(held.map((f) => [ticketOf(f), { day: dayOn(f) }])), failed), noteKinds(loose, failed)]).then(([a, b]) => new Map([...a, ...b])).catch((error) => (logDetail("dated work", error), new Map<string, { day_kind: DayWord }>()));
  const found = new Map<string, DatedWork[]>();
  for (const f of read) {
    const day = dayOn(f);
    if (!day || replaced.has(f.id) || (f.tasks?.length && f.tasks.every((t) => FINISHED.includes(t.status)))) continue;
    found.set(f.event_id, [...(found.get(f.event_id) ?? []), { day, what: f.tag === "Request" ? "request" : "promise", ...(kinds.get(ticketOf(f) || f.id)?.day_kind === "before" ? { before: true as const } : {}) }]);
  }
  return found;
}

type Res = { data: unknown; error: { message: string } | null };

export function worklistHandlers(kit: ServerKit, changesOn: (tasks: ChangeTask[]) => Promise<Map<string, { at: string }[]>>, replacedNotes: Replaced, struck: (tickets: { id: string; title: string }[]) => Promise<Map<string, AmountPart[]>>, promisesNow: PromisesNow): Record<string, KitHandler> {
  function rows<T>(res: Res): T[] {
    if (res.error) {
      logDetail("worklist", res.error);
      throw new kit.RpcError("The list did not load. Try again.", 500);
    }
    return (res.data ?? []) as T[];
  }

  /** The users a staff member works for: everyone for an admin, the assigned ones for a VA. */
  async function usersServed(p: Profile): Promise<WorkUser[]> {
    if (p.role === "admin") return rows<WorkUser>(await ofUsers(["agent"], ([role]) => openOnly(db().from("profiles").select("id,name,timezone").eq("role", role)).order("name").order("id")));
    const links = rows<{ agent_id: string }>(await db().from("assignments").select("agent_id").eq("va_id", p.id).limit(ROWS));
    if (links.length === 0) return [];
    return rows<WorkUser>(await ofUsers(links.map((l) => l.agent_id), (part) => openOnly(db().from("profiles").select("id,name,timezone").in("id", part)).order("name").order("id")));
  }

  /** What only the list of an admin says: who has an assistant, what was finished lately, and whether the daily check ran. */
  async function adminReads(ids: string[], now: Date) {
    const failed = (error: unknown) => {
      logDetail("worklist of an admin", error);
      return new kit.RpcError("The list did not load. Try again.", 500);
    };
    const [linkRes, runs, finished] = await Promise.all([
      ofUsers(ids, (part) => db().from("assignments").select("agent_id,va_id,created_at,profiles!assignments_va_id_fkey(name)").in("agent_id", part).order("agent_id").order("va_id")),
      // How the service runs never keeps the list from an admin.
      serviceRuns(now.getTime()).catch((err): Awaited<ReturnType<typeof serviceRuns>> => (logDetail("the service", err), {})),
      deliveredSince(ids, new Date(now.getTime() - FINISHED_DAYS * DAY_MS).toISOString(), failed),
    ]);
    type Va = { name: string };
    const links = rows<{ agent_id: string; va_id: string; created_at: string; profiles: Va | Va[] | null }>(linkRes);
    const assistants = new Map<string, string>();
    for (const id of ids) {
      const hers = links.filter((l) => l.agent_id === id);
      const va = hers.find((l) => l.va_id === vasInOrder(hers)[0])?.profiles;
      if (va) assistants.set(id, firstName((Array.isArray(va) ? va[0] : va).name) ?? "");
    }
    // Not known is not the same as late.
    const since = runs.daily?.ran_at ?? null;
    // Before the first run the first account counts: on the first evening nothing is wrong yet.
    const from = since ?? (runs.daily === undefined ? undefined : ((await db().from("profiles").select("created_at").order("created_at", { ascending: true }).limit(1)).data as { created_at: string }[] | null)?.[0]?.created_at);
    const late = !!from && now.getTime() - Date.parse(from) > DAILY_LATE;
    const trouble = !!(runs.notices_since || runs.notices_failed_at || runs.notices_unsent || runs.reading || runs.recordings || (runs.daily && !runs.daily.late && runs.daily.failed.length));
    return { assistants, finished, ...(late ? { daily_late: { since } } : {}), ...(trouble ? { service: runs } : {}) };
  }

  const own: Record<string, KitHandler> = {
    /** The number beside Today: the rows under "New messages" there, of all the VA's Users. For an admin it is what is wrong, counted on the list itself. Cheap enough to ask on every screen. */
    async vaMessages(ctx): Promise<{ waiting: number }> {
      const p = kit.staff(ctx);
      if (p.role === "admin") return { waiting: wrongOn((await own.vaWorklist(ctx, {})) as Worklist) };
      const ids = (await usersServed(p)).map((u) => u.id);
      if (ids.length === 0) return { waiting: 0 };
      const failed = (error: unknown) => {
        logDetail("waiting messages", error);
        return new kit.RpcError("The number of messages did not load. Try again.", 500);
      };
      const rest = newsFrom(ids, p, failed);
      const written = rows<{ task_id: string }>(await ofUsers(ids, (part) => db().from("task_messages").select("task_id,tasks!inner(agent_id,status)").in("tasks.agent_id", part).in("tasks.status", [...OPEN_WORK, "delivered"]).eq("sender_role", "agent").not("sender_id", "is", null).order("created_at", { ascending: false }).order("id"), ROWS));
      const [waiting, news] = await Promise.all([newMessagesOn([...new Set(written.map((m) => m.task_id))], failed), rest]);
      return { waiting: waiting.size + news.length };
    },

    /** Staff opened a ticket, a note the User answered or a client's files, so what is there is no longer new. The page calls it only when something was. */
    async vaOpened(ctx, args): Promise<{ ok: true }> {
      const p = kit.staff(ctx);
      const project = await kit.loadProject(p, args.project_id);
      const place = args.place === "task" || args.place === "note" ? args.place : "files";
      const on = place === "files" ? project : rows<{ id: string }>(await db().from(place === "task" ? "tasks" : "facts").select("id").eq("project_id", project.id).eq("id", String(place === "task" ? args.task_id : args.note_id)))[0];
      if (!on) throw new kit.RpcError(`This ${place === "task" ? "ticket" : "note"} no longer exists.`, 404);
      await keepOpened(place, on.id, p, (error) => {
        logDetail("opened", error);
        return new kit.RpcError("This did not save. Try again.", 500);
      });
      return { ok: true };
    },

    /** What was finished since then, at most eight days back. The page says when its day began. */
    async vaDone(ctx, args): Promise<DoneItem[]> {
      const p = kit.staff(ctx);
      const from = Math.max(Date.parse(String(args.since)) || 0, Date.now() - 8 * DAY_MS);
      return doneSince(await usersServed(p), new Date(from).toISOString(), p.id, struck, (error) => {
        logDetail("finished work", error);
        return new kit.RpcError("The list did not load. Try again.", 500);
      });
    },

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

      const [clientRes, ticketRes, ticketActivityRes, conversationRes, conversationActivityRes, messageRes, noteRes, watchRes, senderRes, asked, checkedRes, dated, writtenRes, told, forAdmin, unopenedNews, putRight] = await Promise.all([
        ofUsers(ids, (part) => db().from("projects").select("id,agent_id,client_name,created_at,archived_at,is_own").in("agent_id", part).order("id")),
        ofUsers(ids, (part) => db().from("tasks").select("id,number,project_id,agent_id,title,description,status,eta,requested_via,created_at,assigned_at,delivered_at,origin_fact_id,note:facts(section,tag,verdict,follow_up_date)").in("agent_id", part).in("status", OPEN_WORK).order("id")),
        ofUsers(ids, (part) => db().from("tasks").select("project_id,created_at,assigned_at,delivered_at").in("agent_id", part).or(`created_at.gte.${since},assigned_at.gte.${since},delivered_at.gte.${since}`).order("id")),
        ofUsers(ids, (part) => db().from("events").select("id,project_id,agent_id,title,status,due_at,created_at").in("agent_id", part).in("status", OPEN_CONVERSATION).order("id")),
        ofUsers(ids, (part) => db().from("events").select("project_id,occurred_at").in("agent_id", part).gte("occurred_at", since).order("id")),
        ofUsers(ids, (part) => db().from("task_messages").select("created_at,tasks!inner(project_id,agent_id)").in("tasks.agent_id", part).gte("created_at", since).order("id")),
        ofUsers(ids, (part) => db()
          .from("facts")
          .select("id,project_id,section,statement,follow_up_date,verdict,verified_by,events!inner(agent_id,status,occurred_at),tasks(id,status)")
          .in("events.agent_id", part)
          .eq("events.status", "submitted")
          .in("verdict", ["approved", "edited", "insufficient"])
          .is("resolved_at", null)
          .or(comingFilter(firstDay, lastDay))
          .order("id")),
        ofUsers(ids, (part) => db().from("watches").select("project_id").in("agent_id", part).eq("status", "active").order("id")),
        ofUsers(ids, (part) => db().from("mail_senders").select("agent_id,email,name,message_count,last_sent_at").in("agent_id", part).eq("state", "suggested").order("agent_id").order("sender_key")),
        checkinRows(ids, (error) => {
          logDetail("worklist check-ins", error);
          return new kit.RpcError("The list did not load. Try again.", 500);
        }),
        // Every check-in is on record, newest first. One is all that counts, and a day's worth reaches every user.
        ofUsers(ids, (part) => db().from("audit_log").select("object_id,at").eq("action", "checkin.sent").in("object_id", part).order("at", { ascending: false }).order("id"), ROWS),
        datedWork(ids, replacedNotes),
        // Tickets their User has written on, also delivered ones. Which messages still wait is worked out below.
        ofUsers(ids, (part) => db().from("task_messages").select("task_id,tasks!inner(id,number,project_id,agent_id,title,description,status,eta,created_at,assigned_at,delivered_at)").in("tasks.agent_id", part).in("tasks.status", [...OPEN_WORK, "delivered"]).eq("sender_role", "agent").not("sender_id", "is", null).order("created_at", { ascending: false }).order("id"), ROWS),
        newsFrom(ids, p, (error) => {
          logDetail("worklist news", error);
          return new kit.RpcError("The list did not load. Try again.", 500);
        }, false, true),
        p.role === "admin" ? adminReads(ids, now) : null,
        p.role === "admin" ? newsFrom(ids, NO_VIEWER, (error) => {
          logDetail("worklist news", error);
          return new kit.RpcError("The list did not load. Try again.", 500);
        }, true) : [],
        correctedNotes("events.agent_id", ids, (id) => users.find((u) => u.id === id)?.timezone ?? "America/Los_Angeles", (error) => {
          logDetail("worklist corrected notes", error);
          return new kit.RpcError("The list did not load. Try again.", 500);
        }),
      ]);

      const [news, unsettled] = [told.filter((n) => !n.opened), told.filter((n) => n.opened)];
      const clients = rows<ClientIn>(clientRes);
      const ticketRows = rows<Omit<TicketIn, "promised" | "is_request"> & { requested_via: string | null; description: string; delivered_at: string | null; origin_fact_id: string | null; note: TicketNote | TicketNote[] | null }>(ticketRes);
      const failed = (error: unknown) => {
        logDetail("worklist tickets", error);
        return new kit.RpcError("The list did not load. Try again.", 500);
      };
      type Written = Omit<TicketIn, "promised"> & { description: string; delivered_at: string | null };
      const written = new Map(rows<{ task_id: string; tasks: Written | Written[] }>(writtenRes).map((m) => [m.task_id, Array.isArray(m.tasks) ? m.tasks[0] : m.tasks]));
      // A promise is read through its whole chain: the newest note that stands has the row or the ticket, and the day is the
      // one of the ticket. An open ticket has its own row, so here that is the day of a suggestion.
      type Heard = { agent_id: string; occurred_at: string };
      const verified = rows<Omit<NoteIn, "agent_id" | "said_at" | "tickets"> & { verdict: string; verified_by: string | null; events: Heard | Heard[]; tasks: { id: string; status: string }[] | null; said_at?: string }>(noteRes);
      const noteRows = [...verified, ...putRight];
      const suggested = (tasks: { id: string; status: string }[] | null) => tasks?.find((t) => t.status === "suggested")?.id ?? "";
      // The mail tables arrive with a later migration. Without them, and where practice mail is off, there are no senders.
      let senders = senderRes.error || !practiceMailAllowed() ? [] : ((senderRes.data ?? []) as SenderIn[]);
      const emails = [...new Set(senders.flatMap((s) => (s.email ? [s.email] : [])))];

      const raised = users.map((u) => ({ id: u.id, timezone: u.timezone, items: checkinItems(asked, u.id, now, u.timezone) }));
      const [{ days, kinds, older, met }, unread, marks, titles, doubts, replaced, moved, contacts, answers, back, said] = await Promise.all([
        daysSet(ticketRows.map((t) => t.id), failed).then(async (set) => {
          const days = new Map(ticketRows.map((t) => [t.id, ticketDay(Array.isArray(t.note) ? t.note[0] : t.note, set.get(t.id))]));
          const given = ticketRows.filter((t) => t.eta && days.get(t.id)?.day).map((t) => t.id);
          const [kinds, etas, met] = await Promise.all([dayKinds(ticketRows, days, failed), given.length ? logRows(["task.eta"], given, failed) : [], metDays(ticketRows, days, failed)]);
          return { days, kinds, older: olderEtas(etas, days), met };
        }),
        newMessagesOn([...new Set([...written.keys(), ...news.flatMap((n) => (n.kind === "cancelled" ? n.id : []))])], failed),
        changesOn(ticketRows).then((changes) => marksOn(ticketRows, changes, p, failed)),
        struck([...ticketRows, ...written.values(), ...(forAdmin?.finished ?? [])]),
        doubtsOn(ticketRows.map((t) => t.id)),
        // The day stands until the User has answered the question that puts it in doubt, as on home.
        replacedNotes(noteRows.map((n) => n.id), true),
        daysSet(noteRows.map((n) => suggested(n.tasks)).filter(Boolean), failed),
        emails.length ? inParts(emails, 40, async (part) => (((await db().from("client_contacts").select("agent_id,project_id,value").eq("kind", "email").in("value", part)).data ?? []) as { agent_id: string; project_id: string; value: string }[])) : null,
        leadAnswers(rows<ConversationIn>(conversationRes).filter((e) => e.status === "in_review").map((e) => e.id), failed),
        forAdmin ? backAt(ticketRows.filter(lacksEta).map((t) => t.id), failed) : null,
        promisesNow(noteRows),
        // Without it everything open is counted.
        markAll(raised, now, failed).catch(() => {}),
      ]);
      const lapsed = forAdmin ? await lapsedAt(ticketRows.filter((t) => older.has(t.id)), failed) : null;
      // A delivered ticket is on the list only for a message the User wrote since.
      const answered = [...written.values()].filter((t) => t.status === "delivered" && unread.has(t.id));
      const tickets = ticketRows.map((t): TicketIn => {
        const { day, request } = days.get(t.id) ?? { day: null, request: false };
        return { ...t, promised: met.has(t.id) ? null : day, ...kinds.get(t.id), back_at: back?.get(t.id) ?? null, lapsed_at: lapsed?.get(t.id) ?? null, eta_older: older.has(t.id), is_request: request, new_message: asNew(unread.get(t.id)), waits_since: unread.get(t.id)?.[0].created_at ?? null, mark: marks.get(t.id) ?? null, title_parts: titles.get(t.id), maybe_dropped: doubts.get(t.id) ?? null };
      });
      const delivered = answered.map((t): TicketIn => ({ ...t, promised: null, new_message: asNew(unread.get(t.id)), waits_since: unread.get(t.id)?.[0].created_at ?? null, title_parts: titles.get(t.id) }));
      const zone = new Map(users.map((u) => [u.id, u.timezone]));
      const conversations = rows<ConversationIn>(conversationRes).map((e) => ({ ...e, early: earlyWork(e, dated.get(e.id) ?? [], now, zone.get(e.agent_id) ?? "America/Los_Angeles"), back_from: answers.get(e.id)?.by ?? null }));
      const notes = noteRows.flatMap(({ events, tasks, verdict, verified_by, said_at, ...n }): NoteIn[] => {
        const heard = Array.isArray(events) ? events[0] : events;
        const set = moved.has(suggested(tasks));
        if (set) n.follow_up_date = moved.get(suggested(tasks)) ?? null;
        return heard && !replaced.has(n.id) && said.get(n.id) !== "" ? [{ ...n, agent_id: heard.agent_id, said_at: said_at ?? heard.occurred_at, said: !!said_at, asked: verdict === "insufficient", typed: !!said_at || verdict === "edited" || verified_by === heard.agent_id, day_off: set && !n.follow_up_date, day_set: set, as_now: said.get(n.id), tickets: (tasks ?? []).map((t) => t.status) }] : [];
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
      const activityComplete = [clients, tickets, conversations, verified, ticketActivity, conversationActivity, messages].every((list) => list.length < MOST);

      if (contacts) {
        // A sender whose address was put on a card a moment ago no longer waits, as on the Email page.
        const open = new Set(clients.filter((c) => !c.archived_at).map((c) => c.id));
        const onCard = new Set(contacts.filter((c) => open.has(c.project_id)).map((c) => `${c.agent_id} ${c.value}`));
        senders = senders.filter((s) => !onCard.has(`${s.agent_id} ${s.email}`));
      }

      const checked = rows<{ object_id: string; at: string }>(checkedRes);
      const checkins = users.map((u) => ({ user_id: u.id, count: raised.find((r) => r.id === u.id)?.items.filter(askable).length ?? 0, last_at: checked.find((c) => c.object_id === u.id)?.at ?? null }));

      const list = buildWorklist({ users, clients, tickets: [...tickets, ...delivered], conversations, notes, watched: rows<{ project_id: string }>(watchRes).map((w) => w.project_id), lastActivity, activityComplete, senders, checkins, news: news.map((n) => (n.kind === "cancelled" && unread.has(n.id) ? { ...n, said: asNew(unread.get(n.id))?.text } : n)), unsettled, ...(forAdmin ? { admin: true, assistants: forAdmin.assistants, unopened: unopenedNews, finished: forAdmin.finished.map((f) => ({ ...f, title_parts: titles.get(f.id) })) } : {}) }, now);
      return forAdmin ? { ...list, ...(forAdmin.daily_late ? { daily_late: forAdmin.daily_late } : {}), ...(forAdmin.service ? { service: forAdmin.service } : {}) } : list;
    },
  };
  return own;
}
