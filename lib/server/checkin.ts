/**
 * What a VA has to raise with a User in the daily check-in. The Check-in page, its number in the sidebar and
 * the Today page all count with these rules, so they can never disagree.
 */
import type { CheckinItem } from "@/lib/types";
import { isOneThing, isOrder } from "@/components/va/words";
import { namedAs } from "@/lib/client/finished";
import { OPEN_WORK } from "@/lib/tickets";
import { clientOf } from "@/lib/ownCard";
import { everyOf, inParts, ofUsers } from "./needed";
import { ended } from "./notify";
import { readOnNotes } from "./questions";
import { db } from "./supabase";
import { asWaiting } from "./unread";
import { localDay } from "./worklist";

/** The most rows one query may return. */
const ROWS = 1000;
/** Finished work the User has not reacted to is brought up for this many days. */
const UNREVIEWED_DAYS = 14;

export interface CheckinTask {
  id: string;
  project_id: string;
  agent_id: string;
  title: string;
  status: string;
  agent_feedback: string | null;
  created_at: string;
  assigned_at: string | null;
  delivered_at: string | null;
  /** Its files. Only finished work that was delivered is named to the User. */
  files?: { name: string; kind: string; status: string; created_at: string }[] | null;
}

export interface CheckinNote {
  id: string;
  project_id: string;
  agent_id: string;
  section?: string;
  verdict: string;
  statement: string;
  created_at: string;
  verified_at: string | null;
}

export interface CheckinRows {
  tasks: CheckinTask[];
  notes: CheckinNote[];
  projects: { id: string; client_name: string; is_own?: boolean; archived_at?: string | null }[];
  /** What is being done already: the open tickets of the VA and the promises the User has made for a day, by client. */
  underway?: { project_id: string; text: string }[];
}

const ORDER = { waiting: 0, confirm: 0, suggested: 1, unreviewed: 2, question: 3 } as const;

/** What holds up work first, and the longest wait first inside each kind. */
const byWait = (a: CheckinItem, b: CheckinItem) => ORDER[a.kind] - ORDER[b.kind] || b.days - a.days;

/** "Caleb" for "Caleb Ortiz". A couple or a family keeps its whole name. */
function shortName(client: string): string {
  const words = client.trim().split(/\s+/);
  return words.length > 3 || /[&,+/]|\band\b|^(the|mr|mrs|ms|dr)\b/i.test(client) ? client.trim() : words[0];
}

/** How a question starts. Anything else in front may be a name, which keeps its capital. */
const ASKS = /^(would|will|is|are|was|were|can|could|do|does|did|has|have|had|should|may|might|if|whether|what|when|where|which|who|whose|why|how)\b/i;

/** How a quoted question ends. It asks for the answer already. */
const KNOWN = "Do you know yet?";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The User's name in a sentence: the first name, with their own last name behind it or no other name. */
function nameIn(user: string): { first: string; name: string } | null {
  const [first, ...last] = user.trim().split(/\s+/).filter(Boolean);
  return first ? { first, name: `${escaped(first)}(?:\\s+${escaped(last.join(" ") || first)})?(?![\\p{L}\\p{N}-]|\\s+\\p{Lu})` } : null;
}

/** Whether a sentence says which client it is about: by the first name or both, a couple by its whole name or both first names, and a family by its whole name. "Dana Smith" is not Dana Whitfield. */
function namesClient(text: string, client: string): boolean {
  const name = client.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const names = (one: string) => {
    const it = nameIn(one);
    return !!it && new RegExp(`(?<![\\p{L}\\p{N}-])${it.name}`, "u").test(text);
  };
  // "Carl and Joan Petersen", also "Carl Petersen and Joan Miles". "Mr. and Mrs. Vance" has no first names.
  const pair = /^(?!(?:The|Mr|Mrs|Ms|Dr)\b)(\p{Lu}[\p{L}'\u2019-]+(?:\s+\p{Lu}[\p{L}'\u2019-]+)?)\s+(?:and|&)\s+(?!(?:The|Mr|Mrs|Ms|Dr)\b)(\p{Lu}[\p{L}'\u2019-]+)\s+(\p{Lu}[\p{L}'\u2019-]+)$/u.exec(name);
  if (pair && names(/\s/.test(pair[1]) ? pair[1] : `${pair[1]} ${pair[3]}`) && names(`${pair[2]} ${pair[3]}`)) return true;
  if (shortName(name) !== name.split(/\s+/)[0]) return new RegExp(`(?<![\\p{L}\\p{N}-])${escaped(name)}(?![\\p{L}\\p{N}-])`, "iu").test(text);
  return names(name);
}

