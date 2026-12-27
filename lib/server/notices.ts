/**
 * The notices to the User. A handler that a VA or an admin called puts one in the queue (the table notifications), and
 * nothing else does. It waits two minutes, and longer when it is night where she is. Then one sender takes everything
 * that waits for her, drops what she has opened or answered and what is no longer true, and sends the rest as one:
 * to her phones, and only when no phone took it by email or text.
 */
import type { ContactPrefs, Notice, ReachChannel, Task } from "@/lib/types";
import { whoActed, firstName } from "@/lib/client/who";
import { vasInOrder, type Assignment } from "./assistant";
import { workNames } from "./checkin";
import { isClosed } from "./closed";
import { logDetail } from "./log";
import { doneWithout } from "@/lib/several";
import { ASSISTANT_BODY, FILED, GIVEN_TEXT, SITE, channels, doneText, filesText, ended, normalizePhone, noticeTitle, plainText, questionText, quoted, requestLink, sendEmail, sendSms, severalWords, type NoticeKind } from "./notify";
import { CANCELLED, KNOWN_FROM, OPENED, REOPENED, givenOn, lastGiven, openedSince, type Given } from "./opened";
import { pushKey, sendPush, type Device, type PushMessage } from "./push";
import { db } from "./supabase";
import { outOfNight } from "./time";
import { questionIn, withAsks, type Said } from "./unread";

/** How long a notice waits, so a mistake can be taken back and three things become one. */
export const WAIT_MS = 2 * 60000;
/** A sender that has not written its result by then has died. */
const STUCK_MS = 5 * 60000;
/**
 * What has not left this long after its time counts as lost: the VA then reads that she got no notice. The job runs
 * every 15 minutes (vercel.json), and Vercel may start a run up to 15 minutes late, so two runs can be almost 30 minutes
 * apart. It must be longer than that, or a notice that still goes is called lost.
 */
const LOST_MS = 35 * 60000;
/** Why a notice failed that the service could send nowhere: every way to the User was turned off while it waited. Nothing is broken then. */
export const NO_WAY = "no way left";
/** She got a notice and has not opened the request: after this time the VA is offered the text again. */
const UNOPENED_MS = 4 * 3600000;

interface Row {
  id: string;
  agent_id: string;
  kind: string;
  channel: string | null;
  /** While an "assistant" waits: the id of the VA she knew before. Of what a VA told by hand: "email" when it was one. Else what the notice was titled. */
  subject: string | null;
  /** While a question or a message waits: what was written. */
  body: string;
  status: "waiting" | "sending" | "sent" | "failed" | "dropped";
  /** Whose name it carries. */
  sent_by: string | null;
  task_id: string | null;
  event_id: string | null;
  /** When it is to leave, and once it left, when it did. */
  send_at: string | null;
  created_at: string;
}

const COLUMNS = "id,agent_id,kind,channel,subject,body,status,sent_by,task_id,event_id,send_at,created_at";

function failed(error: unknown): Error {
  logDetail("notices", error);
  return new Error("The notices could not be read.");
}

function rows<T>(res: { data: unknown; error: unknown }): T[] {
  if (res.error) throw failed(res.error);
  return (res.data ?? []) as T[];
}

/* ---------- How she can be reached ---------- */

async function contactPrefs(agentId: string): Promise<ContactPrefs> {
  const res = await db().from("contact_prefs").select("phone,notify,brief").eq("agent_id", agentId).maybeSingle();
  return (res.data as ContactPrefs | null) ?? { phone: null, notify: "off", brief: "off" };
}

/** Where a message can actually go for this user, given what is set up and what they agreed to. Nobody but a User whose account is open gets one. */
export async function reachFor(agentId: string): Promise<{ email: boolean; sms: boolean; emailTo: string | null; smsTo: string | null; prefs: ContactPrefs }> {
  const prefs = await contactPrefs(agentId);
  const [profile] = rows<{ email: string; role: string; closed_at?: string | null }>(await db().from("profiles").select("email,role,closed_at").eq("id", agentId).limit(1));
  const [on, user] = [channels(), profile?.role === "agent" && !isClosed(profile)];
  const smsTo = user && prefs.phone ? normalizePhone(prefs.phone) : null;
  const emailTo = (user && profile.email) || null;
  return { email: on.email && !!emailTo, sms: on.sms && !!smsTo, emailTo, smsTo, prefs };
}

