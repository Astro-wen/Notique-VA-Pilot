"use client";
import { useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { taskNo } from "@/lib/client/format";
import { hasWords, titleWords } from "@/lib/client/words";
import { clientsOnly } from "@/lib/ownCard";
import { FINISHED, OPEN_WORK, byFinished, cutFinished } from "@/lib/tickets";
import type { ProjectListItem, Task } from "@/lib/types";
import { Button, Card, Empty, ErrorNote, Input, PageHeader, SectionTitle, Spinner, Tabs, cx, useLoad } from "../ui";
import { NewTicketDialog } from "./Ticket";
import type { VaNav } from "./Console";
import { useListPlace } from "../wayBack";
import { useFindField, useListAddress } from "./listAddress";
import { TicketList, TicketRow } from "./Projects";
import { DUE_ORDER, byDue, soonLabel, ticketDue, type DueGroup } from "./ticketBits";

/** Under a list that holds only the tickets finished last. */
const OLDER = "Older finished tickets are not listed.";

const FILTERS = ["open", "suggested", "delivered", "all"] as const;
type Filter = (typeof FILTERS)[number];

export function TasksView({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useLoad(() => rpc<Task[]>("vaTasks", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const [{ find, list }, keep] = useListAddress("tasks");
  const filter: Filter = FILTERS.find((f) => f === list) ?? "open";
  const [logging, setLogging] = useState(false);
  const projects = useLoad(() => rpc<ProjectListItem[]>("listProjects", { agent_id: nav.agent.id }), [nav.agent.id]);
  const { tasks: all, older } = cutFinished(data ?? []);
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const sets: Record<Filter, Task[]> = {
    open: all.filter((t) => OPEN_WORK.includes(t.status)).sort(byDue(tz, first)),
    suggested: all.filter((t) => t.status === "suggested"),
    delivered: all.filter((t) => t.status === "delivered").sort(byFinished),
    all,
  };
  const many = useFindField(data && all.length, find);
  useListPlace(`tickets ${nav.agent.id}`, !!data);
  const words = many ? find.trim() : "";
  // A search looks through all of them, whichever tab was open: what can still be worked on first.
  const found = words ? [...sets.open, ...sets.suggested, ...all.filter((t) => FINISHED.includes(t.status)).sort(byFinished)].filter((t) => hasWords(`${titleWords(t)} ${t.project_name ?? ""} ${taskNo(t.number)}`, words)) : [];
  const rows = sets[filter];
  const open = (t: Task) => nav.go("project", { id: t.project_id, tab: "tickets", from: "tasks", task: t.id });
  // "Needs an ETA" and "Waiting on" are said by the heading, so the row has only its day, if there is one.
  const row = (t: Task, plain = false) => <TicketRow key={t.id} task={t} tz={tz} userFirst={first} showProject plain={plain} onClick={() => open(t)} />;
  // Open tickets are grouped by what to do first.
  const labels: Record<DueGroup, string> = { overdue: "Overdue", today: "Due today", soon: soonLabel(tz), new: "Needs an ETA", later: "Later", waiting: `Waiting on ${first}` };
  const groups = DUE_ORDER.map((key) => ({ key, rows: sets.open.filter((t) => ticketDue(t, tz, first).group === key) })).filter((g) => g.rows.length);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Tickets"
        right={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setLogging(true)}>
            Log a request from {first}
          </Button>
        }
      />
      <NewTicketDialog
        open={logging}
        onClose={() => setLogging(false)}
        projectId=""
        agentId={nav.agent.id}
        tz={tz}
        projects={clientsOnly(projects.data ?? []).filter((p) => !p.archived_at)}
        userName={nav.agent.name}
        onCreated={(t) => {
          reload(true);
          nav.refreshCounts();
          open(t);
        }}
      />
      {/* The field stands at the right end of the tab row. While words stand in it, what they found is said in the place of the tabs, and the field does not move. */}
      <div className={cx("mt-4", many && "relative flex flex-col-reverse gap-4 lg:block lg:min-h-10 lg:pointer-coarse:min-h-11")}>
        {words ? (
          <div role="status" className="flex min-h-10 items-center pointer-coarse:min-h-11 lg:pr-72">
            {found.length ? (
              <SectionTitle count={found.length}>Found</SectionTitle>
            ) : data ? (
              <p className="min-w-0 text-sm text-ink-2 [overflow-wrap:anywhere]">No ticket found for &quot;{words}&quot;.</p>
            ) : null}
          </div>
        ) : (
          <Tabs
            className={many ? "lg:pr-72" : undefined}
            value={filter}
            onChange={(key) => keep({ list: key === "open" ? "" : key })}
            tabs={[
              { key: "open", label: "Open", count: sets.open.length },
              { key: "suggested", label: "Suggested", count: sets.suggested.length },
              { key: "delivered", label: "Delivered" },
              { key: "all", label: "All" },
            ]}
          />
        )}
        {many ? (
          <div className="sm:max-w-sm lg:absolute lg:right-0 lg:top-0 lg:w-64 lg:pointer-coarse:-top-1">
            <Input type="search" aria-label="Find a ticket" placeholder="Find a ticket" autoComplete="off" enterKeyHint="search" value={find} onChange={(e) => keep({ find: e.target.value })} />
          </div>
        ) : null}
      </div>
      {error && !data ? (
        <ErrorNote className="mt-4" message={error} onRetry={() => reload()} />
      ) : loading && !data ? (
        <Spinner />
      ) : words ? (
        <div className="mt-4 space-y-3">
          {found.length ? <TicketList>{found.map((t) => row(t))}</TicketList> : null}
          {older ? <p className="text-[13px] text-ink-3">{OLDER}</p> : null}
        </div>
      ) : rows.length === 0 ? (
        <Card className="mt-4">
          <Empty icon={<ClipboardList className="h-5 w-5" />} title={filter === "open" ? "No open tickets" : filter === "suggested" ? "No suggested follow-ups" : filter === "delivered" ? "Nothing delivered yet" : "No tickets yet"} />
        </Card>
      ) : filter === "open" ? (
        <div className="mt-4 space-y-5">
          {groups.map((g) => (
            <section key={g.key}>
              <SectionTitle className={cx("mb-1.5", g.key === "overdue" && "text-bad")} count={g.rows.length}>
                {labels[g.key]}
              </SectionTitle>
              <TicketList>{g.rows.map((t) => row(t, g.key === "new" || g.key === "waiting"))}</TicketList>
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <TicketList>{rows.map((t) => row(t, filter === "suggested"))}</TicketList>
          {older && filter !== "suggested" ? <p className="mt-3 text-[13px] text-ink-3">{OLDER}</p> : null}
        </div>
      )}
    </div>
  );
}