/** Whether a question of the VA says by itself which client it is about. A name the client shares with the User does not. */
export const saysWho = (question: string, client: string, user: string): boolean => namesClient(question, client) && !namesClient(withoutGreeting(question, user), user);

const YOU: Record<string, string> = { does: "do", has: "have", is: "are" };

/**
 * The sentence said to the User, as far as that is certain: "What will Diane recommend?" becomes "What will you
 * recommend?", "Diane's lender" becomes "your lender". Null when it still talks about them after that.
 */
function toYou(text: string, user: string): string | null {
  const it = nameIn(user);
  if (!it) return text;
  const out = text
    .replace(new RegExp(`(?<![\\p{L}\\p{N}-])${escaped(it.first)}(?:\\s+${escaped(user.trim().split(/\s+/).slice(1).join(" ") || it.first)})?['’]s(?![\\p{L}\\p{N}])`, "gu"), (_m, at: number) => (at === 0 ? "Your" : "your"))
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])([Ww]ill|[Ww]ould|[Ss]hould|[Cc]an|[Cc]ould|[Dd]id)\\s+${it.name}`, "gu"), "$1 you")
    // "They will not go lower; Diane will keep this private."
    .replace(new RegExp(`([;,]\\s+|\\band\\s+)${it.name}\\s+will(?=\\s+\\p{L})`, "gu"), "$1you will")
    // "Is Diane" with nothing behind it asks who Diane is.
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])([Dd]oes|[Hh]as|[Ii]s)\\s+${it.name}(?=\\s+\\p{L})`, "gu"), (_m, verb: string) => {
      const said = YOU[verb.toLowerCase()];
      return `${/^\p{Lu}/u.test(verb) ? said[0].toUpperCase() + said.slice(1) : said} you`;
    });
  if (out.split(/[^\p{L}\p{N}]+/u).includes(it.first)) return null;
  // Behind "you", a "she" that meant the User would be somebody else.
  return out !== text && /\b(?:she|he|herself|himself)\b/i.test(out) ? null : out;
}

/** A question without the User's name in front: "Morgan, do you want the 30 year rate?" */
export function withoutGreeting(text: string, user: string): string {
  const it = nameIn(user);
  const rest = it ? text.trim().replace(new RegExp(`^(?:(?:hi|hey|hello)\\s+)?${escaped(it.first)}\\s*[,:]\\s*(?=\\S)`, "iu"), "") : text.trim();
  return rest === text.trim() ? rest : rest[0].toUpperCase() + rest.slice(1);
}

/** What was asked on a ticket, ready to stand behind "A question about ...: ", so without a capital where it asks. */
export function questionOn(text: string, user: string): string {
  const said = withoutGreeting(text, user);
  return ASKS.test(said) && /^[^.!]*\?/.test(said) ? said[0].toLowerCase() + said.slice(1) : said;
}

/**
 * Puts a note to the User. Something noted: I noted this about Caleb: "A fenced yard for a dog." Is that still right?
 * Their own promise: About Nadine: you said you would send the brochure by Friday, December 25. Is that still right?
 * An open question is asked as one: A question about Silas: what list price will you recommend? One that names the client
 * stands alone: Which day is the walk-through with Dana?
 * One that still talks about the User by name is quoted, because it was not written to them.
 */
