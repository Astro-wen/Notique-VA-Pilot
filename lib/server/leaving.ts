/**
 * Somebody leaves. The admin closes the account, and it can be opened again as it was. Or everything of a User is
 * deleted for good. Or the admin takes a copy along: this gives the words and the addresses of the files, and the browser
 * makes one file of them (lib/client/copyOfUser.ts).
 */
import type { AccountHolds, Fact, Profile, Project, ProjectDetail, Task, TaskMessage } from "@/lib/types";
import type { ClientCopy, CopyList } from "@/lib/client/copyOfUser";
import { rewordedSince } from "@/lib/client/figures";
import { newestCorrections, oldDay, requestParts } from "@/lib/client/format";
import type { Assignment } from "./assistant";
import { isClosed, openOnly } from "./closed";
import { projectContacts } from "./contacts";
import { UUID, type KitHandler, type ServerKit } from "./kit";
import { withSummariesThatHold } from "./lastTalk";
import { logDetail } from "./log";
import { inParts } from "./needed";
import { accountHolds } from "./ownCard";
import { deleteTranscription } from "./pipeline";
import { readOnNotes } from "./questions";
import { BUCKET, db } from "./supabase";
import { runningOf, type Running } from "./timers";
import { WROTE_ABOUT } from "./userNotes";

const NOT_SAVED = "That was not saved. Try again.";
const NOT_ALL = "Not everything was deleted. Try again.";
const NOT_LOADED = "That did not load. Try again.";

type Res = { data: unknown; error: unknown };
type Person = Pick<Profile, "id" | "name" | "role" | "timezone" | "closed_at">;

function rows<T>(res: Res): T[] {
  if (res.error) throw res.error;
  return (res.data ?? []) as T[];
}

