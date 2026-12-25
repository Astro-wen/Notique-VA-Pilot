import type { Project } from "@/lib/types";

/** What a client's kind can be stored as. The check in 20261225000000_deal_type_both.sql has the same list. */
export const DEAL_TYPES: Project["deal_type"][] = ["buyer", "seller", "both", "neither", "other"];

/** What a model reads about the client's kind. Null when nobody has said, and when the answer was Other: then the conversation speaks for itself. */
export function dealForModel(type: string): string | null {
  if (type === "both") {
    return "buyer and seller: the agent helps them sell one home and buy another. Look for both, the sale and the purchase. Say which of the two a price, a date, a loan or a promise belongs to when the words make it certain. When they do not, never guess one";
  }
  return type === "buyer" || type === "seller" ? type : null;
}
