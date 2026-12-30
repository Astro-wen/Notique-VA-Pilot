"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { SEND_MS, rpc } from "@/lib/client/api";
import { CHANNEL_LABEL, correctionForUser, dayNeededBy, dateTime, inSentence, saidAbove } from "@/lib/client/format";
import { cancelledFor } from "@/lib/cancelled";
import { sameTry, type Try } from "@/lib/client/tries";
import { toReader, whoActed } from "@/lib/client/who";
import type { TaskMessage } from "@/lib/types";
import { Button, Select, Textarea, composing, cx, useDelayedBusy, useToast } from "./ui";
import { useZone } from "./FileList";
import { useSession } from "./Session";
/** Message text with web addresses turned into links that open in a new tab. */
export function Linked({ text, dark = false }: { text: string; dark?: boolean }) {
  const parts = text.split(/((?:https?:\/\/|www\.)[^\s<>()]+[^\s<>().,;:!?'"])/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part.startsWith("www.") ? `https://${part}` : part} target="_blank" rel="noopener noreferrer" className={cx("break-all underline underline-offset-2", dark ? "text-white" : "text-accent")}>
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

interface Props {
  taskId: string;
  messages: TaskMessage[];
  viewer: "va" | "agent";
  /** For the VA: the User's first name. */
  otherName?: string;
  disabled?: string | null;
  canAsk?: boolean;
  onSent: () => void;
  /** Time zone for the times. The user's own when left out. */
  tz?: string | null;
  /** For the User: what the empty field says. */
  placeholder?: string;
  /** What already stands above, as the ticket keeps it: the line that says what changed, and for the user every change listed under the request. The thread does not say it again. */
  above?: string | string[] | null;
  /** For the VA: the message whose answer the ticket waits for, by id. */
  waitsOn?: string | null;
  /** Stands right under the last message. */
  below?: React.ReactNode;
  /** The request, for the line that says its day was moved. */
  request?: { only_needed?: boolean };
  /** A line that quotes a newer note, with what has changed since struck in it as in the words of the request. */
  struck?: (line: string) => React.ReactNode;
  /** Staff look at the User's own page: who reads it there, and the first name of the assistant. Nothing can be written. */
  look?: { user: string; assistant: string | null };
}

/** What is typed and not sent yet: a message, and as the VA also what the user said elsewhere. */
export interface Unsent {
  send: string;
  log: string;
  /** The message that was sent last, until it is known to have arrived. */
  tried?: Tried;
}
interface Tried extends Try {
  box: "send" | "log";
  text: string;
}
const NOTHING: Unsent = { send: "", log: "" };
/* Kept on the device for each request, so looking at another one in the middle of a sentence costs nothing. */
const UNSENT_KEY = "notique.unsent";
const UNSENT_MS = 14 * 24 * 3600 * 1000;
function allUnsent(): Record<string, Unsent & { at: number }> {
  try {
    const kept = JSON.parse(window.localStorage.getItem(UNSENT_KEY) ?? "{}") as Record<string, Unsent & { at: number }>;
    return Object.fromEntries(Object.entries(kept).filter(([, x]) => typeof x?.send === "string" && typeof x.log === "string" && Date.now() - x.at < UNSENT_MS));
  } catch {
    return {};
  }
}
export function readUnsent(key: string): Unsent {
  const { send, log, tried } = allUnsent()[key] ?? NOTHING;
  return { send, log, tried };
}
export function keepUnsent(key: string, words: Unsent) {
  const all = allUnsent();
  delete all[key];
  if (words.send.trim() || words.log.trim() || words.tried) all[key] = { ...words, at: Date.now() };
  try {
    if (Object.keys(all).length) window.localStorage.setItem(UNSENT_KEY, JSON.stringify(all));
    else window.localStorage.removeItem(UNSENT_KEY);
  } catch {
    /* Storage can be full or switched off. Then the words last as long as the page. */
  }
}

/** A message on its way: on screen from the moment Send is pressed. */
interface Outgoing {
  key: number;
  body: string;
  mine: boolean;
  /** Set once it is saved. The line stays until the thread itself carries it. */
  id?: string;
}

/** How many of the latest messages the user sees before asking for the earlier ones. */
const RECENT = 3;
/** A thread this short shows whole: a button that hides one or two messages saves nothing. */
const WHOLE = 5;

/** A field that grows with what is written in it, up to `max` pixels. The ref goes on a box around the field. */
export function useGrow(box: React.RefObject<HTMLElement | null>, text: string, max: number, on = true) {
  useLayoutEffect(() => {
    const el = box.current?.querySelector("textarea");
    if (!el || !on) return;
    const fit = () => {
      // The box around it holds its height meanwhile, so the page does not jump.
      const around = el.parentElement as HTMLElement;
      around.style.minHeight = `${around.offsetHeight}px`;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
      around.style.minHeight = "";
    };
    fit();
    // In a narrower window the same words take more lines.
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [box, text, max, on]);
}

/** A line about the ETA in an older thread. The ticket and the user's card show the time itself. */
const ETA_LINE = /^((A|The) delivery time was (set|updated)|ETA (set|changed))\.$/;
/** The line a delivery writes. The delivered work itself stands above it. */
const DELIVERED_LINE = /^[^:"]+ delivered (the work|\d+ items)\.$/;

/** The lines the system writes are worded for staff. The user reads the same fact in their own terms.
    Older threads keep the older wording, so both are matched. */
function forUser(line: string): string {
  // A delivery keeps the whole name of who did it.
  const body = line.replace(/^(\S+) [^:"]+ (?=delivered (?:the work|\d+ items)\.$)/, "$1 ");
  let m = /^A later conversation, "(.+)", may make this unnecessary\./.exec(body) ?? /^"(.+)" may have changed this\./.exec(body);
  if (m) return `After "${m[1]}" this may no longer be needed.`;
  m = /^Cancelled: the later conversation "(.+)" made this unnecessary\.$/.exec(body) ?? /^Cancelled\. "(.+)" made this unnecessary\.$/.exec(body);
  if (m) return `Cancelled. After "${m[1]}" this was no longer needed.`;
  m = /^(.+) cancelled this(?: while checking the conversation: it was not actually promised|\. It was not (?:promised|asked for))\.$/.exec(body);
  if (m) return `${m[1].split(" ")[0]} cancelled this. ${/not asked for\.$/.test(body) ? "You did not ask for it." : "It was not promised."}`;
  if (/^\S+ still needs this\.$/.test(body)) return "You still need this.";
  return correctionForUser(body);
}

function Bubble({ mine, children, meta }: { mine: boolean; children: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <div className={cx("flex flex-col", mine ? "items-end" : "items-start")}>
      <div className={cx("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-read [overflow-wrap:anywhere] sm:max-w-[min(85%,36rem)]", mine ? "bg-ink text-white" : "bg-page text-ink")}>{children}</div>
      {meta ? <div className="mt-1 text-note-sm-up tabular-nums text-ink-3">{meta}</div> : null}
    </div>
  );
}

/** Says "Sending" only when it takes long enough to wonder. */
function SendingNote() {
  return <>{useDelayedBusy(true) ? "Sending" : "\u00a0"}</>;
}

/** Conversation between the user and the VA on one task. Another task in the same place is another thread, with its own words in the box. */
export function TaskThread(props: Props) {
  const { me } = useSession();
  const key = `${me?.profile.id ?? ""}:${props.taskId}`;
  return <Thread key={key} unsentKey={key} {...props} />;
}

function Thread({ unsentKey, taskId, messages, viewer, otherName = "User", disabled, canAsk, onSent, tz, placeholder, above, waitsOn, below, request, struck, look }: Props & { unsentKey: string }) {
  const { me } = useSession();
  const toast = useToast();
  const rootRef = useRef<HTMLDivElement>(null);
  const zone = useZone(tz);
  const myName = look?.user ?? me?.profile.name ?? "";
  const assistant = look ? look.assistant : me?.assistant;
  const myFirst = myName.split(" ")[0];
  // The user reads this as one page: the latest messages, earlier ones on request, no box that scrolls on its own.
  const flow = viewer === "agent";
  // System lines name people ("Jarvis cancelled this request"); the person reading their own line sees "You".
  const asYou = (text: string) => toReader(flow ? forUser(text) : text, [myName, myFirst]);
  // The ticket and the user's card show the time and the delivered work itself. The lines that only repeat them stay out,
  // except a delivery that something was said about since.
  const told = Array.isArray(above) ? above : [];
  const repeat = typeof above === "string" ? [...messages].reverse().find((m) => m.sender_role === "system" && m.body.trim() === above) : undefined;
  let shown = messages.filter((m) => m !== repeat && !(m.sender_role === "system" && saidAbove(m.body, told)) && !(m.sender_role === "system" && ETA_LINE.test(m.body)));
  const end = shown[shown.length - 1];
  if (end?.sender_role === "system" && DELIVERED_LINE.test(end.body)) shown = shown.slice(0, -1);
  // Each mode keeps its own text, so words typed as the VA never get filed as the user's reply, or the reverse.
  const [bodies, setBodies] = useState<Unsent>(() => {
    const kept = readUnsent(unsentKey);
    const t = kept.tried;
    // The page went away while a message was on its way. One that did not arrive is back in the box.
    return t && !kept[t.box].trim() && !messages.some((m) => m.id === t.id) ? { ...kept, [t.box]: t.text } : kept;
  });
  // Someone who was only writing down what the user said comes back to those words.
  const [mode, setMode] = useState<"send" | "log">(() => (viewer === "va" && bodies.log.trim() && !bodies.send.trim() ? "log" : "send"));
  const body = bodies[mode];
  const write = (words: Unsent) => {
    setBodies(words);
    keepUnsent(unsentKey, words);
  };
  const setBody = (next: string) => {
    if (next.trim()) return write({ ...bodies, [mode]: next });
    // Taken out by hand, so nothing waits any more.
    write({ ...bodies, [mode]: "", tried: undefined });
    setError(null);
  };
  const [channel, setChannel] = useState("text");
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const seq = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const ids = new Set(messages.map((m) => m.id));
  const waiting = outgoing.filter((o) => !o.id || !ids.has(o.id));
  const count = shown.length + waiting.length;

  useEffect(() => {
    // Scroll the thread itself, never the page or dialog around it.
    const box = endRef.current?.parentElement;
    if (box && !flow) box.scrollTop = box.scrollHeight;
  }, [count, flow]);

  // A message that was called not sent stands in the thread after all: its words leave the box, and what was typed after them stays.
  const { tried } = bodies;
  const arrived = !!tried && ids.has(tried.id) && !outgoing.some((o) => !o.id);
  useEffect(() => {
    if (!arrived || !tried) return;
    const now = bodies[tried.box];
    const left = now === tried.text ? "" : now.startsWith(`${tried.text}\n`) ? now.slice(tried.text.length + 1) : now;
    write({ ...bodies, [tried.box]: left, tried: undefined });
    if (tried.box === "log" && !left) setMode("send");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived]);

  // The user's field grows with what they write, up to a few lines.
  useGrow(composerRef, body, 168, flow);

  /** The card was closed, or is on its way out, so nothing said in it would be read. */
  const closed = () => !rootRef.current || !!rootRef.current.closest("[inert]");
  function sayNotSent(sent: Tried, call: () => Promise<unknown>) {
    const { text, box } = sent;
    // The words wait in the box for next time.
    const kept = readUnsent(unsentKey);
    if (!kept[box].trim()) keepUnsent(unsentKey, { ...kept, [box]: text });
    const start = text.length > 60 ? `${text.slice(0, 60).trimEnd()}...` : text;
    toast(`Not sent: "${start}"`, {
      tone: "error",
      action: {
        label: "Try again",
        run: () =>
          void call().then(
            () => {
              const now = readUnsent(unsentKey);
              keepUnsent(unsentKey, { ...now, [box]: now[box] === text ? "" : now[box], tried: now.tried?.id === sent.id ? undefined : now.tried });
              toast("Sent.");
              onSent();
            },
            () => sayNotSent(sent, call),
          ),
      },
    });
  }

  async function send(ask: boolean) {
    const text = body.trim();
    if (!text) return;
    const sentMode = mode;
    const log = viewer === "va" && sentMode === "log";
    const key = ++seq.current;
    // The message shows at once, and the field is free for the next one.
    setOutgoing((list) => [...list.filter((o) => !o.id || !ids.has(o.id)), { key, body: text, mine: !log }]);
    // The same words again after a failure are the same message, so what did arrive is not there twice.
    const sent: Tried = { ...sameTry(bodies.tried, { text, box: sentMode, ask, ...(log ? { channel } : {}) }), box: sentMode, text };
    write({ ...bodies, [sentMode]: "", tried: sent });
    setError(null);
    if (flow) window.requestAnimationFrame(() => composerRef.current?.scrollIntoView({ block: "nearest" }));
    // The hand stays in the field, and the ticket keeps that where it is. A User who was not in here gets no keyboard by it.
    if (!flow || rootRef.current?.contains(document.activeElement)) rootRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
    // The newest message on the screen. One that came since is not answered by this.
    const seen = messages[messages.length - 1]?.id ?? null;
    const args = { id: sent.id, task_id: taskId, body: text, ask, ...(viewer === "va" ? { seen } : {}), ...(log ? { as_agent: true, channel } : {}) };
    const call = () => rpc<TaskMessage | null>("sendTaskMessage", args, { limitMs: SEND_MS });
    try {
      const row = await call();
      setOutgoing((list) => (row?.id ? list.map((o) => (o.key === key ? { ...o, id: row.id } : o)) : list.filter((o) => o.key !== key)));
      const now = readUnsent(unsentKey);
      if (now.tried?.id === sent.id) write({ ...now, tried: undefined });
      // After logging the user's reply, go back to writing as yourself.
      if (log) setMode("send");
      onSent();
    } catch (err) {
      // Only the answer may be lost. The thread is read again and shows what did arrive.
      if ((err as { status?: number }).status === 0) onSent();
      if (closed()) return sayNotSent(sent, call);
      // Nothing typed is lost: the words go back into the field they came from.
      setOutgoing((list) => list.filter((o) => o.key !== key));
      const now = readUnsent(unsentKey);
      write({ ...now, [sentMode]: now[sentMode].trim() ? `${text}\n${now[sentMode]}` : text, tried: sent });
      setError(`Not sent. ${(err as Error).message}`);
    }
  }

  const people = shown.reduce<number[]>((at, m, i) => (m.sender_role === "system" ? at : [...at, i]), []);
  const cut = flow && !showAll && people.length > WHOLE ? people[people.length - RECENT] : 0;
  const earlier = people.filter((i) => i < cut).length;
  // A cancelled request already ends on the line that says so.
  const last = shown[shown.length - 1];
  const said = !!disabled && last?.sender_role === "system" && /cancelled/i.test(last.body);
  // The User's field keeps the focus under the press, so the keyboard of a phone stays up.
  const sendButton = (
    <Button size={flow ? "md" : "sm"} variant={viewer === "agent" ? "primary" : "outline"} className={flow ? "pointer-coarse:h-11" : undefined} icon={<Send className="h-3.5 w-3.5" />} onMouseDown={flow ? (e) => e.preventDefault() : undefined} onClick={() => send(false)} disabled={!body.trim()}>
      {viewer === "va" && mode === "log" ? "Log reply" : "Send"}
    </Button>
  );
  // For the VA: what the field is for, by name.
  const wording = mode === "log" ? `What ${otherName} said` : `Message ${otherName}`;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e)) send(false);
  };

  if (look && !count && !disabled) return null;
  return (
    <div ref={rootRef}>
      <div className={cx("space-y-3", !flow && "max-h-80 overflow-y-auto pr-1")}>
        {earlier ? (
          <div className="text-center">
            <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
              {earlier === 1 ? "Show 1 earlier message" : `Show ${earlier} earlier messages`}
            </Button>
          </div>
        ) : null}
        {shown.slice(cut).map((m) => {
          const at = dateTime(m.created_at, zone);
          if (m.sender_role === "system") {
            // The User reads why it was cancelled as words of the one who did it.
            const off = flow ? cancelledFor(m.body) : null;
            return (
              <div key={m.id} className="space-y-2">
                <div className="text-center text-note-sm-up text-ink-3">
                  {off?.line ?? (struck && /^After "[^"\n]+": /.test(m.body) ? struck(asYou(m.body)) : dayNeededBy(asYou(m.body), request))} <span className="whitespace-nowrap tabular-nums">{at}</span>
                </div>
                {off ? <Bubble mine={false}>{off.reason}</Bubble> : null}
              </div>
            );
          }
          const mine = m.sender_role === viewer;
          // A reply the user gave outside the app, written down by the assistant.
          const logged = m.sender_role === "agent" && !m.sender_id;
          const via = m.channel === "call" ? "phone" : (CHANNEL_LABEL[m.channel]?.toLowerCase() ?? m.channel);
          // Another VA who wrote on this ticket is named to the one who reads it now, and to the User every one is.
          const who = logged ? (viewer === "va" ? `${otherName}, logged from ${via}, ` : `By ${via}, noted by ${assistant ? "your assistant" : "Notique"}, `) : mine ? (viewer === "va" && m.sender_id !== me?.profile.id && m.sender_name ? `${m.sender_name.split(" ")[0]}, ` : "") : `${flow ? whoActed(m.sender_name, assistant) : (m.sender_name?.split(" ")[0] ?? otherName)}, `;
          const when = who ? `${who}${inSentence(at)}` : at;
          return (
            <Bubble key={m.id} mine={mine} meta={m.id === waitsOn ? <>{when}<span className="ml-2 font-medium text-warn">The ticket waits for {otherName}&apos;s answer.</span></> : when}>
              <Linked text={m.body} dark={mine} />
            </Bubble>
          );
        })}
        {waiting.map((o) => (
          <Bubble key={`out${o.key}`} mine={o.mine} meta={o.id ? dateTime(new Date().toISOString(), zone) : <SendingNote />}>
            <Linked text={o.body} dark={o.mine} />
          </Bubble>
        ))}
        <div ref={endRef} />
      </div>
      {/* It speaks of what the thread holds, so not while another message is on its way. */}
      {waiting.length ? null : below}

      {disabled ? (
        said ? null : count ? (
          <p className="mt-3 text-center text-read-xs-up text-ink-3">{disabled}</p>
        ) : (
          <p className="text-read-sm text-ink-3">{disabled}</p>
        )
      ) : look ? null : (
        <div className={count ? "mt-3" : undefined}>
          {viewer === "va" ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-read-sm">
              <div className="inline-flex rounded-md border border-control p-0.5">
                {(["send", "log"] as const).map((key) => (
                  <button key={key} onClick={() => setMode(key)} aria-pressed={mode === key} className={cx("btn h-7 rounded px-2.5", mode === key ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-black/5")}>
                    {key === "send" ? `Message ${otherName}` : `Log what ${otherName} said`}
                  </button>
                ))}
              </div>
              {mode === "log" ? (
                <Select aria-label={`How ${otherName} replied`} className="!h-8 !w-auto" value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="text">Replied by text</option>
                  <option value="email">Replied by email</option>
                  <option value="call">Replied on a call</option>
                </Select>
              ) : null}
            </div>
          ) : null}
          {flow ? (
            <div ref={composerRef} className="flex items-end gap-2">
              <Textarea data-kept rows={1} aria-label={placeholder ?? `Message ${otherName}`} className="min-h-9 resize-none !py-1.5 pointer-coarse:min-h-11 pointer-coarse:!py-2" value={body} onChange={(e) => setBody(e.target.value)} placeholder={placeholder ?? `Message ${otherName}`} onKeyDown={onKeyDown} />
              {sendButton}
            </div>
          ) : (
            <>
              <Textarea data-kept data-writing={body.trim() ? "" : undefined} rows={2} value={body} onChange={(e) => setBody(e.target.value)} aria-label={wording} onKeyDown={onKeyDown} />
              <div className="mt-2 flex items-center justify-end gap-2">
                {mode === "send" && canAsk ? (
                  <Button size="sm" onClick={() => send(true)} disabled={!body.trim()}>
                    Ask and wait
                  </Button>
                ) : null}
                {sendButton}
              </div>
            </>
          )}
          {error ? (
            <p role="alert" className="mt-1.5 text-read-sm text-bad">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
