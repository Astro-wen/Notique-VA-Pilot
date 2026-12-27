"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { rpc } from "@/lib/client/api";
import type { MeResult } from "@/lib/types";
import { useSession } from "./Session";
import { Button, composing, cx, isTyping, motionMs, usePresence } from "./ui";

/** A word of help beside a real control, shown once, when the person first meets that control. */
export interface CoachStep {
  /** What is remembered once it has been read. Two steps that say the same thing in two states share one. */
  id: string;
  /** The control it is about, as a selector. It shows only while that control is on screen and can be used. */
  on: string;
  title: string;
  body: string;
  /** The side to stand on when it has room, where a button lies under the usual one. */
  side?: Side;
  /** Introduces a person, by their full name. The page dims, so only they and the control are left. */
  person?: string;
  /** What that person does next, and by when. */
  then?: string;
}

/* ---------- What has been read ---------- */

const seenKey = (userId: string, name: string) => `notique.tour.${userId}.${name}`;
/** For a browser that keeps nothing: what was read is remembered for this visit. */
const memory = new Map<string, string>();
/** After this long nobody is new any more, also in a browser that has never been used. */
const NEW_MS = 30 * 24 * 3600 * 1000;

function readSeen(key: string): string[] {
  let raw: string | null = memory.get(key) ?? null;
  try {
    raw = window.localStorage.getItem(key) ?? raw;
  } catch {
    /* Private mode. */
  }
  return (raw ?? "").split(",").filter(Boolean);
}
function writeSeen(key: string, value: string) {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Private mode. */
  }
}

/** The places on screen that can show their help again. */
const live = new Set<() => boolean>();

/** Brings all help in the console back. What belongs to this screen shows now, the rest when it is met again. With nothing here, goes home. */
export function replayTours(userId: string, home: string) {
  writeSeen(seenKey(userId, "va"), "0");
  if (![...live].some((again) => again())) window.location.assign(home);
}

/* ---------- Where it stands ---------- */

type Side = "bottom" | "top" | "right" | "left";
interface Place {
  side: Side;
  /** The card, from the top left of the page, so it scrolls with what it is about. */
  top: number;
  left: number;
  /** Where the pointer leaves the card, along the side that faces the control. */
  notch: number;
  ring: { top: number; left: number; width: number; height: number; radius: number };
}

const GAP = 12;
const EDGE = 16;

/** The control, when it can be used. */
function find(on: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(on));
  return all.find((el) => el.offsetParent !== null && el.offsetWidth > 0 && !(el as HTMLButtonElement).disabled) ?? null;
}

/** True when the person can see it: inside the window, and not under a bar or outside a panel that scrolls. */
function inSight(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth && middleSeen(el);
}

/** The same for its middle alone: a control may be cut at an edge of the window and still be the one in sight. */
function middleSeen(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (el.contains(hit) || hit.contains(el));
}

/** Beside the control, never over it: the first side with room for the whole card, or none. */
function place(el: HTMLElement, card: HTMLElement, keep: Side | null, wish?: Side): Place | null {
  const r = el.getBoundingClientRect();
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  // A block with no edge of its own gets a wider ring, so the line does not touch its words.
  const corner = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const pad = corner ? 4 : 8;
  const off = pad + GAP;
  const room: Record<Side, boolean> = {
    bottom: r.bottom + off + h + EDGE <= vh,
    top: r.top - off - h - EDGE >= 0,
    right: r.right + off + w + EDGE <= vw,
    left: r.left - off - w - EDGE >= 0,
  };
  const side = keep ?? (wish && room[wish] ? wish : (["bottom", "top", "right", "left"] as const).find((s) => room[s]));
  if (!side) return null;
  const flat = side === "bottom" || side === "top";
  const midX = r.left + Math.min(r.width / 2, 160);
  const midY = r.top + r.height / 2;
  const within = (at: number, size: number, all: number) => Math.max(EDGE, Math.min(all - size - EDGE, at));
  const left = flat ? within(midX - w / 2, w, vw) : side === "right" ? r.right + off : r.left - off - w;
  const top = !flat ? within(midY - h / 2, h, vh) : side === "bottom" ? r.bottom + off : r.top - off - h;
  const notch = Math.max(20, Math.min((flat ? w : h) - 20, flat ? midX - left : midY - top));
  const sx = window.scrollX;
  const sy = window.scrollY;
  return {
    side,
    top: top + sy,
    left: left + sx,
    notch,
    ring: { top: r.top - pad + sy, left: r.left - pad + sx, width: r.width + pad * 2, height: r.height + pad * 2, radius: corner + pad },
  };
}

