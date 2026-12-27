import assert from "node:assert/strict";
import { test } from "node:test";
import { asksIn, compose, firstToAsk, heardOn, heardWith, keyOf, mailTo, nothingOpen, sendStep, showsStep, toAsk, withLine, withoutLine } from "@/components/va/checkinWords";
import { askAboutNote, askedFrom, hereToday, questionToUser, reachedAt, waitFromQuestion, saysWho } from "@/lib/server/checkin";
import { askWith } from "@/lib/server/questions";
import type { CheckinItem } from "@/lib/types";

const item = (kind: CheckinItem["kind"], over: Partial<CheckinItem> = {}): CheckinItem => ({ kind, id: kind, project_id: "p", project_name: "Nora Blake", title: "Request two years of HOA minutes", days: 1, task_id: null, ...over });
const HOA = item("suggested");
const RATE = item("waiting", { ask: 'A question about "Compare two rates" for Nora Blake: do you want the 30 year rate.' });
const SHED = item("question", { ask: "A question about Nora: does the shed stay?" });

test("a check-in about one thing is one sentence, and two or three are numbered", () => {
  assert.equal(compose([HOA], "Morgan", "Patrick"), "Hi Morgan, it's Patrick. For Nora Blake, should I request two years of HOA minutes?");
  assert.equal(compose([HOA, RATE, SHED], "Morgan", "Patrick"), "Hi Morgan, it's Patrick.\n1. For Nora Blake, should I request two years of HOA minutes?\n2. A question about \"Compare two rates\" for Nora Blake: do you want the 30 year rate.\n3. A question about Nora: does the shed stay?");
  // A question too long for a text stays in Notique.
  assert.equal(compose([item("waiting", { title: "Compare two rates" })], "Morgan", "Patrick"), "Hi Morgan, it's Patrick. I need your answer on Nora Blake: Compare two rates.");
  assert.equal(compose([], "Morgan", "Patrick"), "");
});

test("another question is put behind words the VA wrote, and can be taken out again", () => {
  const mine = "Hi Morgan, two quick ones before your showing.\n";
  const more = withLine(mine, SHED);
  assert.equal(more, "Hi Morgan, two quick ones before your showing.\nA question about Nora: does the shed stay?");
  assert.equal(withoutLine(more, SHED), mine.trim());
  assert.equal(withLine("Quick ones.\n1. Is it sold?", SHED), "Quick ones.\n1. Is it sold?\n2. A question about Nora: does the shed stay?");
  // In a message that was numbered before it was changed, too.
  assert.equal(withoutLine(compose([HOA, SHED], "Morgan", "Patrick"), SHED), "Hi Morgan, it's Patrick.\n1. For Nora Blake, should I request two years of HOA minutes?");
});

test("after one is taken out the questions are numbered again, and a new one stands before the VA's closing words", () => {
  const mine = `${compose([HOA, RATE, SHED], "Morgan", "Patrick")}\n\nThanks a lot!`;
  const two = withoutLine(mine, RATE);
  assert.equal(two, "Hi Morgan, it's Patrick.\n1. For Nora Blake, should I request two years of HOA minutes?\n2. A question about Nora: does the shed stay?\n\nThanks a lot!");
  assert.equal(withLine(two, RATE, [HOA, SHED]), "Hi Morgan, it's Patrick.\n1. For Nora Blake, should I request two years of HOA minutes?\n2. A question about Nora: does the shed stay?\n3. A question about \"Compare two rates\" for Nora Blake: do you want the 30 year rate.\n\nThanks a lot!");
  // A gap the VA left by hand closes as well.
  assert.equal(withLine("Hi.\n1. Is it sold?\n3. Is it big?\nBye!", SHED), "Hi.\n1. Is it sold?\n2. Is it big?\n3. A question about Nora: does the shed stay?\nBye!");
});

test("one question without a number: the next stands behind it, and the greeting stays when it is taken out", () => {
  const mine = `${compose([SHED], "Morgan", "Patrick")}\nThanks a lot!`;
  assert.equal(withLine(mine, HOA, [SHED]), "Hi Morgan, it's Patrick. A question about Nora: does the shed stay?\nFor Nora Blake, should I request two years of HOA minutes?\nThanks a lot!");
  assert.equal(withoutLine(mine, SHED), "Hi Morgan, it's Patrick.\nThanks a lot!");
  // The VA's own numbers are left alone.
  assert.equal(withoutLine("Hi.\n1. A question about Nora: does the shed stay?\n2. Is it sold?\n7. January is fine.", SHED), "Hi.\n1. Is it sold?\n7. January is fine.");
});

