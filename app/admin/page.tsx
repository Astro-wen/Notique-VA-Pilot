"use client";
import { useId, useState } from "react";
import Link from "next/link";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import { rpc, type ApiError } from "@/lib/client/api";
import { phoneText } from "@/lib/client/format";
import type { AdminUser, Profile, ReachChannel, Role } from "@/lib/types";
import { Authed, useSession } from "@/components/Session";
import { UserMenu } from "@/components/UserMenu";
import { ADMIN_HELP, Coach } from "@/components/Coach";
import { Badge, Button, Card, composing, cx, ErrorNote, Field, Fold, IconButton, Input, Logo, Modal, Select, Spinner, useLoad } from "@/components/ui";

/* ---------- Words ---------- */

const ROLE_LABEL: Record<Role, string> = { agent: "User", va: "VA", admin: "Admin" };

const ZONES: [string, string][] = [
  ["America/Los_Angeles", "Pacific time"],
  ["America/Denver", "Mountain time"],
  ["America/Phoenix", "Arizona time"],
  ["America/Chicago", "Central time"],
  ["America/New_York", "Eastern time"],
  ["Pacific/Honolulu", "Hawaii time"],
  ["America/Anchorage", "Alaska time"],
  ["Asia/Taipei", "Taipei time"],
  ["Asia/Manila", "Manila time"],
];

/** "Pacific time" for America/Los_Angeles. A zone that is not on the list is named after its city. */
function zoneName(tz: string): string {
  return ZONES.find(([id]) => id === tz)?.[1] ?? `${(tz.split("/").pop() ?? tz).replace(/_/g, " ")} time`;
}

const CHANNEL: Record<ReachChannel, string> = { off: "Off", email: "Email", sms: "Text", both: "Email and text" };
const uses = (c: ReachChannel | undefined, kind: "email" | "sms") => c === kind || c === "both";
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

/** "Ana", "Ana and Ben", "Ana, Ben and Cy". */
function names(list: string[]): string {
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

interface Reach {
  email: boolean;
  sms: boolean;
}

/** Says which kind of message cannot go out yet, or nothing when all that is asked for can. */
function notConnected(reach: Reach | null, want: { email: boolean; sms: boolean }): string | null {
  if (!reach) return null;
  const email = want.email && !reach.email;
  const sms = want.sms && !reach.sms;
  if (email && sms) return "Email and text sending are not connected yet. Nothing goes out until they are.";
  if (email) return "Email sending is not connected yet. No emails go out until it is.";
  if (sms) return "Text sending is not connected yet. No texts go out until it is.";
  return null;
}

/* ---------- Small pieces ---------- */

/**
 * One dialog at a time per kind. `n` changes with every opening, so each one starts clean.
 * The dialogs sit side by side on the page, so each key also names its kind. With the same key on two of them,
 * one could stay on screen and never close.
 */
function useDialog<T>() {
  const [state, setState] = useState<{ value: T; open: boolean; n: number } | null>(null);
  return {
    value: state?.value ?? null,
    open: !!state?.open,
    n: state?.n ?? 0,
    show: (value: T) => setState((s) => ({ value, open: true, n: (s?.n ?? 0) + 1 })),
    close: () => setState((s) => (s ? { ...s, open: false } : s)),
  };
}

function ZoneSelect({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  const known = ZONES.some(([id]) => id === value);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      {ZONES.map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
      {known ? null : <option value={value}>{zoneName(value)}</option>}
    </Select>
  );
}

function ChannelSelect({ value, onChange }: { value: ReachChannel; onChange: (c: ReachChannel) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as ReachChannel)}>
      {(Object.keys(CHANNEL) as ReachChannel[]).map((c) => (
        <option key={c} value={c}>
          {CHANNEL[c]}
        </option>
      ))}
    </Select>
  );
}

