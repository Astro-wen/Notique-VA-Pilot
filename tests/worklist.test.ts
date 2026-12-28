import assert from "node:assert/strict";
import { test } from "node:test";
import { zonedInstant } from "@/lib/server/mail/dates";
import { checkBy,
  DORMANT_DAYS,
  GROUP_CAP,
  QUIET_DAYS,
  SOON_DAYS,
  buildWorklist,
  byVerify,
  earlyWork,
  clientsInHand,
  datesInText,
  dayOf,
  dayReason,
  dayText,
  dueText,
  localDay,
  monthsBetween,
  noteDay,
  placeConversation,
  placeTicket,
  wrongOn,
  quietDays,
  placeCheckin,
  promisedDay,
  daysUp,
} from "@/lib/server/worklist";
import { afterPromise, byDue, etaWords, openDue } from "@/components/va/due";
import { laterThanPromised } from "@/components/va/promisedHour";
import { oneDay, writtenDates } from "@/lib/client/figures";
import { dueOrder, expected, remaining, toLocalInput } from "@/lib/client/format";
import { inOrder, standsAt } from "@/lib/ticketOrder";
import type { Task } from "@/lib/types";
import type { News } from "@/lib/server/news";
import type { ClientIn, ConversationIn, NoteIn, SenderIn, TicketIn, WorklistInput, WorkUser } from "@/lib/server/worklist";

const LA = "America/Los_Angeles";
const DENVER = "America/Denver";

const JARVIS: WorkUser = { id: "user-jarvis", name: "Jarvis Reed", timezone: LA };
const MORGAN: WorkUser = { id: "user-morgan", name: "Morgan Bailey", timezone: DENVER };

/** A wall clock time in December 2026 in Los Angeles. */
const la = (day: number, hour = 12, minute = 0) => zonedInstant(2026, 12, day, hour, minute, LA);
/** 1:40 PM on Wednesday, December 23, 2026 in Los Angeles. It is 2:40 PM in Denver. */
const NOW = la(23, 13, 40);
const TODAY = dayOf("2026-12-23") as number;

function ticket(over: Partial<TicketIn>): TicketIn {
  return { id: "t1", number: 1, project_id: "card-dana", agent_id: JARVIS.id, title: "Send Dana the Kirkland shortlist", status: "in_progress", eta: null, created_at: la(20).toISOString(), assigned_at: null, promised: null, ...over };
}

function conversation(over: Partial<ConversationIn>): ConversationIn {
  return { id: "e1", project_id: "card-dana", agent_id: JARVIS.id, title: "Call with Dana", status: "ready", due_at: la(24, 9).toISOString(), created_at: la(23, 8).toISOString(), ...over };
}

function note(over: Partial<NoteIn>): NoteIn {
  return { id: "n1", project_id: "card-dana", agent_id: JARVIS.id, section: "next_steps", statement: "Jarvis will call Dana after the inspection.", follow_up_date: null, said_at: la(10).toISOString(), tickets: [], ...over };
}

function client(over: Partial<ClientIn>): ClientIn {
  return { id: "card-dana", agent_id: JARVIS.id, client_name: "Dana Whitfield", created_at: la(1).toISOString(), archived_at: null, ...over };
}

function input(over: Partial<WorklistInput>): WorklistInput {
  return { users: [JARVIS, MORGAN], clients: [client({})], tickets: [], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [], ...over };
}

const group = (list: ReturnType<typeof buildWorklist>, key: string) => list.groups.find((g) => g.key === key)!;

/* ---------- Days and words ---------- */

test("localDay is the calendar day where the user is", () => {
  // 11:30 PM on December 23 in Los Angeles is already December 24 in Denver.
  const late = la(23, 23, 30);
  assert.equal(localDay(late, LA), TODAY);
  assert.equal(localDay(late, DENVER), TODAY + 1);
});

test("dayOf reads a stored date and refuses anything that is not one", () => {
  assert.equal((dayOf("2026-12-24") as number) - TODAY, 1);
  assert.equal(dayOf("2027-01-01"), TODAY + 9);
  assert.equal(dayOf("2026-02-30"), null);
  assert.equal(dayOf("soon"), null);
  assert.equal(dayOf(null), null);
});

test("dayText names the day, with the year only when it is far away", () => {
  assert.equal(dayText(TODAY - 1, TODAY), "Tue, Dec 22");
  assert.equal(dayText(dayOf("2027-01-04") as number, TODAY), "Mon, Jan 4");
  assert.equal(dayText(dayOf("2027-07-15") as number, TODAY), "Thu, Jul 15, 2027");
});

test("dueText says how late or how soon, in the user's own time", () => {
  assert.deepEqual(dueText(la(22, 17), NOW, LA), { reason: "Overdue by 20 hours", tone: "late", when: "Tue, Dec 22, 5:00 PM PST" });
  assert.deepEqual(dueText(la(23, 9), NOW, LA), { reason: "Overdue by 4 hours", tone: "late", when: "Today, 9:00 AM PST" });
  assert.deepEqual(dueText(la(23, 17), NOW, LA), { reason: "Due today", tone: "today", when: "5:00 PM PST" });
  assert.deepEqual(dueText(la(24, 9), NOW, LA), { reason: "Due tomorrow", tone: "plain", when: "Thu, Dec 24, 9:00 AM PST" });
  assert.deepEqual(dueText(la(28, 12), NOW, LA), { reason: "Due in 5 days", tone: "plain", when: "Mon, Dec 28, 12:00 PM PST" });
});

test("dueText judges today on the user's calendar, not the server's", () => {
  // 11:30 PM tonight in Los Angeles is still today there, and tomorrow for a user in Denver.
  const late = la(23, 23, 30);
  assert.equal(dueText(late, NOW, LA).reason, "Due today");
  assert.deepEqual(dueText(late, NOW, DENVER), { reason: "Due tomorrow", tone: "plain", when: "Thu, Dec 24, 12:30 AM MST" });
});

/** So many minutes after NOW. */
const inMin = (minutes: number) => new Date(NOW.getTime() + minutes * 60000);

test("R75: dueText says how long is left under two hours", () => {
  const soon = (reason: string, when: string) => ({ reason, tone: "today", when, soon: true });
  assert.deepEqual(dueText(inMin(50), NOW, LA), soon("50 minutes left", "2:30 PM PST"));
  assert.deepEqual(dueText(inMin(1), NOW, LA), soon("1 minute left", "1:41 PM PST"));
  // Under a minute it is still one minute, never none.
  assert.equal(dueText(new Date(NOW.getTime() + 1000), NOW, LA).reason, "1 minute left");
  assert.equal(dueText(inMin(59), NOW, LA).reason, "59 minutes left");
  assert.equal(dueText(inMin(60), NOW, LA).reason, "1 hour left");
  assert.deepEqual(dueText(new Date(inMin(120).getTime() - 1), NOW, LA), soon("1 hour left", "3:39 PM PST"));
  // Exactly two hours is not under two hours, and what has passed is late.
  assert.deepEqual(dueText(inMin(120), NOW, LA), { reason: "Due today", tone: "today", when: "3:40 PM PST" });
  assert.deepEqual(dueText(NOW, NOW, LA), { reason: "Overdue by 1 minute", tone: "late", when: "Today, 1:40 PM PST" });
  assert.deepEqual(dueText(inMin(-1), NOW, LA), { reason: "Overdue by 1 minute", tone: "late", when: "Today, 1:39 PM PST" });
});

test("R75: under two hours Today says what the Conversations page says, minute by minute", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (let s = 1; s <= 130 * 60; s += 7) {
    const at = new Date(NOW.getTime() + s * 1000);
    const [due, left] = [dueText(at, NOW, LA), remaining(at.toISOString(), LA)];
    assert.equal(!!due.soon, left?.tone === "soon", `${s} seconds`);
    assert.equal(due.reason, due.soon ? left?.text : "Due today", `${s} seconds`);
  }
});

test("R75: a time after midnight and under two hours away says how long is left, and stays among the days to come", () => {
  const late = la(23, 23, 40);
  const eta = la(24, 0, 30);
  assert.deepEqual(dueText(eta, late, LA), { reason: "50 minutes left", tone: "plain", when: "Thu, Dec 24, 12:30 AM PST", soon: true });
  const { group: where, rank, day, reason, when } = placeTicket(ticket({ eta: eta.toISOString() }), late, LA, "Jarvis")!;
  assert.deepEqual([where, rank, day, reason, when], ["dates", 0, TODAY + 1, "50 minutes left", "Thu, Dec 24, 12:30 AM PST"]);
});

test("R75: a ticket under two hours says so in its place, and one that waits or goes by a promised day has no mark", () => {
  const eta = inMin(50).toISOString();
  const place = (over: Partial<TicketIn>) => placeTicket(ticket({ eta, ...over }), NOW, LA, "Jarvis");
  const at = inMin(50).getTime();
  assert.deepEqual(place({}), { group: "tickets", rank: 1, at, reason: "50 minutes left", tone: "today", when: "2:30 PM PST", soon: true });
  assert.deepEqual(place({ promised: "2026-12-28" }), place({}));
  assert.deepEqual(place({ status: "waiting" }), { group: "tickets", rank: 3, at, reason: "50 minutes left, waiting on Jarvis", tone: "waiting", when: "2:30 PM PST" });
  // The day the User gave decides, and no hour of it is known. Nor does an ETA count that is older than the day.
  const byDay = place({ promised: "2026-12-22" });
  assert.deepEqual([byDay?.reason, byDay?.tone, byDay?.when, byDay?.soon], ["Overdue by 1 day", "late", "ETA today. Promised for yesterday.", undefined]);
  const before = place({ promised: "2026-12-23", day_kind: "before" });
  assert.deepEqual([before?.reason, before?.soon], ["Overdue by 1 day", undefined]);
  const older = place({ eta_older: true, promised: "2026-12-23" });
  assert.deepEqual([older?.reason, older?.soon], ["Due today", undefined]);
});

test("R75: work needed by an hour under two hours away says how long is left, as an ETA does", () => {
  const nine = ticket({ status: "received", promised: "2026-12-23", is_request: true, day_time: "9 AM" });
  const row = (over: Partial<TicketIn>, now: Date) => { const p = placeTicket({ ...nine, ...over }, now, LA, "Jarvis"); return [p?.group, p?.rank, p?.reason, p?.tone, p?.soon]; };
  assert.deepEqual(row({}, la(23, 8, 30)), ["tickets", 1, "30 minutes left", "today", true]);
  assert.deepEqual(row({}, la(23, 7, 1)), ["tickets", 1, "1 hour left", "today", true]);
  assert.deepEqual(row({}, la(23, 8, 59)), ["tickets", 1, "1 minute left", "today", true]);
  // Exactly two hours is not near yet, as with an ETA. From the hour on it is late and has no mark.
  assert.deepEqual(row({}, la(23, 7)), ["tickets", 1, "Due today", "today", undefined]);
  assert.deepEqual(row({}, la(23, 9)).slice(0, 2).concat(row({}, la(23, 9)).slice(3)), ["tickets", 0, "late", undefined]);
  assert.match(String(row({}, la(23, 9))[2]), /^Overdue by /);
  // The words are the ones an ETA at that hour would get, minute by minute.
  for (let m = 1; m <= 125; m += 4) {
    const now = new Date(la(23, 9).getTime() - m * 60000);
    assert.equal(row({}, now)[2], dueText(la(23, 9), now, LA).reason, `${m} minutes before`);
  }
  // Waiting on the User: the words, in grey, and no mark.
  assert.deepEqual(row({ status: "waiting" }, la(23, 8, 30)), ["tickets", 3, "30 minutes left, waiting on Jarvis", "waiting", undefined]);
  // A day without an hour, and the hour of a showing, give no deadline within the day.
  assert.deepEqual(row({ day_time: null }, la(23, 8, 30)).slice(2), ["Due today", "today", undefined]);
  assert.deepEqual(row({ day_kind: "for", day_time: "9 AM", is_request: false }, la(23, 8, 30)).slice(2), ["Due today", "today", undefined]);
  assert.deepEqual(row({ day_kind: "before", day_time: null, promised: "2026-12-24" }, la(23, 23, 30)).slice(2), ["Due today", "today", undefined]);
  // An ETA after that hour does not make it in time: the row goes by the hour, and that day keeps the colour it has.
  assert.deepEqual(row({ status: "in_progress", eta: la(23, 17).toISOString() }, la(23, 8, 30)), ["tickets", 1, "30 minutes left", "late", true]);
  // An ETA before that hour is what the row goes by.
  assert.deepEqual(row({ status: "in_progress", eta: la(23, 8, 45).toISOString() }, la(23, 8, 30)), ["tickets", 1, "15 minutes left", "today", true]);
  // Past midnight for the User: it keeps its place and says how long is left.
  const night = row({ promised: "2026-12-24", day_time: "12:30 AM" }, la(23, 23, 45));
  assert.deepEqual(night, ["eta", -2, "45 minutes left", "plain", true]);
  assert.deepEqual(row({ promised: "2026-12-24", day_time: "12:30 AM" }, la(23, 22, 29)), ["eta", -2, "Due tomorrow", "plain", undefined]);
  // Waiting, with an ETA after the hour: the words, the tone such a row always had, and no mark.
  assert.deepEqual(row({ status: "waiting", eta: la(23, 17).toISOString() }, la(23, 8, 30)), ["tickets", 3, "30 minutes left, waiting on Jarvis", "late", undefined]);
  // The hour is the User's: 9 AM in Denver is an hour earlier.
  assert.deepEqual([placeTicket(nine, la(23, 7, 30), DENVER, "Morgan")?.reason, placeTicket(nine, la(23, 7, 30), DENVER, "Morgan")?.soon], ["30 minutes left", true]);
  // The words and the mark reach the row of the list, and for an admin nothing that is only near stands under Late.
  const list = (admin: boolean) => buildWorklist({ users: [JARVIS], clients: [], tickets: [nine], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [], admin, ...(admin ? { assistants: new Map() } : {}) }, la(23, 8, 30));
  const rows = (admin: boolean) => list(admin).groups.flatMap((g) => g.items.filter((i) => i.kind === "ticket").map((i) => [g.key, i.reason, i.tone, i.soon]));
  assert.deepEqual(rows(false), [["tickets", "30 minutes left", "today", true]]);
  assert.deepEqual(rows(true), [["tickets", "30 minutes left", "today", true]]);
  assert.equal(wrongOn(list(true)), wrongOn(buildWorklist({ users: [JARVIS], clients: [], tickets: [nine], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [], admin: true, assistants: new Map() }, la(23, 6, 30))));
});

