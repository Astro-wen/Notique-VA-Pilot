"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { ago, dateTime, isPast } from "@/lib/client/format";
import type { MailCheckResult, MailSender, MailStatus, MailboxInfo, Project } from "@/lib/types";
import { Badge, Button, Card, Modal, SectionTitle, Select, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";

export interface MailState {
  status: MailStatus | null;
  busy: string | null;
  run: (key: string, fn: string, args: Record<string, unknown>, done?: string) => Promise<boolean>;
}

/** The calls that start a check on the person's own press. Only these get a result toast when the check ends. */
const STARTS_CHECK = ["connectMailbox", "checkMail"];

const MORE_WAITING = "More email is waiting for the next check.";

function checkSummary(result: MailCheckResult | null): string {
  const filed = result?.conversations ?? 0;
  const waiting = result?.suggested ?? 0;
  const parts: string[] = [];
  if (filed) parts.push(filed === 1 ? "1 conversation filed." : `${filed} conversations filed.`);
  if (waiting) parts.push(waiting === 1 ? "1 sender needs a client." : `${waiting} senders need a client.`);
  if (parts.length) return parts.join(" ");
  // A check that had to stop early cannot say there is nothing new.
  return result && !result.complete ? MORE_WAITING : "No new email.";
}

/** The mailbox of the user being served: its status, and the calls that change it. */
export function useMail(nav: VaNav, onFiled: () => void): MailState {
  const toast = useToast();
  const agentId = nav.agent.id;
  const { refreshCounts } = nav;
  // The status on screen, with the user it belongs to. A refresh that fails keeps it there.
  const kept = useRef<{ agentId: string; status: MailStatus } | null>(null);
  const { data, setData, reload } = useLoad(
    () =>
      rpc<MailStatus>("mailStatus", { agent_id: agentId }).then(
        (status) => ({ agentId, status }),
        // An older server, missing tables or no connection. The mail parts stay hidden and the page never sees an error.
        () => (kept.current?.agentId === agentId ? kept.current : null),
      ),
    [agentId],
    { refreshMs: 30000 },
  );
  useEffect(() => {
    if (data) kept.current = data;
  }, [data]);
  // For one render after a switch the loaded status still belongs to the user before.
  const status = data && data.agentId === agentId ? data.status : null;
  const syncing = !!status?.mailbox?.syncing;
  const [busy, setBusy] = useState<string | null>(null);

  const filed = useRef(onFiled);
  useEffect(() => {
    filed.current = onFiled;
  });
  const serving = useRef(agentId);
  useEffect(() => {
    serving.current = agentId;
  }, [agentId]);

  // One check, from start to end: whether it was running at the last look, whether this browser
  // started it, and when the mailbox was last checked before it.
  const check = useRef<{ agentId: string; running: boolean; mine: boolean; before: string | null }>({ agentId, running: false, mine: false, before: null });
  useEffect(() => {
    if (check.current.agentId !== agentId) check.current = { agentId, running: false, mine: false, before: null };
    if (!status) return;
    const was = check.current;
    if (was.running && !syncing) {
      filed.current();
      const box = status.mailbox;
      // A check that died leaves the time of the last check as it was, and has no result to report.
      if (was.mine && box?.status === "on" && box.last_sync_at !== was.before) {
        if (box.last_error) toast(box.last_error, { tone: "error" });
        else toast(checkSummary(box.last_result));
      }
      was.mine = false;
    }
    was.running = syncing;
  }, [agentId, status, syncing, toast]);

  useEffect(() => {
    if (!syncing) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload(true);
    }, 4000);
    return () => window.clearInterval(id);
  }, [syncing, reload]);

  const run = useCallback(
    async (key: string, fn: string, args: Record<string, unknown>, done?: string) => {
      setBusy(key);
      try {
        const next = await rpc<MailStatus>(fn, { agent_id: agentId, ...args });
        // The answer is for the user who was being served when the button was pressed.
        if (serving.current === agentId) {
          setData({ agentId, status: next });
          if (next.mailbox?.syncing && check.current.agentId === agentId) {
            check.current.running = true;
            if (STARTS_CHECK.includes(fn)) {
              check.current.mine = true;
              check.current.before = next.mailbox.last_sync_at;
            }
          }
        }
        if (done) toast(done);
        refreshCounts();
        return true;
      } catch (err) {
        toast((err as Error).message, { tone: "error" });
        return false;
      } finally {
        setBusy((now) => (now === key ? null : now));
        // Drops a refresh that was already on its way with an older picture, and shows the mailbox as it is now.
        if (serving.current === agentId) void reload(true);
      }
    },
    [agentId, refreshCounts, reload, setData, toast],
  );

  return { status, busy, run };
}

