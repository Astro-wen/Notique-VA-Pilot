import assert from "node:assert/strict";
import { test } from "node:test";
import { compose, withLine, withoutLine } from "@/components/va/checkinWords";
import type { CheckinItem } from "@/lib/types";

const item = (kind: CheckinItem["kind"], over: Partial<CheckinItem> = {}): CheckinItem => ({ kind, id: kind, project_id: "p", project_name: "Nora Blake", title: "Request two years of HOA minutes", days: 1, task_id: null, ...over });
const HOA = item("suggested");
const RATE = item("waiting", { question: "do you want the 30 year rate" });
const SHED = item("question", { ask: "A question about Nora: does the shed stay?" });

test("a check-in about one thing is one sentence, and two or three are numbered", () => {
  assert.equal(compose([HOA], "Morgan", "Patrick"), "Hi Morgan, it's Patrick. For Nora Blake, should I request two years of HOA minutes?");
  assert.equal(compose([HOA, RATE, SHED], "Morgan", "Patrick"), "Hi Morgan, it's Patrick.\n1. For Nora Blake, should I request two years of HOA minutes?\n2. A question about Nora Blake: do you want the 30 year rate.\n3. A question about Nora: does the shed stay?");
  assert.equal(compose([], "Morgan", "Patrick"), "");
});

test("a VA who is not her assistant gives no name", () => {
  assert.equal(compose([SHED], "Morgan", null), "Hi Morgan. A question about Nora: does the shed stay?");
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
