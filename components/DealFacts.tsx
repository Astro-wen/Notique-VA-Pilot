"use client";
import { useState } from "react";
import { BadgeCheck, CalendarClock, Check, ChevronDown, CircleDashed, Quote } from "lucide-react";
import { saysAgain } from "@/lib/client/figures";
import { clock, dateOnly, dayName, followUpText, inSentence, oldDay, plainDate } from "@/lib/client/format";
import { OPEN_SECTIONS, PROFILE_GROUPS, SECTION_TAGS, type Fact, type Section } from "@/lib/types";
import { AnswerRow, useAnswered } from "./InPlace";
import { Badge, Button, Fold, cx } from "./ui";

const TAG_TONE: Record<string, "neutral" | "ok" | "accent" | "bad" | "warn"> = {
  "Deal breaker": "bad",
  Liked: "ok",
  Disliked: "bad",
  Concern: "warn",
  "Ruled out": "bad",
  Pays: "accent",
  "Can veto": "warn",
  Deadline: "warn",
};

/** The short label on an item. Commitments say who made the promise, and work asked of the assistant who asked. `user` is the User's name, for the VA. */
export function tagLabel(fact: Fact, asUser?: boolean, user?: string | null): string | null {
  if (fact.section === "next_steps") {
    if (fact.tag === "User") return asUser ? "You promised" : `${fact.subject || "User"} promised`;
    if (fact.tag === "Request") return asUser ? "You asked" : `${user?.split(" ")[0] || "User"} asked`;
    if (fact.tag === "Client") return `${fact.subject || "Client"} promised`;
    return fact.subject ? `${fact.subject} promised` : null;
  }
  if (fact.section === "questions") return "Open question";
  return fact.tag ?? null;
}

/**
 * `sourced` is for a note under a heading that already names its conversation: only the quote is left to open.
 * The User reads "Unverified" on a note only with `mixed`, when others beside it are checked, and never "Verified".
 */
export function FactRow({ fact, tz, action, asUser, userName, sourced, mixed = true, change }: { fact: Fact; tz?: string; action?: React.ReactNode; asUser?: boolean; userName?: string; sourced?: boolean; mixed?: boolean; /** The line of its request that says what changed, for the User. */ change?: string | null }) {
  const [open, setOpen] = useState(false);
  const label = tagLabel(fact, asUser, userName);
  const user = fact.verified_by_name?.split(" ")[0] ?? "User";
  const when = fact.event_occurred_at ? dateOnly(fact.event_occurred_at, tz) : "";
  const old = asUser && !fact.follow_up_condition ? oldDay(fact, change, tz) : null;
  const changed = fact.change_type === "changed" && !saysAgain(fact);
  return (
    // On a phone the action sits under the note, so the note keeps the full width.
    <div className="py-3 sm:flex sm:items-start sm:gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium leading-snug">
          {old ? (
            <>
              {fact.statement.slice(0, old.start)}
              <s className="text-ink-3">{fact.statement.slice(old.start, old.end)}</s>
              {fact.statement.slice(old.end)}
            </>
          ) : (
            fact.statement
          )}
        </p>
        {label || changed ? (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {label ? <Badge tone={TAG_TONE[fact.tag ?? ""] ?? (fact.section === "next_steps" && (fact.tag === "User" || fact.tag === "Request") ? "accent" : "neutral")}>{label}</Badge> : null}
            {changed ? (
              <Badge tone="warn" className="!whitespace-normal">
                {fact.changed_from ? `Changed from ${fact.changed_from}` : "Updated"}
              </Badge>
            ) : null}
          </div>
        ) : null}
        {fact.follow_up_date || fact.follow_up_condition ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums text-ink-2">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-ink-3" />
            {old && fact.follow_up_date ? `Now due ${dayName(fact.follow_up_date)}` : fact.section === "next_steps" && fact.follow_up_date && !fact.follow_up_condition ? `Due ${plainDate(fact.follow_up_date)}` : followUpText(fact.follow_up_date ? plainDate(fact.follow_up_date) : null, fact.follow_up_condition)}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {fact.evidence.length ? (
            // One line, however long the conversation's name is. The name gives way, the date stays.
            <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="btn inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-line px-2.5 text-xs text-accent hover:bg-accent-soft">
              <Quote className="h-3 w-3 shrink-0" />
              <span className="truncate">{sourced ? "Quote" : (fact.event_title ?? "Source")}</span>
              {when && !sourced ? <span className="shrink-0 tabular-nums text-ink-3">{when}</span> : null}
              <ChevronDown className={cx("h-3 w-3 shrink-0 transition-transform", open && "rotate-180")} />
            </button>
          ) : fact.event_title && !sourced ? (
            <span className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-line px-2.5 text-xs text-ink-2">
              <span className="truncate">{fact.event_title}</span>
              {when ? <span className="shrink-0 tabular-nums text-ink-3">{when}</span> : null}
            </span>
          ) : null}
          {fact.unverified && fact.confirmed_by_user ? (
            // The user put this one right before the assistant checked the conversation.
            <span className="inline-flex items-center gap-1 text-xs text-ok">
              <BadgeCheck className="h-3.5 w-3.5" />
              {asUser ? "Corrected by you" : `Corrected by ${user}`}
            </span>
          ) : fact.unverified && asUser ? (
            mixed ? <span className="text-xs text-ink-3">Unverified</span> : null
          ) : fact.unverified ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
              <CircleDashed className="h-3.5 w-3.5" />
              {fact.unsure ? "Unverified, less certain" : "Unverified"}
            </span>
          ) : fact.verdict !== "insufficient" && (!asUser || fact.confirmed_by_user) ? (
            <span className="inline-flex items-center gap-1 text-xs text-ok">
              <BadgeCheck className="h-3.5 w-3.5" />
              {fact.confirmed_by_user ? (asUser ? "Confirmed by you" : `Confirmed by ${user}`) : `Verified${fact.verified_by_name ? ` by ${fact.verified_by_name.split(" ")[0]}` : ""}`}
            </span>
          ) : null}
        </div>
        <Fold open={open} enter>
          <div className="space-y-1.5 pt-2">
            {fact.evidence.map((ev, i) => (
              <blockquote key={i} className="rounded-lg bg-page px-3 py-2 text-[13px] text-ink-2">
                <span className="font-medium text-ink">{ev.speaker}</span>
                {ev.start_ms !== null ? <span className="ml-1.5 font-mono text-xs text-ink-3">{clock(ev.start_ms)}</span> : null}
                <span className="block">{ev.quote}</span>
              </blockquote>
            ))}
          </div>
        </Fold>
      </div>
      {action ? <div className="mt-2.5 shrink-0 sm:mt-0">{action}</div> : null}
    </div>
  );
}

