"use client";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import { ApiError } from "@/lib/client/api";
import { WORDS_LOST } from "@/lib/client/asksToLeave";
import { UNDO_MS } from "@/lib/client/undoClock";
import { UndoLine, useUndoClocks } from "./UndoLine";
import { keepsPlace, leaveFold, placeOf, tabStops } from "./focus";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/* ---------- Motion ---------- */

/** A time from the motion values in app/globals.css, in milliseconds, so a timer here keeps step with the styles. */
export function motionMs(name: `--motion-${string}`): number {
  if (typeof window === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return 0;
  return raw.endsWith("ms") ? n : n * 1000;
}

/**
 * Keeps a thing on screen while it plays its exit. `mounted` stays true for `exitMs` after `open` turns
 * false, and `closing` is true for that time. Opening again in between cancels the leaving.
 * `exitMs` may be a function, read when the exit starts.
 */
export function usePresence(open: boolean, exitMs: number | (() => number)): { mounted: boolean; closing: boolean } {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const exit = useRef(exitMs);
  exit.current = exitMs;
  useEffect(() => {
    if (open || !present) return;
    // One timer per exit. A parent that renders again in the meantime must not start the wait over.
    const id = window.setTimeout(() => setPresent(false), typeof exit.current === "function" ? exit.current() : exit.current);
    return () => window.clearTimeout(id);
  }, [open, present]);
  return { mounted: open || present, closing: !open && present };
}

/** What a thing showed while it was open, kept for its way out. Screens often clear the content the moment they close. */
function useKept<T>(open: boolean, value: T): T {
  const kept = useRef(value);
  if (open) kept.current = value;
  return open ? value : kept.current;
}

/**
 * When to show a spinner for `busy`. Work that ends within the delay shows none at all.
 * One that did show stays long enough to be seen, even when the work ends sooner.
 */
export function useDelayedBusy(busy: boolean): boolean {
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (busy === shown) return;
    const wait = busy ? motionMs("--motion-feedback-delay") : motionMs("--motion-feedback-min") - (Date.now() - since.current);
    const id = window.setTimeout(() => {
      since.current = Date.now();
      setShown(busy);
    }, Math.max(0, wait));
    return () => window.clearTimeout(id);
  }, [busy, shown]);
  return shown;
}

type PressKeys = Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onKeyDown" | "onKeyUp" | "onBlur">;

/** Enter and Space press a button the way a finger does, so the keyboard gets the same answer. */
function useKeyPress(own: PressKeys, idle: boolean) {
  const [down, setDown] = useState(false);
  // A button that stopped taking presses lets go, or it would come back still held.
  if (down && idle) setDown(false);
  const keys: PressKeys = {
    onKeyDown: (e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) setDown(true);
      // Held down, Enter presses once. The next press could already be on Undo, where the focus went.
      if (e.key === "Enter" && e.repeat) e.preventDefault();
      own.onKeyDown?.(e);
    },
    onKeyUp: (e) => {
      setDown(false);
      own.onKeyUp?.(e);
    },
    onBlur: (e) => {
      setDown(false);
      own.onBlur?.(e);
    },
  };
  return { pressed: down && !idle, keys };
}

/** A button that is switched off while it has the focus keeps it, and takes no presses. It is off for the browser too once the focus has gone on. */
function useStaysFocused(off: boolean, own: Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onFocus" | "onBlur">) {
  const [focused, setFocused] = useState(false);
  return {
    kept: off && focused,
    stays: {
      onFocus: (e: React.FocusEvent<HTMLButtonElement>) => {
        setFocused(true);
        own.onFocus?.(e);
      },
      onBlur: (e: React.FocusEvent<HTMLButtonElement>) => {
        setFocused(false);
        own.onBlur?.(e);
      },
    },
  };
}

/* ---------- Button ---------- */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger" | "link";
  size?: "sm" | "md" | "lg";
  busy?: boolean;
  icon?: React.ReactNode;
};

export function Button({ variant = "outline", size = "md", busy, icon, className, children, disabled, type, onClick, ...rest }: ButtonProps) {
  const spin = useDelayedBusy(!!busy);
  // Busy takes no clicks from the first moment, and for as long as the spinner shows.
  const working = !!busy || spin;
  const { pressed, keys } = useKeyPress(rest, !!disabled || working);
  const base = "btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium select-none";
  // A finger gets 44px and the same text at every size. The sizes differ in their padding only.
  const touch = "pointer-coarse:h-11";
  const sizes = { sm: "h-8 px-3 text-read-sm-up2 rounded-md", md: "h-9 px-4 text-read-up rounded-md", lg: "h-11 px-6 text-read-up rounded-md" }[size];
  // Grey means "you cannot". A button that is working keeps its colour.
  const off = !!disabled && !working;
  const { kept, stays } = useStaysFocused(off, { onFocus: rest.onFocus, onBlur: keys.onBlur });
  const variants = {
    // The border has the button's own colour. It is there so black and outlined buttons are the same width.
    primary: "bg-ink text-white border border-transparent hover:bg-[#2a2a2a]",
    outline: cx("bg-white text-ink border hover:bg-[#f7f7f7]", off ? "border-line-strong" : "border-control"),
    ghost: "text-ink-2 hover:bg-black/5",
    danger: cx("bg-white text-bad border hover:bg-bad-soft", off ? "border-control-bad-off" : "border-control-bad"),
    link: "text-accent hover:underline !h-auto !px-0",
  }[variant];
  const dim = off && "opacity-50";
  // The spinner never changes the width: it stands where the icon was, or over the label, which keeps its place unseen.
  const mark = "absolute inset-0 m-auto animate-spin";
  return (
    <button
      type={type ?? "button"}
      className={cx(base, variant !== "link" && "btn-press", sizes, touch, variants, dim, className)}
      ref={keepsPlace}
      // A disabled button loses the focus, so one that is working stays enabled and takes no clicks.
      disabled={off && !kept}
      aria-disabled={working || kept || undefined}
      aria-busy={working || undefined}
      data-pressed={pressed || undefined}
      {...rest}
      {...keys}
      {...stays}
      // This also holds back Enter in a form, which arrives as a click on its submit button.
      onClick={(e) => {
        if (working || kept) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onClick?.(e);
      }}
    >
      {icon && spin ? (
        <span className="relative inline-flex">
          <span className="invisible inline-flex">{icon}</span>
          <Loader2 className={cx(mark, "h-full w-full")} aria-hidden />
        </span>
      ) : (
        icon
      )}
      {!icon && spin ? (
        <span className="relative inline-flex items-center gap-[inherit]">
          <span className="inline-flex items-center gap-[inherit] opacity-0">{children}</span>
          <Loader2 className={cx(mark, "h-4 w-4")} aria-hidden />
        </span>
      ) : (
        children
      )}
    </button>
  );
}

