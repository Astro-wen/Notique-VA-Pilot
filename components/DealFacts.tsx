"use client";
import { useState } from "react";
import { BadgeCheck, CalendarClock, ChevronDown, Quote, Sparkles } from "lucide-react";
import { clock, dateOnly, plainDate, followUpText } from "@/lib/client/format";
import { OPEN_SECTIONS, PROFILE_GROUPS, SECTION_TAGS, type Fact, type Section } from "@/lib/types";
import { Badge, Button, cx } from "./ui";

const TAG_TONE: Record<string, "neutral" | "ok" | "accent" | "bad" | "warn" | "dark"> = {
  "Must have": "dark",
  "Deal breaker": "bad",
  Liked: "ok",
  Disliked: "bad",
  Concern: "warn",
  "Ruled out": "bad",
  "Decision maker": "dark",
  Pays: "accent",
  "Can veto": "warn",
  Deadline: "warn",
};

/** The short label on an item. Commitments say who made the promise. */
export function tagLabel(fact: Fact, asUser?: boolean): string | null {
  if (fact.section === "next_steps") {
    if (fact.tag === "User") return asUser ? "You promised" : `${fact.subject || "User"} promised`;
    if (fact.tag === "Client") return `${fact.subject || "Client"} promised`;
    return fact.subject ? `${fact.subject} promised` : null;
  }
  if (fact.section === "questions") return "Open question";
  return fact.tag ?? null;
}