/** Every row of a read. The database hands out at most 1000 at a time and does not say so. */
async function every<T>(read: (from: number, to: number) => PromiseLike<Res>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const page = rows<T>(await read(from, from + 999));
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

/** Does it for each of them, five at a time. */
async function each<T, R>(list: T[], run: (one: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += 5) out.push(...(await Promise.all(list.slice(i, i + 5).map(run))));
  return out;
}

/* ---------- What an account holds ---------- */

/** Every column that names the person who did something. An account named there cannot go: the work of others hangs on it. */
const WORK: [table: string, column: string][] = [
  ["projects", "created_by"],
  ["events", "created_by"],
  ["events", "submitted_by"],
  ["facts", "verified_by"],
  ["tasks", "created_by"],
  ["task_messages", "sender_id"],
  ["files", "uploaded_by"],
  ["share_links", "created_by"],
  ["watches", "created_by"],
  ["client_contacts", "created_by"],
  ["mailboxes", "connected_by"],
  ["mail_senders", "decided_by"],
  ["task_drafts", "edited_by"],
  WROTE_ABOUT,
];

/** Whether a VA or an admin has done work that stays. */
export async function hasWork(id: string): Promise<boolean> {
  const found = await Promise.all(WORK.map(async ([table, column]) => rows(await db().from(table).select(column).eq(column, id).limit(1)).length > 0));
  return found.some(Boolean);
}

/** Every file in storage under this folder, with its whole path. */
async function stored(folder: string): Promise<string[]> {
  const found = await every<{ id: string | null; name: string }>((from) => db().storage.from(BUCKET).list(folder, { limit: 1000, offset: from }));
  const deeper = await each(found.filter((f) => !f.id), (f) => stored(`${folder}/${f.name}`));
  return [...found.filter((f) => f.id).map((f) => `${folder}/${f.name}`), ...deeper.flat()];
}

async function holdsOf(person: Pick<Profile, "id" | "role">): Promise<AccountHolds> {
  if (person.role !== "agent") return { clients: 0, conversations: 0, requests: 0, files: 0, work: await hasWork(person.id) };
  const [{ clients, requests }, talks, files] = await Promise.all([
    accountHolds(person.id, (error) => error as Error),
    db().from("events").select("id", { count: "exact", head: true }).eq("agent_id", person.id),
    stored(person.id),
  ]);
  if (talks.error || talks.count === null) throw talks.error ?? new Error("the conversations were not counted");
  return { clients, conversations: talks.count, requests, files: files.length, work: false };
}

/* ---------- Deleting everything ---------- */

interface Logged {
  object_id: string;
  object_type: string;
  detail: { gone?: string[]; transcript_left?: string } | null;
}

/**
 * Deletes everything a User has here but the sign in. Each step can run again, and the rows that say what there is go last.
 * The transcripts go first: once the conversations are gone nobody knows their numbers any more.
 */
async function wipe(id: string): Promise<void> {
  const hers = (table: string, columns: string) => every<{ id: string; stt_id?: string | null }>((from, to) => db().from(table).select(columns).eq("agent_id", id).order("id").range(from, to) as PromiseLike<Res>);
  const [cards, talks, tasks, watches, logged] = await Promise.all([
    hers("projects", "id"),
    hers("events", "id,stt_id"),
    hers("tasks", "id"),
    hers("watches", "id"),
    // What was deleted or moved while the account was open left its words in the log under the ids of then.
    every<Logged>((from, to) => db().from("audit_log").select("object_id,object_type,detail").eq("detail->>agent_id", id).order("id").range(from, to)),
  ]);
  const notes = await inParts(cards.map((c) => c.id), 20, (part) => every<{ id: string }>((from, to) => db().from("facts").select("id").in("project_id", part).order("id").range(from, to)));

  const transcripts = [...talks.map((t) => t.stt_id), ...logged.map((l) => l.detail?.transcript_left)].filter((t): t is string => !!t);
  await each([...new Set(transcripts)], deleteTranscription);

  for (let files = await stored(id); files.length; ) {
    for (let i = 0; i < files.length; i += 100) rows(await db().storage.from(BUCKET).remove(files.slice(i, i + 100)));
    const left = await stored(id);
    if (left.length >= files.length) throw new Error("the files stayed in storage");
    files = left;
  }

  const about = [id, ...[...cards, ...talks, ...tasks, ...watches, ...notes].map((r) => r.id), ...logged.flatMap((l) => [...(["project", "event", "task", "fact"].includes(l.object_type) ? [l.object_id] : []), ...(l.detail?.gone ?? [])])];
  await inParts([...new Set(about)], 100, async (part) => rows(await db().from("audit_log").delete().in("object_id", part)));
  rows(await db().from("audit_log").delete().eq("detail->>agent_id", id));
  rows(await db().from("audit_log").delete().eq("actor_id", id));

  // The conversations before the clients: notes of a submitted one are locked for as long as it is there.
  rows(await db().from("events").delete().eq("agent_id", id));
  rows(await db().from("projects").delete().eq("agent_id", id));

  const none = await Promise.all([db().from("events").select("id").eq("agent_id", id).limit(1), db().from("projects").select("id").eq("agent_id", id).limit(1), db().from("audit_log").select("id").or(`actor_id.eq.${id},object_id.eq.${id}`).limit(1)]);
  if (none.some((res) => rows(res).length) || (await stored(id)).length) throw new Error("something was left");
}

/* ---------- The copy ---------- */

interface Talk {
  id: string;
  title: string;
  source: string;
  occurred_at: string;
  raw_text: string | null;
  audio_path: string | null;
  source_path: string | null;
  source_name: string | null;
  speaker_map: Record<string, string> | null;
}

/** A file or a link as it was put there: with the words written with it, and on which request. */
interface Saved {
  name: string;
  note: string | null;
  task_id: string | null;
}

const ending = (path: string) => /\.[A-Za-z0-9]{1,8}$/.exec(path)?.[0] ?? "";

/** The files of one client: what the User and the VAs put there, the recordings, and what conversations were read from. First drafts stay out, as on the User's own page. */
async function filesOn(projectId: string): Promise<{ talks: Talk[]; files: (Saved & { path: string })[]; links: (Saved & { url: string })[] }> {
  const [saved, talks] = await Promise.all([
    every<Saved & { path: string | null; url: string | null; kind: string; status: string }>((from, to) => db().from("files").select("name,path,url,kind,status,note,task_id").eq("project_id", projectId).order("created_at").order("id").range(from, to)),
    every<Talk>((from, to) => db().from("events").select("id,title,source,occurred_at,raw_text,audio_path,source_path,source_name,speaker_map").eq("project_id", projectId).order("occurred_at").order("id").range(from, to)),
  ]);
  const shots = await inParts(talks.map((t) => t.id), 100, async (part) => rows<{ object_id: string; detail: { image_paths?: string[] } | null }>(await db().from("audit_log").select("object_id,detail").eq("action", "event.create").in("object_id", part)));
  const kept = saved.filter((f) => !(f.kind === "deliverable" && f.status === "draft"));
  const files = new Map<string, Saved>();
  const add = (path: string | null | undefined, name: string, more: Omit<Saved, "name"> = { note: null, task_id: null }) => {
    if (path && !files.has(path)) files.set(path, { name, ...more });
  };
  for (const f of kept) add(f.path, f.name, { note: f.note, task_id: f.task_id });
  for (const t of talks) {
    const pictures = shots.find((s) => s.object_id === t.id)?.detail?.image_paths ?? [];
    add(t.audio_path, `${t.title}${ending(t.audio_path ?? "")}`);
    pictures.forEach((path, i) => add(path, `${t.title}${pictures.length > 1 ? ` ${i + 1}` : ""}${ending(path)}`));
    add(t.source_path, t.source_name ?? `${t.title}${ending(t.source_path ?? "")}`);
  }
  return { talks, files: [...files].map(([path, f]) => ({ path, ...f })), links: kept.flatMap((f) => (f.url ? [{ name: f.name, note: f.note, task_id: f.task_id, url: f.url }] : [])) };
}

/** What rpc.ts lends: how a client is read for its User, the lines of a conversation, and what goes with a change of assistant. */
export interface LeavingParts {
  buildProject(project: Project, forAgent: boolean, withUnverified: boolean): Promise<ProjectDetail>;
  withDays(projectId: string, notes: Fact[]): Promise<Fact[]>;
  withCorrectedFrom(notes: Fact[]): Promise<Fact[]>;
  decorateTasks(tasks: Task[]): Promise<Task[]>;
  fetchLines(eventId: string): Promise<{ speaker: string; text: string }[]>;
  nameMap(ids: (string | null)[]): Promise<Record<string, string>>;
  herAssistant(agentId: string): Promise<{ id: string } | null>;
  tellAssistant(agentId: string, before: string | null): Promise<void>;
  pauseTimerPatch(task: Task): Record<string, unknown>;
  logTime(p: Profile, task: Pick<Task, "id" | "logged_ms">, now: unknown): Promise<void>;
}

/**
 * Every note of a client but the ones that were thrown out, each in one place. The User's page hides a checked note while a
 * later conversation that would settle it waits for its check. The copy does not: what is checked stands as checked.
 */
async function notesOf(project: Project, detail: ProjectDetail, parts: LeavingParts): Promise<Pick<ClientCopy, "notes" | "unchecked" | "waiting" | "answered" | "earlier">> {
  const [checked, rows] = await Promise.all([
    parts.buildProject(project, true, false),
    every<Fact>((from, to) => db().from("facts").select("*").eq("project_id", project.id).neq("verdict", "declined").order("created_at", { ascending: false }).order("position").order("id").range(from, to)),
  ]);
  const drafts = detail.facts.filter((f) => f.unverified);
  const [waiting, answered] = [detail.needsInput ?? [], detail.userAnswered ?? []];
  const there = new Set([...waiting, ...answered].map((f) => f.id));
  const [notes, earlier] = [checked.facts, checked.historyFacts ?? []].map((list) => list.filter((f) => !there.has(f.id)));
  for (const f of [...drafts, ...notes, ...earlier]) there.add(f.id);
  // What no page shows: a note that an unchecked one replaces, one that only gave its ticket on, one of a conversation that waits on an admin.
  const left = rows.filter((f) => !there.has(f.id));
  const on = await readOnNotes(left.map((f) => f.id), (error) => error as Error);
  const at = new Map(detail.events.map((e) => [e.id, e]));
  const rest = (await parts.withDays(project.id, left)).map((f) => ({ ...f, question: on.get(f.id)?.question ?? null, answer: on.get(f.id)?.answer ?? null, event_occurred_at: at.get(f.event_id)?.occurred_at }));
  const old = (f: Fact) => !!f.resolved_at || at.get(f.event_id)?.status === "submitted";
  const plain = (list: Fact[]) => list.map((f) => ({ ...f, evidence: [], confidence: null, ai_statement: null }));
  // An earlier note keeps its words, and with them the day it had. Where its request has another day by now, that one is not said under them.
  const had = new Map(rows.map((f) => [f.id, f.follow_up_date]));
  const change = new Map(detail.tasks.map((t) => [t.origin_fact_id, requestParts(t.description).change]));
  const moved = (f: Fact) => (!!had.get(f.id) && had.get(f.id) !== f.follow_up_date) || !!oldDay(f, change.get(f.id), detail.agent.timezone);
  const before = [...earlier, ...rest.filter(old)].map((f) => (moved(f) ? { ...f, follow_up_date: null } : f));
  return { notes: plain(notes), unchecked: plain([...drafts, ...rest.filter((f) => !old(f))]), waiting: plain(waiting), answered: plain(answered), earlier: plain(before) };
}

async function copyOf(project: Project, parts: LeavingParts): Promise<ClientCopy> {
  const [detail, contacts, { talks, files, links }, off] = await Promise.all([
    parts.buildProject(project, true, true),
    projectContacts(project.id),
    filesOn(project.id),
    // The User's own page leaves them out. One that was only suggested was never sent, and stays out here too.
    every<Task>((from, to) => db().from("tasks").select("*").eq("project_id", project.id).eq("status", "cancelled").not("assigned_at", "is", null).order("id").range(from, to)),
  ]);
  if (!contacts) throw new Error("the contacts could not be read");
  const [notes, cancelled] = await Promise.all([notesOf(project, detail, parts), parts.decorateTasks(off)]);
  // As the User's page: a summary that no longer agrees with its notes is not in the copy either.
  const corrected = (await parts.withCorrectedFrom(detail.facts)).filter((f) => f.corrected_from !== undefined);
  const events = await withSummariesThatHold(detail.events, new Set(corrected.map((f) => f.id)), () => new Error("the summaries could not be checked"));
  const requests = [...detail.tasks.filter((t) => t.status !== "suggested"), ...cancelled].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const said = await inParts(requests.map((t) => t.id), 50, (part) => every<TaskMessage>((from, to) => db().from("task_messages").select("*").in("task_id", part).order("created_at").order("id").range(from, to)));
  const names = await parts.nameMap(said.map((m) => m.sender_id));
  // All of them, also one that could not be read or waits on an admin: its words are the User's own.
  const conversations = await each(talks.toReversed(), async (e) => {
    const lines = (await parts.fetchLines(e.id)).map((l) => ({ speaker: e.speaker_map?.[l.speaker] || l.speaker, text: l.text }));
    const read = events.find((x) => x.id === e.id);
    return { title: e.title, source: e.source, occurred_at: e.occurred_at, summary: read?.summary ?? null, ...(read && read.status !== "submitted" ? { unchecked: true } : {}), ...(corrected.some((f) => f.event_id === e.id && rewordedSince(f)) ? { older: true } : {}), lines: lines.length || !e.raw_text ? lines : [{ speaker: "", text: e.raw_text }] };
  });
  const signed = files.length ? await db().storage.from(BUCKET).createSignedUrls(files.map((f) => f.path), 3600) : null;
  if (signed?.error) throw signed.error;
  const address = new Map((signed?.data ?? []).map((s) => [s.path, s.error ? null : s.signedUrl]));
  const about = (f: Saved) => ({ name: f.name, note: f.note, request: requests.find((t) => t.id === f.task_id)?.title ?? null });
  return {
    project,
    contacts,
    ...notes,
    conversations,
    requests: requests.map((t) => ({ ...t, messages: newestCorrections(said.filter((m) => m.task_id === t.id)).map((m) => ({ at: m.created_at, by: names[m.sender_id ?? ""] ?? null, body: m.body })) })),
    watches: (detail.watches ?? []).map((w) => ({ condition: w.condition, status: w.status, met_at: w.met_at })),
    files: files.map((f) => ({ ...about(f), url: address.get(f.path) ?? null })),
    links: links.map((f) => ({ ...about(f), url: f.url })),
  };
}

/* ---------- Handlers ---------- */

/** adminSetClosed, adminAccountHolds, adminDeleteUser, adminExport. */
export function leavingHandlers(kit: ServerKit, parts: LeavingParts): Record<string, KitHandler> {
  type Ctx = Parameters<KitHandler>[0];

  /** What the database or a service said goes to the log. The admin reads one sentence. */
  async function or<T>(sentence: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof kit.RpcError) throw err;
      logDetail("leaving", err);
      throw new kit.RpcError(sentence, 500);
    }
  }

  async function personOf(ctx: Ctx, args: Record<string, unknown>): Promise<{ p: Profile; person: Person }> {
    const p = kit.me(ctx);
    if (p.role !== "admin") throw new kit.RpcError("This action is only available to admins.", 403);
    const id = typeof args.user_id === "string" && UUID.test(args.user_id) ? args.user_id : null;
    const [person] = id ? await or(NOT_LOADED, async () => rows<Person>(await db().from("profiles").select("id,name,role,timezone,closed_at").eq("id", id))) : [];
    if (!person) throw new kit.RpcError("Account not found.", 404);
    return { p, person };
  }

  /** Gives the Users of a VA to another VA, or to nobody. The new one has each of them saved before the old one lets go. */
  async function handOver(p: Profile, va: Person, successor: unknown): Promise<void> {
    const links = rows<{ agent_id: string; created_at: string }>(await db().from("assignments").select("agent_id,created_at").eq("va_id", va.id));
    if (!links.length) return;
    const ids = links.map((l) => l.agent_id);
    const open = (await inParts(ids, 100, async (part) => rows<{ id: string }>(await openOnly(db().from("profiles").select("id").in("id", part))))).map((u) => u.id);
    if (open.length && successor === undefined) throw new kit.RpcError("Choose who takes over.");
    const to = typeof successor === "string" && UUID.test(successor) ? successor : null;
    if (to && (to === va.id || !rows(await openOnly(db().from("profiles").select("id").eq("id", to).eq("role", "va"))).length)) throw new kit.RpcError("Choose another VA.");
    const others = await inParts(ids, 100, async (part) => rows<Assignment & { agent_id: string }>(await db().from("assignments").select("va_id,agent_id,created_at").in("agent_id", part).neq("va_id", va.id)));
    const before = new Map(await Promise.all(open.map(async (id) => [id, (await parts.herAssistant(id))?.id ?? null] as const)));
    for (const id of ids) await stop(p, await runningOf(va.id, id, (error) => error as Error));
    if (to) {
      // The day of the old assignment goes along: whoever was the assistant hands that on. An earlier one of the new VA stays.
      const since = (l: { agent_id: string; created_at: string }) => {
        const own = others.find((o) => o.va_id === to && o.agent_id === l.agent_id)?.created_at;
        return own && Date.parse(own) < Date.parse(l.created_at) ? own : l.created_at;
      };
      rows(await db().from("assignments").upsert(links.map((l) => ({ va_id: to, agent_id: l.agent_id, created_at: since(l) }))));
      for (const id of ids) await kit.audit(p, "assignment.add", "profile", to, { agent_id: id });
    }
    rows(await db().from("assignments").delete().eq("va_id", va.id));
    for (const id of ids) await kit.audit(p, "assignment.remove", "profile", va.id, { agent_id: id });
    for (const [id, was] of before) await parts.tellAssistant(id, was);
  }

  async function stop(p: Profile, running: Running[]): Promise<void> {
    for (const t of running) {
      const patch = parts.pauseTimerPatch(t as Task);
      const stopped = rows(await db().from("tasks").update(patch).eq("id", t.id).eq("timer_started_at", t.timer_started_at).select("id"));
      if (stopped.length) await parts.logTime(p, t, patch.logged_ms);
    }
  }

  async function close(p: Profile, person: Person, successor: unknown): Promise<void> {
    if (isClosed(person)) return;
    if (person.role === "agent") await stop(p, rows<Running>(await db().from("tasks").select("id,logged_ms,timer_started_at").eq("agent_id", person.id).not("timer_started_at", "is", null)));
    else await handOver(p, person, successor);
    // Opened again one day, the account does not reach a phone it was used on before.
    rows(await db().from("push_devices").delete().eq("agent_id", person.id).select("agent_id"));
    const set = (closed_at: string | null) => db().from("profiles").update({ closed_at }).eq("id", person.id);
    rows(await set(new Date().toISOString()));
    // Two admins who close each other at the same moment must not lock everybody out, so it is looked at after.
    if (person.role === "admin" && !rows(await openOnly(db().from("profiles").select("id").eq("role", "admin")).limit(1)).length) {
      rows(await set(null));
      throw new kit.RpcError("The last admin stays.");
    }
    await kit.audit(p, "user.close", "profile", person.id);
  }

  return {
    /** closed: true or false. successor_id: for a VA who serves somebody, the VA who takes over, or null for nobody yet. */
    async adminSetClosed(ctx, args): Promise<{ ok: true }> {
      const { p, person } = await personOf(ctx, args);
      if (typeof args.closed !== "boolean") throw new kit.RpcError(NOT_SAVED);
      if (person.id === p.id) throw new kit.RpcError("You cannot close your own account.");
      await or(NOT_SAVED, async () => {
        if (args.closed) return close(p, person, args.successor_id);
        rows(await db().from("profiles").update({ closed_at: null }).eq("id", person.id));
        if (isClosed(person)) await kit.audit(p, "user.open", "profile", person.id);
      });
      return { ok: true };
    },

    /** What goes when this account is deleted, in numbers. work: a VA or an admin did something that stays, so the account stays. */
    async adminAccountHolds(ctx, args): Promise<AccountHolds> {
      const { person } = await personOf(ctx, args);
      return or(NOT_LOADED, () => holdsOf(person));
    },

    /** Closes the account, then deletes everything it holds and the sign in. confirm: the name as the admin typed it. successor_id as above. */
    async adminDeleteUser(ctx, args): Promise<{ ok: true }> {
      const { p, person } = await personOf(ctx, args);
      if (person.id === p.id) throw new kit.RpcError("You cannot delete your own account.");
      const holds = await or(NOT_LOADED, () => holdsOf(person));
      if (holds.work) throw new kit.RpcError(`${person.name} has done work here. Close the account instead.`);
      const typed = typeof args.confirm === "string" ? args.confirm.trim() : "";
      if ((holds.clients || holds.requests) && typed !== person.name.trim()) throw new kit.RpcError(`Type ${person.name.trim()} to delete.`);
      await or(NOT_ALL, async () => {
        await close(p, person, args.successor_id);
        if (person.role === "agent") await wipe(person.id);
        // The profile goes with the sign in, and what is left on it goes with the profile.
        const gone = await db().auth.admin.deleteUser(person.id);
        if (gone.error) throw gone.error;
      });
      const { work: _w, ...counts } = holds;
      void _w;
      // Of a User not even the name stays.
      await kit.audit(p, "user.delete", "profile", person.id, person.role === "agent" ? { role: person.role, ...counts } : { role: person.role, name: person.name });
      return { ok: true };
    },

    /** The copy of a User. Without project_id: the clients and how many files each has. With it: all of that client, for one entry of the file. */
    async adminExport(ctx, args): Promise<CopyList | ClientCopy> {
      const { p, person } = await personOf(ctx, args);
      if (person.role !== "agent") throw new kit.RpcError("Only a User has a copy.");
      return or("The copy could not be made. Try again.", async () => {
        const cards = await every<Project>((from, to) => db().from("projects").select("*").eq("agent_id", person.id).order("created_at").order("id").range(from, to));
        if (args.project_id !== undefined) {
          const card = cards.find((c) => c.id === args.project_id);
          if (!card) throw new kit.RpcError("Client not found.", 404);
          return copyOf(card, parts);
        }
        const clients = await each(cards, async (c) => ({ id: c.id, files: (await filesOn(c.id)).files.length }));
        await kit.audit(p, "user.export", "profile", person.id);
        return { name: person.name, timezone: person.timezone, clients };
      });
    },
  };
}
