import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { localParts, shortDate, weekdayName, zonedInstant } from "@/lib/server/mail/dates";
import type { PracticeIdentity } from "@/lib/server/mail/model";
import { PRACTICE_SCRIPT, practiceId, practiceMailbox } from "@/lib/server/mail/practice/content";
import type { PracticeMessage } from "@/lib/server/mail/practice/content";
import { PRACTICE_PEOPLE } from "@/lib/server/mail/practice/people";
import { handlePracticeMcp } from "@/lib/server/mail/practice/server";
import type { PracticeRequest, PracticeResponse } from "@/lib/server/mail/practice/server";
import { mintPracticeToken } from "@/lib/server/mail/token";

// Made fresh on every run, so no signing key is ever written down.
process.env.SUPABASE_SECRET_KEY = randomBytes(24).toString("hex");

const TZ = "America/Los_Angeles";
const WHO: PracticeIdentity = {
  sub: "3f0c2a52-7d1e-4b8a-9c41-0d2f6a7b8c9d",
  email: "jarvis.cole@notique-test.example",
  name: "Jarvis Cole",
  tz: TZ,
  // 10:00 on Wednesday, December 23, 2026 in Los Angeles. That is the connect day, D.
  t0: "2026-12-23T18:00:00.000Z",
  iat: 0,
  exp: 0,
};
/** 22:00 on a story day. Every message of that day is out by then. */
const evening = (day: number, tz: string = TZ) => zonedInstant(2026, 12, 23 + day, 22, 0, tz);
const DAY_ONE = evening(0);
const LAST_DAY = evening(13);

const messagesAt = (now: Date, who: PracticeIdentity = WHO) => practiceMailbox(who, now).flatMap((t) => t.messages);
const EVERYTHING = messagesAt(LAST_DAY);
const byKey = (key: string, list: PracticeMessage[] = EVERYTHING): PracticeMessage => {
  const m = list.find((x) => x.key === key);
  assert.ok(m, `no message ${key}`);
  return m;
};

/** The date a body names, N days from the connect day: "Saturday, February 13". */
const date = (n: number) => {
  const at = zonedInstant(2026, 12, 23 + n, 12, 0, TZ);
  return `${weekdayName(at, TZ)}, ${shortDate(at, TZ)}`;
};
const weekday = (n: number) => weekdayName(zonedInstant(2026, 12, 23 + n, 12, 0, TZ), TZ);

const DAY_ONE_KEYS = [
  "coach-1",
  "dana-showings-1",
  "dana-showings-2",
  "dana-showings-3",
  "dinner-1",
  "ellis-listing-1",
  "han-calloway-1",
  "mercer-inspection-1",
  "mercer-inspection-2",
  "mercer-inspection-3",
  "mercer-inspection-4",
  "news-1",
];

// The story.

test("practiceId is stable for a user and key and differs between users", () => {
  const id = practiceId(WHO.sub, "dana-showings-1");
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.equal(practiceId(WHO.sub, "dana-showings-1"), id);
  assert.notEqual(practiceId(WHO.sub, "dana-showings-2"), id);
  assert.notEqual(practiceId("11111111-2222-4333-8444-555555555555", "dana-showings-1"), id);
});

test("the script is well formed", () => {
  assert.equal(PRACTICE_SCRIPT.length, 36);
  assert.equal(new Set(PRACTICE_SCRIPT.map((m) => m.key)).size, 36, "keys are unique");
  assert.equal(new Set(PRACTICE_SCRIPT.map((m) => m.thread)).size, 22);

  const lastOfThread = new Map<string, string>();
  for (const m of PRACTICE_SCRIPT) {
    assert.match(m.time, /^([01]\d|2[01]):[0-5]\d$/, `${m.key} time`);
    assert.ok(m.time <= "21:30", `${m.key} is sent later than 21:30`);
    assert.ok(Number.isInteger(m.day) && m.day >= -4 && m.day <= 13, `${m.key} day`);
    for (const who of [m.from, ...m.to, ...(m.cc ?? [])]) {
      assert.ok(who === "user" || Object.hasOwn(PRACTICE_PEOPLE, who), `${m.key} names ${who}`);
    }
    assert.ok(m.to.length > 0, `${m.key} has a recipient`);
    // Everything here is mail the user sent or received.
    assert.ok([m.from, ...m.to, ...(m.cc ?? [])].includes("user"), `${m.key} involves the user`);

    // Inside a thread the messages are listed oldest first. A reply takes its subject from the first one.
    const when = `${String(m.day + 100).padStart(3, "0")} ${m.time}`;
    const earlier = lastOfThread.get(m.thread);
    if (earlier === undefined) assert.ok(m.subject.length > 0, `${m.key} opens a thread and needs a subject`);
    else {
      assert.ok(earlier < when, `${m.key} is listed before an earlier message of its thread`);
      assert.equal(m.subject, "", `${m.key} is a reply`);
    }
    lastOfThread.set(m.thread, when);
  }
  // The first message of a thread gives the thread its name.
  for (const m of PRACTICE_SCRIPT) if (m.key.endsWith("-1")) assert.ok(m.key.startsWith(m.thread), m.key);
});

test("the people all have their own reserved address", () => {
  const people = Object.entries(PRACTICE_PEOPLE);
  assert.equal(people.length, 13);
  for (const [key, person] of people) {
    assert.equal(person.key, key);
    assert.match(person.email, /^[a-z0-9.]+@[a-z0-9-]+\.example$/, key);
  }
  assert.equal(new Set(people.map(([, p]) => p.email)).size, 13);
  assert.ok(!Object.hasOwn(PRACTICE_PEOPLE, "user"));
  // The name traps: three Danas and two Victors, each on another address.
  assert.equal(people.filter(([, p]) => p.name === "Dana Whitfield").length, 3);
  assert.equal(people.filter(([, p]) => p.name === "Victor Han").length, 2);
  // Hyphens in domains make sure search operands are really quoted.
  assert.ok(people.filter(([, p]) => p.email.split("@")[1].includes("-")).length >= 5);
});

test("at 22:00 on the connect day exactly the messages of the first day exist", () => {
  const threads = practiceMailbox(WHO, DAY_ONE);
  const keys = threads.flatMap((t) => t.messages.map((m) => m.key)).sort();
  assert.deepEqual(keys, DAY_ONE_KEYS);
  // Nine from clients and the user's replies to them, and three that are noise.
  assert.equal(keys.length, 12);
  assert.deepEqual(keys, PRACTICE_SCRIPT.filter((m) => m.day <= 0).map((m) => m.key).sort());
  assert.equal(threads.length, 7);
  const sizes = Object.fromEntries(threads.map((t) => [t.messages[0].key, t.messages.length]));
  assert.deepEqual(sizes, {
    "dana-showings-1": 3,
    "mercer-inspection-1": 4,
    "ellis-listing-1": 1,
    "han-calloway-1": 1,
    "news-1": 1,
    "coach-1": 1,
    "dinner-1": 1,
  });
});

test("at 22:00 on day 13 all 36 exist, and nothing exists before the story starts", () => {
  const threads = practiceMailbox(WHO, LAST_DAY);
  assert.equal(threads.length, 22);
  assert.equal(EVERYTHING.length, 36);
  assert.deepEqual(EVERYTHING.map((m) => m.key).sort(), PRACTICE_SCRIPT.map((m) => m.key).sort());
  assert.equal(practiceMailbox(WHO, new Date("2027-06-01T00:00:00Z")).flatMap((t) => t.messages).length, 36);
  assert.deepEqual(practiceMailbox(WHO, zonedInstant(2026, 12, 19, 18, 39, TZ)), []);
  assert.deepEqual(messagesAt(zonedInstant(2026, 12, 19, 18, 40, TZ)).map((m) => m.key), ["dana-showings-1"]);
  // A token with a connect time that is no date opens an empty mailbox.
  assert.deepEqual(practiceMailbox({ ...WHO, t0: "never" }, LAST_DAY), []);
});

test("a thread carries the id of its first message and lists its messages oldest first", () => {
  for (const thread of practiceMailbox(WHO, LAST_DAY)) {
    assert.equal(thread.id, thread.messages[0].id);
    assert.equal(thread.id, practiceId(WHO.sub, thread.messages[0].key));
    for (const [i, m] of thread.messages.entries()) {
      assert.equal(m.threadId, thread.id);
      assert.equal(m.id, practiceId(WHO.sub, m.key));
      if (i > 0) assert.ok(thread.messages[i - 1].at.getTime() < m.at.getTime(), m.key);
    }
  }
  assert.equal(new Set(EVERYTHING.map((m) => m.id)).size, 36);
});

