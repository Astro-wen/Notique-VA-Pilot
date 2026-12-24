"use client";
import { useState } from "react";
import { ApiError, rpc } from "@/lib/client/api";
import { dayName } from "@/lib/client/format";
import type { Fact } from "@/lib/types";
import { FactRow } from "../DealFacts";
import { AnswerRow, useAnswered } from "../InPlace";
import { Button, Fold } from "../ui";
import { FixNote, useFixes, type Correction } from "./FixNote";

/**
 * Notes the assistant could not settle from the conversation. The user confirms, fixes or rejects each one, where it stands.
 * With `lead` the first answer is the one dark button of the page. Without it something above comes first.
 */
export function ConfirmItems({ items, tz, lead, preview, onChanged }: { items: Fact[]; tz: string; lead?: boolean; preview?: boolean; onChanged: () => Promise<unknown> | void }) {
  const answered = useAnswered(items);
  const [busy, setBusy] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const fixes = useFixes(tz);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const waiting = answered.open.length;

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
      const saved = await rpc<{ follow_up_date?: string | null }>("answerFact", { fact_id: fact.id, answer: kind, ...fixed });
      // A note of a checked conversation cannot always take another day. She has to know when it did not.
      const dayLost = !!fixed && saved.follow_up_date !== undefined && (saved.follow_up_date ?? null) !== fixed.follow_up_date;
      await onChanged();
      if (kind === "fix") {
        setFixing(null);
        fixes.drop(fact.id);
      }
      answered.settle(fact.id, kind === "no" ? "Removed." : dayLost ? `Added, but the day was not saved. ${fact.follow_up_date ? `It is still due ${dayName(fact.follow_up_date)}.` : "It has no due day."}` : "Added.", async () => {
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

  function saveFix(fact: Fact) {
    const missing = fixes.missing(fact);
    if (missing) return fail(fact.id, missing);
    void answer(fact, "fix", fixes.result(fact));
  }

  return (
    <Fold open={answered.live} onGone={answered.sweep}>
      {/* The id is there only while something is still open. */}
      <div data-tour="to-confirm" id={waiting ? "to-confirm" : undefined} className="scroll-mt-20 rounded-xl border border-[#f0d9a8] bg-white px-4 pt-3">
        <Fold open={waiting > 0}>
          <h2 className="text-[15px] font-semibold">Can you confirm?</h2>
        </Fold>
        <div className="divide-y divide-line">
          {answered.list.map((f) => (
            <AnswerRow key={f.id} answered={answered} row={f}>
              {(held) => (
                <div className="pb-3">
                  {fixing === f.id && !preview ? (
                    <div className="pt-3">
                      <FixNote
                        fact={f}
                        fixes={fixes}
                        label="What is true"
                        busy={busy === `${f.id}:fix`}
                        error={errors[f.id]}
                        onTyped={() => fail(f.id, null)}
                        onSave={() => saveFix(f)}
                        onCancel={() => {
                          setFixing(null);
                          fixes.drop(f.id);
                          fail(f.id, null);
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <FactRow fact={f} tz={tz} asUser />
                      {preview ? null : (
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant={lead && answered.open[0]?.id === f.id ? "primary" : "outline"} busy={busy === `${f.id}:yes`} onClick={() => void answer(f, "yes")}>
                            Yes, correct
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => {
                              if (held || busy) return;
                              fail(f.id, null);
                              setFixing(f.id);
                            }}
                          >
                            Fix
                          </Button>
                          <Button size="sm" variant="ghost" busy={busy === `${f.id}:no`} onClick={() => void answer(f, "no")}>
                            Not true
                          </Button>
                        </div>
                      )}
                      {errors[f.id] ? (
                        <p role="alert" className="mt-2 text-[13px] text-bad">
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
