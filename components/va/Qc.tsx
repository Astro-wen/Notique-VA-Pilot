"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { FEEDBACK_LABEL, minutes } from "@/lib/client/format";
import type { QcResult } from "@/lib/types";
import { Card, ErrorNote, PageHeader, SectionTitle, Spinner, Tabs, cx, useLoad } from "../ui";
import type { VaNav } from "./Console";

type Range = "week" | "all";

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <Card className="px-4 py-3">
      <div className={cx("text-2xl tabular-nums", value === null ? "text-ink-3" : "font-semibold")}>{value ?? "None yet"}</div>
      <div className="text-[13px] text-ink-3">{label}</div>
    </Card>
  );
}

/** One line of a breakdown: the count and its share stand in their own columns, so a list reads down like a table. */
function Bar({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <div>
      <div className="flex items-baseline gap-3 text-[13px] tabular-nums">
        <span className="flex-1 text-ink-2">{label}</span>
        <span className={cx("font-semibold", value === 0 && "text-ink-3")}>{value}</span>
        <span className="w-10 text-right text-ink-3">{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-page">
        <div className="h-1.5 rounded-full bg-ink" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** A time in minutes. Less than half a minute is not "0 min": that reads as a fault. */
const span = (m: number | null) => (m === null ? null : m < 0.5 ? "Under 1 min" : minutes(m * 60000));

export function Qc({ nav }: { nav: VaNav }) {
  const [range, setRange] = useState<Range>("week");
  // Both ranges come in together, so switching between them is instant.
  const { data: both, error, loading, reload } = useLoad(
    async () => {
      const [week, all] = await Promise.all([rpc<QcResult>("vaQc", { agent_id: nav.agent.id, range: "week" }), rpc<QcResult>("vaQc", { agent_id: nav.agent.id, range: "all" })]);
      return { week, all };
    },
    [nav.agent.id],
  );
  const data = both?.[range];
  const v = data?.verdicts;
  const aiTotal = v ? v.approved + v.edited + v.declined + v.insufficient : 0;
  const fbTotal = data ? Object.values(data.feedback).reduce((a, b) => a + b, 0) : 0;
  const first = nav.agent.name.split(" ")[0];
  const when = range === "week" ? "this week" : "yet";
  const nothing = !!data && !data.eventsVerified && !aiTotal && !data.tasksDelivered && !fbTotal;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Quality review" />
      <Tabs
        className="mt-3"
        value={range}
        onChange={setRange}
        tabs={[
          { key: "week", label: "This week" },
          { key: "all", label: "All time" },
        ]}
      />
      {error && !both ? <ErrorNote className="mt-4" message={error} onRetry={() => reload()} /> : null}
      {loading && !both ? <Spinner /> : null}
      {nothing ? <p className="mt-4 text-sm text-ink-2">Nothing finished {when}.</p> : null}
      {data && v && !nothing ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Conversations verified" value={data.eventsVerified} />
            <Stat label="Average time per conversation" value={span(data.avgReviewMinutes)} />
            <Stat label="Time worked" value={data.totalMinutes === 0 && !data.eventsVerified && !data.tasksDelivered ? null : span(data.totalMinutes)} />
            <Stat label="Tickets delivered" value={data.tasksDelivered} />
            <Stat label="Delivered on time" value={data.onTimeRate === null ? null : `${data.onTimeRate}%`} />
            <Stat label="Average time on a ticket" value={span(data.avgTaskMinutes)} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card className="space-y-3 p-4">
              <SectionTitle count={aiTotal}>Notes checked</SectionTitle>
              {aiTotal === 0 ? (
                <p className="text-[13px] text-ink-3">No notes checked {when}.</p>
              ) : (
                <>
                  <Bar label="Approved as written" value={v.approved} total={aiTotal} />
                  <Bar label="Edited" value={v.edited} total={aiTotal} />
                  <Bar label="Declined" value={v.declined} total={aiTotal} />
                  <Bar label={`Asked ${first}`} value={v.insufficient} total={aiTotal} />
                </>
              )}
            </Card>
            <Card className="space-y-3 p-4">
              <SectionTitle count={fbTotal}>What {first} did with the work</SectionTitle>
              {fbTotal === 0 ? (
                <p className="text-[13px] text-ink-3">No tickets delivered {when}.</p>
              ) : (
                <>
                  {(["used_as_is", "edited", "not_used"] as const).map((k) => (
                    <Bar key={k} label={FEEDBACK_LABEL[k]} value={data.feedback[k]} total={fbTotal} />
                  ))}
                  {data.feedback.revision_requested ? <Bar label={FEEDBACK_LABEL.revision_requested} value={data.feedback.revision_requested} total={fbTotal} /> : null}
                  <Bar label="No answer yet" value={data.feedback.none} total={fbTotal} />
                </>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
