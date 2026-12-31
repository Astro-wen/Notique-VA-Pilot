import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MANY } from "@/lib/client/words";
import { onOwnEntry, onTravel } from "../ui";

/** The words in the search of Clients or Tickets, and the tab of Tickets. */
type Kept = { find: string; list: string };
const read = (at: { get(name: string): string | null }): Kept => ({ find: at.get("find") ?? "", list: at.get("list") ?? "" });

function write(state: unknown, words: string) {
  try {
    window.history.replaceState(state, "", `?${words}`);
  } catch {
    /* Safari takes only so many changes in a row. The next letter writes all of it. */
  }
}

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

  // What the address was last asked to say.
  const asked = useRef("");
  const pushed = useRef(false);

  const take = useCallback(() => {
    const at = new URLSearchParams(window.location.search);
    const now = read(at);
    if (at.get("view") !== view || (now.find.trim() === latest.current.find.trim() && now.list === latest.current.list)) return;
    latest.current = now;
    setKept(now);
  }, [view]);

  /** The address of this page with the words of now, or null where the page is another one. */
  const wanted = useCallback(() => {
    const now = new URLSearchParams(window.location.search);
    if (now.get("view") !== view) return null;
    for (const [key, value] of Object.entries(latest.current)) {
      if (value.trim()) now.set(key, value);
      else now.delete(key);
    }
    return now.toString();
  }, [view]);

  // Next.js puts an address back that is some letters old while the next letters are typed. So the address is only read
  // when the person went somewhere: Back or Forward, the section pressed again, another User. Never after a letter.
  useEffect(
    () =>
      onTravel((how) => {
        if (how === "push") pushed.current = true;
        else if (!writing.current) take();
      }),
    [take],
  );
  // A new address arrives together with its page.
  useLayoutEffect(() => {
    if (pushed.current) {
      pushed.current = false;
      return take();
    }
    // An old one was put back: the words of now stand there again, so a press right after the last letter takes them along.
    // In a moment, because this can also be Back, which a browser tells the page before it tells us.
    const soon = window.setTimeout(() => {
      if (writing.current) return;
      const now = wanted();
      if (now !== null && now !== new URLSearchParams(window.location.search).toString()) write(window.history.state, now);
    }, 0);
    return () => window.clearTimeout(soon);
  }, [params, take, wanted]);

  const change = useCallback(
    (what: Partial<Kept>) => {
      latest.current = { ...latest.current, ...what };
      setKept(latest.current);
      if (writing.current) return;
      writing.current = true;
      onOwnEntry(() => {
        writing.current = false;
        const now = wanted();
        // The same words are written again where older ones were asked for last and are still on their way.
        if (now === null || (now === asked.current && now === new URLSearchParams(window.location.search).toString())) return;
        asked.current = now;
        write(null, now);
      });
    },
    [wanted],
  );
  return [kept, change];
}

/**
 * Whether the search field stands there: from many rows on. Back on a list that was searched it stands there before the
 * rows do, and then it stays until they are there, also when its words are deleted, or the next letters would be lost.
 * One that stands there stays while there are words in it, also when the list gets shorter meanwhile.
 */
export function useFindField(rows: number | null, find: string): boolean {
  const [early, setEarly] = useState(false);
  const now = rows === null && (early || !!find.trim());
  if (now !== early) setEarly(now);
  const [stood, setStood] = useState(false);
  const stands = rows === null ? stood : rows >= MANY || (stood && !!find.trim());
  if (stands !== stood) setStood(stands);
  return rows === null ? now : stands;
}