function statusLine(status: MailStatus, box: MailboxInfo, checking: boolean): { text: string; bad?: boolean } {
  if (checking) return { text: "Checking now" };
  if (box.last_error) return { text: box.last_error, bad: true };
  if (box.last_result && !box.last_result.complete) return { text: MORE_WAITING };
  if (status.projects_with_email === 0 && status.senders.length === 0) return { text: "No project has an email address yet" };
  if (box.last_sync_at) return { text: `Checked ${ago(box.last_sync_at).toLowerCase()}` };
  return { text: "Not checked yet" };
}

/** The Email card on Data sources. Hidden until the server says mail is set up. */
export function MailCard({ mail, nav, week }: { mail: MailState; nav: VaNav; week: { count_week: number; last_at: string | null } | undefined }) {
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  const status = mail.status;
  const box = status?.mailbox?.status === "on" ? status.mailbox : null;
  const again = box?.check_again_at ?? null;

  // Check now wakes up by itself once the wait is over.
  const [, wake] = useState(0);
  useEffect(() => {
    if (!again) return;
    const left = new Date(again).getTime() - Date.now();
    if (left <= 0) return;
    const id = window.setTimeout(() => wake((n) => n + 1), left + 100);
    return () => window.clearTimeout(id);
  }, [again]);

  // After a disconnect the button that was pressed is gone, so the focus moves to the one control the card has left.
  const connectSlot = useRef<HTMLDivElement>(null);
  const focusConnect = useRef(false);
  useEffect(() => {
    if (dialog !== null || !focusConnect.current) return;
    focusConnect.current = false;
    const at = document.activeElement;
    if (!at || at === document.body) connectSlot.current?.querySelector("button")?.focus();
  }, [dialog]);

  if (!status || !status.available) return null;

  async function connect() {
    await mail.run("connect", "connectMailbox", {});
    setDialog(null);
  }
  async function disconnect() {
    focusConnect.current = await mail.run("disconnect", "disconnectMailbox", {}, "Mailbox disconnected.");
    setDialog(null);
  }

  const first = nav.agent.name.split(" ")[0];
  const checking = !!box && (box.syncing || mail.busy === "check");
  const line = box ? statusLine(status, box, checking) : null;

  return (
    <>
      {box && line ? (
        <Card className="flex flex-col p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page text-ink-2">
              <Mail className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold">Email</span>
                <Badge>Practice mailbox</Badge>
              </div>
              <div className="text-xs text-ink-3">{week?.count_week ? `${week.count_week} this week, last ${ago(week.last_at).toLowerCase()}` : "None this week"}</div>
            </div>
          </div>
          <p className={`mt-3 flex-1 text-[13px] ${line.bad ? "text-bad" : "text-ink-2"}`}>{line.text}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} busy={checking} disabled={!!again && !isPast(again)} onClick={() => void mail.run("check", "checkMail", {})}>
              Check now
            </Button>
            <Button variant="link" size="sm" onClick={() => setDialog("disconnect")}>
              Disconnect
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="flex flex-col border-dashed p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page text-ink-3">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <div className="font-semibold">Email</div>
              <div className="text-xs text-ink-3">Not connected</div>
            </div>
          </div>
          {/* The button sits on the same line as the buttons of the cards beside it. */}
          <div ref={connectSlot} className="mt-4 flex flex-1 items-end">
            <Button size="sm" onClick={() => setDialog("connect")}>
              Connect practice mailbox
            </Button>
          </div>
        </Card>
      )}

      <Modal
        open={dialog === "connect"}
        onClose={() => setDialog(null)}
        title="Connect the practice mailbox"
        footer={
          <>
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button data-autofocus variant="primary" busy={mail.busy === "connect"} onClick={connect}>
              Connect
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">Simulated client email for {nav.agent.name}, for testing. New email arrives for about two weeks.</p>
      </Modal>

      <Modal
        open={dialog === "disconnect"}
        onClose={() => setDialog(null)}
        title="Disconnect this mailbox?"
        footer={
          <>
            <Button data-autofocus onClick={() => setDialog(null)}>
              Keep connected
            </Button>
            <Button variant="danger" busy={mail.busy === "disconnect"} onClick={disconnect}>
              Disconnect
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">No new email is collected for {first}. Filed conversations stay.</p>
      </Modal>
    </>
  );
}

const NO_SENDERS: MailSender[] = [];

/** The client picker of one sender's row. */
function selectOf(list: HTMLElement | null, email: string): HTMLSelectElement | null {
  return Array.from(list?.querySelectorAll("select") ?? []).find((el) => el.dataset.sender === email) ?? null;
}

function countLine(s: MailSender, tz: string): string {
  const when = dateTime(s.last_sent_at, tz);
  if (s.message_count === 1) return when ? `1 email, ${when}` : "1 email";
  return when ? `${s.message_count} emails, last ${when}` : `${s.message_count} emails`;
}

/** Senders whose name matches a client while their address is on no project. The VA says whose they are. */
export function MailSenders({ mail, nav, projects }: { mail: MailState; nav: VaNav; projects: Project[] }) {
  const toast = useToast();
  const senders = mail.status?.available ? mail.status.senders : NO_SENDERS;
  const [picked, setPicked] = useState<Record<string, string>>({});
  // Several rows can be on their way at once when the VA clicks down the list.
  const [working, setWorking] = useState<Record<string, "add" | "dismiss">>({});
  const list = useRef<HTMLUListElement>(null);

  // When a row leaves, the focus moves to the row that takes its place, so the list can be worked through without a mouse.
  const handOff = useRef<{ gone: string; to: string } | null>(null);
  useEffect(() => {
    const move = handOff.current;
    if (!move || senders.some((s) => s.email === move.gone)) return;
    handOff.current = null;
    const at = document.activeElement;
    if (!at || at === document.body) selectOf(list.current, move.to)?.focus({ preventScroll: true });
  }, [senders]);

  if (senders.length === 0) return null;
  const tz = nav.agent.timezone;

  function chosen(s: MailSender): string {
    const id = s.email in picked ? picked[s.email] : (s.suggested_project_id ?? "");
    return projects.some((p) => p.id === id) ? id : "";
  }

  async function resolve(s: MailSender, action: "add" | "dismiss", project?: Project) {
    const at = senders.findIndex((x) => x.email === s.email);
    const neighbour = senders[at + 1] ?? senders[at - 1];
    handOff.current = neighbour ? { gone: s.email, to: neighbour.email } : null;
    setWorking((w) => ({ ...w, [s.email]: action }));
    const ok = await mail.run(`${action}:${s.email}`, "resolveMailSender", { email: s.email, action, project_id: project?.id }, project ? `Saved on ${project.client_name}.` : undefined);
    if (!ok && handOff.current?.gone === s.email) handOff.current = null;
    setWorking((w) => {
      const rest = { ...w };
      delete rest[s.email];
      return rest;
    });
  }

  function add(s: MailSender) {
    const project = projects.find((p) => p.id === chosen(s));
    if (!project) {
      toast("Choose a client.", { tone: "error" });
      selectOf(list.current, s.email)?.focus();
      return;
    }
    void resolve(s, "add", project);
  }

  return (
    <Card className="mt-5">
      <SectionTitle className="border-b border-line px-4 py-3">Senders that need a client ({senders.length})</SectionTitle>
      <ul ref={list} className="divide-y divide-line">
        {senders.map((s) => (
          <li key={s.email} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            {/* Below the widest layout the text takes its own line, so the address is never squeezed by the controls. */}
            <div className="w-full min-w-0 xl:w-auto xl:flex-1">
              <div className="truncate font-medium">{s.name}</div>
              <div className="break-all text-xs text-ink-3">{s.email}</div>
              <div className="text-xs text-ink-3">{countLine(s, tz)}</div>
            </div>
            <Select data-sender={s.email} className="!h-8 min-w-0 sm:max-w-72 sm:grow sm:basis-40" aria-label={`Client for ${s.name || s.email}`} value={chosen(s)} disabled={!!working[s.email]} onChange={(e) => setPicked((p) => ({ ...p, [s.email]: e.target.value }))}>
              <option value="">Choose a client</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name}
                </option>
              ))}
            </Select>
            {/* The two answers stay side by side at every width. */}
            <div className="flex items-center gap-3">
              <Button size="sm" variant="primary" busy={working[s.email] === "add"} disabled={working[s.email] === "dismiss"} onClick={() => add(s)}>
                Add to client
              </Button>
              <Button size="sm" variant="ghost" busy={working[s.email] === "dismiss"} disabled={working[s.email] === "add"} onClick={() => void resolve(s, "dismiss")}>
                Not a client
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
