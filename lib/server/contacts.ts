/**
 * Client contacts: the email addresses and phone numbers on a card. Email is matched to a client on these.
 * They are saved one at a time, so a dialog that was opened a while ago can never overwrite a newer address.
 */
import { db } from "./supabase";
import { normalizePhone } from "./notify";
import { cleanPerson, normalizeEmail, oneLine } from "./mail/model";
import { phoneText } from "@/lib/client/format";
import { logDetail } from "./log";
import { UUID, type KitHandler, type ServerKit } from "./kit";
import type { ClientContact, ContactKind, Profile, Project } from "@/lib/types";

export const MAX_CONTACTS_PER_PROJECT = 12;

// Only what a browser may see. The owner and who added a contact stay on the server.
const COLUMNS = "id,project_id,kind,value,person,created_at";

/** The 503 every contact handler throws when the table cannot be read, which is what a missing migration looks like. */
export function notSetUp(kit: ServerKit): Error {
  logDetail("contacts", "client_contacts could not be read. Is the client contacts migration applied?");
  return new kit.RpcError("Contacts are not available yet.", 503);
}

function notSaved(kit: ServerKit): Error {
  return new kit.RpcError("That was not saved. Try again.", 500);
}

/** A contact as a person reads it in a sentence: a phone number the way every screen writes it, an address as it is. */
function spoken(kind: ContactKind, value: string): string {
  return kind === "phone" ? phoneText(value) : value;
}

function alreadyHere(kit: ServerKit, kind: ContactKind, value: string): Error {
  return new kit.RpcError(`${spoken(kind, value)} is already saved for this client.`, 400);
}

/** Null when the table is missing, so the card screens keep working before the migration is applied. */
export async function projectContacts(projectId: string): Promise<ClientContact[] | null> {
  const res = await db().from("client_contacts").select(COLUMNS).eq("project_id", projectId).order("created_at");
  if (res.error) return null;
  const rows = (res.data ?? []) as ClientContact[];
  // Emails first, then phones, each in the order they were added.
  return [...rows.filter((c) => c.kind === "email"), ...rows.filter((c) => c.kind === "phone")];
}

function cardFull(kit: ServerKit): Error {
  return new kit.RpcError("Remove a contact before you add another.", 400);
}

/**
 * True when the card holds more than it may. Read after a write, because two adds at the same moment both pass the
 * check before it. A count that fails reads as false: a contact that was saved stays saved.
 */
async function overFull(projectId: string): Promise<boolean> {
  const res = await db().from("client_contacts").select("id").eq("project_id", projectId);
  return !res.error && (res.data ?? []).length > MAX_CONTACTS_PER_PROJECT;
}

/**
 * Adds one contact to a card after every rule below. Throws kit.RpcError with a sentence the person can act on.
 * With allowExisting, a value that is already on this same card is returned instead of refused.
 */
