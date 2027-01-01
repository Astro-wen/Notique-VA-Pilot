"use client";
import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Eye, FolderKanban, Link2, Pencil, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { isAnswer } from "@/lib/client/asked";
import { hasWords } from "@/lib/client/words";
import { NOT_YOURS } from "@/lib/words";
import { bySpoken, clientOf, clientsOnly, currentClients } from "@/lib/ownCard";
import { OPEN_WORK, byFinished } from "@/lib/tickets";
import { MAYBE_DROPPED, FEEDBACK_LABEL, SOURCE_LABEL, agoWords, dateOnly, dateTime, inSentence, minutes, requestParts, taskNo, projectLine } from "@/lib/client/format";
import type { EventRow, Fact, Project, ProjectDetail, ProjectListItem, ShareLink, Task } from "@/lib/types";
import { AddEventDialog } from "../AddEventDialog";
import { RowTitle } from "../Amounts";
import { ContactsDialog, ContactsLine } from "../ClientContacts";
import { DealFacts, DoneNotes, FactRow } from "../DealFacts";
import { FindNotes } from "../FindNotes";
import { NameTaken, takenBy, type Taken } from "../NameTaken";
import { DeleteClientDialog, PastButton, PastLine } from "../PastClient";
import { profileNote } from "../dealNote";
import { AddFile, FileItem } from "../FileList";
import { AnswerRow, useAnswered } from "../InPlace";
import { useSession } from "../Session";
import { Badge, Button, Card, Empty, ErrorNote, Field, Fold, IconButton, Input, Modal, PageHeader, SectionTitle, Select, Spinner, Tabs, composing, cx, useLoad, useToast, type Tone } from "../ui";
import { SettleAnswer } from "./SettleAnswer";
import { byArrow, useListPlace, useStays } from "../wayBack";
import { useFindField, useListAddress } from "./listAddress";
import type { VaNav } from "./Console";
import { NewTicketDialog, Ticket } from "./Ticket";
import { CopyButton, NewMark, afterPromise, byDue, openDue, rowH, ticketDue } from "./ticketBits";
import { Watches } from "./Watches";

/** Where a conversation stands. */
function eventState(status: EventRow["status"]): { label: string; tone: Tone } {
  if (status === "submitted") return { label: "Verified", tone: "ok" };
  if (status === "failed") return { label: "Could not be prepared", tone: "bad" };
  if (status === "escalated") return { label: "Escalated", tone: "warn" };
  if (status === "ready" || status === "in_review") return { label: "To verify", tone: "warn" };
  return { label: "Preparing", tone: "neutral" };
}