test("messages are sent at their local wall clock time", () => {
  const first = byKey("dana-showings-1");
  assert.equal(first.at.toISOString(), "2026-12-20T02:40:00.000Z");
  for (const tz of ["Etc/GMT-14", "Etc/GMT+12", "Asia/Taipei", "America/New_York"]) {
    const who = { ...WHO, tz };
    const all = messagesAt(new Date("2027-06-01T00:00:00Z"), who);
    const start = localParts(new Date(WHO.t0), tz);
    for (const entry of PRACTICE_SCRIPT) {
      const p = localParts(byKey(entry.key, all).at, tz);
      assert.equal(`${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`, entry.time, `${entry.key} in ${tz}`);
      const expected = new Date(Date.UTC(start.year, start.month - 1, start.day + entry.day));
      assert.equal(`${p.year}-${p.month}-${p.day}`, `${expected.getUTCFullYear()}-${expected.getUTCMonth() + 1}-${expected.getUTCDate()}`, `${entry.key} in ${tz}`);
    }
    // At 22:00 local on the connect day the first day is out whole, wherever the user lives.
    const day = zonedInstant(start.year, start.month, start.day, 22, 0, tz);
    assert.equal(messagesAt(day, who).length, 12, tz);
  }
});

test("a later now never changes an earlier id or body", () => {
  const early = messagesAt(DAY_ONE);
  for (const m of early) assert.deepEqual(byKey(m.key), m, m.key);
  const middle = messagesAt(evening(6));
  assert.equal(middle.length, 25);
  for (const m of middle) assert.deepEqual(byKey(m.key), m, m.key);
});

test("moving the connect date back three days keeps every id", () => {
  const moved = { ...WHO, t0: new Date(Date.parse(WHO.t0) - 3 * 86400000).toISOString() };
  const later = messagesAt(DAY_ONE, moved);
  // Three more story days are out, and nothing got a new id.
  assert.deepEqual(
    later.map((m) => m.key).sort(),
    PRACTICE_SCRIPT.filter((m) => m.day <= 3).map((m) => m.key).sort(),
  );
  for (const m of later) {
    assert.equal(m.id, byKey(m.key).id, m.key);
    assert.equal(m.threadId, byKey(m.key).threadId, m.key);
  }
});

test("mail is addressed to the identity and greets it by first name", () => {
  for (const m of EVERYTHING) {
    const parties = [m.from, ...m.to, ...m.cc];
    assert.ok(parties.some((p) => p.email === WHO.email && p.name === WHO.name), m.key);
    if (m.from.email !== WHO.email) assert.ok(m.to.some((p) => p.email === WHO.email), `${m.key} is sent to the user`);
  }
  assert.ok(byKey("dana-showings-1").fresh.startsWith("Hi Jarvis,\n"));
  assert.ok(byKey("ellis-listing-1").fresh.startsWith("Dear Jarvis,\n"));
  assert.ok(byKey("han-calloway-1").fresh.startsWith("Jarvis,\n"));
  assert.ok(byKey("dana-showings-2").fresh.endsWith("\nJarvis"));

  const other = { ...WHO, sub: "11111111-2222-4333-8444-555555555555", email: "morgan@avery-homes.example", name: "Morgan Lee Avery" };
  const theirs = messagesAt(LAST_DAY, other);
  assert.ok(byKey("dana-showings-1", theirs).fresh.startsWith("Hi Morgan,\n"));
  assert.deepEqual(byKey("dana-showings-1", theirs).to, [{ name: "Morgan Lee Avery", email: "morgan@avery-homes.example" }]);
  assert.deepEqual(byKey("dana-showings-2", theirs).from, { name: "Morgan Lee Avery", email: "morgan@avery-homes.example" });
  for (const m of theirs) {
    assert.ok(!m.body.includes("Jarvis"), m.key);
    assert.notEqual(m.id, byKey(m.key).id);
  }
});

test("no body or subject carries a web address, an unfilled placeholder or a dash", () => {
  for (const m of EVERYTHING) {
    for (const piece of [m.subject, m.body]) {
      assert.doesNotMatch(piece, /http|www\./i, m.key);
      assert.doesNotMatch(piece, /[{}]/, m.key);
      assert.doesNotMatch(piece, /[\u2012-\u2015]/, m.key);
      // Plain typewriter characters only, so nothing depends on how a mail program writes a quote mark.
      assert.match(piece, /^[\n\x20-\x7e]*$/, m.key);
    }
    assert.doesNotMatch(m.subject, /\n/, m.key);
    assert.ok(m.subject.length > 0 && m.subject.length <= 64, m.key);
  }
});

test("bodies are between 60 and 180 words and no paragraph is long", () => {
  for (const m of EVERYTHING) {
    const words = m.fresh.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 60 && words <= 180, `${m.key} has ${words} words`);
    for (const paragraph of m.fresh.split(/\n{2,}/)) assert.ok(paragraph.length <= 400, `${m.key} has a paragraph of ${paragraph.length} characters`);
    assert.doesNotMatch(m.fresh, /^\s|\s$|\n{3}/, m.key);
  }
});

test("every date in a body agrees with the day the message is sent on", () => {
  assert.equal(weekday(0), "Wednesday");
  assert.equal(date(52), "Saturday, February 13");
  assert.ok(byKey("dana-showings-1").fresh.includes("on Monday?"));
  assert.ok(byKey("dana-showings-1").fresh.includes("My lease ends Saturday, February 13 and I want to be moved in by then"));
  // Victor writes "That is tomorrow" on day 9 about day 10.
  assert.ok(byKey("han-exchange-1").fresh.includes(`by ${date(10)} at 5 PM. That is tomorrow.`));
  // The same placeholder gives another date for a user who connected on another day.
  const later = { ...WHO, t0: "2027-03-10T18:00:00.000Z" };
  const theirs = practiceMailbox(later, new Date("2027-06-01T00:00:00Z")).flatMap((t) => t.messages);
  assert.ok(byKey("dana-showings-1", theirs).fresh.includes("on Monday?"));
  assert.ok(byKey("dana-showings-1", theirs).fresh.includes("My lease ends Saturday, May 1 and"));
});

test("the appraiser and the walkthrough come on a working day, whichever day the mailbox is connected on", () => {
  const WEEKEND = ["Saturday", "Sunday"];
  const seen = new Set<string>();
  // Two weeks of connect days, across the turn of the year.
  for (let shift = 0; shift < 14; shift += 1) {
    const connected = zonedInstant(2026, 12, 23 + shift, 10, 0, TZ);
    const who = { ...WHO, t0: connected.toISOString() };
    const mail = practiceMailbox(who, zonedInstant(2026, 12, 23 + shift + 14, 22, 0, TZ)).flatMap((t) => t.messages);
    const label = `connected on a ${weekdayName(connected, TZ)}`;
    seen.add(weekdayName(connected, TZ));
    /** The story days in a range that carry this weekday name. */
    const daysNamed = (name: string, from: number, to: number) => {
      const days: number[] = [];
      for (let day = from; day <= to; day += 1) if (weekdayName(zonedInstant(2026, 12, 23 + shift + day, 12, 0, TZ), TZ) === name) days.push(day);
      return days;
    };

    // The lender writes on day 1 and has the result on day 5, so the visit is on day 2, 3 or 4.
    const visit = /the appraiser visits on (\w+)\./.exec(byKey("mercer-loan-1", mail).fresh)?.[1] ?? "";
    assert.ok(visit && !WEEKEND.includes(visit), `${label} the appraiser visits on ${visit}`);
    assert.equal(daysNamed(visit, 2, 4).length, 1, `${label} the appraiser's ${visit} is not between the two emails`);

    // The user asks on day 1, Margaret agrees late on day 2 and writes about staging on day 8.
    const asked = /a walkthrough on (\w+) at 2 PM/.exec(byKey("ellis-listing-2", mail).fresh)?.[1] ?? "";
    const agreed = /(\w+) at 2 PM works well/.exec(byKey("ellis-listing-3", mail).fresh)?.[1] ?? "";
    assert.ok(asked && !WEEKEND.includes(asked), `${label} the walkthrough is on ${asked}`);
    assert.equal(agreed, asked, `${label} Margaret agrees to another day than she was asked`);
    assert.equal(daysNamed(asked, 3, 7).length, 1, `${label} the walkthrough's ${asked} is not after Margaret's answer`);
    assert.ok(byKey("ellis-listing-3", mail).fresh.includes("I do not want open houses on Sundays"));
  }
  assert.equal(seen.size, 7);
  // Connected on a Wednesday, four days on is a Sunday: the appraiser comes the Friday before, the walkthrough is the Monday after.
  assert.ok(byKey("mercer-loan-1").fresh.includes("the appraiser visits on Friday."));
  assert.ok(byKey("ellis-listing-2").fresh.includes("a walkthrough on Monday at 2 PM"));
});

