import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { TITLE_MAX, dropSent, readRequestDraft, splitRequest, tryOf, withRest, withoutRest, writeRequestDraft } from "@/lib/client/requestDraft";
import { sameTry } from "@/lib/client/tries";

const kept = new Map<string, string>();
Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } } });
beforeEach(() => kept.clear());

const typed = { pid: "none", title: "Order the sign", description: "Two of them", needed: "2026-12-30", hour: "15:00" };

test("hu-05: what was typed in New request comes back for the same User on the same page, and nowhere else", () => {
  writeRequestDraft("u1:", typed);
  assert.deepEqual({ ...readRequestDraft("u1:"), at: 0 }, { ...typed, scope: "u1:", at: 0 });
  assert.equal(readRequestDraft("u1:p1"), null);
  assert.equal(readRequestDraft("u2:"), null);
  writeRequestDraft("u1:", null);
  assert.equal(readRequestDraft("u1:"), null);
});

test("hu-01: after a lost answer and a reload the same words are still the same try", () => {
  const words = { title: typed.title, needed: typed.needed };
  const tried = sameTry(null, words);
  writeRequestDraft("u1:", { ...typed, tried });
  const back = readRequestDraft("u1:")?.tried;
  assert.equal(sameTry(back, words).id, tried.id);
  assert.notEqual(sameTry(back, { ...words, title: "Order two signs" }).id, tried.id);
});

test("hu-05: after three days it is gone, and a broken one is nothing", () => {
  writeRequestDraft("u1:", typed);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 73 * 3600 * 1000 });
  assert.equal(readRequestDraft("u1:"), null);
  assert.equal(kept.size, 0);
  mock.timers.reset();
  kept.set("notique.request.draft", "{");
  assert.equal(readRequestDraft("u1:"), null);
});

test("hu2-03, rb-2: what is typed in one place never takes away what was typed in another", () => {
  writeRequestDraft("u1:", typed);
  writeRequestDraft("u1:p1", { ...typed, title: "For Nora" });
  writeRequestDraft("u1:p1:start", { ...typed, title: "Write an update" });
  const titles = () => ["u1:", "u1:p1", "u1:p1:start"].map((s) => readRequestDraft(s)?.title);
  assert.deepEqual(titles(), ["Order the sign", "For Nora", "Write an update"]);
  // Sent or cancelled there, only that one goes.
  writeRequestDraft("u1:p1:start", null);
  assert.deepEqual(titles(), ["Order the sign", "For Nora", undefined]);
  writeRequestDraft("u1:p1", null);
  assert.deepEqual(titles(), ["Order the sign", undefined, undefined]);
  writeRequestDraft("u1:", null);
  assert.equal(kept.size, 0);
});

test("rb-2: words that were kept before there was a place for each are still there", () => {
  kept.set("notique.request.draft", JSON.stringify({ ...typed, scope: "u1:p1", at: Date.now() }));
  assert.equal(readRequestDraft("u1:p1")?.title, typed.title);
  writeRequestDraft("u1:", { ...typed, title: "Another" });
  assert.deepEqual([readRequestDraft("u1:")?.title, readRequestDraft("u1:p1")?.title], ["Another", typed.title]);
});

/** Nothing repeated and nothing lost: the two read one after the other are the words that were typed. */
const whole = (words: string) => {
  const { title, rest } = splitRequest(words);
  assert.ok(title.length <= TITLE_MAX, title);
  assert.equal(rest ? `${title} ${rest}` : title, words.trim());
  return { title, rest };
};

test("ua3j-1, hd3-3: what is longer than the name of a request goes on in its details, and no word is lost", () => {
  // Fits, also to the last letter.
  assert.deepEqual(whole("Order the sign. Two of them."), { title: "Order the sign. Two of them.", rest: "" });
  assert.equal(whole("a".repeat(TITLE_MAX)).rest, "");
  // One long sentence: up to the last whole word.
  const one = "Please write to John Kim about the Oak Street house: the roof was done in 2019, the seller leaves the washer, and tell him clearly that the price is firm at $615,000 and that we need his answer by Tuesday at noon.";
  assert.deepEqual(whole(one), { title: "Please write to John Kim about the Oak Street house: the roof was done in 2019, the seller leaves the washer, and tell him clearly that the", rest: "price is firm at $615,000 and that we need his answer by Tuesday at noon." });
  // Several: up to the last end of a sentence that fits, and the number at the end is there.
  const several = "Move the photo day to Wednesday, same time (10 in the morning). Tell the photographer. Please tell Janice, and call Brian first at (503) 555-0136 because she is at her mother's until then.";
  assert.deepEqual(whole(several), { title: "Move the photo day to Wednesday, same time (10 in the morning). Tell the photographer.", rest: "Please tell Janice, and call Brian first at (503) 555-0136 because she is at her mother's until then." });
  const number = `Call the roofer about the leak over the garage and ask when the crew can come. ${"Ask about the price too ".repeat(4)}and give them this number: (503) 555-0136`;
  assert.ok(whole(number).rest.endsWith("(503) 555-0136"));
  // Never cut in the middle of the number.
  for (let n = 0; n < 30; n++) assert.ok(!/\d\)?$/.test(whole(`${"word ".repeat(23)}${"x".repeat(n + 1)} call (503) 555 0136 because of the roof`).title.replace(/\(503\) 555 0136$/, "")));
  // The word ends exactly where the room does.
  assert.equal(whole(`${"b".repeat(TITLE_MAX)} c`).title, "b".repeat(TITLE_MAX));
});

