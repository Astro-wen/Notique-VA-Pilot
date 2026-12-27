"use client";
import { useEffect, useRef, useState } from "react";
import { Check, MessagesSquare, Send } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { CHANNEL_LABEL, dateOnly, dateTime, inSentence, noticeWords, phoneText } from "@/lib/client/format";
import { sameTry, type Try } from "@/lib/client/tries";
import type { CheckinItem, CheckinResult } from "@/lib/types";
import { AnswerRow, useAnswered } from "../InPlace";
import { useSession } from "../Session";
import { useGrow } from "../TaskThread";
import { Badge, Button, Card, Empty, ErrorNote, Fold, PageHeader, SectionTitle, Select, Spinner, Textarea, cx, useLoad, useToast } from "../ui";
import { AnsweredNote } from "./AnsweredNote";
import { MOST_ASKED, asksIn, compose, firstToAsk, heardOn, heardWith, keyOf, mailTo, nothingOpen, sendStep, showsStep, toAsk, withLine, withoutLine, type AskedItem, type Heard, type TookUp } from "./checkinWords";
import type { VaNav } from "./Console";
import { CopyButton, Swap, heading, rowHSmall, useFlash } from "./ticketBits";

const GROUPS: CheckinItem["kind"][][] = [["waiting", "confirm"], ["suggested"], ["unreviewed"], ["question"]];
/** How many rows of a group show before the rest is asked for. */
const FIRST = 5;
/** The same for what came back. It stands on top, so it stays short. */
const NEWS = 3;
/* The message being written survives a look at a ticket and back. It is kept for the VA who writes it, per user, for the day. */
const draftKey = (vaId: string, agentId: string) => `notique.checkin.${vaId}.${agentId}`;
const today = () => new Date().toDateString();
/** The words are kept once the VA has changed them or said how they go. Without them the message follows what it asks. */
interface Draft {
  text: string | null;
  asks: string[] | null;
  /** How the VA says it goes out, once chosen. */
  how?: string | null;
  /** The last try to log or send it, so that the same words sent again are the same check-in. */
  tried?: Try | null;
  /** What those words ask, as the VA took them up. */
  took?: AskedItem[] | null;
}
function readDraft(vaId: string, agentId: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(vaId, agentId));
    const kept = raw ? (JSON.parse(raw) as { day?: string; text?: unknown; asks?: unknown; how?: unknown; tried?: Try | null; took?: unknown }) : null;
    return kept && kept.day === today() ? { text: typeof kept.text === "string" ? kept.text : null, asks: Array.isArray(kept.asks) ? kept.asks.filter((k) => typeof k === "string") : null, how: typeof kept.how === "string" ? kept.how : null, tried: kept.tried ?? null, took: Array.isArray(kept.took) ? kept.took.filter((it) => typeof it?.id === "string" && typeof it.title === "string") : null } : null;
  } catch {
    return null;
  }
}
function keepDraft(vaId: string, agentId: string, value: Draft | null) {
  try {
    if (value) window.sessionStorage.setItem(draftKey(vaId, agentId), JSON.stringify({ day: today(), ...value }));
    else window.sessionStorage.removeItem(draftKey(vaId, agentId));
  } catch {
    /* Storage is off. The message still lives on this screen. */
  }
}

/** What goes to the server with a message: its words, the ids of what it asks, and how each was put. */
const asking = (message: string, items: CheckinItem[]) => ({ message, asked: message.trim() ? items.map((it) => it.id) : [], lines: Object.fromEntries(items.map((it) => [it.id, it.ask ?? it.title])) });

/** The VA put a note to her with a question of their own. */
const asksOwn = (item: CheckinItem) => item.kind === "confirm" && !!item.question;

/** Her phone and her email, as far as they are stored. The email opens with the message in it. */
const contact = (phone: string | null, email: string | null, message = "", onMail?: () => void) => (
  <>
    {phone ? (
      <a className="text-[13px] tabular-nums text-accent hover:underline" href={`tel:${phone}`}>
        {phoneText(phone)}
      </a>
    ) : null}
    {email ? (
      <a className="min-w-0 break-all text-[13px] text-accent hover:underline" href={mailTo(email, message)} onClick={onMail}>
        {email}
      </a>
    ) : null}
  </>
);

/** The two answers she can give stand on every row, so they are outlined only on the row in hand. A finger has no pointer to rest there. */
const quiet = "border border-transparent group-hover:border-line-strong group-focus-within:border-line-strong pointer-coarse:border-line-strong";

