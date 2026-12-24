"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { CHANNEL_LABEL, dateTime } from "@/lib/client/format";
import type { TaskMessage } from "@/lib/types";
import { Button, Select, Textarea, composing, cx, useDelayedBusy } from "./ui";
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
  otherName: string;
  disabled?: string | null;
  canAsk?: boolean;
  onSent: () => void;
  /** Time zone for the times. The user's own when left out. */
  tz?: string | null;
  /** What the empty field says, for the user. */
  placeholder?: string;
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

/** The lines the system writes are worded for staff. The user reads the same fact in their own terms. */
function forUser(body: string, assistant: string): string {
  let m = /^Opened automatically from "(.+)", where this was promised to the client\./.exec(body);
  if (m) return `Opened because you promised this in "${m[1]}".`;
  if (/^Opened automatically because a watched condition was met\.$/.test(body)) return `Opened because something ${assistant} was watching for happened.`;
  m = /^A later conversation, "(.+)", may make this unnecessary\./.exec(body);
  if (m) return `After "${m[1]}" this may no longer be needed.`;
  m = /^Cancelled: the later conversation "(.+)" made this unnecessary\.$/.exec(body);
  if (m) return `Cancelled. After "${m[1]}" this was no longer needed.`;
  m = /^(.+) cancelled this while checking the conversation: it was not actually promised\.$/.exec(body);
  if (m) return `${m[1].split(" ")[0]} cancelled this. It was not promised in the conversation.`;
  return body;
}

function Bubble({ mine, children, meta }: { mine: boolean; children: React.ReactNode; meta: React.ReactNode }) {
  return (
    <div className={cx("flex flex-col", mine ? "items-end" : "items-start")}>
      <div className={cx("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm [overflow-wrap:anywhere] sm:max-w-[min(85%,36rem)]", mine ? "bg-ink text-white" : "bg-page text-ink")}>{children}</div>
      <div className="mt-1 text-xs tabular-nums text-ink-3">{meta}</div>
    </div>
  );
}

/** Says "Sending" only when it takes long enough to wonder. */
function SendingNote() {
  return <>{useDelayedBusy(true) ? "Sending" : "\u00a0"}</>;
}

