import assert from "node:assert/strict";
import { test } from "node:test";
import { zonedInstant } from "@/lib/server/mail/dates";
import type { PracticeIdentity } from "@/lib/server/mail/model";
import { practiceMailbox } from "@/lib/server/mail/practice/content";
import type { PracticeMessage } from "@/lib/server/mail/practice/content";
import { QueryError, compileQuery } from "@/lib/server/mail/practice/query";

const TZ = "America/Los_Angeles";
const WHO: PracticeIdentity = {
  sub: "3f0c2a52-7d1e-4b8a-9c41-0d2f6a7b8c9d",
  email: "jarvis.cole@notique-test.example",
  name: "Jarvis Cole",
  tz: TZ,
  // 10:00 on Wednesday, December 23, 2026 in Los Angeles.
  t0: "2026-12-23T18:00:00.000Z",
  iat: 0,
  exp: 0,
};
/** 22:00 on a story day. Every message of that day is out by then. */
const evening = (day: number) => zonedInstant(2026, 12, 23 + day, 22, 0, TZ);

const EVERYTHING = practiceMailbox(WHO, evening(13)).flatMap((t) => t.messages);
const DAY_ONE = practiceMailbox(WHO, evening(0)).flatMap((t) => t.messages);

/** The keys of the messages a query finds, in alphabetical order. */
function found(query: string, messages: PracticeMessage[] = EVERYTHING, now: Date = evening(13)): string[] {
  const matches = compileQuery(query);
  return messages.filter((m) => matches(m, { now, tz: TZ })).map((m) => m.key).sort();
}

const DANA = ["dana-after-1", "dana-counter-1", "dana-inspection-1", "dana-showings-1", "dana-showings-3"];
const TO_DANA = ["dana-after-2", "dana-counter-2", "dana-showings-2"];
const SENT = ["dana-after-2", "dana-counter-2", "dana-showings-2", "dinner-1", "ellis-listing-2", "han-calloway-3", "mercer-closing-2", "mercer-inspection-3"];
const NEWS = ["news-1", "news-2", "news-3"];

function message(over: Partial<PracticeMessage>): PracticeMessage {
  return {
    id: "00000000000000aa",
    threadId: "00000000000000aa",
    key: "made-up",
    from: { name: "Dana Whitfield", email: "dana.whitfield@fernmail.example" },
    to: [{ name: "Jarvis Cole", email: WHO.email }],
    cc: [],
    at: zonedInstant(2026, 12, 23, 12, 0, TZ),
    subject: "Seeing the two townhomes",
    body: "Could we see 31 Alder Court?",
    fresh: "Could we see 31 Alder Court?",
    labelIds: ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
    ...over,
  };
}

test("an empty query matches everything", () => {
  assert.equal(found("").length, 36);
  assert.equal(found("   ").length, 36);
});

test("from: works by address, by name phrase and by part of a name", () => {
  assert.deepEqual(found('from:"dana.whitfield@fernmail.example"'), DANA);
  assert.deepEqual(found("from:dana.whitfield@fernmail.example"), DANA);
  // The name alone also finds her work address and the sender who only uses her name.
  const byName = [...DANA, "dana-work-1", "wire-1"].sort();
  assert.deepEqual(found('from:"Dana Whitfield"'), byName);
  assert.deepEqual(found("from:dana"), byName);
  assert.deepEqual(found("FROM:Whitfield"), byName);
  assert.deepEqual(found('from:"Priya Nair"'), ["mercer-loan-1", "mercer-loan-2", "mercer-loan-3"]);
});

test("to: and cc: look at their own recipients only", () => {
  const evan = '"evan.mercer@mercer-home.example"';
  assert.deepEqual(found(`to:${evan}`), ["mercer-inspection-3"]);
  // The lender writes to the user with the clients copied. Only cc: finds that mail through a client address.
  assert.deepEqual(found(`cc:${evan}`), ["mercer-closing-2", "mercer-inspection-2", "mercer-loan-1", "mercer-loan-2", "mercer-loan-3"]);
  assert.deepEqual(found(`to:${evan} from:priya`), []);
  assert.deepEqual(found(`cc:${evan} from:priya`), ["mercer-loan-1", "mercer-loan-2", "mercer-loan-3"]);
  assert.deepEqual(found('to:"dana.whitfield@fernmail.example"'), TO_DANA);
  // Nobody is ever a hidden recipient here.
  assert.deepEqual(found(`bcc:${evan}`), []);
});

