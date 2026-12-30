"use client";
import { useEffect, useState } from "react";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { currentClients } from "@/lib/ownCard";
import type { ProjectListItem } from "@/lib/types";
import { NameTaken, takenBy, type Taken } from "./NameTaken";
import { Button, Field, Input, Modal, Select, composing } from "./ui";

interface MisfiledConversation {
  id: string;
  project_id: string;
  agent_id: string;
  status?: string;
  /** Of a recording. */
  duration_sec?: number | null;
}

/**
 * A conversation that was added to the wrong client: move it to the right one, or delete it. Open while there is one.
 * With `deleting` it only asks whether to delete it. Where that cannot be, it says why and offers nothing.
 */
export function WrongClientDialog({ event, canDelete, deleting = false, unread, checker, onClose, onMoved, onDeleted }: { event: MisfiledConversation | null; canDelete?: boolean; deleting?: boolean; /** The name of a file that could not be read. It is no conversation to anybody and has no notes, so it is only removed. */ unread?: string; /** For the User: who checks a verified one again after the move. Null where nobody is assigned. */ checker?: string | null; onClose: () => void; onMoved: (event: MisfiledConversation, client: string) => void; onDeleted?: (event: MisfiledConversation) => void }) {
  const [clients, setClients] = useState<Pick<ProjectListItem, "id" | "client_name">[] | null>(null);
  const [to, setTo] = useState("");
  const [name, setName] = useState("");
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  // Why it cannot be deleted, null when it can, undefined while nobody knows yet.
  const [why, setWhy] = useState<string | null | undefined>(undefined);
  // How many requests a VA cancels with it, or are deleted with it for the User.
  const [cancels, setCancels] = useState(0);

  // Every opening starts empty. The page behind may load the same conversation anew while it is open.
  const { id, project_id: from, agent_id: agent } = event ?? {};
  useEffect(() => {
    if (!id) return;
    setClients(null);
    setTo("");
    setName("");
    setChecked(false);
    setAsking(deleting);
    setFailed(null);
    setTaken(null);
    let here = true;
    if (deleting) return;
    rpc<ProjectListItem[]>("listProjects", { agent_id: agent }).then(
      (rows) => here && setClients(currentClients(rows).filter((c) => c.id !== from).sort((a, b) => a.client_name.localeCompare(b.client_name))),
      (err: Error) => here && setFailed(err.message),
    );
    return () => {
      here = false;
    };
  }, [id, from, agent, deleting]);
  useEffect(() => {
    if (!id || !asking) return;
    setWhy(undefined);
    let here = true;
    setCancels(0);
    rpc<{ why: string | null; cancels?: number }>("deleteRefused", { event_id: id }).then(
      (r) => {
        if (!here) return;
        setCancels(r.cancels ?? 0);
        setWhy(r.why);
      },
      (err: Error) => here && setWhy(err.message),
    );
    return () => {
      here = false;
    };
  }, [id, asking]);

  async function run(call: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await call();
    } catch (err) {
      const same = takenBy(err);
      if (same) setTaken(same);
      else setFailed((err as Error).message);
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

  // What goes with it. A file nobody could read takes nothing along, so the title says it all.
  const says = why ?? `${unread ? "" : `${event?.duration_sec ? "The recording" : "The conversation"} and its notes are deleted for good.`}${cancels ? ` ${cancels === 1 ? "1 request that came from it is" : `${cancels} requests that came from it are`} ${checker !== undefined ? "deleted too" : "cancelled"}.` : ""}`.trim();

  return (
    <Modal
      open={!!event}
      onClose={busy ? () => {} : onClose}
      losing={busy ? false : asksToLeave({ words: to === "new" && !!name.trim() })}
      title={asking ? (why ? `This cannot be ${unread ? "removed" : "deleted"}` : unread ? `Remove "${unread}"?` : "Delete this conversation?") : checker !== undefined && canDelete ? "Move or delete" : "Wrong client"}
      footer={
        asking ? (
          <>
            <Button
              disabled={busy}
              onClick={() => {
                setFailed(null);
                if (deleting || why) onClose();
                else setAsking(false);
              }}
            >
              {why ? "Close" : "Keep"}
            </Button>
            {why ? null : (
              <Button variant="danger" busy={busy} disabled={why === undefined} onClick={remove}>
                {unread ? "Remove" : "Delete"}
              </Button>
            )}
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
        says ? <p className="text-read text-ink-2 [overflow-wrap:anywhere]" role="status">{says}</p> : null
      ) : (
        <div className="space-y-4">
          <Field label="Move to" error={checked && !to ? "Choose the client." : null}>
            <Select value={to} onChange={(e) => {
                setChecked(false);
                setTo(e.target.value);
                setTaken(null);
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
            <div>
            <Field label="Client name" error={checked && !name.trim() ? "Enter the client name." : null}>
              <Input autoFocus value={name} maxLength={80} onChange={(e) => {
                setName(e.target.value);
                setTaken(null);
              }} onKeyDown={(e) => e.key === "Enter" && !composing(e) && move()} />
            </Field>
            {/* The client it stands on already is no place to move it to. */}
            <NameTaken
              taken={taken}
              verb="Use"
              onPick={
                taken?.client.id === from
                  ? undefined
                  : (c) => {
                      setClients((list) => (list?.some((x) => x.id === c.id) ? list : [...(list ?? []), c]));
                      setTo(c.id);
                      setTaken(null);
                    }
              }
            />
            </div>
          ) : null}
          {checker !== undefined && event?.status === "submitted" ? <p className="text-read text-ink-2">{checker ? `${checker} checks it again.` : "It is checked again."}</p> : null}
        </div>
      )}
      {failed ? (
        <p role="alert" className="mt-3 text-read-sm text-bad">
          {failed}
        </p>
      ) : null}
    </Modal>
  );
}
