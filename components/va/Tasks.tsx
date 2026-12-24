"use client";
import { useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { rpc } from "@/lib/client/api";
import type { ProjectListItem, Task } from "@/lib/types";
import { Button, Card, Empty, ErrorNote, Spinner, Tabs, cx, useLoad } from "../ui";
import { NewTicketDialog } from "./Ticket";
import type { VaNav } from "./Console";
import { TicketList, TicketRow } from "./Projects";
import { DUE_ORDER, byDue, heading, ticketDue, type DueGroup } from "./ticketBits";

type Filter = "open" | "suggested" | "delivered" | "all";

export function TasksView({ nav }: { nav: VaNav }) {
  const { data, error, loading, reload } = useLoad(() => rpc<Task[]>("vaTasks", { agent_id: nav.agent.id }), [nav.agent.id], { refreshMs: 30000 });
  const [filter, setFilter] = useState<Filter>("open");
  const [logging, setLogging] = useState(false);
  const projects = useLoad(() => rpc<ProjectListItem[]>("listProjects", { agent_id: nav.agent.id }), [nav.agent.id]);
  if (error && !data) return <ErrorNote message={error} onRetry={() => reload()} />;
  if (loading && !data) return <Spinner />;
  const all = data ?? [];
  const tz = nav.agent.timezone;
  const first = nav.agent.name.split(" ")[0];
  const sets: Record<Filter, Task[]> = {
    open: all.filter((t) => ["received", "in_progress", "waiting"].includes(t.status)).sort(byDue(tz, first)),
    suggested: all.filter((t) => t.status === "suggested"),
    delivered: all.filter((t) => t.status === "delivered"),
    all,
  };
  const rows = sets[filter];
  const open = (t: Task) => nav.go("project", { id: t.project_id, tab: "tickets", from: "tasks", task: t.id });
  // Under "New, no ETA yet" and "Waiting on" the heading has already said where the ticket stands.
  const row = (t: Task, plain = false) => <TicketRow key={t.id} task={t} tz={tz} userFirst={first} showProject plain={plain} onClick={() => open(t)} />;
  // Open tickets are grouped by what to do first.
  const labels: Record<DueGroup, string> = { overdue: "Overdue", today: "Due today", new: "New, no ETA yet", later: "Later", waiting: `Waiting on ${first}` };
  const groups = DUE_ORDER.map((key) => ({ key, rows: sets.open.filter((t) => ticketDue(t, tz, first).group === key) })).filter((g) => g.rows.length);
  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Tickets</h1>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setLogging(true)}>
          Log a request from {first}
        </Button>
      </div>
      <NewTicketDialog
        open={logging}
        onClose={() => setLogging(false)}
        projectId=""
        projects={(projects.data ?? []).filter((p) => !p.archived_at)}
        userName={nav.agent.name}
        onCreated={(t) => {
          reload(true);
          nav.refreshCounts();
          open(t);
        }}
      />
      <Tabs
        className="mt-4"
        value={filter}
        onChange={setFilter}
        tabs={[
          { key: "open", label: "Open", count: sets.open.length },
          { key: "suggested", label: "Suggested", count: sets.suggested.length },
          { key: "delivered", label: "Delivered" },
          { key: "all", label: "All" },
        ]}
      />
      {rows.length === 0 ? (
        <Card className="mt-4">
          <Empty icon={<ClipboardList className="h-5 w-5" />} title={filter === "open" ? "No open tickets" : filter === "suggested" ? "Nothing suggested" : filter === "delivered" ? "Nothing delivered yet" : "No tickets yet"} />
        </Card>
      ) : filter === "open" ? (
        <div className="mt-4 space-y-5">
          {groups.map((g) => (
            <section key={g.key}>
              <h2 className={cx(heading, "mb-1.5", g.key === "overdue" && "!text-bad")}>
                {labels[g.key]}
                <span className="ml-1.5 font-normal tabular-nums text-ink-3">{g.rows.length}</span>
              </h2>
              <TicketList>{g.rows.map((t) => row(t, g.key === "new" || g.key === "waiting"))}</TicketList>
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <TicketList>{rows.map((t) => row(t, filter === "suggested"))}</TicketList>
        </div>
      )}
    </div>
  );
}
