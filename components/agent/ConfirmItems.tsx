"use client";
import { useState } from "react";
import { ApiError, rpc } from "@/lib/client/api";
import type { Fact } from "@/lib/types";
import { FactRow } from "../DealFacts";
import { AnswerRow, EditInPlace, useAnswered } from "../InPlace";
import { Button, Fold } from "../ui";

const MAX = 400;

/** Items the assistant could not settle from the conversation. The user confirms, fixes or rejects each one, where it stands. */
export function ConfirmItems({ items, tz, vaName, preview, onChanged }: { items: Fact[]; tz: string; vaName: string; preview?: boolean; onChanged: () => Promise<unknown> | void }) {
  const answered = useAnswered(items);
  const [busy, setBusy] = useState<string | null>(null);
  // What is being typed, by item. It lives here, so a refresh of the page behind never wipes it.
  const [fixing, setFixing] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const who = vaName === "your assistant" ? "Your assistant" : vaName;
  const waiting = answered.open.length;

  const fail = (id: string, message: string | null) =>
    setErrors((e) => {
      const next = { ...e };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  async function answer(fact: Fact, kind: "yes" | "fix" | "no", statement?: string) {
    // One answer at a time. The other buttons are not greyed for the moment it takes: that would only flicker.
    if (busy) return;
    setBusy(`${fact.id}:${kind}`);
    fail(fact.id, null);
    answered.hold(fact);
    try {
      const res = await rpc<{ verdict: string; suggested_tasks: number }>("answerFact", { fact_id: fact.id, answer: kind, statement });
      await onChanged();
      if (kind === "fix") setFixing(null);
      const extra = res.suggested_tasks ? " A follow-up is suggested under Requests." : "";
      answered.settle(fact.id, kind === "no" ? `Removed. ${who} will see you said it is not true.` : `Added to your deal status.${extra}`, async () => {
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
    const value = (drafts[fact.id] ?? fact.statement).trim();
    if (!value) return fail(fact.id, "Write what is true, or cancel and choose Not true.");
    void answer(fact, "fix", value);
  }

  return (
    <Fold open={answered.live} onGone={answered.sweep}>
      <div data-tour="to-confirm" className="rounded-xl border border-[#f0d9a8] bg-white px-4 pt-3">
        {/* There only while something is still open. */}
        {waiting ? <span id="to-confirm" className="block scroll-mt-20" /> : null}
        <Fold open={waiting > 0}>
          <h2 className="text-[15px] font-semibold">Can you confirm?</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {who} could not tell {waiting === 1 ? "this" : "these"} for sure from your conversations.
          </p>
        </Fold>
        <div className="divide-y divide-line">
          {answered.list.map((f) => (
            <AnswerRow key={f.id} answered={answered} row={f}>
              {(held) => (
                <div className="pb-3">
                  {fixing === f.id && !preview ? (
                    <div className="pt-3">
                      <EditInPlace
                        label="What is true"
                        value={drafts[f.id] ?? f.statement}
                        original={f.statement}
                        max={MAX}
                        busy={busy === `${f.id}:fix`}
                        error={errors[f.id]}
                        onChange={(text) => {
                          setDrafts((d) => ({ ...d, [f.id]: text }));
                          fail(f.id, null);
                        }}
                        onSave={() => saveFix(f)}
                        onCancel={() => {
                          setFixing(null);
                          setDrafts((d) => ({ ...d, [f.id]: f.statement }));
                          fail(f.id, null);
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <FactRow fact={f} tz={tz} asUser />
                      {preview ? null : (
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="primary" busy={busy === `${f.id}:yes`} onClick={() => void answer(f, "yes")}>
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
                            Fix it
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