test("R75: a conversation under two hours says so on Today, and the day it has to be verified by reads as before", () => {
  const e = conversation({ due_at: inMin(50).toISOString() });
  assert.deepEqual(placeConversation(e, NOW, LA), { group: "conversations", rank: -1, at: inMin(50).getTime(), reason: "50 minutes left", tone: "today", when: "2:30 PM PST", soon: true });
  assert.deepEqual(checkBy(e, NOW, LA), { text: "Verify by 2:30 PM PST", reason: null, tone: "today" });
  assert.deepEqual(checkBy({ due_at: la(24, 0, 30).toISOString() }, la(23, 23, 40), LA), { text: "Verify by Thu, Dec 24, 12:30 AM PST", reason: null, tone: "plain" });
});

test("R75: the mark reaches the row, and nothing under two hours is late for an admin", () => {
  const work = { tickets: [ticket({ id: "soon", eta: inMin(50).toISOString() }), ticket({ id: "evening", eta: la(23, 17).toISOString() })], conversations: [conversation({ due_at: inMin(50).toISOString() })] };
  const list = buildWorklist(input(work), NOW);
  assert.deepEqual(["tickets", "conversations"].map((key) => group(list, key).items.map((i) => [i.reason, i.tone, i.soon])), [[["50 minutes left", "today", true], ["Due today", "today", undefined]], [["50 minutes left", "today", true]]]);
  const admins = buildWorklist(input({ ...work, admin: true, assistants: new Map([[JARVIS.id, "Tess"], [MORGAN.id, "Tess"]]) }), NOW);
  assert.deepEqual([group(admins, "late").total, wrongOn(admins)], [0, 0]);
});

test("dayReason counts whole days", () => {
  assert.deepEqual(dayReason(TODAY, TODAY), { reason: "Today", tone: "today" });
  assert.deepEqual(dayReason(TODAY + 1, TODAY), { reason: "Tomorrow", tone: "plain" });
  assert.deepEqual(dayReason(TODAY + 4, TODAY), { reason: "In 4 days", tone: "plain" });
});

/* ---------- Dates written in words ---------- */

const SAID = { year: 2026, month: 12, day: 9 };
const days = (text: string, said = SAID) => datesInText(text, said).map((d) => new Date(d * 86400000).toISOString().slice(0, 10));

test("datesInText reads a month and a day, with or without the year", () => {
  assert.deepEqual(days("Identify replacement property by January 15, 2027. Close by May 30, 2027."), ["2027-01-15", "2027-05-30"]);
  assert.deepEqual(days("Photos Monday, January 11. On the market Thursday, January 14."), ["2027-01-11", "2027-01-14"]);
  assert.deepEqual(days("The inspection is on Dec 28."), ["2026-12-28"]);
  assert.deepEqual(days("Offers are due Dec. 30th at noon."), ["2026-12-30"]);
  assert.deepEqual(days("Closing on Sept 3 2027"), ["2027-09-03"]);
});

test("datesInText takes the first such day on or after the day the words were said", () => {
  assert.deepEqual(days("Lease ends December 9."), ["2026-12-09"]);
  assert.deepEqual(days("Her lease ends March 31 and she must give notice by March 11."), ["2027-03-31", "2027-03-11"]);
});

test("datesInText drops a day that would be most of a year away, because it had already passed", () => {
  assert.deepEqual(days("The offer was accepted on December 1."), []);
  assert.deepEqual(days("They listed on November 20."), []);
});

test("datesInText reads nothing vaguer than a month and a day", () => {
  assert.deepEqual(days("Have the three buildings picked by the end of December."), []);
  assert.deepEqual(days("Under contract by late January, unpacked by the middle of March."), []);
  assert.deepEqual(days("Follow up next Friday."), []);
  assert.deepEqual(days("The lease runs through December 2027."), []);
  assert.deepEqual(days("She may 3 times a week work from home."), []);
  assert.deepEqual(days("Close by February 30."), []);
  assert.deepEqual(days("Budget is March 1500000."), []);
});

/* ---------- Tickets ---------- */

test("a ticket past its ETA is overdue and comes first", () => {
  const placed = placeTicket(ticket({ eta: la(22, 17).toISOString() }), NOW, LA, "Jarvis");
  assert.deepEqual(placed, { group: "tickets", rank: 0, at: la(22, 17).getTime(), reason: "Overdue by 20 hours", tone: "late", when: "Tue, Dec 22, 5:00 PM PST" });
});

test("late tickets run from the most days to the fewest, whether the day was promised or set", () => {
  const list = buildWorklist(
    input({
      tickets: [
        ticket({ id: "hours", eta: la(22, 17).toISOString() }),
        ticket({ id: "promised-1", status: "received", promised: "2026-12-22" }),
        ticket({ id: "eta-3", eta: la(20, 17).toISOString() }),
        ticket({ id: "promised-3", status: "received", promised: "2026-12-20" }),
        ticket({ id: "eta-2", eta: la(21, 20).toISOString() }),
      ],
    }),
    NOW,
  );
  assert.deepEqual(group(list, "tickets").items.map((i) => [i.key, i.reason]), [
    // A promise that was missed is late by the whole of its day.
    ["ticket:promised-3", "Overdue by 3 days"],
    ["ticket:eta-3", "Overdue by 3 days"],
    // 42 hours: yesterday's yesterday on the calendar.
    ["ticket:eta-2", "Overdue by 2 days"],
    ["ticket:promised-1", "Overdue by 1 day"],
    ["ticket:hours", "Overdue by 20 hours"],
  ]);
});

test("only a promise to the client that still stands gives a promised day", () => {
  const from = { section: "next_steps", verdict: "pending", follow_up_date: "2026-12-28" };
  assert.equal(promisedDay(from), "2026-12-28");
  assert.equal(promisedDay({ ...from, verdict: "declined" }), null);
  assert.equal(promisedDay({ ...from, section: "questions" }), null);
  assert.equal(promisedDay(null), null);
});

test("a check-in is listed until it is done on the user's today", () => {
  assert.deepEqual(placeCheckin(4, la(21, 9), NOW, LA), { group: "checkins", rank: 0, at: -4, reason: "4 things to ask", tone: "plain", when: "Last check-in Mon, Dec 21" });
  assert.deepEqual([placeCheckin(1, la(22, 9), NOW, LA)?.reason, placeCheckin(1, la(22, 9), NOW, LA)?.when], ["1 thing to ask", "Last check-in yesterday"]);
  assert.equal(placeCheckin(1, null, NOW, LA)?.when, null);
  assert.equal(placeCheckin(0, null, NOW, LA), null);
  assert.equal(placeCheckin(4, la(23, 8), NOW, LA), null);
  // Done at 11:30 PM on December 22 in Los Angeles, which was already today in Denver.
  assert.equal(placeCheckin(4, la(22, 23, 30), NOW, DENVER), null);

  const list = buildWorklist(input({ checkins: [{ user_id: JARVIS.id, count: 2, last_at: null }, { user_id: MORGAN.id, count: 5, last_at: null }] }), NOW);
  assert.deepEqual(group(list, "checkins").items.map((i) => [i.key, i.kind, i.title, i.client, i.open]), [
    [`checkin:${MORGAN.id}`, "checkin", "Morgan Bailey", null, { to: "checkin" }],
    [`checkin:${JARVIS.id}`, "checkin", "Jarvis Reed", null, { to: "checkin" }],
  ]);
});

test("a ticket with an ETA later today is due today", () => {
  const placed = placeTicket(ticket({ eta: la(23, 17).toISOString() }), NOW, LA, "Jarvis");
  assert.equal(placed?.group, "tickets");
  assert.equal(placed?.rank, 1);
  assert.equal(placed?.reason, "Due today");
  assert.equal(placed?.when, "5:00 PM PST");
});

test("a ticket due in the next days is coming up, and a later one is not on the list", () => {
  const soon = placeTicket(ticket({ eta: la(28, 12).toISOString() }), NOW, LA, "Jarvis");
  assert.equal(soon?.group, "dates");
  assert.equal(soon?.reason, "Due in 5 days");
  assert.equal(placeTicket(ticket({ eta: la(23 + SOON_DAYS, 12).toISOString() }), NOW, LA, "Jarvis")?.group, "dates");
  assert.equal(placeTicket(ticket({ eta: la(23 + SOON_DAYS + 1, 12).toISOString() }), NOW, LA, "Jarvis"), null);
});

test("a promised day is judged on the user's calendar", () => {
  // At 11:30 PM on December 23 in Los Angeles it is already December 24 in Denver.
  const late = la(23, 23, 30);
  const promised = ticket({ status: "received", promised: "2026-12-23" });
  assert.equal(placeTicket(promised, late, LA, "Jarvis")?.reason, "Due today");
  assert.equal(placeTicket({ ...promised, agent_id: MORGAN.id }, late, DENVER, "Morgan")?.reason, "Overdue by 1 day");
});

test("whether an ETA is today depends on where the user is", () => {
  const eta = la(23, 23, 30).toISOString();
  assert.equal(placeTicket(ticket({ eta }), NOW, LA, "Jarvis")?.group, "tickets");
  assert.equal(placeTicket(ticket({ eta, agent_id: MORGAN.id }), NOW, DENVER, "Morgan")?.group, "dates");
});

test("a ticket without an ETA is listed, and the promised day stands in for the ETA", () => {
  const late = placeTicket(ticket({ status: "received", promised: "2026-12-21" }), NOW, LA, "Jarvis");
  assert.deepEqual({ group: late?.group, rank: late?.rank, reason: late?.reason, tone: late?.tone, when: late?.when }, { group: "tickets", rank: 0, reason: "Overdue by 2 days", tone: "late", when: "Promised for Mon, Dec 21" });
  // Once missed it is late by the whole day, in the user's time zone.
  assert.equal(late?.at, la(21, 0).getTime());

  const yesterday = placeTicket(ticket({ status: "received", promised: "2026-12-22" }), NOW, LA, "Jarvis");
  assert.deepEqual({ rank: yesterday?.rank, reason: yesterday?.reason, when: yesterday?.when }, { rank: 0, reason: "Overdue by 1 day", when: "Promised for Tue, Dec 22" });

  const today = placeTicket(ticket({ status: "received", promised: "2026-12-23" }), NOW, LA, "Jarvis");
  assert.deepEqual({ rank: today?.rank, reason: today?.reason, tone: today?.tone, when: today?.when }, { rank: 1, reason: "Due today", tone: "today", when: "Promised for today" });
  // Until then it runs to the end of its day.
  assert.equal(today?.at, la(23, 23, 59).getTime());

  const ahead = placeTicket(ticket({ status: "received", promised: "2026-12-29" }), NOW, LA, "Jarvis");
  assert.deepEqual({ group: ahead?.group, reason: ahead?.reason, tone: ahead?.tone, when: ahead?.when }, { group: "eta", reason: "Due in 6 days", tone: "plain", when: "Promised for Tue, Dec 29" });
  assert.equal(placeTicket(ticket({ status: "received", promised: "2026-12-24" }), NOW, LA, "Jarvis")?.reason, "Due tomorrow");
  // However far.
  const far = placeTicket(ticket({ status: "received", promised: "2027-01-08" }), NOW, LA, "Jarvis");
  assert.deepEqual([far?.group, far?.reason, far?.when], ["eta", "Due in 16 days", "Promised for Fri, Jan 8"]);
  // One with an ETA that far is not on the list.
  assert.equal(placeTicket(ticket({ status: "received", eta: la(38).toISOString(), promised: "2027-01-08" }), NOW, LA, "Jarvis"), null);

  const plain = placeTicket(ticket({ status: "received" }), NOW, LA, "Jarvis");
  assert.deepEqual({ group: plain?.group, reason: plain?.reason, tone: plain?.tone, when: plain?.when }, { group: "eta", reason: "Since Sun, Dec 20", tone: "plain", when: null });

  // A suggestion the user sent on two days later was opened when it was sent, not when it was suggested.
  const sent = placeTicket(ticket({ status: "received", assigned_at: la(22, 9).toISOString() }), NOW, LA, "Jarvis");
  assert.deepEqual({ at: sent?.at, reason: sent?.reason }, { at: la(22, 9).getTime(), reason: "Since yesterday" });
  // Of a request somebody sent, that it was sent. "Opened" is what a VA does.
  for (const how of ["in_app", "several", "text", "email", "call"]) assert.equal(placeTicket(ticket({ status: "received", requested_via: how }), NOW, LA, "Jarvis")?.reason, "Sent Sun, Dec 20");
  for (const how of ["auto", "watch"]) assert.equal(placeTicket(ticket({ status: "received", requested_via: how }), NOW, LA, "Jarvis")?.reason, "Since Sun, Dec 20");
});

test("a ticket due before the next working day stands with the tickets due, after what is due today", () => {
  // Thursday, December 24. Friday is Christmas Day, so the next working day is Monday, December 28.
  const thursday = la(24, 13);
  const place = (over: Partial<TicketIn>, now = thursday) => placeTicket(ticket(over), now, LA, "Jarvis");
  const where = (over: Partial<TicketIn>, now = thursday) => [place(over, now)?.group, place(over, now)?.rank];
  assert.deepEqual([place({ eta: la(25, 12).toISOString() })?.reason, place({ eta: la(25, 12).toISOString() })?.when], ["Due tomorrow", "Fri, Dec 25, 12:00 PM PST"]);
  for (const over of [{ eta: la(25, 12).toISOString() }, { eta: la(31, 12).toISOString(), promised: "2026-12-28", day_kind: "before" as const }, { eta: la(30, 12).toISOString(), promised: "2026-12-26" }]) assert.deepEqual(where(over), ["tickets", 2]);
  assert.deepEqual(where({ eta: la(28, 12).toISOString() }), ["dates", 0]);
  // Without an ETA it needs one, however near its day is.
  for (const promised of ["2026-12-25", "2026-12-27", "2026-12-28"]) assert.deepEqual(where({ promised }), ["eta", -2]);
  // One that waits on the User is after the ones the VA can work on.
  assert.deepEqual(where({ status: "waiting", eta: la(26, 12).toISOString() }), ["tickets", 3]);
  // On a plain Wednesday tomorrow is a working day.
  assert.deepEqual(where({ eta: la(24, 12).toISOString() }, NOW), ["dates", 0]);
  const list = buildWorklist(input({ tickets: [ticket({ id: "waits", status: "waiting", eta: la(24, 15).toISOString() }), ticket({ id: "friday", promised: "2026-12-25" }), ticket({ id: "today", promised: "2026-12-24" }), ticket({ id: "none" })] }), thursday);
  assert.deepEqual(["tickets", "eta"].map((key) => group(list, key).items.map((i) => i.key)), [["ticket:today", "ticket:waits"], ["ticket:friday", "ticket:none"]]);
});

