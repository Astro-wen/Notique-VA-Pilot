import type { ChangedSince, Fact, Notice, Task } from "@/lib/types";
import { namesDay, oldDayIn } from "./figures";

const DEFAULT_TZ = "America/Los_Angeles";

/**
 * One way to write a moment, as a formatter for each zone. To build one costs far more than to use it, and a list asks
 * many times for each row, so each is built once and kept. Without a zone it follows the clock of this device, which can
 * change zone while the page is open, so that one is built each time. A name that is no zone throws, as it does in Intl.
 */
export function written(locale: string, options: Intl.DateTimeFormatOptions): (tz: string | undefined) => Intl.DateTimeFormat {
  const kept = new Map<string, Intl.DateTimeFormat>();
  return (tz) => {
    const known = tz === undefined ? undefined : kept.get(tz);
    if (known) return known;
    const made = new Intl.DateTimeFormat(locale, { ...options, timeZone: tz });
    if (tz !== undefined) kept.set(tz, made);
    return made;
  };
}

/** "2026-12-25", the day it is in that zone. */
export const isoDay = written("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
const timeOfDay = written("en-US", { hour: "numeric", minute: "2-digit" });
const zoneShort = written("en-US", { timeZoneName: "short" });
const shortDay = written("en-US", { weekday: "short", month: "short", day: "numeric" });
const shortDayYear = written("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const fieldParts = written("en-US", { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** What each zone name stands for: itself, or the default when it names no zone. */
const zones = new Map<string, string>();
function safeTz(tz?: string | null): string {
  const asked = tz || DEFAULT_TZ;
  let zone = zones.get(asked);
  if (zone === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: asked });
      zone = asked;
    } catch {
      zone = DEFAULT_TZ;
    }
    zones.set(asked, zone);
  }
  return zone;
}

/** "PST" at that moment. In summer it is "PDT". */
export function tzAbbr(tz?: string | null, at = new Date()): string {
  const part = zoneShort(safeTz(tz))
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}

function dayKey(d: Date, tz: string): string {
  return isoDay(tz).format(d);
}

/**
 * "Wed, Jan 6": the one way to write a day, for an ETA, a promised day and every other moment. `today` is the day it is
 * where the User is. The rule for the year: it stands behind the day only when the day is more than 180 days away, in
 * either direction. Nearer than that the weekday and the month can mean no other day, also across the turn of the year.
 */
export function dayText(ymd: string, today: string): string {
  const at = Date.parse(`${ymd}T00:00:00Z`);
  if (Number.isNaN(at)) return "";
  const far = Math.abs(at - Date.parse(`${today}T00:00:00Z`)) > 180 * 86400000;
  return (far ? shortDayYear : shortDay)("UTC").format(at);
}

/** "Today 4:30 PM", "Tomorrow 9:00 AM", "Thu, Nov 12, 9:00 AM". */
export function dateTime(iso: string | null | undefined, tz?: string | null, withZone = false): string {
  if (!iso) return "";
  const zone = safeTz(tz);
  const d = new Date(iso);
  const time = timeOfDay(zone).format(d);
  const today = dayKey(new Date(), zone);
  const tomorrow = dayKey(new Date(Date.now() + 86400000), zone);
  const yesterday = dayKey(new Date(Date.now() - 86400000), zone);
  const key = dayKey(d, zone);
  let day: string;
  if (key === today) day = "Today";
  else if (key === tomorrow) day = "Tomorrow";
  else if (key === yesterday) day = "Yesterday";
  else day = `${dayText(key, today)},`;
  return `${day} ${time}${withZone ? ` ${tzAbbr(zone, d)}` : ""}`;
}

/** "4:30 PM PST" */
export const clockWithZone = (iso: string, tz?: string | null): string => `${timeOfDay(safeTz(tz)).format(new Date(iso))} ${tzAbbr(tz, new Date(iso))}`;

export function dateOnly(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return "";
  const zone = safeTz(tz);
  const d = new Date(iso);
  const key = dayKey(d, zone);
  if (key === dayKey(new Date(), zone)) return "Today";
  if (key === dayKey(new Date(Date.now() - 86400000), zone)) return "Yesterday";
  return dayText(key, dayKey(new Date(), zone));
}

