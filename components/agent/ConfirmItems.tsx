"use client";
import { useEffect, useRef, useState } from "react";
import { ApiError, rpc } from "@/lib/client/api";
import { wantsWords } from "@/lib/client/asked";
import { dayName } from "@/lib/client/format";
import { sentTo, whoActed } from "@/lib/client/who";
import type { Fact } from "@/lib/types";
import { FactRow } from "../DealFacts";
import { AnswerRow, useAnswered } from "../InPlace";
import { useGrow } from "../TaskThread";
import { Button, Fold, Textarea, composing } from "../ui";
import { FixNote, type Correction, type Fixes } from "./FixNote";

const isQuestion = (f: Fact) => wantsWords(f, f.question);

/* What she is writing survives a look at another page. It is kept on the device, by note. */
const KEPT = "notique.answers";
function readKept(): Record<string, string> {
  try {
    return (JSON.parse(window.localStorage.getItem(KEPT) ?? "null") as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}
/** Also for words she typed about a note before it became a question. */
export function keep(id: string, text: string) {
  try {
    const all = readKept();
    if (text) all[id] = text;
    else delete all[id];
    if (Object.keys(all).length) window.localStorage.setItem(KEPT, JSON.stringify(all));
    else window.localStorage.removeItem(KEPT);
  } catch {
    /* Storage can be full or switched off. Then the words last as long as the page. */
  }
}

/** One line for a short answer. It grows with a longer one, so she can read all of it before it goes. */
function AnswerBox({ label, value, invalid, onChange, onSend }: { label: string; value: string; invalid: boolean; onChange: (text: string) => void; onSend: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useGrow(box, value, 240);
  // Sent with nothing in it: the hand goes to the field.
  useEffect(() => {
    if (invalid && !box.current?.querySelector("textarea")?.value.trim()) box.current?.querySelector("textarea")?.focus();
  }, [invalid]);
  return (
    <div ref={box}>
      <Textarea
        data-kept
        rows={1}
        aria-label={label}
        placeholder="Your answer"
        enterKeyHint="send"
        maxLength={400}
        className="block min-h-9 resize-none !py-1.5 pointer-coarse:min-h-11 pointer-coarse:!py-2"
        value={value}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || composing(e)) return;
          e.preventDefault();
          onSend();
        }}
      />
    </div>
  );
}

/**
 * Notes the assistant could not settle from the conversation. The user confirms, fixes or rejects each one, where it stands.
 * One that is a question is answered in her own words.
 * With `lead` the first "Send answer" is the one dark button of the page. Without it something above comes first.
 */
