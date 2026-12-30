"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Mail, Pencil, Phone, Trash2 } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { phoneText } from "@/lib/client/format";
import { missingInContact } from "@/lib/client/newContact";
import { sameTry, type Try } from "@/lib/client/tries";
import type { ClientContact, ContactKind } from "@/lib/types";
import { AnswerRow, useAnswered } from "./InPlace";
import { Button, Field, Fold, IconButton, Input, Modal, Restored, composing, cx, useToast } from "./ui";

/** A removal goes to the server once the line with Undo has left. That line stays for 8 seconds, see InPlace. */
const REMOVE_MS = 8050;
/** How long a window that has saved waits for the page behind it. A page that does not answer holds nobody. */
const BEHIND_MS = 3000;

const KINDS: { kind: ContactKind; label: string; field: string; placeholder: string; inputMode: "email" | "tel" }[] = [
  { kind: "email", label: "Email", field: "Email address", placeholder: "name@example.com", inputMode: "email" },
  { kind: "phone", label: "Phone", field: "Phone number", placeholder: "310 555 0123", inputMode: "tel" },
];

type Draft = Record<ContactKind, string>;
const EMPTY: Draft = { email: "", phone: "" };
const NO_ERROR: Record<ContactKind, string | null> = { email: null, phone: null };

// Whether the dialog should open with only what a contact needs, set by the link "Add contact". Every screen that shows
// the line also shows the dialog, so the two agree without each screen passing it along.
let toAdd = false;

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

/** The value, then whose it is in brackets, unless that is the client itself. A number or a name moves to the next line whole instead of splitting at a space. */
function ContactText({ contact, client, dimPerson }: { contact: ClientContact; client: string; dimPerson?: boolean }) {
  const whole = (text: string) => text.replace(/ /g, "\u00a0");
  const same = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const person = contact.person && same(contact.person) !== same(client) ? ` (${whole(contact.person)})` : "";
  return (
    <>
      {whole(shown(contact))}
      {dimPerson && person ? <span className="text-ink-3">{person}</span> : person}
    </>
  );
}

/** The email addresses and phone numbers of a client, on one line under the name. */
export function ContactsLine({ contacts, client, canEdit, onEdit, user, flow }: { contacts: ClientContact[] | null | undefined; client: string; canEdit: boolean; onEdit: () => void; /** On the User's own page a number calls and an address writes. */ user?: boolean; /** At a desk each contact flows on in the line it stands in, and wraps by itself. */ flow?: boolean }) {
  // Null before the contacts table exists, and missing in an older payload.
  if (!contacts) return null;
  const last = contacts.at(-1);
  if (!last && !canEdit) return null;
  const add = (
    <Button variant="link" size="sm" className="pointer-coarse:!h-11"
      onClick={() => {
        toAdd = true;
        onEdit();
      }}
    >
      Add contact
    </Button>
  );
  if (!last) return add;
  const item = "flex min-w-0 items-start gap-1 pointer-coarse:min-h-11 pointer-coarse:items-center";
  const content = (c: ClientContact) => (user ? <a href={href(c)} className="btn flex min-w-0 items-start gap-1 text-accent hover:underline pointer-coarse:min-h-11 pointer-coarse:items-center">{inside(c)}</a> : inside(c));
  const inside = (c: ClientContact) => (
    <>
      <span className="mt-[3px] shrink-0 pointer-coarse:mt-0">
        <KindIcon kind={c.kind} />
      </span>
      {/* A long address breaks inside the line instead of pushing a phone screen sideways. */}
      <span className="min-w-0 break-words">
        <ContactText contact={c} client={client} />
      </span>
    </>
  );
  return (
    <div className={cx("mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-note-up text-ink-3 pointer-coarse:mt-0 pointer-coarse:gap-y-0", flow && "lg:contents")}>
      {contacts.slice(0, -1).map((c) => (
        <span key={c.id} className={item}>
          {content(c)}
        </span>
      ))}
      {/* The button shares a box with the last contact, so it never wraps onto a line by itself. */}
      <span className={item}>
        {content(last)}
        {canEdit && !user ? (
          // It looks like an IconButton, pulled in so the line stays as tall as its text.
          <Button variant="ghost" size="sm" aria-label="Edit contacts" title="Edit contacts" className={cx("-my-1.5 w-8 shrink-0 pointer-coarse:my-0 pointer-coarse:w-11 !px-0 !text-ink-3 hover:!text-ink", flow && "lg:hidden")} onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ) : null}
        {canEdit && !user && flow ? (
          // In the line of the name it would stand beside or under the pencil of the client. So it says what it is, as "Add contact" does there.
          <Button variant="link" size="sm" className="ml-2 shrink-0 pointer-coarse:!h-11 max-lg:hidden" onClick={onEdit}>
            Edit contacts
          </Button>
        ) : null}
      </span>
      {/* The next one, an inspector or a lender, is added the same way as the first. */}
      {canEdit && user ? add : null}
    </div>
  );
}