test("work the user asked for is needed by its day, and only a promise is promised for it", () => {
  const when = (promised: string, over: Partial<TicketIn> = {}) => placeTicket(ticket({ status: "received", promised, is_request: true, ...over }), NOW, LA, "Jarvis")?.when;
  assert.deepEqual(["2026-12-21", "2026-12-23", "2026-12-29"].map((day) => when(day)), ["Needed by Mon, Dec 21", "Needed by today", "Needed by Tue, Dec 29"]);
  assert.equal(when("2026-12-23", { status: "waiting" }), "Needed by today");
  assert.equal(when("2026-12-23", { is_request: false }), "Promised for today");
  // DATES-8 A: the day of a showing is not the day the work is due, and "before Sunday" is not Sunday.
  const showing = { day_kind: "for", day_time: "10 AM", is_request: false } as const;
  assert.deepEqual(["2026-12-21", "2026-12-23", "2026-12-29"].map((day) => when(day, showing)), ["Was for Mon, Dec 21 at 10 AM PST", "For today at 10 AM PST", "For Tue, Dec 29 at 10 AM PST"]);
  assert.deepEqual([when("2026-12-27", { day_kind: "before", is_request: false }), when("2026-12-27", { day_kind: "before" })], ["Promised before Sun, Dec 27", "Needed before Sun, Dec 27"]);
  // An ETA after it: the row names the day it misses.
  assert.equal(when("2026-12-24", { ...showing, eta: la(28, 12).toISOString() }), "ETA Mon, Dec 28. For Thu, Dec 24 at 10 AM PST.");
});

test("a ticket waiting on the user is listed only once its ETA is today or past, after the others", () => {
  const stuck = placeTicket(ticket({ status: "waiting", eta: la(15, 17).toISOString() }), NOW, LA, "Jarvis");
  assert.deepEqual({ group: stuck?.group, rank: stuck?.rank, reason: stuck?.reason, tone: stuck?.tone }, { group: "tickets", rank: 3, reason: "Overdue by 8 days, waiting on Jarvis", tone: "waiting" });
  assert.equal(placeTicket(ticket({ status: "waiting", eta: la(23, 17).toISOString() }), NOW, LA, "Jarvis")?.reason, "Due today, waiting on Jarvis");
  // Without an ETA it stays on the list, behind the ones the VA can work on.
  const without = [ticket({ status: "waiting" }), ticket({ status: "waiting", promised: "2027-01-19" })].map((t) => placeTicket(t, NOW, LA, "Jarvis"));
  assert.deepEqual(without.map((x) => [x?.group, x?.rank, x?.reason, x?.tone]), [["eta", 1, "Since Sun, Dec 20, waiting on Jarvis", "waiting"], ["eta", -2, "Due in 27 days, waiting on Jarvis", "waiting"]]);
  const promised = placeTicket(ticket({ status: "waiting", promised: "2026-12-20" }), NOW, LA, "Jarvis");
  assert.deepEqual([promised?.group, promised?.rank, promised?.reason, promised?.tone], ["tickets", 3, "Overdue by 3 days, waiting on Jarvis", "waiting"]);
  const ahead = placeTicket(ticket({ status: "waiting", eta: la(26, 17).toISOString() }), NOW, LA, "Jarvis");
  assert.deepEqual({ group: ahead?.group, reason: ahead?.reason, tone: ahead?.tone }, { group: "dates", reason: "Due in 3 days, waiting on Jarvis", tone: "waiting" });
});

test("a ticket that is not open is never listed", () => {
  for (const status of ["suggested", "delivered", "cancelled", "dismissed"]) {
    assert.equal(placeTicket(ticket({ status, eta: la(22, 17).toISOString() }), NOW, LA, "Jarvis"), null);
  }
});

/* ---------- Conversations ---------- */

test("a conversation to verify is listed by its due time, overdue first", () => {
  const late = placeConversation(conversation({ status: "in_review", due_at: la(21, 9).toISOString() }), NOW, LA);
  assert.deepEqual(late, { group: "conversations", rank: -1, at: la(21, 9).getTime(), reason: "Overdue by 2 days", tone: "late", when: "Mon, Dec 21, 9:00 AM PST" });
  const next = placeConversation(conversation({}), NOW, LA);
  assert.deepEqual({ rank: next?.rank, reason: next?.reason, when: next?.when }, { rank: 0, reason: "Due tomorrow", when: "Thu, Dec 24, 9:00 AM PST" });
  assert.deepEqual(placeConversation(conversation({ due_at: null }), NOW, LA), { group: "conversations", rank: 1, at: la(23, 8).getTime(), reason: "Ready to verify", tone: "plain", when: null });
});

test("a conversation that could not be prepared has a group of its own", () => {
  const failed = placeConversation(conversation({ status: "failed", created_at: la(21, 10).toISOString() }), NOW, LA);
  assert.deepEqual(failed, { group: "failed", rank: 0, at: la(21, 10).getTime(), reason: "Could not be prepared", tone: "plain", when: "Added Mon, Dec 21" });
});

test("an escalated conversation is in the last group and says who it waits on", () => {
  assert.deepEqual(placeConversation(conversation({ status: "escalated", created_at: la(22, 10).toISOString() }), NOW, LA), { group: "escalated", rank: 0, at: la(22, 10).getTime(), reason: "Waiting on your admin", tone: "waiting", when: "Added yesterday" });
});

test("a conversation that is being prepared or submitted is left out", () => {
  for (const status of ["processing", "extracting", "submitted"]) assert.equal(placeConversation(conversation({ status }), NOW, LA), null);
});

/* ---------- Notes ---------- */

test("a note comes up from today to seven days ahead", () => {
  assert.equal(noteDay(note({ follow_up_date: "2026-12-23" }), NOW, LA), TODAY);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-26" }), NOW, LA), TODAY + 3);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-30" }), NOW, LA), TODAY + SOON_DAYS);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-31" }), NOW, LA), null);
});

test("a note whose day has passed is not coming up", () => {
  assert.equal(noteDay(note({ follow_up_date: "2026-12-22" }), NOW, LA), null);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-14" }), NOW, LA), null);
});

test("today is the user's today", () => {
  // At 11:30 PM in Los Angeles it is already December 24 in Denver, so December 23 has passed there.
  const late = la(23, 23, 30);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-23" }), late, LA), TODAY);
  assert.equal(noteDay(note({ follow_up_date: "2026-12-23", agent_id: MORGAN.id }), late, DENVER), null);
});

test("a note with an open ticket is left to the ticket, and a delivered one is done", () => {
  for (const status of ["received", "in_progress", "waiting", "delivered"]) assert.equal(noteDay(note({ follow_up_date: "2026-12-26", tickets: [status] }), NOW, LA), null);
  for (const status of ["suggested", "cancelled", "dismissed"]) assert.equal(noteDay(note({ follow_up_date: "2026-12-26", tickets: [status] }), NOW, LA), TODAY + 3);
});

test("a timeline note has no follow-up date, so the day is read from its words", () => {
  const timeline = (statement: string) => note({ section: "timeline", statement, said_at: la(9).toISOString() });
  assert.equal(noteDay(timeline("The inspection response is due December 28."), NOW, LA), TODAY + 5);
  // Three days in one note: which one it is about is not for us to guess.
  assert.equal(noteDay(timeline("Earnest money was due December 18. The appraisal is December 29 and closing is January 29."), NOW, LA), null);
  assert.equal(noteDay(timeline("Identify replacement property by January 15, 2027."), NOW, LA), null);
  assert.equal(noteDay(timeline("Have the three buildings picked by the end of December."), NOW, LA), null);
});

test("words that name more than one day give none", () => {
  const day = (statement: string) => noteDay(note({ section: "timeline", follow_up_date: null, statement }), NOW, LA);
  for (const statement of [
    "The closing moved from December 28 to January 15.",
    "Owen's lease ends January 31, not December 31.",
    "The inspection is December 28 or 29.",
    "Closing moved from 12/28 to December 30.",
  ]) assert.equal(day(statement), null, statement);
  for (const statement of ["Closing is December 28 at 2 PM.", "The offer expires December 28. December 28 is firm."]) assert.notEqual(day(statement), null, statement);
});

test("ubs-1: a note that names two days, one and the other, comes up for the nearest that is not over", () => {
  const on = (statement: string, day: Date, over: Partial<NoteIn> = {}) => noteDay(note({ section: "timeline", statement, said_at: la(23).toISOString(), ...over }), day, LA);
  const jan = (day: number) => zonedInstant(2027, 1, day, 10, 0, LA);
  const [FIFTH, SEVENTH] = [dayOf("2027-01-05"), dayOf("2027-01-07")];
  const both = "Photos are set for Tuesday, January 5 at 10 AM, and the listing goes live Thursday, January 7.";
  assert.deepEqual([on(both, la(23)), on(both, la(30)), on(both, jan(5)), on(both, jan(6)), on(both, jan(7)), on(both, jan(8))], [null, FIFTH, FIFTH, SEVENTH, SEVENTH, null]);
  // In whatever order they stand, and typed by a VA too.
  assert.equal(on("The listing goes live January 7, and photos are January 5 at 10 a.m.", jan(4)), FIFTH);
  assert.equal(on(both, jan(6), { typed: true }), SEVENTH);
  assert.equal(on("The appraisal is Tuesday, January 5, 2027, and the closing is Thursday, January 7, 2027.", jan(6)), SEVENTH);
  assert.equal(on("The appraisal is Jan. 5, 10 AM, and the closing is Jan. 7.", jan(4)), FIFTH);
  for (const statement of [
    "The closing was January 5 and is January 7 now.",
    "The closing is January 5 and the seller wants January 7 instead.",
    "The inspection is January 5 or January 7, and Ruth will pick.",
    "They are away January 5 to January 7, and Ruth has the key.",
    "Showings run between January 5 and January 7.",
    "The inspection was pushed, and January 5 and January 7 are both open.",
    "They could close January 5 and could sign January 7.",
    "The photos are January 5 and January 7 is not possible.",
    "The painters come the week of January 5 and photos are January 7.",
    "Photos are January 5 and 6, and the listing goes live January 7.",
    "Photos are January 5, and the open house is January 7 and 8, from 1 PM.",
    "Photos are January 5, staging is January 6, and the listing goes live January 7.",
    "The photos are January 5. Ruth lists the home on January 7.",
    "The seller agreed on December 14 and the closing is January 5.",
  ]) assert.equal(on(statement, jan(4)), null, statement);
});

test("rf3-1: a note that says a thing moved from one day to another, or is on one instead of another, comes up under the new day", () => {
  const on = (statement: string, over: Partial<NoteIn> = {}) => noteDay(note({ section: "timeline", statement, said_at: la(23).toISOString(), ...over }), la(26), LA);
  const [NEW_YEAR, SECOND] = [dayOf("2026-12-31"), dayOf("2027-01-02")];
  for (const statement of [
    "The closing moved from December 29 to December 31.",
    "The home inspection at 31 Alder Lane was moved from Tuesday, December 29 at 10 AM to Thursday, December 31 at 2 PM.",
    "The closing was pushed back from 10 AM on Tuesday, December 29, to 2 PM on Thursday, December 31.",
    "The photos were rescheduled from December 29 to December 31 because Dale cannot make Tuesday, December 29.",
    "Ruth changed the inspection from December 29, 2026 to December 31, 2026.",
    "The home inspection is on Thursday, December 31 at 2 PM instead of Tuesday, December 29.",
    "The offer deadline was pushed out from Tuesday, December 29 to Thursday, December 31 at 5 PM PST.",
    "The home inspection moved from December 29 to December 31 at 2 PM, and Dale will bring the report.",
  ]) for (const section of ["timeline", "decisions"]) assert.equal(on(statement, { section }), NEW_YEAR, statement);
  assert.equal(on("the closing moved from december 29 to january 2", { typed: true }), SECOND);
  // The day it left never counts, also when the new one is too far ahead.
  assert.equal(on("The closing moved from December 29 to January 15."), null);
  // Only wanted, in doubt, taken back, a stretch of days, or more than two days.
  for (const statement of [
    "The closing may be moved from December 29 to December 31.",
    "The closing has not moved from December 29 to December 31.",
    "Dale asked for the closing on December 31 instead of December 29.",
    "Should the closing be on December 31 instead of December 29?",
    "The closing moved from December 29 to December 31, then back to December 29.",
    "The closing moved from December 29 to December 31 and was cancelled.",
    "The closing moved from December 29 to December 31, and the photos stay on December 29.",
    "The closing moved from December 29 to December 31, and the photos are December 30.",
    "The closing moved from December 29 to December 31 or January 1.",
    "The closing moved from December 29 to the week of December 31.",
    "Connie moved out, and the painters work from December 29 to December 31.",
    "Connie moved from Dallas on December 29 to look at homes on December 31.",
    "The closing is December 31 instead of December 29.",
    // Only due, wanted or on paper, and what is said behind it may take it back.
    "The lender recommends that the closing be moved from December 29 to December 31.",
    "The closing must be moved from December 29 to December 31.",
    "Ruth will get the closing moved from December 29 to December 31.",
    "The buyer's agent made a request to have the closing moved from December 29 to December 31.",
    "The seller's counter moved the closing from December 29 to December 31.",
    "The contract has the closing on December 31 instead of December 29, which is an error.",
    "The closing moved from December 29 to December 31 and is on hold.",
    "The closing moved from December 29 to December 31, and later to Monday.",
    "The closing moved from December 29 to December 31, and Dale will move it once more.",
    "The closing that moved from December 29 to December 31 is off.",
  ]) assert.equal(on(statement), null, statement);
});