const uses = (choice: ReachChannel, channel: "email" | "sms") => choice === channel || choice === "both";

async function phonesOf(agentId: string): Promise<Device[]> {
  return pushKey() ? rows<Device>(await db().from("push_devices").select("endpoint,p256dh,auth").eq("agent_id", agentId).limit(50)) : [];
}

/** By which ways a notice comes to her: how many of her phones, and by email or text where that is on and connected. */
export async function noticeWays(agentId: string): Promise<{ phone: number; email: boolean; text: boolean; number?: string }> {
  const [phones, reach] = await Promise.all([phonesOf(agentId), reachFor(agentId)]);
  const text = reach.sms && uses(reach.prefs.notify, "sms");
  return { phone: phones.length, email: reach.email && uses(reach.prefs.notify, "email"), text, ...(text && reach.smsTo ? { number: reach.smsTo } : {}) };
}

/** The first names a notice can carry, and the VA she knows as her assistant. */
async function peopleOf(agentId: string, ids: (string | null)[]): Promise<{ assistantId: string | null; assistant: string | null; name: (id: string | null) => string }> {
  const [assistantId = null] = vasInOrder(rows<Assignment>(await db().from("assignments").select("va_id,created_at").eq("agent_id", agentId)));
  const wanted = [...new Set([...ids, assistantId].filter((id): id is string => !!id))];
  const names = new Map(wanted.length ? rows<{ id: string; name: string }>(await db().from("profiles").select("id,name").in("id", wanted)).map((p) => [p.id, p.name]) : []);
  const assistant = firstName(names.get(assistantId ?? ""));
  return { assistantId, assistant, name: (id) => whoActed(names.get(id ?? ""), assistant) };
}

/* ---------- The queue ---------- */

export interface NewNotice {
  agent_id: string;
  kind: NoticeKind;
  /** The person whose name it carries. */
  by: string;
  task_id?: string;
  event_id?: string;
  /** Of a question or a message: what was written. */
  text?: string;
  /** Of "assistant": the VA she knew before. */
  former?: string;
}

/** Puts a notice in the queue and answers when it leaves. Null when nothing can reach her, and then nothing waits. */
export async function queueNotice(notice: NewNotice, now = new Date()): Promise<Date | null> {
  const ways = await noticeWays(notice.agent_id);
  if (!ways.phone && !ways.email && !ways.text) return null;
  const [her] = rows<{ timezone: string; role: string; closed_at?: string | null }>(await db().from("profiles").select("timezone,role,closed_at").eq("id", notice.agent_id).limit(1));
  if (her?.role !== "agent" || isClosed(her)) return null;
  const at = outOfNight(new Date(now.getTime() + WAIT_MS), her.timezone);
  const { agent_id, kind, by, task_id = null, event_id = null, text, former = null } = notice;
  const res = await db().from("notifications").insert({ agent_id, kind, sent_by: by, task_id, event_id, subject: former, body: text ? quoted(text) : "", status: "waiting", send_at: at.toISOString() });
  if (res.error) throw failed(res.error);
  return at;
}

/* ---------- What is still true ---------- */

type Request = Pick<Task, "id" | "agent_id" | "project_id" | "title" | "status" | "delivered_at" | "agent_feedback">;

/** One thing of a notice that is about to go. */
interface Thing {
  kind: NoticeKind;
  count: number;
  by: string | null;
  who: string;
  title: string;
  body: string;
  link: string;
  /** The subject of an email, and what an email or a text says. */
  subject: string;
  text: string;
}

const before = (a: string, b: string) => Date.parse(a) < Date.parse(b);
const at = (r: Row) => r.send_at ?? r.created_at;
const QUEUED = ["waiting", "sending"];
const WRITTEN = ["question", "message"];

/** Every notice of one request, oldest first. */
const ofRequest = async (taskId: string) => rows<Row>(await db().from("notifications").select(COLUMNS).eq("task_id", taskId).order("created_at", { ascending: false }).limit(50)).reverse();

