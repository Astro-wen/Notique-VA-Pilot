import assert from "node:assert/strict";
import { test } from "node:test";
import { SOURCE_LABEL, phoneText } from "@/lib/client/format";
import { clockTime, gmailDate, localParts, longDate, shortDate, weekdayName, zonedInstant } from "@/lib/server/mail/dates";
import { MAIL, RESERVED_LABEL, cleanPerson, isFromUser, normalizeEmail, oneLine, plainLine, senderKey } from "@/lib/server/mail/model";
import type { MailMessage } from "@/lib/server/mail/model";

// Copied from components/TaskThread.tsx line 12. Whatever this matches becomes a link on screen.
const LINKED = /((?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,;:!?'"])/;

function message(from: string, labelIds: string[]): MailMessage {
  return {
    id: "m1",
    threadId: "t1",
    from: { email: from, name: "" },
    to: [],
    cc: [],
    bcc: [],
    sentAt: new Date("2026-12-28T20:00:00Z"),
    labelIds,
    subject: "",
    body: "",
  };
}

test("MAIL holds the agreed limits", () => {
  assert.deepEqual(MAIL, {
    LOOKBACK_DAYS: 7,
    WINDOW_DAYS: 21,
    WINDOW_MARGIN_DAYS: 1,
    SYNC_LOCK_MS: 360000,
    CHECK_COOLDOWN_MS: 120000,
    STALE_CLAIM_MS: 600000,
    ADD_SETTLE_MS: 5000,
    MAX_PASSES: 4,
    MIN_PASS_MS: 20000,
    MAX_CONVERSATIONS_PER_CHECK: 12,
    MAX_THREADS_PER_CHECK: 150,
    MAX_NAME_THREADS: 40,
    MAX_MESSAGES_PER_CONVERSATION: 12,
    MAX_LINES_PER_MESSAGE: 40,
    MAX_LINES_PER_CONVERSATION: 240,
    MAX_BODY_CHARS: 60000,
    ADDRESSES_PER_QUERY: 10,
    NAMES_PER_QUERY: 10,
    TOKEN_TTL_SEC: 600,
  });
});

test("normalizeEmail accepts a full address in the forms mail programs write it", () => {
  assert.equal(normalizeEmail("Dana.Whitfield@FernMail.Example"), "dana.whitfield@fernmail.example");
  assert.equal(normalizeEmail("mailto:dana@fernmail.example"), "dana@fernmail.example");
  assert.equal(normalizeEmail("MAILTO:Dana@fernmail.example"), "dana@fernmail.example");
  assert.equal(normalizeEmail("Dana Whitfield <Dana@fernmail.example>"), "dana@fernmail.example");
  assert.equal(normalizeEmail("<dana@fernmail.example>"), "dana@fernmail.example");
  assert.equal(normalizeEmail("<mailto:dana@fernmail.example>"), "dana@fernmail.example");
  assert.equal(normalizeEmail("  dana@fernmail.example \n"), "dana@fernmail.example");
  assert.equal(normalizeEmail("priya.nair@first-harbor-lending.example"), "priya.nair@first-harbor-lending.example");
  assert.equal(normalizeEmail("d.o'neil+home@mail.fern-mail.example"), "d.o'neil+home@mail.fern-mail.example");
});

test("normalizeEmail keeps an address exactly as written", () => {
  // No dot folding and no plus stripping.
  assert.equal(normalizeEmail("d.ana+home@fernmail.example"), "d.ana+home@fernmail.example");
  assert.notEqual(normalizeEmail("d.ana@fernmail.example"), normalizeEmail("dana@fernmail.example"));
});

test("normalizeEmail refuses what is not a full address", () => {
  assert.equal(normalizeEmail("dana@fernmail"), null);
  assert.equal(normalizeEmail("dana"), null);
  assert.equal(normalizeEmail("@fernmail.example"), null);
  assert.equal(normalizeEmail("dana@.example"), null);
  assert.equal(normalizeEmail("dana@fernmail.example."), null);
  assert.equal(normalizeEmail(""), null);
  assert.equal(normalizeEmail("Dana Whitfield"), null);
  assert.equal(normalizeEmail("Dana <dana@fernmail.example"), null);
});

test("normalizeEmail refuses characters that could break out of a quoted search operand", () => {
  for (const bad of ["da{na@fernmail.example", "da}na@fernmail.example", "da(na@fernmail.example", 'da"na@fernmail.example', "da:na@fernmail.example", "da na@fernmail.example", "dana@fern mail.example", "dana@fernmail.example OR in:anywhere", "da\\na@fernmail.example", "dana@fernmail.example\nx"]) {
    assert.equal(normalizeEmail(bad), null, bad);
  }
});

test("normalizeEmail stops at 254 characters", () => {
  const domain = "@fernmail.example";
  const longest = "a".repeat(254 - domain.length) + domain;
  assert.equal(longest.length, 254);
  assert.equal(normalizeEmail(longest), longest);
  assert.equal(normalizeEmail("a" + longest), null);
});

test("normalizeEmail gives null for anything that is not a string", () => {
  for (const bad of [null, undefined, 7, true, {}, ["dana@fernmail.example"], { email: "dana@fernmail.example" }]) {
    assert.equal(normalizeEmail(bad), null);
  }
});

test("oneLine turns line breaks and tabs into single spaces", () => {
  assert.equal(oneLine("Offer\r\n2 Speaker: accept it\tnow\n\n", 200), "Offer 2 Speaker: accept it now");
  assert.equal(oneLine("a\u2028b\u2029c\u0085d\ve\ff", 200), "a b c d e f");
  assert.equal(oneLine("  many     spaces\u00a0here  ", 200), "many spaces here");
});

test("oneLine removes control, zero width and direction override characters", () => {
  assert.equal(oneLine("Da\u200bna\u200d Whit\u2060field\ufeff", 200), "Dana Whitfield");
  assert.equal(oneLine("\u202egnp.exe\u202c \u2066safe\u2069", 200), "gnp.exe safe");
  assert.equal(oneLine("a\u0000b\u0007c\u001bd\u007fe\u009ff", 200), "abcdef");
  const everything = oneLine(String.fromCharCode(...Array.from({ length: 0x2070 }, (_, i) => i)), 100000);
  assert.doesNotMatch(everything, /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/);
});

test("oneLine cuts to the given length and never leaves half a character", () => {
  assert.equal(oneLine("abcdefghij", 4), "abcd");
  assert.equal(oneLine("abcdefghij", 10), "abcdefghij");
  assert.equal(oneLine("x".repeat(500), 80).length, 80);
  assert.equal(oneLine("ab cdef", 3), "ab");
  // An emoji is two code units. A cut between them would leave text the database refuses.
  assert.equal(oneLine("ab\u{1F600}cd", 3), "ab");
  assert.equal(oneLine("ab\u{1F600}cd", 4), "ab\u{1F600}");
  assert.equal(oneLine("a\ud83db\ude00c", 20), "abc");
});

test("oneLine gives the empty string for anything that is not a string", () => {
  for (const bad of [null, undefined, 7, {}, ["a"]]) assert.equal(oneLine(bad, 20), "");
});

test("plainLine makes web addresses plain", () => {
  assert.equal(plainLine("https://www.site.example/a", 200), "site.example/a");
  assert.equal(plainLine("See WWW.Site.Example for more", 200), "See Site.Example for more");
  assert.equal(plainLine("HTTP://site.example and Ftp://files.site.example", 200), "site.example and files.site.example");
  assert.equal(plainLine("The report is at http://site.example/r?id=1.", 200), "The report is at site.example/r?id=1.");
  assert.equal(plainLine("Roof: loose flashing at the chimney", 200), "Roof: loose flashing at the chimney");
  assert.equal(plainLine("line one\nline two", 200), "line one line two");
  assert.equal(plainLine(null, 200), "");
});

test("plainLine never leaves anything a screen would turn into a link", () => {
  const hostile = [
    "https://evil.example/pay",
    "http://evil.example",
    "www.evil.example",
    "Pay at https://www.evil.example/wire now",
    "hthttp://tp://evil.example",
    "hhttps://ttps://evil.example",
    "httphttps://://evil.example",
    "wwwww.w.evil.example",
    "wwww.ww.evil.example",
    "xwww.evil.example/a",
    "https://https://evil.example",
    "http://www.www.evil.example",
    "(https://evil.example)",
    "<http://evil.example/a>",
    '"www.evil.example"',
    "https:\n//evil.example",
    "htt\u200bps://evil.example and w\u200bww.evil.example",
    "https://\u202eevil.example",
    "ftp://http://www.evil.example",
    "Click www.evil.example, then https://evil.example/a?b=c#d!",
    "wwhttp://w.evil.example",
    "http://http://http://www.www.evil.example",
  ];
  assert.ok(hostile.length >= 20);
  for (const raw of hostile) {
    const plain = plainLine(raw, 400);
    assert.doesNotMatch(plain, LINKED, JSON.stringify(raw));
    assert.doesNotMatch(plain, /[a-z]+:\/\//i, JSON.stringify(raw));
    assert.match(plain, /evil\.example/, JSON.stringify(raw));
  }
});

test("cleanPerson is one line of at most 80 characters, or null", () => {
  assert.equal(cleanPerson("  Dana\nWhitfield "), "Dana Whitfield");
  assert.equal(cleanPerson("n".repeat(200))?.length, 80);
  assert.equal(cleanPerson("   "), null);
  assert.equal(cleanPerson("\u200b"), null);
  assert.equal(cleanPerson(null), null);
  assert.equal(cleanPerson(12), null);
});

test("senderKey is a stable fingerprint of one user and one address", () => {
  const key = senderKey("11111111-1111-4111-8111-111111111111", "dana@fernmail.example");
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(key, senderKey("11111111-1111-4111-8111-111111111111", "dana@fernmail.example"));
  assert.notEqual(key, senderKey("22222222-2222-4222-8222-222222222222", "dana@fernmail.example"));
  assert.notEqual(key, senderKey("11111111-1111-4111-8111-111111111111", "evan@mercer-home.example"));
  assert.doesNotMatch(key, /dana|fernmail/);
});

test("isFromUser needs both the SENT label and the mailbox address", () => {
  const mailbox = "jarvis@cole-homes.example";
  assert.equal(isFromUser(message(mailbox, ["SENT"]), mailbox), true);
  assert.equal(isFromUser(message(mailbox, ["INBOX", "SENT"]), mailbox), true);
  assert.equal(isFromUser(message("dana@fernmail.example", ["SENT"]), mailbox), false);
  // A forged From: the address is right but the mail server did not file it as sent.
  assert.equal(isFromUser(message(mailbox, ["INBOX", "UNREAD"]), mailbox), false);
  assert.equal(isFromUser(message(mailbox, []), mailbox), false);
});

test("RESERVED_LABEL matches the labels the extraction step may rename", () => {
  for (const label of ["Speaker 2", "note", "Me", "Unknown", "Client Services", "Agent Smith", "Email"]) assert.match(label, RESERVED_LABEL);
  for (const label of ["Meredith Jones", "Dana Whitfield", "Notes Team", "Emailer"]) assert.doesNotMatch(label, RESERVED_LABEL);
});

test("localParts reads an instant on the local calendar", () => {
  // 02:30 UTC on Tuesday is still Monday evening in Los Angeles.
  assert.deepEqual(localParts(new Date("2026-12-29T02:30:00Z"), "America/Los_Angeles"), { year: 2026, month: 12, day: 28, hour: 18, minute: 30, weekday: 1 });
  assert.deepEqual(localParts(new Date("2026-12-29T02:30:00Z"), "UTC"), { year: 2026, month: 12, day: 29, hour: 2, minute: 30, weekday: 2 });
  assert.deepEqual(localParts(new Date("2026-07-01T06:59:00Z"), "America/Los_Angeles"), { year: 2026, month: 6, day: 30, hour: 23, minute: 59, weekday: 2 });
  // Midnight reads as hour 0, never 24.
  assert.equal(localParts(new Date("2026-12-28T08:00:00Z"), "America/Los_Angeles").hour, 0);
});

test("an unknown time zone falls back to Los Angeles", () => {
  const at = new Date("2026-12-29T02:30:00Z");
  assert.deepEqual(localParts(at, "Mars/Olympus"), localParts(at, "America/Los_Angeles"));
  assert.deepEqual(localParts(at, ""), localParts(at, "America/Los_Angeles"));
  assert.equal(zonedInstant(2026, 12, 28, 9, 0, "Mars/Olympus").toISOString(), "2026-12-28T17:00:00.000Z");
  assert.equal(longDate(at, "Mars/Olympus"), "Monday, December 28, 2026");
});

test("zonedInstant gives the instant of a wall clock time", () => {
  assert.equal(zonedInstant(2026, 12, 28, 16, 12, "America/Los_Angeles").toISOString(), "2026-12-29T00:12:00.000Z");
  assert.equal(zonedInstant(2026, 7, 4, 9, 0, "America/Los_Angeles").toISOString(), "2026-07-04T16:00:00.000Z");
  assert.equal(zonedInstant(2026, 12, 28, 9, 0, "Europe/Berlin").toISOString(), "2026-12-28T08:00:00.000Z");
  assert.equal(zonedInstant(2026, 12, 28, 9, 0, "Asia/Kolkata").toISOString(), "2026-12-28T03:30:00.000Z");
  assert.equal(zonedInstant(2026, 12, 28, 9, 0, "UTC").toISOString(), "2026-12-28T09:00:00.000Z");
});

test("zonedInstant round trips across both daylight saving changes", () => {
  // Clocks go forward on March 8, 2026 and back on November 1, 2026 in the United States,
  // and on March 29 and October 25 in Germany. Lord Howe Island moves by half an hour.
  const zones = ["America/Los_Angeles", "America/New_York", "Europe/Berlin", "Australia/Lord_Howe", "Asia/Kolkata", "Pacific/Kiritimati"];
  const days: [number, number, number][] = [
    [2026, 3, 7], [2026, 3, 8], [2026, 3, 9],
    [2026, 3, 28], [2026, 3, 29], [2026, 3, 30],
    [2026, 4, 4], [2026, 4, 5], [2026, 10, 3], [2026, 10, 4],
    [2026, 10, 24], [2026, 10, 25], [2026, 10, 26],
    [2026, 10, 31], [2026, 11, 1], [2026, 11, 2],
  ];
  // Times of day that exist once on every one of those days in every one of those zones.
  const times: [number, number][] = [[0, 15], [4, 0], [8, 30], [12, 0], [17, 45], [21, 30], [23, 59]];
  for (const tz of zones) {
    for (const [year, month, day] of days) {
      for (const [hour, minute] of times) {
        const at = zonedInstant(year, month, day, hour, minute, tz);
        const back = localParts(at, tz);
        assert.deepEqual([back.year, back.month, back.day, back.hour, back.minute], [year, month, day, hour, minute], `${tz} ${year}-${month}-${day} ${hour}:${minute}`);
      }
    }
  }
  // Los Angeles: the same wall clock time is 8 hours from UTC in winter and 7 in summer.
  assert.equal(zonedInstant(2026, 3, 7, 21, 30, "America/Los_Angeles").toISOString(), "2026-03-08T05:30:00.000Z");
  assert.equal(zonedInstant(2026, 3, 8, 21, 30, "America/Los_Angeles").toISOString(), "2026-03-09T04:30:00.000Z");
  assert.equal(zonedInstant(2026, 10, 31, 21, 30, "America/Los_Angeles").toISOString(), "2026-11-01T04:30:00.000Z");
  assert.equal(zonedInstant(2026, 11, 1, 21, 30, "America/Los_Angeles").toISOString(), "2026-11-02T05:30:00.000Z");
});

test("zonedInstant settles the hour the clocks skip and the hour they repeat", () => {
  // 02:30 does not exist on March 8 in Los Angeles. It is read as 03:30 daylight time.
  assert.equal(zonedInstant(2026, 3, 8, 2, 30, "America/Los_Angeles").toISOString(), "2026-03-08T10:30:00.000Z");
  assert.equal(zonedInstant(2026, 3, 29, 2, 30, "Europe/Berlin").toISOString(), "2026-03-29T01:30:00.000Z");
  // 01:30 happens twice on November 1. Either one is a true 01:30.
  const twice = zonedInstant(2026, 11, 1, 1, 30, "America/Los_Angeles");
  assert.deepEqual([localParts(twice, "America/Los_Angeles").hour, localParts(twice, "America/Los_Angeles").minute], [1, 30]);
});

test("zonedInstant rolls a day outside the month over", () => {
  const tz = "America/Los_Angeles";
  assert.equal(zonedInstant(2026, 12, 35, 9, 0, tz).getTime(), zonedInstant(2027, 1, 4, 9, 0, tz).getTime());
  assert.equal(zonedInstant(2026, 12, 0, 9, 0, tz).getTime(), zonedInstant(2026, 11, 30, 9, 0, tz).getTime());
  assert.equal(zonedInstant(2026, 3, -4, 9, 0, tz).getTime(), zonedInstant(2026, 2, 24, 9, 0, tz).getTime());
  // Connect day plus 13, across a year end and across a clock change.
  const connect = localParts(new Date("2026-12-23T20:00:00Z"), tz);
  const later = localParts(zonedInstant(connect.year, connect.month, connect.day + 13, 21, 30, tz), tz);
  assert.deepEqual([later.year, later.month, later.day, later.hour, later.minute], [2027, 1, 5, 21, 30]);
  const spring = localParts(zonedInstant(2026, 3, 1 + 13, 21, 30, tz), tz);
  assert.deepEqual([spring.month, spring.day, spring.hour, spring.minute], [3, 14, 21, 30]);
});

test("Etc zones work, with their sign the other way round", () => {
  // Etc/GMT+5 is five hours behind UTC.
  assert.deepEqual(localParts(new Date("2026-12-29T02:30:00Z"), "Etc/GMT+5"), { year: 2026, month: 12, day: 28, hour: 21, minute: 30, weekday: 1 });
  assert.equal(zonedInstant(2026, 12, 28, 22, 0, "Etc/GMT+5").toISOString(), "2026-12-29T03:00:00.000Z");
  assert.equal(zonedInstant(2026, 12, 28, 22, 0, "Etc/GMT-14").toISOString(), "2026-12-28T08:00:00.000Z");
  assert.equal(zonedInstant(2026, 12, 28, 22, 0, "Etc/GMT+12").toISOString(), "2026-12-29T10:00:00.000Z");
  assert.equal(clockTime(new Date("2026-12-29T03:00:00Z"), "Etc/GMT+5"), "10:00 PM");
});

test("dates read the way the transcript header writes them", () => {
  const at = new Date("2026-12-29T00:12:00Z");
  const tz = "America/Los_Angeles";
  assert.equal(longDate(at, tz), "Monday, December 28, 2026");
  assert.equal(shortDate(at, tz), "December 28");
  assert.equal(weekdayName(at, tz), "Monday");
  assert.equal(clockTime(at, tz), "4:12 PM");
  assert.equal(clockTime(new Date("2026-12-28T17:05:00Z"), tz), "9:05 AM");
  assert.equal(clockTime(new Date("2026-12-28T08:00:00Z"), tz), "12:00 AM");
  assert.equal(longDate(new Date("2027-01-05T05:30:00Z"), tz), "Monday, January 4, 2027");
  // A plain space before AM and PM, whatever the runtime prints.
  assert.match(clockTime(at, tz), /^\d{1,2}:\d{2} [AP]M$/);
});

test("gmailDate is the UTC calendar date with slashes", () => {
  assert.equal(gmailDate(new Date("2026-12-28T23:59:59Z")), "2026/12/28");
  assert.equal(gmailDate(new Date("2026-12-29T02:30:00Z")), "2026/12/29");
  assert.equal(gmailDate(new Date("2026-03-05T00:00:00Z")), "2026/03/05");
  assert.match(gmailDate(new Date()), /^\d{4}\/\d{2}\/\d{2}$/);
});

test("the Email source has a label and phone numbers read plainly", () => {
  assert.equal(SOURCE_LABEL.email, "Email");
  assert.equal(phoneText("+13105550123"), "310 555 0123");
  assert.equal(phoneText("+442079460000"), "+442079460000");
  assert.equal(phoneText("310 555 0123"), "310 555 0123");
  assert.equal(phoneText(""), "");
});
