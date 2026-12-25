"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import type { EventDetail } from "@/lib/types";
import { useSession } from "../Session";
import { Button, Field, Modal, Textarea } from "../ui";

/** On an escalated conversation, for an admin: answers the VA who passed it on and gives it back. */
export function AnswerButton({ detail, onDone }: { detail: EventDetail; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function give() {
    if (!text.trim()) return setProblem("Write an answer.");
    setBusy(true);
    try {
      await rpc("reopenEvent", { event_id: detail.event.id, answer: text });
      await onDone();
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
      <Button size="sm" onClick={() => setOpen(true)}>
        Answer
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={detail.escalated_by ? `Answer ${detail.escalated_by.name}` : "Answer"}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" busy={busy} onClick={give}>
              Give it back
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink [overflow-wrap:anywhere]">{detail.event.escalation_note}</p>
        <Field label="Your answer" className="mt-4" error={problem}>
          <Textarea
            rows={3}
            maxLength={400}
            value={text}
            onChange={(e) => {
              setProblem(null);
              setText(e.target.value);
            }}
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
