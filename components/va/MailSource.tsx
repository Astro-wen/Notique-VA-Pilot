"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { ago, dateTime, isPast } from "@/lib/client/format";
import type { MailCheckResult, MailSender, MailStatus, MailboxInfo, Project } from "@/lib/types";
import { Badge, Button, Card, Fold, SectionTitle, Select, cx, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";
import { useHeld, useLiveRows } from "./live";

export interface MailState {
  status: MailStatus | null;
  /** True once the first answer for this user is in, whatever it was. */
  ready: boolean;
  busy: string | null;
  /** What went wrong with the last call, by its key. Shown next to the button that made the call. */
  problem: { key: string; message: string } | null;
  run: (key: string, fn: string, args: Record<string, unknown>, done?: string) => Promise<boolean>;
}

const MORE_WAITING = "More email is waiting for the next check.";

/** What the last check brought in: "2 conversations filed. 1 sender needs a client." */
function checkSummary(result: MailCheckResult | null): string {
  if (!result) return "";
  const parts: string[] = [];
  if (result.conversations) parts.push(result.conversations === 1 ? "1 conversation filed." : `${result.conversations} conversations filed.`);
  if (result.suggested) parts.push(result.suggested === 1 ? "1 sender needs a client." : `${result.suggested} senders need a client.`);
  if (parts.length) return parts.join(" ");
  // A check that had to stop early cannot say there is nothing new.
  return result.complete ? "No new email." : MORE_WAITING;
}

/** The mailbox of the user being served: its status, and the calls that change it. */
export function useMail(nav: VaNav, onFiled: () => void): MailState {
  const toast = useToast();
  const agentId = nav.agent.id;
  const { refreshCounts } = nav;
  // The status on screen, with the user it belongs to. A refresh that fails keeps it there.
  const kept = useRef<{ agentId: string; status: MailStatus } | null>(null);
  // The user whose first answer is in. Until then the page does not know whether it has an Email card.
  const [settled, setSettled] = useState<string | null>(null);
  const { data, setData, reload } = useLoad(
    () =>
      rpc<MailStatus>("mailStatus", { agent_id: agentId })
        .then(
          (status) => ({ agentId, status }),
          // An older server, missing tables or no connection. The mail parts stay hidden and the page never sees an error.
          () => (kept.current?.agentId === agentId ? kept.current : null),
        )
        .finally(() => setSettled(agentId)),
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
  const [problem, setProblem] = useState<{ agentId: string; key: string; message: string } | null>(null);

  const filed = useRef(onFiled);
  useEffect(() => {
    filed.current = onFiled;
  });
  const serving = useRef(agentId);
  useEffect(() => {
    serving.current = agentId;
  }, [agentId]);

  // When a check ends, the queue has new conversations. The Email card itself says what the check found.
  const check = useRef<{ agentId: string; running: boolean }>({ agentId, running: false });
  useEffect(() => {
    if (check.current.agentId !== agentId) check.current = { agentId, running: false };
    if (!status) return;
    if (check.current.running && !syncing) filed.current();
    check.current.running = syncing;
  }, [agentId, status, syncing]);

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
      setProblem((p) => (p?.key === key ? null : p));
      try {
        const next = await rpc<MailStatus>(fn, { agent_id: agentId, ...args });
        // The answer is for the user who was being served when the button was pressed.
        if (serving.current === agentId) {
          setData({ agentId, status: next });
          if (next.mailbox?.syncing && check.current.agentId === agentId) check.current.running = true;
        }
        if (done) toast(done);
        refreshCounts();
        return true;
      } catch (err) {
        // The answer goes next to the button that was pressed.
        setProblem({ agentId, key, message: (err as Error).message });
        return false;
      } finally {
        setBusy((now) => (now === key ? null : now));
        // Drops a refresh that was already on its way with an older picture, and shows the mailbox as it is now.
        if (serving.current === agentId) void reload(true);
      }
    },
    [agentId, refreshCounts, reload, setData, toast],
  );

  return { status, ready: settled === agentId, busy, problem: problem?.agentId === agentId ? problem : null, run };
}

function statusLine(status: MailStatus, box: MailboxInfo, checking: boolean): { text: string; bad?: boolean } {
  if (checking) return { text: "Checking now" };
  if (box.last_error) return { text: box.last_error, bad: true };
  if (status.projects_with_email === 0 && status.senders.length === 0) return { text: "No client has an email address yet." };
  if (!box.last_sync_at) return { text: "Not checked yet" };
  return { text: `Checked ${ago(box.last_sync_at).toLowerCase()}. ${checkSummary(box.last_result)}`.trim() };
}