test("rf3-1: an appointment whose day moved gives way only to a note about the same thing on the new day", () => {
  const moved = note({ id: "meets", section: "next_steps", statement: "Warren will meet Dale for the home inspection on Tuesday, December 29 at 10 AM.", as_now: "Warren will meet Dale for the home inspection on Thursday, December 31 at 2 PM.", follow_up_date: "2026-12-29", said_at: la(23).toISOString() });
  const other = (statement: string, over: Partial<NoteIn> = {}) => note({ id: "other", section: "timeline", statement, said_at: la(23).toISOString(), ...over });
  const up = (...notes: NoteIn[]) => [...daysUp([moved, ...notes], la(26), () => LA)].map(([id, day]) => `${id} ${day - dayOf("2026-12-31")!}`).sort();
  assert.deepEqual(up(), ["meets 0"]);
  assert.deepEqual(up(other("The home inspection is no longer on December 29. Dale comes December 31.")), ["meets 0"]);
  assert.deepEqual(up(other("The home inspection moved from Tuesday, December 29 to Thursday, December 31 at 2 PM.")), ["other 0"]);
  // The same thing of another client, and another thing of this one on that day, say nothing of the appointment.
  assert.deepEqual(up(other("The home inspection is on Thursday, December 31.", { project_id: "card-other" })), ["meets 0", "other 0"]);
  assert.deepEqual(up(other("The photo session is on Thursday, December 31 at 9 AM.")), ["meets 0", "other 0"]);
  // Nobody has settled the new day.
  assert.deepEqual(up(other("The home inspection may be moved from Tuesday, December 29 to Thursday, December 31 at 2 PM.")), []);
  assert.deepEqual(up(other("The photos may be moved from Tuesday, December 29 to Thursday, December 31.")), ["meets 0"]);
  // Why it moved, what else is said and a question about it put the day in no doubt.
  const days = "from Tuesday, December 29 to Thursday, December 31 at 2 PM";
  for (const statement of [`The home inspection was postponed ${days} because Dale asked for it.`, `The home inspection moved ${days}, as Dale wanted.`, `The home inspection moved ${days}, and Dale should bring the keys.`, `Dale asked for a new day, and the home inspection moved ${days}.`, `At the seller's request the home inspection at 12 May Street moved ${days}.`, `The home inspection moved ${days} because Dale is back on Thursday, and Ruth will ask if the seller can come.`]) assert.deepEqual(up(other(statement)), ["meets 0"], statement);
  assert.deepEqual(up(other("Does the home inspection on Thursday, December 31 need a radon test?", { section: "questions" })), ["meets 0"]);
  assert.deepEqual(up(other("Connie wants to be moved out by Thursday, December 31.", { section: "needs" })), ["meets 0"]);
  // Only recommended, asked or taken back, it does.
  for (const statement of [`The lender recommends that the home inspection be moved ${days}.`, `Does the home inspection move ${days}?`, `The home inspection moved ${days}, then back to December 29.`, `If Dale agrees, the home inspection moves ${days}.`]) assert.deepEqual(up(other(statement)), [], statement);
  // Too far ahead for the list, it is on it under no day.
  assert.deepEqual([...daysUp([{ ...moved, as_now: moved.as_now!.replace("Thursday, December 31", "Friday, January 15") }], la(26), () => LA)], []);
});

test("U33: words are read for the homes, the decisions and the money too, and never for who somebody is, why they move or a question", () => {
  const day = (section: string, statement: string) => noteDay(note({ section, statement }), NOW, LA);
  assert.equal(day("properties", "The inspection at 118 Fern St is Tuesday, December 29 at 10 AM."), TODAY + 6);
  assert.equal(day("properties", "The seller moved the inspection from Tuesday to Wednesday, December 30 at 2 PM."), TODAY + 7);
  assert.equal(day("decisions", "They will decide by December 28."), TODAY + 5);
  assert.equal(day("budget", "The approval letter runs out December 28."), TODAY + 5);
  assert.equal(day("people", "Ida: Greta's sister, visiting on Saturday, December 26."), null);
  assert.equal(day("questions", "Which Wednesday does Nora mean by next Wednesday, said on Wednesday, December 23?"), null);
  assert.equal(day("motivation", "Their second child is due December 28."), null);
  assert.equal(day("risks", "The December 28 finish may slip."), null);
  assert.equal(day("needs", "Olive hopes to move by December 28."), null);
});

test("U33: a stretch of days, a day that is off and a day something already happened are not coming up", () => {
  const day = (statement: string, section = "properties") => noteDay(note({ section, statement }), NOW, LA);
  for (const statement of [
    "No showings the weekend of Saturday, December 26 while Ida visits.",
    "The painters come the week of December 28.",
    "The showing on Saturday, December 26 is cancelled.",
    "The photos move off Monday, December 28 because Dale has eye surgery.",
    "The inspection is Monday, December 28 or Tuesday.",
    "They can see it around December 28.",
    "The roof was replaced December 28.",
    "They bought it on December 28, nine years ago.",
    "Vacant since December 28.",
    "The furnace was put in on December 28, 2017.",
  ]) assert.equal(day(statement), null, statement);
  assert.equal(day("The closing is the week of December 28.", "timeline"), null);
  for (const statement of ["The roof will be replaced December 28.", "The appraisal was moved to December 28.", "The roofer starts December 28, takes three days, and costs $14,200."]) assert.equal(day(statement), TODAY + 5, statement);
});

/* ---------- Quiet clients ---------- */

test("a client is quiet from fourteen days without anything, and dropped after sixty", () => {
  assert.equal(quietDays(la(23 - (QUIET_DAYS - 1)), NOW, LA), null);
  assert.equal(quietDays(la(23 - QUIET_DAYS), NOW, LA), QUIET_DAYS);
  assert.equal(quietDays(la(1), NOW, LA), 22);
  assert.equal(quietDays(new Date(NOW.getTime() - DORMANT_DAYS * 86400000), NOW, LA), DORMANT_DAYS);
  assert.equal(quietDays(new Date(NOW.getTime() - (DORMANT_DAYS + 1) * 86400000), NOW, LA), null);
});

test("a client with something in hand is not quiet", () => {
  const tzOf = () => LA;
  const none = { tickets: [], conversations: [], notes: [], watched: [] };
  assert.deepEqual([...clientsInHand(none, NOW, tzOf)], []);
  assert.deepEqual([...clientsInHand({ ...none, watched: ["card-dana"] }, NOW, tzOf)], ["card-dana"]);
  assert.deepEqual([...clientsInHand({ ...none, tickets: [ticket({ status: "waiting" })] }, NOW, tzOf)], ["card-dana"]);
  assert.deepEqual([...clientsInHand({ ...none, tickets: [ticket({ status: "delivered" })] }, NOW, tzOf)], []);
  for (const status of ["processing", "ready", "in_review", "failed", "escalated"]) assert.deepEqual([...clientsInHand({ ...none, conversations: [conversation({ status })] }, NOW, tzOf)], ["card-dana"]);
  assert.deepEqual([...clientsInHand({ ...none, conversations: [conversation({ status: "submitted" })] }, NOW, tzOf)], []);
  // A follow-up that is still ahead means the silence is planned.
  assert.deepEqual([...clientsInHand({ ...none, notes: [note({ follow_up_date: "2027-01-20" })] }, NOW, tzOf)], ["card-dana"]);
  assert.deepEqual([...clientsInHand({ ...none, notes: [note({ follow_up_date: "2026-12-20" })] }, NOW, tzOf)], []);
  assert.deepEqual([...clientsInHand({ ...none, notes: [note({ follow_up_date: "2027-01-20", tickets: ["delivered"] })] }, NOW, tzOf)], []);
});

/* ---------- The whole list ---------- */

test("the groups come in the order the VA works them, even when empty", () => {
  const list = buildWorklist(input({ clients: [] }), NOW);
  assert.deepEqual(list.groups.map((g) => g.key), ["messages", "tickets", "conversations", "eta", "failed", "checkins", "dates", "quiet", "senders", "escalated"]);
  // Nobody but an admin can go on with an escalated conversation.
  const admins = buildWorklist(input({ admin: true, conversations: [conversation({ status: "escalated" })] }), NOW);
  assert.deepEqual([admins.groups[0].key, admins.groups[0].items[0].reason, admins.groups.length], ["escalated", "Waiting on you", 13]);
  assert.ok(list.groups.every((g) => g.items.length === 0 && g.total === 0));
});

test("tickets are ordered: late, due today, then waiting on the user, and the ones without a day are on their own", () => {
  const list = buildWorklist(
    input({
      tickets: [
        ticket({ id: "waiting", status: "waiting", eta: la(15, 17).toISOString() }),
        ticket({ id: "new", status: "received", created_at: la(22).toISOString() }),
        ticket({ id: "older", status: "received", created_at: la(16).toISOString() }),
        ticket({ id: "today", eta: la(23, 15).toISOString() }),
        ticket({ id: "promised-today", status: "received", promised: "2026-12-23" }),
        ticket({ id: "overdue", eta: la(22, 17).toISOString() }),
        ticket({ id: "promised-late", status: "received", promised: "2026-12-21" }),
        ticket({ id: "next-week", eta: la(28, 12).toISOString() }),
        ticket({ id: "far", eta: zonedInstant(2027, 2, 1, 12, 0, LA).toISOString() }),
        ticket({ id: "done", status: "delivered", eta: la(20, 12).toISOString() }),
      ],
    }),
    NOW,
  );
  assert.deepEqual(group(list, "tickets").items.map((i) => i.key), ["ticket:promised-late", "ticket:overdue", "ticket:today", "ticket:promised-today", "ticket:waiting"]);
  assert.deepEqual(group(list, "eta").items.map((i) => i.key), ["ticket:older", "ticket:new"]);
  assert.deepEqual(group(list, "dates").items.map((i) => i.key), ["ticket:next-week"]);
});

test("a row says whose it is, what it is, why now and where it leads", () => {
  const list = buildWorklist(input({ tickets: [ticket({ eta: la(22, 17).toISOString() })] }), NOW);
  assert.deepEqual(group(list, "tickets").items[0], {
    key: "ticket:t1",
    kind: "ticket",
    user_id: JARVIS.id,
    user_name: "Jarvis Reed",
    client: "Dana Whitfield",
    title: "Send Dana the Kirkland shortlist",
    maybe_dropped: null,
    new_message: null,
    mark: null,
    reason: "Overdue by 20 hours",
    tone: "late",
    when: "Tue, Dec 22, 5:00 PM PST",
    open: { to: "ticket", project_id: "card-dana", task_id: "t1" },
  });
});

test("each row is judged in the time zone of its own user", () => {
  const renee = client({ id: "card-renee", agent_id: MORGAN.id, client_name: "Renee Castillo" });
  // 11:30 PM tonight in Los Angeles, which is 12:30 AM tomorrow in Denver.
  const eta = la(23, 23, 30).toISOString();
  const list = buildWorklist(input({ clients: [client({}), renee], tickets: [ticket({ id: "jarvis", eta }), ticket({ id: "morgan", eta, agent_id: MORGAN.id, project_id: "card-renee" })] }), NOW);
  assert.deepEqual(group(list, "tickets").items.map((i) => [i.key, i.when]), [["ticket:jarvis", "11:30 PM PST"]]);
  assert.deepEqual(group(list, "dates").items.map((i) => [i.key, i.user_name, i.client, i.when]), [["ticket:morgan", "Morgan Bailey", "Renee Castillo", "Thu, Dec 24, 12:30 AM MST"]]);
});

test("conversations to verify open the conversation, and one that could not be prepared opens the queue", () => {
  const list = buildWorklist(
    input({
      conversations: [
        conversation({ id: "failed", status: "failed" }),
        conversation({ id: "tomorrow" }),
        conversation({ id: "late", status: "in_review", due_at: la(21, 9).toISOString() }),
        conversation({ id: "preparing", status: "processing" }),
        conversation({ id: "escalated", status: "escalated" }),
      ],
    }),
    NOW,
  );
  assert.deepEqual(group(list, "conversations").items.map((i) => [i.key, i.open]), [
    ["conversation:late", { to: "conversation", event_id: "late" }],
    ["conversation:tomorrow", { to: "conversation", event_id: "tomorrow" }],
  ]);
  // What cannot be verified now is not counted with what can.
  assert.equal(group(list, "conversations").total, 2);
  assert.deepEqual(group(list, "failed").items.map((i) => [i.key, i.open]), [["conversation:failed", { to: "queue" }]]);
  assert.deepEqual(group(list, "escalated").items.map((i) => [i.key, i.open]), [["conversation:escalated", { to: "conversation", event_id: "escalated" }]]);
});

test("coming up mixes tickets and notes by day, and a note opens the client", () => {
  const list = buildWorklist(
    input({
      tickets: [ticket({ id: "t-28", eta: la(28, 12).toISOString() })],
      notes: [
        note({ id: "n-26", follow_up_date: "2026-12-26" }),
        note({ id: "n-28", section: "timeline", statement: "The inspection response is due December 28.", said_at: la(9).toISOString() }),
        note({ id: "n-past", follow_up_date: "2026-12-20" }),
        note({ id: "n-ticketed", follow_up_date: "2026-12-27", tickets: ["in_progress"] }),
      ],
    }),
    NOW,
  );
  const dates = group(list, "dates");
  assert.deepEqual(dates.items.map((i) => [i.key, i.reason, i.when]), [
    ["note:n-26", "In 3 days", "Sat, Dec 26"],
    ["note:n-28", "In 5 days", "Mon, Dec 28"],
    ["ticket:t-28", "Due in 5 days", "Mon, Dec 28, 12:00 PM PST"],
  ]);
  assert.deepEqual(dates.items[0].open, { to: "client", project_id: "card-dana" });
  assert.equal(dates.items[0].title, "Jarvis will call Dana after the inspection.");
});

test("a client with nothing for two weeks has gone quiet, the longest silence first", () => {
  const cards = [
    client({ id: "card-quiet", client_name: "Quiet Client", created_at: la(1).toISOString() }),
    client({ id: "card-quieter", client_name: "Quieter Client", created_at: zonedInstant(2026, 10, 1, 12, 0, LA).toISOString() }),
    client({ id: "card-recent", client_name: "Recent Client", created_at: la(1).toISOString() }),
    client({ id: "card-new", client_name: "New Client", created_at: la(15).toISOString() }),
    client({ id: "card-dormant", client_name: "Dormant Client", created_at: zonedInstant(2026, 6, 1, 12, 0, LA).toISOString() }),
    client({ id: "card-archived", client_name: "Archived Client", archived_at: la(20).toISOString() }),
    client({ id: "card-watched", client_name: "Watched Client" }),
    client({ id: "card-ticket", client_name: "Client With A Ticket" }),
    client({ id: "card-planned", client_name: "Client With A Plan" }),
    client({ id: "card-unverified", client_name: "Client With A Conversation" }),
  ];
  const list = buildWorklist(
    input({
      clients: cards,
      lastActivity: new Map([
        ["card-quieter", zonedInstant(2026, 11, 20, 12, 0, LA).getTime()],
        ["card-recent", la(18).getTime()],
      ]),
      watched: ["card-watched"],
      tickets: [ticket({ id: "far", project_id: "card-ticket", eta: zonedInstant(2027, 2, 1, 12, 0, LA).toISOString() })],
      notes: [note({ project_id: "card-planned", follow_up_date: "2027-01-20" })],
      conversations: [conversation({ project_id: "card-unverified", status: "escalated" })],
    }),
    NOW,
  );
  const quiet = group(list, "quiet");
  assert.deepEqual(quiet.items.map((i) => [i.title, i.reason, i.when]), [
    ["Quieter Client", "Quiet for 33 days", "Since Fri, Nov 20"],
    ["Quiet Client", "Quiet for 22 days", "Since Tue, Dec 1"],
  ]);
  assert.deepEqual(quiet.items[0].open, { to: "client", project_id: "card-quieter", tab: "tickets" });
  assert.equal(quiet.items[0].client, "Quieter Client");
});

test("no client is called quiet when the recent activity could not be read in full", () => {
  const list = buildWorklist(input({ clients: [client({ created_at: la(1).toISOString() })], activityComplete: false }), NOW);
  assert.equal(group(list, "quiet").total, 0);
});