/** Finished, cancelled and opened again, as the log calls them. */
const TURNS: Record<string, "delivered" | "cancelled" | "reopened"> = { "task.deliver": "delivered", [CANCELLED]: "cancelled", [REOPENED]: "reopened" };

/**
 * What she knew of a request before its last turn. before: the turn before that one. heard: the last one she had heard
 * of, because she opened the request then, a notice of it left, or a VA told her by hand.
 */
async function turnsBefore(task: Request, given: Given, all: Row[], fail: (error: unknown) => Error) {
  const res = await db().from("audit_log").select("actor_id,action,at").in("action", [OPENED, ...Object.keys(TURNS)]).eq("object_id", task.id).order("at", { ascending: false }).limit(200);
  if (res.error) throw fail(res.error);
  const log = ((res.data ?? []) as { actor_id: string | null; action: string; at: string }[]).filter((l) => before(l.at, given.at));
  const turns = log.flatMap((l) => (TURNS[l.action] ? [{ kind: TURNS[l.action], at: l.at, by: l.actor_id }] : []));
  let next = given.at;
  for (const [i, turn] of turns.entries()) {
    const then = (at: string) => !before(at, turn.at) && before(at, next);
    // Any notice that left after it was opened again says that the work goes on.
    const told = all.some((r) => r.status === "sent" && then(r.created_at) && (r.kind === turn.kind || turn.kind === "reopened"));
    if (told || turn.by === task.agent_id || before(turn.at, KNOWN_FROM) || log.some((l) => l.action === OPENED && then(l.at))) return { before: turns[0], heard: turn };
    // The log has no turn between these two: she asked for the changes herself.
    if (turn.kind !== "reopened" && turns[i + 1]?.kind === "delivered") return { before: turns[0], heard: { kind: "reopened" as const, at: turns[i + 1].at } };
    next = turn.at;
  }
  return { before: turns[0], heard: null };
}

/**
 * What there is to tell her on a request, from what she was last given. Finished work she has not heard of goes before
 * the words written after it. Finished or cancelled and opened again before she heard of it, nothing has happened for
 * her, and only what was written before and still waited then is left to tell. Nor has it when a request she knows is
 * cancelled was opened again and cancelled before she heard of that. all: every notice of the request.
 */
async function toTell(task: Request, given: Given, said: Said[], all: Row[], fail: (error: unknown) => Error): Promise<Given | null> {
  if (given.kind === "message" && task.status === "delivered" && task.delivered_at && !task.agent_feedback) {
    const done = task.delivered_at;
    const since = all.filter((r) => !before(r.created_at, done));
    // One that was queued before and left after it says nothing about the finished work.
    const tried = since.some((r) => ["sent", "failed"].includes(r.status) && before(at(r), given.at));
    if (tried || (since.length && !since.some((r) => r.kind === "delivered")) || said.some((m) => m.sender_role === "agent" && !before(m.created_at, done))) return given;
    return (await openedSince(task, done, fail)) ? given : { kind: "delivered", at: done, sender_id: null };
  }
  if (given.kind !== "reopened" && given.kind !== "cancelled") return given;
  const { before: turn, heard } = await turnsBefore(task, given, all, fail);
  if (given.kind === "cancelled") return turn?.kind === "reopened" && heard?.kind === "cancelled" ? null : given;
  if (!turn || turn.kind === "reopened" || (heard && heard.kind !== "reopened")) return given;
  const opened = async (r: { created_at: string }) => {
    const seen = await openedSince(task, r.created_at, fail);
    return !!seen && (!seen.at || before(seen.at, given.at));
  };
  const left: Row[] = [];
  for (const r of all) if (WRITTEN.includes(r.kind) && before(r.created_at, given.at) && (QUEUED.includes(r.status) || !before(at(r), given.at)) && !(await opened(r))) left.push(r);
  const words = left.findLast((r) => r.kind === "question") ?? left.at(-1);
  if (words) return { kind: words.kind as Given["kind"], at: words.created_at, sender_id: words.sent_by };
  // Written while no notice could reach her, and nobody told her before this either.
  const written = lastGiven(task, said);
  if (!written || (heard && before(written.at, heard.at)) || all.some((r) => WRITTEN.includes(r.kind) && r.status === "sent" && !before(at(r), written.at) && before(at(r), given.at))) return null;
  return (await opened({ created_at: written.at })) ? null : written;
}

