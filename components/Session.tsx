"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readSession, rpc, supabase, ApiError, OFFLINE, SESSION_REFUSED, USER_REFUSED } from "@/lib/client/api";
import type { MeResult, Role } from "@/lib/types";
import { leavePhone } from "@/lib/client/push";
import { commitHeld } from "./va/live";
import { AskContact, useContact } from "./AskContact";
import { Button, Logo, Spinner } from "./ui";

/** The session is read again this often while the page is looked at. */
const AGAIN_MS = 60000;

interface SessionState {
  status: "loading" | "anon" | "ready" | "error";
  me: MeResult | null;
  error: string | null;
  /** What kind of trouble `error` is, so the screen can say what to do about it. */
  problem: "offline" | "account" | "closed" | "server" | null;
  /** Why nobody is signed in: the session ran out, or the person chose Sign out. */
  signedOut: "ended" | "left" | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionState>({ status: "loading", me: null, error: null, problem: null, signedOut: null, refresh: async () => {}, signOut: async () => {} });

/** True when a sign-in request never reached the server, as opposed to being turned down by it. */
export function neverArrived(err: { name?: string; status?: number; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return err.name === "AuthRetryableFetchError" || err.status === 0 || /failed to fetch|network|load failed/i.test(err.message ?? "");
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SessionState["status"]>("loading");
  const [me, setMe] = useState<MeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<SessionState["problem"]>(null);
  const [signedOut, setSignedOut] = useState<SessionState["signedOut"]>(null);

  const hasMe = useRef(false);
  // True from the moment the person presses Sign out, so the sign-out that follows is not read as a session running out.
  const leaving = useRef(false);
  // True while the session is being looked at, so one look does not start another.
  const checking = useRef(false);
  const lastRead = useRef(0);
  // Counts the sign-outs, so a read that was under way does not bring the person back.
  const outs = useRef(0);

  const check = useCallback(async () => {
    const stored = await readSession();
    const session = stored.data.session;
    if (!session) {
      // A saved session that could not be renewed for lack of a connection is still a session.
      if (stored.error && neverArrived(stored.error)) {
        if (hasMe.current) return;
        setError(OFFLINE);
        setProblem("offline");
        setStatus("error");
        return;
      }
      if (stored.error || hasMe.current) setSignedOut((why) => why ?? "ended");
      hasMe.current = false;
      setMe(null);
      setStatus("anon");
      return;
    }
    try {
      const out = outs.current;
      const result = await rpc<MeResult>("me");
      if (out !== outs.current) return;
      hasMe.current = true;
      leaving.current = false;
      // Nothing new is no reason to draw the screen again.
      setMe((now) => (JSON.stringify(now) === JSON.stringify(result) ? now : result));
      setError(null);
      setProblem(null);
      setSignedOut(null);
      setStatus("ready");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // The server turned this session down. Ask the sign-in service whether the session itself is still good.
        const check = await supabase().auth.getUser();
        if (check.error && neverArrived(check.error)) {
          if (hasMe.current) return;
          setError(OFFLINE);
          setProblem("offline");
          setStatus("error");
          return;
        }
        hasMe.current = false;
        setMe(null);
        if (check.error || !check.data.user) {
          // It ran out. Clear it here and send the person to sign in again, with a word about why.
          leaving.current = true;
          await supabase().auth.signOut({ scope: "local" }).catch(() => {});
          leaving.current = false;
          setSignedOut("ended");
          setStatus("anon");
          return;
        }
        setError(err.message);
        setProblem(err.code === "closed" ? "closed" : "account");
        setStatus("error");
        return;
      }
      // A passing network or server hiccup must not tear down the page someone is working in.
      if (hasMe.current) return;
      setError((err as Error).message);
      setProblem(err instanceof ApiError && err.status === 0 ? "offline" : "server");
      setStatus("error");
    }
  }, []);

  const refresh = useCallback(async () => {
    checking.current = true;
    lastRead.current = Date.now();
    try {
      await check();
    } finally {
      checking.current = false;
    }
  }, [check]);

  useEffect(() => {
    // A session can end while a screen is open. The next request is then turned down, and the person
    // should be asked to sign in again, not left reading an error.
    const refused = () => {
      if (hasMe.current && !checking.current) refresh();
    };
    window.addEventListener(SESSION_REFUSED, refused);
    window.addEventListener(USER_REFUSED, refused);
    return () => {
      window.removeEventListener(SESSION_REFUSED, refused);
      window.removeEventListener(USER_REFUSED, refused);
    };
  }, [refresh]);

  // Who serves whom changes in Admin while a page is open. It is read again here, for every screen.
  useEffect(() => {
    if (status !== "ready") return;
    const again = () => {
      if (document.visibilityState === "visible" && !checking.current && !leaving.current && Date.now() - lastRead.current >= AGAIN_MS) refresh();
    };
    // Looked at more often than it is read, so a page that was hidden for a moment does not wait a whole turn longer.
    const id = window.setInterval(again, AGAIN_MS / 6);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", again);
    };
  }, [status, refresh]);

