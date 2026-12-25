"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Mail, Pencil, Phone, Trash2 } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { phoneText } from "@/lib/client/format";
import type { ClientContact, ContactKind } from "@/lib/types";
import { AnswerRow, useAnswered } from "./InPlace";
import { Button, IconButton, Input, Modal, composing, useToast } from "./ui";

/** A removal goes to the server once the line with Undo has left. That line stays for 8 seconds, see InPlace. */
const REMOVE_MS = 8050;

const KINDS: { kind: ContactKind; label: string; field: string; placeholder: string; inputMode: "email" | "tel" }[] = [
  { kind: "email", label: "Email", field: "Email address", placeholder: "name@example.com", inputMode: "email" },
  { kind: "phone", label: "Phone", field: "Phone number", placeholder: "310 555 0123", inputMode: "tel" },
];

type Draft = Record<ContactKind, { value: string; person: string }>;
const EMPTY: Draft = { email: { value: "", person: "" }, phone: { value: "", person: "" } };
const NO_ERROR: Record<ContactKind, string | null> = { email: null, phone: null };

// Which field the dialog should open on, set by the link that was pressed. Every screen that shows the
// line also shows the dialog, so the two agree without each screen passing it along.
let wanted: ContactKind | null = null;

/** The address as saved, the number the way people read it. */
function shown(c: ClientContact): string {
  return c.kind === "phone" ? phoneText(c.value) : c.value;
}

/** What a tap on it opens: the phone's own dialer, or a new email. */
function href(c: ClientContact): string {
  return c.kind === "phone" ? `tel:${c.value.replace(/[^\d+*#]/g, "")}` : `mailto:${encodeURIComponent(c.value).replace(/%40/g, "@")}`;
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

export interface PhoneOffer {
  projectId: string;
  phone: string;
  /** Resolves once the page shows the saved number. */
  onSaved: () => Promise<unknown> | void;
}

/** Saves the number with one tap, by the same call as the dialog. It is taken off again with the pencil, like any other. */
function SavePhone({ projectId, phone, onSaved }: PhoneOffer) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setProblem(null);
    try {
      await rpc<ClientContact[]>("addClientContact", { project_id: projectId, kind: "phone", value: phone, person: null });
      await onSaved();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="link" size="sm" className="tabular-nums pointer-coarse:!h-11" busy={busy} onClick={() => void save()}>
        Save {phoneText(phone)}
      </Button>
      {problem ? (
        <p role="alert" className="w-full pb-1 text-[13px] text-bad">
          {problem}
        </p>
      ) : null}
    </>
  );
}