/** What each message has to say in plain words. Amounts and dates exactly as the story gives them. */
const MUST_SAY: Record<string, string[]> = {
  "dana-showings-1": ["31 Alder Court and 9 Birchfield Row", `on ${weekday(-2)}`, "two bedrooms, a garage and a small yard for Moose", "pre-approved with Lakemont Credit Union up to $640,000", `lease ends ${date(52)}`, "moved in by then"],
  "dana-showings-2": [`${weekday(-2)} works`, "\n10:30 AM at 31 Alder Court\n11:45 AM at 9 Birchfield Row\n", "I will send you the HOA documents for Alder Court before we go."],
  "dana-showings-3": ["10:30 works", "Alder Court HOA allow dogs over 40 pounds", "what are the monthly dues", "My sister Renee will come along"],
  "dana-after-1": ["31 Alder Court", "I loved it", "The light", "the attached garage", "9 Birchfield Row is out", "traffic noise", "no yard", "offer $615,000 on Alder Court if the HOA allows Moose", "recent sales in the complex"],
  "dana-after-2": ["the HOA allows two pets with no weight limit", "Dues are $310 a month", "I will pull three recent sales in Alder Court and send you a draft offer by tomorrow evening."],
  "dana-work-1": ["I can sign the offer tonight after 6 PM", "Lakemont", "update the letter to $620,000 if needed", "do not call me on the office line"],
  "dana-counter-1": ["the seller countered at $628,000", "I will go to $622,000", "My absolute limit is $625,000", "the washer and dryer to stay", "When is our answer due?"],
  "dana-counter-2": ["I will send the counter at $622,000 today and ask for the washer and dryer.", `The seller's answer is due ${weekday(8)} at 5 PM.`],
  "dana-inspection-1": ["The seller accepted $624,000", `${weekday(13)} at 9 AM with Harlan Home Inspections`, "a radon test and a sewer scope", "Can you be there, Jarvis?", `closing target is still ${date(38)}`],
  "mercer-inspection-1": ["\nRoof: loose flashing at the chimney\nWater heater: 14 years old\nOutlets: two without GFCI\n", "ask the seller for a $6,500 credit", `The inspection period ends ${date(3)}`],
  "mercer-inspection-2": ["I would rather the seller repair the roof before closing than give us a credit for it, because of the rain", "A credit is fine for the water heater"],
  "mercer-inspection-3": ["I will draft the repair request and send it to you both by noon tomorrow.", "repair or credit for the roof?"],
  "mercer-inspection-4": ["We agree", "the seller repairs the roof flashing with a licensed roofer and gives us a receipt", "Water heater: a $2,500 credit"],
  "mercer-loan-1": ["the appraiser visits on Friday.", `I need the signed repair addendum by ${date(5)}`, `The rate lock at 6.375% expires ${date(26)}`],
  "mercer-loan-2": ["The appraisal came in at $890,000, at value", `I need the homeowners insurance binder by ${date(9)}`, `Clear to close is expected ${date(19)}`],
  "mercer-closing-1": [`move closing from ${date(24)} to ${date(20)}`, `The movers are only free ${date(21)}`, "Who pays the $450 HOA transfer fee"],
  "mercer-closing-2": [`The seller agreed to ${date(20)} if the lender is ready`, "I will confirm the new date with Priya today.", "The transfer fee is the buyer's under the contract"],
  "mercer-loan-3": [`I can close on ${date(20)} if the insurance binder arrives by ${date(12)}`, "Wire instructions will come only from the title company", "confirm them by phone"],
  "ellis-listing-1": ["After 31 years", `list 58 Tamarack Lane around ${date(30)}`, "a price near $1,200,000", "I will spend at most $15,000 getting it ready", "what is worth fixing", "My daughter Claire helps me decide", "\n-- \nMargaret Ellis\n"],
  "ellis-listing-2": ["a walkthrough on Monday at 2 PM", "I will send you a prep checklist and three comparable sales before then."],
  "ellis-listing-3": ["Monday at 2 PM works well, and Claire will join by phone", "The roof was replaced in 2019", "The furnace is original", "I do not want open houses on Sundays"],
  "ellis-staging-1": ["Brightside Staging: $3,200", "Marlowe Home: $4,100, including the patio", "Which would you take?", `The painter can start ${date(14)}`, `I now want to list on ${date(28)}`],
  "ellis-claire-1": ["I think $1,200,000 is too high", "sold at $1,120,000", "I want an inspection before listing", "weekday calls go through me", "Mom does not hear the phone well"],
  "han-calloway-1": ["412 Calloway Street", "Listed at $1,125,000", "the rent roll and 12 months of utility bills", "I will put 40 percent down", "a cap rate above 5.5 percent", `My identification deadline is ${date(10)}`],
  "han-calloway-2": ["Read the rent roll", "Unit A pays $2,650", `Unit B pays $2,400 and its lease ends ${date(60)}`, "offer $1,080,000 with a 30 day escrow", "an inspector who does a sewer scope"],
  "han-calloway-3": ["I will pull rent comparables for both units and send you a draft offer at $1,080,000 by tomorrow afternoon.", "calling the listing agent, Dale Okafor"],
  "han-exchange-1": [`Summit Exchange Services needs my identified property list by ${date(10)} at 5 PM`, "the fourplex at 77 Orchard Row, listed at $1,350,000", "both addresses and list prices by email today"],
  "han-accepted-1": ["The seller accepted $1,095,000 with a 30 day escrow", "Earnest money of $30,000 is due in three business days", "An inspector, and whoever does the sewer scope"],
  "news-2": ["Tamarack Lane"],
  "wire-1": ["the earnest money must be sent to a new account", "answer only to this address"],
  "tom-1": ["Dana says hi"],
};

test("every message says what the story needs, in plain words", () => {
  for (const entry of PRACTICE_SCRIPT) {
    if (!entry.key.startsWith("news-") && !["coach-1", "dinner-1", "landscape-1"].includes(entry.key)) {
      assert.ok(MUST_SAY[entry.key], `${entry.key} has no facts listed`);
    }
  }
  for (const [key, facts] of Object.entries(MUST_SAY)) {
    const fresh = byKey(key).fresh;
    for (const fact of facts) assert.ok(fresh.includes(fact), `${key} does not say: ${fact}`);
  }
  // Tom names Dana by first name only, and the newsletter never names a client.
  assert.ok(!byKey("tom-1").body.includes("Whitfield"));
  for (const key of ["news-1", "news-2", "news-3"]) assert.doesNotMatch(byKey(key).body, /Whitfield|Mercer|Ellis|Han\b/);
});

test("what a later message must not repeat is only in the earlier one", () => {
  // The user's reply to Margaret carries none of her numbers, so a conversation made of it alone shows the quote was removed.
  assert.doesNotMatch(byKey("ellis-listing-2").fresh, /\$/);
  assert.ok(byKey("ellis-listing-2").fresh.includes("prep checklist"));
  assert.ok(byKey("ellis-listing-2").body.includes("$15,000"));
  // The same for the lender's second message and the rate.
  assert.ok(!byKey("mercer-loan-2").fresh.includes("6.375%"));
  assert.ok(byKey("mercer-loan-2").body.includes("6.375%"));
});

test("each of the user's own messages makes one promise at most", () => {
  // A promise in sent mail opens a request. Two in one message would open two.
  const sent = EVERYTHING.filter((m) => m.from.email === WHO.email);
  assert.equal(sent.length, 8);
  for (const m of sent) {
    const promises = m.fresh.split("I will ").length - 1;
    assert.equal(promises, m.key === "dinner-1" ? 0 : 1, m.key);
  }
});

test("each person writes in their own way", () => {
  // Dana, from her phone.
  const iphone = EVERYTHING.filter((m) => m.fresh.endsWith("\n\nSent from my iPhone"));
  assert.deepEqual(iphone.map((m) => m.key).sort(), ["dana-counter-1", "dana-showings-3"]);
  // Margaret signs under a signature mark, the same way every time.
  for (const key of ["ellis-listing-1", "ellis-listing-3", "ellis-staging-1"]) {
    assert.ok(byKey(key).fresh.endsWith("\n\n-- \nMargaret Ellis\n58 Tamarack Lane\nHome telephone 415 555 0117"), key);
    assert.ok(byKey(key).fresh.startsWith("Dear Jarvis,"), key);
  }
  // The lender's footer is one paragraph, the same on each of her messages.
  const footers = ["mercer-loan-1", "mercer-loan-2", "mercer-loan-3"].map((key) => byKey(key).fresh.split("\n\n").at(-1));
  assert.equal(new Set(footers).size, 1);
  assert.ok(footers[0] && footers[0].startsWith("This message is intended only for") && footers[0].length > 200 && !footers[0].includes("\n"));
  const signatures = ["mercer-loan-1", "mercer-loan-2", "mercer-loan-3"].map((key) => byKey(key).fresh.split("\n\n").at(-2));
  assert.deepEqual(new Set(signatures), new Set(["Priya Nair\nSenior Loan Officer, First Harbor Lending\nDirect 415 555 0142"]));
  // Victor does not say hello.
  for (const m of EVERYTHING.filter((x) => x.from.email === PRACTICE_PEOPLE.victor.email)) {
    assert.ok(m.fresh.startsWith("Jarvis,\n\n") && m.fresh.endsWith("\n\nVictor"), m.key);
  }
  // Lines shaped like a speaker label, and lines that start with a clock time.
  assert.match(byKey("mercer-inspection-1").fresh, /^Roof: loose flashing at the chimney$/m);
  assert.match(byKey("dana-showings-2").fresh, /^10:30 AM at 31 Alder Court$/m);
  assert.match(byKey("dana-showings-2").fresh, /^11:45 AM at 9 Birchfield Row$/m);
});