/** The title as a sentence, and why it was cancelled in one more. */
const about = (task: Request, given: Given) => [ended(task.title), ...(given.reason ? [ended(given.reason.replace(/\s+/g, " ").trim())] : [])].join(" ");

/** That the work is ready, by the name of the file that came with it. The title of a request is often an order: "Draft the prep list". */
async function readyWords(task: Request, said: Said[]): Promise<string> {
  const [how, link] = [doneWithout(said), requestLink(task)];
  if (how) return doneText(how, task.title, link);
  const [files, given] = await Promise.all([
    db().from("files").select("name,kind,status,created_at").eq("task_id", task.id).eq("kind", "deliverable").eq("status", "delivered"),
    db().from("audit_log").select("at").eq("action", "task.deliver").eq("object_id", task.id).order("at", { ascending: false }).limit(2),
  ]);
  // Delivered again: what came with the delivery before is not new.
  const [, earlier] = rows<{ at: string }>(given);
  const names = workNames(rows<{ name: string; kind: string; status: string; created_at: string }>(files).filter((f) => !earlier || !before(f.created_at, earlier.at)), task.title);
  const name = names.find(Boolean);
  // Only the title is known. It stands behind words that fit an order too.
  return name ? filesText(name, names.length - 1, link) : doneText("words", task.title, link);
}

