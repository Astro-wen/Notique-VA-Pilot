/**
 * What a User said of a note and what no longer stands, from the rows of the log, oldest first: words that a later answer
 * of the same User replaced with other words, and words that were taken back, by Undo, by the note's own words or by
 * "Not true". They are told apart, because only the first are a figure that the User replaced.
 */
interface Row {
  object_id: string;
  action: string;
  detail: { answer?: string; statement?: string; words?: string; not_right?: string | null; was?: unknown; again?: boolean } | null;
  at: string;
}

export interface EndedWords {
  note: string;
  words: string;
  at: string;
  /** When they stood no more. */
  until: string;
  /** Other words of the User took their place, and those were not taken back with them. */
  replaced: boolean;
}

const wordsOf = ({ action, detail: d }: Row) => (action === "fact.correct" || (action === "fact.answer" && d?.answer === "fix") ? d?.statement : action === "fact.answer" && d?.answer === "answer" && d.not_right !== "no" ? d.words : null) ?? null;
const plain = (words: string) => words.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim().toLowerCase();

export function endedWords(rows: Row[]): EndedWords[] {
  type Said = { row: Row; words: string | null; until?: string; replaced?: boolean };
  const found: EndedWords[] = [];
  for (const note of new Set(rows.map((r) => r.object_id))) {
    const all: Said[] = [];
    let stands: Said[] = [];
    for (const row of rows.filter((r) => r.object_id === note)) {
      const back = row.action.endsWith("_undo");
      if (back || row.detail?.again) {
        // Undo of a second answer brings the first one back. The note's own words take back every answer that hangs on the one before it.
        for (let more = true; more && stands.length; ) {
          const last = stands.pop() as Said;
          [last.until, last.replaced] = [row.at, false];
          more = back && !!last.row.detail?.was;
        }
        const before = stands.at(-1);
        if (before) [before.until, before.replaced] = [undefined, false];
        continue;
      }
      const said: Said = { row, words: wordsOf(row) };
      const before = stands.at(-1);
      if (before && !before.until) [before.until, before.replaced] = [row.at, said.words !== null && before.words !== null && plain(said.words) !== plain(before.words)];
      all.push(said);
      stands = [...stands, said];
    }
    found.push(...all.flatMap((s) => (s.until && s.words !== null ? [{ note, words: s.words, at: s.row.at, until: s.until, replaced: !!s.replaced }] : [])));
  }
  return found;
}