test("whitespace means all of them", () => {
  assert.deepEqual(found("from:victor subject:Calloway"), ["han-accepted-1", "han-calloway-1", "han-calloway-2"]);
  assert.deepEqual(found("from:victor AND subject:Calloway"), ["han-accepted-1", "han-calloway-1", "han-calloway-2"]);
  assert.deepEqual(found("from:victor subject:quote"), ["landscape-1"]);
  assert.deepEqual(found("from:victor from:dana"), []);
});

test("OR means either, and only in upper case", () => {
  assert.deepEqual(found("from:tom OR from:coach"), ["coach-1", "tom-1"]);
  assert.deepEqual(found("from:tom OR from:coach OR from:news"), ["coach-1", ...NEWS, "tom-1"]);
  // In lower case it is just a word to look for.
  assert.deepEqual(found("from:tom or from:coach"), []);
  // Whitespace binds tighter than OR.
  assert.deepEqual(found("from:tom OR from:victor subject:quote"), ["landscape-1", "tom-1"]);
});

test("braces mean any one of the members", () => {
  assert.deepEqual(found('{from:"news@homefront-weekly.example" from:"d.ramirez@eastside-youth-soccer.example"}'), ["coach-1", ...NEWS]);
  assert.deepEqual(found("{from:tom from:coach} subject:snack"), ["coach-1"]);
  assert.deepEqual(found("{}"), []);
});

test("parentheses group", () => {
  assert.deepEqual(found("(from:evan OR from:natalie) -cc:natalie"), ["mercer-closing-1", "mercer-inspection-2"]);
  assert.deepEqual(found("(from:tom OR from:victor) subject:quote"), ["landscape-1"]);
  assert.deepEqual(found("((from:tom))"), ["tom-1"]);
});

test("a minus that touches a term turns it around", () => {
  assert.deepEqual(found('from:"Dana Whitfield" -from:fernmail'), ["dana-work-1", "wire-1"]);
  assert.deepEqual(found("-is:unread"), SENT);
  assert.deepEqual(found("-{is:unread from:dinner}"), SENT);
  assert.deepEqual(found("from:tom -(subject:lunch)"), []);
  // A minus standing alone means nothing.
  assert.deepEqual(found("from:tom - subject:lunch"), ["tom-1"]);
});

test("a quoted phrase and a plain word are looked for in the subject, the text and the people", () => {
  assert.deepEqual(found('"sewer scope"'), ["dana-inspection-1", "han-accepted-1", "han-calloway-2", "han-calloway-3"]);
  assert.deepEqual(found('"SEWER SCOPE" from:victor'), ["han-accepted-1", "han-calloway-2"]);
  assert.deepEqual(found("subject:\"Market Minute\""), NEWS);
  assert.deepEqual(found("Renee"), ["dana-after-1", "dana-after-2", "dana-counter-1", "dana-counter-2", "dana-showings-3"]);
  // A search of the text finds the newsletter that names the street. This is why our own queries never search text.
  assert.ok(found("Tamarack").includes("news-2"));
  assert.ok(found("Tamarack").includes("ellis-listing-1"));
  // A time of day is a word, not an operator.
  assert.deepEqual(found("10:30"), ["dana-showings-2", "dana-showings-3"]);
});

test("the queries the mail check sends compile and stay inside what they name", () => {
  const dana = "dana.whitfield@fernmail.example";
  const address = `{from:"${dana}" to:"${dana}" cc:"${dana}" bcc:"${dana}"} after:2026/12/15`;
  assert.deepEqual(found(address), [...DANA, ...TO_DANA].sort());
  const hyphen = "priya.nair@first-harbor-lending.example";
  assert.deepEqual(found(`{from:"${hyphen}" to:"${hyphen}" cc:"${hyphen}" bcc:"${hyphen}"} after:2026/12/15`), ["mercer-loan-1", "mercer-loan-2", "mercer-loan-3"]);
  assert.deepEqual(
    found('{from:"Dana Whitfield" from:"Evan Mercer" from:"Natalie Mercer" from:"Margaret Ellis" from:"Victor Han"} after:2026/12/15', DAY_ONE, evening(0)),
    ["dana-showings-1", "dana-showings-3", "ellis-listing-1", "han-calloway-1", "mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-4"],
  );
  // The date cuts.
  assert.deepEqual(found(address.replace("2026/12/15", "2026/12/30")), ["dana-counter-1", "dana-counter-2", "dana-inspection-1"]);
});

