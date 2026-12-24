"use client";
import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Eye, FolderKanban, Link2, Pencil, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { FEEDBACK_LABEL, SOURCE_LABEL, ago, dateOnly, dateTime, minutes, taskNo, projectLine } from "@/lib/client/format";
import type { Fact, Project, ProjectDetail, ProjectListItem, ShareLink, Task } from "@/lib/types";
import { AddEventDialog } from "../AddEventDialog";
import { ContactsDialog, ContactsLine } from "../ClientContacts";
import { DealFacts, FactRow, profileNote } from "../DealFacts";
import { AddFile, FileItem } from "../FileList";
import { Badge, Button, Card, Empty, ErrorNote, Field, Fold, IconButton, Input, Modal, Select, Spinner, Tabs, composing, cx, useLoad, useToast } from "../ui";
import type { VaNav } from "./Console";
import { NewTicketDialog, Ticket } from "./Ticket";
import { CopyButton, byDue, heading, inline, rowH, ticketDue } from "./ticketBits";
import { Watches } from "./Watches";

function ProjectDialog({ open, onClose, agentId, project, onSaved }: { open: boolean; onClose: () => void; agentId: string; project?: Project; onSaved: (p: Project) => void }) {
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [deal, setDeal] = useState("buyer");
  const [area, setArea] = useState("");
  const [budget, setBudget] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(project?.client_name ?? "");
    setDeal(project?.deal_type ?? "buyer");
    setArea(project?.area ?? "");
    setBudget(project?.budget ?? "");
    setMissing(false);
    setFailed(null);
    // Not on every background refresh of the project, which would wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);
  async function save() {
    if (!name.trim()) return setMissing(true);
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const args = { client_name: name, deal_type: deal, area, budget };
      const saved = project ? await rpc<Project>("updateProject", { project_id: project.id, ...args }) : await rpc<Project>("createProject", { agent_id: agentId, ...args });
      onSaved(saved);
      onClose();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={project ? "Edit project" : "New project"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={save}>
            {project ? "Save" : "Create project"}
          </Button>
        </>
      }
    >
      <div
        className="space-y-4"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e) && (e.target as HTMLElement).tagName === "INPUT") void save();
        }}
      >
        <Field label="Client name" hint="One project per client or household." error={missing && !name.trim() ? "Enter the client name." : null}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Michael and Jenny Chen" maxLength={80} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Deal type">
            <Select value={deal} onChange={(e) => setDeal(e.target.value)}>
              <option value="buyer">Buyer</option>
              <option value="seller">Seller</option>
              <option value="other">Other</option>
            </Select>
          </Field>
          <Field label="Budget or price">
            <Input value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="$850K to $950K" />
          </Field>
        </div>
        <Field label="Area">
          <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Irvine, Tustin" />
        </Field>
        {failed ? <ErrorNote message={failed} /> : null}
      </div>
    </Modal>
  );
}

export function ProjectList({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectListItem[]>("listProjects", { agent_id: nav.agent.id }), [nav.agent.id]);
  const [create, setCreate] = useState(false);
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  const first = nav.agent.name.split(" ")[0];
  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Projects</h1>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>
          New project
        </Button>
      </div>
      {data && data.length === 0 ? (
        <Card className="mt-5">
          <Empty icon={<FolderKanban className="h-5 w-5" />} title="No projects yet" body={`Create one for each of ${first}'s clients.`} action={<Button onClick={() => setCreate(true)}>New project</Button>} />
        </Card>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(data ?? []).map((p) => {
            const talks = p.event_count + p.pending_events;
            return (
              <button key={p.id} onClick={() => nav.go("project", { id: p.id })} className="btn rounded-xl border border-line bg-white p-4 text-left hover:bg-[#fafafa]">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate text-[15px] font-semibold">{p.client_name}</div>
                  {p.pending_events ? <Badge tone="warn">{p.pending_events} to verify</Badge> : null}
                </div>
                <div className="truncate text-[13px] text-ink-3">{projectLine(p)}</div>
                <div className="mt-3 text-[13px] tabular-nums text-ink-2">
                  {p.open_tasks ? `${p.open_tasks} open ${p.open_tasks === 1 ? "ticket" : "tickets"}` : "No open tickets"}
                  {p.needs_answer ? <span className="text-warn">{`, ${p.needs_answer} waiting on ${first}`}</span> : null}
                </div>
                <div className="mt-0.5 text-xs tabular-nums text-ink-3">{talks ? `${talks} ${talks === 1 ? "conversation" : "conversations"}, last ${ago(p.last_activity).toLowerCase()}` : "No conversations yet"}</div>
              </button>
            );
          })}
        </div>
      )}
      <ProjectDialog open={create} onClose={() => setCreate(false)} agentId={nav.agent.id} onSaved={(p) => nav.go("project", { id: p.id })} />
    </div>
  );
}

