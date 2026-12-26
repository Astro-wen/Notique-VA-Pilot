import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { hourOf } from "@/lib/client/format";
import { etaPresets, laterThanPromised, promisedPreset, whyIsOpen } from "@/components/va/promisedHour";

const DENVER = "America/Denver";
// Wednesday, December 30, 2026, 10:00 AM in Denver.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T17:00:00Z") });

type Ticket = Parameters<typeof promisedPreset>[0];
const ticket = (more: Partial<Ticket> = {}): Ticket => ({ eta: null, promised: "2026-12-30", status: "received", is_request: false, day_kind: "by", day_time: "noon", ...more });
/** Late December in Denver is 7 hours behind UTC. */
const denver = (day: string, hour: number, minute = 0) => new Date(Date.parse(`${day}T00:00:00Z`) + ((hour + 7) * 60 + minute) * 60000).toISOString();

test("only an hour that can mean one time is read", () => {
  assert.deepEqual(["noon", "3 PM", "10:30 AM", "12 PM", "12 a.m.", "5 p.m."].map(hourOf), ["12:00", "15:00", "10:30", "12:00", "00:00", "17:00"]);
  assert.deepEqual(["3", "midnight", "", null, "13 PM", "around 3 PM"].map(hourOf), [null, null, null, null, null, null]);
});

test("the promised hour is the first choice while it is ahead", () => {
  assert.deepEqual(promisedPreset(ticket(), DENVER), { label: "Today at noon", value: "2026-12-30T12:00" });
  assert.equal(promisedPreset(ticket({ day_time: "3 PM" }), DENVER)?.label, "Today 3 PM");
  assert.equal(promisedPreset(ticket({ promised: "2026-12-31" }), DENVER)?.label, "Tomorrow at noon");
  assert.deepEqual(promisedPreset(ticket({ promised: "2027-01-07", day_time: "3 PM" }), DENVER), { label: "Thu, Jan 7 at 3 PM", value: "2027-01-07T15:00" });
  // It has passed in Denver, and not yet in Los Angeles.
  assert.equal(promisedPreset(ticket({ day_time: "9:30 AM" }), DENVER), null);
  assert.equal(promisedPreset(ticket({ day_time: "9:30 AM" }), "America/Los_Angeles")?.value, "2026-12-30T09:30");
  for (const none of [{ day_time: null }, { day_time: "3" }, { promised: null }, { day_kind: "for" as const }, { day_kind: "before" as const, day_time: null }]) assert.equal(promisedPreset(ticket(none), DENVER), null);
});

test("an ETA later than the promise says so, by the hour only where the promise has one", () => {
  const late = (eta: string | null, more: Partial<Ticket> = {}) => laterThanPromised(ticket(more), DENVER, eta);
  assert.equal(late(denver("2026-12-30", 17)), "Later than promised: today at noon");
  assert.equal(late(denver("2026-12-30", 12, 1)), "Later than promised: today at noon");
  assert.equal(late(denver("2026-12-30", 12)), null);
  assert.equal(late(denver("2026-12-30", 11)), null);
  assert.equal(late(null), null);
  assert.equal(late(denver("2026-12-30", 17), { is_request: true, day_time: "3 PM" }), "Later than needed: today at 3 PM");
  // No hour, or one that may be either half of the day: the day alone decides.
  assert.equal(late(denver("2026-12-30", 23), { day_time: null }), null);
  assert.equal(late(denver("2026-12-30", 23), { day_time: "3" }), null);
  assert.equal(late(denver("2026-12-31", 9), { day_time: null }), "Later than promised: today");
  assert.equal(late(denver("2027-01-02", 9), { promised: "2026-12-31" }), "Later than promised: tomorrow at noon");
  assert.equal(late(denver("2026-12-31", 9), { promised: "2026-12-29", day_time: null }), "Later than promised: yesterday");
  assert.equal(late(denver("2027-01-08", 9), { promised: "2027-01-07", day_time: null }), "Later than promised: Thu, Jan 7");
  assert.equal(late(denver("2027-01-05", 9), { promised: "2027-01-03", day_kind: "before", day_time: null }), "Later than promised: before Sun, Jan 3");
  // "Before Sunday" is over when Sunday comes. The User reads the same on the request.
  assert.equal(late(denver("2027-01-03", 9), { promised: "2027-01-03", day_kind: "before", day_time: null }), "Later than promised: before Sun, Jan 3");
  assert.equal(late(denver("2027-01-02", 17), { promised: "2027-01-03", day_kind: "before", day_time: null }), null);
  // The time of a showing is no deadline. An ETA on a later day is after it all the same.
  assert.equal(late(denver("2027-01-07", 17), { promised: "2027-01-07", day_kind: "for", day_time: "10 AM" }), null);
  assert.equal(late(denver("2027-01-08", 9), { promised: "2027-01-07", day_kind: "for", day_time: "10 AM" }), "Later than Thu, Jan 7 at 10 AM");
  assert.equal(late(denver("2026-12-31", 9), { promised: null }), null);
});