test("after: is inclusive from local midnight and before: is exclusive", () => {
  const midnight = message({ at: zonedInstant(2026, 12, 23, 0, 0, TZ) });
  const justBefore = message({ at: new Date(midnight.at.getTime() - 1000) });
  const context = { now: evening(0), tz: TZ };
  // Midnight in Los Angeles is 08:00 in UTC. A server that cut at UTC midnight would get these wrong.
  assert.equal(midnight.at.toISOString(), "2026-12-23T08:00:00.000Z");
  assert.equal(compileQuery("after:2026/12/23")(midnight, context), true);
  assert.equal(compileQuery("after:2026/12/23")(justBefore, context), false);
  assert.equal(compileQuery("before:2026/12/23")(midnight, context), false);
  assert.equal(compileQuery("before:2026/12/23")(justBefore, context), true);
  // The same day in another zone starts at another moment.
  assert.equal(compileQuery("after:2026/12/23")(justBefore, { now: evening(0), tz: "Etc/GMT-14" }), true);

  assert.deepEqual(found("after:2026/12/23 before:2026/12/24"), ["han-calloway-1", "mercer-inspection-4"]);
  assert.deepEqual(found("after:2026-12-23 before:2026-12-24"), ["han-calloway-1", "mercer-inspection-4"]);
  assert.deepEqual(found("newer:2026/12/23 older:2026/12/24"), ["han-calloway-1", "mercer-inspection-4"]);
  assert.deepEqual(found("before:2026/12/20"), ["dana-showings-1", "dana-showings-2"]);
  assert.equal(found("after:2026/12/19").length, 36);
  assert.equal(found("after:2027/1/6").length, 0);
});

test("after: and before: also take a time in epoch seconds", () => {
  const noon = zonedInstant(2026, 12, 23, 12, 0, TZ).getTime() / 1000;
  assert.deepEqual(found(`after:${noon} before:${noon + 86400}`), ["mercer-inspection-4", "mercer-loan-1", "ellis-listing-2"].sort());
});

test("newer_than: and older_than: count back from now", () => {
  assert.deepEqual(found("newer_than:2d", DAY_ONE, evening(0)), ["dinner-1", "ellis-listing-1", "han-calloway-1", "mercer-inspection-3", "mercer-inspection-4"]);
  assert.deepEqual(found("older_than:4d", DAY_ONE, evening(0)), ["dana-showings-1", "dana-showings-2"]);
  assert.equal(found("newer_than:1m").length, 36);
  assert.equal(found("newer_than:1y").length, 36);
  assert.equal(found("older_than:1m").length, 0);
  assert.deepEqual(found("newer_than:1d"), ["han-accepted-1"]);
});

test("in:, is:, label: and category: read the labels", () => {
  assert.deepEqual(found("in:sent"), SENT);
  assert.equal(found("in:inbox").length, 28);
  assert.equal(found("in:anywhere").length, 36);
  assert.deepEqual(found("in:trash"), []);
  assert.deepEqual(found("category:promotions"), NEWS);
  assert.equal(found("category:personal").length, 25);
  assert.deepEqual(found("label:category_promotions"), NEWS);
  assert.equal(found("label:inbox").length, 28);
  assert.equal(found("is:unread").length, 28);
  assert.deepEqual(found("is:read"), SENT);
  for (const never of ["is:starred", "is:important", "is:muted", "has:attachment", "has:drive"]) assert.deepEqual(found(never), [], never);
  assert.deepEqual(found("in:sent to:tom"), ["dinner-1"]);
});

test("an operator this mailbox does not know throws QueryError with its name", () => {
  for (const [query, name] of [["filename:pdf", "filename"], ["from:dana larger:5M", "larger"], ["list:info@example.com", "list"], ["{from:dana rfc822msgid:abc}", "rfc822msgid"], ["-deliveredto:me", "deliveredto"]]) {
    assert.throws(
      () => compileQuery(query),
      (err: unknown) => err instanceof QueryError && err.message === `Unsupported search operator: ${name}`,
      query,
    );
  }
});

test("a query that cannot be read throws QueryError and never matches by accident", () => {
  for (const query of ["(from:dana", "from:dana)", "{from:dana", "from:dana }", "OR from:dana", "from:dana OR", "from:(dana tom)", "after:someday", "after:2026/13/40", "newer_than:soon", "older_than:2w"]) {
    assert.throws(() => compileQuery(query), QueryError, query);
  }
});

test("a quote that is never closed runs to the end", () => {
  assert.deepEqual(found('from:"Tom Becker'), ["tom-1"]);
});