function ShareDialog({ open, onClose, projectId, link, userFirst, clientName, tz, onChanged }: { open: boolean; onClose: () => void; projectId: string; link: ShareLink | null; userFirst: string; clientName: string; tz: string; onChanged: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const url = link && typeof window !== "undefined" ? `${window.location.origin}/p?t=${link.token}` : "";
  // The dialog itself shows the result: the link appears, or it is gone.
  async function run(fn: string) {
    setBusy(true);
    setFailed(null);
    try {
      await rpc(fn, { project_id: projectId });
      await onChanged();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Read-only link">
      <p className="text-sm text-ink-2">
        Anyone with this link can read {clientName}&apos;s verified deal profile without signing in. Share it with {userFirst} only.
      </p>
      {link ? (
        <div className="mt-4 space-y-3">
          <div className="flex gap-2">
            <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Share link" />
            <CopyButton size="md" variant="primary" className={cx(rowH, "shrink-0")} label="Copy" text={() => url} />
          </div>
          <div className="flex items-center justify-between gap-3 text-[13px] tabular-nums text-ink-3">
            <span>Works until {inline(dateTime(link.expires_at, tz, true))}</span>
            <Button size="sm" variant="danger" busy={busy} onClick={() => run("revokeShareLink")}>
              Turn off link
            </Button>
          </div>
        </div>
      ) : (
        <Button className="mt-4" variant="primary" busy={busy} onClick={() => run("createShareLink")}>
          Create link
        </Button>
      )}
      {failed ? <ErrorNote className="mt-3" message={failed} /> : null}
    </Modal>
  );
}

/** One ticket in a list. The second line says where it stands: overdue, due today, waiting on the user. */
export function TicketRow({ task, active, onClick, tz, userFirst, showProject, plain }: { task: Task; active?: boolean; onClick: () => void; tz: string; userFirst: string; showProject?: boolean; plain?: boolean }) {
  const due = ticketDue(task, tz, userFirst);
  const tone = due.tone === "bad" ? "font-medium text-bad" : due.tone === "warn" ? "font-medium text-warn" : "text-ink-3";
  // `plain` is for a row under a heading that already says where it stands ("New, no ETA yet").
  return (
    <button onClick={onClick} aria-current={active ? "true" : undefined} className={cx("btn flex w-full items-start gap-2.5 px-3 py-2.5 text-left", active ? "bg-accent-soft" : "hover:bg-[#fafafa]")}>
      <span className="mt-0.5 w-12 shrink-0 font-mono text-xs tabular-nums text-ink-3">{taskNo(task.number)}</span>
      <span className="min-w-0 flex-1">
        <span className={cx("text-sm font-medium", showProject ? "block sm:truncate" : "line-clamp-3")}>{task.title}</span>
        <span className="block truncate text-xs tabular-nums text-ink-3">
          {showProject ? task.project_name : null}
          {plain ? null : (
            <span className={cx(tone, showProject && "sm:hidden")}>
              {showProject ? ", " : ""}
              {due.text}
            </span>
          )}
        </span>
      </span>
      {showProject && !plain ? <span className={cx("mt-0.5 hidden shrink-0 text-[13px] tabular-nums sm:block", tone)}>{due.text}</span> : null}
    </button>
  );
}

/** Ticket rows on one white surface, divided by lines. */
export function TicketList({ children }: { children: React.ReactNode }) {
  return <Card className="divide-y divide-line overflow-hidden">{children}</Card>;
}

export function ProjectView({ nav, projectId, tab, taskId }: { nav: VaNav; projectId: string; tab: string; taskId: string | null }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectDetail>("getProject", { project_id: projectId }), [projectId], { refreshMs: 30000 });
  const [dialog, setDialog] = useState<"edit" | "share" | "add" | "ticket" | "contacts" | null>(null);
  // Delivered and cancelled tickets stay folded until asked for.
  const [shown, setShown] = useState<Record<string, boolean>>({});
  // Rows on their way out: a note that was resolved, a document that was removed.
  const [leaving, setLeaving] = useState<string[]>([]);
  const working = (data?.events ?? []).some((e) => e.status === "processing" || e.status === "extracting");
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      rpc<{ changed: boolean }>("pollProject", { project_id: projectId })
        .then((r) => {
          if (r.changed) {
            reload(true);
            nav.refreshCounts();
          }
        })
        .catch(() => {});
    }, 8000);
    return () => window.clearInterval(id);
  }, [working, projectId, reload, nav.refreshCounts]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const { project } = data;
  const tz = data.agent.timezone;
  const first = data.agent.name.split(" ")[0];
  // Keep where the VA came from (Tickets, Check-in), so the sidebar does not jump to Projects.
  const from = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("from") ?? undefined : undefined;
  const setTab = (key: string, extra?: Record<string, string | undefined>) => nav.go("project", { id: projectId, tab: key, from, ...extra });
  const current = ["tickets", "profile", "documents", "watches", "completed"].includes(tab) ? tab : "tickets";
  const openTasks = data.tasks.filter((t) => ["received", "in_progress", "waiting"].includes(t.status)).sort(byDue(tz, first));
  const delivered = data.tasks.filter((t) => t.status === "delivered");
  const selected = taskId ? data.tasks.find((t) => t.id === taskId) ?? null : null;
  const documents = data.files.filter((f) => f.kind === "project" || f.kind === "attachment");
  const groups: { key: string; label: string; rows: Task[]; folded?: boolean }[] = [
    { key: "open", label: "Open", rows: openTasks },
    { key: "suggested", label: "Suggested", rows: data.tasks.filter((t) => t.status === "suggested") },
    { key: "delivered", label: "Delivered", rows: delivered, folded: true },
    { key: "cancelled", label: "Cancelled", rows: data.tasks.filter((t) => t.status === "cancelled"), folded: true },
  ];

  /** Takes a row out with the fold. The list is read again once it has gone. */
  const leave = (id: string) => setLeaving((ids) => (ids.includes(id) ? ids : [...ids, id]));
  const left = (id: string) => {
    void Promise.resolve(reload(true)).then(() => setLeaving((ids) => ids.filter((x) => x !== id)));
  };

  async function resolve(fact: Fact, folds = false) {
    try {
      await rpc("resolveFact", { fact_id: fact.id });
      if (folds) leave(fact.id);
      else reload(true);
      toast("Marked resolved.", {
        action: {
          label: "Undo",
          run: async () => {
            await rpc("resolveFact", { fact_id: fact.id, undo: true }).catch(() => {});
            reload(true);
          },
        },
      });
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-start gap-3">
        <IconButton label="All projects" onClick={() => nav.go("projects")}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <div className="min-w-0 grow basis-60">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-xl font-semibold">{project.client_name}</h1>
            <IconButton label="Edit project" onClick={() => setDialog("edit")}>
              <Pencil className="h-3.5 w-3.5" />
            </IconButton>
          </div>
          <p className="text-[13px] text-ink-3">{projectLine(data.facts.some((f) => f.section === "budget") ? { ...project, budget: null } : project)}</p>
          <ContactsLine contacts={data.contacts} canEdit onEdit={() => setDialog("contacts")} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Eye className="h-3.5 w-3.5" />} onClick={() => nav.go("preview", { id: projectId })}>
            User view
          </Button>
          <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setDialog("add")}>
            Add conversation
          </Button>
        </div>
      </div>

      <Tabs
        className="mt-4"
        value={current}
        onChange={(key) => setTab(key)}
        tabs={[
          { key: "tickets", label: "Tickets", count: openTasks.length },
          { key: "profile", label: "Deal profile", count: data.needsInput.length },
          { key: "documents", label: "Documents" },
          { key: "watches", label: "Watches", count: (data.watches ?? []).filter((w) => w.status === "active").length },
          { key: "completed", label: "Completed" },
        ]}
      />

      {current === "watches" ? <Watches projectId={projectId} watches={data.watches} tz={tz} userFirst={first} onChanged={() => reload(true)} onOpenTicket={(id) => setTab("tickets", { task: id })} /> : null}

      {current === "tickets" && data.tasks.length === 0 ? (
        <Card className="mt-4">
          <Empty
            title="No tickets yet"
            body={`When ${first} asks for something by text, email or phone, log it here.`}
            action={
              <Button icon={<Plus className="h-4 w-4" />} onClick={() => setDialog("ticket")}>
                Log a request from {first}
              </Button>
            }
          />
        </Card>
      ) : null}
      {current === "tickets" && data.tasks.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className={cx("min-w-0 space-y-4", selected && "hidden lg:block")}>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setDialog("ticket")}>
              Log a request from {first}
            </Button>
            {groups.map((g) => {
              if (g.rows.length === 0) return null;
              const list = (
                <TicketList>
                  {g.rows.map((t) => (
                    <TicketRow key={t.id} task={t} tz={tz} userFirst={first} active={t.id === taskId} onClick={() => setTab("tickets", { task: t.id })} />
                  ))}
                </TicketList>
              );
              const count = <span className="ml-1.5 font-normal tabular-nums text-ink-3">{g.rows.length}</span>;
              if (!g.folded) {
                return (
                  <div key={g.key}>
                    <h3 className={cx(heading, "mb-1.5")}>
                      {g.label}
                      {count}
                    </h3>
                    {list}
                  </div>
                );
              }
              // A folded group opens by itself for the ticket that is on screen.
              const isOpen = shown[g.key] ?? g.rows.some((t) => t.id === taskId);
              return (
                <div key={g.key}>
                  <button className={cx(heading, "flex items-center gap-1 rounded py-0.5 hover:text-accent")} aria-expanded={isOpen} onClick={() => setShown((v) => ({ ...v, [g.key]: !isOpen }))}>
                    <ChevronRight className={cx("h-3.5 w-3.5 text-ink-3", isOpen && "rotate-90")} aria-hidden />
                    <span>
                      {g.label}
                      {count}
                    </span>
                  </button>
                  {isOpen ? <div className="mt-1.5">{list}</div> : null}
                </div>
              );
            })}
          </div>
          <div className={cx("min-w-0", !selected && "hidden lg:block")}>
            {selected ? (
              <Card className="px-4 pt-4">
                <button className="mb-3 text-[13px] text-accent lg:hidden" onClick={() => setTab("tickets")}>
                  Back to all tickets
                </button>
                <Ticket key={selected.id} nav={nav} taskId={selected.id} onChanged={() => reload(true)} />
                <div className="h-4" />
              </Card>
            ) : (
              <Card>
                <Empty title={taskId ? "This ticket no longer exists" : "Select a ticket"} />
              </Card>
            )}
          </div>
        </div>
      ) : null}

      {current === "profile" ? (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="mr-auto text-[13px] tabular-nums text-ink-3">{data.lastVerified ? `Last verified ${inline(dateTime(data.lastVerified.at, tz))} by ${data.lastVerified.by}` : null}</p>
              <CopyButton variant="ghost" label="Copy profile note" disabled={data.facts.length === 0} text={() => profileNote(project.client_name, data.facts, data.lastVerified, tz)} />
              <Button size="sm" variant="ghost" icon={<Link2 className="h-3.5 w-3.5" />} onClick={() => setDialog("share")}>
                Share link
                {data.shareLink ? <Badge tone="ok">On</Badge> : null}
              </Button>
            </div>
            {data.needsInput.length ? (
              <section className="rounded-xl border border-[#edd9a8] bg-warn-soft px-4 pt-3">
                <h3 className={heading}>
                  Waiting for {first} to confirm
                  <span className="ml-1.5 font-normal tabular-nums text-ink-3">{data.needsInput.length}</span>
                </h3>
                <div className="divide-y divide-[#edd9a8]">
                  {data.needsInput.map((f) => (
                    <Fold key={f.id} open={!leaving.includes(f.id)} onGone={() => left(f.id)}>
                      <FactRow
                        fact={f}
                        tz={tz}
                        action={
                          <Button size="sm" onClick={() => resolve(f, true)}>
                            Mark resolved
                          </Button>
                        }
                      />
                    </Fold>
                  ))}
                </div>
              </section>
            ) : null}
            {data.userDeclined?.length ? (
              <section className="rounded-xl border border-line bg-white px-4 pt-3">
                <h3 className={heading}>
                  {first} said these are not true
                  <span className="ml-1.5 font-normal tabular-nums text-ink-3">{data.userDeclined.length}</span>
                </h3>
                <div className="divide-y divide-line">
                  {data.userDeclined.slice(0, 10).map((f) => (
                    <FactRow key={f.id} fact={f} tz={tz} />
                  ))}
                </div>
              </section>
            ) : null}
            {data.facts.length === 0 ? (
              <Card>
                <Empty title="Nothing verified yet" body={data.pendingEvents ? "A conversation is waiting in the queue." : undefined} action={data.pendingEvents ? <Button onClick={() => nav.go("queue")}>Open queue</Button> : <Button onClick={() => setDialog("add")}>Add conversation</Button>} />
              </Card>
            ) : (
              <DealFacts facts={data.facts} tz={tz} onResolve={(f) => resolve(f)} />
            )}
          </div>
          <Card className="self-start">
            <h3 className="border-b border-line px-4 py-3 text-[15px] font-semibold">Conversations</h3>
            {data.events.length === 0 ? <p className="px-4 py-4 text-[13px] text-ink-3">None yet.</p> : null}
            <ul className="divide-y divide-line">
              {data.events.map((e) => (
                <li key={e.id}>
                  <button className="btn flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-[#fafafa]" onClick={() => (["processing", "extracting", "failed"].includes(e.status) ? nav.go("queue") : nav.go("event", { id: e.id }))}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{e.title}</span>
                      <span className="block truncate text-xs tabular-nums text-ink-3">
                        {SOURCE_LABEL[e.source]}, {dateOnly(e.occurred_at, tz)}
                      </span>
                    </span>
                    <Badge tone={e.status === "submitted" ? "ok" : e.status === "failed" ? "bad" : e.status === "escalated" ? "warn" : "accent"}>
                      {e.status === "submitted" ? "Verified" : e.status === "failed" ? "Failed" : e.status === "escalated" ? "Escalated" : e.status === "ready" || e.status === "in_review" ? "To verify" : "Preparing"}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      {current === "documents" ? (
        <Card className="mt-4 p-4">
          <AddFile projectId={projectId} kind="project" allowLink onAdded={() => reload(true)} />
          {documents.length === 0 ? (
            <Empty title="No documents yet" />
          ) : (
            <div className="mt-3 space-y-2">
              {documents.map((f) => (
                <Fold key={f.id} open={!leaving.includes(f.id)} onGone={() => left(f.id)}>
                  <FileItem file={f} canDelete onDeleted={() => leave(f.id)} />
                </Fold>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      {current === "completed" ? (
        <Card className="mt-4 divide-y divide-line">
          {delivered.length === 0 ? <Empty title="Nothing delivered yet" /> : null}
          {delivered.map((t) => (
            <div key={t.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs tabular-nums text-ink-3">{taskNo(t.number)}</span>
                <button className="text-left font-medium hover:text-accent" onClick={() => setTab("tickets", { task: t.id })}>
                  {t.title}
                </button>
                <Badge tone={t.agent_feedback === "used_as_is" ? "ok" : t.agent_feedback === "not_used" ? "bad" : t.agent_feedback ? "accent" : "neutral"}>{t.agent_feedback ? FEEDBACK_LABEL[t.agent_feedback] : "No feedback yet"}</Badge>
              </div>
              <p className="mt-1 text-xs tabular-nums text-ink-3">
                Delivered {inline(dateTime(t.delivered_at, tz))}
                {Number(t.logged_ms) >= 30 * 1000 ? `, ${minutes(Number(t.logged_ms))} logged` : ""}
              </p>
              <div className="mt-2 space-y-2">
                {data.files
                  .filter((f) => f.task_id === t.id && f.kind === "deliverable")
                  .map((f) => (
                    <FileItem key={f.id} file={f} />
                  ))}
              </div>
            </div>
          ))}
        </Card>
      ) : null}

      <ProjectDialog open={dialog === "edit"} onClose={() => setDialog(null)} agentId={nav.agent.id} project={project} onSaved={() => reload(true)} />
      <ShareDialog open={dialog === "share"} onClose={() => setDialog(null)} projectId={projectId} link={data.shareLink} userFirst={first} clientName={project.client_name} tz={tz} onChanged={() => reload(true)} />
      {data.contacts ? <ContactsDialog open={dialog === "contacts"} onClose={() => setDialog(null)} projectId={projectId} contacts={data.contacts} onChanged={() => reload(true)} /> : null}
      <NewTicketDialog
        open={dialog === "ticket"}
        onClose={() => setDialog(null)}
        projectId={projectId}
        userName={nav.agent.name}
        onCreated={(t) => {
          reload(true);
          nav.refreshCounts();
          setTab("tickets", { task: t.id });
        }}
      />
      <AddEventDialog
        open={dialog === "add"}
        onClose={() => setDialog(null)}
        projects={[project]}
        agentId={nav.agent.id}
        defaultProjectId={projectId}
        onFilesAdded={(_pid, n) => {
          reload(true);
          setTab("documents");
          toast(n === 1 ? "File added to the project." : `${n} files added to the project.`);
        }}
        onCreated={(e) => {
          reload(true);
          nav.refreshCounts();
          toast(e.status === "failed" ? `Could not process it: ${e.error}` : "Added. It will show in the queue when it is ready.", e.status === "failed" ? { tone: "error" } : undefined);
        }}
      />
    </div>
  );
}
