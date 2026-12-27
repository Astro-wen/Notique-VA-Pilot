import assert from "node:assert/strict";
import { test } from "node:test";
import { changedAfter, changedAfterForUser, changedSince, placesIn, stillStands, surelyRead, type ChangeNote, type WordStep, wordSteps } from "@/lib/server/changes";
import { doubtLine, doubtsIn, keepLine } from "@/lib/server/doubt";
import { NEEDED_BY, actsIn, hangsOn, ticketDay, type Act, type ChainNote, type LogRow } from "@/lib/server/needed";
import { amountParts } from "@/lib/client/amounts";
import { olderDay, olderDayMarks } from "@/lib/client/otherDay";

/* ---------- The day a ticket is wanted by ---------- */

test("a day set on a ticket is when the User needs it, a promise stays a promise", () => {
  const promise = { section: "next_steps", tag: "User", verdict: "pending", follow_up_date: "2026-12-28" };
  const request = { ...promise, tag: "Request" };
  const day = "2026-12-30";
  assert.deepEqual(ticketDay(null, undefined), { day: null, request: false });
  assert.deepEqual(ticketDay(null, day), { day, request: true });
  assert.deepEqual(ticketDay(null, null), { day: null, request: false });
  assert.deepEqual(ticketDay({ ...promise, section: "questions" }, day), { day, request: true });
  assert.deepEqual([ticketDay(promise, undefined), ticketDay(promise, day), ticketDay(promise, null)], [{ day: "2026-12-28", request: false }, { day, request: false }, { day: null, request: false }]);
  assert.deepEqual([ticketDay(request, undefined), ticketDay(request, day)], [{ day: "2026-12-28", request: true }, { day, request: true }]);
});

/* ---------- What a ticket hangs on (DATES-7 A) ---------- */

const hour = (h: number) => `2026-12-24T${String(h).padStart(2, "0")}:00:00Z`;
const link = (id: string, h: number, title: string, day: string | null, words: string, fallen = false): ChainNote => ({ id, at: hour(h), day, statement: `Diane will send the comps ${words}.`, title, fallen });
const one = (fallen = false) => link("one", 1, "First meeting", "2026-12-25", "by Friday, December 25", fallen);
const two = (fallen = false) => link("two", 2, "Connie called", "2026-12-30", "by Wednesday, December 30", fallen);
const three = (fallen = false) => link("three", 3, "Ray called", "2027-01-04", "by Monday, January 4", fallen);
const AFTER_TWO = 'After "Connie called": Diane will send the comps by Wednesday, December 30.';
const AFTER_THREE = 'After "Ray called": Diane will send the comps by Monday, January 4.';
const edit = (h: number, day: string | null, from: string | null, by = "Diane Cole"): Act => ({ at: hour(h), by, note: null, ticket: "t", day, from });
const hangs = (chain: ChainNote[], ...acts: Act[]) => { const { note, day, line } = hangsOn(chain, acts); return [note, day, line]; };

test("the ticket hangs on the newest note that stands, with its day and its line", () => {
  assert.deepEqual(hangs([one()]), ["one", "2026-12-25", null]);
  assert.deepEqual(hangs([one(), two()]), ["two", "2026-12-30", AFTER_TWO]);
  assert.deepEqual(hangs([one(), two(), three()]), ["three", "2027-01-04", AFTER_THREE]);
  // A1, P5 and P6: the newer one fell.
  assert.deepEqual(hangs([one(), two(true)]), ["one", "2026-12-25", null]);
  // A2: whichever of them fell, and in whatever order they were checked.
  assert.deepEqual(hangs([one(), two(true), three()]), ["three", "2027-01-04", AFTER_THREE]);
  assert.deepEqual(hangs([one(), two(true), three(true)]), ["one", "2026-12-25", null]);
  assert.deepEqual(hangs([one(), two(), three(true)]), ["two", "2026-12-30", AFTER_TWO]);
  // The first one fell: what is left is still the promise made anew.
  assert.deepEqual(hangs([one(true), two()]), ["two", "2026-12-30", AFTER_TWO]);
  assert.deepEqual(hangs([one(true), two(true)]), [null, null, null]);
  // B: a standing note without a day has none, and never the one of the note before.
  assert.deepEqual(hangs([one(), { ...two(), day: null, statement: "Diane will send the comps." }]), ["two", null, 'After "Connie called": Diane will send the comps.']);
});

test("a day set by hand decides until a newer note arrives, also when the note it was set on falls", () => {
  const jan8 = "Diane changed the day from Friday, December 25 to Friday, January 8.";
  const moved = edit(2, "2027-01-08", "2026-12-25");
  assert.deepEqual(hangs([one()], moved), ["one", "2027-01-08", jan8]);
  assert.deepEqual(hangs([one(), three()], moved), ["three", "2027-01-04", AFTER_THREE]);
  assert.deepEqual(hangs([one(), three(true)], moved), ["one", "2027-01-08", jan8]);
  assert.deepEqual(hangs([one(), two(true)], edit(4, "2027-01-08", "2026-12-30")), ["one", "2027-01-08", "Diane changed the day from Wednesday, December 30 to Friday, January 8."]);
  // Her correction of the note that fell had other words too. Only its day is left.
  const fix: Act = { at: hour(4), by: "Diane Cole", note: "two", day: "2027-01-08", from: "2026-12-30", changed: { statement: "Diane will send five comps.", due: "2027-01-08" } };
  assert.deepEqual(hangs([one(), two()], fix), ["two", "2027-01-08", "Corrected by Diane: Diane will send five comps. Due Friday, January 8."]);
  assert.deepEqual(hangs([one(), two(true)], fix), ["one", "2027-01-08", "Diane changed the day from Wednesday, December 30 to Friday, January 8."]);
  // The VA set it on a note that had been thrown out. It counts once that note stands again.
  const thrown: Act = { at: hour(4), by: "Patrick Hale", note: "two", day: "2027-01-08", off: true };
  assert.deepEqual(hangs([one(), two(true)], thrown), ["one", "2026-12-25", null]);
  assert.deepEqual(hangs([one(), two()], thrown), ["two", "2027-01-08", "Patrick set the day to Friday, January 8."]);
});

test("A3: when the day is taken away no line names one", () => {
  const off = edit(4, null, "2026-12-30");
  assert.deepEqual(hangs([one(), two()], off), ["two", null, null]);
  // A sentence without a day may stay, without the due day behind it.
  assert.deepEqual(hangs([one(), { ...two(), statement: "Diane will use $479,000 for 12 homes near Marketing St." }], off), ["two", null, 'After "Connie called": Diane will use $479,000 for 12 homes near Marketing St.']);
  for (const words of ["on the 4th", "by tomorrow", "by Monday", "by 1/4", "by Jan. 4"]) assert.deepEqual(hangs([one(), { ...two(), statement: `Diane will send them ${words}.` }], off), ["two", null, null], words);
  // Her words stay, without the day behind them.
  const fix: Act = { at: hour(3), by: "Diane", note: "two", day: "2027-01-08", changed: { statement: "Diane will send five comps.", due: "2027-01-08" } };
  assert.deepEqual(hangs([one(), two()], fix, off), ["two", null, "Corrected by Diane: Diane will send five comps."]);
});

test("DATES-8 A: the note that decided the day says what the day is, and a day set by hand keeps what the day was", () => {
  const shoot = (h: number, day: string, words: string, fallen = false) => ({ ...link("shoot", h, "Connie called", day, "", fallen), statement: `Diane will book the photographer for ${words}.` });
  const jan7 = shoot(2, "2027-01-07", "Thursday, January 7 at 10 AM");
  const kind = (chain: ChainNote[], ...acts: Act[]) => hangsOn(chain, acts).kind;
  const by = { day_kind: "by", day_time: null };
  assert.deepEqual(kind([one(), jan7]), { day_kind: "for", day_time: "10 AM" });
  assert.deepEqual(kind([one(), { ...jan7, fallen: true }]), by);
  // Moved in a field that was named "Day": still the day of the shoot. The time was the old day's.
  assert.deepEqual(kind([jan7], edit(3, "2027-01-08", "2027-01-07")), { day_kind: "for", day_time: null });
  assert.deepEqual(kind([jan7], edit(3, "2027-01-08", "2027-01-07"), edit(4, "2027-01-11", "2027-01-08")), { day_kind: "for", day_time: null });
  // "Promised before Wed, Dec 30" moved to Dec 31 in the field named "Promised before".
  const ready: ChainNote = { ...link("ready", 2, "Walt called", "2026-12-30", ""), statement: "Harold will send Walt three homes before Wednesday, December 30." };
  assert.deepEqual(kind([ready], edit(3, "2026-12-31", "2026-12-30")), { day_kind: "before", day_time: null });
  // A deadline stays one, and so does a day set where there was none.
  assert.deepEqual(kind([one()], edit(3, "2027-01-08", "2026-12-25")), by);
  assert.deepEqual(kind([{ ...jan7, day: null, statement: "Diane will book the photographer." }], edit(3, "2027-01-08", null)), by);
  assert.equal(kind([jan7], edit(3, null, "2027-01-07")), null);
  // Her new words with the same day: the note still decides.
  const words: Act = { at: hour(3), by: "Diane Cole", note: "shoot", changed: { statement: "Diane will book the photographer for Thursday, January 7 at 1 PM." } };
  assert.deepEqual(kind([{ ...jan7, statement: words.changed?.statement ?? "" }], words), { day_kind: "for", day_time: "1 PM" });
  // She moves the shoot in Fix. Her sentence writes the new day out, so the sentence says what the day is.
  const moved = { ...jan7, day: "2027-01-08", statement: "Diane will book the photographer for Friday, January 8 at 1 PM." };
  assert.deepEqual(kind([moved], edit(3, "2027-01-08", "2027-01-07")), { day_kind: "for", day_time: "1 PM" });
  // Moved again in the field after that: her sentence still says what the day she left was.
  assert.deepEqual(kind([moved], edit(3, "2027-01-08", "2027-01-07"), edit(4, "2027-01-14", "2027-01-08")), { day_kind: "for", day_time: null });
});

test("the log gives the acts that count: what was taken back is gone, and an older format still reads", () => {
  const row = (h: number, action: string, detail: LogRow["detail"], object_id = "one", actor_id: string | null = "d"): LogRow => ({ object_id, actor_id, action, detail, at: hour(h) });
  const read = (...rows: LogRow[]) => { const { acts, arrived } = actsIn(rows, { d: "Diane Cole", p: "Patrick Hale" }); return [acts.filter((a) => a.day !== undefined).map((a) => a.day), arrived.get("one")]; };
  const fix = { statement: "x", due: "2026-12-30", day_from: "2026-12-25", before_follow_up_date: "2026-12-25", standing: null };
  assert.deepEqual(read(row(1, "fact.correct", fix)), [["2026-12-30"], "2026-12-25"]);
  assert.deepEqual(read(row(1, "fact.correct", fix), row(2, "fact.correct_undo", { standing: null })), [[], "2026-12-25"]);
  // Two corrections, one taken back.
  assert.deepEqual(read(row(1, "fact.correct", fix), row(2, "fact.correct", { ...fix, due: "2027-01-04", before_follow_up_date: "2026-12-30" }), row(3, "fact.correct_undo", {})), [["2026-12-30"], "2026-12-25"]);
  // Words alone set no day, also when they repeat the one she had set.
  assert.deepEqual(read(row(1, "fact.correct", { statement: "y", due: "2026-12-30", before_follow_up_date: "2026-12-30" })), [[], "2026-12-30"]);
  // A decision taken back takes its day along, and a day saved by itself stays.
  const day = (over: object) => ({ day: "2027-01-04", before: "2026-12-25", ...over });
  assert.deepEqual(read(row(1, "fact.day", day({ only: false })), row(2, "fact.day", { undo: true, before: "2027-01-04" })), [[], "2026-12-25"]);
  assert.deepEqual(read(row(1, "fact.day", day({ only: true })), row(2, "fact.day", { undo: true, before: "2027-01-04" })), [["2027-01-04"], "2026-12-25"]);
  // Rows of the product itself are no acts.
  assert.deepEqual(read(row(1, NEEDED_BY, { needed_by: "2027-01-04" }, "t", null), row(2, NEEDED_BY, { follows_note: true }, "t", null), row(3, NEEDED_BY, { needed_by: "2027-01-08", before: null }, "t")), [["2027-01-08"], undefined]);
});

/* ---------- What changed since a ticket was opened ---------- */

const OPENED = "2026-12-20T10:00:00Z";
const task = (over = {}) => ({ created_at: OPENED, status: "in_progress", delivered_at: null, title: "Send three homes", description: "Three homes near the park.", ...over });
let n = 0;
const note = (over: Partial<ChangeNote>): ChangeNote => ({ id: `n${(n += 1)}`, section: "budget", tag: null, statement: "x", verdict: "approved", change_type: "new", changed_from: null, supersedes_id: null, resolved_at: null, created_at: "2026-12-19T10:00:00Z", checked: true, ...over });
/** What the User changed on a note: when, what it said until then and what it says since. */
const step = (when: string, from: string, to: string): WordStep[] => [{ at: when, from, to, byUser: true }];
const since = (notes: ChangeNote[], fixes: [string, WordStep[]][] = [], over = {}) => changedSince(task(over), notes, new Map(fixes)).map((c) => [c.statement, c.before]);

test("nothing changed: a ticket carries nothing", () => {
  const old = note({ statement: "The budget is $900,000." });
  // Known before the ticket, new without replacing anything, or off the record.
  assert.deepEqual(since([old, note({ statement: "They like the park.", created_at: "2026-12-22T10:00:00Z" }), note({ statement: "The budget was $1.", supersedes_id: old.id, created_at: "2026-12-22T10:00:00Z", verdict: "declined" })]), []);
  assert.deepEqual(since([]), []);
});

test("a price the User corrected stands beside the ticket, with what the note said before", () => {
  const price = note({ statement: "The list price is $479,000." });
  const fix: [string, WordStep[]] = [price.id, step("2026-12-21T10:00:00Z", "The list price is $489,000.", price.statement)];
  assert.deepEqual(since([price], [fix]), [["The list price is $479,000.", "The list price is $489,000."]]);
  // Before the ticket, or after it was delivered, it is not news for this ticket.
  assert.deepEqual(since([price], [[price.id, step("2026-12-20T09:00:00Z", "The list price is $489,000.", price.statement)]]), []);
  assert.deepEqual(since([price], [fix], { status: "delivered", delivered_at: "2026-12-21T09:00:00Z" }), []);
  assert.equal(since([price], [fix], { status: "in_progress", delivered_at: "2026-12-21T09:00:00Z" }).length, 1);
  // Only the day of the note was changed.
  assert.deepEqual(since([price], [[price.id, step("2026-12-21T10:00:00Z", "The list price is $479,000", price.statement)]]), []);
});

test("a later conversation that rules out a home says so on the ticket", () => {
  const liked = note({ section: "properties", tag: "Liked", statement: "They like 55 Alder Ct." });
  const out = note({ section: "properties", tag: "Ruled out", statement: "They ruled out 55 Alder Ct because of the stairs.", supersedes_id: liked.id, change_type: "changed", created_at: "2026-12-22T10:00:00Z" });
  assert.deepEqual(since([liked, out]), [[out.statement, liked.statement]]);
  // It replaced nothing, so it is a new note and no change.
  assert.deepEqual(since([liked, { ...out, supersedes_id: null }]), []);
});

const at = (day: number) => `2026-12-${day}T10:00:00Z`;

test("the newest five, only what stands now, and not what the ticket already says or another ticket is for", () => {
  const old = note({ statement: "The budget is $800,000." });
  const second = note({ statement: "The budget is $850,000.", supersedes_id: old.id, change_type: "changed", changed_from: "$800,000", created_at: at(21) });
  const third = note({ statement: "The budget is $900,000.", supersedes_id: second.id, change_type: "changed", changed_from: "$850,000", created_at: at(22) });
  // Compared with what stood when the ticket was opened, not with what was said in between.
  assert.deepEqual(since([old, second, third]), [[third.statement, "$800,000"]]);
  assert.deepEqual(since([old, second, third], [], { description: `After "Connie called": ${third.statement}\n\nHomes.` }), []);
  // The answer to a question changes nothing that stood, and a promise stands in the first line of its own ticket.
  const asked = note({ section: "questions", statement: "Do they need a loan?" });
  assert.deepEqual(since([asked, note({ statement: "They pay cash.", supersedes_id: asked.id, created_at: at(22) })]), []);
  const promised = note({ section: "next_steps", tag: "User", statement: "Send the forms by Monday." });
  assert.deepEqual(since([promised, note({ section: "next_steps", tag: "User", statement: "Send the forms by Friday.", supersedes_id: promised.id, created_at: at(22) })]), []);
  const many = Array.from({ length: 7 }, (_, i) => [note({ id: `old${i}`, section: "needs", statement: `Wish ${i}.` }), note({ section: "needs", statement: `Change ${i}.`, supersedes_id: `old${i}`, created_at: `2026-12-22T1${i}:00:00Z` })]).flat();
  assert.deepEqual(since(many).map(([s]) => s), ["Change 6.", "Change 5.", "Change 4.", "Change 3.", "Change 2."]);
});