test("the message starts with what was never asked, else with what was asked longest ago, and not with what was asked today", () => {
  const asked = (id: string, asked_at: string | null, asked_today = false) => ({ ...HOA, id, asked_at, asked_today }) as CheckinItem;
  const day = (n: number) => `2026-12-${n}T18:00:00Z`;
  assert.deepEqual(firstToAsk([asked("a", day(20)), asked("b", null), asked("c", null)]).map((i) => i.id), ["b"]);
  assert.deepEqual(firstToAsk([asked("a", day(22)), asked("b", day(20)), asked("c", day(23), true)]).map((i) => i.id), ["b"]);
  assert.deepEqual(firstToAsk([asked("c", day(23), true)]), []);
  // e51: the User has answered what it came from.
  assert.deepEqual(firstToAsk([{ ...asked("a", null), answered: true }, asked("b", day(20))]).map((i) => i.id), ["b"]);
});

test("hv2-2: a newer question does not take the place of the one that stands in the message, and an answered one makes room", () => {
  const [a, b] = [{ ...HOA, id: "a" }, { ...HOA, id: "b" }] as CheckinItem[];
  const ids = (items: CheckinItem[], asks: string[] | null, shown: string | null) => toAsk(items, asks, shown).map((i) => i.id);
  assert.deepEqual(ids([b, a], null, null), ["b"]);
  assert.deepEqual(ids([b, a], null, keyOf(a)), ["a"]);
  // Asked today elsewhere while it stands there: it is still what the VA has in hand.
  assert.deepEqual(ids([b, { ...a, asked_today: true }], null, keyOf(a)), ["a"]);
  assert.deepEqual(ids([b], null, keyOf(a)), ["b"]);
  assert.deepEqual(ids([b, { ...a, answered: true }], null, keyOf(a)), ["b"]);
  // What the VA chose stands, in the order it was chosen, and nothing when all of it was taken out.
  assert.deepEqual(ids([b, a], [keyOf(a), keyOf(b)], null), ["a", "b"]);
  assert.deepEqual(ids([b, a], [], keyOf(a)), []);
  // rc-4: the one the VA chose was answered, so the message goes back to its own proposal. Words that are held ask nothing new.
  assert.deepEqual(ids([b], [keyOf(a)], null), ["b"]);
  assert.deepEqual(toAsk([b], [keyOf(a)], null, true), []);
  assert.deepEqual(ids([a], [keyOf(a), keyOf(b)], null), ["a"]);
});

test("hv2-2: a question that was answered during the call is still what the words ask, until its sentence is taken out", () => {
  const ids = (items: CheckinItem[]) => items.map((i) => i.id);
  const said = compose([SHED], "Morgan", "Patrick");
  const took = { message: said, items: [SHED] };
  // Answered, so it is no longer picked: copied, with a word added, and with another one asked behind it.
  assert.deepEqual(ids(asksIn(said, [], took)), [SHED.id]);
  assert.deepEqual(ids(asksIn(`${said} Thanks`, [], took)), [SHED.id]);
  assert.deepEqual(ids(asksIn(withLine(said, HOA, []), [HOA], took)), [SHED.id, HOA.id]);
  // In the VA's own words from the start.
  assert.deepEqual(ids(asksIn("Does the shed stay? Thanks", [], { message: "Does the shed stay?", items: [SHED] })), [SHED.id]);
  // Taken out of the words, or no words at all: not asked. Another question in the box is no trace of it.
  assert.deepEqual(asksIn("Hi Morgan.", [], took), []);
  assert.deepEqual(asksIn("", [HOA], took), []);
  assert.deepEqual(ids(asksIn(compose([HOA], "Morgan", "Patrick"), [HOA], took)), [HOA.id]);
  // Nobody answered: it is asked once, and nothing is asked that was not picked.
  assert.deepEqual(ids(asksIn(said, [SHED], took)), [SHED.id]);
  assert.deepEqual(ids(asksIn(said, [SHED], null)), [SHED.id]);
});