export async function addContact(
  kit: ServerKit,
  actor: Profile,
  project: Project,
  input: { kind: unknown; value: unknown; person?: unknown; /** The try this is, see lib/client/tries.ts. A second one ends on the row the first one made. */ id?: string },
  options: { allowExisting?: boolean } = {},
): Promise<ClientContact> {
  if (project.is_own) throw new kit.RpcError("Choose a client.", 400);
  const kind: ContactKind | null = input.kind === "email" || input.kind === "phone" ? input.kind : null;
  if (!kind) throw new kit.RpcError("Choose email or phone.", 400);

  const shown = oneLine(input.value, 80);
  let value: string | null;
  if (kind === "email") value = normalizeEmail(input.value);
  else value = typeof input.value === "string" ? normalizePhone(input.value) : null;
  if (!value) {
    throw new kit.RpcError(kind === "email" ? `"${shown}" is not a full email address.` : `"${shown}" is not a full phone number. Include the area code.`, 400);
  }
  const person = cleanPerson(input.person);

  // The first read of the new table. An error here means the migration has not been applied.
  const onCard = await projectContacts(project.id);
  if (!onCard) throw notSetUp(kit);
  const same = onCard.find((c) => c.kind === kind && c.value === value);
  if (same) {
    if (options.allowExisting || same.id === input.id) return same;
    throw alreadyHere(kit, kind, value);
  }
  if (onCard.length >= MAX_CONTACTS_PER_PROJECT) throw cardFull(kit);

  if (kind === "email") {
    // The user's own address on a card would make every thread in the mailbox match that card.
    const [owner, mailbox] = await Promise.all([
      db().from("profiles").select("name,email").eq("id", project.agent_id).maybeSingle(),
      db().from("mailboxes").select("address").eq("agent_id", project.agent_id).maybeSingle(),
    ]);
    if (owner.error) throw notSaved(kit);
    const profile = owner.data as { name: string | null; email: string | null } | null;
    // A failed read of the mailbox is ignored. The profile address is still checked.
    const connected = mailbox.error ? null : (mailbox.data as { address: string | null } | null);
    if (value === normalizeEmail(profile?.email) || value === (connected?.address ?? null)) {
      if (actor.id === project.agent_id) throw new kit.RpcError("That is your own address. Add the client's address.", 400);
      const firstName = oneLine(profile?.name, 60).split(" ")[0] || "this User";
      throw new kit.RpcError(`That is ${firstName}'s own address. Add the client's address.`, 400);
    }
  }

  const added = await db()
    .from("client_contacts")
    .insert({ ...(input.id ? { id: input.id } : {}), project_id: project.id, agent_id: project.agent_id, kind, value, person, created_by: actor.id })
    .select(COLUMNS)
    .single();
  let contact = added.error ? null : (added.data as ClientContact | null);
  // How to take the write back when another add filled the card at the same moment.
  let takeBack: (() => PromiseLike<{ error: unknown }>) | null = null;
  if (contact) {
    const written = contact.id;
    takeBack = () => db().from("client_contacts").delete().eq("id", written).eq("project_id", project.id);
  }
  if (added.error) {
    // 23505 is the unique key: one address or number belongs to one card per user. Anything else is a failed write.
    if (added.error.code !== "23505") throw notSaved(kit);
    // Who added it is read only to put the row back as it was. It never leaves the server.
    const held = await db().from("client_contacts").select(`${COLUMNS},created_by`).eq("agent_id", project.agent_id).eq("kind", kind).eq("value", value).maybeSingle();
    const found = held.error ? null : (held.data as (ClientContact & { created_by: string | null }) | null);
    if (!found) throw notSaved(kit);
    const { created_by: addedBy, ...other } = found;
    if (other.project_id === project.id) {
      // Someone added it to this card a moment ago.
      if (options.allowExisting || other.id === input.id) return other;
      throw alreadyHere(kit, kind, value);
    }
    const card = await db().from("projects").select("client_name,archived_at").eq("id", other.project_id).maybeSingle();
    const otherCard = card.error ? null : (card.data as { client_name: string; archived_at: string | null } | null);
    if (!otherCard) throw notSaved(kit);
    if (!otherCard.archived_at) {
      const one = kind === "email" ? "An address" : "A number";
      throw new kit.RpcError(`${spoken(kind, value)} is already on ${oneLine(otherCard.client_name, 120)}. ${one} can belong to one client.`, 400);
    }
    // An archived card gives the contact up. The row moves here instead of being refused.
    // It is new on this card, so it takes its place after the contacts that were here before it.
    const moved = await db()
      .from("client_contacts")
      .update({ project_id: project.id, person, created_by: actor.id, created_at: new Date().toISOString() })
      .eq("id", other.id)
      .eq("project_id", other.project_id)
      .select(COLUMNS);
    contact = moved.error ? null : (((moved.data ?? []) as ClientContact[])[0] ?? null);
    takeBack = () =>
      db()
        .from("client_contacts")
        .update({ project_id: other.project_id, person: other.person, created_by: addedBy, created_at: other.created_at })
        .eq("id", other.id)
        .eq("project_id", project.id);
  }
  if (!contact) throw notSaved(kit);

  // Two adds at the same moment both read a card with room. The one that finds it too full afterwards takes its own
  // write back, so a card never rests above the limit. Both may be refused, and the next try goes through.
  if (takeBack && (await overFull(project.id))) {
    const undone = await takeBack();
    // A write that could not be taken back is a contact that is on the card, so it is answered as one.
    if (!undone.error) throw cardFull(kit);
  }

  // The kind only. No address and no number goes into the audit log.
  await kit.audit(actor, "project.contact.add", "project", project.id, { kind });
  return contact;
}

/** addClientContact and removeClientContact. Both answer with the whole list of the card after the change. */
export function contactHandlers(kit: ServerKit): Record<string, KitHandler> {
  /** The list after a change. A list that cannot be read at this point is the missing migration. */
  async function listAfter(projectId: string): Promise<ClientContact[]> {
    const list = await projectContacts(projectId);
    if (!list) throw notSetUp(kit);
    return list;
  }

  return {
    async addClientContact(ctx, args) {
      const p = kit.me(ctx);
      const project = await kit.loadProject(p, args.project_id);
      await addContact(kit, p, project, { kind: args.kind, value: args.value, person: args.person, id: typeof args.id === "string" && UUID.test(args.id) ? args.id : undefined });
      return listAfter(project.id);
    },

    async removeClientContact(ctx, args) {
      const p = kit.me(ctx);
      const project = await kit.loadProject(p, args.project_id);
      const contactId = typeof args.contact_id === "string" ? args.contact_id.trim() : "";
      if (!UUID.test(contactId)) throw new kit.RpcError("This contact was already removed.", 400);
      // Mail already filed stays where it is. Later mail from that address no longer matches.
      const res = await db().from("client_contacts").delete().eq("id", contactId).eq("project_id", project.id).select("id,kind");
      if (res.error) throw notSetUp(kit);
      // A contact that is already gone is not an error: two people may press remove on the same row.
      const gone = ((res.data ?? []) as { id: string; kind: ContactKind }[])[0];
      if (gone) await kit.audit(p, "project.contact.remove", "project", project.id, { kind: gone.kind });
      return listAfter(project.id);
    },
  };
}
