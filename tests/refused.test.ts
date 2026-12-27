import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// A service that turns the whole account down, against one that slipped over a single piece of work. No network: every
// answer comes from here.
let answer: () => Response = () => Response.json({});
let asked = 0;

process.env.OPENROUTER_BASE_URL = "http://model.invalid/api/v1";
process.env.OPENROUTER_API_KEY = "standin";
process.env.ASSEMBLYAI_API_KEY = "standin";
globalThis.fetch = async () => {
  asked += 1;
  return answer();
};

const { checkCondition, draftFollowUp, getTranscription, startTranscription } = await import("@/lib/server/pipeline");
const { conversationProblem, draftProblem, watchProblem } = await import("@/lib/server/log");

const STOPPED = "This is not working right now. Tell your admin.";
const model = (status: number, message: string) => () => Response.json({ error: { message, code: status } }, { status });
const sound = (status: number, error: string) => () => Response.json({ error }, { status });
/** What a person may read of it. */
const said = async (work: () => Promise<unknown>) => {
  asked = 0;
  return work().then(
    (done) => JSON.stringify(done),
    (err: Error) => err.message,
  );
};
const read = () => draftFollowUp({ clientName: "Kim Garcia", condition: "The rate falls", finding: "It fell.", note: null, facts: [] });
const watch = () => checkCondition("The rate falls", "America/New_York");
const start = () => startTranscription("https://files.invalid/a.wav");
const poll = () => getTranscription("t1");

beforeEach(() => {
  console.error = () => {};
});

test("an empty account and a refused key say that the admin has to know, and nothing is asked twice", async () => {
  for (const [status, words] of [[401, "No auth credentials found"], [402, "Insufficient credits"], [403, "Key limit exceeded (monthly limit)."]] as const) {
    answer = model(status, words);
    for (const work of [read, watch]) assert.deepEqual([await said(work), asked], [STOPPED, 1], `${status} ${words}`);
  }
  for (const [status, words] of [[401, "Authentication error"], [402, "insufficient funds"], [400, "Your current account balance is negative. Please top up."]] as const) {
    answer = sound(status, words);
    for (const work of [start, poll]) assert.equal(await said(work), STOPPED, `${status} ${words}`);
  }
});

test("a slip, and a text or a recording that is turned down by itself, read as before", async () => {
  for (const [status, words] of [[403, "Your chosen model requires moderation and your input was flagged"], [429, "Rate limit exceeded"], [500, "Internal error"], [400, "Bad request"]] as const) {
    answer = model(status, words);
    assert.deepEqual([await said(read), asked], ["We could not read this conversation.", 2], `${status} ${words}`);
    assert.deepEqual([await said(watch), asked], ["The check did not work. Try again.", 2], `${status} ${words}`);
  }
  answer = sound(400, "audio_url is not valid");
  assert.equal(await said(start), "We could not read this conversation.");
  assert.equal(await said(poll), JSON.stringify({ status: "error", error: "audio_url is not valid" }));
  for (const status of [429, 500]) {
    answer = sound(status, "later");
    assert.equal(await said(poll), JSON.stringify({ status: "processing", unanswered: true }));
  }
});

test("the sentence is one that may be stored and shown", () => {
  for (const shown of [conversationProblem, draftProblem, watchProblem]) assert.equal(shown(STOPPED), STOPPED);
});
