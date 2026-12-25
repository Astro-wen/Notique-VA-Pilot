/** Whom a person can reach: the contact at Notique, and for a User her VA. Also what she changes about herself. */
import { db } from "./supabase";
import { logDetail } from "./log";
import type { KitHandler, ServerKit } from "./kit";
import type { ContactPrefs, NotiqueContact, ReachChannel } from "@/lib/types";

const NOT_SAVED = "That was not saved. Try again.";

/** The contact the admin named, or null. Throws when it cannot be read. */
export async function notiqueContact(): Promise<NotiqueContact | null> {
  const res = await db().from("site_settings").select("contact_name,contact_phone,contact_email").maybeSingle();
  if (res.error) throw res.error;
  const row = res.data as { contact_name: string | null; contact_phone: string | null; contact_email: string | null } | null;
  if (!row?.contact_name || !(row.contact_phone || row.contact_email)) return null;
  return { name: row.contact_name, phone: row.contact_phone, email: row.contact_email };
}

/** An email address as typed, or null when none was. */
export function emailAddress(kit: Pick<ServerKit, "RpcError">, v: unknown): string | null {
  const email = typeof v === "string" ? v.trim() : "";
  if (!email) return null;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new kit.RpcError("Enter an email address.");
  return email;
}

/** Her own mobile number, and the number and the address of her VA. A read that fails keeps nobody from signing in. */
export async function waysFor(userId: string, assistantId: string | null): Promise<{ phone: string | null; assistant_phone: string | null; assistant_email: string | null }> {
  const phones = await db().from("contact_prefs").select("agent_id,phone").in("agent_id", assistantId ? [userId, assistantId] : [userId]);
  const address = assistantId ? await db().from("profiles").select("write_to").eq("id", assistantId).maybeSingle() : null;
  if (phones.error || address?.error) logDetail("ways to reach not read", phones.error ?? address?.error);
  const of = (id: string | null) => ((phones.data ?? []) as { agent_id: string; phone: string | null }[]).find((r) => r.agent_id === id)?.phone ?? null;
  return { phone: of(userId), assistant_phone: of(assistantId), assistant_email: (address?.data as { write_to: string | null } | null)?.write_to ?? null };
}

export function siteHandlers(kit: ServerKit, mobileNumber: (v: unknown) => string | null): Record<string, KitHandler> {
  const wrote = (what: string, error: unknown) => {
    if (!error) return;
    logDetail(what, error);
    throw new kit.RpcError(NOT_SAVED, 500);
  };
  const name = (v: unknown) => {
    const said = typeof v === "string" ? v.trim().slice(0, 80) : "";
    if (!said) throw new kit.RpcError("Enter a name.");
    return said;
  };
  return {
    /** Open to everybody, for the sign in page. The email is given only where it is shown: when there is no number. */
    async notiqueContact() {
      const contact = await notiqueContact();
      return contact?.phone ? { ...contact, email: null } : contact;
    },

    /** All three fields, for the form in Admin. */
    adminContact(ctx) {
      if (kit.me(ctx).role !== "admin") throw new kit.RpcError("This action is only available to admins.", 403);
      return notiqueContact();
    },

    /** All three empty takes the contact away. */
    async setNotiqueContact(ctx, args) {
      const p = kit.me(ctx);
      if (p.role !== "admin") throw new kit.RpcError("This action is only available to admins.", 403);
      const phone = mobileNumber(args.phone);
      const email = emailAddress(kit, args.email);
      const none = !phone && !email && !(typeof args.name === "string" && args.name.trim());
      const contact = { contact_name: none ? null : name(args.name), contact_phone: phone, contact_email: email };
      if (!none && !phone && !email) throw new kit.RpcError("Enter a mobile number or an email.");
      wrote("contact not saved", (await db().from("site_settings").upsert({ id: true, ...contact, updated_at: new Date().toISOString() })).error);
      await kit.audit(p, "site.contact", "site", "contact", contact);
      return none ? null : { name: contact.contact_name, phone, email };
    },

    /** A User changes her own name and mobile number. Nothing else about an account is hers to change here. */
    async updateMe(ctx, args) {
      const p = kit.me(ctx);
      if (p.role !== "agent") throw new kit.RpcError("This action is only available to Users.", 403);
      const next = name(args.name);
      if ("phone" in args) {
        const phone = mobileNumber(args.phone);
        const had = await db().from("contact_prefs").select("notify,brief").eq("agent_id", p.id).maybeSingle();
        wrote("contact settings not read", had.error);
        const prefs = (had.data as Pick<ContactPrefs, "notify" | "brief"> | null) ?? { notify: "off", brief: "off" };
        // Without a number no text can go out, as in Admin.
        const kept = (c: ReachChannel): ReachChannel => (phone ? c : c === "sms" ? "off" : c === "both" ? "email" : c);
        wrote("mobile number not saved", (await db().from("contact_prefs").upsert({ agent_id: p.id, phone, notify: kept(prefs.notify), brief: kept(prefs.brief), updated_at: new Date().toISOString() })).error);
      }
      if (next !== p.name) wrote("name not saved", (await db().from("profiles").update({ name: next }).eq("id", p.id)).error);
      await kit.audit(p, "profile.update", "profile", p.id, { name: next, before: p.name, phone: "phone" in args });
      return { ok: true };
    },
  };
}
