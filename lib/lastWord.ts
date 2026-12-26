/** Pure: the ticket and the server both ask here whether a request can be finished with words alone. */
interface Line {
  sender_role: string;
  body: string;
  created_at: string;
  /** It was sent with "Ask and wait" and has no answer yet. See withAsks. */
  asks?: boolean;
}

/** What a VA wrote since the User last did, the newest first. */
function sinceHers<T extends Omit<Line, "body">>(said: T[]): T[] {
  const newest = [...said].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const hers = newest.findIndex((m) => m.sender_role === "agent");
  return (hers === -1 ? newest : newest.slice(0, hers)).filter((m) => m.sender_role === "va");
}

/**
 * The question a ticket waits on: what the VA asked last since the User wrote. The message that was sent as a question is it,
 * also without a question mark. Null when there is none, and when nobody can say which of several it is.
 */
export function questionIn<T extends Line>(said: T[]): T | null {
  const open = sinceHers(said);
  const marked = (m: T) => m.body.includes("?");
  return open.find((m) => m.asks && marked(m)) ?? open.find((m) => m.asks) ?? open.find(marked) ?? (open.length === 1 ? open[0] : null);
}

/** Who asks on a ticket that waits, also when nobody can say which of their messages the question is. */
export const askerIn = <T extends Line>(said: T[]): T | null => questionIn(said) ?? sinceHers(said)[0] ?? null;

/** Whether a question that was sent as one still waits for the User, whatever was written, started or paused on the ticket since. */
export const stillAsked = (said: Omit<Line, "body">[]): boolean => sinceHers(said).some((m) => m.asks);

/** What the last word on a request is. "answer": from a VA. "asked": from a VA too, but a question still waits for the User. Null: the User's, or none. */
export function lastWord(status: string, said: Line[]): "answer" | "asked" | null {
  const last = said.filter((m) => m.sender_role !== "system").reduce<Line | null>((a, b) => (a && Date.parse(a.created_at) > Date.parse(b.created_at) ? a : b), null);
  if (last?.sender_role !== "va") return null;
  // A started timer takes the ticket out of waiting. That answers nothing.
  return status === "waiting" || stillAsked(said) ? "asked" : "answer";
}
