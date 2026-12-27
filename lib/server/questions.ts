/**
 * What a VA asks the User on a note, and what the User answers in her own words. Both live in the audit log, as her
 * corrections do: the notes of a submitted conversation are locked, and the VA may still change the question then.
 * An answer is words for the VA to read. It never touches the note's sentence, its day, a ticket or a promise.
 */
import type { Fact } from "@/lib/types";
import { everyOf } from "./needed";
import { db } from "./supabase";

/** The VA wrote, changed or (null) removed the question on a note. */
export const ASK = "fact.ask";
/** The VA is done with an answer to an open question, or (undo) is not. */
export const SETTLED = "fact.done";
export const QUESTION_MAX = 200;
export const ANSWER_MAX = 400;
/** Her answer on a verified note when she pressed Not true and wrote nothing. */
export const NOT_TRUE = "This is not true.";

export interface OnNote {
  /** What the VA asks and nobody has answered yet. */
  question: string | null;
  /** The User's answer that stands, with the question it was given to. */
  answer: NonNullable<Fact["answer"]> | null;
  /** The VA is done with that answer. */
  settled?: boolean;
}

export interface NoteRow {
  object_id: string;
  action: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  detail: any;
  at: string;
}

/** What stands on each note. The rows come oldest first. */
export function onNotes(rows: NoteRow[]): Map<string, OnNote> {
  const found = new Map<string, OnNote>();
  const before = new Map<string, OnNote>();
  for (const r of rows) {
    const now = found.get(r.object_id) ?? { question: null, answer: null };
    const d = r.detail ?? {};
    if (r.action === SETTLED) found.set(r.object_id, { ...now, settled: !d.undo });
    else if (r.action === ASK) found.set(r.object_id, { ...now, question: d.question || null });
    else if (r.action === "fact.answer") {
      // The same answer said in other words, or one of those taken back. All of it taken back leads to before the first.
      if (!(d.was || d.again) || !before.has(r.object_id)) before.set(r.object_id, now);
      // Yes, Fix and Not true settle the question too, without words of their own.
      found.set(r.object_id, { question: null, answer: d.answer === "answer" ? { text: String(d.words ?? ""), question: d.question || null, at: r.at, ...(d.not_right ? { not_right: d.not_right, ...("day" in d ? { day: d.day } : {}) } : {}) } : now.answer });
    } else if (r.action === "fact.answer_undo") {
      const was = before.get(r.object_id);
      if (was) found.set(r.object_id, { question: now.question ?? was.question, answer: was.answer });
      before.delete(r.object_id);
    }
  }
  return found;
}

/** An answer of the User that no VA has settled: her words stand, and the note is still as it was asked. What stands on Today and on Deal status goes by it. */
export const unsettled = (note: { verdict: string; resolved_at: string | null }, on: OnNote | undefined): boolean => note.verdict === "insufficient" && !!note.resolved_at && !!on?.answer && !on.settled;

/** What stands on these notes, read from the log. */
export async function readOnNotes(ids: string[], fail: (error: unknown) => Error): Promise<Map<string, OnNote>> {
  return onNotes(await everyOf<NoteRow>(ids, (part) => db().from("audit_log").select("object_id,action,detail,at").in("action", [ASK, SETTLED, "fact.answer", "fact.answer_undo"]).in("object_id", part).order("at").order("id"), fail));
}

/** The note asks something itself: it ends in its question, or begins with it and says more behind it. "I noted this about ..." is a statement, whatever it quotes, and so is one that quotes a question: 'Tom asked "how much?" and Megan said 15.' */
const isQuestion = (note: string): boolean => /\?"?$/.test(note) || (!/^I noted this about |^About [^:]+: you said /.test(note) && /^(?:"(?:[^.!?"]|\.(?=\d))*\?"|(?:[^.!?]|\.(?=\d))*\?)\s+(?!\p{Ll})/u.test(note.replace(/^(?:A question|An open question|Still open) about [^:]+: /, "")));

const asked = (line: string) => (/[.?!]$/.test(line) ? line : `${line}?`);

/**
 * The check-in puts the VA's own question behind the note, in place of "Is that still right?". Where the note is a question
 * itself, both would ask the same, so one that stands `alone`, because it says who it is about, goes alone.
 */
export function askWith(ask: string, question: string | null | undefined, alone = false): string {
  if (!question) return ask;
  const note = ask.replace(/\s*(?:Is that still right|Do you know yet)\?$/, "");
  return alone && isQuestion(note) ? asked(question) : `${note} ${asked(question)}`;
}