/** Of what waits on one request, the row that still tells her something new, and what it tells. Null when none does. */
async function onRequest(waiting: Row[], name: (id: string | null) => string): Promise<{ row: Row; thing: Thing } | null> {
  const [task] = rows<Request>(await db().from("tasks").select("id,agent_id,project_id,title,status,delivered_at,agent_feedback").eq("id", waiting[0].task_id));
  if (!task) return null;
  const said = await withAsks(rows<Said>(await db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").eq("task_id", task.id).order("created_at")), failed);
  const last = await givenOn(task, said, failed);
  if (!last) return null;
  const told = await toTell(task, last, said, await ofRequest(task.id), failed);
  // Only what waits can leave now. Where that is not the finished work, it is the words after it.
  const given = told?.kind === "delivered" && !waiting.some((r) => r.kind === "delivered") ? last : told;
  if (!given) return null;
  const standing: Row[] = [];
  for (const r of waiting) {
    if (WRITTEN.includes(given.kind) ? !WRITTEN.includes(r.kind) : r.kind !== given.kind) continue;
    if (!(await openedSince(task, before(given.at, r.created_at) ? given.at : r.created_at, failed))) standing.push(r);
  }
  // A question goes before the words that were added to it.
  const row = (given.kind === "question" ? standing.findLast((r) => r.kind === "question") : undefined) ?? standing.at(-1);
  if (!row) return null;
  const kind = given.kind === "question" ? (row.kind as "question" | "message") : given.kind;
  const [who, link] = [name(row.sent_by), requestLink(task)];
  const title = noticeTitle(kind, who);
  const thing = { kind, count: 1, by: row.sent_by, who, title, link, body: WRITTEN.includes(kind) ? row.body : task.title };
  if (kind === "delivered") {
    const how = doneWithout(said);
    const text = await readyWords(task, said);
    return { row, thing: how === "parts" ? { ...thing, title: FILED.title(who), body: FILED.body, subject: FILED.title(who), text } : { ...thing, subject: `${who} finished: ${task.title}`, text } };
  }
  return { row, thing: { ...thing, subject: title, text: GIVEN_TEXT[kind](who, about(task, given), link) } };
}

/** The questions a VA left for her on a conversation, as long as some of them wait. Told once, unless one was added since. */
async function onNotes(waiting: Row[], name: (id: string | null) => string): Promise<{ row: Row; thing: Thing } | null> {
  const row = waiting[waiting.length - 1];
  const [event] = rows<{ id: string; project_id: string; status: string }>(await db().from("events").select("id,project_id,status").eq("id", row.event_id));
  if (event?.status !== "submitted") return null;
  const open = rows<{ id: string; verified_at: string | null }>(await db().from("facts").select("id,verified_at").eq("event_id", event.id).eq("verdict", "insufficient").is("resolved_at", null));
  const [told] = rows<Row>(await db().from("notifications").select(COLUMNS).eq("event_id", event.id).eq("status", "sent").order("send_at", { ascending: false }).limit(1));
  if (!open.length || (told?.send_at && open.every((f) => !f.verified_at || before(f.verified_at, told.send_at as string)))) return null;
  const [project] = rows<{ client_name: string; archived_at: string | null }>(await db().from("projects").select("client_name,archived_at").eq("id", event.project_id));
  // Home and Check-in leave out the notes of a past client, so she would find nothing.
  if (project?.archived_at) return null;
  const who = name(row.sent_by);
  const [title, body, link] = [noticeTitle("notes", who, open.length), `About ${ended(project?.client_name ?? "a client")}`, `${SITE()}/agent?project=${event.project_id}&show=notes`];
  return { row, thing: { kind: "notes", count: open.length, by: row.sent_by, who, title, body, link, subject: title, text: plainText(title, body, link) } };
}

/** Of everything that waits for her, what she still has to hear. */
async function standing(waiting: Row[]): Promise<{ row: Row; thing: Thing }[]> {
  const people = await peopleOf(waiting[0].agent_id, waiting.map((r) => r.sent_by));
  const found: ({ row: Row; thing: Thing } | null)[] = [];
  for (const id of new Set(waiting.flatMap((r) => r.task_id ?? []))) found.push(await onRequest(waiting.filter((r) => r.task_id === id), people.name));
  for (const id of new Set(waiting.flatMap((r) => (r.kind === "notes" && r.event_id) || []))) found.push(await onNotes(waiting.filter((r) => r.kind === "notes" && r.event_id === id), people.name));
  const assistants = waiting.filter((r) => r.kind === "assistant");
  const newest = assistants.at(-1);
  // Changed and changed back is no news.
  if (newest?.sent_by && newest.sent_by === people.assistantId && newest.sent_by !== assistants[0].subject) {
    const [who, link] = [people.name(newest.sent_by), `${SITE()}/agent`];
    const title = noticeTitle("assistant", who);
    found.push({ row: newest, thing: { kind: "assistant", count: 1, by: newest.sent_by, who, title, body: ASSISTANT_BODY, link, subject: title, text: plainText(title, ASSISTANT_BODY, link) } });
  }
  return found.flatMap((f) => f ?? []);
}

/* ---------- The one sender ---------- */

/** Sends to every phone of hers and takes off the list the ones that are gone. True when at least one took it. */
async function toPhones(phones: Device[], message: PushMessage, againMs?: number): Promise<boolean> {
  const answers = await Promise.all(phones.map((phone) => sendPush(phone, message, SITE(), againMs)));
  const gone = phones.filter((_, i) => answers[i] === "gone").map((phone) => phone.endpoint);
  for (const endpoint of gone) {
    const res = await db().from("push_devices").delete().eq("endpoint", endpoint);
    if (res.error) logDetail("dead phone not removed", res.error);
  }
  return answers.includes("ok");
}

/** One thing is one notice: her phones first, then email, then text. Answers what took it, or null. */
async function send(agentId: string, message: PushMessage, subject: string, text: string, againMs?: number): Promise<{ channel: "push" | "email" | "sms"; recipient: string | null } | null> {
  const phones = await phonesOf(agentId);
  if (phones.length && (await toPhones(phones, message, againMs))) return { channel: "push", recipient: null };
  const reach = await reachFor(agentId);
  for (const channel of ["email", "sms"] as const) {
    const to = channel === "email" ? reach.emailTo : reach.smsTo;
    if (!reach[channel] || !to || !uses(reach.prefs.notify, channel)) continue;
    try {
      await (channel === "email" ? sendEmail(to, subject, text) : sendSms(to, text));
      return { channel, recipient: to };
    } catch {
      /* Why is in the log. The next way is tried. */
    }
  }
  return null;
}

export interface Sent {
  sent: number;
  dropped: number;
  failed: number;
}

const NOTHING: Sent = { sent: 0, dropped: 0, failed: 0 };

/** Sends her what is due. Two at once send one notice: each row goes to the one that took it out of the queue. */
export async function sendDue(agentId: string, now = new Date(), againMs?: number): Promise<Sent> {
  const waits = () => db().from("notifications").select("id").eq("agent_id", agentId).eq("status", "waiting");
  if (!rows(await waits().lte("send_at", now.toISOString()).limit(1)).length) return NOTHING;
  const [her] = rows<{ timezone: string; role: string; closed_at?: string | null }>(await db().from("profiles").select("timezone,role,closed_at").eq("id", agentId).limit(1));
  const morning = outOfNight(now, her?.timezone ?? "");
  if (morning > now) {
    rows(await db().from("notifications").update({ send_at: morning.toISOString() }).eq("agent_id", agentId).eq("status", "waiting").select("id"));
    return NOTHING;
  }
  const taken = rows<Row>(await db().from("notifications").update({ status: "sending", send_at: now.toISOString() }).eq("agent_id", agentId).eq("status", "waiting").select(COLUMNS)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  if (!taken.length) return NOTHING;
  const write = async (ids: string[], patch: Record<string, unknown>) => {
    if (!ids.length) return;
    const res = await db().from("notifications").update(patch).in("id", ids).eq("status", "sending");
    if (res.error) logDetail("notice not recorded", res.error);
  };
  let left: { row: Row; thing: Thing }[];
  try {
    left = her?.role === "agent" && !isClosed(her) ? await standing(taken) : [];
  } catch (err) {
    // Nothing was sent yet, so it goes back and the job tries again.
    await write(taken.map((r) => r.id), { status: "waiting" });
    throw err;
  }
  const ids = left.map((l) => l.row.id);
  await write(taken.map((r) => r.id).filter((id) => !ids.includes(id)), { status: "dropped" });
  if (!left.length) return { ...NOTHING, dropped: taken.length };
  const [{ row, thing }] = left;
  const things = left.map((l) => l.thing);
  const several = things.length > 1 ? severalWords(things, new Set(things.map((t) => t.by)).size === 1 ? thing.who : null) : null;
  const { title, body } = several ?? thing;
  const link = several ? `${SITE()}/agent` : thing.link;
  const text = several ? plainText(title, body, link) : thing.text;
  const subject = several ? title : thing.subject;
  const ways = await noticeWays(agentId).catch(() => null);
  const off = !!ways && !ways.phone && !ways.email && !ways.text;
  const went = await send(agentId, { title, body, navigate: link, tag: (several ? null : (row.task_id ?? row.event_id)) ?? row.id }, subject, text, againMs).catch((err) => (logDetail("notice not sent", err), null));
  const words = went && went.channel !== "push" ? { subject: went.channel === "email" ? subject : null, body: text } : { subject: title, body };
  await write(ids, { status: went ? "sent" : "failed", channel: went?.channel ?? null, recipient: went?.recipient ?? null, error: went ? null : off ? NO_WAY : "nothing took it", send_at: new Date(Math.max(Date.now(), now.getTime())).toISOString(), ...words });
  return { sent: went ? 1 : 0, dropped: taken.length - ids.length, failed: went ? 0 : 1 };
}

/** The job: what the night held, and what a function that died left behind. Nobody's notice holds up another's. */
export async function sendAllDue(endsAt: number, now = new Date()): Promise<Sent & { errors: number }> {
  rows(await db().from("notifications").update({ status: "waiting" }).eq("status", "sending").lt("send_at", new Date(now.getTime() - STUCK_MS).toISOString()).select("id"));
  const due = rows<{ agent_id: string }>(await db().from("notifications").select("agent_id").eq("status", "waiting").lte("send_at", now.toISOString()).order("send_at").limit(1000));
  const all = { ...NOTHING, errors: 0 };
  const users = [...new Set(due.map((r) => r.agent_id))];
  for (let i = 0; i < users.length && Date.now() < endsAt; i += 5) {
    const done = await Promise.all(users.slice(i, i + 5).map((id) => sendDue(id, now).catch((err) => (logDetail("notices of one User", err), null))));
    for (const one of done) {
      if (!one) all.errors += 1;
      else for (const key of ["sent", "dropped", "failed"] as const) all[key] += one[key];
    }
  }
  return all;
}

/** "Notices are on", at once and at any hour: she holds the phone in her hand. */
export async function sendOn(agentId: string, phone: Device): Promise<void> {
  const { assistant } = await peopleOf(agentId, []);
  const [title, body] = ["Notices are on", assistant ? `${assistant} can reach you here.` : "Questions and finished work show here."];
  const went = await toPhones([phone], { title, body, navigate: `${SITE()}/agent`, tag: "on" });
  const res = await db().from("notifications").insert({ agent_id: agentId, kind: "on", channel: "push", subject: title, body, status: went ? "sent" : "failed", error: went ? null : "nothing took it", send_at: new Date().toISOString() });
  if (res.error) logDetail("notice not recorded", res.error);
}

/* ---------- What the VA reads ---------- */

const BY = { push: "phone", email: "email", sms: "text" } as const;

/** Of these rows, whether one leaves soon, with the next run of the job or in the morning, or how and when the last one left. Null when none did. */
async function stateOf(found: Row[], agentId: string, now: Date): Promise<Omit<Notice, "kind" | "words"> | null> {
  const on = { at: null, by: null, who: null };
  const waiting = found.filter((r) => QUEUED.includes(r.status)).sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)))[0];
  // Every way to her may be gone since it was queued: her password was reset, or she turned notices off.
  const ways = waiting?.status === "waiting" ? await noticeWays(agentId).catch(() => null) : null;
  if (waiting && (!ways || ways.phone || ways.email || ways.text)) {
    const [her] = rows<{ timezone: string }>(await db().from("profiles").select("timezone").eq("id", agentId).limit(1));
    const due = new Date(Math.max(Date.parse(at(waiting)), now.getTime()));
    const leaves = outOfNight(due, her?.timezone ?? "");
    if (waiting.status === "waiting" && leaves > now && leaves.getTime() - Date.parse(waiting.created_at) > WAIT_MS + 60000) return { ...on, state: "held", at: leaves.toISOString() };
    const past = now.getTime() - Date.parse(at(waiting));
    if (past <= LOST_MS) return { ...on, state: past > 0 ? "due" : "soon" };
  }
  const sent = found.filter((r) => r.status === "sent").sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)))[0];
  if (!sent) return null;
  if (sent.channel === "hand") return { ...on, state: "hand", at: at(sent), by: sent.subject === "email" ? "email" : null, who: (await peopleOf(agentId, [sent.sent_by])).name(sent.sent_by) };
  return { ...on, state: "sent", at: at(sent), by: BY[sent.channel as keyof typeof BY] ?? null };
}

