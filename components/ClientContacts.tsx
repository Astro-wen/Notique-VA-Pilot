"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Mail, Pencil, Phone, X } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { phoneText } from "@/lib/client/format";
import type { ClientContact, ContactKind } from "@/lib/types";
import { Button, IconButton, Input, Modal, composing, useToast } from "./ui";

const KINDS: { kind: ContactKind; label: string; field: string; placeholder: string; inputMode: "email" | "tel" }[] = [
  { kind: "email", label: "Email", field: "Email address", placeholder: "name@example.com", inputMode: "email" },
  { kind: "phone", label: "Phone", field: "Phone number", placeholder: "310 555 0123", inputMode: "tel" },
];

type Draft = Record<ContactKind, { value: string; person: string }>;
const EMPTY: Draft = { email: { value: "", person: "" }, phone: { value: "", person: "" } };

/** The address as saved, the number the way people read it. */
function shown(c: ClientContact): string {
  return c.kind === "phone" ? phoneText(c.value) : c.value;
}

function KindIcon({ kind }: { kind: ContactKind }) {
  const Icon = kind === "email" ? Mail : Phone;
  return <Icon className="h-3.5 w-3.5" aria-hidden />;
}

/** The value, then whose it is in brackets. A number or a name moves to the next line whole instead of splitting at a space. */
function ContactText({ contact, dimPerson }: { contact: ClientContact; dimPerson?: boolean }) {
  const whole = (text: string) => text.replace(/ /g, "\u00a0");
  const person = contact.person ? ` (${whole(contact.person)})` : "";
  return (
    <>
      {whole(shown(contact))}
      {dimPerson && person ? <span className="text-ink-3">{person}</span> : person}
    </>
  );
}

/** The email addresses and phone numbers of a client, on one line under the project name. */
export function ContactsLine({ contacts, canEdit, onEdit }: { contacts: ClientContact[] | null | undefined; canEdit: boolean; onEdit: () => void }) {
  // Null before the contacts table exists, and missing in an older payload.
  if (!contacts) return null;
  const last = contacts.at(-1);
  if (!last && !canEdit) return null;
  const item = "flex min-w-0 items-start gap-1";
  const content = (c: ClientContact) => (
    <>
      <span className="mt-[3px] shrink-0">
        <KindIcon kind={c.kind} />
      </span>
      {/* A long address breaks inside the line instead of pushing a phone screen sideways. */}
      <span className="min-w-0 break-words">
        <ContactText contact={c} />
      </span>
    </>
  );
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ink-3">
      {contacts.slice(0, -1).map((c) => (
        <span key={c.id} className={item}>
          {content(c)}
        </span>
      ))}
      {/* The button shares a box with the last contact, so it never wraps onto a line by itself. */}
      <span className={item}>
        {last ? content(last) : null}
        {canEdit ? (
          // One button for the link and for the pencil. It stays the same element when the first contact arrives,
          // so the focus finds its way back to it when the dialog closes. As a pencil it looks like an IconButton,
          // pulled in so the line stays as tall as its text.
          <Button
            variant={last ? "ghost" : "link"}
            size="sm"
            aria-label={last ? "Edit contacts" : undefined}
            title={last ? "Edit contacts" : undefined}
            className={last ? "-my-1.5 w-8 shrink-0 !px-0 !text-ink-3 hover:!text-ink" : undefined}
            onClick={onEdit}
          >
            {last ? <Pencil className="h-3.5 w-3.5" /> : "Add email or phone"}
          </Button>
        ) : null}
      </span>
    </div>
  );
}

