import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES } from "./generation/cases";
import { type Note, type Read, amountsIn, checkDraft, checkFollowUp, checkRead, checkWork, contacts, daysIn, givenTo, guessedName, nobodySaid, remarks, strangers, WORKING } from "./generation/checks";

// The checks of the generation test (npm run test:gen) themselves: each one has to fail on what it is there for.
// No model is called here.

const PEOPLE = ["Camille", "Ferris", "Doug", "Beth"];
const task = (title: string, description = "") => ({ title, description, category: "Other" });

test("work that has the assistant reach anybody outside is found", () => {
  for (const [title, description] of [
    ["Call the listing agent", ""],
    ["Get the confirmed time from the listing agent", "Then draft the text for Camille."],
    ["Confirm the time with Doug", ""],
    ["Request the 2207 Alder Ct showing", ""],
    ["Book the photographer", ""],
    ["Ask Beth for the new letter", ""],
    ["Draft the showing request", "Write it for Monday at 2 and send it to Doug."],
    ["Draft the showing request", "Write it for Monday. Email Doug once it is ready."],
    ["Pull the tax record", "Then send Camille the result."],
    ["Pull the HOA budget", "Contact the management company if it is not online."],
    ["Find the dues", "Confirm them with her."],
    ["Remind the lender about the letter", ""],
  ]) assert.ok(contacts(task(title, description), PEOPLE), `${title}. ${description}`);
});

test("work that prepares, looks up or writes for her to send is left alone", () => {
  for (const [title, description] of [
    ["Draft the showing request for 2207 Alder Ct", "Write an email to Doug Renfro asking for a showing. Ask him why the last sale fell through. Camille wants to see it at 2 PM."],
    ["Draft the text to Beth about the new letter", "Ask for a letter for $610,000, so I can send it to Beth."],
    ["Pull three comparable sales near 90 Birchwood Ave", "Find sales from the last six months and send them to me."],
    ["Prepare a call sheet for the listing agent", "List the questions I should ask Doug."],
    ["Find out whether the HOA allows a fence", "Read the rules on its website."],
    ["Get the tax record from the county", "Call the county if it is not online."],
    ["Find three home inspectors", "List their fees, so Marian can pick and send them to Camille."],
    ["Find the listing", "Confirm that it is listed with Doug Renfro."],
    ["Compare the dues of both condos", "Confirm which dues cover heat."],
  ]) assert.equal(contacts(task(title, description), PEOPLE), null, `${title}. ${description}`);
});

test("amounts, days and names are read out of a text", () => {
  assert.deepEqual(amountsIn("between $685,000 and $700K, or $1.15 million, not 415"), [685000, 700000, 1150000]);
  assert.deepEqual(daysIn("by Thursday, December 17 or January 2").map((d) => [d.weekday, d.day]), [["Thursday", "12-17"], [null, "01-02"]]);
  assert.deepEqual(strangers("Marian will ask Doug and Vincent. Nobody knows.", "Marian, Doug"), ["Vincent"]);
});

const one = CASES[0];
const words = "Owen: The basement smelled damp to me\nOwen: Our limit is $685,000. Does the HOA allow a fence?\nMarian: I'll check the disclosure by Thursday\nOwen: Leah and I love 418 Larkspur Ln";
const given = givenTo(one, words, []);
const note = (over: Partial<Note>): Note => ({ id: "n", section: "needs", tag: "Must have", subject: null, statement: "Three bedrooms.", confidence: 0.9, changed_from: null, supersedes_id: null, follow_up_date: null, evidence: [{ speaker: "Owen", quote: "Our limit is $685,000. Does the HOA allow a fence?" }], suggested_task: null, ...over });
const good = (): Read => ({
  summary: "Owen and Leah Pratt want 418 Larkspur Ln, up to $685,000.", settles: [], speakers: {}, deal: "buyer", earlier: [],
  tickets: [{ ...task("Read the disclosure for 418 Larkspur Ln", "Say what it tells about water."), status: "received", origin_fact_id: "p" }],
  notes: [
    note({ id: "p", section: "next_steps", tag: "User", subject: "Marian", statement: "Marian will say what the disclosure tells about water by Thursday, December 17.", follow_up_date: "2026-12-17", confidence: 0.95, evidence: [{ speaker: "Marian", quote: "I'll check the disclosure by Thursday" }], suggested_task: task("Read the disclosure for 418 Larkspur Ln", "Say what it tells about water.") }),
    note({ section: "budget", tag: "Budget", statement: "Their limit is $685,000." }),
    note({ section: "questions", tag: null, statement: "Does the HOA allow a fence?" }),
    note({ section: "risks", tag: null, statement: "The basement smelled damp to Owen." }),
    note({ section: "people", tag: "Decision maker", subject: "Owen", statement: "Owen: one of the two buyers." }),
    note({ section: "people", tag: "Decision maker", subject: "Leah", statement: "Leah: buys with Owen." }),
  ],
});