test("K3: one list price is listed, the one the User corrected, and nothing about who the people are", () => {
  const first = note({ section: "decisions", statement: "214 Larkspur Ln is to be listed at $612,000." });
  const price = note({ section: "decisions", statement: "214 Larkspur Ln is to be listed at $579,000.", supersedes_id: first.id, changed_from: "$612,000", created_at: at(21) });
  const fix: [string, WordStep[]] = [price.id, step(at(22), "214 Larkspur Ln is to be listed at $589,000.", price.statement)];
  const role = note({ section: "people", statement: "Harriet Boone: owner and seller, wants to list it at $612,000." });
  const people = note({ section: "people", statement: "Harriet Boone: owner and seller, wants to list it at $589,000.", supersedes_id: role.id, created_at: at(21) });
  const spoken = note({ section: "properties", subject: "214 Larkspur Ln", statement: "The asking price is $612,000." });
  const again = note({ section: "properties", subject: "214 Larkspur Ln", statement: "The asking price is $589,000.", supersedes_id: spoken.id, created_at: at(23) });
  const all = [first, price, role, people, spoken, again];
  // Work on that listing. A search for homes to buy would not rest on its price.
  const on = { title: "Pull comparable sales for the listing" };
  // The ticket was opened on $612,000. What her note said before she corrected it came later.
  assert.deepEqual(since(all, [fix], on), [[price.statement, "$612,000"]]);
  assert.deepEqual(since(all, [fix]), []);
  // Without a correction the newest counts.
  assert.deepEqual(since(all, [], on).map(([s]) => s), [again.statement]);
  // Two homes have two prices.
  const alder = note({ section: "properties", subject: "55 Alder Ct", statement: "55 Alder Ct is listed at $700,000.", supersedes_id: "gone", created_at: at(20).replace("T10", "T12") });
  assert.equal(since([...all, alder], [], on).length, 2);
});

test("K3 and R7: a change that shares nothing with the request is left out", () => {
  const old = note({ statement: "214 Larkspur Ln is to be listed at $612,000." });
  const price = note({ statement: "214 Larkspur Ln is to be listed at $579,000.", supersedes_id: old.id, created_at: at(21) });
  const open = note({ section: "timeline", statement: "The open house at 214 Larkspur Ln is on Saturday, January 9." });
  const moved = note({ section: "timeline", statement: "The open house is on Sunday, January 10.", supersedes_id: open.id, created_at: at(22) });
  const on = (title: string, description = "") => changedSince(task({ title, description }), [old, price, open, moved], new Map(), ["Harriet Boone", "Morgan Bailey"]).map((c) => c.statement);
  assert.deepEqual(on("Draft the listing brochure"), [moved.statement, price.statement]);
  // G8: neither sold prices nor a net sheet rests on an open house.
  for (const title of ["Pull three comparable sales near 214 Larkspur Ln", "Prepare a seller net sheet"]) assert.deepEqual(on(title), [price.statement], title);
  // A house that both speak of is not enough. The open house itself is.
  assert.deepEqual(on("Find two house cleaners", "Two cleaners who can come to 214 Larkspur Ln, with prices, for Harriet."), []);
  assert.deepEqual(on("Find two house cleaners", "They have to be done before the open house."), [moved.statement]);
  assert.deepEqual(on("Write two lines for Harriet Boone", "She asked about parking."), []);
  // It names the old price, so the new one matters.
  assert.deepEqual(on("Write two lines for Harriet Boone", "Say that we start at $612,000."), [price.statement]);
});

test("a price that changed twice is compared with what the ticket was opened on", () => {
  const first = note({ section: "properties", statement: "The list price is $615,000." });
  const second = note({ section: "properties", statement: "The list price is $599,000.", supersedes_id: first.id, changed_from: "$615,000", created_at: at(21) });
  // A second conversation moved it again.
  const third = note({ section: "properties", statement: "The list price is $589,000.", supersedes_id: second.id, changed_from: "$599,000", created_at: at(22) });
  const sheet = { title: "Estimate net proceeds", description: "Subtract the payoff from $615,000." };
  assert.deepEqual(since([first, second, third], [], sheet), [[third.statement, "$615,000"]]);
  // Or she corrected the newer price herself. What her note said in between is not what the ticket names.
  const hers = { ...second, statement: "The list price is $597,000." };
  assert.deepEqual(since([first, hers], [[hers.id, step(at(22), "The list price is $599,000.", hers.statement)]], sheet), [[hers.statement, "$615,000"]]);
  // A note that was there when the ticket was opened is compared with what it said first, as before.
  const stood = { ...first, statement: "The list price is $610,000." };
  assert.deepEqual(since([stood], [[stood.id, step(at(21), "The list price is $615,000.", stood.statement)]], sheet), [[stood.statement, "The list price is $615,000."]]);
});

test("D11 and D12: a change says whether it was checked, and never what the assistant threw out", () => {
  const thrown = note({ statement: "Owen can pay $900,000 after his divorce.", verdict: "declined" });
  const now = note({ statement: "Owen can pay $580,000.", supersedes_id: thrown.id, changed_from: "$900,000", created_at: at(21), checked: false });
  assert.deepEqual(changedSince(task(), [thrown, now], new Map()), [{ statement: now.statement, before: null, at: at(21), checked: false, by_user: false }]);
  assert.equal(changedSince(task(), [thrown, { ...now, checked: true }], new Map())[0].checked, true);
});

test("G8 and P2: Gloria's requests list only what touches them, and say what she corrected herself", () => {
  const listed = note({ section: "decisions", statement: "The Whitfields will list the Cholla St house at $615,000." });
  const planned = note({ section: "decisions", statement: "An open house for the Cholla St house is planned for Saturday, January 16." });
  const lower = note({ section: "decisions", statement: "The Whitfields will list the Cholla St house at $599,000 so it moves faster.", supersedes_id: listed.id, changed_from: "$615,000", created_at: at(22), checked: false });
  const none = note({ section: "decisions", statement: "There will be no open house for the Cholla St house; showings will be private only, because Dan does not want strangers walking through.", supersedes_id: planned.id, created_at: at(22), checked: false });
  const loan = note({ tag: "Financing", statement: "The Whitfields still owe about $397,000 on the Cholla St house.", verdict: "edited", checked: false });
  const fix = step(at(21), "The Whitfields still owe about $392,000 on the Cholla St house.", loan.statement);
  const on = (title: string, description: string, fixed = fix) => changedSince(task({ title, description }), [listed, planned, lower, none, loan], new Map([[loan.id, fixed]]), ["Dan and Rosa Whitfield", "Gloria Mendez"]);
  const said = (...args: Parameters<typeof on>) => on(...args).map((c) => c.statement);
  assert.deepEqual(said("Pull recent sales of homes similar to the Cholla St house", "Gloria changed the day from Monday, December 28 to Wednesday, December 30.\n\nGather recent sold prices of comparable homes near Cholla St, with sale dates, sizes, and list-to-sale price ratios, in a short table Gloria can send to the Whitfields."), [lower.statement]);
  assert.deepEqual(said("Update the photographer booking request for the Cholla St house to the new date and time", 'After "Texts with Dan and Rosa Whitfield": Gloria will have Patrick book the photographer for the Cholla St house on Thursday, January 7 at 10 AM.\n\nRevise the booking request so it asks for 10 AM on the new date instead of the earlier Tuesday slot, and note that the painters are running late.'), []);
  const net = ["Estimate net proceeds from selling the Cholla St house at $615,000", "Subtract the $392,000 payoff, typical seller commission, and typical closing costs from $615,000."] as const;
  assert.deepEqual(on(...net).map((c) => [c.statement, c.by_user, c.checked]), [[lower.statement, false, false], [loan.statement, true, false]]);
  assert.deepEqual(said("Write a one page flyer for the open house", ""), [lower.statement, none.statement]);
  // The assistant changed her words since, so they are no longer hers.
  assert.equal(on(...net, [{ ...fix[0], to: "They owe $397,000." }]).find((c) => c.statement === loan.statement)?.by_user, false);
});

/** Notes that each replaced something, all in one conversation. */
const changed = (...list: [statement: string, was: string, over?: Partial<ChangeNote>][]) => list.flatMap(([statement, was, over], i) => {
  const old = note({ statement: was, section: "decisions", ...over });
  return [old, note({ statement, section: "decisions", supersedes_id: old.id, created_at: `2026-12-22T1${9 - i}:00:00Z`, ...over })];
});
const listedOn = (notes: ChangeNote[], title = "Prepare the offer terms") => since(notes, [], { title }).map(([s]) => s);

test("G8: a request for the yard sign or the photographer rests on the day of the listing", () => {
  const list = changed(["Margaret wants to list the house around Friday, January 22.", "Margaret wants to list the house in March.", { section: "timeline" }], ["Margaret owes $221,000 on the house.", "Margaret owes $210,000 on the house."]);
  for (const title of ["Order the yard sign and lockbox for 10836 NE 47th Pl", "Book the photographer"]) assert.deepEqual(listedOn(list, title), ["Margaret wants to list the house around Friday, January 22."], title);
});

test("A12: two offers on two homes are two changes, and a price that goes down is no down payment", () => {
  const offers = changed(["The offer on the Pearl place goes to $460,000.", "The offer on the Pearl place is $450,000."], ["The offer on 14 Elm St goes to $510,000.", "The offer on 14 Elm St is $500,000."]);
  assert.deepEqual(listedOn(offers), ["The offer on the Pearl place goes to $460,000.", "The offer on 14 Elm St goes to $510,000."]);
  const both = changed(["The price goes down to $479,000.", "The price is $489,000."], ["Owen can put $80,000 down, up from $60,000.", "Owen can put $60,000 down."]);
  assert.deepEqual(listedOn(both), ["The price goes down to $479,000.", "Owen can put $80,000 down, up from $60,000."]);
  // Two sentences about one down payment are still one line.
  assert.deepEqual(listedOn(changed(["The down payment is $85,000.", "The down payment is $60,000."], ["Owen can put $80,000 down.", "Owen can put $60,000 down."])), ["The down payment is $85,000."]);
  // "Goes up to" is a price as well, and no budget.
  assert.deepEqual(listedOn(changed(["The price goes up to $489,000.", "The price is $479,000."], ["Owen's budget is $580,000.", "Owen's budget is $560,000."])).length, 2);
});

test("A14: one change is listed once, whatever words two notes use", () => {
  assert.deepEqual(listedOn(changed(["The list price is $479,000.", "The list price is $489,000."], ["Connie decided to drop to $479,000 this week.", "Connie wants to wait."])), ["The list price is $479,000."]);
  assert.deepEqual(listedOn(changed(["Owen's budget is $580,000.", "Owen's budget is $560,000."], ["Owen will not go over $580,000.", "Owen will not go over $560,000."])), ["Owen's budget is $580,000."]);
  assert.deepEqual(listedOn(changed(["Connie no longer needs a fenced yard.", "A fenced yard.", { section: "needs" }], ["Connie no longer needs a fenced yard.", "She wants a yard for the dog.", { section: "needs" }]), "Send three homes"), ["Connie no longer needs a fenced yard."]);
  // Two notes that replace the same older one.
  const [old, one] = changed(["The closing is on January 15.", "The closing is on January 8."]);
  assert.equal(listedOn([old, one, { ...one, id: "again", statement: "They close a week later." }]).length, 1);
  // The same amount for two different things, or for two homes, is two changes.
  assert.equal(listedOn(changed(["The list price is $479,000.", "The list price is $489,000."], ["The offer is $479,000.", "The offer is $470,000."])).length, 2);
  assert.equal(listedOn(changed(["They still owe $479,000.", "They still owe $480,000."], ["The list price is $479,000.", "The list price is $489,000."])).length, 2);
  assert.equal(listedOn(changed(["14 Elm St is listed at $479,000.", "14 Elm St is listed at $489,000."], ["55 Alder Ct drops to $479,000.", "55 Alder Ct is listed at $499,000."])).length, 2);
});

test("B4: two closings, two condos and two budgets are two changes each", () => {
  const closings = changed(["The sale of the Ivanhoe house closes on January 22.", "The sale of the Ivanhoe house closes on January 15.", { section: "timeline" }], ["The purchase of the condo closes on February 5.", "The purchase of the condo closes on January 29.", { section: "timeline" }]);
  assert.equal(listedOn(closings, "Prepare the closing checklist").length, 2);
  const condos = changed(["The Fremont condo is listed at $399,000.", "The Fremont condo is listed at $410,000.", { section: "properties" }], ["The Ballard condo is listed at $425,000.", "The Ballard condo is listed at $435,000.", { section: "properties" }]);
  assert.equal(listedOn(condos, "Compare the Fremont condo and the Ballard condo side by side").length, 2);
  assert.equal(listedOn(changed(["The Ivanhoe house is listed at $599,000.", "The Ivanhoe house is listed at $615,000."], ["The condo they want is listed at $425,000.", "The condo they want is listed at $435,000."])).length, 2);
  assert.equal(listedOn(changed(["Tom's budget is $560,000.", "Tom's budget is $540,000."], ["Rosa's budget is $410,000.", "Rosa's budget is $400,000."]), "Send three homes").length, 2);
  // The User corrected both closings herself.
  const [sale, buy] = [closings[1], closings[3]].map((c) => ({ ...c, supersedes_id: null, created_at: at(19) }));
  const fix = (c: ChangeNote, statement: string): [string, WordStep[]] => [c.id, step(at(22), statement, c.statement)];
  assert.equal(since([sale, buy], [fix(sale, closings[0].statement), fix(buy, closings[2].statement)], { title: "Prepare the closing checklist" }).length, 2);
});

test("B5: back at what the ticket was opened on is no change", () => {
  const first = note({ statement: "Connie will list at $615,000." });
  const second = note({ statement: "Connie will list at $615,000.", supersedes_id: first.id, changed_from: "$615,000", created_at: at(21) });
  assert.deepEqual(since([first, second], [[second.id, step(at(22), "Connie will list at $599,000.", second.statement)]]), []);
  // The same when a third conversation goes back to it, in its own words.
  const lower = { ...second, statement: "Connie will list at $599,000." };
  const third = (statement: string, from = "$599,000") => note({ statement, supersedes_id: lower.id, changed_from: from, created_at: at(22) });
  for (const words of ["Connie will list at $615,000.", "The list price is $615,000 again, not $599,000."]) assert.deepEqual(since([first, lower, third(words)]), [], words);
  // The words of the first note are compared when it carries no value.
  assert.deepEqual(since([first, { ...lower, changed_from: null }, third("The list price is back at $615,000.")]), []);
  // The same amount with another day, or taken back, is a change.
  const offer = note({ section: "decisions", statement: "The offer is $450,000 with closing on January 15." });
  const later = (statement: string) => since([offer, note({ section: "decisions", statement, supersedes_id: offer.id, created_at: at(21) })], [], { title: "Prepare the offer terms" }).length;
  assert.deepEqual(["The offer is $450,000 with closing on January 22.", "The offer is $450,000 with closing on February 15.", "There will be no offer of $450,000 with closing on January 15.", "The offer stays $450,000 with closing on January 15."].map(later), [1, 1, 1, 0]);
});

test("a list price is not what a search for homes to buy rests on", () => {
  // Harold's clients sell 41st Ave and buy in Edmonds.
  const list = changed(["The 41st Ave house will be listed at $875,000.", "The 41st Ave house will be listed at $865,000."]);
  assert.deepEqual(listedOn(list, "Find three homes to buy in Edmonds"), []);
  for (const title of ["Prepare the seller net sheet", "Pull comparable sales near 41st Ave", "Write the listing brochure"]) assert.equal(listedOn(list, title).length, 1, title);
  // Their budget, and the price of a home they look at, still count for the search.
  assert.equal(listedOn(changed(["Their budget is up to $700,000.", "Their budget is up to $650,000.", { section: "budget" }]), "Find three homes to buy in Edmonds").length, 1);
  assert.equal(listedOn(changed(["The Maple St condo is listed at $415,000.", "The Maple St condo is listed at $430,000.", { section: "properties" }]), "Compare the two condos side by side").length, 1);
});