test("senders that need a client are listed newest first and open the data sources", () => {
  const senders: SenderIn[] = [
    { agent_id: JARVIS.id, email: "evan.mercer@mercer-home.example", name: "Evan Mercer", message_count: 3, last_sent_at: la(21, 16, 20).toISOString() },
    { agent_id: JARVIS.id, email: "victor@hancapital.example", name: "Victor Han", message_count: 1, last_sent_at: la(23, 7, 50).toISOString() },
    { agent_id: JARVIS.id, email: "unknown@fernmail.example", name: null, message_count: null, last_sent_at: null },
    { agent_id: JARVIS.id, email: null, name: null, message_count: 0, last_sent_at: null },
    { agent_id: "someone-else", email: "stranger@fernmail.example", name: "Stranger", message_count: 1, last_sent_at: la(23, 9).toISOString() },
  ];
  const rows = group(buildWorklist(input({ senders }), NOW), "senders").items;
  assert.deepEqual(rows.map((i) => [i.title, i.reason, i.when]), [
    ["Victor Han, victor@hancapital.example", "1 email waiting", "Latest today, 7:50 AM PST"],
    ["Evan Mercer, evan.mercer@mercer-home.example", "3 emails waiting", "Latest Mon, Dec 21, 4:20 PM PST"],
    ["unknown@fernmail.example", "1 email waiting", null],
  ]);
  assert.deepEqual(rows[0].open, { to: "sources" });
  assert.equal(rows[0].client, null);
  assert.equal(rows[0].user_name, "Jarvis Reed");
});

test("a group is cut at the cap and still says how many there are", () => {
  const many = Array.from({ length: GROUP_CAP + 12 }, (_, i) => ticket({ id: `t${String(i).padStart(2, "0")}`, status: "received", created_at: new Date(la(1).getTime() + i * 60000).toISOString() }));
  const tickets = group(buildWorklist(input({ tickets: many }), NOW), "eta");
  assert.equal(tickets.items.length, GROUP_CAP);
  assert.equal(tickets.total, GROUP_CAP + 12);
  // The oldest come first, so the cut leaves out the newest.
  assert.equal(tickets.items[0].key, "ticket:t00");
});

test("what a User did on her own stands among the new messages, the newest first, and opens where it is", () => {
  const message = { at: la(23, 10).toISOString(), count: 1, text: "Three is enough." };
  const did = (kind: "answer" | "cancelled" | "file", hour: number, text: string, about: string | null = null) => ({ kind, id: kind, agent_id: JARVIS.id, project_id: "card-dana", at: la(23, hour).toISOString(), text, about });
  const list = buildWorklist(input({ tickets: [ticket({ new_message: message })], news: [did("answer", 12, "Only the metal one.", "Does the shed stay?"), did("cancelled", 11, "Book the stager"), did("file", 9, "roof.pdf"), { ...did("file", 8, "sign.jpg", "Order the sign"), id: "sign", task_id: "t9" }] }), NOW);
  assert.deepEqual(group(list, "messages").items.map((i) => [i.key, i.title, i.about ?? null, i.client, i.when, i.open]), [
    ["answer:answer", "Only the metal one.", "Does the shed stay?", "Dana Whitfield", "Today, 12:00 PM PST", { to: "client", project_id: "card-dana", note: "answer" }],
    ["cancelled:cancelled", "Jarvis cancelled: Book the stager", null, "Dana Whitfield", "Today, 11:00 AM PST", { to: "ticket", project_id: "card-dana", task_id: "cancelled" }],
    ["message:t1", "Send Dana the Kirkland shortlist", null, "Dana Whitfield", "Today, 10:00 AM PST", { to: "ticket", project_id: "card-dana", task_id: "t1" }],
    ["file:file", "New file from Jarvis: roof.pdf", null, "Dana Whitfield", "Today, 9:00 AM PST", { to: "client", project_id: "card-dana", tab: "documents" }],
    ["file:sign", "New file from Jarvis: sign.jpg", "Order the sign", "Dana Whitfield", "Today, 8:00 AM PST", { to: "ticket", project_id: "card-dana", task_id: "t9" }],
  ]);
});

test("rows of a user the VA does not serve are left out", () => {
  const list = buildWorklist(input({ users: [MORGAN], tickets: [ticket({ eta: la(22, 17).toISOString() })], conversations: [conversation({})], notes: [note({ follow_up_date: "2026-12-26" })] }), NOW);
  assert.ok(list.groups.every((g) => g.total === 0));
});

test("monthsBetween names every month a stretch of days touches", () => {
  assert.deepEqual(monthsBetween(TODAY, TODAY + SOON_DAYS), ["dec"]);
  assert.deepEqual(monthsBetween(dayOf("2026-12-28") as number, dayOf("2027-01-04") as number), ["dec", "jan"]);
});

/* ---------- Work due before the check, and lists that are cut short ---------- */

test("work due before the check brings its conversation forward, and the row says so", () => {
  const on = (e: ConversationIn, days: [string, "promise" | "request"][], now = NOW) => earlyWork(e, days.map(([day, what]) => ({ day, what })), now, LA);
  const late = conversation({ id: "gil", due_at: la(28, 9).toISOString() });
  const gil = { ...late, early: on(late, [["2026-12-29", "promise"], ["2026-12-23", "request"]]) };
  assert.deepEqual(gil.early, { day: "2026-12-23", what: "request", text: "Has a request for today" });
  assert.deepEqual(placeConversation(gil, NOW, LA), { group: "conversations", rank: 0, at: la(23, 0).getTime(), reason: "Has a request for today", tone: "today", when: "Verify today" });
  assert.equal(on(late, [["2026-12-24", "promise"]])?.text, "Has a promise for tomorrow");
  assert.equal(on(late, [["2026-12-26", "promise"]])?.text, "Has a promise for Sat, Dec 26");
  // On the day of the check or later, the check comes first anyway. A day from before the upload is an old story.
  for (const day of ["2026-12-28", "2027-01-04", "2026-12-22"]) assert.equal(on(late, [[day, "promise"]]), null);
  // The day has gone by and nobody has opened it.
  const missed = placeConversation({ ...late, early: on(late, [["2026-12-23", "request"]], la(24, 8)) }, la(24, 8), LA);
  assert.deepEqual([missed?.reason, missed?.tone], ["Has a request for yesterday", "late"]);
  // Days are the User's own: late in the evening in Phoenix it is still the 24th.
  assert.equal(earlyWork(late, [{ day: "2026-12-24", what: "request" }], new Date("2026-12-25T05:30:00Z"), "America/Phoenix")?.text, "Has a request for today");

  const others = [conversation({ id: "tomorrow" }), conversation({ id: "overdue", due_at: la(22, 9).toISOString() }), gil, conversation({ id: "undated", due_at: null })];
  assert.deepEqual([...others].sort(byVerify(LA, NOW)).map((e) => e.id), ["overdue", "gil", "tomorrow", "undated"]);
  assert.deepEqual(group(buildWorklist(input({ conversations: others }), NOW), "conversations").items.map((i) => i.key.split(":")[1]), ["overdue", "gil", "tomorrow", "undated"]);
  // One whose check is overdue says that.
  assert.equal(placeConversation({ ...late, due_at: la(23, 9).toISOString(), early: { day: "2026-12-22", what: "promise", text: "" } }, NOW, LA)?.tone, "late");
});

test("va12s-3: a promise due before the day of the check counts for the day before it", () => {
  // The check is on Monday, December 28.
  const e = conversation({ due_at: la(28, 9).toISOString() });
  const on = (day: string, before = true, now = NOW, over = {}) => earlyWork({ ...e, ...over }, [{ day, what: "promise", ...(before ? { before: true as const } : {}) }], now, LA);
  assert.deepEqual(on("2026-12-28", true, la(26, 9)), { day: "2026-12-27", what: "promise", text: "Has a promise for tomorrow" });
  const placed = placeConversation({ ...e, early: on("2026-12-28", true, la(26, 9)) }, la(26, 9), LA);
  assert.deepEqual([placed?.when, placed?.reason], ["Verify by Sun, Dec 27", "Has a promise for tomorrow"]);
  // For Monday itself, and before Tuesday, the check comes first.
  assert.equal(on("2026-12-28", false), null);
  assert.equal(on("2026-12-29"), null);
  // Added on the very day: it is not late from the start.
  assert.equal(on("2026-12-23")?.day, "2026-12-23");
  // The nearest one counts, whichever way it was said.
  assert.equal(earlyWork(e, [{ day: "2026-12-26", what: "request" }, { day: "2026-12-26", what: "promise", before: true }], NOW, LA)?.text, "Has a promise for Fri, Dec 25");
});

test("a conversation has one day to be verified by, with the reason when work inside it decides", () => {
  const by = (due_at: string | null, day?: string, now = NOW) => {
    const e = conversation({ due_at });
    const got = checkBy({ ...e, early: day ? earlyWork(e, [{ day, what: "promise" }], now, LA) : null }, now, LA);
    return got && [got.text, got.reason, got.tone];
  };
  const monday = la(28, 9).toISOString();
  assert.deepEqual(by(monday, "2026-12-23"), ["Verify today", "Has a promise for today", "today"]);
  assert.deepEqual(by(monday, "2026-12-26"), ["Verify by Sat, Dec 26", "Has a promise for Sat, Dec 26", "plain"]);
  assert.deepEqual(by(monday, "2026-12-23", la(24, 8)), ["Verify by Wed, Dec 23", "Has a promise for yesterday", "late"]);
  assert.deepEqual(by(monday, "2026-12-30"), ["Verify by Mon, Dec 28, 9:00 AM PST", null, "plain"]);
  assert.deepEqual(by(la(23, 17).toISOString()), ["Verify by 5:00 PM PST", null, "today"]);
  // A check that is late already says so itself.
  assert.deepEqual(by(la(23, 9).toISOString(), "2026-12-23"), ["Verify by today, 9:00 AM PST", null, "late"]);
  assert.deepEqual(by(null, "2026-12-26")?.[0], "Verify by Sat, Dec 26");
  assert.equal(by(null), null);
});

test("an ETA after the promised day says so on Today", () => {
  const row = (eta: Date, promised: string, over: Partial<TicketIn> = {}) => {
    const t = placeTicket(ticket({ eta: eta.toISOString(), promised, ...over }), NOW, LA, "Jarvis");
    return t && [t.group, t.reason, t.when, t.tone];
  };
  assert.deepEqual(row(la(28, 12), "2026-12-23"), ["tickets", "Due today", "ETA Mon, Dec 28. Promised for today.", "late"]);
  assert.deepEqual(row(la(28, 12), "2026-12-26", { is_request: true }), ["dates", "Due in 3 days", "ETA Mon, Dec 28. Needed by Sat, Dec 26.", "late"]);
  assert.deepEqual(row(la(23, 15), "2026-12-22"), ["tickets", "Overdue by 1 day", "ETA today. Promised for yesterday.", "late"]);
  assert.deepEqual(row(la(28, 12), "2026-12-23", { status: "waiting" }), ["tickets", "Due today, waiting on Jarvis", "ETA Mon, Dec 28. Promised for today.", "late"]);
  assert.deepEqual(row(la(28, 12), "2026-12-21", { status: "waiting" }), ["tickets", "Overdue by 2 days, waiting on Jarvis", "ETA Mon, Dec 28. Promised for Mon, Dec 21.", "waiting"]);
  // Two weeks away it would not be listed, but the promise is for tomorrow.
  const far = zonedInstant(2027, 1, 6, 12, 0, LA);
  assert.deepEqual(row(far, "2026-12-24")?.slice(1, 3), ["Due tomorrow", "ETA Wed, Jan 6. Promised for Thu, Dec 24."]);
  assert.equal(row(far, "2027-01-05"), null);
  // The day alone does not say what is wrong when only the hour is missed, or when "before" is.
  const noon = { day_time: "noon" };
  assert.deepEqual(row(la(30, 17), "2026-12-30", noon), ["dates", "Due in 7 days", "ETA Wed, Dec 30, 5:00 PM PST. Promised for Wed, Dec 30 at noon PST.", "late"]);
  assert.deepEqual(row(la(30, 12), "2026-12-30", { day_kind: "before" }), ["dates", "Due in 6 days", "ETA Wed, Dec 30, 12:00 PM PST. Promised before Wed, Dec 30.", "late"]);
  // Since round 29 the hour counts here too, as the whole day does above: it has passed.
  assert.deepEqual(row(la(23, 17), "2026-12-23", noon), ["tickets", "Overdue by 1 hour", "ETA today, 5:00 PM PST. Promised for today at noon PST.", "late"]);
  assert.deepEqual(row(la(23, 13), "2026-12-23", noon), ["tickets", "Overdue by 1 hour", "ETA today, 1:00 PM PST. Promised for today at noon PST.", "late"]);
  assert.deepEqual(row(la(30, 12), "2026-12-30", noon)?.slice(2), ["Wed, Dec 30, 12:00 PM PST", "plain"]);
  // On the promised day or before it, the ETA is all there is to say.
  assert.deepEqual(row(la(28, 12), "2026-12-28"), ["dates", "Due in 5 days", "Mon, Dec 28, 12:00 PM PST", "plain"]);
});

test("an ETA given before the day changed plays no part: the row goes by the day the ticket has now", () => {
  const row = (promised: string, over: Partial<TicketIn> = {}) => {
    const t = placeTicket(ticket({ eta: la(24, 17).toISOString(), eta_older: true, promised, ...over }), NOW, LA, "Jarvis");
    return t && [t.group, t.reason, t.when, t.tone];
  };
  assert.deepEqual(row("2026-12-29"), ["eta", "Due in 6 days", "Now promised for Tue, Dec 29", "plain"]);
  assert.deepEqual(row("2026-12-29", { is_request: true, status: "waiting" }), ["eta", "Due in 6 days, waiting on Jarvis", "Now needed by Tue, Dec 29", "waiting"]);
  assert.deepEqual(row("2026-12-23"), ["tickets", "Due today", "Now promised for today", "today"]);
  assert.deepEqual(row("2026-12-21"), ["tickets", "Overdue by 2 days", "Promised for Mon, Dec 21", "late"]);
  assert.deepEqual(row("2026-12-29", { eta_older: false })?.slice(1, 3), ["Due tomorrow", "Thu, Dec 24, 5:00 PM PST"]);
});

