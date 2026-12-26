"use client";
import { Suspense, useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dueOrder, expected } from "@/lib/client/format";
import { firstName, sentTo } from "@/lib/client/who";
import { notStarted, withBack } from "@/lib/client/back";
import { OWN_CARD, clientsOnly, currentClients } from "@/lib/ownCard";
import type { Project, ProjectListItem, Task } from "@/lib/types";
import { AddEventDialog } from "@/components/AddEventDialog";
import { RowTitle } from "@/components/Amounts";
import { Authed, useSession } from "@/components/Session";
import { useAnswered } from "@/components/InPlace";
import { UserMenu } from "@/components/UserMenu";
import { NameTaken, takenBy, type Taken } from "@/components/NameTaken";
import { Clients } from "@/components/agent/Clients";
import { ComingUp } from "@/components/agent/ComingUp";
import { Finished } from "@/components/agent/Finished";
import { NewAssistantCard } from "@/components/agent/NewAssistant";
import { AgentProject } from "@/components/agent/Project";
import { NoticesCard } from "@/components/agent/Notices";
import { StillNeeded, type Doubt } from "@/components/agent/StillNeeded";
import { Waiting, waitingClients } from "@/components/agent/Waiting";
import { TaskFormDialog } from "@/components/agent/TaskCard";
import { ZoneCard, zoneToAsk } from "@/components/agent/ZoneCard";
import { Coach, userWelcome } from "@/components/Coach";
import { Button, Card, ErrorNote, Field, Fold, Input, Logo, Modal, SectionTitle, Spinner, composing, cx, useLoad, useToast } from "@/components/ui";

