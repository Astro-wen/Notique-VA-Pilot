"use client";
import { Fragment, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3, ClipboardList, FolderKanban, Inbox, ListChecks, Mail, MessagesSquare, Users, X } from "lucide-react";
import { USER_REFUSED, rpc } from "@/lib/client/api";
import { tzAbbr } from "@/lib/client/format";
import { names } from "@/lib/client/who";
import type { AgentSummary, MeResult, WorkItem } from "@/lib/types";
import { Coach, vaHelp } from "../Coach";
import { useSession } from "../Session";
import { UserMenu } from "../UserMenu";
import { Card, Empty, Fold, IconButton, Logo, Select, cx, motionMs } from "../ui";
import { MailPage } from "./MailSource";
import { Queue } from "./Queue";
import { Verify } from "./Verify";
import { mustStay } from "./live";
import { ProjectList, ProjectView } from "./Projects";
import { TasksView } from "./Tasks";
import { Qc } from "./Qc";
import { Checkin } from "./Checkin";
import { AgentPreview } from "./AgentPreview";
import { Today } from "./Today";
import { AboutUser, type AboutDrafts, type AboutNotes } from "./AboutUser";
import { afterSwitch, listWords, tabTitle } from "./words";

export type VaView = "today" | "queue" | "event" | "projects" | "project" | "tasks" | "checkin" | "sources" | "qc" | "preview";

export interface VaNav {
  agent: AgentSummary;
  go: (view: VaView, params?: Record<string, string | undefined>) => void;
  refreshCounts: () => void;
  /** Something of another User was opened: the console goes on with that User. */
  serve: (userId: string) => void;
  /** Messages of all the VA's Users that wait for an answer. */
  waiting: number;
}

// In the order of the VA's day: the list, then the three kinds of work, then the places to look things up.
// `apart` marks the second half, which is not daily work. Email is there only where a mailbox can be connected.
const NAV: { key: VaView; label: string; icon: React.ReactNode; also?: VaView[]; apart?: boolean }[] = [
  { key: "today", label: "Today", icon: <ListChecks className="h-4 w-4" /> },
  { key: "queue", label: "Conversations", icon: <Inbox className="h-4 w-4" />, also: ["event"] },
  { key: "tasks", label: "Tickets", icon: <ClipboardList className="h-4 w-4" /> },
  { key: "checkin", label: "Check-in", icon: <MessagesSquare className="h-4 w-4" /> },
  { key: "projects", label: "Clients", icon: <FolderKanban className="h-4 w-4" />, also: ["project", "preview"] },
  { key: "sources", label: "Email", icon: <Mail className="h-4 w-4" />, apart: true },
  { key: "qc", label: "Quality review", icon: <BarChart3 className="h-4 w-4" />, apart: true },
];

/** The section a page belongs to. A ticket, a client or its preview opened from Today, Tickets or Check-in stays with that one. */
const sectionOf = (view: VaView, from: string | null | undefined): VaView =>
  (view === "project" || view === "preview") && (from === "today" || from === "tasks" || from === "checkin") ? from : (NAV.find((n) => n.key === view || n.also?.includes(view))?.key ?? "today");

/** What the number beside a section counts, for whoever hears it. The eye reads the number alone. */
const COUNTED: Partial<Record<VaView, (n: number) => string>> = {
  today: (n) => (n === 1 ? "new message" : "new messages"),
  queue: () => "to verify",
  tasks: () => "open",
  checkin: (n) => (n === 1 ? "thing to ask" : "things to ask"),
  sources: (n) => (n === 1 ? "sender" : "senders"),
};

/** A section line answers the press. Chrome calls a line active only once the finger has left it, so a finger is followed by hand until it lifts or scrolls. A key held down is no press: the mouse has to be on the line. */
const PRESSED = "hover:active:bg-line data-pressed:bg-line";
const lifted = (e: React.PointerEvent<HTMLElement>) => void delete e.currentTarget.dataset.pressed;
const finger = {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") e.currentTarget.dataset.pressed = "";
  },
  onPointerUp: lifted,
  onPointerCancel: lifted,
  // A pen lifted beside the line sends its end elsewhere.
  onPointerLeave: lifted,
};

/** A time of app/globals.css with the one curve, for what is moved from here. */
const timing = (name: `--motion-${string}`) => ({ duration: motionMs(name), easing: getComputedStyle(document.documentElement).getPropertyValue("--motion-ease").trim() || "ease" });

