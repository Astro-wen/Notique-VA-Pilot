"use client";
import { useState } from "react";
import { ExternalLink, Radar, RefreshCw, Trash2 } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { agoWords, dateTime, inSentence } from "@/lib/client/format";
import type { Watch } from "@/lib/types";
import { AnswerRow, useAnswered } from "../InPlace";
import { Badge, Button, Card, Empty, Field, Fold, IconButton, Input, Textarea } from "../ui";
import { CopyButton, Swap, heading, useFlash } from "./ticketBits";

const EXAMPLES = ["The average 30 year fixed mortgage rate is at or below 6.25%", "A 4 bedroom home is listed under $950,000 in Irvine 92620", "The Federal Reserve has announced a rate cut"];

/** Things outside that a client is waiting on. Each is checked once a day. When one happens, a ticket opens with a drafted follow-up. */
export function Watches({ projectId, watches, tz, userFirst, onChanged, onOpenTicket }: { projectId: string; watches: Watch[] | null; tz: string; userFirst: string; onChanged: () => void | Promise<void>; onOpenTicket: (taskId: string) => void }) {
  const [condition, setCondition] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [short, setShort] = useState(false);
  const [fail, setFail] = useState<{ id: string; message: string } | null>(null);
  const [flashed, flash] = useFlash();
  // A watch started just now folds in. One that was removed gives way to a line with Undo.
  const [added, setAdded] = useState<string[]>([]);
  const answered = useAnswered(watches ?? []);

  if (watches == null) {
    return (
      <Card className="mt-4">
        <Empty icon={<Radar className="h-5 w-5" />} title="Watches are not set up yet" body="Ask your admin to turn them on." />
      </Card>
    );
  }

  async function add() {
    if (condition.trim().length < 8) return setShort(true);
    if (adding) return;
    setAdding(true);
    setFail(null);
    try {
      const made = await rpc<Watch>("createWatch", { project_id: projectId, condition, note });
      setAdded((ids) => [...ids, made.id]);
      setCondition("");
      setNote("");
      setShort(false);
      await onChanged();
    } catch (err) {
      setFail({ id: "new", message: (err as Error).message });
    } finally {
      setAdding(false);
    }
  }

  /** The card itself shows the result: its status, when it was checked and what was found. */
  async function run(w: Watch, fn: "checkWatch" | "updateWatch", args: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(w.id + fn + String(args.status ?? ""));
    setFail(null);
    try {
      const next = await rpc<Watch>(fn, { watch_id: w.id, ...args });
      if (args.status !== "closed") await onChanged();
      if (fn === "checkWatch" && !next.last_result?.error) flash(w.id);
      return true;
    } catch (err) {
      setFail({ id: w.id, message: (err as Error).message });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove(w: Watch) {
    const before = w.status;
    answered.hold(w);
    if (!(await run(w, "updateWatch", { status: "closed" }))) return answered.release(w.id);
    answered.settle(w.id, "Watch removed.", async () => {
      await rpc("updateWatch", { watch_id: w.id, status: before });
      await onChanged();
    });
    void onChanged();
  }

  return (
    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-2">
        {answered.list.length === 0 ? (
          <Card>
            <Empty icon={<Radar className="h-5 w-5" />} title="Nothing is being watched" body="Add a rate or a listing to watch." />
          </Card>
        ) : null}
        {answered.list.map((w) => (
          <AnswerRow key={w.id} answered={answered} row={w} receiptClassName="rounded-xl border border-line bg-white px-4">
            {() => (
              <Fold open enter={added.includes(w.id)}>
                <Card className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={w.status === "met" ? "ok" : w.status === "paused" ? "neutral" : "accent"}>{w.status === "met" ? `Happened ${inSentence(dateTime(w.met_at, tz))}` : w.status === "paused" ? "Paused" : "Watching"}</Badge>
                    <span className="text-xs tabular-nums text-ink-3">{w.last_checked_at ? `Checked ${agoWords(w.last_checked_at, tz)}` : "Not checked yet"}</span>
                  </div>
                  <p className="mt-2 text-[15px] font-semibold">{w.condition}</p>
                  {w.note ? <p className="mt-0.5 text-[13px] text-ink-3">{w.note}</p> : null}
                  {w.last_result?.error ? (
                    <p role="alert" className="mt-2 text-[13px] text-bad">
                      The last check did not work.
                    </p>
                  ) : null}
                  {w.last_result?.summary ? <p className="mt-2 text-sm text-ink-2">{w.last_result.summary}</p> : null}
                  {w.last_result?.sources?.length ? (
                    <ul className="mt-1.5 space-y-1">
                      {w.last_result.sources.map((s) => (
                        <li key={s.url}>
                          <a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1 text-[13px] text-accent hover:underline">
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                            <span className="truncate">{s.title}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {w.status === "met" && w.last_result?.draft ? (
                    <div className="mt-3 border-t border-line pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span className={heading}>Message for {userFirst} to send to the client</span>
                        <CopyButton variant="ghost" label="Copy" text={() => w.last_result?.draft ?? ""} />
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-ink-2">{w.last_result.draft}</p>
                      <p className="mt-1.5 text-xs text-ink-3">{userFirst} cannot see this.</p>
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {w.status === "active" ? (
                      <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} busy={busy === w.id + "checkWatch"} onClick={() => run(w, "checkWatch")}>
                        <Swap a="Check now" b="Checked" second={flashed === w.id} />
                      </Button>
                    ) : null}
                    {w.status === "met" && w.task_id ? (
                      <Button size="sm" variant="primary" onClick={() => onOpenTicket(w.task_id as string)}>
                        Open the follow-up ticket
                      </Button>
                    ) : null}
                    {w.status === "active" ? (
                      <Button size="sm" variant="ghost" busy={busy === w.id + "updateWatchpaused"} onClick={() => run(w, "updateWatch", { status: "paused" })}>
                        Pause
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" busy={busy === w.id + "updateWatchactive"} onClick={() => run(w, "updateWatch", { status: "active" })}>
                        {w.status === "met" ? "Watch again" : "Resume"}
                      </Button>
                    )}
                    <IconButton label="Remove" className="ml-auto" disabled={busy === w.id + "updateWatchclosed"} onClick={() => remove(w)}>
                      <Trash2 className="h-4 w-4" />
                    </IconButton>
                  </div>
                  {fail?.id === w.id ? (
                    <p role="alert" className="mt-2 text-[13px] text-bad">
                      {fail.message}
                    </p>
                  ) : null}
                </Card>
              </Fold>
            )}
          </AnswerRow>
        ))}
      </div>

      <Card className="h-fit p-4">
        <h2 className="text-[15px] font-semibold">New watch</h2>
        <div className="mt-3 space-y-3">
          <Field label="What to watch for" hint="Leave out the client's name." error={short && condition.trim().length < 8 ? "Say what to watch for." : null}>
            <Textarea rows={2} value={condition} onChange={(e) => setCondition(e.target.value)} maxLength={300} placeholder={EXAMPLES[0]} />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((x) => (
              <button key={x} className="btn rounded-full border border-line px-2.5 py-1 text-left text-xs tabular-nums text-ink-2 hover:bg-page" onClick={() => setCondition(x)}>
                {x}
              </button>
            ))}
          </div>
          <Field label="Why it matters for this client (optional)">
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="They paused the search until rates drop" />
          </Field>
          <Button variant={watches.some((w) => w.status === "met" && w.task_id) ? "outline" : "primary"} busy={adding} onClick={add}>
            Start watching
          </Button>
          {fail?.id === "new" ? (
            <p role="alert" className="text-[13px] text-bad">
              {fail.message}
            </p>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