/** Work the User asked for is done once its ticket is delivered. A promise still has to reach the client. */
const isDelivered = (f: Fact) => f.tag === "Request" && !!f.work_delivered_at;

/** Items in reading order inside a section: by label, so must-haves come before nice-to-haves and the user's promises first. */
function ordered(rows: Fact[], sections: Section[]): Fact[] {
  const rank = (f: Fact) => {
    const tags = SECTION_TAGS[f.section] ?? [];
    const t = f.tag ? tags.indexOf(f.tag) : -1;
    return sections.indexOf(f.section) * 100 + (t === -1 ? 50 : f.section === "needs" ? [0, 2, 1][t] : t);
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/**
 * The client profile grouped by section. Shared by the VA profile, the user view, and the share page.
 * With `resolveInPlace` an open item is closed where it stands: the row gives way to one line with Undo.
 * With `collapsible` the sections open on demand.
 * `mixed` is false when the page already says, once, that nothing here is checked yet.
 */
export function DealFacts({
  facts,
  tz,
  onResolve,
  resolveInPlace,
  asUser,
  userName,
  collapsible,
  mixed,
  changes,
}: {
  facts: Fact[];
  tz?: string;
  onResolve?: (fact: Fact) => void;
  /** Closes the item, or with `undo` opens it again, and resolves once the page shows it. Throws with a sentence for the person. */
  resolveInPlace?: (fact: Fact, undo: boolean) => Promise<unknown>;
  asUser?: boolean;
  /** The User's name, for the VA: "Morgan asked". */
  userName?: string;
  collapsible?: boolean;
  mixed?: boolean;
  /** For the User: the line of the request of a promise that says what changed, by note. */
  changes?: Map<string, string | null>;
}) {
  const answered = useAnswered(facts);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const unanswered = new Set(answered.open.map((f) => f.id));

  async function close(fact: Fact) {
    if (!resolveInPlace) return;
    setBusy(fact.id);
    setFailed(null);
    answered.hold(fact);
    try {
      await resolveInPlace(fact, false);
      answered.settle(fact.id, fact.section === "next_steps" ? "Marked done." : "Marked resolved.", () => resolveInPlace(fact, true));
    } catch (err) {
      answered.release(fact.id);
      setFailed({ id: fact.id, message: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {PROFILE_GROUPS.map((g) => {
        const rows = ordered(answered.list.filter((f) => g.sections.includes(f.section)), g.sections);
        if (rows.length === 0) return null;
        const count = rows.filter((f) => unanswered.has(f.id)).length;
        const unchecked = rows.filter((f) => f.unverified && !f.confirmed_by_user).length;
        const isOpen = chosen[g.key] ?? !collapsible;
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
        // The user reads it once, on the note itself.
        const mark = unchecked && !asUser ? <span className="text-xs text-warn">{unchecked === rows.length ? "Unverified" : `${unchecked} unverified`}</span> : null;
        // One conversation behind all of them is named once, above the notes.
        const [first] = rows;
        const source = asUser && rows.length > 1 && first.event_title && rows.every((f) => f.event_id === first.event_id) ? `From ${first.event_title}${first.event_occurred_at ? `, ${inSentence(dateOnly(first.event_occurred_at, tz))}` : ""}` : null;
        const notes = blocks.map((b, i) => (
          <div key={b.title ?? i} className={cx(b.title && "pt-3")}>
            {b.title ? <div className="text-[13px] font-semibold text-ink">{b.title}</div> : null}
            <div className="divide-y divide-line">
              {b.rows.map((f) => {
                const canClose = !f.unverified && OPEN_SECTIONS.includes(f.section);
                const say = f.section === "next_steps" ? "Mark done" : "Mark resolved";
                if (!resolveInPlace)
                  return (
                    <FactRow
                      key={f.id}
                      fact={f}
                      tz={tz}
                      asUser={asUser}
                      sourced={!!source}
                      mixed={mixed}
                      change={changes?.get(f.id)}
                      action={
                        onResolve && canClose ? (
                          <Button size="sm" variant="ghost" onClick={() => onResolve(f)}>
                            {say}
                          </Button>
                        ) : null
                      }
                    />
                  );
                return (
                  <AnswerRow key={f.id} answered={answered} row={f}>
                    {(held) => (
                      <>
                        <FactRow
                          fact={f}
                          tz={tz}
                          asUser={asUser}
                          userName={userName}
                          sourced={!!source}
                          mixed={mixed}
                          change={changes?.get(f.id)}
                          action={
                            !asUser && isDelivered(f) ? (
                              <span className="inline-flex min-h-8 items-center gap-1.5 text-[13px] tabular-nums text-ok">
                                <Check className="h-3.5 w-3.5" aria-hidden />
                                Delivered {inSentence(dateOnly(f.work_delivered_at, tz))}
                              </span>
                            ) : canClose ? (
                              <Button size="sm" busy={busy === f.id} disabled={held} onClick={() => void close(f)}>
                                {say}
                              </Button>
                            ) : null
                          }
                        />
                        {failed?.id === f.id ? (
                          <p role="alert" className="-mt-1 pb-3 text-[13px] text-bad">
                            {failed.message}
                          </p>
                        ) : null}
                      </>
                    )}
                  </AnswerRow>
                );
              })}
            </div>
          </div>
        ));
        const body = (
          <>
            {source ? <p className="text-[13px] tabular-nums text-ink-3">{source}</p> : null}
            {notes}
          </>
        );
        return (
          <section key={g.key} id={`section-${g.key}`} className="scroll-mt-20 rounded-xl border border-line bg-white">
            {collapsible ? (
              <>
                <h3>
                  <button className="btn flex min-h-11 w-full items-center gap-2 rounded-xl px-4 py-2.5 text-left" aria-expanded={isOpen} onClick={() => setChosen((c) => ({ ...c, [g.key]: !isOpen }))}>
                    <span className="min-w-0 flex-1 text-sm font-semibold">
                      {g.label}
                      <span className="ml-2 text-[13px] font-normal tabular-nums text-ink-3">{count}</span>
                    </span>
                    {mark}
                    <ChevronDown className={cx("h-4 w-4 shrink-0 text-ink-3 transition-transform", isOpen && "rotate-180")} aria-hidden />
                  </button>
                </h3>
                <Fold open={isOpen} enter>
                  <div className="px-4">{body}</div>
                </Fold>
              </>
            ) : (
              <div className="px-4 pt-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-semibold">{g.label}</h3>
                  {mark}
                </div>
                {body}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function profileNote(clientName: string, facts: Fact[], verified: { at: string; by: string } | null, tz?: string, userName?: string): string {
  const lines: string[] = [`${clientName}: deal status`];
  if (verified) lines.push(`Verified by ${verified.by} on ${dateOnly(verified.at, tz)}`);
  for (const g of PROFILE_GROUPS) {
    const rows = ordered(facts.filter((f) => g.sections.includes(f.section)), g.sections);
    if (rows.length === 0) continue;
    lines.push("", `${g.label}:`);
    rows.forEach((f, i) => {
      const label = tagLabel(f, false, userName);
      const follow = f.follow_up_date ? ` (follow up ${plainDate(f.follow_up_date)})` : f.follow_up_condition ? ` (follow up when ${f.follow_up_condition})` : "";
      lines.push(`${i + 1}. ${label ? `[${label}] ` : ""}${f.statement}${follow}${f.unverified ? " (unverified)" : ""}`);
    });
  }
  return lines.join("\n");
}