/**
 * Add and remove contacts one at a time. What is typed stays in the field until it is saved: closing the
 * dialog keeps it, and so does a save that fails. A removal waits while Undo shows, and goes out at once when
 * the dialog closes, the page is left, or another contact is added.
 */
export function ContactsDialog({ open, onClose, projectId, client, contacts, onChanged, onRename, past }: { open: boolean; onClose: () => void; projectId: string; client: string; contacts: ClientContact[]; /** Resolves once the page shows what was saved. */ onChanged: () => Promise<unknown>; /** For the User, who has no other place to correct the name. Saves it, and resolves once the page shows it. */ onRename?: (name: string) => Promise<unknown>; /** The button beside Done. Its move is made once everything typed here is saved. */ past?: (how: { busy: boolean; settle: () => Promise<boolean>; none: boolean }) => React.ReactNode }) {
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
  // Whose the new contact is: the client's, or somebody else's with one name for both fields.
  const [other, setOther] = useState(false);
  const [person, setPerson] = useState("");
  const [savedPerson, setSavedPerson] = useState<string | null>(null);
  const [lacks, setLacks] = useState<"name" | "value" | null>(null);
  const missing = () => missingInContact({ other, person, saved: savedPerson, ...draft });
  const [adding, setAdding] = useState<Record<ContactKind, boolean>>({ email: false, phone: false });
  // What went wrong, shown under the field it belongs to.
  const [problem, setProblem] = useState(NO_ERROR);
  const [closing, setClosing] = useState(false);
  // Opened by "Add contact": only the contacts, without the name of the client and the way to past clients.
  const [onlyAdd, setOnlyAdd] = useState(false);
  const [name, setName] = useState(client);
  // As it was when the dialog opened: the assistant may change it meanwhile, and an untouched field must not undo that.
  const [before, setBefore] = useState(client);
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const renamed = !!onRename && name.trim() !== before;
  const personInput = useRef<HTMLInputElement>(null);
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
  // An answer can get lost after the contact was saved. The next press is the same try then, and not a second contact.
  const tries = useRef<Partial<Record<ContactKind, Try>>>({});
  // Done waits for this a moment, so the page behind does not still say there is no number.
  const shownBehind = useRef<Promise<unknown>>(Promise.resolve());

  // Words typed about a contact at an earlier time stand here again.
  const [restored, setRestored] = useState(false);
  const typed = !!(draft.email.trim() || draft.phone.trim() || missing());
  // Before the window is seen, so it never shows the other title first.
  useLayoutEffect(() => {
    if (!open) return;
    setOnlyAdd(toAdd);
    setRestored(typed);
    // Only as it opens. Later the words are those being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    // The choice goes back to the client as the window closes too, so the next one does not open with a name field that folds away.
    // What was typed and not saved is still there.
    if (!draft.email.trim() && !draft.phone.trim() && !missing()) {
      setOther(false);
      if (person.trim() === savedPerson) setPerson("");
      setSavedPerson(null);
    }
    if (!open) return;
    // Opened again before the page behind has reloaded: what the last call returned is the newer list.
    setList(latest.current?.over === contacts ? latest.current.list : contacts);
    setProblem(NO_ERROR);
    setLacks(null);
    setName(client);
    setBefore(client);
    setNameProblem(null);
    // The dialog itself puts the focus in its first field, for the User the name. "Add contact" means the email.
    if (toAdd) emailInput.current?.focus();
    toAdd = false;
    // Not on every background refresh of the project, which would wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  function clearTyped() {
    setDraft(EMPTY);
    setOther(false);
    setPerson("");
    setSavedPerson(null);
    setLacks(null);
    setProblem(NO_ERROR);
  }
  // What was typed belongs to one client. It is cleared for another, never by closing the dialog.
  useEffect(clearTyped, [projectId]);

  function inOrder<T>(call: () => Promise<T>): Promise<T> {
    const result = queue.current.then(call, call);
    queue.current = result.catch(() => {});
    return result;
  }

  function took(next: ClientContact[]) {
    setList(next);
    latest.current = { list: next, over: page.current };
    shownBehind.current = onChanged();
  }

  /** True when the contact was saved. A second press while one is on its way gets the answer of the first. */
  function add(kind: ContactKind): Promise<boolean> {
    return (saving.current[kind] ??= save(kind).finally(() => {
      saving.current[kind] = undefined;
    }));
  }

  /** Says what is still missing, at its field. */
  function ask(what: "name" | "value"): false {
    setLacks(what);
    (what === "name" ? personInput : emailInput).current?.focus();
    return false;
  }

  async function save(kind: ContactKind): Promise<boolean> {
    const value = draft[kind].trim();
    if (!value) {
      valueInput[kind].current?.focus();
      return false;
    }
    const whose = other ? person.trim() : null;
    if (whose === "") return ask("name");
    setAdding((a) => ({ ...a, [kind]: true }));
    setProblem((e) => ({ ...e, [kind]: null }));
    // What was removed is really gone first, so the same address can be typed again and a full card has room.
    sendRemovals();
    const what = { project_id: projectId, kind, value, person: whose };
    const { id } = (tries.current[kind] = sameTry(tries.current[kind], what));
    try {
      took(await inOrder(() => rpc<ClientContact[]>("addClientContact", { ...what, id })));
      tries.current[kind] = undefined;
      setDraft((d) => ({ ...d, [kind]: "" }));
      if (whose) setSavedPerson(whose);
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
    if (!closing && (await settle())) onClose();
  }

  /** Saves everything typed here. False when something did not go through, which then stands under its field. */
  async function settle(): Promise<boolean> {
    const lack = missing();
    if (lack) return ask(lack);
    if (renamed && !(await rename())) return false;
    // An address that was typed but not added yet is saved on the way out, so Done never throws it away.
    const typed = KINDS.filter((k) => draft[k.kind].trim());
    if (!typed.length) return true;
    setClosing(true);
    let saved = true;
    for (const k of typed) saved = saved && (await add(k.kind));
    if (saved) await Promise.race([shownBehind.current, new Promise((over) => window.setTimeout(over, BEHIND_MS))]);
    // A name typed before the client was chosen belongs to nobody then. It does not come back in the next window.
    if (saved && !other) setPerson("");
    setClosing(false);
    return saved;
  }

  async function rename(): Promise<boolean> {
    let failed = name.trim() ? null : "Enter the client name.";
    if (!failed) {
      setClosing(true);
      setNameProblem(null);
      failed = await onRename!(name.trim()).then(() => null, (err: Error) => err.message);
      setClosing(false);
    }
    setNameProblem(failed);
    if (failed) nameInput.current?.focus();
    else setBefore(name.trim());
    return !failed;
  }

  /** One of this kind is saved already, so another one may follow. */
  const more = (kind: ContactKind) => answered.list.some((c) => c.kind === kind);

  return (
    <Modal
      open={open}
      // On its way, the new name of the client waits for the answer: refused, it stands here and says why.
      onClose={closing ? () => {} : onClose}
      // Closing the window loses nothing typed about a contact, leaving the page does. A new name of the client is kept nowhere.
      losing={closing ? false : asksToLeave({ words: renamed })}
      onDiscard={() => {
        clearTyped();
        onClose();
      }}
      title={onlyAdd ? "Add contact" : onRename ? "Edit client" : "Client contacts"}
      footer={
        // With something typed, the one button saves it and closes. That is the whole of adding a contact.
        // It also shows that the first contact of a kind, sent with Enter, is on its way.
        <>
        {onlyAdd ? null : past?.({ busy: closing, settle, none: answered.list.length === 0 })}
        <Button variant="primary" busy={closing || KINDS.some((k) => adding[k.kind] && !more(k.kind))} onClick={done}>
          {closing || renamed || missing() || KINDS.some((k) => draft[k.kind].trim()) ? "Save" : "Done"}
        </Button>
        </>
      }
    >
      <div className="space-y-5">
        {restored && typed ? <Restored onClear={clearTyped} /> : null}
        {onRename && !onlyAdd ? (
          <Field label="Client name" error={nameProblem}>
            <Input
              ref={nameInput}
              value={name}
              maxLength={80}
              autoComplete="off"
              enterKeyHint="done"
              aria-invalid={nameProblem ? true : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setNameProblem(null);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || composing(e)) return;
                e.preventDefault();
                void done();
              }}
            />
          </Field>
        ) : null}
        <div>
          <span id={`${labelId}whose`} className="mb-1 block text-note font-medium text-ink-2">
            Whose is the new contact?
          </span>
          <div role="radiogroup" aria-labelledby={`${labelId}whose`} className="grid grid-cols-2 rounded-md border border-control bg-white p-0.5">
            {[false, true].map((someone) => (
              <button
                key={String(someone)}
                type="button"
                role="radio"
                aria-checked={other === someone}
                className={cx("btn min-h-8 min-w-0 rounded px-2 py-1 text-read leading-tight [overflow-wrap:anywhere] pointer-coarse:min-h-10", other === someone ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-black/5")}
                onClick={() => {
                  setOther(someone);
                  setLacks(null);
                }}
              >
                {someone ? "Someone else" : client}
              </button>
            ))}
          </div>
          {/* One name for the email and the phone number. */}
          <Fold open={other} enter>
            <div className="pt-3">
              <Field label="Name" error={lacks === "name" ? "Enter the name." : null}>
                <Input
                  data-kept="page"
                  ref={personInput}
                  autoFocus
                  value={person}
                  maxLength={80}
                  autoComplete="off"
                  enterKeyHint="done"
                  aria-invalid={lacks === "name" ? true : undefined}
                  onChange={(e) => {
                    setPerson(e.target.value);
                    setLacks(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || composing(e)) return;
                    e.preventDefault();
                    if (person.trim()) void done();
                    else ask("name");
                  }}
                />
              </Field>
            </div>
          </Fold>
        </div>
        {KINDS.map((k) => {
          const rows = answered.list.filter((c) => c.kind === k.kind);
          const wrong = problem[k.kind] ?? (lacks === "value" && k.kind === "email" ? "Enter an email or a phone number." : null);
          const set = (value: string) => {
            setDraft((d) => ({ ...d, [k.kind]: value }));
            setLacks(null);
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
              <span id={`${labelId}${k.kind}`} className="mb-1 block text-note font-medium text-ink-2">
                {k.label}
              </span>
              {rows.length ? (
                <ul className="mb-1.5">
                  {rows.map((c) => (
                    <AnswerRow key={c.id} as="li" answered={answered} row={c} receiptClassName="!py-1.5">
                      {() => (
                        <div className="flex items-start gap-2 text-read">
                          <span className="flex h-8 shrink-0 items-center text-ink-3">
                            <KindIcon kind={c.kind} />
                          </span>
                          <span className="min-w-0 flex-1 break-words py-1.5">
                            <ContactText contact={c} client={client} dimPerson />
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
              <div className="flex gap-2">
                <Input
                  data-kept="page"
                  ref={valueInput[k.kind]}
                  className="min-w-0 flex-1"
                  aria-label={k.field}
                  placeholder={k.placeholder}
                  inputMode={k.inputMode}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  aria-invalid={wrong ? true : undefined}
                  value={draft[k.kind]}
                  onChange={(e) => set(e.target.value)}
                  onKeyDown={onEnter}
                />
                {more(k.kind) ? (
                  <Button size="sm" className="!h-9 pointer-coarse:!h-11" busy={adding[k.kind]} onClick={() => add(k.kind)}>
                    Add
                  </Button>
                ) : null}
              </div>
              {wrong ? (
                <p role="alert" className="mt-1.5 text-read-sm text-bad">
                  {wrong}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