export function IconButton({ label, className, children, disabled, onClick, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const { pressed, keys } = useKeyPress(rest, !!disabled);
  const { kept, stays } = useStaysFocused(!!disabled, { onFocus: rest.onFocus, onBlur: keys.onBlur });
  return (
    <button
      ref={keepsPlace}
      type="button"
      aria-label={label}
      title={label}
      className={cx("btn btn-press btn-press-icon inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-3 hover:bg-black/5 hover:text-ink disabled:opacity-40 aria-disabled:opacity-40", className)}
      disabled={disabled && !kept}
      aria-disabled={kept || undefined}
      data-pressed={pressed || undefined}
      {...rest}
      {...keys}
      {...stays}
      onClick={(e) => (kept ? e.preventDefault() : onClick?.(e))}
    >
      {children}
    </button>
  );
}

/* ---------- Badge ---------- */

export type Tone = "neutral" | "accent" | "ok" | "warn" | "bad";

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  const tones: Record<Tone, string> = {
    neutral: "bg-[#eef0f2] text-ink-2",
    accent: "bg-accent-soft text-accent",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    bad: "bg-bad-soft text-bad",
  };
  return <span className={cx("inline-flex min-h-[22px] max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-note-sm font-medium tabular-nums whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-line bg-white px-1 font-mono text-note-sm text-ink-3">{children}</kbd>;
}

/* ---------- Layout ---------- */

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-xl border border-line bg-white", className)} {...rest}>
      {children}
    </div>
  );
}

/**
 * The title of a page. It sits in a row as tall as a button, so it is at the same height on every page, with or
 * without buttons in `right`. Keep it outside the part that loads.
 */
export function PageHeader({ title, find, right }: { title: React.ReactNode; find?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className={cx("flex min-h-9 items-center justify-between gap-3 pointer-coarse:min-h-11", !!find && "max-sm:flex-wrap")}>
      <h1 className="min-w-0 text-title font-semibold [overflow-wrap:anywhere]">{title}</h1>
      {/* The search of the list stands beside the button. On a phone there is no room, so it has its own line. */}
      {find ? <div className="max-sm:order-last max-sm:w-full sm:ml-auto sm:w-56 lg:w-64">{find}</div> : null}
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </div>
  );
}

/** The title of a section of a page. `count` stands beside it. Like in Tabs, a zero is not shown. */
export function SectionTitle({ children, count, right, className }: { children: React.ReactNode; count?: number; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-center justify-between gap-3", className)}>
      <h2 className="text-read-lg font-semibold">
        {children}
        {count ? <span className="ml-1.5 font-normal tabular-nums text-ink-3">{count}</span> : null}
      </h2>
      {right}
    </div>
  );
}