/** "Fri, Dec 25, 2026", with the year whatever the day: for what is read on another day, the copied note and the shared page. */
export function plainDate(ymd: string | null | undefined): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return shortDayYear("UTC").format(new Date(Date.UTC(y, m - 1, d)));
}

/** "Fri, Dec 25" for the day 2026-12-25, as seen from today. */
export function dayName(ymd: string): string {
  return dayText(ymd, dayKey(new Date(), DEFAULT_TZ));
}

/** What kind of day a promise or a request has, as the server tells it. Without a kind it is the day the work is due by. */
export interface DayKind {
  day_kind?: "by" | "before" | "for" | null;
  /** The time of the thing being arranged, "10 AM". */
  day_time?: string | null;
}

/**
 * A day in words: "Promised for Wed, Dec 30", "Promised before Sun, Dec 27". The day of a showing or a shoot is no
 * deadline, so it is "For Thu, Jan 7 at 10 AM" whoever promised it. `shown` is the day where a screen writes it another way.
 */
export function dayWords(what: "Promised" | "Needed" | "Due", day: string, { day_kind, day_time }: DayKind, shown = dayName(day)): string {
  if (day_kind === "for") return `For ${dayName(day)}${day_time ? ` at ${day_time}` : ""}`;
  if (day_kind === "before") return `${what} before ${shown}`;
  return `${{ Promised: "Promised for", Needed: "Needed by", Due: "Due" }[what]} ${shown}${day_time ? ` at ${day_time}` : ""}`;
}

/** The day line under a note: "Due Wed, Dec 30". With `moved` it says that this is the day now. `shown` is as in dayWords. */
export const noteDay = (note: DayKind & { follow_up_date: string | null }, moved = false, shown?: string): string =>
  !note.follow_up_date ? "" : moved ? `Now ${lower(dayWords("Due", note.follow_up_date, note, shown))}` : dayWords("Due", note.follow_up_date, note, shown);

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * When a request will be there, as the User reads it: the time the assistant gave, or else the day the User
 * promised their client, or named when they asked for the work in a note. Null when neither is known.
 * A time after that day or hour says both.
 * A day that was changed says "Now", because the title keeps the words it was opened with. One that was moved back does not.
 * A time that was given before the day changed is left out until the assistant gives one again.
 */
export function expected(t: { eta: string | null; eta_older?: boolean; promised?: string | null; day_met?: boolean; is_request?: boolean; description?: string; day_moved?: boolean } & DayKind, tz?: string | null): { text: string; late: boolean } | null {
  if (t.eta && !t.eta_older) {
    const missed = etaMisses({ ...t, eta: t.eta }, tz);
    return { text: `${isPast(t.eta) ? "Was expected" : "Expected"} ${inSentence(dateTime(t.eta, tz))}${missed ? `. ${missed}.` : ""}`, late: isPast(t.eta) || !!missed };
  }
  if (!t.promised || t.day_met) return null;
  const late = t.promised < dayKey(new Date(), safeTz(tz));
  // A day that has passed says so in words, like the time above.
  const words = dayWords(t.is_request ? "Needed" : "Promised", t.promised, late ? { day_kind: t.day_kind } : t);
  return { text: late ? `Was ${lower(words)}` : t.day_moved ?? dayMoved(t.description ?? "", t.promised) ? `Now ${lower(words)}` : words, late };
}

/**
 * The same line on an open request of hers. While it waits for her answer, a time or a day that has passed is not said to
 * her: the answer comes first then. A time that misses the promised day is, so that she can tell her client.
 */
export function expectedOpen(t: Parameters<typeof expected>[0] & { status: string }, tz?: string | null): ReturnType<typeof expected> {
  const due = expected(t, tz);
  return due?.late && t.status === "waiting" && !(t.eta && !t.eta_older && missesDay(t, t.eta, tz)) ? null : due;
}

