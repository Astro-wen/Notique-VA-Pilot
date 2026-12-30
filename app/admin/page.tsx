"use client";
import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { newPassword, passwordProblem } from "@/lib/password";
import { dateOnly, phoneText } from "@/lib/client/format";
import { ZONES, zoneName } from "@/lib/client/zones";
import type { AdminUser, ContactPrefs, Profile, ReachChannel, Role } from "@/lib/types";
import { Authed, useSession } from "@/components/Session";
import { UserMenu } from "@/components/UserMenu";
import { ClosedAccounts, CloseDialog, DownloadCopy } from "@/components/admin/CloseAccount";
import { names } from "@/lib/client/who";
import { Contact } from "@/components/admin/Contact";
import { Service } from "@/components/admin/Service";
import { Badge, Button, Card, composing, cx, ErrorNote, Field, Fold, Input, Logo, Modal, PageHeader, SectionTitle, Select, Spinner, useLoad } from "@/components/ui";

/* ---------- Words ---------- */

const ROLE_LABEL: Record<Role, string> = { agent: "User", va: "VA", admin: "Admin" };

const CHANNEL: Record<ReachChannel, string> = { off: "Off", email: "Email", sms: "Text", both: "Email and text" };
const uses = (c: ReachChannel | undefined, kind: "email" | "sms") => c === kind || c === "both";
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

interface Reach {
  email: boolean;
  sms: boolean;
}

