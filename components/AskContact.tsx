"use client";
import { useEffect, useState } from "react";
import { rpc } from "@/lib/client/api";
import { askContact, phoneSaid } from "@/lib/client/contact";
import type { NotiqueContact } from "@/lib/types";

/** The person at Notique the admin named. Undefined until it is known, null when nobody is named or it could not be read. */
export function useContact(): NotiqueContact | null | undefined {
  const [contact, setContact] = useState<NotiqueContact | null | undefined>(undefined);
  useEffect(() => {
    rpc<NotiqueContact | null>("notiqueContact").then((c) => setContact(c?.name ? c : null), () => setContact(null));
  }, []);
  return contact;
}

// The padding makes the words easy to tap and moves nothing.
const link = "font-medium text-accent hover:underline pointer-coarse:py-3";

/** "Text or call Aaron at ...", each a link. It keeps its place while the contact is on the way. */
export function AskContact({ contact }: { contact: NotiqueContact | null | undefined }) {
  if (contact?.phone)
    return (
      <>
        <a className={link} href={`sms:${contact.phone}`}>
          Text
        </a>{" "}
        or{" "}
        <a className={link} href={`tel:${contact.phone}`}>
          call {contact.name} at <span className="whitespace-nowrap">{phoneSaid(contact.phone)}</span>
        </a>
        .
      </>
    );
  if (contact?.email)
    return (
      <>
        <a className={`${link} [overflow-wrap:anywhere]`} href={`mailto:${contact.email}`}>
          Email {contact.name} at {contact.email}
        </a>
        .
      </>
    );
  return <span className={contact === undefined ? "invisible" : undefined}>{askContact(null)}</span>;
}