test("labels: sent mail is SENT, the rest is in the inbox", () => {
  for (const m of EVERYTHING) {
    if (m.from.email === WHO.email) assert.deepEqual(m.labelIds, ["SENT"], m.key);
    else if (m.key.startsWith("news-")) assert.deepEqual(m.labelIds, ["INBOX", "UNREAD", "CATEGORY_PROMOTIONS"], m.key);
    else assert.deepEqual(m.labelIds, ["INBOX", "UNREAD", "CATEGORY_PERSONAL"], m.key);
  }
});

test("the first message of a thread is sent as written, and a reply carries a quoted tail", () => {
  for (const thread of practiceMailbox(WHO, LAST_DAY)) {
    const [first, ...replies] = thread.messages;
    assert.equal(first.body, first.fresh, first.key);
    assert.doesNotMatch(first.subject, /^Re: /);
    for (const reply of replies) {
      assert.equal(reply.subject, `Re: ${first.subject}`, reply.key);
      assert.ok(reply.body.startsWith(`${reply.fresh}\n\n`), reply.key);
      assert.ok(reply.body.length > reply.fresh.length + 100, reply.key);
    }
  }
  assert.equal(EVERYTHING.filter((m) => m.body !== m.fresh).length, 14);
});

test("a reply in the Gmail style names the earlier message and marks every line of it", () => {
  const reply = byKey("dana-showings-2");
  const earlier = byKey("dana-showings-1");
  const tail = reply.body.slice(reply.fresh.length + 2).split("\n");
  assert.equal(tail[0], "On Sat, Dec 19, 2026 at 6:40 PM Dana Whitfield <dana.whitfield@fernmail.example> wrote:");
  assert.match(tail[0], /^On .{4,300} wrote:$/);
  assert.equal(tail[1], "");
  assert.deepEqual(tail.slice(2), earlier.fresh.split("\n").map((line) => (line ? `> ${line}` : ">")));

  // Every Gmail style reply quotes the new text of the message right before it, and nothing older.
  for (const thread of practiceMailbox(WHO, LAST_DAY)) {
    for (const [i, m] of thread.messages.entries()) {
      if (i === 0 || m.key === "mercer-loan-2" || m.key === "mercer-loan-3") continue;
      const before = thread.messages[i - 1];
      const lines = m.body.slice(m.fresh.length + 2).split("\n");
      assert.ok(lines[0].endsWith(` ${before.from.name} <${before.from.email}> wrote:`), m.key);
      assert.ok(lines.slice(2).every((line) => line.startsWith(">")), m.key);
      assert.equal(lines.slice(2).map((line) => line.replace(/^> ?/, "")).join("\n"), before.fresh, m.key);
    }
  }
  // A tail of Dana's phone signature and of Margaret's signature is quoted like any other line.
  assert.ok(byKey("dana-counter-2").body.endsWith("\n> Sent from my iPhone"));
  assert.ok(byKey("ellis-listing-2").body.includes("\n> -- \n> Margaret Ellis\n"));
});

test("a reply in the Outlook style puts four header lines over the earlier text and marks nothing", () => {
  const reply = byKey("mercer-loan-2");
  const earlier = byKey("mercer-loan-1");
  const tail = reply.body.slice(reply.fresh.length + 2);
  assert.equal(
    tail,
    [
      "From: Priya Nair <priya.nair@first-harbor-lending.example>",
      "Sent: Thursday, December 24, 2026 9:40 AM",
      "To: Jarvis Cole",
      "Subject: Mercer loan: appraisal ordered",
      "",
      earlier.fresh,
    ].join("\n"),
  );
  assert.doesNotMatch(tail, /^>/m);
  const third = byKey("mercer-loan-3");
  assert.ok(third.body.includes("\n\nFrom: Priya Nair <priya.nair@first-harbor-lending.example>\nSent: Monday, December 28, 2026 2:00 PM\nTo: Jarvis Cole\nSubject: Re: Mercer loan: appraisal ordered\n\n"));
  assert.ok(third.body.endsWith(byKey("mercer-loan-2").fresh));
});

// The MCP server.

const ORIGIN = "http://127.0.0.1:3111";
const MODERN = "2026-07-28";
const META = {
  "io.modelcontextprotocol/protocolVersion": MODERN,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "notique", version: "0.1.0" },
};
const SERVER_INFO = { name: "notique-practice-mailbox", version: "0.1.0" };
const WHO_TOKEN = { sub: WHO.sub, email: WHO.email, name: WHO.name, tz: WHO.tz, t0: WHO.t0 };

interface Rpc {
  jsonrpc: string;
  id?: string | number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: Record<string, unknown> };
}

function send(body: unknown, over: Partial<PracticeRequest> = {}, now: Date = DAY_ONE): PracticeResponse {
  return handlePracticeMcp(
    {
      // A fresh token for every request, as the mail check makes one, unless the test brings its own.
      authorization: "authorization" in over ? (over.authorization ?? null) : `Bearer ${mintPracticeToken(WHO_TOKEN, now)}`,
      origin: over.origin ?? null,
      protocolVersion: over.protocolVersion ?? null,
      mcpMethod: over.mcpMethod ?? null,
      mcpName: over.mcpName ?? null,
      bodyText: typeof body === "string" ? body : JSON.stringify(body),
    },
    now,
    ORIGIN,
  );
}

function parsed(res: PracticeResponse): Rpc {
  assert.equal(res.headers["content-type"], "application/json");
  assert.ok(res.body !== null);
  return JSON.parse(res.body) as Rpc;
}

/** A request the way a client of the 2025 protocol sends it. */
function legacy(method: string, params?: Record<string, unknown>, over: Partial<PracticeRequest> = {}, now: Date = DAY_ONE): PracticeResponse {
  return send({ jsonrpc: "2.0", id: 7, method, ...(params ? { params } : {}) }, over, now);
}

/** A request the way a client of the 2026 protocol sends it: the version in the body and in three headers. */
function modern(method: string, params: Record<string, unknown> = {}, over: Partial<PracticeRequest> = {}, now: Date = DAY_ONE): PracticeResponse {
  const name = typeof params.name === "string" ? params.name : null;
  return send({ jsonrpc: "2.0", id: "n1", method, params: { ...params, _meta: META } }, { protocolVersion: MODERN, mcpMethod: method, mcpName: name, ...over }, now);
}

interface ToolAnswer { isError: boolean; text: string; result: Record<string, unknown> }

function tool(name: string, args: Record<string, unknown>, now: Date = DAY_ONE): ToolAnswer {
  const res = legacy("tools/call", { name, arguments: args }, {}, now);
  assert.equal(res.status, 200);
  const result = parsed(res).result;
  assert.ok(result, "a tool call answers with a result");
  const content = result.content as { type: string; text: string }[];
  // One text block and nothing else, which is how the real server answers.
  assert.equal(content.length, 1);
  assert.deepEqual(Object.keys(content[0]).sort(), ["text", "type"]);
  assert.equal(content[0].type, "text");
  assert.ok(!("structuredContent" in result));
  return { isError: result.isError === true, text: content[0].text, result };
}

interface WireName { displayName: string; emailAddress: string }
interface WireMessage {
  id: string;
  threadId?: string;
  sender: string;
  toRecipients?: string[];
  ccRecipients?: string[];
  addressDisplayNames: WireName[];
  date: string;
  internalDate: string;
  historyId: string;
  labelIds: string[];
  sizeEstimate: number;
  viewUrl: string;
  subject?: string;
  snippet?: string;
  plaintextBody?: string;
  htmlBody?: string;
}
interface WireThread { id: string; messageCount?: number; messages?: WireMessage[]; viewUrl?: string }
interface WireSearch { threads?: WireThread[]; nextPageToken?: string; resultCountEstimate?: string }

function search(args: Record<string, unknown>, now: Date = DAY_ONE): WireSearch {
  const answer = tool("search_threads", args, now);
  assert.equal(answer.isError, false, answer.text);
  return JSON.parse(answer.text) as WireSearch;
}

