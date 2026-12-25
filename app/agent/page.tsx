"use client";
import { Suspense, useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { agoWords, byWhen, changedSinceWords, dueOrder, expected, isPast } from "@/lib/client/format";
import { backBeforeDay } from "@/lib/client/back";
import type { Project, ProjectListItem, TaskDetail } from "@/lib/types";
import { AddEventDialog } from "@/components/AddEventDialog";
import { Authed, useSession } from "@/components/Session";
import { useAnswered } from "@/components/InPlace";
import { UserMenu } from "@/components/UserMenu";
import { AgentProject } from "@/components/agent/Project";
import { StillNeeded, type Doubt } from "@/components/agent/StillNeeded";
import { BeforeBack } from "@/components/agent/BeforeBack";
import { TaskFormDialog, clientFirst } from "@/components/agent/TaskCard";
import { ZoneCard, zoneToAsk } from "@/components/agent/ZoneCard";
import { Coach, userWelcome } from "@/components/Coach";
import { Button, Card, ErrorNote, Field, Fold, Input, Logo, Modal, SectionTitle, Select, Spinner, composing, cx, useLoad, useToast } from "@/components/ui";

function NewProject({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (p: Project) => void }) {
  const [name, setName] = useState("");
  const [deal, setDeal] = useState("");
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
      const p = await rpc<Project>("createProject", { client_name: name, deal_type: deal || "other", area });
      setName("");
      setDeal("");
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
            }}
            onKeyDown={onEnter}
            placeholder="Michael and Jenny Chen"
            maxLength={80}
            aria-invalid={missing ? true : undefined}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Buyer or seller">
            <Select value={deal} onChange={(e) => setDeal(e.target.value)}>
              <option value="">Choose</option>
              <option value="buyer">Buyer</option>
              <option value="seller">Seller</option>
              <option value="both">Both</option>
              <option value="neither">Other</option>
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

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Requests shown before "Show all". */
const WITH_SHOWN = 3;

type HomeRow = NonNullable<ProjectListItem["with_assistant"]>[number];

/**
 * How the shown requests came to be, where a row has to say "you promised" or "you asked" and its day does not tell.
 * The list does not carry it, so each of these few is read once.
 */
function useOrigins(rows: HomeRow[]): (row: HomeRow) => HomeRow & { requested_via?: string | null } {
  const [origins, setOrigins] = useState<Record<string, string | null>>({});
  const asked = useRef(new Set<string>());
  const unknown = rows.filter((t) => t.changed_count && !t.promised && !t.is_request).map((t) => t.id).join(",");
  useEffect(() => {
    for (const id of unknown ? unknown.split(",") : []) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      rpc<TaskDetail>("getTask", { task_id: id }).then(
        ({ task }) => setOrigins((all) => ({ ...all, [id]: task.requested_via })),
        () => asked.current.delete(id),
      );
    }
  }, [unknown]);
  return (t) => ({ ...t, requested_via: origins[t.id] });
}

const row = "btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page";

