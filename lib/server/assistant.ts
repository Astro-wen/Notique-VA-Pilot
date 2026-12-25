/**
 * A User knows one assistant by name, however many VAs Admin has given her: the VA of her earliest assignment, and of
 * two made at the same moment the one with the lower id, so the name never flips. What another VA did is shown to her
 * without a name.
 */
export interface Assignment {
  va_id: string;
  created_at?: string | null;
}

/** The VAs of one User, her assistant first. */
export function vasInOrder(links: Assignment[]): string[] {
  // Compared character by character: the database writes "10:00:00+00:00" and "10:00:00.5+00:00", and a sort by language gets those wrong.
  const key = (l: Assignment) => `${l.created_at ?? ""} ${l.va_id}`;
  return [...links].sort((a, b) => (key(a) < key(b) ? -1 : 1)).map((l) => l.va_id);
}

/** Of these names, by id, the ones a User may read: her own and her assistant's. */
export function namesSheKnows(names: Record<string, string>, userId: string, assistantId: string | null | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(names).filter(([id]) => id === userId || id === assistantId));
}