/** For a part of a page that is loading. It stays unseen for the first moment, so quick work shows no spinner at all. */
export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="late flex items-center justify-center gap-2 py-16 text-ink-3" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function Empty({ icon, title, body, action }: { icon?: React.ReactNode; title: string; body?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon ? <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-page text-ink-3">{icon}</div> : null}
      <div className="font-semibold">{title}</div>
      {body ? <div className="mt-1 max-w-sm text-read-sm text-ink-3">{body}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** `onRetry` gives the promise of the new try. The button shows that it works, also when the try fails at once. */
export function ErrorNote({ message, onRetry, className }: { message: string; onRetry?: () => unknown; className?: string }) {
  const [tries, setTries] = useState(0);
  const [trying, setTrying] = useState(false);
  async function again() {
    setTrying(true);
    await Promise.allSettled([onRetry?.(), new Promise((done) => window.setTimeout(done, motionMs("--motion-feedback-delay") + 50))]);
    setTrying(false);
    setTries((n) => n + 1);
  }
  return (
    <div role="alert" className={cx("flex items-start gap-2 rounded-lg border border-[#f0c4bf] bg-bad-soft px-3 py-2.5 text-read-sm text-bad", className)}>
      <AlertCircle className="mt-(--type-read-drop) h-4 w-4 shrink-0" aria-hidden />
      {/* Drawn anew after a try that failed, so it is said again. */}
      <div key={tries} className="flex-1">{onRetry ? message.replace(/ Try again( in a moment)?\.$/, "") : message}</div>
      {onRetry ? (
        <Button variant="link" busy={trying} className="!rounded-sm !text-read-sm !text-bad underline" onClick={() => void again()}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/* ---------- Fold ---------- */

/** How long a row takes to leave or arrive: the fade and the fold, together. */
function foldMs(): number {
  return Math.max(motionMs("--motion-list-exit"), motionMs("--motion-list-collapse"));
}

/**
 * The margins that close a folded row's place for good, read once as the fold starts. Its own margins and
 * divider line go. So does the list's gap, and what a neighbour only has because this row is there (the
 * way space-y and divide-y work).
 */
function foldMargins(el: HTMLElement): [number, number] {
  const px = (v: string) => parseFloat(v) || 0;
  const edge = (s: CSSStyleDeclaration, side: "Top" | "Bottom") => px(s[`margin${side}`]) + px(s[`border${side}Width`]);
  const own = getComputedStyle(el);
  const list = el.parentElement ? getComputedStyle(el.parentElement) : null;
  const stacked = !!list && list.display.includes("flex") && list.flexDirection.startsWith("column");
  let before = 0;
  let after = stacked ? -px(list.rowGap) : 0;
  const prev = el.previousElementSibling;
  const next = el.nextElementSibling;
  if (!next && prev && !edge(own, "Bottom")) before -= edge(getComputedStyle(prev), "Bottom");
  if (!prev && next && !edge(own, "Top")) after -= edge(getComputedStyle(next), "Top");
  return [before, after];
}

function FoldBox({ as: Tag, closing, enter, className, children }: { as: "div" | "li"; closing: boolean; enter: boolean; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement & HTMLLIElement>(null);
  const [phase, setPhase] = useState<"from" | "entering" | "rest">(enter ? "from" : "rest");
  const folded = closing || phase === "from";
  // The row stays on the page while it folds. With the focus in it, the focus goes on.
  useLayoutEffect(() => {
    if (closing && ref.current) leaveFold(ref.current);
  }, [closing]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!folded) {
      el.style.marginTop = el.style.marginBottom = el.style.borderTopWidth = el.style.borderBottomWidth = "";
      return;
    }
    const [before, after] = foldMargins(el);
    el.style.marginTop = `${before}px`;
    el.style.marginBottom = `${after}px`;
    el.style.borderTopWidth = el.style.borderBottomWidth = "0px";
    if (phase !== "from") return;
    // The browser has to see the row folded once before it can open it.
    void el.offsetHeight;
    setPhase("entering");
  }, [folded, phase]);
  useEffect(() => {
    if (phase !== "entering") return;
    const id = window.setTimeout(() => setPhase("rest"), foldMs());
    return () => window.clearTimeout(id);
  }, [phase]);
  return (
    <Tag ref={ref} className={cx("fold", className)} data-fold={closing ? "gone" : phase === "rest" ? undefined : phase} inert={closing}>
      <div>{children}</div>
    </Tag>
  );
}

/**
 * Wraps a row so the list is seen getting shorter. When `open` turns false the row fades while its place folds,
 * then `onGone` runs and it is gone. Nothing moves on first render: `enter` is for a row added live, which
 * plays the reverse. The row's padding goes inside, not in `className`, or that much height stays behind.
 * Lists spaced with space-y, divide-y or a flex column gap close without a jump. A grid gap closes at the end.
 */
export function Fold({ open, onGone, enter, as = "div", className, children }: { open: boolean; onGone?: () => void; enter?: boolean; as?: "div" | "li"; className?: string; children: React.ReactNode }) {
  const { mounted, closing } = usePresence(open, foldMs);
  const shown = useKept(open, children);
  const gone = useRef(onGone);
  gone.current = onGone;
  const was = useRef(mounted);
  useEffect(() => {
    if (was.current && !mounted) gone.current?.();
    was.current = mounted;
  }, [mounted]);
  if (!mounted) return null;
  return (
    <FoldBox as={as} closing={closing} enter={!!enter} className={className}>
      {shown}
    </FoldBox>
  );
}

/* ---------- Form ---------- */

// On every touch screen the text is 16px, because a phone zooms the page when a smaller field takes the focus.
const inputBase = "w-full rounded-md border border-control bg-white px-3 text-read-up2 placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:bg-page";
// One line fields are tall enough for a finger there.
const inputLine = "h-9 pointer-coarse:h-11";

export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string | null; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-note font-medium text-ink-2">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-read-sm text-bad">{error}</span> : hint ? <span className="mt-1 block text-note-sm text-ink-3">{hint}</span> : null}
    </label>
  );
}

export function Input({ className, ...rest }: React.ComponentProps<"input">) {
  return <input className={cx(inputBase, inputLine, className)} {...rest} />;
}

/** A field that opens already holding text puts the caret at the end, so new words do not land in front. */
function caretToEnd(e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) {
  const el = e.currentTarget;
  if (el.selectionStart === 0 && el.selectionEnd === 0 && el.value.length) {
    try {
      el.setSelectionRange(el.value.length, el.value.length);
    } catch {
      /* some input types have no caret */
    }
  }
}

export function Textarea({ className, ...rest }: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onFocus">) {
  return (
    <textarea
      className={cx(inputBase, "py-2 leading-relaxed", className)}
      onFocus={(e) => {
        if (rest.autoFocus) caretToEnd(e);
      }}
      {...rest}
    />
  );
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(inputBase, inputLine, "select pr-8", className)} {...rest}>
      {children}
    </select>
  );
}

/** First in a dialog whose words were kept from an earlier time: it says so, and one press takes them out again. */
export function Restored({ onClear, label = "Clear text" }: { onClear: () => void; label?: "Clear text" | "Start over" }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 text-read-sm text-ink-2">
      Restored from earlier.
      <Button size="sm" variant="link" onClick={onClear}>
        {label}
      </Button>
    </p>
  );
}

/* ---------- Tabs ---------- */

