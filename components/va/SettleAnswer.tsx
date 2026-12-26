"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { oneDay } from "@/lib/client/figures";
import { toLocalInput } from "@/lib/client/format";
import type { Fact } from "@/lib/types";
import { Button, Field, Input, Textarea } from "../ui";

/**
 * Under a note the User answered in her own words, in Deal status: approved as it stands or in other words, or done with.
 * A question is only done with, and what is said about the client is only approved. A verified note she said is not right is kept as it was, corrected or removed.
 * `checking` is set while its conversation is open again, and the note is settled there.
 */
export function SettleAnswer({ fact, tz, checking, busy, onDone, onSaved }: { fact: Fact; tz: string; checking?: () => void; busy: boolean; onDone: () => void; /** Resolves once the page shows it. */ onSaved: () => Promise<unknown> }) {
  const [draft, setDraft] = useState<{ statement: string; /** Null until the VA chooses one. */ day: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const promise = fact.section === "next_steps";
  // A verified note, with what is right in her words where she gave them.
  const wrong = fact.answer?.not_right;
  const given = fact.answer?.day;
  // The day the words name is stored with them, so that it stays among what comes up. A promise is asked for its own day.
  const said = toLocalInput(fact.answer?.at ?? null, tz).slice(0, 10);
  const named = draft && !promise && !(given !== undefined && draft.statement === fact.answer?.text) ? oneDay(draft.statement, said, fact.section === "timeline" || !!fact.follow_up_date || !!oneDay(fact.statement, said, false)) : null;
  const day = draft?.day ?? named ?? (given !== undefined ? given : fact.follow_up_date) ?? "";
  const dated = promise || !!named || !!draft?.day || (wrong && !!(given || fact.follow_up_date));

  async function save(changes: { statement?: string; follow_up_date?: string | null; remove?: boolean }) {
    setSaving(true);
    setFailed(null);
    try {
      await rpc("settleAnswer", { fact_id: fact.id, from_statement: fact.statement, answer_at: fact.answer?.at, ...changes });
      await onSaved();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="-mt-1 pb-3">
      {checking ? (
        <Button size="sm" onClick={checking}>
          Verify it
        </Button>
      ) : draft ? (
        <form
          className="space-y-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ statement: draft.statement, ...(dated ? { follow_up_date: day || null } : {}) });
          }}
        >
          <Textarea autoFocus rows={2} maxLength={400} aria-label="Note" value={draft.statement} onChange={(e) => setDraft({ ...draft, statement: e.target.value })} />
          {dated ? (
            <Field label={promise ? "Follow up on" : "Day"}>
              <Input type="date" className="!w-44 tabular-nums" min="2000-01-01" max="2099-12-31" value={day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />
            </Field>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" variant="primary" type="submit" busy={saving} disabled={!draft.statement.trim()}>
              Save
            </Button>
            <Button size="sm" variant="ghost" type="button" disabled={saving} onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {fact.section !== "questions" ? (
            <>
              <Button size="sm" busy={saving} disabled={busy} onClick={() => void save({})}>
                {wrong ? "Keep" : "Approve"}
              </Button>
              <Button size="sm" disabled={busy || saving} onClick={() => setDraft({ statement: wrong === "words" ? fact.answer?.text ?? "" : fact.statement, day: null })}>
                Edit
              </Button>
              {wrong ? (
                <Button size="sm" variant="ghost" disabled={busy || saving} onClick={() => void save({ remove: true })}>
                  Remove
                </Button>
              ) : null}
            </>
          ) : null}
          {["questions", "risks"].includes(fact.section) && !wrong ? (
            <Button size="sm" busy={busy} disabled={saving} onClick={onDone}>
              Mark resolved
            </Button>
          ) : null}
        </div>
      )}
      {failed ? (
        <p role="alert" className="mt-2 text-[13px] text-bad">
          {failed}
        </p>
      ) : null}
    </div>
  );
}
