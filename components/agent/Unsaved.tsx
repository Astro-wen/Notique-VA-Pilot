"use client";
import { useState } from "react";
import { Button, Card, Fold } from "../ui";

/** Words the User typed about a note that no box on the page can take any more. */
export interface UnsavedWords {
  id: string;
  words: string;
  /** What the note said, where that is known. */
  said: string | null;
  /** The note is not there any more. */
  gone: boolean;
}

const keyOf = (projectId: string) => `notique.unsaved.${projectId}`;
function read(projectId: string): UnsavedWords[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(keyOf(projectId)) ?? "[]");
    return Array.isArray(kept) ? (kept as UnsavedWords[]).filter((x) => typeof x?.id === "string" && typeof x.words === "string") : [];
  } catch {
    return [];
  }
}
const same = (a: UnsavedWords, b: UnsavedWords) => a.id === b.id && a.words === b.words;

/** Those words, kept on the device until they are sent or removed. */
export function useUnsaved(projectId: string) {
  const [list, setList] = useState(() => read(projectId));
  const change = (to: (all: UnsavedWords[]) => UnsavedWords[]) => {
    setList(to);
    try {
      const all = to(read(projectId));
      if (all.length) window.localStorage.setItem(keyOf(projectId), JSON.stringify(all));
      else window.localStorage.removeItem(keyOf(projectId));
    } catch {
      /* Storage can be full or switched off. Then the words last as long as the page. */
    }
  };
  return {
    list,
    add: (one: UnsavedWords) => change((all) => [...all.filter((x) => !same(x, one)), one]),
    drop: (one: UnsavedWords) => change((all) => all.filter((x) => !same(x, one))),
  };
}

/** What such words are asked with: the note as it was, and hers. */
export const askFor = (x: UnsavedWords) => ({ title: "Correct a note", details: x.said ? `The note says: ${x.said}\nIt should say: ${x.words}` : x.words });

export function Unsaved({ list, vaName, onAsk, onDrop }: { list: UnsavedWords[]; /** The assistant's first name. */ vaName: string | null; onAsk: (one: UnsavedWords) => void; onDrop: (one: UnsavedWords) => void }) {
  // A removed one folds away before the list drops it.
  const [leaving, setLeaving] = useState<UnsavedWords | null>(null);
  return list.map((x) => (
    <Fold key={`${x.id} ${x.words}`} open={leaving !== x} onGone={() => onDrop(x)}>
      <Card className="px-4 py-3">
        <h2 className="text-[15px] font-semibold">Not saved</h2>
        <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{x.words}</p>
        <p className="mt-1 text-[13px] text-ink-2 pointer-coarse:text-sm">{x.gone ? "This note no longer exists." : "This note was checked before you saved."}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onAsk(x)}>
            {x.gone || !vaName ? "New request" : `Ask ${vaName} to change it`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLeaving(x)}>
            Remove
          </Button>
        </div>
      </Card>
    </Fold>
  ));
}