test("V48: a ticket without an ETA stands on Today until it has one, opened or not, whatever its day", () => {
  const far = (over: Partial<TicketIn> = {}) => placeTicket(ticket({ status: "received", promised: "2027-01-20", is_request: true, ...over }), NOW, LA, "Jarvis");
  assert.deepEqual([far({ mark: "New" })?.group, far({ mark: "New" })?.reason, far({ mark: "New" })?.when], ["eta", "Due in 28 days", "Needed by Wed, Jan 20"]);
  assert.deepEqual([far(), far({ mark: "Changed" })].map((x) => [x?.group, x?.rank, x?.when]), [["eta", -2, "Needed by Wed, Jan 20"], ["eta", -2, "Needed by Wed, Jan 20"]]);
  // With one it follows the rules of its ETA, and closed it is gone.
  assert.deepEqual([far({ eta: la(29).toISOString() })?.group, far({ eta: la(35).toISOString() }), far({ status: "cancelled" }), far({ status: "delivered" })], ["dates", null, null, null]);
  // Neither is cut off by a long list of older ones.
  const older = Array.from({ length: 40 }, (_, i) => ticket({ id: `old${i}`, created_at: "2026-12-01T10:00:00Z" }));
  const shown = group(buildWorklist(input({ tickets: [...older, ticket({ id: "far", status: "received", promised: "2027-01-20", is_request: true, mark: "New" }), ticket({ id: "none", status: "received", mark: "New" })] }), NOW), "eta").items.map((i) => i.key);
  assert.deepEqual([shown.length, ...shown.slice(0, 2).sort()], [30, "ticket:far", "ticket:none"]);
  const many = Array.from({ length: 35 }, (_, i) => ticket({ id: `n${i}`, status: "received", mark: "New" }));
  assert.equal(group(buildWorklist(input({ tickets: [...older, ...many] }), NOW), "eta").items.length, 35);
  // d80: the nearest day first, then the ones without a day by age. Due today or late keeps its place.
  const list = buildWorklist(input({ tickets: [
    ticket({ id: "young", created_at: la(22).toISOString() }), ticket({ id: "old", created_at: la(12).toISOString() }), ticket({ id: "asks", status: "waiting", created_at: la(2).toISOString() }),
    ticket({ id: "jan", promised: "2027-01-08" }), ticket({ id: "tomorrow", promised: "2026-12-24" }), ticket({ id: "dec-29", promised: "2026-12-29" }),
    ticket({ id: "today", promised: "2026-12-23" }), ticket({ id: "late", promised: "2026-12-21" }),
  ] }), NOW);
  const ids = (key: string) => group(list, key).items.map((i) => i.key.slice(7));
  assert.deepEqual([ids("eta"), ids("tickets")], [["tomorrow", "dec-29", "jan", "old", "young", "asks"], ["late", "today"]]);
});

test("coming up is sorted by the day each row shows, for Users in every time zone", () => {
  const renee = client({ id: "card-renee", agent_id: MORGAN.id, client_name: "Renee Castillo" });
  const list = buildWorklist(
    input({
      clients: [client({}), renee],
      tickets: [
        // Promised for Dec 26 without a time, and an ETA that misses its promise for Dec 25.
        ticket({ id: "promised-26", eta: la(29, 9).toISOString(), promised: "2026-12-26" }),
        ticket({ id: "missed-25", eta: la(29, 9).toISOString(), promised: "2026-12-25" }),
        // Early on Dec 27 in Denver is still Dec 26 in Los Angeles.
        ticket({ id: "denver-27", eta: zonedInstant(2026, 12, 27, 0, 30, DENVER).toISOString(), agent_id: MORGAN.id, project_id: "card-renee" }),
        ticket({ id: "la-26-late", eta: la(26, 23, 45).toISOString() }),
      ],
      notes: [note({ id: "n-27", follow_up_date: "2026-12-27" }), note({ id: "n-26", follow_up_date: "2026-12-26" })],
    }),
    NOW,
  );
  assert.deepEqual(group(list, "dates").items.map((i) => i.key.split(":")[1]), ["missed-25", "n-26", "la-26-late", "promised-26", "denver-27", "n-27"]);
});

test("a group that is cut short says whose rest is where", () => {
  const many = (user: WorkUser, n: number) => Array.from({ length: n }, (_, i) => conversation({ id: `${user.name}-${i}`, agent_id: user.id, due_at: la(24, 9).toISOString() }));
  const list = buildWorklist(input({ conversations: [...many(JARVIS, 12), ...many(MORGAN, 25)] }), NOW);
  const g = group(list, "conversations");
  assert.deepEqual([g.items.length, g.total, g.more?.view], [GROUP_CAP, 37, "queue"]);
  assert.equal(g.more?.users.reduce((n, u) => n + u.hidden, 0), 7);
  for (const u of g.more?.users ?? []) assert.equal(u.total, u.user_id === MORGAN.id ? 25 : 12);
  assert.equal(group(buildWorklist(input({ conversations: many(JARVIS, 3) }), NOW), "conversations").more, null);
  // Coming up is listed nowhere else, so all of it is sent.
  const dates = group(buildWorklist(input({ notes: Array.from({ length: 40 }, (_, i) => note({ id: `n${i}`, follow_up_date: "2026-12-26" })) }), NOW), "dates");
  assert.deepEqual([dates.items.length, dates.total, dates.more], [40, 40, null]);
});

test("a ticket that may no longer be needed says so on Today", () => {
  const list = buildWorklist(input({ tickets: [ticket({ id: "a", eta: la(23, 15).toISOString(), maybe_dropped: "Connie called" }), ticket({ id: "b", eta: la(23, 16).toISOString() })] }), NOW);
  assert.deepEqual(group(list, "tickets").items.map((i) => i.maybe_dropped), ["Connie called", null]);
});

test("rows due at the same moment stand on Today as they do in Queue and Tickets", () => {
  // The ids run the other way than the numbers and the times they came in.
  const due = la(23, 15).toISOString();
  const tickets = [ticket({ id: "a", number: 30, eta: due }), ticket({ id: "b", number: 4, eta: due }), ticket({ id: "c", number: 12, eta: due })];
  const promised = [ticket({ id: "d", number: 9, promised: "2026-12-26" }), ticket({ id: "e", number: 8, promised: "2026-12-26" })];
  const conversations = [conversation({ id: "a", created_at: la(23, 11).toISOString() }), conversation({ id: "b", created_at: la(23, 8).toISOString() }), conversation({ id: "c", created_at: la(23, 10).toISOString() }), conversation({ id: "d", created_at: la(23, 8).toISOString() })];
  const today = buildWorklist(input({ tickets: [...tickets, ...promised], conversations }), NOW);
  const ids = (key: string) => group(today, key).items.map((i) => i.key.split(":")[1]);
  assert.deepEqual(ids("tickets"), ["b", "c", "a"]);
  assert.deepEqual(ids("eta"), ["e", "d"]);
  assert.deepEqual(ids("conversations"), ["b", "d", "c", "a"]);
  assert.deepEqual(ids("conversations"), [...conversations].sort(byVerify(LA, NOW)).map((e) => e.id));
});

test("open tickets stand in one order on Today and on Tickets", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  // Every mix of an ETA, a promised day and what that day is, by the real order of both pages.
  const etas = [null, la(20, 15), la(22, 9), la(22, 17), la(23, 9), la(23, 17), la(24, 12), la(25, 9), la(27, 18)].map((d) => d?.toISOString() ?? null);
  const promises = [null, "2026-12-20", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-27"];
  const kinds = [{}, { day_time: "noon" }, { day_kind: "before" as const }, { day_kind: "for" as const, day_time: "10 AM" }];
  const all = etas.flatMap((eta) => promises.flatMap((promised) => (promised ? kinds : [{}]).flatMap((kind) => ["in_progress", "waiting"].map((status) => ({ eta, promised, ...kind, status })))));
  // The numbers run another way than the days, and two are opened at another time than their number says.
  const tickets = all.map((over, i) => ticket({ id: `t${i}`, number: (i * 37) % all.length, created_at: la(1 + (i % 19)).toISOString(), mark: i % 3 ? null : "New", ...over }));
  // Without an ETA, the ones with a day come first on Today and last on Tickets. Each of the two parts has one order.
  const partOf = (x: TicketIn, key?: string) => (key === "eta" && !x.promised ? "eta, no day" : key);
  const onToday = (list: TicketIn[]) => buildWorklist(input({ tickets: list }), NOW).groups.filter((g) => g.items.length);
  const seen = new Set<string>();
  // "Coming up" keeps a ticket that waits among the others, by its day. Tickets has a heading for those.
  for (const status of ["in_progress", "waiting"]) {
    const groups = new Map<string, TicketIn[]>();
    for (const x of (tickets.filter((x) => x.status === status) as unknown as Task[]).sort(byDue(LA, "Jarvis")) as unknown as TicketIn[]) {
      const key = partOf(x, onToday([x])[0]?.key);
      if (key) groups.set(key, [...(groups.get(key) ?? []), x]);
    }
    for (const [key, page] of groups) {
      seen.add(key);
      // A group on Today is cut off at some length, so it is read piece by piece, each one starting where the last one ended.
      for (let i = 0; i < page.length; i += GROUP_CAP - 1) {
        const piece = page.slice(i, i + GROUP_CAP);
        assert.deepEqual(onToday([...piece].reverse())[0].items.map((x) => x.key), piece.map((x) => `ticket:${x.id}`));
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["dates", "eta", "eta, no day", "tickets"]);
});

test("a row that goes by its promised day stands at that day on both pages", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const both = (...tickets: TicketIn[]) => {
    const today = buildWorklist(input({ tickets }), NOW).groups.flatMap((g) => g.items.map((i) => i.key.split(":")[1]));
    assert.deepEqual((tickets as unknown as Task[]).sort(byDue(LA, "Jarvis")).map((x) => x.id), today);
    return today;
  };
  assert.deepEqual(both(ticket({ id: "eta-26", number: 1, eta: la(26, 9).toISOString() }), ticket({ id: "promised-25", number: 2, eta: la(27, 12).toISOString(), promised: "2026-12-25" })), ["promised-25", "eta-26"]);
  assert.deepEqual(both(ticket({ id: "eta-21", number: 1, eta: la(21, 11).toISOString() }), ticket({ id: "promised-21", number: 2, promised: "2026-12-21" })), ["promised-21", "eta-21"]);
  // What no VA has opened comes first, then the one that waits longest.
  assert.deepEqual(both(ticket({ id: "newer", number: 1, created_at: la(22).toISOString() }), ticket({ id: "older", number: 2 }), ticket({ id: "new", number: 3, created_at: la(23, 8).toISOString(), mark: "New" })), ["new", "older", "newer"]);
  // A new one with a day far off stands at that day too, whenever it was opened.
  const far = (id: string, number: number, promised: string | null, day: number) => ticket({ id, number, promised, created_at: la(day).toISOString(), mark: "New" });
  assert.deepEqual(both(far("jan-9", 1, "2027-01-09", 20), far("jan-5", 2, "2027-01-05", 22)), ["jan-5", "jan-9"]);
});

test("Tickets says it whenever the User reads that an ETA misses her day", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const said = (eta: Date, over: Partial<Task>) => {
    const task = { ...ticket({ eta: eta.toISOString(), promised: "2026-12-30" }), ...over } as unknown as Task;
    return [expected(task, LA)?.late, afterPromise(task, LA), openDue(task, LA, "Jarvis").text, !!laterThanPromised(task, LA, task.eta)];
  };
  assert.deepEqual(said(la(30, 12), { day_kind: "before" }), [true, "Promised before Wed, Dec 30", "ETA Wed, Dec 30, 12:00 PM", true]);
  assert.deepEqual(said(la(30, 17), { day_time: "noon" }), [true, "Promised for Wed, Dec 30 at noon", "ETA Wed, Dec 30, 5:00 PM", true]);
  assert.deepEqual(said(la(30, 12), { day_time: "noon" }), [false, null, "Due Wed, Dec 30, 12:00 PM", false]);
  assert.deepEqual(said(la(30, 17), { day_time: "10 AM", day_kind: "for" }), [false, null, "Due Wed, Dec 30, 5:00 PM", false]);
});

test("I1: tickets a User wrote on come first on Today, the newest message on top, and keep their own row", () => {
  const wrote = (hour: number, count = 1) => ({ at: la(23, hour, 10).toISOString(), count, text: "I need this today by 3 please." });
  const later = ticket({ id: "teller", title: "Prepare the listing agreement review sheet", eta: null, promised: "2026-12-29", new_message: wrote(9) });
  const list = buildWorklist(input({ tickets: [later, ticket({ id: "done", status: "delivered", new_message: wrote(11, 2) }), ticket({ id: "quiet", eta: la(23, 15).toISOString() })] }), NOW);
  assert.equal(list.groups[0].key, "messages");
  assert.deepEqual(list.groups[0].items.map((i) => [i.key, i.reason, i.when, i.new_message?.text]), [
    ["message:done", "2 new messages", "Today, 11:10 AM PST", "I need this today by 3 please."],
    ["message:teller", "New message", "Today, 9:10 AM PST", "I need this today by 3 please."],
  ]);
  // e69: the row of the ticket does not say it a second time.
  assert.deepEqual(group(list, "eta").items.map((i) => [i.key, i.new_message]), [["ticket:teller", null]]);
  assert.deepEqual(group(list, "tickets").items.map((i) => [i.key, i.new_message]), [["ticket:quiet", null]]);
});

test("I5: work promised for today with an ETA of tomorrow is due today, and a missed promise is overdue whatever the ETA says", () => {
  const tickets = [
    ticket({ id: "eta-today", number: 1, eta: la(23, 15).toISOString() }),
    // "Prepare a seller net sheet for 1188 Lowell Blvd at $599,000": Due tomorrow, Promised for today.
    ticket({ id: "net-sheet", number: 2, eta: la(24, 12).toISOString(), promised: "2026-12-23" }),
    ticket({ id: "missed", number: 3, eta: la(24, 12).toISOString(), promised: "2026-12-20" }),
    ticket({ id: "eta-late", number: 4, eta: la(21, 12).toISOString() }),
    ticket({ id: "missed-week", number: 5, eta: zonedInstant(2027, 1, 20, 12, 0, LA).toISOString(), promised: "2026-12-22" }),
    ticket({ id: "tomorrow", number: 6, eta: la(24, 12).toISOString() }),
  ];
  const list = buildWorklist(input({ tickets }), NOW);
  const ids = (key: string) => group(list, key).items.map((i) => i.key.split(":")[1]);
  assert.deepEqual(ids("tickets"), ["missed", "eta-late", "missed-week", "eta-today", "net-sheet"]);
  assert.deepEqual(ids("dates"), ["tomorrow"]);
  // An ETA before the promised day still leads.
  assert.equal(placeTicket(ticket({ eta: la(23, 17).toISOString(), promised: "2026-12-28" }), NOW, LA, "Jarvis")?.reason, "Due today");
});

