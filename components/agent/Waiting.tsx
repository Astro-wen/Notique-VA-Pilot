"use client";
import { ChevronRight } from "lucide-react";
import { expectedOpen } from "@/lib/client/format";
import { asThing, expectedWork } from "@/lib/client/finished";
import { whoActed } from "@/lib/client/who";
import type { ProjectListItem, WaitingRow } from "@/lib/types";
import { RowTitle } from "../Amounts";
import { CHANGED_AFTER } from "../ChangedAfter";
import { Button, cx } from "../ui";
import { useStays } from "../wayBack";

/** Finished work of one client shown before "Show all". */
const SHOWN = 3;

/** What comes first across clients: a question, a message, work that was taken back, a cancelled request, a conversation nobody can read, a note to confirm, finished work. */
const ORDER = { question: 0, note: 0, wrote: 1, taken_back: 2, cancelled: 2, unread: 2, confirm: 3, ready: 4 };

/** The clients something waits on her for, the most pressing first. */
export function waitingClients(projects: ProjectListItem[]): ProjectListItem[] {
  const first = (p: ProjectListItem) => Math.min(...(p.waiting ?? []).map((r) => ORDER[r.kind]), p.to_confirm ? ORDER.confirm : 9);
  return projects.filter((p) => first(p) < 9).sort((a, b) => first(a) - first(b));
}

/** What waits on the User at one client, on her home page. Each line opens the thing itself: a request, or the notes on the client page. */
export function Waiting({ project, vaName, tz, onRequest, onNotes }: { project: ProjectListItem; /** Her assistant's first name. */ vaName: string | null; tz?: string | null; onRequest: (id: string) => void; /** With the question she tapped, or without one. */ onNotes: (id?: string) => void }) {
  const [all, setAll] = useStays(`all ready ${project.id}`, false);
  const rows = project.waiting ?? [];
  const ready = rows.filter((r) => r.kind === "ready");
  const shown = all ? ready : ready.slice(0, SHOWN);
  const who = (r: WaitingRow) => whoActed(r.by, vaName);
  const title = (r: WaitingRow) => <RowTitle title={r.text} parts={r.title_parts} />;
  const thing = (r: WaitingRow) => <RowTitle title={asThing(r.text)} parts={r.title_parts?.map((p, i) => (i || p.now !== undefined ? p : { ...p, text: asThing(p.text) }))} />;
  const say = (r: WaitingRow): [React.ReactNode, string?] =>
    r.kind === "unread" ? [`We could not read "${r.text}"`] : r.kind === "ready" ? [<>{r.no_file ? <>Done: {title(r)}</> : <>Ready: {thing(r)}</>}</>] : r.kind === "cancelled" || r.kind === "taken_back" ? [<>{who(r)} {r.kind === "cancelled" ? "cancelled" : "took back"}: {title(r)}</>] : [r.kind === "wrote" ? `${who(r)} wrote` : r.asker_left ? "A question for you" : `${who(r)} has a question`, r.text];
  // When it is expected is said here, as a request that asks stands nowhere else on home.
  const when = (r: WaitingRow) => {
    const due = r.request && expectedOpen(r.request, tz);
    return due ? { ...due, text: expectedWork(r.request!.title, due.text) } : undefined;
  };
  const lines: { key: string; words: [React.ReactNode, string?]; when?: { text: string; late: boolean; /** Read like a sentence, not like a date beside one. */ read?: boolean }; go: () => void }[] = [
    ...rows.filter((r) => r.kind !== "ready").map((r) => ({ key: r.id, words: say(r), when: when(r), go: () => (r.kind === "note" || r.kind === "unread" ? onNotes(r.id) : onRequest(r.id)) })),
    ...(project.to_confirm ? [{ key: "confirm", words: [`${project.to_confirm} ${project.to_confirm === 1 ? "note" : "notes"} to confirm`] as [string], go: () => onNotes() }] : []),
    ...shown.map((r) => ({ key: r.id, words: say(r), when: r.changed ? { text: CHANGED_AFTER, late: true, read: true } : undefined, go: () => onRequest(r.id) })),
  ];
  return (
    <li>
      {lines.map(({ key, words: [what, text], when, go }, i) => (
        <button key={key} className={cx("btn row-press flex w-full items-center gap-3 px-4 py-3 text-left", i > 0 && "min-h-11 !pt-1.5", i < lines.length - 1 && "!pb-1.5")} onClick={go}>
          <span className="min-w-0 flex-1">
            {i === 0 && !project.is_own ? <span className="mb-0.5 block [overflow-wrap:anywhere] text-read-lg font-semibold">{project.client_name}</span> : null}
            <span className="block text-read font-medium tabular-nums [overflow-wrap:anywhere]">{what}</span>
            {text ? <span className="mt-0.5 block text-read text-ink-2 [overflow-wrap:anywhere]">{text}</span> : null}
            {when ? <span className={cx("mt-0.5 block tabular-nums", when.read ? "text-read-sm-up" : "text-note-up", when.late ? "text-warn" : "text-ink-2")}>{when.text}</span> : null}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        </button>
      ))}
      {shown.length < ready.length ? (
        <div className="px-4 pb-1.5">
          <Button variant="link" size="sm" className="pointer-coarse:!h-11" onClick={() => setAll(true)}>
            Show all {ready.length}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