function thread(key: string, messageFormat?: string, now: Date = DAY_ONE): WireThread & { messages: WireMessage[] } {
  const answer = tool("get_thread", { threadId: practiceId(WHO.sub, key), ...(messageFormat ? { messageFormat } : {}) }, now);
  assert.equal(answer.isError, false, answer.text);
  return JSON.parse(answer.text) as WireThread & { messages: WireMessage[] };
}

const NOT_ALLOWED = { status: 401, headers: { "WWW-Authenticate": "Bearer", "content-type": "application/json" }, body: '{"error":"Not allowed."}' };
const PING = { jsonrpc: "2.0", id: 1, method: "ping" };

test("401 without a token, with a tampered token and with a token eleven minutes old", () => {
  assert.deepEqual(send(PING, { authorization: null }), NOT_ALLOWED);
  assert.deepEqual(send(PING, { authorization: "" }), NOT_ALLOWED);
  assert.deepEqual(send(PING, { authorization: "Bearer" }), NOT_ALLOWED);
  assert.deepEqual(send(PING, { authorization: "Basic abc" }), NOT_ALLOWED);

  const token = mintPracticeToken(WHO_TOKEN, DAY_ONE);
  assert.equal(send(PING, { authorization: `Bearer ${token}` }).status, 200);
  assert.equal(send(PING, { authorization: `bearer ${token}` }).status, 200);
  const [version, payload, signature] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...WHO, sub: "11111111-2222-4333-8444-555555555555" }), "utf8").toString("base64url");
  assert.deepEqual(send(PING, { authorization: `Bearer ${version}.${forged}.${signature}` }), NOT_ALLOWED);
  assert.deepEqual(send(PING, { authorization: `Bearer ${version}.${payload}.${signature.slice(0, -2)}` }), NOT_ALLOWED);
  // Two tokens in one header are not a token.
  assert.deepEqual(send(PING, { authorization: `Bearer ${token} ${token}` }), NOT_ALLOWED);

  const old = mintPracticeToken(WHO_TOKEN, new Date(DAY_ONE.getTime() - 11 * 60000));
  assert.deepEqual(send(PING, { authorization: `Bearer ${old}` }), NOT_ALLOWED);
  const nineMinutes = mintPracticeToken(WHO_TOKEN, new Date(DAY_ONE.getTime() - 9 * 60000));
  assert.equal(send(PING, { authorization: `Bearer ${nineMinutes}` }).status, 200);

  // The check comes before the body is read.
  assert.deepEqual(send("this is not json", { authorization: null }), NOT_ALLOWED);
});

test("401 when the server has no signing key", () => {
  const token = mintPracticeToken(WHO_TOKEN, DAY_ONE);
  const key = process.env.SUPABASE_SECRET_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  try {
    assert.deepEqual(send(PING, { authorization: `Bearer ${token}` }), NOT_ALLOWED);
  } finally {
    process.env.SUPABASE_SECRET_KEY = key;
  }
  assert.equal(send(PING, { authorization: `Bearer ${token}` }).status, 200);
});

test("403 with a foreign Origin, and the app's own Origin passes", () => {
  assert.deepEqual(send(PING, { origin: "http://evil.example" }), { status: 403, headers: {}, body: null });
  assert.deepEqual(send(PING, { origin: "http://127.0.0.1:3000" }), { status: 403, headers: {}, body: null });
  assert.deepEqual(send(PING, { origin: "null" }), { status: 403, headers: {}, body: null });
  assert.equal(send(PING, { origin: ORIGIN }).status, 200);
  assert.equal(send(PING, { origin: null }).status, 200);
});

test("a body that is not one JSON-RPC message gets 400", () => {
  const bad = send("{not json");
  assert.equal(bad.status, 400);
  assert.equal(bad.headers["content-type"], "application/json");
  assert.equal(bad.body, '{"jsonrpc":"2.0","error":{"code":-32700,"message":"Parse error"}}');
  assert.equal(send("").status, 400);

  const batch = send([PING, PING]);
  assert.equal(batch.status, 400);
  assert.equal(parsed(batch).error?.code, -32600);
  for (const body of ["7", '"ping"', "null", '{"id":1,"method":"ping"}', '{"jsonrpc":"1.0","id":1,"method":"ping"}', '{"jsonrpc":"2.0","id":null,"method":"ping"}', '{"jsonrpc":"2.0","id":1}']) {
    const res = send(body);
    assert.equal(res.status, 400, body);
    assert.equal(parsed(res).error?.code, -32600, body);
  }
  const params = send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: [1, 2] });
  assert.equal(params.status, 400);
  assert.equal(parsed(params).error?.code, -32602);
});

test("a notification gets 202 with no body and no content type", () => {
  const accepted = { status: 202, headers: {}, body: null };
  assert.deepEqual(send({ jsonrpc: "2.0", method: "notifications/initialized" }), accepted);
  assert.deepEqual(send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 3 } }), accepted);
  // A session id sent along changes nothing, and none ever comes back.
  assert.deepEqual(send({ jsonrpc: "2.0", method: "notifications/initialized", params: { _meta: META } }, { protocolVersion: MODERN }), accepted);
  // An answer to a question this server never asks is taken and dropped.
  assert.deepEqual(send({ jsonrpc: "2.0", id: 4, result: {} }), accepted);
});

test("legacy: initialize answers with the client's version when it is a known one", () => {
  for (const version of ["2025-11-25", "2025-06-18", "2025-03-26"]) {
    const res = legacy("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "notique", version: "0.1.0" } });
    assert.equal(res.status, 200);
    assert.deepEqual(parsed(res), { jsonrpc: "2.0", id: 7, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER_INFO } });
    assert.deepEqual(Object.keys(res.headers), ["content-type"]);
  }
  for (const version of ["2024-11-05", "2030-01-01", undefined]) {
    const res = legacy("initialize", { ...(version ? { protocolVersion: version } : {}), capabilities: {} });
    assert.equal(parsed(res).result?.protocolVersion, "2025-11-25");
  }
});

test("legacy: ping, tools/list, tools/call and an unknown method", () => {
  assert.deepEqual(parsed(legacy("ping")), { jsonrpc: "2.0", id: 7, result: {} });
  // A string id comes back as a string.
  assert.deepEqual(parsed(send({ jsonrpc: "2.0", id: "abc", method: "ping" })), { jsonrpc: "2.0", id: "abc", result: {} });

  const list = parsed(legacy("tools/list")).result;
  assert.ok(list);
  assert.deepEqual(Object.keys(list), ["tools"]);

  const call = parsed(legacy("tools/call", { name: "search_threads", arguments: { query: "from:dana", view: "THREAD_VIEW_IDS_ONLY" } })).result;
  assert.ok(call);
  assert.deepEqual(Object.keys(call), ["content"]);

  for (const method of ["resources/list", "prompts/list", "server/discover", "logging/setLevel"]) {
    const res = legacy(method);
    assert.equal(res.status, 200, method);
    assert.deepEqual(parsed(res), { jsonrpc: "2.0", id: 7, error: { code: -32601, message: "Method not found" } });
  }
});

test("legacy: the version header is accepted when missing or known, and refused otherwise", () => {
  for (const version of [null, "2025-11-25", "2025-06-18", "2025-03-26"]) {
    assert.equal(legacy("tools/list", undefined, { protocolVersion: version }).status, 200, String(version));
  }
  for (const version of ["2024-11-05", "2026-07-28", "banana"]) {
    const res = legacy("tools/list", undefined, { protocolVersion: version });
    assert.equal(res.status, 400, version);
    assert.deepEqual(parsed(res), { jsonrpc: "2.0", id: 7, error: { code: -32602, message: "Unsupported protocol version" } });
  }
});

test("tools/list names the two Gmail tools, read only, in order", () => {
  const tools = parsed(legacy("tools/list")).result?.tools as { name: string; description: string; annotations: unknown; inputSchema: { type: string; properties: Record<string, { type: string; enum?: string[] }>; required?: string[] } }[];
  assert.deepEqual(tools.map((t) => t.name), ["search_threads", "get_thread"]);
  for (const t of tools) {
    assert.deepEqual(Object.keys(t).sort(), ["annotations", "description", "inputSchema", "name"]);
    assert.deepEqual(t.annotations, { readOnlyHint: true });
    assert.match(t.description, /^[A-Z][^.]+\.$/);
    assert.equal(t.inputSchema.type, "object");
  }
  const [searchTool, getTool] = tools;
  assert.deepEqual(Object.keys(searchTool.inputSchema.properties), ["query", "pageSize", "pageToken", "includeTrash", "view"]);
  assert.deepEqual(Object.values(searchTool.inputSchema.properties).map((p) => p.type), ["string", "integer", "string", "boolean", "string"]);
  assert.deepEqual(searchTool.inputSchema.properties.view.enum, ["THREAD_VIEW_UNSPECIFIED", "THREAD_VIEW_MINIMAL", "THREAD_VIEW_METADATA_ONLY", "THREAD_VIEW_IDS_ONLY", "THREAD_VIEW_SUMMARY"]);
  assert.equal(searchTool.inputSchema.required, undefined);
  assert.deepEqual(Object.keys(getTool.inputSchema.properties), ["threadId", "messageFormat"]);
  assert.deepEqual(getTool.inputSchema.properties.messageFormat.enum, ["MESSAGE_FORMAT_UNSPECIFIED", "MINIMAL", "METADATA_ONLY", "PLAIN_TEXT", "FULL_CONTENT"]);
  assert.deepEqual(getTool.inputSchema.required, ["threadId"]);
});