/** Once a day the VA asks the user about what is waiting on them. */
export function Checkin({ nav }: { nav: VaNav }) {
  const toast = useToast();
  const { me } = useSession();
  const { data, setData, error, loading, reload } = useLoad(() => rpc<CheckinResult>("vaCheckin", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  // What the VA wrote. Once they have changed the words, nothing rewrites them: another question is put behind them.
  const [typed, setTyped] = useState("");
  const [touched, setTouched] = useState(false);
  // What the message asks about, in the order it was chosen. Until something is chosen it is the first open item.
  const [asks, setAsks] = useState<string[] | null>(null);
  // How the VA says it went out. Until they choose, it is the way that is on file.
  const [how, setHow] = useState<string | null>(null);
  const channel = how ?? (data?.reach.emailTo && !data.reach.smsTo ? "email" : "text");
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<{ at: string; message: string } | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [whole, setWhole] = useState<string[]>([]);
  // For a moment after a message went out a second press sends nothing: by then the next question is in the box.
  const [flashed, flash] = useFlash();
  // Logged or sent again after a lost answer, the same message is one check-in.
  const tried = useRef<Try | null>(null);
  // What the words in the box ask, as they stood when the VA took them up. A question that is answered during the call was asked all the same.
  const took = useRef<TookUp | null>(null);
  // What the message asked when its answer was written down. Said to be a call right after, that is what was asked on it.
  const heard = useRef<Heard | null>(null);
  // The User the words on this page belong to.
  const whose = useRef<string | null>(null);
  const holdNow = useRef(() => {});
  // The question that stands in the message by itself.
  const shown = useRef<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const vaId = me?.profile.id ?? "";
  const mine = (me?.profile.name ?? "").split(" ")[0] || "your assistant";
  const current = useRef(nav.agent.id);
  current.current = nav.agent.id;

  // Groups in the order they stand on the page, so the message starts with the first row.
  const items = GROUPS.flatMap((kinds) => (data?.items ?? []).filter((it) => kinds.includes(it.kind)));
  const answered = useAnswered(items);
  const live = answered.open.filter((it) => !leaving.includes(keyOf(it)));
  // What was asked today, or came to the User today, is not proposed. It can still be chosen.
  const picked = toAsk(live, asks, shown.current, touched);
  const pickedKeys = picked.map(keyOf);
  // A message about several things has its own list.
  shown.current = pickedKeys.length === 1 ? pickedKeys[0] : null;
  // Until the VA edits it, the message follows what it asks about.
  const message = touched ? typed : compose(picked, first, mine);

  useGrow(area, data ? message : "", 420);

  // The way stays chosen after a check-in, so the next question is held as soon as it stands in the box. This stands before the effect that names the User: right after a change of User the words are still the old ones.
  useEffect(() => {
    if (whose.current === nav.agent.id && how !== null && !touched && message.trim()) holdNow.current();
  }, [nav.agent.id, how, touched, message]);

  // A new User starts clean, or with what was being written for them earlier today.
  useEffect(() => {
    whose.current = nav.agent.id;
    heard.current = null;
    const kept = readDraft(vaId, nav.agent.id);
    setTouched(typeof kept?.text === "string");
    setTyped(kept?.text ?? "");
    setAsks(kept?.asks ?? null);
    setHow(kept?.how ?? null);
    tried.current = kept?.tried ?? null;
    took.current = kept?.text && kept.took ? { message: kept.text, items: kept.took } : null;
    setFail(null);
    setSent(null);
    setLeaving([]);
  }, [vaId, nav.agent.id]);

  if (!data)
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader title="Check-in" />
        {error ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : loading ? <Spinner /> : null}
      </div>
    );

  const asked = (): AskedItem[] => (took.current?.message === message ? took.current.items : picked);

  /** The words in the box, what they ask, and how they go, kept for a look elsewhere and back. */
  function keep(text: string, items: CheckinItem[], way: string | null, keys = pickedKeys) {
    heard.current = null;
    took.current = { message: text, items };
    setTouched(true);
    setTyped(text);
    setAsks(keys);
    keepDraft(vaId, nav.agent.id, { text, asks: keys, how: way, tried: tried.current, took: items });
  }

  function edit(next: string) {
    keep(next, asksIn(next, picked, { message, items: asked() }), how);
    setSent(null);
  }

  /** From here on the words in the box are the ones that go out, whatever a refresh brings: the VA has said how they go, or they are on their way. Where nothing is asked there are none to hold. */
  function hold(way = how) {
    if (message.trim()) keep(message, asked(), way);
    else keepDraft(vaId, nav.agent.id, { text: touched ? typed : null, asks, how: way, tried: tried.current });
  }

  holdNow.current = () => hold();

  /** An answer the VA writes down during a call belongs to that call. What it answers stays in the box until the call is logged. */
  function onCall(key: string, on: boolean) {
    const mark = (items: AskedItem[]) => items.map((it) => (keyOf(it) === key ? { ...it, on_call: on } : it));
    if (took.current) took.current = { ...took.current, items: mark(took.current.items) };
    const kept = readDraft(vaId, nav.agent.id);
    if (kept?.took) keepDraft(vaId, nav.agent.id, { ...kept, took: mark(kept.took) });
  }

  /** The VA says how the words went out. A call whose answer was written down first asked what stood in the message then. */
  function went(way: string) {
    setHow(way);
    const said = way === "call" && !touched ? heardOn(heard.current) : null;
    if (said) keep(compose(said, first, mine), said, way, said.map(keyOf));
    else hold(way);
  }

  /** The address opened a mail with the words in it, so that is how they go. */
  function mailed() {
    if (!message.trim()) return;
    went("email");
    setSent(null);
  }

  /** Puts this item in the message as well, or takes it out. Words the VA wrote stay. */
  function choose(item: CheckinItem, into: boolean) {
    heard.current = null;
    const key = keyOf(item);
    // Words the VA has not changed are put together anew, also while they are held.
    const own = touched && message.trim() && message !== compose(asked(), first, mine);
    // On a call, what was asked before stays asked, also once it is answered. In a message still to be sent it falls out.
    const before = (how === "call" && touched && !own ? asked() : picked).filter((it) => keyOf(it) !== key);
    // Nothing that was wiped from the box comes back with it.
    const next = into ? [...(message.trim() ? before : []), item] : before;
    const held = (how !== null || (touched && message.trim())) && next.length ? compose(next, first, mine) : null;
    const text = own ? (into ? withLine(message, item, picked) : withoutLine(message, item)) : held;
    // What was answered meanwhile and still stands in the words is asked with the rest.
    const items = text === null ? [] : asksIn(text, next, { message, items: asked().filter((it) => keyOf(it) !== key) });
    took.current = text === null ? null : { message: text, items };
    setTouched(text !== null);
    setTyped(text ?? "");
    setAsks(next.map(keyOf));
    setSent(null);
    keepDraft(vaId, nav.agent.id, { text, asks: next.map(keyOf), how, tried: tried.current, took: items });
  }

  /** What the message asked is on record. The next item is up, and its message is ready. */
  function moveOn(forUser: string) {
    tried.current = null;
    heard.current = null;
    shown.current = null;
    took.current = null;
    setTouched(false);
    setTyped("");
    setAsks(null);
    keepDraft(vaId, forUser, null);
  }

  /** The same words the same way are the same check-in, also when a question in them was answered since the first try. */
  function again<T extends { agent_id: string; channel: string; message: string }>(fn: string, what: T): T & { id: string } {
    tried.current = sameTry(tried.current, { fn, agent_id: what.agent_id, channel: what.channel, message: what.message });
    // The answer may be lost and the page left: the next press has to find the same words and the same try.
    hold();
    return { ...what, id: tried.current.id };
  }

  async function log() {
    if (!message.trim()) return;
    setBusy("log");
    setFail(null);
    try {
      const forUser = nav.agent.id;
      const next = await rpc<CheckinResult>("logCheckin", again("log", { agent_id: forUser, channel, ...asking(message, asked()) }));
      // Ignore the answer if the VA has switched to another user in the meantime.
      if (current.current !== forUser) return;
      setData(next);
      // A load that was on its way before this would bring back what was just asked.
      void reload(true);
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
      const next = await rpc<CheckinResult & { delivery: { sent: string[]; failed: string[] } }>("sendCheckin", again("send", { agent_id: forUser, channel: via, ...asking(message, asked()) }));
      if (current.current !== forUser) return;
      setData(next);
      // A load that was on its way before this would bring back what was just asked.
      void reload(true);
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
    const forUser = nav.agent.id;
    if (left) answered.hold(item);
    if (how === "call" && touched) onCall(key, true);
    try {
      await rpc(fn, { task_id: item.task_id, requested_via: channel });
      if (!touched && current.current === forUser) heard.current = heardWith(heard.current, item, picked);
      if (!left) setLeaving((keys) => [...keys, key]);
      nav.refreshCounts();
      if (fn === "assignTask") toast("Ticket opened.", { action: { label: "Open it", run: () => nav.go("project", { id: item.project_id, tab: "tickets", from: "checkin", task: item.task_id ?? undefined }) } });
      else {
        answered.settle(item.id, `Left with ${first}.`, async () => {
          await rpc("dismissTask", { task_id: item.task_id, undo: true });
          heard.current = null;
          onCall(key, false);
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

  const titles = [`Needs ${first}'s answer`, `Waiting for ${first} to decide`, "Delivered, no answer yet", "Still open"];
  // The User has answered what the held words ask, or it was settled another way. A call whose answer the VA wrote down still has to be logged.
  const over = touched && nothingOpen(message, asked(), live, first, mine) && !(how === "call" && asked().some((it) => it.on_call));
  const canSend = data.reach.email || data.reach.sms;

  // What came back since. Nobody has to be asked about it again.
  const answers = data.answers?.length ? (
    <section>
      <SectionTitle className="mb-1.5" count={data.answers.length}>
        {first} answered
      </SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {(whole.includes("answers") ? data.answers : data.answers.slice(0, NEWS)).map((a) => (
          <AnsweredNote key={a.id} className="px-4 py-3" note={a.title} answer={a.answer} tz={tz} client={a.project_name} onClient={() => nav.go("project", { id: a.project_id, tab: "profile", from: "checkin", note: a.id })} />
        ))}
        {data.answers.length > NEWS && !whole.includes("answers") ? (
          <button className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-accent !-outline-offset-2 hover:bg-[#fafafa] pointer-coarse:min-h-11" onClick={() => setWhole((ids) => [...ids, "answers"])}>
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
            Check-in
            {data.doneToday && live.every((it) => it.asked_today || it.here_today) ? <Badge tone="ok">Done today</Badge> : null}
          </span>
        }
      />

      {answered.list.length === 0 && !message.trim() ? (
        <>
          <Card className="mt-4">
            <Empty icon={<MessagesSquare className="h-5 w-5" />} title={`Nothing is waiting on ${first}`} action={data.reach.smsTo || data.reach.emailTo ? <div className="flex flex-wrap justify-center gap-x-4 gap-y-1.5">{contact(data.reach.smsTo, data.reach.emailTo)}</div> : undefined} />
          </Card>
          {answers ? <div className="mt-5">{answers}</div> : null}
          {history ? <Card className="mt-4 max-w-md p-4">{history}</Card> : null}
        </>
      ) : (
        <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-5">
            {answers}
            {answered.list.length === 0 ? (
              <Card>
                <Empty icon={<MessagesSquare className="h-5 w-5" />} title={`Nothing is waiting on ${first}`} />
              </Card>
            ) : null}
            {GROUPS.map((kinds, at) => {
              const rows = answered.list.filter((it) => kinds.includes(it.kind));
              if (rows.length === 0) return null;
              const id = kinds[0];
              // A row the message is about is never behind "Show more".
              const all = whole.includes(id) || rows.length <= FIRST || rows.some((it, i) => i >= FIRST && pickedKeys.includes(keyOf(it)));
              return (
                <section key={id}>
                  <SectionTitle className="mb-1.5" count={live.filter((it) => kinds.includes(it.kind)).length}>
                    {titles[at]}
                  </SectionTitle>
                  <Card className="divide-y divide-line overflow-hidden">
                    {(all ? rows : rows.slice(0, FIRST)).map((item) => {
                      const key = keyOf(item);
                      const inMessage = !!message.trim() && pickedKeys.includes(key);
                      const openClient = () => nav.go("project", { id: item.project_id, tab: item.task_id ? "tickets" : "profile", from: "checkin", task: item.task_id ?? undefined });
                      return (
                        <AnswerRow key={key} answered={answered} row={item} receiptClassName="px-4">
                          {() => (
                            <Fold open={!leaving.includes(key)} onGone={() => gone(key)}>
                              <div className={cx("group px-4 py-3", inMessage && "bg-accent-soft")}>
                                <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                                  <div className="min-w-0 flex-1 basis-64">
                                    <p className="text-sm font-medium">{asksOwn(item) ? item.question : item.title}</p>
                                    {asksOwn(item) ? <p className="mt-0.5 text-[13px] text-ink-2">{item.title}</p> : null}
                                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] tabular-nums text-ink-3">
                                      {/* Where a button opens the ticket, the name is only a name. */}
                                      {item.task_id && item.kind !== "suggested" ? (
                                        <span>{item.project_name}</span>
                                      ) : (
                                        <button className="btn hover:text-ink hover:underline" onClick={openClient}>
                                          {item.project_name}
                                        </button>
                                      )}
                                      <span>{item.here_today ? `In ${first}'s Notique since today` : item.days >= 2 ? `${item.days} days` : item.days === 1 ? "Since yesterday" : "Today"}</span>
                                      {/* A notice says itself when it went out. */}
                                      {item.asked_at && item.asked_at !== item.notice?.at ? <span>Asked {inSentence(dateOnly(item.asked_at, tz))}</span> : null}
                                      {item.notice ? <span>{noticeWords(item.notice, first, tz)}</span> : null}
                                      {inMessage ? (
                                        <>
                                          <span className="inline-flex items-center gap-1 font-medium text-[#2f55cc]">
                                            <Check className="h-3.5 w-3.5" aria-hidden /> In your message
                                          </span>
                                          <button className="btn text-accent hover:underline" onClick={() => choose(item, false)}>
                                            Take out
                                          </button>
                                        </>
                                      ) : picked.length < MOST_ASKED ? (
                                        <button className="btn text-accent hover:underline" onClick={() => choose(item, true)}>
                                          {item.asked_at ? "Ask again" : "Ask about this"}
                                        </button>
                                      ) : null}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {item.kind === "suggested" ? (
                                      <>
                                        <Button size="sm" variant="ghost" className={quiet} busy={busy === key + "dismissTask"} disabled={busy === key + "assignTask"} onClick={() => act(item, "dismissTask")}>
                                          {first} will do it
                                        </Button>
                                        <Button size="sm" variant="ghost" className={quiet} busy={busy === key + "assignTask"} disabled={busy === key + "dismissTask"} onClick={() => act(item, "assignTask")}>
                                          {first} wants me to do it
                                        </Button>
                                      </>
                                    ) : item.task_id ? (
                                      <Button size="sm" onClick={openClient}>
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
                      <button className="btn w-full px-4 py-2.5 text-left text-[13px] font-medium text-accent !-outline-offset-2 hover:bg-[#fafafa] pointer-coarse:min-h-11" onClick={() => setWhole((ids) => [...ids, id])}>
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
              {over && !busy ? (
                <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-[13px] text-ink-2" role="status">
                  {asked().length === 1 ? "This question is no longer open." : "These questions are no longer open."}
                  <button className="btn font-medium text-accent hover:underline pointer-coarse:min-h-11" onClick={() => moveOn(nav.agent.id)}>
                    {firstToAsk(live).length ? "Next question" : "Clear message"}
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
              {/* Under the buttons that send, it is the other way to do it. */}
              {!showsStep(message, over, how) ? null : <p className="mb-2 text-[13px] text-ink-2">{canSend ? "Send it yourself, then log it." : sendStep(first, !!data.reach.smsTo, !!data.reach.emailTo)}</p>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <CopyButton
                  label="Copy message"
                  disabled={!message.trim()}
                  text={() => message}
                  onResult={(ok) => {
                    setCopyFailed(!ok);
                    // What was copied stays in the box with what it asks, whatever a refresh brings before it is logged.
                    if (ok) edit(message);
                    // The browser would not copy: the words are selected, ready for the keyboard.
                    if (!ok) area.current?.querySelector("textarea")?.select();
                  }}
                />
                {/* What the send buttons above already name is not repeated. */}
                {contact(data.reach.sms ? null : data.reach.smsTo, data.reach.email ? null : data.reach.emailTo, message, mailed)}
              </div>
              {copyFailed ? (
                <p role="alert" className="mt-1.5 text-xs text-bad">
                  The message is selected. Copy it with your keyboard.
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Select
                  aria-label="How you sent it"
                  className={cx(rowHSmall, "!w-auto")}
                  value={channel}
                  onChange={(e) => went(e.target.value)}
                >
                  <option value="text">I sent it by text</option>
                  <option value="email">I sent it by email</option>
                  <option value="call">I called instead</option>
                </Select>
                <Button size="sm" className="pointer-coarse:!h-11" variant={data.doneToday || canSend ? "outline" : "primary"} busy={busy === "log"} disabled={!message.trim() && flashed !== "log"} onClick={log}>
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
