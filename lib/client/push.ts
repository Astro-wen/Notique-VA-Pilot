"use client";
import { useSyncExternalStore } from "react";
import type { MeResult } from "@/lib/types";
import { ApiError, OFFLINE, rpc } from "./api";

/** Notices on this phone or computer: whether it can show them, whether they are on, and turning them on and off. */

/**
 * on, off, or blocked by the phone's own settings. add: an iPhone that shows none until Notique is opened from its home
 * screen. Null: this browser cannot show notices.
 */
export type Here = "on" | "off" | "blocked" | "add" | null;

/* What she chose here, kept for each account: "on", or "off" once she turned them off or said "Not now". */
const key = (userId: string) => `notique.notices.${userId}`;
/** For a browser that keeps nothing: her choice is remembered for this visit. */
const memory = new Map<string, string>();
const heard = new Set<() => void>();

function chosen(userId: string): string | null {
  try {
    return window.localStorage.getItem(key(userId)) ?? memory.get(userId) ?? null;
  } catch {
    return memory.get(userId) ?? null;
  }
}

function choose(userId: string, choice: "on" | "off" | null) {
  if (choice) memory.set(userId, choice);
  else memory.delete(userId);
  try {
    if (choice) window.localStorage.setItem(key(userId), choice);
    else window.localStorage.removeItem(key(userId));
  } catch {
    /* Private mode. */
  }
  heard.forEach((tell) => tell());
}

/** An iPhone or an iPad. The iPad says it is a Mac, which has no touch screen. */
export const onApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** How she puts Notique on her home screen. On an iPhone, Safari 26 and later keeps Share behind a menu button. Its number stands after "Version/", the one of iOS no longer moves. */
export const shareStep = () => (/iPhone/.test(navigator.userAgent) && Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 26 ? "Tap the menu button in Safari, then Share, then Add to Home Screen." : "Tap Share, then Add to Home Screen.");
/** There is no button to look for until then, and it comes by itself. */
const BACK_HERE = "Come back to this window. The button Turn on notices shows here once notices are allowed.";
/** How she lets Notique show notices again after a no, by what she holds. */
export function allowSteps(): string[] {
  if (onApplePhone()) return ["Open Settings, then Notifications.", "Tap Notique and turn on Allow Notifications.", BACK_HERE];
  if (deviceWord() === "computer") return ["Click the icon to the left of the web address.", "Allow notifications for this site.", BACK_HERE];
  return fromIcon()
    ? ["Open Settings, then Apps, then Notique.", "Tap Notifications and turn them on.", BACK_HERE]
    : ["Find the web address at the top of the screen, outside Notique. Tap the icon to the left of it.", "Tap Permissions, then Notifications, and allow them.", BACK_HERE];
}
/** Opened from the icon on the home screen. */
export const fromIcon = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** What she holds, as the screens call it. */
export const deviceWord = () => (window.matchMedia("(pointer: coarse)").matches ? "phone" : "computer");

function here(userId: string): Here {
  if (onApplePhone() && !fromIcon()) return "add";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return null;
  if (Notification.permission === "denied") return "blocked";
  return chosen(userId) === "on" && Notification.permission === "granted" ? "on" : "off";
}

const listen = (tell: () => void) => {
  heard.add(tell);
  // She may come back from the phone's own settings.
  document.addEventListener("visibilitychange", tell);
  // The browser's own sheet over the page does not hide the page, it only takes the focus.
  window.addEventListener("focus", tell);
  return () => {
    heard.delete(tell);
    document.removeEventListener("visibilitychange", tell);
    window.removeEventListener("focus", tell);
  };
};

/** Whether notices are on for this phone. Null where there is nothing to turn on. */
export function useNotices(me: MeResult | null): Here {
  const id = me?.push_key ? me.profile.id : null;
  return useSyncExternalStore(listen, () => (id ? here(id) : null), () => null);
}

/** Whether to offer them: she has not turned them on here, and never answered either. */
export const toOffer = (userId: string): boolean => chosen(userId) === null;
/** "Not now". It holds for this phone. */
export const notNow = (userId: string) => choose(userId, "off");

const current = async (): Promise<PushSubscription | null> => (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;

/** The address of this phone, when it has one. */
export const thisPhone = async (): Promise<string | undefined> => (await current().catch(() => null))?.endpoint;

/** Makes the address this phone gets notices at, or finds the one it has, and saves it. quiet: without a first notice. */
async function save(publicKey: string, quiet?: boolean) {
  await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  const { pushManager } = await navigator.serviceWorker.ready;
  const wanted = { userVisibleOnly: true, applicationServerKey: publicKey };
  const made = await pushManager.subscribe(wanted).catch(async (err) => {
    // One made for another key of the site takes no other. It is of no use any more.
    const old = await pushManager.getSubscription();
    if (!old) throw err;
    await old.unsubscribe();
    return pushManager.subscribe(wanted);
  });
  const { endpoint, keys } = made.toJSON();
  await rpc("savePushDevice", { endpoint, p256dh: keys?.p256dh, auth: keys?.auth, quiet });
}

/** From her tap, because only then may the phone ask her. When she says no there, nothing is on. */
export async function turnOn(me: MeResult): Promise<void> {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return heard.forEach((tell) => tell());
  try {
    await save(me.push_key as string);
  } catch (err) {
    console.error(err);
    if (err instanceof ApiError) throw err;
    // The browser's own words are not for her.
    throw new Error(navigator.onLine ? "That did not work. Try again in a moment." : OFFLINE);
  }
  choose(me.profile.id, "on");
}

export async function turnOff(me: MeResult): Promise<void> {
  const made = await current();
  if (made) {
    await rpc("removePushDevice", { endpoint: made.endpoint });
    await made.unsubscribe().catch(() => {});
  }
  choose(me.profile.id, "off");
}

/** On every opening, without a word: a phone where they are on is saved again, in case its address changed or was lost. */
export async function keepNotices(me: MeResult): Promise<void> {
  if (!me.push_key || here(me.profile.id) !== "on") return;
  try {
    await save(me.push_key, true);
  } catch (err) {
    // The phone gives no address any more, so nothing is on. A server that did not answer says nothing about it.
    if (navigator.onLine && !(await current().catch(() => null))) choose(me.profile.id, null);
    console.error(err);
  }
}

/** She signs out: whoever uses this phone next sees none of her notices. */
export async function leavePhone(me: MeResult): Promise<void> {
  if (chosen(me.profile.id) !== "on") return;
  const made = await current().catch(() => null);
  if (made) await Promise.allSettled([rpc("removePushDevice", { endpoint: made.endpoint }), made.unsubscribe()]);
  choose(me.profile.id, null);
}