/** Add and remove contacts one at a time. Every change is saved the moment it is made. */
export function ContactsDialog({ open, onClose, projectId, contacts, onChanged }: { open: boolean; onClose: () => void; projectId: string; contacts: ClientContact[]; onChanged: () => void }) {
  const toast = useToast();
  const labelId = useId();
  const [list, setList] = useState<ClientContact[]>(contacts);
  // Rows that were removed here. A row leaves at once and comes back only when its call fails.
  const [gone, setGone] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [adding, setAdding] = useState<Record<ContactKind, boolean>>({ email: false, phone: false });
  const [closing, setClosing] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const valueInput = { email: emailInput, phone: phoneInput };
  // Calls run one after another, so the list one returns is never older than the list before it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // The list the last call returned, and the contacts the page behind held at that moment.
  const latest = useRef<{ list: ClientContact[]; over: ClientContact[] } | null>(null);
  const page = useRef(contacts);
  page.current = contacts;
  const saving = useRef<Partial<Record<ContactKind, Promise<boolean>>>>({});

  useEffect(() => {
    if (!open) return;
    // Opened again before the page behind has reloaded: what the last call returned is the newer list.
    setList(latest.current?.over === contacts ? latest.current.list : contacts);
    setDraft(EMPTY);
    // Not on every background refresh of the project, which would wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  function inOrder<T>(call: () => Promise<T>): Promise<T> {
    const result = queue.current.then(call, call);
    queue.current = result.catch(() => {});
    return result;
  }

  function took(next: ClientContact[]) {
    setList(next);
    latest.current = { list: next, over: page.current };
    onChanged();
  }

  /** True when the contact was saved. A second press while one is on its way gets the answer of the first. */
  function add(kind: ContactKind): Promise<boolean> {
    return (saving.current[kind] ??= save(kind).finally(() => {
      saving.current[kind] = undefined;
    }));
  }

  async function save(kind: ContactKind): Promise<boolean> {
    const value = draft[kind].value.trim();
    if (!value) {
      valueInput[kind].current?.focus();
      return false;
    }
    setAdding((a) => ({ ...a, [kind]: true }));
    try {
      took(await inOrder(() => rpc<ClientContact[]>("addClientContact", { project_id: projectId, kind, value, person: draft[kind].person.trim() || null })));
      setDraft((d) => ({ ...d, [kind]: EMPTY[kind] }));
      return true;
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
      return false;
    } finally {
      setAdding((a) => ({ ...a, [kind]: false }));
      // Ready for the next one, or for fixing this one.
      valueInput[kind].current?.focus();
    }
  }

  async function remove(c: ClientContact, button: HTMLButtonElement) {
    // The button leaves with its row. The keyboard focus moves to the row that takes its place, so it stays in the dialog.
    if (document.activeElement === button) {
      const row = button.closest("li");
      const near = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLButtonElement>("button");
      (near ?? valueInput[c.kind].current)?.focus();
    }
    setGone((ids) => [...ids, c.id]);
    try {
      took(await inOrder(() => rpc<ClientContact[]>("removeClientContact", { project_id: projectId, contact_id: c.id })));
    } catch (err) {
      setGone((ids) => ids.filter((id) => id !== c.id));
      toast((err as Error).message, { tone: "error" });
    }
  }

  async function done() {
    // An address that was typed but not added yet is saved on the way out, so Done never throws it away.
    const typed = KINDS.filter((k) => draft[k.kind].value.trim());
    if (!typed.length) return onClose();
    setClosing(true);
    let saved = true;
    for (const k of typed) saved = saved && (await add(k.kind));
    setClosing(false);
    if (saved) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Client contacts"
      footer={
        <Button variant="primary" busy={closing} onClick={done}>
          Done
        </Button>
      }
    >
      <div className="space-y-5">
        {KINDS.map((k) => {
          const rows = list.filter((c) => c.kind === k.kind && !gone.includes(c.id));
          const set = (part: Partial<Draft[ContactKind]>) => setDraft((d) => ({ ...d, [k.kind]: { ...d[k.kind], ...part } }));
          const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key !== "Enter" || composing(e)) return;
            e.preventDefault();
            add(k.kind);
          };
          return (
            <div key={k.kind} role="group" aria-labelledby={`${labelId}${k.kind}`}>
              {/* Not a Field: that is a label element, and a click on it would press the first button inside. */}
              <span id={`${labelId}${k.kind}`} className="mb-1 block text-[13px] font-medium text-ink-2">
                {k.label}
              </span>
              {rows.length ? (
                <ul className="mb-1.5">
                  {rows.map((c) => (
                    <li key={c.id} className="flex items-start gap-2 text-sm">
                      <span className="flex h-8 shrink-0 items-center text-ink-3">
                        <KindIcon kind={c.kind} />
                      </span>
                      <span className="min-w-0 flex-1 break-words py-1.5">
                        <ContactText contact={c} dimPerson />
                      </span>
                      <IconButton label={`Remove ${shown(c)}`} onClick={(e) => remove(c, e.currentTarget)}>
                        <X className="h-4 w-4" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              ) : null}
              {/* On a phone the address gets the full width and the name shares a row with Add. */}
              <div className="flex flex-wrap gap-2">
                <Input
                  ref={valueInput[k.kind]}
                  className="min-w-0 basis-full sm:flex-[3]"
                  aria-label={k.field}
                  placeholder={k.placeholder}
                  inputMode={k.inputMode}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={draft[k.kind].value}
                  onChange={(e) => set({ value: e.target.value })}
                  onKeyDown={onEnter}
                />
                <Input className="min-w-0 flex-1 sm:flex-[2]" aria-label="Name" placeholder="Name (optional)" maxLength={80} autoComplete="off" value={draft[k.kind].person} onChange={(e) => set({ person: e.target.value })} onKeyDown={onEnter} />
                <Button size="sm" className="!h-9" busy={adding[k.kind]} onClick={() => add(k.kind)}>
                  Add
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
