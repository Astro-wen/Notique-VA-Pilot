import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { onOwnEntry } from "../ui";

/** The words in the search of Clients or Tickets, and the tab of Tickets. */
type Kept = { find: string; list: string };
const read = (at: { get(name: string): string | null }): Kept => ({ find: at.get("find") ?? "", list: at.get("list") ?? "" });

/**
 * What was typed and chosen on a list, kept in the address of the page: Back, the arrow of a client's page and a
 * reload find the list as it was left. A letter changes the entry the browser stands on and makes no new one.
 */
export function useListAddress(view: "projects" | "tasks"): [Kept, (change: Partial<Kept>) => void] {
  const params = useSearchParams();
  const [kept, setKept] = useState(() => read(params));
  const latest = useRef(kept);
  // While an entry that a closed dialog left is stepped off, the address is not the one of this page.
  const writing = useRef(false);

  // The address changed from outside: the section was pressed again, another User was chosen, or Back.
  useLayoutEffect(() => {
    if (writing.current) return;
    const now = read(new URLSearchParams(window.location.search));
    if (now.find.trim() === latest.current.find.trim() && now.list === latest.current.list) return;
    latest.current = now;
    setKept(now);
  }, [params]);

  const change = useCallback(
    (what: Partial<Kept>) => {
      latest.current = { ...latest.current, ...what };
      setKept(latest.current);
      if (writing.current) return;
      writing.current = true;
      onOwnEntry(() => {
        writing.current = false;
        const now = new URLSearchParams(window.location.search);
        if (now.get("view") !== view) return;
        const before = now.toString();
        for (const [key, value] of Object.entries(latest.current)) {
          if (value.trim()) now.set(key, value);
          else now.delete(key);
        }
        if (now.toString() === before) return;
        try {
          window.history.replaceState(null, "", `?${now}`);
        } catch {
          /* Safari takes only so many changes in a row. The next letter writes all of it. */
        }
      });
    },
    [view],
  );
  return [kept, change];
}
