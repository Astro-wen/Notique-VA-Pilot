"use client";
import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { freeName, makeCopy, type ClientCopy, type CopyList } from "@/lib/client/copyOfUser";
import { names } from "@/lib/client/who";
import type { AccountHolds, AdminUser } from "@/lib/types";
import { Button, Card, composing, cx, ErrorNote, Field, Fold, Input, Modal, Select, useLoad, useToast } from "@/components/ui";

const first = (name: string) => name.trim().split(/\s+/)[0] || name;
const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/* ---------- A copy ---------- */

/** Saves everything of a User as one file. While it runs the button counts. */
function useCopy(user: AdminUser) {
  const [step, setStep] = useState<string | null>(null);
  const [lost, setLost] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);

  async function run() {
    if (step !== null) return;
    setStep("Preparing");
    setLost(0);
    setFailed(null);
    try {
      const list = await rpc<CopyList>("adminExport", { user_id: user.id });
      const all = list.clients.reduce((n, c) => n + c.files, 0);
      const say = (done: number) => all && setStep(`${Math.min(done, all)} of ${all} ${all === 1 ? "file" : "files"}`);
      say(0);
      const { zip, missing } = await makeCopy(list, (id) => rpc<ClientCopy>("adminExport", { user_id: user.id, project_id: id }), say);
      const url = URL.createObjectURL(zip);
      const a = document.createElement("a");
      a.href = url;
      a.download = freeName(`${list.name}.zip`, new Set());
      a.click();
      // Safari reads it after the click.
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setLost(missing);
    } catch (err) {
      console.error(err);
      setFailed("The copy could not be made. Try again.");
    } finally {
      setStep(null);
    }
  }

  return {
    busy: step !== null,
    button: (
      <Button variant="link" className="!text-[13px] tabular-nums" aria-live="polite" onClick={run}>
        {step ?? "Download a copy"}
      </Button>
    ),
    note: failed ? <ErrorNote message={failed} /> : lost ? <ErrorNote message={`${lost} ${lost === 1 ? "file" : "files"} could not be added.`} /> : null,
  };
}

/** In Edit of a User. */
export function DownloadCopy({ user }: { user: AdminUser }) {
  const copy = useCopy(user);
  return (
    <div className="space-y-2 border-t border-line pt-3">
      {copy.button}
      {copy.note}
    </div>
  );
}

/* ---------- Closing and deleting ---------- */

/** What deleting takes away, in numbers. */
function goes(h: AccountHolds): string {
  const parts = [...count(h.clients, "client"), ...count(h.conversations, "conversation"), ...(h.clients ? [] : count(h.requests, "request")), ...count(h.files, "file")];
  return `${parts.length ? `${names(parts)}. ` : ""}This cannot be undone.`;
}

/**
 * One window for a person who leaves. It closes the account, or deletes it with everything it holds. `closed`: the account
 * is closed already, so only deleting is left. `people` are the open ones.
 */