test("hv3-2: held words whose question has left the list are said to be settled, and words of the VA are not judged", () => {
  const said = compose([SHED], "Morgan", "Patrick");
  const over = (message: string, asked: CheckinItem[], live: CheckinItem[]) => nothingOpen(message, asked, live, "Morgan", "Patrick");
  assert.equal(over(said, [SHED], [HOA]), true);
  assert.equal(over(compose([SHED, RATE], "Morgan", "Patrick"), [SHED, RATE], [HOA]), true);
  // Still open, one of two still open, words of the VA, an empty box.
  assert.equal(over(said, [SHED], [SHED]), false);
  assert.equal(over(compose([SHED, RATE], "Morgan", "Patrick"), [SHED, RATE], [RATE]), false);
  assert.equal(over(`${said} Thanks`, [SHED], [HOA]), false);
  assert.equal(over("", [], [HOA]), false);
});

test("hv3-1: held words are settled too when the User answered them and another question stands on the same ticket", () => {
  const over = (was: CheckinItem, now: CheckinItem) => nothingOpen(compose([was], "Morgan", "Patrick"), [was], [now], "Morgan", "Patrick");
  const anew = 'A question about "Compare two rates" for Nora Blake: which bank?';
  assert.equal(over(RATE, { ...RATE, ask: anew, here_today: true }), true);
  // One more question before the User answered, the same question again, and one that was new today already: nothing is said.
  assert.equal(over(RATE, { ...RATE, ask: anew }), false);
  assert.equal(over(RATE, { ...RATE, here_today: true }), false);
  assert.equal(over({ ...RATE, here_today: true }, { ...RATE, ask: anew, here_today: true }), false);
});

test("the step to send is named only over words that can go out", () => {
  assert.equal(showsStep("Hi Janet, it's Ruth.", false, "email"), true);
  assert.equal(showsStep("", false, "email"), false);
  assert.equal(showsStep(" \n", false, "text"), false);
  assert.equal(showsStep("Hi Janet, it's Ruth.", true, "text"), false);
  assert.equal(showsStep("Hi Janet, it's Ruth.", false, "call"), false);
});

test("va33-F2: the line names the step by what is on file, and the address opens a mail with the message in it", () => {
  assert.equal(sendStep("Janet", false, true), "Email this to Janet, then log it.");
  assert.equal(sendStep("Janet", true, false), "Text this to Janet, then log it.");
  assert.equal(sendStep("Janet", true, true), "Text or email this to Janet, then log it.");
  assert.equal(sendStep("Janet", false, false), "Send it yourself, then log it.");
  const link = mailTo("janet+homes@oak.example", "Hi Janet, it's Ruth.\n1. Fees & taxes: 50%?\n2. Is it #4?");
  assert.equal(link.split("?")[0], "mailto:janet%2Bhomes@oak.example");
  assert.equal(new URL(link).searchParams.get("body"), "Hi Janet, it's Ruth.\r\n1. Fees & taxes: 50%?\r\n2. Is it #4?");
  assert.equal(mailTo("janet@oak.example", " "), "mailto:janet@oak.example");
});

test("rc3-1: said to be a call right after its answer was written down, the message is the one that was asked", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ ...HOA, id })) as CheckinItem[];
  const at = Date.parse("2026-12-24T18:00:00Z");
  const ids = (items: CheckinItem[] | null) => items?.map((i) => i.id) ?? null;
  const one = heardWith(null, a, [a], at);
  assert.deepEqual(ids(heardOn(one, at + 40_000)), ["a"]);
  // Two answered on one call, one after the other, and a message that asked both.
  assert.deepEqual(ids(heardOn(heardWith(one, b, [b], at + 60_000), at + 90_000)), ["a", "b"]);
  assert.deepEqual(ids(heardOn(heardWith(heardWith(null, a, [a, b], at), b, [b], at), at)), ["a", "b"]);
  // The other direction: asked days ago, so it may be the answer to that message. Another row than the one in the message. An answer from a while ago. No answer.
  assert.equal(heardWith(null, { ...a, asked_at: "2026-12-23T18:00:00Z" }, [{ ...a, asked_at: "2026-12-23T18:00:00Z" }], at), null);
  assert.equal(heardWith(null, c, [a], at), null);
  assert.equal(heardOn(one, at + 5 * 60_000), null);
  assert.deepEqual(ids(heardOn(heardWith(one, b, [b], at + 5 * 60_000), at + 5 * 60_000)), ["b"]);
  assert.equal(heardOn(null, at), null);
});