function NewProject({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (p: Pick<Project, "id">) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // Said next to the field it is about, and next to the button when the save itself failed.
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  function done(p: Pick<Project, "id">) {
    setName("");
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
      title="New client"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            Add client
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Client name" error={missing ? "Enter the client name." : null}>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setMissing(false);
              setTaken(null);
            }}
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

/** Requests shown before "Show all". */
const WITH_SHOWN = 3;

const row = "btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page";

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
    if (address && address === deleted) router.replace("/agent");
  }, [address, deleted, router]);
  const { data: listed, error, loading, reload } = useLoad(() => rpc<ProjectListItem[]>("listProjects"), [], { refreshMs: 30000 });
  // The list from before the client was deleted still holds it.
  const data = listed?.filter((p) => p.id !== deleted) ?? null;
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
  const [task, setTask] = useState(false);
  const [allWith, setAllWith] = useState(false);

  const tz = me?.profile.timezone;
  const va = firstName(me?.assistant);
  const clients = clientsOnly(data ?? []);
  const own = data?.find((p) => p.is_own);
  const waiting = waitingClients(data ?? []);
  const place = (id: string) => (sent.includes(id) ? sent.indexOf(id) : sent.length);
  const requests = (data ?? []).flatMap((p) => (p.with_assistant ?? []).map((t) => ({ ...t, project_id: p.id, client: p.is_own ? "" : p.client_name }))).sort((a, b) => place(a.id) - place(b.id) || dueOrder(a, tz).localeCompare(dueOrder(b, tz)));
  // What she has not opened yet stands above, and joins the others once she did.
  const news = new Set(waiting.flatMap((p) => (p.waiting ?? []).map((r) => r.id)));
  // One that may be off is a question to her, so it is asked above and joins the others once she keeps it.
  const doubts = useAnswered<Doubt>(requests.filter((t) => t.maybe_dropped).map(({ id, title, status, maybe_dropped, client, project_id }) => ({ id, title, status, after: maybe_dropped, client, project_id })));
  const asked = new Set(doubts.open.map((d) => d.id));
  const withVa = requests.filter((t) => !asked.has(t.id) && !news.has(t.id));
  const withShown = allWith || withVa.length <= WITH_SHOWN + 1 ? withVa : withVa.slice(0, WITH_SHOWN);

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
              router.push("/agent");
              reload(true);
            }}
            onDeleted={() => setDeleted(projectId)}
            onRequestClosed={() => router.replace(`/agent?project=${projectId}`, { scroll: false })}
          />
        ) : (
          <>
            {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
            {loading && !data ? <Spinner /> : null}
            {data ? (
              <>
                <NewAssistantCard />
                <ZoneCard />
                {/* The one thing the user comes to do is at the top. Below it the heading is followed by what waits. */}
                {data.length === 0 ? <h1 className="mb-3 text-xl font-semibold">{va ? `Tell ${va} about a client` : "Start with your first client"}</h1> : null}
                <div className="flex flex-wrap gap-2">
                  <Button data-tour="add-conversation" variant="primary" size="lg" className="grow sm:grow-0" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>
                    Add conversation
                  </Button>
                  {data.length === 0 ? (
                    <Button size="lg" onClick={() => setTask(true)}>
                      New request
                    </Button>
                  ) : null}
                </div>
                {data.length ? <h1 className="mt-5 text-xl font-semibold">{waiting.length || doubts.open.length ? "Waiting on you" : "Nothing is waiting on you"}</h1> : null}
              </>
            ) : null}
            {data && data.length ? (
              <>
                <Fold as="div" open={!!waiting.length || doubts.live} onGone={doubts.sweep}>
                  <Card className="mt-3 overflow-hidden" data-tour="home-waiting">
                    <ul className="divide-y divide-line">
                      {waiting.map((p) => (
                        <Waiting key={p.id} project={p} vaName={va} tz={tz} onRequest={(id) => router.push(`/agent?project=${p.id}&request=${id}`)} onNotes={(id) => router.push(`/agent?project=${p.id}&show=${id ?? "notes"}`)} />
                      ))}
                      <StillNeeded answered={doubts} vaName={va} className="px-4" onOpen={(d) => router.push(`/agent?project=${d.project_id}&request=${d.id}`)} onChanged={() => reload(true)} />
                    </ul>
                  </Card>
                </Fold>

                <ComingUp projects={data} tz={tz} onOpen={(project, note) => router.push(`/agent?project=${project}&show=${note}`)} />

                <NoticesCard />

                {/* Everything the assistant has, across clients, soonest first. */}
                <section className="mt-7" data-tour="home-with">
                  <SectionTitle
                    right={
                      <Button size="sm" onClick={() => setTask(true)}>
                        New request
                      </Button>
                    }
                  >
                    {va ? `With ${va}` : "Your requests"}
                  </SectionTitle>
                  {!va ? <p className="mt-1 text-[13px] text-ink-2 pointer-coarse:text-sm">You do not have an assistant yet.</p> : null}
                  {withVa.length ? (
                    <Card className="mt-2 overflow-hidden">
                      <ul className="divide-y divide-line">
                        {withShown.map((t) => {
                          const when = expected(t, tz);
                          return (
                          <Fold as="li" key={t.id} open enter={sent.includes(t.id)}>
                            <button className={row} onClick={() => router.push(`/agent?project=${t.project_id}&request=${t.id}`)}>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium pointer-coarse:text-[15px]"><RowTitle title={t.title} parts={t.title_parts} /></span>
                                {/* On the phone the day has a line of its own. */}
                                <span className="mt-0.5 block text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">
                                  {t.client ? (
                                    <span className="block sm:inline">
                                      {t.client}
                                      <span className="hidden sm:inline">, </span>
                                    </span>
                                  ) : null}
                                  <span className={cx("block first-letter:uppercase", t.client && "sm:inline", when?.late && "text-warn")}>{when ? withBack(when.text[0].toLowerCase() + when.text.slice(1), { ...t, eta: t.eta, status: t.status as Task["status"] }, va, tz) : t.status === "in_progress" ? "in progress" : t.seen_by ? notStarted(t) : "not started yet"}</span>
                                </span>
                              </span>
                              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                            </button>
                          </Fold>
                          );
                        })}
                      </ul>
                      {withShown.length < withVa.length ? (
                        <div className="border-t border-line px-4 py-1.5">
                          <Button variant="link" size="sm" onClick={() => setAllWith(true)}>
                            Show all {withVa.length}
                          </Button>
                        </div>
                      ) : null}
                    </Card>
                  ) : null}
                  <Finished projects={data} tz={tz} onOpen={(project, request) => router.push(`/agent?project=${project}&request=${request}`)} />
                  {/* What is finished there has no other way in. */}
                  {own ? (
                    <Button variant="link" size="sm" className="mt-3" onClick={() => router.push(`/agent?project=${own.id}`)}>
                      {OWN_CARD}
                    </Button>
                  ) : null}
                </section>

                <section className="mt-7">
                  <SectionTitle
                    right={
                      <Button size="sm" onClick={() => setCreate(true)}>
                        New client
                      </Button>
                    }
                  >
                    All clients
                  </SectionTitle>
                  <Clients clients={clients} tz={tz} onOpen={(id) => router.push(`/agent?project=${id}`)} />
                </section>
              </>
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
        onClose={() => setAdd(false)}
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
    <Authed roles={["agent"]}>
      <Suspense fallback={<Spinner />}>
        <AgentApp />
      </Suspense>
    </Authed>
  );
}
