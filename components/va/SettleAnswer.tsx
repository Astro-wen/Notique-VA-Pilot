"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import type { Fact } from "@/lib/types";
import { Button, Field, Input, Textarea } from "../ui";

/**
 * Under a note the User answered in her own words, in Deal status: approved as it stands or in other words, or done with.
 * A question is only done with, and what is said about the client is only approved. `checking` is set while its conversation is open again, and the note is settled there.
 */
export function SettleAnswer({ fact, checking, busy, onDone, onSaved }: { fact: Fact; checking?: () => void; busy: boolean; onDone: () => void; /** Resolves once the page shows it. */ onSaved: () => Promise<unknown> }) {
  const [draft, setDraft] = useState<{ statement: string; day: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const promise = fact.section === "next_steps";

  async function save(changes: { statement?: string; follow_up_date?: string | null }) {
    setSaving(true);
    setFailed(null);
    try {
      await rpc("settleAnswer", { fact_id: fact.id, from_statement: fact.statement, ...changes });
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
            void save({ statement: draft.statement, ...(promise ? { follow_up_date: draft.day || null } : {}) });
          }}
        >
          <Textarea autoFocus rows={2} maxLength={400} aria-label="Note" value={draft.statement} onChange={(e) => setDraft({ ...draft, statement: e.target.value })} />
          {promise ? (
            <Field label="Follow up on">
              <Input type="date" className="!w-44 tabular-nums" min="2000-01-01" max="2099-12-31" value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />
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
                Approve
              </Button>
              <Button size="sm" disabled={busy || saving} onClick={() => setDraft({ statement: fact.statement, day: fact.follow_up_date ?? "" })}>
                Edit
              </Button>
            </>
          ) : null}
          {["questions", "risks"].includes(fact.section) ? (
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
