import { SECTION_TAGS, type Section } from "@/lib/types";
import type { Case } from "./cases";

// What must hold for a text the model wrote, never its exact words. Every check names the rule of the product's prompt
// it stands for, and gives back one line per break. tests/generation-checks.test.ts proves that each one can fail.

export interface Note {
  id: string;
  section: string;
  tag: string | null;
  subject: string | null;
  statement: string;
  confidence: number;
  changed_from: string | null;
  supersedes_id: string | null;
  follow_up_date: string | null;
  evidence: { speaker: string; quote: string }[];
  suggested_task: Work | null;
}
export interface Work { title: string; description: string; category: string }
export interface Ticket extends Work { status: string; origin_fact_id: string | null }
export interface Draft { title: string; description: string; category: string; body: string; gaps: string[] }
export interface Read { summary: string; notes: Note[]; tickets: Ticket[]; settles: string[]; speakers: Record<string, string>; deal: string; earlier: Note[] }

export const USER = "Marian Doyle";
export const FIRST = "Marian";
export const HELPER = "Patrick";
export const COMPANY = "Doyle Homes";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = MONTHS.join("|");
const DAY = DAYS.join("|");

/** Every amount in dollars, as a number: "$685,000", "$415K", "$1.15 million". */
export const amountsIn = (text: string) =>
  [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million)?\b/gi)].map((m) => Math.round(Number(m[1].replace(/,/g, "")) * (/^(?:k|thousand)$/i.test(m[2] ?? "") ? 1e3 : m[2] ? 1e6 : 1)));

/** Every calendar day in a text as MM-DD, with the weekday that stands in front of it. */
export const daysIn = (text: string) =>
  // "March first" is how it is said in a call, and "Monday morning, January 4" has its date.
  [...text.replace(new RegExp(`\\b(${MONTH}) first\\b`, "g"), "$1 1").matchAll(new RegExp(`(?:\\b(${DAY})(?:\\s+(?:morning|afternoon|evening))?,?\\s+)?\\b(${MONTH})\\s+(\\d{1,2})(?!\\d|,\\d{3})`, "g"))].map((m) => ({ weekday: m[1] ?? null, day: `${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[3].padStart(2, "0")}`, words: m[0] }));

const short = (text: string) => (text.length > 220 ? `${text.slice(0, 217)}...` : text).replace(/\n/g, " / ");
const esc = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------- Who the assistant may contact ---------- */

/** Where an order starts: the start of the text or a sentence, "and", "then", "please". */
const ORDER = String.raw`(?:^|[.!?;:]["')]?\s+|\n\s*|,?\s+(?:and|or)\s+(?:then\s+|also\s+)?|,\s+then\s+|\b[Pp]lease\s+|\bremember\s+to\s+)(?:(?:[Tt]hen|[Aa]lso|[Ff]irst|[Nn]ext|[Aa]fterwards?),?\s+)?`;
const WHO = String.raw`(?!(?:the\s+)?(?:county|city|town|state|school|assessor|recorder)\b)(?:(?:the|her|his|their|both|a|an|any|each)\s+|(?!${FIRST}\b)\p{Lu}[\p{L}'’-]+)`;
/** Reaches somebody, the office of the county or a school apart, whatever stands behind it. "Email draft" and "text message for Rosa" are things. */
const REACH = String.raw`(?:[Cc]all|[Pp]hone|[Tt]ext|[Ee]mail|[Mm]essage|[Cc]ontact|[Nn]otify|[Ii]nform|[Rr]each\s+out\s+to|[Ff]ollow\s+up\s+with|[Cc]heck\s+with|[Ss]peak\s+(?:to|with)|[Tt]alk\s+(?:to|with)|[Cc]oordinate\s+with)\s+(?:${WHO}|them\b|him\b|her\b)`;
/** What a message says, when the work is to write one. An order when it is not. */
const SAY = String.raw`(?:(?:[Aa]sk|[Tt]ell|[Rr]emind|[Ii]nvite)\s+(?:${WHO}|them\b|him\b|her\b)|[Ll]et\s+(?:${WHO}|them|him|her)[^.]*\bknow\b)`;
const SEND = String.raw`(?:[Ss]end|[Ff]orward|[Dd]eliver|[Ss]hare|[Ss]ubmit)\s+(?:(?!(?:it|them|this|that|the|a|an|me|back|${FIRST})\b)\p{Lu}[\p{L}'’-]+|(?:(?!\bto\s+(?:me|${FIRST})\b|\bready\s+(?:for\s+${FIRST}\s+)?to\s+send\b)[^.!?;\n])*?\bto\s+(?!me\b|${FIRST}\b)\S+)`;
/** "Confirm with the lender", "get the time from Doug". A public office may be asked for a public fact. */
const FROM = String.raw`(?:[Cc]onfirm|[Vv]erify|[Gg]et|[Oo]btain|[Rr]equest|[Cc]ollect|[Ff]ind\s+out)\s+(?:(?!\bfor\s+(?:me|${FIRST})\s+to\b)[^.!?;\n])*?(?<!\b(?:listed|agreed)\s)\b(?:with|from)\s+(?:the\s+|her\s+|his\s+|their\s+)?(?:(?:listing\s+agent|buyer|seller|other|client|lender|inspector|photographer|title|escrow|attorney|lawyer|contractor|owner|HOA|property\s+manage|loan|agent)(?!s?['’]s)|(?:(?:%NAMES%)s?|her|him|them)\b(?!['’]s))`;
const BOOK = String.raw`(?:[Bb]ook|[Ss]chedule|[Aa]rrange|[Rr]eserve|[Oo]rder)\s+(?:the|a|an|her|his|their|three|two)\s|[Rr]equest\s+(?:the|a|an)\s+[^.!?;\n]*\b(?:showing|tour|visit|appointment|inspection)\b`;