test("G8 and P1: a house number is no word that a change shares with a request", () => {
  const list = (house: string) => changed([`${house} will have private showings only, with no open house.`, `An open house at ${house} is planned for Saturday, January 9.`]);
  for (const house of ["2280 Perry St", "415 Perry St", "10836 NE 47th Pl"]) for (const title of [`Pull comparable sales near ${house}`, `Book the photographer for ${house}`]) assert.deepEqual(listedOn(list(house), title), [], title);
  assert.equal(listedOn(list("2280 Perry St"), "Write the open house flyer for 2280 Perry St").length, 1);
});

/* ---------- Still needed ---------- */

test("the User's answer clears a doubt, and a later conversation can raise it again", () => {
  const line = (body: string, sender_role = "system") => ({ task_id: "t", sender_role, body });
  const raised = line(doubtLine("Connie called"));
  assert.equal(keepLine("Helen Park"), "Helen still needs this.");
  assert.equal(doubtsIn([raised]).get("t"), "Connie called");
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park"))]).size, 0);
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park")), line(doubtLine("Ray called"))]).get("t"), "Ray called");
  // Said by the VA in the thread, it is not the User's answer.
  assert.equal(doubtsIn([raised, line(keepLine("Helen Park"), "va")]).size, 1);
});

test("A2: a change on the home of the request is listed, whatever the change calls it", () => {
  const title = "Write the listing brochure for 88 Dahlia Court";
  const home = { section: "properties" as const };
  for (const [now, was, over] of [
    ["The roof was replaced in 2019.", "The roof was replaced in 2015.", { ...home, subject: "Roof" }],
    ["The solar panels are owned.", "The solar panels are leased.", home],
    ["The house has 4 bedrooms.", "The house has 3 bedrooms.", home],
    ["The Dahlia house is 2,140 square feet.", "The Dahlia house is 1,900 square feet.", { ...home, subject: "Dahlia house" }],
    ["The house is listed at $479,000.", "The house is listed at $489,000.", home],
  ] as [string, string, Partial<ChangeNote>][]) assert.equal(listedOn(changed([now, was, over]), title).length, 1, now);
  assert.equal(listedOn(changed(["The Elm house is listed at $455,000.", "The Elm house is listed at $465,000.", home]), "Compare 14 Elm St and 55 Alder Ct side by side").length, 1);
  // Another home, by its address or by its name.
  // A home called by a name only may be the home of the request: it is listed. Listing is the safe side.
  const ballard = changed(["The Ballard condo is listed at $425,000.", "The Ballard condo is listed at $435,000.", home]);
  assert.equal(listedOn([...ballard, note({ statement: "3305 Sunnyside Ave sold for $470,000.", section: "properties" })], "Pull comparable sales for 88 Dahlia Court").length, 1);
  assert.equal(listedOn([...changed(["The Sunnyside house has 4 bedrooms.", "The Sunnyside house has 3 bedrooms.", home]), note({ statement: "3305 Sunnyside Ave sold for $470,000.", section: "properties" })], title).length, 1);
  // N5: a name nobody knows as another home is the home of the request: the client's name, the area, the style.
  for (const called of ["Alvarado house", "Sunnyside house", "Craftsman house", "Victorian home", "Denver house"]) assert.equal(listedOn(changed([`The ${called} has 4 bedrooms.`, `The ${called} has 3 bedrooms.`, home]), title).length, 1, called);
  assert.equal(listedOn(changed(["The Sunnyside house will list at $565,000.", "The Sunnyside house will list at $559,000."]), "Pull comps for 1650 Xavier St").length, 1);
  assert.equal(listedOn(ballard, "Pull comparable sales for 88 Dahlia Court").length, 1);
  // M8: an address behind "at", "to" or "because" is a place or a reason, not what the change is about.
  for (const where of ["First American Title, 400 Main St", "Chicago Title at 400 Main St", "the lender, 400 Main St", "the Wells Fargo branch, 400 Main St"])
    assert.equal(listedOn(changed([`The closing is on January 20 at ${where}.`, `The closing is on January 15 at ${where}.`, { section: "timeline" }]), "Draft the closing checklist for 1650 Xavier St").length, 1, where);
  assert.equal(listedOn(changed(["Connie moves out to 22 Oak St on January 30.", "Connie moves out to 22 Oak St on January 15.", { section: "timeline" }]), "Book the photographer for 88 Dahlia Court").length, 1);
  assert.equal(listedOn(changed(["The house will list at $479,000 because 14 Elm St sold low.", "The house will list at $489,000."]), "Pull comps for 88 Dahlia Court").length, 1);
  // M7: a request that names no address keeps every change of its own home.
  const appraisal = changed(["The appraisal of 88 Dahlia Court came in at 2,140 square feet.", "The appraisal of 88 Dahlia Court came in at 1,900 square feet.", home]);
  for (const t of ["Draft the listing brochure", "Write the listing description for the house", "Pull comps for Connie's house"]) assert.equal(listedOn(appraisal, t).length, 1, t);
  // The address of an office is no home.
  assert.equal(listedOn(changed(["The closing is on January 20 at the title office, 400 Main St.", "The closing is on January 15 at the title office, 400 Main St.", { section: "timeline" }]), "Draft the closing checklist for 1650 Xavier St").length, 1);
  // Left off when it is about another address, filed under it or only naming it (rv2-9). An address may also be a buyer's, a place or a comparison.
  assert.deepEqual(listedOn(changed(["2417 Newton St has a new roof.", "2417 Newton St has an old roof.", { ...home, subject: "2417 Newton St" }]), title), []);
  assert.equal(listedOn(changed(["2417 Newton St has a new roof.", "2417 Newton St has an old roof.", home]), title).length, 0);
  assert.equal(listedOn(changed(["The photos at 88 Dahlia Court are on January 19 at 10 AM.", "The photos at 88 Dahlia Court are on January 14 at 10 AM.", { section: "timeline" }]), "Draft offer terms for the condo at 40 Oak Street").length, 0);
  // A note that names no address, or this one beside the other, stays.
  assert.equal(listedOn(changed(["The photos are on January 19 at 10 AM.", "The photos are on January 14 at 10 AM.", { section: "timeline" }]), "Draft offer terms for the condo at 40 Oak Street").length, 1);
  assert.equal(listedOn(changed(["The offer on 40 Oak St is $5,000 over 9 Elm St.", "The offer on 40 Oak St is $2,000 over 9 Elm St."]), "Draft offer terms for the condo at 40 Oak Street").length, 1);
  for (const now of ["The house has 3 Trane furnaces.", "Mark Lane replaced the roof of the house in 2019.", "The St Clair house has 4 bedrooms.", "Like 90 Dahlia Court, the house has 4 bedrooms.", "In 2019 Connie put on a new roof."])
    assert.equal(listedOn(changed([now, "The house has 3 bedrooms, 2 furnaces and an old roof.", home]), title).length, 1, now);
  for (const now of ["On January 20 Connie moves out of the house.", "The buyers of 14 Elm St want the house on Dahlia to close January 20.", "The closing of the house, 400 Main St, is on January 20."])
    assert.equal(listedOn(changed([now, "Connie moves out of the house and closes on January 25.", { section: "timeline" }]), "Draft the closing checklist for the house at 88 Dahlia Court").length, 1, now);
  // The same home written another way, filed under its own number.
  for (const [mine, theirs] of [["88 Cherry Creek", "88 Cherry Creek Dr"], ["210 Park Hill", "210 Park Hill Ave"], ["4127 McKinley", "4127 McKinley St"], ["55 Seventh St", "55 7th St"]])
    assert.equal(listedOn(changed([`${theirs} has 4 bedrooms.`, `${theirs} has 3 bedrooms.`, { ...home, subject: theirs }]), `Write the listing brochure for ${mine}`).length, 1, mine);
  // The fifth check, P8: only the title says which home the request is for, and a sentence that names it is about it.
  const dahlia = { ...home, subject: "88 Dahlia Ct" };
  for (const [t, text] of [["Pull comps for the house", "Include 14 Elm St, which sold in October."], ["Write the listing brochure", "Print it at FedEx, 400 Main St."], ["Draft the net sheet for the house", "Connie is moving to 22 Oak St."], ["Pull comps for the house", "Find 3 Berkeley homes sold since October."]])
    assert.equal(since(changed(["88 Dahlia Ct has 2,140 square feet.", "88 Dahlia Ct has 1,900 square feet.", dahlia]), [], { title: t, description: text }).length, 1, text);
  assert.equal(listedOn(changed(["88 Dahlia Ct is smaller than 90 Dahlia Ct, 1,900 square feet.", "88 Dahlia Ct is smaller than 90 Dahlia Ct, 1,700 square feet.", { ...home, subject: "90 Dahlia Ct" }]), "Pull comps for 88 Dahlia Ct").length, 1);
  // Q8 of the sixth check: an address in the title behind "with", "near" or "at" is a comparison or a place, not the home of the request.
  const listed = () => changed(["The list price of 88 Dahlia Ct is $479,000.", "The list price of 88 Dahlia Ct is $489,000.", dahlia]);
  for (const [t, text] of [["Compare the house with 90 Dahlia Ct", ""], ["Pull comps near 90 Dahlia Ct", "For Connie's house."], ["Print the listing brochure at 400 Main St", ""]])
    assert.equal(since(listed(), [], { title: t, description: text }).length, 1, t);
  assert.equal(since(listed(), [], { title: "Pull comps for 90 Dahlia Ct", description: "" }).length, 0);
  // T10 of the seventh check: the title also speaks of "the house", or of the sale of the other address.
  for (const t of ["Compare the price of 90 Dahlia Ct with the house", "Add the sale of 90 Dahlia Ct to the comps", "Update the price comparison for 90 Dahlia Ct and the house"])
    assert.equal(since(listed(), [], { title: t, description: "" }).length, 1, t);
  // V3 of the eighth check: "the sale of" an address is a comparison only where the title speaks of comps.
  assert.equal(since(listed(), [], { title: "Estimate net proceeds from the sale of 90 Dahlia Ct", description: "" }).length, 0);
  // "Homes" in a title is no search to buy.
  for (const t of ["Pull sales of similar homes nearby", "Find three homes that sold nearby", "Compare our home to similar homes"]) assert.equal(listedOn(appraisal, t).length, 1, t);
  assert.equal(listedOn(changed(["The inspection of 88 Dahlia Court is moved to January 12.", "The inspection of 88 Dahlia Court is on January 8.", home]), "Plan two open houses").length, 1);
});

test("A7: the listing is a listing, a text listing what to bring is none", () => {
  const price = changed(["The list price is $479,000.", "The list price is $489,000."]);
  for (const title of ["Put the listing out on Zillow", "Get the listing out to the brokers", "Update the MLS listing all fields"]) assert.equal(listedOn(price, title).length, 1, title);
  assert.deepEqual(listedOn(price, "Draft the text listing what Rosalie should bring"), []);
});

test("the last check: homes for sale are a search, another home stays out, and a showing quotes the price of its home", () => {
  const home = { section: "properties" as const };
  // H4, by the title the model wrote.
  const list = changed(["Nadine and Owen Farrell will list 1650 Xavier St at $565,000.", "Nadine and Owen Farrell will list 1650 Xavier St at $559,000."]);
  assert.deepEqual(listedOn(list, "Build a shortlist of three homes for sale in Sunnyside"), []);
  assert.equal(listedOn(list, "Pull recent sales near 1650 Xavier St").length, 1);
  // A change about another named home, whatever words the two share.
  // The model files it under the home, as it did in the running product.
  const inspection = changed(["The pre-listing inspection of 1650 Xavier St is being moved to Tuesday, January 12 at 2 PM.", "The pre-listing inspection of 1650 Xavier St is on Friday, January 8 at 9 AM.", { ...home, subject: "1650 Xavier St" }]);
  assert.deepEqual(listedOn(inspection, "Ask the listing agent for a showing of 4127 Vallejo St"), []);
  assert.deepEqual(listedOn(inspection, "Build a shortlist of three homes for sale in Sunnyside"), []);
  // Filed under the homes: a step in the sale of a named home is still nothing a search among other homes rests on. A home they liked is.
  assert.deepEqual(listedOn(changed(["The pre-listing inspection of 1650 Xavier St is being moved to Tuesday, January 12 at 2 PM.", "The pre-listing inspection of 1650 Xavier St is on Friday, January 8 at 9 AM.", home]), "Build a shortlist of three homes for sale in Sunnyside"), []);
  assert.equal(listedOn(changed(["They no longer want 3068 Quitman St because it backs onto the rail line.", "They like 3068 Quitman St.", home]), "Build a shortlist of three homes for sale in Sunnyside").length, 1);
  assert.equal(listedOn(inspection, "Move the pre-listing inspection of 1650 Xavier St").length, 1);
  // What the VA met: the price of the very condo the showing is for.
  const maple = changed(["The Maple St condo is listed at $405,000.", "The Maple St condo is listed at $415,000.", home]);
  for (const title of ["Request a showing of the Maple St condo", "Get the HOA documents for the Maple St condo"]) assert.equal(listedOn(maple, title).length, 1, title);
  for (const title of ["Request a showing of the Ballard Ave condo", "Find two house cleaners for the Maple St condo"]) assert.deepEqual(listedOn(maple, title), [], title);
});

test("U79: finished work is told every change since it was delivered, and none from before", () => {
  const done = task({ status: "delivered", delivered_at: at(22), title: "Find the HOA dues for 118 Fern St", description: "Find the monthly dues." });
  const after = (...notes: ChangeNote[]) => changedAfter(done, notes, new Map()).map((c) => [c.statement, c.checked]);
  const monday = note({ section: "properties", tag: "Detail", subject: "118 Fern St", statement: "The inspection at 118 Fern St is Monday, December 28 at 10 AM." });
  const moved = { ...monday, change_type: "changed", supersedes_id: monday.id, statement: "The inspection at 118 Fern St is moved to Tuesday, December 29 at 2 PM.", created_at: at(23), checked: false, id: "moved" };
  const off = { ...moved, supersedes_id: "moved", statement: "The offer on 118 Fern St is off, so the inspection there is cancelled.", created_at: at(24), id: "off" };
  assert.deepEqual(after(monday), []);
  assert.deepEqual(after(monday, moved), [[moved.statement, false]]);
  assert.deepEqual(after(monday, moved, { ...off, checked: true }), [[off.statement, true]]);
  // Before it was delivered, the work could know.
  assert.deepEqual(after(monday, { ...moved, created_at: at(21) }), []);
  // Moved back to what it was then, or thrown out.
  assert.deepEqual(after(monday, moved, { ...off, statement: monday.statement }), []);
  assert.deepEqual(after(monday, { ...moved, verdict: "declined" }), []);
  // d1: an appointment stands under Promises, and it moves like any other.
  assert.deepEqual(after({ ...monday, section: "next_steps" }, { ...moved, section: "next_steps" }), [[moved.statement, false]]);
  // The loan says nothing about the dues, and it is told all the same.
  const loan = note({ tag: "Financing", statement: "They owe $392,000." });
  const fixes = new Map([[loan.id, step(at(23), loan.statement, "They owe $397,000.")]]);
  assert.deepEqual(changedAfter(done, [{ ...loan, statement: "They owe $397,000." }], fixes).map((c) => [c.statement, c.by_user]), [["They owe $397,000.", true]]);
  const many = Array.from({ length: 7 }, (_, i) => note({ section: "needs", statement: `Wish ${i}.`, supersedes_id: `gone${i}`, created_at: `2026-12-23T1${i}:00:00Z` }));
  assert.equal(after(...many).length, 5);
});

