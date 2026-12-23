import { RESERVED_LABEL, cleanPerson, normalizeEmail } from "./model";
import type { CardIndex, LabelBook, MailMessage } from "./model";

/** The words of a name in lower case, letters only. Accents and wide letters count as the plain letter. */
function words(name: unknown): string[] {
  if (typeof name !== "string") return [];
  return name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

function lower(address: unknown): string {
  return typeof address === "string" ? address.trim().toLowerCase() : "";
}

// Words on a card or a contact that are nobody's name.
const NOT_A_NAME = new Set(["the", "family", "household", "estate", "trust", "mr", "mrs", "ms", "miss", "dr", "jr", "sr"]);

/** The words of one person as typed, without titles, notes in brackets and stray marks. */
function nameWords(text: string): string[] {
  return text
    .replace(/\([^)]*\)/g, " ")
    .split(/\s+/)
    .filter((word) => {
      const letters = words(word);
      return letters.length > 0 && !letters.every((w) => NOT_A_NAME.has(w));
    });
}

/** The people on a card, from its name and its contact person names. Two words or more each. */
export function personNames(clientName: string, contactPersons: (string | null)[]): string[] {
  const pieces = (typeof clientName === "string" ? clientName : "")
    .replace(/\([^)]*\)/g, " ")
    .split(/\s+and\s+|[&,/+]/i)
    .map(nameWords)
    .filter((piece) => piece.length > 0);
  // "Evan and Natalie Mercer": Evan carries the family name of the last person named.
  const last = pieces[pieces.length - 1];
  const family = last && last.length > 1 ? last[last.length - 1] : null;

  const found: string[] = [];
  for (const piece of pieces) {
    if (piece.length > 1) found.push(piece.join(" "));
    // A first name alone is too weak to suggest on.
    else if (family) found.push(`${piece[0]} ${family}`);
  }
  for (const person of contactPersons) {
    const piece = nameWords(cleanPerson(person) ?? "");
    if (piece.length > 1) found.push(piece.join(" "));
  }

  const seen = new Set<string>();
  return found.filter((name) => {
    const key = words(name).join(" ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The cards of one user, ready for matching. `projects` are the unarchived cards, `contacts` their email
 * contacts, `own` the mailbox address and the profile address. An entry of `own` may be null, because a
 * profile address that is not a full address normalises to null.
 */
export function buildCardIndex(
  projects: { id: string; client_name: string }[],
  contacts: { project_id: string; value: string; person: string | null }[],
  own: (string | null)[],
): CardIndex {
  const mine = new Set<string>();
  for (const address of own) {
    const email = normalizeEmail(address) ?? lower(address);
    if (email) mine.add(email);
  }

  const cards: CardIndex["projects"] = new Map();
  for (const project of projects) cards.set(project.id, { id: project.id, clientName: project.client_name });

  const byEmail: CardIndex["byEmail"] = new Map();
  const persons = new Map<string, (string | null)[]>();
  for (const contact of contacts) {
    // A contact of an archived card is not in the list of cards and matches nothing.
    if (!cards.has(contact.project_id)) continue;
    const email = normalizeEmail(contact.value);
    // Saving the user's own address on a card is refused. Should one be there anyway, it must not pull in the whole mailbox.
    if (mine.has(email ?? lower(contact.value))) continue;
    if (email) {
      // An address belongs to one card. The first card that holds it keeps it.
      if (byEmail.has(email)) continue;
      byEmail.set(email, { projectId: contact.project_id, person: cleanPerson(contact.person) });
    }
    persons.set(contact.project_id, [...(persons.get(contact.project_id) ?? []), contact.person]);
  }

  const names: CardIndex["names"] = [];
  for (const project of projects) {
    for (const name of personNames(project.client_name, persons.get(project.id) ?? [])) names.push({ name, projectId: project.id });
  }
  return { byEmail, names, projects: cards, own: mine };
}

/** The card a message belongs to by exact address, or null. Addresses in index.own never count. */
export function matchByAddress(message: MailMessage, index: CardIndex): string | null {
  // The sender decides first, then whoever was addressed, so mail between two clients goes to the one who wrote it.
  for (const party of [message.from, ...message.to, ...message.cc, ...message.bcc]) {
    const email = lower(party.email);
    if (!email || index.own.has(email)) continue;
    const card = index.byEmail.get(email);
    if (card) return card.projectId;
  }
  return null;
}

/** Cards whose person names match a display name. Used only to suggest, never to file. */
export function matchByName(displayName: string, index: CardIndex): string[] {
  const shown = new Set(words(displayName));
  const found: string[] = [];
  if (shown.size === 0) return found;
  for (const person of index.names) {
    const wanted = words(person.name);
    // "Whitfield, Dana" and "Dana M. Whitfield" both hold every word of "Dana Whitfield".
    if (wanted.length > 1 && wanted.every((w) => shown.has(w)) && !found.includes(person.projectId)) found.push(person.projectId);
  }
  return found;
}

/** The cards a message's sender should be suggested for. Empty when the sender is the user, is on a card, or matches no name. */
export function suggestFor(message: MailMessage, index: CardIndex): string[] {
  const sender = lower(message.from.email);
  if (!sender || index.own.has(sender) || index.byEmail.has(sender)) return [];
  // Mail the user sent is never somebody waiting for a client.
  if (message.labelIds.includes("SENT")) return [];
  return matchByName(message.from.name, index);
}

export function buildLabelBook(index: CardIndex, userName: string, mailboxAddress: string): LabelBook {
  const known = new Map<string, string>();
  for (const [email, card] of index.byEmail) {
    const label = cleanPerson(card.person) ?? cleanPerson(index.projects.get(card.projectId)?.clientName);
    if (label) known.set(email, label);
  }
  const firstName = words(userName)[0] ?? null;
  return {
    userName,
    mailboxAddress: lower(mailboxAddress),
    known,
    refuse(displayName: string): boolean {
      const shown = words(displayName);
      // The extraction step is told the user's first name and opens a ticket for what that person promises,
      // so nobody else may be shown with it, whatever else the name holds.
      if (firstName && shown.includes(firstName)) return true;
      if (matchByName(displayName, index).length > 0) return true;
      const typed = typeof displayName === "string" ? displayName.trim() : "";
      return RESERVED_LABEL.test(typed) || RESERVED_LABEL.test(shown.join(" "));
    },
  };
}