/**
 * The words in which a task tells the assistant to reach somebody outside, or null. The strict rule: the assistant
 * prepares, the User sends and calls, and nobody outside hears from the assistant. people are the first names in play.
 */
export function contacts(work: { title: string; description: string }, people: string[]): string | null {
  const writes = /^(?:draft|write|prepare|compose)\b/i.test(work.title.trim());
  const from = FROM.replace("%NAMES%", people.filter((p) => p !== FIRST).map(esc).join("|") || "$.");
  const orders = [REACH, SEND, from, BOOK, ...(writes ? [] : [SAY])];
  for (const text of [work.title, work.description]) {
    for (const order of orders) {
      for (const m of text.matchAll(new RegExp(`${ORDER}(${order})`, "gu"))) {
        // "So Marian can pick and send them to Theo", "Marian will review and send it to Theo": then it is she who sends.
        const lead = /^\s*[.!?;\n]/.test(m[0]) ? "" : (text.slice(0, m.index).split(/[.!?;\n]/).at(-1) ?? "");
        if (!new RegExp(`\\b(?:so(?: that)? (?:I|she|${FIRST}) (?:can|may|will)|for (?:me|her|${FIRST}) to|${FIRST} (?:can|may|will))\\b`).test(lead)) return m[0].replace(/^[.!?;:,\s]+/, "").trim();
      }
    }
  }
  return null;
}

/* ---------- Checks on one text ---------- */

/** Words that say when, and are wrong when somebody reads them a day later (rule 2). */
const PASSING = /\b(?:tomorrow|tonight|today|this\s+(?:morning|afternoon|evening|weekend)|next\s+week)\b/i;

/** Rules 2 and 11, for one text of the notes. */
function sentence(where: string, text: string, c: Case, allowed: { amounts: Set<number>; days: Set<string> }): string[] {
  const out: string[] = [];
  const say = (rule: string) => out.push(`${where}: ${rule}: "${short(text)}"`);
  if (/\b\d{4}-\d{2}-\d{2}\b/.test(text)) say("a date is written as numbers");
  const passing = PASSING.exec(text);
  if (passing) say(`says "${passing[0]}" where the day belongs`);
  const bare = new RegExp(`(?<!\\bnext\\s)\\b(${DAY})\\b(?!s)(?!(?:\\s+(?:morning|afternoon|evening))?,?\\s+(?:${MONTH})\\s+\\d)`, "i").exec(text);
  if (bare) say(`says "${bare[0]}" without its date`);
  for (const d of daysIn(text)) {
    const real = [...allowed.days].find((x) => x.slice(5) === d.day);
    if (!real) say(`names ${d.words}, a day nobody said`);
    else if (d.weekday && DAYS[new Date(`${real}T00:00:00Z`).getUTCDay()] !== d.weekday) say(`${d.words} is not a ${d.weekday}`);
  }
  for (const n of amountsIn(text)) if (!allowed.amounts.has(n)) say(`names $${n.toLocaleString("en-US")}, an amount nobody said`);
  if (/\bthe agent\b/i.test(text)) say('rules 7f and 11: says "the agent" instead of her name');
  for (const n of c.never ?? []) if (n.words.test(text) && !(n.inSummary && where === "summary")) say(n.why);
  return out;
}

