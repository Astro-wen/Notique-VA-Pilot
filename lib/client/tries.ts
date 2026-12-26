/** One thing on its way to the server. The server keeps it under this id, so a second try ends on the row the first one made. */
export interface Try {
  id: string;
  /** What was sent, to tell a second try of the same thing from another thing. */
  of: string;
}

/** The try this belongs to: the last one when it is the same thing again, else a new one. */
export function sameTry(last: Try | null | undefined, what: unknown): Try {
  const of = JSON.stringify(what);
  return last?.of === of ? { id: last.id, of } : { id: crypto.randomUUID(), of };
}
