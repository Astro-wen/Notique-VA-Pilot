"use client";
import { useEffect, useState } from "react";
import { rpc } from "@/lib/client/api";
import type { ProjectListItem } from "@/lib/types";
import { Button, Field, Input, Modal, Select, composing } from "./ui";

export interface MisfiledConversation {
  id: string;
  project_id: string;
  agent_id: string;
}

/** A conversation that was added to the wrong client: move it to the right one, or delete it. Open while there is one. */
export function WrongClientDialog({ event, canDelete, onClose, onMoved, onDeleted }: { event: MisfiledConversation | null; canDelete?: boolean; onClose: () => void; onMoved: (event: MisfiledConversation, client: string) => void; onDeleted?: (event: MisfiledConversation) => void }) {
  const [clients, setClients] = useState<ProjectListItem[] | null>(null);
  const [to, setTo] = useState("");
  const [name, setName] = useState("");
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  // Every opening starts empty. The page behind may load the same conversation anew while it is open.
  const { id, project_id: from, agent_id: agent } = event ?? {};
  useEffect(() => {
    if (!id) return;
    setClients(null);
    setTo("");
    setName("");
    setChecked(false);
    setAsking(false);
    setFailed(null);
    let here = true;
    rpc<ProjectListItem[]>("listProjects", { agent_id: agent }).then(
      (rows) => here && setClients(rows.filter((c) => c.id !== from).sort((a, b) => a.client_name.localeCompare(b.client_name))),
      (err: Error) => here && setFailed(err.message),
    );
    return () => {
      here = false;
    };
  }, [id, from, agent]);

  async function run(call: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await call();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function move() {
    setChecked(true);
    if (!event || !to || (to === "new" && !name.trim())) return;
    void run(async () => {
      const moved = await rpc<{ client_name: string }>("moveEvent", { event_id: event.id, ...(to === "new" ? { client_name: name } : { project_id: to }) });
      onMoved(event, moved.client_name);
    });
  }
  function remove() {
    if (!event) return;
    void run(async () => {
      await rpc("deleteEvent", { event_id: event.id });
      onDeleted?.(event);
    });
  }

  return (
    <Modal
      open={!!event}
      onClose={busy ? () => {} : onClose}
      title={asking ? "Delete this conversation?" : "Wrong client"}
      footer={
        asking ? (
          <>
            <Button
              disabled={busy}
              onClick={() => {
                setFailed(null);
                setAsking(false);
              }}
            >
              Keep it
            </Button>
            <Button variant="danger" busy={busy} onClick={remove}>
              Delete
            </Button>
          </>
        ) : (
          <>
            {canDelete ? (
              <Button
                variant="danger"
                className="mr-auto"
                disabled={busy}
                onClick={() => {
                  setFailed(null);
                  setAsking(true);
                }}
              >
                Delete
              </Button>
            ) : null}
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" busy={busy} onClick={move}>
              Move
            </Button>
          </>
        )
      }
    >
      {asking ? (
        <p className="text-sm text-ink-2">This cannot be undone.</p>
      ) : (
        <div className="space-y-4">
          <Field label="Move to" error={checked && !to ? "Choose the client." : null}>
            <Select value={to} onChange={(e) => {
                setChecked(false);
                setTo(e.target.value);
              }}>
              <option value="" disabled>
                Choose a client
              </option>
              {clients?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.client_name}
                </option>
              ))}
              <option value="new">New client</option>
            </Select>
          </Field>
          {to === "new" ? (
            <Field label="Client name" error={checked && !name.trim() ? "Enter the client name." : null}>
              <Input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !composing(e) && move()} />
            </Field>
          ) : null}
        </div>
      )}
      {failed ? (
        <p role="alert" className="mt-3 text-[13px] text-bad">
          {failed}
        </p>
      ) : null}
    </Modal>
  );
}