export function askAboutNote(client: string, note: string, question = false, user = ""): string {
  const who = shortName(client) || "your client";
  const text = withoutGreeting(note, user);
  const it = nameIn(user);
  // A client with the same first name may be the one the sentence is about.
  const shared = !!it && client.split(/[^\p{L}\p{N}]+/u).includes(it.first);
  const promise = it && !shared && !text.endsWith("?") ? new RegExp(`^${it.name}\\s+will\\s+(?=\\p{L})`, "u").exec(text) : null;
  if (promise) {
    const rest = toYou(text.slice(promise[0].length), user);
    if (rest && !/\b(?:she|he|herself|himself)\b/i.test(rest)) return `About ${who}: you said you would ${/[.!?]$/.test(rest) ? rest : `${rest}.`} Is that still right?`;
  }
  const asks = question || text.endsWith("?");
  const mine = asks && !shared ? toYou(text, user) : it && text.split(/[^\p{L}\p{N}]+/u).includes(it.first) ? null : text;
  if (asks && mine === null) {
    const said = text.replace(/"/g, "'").replace(/[.\s]+$/, "");
    return `An open question about ${who}: "${/[!?]$/.test(said) ? said : `${said}${ASKS.test(said) ? "?" : "."}`}" ${KNOWN}`;
  }
  const put = asks && mine !== null ? mine : text;
  if (put.endsWith("?") || (question && ASKS.test(put))) {
    // "88 Juniper Ct.?" keeps the stop that belongs to it.
    const asked = put.replace(put.endsWith("?") ? /[?\s]+$/ : /[.\s]+$/, "");
    const end = put.includes("?") && !put.endsWith("?") ? "." : "?";
    // A question that names the client needs no words in front that do. "Whether Dana agrees" is no question without them.
    if (!shared && !/^(?:if|whether)\b/i.test(asked) && namesClient(asked, client)) return `${asked[0].toUpperCase()}${asked.slice(1)}${end}`;
    return `A question about ${who}: ${ASKS.test(asked) ? asked[0].toLowerCase() + asked.slice(1) : asked}${end}`;
  }
  if (question) return `Still open about ${who}: ${/[.!]$/.test(put) ? put : `${put}.`}`;
  // "You will" stands in the note only when nothing else in it is in doubt.
  const to = it && !shared ? toYou(text, user) : null;
  const said = (to && /\byou will\b/.test(to) ? to : text).replace(/"/g, "'");
  return `I noted this about ${who}: "${/[.!?]$/.test(said) ? said : `${said}.`}" Is that still right?`;
}

/** A question of the notes as the User reads it on their own page, in the words the check-in uses: "Which Wednesday do you mean?" */
export function questionToUser(client: string, note: string, user: string): string {
  const text = withoutGreeting(note, user);
  const it = nameIn(user);
  // A client with the same first name may be the one it is about.
  return it && client.split(/[^\p{L}\p{N}]+/u).includes(it.first) ? text : (toYou(text, user) ?? text);
}

/**
 * What finished work is called, the newest file first: by the names of its files, whole. A file that has the title of
 * its task, or a name that is an order as well, has no name to say: that is "".
 */
export function workNames(files: CheckinTask["files"], title = ""): string[] {
  return (files ?? [])
    .filter((f) => f.kind === "deliverable" && f.status === "delivered")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((f) => f.name.replace(/\.[a-z][a-z0-9]{1,4}$/i, "").replace(/"/g, "'").trim())
    .filter(Boolean)
    .map((name) => (isOrder(name) || namedAs(name, title) || !isOneThing(name, title) ? "" : name));
}

/** Asks whether finished work was of use. */
export function askAboutWork(client: string | null, files: CheckinTask["files"], title = ""): string {
  // Null when it is about no client: then nobody is named.
  const who = client === null ? "" : shortName(client) || "your client";
  const names = workNames(files, title);
  const task = title.trim().replace(/"/g, "'");
  // Finished without a file: nothing was sent that could work for anybody.
  if (client === null && files && !names.length && task) return `"${task.replace(/\.$/, "")}" is done. Did you see it in Notique?`;
  const name = names.find(Boolean);
  // A name that has the client in it is not told them twice.
  const forWho = !who || (name ?? (names.length ? task : "")).split(/[^\p{L}\p{N}]+/u).includes(who) ? "" : ` for ${who}`;
  if (!name && names.length && task) return `Your request${forWho} is done: ${ended(task)} Did it work for you?`;
  if (!name) return `The work I sent you${forWho} is in Notique. Did it work for you?`;
  if (names.length === 1) return `"${name}"${forWho} is ready in Notique. Did it work for you?`;
  return `"${name}" and ${names.length === 2 ? "one more file" : `${names.length - 1} more files`}${forWho} are ready in Notique. Did they work for you?`;
}

/** Puts what the VA asked on a request to the User: A question about "Write a thank you note to Olive": should it mention her dog? */
export function askOnRequest(client: string, title: string, question: string): string {
  const name = title.replace(/"/g, "'").replace(/[.\s]+$/, "");
  const who = shortName(client);
  // A title that has the client in it does not say them twice.
  const forWho = !who || ` ${name.replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${who.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `) ? "" : ` for ${client.trim()}`;
  return `A question about "${name}"${forWho}: ${/[.?!]$/.test(question) ? question : `${question}.`}`;
}

/** Words that say nothing about what a question is on. */
const PLAIN = new Set("about after all and any are ask asked asking been before both but can cannot could did does done each else first for from get has have her him his how into its just know more much need not now off one only other our out over own said say she should some still tell than that the their them then there they this those three two was were what when whether where which while who whose why will with would yet you your agent client buyer seller home house property unit address monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december".split(" "));

/** What a sentence is on: its own words, without names, addresses, days and numbers, each cut to its stem. "HOA" counts. */
function topics(text: string): Set<string> {
  const said = text.replace(/\b\d+\s+(?:\p{Lu}[\p{L}']+\.?\s*)+/gu, " ").match(/[\p{L}]{3,}/gu) ?? [];
  const plain = said.filter((w) => !/^\p{Lu}\p{Ll}/u.test(w)).map((w) => w.toLowerCase());
  return new Set(plain.filter((w) => !PLAIN.has(w)).map((w) => w.replace(/(?:ing|ed|es|s|e)$/, "")));
}

/**
 * Whether a ticket or a promise is about finding out what this question asks. "Barbara will ask the listing agent
 * whether the washer and dryer stay" covers "Do the washer and dryer stay?". It has to share two words at least and
 * two thirds of what the question is on. The same house is not enough.
 */
export function covers(work: string, question: string): boolean {
  // "Is it Friday, January 1 or Friday, January 8 for the photos?" asks which "next Friday" of the promise is meant (whichDay).
  const which = /\b(?:is it|is that|mean)\s+(?:the weekend of )?\w+day, \w+ \d+ or (?:the weekend of )?\w+day, \w+ \d+/i;
  const [has, on] = [topics(work), [...topics(question.replace(which, "mean next"))]];
  const both = on.filter((w) => has.has(w)).length;
  return both >= 2 && both * 3 >= on.length * 2;
}

/**
 * Whether the message of a check-in really puts this item to the User. line: how the page had it, which is no longer the
 * question when another one was asked since. The VA may change its words, as long as it is still about the same.
 */
export function holds(message: string, item: Pick<CheckinItem, "title" | "ask">, line: unknown): boolean {
  const asks = item.ask ?? item.title;
  return line === asks && (message.includes(asks) || covers(message, asks));
}

/** Writes on each item when a check-in last asked about it. The check-ins come newest first. "Today" is the User's day. */
export function markAsked(items: CheckinItem[], checkins: { at: string; asked: string[] }[], now: Date, tz: string): void {
  for (const it of items) {
    it.asked_at = checkins.find((c) => c.asked.includes(it.id))?.at ?? null;
    it.asked_today = !!it.asked_at && localDay(new Date(it.asked_at), tz) === localDay(now, tz);
  }
}

/**
 * Since when the User has a question on a request: the first message of a VA since she last wrote there. Null when there is none.
 */
export function askedFrom(said: { sender_role: string; created_at: string }[]): string | null {
  const newest = [...said].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const hers = newest.findIndex((m) => m.sender_role === "agent");
  return (hers === -1 ? newest : newest.slice(0, hers)).findLast((m) => m.sender_role === "va")?.created_at ?? null;
}

/**
 * Counts the wait of these requests from their question, not from the day the request came in, and sorts again.
 * What asked before that question was about an earlier one. told: when a notice of the question, or the VA by hand, reached her.
 */
export function waitFromQuestion(items: CheckinItem[], from: Map<string, string>, told: Map<string, string>, now: Date, tz: string): void {
  for (const it of items) {
    const since = it.kind === "waiting" ? from.get(it.id) : undefined;
    if (since) it.days = Math.max(0, localDay(now, tz) - localDay(new Date(since), tz));
    if (since && it.asked_at && Date.parse(it.asked_at) < Date.parse(since)) it.asked_at = null;
    const at = it.kind === "confirm" && (it.notice?.state === "sent" || it.notice?.state === "hand") ? it.notice.at : it.kind === "waiting" ? told.get(it.id) : null;
    if (at && Date.parse(at) >= Date.parse(since ?? at) && Date.parse(at) > (Date.parse(it.asked_at ?? "") || 0)) it.asked_at = at;
    it.asked_today = !!it.asked_at && localDay(new Date(it.asked_at), tz) === localDay(now, tz);
  }
  items.sort(byWait);
}

/** When a note that is left for the User first came to them: with the first submit of its conversation since the VA decided on it. Null when nobody can say. */
export function reachedAt(decided: string | null, submits: string[]): string | null {
  return decided ? (submits.filter((at) => Date.parse(at) >= Date.parse(decided)).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null) : null;
}

/** The same for these notes, read from the log. */
export async function notesReached(noteIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (noteIds.length === 0) return found;
  const notes = ((await db().from("facts").select("id,event_id,verified_at").in("id", noteIds.slice(0, 100))).data ?? []) as { id: string; event_id: string; verified_at: string | null }[];
  // The check-in stands without it.
  const log = ((await db().from("audit_log").select("object_id,at").eq("action", "event.submit").in("object_id", [...new Set(notes.map((n) => n.event_id))]).order("at").limit(ROWS)).data ?? []) as { object_id: string; at: string }[];
  for (const n of notes) {
    const at = reachedAt(n.verified_at, log.filter((r) => r.object_id === n.event_id).map((r) => r.at));
    if (at) found.set(n.id, at);
  }
  return found;
}

/** Marks the questions that reached the User in Notique today. since: when, by item. "Today" is the User's day. */
export function hereToday(items: CheckinItem[], since: Map<string, string>, now: Date, tz: string): void {
  for (const it of items) {
    const at = it.kind === "waiting" || it.kind === "confirm" ? since.get(it.id) : undefined;
    it.here_today = !!at && localDay(new Date(at), tz) === localDay(now, tz);
  }
}

/** When a question on each of these requests last went out to her: a notice, or a text the VA sent by hand. */
export async function toldOn(taskIds: string[]): Promise<Map<string, string>> {
  if (taskIds.length === 0) return new Map();
  const res = await db().from("notifications").select("task_id,send_at").in("task_id", taskIds.slice(0, 100)).eq("kind", "question").eq("status", "sent").not("send_at", "is", null).order("send_at", { ascending: true }).limit(ROWS);
  // The check-in stands without it.
  return new Map(((res.data ?? []) as { task_id: string; send_at: string }[]).map((r) => [r.task_id, r.send_at]));
}

/** Marks what the User has answered. It is not chosen by itself. Work that was suggested after the answer still has to be asked about. */
export async function markAnswered(items: CheckinItem[], fail: (error: unknown) => Error): Promise<void> {
  const ideas = items.filter((it) => it.kind === "suggested").map((it) => it.id);
  const fromNote = new Map((await everyOf<{ id: string; origin_fact_id: string | null; created_at: string }>(ideas, (part) => db().from("tasks").select("id,origin_fact_id,created_at").in("id", part).order("id"), fail)).map((t) => [t.id, t]));
  const noteOf = (it: CheckinItem) => (it.kind === "question" ? it.id : fromNote.get(it.id)?.origin_fact_id ?? "");
  const heard = await readOnNotes([...new Set(items.map(noteOf).filter(Boolean))], fail);
  // Nor is work whose own question was marked resolved. One that a later note only put in other words is still open.
  const closed = await everyOf<{ id: string; resolved_at: string }>([...new Set([...fromNote.values()].flatMap((t) => t.origin_fact_id ?? []))], (part) => db().from("facts").select("id,resolved_at").in("id", part).eq("section", "questions").not("resolved_at", "is", null).order("id"), fail);
  const again = new Set((await everyOf<{ supersedes_id: string }>(closed.map((f) => f.id), (part) => db().from("facts").select("supersedes_id").in("supersedes_id", part).order("id"), fail)).map((f) => f.supersedes_id));
  const resolved = new Map(closed.filter((f) => !again.has(f.id)).map((f) => [f.id, f.resolved_at]));
  for (const it of items) {
    const { question, answer } = heard.get(noteOf(it)) ?? {};
    const over = question ? null : answer?.at ?? resolved.get(noteOf(it));
    if (over && Date.parse(over) > Date.parse(fromNote.get(it.id)?.created_at ?? "1970-01-01")) it.answered = true;
  }
}

/**
 * Marks the items of many Users as the Check-in page marks those of one, for the count on Today: what is in the User's
 * Notique since today, what a notice or the VA by hand told today, and what the User has answered.
 */
export async function markAll(users: { items: CheckinItem[]; timezone: string }[], now: Date, fail: (error: unknown) => Error): Promise<void> {
  const all = users.flatMap((u) => u.items);
  const ids = (kind: CheckinItem["kind"]) => all.filter((it) => it.kind === kind).map((it) => it.id);
  const [waiting, confirm] = [ids("waiting"), ids("confirm")];
  const [said, told, reached, notices] = await Promise.all([
    everyOf<{ task_id: string; sender_role: string; created_at: string }>(waiting, (part) => db().from("task_messages").select("task_id,sender_role,created_at").in("task_id", part).in("sender_role", ["va", "agent"]).order("created_at", { ascending: false }).order("id"), fail),
    inParts(waiting, 100, async (part) => [...(await toldOn(part))]),
    inParts(confirm, 100, async (part) => [...(await notesReached(part))]),
    noticesSent(confirm, fail),
    markAnswered(all, fail),
  ]);
  const byTicket = new Map<string, typeof said>();
  for (const m of said) byTicket.set(m.task_id, [...(byTicket.get(m.task_id) ?? []), m]);
  const from = new Map([...byTicket].flatMap(([id, messages]) => { const since = askedFrom(messages); return since ? [[id, since] as const] : []; }));
  for (const { items, timezone } of users) {
    for (const it of items) if (notices.has(it.id)) it.notice = { kind: "notes", state: "sent", at: notices.get(it.id) as string, by: null, who: null, words: null };
    waitFromQuestion(items, from, new Map(told), now, timezone);
    hereToday(items, new Map([...from, ...reached]), now, timezone);
  }
}

/** When the User was last told of the conversation of each of these notes. */
async function noticesSent(noteIds: string[], fail: (error: unknown) => Error): Promise<Map<string, string>> {
  const notes = await everyOf<{ id: string; event_id: string }>(noteIds, (part) => db().from("facts").select("id,event_id").in("id", part).order("id"), fail);
  const sent = await everyOf<{ event_id: string; send_at: string }>([...new Set(notes.map((n) => n.event_id))], (part) => db().from("notifications").select("event_id,send_at").eq("kind", "notes").eq("status", "sent").not("send_at", "is", null).in("event_id", part).order("send_at", { ascending: true }).order("id"), fail);
  const last = new Map(sent.map((r) => [r.event_id, r.send_at]));
  return new Map(notes.flatMap((n) => (last.has(n.event_id) ? [[n.id, last.get(n.event_id) as string] as const] : [])));
}

/**
 * The open items of one User, what holds up work first and the longest wait first inside each kind.
 * confirm: a note the VA could not settle, which only the User can answer. question: one to put to the client.
 * The wait is counted in the User's calendar days, as on Today and Tickets: what they got last night waits since yesterday.
 */
export function checkinItems(rows: CheckinRows, userId: string, now: Date, tz: string, user = ""): CheckinItem[] {
  const daysSince = (iso: string | null | undefined) => (iso ? Math.max(0, localDay(now, tz) - localDay(new Date(iso), tz)) : 0);
  const client = new Map(rows.projects.map((p) => [p.id, clientOf(p)]));
  const own = new Set(rows.projects.filter((p) => p.is_own).map((p) => p.id));
  // Nothing is raised about a past client.
  const past = new Set(rows.projects.filter((p) => p.archived_at).map((p) => p.id));
  const items: CheckinItem[] = [];
  for (const t of rows.tasks) {
    if (t.agent_id !== userId || past.has(t.project_id)) continue;
    const base = { id: t.id, project_id: t.project_id, project_name: client.get(t.project_id) ?? "", title: t.title, task_id: t.id, ...(own.has(t.project_id) ? { no_client: true } : {}) };
    if (t.status === "waiting") items.push({ ...base, kind: "waiting", days: daysSince(t.assigned_at ?? t.created_at) });
    else if (t.status === "suggested") items.push({ ...base, kind: "suggested", days: daysSince(t.created_at) });
    // What came today she has not had the time to look at.
    else if (t.status === "delivered" && !t.agent_feedback && daysSince(t.delivered_at) > 0 && daysSince(t.delivered_at) <= UNREVIEWED_DAYS) items.push({ ...base, kind: "unreviewed", ask: askAboutWork(own.has(t.project_id) ? null : base.project_name, t.files, t.title), days: daysSince(t.delivered_at) });
  }
  for (const n of rows.notes) {
    if (n.agent_id !== userId || past.has(n.project_id)) continue;
    const confirm = n.verdict === "insufficient";
    if (!confirm && rows.underway?.some((u) => u.project_id === n.project_id && covers(u.text, n.statement))) continue;
    // The wait for an answer began when the VA left the note for the User.
    const name = client.get(n.project_id) ?? "";
    items.push({ kind: confirm ? "confirm" : "question", id: n.id, project_id: n.project_id, project_name: name, title: n.statement, ask: askAboutNote(name, n.statement, !confirm || n.section === "questions", user), days: daysSince(confirm ? n.verified_at ?? n.created_at : n.created_at), task_id: null });
  }
  return items.sort(byWait);
}

/** The rows behind the check-ins of these Users. Five reads, however many Users there are. */
export async function checkinRows(userIds: string[], fail: (error: unknown) => Error): Promise<CheckinRows> {
  const [tasks, notes, projects, open, promises] = await Promise.all([
    ofUsers(userIds, (part) => db()
      .from("tasks")
      .select("id,project_id,agent_id,title,status,agent_feedback,created_at,assigned_at,delivered_at,files(name,kind,status,created_at),heard:origin_event_id(status)")
      .in("agent_id", part)
      // Delivered work is read only while it can still come up.
      .or(`status.in.(waiting,suggested),and(status.eq.delivered,agent_feedback.is.null,delivered_at.gte.${new Date(Date.now() - (UNREVIEWED_DAYS + 1) * 86400000).toISOString().slice(0, 19)}Z)`)
      .order("created_at", { ascending: false })
      .order("id")),
    ofUsers(userIds, (part) => db()
      .from("facts")
      .select("id,project_id,section,verdict,statement,created_at,verified_at,events!inner(agent_id,status)")
      .in("events.agent_id", part)
      .eq("events.status", "submitted")
      .is("resolved_at", null)
      .or("verdict.eq.insufficient,and(section.eq.questions,verdict.in.(approved,edited))")
      .order("created_at", { ascending: true })
      .order("id")),
    ofUsers(userIds, (part) => db().from("projects").select("id,client_name,is_own,archived_at").in("agent_id", part).order("id")),
    ofUsers(userIds, (part) => db().from("tasks").select("id,project_id,agent_id,title,description,status,agent_feedback,created_at,assigned_at,delivered_at").in("agent_id", part).in("status", OPEN_WORK).order("created_at", { ascending: false }).order("id")),
    ofUsers(userIds, (part) => db().from("facts").select("project_id,statement,events!inner(agent_id,status)").in("events.agent_id", part).eq("events.status", "submitted").is("resolved_at", null).eq("section", "next_steps").eq("tag", "User").in("verdict", ["approved", "edited"]).not("follow_up_date", "is", null).order("created_at", { ascending: false }).order("id")),
  ]);
  const error = tasks.error ?? notes.error ?? projects.error ?? open.error ?? promises.error;
  if (error) throw fail(error);
  type Heard = { agent_id: string };
  // What the AI suggests from a conversation no VA has checked is not raised. One a VA made by hand has no conversation.
  const unchecked = (t: CheckinTask & { heard?: { status: string } | { status: string }[] | null }) => t.status === "suggested" && [t.heard ?? []].flat().some((e) => e.status !== "submitted");
  // A question that still waits is raised, also when the timer was started since.
  const asked = (await asWaiting(((open.data ?? []) as CheckinTask[]).filter((t) => t.status !== "waiting"), fail)).filter((t) => t.status === "waiting");
  return {
    tasks: [...((tasks.data ?? []) as CheckinTask[]).filter((t) => !unchecked(t)), ...asked],
    notes: ((notes.data ?? []) as unknown as (Omit<CheckinNote, "agent_id"> & { events: Heard | Heard[] })[]).flatMap(({ events, ...n }) => {
      const heard = Array.isArray(events) ? events[0] : events;
      return heard ? [{ ...n, agent_id: heard.agent_id }] : [];
    }),
    projects: (projects.data ?? []) as CheckinRows["projects"],
    underway: [
      ...((open.data ?? []) as { project_id: string; title: string; description: string | null }[]).map((t) => ({ project_id: t.project_id, text: `${t.title}. ${t.description ?? ""}` })),
      ...((promises.data ?? []) as { project_id: string; statement: string }[]).map((f) => ({ project_id: f.project_id, text: f.statement })),
    ],
  };
}
