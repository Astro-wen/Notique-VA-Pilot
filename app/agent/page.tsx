"use client";
import { Suspense, useState, useEffect, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { rpc } from "@/lib/client/api";
import { firstName, sentTo } from "@/lib/client/who";
import { clientsOnly, currentClients } from "@/lib/ownCard";
import { withMoves, type Move } from "@/lib/client/movedClients";
import type { NotSent } from "@/lib/client/notSent";
import type { Project, ProjectListItem } from "@/lib/types";
import { AddEventDialog } from "@/components/AddEventDialog";
import { Authed, useSession } from "@/components/Session";
import { UserMenu } from "@/components/UserMenu";
import { NameTaken, takenBy, type Taken } from "@/components/NameTaken";
import { Home, useHome } from "@/components/agent/Home";
import { byArrow, useListPlace } from "@/components/wayBack";
import { AgentProject } from "@/components/agent/Project";
import { TaskFormDialog } from "@/components/agent/TaskCard";
import { zoneToAsk } from "@/components/agent/ZoneCard";
import { Coach, userWelcome } from "@/components/Coach";
import { Button, ErrorNote, Field, Input, Logo, Modal, Restored, Spinner, composing, onOwnEntry, useLoad, useToast } from "@/components/ui";

function NewProject({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (p: Pick<Project, "id">) => void }) {
  const { me } = useSession();
  // A name that was typed and not saved waits for this visit, for the person who typed it.
  const place = `notique.newclient.${me?.profile.id ?? ""}`;
  const [name, setName] = useState("");
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  // Said next to the field it is about, and next to the button when the save itself failed.
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  function type(words: string) {
    setName(words);
    setMissing(false);
    setTaken(null);
    try {
      if (words.trim()) window.sessionStorage.setItem(place, words);
      else window.sessionStorage.removeItem(place);
    } catch {
      /* Storage is off. The name still stands in the window for as long as the page does. */
    }
  }
  // Before it is drawn, so the line about the name never comes in late.
  useLayoutEffect(() => {
    if (!open) return;
    let kept = name;
    try {
      kept = window.sessionStorage.getItem(place) ?? name;
    } catch {
      /* Storage is off. */
    }
    setName(kept);
    setRestored(!!kept.trim());
    setMissing(false);
    setFailed(null);
    setTaken(null);
    // Only as it opens. Later the name is what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, place]);
  function done(p: Pick<Project, "id">) {
    type("");
    setTaken(null);
    onSaved(p);
    onClose();
  }
  async function save() {
    if (busy) return;
    if (!name.trim()) return setMissing(true);
    setBusy(true);
    setTaken(null);
    setFailed(null);
    try {
      done(await rpc<Project>("createProject", { client_name: name }));
    } catch (err) {
      const same = takenBy(err);
      if (same) setTaken(same);
      else setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || composing(e)) return;
    e.preventDefault();
    void save();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      losing={false}
      title="New client"
      footer={
        <>
          <Button
            onClick={() => {
              type("");
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={save}>
            Add client
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {restored && name.trim() ? <Restored onClear={() => type("")} /> : null}
        <Field label="Client name" error={missing ? "Enter the client name." : null}>
          <Input
            data-kept
            value={name}
            onChange={(e) => type(e.target.value)}
            onKeyDown={onEnter}
            placeholder="Michael and Jenny Chen"
            maxLength={80}
            aria-invalid={missing ? true : undefined}
          />
        </Field>
        <NameTaken taken={taken} verb="Open" onPick={done} />
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

function AgentApp() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { me } = useSession();
  const address = params.get("project");
  // Back can still reach the address of a client that was deleted. Home stands there then.
  const [deleted, setDeleted] = useState<string | null>(null);
  const projectId = address === deleted ? null : address;
  useEffect(() => {
    // The window that deleted it left its entry on top.
    if (address && address === deleted) onOwnEntry(() => router.replace("/agent"));
  }, [address, deleted, router]);
  // Clients moved to past clients or back on this visit, and which of those moves the server has.
  const [moves, setMoves] = useState<Move[]>([]);
  const saved = useRef<number[]>([]);
  const { data: listed, error, loading, reload } = useLoad(
    async () => {
      const known = [...saved.current];
      return { rows: await rpc<ProjectListItem[]>("listProjects"), known };
    },
    [],
    { refreshMs: 30000 },
  );
  const moveCount = useRef(0);
  /** Shows the move on the list at once. The answer says how it went. */
  const showMove = (id: string, past: boolean) => {
    const key = ++moveCount.current;
    setMoves((all) => [...all, { id, past, key }]);
    return (went: boolean) => {
      if (went) saved.current.push(key);
      else setMoves((all) => all.filter((m) => m.key !== key));
    };
  };
  // The list from before the client was deleted still holds it.
  const data = listed ? withMoves(listed.rows, listed.known, moves, new Date().toISOString()).filter((p) => p.id !== deleted) : null;
  // Requests sent from here on this visit, newest first. They stand at the top, so it is clear where they went.
  const [sent, setSent] = useState<string[]>([]);
  // Coming back to the list (Back, or All projects) shows today's counts, not the ones from before.
  // On arrival the list is already on its way.
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current) {
      arrived.current = true;
      return;
    }
    if (!projectId) reload(true);
    else setSent([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  const [create, setCreate] = useState(false);
  const [add, setAdd] = useState(false);
  // What did not arrive, while it is added again.
  const [again, setAgain] = useState<NotSent | null>(null);
  const [task, setTask] = useState(false);

  const tz = me?.profile.timezone;
  const va = firstName(me?.assistant);
  const clients = clientsOnly(data ?? []);
  const home = useHome(data, tz, sent);
  useListPlace("home", !projectId && !!data);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-white px-4">
        <Link href="/agent" aria-label="All clients" className="btn">
          <Logo />
        </Link>
        <UserMenu />
      </header>
      <main className="mx-auto max-w-2xl px-4 py-5 pb-16">
        {projectId ? (
          <AgentProject
            key={projectId}
            projectId={projectId}
            openRequest={params.get("request")}
            show={params.get("show")}
            onBack={() => {
              byArrow();
              router.push("/agent", { scroll: false });
              reload(true);
            }}
            onMove={(past) => showMove(projectId, past)}
            onDeleted={() => setDeleted(projectId)}
            onRequestClosed={() => router.replace(`/agent?project=${projectId}`, { scroll: false })}
          />
        ) : (
          <>
            {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
            {loading && !data && !error ? <Spinner /> : null}
            {data ? (
              <Home
                projects={data}
                home={home}
                va={va}
                user={firstName(me?.profile.name) ?? undefined}
                tz={tz}
                sent={sent}
                acts={{
                  addConversation: (lost) => {
                    setAgain(lost ?? null);
                    setAdd(true);
                  },
                  newRequest: () => setTask(true),
                  newClient: () => setCreate(true),
                }}
                onOpen={(id, at) => router.push(`/agent?${new URLSearchParams({ project: id, ...at })}`)}
                onChanged={() => reload(true)}
              />
            ) : null}
            <Coach name="agent-home" steps={userWelcome(me)} ready={!!data && !zoneToAsk(me) && !me?.new_assistant} primary />
          </>
        )}
      </main>
      <TaskFormDialog
        open={task}
        onClose={() => setTask(false)}
        projectId=""
        projects={data ?? []}
        onUnsure={() => reload(true)}
        onSaved={(t) => {
          setSent((ids) => [t.id, ...ids]);
          reload(true);
          toast(sentTo(va));
        }}
      />
      <NewProject
        open={create}
        onClose={() => setCreate(false)}
        onSaved={(p) => {
          reload(true);
          router.push(`/agent?project=${p.id}`);
        }}
      />
      <AddEventDialog
        heading="Add conversation"
        onSeveral={() => reload(true)}
        open={add}
        onClose={() => {
          setAdd(false);
          setAgain(null);
        }}
        again={again}
        projects={currentClients(clients)}
        onProjectCreated={() => reload(true)}
        onFilesAdded={(pid) => {
          reload(true);
          router.push(`/agent?project=${pid}`);
        }}
        onCreated={(e) => {
          reload(true);
          router.push(`/agent?project=${e.project_id}`);
        }}
      />
    </div>
  );
}

export default function AgentPage() {
  return (
    <div data-user-screen className="contents">
      <Authed roles={["agent"]}>
        <Suspense fallback={<Spinner />}>
          <AgentApp />
        </Suspense>
      </Authed>
    </div>
  );
}