/** Says which kind of message cannot go out yet, or nothing when all that is asked for can. */
function notConnected(reach: Reach | null, want: { email: boolean; sms: boolean }): string | null {
  if (!reach) return null;
  const email = want.email && !reach.email;
  const sms = want.sms && !reach.sms;
  if (email && sms) return "Email and texts are not connected yet.";
  if (email) return "Email is not connected yet.";
  if (sms) return "Texts are not connected yet.";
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

const phoneRefusal = (failed: string | null) => (failed && /mobile number/i.test(failed) ? failed : null);

/** A VA's number is read by the Users they serve, so the field says so. */
function PhoneField({ value, onChange, error, va }: { value: string; onChange: (phone: string) => void; error: string | null; va?: boolean }) {
  return (
    <Field label="Mobile number (optional)" hint={va ? "Their Users can call and text it." : undefined} error={error}>
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="310 555 0123" inputMode="tel" autoComplete="off" />
    </Field>
  );
}

const enterGuard = (e: React.KeyboardEvent) => {
  if (e.key === "Enter" && composing(e)) e.preventDefault();
};

const badEmail = (email: string) => !/^\S+@\S+\.\S+$/.test(email.trim());

/* ---------- Add ---------- */

function AddDialog({ open, onClose, people, firstRole, onCreated }: { open: boolean; onClose: () => void; people: AdminUser[]; firstRole: Role; onCreated: (u: AdminUser, servedBy: string | null) => void }) {
  const formId = useId();
  const vas = people.filter((u) => u.role === "va");
  const agents = people.filter((u) => u.role === "agent");
  const [role, setRole] = useState<Role>(firstRole);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [timezone, setTimezone] = useState("America/Los_Angeles");
  const [made] = useState(newPassword);
  const [password, setPassword] = useState(made);
  // The only VA is the likely one. With several, the choice is made on purpose.
  const [assistant, setAssistant] = useState(vas.length === 1 ? vas[0].id : "");
  const [serves, setServes] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; email: string; password: string; unmatched: boolean } | null>(null);

  const missing = {
    name: !name.trim() ? "Enter a name." : null,
    email: badEmail(email) ? "Enter an email address." : null,
    password: passwordProblem(password),
    assistant: role === "agent" && vas.length > 1 && !assistant ? "Choose an assistant, or No assistant yet." : null,
  };
  const emailTaken = failed && /email/i.test(failed) ? failed : null;
  const phoneRefused = phoneRefusal(failed);
  // What was refused is said about the address that was sent, not about the one being typed.
  const typeEmail = (value: string) => {
    setEmail(value);
    setFailed(null);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (Object.values(missing).some(Boolean)) return;
    setBusy(true);
    let created: Pick<AdminUser, "contact"> & Profile;
    try {
      // Company and time zone belong to a User. Nothing in the product reads them for a VA or an admin.
      created = await rpc<typeof created>("adminCreateUser", { name, email, role, password, ...(role === "agent" ? { phone, company, timezone } : role === "va" ? { phone } : {}) });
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
    onCreated({ ...created, assigned_agent_ids: unmatched ? [] : served, contact: created.contact ?? null }, unmatched ? null : vaId);
    setDone({ name: created.name, email: created.email, password, unmatched });
    setBusy(false);
  }

  return (
    <Modal
      open={open}
      // On its way, the answer brings the sign-in details, and they are shown nowhere else.
      onClose={busy ? () => {} : onClose}
      losing={busy || done ? false : asksToLeave({ words: !!(name.trim() || email.trim() || phone.trim() || company.trim()) || password !== made })}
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
          <SignInDetails email={done.email} password={done.password} passwordLabel="Password" />
          {done.unmatched ? <ErrorNote message="The account was created, but who they work with was not saved. Tick it under Who serves whom." /> : null}
        </div>
      ) : (
        <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
          <div role="radiogroup" aria-label="Role" className="grid grid-cols-3 rounded-md border border-control p-0.5">
            {(["agent", "va", "admin"] as Role[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)} className={cx("btn h-8 rounded text-sm pointer-coarse:h-10", role === r ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-black/5")}>
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          <Field label="Name" error={tried ? missing.name : null}>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Email" error={emailTaken ?? (tried ? missing.email : null)}>
            <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => typeEmail(e.target.value)} autoComplete="off" />
          </Field>
          {role === "agent" ? (
            <>
              <PhoneField value={phone} onChange={setPhone} error={phoneRefused} />
              <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
                <Field label="Company (optional)">
                  <Input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
                </Field>
                <Field label="Time zone" hint="Their 9:00 AM deadlines follow it.">
                  <ZoneSelect value={timezone} onChange={setTimezone} />
                </Field>
              </div>
            </>
          ) : role === "va" ? (
            <PhoneField va value={phone} onChange={setPhone} error={phoneRefused} />
          ) : null}
          <Field label="Password" hint={missing.password ?? (password === made ? "Made for you. You can change it." : undefined)} error={tried ? missing.password : null}>
            <Input className="font-mono" value={password} onFocus={(e) => e.target.select()} onChange={(e) => setPassword(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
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
              <div className="divide-y divide-line overflow-hidden rounded-md border border-control">
                {agents.map((a) => (
                  <label key={a.id} className="row-press flex h-10 cursor-pointer items-center gap-2.5 px-3 text-sm pointer-coarse:h-11">
                    <input type="checkbox" className="h-4 w-4 accent-[#0d0d0d]" checked={serves.includes(a.id)} onChange={(e) => setServes(e.target.checked ? [...serves, a.id] : serves.filter((id) => id !== a.id))} />
                    {a.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {failed && !emailTaken && !phoneRefused ? <ErrorNote message={failed} /> : null}
        </form>
      )}
    </Modal>
  );
}

/* ---------- Edit ---------- */

/** `reach` is null where no notice can go out. The dialog then leaves out the notices, and what was chosen for them stays as it is. */
function EditDialog({ open, onClose, user, people, self, serves, reach, onSaved, onCloseAccount }: { open: boolean; onClose: () => void; user: AdminUser; people: AdminUser[]; self: boolean; /** This VA has Users. The window that closes the account asks who takes over. */ serves: boolean; reach: Reach | null; onSaved: (u: AdminUser) => void; /** With words typed here that are not saved, this window stays open under the next one. */ onCloseAccount: (typed: boolean) => void }) {
  const formId = useId();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [company, setCompany] = useState(user.company ?? "");
  const [timezone, setTimezone] = useState(user.timezone);
  const [role, setRole] = useState<Role>(user.role);
  const phoneBefore = user.contact?.phone ? phoneText(user.contact.phone) : "";
  const [phone, setPhone] = useState(phoneBefore);
  const [notify, setNotify] = useState<ReachChannel>(user.contact?.notify ?? "off");
  const [brief, setBrief] = useState<ReachChannel>(user.contact?.brief ?? "off");
  const [writeTo, setWriteTo] = useState(user.write_to ?? "");
  // The first one is the assistant the User knows by name. The others stay as they are.
  const [servedNow = null, ...also] = user.served_by ?? [];
  const [assistant, setAssistant] = useState(servedNow);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const isUser = user.role === "agent";
  const newRole = role !== user.role;
  // Company and time zone belong to a User, also to someone who is being made one here.
  const userFields = role === "agent";
  const isVa = user.role === "va" && !newRole;
  const reachable = isUser && !newRole;
  const beside = also.filter((id) => id !== assistant).flatMap((id) => people.find((u) => u.id === id)?.name ?? []);
  const assistants = reachable ? people.filter((u) => u.role === "va" || u.id === servedNow) : [];
  const notices = reach && reachable;
  const texts = uses(notify, "sms") || uses(brief, "sms");
  const missing = {
    name: !name.trim() ? "Enter a name." : null,
    email: badEmail(email) ? "Enter an email address." : null,
    phone: notices && texts && !phone.trim() ? "Add a mobile number to send texts." : null,
    writeTo: isVa && writeTo.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(writeTo.trim()) ? "Enter an email address." : null,
  };
  const off = notices ? notConnected(reach, { email: uses(notify, "email") || uses(brief, "email"), sms: texts }) : null;
  const phoneRefused = phoneRefusal(failed);
  const newEmail = email.trim().toLowerCase() === user.email ? null : email.trim().toLowerCase();
  const typed = name.trim() !== user.name.trim() || !!newEmail || phone.trim() !== phoneBefore || company.trim() !== (user.company ?? "") || writeTo.trim() !== (user.write_to ?? "");
  const emailRefused = newEmail && failed && /email/i.test(failed) ? failed : null;
  // What was refused is said about the address that was sent, not about the one being typed.
  const typeEmail = (value: string) => {
    setEmail(value);
    setFailed(null);
  };
  // Without a number no text can go out. Where notices are not shown, texts chosen earlier go with it.
  const kept = (c: ReachChannel): ReachChannel => (notices || phone.trim() ? c : c === "sms" ? "off" : c === "both" ? "email" : c);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (Object.values(missing).some(Boolean)) return;
    setBusy(true);
    try {
      // Only what was changed here is sent: the person, or another admin, may have changed the rest since this page was loaded.
      const profile = {
        ...(name.trim() !== user.name ? { name } : {}),
        ...(newEmail ? { email: newEmail } : {}),
        ...(userFields && company.trim() !== (user.company ?? "") ? { company } : {}),
        ...(userFields && timezone !== user.timezone ? { timezone } : {}),
        ...(isVa && writeTo.trim() !== (user.write_to ?? "") ? { write_to: writeTo } : {}),
        ...(newRole ? { role } : {}),
      };
      const had = { notify: user.contact?.notify ?? "off", brief: user.contact?.brief ?? "off" };
      const ways = {
        ...((reachable || isVa) && phone.trim() !== phoneBefore ? { phone } : {}),
        ...(reachable && kept(notify) !== had.notify ? { notify: kept(notify) } : {}),
        ...(reachable && kept(brief) !== had.brief ? { brief: kept(brief) } : {}),
      };
      // The number goes last, so an email that is refused saves nothing.
      if (Object.keys(profile).length) await rpc("adminUpdateUser", { user_id: user.id, ...profile });
      const now: AdminUser = { ...user, name: name.trim(), email: newEmail ?? user.email, company: userFields ? company.trim() || null : user.company, timezone: userFields ? timezone : user.timezone, role, contact: newRole ? null : (user.contact ?? null), write_to: isVa ? writeTo.trim() || null : null, assigned_agent_ids: newRole ? [] : user.assigned_agent_ids };
      if (Object.keys(ways).length) {
        try {
          now.contact = { ...now.contact, ...(await rpc<ContactPrefs>("adminSetContact", { user_id: user.id, ...ways })) };
        } catch (err) {
          // The rest is saved, so the list behind shows it.
          if (Object.keys(profile).length) onSaved(now);
          throw err;
        }
      }
      if (assistants.length && assistant !== servedNow) {
        try {
          now.served_by = (await rpc<{ served_by: string[] }>("adminSetAssistant", { agent_id: user.id, va_id: assistant, was: servedNow })).served_by;
        } catch (err) {
          if (Object.keys(profile).length || Object.keys(ways).length) onSaved(now);
          throw err;
        }
      }
      onSaved(now);
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      losing={busy ? false : asksToLeave({ words: typed })}
      title={`Edit ${user.name}`}
      footer={
        <>
          {self || newRole ? null : (
            <Button variant="danger" className="mr-auto" disabled={busy} onClick={() => onCloseAccount(typed)}>
              {serves ? "Hand over and close" : "Close account"}
            </Button>
          )}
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
        <Field label="Email" hint={newEmail ? (self ? "You sign in with this from now on." : `${first(user.name)} signs in with this from now on.`) : undefined} error={emailRefused ?? (tried ? missing.email : null)}>
          <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => typeEmail(e.target.value)} autoComplete="off" />
        </Field>
        {reachable ? <PhoneField value={phone} onChange={setPhone} error={phoneRefused ?? (tried ? missing.phone : null)} /> : null}
        {isVa ? (
          <>
            <PhoneField va value={phone} onChange={setPhone} error={phoneRefused} />
            <Field label="Email Users can write to (optional)" error={tried ? missing.writeTo : null}>
              <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={writeTo} onChange={(e) => setWriteTo(e.target.value)} autoComplete="off" />
            </Field>
          </>
        ) : null}
        {userFields ? (
          <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
            <Field label="Company (optional)">
              <Input value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Time zone">
              <ZoneSelect value={timezone} onChange={setTimezone} />
            </Field>
          </div>
        ) : null}
        {assistants.length ? (
          <Field label="Assistant" hint={beside.length ? `Also ${names(beside)}` : undefined}>
            <Select value={assistant ?? "none"} onChange={(e) => setAssistant(e.target.value === "none" ? null : e.target.value)}>
              {assistants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              {/* One of several goes under Who serves whom, where the others are in sight. */}
              {also.length ? null : <option value="none">No assistant yet</option>}
            </Select>
          </Field>
        ) : null}
        {notices ? (
          <div className="space-y-4 border-t border-line pt-4">
            <div>
              <h3 className="text-sm font-semibold">Notices for {first(user.name)}</h3>
              <p className="mt-0.5 text-[13px] text-ink-2">
                Turn on only what {first(user.name)} agreed to. Emails go to {newEmail && !missing.email ? newEmail : user.email}.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
              <Field label="Finished work and questions">
                <ChannelSelect value={notify} onChange={setNotify} />
              </Field>
              <Field label="Morning brief">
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
            {newRole && user.role !== "admin" ? (
              <p className="rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">
                {first(user.name)} will be taken off Who serves whom.
              </p>
            ) : null}
          </div>
        )}
        {reachable ? <DownloadCopy user={user} /> : null}
        {failed && !phoneRefused && !emailRefused ? <ErrorNote message={failed} /> : null}
      </form>
    </Modal>
  );
}

/* ---------- Reset password ---------- */

/** A password reset, as the three parts a dialog shows. */
function usePasswordReset(user: AdminUser, onClose: () => void, onReset: () => void) {
  const formId = useId();
  const [made] = useState(newPassword);
  const [password, setPassword] = useState(made);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** Once it is changed: the address the account signs in with now. */
  const [done, setDone] = useState<{ email: string } | null>(null);
  const problem = passwordProblem(password);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailed(null);
    if (problem) return;
    setBusy(true);
    try {
      setDone(await rpc<{ email: string }>("adminResetPassword", { user_id: user.id, password }));
      onReset();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return {
    onClose: busy ? () => {} : onClose,
    losing: busy || done ? false : asksToLeave({ words: password !== made }),
    title: done ? `Send ${first(user.name)} the new password` : `Reset password for ${user.name}`,
    footer: done ? (
      <Button onClick={onClose}>Done</Button>
    ) : (
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" form={formId} variant="primary" busy={busy}>
          Change password
        </Button>
      </>
    ),
    body: done ? (
      <SignInDetails email={done.email} password={password} passwordLabel="New password" />
    ) : (
      <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
        <Field label="New password" hint={problem ?? undefined} error={tried ? problem : null}>
          <Input autoFocus className="font-mono" value={password} onFocus={(e) => e.target.select()} onChange={(e) => setPassword(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
        {failed ? <ErrorNote message={failed} /> : null}
      </form>
    ),
  };
}

function ResetDialog({ open, onClose, onReset, user }: { open: boolean; onClose: () => void; /** The password is changed, and every phone is signed out. */ onReset: () => void; user: AdminUser }) {
  const reset = usePasswordReset(user, onClose, onReset);
  return (
    <Modal open={open} onClose={reset.onClose} losing={reset.losing} title={reset.title} footer={reset.footer}>
      {reset.body}
    </Modal>
  );
}

/* ---------- Page ---------- */

/** The Users of a VA by first name. Of many, two and how many more. */
function serving(users: AdminUser[]): string {
  const list = users.map((u) => first(u.name));
  return names(list.length > 3 ? [...list.slice(0, 2), `${list.length - 2}\u00a0more`] : list);
}

/** A value in a row. On a phone and a tablet, where the column headings are gone, it carries its own label. */
function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 text-[13px] text-ink-2">
      <span className="text-ink-3 lg:hidden">{label}: </span>
      {children}
    </div>
  );
}

/** How a User is told: by notices on a phone or a computer where she turned them on, else by what is chosen here and connected. Null when by nothing. */
function noticesOf(u: AdminUser, on: Reach | null): string | null {
  const { devices = 0, notify = "off", brief = "off" } = u.contact ?? {};
  const way = devices ? "On" : on && notify !== "off" ? CHANNEL[notify] : null;
  return [way, on && brief !== "off" ? `Morning brief by ${CHANNEL[brief].toLowerCase()}` : null].filter(Boolean).join(". ") || null;
}

const weekAgo = (iso: string) => Date.now() - Date.parse(iso) >= 7 * 86400000;

/** When this person was last here, in the days of whoever reads it. A User who stays away turns amber. */
function LastHere({ user }: { user: AdminUser }) {
  const at = user.last_seen_at;
  // Not known. The place in the row stays empty.
  if (at === undefined) return <div className="hidden lg:block" />;
  const away = user.role === "agent" && !!at && weekAgo(at);
  return (
    <Cell label="Last here">
      {at ? <span className={cx("tabular-nums", away && "font-medium text-warn")}>{dateOnly(at, Intl.DateTimeFormat().resolvedOptions().timeZone)}</span> : <Badge tone="warn">Not signed in yet</Badge>}
    </Cell>
  );
}

// The last columns are a fixed width, so the headings line up with the rows under them.
const USER_COLS = "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_6.5rem_minmax(0,1fr)_7.5rem_10.5rem]";
const VA_COLS = "lg:grid-cols-[minmax(0,1fr)_8.5rem_7.5rem_10.5rem]";
const PLAIN_COLS = "lg:grid-cols-[minmax(0,1fr)_7.5rem_10.5rem]";
const ROW = "grid grid-cols-1 items-center gap-x-4 gap-y-1 px-4 py-3";
const HEAD = "hidden border-b border-line px-4 py-2 text-xs font-medium text-ink-3 lg:grid lg:gap-x-4";

/** The names of the VAs stay in sight when the table moves sideways. The line is a shadow: a border would scroll away. */
const NAME_COL = "sticky left-0 z-10 min-w-28 max-w-[40vw] bg-white shadow-[inset_-1px_0_0_var(--color-line)] sm:max-w-none";

function AdminPage() {
  const { me, refresh } = useSession();
  const router = useRouter();
  const { data, setData, error, loading, reload } = useLoad(() => rpc<AdminUser[]>("adminListUsers"), []);
  const reach = useLoad(() => rpc<Reach>("reachStatus"), []);
  const add = useDialog<Role>();
  const edit = useDialog<AdminUser>();
  const reset = useDialog<AdminUser>();
  const close = useDialog<AdminUser>();
  const remove = useDialog<AdminUser>();
  // A row that was just added arrives, one that was just saved shows it, one that was closed, opened again or deleted leaves its list.
  const [arrived, setArrived] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; n: number } | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);
  // A User without an assistant, opened from Today: shown where the assistant is chosen, or on the row while there is no VA to choose.
  const [toMatch, setToMatch] = useState<string | null>(null);
  const loaded = !!data && !reach.loading;
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("user");
    if (!loaded || !id) return;
    const column = document.getElementById(`serves-${id}`);
    (column ?? document.getElementById(`person-${id}`))?.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    if (column) return setToMatch(id);
    setSaved((s) => ({ id, n: (s?.n ?? 0) + 1 }));
  }, [loaded]);
  // "Add a User" elsewhere leads here. The address forgets it at once, so the window does not open again with the page.
  useEffect(() => {
    if (!loaded || new URLSearchParams(window.location.search).get("add") !== "user") return;
    window.history.replaceState(null, "", window.location.pathname);
    add.show("agent");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const [matchError, setMatchError] = useState<string | null>(null);

  const users = (data ?? []).filter((u) => !u.closed_at);
  const closed = (data ?? []).filter((u) => u.closed_at);
  const agents = users.filter((u) => u.role === "agent");
  const vas = users.filter((u) => u.role === "va");
  const admins = users.filter((u) => u.role === "admin");
  const servedBy = (va: AdminUser) => (va.role === "va" ? agents.filter((a) => va.assigned_agent_ids.includes(a.id)) : []);
  const myId = me?.profile.id;
  // Where nothing can be sent, no notices are offered.
  const channels = reach.data && (reach.data.email || reach.data.sms) ? reach.data : null;
  const off = notConnected(channels, {
    email: agents.some((a) => uses(a.contact?.notify, "email") || uses(a.contact?.brief, "email")),
    sms: agents.some((a) => uses(a.contact?.notify, "sms") || uses(a.contact?.brief, "sms")),
  });

  function patch(id: string, change: (u: AdminUser) => AdminUser) {
    setData((list) => (list ?? []).map((u) => (u.id === id ? change(u) : u)));
  }

  async function match(va: AdminUser, agentId: string, on: boolean) {
    // The tick answers at once. If it does not save, it goes back and says so.
    setMatchError(null);
    const before = users.find((u) => u.id === agentId)?.served_by ?? [];
    const set = (to: boolean) => {
      patch(va.id, (u) => ({ ...u, assigned_agent_ids: to ? [...u.assigned_agent_ids.filter((id) => id !== agentId), agentId] : u.assigned_agent_ids.filter((id) => id !== agentId) }));
      // The newest one comes last. Taken back, the order is what it was.
      patch(agentId, (u) => ({ ...u, served_by: to === on ? [...before.filter((id) => id !== va.id), ...(to ? [va.id] : [])] : before }));
    };
    set(on);
    try {
      await rpc("adminSetAssignment", { va_id: va.id, agent_id: agentId, on });
    } catch (err) {
      set(!on);
      setMatchError(`That change was not saved. ${(err as Error).message}`);
    }
  }

  /** Somebody left the list. Without an id only the list is read again. */
  const left = (id: string) => (id ? setLeaving((l) => [...l, id]) : void reload(true));

  // Edit may still stand under the window that closed the account.
  const ended = (id: string) => {
    edit.close();
    left(id);
  };

  // The row has folded. Where the person stands now, and who serves whom, the server says.
  function gone(id: string) {
    void reload(true).then(() => setLeaving((l) => l.filter((x) => x !== id)));
  }

  async function look(u: AdminUser) {
    // The console knows only the Users of the session, and this one may have been added on this page.
    if (!me?.agents.some((a) => a.id === u.id)) await refresh();
    router.push(`/va?view=preview&agent=${u.id}`);
  }

  const actions = (u: AdminUser) => (
    // Reset password has a column of its own, so Edit stands under Edit where there is none.
    <div className="-ml-2 flex flex-wrap items-center lg:ml-0 lg:grid lg:grid-cols-[auto_minmax(7.25rem,max-content)] lg:justify-end lg:justify-items-end">
      <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11" aria-label={`Edit ${u.name}`} onClick={() => edit.show(u)}>
        Edit
      </Button>
      {/* The own password is changed in the account menu, with the one it has now. */}
      {u.id === myId ? null : (
        <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11" aria-label={`Reset password for ${u.name}`} onClick={() => reset.show(u)}>
          Reset password
        </Button>
      )}
      {u.role === "agent" ? (
        <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11 lg:col-span-2" onClick={() => void look(u)}>
          What {first(u.name)} sees
        </Button>
      ) : null}
    </div>
  );

  const who = (u: AdminUser) => (
    <div className="min-w-0">
      <div className="font-medium [overflow-wrap:anywhere]">
        {u.name}
        {u.id === myId ? <span className="font-normal text-ink-3"> (you)</span> : null}
        {u.role === "agent" && u.company ? <span className="font-normal text-ink-3">, {u.company}</span> : null}
      </div>
      <div className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
        {/* Too long for one line, it breaks before the @ and nowhere else. */}
        {u.email.split(/(?=@)/).map((part) => (
          <span key={part} className="inline-block max-w-full">
            {part}
          </span>
        ))}
      </div>
    </div>
  );

  const row = (u: AdminUser, cols: string, cells: React.ReactNode) => (
    <Fold as="li" key={u.id} open={!leaving.includes(u.id)} enter={arrived === u.id} onGone={() => gone(u.id)}>
      <div id={`person-${u.id}`} key={saved?.id === u.id ? saved.n : 0} className={cx(ROW, cols, saved?.id === u.id && "flash")}>
        {who(u)}
        {cells}
        <LastHere user={u} />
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
        <Link href="/va" className="ml-auto whitespace-nowrap text-[13px] font-medium text-accent hover:underline">
          Open VA Console
        </Link>
        <UserMenu />
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 pb-16">
        <PageHeader
          title="People"
          right={
            // Not before the VAs are known: the window offers them when it opens.
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} disabled={!data} onClick={() => add.show("agent")}>
              Add person
            </Button>
          }
        />
        {error && !data ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : null}
        {(loading && !data && !error) || (data && reach.loading) ? <Spinner /> : null}

        {data && !reach.loading ? (
          <>
            <div>
              <SectionTitle className="mt-6">Users</SectionTitle>
              {reach.data && !channels ? <p className="mt-0.5 text-[13px] text-ink-2">Email and texts are not connected.{agents.some((a) => a.contact?.devices) ? null : " Your VAs tell Users themselves when there is a question, a message or finished work."}</p> : null}
              {off ? <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">{off}</p> : null}
              <Card className="mt-2 overflow-hidden">
                {agents.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-ink-3">No Users yet.</p>
                ) : (
                  <>
                    <div className={cx(HEAD, USER_COLS)}>
                      <span>Name</span>
                      <span>Assistant</span>
                      <span>Time zone</span>
                      <span>Notices</span>
                      <span>Last here</span>
                      <span />
                    </div>
                    <ul className="divide-y divide-line">
                      {agents.map((u) => {
                        // The first one is the assistant the User knows by name.
                        const [assistant, ...also] = (u.served_by ?? []).map((id) => users.find((v) => v.id === id)?.name ?? "").filter(Boolean);
                        return row(
                          u,
                          USER_COLS,
                          <>
                            <Cell label="Assistant">{assistant ? assistant : <Badge tone="warn">No assistant yet</Badge>}
                              {also.length ? <span className="block text-[13px] text-ink-3">Also {names(also)}</span> : null}</Cell>
                            <Cell label="Time zone">{zoneName(u.timezone)}</Cell>
                            <Cell label="Notices">{noticesOf(u, channels) ?? <span className="text-ink-3">Off</span>}</Cell>
                          </>,
                        );
                      })}
                    </ul>
                  </>
                )}
              </Card>

              <SectionTitle className="mt-8">VAs</SectionTitle>
              <Card className="mt-2 overflow-hidden">
                {vas.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-ink-3">No VAs yet.</p>
                ) : (
                  <>
                    <div className={cx(HEAD, VA_COLS)}>
                      <span>Name</span>
                      <span>Serves</span>
                      <span>Last here</span>
                      <span />
                    </div>
                    <ul className="divide-y divide-line">
                      {vas.map((u) => {
                        const served = servedBy(u);
                        return row(
                          u,
                          VA_COLS,
                          served.length ? (
                            <Cell label="Serves">{serving(served)}</Cell>
                          ) : (
                            <div>
                              <Badge tone="warn">Serves no one yet</Badge>
                            </div>
                          ),
                        );
                      })}
                    </ul>
                  </>
                )}
              </Card>
            </div>

            {vas.length && agents.length ? (
              <>
                <SectionTitle className="mt-8">Who serves whom</SectionTitle>
                <Card className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-line text-xs text-ink-3">
                        <th className={cx(NAME_COL, "px-4 py-2 font-medium")}>VA</th>
                        {agents.map((a) => (
                          <th key={a.id} id={`serves-${a.id}`} className={cx("px-2 py-2 text-center font-medium", toMatch === a.id && "flash")}>
                            {a.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {vas.map((va) => (
                        <tr key={va.id}>
                          <td className={cx(NAME_COL, "px-4 py-1 font-medium [overflow-wrap:anywhere] sm:whitespace-nowrap")}>{va.name}</td>
                          {agents.map((a) => (
                            <td key={a.id} className={cx("px-2 py-1 text-center", toMatch === a.id && "flash")}>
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
              </>
            ) : null}
            {matchError ? <ErrorNote className="mt-2" message={matchError} /> : null}

            <SectionTitle className="mt-8">Admins</SectionTitle>
            <Card className="mt-2 overflow-hidden">
              <div className={cx(HEAD, PLAIN_COLS)}>
                <span>Name</span>
                <span>Last here</span>
                <span />
              </div>
              <ul className="divide-y divide-line">{admins.map((u) => row(u, PLAIN_COLS, null))}</ul>
            </Card>
            {admins.length === 1 ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="text-[13px] text-ink-2">Only another admin can reset your password.</p>
                <Button size="sm" className="pointer-coarse:!h-11" onClick={() => add.show("admin")}>
                  Add an admin
                </Button>
              </div>
            ) : null}

            <Contact />
            <Service />
            <ClosedAccounts people={closed} leaving={leaving} onOpened={left} onDelete={remove.show} onGone={gone} />
          </>
        ) : null}
      </main>

      {add.value ? (
        <AddDialog
          key={`add${add.n}`}
          open={add.open}
          onClose={add.close}
          people={users}
          firstRole={add.value}
          onCreated={(u, servedBy) => {
            setArrived(u.id);
            setData((list) => [...(list ?? []), servedBy ? { ...u, served_by: [servedBy] } : u].map((x) => (servedBy && x.id === servedBy ? { ...x, assigned_agent_ids: [...x.assigned_agent_ids, u.id] } : u.assigned_agent_ids.includes(x.id) ? { ...x, served_by: [...(x.served_by ?? []), u.id] } : x)));
          }}
        />
      ) : null}
      {edit.value ? (
        <EditDialog
          key={`edit${edit.n}`}
          open={edit.open}
          onClose={edit.close}
          user={edit.value}
          people={users}
          self={edit.value.id === myId}
          serves={servedBy(edit.value).length > 0}
          reach={channels}
          onCloseAccount={(typed) => {
            if (!typed) edit.close();
            if (edit.value) close.show(edit.value);
          }}
          onSaved={(u) => {
            // A role change empties the matches on both sides, as the server does. Another assistant shows under Who serves whom too.
            const matched = (x: AdminUser) => {
              const others = x.assigned_agent_ids.filter((id) => id !== u.id);
              return { ...x, served_by: u.role === edit.value?.role ? x.served_by : x.served_by?.filter((id) => id !== u.id), assigned_agent_ids: u.role === "agent" && u.role === edit.value?.role && u.served_by?.includes(x.id) ? [...others, u.id] : others };
            };
            setData((list) => (list ?? []).map((x) => (x.id === u.id ? u : u.role === "agent" || u.role !== edit.value?.role ? matched(x) : x)));
            setSaved((s) => ({ id: u.id, n: (s?.n ?? 0) + 1 }));
            // The account menu shows the own name and address.
            if (u.id === myId) void refresh();
          }}
        />
      ) : null}
      {reset.value ? <ResetDialog key={`reset${reset.n}`} open={reset.open} onClose={reset.close} onReset={() => patch(reset.value!.id, (u) => (u.contact ? { ...u, contact: { ...u.contact, devices: 0 } } : u))} user={reset.value} /> : null}
      {close.value ? <CloseDialog key={`close${close.n}`} open={close.open} onClose={close.close} user={close.value} people={users} onClosed={ended} onDeleted={ended} /> : null}
      {remove.value ? <CloseDialog key={`remove${remove.n}`} open={remove.open} onClose={remove.close} user={remove.value} people={users} closed onClosed={left} onDeleted={left} /> : null}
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