/* ---------- The help itself ---------- */

/**
 * Shows the steps one at a time, each when its control is first on screen. The page stays in use the whole time:
 * using the control, a tap elsewhere, Escape and the button all close it.
 * `about` is whose work it speaks of: when that changes, help that named the other person closes.
 * `primary` marks the first step as this account's first visit, so another browser does not repeat it.
 */
export function Coach({ name, steps, about, ready = true, primary }: { name: string; steps: CoachStep[]; about?: string | null; ready?: boolean; primary?: boolean }) {
  const { me, refresh } = useSession();
  const userId = me?.profile.id ?? "";
  const welcomed = me?.profile.onboarded_at ?? null;
  const [step, setStep] = useState<CoachStep | null>(null);
  const [at, setAt] = useState<Place | null>(null);
  const { mounted, closing } = usePresence(!!step, () => motionMs("--motion-overlay-exit"));
  const kept = useRef<CoachStep | null>(null);
  if (step) kept.current = step;
  const control = useRef<HTMLElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  // Steps whose turn came while another was read wait for the next time the person opens this screen.
  const held = useRef<{ url: string; ids: string[] }>({ url: "", ids: [] });
  const now = useRef({ steps, step, at, welcomed });
  useEffect(() => {
    now.current = { steps, step, at, welcomed };
  });

  const unread = useCallback(() => {
    const seen = readSeen(seenKey(userId, name));
    if (seen.includes("1")) return [];
    const { steps, welcomed } = now.current;
    // "0" means the person asked to see it again.
    const again = seen.includes("0");
    if (!again && welcomed && Date.now() - new Date(welcomed).getTime() > NEW_MS) return [];
    return steps.filter((s) => !seen.includes(s.id) && !(primary && welcomed && !again && s.id === steps[0].id));
  }, [userId, name, primary]);

  const close = useCallback(() => {
    const { step, at, steps, welcomed } = now.current;
    if (!step) return;
    setStep(null);
    control.current = null;
    // It never found room, so it was never read.
    if (!at) return;
    const key = seenKey(userId, name);
    writeSeen(key, [...readSeen(key), step.id].join(","));
    held.current = { url: window.location.href, ids: unread().filter((s) => find(s.on)).map((s) => s.id) };
    if (primary && step.id === steps[0].id && !welcomed) {
      rpc("completeOnboarding")
        .then(refresh)
        .catch(() => {
          /* It shows once more in another browser. */
        });
    }
  }, [userId, name, primary, unread, refresh]);

  const whose = useRef(about);
  useEffect(() => {
    if (whose.current === about) return;
    whose.current = about;
    close();
  }, [about, close]);

  const measure = useCallback((fresh?: boolean) => {
    const el = control.current;
    if (!el || !card.current) return;
    // Scrolled away or under a bar, there is nothing to point at. The card comes back with its control.
    if (!middleSeen(el)) return setAt(null);
    setAt((before) => {
      const next = place(el, card.current!, fresh ? null : (before?.side ?? null), now.current.step?.side);
      return JSON.stringify(next) === JSON.stringify(before) ? before : next;
    });
  }, []);

  useLayoutEffect(() => {
    if (step) measure(true);
  }, [step, measure]);

  // Looks for the next control to speak about, and lets go of one that is gone.
  useEffect(() => {
    if (!ready || !userId) return;
    let last = "";
    let lastEl: HTMLElement | null = null;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      const { step } = now.current;
      if (step) {
        const el = find(step.on);
        if (el !== control.current || document.querySelector("[data-modal]")) close();
        else measure();
        return;
      }
      // Never over a dialog or a menu, and never while someone types.
      if (document.querySelector('[data-modal],[role="menu"]') || isTyping()) return void (last = "");
      const waiting = held.current.url === window.location.href ? held.current.ids : [];
      const next = unread().find((s) => {
        const el = waiting.includes(s.id) ? null : find(s.on);
        return !!el && inSight(el);
      });
      const el = next ? find(next.on) : null;
      if (!next || !el) return void (last = "");
      // The page has settled when the control stood in the same place twice.
      const r = el.getBoundingClientRect();
      const spot = `${next.id}:${r.top}:${r.left}:${r.width}`;
      if (spot === last && el === lastEl) {
        control.current = el;
        setAt(null);
        setStep(next);
      }
      last = spot;
      lastEl = el;
    };
    const id = window.setInterval(look, 300);
    const again = () => {
      held.current = { url: "", ids: [] };
      const el = now.current.steps.map((s) => find(s.on)).find(Boolean);
      el?.scrollIntoView({ block: "center" });
      return !!el;
    };
    live.add(again);
    return () => {
      window.clearInterval(id);
      live.delete(again);
    };
  }, [ready, userId, unread, close, measure]);

  useEffect(() => {
    if (!step) return;
    const follow = () => measure();
    const turn = () => measure(true);
    const outside = (e: MouseEvent) => {
      const on = e.target as Node;
      if (!e.isTrusted || card.current?.contains(on)) return;
      // With the page dimmed, a tap beside the lit control only closes. Otherwise the tap also does what it was for.
      if (step.person && now.current.at && !control.current?.contains(on)) {
        e.preventDefault();
        e.stopPropagation();
      }
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || composing(e) || isTyping(e.target) || !now.current.at) return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", turn);
    window.addEventListener("click", outside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", turn);
      window.removeEventListener("click", outside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [step, close, measure]);

  const shown = step ?? kept.current;
  if (!mounted || !shown) return null;
  const hidden = !at;
  const flat = at?.side === "bottom" || at?.side === "top";
  const notch = at ? { [flat ? "left" : "top"]: at.notch - 6, [at.side === "bottom" ? "top" : at.side === "top" ? "bottom" : at.side === "right" ? "left" : "right"]: -6 } : {};
  const origin = at ? (flat ? `${at.notch}px ${at.side === "bottom" ? "top" : "bottom"}` : `${at.side === "right" ? "left" : "right"} ${at.notch}px`) : undefined;
  return createPortal(
    <div data-coach className={cx(hidden && "invisible")}>
      {at ? <div key={`ring-${shown.id}`} aria-hidden data-closing={closing || undefined} className={cx("pop pointer-events-none absolute z-[35]", shown.person ? "shadow-[0_0_0_200vmax_rgb(0_0_0/0.4)]" : "border-2 border-accent")} style={{ top: at.ring.top, left: at.ring.left, width: at.ring.width, height: at.ring.height, borderRadius: at.ring.radius }} /> : null}
      <div
        key={at ? shown.id : "measure"}
        ref={card}
        role="status"
        data-closing={closing || undefined}
        inert={closing}
        className={cx("pop absolute z-[35] rounded-xl shadow-lg", shown.person ? "w-[22.375rem] max-w-[calc(100vw-32px)] bg-white p-5 [@media(max-height:600px)]:p-4" : "w-72 max-w-[calc(100vw-32px)] bg-ink p-4 text-white")}
        style={{ top: at?.top ?? 0, left: at?.left ?? 0, transformOrigin: origin }}
      >
        {at ? <span aria-hidden className={cx("absolute h-3 w-3 rotate-45", shown.person ? "bg-white" : "bg-ink")} style={notch} /> : null}
        {shown.person ? (
          <>
            <div className="flex items-center gap-3">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[15px] font-semibold text-[#2f55cc]">
                {initials(shown.person)}
              </span>
              <div>
                <h2 className="text-[17px] font-semibold leading-snug">{shown.person}</h2>
                <p className="text-[15px] text-ink-2">{shown.title}</p>
              </div>
            </div>
            {[shown.body, shown.then].map((line) => (
              <p key={line} className="mt-3 text-base text-ink [@media(max-height:600px)]:mt-1.5 [@media(max-height:600px)]:text-[15px] [@media(max-height:600px)]:leading-snug">
                {line}
              </p>
            ))}
            <Button size="lg" className="mt-4 w-full !text-base [@media(max-height:600px)]:mt-3 [@media(max-height:600px)]:!h-9" onClick={close}>
              Got it
            </Button>
          </>
        ) : (
          <>
            <h2 className="text-sm font-semibold">{shown.title}</h2>
            <p className="mt-1 text-[13px] leading-relaxed">{shown.body}</p>
            <div className="mt-3 flex justify-end">
              <Button size="sm" className="!border-transparent" onClick={close}>
                Got it
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- What it says ---------- */

const first = (name: string) => name.trim().split(/\s+/)[0];
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The User's first visit: who their assistant is, what to hand over, and when it comes back. Nothing until they have an assistant. */
export function userWelcome(me: MeResult | null): CoachStep[] {
  if (!me?.assistant) return [];
  const va = first(me.assistant);
  return [
    {
      id: "welcome",
      on: '[data-tour="add-conversation"]',
      person: me.assistant,
      title: "Your assistant",
      body: "Next time you talk with a client, add the recording or the texts here.",
      then: `Your notes show here in a few minutes. ${va} checks them by 9:00\u00a0AM the next business\u00a0day.`,
    },
  ];
}

/** The VA's first days. `user` is the one being served, `view` the section that is open. */
export function vaHelp(me: MeResult | null, user: string | null, view: string): CoachStep[] {
  const users = me?.agents ?? [];
  if (!user || users.length === 0) return [];
  const who = first(user);
  const all = users.length > 4 ? `${users.length} Users` : listed(users.map((u) => first(u.name)));
  const one = users.length === 1;
  const admin = me?.profile.role === "admin";
  return [
    ...(admin ? [] : [{ id: "today", on: '[data-tour="today"] button', title: `You assist ${all}`, body: one ? "This is your work for today. Start at the top." : "This is your work for all of them today. Start at the top." }]),
    { id: "note", on: '[data-tour="fact"][data-pending-fact]', title: "Is this what was said?", body: `Check each note against the conversation. If you cannot tell, ask ${who}.` },
    // It stands beside, over the list of tickets, so the draft can be read. Where there is no room it opens upward, over what the User wrote, so it waits until that is answered.
    { id: "eta", on: 'main:not(:has([data-tour="ticket-message"])) [data-tour="ticket-eta"]', title: "Set an ETA", body: "Then finish the draft below and deliver it.", side: "left" },
    // It opens upward, over the end of the message field, so it waits while that is in use.
    { id: "deliver", on: 'main:not(:has([data-tour="ticket-thread"] :is(textarea:focus, [data-writing]))) [data-tour="ticket-deliver"]', title: `This goes to ${who}`, body: `${who} reads it and sends it to the client. You never contact the client yourself.` },
    { id: "checkin", on: '[data-tour="checkin"]', title: `Check in with ${who} once a day`, body: "Ask about up to three things that are waiting." },
    ...(one || !["queue", "checkin"].includes(view) ? [] : [{ id: "switch", on: '[data-tour="agent-select"]', title: `This is ${who}'s work`, body: "Switch to another User here.", side: "left" as const }]),
  ];
}
