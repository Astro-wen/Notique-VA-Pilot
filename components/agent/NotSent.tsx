"use client";
import { useEffect, useState } from "react";
import { didNotGo } from "@/lib/client/filesLeft";
import { dropNotSent, marksOf, notArrived, onNotSent, type NotSent as Lost } from "@/lib/client/notSent";
import { useSession } from "../Session";
import { Button } from "../ui";

/** How often it is looked at again: what was still at work on the server may have arrived, or may be missing for certain. */
const AGAIN_MS = 30_000;

/** What was sent with Add conversation and never arrived, with the way to add it again. On the page of a client only what was for that client. */
export function NotSent({ pid, nameOf, className, onAgain }: { pid?: string; nameOf?: (pid: string) => string | undefined; className?: string; onAgain: (lost: Lost) => void }) {
  const { me } = useSession();
  const user = me?.profile.id ?? "";
  const [lost, setLost] = useState<Lost[]>([]);
  useEffect(() => {
    if (!user) return;
    let newest = 0;
    const look = () => {
      const mine = ++newest;
      const kept = marksOf(user).map((m) => m.id);
      setLost((shown) => (shown.every((l) => kept.includes(l.id)) ? shown : shown.filter((l) => kept.includes(l.id))));
      void notArrived(user).then((found) => {
        if (mine === newest) setLost((shown) => (shown.length || found.length ? found : shown));
      });
    };
    look();
    const timer = window.setInterval(look, AGAIN_MS);
    const off = onNotSent(look);
    return () => {
      newest = -1;
      window.clearInterval(timer);
      off();
    };
  }, [user]);
  const here = pid ? lost.filter((l) => l.pid === pid) : lost;
  if (!here.length) return null;
  return (
    <div className={className}>
      <div className="space-y-2.5 text-[13px] text-ink-2 pointer-coarse:text-sm [overflow-wrap:anywhere]">
        {here.map((l) => (
          <div key={l.id}>
            <p>{didNotGo(l.left.map((x) => x.name), pid ? undefined : (nameOf?.(l.pid) ?? l.client))}</p>
            <div className="mt-1.5 flex gap-2">
              <Button size="sm" onClick={() => onAgain(l)}>
                Add again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => dropNotSent(l.id)}>
                Remove
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