test("a question waits from the VA's first message since the User last wrote, in the User's days", () => {
  const said = (sender_role: string, created_at: string) => ({ sender_role, created_at });
  const talk = [said("va", "2026-12-18T18:00:00Z"), said("agent", "2026-12-19T18:00:00Z"), said("va", "2026-12-20T18:00:00Z"), said("va", "2026-12-22T18:00:00Z"), said("system", "2026-12-22T18:01:00Z")];
  assert.equal(askedFrom(talk), "2026-12-20T18:00:00Z");
  assert.equal(askedFrom([...talk, said("agent", "2026-12-23T01:00:00Z")]), null);
  const item = (id: string, days: number, over: Partial<CheckinItem> = {}) => ({ ...HOA, kind: "waiting", id, days, asked_at: null, asked_today: false, ...over }) as CheckinItem;
  // Asked in a check-in before this question: that was about an earlier one.
  const items = [item("old", 9, { asked_at: "2026-12-19T01:00:00Z" }), item("new", 1), item("told", 1)];
  waitFromQuestion(items, new Map([["old", "2026-12-22T18:00:00Z"], ["new", "2026-12-19T18:00:00Z"], ["told", "2026-12-24T18:00:00Z"]]), new Map([["told", "2026-12-24T18:10:00Z"]]), new Date("2026-12-24T20:00:00Z"), "America/Los_Angeles");
  assert.deepEqual(items.map((i) => [i.id, i.days, i.asked_today, !!i.asked_at]), [["new", 5, false, false], ["old", 2, false, false], ["told", 0, true, true]]);
});

test("va12j-3: a question that reached the User in Notique today is not proposed again that day", () => {
  const items = [item("confirm", { id: "now" }), item("confirm", { id: "before" }), item("waiting", { id: "ticket" }), item("suggested", { id: "idea", days: 0 })];
  hereToday(items, new Map([["now", "2026-12-24T18:00:00Z"], ["before", "2026-12-23T18:00:00Z"], ["ticket", "2026-12-24T09:00:00Z"]]), new Date("2026-12-24T20:00:00Z"), "America/Los_Angeles");
  assert.deepEqual(items.map((i) => !!i.here_today), [true, false, true, false]);
  assert.deepEqual(firstToAsk(items).map((i) => i.id), ["before"]);
  assert.deepEqual(firstToAsk([items[0], items[2]]), []);
  // Chosen by hand it is asked all the same.
  assert.deepEqual(toAsk(items, [keyOf(items[0])], null).map((i) => i.id), ["now"]);
  // In the User's days: 11 PM the day before is not today.
  const [late] = [item("confirm", { id: "late" })];
  hereToday([late], new Map([["late", "2026-12-24T07:00:00Z"]]), new Date("2026-12-24T20:00:00Z"), "America/Los_Angeles");
  assert.equal(late.here_today, false);
});

test("va12j-3: a note reached the User when its conversation was first submitted with it", () => {
  const submits = ["2026-12-23T18:00:00Z", "2026-12-24T18:00:00Z"];
  // Submitted again today for another reason: it has been there since yesterday.
  assert.equal(reachedAt("2026-12-23T17:00:00Z", submits), submits[0]);
  // Left for the User only since the conversation was opened again.
  assert.equal(reachedAt("2026-12-24T17:00:00Z", submits), submits[1]);
  assert.equal(reachedAt("2026-12-24T17:00:00Z", [...submits].reverse()), submits[1]);
  assert.equal(reachedAt("2026-12-24T19:00:00Z", submits), null);
  assert.equal(reachedAt(null, submits), null);
});

test("the question which of two days was meant is put to the User", () => {
  const asks = "Does Denise mean Friday, January 1 or Friday, January 8 for the photos?";
  assert.equal(questionToUser("Lydia Marsh", asks, "Denise Hart"), "Do you mean Friday, January 1 or Friday, January 8 for the photos?");
  assert.equal(askAboutNote("Lydia Marsh", asks, true, "Denise Hart"), "A question about Lydia: do you mean Friday, January 1 or Friday, January 8 for the photos?");
  assert.equal(askAboutNote("Lydia Marsh", "Is it Friday, January 1 or Friday, January 8 for the showing at 14 Fern Lane?", true, "Denise Hart"), "A question about Lydia: is it Friday, January 1 or Friday, January 8 for the showing at 14 Fern Lane?");
});

