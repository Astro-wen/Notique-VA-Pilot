"use client";
import { Suspense, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, FolderKanban, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dateOnly, dateTime, isPast } from "@/lib/client/format";
import type { Project, ProjectListItem } from "@/lib/types";
import { AddEventDialog } from "@/components/AddEventDialog";
import { Authed, useSession } from "@/components/Session";
import { UserMenu } from "@/components/UserMenu";
import { inSentence } from "@/components/agent/Latest";
import { AgentProject } from "@/components/agent/Project";
import { TaskFormDialog } from "@/components/agent/TaskCard";
import { Coach, userWelcome } from "@/components/Coach";
import { Button, Card, Empty, ErrorNote, Field, Input, Logo, Modal, Select, Spinner, composing, useLoad, useToast } from "@/components/ui";

function NewProject({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (p: Project) => void }) {
  const [name, setName] = useState("");
  const [deal, setDeal] = useState("buyer");
  const [area, setArea] = useState("");
  const [busy, setBusy] = useState(false);
  // Said next to the field it is about, and next to the button when the save itself failed.
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function save() {
    if (busy) return;
    if (!name.trim()) return setMissing(true);
    setBusy(true);
    setFailed(null);
    try {
      const p = await rpc<Project>("createProject", { client_name: name, deal_type: deal, area });
      setName("");
      setArea("");
      onSaved(p);
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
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
      title="New project"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            Create project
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
            }}
            onKeyDown={onEnter}
            placeholder="Michael and Jenny Chen"
            maxLength={80}
            aria-invalid={missing ? true : undefined}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Deal type">
            <Select value={deal} onChange={(e) => setDeal(e.target.value)}>
              <option value="buyer">Buyer</option>
              <option value="seller">Seller</option>
              <option value="other">Other</option>
            </Select>
          </Field>
          <Field label="Area">
            <Input value={area} onChange={(e) => setArea(e.target.value)} onKeyDown={onEnter} placeholder="Irvine" />
          </Field>
        </div>
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

/** "4 days ago", the way it is said. */
function agoWords(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (mins < 1) return "just now";
  if (mins < 60) return some(mins, "minute");
  if (mins < 60 * 24) return some(Math.floor(mins / 60), "hour");
  const days = Math.floor(mins / (60 * 24));
  return days === 1 ? "yesterday" : days < 30 ? some(days, "day") : dateOnly(iso);
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Requests shown before "Show all". */
const WITH_SHOWN = 3;

const row = "btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page";

function AgentApp() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { me } = useSession();
  const projectId = params.get("project");
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectListItem[]>("listProjects"), [], { refreshMs: 30000 });
  // Coming back to the list (Back, or All Projects) shows today's counts, not the ones from before.
  useEffect(() => {
    if (!projectId) reload(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  const [create, setCreate] = useState(false);
  const [add, setAdd] = useState(false);
  const [task, setTask] = useState(false);
  const [allWith, setAllWith] = useState(false);

  const tz = me?.profile.timezone;
  const va = me?.assistant?.split(" ")[0] ?? null;
  const who = va ?? "Your assistant";
  const whom = va ?? "your assistant";
  // The assistant's question comes first, then what only the user can settle, then finished work, then ideas.
  const urgency = (p: ProjectListItem) => (p.needs_answer ? 0 : p.to_confirm ? 1 : p.to_review ? 2 : 3);
  const waiting = (data ?? []).filter((p) => p.to_confirm || p.needs_answer || p.to_review || p.suggested).sort((a, b) => urgency(a) - urgency(b));
  const withVa = (data ?? []).flatMap((p) => (p.with_assistant ?? []).map((t) => ({ ...t, project_id: p.id, client: p.client_name }))).sort((a, b) => (a.eta ?? "9999").localeCompare(b.eta ?? "9999"));
  const withShown = allWith || withVa.length <= WITH_SHOWN + 1 ? withVa : withVa.slice(0, WITH_SHOWN);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-white px-4">
        <Link href="/agent" aria-label="All projects">
          <Logo />
        </Link>
        <div className="flex items-center gap-3">
          <Link href="/how" className="text-[13px] font-medium text-ink-2 hover:text-ink">
            How it works
          </Link>
          <UserMenu />
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-5 pb-16">
        {projectId ? (
          <AgentProject
            projectId={projectId}
            openRequest={params.get("request")}
            onBack={() => {
              router.push("/agent");
              reload(true);
            }}
          />
        ) : (
          <>
            {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
            {loading && !data ? <Spinner /> : null}
            {data && data.length === 0 ? (
              <Card>
                <Empty
                  icon={<FolderKanban className="h-5 w-5" />}
                  title="Start with your first client"
                  body={va ? "Add a recording, a transcript or a text thread." : "Add a recording, a transcript or a text thread. An assistant will be assigned to you shortly."}
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button data-tour="add-conversation" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>
                        Add conversation
                      </Button>
                      <Button onClick={() => setCreate(true)}>New project</Button>
                    </div>
                  }
                />
              </Card>
            ) : null}
            {data && data.length ? (
              <>
                {/* The page is about one thing: what waits on the user, and for which client. */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <h1 className="text-xl font-semibold">{waiting.length ? "Waiting on you" : "Nothing is waiting on you"}</h1>
                  <Button data-tour="add-conversation" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdd(true)}>
                    Add conversation
                  </Button>
                </div>
                {waiting.length ? (
                  <Card className="mt-3 overflow-hidden" data-tour="home-waiting">
                    <ul className="divide-y divide-line">
                      {waiting.map((p) => (
                        <li key={p.id}>
                          <button className={row} onClick={() => router.push(`/agent?project=${p.id}`)}>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px] font-semibold">{p.client_name}</span>
                              {/* The question is what the assistant is held up by, so it reads a step stronger than the rest. */}
                              {p.needs_answer ? <span className="mt-0.5 block text-sm font-medium tabular-nums">{`${who} has ${p.needs_answer === 1 ? "a question" : `${p.needs_answer} questions`}`}</span> : null}
                              {[
                                p.to_confirm ? `${count(p.to_confirm, "item", "items")} to confirm` : "",
                                p.to_review ? `${count(p.to_review, "finished request", "finished requests")} to review` : "",
                                p.suggested ? count(p.suggested, "suggested follow-up", "suggested follow-ups") : "",
                              ]
                                .filter(Boolean)
                                .map((line) => (
                                  <span key={line} className="mt-0.5 block text-sm tabular-nums text-ink-2">
                                    {line}
                                  </span>
                                ))}
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                ) : null}

                {/* Everything the assistant has, across clients, soonest first. */}
                <section className="mt-7" data-tour="home-with">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-[15px] font-semibold">With {whom}</h2>
                    <Button data-tour="new-task" size="sm" onClick={() => setTask(true)}>
                      Submit a request
                    </Button>
                  </div>
                  {!va ? <p className="mt-1 text-[13px] text-ink-2">An assistant will be assigned to you shortly.</p> : null}
                  {withVa.length ? (
                    <Card className="mt-2 overflow-hidden">
                      <ul className="divide-y divide-line">
                        {withShown.map((t) => (
                          <li key={t.id}>
                            <button className={row} onClick={() => router.push(`/agent?project=${t.project_id}&request=${t.id}`)}>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium">{t.title}</span>
                                <span className="mt-0.5 block text-[13px] tabular-nums text-ink-2">
                                  {t.client}
                                  {", "}
                                  {t.eta ? (
                                    isPast(t.eta) ? (
                                      <span className="text-warn">was expected {inSentence(dateTime(t.eta, tz))}</span>
                                    ) : (
                                      `expected ${inSentence(dateTime(t.eta, tz))}`
                                    )
                                  ) : (
                                    "not started yet"
                                  )}
                                </span>
                              </span>
                              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                      {withShown.length < withVa.length ? (
                        <div className="border-t border-line px-4 py-1.5">
                          <Button variant="link" size="sm" onClick={() => setAllWith(true)}>
                            Show all {withVa.length}
                          </Button>
                        </div>
                      ) : null}
                    </Card>
                  ) : va ? (
                    <p className="mt-1 text-[13px] text-ink-3">Nothing right now.</p>
                  ) : null}
                </section>

                <section className="mt-7">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-[15px] font-semibold">All Projects</h2>
                    <Button size="sm" onClick={() => setCreate(true)}>
                      New project
                    </Button>
                  </div>
                  <Card className="mt-2 overflow-hidden" data-tour="project-list">
                    <ul className="divide-y divide-line">
                      {data.map((p) => (
                        <li key={p.id}>
                          <button className={row} onClick={() => router.push(`/agent?project=${p.id}`)}>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{p.client_name}</span>
                              <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">{p.last_activity ? `Last conversation ${agoWords(p.last_activity)}` : "No conversations yet"}</span>
                              {p.failed_events ? <span className="mt-0.5 block text-[13px] text-bad">Could not read {p.failed_events === 1 ? "an upload" : `${p.failed_events} uploads`}</span> : null}
                              {p.pending_events ? (
                                isPast(p.verify_due) ? (
                                  <span className="mt-0.5 block text-[13px] text-warn">{who} is late checking the notes</span>
                                ) : (
                                  <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">
                                    {who} checks the notes{p.verify_due ? ` by ${inSentence(dateTime(p.verify_due, tz))}` : ""}
                                  </span>
                                )
                              ) : null}
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </section>
              </>
            ) : null}
            <Coach name="agent-home" steps={userWelcome(me)} ready={!!data} primary />
          </>
        )}
      </main>
      <TaskFormDialog
        open={task}
        onClose={() => setTask(false)}
        projectId=""
        projects={data ?? []}
        onSaved={(t) => {
          reload(true);
          toast(`Sent to ${whom}.`);
          router.push(`/agent?project=${t.project_id}&request=${t.id}`);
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
        open={add}
        onClose={() => setAdd(false)}
        projects={data ?? []}
        onProjectCreated={() => reload(true)}
        onFilesAdded={(pid, n) => {
          reload(true);
          toast(n === 1 ? "File added." : `${n} files added.`);
          router.push(`/agent?project=${pid}`);
        }}
        onCreated={(e) => {
          reload(true);
          toast(e.status === "failed" ? `We could not read it: ${e.error}` : "Received. The notes show here in a few minutes.", e.status === "failed" ? { tone: "error" } : undefined);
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
