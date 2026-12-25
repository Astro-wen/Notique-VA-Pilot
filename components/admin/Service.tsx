"use client";
import { rpc } from "@/lib/client/api";
import { serviceRows } from "@/lib/client/service";
import type { ServiceState } from "@/lib/types";
import { Card, cx, ErrorNote, SectionTitle, useLoad } from "@/components/ui";

/** The last section of Admin: did the jobs run, and what does the reading cost. */
export function Service() {
  const { data, error, reload } = useLoad(() => rpc<ServiceState>("adminService"), []);
  const rows = data ? serviceRows(data, Intl.DateTimeFormat().resolvedOptions().timeZone) : [];
  if (!rows.length && !error) return null;
  return (
    <>
      <SectionTitle className="mt-8">Service</SectionTitle>
      {rows.length ? (
        <Card className="mt-2">
          <dl className="divide-y divide-line">
            {rows.map((r) => (
              <div key={r.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
                <dt className="text-sm">{r.label}</dt>
                <dd className={cx("text-[13px] tabular-nums", r.warn ? "font-medium text-warn" : "text-ink-2")}>{r.text}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : (
        <ErrorNote className="mt-2" message={error ?? ""} onRetry={() => reload()} />
      )}
    </>
  );
}
