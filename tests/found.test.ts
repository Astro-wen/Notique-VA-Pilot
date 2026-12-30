import assert from "node:assert/strict";
import { test } from "node:test";
import { foundIn } from "@/lib/client/found";

const marked = (text: string, words: string) => foundIn(text, words).map((p) => (p.found ? `[${p.text}]` : p.text)).join("");

test("R93: every match in a line is marked, whatever its capitals, and no word is lost", () => {
  assert.equal(marked("The kitchen is small. A new Kitchen costs more.", "kitchen"), "The [kitchen] is small. A new [Kitchen] costs more.");
  assert.equal(marked("Kitchen", "kitchen"), "[Kitchen]");
  assert.equal(marked("No such word here.", "roof"), "No such word here.");
  assert.equal(marked("Nothing is searched.", ""), "Nothing is searched.");
});

test("R93: signs in the search are signs, not a pattern", () => {
  assert.equal(marked("It costs $30,000. (Plus tax.)", "$30,000."), "It costs [$30,000.] (Plus tax.)");
  assert.equal(marked("It costs $30,000. (Plus tax.)", "(plus"), "It costs $30,000. [(Plus] tax.)");
  assert.equal(marked("a.b a-b", "a.b"), "[a.b] a-b");
  assert.equal(marked("What? Now?", "?"), "What[?] Now[?]");
  assert.equal(marked("C:\\deals", "\\"), "C:[\\]deals");
});
