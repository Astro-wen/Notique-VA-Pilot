/**
 * Clients the User just moved to past clients or back, on a list that may be from before the move. The list shows the
 * move at once, until one that was asked for after the server had it says how things are.
 */
export interface Move {
  id: string;
  past: boolean;
  /** The number of this move on this visit. */
  key: number;
}

/** The list with those moves in it. known: the moves the server had when this list was asked for. */
export function withMoves<T extends { id: string; archived_at: string | null }>(rows: T[], known: number[], moves: Move[], now: string): T[] {
  const last = new Map(moves.map((m) => [m.id, m]));
  return rows.map((p) => {
    const m = last.get(p.id);
    if (!m || known.includes(m.key) || m.past === !!p.archived_at) return p;
    return { ...p, archived_at: m.past ? now : null };
  });
}