test("vr-6: a note that is back at the sentence that stood at the delivery is no change, also when the old value lost its hour", () => {
  const done = task({ status: "delivered", delivered_at: at(22), title: "Write Walt a text", description: "" });
  const monday = note({ section: "properties", tag: "Detail", subject: "118 Fern St", statement: "The inspection at 118 Fern St is Monday, December 28 at 10 AM." });
  const later = (n: number, id: string, before: string, statement: string, changed_from: string) => ({ ...monday, id, supersedes_id: before, statement, changed_from, change_type: "changed", created_at: at(n) });
  const tuesday = later(23, "tue", monday.id, "The inspection at 118 Fern St is Tuesday, December 29 at 2 PM.", "Monday, December 28");
  const off = later(24, "off", "tue", "The inspection at 118 Fern St is off.", "Tuesday, December 29 at 2 PM");
  const back = later(25, "back", "off", monday.statement, "off");
  const after = (notes: ChangeNote[], fixes: [string, WordStep[]][] = []) => changedAfter(done, notes, new Map(fixes)).map((c) => c.statement);
  assert.deepEqual(after([monday, tuesday, off]), [off.statement]);
  assert.deepEqual(after([monday, tuesday, off, back]), []);
  // Another hour is a change.
  const eleven = { ...back, statement: "The inspection at 118 Fern St is Monday, December 28 at 11 AM." };
  assert.deepEqual(after([monday, tuesday, off, eleven]), [eleven.statement]);
  // Corrected since the delivery: what stood then is what it said before.
  assert.deepEqual(after([{ ...monday, statement: "The inspection is Wednesday." }, tuesday, off, back], [[monday.id, step(at(23), monday.statement, "The inspection is Wednesday.")]]), []);
  assert.deepEqual(after([monday, tuesday, off, back], [[monday.id, [...step(at(23), "The inspection is Friday.", "The inspection is Saturday."), ...step(at(24), "The inspection is Saturday.", monday.statement)]]]), [back.statement]);
});

test("c35: the words of a note change by the User, by the VA and by an answer the VA saved, and what was taken back is gone", () => {
  const row = (h: number, action: string, detail: Record<string, unknown>) => ({ action, detail, at: `2026-12-21T1${h}:00:00Z` });
  const read = (...rows: ReturnType<typeof row>[]) => wordSteps(rows).filter((s) => !s.undone).map((s) => [s.from, s.to, s.byUser]);
  const [a, b, c] = ["$455,000", "$445,000", "$440,000"];
  const said = row(1, "fact.answer", { answer: "answer", not_right: "words", words: b, statement: a });
  assert.deepEqual(read(said), []);
  assert.deepEqual(read(said, row(2, "fact.settle", { verdict: "edited", before_statement: a, statement: b })), [[a, b, true]]);
  // Kept as it was, or removed.
  assert.deepEqual(read(said, row(2, "fact.settle", { verdict: "approved", before_statement: a, statement: a })), []);
  assert.deepEqual(read(said, row(2, "fact.settle", { verdict: "declined", before_statement: a, statement: a })), [[a, null, true]]);
  const [edit, fix] = [row(1, "fact.words", { before_statement: a, statement: b }), row(2, "fact.correct", { before_statement: b, statement: c })];
  assert.deepEqual(read(edit, fix), [[a, b, false], [b, c, true]]);
  assert.deepEqual(read(edit, fix, row(3, "fact.correct_undo", {})), [[a, b, false]]);
  // Her answer was taken back, the VA's older words stay. A decline taken back is gone.
  assert.deepEqual(read(edit, row(2, "fact.answer", said.detail), row(3, "fact.answer_undo", {})), [[a, b, false]]);
  assert.deepEqual(read(row(1, "fact.words", { before_statement: a, statement: null }), row(2, "fact.words", { undo: true })), []);
});

test("c35: a figure a VA put right on a checked note is listed, from the words the ticket was opened on", () => {
  const offer = note({ section: "decisions", statement: "Dora offers $440,000." });
  const vas = (when: string, from: string, to: string | null): WordStep => ({ at: when, from, to, byUser: false });
  const on = { title: "Write the offer letter", description: "State $445,000." };
  // The first change came before the ticket, so the ticket names the second amount.
  const steps = [vas("2026-12-19T12:00:00Z", "Dora offers $455,000.", "Dora offers $445,000."), vas(at(21), "Dora offers $445,000.", offer.statement)];
  const list = (n: ChangeNote[], s: [string, WordStep[]][]) => changedSince(task(on), n, new Map(s)).map((c) => [c.statement, c.before, c.by_user]);
  assert.deepEqual(list([offer], [[offer.id, steps]]), [[offer.statement, "Dora offers $445,000.", false]]);
  assert.deepEqual(list([offer], [[offer.id, steps.slice(0, 1)]]), []);
  // A new note that replaced nothing and was put right before it was checked was never on the ticket.
  assert.deepEqual(list([{ ...offer, created_at: "2026-12-21T09:00:00Z" }], [[offer.id, steps.slice(1)]]), []);
});

test("c35: a note that is taken away gives its place to the one before it, and alone it is told only when the User said so", () => {
  const first = note({ section: "decisions", statement: "Dora offers $430,000." });
  const gone = note({ section: "decisions", statement: "Dora offers $455,000.", supersedes_id: first.id, verdict: "declined" });
  const away = (byUser: boolean): WordStep[] => [{ at: at(21), from: gone.statement, to: null, byUser }];
  const list = (n: ChangeNote[], byUser: boolean, over = {}) => changedSince(task({ title: "Write the offer letter", description: "State $455,000.", ...over }), n, new Map([[gone.id, away(byUser)]])).map((c) => [c.statement, c.before]);
  assert.deepEqual(list([first, gone], false), [[first.statement, gone.statement]]);
  assert.deepEqual(list([gone], true), [[`No longer true: ${gone.statement}`, null]]);
  assert.deepEqual(list([gone], false), []);
  // It came after the ticket, or went before it.
  assert.deepEqual(list([first, { ...gone, created_at: "2026-12-20T12:00:00Z" }], true), []);
  assert.deepEqual(list([first, gone], true, { created_at: at(22) }), []);
});

test("c32: a detail of a home is listed only on a request that names it, and money, days and decisions as before", () => {
  const change = (section: string, before: string, statement: string, more: Partial<ChangeNote> = {}): ChangeNote[] => {
    const old = note({ section, statement: before });
    return [note({ section, statement, supersedes_id: old.id, changed_from: before, created_at: at(21), ...more }), old];
  };
  const listed = (notes: ChangeNote[], title: string, description = "") => changedSince(task({ title, description }), notes, new Map(), ["Nora Beck", "Ruth Ames"]).length === 1;
  const roof = change("properties", "2017 or 2018", "The roof on the Birch Hollow Road house was done in 2017, according to paperwork Nora found.");
  const none = ["Pull recent sales on Birch Hollow Road", "Draft the room-by-room checklist for preparing the house before photos", "Draft the photographer booking request for the Birch Hollow Road house", "Find two plumbers who can look at a leaking water heater"];
  for (const title of none) assert.equal(listed(roof, title), false, title);
  // The request names it, in its title or in its details, or its text is about the home itself.
  assert.ok(listed(roof, "Look up the roof permit for the Birch Hollow Road house"));
  assert.ok(listed(roof, "Pull recent sales on Birch Hollow Road", "Homes with a new roof only."));
  assert.ok(listed(roof, "Write the listing description for the Birch Hollow Road house"));
  // What somebody decided, a day and an amount are no detail, also where they are filed under the home.
  assert.ok(listed(change("properties", "The Webbs liked the Clairmont Rd townhouse.", "The Webbs no longer want the Clairmont Rd townhouse because it has no yard."), "Build a shortlist of homes in Decatur"));
  assert.ok(listed(change("properties", "Thursday, January 14", "A roofer comes to the house on Tuesday, January 19."), "Pull recent sales on Birch Hollow Road"));
  assert.ok(listed(change("properties", "The seller gives a $6,500 credit for the roof.", "The seller gives a $5,500 credit for the roof."), "Pull recent sales on Birch Hollow Road", "They get a $6,500 credit."));
  assert.ok(listed(change("decisions", "The list price is $610,000.", "The list price is $599,000."), "Pull recent sales on Birch Hollow Road"));
  assert.ok(listed(change("properties", "The house has three bedrooms.", "The house has four bedrooms."), "Pull recent sales on Birch Hollow Road"));
  // What a client asks of a home stays on a search among homes, and leaves the sales nearby alone.
  const garage = change("needs", "A garage.", "The garage must fit two cars.");
  assert.deepEqual([listed(garage, "Build a shortlist of single-story homes"), listed(garage, "Pull comps for 1420 Vine St")], [true, false]);
});

test("c35: words that were taken back count from the time a ticket was opened", () => {
  const price = note({ statement: "The offer price is $460,000." });
  const say = (amount: string) => `The offer price is ${amount}.`;
  const step = (hour: string, from: string, to: string, undone?: string): WordStep => ({ at: `2026-12-21T${hour}:00Z`, from: say(from), to: say(to), byUser: true, ...(undone ? { undone: `2026-12-21T${undone}:00Z` } : {}) });
  const steps = [step("09:00", "$485,000", "$460,000"), step("11:00", "$460,000", "$470,000", "13:00")];
  const on = (opened: string) => changedSince(task({ title: "Write the offer letter", description: "", created_at: `2026-12-21T${opened}:00Z` }), [price], new Map([[price.id, steps]])).map((c) => [c.statement, c.before, c.at.slice(11, 16)]);
  assert.deepEqual(on("08:00"), [[price.statement, say("$485,000"), "13:00"]]);
  // Between the two corrections it already said what it says now. After the second one the ticket named what was taken back.
  assert.deepEqual(on("10:00"), []);
  assert.deepEqual(on("12:00"), [[price.statement, say("$470,000"), "13:00"]]);
  assert.deepEqual(on("14:00"), []);
});

/** An older note and the one that replaced it. */
const moves = (section: string, before: string, statement: string, more: Partial<ChangeNote> = {}): ChangeNote[] => {
  const old = note({ section, statement: before });
  return [old, note({ section, statement, supersedes_id: old.id, change_type: "changed", created_at: at(21), ...more })];
};
const onOpen = (notes: ChangeNote[], over: object, steps: [string, WordStep[]][] = []) => changedSince(task(over), notes, new Map(steps), ["Tess Moor", "Ruth Ames"]).map((c) => c.statement);
const onDone = (notes: ChangeNote[], text: string | null, steps: [string, WordStep[]][] = []) => changedAfter(task({ status: "delivered", delivered_at: at(20), title: "Write a text", description: "", text }), notes, new Map(steps)).map((c) => c.statement);

test("d1 d78: a promise that got another day, hour or amount is a change like any other, and in other words it is none", () => {
  const inspection = moves("next_steps", "The inspection is on Tuesday, December 29 at 10 AM.", "The inspection is on Wednesday, December 30 at 2 PM.");
  const now = inspection[1].statement;
  assert.deepEqual(onOpen(inspection, { title: "Write Hal a text about the inspection on Tuesday" }), [now]);
  assert.deepEqual(onOpen(inspection, { title: "Look up the water rates" }), []);
  assert.deepEqual(onDone(inspection, "See you at the inspection on Tuesday at 10."), [now]);
  const told = (before: string, statement: string, more: Partial<ChangeNote> = {}) => onDone(moves("next_steps", before, statement, more), null).length === 1;
  assert.ok(told("The inspection is on Tuesday, December 29 at 10 AM.", "The inspection is on Tuesday, December 29 at 11 AM."));
  assert.ok(told("The inspection is on Tuesday at 10.", "The inspection is on Wednesday at 10."));
  assert.ok(told("Ruth will send the offer at $620,000.", "Ruth will send the offer at $630,000."));
  assert.ok(told("The inspection is on Tuesday, December 29 at 10 AM.", "The inspection is off."));
  // The User or a VA put the day right in the note itself.
  const [, fixed] = inspection;
  assert.deepEqual(onDone([{ ...fixed, supersedes_id: null, created_at: "2026-12-19T10:00:00Z" }], null, [[fixed.id, step(at(21), inspection[0].statement, now)]]), [now]);
  assert.equal(told("Ruth will call the lender.", "Ruth will have Gia call the lender."), false);
  assert.equal(told("The inspection is on Dec 29 at 10.", "The inspection of 118 Fern St is on Tuesday, December 29 at 10 AM."), false);
  // New, and it replaces nothing.
  assert.deepEqual(onDone([{ ...fixed, supersedes_id: null }], null), []);
  // Back at the day the text was written with.
  assert.deepEqual(onDone([...inspection, note({ section: "next_steps", statement: inspection[0].statement, supersedes_id: fixed.id, created_at: at(22) })], null), []);
  // Work that rests on the days, as with one on the timeline. A house that both speak of is not enough.
  const photos = moves("next_steps", "Photos at 418 Juniper Lane are on Thursday, January 14.", "Ruth will shoot the photos at 418 Juniper Lane on Tuesday, January 19.");
  assert.equal(onOpen(photos, { title: "Book the photographer" }).length, 1);
  assert.deepEqual(onOpen(photos, { title: "Look up the water rates at 418 Juniper Lane" }), []);
  // The promise of the ticket itself stands in its first line, also after the day was moved by hand. What both only do is nothing they share.
  const [old, own] = moves("next_steps", "Ruth will send the comps by Monday, December 28.", "Ruth will send the comps by Friday, January 1.");
  const pull = { title: "Pull the comps", description: "Ruth changed the day from Friday, January 1 to Monday, January 4.\n\nThree comps by December 28." };
  assert.deepEqual(onOpen([old, own], { ...pull, origin_fact_id: own.id }), []);
  assert.equal(onOpen([old, own], pull).length, 1);
  assert.deepEqual(onOpen(moves("next_steps", "Ruth will email Hal by Monday, December 28.", "Ruth will email Hal by Friday, January 1."), { title: "Email the lender" }), []);
  // The words differ, and the weekday is the one of that week. A deadline, another week and another date are not it.
  const meets = moves("next_steps", "Hal meets the inspector at 118 Fern St on Tuesday, December 29 at 10 AM.", "Hal meets the inspector at 118 Fern St on Wednesday, December 30 at 2 PM.");
  const near = { created_at: "2026-12-23T12:00:00Z" };
  const later = meets.map((n, i) => (i ? { ...n, created_at: at(24) } : n));
  const hal = (title: string, over: object = near) => onOpen(later, { title, description: "What to bring.", ...over }).length;
  assert.equal(hal("Write Hal a text about the inspection on Tuesday"), 1);
  for (const title of ["Write Hal a text by Tuesday", "Write Hal a text for Tuesday, January 5", "Write Hal a text for Thursday"]) assert.equal(hal(title), 0, title);
  assert.equal(hal("Write Hal a text about the inspection on Tuesday", { created_at: "2026-12-20T12:00:00Z" }), 0);
  // What another promise was due by is no day this work rests on.
  assert.deepEqual(onOpen([old, own], { title: "Find two plumbers", description: "Send them by Monday, December 28." }), []);
});

test("d69: what still names the old day or the old amount is told of every change, and a shared word stays the rule for the rest", () => {
  const photos = moves("next_steps", "The photographer comes on Friday, January 8.", "The photographer comes on Monday, January 11.");
  const list = { title: "Draft the seller prep checklist", description: "Room by room." };
  assert.deepEqual(onOpen(photos, list), []);
  for (const over of [{ text: "Be ready for the January 8 photo visit." }, { description: "Ready before January 8." }, { title: "Checklist for Jan 8" }]) assert.equal(onOpen(photos, { ...list, ...over }).length, 1, JSON.stringify(over));
  assert.deepEqual(onOpen(photos, { ...list, text: "Be ready for the January 18 visit, and for January 11." }), []);
  // It moved twice: the draft was written with the day in between.
  const twice = [...photos, note({ section: "next_steps", statement: "The photographer comes on Thursday, January 14.", supersedes_id: photos[1].id, created_at: at(22) })];
  assert.equal(onOpen(twice, { ...list, text: "Be ready on January 11." }).length, 1);
  const offer = moves("decisions", "Lou wants to list at $625,000.", "Lou wants to list at $629,000.");
  const sign = { title: "Order the yard sign", description: "Two sides." };
  assert.deepEqual(onOpen(offer, sign), []);
  assert.equal(onOpen(offer, { ...sign, text: "For sale at $625K" }).length, 1);
  assert.deepEqual(onOpen(offer, { ...sign, text: "For sale at $629,000" }), []);
  // Another home altogether.
  assert.deepEqual(onOpen(moves("decisions", "The closing of 88 Dahlia Ct is on January 8.", "The closing of 88 Dahlia Ct is on January 11."), { title: "Draft the offer for 12 Pine Street", description: "The inspection is on January 8." }), []);
  const stager = moves("decisions", "Nora wants a stager.", "Nora decided that no stager is needed.");
  assert.deepEqual([onOpen(stager, { title: "Write to the stager" }).length, onOpen(stager, list).length], [1, 0]);
  // "Last" is in every second sentence.
  assert.deepEqual(onOpen(moves("properties", "The furnace is old.", "The furnace was replaced last spring."), { title: "Pull the sales of the last six months" }), []);
});

