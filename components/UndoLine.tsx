"use client";
import { useCallback, useEffect, useRef } from "react";
import { keepsPlace } from "./focus";
import { holdUnder, undoClock, type UndoClock } from "@/lib/client/undoClock";

/** One clock for each line of a list, by its id. `over` runs when Undo is no longer on offer. They stop when the screen goes. */
export function useUndoClocks(over: (id: string) => void): (id: string) => UndoClock {
  const ends = useRef(over);
  ends.current = over;
  const all = useRef(new Map<string, UndoClock>());
  useEffect(() => {
    const clocks = all.current;
    return () => clocks.forEach((c) => c.stop());
  }, []);
  return useCallback((id) => {
    const clock = all.current.get(id) ?? undoClock(() => ends.current(id));
    all.current.set(id, clock);
    return clock;
  }, []);
}

/** The line or the message that offers Undo. Its clock stands while the hand is on it. */
export function UndoLine({ clock, as: Tag = "div", ...rest }: { clock: UndoClock; as?: "div" | "p" | "span" } & React.HTMLAttributes<HTMLElement>) {
  const line = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const [free, goOn] = [holdUnder(el, clock), keepsPlace(el)];
      return () => {
        free();
        goOn();
      };
    },
    [clock],
  );
  return <Tag ref={line} data-undo-line {...rest} />;
}