/** The Email card on Data sources. Not drawn when the server has no mail set up. */
export function MailCard({ mail, nav, week }: { mail: MailState; nav: VaNav; week: { count_week: number; last_at: string | null } | undefined }) {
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

  // Connecting and disconnecting swap the card's buttons, so the focus follows to the button that is there now.
  const actions = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const connected = !!box;
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const at = document.activeElement;
    // Check now cannot take the focus while the first check runs.
    if (!at || at === document.body) actions.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [connected]);

  if (!status || !status.available) return null;

  async function swap(key: "connect" | "disconnect") {
    refocus.current = true;
    const ok = await mail.run(key, key === "connect" ? "connectMailbox" : "disconnectMailbox", {});
    if (!ok) refocus.current = false;
  }

  const first = nav.agent.name.split(" ")[0];
  const checking = !!box && (box.syncing || mail.busy === "check");
  const line = box ? statusLine(status, box, checking) : null;
  const problem = mail.problem && ["check", "connect", "disconnect"].includes(mail.problem.key) ? mail.problem.message : null;

  return (
    <Card className={cx("flex flex-col p-4", !box && "border-dashed")}>
      <div className="flex items-center gap-3">
        <div className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page", box ? "text-ink-2" : "text-ink-3")}>
          <Mail className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-semibold">Email</span>
            <Badge>Practice mailbox</Badge>
          </div>
          <div className="text-xs tabular-nums text-ink-3">{box ? weekLine(week?.count_week ?? 0, week?.last_at) : "Not connected"}</div>
        </div>
      </div>
      <p role="status" className={cx("mt-3 flex-1 text-[13px] tabular-nums", problem || line?.bad ? "text-bad" : "text-ink-2")}>
        {problem ?? (line ? line.text : `Simulated client email for ${first}, for testing.`)}
      </p>
      <div ref={actions} className="mt-4 flex items-center justify-between gap-2">
        {box ? (
          <>
            <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} busy={checking} disabled={mail.busy === "disconnect" || (!!again && !isPast(again))} onClick={() => void mail.run("check", "checkMail", {})}>
              Check now
            </Button>
            <Button variant="ghost" size="sm" className="-mr-2 !px-2 text-ink-3" busy={mail.busy === "disconnect"} disabled={mail.busy === "check"} onClick={() => void swap("disconnect")}>
              Disconnect
            </Button>
          </>
        ) : (
          <Button size="sm" busy={mail.busy === "connect"} onClick={() => void swap("connect")}>
            Connect practice mailbox
          </Button>
        )}
      </div>
    </Card>
  );
}

/** "3 this week, last 4h ago" */
export function weekLine(count: number, last: string | null | undefined): string {
  return count ? `${count} this week, last ${ago(last).toLowerCase()}` : "None this week";
}

/** The client picker of one sender's row. */
function selectOf(list: HTMLElement | null, email: string): HTMLSelectElement | null {
  return Array.from(list?.querySelectorAll("select") ?? []).find((el) => el.dataset.sender === email) ?? null;
}

function countLine(s: MailSender, tz: string): string {
  const when = dateTime(s.last_sent_at, tz);
  if (s.message_count === 1) return when ? `1 email, ${when}` : "1 email";
  return when ? `${s.message_count} emails, last ${when}` : `${s.message_count} emails`;
}

const NO_SENDERS: MailSender[] = [];
const senderEmail = (s: MailSender) => s.email;

