"use client";
import { useEffect, useRef, useState } from "react";
import { Check, MessagesSquare, Send } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { CHANNEL_LABEL, dateTime, phoneText, taskNo } from "@/lib/client/format";
import type { CheckinItem, CheckinResult } from "@/lib/types";
import { AnswerRow, useAnswered } from "../InPlace";
import { useSession } from "../Session";
import { useGrow } from "../TaskThread";
import { Badge, Button, Card, Empty, ErrorNote, Fold, PageHeader, SectionTitle, Select, Spinner, Textarea, cx, useLoad, useToast } from "../ui";
import { AnsweredNote } from "./AnsweredNote";
import type { VaNav } from "./Console";
import { CopyButton, Swap, heading, rowHSmall, useFlash } from "./ticketBits";
import { toDo } from "./words";

const GROUPS: CheckinItem["kind"][][] = [["waiting", "confirm"], ["suggested"], ["unreviewed"], ["question"]];
/** How many rows of a group show before the rest is asked for. */
const FIRST = 5;
/** The same for what came back. It stands on top, so it stays short. */
const NEWS = 3;
const keyOf = (item: CheckinItem) => `${item.kind}-${item.id}`;
const ended = (text: string) => (/[.?!]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * The message to the user: short, in the VA's own voice, and about one thing only.
 * It is read on a phone between two showings, so it asks one question that a short reply can answer.
 */
function compose(item: CheckinItem, userFirst: string, mine: string): string {
  const hello = `Hi ${userFirst}, it's ${mine}.`;
  const client = item.project_name || "your client";
  if (item.kind === "waiting") {
    // The question itself goes in the message, so a reply from the phone is enough. A very long one stays in Notique.
    const asked = item.question?.trim();
    if (asked && asked.length <= 400) return `${hello} A question about ${client}: ${ended(asked)}`;
    return `${hello} I need your answer on ${client}: ${ended(item.title)}`;
  }
  if (item.kind === "suggested") {
    // "For Nora Blake, should I request two years of HOA minutes?" reads as one question. A title that names no work stays behind it.
    const work = toDo(item.title);
    return work ? `${hello} For ${client}, should I ${work}?` : `${hello} Should I do this for ${client}? ${ended(item.title)}`;
  }
  if (item.kind === "unreviewed") return item.ask ? `${hello} ${item.ask}` : `${hello} Did this work for ${client}? ${ended(item.title)}`;
  if (item.kind === "confirm") return item.ask ? `${hello} ${item.ask}` : `${hello} Is this right about ${client}? ${ended(item.title)}`;
  return item.ask ? `${hello} ${item.ask}` : `${hello} Have you asked ${client} yet? ${ended(item.title)}`;
}

/* The message being written survives a look at a ticket and back. It is kept per user, for the day. */
const draftKey = (agentId: string) => `notique.checkin.${agentId}`;
const today = () => new Date().toDateString();
function readDraft(agentId: string): { text: string; ask: string | null } | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(agentId));
    const kept = raw ? (JSON.parse(raw) as { day?: string; text?: unknown; ask?: unknown }) : null;
    return kept && kept.day === today() && typeof kept.text === "string" ? { text: kept.text, ask: typeof kept.ask === "string" ? kept.ask : null } : null;
  } catch {
    return null;
  }
}
function keepDraft(agentId: string, value: { text: string; ask: string | null } | null) {
  try {
    if (value) window.sessionStorage.setItem(draftKey(agentId), JSON.stringify({ day: today(), ...value }));
    else window.sessionStorage.removeItem(draftKey(agentId));
  } catch {
    /* Storage is off. The message still lives on this screen. */
  }
}

