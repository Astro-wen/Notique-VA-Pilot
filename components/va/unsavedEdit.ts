/* The words typed into the edit form of a note, until they are saved or cancelled. They outlive a save that failed and
   a sign in. The key holds who typed them, so nobody else who signs in on this computer is shown them. */

/** statement: the wording of the note the edit was made on. Once the note reads otherwise, the edit is over. */
export interface KeptEdit<T> {
  statement: string;
  draft: T;
}

const keyOf = (userId: string, noteId: string) => `notique.edit.${userId}:${noteId}`;

export function readEdit<T>(userId: string, note: { id: string; statement: string }): T | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keyOf(userId, note.id)) ?? "null") as KeptEdit<T> | null;
    return kept && kept.statement === note.statement ? kept.draft : null;
  } catch {
    return null;
  }
}

export function keepEdit<T>(userId: string, note: { id: string; statement: string }, draft: T): void {
  try {
    window.sessionStorage.setItem(keyOf(userId, note.id), JSON.stringify({ statement: note.statement, draft } satisfies KeptEdit<T>));
  } catch {
    /* Storage is off. The words still live in the form. */
  }
}

export function dropEdit(userId: string, noteId: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(userId, noteId));
  } catch {
    /* Storage is off, so nothing is kept. */
  }
}