/**
 * Tabs. The word chosen has the room of its bold letters before it is bold, and a number has its room before it comes, so no
 * word ever moves. A tab that can have a number says so with `count`, also while the number is not known.
 */
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (key: T) => void; className?: string }) {
  // The tab the keyboard stands on. It is not opened by that: a tab can be a page of its own, and opening it can count as read.
  const [on, setOn] = useState<T | null>(null);
  const stop = [on, value].find((key) => tabs.some((t) => t.key === key)) ?? tabs[0]?.key;
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Alt and Left is the Back of the browser.
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = Array.from(e.currentTarget.children) as HTMLElement[];
    const at = all.indexOf(e.target as HTMLElement);
    const to = e.key === "ArrowLeft" ? (at || all.length) - 1 : e.key === "ArrowRight" ? (at + 1) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (at < 0 || to < 0) return;
    e.preventDefault();
    all[to].focus();
  };
  return (
    <div className={cx("border-b border-line", className)}>
      {/* Only sideways: the line of the chosen tab lies 1 px over the line below, and for that the browser would draw a scrollbar of its own. */}
      <div role="tablist" data-counts={tabs.some((t) => "count" in t) || undefined} onKeyDown={onKeyDown} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOn(null)} className="tabs -mb-px flex overflow-x-auto overflow-y-hidden">
        {tabs.map((t) => {
          const active = t.key === value;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={t.key === stop ? 0 : -1}
              data-count={"count" in t ? ((t.count ?? 0) > 999 ? "longer" : (t.count ?? 0) > 99 ? "long" : "") : undefined}
              onFocus={() => setOn(t.key)}
              onClick={() => onChange(t.key)}
              className={cx("tab flex h-10 shrink-0 items-center text-note-lg focus-visible:-outline-offset-2 pointer-coarse:h-11", active ? "font-semibold text-ink" : "text-ink-3 hover:text-ink data-pressed:text-ink-2")}
            >
              <span className="bold-room" data-label={t.label}>
                {t.label}
              </span>
              {t.count ? <span className="tab-count">{t.count}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Modal ---------- */

/** True while an input method editor is mid-composition, when Enter and Escape belong to the IME. */
export function composing(e: { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } }): boolean {
  const n = e.nativeEvent ?? e;
  return !!n.isComposing || n.keyCode === 229;
}

/** True when the keyboard focus is in a field the user types into. */
export function isTyping(target: EventTarget | null = typeof document === "undefined" ? null : document.activeElement): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === "INPUT") return !["checkbox", "radio", "button", "range", "file"].includes((el as HTMLInputElement).type);
  return ["TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable;
}

/* Phone Back button guard. Every open dialog has its own history entry, so Back closes it instead of leaving the
   page, and asks first where typed text would be thrown away. Only the top dialog answers. */
const backGuards: { id: number; onBack: () => void; hasText: () => boolean }[] = [];

/** True while the dialog still holds words the user typed. Sent or cleared text does not count. closing: only the dialog goes, and the page stays. */
function hasTypedText(root: HTMLElement | null, closing = false): boolean {
  if (!root) return false;
  return Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")).some((el) => {
    // The words in a dialog on top of this one are its own to ask about.
    if (el.closest("[role=dialog]") !== root) return false;
    // A field that keeps its words on the device says so. Nothing in it is lost.
    // With "page" they are there again when the dialog opens again, and are lost with the page.
    if (el.dataset.kept !== undefined && (closing || el.dataset.kept !== "page")) return false;
    if (el instanceof HTMLInputElement && !["text", "search", "email", "url", "tel", "number", ""].includes(el.type)) return false;
    return !el.disabled && !el.readOnly && el.value.trim() !== "";
  });
}
let guardSeq = 0;

/*
 * History bookkeeping. A dialog closed by its own buttons leaves its history entry behind (going back
 * there could undo a navigation its Save just started). Those leftovers are marked notiqueDead, and Back
 * steps over them, so one press still leaves the page. The next dialog opened there takes the leftover, so
 * a page has at most one.
 */
let mirror: { state: Record<string, unknown> | null; href: string; /** Its number in the history, in a browser that tells. */ at?: number } | null = null;
/** The history as the browser itself knows it. Older ones do not say. */
const entries = () => (window as unknown as { navigation?: { currentEntry: { index: number } | null; canGoForward: boolean } }).navigation;
const entryNow = () => ({ state: window.history.state, href: window.location.href, at: entries()?.currentEntry?.index });
let chase: { mode: "leave"; href: string } | { mode: "skipDead" } | { mode: "ahead" } | { mode: "own"; then: () => void } | null = null;
/** The address the page was loaded at, until the person goes to another one. */
let loadedAt: string | null = null;
/** An entry of a dialog that is not open any more: closed by its own buttons, or from before the page was loaded again. */
const leftover = (state: Record<string, unknown> | null | undefined): boolean => !!state && (!!state.notiqueDead || (state.notiqueModal !== undefined && !backGuards.some((g) => g.id === state.notiqueModal)));
let trackerInstalled = false;
/** Who wants to know that the person went to another address, and how. */
const travellers = new Set<(how: "push" | "back") => void>();
/**
 * Says when the address changed because the person went somewhere: "push" for a press inside the page, "back" for the
 * Back and Forward of the browser. A page that rewrites its own address is not told, nor is a dialog that opens.
 */