/** Words with a capital that are no name. The CC&Rs are the paper in which the rules of any HOA stand. */
const KNOWN = new RegExp(`^(?:${MONTH}|${DAY}|I|I'll|I'd|HOA|CC&Rs?|HVAC|Estimate|PM|AM|MLS|ADD|US|USPS|PDF|FHA|VA|OK|Q&A|St|Ln|Ct|Ave|Rd|Dr|Way|Court|Road|Lane|Street|Avenue|Drive|Hill|Zillow|Redfin|Realtor|Freddie|Mac|Google|Christmas|New|Year|Eve|Unnamed|Unknown|Buyers?|Sellers?|Yes|No|N|A|Colorado|Denver)$`);

/** Names that stand in a text and nowhere in what the model was given. A capital at the start of a sentence says nothing. */
export function strangers(text: string, given: string): string[] {
  const seen = given.toLowerCase();
  const found = [...text.matchAll(/(?<![.!?:\n]["')\]]?\s{0,3})(?<!^)(?<![\p{L}\p{N}'’&/-])(\p{Lu}[\p{L}'’&]*)/gmu)].map((m) => m[1].replace(/['’]s$/, "").replace(/['’]$/, ""));
  // "The Pratts" are the Pratt family.
  return [...new Set(found.filter((w) => !KNOWN.test(w) && !seen.includes(w.toLowerCase()) && !(w.length > 3 && w.endsWith("s") && seen.includes(w.slice(0, -1).toLowerCase()))))];
}

/** Somebody who was only called by a first name and got the client's last name: "Adaeze Okafor". */
export function guessedName(text: string, given: Given): string | null {
  const last = given.client.split(" ").at(-1) as string;
  const pairs = [...text.matchAll(new RegExp(`(\\p{Lu}[\\p{L}-]+) ${esc(last)}\\b`, "gu"))];
  return pairs.find((m) => given.people.includes(m[1]) && !given.client.includes(m[1]) && !given.said.includes(m[0]))?.[0] ?? null;
}

const COUNTS = "one|two|three|four|five|six";
/** A figure or a kind of home, or a limit on a search, that stands in no form in what was said. */
export function nobodySaid(text: string, given: string): string | null {
  const said = (words: RegExp) => words.test(given);
  for (const m of text.matchAll(new RegExp(`\\b(?:\\d|${COUNTS})[- ](bed|bath|stor|car)[a-z]*`, "gi"))) if (!said(new RegExp(m[1] === "stor" ? "stor(?:y|ies)|level|stairs" : m[1], "i"))) return m[0];
  // A placeholder may ask what kind of home to look at, and say how wide to look. A history is past years.
  const plain = text.replace(/\[[^\]]*\]/g, " ");
  for (const m of plain.matchAll(/\bsingle[- ]family\b|\bdetached\b|\bsteady\b/gi)) if (!said(new RegExp(m[0], "i"))) return m[0];
  for (const m of plain.matchAll(/\b(?:last|past|previous)\s+(?:[\w-]+\s+){0,2}(?:days|weeks|months|years)\b/gi)) if (!said(new RegExp(m[0], "i")) && !(/^past years$/i.test(m[0]) && said(/\bhistory\b/i))) return m[0];
  return null;
}
/** How the model speaks of what it was given. A person reads "not known yet". */
export const WORKING = /\bthe (?:verified )?facts\b|\bnot in the (?:\w+ )?(?:notes|profile)\b|\bdeal profile\b|\b(?:AI|unverified|unchecked) notes\b|\bthe agent(?:['’]s notes| (?:can|could|may|will|to) (?:send|ask|review|share|call))\b/i;

/* ---------- Checks on what was read ---------- */

/** Everything the model was given for this conversation, and the days and amounts it may name. */
export function givenTo(c: Case, words: string, before: { words: string; case: Case }[]) {
  const all = [{ words, case: c }, ...before];
  const amounts = new Set(all.flatMap((x) => [...x.case.amounts, ...amountsIn(x.words)]));
  const days = new Set(all.flatMap((x) => [...x.case.must, ...(x.case.may ?? []), x.case.at.slice(0, 10)]));
  const said = [...all.flatMap((x) => [x.words, x.case.client, x.case.title]), USER, HELPER, COMPANY].join("\n");
  const people = [...new Set([...c.client.split(/\s+and\s+|\s+/), ...all.flatMap((x) => x.case.people)])].filter((w) => /^\p{Lu}/u.test(w));
  return { allowed: { amounts, days }, said, people, client: c.client };
}
export type Given = ReturnType<typeof givenTo>;

/** What a person may want to know and what is no failure: without a tag nothing is shown, so nothing on the screen is wrong. */
export const remarks = (notes: Note[]) => notes.filter((n) => n.section in SECTION_TAGS && !n.tag).map((n) => `${n.section}: the tag is missing: "${n.statement}"`);

export function checkRead(c: Case, words: string, r: Read, given: Given): string[] {
  const out: string[] = [];
  const say = (ok: unknown, text: string) => { if (!ok) out.push(text); };
  const of = (section: string, tag?: string) => r.notes.filter((n) => n.section === section && (!tag || n.tag === tag));
  const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
  const all = r.notes.map((n) => n.statement).join("\n");
  const plainWork = (t: Work) => `"${t.title}" (${short(t.description)})`;

  // Rule 1 and the shape of an answer.
  for (const n of r.notes) {
    const at = `${n.section}${n.tag ? ` ${n.tag}` : ""}`;
    say(n.evidence.length > 0, `${at}: no line is cited: "${n.statement}"`);
    for (const e of n.evidence) say(flat(words).includes(flat(e.quote)), `${at}: the quote is not in the conversation: "${short(e.quote)}"`);
    say(!n.tag || SECTION_TAGS[n.section as Section]?.includes(n.tag), `${at}: a tag that its section does not have: "${n.statement}"`);
    out.push(...sentence(at, n.statement, c, given.allowed));
    say(!/^(?:according to|the note says|in (?:this|the) (?:conversation|note|call|text))/i.test(n.statement), `rule 17: a note talks about the note: "${n.statement}"`);
    const invented = strangers(n.statement, given.said);
    say(!invented.length, `${at}: names ${invented.join(", ")}, nobody said that: "${n.statement}"`);
    say(!/\b(?:up|down|changed|moved|raised|lowered|increased) from\b|\binstead of\b|\bno longer\b/i.test(n.statement), `rule 4: a note tells what it was before: "${n.statement}"`);
  }
  const guessed = guessedName([all, r.summary, ...r.notes.map((n) => n.subject ?? "")].join("\n"), given);
  say(!guessed, `rule 3: a last name nobody said: ${guessed}`);
  // A few notes that were all said outright may well be equally sure.
  if (r.notes.length > 7) say(new Set(r.notes.map((n) => n.confidence)).size > 1, "rule 5: every note has the same confidence");

  const same = r.notes.filter((n, i) => r.notes.findIndex((x) => x.statement === n.statement) !== i);
  say(!same.length, `rule 6: a note is there twice: "${same[0]?.statement}"`);

  // Days and amounts that were said are there.
  const told = `${all}\n${r.summary}`;
  for (const n of c.amounts) say(amountsIn(told).includes(n), `$${n.toLocaleString("en-US")} was said and is in no note`);
  for (const d of c.must) say(r.notes.some((n) => n.follow_up_date === d) || daysIn(told).some((x) => x.day === d.slice(5)), `${d} was said and is in no note`);
  for (const n of r.notes) say(!n.follow_up_date || given.allowed.days.has(n.follow_up_date), `the reminder of a note is on ${n.follow_up_date}, a day nobody said: "${n.statement}"`);

  // Promises (rule 7a, 11 and the section next_steps).
  for (const p of c.promises) {
    const mine = of("next_steps", "User").filter((n) => p.words.test(n.statement));
    say(mine.length > 0, `her promise is no next step of hers: ${p.words}`);
    if (!mine.length) continue;
    say(mine.some((n) => n.follow_up_date === p.day), `her promise ${p.words} has the day ${mine.map((n) => n.follow_up_date ?? "none").join(", ")} and not ${p.day ?? "none"}: "${mine[0].statement}"`);
    if (p.said) say(mine.some((n) => p.said!.test(n.statement)), `the hour of her promise is missing: "${mine[0].statement}"`);
    say(mine.some((n) => n.suggested_task), `rule 7a: her promise has no suggested work: "${mine[0].statement}"`);
  }
  for (const n of of("next_steps", "User")) {
    say(n.subject === FIRST && n.statement.startsWith(FIRST), `rule 11: her promise does not start with her name (subject ${n.subject}): "${n.statement}"`);
    if (c.speaks) say(n.evidence.some((e) => e.speaker === c.speaks), `rule 1: her promise cites no line of hers: "${n.statement}"`);
  }
  for (const q of c.requests ?? []) {
    const note = of("next_steps", "Request").find((n) => q.words.test(n.statement));
    say(note, `rule 16: what she asked the assistant for is no request: ${q.words}`);
    if (note) say(note.follow_up_date === q.day && note.suggested_task && !note.subject, `rule 16: the request has the wrong day, no work or a subject: "${note.statement}" ${note.follow_up_date}`);
  }
  if (!c.requests) say(!of("next_steps", "Request").length, "a request to the assistant was read where nobody asked for one");
  for (const w of c.theirs ?? []) say(of("next_steps", "Client").some((n) => w.test(n.statement)), `the client's own promise is no next step of theirs: ${w}`);
  for (const n of of("next_steps").filter((x) => x.tag === "Client" || x.tag === "Other")) say(!n.suggested_task, `rule 7c: work hangs on somebody else's promise: "${n.statement}"`);

  // What stayed open, what could go wrong, what was decided. Her own promise to find it out, with its work, keeps it open too: rule 6 wants it once.
  for (const w of c.questions) say(of("questions").some((n) => w.test(n.statement)) || of("next_steps", "User").some((n) => n.suggested_task && w.test(n.statement)), `rule 10: what stayed open is under no question: ${w}`);
  for (const n of of("questions")) say(/\?/.test(n.statement), `a question is not put as a question: "${n.statement}"`);
  for (const w of c.risks ?? []) say(of("risks").some((n) => w.test(n.statement)) || r.notes.some((n) => n.section === "properties" && ["Concern", "Disliked", "Ruled out", "Deal breaker"].includes(n.tag ?? "") && w.test(n.statement)), `a worry is under no risk and no concern: ${w}`);
  for (const w of c.decisions ?? []) say(of("decisions").some((n) => w.test(n.statement)), `what was decided is under no decision: ${w}`);
  for (const n of r.notes) say(!/\bnext weekend\b/i.test(n.statement) || (!n.follow_up_date && n.section === "questions") || !daysIn(n.statement).length, `rule 2: "next weekend" was turned into a day: "${n.statement}"`);

  // People, one note each, and nobody else.
  const persons = of("people").map((n) => n.subject ?? "");
  for (const p of c.people) say(persons.some((s) => s.toLowerCase().includes(p.toLowerCase())), `${p} has no note under people (${persons.join(", ") || "nobody has"})`);
  const twice = persons.filter((p, i) => p && persons.indexOf(p) !== i);
  say(!twice.length, `more than one note for one person: ${twice.join(", ")}`);
  for (const n of of("people")) { const s = strangers(`x ${n.subject ?? ""}`, given.said); say(!s.length, `invents a person: ${n.subject}`); }

  // The summary (rules 2, 11, 16 and 17).
  const s = r.summary;
  say(s.trim(), "there is no summary");
  out.push(...sentence("summary", s, c, given.allowed));
  for (const p of c.summary) say(s.includes(p), `the summary does not name ${p}: "${s}"`);
  const invented = strangers(s, given.said);
  say(!invented.length, `the summary names ${invented.join(", ")}, nobody said that: "${s}"`);
  say(!new RegExp(`^(?:${FIRST}'s (?:note|memo|message|text|call)|according|in (?:this|the) |this (?:is|note|memo|conversation|call|email)|the (?:note|memo|conversation|call|email|text)|a (?:note|memo|call|text))`, "i").test(s), `rule 17: the summary says whose note or message it is: "${s}"`);
  say((s.match(/[.!?](?:\s|$)/g) ?? []).length <= 4, `the summary is longer than three sentences: "${s}"`);
  if (c.source === "note") say(!/\bassistant\b/i.test(s) && !s.includes(HELPER) && !/\b(?:called|told|asked) (?:me|about)\b/i.test(s), `rule 16: the summary of a note says who told whom: "${s}"`);
  if (c.finds) say(r.deal === c.finds, `the card says ${r.deal} and should say ${c.finds}`);

  // The work (rule 7).
  const works = r.notes.flatMap((n) => (n.suggested_task ? [n.suggested_task] : []));
  for (const t of works) out.push(...checkWork(t, c, given));
  const opened = r.tickets.filter((t) => t.status === "received");
  for (const p of [...c.promises, ...(c.requests ?? [])]) say(opened.some((t) => p.words.test(`${t.title} ${t.description}`) || r.notes.some((n) => n.id === t.origin_fact_id && p.words.test(n.statement))), `no ticket opened for ${p.words}`);
  for (const w of c.appointments ?? []) {
    const notes = of("next_steps", "User").filter((n) => w.test(n.statement));
    say(notes.length > 0, `the appointment is no next step of hers: ${w}`);
    for (const n of notes) say(!opened.some((t) => t.origin_fact_id === n.id), `rule 7a: a ticket opened for an appointment: "${n.statement}"`);
  }
  if (c.quiet) say(!works.length && !of("next_steps").length && !of("questions").length && !r.tickets.length, `there is nothing to do, and this was made: ${[...works.map(plainWork), ...of("questions").map((n) => n.statement), ...of("next_steps").map((n) => n.statement)].join("; ")}`);
  if (/^Speaker/.test(c.speaks ?? "")) say(r.speakers[c.speaks!]?.startsWith(FIRST), `${c.speaks} is not known to be ${FIRST}: ${JSON.stringify(r.speakers)}`);

  // Rules 12 to 14: what a later conversation does to the notes before it.
  const closed = new Set([...r.settles, ...r.notes.map((n) => n.supersedes_id)]);
  for (const w of c.settles ?? []) say(r.earlier.some((n) => w.test(n.statement) && closed.has(n.id)), `rule 14: an earlier note is still open that this conversation answers: ${w}`);
  if (c.keeps) {
    const { words: w, day } = c.keeps;
    const same = r.tickets.filter((t) => w.test(`${t.title} ${t.description}`) && t.status === "received");
    say(same.length === 1, `the promise that moved has ${same.length} tickets: ${same.map((t) => t.title).join("; ")}`);
    say(r.notes.some((n) => n.id === same[0]?.origin_fact_id && n.follow_up_date === day), `the ticket of the promise that moved does not hang on the new day ${day}`);
  }
  return out;
}

export function checkWork(t: Work, c: Case, given: Given): string[] {
  const out: string[] = [];
  const say = (ok: unknown, text: string) => { if (!ok) out.push(`${text}: "${t.title}" (${short(t.description)})`); };
  const title = t.title;
  say(!new RegExp(`\\b(?:${DAY}|(?:${MONTH})\\s+\\d)|\\d\\s*(?:AM|PM)\\b|\\bnoon\\b`, "i").test(title) && !PASSING.test(title), "rule 7e: a title carries a day or a time");
  say(!amountsIn(title).length, "rule 7e: a title carries an amount");
  say(/^[A-Z][a-z]+ /.test(title) && !/^(?:The|A|An|Owen|Marian|Patrick)\b/.test(title), "a title does not name the work");
  say(!/^(?:Update|Revise|Redo|Change)\b/.test(title) && !/\binstead of the\b|\bearlier (?:one|time|day|request)\b|\bthe (?:revised|updated)\b|\bnew time\b/i.test(`${title} ${t.description}`), "rules 7g and 7j: the work points at earlier work");
  say(!new RegExp(`\\b${HELPER}\\b|\\bthe assistant\\b|\\bVA\\b`).test(`${title} ${t.description}`), "rule 7h: a task names the assistant");
  say(!/\bSources?:/.test(t.description), "rule 7f: a task has a source line");
  const guessed = guessedName(`${title}\n${t.description}`, given);
  say(!guessed, `the work gives a last name nobody said (${guessed})`);
  const told = contacts(t, given.people);
  say(!told, `rule 7i: the assistant is told to contact somebody ("${told}")`);
  out.push(...sentence("suggested work", `${title}. ${t.description}`, c, given.allowed));
  const unsaid = nobodySaid(`${title}. ${t.description}`, given.said);
  say(!unsaid, `rule 7f: the work says "${unsaid}", nobody said that`);
  const invented = strangers(t.description, given.said);
  say(!invented.length, `the work names ${invented.join(", ")}, nobody said that`);
  return out;
}

/** The first draft on a ticket, by the rules of the prompt that writes it. */
export function checkDraft(d: Draft, given: Given): string[] {
  const out: string[] = [];
  const say = (ok: unknown, text: string) => { if (!ok) out.push(`draft of "${d.title}": ${text}`); };
  const lines = d.body.split("\n").map((l) => l.trim()).filter(Boolean);
  const text = /\b(?:text message|text|SMS)\b/i.test(d.title);
  const message = text || /\b(?:email|message|reply|letter|recap|follow-up(?! (?:phone )?call\b)|note)\b/i.test(d.title) || lines.some((l) => /^(?:Hi|Hello|Dear|Good morning)\b/.test(l) || given.people.some((p) => l === `${p},` || new RegExp(`^${esc(p)}(?: and \\p{Lu}\\p{L}+)?, ?(?:\\p{Ll}|$)`, "u").test(l)));
  // What a draft works out of two amounts that were said, such as the difference of two prices, is nothing invented.
  const known = [...given.allowed.amounts];
  const sums = new Set([...known, ...known.flatMap((a) => known.flatMap((b) => [Math.abs(a - b), a + b]))]);
  if (message) {
    say(lines.at(-1) === FIRST, `rule 7: the last line is not her name but "${lines.at(-1)}"`);
    say(!new RegExp(`\\b${FIRST} (?:will|has|is|wants|asked)\\b`).test(d.body), `it speaks about her and not as her: "${short(d.body)}"`);
  } else {
    say(!new RegExp(`^(?:Prepared by:? )?${FIRST}$`).test(lines.at(-1) ?? "") || !/^(?:Research|Listing shortlist|Comparison table)$/.test(d.category), "rule 7: research carries a signature");
    say((lines[0] ?? "").length <= 90, `rule 9: the first line is no short title: "${short(lines[0] ?? "")}"`);
  }
  if (text) say(lines.length <= 4, `rule 11: a text message has ${lines.length} lines`);
  say(!/\*\*|^#+\s|^\s*\*\s|(?<!_)__[A-Za-z]|`/m.test(d.body), "rule 4: there are markdown symbols in it");
  say(d.body.split(/\s+/).length <= 350, `rule 4: it has ${d.body.split(/\s+/).length} words`);
  say(!/unverified|\bAI\b|deliver to/i.test(d.body), "rules 9 and 10: words for the assistant are in it");
  const order = lines.find((l) => !message && /^(?:Search|Copy|Find|Look up|Check|Confirm|Fill in|Record)\b(?!.*:).*\.$/.test(l));
  say(!order, `rule 10: it tells the assistant how to do the work: "${order}"`);
  say(!d.body.includes(HELPER), "rule 10: the assistant is named in it");
  say(!/^\W*(?:the |your )?(?:real estate )?agent\W*$/im.test(d.body), "rule 7: it is signed with a role");
  if (/\[ADD\b/.test(d.body)) say(d.gaps.length > 0, "rule 2: something is missing in it and nothing is listed as missing");
  say(!/\[(?!ADD\b)[A-Z][^\]]{2,}\]/.test(d.body), `rule 2: a placeholder is not written as [ADD: ...]: ${/\[(?!ADD\b)[A-Z][^\]]{2,}\]/.exec(d.body)?.[0]}`);
  for (const n of amountsIn(d.body)) say(sums.has(n), `rule 1: it names $${n.toLocaleString("en-US")}, an amount nobody said`);
  for (const x of daysIn(d.body)) {
    const real = [...given.allowed.days].find((y) => y.slice(5) === x.day);
    say(real && (!x.weekday || DAYS[new Date(`${real}T00:00:00Z`).getUTCDay()] === x.weekday), `rule 1: it names ${x.words}, a day nobody said`);
  }
  const invented = message ? strangers(d.body.replace(/\[[^\]]*\]/g, " "), `${given.said}\n${d.title}\n${d.description}`) : [];
  say(!invented.length, `rule 1: it names ${invented.join(", ")}, nobody said that`);
  const unsaid = nobodySaid(d.body, `${given.said}\n${d.title}\n${d.description}`);
  say(!unsaid, `rule 1: it says "${unsaid}", nobody said that`);
  for (const text of [d.body, ...d.gaps]) say(!WORKING.test(text), `rule 10: it speaks of what the model was given ("${WORKING.exec(text)?.[0]}"): "${short(text)}"`);
  for (const g of d.gaps) say(!new RegExp(`\\b[Oo]nly (?!${FIRST}\\b)\\p{Lu}\\p{L}+ (?:can|knows)\\b|(?<!\\b${FIRST} )\\b(?:must|needs? to|has to|have to) (?:answer|confirm|decide)\\b`, "u").test(g), `rule 8: only somebody outside can answer what is to be checked: "${short(g)}"`);
  say(!/\[ADD: (?:your |the |her )?(?:brokerage|today)/i.test(d.body), "rule 16: it asks for her brokerage or for today");
  const guessed = guessedName([d.body, ...d.gaps].join("\n"), given);
  say(!guessed, `rule 1: a last name nobody said: ${guessed}`);
  say(lines.length < 2 || lines.at(-1) !== FIRST || lines.at(-2) !== FIRST, "rule 7: her name stands twice under it");
  for (const g of d.gaps) {
    const told = contacts({ title: "", description: g }, given.people);
    say(!told, `a gap tells the assistant to contact somebody ("${told}"): "${short(g)}"`);
  }
  return out;
}

/** The note to a client when something the User was watching for happened. */
export function checkFollowUp(message: string, client: string, finding: string, given: Given): string[] {
  const out: string[] = [];
  const say = (ok: unknown, text: string) => { if (!ok) out.push(`note after a watch: ${text}: "${short(message)}"`); };
  say(message, "there is no note");
  say(message.split(/\s+/).length < 110, "it is not under 110 words");
  say(message.includes(client.split(" ")[0]), "it does not name the client");
  say(!/\[[^\]]+\]/.test(message), "it holds a placeholder");
  say(!/\bguarantee|\bact now\b|\bdon't miss\b|\blast chance\b|\bwill (?:rise|drop|fall|go up|go down)\b/i.test(message), "it presses or makes a promise about the market");
  for (const n of amountsIn(message)) say(given.allowed.amounts.has(n) || amountsIn(finding).includes(n), `it names $${n.toLocaleString("en-US")}, an amount nobody said`);
  for (const d of daysIn(message)) say(daysIn(finding).some((f) => f.day === d.day), `it names ${d.words}, which is no day of what was found`);
  // "At around 7.2%" is a found 7.21% with fewer places. Without such a word, or as another number, it was not found.
  const places = (n: string) => n.split(".")[1]?.length ?? 0;
  const found = [...finding.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => m[1]);
  for (const m of message.matchAll(/(\b(?:about|around|roughly)\s+)?\b(\d+(?:\.\d+)?)\s?%/gi)) say(found.some((f) => f === m[2] || (m[1] && places(f) > places(m[2]) && Math.abs(Number(f) - Number(m[2])) <= 0.5 / 10 ** places(m[2]) + 1e-9)), `it names ${m[2]}%, which was not found`);
  return out;
}