/** "13:30" for "1:30 PM", "12:00" for "noon". Null for a bare "3", which may be either half of the day, and for midnight, which may be either end of it. */
export function hourOf(text: string | null | undefined): string | null {
  if (/^noon$/i.test(text ?? "")) return "12:00";
  const m = /^(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(text ?? "");
  return m ? `${String((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, "0")}:${m[2] ?? "00"}` : null;
}

/** The promised hour as a date and time field holds it, "2026-12-30T12:00". Null without a full hour. The time of a showing is no deadline, so it gives none. */
export function promisedAt(t: { promised?: string | null } & DayKind): string | null {
  const hour = (t.day_kind ?? "by") === "by" ? hourOf(t.day_time) : null;
  return t.promised && hour ? `${t.promised}T${hour}` : null;
}

/** Whether an ETA misses the promised day: it is on a later day, or on that day after its hour. "Before Sunday" is missed on Sunday already. The User's line and every screen of the VA go by this. */
export function missesDay(t: { promised?: string | null; day_met?: boolean } & DayKind, eta: string, tz?: string | null): boolean {
  if (!t.promised || t.day_met) return false;
  const at = toLocalInput(eta, safeTz(tz));
  const hour = promisedAt(t);
  return hour ? at > hour : t.day_kind === "before" ? at.slice(0, 10) >= t.promised : at.slice(0, 10) > t.promised;
}

/** "Promised for Mon, Dec 28" when the time the assistant gave misses that day. Null when it is in time. */
function etaMisses(t: { eta: string; promised?: string | null; day_met?: boolean; is_request?: boolean } & DayKind, tz?: string | null): string | null {
  if (!t.promised || !missesDay(t, t.eta, tz)) return null;
  const past = t.promised < dayKey(new Date(), safeTz(tz));
  const words = dayWords(t.is_request ? "Needed" : "Promised", t.promised, past ? { day_kind: t.day_kind } : t);
  return past ? `Was ${lower(words)}` : words;
}

/** On a request that a later conversation may have made unnecessary. */
export const MAYBE_DROPPED = "May no longer be needed";

/** Over the changes on a request, and on its card in a list. Null while the list cannot tell whether she promised it or asked for it. */
export function changedSinceWords(t: { status?: string; requested_via?: string | null; is_request?: boolean; promised?: string | null } & Pick<DayKind, "day_kind">): string | null {
  if (t.status === "suggested") return "Changed since this was suggested";
  // What a watch opened she neither asked for nor promised. The day of a showing or an appointment is no promise of this work.
  if (t.requested_via === "watch" || (!t.is_request && t.day_kind === "for")) return "Changed since this was opened";
  if (!t.is_request && (t.promised || t.requested_via === "auto")) return "Changed since you promised this";
  return t.is_request || t.requested_via !== undefined ? "Changed since you asked" : null;
}

/** For a list sorted by when the work is due: the given time, then the promised day, which lasts until it ends. "Before Sunday" ends where Sunday starts. */
export function dueOrder(t: { eta: string | null; eta_older?: boolean; promised?: string | null; day_met?: boolean } & Pick<DayKind, "day_kind">, tz?: string | null): string {
  return t.eta && !t.eta_older ? toLocalInput(t.eta, tz ?? DEFAULT_TZ) : t.promised && !t.day_met ? `${t.promised}T${t.day_kind === "before" ? "00" : "24"}` : "9999";
}

const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** How far apart two moments are, in one unit. From 24 hours on it counts calendar days in the given time zone. */
function span(from: number, to: number, tz?: string | null): { n: number; unit: "minute" | "hour" | "day" } {
  const [early, late] = from < to ? [from, to] : [to, from];
  const mins = Math.floor((late - early) / 60000);
  if (mins < 60) return { n: Math.max(1, mins), unit: "minute" };
  if (mins < 60 * 24) return { n: Math.floor(mins / 60), unit: "hour" };
  const zone = safeTz(tz);
  const day = (at: number) => Date.parse(dayKey(new Date(at), zone));
  return { n: Math.max(1, Math.round((day(late) - day(early)) / 86400000)), unit: "day" };
}

/** "40 minutes", "10 hours", "2 days": the time between two moments, in milliseconds. The one way to say a length of time. */
export function spanWords(from: number, to: number, timeZone?: string | null): string {
  const { n, unit } = span(from, to, timeZone);
  return some(n, unit);
}

/** "7 hours left", "Overdue by 1 day". Pass the time zone of the User the work is for. */
export function remaining(iso: string | null | undefined, timeZone?: string | null): { text: string; tone: "ok" | "soon" | "late" } | null {
  if (!iso) return null;
  const now = Date.now();
  const at = new Date(iso).getTime();
  const length = spanWords(now, at, timeZone);
  if (at < now) return { text: `Overdue by ${length}`, tone: "late" };
  return { text: `${length} left`, tone: at - now < 2 * 3600 * 1000 ? "soon" : "ok" };
}

/** "5 days ago". `short` gives "5d ago", for a narrow column only. */
export function ago(iso: string | null | undefined, options: { short?: boolean; timeZone?: string | null } = {}): string {
  if (!iso) return "";
  const now = Date.now();
  const at = new Date(iso).getTime();
  if (now - at < 60000) return "Just now";
  const { n, unit } = span(at, now, options.timeZone);
  if (unit === "day" && n >= 30) return dateOnly(iso, options.timeZone);
  return options.short ? `${n}${unit[0]} ago` : `${some(n, unit)} ago`;
}

/** The same as `ago`, the way it is said inside a sentence: "just now", "yesterday", "5 days ago". */
export function agoWords(iso: string | null | undefined, timeZone?: string | null): string {
  const text = ago(iso, { timeZone });
  return text === "1 day ago" ? "yesterday" : inSentence(text);
}

/** When the assistant is done with the notes, as it reads after "by": "9:00 AM today", "9:00 AM on Mon, Dec 28". */
export function byWhen(iso: string | null | undefined, tz?: string | null): string {
  if (!iso) return "9:00 AM the next business day";
  const when = dateTime(iso, tz);
  const near = when.match(/^(Today|Tomorrow|Yesterday) (.+)$/);
  if (near) return `${near[2]} ${near[1].toLowerCase()}`;
  const at = when.lastIndexOf(", ");
  return at < 0 ? when : `${when.slice(at + 2)} on ${when.slice(0, at)}`;
}

/** A day or a time that sits inside a sentence: "today", "yesterday at 3:00 PM", "just now". Dates stay as they are. */
export function inSentence(text: string): string {
  return text.replace(/^(Today|Tomorrow|Yesterday)\b( (?=\d))?/, (_, day: string, time?: string) => day.toLowerCase() + (time ? " at " : "")).replace(/^Just now\b/, "just now");
}

export function clock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function minutes(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function fileSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function taskNo(n: number): string {
  return `NQ-${n}`;
}

/** "310 555 0123" for a stored +13105550123. Anything else is shown as stored. */
export function phoneText(value: string): string {
  const m = value.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : value;
}

/** A sentence cut at its phone numbers. `tel` is what a phone dials. Only a number written as one counts, with something between its three groups. A bracket around the whole number is not part of it. */
export function phoneParts(text: string): { text: string; tel?: string }[] {
  const parts: { text: string; tel?: string }[] = [];
  let from = 0;
  for (const m of text.matchAll(/(?<![\d-])(?:\+?1[-. ]?)?(?:\(\d{3}\)|\d{3}\)?)[-. ]\d{3}[-. ]\d{4}(?![\d-])/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (m.index > from) parts.push({ text: text.slice(from, m.index) });
    parts.push({ text: m[0], tel: digits.length === 11 ? `+${digits}` : digits });
    from = m.index + m[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** A moment as a date and time field holds it, "2026-12-23T10:00". Now when there is none. On the clock of `tz`, or of this device when left out. */
export function toLocalInput(iso: string | null | undefined, tz?: string | null): string {
  const parts = fieldParts(tz ? safeTz(tz) : undefined).formatToParts(iso ? new Date(iso) : new Date());
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${of("year")}-${of("month")}-${of("day")}T${of("hour")}:${of("minute")}`;
}

/** The moment a date and time field names on the clock of `tz`, or of this device when left out. Null when it holds none. */
export function fromLocalInput(value: string, tz?: string | null): Date | null {
  const wall = Date.parse(`${value}Z`);
  if (Number.isNaN(wall)) return null;
  // The clock's distance from UTC depends on the moment itself, so the second look settles days when it changes.
  let at = wall;
  for (let i = 0; i < 2; i += 1) at = wall - (Date.parse(`${toLocalInput(new Date(at).toISOString(), tz)}Z`) - Math.floor(at / 60000) * 60000);
  return new Date(at);
}

export const SOURCE_LABEL: Record<string, string> = {
  recording: "Recording",
  transcript_upload: "Transcript",
  text_upload: "Text messages",
  crm: "Note",
  voice_memo: "Voice memo",
  note: "Note",
  email: "Email",
};

export const CHANNEL_LABEL: Record<string, string> = { in_app: "In app", text: "Text", email: "Email", call: "Call", watch: "Watch", auto: "Automatic" };

export type StateTone = "neutral" | "accent" | "ok" | "warn" | "bad";

/**
 * What the state of a ticket is called and the tone of its badge, for the person who reads it. `name` is the
 * first name of the other one: the User when the VA reads it, the assistant when the User does. noFile: finished work without a file.
 */
export function taskState(status: string, viewer: "va" | "user", name?: string | null, noFile?: boolean): { label: string; tone: StateTone } {
  const forVa = viewer === "va";
  switch (status) {
    case "suggested":
      return { label: "Suggested follow-up", tone: "neutral" };
    case "received":
      return { label: forVa ? "New" : name ? `Sent to ${name}` : "Sent", tone: "accent" };
    case "in_progress":
      return { label: "In progress", tone: "neutral" };
    case "waiting":
      return { label: forVa ? `Waiting on ${name || "User"}` : "Needs your answer", tone: "warn" };
    case "delivered":
      return { label: noFile ? "Finished" : "Delivered", tone: "ok" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
    case "dismissed":
      return { label: "Dismissed", tone: "neutral" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export const FEEDBACK_LABEL: Record<string, string> = {
  used_as_is: "Used as is",
  edited: "Edited it",
  not_used: "Not used",
  revision_requested: "Asked for changes",
};

const DEAL_LABEL: Record<string, string> = { buyer: "Buyer", seller: "Seller", both: "Buying and selling", neither: "", other: "" };

export function projectLine(p: { deal_type: string; area: string | null; budget: string | null }): string {
  return [DEAL_LABEL[p.deal_type] ?? p.deal_type, p.area, p.budget].filter(Boolean).join(", ")
}

/** How a User's correction starts on a ticket. The server writes it for the VA, by name. */
const CORRECTED = /^Corrected by [^\n:]{1,60}: /;
const YOU_CORRECTED = "You corrected this: ";
/** A day set or moved. The User and the assistant can both do that, so only the name in front says who did. */
const DAY_SAID = [" set the day to ", " changed the day from "];

/** A change as the User reads it: what the User said of a note is said to the User. */
export const changeForUser = (c: Pick<ChangedSince, "statement" | "not_true">): string => (c.not_true ? c.statement.replace(/^.*? said this/, "You said this") : c.statement);

/** The same text as the User reads it: "You corrected this: Dana's budget is $950,000." `me` is the User's name. What a VA did keeps the name of that VA. */
export function correctionForUser(text: string, me?: string | null): string {
  const first = me?.split(" ")[0];
  for (const said of DAY_SAID) if (first && text.startsWith(first + said)) return `You${text.slice(first.length)}`;
  return text.replace(CORRECTED, () => YOU_CORRECTED);
}

/** Puts the User's edit of that text back the way the ticket keeps it, where `was` is the ticket's own text. */
export function correctionForTicket(text: string, was: string): string {
  const start = CORRECTED.exec(was)?.[0];
  if (start && text.startsWith(YOU_CORRECTED)) return start + text.slice(YOU_CORRECTED.length);
  for (const said of DAY_SAID) {
    const by = was.split(said)[0];
    if (by !== was && /^[^\s:]{1,60}$/.test(by) && text.startsWith(`You${said}`)) return by + text.slice(3);
  }
  return text;
}

/** Only for the eye, "changed the day this is needed by from": where the request is about something with a day of its own, the moved day could be taken for that one. Everything that reads the line knows the stored words. */
export const dayNeededBy = (text: string, task: { only_needed?: boolean } | null | undefined): string => (task?.only_needed ? text.replace(/^([^\s:]{1,60} changed the day) from /, "$1 this is needed by from ") : text);

/** The first line of a ticket when something changed after it was opened: a correction, another day, a newer conversation. */
const CHANGE_LINES = [CORRECTED, /^[^\s:]{1,60} (?:changed the day from|set the day to) /, /^After ".+?": /];

/** A ticket's text in two: the line that says what changed, as the ticket keeps it, and the request itself. */
export function requestParts(text: string): { change: string | null; request: string } {
  const end = text.indexOf("\n");
  const first = end < 0 ? text : text.slice(0, end);
  if (!CHANGE_LINES.some((line) => line.test(first))) return { change: null, request: text };
  return { change: first.trim(), request: end < 0 ? "" : text.slice(end + 1).trim() };
}

/** Whether the first line of a request tells of its day: a changed day, or newer words of the User or a conversation that name it. */
function dayMoved(text: string, day: string): boolean {
  const { change } = requestParts(text);
  // Read from the day itself, a date without a year is that day.
  return !!change && (/^[^\s:]{1,60} (?:changed the day from|set the day to) /.test(change) || namesDay(change, day, day));
}

/** Where a promise still names the day it had before its day was moved. `change` is the first line of its request, which tells the day it was moved from. */
export function oldDay(note: Fact, change?: string | null, tz?: string | null): { start: number; end: number } | null {
  const due = note.follow_up_date;
  if (note.section !== "next_steps" || !due || !note.event_occurred_at) return null;
  const from = /^[^\s:]{1,60} changed the day from (.+?) to /.exec(change ?? "")?.[1];
  const was = (day: string) => day === note.corrected_from_day || (!!from && namesDay(from, day, day));
  return oldDayIn(note.statement, due, was, toLocalInput(note.event_occurred_at, tz).slice(0, 10), !!note.corrected_from && note.corrected_from !== note.statement);
}

/** The line of a thread about a day that was set or changed, without its hour. The hour stands beside the day, above the thread. */
export const withoutHour = (line: string): string => (/^[^\s:]{1,60} (?:changed the day from|set the day to) /.test(line) ? line.replace(/ at (?:noon|\d{1,2}(?::\d{2})? [AP]M)\.$/, ".") : line);

/** Whether a line of the history says again what already stands above it: the first line of the request, or a change listed under it. */
export function saidAbove(body: string, above: string[]): boolean {
  const line = withoutHour(body.trim());
  return above.includes(line) || (!!requestParts(line).change && above.some((said) => line.endsWith(`: ${said.trim()}`)));
}

/** What a correction is about, by the start of its line in a thread. A day moved on from the same day is the same one. */
const correctionOf = (body: string) => CORRECTED.exec(body)?.[0] ?? /^[^\s:]{1,60} changed the day from .+? to /.exec(body)?.[0];

/** A thread without the corrections that a newer one took the place of, so it never names a price or a day that is out of date. */
export function newestCorrections<T extends { sender_role: string; body: string }>(messages: T[]): T[] {
  const about = (m: T) => (m.sender_role === "system" ? correctionOf(m.body.trim()) : undefined);
  const last = new Map(messages.map((m) => [about(m), m]));
  return messages.filter((m) => !about(m) || last.get(about(m)) === m);
}

/** True once the given time has passed. Re-evaluated whenever the screen re-renders after a refresh. */
export function isPast(iso: string | null | undefined): boolean {
  return !!iso && new Date(iso).getTime() < Date.now();
}

/** "Follow up on Nov 20, or sooner after the HOA documents arrive" in plain words. */
export function followUpText(dateText: string | null, condition: string | null): string {
  const cond = (condition ?? "").replace(/^once:?\s*/i, "").trim();
  // "depends on the condo in Edmonds" does not go after "when". It is a sentence of its own.
  if (/^(depends|depending|waiting|needs)\b/i.test(cond)) {
    const own = cond[0].toUpperCase() + cond.slice(1);
    return dateText ? `Follow up on ${dateText}. ${own}` : own;
  }
  const when = cond ? (/^(when|after|if|once|before|as soon as)\b/i.test(cond) ? cond : `when ${cond}`) : "";
  if (dateText && when) return `Follow up on ${dateText}, or sooner ${when}`;
  if (dateText) return `Follow up on ${dateText}`;
  return when ? `Follow up ${when}` : "";
}

/**
 * The line about the day under a note, or nothing when the sentence names that day itself. A day that was `moved` and one
 * with a condition always have their line. `shown` writes a day another way, for a page that is read later.
 */
export function dayUnder(note: Fact, tz?: string | null, moved = false, shown: (ymd: string) => string = dayName): string {
  const day = note.follow_up_date;
  if (!day || note.follow_up_condition) return followUpText(day ? shown(day) : null, note.follow_up_condition);
  if (!moved && note.event_occurred_at && namesDay(note.statement, day, toLocalInput(note.event_occurred_at, tz).slice(0, 10))) return "";
  return moved || note.section === "next_steps" ? noteDay(note, moved, shown(day)) : followUpText(shown(day), null);
}

/**
 * The day a ticket is wanted by, the same on every screen of the VA: "Promised for today", "Needed before Sun, Dec 27". What the User
 * asked for is no promise to the client, and the day of a showing is no deadline: "For Thu, Jan 7 at 10 AM". While the ETA is
 * older than that day it says "Now", as the User reads it.
 */
export function wantedText(task: Pick<Task, "is_request" | "day_kind" | "day_time" | "eta_older">, day: string, past = false): string {
  if (task.eta_older && !past) return `Now ${lower(wantedText({ ...task, eta_older: false }, day))}`;
  if (task.day_kind === "for") return `${past ? "Was for" : "For"} ${day}${task.day_time ? ` at ${task.day_time}` : ""}`;
  if (task.day_kind === "before") return `${task.is_request ? "Needed" : "Promised"} before ${day}`;
  return `${task.is_request ? "Needed by" : "Promised for"} ${day}${task.day_time ? ` at ${task.day_time}` : ""}`;
}

/** "at 3:12 PM" for today, "yesterday at 3:12 PM", "Mon, Dec 28 at 3:12 PM". */
function atTime(iso: string, tz?: string | null): string {
  const time = timeOfDay(safeTz(tz)).format(new Date(iso));
  const day = dateOnly(iso, tz);
  return day === "Today" ? `at ${time}` : `${inSentence(day)} at ${time}`;
}

/** Under the last message, on either side: "Wade opened this at 3:17 PM." */
export const openedLine = (name: string, at: string, tz?: string | null): string => `${name} opened this ${atTime(at, tz)}.`;

/** What the VA reads about a notice to the User. Only what is certain: sent or opened, never told or read. */
export function noticeWords({ state, at, by, who, words }: Notice, first: string, tz?: string | null): string {
  if (state === "soon") return `${first} gets a notice in a minute or two.`;
  if (state === "due") return `${first} gets a notice soon.`;
  if (!at || state === "none") return `${first} will see this in Notique.${words ? " If it is urgent, send a text." : ""}`;
  // It leaves on the next morning, so the hour alone names one moment.
  if (state === "held") return `${first} gets a notice at ${timeOfDay(safeTz(tz)).format(new Date(at))} ${tzAbbr(tz, new Date(at))}.`;
  const when = atTime(at, tz);
  if (state === "opened") return openedLine(first, at, tz);
  if (state === "hand") return `${who ?? "A VA"} ${by === "email" ? "emailed" : "texted"} ${first} ${when}.`;
  return by === "email" ? `Emailed to ${first} ${when}.` : by === "text" ? `Texted to ${first} ${when}.` : `Notice sent to ${first} ${when}.`;
}
