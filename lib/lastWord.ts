/** Pure: the ticket and the server both ask here whether a request can be finished with words alone. */
interface Line {
  sender_role: string;
  body: string;
  created_at: string;
}

/** The question a ticket waits on: what the VA asked last since the User wrote. */
export function questionIn<T extends Line>(said: T[]): T | null {
  const newest = [...said].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const hers = newest.findIndex((m) => m.sender_role === "agent");
  const open = (hers === -1 ? newest : newest.slice(0, hers)).filter((m) => m.sender_role === "va");
  return open.find((m) => m.body.includes("?")) ?? open[0] ?? null;
}

/** What the last word on a request is. "answer": from a VA. "asked": a question of the VA that still waits. Null: the User's, or none. */
export function lastWord(status: string, said: Line[]): "answer" | "asked" | null {
  const last = said.filter((m) => m.sender_role !== "system").reduce<Line | null>((a, b) => (a && Date.parse(a.created_at) > Date.parse(b.created_at) ? a : b), null);
  if (last?.sender_role !== "va") return null;
  return status === "waiting" && questionIn(said) === last ? "asked" : "answer";
}
