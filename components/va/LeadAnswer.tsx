"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import type { EventDetail } from "@/lib/types";
import { useSession } from "../Session";
import { Button, Field, Modal, Restored, Textarea } from "../ui";
import { dropForm, keepForm, readForm } from "./unsavedEdit";

/** On an escalated conversation, for an admin: answers the VA who passed it on and gives it back. */
export function AnswerButton(props: { detail: EventDetail; onDone: () => Promise<void> }) {
  // One for each conversation, so the words for one are never there for another.
  return <Answer key={props.detail.event.id} {...props} />;
}

function Answer({ detail, onDone }: { detail: EventDetail; onDone: () => Promise<void> }) {
  const me = useSession().me?.profile.id ?? "";
  const event = detail.event.id;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function show() {
    // Closed by accident, or the page was loaded again: what was typed is there again.
    const words = readForm<string>(me, "answer", event) ?? text;
    setText(words);
    setRestored(!!words.trim());
    setProblem(null);
    setOpen(true);
  }
  function type(words: string) {
    setProblem(null);
    setText(words);
    if (words.trim()) keepForm(me, "answer", event, words);
    else dropForm(me, "answer", event);
  }

  async function give() {
    if (!text.trim()) return setProblem("Write an answer.");
    setBusy(true);
    try {
      await rpc("reopenEvent", { event_id: event, answer: text });
      dropForm(me, "answer", event);
      await onDone();
      setText("");
      setOpen(false);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    // The window is no part of the band it opens from, so it does not take its colour.
    <div className="text-ink">
      <Button size="sm" onClick={show}>
        Answer
      </Button>
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        losing={false}
        title={detail.escalated_by ? `Answer ${detail.escalated_by.name}` : "Answer"}
        footer={
          <>
            <Button
              onClick={() => {
                type("");
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" busy={busy} onClick={give}>
              Give it back
            </Button>
          </>
        }
      >
        {restored && text.trim() ? (
          <div className="mb-4">
            <Restored onClear={() => type("")} />
          </div>
        ) : null}
        <p className="text-sm text-ink [overflow-wrap:anywhere]">{detail.event.escalation_note}</p>
        <Field label="Your answer" className="mt-4" error={problem}>
          <Textarea
            data-kept
            rows={3}
            maxLength={400}
            value={text}
            onChange={(e) => type(e.target.value)}
          />
        </Field>
      </Modal>
    </div>
  );
}

/** Whether this person answers it: an admin does, unless it was passed on by the same person. */
export function useAnswers(detail: EventDetail | null): boolean {
  const me = useSession().me?.profile;
  return me?.role === "admin" && detail?.escalated_by?.id !== me.id;
}
