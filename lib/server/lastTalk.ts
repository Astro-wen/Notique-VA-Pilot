import { staleIn } from "@/lib/client/summary";
import type { EventRow } from "@/lib/types";
import { inParts } from "./needed";
import { readOnNotes } from "./questions";
import { db } from "./supabase";

/** A note of a conversation, as far as it tells whether the summary still holds. */
export interface SummaryNote {
  section: string;
  statement: string;
  ai_statement: string | null;
  verdict: string;
  verified_at: string | null;
  resolved_at: string | null;
  /** What the User answered in their own words, and what was asked. */
  answer?: { text: string; question?: string | null; not_right?: string } | null;
  /** The VA is done with that answer: Mark resolved. */
  settled?: boolean;
}

/** An answer that begins with a plain yes. "Right now" and "Correct it to 640" are none. */
const YES = /^\W*(?:(?:yes|yep|yeah|that(?:['’]?s| is) (?:right|correct))(?!\p{L})|(?:right|correct)\s*(?:$|[^\p{L}\p{N}\s]))/iu;
/** What may stand behind a yes beside the note's own words and figures: another yes, please and thanks. */
const NO_MORE = /(?<!\p{L})(?:that(?:['’]?s| is) (?:right|correct)|yes|yep|yeah|right|correct|please|thanks|thank you)(?!\p{L})/giu;
/** A figure as it is written, with what belongs to it: "610K", "8th", "2:30 pm". */
const FIGURE = /\d[\d,.:/]*\s?(?:(?:million|thousand|mm|m|k|st|nd|rd|th)(?![a-z])|[ap]\.?m\b)?/g;
/** A question whether something changed. A yes to it says that the note is over, or cannot be told from one that does. */
const CHANGED = /\b(?:still|chang\w*|mov(?:e[ds]?|ing)|increas\w*|decreas\w*|rais(?:e[ds]?|ing)|drop(?:s|ped|ping)?|lower(?:s|ed|ing)?|reduc\w*|postpon\w*|push(?:es|ed|ing)?|delay\w*|reschedul\w*|extend\w*|renew\w*|cancel\w*|called off|withdr(?:ew|awn)|expired)\b/i;
/** What in a question makes its yes say something else than the note: "Do they want to spend less?" */
const TURN = /\b(?:but|however|though|although|except|unless|if|or|no|nope|not|never|nor|cannot|wrong|instead|rather|actually|only|just|maybe|less|lower|fewer|more|higher|bigger|smaller|under|below|over|above|up|down|around|about|almost|new|old|other|another|different|was|were|used|now|anymore|changed?|changes|moved?|moving|extend(?:ed)?|raised?|cancel\w*|earlier|later|sooner)\b|\p{L}+n['’]t\b|\b(?:do|does|did|is|are|was|were|has|have|had|ca|wo|would|should|could)nt\b|\?/giu;
const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const NTH = " first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ");
/** Every number, amount, day, month and time in a sentence, each as what it is worth. "$660,000", "660K" and "660 thousand" are the same, and so are "Feb" and "February", "three" and "3". */
function told(text: string): string[] {
  const words = text.toLowerCase();
  const digits = [...words.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(million|thousand|mm|m|k)?(?![a-z\d])|(\d+)(?=[a-z])/g)].map((m) => String(parseFloat((m[1] ?? m[3]).replace(/,/g, "")) * (!m[2] ? 1 : /^m/.test(m[2]) ? 1e6 : 1e3)));
  const named = [...words.matchAll(/\b(?:(mon|tue|wed|thu|fri|sat|sun)(?:s|nes|r|rs|ur)?(?:day)?s?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:t|uary|ruary|ch|il|e|y|ust|tember|ober|ember)?)\b/g)].map((m) => m[1] ?? m[2]);
  const spelled = [...words.matchAll(/\b[a-z]+\b/g)].flatMap(([w]) => (SMALL.includes(w) ? [String(SMALL.indexOf(w))] : NTH.includes(w) ? [String(NTH.indexOf(w))] : []));
  const others = words.match(/\b(?:thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|million|dozen|couple|half|once|twice|double|today|tonight|tomorrow|yesterday|week(?:end)?s?|months?|years?|spring|summer|fall|autumn|winter|noon|midnight|morning|afternoon|evening|percent)\b|%|(?<=\d\s?)[ap]\.?m\b/g) ?? [];
  return [...digits, ...named, ...spelled, ...others.map((w) => (w === "%" ? "percent" : w.replace(".", "")))];
}

/**
 * Whether an answer in words certainly leaves the note as it is: a yes with nothing behind it but the note's own words
 * and figures, to a question that names no other figure and does not ask whether something changed. Anything else waits for the VA.
 */
export function leavesIt(note: SummaryNote): boolean {
  if (!note.answer || note.answer.not_right || !YES.test(note.answer.text)) return false;
  const known = told(note.statement);
  // "660" is short for "$660,000".
  const holds = (x: string) => known.includes(x) || (/^\d{3}$/.test(x) && known.includes(`${x}000`)) || (/^\d{3}000$/.test(x) && known.includes(x.slice(0, 3)));
  // The question mark at its end is what makes it a question.
  const [text, question] = [note.answer.text.toLowerCase(), (note.answer.question ?? "").replace(/\?\s*$/, "")];
  if (text.includes("?") || CHANGED.test(question) || ![text, question].every((said) => told(said).every(holds))) return false;
  const turns = (said: string): string[] => said.toLowerCase().match(TURN) ?? [];
  if (!turns(question).every((w) => turns(note.statement).includes(w))) return false;
  const words = (said: string): string[] => said.toLowerCase().replace(/’/g, "'").match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  const own = words(note.statement);
  const more = words(text.replace(FIGURE, " ").replace(NO_MORE, " "));
  // "Yes, they want a pool" is no yes to a note that they do not want one.
  return more.every((w) => own.includes(w) || told(w).length > 0) && (more.length === 0 || own.filter((w) => /^(?:no|not|never|without|cannot)$|n't$/.test(w)).every((w) => more.includes(w)));
}

/** The summary itself, the day of its conversation, and when it was last saved by hand. */
export interface Told {
  summary: string;
  read: string;
  saved: string | null;
}

/**
 * Whether the summary of a conversation is shown. The one rule for the User's page, Deal status and the copy of a User's data.
 * 1. Submit is the VA's yes to the summary as it stands, and so is saving it by hand. A note decided before the later of the two (`confirmed`) does not count, but for line 5.
 * 2. A note declined, or given other words or another day by the User's answer, after that counts until the next yes. Before the first one every such note counts.
 * 3. A note the User is asked about counts until the User answers, and then until the VA has settled it, unless the answer is certainly a yes. Mark resolved settles it, but for a note the User said is not right.
 * 4. An open question that waits, was answered or was declined never counts.
 * 5. A summary that still says the amount or day a note had before it was given another one is out, submitted or not, until it is saved by hand after that.
 */
export function summaryHolds(notes: SummaryNote[], confirmed: string | null, submitted: boolean, own: Told): boolean {
  const after = (n: SummaryNote, at: string | null) => !at || (!!n.verified_at && Date.parse(n.verified_at) > Date.parse(at));
  if (confirmed) {
    const counts = notes.map((n) => (after(n, own.saved) ? n : { ...n, ai_statement: null }));
    if (staleIn(own.summary, counts, own.read).length) return false;
  }
  return !notes.some((n) => {
    if (n.section === "questions" && (n.verdict === "insufficient" || n.verdict === "declined")) return false;
    if (n.verdict === "insufficient") return !n.resolved_at || (!!n.answer && !(n.settled && !n.answer.not_right) && !leavesIt(n));
    if (!after(n, confirmed)) return false;
    const reworded = n.ai_statement !== null && n.ai_statement.trim() !== n.statement.trim();
    // On a submitted conversation an approval is the User's yes, or the VA's, to the words that stood there, also when the VA had written them.
    return n.verdict === "declined" || (n.verdict === "edited" && !!confirmed) || (reworded && !submitted);
  });
}

/** The newest verified conversation of a client, with its summary while that still holds. The events come newest first. */
export async function lastTalk(events: EventRow[], fail: (error: unknown) => Error): Promise<{ event_id: string; summary: string | null } | null> {
  const [event] = await withSummariesThatHold(events.filter((e) => e.status === "submitted").slice(0, 1), new Set(), fail);
  return event ? { event_id: event.id, summary: event.summary || null } : null;
}

/**
 * The conversations of a client as their User reads them: a summary that no longer agrees with its notes is left out.
 * hers: the notes the User put right. Until the conversation is verified the page says itself that the summary is older than those.
 */
export async function withSummariesThatHold(events: EventRow[], hers: Set<string>, fail: (error: unknown) => Error): Promise<EventRow[]> {
  const ids = events.filter((e) => e.summary).map((e) => e.id);
  const [notes, log] = await Promise.all([
    inParts(ids, 50, async (part) => {
      // The database hands out at most 1000 rows at a time and does not say so.
      const all: (SummaryNote & { id: string; event_id: string })[] = [];
      for (let from = 0; ; from += 1000) {
        const res = await db().from("facts").select("id,event_id,section,statement,ai_statement,verdict,verified_at,resolved_at").in("event_id", part).order("id").range(from, from + 999);
        if (res.error) throw fail(res.error);
        all.push(...(res.data as typeof all));
        if (res.data.length < 1000) return all;
      }
    }),
    inParts(ids, 100, async (part) => {
      const res = await db().from("audit_log").select("object_id,action,at").in("action", ["event.summary", "event.submit"]).in("object_id", part).order("at", { ascending: false }).limit(1000);
      if (res.error) throw fail(res.error);
      return res.data as { object_id: string; action: string; at: string }[];
    }),
  ]);
  const answers = await readOnNotes(notes.filter((n) => n.verdict === "insufficient" && n.resolved_at).map((n) => n.id), fail);
  return events.map((e) => {
    if (!e.summary) return e;
    const of = (action: string) => log.find((r) => r.object_id === e.id && r.action === action)?.at ?? null;
    // Opened again, the conversation has lost the moment it was submitted, and the log still has it.
    const sent = e.submitted_at ?? of("event.submit");
    const saved = of("event.summary");
    const confirmed = [sent, saved].filter((at) => at !== null).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
    const mine = notes.filter((n) => n.event_id === e.id && (sent || !hers.has(n.id))).map((n) => ({ ...n, answer: answers.get(n.id)?.answer, settled: answers.get(n.id)?.settled }));
    return summaryHolds(mine, confirmed, e.status === "submitted", { summary: e.summary, saved, read: e.occurred_at.slice(0, 10) }) ? e : { ...e, summary: null };
  });
}