test("d84: finished text without any amount is not told that only an amount changed", () => {
  const price = moves("decisions", "Lou wants to list 22 Garnet Lane at $625,000.", "Lou wants to list 22 Garnet Lane at $629,000.");
  const free = "Hi Ines, could you photograph 22 Garnet Lane next week?";
  assert.deepEqual(onDone(price, free), []);
  for (const text of [null, "Offered at $625,000.", "Offered at 625,000.", "About six hundred thousand.", "Offered at 625K."]) assert.equal(onDone(price, text).length, 1, String(text));
  // More than the amount changed.
  const told = (section: string, before: string, statement: string) => onDone(moves(section, before, statement), free).length === 1;
  assert.ok(told("decisions", "Lou offers $610,000.", "The offer of $620,000 was accepted."));
  assert.ok(told("decisions", "Lou will list at $625,000 on January 8.", "Lou will list at $629,000 on January 11."));
  assert.ok(told("decisions", "Lou wants to list at $625,000.", "Lou does not want to list at $629,000."));
  assert.ok(told("decisions", "The list price is $625,000.", "They took an offer of $629,000."));
  assert.ok(told("next_steps", "The visit is on January 8.", "The visit is on January 11."));
  assert.equal(told("budget", "Their budget is $540,000.", "Their budget is $565,000 now."), false);
  // In other words it may be another figure, so it is told.
  assert.ok(told("budget", "Their budget is $540,000.", "The bank says they can go up to $565,000."));
});

test("eu-F2: the User is told of finished work only what its text may still say, and the VA all of it", () => {
  const list = (notes: ChangeNote[], text: string | null, over: object = {}, who = changedAfterForUser) => who(task({ status: "delivered", delivered_at: at(20), title: "Write to the stager", description: "", text, ...over }), notes, new Map()).length;
  const price = moves("decisions", "Dorothy wants to list 9 Elm Way at $815,000.", "Dorothy wants to list 9 Elm Way at $819,000.");
  const stager = "Hi Nora, could you stage the living room? Call me at 206-555-0142. Your fee of $1,200 is fine.";
  assert.deepEqual([list(price, stager), list(price, stager, {}, changedAfter)], [0, 1]);
  // Its request may name the price. The work does not.
  assert.equal(list(price, stager, { description: "The house lists at $815,000." }), 0);
  for (const text of [null, "Listed at $815,000.", "Listed at 815K.", "Around 815 I think.", "About eight hundred thousand.", "In the low 800s."]) assert.equal(list(price, text), 1, String(text));
  const day = moves("timeline", "The listing goes live on Tuesday, January 5 at 9 AM.", "The listing goes live on Friday, January 8 at 2 PM.");
  for (const text of ["Bring the trust papers and the deed.", "The signing is on Monday, January 11."]) assert.equal(list(day, text), 0, text);
  for (const text of ["See you Tuesday.", "Ready by Jan 5.", "It is on the 5th.", "I will be there at 9.", "It goes live next week.", "Ready on 1/5."]) assert.equal(list(day, text), 1, text);
  // After a turn in the deal it is told where the text speaks of what turned.
  assert.equal(list(moves("decisions", "Nora wants a stager.", "Nora decided that no stager is needed."), stager), 1);
  const off = moves("timeline", "The inspection is on Tuesday, January 5.", "The inspection is called off.");
  assert.deepEqual([list(off, "Please clear the attic for the inspection."), list(off, stager), list(off, stager, {}, changedAfter)], [1, 0, 1]);
});

test("R26 re-3 ev2-2 ed2-6: finished work is marked for the User when it holds a trace of what was replaced, and only then", () => {
  type Said = readonly [section: string, before: string, now: string];
  const list = ([section, before, now]: Said, text: string, who = changedAfterForUser) => who(task({ status: "delivered", delivered_at: at(20), title: "Write the email", description: "", text }), moves(section, before, now), new Map(), ["Helen and Bob Marsh", "Joyce Park"]).length;
  const day = ["timeline", "The signing is on Tuesday, January 5 at 1 PM at First Title.", "The signing is on Friday, January 8 at 1 PM at First Title."] as const;
  const hour = ["next_steps", "Joyce will show Helen and Bob two more homes on Sunday, January 3 at 1 PM.", "Joyce will show Helen and Bob two more homes on Sunday, January 3 at 2 PM, and Peter will come along."] as const;
  const price = ["decisions", "List 9 Elm Way at $815,000 with a 6 percent commission.", "List 9 Elm Way at $819,000 with a 5 percent commission."] as const;
  const year = ["properties", "The furnace at 9 Elm Way was replaced in 2016.", "The furnace at 9 Elm Way was replaced in 2019."] as const;
  const place = ["timeline", "The signing is on Tuesday, January 5 at First Title.", "The signing is on Friday, January 8 at Chicago Title."] as const;
  const street = ["timeline", "The walkthrough is on Monday, January 4 at 12 Oak Street.", "The walkthrough is on Thursday, January 7 at 40 Pine Street."] as const;
  const person = ["timeline", "The appraisal is on Monday, January 4 with Greg Lane.", "The appraisal is on Thursday, January 7 with Ann Pope."] as const;
  const month = ["timeline", "The closing is on Friday, January 29.", "The closing is on Friday, February 12."] as const;
  const door = ["decisions", "The front door will be painted blue.", "The front door will be painted green."] as const;
  const moved = ["timeline", "The signing is on Tuesday, January 5 at First Title.", "The signing moved from First Title to Chicago Title."] as const;
  const less = ["timeline", "The inspection at 9 Elm Way with Greg Lane is on Tuesday, January 5.", "The inspection is on Friday, January 8."] as const;
  const stager = ["decisions", "Nora wants a stager.", "Nora decided that no stager is needed."] as const;
  const off = ["timeline", "The inspection at 9 Elm Way is on Tuesday, January 5.", "The inspection at 9 Elm Way is called off."] as const;
  const size = ["properties", "The house has 1,850 square feet.", "The house has 1,920 square feet."] as const;
  const code = ["decisions", "The lockbox code is 4417.", "The lockbox code is 9921."] as const;
  const costs = ["decisions", "The seller pays the closing costs.", "The buyer pays the closing costs."] as const;
  const rooms = ["properties", "The house has three bedrooms.", "The house has four bedrooms."] as const;
  const night = ["timeline", "The signing is on Tuesday, January 5 at 9 AM.", "The signing is on Tuesday, January 5 at 9 PM."] as const;
  const half = ["timeline", "The signing is on Tuesday, January 5 at 9:00 AM.", "The signing is on Tuesday, January 5 at 9:30 AM."] as const;
  const curtains = ["decisions", "Helen will leave the curtains.", "Helen will take the curtains."] as const;
  const facts = "The house has 1,850 square feet. Use code 4417 on the lockbox. The seller pays the closing costs.";
  for (const [note, text] of [
    [day, "The signing is on January 5."], [day, "See you Tuesday."], [day, "We sign in two weeks."], [["timeline", "The signing is on Monday, December 21.", "The signing is on Friday, January 8."], "We sign today."],
    [hour, "I will pick you up at 1 PM."], [hour, "I will pick you up at one."],
    [price, "We list at $815,000."], [price, "Our commission is 6 percent of the final price."], [price, "Our commission is 6% of the final price."],
    [year, "The house has a furnace from 2016."],
    [place, "Please bring your license to First Title for the signing."], [moved, "Please bring your license to First Title."], [street, "Please meet me at 12 Oak Street."], [street, "Please meet me at the Oak Street house."],
    [person, "Greg Lane will do the appraisal. Please let Greg in."], [["timeline", "The appraisal is on Monday, January 4 with Walt Dyer.", "The appraisal is on Monday, January 4 with Ann Pope."], "Please leave the key for Mr. Dyer."],
    [["decisions", "The offer is $815,000 with a 30 day close.", "The offer is $819,000 with a 45 day close."], "They propose a 30-day close."],
    [month, "We expect to close in late January."], [month, "We close at the end of January."], [month, "We close in January, so plan for it."],
    [door, "The blue door sets the tone."],
    // The replaced words themselves, in figures or in words.
    [size, facts], [code, facts], [costs, facts], [size, "A 1,850-square-foot home."], [size, "1,850 sq ft of living space."], [["decisions", costs[1], "The closing costs are paid by the buyer."], "The sellers will cover the closing costs."],
    [rooms, "This three bedroom home is bright."], [rooms, "A 3-bedroom home."], [rooms, "3 bd, 2 ba, big yard."], [["properties", "The house has 3 bedrooms.", "The house has 4 bedrooms."], "This three bedroom home is bright."],
    [night, "Please be there at 9 AM."], [half, "Please be there at 9 AM."], [["timeline", "The signing is on Tuesday, January 5 at noon.", "The signing is on Tuesday, January 5 at 2 PM."], "We sign at 12 PM."],
    [["decisions", "The buyers asked for a $5,000 credit.", "The buyers asked for a new roof instead of the $5,000 credit."], "They ask for a $5,000 credit."], [["budget", "The HOA fee is $85 a month.", "The HOA fee is $95 a month."], "HOA: 85 dollars a month."],
    [curtains, "The curtains stay with the house."], [["decisions", "Park on the street.", "Park in the driveway."], "Park on the street. See you then."], [["decisions", "Use the front gate.", "Use the side gate."], "Please use the front gate."],
    // A turn takes the whole sentence with it.
    [stager, "Hi Nora, could you stage the living room?"], [off, "Please clear the attic before the inspection."],
    [["budget", "Budget is $600,000 with the furniture.", "Budget is $620,000 without the furniture."], "The furniture is included."],
  ] as [Said, string][]) assert.equal(list(note, text), 1, `${note[1]} | ${text}`);
  const thanks = "Dear Helen and Bob, thank you for your time at 9 Elm Way. Joyce";
  for (const note of [day, hour, price, year, place, street, person, month, door, moved, less, stager, off, size, code, costs, rooms, night, half, curtains, ["decisions", "Helen and Bob want time to think.", "Helen and Bob decided to accept the offer."] as const]) assert.equal(list(note, thanks), 0, note[1]);
  for (const [note, text] of [
    [hour, "Pre-sale checklist for the Fremont house. Fix the porch light by Sunday, January 3."],
    [day, "Thank you for your time today. Have a good weekend."], [day, "Please bring your license to First Title for the signing."], [["timeline", "The signing is on Tuesday, January 5 at 1 PM.", "The signing is on Friday, January 8 at 2 PM."], "Clear the kitchen before the photo visit on Monday, January 11 at 1 PM."],
    [price, "Our commission is paid at closing. You have 6 months."],
    [year, "The roof is from 2012."],
    [month, "The signing is on January 11."], [["timeline", "The closing is on Tuesday, January 12.", "The closing is on Friday, January 15."], "We close in January."],
    [door, "The front door gets a new lock."],
    [size, "The rent is $1,850. We meet at 1850 Oak Street."], [code, "Call me at 206 555 4417."], [costs, "Dear sellers, the photos are done."], [rooms, "All bedrooms get new paint in three days."], [half, "The office opens at 10:00 AM."],
    [["decisions", "Joyce will show Helen two more homes.", "Joyce will show Helen three more homes."], "Two more things: bring the keys and the papers."],
    // What the newer note only leaves out was not replaced.
    [less, "Greg Lane will do the inspection at 9 Elm Way."],
    [["properties", "The photographer likes the kitchen.", "The kitchen is bright."], "The photographer needs a key."],
    [place, "First, thank you for the lovely title search."],
  ] as [Said, string][]) assert.equal(list(note, text), 0, `${note[1]} | ${text}`);
  // The VA is still told of every change that may touch it, and a file that nobody can read keeps its mark.
  assert.deepEqual([list(door, thanks, changedAfter), list(hour, thanks, changedAfter)], [1, 1]);
  assert.equal(changedAfterForUser(task({ status: "delivered", delivered_at: at(20), title: "Net sheet", description: "", text: null }), moves(price[0], price[1], price[2]), new Map()).length, 1);
  // A note that replaces nothing marks no finished work.
  assert.equal(changedAfterForUser(task({ status: "delivered", delivered_at: at(20), title: "Write the email", description: "", text: "The blue door sets the tone." }), [note({ section: "decisions", statement: door[2], created_at: at(21) })], new Map()).length, 0);
});

test("R35 re3-1 ed3-1 eu3-F3 ed3-5: finished work is marked by its own words, and not for a loose word", () => {
  type Said = readonly [section: string, before: string, now: string];
  const list = ([section, before, now]: Said, text: string, who = changedAfterForUser) => who(task({ status: "delivered", delivered_at: at(20), title: "Write the email", description: "", text }), moves(section, before, now), new Map(), ["Helen and Bob Marsh", "Joyce Park"]).length;
  const court = ["properties", "The house is at 14 Elm Court.", "The house is at 14 Elm Lane."] as const;
  const birch = ["properties", "The house is at 27 Birch Avenue.", "The house is at 27 Birch Drive."] as const;
  const march = ["decisions", "Helen wants to list in March.", "Helen wants to list in May."] as const;
  const june = ["decisions", "Bob wants to move out in June.", "Bob wants to move out in August."] as const;
  const weekends = ["decisions", "Showings are allowed on weekends.", "Showings are allowed on weekdays after 5 PM."] as const;
  const mail = ["decisions", "The email of the lender is ann@first.com.", "The email of the lender is bea@second.com."] as const;
  const close = ["decisions", "The buyers want to close in 30 days.", "The buyers want to close in 45 days."] as const;
  const phone = ["people", "Dale Voss is the home inspector. The number is 206 555 0142.", "Dale Voss is the home inspector. The number is 206 555 0177."] as const;
  const lender = ["people", "Nora Hale at Cascade Bank is the lender.", "Peter Ruiz at Harbor Credit is the lender."] as const;
  const signing = ["timeline", "The signing is on Tuesday, January 5 at 10 AM at First Title.", "The signing is on Friday, January 8 at 10 AM at Chicago Title."] as const;
  const closing = ["timeline", "The closing is on Friday, January 29.", "The closing is on Friday, February 12."] as const;
  const open = ["timeline", "The open house is on Saturday, January 16 at 1 PM.", "The open house is on Saturday, January 16 at 3 PM."] as const;
  const door = ["decisions", "The front door will be painted blue.", "The front door will be painted green."] as const;
  for (const [note, text] of [
    [court, "Come see 14 Elm Court."], [court, "Meet me at the Elm Court house."], [birch, "Come and see 27 Birch Ave."], [["properties", birch[1], "The house is at 72 Birch Avenue."], "Come and see 27 Birch Avenue."],
    [march, "We will put the house on the market in March."], [march, "We go on the market this spring, in early March."], [march, "March or April works well."], [june, "You move out in June."], [june, "You move out by June 30."], [["decisions", june[2], june[1]], "You move out in August."],
    [weekends, "We can show it on weekends."], [weekends, "You can come on weekends."], [["decisions", weekends[2], weekends[1]], "Buyers can come on weekdays."],
    [mail, "Write to ann@first.com."], [mail, "Write to Ann@First.com, please."], [close, "A thirty day close."], [["decisions", close[2], close[1]], "The buyers want to close in forty-five days."],
    [phone, "Dale Voss does the inspection. The number is 206 555 0142."], [phone, "Call (206) 555-0142."], [lender, "Your lender is Nora Hale at Cascade Bank."], [lender, "Nora Hale will call you."], [lender, "Please write to Cascade Bank."],
    [signing, "See you Tuesday."], [signing, "We sign next week."], [signing, "The photos are on Monday, January 11. The signing is on Tuesday."], [signing, "The photos are on Monday, January 11 and the signing is on Tuesday."], [signing, "The photos are on January 11. We sign at the title office on the 5th."],
    [open, "Our open house starts at 1 PM."], [open, "Our open house is on Saturday, January 16 at 1 PM. The photos are on Monday, January 11."], [open, "The photos are on Monday, January 11. The open house starts at 1 PM."],
    [closing, "We expect to close in late January."], [closing, "Closing: 1/29 at noon."], [closing, "We close in January 2027."], [["timeline", "The signing is on Saturday, January 2.", "The signing is on Friday, January 8."], "We sign right after New Year's Day."],
    [signing, "December 20, 2026\n\nDear Helen, see you Tuesday."],
    [door, "The blue door sets the tone."],
  ] as [Said, string][]) assert.equal(list(note, text), 1, `${note[1]} | ${text}`);
  for (const [note, text] of [
    // The same place, person and number, written another way.
    [["properties", birch[1], "The house is at 27 Birch Ave, Tacoma."], "Come and see 27 Birch Avenue."], [["properties", "The house is at 27 Birch Avenue.", "The house at 27 Birch Avenue is near 40 Oak Road."], "Come and see 27 Birch Avenue."], [court, "Come see 14 Elm Lane."], [court, "Joyce sold 9 Oak Court."],
    [march, "June Park will call you in May."], [march, "You may march right in."], [["decisions", "Helen wants to list in March.", "Helen wants to list with Joyce."], "The roof was done in March."], [march, "The roof is from March 2012."],
    [phone, "Dale Voss is happy to help with small repairs."], [phone, "Call me at 206 555 0199."], [["people", phone[1], "Dale Voss will do the home inspection."], "Call Dale at 206 555 0142."], [lender, "Your lender is Peter Ruiz."],
    [["people", "Dale Voss is the home inspector and likes early mornings.", "Dale Voss charges $400 for the visit."], "The home inspector starts early."],
    // The day of another thing, and a day that is not written out.
    [signing, "The appraisal is on Tuesday, January 12 at 9 AM."], [signing, "The appraisal is on Tuesday, Jan. 12 at 10 a.m."], [closing, "The photos are on Friday, January 8."], [signing, "The roofer sends his invoice next month."], [signing, "The painter will paint the front door blue next week."],
    [open, "Lunch is at 1 PM on Sunday, January 17."], [closing, "The bank is closed on New Year's Day."], [["next_steps", "Gerald will send Nadia the tax forms by Monday, January 4.", "Gerald will send Nadia the tax forms by Thursday, January 14."], "The bank is closed on New Year's Day."], [door, "The offer came out of the blue."], [closing, "I will call you next week about the next steps. Have a good weekend."], [signing, "Bring 5 copies of the deed."], [closing, "It was good to see you. Have a nice weekend."],
    [weekends, "Thank you, and have a good weekend."], [weekends, "Enjoy your long weekend!"], [weekends, "I hope you had a restful weekend."],
  ] as [Said, string][]) assert.equal(list(note, text), 0, `${note[1]} | ${text}`);
  // The VA is told of a changed person in the same work, and a file nobody can read stays quiet about people.
  assert.deepEqual([list(phone, "The number is 206 555 0142.", changedAfter), list(phone, "Thank you for your time.", changedAfter)], [1, 0]);
  const file = (note: Said) => changedAfterForUser(task({ status: "delivered", delivered_at: at(20), title: "Net sheet", description: "", text: null }), moves(note[0], note[1], note[2]), new Map()).length;
  assert.deepEqual([file(phone), file(signing)], [0, 1]);
});