function AgentApp() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { me } = useSession();
  const projectId = params.get("project");
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectListItem[]>("listProjects"), [], { refreshMs: 30000 });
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
  const va = me?.assistant?.split(" ")[0] ?? null;
  const who = va ?? "Your assistant";
  const whom = va ?? "your assistant";
  // The assistant's question comes first, then what only the user can settle, then finished work, then ideas.
  const urgency = (p: ProjectListItem) => (p.needs_answer ? 0 : p.to_confirm ? 1 : p.to_review ? 2 : 3);
  const waiting = (data ?? []).filter((p) => p.to_confirm || p.needs_answer || p.to_review || p.suggested).sort((a, b) => urgency(a) - urgency(b));
  const place = (id: string) => (sent.includes(id) ? sent.indexOf(id) : sent.length);
  const requests = (data ?? []).flatMap((p) => (p.with_assistant ?? []).map((t) => ({ ...t, project_id: p.id, client: p.client_name }))).sort((a, b) => place(a.id) - place(b.id) || dueOrder(a, tz).localeCompare(dueOrder(b, tz)));
  // One that may be off is a question to her, so it is asked above and joins the others once she keeps it.
  const doubts = useAnswered<Doubt>(requests.filter((t) => t.maybe_dropped).map(({ id, title, maybe_dropped, client, project_id }) => ({ id, title, after: maybe_dropped, client, project_id })));
  const asked = new Set(doubts.open.map((d) => d.id));
  const withVa = requests.filter((t) => !asked.has(t.id));
  // Work whose day comes before the assistant is back. One she is still asked about above waits for that answer.
  const early = withVa.flatMap((t) => {
    const line = va && backBeforeDay(t, va, clientFirst(t.client), tz);
    return line ? [{ id: t.id, project_id: t.project_id, client: t.client, title: t.title, line }] : [];
  });
  const withShown = allWith || withVa.length <= WITH_SHOWN + 1 ? withVa : withVa.slice(0, WITH_SHOWN);
  const withOrigin = useOrigins(projectId ? [] : withShown);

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
            suggestions={params.get("show") === "suggestions"}
            onBack={() => {
              router.push("/agent");
              reload(true);
            }}
            onRequestClosed={() => router.replace(`/agent?project=${projectId}`, { scroll: false })}
          />
        ) : (
          <>
            {error && !data ? <ErrorNote message={error} onRetry={() => reload()} /> : null}
            {loading && !data ? <Spinner /> : null}
            {data ? (
              <>
                <ZoneCard />
                {/* The one thing the user comes to do is at the top. Below it the heading is followed by what waits. */}
                {data.length === 0 ? <h1 className="mb-3 text-xl font-semibold">{va ? `Tell ${va} about a client` : "Start with your first client"}</h1> : null}
                <Button data-tour="add-conversation" variant="primary" size="lg" className="w-full sm:w-auto" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>
                  Add conversation
                </Button>
                {data.length ? <h1 className="mt-5 text-xl font-semibold">{waiting.length || early.length || doubts.open.length ? "Waiting on you" : "Nothing is waiting on you"}</h1> : null}
              </>
            ) : null}
            {data && data.length ? (
              <>
                <Fold as="div" open={!!waiting.length || !!early.length || doubts.live} onGone={doubts.sweep}>
                  <Card className="mt-3 overflow-hidden" data-tour="home-waiting">
                    <ul className="divide-y divide-line">
                      <BeforeBack rows={early} onOpen={(r) => router.push(`/agent?project=${r.project_id}&request=${r.id}`)} />
                      {waiting.map((p) => {
                        const ideas = p.suggested ? count(p.suggested, "suggested follow-up", "suggested follow-ups") : "";
                        const others = [p.to_confirm ? `${count(p.to_confirm, "note", "notes")} to confirm` : "", p.to_review ? `${count(p.to_review, "finished request", "finished requests")} to review` : ""].filter(Boolean);
                        const toClient = () => router.push(`/agent?project=${p.id}`);
                        // What stands in another place has a tap of its own: the request that asks, the client page, the suggestions.
                        const taps: { lines: string[]; go: () => void }[] = [];
                        if (p.needs_answer) taps.push({ lines: [], go: () => (p.question ? router.push(`/agent?project=${p.id}&request=${p.question.task_id}`) : toClient()) });
                        if (others.length) taps.push({ lines: others, go: toClient });
                        if (ideas) taps.push({ lines: [ideas], go: () => router.push(`/agent?project=${p.id}&show=suggestions`) });
                        return (
                        <li key={p.id}>
                          {taps.map((tap, i) => (
                            <button key={i} className={cx(row, i > 0 && "min-h-11 !pt-1.5", i < taps.length - 1 && "!pb-1.5")} onClick={tap.go}>
                              <span className="min-w-0 flex-1">
                                {i === 0 ? <span className="block truncate text-[15px] font-semibold">{p.client_name}</span> : null}
                                {/* The question is what the assistant is held up by, so it reads a step stronger than the rest. */}
                                {i === 0 && p.needs_answer ? (
                                  <>
                                    <span className="mt-0.5 block text-sm font-medium tabular-nums">{`${who} has ${p.needs_answer === 1 ? "a question" : `${p.needs_answer} questions`}`}</span>
                                    {p.question ? <span className="mt-0.5 block text-sm text-ink-2 [overflow-wrap:anywhere]">{p.question.text}</span> : null}
                                  </>
                                ) : null}
                                {tap.lines.map((line, n) => (
                                  <span key={line} className={cx("block text-sm tabular-nums text-ink-2", (i === 0 || n > 0) && "mt-0.5")}>
                                    {line}
                                  </span>
                                ))}
                              </span>
                              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                            </button>
                          ))}
                        </li>
                        );
                      })}
                      <StillNeeded answered={doubts} vaName={whom} className="px-4" onOpen={(d) => router.push(`/agent?project=${d.project_id}&request=${d.id}`)} onChanged={() => reload(true)} />
                    </ul>
                  </Card>
                </Fold>

                {/* Everything the assistant has, across clients, soonest first. */}
                <section className="mt-7" data-tour="home-with">
                  <SectionTitle
                    count={withVa.length}
                    right={
                      <Button data-tour="new-task" size="sm" onClick={() => setTask(true)}>
                        New request
                      </Button>
                    }
                  >
                    With {whom}
                  </SectionTitle>
                  {!va ? <p className="mt-1 text-[13px] text-ink-2">You do not have an assistant yet.</p> : null}
                  {withVa.length ? (
                    <Card className="mt-2 overflow-hidden">
                      <ul className="divide-y divide-line">
                        {withShown.map((t) => {
                          const when = expected(t, tz);
                          const changed = t.changed_count ? changedSinceWords(withOrigin(t)) : null;
                          return (
                          <Fold as="li" key={t.id} open enter={sent.includes(t.id)}>
                            <button className={row} onClick={() => router.push(`/agent?project=${t.project_id}&request=${t.id}`)}>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium">{t.title}</span>
                                <span className="mt-0.5 block text-[13px] tabular-nums text-ink-2">
                                  {t.client}
                                  {", "}
                                  {when ? (
                                    <span className={cx("inline-block", when.late && "text-warn")}>{when.text[0].toLowerCase() + when.text.slice(1)}</span>
                                  ) : t.status === "in_progress" ? (
                                    "in progress"
                                  ) : (
                                    "not started yet"
                                  )}
                                </span>
                                {changed ? <span className="mt-0.5 block text-[13px] text-ink-2">{changed}</span> : null}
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
                  ) : va ? (
                    <p className="mt-1 text-[13px] text-ink-3">Nothing right now.</p>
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
                  <Card className="mt-2 overflow-hidden" data-tour="project-list">
                    <ul className="divide-y divide-line">
                      {data.map((p) => (
                        <li key={p.id}>
                          <button className={row} onClick={() => router.push(`/agent?project=${p.id}`)}>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{p.client_name}</span>
                              <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">{p.last_activity ? `Last conversation ${agoWords(p.last_activity, tz)}` : "No conversations yet"}</span>
                              {p.failed_events ? <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">Could not read {p.failed_events === 1 ? "a file" : `${p.failed_events} files`}</span> : null}
                              {p.pending_events ? (
                                isPast(p.verify_due) ? (
                                  <span className="mt-0.5 block text-[13px] text-warn">{who} is late checking the notes</span>
                                ) : (
                                  <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">
                                    {who} will check the notes by {byWhen(p.verify_due, tz)}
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
            <Coach name="agent-home" steps={userWelcome(me)} ready={!!data && !zoneToAsk(me)} primary />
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
          toast(`Sent to ${whom}.`);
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
