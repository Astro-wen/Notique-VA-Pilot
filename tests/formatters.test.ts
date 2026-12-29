import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { clockWithZone, dateOnly, dateTime, dayText, fromLocalInput, isoDay, plainDate, toLocalInput, tzAbbr, written } from "@/lib/client/format";
import { byDue, etaWords, soonLabel, ticketDue } from "@/components/va/due";
import { nextWorkDay } from "@/lib/server/time";
import type { Task } from "@/lib/types";

// R88: a formatter is kept and used again. The words are those of one that is built anew each time, for every zone.
const LA = "America/Los_Angeles";
const ZONES = [LA, "America/New_York", "Asia/Manila", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC", "America/Phoenix"];
const NOW = Date.parse("2026-12-23T18:00:00Z");
mock.timers.enable({ apis: ["Date"], now: NOW });
const HOUR = 3600000;
/** Moments of a whole year around now, in steps that fall on every hour, with the nights the clocks change. */
const moments = [...Array.from({ length: 160 }, (_, i) => NOW + (i - 80) * 55 * HOUR + i * 60000), Date.parse("2026-11-01T08:59:00Z"), Date.parse("2026-11-01T09:01:00Z"), Date.parse("2027-03-14T09:59:00Z"), Date.parse("2027-03-14T10:01:00Z")];
const anew = (locale: string, options: Intl.DateTimeFormatOptions, at: number) => new Intl.DateTimeFormat(locale, options).format(at);
const dayAnew = (tz: string | undefined, at: number) => anew("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }, at);

/** How many formatters are built while `work` runs. */
function built(work: () => void): number {
  const own = Intl.DateTimeFormat;
  let n = 0;
  Intl.DateTimeFormat = new Proxy(own, { construct: (of, args) => (n++, Reflect.construct(of, args)), apply: (of, self, args) => (n++, Reflect.apply(of, self, args)) });
  try {
    work();
  } finally {
    Intl.DateTimeFormat = own;
  }
  return n;
}

test("R88: a kept formatter writes the words of a new one, in every zone and in turn", () => {
  for (const at of moments)
    for (const tz of ZONES) {
      const iso = new Date(at).toISOString();
      const time = anew("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }, at);
      const zone = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
      const [day, today] = [dayAnew(tz, at), dayAnew(tz, NOW)];
      const far = Math.abs(Date.parse(day) - Date.parse(today)) > 180 * 24 * HOUR;
      const words = anew("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) }, Date.parse(day));
      assert.equal(isoDay(tz).format(at), day);
      assert.equal(tzAbbr(tz, new Date(at)), zone);
      assert.equal(clockWithZone(iso, tz), `${time} ${zone}`);
      assert.equal(dayText(day, today), words);
      assert.equal(plainDate(day), anew("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }, Date.parse(day)));
      const near = { [today]: "Today", [dayAnew(tz, NOW + 24 * HOUR)]: "Tomorrow", [dayAnew(tz, NOW - 24 * HOUR)]: "Yesterday" }[day];
      assert.equal(dateTime(iso, tz, true), `${near ?? `${words},`} ${time} ${zone}`);
      assert.equal(dateOnly(iso, tz), near && near !== "Tomorrow" ? near : words);
      assert.equal(toLocalInput(iso, tz), `${day}T${anew("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }, at)}`);
    }
});

test("R88: two ways to write a moment are never mixed up, nor two zones", () => {
  const long = written("en-US", { weekday: "long" });
  const short = written("en-US", { weekday: "short" });
  const german = written("de-DE", { weekday: "long" });
  const at = Date.parse("2026-12-24T06:00:00Z");
  for (let i = 0; i < 2; i += 1) assert.deepEqual([long(LA).format(at), short(LA).format(at), german(LA).format(at), long("Asia/Manila").format(at), long("UTC").format(at)], ["Wednesday", "Wed", "Mittwoch", "Thursday", "Thursday"]);
  assert.equal(long(LA), long(LA));
  assert.notEqual(long(LA), long("UTC"));
});

test("R88: without a zone it follows this device, also when that changes zone", () => {
  const before = process.env.TZ;
  const iso = "2026-12-24T06:30:00Z";
  try {
    for (const [tz, words] of [["Asia/Manila", "2026-12-24T14:30"], [LA, "2026-12-23T22:30"], ["America/Phoenix", "2026-12-23T23:30"], ["Asia/Manila", "2026-12-24T14:30"]]) {
      process.env.TZ = tz;
      assert.equal(toLocalInput(iso), words);
      assert.equal(toLocalInput(iso, null), words);
      assert.equal(fromLocalInput(words)?.toISOString(), new Date(iso).toISOString());
      assert.equal(isoDay(undefined).format(new Date(iso)), words.slice(0, 10));
      // One with a zone does not move with the device, and no zone is Los Angeles where a User is asked for.
      assert.equal(toLocalInput(iso, "Asia/Kolkata"), "2026-12-24T12:00");
      assert.equal(dateTime(iso), "Today 10:30 PM");
    }
    // Two zones with one distance from UTC today part in summer.
    process.env.TZ = "America/Denver";
    assert.equal(toLocalInput("2026-07-01T12:00:00Z"), "2026-07-01T06:00");
    process.env.TZ = "America/Phoenix";
    assert.equal(toLocalInput("2026-07-01T12:00:00Z"), "2026-07-01T05:00");
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test("R88: a name that is no zone is Los Angeles, the first time and after", () => {
  const iso = "2026-12-24T06:30:00Z";
  for (const tz of ["Mars/Base", "Mars/Base", "", null, undefined]) {
    assert.equal(tzAbbr(tz, new Date(iso)), "PST");
    assert.equal(dateTime(iso, tz, true), "Today 10:30 PM PST");
  }
  for (let i = 0; i < 2; i += 1) assert.throws(() => isoDay("Mars/Base"), RangeError);
  assert.equal(etaWords(iso, "Mars/Base", true), "today at 10:30 PM PST");
  assert.equal(soonLabel("Mars/Base"), soonLabel(LA));
});

const ticket = (i: number): Task => ({ id: `t${i}`, number: i, status: "in_progress", title: "Order the sign", created_at: new Date(NOW - i * HOUR).toISOString(), promised: i % 3 ? new Date(NOW + (i - 4) * 24 * HOUR).toISOString().slice(0, 10) : null, eta: i % 4 ? null : new Date(NOW + (i - 3) * 20 * HOUR).toISOString() }) as unknown as Task;
const list = Array.from({ length: 30 }, (_, i) => ticket(i));
const places = (tz: string) => [...list].sort(byDue(tz, "Everett")).map((t) => JSON.stringify([t.id, ticketDue(t, tz, "Everett")]));

test("R88: a list of tickets that was shown once builds no formatter again", () => {
  const first = places(LA);
  assert.equal(built(() => assert.deepEqual(places(LA), first)), 0);
  assert.equal(built(() => dayAnew(LA, NOW)), 1);
});

test("R88: the next working day is right on every day of the year, also when the day turns while the page is open", () => {
  for (const tz of [LA, "Asia/Manila", "Australia/Lord_Howe", "Mars/Base"])
    for (let i = 0; i < 380; i += 1) {
      mock.timers.setTime(NOW + i * 23 * HOUR);
      const today = Date.parse(dayAnew(tz === "Mars/Base" ? LA : tz, Date.now()));
      const last = Math.max(today + 24 * HOUR, Date.parse(nextWorkDay(new Date(), tz)) - 24 * HOUR);
      const name = new Date(last + 24 * HOUR).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
      assert.equal(soonLabel(tz), last === today + 24 * HOUR ? "Due tomorrow" : `Due before ${name}`);
    }
  mock.timers.setTime(NOW);
});
