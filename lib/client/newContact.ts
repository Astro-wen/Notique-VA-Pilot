/** What is typed in the window that adds a contact to a client. */
export interface NewContact {
  /** It belongs to somebody else than the client, so it needs a name. */
  other: boolean;
  person: string;
  /** The name that a contact was saved with since it was typed. It belongs to that one, so nothing of it is left over. */
  saved: string | null;
  email: string;
  phone: string;
}

/** What Save still needs: the name of somebody else, or an email or a phone number for the name that was typed. Null when nothing is left over. */
export function missingInContact({ other, person, saved, email, phone }: NewContact): "name" | "value" | null {
  if (!other) return null;
  const name = person.trim();
  if (email.trim() || phone.trim()) return name ? null : "name";
  return name && name !== saved ? "value" : null;
}