/** A text that tells her what she was given, for the VA to send by hand. It names the one who wrote, as the notice and her screen do. */
async function handText(task: Request, given: Given, said: Said[]): Promise<string> {
  if (given.kind === "delivered") return readyWords(task, said);
  const { name } = await peopleOf(task.agent_id, [given.sender_id]);
  return (given.kind === "question" ? questionText : GIVEN_TEXT[given.kind])(name(given.sender_id), about(task, given), requestLink(task));
}

/**
 * Of every notice of a request, those that speak of what she was last given. One that was queued before it and left after
 * it counts only when it took the later ones along: these are dropped then, and have no end of their own.
 */
function aboutGiven(all: Row[], given: Given, said: Said[]): Row[] {
  const since = (r: Row) => !before(r.created_at, given.at);
  const own = all.some((r) => since(r) && r.status !== "dropped");
  const found = all.filter((r) => r.status !== "sent" || (!before(at(r), given.at) && (!own || since(r))));
  // The notice of the question itself failed. That words added to it reached her says nothing about the question.
  const hers = said.findLast((m) => m.sender_role === "agent")?.created_at;
  const asked = given.kind === "question" ? all.findLast((r) => r.kind === "question" && r.status !== "dropped" && !(hers && before(r.created_at, hers))) : undefined;
  if (asked?.status === "failed") return found.filter((r) => !(r.kind === "message" && r.status === "sent"));
  // Her question was told by hand. That words added to it still go to her phone says nothing about the question.
  return given.kind === "question" && found.some((r) => r.channel === "hand") ? found.filter((r) => !(r.kind === "message" && QUEUED.includes(r.status))) : found;
}

