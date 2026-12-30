"use client";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { thisPhone } from "@/lib/client/push";
import { sameTry, type Try } from "@/lib/client/tries";
import { passwordProblem } from "@/lib/password";
import { PasswordInput } from "./PasswordInput";
import { Button, ErrorNote, Field, Modal, composing, useToast } from "./ui";

interface Problem {
  where: "current" | "next" | "save";
  message: string;
}

/** Opened from the account menu, for every role. */
export function ChangePassword({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const form = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** The words of the last try, so the same ones pressed again are known. It holds passwords: only here, and never kept. */
  const tried = useRef<Try | null>(null);

  // What was typed is gone as soon as the dialog closes.
  useEffect(() => {
    if (open) return;
    setCurrent("");
    setNext("");
    setProblem(null);
    tried.current = null;
  }, [open]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!current) return setProblem({ where: "current", message: "Enter your current password." });
    const wrong = passwordProblem(next);
    if (wrong) return setProblem({ where: "next", message: wrong });
    setBusy(true);
    setProblem(null);
    try {
      tried.current = sameTry(tried.current, { current, next });
      await rpc("changePassword", { current, password: next, try: tried.current.id, endpoint: await thisPhone() });
      onClose();
      toast("Password changed.");
    } catch (err) {
      // 403: the current password was wrong. 422: the new one was turned down.
      const status = err instanceof ApiError ? err.status : 0;
      setProblem({ where: status === 403 ? "current" : status === 422 ? "next" : "save", message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }
  const said = (where: Problem["where"]) => (problem?.where === where ? problem.message : null);
  const heard = (where: Problem["where"]) => setProblem((p) => (p?.where === where ? null : p));

  // Outside the header, which keeps everything inside it under the rest of the page.
  return createPortal(
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      // Browsers fill in the current one by themselves, so only the new one was typed for certain.
      losing={busy ? false : asksToLeave({ words: !!next })}
      title="Change password"
      footer={
        <Button type="submit" form={form} variant="primary" busy={busy}>
          Save
        </Button>
      }
    >
      <form
        id={form}
        noValidate
        onSubmit={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && composing(e)) e.preventDefault();
        }}
        className="space-y-4"
      >
        <Field label="Current password" error={said("current")}>
          <PasswordInput
            autoComplete="current-password"
            maxLength={200}
            aria-invalid={said("current") ? true : undefined}
            value={current}
            onChange={(e) => {
              setCurrent(e.target.value);
              heard("current");
            }}
          />
        </Field>
        <Field label="New password" hint="At least 8 characters." error={said("next")}>
          <PasswordInput
            autoComplete="new-password"
            maxLength={200}
            aria-invalid={said("next") ? true : undefined}
            value={next}
            onChange={(e) => {
              setNext(e.target.value);
              heard("next");
            }}
          />
        </Field>
        {said("save") ? <ErrorNote message={said("save")!} /> : null}
      </form>
    </Modal>,
    document.body,
  );
}