test("ua3j-1: a point that ends no sentence does not end the name", () => {
  const { title } = whole(`Ask Mr. Kim and Dr. Lee about the house at 12 St. James at 3 p.m. on Tuesday or $1.2 million ${"and so on ".repeat(12)}`);
  assert.ok(!/(?:Mr|Dr|St|p\.m)\.$/.test(title), title);
  assert.ok(title.length > 120);
  for (const words of ["Send the papers to John Kim on Jan. 12 at noon", "Meet the painter at 12 Oak Ln. and give the keys", "Write that the lot has 4,000 sq. ft. of grass"]) assert.ok(whole(`${words} ${"and so on ".repeat(14)}`).title.length > 120, words);
  // A question and a quote end one.
  assert.equal(whole(`Did she say "I will sign."? ${"Then we go on and on ".repeat(8)}`).title, 'Did she say "I will sign."?');
  // One word without an end is cut, and not through a sign.
  const link = `https://example.com/${"a".repeat(200)}`;
  const cut = splitRequest(link);
  assert.equal(cut.title + cut.rest, link);
  const signs = "\u{1F600}".repeat(100);
  const parts = splitRequest(`x${signs}`);
  assert.equal(parts.title + parts.rest, `x${signs}`);
  assert.ok(!/[\uD800-\uDBFF]$/.test(parts.title));
});

test("ua3j-1: the rest stands above what was typed under Details", () => {
  assert.equal(withRest("and the rest.", " Two of them\n"), "and the rest.\n\nTwo of them");
  assert.equal(withRest("", "Two of them"), "Two of them");
  assert.equal(withRest("and the rest.", "  "), "and the rest.");
});

test("hu3-06, rb3-1: after a lost answer the same words are the same request, with the photo or without", () => {
  const tried = sameTry(null, tryOf({ ...typed, files: ["leak.jpg"] } as typeof typed));
  writeRequestDraft("u1:p1", { ...typed, tried });
  const back = readRequestDraft("u1:p1")!;
  assert.equal(sameTry(back.tried, tryOf(back)).id, tried.id);
  for (const other of [{ title: "Order two signs" }, { pid: "p2" }, { needed: "2026-12-31" }, { hour: "" }, { description: "" }]) assert.notEqual(sameTry(back.tried, tryOf({ ...back, ...other })).id, tried.id);
});

test("hu3-07: an answer that comes late takes only the words it is about", () => {
  const tried = sameTry(null, tryOf(typed));
  writeRequestDraft("u1:p1", { ...typed, tried });
  writeRequestDraft("u1:", { ...typed, tried: sameTry(null, tryOf(typed)) });
  dropSent("u1:p1", tried);
  assert.equal(readRequestDraft("u1:p1"), null);
  assert.equal(readRequestDraft("u1:")?.title, typed.title);
  // Typed since, in the same form: the last try is still the old one.
  writeRequestDraft("u1:p1", { ...typed, title: "Ask the city about the permit", tried });
  dropSent("u1:p1", tried);
  assert.equal(readRequestDraft("u1:p1")?.title, "Ask the city about the permit");
  dropSent("u2:", tried);
});

test("ua3j-1: Edit request saved again after a lost answer does not put the rest there twice", () => {
  const put = { title: "Write to John Kim.", rest: "The price is firm." };
  // It arrived, and the window has the request as it is now.
  assert.equal(withoutRest("The price is firm.\n\nOne hour.", put.title, [put]), "One hour.");
  assert.equal(withoutRest("The price is firm.", put.title, [put]), "");
  // Sent with other words since: the first ones go all the same, whichever try has arrived.
  assert.equal(withoutRest("The price is firm.\n\nOne hour.", put.title, [put, { title: "Call John Kim.", rest: "Ask him." }]), "One hour.");
  // It did not arrive, or those are other words: nothing is taken away.
  assert.equal(withoutRest("The price is firm.\n\nOne hour.", "Write to John", [put]), "The price is firm.\n\nOne hour.");
  assert.equal(withoutRest("The price is firm. Tell him.", put.title, [put]), "The price is firm. Tell him.");
  assert.equal(withoutRest("One hour.", put.title, [put, { title: put.title, rest: "" }]), "One hour.");
});