/** Whether she was told of what she was last given on this request. Null when there is nothing she could have missed. */
export async function noticeOn(task: Request, last: Given | null, said: Said[], fail: (error: unknown) => Error, now = new Date()): Promise<Notice | null> {
  if (!last) return null;
  const opened = await openedSince(task, last.at, fail);
  if (opened) return opened.at ? { kind: last.kind, state: "opened", at: opened.at, by: null, who: null, words: null } : null;
  let all: Row[];
  try {
    all = await ofRequest(task.id);
  } catch {
    // Nothing is certain then, so nothing is said.
    return null;
  }
  const given = await toTell(task, last, said, all, fail);
  if (!given) return null;
  const state = await stateOf(aboutGiven(all, given, said), task.agent_id, now);
  const late = state?.state === "sent" && now.getTime() - Date.parse(state.at as string) >= UNOPENED_MS;
  return { ...(state ?? { state: "none", at: null, by: null, who: null }), kind: given.kind, given_at: given.at, words: !state || state.state === "held" || late ? await handText(task, given, said) : null };
}

/** The same for notes that wait for her answer, by note. A note of a conversation she got no notice of is not in it. */
export async function noticesOnNotes(agentId: string, factIds: string[], now = new Date()): Promise<Map<string, Notice>> {
  const found = new Map<string, Notice>();
  if (!factIds.length) return found;
  const notes = rows<{ id: string; event_id: string }>(await db().from("facts").select("id,event_id").in("id", factIds.slice(0, 100)));
  const events = [...new Set(notes.map((n) => n.event_id))];
  const sent = rows<Row>(await db().from("notifications").select(COLUMNS).eq("kind", "notes").in("event_id", events).order("created_at", { ascending: false }).limit(200));
  for (const id of events) {
    const mine = sent.filter((r) => r.event_id === id);
    const state = mine.length ? await stateOf(mine, agentId, now) : null;
    if (state) for (const n of notes) if (n.event_id === id) found.set(n.id, { ...state, kind: "notes", words: null });
  }
  return found;
}

