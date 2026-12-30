"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import type { Project } from "@/lib/types";
import { Button, Fold, Modal, cx } from "./ui";

type Client = Pick<Project, "id" | "client_name" | "archived_at">;

/** The quiet button in Edit client. A client nothing hangs on is deleted, any other one moves to past clients. One that is past already moves back from its page. */
export function PastButton({ client, empty, disabled, onPast, onDelete }: { client: Client; empty?: boolean; disabled?: boolean; onPast: () => Promise<unknown>; onDelete: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!empty && client.archived_at) return null;
  return (
    <Button variant="ghost" className={cx("-ml-3 mr-auto !px-3", empty && "!text-bad")} busy={busy} disabled={disabled} onClick={() => (empty ? onDelete() : (setBusy(true), void onPast().finally(() => setBusy(false))))}>
      {empty ? "Delete client" : "Move to past clients"}
    </Button>
  );
}

/** Stands under the name on the page of a past client, with the way back. */
export function PastLine({ client, onChanged, plain, open }: { client: Client; onChanged: () => Promise<unknown>; /** Only says it. */ plain?: boolean; /** For the User: the requests that go on, and the way to them when they are not on the screen already. */ open?: { count: number; /** One of them waits for the User's answer, so nobody works on it. */ waits: boolean; va: string | null; see?: () => void } }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function back() {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await rpc("updateProject", { project_id: client.id, archive: false });
      await onChanged();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Fold open={!!client.archived_at} enter>
      <div className="pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-white px-4 py-2.5">
          <p className="mr-auto text-read font-medium">Past client</p>
          {plain ? null : (
            <Button size="sm" className="pointer-coarse:!h-11" busy={busy} onClick={() => void back()}>
              Move back to your clients
            </Button>
          )}
          {failed ? (
            <p role="alert" className="basis-full text-read-sm text-bad">
              {failed}
            </p>
          ) : null}
          {open?.count ? (
            <div className="flex basis-full items-center justify-between gap-3 text-read text-ink-2">
              <p className="min-w-0 tabular-nums">
                {open.va ? `${open.va} ${open.waits ? "still has" : "keeps working on"} ${open.count} open ${open.count === 1 ? "request" : "requests"} for this client.` : `${open.count} ${open.count === 1 ? "request for this client is" : "requests for this client are"} still open.`}
              </p>
              {open.see ? (
                <Button variant="link" size="sm" className="shrink-0 pointer-coarse:!h-11" onClick={open.see}>
                  See
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </Fold>
  );
}

/** Asks before an empty client is deleted. */
export function DeleteClientDialog({ client, open, onClose, onDeleted }: { client: Client; open: boolean; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const close = () => {
    if (busy) return;
    setFailed(null);
    onClose();
  };
  async function remove() {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await rpc("deleteProject", { project_id: client.id });
      onClose();
      onDeleted();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title={`Delete ${client.client_name}?`}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Keep client
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void remove()}>
            Delete
          </Button>
        </>
      }
    >
      <p className="text-read text-ink-2">This cannot be undone.</p>
      {failed ? (
        <p role="alert" className="mt-3 text-read-sm text-bad">
          {failed}
        </p>
      ) : null}
    </Modal>
  );
}