/** How many changes of one note a finished text is marked with. */
const markedWith = ([section, before, now]: readonly [section: string, before: string, now: string], text: string, who = changedAfterForUser) => who(task({ status: "delivered", delivered_at: at(20), title: "Write the email", description: "", text }), moves(section, before, now), new Map(), ["Helen and Bob Marsh", "Joyce Park"]).length;

test("R35 re3-1 ed3-1: an older month counts at the end of a line, before a name and at the start of a sentence", () => {
  const closing = ["timeline", "The closing is on Friday, January 29.", "The closing is on Friday, February 12."] as const;
  const march = ["decisions", "Helen wants to list in March.", "Helen wants to list in May."] as const;
  const may = ["decisions", march[2], "Helen wants to list in June."] as const;
  const june = ["decisions", "Bob wants to move out in June.", "Bob wants to move out in August."] as const;
  for (const text of ["We close in late January\n\nJoyce", "Closing: late January\r\nPrice: $640,000", "Closing: January\n2 keys at the office", "We close in January Helen.", "closing in january"]) assert.equal(markedWith(closing, text), 1, text);
  for (const text of ["Listing: March\nPrice: $640,000", "We list in March\n\nJoyce", "A March listing suits you.", "In March we list the home.", "List date: March 15", "You list around March 1.", "The listing goes live on March 15."]) assert.equal(markedWith(march, text), 1, text);
  for (const text of ["Move out: June\nKeys: Joyce", "You move in June\n\nJoyce"]) assert.equal(markedWith(june, text), 1, text);
  assert.equal(markedWith(may, "Listing: May\nPrice: $640,000"), 1);
  for (const text of ["The photos are on January 8\nHoward", "January 2, 2027\n\nDear Helen, thank you.", "The roof was done in January 2015\nHoward"]) assert.equal(markedWith(closing, text), 0, text);
  for (const text of ["The photos are on March 3.", "Please march on."]) assert.equal(markedWith(march, text), 0, text);
  for (const text of ["Question: May we come by at noon?", "Write to May Lee."]) assert.equal(markedWith(may, text), 0, text);
  assert.equal(markedWith(june, "Call June Park\nJoyce"), 0);
});

test("R35 re3-1: an older address counts in capitals and in small letters, and another one does not", () => {
  const court = ["properties", "The house is at 14 Elm Court.", "The house is at 14 Elm Lane."] as const;
  for (const text of ["14 ELM COURT", "OPEN HOUSE\n14 ELM COURT\nSATURDAY", "COME SEE 14 ELM CT", "14 elm court", "ELM COURT", "3 BEDS 2 BATHS 14 ELM COURT, TACOMA WA 98402"]) assert.equal(markedWith(court, text), 1, text);
  assert.equal(markedWith(["properties", "The house is at 14 NE Elm Court.", "The house is at 14 NE Elm Lane."], "14 NE ELM COURT"), 1);
  assert.equal(markedWith(["properties", "The house is at 501 5th Avenue.", "The house is at 501 6th Avenue."], "501 5TH AVE"), 1);
  for (const text of ["14 ELM LANE", "16 ELM COURT", "114 ELM COURT", "14 OAK COURT", "2 keys are at the court"]) assert.equal(markedWith(court, text), 0, text);
  assert.equal(markedWith([court[0], court[1], "The house is on 14 Elm Ct in Tacoma."], "14 ELM COURT"), 0);
});

test("R35 re3-1: a file with a day or an amount in a form that is not read here counts as unread, and is asked only for a person or a number", () => {
  for (const text of ["Home inspection 2027-01-05", "Inspection 5-Jan-27", "Jan-05", "1-5-2027", "01.05.2027", "| Home inspection | Jan 5 |", "Closing in JANUARY", "we close in january", "Closing late Jan.", "The inspection is on the fifth", "5 January", "Total 615000.00", "List price,615000", "Homes up to 1.2 mil"]) assert.equal(surelyRead(text), false, text);
  for (const text of ["Welcome to 9 Elm Way, a bright home with three bedrooms and 2.5 baths.\nPrice: $640,000\nBuilt in 1987. Call 206.555.0142 or 206-555-0142.", "The inspection is on Tuesday, January 5 at 9 AM. You may call me in 3-4 weeks.", "Decide by May 12. December 20, 2026", "- [ ] Keys (2)\n1. Sign"]) assert.equal(surelyRead(text), true, text);
  const work = (file_words: string, section: string, before: string, now: string) => changedAfterForUser(task({ status: "delivered", delivered_at: at(20), title: "Contacts", description: "", text: null, file_words }), moves(section, before, now), new Map()).length;
  const phone = ["people", "Dale Voss is the home inspector. The number is 206 555 0142.", "Dale Voss is the home inspector. The number is 206 555 0177."] as const;
  assert.deepEqual([work("Dale,206 555 0142", ...phone), work("Dale,206 555 0199", ...phone)], [1, 0]);
  assert.equal(work("Inspection,2027-01-05", "timeline", "The home inspection is on Tuesday, January 5 at 9 AM.", "The home inspection is on Friday, January 8 at 2 PM."), 1);
});

test("d66: what the User says is not true is told at once, and its figures go once the VA has removed it", () => {
  const offer = note({ section: "decisions", statement: "Cal offers $455,000 for 9 Elm Street.", verdict: "insufficient", resolved_at: at(21), checked: false });
  const letter = task({ title: "Write the offer letter", description: "State $455,000." });
  const denied = { ...offer, denied: { at: at(21), by: "Ruth" } };
  const list = (n: ChangeNote[], steps: [string, WordStep[]][] = [], on = letter) => changedSince(on, n, new Map(steps)).map((c) => [c.statement, c.checked, c.away?.map((a) => a.was)]);
  assert.deepEqual(list([denied]), [["Ruth said this is not true: Cal offers $455,000 for 9 Elm Street.", false, [45500000]]]);
  assert.deepEqual(list([offer]), []);
  // The request does not rest on it, or it was said before the request.
  assert.deepEqual(list([denied], [], task({ title: "Find two house cleaners" })), []);
  assert.deepEqual(list([denied], [], { ...letter, created_at: at(22) }), []);
  const away: [string, WordStep[]] = [offer.id, [{ at: at(22), from: offer.statement, to: null, byUser: true }]];
  assert.deepEqual(list([{ ...offer, verdict: "declined", checked: true }], [away]), [[`No longer true: ${offer.statement}`, true, [45500000]]]);
  // Another note that stands may say the same amount of the same thing. A budget, or the promise to write it, does not.
  const gone = { was: 45500000, now: null, said: offer.statement };
  assert.equal(stillStands(gone, [{ section: "decisions", statement: "Both offer $455,000." }]), true);
  assert.equal(stillStands(gone, [{ section: "budget", statement: "Their budget is $455,000." }, { section: "next_steps", statement: "Ruth will write the offer at $455,000." }]), false);
});

/* ---------- Round 29, fifth wave: the far side of the changes ---------- */

test("e21: a new note that gives the photos another day than the request names is told, and the older day is struck", () => {
  const words = "Confirm the photo session at 14 Birch Court on Monday, December 28 at 2 PM, and ask the photographer to confirm the day and time.";
  const ticket = task({ title: "Draft the message to the photographer confirming the photo session", description: words, said_on: "2026-12-20", created_at: "2026-12-20T10:00:00Z" });
  const say = (statement: string, more: Partial<ChangeNote> = {}) => note({ section: "properties", statement, created_at: at(26), event_day: "2026-12-26", ...more });
  const moved = "The photo session at 14 Birch Court is Tuesday, December 29 at 10 AM, after the photographer moved it.";
  const list = (notes: ChangeNote[], on = ticket) => changedSince(on, notes, new Map());
  const [change] = list([say(moved)]);
  assert.deepEqual([change.statement, change.before, change.older_day], [moved, "Monday, December 28 at 2 PM", "2026-12-28"]);
  const strike = (text: string, changes = [change]) => amountParts(text, changes, [], "2026-12-26", { day_kind: "for", promised: "2026-12-28" }).map((p) => (p.now === undefined ? p.text : `~${p.text}~${p.now}`)).join("");
  assert.equal(strike(words), words.replace("Monday, December 28 at 2 PM", "~Monday, December 28 at 2 PM~Tuesday, December 29 at 10 AM"));
  // Read weeks later, the days are still those of that conversation.
  assert.match(amountParts(words, [change], [], "2027-01-20").map((p) => p.now ?? "").join(""), /December 29/);
  // Not checked, of an older conversation, thrown out, or before the request.
  for (const more of [{ checked: false }, { event_day: "2026-12-19" }, { verdict: "declined" }, { resolved_at: at(27) }, { created_at: at(19) }]) assert.deepEqual(list([say(moved, more)]), [], JSON.stringify(more));
  // It moved once more, and the newest counts.
  const first = say(moved);
  const again = say("The photo session at 14 Birch Court is Wednesday, December 30 at 9 AM.", { supersedes_id: first.id, created_at: at(27) });
  assert.deepEqual(list([first, again]).map((c) => [c.statement, c.older_day]), [[again.statement, "2026-12-28"]]);
  // Only the promise names the day.
  assert.equal(list([say(moved)], { ...ticket, description: "Ask for the time.", promise: "Ruth will message the photographer to confirm the photos at 14 Birch Court on Monday, December 28 at 2 PM." } as typeof ticket).length, 1);
});

test("e21: two things on two days are never joined, and neither are two homes", () => {
  const today = "2026-12-26";
  const joined = (words: string, statement: string, about: string | null = null) => !!olderDay([words], statement, about, today);
  assert.ok(joined("Confirm the inspection of 9 Elm Street on January 12.", "The inspection at 9 Elm Street is on Friday, January 15."));
  assert.ok(joined("State the closing on January 22.", "The closing moved from Friday, January 22 to Friday, January 29."));
  assert.ok(joined("Plan the final walk-through on January 21.", "The final walkthrough is on January 20."));
  for (const [words, statement, about] of [
    ["Confirm the showing of 9 Elm Street on January 12.", "The inspection at 9 Elm Street is on January 15."],
    ["Confirm the photo session at 9 Elm Street on January 12.", "The inspection at 9 Elm Street is on January 15."],
    ["Confirm the home inspection on January 12.", "The sewer inspection is on January 15."],
    ["Confirm the inspection of 9 Elm Street on January 12.", "The inspection at 40 Oak Street is on January 15."],
    ["Confirm the inspection of 9 Elm Street on January 12.", "The inspection is on January 15."],
    ["Confirm the inspection on January 12.", "The inspection at 9 Elm Street is on January 15."],
    ["Confirm the inspection on January 12.", "The inspection is on January 15.", "the Pearl place"],
    ["Confirm the inspection on January 12.", "A second inspection is on January 15."],
    ["Confirm the inspection on January 12.", "The inspection may be on January 15."],
    ["Confirm the inspection on January 12.", "Dana asked to move the inspection to January 15."],
    ["Confirm the inspection on January 12.", "The inspection is not on January 15."],
    ["Confirm the inspection on January 12.", "The inspection for the new house is on January 15."],
    ["Confirm the inspection on January 12.", "The inspection report is due January 15."],
    ["Confirm the inspection on January 12.", "The inspection moved from January 13 to January 15."],
    ["Send Dana the photos on December 28.", "The photo session is on December 29."],
    ["Send the photos by December 28.", "The photo session is on December 29."],
    ["Book movers before the inspection. Call them on January 12.", "The inspection is on January 15."],
    ["Confirm the inspection on January 12.", "The inspection is on January 12 at 3 PM."],
    ["Summarize the inspection on December 20.", "The inspection is on January 15."],
  ] as [string, string, string?][]) assert.equal(joined(words, statement, about ?? null), false, `${words} | ${statement}`);
  // Another time stays behind the day, or the new day stands beside it: the sentence is left as it is.
  const marks = (text: string) => olderDayMarks(text, "The inspection is on January 15.", "2027-01-12", today).length;
  assert.deepEqual(["Confirm the inspection on January 12.", "Confirm the inspection on January 12 in the morning.", "The inspection on January 12 is now on January 15."].map(marks), [1, 0, 0]);
});

test("e56 e65: finished text without any day is not told that only a day changed", () => {
  const photos = moves("next_steps", "Ruth will book the photographer for 22 Garnet Lane for Friday, January 8 at 10 AM.", "Ruth will tell the photographer that the photo visit at 22 Garnet Lane is now Monday, January 11 at 10 AM.");
  const free = "22 Garnet Lane. Three bedrooms, a sun room and a bright kitchen. You may love the yard. Offered at $610,000.";
  assert.deepEqual(onDone(photos, free), []);
  for (const text of [null, "Photos on January 8.", "Photos on Friday.", "See you tomorrow.", "Next week works.", "We come at 10 AM.", "Ready on the 8th.", "Closing in February."]) assert.equal(onDone(photos, text).length, 1, String(text));
  // The price is told beside it, as before.
  const price = moves("decisions", "Lou wants to list 22 Garnet Lane at $610,000.", "Lou wants to list 22 Garnet Lane at $599,000.");
  assert.deepEqual(onDone([...photos, ...price], free), [price[1].statement]);
  // The instruction of the finished work names the old day.
  const done = task({ status: "delivered", delivered_at: at(20), title: "Write the listing text", description: "Ready for the photo visit on January 8.", text: free });
  assert.equal(changedAfter(done, photos, new Map()).length, 1);
  // More than the day changed, or the note says more.
  const told = (section: string, before: string, statement: string) => onDone(moves(section, before, statement), "Thank you for having us over.").length === 1;
  assert.ok(told("next_steps", "The visit is on January 8.", "The visit is off."));
  assert.ok(told("next_steps", "Ruth will send the offer at $620,000 by January 8.", "Ruth will send the offer at $630,000 by January 11."));
  assert.ok(told("timeline", "The closing is on January 22.", "The closing is on January 29, and Nora leaves the piano."));
  assert.ok(told("next_steps", "Ruth will send four homes by January 4.", "Ruth will send only homes with a garage by January 6."));
  assert.equal(told("timeline", "The closing is on January 22.", "The closing is moved to January 29."), false);
  assert.equal(told("next_steps", "Ruth will send Nora the comps by Monday, January 4.", "Ruth will send Nora the comps by Tuesday, December 29."), false);
});