export function FactRow({ fact, tz, action, asUser }: { fact: Fact; tz?: string; action?: React.ReactNode; asUser?: boolean }) {
  const [open, setOpen] = useState(false);
  const label = tagLabel(fact, asUser);
  return (
    <div className="py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium leading-snug">{fact.statement}</p>
          {label || fact.change_type === "changed" ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {label ? <Badge tone={TAG_TONE[fact.tag ?? ""] ?? (fact.section === "next_steps" && fact.tag === "User" ? "accent" : "neutral")}>{label}</Badge> : null}
              {fact.change_type === "changed" ? (
                <Badge tone="warn" className="!whitespace-normal">
                  {fact.changed_from ? `Changed from ${fact.changed_from}` : "Updated"}
                </Badge>
              ) : null}
            </div>
          ) : null}
          {fact.follow_up_date || fact.follow_up_condition ? (
            <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-ink-2">
              <CalendarClock className="h-3.5 w-3.5 text-ink-3" />
              {fact.section === "next_steps" && fact.follow_up_date && !fact.follow_up_condition ? `Due ${plainDate(fact.follow_up_date)}` : followUpText(fact.follow_up_date ? plainDate(fact.follow_up_date) : null, fact.follow_up_condition)}
            </p>
          ) : null}
        </div>
        {action}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {fact.evidence.length ? (
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-xs text-accent hover:bg-accent-soft">
            <Quote className="h-3 w-3" />
            {fact.event_title ?? "Source"}
            {fact.event_occurred_at ? `, ${dateOnly(fact.event_occurred_at, tz)}` : ""}
            <ChevronDown className={cx("h-3 w-3 transition-transform", open && "rotate-180")} />
          </button>
        ) : fact.event_title ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-full border border-line px-2.5 text-xs text-ink-2">
            {fact.event_title}
            {fact.event_occurred_at ? `, ${dateOnly(fact.event_occurred_at, tz)}` : ""}
          </span>
        ) : null}
        {fact.unverified ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-warn" title="Written by AI from your conversation. Your assistant has not checked it against what was said yet.">
            <Sparkles className="h-3.5 w-3.5" />
            {fact.unsure ? "Unverified, AI is not sure" : "Unverified"}
          </span>
        ) : fact.verdict !== "insufficient" ? (
          <span className="inline-flex items-center gap-1 text-xs text-ok">
            <BadgeCheck className="h-3.5 w-3.5" />
            {fact.confirmed_by_user ? (asUser ? "Confirmed by you" : `Confirmed by ${fact.verified_by_name?.split(" ")[0] ?? "the user"}`) : `Verified${fact.verified_by_name ? ` by ${fact.verified_by_name.split(" ")[0]}` : ""}`}
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 space-y-1.5">
          {fact.evidence.map((ev, i) => (
            <blockquote key={i} className="rounded-lg bg-page px-3 py-2 text-[13px] text-ink-2">
              <span className="font-medium text-ink">{ev.speaker}</span>
              {ev.start_ms !== null ? <span className="ml-1.5 font-mono text-xs text-ink-3">{clock(ev.start_ms)}</span> : null}
              <span className="block">{ev.quote}</span>
            </blockquote>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Items in reading order inside a section: by label, so must-haves come before nice-to-haves and the user's promises first. */
function ordered(rows: Fact[], sections: Section[]): Fact[] {
  const rank = (f: Fact) => {
    const tags = SECTION_TAGS[f.section] ?? [];
    const t = f.tag ? tags.indexOf(f.tag) : -1;
    return sections.indexOf(f.section) * 100 + (t === -1 ? 50 : f.section === "needs" ? [0, 2, 1][t] : t);
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** The client profile grouped by section. Shared by the VA profile, the user view, and the share page. */
export function DealFacts({ facts, tz, onResolve, asUser }: { facts: Fact[]; tz?: string; onResolve?: (fact: Fact) => void; asUser?: boolean }) {
  return (
    <div className="space-y-4">
      {PROFILE_GROUPS.map((g) => {
        const rows = ordered(facts.filter((f) => g.sections.includes(f.section)), g.sections);
        if (rows.length === 0) return null;
        const unchecked = rows.filter((f) => f.unverified).length;
        // Properties read best one home at a time.
        const blocks: { title: string | null; rows: Fact[] }[] = [];
        if (g.key === "properties") {
          for (const f of rows) {
            const title = f.subject?.trim() || "Other";
            const block = blocks.find((b) => b.title?.toLowerCase() === title.toLowerCase());
            if (block) block.rows.push(f);
            else blocks.push({ title, rows: [f] });
          }
        } else blocks.push({ title: null, rows });
        return (
          <section key={g.key} id={`section-${g.key}`} className="scroll-mt-4 rounded-xl border border-line bg-white px-4 pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-3">{g.label}</h3>
              {unchecked ? <span className="text-xs text-warn">{unchecked === rows.length ? "Unverified" : `${unchecked} unverified`}</span> : null}
            </div>
            {blocks.map((b, i) => (
              <div key={b.title ?? i} className={cx(b.title && "pt-3")}>
                {b.title ? <div className="text-[13px] font-semibold text-ink">{b.title}</div> : null}
                <div className="divide-y divide-line">
                  {b.rows.map((f) => (
                    <FactRow
                      key={f.id}
                      fact={f}
                      tz={tz}
                      asUser={asUser}
                      action={
                        onResolve && !f.unverified && OPEN_SECTIONS.includes(f.section) ? (
                          <Button size="sm" variant="ghost" onClick={() => onResolve(f)}>
                            {f.section === "next_steps" ? "Mark done" : "Mark resolved"}
                          </Button>
                        ) : null
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

export function profileNote(clientName: string, facts: Fact[], verified: { at: string; by: string } | null, tz?: string): string {
  const lines: string[] = [`${clientName}: deal profile from Notique`];
  if (verified) lines.push(`Verified by ${verified.by} on ${dateOnly(verified.at, tz)}`);
  for (const g of PROFILE_GROUPS) {
    const rows = ordered(facts.filter((f) => g.sections.includes(f.section)), g.sections);
    if (rows.length === 0) continue;
    lines.push("", `${g.label}:`);
    rows.forEach((f, i) => {
      const label = tagLabel(f);
      const follow = f.follow_up_date ? ` (follow up ${plainDate(f.follow_up_date)})` : f.follow_up_condition ? ` (follow up when ${f.follow_up_condition})` : "";
      lines.push(`${i + 1}. ${label ? `[${label}] ` : ""}${f.statement}${follow}${f.unverified ? " (unverified)" : ""}`);
    });
  }
  return lines.join("\n");
}
