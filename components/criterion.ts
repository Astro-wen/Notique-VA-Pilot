import { SECTION_TAGS, type Fact } from "@/lib/types";

const SAYS_IT = /must[\s-]have|nice[\s-]to[\s-]have|deal[\s-]?breaker/i;

/** The User's own words stand in this note and no VA has approved it since. Its tag was given to the words before them. */
export const inUsersWords = (fact: Pick<Fact, "statement" | "confirmed_by_user" | "corrected_from">): boolean => !!fact.confirmed_by_user && !!fact.corrected_from && fact.corrected_from !== fact.statement;

/** The User changed this note, in its words or its day. One the User only confirmed says what it said before. */
export const correctedByUser = (fact: Pick<Fact, "statement" | "follow_up_date" | "confirmed_by_user" | "corrected_from" | "corrected_from_day">): boolean =>
  inUsersWords(fact) || (!!fact.confirmed_by_user && fact.corrected_from !== undefined && fact.corrected_from_day !== undefined && (fact.corrected_from_day ?? null) !== (fact.follow_up_date ?? null));

/** The User put this note in other words or answered on it, and the VA has not approved it since, so its tag was given to the old words. */
export const reworded = (fact: Pick<Fact, "statement" | "verdict" | "answer" | "confirmed_by_user" | "corrected_from">): boolean =>
  (!!fact.answer && fact.verdict === "insufficient") || inUsersWords(fact);

/**
 * How firm a note under Criteria is, for the User: "Must have", "Nice to have" or "Deal breaker".
 * Null when the sentence says so itself, and when it is reworded.
 */
export function criterion(fact: Pick<Fact, "section" | "tag" | "statement" | "verdict" | "answer" | "confirmed_by_user" | "corrected_from">): string | null {
  if (fact.section !== "needs" || !fact.tag || !SECTION_TAGS.needs?.includes(fact.tag) || SAYS_IT.test(fact.statement)) return null;
  return reworded(fact) ? null : fact.tag;
}
