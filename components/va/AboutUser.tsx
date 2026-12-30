"use client";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { Mail, Phone } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dayName, phoneText, toLocalInput } from "@/lib/client/format";
import type { AgentSummary, UserNote } from "@/lib/types";
import { userGone } from "@/lib/words";
import { Button, ErrorNote, Modal, Restored, Spinner, Textarea, useLoad, useToast } from "../ui";

// The words typed here, by User, with the version they were typed over. Closed by accident they are there again. newer:
// somebody saved while they were being typed. dropped: Cancel was pressed, so they go once the window has closed.
export type AboutDrafts = Record<string, { body: string; seen: string | null; newer?: UserNote; dropped?: true } | undefined>;

/** What the server last said of each User, for as long as the console is open. */
export type AboutNotes = Record<string, UserNote | undefined>;

type AboutProps = {
  user: AgentSummary;
  words: { drafts: AboutDrafts; setDrafts: Dispatch<SetStateAction<AboutDrafts>>; notes: AboutNotes; setNotes: Dispatch<SetStateAction<AboutNotes>> };
};

/** The link beside the User's name, and the window behind it: how to reach the User, and what the VAs wrote down for each other. */
export function AboutUser(props: AboutProps) {
  // One for each User, so nothing read, open or on its way for one is ever there for another.
  return <About key={props.user.id} {...props} />;
}

function About({ user, words: { drafts, setDrafts, notes, setNotes } }: AboutProps) {
  const first = user.name.split(" ")[0];
  const toast = useToast();
  const { data: read, error, reload } = useLoad(() => rpc<UserNote | null>("userNote", { agent_id: user.id }), [user.id]);
  useEffect(() => {
    if (read) setNotes((all) => ({ ...all, [user.id]: read }));
  }, [read, setNotes, user.id]);
  const data = read ?? notes[user.id];
  const [open, setOpen] = useState(false);
  const draft = drafts[user.id];
  const newer = draft?.newer;
  const setDraft = (next: typeof draft) => setDrafts((all) => ({ ...all, [user.id]: next }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  // Words about a User are put away nowhere in the browser, so they go with the page. Leaving it asks first, also when the window is closed.
  const waits = Object.entries(drafts).some(([id, d]) => d && !d.dropped && d.body !== (notes[id]?.body ?? ""));
  useEffect(() => {
    if (!waits) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waits]);

  function show() {
    if (draft?.dropped) setDraft(undefined);
    setRestored(!!draft && !draft.dropped);
    setFailed(null);
    setOpen(true);
    void reload(true);
  }

  async function save() {
    if (!draft) return setOpen(false);
    setBusy(true);
    setFailed(null);
    try {
      const res = await rpc<{ saved: boolean; note: UserNote }>("saveUserNote", { agent_id: user.id, body: draft.body, seen: draft.seen });
      if (res.saved) {
        await reload(true);
        setDraft(undefined);
        setOpen(false);
        toast("Saved.");
      } else {
        // Once it was read, Save puts the words below in its place.
        setDraft({ ...draft, seen: res.note.updated_at, newer: res.note });
      }
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Not there until the server knows of it, nor on work of a User who was taken away. Once it was read, it is known for this visit.
  if (!read && (error ? userGone(error) : !data)) return null;
  const note = newer ?? data;
  return (
    <>
      <Button variant="link" size="sm" className="shrink-0" onClick={show}>
        About {first}
      </Button>
      {/* Out of the header, which lies under the sections on a phone and would give the window its grey. */}
      {createPortal(
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          losing={false}
          title={`About ${first}`}
          footer={
            note ? (
              <>
                <Button
                  onClick={() => {
                    if (draft) setDraft({ ...draft, dropped: true });
                    setOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button variant="primary" busy={busy} onClick={() => void save()}>
                  Save
                </Button>
              </>
            ) : null
          }
        >
          {note ? (
            <div className="space-y-4">
              {restored && draft && !draft.dropped ? <Restored label="Start over" onClear={() => setDraft(undefined)} /> : null}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {note.phone ? (
                  <a href={`tel:${note.phone}`} className="btn inline-flex items-center gap-1.5 text-accent hover:underline">
                    <Phone className="h-3.5 w-3.5" aria-hidden />
                    {phoneText(note.phone)}
                  </a>
                ) : null}
                <a href={`mailto:${note.email}`} className="btn inline-flex min-w-0 items-center gap-1.5 text-accent hover:underline">
                  <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{note.email}</span>
                </a>
              </div>
              {newer ? (
                <div role="alert" className="rounded-lg bg-warn-soft px-3 py-2.5 text-sm">
                  <p className="font-medium text-warn">{newer.updated_by ?? "Somebody"} changed this. Read it first.</p>
                  <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{newer.body || "The text was removed."}</p>
                </div>
              ) : null}
              <div>
                <Textarea autoFocus rows={7} maxLength={4000} aria-label={`About ${first}`} placeholder={`How ${first} likes things done`} value={draft?.body ?? note.body} onChange={(e) => setDraft({ seen: note.updated_at, ...draft, body: e.target.value })} />
                <p className="mt-1.5 text-[13px] text-ink-3">{first} cannot see this.</p>
                {note.updated_at ? <p className="text-[13px] tabular-nums text-ink-3">{`Last changed ${note.updated_by ? `by ${note.updated_by}, ` : ""}${dayName(toLocalInput(note.updated_at, user.timezone).slice(0, 10))}`}</p> : null}
              </div>
              {failed ? <ErrorNote message={failed} /> : null}
            </div>
          ) : error ? (
            <ErrorNote message={error} onRetry={() => void reload()} />
          ) : (
            <Spinner />
          )}
        </Modal>,
        document.body,
      )}
    </>
  );
}
