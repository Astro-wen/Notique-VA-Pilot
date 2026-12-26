"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { dropsDay } from "@/lib/client/asked";
import { oneDay } from "@/lib/client/figures";
import { toLocalInput } from "@/lib/client/format";
import type { Fact } from "@/lib/types";
import { Button, Field, Input, Textarea, cx } from "../ui";

/**
 * Under a note the User answered in her own words, in Deal status: approved as it stands or in other words, or done with.
 * A question is only done with, and what is said about the client is only approved. A verified note she said is not right is corrected, kept as it was or removed.
 * What takes her words stands first, and every button says what it keeps.
 * `checking` is set while its conversation is open again, and the note is settled there.
 */
export function SettleAnswer({ fact, tz, user, checking, busy, onDone, onSaved }: { fact: Fact; tz: string; /** Her first name. */ user: string; checking?: () => void; busy: boolean; onDone: () => void; /** Resolves once the page shows it. */ onSaved: () => Promise<unknown> }) {
  const [draft, setDraft] = useState<{ statement: string; /** Null until the VA chooses one. */ day: string | null; /** Her words name no day, so it starts empty. */ asks?: boolean } | null>(null);
  /** The button that was pressed. */
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const promise = fact.section === "next_steps";
  // A verified note, with what is right in her words where she gave them.
  const wrong = fact.answer?.not_right;
  const given = fact.answer?.day;
  // The day the words name is stored with them, so that it stays among what comes up. A promise is asked for its own day.
  const said = toLocalInput(fact.answer?.at ?? null, tz).slice(0, 10);
  /** The day that goes with these words, and whether the note has one. */
  const dayWith = (statement: string, chosen: string | null = null) => {
    const named = !promise && !(given !== undefined && statement === fact.answer?.text) ? oneDay(statement, said, fact.section === "timeline" || !!fact.follow_up_date || !!oneDay(fact.statement, said, false)) : null;
    const drops = dropsDay(fact, statement, said);
    return { drops, day: chosen ?? named ?? (given !== undefined ? given : draft?.asks ? null : fact.follow_up_date) ?? "", dated: promise || drops || !!draft?.asks || !!named || !!chosen || (wrong && !!(given || fact.follow_up_date)) };
  };
  const { day, dated, drops } = dayWith(draft?.statement ?? "", draft?.day);
  const saveWords = (statement: string, chosen?: string | null) => {
    const its = dayWith(statement, chosen);
    return save(chosen === undefined ? "hers" : "edit", { statement, ...(its.dated ? { follow_up_date: its.day || null } : {}) });
  };

  async function save(by: string, changes: { statement?: string; follow_up_date?: string | null; remove?: boolean }) {
    setSaving(by);
    setFailed(null);
    try {
      await rpc("settleAnswer", { fact_id: fact.id, from_statement: fact.statement, answer_at: fact.answer?.at, ...changes });
      await onSaved();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setSaving(null);
    }
  }

  // Beside the conversations on a small screen the four of them just fit on one line.
  const four = wrong === "words";
  const act = (by: string, says: string, press: () => void, variant?: "ghost") => (
    <Button size="sm" variant={variant} className={four ? "lg:max-xl:!px-1.5" : undefined} busy={saving === by} disabled={busy || (!!saving && saving !== by)} onClick={press}>
      {says}
    </Button>
  );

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
            void saveWords(draft.statement, draft.day);
          }}
        >
          <Textarea autoFocus rows={2} maxLength={400} aria-label="Note" value={draft.statement} onChange={(e) => setDraft({ ...draft, statement: e.target.value })} />
          {drops && (draft.asks || !fact.follow_up_date) ? <p className="text-[13px] text-ink-2">{user}&apos;s words name no day.</p> : null}
          {dated ? (
            <Field label={promise ? "Follow up on" : "Day"}>
              <Input type="date" className="!w-44 tabular-nums" min="2000-01-01" max="2099-12-31" value={day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} />
            </Field>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" variant="primary" type="submit" busy={!!saving} disabled={!draft.statement.trim()}>
              Save
            </Button>
            <Button size="sm" variant="ghost" type="button" disabled={!!saving} onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className={cx("flex flex-wrap gap-2", four && "lg:max-xl:-mr-3 lg:max-xl:gap-1")}>
          {fact.section !== "questions" ? (
            <>
              {wrong === "words" ? act("hers", `Use ${user}'s words`, () => (dayWith(fact.answer?.text ?? "").drops ? setDraft({ statement: fact.answer?.text ?? "", day: null, asks: true }) : void saveWords(fact.answer?.text ?? ""))) : null}
              {wrong === "no" ? act("remove", "Remove", () => void save("remove", { remove: true })) : null}
              {!wrong && fact.answer?.leaves ? act("keep", "Approve", () => void save("keep", {})) : null}
              {act("edit", "Edit", () => setDraft({ statement: wrong === "words" ? fact.answer?.text ?? "" : fact.statement, day: null }))}
              {wrong || !fact.answer?.leaves ? act("keep", wrong ? "Keep the old note" : "Keep the note as it is", () => void save("keep", {})) : null}
              {wrong === "words" ? act("remove", "Remove", () => void save("remove", { remove: true }), "ghost") : null}
            </>
          ) : null}
          {["questions", "risks"].includes(fact.section) && !wrong ? (
            <Button size="sm" busy={busy} disabled={!!saving} onClick={onDone}>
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
