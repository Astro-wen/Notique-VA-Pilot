import type { NotiqueContact } from "@/lib/types";

/** A phone number inside a sentence. */
export function phoneSaid(value: string): string {
  const m = value.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]} ${m[3]}` : value;
}

/** Whom to ask when Notique does not let somebody in. components/AskContact.tsx says the same with links. */
export function askContact(c: NotiqueContact | null | undefined): string {
  if (c?.phone) return `Text or call ${c.name} at ${phoneSaid(c.phone)}.`;
  if (c?.email) return `Email ${c.name} at ${c.email}.`;
  return "Ask your Notique contact.";
}