/**
 * The ground of the line in use. It is a span in that line, under the words, and it glides there from the line before.
 * A press while it moves turns it round from where it is. It stands at once for the keyboard and with reduced motion.
 */
function useMark(section: VaView, focus: boolean) {
  const mark = useRef<HTMLSpanElement>(null);
  // The line it is on, how far from there it started, and its movement. This outlives the span, which is another one in each line.
  const last = useRef<{ line: HTMLElement; from: number; run: Animation | null } | null>(null);
  useLayoutEffect(() => {
    const line = mark.current?.parentElement;
    const was = last.current;
    // Out of sight the place is forgotten, so on return from a conversation nothing plays.
    if (!mark.current || !line?.offsetParent) {
      last.current = null;
      return;
    }
    if (was?.line === line) return;
    last.current = { line, from: 0, run: null };
    if (!was?.line.isConnected || line.matches(":focus-visible") || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const left = was.run ? 1 - (was.run.effect?.getComputedTiming().progress ?? 1) : 0;
    const from = was.line.offsetTop + was.from * left - line.offsetTop;
    last.current = { line, from, run: mark.current.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], timing("--motion-list-collapse")) };
  }, [section, focus]);
  return mark;
}

/** The section in use, whole in the strip with a part of its neighbour. A whole one moves nothing, and ends a slide that is still on its way to another. */
function bring(el: HTMLElement | null, slides: boolean) {
  const line = el?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
  if (!el || !line) return;
  const box = el.getBoundingClientRect();
  const by = line.left < box.left - 1 ? line.left - box.left - 32 : line.right > box.right + 1 ? line.right - box.right + 32 : 0;
  el.scrollTo({ left: el.scrollLeft + by, behavior: by && slides ? "smooth" : "auto" });
}

/**
 * The number beside a section. `user` is whose it is, null where it is everyone's. `n` is undefined until it is known.
 * One that changes comes up once. The first numbers of a User who was chosen fade in together. Those already known when
 * the name changes simply stand there, and so does everything on the first load and while the sidebar is out of sight.
 * `away` is beside a conversation. After it the next `answer` still belongs to the return, so what it changes plays nothing.
 */