test("e64: what a VA wrote in the first check is no change, unless the request names the old figure", () => {
  const old = "118 Cedar Street has a new roof that cost $18,000.";
  const roof = note({ section: "properties", statement: "118 Cedar Street has a new roof." });
  const edit = (early: boolean): [string, WordStep[]][] => [[roof.id, [{ at: at(21), from: old, to: roof.statement, byUser: false, ...(early ? { early: true as const } : {}) }]]];
  const comps = { title: "Write the brochure for 118 Cedar Street", description: "Name the roof." };
  assert.deepEqual([onOpen([roof], comps, edit(true)), onOpen([roof], comps, edit(false)).length], [[], 1]);
  assert.equal(onOpen([roof], { ...comps, description: "Name the roof that cost $18,000." }, edit(true)).length, 1);
  assert.equal(onOpen([roof], { ...comps, text: "A new $18,000 roof." }, edit(true)).length, 1);
  // A day, and another number.
  const by = (from: string, to: string, description: string) => { const n = note({ section: "properties", statement: to }); return onOpen([n], { title: "Write the brochure", description }, [[n.id, [{ at: at(21), from, to, byUser: false, early: true }]]]).length; };
  assert.deepEqual([by("The roof is from 2019.", "The roof is from 2021.", "Say that the roof is from 2019."), by("The roof is from 2019.", "The roof is from 2021.", "Name the roof.")], [1, 0]);
  assert.equal(by("The open house is on January 9.", "The open house is on January 10.", "For the open house on January 9."), 1);
  // Finished work follows the same rule.
  assert.deepEqual([onDone([roof], "It has a roof for $1.", edit(true)).length, onDone([roof], "The roof cost $18,000.", edit(true)).length, onDone([roof], "It has a roof for $1.", edit(false)).length], [0, 1, 1]);
  // The note itself replaced an older one while the ticket was open: that is the change, whatever was edited.
  const [first, second] = moves("budget", "The budget is $640,000.", "The budget is $660,000.");
  assert.deepEqual(changedSince(task({ title: "Find homes for sale" }), [first, second], new Map([[second.id, [{ at: at(22), from: "The budget is $655,000.", to: second.statement, byUser: false, early: true }]]])).map((c) => [c.statement, c.before]), [[second.statement, first.statement]]);
});

/* ---------- Round 29, sixth wave: finished work and its files ---------- */

test("f5: work that was used is told only what names its old day or amount, and what touches it", () => {
  const list = (over: object, ...notes: ChangeNote[][]) => changedAfter(task({ status: "delivered", delivered_at: at(20), agent_feedback: "used_as_is", text: null, ...over }), notes.flat(), new Map(), ["Tess Moor", "Ruth Ames"]).map((c) => c.statement);
  const gift = moves("budget", "The down payment is $145,000.", "Her father raised the gift to $60,000, so the down payment is $155,000.", { tag: "Financing" });
  const furnace = moves("properties", "The furnace room is fine.", "Ruled out after the tour. The furnace room smelled of oil.");
  const drive = { title: "Time the 6:15 pm weekday drive from Juanita to Seattle Children's", description: "Three weekdays." };
  assert.deepEqual(list(drive, gift, furnace), []);
  // Not used yet, it is told everything, as before.
  assert.equal(list({ ...drive, agent_feedback: null }, gift, furnace).length, 2);
  // It shares the subject, or its own words name the old amount or the old day.
  assert.deepEqual(list({ title: "Write to the lender about the loan" }, gift), [gift[1].statement]);
  assert.deepEqual(list({ ...drive, description: "They put $145,000 down." }, gift, furnace), [gift[1].statement]);
  assert.deepEqual(list({ ...drive, text: "With $145K down." }, gift, furnace), [gift[1].statement]);
  // Two things about one home. An open request is told both.
  const [loved, out] = ["She loved it in person. The kitchen light is what she pictured.", "Ruled out after the tour."].map((x) => moves("properties", "Her favorite on paper.", x, { subject: "11824 NE 143rd Pl" }));
  const hoa = { title: "Read the HOA documents for 11824 NE 143rd Pl", description: "Is there a rental cap?" };
  assert.deepEqual([list(hoa, loved), list(hoa, out), onOpen(loved, hoa)], [[], [out[1].statement], [loved[1].statement]]);
  const day = moves("timeline", "The closing is on January 22.", "The closing is on January 29, moved from January 22.");
  assert.deepEqual([list(drive, day), list({ ...drive, text: "Ready for the closing on January 22." }, day)], [[], [day[1].statement]]);
  assert.deepEqual(list({ ...drive, promise: "Ruth will time the drive after the closing on January 22." }, day), [day[1].statement]);
});

test("f4 f21: finished work that names the day of a thing is told that a later conversation gives it another day", () => {
  const over = { status: "delivered", delivered_at: at(22), title: "Text the photographer for 14 Birch Court", said_on: "2026-12-20", text: "Hi, please confirm the photos at 14 Birch Court on Monday, December 28 at 2:00 PM. Ruth" };
  const say = (statement: string, more: Partial<ChangeNote> = {}) => note({ section: "properties", statement, created_at: at(26), event_day: "2026-12-26", ...more });
  const list = (n: ChangeNote[], more: object = {}) => changedAfter(task({ ...over, description: "Short and friendly.", ...more }), n, new Map(), ["Dana Whitlock", "Ruth Ames"]).map((c) => [c.statement, c.older_day]);
  const moved = say("The photo session at 14 Birch Court is Tuesday, December 29 at 10 AM.");
  for (const more of [{}, { text: null, description: "Confirm the photos on Monday, December 28 at 2 PM." }, { text: null, promise: "Ruth will confirm the photos at 14 Birch Court on Monday, December 28." }, { agent_feedback: "used_as_is" }, { text: "Confirm the photos at 14 Birch Court on Monday, December 28\nRuth" }])
    assert.deepEqual(list([moved], more), [[moved.statement, "2026-12-28"]], JSON.stringify(more));
  // Known when it was delivered, not checked, or the text never named the old day.
  assert.deepEqual(list([{ ...moved, created_at: at(21) }]), []);
  assert.deepEqual(list([{ ...moved, checked: false }]), []);
  assert.deepEqual(list([moved], { text: "Thank you for the lovely photos." }), []);
  // An appraisal is one of a kind too, on open and on finished work.
  const appraisal = say("The appraisal at 14 Birch Court is on Wednesday, December 30 at 11 AM.");
  const words = "Confirm the appraisal at 14 Birch Court on Monday, December 28 at 2 PM.";
  assert.deepEqual(list([appraisal], { title: "Write to the appraiser", text: words }), [[appraisal.statement, "2026-12-28"]]);
  const [open] = changedSince(task({ title: "Write to the appraiser", description: words, said_on: "2026-12-20" }), [appraisal], new Map());
  assert.equal(amountParts(words, [open], [], "2026-12-26").find((p) => p.now)?.now, "Wednesday, December 30 at 11 AM");
  assert.equal(olderDay(["Confirm the inspection on December 28."], "The appraisal is on December 30.", null, "2026-12-26"), null);
});

test("f6 f7 f37: only another day is left out of a text without a day, and nothing else", () => {
  const text = "Dear Dana, thank you for having me over. Ruth";
  const told = (before: string, statement: string, section = "next_steps", says = text) => onDone(moves(section, before, statement), says).length === 1;
  // f6: another place, number or person came in.
  for (const [before, now] of [
    ["Ruth will meet Nora at the coffee shop on Monday, December 28.", "Ruth will meet Nora at the title office on Tuesday, December 29."],
    ["Ruth will send Nora three homes in Tempe by Monday, December 28.", "Ruth will send Nora three homes in Mesa by Tuesday, December 29."],
    ["Ruth will send Nora three homes by Monday, December 28.", "Ruth will send Nora five homes by Tuesday, December 29."],
    ["Bob the inspector comes on Monday, December 28.", "Ann the inspector comes on Tuesday, December 29."],
  ]) assert.ok(told(before, now), now);
  assert.equal(told("Ruth will meet Nora at the coffee shop on Monday, December 28.", "Ruth will meet Nora at the coffee shop on Tuesday, December 29."), false);
  // f7: the text says the time in other words.
  const inspection = ["The inspection is on Tuesday, December 29 at 10 AM.", "The inspection is on Wednesday, December 30 at 2 PM."] as const;
  for (const says of ["See you at the inspection at ten.", "See you at ten o'clock.", "The inspection starts at 10 sharp.", "The inspection is in three days.", "The inspection is in two weeks, plenty of time.", "In 10 days we close.", "See you on New Year's Eve.", "See you by the end of the month.", "We meet ten AM.", "Lunch at noon.", "Next week works.", "See you this weekend."])
    assert.ok(told(...inspection, "next_steps", says), says);
  for (const says of ["Bring your questions to the inspection.", "One of the ten homes is a sharp find.", "Two homes in three neighborhoods."]) assert.equal(told(...inspection, "next_steps", says), false, says);
  // f37: who agreed, and where the day moved from, tell of the day alone.
  const home = "The home inspection at 14 Birch Court is on Wednesday, December 30 at 10 AM, and Dana is free then.";
  const moved = "The home inspection at 14 Birch Court is on Thursday, December 31 at 1 PM";
  for (const end of ["", ", which Ruth agreed to", ", and Dana agreed", " instead of December 30", ", moved from Wednesday, December 30 at 10 AM", " rather than December 30", " (was December 30)"]) assert.equal(told(home, `${moved}${end}.`), false, end);
  assert.equal(told(`${moved}, which Ruth agreed to.`, home), false);
  for (const end of [", and Ruth agreed to pay for it", ", with the roofer"]) assert.ok(told(home, `${moved}${end}.`), end);
  assert.equal(told("The closing is on January 22.", "The closing is on January 29, moved from January 22.", "timeline"), false);
  // Where the old day is named it is told all the same.
  assert.ok(told("The closing is on January 22.", "The closing is on January 29, moved from January 22.", "timeline", "See you on January 22."));
});

test("f8: what the note says of a thing and the request does not makes it another thing", () => {
  const joined = (words: string, statement: string, client = "Dana Whitlock") => !!olderDay([words], statement, null, "2026-12-26", client);
  const request = "Confirm the inspection on January 12 at 9 AM with Dana.";
  for (const end of ["The inspection is Friday, January 15 at 9 AM.", "The home inspection is on January 15.", "Dana's inspection is on January 15.", "The inspection is on January 15 at 9 AM, which Ruth agreed to.", "The inspection is on January 15 with Dana."]) assert.ok(joined(request, end), end);
  for (const other of ["The inspection is Friday, January 15 at 9 AM for the septic tank.", "The inspection is Friday, January 15 with the roofer.", "The buyer's inspection is on January 15.", "The pre-listing inspection is on January 15.", "The neighbor's inspection is on January 15.", "Tom's inspection is on January 15.", "The Pest Inspection is on January 15.", "The final inspection is on January 15.", "The HOA inspection is on January 15."]) assert.equal(joined(request, other), false, other);
  assert.equal(joined("Confirm the closing on January 22 with the title office.", "The closing is January 29 for the purchase."), false);
  assert.ok(joined("Confirm the closing on January 22 with the title office.", "The closing is January 29."));
  assert.ok(joined("Confirm the photos on December 28 with the photographer.", "The photos are on December 29."));
  // The other way round, and the same word in both.
  for (const words of ["Confirm the pre-listing inspection on January 12.", "Confirm the buyer's inspection on January 12.", "Confirm the inspection on January 12 for the septic tank.", "Confirm the inspection on January 12 with the roofer."]) assert.equal(joined(words, "The inspection is on January 15."), false, words);
  assert.ok(joined("Confirm the pre-listing inspection on January 12.", "The pre-listing inspection is on January 15."));
  assert.ok(joined("Confirm the inspection on January 12 for the septic tank.", "The inspection is on January 15 for the septic tank."));
  // What was joined is struck, also with the client's name in the note.
  assert.equal(olderDayMarks(request.replace(" at 9 AM", ""), "Dana's inspection is on January 15.", "2027-01-12", "2026-12-26").length, 1);
});

test("f9: a file may hold what the first check put right, and $610K is $610,000", () => {
  const now = note({ section: "decisions", statement: "Lou wants to list 22 Garnet Lane at $599,000." });
  const edit = (from: string, to = now): [string, WordStep[]][] => [[to.id, [{ at: at(21), from, to: to.statement, byUser: false, early: true }]]];
  const was = "Lou wants to list 22 Garnet Lane at $610,000.";
  const flyer = (text: string | null) => onDone([now], text, edit(was)).length;
  assert.deepEqual([flyer(null), flyer("Offered at $610K."), flyer("Offered at $610k."), flyer("Offered at $599K."), flyer("Offered at $1.")], [1, 1, 1, 0, 0]);
  assert.equal(onOpen([now], { title: "Make the flyer for 22 Garnet Lane at $610K", description: "" }, edit(was)).length, 1);
  assert.equal(onOpen([now], { title: "Make the flyer for 22 Garnet Lane", description: "" }, edit(was)).length, 0);
  const million = { ...now, statement: "Lou wants to list at $1,150,000." };
  assert.equal(onDone([million], "Offered at $1.2M.", edit("Lou wants to list at $1,200,000.", million)).length, 1);
  // Other words in the first check changed no figure.
  assert.deepEqual(onDone([now], null, edit("Lou will list 22 Garnet Lane at $599,000.")), []);
  const day = note({ section: "timeline", statement: "The open house is on January 10." });
  assert.equal(onDone([day], null, edit("The open house is on January 9.", day)).length, 1);
});

test("f60: the name of a place without a street word is no shared word", () => {
  const movers = moves("decisions", "June will find two movers near 41 Quail Ridge for Tess by Thursday, December 31.", "Tess will not hire movers. A brother is lending a truck for the move.");
  const on = (title: string, description = "") => onOpen(movers, { title, description }).length;
  assert.equal(on("Draft the pre-photo checklist for 41 Quail Ridge", "Write a checklist to get 41 Quail Ridge ready for the photo visit."), 0);
  assert.equal(on("Research two movers near 41 Quail Ridge"), 1);
  // A ridge that is not the place.
  assert.equal(onOpen(moves("properties", "The ridge vent leaks.", "The ridge vent was replaced."), { title: "Find a roofer", description: "The ridge leaks." }).length, 1);
});

test("f64: words the VA wrote after an answer to a question are from the answer, and after Not right they are corrected", () => {
  const row = (action: string, detail: Record<string, unknown>, h: number) => ({ action, detail, at: at(h) });
  const read = (...rows: ReturnType<typeof row>[]) => wordSteps(rows).filter((s) => !s.undone).map((s) => [s.to, s.byUser, s.answered]);
  const settle = row("fact.settle", { verdict: "edited", statement: "Top is $620,000.", before_statement: "Top is $610,000." }, 22);
  const answer = (more = {}) => row("fact.answer", { answer: "answer", words: "620 now", ...more }, 21);
  assert.deepEqual(read(answer(), settle), [["Top is $620,000.", true, true]]);
  assert.deepEqual(read(answer({ not_right: "words" }), settle), [["Top is $620,000.", true, undefined]]);
  // She took the answer back and said that the note is not right.
  assert.deepEqual(read(answer(), row("fact.answer_undo", {}, 21), answer({ not_right: "words" }), settle), [["Top is $620,000.", true, undefined]]);
  // Later words are of whoever wrote them.
  assert.deepEqual(read(answer(), settle, row("fact.correct", { statement: "Top is $630,000.", before_statement: "Top is $620,000." }, 23)).at(-1), ["Top is $630,000.", true, undefined]);
  const top = note({ section: "budget", tag: "Budget", statement: "Top is $620,000." });
  const marks = (...rows: ReturnType<typeof row>[]) => changedSince(task({ title: "Send homes up to $610,000", description: "Send homes up to $610,000." }), [top], new Map([[top.id, wordSteps(rows)]])).map((c) => [c.by_user, c.answered]);
  assert.deepEqual(marks(answer({ not_right: "words" }), settle), [[true, undefined]]);
  assert.deepEqual(marks(answer(), settle), [[true, true]]);
});

