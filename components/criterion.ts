import { SECTION_TAGS, type Fact } from "@/lib/types";

const SAYS_IT = /must[\s-]have|nice[\s-]to[\s-]have|deal[\s-]?breaker/i;

/**
 * How firm a note under Criteria is, for the User: "Must have", "Nice to have" or "Deal breaker".
 * Null when the sentence says so itself, and when she put the note in other words, since the tag was given to the old ones.
 */
export function criterion(fact: Pick<Fact, "section" | "tag" | "statement" | "answer" | "confirmed_by_user" | "corrected_from">): string | null {
  if (fact.section !== "needs" || !fact.tag || !SECTION_TAGS.needs?.includes(fact.tag) || SAYS_IT.test(fact.statement)) return null;
  const reworded = !!fact.answer || (!!fact.confirmed_by_user && !!fact.corrected_from && fact.corrected_from !== fact.statement);
  return reworded ? null : fact.tag;
}
