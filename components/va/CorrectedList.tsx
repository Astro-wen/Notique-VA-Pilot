"use client";
import { useEffect, useState } from "react";
import { rpc } from "@/lib/client/api";
import { dateOnly, inSentence } from "@/lib/client/format";
import type { CorrectedNotes } from "@/lib/types";
import { Button, ErrorNote, Spinner } from "../ui";

/** The notes behind "Edited" or "Declined" in Quality review. Each opens its conversation. */
export function CorrectedList({ agentId, tz, range, verdict, onOpen }: { agentId: string; tz: string; range: "week" | "all"; verdict: "edited" | "declined"; onOpen: (eventId: string) => void }) {
  const [data, setData] = useState<CorrectedNotes | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(had: CorrectedNotes["notes"]) {
    setBusy(true);
    setFailed(null);
    try {
      const page = await rpc<CorrectedNotes>("vaCorrected", { agent_id: agentId, range, verdict, from: had.length });
      setData({ ...page, notes: [...had, ...page.notes] });
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load([]);
    // The parent gives another key for another list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const same = data && !data.more ? data.same_words : 0;
  return (
    <div className="border-b border-line pb-2">
      {!data && busy ? <Spinner /> : null}
      {data?.notes.length ? (
        <ul className="divide-y divide-line">
          {data.notes.map((n) => (
            <li key={n.id}>
              <button className="btn -mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-2.5 text-left text-sm [overflow-wrap:anywhere] hover:bg-[#fafafa]" onClick={() => onOpen(n.event_id)}>
                {verdict === "edited" ? (
                  <>
                    <span className="block text-ink-2">Was: {n.was}</span>
                    <span className="block">Now: {n.now}</span>
                  </>
                ) : (
                  <span className="block">{n.was}</span>
                )}
                <span className="mt-0.5 block text-[13px] tabular-nums text-ink-3">{`${n.client}, ${n.title}, ${inSentence(dateOnly(n.occurred_at, tz))}`}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {same ? <p className="py-2 text-[13px] tabular-nums text-ink-3">{`${same}${data?.notes.length ? " more" : ""} ${same === 1 ? "was" : "were"} edited without changing the words.`}</p> : null}
      {failed ? <ErrorNote className="my-2" message={failed} onRetry={() => void load(data?.notes ?? [])} /> : null}
      {data?.more && !failed ? (
        <Button size="sm" variant="ghost" className="-ml-3" busy={busy} onClick={() => void load(data.notes)}>
          Show more
        </Button>
      ) : null}
    </div>
  );
}