/** What the person needs in order to sign in, ready to copy into a message. Notique does not send it. */
function SignInDetails({ email, password, passwordLabel }: { email: string; password: string; passwordLabel: string }) {
  const [copied, setCopied] = useState(false);
  const address = typeof window === "undefined" ? "/login" : `${window.location.origin}/login`;
  const rows: [string, string][] = [
    ["Sign in at", address],
    ["Email", email],
    [passwordLabel, password],
  ];
  async function copy() {
    const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // No clipboard access here (an address without https). The old way still works.
      const box = document.createElement("textarea");
      box.value = text;
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.appendChild(box);
      box.select();
      document.execCommand("copy");
      box.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }
  return (
    <div>
      <dl className="space-y-2 rounded-lg bg-page px-3.5 py-3 text-sm">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-ink-3">{k}</dt>
            <dd className={cx("select-all break-all", k === passwordLabel && "font-mono")}>{v}</dd>
          </div>
        ))}
      </dl>
      <Button variant="primary" className="mt-3" autoFocus icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={copy}>
        {copied ? "Copied" : "Copy sign-in details"}
      </Button>
    </div>
  );
}

const enterGuard = (e: React.KeyboardEvent) => {
  if (e.key === "Enter" && composing(e)) e.preventDefault();
};

/* ---------- Add ---------- */

