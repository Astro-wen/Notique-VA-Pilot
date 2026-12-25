import assert from "node:assert/strict";
import { test } from "node:test";
import { compose, withLine, withoutLine } from "@/components/va/checkinWords";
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