test("I6: conversations due within two hours come before those that hold a promise for today, in the queue and on Today", () => {
  // 7:30 AM. Due at 9:00 AM today, and due on Monday with a promise for today inside.
  const now = la(23, 7, 30);
  const early = { day: "2026-12-23", what: "promise" as const, text: "Has a promise for today" };
  const list = [
    conversation({ id: "promise", due_at: la(28, 9).toISOString(), early }),
    conversation({ id: "noon", due_at: la(23, 12).toISOString() }),
    conversation({ id: "nine", due_at: la(23, 9).toISOString() }),
    conversation({ id: "late", due_at: la(22, 9).toISOString() }),
    // Its own check decides now, so the row says the time and not the promise.
    conversation({ id: "both", due_at: la(23, 9, 10).toISOString(), early: { ...early, day: "2026-12-22", text: "Has a promise for yesterday" } }),
  ];
  const order = ["late", "nine", "both", "promise", "noon"];
  assert.deepEqual([...list].sort(byVerify(LA, now)).map((e) => e.id), order);
  const rows = group(buildWorklist(input({ conversations: list }), now), "conversations").items;
  assert.deepEqual(rows.map((i) => i.key.split(":")[1]), order);
  assert.deepEqual(rows.map((i) => i.reason), ["Overdue by 22 hours", "1 hour left", "1 hour left", "Has a promise for today", "Due today"]);
});

/* ---------- What is wrong, for an admin ---------- */

test("an admin's list has what is late with the VA it is with, the longest first, and who has no assistant", () => {
  const asks = (id: string, day: number, over: Partial<TicketIn> = {}) => ticket({ id, title: id, created_at: la(1).toISOString(), eta: la(28).toISOString(), new_message: { at: la(23, 9).toISOString(), count: 2, text: "And?" }, waits_since: la(day, 9).toISOString(), ...over });
  const list = buildWorklist(
    input({
      admin: true,
      assistants: new Map([[JARVIS.id, "Tess"]]),
      finished: [{ id: "f1", kind: "ticket", agent_id: JARVIS.id, client: "Dana Whitfield", title: "List three stagers", at: la(20).toISOString(), actor_id: "tess", by: "Tess", open: { to: "ticket", project_id: "card-dana", task_id: "f1" } }],
      tickets: [
        ticket({ id: "overdue", eta: la(21, 9).toISOString() }),
        ticket({ id: "waiting", status: "waiting", eta: la(20, 9).toISOString() }),
        ticket({ id: "fine", eta: la(26).toISOString() }),
        asks("asked long ago", 19),
        // A day has not passed yet.
        asks("asked today", 23),
        // One row: it is late itself.
        asks("late and asked", 18, { eta: la(22, 9).toISOString() }),
      ],
      conversations: [conversation({ due_at: la(17, 9).toISOString() })],
    }),
    NOW,
  );
  const late = group(list, "late");
  assert.deepEqual(late.items.map((i) => i.key).sort(), ["late:conversation:e1", "late:message:asked long ago", "late:ticket:late and asked", "late:ticket:overdue", "late:ticket:waiting"]);
  assert.equal(late.items[0].key, "late:conversation:e1");
  assert.ok(late.items.every((i) => i.va === "Tess"));
  assert.equal(late.items.find((i) => i.key.startsWith("late:message"))?.reason, "Waiting since Sat, Dec 19");
  assert.deepEqual(group(list, "unserved").items.map((i) => [i.title, i.reason, i.open]), [["Morgan Bailey", "Choose one", { to: "admin", user_id: MORGAN.id }]]);
  assert.deepEqual(group(list, "finished").items.map((i) => [i.title, i.client, i.va, i.reason]), [["List three stagers", "Dana Whitfield", "Tess", "Sun, Dec 20"]]);
  // What was finished is not wrong. A daily check that did not run is.
  assert.equal(wrongOn(list), 6);
  assert.equal(wrongOn({ ...list, daily_late: { since: null } }), 7);
  // One line on Today, however much of the service does not work.
  assert.equal(wrongOn({ ...list, service: { reading: "stopped" } }), 7);
  assert.equal(wrongOn({ ...list, daily_late: { since: null }, service: { reading: "stopped" } }), 7);
  // The VA's own list has none of it.
  assert.ok(!buildWorklist(input({}), NOW).groups.some((g) => ["late", "unserved", "finished"].includes(g.key)));
});

test("U61: a date of a past client is not coming up", () => {
  const dated = note({ follow_up_date: "2026-12-24" });
  const of = (archived_at: string | null) => buildWorklist(input({ clients: [client({ id: dated.project_id, archived_at })], notes: [dated] }), NOW).groups.find((g) => g.key === "dates")?.items.length ?? 0;
  assert.deepEqual([of(null), of(la(20).toISOString())], [1, 0]);
});

test("A21: what no VA has opened for more than a day is late on an admin's list, with the VA it is with", () => {
  const news = (over: Partial<News>): News => ({ kind: "file", id: "f1", agent_id: JARVIS.id, project_id: "card-dana", at: la(18, 9).toISOString(), text: "survey.pdf", about: null, ...over });
  const asked = (id: string, day: number, over: Partial<TicketIn> = {}) => ticket({ id, title: id, status: "received", requested_via: "in_app", created_at: la(day, 9).toISOString(), ...over });
  const unopened = [
    news({}),
    news({ id: "f2", at: la(23, 9).toISOString() }),
    // Three on one request, the last one this morning.
    news({ id: "f3", task_id: "t9", at: la(23, 9).toISOString(), count: 3, since: la(20, 9).toISOString() }),
    news({ id: "n1", kind: "answer", text: "Yes, both.", about: "Are both on the title?", at: la(17, 9).toISOString() }),
    news({ id: "n2", kind: "not_true", at: la(21, 9).toISOString() }),
    news({ id: "c1", kind: "cancelled" }),
    news({ id: "u1", kind: "not_used" }),
  ];
  // d27: a request without an ETA, opened or not. Not while the User has to answer, nor what came out of a conversation.
  const tickets = [
    asked("old", 14, { status: "in_progress" }), asked("today", 23), asked("asks", 15, { status: "waiting" }), asked("auto", 15, { requested_via: "auto" }), asked("has eta", 15, { eta: la(29).toISOString() }),
    asked("back", 1, { status: "in_progress", back_at: la(22, 9).toISOString() }), asked("back today", 1, { status: "in_progress", back_at: la(23, 9).toISOString() }), asked("overdue", 15, { eta: la(20).toISOString() }),
  ];
  const given = input({ admin: true, assistants: new Map([[JARVIS.id, "Tess"]]), tickets, unopened });
  const late = group(buildWorklist(given, NOW), "late").items;
  assert.deepEqual(late.map((i) => [i.key, i.reason]), [
    ["late:ticket:old", "Waiting since Mon, Dec 14"],
    ["late:answer:n1", "Waiting since Thu, Dec 17"],
    ["late:file:f1", "Waiting since Fri, Dec 18"],
    ["late:file:f3", "Waiting since Sun, Dec 20"],
    ["late:ticket:overdue", "Overdue by 3 days"],
    ["late:not_true:n2", "Waiting since Mon, Dec 21"],
    ["late:ticket:back", "Waiting since Tue, Dec 22"],
  ]);
  assert.equal(late.find((i) => i.key === "late:answer:n1")?.about, "Are both on the title?");
  assert.ok(late.every((i) => i.va === "Tess" && i.tone === "late"));
  // The VA's own list has no such group.
  assert.ok(!buildWorklist({ ...given, admin: undefined }, NOW).groups.some((g) => g.key === "late"));
});

/* ---------- Which days are read from a note (round 29, wave 4) ---------- */

test("d34: words a person typed are read in any letter case, and with a plain 12/28", () => {
  const day = (statement: string, typed = true) => noteDay(note({ section: "timeline", statement, typed }), NOW, LA);
  for (const statement of ["the financing contingency ends december 28", "It ends DEC 28.", "It's 12/28", "12/28", "it's 12/28 at 2pm", "12/28 works", "closing is 12/28/26", "moved to monday, 12/28.", "the inspection is december 28th at 2 pm"]) assert.equal(day(statement), TODAY + 5, statement);
  for (const statement of ["12/28 or 12/29", "12/28 or 29", "december 28 or tuesday", "12/28-12/30", "it's not 12/28", "not december 28", "the week of december 28", "canceled, it was 12/28", "He put 12/28% down", "It is 12/28 of a mile"]) assert.equal(day(statement), null, statement);
  // What the model wrote is read as it always was.
  assert.equal(day("The payment moved to 12/28", false), null);
});

test("d34: a home, a share and a loan are no typed date", () => {
  const read = (statement: string) => writtenDates(statement);
  for (const statement of ["The 3/2 in Oak Park", "It is a 3/2.", "1/2 acre", "a 2/1 buydown", "a 5/1 ARM", "3/2 homes only", "50/50", "24/7", "It may 2 weeks later"]) assert.equal(read(statement), statement);
  assert.equal(read("sept 3, 12/28 and 1/4/27"), "Sept 3, December 28 and January 4, 2027");
});

test("d34: the Day field beside the words is offered with the one day they name", () => {
  const day = (words: string) => oneDay(words, "2026-12-25");
  for (const words of ["the financing contingency ends december 29", "It's 12/29", "It ends December 29, not December 30.", "Moved from December 28 to December 29."]) assert.equal(day(words), "2026-12-29", words);
  assert.equal(day("it ends tomorrow"), "2026-12-26");
  for (const words of ["It is not agreed yet.", "December 29 or 30", "12/29 or 12/30", "the week of december 28", "It was canceled, not 12/29", "The roof was replaced June 3.", "Tuesday", "Friday, December 29"]) assert.equal(day(words), null, words);
});

test("d36: a promise without a stored day is read by its words, with the same limits", () => {
  const day = (statement: string, more = {}) => noteDay(note({ section: "next_steps", statement, ...more }), NOW, LA);
  assert.equal(day("Morgan will meet Greta at 57 Marlow Ct on Sunday, December 27 at 1 PM."), TODAY + 4);
  for (const statement of ["Sam will call Viola the week starting Monday, December 28.", "Morgan will draft it by December 28 for the open house on December 30.", "Morgan will ask the seller whether they can close by December 29.", "Morgan will book the photographer for January 7."]) assert.equal(day(statement), null, statement);
  // Its ticket has the row, and a day somebody took off does not come back out of the words.
  assert.equal(day("Morgan will send it by December 28.", { tickets: ["received"] }), null);
  assert.equal(day("Morgan will send it by December 28.", { tickets: ["suggested"], day_off: true }), null);
});

test("d43: postponed to one day counts like moved to, and a day that is off does not count", () => {
  const day = (statement: string) => noteDay(note({ section: "properties", statement }), NOW, LA);
  assert.equal(day("The showing was postponed to Wednesday, December 30."), TODAY + 7);
  assert.equal(day("There is no doubt about the inspection on December 28."), TODAY + 5);
  for (const statement of [
    "The inspection on December 29 fell through.",
    "There is no showing on December 29.",
    "There is no inspection on Tuesday, December 29.",
    "They rejected the December 28 closing date.",
    "They rejected the closing date of December 28.",
    "The showing on December 28 was postponed.",
    "The showing was not postponed to December 30.",
    "The closing was postponed from December 28 to December 30.",
    // Left out though something happens then: the words do not say it for certain.
    "The buyer canceled the first inspection; the new one is December 29.",
    "The house was sold as is. The inspection is Tuesday, December 29.",
  ]) assert.equal(day(statement), null, statement);
});

/* ---------- Which days are read from typed words (round 29, wave 5) ---------- */

test("e9: a time may stand straight behind a typed 12/29", () => {
  for (const words of ["it is due 12/29 10am", "12/29 5pm", "inspection is 12/29 10:30", "12/29 @ 10", "tues 12/29 10am", "12/29 11:59pm", "12/29 midnight", "12/29 at 10", "december 29 5pm"]) {
    assert.equal(oneDay(words, "2026-12-25"), "2026-12-29", words);
    assert.equal(noteDay(note({ section: "timeline", statement: words, typed: true }), NOW, LA), TODAY + 6, words);
  }
  for (const words of ["12/29 homes", "12/29 10 homes"]) assert.equal(oneDay(words, "2026-12-25"), null, words);
});

test("e10: beds and baths, a share and a rate are no day", () => {
  const day = (words: string, dated: boolean) => oneDay(words, "2026-12-25", dated);
  for (const words of ["it's 1/1, not 2/1", "It's 3/2", "The house is 3/2", "3/2 with a garage", "3/2 and a den", "It is 6 1/2.", "rate is 6 1/8", "6-1/8", "we split the cost 1/2"]) assert.equal(day(words, false), null, words);
  // In a deadline a bare one is the day, and these never are.
  for (const words of ["The house is 3/2", "3/2 with a big garage", "It is 6 1/2.", "rate is 6 1/8"]) assert.equal(day(words, true), null, words);
  assert.equal(day("It's 1/2", true), "2027-01-02");
  for (const words of ["by 1/2", "it is due 1/2", "sat 1/2", "the inspection is 1/2", "The closing on the house is 1/2", "open house is 1/2", "1/2/27"]) assert.equal(day(words, false), "2027-01-02", words);
  assert.equal(noteDay(note({ section: "properties", statement: "it's 12/28, not 2/1", typed: true }), NOW, LA), null);
  assert.equal(noteDay(note({ section: "properties", statement: "the appraisal is 12/28", typed: true }), NOW, LA), TODAY + 5);
});

test("e37: a thing that does not happen on a day does not come up on it", () => {
  const day = (statement: string) => noteDay(note({ section: "properties", statement }), NOW, LA);
  for (const statement of ["No open house on December 27.", "There will be no appraisal on December 29.", "There is no closing on December 30.", "The inspector cannot come on December 29.", "The seller declined the December 29 showing.", "Ruth will not come on December 28.", "The inspector can't make December 29.", "The seller won't be there on Tuesday, December 29."]) {
    assert.equal(day(statement), null, statement);
    // Nor is it offered in the Day field.
    assert.equal(oneDay(statement, "2026-12-25"), null, statement);
  }
  assert.equal(oneDay("the inspector can't make 12/29", "2026-12-25"), null);
  for (const statement of ["There is no doubt about the inspection on December 28.", "There is no change to the closing on December 28.", "The buyers cannot wait. The closing is December 28.", "The buyers cannot close until December 28.", "The seller can't wait so the closing is December 28.", "The seller accepted the December 28 showing."]) assert.equal(day(statement), TODAY + 5, statement);
});

/* ---------- Round 29, wave 5 ---------- */

test("e13: a new request is sent from behind the cut, and only what is not sent is counted as hidden", () => {
  const dated = Array.from({ length: GROUP_CAP + 4 }, (_, i) => ticket({ id: `dated ${i}`, number: i, promised: "2027-01-08" }));
  const fresh = Array.from({ length: 3 }, (_, i) => ticket({ id: `new ${i}`, number: 100 + i, status: "received", mark: "New" }));
  const eta = group(buildWorklist(input({ tickets: [...dated, ...fresh] }), NOW), "eta");
  assert.deepEqual(eta.items.slice(GROUP_CAP).map((i) => i.key), ["ticket:new 0", "ticket:new 1", "ticket:new 2"]);
  assert.deepEqual([eta.items.length, eta.total, eta.more?.users.map((u) => u.hidden)], [GROUP_CAP + 3, GROUP_CAP + 7, [4]]);
  // All of them new: all are sent and nothing is hidden.
  const all = group(buildWorklist(input({ tickets: dated.map((t) => ({ ...t, mark: "New" as const })) }), NOW), "eta");
  assert.deepEqual([all.items.length, all.more], [GROUP_CAP + 4, null]);
});

