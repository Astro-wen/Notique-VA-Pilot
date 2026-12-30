"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Mail, RefreshCw } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { agoWords, dateTime, inSentence, isPast } from "@/lib/client/format";
import type { MailCheckResult, MailSender, MailStatus, MailboxInfo, Project, QueueResult } from "@/lib/types";
import { Button, Card, Empty, ErrorNote, PageHeader, SectionTitle, Select, Spinner, cx, motionMs, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";
import { HeldRow } from "./HeldRow";
import { useHeld, useLiveRows, type SendOptions } from "./live";

interface MailState {
  status: MailStatus | null;
  /** True once the first answer for this user is in, whatever it was. */
  ready: boolean;
  busy: string | null;
  /** What went wrong with the last call, by its key. Shown next to the button that made the call. */
  problem: { key: string; message: string } | null;
  run: (key: string, fn: string, args: Record<string, unknown>, how?: SendOptions) => Promise<boolean>;
}

const MORE_WAITING = "There is more email. Check again.";

/** What the last check brought in: "2 new conversations." Senders without a client are in the list below, so they are not counted here. */
function checkSummary(result: MailCheckResult | null): string {
  if (!result) return "";
  if (result.conversations) return result.conversations === 1 ? "1 new conversation." : `${result.conversations} new conversations.`;
  if (result.suggested) return "";
  // A check that had to stop early cannot say there is nothing new.
  return result.complete ? "No new email." : MORE_WAITING;
}

/** The mailbox of the user being served: its status, and the calls that change it. */
function useMail(nav: VaNav, onFiled: () => void): MailState {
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
    async (key: string, fn: string, args: Record<string, unknown>, how?: SendOptions) => {
      setBusy(key);
      setProblem((p) => (p?.key === key ? null : p));
      try {
        const next = await rpc<MailStatus>(fn, { agent_id: agentId, ...args }, how);
        // The answer is for the user who was being served when the button was pressed.
        if (serving.current === agentId) {
          setData({ agentId, status: next });
          if (next.mailbox?.syncing && check.current.agentId === agentId) check.current.running = true;
        }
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
    [agentId, refreshCounts, reload, setData],
  );

  return { status, ready: settled === agentId, busy, problem: problem?.agentId === agentId ? problem : null, run };
}

function statusLine(status: MailStatus, box: MailboxInfo, checking: boolean, tz: string): { text: string; bad?: boolean } {
  if (checking) return { text: "Checking now" };
  if (box.last_error) return { text: box.last_error, bad: true };
  if (status.projects_with_email === 0 && status.senders.length === 0) return { text: "No client has an email address yet." };
  if (!box.last_sync_at) return { text: "Not checked yet" };
  return { text: `Checked ${agoWords(box.last_sync_at, tz)}. ${checkSummary(box.last_result)}`.trim() };
}

/** The mailbox: connect it, check it, disconnect it. */
function MailCard({ mail, status, nav, week }: { mail: MailState; status: MailStatus; nav: VaNav; week: QueueResult["sources"]["email"] }) {
  const box = status.mailbox?.status === "on" ? status.mailbox : null;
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

  async function swap(key: "connect" | "disconnect") {
    refocus.current = true;
    const ok = await mail.run(key, key === "connect" ? "connectMailbox" : "disconnectMailbox", {});
    if (!ok) refocus.current = false;
  }

  const checking = !!box && (box.syncing || mail.busy === "check");
  const line = box ? statusLine(status, box, checking, nav.agent.timezone) : null;
  const problem = mail.problem && ["check", "connect", "disconnect"].includes(mail.problem.key) ? mail.problem.message : null;

  return (
    <Card className={cx("flex flex-col p-4", !box && "border-dashed")}>
      <div className="flex items-center gap-3">
        <div className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-page", box ? "text-ink-2" : "text-ink-3")}>
          <Mail className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Practice mailbox</div>
          {box ? <div className="text-xs tabular-nums text-ink-3">{weekLine(week.count_week, week.last_at, nav.agent.timezone)}</div> : null}
        </div>
      </div>
      <p role="status" className={cx("text-[13px] tabular-nums", (problem || line) && "mt-3", problem || line?.bad ? "text-bad" : "text-ink-2")}>
        {problem ?? line?.text}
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

/** "3 this week, last one 4 hours ago" */
function weekLine(count: number, last: string | null | undefined, tz: string): string {
  return count ? `${count} this week${count > 1 ? ", last one" : ","} ${agoWords(last, tz)}` : "None this week";
}

/** The client picker of one sender's row. */
function selectOf(list: HTMLElement | null, email: string): HTMLSelectElement | null {
  return Array.from(list?.querySelectorAll("select") ?? []).find((el) => el.dataset.sender === email) ?? null;
}

function countLine(s: MailSender, tz: string): string {
  const when = inSentence(dateTime(s.last_sent_at, tz));
  if (s.message_count === 1) return when ? `1 email, ${when}` : "1 email";
  return when ? `${s.message_count} emails, last one ${when}` : `${s.message_count} emails`;
}

const NO_SENDERS: MailSender[] = [];
const senderEmail = (s: MailSender) => s.email;

/** What the line of an answered sender says. Kept with the held call, outside the screen, so it is still there after a look at another page. */
const said = new Map<string, string>();

/** A click that lands on a row while it slides up, or right after, was meant for the row that stood there. */
const SETTLE_MS = 400;

/** Senders whose name matches a client while their address is on no client's card. The VA says whose they are. */
function MailSenders({ mail, nav, projects, inView }: { mail: MailState; nav: VaNav; projects: Project[]; /** Opened to work on these: the list comes into view. */ inView?: boolean }) {
  const agentId = nav.agent.id;
  const toast = useToast();
  // Neither answer can be taken back on the server, so both wait while Undo is on offer.
  const { hidden, hold, clock, undo, waiting: canUndo, forget } = useHeld();
  const all = mail.status?.available ? mail.status.senders : NO_SENDERS;
  const keyOf = (email: string) => `sender:${agentId}:${email}`;
  const held = (s: MailSender) => canUndo(keyOf(s.email));
  const answered = (s: MailSender) => hidden.includes(keyOf(s.email));
  // The senders still to answer, and those with the answered ones that still show their line.
  const senders = all.some(answered) ? all.filter((s) => !answered(s)) : all;
  const { list: rows, gone } = useLiveRows(
    all.filter((s) => !answered(s) || held(s)),
    senderEmail,
  );
  const [picked, setPicked] = useState<Record<string, string>>({});
  // A row whose Add was pressed with no client chosen says so itself.
  const [unpicked, setUnpicked] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const card = useRef<HTMLDivElement>(null);

  // An answer that went through needs no hiding any more. The same address may come up again one day.
  useEffect(() => {
    const here = new Set(all.map((s) => keyOf(s.email)));
    for (const key of hidden) if (key.startsWith(`sender:${agentId}:`) && !here.has(key)) forget(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, hidden, agentId]);

  // When a row leaves, the focus moves to the row that takes its place, so the list can be worked through without a mouse.
  const handOff = useRef<{ gone: string; to: string } | null>(null);
  useEffect(() => {
    const move = handOff.current;
    if (!move || senders.some((s) => s.email === move.gone)) return;
    handOff.current = null;
    const at = document.activeElement;
    if (!at || at === document.body || at.closest("[inert]")) selectOf(list.current, move.to)?.focus({ preventScroll: true });
  }, [senders]);

  // Rows move up when one above them turns into a line, and again when that line goes.
  const shape = rows.map((r) => `${r.row.email}${r.leaving ? " leaving" : held(r.row) ? " held" : ""}`);
  const settling = useRef<{ shape: string[]; from: number; until: number }>({ shape, from: 0, until: 0 });
  useEffect(() => {
    const was = settling.current.shape;
    const from = shape.findIndex((line, at) => line !== was[at]);
    if (from === -1 && shape.length === was.length) return;
    settling.current = { shape, from: from === -1 ? shape.length : from, until: performance.now() + motionMs("--motion-list-exit") + motionMs("--motion-list-collapse") + SETTLE_MS };
  });
  /** Runs an answer, unless the row was still moving. Only for the mouse, and only below the row that changed: the keyboard stays on its row. */
  function onRow(e: React.MouseEvent, at: number, run: () => void) {
    const { from, until } = settling.current;
    if (e.detail === 0 || at < from || e.timeStamp >= until) run();
  }

  // An email between a client and someone with the same name is filed with the client, so that someone no longer waits.
  // Seen when an address was added here and the check that followed took another sender off the list.
  const adding = useRef(false);
  const before = useRef<{ agentId: string; list: MailSender[] }>({ agentId, list: all });
  const alongside = useRef<string[]>([]);
  const checking = !!mail.status?.mailbox?.syncing;
  const filed = mail.status?.mailbox?.status === "on" ? (mail.status.mailbox.last_result?.filed ?? 0) : 0;
  useEffect(() => {
    if (before.current.agentId !== agentId) {
      adding.current = false;
      alongside.current = [];
    } else if (adding.current) {
      for (const s of before.current.list) if (!hidden.includes(keyOf(s.email)) && !all.some((x) => x.email === s.email)) alongside.current.push(s.name || s.email);
    }
    before.current = { agentId, list: all };
    if (checking || !adding.current) return;
    if (alongside.current.length && filed) for (const name of alongside.current) toast(`${name}'s email was filed too.`);
    if (alongside.current.length || filed) adding.current = false;
    alongside.current = [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, agentId, checking, filed]);

  const shown = rows.length > 0;
  useEffect(() => {
    if (inView && shown) card.current?.scrollIntoView({ block: "start" });
  }, [inView, shown]);

  if (!shown) return null;
  const tz = nav.agent.timezone;

  function chosen(s: MailSender): string {
    const id = s.email in picked ? picked[s.email] : (s.suggested_project_id ?? "");
    return projects.some((p) => p.id === id) ? id : "";
  }

  /** Takes the sender off the list with one line in its place. The call goes out when Undo is no longer on offer. */
  function answer(s: MailSender, text: string, failed: string, call: (how?: SendOptions) => Promise<boolean>) {
    setUnpicked((email) => (email === s.email ? null : email));
    said.set(keyOf(s.email), text);
    const at = senders.findIndex((x) => x.email === s.email);
    const neighbour = senders[at + 1] ?? senders[at - 1];
    handOff.current = neighbour ? { gone: s.email, to: neighbour.email } : null;
    hold(keyOf(s.email), async (how) => {
      if (await call(how)) return;
      // The row is back and says why. The VA may be further down the list by now.
      toast(failed, { tone: "error" });
      throw new Error(failed);
    });
  }

  function add(s: MailSender) {
    const project = projects.find((p) => p.id === chosen(s));
    if (!project) {
      setUnpicked(s.email);
      selectOf(list.current, s.email)?.focus();
      return;
    }
    answer(s, `Added to ${project.client_name}.`, `${s.name || s.email} was not added. Try again.`, async (how) => {
      const ok = await mail.run(`add:${s.email}`, "resolveMailSender", { email: s.email, action: "add", project_id: project.id }, how);
      if (ok) adding.current = true;
      return ok;
    });
  }

  function dismiss(s: MailSender) {
    // A client can have the same name. The address tells the two apart.
    answer(s, `Removed ${s.email}.`, `${s.email} was not removed. Try again.`, (how) => mail.run(`dismiss:${s.email}`, "resolveMailSender", { email: s.email, action: "dismiss" }, how));
  }

  return (
    <div ref={card} className="mt-5 scroll-mt-20">
      <Card>
        <SectionTitle className="border-b border-line px-4 py-3" count={senders.length}>
          Who are these senders?
        </SectionTitle>
        <ul ref={list} className="divide-y divide-line">
          {rows.map(({ row: s, leaving, entering }, at) => {
            // One dark button: the sender on top. When that row leaves, the next one takes it. Both kinds have one width, so the column stays straight.
            const next = senders[0]?.email === s.email;
            const problem = mail.problem?.key === `add:${s.email}` || mail.problem?.key === `dismiss:${s.email}` ? mail.problem.message : unpicked === s.email && !chosen(s) ? "Choose a client first." : null;
            return (
              <HeldRow key={s.email} open={!leaving} held={held(s)} text={said.get(keyOf(s.email)) ?? ""} clock={clock(keyOf(s.email))} onUndo={() => undo(keyOf(s.email))} enter={entering} onGone={() => gone(s.email)}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  {/* Below the widest layout the text takes its own line, so the address is never squeezed by the controls. */}
                  <div className="w-full min-w-0 xl:w-auto xl:flex-1">
                    <div className="truncate font-medium">{s.name}</div>
                    <div className="break-all text-xs text-ink-3">{s.email}</div>
                    <div className="text-xs tabular-nums text-ink-3">{countLine(s, tz)}</div>
                  </div>
                  <Select
                    data-sender={s.email}
                    className={cx("!h-8 min-w-0 pointer-coarse:!h-11 sm:max-w-72 sm:grow sm:basis-40", problem && "!border-bad")}
                    aria-label={`Client for ${s.name || s.email}`}
                    aria-invalid={problem ? true : undefined}
                    value={chosen(s)}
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
                    <Button size="sm" variant={next ? "primary" : "outline"} onClick={(e) => onRow(e, at, () => add(s))}>
                      Add to client
                    </Button>
                    <Button size="sm" variant="ghost" onClick={(e) => onRow(e, at, () => dismiss(s))}>
                      Not a client
                    </Button>
                  </div>
                  {problem ? (
                    <div role="alert" className="w-full text-[13px] text-bad xl:text-right">
                      {problem}
                    </div>
                  ) : null}
                </div>
              </HeldRow>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

/** The User's mailbox, and the senders whose client only the VA knows. */
export function MailPage({ nav }: { nav: VaNav }) {
  const { data, error, reload } = useLoad(() => rpc<QueueResult>("vaQueue", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const mail = useMail(nav, () => {
    reload(true);
    nav.refreshCounts();
  });
  const toSenders = useSearchParams().get("focus") === "senders";
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Email" />
      {error && !data ? (
        <ErrorNote className="mt-4" message={error} onRetry={() => reload()} />
      ) : !data || !mail.ready ? (
        // The page comes up whole.
        <Spinner />
      ) : !mail.status?.available ? (
        <Card className="mt-4">
          <Empty icon={<Mail className="h-5 w-5" />} title="Email is not available right now" />
        </Card>
      ) : (
        <>
          <div className="mt-4 max-w-md">
            <MailCard mail={mail} status={mail.status} nav={nav} week={data.sources.email} />
          </div>
          <MailSenders mail={mail} nav={nav} projects={data.projects} inView={toSenders} />
        </>
      )}
    </div>
  );
}