/** Once a day the VA asks the user about what is waiting on them. */
export function Checkin({ nav }: { nav: VaNav }) {
  const toast = useToast();
  const { me } = useSession();
  const { data, setData, error, loading, reload } = useLoad(() => rpc<CheckinResult>("vaCheckin", { agent_id: nav.agent.id }), [nav.agent.id]);
  // What the VA wrote. Once they have changed the words, nothing rewrites them without a way back.
  const [typed, setTyped] = useState("");
  const [touched, setTouched] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ text: string; ask: string | null } | null>(null);
  const [channel, setChannel] = useState("text");
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<{ at: string; message: string } | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [whole, setWhole] = useState<string[]>([]);
  // For a moment after a message went out a second press sends nothing: by then the next question is in the box.
  const [flashed, flash] = useFlash();
  const area = useRef<HTMLDivElement>(null);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const mine = (me?.profile.name ?? "").split(" ")[0] || "your assistant";
  const current = useRef(nav.agent.id);
  current.current = nav.agent.id;

  // Groups in the order they stand on the page, so the message starts with the first row.
  const items = GROUPS.flatMap((kinds) => (data?.items ?? []).filter((it) => kinds.includes(it.kind)));
  const answered = useAnswered(items);
  const live = answered.open.filter((it) => !leaving.includes(keyOf(it)));
  // What a logged check-in has asked today is not proposed again. It can still be chosen.
  const picked = live.find((it) => keyOf(it) === ask) ?? live.find((it) => !it.asked_today) ?? null;
  const pickedKey = picked ? keyOf(picked) : null;
  // Until the VA edits it, the message follows the item it asks about.
  const message = touched ? typed : picked ? compose(picked, first, mine) : "";

  useGrow(area, data ? message : "", 420);

  // A new User starts clean, or with what was being written for them earlier today.
  useEffect(() => {
    const kept = readDraft(nav.agent.id);
    setTouched(!!kept);
    setTyped(kept?.text ?? "");
    setAsk(kept?.ask ?? null);
    setUndo(null);
    setFail(null);
    setSent(null);
    setLeaving([]);
  }, [nav.agent.id]);

  if (!data)
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader title="Daily check-in" />
        {error ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : loading ? <Spinner /> : null}
      </div>
    );

  function edit(next: string) {
    setTouched(true);
    setTyped(next);
    setUndo(null);
    setSent(null);
    keepDraft(nav.agent.id, { text: next, ask: pickedKey });
  }

  /** Makes this item the one thing the message asks about. Words the VA wrote can be brought back. */
  function askAbout(item: CheckinItem) {
    if (touched && message.trim()) setUndo({ text: message, ask: pickedKey });
    else setUndo(null);
    setTouched(false);
    setAsk(keyOf(item));
    setSent(null);
    keepDraft(nav.agent.id, null);
  }

  function bringBack() {
    if (!undo) return;
    setAsk(undo.ask);
    setTouched(true);
    setTyped(undo.text);
    keepDraft(nav.agent.id, { text: undo.text, ask: undo.ask });
    setUndo(null);
  }

  /** What the message asked is on record. The next item is up, and its message is ready. */
  function moveOn(forUser: string) {
    setTouched(false);
    setTyped("");
    setAsk(null);
    setUndo(null);
    keepDraft(forUser, null);
  }
  const asked = () => (picked && message.trim() ? [picked.id] : []);

  async function log() {
    setBusy("log");
    setFail(null);
    try {
      const forUser = nav.agent.id;
      const next = await rpc<CheckinResult>("logCheckin", { agent_id: forUser, channel, asked: asked() });
      // Ignore the answer if the VA has switched to another user in the meantime.
      if (current.current !== forUser) return;
      setData(next);
      nav.refreshCounts();
      flash("log");
      moveOn(forUser);
    } catch (err) {
      setFail({ at: "log", message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function send(via: "email" | "sms") {
    if (!message.trim()) return;
    const to = via === "sms" ? phoneText(data?.reach.smsTo ?? "") : data?.reach.emailTo ?? "";
    setBusy(via);
    setFail(null);
    setSent(null);
    try {
      const forUser = nav.agent.id;
      const next = await rpc<CheckinResult & { delivery: { sent: string[]; failed: string[] } }>("sendCheckin", { agent_id: forUser, message, channel: via, asked: asked() });
      if (current.current !== forUser) return;
      setData(next);
      nav.refreshCounts();
      setSent(`Sent to ${first} by ${via === "sms" ? "text" : "email"}, ${to}. Logged for today.`);
      flash("sent");
      moveOn(forUser);
    } catch (err) {
      // Nothing went out. The words stay in the box, ready to copy.
      const known = (err as { status?: number }).status === 502;
      setFail({ at: "send", message: known ? `The ${via === "sms" ? "text" : "email"} did not go out. Send it yourself, then log it.` : (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function act(item: CheckinItem, fn: "assignTask" | "dismissTask") {
    const key = keyOf(item);
    setBusy(key + fn);
    setFail(null);
    const left = fn === "dismissTask";
    if (left) answered.hold(item);
    try {
      await rpc(fn, { task_id: item.task_id, requested_via: channel });
      if (!left) setLeaving((keys) => [...keys, key]);
      nav.refreshCounts();
      if (fn === "assignTask") toast("Ticket opened.", { action: { label: "Open it", run: () => nav.go("project", { id: item.project_id, tab: "tickets", from: "checkin", task: item.task_id ?? undefined }) } });
      else {
        answered.settle(item.id, `Left with ${first}.`, async () => {
          await rpc("dismissTask", { task_id: item.task_id, undo: true });
          await reload(true);
          nav.refreshCounts();
        });
        void reload(true);
      }
    } catch (err) {
      if (left) answered.release(item.id);
      setFail({ at: key, message: (err as Error).message });
      if ((err as { status?: number }).status === 409) void reload(true);
    } finally {
      setBusy(null);
    }
  }

  const gone = (key: string) => {
    void Promise.resolve(reload(true)).then(() => setLeaving((keys) => keys.filter((k) => k !== key)));
  };

  const titles = [`Needs ${first}'s answer`, `Waiting for ${first} to decide`, "Delivered, no answer yet", `${first} still has to ask the client`];
  const canSend = data.reach.email || data.reach.sms;

  // What came back since. Nobody has to be asked about it again.
  const answers = data.answers?.length ? (
    <section>
      <SectionTitle className="mb-1.5" count={data.answers.length}>
        {first} answered
      </SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {(whole.includes("answers") ? data.answers : data.answers.slice(0, NEWS)).map((a) => (
          <AnsweredNote key={a.id} className="px-4 py-3" note={a.title} answer={a.answer} tz={tz} client={a.project_name} onClient={() => nav.go("project", { id: a.project_id, tab: "profile", from: "checkin" })} />
        ))}
        {data.answers.length > NEWS && !whole.includes("answers") ? (
          <button className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-ink-2 hover:bg-[#fafafa] pointer-coarse:min-h-11" onClick={() => setWhole((ids) => [...ids, "answers"])}>
            Show {data.answers.length - NEWS} more
          </button>
        ) : null}
      </Card>
    </section>
  ) : null;

  const history = data.history.length ? (
    <div>
      <h3 className={heading}>Recent check-ins</h3>
      <ul className="mt-2 space-y-1.5 text-[13px] tabular-nums text-ink-2">
        {data.history.map((h) => (
          <li key={h.at}>
            <div className="flex justify-between gap-3">
              <span>
                {dateTime(h.at, tz)}, {h.by.split(" ")[0]}, by {h.channel === "call" ? "phone" : (CHANNEL_LABEL[h.channel] ?? h.channel).toLowerCase()}
              </span>
              <span className="shrink-0 text-ink-3">{h.count} open</span>
            </div>
            {h.asked?.map((title, i) => (
              <p key={i} className="line-clamp-2 text-ink-3">
                Asked: {title}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            Daily check-in
            {data.doneToday ? <Badge tone="ok">Done today</Badge> : items.length ? <Badge tone="warn">Not done today</Badge> : null}
          </span>
        }
      />

      {answered.list.length === 0 ? (
        <>
          <Card className="mt-4">
            <Empty icon={<MessagesSquare className="h-5 w-5" />} title={`Nothing is waiting on ${first}`} />
          </Card>
          {answers ? <div className="mt-5">{answers}</div> : null}
          {history ? <Card className="mt-4 max-w-md p-4">{history}</Card> : null}
        </>
      ) : (
        <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-5">
            {answers}
            {GROUPS.map((kinds, at) => {
              const rows = answered.list.filter((it) => kinds.includes(it.kind));
              if (rows.length === 0) return null;
              const id = kinds[0];
              // The row the message is about is never behind "Show more".
              const all = whole.includes(id) || rows.length <= FIRST || rows.findIndex((it) => keyOf(it) === pickedKey) >= FIRST;
              return (
                <section key={id}>
                  <SectionTitle className="mb-1.5" count={live.filter((it) => kinds.includes(it.kind)).length}>
                    {titles[at]}
                  </SectionTitle>
                  <Card className="divide-y divide-line overflow-hidden">
                    {(all ? rows : rows.slice(0, FIRST)).map((item) => {
                      const key = keyOf(item);
                      const inMessage = key === pickedKey;
                      return (
                        <AnswerRow key={key} answered={answered} row={item} receiptClassName="px-4">
                          {() => (
                            <Fold open={!leaving.includes(key)} onGone={() => gone(key)}>
                              <div className={cx("px-4 py-3", inMessage && "bg-accent-soft")}>
                                <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                                  <div className="min-w-0 flex-1 basis-64">
                                    <p className="text-sm font-medium">{item.title}</p>
                                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] tabular-nums text-ink-3">
                                      <button className="btn hover:text-ink hover:underline" onClick={() => nav.go("project", { id: item.project_id, tab: item.task_id ? "tickets" : "profile", from: "checkin", task: item.task_id ?? undefined })}>
                                        {item.project_name}
                                      </button>
                                      {item.task_number ? <span className="font-mono text-xs">{taskNo(item.task_number)}</span> : null}
                                      <span>{item.days >= 2 ? `${item.days} days` : item.days === 1 ? "Since yesterday" : "Today"}</span>
                                      {item.asked_today ? <span>Asked today</span> : null}
                                      {inMessage ? (
                                        <span className="inline-flex items-center gap-1 font-medium text-[#2f55cc]">
                                          <Check className="h-3.5 w-3.5" aria-hidden /> In your message
                                        </span>
                                      ) : (
                                        <button className="btn text-accent hover:underline" onClick={() => askAbout(item)}>
                                          {item.asked_today ? "Ask again" : "Ask about this"}
                                        </button>
                                      )}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {item.kind === "suggested" ? (
                                      <>
                                        <Button size="sm" busy={busy === key + "dismissTask"} disabled={busy === key + "assignTask"} onClick={() => act(item, "dismissTask")}>
                                          {first} will do it
                                        </Button>
                                        <Button size="sm" busy={busy === key + "assignTask"} disabled={busy === key + "dismissTask"} onClick={() => act(item, "assignTask")}>
                                          {first} wants me to do it
                                        </Button>
                                      </>
                                    ) : item.task_id ? (
                                      <Button size="sm" onClick={() => nav.go("project", { id: item.project_id, tab: "tickets", from: "checkin", task: item.task_id ?? undefined })}>
                                        Open ticket
                                      </Button>
                                    ) : null}
                                  </div>
                                </div>
                                {fail?.at === key ? (
                                  <p role="alert" className="mt-1.5 text-[13px] text-bad">
                                    {fail.message}
                                  </p>
                                ) : null}
                              </div>
                            </Fold>
                          )}
                        </AnswerRow>
                      );
                    })}
                    {all ? null : (
                      <button className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-ink-2 hover:bg-[#fafafa] pointer-coarse:min-h-11" onClick={() => setWhole((ids) => [...ids, id])}>
                        Show {rows.length - FIRST} more
                      </button>
                    )}
                  </Card>
                </section>
              );
            })}
          </div>

          <Card data-tour="checkin" className="space-y-4 p-4 lg:sticky lg:top-[4.5rem]">
            <div ref={area}>
              <SectionTitle>Message to {first}</SectionTitle>
              <Textarea className="mt-2" rows={4} aria-label={`Message to ${first}`} value={message} onChange={(e) => edit(e.target.value)} />
              {undo ? (
                <p className="mt-1 text-xs text-ink-3" aria-live="polite">
                  Your text was replaced.{" "}
                  <button className="font-medium text-accent hover:underline" onClick={bringBack}>
                    Restore my text
                  </button>
                </p>
              ) : null}
            </div>

            {canSend ? (
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {data.reach.sms ? (
                    <Button size="sm" variant="primary" icon={<Send className="h-3.5 w-3.5" />} busy={busy === "sms"} disabled={!message.trim() || busy === "email" || flashed === "sent"} onClick={() => send("sms")}>
                      Text {first}
                    </Button>
                  ) : null}
                  {data.reach.email ? (
                    <Button size="sm" variant={data.reach.sms ? "outline" : "primary"} icon={<Send className="h-3.5 w-3.5" />} busy={busy === "email"} disabled={!message.trim() || busy === "sms" || flashed === "sent"} onClick={() => send("email")}>
                      Email {first}
                    </Button>
                  ) : null}
                </div>
                <p className="mt-1.5 break-words text-xs tabular-nums text-ink-3">Goes to {[data.reach.sms ? phoneText(data.reach.smsTo ?? "") : null, data.reach.email ? data.reach.emailTo : null].filter(Boolean).join(" or ")}</p>
                {sent ? (
                  <p className="mt-2 flex items-start gap-1.5 text-[13px] font-medium text-ok" role="status">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {sent}
                  </p>
                ) : null}
                {fail?.at === "send" ? <ErrorNote className="mt-2" message={fail.message} /> : null}
              </div>
            ) : null}

            <div className={cx(canSend && "border-t border-line pt-4")}>
              <p className="mb-2 text-[13px] text-ink-2">Send it yourself, then log it.</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <CopyButton
                  label="Copy message"
                  disabled={!message.trim()}
                  text={() => message}
                  onResult={(ok) => {
                    setCopyFailed(!ok);
                    // The browser would not copy: the words are selected, ready for the keyboard.
                    if (!ok) area.current?.querySelector("textarea")?.select();
                  }}
                />
                {/* What the send buttons above already name is not repeated. */}
                {data.reach.smsTo && !data.reach.sms ? (
                  <a className="text-[13px] tabular-nums text-accent hover:underline" href={`tel:${data.reach.smsTo}`}>
                    {phoneText(data.reach.smsTo)}
                  </a>
                ) : null}
                {data.reach.emailTo && !data.reach.email ? (
                  <a className="min-w-0 break-all text-[13px] text-accent hover:underline" href={`mailto:${data.reach.emailTo}`}>
                    {data.reach.emailTo}
                  </a>
                ) : null}
              </div>
              {copyFailed ? (
                <p role="alert" className="mt-1.5 text-xs text-bad">
                  The message is selected. Copy it with your keyboard.
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Select aria-label="How you sent it" className={cx(rowHSmall, "!w-auto")} value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="text">I sent it by text</option>
                  <option value="email">I sent it by email</option>
                  <option value="call">I called instead</option>
                </Select>
                <Button size="sm" className="pointer-coarse:!h-11" variant={data.doneToday || canSend ? "outline" : "primary"} busy={busy === "log"} onClick={log}>
                  <Swap a={data.doneToday ? "Log another check-in" : "Log check-in"} b="Logged" second={flashed === "log"} />
                </Button>
              </div>
              {fail?.at === "log" ? (
                <p role="alert" className="mt-2 text-[13px] text-bad">
                  {fail.message}
                </p>
              ) : null}
            </div>

            {history ? <div className="border-t border-line pt-4">{history}</div> : null}
          </Card>
        </div>
      )}
    </div>
  );
}