export function ConfirmItems({ items, vaName, tz, fixes, lead, preview, handed, onHanded, onChanged }: { items: Fact[]; /** Words she typed about one of these before it became a question. They go into its box, which then tells that it has them. look: she writes nothing else, so the page goes there. */ handed?: { words: Record<string, string>; look: boolean } | null; onHanded?: () => void; /** Her assistant's first name. */ vaName: string | null; tz: string; fixes: Fixes; lead?: boolean; preview?: boolean; onChanged: () => Promise<unknown> | void }) {
  const answered = useAnswered(items);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const waiting = answered.open.length;
  const [words, setWords] = useState(readKept);
  useEffect(() => {
    if (!handed) return;
    setWords((w) => ({ ...w, ...handed.words }));
    onHanded?.();
    if (handed.look) document.getElementById("to-confirm")?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    // Once for each time words are handed over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handed]);
  // While the card folds away its heading keeps the words it had.
  const onlyQuestions = (waiting ? answered.open : answered.list).every(isQuestion);

  const fail = (id: string, message: string | null) =>
    setErrors((e) => {
      const next = { ...e };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  async function answer(fact: Fact, kind: "yes" | "fix" | "no", fixed?: Correction) {
    // One answer at a time. The other buttons are not greyed for the moment it takes: that would only flicker.
    if (busy) return;
    setBusy(`${fact.id}:${kind}`);
    fail(fact.id, null);
    answered.hold(fact);
    try {
      const saved = await rpc<{ follow_up_date?: string | null }>("answerFact", { fact_id: fact.id, answer: kind, ...(kind === "yes" ? { asked: fact.question ?? null } : {}), ...fixed });
      // A note of a checked conversation cannot always take another day. She has to know when it did not.
      const dayLost = fixed?.follow_up_date !== undefined && saved.follow_up_date !== undefined && (saved.follow_up_date ?? null) !== fixed.follow_up_date;
      await onChanged();
      if (kind === "fix") fixes.stop(fact.id);
      answered.settle(fact.id, kind === "no" ? "Removed." : dayLost ? `Added, but the day was not saved. ${fact.follow_up_date ? `It is still ${fact.day_kind === "for" ? "for" : fact.day_kind === "before" ? "due before" : "due"} ${dayName(fact.follow_up_date)}.` : "It has no day."}` : "Added.", async () => {
        await rpc("answerFact", { fact_id: fact.id, answer: "undo" });
        await onChanged();
      });
    } catch (err) {
      answered.release(fact.id);
      fail(fact.id, (err as Error).message);
      // Someone answered it first, or the assistant took the conversation back. Show what is true now.
      if (err instanceof ApiError && err.status === 409) await onChanged();
    } finally {
      setBusy(null);
    }
  }

  function write(fact: Fact, text: string) {
    setWords((w) => ({ ...w, [fact.id]: text }));
    keep(fact.id, text);
    if (errors[fact.id]) fail(fact.id, null);
  }

  /** Sends her own words. They stay beside the row until the line about them is gone, so Undo brings them back. */
  async function reply(fact: Fact) {
    if (busy) return;
    const text = (words[fact.id] ?? "").trim();
    if (!text) return fail(fact.id, "Write your answer first.");
    setBusy(`${fact.id}:answer`);
    fail(fact.id, null);
    answered.hold(fact);
    try {
      await rpc("answerFact", { fact_id: fact.id, answer: "answer", words: text, asked: fact.question ?? null });
      keep(fact.id, "");
      await onChanged();
      answered.settle(fact.id, sentTo(vaName), async () => {
        await rpc("answerFact", { fact_id: fact.id, answer: "undo" });
        keep(fact.id, text);
        await onChanged();
      });
    } catch (err) {
      answered.release(fact.id);
      fail(fact.id, (err as Error).message);
      if (err instanceof ApiError && err.status === 409) await onChanged();
    } finally {
      setBusy(null);
    }
  }

  function saveFix(fact: Fact) {
    const missing = fixes.missing(fact);
    if (missing) return fail(fact.id, missing);
    void answer(fact, "fix", fixes.result(fact));
  }

  return (
    <Fold open={answered.live} onGone={answered.sweep}>
      {/* The id is there only while something is still open. */}
      <div id={waiting ? "to-confirm" : undefined} className="scroll-mt-20 rounded-xl border border-[#f0d9a8] bg-white px-4">
        <Fold open={waiting > 0}>
          <h2 className="pt-3 text-[15px] font-semibold">{onlyQuestions ? "Can you answer?" : "Can you confirm?"}</h2>
        </Fold>
        <div className="divide-y divide-line">
          {answered.list.map((f) => (
            <AnswerRow key={f.id} answered={answered} row={f}>
              {(held) => (
                <div>
                  {fixes.open === f.id && !preview ? (
                    <div className="py-3">
                      <FixNote
                        fact={f}
                        fixes={fixes}
                        label="What is true"
                        busy={busy === `${f.id}:fix`}
                        error={errors[f.id]}
                        onTyped={() => fail(f.id, null)}
                        onSave={() => saveFix(f)}
                        onCancel={() => {
                          fixes.stop(f.id);
                          fail(f.id, null);
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <FactRow
                        fact={f}
                        tz={tz}
                        asUser
                        confirm={{
                          question: f.question ? `${f.asker_left ? "A question for you" : `${whoActed(f.asked_by, vaName)} asks`}: ${f.question}` : null,
                          field:
                            isQuestion(f) && !preview ? (
                              <AnswerBox label={`Your answer: ${f.question ?? f.statement}`} value={words[f.id] ?? ""} invalid={!!errors[f.id]} onChange={(text) => write(f, text)} onSend={() => void reply(f)} />
                            ) : null,
                          buttons: preview ? null : (
                            <span className="flex flex-wrap gap-2">
                              <Button size="sm" variant={lead && isQuestion(f) && answered.open.find(isQuestion)?.id === f.id ? "primary" : "outline"} busy={busy === `${f.id}:yes` || busy === `${f.id}:answer`} onClick={() => void (isQuestion(f) ? reply(f) : answer(f, "yes"))}>
                                {isQuestion(f) ? "Send answer" : "That is right"}
                              </Button>
                              {isQuestion(f) ? null : (
                                <>
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      if (held || busy) return;
                                      fail(f.id, null);
                                      fixes.start(f.id);
                                    }}
                                  >
                                    Correct it
                                  </Button>
                                  <Button size="sm" variant="ghost" busy={busy === `${f.id}:no`} onClick={() => void answer(f, "no")}>
                                    Not true
                                  </Button>
                                </>
                              )}
                            </span>
                          ),
                        }}
                      />
                      {errors[f.id] ? (
                        <p role="alert" className="pb-3 text-[13px] text-bad pointer-coarse:text-sm">
                          {errors[f.id]}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </AnswerRow>
          ))}
        </div>
      </div>
    </Fold>
  );
}