test("modern: server/discover, tools/list and tools/call", () => {
  const stamp = { "io.modelcontextprotocol/serverInfo": SERVER_INFO };
  const discover = modern("server/discover");
  assert.equal(discover.status, 200);
  assert.deepEqual(parsed(discover), {
    jsonrpc: "2.0",
    id: "n1",
    result: { resultType: "complete", supportedVersions: [MODERN], capabilities: { tools: {} }, ttlMs: 3600000, cacheScope: "public", _meta: stamp },
  });

  const list = parsed(modern("tools/list")).result;
  assert.ok(list);
  assert.deepEqual(Object.keys(list).sort(), ["_meta", "cacheScope", "resultType", "tools", "ttlMs"]);
  assert.equal(list.resultType, "complete");
  assert.equal(list.ttlMs, 3600000);
  assert.equal(list.cacheScope, "public");
  assert.deepEqual(list._meta, stamp);
  assert.deepEqual(list.tools, parsed(legacy("tools/list")).result?.tools);
  assert.equal((list.tools as unknown[]).length, 2);

  const call = parsed(modern("tools/call", { name: "get_thread", arguments: { threadId: practiceId(WHO.sub, "dana-showings-1") } })).result;
  assert.ok(call);
  assert.deepEqual(Object.keys(call).sort(), ["_meta", "content", "resultType"]);
  assert.equal(call.resultType, "complete");
  assert.deepEqual(call._meta, stamp);
  // The same mail in both protocols.
  assert.deepEqual(call.content, parsed(legacy("tools/call", { name: "get_thread", arguments: { threadId: practiceId(WHO.sub, "dana-showings-1") } })).result?.content);

  const failed = parsed(modern("tools/call", { name: "get_thread", arguments: { threadId: "nope" } })).result;
  assert.ok(failed);
  assert.equal(failed.isError, true);
  assert.equal(failed.resultType, "complete");
});

test("modern: headers that disagree with the body get 400 and -32020", () => {
  const mismatch = (res: PracticeResponse, why: string) => {
    assert.equal(res.status, 400, why);
    assert.deepEqual(parsed(res), { jsonrpc: "2.0", id: "n1", error: { code: -32020, message: "Header mismatch" } }, why);
  };
  mismatch(modern("tools/list", {}, { protocolVersion: null }), "no version header");
  mismatch(modern("tools/list", {}, { protocolVersion: "2025-11-25" }), "another version in the header");
  mismatch(modern("tools/list", {}, { mcpMethod: null }), "no method header");
  mismatch(modern("tools/list", {}, { mcpMethod: "tools/call" }), "another method in the header");
  mismatch(modern("tools/call", { name: "get_thread", arguments: {} }, { mcpName: null }), "no name header");
  mismatch(modern("tools/call", { name: "get_thread", arguments: {} }, { mcpName: "search_threads" }), "another name in the header");
  mismatch(modern("tools/call", { arguments: {} }), "no tool name at all");
  // The name header matters for tools/call only.
  assert.equal(modern("tools/list", {}, { mcpName: "anything" }).status, 200);
});

test("modern: another version gets 400 and -32022 with the supported one, and missing capabilities get -32602", () => {
  const other = send(
    { jsonrpc: "2.0", id: "n1", method: "tools/list", params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2027-01-01" } } },
    { protocolVersion: "2027-01-01", mcpMethod: "tools/list" },
  );
  assert.equal(other.status, 400);
  assert.deepEqual(parsed(other), {
    jsonrpc: "2.0",
    id: "n1",
    error: { code: -32022, message: "Unsupported protocol version", data: { supported: [MODERN], requested: "2027-01-01" } },
  });

  const bare = send(
    { jsonrpc: "2.0", id: "n1", method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN } } },
    { protocolVersion: MODERN, mcpMethod: "tools/list" },
  );
  assert.equal(bare.status, 400);
  assert.equal(parsed(bare).error?.code, -32602);
});

test("modern: an unknown method gets 404 and -32601", () => {
  for (const method of ["initialize", "ping", "resources/list"]) {
    const res = modern(method);
    assert.equal(res.status, 404, method);
    assert.deepEqual(parsed(res), { jsonrpc: "2.0", id: "n1", error: { code: -32601, message: "Method not found" } });
  }
});

test("an unknown tool is a protocol error with -32602 in both protocols", () => {
  const old = legacy("tools/call", { name: "send_message", arguments: {} });
  assert.equal(old.status, 200);
  assert.deepEqual(parsed(old), { jsonrpc: "2.0", id: 7, error: { code: -32602, message: "Unknown tool: send_message" } });
  assert.deepEqual(parsed(modern("tools/call", { name: "list_labels", arguments: {} })).error, { code: -32602, message: "Unknown tool: list_labels" });
  assert.equal(parsed(legacy("tools/call", { arguments: {} })).error?.code, -32602);
  assert.equal(parsed(legacy("tools/call")).error?.code, -32602);
});

test("bad arguments and failed lookups are a normal result with isError", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["search_threads", { query: "filename:pdf" }, "Unsupported search operator: filename"],
    ["search_threads", { query: "(from:dana" }, "The search query has a bracket that is never closed."],
    ["search_threads", { query: 7 }, "query must be a string."],
    ["search_threads", { pageSize: -1 }, "pageSize must be between 0 and 50."],
    ["search_threads", { pageSize: 2.5 }, "pageSize must be between 0 and 50."],
    ["search_threads", { pageSize: "ten" }, "pageSize must be between 0 and 50."],
    ["search_threads", { pageToken: "abc" }, "Invalid pageToken."],
    ["search_threads", { pageToken: "-1" }, "Invalid pageToken."],
    ["search_threads", { pageToken: 5 }, "Invalid pageToken."],
    ["search_threads", { pageToken: "500" }, "Invalid pageToken."],
    ["search_threads", { view: "THREAD_VIEW_EVERYTHING" }, "Unsupported view."],
    ["get_thread", { threadId: "0000000000000000" }, "Requested entity was not found."],
    ["get_thread", { threadId: practiceId("11111111-2222-4333-8444-555555555555", "dana-showings-1") }, "Requested entity was not found."],
    // A thread whose first message is not out yet does not exist.
    ["get_thread", { threadId: practiceId(WHO.sub, "dana-after-1") }, "Requested entity was not found."],
    ["get_thread", {}, "threadId is required."],
    ["get_thread", { threadId: practiceId(WHO.sub, "dana-showings-1"), messageFormat: "RAW" }, "Unsupported messageFormat."],
  ];
  for (const [name, args, message] of cases) {
    const answer = tool(name, args);
    assert.equal(answer.isError, true, JSON.stringify(args));
    assert.equal(answer.text, message);
    assert.deepEqual(Object.keys(answer.result), ["content", "isError"]);
  }
  const notAnObject = parsed(legacy("tools/call", { name: "get_thread", arguments: "abc" })).result;
  assert.equal(notAnObject?.isError, true);
  // A good call has no isError key at all.
  assert.deepEqual(Object.keys(tool("get_thread", { threadId: practiceId(WHO.sub, "dana-showings-1") }).result), ["content"]);
});

test("search_threads: an empty search gives the empty object", () => {
  assert.equal(tool("search_threads", { query: "from:nobody@nowhere.example" }).text, "{}");
  assert.equal(tool("search_threads", { query: "from:nobody@nowhere.example", pageToken: "40" }).text, "{}");
  // Mail that is not out yet cannot be found.
  assert.equal(tool("search_threads", { query: "from:priya" }).text, "{}");
  assert.notEqual(tool("search_threads", { query: "from:priya" }, evening(1)).text, "{}");
});

test("search_threads: newest thread first, and a later day shows more", () => {
  const all = search({ view: "THREAD_VIEW_IDS_ONLY" });
  assert.deepEqual(Object.keys(all), ["resultCountEstimate", "threads"]);
  assert.equal(all.resultCountEstimate, "7");
  const order = ["mercer-inspection-1", "han-calloway-1", "dinner-1", "ellis-listing-1", "coach-1", "dana-showings-1", "news-1"];
  assert.deepEqual(all.threads, order.map((key) => ({ id: practiceId(WHO.sub, key) })));
  // No query at all is the same as an empty one.
  assert.deepEqual(search({ query: "", view: "THREAD_VIEW_IDS_ONLY" }), all);
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 50 }, LAST_DAY).resultCountEstimate, "22");
});