export function CloseDialog({ open, onClose, user, people, closed = false, onClosed, onDeleted }: { open: boolean; onClose: () => void; user: AdminUser; people: AdminUser[]; closed?: boolean; onClosed: (id: string) => void; onDeleted: (id: string) => void }) {
  const formId = useId();
  const toast = useToast();
  const isUser = user.role === "agent";
  const served = closed ? [] : people.filter((u) => u.role === "agent" && user.assigned_agent_ids.includes(u.id));
  const others = people.filter((u) => u.role === "va" && u.id !== user.id);
  // With nobody chosen, a User whom another VA serves as well still has that one.
  const alone = served.filter((u) => !others.some((v) => v.assigned_agent_ids.includes(u.id)));
  const [next, setNext] = useState(others.length === 1 ? others[0].id : others.length ? "" : "none");
  const [asked, setAsked] = useState(false);
  const [deleting, setDeleting] = useState(closed);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const holds = useLoad(() => rpc<AccountHolds>("adminAccountHolds", { user_id: user.id }), []);
  const copy = useCopy(user);
  const name = user.name.trim();
  const mustType = !!holds.data && (holds.data.clients > 0 || holds.data.requests > 0);
  const choose = served.length > 0 && !next;
  const successor = served.length ? { successor_id: next === "none" ? null : next } : {};

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || (deleting && (!holds.data || (mustType && typed.trim() !== name)))) return;
    setAsked(true);
    if (choose) return setDeleting(false);
    setBusy(true);
    setFailed(null);
    try {
      await rpc(deleting ? "adminDeleteUser" : "adminSetClosed", { user_id: user.id, ...successor, ...(deleting ? { confirm: typed } : { closed: true }) });
      if (deleting) {
        toast(isUser ? `${name} and everything in the account are deleted.` : `${name} is deleted.`);
        onDeleted(user.id);
      } else {
        toast(`${first(user.name)}'s account is closed.`);
        onClosed(user.id);
      }
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
      setBusy(false);
      // What was not deleted to the end is closed already.
      if (deleting && !closed) onClosed("");
    }
  }

  const enterGuard = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && composing(e)) e.preventDefault();
  };

  if (deleting)
    return (
      <Modal
        open={open}
        onClose={onClose}
        // The name is typed again to be sure. It is nothing to keep.
        losing={false}
        title={isUser ? `Delete ${name} and everything in the account?` : `Delete ${name}?`}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            {/* Its own key: the button that opened this one must not become it. */}
            <Button key="delete" type="submit" form={formId} variant="danger" busy={busy} disabled={!holds.data || (mustType && typed.trim() !== name)}>
              {isUser ? "Delete everything" : "Delete account"}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
          {holds.error ? <ErrorNote message={holds.error} onRetry={() => holds.reload()} /> : <p className={cx("text-sm text-ink-2", !holds.data && "invisible")}>{holds.data ? goes(holds.data) : "Loading"}</p>}
          {mustType ? (
            <Field label={`Type ${name} to delete`}>
              <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </Field>
          ) : null}
          {failed ? <ErrorNote message={failed} /> : null}
        </form>
      </Modal>
    );

  const canDelete = isUser || holds.data?.work === false;
  return (
    <Modal
      open={open}
      onClose={onClose}
      losing={false}
      title={`Close ${first(user.name)}'s account?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button key="close" type="submit" form={formId} variant="danger" busy={busy}>
            Close account
          </Button>
          {isUser || canDelete ? (
            <div className="flex w-full flex-wrap justify-end gap-x-5 pt-1">
              {isUser ? copy.button : null}
              {canDelete ? (
                <Button
                  variant="link"
                  className="!text-[13px] !text-ink-2"
                  disabled={busy || copy.busy}
                  onClick={() => {
                    setAsked(true);
                    if (choose) return;
                    setFailed(null);
                    setDeleting(true);
                  }}
                >
                  {isUser ? "Delete everything instead" : "Delete account instead"}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      }
    >
      <form id={formId} onSubmit={submit} onKeyDown={enterGuard} noValidate className="space-y-4">
        {served.length ? (
          <Field label={`Who takes over ${names(served.map((u) => first(u.name)))}?`} error={asked && choose ? "Choose who takes over." : null}>
            <Select value={next} onChange={(e) => setNext(e.target.value)}>
              {others.length > 1 ? <option value="">Choose</option> : null}
              {others.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              <option value="none">No one yet</option>
            </Select>
          </Field>
        ) : null}
        <p className="text-sm text-ink-2">
          {first(user.name)} cannot sign in from now on. Everything stays here. You can open the account again. {next === "none" && alone.length ? `${names(alone.map((u) => first(u.name)))} ${alone.length === 1 ? "has" : "have"} no assistant until you choose one.` : null}
        </p>
        {copy.note}
        {failed ? <ErrorNote message={failed} /> : null}
      </form>
    </Modal>
  );
}

/* ---------- The closed ones ---------- */

const ROLE = { agent: "User", va: "VA", admin: "Admin" };

/** At the bottom of Admin, folded until it is asked for. */
export function ClosedAccounts({ people, leaving, onOpened, onDelete, onGone }: { people: AdminUser[]; leaving: string[]; onOpened: (id: string) => void; onDelete: (u: AdminUser) => void; onGone: (id: string) => void }) {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!people.length) return null;

  async function openAgain(u: AdminUser) {
    setBusy(u.id);
    setFailed(null);
    try {
      await rpc("adminSetClosed", { user_id: u.id, closed: false });
      onOpened(u.id);
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-8">
      <h2>
        <button type="button" aria-expanded={shown} onClick={() => setShown((v) => !v)} className="btn row-press -ml-1 flex items-center gap-1.5 rounded px-1 text-[15px] font-semibold pointer-coarse:min-h-11">
          Closed accounts
          <span className="font-normal tabular-nums text-ink-3">{people.length}</span>
          <ChevronDown className={cx("h-4 w-4 text-ink-3 transition-transform", shown && "rotate-180")} aria-hidden />
        </button>
      </h2>
      <Fold open={shown} enter>
        <Card className="mt-2 overflow-hidden">
          <ul className="divide-y divide-line">
            {people.map((u) => (
              <Fold as="li" key={u.id} open={!leaving.includes(u.id)} onGone={() => onGone(u.id)}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="truncate font-medium">
                      {u.name}
                      <span className="font-normal text-ink-3">, {ROLE[u.role]}</span>
                    </div>
                    <div className="truncate text-[13px] text-ink-3">{u.email}</div>
                  </div>
                  <div className="-ml-2 flex items-center">
                    <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:!h-11" aria-label={`Open ${u.name} again`} busy={busy === u.id} onClick={() => openAgain(u)}>
                      Open again
                    </Button>
                    {u.work ? null : (
                      <Button size="sm" variant="ghost" className="!px-2 !text-bad pointer-coarse:!h-11" aria-label={`Delete ${u.name}`} onClick={() => onDelete(u)}>
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              </Fold>
            ))}
          </ul>
        </Card>
      </Fold>
      {failed ? <ErrorNote className="mt-2" message={failed} /> : null}
    </section>
  );
}