export function onTravel(told: (how: "push" | "back") => void): () => void {
  installTracker();
  travellers.add(told);
  return () => void travellers.delete(told);
}
function installTracker() {
  if (trackerInstalled || typeof window === "undefined") return;
  trackerInstalled = true;
  mirror = entryNow();
  loadedAt = window.location.href;
  // Only real navigations move the mirror. Next.js rewrites the landed entry with replaceState while
  // handling Back, and counting that would make the entry just arrived at look like the one just left.
  const original = window.history.pushState.bind(window.history);
  window.history.pushState = function (data: unknown, unused: string, url?: string | URL | null) {
    const left = window.location.href;
    original(data, unused, url);
    // A new entry takes this over from the one before it, which can be the one under a dialog.
    window.history.scrollRestoration = "auto";
    mirror = entryNow();
    if (window.location.href !== loadedAt) loadedAt = null;
    if (window.location.href !== left) travellers.forEach((told) => told("push"));
  };
  // Capture, so this runs before the router's own Back handling.
  window.addEventListener("popstate", handlePopState, true);
}
/** On from an entry of a closed dialog, to the page ahead. With none ahead the person stays, on the same page. */
function goAhead() {
  if (!entries()?.canGoForward) return;
  chase = { mode: "ahead" };
  window.history.forward();
}
function handlePopState() {
  // The entry arrived at may have been under a dialog. Once the browser is done with it, it is one like every other.
  window.setTimeout(() => {
    window.history.scrollRestoration = "auto";
  }, 0);
  const departed = mirror;
  mirror = entryNow();
  if (window.location.href !== loadedAt) loadedAt = null;
  travellers.forEach((told) => told("back"));
  const top = backGuards[backGuards.length - 1];
  if (top) {
    chase = null;
    top.onBack();
    return;
  }
  if (chase?.mode === "skipDead" || chase?.mode === "own") {
    if (leftover(window.history.state)) return window.history.back();
    const then = chase.mode === "own" ? chase.then : null;
    chase = null;
    then?.();
    return;
  }
  if (chase?.mode === "leave") {
    if (window.location.href === chase.href) return window.history.back();
    chase = null;
    return;
  }
  if (chase?.mode === "ahead") {
    chase = null;
    // The entry ahead can have the address of this page again, as after a client was deleted. It is ahead all the same.
    return leftover(window.history.state) ? goAhead() : undefined;
  }
  // Back pressed while sitting on a leftover entry means "leave this page": keep going past this page.
  if (leftover(departed?.state) && departed && window.location.href === departed.href) {
    chase = { mode: "leave", href: departed.href };
    return window.history.back();
  }
  if (leftover(window.history.state)) {
    if (departed && window.location.href === departed.href) {
      // From the entry under it, Forward goes on to the page ahead. From one over it, Back leaves the page.
      if (departed.at === undefined || mirror.at === undefined) return window.history.forward();
      if (mirror.at > departed.at) return goAhead();
      chase = { mode: "leave", href: departed.href };
      return window.history.back();
    }
    // Coming back from another page onto a leftover entry: step over it to the real one.
    chase = { mode: "skipDead" };
    window.history.back();
  }
}
/** Gives a dialog its entry, unless it stands on it already. A leftover is taken over, so the history does not grow with every dialog. */
function standOn(id: number) {
  const now = window.history.state as Record<string, unknown> | null;
  if (now?.notiqueModal === id) return;
  const next = { ...(now ?? {}), notiqueModal: id, notiqueDead: undefined };
  if (!leftover(now)) {
    // The browser keeps a scroll place for every entry. The one under a dialog is only passed on the way back to a page that
    // stands where the person is now, so its old place must not come back.
    window.history.scrollRestoration = "manual";
    return window.history.pushState(next, "", window.location.href);
  }
  window.history.replaceState(next, "", window.location.href);
  mirror = entryNow();
}
function addGuard(guard: (typeof backGuards)[number]) {
  installTracker();
  standOn(guard.id);
  if (backGuards.length === 0) window.addEventListener("beforeunload", handleBeforeUnload);
  backGuards.push(guard);
}
function dropGuard(id: number) {
  const at = backGuards.findIndex((g) => g.id === id);
  if (at >= 0) backGuards.splice(at, 1);
  if (backGuards.length === 0) window.removeEventListener("beforeunload", handleBeforeUnload);
  retireEntry(id);
}
/** For a dialog that closes with a change of the address: first off the entries that closed dialogs left, or the old address would stay under the new one. */
export function onOwnEntry(then: () => void) {
  // After a reload no dialog may have opened yet, and an entry one left before it is stepped off all the same.
  installTracker();
  // By then the dialog is closed.
  window.setTimeout(() => {
    if (!leftover(window.history.state)) return then();
    // Come to by Forward, it is being stepped off already. A second step would leave the page.
    const stepping = chase?.mode === "skipDead";
    chase = { mode: "own", then };
    if (!stepping) window.history.back();
  }, 0);
}
/** Turns this dialog's entry, if it is still the current one, into a leftover that Back steps over. */
function retireEntry(id: number) {
  if (window.history.state?.notiqueModal !== id) return;
  const rest = { ...window.history.state, notiqueDead: true };
  delete rest.notiqueModal;
  window.history.replaceState(rest, "", window.location.href);
  mirror = entryNow();
}
function handleBeforeUnload(e: BeforeUnloadEvent) {
  if (!backGuards.some((g) => g.hasText())) return;
  e.preventDefault();
  e.returnValue = "";
}

/**
 * While `active`, the browser's Back (or a swipe) does not leave the page. It calls `onBlocked`
 * instead, for screens with work in progress that is not a dialog, such as an open edit.
 */
export function useBackGuard(active: boolean, onBlocked: () => void) {
  const blocked = useRef(onBlocked);
  useEffect(() => {
    blocked.current = onBlocked;
  });
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    const id = ++guardSeq;
    addGuard({
      id,
      hasText: () => true,
      onBack: () => {
        standOn(id);
        blocked.current();
      },
    });
    return () => dropGuard(id);
  }, [active]);
}

/**
 * The phone's Back closes something small that is open, such as a menu, and the page stays. Nothing in it can be lost.
 * With a mouse it makes no entry in the history: a new entry throws away the pages ahead, and Forward would find none.
 */
export function useBackCloses(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open || window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const id = ++guardSeq;
    addGuard({ id, hasText: () => false, onBack: () => close.current() });
    return () => dropGuard(id);
  }, [open]);
}

let held = 0;
/** The page behind stands still while a dialog is open. Where the scrollbar takes room, that room stays (app/globals.css), so nothing moves sideways. */
function holdPage(): () => void {
  const root = document.documentElement;
  if (held++ === 0) {
    const width = root.clientWidth;
    root.dataset.held = "";
    root.style.setProperty("--bar-room", `${root.clientWidth - width}px`);
  }
  return () => {
    if (--held > 0) return;
    delete root.dataset.held;
    root.style.removeProperty("--bar-room");
  };
}

/** How long the dialog takes to leave: it is a sheet below the sm width and a centred dialog from there up. */
function dialogExitMs(): number {
  return motionMs(window.matchMedia("(min-width: 40rem)").matches ? "--motion-overlay-exit" : "--motion-sheet-exit");
}