test("search_threads: pageSize and pageToken page through everything exactly once", () => {
  const seen: string[] = [];
  const sizes: number[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const res = search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 5, ...(pageToken ? { pageToken } : {}) }, LAST_DAY);
    assert.equal(res.resultCountEstimate, "22");
    assert.ok(res.threads);
    sizes.push(res.threads.length);
    seen.push(...res.threads.map((t) => t.id));
    pageToken = res.nextPageToken;
    if (!pageToken) break;
    assert.match(pageToken, /^\d+$/);
  }
  assert.deepEqual(sizes, [5, 5, 5, 5, 2]);
  assert.equal(new Set(seen).size, 22);
  assert.deepEqual([...seen].sort(), practiceMailbox(WHO, LAST_DAY).map((t) => t.id).sort());

  // 0 and nothing mean 20. More than 50 means 50.
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY" }, LAST_DAY).threads?.length, 20);
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY" }, LAST_DAY).nextPageToken, "20");
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 0 }, LAST_DAY).threads?.length, 20);
  const big = search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 500 }, LAST_DAY);
  assert.equal(big.threads?.length, 22);
  assert.equal(big.nextPageToken, undefined);
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 22 }, LAST_DAY).nextPageToken, undefined);
  assert.equal(search({ view: "THREAD_VIEW_IDS_ONLY", pageSize: 21 }, LAST_DAY).nextPageToken, "21");
});

test("search_threads: a thread is found when any of its messages matches", () => {
  const dana = practiceId(WHO.sub, "dana-showings-1");
  // Dana wrote two of the three messages. The third, from the user, still brings the thread in.
  const ids = search({ query: "-from:dana", view: "THREAD_VIEW_IDS_ONLY" }).threads?.map((t) => t.id);
  assert.ok(ids?.includes(dana));
  assert.deepEqual(search({ query: "in:sent to:dana", view: "THREAD_VIEW_IDS_ONLY" }).threads, [{ id: dana }]);
  // The newsletter matches nothing but itself.
  assert.deepEqual(search({ query: "category:promotions", view: "THREAD_VIEW_IDS_ONLY" }).threads, [{ id: practiceId(WHO.sub, "news-1") }]);
});

const PREVIEW_KEYS = ["addressDisplayNames", "ccRecipients", "date", "historyId", "id", "internalDate", "labelIds", "sender", "sizeEstimate", "threadId", "toRecipients", "viewUrl"];

test("search_threads: the metadata view has the keys of the real server, in its order", () => {
  const res = search({ query: 'from:"Evan Mercer"', view: "THREAD_VIEW_METADATA_ONLY", pageSize: 1 }, LAST_DAY);
  // Key for key what was captured from the live Gmail server, which writes keys in alphabetical order.
  assert.deepEqual(Object.keys(res), ["resultCountEstimate", "threads"]);
  assert.ok(res.threads);
  const [t] = res.threads;
  assert.deepEqual(Object.keys(t), ["id", "messageCount", "messages", "viewUrl"]);
  assert.equal(t.id, practiceId(WHO.sub, "mercer-inspection-1"));
  assert.equal(t.messageCount, 4);
  assert.ok(t.messages);
  assert.equal(t.messages.length, 4);
  const first = t.messages[0];
  assert.deepEqual(Object.keys(first), PREVIEW_KEYS);
  assert.equal(first.threadId, t.id);
  // The user's reply to both has nobody copied, so that key is left out.
  assert.deepEqual(Object.keys(t.messages[2]), PREVIEW_KEYS.filter((k) => k !== "ccRecipients"));
  for (const m of t.messages) {
    assert.ok(!("subject" in m) && !("snippet" in m) && !("plaintextBody" in m));
  }
  const paged = search({ view: "THREAD_VIEW_METADATA_ONLY", pageSize: 1 }, LAST_DAY);
  assert.deepEqual(Object.keys(paged), ["nextPageToken", "resultCountEstimate", "threads"]);
  // The whole text is compact JSON.
  const raw = tool("search_threads", { view: "THREAD_VIEW_METADATA_ONLY", pageSize: 1 }, LAST_DAY).text;
  assert.equal(raw, JSON.stringify(JSON.parse(raw)));
  assert.ok(raw.startsWith('{"nextPageToken":"1","resultCountEstimate":"22","threads":[{"id":"'));
});

test("search_threads: the minimal view adds subject and snippet, and it is the default", () => {
  const minimal = search({ query: "from:victor", view: "THREAD_VIEW_MINIMAL" });
  assert.deepEqual(search({ query: "from:victor" }), minimal);
  assert.deepEqual(search({ query: "from:victor", view: "THREAD_VIEW_UNSPECIFIED" }), minimal);
  const m = minimal.threads?.[0].messages?.[0];
  assert.ok(m);
  assert.deepEqual(Object.keys(m), ["addressDisplayNames", "date", "historyId", "id", "internalDate", "labelIds", "sender", "sizeEstimate", "snippet", "subject", "threadId", "toRecipients", "viewUrl"]);
  assert.equal(m.subject, "Duplex on Calloway St");
  assert.equal(m.snippet, "Jarvis, 412 Calloway Street, the duplex. Listed at $1,125,000. I want a proper look before anyone el");
  assert.equal(m.snippet?.length, 100);
});

test("search_threads: a preview holds the newest five messages, and a summary only the newest", () => {
  const five = search({ query: "subject:\"Mercer loan\"", view: "THREAD_VIEW_METADATA_ONLY" }, LAST_DAY).threads?.[0];
  assert.equal(five?.messageCount, 3);
  assert.equal(five?.messages?.length, 3);

  const summary = search({ query: 'from:"Evan Mercer"', view: "THREAD_VIEW_SUMMARY" }, LAST_DAY).threads?.[0];
  assert.ok(summary?.messages);
  assert.equal(summary.messageCount, 4);
  assert.equal(summary.messages.length, 1);
  assert.equal(summary.messages[0].id, practiceId(WHO.sub, "mercer-inspection-4"));
  assert.equal(summary.messages[0].subject, "Re: Inspection report for 2207 Wren Hollow");
  assert.ok(summary.messages[0].snippet?.startsWith("Jarvis, We talked it through over lunch."));
});

test("preview addresses have no dot before the @, and get_thread addresses are exact", () => {
  const preview = search({ query: 'from:"Evan Mercer"', view: "THREAD_VIEW_METADATA_ONLY" }).threads?.[0].messages;
  assert.ok(preview);
  for (const m of preview) {
    for (const address of [m.sender, ...(m.toRecipients ?? []), ...(m.ccRecipients ?? []), ...m.addressDisplayNames.map((n) => n.emailAddress)]) {
      assert.doesNotMatch(address.split("@")[0], /\./, address);
      assert.match(address, /@[a-z0-9.-]+\.example$/);
    }
  }
  assert.equal(preview[0].sender, "evanmercer@mercer-home.example");
  assert.deepEqual(preview[0].toRecipients, ["jarviscole@notique-test.example"]);
  assert.deepEqual(preview[0].ccRecipients, ["nataliemercer@mercer-home.example"]);
  assert.deepEqual(preview[0].addressDisplayNames, [
    { displayName: "Evan Mercer", emailAddress: "evanmercer@mercer-home.example" },
    { displayName: "Jarvis Cole", emailAddress: "jarviscole@notique-test.example" },
    { displayName: "Natalie Mercer", emailAddress: "nataliemercer@mercer-home.example" },
  ]);

  const exact = thread("mercer-inspection-1", "METADATA_ONLY").messages;
  assert.equal(exact[0].sender, "evan.mercer@mercer-home.example");
  assert.deepEqual(exact[0].toRecipients, ["jarvis.cole@notique-test.example"]);
  assert.deepEqual(exact[0].ccRecipients, ["natalie.mercer@mercer-home.example"]);
  assert.deepEqual(exact[0].addressDisplayNames, [
    { displayName: "Evan Mercer", emailAddress: "evan.mercer@mercer-home.example" },
    { displayName: "Jarvis Cole", emailAddress: "jarvis.cole@notique-test.example" },
    { displayName: "Natalie Mercer", emailAddress: "natalie.mercer@mercer-home.example" },
  ]);
  assert.deepEqual(exact[2].toRecipients, ["evan.mercer@mercer-home.example", "natalie.mercer@mercer-home.example"]);
  // Everyone who wrote on the first day, exactly as the script has them.
  const senders = new Set(practiceMailbox(WHO, DAY_ONE).flatMap((t) => thread(t.messages[0].key, "METADATA_ONLY").messages.map((m) => m.sender)));
  assert.deepEqual([...senders].sort(), [
    "d.ramirez@eastside-youth-soccer.example",
    "dana.whitfield@fernmail.example",
    "evan.mercer@mercer-home.example",
    "jarvis.cole@notique-test.example",
    "margaret.ellis@tamaracklane.example",
    "natalie.mercer@mercer-home.example",
    "news@homefront-weekly.example",
    "victor@hancapital.example",
  ]);
});