test("va3-F5: a question of the VA that names the client goes alone in place of the open question, and else stands behind the note", () => {
  const put = (note: string, own: string | null, question = true, client = "Megan and Tom Price", user = "Carol Hendricks") => askWith(askAboutNote(client, note, question, user), own, !!own && saysWho(own, client, user));
  const NOTE = "Have Megan and Tom settled on the earnest money amount, 10 or 15?";
  const OWN = "Is the earnest money 10 or 15 thousand dollars? Megan and Tom wanted to look at it again.";
  assert.equal(put(NOTE, OWN), OWN);
  assert.equal(put(NOTE, "Did Megan and Tom say 10 or 15"), "Did Megan and Tom say 10 or 15?");
  // va32-F2: also when the note says something behind its question, quoted or not.
  const MORE = "How much earnest money will Megan and Tom put down? Tom said maybe 5 or maybe 10, and they still have to talk it over.";
  assert.equal(put(MORE, OWN), OWN);
  assert.equal(put("How much earnest money will Megan put down? Tom said maybe 5.", OWN), OWN);
  assert.equal(put("Will the seller let Carol in? Dana said maybe.", "Will the seller of Dana let you in on Friday?", true, "Dana Whitfield"), "Will the seller of Dana let you in on Friday?");
  assert.equal(put("Will Tom offer 1.2 million? Tom said maybe.", OWN), OWN);
  assert.equal(put("Is the price firm? Nobody said.", "Will the Vances pay the full price?", true, "Mr. and Mrs. Vance"), `A question about Mr. and Mrs. Vance: is the price firm? Nobody said. Will the Vances pay the full price?`);
  assert.equal(put("Is the price firm? Nobody said.", "Will Mr. and Mrs. Vance pay the full price?", true, "Mr. and Mrs. Vance"), "Will Mr. and Mrs. Vance pay the full price?");
  assert.equal(put(MORE, "Is it 10 or 15?"), `${MORE} Is it 10 or 15?`);
  // A question behind a statement is not what the note asks, and one in the words of a statement is none.
  assert.equal(put('Megan asked "how much?" and Tom said 15.', OWN, false), `I noted this about Megan and Tom Price: "Megan asked 'how much?' and Tom said 15." ${OWN}`);
  // Where nothing stands in front of it, a statement that quotes a question is still none, and a question that quotes a word is still one.
  for (const said of ['Megan and Tom asked "how much?" and Megan said 15.', 'Megan and Tom asked "how much?" Megan said 15.']) assert.equal(askWith(said, OWN, true), `${said} ${OWN}`);
  assert.equal(askWith('Does "as is" mean that Megan and Tom are firm? Nobody said.', OWN, true), OWN);
  assert.equal(askWith('"How much will Megan and Tom put down?" Nobody said.', OWN, true), OWN);
  assert.equal(put("The amount is open. Will Tom decide? He was not sure.", OWN), `Still open about Megan and Tom Price: The amount is open. Will Tom decide? He was not sure. ${OWN}`);
  // Without the note in front nobody knows whose money it is.
  assert.equal(put(NOTE, "Is it 10 or 15?"), `${NOTE} Is it 10 or 15?`);
  // A statement is what the question is about.
  assert.equal(put("The earnest money is 15 thousand dollars.", OWN, false), `I noted this about Megan and Tom Price: "The earnest money is 15 thousand dollars." ${OWN}`);
  assert.equal(put(NOTE, null), NOTE);
  // One that still talks about the User is quoted, and goes too.
  assert.equal(put("Will the seller let Carol in?", "Will the seller of Dana let you in on Friday?", true, "Dana Whitfield"), "Will the seller of Dana let you in on Friday?");
  // A client with the first name of the User may be the User.
  assert.equal(put("Is the loan ready?", "Has Carol signed?", true, "Carol Reed"), "A question about Carol: is the loan ready? Has Carol signed?");
});
