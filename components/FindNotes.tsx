"use client";
import { useState } from "react";
import { hasWords } from "@/lib/client/words";
import { PROFILE_GROUPS, type Fact } from "@/lib/types";
import { FactRow, stillIn } from "./DealFacts";
import { Card, Input } from "./ui";

/** A search is offered from this many notes on. */
const MANY = 10;

/** What a note says without its quotes being open. */
const said = (f: Fact) => [f.statement, f.subject, f.answer?.text].filter(Boolean).join(" ");
const behind = (f: Fact) => [f.answer?.question, ...f.evidence.map((e) => e.quote)].filter(Boolean).join(" ");

/**
 * A field that looks through the notes of a client, also the earlier ones, the answers and the quotes. What it finds
 * takes the place of `children`, which keep their state underneath.
 */
export function FindNotes({ notes, earlier, tz, asUser, userName, children }: { notes: Fact[]; earlier: Fact[]; tz?: string; asUser?: boolean; userName?: string; children: React.ReactNode }) {
  const [find, setFind] = useState("");
  const all = [...new Map([...earlier, ...notes].map((f) => [f.id, f])).values()];
  const many = all.length >= MANY;
  const words = many ? find.trim() : "";
  const old = new Set(earlier.map((f) => f.id));
  const now = new Set(notes.map((f) => f.id));
  // What stands now comes before what stood earlier.
  const found = words ? all.filter((f) => hasWords(`${said(f)} ${behind(f)}`, words)).sort((a, b) => Number(!now.has(a.id)) - Number(!now.has(b.id))) : [];
  const small = "text-[13px] text-ink-3 pointer-coarse:text-sm [overflow-wrap:anywhere]";
  return (
    <div className="space-y-4">
      {many ? <Input type="search" aria-label="Find in the notes" placeholder="Find in the notes" autoComplete="off" enterKeyHint="search" value={find} onChange={(e) => setFind(e.target.value)} /> : null}
      {words && found.length === 0 ? (
        <p className="px-1 text-sm text-ink-2 [overflow-wrap:anywhere]" role="status">
          Nothing in the notes about &quot;{words}&quot;.
        </p>
      ) : null}
      {PROFILE_GROUPS.map((g) => {
        const rows = found.filter((f) => g.sections.includes(f.section));
        if (rows.length === 0) return null;
        return (
          <Card key={g.key} className="px-4 pt-3">
            <h3 className="text-sm font-semibold">{g.label}</h3>
            <div className="divide-y divide-line">
              {rows.map((f) => {
                const about = [g.key === "properties" ? f.subject : null, old.has(f.id) && !now.has(f.id) ? "Earlier note" : null].filter(Boolean).join(", ");
                // Found only in what was said: then the quote is open.
                const inQuote = !hasWords(said(f), words);
                return (
                  <div key={`${f.id}:${inQuote}`}>
                    {about ? <p className={`-mb-2 pt-3 ${small}`}>{about}</p> : null}
                    <FactRow fact={f} tz={tz} asUser={asUser} userName={userName} still={asUser ? stillIn(f, notes, tz) : null} opened={inQuote} />
                  </div>
                );
              })}
            </div>
          </Card>
        );
      })}
      <div className="space-y-4" hidden={!!words}>
        {children}
      </div>
    </div>
  );
}
