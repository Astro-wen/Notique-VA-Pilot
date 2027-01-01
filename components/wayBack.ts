"use client";
import { useEffect, useLayoutEffect, useState } from "react";
import { useSession } from "./Session";
import { onTravel } from "./ui";

/*
 * A long list is found again where it was left, and with what was opened in it: by Back, by Forward, and by the arrow of a
 * page that was opened from it. A section that is pressed starts at its top. All of it lasts as long as the page is loaded.
 */
const kept = new Map<string, unknown>();
/** An arrow was pressed, and its page is on the way. */
let pressed = false;
/** How the page on screen was come to, and which one that was. */
let last: { way: "arrow" | "back" | null; page: string } | null = null;

/** The page the address names, whatever was typed or chosen on it. */
function pageNow(): string {
  const at = new URLSearchParams(window.location.search);
  return [window.location.pathname, ...["view", "project", "id"].map((key) => at.get(key) ?? "")].join(" ");
}

function listen() {
  if (last) return;
  last = { way: null, page: pageNow() };
  onTravel((how) => {
    last = { way: pressed ? "arrow" : how === "back" ? "back" : null, page: pageNow() };
    pressed = false;
  });
}

/** How the person came to this page. null: they went to it, as with a section. */
function way(): "arrow" | "back" | null {
  if (pressed) return "arrow";
  if (!last) return null;
  // On Back the address changes first, and the page can be drawn before anybody is told. Every other way is told before the address shows it.
  return pageNow() === last.page ? last.way : "back";
}

/** An arrow back says so right before it goes. */
export function byArrow() {
  listen();
  pressed = true;
}

/** Puts a list back where it was. ready: its rows are there. Before that the page is too short, and the browser leaves it at the top. */
export function useListPlace(list: string, ready: boolean) {
  useEffect(listen, []);
  useLayoutEffect(() => {
    if (!ready) return;
    const key = `place ${list}`;
    const page = pageNow();
    const how = way();
    const top = how ? ((kept.get(key) as number | undefined) ?? (how === "arrow" ? 0 : undefined)) : undefined;
    if (top !== undefined) window.scrollTo({ top, behavior: "instant" });
    // The address changes before the next page moves the window, so what is noted is always of this list.
    const note = () => void (pageNow() === page && kept.set(key, window.scrollY));
    note();
    window.addEventListener("scroll", note, { passive: true });
    return () => window.removeEventListener("scroll", note);
  }, [list, ready]);
}

/** Like useState, for what was opened or typed on such a list: on the way back it is as it was. */
export function useStays<T>(name: string, first: T): [T, (next: T) => void] {
  const { me } = useSession();
  const key = `${me?.profile.id} ${name}`;
  const [value, setValue] = useState<T>(() => (way() && kept.has(key) ? (kept.get(key) as T) : first));
  useEffect(() => void kept.set(key, value), [key, value]);
  return [value, setValue];
}