test("e41: an ETA that counts no more is none under Late, from the day it was moved", () => {
  const moved = (id: string, over: Partial<TicketIn>) => ticket({ id, requested_via: "in_app", created_at: la(10).toISOString(), eta: la(24, 9).toISOString(), eta_older: true, promised: "2026-12-30", ...over });
  const tickets = [moved("long ago", { lapsed_at: la(21, 9).toISOString() }), moved("today", { lapsed_at: la(23, 9).toISOString() }), moved("not known", {}), moved("counts", { eta_older: false }), moved("asks", { status: "waiting", lapsed_at: la(21, 9).toISOString() })];
  const late = group(buildWorklist(input({ admin: true, assistants: new Map([[JARVIS.id, "Tess"]]), tickets }), NOW), "late").items;
  assert.deepEqual(late.map((i) => [i.key, i.reason]), [["late:ticket:long ago", "Waiting since Mon, Dec 21"]]);
});

test("e40: a day with an hour says whose hour it is and stands at that hour", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const HAL: WorkUser = { id: "user-hal", name: "Hal Boyd", timezone: "Pacific/Honolulu" };
  const by6 = ticket({ id: "by 6", agent_id: HAL.id, promised: "2026-12-23", day_time: "6 PM", is_request: true });
  // 8:24 PM in Los Angeles, and 6 PM in Honolulu is 8 PM there.
  const eta = ticket({ id: "eta", eta: la(23, 20, 24).toISOString() });
  const rows = group(buildWorklist(input({ users: [JARVIS, HAL], tickets: [eta, by6, ticket({ id: "all day", promised: "2026-12-23" })] }), NOW), "tickets").items;
  assert.deepEqual(rows.map((i) => [i.key, i.when]), [["ticket:by 6", "Needed by today at 6 PM HST"], ["ticket:eta", "8:24 PM PST"], ["ticket:all day", "Promised for today"]]);
  // The page Tickets has the same order.
  const [noon, late] = [ticket({ id: "noon", number: 9, promised: "2026-12-28", day_time: "noon" }), ticket({ id: "day", number: 1, promised: "2026-12-28" })] as unknown as Task[];
  assert.deepEqual([late, noon].sort(byDue(LA, "Jarvis")).map((x) => x.id), ["noon", "day"]);
});

test("e67: a promise before a day is due the day before, on Today, in Tickets and in the order of the User", (t) => {
  const before = (promised: string, over: Partial<TicketIn> = {}) => ticket({ id: "before", number: 2, promised, day_kind: "before", ...over });
  const placed = (promised: string, over: Partial<TicketIn> = {}) => {
    const p = placeTicket(before(promised, over), NOW, LA, "Jarvis");
    return p && [p.group, p.reason, p.when];
  };
  assert.deepEqual(placed("2026-12-30"), ["eta", "Due in 6 days", "Promised before Wed, Dec 30"]);
  assert.deepEqual(placed("2026-12-25"), ["eta", "Due tomorrow", "Promised before Fri, Dec 25"]);
  assert.deepEqual(placed("2026-12-24"), ["tickets", "Due today", "Promised before Thu, Dec 24"]);
  assert.deepEqual(placed("2026-12-23"), ["tickets", "Overdue by 1 day", "Promised before today"]);
  assert.deepEqual(placed("2026-12-24", { eta: la(24, 9).toISOString() }), ["tickets", "Due today", "ETA Thu, Dec 24, 9:00 AM PST. Promised before Thu, Dec 24."]);
  assert.deepEqual(placed("2026-12-24", { eta: la(23, 17).toISOString() }), ["tickets", "Due today", "5:00 PM PST"]);
  // Another kind of day is due on the day itself.
  assert.deepEqual(placed("2026-12-24", { day_kind: "by" }), ["eta", "Due tomorrow", "Promised for Thu, Dec 24"]);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const due = (promised: string) => { const { group, text } = openDue(before(promised) as unknown as Task, LA, "Jarvis"); return [group, text]; };
  assert.deepEqual([due("2026-12-23"), due("2026-12-24"), due("2026-12-30")], [["overdue", "Overdue by 1 day"], ["today", "Due today"], ["later", "Promised before Wed, Dec 30"]]);
  const at = (promised: string, day_kind: "by" | "before") => dueOrder({ eta: null, promised, day_kind }, LA);
  assert.ok(at("2026-12-29", "by") < at("2026-12-30", "before") && at("2026-12-30", "before") < at("2026-12-30", "by"));
});

test("ev-ev6: what is late stands in the order of the days it is late, whatever kind of day was promised", () => {
  const late = [["by18", "by", "2026-12-18", 1], ["before18", "before", "2026-12-18", 3], ["eta18", null, null, 2], ["by17", "by", "2026-12-17", 5], ["before23", "before", "2026-12-23", 4], ["by22", "by", "2026-12-22", 6]] as const;
  const tickets = late.map(([id, day_kind, promised, number]) => ticket({ id, number, ...(day_kind ? { day_kind, promised } : { eta: la(18, 9).toISOString() }) }));
  const rows = buildWorklist(input({ tickets }), NOW).groups.find((g) => g.key === "tickets")!.items;
  assert.deepEqual(rows.map((r) => r.reason), ["Overdue by 6 days", "Overdue by 6 days", "Overdue by 5 days", "Overdue by 5 days", "Overdue by 1 day", "Overdue by 1 day"]);
  // The page Tickets sorts by the same place.
  const placed = tickets.map((t) => [t.id, standsAt(t as never, NOW, LA)] as const).sort((a, b) => inOrder(a[1], b[1])).map(([id]) => id);
  assert.deepEqual(placed, rows.map((r) => r.open.to === "ticket" && r.open.task_id));
  assert.deepEqual(placed, ["before18", "by17", "by18", "eta18", "before23", "by22"]);
  // One whose day is still ahead keeps its place, behind what is needed by the day before.
  const at = (day_kind: "by" | "before", promised: string) => standsAt(ticket({ day_kind, promised }) as never, NOW, LA).at;
  assert.ok(at("by", "2026-12-23") < at("before", "2026-12-24") && at("before", "2026-12-24") < at("by", "2026-12-24"));
});

/* ---------- Which day does not come up, wave 6 ---------- */

test("f13: a day that a thing is named with comes up, whoever cannot be there", () => {
  const day = (statement: string) => noteDay(note({ section: "timeline", statement }), NOW, LA);
  for (const [statement, at] of [
    ["The buyer cannot miss the December 30 deadline for the loan papers.", 7],
    ["The seller cannot extend the December 30 closing.", 7],
    ["Ruth cannot attend the closing on December 30.", 7],
    ["The buyer cannot attend the inspection on December 29.", 6],
    ["Vera can't come to the inspection on December 29, so Ruth will go.", 6],
    ["The inspector cannot attend the closing on December 30.", 7],
    ["The inspector can't move the December 29 inspection.", 6],
    ["The seller can't be home on December 29.", 6],
  ] as [string, number][]) {
    assert.equal(day(statement), TODAY + at, statement);
    assert.equal(oneDay(statement, "2026-12-25"), at === 7 ? "2026-12-30" : "2026-12-29", statement);
  }
  assert.equal(day("The lender cannot fund later than December 30."), TODAY + 7);
  for (const statement of ["The inspector cannot come on December 29.", "The appraiser can't make December 29.", "The home inspector Dan Cole can\u2019t come to the house on Tuesday, December 29.", "The photographer cannot do December 28."]) {
    assert.equal(day(statement), null, statement);
    assert.equal(oneDay(statement, "2026-12-25"), null, statement);
  }
});

/* ---------- Round 29, wave 6 ---------- */

test("f51: work without an ETA is overdue once the hour it is needed by has passed, on Today, on Tickets and for the admin", () => {
  const nine = ticket({ status: "received", promised: "2026-12-23", is_request: true, day_time: "9 AM" });
  const row = (over: Partial<TicketIn>, now: Date) => { const p = placeTicket({ ...nine, ...over }, now, LA, "Jarvis"); return [p?.group, p?.rank, p?.reason, p?.tone, p?.when]; };
  assert.deepEqual(row({}, la(23, 6, 30)), ["tickets", 1, "Due today", "today", "Needed by today at 9 AM PST"]);
  assert.deepEqual(row({}, la(23, 8, 30)), ["tickets", 1, "30 minutes left", "today", "Needed by today at 9 AM PST"]);
  assert.deepEqual(row({}, la(23, 11)), ["tickets", 0, "Overdue by 2 hours", "late", "Needed by today at 9 AM PST"]);
  assert.deepEqual(row({}, la(23, 23, 30)).slice(0, 4), ["tickets", 0, "Overdue by 14 hours", "late"]);
  assert.deepEqual(row({ status: "waiting" }, la(23, 11)).slice(0, 4), ["tickets", 3, "Overdue by 2 hours, waiting on Jarvis", "waiting"]);
  // An ETA that comes after that hour does not make it in time.
  assert.deepEqual(row({ eta: la(23, 17).toISOString() }, la(23, 11)).slice(0, 4), ["tickets", 0, "Overdue by 2 hours", "late"]);
  assert.equal(row({ eta: la(23, 17).toISOString() }, la(23, 6))[2], "Due today");
  assert.equal(row({ eta: la(23, 17).toISOString() }, la(23, 8))[2], "1 hour left");
  // The hour is the one of the User.
  assert.equal(placeTicket({ ...nine, agent_id: MORGAN.id }, la(23, 8, 30), DENVER, "Morgan")?.reason, "Overdue by 30 minutes");
  // Without an hour, before a day, and at the hour of a showing, the day itself is in time.
  assert.equal(row({ day_time: null }, la(23, 23, 30))[2], "Due today");
  assert.equal(row({ promised: "2026-12-24", day_kind: "before" }, la(23, 23, 30))[2], "Due today");
  assert.equal(row({ day_kind: "for" }, la(23, 23, 30))[2], "Due today");
  const late = (now: Date) => buildWorklist({ users: [JARVIS], clients: [], tickets: [nine], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [], admin: true, assistants: new Map() }, now).groups.find((g) => g.key === "late")?.items.map((i) => i.reason);
  assert.deepEqual([late(la(23, 8, 30)), late(la(23, 11))], [[], ["Overdue by 2 hours"]]);
  // Tickets says the same.
  const soon = (hours: number) => {
    const local = toLocalInput(new Date(Date.now() + hours * 3600000).toISOString(), LA);
    const [h, m] = local.slice(11).split(":").map(Number);
    return openDue({ ...nine, promised: local.slice(0, 10), day_time: `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` } as unknown as Task, LA, "Jarvis");
  };
  assert.deepEqual([soon(-2.01).group, soon(-2.01).text, soon(-2.01).tone], ["overdue", "Overdue by 2 hours", "bad"]);
  assert.notEqual(soon(1).group, "overdue");
});

test("va23j-4: an ETA of tomorrow names the day as well, and every other one stays as it was", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const eta = (at: Date) => at.toISOString();
  assert.equal(etaWords(eta(la(24, 11)), LA, true), "tomorrow, Thu, Dec 24, at 11:00 AM PST");
  assert.equal(openDue(ticket({ status: "in_progress", eta: eta(la(24, 11)) }) as unknown as Task, LA, "Jarvis").text, "Due tomorrow, Thu, Dec 24, at 11:00 AM");
  assert.equal(etaWords(eta(la(23, 17)), LA, true), "today at 5:00 PM PST");
  assert.equal(etaWords(eta(la(30, 11)), LA, true), "Wed, Dec 30, 11:00 AM PST");
  // The day is the User's: 11 PM in Los Angeles is the day after in Denver.
  assert.equal(etaWords(eta(la(23, 23, 30)), DENVER), "tomorrow, Thu, Dec 24, at 12:30 AM");
});

/* ---------- Round 29, the last repair ---------- */

test("g28: work is late from the hour it was needed by, also after its ETA has passed too, on Today, on Tickets and for the admin", (t) => {
  const nine = ticket({ status: "in_progress", promised: "2026-12-23", is_request: true, day_time: "9 AM", eta: la(23, 17).toISOString() });
  t.mock.timers.enable({ apis: ["Date"], now: la(23, 8) });
  const said = (now: Date, over: Partial<TicketIn> = {}) => {
    t.mock.timers.setTime(now.getTime());
    const p = placeTicket({ ...nine, ...over }, now, LA, "Jarvis");
    return [p?.reason, p?.when, p?.tone, p?.rank, openDue({ ...nine, ...over } as unknown as Task, LA, "Jarvis").text];
  };
  const named = "ETA today, 5:00 PM PST. Needed by today at 9 AM PST.";
  assert.deepEqual(said(la(23, 16, 30)), ["Overdue by 7 hours", named, "late", 0, "ETA today at 5:00 PM"]);
  assert.deepEqual(said(la(23, 17, 30)), ["Overdue by 8 hours", named, "late", 0, "Overdue by 8 hours"]);
  assert.deepEqual(said(la(23, 17, 30), { status: "waiting" }).slice(0, 4), ["Overdue by 8 hours, waiting on Jarvis", named, "waiting", 3]);
  assert.deepEqual(said(la(23, 22)).slice(0, 1), ["Overdue by 13 hours"]);
  // An ETA in time that has passed is the earlier one. A day without an hour is late from the next day, whatever the ETA of today says.
  assert.deepEqual(said(la(23, 10), { eta: la(23, 8).toISOString() }), ["Overdue by 2 hours", "Today, 8:00 AM PST", "late", 0, "Overdue by 2 hours"]);
  assert.deepEqual(said(la(23, 17, 30), { day_time: null }), ["Overdue by 30 minutes", "Today, 5:00 PM PST", "late", 0, "Overdue by 30 minutes"]);
  assert.deepEqual(said(la(23, 17, 30), { day_time: null, promised: "2026-12-21" }).filter((_, i) => i !== 1), ["Overdue by 2 days", "late", 0, "Overdue by 2 days"]);
  // An ETA from before the day changed plays no part.
  assert.deepEqual(said(la(23, 17, 30), { eta_older: true }).slice(0, 1), ["Overdue by 8 hours"]);
  const late = buildWorklist({ users: [JARVIS], clients: [], tickets: [nine], conversations: [], notes: [], watched: [], lastActivity: new Map(), activityComplete: true, senders: [], admin: true, assistants: new Map() }, la(23, 17, 30)).groups.find((g) => g.key === "late")?.items.map((i) => i.reason);
  assert.deepEqual(late, ["Overdue by 8 hours"]);
});