/**
 * "I texted Ruth": the VA told her by hand, so what still waits about it, or was left behind by a sender that died, does
 * not go out as well. checkin: she was told in a check-in, by text or by email, and of nothing but this kind. Then only the
 * notice of the question it held stays behind: another question, and words the VA added, she has not read there.
 */
export async function toldByHand(task: Request, last: Given, said: Said[], vaId: string, fail: (error: unknown) => Error, checkin?: { kind: Given["kind"]; email: boolean }): Promise<void> {
  const all = await ofRequest(task.id);
  const given = await toTell(task, last, said, all, fail);
  if (!given || (checkin && given.kind !== checkin.kind)) return;
  const mine = () => db().from("notifications");
  const held = checkin?.kind === "question" ? quoted(questionIn(said)?.body ?? "") : null;
  const told = all.filter((r) => !WRITTEN.includes(r.kind) || r.body === held).map((r) => r.id);
  const drop = () => {
    const rows = mine().update({ status: "dropped" }).eq("task_id", task.id);
    return checkin ? rows.in("id", told) : rows;
  };
  for (const dropped of [await drop().eq("status", "waiting").select("id"), await drop().eq("status", "sending").lt("send_at", new Date(Date.now() - STUCK_MS).toISOString()).select("id")]) if (dropped.error) throw fail(dropped.error);
  const known = await mine().select("id").eq("task_id", task.id).eq("channel", "hand").gte("send_at", given.at).limit(1);
  if (known.error) throw fail(known.error);
  if (known.data.length) return;
  const res = await mine().insert({ agent_id: task.agent_id, kind: given.kind, channel: "hand", subject: checkin?.email ? "email" : null, body: await handText(task, given, said), status: "sent", sent_by: vaId, task_id: task.id, send_at: new Date().toISOString() });
  if (res.error) throw fail(res.error);
}