/** How a person asked to leave a dialog: the X, Escape, the grey beside it, or the browser's Back. */
export type Leaving = "close" | "escape" | "beside" | "back";

/**
 * A dialog. The X, Escape, the grey beside it and the browser's Back all ask to leave, and all go the same way: where something
 * would be lost it asks first, else `onClose` is called with the way it was. A Cancel button and a finished save close it
 * themselves, and nothing is asked then.
 *
 * What was typed is kept for the next time, with `Restored` at the top, or it is asked about. Typed words, a typed day and
 * chosen files count. A choice that one press makes again does not.
 *
 * `losing`: the question, from asksToLeave, when something would be lost now. False when nothing would be, also while it is
 * being sent. Left out, the dialog looks into its own text fields. It cannot see a password, a day or a file, and it takes
 * words that were there from the start for typed ones once anything is typed, so a dialog with those has to say it.
 * `onDiscard`: Discard throws everything away for good and closes. Left out, it is `onClose`.
 * `atAddress` is a dialog that the address of the page opened: Back goes to where the person came from, and that closes it.
 */
export function Modal({ open, onClose, title, children, footer, wide, losing, onDiscard, atAddress }: { open: boolean; onClose: (how: Leaving) => void; title: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; losing?: string | false; onDiscard?: () => void; atAddress?: boolean }) {
  // The dialog stays on screen while it leaves. For everything else it is closed from the moment `open` turns false.
  const { mounted, closing } = usePresence(open, dialogExitMs);
  const shown = useKept(open, { title, children, footer, wide });
  // Every opening starts with fresh content, also one that comes before the last has finished leaving.
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  // The question before something is lost. It stays as it is while the dialog leaves, so nothing moves then.
  const [asked, setAsked] = useState<string | null>(null);
  // The field the hand was in, for when the person goes on after the question.
  const lastField = useRef<HTMLElement | null>(null);
  // What had the focus before a field in here takes it. It has it again once the dialog is closed.
  const opener = useRef(open && typeof document !== "undefined" ? document.activeElement : null);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setOpening((n) => n + 1);
      setAsked(null);
      opener.current = document.activeElement;
      lastField.current = null;
    }
  }
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const about = useRef({ losing, atAddress });
  about.current = { losing, atAddress };
  const dirty = useRef(false);
  const guardId = useRef(0);
  // The second click of a double click on the button that opened this dialog lands on the grey beside it.
  const openedAt = useRef(0);
  // Beside the dialog it closes only where a press began and ended there: marking words can end there, and a hand can change its mind.
  const pressed = useRef(false);
  const askedNow = useRef(asked);
  askedNow.current = asked;
  const keepButton = useRef<HTMLButtonElement>(null);
  const [backed, setBacked] = useState(0);
  /** What to ask, or "" when nothing is lost. byClosing: only the dialog goes, and the page stays. */
  const loses = (byClosing = false): string => {
    const says = about.current.losing;
    if (says) return says;
    if (byClosing && says === false) return "";
    return dirty.current && hasTypedText(ref.current, byClosing) ? WORDS_LOST : "";
  };
  // On a phone the sheet grows by the question, and Discard stands where the X was. The second tap of a double tap must not answer.
  const askedAt = useRef(-Infinity);
  // A link in the dialog that was pressed, for when the person leaves all the same.
  const goingTo = useRef<HTMLAnchorElement | null>(null);
  const followLink = (e: React.MouseEvent) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!link || !e.isTrusted || link.target || link.download || link.origin !== window.location.origin || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const question = loses();
    if (!question) return;
    e.preventDefault();
    goingTo.current = link;
    setAsked(question);
    keepButton.current?.focus({ preventScroll: true });
  };
  const leave = (how: Leaving) => {
    goingTo.current = null;
    const question = loses(true);
    if (!question) return closeRef.current(how);
    if (!askedNow.current && (how === "close" || how === "beside")) askedAt.current = performance.now();
    setAsked(question);
    // Asked already, the question stays and has the keyboard again.
    keepButton.current?.focus({ preventScroll: true });
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const discard = () => {
    if (performance.now() - askedAt.current < 400) return;
    goingTo.current?.click();
    goingTo.current = null;
    if (onDiscard) onDiscard();
    else onClose("close");
  };
  const keepEditing = () => {
    goingTo.current = null;
    setAsked(null);
    const field = lastField.current;
    if (!field?.isConnected) return ref.current?.focus({ preventScroll: true });
    // The caret goes back too. A field that marks its words when it takes the focus would lose them to the next letter.
    const { selectionStart, selectionEnd } = field as HTMLInputElement;
    field.focus({ preventScroll: true });
    if (typeof selectionStart === "number") (field as HTMLInputElement).setSelectionRange(selectionStart, selectionEnd);
  };
  const keepEditingRef = useRef(keepEditing);
  keepEditingRef.current = keepEditing;
  const guard = () => {
    if (guardId.current) return;
    const id = ++guardSeq;
    guardId.current = id;
    addGuard({
      id,
      hasText: () => !!loses(),
      onBack: () => {
        // Back already left the dialog's entry. Put it back and ask, so nothing is lost by accident.
        if (loses(true)) standOn(id);
        else setBacked((n) => n + 1);
        leaveRef.current("back");
      },
    });
  };
  const guardRef = useRef(guard);
  guardRef.current = guard;
  // One that cannot close now, while something is being sent, takes its entry again, or the next Back would leave the page.
  useEffect(() => {
    if (backed && guardId.current) standOn(guardId.current);
  }, [backed]);
  // What it asked about was taken out meanwhile, or more came to it. On the way out the question stands as it was.
  useEffect(() => {
    if (open && losing !== undefined) setAsked((question) => (question ? losing || null : null));
  }, [open, losing]);
  // Asked, the keyboard is on the answer that loses nothing.
  const asking = open && asked !== null;
  useLayoutEffect(() => {
    if (asking) keepButton.current?.focus({ preventScroll: true });
  }, [asking]);
  // After a reload the page may stand on a leftover, and one Back has to step over it.
  useEffect(installTracker, []);
  const markDirty = (e: React.FormEvent) => {
    // Typing in a dialog opened on top of this one belongs to that dialog.
    if ((e.target as HTMLElement).closest("[data-modal]") !== ref.current?.closest("[data-modal]")) return;
    dirty.current = true;
    guard();
  };
  /** An open dialog on top of this one has the keyboard. */
  const onTop = () => {
    const dialogs = Array.from(document.querySelectorAll("[data-modal]"));
    const mine = ref.current?.closest("[data-modal]");
    return !dialogs.some((d) => d !== mine && mine?.contains(d)) && (!dialogs.length || dialogs[dialogs.length - 1] === mine);
  };
  /** Goes on at the other end, so the keyboard stays inside. */
  const goTo = (end: "first" | "last") => {
    const stops = ref.current ? tabStops(ref.current) : [];
    stops.at(end === "first" ? 0 : -1)?.focus();
  };
  // Before the browser draws, so the scrollbar goes and its room is kept in the same moment.
  useLayoutEffect(() => (open ? holdPage() : undefined), [open]);
  useEffect(() => {
    if (!open) return;
    openedAt.current = performance.now();
    dirty.current = false;
    const pressed = opener.current as HTMLElement | null;
    // Pressed in a dialog that closed for this one: it has just given the focus back to its own opener, and so does this one.
    const back = pressed && (!pressed.isConnected || pressed.closest("[inert]")) ? (document.activeElement as HTMLElement | null) : pressed;
    // What was pressed can be gone by the time the dialog closes: its row was answered, or its button has another name now.
    const place = back?.isConnected ? placeOf(back) : null;
    if (!about.current.atAddress || loadedAt === window.location.href) guardRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        // From a place outside, such as a message with Undo, the next Tab comes back in. Inside, the two edges below do the rest.
        if (!onTop() || ref.current?.contains(document.activeElement)) return;
        e.preventDefault();
        goTo(e.shiftKey ? "last" : "first");
        return;
      }
      if (e.key !== "Escape") return;
      // Escape while an input method is composing (Chinese, Japanese, Korean) cancels the candidate, not the dialog.
      if (composing(e)) return;
      if (!onTop()) return;
      e.stopPropagation();
      // One long press asks. It does not answer as well.
      if (e.repeat) return;
      if (askedNow.current) keepEditingRef.current();
      else leaveRef.current("escape");
    };
    window.addEventListener("keydown", onKey, true);
    // Focus once when the dialog opens. Never again while the user is typing.
    const first = ref.current?.querySelector<HTMLElement>("input,textarea,select,button[data-autofocus]");
    // A dialog without fields still takes the focus, so the keyboard cannot act on the page behind it.
    (first ?? ref.current)?.focus();
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (back?.isConnected && back !== document.body) back.focus?.({ preventScroll: true });
      const at = document.activeElement;
      if (!at || at === document.body || at.closest("[inert]")) place?.();
      const id = guardId.current;
      if (id) {
        guardId.current = 0;
        // Going back here could undo a navigation the dialog's own Save just started, so the entry
        // stays and is marked as a leftover that Back steps over.
        dropGuard(id);
      }
    };
  }, [open]);
  if (!mounted) return null;
  return (
    // A dialog on its way out is not a dialog any more: no data-modal, no clicks, no focus.
    <div
      className="dialog fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      data-modal={closing ? undefined : true}
      data-closing={closing || undefined}
      inert={closing}
      onMouseDown={(e) => {
        const beside = e.target === e.currentTarget;
        pressed.current = beside && e.button === 0 && performance.now() - openedAt.current > 400;
        // The focus stays in the dialog.
        if (beside) e.preventDefault();
      }}
      onMouseUp={(e) => {
        if (e.target !== e.currentTarget) pressed.current = false;
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget || !pressed.current) return;
        pressed.current = false;
        leave("beside");
      }}
    >
      {/* The browser walks through the dialog itself, also inside a day field. Only past an end it lands on an edge, which hands on. */}
      {closing ? null : <span data-edge tabIndex={0} aria-hidden onFocus={() => goTo("last")} />}
      <div ref={ref} tabIndex={-1} onInput={markDirty} onClickCapture={followLink} onFocus={(e) => isTyping(e.target) && e.target.closest("[role=dialog]") === e.currentTarget && (lastField.current = e.target)} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cx("dialog-panel flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-xl", shown.wide ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-title-xs font-semibold">
            {shown.title}
          </h2>
          <IconButton label="Close" onClick={() => leave("close")}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        {asked ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-warn-soft px-5 py-2.5 text-read-sm text-warn">
            <span role="alert" className="min-w-48 flex-1">
              {asked}
            </span>
            {/* The two answers stay side by side, also where the question has a line of its own. */}
            <div className="ml-auto flex items-center gap-4">
              <button ref={keepButton} type="button" className="btn rounded-sm font-semibold underline underline-offset-2 pointer-coarse:min-h-11" onKeyDown={(e) => e.repeat && e.preventDefault()} onClick={keepEditing}>
                Keep editing
              </button>
              <button type="button" className="btn rounded-sm font-semibold underline underline-offset-2 pointer-coarse:min-h-11" onClick={discard}>
                Discard
              </button>
            </div>
          </div>
        ) : null}
        <div key={`body${opening}`} className="overflow-y-auto px-5 py-4 empty:hidden [&:empty+div]:border-t-0">
          {shown.children}
        </div>
        {shown.footer ? (
          <div key={`foot${opening}`} className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
            {shown.footer}
          </div>
        ) : null}
      </div>
      {closing ? null : <span data-edge tabIndex={0} aria-hidden onFocus={() => goTo("first")} />}
    </div>
  );
}

