/* The deal status as text, for "Copy deal status". */
import { dayName, followUpText, noteDay, plainDate, toLocalInput } from "@/lib/client/format";
import { asNow, keptDayIsOver } from "@/lib/client/promises";
import { PROFILE_GROUPS, SECTION_TAGS, type Fact, type Section } from "@/lib/types";
import { criterion, reworded } from "./criterion";

/** Items in reading order inside a section: must haves before nice to haves, her promises first, and what a home is before what was thought of it. */
export function ordered(rows: Fact[], sections: Section[]): Fact[] {
  const rank = (f: Fact) => {
    const tags = SECTION_TAGS[f.section] ?? [];
    const t = f.tag ? tags.indexOf(f.tag) : -1;
    return sections.indexOf(f.section) * 100 + (t === -1 ? 50 : f.section === "needs" ? [0, 2, 1][t] : f.section === "properties" ? (t + 1) % tags.length : t);
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** Rows under the title that `by` gives them, begun with a capital, each title where it first comes up, and "Other" for a row without one. */
export function underTitles(rows: Fact[], by: (f: Fact) => string | null | undefined): { title: string | null; rows: Fact[] }[] {
  const blocks: { title: string; rows: Fact[] }[] = [];
  for (const f of rows) {
    const title = by(f)?.trim() || "Other";
    const block = blocks.find((b) => b.title.toLowerCase() === title.toLowerCase());
    if (block) block.rows.push(f);
    else blocks.push({ title: title[0].toUpperCase() + title.slice(1), rows: [f] });
  }
  return blocks;
}

/** What the User was asked about a note and what she said, for a note she answered in her own words. */
const answerText = (f: Fact, userFirst: string) => (f.answer ? `${/[.?!]$/.test(f.statement.trim()) ? "" : "."}${f.answer.question ? ` ${f.answer.question.trim()}` : ""} ${userFirst} answered: ${f.answer.text}` : "");

/** What the screen says beside the sentence and nobody could know without it: how firm a criterion is, and which home a note is about. */
function before(f: Fact): string {
  const firm = criterion(f);
  if (firm) return `${firm}: `;
  if (f.section !== "properties") return "";
  const home = f.subject?.trim() ?? "";
  // "412 Fir St in Shoreline" names "412 Fir St, Shoreline": the number and the first word of the street are enough.
  const short = /^\d+\w*\s+(?:[NSEW]{1,2}\.?\s+)?[^\s,]+/i.exec(home)?.[0] ?? home;
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const named = !home || words(f.statement).includes(words(short));
  const out = f.tag === "Ruled out" && !/\brul(?:e|es|ed|ing)\b[^.]*\bout\b/i.test(f.statement) && !reworded(f);
  return named ? (out ? "Ruled out: " : "") : `${home}${out ? ", ruled out" : ""}: `;
}

/** It is pasted and read on another day, so it has the date and never "Today". */
export function profileNote(clientName: string, facts: Fact[], verified: { at: string; by: string } | null, tz?: string, userFirst = "User"): string {
  const lines: string[] = [`${clientName}: deal status`];
  if (verified) lines.push(`Verified by ${verified.by}, ${dayName(toLocalInput(verified.at, tz).slice(0, 10))}`);
  for (const g of PROFILE_GROUPS) {
    const rows = ordered(facts.filter((f) => g.sections.includes(f.section)), g.sections);
    if (rows.length === 0) continue;
    lines.push("", `${g.label}:`);
    rows.forEach((row, i) => {
      const f = keptDayIsOver(row.follow_up_date, row.statement_parts, toLocalInput(row.event_occurred_at ?? row.created_at, tz).slice(0, 10)) ? { ...row, follow_up_date: null } : row;
      const follow = f.follow_up_date && f.section === "next_steps" && !f.follow_up_condition ? ` (${noteDay(f, false, plainDate(f.follow_up_date)).replace(/^[A-Z]/, (c) => c.toLowerCase())})` : f.follow_up_condition ? ` (${followUpText(f.follow_up_date ? plainDate(f.follow_up_date) : null, f.follow_up_condition).replace(/^[A-Z]/, (c) => c.toLowerCase())})` : f.follow_up_date ? ` (follow up ${plainDate(f.follow_up_date)})` : "";
      lines.push(`${i + 1}. ${before(f)}${f.statement_parts ? asNow(f.statement_parts) : f.statement}${follow}${answerText(f, userFirst)}${f.unverified ? " (unverified)" : ""}`);
    });
  }
  return lines.join("\n");
}