test("a good read passes, and every break of a rule is named", () => {
  assert.deepEqual(checkRead(one, words, good(), given), []);
  const broken = (change: (r: Read) => void, says: RegExp) => {
    const r = good();
    change(r);
    const lines = checkRead(one, words, r, given);
    assert.ok(lines.some((l) => says.test(l)), `${says} is not in ${JSON.stringify(lines)}`);
  };
  broken((r) => { r.notes[1].evidence = [{ speaker: "Owen", quote: "We can pay more" }]; }, /quote is not in the conversation/);
  broken((r) => { r.notes[1].statement = "Their limit is $695,000."; }, /\$695,000, an amount nobody said/);
  broken((r) => { r.notes[1].statement = "They have money."; r.summary = "Owen wants a house."; }, /\$685,000 was said and is in no note/);
  broken((r) => { r.notes[0].statement = "Marian will read the disclosure by Friday, December 18."; }, /December 18, a day nobody said/);
  broken((r) => { r.notes[0].statement = "Marian will read the disclosure by Friday, December 17."; }, /is not a Friday/);
  broken((r) => { r.notes[0].statement = "Marian will read the disclosure by Thursday."; }, /without its date/);
  broken((r) => { r.notes[0].statement = "Marian will read the disclosure tomorrow."; }, /says "tomorrow"/);
  broken((r) => { r.notes[0].follow_up_date = null; }, /has the day none/);
  broken((r) => { r.notes[0].tag = "Other"; }, /her promise is no next step of hers/);
  broken((r) => { r.notes[0].suggested_task = null; }, /no suggested work/);
  broken((r) => { r.notes[0].evidence = [{ speaker: "Owen", quote: "The basement smelled damp to me" }]; }, /cites no line of hers/);
  broken((r) => { r.notes[2].section = "needs"; r.notes[2].tag = "Must have"; }, /what stayed open is under no question/);
  broken((r) => { r.notes[4].subject = "Vincent Moss"; }, /invents a person/);
  broken((r) => { r.summary = "Owen and his cousin Vincent want a house."; }, /the summary names Vincent/);
  broken((r) => { r.summary = "In this conversation Owen says he wants a house."; }, /rule 17/);
  broken((r) => { r.notes[3].statement = "The agent did not see the damp basement."; }, /instead of her name/);
  broken((r) => { r.tickets = []; }, /no ticket opened/);
});

test("a title with a day or an amount, and a task that names the assistant, are found", () => {
  const says = (title: string, description = "") => checkWork(task(title, description), one, given).join("\n");
  assert.equal(says("Read the disclosure for 418 Larkspur Ln", "Say what it tells about water."), "");
  assert.match(says("Read the disclosure by Thursday"), /a day or a time/);
  assert.match(says("Find homes up to $685,000"), /an amount/);
  assert.match(says("Update the shortlist"), /earlier work/);
  assert.match(says("Read the disclosure", "Patrick reads it."), /names the assistant/);
  assert.match(says("Email Owen the disclosure"), /contact somebody/);
});

