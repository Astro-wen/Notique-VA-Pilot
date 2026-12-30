"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, CircleHelp, KeyRound, Lightbulb, LogOut, MessageSquareText, Phone, UserRound, Users } from "lucide-react";
import { ChangePassword } from "./ChangePassword";
import { useSession } from "./Session";
import { YourDetails } from "./YourDetails";
import { replayTours } from "./Coach";
import { NoticesWindow } from "./agent/Notices";
import { useNotices } from "@/lib/client/push";
import { composing, motionMs, usePresence } from "./ui";
import { firstName } from "@/lib/client/who";

export function UserMenu() {
  const { me, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState(false);
  const [notices, setNotices] = useState(false);
  const here = useNotices(me);
  const [details, setDetails] = useState(false);
  // The menu stays on screen while it closes back into its button.
  const { mounted, closing } = usePresence(open, () => motionMs("--motion-overlay-exit"));
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const profile = me?.profile;
  const pathname = usePathname();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (composing(e)) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        button.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
      if (items.length === 0) return;
      e.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1;
      items[next].focus();
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  if (!profile) return null;
  const initials = profile.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const item = "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 text-left text-read text-ink-2 hover:bg-page hover:text-ink pointer-coarse:min-h-11";
  // Only the console has tips to come back to. They speak about the person someone works with, so without one there are none to show.
  const tips = profile.role === "admin" || (profile.role === "va" && !!me?.agents?.length);
  const icon = "h-4 w-4 shrink-0 text-ink-3";
  const assistant = firstName(me?.assistant);
  const number = me?.assistant_phone;
  return (
    <div ref={ref} className="relative">
      <button ref={button} type="button" aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="btn btn-press btn-press-icon flex h-8 w-8 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white">
        {initials || "N"}
      </button>
      {mounted ? (
        <div ref={list} role="menu" aria-label="Account" data-closing={closing || undefined} inert={closing} className="pop absolute right-0 top-full z-40 mt-2 w-60 origin-top-right rounded-xl border border-line bg-white p-2 shadow-lg">
          <div className="px-2 pb-2">
            <div className="[overflow-wrap:anywhere] text-read font-semibold">{profile.name}</div>
            <div className="[overflow-wrap:anywhere] text-note-sm text-ink-3">{profile.email}</div>
          </div>
          <div className="border-t border-line pt-1">
            {assistant && number ? (
              <>
                <a role="menuitem" className={item} href={`sms:${number}`} onClick={() => setOpen(false)}>
                  <MessageSquareText className={icon} aria-hidden /> Text {assistant}
                </a>
                <a role="menuitem" className={item} href={`tel:${number}`} onClick={() => setOpen(false)}>
                  <Phone className={icon} aria-hidden /> Call {assistant}
                </a>
              </>
            ) : null}
            <Link role="menuitem" className={item} href="/help" onClick={() => setOpen(false)}>
              <CircleHelp className={icon} aria-hidden /> Help
            </Link>
            {here ? (
              <button
                role="menuitem"
                className={item}
                onClick={() => {
                  setOpen(false);
                  button.current?.focus();
                  setNotices(true);
                }}
              >
                <Bell className={icon} aria-hidden /> Notice settings
              </button>
            ) : null}
            {tips ? (
              <button
                role="menuitem"
                className={item}
                onClick={() => {
                  setOpen(false);
                  replayTours(profile.id, "/va");
                }}
              >
                <Lightbulb className={icon} aria-hidden /> Show tips again
              </button>
            ) : null}
            {profile.role === "admin" && pathname !== "/admin" ? (
              <Link role="menuitem" className={item} href="/admin" onClick={() => setOpen(false)}>
                <Users className={icon} aria-hidden /> People
              </Link>
            ) : null}
          </div>
          <div className="mt-1 border-t border-line pt-1">
            {profile.role === "agent" ? (
              <button
                role="menuitem"
                className={item}
                onClick={() => {
                  setOpen(false);
                  button.current?.focus();
                  setDetails(true);
                }}
              >
                <UserRound className={icon} aria-hidden /> Your details
              </button>
            ) : null}
            <button
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false);
                // The dialog gives the focus back to what had it, and this item is leaving.
                button.current?.focus();
                setPassword(true);
              }}
            >
              <KeyRound className={icon} aria-hidden /> Change password
            </button>
            <button
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false);
                signOut();
              }}
            >
              <LogOut className={icon} aria-hidden /> Sign out
            </button>
          </div>
        </div>
      ) : null}
      <ChangePassword open={password} onClose={() => setPassword(false)} />
      {me?.push_key ? <NoticesWindow open={notices} onClose={() => setNotices(false)} /> : null}
      {profile.role === "agent" ? <YourDetails open={details} onClose={() => setDetails(false)} /> : null}
    </div>
  );
}