/** The email addresses and phone numbers of a client, on one line under the project name. */
export function ContactsLine({ contacts, canEdit, onEdit, reach, offer }: { contacts: ClientContact[] | null | undefined; canEdit: boolean; onEdit: () => void; /** A number calls and an address writes. */ reach?: boolean; /** The number the client gave in a conversation, while the card has none. */ offer?: PhoneOffer | null }) {
  // Null before the contacts table exists, and missing in an older payload.
  if (!contacts) return null;
  const last = contacts.at(-1);
  if (!last && !canEdit) return null;
  // What it says about a save that failed belongs to one client and one number.
  const save = offer && canEdit ? <SavePhone key={`${offer.projectId}${offer.phone}`} {...offer} /> : null;
  if (!last)
    // One press picks the kind, so the dialog opens on the right field with the right keyboard.
    return (
      // On a phone the line is as tall as a finger needs, so no tap here lands on the line above.
      <div className="mt-0.5 flex flex-wrap gap-x-4 text-[13px] pointer-coarse:mt-0 pointer-coarse:min-h-11">
        {KINDS.map((k) => (
          <Button
            key={k.kind}
            variant="link"
            size="sm"
            className="pointer-coarse:!h-11"
            onClick={() => {
              wanted = k.kind;
              onEdit();
            }}
          >
            Add {k.label.toLowerCase()}
          </Button>
        ))}
        {save}
      </div>
    );
  const item = "flex min-w-0 items-start gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center";
  const content = (c: ClientContact) => (reach ? <a href={href(c)} className="btn flex min-w-0 items-start gap-1 text-accent hover:underline pointer-coarse:min-h-11 pointer-coarse:items-center">{inside(c)}</a> : inside(c));
  const inside = (c: ClientContact) => (
    <>
      <span className="mt-[3px] shrink-0 pointer-coarse:mt-0">
        <KindIcon kind={c.kind} />
      </span>
      {/* A long address breaks inside the line instead of pushing a phone screen sideways. */}
      <span className="min-w-0 break-words">
        <ContactText contact={c} />
      </span>
    </>
  );
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ink-3 pointer-coarse:mt-0 pointer-coarse:gap-y-0">
      {contacts.slice(0, -1).map((c) => (
        <span key={c.id} className={item}>
          {content(c)}
        </span>
      ))}
      {/* The button shares a box with the last contact, so it never wraps onto a line by itself. */}
      <span className={item}>
        {content(last)}
        {canEdit ? (
          // It looks like an IconButton, pulled in so the line stays as tall as its text.
          <Button variant="ghost" size="sm" aria-label="Edit contacts" title="Edit contacts" className="-my-1.5 w-8 shrink-0 pointer-coarse:my-0 pointer-coarse:w-11 !px-0 !text-ink-3 hover:!text-ink" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </span>
      {save}
    </div>
  );
}

/**
 * Add and remove contacts one at a time. What is typed stays in the field until it is saved: closing the
 * dialog keeps it, and so does a save that fails. A removal waits while Undo shows, and goes out at once when
 * the dialog closes, the page is left, or another contact is added.
 */
export function ContactsDialog({ open, onClose, projectId, contacts, onChanged }: { open: boolean; onClose: () => void; projectId: string; contacts: ClientContact[]; onChanged: () => void }) {
  const labelId = useId();
  const [list, setList] = useState<ClientContact[]>(contacts);
  const toast = useToast();
  // Rows whose removal was sent. One comes back only when its call fails.
  const [gone, setGone] = useState<string[]>([]);
  const answered = useAnswered(list.filter((c) => !gone.includes(c.id)));
  // Removals that still wait for Undo.
  const waiting = useRef(new Map<string, { timer: number; contact: ClientContact }>());
  const isOpen = useRef(open);
  isOpen.current = open;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [adding, setAdding] = useState<Record<ContactKind, boolean>>({ email: false, phone: false });
  // What went wrong, shown under the field it belongs to.
  const [problem, setProblem] = useState(NO_ERROR);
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
    setProblem(NO_ERROR);
    // The dialog itself puts the focus in its first field. The link that opened it may have asked for the other one.
    if (wanted) valueInput[wanted].current?.focus();
    wanted = null;
    // Not on every background refresh of the project, which would wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  // What was typed belongs to one client. It is cleared for another, never by closing the dialog.
  useEffect(() => setDraft(EMPTY), [projectId]);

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
    setProblem((e) => ({ ...e, [kind]: null }));
    // What was removed is really gone first, so the same address can be typed again and a full card has room.
    sendRemovals();
    try {
      took(await inOrder(() => rpc<ClientContact[]>("addClientContact", { project_id: projectId, kind, value, person: draft[kind].person.trim() || null })));
      setDraft((d) => ({ ...d, [kind]: EMPTY[kind] }));
      return true;
    } catch (err) {
      setProblem((e) => ({ ...e, [kind]: (err as Error).message }));
      return false;
    } finally {
      setAdding((a) => ({ ...a, [kind]: false }));
      // Ready for the next one, or for fixing this one.
      valueInput[kind].current?.focus();
    }
  }

  function remove(c: ClientContact, button: HTMLButtonElement) {
    // The button leaves with its row. The keyboard focus moves to the row that takes its place, so it stays in the dialog.
    if (document.activeElement === button) {
      const row = button.closest("li");
      const near = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLButtonElement>("button");
      (near ?? valueInput[c.kind].current)?.focus();
    }
    setProblem((e) => (e[c.kind] ? { ...e, [c.kind]: null } : e));
    answered.hold(c);
    answered.settle(c.id, `Removed ${shown(c)}.`, async () => {
      window.clearTimeout(waiting.current.get(c.id)?.timer);
      waiting.current.delete(c.id);
    });
    waiting.current.set(c.id, { contact: c, timer: window.setTimeout(() => void sendRemoval(c), REMOVE_MS) });
  }

  async function sendRemoval(c: ClientContact) {
    window.clearTimeout(waiting.current.get(c.id)?.timer);
    waiting.current.delete(c.id);
    setGone((ids) => [...ids, c.id]);
    try {
      took(await inOrder(() => rpc<ClientContact[]>("removeClientContact", { project_id: c.project_id, contact_id: c.id }, { keepalive: true })));
    } catch (err) {
      setGone((ids) => ids.filter((id) => id !== c.id));
      answered.release(c.id);
      if (isOpen.current) setProblem((e) => ({ ...e, [c.kind]: (err as Error).message }));
      else toast(`${shown(c)} was not removed. ${(err as Error).message}`, { tone: "error" });
    }
  }

  /** Sends every removal that still waits. Its line stays a moment longer, without Undo. */
  function sendRemovals() {
    for (const { contact } of Array.from(waiting.current.values())) {
      answered.settle(contact.id, `Removed ${shown(contact)}.`);
      void sendRemoval(contact);
    }
  }
  const leave = useRef(sendRemovals);
  leave.current = sendRemovals;
  // Leaving loses no removal: not by closing the dialog, not by going to another screen, not by closing the tab.
  useEffect(() => {
    if (!open) leave.current();
  }, [open]);
  useEffect(() => {
    const now = () => leave.current();
    window.addEventListener("pagehide", now);
    return () => {
      window.removeEventListener("pagehide", now);
      now();
    };
  }, []);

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
        // With something typed, the one button saves it and closes. That is the whole of adding a contact.
        <Button variant="primary" busy={closing} onClick={done}>
          {KINDS.some((k) => draft[k.kind].value.trim()) ? "Save" : "Done"}
        </Button>
      }
    >
      <div className="space-y-5">
        {KINDS.map((k) => {
          const rows = answered.list.filter((c) => c.kind === k.kind);
          const set = (part: Partial<Draft[ContactKind]>) => {
            setDraft((d) => ({ ...d, [k.kind]: { ...d[k.kind], ...part } }));
            setProblem((e) => (e[k.kind] ? { ...e, [k.kind]: null } : e));
          };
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
                    <AnswerRow key={c.id} as="li" answered={answered} row={c} receiptClassName="!py-1.5">
                      {() => (
                        <div className="flex items-start gap-2 text-sm">
                          <span className="flex h-8 shrink-0 items-center text-ink-3">
                            <KindIcon kind={c.kind} />
                          </span>
                          <span className="min-w-0 flex-1 break-words py-1.5">
                            <ContactText contact={c} dimPerson />
                          </span>
                          <IconButton label={`Remove ${shown(c)}`} onClick={(e) => remove(c, e.currentTarget)}>
                            <Trash2 className="h-4 w-4" />
                          </IconButton>
                        </div>
                      )}
                    </AnswerRow>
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
                  enterKeyHint="done"
                  aria-invalid={problem[k.kind] ? true : undefined}
                  value={draft[k.kind].value}
                  onChange={(e) => set({ value: e.target.value })}
                  onKeyDown={onEnter}
                />
                <Input className="min-w-0 flex-1 sm:flex-[2]" aria-label="Name" placeholder="Name (optional)" maxLength={80} autoComplete="off" value={draft[k.kind].person} onChange={(e) => set({ person: e.target.value })} onKeyDown={onEnter} />
                <Button size="sm" className="!h-9 pointer-coarse:!h-11" busy={adding[k.kind]} onClick={() => add(k.kind)}>
                  Add
                </Button>
              </div>
              {problem[k.kind] ? (
                <p role="alert" className="mt-1.5 text-[13px] text-bad">
                  {problem[k.kind]}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
