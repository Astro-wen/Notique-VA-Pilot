"use client";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { phoneText } from "@/lib/client/format";
import { otherZone, ZONES, zoneName } from "@/lib/client/zones";
import { useContact } from "./AskContact";
import { useSession } from "./Session";
import { Button, composing, ErrorNote, Field, Input, Modal, Select, useToast } from "./ui";

function Form({ id, onBusy, onTyped, onClose }: { id: string; onBusy: (busy: boolean) => void; /** Whether the name or the number is another one than before. */ onTyped: (typed: boolean) => void; onClose: () => void }) {
  const { me, refresh } = useSession();
  const toast = useToast();
  const contact = useContact();
  const phoneBefore = me?.phone ? phoneText(me.phone) : "";
  const [name, setName] = useState(me?.profile.name ?? "");
  const [phone, setPhone] = useState(phoneBefore);
  // An admin can have set one that is not on the list. It stands first.
  const zoneBefore = me?.profile.timezone ?? "";
  const [timezone, setTimezone] = useState(zoneBefore);
  const others = zoneBefore && !ZONES.some(([z]) => z === zoneBefore) ? [[zoneBefore, zoneName(zoneBefore)] as const] : [];
  const [failed, setFailed] = useState<string | null>(null);
  const typed = name.trim() !== (me?.profile.name ?? "").trim() || phone.trim() !== phoneBefore;
  useEffect(() => onTyped(typed), [typed, onTyped]);
  const about = !failed ? null : /a name\./.test(failed) ? "name" : /mobile number/.test(failed) ? "phone" : "save";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setFailed("Enter a name.");
    onBusy(true);
    setFailed(null);
    try {
      await rpc("updateMe", { name, ...(phone.trim() !== phoneBefore ? { phone } : {}) });
      // Chosen here with this phone in another zone, it is an answer: home does not ask about that zone again.
      if (timezone !== zoneBefore) await rpc("saveMyTimezone", { timezone, ...(otherZone(timezone, Intl.DateTimeFormat().resolvedOptions().timeZone) ? { chosen: true } : {}) });
      await refresh();
      onClose();
      toast(timezone !== zoneBefore ? `Times now show in ${zoneName(timezone)}.` : "Saved.");
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      onBusy(false);
    }
  }

  return (
    <form
      id={id}
      noValidate
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Enter" && composing(e)) e.preventDefault();
      }}
      className="space-y-4"
    >
      <Field label="Name" error={about === "name" ? failed : null}>
        <Input autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Mobile number" error={about === "phone" ? failed : null}>
        <Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <Field label="Time zone">
        <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
          {[...others, ...ZONES].map(([z, zone]) => (
            <option key={z} value={z}>
              {zone}
            </option>
          ))}
        </Select>
      </Field>
      <div>
        <div className="text-note font-medium text-ink-2">Email</div>
        <div className="mt-1 [overflow-wrap:anywhere]">{me?.profile.email}</div>
        {contact ? <p className="mt-1 text-note text-ink-2">{contact.name} can change it.</p> : null}
      </div>
      {about === "save" ? <ErrorNote message={failed!} /> : null}
    </form>
  );
}

/** What a User keeps right about herself. Opened from the account menu. */
export function YourDetails({ open, onClose }: { open: boolean; onClose: () => void }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState(false);
  // Outside the header, which keeps everything inside it under the rest of the page.
  return createPortal(
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      losing={busy ? false : asksToLeave({ words: typed })}
      title="Your details"
      footer={
        <Button type="submit" form={id} variant="primary" busy={busy}>
          Save
        </Button>
      }
    >
      <Form id={id} onBusy={setBusy} onTyped={setTyped} onClose={onClose} />
    </Modal>,
    document.body,
  );
}
