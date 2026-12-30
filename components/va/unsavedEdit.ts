/* The words typed into the edit form of a note, until they are saved or cancelled. They outlive a save that failed and
   a sign in. The key holds who typed them, so nobody else who signs in on this computer is shown them. */

/** The note an edit was made on: its wording, and the day it had. */
interface Made {
  id: string;
  statement: string;
  follow_up_date?: string | null;
}

/** statement and day: what the note said when the edit was made. Once its wording is another one, the edit is over. */
export interface KeptEdit<T> {
  statement: string;
  day?: string | null;
  draft: T;
}

const keyOf = (userId: string, noteId: string) => `notique.edit.${userId}:${noteId}`;

/** The kept words. moved: the note has another day since, and not the typed one. Then the form gets that day, so the words never bring the old one back. */
export function readEdit<T>(userId: string, note: Made): { draft: T; moved: boolean } | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keyOf(userId, note.id)) ?? "null") as KeptEdit<T> | null;
    if (!kept || kept.statement !== note.statement) return null;
    const day = note.follow_up_date ?? null;
    // The day that was typed can be the one the note has by now: a save that arrived though its answer was lost.
    return (kept.day ?? null) === day || (kept.draft as { follow_up_date?: string }).follow_up_date === (day ?? "") ? { draft: kept.draft, moved: false } : { draft: { ...kept.draft, follow_up_date: day ?? "" }, moved: true };
  } catch {
    return null;
  }
}

export function keepEdit<T>(userId: string, note: Made, draft: T): void {
  try {
    window.sessionStorage.setItem(keyOf(userId, note.id), JSON.stringify({ statement: note.statement, day: note.follow_up_date ?? null, draft } satisfies KeptEdit<T>));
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

/** A form of a conversation that belongs to no note yet: the note being added, the summary, and the answer to a VA who passed it on. */
type Place = "add" | "summary" | "answer";

export function readForm<T>(userId: string, place: Place, eventId: string): T | null {
  try {
    return JSON.parse(window.sessionStorage.getItem(keyOf(userId, `${place}:${eventId}`)) ?? "null") as T | null;
  } catch {
    return null;
  }
}

export function keepForm<T>(userId: string, place: Place, eventId: string, form: T): void {
  try {
    window.sessionStorage.setItem(keyOf(userId, `${place}:${eventId}`), JSON.stringify(form));
  } catch {
    /* Storage is off. The words still live in the form. */
  }
}

export const dropForm = (userId: string, place: Place, eventId: string): void => dropEdit(userId, `${place}:${eventId}`);
