/**
 * A User has one assistant, however many VAs Admin has given her: the VA of her earliest assignment, and of two made at
 * the same moment the one with the lower id, so the name never flips. What another VA did carries that VA's own name.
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