  useEffect(() => {
    refresh();
    const sub = supabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        outs.current += 1;
        if (!leaving.current && hasMe.current) setSignedOut("ended");
        hasMe.current = false;
        setMe(null);
        setStatus("anon");
      }
    });
    return () => sub.data.subscription.unsubscribe();
  }, [refresh]);

  const signOut = useCallback(async () => {
    leaving.current = true;
    outs.current += 1;
    setSignedOut("left");
    // A removal that still offers Undo goes out first, while there is a session to send it with. A slow one does not hold the person here.
    // This phone comes off her list for notices the same way.
    await Promise.race([Promise.all([commitHeld("").catch(() => {}), me ? leavePhone(me).catch(() => {}) : null]), new Promise((done) => window.setTimeout(done, 2000))]);
    // Local scope clears this browser's session even when the network request fails.
    await supabase().auth.signOut({ scope: "local" }).catch(() => {});
    hasMe.current = false;
    leaving.current = false;
    setMe(null);
    setStatus("anon");
  }, [me]);

  return <SessionContext.Provider value={{ status, me, error, problem, signedOut, refresh, signOut }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}

export function homeFor(role: Role): string {
  return role === "agent" ? "/agent" : "/va";
}

/** The screens each role can open. A link to anything else leads to the role's home. */
const SCREENS: Record<Role, string[]> = { agent: ["agent", "help"], va: ["va", "help"], admin: ["va", "admin", "help"] };

/** The sign-in address that remembers the screen someone was on, or was sent a link to. */
function signInPath(): string {
  const here = window.location.pathname + window.location.search;
  return ["/", "/agent", "/va", "/login"].includes(here) ? "/login" : `/login?next=${encodeURIComponent(here)}`;
}

/** Where to go once signed in: the screen the person was heading for when it is one of ours and theirs, else home. */
export function afterSignIn(role: Role): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  // Only a plain path into this product, never an address that could lead somewhere else.
  const match = /^\/([a-z]+)(\?[\w\-=&%.~+]*)?$/.exec(next);
  return match && SCREENS[role].includes(match[1]) ? next : homeFor(role);
}

/* The screen the person was on before this one, known only while they move inside the product. A fresh page load starts over. */
let screenNow: string | null = null;
let screenBefore: string | null = null;

/** For Help: goes back to the screen the person came from, or home when they arrived here directly. */
export function useLeave(): () => void {
  const router = useRouter();
  const { me } = useSession();
  return () => {
    if (screenBefore && screenBefore !== window.location.pathname) router.back();
    else router.push(homeFor(me?.profile.role ?? "agent"));
  };
}

/** The wait before a screen shows. A quick check shows nothing at all. */
export function SessionLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner />
    </div>
  );
}

/** Asked for only when it is said. */
function AskNotique() {
  return <AskContact contact={useContact()} />;
}

/** Shown in place of a screen when the account could not be loaded. Says what happened and what to do. */
export function SessionProblem() {
  const { problem, refresh, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const retry = useCallback(async () => {
    setBusy(true);
    await refresh();
    setBusy(false);
  }, [refresh]);
  // Trying again changes nothing here. Somebody at Notique does.
  const noWay = problem === "account" || problem === "closed";
  // When the connection comes back the screen loads on its own.
  useEffect(() => {
    if (noWay) return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [noWay, retry]);

  const title = problem === "offline" ? "You are offline" : problem === "account" ? "This account is not ready yet" : problem === "closed" ? "This account is closed" : "Notique did not load";
  const body = problem === "offline" ? "Check your connection." : noWay ? <AskNotique /> : null;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col px-6 pt-[16vh]" role="alert">
      <Logo className="text-lg" />
      <h1 className="mt-8 text-title-sm font-semibold">{title}</h1>
      {body ? <p className="mt-1 text-read-lg text-ink-2">{body}</p> : null}
      <div className="mt-6">
        {noWay ? (
          <Button variant="primary" size="lg" className="w-full" onClick={() => signOut()}>
            Sign out
          </Button>
        ) : (
          <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={retry}>
            Try again
          </Button>
        )}
      </div>
    </main>
  );
}

/** Renders children only for signed-in users with one of the given roles. */
export function Authed({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { status, me, signedOut } = useSession();
  const router = useRouter();
  const role = me?.profile.role;
  const allowed = !!role && roles.includes(role);

  useEffect(() => {
    const here = window.location.pathname;
    if (screenNow === here) return;
    screenBefore = screenNow;
    screenNow = here;
  }, []);

  useEffect(() => {
    // Someone who pressed Sign out starts fresh. Anyone else comes back to the screen they were on.
    if (status === "anon") {
      // Signing in replaces this screen in the browser's history, so there is nothing to go back to.
      screenNow = screenBefore = null;
      router.replace(signedOut === "left" ? "/login" : signInPath());
    } else if (status === "ready" && role && !allowed) router.replace(homeFor(role));
  }, [status, role, allowed, signedOut, router]);

  if (status === "error") return <SessionProblem />;
  if (status !== "ready" || !allowed) return <SessionLoading />;
  return <>{children}</>;
}