/** Conversation between the user and the VA on one task. */
export function TaskThread({ taskId, messages, viewer, otherName, disabled, canAsk, onSent, tz, placeholder }: Props) {
  const { me } = useSession();
  const zone = useZone(tz);
  const myName = me?.profile.name ?? "";
  const myFirst = myName.split(" ")[0];
  // The user reads this as one page: the latest messages, earlier ones on request, no box that scrolls on its own.
  const flow = viewer === "agent";
  // System lines name people ("Jarvis cancelled this request"); the person reading their own line sees "You",
  // and the user reads the assistant's first name, as everywhere else.
  const asYou = (text: string) => {
    const body = flow ? forUser(text, otherName) : text;
    for (const name of [myName, myFirst]) if (name && body.startsWith(`${name} `)) return `You ${body.slice(name.length + 1)}`;
    const assistant = flow ? me?.assistant : null;
    if (assistant && assistant.includes(" ") && body.startsWith(`${assistant} `)) return `${assistant.split(" ")[0]} ${body.slice(assistant.length + 1)}`;
    return body;
  };
  // The user's card shows the delivery time itself, so the two lines that only say it was set or moved stay out.
  const shown = flow ? messages.filter((m) => !(m.sender_role === "system" && /^(A|The) delivery time was (set|updated)\.$/.test(m.body))) : messages;
  // Each mode keeps its own text, so words typed as the VA never get filed as the user's reply, or the reverse.
  const [bodies, setBodies] = useState<{ send: string; log: string }>({ send: "", log: "" });
  const [mode, setMode] = useState<"send" | "log">("send");
  const body = bodies[mode];
  const setBody = (next: string) => setBodies((b) => ({ ...b, [mode]: next }));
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

  // The user's field grows with what they write, up to a few lines.
  useLayoutEffect(() => {
    const el = composerRef.current?.querySelector("textarea");
    if (!el || !flow) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`;
  }, [body, flow]);

  async function send(ask: boolean) {
    const text = body.trim();
    if (!text) return;
    const sentMode = mode;
    const log = viewer === "va" && sentMode === "log";
    const key = ++seq.current;
    // The message shows at once, and the field is free for the next one.
    setOutgoing((list) => [...list.filter((o) => !o.id || !ids.has(o.id)), { key, body: text, mine: !log }]);
    setBody("");
    setError(null);
    if (flow) window.requestAnimationFrame(() => composerRef.current?.scrollIntoView({ block: "nearest" }));
    try {
      const row = await rpc<TaskMessage | null>("sendTaskMessage", {
        task_id: taskId,
        body: text,
        ask,
        ...(log ? { as_agent: true, channel } : {}),
      });
      setOutgoing((list) => (row?.id ? list.map((o) => (o.key === key ? { ...o, id: row.id } : o)) : list.filter((o) => o.key !== key)));
      // After logging the user's reply, go back to writing as yourself.
      if (log) setMode("send");
      onSent();
    } catch (err) {
      // Nothing typed is lost: the words go back into the field they came from.
      setOutgoing((list) => list.filter((o) => o.key !== key));
      setBodies((b) => ({ ...b, [sentMode]: b[sentMode].trim() ? `${text}\n${b[sentMode]}` : text }));
      setError(`Not sent. ${(err as Error).message}`);
    }
  }

  const people = shown.reduce<number[]>((at, m, i) => (m.sender_role === "system" ? at : [...at, i]), []);
  const cut = flow && !showAll && people.length > WHOLE ? people[people.length - RECENT] : 0;
  const earlier = people.filter((i) => i < cut).length;
  // A cancelled request already ends on the line that says so.
  const last = shown[shown.length - 1];
  const said = flow && !!disabled && last?.sender_role === "system" && /cancelled/i.test(last.body);
  const sendButton = (
    <Button size={flow ? "md" : "sm"} variant={viewer === "agent" ? "primary" : "outline"} className={flow ? "pointer-coarse:h-11" : undefined} icon={<Send className="h-3.5 w-3.5" />} onClick={() => send(false)} disabled={!body.trim()}>
      {viewer === "va" && mode === "log" ? "Log it" : "Send"}
    </Button>
  );
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e)) send(false);
  };

  return (
    <div>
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
            return (
              <div key={m.id} className="text-center text-xs text-ink-3">
                {asYou(m.body)} <span className="whitespace-nowrap tabular-nums">{at}</span>
              </div>
            );
          }
          const mine = m.sender_role === viewer;
          // A reply the user gave outside the app, written down by the assistant.
          const logged = m.sender_role === "agent" && !m.sender_id;
          const via = m.channel === "call" ? "phone" : (CHANNEL_LABEL[m.channel]?.toLowerCase() ?? m.channel);
          const who = logged ? (viewer === "va" ? `${otherName}, logged from ${via}, ` : `By ${via}, noted by ${otherName}, `) : mine ? "" : `${m.sender_name?.split(" ")[0] ?? otherName}, `;
          return (
            <Bubble key={m.id} mine={mine} meta={`${who}${at}`}>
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

      {disabled ? (
        said ? null : count ? (
          <p className="mt-3 text-center text-xs text-ink-3">{disabled}</p>
        ) : (
          <p className="text-[13px] text-ink-3">{disabled}</p>
        )
      ) : (
        <div className={count ? "mt-3" : undefined}>
          {viewer === "va" ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
              <div className="inline-flex rounded-md border border-line p-0.5">
                {(["send", "log"] as const).map((key) => (
                  <button key={key} onClick={() => setMode(key)} aria-pressed={mode === key} className={cx("btn h-7 rounded px-2.5", mode === key ? "bg-ink text-white" : "text-ink-2 hover:bg-black/5")}>
                    {key === "send" ? `Message ${otherName}` : `Log what ${otherName} said`}
                  </button>
                ))}
              </div>
              {mode === "log" ? (
                <Select aria-label="Where the user replied" className="!h-8 !w-auto" value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="text">Replied by text</option>
                  <option value="email">Replied by email</option>
                  <option value="call">Replied on a call</option>
                </Select>
              ) : null}
            </div>
          ) : null}
          {flow ? (
            <div ref={composerRef} className="flex items-end gap-2">
              <Textarea rows={1} aria-label={placeholder ?? `Message ${otherName}`} className="min-h-9 resize-none !py-1.5 pointer-coarse:min-h-11 pointer-coarse:!py-2" value={body} onChange={(e) => setBody(e.target.value)} placeholder={placeholder ?? `Message ${otherName}`} onKeyDown={onKeyDown} />
              {sendButton}
            </div>
          ) : (
            <>
              <Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder={mode === "log" ? "Paste or summarise what the user said" : "Write to the user"} onKeyDown={onKeyDown} />
              <div className="mt-2 flex items-center justify-end gap-2">
                {mode === "send" && canAsk ? (
                  <Button size="sm" onClick={() => send(true)} disabled={!body.trim()} title="Sends the message, pauses the timer, and marks the ticket as waiting on the user">
                    Ask user and pause
                  </Button>
                ) : null}
                {sendButton}
              </div>
            </>
          )}
          {error ? (
            <p role="alert" className="mt-1.5 text-xs text-bad">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