/** Senders whose name matches a client while their address is on no client's card. The VA says whose they are. */
export function MailSenders({ mail, nav, projects }: { mail: MailState; nav: VaNav; projects: Project[] }) {
  const agentId = nav.agent.id;
  // "Not a client" cannot be taken back on the server, so it waits while Undo is on offer.
  const { hidden, hold } = useHeld();
  const waiting = mail.status?.available ? mail.status.senders : NO_SENDERS;
  const held = (s: MailSender) => hidden.includes(`sender:${agentId}:${s.email}`);
  const senders = waiting.some(held) ? waiting.filter((s) => !held(s)) : waiting;
  const { list: rows, gone } = useLiveRows(senders, senderEmail);
  const [picked, setPicked] = useState<Record<string, string>>({});
  // Several rows can be on their way at once when the VA clicks down the list.
  const [working, setWorking] = useState<Record<string, boolean>>({});
  // A row whose Add was pressed with no client chosen says so itself.
  const [unpicked, setUnpicked] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);

  // When a row leaves, the focus moves to the row that takes its place, so the list can be worked through without a mouse.
  const handOff = useRef<{ gone: string; to: string } | null>(null);
  useEffect(() => {
    const move = handOff.current;
    if (!move || senders.some((s) => s.email === move.gone)) return;
    handOff.current = null;
    const at = document.activeElement;
    if (!at || at === document.body || at.closest("[inert]")) selectOf(list.current, move.to)?.focus({ preventScroll: true });
  }, [senders]);

  if (rows.length === 0) return null;
  const tz = nav.agent.timezone;

  function chosen(s: MailSender): string {
    const id = s.email in picked ? picked[s.email] : (s.suggested_project_id ?? "");
    return projects.some((p) => p.id === id) ? id : "";
  }

  function handOffFrom(s: MailSender) {
    const at = senders.findIndex((x) => x.email === s.email);
    const neighbour = senders[at + 1] ?? senders[at - 1];
    handOff.current = neighbour ? { gone: s.email, to: neighbour.email } : null;
  }

  async function add(s: MailSender) {
    const project = projects.find((p) => p.id === chosen(s));
    if (!project) {
      setUnpicked(s.email);
      selectOf(list.current, s.email)?.focus();
      return;
    }
    handOffFrom(s);
    // A busy button cannot hold the focus. Someone working by keyboard gets it back on this row if the call fails.
    const byKey = !!document.activeElement?.matches("button:focus-visible");
    setWorking((w) => ({ ...w, [s.email]: true }));
    const ok = await mail.run(`add:${s.email}`, "resolveMailSender", { email: s.email, action: "add", project_id: project.id }, `Added to ${project.client_name}.`);
    if (!ok && handOff.current?.gone === s.email) handOff.current = null;
    setWorking((w) => {
      const rest = { ...w };
      delete rest[s.email];
      return rest;
    });
    if (!ok && byKey)
      window.setTimeout(() => {
        if (document.activeElement === document.body) selectOf(list.current, s.email)?.focus();
      }, 0);
  }

  function dismiss(s: MailSender) {
    setUnpicked((email) => (email === s.email ? null : email));
    handOffFrom(s);
    hold(`sender:${agentId}:${s.email}`, `${s.name || s.email} is not a client. Their email is not kept.`, async () => {
      const ok = await mail.run(`dismiss:${s.email}`, "resolveMailSender", { email: s.email, action: "dismiss" });
      if (!ok) throw new Error(`${s.name || s.email} could not be removed. Try again.`);
    });
  }

  return (
    <Card className="mt-5">
      <SectionTitle className="border-b border-line px-4 py-3">
        Senders that need a client
        {senders.length > 1 ? <span className="ml-1.5 font-normal tabular-nums text-ink-3">{senders.length}</span> : null}
      </SectionTitle>
      <ul ref={list} className="divide-y divide-line">
        {rows.map(({ row: s, leaving, entering }) => {
          // One dark button: the sender on top. When that row leaves, the next one takes it. Both kinds have one width, so the column stays straight.
          const next = senders[0]?.email === s.email;
          const problem = mail.problem?.key === `add:${s.email}` ? mail.problem.message : unpicked === s.email && !chosen(s) ? "Choose a client first." : null;
          return (
            <Fold as="li" key={s.email} open={!leaving} enter={entering} onGone={() => gone(s.email)}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                {/* Below the widest layout the text takes its own line, so the address is never squeezed by the controls. */}
                <div className="w-full min-w-0 xl:w-auto xl:flex-1">
                  <div className="truncate font-medium">{s.name}</div>
                  <div className="break-all text-xs text-ink-3">{s.email}</div>
                  <div className="text-xs tabular-nums text-ink-3">{countLine(s, tz)}</div>
                </div>
                <Select
                  data-sender={s.email}
                  className={cx("!h-8 min-w-0 sm:max-w-72 sm:grow sm:basis-40", problem && "!border-bad")}
                  aria-label={`Client for ${s.name || s.email}`}
                  aria-invalid={problem ? true : undefined}
                  value={chosen(s)}
                  disabled={!!working[s.email]}
                  onChange={(e) => setPicked((p) => ({ ...p, [s.email]: e.target.value }))}
                >
                  <option value="">Choose a client</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.client_name}
                    </option>
                  ))}
                </Select>
                {/* The two answers stay side by side at every width. */}
                <div className="flex items-center gap-3">
                  <Button size="sm" variant={next ? "primary" : "outline"} className={next ? "border border-transparent" : undefined} busy={!!working[s.email]} onClick={() => void add(s)}>
                    Add to client
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!!working[s.email]} onClick={() => dismiss(s)}>
                    Not a client
                  </Button>
                </div>
                {problem ? (
                  <div role="alert" className="w-full text-[13px] text-bad xl:text-right">
                    {problem}
                  </div>
                ) : null}
              </div>
            </Fold>
          );
        })}
      </ul>
    </Card>
  );
}
