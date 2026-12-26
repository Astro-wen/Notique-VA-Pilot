"use client";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { dayText, toLocalInput } from "@/lib/client/format";
import type { ProjectListItem } from "@/lib/types";
import { Button, Card, SectionTitle } from "../ui";

/** Notes shown before "Show all". */
const SHOWN = 5;

/** What the notes of her clients say about today and the next seven days, on the User's home. Nothing when there is none. */
export function ComingUp({ projects, tz, onOpen }: { projects: ProjectListItem[]; tz?: string; onOpen: (projectId: string, noteId: string) => void }) {
  const [all, setAll] = useState(false);
  const notes = projects.flatMap((p) => (p.coming ?? []).map((n) => ({ ...n, project_id: p.id, client: p.client_name }))).sort((a, b) => a.day.localeCompare(b.day));
  if (notes.length === 0) return null;
  const today = toLocalInput(null, tz).slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const day = (ymd: string) => (ymd === today ? "Today" : ymd === tomorrow ? "Tomorrow" : dayText(ymd, today));
  const shown = all ? notes : notes.slice(0, SHOWN);
  return (
    <section className="mt-7">
      <SectionTitle>Coming up</SectionTitle>
      <Card className="mt-2 overflow-hidden">
        <ul className="divide-y divide-line">
          {shown.map((n) => (
            <li key={n.id}>
              <button className="btn flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-page" onClick={() => onOpen(n.project_id, n.id)}>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap gap-x-2 text-[13px] tabular-nums text-ink-2 pointer-coarse:text-sm">
                    <span className="font-semibold text-ink">{day(n.day)}</span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{n.client}</span>
                  </span>
                  <span className="mt-0.5 block text-sm leading-snug [overflow-wrap:anywhere] pointer-coarse:text-[15px]">{n.said ? `You said: ${n.text}` : n.text}</span>
                  {n.unverified ? <span className="mt-0.5 block text-[13px] text-ink-3">Not checked yet</span> : null}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {shown.length < notes.length ? (
          <div className="border-t border-line px-4 py-1.5">
            <Button variant="link" size="sm" onClick={() => setAll(true)}>
              Show all {notes.length}
            </Button>
          </div>
        ) : null}
      </Card>
    </section>
  );
}
