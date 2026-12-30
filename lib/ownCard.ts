import type { Project } from "./types";

/* The card that holds what a User asks for that is about no client. It is never shown as a client. */

/** Its name, over the User's page of it. */
export const OWN_CARD = "Other requests";

/** What stands where the name of a client would, for the choice in a form and on the VA's screens. */
export const NO_CLIENT = "No client";

/** What a form sends as the client when there is none. The server finds the card, or makes it. */
export const NONE = "none";

/** Only the real clients of a list. */
export const clientsOnly = <T extends { is_own?: boolean }>(cards: T[]): T[] => cards.filter((c) => !c.is_own);

/** The clients somebody is offered or reminded of: not the past ones. */
export const currentClients = <T extends { is_own?: boolean; archived_at?: string | null }>(cards: T[]): T[] => clientsOnly(cards).filter((c) => !c.archived_at);

/** The client spoken to last first. One without a conversation stands at the day it was added. */
export const bySpoken = (a: Spoken, b: Spoken): number => spokenAt(b) - spokenAt(a);
type Spoken = { last_activity: string | null; created_at: string };
const spokenAt = (c: Spoken) => Date.parse(c.last_activity ?? c.created_at);

/** The client of a card as the VA reads it. */
export const clientOf = (card: Pick<Project, "client_name" | "is_own"> | null | undefined): string => (card?.is_own ? NO_CLIENT : (card?.client_name ?? ""));

/** The same inside a sentence, which says nothing where there is no client. */
export const clientSaid = (card: Pick<Project, "client_name" | "is_own"> | null | undefined): string => (card?.is_own ? "" : (card?.client_name ?? ""));
