import assert from "node:assert/strict";
import { test } from "node:test";
import { guessedIn, markedIn, nobodySaid, quoted } from "@/lib/client/guessed";

const talk = (...lines: string[]) => lines.map((l) => ({ speaker: l.split(": ")[0], text: l.split(": ").slice(1).join(": ") }));

test("d15: he or she in a note is a guess when the conversation has no such word", () => {
  const dana = talk("Dana: I am selling the house at 9 Elm Street.", "Hugo: I will send you the agreement by Friday.");
  assert.deepEqual(guessedIn("Dana is selling her house. She wants $515,000 for her place.", dana), ["her", "she"]);
  assert.deepEqual(guessedIn("so he can read it himself. That's his.", dana), ["he", "himself", "his"]);
  assert.deepEqual(guessedIn("She's ready.", dana), ["she"]);
  assert.deepEqual(guessedIn("Dana is selling the house there. This history is with Cher and Sheila.", dana), []);
  assert.deepEqual([guessedIn("", dana), guessedIn(null, dana), guessedIn("her house", [])], [[], [], []]);
});

test("d15: one word of the group in the conversation and nothing of that group is marked", () => {
  const lou = talk("Lou: He's my brother and I trust him.", "Hugo: Good.");
  assert.deepEqual(guessedIn("Lou and his brother want to sell his house.", lou), []);
  assert.deepEqual(guessedIn("Lou and her brother want to sell her house.", lou), ["her"]);
  assert.deepEqual(guessedIn("Lou said that hers is ready.", talk("Hugo: Lou told me: 'That is HERS.'")), []);
});

test("d82: a brother in the conversation may be he, but never the one whose brother it is", () => {
  const lou = talk("Lou: My brother Glen also owns the house.");
  assert.deepEqual(guessedIn("His brother Glen also owns the house", lou), ["his"]);
  assert.deepEqual(guessedIn("Lou co-owns the house with his older brother Glen.", lou), ["his"]);
  assert.deepEqual(guessedIn("Glen, Lou's brother, owns the house too, so he has to sign.", lou), []);
  assert.deepEqual(guessedIn("Write it so he can read it before signing.", lou), ["he"]);
  assert.deepEqual(guessedIn("Casey asks her husband Walt.", talk("Casey: I ask my husband Walt.")), ["her"]);
  assert.deepEqual(guessedIn("Mrs. Dent wants her keys.", talk("Mrs. Dent: I want the keys.")), []);
});

test("d15: a conversation in another language says he and she in its own words", () => {
  assert.deepEqual(guessedIn("Ana wants her keys.", talk("Ana: Quiero vender mi casa antes de marzo.")), []);
});

test("va1j-7: the line under a marked word says what to do", () => {
  assert.deepEqual([nobodySaid(["she"]), nobodySaid(["she", "her"])], ['Check "she". Nobody said it.', 'Check "she" or "her". Nobody said them.']);
});

test("d15: the words as they are marked and named", () => {
  assert.deepEqual([quoted(["her"], "or"), quoted(["her", "she"], "or"), quoted(["he", "his", "him"], "and")], ['"her"', '"her" or "she"', '"he", "his" and "him"']);
  assert.deepEqual(markedIn("Her house, where she is.", ["her", "she"]).filter((p) => p.guess).map((p) => p.text), ["Her", "she"]);
  assert.equal(markedIn("Her house, where she is.", ["her", "she"]).map((p) => p.text).join(""), "Her house, where she is.");
  assert.deepEqual(markedIn("There is a house.", ["her"]), [{ text: "There is a house.", guess: false }]);
});
