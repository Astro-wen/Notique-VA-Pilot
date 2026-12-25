import assert from "node:assert/strict";
import { test } from "node:test";
import { phoneToOffer, type PhoneSources, type SaidLine } from "@/lib/server/clientPhone";

const said = (...lines: string[]): SaidLine[] =>
  lines.map((l) => {
    const at = l.indexOf(": ");
    return { speaker: l.slice(0, at), text: l.slice(at + 2) };
  });

/** What is offered for Walter Nance, client of Diane Porter, after one conversation. */
function offer(lines: string[], more: Partial<PhoneSources> = {}): string | null {
  return phoneToOffer({ clientName: "Walter Nance", userName: "Diane Porter", conversations: [said(...lines)], notes: [], doubted: [], taken: [], ...more });
}
const HIS = "+14805550142";

test("one number the client gives as his own is offered", () => {
  for (const line of [
    "Walter: My cell is 480 555 0142",
    "Walter Nance: my new number is (480) 555-0142, text is best",
    "Walter: Can you call me at 480-555-0142 after five?",
    "Walter: Best number for me is 480.555.0142",
    "Walter: 480 555 0142 is my cell",
    "Walter: Sounds good. Reach me at +1 480 555 0142.",
  ])
    assert.equal(offer([line]), HIS, line);
});

test("the end of his email and his answer to a question count", () => {
  assert.equal(offer(["Walter Nance: Please send the list when you have it. Thanks, Walter Nance 480 555 0142"]), HIS);
  assert.equal(offer(["Walter Nance: Please send the list.", "Walter Nance: Walter Nance", "Walter Nance: Cell: 480 555 0142"]), HIS);
  assert.equal(offer(["Diane: What is the best number for you?", "Walter: It's 480 555 0142"]), HIS);
  assert.equal(offer(["Diane: What's your cell?", "Walter: 480-555-0142"]), HIS);
  assert.equal(offer(["Diane: What is your lender's number?", "Walter: 480 555 0142"]), null);
});

test("a number somebody else gives with his name is offered", () => {
  assert.equal(offer(["Diane: Walter's cell is 480 555 0142."]), HIS);
  assert.equal(offer(["Note: Call Walter at 480 555 0142 before Friday."]), HIS);
  assert.equal(offer(["Diane: Is Walter's cell 480 555 0142?"]), null);
});

test("a verified note about him counts, a doubted one stops the offer", () => {
  assert.equal(offer([], { notes: ["Walter Nance: buyer, best reached at 480-555-0142."] }), HIS);
  assert.equal(offer([], { notes: ["Walter Nance: buyer; his cell is 480-555-0142."] }), HIS);
  assert.equal(offer([], { notes: ["Priya Nair: Walter's lender, reachable at 480-555-0142."] }), null);
  assert.equal(offer(["Walter: My cell is 480 555 0142"], { doubted: ["Walter's cell is 480-555-0142."] }), null);
});

test("two numbers offer nothing", () => {
  assert.equal(offer(["Walter: My cell is 480 555 0142", "Walter: My cell is 480 555 0177"]), null);
  assert.equal(offer(["Walter: My cell is 480 555 0142", "Diane: Great", "Walter: After Monday try 480 555 0177"]), null);
  assert.equal(offer(["Walter: My cell is 480 555 0142"], { conversations: [said("Walter: My cell is 480 555 0142"), said("Diane: Walter's new number is 480 555 0177.")] }), null);
  // The same number twice is one number.
  assert.equal(offer(["Walter: My cell is 480 555 0142", "Diane: Got it", "Walter: Again, my cell is (480) 555-0142"]), HIS);
});

test("the User's own number is never offered", () => {
  assert.equal(offer(["Diane: Hi Walter, my cell is 480 555 0142"]), null);
  assert.equal(offer(["Diane: Give me a call Walter at 480 555 0142"]), null);
  assert.equal(offer(["Diane: Walter, 480 555 0142. Any time."]), null);
  assert.equal(offer(["Walter: My cell is 480 555 0142"], { taken: [HIS] }), null);
  // Hers beside his does not stand in the way.
  assert.equal(offer(["Diane: Hi Walter, call me at 602 555 0119", "Walter: My cell is 480 555 0142"]), HIS);
});

test("a lender's number beside the lender's name is not his", () => {
  assert.equal(offer(["Walter: My lender is Priya Nair, 480 555 0142"]), null);
  assert.equal(offer(["Walter: Call Priya Nair at 480 555 0142"]), null);
  assert.equal(offer(["Walter: Here is the roofer", "Walter: 480 555 0142"]), null);
  assert.equal(offer(["Priya Nair (first-harbor-lending.example): Reach me at 480 555 0142"]), null);
  assert.equal(offer(["Walter: Priya Nair, my lender, is at 602 555 0133.", "Diane: And you?", "Walter: My cell is 480 555 0142"]), HIS);
});

test("a number already on another client is not offered", () => {
  assert.equal(offer(["Walter: My cell is 480 555 0142"], { taken: ["+16025550111", HIS] }), null);
});

test("in doubt there is no offer", () => {
  for (const line of [
    "Walter: 480 555 0142",
    "Walter: My old cell was 480 555 0142",
    "Walter: My cell is 480 555 0142 until Friday",
    "Walter: Call me at my sister's, 480 555 0142",
    "Walter: My cell is 480 555 0142 but it's shared",
    "Walter: Don't call me at 480 555 0142",
    "Walter: My work number is 480 555 0142",
    "Walter: 480 555 0142 is the gate",
    "Walter: Call me at 480 555 0142 ext 12",
    "Walter: The listing number is 4805550142",
    "Speaker B: My cell is 480 555 0142",
    "Diane: Walter called. His cell is 480 555 0142",
    "Walter: My cell is 555 0142",
    "Walter: Rick said call me at 480 555 0142",
    "Walter: The roofer texted this. Call me at 480 555 0142",
    "Walter: Rick:\nCall me at 480 555 0142",
  ])
    assert.equal(offer([line]), null, line);
});

test("another person with the client's first name leaves only the full name", () => {
  const lines = ["Diane: Walter Kim is the lender.", "Diane: Walter's cell is 480 555 0142."];
  assert.equal(offer(lines), null);
  assert.equal(offer(["Diane: Walter Kim is the lender.", "Diane: Walter Nance's cell is 480 555 0142."]), HIS);
  assert.equal(offer(["Walter: My cell is 480 555 0142"], { userName: "Walter Porter" }), null);
});

test("a couple shares a card, so one number of either is offered and two are not", () => {
  const couple = { clientName: "Ray and Connie Alvarado", userName: "Diane Porter" };
  assert.equal(offer(["Connie: My cell is 480 555 0142"], couple), HIS);
  assert.equal(offer(["Ray: Call Connie at 480 555 0142."], couple), HIS);
  assert.equal(offer(["Ray: Best to call Connie, not me, I'm on job sites all day. 480-555-0142"], couple), null);
  assert.equal(offer(["Connie: My cell is 480 555 0142", "Ray: My cell is 480 555 0177"], couple), null);
});
