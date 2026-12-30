"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { FEEDBACK_LABEL, minutes } from "@/lib/client/format";
import type { QcResult } from "@/lib/types";
import { Card, ErrorNote, PageHeader, SectionTitle, Spinner, Tabs, cx, useLoad } from "../ui";
import type { VaNav } from "./Console";
import { CorrectedList } from "./CorrectedList";

type Range = "week" | "all";

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <Card className="px-4 py-3">
      <div className={cx("text-2xl tabular-nums", value === null ? "text-ink-3" : "font-semibold")}>{value ?? "None yet"}</div>
      <div className="text-[13px] text-ink-3">{label}</div>
    </Card>
  );
}

/** One line of a breakdown: the count and its share stand in their own columns, so a list reads down like a table. With onToggle it opens what it counts. */
function Bar({ label, value, total, open, onToggle }: { label: string; value: number; total: number; open?: boolean; onToggle?: () => void }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  const line = (
    <>
      <div className="flex items-baseline gap-3 text-[13px] tabular-nums">
        <span className="flex flex-1 items-center gap-1 text-ink-2">
          {label}
          {onToggle ? <ChevronRight className={cx("h-3.5 w-3.5 text-ink-3 turn", open && "rotate-90")} aria-hidden /> : null}
        </span>
        <span className={cx("font-semibold", value === 0 && "text-ink-3")}>{value}</span>
        <span className="w-10 text-right text-ink-3">{pct}%</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-black/5">
        <div className="h-1.5 rounded-full bg-ink" style={{ width: `${pct}%` }} />
      </div>
    </>
  );
  return onToggle ? (
    <button className="btn row-press -mx-2 -my-1 block w-[calc(100%+1rem)] rounded-md px-2 py-1 text-left" aria-expanded={!!open} onClick={onToggle}>
      {line}
    </button>
  ) : (
    <div>{line}</div>
  );
}

/** A time in minutes. Less than half a minute is not "0 min": that reads as a fault. */
const span = (m: number | null) => (m === null ? null : m < 0.5 ? "Under 1 min" : minutes(m * 60000));

export function Qc({ nav }: { nav: VaNav }) {
  // Back from a conversation, the page is as it was left.
  const params = useSearchParams();
  const [range, setRange] = useState<Range>(params.get("range") === "all" ? "all" : "week");
  const [open, setOpen] = useState(params.get("open"));
  // The address says what is open, so the button of the browser finds it again too.
  const address = params.toString();
  useEffect(() => {
    const now = new URLSearchParams(address);
    for (const [key, value] of [["range", range === "all" ? range : null], ["open", open]] as const) {
      if (value) now.set(key, value);
      else now.delete(key);
    }
    if (now.toString() !== address) window.history.replaceState(null, "", `?${now}`);
  }, [address, range, open]);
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
  const nothing = !!data && !data.eventsVerified && !aiTotal && !data.tasksDelivered && !fbTotal && data.totalMinutes === null;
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
      {loading && !both && !error ? <Spinner /> : null}
      {nothing ? <p className="mt-4 text-sm text-ink-2">Nothing finished {when}.</p> : null}
      {data && v && !nothing ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Conversations verified" value={data.eventsVerified} />
            <Stat label="Average time per conversation" value={span(data.avgReviewMinutes)} />
            <Stat label="Time worked" value={span(data.totalMinutes)} />
            <Stat label="Tickets delivered" value={data.tasksDelivered} />
            <Stat label="Delivered by the day needed" value={data.byDayRate === null ? null : `${data.byDayRate}%`} />
            <Stat label="Average time on a ticket" value={span(data.avgTaskMinutes)} />
          </div>
          <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
            <Card className="space-y-3 p-4">
              <SectionTitle count={aiTotal}>Notes checked</SectionTitle>
              {aiTotal === 0 ? (
                <p className="text-[13px] text-ink-3">No notes checked {when}.</p>
              ) : (
                <>
                  <Bar label="Approved as written" value={v.approved} total={aiTotal} />
                  {(["edited", "declined"] as const).map((k) => (
                    <div key={`${nav.agent.id}${range}${k}`}>
                      <Bar label={k === "edited" ? "Edited" : "Declined"} value={v[k]} total={aiTotal} open={open === k} onToggle={v[k] ? () => setOpen(open === k ? null : k) : undefined} />
                      {open === k && v[k] ? <CorrectedList agentId={nav.agent.id} tz={nav.agent.timezone} range={range} verdict={k} onOpen={(id) => nav.go("event", { id, from: "qc", range, open: k })} /> : null}
                    </div>
                  ))}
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