function AddDialog({ open, onClose, people, onCreated }: { open: boolean; onClose: () => void; people: AdminUser[]; onCreated: (u: AdminUser, servedBy: string | null) => void }) {
  const formId = useId();
  const vas = people.filter((u) => u.role === "va");
  const agents = people.filter((u) => u.role === "agent");
  const [role, setRole] = useState<Role>("agent");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [timezone, setTimezone] = useState("America/Los_Angeles");
  const [password, setPassword] = useState("");
  // The only VA is the likely one. With several, the choice is made on purpose.
  const [assistant, setAssistant] = useState(vas.length === 1 ? vas[0].id : "");
  const [serves, setServes] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; email: string; password: string; unmatched: boolean } | null>(null);

  const missing = {
    name: !name.trim() ? "Enter a name." : null,
    email: !/^\S+@\S+\.\S+$/.test(email.trim()) ? "Enter an email address." : null,
    password: password.length < 8 ? "Use at least 8 characters." : null,
    assistant: role === "agent" && vas.length > 1 && !assistant ? "Choose an assistant, or No assistant yet." : null,
  };
  const emailTaken = failed && /email/i.test(failed) ? failed : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (Object.values(missing).some(Boolean)) return;
    setBusy(true);
    let created: Profile;
    try {
      // Company and time zone belong to a User. Nothing in the product reads them for a VA or an admin.
      created = await rpc<Profile>("adminCreateUser", { name, email, role, password, ...(role === "agent" ? { company, timezone } : {}) });
    } catch (err) {
      setFailed((err as Error).message);
      setBusy(false);
      return;
    }
    // The account exists from here on. A match that does not save is said so, and can be ticked on the page.
    const vaId = role === "agent" && assistant && assistant !== "none" ? assistant : null;
    const served = role === "va" ? serves : [];
    let unmatched = false;
    try {
      if (vaId) await rpc("adminSetAssignment", { va_id: vaId, agent_id: created.id, on: true });
      for (const id of served) await rpc("adminSetAssignment", { va_id: created.id, agent_id: id, on: true });
    } catch {
      unmatched = true;
    }
    onCreated({ ...created, assigned_agent_ids: unmatched ? [] : served, contact: null }, unmatched ? null : vaId);
    setDone({ name: created.name, email: created.email, password, unmatched });
    setBusy(false);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? `Send ${first(done.name)} the sign-in details` : "Add person"}
      footer={
        done ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" busy={busy}>
              Create account
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">The account is ready. Notique does not send this, so pass it on yourself.</p>
          <SignInDetails email={done.email} password={done.password} passwordLabel="Temporary password" />
          {done.unmatched ? <ErrorNote message="The account was created, but who they work with was not saved. Tick it under Who serves whom." /> : null}
        </div>
      ) : (
        <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
          <div role="radiogroup" aria-label="Role" className="grid grid-cols-3 gap-1 rounded-lg bg-page p-1">
            {(["agent", "va", "admin"] as Role[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)} className={cx("btn h-8 rounded-md text-[13px] font-medium pointer-coarse:h-11", role === r ? "bg-white text-ink shadow-sm" : "text-ink-2 hover:text-ink")}>
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          <Field label="Name" error={tried ? missing.name : null}>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Email" error={emailTaken ?? (tried ? missing.email : null)}>
            <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </Field>
          {role === "agent" ? (
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
              <Field label="Company" hint="Optional">
                <Input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Time zone" hint="Their 9:00 AM deadlines follow it.">
                <ZoneSelect value={timezone} onChange={setTimezone} />
              </Field>
            </div>
          ) : null}
          <Field label="Temporary password" hint="At least 8 characters." error={tried ? missing.password : null}>
            <Input className="font-mono" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
          {role === "agent" && vas.length > 0 ? (
            <Field label="Assistant" error={tried ? missing.assistant : null}>
              <Select value={assistant} onChange={(e) => setAssistant(e.target.value)}>
                {vas.length > 1 ? <option value="">Choose</option> : null}
                {vas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
                <option value="none">No assistant yet</option>
              </Select>
            </Field>
          ) : null}
          {role === "va" && agents.length > 0 ? (
            <fieldset>
              <legend className="mb-1 text-[13px] font-medium text-ink-2">Serves</legend>
              <div className="divide-y divide-line rounded-md border border-[#cfd3d8]">
                {agents.map((a) => (
                  <label key={a.id} className="flex h-10 cursor-pointer items-center gap-2.5 px-3 text-sm pointer-coarse:h-11">
                    <input type="checkbox" className="h-4 w-4 accent-[#0d0d0d]" checked={serves.includes(a.id)} onChange={(e) => setServes(e.target.checked ? [...serves, a.id] : serves.filter((id) => id !== a.id))} />
                    {a.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {failed && !emailTaken ? <ErrorNote message={failed} /> : null}
        </form>
      )}
    </Modal>
  );
}

/* ---------- Edit ---------- */

function EditDialog({ open, onClose, user, self, reach, onSaved }: { open: boolean; onClose: () => void; user: AdminUser; self: boolean; reach: Reach | null; onSaved: (u: AdminUser) => void }) {
  const formId = useId();
  const [name, setName] = useState(user.name);
  const [company, setCompany] = useState(user.company ?? "");
  const [timezone, setTimezone] = useState(user.timezone);
  const [role, setRole] = useState<Role>(user.role);
  const [phone, setPhone] = useState(user.contact?.phone ? phoneText(user.contact.phone) : "");
  const [notify, setNotify] = useState<ReachChannel>(user.contact?.notify ?? "off");
  const [brief, setBrief] = useState<ReachChannel>(user.contact?.brief ?? "off");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const isUser = user.role === "agent";
  const newRole = role !== user.role;
  // Company and time zone belong to a User, also to someone who is being made one here.
  const userFields = role === "agent";
  const texts = uses(notify, "sms") || uses(brief, "sms");
  const missing = {
    name: !name.trim() ? "Enter a name." : null,
    phone: isUser && !newRole && texts && !phone.trim() ? "Add a mobile number to send texts." : null,
  };
  const off = isUser && !newRole ? notConnected(reach, { email: uses(notify, "email") || uses(brief, "email"), sms: texts }) : null;
  const phoneRefused = failed && /mobile number/i.test(failed) ? failed : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (Object.values(missing).some(Boolean)) return;
    setBusy(true);
    try {
      let contact = user.contact ?? null;
      if (isUser && !newRole) contact = await rpc("adminSetContact", { user_id: user.id, phone, notify, brief });
      await rpc("adminUpdateUser", { user_id: user.id, name, ...(userFields ? { company, timezone } : {}), ...(newRole ? { role } : {}) });
      onSaved({ ...user, name: name.trim(), company: userFields ? company.trim() || null : user.company, timezone: userFields ? timezone : user.timezone, role, contact: newRole ? null : contact, assigned_agent_ids: newRole ? [] : user.assigned_agent_ids });
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Edit ${user.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" busy={busy}>
            {newRole ? `Save and make ${first(user.name)} ${role === "va" ? "a VA" : role === "admin" ? "an admin" : "a User"}` : "Save"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
        <Field label="Name" error={tried ? missing.name : null}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        {userFields ? (
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
            <Field label="Company" hint="Optional">
              <Input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Time zone" hint="Their 9:00 AM deadlines follow it.">
              <ZoneSelect value={timezone} onChange={setTimezone} />
            </Field>
          </div>
        ) : null}
        {isUser && !newRole ? (
          <div className="space-y-4 border-t border-line pt-4">
            <div>
              <h3 className="text-sm font-semibold">Reaching {first(user.name)}</h3>
              <p className="mt-0.5 text-[13px] text-ink-2">
                Turn these on only once {first(user.name)} has agreed to them. Emails go to {user.email}.
              </p>
            </div>
            <Field label="Mobile number" error={phoneRefused ?? (tried ? missing.phone : null)}>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="310 555 0123" inputMode="tel" autoComplete="off" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
              <Field label="Work ready, or a question" hint="Sent as it happens.">
                <ChannelSelect value={notify} onChange={setNotify} />
              </Field>
              <Field label="Morning brief" hint="Once a day, when something is waiting.">
                <ChannelSelect value={brief} onChange={setBrief} />
              </Field>
            </div>
            {off ? <p className="rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">{off}</p> : null}
          </div>
        ) : null}
        {self ? null : (
          <div className="space-y-2 border-t border-line pt-4">
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(["agent", "va", "admin"] as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
            {newRole ? (
              <p className="rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">
                {first(user.name)} gets the {role === "agent" ? "User" : role === "va" ? "VA" : "admin"} screens the next time they open Notique{user.role === "admin" ? "." : ", and is taken off Who serves whom."}
              </p>
            ) : null}
          </div>
        )}
        {failed && !phoneRefused ? <ErrorNote message={failed} /> : null}
      </form>
    </Modal>
  );
}

/* ---------- Reset password ---------- */

/** A password reset, as the three parts a dialog shows. Delete shows them too, when an account cannot be deleted. */
function usePasswordReset(user: AdminUser, onClose: () => void) {
  const formId = useId();
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const short = password.length < 8;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (short) return;
    setBusy(true);
    try {
      await rpc("adminResetPassword", { user_id: user.id, password });
      setDone(true);
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return {
    title: done ? `Send ${first(user.name)} the new password` : `Reset password for ${user.name}`,
    footer: done ? (
      <Button onClick={onClose}>Done</Button>
    ) : (
      <>
        <Button onClick={onClose}>Cancel</Button>
        {/* Its own key: when Delete hands over to this form, the button that was pressed must not become this one and submit. */}
        <Button key="change" type="submit" form={formId} variant="primary" busy={busy}>
          Change password
        </Button>
      </>
    ),
    body: done ? (
      <div className="space-y-3">
        <p className="text-sm text-ink-2">The old password no longer works. Notique does not send the new one, so pass it on yourself.</p>
        <SignInDetails email={user.email} password={password} passwordLabel="New password" />
      </div>
    ) : (
      <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
        <Field label="New password" hint="At least 8 characters." error={tried && short ? "Use at least 8 characters." : null}>
          <Input autoFocus className="font-mono" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
        {failed ? <ErrorNote message={failed} /> : null}
      </form>
    ),
  };
}

function ResetDialog({ open, onClose, user }: { open: boolean; onClose: () => void; user: AdminUser }) {
  const reset = usePasswordReset(user, onClose);
  return (
    <Modal open={open} onClose={onClose} title={reset.title} footer={reset.footer}>
      {reset.body}
    </Modal>
  );
}

/* ---------- Delete ---------- */

function DeleteDialog({ open, onClose, user, onDeleted }: { open: boolean; onClose: () => void; user: AdminUser; onDeleted: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // An account that holds client data or work history is never deleted. Asking again cannot change that,
  // so the dialog offers what does work, and does it here: one dialog, not one fading into the next.
  const [refused, setRefused] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const reset = usePasswordReset(user, onClose);
  async function remove() {
    setBusy(true);
    setFailed(null);
    try {
      await rpc("adminDeleteUser", { user_id: user.id });
      onDeleted(user.id);
      onClose();
    } catch (err) {
      if ((err as ApiError).status === 400) setRefused((err as Error).message);
      else setFailed((err as Error).message);
      setBusy(false);
    }
  }
  if (resetting) {
    return (
      <Modal open={open} onClose={onClose} title={reset.title} footer={reset.footer}>
        {reset.body}
      </Modal>
    );
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={refused ? `${user.name} cannot be deleted` : `Delete ${user.name}?`}
      footer={
        refused ? (
          <>
            <Button onClick={onClose}>Close</Button>
            <Button key="offer" variant="primary" onClick={() => setResetting(true)}>
              Reset password
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Keep account</Button>
            <Button variant="danger" busy={busy} onClick={remove}>
              Delete account for good
            </Button>
          </>
        )
      }
    >
      {refused ? (
        <p className="text-sm text-ink-2">{refused}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-2">{user.email} will not be able to sign in again. This cannot be undone.</p>
          {failed ? <ErrorNote message={failed} /> : null}
        </div>
      )}
    </Modal>
  );
}

/* ---------- Page ---------- */

/** A value in a row. On a phone, where the column headings are gone, it carries its own label. */
function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 text-[13px] text-ink-2">
      <span className="text-ink-3 sm:hidden">{label}: </span>
      {children}
    </div>
  );
}

// The last column is a fixed width, so the headings line up with the rows under them.
const USER_COLS = "sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_6.5rem_minmax(0,1fr)_12rem]";
const VA_COLS = "sm:grid-cols-[minmax(0,1.5fr)_minmax(0,2.5fr)_12rem]";
const ADMIN_COLS = "sm:grid-cols-[minmax(0,1fr)_12rem]";
const ROW = "grid grid-cols-1 items-center gap-x-4 gap-y-1 px-4 py-3";
const HEAD = "hidden border-b border-line px-4 py-2 text-xs font-medium text-ink-3 sm:grid sm:gap-x-4";

function AdminPage() {
  const { me } = useSession();
  const { data, setData, error, loading, reload } = useLoad(() => rpc<AdminUser[]>("adminListUsers"), []);
  const reach = useLoad(() => rpc<Reach>("reachStatus"), []);
  const add = useDialog<true>();
  const edit = useDialog<AdminUser>();
  const reset = useDialog<AdminUser>();
  const remove = useDialog<AdminUser>();
  // A row that was just added arrives, one that was just saved shows it, one that was deleted leaves.
  const [arrived, setArrived] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; n: number } | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [matchError, setMatchError] = useState<string | null>(null);

  const users = data ?? [];
  const agents = users.filter((u) => u.role === "agent");
  const vas = users.filter((u) => u.role === "va");
  const admins = users.filter((u) => u.role === "admin");
  const myId = me?.profile.id;
  const off = notConnected(reach.data, {
    email: agents.some((a) => uses(a.contact?.notify, "email") || uses(a.contact?.brief, "email")),
    sms: agents.some((a) => uses(a.contact?.notify, "sms") || uses(a.contact?.brief, "sms")),
  });

  function patch(id: string, change: (u: AdminUser) => AdminUser) {
    setData((list) => (list ?? []).map((u) => (u.id === id ? change(u) : u)));
  }

  async function match(va: AdminUser, agentId: string, on: boolean) {
    // The tick answers at once. If it does not save, it goes back and says so.
    setMatchError(null);
    const set = (to: boolean) => patch(va.id, (u) => ({ ...u, assigned_agent_ids: to ? [...u.assigned_agent_ids.filter((id) => id !== agentId), agentId] : u.assigned_agent_ids.filter((id) => id !== agentId) }));
    set(on);
    try {
      await rpc("adminSetAssignment", { va_id: va.id, agent_id: agentId, on });
    } catch (err) {
      set(!on);
      setMatchError(`That change was not saved. ${(err as Error).message}`);
    }
  }

  const actions = (u: AdminUser) => (
    <div className="-ml-2 flex items-center sm:ml-0 sm:justify-end">
      <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11" aria-label={`Edit ${u.name}`} onClick={() => edit.show(u)}>
        Edit
      </Button>
      <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11" aria-label={`Reset password for ${u.name}`} onClick={() => reset.show(u)}>
        Reset password
      </Button>
      {u.id === myId ? (
        <span className="w-8" />
      ) : (
        <IconButton label={`Delete ${u.name}`} onClick={() => remove.show(u)}>
          <Trash2 className="h-4 w-4" />
        </IconButton>
      )}
    </div>
  );

  const who = (u: AdminUser) => (
    <div className="min-w-0">
      <div className="truncate font-medium">
        {u.name}
        {u.id === myId ? <span className="font-normal text-ink-3"> (you)</span> : null}
        {u.role === "agent" && u.company ? <span className="font-normal text-ink-3">, {u.company}</span> : null}
      </div>
      <div className="truncate text-[13px] text-ink-3">{u.email}</div>
    </div>
  );

  const row = (u: AdminUser, cols: string, cells: React.ReactNode) => (
    <Fold as="li" key={u.id} open={!leaving.includes(u.id)} enter={arrived === u.id} onGone={() => setData((list) => (list ?? []).filter((x) => x.id !== u.id))}>
      <div key={saved?.id === u.id ? saved.n : 0} className={cx(ROW, cols, saved?.id === u.id && "flash")}>
        {who(u)}
        {cells}
        {actions(u)}
      </div>
    </Fold>
  );

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white px-4">
        <Link href="/va" aria-label="VA Console">
          <Logo />
        </Link>
        <span className="hidden rounded-md bg-page px-2 py-0.5 text-xs font-medium text-ink-2 sm:inline">Admin</span>
        <Link href="/va" className="ml-auto whitespace-nowrap text-[13px] font-medium text-accent hover:underline">
          Open VA Console
        </Link>
        <UserMenu />
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 pb-16">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">People</h1>
          <Button data-tour="admin-add" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => add.show(true)}>
            Add person
          </Button>
        </div>
        {error && !data ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : null}
        {loading && !data ? <Spinner /> : null}

        {data ? (
          <>
            <div>
              <h2 className="mt-6 text-[15px] font-semibold">Users</h2>
              {off ? <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">{off}</p> : null}
              <Card data-tour="admin-edit" className="mt-2 overflow-hidden">
                {agents.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-ink-3">No Users yet.</p>
                ) : (
                  <>
                    <div className={cx(HEAD, USER_COLS)}>
                      <span>Name</span>
                      <span>Assistant</span>
                      <span>Time zone</span>
                      <span>Notices</span>
                      <span />
                    </div>
                    <ul className="divide-y divide-line">
                      {agents.map((u) => {
                        const served = vas.filter((v) => v.assigned_agent_ids.includes(u.id)).map((v) => v.name);
                        return row(
                          u,
                          USER_COLS,
                          <>
                            <Cell label="Assistant">{served.length ? names(served) : <Badge tone="warn">No assistant yet</Badge>}</Cell>
                            <Cell label="Time zone">{zoneName(u.timezone)}</Cell>
                            <Cell label="Notices">
                              {(u.contact?.notify ?? "off") === "off" && (u.contact?.brief ?? "off") === "off" ? (
                                <span className="text-ink-3">Off</span>
                              ) : (
                                [u.contact?.notify && u.contact.notify !== "off" ? CHANNEL[u.contact.notify] : null, u.contact?.brief && u.contact.brief !== "off" ? `Morning brief by ${CHANNEL[u.contact.brief].toLowerCase()}` : null].filter(Boolean).join(". ")
                              )}
                            </Cell>
                          </>,
                        );
                      })}
                    </ul>
                  </>
                )}
              </Card>

              <h2 className="mt-8 text-[15px] font-semibold">VAs</h2>
              <Card className="mt-2 overflow-hidden">
                {vas.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-ink-3">No VAs yet.</p>
                ) : (
                  <>
                    <div className={cx(HEAD, VA_COLS)}>
                      <span>Name</span>
                      <span>Serves</span>
                      <span />
                    </div>
                    <ul className="divide-y divide-line">
                      {vas.map((u) => {
                        const serving = agents.filter((a) => u.assigned_agent_ids.includes(a.id)).map((a) => a.name);
                        return row(
                          u,
                          VA_COLS,
                          <Cell label="Serves">{serving.length ? names(serving) : <Badge tone="warn">Serves no one yet</Badge>}</Cell>,
                        );
                      })}
                    </ul>
                  </>
                )}
              </Card>
            </div>

            <h2 data-tour="admin-matrix" className="mt-8 w-fit text-[15px] font-semibold">
              Who serves whom
            </h2>
            {vas.length === 0 || agents.length === 0 ? (
              <Card className="mt-2">
                <p className="px-4 py-3 text-[13px] text-ink-3">Add a VA and a User to match them here.</p>
              </Card>
            ) : (
              <Card className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-ink-3">
                      <th className="px-4 py-2 font-medium">VA</th>
                      {agents.map((a) => (
                        <th key={a.id} className="px-2 py-2 text-center font-medium">
                          {a.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {vas.map((va) => (
                      <tr key={va.id}>
                        <td className="whitespace-nowrap px-4 py-1 font-medium">{va.name}</td>
                        {agents.map((a) => (
                          <td key={a.id} className="px-2 py-1 text-center">
                            <label className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md hover:bg-page pointer-coarse:h-11 pointer-coarse:w-11">
                              <input type="checkbox" aria-label={`${va.name} serves ${a.name}`} className="h-4 w-4 cursor-pointer accent-[#0d0d0d]" checked={va.assigned_agent_ids.includes(a.id)} onChange={(e) => match(va, a.id, e.target.checked)} />
                            </label>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
            {matchError ? <ErrorNote className="mt-2" message={matchError} /> : null}

            <h2 className="mt-8 text-[15px] font-semibold">Admins</h2>
            <Card className="mt-2 overflow-hidden">
              <ul className="divide-y divide-line">{admins.map((u) => row(u, ADMIN_COLS, null))}</ul>
            </Card>
          </>
        ) : null}
      </main>

      <Coach name="admin" steps={ADMIN_HELP} ready={!!data} />

      {add.n ? (
        <AddDialog
          key={`add${add.n}`}
          open={add.open}
          onClose={add.close}
          people={users}
          onCreated={(u, servedBy) => {
            setArrived(u.id);
            setData((list) => [...(list ?? []), u].map((x) => (servedBy && x.id === servedBy ? { ...x, assigned_agent_ids: [...x.assigned_agent_ids, u.id] } : x)));
          }}
        />
      ) : null}
      {edit.value ? (
        <EditDialog
          key={`edit${edit.n}`}
          open={edit.open}
          onClose={edit.close}
          user={edit.value}
          self={edit.value.id === myId}
          reach={reach.data}
          onSaved={(u) => {
            // A role change empties the matches on both sides, as the server does.
            setData((list) => (list ?? []).map((x) => (x.id === u.id ? u : u.role !== edit.value?.role ? { ...x, assigned_agent_ids: x.assigned_agent_ids.filter((id) => id !== u.id) } : x)));
            setSaved((s) => ({ id: u.id, n: (s?.n ?? 0) + 1 }));
          }}
        />
      ) : null}
      {reset.value ? <ResetDialog key={`reset${reset.n}`} open={reset.open} onClose={reset.close} user={reset.value} /> : null}
      {remove.value ? <DeleteDialog key={`remove${remove.n}`} open={remove.open} onClose={remove.close} user={remove.value} onDeleted={(id) => setLeaving((l) => [...l, id])} /> : null}
    </div>
  );
}

export default function Page() {
  return (
    <Authed roles={["admin"]}>
      <AdminPage />
    </Authed>
  );
}