function Count({ user, n, answer, away, said, pill }: { user: string | null; n: number | undefined; answer: object | null | undefined; away: boolean; said: string | null; pill: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  // `chosen`: this User took the place of another, so it is not the first load.
  // `still`: nothing has been heard since the sidebar was away.
  const last = useRef<{ user: string | null; n: number | undefined; chosen: boolean; answer: object | null | undefined; still: boolean } | null>(null);
  useLayoutEffect(() => {
    const was = last.current;
    const chosen = !!was && (was.user === user ? was.chosen : was.user !== null);
    last.current = { user, n, chosen, answer, still: away || (!!was?.still && was.user === user && was.answer === answer) };
    const count = el.current;
    if (!was || !count) return;
    const moving = count.getAnimations({ subtree: true });
    if (was.user !== user) return moving.forEach((a) => a.cancel());
    // One that is still coming up is not started again.
    if (was.n === n || was.still || !count.offsetParent || moving.length) return;
    if (was.n === undefined) {
      if (chosen) count.animate([{ opacity: 0 }, { opacity: 1 }], timing("--motion-release"));
      return;
    }
    // The pill stands still and its digit moves, unless the pill itself is new.
    const what = pill && was.n ? count.firstElementChild : count;
    what?.animate([{ opacity: 0, transform: "translateY(var(--motion-distance))" }, { opacity: 1, transform: "none" }], timing("--motion-overlay-enter"));
  }, [user, n, pill, answer, away]);
  if (!n) return null;
  return (
    <span ref={el} className={cx("px-1.5 tabular-nums", pill ? "rounded-full bg-accent text-xs text-white" : "nav-count text-[13px] leading-5")}>
      <span className="inline-block">{n}</span>
      {said ? <> <span className="sr-only">{said}</span></> : null}
    </span>
  );
}

/** What the server counts for one User. */
type Counts = { queue: number; tasks: number; checkin?: number; mail?: number };

const STORE_KEY = "notique.va.agent";
/** Pages that can hold something typed for one User. They stay open when that User is taken away. */
const HOLDS: VaView[] = ["project", "event", "checkin", "preview"];

/** The changes this VA has read, by User and time, in this browser. */
const READ_KEY = "notique.va.lost";
const lostKey = (u: { id: string; at: string }) => `${u.id} ${u.at}`;
function readLost(): string[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(READ_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}

/** The Users who were taken from this VA, while the page was open or since the last visit. Not known is not the same as taken: only a new list of Users says it. */
function useLost(me: MeResult | null) {
  const [state, setState] = useState<{ me: MeResult | null; users: AgentSummary[]; /** The ones the notice names: not one that was closed before. */ said: { id: string; name: string }[]; open: boolean }>({ me: null, users: [], said: [], open: false });
  if (me !== state.me) {
    const now = me?.agents ?? [];
    const same = me?.profile.role === "va" && state.me?.profile.id === me.profile.id;
    const gone = same ? (state.me?.agents ?? []).filter((a) => !now.some((b) => b.id === a.id)) : [];
    const still = <T extends { id: string }>(list: T[]) => (same ? list.filter((a) => !now.some((b) => b.id === a.id)) : []);
    const read = me?.lost?.length ? readLost() : [];
    const away = (me?.lost ?? []).filter((u) => !read.includes(lostKey(u)) && ![...gone, ...state.said].some((a) => a.id === u.id));
    const fresh = [...gone, ...away];
    const said = [...(state.open || !fresh.length ? still(state.said) : []), ...fresh];
    setState({ me, users: [...still(state.users), ...gone], said, open: fresh.length > 0 || (state.open && said.length > 0) });
  }
  const told = state.me?.lost;
  useEffect(() => {
    if (!told?.length) return;
    try {
      window.localStorage.setItem(READ_KEY, JSON.stringify([...new Set([...readLost(), ...told.map(lostKey)])].slice(-50)));
    } catch {
      // Without a store the sentence shows once more next time.
    }
  }, [told]);
  return { users: state.users, names: names(state.said.map((u) => u.name.split(" ")[0])), open: state.open, close: () => setState((s) => ({ ...s, open: false })) };
}

export function Console() {
  const { me, refresh } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const agents = useMemo(() => me?.agents ?? [], [me]);
  const lost = useLost(me);
  const mail = !!me?.mail;
  const sections = NAV.filter((n) => n.key !== "sources" || mail);
  const asked = (params.get("view") as VaView) || "today";
  // An old link to the email page, where there is no email: what else it held is on Conversations.
  const view = asked === "sources" && !mail ? "queue" : asked;
  // The section marked in the sidebar and the strip. The address can wait for the server, so a press marks its section
  // at once. That ends by itself with the navigation: when the page is there, and also when another one took its place.
  const here = sectionOf(view, params.get("from"));
  const [section, showSection] = useOptimistic(here);
  const [agentId, setAgentId] = useState<string | null>(null);
  // By User, for as long as the console is open: whoever was served before has the last numbers at once, and the next answer corrects them.
  const [countsOf, setCountsOf] = useState<Record<string, Counts>>({});
  const counts = agentId ? countsOf[agentId] : undefined;

  // The address says whose work this is. It is read once each time it changes, so a choice made on the page stands.
  const readParams = useRef<typeof params | null>(null);
  useEffect(() => {
    if (agents.length === 0) return;
    // A User was taken away while something of theirs is open. What stands on that page stays until the VA leaves it.
    if (agentId && HOLDS.includes(view) && lost.users.some((u) => u.id === agentId)) return;
    const fromUrl = readParams.current === params ? null : params.get("agent");
    readParams.current = params;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORE_KEY);
    } catch {
      stored = null;
    }
    const pick = [fromUrl, agentId, stored].find((id) => id && agents.some((a) => a.id === id)) ?? agents[0].id;
    if (pick !== agentId) setAgentId(pick);
  }, [agents, params, agentId, view, lost.users]);

  const agent = agents.find((a) => a.id === agentId) ?? (HOLDS.includes(view) ? lost.users.find((a) => a.id === agentId) : null) ?? null;
  // A list of that User has nothing to show any more.
  const listGone = !!agentId && view !== "today" && !HOLDS.includes(view) && lost.users.some((a) => a.id === agentId);
  useEffect(() => {
    if (listGone) router.replace("/va");
  }, [listGone, router]);

  // The address of a User who was taken away. Its page has nothing to show, so it gives way to Today, before it says so in red. One that was open already stays.
  const asks = params.get("agent");
  const notTheirs = me?.profile.role === "va" && HOLDS.includes(view) && !!asks && asks !== agentId && !agents.some((a) => a.id === asks);
  useEffect(() => {
    if (!notTheirs) return;
    const leave = () => window.history.replaceState(null, "", "/va");
    window.addEventListener(USER_REFUSED, leave);
    return () => window.removeEventListener(USER_REFUSED, leave);
  }, [notTheirs]);

  // It counts what all the Users wrote and did, so it is no part of the counts of one User.
  const [news, setNews] = useState<{ waiting: number } | null>(null);
  const waiting = news?.waiting ?? 0;
  // The number when it last went up, for whoever does not see it. Empty once it falls, so the same words can be said again.
  const [risen, setRisen] = useState(0);
  // An answer older than what is shown does not count. Before the first one nothing is known, so nothing is new.
  const heard = useRef<{ asked: number; shown: number; waiting: number | null }>({ asked: 0, shown: 0, waiting: null });
  const refreshWaiting = useCallback(() => {
    const turn = ++heard.current.asked;
    rpc<{ waiting: number }>("vaMessages")
      .then((r) => {
        if (turn < heard.current.shown) return;
        const before = heard.current.waiting;
        heard.current = { ...heard.current, shown: turn, waiting: r.waiting };
        setNews(r);
        if (before !== null && r.waiting !== before) setRisen(r.waiting > before ? r.waiting : 0);
      })
      .catch(() => {});
  }, []);
  // Every 30 seconds, as Today does, and with each page. Also behind another tab: that is where the title is read.
  useEffect(() => {
    refreshWaiting();
    const again = () => document.visibilityState === "visible" && refreshWaiting();
    const id = window.setInterval(refreshWaiting, 30000);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refreshWaiting, view]);
  useEffect(() => {
    document.title = tabTitle(waiting);
    return () => {
      document.title = tabTitle(0);
    };
  }, [waiting, params]);

  // The numbers stand under the User's name. An answer about the one before does not count, nor one older than what is shown.
  const counted = useRef({ user: agentId, asked: 0, shown: 0 });
  const refreshCounts = useCallback(() => {
    if (!agentId) return;
    const turn = ++counted.current.asked;
    rpc<Counts>("vaCounts", { agent_id: agentId })
      .then((r) => {
        if (counted.current.user !== agentId || turn < counted.current.shown) return;
        counted.current.shown = turn;
        setCountsOf((all) => ({ ...all, [agentId]: r }));
      })
      .catch(() => {});
  }, [agentId]);

  useEffect(() => {
    counted.current.user = agentId;
  }, [agentId]);
  // As often as the lists beside them, so the two agree. Until the answer is there the numbers stay.
  useEffect(() => {
    refreshCounts();
    const again = () => document.visibilityState === "visible" && refreshCounts();
    const id = window.setInterval(again, 30000);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refreshCounts, view]);

  const go = useCallback(
    (next: VaView, extra?: Record<string, string | undefined>) => {
      const qs = new URLSearchParams();
      qs.set("view", next);
      // Every page that belongs to one User says so in its address, so Back also brings back the right User.
      if (next !== "today" && agentId) qs.set("agent", agentId);
      // A conversation opened from a ticket knows its way back to that ticket.
      if (next === "event" && view === "project" && params.get("task")) {
        for (const [k, v] of Object.entries({ from: "ticket", project: params.get("id"), tab: params.get("tab"), task: params.get("task"), via: params.get("from") })) if (v) qs.set(k, v);
      }
      for (const [k, v] of Object.entries(extra ?? {})) if (v) qs.set(k, v);
      for (const [k, v] of Object.entries(listWords(new URLSearchParams(window.location.search), qs))) if (v && !qs.has(k)) qs.set(k, v);
      // Today puts itself back where it was left.
      startTransition(() => {
        // A conversation takes the sidebar away, so on the way there nothing in it moves.
        showSection(next === "event" ? here : sectionOf(next === "sources" && !mail ? "queue" : next, extra?.from));
        router.push(`/va?${qs.toString()}`, { scroll: next !== "today" || view === "today" });
      });
    },
    [router, agentId, view, params, here, mail, showSection],
  );

  function serve(id: string) {
    setAgentId(id);
    try {
      window.localStorage.setItem(STORE_KEY, id);
    } catch {
      /* Private mode. The choice lasts for this visit only. */
    }
  }

  function chooseAgent(id: string) {
    if (mustStay()) return;
    serve(id);
    refresh();
    // A section that was pressed and still waits for its page is where the VA is going, now with this User.
    const to = section === here ? view : section;
    // Today is about everyone. It stays as it is, and only the numbers under the name change.
    if (to === "today") return;
    go(afterSwitch(to, !!params.get("task")), { agent: id });
  }

  /** Opens the place where the work of a Today row is done, serving the User the row belongs to. */
  function openWork(item: Pick<WorkItem, "key" | "user_id" | "open">) {
    const to = item.open;
    if (to.to === "admin")
      return startTransition(() => {
        showSection(here);
        router.push(`/admin?user=${to.user_id}`);
      });
    if (item.user_id !== agentId) serve(item.user_id);
    const whose = { agent: item.user_id };
    if (to.to === "ticket") go("project", { id: to.project_id, tab: "tickets", task: to.task_id, from: "today", at: item.key.includes("message:") ? "thread" : undefined, ...whose });
    else if (to.to === "client") go("project", { id: to.project_id, tab: to.tab ?? "profile", from: "today", note: to.note, ...whose });
    else if (to.to === "conversation") go("event", { id: to.event_id, from: "today", ...whose });
    else if (to.to === "checkin") go("checkin", whose);
    else if (to.to === "sources") go("sources", { focus: "senders", ...whose });
    else go("queue", whose);
  }

  /** What is on screen belongs to this User. Nothing happens when it is the one served already, or not one of this VA's. */
  function serveOwner(id: string) {
    if (id !== agentId && agents.some((a) => a.id === id)) serve(id);
  }

  const refreshAll = useCallback(() => {
    refreshCounts();
    refreshWaiting();
  }, [refreshCounts, refreshWaiting]);
  const nav: VaNav | null = agent ? { agent, go, refreshCounts: refreshAll, serve: serveOwner, waiting } : null;
  /** Opens the full list of one User, from a long group on Today. */
  function openList(to: "tasks" | "queue" | "sources", userId: string) {
    if (userId !== agentId) serve(userId);
    go(to, { agent: userId, ...(to === "sources" ? { focus: "senders" } : {}) });
  }

  const focus = view === "event";
  // A conversation goes back to where it was opened: Today, a ticket, Quality review, or else the queue.
  const goBack = () => {
    if (params.get("from") === "today") go("today");
    else if (params.get("from") === "ticket" && params.get("project")) go("project", { id: params.get("project") ?? undefined, tab: params.get("tab") ?? "tickets", task: params.get("task") ?? undefined, from: params.get("via") ?? undefined });
    else if (params.get("from") === "qc") go("qc", { range: params.get("range") ?? undefined, open: params.get("open") ?? undefined });
    else go("queue");
  };
  // What is wrong everywhere is no message that came in.
  const admin = me?.profile.role === "admin";
  const verifyNav: VaNav | null = nav && { ...nav, waiting: admin ? 0 : waiting, go: (next, extra) => (next === "queue" ? goBack() : go(next, extra)) };

  // On a phone the sections are a strip that scrolls sideways. One that is cut off comes into view with a part of its neighbour.
  // It slides only where the strip stood there already. On a first visit, back from a conversation and on a turned phone it is simply in its place.
  const strip = useRef<HTMLElement>(null);
  const stripWas = useRef<{ el: HTMLElement; section: VaView } | null>(null);
  useEffect(() => {
    const el = strip.current;
    const was = stripWas.current;
    stripWas.current = el && { el, section };
    bring(el, !!el && was?.el === el && was.section !== section && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [section, focus]);
  // Turned on its side a phone has the sidebar, and the strip forgets how far it was moved.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    let wide = el.clientWidth;
    const turned = new ResizeObserver(() => {
      if (el.clientWidth === wide) return;
      wide = el.clientWidth;
      bring(el, false);
    });
    turned.observe(el);
    return () => turned.disconnect();
  }, [focus]);

  // Shared by the two places About opens from: what was typed, and what was read of each User.
  const [aboutDrafts, setAboutDrafts] = useState<AboutDrafts>({});
  const [aboutNotes, setAboutNotes] = useState<AboutNotes>({});
  const aboutWords = { drafts: aboutDrafts, setDrafts: setAboutDrafts, notes: aboutNotes, setNotes: setAboutNotes };
  // What was kept of a User goes once that User is no longer this VA's. The one whose page still stands goes when the VA leaves it.
  useEffect(() => {
    const still = <T,>(all: Record<string, T>) => {
      const left = Object.entries(all).filter(([id]) => id === agentId || agents.some((a) => a.id === id));
      return left.length === Object.keys(all).length ? all : Object.fromEntries(left);
    };
    setCountsOf(still);
    setAboutNotes(still);
  }, [agents, agentId]);
  /** Who is served, to read and to change. It stands over that User's sections in the sidebar, and in the header where there is no sidebar: on a phone and beside a conversation. */
  const served = (sidebar: boolean) =>
    agents.length > 0 && agent ? (
      <div data-tour="agent-select" className={cx("min-w-0 items-center text-[13px] text-ink-3", sidebar ? "mb-1 mt-4 flex flex-wrap gap-x-2 gap-y-1 px-2.5" : "flex gap-2", !sidebar && !focus && "md:hidden")}>
        {agents.length === 1 ? (
          <span className={cx("text-sm font-medium text-ink", sidebar && "w-full truncate")} title={sidebar ? agent.name : undefined}>
            <span className="sr-only">User </span>
            {agent.name}
          </span>
        ) : (
          <Select aria-label="User" className={cx("!h-8 min-w-0 font-medium text-ink", sidebar ? "-mx-2.5 !w-[calc(100%+1.25rem)] !pl-[9px]" : "!w-auto max-w-56 sm:max-w-72")} title={agent.name} value={agent.id} onChange={(e) => chooseAgent(e.target.value)}>
            {agents.includes(agent) ? null : (
              <option value={agent.id} hidden>
                {agent.name}
              </option>
            )}
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.id !== agent.id && a.pending_events ? ` (${a.pending_events} to verify)` : ""}
              </option>
            ))}
          </Select>
        )}
        <AboutUser user={agent} words={aboutWords} />
        <span className={cx("text-xs", sidebar ? "ml-auto pr-1.5 leading-6" : "hidden md:inline")}>{tzAbbr(agent.timezone)}</span>
      </div>
    ) : null;

  const mark = useMark(section, focus);

  return (
    <div className="flex min-h-screen flex-col">
      <Coach name="va" steps={vaHelp(me, agent?.name ?? null, view)} about={agentId} ready={!!agent} primary />
      {/* One above the strip of sections, which the menu would go under in a low window. */}
      <header className="sticky top-0 z-[31] flex h-14 items-center gap-3 border-b border-line bg-white px-4">
        <Link href="/va" aria-label="Today" onClick={(e) => mustStay() && e.preventDefault()} onNavigate={() => startTransition(() => showSection("today"))}>
          <Logo />
        </Link>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          {view === "today" ? null : served(false)}
          <UserMenu />
        </div>
      </header>

      <p role="status" className="sr-only">
        {risen && !admin ? `${risen} ${COUNTED.today?.(risen)}` : null}
      </p>

      <div className="flex flex-1">
        {/* Beside a conversation it is only out of sight, so on return it stands there whole. */}
        <nav aria-label="Sections" className={cx("sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 shrink-0 flex-col gap-1 border-r border-line bg-white p-3 overflow-x-hidden overflow-y-auto", !focus && "md:flex")}>
          {sections.map((n, i) => {
            const active = n.key === section;
            // Today counts what everyone wrote. The others count the work of the User named above them.
            const count = n.key === "today" ? news?.waiting : !agent ? undefined : n.key === "queue" ? counts?.queue : n.key === "tasks" ? counts?.tasks : n.key === "checkin" ? counts?.checkin : n.key === "sources" ? counts?.mail : undefined;
            // An admin's number beside Today counts several kinds of things that are wrong. No one word is true of them all.
            const said = count && !(admin && n.key === "today") ? COUNTED[n.key]?.(count) : null;
            return (
              <Fragment key={n.key}>
                <button {...finger} onClick={() => go(n.key)} aria-current={active ? "page" : undefined} className={cx("nav-line flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-sm focus-visible:-outline-offset-2", n.apart && !sections[i - 1]?.apart && "mt-4", active ? "font-semibold text-accent" : "text-ink-2 hover:bg-page", PRESSED)}>
                  {active ? <span ref={mark} aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-md bg-accent-soft" /> : null}
                  {n.icon}
                  <span className="flex-1 whitespace-nowrap text-left">{n.label}</span>
                  {COUNTED[n.key] ? <Count user={n.key === "today" ? null : agentId} n={count} answer={n.key === "today" ? news : counts} away={focus} said={said ?? null} pill={n.key === "today"} /> : null}
                </button>
                {n.key === "today" ? served(true) : null}
              </Fragment>
            );
          })}
          {me?.profile.role === "admin" ? (
            <Link href="/admin" {...finger} onNavigate={() => startTransition(() => showSection(here))} className={cx("nav-line mt-4 flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-sm text-ink-2 hover:bg-page focus-visible:-outline-offset-2", PRESSED)}>
              <Users className="h-4 w-4" /> People
            </Link>
          ) : null}
        </nav>

        <main className={cx("min-w-0 flex-1", focus ? nav && "lg:flex lg:h-[calc(100dvh-3.5rem)] lg:flex-col" : "px-4 py-5 pb-24 md:px-6 md:pb-8")}>
          <Fold open={lost.open && !!nav} enter className="sticky top-14 z-20 shrink-0">
            <div className={focus ? "px-4 py-3" : "pb-4 pt-2"}>
              <div role="status" className={cx("mx-auto flex items-center gap-3 rounded-lg bg-warn-soft py-1.5 pl-3 pr-1.5 text-[13px] text-warn", !focus && "max-w-6xl")}>
                <span className="flex-1">You no longer work with {lost.names}. Everything you saved is still there.</span>
                <IconButton label="Close" onClick={lost.close}>
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
            </div>
          </Fold>
          {!nav ? (
            <Card className="mx-auto mt-10 max-w-md">
              <Empty
                icon={<Inbox className="h-5 w-5" />}
                title={lost.names ? `You no longer work with ${lost.names}` : me?.had_users ? "No Users assigned" : "No Users assigned yet"}
                body={me?.profile.role === "admin" ? "Add a User in People." : lost.names ? "Everything you saved is still there. Ask your admin." : "Ask your admin to add a User for you."}
                action={
                  me?.profile.role === "admin" ? (
                    <Link href="/admin" className="inline-flex h-9 items-center rounded-md bg-ink px-4 text-sm font-medium text-white">
                      Open People
                    </Link>
                  ) : null
                }
              />
            </Card>
          ) : view === "event" ? (
            <Verify nav={verifyNav ?? nav} eventId={params.get("id") ?? ""} />
          ) : view === "projects" ? (
            <ProjectList nav={nav} />
          ) : view === "project" ? (
            <ProjectView nav={nav} projectId={params.get("id") ?? ""} tab={params.get("tab") ?? "tickets"} taskId={params.get("task")} note={params.get("note")} />
          ) : view === "preview" ? (
            <AgentPreview nav={nav} />
          ) : view === "tasks" ? (
            <TasksView nav={nav} />
          ) : view === "checkin" ? (
            <Checkin key={nav.agent.id} nav={nav} />
          ) : view === "sources" ? (
            <MailPage nav={nav} />
          ) : view === "qc" ? (
            <Qc nav={nav} />
          ) : view === "queue" ? (
            <Queue nav={nav} />
          ) : (
            <Today viewerId={me?.profile.id ?? ""} admin={me?.profile.role === "admin"} users={agents} onOpen={openWork} onList={openList} />
          )}
        </main>
      </div>

      {!focus ? (
        <nav ref={strip} aria-label="Sections" className="fixed left-0 right-(--bar-room) bottom-0 z-30 flex overflow-x-auto border-t border-line bg-white [scrollbar-width:none] md:hidden">
          {sections.map((n) => {
            const active = n.key === section;
            return (
              <button key={n.key} {...finger} onClick={() => go(n.key)} aria-current={active ? "page" : undefined} className={cx("nav-line flex h-14 min-w-16 flex-[1_0_auto] flex-col items-center justify-center gap-0.5 whitespace-nowrap px-2 text-xs focus-visible:-outline-offset-2", active ? "font-semibold text-accent" : "text-ink-3 hover:active:text-ink-2 data-pressed:text-ink-2", PRESSED)}>
                {n.icon}
                <span className="bold-room" data-label={n.label}>
                  {n.label}
                </span>
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
