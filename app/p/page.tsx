"use client";
import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { rpc } from "@/lib/client/api";
import { dateOnly, followUpText, noteDay, plainDate, projectLine } from "@/lib/client/format";
import { PROFILE_GROUPS, SECTION_TAGS, type Fact, type Section, type ShareView } from "@/lib/types";
import { tagLabel } from "@/components/DealFacts";
import { Badge, Button, Empty, Logo, Spinner, useLoad } from "@/components/ui";

/** A date written out, the way a letter would, on the calendar of the person who shared the page. */
function longDate(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "long", day: "numeric", year: "numeric" }).format(new Date(iso));
}

/** Reading order inside a section: must haves before nice to haves, and what a home is before what was thought of it. */
function ordered(rows: Fact[], sections: Section[]): Fact[] {
  const rank = (f: Fact) => {
    const tags = SECTION_TAGS[f.section] ?? [];
    const t = f.tag ? tags.indexOf(f.tag) : -1;
    const within = t === -1 ? 50 : f.section === "needs" ? [0, 2, 1][t] : f.section === "properties" ? (t + 1) % tags.length : t;
    return sections.indexOf(f.section) * 100 + within;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** Labels that only repeat the heading they sit under. */
const QUIET = new Set(["Budget", "Financing", "Detail", "Other"]);

/** One checked statement. Someone outside reads the statement itself, not who filed it or where it came from. */
function Statement({ fact, agent, plain }: { fact: Fact; agent: string; plain?: boolean }) {
  const who = fact.section === "next_steps" ? (fact.tag === "User" ? fact.subject || agent : fact.subject) : null;
  const label = plain
    ? null
    : fact.section === "next_steps"
      ? // "Jarvis will send the list" already names who promised.
        who && !fact.statement.toLowerCase().startsWith(who.toLowerCase())
        ? `${who} promised`
        : null
      : fact.section === "questions"
        ? tagLabel(fact)
        : fact.tag && !QUIET.has(fact.tag)
          ? fact.tag
          : null;
  const due = fact.section === "next_steps" && fact.follow_up_date && !fact.follow_up_condition ? noteDay(fact) : followUpText(fact.follow_up_date ? plainDate(fact.follow_up_date) : null, fact.follow_up_condition);
  const before = fact.change_type === "changed" && fact.changed_from ? `Before: ${fact.changed_from}` : "";
  return (
    <li className="py-3">
      <p className="text-[15px] leading-relaxed [overflow-wrap:anywhere]">{fact.statement}</p>
      {label || due || before ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums text-ink-2">
          {label ? <Badge>{label}</Badge> : null}
          {due ? <span>{due}</span> : null}
          {before ? <span className="[overflow-wrap:anywhere]">{before}</span> : null}
        </div>
      ) : null}
    </li>
  );
}

function Shared() {
  const token = useSearchParams().get("t") ?? "";
  // A link that was turned off or has run out is an answer, not a failure.
  const { data, error, loading, reload } = useLoad<ShareView | "gone">(
    () =>
      token
        ? rpc<ShareView>("shareView", { token }).catch((err) => {
            if ([400, 404, 410].includes((err as { status?: number }).status ?? 0)) return "gone" as const;
            throw err;
          })
        : Promise.resolve("gone" as const),
    [token],
  );
  const view = data && data !== "gone" ? data : null;
  const name = view?.project.client_name;
  useEffect(() => {
    if (name) document.title = name;
  }, [name]);
  const tz = view?.timezone || "America/Los_Angeles";
  const agent = view?.agentName.split(" ")[0] ?? "";

  return (
    <div className="min-h-screen bg-white sm:bg-page">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-14 max-w-2xl items-center px-5 sm:px-4">
          <Logo />
        </div>
      </header>
      <main className="mx-auto max-w-2xl sm:px-4 sm:py-8">
        {loading && !data ? <Spinner /> : null}
        {data === "gone" ? <Empty title="This page is no longer available" body="Ask the person who sent it for a new link." /> : null}
        {error && !data ? (
          <Empty
            title="This page did not load"
            body="Check your connection and try again."
            action={
              <Button variant="primary" onClick={() => reload()}>
                Try again
              </Button>
            }
          />
        ) : null}
        {view ? (
          <>
            <article className="bg-white px-5 py-6 sm:rounded-xl sm:border sm:border-line sm:px-8 sm:py-8">
              <h1 className="text-2xl font-semibold leading-tight [overflow-wrap:anywhere]">{view.project.client_name}</h1>
              <p className="mt-1 text-sm text-ink-2">{projectLine(view.project)}</p>
              <div className="mt-4 space-y-1 text-[13px] tabular-nums">
                {view.lastVerified ? (
                  <p className="flex items-center gap-1.5 text-ok">
                    <BadgeCheck className="h-4 w-4 shrink-0" aria-hidden />
                    Verified {view.lastVerified.by ? `by ${view.lastVerified.by.split(" ")[0]} ` : ""}on {longDate(view.lastVerified.at, tz)}
                  </p>
                ) : null}
                <p className="text-ink-3">Prepared for {view.agentName}</p>
              </div>

              {view.facts.length === 0 ? <p className="mt-6 border-t border-line pt-5 text-sm text-ink-2">Nothing has been verified yet.</p> : null}
              {PROFILE_GROUPS.map((g) => {
                const rows = ordered(
                  view.facts.filter((f) => g.sections.includes(f.section)),
                  g.sections,
                );
                if (rows.length === 0) return null;
                // Properties read best one home at a time, and criteria by how firm they are.
                const by = g.key === "properties" ? (f: Fact) => f.subject?.trim() ?? "" : g.key === "needs" ? (f: Fact) => f.tag ?? "" : null;
                const blocks: { title: string | null; rows: Fact[] }[] = [];
                if (by && rows.some((f) => by(f))) {
                  for (const f of rows) {
                    const title = by(f) || "Other";
                    const block = blocks.find((b) => b.title?.toLowerCase() === title.toLowerCase());
                    if (block) block.rows.push(f);
                    else blocks.push({ title, rows: [f] });
                  }
                } else blocks.push({ title: null, rows });
                return (
                  <section key={g.key} className="mt-6 border-t border-line pt-5">
                    <h2 className="text-[15px] font-semibold">{g.label}</h2>
                    {blocks.map((b, i) => (
                      <div key={b.title ?? i} className={b.title ? "pt-3" : undefined}>
                        {b.title ? <h3 className="text-[13px] font-semibold text-ink-2">{b.title}</h3> : null}
                        <ul className="divide-y divide-line">
                          {b.rows.map((f) => (
                            <Statement key={f.id} fact={f} agent={agent} plain={g.key === "needs" && !!b.title} />
                          ))}
                        </ul>
                      </div>
                    ))}
                  </section>
                );
              })}

              {view.events.length ? (
                <section className="mt-6 border-t border-line pt-5">
                  <h2 className="text-[15px] font-semibold">Conversations</h2>
                  <ul className="divide-y divide-line">
                    {view.events.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
                        <span className="text-sm [overflow-wrap:anywhere]">{e.title}</span>
                        <span className="text-[13px] tabular-nums text-ink-3">{dateOnly(e.occurred_at, tz)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </article>
            <p className="px-5 py-6 text-center text-xs tabular-nums text-ink-3">This page is available until {longDate(view.expires_at, tz)}.</p>
          </>
        ) : null}
      </main>
    </div>
  );
}

export default function SharePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Shared />
    </Suspense>
  );
}