test("the ETA choices are working days", () => {
  const at = (now: string, more: Partial<Ticket> = {}) => {
    mock.timers.setTime(Date.parse(now));
    return etaPresets(ticket({ promised: null, ...more }), DENVER).map((p) => `${p.label} ${p.value}`);
  };
  // The evening of Christmas Day, a Friday.
  assert.deepEqual(at("2026-12-26T01:00:00Z"), ["Mon 9 AM 2026-12-28T09:00", "Mon 5 PM 2026-12-28T17:00", "Tue 5 PM 2026-12-29T17:00"]);
  // On the holiday itself nothing is offered for today.
  assert.deepEqual(at("2026-12-25T17:00:00Z").map((p) => p.slice(0, 3)), ["Mon", "Mon", "Tue"]);
  // A Tuesday morning.
  assert.deepEqual(at("2026-12-29T17:00:00Z"), ["Today 5 PM 2026-12-29T17:00", "Tomorrow 9 AM 2026-12-30T09:00", "Tomorrow 5 PM 2026-12-30T17:00", "Thu 5 PM 2026-12-31T17:00"]);
  // Less than half an hour before five.
  assert.equal(at("2026-12-29T23:45:00Z")[0], "Tomorrow 9 AM 2026-12-30T09:00");
  // The promised hour leads, once, also on a day off.
  const promise = { promised: "2026-12-30", day_time: "5 PM" };
  assert.deepEqual(at("2026-12-29T17:00:00Z", promise), ["Tomorrow 5 PM 2026-12-30T17:00", "Today 5 PM 2026-12-29T17:00", "Tomorrow 9 AM 2026-12-30T09:00", "Thu 5 PM 2026-12-31T17:00"]);
  assert.equal(at("2026-12-29T17:00:00Z", { ...promise, promised: "2027-01-02" })[0], "Sat, Jan 2 at 5 PM 2027-01-02T17:00");
  assert.deepEqual(at("2026-12-26T01:00:00Z", { promised: "2026-12-25", day_time: "11 PM" }), ["Today 11 PM 2026-12-25T23:00", "Mon 9 AM 2026-12-28T09:00", "Mon 5 PM 2026-12-28T17:00", "Tue 5 PM 2026-12-29T17:00"]);
  // Once it has passed there is nothing to lead with.
  assert.equal(at("2026-12-29T17:00:00Z", { promised: "2026-12-29", day_time: "9 AM" })[0], "Today 5 PM 2026-12-29T17:00");
  // A day without an hour leads only when every other choice comes after it.
  assert.equal(at("2026-12-26T01:00:00Z", { promised: "2026-12-26", day_time: null, day_kind: "by" })[0], "Tomorrow 5 PM 2026-12-26T17:00");
  assert.equal(at("2026-12-25T17:00:00Z", { promised: "2026-12-26", day_time: null, day_kind: "before" })[0], "Today 5 PM 2026-12-25T17:00");
  assert.equal(at("2026-12-26T01:00:00Z", { promised: "2026-12-28", day_time: null, day_kind: "by" })[0], "Mon 9 AM 2026-12-28T09:00");
  assert.equal(at("2026-12-26T01:00:00Z", { promised: "2026-12-26", day_time: null, day_kind: "for" })[0], "Mon 9 AM 2026-12-28T09:00");
});

test("c28, c43, c59: the way to say why it is late stands once the later time is set, until a VA has written since", () => {
  mock.timers.setTime(Date.parse("2026-12-30T17:00:00Z"));
  const [set, after, before] = ["2026-12-30T17:10:00Z", "2026-12-30T17:12:00Z", "2026-12-30T17:05:00Z"];
  const [late, inTime] = [denver("2026-12-31", 17), denver("2026-12-30", 11)];
  const wrote = (created_at: string, sender_role: "va" | "agent" | "system" = "va") => [{ sender_role, created_at }];
  const open = (eta: string | null, picked: string | null, messages: ReturnType<typeof wrote> = [], setAt: string | undefined = set) => whyIsOpen(ticket({ eta }), DENVER, picked, setAt, messages);
  assert.equal(open(null, late), false);
  assert.equal(open(late, null), true);
  assert.equal(open(late, denver("2027-01-04", 17)), false);
  assert.equal(open(inTime, null), false);
  assert.equal(open(late, null, wrote(before)), true);
  assert.equal(open(late, null, wrote(after)), false);
  // What the User wrote, or the product, is no reason given.
  assert.deepEqual([open(late, null, wrote(after, "agent")), open(late, null, wrote(after, "system"))], [true, true]);
});