/* ---------- Toasts ---------- */

interface Toast {
  id: number;
  message: string;
  tone: "info" | "error";
  action?: { label: string; run: () => void };
  /** A second thing to press, in front of the action. */
  also?: Toast["action"];
  /** On its way out: still on screen, already over. */
  closing?: boolean;
}

const ToastContext = createContext<(message: string, options?: { tone?: "info" | "error"; action?: Toast["action"]; also?: Toast["action"] }) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  // The toasts still standing, oldest first, known at once and not only after the next render.
  const standing = useRef<Toast[]>([]);
  // Where the focus was before it came into a toast.
  const from = useRef<(() => void) | null>(null);
  // A toast plays its exit, then goes. With the focus in it, the focus goes back to where it was.
  const dismiss = useCallback((id: number) => {
    if (document.activeElement?.closest(`[data-toast="${id}"]`)) from.current?.();
    standing.current = standing.current.filter((t) => t.id !== id);
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), motionMs("--motion-toast-exit"));
  }, []);
  const clock = useUndoClocks((id) => dismiss(Number(id)));
  const push = useCallback(
    (message: string, options?: { tone?: "info" | "error"; action?: Toast["action"]; also?: Toast["action"] }) => {
      // The same message twice in a row (a double tap) shows once. With an Undo in either, each stands for
      // something of its own, so both show.
      if (!options?.action && standing.current.some((t) => t.message === message && !t.action)) return;
      const id = ++counter.current;
      const toast: Toast = { id, message, tone: options?.tone ?? "info", action: options?.action, also: options?.also };
      // Three at a time. The oldest one without an Undo makes room. An Undo is never cut short.
      if (standing.current.length >= 3) {
        const oldest = standing.current.find((t) => !t.action);
        if (oldest) dismiss(oldest.id);
      }
      standing.current = [...standing.current, toast];
      setToasts((list) => [...list, toast]);
      clock(String(id)).start(options?.action ? UNDO_MS : options?.tone === "error" ? 7000 : 3500);
    },
    [dismiss, clock],
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed left-0 right-(--bar-room) top-3 z-[60] flex flex-col items-center gap-2 px-4 sm:top-auto sm:bottom-4" aria-live="polite" onFocus={(e) => !e.currentTarget.contains(e.relatedTarget) && (from.current = e.relatedTarget instanceof HTMLElement ? placeOf(e.relatedTarget) : null)}>
        {toasts.map((t) => (
          // Beside its buttons a press does nothing, so over a dialog the hand stays in the field it is in.
          <UndoLine key={t.id} clock={clock(String(t.id))} onMouseDown={(e) => document.querySelector("[data-modal]") && !(e.target as Element).closest("button") && e.preventDefault()} data-toast={t.id} data-closing={t.closing || undefined} inert={t.closing} className={cx("toast pointer-events-auto flex max-w-md items-center gap-3 rounded-lg px-4 py-2.5 text-read-sm text-white shadow-lg", t.tone === "error" ? "bg-bad" : "bg-ink")}>
            <span>{t.message}</span>
            {[t.also, t.action].map((a) =>
              a ? (
                <button
                  key={a.label}
                  type="button"
                  className={cx("btn rounded-sm font-semibold underline underline-offset-2", t.also && "shrink-0")}
                  onClick={() => {
                    if (t.closing) return;
                    a.run();
                    dismiss(t.id);
                  }}
                >
                  {a.label}
                </button>
              ) : null,
            )}
          </UndoLine>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* ---------- Data loading ---------- */

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[], options?: { refreshMs?: number }) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const seq = useRef(0);
  const newest = useRef<Promise<void>>(Promise.resolve());
  const filled = useRef(false);
  const started = useRef(0);
  const running = useRef(false);

  /** back: she came back to the page. The same answer is then not drawn anew. */
  const run = useCallback(async (quiet: boolean, back = false) => {
    const mine = ++seq.current;
    started.current = Date.now();
    running.current = true;
    if (!quiet) setLoading(true);
    try {
      const result = await loaderRef.current();
      // A newer load took over. Whoever waited for this one waits for what the page will show.
      if (mine !== seq.current) return void (await newest.current);
      filled.current = true;
      setData((shown) => (back && JSON.stringify(shown) === JSON.stringify(result) ? shown : result));
      setError(null);
    } catch (err) {
      if (mine !== seq.current) return void (await newest.current);
      // Only the server's own answers are written for people. Anything else is a fault in the page.
      if (!(err instanceof ApiError)) console.error(err);
      // A quiet load says nothing while the page still has something to show. With an empty page it has to.
      if (!quiet || !filled.current) setError(err instanceof ApiError ? err.message : "That did not work. Try again in a moment.");
    } finally {
      if (mine === seq.current) {
        running.current = false;
        setLoading(false);
      }
    }
  }, []);

  /** Resolves once the page has the data, also when a later load overtakes this one. */
  const reload = useCallback((quiet = false) => (newest.current = run(quiet)), [run]);

  useEffect(() => {
    filled.current = false;
    setData(null);
    setError(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    if (!options?.refreshMs) return;
    const id = window.setInterval(() => {
      // On a slow connection the next look waits for the last one, or no answer would ever be the newest. One that hangs is not waited for longer than a minute.
      if (document.visibilityState === "visible" && (!running.current || Date.now() - started.current > 60000)) reload(true);
    }, options.refreshMs);
    // Back in front, or a notice was tapped while the page was open (public/sw.js): what it shows has to be true now.
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - started.current >= 2000) newest.current = run(true, true);
    };
    document.addEventListener("visibilitychange", back);
    navigator.serviceWorker?.addEventListener("message", back);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", back);
      navigator.serviceWorker?.removeEventListener("message", back);
    };
  }, [options?.refreshMs, reload, run]);

  return { data, setData, error, loading, reload };
}

/** Ticks every second so timers re-render. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** The word is a mark, not a text to read, so it has the same size on every screen. */
export function Logo({ className = "text-note-lg leading-normal" }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink text-[13px] font-bold text-white">N</span>
      <span>Notique</span>
    </span>
  );
}