/* ---------- Round 29, the last repair ---------- */

test("g23: that somebody set a thing for a day tells of the day alone", () => {
  const text = "Dear Dana, thank you for having me over. Ruth";
  const told = (before: string, statement: string, section = "next_steps") => onDone(moves(section, before, statement), text).length === 1;
  const now = "The home inspection is Thursday, December 31 at 1 PM.";
  for (const before of [
    "Ruth set the home inspection for Tuesday, December 29 at 10 AM.",
    "Ruth set the home inspection for Wednesday, December 30 at 10 AM, and Dana is free then.",
    "Ruth set up the home inspection for Tuesday, December 29 at 10 AM.",
    "Ruth and Dana have set the home inspection for Tuesday, December 29.",
    "Ruth has the home inspection set for Tuesday, December 29 at 10 AM.",
    "The home inspection is set for Tuesday, December 29 at 10 AM.",
    "The home inspection is set up for Tuesday, December 29 at 10 AM.",
    "Ruth set the home inspection for 10 AM on Tuesday, December 29.",
  ]) for (const section of ["next_steps", "timeline"]) assert.deepEqual([told(before, now, section), told(now, before, section)], [false, false], before);
  assert.equal(told("Ruth set the visit at 14 Birch St. for Tuesday, December 29.", "The visit at 14 Birch St. is Thursday, December 31."), false);
  // Another thing, number, place or reason is still told, and so is what was set and has no day.
  for (const [before, after] of [
    ["Ruth set the home inspection for Tuesday, December 29.", "The roof inspection is Thursday, December 31."],
    ["Ruth set three showings for Tuesday, December 29.", "Ruth set five showings for Thursday, December 31."],
    ["Ruth set the meeting at the coffee shop for Tuesday, December 29.", "The meeting at the title office is Thursday, December 31."],
    ["Ruth set the home inspection for Tuesday, December 29.", "The home inspection is Thursday, December 31 at 1 PM, because the inspector can only come then."],
    ["Ruth set the price for Dana on Tuesday, December 29.", "The price for Dana on Thursday, December 31."],
  ]) assert.ok(told(before, after), after);
  // Where the text names the old day it is told all the same.
  assert.equal(onDone(moves("next_steps", "Ruth set the home inspection for Tuesday, December 29 at 10 AM.", now), "See you on December 29.").length, 1);
});

test("g24: capital words behind a number are a place only where something says so", () => {
  const signs = moves("decisions", "Tess wants yard signs on the corner.", "Tess wants no yard signs on the corner.");
  const cabinets = moves("decisions", "Tess wants new kitchen cabinets.", "Tess no longer wants new kitchen cabinets.");
  const on = (notes: ChangeNote[], title: string, places: string[] = [], description = "") => {
    const over = { title, description };
    const open = changedSince(task(over), notes, new Map(), ["Tess Moor", "Ruth Ames"], places).length;
    const used = changedAfter(task({ ...over, status: "delivered", delivered_at: at(20), agent_feedback: "used_as_is" }), notes, new Map(), ["Tess Moor", "Ruth Ames"], places).length;
    return [open, used];
  };
  assert.deepEqual(on(signs, "Order 25 Yard Signs"), [1, 1]);
  assert.deepEqual(on(signs, "Order 25 yard signs"), [1, 1]);
  assert.deepEqual(on(cabinets, "Get 12 Kitchen Cabinet Quotes"), [1, 1]);
  assert.deepEqual(on(cabinets, "Get 3 Kitchen Cabinet Quotes"), [1, 1]);
  // A house whose street has no street word, with one digit too, where the change names it.
  const boxes = moves("decisions", "Tess stores boxes at 9 Fox Hollow.", "Tess stores no boxes at 9 Fox Hollow any more.");
  assert.deepEqual(on(boxes, "Draft the listing text for 9 Fox Hollow"), [0, 0]);
  const movers = (now: string, more: Partial<ChangeNote> = {}) => moves("decisions", "Tess will hire movers for the move from 41 Quail Ridge.", now, more);
  for (const title of ["Draft the listing text for 41 Quail Ridge", "Draft the pre-photo checklist for 41 Quail Ridge"]) {
    assert.deepEqual(on(movers("Tess will not hire movers for the move from 41 Quail Ridge."), title), [0, 0], title);
    assert.deepEqual(on(movers("Tess will not hire movers. A brother is lending a truck."), title), [0, 0], title);
  }
  // The change says the name without its number. What another note, the card or another request says decides.
  const ridge = moves("decisions", "Tess wants the Quail Ridge fence painted.", "Tess wants no Quail Ridge fence painted.");
  const text = "Draft the listing text for 41 Quail Ridge";
  assert.deepEqual([on(ridge, text), on(ridge, text, ["41 quail ridge"]), on(ridge, text, ["12 quail ridge"])], [[1, 1], [0, 0], [1, 1]]);
  assert.deepEqual(on(signs, "Order 25 Yard Signs", ["41 quail ridge"]), [1, 1]);
  // Its own words still count beside the name.
  assert.deepEqual(on(moves("properties", "Tess likes the ridge view.", "Tess no longer likes the ridge view."), text, ["41 quail ridge"], "Mention the view.")[0], 1);
  assert.deepEqual(placesIn(["Tess moved from 41 Quail Ridge.", "The roof of 9 Fox Hollow leaks.", "They toured 12 Twin Oaks.", "12 Twin Oaks", "Tess lives at 12 Twin Oaks.", "Call at 10 AM Tuesday, December 28 Ruth is free."], true), ["41 quail ridge", "9 fox hollow", "12 twin oaks", "12 twin oaks"]);
  // The title of a request can be written large as a whole.
  assert.deepEqual(placesIn(["Find movers for 41 Quail Ridge", "Order 25 Yard Signs", "Order 25 Yard Sign Frames", "Get quotes for 25 Yard Signs", "Paint 41 Quail Ridge"], false), ["41 quail ridge"]);
});

test("N1: who sends the work, said behind the day of a thing, does not make the thing another one", () => {
  const instruction = "Draft an email to the inspector Abe Lowe confirming the home inspection at 31 Alder Lane on Wednesday, January 6 at 10 AM";
  const moved = note({ section: "properties", statement: "The home inspection at 31 Alder Lane is set for Friday, January 8 at 9 AM.", created_at: at(26), event_day: "2026-12-26" });
  const marked = (end: string) => {
    const description = `${instruction}${end}`;
    const list = changedSince(task({ title: "Draft the email to Abe Lowe confirming the home inspection", description, said_on: "2026-12-20" }), [moved], new Map(), ["Tess Rowan", "Ruth Ames"]);
    return [list[0]?.older_day, amountParts(description, list, [], "2026-12-26").find((p) => p.now)?.now];
  };
  const struck = ["2027-01-06", "Friday, January 8 at 9 AM"];
  for (const end of [", for Ruth to send.", " for Ruth to send.", ", for Ruth to review and send.", ", for Ruth to review.", ", for Ruth to email to Abe.", ", for Ruth to text to him.", ", for Ruth to forward to Abe Lowe.", ", for Ruth to review and send to the inspector.", ", for Ruth Ames to mail.", ", for Ruth to send by Monday, January 4.", ", for Ruth to send by January 4."]) assert.deepEqual(marked(end), struck, end);
  // Another matter of the same day, somebody else, and what makes it another one behind it.
  for (const end of [", for Ruth to bring to the inspection.", ", for Ruth to attend.", ", for Tom to send.", ", for the septic tank.", ", for Ruth to send with the septic report.", ", for Ruth to send to the sewer inspector.", ", for Ruth to review the septic tank."]) assert.deepEqual(marked(end), [undefined, undefined], end);
});

test("U1: whom the work goes to and by when may both stand behind the day of a thing", () => {
  const instruction = "Draft an email to the inspector Abe Lowe confirming the home inspection at 31 Alder Lane on Wednesday, January 6 at 10 AM";
  const moved = note({ section: "properties", statement: "The home inspection at 31 Alder Lane is set for Friday, January 8 at 9 AM.", created_at: at(26), event_day: "2026-12-26" });
  const marked = (end: string) => {
    const description = `${instruction}${end}`;
    const list = changedSince(task({ title: "Draft the email to Abe Lowe confirming the home inspection", description, said_on: "2026-12-20" }), [moved], new Map(), ["Tess Rowan", "Ruth Ames"]);
    return [list[0]?.older_day, amountParts(description, list, [], "2026-12-26").find((p) => p.now)?.now];
  };
  for (const end of [
    ", for Ruth to send to Abe by Monday, December 28.", ", for Ruth to review and send to Abe Lowe by Monday, December 28 at 5 PM.", " for Ruth to send to Abe by December 28 at 5 PM.", ", for Ruth to send by Monday, December 28 at 5:30 PM.", ", for Ruth to email to the inspector by Monday, December 28 at noon.",
    ", for Ruth to send to Abe by Monday, December 28 at 5 PM, and ask how long it takes.", ", for Ruth to review before sending.", ", for Ruth to review before sending to Abe.", ", for Ruth to send it to Abe.", ", for Ruth to review it and send it to Abe by Monday.",
    ", for Ruth to send to the seller.", ", for Ruth to send to the buyers by Monday, December 28.", ", for Ruth to send to the client.",
  ]) assert.deepEqual(marked(end), ["2027-01-06", "Friday, January 8 at 9 AM"], end);
  for (const end of [
    ", for Ruth to send to Abe for the septic tank.", ", for Ruth to send to Abe with the septic report by Monday, December 28.", ", for Ruth to send to Abe by the sewer inspection.", ", for Ruth to send to the seller's roofer.", ", for Ruth to review before the septic inspection.", ", for Ruth to review before sending the keys.",
    ", for Ruth to send it to the septic company.", ", for Tom to send to Abe by Monday, December 28.", ", for Ruth to bring to Abe by Monday, December 28.",
  ]) assert.deepEqual(marked(end), [undefined, undefined], end);
  // An hour that is not the one of the sending may be the thing's own.
  assert.equal(marked(", for Ruth to send to Abe by Monday, December 28, and meet there at 5:30 PM.")[1], undefined);
});

test("ed4-1: finished work is marked when two things had one amount, day or hour and one of them changed", () => {
  const credit = ["decisions", "Offer terms: the buyers get a $10,000 credit for the roof and put down $10,000 in earnest money.", "Offer terms: the buyers get a $7,500 credit for the roof and put down $10,000 in earnest money."] as const;
  const letter = "The seller gives a $10,000 credit for the roof. Earnest money is $10,000.";
  assert.deepEqual([markedWith(credit, letter), markedWith(credit, letter, changedAfter), markedWith(credit, "The credit is 10K."), markedWith(credit, "Thank you for your time today.")], [1, 1, 1, 0]);
  assert.equal(markedWith(["decisions", credit[1], "The roof credit is $7,500 instead of $10,000, and the earnest money is still $10,000."], letter), 1);
  assert.equal(markedWith(["decisions", "The buyers get a $5,000 credit and put down $5,000 in earnest money.", "The buyers get a 4500 credit and put down $5,000 in earnest money."], "The credit is $5,000."), 1);
  for (const now of ["The inspection is at 2 PM and the tour is at 9.", "The inspection is at 2 PM and the tour is at 9 AM."]) assert.equal(markedWith(["timeline", "The inspection is at 9 AM and the tour is at 9 AM.", now], "The inspection is at 9 AM."), 1, now);
  // Another one that is written with the new amount already.
  assert.equal(markedWith(["decisions", "The credit is $10,000, the earnest money $10,000 and the repairs $7,500.", "The credit is $7,500, the earnest money $10,000 and the repairs $7,500."], letter), 1);
  const both = "The inspection and the appraisal are both on Tuesday, January 5.";
  const apart = ["timeline", both, "The inspection is on Friday, January 8, and the appraisal stays on Tuesday, January 5."] as const;
  for (const text of ["The inspection is on Tuesday, January 5.", "See you for the inspection on Jan 5."]) for (const before of [both, "The inspection and appraisal are on Tuesday, January 5.", "The inspection is on Tuesday, January 5, and the appraisal is on Tuesday, January 5."]) assert.equal(markedWith([apart[0], before, apart[2]], text), 1, `${before} ${text}`);
  assert.equal(markedWith(["timeline", "The inspection is on Tuesday, January 5 at 9 AM and the appraisal is on Thursday, January 7 at 9 AM.", "The inspection is on Tuesday, January 5 at 2 PM and the appraisal is on Thursday, January 7 at 9 AM."], "The inspection is on Tuesday, January 5 at 9 AM."), 1);
  // Work that was used already keeps the mark as well.
  assert.equal(changedAfter(task({ status: "delivered", delivered_at: at(20), title: "Thank the neighbor", description: "", text: letter, agent_feedback: "used" }), moves(...credit), new Map()).length, 1);
});

test("ed4-1: a value that did not change marks nothing, however often the older note named it", () => {
  for (const [before, now, text] of [
    ["The list price is $615,000. Lou agreed to $615,000.", "The list price is $615,000.", "We list at $615,000."],
    ["The list price is $615,000.", "Lou agreed to the list price of $615,000. It stays at $615,000.", "We list at $615,000."],
    ["The inspection is on Tuesday, January 5. Dale comes on Tuesday, January 5 at 9 AM.", "Dale comes for the inspection on Tuesday, January 5 at 9 AM.", "The inspection is on Tuesday, January 5 at 9 AM."],
    ["The inspection and the appraisal are both on Tuesday, January 5.", "The inspection and the appraisal are on Tuesday, January 5.", "The inspection is on Tuesday, January 5."],
    ["The credit is $10,000 and the earnest money is $10,000. The fee is $400.", "The credit is $10,000 and the earnest money is $10,000. The fee is $450.", "The credit is $10,000."],
    ["The inspection is on Tuesday, January 5 at 9 AM and the tour on Thursday, January 7 at 9 AM.", "The inspection is on Tuesday, January 5 at 9 AM and the tour on Thursday, January 7 at 9 AM with Ann Pope.", "The inspection is on Tuesday, January 5 at 9 AM."],
    // The same value in another writing is no new one.
    ["The buyers get a $5,000 credit and put down $5,000 in earnest money.", "The buyers get a $5,000 credit and put down 5000 in earnest money.", "The credit is $5,000."],
    ["The inspection is at 9 AM. Dale comes at 9 AM.", "The inspection is at 9 AM. Dale comes at 9.", "The inspection is at 9 AM."],
  ]) assert.equal(markedWith(["decisions", before, now], text), 0, now);
});

test("re4-1: an hour on a line of its own below the older date is one of that day, up to the next full date", () => {
  const C = "\n\nClosing\nFriday, January 29";
  const hour = ["timeline", "The home inspection is on Tuesday, January 5 at 9 AM.", "The home inspection is on Tuesday, January 5 at 2 PM."] as const;
  const house = ["timeline", "The open house is on Saturday, January 9 from 1 to 3 PM.", "The open house is on Saturday, January 9 from 2 to 4 PM."] as const;
  for (const text of [
    `Home inspection\nTuesday, January 5\n9:00 AM${C}`, `Home inspection\nTuesday, January 5\n9:00 AM`, `Home inspection\nDate: Tuesday, January 5\nTime: 9:00 AM${C}`, `Home inspection: Tuesday, January 5\n9:00 AM${C}`, `Home inspection\nTuesday, January 5, 9:00 AM${C}`,
    `Home inspection\nWhen: Tuesday, January 5\nWhere: 14 Elm Court\nTime: 9 AM${C}`, `Closing\nFriday, January 29\n\nHome inspection\nTuesday, January 5\n9:00 AM`,
    "The home inspection is on Tuesday, January 5. Dale starts at 9 AM and needs three hours. The closing is on Friday, January 29.",
  ]) assert.equal(markedWith(hour, text), 1, text);
  for (const text of [`Open house\nSaturday, January 9\n1 PM to 3 PM${C}`, `Open house: Saturday, January 9, 1 to 3 PM${C}`]) assert.equal(markedWith(house, text), 1, text);
  // No hour, the new hour, or the hour of the next day in the text.
  for (const text of [`Home inspection\nTuesday, January 5${C}`, `Home inspection\nTuesday, January 5\n2:00 PM${C}`, `Home inspection\nTuesday, January 5${C}\n9:00 AM`, `${C.trim()}\n9:00 AM\n\nHome inspection\nTuesday, January 5\n2:00 PM`, "The home inspection is on Tuesday, January 5, and the closing is on Friday, January 29. Please bring your license at 9 AM."]) assert.equal(markedWith(hour, text), 0, text);
});
