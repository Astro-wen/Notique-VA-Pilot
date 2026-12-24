/**
 * What changed for a client while one of their tickets was open. The words of a ticket stay as they were written, so
 * the ticket and the User's request show this beside them: a corrected price, a home that was ruled out.
 */
import type { ChangedSince } from "@/lib/types";

/** The most that is sent with a ticket. */
const MOST = 5;

export interface ChangeNote {
  id: string;
  section: string;
  tag: string | null;
  statement: string;
  verdict: string;
  change_type: string;
  changed_from: string | null;
  supersedes_id: string | null;
  resolved_at: string | null;
  created_at: string;
}

/** What a User corrected on a note, and when. was is what the note said first. */
export interface NoteFix {
  at: string;
  was?: { statement: string };
}

const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim().toLowerCase();

/**
 * The sentences that stand now, of notes that replaced or corrected an older one after the ticket was opened and before
 * it was delivered. The newest first. before is what was said until then, where a note carries that.
 */
export function changedSince(
  task: { created_at: string; status: string; delivered_at: string | null; origin_fact_id: string | null; description: string },
  notes: ChangeNote[],
  fixes: Map<string, NoteFix>,
): ChangedSince[] {
  const from = Date.parse(task.created_at);
  // A delivery that was sent back is open again.
  const to = task.status === "delivered" && task.delivered_at ? Date.parse(task.delivered_at) : Infinity;
  const during = (iso: string) => Date.parse(iso) > from && Date.parse(iso) <= to;
  const known = new Map(notes.map((n) => [n.id, n]));
  const counts = (n: ChangeNote) => n.verdict !== "declined" && n.verdict !== "insufficient";
  const replaced = new Set(notes.filter(counts).map((n) => n.supersedes_id));
  const firstLine = plain(task.description.split("\n")[0]);
  const found: ChangedSince[] = [];
  for (const n of notes) {
    if (!counts(n) || n.resolved_at || replaced.has(n.id)) continue;
    // Other promises and requests have tickets of their own. What happened to this one stands in its first line.
    if (n.section === "next_steps" && n.id !== task.origin_fact_id) continue;
    if (firstLine.includes(plain(n.statement))) continue;
    const fix = fixes.get(n.id);
    if (fix?.was && during(fix.at) && plain(fix.was.statement) !== plain(n.statement)) {
      found.push({ statement: n.statement, before: fix.was.statement, at: fix.at });
      continue;
    }
    // A home the client ruled out changes what is looked for, also when no earlier note is named.
    if (!during(n.created_at) || !(n.supersedes_id || n.change_type === "changed" || (n.section === "properties" && n.tag === "Ruled out"))) continue;
    const old = n.supersedes_id ? known.get(n.supersedes_id) : undefined;
    // An answered question was never something that stood.
    const said = old && !["questions", "risks"].includes(old.section) ? old.statement : null;
    found.push({ statement: n.statement, before: n.changed_from ?? said, at: n.created_at });
  }
  return found.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MOST);
}