function ProjectDialog({ open, onClose, agent, project, empty, onSaved, onDelete }: { open: boolean; onClose: () => void; /** The User chosen in the header. */ agent: { id: string; name: string }; project?: Project; /** Nothing hangs on the client, so it can be deleted. */ empty?: boolean; onSaved: (p: Pick<Project, "id">, agentId: string) => unknown; onDelete?: () => void }) {
  const { me } = useSession();
  // The User in the header is nobody's choice for an admin, who opens every User. So a new client asks for it there.
  const asks = !project && me?.profile.role === "admin";
  const [chosen, setChosen] = useState("");
  const owner = asks ? chosen : agent.id;
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  const [deal, setDeal] = useState("");
  const [area, setArea] = useState("");
  const [budget, setBudget] = useState("");
  // As it was when the window opened. The client may change elsewhere while it is open.
  const [began, setBegan] = useState({ name: "", area: "", budget: "" });
  const [busy, setBusy] = useState(false);
  // Before it is drawn, so what stood there the last time never shows.
  useLayoutEffect(() => {
    if (!open) return;
    const now = { name: project?.client_name ?? "", area: project?.area ?? "", budget: project?.budget ?? "" };
    setBegan(now);
    setChosen("");
    setName(now.name);
    setDeal(project && project.deal_type !== "other" ? project.deal_type : "");
    setArea(now.area);
    setBudget(now.budget);
    setMissing(false);
    setFailed(null);
    setTaken(null);
    // Not on every background refresh of the project, which would wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);
  async function save(past = false) {
    if (!name.trim() || !owner) return setMissing(true);
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      // Left at "Choose", an edit says nothing about it, so an answer the User gave meanwhile stays.
      const args = { client_name: name, deal_type: deal || (project ? undefined : "other"), area, budget, ...(past ? { archive: true } : {}) };
      const saved = project ? await rpc<Project>("updateProject", { project_id: project.id, ...args }) : await rpc<Project>("createProject", { agent_id: owner, ...args });
      await onSaved(saved, owner);
      onClose();
    } catch (err) {
      const same = takenBy(err);
      if (same) setTaken(same);
      else setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      losing={busy ? false : asksToLeave({ words: name.trim() !== began.name.trim() || area.trim() !== began.area.trim() || budget.trim() !== began.budget.trim() })}
      title={project ? "Edit client" : asks ? "New client" : `New client for ${agent.name}`}
      footer={
        <>
          {project ? <PastButton client={project} empty={empty} disabled={busy} onPast={() => save(true)} onDelete={() => onDelete?.()} /> : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={() => save()}>
            {project ? "Save" : "Add client"}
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
        {asks ? (
          <div>
            <Field label="Whose client is this?" error={missing && !chosen ? "Choose a User." : null}>
              <Select
                value={chosen}
                onChange={(e) => {
                  setChosen(e.target.value);
                  setTaken(null);
                }}
              >
                <option value="">Choose</option>
                {me.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Link href="/admin?add=user" className="mt-1.5 inline-block text-[13px] font-medium text-accent hover:underline pointer-coarse:py-2">
              Add a User
            </Link>
          </div>
        ) : null}
        <div>
          <Field label="Client name" error={missing && !name.trim() ? "Enter the client name." : null}>
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setTaken(null);
              }}
              placeholder="Michael and Jenny Chen"
              maxLength={80}
            />
          </Field>
          <NameTaken
            taken={taken}
            verb="Open"
            onPick={(c) => {
              void onSaved(c, owner);
              onClose();
            }}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Deal type">
            <Select value={deal} onChange={(e) => setDeal(e.target.value)}>
              {project && project.deal_type !== "other" && deal ? null : <option value="">Choose</option>}
              <option value="buyer">Buyer</option>
              <option value="seller">Seller</option>
              <option value="both">Both</option>
              <option value="neither">Other</option>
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

/** Of a client without a conversation that could be read: what the User reads on home. */
const withoutTalk = (p: ProjectListItem, tz: string) => (p.failed_events ? `Could not read ${p.failed_events === 1 ? "a conversation" : `${p.failed_events} conversations`}` : p.last_activity ? `Last conversation ${agoWords(p.last_activity, tz)}` : "No conversations yet");

export function ProjectList({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectListItem[]>("listProjects", { agent_id: nav.agent.id }), [nav.agent.id]);
  const [create, setCreate] = useState(false);
  const [showPast, setShowPast] = useStays("past clients of a User", false);
  const [{ find }, keep] = useListAddress("projects");
  const clients = currentClients(data ?? []).sort(bySpoken);
  const past = clientsOnly(data ?? []).filter((p) => p.archived_at);
  const many = useFindField(data && clients.length + past.length, find);
  useListPlace(`clients ${nav.agent.id}`, !!data);
  const words = many ? find.trim() : "";
  // A search looks through the past ones too.
  const found = words ? [...clients, ...past].filter((p) => hasWords(p.client_name, words)) : [];
  const first = nav.agent.name.split(" ")[0];
  const grid = (list: ProjectListItem[]) => (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {list.map((p) => {
        const talks = p.event_count + p.pending_events;
        return (
          <button key={p.id} onClick={() => nav.go("project", { id: p.id, tab: "profile" })} className="btn row-press rounded-xl border border-line bg-white p-4 text-left">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 truncate text-[15px] font-semibold">{p.client_name}</div>
              {p.pending_events ? <Badge tone="warn">{p.pending_events} to verify</Badge> : null}
            </div>
            <div className="truncate text-[13px] text-ink-3">{words && p.archived_at ? `Past client, ${projectLine(p)}` : projectLine(p)}</div>
            <div className="mt-3 text-[13px] tabular-nums text-ink-2">
              {p.open_tasks ? `${p.open_tasks} open ${p.open_tasks === 1 ? "ticket" : "tickets"}` : "No open tickets"}
              {p.needs_answer ? <span className="text-warn">{`, ${p.needs_answer} waiting on ${first}`}</span> : null}
            </div>
            <div className="mt-0.5 text-xs tabular-nums text-ink-3">{talks ? `${talks} ${talks === 1 ? "conversation" : "conversations"}, last ${agoWords(p.last_activity, nav.agent.timezone)}` : withoutTalk(p, nav.agent.timezone)}</div>
          </button>
        );
      })}
    </div>
  );
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Clients"
        find={many ? <Input type="search" aria-label="Find a client" placeholder="Find a client" autoComplete="off" enterKeyHint="search" value={find} onChange={(e) => keep({ find: e.target.value })} /> : null}
        right={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>
            New client
          </Button>
        }
      />
      {error && !data ? (
        <ErrorNote className="mt-4" message={error} onRetry={() => reload()} />
      ) : loading && !data ? (
        <Spinner />
      ) : data && clients.length + past.length === 0 ? (
        <Card className="mt-4">
          <Empty icon={<FolderKanban className="h-5 w-5" />} title="No clients yet" />
        </Card>
      ) : (
        <>
          {words && found.length === 0 ? (
            <p className="mt-4 text-sm text-ink-2 [overflow-wrap:anywhere]" role="status">
              No client named &quot;{words}&quot;.
            </p>
          ) : null}
          {words ? (found.length ? grid(found) : null) : clients.length ? grid(clients) : null}
          {!words && past.length ? (
            <div className="mt-6">
              <button className="btn row-press -mx-1.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[15px] font-semibold hover:text-accent" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>
                <ChevronRight className={cx("h-3.5 w-3.5 text-ink-3 turn", showPast && "rotate-90")} aria-hidden />
                <span>
                  Past clients
                  <span className="ml-1.5 font-normal tabular-nums text-ink-3">{past.length}</span>
                </span>
              </button>
              {showPast ? grid(past) : null}
            </div>
          ) : null}
        </>
      )}
      <ProjectDialog
        open={create}
        onClose={() => setCreate(false)}
        agent={nav.agent}
        onSaved={(p, owner) => {
          nav.serve(owner);
          nav.go("project", { id: p.id, agent: owner });
        }}
      />
    </div>
  );
}

function ShareDialog({ open, onClose, projectId, link, userFirst, tz, onChanged }: { open: boolean; onClose: () => void; projectId: string; link: ShareLink | null; userFirst: string; tz: string; onChanged: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // The same link cannot be brought back, so turning it off asks first.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (open) setAsking(false);
  }, [open]);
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
      setAsking(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Share link">
      <p className="text-sm text-ink-2">Anyone with this link can read every checked note. Send it to {userFirst} only, never to a client.</p>
      {link ? (
        <div className="mt-4 space-y-3">
          <div className="flex gap-2">
            <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Share link" />
            <CopyButton size="md" variant="primary" className={cx(rowH, "shrink-0")} label="Copy" text={() => url} />
          </div>
          {asking ? (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="mr-auto text-ink">Turn off this link?</span>
              <Button size="sm" autoFocus disabled={busy} onClick={() => setAsking(false)}>
                Keep link
              </Button>
              <Button size="sm" variant="danger" busy={busy} onClick={() => run("revokeShareLink")}>
                Turn off link
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 text-[13px] tabular-nums text-ink-3">
              <span>Works until {inSentence(dateTime(link.expires_at, tz, true))}</span>
              <Button size="sm" onClick={() => setAsking(true)}>
                Turn off link
              </Button>
            </div>
          )}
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
  const due = plain ? openDue(task, tz, userFirst) : ticketDue(task, tz, userFirst);
  const quiet = plain && (task.status !== "waiting" || due.group === "new");
  const tone = due.tone === "bad" ? "font-medium text-bad" : due.tone === "warn" ? "font-medium text-warn" : "text-ink-3";
  // The ETA is later than the day the User gave. That day is said as well.
  const early = afterPromise(task, tz);
  // `plain` is for a row under a heading that already says where it stands ("Needs an ETA", "Waiting on Jarvis").
  return (
    <button onClick={onClick} aria-current={active ? "true" : undefined} className={cx("btn row-press flex w-full items-start gap-2.5 px-4 py-2.5 text-left", active && "bg-accent-soft")}>
      <span className="mt-0.5 w-12 shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-ink-3">{taskNo(task.number)}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span className={cx("min-w-0 text-sm font-medium", showProject ? "sm:truncate" : "line-clamp-3")}><RowTitle title={task.title} parts={task.title_parts} /></span>
          {task.mark ? <NewMark mark={task.mark} className="mt-0.5" /> : null}
        </span>
        {task.new_message ? <span className="block text-xs font-medium text-warn">New message from {userFirst}</span> : null}
        <span className={cx("block text-xs tabular-nums text-ink-3", showProject && "sm:truncate")}>
          {showProject ? task.project_name : null}
          {quiet ? null : (
            <span className={cx(tone, showProject && "sm:hidden")}>
              {showProject ? ", " : ""}
              {due.text}
            </span>
          )}
        </span>
        {early ? <span className={cx("block text-xs font-medium tabular-nums text-warn", showProject && "sm:hidden")}>{early}</span> : null}
        {task.maybe_dropped ? <span className="block text-xs text-warn">{MAYBE_DROPPED}</span> : null}
      </span>
      {showProject && (!quiet || early) ? (
        <span className="mt-0.5 hidden shrink-0 text-right tabular-nums sm:block">
          {quiet ? null : <span className={cx("block text-[13px]", tone)}>{due.text}</span>}
          {early ? <span className="block text-xs font-medium text-warn">{early}</span> : null}
        </span>
      ) : null}
    </button>
  );
}

/** Ticket rows on one white surface, divided by lines. */
export function TicketList({ children }: { children: React.ReactNode }) {
  return <Card className="divide-y divide-line overflow-hidden">{children}</Card>;
}

export function ProjectView({ nav, projectId, tab, taskId, note }: { nav: VaNav; projectId: string; tab: string; taskId: string | null; note: string | null }) {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => rpc<ProjectDetail>("getProject", { project_id: projectId }), [projectId], { refreshMs: 30000 });
  const [dialog, setDialog] = useState<"edit" | "delete" | "share" | "add" | "ticket" | "suggest" | "contacts" | /** The open question that the User answered. */ { answer: string } | null>(null);
  // Delivered and cancelled tickets stay folded until asked for.
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [resolving, setResolving] = useState<string | null>(null);
  const [stuck, setStuck] = useState<{ id: string; message: string } | null>(null);
  const unsure = useAnswered(data?.needsInput ?? []);
  // Opened from an address that names nobody, or the wrong User. Only when a client is loaded, so a choice in the header stands.
  const owner = data?.agent.id;
  useEffect(() => {
    if (owner) nav.serve(owner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);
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
  // What stands on this page is no longer new, also when it arrived while the page was open.
  const place = tab === "profile" ? (note ? "note" : null) : tab === "documents" ? "files" : taskId ? "task" : null;
  const isNew = !!place && !!data?.unopened?.includes(`${place}:${place === "task" ? taskId : place === "note" ? note : projectId}`);
  useEffect(() => {
    if (!isNew) return;
    rpc("vaOpened", { project_id: projectId, place, task_id: taskId, note_id: note })
      .then(() => {
        reload(true);
        nav.refreshCounts();
      })
      .catch(() => {});
  }, [isNew, projectId, place, taskId, note, reload, nav.refreshCounts]); // eslint-disable-line react-hooks/exhaustive-deps
  // An answer the VA reads in Deal status is opened too, once it has come into view.
  const unread = tab === "profile" ? (data?.unopened ?? []).filter((p) => p.startsWith("note:") && p !== `note:${note}`).map((p) => p.slice(5)).join(" ") : "";
  useEffect(() => {
    if (!unread) return;
    const watch = new IntersectionObserver(
      (entries) => {
        const read = entries.filter((e) => e.isIntersecting).map((e) => e.target);
        if (!read.length) return;
        read.forEach((row) => watch.unobserve(row));
        Promise.all(read.map((row) => rpc("vaOpened", { project_id: projectId, place: "note", note_id: row.id.replace("note-", "") })))
          .then(() => {
            reload(true);
            nav.refreshCounts();
          })
          .catch(() => {});
      },
      { threshold: 0.5 },
    );
    for (const id of unread.split(" ")) {
      const row = document.getElementById(`note-${id}`);
      if (row) watch.observe(row);
    }
    return () => watch.disconnect();
  }, [unread, projectId, reload, nav.refreshCounts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened from an answer on Today or in Check-in: the note comes into view and is marked for a moment.
  const loaded = !!data;
  useEffect(() => {
    const row = loaded && note ? document.getElementById(`note-${note}`) : null;
    row?.scrollIntoView({ block: "center", behavior: "auto" });
    row?.classList.add("flash");
  }, [loaded, note]);
  // This User was taken away, so there is nothing to show and nothing to try again.
  const gone = !data && error === NOT_YOURS;
  useEffect(() => {
    if (gone) window.history.replaceState(null, "", "/va");
  }, [gone]);
  if (gone) return <Spinner />;
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const { project } = data;
  const tz = data.agent.timezone;
  const first = data.agent.name.split(" ")[0];
  // Keep where the VA came from (Tickets, Check-in), so the sidebar does not jump to Projects.
  const at = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const from = at.get("from") ?? undefined;
  const back = from === "today" ? ({ to: "today", label: "Back to Today" } as const) : from === "tasks" ? ({ to: "tasks", label: "Back to Tickets" } as const) : from === "checkin" ? ({ to: "checkin", label: "Back to Check-in" } as const) : ({ to: "projects", label: "All clients" } as const);
  const setTab = (key: string, extra?: Record<string, string | undefined>) => nav.go("project", { id: projectId, tab: key, from, ...extra });
  // The tickets that are about no client. There is no deal, no contact and no conversation to show for them.
  const own = !!project.is_own;
  const current = (own ? ["tickets", "documents", "completed"] : ["tickets", "profile", "documents", "watches", "completed"]).includes(tab) ? tab : "tickets";
  const openTasks = data.tasks.filter((t) => OPEN_WORK.includes(t.status)).sort(byDue(tz, first));
  const delivered = data.tasks.filter((t) => t.status === "delivered").sort(byFinished);
  const selected = taskId ? data.tasks.find((t) => t.id === taskId) ?? null : null;
  // Until there is a note or a conversation there is nothing to copy, to share or to list.
  const begun = data.facts.length > 0 || data.events.length > 0 || !!data.shareLink;
  const due = (e: EventRow) => Date.parse(e.due_at ?? "") || Infinity;
  const toVerify = data.events.filter((e) => ["ready", "in_review"].includes(e.status)).sort((a, b) => (due(a) < due(b) ? -1 : 1))[0];
  const lastTalk = data.events.find((e) => e.id === data.last_talk?.event_id);
  const replies = data.userAnswered ?? [];
  // A verified note the User said is not right is in doubt until it is settled, so it is not passed on.
  const copied = [...data.facts, ...replies.filter((f) => !f.answer?.not_right)];
  const documents = data.files.filter((f) => f.kind === "project" || f.kind === "attachment");
  const groups: { key: string; label: string; rows: Task[]; folded?: boolean }[] = [
    { key: "open", label: "Open", rows: openTasks },
    { key: "suggested", label: "Suggested", rows: data.tasks.filter((t) => t.status === "suggested") },
    { key: "delivered", label: "Delivered", rows: delivered, folded: true },
    { key: "cancelled", label: "Cancelled", rows: data.tasks.filter((t) => t.status === "cancelled"), folded: true },
  ];

  /** Closes an open note, or opens it again. The row itself says what happened. */
  async function setResolved(fact: Fact, undo: boolean) {
    await rpc("resolveFact", { fact_id: fact.id, undo });
    await reload(true);
    nav.refreshCounts();
  }

  /** The open ticket that holds the day of a promise. The day is moved there, at any time. One that was given after the conversation was submitted stays with the note. */
  const dayTicket = (fact: Fact) => (fact.late_day ? undefined : openTasks.find((t) => t.origin_fact_id === fact.id && !!t.promised && !t.day_met));
  // What the first line of its request says about a promise, as on the User's page.
  const changes = new Map(data.tasks.filter((t) => t.origin_fact_id).map((t) => [t.origin_fact_id as string, requestParts(t.description).change]));

  /** The request of a promise goes on after the promise is marked done, so the line leads to it. */
  function stillOpen(fact: Fact) {
    const t = openTasks.find((x) => x.origin_fact_id === fact.id);
    return t ? (
      <>
        The request &quot;
        <button type="button" className="text-left font-medium text-accent hover:underline" onClick={() => setTab("tickets", { task: t.id })}>
          {t.title}
        </button>
        &quot; is still open.
      </>
    ) : null;
  }

  /** The answer the User gave by text or on the phone is a conversation. The question is open while it is read, so that it is found and closed with it. */
  const asked = dialog && typeof dialog === "object" ? dialog.answer : null;
  const addAnswer = (question: string, reopen: () => void) => (
    <button
      type="button"
      className="font-medium text-accent hover:underline pointer-coarse:min-h-11"
      onClick={() => {
        reopen();
        setDialog({ answer: question });
      }}
    >
      Add {first}&apos;s answer
    </button>
  );

  async function resolveUnsure(fact: Fact) {
    setResolving(fact.id);
    setStuck(null);
    unsure.hold(fact);
    try {
      await setResolved(fact, false);
      unsure.settle(fact.id, fact.section === "questions" ? <>Marked resolved. {addAnswer(fact.statement, () => unsure.takeBack(fact.id))}</> : "Marked resolved.", () => setResolved(fact, true));
    } catch (err) {
      unsure.release(fact.id);
      setStuck({ id: fact.id, message: (err as Error).message });
    } finally {
      setResolving(null);
    }
  }

  const ticketActions = (
    <>
      <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setDialog("ticket")}>
        Log a request from {first}
      </Button>
      {own ? null : <Button size="sm" onClick={() => setDialog("suggest")}>Suggest to {first}</Button>}
    </>
  );

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-start gap-3">
        <IconButton
          label={back.label}
          onClick={() => {
            byArrow();
            nav.go(back.to, back.to === "tasks" || back.to === "projects" ? { find: at.get("find") ?? undefined, list: at.get("list") ?? undefined } : undefined);
          }}
        >
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <div className="min-w-0 grow basis-60 lg:flex lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-0.5 lg:pointer-coarse:gap-y-0">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-xl font-semibold">{clientOf(project)}</h1>
            {own ? null : <IconButton label="Edit client" onClick={() => setDialog("edit")}>
              <Pencil className="h-3.5 w-3.5" />
            </IconButton>}
          </div>
          {own ? null : <p className="text-[13px] text-ink-3">{projectLine(data.facts.some((f) => f.section === "budget") ? { ...project, budget: null } : project)}</p>}
          {own ? null : <ContactsLine contacts={data.contacts} client={project.client_name} canEdit flow onEdit={() => setDialog("contacts")} />}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Eye className="h-3.5 w-3.5" />} onClick={() => nav.go("preview", { id: projectId, tab: current, task: taskId ?? undefined, from })}>
            See what {first} sees
          </Button>
          {own ? null : <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setDialog("add")}>
            Add conversation
          </Button>}
        </div>
      </div>

      <PastLine client={project} onChanged={() => reload(true)} />

      <div className="mt-4 flex">
        <Tabs
          className="min-w-0 grow"
          value={current}
          onChange={(key) => setTab(key)}
          tabs={[
            { key: "tickets", label: "Tickets", count: openTasks.length },
            { key: "profile", label: "Deal status", count: data.needsInput.length },
            { key: "documents", label: "Files" },
            { key: "watches", label: "Watches", count: (data.watches ?? []).filter((w) => w.status === "active").length },
            { key: "completed", label: "Delivered" },
          ].filter((t) => !own || (t.key !== "profile" && t.key !== "watches"))}
        />
        {/* With room beside the tabs they stand here, with and without an open ticket, so the list never moves. A narrower window has them above the list. */}
        {current === "tickets" && data.tasks.length > 0 ? <div className="hidden shrink-0 items-center gap-2 border-b border-line pl-5 xl:flex">{ticketActions}</div> : null}
      </div>

      {current === "watches" ? <Watches projectId={projectId} watches={data.watches} tz={tz} userFirst={first} onChanged={() => reload(true)} onOpenTicket={(id) => setTab("tickets", { task: id })} /> : null}

      {current === "tickets" && data.tasks.length === 0 ? (
        <Card className="mt-4">
          <Empty
            title="No tickets yet"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button icon={<Plus className="h-4 w-4" />} onClick={() => setDialog("ticket")}>
                  Log a request from {first}
                </Button>
                {own ? null : <Button onClick={() => setDialog("suggest")}>Suggest to {first}</Button>}
              </div>
            }
          />
        </Card>
      ) : null}
      {current === "tickets" && data.tasks.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Over both columns: the two do not fit side by side above the list. */}
          <div className={cx("flex flex-wrap gap-2 lg:col-span-2", selected ? "hidden lg:flex xl:hidden" : "xl:hidden")}>{ticketActions}</div>
          <div className={cx("min-w-0 space-y-4", selected && "hidden lg:block")}>
            {groups.map((g) => {
              if (g.rows.length === 0) return null;
              const list = (
                <TicketList>
                  {g.rows.map((t) => (
                    <TicketRow key={t.id} task={t} tz={tz} userFirst={first} plain={g.key === "suggested"} active={t.id === taskId} onClick={() => setTab("tickets", { task: t.id })} />
                  ))}
                </TicketList>
              );
              if (!g.folded) {
                return (
                  <div key={g.key}>
                    <SectionTitle className="mb-1.5" count={g.rows.length}>
                      {g.label}
                    </SectionTitle>
                    {list}
                  </div>
                );
              }
              // A folded group opens by itself for the ticket that is on screen, and for one with a new message.
              const isOpen = shown[g.key] ?? g.rows.some((t) => t.id === taskId || !!t.new_message);
              return (
                <div key={g.key}>
                  <button className={"btn row-press -mx-1.5 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[15px] font-semibold hover:text-accent"} aria-expanded={isOpen} onClick={() => setShown((v) => ({ ...v, [g.key]: !isOpen }))}>
                    <ChevronRight className={cx("h-3.5 w-3.5 text-ink-3 turn", isOpen && "rotate-90")} aria-hidden />
                    <span>
                      {g.label}
                      <span className="ml-1.5 font-normal tabular-nums text-ink-3">{g.rows.length}</span>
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
                <button className="row-press -mx-1.5 mb-3 rounded-md px-1.5 text-[13px] text-accent lg:hidden" onClick={() => setTab("tickets")}>
                  Back to all tickets
                </button>
                <Ticket key={selected.id} nav={nav} taskId={selected.id} onChanged={() => reload(true)} />
                <div className="h-4" />
              </Card>
            ) : taskId ? (
              <Card>
                <Empty title="This ticket no longer exists" />
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}

      {current === "profile" ? (
        <div className={cx("mt-4 grid grid-cols-1 gap-4", begun && "lg:grid-cols-[minmax(0,1fr)_320px]")}>
          <div className="space-y-4">
            {/* Without its summary there is nothing to tell here. The conversation is among the ones beside this, and its notes are below. */}
            {lastTalk && data.last_talk?.summary ? (
              <Card className="px-4 py-3">
                {/* A newer one that nobody has verified yet is among the conversations beside this. */}
                <SectionTitle>{data.events[0].id === lastTalk.id ? "Last conversation" : "Last verified conversation"}</SectionTitle>
                <button className="btn row-press -mx-1.5 -mb-0.5 mt-0.5 block rounded-md px-1.5 py-0.5 text-left text-sm font-medium [overflow-wrap:anywhere] hover:text-accent" onClick={() => nav.go("event", { id: lastTalk.id })}>
                  {lastTalk.title}
                  <span className="ml-2 font-normal tabular-nums text-ink-3">{dateOnly(lastTalk.occurred_at, tz)}</span>
                </button>
                <p className="mt-1 text-sm text-ink-2 [overflow-wrap:anywhere]">{data.last_talk.summary}</p>
              </Card>
            ) : null}
            {begun ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="mr-auto text-[13px] tabular-nums text-ink-3">{data.lastVerified ? `Last verified ${inSentence(dateTime(data.lastVerified.at, tz, true))} by ${data.lastVerified.by}` : null}</p>
                {/* The two stay together when the line is too narrow for all three. */}
                <div className="-ml-3 flex flex-wrap items-center gap-x-2 lg:ml-0">
                  {copied.length ? <CopyButton variant="ghost" label="Copy deal status" text={() => profileNote(project.client_name, copied, data.lastVerified, tz, first)} /> : null}
                  <Button size="sm" variant="ghost" icon={<Link2 className="h-3.5 w-3.5" />} onClick={() => setDialog("share")}>
                    Share link
                    {data.shareLink ? <Badge tone="ok">On</Badge> : null}
                  </Button>
                </div>
              </div>
            ) : null}
            <FindNotes notes={[...data.facts, ...data.needsInput, ...replies, ...(data.userDeclined ?? [])]} earlier={[...(data.historyFacts ?? []), ...(data.closed ?? [])]} tz={tz} userName={first}>
            <Fold open={unsure.live} onGone={unsure.sweep}>
              <section className="rounded-xl border border-[#f0d9a8] bg-white px-4 pt-3">
                <SectionTitle count={unsure.open.length}>Waiting on {first}</SectionTitle>
                <div className="divide-y divide-line">
                  {unsure.list.map((f) => (
                    <AnswerRow key={f.id} answered={unsure} row={f}>
                      {(held) => (
                        <>
                          <FactRow
                            fact={f}
                            tz={tz}
                            userName={first}
                            action={
                              <Button size="sm" busy={resolving === f.id} disabled={held} onClick={() => void resolveUnsure(f)}>
                                Mark resolved
                              </Button>
                            }
                          />
                          {f.question ? (
                            <p className="-mt-1 pb-3 text-[13px] text-ink-2 [overflow-wrap:anywhere]">
                              <span className="font-medium text-ink">Question:</span> {f.question}
                            </p>
                          ) : null}
                          {stuck?.id === f.id ? (
                            <p role="alert" className="-mt-1 pb-3 text-[13px] text-bad">
                              {stuck.message}
                            </p>
                          ) : null}
                        </>
                      )}
                    </AnswerRow>
                  ))}
                </div>
              </section>
            </Fold>
            {data.userDeclined?.length ? (
              <section className="rounded-xl border border-line bg-white px-4 pt-3">
                <SectionTitle count={data.userDeclined.length}>{first} said these are not true</SectionTitle>
                <div className="divide-y divide-line">
                  {data.userDeclined.filter((f, i) => i < 10 || f.id === note).map((f) => (
                    <div key={f.id} id={`note-${f.id}`} className="-mx-2 rounded-lg px-2">
                      <FactRow fact={f} tz={tz} userName={first} />
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
            {/* The older note stands as it was said. What the User answered is read before it. */}
            <DoneNotes facts={(data.closed ?? []).filter(isAnswer)} answers={`${first} answered`} tz={tz} userName={first} onResolved={setResolved} />
            {data.facts.length === 0 && replies.length === 0 ? (
              <Card>
                <Empty title="Nothing verified yet" action={toVerify ? <Button onClick={() => nav.go("event", { id: toVerify.id })}>Verify it</Button> : undefined} />
              </Card>
            ) : (
              <DealFacts
                facts={data.facts}
                tz={tz}
                userName={first}
                resolveInPlace={setResolved}
                stillOpen={stillOpen}
                addAnswer={addAnswer}
                changes={changes}
                movable={(fact) => !!dayTicket(fact)}
                setDay={async (fact, day) => {
                  const ticket = dayTicket(fact);
                  if (ticket) await rpc("updateTask", { task_id: ticket.id, needed_by: day, seen: null });
                  else await rpc("setVerdict", { fact_id: fact.id, day_only: true, from_statement: fact.statement, from_follow_up_date: fact.follow_up_date ?? null, follow_up_date: day });
                  await reload(true);
                }}
                replies={replies}
                settle={(f, { busy, close }) => <SettleAnswer fact={f} tz={tz} user={first} checking={data.events.find((e) => e.id === f.event_id)?.status === "submitted" ? undefined : () => nav.go("event", { id: f.event_id })} busy={busy} onDone={close} onSaved={() => reload(true).then(nav.refreshCounts)} />}
              />
            )}
            <DoneNotes facts={(data.closed ?? []).filter((f) => !isAnswer(f))} tz={tz} userName={first} onResolved={setResolved} />
            </FindNotes>
          </div>
          {data.events.length ? (
            <Card className="self-start overflow-hidden">
              <h3 className="border-b border-line px-4 py-3 text-[15px] font-semibold">Conversations</h3>
              <ul className="divide-y divide-line">
                {data.events.map((e) => (
                  <li key={e.id}>
                    <button className="btn row-press flex w-full items-center gap-2 px-4 py-2.5 text-left" onClick={() => (["processing", "extracting", "failed"].includes(e.status) ? nav.go("queue") : nav.go("event", { id: e.id }))}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{e.title}</span>
                        <span className="block truncate text-xs tabular-nums text-ink-3">
                          {SOURCE_LABEL[e.source]}, {dateOnly(e.occurred_at, tz)}
                        </span>
                      </span>
                      <Badge tone={eventState(e.status).tone}>{eventState(e.status).label}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}

      {current === "documents" ? (
        <div className="mt-4">
          {/* A file about no client belongs to a request and is added there. */}
          {own ? null : <AddFile projectId={projectId} kind="project" allowLink onAdded={() => reload(true)} />}
          {documents.length === 0 ? (
            <Card className={cx(!own && "mt-3")}>
              <Empty title="No files yet" />
            </Card>
          ) : (
            <div className={cx("space-y-2", !own && "mt-3")}>
              {documents.map((f) => (
                <FileItem key={f.id} file={f} tz={tz} canDelete onDeleted={() => reload(true)} />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {current === "completed" ? (
        <Card className="mt-4 divide-y divide-line">
          {delivered.length === 0 ? <Empty title="Nothing delivered yet" /> : null}
          {delivered.map((t) => (
            <div key={t.id} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="whitespace-nowrap font-mono text-xs tabular-nums text-ink-3">{taskNo(t.number)}</span>
                <button className="row-press -mx-1.5 rounded-md px-1.5 text-left font-medium hover:text-accent" onClick={() => setTab("tickets", { task: t.id })}>
                  <RowTitle title={t.title} parts={t.title_parts} />
                </button>
                <Badge tone={t.agent_feedback === "used_as_is" ? "ok" : t.agent_feedback === "not_used" ? "warn" : "neutral"}>{t.agent_feedback ? FEEDBACK_LABEL[t.agent_feedback] : "No answer yet"}</Badge>
              </div>
              <p className="mt-1 text-xs tabular-nums text-ink-3">
                {t.no_file ? "Finished" : "Delivered"} {inSentence(dateTime(t.delivered_at, tz))}
                {Number(t.logged_ms) >= 30 * 1000 ? `, ${minutes(Number(t.logged_ms))} logged` : ""}
              </p>
              <div className="mt-2 space-y-2">
                {data.files
                  .filter((f) => f.task_id === t.id && f.kind === "deliverable")
                  .map((f) => (
                    <FileItem key={f.id} file={f} tz={tz} plain />
                  ))}
              </div>
            </div>
          ))}
        </Card>
      ) : null}

      <ProjectDialog open={dialog === "edit" || dialog === "delete"} onClose={() => setDialog(null)} agent={nav.agent} project={project} empty={data.empty} onSaved={() => reload(true)} onDelete={() => setDialog("delete")} />
      <DeleteClientDialog client={project} open={dialog === "delete"} onClose={() => setDialog("edit")} onDeleted={() => {
          setDialog(null);
          nav.go("projects");
        }} />
      <ShareDialog open={dialog === "share"} onClose={() => setDialog(null)} projectId={projectId} link={data.shareLink} userFirst={first} tz={tz} onChanged={() => reload(true)} />
      {data.contacts ? <ContactsDialog open={dialog === "contacts"} onClose={() => setDialog(null)} projectId={projectId} client={project.client_name} contacts={data.contacts} onChanged={() => reload(true)} /> : null}
      <NewTicketDialog
        open={dialog === "ticket" || dialog === "suggest"}
        suggest={dialog === "suggest"}
        onClose={() => setDialog(null)}
        projectId={projectId}
        agentId={nav.agent.id}
        tz={tz}
        userName={nav.agent.name}
        onCreated={(t) => {
          reload(true);
          nav.refreshCounts();
          setTab("tickets", { task: t.id });
        }}
      />
      <AddEventDialog
        open={dialog === "add" || !!asked}
        onClose={() => setDialog(null)}
        answer={asked ? { name: first, question: asked } : undefined}
        projects={[project]}
        agentId={nav.agent.id}
        userName={first}
        defaultProjectId={projectId}
        onFilesAdded={(_pid, n) => {
          reload(true);
          setTab("documents");
          toast(n === 1 ? "File added." : `${n} files added.`);
        }}
        onCreated={(e) => {
          reload(true);
          nav.refreshCounts();
          toast(e.status === "failed" ? "This could not be prepared. Try again from Conversations." : "Conversation added.", e.status === "failed" ? { tone: "error" } : undefined);
        }}
      />
    </div>
  );
}