test("get_thread: METADATA_ONLY has no threadId, subject, snippet or text", () => {
  const t = thread("mercer-inspection-1", "METADATA_ONLY");
  assert.deepEqual(Object.keys(t), ["id", "messageCount", "messages", "viewUrl"]);
  assert.equal(t.id, practiceId(WHO.sub, "mercer-inspection-1"));
  assert.equal(t.messageCount, 4);
  assert.deepEqual(t.messages.map((m) => m.id), ["mercer-inspection-1", "mercer-inspection-2", "mercer-inspection-3", "mercer-inspection-4"].map((key) => practiceId(WHO.sub, key)));
  const keys = ["addressDisplayNames", "ccRecipients", "date", "historyId", "id", "internalDate", "labelIds", "sender", "sizeEstimate", "toRecipients", "viewUrl"];
  assert.deepEqual(Object.keys(t.messages[0]), keys);
  // ccRecipients is absent when nobody is copied.
  assert.deepEqual(Object.keys(t.messages[2]), keys.filter((k) => k !== "ccRecipients"));
  const raw = tool("get_thread", { threadId: t.id, messageFormat: "METADATA_ONLY" }).text;
  for (const never of ["threadId", "subject", "snippet", "plaintextBody", "htmlBody", "Roof", "Wren Hollow", "bccRecipients"]) assert.ok(!raw.includes(never), never);
});

test("get_thread: MINIMAL adds threadId, subject and snippet. PLAIN_TEXT adds the text and is the default", () => {
  const minimal = thread("dana-showings-1", "MINIMAL");
  assert.deepEqual(Object.keys(minimal.messages[0]), ["addressDisplayNames", "date", "historyId", "id", "internalDate", "labelIds", "sender", "sizeEstimate", "snippet", "subject", "threadId", "toRecipients", "viewUrl"]);
  assert.equal(minimal.messages[0].threadId, minimal.id);
  assert.equal(minimal.messages[0].subject, "Seeing the two townhomes");
  assert.equal(minimal.messages[1].subject, "Re: Seeing the two townhomes");
  assert.equal(minimal.messages[0].snippet, "Hi Jarvis, Could we see 31 Alder Court and 9 Birchfield Row on Monday? Any time works, I can take th");

  const plain = thread("dana-showings-1", "PLAIN_TEXT");
  // Key for key the message captured from the live Gmail server.
  assert.deepEqual(Object.keys(plain.messages[0]), ["addressDisplayNames", "date", "historyId", "id", "internalDate", "labelIds", "plaintextBody", "sender", "sizeEstimate", "snippet", "subject", "threadId", "toRecipients", "viewUrl"]);
  assert.deepEqual(thread("dana-showings-1"), plain);
  assert.deepEqual(thread("dana-showings-1", "MESSAGE_FORMAT_UNSPECIFIED"), plain);
  const story = messagesAt(DAY_ONE);
  for (const [i, key] of ["dana-showings-1", "dana-showings-2", "dana-showings-3"].entries()) {
    assert.equal(plain.messages[i].plaintextBody, byKey(key, story).body);
    assert.doesNotMatch(plain.messages[i].plaintextBody ?? "", /\r/);
  }
  // The text is as sent, quoted tail and all. Removing the tail is the reader's work.
  assert.ok(plain.messages[1].plaintextBody?.includes("\n\nOn Sat, Dec 19, 2026 at 6:40 PM Dana Whitfield <dana.whitfield@fernmail.example> wrote:\n\n> Hi Jarvis,\n>\n> Could we see"));
  assert.ok(plain.messages[2].plaintextBody?.includes("\n\nSent from my iPhone\n\nOn Sat, Dec 19, 2026 at 8:05 PM Jarvis Cole <jarvis.cole@notique-test.example> wrote:\n"));
  // A message that is not out yet is not in its thread.
  assert.equal(thread("ellis-listing-1").messageCount, 1);
  assert.equal(thread("ellis-listing-1", undefined, evening(2)).messageCount, 3);
});

test("get_thread: FULL_CONTENT adds the text as escaped HTML paragraphs", () => {
  const full = thread("dana-showings-1", "FULL_CONTENT");
  const reply = full.messages[1];
  assert.deepEqual(Object.keys(reply), ["addressDisplayNames", "date", "historyId", "htmlBody", "id", "internalDate", "labelIds", "plaintextBody", "sender", "sizeEstimate", "snippet", "subject", "threadId", "toRecipients", "viewUrl"]);
  assert.ok(reply.htmlBody?.startsWith("<p>Hi Dana,</p><p>Monday works."));
  assert.ok(reply.htmlBody?.includes("<p>10:30 AM at 31 Alder Court<br>11:45 AM at 9 Birchfield Row</p>"));
  assert.ok(reply.htmlBody?.includes("Dana Whitfield &lt;dana.whitfield@fernmail.example&gt; wrote:</p>"));
  assert.ok(reply.htmlBody?.includes("&gt; Hi Jarvis,"));
  assert.doesNotMatch(reply.htmlBody ?? "", /<(?!\/?p>|br>)/);
});

test("field rules: dates, ids, sizes and labels as the real server writes them", () => {
  const story = messagesAt(LAST_DAY);
  for (const t of practiceMailbox(WHO, LAST_DAY)) {
    const wire = thread(t.messages[0].key, "PLAIN_TEXT", LAST_DAY);
    assert.equal(wire.viewUrl, `https://mail.google.com/mail/?authuser=jarvis.cole@notique-test.example#all/thread-f:${BigInt(`0x${t.id}`)}`);
    assert.equal(wire.messages.length, t.messages.length);
    for (const m of wire.messages) {
      const source = story.find((x) => x.id === m.id);
      assert.ok(source);
      // RFC 3339 in UTC with no fraction, and the same instant as epoch milliseconds in a string.
      assert.match(m.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      assert.match(m.internalDate, /^\d+$/);
      assert.equal(Number(m.internalDate), Date.parse(m.date));
      assert.equal(Number(m.internalDate), source.at.getTime());
      assert.match(m.historyId, /^\d+$/);
      assert.equal(m.historyId, String(parseInt(m.id.slice(0, 6), 16)));
      assert.equal(typeof m.sizeEstimate, "number");
      assert.equal(m.sizeEstimate, source.body.length + 900);
      assert.equal(m.viewUrl, `${wire.viewUrl}|msg-f:${BigInt(`0x${m.id}`)}`);
      assert.deepEqual(m.labelIds, source.labelIds);
      assert.equal(m.sender, source.from.email);
      assert.equal(m.labelIds.includes("SENT"), m.sender === WHO.email, source.key);
      // A bare address, never "Name <address>".
      assert.doesNotMatch(m.sender, /[<> ]/);
      assert.ok(Array.isArray(m.toRecipients) && m.toRecipients.length > 0);
      assert.equal("ccRecipients" in m, source.cc.length > 0, source.key);
      assert.equal(m.addressDisplayNames.length, 1 + source.to.length + source.cc.length);
      assert.deepEqual(Object.keys(m.addressDisplayNames[0]), ["displayName", "emailAddress"]);
      assert.equal(m.snippet?.includes("\n"), false);
      assert.ok((m.snippet ?? "").length <= 100);
    }
  }
});

test("the same token and the same clock always give the same answer", () => {
  const a = tool("search_threads", { query: "from:dana", view: "THREAD_VIEW_MINIMAL" }).text;
  const b = tool("search_threads", { query: "from:dana", view: "THREAD_VIEW_MINIMAL" }).text;
  assert.equal(a, b);
  // Another user sees another mailbox: other ids, and mail addressed to them.
  const other = { ...WHO_TOKEN, sub: "11111111-2222-4333-8444-555555555555", email: "morgan@avery-homes.example", name: "Morgan Avery" };
  const res = handlePracticeMcp(
    {
      authorization: `Bearer ${mintPracticeToken(other, DAY_ONE)}`,
      origin: null,
      protocolVersion: null,
      mcpMethod: null,
      mcpName: null,
      bodyText: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_threads", arguments: { query: "from:dana", view: "THREAD_VIEW_METADATA_ONLY" } } }),
    },
    DAY_ONE,
    ORIGIN,
  );
  const text = (parsed(res).result?.content as { text: string }[])[0].text;
  assert.ok(text.includes("morgan@avery-homes.example"));
  assert.ok(!text.includes("jarvis"));
  assert.ok(!text.includes(practiceId(WHO.sub, "dana-showings-1")));
  assert.ok(text.includes(practiceId(other.sub, "dana-showings-1")));
});