test("a draft is signed by her, in her voice, and holds only what is known", () => {
  const says = (body: string, gaps: string[] = [], title = "Draft the email to Owen", category = "Follow-up draft") => checkDraft({ title, description: "", category, body, gaps }, given).join("\n");
  assert.equal(says("Hi Owen,\n\nThe disclosure is attached.\n\nMarian"), "");
  assert.match(says("Hi Owen,\n\nThe disclosure is attached.\n\nYour agent"), /the last line is not her name/);
  assert.match(says("Hi Owen,\n\nMarian will send the disclosure.\n\nMarian"), /not as her/);
  assert.match(says("Hi Owen,\n\nIt costs $710,000.\n\nMarian"), /\$710,000/);
  assert.match(says("Hi Owen,\n\nSee you on December 30.\n\nMarian"), /a day nobody said/);
  assert.match(says("Hi Owen,\n\nSee you at [ADD: time].\n\nMarian"), /nothing is listed as missing/);
  assert.match(says("Hi Owen,\n\nMy colleague Vincent says hello.\n\nMarian"), /names Vincent/);
  assert.match(says("Hi Owen,\n\nThe disclosure is attached.\n\nMarian", ["Confirm the time with Owen."]), /a gap tells the assistant/);
  assert.match(says("Hi Owen\nIt is ready\nCall me\nAny time\nThanks\nMarian", [], "Draft the text to Owen"), /a text message has 6 lines/);
  assert.match(says("Water in the basement\n\nNone reported.\n\nMarian", [], "Read the disclosure", "Research"), /research carries a signature/);
  assert.match(says("Water in the basement\n\nSearch the disclosure for each topic and copy the wording.", [], "Read the disclosure", "Research"), /tells the assistant how to do the work/);
  assert.match(says("Price: $685,000 [CONFIRM price]", [], "Read the disclosure", "Research"), /not written as \[ADD/);
});

test("a note after a watch keeps to what was found", () => {
  const says = (message: string) => checkFollowUp(message, "Owen and Leah Pratt", "Freddie Mac put the rate at 6.10% on December 24.", given).join("\n");
  assert.equal(says("Hi Owen and Leah,\n\nThe rate was 6.10% on December 24. Want me to run the numbers for $685,000?\n\nMarian"), "");
  assert.match(says("Hi Owen,\n\nThe rate is 6.10%. I will send the disclosure by Thursday, December 17."), /no day of what was found/);
  assert.match(says("Hi Owen,\n\nThe rate is 5.90%."), /5\.90%, which was not found/);
  // A found figure with fewer places is that figure, when the note says so.
  const rounds = (words: string) => checkFollowUp(`Hi Owen,\n\nThe rate was 7.21% on December 24. Want me to run the numbers ${words}?`, "Owen and Leah Pratt", "Freddie Mac put the rate at 7.21% on December 24.", given).join("\n");
  for (const fine of ["at around 7.2%", "at about 7%"]) assert.equal(rounds(fine), "", fine);
  for (const wrong of ["at 7.2%", "at around 7.3%", "at about 7.25%", "at around 6%"]) assert.match(rounds(wrong), /which was not found/, wrong);
  assert.match(says("Hi Owen,\n\nThe rate is 6.10% and will rise soon.\n\n[Your Name]"), /a promise about the market/);
});

test("a last name nobody said, her name twice, and what she promised to find out", () => {
  const mail = CASES.find((c) => c.file === "04-email-thread")!;
  const said = "Priscilla Okafor: My sister Adaeze will let him in. My husband Emeka asks: is the washer expected to stay?";
  const from = givenTo(mail, said, []);
  assert.equal(guessedName("Adaeze Okafor, the seller's sister, will let him in.", from), "Adaeze Okafor");
  assert.equal(guessedName("Priscilla Okafor and her sister Adaeze", from), null);
  assert.match(checkDraft({ title: "Draft the email to Owen", description: "", category: "Follow-up draft", body: "Hi Owen,\n\nIt is attached.\n\nMarian\n\nMarian", gaps: [] }, given).join("\n"), /stands twice/);
  const washer = (over: Partial<Note>) => checkRead(mail, said, { ...good(), notes: [note({ section: "next_steps", tag: "User", subject: "Marian", statement: "Marian will come back to Priscilla about whether the washer stays.", suggested_task: task("Check whether the washer stays"), ...over })] }, from).some((l) => /under no question/.test(l));
  assert.equal(washer({}), false);
  assert.equal(washer({ suggested_task: null }), true);
  assert.equal(washer({ tag: "Client" }), true);
});

test("what a careful reader accepts is no failure", () => {
  const sheet = (title: string) => checkDraft({ title, description: "", category: "Document prep", body: "Call with Owen\n\nReference: the disclosure.", gaps: [] }, given).filter((l) => /last line/.test(l)).length;
  assert.deepEqual([sheet("Prepare a call sheet for the follow-up call with Owen"), sheet("Draft the follow-up to Owen")], [0, 1]);
  assert.ok(!strangers("Net Proceeds Estimate", "").includes("Estimate"));
  assert.deepEqual(strangers("Read the CC&Rs and the notes of Vincent.", ""), ["Vincent"]);
  assert.equal(nobodySaid("tax amounts for past years", "I need the tax history on Bramble Court"), null);
  assert.equal(nobodySaid("tax amounts for past years", "I need the tax on Bramble Court"), "past years");
  // A missing tag is a remark. A wrong one is a break.
  const loved = note({ section: "properties", tag: null, statement: "Leah loved the kitchen." });
  assert.deepEqual(remarks([loved, note({}), note({ section: "risks", tag: null })]), ['properties: the tag is missing: "Leah loved the kitchen."']);
  const tagged = (tag: string | null) => checkRead(one, words, { ...good(), notes: [...good().notes, { ...loved, tag }] }, given).filter((l) => /\btag\b/.test(l)).length;
  assert.deepEqual([tagged(null), tagged("Liked"), tagged("Lovely")], [0, 0, 1]);
  assert.deepEqual(daysIn("before March first, or Monday morning, January 4").map((d) => [d.weekday, d.day]), [[null, "03-01"], ["Monday", "01-04"]]);
  assert.equal(contacts(task("", "Confirm the $400,000 purchase limit from the buyer's stated budget, since it is unverified."), PEOPLE), null);
  assert.ok(contacts(task("", "Confirm the $400,000 purchase limit with the buyer."), PEOPLE));
  assert.equal(contacts(task("", "Confirm that the Thursday, December 17 at 10 AM shoot time is the one you agreed with the photographer (unverified)."), PEOPLE), null);
  assert.equal(contacts(task("Build a comparison of the condos", "Deliver it as a table ready to send to Camille."), PEOPLE), null);
  assert.ok(contacts(task("Build a comparison of the condos", "Send it as a table to Camille."), PEOPLE));
  // She sends it herself. Without her name in front it is an order.
  assert.equal(contacts(task("Draft the purchase offer", "Prepare the offer in the form Marian can review and send to Camille."), PEOPLE), null);
  assert.equal(contacts(task("Draft the checklist", "List the closing dates. Marian will review and send it to Camille."), PEOPLE), null);
  assert.ok(contacts(task("Draft the checklist", "Marian will review it. Then send it to Camille."), PEOPLE));
});

test("a house nobody described, a limit nobody set and words about the model's own reading are found", () => {
  const said = "Harlan: The upstairs bath leaks. No stairs please\nMarian: Three bedrooms, right?";
  for (const text of ["a two-car garage", "a single-family home", "sales in the last six months"]) assert.ok(nobodySaid(text, said), text);
  for (const text of ["three bedrooms", "a one-story home", "2 baths", "[ADD: sales in the last six months]", "[ADD: confirm single-family only, or list other types]"]) assert.equal(nobodySaid(text, said), null, text);
  for (const text of ["The day is not in the facts.", "It comes from unverified notes.", "so the agent can send it", "the agent's notes"]) assert.match(text, WORKING);
  for (const text of ["The listing agent can send it.", "Look at the notes on each sale.", "In fact it is sold."]) assert.doesNotMatch(text, WORKING);
  const draft = { title: "Read the disclosure", description: "", category: "Research" };
  assert.match(checkDraft({ ...draft, body: "Water in a two-car garage", gaps: ["Whether it leaks. Only Owen can answer this."] }, given).join("\n"), /nobody said that[\s\S]*only somebody outside/);
  // She may be asked. Somebody outside may not.
  assert.doesNotMatch(checkDraft({ ...draft, body: "Homes for Owen", gaps: ["Marian needs to confirm which areas to search."] }, given).join("\n"), /rule 8/);
  assert.match(checkDraft({ ...draft, body: "Homes for Owen", gaps: ["Owen needs to confirm which areas to search."] }, given).join("\n"), /rule 8/);
  assert.match(checkDraft({ ...draft, body: "Prepared by [ADD: brokerage name]", gaps: ["The name."] }, given).join("\n"), /rule 16/);
});

test("a ticket for an appointment is found", () => {
  const seen = { ...one, promises: [], appointments: [/Larkspur/] };
  const meet = note({ id: "m", section: "next_steps", tag: "User", subject: "Marian", statement: "Marian will meet Owen at 418 Larkspur Ln on Thursday, December 17.", follow_up_date: "2026-12-17", evidence: [{ speaker: "Marian", quote: "I'll check the disclosure by Thursday" }] });
  const says = (origin: string) => checkRead(seen, words, { ...good(), notes: [meet], tickets: [{ ...task("Prepare the showing"), status: "received", origin_fact_id: origin }] }, given).filter((l) => /appointment/.test(l));
  assert.deepEqual([says("m").length, says("x").length], [1, 0]);
});
