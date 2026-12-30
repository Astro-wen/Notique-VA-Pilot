/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { after } from "next/server";
import { BUCKET, db } from "./supabase";
import { SITE, briefText, channels, checkinText, normalizePhone, sendEmail, sendSms, type BriefLine } from "./notify";
import { WAIT_MS, noticeOn, noticeWays, noticesOnNotes, queueNotice, reachFor, sendDue, sendOn, toldByHand, type NewNotice } from "./notices";
import { deviceFrom, pushKey } from "./push";
import { nextBusinessDayNine, startOfWeekIn } from "./time";
import { vasInOrder, type Assignment } from "./assistant";
import {
  PipelineError,
  checkCondition,
  docxToText,
  draftDeliverable,
  draftFollowUp,
  extractFacts,
  type ExtractedFact,
  getTranscription,
  isWork,
  lastModelUsed,
  parseTranscriptText,
  deleteTranscription,
  startTranscription,
  textOf,
  transcribeScreenshots,
  userDay,
  type RawLine,
} from "./pipeline";
import { UUID, type ServerKit } from "./kit";
import { ZONES } from "@/lib/client/zones";
import { passwordProblem } from "@/lib/password";
import { CHECK_KEYS, CLEAR_FROM, checksFor } from "@/lib/checks";
import { BEING_CHECKED, CLOSED, FINISHED_SHOWN, OPEN_CONVERSATION, OPEN_WORK, RUN_KEPT_MS, byFinished, joinTickets } from "@/lib/tickets";
import { CHECK_FAILED, DRAFT_FAILED, FILE_MISSING, NOT_FINISHED, NOT_SET_UP, NO_SPEECH, NO_TEXT, UNAVAILABLE, UNREADABLE, conversationProblem, draftProblem, logDetail, watchProblem } from "./log";
import { withoutWrongDays } from "./certain";
import { askable } from "@/components/va/checkinWords";
import { askOnRequest, askedFrom, checkinItems, checkinRows, holds, markAnswered, markAsked, hereToday, notesReached, toldOn, waitFromQuestion, questionOn, questionToUser, withoutGreeting, saysWho } from "./checkin";
import { contactHandlers, projectContacts } from "./contacts";
import { accountHolds, ownCard } from "./ownCard";
import { SEVERAL, finishedLine, noDraft, partsPut } from "../several";
import { REASON_MAX, cancelledLine } from "../cancelled";
import { hourChanged, hourSaid, withHour } from "./hour";
import { NONE, clientOf, clientSaid, currentClients } from "@/lib/ownCard";
import { DEAL_TYPES, dealForModel } from "./deal";
import { passwordHandlers } from "./password";
import { emailAddress, siteHandlers, waysFor } from "./site";
import { lastHere } from "./seen";
import { closedAccount, isClosed, ofOpenUsers, openOnly } from "./closed";
import { hasWork, leavingHandlers } from "./leaving";
import { serviceState } from "./service";
import { openQuestions } from "./clientQuestions";
import { DRAFTED, dayMoves, daysIn, olderEtas, requestChanged, stillNamed, type Basis, type DatedNote, type DayMove } from "./ticketBasis";
import { citesUser } from "./mail/clean";
import { clockTime } from "./mail/dates";
import { mailHandlers } from "./mail/handlers";
import { doubtLine, doubtsOn, keepLine, keptByUser, type Kept } from "./doubt";
import { mayMove, olderDay } from "@/lib/client/otherDay";
import { FILE_WORDS, WORDS, anyAfter, changedAfter, changedAfterForUser, changedAll, changedSince, dueMoved, kindOfChange, maybePlace, otherFigure, placesIn, readable, sameFigures, stepsIn, stillStands, surelyRead, untold, unused, withoutLeftDay, wordSteps, type ChangeNote, type ChangeTask, type DueMoved, type WordStep } from "./changes";
import { attends, namesDay } from "./daykind";
import { endedWords } from "./endedWords";
import { alsoOf, LETS_IN, anotherOne, eachOfItsOwn, otherThing, ofItsThings, personParts, saysNothingOf, sentenceNow, thingMoved, thingOf, withoutRepeated, wordsOf, type DayThing } from "./movedPromise";
import { anotherJob, madeAnew, ownDay, settledAnew } from "./anew";
import { dayOfAnEvent, hasItAlready, heardAbout, keepsDay, objectOf, secondJob, withoutThingsDays, type Heard } from "./keptday";
import { BY_HAND, NEEDED_BY, actsIn, chainOf, dayKinds, daysSet, everyOf, hangsOn, inParts, logRows, noteKinds, ticketDay, type Act, type LogRow, type PromiseRow, type TicketDay } from "./needed";
import { isPast, missesDay, newestCorrections } from "@/lib/client/format";
import { amountParts, asItStands, besideIn, correctedAway, repeatsOlder, sameElsewhere, stillThere, whereNamed, type AmountPart, type Correction as DayCorrection, type CorrectedAway } from "@/lib/client/amounts";
import { asNow, keptDayIsOver, promiseParts, withDayNow, withoutOlderDay } from "@/lib/client/promises";
import { hasFigures, saidDays, saysAgain } from "@/lib/client/figures";
import { bareYears, ownThings, thingsIn, yearReplaced } from "@/lib/client/years";
import { DAY_LINE, afterLine, changeLine, corrected as correctedNote, correctionIn, correctionLine, cutTitle, cutWords, dayChanged, dayRemoved, daySet, kept, lineForDraft, longDay, sameWork, titleFrom, withCorrection, withoutCorrection, type Changed } from "./work";
import { byVerify, checkBy, datedWork, dayOf, earlyWork, localDay, namesMore, onlyThere, promisedDay, worklistHandlers, notMovedYet, type TicketNote } from "./worklist";
import { ANSWERED, ASKED, asNew, asWaiting, askerIn, firstWords, newMessagesOn, questionIn, withAsks, type Said } from "./unread";
import { NOT_YOURS, USER_CLOSED } from "@/lib/words";
import { FEEDBACK, answersSince, keepOpened, knownFromStart, marksOn, newsFrom, placeOf } from "./news";
import { ESCALATED, LEAD_ANSWER, escalatedBy, leadAnswers } from "./escalation";
import { sentBy } from "./sentBy";
import { metDays, sentBack } from "./cameBack";
import { LOGGED, STARTED, runningOf, workedSince } from "./timers";
import { lostUsers } from "./lostUsers";
import { lastWord } from "@/lib/lastWord";
import { withoutFile } from "./done";
import { CANCELLED, EDITED, OPENED, REOPENED, TAKEN_BACK, calledOff, firstOpened, givenOn, lastChanged, openedSince, unopenedOn } from "./opened";
import { userNoteHandlers } from "./userNotes";
import { lastTalk, leavesIt, withSummariesThatHold, type SummaryNote } from "./lastTalk";
import { stillUnread } from "./secondCopy";
import { firstName, whoActed } from "@/lib/client/who";
import { PAST, clientNamed, fromPast, hasNothing, toPast } from "./pastClients";
import { comingUp } from "./comingUp";
import { newAssistant, noteAssistant, sawAssistant } from "./newAssistant";
import { guessedIn } from "@/lib/client/guessed";
import { ANSWER_MAX, ASK, NOT_TRUE, QUESTION_MAX, SETTLED, askWith, readOnNotes, unsettled, type NoteRow } from "./questions";
import { canSayNotRight, sameWords, wantsWords } from "@/lib/client/asked";
import { pendingSenderCount, syncAllMailboxes } from "./mail/sync";
import { practiceMailAllowed } from "./mail/practice/allowed";
import type {
  ChangedSince,
  AdminUser,
  CorrectedNotes,
  AgentSummary,
  EventChecks,
  EventDetail,
  OpenItem,
  EventRow,
  HomePreview,
  EventSource,
  Evidence,
  Fact,
  FileRow,
  MeResult,
  Profile,
  Project,
  ProjectDetail,
  ProjectListItem,
  QcResult,
  QueueEvent,
  QueueResult,
  Section,
  ShareView,
  Task,
  TaskDetail,
  TaskMessage,
  Verdict,
  CheckinItem,
  CheckinResult,
  Watch,
  ContactPrefs,
  ClientQuestions,
  ReachChannel,
  TaskDraft,
  DraftSaved,
  SuggestedTask,
  WaitingRow,
} from "@/lib/types";
import { OPEN_SECTIONS, SECTION_KEYS, SECTION_TAGS, TASK_SECTIONS } from "@/lib/types";

export class RpcError extends Error {
  status: number;
  /** The client a name belongs to already, so the screen can offer it. */
  client?: { id: string; client_name: string };
  constructor(message: string, status = 400, client?: { id: string; client_name: string }) {
    super(message);
    this.status = status;
    this.client = client;
  }
}

export interface Ctx {
  profile: Profile | null;
  /** The session the call came with, for the one change the sign-in service makes in the person's own name. */
  token?: string;
}

type Handler = (ctx: Ctx, args: any) => Promise<unknown>;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

type DbAnswer<T> = { data: T | null; error: { message: string } | null };

/** What a failed read becomes. What the database said goes to the log. */
function unread(error: unknown): RpcError {
  logDetail("read failed", error);
  return new RpcError("That did not load. Try again.", 500);
}

function unsaved(error: unknown): RpcError {
  logDetail("write failed", error);
  return new RpcError(NOT_SAVED, 500);
}

/** The rows of a read. */
function q<T>(res: DbAnswer<T>): T {
  if (res.error) throw unread(res.error);
  return res.data as T;
}

/** The rows of a write. */
function wrote<T>(res: DbAnswer<T>): T {
  if (res.error) {
    // Raised by the facts_guard trigger when a conversation was submitted while this change was on its way.
    if (res.error.message.includes("EVENT_LOCKED")) throw new RpcError(SUBMITTED, 409);
    logDetail("write failed", res.error);
    throw new RpcError(NOT_SAVED, 500);
  }
  return res.data as T;
}

const NOT_SAVED = "That was not saved. Try again.";
const DID_NOT_WORK = "That did not work. Try again.";
const SUBMITTED = "This was already submitted. Reopen it to make changes.";
const NOTE_GONE = "This note no longer exists.";
const NOTE_CHANGED = "Someone just changed this note. Check it again.";
const CONVERSATION_CHANGED = "Someone just changed this conversation. Reload the page.";
const JUST_CHANGED = "This just changed. Reload the page.";
const UPLOAD_FAILED = "The file did not upload. Try again.";
const LINK_OVER = "This link has expired or was turned off. Ask your assistant for a new one.";

function me(ctx: Ctx): Profile {
  if (!ctx.profile) throw new RpcError("Please sign in again.", 401);
  return ctx.profile;
}

function isStaff(p: Profile): boolean {
  return p.role === "va" || p.role === "admin";
}

function staff(ctx: Ctx): Profile {
  const p = me(ctx);
  if (!isStaff(p)) throw new RpcError("This action is only available to the VA team.", 403);
  return p;
}

function admin(ctx: Ctx): Profile {
  const p = me(ctx);
  if (p.role !== "admin") throw new RpcError("This action is only available to admins.", 403);
  return p;
}

function str(v: unknown, label: string, max = 500): string {
  if (typeof v !== "string" || !v.trim()) throw new RpcError(`${label} is required.`);
  return v.trim().slice(0, max);
}

/** Rejects text over the limit instead of silently cutting the end off. */
function longText(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new RpcError(`${label} is required.`);
  if (v.trim().length > max) throw new RpcError(`${label} is too long. Shorten it by ${v.trim().length - max} ${v.trim().length - max === 1 ? "character" : "characters"}.`);
  return v.trim();
}

/** The same for text that may be left out. */
function optLongText(v: unknown, label: string, max: number): string {
  return typeof v === "string" && v.trim() ? longText(v, label, max) : "";
}

function optStr(v: unknown, max = 500): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

/** A record id from the client. Anything that is not a UUID is treated as not found instead of reaching the database. */
function uid(v: unknown, label: string, gone = `${label} not found.`): string {
  if (typeof v !== "string" || !UUID.test(v.trim())) throw new RpcError(gone, 404);
  return v.trim();
}

/** Passwords are used exactly as typed. Trimming would make the saved password differ from what the admin entered. */
function password(v: unknown, label: string): string {
  if (typeof v !== "string" || v.length < 8) throw new RpcError(`${label} must be at least 8 characters.`);
  if (v.length > 72) throw new RpcError(`${label} must be at most 72 characters.`);
  const problem = passwordProblem(v);
  if (problem) throw new RpcError(problem);
  return v;
}

/** A mobile number as it is kept, or null when none was entered. */
function mobileNumber(v: unknown): string | null {
  const raw = optStr(v, 30);
  const phone = raw ? normalizePhone(raw) : null;
  if (raw && !phone) throw new RpcError("Enter the mobile number with area code, for example 310 555 0123.");
  return phone;
}

function timezone(v: unknown): string {
  const tz = typeof v === "string" ? v.trim() : "";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    if (tz) return tz;
  } catch {
    /* fall through */
  }
  throw new RpcError("Choose a time zone from the list.");
}

/** Storage keys are issued by createUpload. Only that exact shape is accepted, so a key can never point outside its project. */
function ownKey(path: string, prefix: string): boolean {
  return path.startsWith(prefix) && /^[A-Za-z0-9._/-]+$/.test(path) && !path.includes("..") && !path.includes("//") && path.slice(prefix.length).indexOf("/") === -1;
}

/** Long enough to mean something. Chinese, Japanese and Korean say more per character. */
function enoughText(text: string): boolean {
  const t = text.trim();
  return t.length >= 20 || (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t) && t.length >= 6);
}

async function assertAgentAccess(p: Profile, agentId: string): Promise<void> {
  if (p.role === "agent") {
    if (p.id !== agentId) throw new RpcError("This is not on your list.", 403);
    return;
  }
  // Also for an admin, who opens the account again to work in it.
  if (await closedAccount(agentId).catch((err) => { throw unread(err); })) throw new RpcError(USER_CLOSED, 403);
  if (p.role === "admin") return;
  const rows = q(await db().from("assignments").select("agent_id").eq("va_id", p.id).eq("agent_id", agentId));
  if (!rows || (rows as any[]).length === 0) throw new RpcError(NOT_YOURS, 403);
}

async function loadProject(p: Profile, projectId: unknown): Promise<Project> {
  const id = uid(projectId, "Client");
  const row = q(await db().from("projects").select("*").eq("id", id).maybeSingle()) as Project | null;
  if (!row) throw new RpcError("Client not found.", 404);
  await assertAgentAccess(p, row.agent_id);
  return row;
}

/** The same for what only a client can have: a conversation, contacts, a watch, a link. The card for requests about no client is none. */
async function loadClient(p: Profile, projectId: unknown): Promise<Project> {
  const project = await loadProject(p, projectId);
  if (project.is_own) throw new RpcError("Choose a client.");
  return project;
}

/** Refuses a name another client of this User has, and says which one. renamed: the client that is to get it. */
async function nameFree(p: Profile, agentId: string, name: unknown, renamed?: string): Promise<void> {
  const same = await clientNamed(agentId, str(name, "Client name", 80), unread, renamed);
  if (!same) return;
  const who = p.role === "agent" ? null : firstName((await nameMap([agentId]))[agentId]);
  throw new RpcError(`${who ? `${who} already has` : "You already have"} a client named ${same.client_name}.`, 409, same);
}

const PAST_CLIENT = "This is a past client. Move the client back first.";

/** A past client is current again, by the button or because something was added. */
async function backFromPast(p: Profile, project: Project): Promise<void> {
  if (!project.archived_at) return;
  await fromPast(project, unsaved);
  await audit(p, "project.back", "project", project.id);
}

/** Where a request about no client goes. Staff say whose it is. */
async function noClientCard(p: Profile, agentId: unknown): Promise<Project> {
  const id = p.role === "agent" ? p.id : str(agentId, "User");
  await assertAgentAccess(p, id);
  return ownCard(id, p.id, unread);
}

async function loadEvent(p: Profile, eventId: unknown): Promise<EventRow & { raw_text: string | null; stt_id: string | null; source_path: string | null }> {
  const gone = "This conversation no longer exists.";
  const id = uid(eventId, "Conversation", gone);
  const row = q(await db().from("events").select("*").eq("id", id).maybeSingle()) as any;
  if (!row) throw new RpcError(gone, 404);
  await assertAgentAccess(p, row.agent_id);
  return row;
}

async function loadTask(p: Profile, taskId: unknown): Promise<Task> {
  const gone = `This ${p.role === "agent" ? "request" : "ticket"} no longer exists.`;
  const id = uid(taskId, "Ticket", gone);
  const row = q(await db().from("tasks").select("*").eq("id", id).maybeSingle()) as Task | null;
  if (!row) throw new RpcError(gone, 404);
  await assertAgentAccess(p, row.agent_id);
  return row;
}

/** A note as the console reads it, with who decided it. */
function withDecider(f: any, names: Record<string, string>, userId: string): Fact {
  return { ...f, confidence: f.confidence === null ? null : Number(f.confidence), verified_by_name: f.verified_by ? names[f.verified_by] ?? null : null, confirmed_by_user: !!f.verified_by && f.verified_by === userId };
}

async function audit(p: Profile | null, action: string, type: string, id: string, detail?: unknown) {
  await db().from("audit_log").insert({ actor_id: p?.id ?? null, action, object_type: type, object_id: id, detail: detail ?? null });
}

async function nameMap(ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean))) as string[];
  if (unique.length === 0) return {};
  const rows = await everyOf<{ id: string; name: string }>(unique, (part) => db().from("profiles").select("id,name").in("id", part).order("id"), unread);
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

/** The assistant of a User, with the whole name. What somebody did carries the name of the one who did it. */
async function herAssistant(agentId: string): Promise<{ id: string; name: string | null } | null> {
  const [id] = vasInOrder(q(await db().from("assignments").select("va_id,created_at").eq("agent_id", agentId)) as Assignment[]);
  return id ? { id, name: (await nameMap([id]))[id] ?? null } : null;
}

/** The assistant of a User as her home names them, and the first name of one who is news to her. */
async function assistantOnHome(user: Profile) {
  const hers = await herAssistant(user.id);
  return { id: hers?.id ?? null, name: hers?.name ?? null, given: hers && (await newAssistant(user, hers.id, unread)) ? firstName(hers.name) : null };
}

/** Tells the User that she has another assistant than before. The first one she gets is no news, and neither is none. */
async function tellAssistant(agentId: string, before: string | null): Promise<void> {
  try {
    const now = (await herAssistant(agentId))?.id;
    if (!now || now === before) return;
    // The one before may have been taken away first.
    const former = before ?? (q(await db().from("audit_log").select("object_id").eq("action", "assignment.remove").eq("detail->>agent_id", agentId).order("at", { ascending: false }).limit(1)) as { object_id: string }[])[0]?.object_id;
    if (former && former !== now) await noteAssistant(agentId, now, former).catch((error) => logDetail("new assistant", error));
    if (former && former !== now) await notify({ agent_id: agentId, kind: "assistant", by: now, former });
  } catch {
    /* Why is in the log. The change itself is done. */
  }
}

/** Before this VA serves this User no more: nobody could reach the timer afterwards, so it stops first. */
async function stopTimers(p: Profile, va_id: string, agent_id: string): Promise<void> {
  for (const t of (await runningOf(va_id, agent_id, unread)) as Task[]) {
    const patch = pauseTimerPatch(t);
    const stopped = wrote(await db().from("tasks").update(patch).eq("id", t.id).eq("timer_started_at", t.timer_started_at as string).select("id")) as { id: string }[];
    if (stopped.length) await logTime(p, t, patch.logged_ms);
  }
}

/** The first name of the assistant who serves this user, or the given words when there is none. */
async function assistantOf(row: { agent_id?: string; project_id: string }, otherwise: string): Promise<string> {
  const agentId = row.agent_id ?? (q(await db().from("projects").select("agent_id").eq("id", row.project_id).maybeSingle()) as { agent_id: string } | null)?.agent_id;
  if (!agentId) return otherwise;
  return (await herAssistant(agentId))?.name?.trim().split(" ")[0] || otherwise;
}

/** The screens look for the word delivered, cancelled or dismissed in this sentence. */
function alreadyClosed(p: Profile, task: Task): string {
  return `This ${p.role === "agent" ? "request" : "ticket"} was already ${task.status}.`;
}

function accountNotCreated(error: unknown): RpcError {
  logDetail("account not created", error);
  return new RpcError("The account was not created. Check the email and try again.");
}

const EMAIL_SHAPE = /^\S+@\S+\.\S+$/;

/** The stored checks with the ticks a screen sent. Whoever changes a tick is remembered, and nobody else is. */
export function tickChecks(before: EventChecks | null, sent: unknown, personId: string): EventChecks {
  const next: EventChecks = { ...(before ?? {}) };
  const by = { ...(before?.by ?? {}) };
  const given = (sent && typeof sent === "object" ? sent : {}) as Record<string, unknown>;
  for (const key of CHECK_KEYS) {
    const on = given[key];
    if (typeof on !== "boolean" || on === !!next[key]) continue;
    next[key] = on;
    if (on) by[key] = personId;
    else delete by[key];
  }
  if (Object.keys(by).length) next.by = by;
  else delete next.by;
  return next;
}

function pauseTimerPatch(task: Task): Record<string, unknown> {
  if (!task.timer_started_at) return {};
  const add = Math.max(0, Date.now() - new Date(task.timer_started_at).getTime());
  return { logged_ms: Number(task.logged_ms) + Math.min(add, RUN_KEPT_MS), timer_started_at: null };
}

/** Keeps when minutes were logged on a ticket, which itself has only their sum. */
async function logTime(p: Profile, task: Pick<Task, "id" | "logged_ms">, now: unknown): Promise<void> {
  const ms = now === undefined ? 0 : Number(now) - Number(task.logged_ms);
  if (ms) await audit(p, LOGGED, "task", task.id, { ms });
}

/** A User's own wording for a note, while it still stands. due is there only when the User changed the day. */
interface Correction extends Changed {
  /** The note as it stood before the User first corrected it. */
  was?: { statement: string; follow_up_date?: string | null };
  /** What the note said before each correction that led to this one, apart from what it says now. */
  earlier: string[];
  by: string;
  at: string;
}

/** The corrections of these notes by their User that still stand, by note. Read from the audit log, which outlives a VA's decision. */
async function userCorrections(factIds: string[]): Promise<Map<string, Correction>> {
  const found = new Map<string, Correction>();
  const actions = ["fact.correct", "fact.correct_undo", "fact.answer", "fact.answer_undo", "fact.settle"];
  const read = await everyOf<{ object_id: string; actor_id: string; action: string; detail: any; at: string }>(factIds, (part) => db().from("audit_log").select("object_id,actor_id,action,detail,at").in("action", actions).in("object_id", part).order("at", { ascending: false }).order("id", { ascending: false }), unread);
  // Her answer in her own words that the VA put into the note is a correction by her, from the moment it was saved.
  const rows = read.flatMap((r, at) => {
    if (r.action !== "fact.settle") return [r];
    if (r.detail?.verdict === "declined" || r.detail?.statement === r.detail?.before_statement) return [];
    const said = read.find((x, n) => n > at && x.object_id === r.object_id && x.action === "fact.answer");
    return said ? [{ ...r, actor_id: said.actor_id, detail: { ...r.detail, standing: said.detail?.standing ?? null } }] : [];
  });
  const fixes = (r: (typeof rows)[number]) => r.action === "fact.correct" || r.action === "fact.settle" || (r.action === "fact.answer" && r.detail?.answer === "fix");
  const seen = new Set<string>();
  for (const [at, r] of rows.entries()) {
    if (seen.has(r.object_id)) continue;
    seen.add(r.object_id);
    // Taking back a second correction leaves the first one standing.
    const d = fixes(r) ? r.detail : r.detail?.standing;
    if (typeof d?.statement !== "string") continue;
    // The first of the corrections that stand on each other is the one with nothing standing before it.
    const hers = rows.filter((x, n) => n >= at && x.object_id === r.object_id && fixes(x));
    const start = hers.findIndex((x) => !x.detail?.standing);
    const first = hers[start]?.detail;
    const earlier = Array.from(new Set(hers.slice(0, start + 1).map((x) => x.detail?.before_statement).filter((x) => typeof x === "string" && x !== d.statement))) as string[];
    const was = typeof first?.before_statement === "string" ? { statement: first.before_statement as string, ...("before_follow_up_date" in first ? { follow_up_date: first.before_follow_up_date as string | null } : {}) } : undefined;
    found.set(r.object_id, { ...kept(d), ...(was ? { was } : {}), earlier, by: r.actor_id, at: r.at });
  }
  return found;
}

/** Every change of the words of these notes, by the User or by a VA, oldest first. */
async function stepsOf(factIds: string[]): Promise<Map<string, WordStep[]>> {
  const rows = await logOf(WORDS, factIds);
  return new Map(Array.from(new Set(rows.map((r) => r.object_id))).map((id) => [id, wordSteps(rows.filter((r) => r.object_id === id))]));
}

/** What the promise behind a ticket said when the ticket was opened, where a VA has given it another figure or day since. */
const editedSince = (task: { created_at: string }, note: { statement: string } | undefined, steps: WordStep[] | undefined): WordStep | null => {
  const later = stepsIn(steps, Date.parse(task.created_at));
  return note && later.length && !later.at(-1)!.byUser && !sameFigures(later[0].from, note.statement) ? { ...later[0], at: later.at(-1)!.at } : null;
};

/**
 * A newer word that waits for the User's answer, or for the VA after it, is told on the tickets like one nobody has checked,
 * as the client's page no longer has the older one among what stands. What the User put right goes with it in the User's words.
 * by: the User of a note. That it is not true is told as what the User said, and claims nothing in its place.
 */
async function withWaiting(known: Map<string, Omit<ChangeNote, "checked"> & { project_id: string; waits?: true }>, steps: Map<string, WordStep[]>, by: (projectId: string) => string): Promise<void> {
  const asked = [...known.values()].filter((n) => n.verdict === "insufficient" && n.section !== "questions");
  const on = await readOnNotes(asked.map((n) => n.id), unread);
  for (const n of asked) {
    const { answer, settled } = on.get(n.id) ?? {};
    if (n.resolved_at && (!answer || settled)) continue;
    if (answer?.not_right && answer.not_right !== "words") {
      known.set(n.id, { ...n, denied: { at: answer.at, by: by(n.project_id) }, waits: true });
      continue;
    }
    const statement = answer?.not_right ? answer.text : n.statement;
    if (answer?.not_right) steps.set(n.id, [...(steps.get(n.id) ?? []), { at: answer.at, from: n.statement, to: statement, byUser: true }]);
    known.set(n.id, { ...n, statement, verdict: "pending", resolved_at: null, waits: true });
  }
}

/**
 * What changed for the client of each ticket while it was open, by ticket, from the conversations that have been read.
 * The lists count what the ticket shows, so both come from here. Only notes that replaced another one or that the User
 * corrected can be a change, and only those are read, with the new ones that can give another day to a thing the work names.
 * With changedAfter or changedAfterForUser: what changed since each was delivered. One a VA has put to the lead counts as not checked: without it
 * the older note would read as the one that stands.
 */
async function changesOn(tasks: ChangeTask[], since: typeof changedSince = changedSince): Promise<Map<string, ChangedSince[]>> {
  if (tasks.length === 0) return new Map();
  const [projectIds, agentIds] = [Array.from(new Set(tasks.map((t) => t.project_id))), Array.from(new Set(tasks.map((t) => t.agent_id)))];
  type Row = Omit<ChangeNote, "checked"> & { project_id: string; event_id: string; waits?: true };
  // Only work that names the day of a thing such as the photos can be told that a new note gives it another one. Finished work can name it in its text alone.
  const delivered = since === changedAfter || since === changedAfterForUser;
  const dated = !delivered ? tasks.filter((t) => mayMove(`${t.title}\n${t.description}`)) : tasks;
  const read = () => db().from("facts").select("id,project_id,event_id,section,tag,subject,statement,verdict,change_type,changed_from,supersedes_id,resolved_at,created_at");
  const [names, clients, corrected, replacing, byVa, anew, opened] = await Promise.all([
    nameMap(agentIds),
    inParts(projectIds, 100, async (ids) => q(await db().from("projects").select("id,client_name").in("id", ids)) as { id: string; client_name: string }[]),
    // A note is corrected by its User only.
    everyOf<{ object_id: string }>(agentIds, (ids) => db().from("audit_log").select("object_id").in("actor_id", ids).in("action", ["fact.correct", "fact.answer", "fact.not_true"]).order("id"), unread),
    everyOf<Row>(projectIds, (ids) => read().in("project_id", ids).not("supersedes_id", "is", null).order("id"), unread),
    everyOf<{ object_id: string }>(projectIds, (ids) => db().from("audit_log").select("object_id").eq("action", "fact.words").in("detail->>project_id", ids).order("id"), unread),
    dated.length ? everyOf<Row>(Array.from(new Set(dated.map((t) => t.project_id))), (ids) => read().in("project_id", ids).is("supersedes_id", null).in("verdict", ["approved", "edited"]).is("resolved_at", null).gt("created_at", dated.map((t) => (delivered && t.delivered_at) || t.created_at).sort()[0]).order("id"), unread) : [],
    openedOn(dated),
  ]);
  const fixed = Array.from(new Set([...corrected, ...byVa].map((r) => r.object_id)));
  const known = new Map([...replacing, ...anew.filter((n) => mayMove(n.statement))].map((n) => [n.id, n]));
  const missing = Array.from(new Set([...fixed, ...[...known.values()].flatMap((n) => n.supersedes_id ?? [])])).filter((id) => !known.has(id));
  for (const n of await inParts(missing, 100, async (ids) => q(await read().in("id", ids)) as unknown as Row[])) known.set(n.id, n);
  const eventIds = Array.from(new Set([...known.values()].map((n) => n.event_id)));
  const changedByVa = new Set(byVa.map((r) => r.object_id));
  const [steps, events, sent] = await Promise.all([
    stepsOf(fixed.filter((id) => known.has(id))),
    inParts(eventIds, 100, async (ids) => q(await db().from("events").select("id,status,title,occurred_at,submitted_at").in("id", ids).in("status", ["submitted", "ready", "in_review", "escalated"])) as { id: string; status: string; title: string; occurred_at: string | null; submitted_at: string | null }[]),
    logOf(["event.submit"], Array.from(new Set([...known.values()].flatMap((n) => (changedByVa.has(n.id) ? [n.event_id] : []))))),
  ]);
  // What a VA wrote before the conversation was submitted for the first time is part of its first check.
  for (const [id, list] of steps) {
    const event = events.find((e) => e.id === known.get(id)?.event_id);
    const first = event && (sent.find((r) => r.object_id === event.id)?.at ?? event.submitted_at);
    if (event) steps.set(id, list.map((s) => (!s.byUser && !s.since && s.to !== null && (!first || Date.parse(s.undone ?? s.at) <= Date.parse(first)) ? { ...s, early: true as const } : s)));
  }
  const userOf = new Map(tasks.map((t) => [t.project_id, firstName(names[t.agent_id]) ?? "The User"]));
  await withWaiting(known, steps, (projectId) => userOf.get(projectId) ?? "The User");
  const status = new Map(events.map((e) => [e.id, e.status]));
  const titles = new Map(events.map((e) => [e.id, e.title]));
  const days = new Map(events.map((e) => [e.id, e.occurred_at?.slice(0, 10)]));
  const client = new Map(clients.map((c) => [c.id, c.client_name]));
  const notes = new Map<string, ChangeNote[]>();
  for (const n of [...known.values()].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at) || x.id.localeCompare(y.id))) {
    if (status.has(n.event_id)) notes.set(n.project_id, [...(notes.get(n.project_id) ?? []), { ...n, event_title: titles.get(n.event_id), event_day: days.get(n.event_id), checked: !n.waits && status.get(n.event_id) === "submitted" }]);
  }
  const looked = tasks.filter((t) => notes.has(t.project_id));
  const [texts, places] = await Promise.all([textsOf(looked), placesOf(looked)]);
  // A delivered text whose draft is another one by now, or that never had one, is read from the file, once something changed since.
  // It counts as the text only where every day and amount in it is surely read, and never a table. Otherwise the work is told of as one nobody can read.
  const words = !delivered ? new Map<string, { body: string; table: boolean }>() : await wordsOfFiles(looked.filter((t) => t.delivered_at && !texts.has(t.id) && anyAfter({ ...t, ...opened.get(t.id) }, notes.get(t.project_id) ?? [], steps)));
  for (const [id, { body, table }] of words) if (!table && surelyRead(body)) texts.set(id, body);
  const found = new Map(tasks.map((t) => [t.id, since({ ...t, ...opened.get(t.id), text: texts.get(t.id) ?? null, file_words: words.get(t.id)?.body }, notes.get(t.project_id) ?? [], steps, [client.get(t.project_id) ?? "", names[t.agent_id] ?? ""], places(t))]));
  // What a note that is no longer true took away counts only where no other note still says it.
  const gone = Array.from(new Set(tasks.filter((t) => found.get(t.id)?.some((c) => c.away)).map((t) => t.project_id)));
  if (gone.length === 0) return found;
  const standing = await everyOf<{ project_id: string; section: string; statement: string }>(gone, (ids) => db().from("facts").select("project_id,section,statement").in("project_id", ids).in("verdict", ["approved", "edited", "pending"]).is("resolved_at", null).order("id"), unread);
  return new Map(tasks.map((t) => [t.id, (found.get(t.id) ?? []).map((c) => (c.away ? { ...c, away: c.away.filter((a) => !stillStands(a, standing.filter((n) => n.project_id === t.project_id))) } : c))]));
}

/** Written when delivered work is sent back for changes. detail.changed: whether its row in Files said then that something changed. */
const SENT_BACK = "task.sent_back";

/**
 * When the work came that this ticket is sent back for: it is delivered, or the press that sent it back broke off halfway or
 * is still running, because its last step, the record above, is missing. Then the same press can finish it. Null in every
 * other case, also when it is not known.
 */
async function cameForChanges(task: Task): Promise<string | null> {
  if (task.status !== "delivered" && (task.status !== "in_progress" || task.agent_feedback !== "revision_requested")) return null;
  const last = (await logOf([SENT_BACK, "task.deliver"], [task.id])).at(-1);
  return last?.action === "task.deliver" ? last.at : null;
}

/** The work that was sent back while its row said that something changed. Its file stays with the User as it was until the new version comes, and so does the mark. */
async function markedBack(tasks: ChangeTask[]): Promise<Set<string>> {
  const back = tasks.filter((t) => t.status !== "delivered" && t.agent_feedback === "revision_requested").map((t) => t.id);
  const acts = await logOf([SENT_BACK], back);
  return new Set(back.filter((id) => acts.findLast((a) => a.object_id === id)?.detail?.changed === true));
}

/** The places without a street word, "41 Quail Ridge", that stand in the checked notes, on the card and in the other requests of the client of a ticket that names something like it. See placesIn. */
async function placesOf(tasks: ChangeTask[]): Promise<(task: ChangeTask) => string[]> {
  const ids = Array.from(new Set(tasks.filter((t) => maybePlace(`${t.title}. ${t.description}`)).map((t) => t.project_id)));
  if (!ids.length) return () => [];
  const [notes, cards, others] = await Promise.all([
    everyOf<{ project_id: string; statement: string; subject: string | null }>(ids, (part) => db().from("facts").select("project_id,statement,subject,events!inner(status)").eq("events.status", "submitted").in("project_id", part).in("verdict", ["approved", "edited"]).order("id"), unread),
    inParts(ids, 100, async (part) => q(await db().from("projects").select("id,client_name,area").in("id", part)) as { id: string; client_name: string; area: string | null }[]),
    everyOf<{ id: string; project_id: string; title: string; description: string }>(ids, (part) => db().from("tasks").select("id,project_id,title,description").in("project_id", part).order("id"), unread),
  ]);
  const said = new Map(ids.map((id) => [id, placesIn([...notes.filter((n) => n.project_id === id).flatMap((n) => [n.statement, n.subject ?? ""]), ...cards.filter((c) => c.id === id).flatMap((c) => [c.client_name, c.area ?? ""])], true)]));
  const asked = others.map((t) => ({ ...t, places: placesIn([t.title, t.description], false) }));
  return (task) => [...(said.get(task.project_id) ?? []), ...asked.filter((t) => t.project_id === task.project_id && t.id !== task.id).flatMap((t) => t.places)];
}

/** What the promise behind each of these tickets says now, and the day of the conversation it was opened from, or its own day without one. */
async function openedOn(tasks: ChangeTask[]): Promise<Map<string, Pick<ChangeTask, "promise" | "said_on">>> {
  if (tasks.length === 0) return new Map();
  const rows = await inParts(tasks.map((t) => t.id), 100, async (ids) => q(await db().from("tasks").select("id,created_at,origin_event_id,origin_fact_id").in("id", ids)) as { id: string; created_at: string; origin_event_id: string | null; origin_fact_id: string | null }[]);
  const idsOf = (key: "origin_event_id" | "origin_fact_id") => Array.from(new Set(rows.flatMap((r) => r[key] ?? [])));
  const [events, notes] = await Promise.all([
    inParts(idsOf("origin_event_id"), 100, async (ids) => q(await db().from("events").select("id,occurred_at").in("id", ids)) as { id: string; occurred_at: string | null }[]),
    inParts(idsOf("origin_fact_id"), 100, async (ids) => q(await db().from("facts").select("id,statement").in("id", ids)) as { id: string; statement: string }[]),
  ]);
  return new Map(rows.map((r) => [r.id, { promise: notes.find((n) => n.id === r.origin_fact_id)?.statement ?? null, said_on: (events.find((e) => e.id === r.origin_event_id)?.occurred_at ?? r.created_at).slice(0, 10) }]));
}

/** What each of these tickets says at the VA's or was delivered with: the draft while it is open, and the text of the latest delivery. Not one whose work is a file or a link. */
async function textsOf(tasks: ChangeTask[]): Promise<Map<string, string>> {
  const done = tasks.filter((t) => t.status === "delivered").map((t) => t.id);
  const [drafts, files, acts] = await Promise.all([
    // Without the table there are no drafts.
    inParts(tasks.map((t) => t.id), 100, async (ids) => ((await db().from("task_drafts").select("task_id,body").in("task_id", ids)).data ?? []) as { task_id: string; body: string | null }[]),
    inParts(done, 100, async (ids) => q(await db().from("files").select("task_id,path,created_at").in("task_id", ids).eq("kind", "deliverable")) as { task_id: string; path: string | null; created_at: string }[]),
    logOf(["task.deliver"], done),
  ]);
  const latest = ofLatest(files, acts);
  return new Map(drafts.flatMap(({ task_id, body }) => {
    const sent = latest.filter((f) => f.task_id === task_id);
    // Sent as it stands in the draft. Then the words are known without the file.
    const known = !done.includes(task_id) || (sent.length > 0 && !!body && sent.every((f) => DRAFT_FILE.exec(f.path ?? "")?.[1] === printOf(body)));
    return body?.trim() && known ? [[task_id, body] as const] : [];
  }));
}

/** What the plain text files that were delivered say, by their place in storage. A file there is never written over. */
const wordsAt = new Map<string, string>();
/** What each of these works says, where its latest delivery is nothing but plain text files, and whether one of them is a table. In doubt, or when storage does not answer soon, it is left out: then nobody knows the words. */
async function wordsOfFiles(tasks: ChangeTask[]): Promise<Map<string, { body: string; table: boolean }>> {
  const done = tasks.filter((t) => t.status === "delivered").map((t) => t.id);
  if (!done.length) return new Map();
  const [files, acts] = await Promise.all([
    inParts(done, 100, async (ids) => q(await db().from("files").select("task_id,path,size,created_at").in("task_id", ids).eq("kind", "deliverable")) as { task_id: string; path: string | null; size: number | null; created_at: string }[]),
    logOf(["task.deliver"], done),
  ]);
  const latest = ofLatest(files, acts);
  const read = async (path: string): Promise<string | null> => {
    const known = wordsAt.get(path);
    if (known !== undefined) return known;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), 4000); });
    const got = db().storage.from(BUCKET).download(path).then(async (res) => (res.error || !res.data ? null : textOf(Buffer.from(await res.data.arrayBuffer())))).catch(() => null);
    const body = await Promise.race([got, late]);
    clearTimeout(timer);
    if (body === null) return null;
    if (wordsAt.size >= 300) wordsAt.clear();
    wordsAt.set(path, body);
    return body;
  };
  const said = await Promise.all(done.map(async (id): Promise<[string, { body: string; table: boolean }][]> => {
    const sent = latest.filter((f) => f.task_id === id);
    if (!sent.length || !sent.every((f) => f.path && /\.(?:txt|csv|md)$/i.test(f.path) && f.size !== null && f.size <= FILE_WORDS)) return [];
    const bodies = await Promise.all(sent.map((f) => read(f.path as string)));
    const body = bodies.join("\n");
    return bodies.every((b) => b?.trim()) && readable(body) ? [[id, { body, table: sent.some((f) => /\.csv$/i.test(f.path as string)) }]] : [];
  }));
  return new Map(said.flat());
}

/** When something changed for each ticket: what changesOn lists, and what the User corrected on the ticket's own promise. */
async function changeTimes(tasks: (ChangeTask & { origin_fact_id?: string | null })[]): Promise<Map<string, { at: string }[]>> {
  const ids = tasks.flatMap((t) => t.origin_fact_id ?? []);
  const [changes, own, steps, notes] = await Promise.all([changesOn(tasks), userCorrections(ids), stepsOf(ids), inParts(ids, 100, async (part) => q(await db().from("facts").select("id,statement").in("id", part)) as { id: string; statement: string }[])]);
  return new Map(tasks.map((t) => {
    const fix = own.get(t.origin_fact_id ?? "");
    const edit = editedSince(t, notes.find((n) => n.id === t.origin_fact_id), steps.get(t.origin_fact_id ?? ""));
    // One from before the ticket was opened is in its words.
    return [t.id, [...(changes.get(t.id) ?? []), ...(fix && Date.parse(fix.at) > Date.parse(t.created_at) ? [fix] : []), ...(edit ? [edit] : [])]];
  }));
}

/** The tickets of a VA's list with what is new on each since a VA opened it, and an old amount or day in a title struck. */
async function withMarks(p: Profile, tasks: Task[]): Promise<Task[]> {
  const open = tasks.filter((t) => OPEN_WORK.includes(t.status));
  const [marks, struck] = await Promise.all([changeTimes(open).then((changes) => marksOn(open, changes, p, unread)), struckTitles(tasks, false)]);
  return tasks.map((t) => ({ ...t, mark: marks.get(t.id) ?? null, ...(struck.has(t.id) ? { title_parts: struck.get(t.id) } : {}) }));
}

/** The notes with what each of them said before its User corrected it, while the User's own wording is what it says now. */
async function withCorrectedFrom<T extends Fact>(facts: T[]): Promise<T[]> {
  const corrections = await userCorrections(facts.map((f) => f.id));
  const rewritten = corrections.size ? await summaryEdits(Array.from(new Set(facts.filter((f) => corrections.has(f.id)).map((f) => f.event_id)))) : new Map<string, string>();
  return facts.map((f) => {
    const c = corrections.get(f.id);
    if (!c?.was || c.statement !== f.statement) return f;
    const edited = rewritten.get(f.event_id);
    return {
      ...f,
      corrected_from: c.was.statement,
      corrected_at: c.at,
      ...("follow_up_date" in c.was ? { corrected_from_day: c.was.follow_up_date } : {}),
      ...(edited && Date.parse(edited) > Date.parse(c.at) ? { summary_newer: true } : {}),
    };
  });
}

/** The notes with the day each of them came with, where it has another one now. A day the note never had is not told. */
async function withDayWas<T extends Fact>(facts: T[]): Promise<T[]> {
  const { arrived } = actsIn(await logOf(BY_HAND, facts.map((f) => f.id)), {});
  return facts.map((f) => ({ ...f, day_was: (f.follow_up_date !== arrived.get(f.id) && arrived.get(f.id)) || null }));
}

/** When the assistant last rewrote the summary of each of these conversations by hand. Conversations nobody rewrote are left out. */
async function summaryEdits(eventIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const rows = await inParts(eventIds, 100, async (part) => q(await db().from("audit_log").select("object_id,at").eq("action", "event.summary").in("object_id", part).order("at", { ascending: false }).limit(1000)) as { object_id: string; at: string }[]);
  for (const r of rows) if (!found.has(r.object_id)) found.set(r.object_id, r.at);
  return found;
}

/**
 * The day a note goes back to when a VA takes a decision back. A day saved by itself, with "Set the day", is no part of
 * the decision and stays. Otherwise it is the day the User set, when they set one, and else the day the note arrived with.
 */
async function dayBefore(fact: { id: string; follow_up_date: string | null }): Promise<string | null> {
  const rows = await logOf(BY_HAND, [fact.id]);
  const { acts, arrived } = actsIn([...rows, { object_id: fact.id, actor_id: null, action: "fact.day", detail: { undo: true }, at: new Date().toISOString() }], {});
  const last = acts.findLast((a) => a.day !== undefined);
  return last ? (last.day ?? null) : arrived.has(fact.id) ? (arrived.get(fact.id) ?? null) : (fact.follow_up_date ?? null);
}

/**
 * Saves a User's answer, or takes it back, on a submitted conversation. Its notes are locked, and a database without
 * migration 20261224000000 refuses the day there. Then the rest is saved without it. Null when somebody else was first.
 */
async function saveAnswer(fact: { id: string; verdict: string }, patch: Record<string, unknown>, withDay: Record<string, unknown> | null): Promise<{ follow_up_date: string | null; dayKept: boolean } | null> {
  const save = (values: Record<string, unknown>) => {
    const write = db().from("facts").update(values).eq("id", fact.id).eq("verdict", fact.verdict);
    return (fact.verdict === "insufficient" ? write.is("resolved_at", null) : write).select("id,follow_up_date");
  };
  const all = withDay ? await save({ ...patch, ...withDay }) : null;
  const refused = !!all?.error?.message.includes("EVENT_LOCKED");
  const rows = wrote(all && !refused ? all : await save(patch)) as { follow_up_date: string | null }[];
  return rows.length ? { follow_up_date: rows[0].follow_up_date ?? null, dayKept: !refused } : null;
}

/**
 * Whether a VA may set the day of this note though its conversation was submitted: alone, on an open promise or request that
 * has none. A day that was set this way can be set again or taken back.
 */
async function lateDay(fact: Fact, args: any): Promise<boolean> {
  if (args.day_only !== true || fact.section !== "next_steps" || !isWork(fact.tag ?? null) || !["approved", "edited"].includes(fact.verdict) || fact.resolved_at || fact.follow_up_condition) return false;
  return (await dayHeld(fact)) === null || !!(await logOf(["fact.day"], [fact.id])).at(-1)?.detail?.late;
}

/** The promises whose day was set that way, marked for the VA's client page. */
async function withLateDays(facts: Fact[]): Promise<Fact[]> {
  const dated = facts.filter((f) => f.section === "next_steps" && f.follow_up_date && !f.unverified);
  if (dated.length === 0) return facts;
  const last = new Map((await logOf(["fact.day"], dated.map((f) => f.id))).map((r) => [r.object_id, !!r.detail?.late]));
  return facts.map((f) => (last.get(f.id) && dated.includes(f) ? { ...f, late_day: true } : f));
}

/** The day a screen sent with a correction: a day, null for none, or undefined when it sent nothing. */
function sentDay(args: any): string | null | undefined {
  const sent = "follow_up_date" in args ? args.follow_up_date || null : undefined;
  if (sent && (typeof sent !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(sent) || dayOf(sent) === null || sent < "2000-01-01" || sent > "2099-12-31")) throw new RpcError("Choose a day.");
  return sent;
}

type TicketText = { title: string; description: string };
/** A move of a ticket from one note of its promise to another, with its words on either side. va: a VA wrote them. */
interface Move {
  from: string;
  to: string;
  before: TicketText & { va?: boolean };
  after: TicketText & { va?: boolean };
}
/** A ticket with the notes it has hung on: its promise, made anew from one conversation to the next. */
interface Held {
  task: Task;
  /** The note it was opened from. */
  first: string | null;
  notes: Set<string>;
  /** Oldest first. */
  moves: Move[];
  /** Older notes of the promise that were only read after the ticket was there. It goes to one when nothing newer stands. */
  older: Set<string>;
}

/** On a ticket: this older note of its promise was read after the newer one that opened it. */
const READ_LATE = "task.older";

/** The rows of these kinds in the audit log about these notes or tickets, oldest first. */
const logOf = (actions: string[], ids: string[]): Promise<LogRow[]> => logRows(actions, ids, unread);

/** These tickets with the notes of their promises. The log knows them also after a conversation was deleted. */
async function heldBy(tasks: Task[]): Promise<Held[]> {
  const rows = await logOf(["task.follow", READ_LATE], tasks.map((t) => t.id));
  return tasks.map((task) => {
    const older = new Set(rows.flatMap((r) => (r.object_id === task.id && r.action === READ_LATE ? [r.detail.note as string] : [])));
    const moves = rows.filter((r) => r.object_id === task.id && r.detail?.from && r.detail?.to).map((r) => r.detail as Move);
    const notes = new Set([...moves.flatMap((m) => [m.from, m.to]).filter((id) => !older.has(id)), ...(task.origin_fact_id ? [task.origin_fact_id] : [])]);
    return { task, first: moves[0]?.from ?? task.origin_fact_id, notes, moves, older };
  });
}

/** The tickets of these promises, whichever note of the promise is asked about. One that was called off is not among them. */
async function ticketsOf(projectId: string, noteIds: string[]): Promise<Held[]> {
  if (noteIds.length === 0) return [];
  const tasks = (await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", projectId).in("status", [...OPEN_WORK, "suggested", "delivered"]).order("id").range(from, to))) as Task[];
  return (await heldBy(tasks)).filter((h) => noteIds.some((id) => h.notes.has(id)));
}

/** The day a promise has on every screen: the one of its ticket, an open one first, else the one of the note. */
async function dayHeld(fact: { id: string; project_id: string; verdict?: string; section: string; tag?: string | null; follow_up_date: string | null }): Promise<string | null> {
  const held = await ticketsOf(fact.project_id, [fact.id]);
  const tasks = held.map((h) => h.task);
  const days = await ticketDays(tasks);
  return withTicketDay([fact], tasks.map((t) => ({ ...t, promised: days.get(t.id)?.day ?? null })), held)[0].follow_up_date ?? null;
}

/** The same with what kind of day it is, as the screens show both. */
async function dayShown(fact: Pick<Fact, "id" | "project_id" | "verdict" | "section" | "tag" | "statement" | "follow_up_date">): Promise<Pick<Fact, "follow_up_date" | "day_kind" | "day_time">> {
  const [{ follow_up_date, day_kind, day_time }] = await withDays(fact.project_id, [fact as Fact]);
  return { follow_up_date, day_kind, day_time };
}

/** The same for many notes of one client. */
async function withDays(projectId: string, notes: Fact[]): Promise<Fact[]> {
  const held = await ticketsOf(projectId, notes.map((f) => f.id));
  const tasks = held.map((h) => h.task);
  const days = await ticketDays(tasks);
  const kinds = await dayKinds(tasks, days, unread);
  return withTicketDay(await withDayKind(notes), tasks.map((t) => ({ ...t, promised: days.get(t.id)?.day ?? null, ...kinds.get(t.id) })), held);
}

/**
 * Puts tickets where hangsOn says they belong: on their note, with its day and its first line, and back in the words
 * they had there unless a person has written others since. Every change of a promise ends here, and so does its Undo.
 * said: what the thread says when a ticket goes to another note. gone: notes whose conversation is about to be deleted.
 * since: a ticket that was delivered then and is open again gets no line about a day that was set before.
 */
async function settleTickets(held: Held[], { said, gone = [], since }: { said?: string; gone?: string[]; since?: string | null } = {}): Promise<void> {
  if (held.length === 0) return;
  const ids = Array.from(new Set(held.flatMap((h) => [...h.notes, ...h.older])));
  const tasks = held.map((h) => h.task);
  const facts = await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,event_id,section,tag,statement,suggested_task,verdict,follow_up_date,created_at").in("id", part)) as (TicketNote & { id: string; event_id: string; statement: string; suggested_task: SuggestedTask | null; created_at: string })[]);
  const events = await inParts(Array.from(new Set(facts.map((f) => f.event_id))), 100, async (part) => q(await db().from("events").select("id,title,occurred_at,created_at").in("id", part)) as { id: string; title: string; occurred_at: string; created_at: string }[]);
  // The tickets that are settled together are always those of one client, so of one User.
  const zone = held.some((h) => h.older.size) ? (q(await db().from("profiles").select("timezone").eq("id", tasks[0].agent_id).maybeSingle()) as { timezone: string } | null)?.timezone ?? "America/Los_Angeles" : "";
  const rows = await logOf(BY_HAND, [...ids, ...tasks.map((t) => t.id)]);
  const { acts, arrived } = actsIn(rows, await nameMap(rows.map((r) => r.actor_id)));
  const [writers, set] = [await writersOf(tasks), await daysSet(tasks.map((t) => t.id), unread)];
  const note = (id: string | null) => facts.find((f) => f.id === id);
  for (const { task: t, first, notes: known, moves, older } of held) {
    const of = (id: string) => events.find((e) => e.id === note(id)?.event_id);
    const chained = (from: string | null, some: Set<string>) => chainOf(from, some, facts, arrived, (id) => of(id)?.title ?? "", gone);
    let notes = new Set([...known].filter((id) => !older.has(id)));
    let chain = chained(first, notes);
    if (older.size) {
      // In the order they were said, and not in the one they were read. One whose task the VA took off is no work.
      const all = new Set([...notes, ...[...older].filter((id) => id === t.origin_fact_id || note(id)?.suggested_task)]);
      const order = (a: string, b: string) => {
        const [x, y] = [of(a), of(b)];
        return x && y ? Number(saidAfter(x, y, zone)) - Number(saidAfter(y, x, zone)) : Number(!!x) - Number(!!y);
      };
      const whole = chained(null, all).map((n) => (older.has(n.id) ? { ...n, at: of(n.id)?.occurred_at ?? n.at } : n)).sort((a, b) => order(a.id, b.id));
      if (older.has(whole.findLast((n) => !n.fallen)?.id ?? "")) [notes, chain] = [all, whole];
    }
    // A ticket that opened after a correction tells it only while the note still says what the User wrote.
    const told = (a: Act) => !a.changed || !t.created_at || a.at > t.created_at || a.changed.statement === note(a.note)?.statement;
    const now = hangsOn(chain, acts.filter((a) => (a.note ? notes.has(a.note) : a.ticket === t.id)).map((a) => (told(a) ? a : { ...a, changed: undefined })));
    if (since && now.line && DAY_LINE.test(now.line) && !acts.some((a) => a.day !== undefined && Date.parse(a.at) > Date.parse(since) && (a.note ? notes.has(a.note) : a.ticket === t.id))) now.line = correctionIn(t.description);
    const to = now.note ?? t.origin_fact_id;
    const moved = to !== t.origin_fact_id;
    const patch: Record<string, unknown> = moved ? { origin_fact_id: to } : {};
    // What was delivered keeps its text.
    const open = t.status !== "delivered";
    let words: Move["after"] = t;
    const own = note(to)?.suggested_task;
    const last = moves.at(-1);
    const same = (w: TicketText | undefined) => !!w && w.title === t.title && withoutCorrection(w.description) === withoutCorrection(t.description);
    if (open && moved && (writers.has(t.id) || same(last?.after))) words = moves.findLast((m) => m.from === to)?.before ?? moves.findLast((m) => m.to === to)?.after ?? (to && older.has(to) && own ? { title: own.title, description: own.description || (note(to)?.statement ?? "") } : t);
    const text = { title: words.title, description: open ? withCorrection(withoutCorrection(words.description), now.line) : t.description };
    if (!same(words)) await wroteTicket({ id: t.id, ...text }, words.va);
    if (text.title !== t.title || text.description !== t.description) Object.assign(patch, text);
    if (moved && !(last?.from === t.origin_fact_id && last?.to === to)) await audit(null, "task.follow", "task", t.id, { from: t.origin_fact_id, to, before: { title: t.title, description: t.description, va: writers.get(t.id) === "va" }, after: { ...text, va: words.va } });
    // A day that is not the one of the note is kept for the ticket itself.
    const on = to && gone.includes(to) ? null : note(to);
    if (ticketDay(on, set.get(t.id)).day !== now.day) await setNeededBy(null, t.id, promisedDay(on) === now.day ? { follows_note: true } : { needed_by: now.day });
    if (Object.keys(patch).length === 0) continue;
    const write = db().from("tasks").update(patch).eq("id", t.id);
    const done = wrote(await (moved && t.origin_fact_id ? write.eq("origin_fact_id", t.origin_fact_id) : write).select("id")) as { id: string }[];
    const standing = chain.find((n) => n.id === to);
    // To an older one that was read late, and back from it, the request does change.
    const says = (standing && (older.has(standing.id) || older.has(t.origin_fact_id ?? "")) ? afterLine(standing.title, standing.statement, now.day) : said) ?? (standing && standing !== chain[0] ? afterLine(standing.title, standing.statement, now.day) : null);
    if (done.length && moved && says && OPEN_WORK.includes(t.status)) await systemMessage(t.id, says);
  }
}

/** The same for the tickets of these notes. Answers the ones that are open or suggested, as they are now. */
async function settleNotes(projectId: string, noteIds: string[], how: { said?: string; gone?: string[] } = {}): Promise<Task[]> {
  await settleTickets(await ticketsOf(projectId, noteIds), how);
  return (await ticketsOf(projectId, noteIds)).map((h) => h.task).filter((t) => t.status !== "delivered");
}

/** Whether somebody set the day of this promise by hand after that time. Then taking an older change back leaves the day alone. */
async function dayIsNewer(fact: { id: string; project_id: string }, at: string): Promise<boolean> {
  const held = await ticketsOf(fact.project_id, [fact.id]);
  const rows = await logOf(BY_HAND, [fact.id, ...held.flatMap((h) => [h.task.id, ...h.notes])].filter((id, n, all) => all.indexOf(id) === n));
  return actsIn(rows, {}).acts.some((a) => a.day !== undefined && a.at > at);
}

/** Says something in the threads of these tickets. Answers how many the assistant already has. */
async function sayOn(tasks: Task[], said: string): Promise<number> {
  for (const t of tasks) await systemMessage(t.id, said);
  return tasks.filter((t) => t.status !== "suggested").length;
}

/** The work the product opened from these notes is withdrawn while nobody has started on it. For notes nothing of which stands. said: another line than that it was not promised. */
async function withdraw(who: string, notes: { id: string; tag: string | null }[], said?: string): Promise<{ dismissed: string[]; cancelled: string[] }> {
  if (notes.length === 0) return { dismissed: [], cancelled: [] };
  const ids = notes.map((f) => f.id);
  const d = await inParts(ids, 100, async (part) => wrote(await db().from("tasks").update({ status: "dismissed" }).in("origin_fact_id", part).eq("status", "suggested").select("id")) as { id: string }[]);
  const c = await inParts(ids, 100, async (part) => wrote(await db().from("tasks").update({ status: "cancelled" }).in("origin_fact_id", part).eq("status", "received").eq("requested_via", "auto").is("eta", null).select("id,origin_fact_id")) as { id: string; origin_fact_id: string }[]);
  for (const t of c) await systemMessage(t.id, said ?? `${who} cancelled this. It was not ${notes.find((f) => f.id === t.origin_fact_id)?.tag === "Request" ? "asked for" : "promised"}.`);
  // So that it can come back when one of these notes stands again. See bringBack.
  for (const t of [...d, ...c]) await audit(null, WITHDRAWN, "task", t.id);
  return { dismissed: d.map((x) => x.id), cancelled: c.map((x) => x.id) };
}

/** The open requests of a conversation that a VA deletes. The User sees them as cancelled, like one the VA cancelled by hand. */
async function cancelWith(p: Profile, event: { title: string; agent_id: string }, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  // Work that began a moment ago stays.
  const done = wrote(await db().from("tasks").update({ status: "cancelled" }).in("id", ids).eq("status", "received").is("eta", null).select("id")) as { id: string }[];
  for (const t of done) {
    await systemMessage(t.id, didWith(p, event.title, "deleted"));
    await audit(p, "task.cancel", "task", t.id);
    // It can still come back with an older note of its promise. See bringBack.
    await audit(null, WITHDRAWN, "task", t.id);
    await notify({ agent_id: event.agent_id, kind: "cancelled", by: p.id, task_id: t.id });
  }
}

const WITHDRAWN = "task.withdraw";

/** A note stands again: the work that was withdrawn when it fell is there again. What a person called off since stays so. */
async function bringBack(projectId: string, noteId: string, said: string): Promise<void> {
  if ((await ticketsOf(projectId, [noteId])).length) return;
  const closed = (await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", projectId).in("status", ["cancelled", "dismissed"]).order("id").range(from, to))) as Task[];
  const mine = (await heldBy(closed)).filter((h) => h.notes.has(noteId)).map((h) => h.task);
  const rows = await logOf([WITHDRAWN, CANCELLED, "task.dismiss"], mine.map((t) => t.id));
  for (const t of mine) {
    if (rows.findLast((r) => r.object_id === t.id)?.action !== WITHDRAWN) continue;
    const back = wrote(await db().from("tasks").update({ status: t.status === "cancelled" ? "received" : "suggested" }).eq("id", t.id).eq("status", t.status).select("id")) as { id: string }[];
    if (back.length && t.status === "cancelled") await systemMessage(t.id, said);
  }
}

/** What a thread says when a conversation is open again, and with it the ticket. */
// The doubts know it, see doubt.ts.
const openAgain = (p: Profile, title: string) => `${p.name.split(" ")[0]} is checking "${title}" again. This request is open again.`;

/** id: for a line that two presses may write. The second one is refused by the database. */
async function systemMessage(taskId: string, body: string, id?: string) {
  await db().from("task_messages").insert({ id, task_id: taskId, sender_role: "system", channel: "in_app", body });
}

const IMAGE = /\.(png|jpe?g|webp|gif|heic)$/i;

/** A second try can never help. A screenshot or a recording is read by a model, which may find words the next time. */
const triedInVain = (e: any): boolean => conversationProblem(e.error) === UNREADABLE || (e.error === NO_TEXT && !e.audio_path && !IMAGE.test(e.source_path ?? ""));

/** The User has to add another copy. A VA may still try a recording or a screenshot again, and the User is not told to wait for that. */
const needsCopy = (e: any): boolean => triedInVain(e) || [NO_SPEECH, NO_TEXT, FILE_MISSING].includes(conversationProblem(e.error) ?? "");

function stripEvent(e: any, forAgent = false, withUnverified = false): EventRow {
  const { raw_text: _r, stt_id: _s, source_path: _p, submitted_by: _b, created_by: _c, ...rest } = e;
  void _r; void _s; void _p; void _b; void _c;
  if (!forAgent) return { ...rest, error: conversationProblem(rest.error), ...(rest.status === "failed" && triedInVain(e) ? { no_retry: true } : {}) } as EventRow;
  // Internal review data stays on the VA side. The AI summary shows before verification only where the caller asks for it.
  const showSummary = rest.status === "submitted" || (withUnverified && (rest.status === "ready" || rest.status === "in_review"));
  return { ...rest, settles: [], summary: showSummary ? rest.summary : null, checks: {}, review_ms: 0, escalation_note: null, audio_path: null, speaker_map: {}, error: rest.status === "failed" ? conversationProblem(rest.error) : null } as EventRow;
}

/** Whether one conversation was said after another: on a later day of the User, or on the same day and added later. */
function saidAfter(one: { occurred_at: string; created_at: string }, other: { occurred_at: string; created_at: string }, zone: string): boolean {
  const [day, than] = [userDay(one.occurred_at, zone), userDay(other.occurred_at, zone)];
  return day === than ? Date.parse(one.created_at) > Date.parse(other.created_at) : day > than;
}

/** The sections whose earlier notes a newer conversation can change, and how many of those notes the VA is offered. */
const CHANGING: Section[] = ["needs", "budget", "properties", "decisions", "timeline"];
const MOST_CHANGED = 20;

/**
 * The client's earlier open questions, risks and next steps that are still current, plus any this
 * conversation already settles, so the VA can tick the ones it answers. After them the newest checked notes from
 * before this conversation in the sections it speaks of too, without those that a note of it replaces by itself.
 */
async function openItemsFor(event: any): Promise<OpenItem[]> {
  const settles: string[] = Array.isArray(event.settles) ? event.settles : [];
  // Earlier conversations count even before they are submitted, because the AI already read this one against them.
  const submitted = (await everyRow((from, to) => db().from("events").select("id,title,occurred_at,created_at").eq("project_id", event.project_id).in("status", ["submitted", "ready", "in_review"]).neq("id", event.id).order("id").range(from, to))) as { id: string; title: string; occurred_at: string; created_at: string }[];
  if (submitted.length === 0) return [];
  const titles = Object.fromEntries(submitted.map((e) => [e.id, e.title]));
  type Row = { id: string; section: Section; statement: string; event_id: string; resolved_at: string | null; created_at: string };
  const read = (part: string[]) => db().from("facts").select("id,section,statement,event_id,resolved_at,created_at").in("event_id", part);
  const open = await newestIn<Row>(submitted.map((e) => e.id), 120, (part) => read(part).in("section", ["questions", "risks", "next_steps"]).in("verdict", ["approved", "edited", "pending", "insufficient"]));
  const own = (await fetchNotes([event.id], "id,section,verdict,supersedes_id")) as { section: Section; verdict: string; supersedes_id: string | null }[];
  const before = submitted.filter((e) => Date.parse(e.occurred_at) <= Date.parse(event.occurred_at)).map((e) => e.id);
  const touched = CHANGING.filter((s) => own.some((n) => n.section === s));
  const replaced = new Set(await earlierNotes(own.filter((n) => n.verdict !== "declined")));
  const changing = before.length && touched.length ? await newestIn<Row>(before, MOST_CHANGED + replaced.size, (part) => read(part).in("section", touched).in("verdict", ["approved", "edited"]).is("resolved_at", null)) : [];
  // One that is ticked stays on the list, so what the VA sees ticked is what Submit closes. One the VA unticked stays too, to be ticked again.
  const stays = Array.from(new Set([...settles, ...(before.length ? await untickedOn(event.id) : [])]));
  const ticked = before.length && stays.length ? await newestIn<Row>(before, stays.length, (part) => read(part).in("section", CHANGING).in("verdict", ["approved", "edited"]).in("id", stays)) : [];
  const free = (r: Row) => !replaced.has(r.id);
  const rows = [...open, ...changing.filter((r) => free(r) && !stays.includes(r.id)).slice(0, MOST_CHANGED), ...ticked.filter(free)];
  // What a later conversation asks or promises is nothing earlier. Only one said or added after this one can be later.
  const zone = submitted.some((e) => Date.parse(e.occurred_at) > Date.parse(event.occurred_at) || Date.parse(e.created_at) > Date.parse(event.created_at)) ? (q(await db().from("profiles").select("timezone").eq("id", event.agent_id).maybeSingle()) as { timezone: string } | null)?.timezone ?? "America/Los_Angeles" : null;
  const later = new Set(zone ? submitted.filter((e) => saidAfter(e, event, zone)).map((e) => e.id) : []);
  return rows.filter((r) => settles.includes(r.id) || (!r.resolved_at && !later.has(r.event_id))).map((r) => ({ id: r.id, section: r.section, statement: r.statement, event_title: titles[r.event_id] ?? "" }));
}

async function fetchLines(eventId: string): Promise<any[]> {
  const all: any[] = [];
  for (let from = 0; from < 8000; from += 1000) {
    const page = q(await db().from("transcript_lines").select("*").eq("event_id", eventId).order("idx").range(from, from + 999)) as any[];
    all.push(...page);
    if (page.length < 1000) break;
  }
  return all;
}

/** These columns of every note in these conversations. The database hands out at most 1000 rows at a time and does not say so. */
async function fetchNotes(eventIds: string[], columns: string): Promise<any[]> {
  return everyOf<any>(eventIds, (part) => db().from("facts").select(columns).in("event_id", part).order("id"), unread);
}

/** The newest of the rows about these ids, at most this many. The ids are asked for in parts, so each part gives its newest. */
async function newestIn<T extends { created_at: string }>(ids: string[], most: number, read: (part: string[]) => { order(column: string, how: { ascending: boolean }): { limit(count: number): PromiseLike<any> } }): Promise<T[]> {
  const found = await inParts(ids, 100, async (part) => q(await read(part).order("created_at", { ascending: false }).limit(most)) as T[]);
  return found.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, most);
}

/** Every row of a read, page after page. The read needs a fixed order, or a row can fall between two pages. */
async function everyRow(read: (from: number, to: number) => PromiseLike<any>): Promise<any[]> {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const page = q(await read(from, from + 999)) as any[];
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

/* ------------------------------------------------------------------ */
/* Processing                                                          */
/* ------------------------------------------------------------------ */

/**
 * The title of a new conversation. A note nobody named is called after its client. The app fills in the first sentence
 * of the text when the title is left empty, and that says what one person wrote, not what the row is.
 */
export function conversationTitle(title: unknown, source: string, text: string, client: string): string {
  const plain = (words: string) => words.replace(/[.!?\s]+$/, "").toLowerCase();
  const line = text.trim().split("\n")[0].trim();
  const given = typeof title === "string" ? title.trim() : "";
  const sentence = /^(.{12,}?)[.!?](\s|$)/.exec(line)?.[1] ?? line;
  if (source === "note" && (!given || plain(given) === plain(sentence) || plain(given) === plain(line))) return noteTitle(client);
  return str(title, "Title", 120);
}

const noteTitle = (client: string) => cutWords(`Note about ${client}`, 90);

/** The name of a conversation beside others of its client: "Texts with Dan and Rosa Whitfield, Dec 24", and with the time when that is taken too. */
async function titleWithDay(projectId: string, title: string, at: string, timezone: string): Promise<string> {
  const have = new Set((q(await db().from("events").select("title").eq("project_id", projectId).order("created_at", { ascending: false }).limit(1000)) as { title: string }[]).map((e) => e.title));
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));
  const time = clockTime(new Date(at), timezone);
  return [title, `${title}, ${day}`].find((t) => !have.has(t)) ?? `${title}, ${day}, ${time}`;
}

async function setEventStatus(id: string, status: string, extra: Record<string, unknown> = {}) {
  wrote(await db().from("events").update({ status, status_changed_at: new Date().toISOString(), ...extra }).eq("id", id).select("id"));
}

async function failEvent(id: string, err: unknown, /** Only while this try at writing the recording out is still the one under way. */ sttId?: string) {
  logDetail(`conversation ${id} failed`, err);
  const message = err instanceof PipelineError ? conversationProblem(err.message) : NOT_FINISHED;
  // Only work that is still in flight can fail. A late error from a second worker must not undo a finished event.
  const write = db().from("events").update({ status: "failed", status_changed_at: new Date().toISOString(), error: message }).eq("id", id);
  wrote(await (sttId ? write.eq("status", "processing").eq("stt_id", sttId) : write.in("status", ["processing", "extracting"])).select("id"));
}

async function insertLines(eventId: string, lines: RawLine[]) {
  await db().from("transcript_lines").delete().eq("event_id", eventId);
  const rows = lines.map((l, idx) => ({ event_id: eventId, idx, start_ms: l.start_ms, speaker: l.speaker.slice(0, 60), text: l.text }));
  // All of them or none: whoever reads the conversation again takes the lines that are there for the whole of it.
  if (rows.length) wrote(await db().from("transcript_lines").insert(rows).select("id"));
}

/** Who wrote a note down: the User or their assistant. A voice memo is the User talking alone, whoever added it. Null for a conversation. */
async function writerOf(event: { source: string; created_by: string | null }, userName: string | null): Promise<{ role: "assistant" | "agent"; name: string | null } | null> {
  if (event.source === "voice_memo") return { role: "agent", name: userName };
  if (event.source !== "note") return null;
  const by = event.created_by ? (q(await db().from("profiles").select("name,role").eq("id", event.created_by).maybeSingle()) as { name: string; role: string } | null) : null;
  // The User reads the summary, and what the model does not know it cannot write there: the assistant stays without a name.
  return by ? (by.role === "agent" ? { role: "agent", name: by.name.split(" ")[0] } : { role: "assistant", name: null }) : null;
}

async function runExtraction(eventId: string) {
  const event = q(await db().from("events").select("*").eq("id", eventId).single()) as any;
  const project = q(await db().from("projects").select("*").eq("id", event.project_id).single()) as Project;
  const lines = await fetchLines(eventId);
  if (lines.length === 0) throw new PipelineError(NO_TEXT);

  // Earlier conversations count whether or not the VA has checked them yet, so a second upload does not repeat the first.
  const earlier = (await everyRow((from, to) => db().from("events").select("id,occurred_at,created_at").eq("project_id", project.id).in("status", ["submitted", "ready", "in_review"]).neq("id", eventId).order("id").range(from, to))) as { id: string; occurred_at: string; created_at: string }[];
  let prior: { id: string; event_id: string; section: string; tag: string | null; statement: string; suggested_task: SuggestedTask | null; supersedes_id?: string | null }[] = [];
  let corrections: { now: string; before: string }[] = [];
  if (earlier.length) {
    prior = await newestIn<(typeof prior)[number] & { created_at: string }>(earlier.map((e) => e.id), 1000, (part) =>
      db()
        .from("facts")
        .select("id,event_id,section,tag,statement,suggested_task,supersedes_id,created_at")
        .eq("project_id", project.id)
        .in("event_id", part)
        // One that waits for the User's answer stands too, and a newer conversation can replace it.
        .in("verdict", ["approved", "edited", "pending", "insufficient"])
        .is("resolved_at", null),
    );
    // Of a note and the one that replaced it, only the newer one still stands.
    const replaced = new Set(prior.map((f) => f.supersedes_id).filter(Boolean));
    const standing = prior.filter((f) => !replaced.has(f.id));
    corrections = await correctedNotes(standing);
    prior = standing.slice(0, 120);
  }

  const agentRow = q(await db().from("profiles").select("name,timezone").eq("id", project.agent_id).maybeSingle()) as { name: string; timezone: string } | null;
  const openWork = q(await db().from("tasks").select("id,title,status,origin_fact_id").eq("project_id", project.id).in("status", ["suggested", ...OPEN_WORK]).limit(30)) as { id: string; title: string; status: string; origin_fact_id: string | null }[];
  // Only so the model knows a name it reads in the conversation. Nothing waits on it.
  const helpers = ((await db().from("assignments").select("va_id").eq("agent_id", project.agent_id)).data ?? []) as { va_id: string }[];
  const helperNames = await nameMap(helpers.map((h) => h.va_id));
  const result = await extractFacts({
    lines: lines.map((l) => ({ start_ms: l.start_ms, speaker: l.speaker, text: l.text })),
    eventTitle: event.title,
    eventType: event.event_type,
    occurredAt: event.occurred_at,
    timezone: agentRow?.timezone ?? "America/Los_Angeles",
    project,
    priorFacts: prior,
    corrections,
    looseRequests: openWork.filter((t) => !t.origin_fact_id && OPEN_WORK.includes(t.status)),
    agentFullName: agentRow?.name ?? null,
    assistants: Object.values(helperNames).map((name) => name.split(" ")[0]),
    fromEmail: event.source === "email",
    agentName: agentRow?.name?.split(" ")[0] ?? null,
    openRequests: openWork.map((t) => t.title),
    writtenBy: await writerOf(event, agentRow?.name?.split(" ")[0] ?? null),
  });

  // Another run may have finished while the model was working. Never overwrite facts a VA is already deciding on.
  const current = q(await db().from("events").select("status").eq("id", eventId).single()) as { status: string };
  if (current.status !== "extracting") return;
  // A second read of the same conversation replaces the work the first read opened, unless someone already acted on it.
  await db().from("tasks").delete().eq("origin_event_id", eventId).is("created_by", null).in("status", ["suggested", "received"]).is("eta", null);
  await db().from("facts").delete().eq("event_id", eventId).eq("origin", "ai");
  const order: Section[] = SECTION_KEYS;
  const sorted = [...result.facts].sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || a.lineIdx[0] - b.lineIdx[0]);
  // What was said about each note, for a promise made anew that names no day.
  const told = lines.map((l) => ({ speaker: String(result.speakers?.[l.speaker] ?? l.speaker ?? ""), text: String(l.text) }));
  const heard = sorted.map((f): Heard => ({ ...heardAbout(told, f.lineIdx, agentRow?.name ?? null, project.client_name), condition: f.follow_up_condition }));
  // What was said later stands, however late this conversation is read. Two of one day keep the order in which they were added.
  const zone = agentRow?.timezone ?? "America/Los_Angeles";
  const said = userDay(event.occurred_at, zone);
  const newer = new Set(earlier.filter((e) => saidAfter(e, event, zone)).map((e) => e.id));
  const later = new Map(prior.filter((f) => newer.has(f.event_id)).map((f) => [f.id, f]));
  result.settles = result.settles.filter((id) => !later.has(id));
  const apart = await tieAnew(event, project, agentRow?.name ?? null, sorted.map((f, i) => ({ f, heard: heard[i], speakers: f.lineIdx.map((n) => ({ speaker: lines[n].speaker })) })), prior, result.settles);
  const settles = result.settles.filter((id) => !apart.has(id));
  // Where the model ties a note to a later one, the tie is turned round: by position, the later note that replaces it.
  const turned = new Map<number, string>();
  sorted.forEach((f, position) => {
    const over = later.get(f.supersedes_id ?? "");
    if (!over) return;
    const section = over.section;
    // Behind a later note without work a promise would never get its request. Then both stand.
    const lost = f.section === "next_steps" && isWork(f.tag) && !!f.suggested_task && (f.tag === "Request" || !attends(f.statement)) && !(isWork(over.tag) && over.suggested_task);
    // A later question or promise does not take the place of what was only said about it, nor the other way round.
    if (!lost && (section === f.section || ![section, f.section].some((s) => OPEN_SECTIONS.includes(s as Section)))) turned.set(position, f.supersedes_id as string);
    Object.assign(f, { supersedes_id: null, change_type: "new", changed_from: null });
  });
  // The day of the photos or the closing is no day of the promise, also when the model took it for one.
  const promise = (f: ExtractedFact) => f.section === "next_steps" && isWork(f.tag);
  const own = (f: ExtractedFact) => !!f.follow_up_date && !((f.supersedes_id || promise(f)) && dayOfAnEvent(f.statement, f.follow_up_date));
  const kept = await daysKept(event, sorted.flatMap((f, i) => (f.section === "next_steps" && !own(f) && f.supersedes_id ? [{ ...f, ...heard[i], old: f.supersedes_id }] : [])));
  const rows = sorted.map((f, position) => {
    const evidence: Evidence[] = f.lineIdx.map((i) => ({
      line_id: lines[i].id,
      idx: lines[i].idx,
      start_ms: lines[i].start_ms,
      speaker: lines[i].speaker,
      quote: lines[i].text,
    }));
    return {
      event_id: eventId,
      project_id: project.id,
      section: f.section,
      statement: f.statement,
      ai_statement: f.statement,
      confidence: f.confidence,
      change_type: f.change_type,
      changed_from: f.changed_from,
      supersedes_id: f.supersedes_id,
      follow_up_date: (own(f) ? null : kept.get(f.supersedes_id ?? "")) ?? (own(f) || !promise(f) ? f.follow_up_date : null) ?? (promise(f) ? ownDay(withoutThingsDays(f.statement), said) : null),
      follow_up_condition: f.follow_up_condition,
      evidence,
      suggested_task: f.suggested_task,
      tag: f.tag,
      subject: f.subject,
      origin: "ai",
      position,
    };
  });
  const inserted = rows.length ? (wrote(await db().from("facts").insert(rows).select("id,section,tag,statement,suggested_task,position,evidence,supersedes_id,follow_up_date")) as ActionSource[]) : [];

  const speakerMap = { ...(result.speakers ?? {}), ...(event.speaker_map ?? {}) };
  const ready = wrote(
    await db()
      .from("events")
      .update({ status: "ready", status_changed_at: new Date().toISOString(), summary: result.summary || null, speaker_map: speakerMap, error: null, ...(settles.length ? { settles } : {}) })
      .eq("id", eventId)
      .eq("status", "extracting")
      .select("id"),
  ) as { id: string }[];
  // "Buyer or seller?" answers itself when the conversation leaves no doubt. An answer that is there stays.
  if (ready.length && result.deal && project.deal_type === "other" && event.source !== "email") {
    const { error } = await db().from("projects").update({ deal_type: result.deal }).eq("id", project.id).eq("deal_type", "other");
    if (error) logDetail("buyer or seller not saved", error);
  }
  // The work of a note that a later one replaced is the work of the later one.
  const behind = new Set<string>();
  if (ready.length) for (const f of inserted) if (turned.has(f.position) && (await putBefore(event, zone, f, turned.get(f.position) as string))) behind.add(f.id);
  const untouched = inserted.filter((f) => !behind.has(f.id));
  // A promise made anew keeps the ticket it already has. Only then is it known which notes still need one.
  const followed = ready.length ? await followPromises(event, untouched.map((f) => ({ ...f, heard: heard[f.position] })), settles, [agentRow?.name ?? "", project.client_name]) : [];
  // Action items open only once the notes are in place, so a ticket never points at a conversation that is not there.
  const unfollowed = untouched.filter((f) => !followed.some((x) => x.to === f.id)).sort((a, b) => a.position - b.position);
  const work = ready.length ? await openActionItems(event, unfollowed, agentRow?.name ?? null, await doneBefore(event.project_id, unfollowed, said, [agentRow?.name ?? "", project.client_name])) : { opened: 0, suggested: 0 };
  // Work already open on something this conversation changes gets a note at once, before anyone spends time on it.
  const overtaken = (Array.from(new Set([...result.facts.map((f) => f.supersedes_id).filter(Boolean), ...settles])) as string[]).filter((id) => !followed.some((x) => x.from === id));
  if (ready.length && (overtaken.length || result.dropped.length)) {
    const open = overtaken.length ? (await inParts(overtaken, 100, async (part) => q(await db().from("tasks").select("id").in("origin_fact_id", part).in("status", OPEN_WORK)) as { id: string }[])) : [];
    // A request the User typed has no note, so the model names the request itself.
    const loose = result.dropped.length ? (q(await db().from("tasks").select("id").in("id", result.dropped).in("status", OPEN_WORK)) as { id: string }[]) : [];
    for (const t of [...open, ...loose]) await systemMessage(t.id, doubtLine(event.title));
  }
  await audit(null, "event.extract", "event", eventId, { model: lastModelUsed, facts: rows.length, tickets_opened: work.opened, suggested: work.suggested });
}

/**
 * Puts a note of a conversation that was read late before the later one it speaks of: between that one and what that one
 * had replaced. A later note that counts already closes it at once, as its submit would have done. The ticket of the
 * later one learns of a promise, so it can go there when the later one falls. Answers whether the note stands there now.
 */
async function putBefore(event: { occurred_at: string; created_at: string; project_id: string }, zone: string, older: ActionSource, later: string): Promise<boolean> {
  const id = older.id;
  let over: string | null = null;
  type Link = { id: string; event_id: string; supersedes_id: string | null; events: { occurred_at: string; created_at: string } };
  const read = async (note: string) => q(await db().from("facts").select("id,event_id,supersedes_id,events!inner(occurred_at,created_at)").eq("id", note).maybeSingle()) as unknown as Link | null;
  const put = async () => {
    let at = await read(later);
    if (!at) return;
    for (const seen = new Set([at.id]); at.supersedes_id && !seen.has(at.supersedes_id); seen.add(at.id)) {
      const before = await read(at.supersedes_id);
      if (!before || !saidAfter(before.events, event, zone)) break;
      at = before;
    }
    const { id: next, supersedes_id: was } = at;
    if (next === id) return;
    if (was !== id) {
      wrote(await db().from("facts").update({ supersedes_id: was }).eq("id", id).select("id"));
      await whileOpen([at.event_id], async () => {
        const write = db().from("facts").update({ supersedes_id: id }).eq("id", next);
        const done = wrote(await (was ? write.eq("supersedes_id", was) : write.is("supersedes_id", null)).select("id")) as { id: string }[];
        // Another conversation that is read at the same moment took this place.
        if (done.length === 0) throw new Error("the later note was changed meanwhile");
      });
    }
    over = next;
    // By the time it was submitted, not by its state: another older note may have it open for its own write just now.
    const after = ((await laterNotes([id])).get(id) ?? []).filter((x) => ["approved", "edited"].includes(x.verdict));
    const submitted = await inParts(after.map((x) => x.event_id), 100, async (part) => q(await db().from("events").select("id").in("id", part).not("submitted_at", "is", null)) as { id: string }[]);
    const by = after.find((x) => submitted.some((e) => e.id === x.event_id));
    if (!by) return;
    wrote(await db().from("facts").update({ resolved_at: new Date().toISOString() }).eq("id", id).select("id"));
    await audit(null, CLOSES, "fact", by.id, { resolved: [id] });
  };
  // The conversation is read by now, and its tickets still have to open.
  await put().catch(put).catch((err) => logDetail("an older note was not put before the later one", err));
  if (!over) return false;
  const tell = async (newer: string[]) => {
    const tasks = (await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", event.project_id).order("id").range(from, to))) as Task[];
    for (const h of await heldBy(tasks)) if (newer.some((n) => h.notes.has(n) || h.older.has(n))) await audit(null, READ_LATE, "task", h.task.id, { note: id });
  };
  if (older.section === "next_steps" && isWork(older.tag) && older.suggested_task) await tell([over, later]).catch((err) => logDetail("a ticket was not told of its older note", err));
  return true;
}

/**
 * A promise of hers that the model did not tie to the older one it is, is tied to it here. From there on it is a promise
 * made anew like every other: one ticket, with its new day, or with the day it had when it names none.
 * The other way round, a promise that is a second job in her own words ("too", "also"), or for somebody or somewhere the
 * older one does not name ("homes for his mother"), replaces none, whatever the model says. Answers the older promises
 * that stand for that reason, also when the model called them settled.
 */
async function tieAnew(event: any, project: Project, userName: string | null, notes: { f: ExtractedFact; heard: Heard; speakers: { speaker: string | null }[] }[], prior: { id: string; section: string }[], settles: string[]): Promise<Set<string>> {
  const apart = new Set<string>();
  const seconds = notes.filter(({ f, heard }) => f.section === "next_steps" && isWork(f.tag) && secondJob(f.statement, heard.said.filter((line) => !heard.others?.includes(line))));
  for (const { f } of seconds) {
    if (!f.supersedes_id || !prior.some((x) => x.id === f.supersedes_id && x.section === "next_steps")) continue;
    apart.add(f.supersedes_id);
    Object.assign(f, { supersedes_id: null, change_type: "new", changed_from: null });
  }
  const rest = notes.filter(({ f }) => f.section === "next_steps" && isWork(f.tag) && f.suggested_task && !attends(f.statement));
  const claimed = Array.from(new Set([...rest.map(({ f }) => f.supersedes_id), ...(rest.some(({ f }) => !f.supersedes_id) ? settles : [])])).filter((id): id is string => prior.some((x) => x.id === id && x.section === "next_steps"));
  type Claim = { id: string; tag: string | null; statement: string; suggested_task: SuggestedTask | null; supersedes_id: string | null };
  const every = claimed.length ? (q(await db().from("facts").select("id,tag,statement,suggested_task,supersedes_id").eq("project_id", project.id).eq("section", "next_steps").limit(1000)) as Claim[]) : [];
  // What the notes before it named counts as named: Maplewood, when the newest one only says "with a garage".
  const earlier = (o: Claim, seen: string[] = []): string => {
    const was = every.find((x) => x.id === o.supersedes_id && !seen.includes(x.id));
    return was ? `${was.statement} ${was.suggested_task?.title ?? ""} ${earlier(was, [...seen, o.id, was.id])}` : "";
  };
  const claims = every.filter((o) => claimed.includes(o.id) && isWork(o.tag) && o.suggested_task);
  for (const { f, heard } of rest) {
    const [note, task] = [{ statement: f.statement, suggested_task: f.suggested_task as SuggestedTask, ...heard }, f.suggested_task as SuggestedTask];
    for (const o of claims) {
      const work = o.suggested_task as SuggestedTask;
      const old = { statement: o.statement, suggested_task: { ...work, description: `${work.description} ${earlier(o)}` } };
      const tied = f.supersedes_id === o.id;
      // One that is only called settled stands when it is the same kind of work. Any other was really settled.
      if ((!tied && (f.supersedes_id || !settles.includes(o.id) || !(sameWork(task, work) || (objectOf(f.statement) ?? "") === objectOf(o.statement)))) || !anotherJob(note, old, [userName ?? "", project.client_name])) continue;
      apart.add(o.id);
      if (tied) Object.assign(f, { supersedes_id: null, change_type: "new", changed_from: null });
    }
  }
  // What another note of this conversation really replaces is replaced.
  const standing = () => new Set([...apart].filter((id) => !notes.some((n) => n.f.supersedes_id === id)));
  const hers = notes.flatMap(({ f, heard, speakers }) => {
    const loose = f.section === "next_steps" && f.tag === "User" && !f.supersedes_id && f.suggested_task && !attends(f.statement);
    return loose && (event.source !== "email" || citesUser(speakers, userName)) ? [{ f, note: { statement: f.statement, follow_up_date: f.follow_up_date, suggested_task: f.suggested_task as SuggestedTask, ...heard } }] : [];
  });
  if (hers.length === 0 && seconds.length === 0) return standing();
  // What another note of this conversation replaces is taken.
  const free = prior.map((x) => x.id).filter((id) => !notes.some((n) => n.f.supersedes_id === id));
  const tasks = ((await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", project.id).in("status", OPEN_WORK).order("id").range(from, to))) as Task[]).filter((t) => t.origin_fact_id && free.includes(t.origin_fact_id));
  if (tasks.length === 0) return standing();
  for (const { f } of seconds) for (const t of tasks) if (f.suggested_task && !f.supersedes_id && sameWork(f.suggested_task, t)) apart.add(t.origin_fact_id as string);
  const [days, olds] = await Promise.all([
    ticketDays(tasks),
    inParts(tasks.map((t) => t.origin_fact_id as string), 100, async (part) => q(await db().from("facts").select("id,event_id,section,tag,statement").in("id", part)) as { id: string; event_id: string; section: string; tag: string | null; statement: string }[]),
  ]);
  // What was said later is not made anew by older words that were only added now.
  const from = await inParts(Array.from(new Set(olds.map((o) => o.event_id))), 100, async (part) => q(await db().from("events").select("id,occurred_at").in("id", part)) as { id: string; occurred_at: string }[]);
  const later = new Set(from.filter((e) => Date.parse(e.occurred_at) > Date.parse(event.occurred_at)).map((e) => e.id));
  const open = olds.flatMap((o) => {
    const t = tasks.find((x) => x.origin_fact_id === o.id) as Task;
    return o.section === "next_steps" && o.tag === "User" && !later.has(o.event_id) ? [{ id: o.id, statement: o.statement, suggested_task: t, day: days.get(t.id)?.day ?? null }] : [];
  });
  const ties = hers.map(({ f, note }) => ({ f, to: madeAnew(note, open, [userName ?? "", project.client_name])?.id }));
  // Two new promises cannot both be the same older one.
  for (const { f, to } of ties) if (to && ties.filter((x) => x.to === to).length === 1) f.supersedes_id = to;
  return standing();
}

/** The newest ten of these notes that their User gave other words: what each says now and what it said before. */
async function correctedNotes(notes: { id: string; statement: string }[]): Promise<{ now: string; before: string }[]> {
  const fixes = await userCorrections(notes.map((n) => n.id));
  return notes
    .flatMap((n) => {
      const c = fixes.get(n.id);
      return c?.was && c.statement === n.statement && c.was.statement !== n.statement ? [{ now: n.statement, before: c.was.statement, at: c.at }] : [];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10)
    .map(({ now, before }) => ({ now, before }));
}

type ActionSource = { id: string; section: string; tag: string | null; statement: string; suggested_task: SuggestedTask | null; position: number; evidence: Evidence[] | null; supersedes_id: string | null; follow_up_date: string | null };

type NoteOfWork = Pick<ActionSource, "id" | "section" | "tag" | "statement" | "suggested_task" | "supersedes_id" | "follow_up_date"> & { heard?: Heard };

/**
 * The days that promises keep when this conversation makes them anew without a word about time, by the older note. It is
 * the day every screen shows for the older promise. Work that was delivered passes no day on.
 */
async function daysKept(event: { id: string; project_id: string }, notes: ({ old: string; tag: string | null; statement: string; follow_up_date?: string | null } & Heard)[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (notes.length === 0) return found;
  const held = await ticketsOf(event.project_id, notes.map((n) => n.old));
  const ids = Array.from(new Set([...notes.map((n) => n.old), ...held.flatMap((h) => [...h.notes])]));
  // A second read of the same conversation does not count what the first one had made of it.
  const facts = (await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,event_id,section,tag,statement,verdict,follow_up_date,created_at").in("id", part)) as (PromiseRow & { event_id: string; tag: string | null })[])).filter((f) => f.event_id !== event.id);
  const { acts, arrived } = actsIn(await logOf(BY_HAND, [...ids, ...held.map((h) => h.task.id)]), {});
  for (const note of notes) {
    const old = facts.find((f) => f.id === note.old);
    if (!old || old.section !== "next_steps" || old.tag !== note.tag) continue;
    const tickets = held.filter((h) => h.notes.has(old.id));
    const ticket = tickets.find((h) => h.task.status !== "delivered");
    if (tickets.length && !ticket) continue;
    const chain = chainOf(ticket?.first ?? old.id, ticket?.notes ?? new Set([old.id]), facts, arrived);
    const { day } = hangsOn(chain, acts.filter((a) => (a.note ? chain.some((n) => n.id === a.note) : a.ticket === ticket?.task.id)));
    // The older day was the one of the inspection too, so it goes with that.
    if (day && note.follow_up_date && dayOfAnEvent(old.statement, day)) continue;
    if (day && keepsDay({ statement: old.statement, day }, note)) found.set(old.id, day);
  }
  return found;
}

/**
 * When a conversation makes an earlier promise anew (another day, price or scope), the open ticket of the old note goes
 * over to the new one, with the day the new note has or with none, and no second ticket opens. While nobody has written
 * its words or started on it, it takes the ones of the new note's own suggested task as well.
 * The same goes for a question or a risk that is only put differently. A note that is replaced by something of another
 * kind, or by nothing, does not take its ticket along: that work may no longer be needed.
 * Answers which note took over from which. Kept in the audit log, so the ticket can go back.
 */
async function followPromises(event: { id: string; title: string; project_id: string; status?: string }, notes: NoteOfWork[], settles: string[], people: string[] = []): Promise<{ from: string; to: string }[]> {
  const works = notes.filter((f) => (f.section === "next_steps" ? isWork(f.tag) : ["questions", "risks"].includes(f.section)));
  const ids = Array.from(new Set([...works.map((f) => f.supersedes_id), ...settles].filter(Boolean))) as string[];
  if (works.length === 0 || ids.length === 0) return [];
  const before = await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,section,tag,statement,suggested_task,supersedes_id,follow_up_date").eq("project_id", event.project_id).in("id", part)) as NoteOfWork[]);
  const tickets = await inParts(ids, 100, async (part) => q(await db().from("tasks").select("id,status,title,description,category,est_minutes,origin_fact_id,logged_ms").in("origin_fact_id", part).in("status", OPEN_WORK)) as Task[]);
  // Once a conversation is submitted its notes are locked, and only the ticket can still change.
  const locked = event.status === "submitted";
  const [writers, started, rewritten] = await Promise.all([writersOf(tickets), startedOn(tickets), rewrittenTasks(ids)]);
  const done: { from: string; to: string }[] = [];
  for (const old of before) {
    const mine = tickets.filter((t) => t.origin_fact_id === old.id);
    if (mine.length === 0 || (old.section === "next_steps" && !isWork(old.tag))) continue;
    const free = works.filter((f) => f.section === old.section && !done.some((x) => x.to === f.id));
    // The model may call a promise settled and write the new one beside it without saying that they belong together.
    const note = free.find((f) => f.supersedes_id === old.id) ?? free.find((f) => !f.supersedes_id && f.section === "next_steps" && !!f.suggested_task && mine.some((t) => sameWork(f.suggested_task as SuggestedTask, t) && settledAnew({ statement: f.statement, suggested_task: f.suggested_task as SuggestedTask }, f.heard, { statement: old.statement, suggested_task: t }, people)));
    if (!note) continue;
    const own = note.suggested_task;
    for (const t of mine) {
      const anew = !!own && writers.get(t.id) === "product" && !rewritten.has(old.id) && t.status === "received" && !started.has(t.id);
      const before = { title: t.title, description: t.description, va: writers.get(t.id) === "va" };
      await audit(null, "task.follow", "task", t.id, { event_id: event.id, from: old.id, to: note.id, before, after: anew ? { title: own.title, description: own.description } : before });
    }
    if (!locked) {
      // Without a task the submit would take the ticket for one the VA called off.
      const task = note.suggested_task ?? old.suggested_task ?? { title: mine[0].title, description: withoutCorrection(mine[0].description), category: mine[0].category, est_minutes: mine[0].est_minutes };
      // A note that says itself what it replaces had its day looked up when it was stored.
      const day = !note.supersedes_id && !note.follow_up_date && note.heard ? (await daysKept(event, [{ ...note, ...note.heard, old: old.id }])).get(old.id) : null;
      const patch = { ...(note.suggested_task ? {} : { suggested_task: task }), ...(note.supersedes_id ? {} : { supersedes_id: old.id }), ...(day ? { follow_up_date: day } : {}) };
      if (Object.keys(patch).length) wrote(await db().from("facts").update(patch).eq("id", note.id).select("id"));
    }
    done.push({ from: old.id, to: note.id });
  }
  await settleNotes(event.project_id, done.map((x) => x.to));
  return done;
}

/**
 * The earlier notes that these replace. A note the VA threw out does not stand between two others, and neither does one
 * that still waits for the User's answer: what replaces it replaces the one before it.
 */
async function earlierNotes(notes: { id?: string; supersedes_id: string | null }[]): Promise<string[]> {
  const found = new Set<string>();
  for (let next = notes; next.length; ) {
    const ids = next.map((n) => n.supersedes_id).filter((id): id is string => !!id && !found.has(id));
    ids.forEach((id) => found.add(id));
    next = await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,supersedes_id").in("id", part).in("verdict", ["declined", "insufficient"])) as typeof notes);
  }
  return [...found];
}

type LaterNote = { id: string; section: string; verdict: string; resolved_at: string | null; event_id: string; supersedes_id: string };
/** The notes that replaced these in later conversations, however many came one after another, by the note they began with. */
async function laterNotes(ids: string[]): Promise<Map<string, LaterNote[]>> {
  const found = new Map<string, LaterNote[]>(ids.map((id) => [id, []]));
  for (let next = new Map(ids.map((id) => [id, [id]])); next.size; ) {
    const rows = await inParts([...next.keys()], 100, async (part) => q(await db().from("facts").select("id,section,verdict,resolved_at,event_id,supersedes_id").in("supersedes_id", part)) as LaterNote[]);
    const after = new Map<string, string[]>();
    for (const r of rows) {
      const roots = (next.get(r.supersedes_id) ?? []).filter((root) => !found.get(root)?.some((x) => x.id === r.id));
      for (const root of roots) found.get(root)?.push(r);
      if (roots.length) after.set(r.id, roots);
    }
    next = after;
  }
  return found;
}

/** Which of these notes are not the newest of their promise that stands. */
async function newerThan(notes: { id: string; section: string }[]): Promise<Set<string>> {
  const later = await laterNotes(notes.map((n) => n.id));
  return new Set(notes.filter((n) => later.get(n.id)?.some((x) => x.section === n.section && x.verdict !== "declined")).map((n) => n.id));
}

/** The tickets that hang on these notes, each by its note. */
const ticketsFrom = (noteIds: string[]) => inParts(noteIds, 100, async (part) => q(await db().from("tasks").select("origin_fact_id").in("origin_fact_id", part)) as { origin_fact_id: string }[]);

/** The notes Submit suggests no ticket from: they had one, the promise they replace holds one that is not delivered yet, or a newer note took them over. */
async function ticketedNotes(notes: Pick<Fact, "id" | "section" | "supersedes_id">[], held: Held[]): Promise<string[]> {
  if (notes.length === 0) return [];
  const [made, later] = await Promise.all([ticketsFrom(notes.map((n) => n.id)), newerThan(notes)]);
  const had = new Set(made.map((t) => t.origin_fact_id));
  return notes.filter((n) => had.has(n.id) || later.has(n.id) || held.some((h) => h.notes.has(n.id) || (!!n.supersedes_id && h.task.status !== "delivered" && h.notes.has(n.supersedes_id)))).map((n) => n.id);
}

/** Which of these notes a newer one that stands has replaced, for the lists. Also one that waits for its check or for the User's answer. answered: a question left for the User counts only once the User has answered it. */
async function replacedNotes(ids: string[], answered = false): Promise<Set<string>> {
  const later = await inParts(ids, 100, async (part) => [...(await laterNotes(part))]);
  return new Set(later.filter(([, notes]) => notes.some((x) => x.verdict !== "declined" && !(answered && x.section === "questions" && x.verdict === "insufficient" && !x.resolved_at))).map(([id]) => id));
}

/** The later notes of these promises that count already: accepted, in a conversation that was submitted. */
async function newerAccepted(notes: { id: string }[]): Promise<LaterNote[]> {
  const later = [...(await laterNotes(notes.map((n) => n.id))).values()].flat().filter((x) => ["approved", "edited"].includes(x.verdict));
  if (later.length === 0) return [];
  const done = new Set((await inParts(Array.from(new Set(later.map((x) => x.event_id))), 100, async (part) => q(await db().from("events").select("id").in("id", part).eq("status", "submitted")) as { id: string }[])).map((e) => e.id));
  return later.filter((x) => done.has(x.event_id));
}

/** The verified note that a removed one had replaced stands again. Not when a newer note replaced it too, or a person marked it done. */
async function standAgain(eventId: string, fact: { id: string; supersedes_id: string | null }): Promise<void> {
  const ids = await earlierNotes([fact]);
  if (ids.length === 0) return;
  const before = q(await db().from("facts").select("id,section").in("id", ids).in("verdict", ["approved", "edited"]).not("resolved_at", "is", null)) as { id: string; section: Section }[];
  const [log] = q(await db().from("audit_log").select("detail").eq("action", "event.submit").eq("object_id", eventId).order("at", { ascending: false }).limit(1)) as { detail: { resolved?: string[]; dismissed?: string[] } | null }[];
  const back: string[] = [];
  // Only a question, a risk or a next step can be marked done. The submit kept what it closed itself.
  for (const f of before) if ((!OPEN_SECTIONS.includes(f.section) || log?.detail?.resolved?.includes(f.id)) && (await newerAccepted([f])).length === 0) back.push(f.id);
  if (back.length === 0) return;
  wrote(await db().from("facts").update({ resolved_at: null }).in("id", back).select("id"));
  const dismissed = log?.detail?.dismissed ?? [];
  await inParts(dismissed, 100, async (part) => wrote(await db().from("tasks").update({ status: "suggested" }).in("id", part).in("origin_fact_id", back).eq("status", "dismissed").select("id")) as { id: string }[]);
}

/**
 * A note the VA declines answers nothing, so the earlier notes it replaces are unticked under "Did this settle or
 * change anything earlier?". The VA can tick them again. Taking the decline back ticks what it had unticked.
 * answered: a question the VA declines was answered already, and so was the older question it replaces. That one is ticked.
 * Answers what is ticked now.
 */
async function untickReplaced(p: Profile, event: { id: string; settles?: unknown }, fact: { id: string; supersedes_id: string | null }, declined: boolean, answered = false): Promise<string[]> {
  const ticked = (Array.isArray(event.settles) ? event.settles : []) as string[];
  let next = ticked;
  if (declined) {
    // Another note of this conversation may replace the same one.
    const others = (await everyRow((from, to) => db().from("facts").select("supersedes_id").eq("event_id", event.id).neq("id", fact.id).neq("verdict", "declined").not("supersedes_id", "is", null).order("id").range(from, to))) as { supersedes_id: string }[];
    const kept = new Set(others.map((f) => f.supersedes_id));
    const earlier = await earlierNotes([fact]);
    // What the VA took off by hand stays open.
    const [items, byHand] = answered && earlier.length ? [await openItemsFor(event), await untickedOn(event.id)] : [[], new Set<string>()];
    const closed = items.filter((i) => i.section === "questions" && earlier.includes(i.id) && !byHand.has(i.id)).map((i) => i.id);
    const off = earlier.filter((id) => ticked.includes(id) && !kept.has(id) && !closed.includes(id));
    next = [...ticked.filter((id) => !off.includes(id)), ...closed.filter((id) => !ticked.includes(id))];
    await audit(p, "fact.untick", "fact", fact.id, { ids: off });
  } else {
    const [last] = q(await db().from("audit_log").select("detail").eq("action", "fact.untick").eq("object_id", fact.id).order("at", { ascending: false }).limit(1)) as { detail: { ids?: string[] } | null }[];
    next = [...ticked, ...(last?.detail?.ids ?? []).filter((id) => !ticked.includes(id))];
  }
  if (next.join() !== ticked.join()) wrote(await db().from("events").update({ settles: next }).eq("id", event.id).in("status", ["ready", "in_review"]).select("id"));
  return next;
}

/** The VA took these earlier notes off "Did this settle or change anything earlier?" though a note of the conversation replaces them. The last row counts. */
const UNTICKED = "event.untick";
const untickedOn = async (eventId: string): Promise<Set<string>> => new Set<string>(((await logOf([UNTICKED], [eventId])).at(-1)?.detail as { ids?: string[] } | null)?.ids ?? []);

/** The VA ticked this earlier note by hand though the User still needs its request. */
const TICKED = "event.tick";

/**
 * The earlier notes whose open request the User still needs, by note. What she answered or wrote after a doubt counts
 * until Submit, whenever it was. over: the VA saw that and ticked the note by hand after it, so it does not hold it.
 */
async function heldByUser(event: { id: string; title: string }, noteIds: string[]): Promise<Map<string, Kept & { over: boolean }>> {
  const found = new Map<string, Kept & { over: boolean }>();
  const tasks = await inParts(noteIds, 100, async (part) => q(await db().from("tasks").select("id,origin_fact_id").in("origin_fact_id", part).in("status", OPEN_WORK)) as { id: string; origin_fact_id: string }[]);
  if (tasks.length === 0) return found;
  const kept = await keptByUser(tasks.map((t) => t.id), unread, event.title);
  if (kept.size === 0) return found;
  const hand = await logOf([TICKED], [event.id]);
  for (const t of tasks) {
    const answer = kept.get(t.id);
    const last = hand.findLast((r) => (r.detail as { id?: string } | null)?.id === t.origin_fact_id)?.at;
    if (answer) found.set(t.origin_fact_id, { ...answer, over: !!last && Date.parse(last) > Date.parse(answer.at) });
  }
  return found;
}

/** Those of them that nothing but the VA's own tick may close. */
const heldNow = async (event: any, noteIds: string[]): Promise<Set<string>> => new Set([...(await heldByUser(event, noteIds))].filter(([, k]) => !k.over).map(([id]) => id));

/** The earlier notes ticked for a conversation: the ones kept with it, and what its own notes replace, until the VA unticks that or the User still needs the request. */
async function ticksOf(event: any): Promise<string[]> {
  const ticks = await ticksKept(event);
  if (event.status === "submitted" || ticks.length === 0) return ticks;
  const held = await heldNow(event, ticks);
  return ticks.filter((id) => !held.has(id));
}

/** What Verify lists under "Did this settle or change anything earlier?", with what the User still needs. */
async function openItemsShown(event: any): Promise<OpenItem[]> {
  const items = await openItemsFor(event);
  if (event.status === "submitted") return items;
  const held = await heldByUser(event, items.map((i) => i.id));
  return items.map((i) => (held.has(i.id) ? { ...i, kept: held.get(i.id)?.said ? "said" : "wrote" } : i));
}

async function ticksKept(event: any): Promise<string[]> {
  const ticked: string[] = Array.isArray(event.settles) ? event.settles : [];
  if (event.status === "submitted") return ticked;
  const notes = ((await fetchNotes([event.id], "id,verdict,supersedes_id")) as { id: string; verdict: string; supersedes_id: string | null }[]).filter((f) => ["pending", "approved", "edited"].includes(f.verdict));
  const replaced = (await earlierNotes(notes)).filter((id) => !ticked.includes(id));
  if (replaced.length === 0) return ticked;
  const [off, offered] = [await untickedOn(event.id), new Set((await openItemsFor(event)).map((i) => i.id))];
  return [...ticked, ...replaced.filter((id) => offered.has(id) && !off.has(id))];
}

/** What the submit of a conversation closes, by its decided notes and its ticks. spared: of these, the ones whose ticket stays in doubt. */
async function closedBySubmit(event: any, facts: any[]): Promise<{ closed: string[]; spared: Set<string>; off: Set<string> }> {
  const accepted = facts.filter((f) => f.verdict === "approved" || f.verdict === "edited");
  // The AI's guesses at what this settles only count where the VA could see and untick them.
  const [offered, off] = [new Set((await openItemsFor(event)).map((i) => i.id)), await untickedOn(event.id)];
  // What the User still needs is off like a tick the VA took away.
  const settles: string[] = Array.isArray(event.settles) ? event.settles : [];
  const held = await heldNow(event, Array.from(new Set([...(await earlierNotes(facts)), ...settles])));
  for (const id of held) off.add(id);
  // A note left for the User replaces nothing until they answer. The answer settles it.
  const unanswered = new Set(await earlierNotes(facts.filter((f) => f.verdict === "insufficient")));
  const replaced = (await earlierNotes(accepted)).filter((id) => !off.has(id));
  const later = await earlierNotes(await newerAccepted(facts.filter((f) => f.verdict === "declined")));
  const closed = Array.from(new Set([...replaced, ...later, ...settles.filter((id) => offered.has(id) && !unanswered.has(id))])).filter((id) => !held.has(id));
  // Not when the note that replaces the promise speaks of the User herself under another label: it may be her own
  // promise in other words. That ticket stays in doubt, and she says whether she still needs it.
  const about = closed.length ? ((await nameMap([event.agent_id]))[event.agent_id] ?? "").split(" ")[0].toLowerCase() : "";
  const spared = new Set(accepted.filter((f) => about && f.supersedes_id && !off.has(f.supersedes_id) && f.section === "next_steps" && !isWork(f.tag) && !f.suggested_task && (String(f.subject ?? "").trim() || String(f.statement ?? "")).trim().split(/\s+/)[0].toLowerCase() === about).map((f) => f.supersedes_id as string));
  return { closed, spared, off };
}

interface NewerNote {
  id: string;
  event_id: string;
  supersedes_id: string;
  change_type: string;
  changed_from: string | null;
}

/** The notes that replaced these in other conversations. What stands on a note that goes, they replace from now on. */
async function newerNotes(notes: { id: string }[]): Promise<NewerNote[]> {
  const ids = notes.map((f) => f.id);
  return (await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,event_id,supersedes_id,change_type,changed_from").in("supersedes_id", part)) as NewerNote[])).filter((f) => !ids.includes(f.id));
}

/** Points the notes that replaced these at the ones before them. One that has none before it stands on its own. */
async function pointPast(notes: OldNote[], newer: NewerNote[]): Promise<void> {
  for (const f of newer) {
    const to = notes.find((n) => n.id === f.supersedes_id)?.supersedes_id ?? null;
    wrote(await db().from("facts").update({ supersedes_id: to, changed_from: null, ...(to ? {} : { change_type: "new" }) }).eq("id", f.id).select("id"));
  }
}

/** Writes on notes of these conversations. The notes of a verified one are locked, so it is opened for these few writes and is verified again right after. */
async function whileOpen(eventIds: string[], write: (eventId: string) => Promise<void>): Promise<void> {
  const events = await inParts(Array.from(new Set(eventIds)), 100, async (part) => q(await db().from("events").select("id,status").in("id", part)) as { id: string; status: string }[]);
  for (const e of events) {
    if (!["submitted", "escalated"].includes(e.status)) {
      await write(e.id);
      continue;
    }
    if ((wrote(await db().from("events").update({ status: "in_review" }).eq("id", e.id).eq("status", e.status).select("id")) as { id: string }[]).length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
    try {
      await write(e.id);
    } finally {
      wrote(await db().from("events").update({ status: e.status }).eq("id", e.id).eq("status", "in_review").select("id"));
    }
  }
}

/** A submitted conversation can be opened again for one day. */
const canReopen = (e: { submitted_at: string | null }) => !!e.submitted_at && Date.now() - new Date(e.submitted_at).getTime() < 24 * 3600 * 1000;

/**
 * The conversation of these notes is about to move, or its User deletes it. What replaced them replaces the notes before
 * them from now on. A note that is locked cannot be pointed at another one, so its conversation has to be opened first.
 * Where that is over, a VA can still delete the one that was to move.
 */
async function newerNotesOf(notes: { id: string }[], ask = ""): Promise<NewerNote[]> {
  const newer = await newerNotes(notes);
  const locks = await inParts(Array.from(new Set(newer.map((f) => f.event_id))), 100, async (part) => q(await db().from("events").select("title,status,submitted_at").in("id", part).in("status", ["submitted", "escalated"])) as { title: string; status: string; submitted_at: string | null }[]);
  const closed = locks.find((e) => e.status === "submitted" && !canReopen(e));
  const locked = closed ?? locks[0];
  if (locked) throw new RpcError(`"${locked.title}" changed a note from this conversation. ${ask || (closed ? "This conversation can be deleted here and added again to the right client." : `Reopen "${locked.title}" first.`)}`, 409);
  return newer;
}

/** The User said that a note nobody has checked yet is not true, or (undo) took that back. */
const NOT_TRUE_ON_NEW = "fact.not_true";

/** The notes that the User said are not true, with the words they had then. Until she takes it back or corrects the note. */
async function refusedByUser(notes: { id: string }[], userId: string): Promise<Map<string, string>> {
  type Said = { object_id: string; action: string; detail: { undo?: boolean; answer?: string; not_right?: string; statement?: string } | null };
  const rows = await inParts(notes.map((n) => n.id), 100, async (ids) => q(await db().from("audit_log").select("object_id,action,detail").eq("actor_id", userId).in("action", [NOT_TRUE_ON_NEW, "fact.answer", "fact.answer_undo", "fact.correct"]).in("object_id", ids).order("at", { ascending: false }).limit(1000)) as Said[]);
  const last = new Map<string, Said>();
  for (const r of rows) if (!last.has(r.object_id)) last.set(r.object_id, r);
  return new Map([...last.values()].flatMap((r) => ((r.action === NOT_TRUE_ON_NEW ? !r.detail?.undo : r.action === "fact.answer" && (r.detail?.answer === "no" || !!r.detail?.not_right)) && r.detail?.statement ? [[r.object_id, r.detail.statement]] : [])));
}

const TASK_WORDS = ["title", "description", "category"] as const;

/** What a person did with a conversation, for the threads of the tickets it had touched. */
type Did = "checked" | "deleted" | "moved";
const didWith = (p: Profile, title: string, did: Did) => `${p.name.split(" ")[0]} ${did} "${title}"${did === "moved" ? " to another client" : ""}.`;

/** What the thread of a ticket says when a later conversation turns out not to change it. The doubts know both lines, see doubt.ts. */
const standsAsItWas = (p: Profile, title: string, did: Did = "checked") => `${didWith(p, title, did)} The request has not changed.`;

const stillNeeded = (p: Profile, title: string, did: Did = "checked") => `${didWith(p, title, did)} This request is still needed.`;

/** Keeps what the product wrote into a ticket, so a later change can tell whether a person has edited it since. va: the words are the VA's. The first one says whose ticket it is: what is deleted of a User finds it when the ticket is gone. */
const wroteTicket = (t: { id: string; agent_id?: string; title: string; description: string }, va = false) => audit(null, "task.open", "task", t.id, { ...(t.agent_id ? { agent_id: t.agent_id } : {}), title: t.title, description: withoutCorrection(t.description), ...(va ? { va } : {}) });

/**
 * Who wrote what a ticket says, by ticket: the product, or the VA in the suggested task of its note. A ticket that says
 * something else, or has no record, was edited by a person and is not in the answer.
 */
async function writersOf(tickets: { id: string; title: string; description: string }[]): Promise<Map<string, "product" | "va">> {
  const rows = await logOf(["task.open"], tickets.map((t) => t.id));
  return new Map(tickets.flatMap((t) => {
    const d = rows.findLast((r) => r.object_id === t.id)?.detail;
    return d && d.title === t.title && d.description === withoutCorrection(t.description) ? [[t.id, d.va ? "va" : "product"] as const] : [];
  }));
}

/** The notes whose suggested task the VA rewrote in Verify. */
const rewrittenTasks = async (factIds: string[]) => new Set((await logOf(["fact.task"], factIds)).map((r) => r.object_id));

/** The tickets work has begun on: time is logged, a first draft or a file is there, or a person has written in the thread. */
async function startedOn(tickets: { id: string; logged_ms?: number }[]): Promise<Set<string>> {
  if (tickets.length === 0) return new Set();
  const ids = tickets.map((t) => t.id);
  const [drafts, files, messages] = await Promise.all([
    // Without the table there are no drafts.
    inParts(ids, 100, async (part) => (await db().from("task_drafts").select("task_id").in("task_id", part)).data ?? []),
    everyOf<{ task_id: string }>(ids, (part) => db().from("files").select("task_id").in("task_id", part).order("id"), unread),
    everyOf<{ task_id: string }>(ids, (part) => db().from("task_messages").select("task_id").in("task_id", part).neq("sender_role", "system").order("id"), unread),
  ]);
  return new Set([...([...drafts, ...files, ...messages] as { task_id: string }[]).map((r) => r.task_id), ...tickets.filter((t) => Number(t.logged_ms) > 0).map((t) => t.id)]);
}

/**
 * The promises whose work was delivered already and that say nothing new but another day. She has the work, so nothing
 * opens or is suggested for them. Only the note stays, with the new day. A new number, home or word is new work.
 * said: the day of the conversation. people: the names of the User and the client.
 */
async function doneBefore(projectId: string, notes: ActionSource[], said: string, people: string[]): Promise<Set<string>> {
  const again = notes.filter((f) => f.section === "next_steps" && isWork(f.tag) && f.supersedes_id && f.follow_up_date && f.suggested_task);
  if (again.length === 0) return new Set();
  const ids = again.map((f) => f.supersedes_id as string);
  const olds = await inParts(ids, 100, async (part) => q(await db().from("facts").select("id,tag,statement,follow_up_date").in("id", part)) as Pick<ActionSource, "id" | "tag" | "statement" | "follow_up_date">[]);
  const held = await ticketsOf(projectId, ids);
  return new Set(again.filter((f) => {
    const old = olds.find((o) => o.id === f.supersedes_id);
    const tickets = held.filter((h) => h.notes.has(f.supersedes_id as string)).map((h) => h.task);
    return !!old && old.tag === f.tag && tickets.length > 0 && tickets.every((t) => t.status === "delivered") && hasItAlready(f.statement, old.statement, old.follow_up_date, f.follow_up_date as string, said, people);
  }).map((f) => f.id));
}

/** How many tickets one conversation may open on its own. Anything beyond that waits for one tap from the user. */
const AUTO_TICKET_LIMIT = 6;

/**
 * Turns the AI's action items into work as soon as a conversation has been read, without waiting for verification.
 * What the user promised their client, or asked the assistant for in a note, opens as a ticket straight away, and the user can cancel it.
 * Other ideas show as suggestions the user sends with one tap.
 * Email is written by anyone, so there a promise opens a ticket only when one of its lines is the user's own sent mail.
 */
async function openActionItems(event: any, facts: ActionSource[], userName: string | null, done: Set<string>): Promise<{ opened: number; suggested: number }> {
  let opened = 0;
  let suggested = 0;
  // Off the note as well, or the submit would suggest it.
  await inParts([...done], 100, async (part) => (await db().from("facts").update({ suggested_task: null }).in("id", part), []));
  const work = facts.filter((f) => !done.has(f.id) && f.suggested_task?.title && TASK_SECTIONS.includes(f.section as Section));
  // To meet somebody or to show a home is an appointment. What could be prepared for it was promised to nobody.
  const promised = (f: ActionSource) => f.section === "next_steps" && isWork(f.tag) && (f.tag === "Request" || !attends(f.statement)) && (event.source !== "email" || citesUser(f.evidence, userName));
  const auto = new Set(work.filter(promised).slice(0, AUTO_TICKET_LIMIT));
  // The model is told not to suggest work that was already asked for, and does it anyway.
  const underway = q(await db().from("tasks").select("title,category,description").eq("project_id", event.project_id).in("status", OPEN_WORK)) as { title: string; category: string; description: string }[];
  // The promises first, so a suggestion can be compared with the tickets this conversation opened itself.
  for (const f of [...work.filter((x) => auto.has(x)), ...work.filter((x) => !auto.has(x))]) {
    const t = f.suggested_task as SuggestedTask;
    // A promise over the limit is still a promise, so it is always kept.
    if (!promised(f) && underway.some((u) => sameWork(t, u))) {
      // The same goes for work that is open already.
      await db().from("facts").update({ suggested_task: null }).eq("id", f.id);
      continue;
    }
    const ins = await db()
      .from("tasks")
      .insert({
        project_id: event.project_id,
        agent_id: event.agent_id,
        title: t.title,
        description: t.description || f.statement,
        category: t.category || "Research",
        est_minutes: t.est_minutes ?? null,
        status: auto.has(f) ? "received" : "suggested",
        ...(auto.has(f) ? { requested_via: "auto", assigned_at: new Date().toISOString() } : {}),
        origin_fact_id: f.id,
        origin_event_id: event.id,
      })
      .select("*")
      .single();
    if (ins.error || !ins.data) {
      logDetail("ticket not opened", ins.error);
      continue;
    }
    await wroteTicket(ins.data as Task);
    if (auto.has(f)) {
      opened += 1;
      underway.push({ title: t.title, category: t.category || "Research", description: t.description });
      await systemMessage((ins.data as Task).id, `${userName?.split(" ")[0] || "The User"} ${f.tag === "Request" ? "asked for" : "promised"} this in "${event.title}".`);
    } else suggested += 1;
  }
  return { opened, suggested };
}

async function processText(eventId: string, text: string) {
  const lines = parseTranscriptText(text);
  if (lines.length === 0) throw new PipelineError(NO_TEXT);
  await insertLines(eventId, lines);
  await runExtraction(eventId);
}

/** Reads an uploaded file, a set of screenshots, or pasted text into transcript lines, then drafts facts. */
async function ingestSource(eventId: string, src: { imagePaths?: string[]; filePath?: string | null; text?: string | null }) {
  let body = src.text ?? "";
  if (src.imagePaths?.length) {
    const urls = await Promise.all(src.imagePaths.map((path) => signedUrl(path, 1800)));
    body = await transcribeScreenshots(urls);
  } else if (src.filePath) {
    const dl = await db().storage.from(BUCKET).download(src.filePath);
    if (dl.error || !dl.data) throw new Error(`the uploaded file could not be read: ${dl.error?.message ?? "no detail"}`);
    const buffer = Buffer.from(await dl.data.arrayBuffer());
    body = /\.docx$/i.test(src.filePath) ? await docxToText(buffer) : textOf(buffer);
  }
  wrote(await db().from("events").update({ raw_text: body.slice(0, 400000) }).eq("id", eventId).select("id"));
  await processText(eventId, body);
}

/** Runs slow work after the response has been sent, so dialogs never wait on the AI. */
function inBackground(eventId: string, work: () => Promise<void>) {
  const run = async () => {
    try {
      await work();
    } catch (err) {
      await failEvent(eventId, err).catch(() => {});
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

async function signedUrl(path: string, seconds: number, download?: string): Promise<string> {
  const res = await db().storage.from(BUCKET).createSignedUrl(path, seconds, download ? { download } : undefined);
  if (res.error || !res.data) {
    logDetail("file link failed", res.error);
    throw new RpcError("The file did not open. Try again.", 500);
  }
  return res.data.signedUrl;
}

/** Signs the callback so only the transcription service, for this one event, can trigger it. */
export function sttToken(eventId: string): string {
  const secret = process.env.SUPABASE_SECRET_KEY || "";
  return createHmac("sha256", secret).update(`stt:${eventId}`).digest("hex").slice(0, 40);
}

function sttWebhookUrl(eventId: string): string | null {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (!host) return null;
  return `https://${host}/api/stt?e=${eventId}&k=${sttToken(eventId)}`;
}

/** Called by the transcription callback, so a recording moves on even when nobody has a page open. */
export async function advanceEventById(eventId: string): Promise<void> {
  const event = q(await db().from("events").select("*").eq("id", eventId).maybeSingle()) as any;
  if (!event) return;
  try {
    await advanceEvent(event);
  } catch (err) {
    await failEvent(event.id, err);
  }
}

async function startAudio(eventId: string, audioPath: string) {
  const url = await signedUrl(audioPath, 6 * 3600);
  const sttId = await startTranscription(url, sttWebhookUrl(eventId));
  await setEventStatus(eventId, "processing", { stt_id: sttId, error: null });
}

/** A recording that is still being written out after this long is not coming back. Then it can be tried again. */
const TRANSCRIPT_MS = 2 * 3600 * 1000;

/** Moves a processing event forward if the transcription has finished. */
async function advanceEvent(event: any): Promise<void> {
  if (event.status === "processing" && !event.stt_id) {
    if (Date.now() - new Date(event.status_changed_at).getTime() > 5 * 60 * 1000) {
      await failEvent(event.id, new Error("the transcription did not start within 5 minutes"));
    }
    return;
  }
  if (event.status === "processing" && event.stt_id) {
    const late = Date.now() - new Date(event.status_changed_at).getTime() > TRANSCRIPT_MS;
    let stt = await getTranscription(event.stt_id);
    // One short trouble of the service does not fail a recording that is finished there.
    if (late && stt.unanswered) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      stt = await getTranscription(event.stt_id);
    }
    if (stt.status === "error") {
      // Another copy can help, and so can another try: the service says this of some of its own trouble as well.
      const silent = /not appear to contain audio|no spoken audio/i.test(stt.error ?? "");
      await failEvent(event.id, silent ? new PipelineError(NO_SPEECH) : new Error(`the transcription failed: ${stt.error ?? "no detail"}`), event.stt_id);
      return;
    }
    if (stt.status !== "completed") {
      // Not one that another page has just found finished.
      if (late) await failEvent(event.id, new Error("the transcription did not finish within two hours"), event.stt_id);
      return;
    }
    const claimed = wrote(
      await db()
        .from("events")
        .update({ status: "extracting", status_changed_at: new Date().toISOString(), duration_sec: stt.durationSec ?? event.duration_sec })
        .eq("id", event.id)
        .eq("status", "processing")
        .select("id"),
    ) as any[];
    if (claimed.length === 0) return;
    try {
      if (!stt.lines || stt.lines.length === 0) throw new PipelineError(NO_SPEECH);
      await insertLines(event.id, stt.lines);
      await runExtraction(event.id);
    } catch (err) {
      await failEvent(event.id, err);
    }
    return;
  }
  if (event.status === "extracting") {
    const age = Date.now() - new Date(event.status_changed_at).getTime();
    // Longer than any run can last, as with a draft.
    if (age < 6 * 60 * 1000) return;
    const claimed = wrote(
      await db()
        .from("events")
        .update({ status_changed_at: new Date().toISOString() })
        .eq("id", event.id)
        .eq("status", "extracting")
        .eq("status_changed_at", event.status_changed_at)
        .select("id"),
    ) as any[];
    if (claimed.length === 0) return;
    try {
      const lines = q(await db().from("transcript_lines").select("id").eq("event_id", event.id).limit(1)) as any[];
      if (lines.length) {
        await runExtraction(event.id);
      } else if (event.raw_text) {
        await processText(event.id, event.raw_text);
      } else {
        // The background read never finished. Fail it so it can be tried again.
        throw new Error("the background read never finished");
      }
    } catch (err) {
      await failEvent(event.id, err);
    }
  }
}

/** Reads a conversation from what is stored of it: its lines, else its recording, its text or its file. */
async function readAgain(event: { id: string; audio_path: string | null; raw_text: string | null; source_path: string | null }): Promise<void> {
  const lines = q(await db().from("transcript_lines").select("id").eq("event_id", event.id).limit(1)) as any[];
  if (lines.length) {
    await setEventStatus(event.id, "extracting", { error: null });
    await runExtraction(event.id);
  } else if (event.audio_path) {
    await startAudio(event.id, event.audio_path);
  } else if (event.raw_text) {
    await setEventStatus(event.id, "extracting", { error: null });
    await processText(event.id, event.raw_text);
  } else if (event.source_path) {
    // A screenshot thread or an uploaded file that could not be read the first time.
    const kept = await screenshotsOf(event.id);
    // The first picture alone would pass for the whole of it.
    if (!kept && IMAGE.test(event.source_path)) throw new PipelineError(FILE_MISSING);
    const images = kept?.length ? kept : IMAGE.test(event.source_path) ? [event.source_path] : [];
    await setEventStatus(event.id, "extracting", { error: null });
    await ingestSource(event.id, images.length ? { imagePaths: images } : { filePath: event.source_path });
  } else {
    throw new PipelineError(FILE_MISSING);
  }
}

const MOVED = "event.move";
/** The client this person last moved a conversation to. */
async function movedTo(p: Profile, eventId: string): Promise<string | null> {
  const [last] = q(await db().from("audit_log").select("actor_id,detail").eq("action", MOVED).eq("object_id", eventId).order("at", { ascending: false }).limit(1)) as { actor_id: string | null; detail: { to?: string } | null }[];
  return last?.actor_id === p.id ? last.detail?.to ?? null : null;
}

/** The screenshots a conversation was read from. Its own row names only the first. Null when there is no record of how it was made. */
async function screenshotsOf(eventId: string): Promise<string[] | null> {
  const [made] = q(await db().from("audit_log").select("detail").eq("action", "event.create").eq("object_id", eventId).limit(1)) as { detail: { image_paths?: string[] } | null }[];
  return made ? made.detail?.image_paths ?? [] : null;
}

/** On a note: these older ones stay closed because of it, since the conversation that closed them is open again or gone. */
const CLOSES = "fact.closes";

/**
 * What the notes of a conversation closed after its submit, when the User confirmed one or the VA approved one the User
 * had answered. A price or a day that another note replaced is closed by nothing else, so it needs no record.
 */
async function closedByAnswers(eventId: string): Promise<{ resolved: string[]; dismissed: string[] }> {
  const notes = (await fetchNotes([eventId], "id,verdict,supersedes_id")) as { id: string; verdict: string; supersedes_id: string | null }[];
  const found: { note: string; detail: { resolved?: string[]; dismissed?: string[] } }[] = [];
  for (const r of await logOf(["fact.settle", "fact.answer", "fact.answer_undo"], notes.map((n) => n.id))) {
    const last = found.findLastIndex((x) => x.note === r.object_id);
    if (r.action === "fact.answer_undo") found.splice(last, last < 0 ? 0 : 1);
    // What a no closed was replaced by another conversation, or was the note's own work.
    else found.push({ note: r.object_id, detail: r.detail?.answer === "no" ? {} : (r.detail ?? {}) });
  }
  const taken = (await logOf([CLOSES], notes.map((n) => n.id))).flatMap((r) => (r.detail?.resolved ?? []) as string[]);
  const before = await earlierNotes(notes.filter((n) => ["approved", "edited"].includes(n.verdict)));
  const replaced = (await inParts(before, 100, async (part) => q(await db().from("facts").select("id,section").in("id", part)) as { id: string; section: Section }[])).filter((f) => !OPEN_SECTIONS.includes(f.section));
  return { resolved: [...found.flatMap((x) => x.detail.resolved ?? []), ...taken, ...replaced.map((f) => f.id)], dismissed: found.flatMap((x) => x.detail.dismissed ?? []) };
}

/** The notes that a conversation replaced stand again once it is gone. The open tickets of the client learn of it. */
async function tellStanding(p: Profile, event: { id: string; project_id: string }): Promise<void> {
  const notes = (await everyRow((from, to) => db().from("facts").select("id,statement,supersedes_id,created_at").eq("event_id", event.id).in("verdict", ["pending", "approved", "edited"]).not("supersedes_id", "is", null).order("id").range(from, to))) as { id: string; statement: string; supersedes_id: string; created_at: string }[];
  for (const n of notes) {
    const old = q(await db().from("facts").select("id,statement").in("id", await earlierNotes([n])).in("verdict", ["pending", "approved", "edited"])) as { id: string; statement: string }[];
    for (const f of old) await audit(p, "fact.words", "fact", f.id, { project_id: event.project_id, before_statement: n.statement, statement: f.statement, since: n.created_at });
  }
}

/** Takes back what the submit of a conversation did to the notes and the tickets of its client. */
async function takeSubmitBack(event: { id: string; project_id: string }, said: string): Promise<void> {
  const log = ((await db().from("audit_log").select("detail").eq("action", "event.submit").eq("object_id", event.id).order("at", { ascending: false }).limit(1)).data ?? []) as { detail: { resolved?: string[]; dismissed?: string[]; cancelled?: string[] } | null }[];
  const record = log[0]?.detail;
  let restore: string[];
  if (Array.isArray(record?.resolved)) {
    restore = record.resolved;
  } else {
    // Submitted before this bookkeeping existed: fall back to the facts this event's accepted items replaced.
    const mine = (await fetchNotes([event.id], "verdict,supersedes_id")) as { verdict: string; supersedes_id: string | null }[];
    restore = mine.flatMap((f) => (["approved", "edited"].includes(f.verdict) && f.supersedes_id ? [f.supersedes_id] : []));
  }
  const answered = await closedByAnswers(event.id);
  restore = Array.from(new Set([...restore, ...answered.resolved]));
  if (restore.length) {
    // Leave a fact resolved when another submitted conversation also replaced it, or replaced the note of this one that did.
    const others = [...(await laterNotes(restore))].flatMap(([old, notes]) => notes.filter((n) => n.event_id !== event.id && ["approved", "edited"].includes(n.verdict)).map((n) => ({ ...n, supersedes_id: old })));
    const otherEvents = (await inParts(Array.from(new Set(others.map((o) => o.event_id))), 100, async (part) => q(await db().from("events").select("id").in("id", part).eq("status", "submitted")) as { id: string }[])).map((e) => e.id);
    const kept = others.filter((o) => otherEvents.includes(o.event_id));
    const keep = new Set(kept.map((o) => o.supersedes_id));
    // From now on it is the other one that closes it, so it stands again when that one goes.
    for (const o of kept) await audit(null, CLOSES, "fact", o.id, { resolved: [o.supersedes_id] });
    const back = restore.filter((id) => !keep.has(id));
    await inParts(back, 100, async (part) => wrote(await db().from("facts").update({ resolved_at: null }).in("id", part).select("id")) as { id: string }[]);
  }
  const dismissed = [...(record?.dismissed ?? []), ...answered.dismissed];
  await inParts(dismissed, 100, async (part) => wrote(await db().from("tasks").update({ status: "suggested" }).in("id", part).eq("status", "dismissed").select("id")) as { id: string }[]);
  if (record?.cancelled?.length) {
    const again = await inParts(record.cancelled, 100, async (part) => wrote(await db().from("tasks").update({ status: "received" }).in("id", part).eq("status", "cancelled").select("id")) as { id: string }[]);
    for (const t of again) await systemMessage(t.id, said);
  }
  wrote(await db().from("tasks").delete().eq("origin_event_id", event.id).eq("status", "suggested").select("id"));
  const notes = (await fetchNotes([event.id], "id")) as { id: string }[];
  await settleNotes(event.project_id, notes.map((f) => f.id));
}

/* ---------- A conversation that leaves its client ---------- */

type OldNote = { id: string; tag: string | null; supersedes_id: string | null };
/** What becomes of the tickets of a conversation that leaves its client. */
interface Leaving {
  /** Nobody has begun on these. */
  gone: string[];
  /** Of these, the open requests the product made from the conversation. */
  open: string[];
  /** Of these, every open request, also one the User sent. */
  asked: string[];
  /** Cancelled after somebody had begun. What was written there belongs to the conversation. */
  history: Task[];
  /** A later conversation of the same client made the promise anew, so its ticket stays there. */
  staying: { id: string; event_id: string }[];
}

/** Why a conversation cannot leave a ticket, with the way on. hers: the User can cancel it, because only messages or files are on it. */
interface Hold {
  why: string;
  hers?: boolean;
}

/** What a person has done on each of these tickets, by ticket. One nobody has touched is not in the answer. */
async function holding(p: Profile, event: { agent_id?: string; project_id: string }, tickets: Task[]): Promise<Map<string, Hold>> {
  if (tickets.length === 0) return new Map();
  const ids = tickets.map((t) => t.id);
  const [drafts, files, messages] = await Promise.all([
    inParts(ids, 100, async (part) => q(await db().from("task_drafts").select("task_id").in("task_id", part).not("edited_at", "is", null)) as { task_id: string }[]),
    everyOf<{ task_id: string; kind: string }>(ids, (part) => db().from("files").select("task_id,kind").in("task_id", part).order("id"), unread),
    everyOf<{ task_id: string }>(ids, (part) => db().from("task_messages").select("task_id").in("task_id", part).neq("sender_role", "system").order("id"), unread),
  ]);
  const on = <T extends { task_id: string }>(rows: T[], t: Task) => rows.filter((r) => r.task_id === t.id);
  const way = isStaff(p) ? "Cancel the ticket first." : `Ask ${await assistantOf(event, "Notique")} to cancel it first.`;
  const reason = (t: Task): Hold | null => {
    if (t.status === "delivered") return { why: `"${t.title}" was delivered from this conversation, so it stays here.` };
    const worked = t.eta || t.timer_started_at || Number(t.logged_ms) > 0 || on(drafts, t).length > 0 || on(files, t).some((f) => f.kind === "deliverable");
    // A message or a file of hers is no work yet, also when a question made the ticket wait.
    const what = worked ? null : on(messages, t).length ? "messages" : on(files, t).length ? "files" : null;
    if (what) return { why: `There are ${what} on "${t.title}". Cancel that request first.`, hers: true };
    return worked || ["in_progress", "waiting"].includes(t.status) ? { why: `Work on "${t.title}" has started. ${way}` } : null;
  };
  return new Map(tickets.flatMap((t) => {
    const why = reason(t);
    return why ? [[t.id, why]] : [];
  }));
}

/** Every ticket that has to be cancelled first, in one sentence. The ones the User cannot cancel are for the assistant. */
async function cancelFirst(p: Profile, event: { agent_id?: string; project_id: string }, stops: { title: string; held: Hold }[]): Promise<string> {
  const say = (list: typeof stops, way: string) => {
    const named = list.map((s) => `"${s.title}"`);
    return list.length > 1 ? `${way}: ${named.slice(0, -1).join(", ")} and ${named.at(-1)}.` : (list[0]?.held.why ?? "");
  };
  const [own, begun] = [stops.filter((s) => isStaff(p) || s.held.hers), stops.filter((s) => !isStaff(p) && !s.held.hers)];
  return [say(own, "Cancel these first"), say(begun, begun.length > 1 ? `Ask ${await assistantOf(event, "Notique")} to cancel these first` : "")].filter(Boolean).join(" ");
}

/**
 * Refuses when somebody has begun on tickets that came from this conversation, and names them all. Changes nothing.
 * loose: finished work does not hold it. The ticket stays with what was delivered, and only its link goes. ask: who can do that for the User.
 */
async function ticketsLeaving(p: Profile, event: { id: string; agent_id?: string; project_id: string }, notes: OldNote[], { loose = false, ask = "" }: { loose?: boolean; ask?: string } = {}): Promise<Leaving> {
  const mine = new Set(notes.map((n) => n.id));
  const all = (await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", event.project_id).order("created_at").order("id").range(from, to))) as Task[];
  const held = await heldBy(all.filter((t) => t.origin_event_id === event.id || (t.origin_fact_id && mine.has(t.origin_fact_id))));
  const others = Array.from(new Set(held.flatMap((h) => [...h.notes, ...h.older]))).filter((id) => !mine.has(id));
  const standing = (await inParts(others, 100, async (part) => q(await db().from("facts").select("id,event_id,suggested_task,created_at").in("id", part).neq("verdict", "declined")) as { id: string; event_id: string; suggested_task: unknown; created_at: string }[])).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const why = await holding(p, event, held.map((h) => h.task));
  const out: Leaving = { gone: [], open: [], asked: [], history: [], staying: [] };
  const stops: { title: string; held: Hold }[] = [];
  for (const { task: t, notes: chain, older } of held) {
    const home = standing.findLast((n) => chain.has(n.id)) ?? standing.findLast((n) => older.has(n.id) && n.suggested_task);
    // It came from an earlier conversation and goes back to it.
    if (home && t.origin_event_id !== event.id) continue;
    const closed = t.status === "cancelled" || t.status === "dismissed";
    const reason = why.get(t.id);
    const done = t.status === "delivered";
    if (reason && done && !loose) throw new RpcError(ask ? `"${t.title}" was delivered from this conversation. ${ask}` : reason.why, 409);
    if (reason && !done && !closed) stops.push({ title: t.title, held: reason });
    else if (home) out.staying.push({ id: t.id, event_id: home.event_id });
    else if (reason) {
      if (closed) out.history.push(t);
    } else {
      out.gone.push(t.id);
      if (t.status === "received") out.asked.push(t.id);
      if (t.status === "received" && t.requested_via === "auto" && t.origin_fact_id && mine.has(t.origin_fact_id)) out.open.push(t.id);
    }
  }
  if (stops.length) throw new RpcError(await cancelFirst(p, event, stops), 409);
  return out;
}

/** The notes of a conversation let go of the notes and the tickets of its client. */
async function letGo(p: Profile, event: { id: string; project_id: string; title: string }, notes: OldNote[], newer: NewerNote[], leaving: Leaving, did: Did): Promise<void> {
  const ids = notes.map((n) => n.id);
  await settleNotes(event.project_id, ids, { said: standsAsItWas(p, event.title, did), gone: ids });
  for (const t of leaving.staying) wrote(await db().from("tasks").update({ origin_event_id: t.event_id }).eq("id", t.id).select("id"));
  // Work that began a moment ago stays.
  await inParts(leaving.gone, 100, async (part) => wrote(await db().from("tasks").delete().in("id", part).in("status", ["suggested", "received", "cancelled", "dismissed"]).is("eta", null).select("id")) as { id: string }[]);
  await pointPast(notes, newer);
  // What it had put in doubt is needed after all.
  const open = q(await db().from("tasks").select("id").eq("project_id", event.project_id).in("status", OPEN_WORK)) as { id: string }[];
  for (const [id, title] of await doubtsOn(open.map((t) => t.id))) if (title === event.title) await systemMessage(id, stillNeeded(p, event.title, did));
}

/** The app names a conversation after its client. On another client it takes that name instead. */
export function titleOnClient(title: string, from: string, to: string): string {
  const made = /^(?:Texts with|Recording with|Conversation with|Voice memo about|Note about|Email to) /.exec(title)?.[0];
  return made && title.startsWith(made + from) ? (made + to + title.slice(made.length + from.length)).slice(0, 120) : title;
}

/* ------------------------------------------------------------------ */
/* Shared builders                                                     */
/* ------------------------------------------------------------------ */

async function agentSummaries(p: Profile): Promise<AgentSummary[]> {
  if (p.role === "agent") return [];
  let agents: Profile[];
  if (p.role === "admin") {
    agents = (await everyRow((from, to) => openOnly(db().from("profiles").select("*").eq("role", "agent")).order("name").order("id").range(from, to))) as Profile[];
  } else {
    const links = q(await db().from("assignments").select("agent_id").eq("va_id", p.id)) as { agent_id: string }[];
    if (links.length === 0) return [];
    agents = await everyOf<Profile>(links.map((l) => l.agent_id), (part) => openOnly(db().from("profiles").select("*").in("id", part)).order("name").order("id"), unread);
  }
  if (agents.length === 0) return [];
  const pending = await everyOf<{ agent_id: string }>(agents.map((a) => a.id), (part) => db().from("events").select("agent_id").in("agent_id", part).in("status", ["ready", "in_review"]).order("id"), unread);
  return agents.map((a) => ({
    id: a.id,
    name: a.name,
    company: a.company,
    timezone: a.timezone,
    pending_events: pending.filter((e) => e.agent_id === a.id).length,
  }));
}

/** The VAs who serve this User now. */
const servesNow = async (agentId: string): Promise<Set<string>> => new Set((q(await db().from("assignments").select("va_id").eq("agent_id", agentId)) as { va_id: string }[]).map((a) => a.va_id));

/** Of these people the VAs who do not serve this User any more. An admin never did, so a question of an admin keeps its name. */
async function leftHer(agentId: string, ids: (string | null | undefined)[]): Promise<Set<string>> {
  if (!ids.some(Boolean)) return new Set();
  const serves = await servesNow(agentId);
  const others = [...new Set(ids)].filter((id): id is string => !!id && !serves.has(id));
  const rows = await everyOf<{ id: string; role: string }>(others, (part) => db().from("profiles").select("id,role").in("id", part).order("id"), unread);
  return new Set(rows.filter((r) => r.role === "va").map((r) => r.id));
}

/** Of requests of one User: the first name of the VA who has opened each of them as it is now, while it is not started: since anything on it, or for its client, last changed. One who no longer serves the User is not named. */
async function seenBy(tasks: Task[]): Promise<Map<string, string>> {
  const sent = tasks.filter((t) => t.status === "received");
  if (sent.length === 0) return new Map();
  const serves = await servesNow(sent[0].agent_id);
  const ever = await firstOpened(sent.map((t) => t.id), unread, serves);
  if (ever.size === 0) return new Map();
  const looked = sent.filter((t) => ever.has(t.id));
  const [last, changes] = await Promise.all([lastChanged(looked.map((t) => t.id), unread), changesOn(looked)]);
  for (const t of looked) for (const c of changes.get(t.id) ?? []) last.set(t.id, Math.max(last.get(t.id) ?? 0, Date.parse(c.at)));
  const opened = await firstOpened(looked.map((t) => t.id), unread, serves, last);
  // A day that staff set is the news then, and nothing of the User's was read. What the User wrote or changed since can be.
  const read = [...opened.keys()];
  const [acts, said] = await Promise.all([
    logOf([NEEDED_BY, EDITED], read),
    everyOf<{ task_id: string; created_at: string }>(read, (part) => db().from("task_messages").select("task_id,created_at").in("task_id", part).eq("sender_role", "agent").order("id"), unread),
  ]);
  for (const t of looked) {
    const day = acts.findLast((a) => a.object_id === t.id && a.action === NEEDED_BY);
    const since = [...acts.filter((a) => a.object_id === t.id && a.actor_id === t.agent_id).map((a) => a.at), ...said.filter((m) => m.task_id === t.id).map((m) => m.created_at)];
    if (day?.detail?.needed_by && day.actor_id && day.actor_id !== t.agent_id && !since.some((at) => Date.parse(at) > Date.parse(day.at))) opened.delete(t.id);
  }
  if (opened.size === 0) return new Map();
  const names = await nameMap([...opened.values()].map((o) => o.by));
  return new Map([...opened].flatMap(([id, o]) => { const name = firstName(names[o.by ?? ""]); return name ? [[id, name] as const] : []; }));
}

/** Finished requests stay on the User's home this long. */
const FINISHED_DAYS = 14;

/** Finished requests with an answer, which no longer stand as ready, with who delivered them. By client, the newest first. */
async function finishedFor(tasks: Task[], standing: Set<string>): Promise<Map<string, NonNullable<ProjectListItem["finished"]>>> {
  const done = tasks.filter((t) => t.status === "delivered" && t.agent_feedback && t.delivered_at && daysSince(t.delivered_at) <= FINISHED_DAYS && !standing.has(t.id));
  const acts = await logOf(["task.deliver"], done.map((t) => t.id));
  const actor = new Map(acts.map((a) => [a.object_id, a.actor_id]));
  const names = await nameMap([...actor.values()]);
  const found = new Map<string, NonNullable<ProjectListItem["finished"]>>();
  for (const t of done) found.set(t.project_id, [...(found.get(t.project_id) ?? []), { id: t.id, title: t.title, delivered_at: t.delivered_at as string, by: firstName(names[actor.get(t.id) ?? ""]) }]);
  return found;
}

/** The notes among these conversations, typed since a client was last spoken to, that only name a person: the client's page of the User passes over them for its latest conversation. One that is still being read says nothing yet, and a checked one without notes says nothing. */
async function onlyPeople(events: { id: string; project_id: string; source: string; status: string; occurred_at: string }[]): Promise<Set<string>> {
  const talks = new Map<string, string>();
  for (const e of events) if (e.source !== "note" && e.occurred_at > (talks.get(e.project_id) ?? "")) talks.set(e.project_id, e.occurred_at);
  const typed = events.filter((e) => e.source === "note" && talks.has(e.project_id) && e.occurred_at > (talks.get(e.project_id) as string));
  const facts = await everyOf<{ event_id: string; section: string; verdict: string }>(typed.map((e) => e.id), (part) => db().from("facts").select("event_id,section,verdict").in("event_id", part).neq("verdict", "declined").order("id"), unread);
  // A question that nobody has checked is not on that page.
  const said = facts.filter((f) => f.section !== "questions" || f.verdict !== "pending");
  return new Set(typed.filter((e) => ["processing", "extracting"].includes(e.status) || (e.status === "submitted" && !facts.some((f) => f.event_id === e.id)) || (said.some((f) => f.event_id === e.id) && said.every((f) => f.event_id !== e.id || f.section === "people"))).map((e) => e.id));
}

/** Every client, the past ones too: the lists set those apart by archived_at. forHer: the User reads it herself, so it also says what waits on her, what comes up and what was finished. */
async function projectList(agentId: string, forHer: boolean): Promise<ProjectListItem[]> {
  const projects = (await everyRow((from, to) => db().from("projects").select("*").eq("agent_id", agentId).order("created_at", { ascending: false }).order("id").range(from, to))) as Project[];
  if (projects.length === 0) return [];
  const ids = projects.map((p) => p.id);
  const [events, stored] = await Promise.all([
    everyOf<any>(ids, (part) => db().from("events").select("id,project_id,title,status,source,occurred_at,created_at,settles,error,source_path,audio_path,created_by").in("project_id", part).order("id"), unread),
    everyOf<any>(ids, (part) => db().from("tasks").select("id,project_id,agent_id,status,agent_feedback,title,description,eta,created_at,assigned_at,delivered_at,origin_fact_id,requested_via").in("project_id", part).order("id"), unread),
  ]);
  const tasks = forHer ? await asWaiting(stored, unread) : stored;
  const going = tasks.filter((t) => ["received", "in_progress"].includes(t.status));
  // What the assistant offers first, by client: the one at the top of the client's page, which has the newest first.
  const offer = new Map<string, Task>();
  if (forHer) {
    for (const t of tasks.filter((x) => x.status === "suggested")) {
      const first = offer.get(t.project_id);
      // As text, for the last digits of a second. The rows come by id, so of two from the same moment the first stays.
      if (!first || t.created_at > first.created_at) offer.set(t.project_id, t);
    }
  }
  const settled = new Map<string, string[]>();
  for (const e of events.filter((x) => ["ready", "in_review"].includes(x.status))) for (const id of e.settles ?? []) settled.set(id, [...(settled.get(id) ?? []), e.id]);
  const [promised, doubts, hers, after, coming, passed] = await Promise.all([
    ticketDays([...tasks.filter((t) => OPEN_WORK.includes(t.status)), ...offer.values()]),
    doubtsOn(going.map((t) => t.id), forHer),
    forHer ? waitingOnHer(agentId, projects, tasks, events.filter((e) => e.status === "submitted").map((e) => e.id)) : null,
    forHer ? changesOn(tasks.filter(unused), changedAfterForUser) : null,
    forHer ? comingFor(agentId, projects.filter((p) => !p.is_own && !p.archived_at).map((p) => p.id), settled) : [],
    forHer ? onlyPeople(events) : new Set<string>(),
  ]);
  const notRead = new Map<string, NonNullable<ProjectListItem["not_read"]>>();
  // What she handed in and nobody can read is lost until she adds it again. The rest does not wait on her.
  if (hers) for (const p of projects.filter((x) => !x.archived_at)) {
    const failed = stillUnread(events.filter((e) => e.project_id === p.id)).filter((e) => e.source !== "email");
    const lost = failed.filter((e) => e.created_by === agentId && needsCopy(e));
    // In the order of the client's page, where a press on home marks the first.
    notRead.set(p.id, failed.filter((e) => !lost.includes(e)).sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || Date.parse(b.created_at) - Date.parse(a.created_at)).map((e) => ({ id: e.id, title: e.title, ...(needsCopy(e) ? { unreadable: true as const } : {}) })));
    if (lost.length) hers.waiting.set(p.id, [...(hers.waiting.get(p.id) ?? []), ...lost.map((e): WaitingRow => ({ kind: "unread", id: e.id, text: e.title }))]);
  }
  const finished = hers ? await finishedFor(tasks, new Set([...hers.waiting.values()].flat().map((r) => r.id))) : new Map<string, NonNullable<ProjectListItem["finished"]>>();
  const [kinds, moved, older, seen, met] = await Promise.all([dayKinds(tasks, promised, unread), movedFrom(tasks, promised), etasOlder(tasks, promised), forHer ? seenBy(going) : new Map<string, string>(), metDays(tasks, promised, unread)]);
  // The rows she reads the title of.
  const read = new Set([...going.map((t) => t.id), ...[...offer.values()].map((t) => t.id), ...[...(hers?.waiting.values() ?? [])].flat().flatMap((r) => (["ready", "cancelled", "taken_back"].includes(r.kind) ? [r.id] : [])), ...[...finished.values()].flat().map((t) => t.id)]);
  const struck = hers ? await struckTitles(tasks.filter((t) => read.has(t.id)).map((t) => ({ ...t, promised: promised.get(t.id)?.day ?? null, day_kind: kinds.get(t.id)?.day_kind ?? null, day_first: moved.get(t.id) ?? null })), true) : new Map<string, AmountPart[]>();
  const row = (t: Task) => ({ id: t.id, title: t.title, eta: t.eta ?? null, status: t.status, promised: promised.get(t.id)?.day ?? null, day_kind: kinds.get(t.id)?.day_kind ?? null, day_time: kinds.get(t.id)?.day_time ?? null, day_moved: moved.has(t.id), day_met: met.has(t.id), eta_older: older.has(t.id), is_request: promised.get(t.id)?.request ?? false, description: String(t.description ?? "").split("\n")[0], maybe_dropped: doubts.get(t.id) ?? null, title_parts: struck.get(t.id), ...(seen.has(t.id) ? { seen_by: seen.get(t.id) } : {}) });
  return projects.map((p) => {
    const ev = events.filter((e) => e.project_id === p.id);
    const last = ev.filter((e) => !passed.has(e.id)).map((e) => e.occurred_at).sort().pop() ?? null;
    return {
      ...p,
      event_count: ev.filter((e) => e.status === "submitted").length,
      pending_events: ev.filter((e) => BEING_CHECKED.includes(e.status)).length,
      open_tasks: tasks.filter((t) => t.project_id === p.id && OPEN_WORK.includes(t.status)).length,
      needs_answer: tasks.filter((t) => t.project_id === p.id && t.status === "waiting").length,
      suggested: tasks.filter((t) => t.project_id === p.id && t.status === "suggested").length,
      ...(offer.has(p.id) ? { offer: { title: offer.get(p.id)!.title, title_parts: struck.get(offer.get(p.id)!.id) } } : {}),
      with_assistant: going.filter((t) => t.project_id === p.id).map(row),
      // A failed email is left out: nobody uploaded it, and the VA still sees it in the queue.
      failed_events: stillUnread(ev).filter((e) => e.source !== "email").length,
      ...(hers ? { not_read: notRead.get(p.id) ?? [], waiting: (hers.waiting.get(p.id) ?? []).map((r) => (r.kind === "question" ? { ...r, request: row(tasks.find((t) => t.id === r.id)) } : struck.has(r.id) && r.kind !== "wrote" ? { ...r, title_parts: struck.get(r.id) } : r)).map((r) => (r.kind === "ready" && after?.get(r.id)?.length ? { ...r, changed: true } : r)), to_confirm: hers.confirm.get(p.id) ?? 0, coming: coming.filter((c) => c.project_id === p.id).map((c) => ({ id: c.id, day: c.day, text: c.text, unverified: c.unverified, ...(c.said ? { said: true } : {}) })), finished: (finished.get(p.id) ?? []).map((t) => ({ ...t, title_parts: struck.get(t.id) })) } : {}),
      last_activity: last,
    };
  });
}

async function comingFor(agentId: string, projectIds: string[], settled: Map<string, string[]>) {
  if (projectIds.length === 0) return [];
  const { timezone } = q(await db().from("profiles").select("timezone").eq("id", agentId).single()) as { timezone: string };
  return comingUp({ id: agentId, timezone }, projectIds, settled, new Date(), { replaced: replacedNotes, daysOn: (ids) => daysSet(ids, unread), promisesNow, fail: unread });
}

/**
 * What waits on the User, by client, in the order home shows it: questions, messages she has not opened, work that was
 * taken back, requests that were cancelled, finished work. confirm counts the notes that ask for a yes or no instead of an answer in her words.
 */
async function waitingOnHer(agentId: string, projects: Project[], tasks: Task[], submittedIds: string[]): Promise<{ waiting: Map<string, WaitingRow[]>; confirm: Map<string, number> }> {
  const reviewed = (t: Task) => t.status === "delivered" && !!t.agent_feedback;
  // A question and finished work have a row of their own. One nobody ever sent is no request of hers.
  const quiet = tasks.filter((t) => ["received", "in_progress"].includes(t.status) || reviewed(t) || (t.status === "cancelled" && t.assigned_at));
  const [asked, unopened, notes, bare] = await Promise.all([
    questionsOn(tasks.filter((t) => t.status === "waiting"), agentId),
    unopenedOn(quiet.map((t) => t.id), agentId, unread),
    everyOf<Pick<Fact, "id" | "project_id" | "section" | "statement" | "verified_by" | "created_at">>(submittedIds, (part) => db().from("facts").select("id,project_id,section,statement,verified_by,created_at").in("event_id", part).eq("verdict", "insufficient").is("resolved_at", null).order("id"), unread),
    withoutFile(tasks, projects.filter((p) => p.is_own).map((p) => p.id), unread),
  ]);
  // Nobody is asked about the notes of a past client.
  const past = new Set(projects.filter((p) => p.archived_at).map((p) => p.id));
  const unsure = notes.filter((f) => !past.has(f.project_id)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const [on, askers] = await Promise.all([readOnNotes(unsure.map((f) => f.id), unread), askersOf(unsure)]);
  const names = await nameMap([agentId, ...askers.values(), ...asked.map((a) => a.by), ...[...unopened.values()].map((n) => n.by)]);
  const by = (id: string | null | undefined) => firstName(names[id ?? ""]);
  const left = await leftHer(agentId, [...askers.values(), ...asked.map((a) => a.by)]);
  const asker = (id: string | null | undefined) => ({ by: by(id), ...(left.has(id ?? "") ? { asker_left: true as const } : {}) });
  const waiting = new Map<string, WaitingRow[]>();
  const confirm = new Map<string, number>();
  const add = (projectId: string, row: WaitingRow) => waiting.set(projectId, [...(waiting.get(projectId) ?? []), row]);
  const newest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);
  for (const { task, text, by: id } of asked) add(task.project_id, { kind: "question", id: task.id, text, ...asker(id) });
  for (const f of unsure) {
    const question = on.get(f.id)?.question;
    // An open question of the notes is put to her as on the client page.
    const asks = () => question ?? questionToUser(projects.find((p) => p.id === f.project_id)?.client_name ?? "", f.statement, names[agentId] ?? "");
    if (wantsWords(f, question)) add(f.project_id, { kind: "note", id: f.id, text: firstWords(asks()), ...asker(askers.get(f.id)) });
    else confirm.set(f.project_id, (confirm.get(f.project_id) ?? 0) + 1);
  }
  const news = quiet.flatMap((task) => (unopened.has(task.id) ? [{ task, ...unopened.get(task.id)! }] : [])).sort(newest);
  for (const { task, message, by: id } of news) if (task.status !== "cancelled" && message) add(task.project_id, { kind: "wrote", id: task.id, text: firstWords(message.body), by: by(id) });
  for (const { task, taken, by: id } of news) if (taken && ["received", "in_progress"].includes(task.status)) add(task.project_id, { kind: "taken_back", id: task.id, text: task.title, by: by(id) });
  for (const { task, message, taken, by: id } of news) if (task.status === "cancelled" && !message && !taken) add(task.project_id, { kind: "cancelled", id: task.id, text: task.title, by: by(id) });
  const done = tasks.filter((t) => t.status === "delivered" && !t.agent_feedback).map((task) => ({ task, at: task.delivered_at ?? task.created_at }));
  for (const { task } of done.sort(newest)) add(task.project_id, { kind: "ready", id: task.id, text: task.title, ...(bare.has(task.id) ? { no_file: true } : {}) });
  return { waiting, confirm };
}

/** The requests of her client page, with who wrote on the ones that home says it of, and the ones that were cancelled. One nobody ever sent is no request of hers. */
async function forHerPage(tasks: Task[], project: Project): Promise<{ tasks: Task[]; cancelled: Task[] }> {
  const going = tasks.filter((t) => ["received", "in_progress"].includes(t.status) || (t.status === "delivered" && !!t.agent_feedback));
  const [unopened, off] = await Promise.all([
    unopenedOn(going.map((t) => t.id), project.agent_id, unread),
    everyRow((from, to) => db().from("tasks").select("*").eq("project_id", project.id).eq("status", "cancelled").not("assigned_at", "is", null).order("created_at", { ascending: false }).order("id").range(from, to)),
  ]);
  const cancelled = await decorateTasks(off as Task[]);
  const [names, struck, acts] = await Promise.all([nameMap([...unopened.values()].map((n) => n.by)), struckTitles(cancelled, true), logOf([CANCELLED, WITHDRAWN], cancelled.map((t) => t.id))]);
  const offAt = new Map(acts.map((a) => [a.object_id, a.at]));
  return {
    tasks: tasks.map((t) => (unopened.has(t.id) && !unopened.get(t.id)?.taken ? { ...t, wrote: firstName(names[unopened.get(t.id)?.by ?? ""]) } : t)),
    cancelled: cancelled.map((t) => ({ ...t, ...(struck.has(t.id) ? { title_parts: struck.get(t.id) } : {}), ...(offAt.has(t.id) ? { cancelled_at: offAt.get(t.id) } : {}) })),
  };
}

/** Who put these notes to the User, by note: the VA who wrote the question on it, or else the one who left it open for her. */
async function askersOf(notes: { id: string; verified_by?: string | null }[]): Promise<Map<string, string | null>> {
  const written = await logOf([ASK], notes.map((f) => f.id));
  return new Map(notes.map((f) => [f.id, written.findLast((r) => r.object_id === f.id)?.actor_id ?? f.verified_by ?? null]));
}

/**
 * Of these notes the ones the User was asked about, also after the VA settled them. A question reached the User when the
 * conversation was submitted with it. What she says about a checked note on her own is no answer.
 */
async function askedAbout(notes: Pick<Fact, "id" | "event_id" | "verdict" | "verified_at">[]): Promise<Set<string>> {
  const asked = new Set(notes.filter((f) => f.verdict === "insufficient").map((f) => f.id));
  const rows = await logOf([ASK, "fact.answer"], notes.filter((f) => !asked.has(f.id)).map((f) => f.id));
  for (const r of rows) if (r.action === "fact.answer" && !r.detail?.not_right) asked.add(r.object_id);
  // The VA learned the answer in another way: the question went out before the note was decided.
  const last = new Map(rows.filter((r) => r.action === ASK).map((r) => [r.object_id, r]));
  const left = notes.filter((f) => !asked.has(f.id) && !!last.get(f.id)?.detail?.question);
  const turns = await logOf(["event.submit", "event.reopen"], [...new Set(left.map((f) => f.event_id))]);
  for (const f of left) {
    const [from, to] = [Date.parse(last.get(f.id)?.at ?? ""), Date.parse(f.verified_at ?? "")];
    const own = turns.filter((t) => t.object_id === f.event_id);
    if (own.some((t, n) => t.action === "event.submit" && Date.parse(t.at) < to && !(Date.parse(own[n + 1]?.at ?? "") <= from))) asked.add(f.id);
  }
  return asked;
}

/** What was asked on these waiting tickets and by whom, the question that has waited longest first. */
async function questionsOn(tasks: Task[], agentId: string): Promise<{ task: Task; text: string; at: string; by: string | null }[]> {
  if (tasks.length === 0) return [];
  const [names, messages] = await Promise.all([
    nameMap([agentId]),
    everyOf<Said>(tasks.map((t) => t.id), (part) => db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", part).in("sender_role", ["agent", "va"]).order("created_at", { ascending: false }).order("id"), unread).then((rows) => withAsks(rows, unread)),
  ]);
  return tasks
    .map((task) => {
      const said = messages.filter((m) => m.task_id === task.id);
      const asked = questionIn(said);
      // Nobody can say which message the question is, so none is shown as it.
      if (!asked) return { task, text: "", at: askerIn(said)?.created_at ?? task.created_at, by: askerIn(said)?.sender_id ?? null };
      const lines = withoutGreeting(asked.body, names[agentId] ?? "").split("\n");
      // Of a line that explains first and asks at its end, the sentence that asks.
      const line = lines.find((l) => l.includes("?")) ?? lines[0];
      return { task, text: firstWords(line.split(/(?<=[.!?])\s+(?=[\p{Lu}"\u201c])/u).find((s) => s.includes("?")) ?? line), at: asked.created_at, by: asked.sender_id };
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The day each ticket is wanted by, by ticket: the one of its note, or the one somebody set on it. */
async function ticketDays(tasks: { id: string; origin_fact_id: string | null }[]): Promise<Map<string, TicketDay>> {
  const ids = Array.from(new Set(tasks.map((t) => t.origin_fact_id).filter(Boolean))) as string[];
  const [set, rows] = await Promise.all([
    daysSet(tasks.map((t) => t.id), unread),
    inParts(ids, 150, async (part) => q(await db().from("facts").select("id,section,tag,verdict,follow_up_date").in("id", part)) as (TicketNote & { id: string })[]),
  ]);
  const notes = new Map(rows.map((f) => [f.id, f]));
  return new Map(tasks.map((t) => [t.id, ticketDay(notes.get(t.origin_fact_id ?? ""), set.get(t.id))]));
}

/**
 * Which of these tickets have another day than their promise or request first had. Only a ticket whose first line tells
 * of a change can have moved, so only those are read. A day that moved and moved back is not among them.
 */
/** The requests whose day is not the first one they had, with that first day: the one their instruction was written with. */
async function movedFrom(tasks: Task[], days: Map<string, TicketDay>): Promise<Map<string, string>> {
  const held = await heldBy(tasks.filter((t) => days.get(t.id)?.day && correctionIn(t.description ?? "")));
  if (held.length === 0) return new Map();
  const ids = Array.from(new Set(held.flatMap((h) => [...h.notes])));
  const [facts, byHand] = await Promise.all([
    inParts(ids, 150, async (part) => q(await db().from("facts").select("id,section,statement,verdict,follow_up_date,created_at").in("id", part)) as PromiseRow[]),
    logOf(BY_HAND, [...ids, ...held.map((h) => h.task.id)]),
  ]);
  const { acts, arrived } = actsIn(byHand, {});
  return new Map(held.flatMap((h) => {
    const first = chainOf(h.first, h.notes, facts, arrived).find((n) => n.day);
    const set = acts.find((a) => a.day && (a.note ? h.notes.has(a.note) : a.ticket === h.task.id));
    const day = first && (!set || first.at <= set.at) ? first.day : set?.day;
    return day && day !== days.get(h.task.id)?.day ? [[h.task.id, day] as const] : [];
  }));
}

/** Which of these tickets have an ETA that was given before their day became the one they have now. */
async function etasOlder(tasks: { id: string; eta: string | null; status: string }[], days: Map<string, TicketDay>): Promise<Set<string>> {
  const given = tasks.filter((t) => t.eta && OPEN_WORK.includes(t.status) && days.get(t.id)?.day);
  return given.length ? olderEtas(await logOf(["task.eta"], given.map((t) => t.id)), days) : new Set();
}

/** The day a screen sent for a ticket: a day, null for none, or undefined when it sent nothing. */
const neededIn = (args: any) => sentDay({ ...("needed_by" in args ? { follow_up_date: args.needed_by } : {}) });

/** The hour a screen sent with that day: "3 PM", null for none, or undefined when it sent nothing. */
function neededTimeIn(args: any): string | null | undefined {
  if (!("needed_time" in args)) return undefined;
  const hour = hourSaid(args.needed_time);
  if (hour === undefined) throw new RpcError("Choose an hour.");
  return hour;
}

/** Keeps the day somebody set on a ticket, or, with nobody's name, the one settleTickets found. It has to be on record before the call answers, or it would be lost silently. */
async function setNeededBy(p: Profile | null, taskId: string, detail: { needed_by: string | null; before?: string | null; /** Its hour, as the lists say it. */ needed_time?: string | null; /** The day is the one it had. */ hour_only?: true } | { follows_note: true }) {
  wrote(await db().from("audit_log").insert({ actor_id: p?.id ?? null, action: NEEDED_BY, object_type: "task", object_id: taskId, detail }).select("id"));
}

/**
 * Somebody set the day on a ticket itself. As long as its promise or request can still change, the note gets that day
 * too, so the client page, Verify and the lists say one thing. Answers the tickets of that note, or just this one.
 */
async function dayToNote(p: Profile, task: Task, day: string | null): Promise<Task[]> {
  if (!task.origin_fact_id) return [task];
  const [note] = q(await db().from("facts").select("id,event_id,section,tag,verdict,follow_up_date").eq("id", task.origin_fact_id)) as (TicketNote & { id: string; event_id: string })[];
  if (!note || note.section !== "next_steps" || !isWork(note.tag) || note.verdict === "declined") return [task];
  const [event] = q(await db().from("events").select("status").eq("id", note.event_id)) as { status: string }[];
  if (!event || !["ready", "in_review"].includes(event.status)) return [task];
  const saved = await db().from("facts").update({ follow_up_date: day }).eq("id", note.id).select("id");
  // Submitted while this was on its way. Then the day stands on the ticket, and the lists read it there.
  if (saved.error?.message.includes("EVENT_LOCKED")) return [task];
  wrote(saved);
  await audit(p, "fact.day", "fact", note.id, { day, before: note.follow_up_date ?? null, only: true, same: false });
  return q(await db().from("tasks").select("*").eq("origin_fact_id", note.id).in("status", [...OPEN_WORK, "suggested"])) as Task[];
}

/** Notes with what kind of day the one they have themselves is. */
async function withDayKind<T extends Fact>(notes: T[]): Promise<T[]> {
  const kinds = await noteKinds(notes, unread);
  return notes.map((f) => ({ ...f, day_kind: kinds.get(f.id)?.day_kind ?? null, day_time: kinds.get(f.id)?.day_time ?? null }));
}

/** Notes with the day their ticket shows. A promise has one day, in every conversation that made it. One that was thrown out keeps its own. */
function withTicketDay<T extends { id: string; section: string; tag?: string | null; verdict?: string; follow_up_date?: string | null }>(notes: T[], tasks: Task[], held: Held[]): T[] {
  const rank = (t: Task) => (t.status === "delivered" ? 1 : 0);
  const days = new Map([...tasks].filter((t) => t.status !== "cancelled" && t.status !== "dismissed").sort((a, b) => rank(b) - rank(a)).flatMap((t) => [...(held.find((h) => h.task.id === t.id)?.notes ?? [])].map((id) => [id, { follow_up_date: t.promised ?? null, day_kind: t.day_kind ?? null, day_time: t.day_time ?? null }] as const)));
  return notes.map((f) => (f.section === "next_steps" && isWork(f.tag) && f.verdict !== "declined" ? { ...f, ...days.get(f.id) } : f));
}

/** Whether the day at the head of this request was moved and its own words name no day it could be: "Tell them the day and the hour". */
function onlyNeeded(t: Task): boolean {
  const read = t.created_at.slice(0, 10);
  const days = saidDays((correctionIn(t.description)?.match(/ changed the day from (.+)$/)?.[1] ?? "").replace(/ to (?=[A-Z][a-z]+day, )/, "\n"), read) ?? [];
  return days.length > 0 && !days.some((d) => namesDay(`${t.title}\n${withoutCorrection(t.description)}`, d.day)) && !t.origin_fact_id;
}

async function decorateTasks(tasks: Task[], /** For the User's own page. */ hers = false): Promise<Task[]> {
  if (tasks.length === 0) return [];
  // The ids travel in the address of the request, so a long list is read in parts.
  if (tasks.length > 150) return (await Promise.all([decorateTasks(tasks.slice(0, 150), hers), decorateTasks(tasks.slice(150), hers)])).flat();
  const projectIds = Array.from(new Set(tasks.map((t) => t.project_id)));
  const eventIds = Array.from(new Set(tasks.map((t) => t.origin_event_id).filter(Boolean))) as string[];
  const [projectRows, eventRows, promised, doubts] = await Promise.all([
    db().from("projects").select("id,client_name,is_own").in("id", projectIds),
    eventIds.length ? db().from("events").select("id,title").in("id", eventIds) : null,
    ticketDays(tasks),
    doubtsOn(tasks.filter((t) => OPEN_WORK.includes(t.status)).map((t) => t.id), hers),
  ]);
  const [projects, events] = [q(projectRows) as any[], eventRows ? (q(eventRows) as any[]) : []];
  const [kinds, moved, older, met, bare] = await Promise.all([dayKinds(tasks, promised, unread), movedFrom(tasks, promised), etasOlder(tasks, promised), metDays(tasks, promised, unread), withoutFile(tasks, projects.filter((p) => p.is_own).map((p) => p.id), unread)]);
  return tasks.map((t) => ({
    ...t,
    ...(bare.has(t.id) ? { no_file: true } : {}),
    eta_older: older.has(t.id),
    promised: promised.get(t.id)?.day ?? null,
    day_kind: kinds.get(t.id)?.day_kind ?? null,
    day_time: kinds.get(t.id)?.day_time ?? null,
    day_moved: moved.has(t.id),
    day_met: met.has(t.id),
    day_first: moved.get(t.id) ?? null,
    is_request: promised.get(t.id)?.request ?? false,
    ...(promised.get(t.id)?.request && kinds.get(t.id)?.day_kind === "by" && onlyNeeded(t) ? { only_needed: true } : {}),
    maybe_dropped: doubts.get(t.id) ?? null,
    logged_ms: Number(t.logged_ms),
    project_name: clientOf(projects.find((p) => p.id === t.project_id)),
    origin_event_title: events.find((e) => e.id === t.origin_event_id)?.title ?? null,
  }));
}

/**
 * How far the VA had read when acting on a ticket. seen is the id of the newest message on the screen, null for an
 * empty thread. A screen that does not send it clears everything written before. One that is not in the thread clears nothing.
 */
async function readTo(taskId: string, args: any): Promise<{ up_to?: string | null }> {
  if (args.seen === undefined) return {};
  const id = typeof args.seen === "string" && /^[0-9a-f-]{36}$/i.test(args.seen) ? args.seen : null;
  if (!id) return { up_to: null };
  const [last] = q(await db().from("task_messages").select("created_at").eq("id", id).eq("task_id", taskId)) as { created_at: string }[];
  return { up_to: last?.created_at ?? null };
}

/** Tickets with what the User wrote on them that still waits for a VA. For the VA's lists only. */
async function withNewMessages(tasks: Task[]): Promise<Task[]> {
  const open = tasks.filter((t) => t.status === "delivered" || OPEN_WORK.includes(t.status));
  const found = await newMessagesOn(open.map((t) => t.id), unread);
  return tasks.map((t) => ({ ...t, new_message: asNew(found.get(t.id)) }));
}

/** shown: which of the names the reader may see. */
async function decorateFiles(files: any[]): Promise<FileRow[]> {
  const names = await nameMap(files.map((f) => f.uploaded_by));
  return files.map((f) => ({ ...f, uploaded_by_name: f.uploaded_by ? names[f.uploaded_by] ?? null : null }));
}

/**
 * The User's files, each delivered one with who delivered it: the first delivery of its ticket after it was saved.
 * Of a request that was delivered again only the files of the latest delivery are here. The request keeps the earlier ones.
 */
async function latestDelivered(files: FileRow[]): Promise<FileRow[]> {
  const work = files.filter((f) => f.kind === "deliverable" && f.task_id);
  const acts = await logOf(["task.deliver"], Array.from(new Set(work.map((f) => f.task_id as string))));
  const by = new Map(work.map((f) => [f.id, acts.find((a) => a.object_id === f.task_id && Date.parse(a.at) >= Date.parse(f.created_at))]));
  const names = await nameMap([...by.values()].map((a) => a?.actor_id ?? null));
  const latest = new Set(ofLatest(work, acts));
  return files.filter((f) => !by.has(f.id) || latest.has(f)).map((f) => (by.has(f.id) ? { ...f, delivered_by: names[by.get(f.id)?.actor_id ?? ""] ?? null } : f));
}

/** Of the delivered files of these tickets those of the latest delivery of each. A file went out with the first delivery after it was saved. */
function ofLatest<T extends { task_id: string | null; created_at: string }>(files: T[], acts: { object_id: string; at: string }[]): T[] {
  const went = new Map(files.map((f) => [f, acts.find((a) => a.object_id === f.task_id && Date.parse(a.at) >= Date.parse(f.created_at))?.at]));
  return files.filter((f) => !files.some((o) => o.task_id === f.task_id && (went.get(o) ?? "") > (went.get(f) ?? "9")));
}

/**
 * A create request that is sent twice (a lost response, a double click, a retry) returns the row the first one made.
 * Looks for an identical row from the same person in the last 30 seconds.
 */
async function recentTwin<T>(table: string, match: Record<string, unknown>): Promise<T | null> {
  let query = db().from(table).select("*").gte("created_at", new Date(Date.now() - 30000).toISOString());
  for (const [k, v] of Object.entries(match)) query = v === null ? query.is(k, null) : query.eq(k, v as string);
  const res = await query.order("created_at", { ascending: false }).limit(1);
  return ((res.data ?? [])[0] as T | undefined) ?? null;
}

/** The id a form made for what it sends (lib/client/tries.ts). A page from before that sends none. */
const triedId = (v: unknown): string => (typeof v === "string" && UUID.test(v) ? v : randomUUID());

/** The id that comes after this one, always the same. */
const nextId = (id: string): string => createHash("sha256").update(id.toLowerCase()).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-5$3-8$4-$5");

/** The row that the first try with this id made. `match` says whose it has to be, so an id never opens the row of somebody else. */
async function sentBefore<T>(table: string, id: string, match: Record<string, string | null>): Promise<T | null> {
  let query = db().from(table).select("*").eq("id", id);
  for (const [k, v] of Object.entries(match)) query = v === null ? query.is(k, null) : query.eq(k, v);
  return q(await query.maybeSingle()) as T | null;
}

/** The first try was still on its way and has written its row since: null when this write failed for another reason. */
const wroteBefore = async <T>(res: { error: { code?: string } | null }, table: string, id: string, match: Record<string, string | null>): Promise<T | null> => (res.error?.code === "23505" ? sentBefore<T>(table, id, match) : null);

/** Whether a request was made with these files. One whose making is not on record yet counts as the same. */
async function sameFiles(taskId: string, files: string | null): Promise<boolean> {
  const [made] = q(await db().from("audit_log").select("detail").eq("action", "task.create").eq("object_id", taskId).limit(1)) as { detail: { files?: string } | null }[];
  return !made || (made.detail?.files ?? null) === files;
}

/* ---------- Watches ---------- */

/** Null when the table is missing, so the rest of the product keeps working before the migration is applied. */
async function projectWatches(projectId: string, forAgent: boolean): Promise<Watch[] | null> {
  const res = await db().from("watches").select("*").eq("project_id", projectId).neq("status", "closed").order("created_at", { ascending: false });
  if (res.error) return null;
  const rows = ((res.data ?? []) as Watch[]).map(plainWatch);
  // Users see what is being watched and whether it happened. The finding, sources, notes and draft are unreviewed and stay with the VA.
  return forAgent ? rows.filter((w) => w.status !== "paused").map((w) => ({ ...w, note: null, last_result: null })) : rows;
}

/** A watch with a reason a person can read when its last check did not work. */
function plainWatch(w: Watch): Watch {
  return w.last_result?.error ? { ...w, last_result: { ...w.last_result, error: watchProblem(w.last_result.error) ?? undefined } } : w;
}

function watchesMissing(error: unknown): RpcError {
  logDetail("watches", error);
  return new RpcError(NOT_SET_UP, 503);
}

/**
 * Checks one watch against the live web. When the condition is newly met it opens a ticket
 * with what was found and a drafted client note, for the VA to review and deliver.
 */
async function runWatch(watch: Watch, actor: Profile | null): Promise<Watch> {
  const now = new Date().toISOString();
  let result: Watch["last_result"];
  try {
    const { timezone } = q(await db().from("profiles").select("timezone").eq("id", watch.agent_id).single()) as { timezone: string };
    const r = await checkCondition(watch.condition, timezone);
    result = { met: r.met, summary: r.summary, sources: r.sources };
  } catch (err) {
    logDetail(`check of watch ${watch.id} failed`, err);
    const failed = { met: false, summary: watch.last_result?.summary ?? "", sources: watch.last_result?.sources ?? [], error: watchProblem(err instanceof Error ? err.message : null) ?? CHECK_FAILED };
    const kept = wrote(await db().from("watches").update({ last_checked_at: now, last_result: failed }).eq("id", watch.id).eq("status", watch.status).select("*")) as Watch[];
    return kept[0] ?? watch;
  }
  const patch: Record<string, unknown> = { last_checked_at: now, last_result: result };
  if (result.met && watch.status === "active") {
    // Claim it first so two checks running together cannot open two tickets.
    const claimed = wrote(await db().from("watches").update({ ...patch, status: "met", met_at: now }).eq("id", watch.id).eq("status", "active").select("*")) as Watch[];
    if (claimed.length === 0) return q(await db().from("watches").select("*").eq("id", watch.id).single()) as Watch;
    try {
      const project = q(await db().from("projects").select("*").eq("id", watch.project_id).single()) as Project;
      const submitted = (await everyRow((from, to) => db().from("events").select("id").eq("project_id", project.id).eq("status", "submitted").order("id").range(from, to))) as { id: string }[];
      const facts = submitted.length
        ? await newestIn<{ section: string; statement: string; created_at: string }>(submitted.map((e) => e.id), 40, (part) => db().from("facts").select("section,statement,created_at").eq("project_id", project.id).in("event_id", part).in("verdict", ["approved", "edited"]).is("resolved_at", null))
        : [];
      // The draft is a convenience. It must never hold up the ticket, so it gets a short time limit.
      const draft = await Promise.race([
        draftFollowUp({ clientName: project.client_name, condition: watch.condition, finding: result.summary, note: watch.note, facts: facts.map((f) => `${f.section}: ${f.statement}`) }).catch(() => ""),
        new Promise<string>((resolve) => setTimeout(() => resolve(""), 45000)),
      ]);
      // The user can read this ticket, so it only says what happened. The unreviewed finding and draft stay on the watch for the VA.
      const assistant = await assistantOf({ agent_id: project.agent_id, project_id: project.id }, "");
      const description = `This happened: ${watch.condition.replace(/[.\s]+$/, "")}.${assistant ? ` ${assistant} is preparing a follow-up.` : ""}`.slice(0, 2000);
      const task = wrote(
        await db()
          .from("tasks")
          .insert({ project_id: project.id, agent_id: project.agent_id, title: cutTitle(`Follow up: ${watch.condition}`), description, category: "Follow-up draft", status: "received", requested_via: "watch", assigned_at: now, created_by: actor?.id ?? null })
          .select("*")
          .single(),
      ) as Task;
      await systemMessage(task.id, "Something you were watching for happened.");
      await audit(actor, "watch.met", "watch", watch.id, { task_id: task.id });
      return wrote(await db().from("watches").update({ task_id: task.id, last_result: { ...result, draft } }).eq("id", watch.id).select("*").single()) as Watch;
    } catch (err) {
      // Without a ticket nobody would act on it. Put the watch back so the next check tries again.
      await db().from("watches").update({ status: "active", met_at: null }).eq("id", watch.id).eq("status", "met").is("task_id", null);
      throw err;
    }
  }
  // A slow check must not overwrite the state of a watch that was changed or met in the meantime.
  const saved = wrote(await db().from("watches").update(patch).eq("id", watch.id).eq("status", watch.status).select("*")) as Watch[];
  return saved[0] ?? (q(await db().from("watches").select("*").eq("id", watch.id).single()) as Watch);
}

/** The longest one watch can take: two tries of 90 seconds, 45 for the draft, and the database. */
const WATCH_MS = 230000;

/**
 * Daily job: checks every active watch that has not been checked in the last 20 hours. ends: when the job is cut off.
 * A watch that is cut off is lost for the day, or stays met without a ticket, so none starts that could be.
 */
export async function runDueWatches(ends: number): Promise<{ checked: number; met: number; skipped: number; /** Of the checked ones, those whose check did not work. */ failed: number }> {
  const cutoff = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
  const res = await ofOpenUsers(db().from("watches").select("*,profiles!watches_agent_id_fkey!inner(closed_at)").eq("status", "active")).or(`last_checked_at.is.null,last_checked_at.lt.${cutoff}`).order("last_checked_at", { ascending: true, nullsFirst: true }).limit(60);
  if (res.error) throw watchesMissing(res.error);
  const rows = (res.data ?? []) as Watch[];
  let checked = 0;
  let met = 0;
  let failed = 0;
  for (const w of rows) {
    if (ends - Date.now() < WATCH_MS) break;
    // Claim before the paid search, so overlapping runs do not check the same watch twice.
    let claim = db().from("watches").update({ last_checked_at: new Date().toISOString() }).eq("id", w.id).eq("status", "active");
    claim = w.last_checked_at ? claim.eq("last_checked_at", w.last_checked_at) : claim.is("last_checked_at", null);
    const got = await claim.select("id");
    if (got.error || (got.data ?? []).length === 0) continue;
    const after = await runWatch(w, null).catch(() => null);
    checked += 1;
    if (after?.status === "met") met += 1;
    if (!after || after.last_result?.error) failed += 1;
  }
  return { checked, met, skipped: rows.length - checked, failed };
}

/** Daily job: moves along uploads that nobody was watching, so a finished transcription is not left waiting for someone to open a page. */
export async function reconcileEvents(): Promise<{ advanced: number }> {
  const started = Date.now();
  const rows = q(await db().from("events").select("*").in("status", ["processing", "extracting"]).order("status_changed_at", { ascending: true }).limit(40)) as any[];
  let advanced = 0;
  for (const event of rows) {
    if (Date.now() - started > 120000) break;
    try {
      await advanceEvent(event);
      advanced += 1;
    } catch (err) {
      await failEvent(event.id, err).catch(() => {});
    }
  }
  return { advanced };
}

async function loadWatch(p: Profile, watchId: unknown): Promise<Watch> {
  const res = await db().from("watches").select("*").eq("id", uid(watchId, "Watch", "This watch no longer exists.")).maybeSingle();
  if (res.error) throw watchesMissing(res.error);
  if (!res.data) throw new RpcError("This watch no longer exists.", 404);
  await assertAgentAccess(p, (res.data as Watch).agent_id);
  return res.data as Watch;
}

/* ---------- Reaching the user ---------- */

/** Sends on the given channels and records every attempt. Never throws: a failed notice must not break the action behind it. */
async function reachUser(agentId: string, kind: string, want: ReachChannel, subject: string, body: string, actor: Profile | null): Promise<{ sent: string[]; failed: string[] }> {
  const sent: string[] = [];
  const failed: string[] = [];
  if (want === "off") return { sent, failed };
  const reach = await reachFor(agentId).catch(() => null);
  if (!reach) return { sent, failed };
  const jobs: { channel: "email" | "sms"; to: string | null; ok: boolean; run: () => Promise<void> }[] = [];
  if (want === "email" || want === "both") jobs.push({ channel: "email", to: reach.emailTo, ok: reach.email, run: () => sendEmail(reach.emailTo as string, subject, body) });
  if (want === "sms" || want === "both") jobs.push({ channel: "sms", to: reach.smsTo, ok: reach.sms, run: () => sendSms(reach.smsTo as string, body) });
  for (const job of jobs) {
    if (!job.ok || !job.to) {
      failed.push(job.channel);
      continue;
    }
    let error: string | null = null;
    try {
      await job.run();
      sent.push(job.channel);
    } catch (err) {
      error = (err as Error).message.slice(0, 300);
      failed.push(job.channel);
    }
    await db().from("notifications").insert({ agent_id: agentId, kind, channel: job.channel, recipient: job.to, subject: job.channel === "email" ? subject : null, body, status: error ? "failed" : "sent", error, sent_by: actor?.id ?? null });
  }
  return { sent, failed };
}

/**
 * Puts a notice to the User in the queue, and sends it from here once its two minutes are over. The night, and a
 * function that ends before, leave it to the job. False when nothing can reach her. Never throws: a failed notice must
 * not break the action behind it.
 */
async function notify(notice: NewNotice): Promise<boolean> {
  const at = await queueNotice(notice).catch(() => null);
  if (!at) return false;
  const wait = at.getTime() - Date.now();
  if (wait <= WAIT_MS) {
    try {
      after(async () => {
        await new Promise((done) => setTimeout(done, wait + 50));
        await sendDue(notice.agent_id).catch((err) => logDetail("notice not sent", err));
      });
    } catch {
      /* Outside a request the job sends it. */
    }
  }
  return true;
}

/**
 * What a message does beside standing in the thread: a question makes the ticket wait, an answer ends that, and the User
 * is told of what a VA wrote. again: the message was found there already. Then only what the first try did not get to is
 * done, and nothing once somebody wrote after it or worked on.
 */
async function afterMessage(p: Profile, task: Task, m: TaskMessage, ask: boolean, again: boolean): Promise<void> {
  // The words are kept by now, and a page that reads them again offers no second press. So a write that fails is tried twice.
  const move = async (from: string, patch: Record<string, unknown>) => {
    const write = () => db().from("tasks").update(patch).eq("id", task.id).eq("status", from).select("id");
    const res = await write();
    return (wrote(res.error ? await write() : res) as { id: string }[]).length > 0;
  };
  if (again) {
    if (["cancelled", "dismissed", "suggested"].includes(task.status)) return;
    const [last] = q(await db().from("task_messages").select("id").eq("task_id", task.id).neq("sender_role", "system").order("created_at", { ascending: false }).limit(1)) as { id: string }[];
    if (last?.id !== m.id) return;
  }
  if (m.sender_role !== "va") {
    if (task.status === "waiting") await move("waiting", { status: "in_progress" });
    return;
  }
  const asks = ask && OPEN_WORK.includes(task.status);
  const since = async (table: "audit_log" | "notifications" | "files", of: string, at: string, column: string, values: string[]) => !!(q(await db().from(table).select("id").eq(of, task.id).in(column, values).gte(at, m.created_at).limit(1)) as unknown[]).length;
  // Answered by a file, opened again or delivered since.
  if (again && ((await since("files", "task_id", "created_at", "kind", ["attachment"])) || (await since("audit_log", "object_id", "at", "action", [REOPENED, "task.deliver"])))) return;
  // The timer takes a ticket out of waiting. One that was started since does not stop for a question that had made it wait.
  if (asks && task.status !== "waiting" && !(again && (await since("audit_log", "object_id", "at", "action", [STARTED])))) {
    const pause = pauseTimerPatch(task);
    if (await move(task.status, { status: "waiting", ...pause })) await logTime(p, task, pause.logged_ms);
  }
  if (again && (await since("notifications", "task_id", "created_at", "kind", ["question", "message"]))) return;
  await notify({ agent_id: task.agent_id, kind: asks ? "question" : "message", by: p.id, task_id: task.id, text: m.body });
}

/** The open notes that come up by today, five at most. The day set on the ticket of a note counts before the one the note has. */
export async function dueFollowUps(eventIds: string[], tasks: { id: string; origin_fact_id: string | null }[], today: string): Promise<{ statement: string; project_id: string }[]> {
  const [days, held] = [await ticketDays(tasks), await heldBy(tasks as Task[])];
  const moved = new Map(held.flatMap((h) => [...h.notes].map((id) => [id, days.get(h.task.id)?.day ?? null] as const)));
  type Due = { id: string; statement: string; project_id: string; event_id: string };
  const notes = () => db().from("facts").select("id,statement,project_id,event_id,follow_up_date").in("verdict", ["approved", "edited"]).is("resolved_at", null);
  const early = [...moved].filter(([, day]) => day && day <= today).map(([id]) => id);
  const due = await inParts(eventIds, 100, async (part) => q(await notes().in("event_id", part).lte("follow_up_date", today).limit(100)) as Due[]);
  const more = (await inParts(early, 100, async (part) => q(await notes().in("id", part)) as Due[])).filter((f) => eventIds.includes(f.event_id));
  return [...due.filter((f) => !moved.has(f.id)), ...more].slice(0, 5);
}

/**
 * Morning brief, built only from verified facts and ticket states. No AI text, so it can go out without review.
 * Sent at most once a day per user, and only when there is something to say.
 */
export async function sendMorningBriefs(): Promise<{ sent: number; skipped: number; /** Users whose brief could not be made. One that was refused on its way is a failed row in notifications. */ failed: number }> {
  const res = await db().from("contact_prefs").select("agent_id,brief").neq("brief", "off");
  if (res.error) throw unread(res.error);
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of (res.data ?? []) as { agent_id: string; brief: ReachChannel }[]) {
    try {
      const since = new Date(Date.now() - 18 * 3600 * 1000).toISOString();
      const already = await db().from("notifications").select("id", { count: "exact", head: true }).eq("agent_id", row.agent_id).eq("kind", "brief").eq("status", "sent").gte("created_at", since);
      if ((already.count ?? 0) > 0) {
        skipped += 1;
        continue;
      }
      const agent = q(await db().from("profiles").select("name,timezone,closed_at").eq("id", row.agent_id).single()) as { name: string; timezone: string; closed_at?: string | null };
      if (isClosed(agent)) {
        skipped += 1;
        continue;
      }
      const assistant = firstName((await herAssistant(row.agent_id))?.name);
      const projects = (await everyRow((from, to) => db().from("projects").select("id,client_name,is_own,archived_at").eq("agent_id", row.agent_id).order("id").range(from, to))) as { id: string; client_name: string; is_own: boolean; archived_at: string | null }[];
      const past = new Set(projects.filter((x) => x.archived_at).map((x) => x.id));
      const pname = (id: string) => clientSaid(projects.find((x) => x.id === id));
      const of = () => db().from("tasks").select("id,title,status,project_id,agent_feedback,delivered_at,eta,origin_fact_id,origin_event_id,created_by").eq("agent_id", row.agent_id);
      const [going, done] = await Promise.all([
        of().in("status", ["suggested", ...OPEN_WORK]).order("created_at", { ascending: false }),
        of().eq("status", "delivered").order("delivered_at", { ascending: false }).limit(FINISHED_SHOWN),
      ]);
      const tasks = await asWaiting([...(q(going) as any[]), ...(q(done) as any[])].filter((t) => !past.has(t.project_id)), unread);
      const ready = tasks.filter((t) => t.status === "delivered" && !t.agent_feedback && daysSince(t.delivered_at) <= 7);
      const waiting = tasks.filter((t) => t.status === "waiting");
      // Today is the user's day. A ticket with no ETA is due on the day that was promised, as on every screen.
      const todayDay = localDay(new Date(), agent.timezone);
      const today = userDay(new Date(), agent.timezone);
      const underway = tasks.filter((t) => t.status === "received" || t.status === "in_progress");
      const promised = await ticketDays(underway);
      const older = await etasOlder(underway, promised);
      const comesToday = underway.filter((t) => (t.eta && !older.has(t.id) ? localDay(new Date(t.eta), agent.timezone) === todayDay : promised.get(t.id)?.day === today));
      const submitted = ((await everyRow((from, to) => db().from("events").select("id,project_id").eq("agent_id", row.agent_id).eq("status", "submitted").order("id").range(from, to))) as { id: string; project_id: string }[]).filter((e) => !past.has(e.project_id));
      // What the AI suggests from a conversation no VA has checked is not told.
      const checked = new Set(submitted.map((e) => e.id));
      // Nor is a day that only the AI wrote: a person made the request, or gave it a time.
      const dueToday = comesToday.filter((t) => t.eta || t.created_by || checked.has(t.origin_event_id));
      const suggested = tasks.filter((t) => t.status === "suggested" && (t.origin_event_id ? checked.has(t.origin_event_id) : !!t.created_by));
      const followUps = submitted.length
        ? await dueFollowUps(submitted.map((e) => e.id), tasks, today)
        : [];
      const lines: BriefLine[] = [];
      const item = (t: { title: string; project_id: string }) => `${t.title}${pname(t.project_id) ? ` (${pname(t.project_id)})` : ""}`;
      const unsure = submitted.length
        ? (await inParts(submitted.map((e) => e.id), 100, async (part) => q(await db().from("facts").select("id,section,statement,project_id,verified_by").in("event_id", part).eq("verdict", "insufficient").is("resolved_at", null).limit(3)) as any[])).slice(0, 3)
        : [];
      for (const f of followUps) lines.push(`Follow up today: ${f.statement}${pname(f.project_id) ? ` (${pname(f.project_id)})` : ""}`);
      const onUnsure = await readOnNotes(unsure.map((f) => f.id), unread);
      const said = waiting.length ? await withAsks(q(await db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", waiting.slice(0, 3).map((t) => t.id)).in("sender_role", ["agent", "va"]).order("created_at", { ascending: false }).limit(1000)) as Said[], unread) : [];
      const askers = await askersOf(unsure);
      const names = await nameMap([...askers.values(), ...said.map((m) => m.sender_id)]);
      const by = (id: string | null | undefined) => whoActed(names[id ?? ""], assistant);
      for (const f of unsure.slice(0, 2)) {
        const question = onUnsure.get(f.id)?.question;
        const client = pname(f.project_id);
        if (question) lines.push({ who: by(askers.get(f.id)), note: f.statement, question: askWith("", question).trim(), client });
        else if (wantsWords(f, null)) lines.push({ who: by(askers.get(f.id)), note: "", question: questionToUser(client, f.statement, agent.name), client });
        else lines.push(`Can you confirm: ${f.statement}${client ? ` (${client})` : ""}`);
      }
      for (const t of ready.slice(0, 3)) lines.push(`Ready for you: ${item(t)}`);
      for (const t of waiting.slice(0, 3)) lines.push(`${by(askerIn(said.filter((m) => m.task_id === t.id))?.sender_id)} needs your answer: ${item(t)}`);
      for (const t of dueToday.slice(0, 2)) lines.push(`Coming today: ${item(t)}`);
      for (const t of suggested.slice(0, 3)) lines.push(assistant ? `Should ${assistant} do this? ${item(t)}` : `Suggested follow-up: ${item(t)}`);
      if (lines.length === 0) {
        skipped += 1;
        continue;
      }
      const top = lines.slice(0, 6);
      const body = briefText(agent.name.split(" ")[0], top, `${SITE()}/agent`);
      const out = await reachUser(row.agent_id, "brief", row.brief, `Today: ${top.length === 1 ? "1 thing" : `${top.length} things`}`, body, null);
      if (out.sent.length) sent += 1;
      else skipped += 1;
    } catch (err) {
      logDetail("brief of one User", err);
      failed += 1;
    }
  }
  return { sent, skipped, failed };
}

/* ---------- AI first drafts for tickets ---------- */

/** A file made from a ticket's first draft carries a print of its text in its name in storage, so it can be told whether the draft changed since. */
const DRAFT_FILE = /-text-([0-9a-f]{12})-deliverable\.txt$/;
const printOf = (text: string) => createHash("sha256").update(text.trim()).digest("hex").slice(0, 12);

/** The files made from a ticket's first draft that are not sent yet, the newest first. Saving the draft again replaces them. */
async function draftFiles(taskId: string): Promise<{ id: string; path: string }[]> {
  const rows = q(await db().from("files").select("id,path").eq("task_id", taskId).eq("kind", "deliverable").eq("status", "draft").order("created_at", { ascending: false })) as { id: string; path: string | null }[];
  return rows.flatMap((f) => (f.path && DRAFT_FILE.test(f.path) ? [{ ...f, path: f.path }] : []));
}

async function savedFile(draft: TaskDraft): Promise<TaskDraft["saved_file"]> {
  const [file] = await draftFiles(draft.task_id);
  if (!file) return null;
  return { id: file.id, newer_draft: !!draft.body?.trim() && DRAFT_FILE.exec(file.path)?.[1] !== printOf(draft.body) };
}

/** Longer than any run can last. A draft that is still being written then never will be. */
const DRAFT_LOST_MS = 6 * 60 * 1000;

/** The state of a draft: when somebody changed it last, or when it was written. */
const draftVersion = (draft: Pick<TaskDraft, "edited_at" | "updated_at">) => draft.edited_at ?? draft.updated_at;

/**
 * Which drafts this person may write over, for the statement that writes: one nobody else changed last, or one that is
 * still as it was loaded. base: the state it was loaded in. Without it, from a page opened before there was one, any.
 */
function notChangedSince(personId: string, base: unknown): string {
  const at = typeof base === "string" ? Date.parse(base) : NaN;
  if (Number.isNaN(at)) return "task_id.not.is.null";
  const then = new Date(at).toISOString();
  return `edited_by.is.null,edited_by.eq.${personId},edited_at.lte.${then},and(edited_at.is.null,updated_at.lte.${then})`;
}

/** The first name of whoever changed the draft last, when that is not this person. */
async function changedBy(draft: TaskDraft, personId: string): Promise<string | null> {
  const by = draft.edited_by;
  return by && by !== personId ? firstName((await nameMap([by]))[by]) : null;
}

/** personId: who reads it. */
async function loadDraft(taskId: string, personId: string): Promise<TaskDraft | null | undefined> {
  const res = await db().from("task_drafts").select("*").eq("task_id", taskId).maybeSingle();
  // undefined: the table is not there yet, so the feature stays hidden.
  if (res.error) return undefined;
  let draft = res.data as TaskDraft | null;
  if (draft?.status === "working" && Date.now() - Date.parse(draft.updated_at) > DRAFT_LOST_MS) {
    // Kept as failed, so what the VA types by hand can be saved. Only the run that was lost, not one started since.
    const lost = { status: "failed" as const, error: DRAFT_FAILED, updated_at: new Date().toISOString() };
    const rows = wrote(await db().from("task_drafts").update(lost).eq("task_id", taskId).eq("status", "working").eq("updated_at", draft.updated_at).select("task_id")) as { task_id: string }[];
    if (rows.length) draft = { ...draft, ...lost };
  }
  return draft ? { ...draft, error: draftProblem(draft.error), saved_file: await savedFile(draft), changed_by: await changedBy(draft, personId) } : null;
}

/** What a first draft of this ticket is written from. */
async function basisOf(task: Task): Promise<Basis> {
  const [note] = task.origin_fact_id ? (q(await db().from("facts").select("statement").eq("id", task.origin_fact_id)) as { statement: string }[]) : [];
  return { title: task.title, description: task.description, day: (await ticketDays([task])).get(task.id)?.day ?? null, note: note?.statement ?? null };
}

/** What changed for the client since that moment, by the rule that lists it on the ticket. A price that went and came back since the ticket was opened is a change for a draft written in between. */
const changesFrom = async (task: Task, since: string, by = changedSince): Promise<ChangedSince[]> => (await changesOn([{ ...task, created_at: since }], by)).get(task.id) ?? [];

/** When this draft was read from what was known. What a VA wrote on it since does not count: older words may still stand in it. */
async function draftedAt(draft: TaskDraft): Promise<string> {
  const row = (await logOf([DRAFTED], [draft.task_id])).findLast((r) => !r.actor_id);
  return row?.detail?.read_at ?? row?.at ?? draft.updated_at;
}

/** Whether the request says something else now than when the draft was written, or than when a VA last wrote on it with the change on the screen. */
async function changedSinceDraft(task: Task, now: Basis, body: string): Promise<boolean> {
  const written = (await logOf([DRAFTED], [task.id])).at(-1);
  const read = written && (written.detail?.read_at ?? written.at);
  return !!read && (requestChanged(written.detail, now) || (await changesFrom(task, read)).some((c) => !written.detail?.changes?.includes(c.statement)) || (await movedDays(task, read, `${task.title}\n${withoutCorrection(task.description)}\n${body}`)).length > 0);
}

/** The notes of a client with the days they name. One that counts and that no newer one replaced stands. */
async function datedNotes(projectId: string): Promise<DatedNote[]> {
  type Row = Omit<DatedNote, "stands"> & { verdict: string; resolved_at: string | null; event_id: string };
  const rows = ((await everyRow((from, to) => db().from("facts").select("id,event_id,section,statement,follow_up_date,supersedes_id,created_at,verdict,resolved_at").eq("project_id", projectId).order("created_at", { ascending: false }).order("id").range(from, to))) as Row[]).map((n) => ({ ...n, counts: !["declined", "insufficient"].includes(n.verdict) }));
  const replaced = new Set(rows.filter((n) => n.counts).map((n) => n.supersedes_id));
  const submitted = new Set(((await everyRow((from, to) => db().from("events").select("id").eq("project_id", projectId).eq("status", "submitted").order("id").range(from, to))) as { id: string }[]).map((e) => e.id));
  // Submit closes what a note replaces, but for what is not ticked.
  const waiting = new Set(rows.filter((n) => n.counts && !submitted.has(n.event_id)).map((n) => n.supersedes_id));
  return rows.map((n) => ({ ...n, stands: n.counts && !n.resolved_at && !replaced.has(n.id), kept: n.counts && !n.resolved_at && replaced.has(n.id) && !waiting.has(n.id), said: n.counts, checked: ["approved", "edited"].includes(n.verdict) && submitted.has(n.event_id), waits: n.verdict === "insufficient" && !!n.resolved_at }));
}

/** The other notes and tickets of the client whose day moved after `since`, while this text still names the old day. */
async function movedDays(task: Task, since: string, text: string): Promise<DayMove[]> {
  const [notes, tasks] = await Promise.all([datedNotes(task.project_id), everyRow((from, to) => db().from("tasks").select("id,title,origin_fact_id").eq("project_id", task.project_id).neq("id", task.id).order("id").range(from, to))]);
  const others = tasks as { id: string; title: string; origin_fact_id: string | null }[];
  const [fixes, byHand] = await Promise.all([userCorrections(notes.map((n) => n.id)), logOf(BY_HAND, [...notes.map((n) => n.id), ...others.map((t) => t.id)])]);
  const set = actsIn(byHand, {}).acts.flatMap((a) => {
    const t = others.find((x) => x.id === a.ticket || (!!a.note && x.origin_fact_id === a.note));
    return t && a.day && a.from && a.day !== a.from && Date.parse(a.at) > Date.parse(since) ? [{ of: t.origin_fact_id ? [t.origin_fact_id] : [], from: [a.from], statement: `"${t.title}" is set for ${longDay(a.day)} now.`, ticket: { id: t.id, origin_fact_id: t.origin_fact_id } }] : [];
  });
  // Its own promise is compared by its day and its words.
  const moves = [...dayMoves(notes, fixes, since), ...set].filter((m) => !m.of.includes(task.origin_fact_id ?? ""));
  return stillNamed(text, moves, notes);
}

/** A promise whose day somebody moved by hand and whose own sentence names the older one. now: that sentence with the day it has. */
interface MovedPromise {
  note: string;
  /** The tickets that hang on it. */
  tickets: string[];
  from: string;
  to: string;
  statement: string;
  now: string;
  /** Who moved it, by first name. */
  by: string;
  /** When. */
  at: string;
  /** Of a day in between: every note this promise ever stood in. */
  chain?: Set<string>;
}

/** through: its other earlier days, where it was moved more than once. */
type HandNote = DatedNote & { through?: MovedPromise[] };

/** Every such promise of a client that stands. The notes learn the day each promise has by hand. One whose sentence does not certainly give that day to the promise itself is not among them. See sentenceNow. back: also the ones moved back by hand to the day their own words name, with that day as from and as to. */
async function movedPromises(projectId: string, known?: HandNote[], back = false): Promise<MovedPromise[]> {
  const notes: HandNote[] = (known ?? (await datedNotes(projectId))).filter((n) => (n.stands || n.kept) && n.section === "next_steps");
  if (notes.length === 0) return [];
  const tasks = (await everyRow((from, to) => db().from("tasks").select("*").eq("project_id", projectId).in("status", [...OPEN_WORK, "suggested", "delivered"]).not("origin_fact_id", "is", null).order("id").range(from, to))) as Task[];
  const held = (await heldBy(tasks)).filter((h) => notes.some((n) => n.id === h.task.origin_fact_id));
  const rows = await logOf(BY_HAND, Array.from(new Set([...notes.map((n) => n.id), ...held.flatMap((h) => [h.task.id, ...h.notes])])));
  if (!rows.some((r) => r.actor_id)) return [];
  const { acts, arrived } = actsIn(rows, await nameMap(rows.map((r) => r.actor_id)));
  const days = await ticketDays(held.map((h) => h.task));
  const kinds = await dayKinds(held.map((h) => h.task), days, unread);
  return notes.flatMap((n) => {
    const on = held.filter((h) => h.task.origin_fact_id === n.id).sort((a, b) => Number(a.task.status === "delivered") - Number(b.task.status === "delivered"));
    const chain = new Set([n.id, ...on.flatMap((h) => [...h.notes])]);
    const mine = acts.filter((a) => a.day !== undefined && (a.note ? chain.has(a.note) : on.some((h) => h.task.id === a.ticket)));
    const to = on.length ? days.get(on[0].task.id)?.day : n.follow_up_date;
    const last = mine.findLast((a) => a.day === to);
    if (!to || !last) return [];
    n.by_hand = to;
    const had = [...mine.flatMap((a) => [a.from, a.day]), ...[...chain].map((id) => arrived.get(id)), ...(known ?? []).filter((x) => chain.has(x.id) && x.said).map((x) => x.follow_up_date)];
    const were = Array.from(new Set([...mine.flatMap((a) => [a.from, a.day]), ...[...chain].map((id) => arrived.get(id)), n.follow_up_date])).filter((d): d is string => !!d && d !== to && namesDay(n.statement, d));
    const now = were.length === 1 ? sentenceNow(n.statement, were[0], to, kinds.get(on[0]?.task.id)?.day_time ?? null) : null;
    const move = { note: n.id, tickets: on.map((h) => h.task.id), to, now: now ?? n.statement, by: firstName(last.by) ?? "The User", at: last.at };
    // The days in between, each with the sentence as it read then. Moved back, the sentence is right again.
    const named = were.length === 1 && now ? were[0] : were.length === 0 && namesDay(n.statement, to) ? to : null;
    n.through = named && !last.changed ? Array.from(new Set(had)).flatMap((from) => { const statement = from && from !== to && from !== named ? sentenceNow(n.statement, named, from, null) : null; return statement ? [{ ...move, from: from as string, statement, chain }] : []; }) : [];
    // The keys for an inspection can be due on the day it was on before. Only the day of the promise itself is right again.
    const again = back && !were.length && namesDay(n.statement, to) && (attends(n.statement) || !!sentenceNow(n.statement, to, "1970-01-01", null));
    return now ? [{ ...move, from: were[0], statement: n.statement, now }] : again ? [{ ...move, from: to, statement: n.statement }] : [];
  });
}

/** The note a ticket was opened from, the one it hangs on now, and what that promise said first. A later conversation may have made it anew. */
const promiseOf = async (task: Task, moved: MovedPromise[]) => (await promisesOf([task], moved))[0];

/** The same for several tickets at once, each as the lists show it, with the day it has now. moved: the promises among them that somebody gave another day by hand. */
async function promisesOf(tasks: Task[], moved: MovedPromise[]) {
  const held = await heldBy(tasks.filter((t) => t.origin_fact_id));
  const ids = Array.from(new Set(held.flatMap((h) => [h.first, h.task.origin_fact_id, ...h.notes]).filter((id): id is string => !!id)));
  const [facts, corrections] = await Promise.all([inParts(ids, 100, async (part) => q(await db().from("facts").select("id,event_id,statement,created_at,verdict").in("id", part)) as { id: string; event_id: string; statement: string; created_at: string; verdict: string }[]), userCorrections(ids)]);
  const steps = await stepsOf(ids);
  // Of a promise made anew the newer sentence counts once it has been checked.
  const anew = facts.filter((n) => ["approved", "edited"].includes(n.verdict) && held.some((h) => h.task.origin_fact_id === n.id && h.notes.size > 1)).map((n) => n.event_id);
  const checked = new Set((await inParts(Array.from(new Set(anew)), 100, async (part) => q(await db().from("events").select("id").in("id", part).eq("status", "submitted")) as { id: string }[])).map((e) => e.id));
  return tasks.map((task) => {
    const hold = held.find((h) => h.task.id === task.id);
    const first = hold?.first;
    const note = facts.find((n) => n.id === task.origin_fact_id);
    const opened = facts.find((n) => n.id === first) ?? note;
    const fixes = new Map([...corrections].filter(([id]) => id === opened?.id || id === note?.id));
    const fixed = (opened && fixes.get(opened.id)?.was?.statement) ?? editedSince(task, note, steps.get(note?.id ?? ""))?.from;
    const before = fixed ?? (opened && note && opened.id !== note.id ? opened.statement : null);
    const day = task.promised ?? null;
    // Only when the newer sentence writes out the day the ticket has now. Another date in it is no day of this work.
    let said: (DayCorrection & { before: string }) | null = before && note && before !== note.statement && (fixed || (day && namesDay(note.statement, day))) ? { before, statement: note.statement, day } : null;
    // Moved by hand: the sentence says the older day, and a request without one is due on it.
    const hand = moved.find((m) => m.note === note?.id && m.to === day);
    if (hand) said = { before: before ?? hand.statement, statement: hand.now, day, by_hand: true };
    else if (!said && day && task.day_first && task.day_kind === "by" && / changed the day from /.test(correctionIn(task.description) ?? "")) said = { before: `Due ${longDay(task.day_first)}.`, statement: `Due ${longDay(day)}${task.day_time ? ` at ${task.day_time}` : ""}.`, day, by_hand: true };
    // The day of another thing that the promise names: "the checklist for the photo visit on".
    const older = note && checked.has(note.event_id) ? facts.filter((n) => n.id !== note.id && hold?.notes.has(n.id) && n.verdict !== "declined" && Date.parse(n.created_at) < Date.parse(note.created_at)) : [];
    const others = older.flatMap((n) => thingMoved(n.statement, note!.statement, [day, task.day_first], n.created_at.slice(0, 10)) ?? []);
    if (others.length) said = { ...(said ?? { before: note!.statement, statement: note!.statement, day }), others: others.map(({ before, statement }) => ({ before, statement })) };
    return { note, said, fixes, others };
  });
}

/**
 * What the User said of a note since this ticket was opened and then gave other words for. No note ever kept it, but a
 * draft can hold it. Words that were taken back are none of it, unless the draft was written on while they stood.
 */
async function saidBetween(task: Task, today: string): Promise<CorrectedAway[]> {
  const rows = (await everyRow((from, to) => db().from("audit_log").select("object_id,action,detail,at").eq("actor_id", task.agent_id).in("action", ["fact.correct", "fact.correct_undo", "fact.answer", "fact.answer_undo"]).gt("at", task.created_at).order("at").order("id").range(from, to))) as NoteRow[];
  const ended = endedWords(rows);
  if (ended.length === 0) return [];
  const written = await logOf([DRAFTED], [task.id]);
  const gave = ended.filter((r) => r.replaced || written.some((w) => w.at > r.at && w.at < r.until && (w.detail?.note === r.words || !!w.detail?.changes?.includes(r.words))));
  const ids = Array.from(new Set(gave.map((r) => r.note)));
  if (ids.length === 0) return [];
  const [notes, newer, on] = await Promise.all([
    inParts(ids, 100, async (part) => q(await db().from("facts").select("id,statement,verdict").eq("project_id", task.project_id).in("id", part)) as { id: string; statement: string; verdict: string }[]),
    inParts(ids, 100, async (part) => q(await db().from("facts").select("supersedes_id").in("supersedes_id", part).in("verdict", ["approved", "edited", "pending"])) as { supersedes_id: string }[]),
    readOnNotes(ids, unread),
  ]);
  return notes.filter((n) => n.verdict !== "declined" && !newer.some((x) => x.supersedes_id === n.id)).flatMap((n) => {
    // Her answer stands in place of the sentence until the VA has settled it.
    const now = (n.verdict === "insufficient" && on.get(n.id)?.answer?.text) || n.statement;
    return gave.filter((r) => r.note === n.id).flatMap((r) => correctedAway(r.words, now, today));
  });
}

/** The things one sentence speaks of and the other does not. Of a word that both have, the short one in front of it tells them apart: "tax forms" and "loan forms". */
function wordsOnlyIn(text: string, other: string): string[] {
  const [mine, theirs] = [ownThings(text), ownThings(other)];
  const short = [...text.matchAll(/(?<![\p{L}'\u2019-])(\p{Ll}{3})\s+(\p{Ll}{4,})/gu)].filter((m) => theirs.includes(ownThings(m[2])[0]) && !/^(?:the|her|his|our|its|any|all|new|old|own|one|two|six|ten|and|for|you|has|had|get|are|was|but|not|who|out|off|due|via|per)$/.test(m[1]) && !new RegExp(`\\b${m[1]}\\b`).test(other)).map((m) => m[1]);
  return Array.from(new Set([...mine.filter((w) => !theirs.includes(w)), ...short]));
}

/** The client and the User of each of these cards, by name. */
async function hostsOf(rows: { project_id: string; agent_id: string }[]): Promise<(projectId: string) => string[]> {
  const ids = Array.from(new Set(rows.map((r) => r.project_id)));
  if (!ids.length) return () => [];
  const [names, clients] = await Promise.all([nameMap(rows.map((r) => r.agent_id)), inParts(ids, 100, async (part) => q(await db().from("projects").select("id,client_name").in("id", part)) as { id: string; client_name: string }[])]);
  return (id) => [clients.find((c) => c.id === id)?.client_name, names[rows.find((r) => r.project_id === id)?.agent_id ?? ""]].filter((n): n is string => !!n);
}

/** The amounts, the days and the years a draft of this request must no longer say: what its User corrected, on its own promise and in the other notes, what a newer checked note replaced, and a promised day that was moved. */
async function awayOn(task: Task, promise: Awaited<ReturnType<typeof promiseOf>>, moved: MovedPromise[], notes: HandNote[], changes: ChangedSince[], dues: DueMoved[], today: string): Promise<CorrectedAway[]> {
  const { note, fixes } = promise;
  const day = task.promised ?? null;
  const own = [...fixes].flatMap(([id, c]) => (note ? c.earlier.flatMap((was) => correctedAway(was, note.statement, today)).map((x) => (id === note.id ? x : { ...x, now: null })) : []));
  const fix = note && fixes.get(note.id);
  const was = fix && "due" in fix ? fix.was?.follow_up_date : null;
  const due = was && was !== day && !own.some((c) => c.was === was) ? [{ was, now: day && longDay(day), said: note?.statement ?? "" }] : [];
  const [between, hosts] = await Promise.all([saidBetween(task, today), hostsOf([task])]);
  // While a correction waits for the VA, what was older before it still is. The newest checked words are the ones the note keeps.
  const waiting = changes.filter((c) => c.by_user && !c.checked && c.before).flatMap((c) => {
    const kept = notes.find((n) => n.waits && n.statement !== c.before && c.earlier?.includes(n.statement));
    return kept ? [{ ...c, statement: kept.statement }] : [];
  });
  // by: the change of another note that took it out. Without one it is of the promise itself, or of words no note kept.
  const away: (CorrectedAway & { by?: ChangedSince })[] = [
    ...[...own, ...due],
    ...changes.filter((c) => c.by_user).flatMap((c) => (c.earlier ?? []).flatMap((x) => correctedAway(withoutLeftDay(x), withoutLeftDay(c.statement), today)).map((x) => ({ ...x, by: c }))),
    ...[...changes.filter((c) => c.checked && !c.away), ...waiting].filter((c) => c.before).flatMap((c) => correctedAway(withoutLeftDay(c.before as string), withoutLeftDay(c.statement), today).filter((x) => x.now).map((x) => ({ ...x, newer: true as const, by: c }))),
    ...between,
    // The day of another thing in the promise itself, which a later conversation gave anew.
    ...promise.others.map((x) => ({ was: x.was, now: longDay(x.to), said: `${x.before} ${x.statement}`, newer: true as const })),
  ].flatMap((c: CorrectedAway & { by?: ChangedSince }) => {
    // Moved by hand after that conversation: the day it has now, and not the one in between.
    const since = c.by && moved.find((m) => m.statement === c.by!.statement && longDay(m.from) === c.now);
    if (!since) return [c];
    return since.to === c.was ? [] : [{ ...c, now: longDay(since.to), newer: undefined, moved: since.by }];
  }).filter((c) => c.was !== day);
  // What one of the newer sentences says stands. A day that another note gives to the same thing may be meant by that one.
  const newer = changes.filter((c) => !c.away || c.before);
  // The days in between of what was moved more than once.
  const through = notes.flatMap((n) => n.through ?? []);
  // The promise that gave the day to what moved, and when that moved. An older note that only repeats its deadline, "confirming the net sheet by December 29", says nothing of its own by that.
  const gaveIt = (c: CorrectedAway & { by?: ChangedSince; at?: string; before?: string }) => (c.by ?? (c.before ? c : [...moved, ...through].filter((m) => m.statement === c.said && m.from === c.was).map((m) => ({ before: m.statement, at: m.at }))[0]));
  const asNow = (statement: string, made: string, c: CorrectedAway, itself = true) => {
    const [text, gave] = [withoutLeftDay(statement, itself), typeof c.was === "string" ? gaveIt(c) : undefined];
    return gave?.before && Date.parse(made) < Date.parse(gave.at!) ? withoutRepeated(text, gave.before, c.was as string, made.slice(0, 10)) : text;
  };
  // Only a note that itself took the place of another tells in its reason which day it left.
  const movedItself = (n: DatedNote) => !!n.supersedes_id || changes.some((x) => !!x.before && x.statement === n.statement);
  const news = (c: CorrectedAway) => newer.map((x) => asNow(x.statement, x.promised_at ?? x.at, c)).join("\n");
  // A changed promise that still names the older amount does not keep it.
  const saying = (c: CorrectedAway & { by?: ChangedSince }) => (c.by && typeof c.was === "number" ? newer.filter((x) => !repeatsOlder(x, c.by!)).map((x) => x.statement).join("\n") : news(c));
  // The promise itself only repeats what another note said. It counts where it was said after that changed.
  const promised = (c: CorrectedAway & { by?: ChangedSince }) => !!note && (!c.by || Date.parse(note.created_at) > Date.parse(c.by.at) || (!!fix?.was && Date.parse(fix.at) > Date.parse(c.by.at) && !stillThere(fix.was.statement, [c]).length));
  // What gives the thing another day: the change of another note, or what this promise tells of it now, "to confirm the home inspection on January 8".
  const since = (c: CorrectedAway & { by?: ChangedSince }): ChangedSince | undefined => {
    const d = c.by || !note ? undefined : saidDays(note.statement, today)?.find((x) => longDay(x.day) === c.now);
    const thing = d && /\b(?:to\s+confirm|confirming|about)\s.*?((?:the|her|his|their)\s(?!.*\b(?:the|her|his|their)\s).*)$/i.exec(note!.statement.slice(0, d.start))?.[1];
    return c.by ?? (thing ? { statement: thing + note!.statement.slice(d!.start), before: thing + longDay(c.was as string), at: fix?.was && Date.parse(fix.at) > Date.parse(note!.created_at) ? fix.at : note!.created_at, checked: true, by_user: true } : undefined);
  };
  // A note from before that, which still says the older day of this thing and of nothing else: its words are struck as those of the ticket are. A promise that is due on that day keeps it.
  const stale = (n: DatedNote, c: CorrectedAway & { by?: ChangedSince }) => {
    const by = since(c);
    const [d, second] = (saidDays(n.statement, n.created_at.slice(0, 10)) ?? []).filter((x) => x.day === c.was);
    // "The inspection and the appraisal are on January 6" still says it of the other one.
    if (!by || !d || second || /\p{Ll}{3,}\s+and\s+[^.]*$/u.test(n.statement.slice(0, d.start)) || Date.parse(n.created_at) > Date.parse(by.at)) return false;
    // The newer note can name the day it moved from. A promise is struck here where Deal status strikes it: "will meet Dale at the home inspection on".
    const now = { ...by, statement: withoutLeftDay(by.statement), by_user: true, older_day: undefined };
    return ((n.section === "next_steps" ? promiseParts({ statement: n.statement, event_occurred_at: undefined }, [now]) : amountParts(n.statement, [now], [], today)) ?? []).some((p) => p.now && stillThere(p.text, [c]).length > 0) || (Date.parse(n.created_at) < Date.parse(by.at) && olderDay([n.statement], now.statement, null, by.at.slice(0, 10))?.day === c.was);
  };
  // Of a promise moved by hand the older day in its sentence stands no more.
  const left = (n: DatedNote, day: string) => moved.some((m) => m.note === n.id && m.from === day);
  const standing = (c: CorrectedAway & { by?: ChangedSince }) => {
    const has = (n: DatedNote) => [...daysIn(n, n.created_at), n.by_hand].includes(c.was as string);
    // An open question gives a thing no day.
    return notes.filter((n) => n.section !== "questions" && (n.stands || (n.kept && n.by_hand === c.was)) && (n.id !== note?.id || promised(c)) && has(n) && !left(n, c.was as string) && !stale(n, c)).map((n) => ({ ...n, statement: asNow(n.statement, n.created_at, c, movedItself(n)) })).filter(has);
  };
  /** The thing a day was said of, by the change that took it out. */
  const thingFor = (c: CorrectedAway & { by?: ChangedSince }): DayThing | null => {
    // A newer conversation often keeps only "December 29" of what stood before: that was the day of what its own sentence speaks of.
    const come = saidDays(c.by?.statement ?? "", today) ?? [];
    return [...[c.by?.before, ...(c.by?.earlier ?? []), ...(c.by ? [] : [c.said])].map((x) => thingOf(x ?? "", c.was as string, today)), come.length === 1 ? thingOf(c.by!.statement, come[0].day, today) : null].find((x) => x?.word) ?? null;
  };
  // The other things that have this day. Null when one of them may be the same thing: then nothing is said of it.
  const apart = (c: CorrectedAway & { by?: ChangedSince }, except?: string): Pick<CorrectedAway, "of" | "but" | "also"> | null => {
    const day = c.was as string;
    const on = standing(c).filter((n) => n.id !== except);
    if (on.length === 0) return {};
    const thing = thingFor(c);
    if (!thing) return null;
    const theirs = on.flatMap((n) => {
      // Of a promise moved by hand, the sentence with the day it has now.
      const said = moved.find((m) => m.note === n.id && m.to === day)?.now ?? n.statement;
      const x = thingOf(said, day, n.created_at.slice(0, 10));
      const other = x?.word && !x.loose ? (otherThing(thing, x) ? [...wordsOf(x), ...(/\bwill\s+call\b/i.test(said) ? ["call"] : [])] : null) : (x?.loose || n.section === "next_steps") && saysNothingOf(thing, said) ? thingsIn(said) : null;
      // Who somebody is stays as it was said when the day moves. Only one that certainly speaks of another thing keeps the day.
      return other || n.section !== "people" || anotherOne(said, x, saidDays(said, n.created_at.slice(0, 10))?.find((d) => d.day === day), c.by?.before ?? "", [c.by?.statement, c.said].join(" "), hosts(task.project_id)) ? [other] : [];
    });
    if (theirs.length === 0) return {};
    return theirs.every((x) => x) ? { of: wordsOf(thing), but: theirs.flatMap((x) => x!), also: alsoOf(thing) } : null;
  };
  // "The list price of 12 Fern Street is $629,000" stands while 418 Larkspur Bend left that price: there a draft is right.
  const houses = (c: CorrectedAway) => {
    const all = sameElsewhere(c, notes.filter((n) => n.stands && n.section !== "questions" && !changes.some((x) => (x.earlier ?? [x.before]).includes(n.statement))).map((n) => n.statement));
    return all.length ? { houses: all } : {};
  };
  // "The buyers offered $615,000" stands while the list price left that amount: then only a draft that says it of the list price itself is certainly wrong. Of any other figure only the change itself is told beside the draft.
  const others = (c: CorrectedAway & { by?: ChangedSince }) => (typeof c.was !== "number" || !c.by ? [] : notes.filter((n) => n.stands && !["questions", "next_steps"].includes(n.section ?? "") && n.statement !== c.by!.statement && !changes.some((x) => [x.before, ...(x.earlier ?? [])].includes(n.statement))));
  const offered = (c: CorrectedAway & { by?: ChangedSince }) => others(c).some((n) => otherFigure(n.statement, [c.by!.statement, c.said]) && whereNamed(n.statement, c).length > 0);
  // "The earnest money is $10,000" stands while the roof credit left that amount: the list line "Earnest money: $10,000" is right.
  const beside = (c: CorrectedAway & { by?: ChangedSince }) => {
    const words = others(c).flatMap((n) => besideIn(n.statement, c));
    return words.length ? { beside: Array.from(new Set(words)) } : {};
  };
  const toldOf: typeof away = away
    .flatMap((c) => (!offered(c) ? [c] : [{ ...c, shared: kindOfChange([c.by!.statement, c.said]) ?? "other" }]))
    .filter((c) => !stillThere(promised(c) ? `${note?.statement}\n${saying(c)}` : saying(c), [c]).length)
    .flatMap((c) => { const things = typeof c.was === "string" ? apart(c) : {}; return things ? [{ ...c, ...things }] : []; });
  // Two things that left the same day for different ones are each told their own. A promise that was moved by hand can be one of them.
  const mine = moved.filter((m) => m.tickets.includes(task.id)).map((m) => ({ was: m.from, now: longDay(m.to), said: m.statement, moved: m.by }));
  const hands: typeof away = [...mine, ...movedDaysOf(task, promise.said, moved, today).filter((c) => !mine.some((m) => m.was === c.was && m.now === c.now))].filter((c) => c.was !== day && !stillThere(news(c), [c]).length && apart(c));
  const several = (c: (typeof toldOf)[number]) => {
    const days = (all: CorrectedAway[]) => all.filter((x) => typeof c.was === "string" && x.was === c.was && x.now);
    const [here, there] = [days(toldOf), days(hands).filter((x) => eachOfItsOwn([{ thing: thingFor(c), now: c.now }, { thing: thingFor(x), now: x.now }]))];
    return c.now && !(here.length && here.every((x) => x.of)) && new Set([...here, ...there].map((x) => x.now)).size > 1 ? [...here, ...there] : [];
  };
  const corrected = toldOf
    .flatMap((c): (typeof toldOf)[number][] => {
      const all = several(c);
      if (!all.length) return [c];
      const own = eachOfItsOwn(all.map((x) => ({ thing: thingFor(x), now: x.now })));
      if (!own) return [{ ...c, now: null, newer: true, moved: undefined }];
      // The day a promise got by hand is told with the first of them.
      return all.flatMap((x, i) => (x === c || (c === all[0] && hands.includes(x)) ? [{ ...x, ...own[i], but: Array.from(new Set([...own[i].but, ...(x.but ?? [])])) }] : []));
    })
    // Two things can have left the same day: one line speaks of both when they went to one day.
    .map((c, _, all) => (c.of ? { ...c, of: Array.from(new Set(all.filter((x) => x.was === c.was && x.now === c.now).flatMap((x) => x.of ?? []))) } : c))
    .filter((c, i, all) => all.findIndex((x) => x.was === c.was && (!x.of || x.now === c.now)) === i)
    .map(({ was, now, said, newer, moved: by, by: change, of, but, also, shared }) => ({ was, now, said, ...(shared ? { shared } : beside({ was, now, said, by: change })), ...(newer ? { newer } : {}), ...(change && typeof was === "number" ? { noted: true as const } : {}), ...houses({ was, now, said }), ...(by ? { moved: by } : {}), ...(of ? { of, but, ...(also?.length ? { also } : {}) } : {}) }));
  // Of a note the VA removed because the User said that it is not true.
  const gone = changes.flatMap((c) => (c.checked && c.away) || []).filter((c, i, all) => c.was !== day && !corrected.some((x) => x.was === c.was) && all.findIndex((x) => x.was === c.was) === i);
  // The promise of this very request gives up its older day where the marks of the request strike it in its sentence as well.
  const given = note && promise.said?.by_hand ? asItStands(amountParts(note.statement, [], [promise.said], today, { ...task, title: undefined })) : null;
  // The day this promise is due by, in front of what it says: "will email Dana by December 29, saying that the forms will reach Dana by December 29".
  const ahead = (was: string) => {
    const until = note?.statement.slice(0, saidDays(note.statement, today)?.find((d) => d.day === was)?.end ?? 0) ?? "";
    return until && given?.startsWith(until) && sentenceNow(until, was, day ?? was, null) ? until.length : 0;
  };
  const byHand = movedDaysOf(task, promise.said, moved, today).filter((c) => c.was !== day && !corrected.some((x) => x.was === c.was) && !stillThere(news(c), [c]).length).flatMap((c) => {
    const things = apart(c, !c.of && given !== null && !stillThere(given.slice(ahead(c.was as string)), [c]).length ? note?.id : undefined);
    if (!things?.of) return things ? [c] : [];
    // Beside another promise that has this day, only what surely speaks of the one that moved.
    const of = c.of ?? ownThings(c.said).filter((w) => things.of?.includes(w));
    return of.length ? [{ ...c, of, but: things.but }] : [];
  }).flatMap((c) => {
    // Beside another promise that left the same day, each is told only of its own thing, and a word that both have tells nothing.
    if (moved.some((m) => m.tickets.includes(task.id) && m.statement === c.said)) return [c];
    const others = moved.filter((m) => m.from === c.was && m.statement !== c.said && (!c.of || longDay(m.to) !== c.now)).map((m) => m.statement).join("\n");
    const mine = c.of ? c.said : note?.statement ?? "";
    if (!others || !mine) return [c];
    const of = wordsOnlyIn(mine, others).filter((w) => !c.of || c.of.includes(w) || w.length === 3);
    return of.length ? [{ ...c, of, but: Array.from(new Set([...(c.but ?? []), ...wordsOnlyIn(others, mine)])) }] : [];
  });
  // The older deadline of another promise. One that was moved by hand since has the day it was given then.
  const deadlines = dues.flatMap(({ note: id, ...c }): (CorrectedAway & Partial<DueMoved>)[] => {
    const [set, by] = [notes.find((n) => n.id === id)?.by_hand, moved.find((m) => m.note === id)?.by];
    if (set && longDay(set) !== c.now) return by ? [{ ...c, now: longDay(set), newer: undefined, moved: by }] : [];
    return [c];
  }).filter((c, i, all) => c.was !== day && ![...corrected, ...byHand].some((x) => x.was === c.was && (!x.of || x.now === c.now)) && !stillThere(news(c), [c]).length && all.findIndex((x) => x.was === c.was && x.now === c.now && x.said === c.said) === i).flatMap(({ before, at, ...c }) => {
    // A note that speaks of the same thing and has this day may be meant.
    const theirs = standing({ ...c, before, at } as CorrectedAway).map((n) => ownThings(n.statement));
    return theirs.some((all) => c.of!.every((w) => all.includes(w))) ? [] : [{ ...c, but: theirs.flat().filter((w) => !c.of!.includes(w)) }];
  });
  // A day in between, last: it takes the place of no other line. Where another thing ever had it too, "the photo session on December 30", only the words of this promise count.
  const midway = movedDaysOf(task, null, through, today).filter((c) => c.was !== day && !stillThere(news(c), [c]).length && apart(c)).flatMap((c) => {
    const chain = through.find((m) => m.from === c.was && m.statement === c.said)?.chain;
    const theirs = notes.filter((n) => n.said && !chain?.has(n.id)).map((n) => ({ ...n, statement: asNow(n.statement, n.created_at, c, movedItself(n)) })).filter((n) => [...daysIn(n, n.created_at), n.by_hand, ...(n.through ?? []).map((m) => m.from)].includes(c.was as string)).flatMap((n) => ownThings(n.statement));
    const of = theirs.length ? (c.of ?? ownThings(c.said)).filter((w) => !theirs.includes(w)) : c.of;
    return of?.length === 0 ? [] : [{ ...c, ...(of ? { of, but: Array.from(new Set(theirs)) } : {}) }];
  }).filter((c) => ![...corrected, ...byHand, ...deadlines].some((x) => x.was === c.was && (!x.of || !c.of || c.of.some((w) => x.of!.includes(w)))));
  return [...corrected, ...gone, ...byHand, ...deadlines, ...midway, ...(await olderYears(notes))];
}

/** The days this request had before it was moved by hand, where its own words name it as the day it is due, and the same of the client's other promises: there only a sentence that speaks of the promise counts. */
function movedDaysOf(task: Task, said: DayCorrection | null, moved: MovedPromise[], today: string): CorrectedAway[] {
  const text = withoutCorrection(task.description);
  const parts = [task.title, task.description].map((t) => amountParts(t, [], said ? [said] : [], today, task));
  const mine = moved.filter((m) => m.tickets.includes(task.id));
  const by = mine[0]?.by ?? correctionIn(task.description)?.split(" ")[0];
  const marked = said?.by_hand ? parts.flat().flatMap((p) => (p.now ? (saidDays(p.text, today) ?? []).map((d) => d.day) : [])) : [];
  // Where these words name the same day for something else as well, a draft may mean that.
  const left = parts.map((p) => p.filter((x) => x.now === undefined).map((x) => x.text).join("\0")).join("\n").replace(correctionIn(task.description) ?? "\0", "");
  const elsewhere = (day: string) => (saidDays(left, today) ?? []).some((d) => d.day === day && !/\b(?:by|before|due|no later than)\s+(?:on\s+)?$/i.test(left.slice(0, d.start)));
  const own = Array.from(new Set([...mine.map((m) => m.from), ...marked])).filter((d) => d !== task.promised && !elsewhere(d));
  return [
    ...(by && task.promised ? own.map((was) => ({ was, now: longDay(task.promised as string), said: (mine.find((m) => m.from === was) ?? mine[0])?.statement ?? text, moved: by })) : []),
    // "A list" and "the details" can be of anything.
    // The day of a promise without a sentence of its own is taken out later, by its own note. It hides no other promise that had the same day.
    ...moved.filter((m) => !mine.includes(m) && (!own.includes(m.from) || (!mine.length && !!task.origin_fact_id))).flatMap((m) => { const of = ownThings(m.statement); return of.length ? [{ was: m.from, now: longDay(m.to), said: m.statement, moved: m.by, of }] : []; }),
  ];
}

/** The years that a checked note no longer gives a thing, each with the one that stands in its place. Not where another checked note that stands gives the thing that year. An open question gives it none. */
async function olderYears(notes: DatedNote[]): Promise<CorrectedAway[]> {
  const known = new Map(notes.map((n) => [n.id, n]));
  const now = notes.filter((n) => n.stands && n.checked && bareYears(n.statement).length > 0);
  if (now.length === 0) return [];
  // The notes behind each one, oldest last. What a VA threw out was never said.
  const behind = (n: DatedNote): DatedNote[] => {
    const all = [n];
    for (let at = known.get(n.supersedes_id ?? ""); at && at.said && !all.includes(at); at = known.get(at.supersedes_id ?? "")) all.push(at);
    return all;
  };
  const steps = await stepsOf(Array.from(new Set(now.flatMap((n) => behind(n).map((x) => x.id)))));
  return now.flatMap((n) => {
    const older = behind(n).flatMap((x) => [...(x === n ? [] : [x.statement]), ...(steps.get(x.id) ?? []).filter((s) => !s.undone).map((s) => s.from)]);
    const found = older.flatMap((x) => { const c = yearReplaced(x, n.statement); return c ? [{ ...c, said: x, newer: true as const }] : []; });
    const same = (c: { was: string; of: string[] }) => notes.some((x) => x !== n && x.stands && x.checked && x.section !== "questions" && bareYears(x.statement).some((y) => y.year === c.was) && thingsIn(x.statement).some((w) => c.of.includes(w)));
    return found.filter((c, i) => !same(c) && found.findIndex((x) => x.was === c.was) === i);
  });
}

/**
 * The words he or she in a draft that nobody said, by the rule of Verify: not in the conversation the request came from,
 * and not in the request or the messages on it. The conversation is read only when such a word is left to look for.
 */
async function guessedInDraft(task: Task, body: string, messages: TaskMessage[], note: { event_id: string } | undefined): Promise<string[]> {
  if (!task.origin_event_id) return [];
  const own = [{ speaker: "the request", text: `${task.title}\n${task.description}` }, ...messages.filter((m) => m.sender_role !== "system").map((m) => ({ speaker: "", text: m.body }))];
  const left = guessedIn(body, own);
  if (left.length === 0) return [];
  const from = Array.from(new Set([task.origin_event_id, ...(note ? [note.event_id] : [])]));
  // The draft can also have it from a checked note of another conversation, from a note a person wrote, or from an answer of the User.
  const notes = (await everyRow((a, b) => db().from("facts").select("event_id,statement,ai_statement").eq("project_id", task.project_id).in("verdict", ["approved", "edited"]).order("id").range(a, b))) as { event_id: string; statement: string; ai_statement: string | null }[];
  const others = notes.filter((n) => !from.includes(n.event_id) || n.statement !== n.ai_statement).map((n) => n.statement);
  const answers = await answersFor(task.project_id, Array.from(new Set([...from, ...notes.map((n) => n.event_id)])), "", "UTC");
  const elsewhere = guessedIn(body, [...own, ...[...others, ...answers].map((text) => ({ speaker: "", text }))]);
  if (elsewhere.length === 0) return [];
  const said = guessedIn(body, (await Promise.all(from.map(fetchLines))).flat());
  return left.filter((w) => elsewhere.includes(w) && said.includes(w));
}

/** The titles of these requests in which an amount or a day has a new one, in parts, by the rule that strikes them on the opened request, for the User or for the VA. */
async function struckTitles(tasks: Task[], forHer: boolean): Promise<Map<string, AmountPart[]>> {
  const named = tasks.filter((t) => hasFigures(t.title));
  if (named.length === 0) return new Map();
  const [changes, promises, zones] = await Promise.all([changesOn(named), named.some((t) => t.day_first) ? Promise.all(Array.from(new Set(named.filter((t) => t.day_first).map((t) => t.project_id))).map((id) => movedPromises(id))).then((all) => promisesOf(named, all.flat())) : promisesOf(named, []), inParts(Array.from(new Set(named.map((t) => t.agent_id))), 100, async (part) => q(await db().from("profiles").select("id,timezone").in("id", part)) as { id: string; timezone: string }[])]);
  return new Map(named.flatMap((t, i) => {
    const { note, said, fixes } = promises[i];
    // Her correction of the note itself, while her words still stand. Her page lays it on the opened request.
    const own = forHer && note ? fixes.get(note.id) : undefined;
    const parts = amountParts(t.title, changes.get(t.id), [...(note && own?.was && own.statement === note.statement ? [{ before: own.was.statement, statement: note.statement, day: t.promised }] : []), ...(said ? [said] : [])], userDay(new Date(), zones.find((z) => z.id === t.agent_id)?.timezone ?? "America/Los_Angeles"), t);
    return parts.some((p) => p.now !== undefined) ? [[t.id, parts] as const] : [];
  }));
}

/**
 * The open promises and the notes about a person among these that name an older amount or day, in parts, from the changes that strike it in their ticket. One without a ticket, or with one that is only suggested, is read as one that asks for it.
 * A day that somebody moved by hand after the change is not struck here: the later act counts. moved: the promises moved by hand, where they are known already.
 */
async function struckPromises(facts: Fact[], tasks: Pick<Task, "id" | "title" | "description" | "status" | "origin_fact_id">[], of: (fact: Fact) => { agent_id: string; tz: string }, moved?: Promise<MovedPromise[]>): Promise<Map<string, AmountPart[]>> {
  const named = facts.filter((f) => ["next_steps", "people"].includes(f.section) && hasFigures(f.statement));
  const asked = named.map((f): ChangeTask => {
    const ticket = tasks.find((t) => t.origin_fact_id === f.id && !["cancelled", "dismissed"].includes(t.status));
    // The promise stands also when its work is delivered, so what changed since then counts. What is only suggested may name another thing, so there the promise is read itself.
    const work = ticket?.status === "suggested" ? undefined : ticket;
    return { id: ticket?.id ?? f.id, project_id: f.project_id, agent_id: of(f).agent_id, title: work?.title ?? f.statement, description: work?.description ?? "", status: "received", created_at: f.created_at, delivered_at: null, origin_fact_id: f.id };
  });
  const changes = await changesOn(asked);
  const hosts = await hostsOf(named.filter((f, i) => changes.get(asked[i].id)?.length).map((f) => ({ project_id: f.project_id, agent_id: of(f).agent_id })));
  const struck = named.flatMap((f, i) => {
    // A move that is only recommended or possible strikes nothing: the older day still stands.
    const [found, { tz }] = [(changes.get(asked[i].id) ?? []).filter((c) => !notMovedYet(c.statement)), of(f)];
    const read = userDay(new Date(f.event_occurred_at ?? f.created_at), tz);
    // Either note can name the day it moved from. Only the one it gives counts.
    const parts = f.section === "people" ? personParts(f.statement, read, found, hosts(f.project_id)) : promiseParts(f, ofItsThings(f.statement, read, found).map((c) => ({ ...c, statement: withoutLeftDay(c.statement), before: c.before && withoutLeftDay(c.before) })), tz) ?? (LETS_IN.test(f.statement) ? personParts(f.statement, read, found, hosts(f.project_id)) : null);
    return parts ? [{ f, parts, found, read }] : [];
  });
  const hands = await (moved ?? Promise.all(Array.from(new Set(struck.filter((x) => x.f.section === "next_steps").map((x) => x.f.project_id))).map((id) => movedPromises(id, undefined, true))).then((all) => all.flat()));
  return new Map(struck.flatMap(({ f, parts, found, read }) => {
    const hand = hands.find((m) => m.note === f.id && m.statement === f.statement);
    const left = hand ? withoutOlderDay(f.statement, parts, hand, found, read) : parts;
    return left.some((p) => p.now) ? [[f.id, left] as const] : [];
  }));
}

/** The same with the older day of each promise that somebody gave another one by hand: for the assistant, the copy and the shared page. The User's own page marks that by itself. */
async function struckForAll(projectId: string, ...args: Parameters<typeof struckPromises>): Promise<Map<string, AmountPart[]>> {
  const [facts, , of] = args;
  const known = movedPromises(projectId, undefined, true);
  const [struck, moved] = await Promise.all([struckPromises(facts, args[1], of, known), known]);
  return withHandDays(struck, moved, facts, of);
}

/** Puts the day that somebody gave each of these promises by hand behind the older one. */
function withHandDays(struck: Map<string, AmountPart[]>, moved: MovedPromise[], facts: Fact[], of: (fact: Fact) => { tz: string }): Map<string, AmountPart[]> {
  for (const m of moved.filter((x) => x.from !== x.to)) {
    const f = facts.find((x) => x.id === m.note && x.statement === m.statement);
    const [d, second] = f ? (saidDays(f.statement, userDay(new Date(f.event_occurred_at ?? f.created_at), of(f).tz)) ?? []).filter((x) => x.day === m.from) : [];
    const parts = f && d && !second ? withDayNow(f.statement, m.now, d, struck.get(f.id)) : null;
    if (parts) struck.set(m.note, parts);
  }
  return struck;
}

/** The sentences of the promises among these notes that name an older amount or day, as Copy deal status writes them, for the days that come up (noteDay). Empty for a note about a person whose own day is over, and for an appointment that a newer note moved from the day set by hand: the note that moved it has the new one. */
async function promisesNow(notes: { id: string; section: string; statement: string; verdict: string }[]): Promise<Map<string, string>> {
  const ids = notes.filter((n) => ["next_steps", "people"].includes(n.section) && n.verdict !== "insufficient" && hasFigures(n.statement)).map((n) => n.id);
  if (ids.length === 0) return new Map();
  type Row = Fact & { events: { agent_id: string; occurred_at: string } };
  const [facts, tasks] = await Promise.all([
    inParts(ids, 100, async (part) => q(await db().from("facts").select("id,project_id,section,statement,created_at,events!inner(agent_id,occurred_at)").in("id", part)) as unknown as Row[]),
    inParts(ids, 100, async (part) => q(await db().from("tasks").select("id,title,description,status,origin_fact_id").in("origin_fact_id", part).order("id")) as Task[]),
  ]);
  const zones = await inParts(Array.from(new Set(facts.map((f) => f.events.agent_id))), 100, async (part) => q(await db().from("profiles").select("id,timezone").in("id", part)) as { id: string; timezone: string }[]);
  const heard = facts.map((f) => ({ ...f, event_occurred_at: f.events.occurred_at }));
  const of = (f: Fact) => ({ agent_id: (f as Row).events.agent_id, tz: zones.find((z) => z.id === (f as Row).events.agent_id)!.timezone });
  // A suggestion that somebody gave a day comes up under it, so its promise says that day.
  const set = await daysSet(tasks.filter((t) => t.status === "suggested").map((t) => t.id), unread);
  const known = (await Promise.all(Array.from(new Set(tasks.flatMap((t) => (set.has(t.id) ? facts.filter((f) => f.id === t.origin_fact_id).map((f) => f.project_id) : [])))).map((id) => movedPromises(id, undefined, true)))).flat();
  const struck = withHandDays(await struckPromises(heard, tasks, of), known, heard, of);
  // A note that is newer than the day set by hand gave the appointment another one.
  const beaten = (f: Fact, now: string) => known.some((m) => m.note === f.id && m.statement === f.statement && ![m.from, m.to].some((day) => namesDay(now, day))) && !namesMore(f.statement) && onlyThere(f.statement);
  return new Map([...struck].map(([id, parts]): [string, string] => { const f = facts.find((x) => x.id === id)!; return [id, f.section === "people" || beaten(f, asNow(parts)) ? "" : asNow(parts)]; }));
}

/** The same for rows of the VA's Today, which hold less of a ticket than the opened one needs. */
async function struckRows(rows: { id: string; title: string }[]): Promise<Map<string, AmountPart[]>> {
  const ids = Array.from(new Set(rows.filter((t) => hasFigures(t.title)).map((t) => t.id)));
  return struckTitles(await decorateTasks(await inParts(ids, 100, async (part) => q(await db().from("tasks").select("*").in("id", part)) as Task[])), false);
}

/**
 * A request with what has changed since it was written, as the draft reads it. The lines on top are newer than the
 * text, and an amount or a day that certainly has a new one is written with it, by the rule that strikes it on the screen.
 * One the User said is not true is a gap from that moment on. standing: a note of the client, without such a figure.
 */
async function requestNow(task: Task, userName: string, today: string): Promise<{ title: string; description: string; changes: string[]; standing: (statement: string) => string }> {
  const [shown] = await decorateTasks([task]);
  const promises = await movedPromises(task.project_id);
  const [changed, { said }] = await Promise.all([changesOn([task]), promiseOf(shown, promises)]);
  const changes = changed.get(task.id) ?? [];
  const gone = changes.filter((c) => c.away).map((c) => ({ ...c, before: null, checked: true }));
  // The sentence of a promise that was moved by hand has the day it has now, wherever it is repeated.
  const asMoved = (text: string) => promises.reduce((said, m) => said.replaceAll(m.statement, m.now), text);
  const without = (text: string) => asMoved(asItStands(amountParts(text, gone, [], today)));
  const words = (text: string) => asMoved(asItStands(amountParts(text, changes.map((c) => (c.away ? { ...c, checked: true } : c)), said ? [said] : [], today, shown)));
  const [line, rest] = [lineForDraft(correctionIn(task.description), shown.day_kind === "for"), withoutCorrection(task.description)];
  const all = await movedDays(task, task.created_at, `${task.title}\n${rest}`);
  // The day another request is needed by is no day of the client either. The one of an appointment it arranges is.
  const others = all.flatMap((m) => m.ticket ?? []);
  const kinds = others.length ? await dayKinds(others, await ticketDays(others), unread) : null;
  const moved = all.filter((m) => !m.ticket || kinds?.get(m.ticket.id)?.day_kind === "for");
  const newer = new Set([...changes.map((c) => (c.by_user ? correctionLine(userName, c.statement) : afterLine("a later conversation", c.away && !c.before ? without(c.statement) : c.statement))), ...moved.filter((m) => !changes.some((c) => c.statement === m.statement)).map((m) => afterLine("a later conversation", m.statement)), ...(line ? [line] : [])].map(asMoved));
  return { title: words(task.title), description: [...newer, withoutCorrection(words(task.description))].filter(Boolean).join("\n\n"), changes: changes.map((c) => c.statement), standing: without };
}

/** What the User answered to the questions on the notes of this client, in the User's own words, each with the day it was given, the oldest first. An answer to a question that a later note replaced is over. */
async function answersFor(projectId: string, eventIds: string[], userName: string, timezone: string): Promise<string[]> {
  type Row = { id: string; section: string; statement: string; supersedes_id: string | null; verdict: string; resolved_at: string | null };
  const rows = await everyOf<Row>(eventIds, (part) => db().from("facts").select("id,section,statement,supersedes_id,verdict,resolved_at").eq("project_id", projectId).in("event_id", part).order("id"), unread);
  const replaced = new Set(rows.filter((n) => !["declined", "insufficient"].includes(n.verdict)).map((n) => n.supersedes_id));
  // Of a note that stands the sentence counts, and the answer beside it.
  const notes = rows.filter((n) => !replaced.has(n.id) && (n.verdict === "insufficient" ? n.resolved_at : ["approved", "edited"].includes(n.verdict) && !n.resolved_at));
  const on = await readOnNotes(notes.map((n) => n.id), unread);
  const first = firstName(userName) ?? "The User";
  return notes
    .flatMap((n) => {
      const answer = on.get(n.id)?.answer;
      return answer?.text && !answer.not_right ? [{ at: answer.at, line: `answer on ${longDay(userDay(new Date(answer.at), timezone))}: "${answer.question ?? n.statement}" ${first} answered: "${answer.text}"` }] : [];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10)
    .reverse()
    .map((a) => a.line);
}

/** asked: who had it written, and with `over` that there is a draft already, loaded in the state `base`. False when somebody else changed that draft since. */
async function writeDraft(task: Task, instructions: string | null, asked?: { by: string; over: boolean; base: unknown }): Promise<boolean> {
  const started = new Date().toISOString();
  const start = { status: "working", error: null, updated_at: started };
  if (asked?.over) {
    // The check and the claim are one statement, so nothing can be saved between them.
    const over = await db().from("task_drafts").update(start).eq("task_id", task.id).or(notChangedSince(asked.by, asked.base)).select("task_id");
    if (over.error) return true;
    if (over.data.length === 0) return false;
  } else {
    const claim = await db().from("task_drafts").upsert({ task_id: task.id, ...start }).select("task_id");
    if (claim.error) return true;
  }
  try {
    const basis = await basisOf(task);
    const project = q(await db().from("projects").select("*").eq("id", task.project_id).single()) as Project;
    const known = (await everyRow((from, to) => db().from("events").select("id,status").eq("project_id", project.id).in("status", ["submitted", "ready", "in_review"]).order("id").range(from, to))) as { id: string; status: string }[];
    const checked = new Set(known.filter((e) => e.status === "submitted").map((e) => e.id));
    const factRows = known.length
      ? await newestIn<{ id: string; section: string; statement: string; event_id: string; supersedes_id: string | null; verified_by: string | null; created_at: string }>(known.map((e) => e.id), 80, (part) => db().from("facts").select("id,section,statement,event_id,supersedes_id,verified_by,created_at").eq("project_id", project.id).in("event_id", part).in("verdict", ["approved", "edited", "pending"]).is("resolved_at", null))
      : [];
    // Of a note and the one that replaced it only the newer one stands. What the User said herself needs no check.
    const replaced = new Set(factRows.map((f) => f.supersedes_id));
    const facts = factRows.filter((f) => !replaced.has(f.id)).map((f) => ({ section: f.section, statement: checked.has(f.event_id) || f.verified_by === project.agent_id ? f.statement : `${f.statement} (unverified)` }));
    const thread = q(await db().from("task_messages").select("sender_role,body").eq("task_id", task.id).neq("sender_role", "system").order("created_at")) as { sender_role: string; body: string }[];
    const user = q(await db().from("profiles").select("name,company,timezone").eq("id", project.agent_id).maybeSingle()) as { name: string; company: string | null; timezone: string | null } | null;
    const timezone = user?.timezone ?? "America/Los_Angeles";
    const today = userDay(new Date(), timezone);
    const [{ changes, standing, ...request }, answers] = await Promise.all([requestNow(task, user?.name ?? "", today), answersFor(project.id, known.map((e) => e.id), user?.name ?? "", timezone)]);
    const out = await draftDeliverable({
      ...request,
      category: task.category,
      clientName: clientSaid(project),
      dealType: dealForModel(project.deal_type),
      area: project.area,
      budget: project.budget,
      facts: [...answers, ...facts.map((f) => `${f.section}: ${standing(f.statement)}`)],
      thread: thread.map((m) => `${m.sender_role === "agent" ? "User" : "Assistant"}: ${m.body}`),
      instructions,
      agentName: (user?.name ?? "").split(" ")[0] || null,
      company: user?.company ?? null,
      today: longDay(today),
    });
    // Only the run that started last may write, so a slow older run cannot replace a newer draft.
    const rows = wrote(await db().from("task_drafts").update({ status: "ready", body: out.body, gaps: out.gaps.map((g) => withoutWrongDays(g, today)), sources: out.sources, model: out.model, error: null, edited_at: null, edited_by: asked?.by ?? null, updated_at: new Date().toISOString() }).eq("task_id", task.id).eq("updated_at", started).select("task_id")) as { task_id: string }[];
    if (rows.length) await audit(null, DRAFTED, "task", task.id, { ...basis, changes, read_at: started });
  } catch (err) {
    logDetail(`draft for ticket ${task.id} failed`, err);
    await db().from("task_drafts").update({ status: "failed", error: draftProblem((err as Error)?.message) ?? DRAFT_FAILED, updated_at: new Date().toISOString() }).eq("task_id", task.id).eq("updated_at", started);
  }
  return true;
}

/** Starts a first draft as soon as a ticket is open, so it is waiting when the VA picks it up. */
function draftLater(task: Task) {
  // A ticket opened by a watch already has its draft on the watch, and notes about several clients need none.
  if (noDraft(task.requested_via)) return;
  const run = () => writeDraft(task, null).catch(() => {});
  try {
    after(run);
  } catch {
    void run();
  }
}

/* ---------- Daily check-in ---------- */

function daysSince(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
}

/** The items a check-in asked about, as the log keeps them. Only ids of this User's own open items count. */
function askedIn(args: any, items: CheckinItem[]): { id: string; title: string }[] {
  const ids: unknown[] = Array.isArray(args.asked) ? args.asked : [];
  return items.filter((it) => ids.includes(it.id)).slice(0, 20).map((it) => ({ id: it.id, title: cutWords(it.title, 140) }));
}

/** The same with what was settled while the VA was asking: the User answered on the phone or in Notique before the check-in was logged. Only this User's own. */
async function askedOf(args: any, items: CheckinItem[], agentId: string): Promise<{ id: string; title: string }[]> {
  const open = askedIn(args, items);
  const gone = (Array.isArray(args.asked) ? args.asked : []).filter((id: unknown): id is string => typeof id === "string" && UUID.test(id) && !items.some((it) => it.id === id)).slice(0, 20);
  if (gone.length === 0) return open;
  // The check-in is logged without them when they cannot be read.
  const [tasks, notes] = await Promise.all([db().from("tasks").select("id,title").eq("agent_id", agentId).in("id", gone), db().from("facts").select("id,statement,events!inner(agent_id)").eq("events.agent_id", agentId).in("id", gone)]);
  const was = [...((tasks.data ?? []) as { id: string; title: string }[]), ...((notes.data ?? []) as unknown as { id: string; statement: string }[]).map((n) => ({ id: n.id, title: n.statement }))];
  return [...open, ...was.map((x) => ({ id: x.id, title: cutWords(x.title, 140) }))];
}

/** What a check-in by text or email asked about a request, the VA has told the User by hand there too. The check-in is logged already, so nothing here fails it. */
async function toldInCheckin(p: Profile, items: CheckinItem[], args: any, email: boolean): Promise<void> {
  const [message, lines] = [typeof args.message === "string" ? args.message : "", args.lines && typeof args.lines === "object" ? args.lines : {}];
  const ids = new Set(askedIn(args, items).map((it) => it.id));
  for (const it of items) {
    if (!ids.has(it.id) || !(it.kind === "waiting" || it.kind === "unreviewed") || !holds(message, it, lines[it.id])) continue;
    // A question too long for the message is only named there, by the title of its ticket.
    if (it.kind === "waiting" && !it.ask) continue;
    await tellByHand(p, it.id, { kind: it.kind === "waiting" ? "question" : "delivered", email }).catch((err) => logDetail("told in a check-in", err));
  }
}

/** Whether the check-in with this id is on record: the VA pressed again because the first answer was lost. */
async function checkinSent(p: Profile, agentId: string, id: string): Promise<boolean> {
  return (q(await db().from("audit_log").select("id").eq("action", "checkin.sent").eq("actor_id", p.id).eq("object_id", agentId).eq("detail->>try", id).limit(1)) as unknown[]).length > 0;
}

/** Writes on a ticket that the VA told its User by hand. Nothing is written when there is nothing the User has to be told. */
async function tellByHand(p: Profile, taskId: unknown, checkin?: { kind: "question" | "delivered"; email: boolean }): Promise<void> {
  const task = await loadTask(p, taskId);
  const said = await withAsks(q(await db().from("task_messages").select("*").eq("task_id", task.id).order("created_at")) as TaskMessage[], unread);
  const given = await givenOn(task, said, unread);
  if (given && !(await openedSince(task, given.at, unread))) await toldByHand(task, given, said, p.id, unread, checkin);
}

/** What the User answered in her own words in the last seven days, newest first. */
async function recentAnswers(agentId: string): Promise<NonNullable<CheckinResult["answers"]>> {
  const said = await answersSince([agentId], new Date(Date.now() - 7 * 86400000).toISOString(), unread);
  if (said.length === 0) return [];
  const names = new Map((q(await db().from("projects").select("id,client_name").in("id", Array.from(new Set(said.map((n) => n.project_id))))) as { id: string; client_name: string }[]).map((x) => [x.id, x.client_name]));
  return said.map((n) => ({ id: n.id, project_id: n.project_id, project_name: names.get(n.project_id) ?? "", title: n.statement, answer: n.answer }));
}

/** What a page that was opened before the release still reads in these two answers. It goes after the release. */
const beforeRelease = {
  queue: (agent: { name: string; timezone: string }) => ({ agent, ticketsDue: [], stats: { overdue: 0, dueSoon: 0, dueToday: 0, verifiedThisWeek: 0 } }),
  checkin: { message: "" },
};

async function buildCheckin(p: Profile, agentId: string): Promise<CheckinResult> {
  const agent = q(await db().from("profiles").select("name,timezone").eq("id", agentId).single()) as { name: string; timezone: string };
  const items = checkinItems(await checkinRows([agentId], (error) => {
    logDetail("check-in", error);
    return new RpcError("That did not load. Try again.", 500);
  }), agentId, new Date(), agent.timezone, agent.name);
  // What the VA asked on each ticket that waits, so the check-in can put the question itself in front of the user.
  const waitingIds = items.filter((it) => it.kind === "waiting").map((it) => it.id);
  const from = new Map<string, string>();
  if (waitingIds.length) {
    const said = await withAsks(await inParts(waitingIds, 100, async (part) => ((await db().from("task_messages").select("id,task_id,sender_id,sender_role,body,created_at").in("task_id", part).in("sender_role", ["va", "agent"]).order("created_at", { ascending: false }).limit(1000)).data ?? []) as Said[]), unread);
    for (const id of waitingIds) {
      const since = askedFrom(said.filter((m) => m.task_id === id));
      if (since) from.set(id, since);
    }
    for (const it of items) {
      const question = it.kind === "waiting" && questionOn(questionIn(said.filter((m) => m.task_id === it.id))?.body ?? "", agent.name);
      // The question itself goes in the message, so a reply from the phone is enough. A very long one stays in Notique.
      if (question && question.length <= 400) it.ask = askOnRequest(it.no_client ? "" : it.project_name, it.title, question);
    }
  }
  // The VA's own question on a note is what the check-in asks.
  const asks = await readOnNotes(items.filter((it) => it.kind === "confirm").map((it) => it.id), unread);
  for (const it of items) {
    if (it.kind !== "confirm" || !it.ask) continue;
    it.question = asks.get(it.id)?.question ?? null;
    it.ask = askWith(it.ask, it.question, saysWho(it.question ?? "", it.project_name, agent.name));
  }
  await markAnswered(items, unread);
  const answers = await recentAnswers(agentId);
  const logs = ((await db().from("audit_log").select("actor_id,detail,at").eq("action", "checkin.sent").eq("object_id", agentId).order("at", { ascending: false }).limit(60)).data ?? []) as { actor_id: string | null; detail: { channel?: string; count?: number; asked?: { id: string; title: string }[] } | null; at: string }[];
  const shown = logs.slice(0, 8);
  const names = await nameMap(shown.map((l) => l.actor_id));
  const history = shown.map((l) => ({ at: l.at, by: (l.actor_id && names[l.actor_id]) || "VA", channel: l.detail?.channel ?? "text", count: l.detail?.count ?? 0, asked: (l.detail?.asked ?? []).map((a) => a.title) }));
  const last = history[0];
  // "Today" is the user's calendar day, not a rolling window.
  const doneToday = !!last && userDay(last.at, agent.timezone) === userDay(new Date(), agent.timezone);

  const told = await noticesOnNotes(agentId, items.filter((it) => it.kind === "confirm").map((it) => it.id)).catch(() => new Map<string, never>());
  for (const it of items) if (it.kind === "confirm") it.notice = told.get(it.id) ?? null;

  // Each item knows when it was last asked about, so the message goes on to the next one.
  markAsked(items, logs.map((l) => ({ at: l.at, asked: (l.detail?.asked ?? []).map((a) => a.id) })), new Date(), agent.timezone);
  waitFromQuestion(items, from, await toldOn(waitingIds).catch(() => new Map<string, string>()), new Date(), agent.timezone);
  hereToday(items, new Map([...from, ...(await notesReached(items.filter((it) => it.kind === "confirm").map((it) => it.id)).catch(() => []))]), new Date(), agent.timezone);

  const reach = await reachFor(agentId).catch(() => null);
  return { items, answers, history, doneToday, reach: { email: !!reach?.email, sms: !!reach?.sms, emailTo: reach?.emailTo ?? null, smsTo: reach?.smsTo ?? null }, ...beforeRelease.checkin };
}

const byAnswer = (notes: Fact[]) => [...notes].sort((a, b) => (b.answer?.at ?? "").localeCompare(a.answer?.at ?? ""));
/** Those of these closed notes that the User answered in her own words, with the answer, the newest first. The User's page knows whether the VA is done with it, the VA's whether it is certainly a yes. */
const answeredOf = (closed: Fact[], on: Awaited<ReturnType<typeof readOnNotes>>, forAgent: boolean): Fact[] =>
  byAnswer(closed.flatMap((f) => {
    const { answer, settled } = on.get(f.id) ?? {};
    return answer ? [{ ...f, answer: { ...answer, ...(forAgent && settled ? { settled: true as const } : {}), ...(!forAgent && leavesIt({ ...f, answer } as SummaryNote) ? { leaves: true as const } : {}) } }] : [];
  }));

async function buildProject(project: Project, forAgent: boolean, withUnverified = false): Promise<ProjectDetail> {
  const [agentRes, assistant, rawEvents, allTasks, allFiles, linkRes, watches] = await Promise.all([
    db().from("profiles").select("id,name,timezone").eq("id", project.agent_id).single(),
    herAssistant(project.agent_id),
    everyRow((from, to) => db().from("events").select("*").eq("project_id", project.id).order("occurred_at", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to)),
    everyRow((from, to) => db().from("tasks").select("*").eq("project_id", project.id).order("created_at", { ascending: false }).order("id").range(from, to)),
    everyRow((from, to) => db().from("files").select("*").eq("project_id", project.id).order("created_at", { ascending: false }).order("id").range(from, to)),
    // She does not get the link.
    forAgent ? null : db().from("share_links").select("id,token,expires_at,revoked_at").eq("project_id", project.id).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1),
    projectWatches(project.id, forAgent),
  ]);
  const agentRow = q(agentRes) as any;
  const allEvents = rawEvents.map((e) => stripEvent(e));
  const submitted = allEvents.filter((e) => e.status === "submitted");
  const submittedBy = Object.fromEntries(rawEvents.map((e) => [e.id, e.submitted_by as string | null]));
  const submittedIds = submitted.map((e) => e.id);
  const verified = new Set(submittedIds);
  // AI notes from conversations the VA has not submitted yet. Shown to the user at once, marked unverified.
  const unchecked = withUnverified ? allEvents.filter((e) => e.status === "ready" || e.status === "in_review") : [];
  const hidden = forAgent ? ["dismissed", "cancelled"] : ["dismissed"];
  const shownTasks = (allTasks as Task[]).filter((t) => !hidden.includes(t.status));
  const taskRows = forAgent ? await asWaiting(shownTasks, unread) : shownTasks;
  let fileRows = allFiles;
  if (forAgent) fileRows = fileRows.filter((f) => !(f.kind === "deliverable" && f.status === "draft") && f.kind !== "source");
  const lastSubmitted = [...submitted].sort((a, b) => (a.submitted_at ?? "").localeCompare(b.submitted_at ?? "")).pop();
  const lastBy = lastSubmitted ? submittedBy[lastSubmitted.id] : null;

  const [noteRows, uncheckedRows, tasks, held, files, verifiers, asked] = await Promise.all([
    // By client, in one order, and the ones of the other conversations are left out here: the ids of a long list do not fit into one address.
    submittedIds.length ? everyRow((from, to) => db().from("facts").select("*").eq("project_id", project.id).in("verdict", ["approved", "edited", "insufficient", "declined"]).order("created_at", { ascending: false }).order("position").order("id").range(from, to)).then((rows) => rows.filter((r) => verified.has(r.event_id))) : [],
    everyOf<any>(unchecked.map((e) => e.id), (part) => db().from("facts").select("*").eq("project_id", project.id).in("event_id", part).in("verdict", ["pending", "approved", "edited", "insufficient"]).order("position", { ascending: true }).order("id"), unread),
    decorateTasks(taskRows, forAgent),
    heldBy(taskRows),
    decorateFiles(fileRows).then((rows) => (forAgent ? latestDelivered(rows) : rows)),
    nameMap(Object.values(submittedBy)),
    forAgent ? questionsOn(taskRows.filter((t) => t.status === "waiting"), project.agent_id) : [],
  ]);
  // What she answered stays on her page while the VA has its conversation open again.
  const answeredAgain = forAgent ? uncheckedRows.filter((r) => r.resolved_at && r.verdict === "insufficient") : [];
  const askers = forAgent ? await askersOf(noteRows.filter((r) => r.verdict === "insufficient" && !r.resolved_at)) : new Map<string, string | null>();
  const left = await leftHer(project.agent_id, [...askers.values(), ...asked.map((a) => a.by)]);
  const [names, struck, on, seen, changed, stillMarked] = await Promise.all([
    nameMap([...noteRows.map((r) => r.verified_by), ...askers.values(), ...asked.map((a) => a.by)]),
    forAgent ? struckTitles(tasks, true) : new Map<string, AmountPart[]>(),
    // The VA's question goes with the note.
    readOnNotes([...noteRows.filter((r) => r.verdict !== "declined"), ...uncheckedRows].map((r) => r.id), unread),
    forAgent ? seenBy(tasks) : new Map<string, string>(),
    // The finished work she has a file of says on that file what the opened request says.
    forAgent ? changesOn(taskRows.filter((t) => t.status === "delivered" && files.some((f) => f.kind === "deliverable" && f.task_id === t.id)), changedAfterForUser) : new Map<string, ChangedSince[]>(),
    forAgent ? markedBack(taskRows) : new Set<string>(),
  ]);

  // Her answer stays under the note once the VA has approved or edited it. A note she put right or confirmed since has her own last word.
  const withAnswer = (f: Fact): Fact => {
    const answer = ["approved", "edited"].includes(f.verdict) && !f.confirmed_by_user && on.get(f.id)?.answer;
    // What she said is not right was about the note as it was before.
    return answer && !answer.not_right ? { ...f, answer } : f;
  };
  let facts: Fact[] = [];
  let needsInput: Fact[] = [];
  let historyFacts: Fact[] = [];
  let userDeclined: Fact[] = [];
  let userAnswered: Fact[] = [];
  let done: Fact[] = [];
  if (submittedIds.length) {
    const decorated = noteRows.map((r) => {
      const ev = submitted.find((e) => e.id === r.event_id);
      const speakers = (ev?.speaker_map ?? {}) as Record<string, string>;
      const fact: Fact = {
        ...r,
        evidence: ((r.evidence ?? []) as Evidence[]).map((e) => ({ ...e, speaker: speakers[e.speaker] || e.speaker })),
        confidence: forAgent ? null : r.confidence === null ? null : Number(r.confidence),
        ai_statement: forAgent ? null : r.ai_statement,
        event_title: ev?.title,
        event_occurred_at: ev?.occurred_at,
        verified_by_name: r.verified_by ? names[r.verified_by] ?? null : null,
        confirmed_by_user: !!r.verified_by && r.verified_by === project.agent_id,
      };
      return withAnswer(fact);
    });
    facts = decorated.filter((f) => !f.resolved_at && (f.verdict === "approved" || f.verdict === "edited"));
    // Kept for the timeline, so a conversation still shows what came out of it after an item is done or replaced.
    historyFacts = decorated.filter((f) => f.resolved_at && (f.verdict === "approved" || f.verdict === "edited"));
    // Items the VA could not settle from the conversation. The user confirms, corrects or rejects them.
    needsInput = decorated.filter((f) => !f.resolved_at && f.verdict === "insufficient");
    // So the VA knows which of those the user said were wrong.
    userDeclined = forAgent ? [] : decorated.filter((f) => f.verdict === "declined" && f.confirmed_by_user);
    // What the User answered takes the note off the lists of what waits, and both of them still read it with her answer.
    const closed = decorated.filter((f) => f.resolved_at && f.verdict === "insufficient");
    needsInput = needsInput.map((f) => ({ ...f, question: on.get(f.id)?.question ?? null, ...(forAgent ? { asked_by: names[askers.get(f.id) ?? ""] ?? null, ...(left.has(askers.get(f.id) ?? "") ? { asker_left: true as const } : {}) } : {}) }));
    userAnswered = answeredOf(forAgent ? closed : closed.filter((f) => unsettled(f, on.get(f.id))), on, forAgent);
    if (!forAgent) {
      // What a later note replaced is history, also where a note that was thrown out stands between the two.
      const old = new Map(decorated.map((f) => [f.id, f.supersedes_id]));
      const replaced = new Set<string>();
      for (const f of [...facts, ...historyFacts, ...closed]) for (let id = f.supersedes_id; id && !replaced.has(id); id = old.get(id) ?? null) replaced.add(id);
      const moved = (f: Fact) => held.some((h) => h.notes.has(f.id) && h.task.origin_fact_id !== f.id && facts.some((x) => x.id === h.task.origin_fact_id));
      done = [...historyFacts, ...closed.filter((f) => !on.get(f.id)?.answer || on.get(f.id)?.settled).map((f) => ({ ...f, answer: on.get(f.id)?.answer ?? null }))]
        .filter((f) => OPEN_SECTIONS.includes(f.section) && !replaced.has(f.id) && !moved(f))
        .sort((a, b) => (b.resolved_at ?? "").localeCompare(a.resolved_at ?? ""));
    }
  }

  if (unchecked.length) {
    if (answeredAgain.length) {
      const again = answeredOf(answeredAgain.map((r) => ({ ...r, evidence: r.evidence ?? [], confidence: null, ai_statement: null, verified_by_name: null, event_title: unchecked.find((e) => e.id === r.event_id)?.title, event_occurred_at: unchecked.find((e) => e.id === r.event_id)?.occurred_at }) as Fact), on, forAgent);
      userAnswered = byAnswer([...userAnswered, ...again]);
    }
    // A question nobody has checked may be one that nobody asked. The User reads it once the VA has, and the one it replaces stays until then.
    const guessed = (r: any) => forAgent && r.section === "questions" && r.verified_by !== project.agent_id;
    const drafts: Fact[] = uncheckedRows.filter((r) => !r.resolved_at && r.verdict !== "insufficient" && !guessed(r)).map((r) => {
      const ev = unchecked.find((e) => e.id === r.event_id);
      const speakers = (ev?.speaker_map ?? {}) as Record<string, string>;
      const confirmed = !!r.verified_by && r.verified_by === project.agent_id;
      return {
        ...withAnswer({ ...r, confirmed_by_user: confirmed }),
        evidence: ((r.evidence ?? []) as Evidence[]).map((e) => ({ ...e, speaker: speakers[e.speaker] || e.speaker })),
        // The VA's work in progress stays private: until submit every note reads as an unchecked AI note.
        verdict: "pending",
        verified_by: null,
        verified_at: null,
        verified_by_name: null,
        confidence: null,
        ai_statement: null,
        unverified: true,
        unsure: r.confidence !== null && Number(r.confidence) < 0.6,
        // The user's own correction is theirs to see. See correctFact.
        confirmed_by_user: confirmed,
        event_title: ev?.title,
        event_occurred_at: ev?.occurred_at,
      } as Fact;
    });
    // What a question that is not shown replaces, by conversation. The read calls that settled as well.
    const unseen = new Map(uncheckedRows.filter((r) => !r.resolved_at && guessed(r)).map((r) => [r.id as string, r]));
    const before = (r: any): string[] => { const ids: string[] = []; for (let id = r.supersedes_id; id && !ids.includes(id); id = unseen.get(id)?.supersedes_id) ids.push(id); return ids; };
    const waits = new Set([...unseen.values()].flatMap((r) => before(r).map((id) => `${r.event_id} ${id}`)));
    // A new note that updates an older one takes its place, so the user never reads two versions side by side. One that was thrown out stands between no two.
    const replaced = new Set<string>([...(await earlierNotes(drafts.map((f) => ({ supersedes_id: f.supersedes_id ?? null })))), ...rawEvents.filter((e) => e.status === "ready" || e.status === "in_review").flatMap((e) => ((Array.isArray(e.settles) ? e.settles : []) as string[]).filter((id) => !waits.has(`${e.id} ${id}`)))]);
    // Once it is answered itself, nothing waits for it any more.
    for (const r of unseen.values()) if (replaced.has(r.id)) for (const id of before(r)) replaced.add(id);
    facts = [...drafts.filter((f) => !replaced.has(f.id)).sort((a, b) => (b.event_occurred_at ?? "").localeCompare(a.event_occurred_at ?? "")), ...facts.filter((f) => !replaced.has(f.id))];
  }

  // A note does not stand as checked while a newer one about the same thing waits for the User's answer, or for the VA after
  // it. That one is on the page with its own mark. A question asks about a note and takes the place of none but a question.
  const rowOf = new Map([...noteRows, ...uncheckedRows].map((r) => [r.id as string, r as { section: string; supersedes_id: string | null }]));
  const inDoubt = new Set<string>();
  for (const f of [...needsInput, ...userAnswered.filter((x) => !on.get(x.id)?.settled)]) {
    const replaces = (id: string) => !inDoubt.has(id) && (f.section !== "questions" || rowOf.get(id)?.section === "questions");
    for (let id = f.supersedes_id; id && replaces(id); id = rowOf.get(id)?.supersedes_id ?? null) inDoubt.add(id);
  }
  historyFacts = [...facts.filter((f) => inDoubt.has(f.id)), ...historyFacts];
  facts = facts.filter((f) => !inDoubt.has(f.id));

  // A price or a decision a newer note has replaced is history. A question and its answer stay as they were.
  const newer = new Set([...facts, ...historyFacts].map((f) => f.supersedes_id));
  userAnswered = userAnswered.filter((f) => f.section === "questions" || !newer.has(f.id));
  if (forAgent) {
    // A question of the notes speaks about her by name. She reads it as one put to her.
    const toHer = (f: Fact): Fact => (f.section === "questions" ? { ...f, statement: questionToUser(project.client_name, f.statement, agentRow.name) } : f);
    [needsInput, userAnswered] = [needsInput.map(toHer), userAnswered.map(toHer)];
  }

  // A promise or a request says whether its ticket was delivered. One sent back for changes is open again.
  const delivered = new Map([...taskRows].filter((t) => t.status === "delivered" && t.origin_fact_id && t.delivered_at).sort((a, b) => (a.delivered_at as string).localeCompare(b.delivered_at as string)).map((t) => [t.origin_fact_id, t.delivered_at]));
  const withDelivery = (f: Fact): Fact => (f.section === "next_steps" && isWork(f.tag ?? null) ? { ...f, work_delivered_at: delivered.get(f.id) ?? null } : f);
  // Of the notes one ticket has hung on, only the one it hangs on now is shown as what stands.
  const now = new Set(tasks.map((t) => t.origin_fact_id));
  const over = new Set(held.filter((h) => facts.some((f) => f.id === h.task.origin_fact_id)).flatMap((h) => [...h.notes].filter((id) => !now.has(id))));
  facts = facts.filter((f) => !over.has(f.id));
  // Where the page waits for the VA to check a later conversation, a promise keeps its old words, and with them its old day.
  const known = new Set([...facts, ...historyFacts, ...needsInput, ...userAnswered].map((f) => f.id));
  const said = withUnverified ? held : held.filter((h) => !h.task.origin_fact_id || known.has(h.task.origin_fact_id));
  [facts, historyFacts, needsInput, userAnswered] = (await Promise.all([facts, historyFacts, needsInput, userAnswered].map(withDayKind))).map((list) => withTicketDay(list, tasks, said).map(withDelivery));

  let lastVerified: ProjectDetail["lastVerified"] = null;
  if (lastSubmitted?.submitted_at) {
    lastVerified = { at: lastSubmitted.submitted_at, by: (lastBy && verifiers[lastBy]) || (forAgent ? "" : "the VA team") };
  }

  return {
    project,
    agent: agentRow,
    va: assistant?.name ? { id: assistant.id, name: assistant.name } : null,
    events: forAgent ? rawEvents.filter((e) => e.status === "submitted" || (withUnverified && ["ready", "in_review", "escalated"].includes(e.status))).map((e) => ({ ...stripEvent(e, true, withUnverified), by_user: e.created_by === project.agent_id, ...(e.status === "submitted" ? { verified_by: verifiers[e.submitted_by] ?? null } : {}) })) : allEvents,
    processingEvents: allEvents.filter((e) => e.status === "processing" || e.status === "extracting").length,
    facts,
    historyFacts,
    needsInput,
    userDeclined,
    userAnswered,
    ...(forAgent ? {} : { closed: done }),
    tasks: forAgent
      ? tasks.map((task) => {
          const t = { ...task, ...(struck.has(task.id) ? { title_parts: struck.get(task.id) } : {}), ...(seen.has(task.id) ? { seen_by: seen.get(task.id) } : {}) };
          if (t.status !== "waiting") return t;
          const on = asked.find((a) => a.task.id === t.id);
          return { ...t, asked_by: names[on?.by ?? ""] ?? null, ...(left.has(on?.by ?? "") ? { asker_left: true as const } : {}), question: on?.text };
        })
      : tasks,
    files: files.map((f) => (f.kind === "deliverable" && (changed.get(f.task_id ?? "")?.length || stillMarked.has(f.task_id ?? "")) ? { ...f, changed: true as const, changed_after: changed.get(f.task_id ?? "") } : f)),
    shareLink: linkRes ? (q(linkRes) as any[])[0] ?? null : null,
    pendingEvents: allEvents.filter((e) => BEING_CHECKED.includes(e.status)).length,
    pendingDue: allEvents.filter((e) => BEING_CHECKED.includes(e.status) && e.due_at).map((e) => e.due_at as string).sort().pop() ?? null,
    // What the user sent that is still being verified, so it shows on the timeline right away.
    pendingList: allEvents
      .filter((e) => (withUnverified ? ["processing", "extracting"] : BEING_CHECKED).includes(e.status))
      .map((e) => {
        // A note the User sent is on their page in their own words until it is read.
        const sent = withUnverified && e.source === "note" ? rawEvents.find((r) => r.id === e.id && r.created_by === project.agent_id)?.raw_text : null;
        return { id: e.id, title: e.title, occurred_at: e.occurred_at, source: e.source, ...(sent ? { text: sent.slice(0, 300) as string } : {}) };
      }),
    lastVerified,
    watches,
    // A failed email is not shown to the user, who did not add it and can do nothing about it.
    failedUploads: stillUnread(rawEvents).filter((e) => !(forAgent && e.source === "email")).map((e) => ({ id: e.id as string, title: e.title as string, ...((forAgent ? needsCopy(e) : triedInVain(e)) ? { unreadable: true as const } : {}), ...(forAgent && e.created_by === project.agent_id ? { by_user: true as const } : {}) })),
  };
}

/** An address that somebody has already. A closed account is in no list above, so it says so. */
const emailTaken = ([has]: Pick<Profile, "closed_at">[]) => new RpcError(has && isClosed(has) ? "This email belongs to a closed account." : "An account with this email already exists.");

/** Lent to the modules that live outside this file (client contacts, mail). */
const kit: ServerKit = {
  RpcError,
  me,
  staff,
  assertAgentAccess,
  loadProject,
  audit,
  insertLines,
  runExtraction,
  failEvent,
  background(work) {
    const run = () => work().catch((err) => console.error("background work failed", err));
    try {
      after(run);
    } catch {
      void run();
    }
  },
};

/** Daily job: collects new client email for every connected mailbox. No paid read starts after deadlineAt. */
export function syncMail(deadlineAt: number) {
  return syncAllMailboxes(kit, deadlineAt);
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

export const PUBLIC_FUNCTIONS = new Set(["setupStatus", "setupAdmin", "shareView", "notiqueContact"]);

export const handlers: Record<string, Handler> = {
  /* ---------- setup and session ---------- */

  async setupStatus() {
    const res = await db().from("profiles").select("id", { count: "exact", head: true });
    if (res.error) {
      logDetail("setup status", res.error);
      return { needsSetup: false, ready: false, problem: UNAVAILABLE };
    }
    return { needsSetup: (res.count ?? 0) === 0, ready: true, problem: null };
  },

  async setupAdmin(_ctx, args) {
    const existing = await db().from("profiles").select("id", { count: "exact", head: true });
    if (existing.error) {
      logDetail("setup", existing.error);
      throw new RpcError(UNAVAILABLE, 500);
    }
    if ((existing.count ?? 0) > 0) throw new RpcError("Setup is already complete. Ask an admin to create your account.", 403);
    const email = str(args.email, "Email", 200).toLowerCase();
    const name = str(args.name, "Name", 80);
    const pw = password(args.password, "Password");
    const created = await db().auth.admin.createUser({ email, password: pw, email_confirm: true });
    if (created.error || !created.data.user) throw accountNotCreated(created.error);
    const inserted = await db().from("profiles").insert({ id: created.data.user.id, email, name, role: "admin", timezone: args.timezone ? timezone(args.timezone) : "America/Los_Angeles" }).select("id");
    if (inserted.error) {
      await db().auth.admin.deleteUser(created.data.user.id);
      logDetail("profile not saved", inserted.error);
      throw new RpcError(NOT_SAVED, 500);
    }
    return { ok: true };
  },

  async me(ctx): Promise<MeResult> {
    const p = me(ctx);
    let assistant: string | null = null;
    let answered = false;
    let given: string | null = null;
    let ways = {};
    if (p.role === "agent") {
      // Only a zone that was kept is an answer for good. One taken over from a phone is asked about again on the next other one.
      const [zone] = q(await db().from("audit_log").select("detail").eq("action", "profile.timezone").eq("object_id", p.id).eq("actor_id", p.id).order("at", { ascending: false }).limit(1)) as { detail: { timezone?: string; before?: string; chosen?: boolean } | null }[];
      answered = !!zone && (zone.detail?.chosen === true || zone.detail?.timezone === zone.detail?.before);
      const hers = await assistantOnHome(p);
      assistant = hers.name;
      given = hers.given;
      ways = await waysFor(p.id, hers.id);
    }
    const agents = await agentSummaries(p);
    return { profile: p, agents, ...(p.role === "va" ? await lostUsers(p.id, agents.map((a) => a.id), unread) : {}), assistant, ...(given ? { new_assistant: given } : {}), ...ways, timezone_answered: answered, mail: practiceMailAllowed(), ...(p.role === "agent" ? { push_key: pushKey(), notices: await noticeWays(p.id).catch(() => ({ phone: 0, email: false, text: false })) } : {}) };
  },

  /**
   * The User turned notices on on this phone. Sent again for a phone that is saved already, it changes nothing and says
   * nothing. quiet: the page repairs an address that was lost or changed, so she gets no first notice again.
   */
  async savePushDevice(ctx, args): Promise<{ ok: true }> {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("This action is only available to Users.", 403);
    if (!pushKey()) throw new RpcError(NOT_SET_UP, 503);
    const phone = deviceFrom(args);
    if (!phone) throw new RpcError("Notices do not work in this browser.");
    const [saved] = q(await db().from("push_devices").select("agent_id,p256dh,auth").eq("endpoint", phone.endpoint).limit(1)) as { agent_id: string; p256dh: string; auth: string }[];
    if (saved?.agent_id === p.id && saved.p256dh === phone.p256dh && saved.auth === phone.auth) return { ok: true };
    // Another User who signs in on this phone takes it over.
    wrote(await db().from("push_devices").upsert({ ...phone, agent_id: p.id }).select("agent_id"));
    if (args.quiet !== true) kit.background(() => sendOn(p.id, phone));
    return { ok: true };
  },

  /** Notices are off on this phone: she turned them off, or signed out. */
  async removePushDevice(ctx, args): Promise<{ ok: true }> {
    const p = me(ctx);
    if (typeof args.endpoint === "string") wrote(await db().from("push_devices").delete().eq("endpoint", args.endpoint).eq("agent_id", p.id).select("agent_id"));
    return { ok: true };
  },

  /** The User's answer to whether the times follow her phone. Once the zone is kept, it is not asked again. chosen: she picked it herself while her phone was in another one, which says as much. */
  async saveMyTimezone(ctx, args) {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("This action is only available to Users.", 403);
    const next = timezone(args.timezone);
    // The zone an account has can always be kept.
    if (next !== p.timezone && !ZONES.some(([id]) => id === next)) throw new RpcError("Choose a time zone from the list.");
    if (next !== p.timezone) wrote(await db().from("profiles").update({ timezone: next }).eq("id", p.id).select("id"));
    // This row is the answer, so a failed write must not pass for one.
    wrote(await db().from("audit_log").insert({ actor_id: p.id, action: "profile.timezone", object_type: "profile", object_id: p.id, detail: { timezone: next, before: p.timezone, ...(args.chosen === true ? { chosen: true } : {}) } }));
    return { ok: true };
  },

  /** The User has read that somebody else is the assistant now. */
  async seenAssistant(ctx) {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("This action is only available to Users.", 403);
    await sawAssistant(p.id, unsaved);
    return { ok: true };
  },

  async completeOnboarding(ctx) {
    const p = me(ctx);
    wrote(await db().from("profiles").update({ onboarded_at: new Date().toISOString() }).eq("id", p.id).select("id"));
    return { ok: true };
  },

  /* ---------- admin ---------- */

  async adminListUsers(ctx): Promise<AdminUser[]> {
    admin(ctx);
    const users = (await everyRow((from, to) => db().from("profiles").select("*").order("created_at").order("id").range(from, to))) as Profile[];
    const links = (await everyRow((from, to) => db().from("assignments").select("*").order("agent_id").order("va_id").range(from, to))) as (Assignment & { agent_id: string })[];
    const prefs = ((await db().from("contact_prefs").select("*")).data ?? []) as (ContactPrefs & { agent_id: string })[];
    const phones = ((await db().from("push_devices").select("agent_id")).data ?? []) as { agent_id: string }[];
    const here = await lastHere(users);
    const worked = new Map(await Promise.all(users.filter((u) => isClosed(u) && u.role !== "agent").map(async (u) => [u.id, await hasWork(u.id).catch(() => true)] as const)));
    return users.map((u) => {
      const c = prefs.find((x) => x.agent_id === u.id);
      return { ...u, assigned_agent_ids: links.filter((l) => l.va_id === u.id).map((l) => l.agent_id), served_by: vasInOrder(links.filter((l) => l.agent_id === u.id)), contact: c || u.role === "agent" ? { phone: c?.phone ?? null, notify: c?.notify ?? "off", brief: c?.brief ?? "off", devices: phones.filter((d) => d.agent_id === u.id).length } : null, last_seen_at: here.get(u.id), ...(worked.has(u.id) ? { work: worked.get(u.id) } : {}) };
    });
  },

  async adminService(ctx) {
    admin(ctx);
    return serviceState();
  },

  async adminCreateUser(ctx, args) {
    const p = admin(ctx);
    const email = str(args.email, "Email", 200).toLowerCase();
    const name = str(args.name, "Name", 80);
    const role = str(args.role, "Role", 10);
    if (!["admin", "va", "agent"].includes(role)) throw new RpcError("Choose User, VA or Admin.");
    const pw = password(args.password, "Password");
    // Read before the account exists, so a wrong number creates nothing.
    const phone = role === "admin" ? null : mobileNumber(args.phone);
    const created = await db().auth.admin.createUser({ email, password: pw, email_confirm: true });
    if (created.error || !created.data.user) {
      if (/already/i.test(created.error?.message ?? "")) throw emailTaken(q(await db().from("profiles").select("closed_at").eq("email", email).limit(1)));
      throw accountNotCreated(created.error);
    }
    const insert = await db()
      .from("profiles")
      .insert({ id: created.data.user.id, email, name, role, company: optStr(args.company, 120), timezone: args.timezone ? timezone(args.timezone) : "America/Los_Angeles" })
      .select("*")
      .single();
    if (insert.error) {
      await db().auth.admin.deleteUser(created.data.user.id);
      logDetail("profile not saved", insert.error);
      throw new RpcError(NOT_SAVED, 500);
    }
    if (phone) {
      const saved = await db().from("contact_prefs").insert({ agent_id: created.data.user.id, phone });
      if (saved.error) {
        await db().auth.admin.deleteUser(created.data.user.id);
        logDetail("mobile number not saved", saved.error);
        throw new RpcError(NOT_SAVED, 500);
      }
    }
    await audit(p, "user.create", "profile", created.data.user.id, { role });
    return { ...insert.data, contact: phone ? { phone, notify: "off", brief: "off" } : null };
  },

  async adminUpdateUser(ctx, args) {
    const p = admin(ctx);
    const id = str(args.user_id, "User");
    const patch: Record<string, unknown> = {};
    let roleBefore: { role: string; write_to: string | null } | null = null;
    const email = "email" in args ? str(args.email, "Email", 200).toLowerCase() : null;
    if (email && !EMAIL_SHAPE.test(email)) throw new RpcError("Enter an email address.");
    if (typeof args.name === "string") patch.name = str(args.name, "Name", 80);
    if ("company" in args) patch.company = optStr(args.company, 120);
    if (typeof args.timezone === "string") patch.timezone = timezone(args.timezone);
    if ("write_to" in args) patch.write_to = emailAddress(kit, args.write_to);
    if (typeof args.role === "string") {
      if (!["admin", "va", "agent"].includes(args.role)) throw new RpcError("Choose User, VA or Admin.");
      const current = q(await db().from("profiles").select("role,write_to").eq("id", id).maybeSingle()) as { role: string; write_to: string | null } | null;
      if (!current) throw new RpcError("Account not found.", 404);
      if (current.role !== args.role) {
        if (id === me(ctx).id) throw new RpcError("You cannot change your own role.");
        if (current.role === "agent") {
          const has = await accountHolds(id, (error) => {
            logDetail("role change", error);
            return new RpcError("The role was not changed. Try again.", 500);
          });
          if (has.clients || has.requests) throw new RpcError(`This User has ${has.clients ? "clients" : "requests"}. Create a separate VA account instead.`);
        }
        patch.write_to = null;
        patch.role = args.role;
        roleBefore = current;
      }
    }
    // The sign in and the profile hold the same address. When the profile cannot take the new one, the sign in goes back.
    let before: string | null = null;
    if (email) {
      const current = q(await db().from("profiles").select("email").eq("id", id).maybeSingle()) as { email: string } | null;
      if (!current) throw new RpcError("Account not found.", 404);
      if (current.email !== email) {
        // Asked here, because the sign in service does not say why it refuses an address that is taken.
        const taken = q(await db().from("profiles").select("closed_at").eq("email", email).limit(1)) as Pick<Profile, "closed_at">[];
        if (taken.length) throw emailTaken(taken);
        const moved = await db().auth.admin.updateUserById(id, { email, email_confirm: true });
        if (moved.error) {
          logDetail("email not changed", moved.error);
          throw new RpcError("The email was not changed. Check it and try again.");
        }
        before = current.email;
        patch.email = email;
      }
    }
    if (Object.keys(patch).length === 0) return { ok: true };
    const saved = await db().from("profiles").update(patch).eq("id", id).select("id");
    if (before && saved.error) {
      const back = await db().auth.admin.updateUserById(id, { email: before, email_confirm: true });
      if (back.error) logDetail("email not put back", back.error);
    }
    wrote(saved);
    if (before) await audit(p, "user.email", "profile", id);
    // Two admins who do this to each other at the same moment must not leave nobody, so it is looked at after.
    if (roleBefore?.role === "admin" && !(q(await openOnly(db().from("profiles").select("id").eq("role", "admin")).limit(1)) as unknown[]).length) {
      wrote(await db().from("profiles").update(roleBefore).eq("id", id).select("id"));
      throw new RpcError("The last admin stays.");
    }
    if (roleBefore) {
      try {
        // A number given for one role is not shown to the people of the other, and phones with notices on were a User's.
        wrote(await db().from("contact_prefs").delete().eq("agent_id", id).select("agent_id"));
        wrote(await db().from("push_devices").delete().eq("agent_id", id).select("agent_id"));
        // Old assignments no longer make sense under the new role.
        wrote(await db().from("assignments").delete().or(`va_id.eq.${id},agent_id.eq.${id}`));
      } catch (err) {
        // The old role comes back, so the next Save changes it again and takes all of this away.
        const back = await db().from("profiles").update(roleBefore).eq("id", id).select("id");
        if (back.error) logDetail("role not put back", back.error);
        throw err;
      }
    }
    return { ok: true };
  },

  /** Runs extraction on an existing transcript with each given model and returns the drafts side by side. Saves nothing. */
  async adminCompareModels(ctx, args) {
    admin(ctx);
    const event = await loadEvent(me(ctx), args.event_id);
    const models: string[] = Array.isArray(args.models) ? args.models.filter((m: unknown) => typeof m === "string" && /^[\w.\-:/]+$/.test(m)).slice(0, 4) : [];
    if (models.length === 0) throw new RpcError("List one to four model ids.");
    const project = q(await db().from("projects").select("*").eq("id", event.project_id).single()) as Project;
    const { timezone } = q(await db().from("profiles").select("timezone").eq("id", project.agent_id).single()) as { timezone: string };
    const lines = (await fetchLines(event.id)).map((l) => ({ start_ms: l.start_ms, speaker: l.speaker, text: l.text }));
    const results = await Promise.all(
      models.map(async (model) => {
        const started = Date.now();
        try {
          const out = await extractFacts({ lines, eventTitle: event.title, eventType: event.event_type, occurredAt: event.occurred_at, timezone, project, priorFacts: [], writtenBy: await writerOf(event as unknown as { source: string; created_by: string | null }, null), model });
          return { model, ms: Date.now() - started, summary: out.summary, speakers: out.speakers, facts: out.facts.map((f) => ({ section: f.section, statement: f.statement, confidence: f.confidence, lines: f.lineIdx.map((i) => i + 1), task: f.suggested_task?.title ?? null })) };
        } catch (err) {
          logDetail(`compare ${model}`, err);
          return { model, ms: Date.now() - started, error: "This did not finish." };
        }
      }),
    );
    return { lines: lines.length, results };
  },

  async adminResetPassword(ctx, args) {
    const p = admin(ctx);
    const id = str(args.user_id, "User");
    // The own one is changed with the password it has now.
    if (id === p.id) throw new RpcError("Change your own password in the account menu.", 403);
    const pw = password(args.password, "New password");
    const res = await db().auth.admin.updateUserById(id, { password: pw });
    if (res.error) {
      logDetail("password not changed", res.error);
      throw new RpcError("The password was not changed. Try again.");
    }
    await audit(p, "user.reset_password", "profile", id);
    // Every phone is signed out now, a lost one too, so none of them gets a notice any more.
    wrote(await db().from("push_devices").delete().eq("agent_id", id).select("agent_id"));
    // The address it signs in with now, which a page loaded earlier may not know.
    return { email: res.data.user.email };
  },

  async adminSetAssignment(ctx, args) {
    const p = admin(ctx);
    const va_id = uid(args.va_id, "VA");
    const agent_id = uid(args.agent_id, "User");
    if (typeof args.on !== "boolean") throw new RpcError(NOT_SAVED);
    const pair = q(await openOnly(db().from("profiles").select("id,role").in("id", [va_id, agent_id]))) as { id: string; role: string }[];
    if (pair.length < 2 || pair.find((x) => x.id === va_id)?.role === "agent" || pair.find((x) => x.id === agent_id)?.role !== "agent") throw new RpcError(NOT_SAVED);
    const before = (await herAssistant(agent_id))?.id ?? null;
    if (args.on) {
      wrote(await db().from("assignments").upsert({ va_id, agent_id }).select("va_id"));
    } else {
      await stopTimers(p, va_id, agent_id);
      wrote(await db().from("assignments").delete().eq("va_id", va_id).eq("agent_id", agent_id).select("va_id"));
    }
    await audit(p, args.on ? "assignment.add" : "assignment.remove", "profile", va_id, { agent_id });
    await tellAssistant(agent_id, before);
    return { ok: true };
  },

  /**
   * Gives a User another assistant in place of the one the screen showed (was), or takes the only one away. The new one
   * is put a moment before the old one, so of several VAs the chosen one is the assistant. Answers who serves the User now.
   */
  async adminSetAssistant(ctx, args): Promise<{ served_by: string[] }> {
    const p = admin(ctx);
    const agent_id = uid(args.agent_id, "User");
    const [va_id, was] = [args.va_id, args.was].map((id) => (id === null ? null : uid(id, "VA")));
    const people = q(await openOnly(db().from("profiles").select("id,role").in("id", va_id ? [agent_id, va_id] : [agent_id]))) as { id: string; role: string }[];
    if (people.find((x) => x.id === agent_id)?.role !== "agent" || (va_id && people.find((x) => x.id === va_id)?.role !== "va")) throw new RpcError(NOT_SAVED);
    const read = async () => q(await db().from("assignments").select("va_id,created_at").eq("agent_id", agent_id)) as Assignment[];
    const links = await read();
    const now = vasInOrder(links)[0] ?? null;
    const old = links.find((l) => l.va_id === was);
    // Pressed again after a lost answer: it is done.
    if (now === va_id && (!old || was === va_id)) return { served_by: vasInOrder(links) };
    // Somebody else changed it since the page was loaded. Half of it may be done by a first press.
    if ((now !== was && now !== va_id) || (!va_id && links.length > 1)) throw new RpcError(JUST_CHANGED, 409);
    // While the new one does not serve the User yet, a timer that runs can be told to be the old one's.
    if (was && old) await stopTimers(p, was, agent_id);
    if (va_id) {
      // The new one is there before the old one goes, so the User is never without.
      wrote(await db().from("assignments").upsert({ va_id, agent_id, ...(old?.created_at ? { created_at: new Date(Date.parse(old.created_at) - 1).toISOString() } : {}) }).select("va_id"));
      if (!links.some((l) => l.va_id === va_id)) await audit(p, "assignment.add", "profile", va_id, { agent_id });
    }
    if (was && old) {
      wrote(await db().from("assignments").delete().eq("va_id", was).eq("agent_id", agent_id).select("va_id"));
      await audit(p, "assignment.remove", "profile", was, { agent_id });
    }
    await tellAssistant(agent_id, was);
    return { served_by: vasInOrder(await read()) };
  },

  /* ---------- projects ---------- */

  async listProjects(ctx, args): Promise<ProjectListItem[]> {
    const p = me(ctx);
    const agentId = p.role === "agent" ? p.id : str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    return projectList(agentId, p.role === "agent");
  },

  /** For staff who look at what a User sees: what her home reads. It writes nothing. */
  async previewHome(ctx, args): Promise<HomePreview> {
    const p = staff(ctx);
    const agentId = uid(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const user = q(await db().from("profiles").select("*").eq("id", agentId).eq("role", "agent").maybeSingle()) as Profile | null;
    if (!user) throw new RpcError("User not found.", 404);
    const [hers, projects] = await Promise.all([assistantOnHome(user), projectList(user.id, true)]);
    return { timezone: user.timezone, assistant: hers.name, ...(hers.given ? { new_assistant: hers.given } : {}), projects };
  },

  async createProject(ctx, args): Promise<Project> {
    const p = me(ctx);
    const agentId = p.role === "agent" ? p.id : str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const deal = DEAL_TYPES.includes(args.deal_type) ? args.deal_type : "other";
    const twinProject = await recentTwin<Project>("projects", { agent_id: agentId, client_name: str(args.client_name, "Client name", 80), created_by: p.id });
    if (twinProject) return twinProject;
    await nameFree(p, agentId, args.client_name);
    const row = wrote(
      await db()
        .from("projects")
        .insert({ agent_id: agentId, client_name: str(args.client_name, "Client name", 80), deal_type: deal, area: optStr(args.area, 120), budget: optStr(args.budget, 60), created_by: p.id })
        .select("*")
        .single(),
    ) as Project;
    await audit(p, "project.create", "project", row.id);
    return row;
  },

  async updateProject(ctx, args): Promise<Project> {
    const p = me(ctx);
    const project = await loadClient(p, args.project_id);
    const patch: Record<string, unknown> = {};
    if (typeof args.client_name === "string") patch.client_name = str(args.client_name, "Client name", 80);
    if (patch.client_name && patch.client_name !== project.client_name) await nameFree(p, project.agent_id, patch.client_name, project.id);
    if ("area" in args) patch.area = optStr(args.area, 120);
    if ("budget" in args) patch.budget = optStr(args.budget, 60);
    if (DEAL_TYPES.includes(args.deal_type)) patch.deal_type = args.deal_type;
    if (args.archive === true && !project.archived_at) {
      await audit(p, PAST, "project", project.id, { paused: await toPast(project, unsaved) });
    }
    if (args.archive === false) await backFromPast(p, project);
    if (Object.keys(patch).length === 0) return q(await db().from("projects").select("*").eq("id", project.id).single()) as Project;
    return wrote(await db().from("projects").update(patch).eq("id", project.id).select("*").single()) as Project;
  },

  /** Only a client nothing hangs on. It is counted here again, because something may have been added since the screen offered this. */
  async deleteProject(ctx, args) {
    const p = me(ctx);
    const project = await loadClient(p, args.project_id);
    if (!(await hasNothing(project.id))) throw new RpcError("This client is not empty any more. Move the client to past clients.", 409);
    wrote(await db().from("projects").delete().eq("id", project.id).select("id"));
    await audit(p, "project.delete", "project", project.id, { agent_id: project.agent_id, client_name: project.client_name });
    return { ok: true };
  },

  async getProject(ctx, args): Promise<ProjectDetail> {
    const p = me(ctx);
    const project = await loadProject(p, args.project_id);
    const asUser = p.role === "agent" || args.as_agent === true;
    // Contacts and what a note said before a correction are read here and not in buildProject, which the public share page also uses.
    const [detail, contacts, allNews] = await Promise.all([buildProject(project, asUser, asUser), projectContacts(project.id), asUser ? [] : newsFrom([project.agent_id], p, unread, true)]);
    const [struck, { tasks, ...off }, facts, last_talk] = await Promise.all([(asUser ? struckPromises : struckForAll.bind(null, project.id))(detail.facts, detail.tasks, () => ({ agent_id: project.agent_id, tz: detail.agent.timezone })), asUser ? forHerPage(detail.tasks, project) : withMarks(p, detail.tasks).then(withNewMessages).then((tasks) => ({ tasks })), withCorrectedFrom(detail.facts).then((notes) => (asUser ? notes : withLateDays(notes))), asUser ? null : lastTalk(detail.events, unread)]);
    const news = allNews.filter((n) => n.project_id === project.id);
    const unopened = [...new Set([...news.map(placeOf), ...tasks.filter((t) => t.mark).map((t) => `task:${t.id}`)])];
    const empty = !project.is_own && detail.events.length + detail.tasks.length + detail.files.length === 0 && contacts?.length === 0 && (await hasNothing(project.id));
    const events = asUser ? await withSummariesThatHold(detail.events, new Set(facts.filter((f) => f.corrected_from !== undefined).map((f) => f.id)), unread) : detail.events;
    return { ...detail, events, ...(asUser ? {} : { unopened, last_talk }), ...off, tasks, facts: facts.map((f) => (struck.has(f.id) ? { ...f, statement_parts: struck.get(f.id) } : f)), ...(detail.userAnswered ? { userAnswered: await withCorrectedFrom(detail.userAnswered) } : {}), contacts, empty };
  },

  /* ---------- uploads and files ---------- */

  async createUpload(ctx, args) {
    const p = me(ctx);
    const project = args.project_id === NONE ? await noClientCard(p, args.agent_id) : await loadProject(p, args.project_id);
    if (typeof args.name !== "string" || !args.name.trim()) throw new RpcError(UPLOAD_FAILED);
    // Keep the end of the name, which carries the extension the reader depends on.
    const safe = args.name.trim().replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";
    const path = `${project.agent_id}/${project.id}/${randomUUID()}-${safe}`;
    const res = await db().storage.from(BUCKET).createSignedUploadUrl(path);
    if (res.error || !res.data) {
      logDetail("upload did not start", res.error);
      throw new RpcError("The upload did not start. Try again.", 500);
    }
    return { path, token: res.data.token };
  },

  /** What became of uploads whose page went away on the phone: the paths that a file or a conversation of this User holds, and whether the request they were for was made. */
  async uploadsHere(ctx, args): Promise<{ paths: string[]; task: boolean }> {
    const p = me(ctx);
    const paths: string[] = (Array.isArray(args.paths) ? args.paths : []).filter((x: unknown): x is string => typeof x === "string" && x.length <= 400 && ownKey(x, `${p.id}/${x.split("/")[1]}/`)).slice(0, 10);
    const id = args.task ? triedId(args.task) : null;
    const [files, audio, sources, task] = await Promise.all([
      paths.length ? db().from("files").select("path").in("path", paths) : null,
      paths.length ? db().from("events").select("audio_path").in("audio_path", paths) : null,
      paths.length ? db().from("events").select("source_path").in("source_path", paths) : null,
      id ? sentBefore("tasks", id, { created_by: p.id }) : null,
    ]);
    const found = [...(files ? q(files) : []), ...(audio ? q(audio) : []), ...(sources ? q(sources) : [])].flatMap((r) => Object.values(r));
    return { paths: paths.filter((x) => found.includes(x)), task: !!task };
  },

  async addFile(ctx, args): Promise<FileRow> {
    const p = me(ctx);
    const project = await loadProject(p, args.project_id);
    const kind = optStr(args.kind, 20) ?? "";
    if (!["project", "attachment", "deliverable"].includes(kind)) throw new RpcError(UPLOAD_FAILED);
    if (kind === "deliverable" && !isStaff(p)) throw new RpcError("Only the VA can add finished work.", 403);
    const path = optStr(args.path, 400);
    const url = optStr(args.url, 1000);
    if (!path && !url) throw new RpcError("Add a file or a link.");
    if (path && !ownKey(path, `${project.agent_id}/${project.id}/`)) throw new RpcError(UPLOAD_FAILED);
    if (url) {
      let ok = false;
      try {
        const u = new URL(url);
        ok = (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
      } catch {
        ok = false;
      }
      if (!ok) throw new RpcError("Paste the whole address.");
    }
    let taskId: string | null = null;
    if (args.task_id) {
      const task = await loadTask(p, args.task_id);
      if (task.project_id !== project.id) throw new RpcError("That ticket is for another client.");
      if (kind === "deliverable" && !OPEN_WORK.includes(task.status)) throw new RpcError("This ticket is closed, so files cannot be added.", 409);
      taskId = task.id;
    }
    let eventId: string | null = null;
    if (args.event_id) {
      const event = await loadEvent(p, args.event_id);
      if (event.project_id !== project.id) throw new RpcError("That conversation is for another client.");
      eventId = event.id;
    }
    if (path) {
      const usedFile = q(await db().from("files").select("*").eq("path", path).limit(1)) as any[];
      // A path is made for one upload. From the same person for the same place it is the same file, and only the first answer was lost.
      if (usedFile[0]?.uploaded_by === p.id && usedFile[0].project_id === project.id && usedFile[0].task_id === taskId) return (await decorateFiles([usedFile[0]]))[0];
      const usedEvent = q(await db().from("events").select("id").or(`audio_path.eq.${path},source_path.eq.${path}`).limit(1)) as any[];
      if (usedFile.length || usedEvent.length) throw new RpcError("That file is already here.");
    }
    const id = triedId(args.id);
    const first = await sentBefore("files", id, { uploaded_by: p.id, project_id: project.id, task_id: taskId });
    if (first) {
      // Chosen again after a lost answer. By now it is known that nothing uses the second upload.
      if (path) await db().storage.from(BUCKET).remove([path]);
      return (await decorateFiles([first]))[0];
    }
    const row = wrote(
      await db()
        .from("files")
        .insert({
          id,
          project_id: project.id,
          task_id: taskId,
          event_id: eventId,
          kind,
          status: kind === "deliverable" ? "draft" : "delivered",
          name: str(args.name, "File name", 200),
          path,
          url,
          size: Number.isFinite(Number(args.size)) ? Number(args.size) : null,
          mime: optStr(args.mime, 120),
          note: optStr(args.note, 200),
          uploaded_by: p.id,
          uploaded_role: p.role === "agent" ? "agent" : "va",
        })
        .select("*")
        .single(),
    ) as any;
    if (p.role === "agent") await backFromPast(p, project);
    // What she adds to a request answers what was asked on it, as a message does. So does what the VA adds for her, and then she knows the question.
    if (taskId && kind === "attachment") {
      const answered = wrote(await db().from("tasks").update({ status: "in_progress" }).eq("id", taskId).eq("status", "waiting").select("id")) as { id: string }[];
      if (answered.length && isStaff(p)) await audit(p, OPENED, "task", taskId, { up_to: row.created_at });
    }
    return (await decorateFiles([row]))[0];
  },

  async deleteFile(ctx, args) {
    const p = me(ctx);
    const row = q(await db().from("files").select("*").eq("id", str(args.file_id, "File")).maybeSingle()) as any;
    if (!row) throw new RpcError("This file no longer exists.", 404);
    await loadProject(p, row.project_id);
    // On a ticket that is open again a VA can take back what was delivered. The User is told in the thread.
    const back = row.kind === "deliverable" && row.status === "delivered";
    if (back && !isStaff(p)) throw new RpcError("Delivered files cannot be removed.");
    if (back && !OPEN_WORK.includes((await loadTask(p, row.task_id)).status)) throw new RpcError("Reopen the ticket first.", 409);
    if (p.role === "agent" && row.uploaded_by !== p.id) throw new RpcError("You can only remove files you uploaded.", 403);
    let del = db().from("files").delete().eq("id", row.id);
    if (row.kind === "deliverable") del = del.eq("status", row.status);
    const gone = wrote(await del.select("id")) as any[];
    if (gone.length === 0) throw new RpcError("This file was already delivered or removed.", 409);
    if (back) {
      const name = String(row.name).replace(/\.(txt|md)$/i, "").replace(/"/g, "'");
      await systemMessage(row.task_id, `${p.name.split(" ")[0]} took back "${name}".`);
      await audit(p, TAKEN_BACK, "task", row.task_id, { file_id: row.id, name });
    }
    if (row.path) {
      const others = q(await db().from("files").select("id").eq("path", row.path).limit(1)) as any[];
      const events = q(await db().from("events").select("id").or(`audio_path.eq.${row.path},source_path.eq.${row.path}`).limit(1)) as any[];
      if (others.length === 0 && events.length === 0) await db().storage.from(BUCKET).remove([row.path]);
    }
    return { ok: true };
  },

  async fileUrl(ctx, args) {
    const p = me(ctx);
    const row = q(await db().from("files").select("*").eq("id", str(args.file_id, "File")).maybeSingle()) as any;
    if (!row) throw new RpcError("This file no longer exists.", 404);
    await loadProject(p, row.project_id);
    if (p.role === "agent" && row.kind === "deliverable" && row.status === "draft") throw new RpcError("This file no longer exists.", 404);
    if (row.url) return { url: row.url };
    return { url: await signedUrl(row.path, 3600, args.download ? row.name : undefined) };
  },

  /* ---------- events ---------- */

  async createEvent(ctx, args): Promise<EventRow> {
    const p = me(ctx);
    const project = await loadClient(p, args.project_id);
    const agent = q(await db().from("profiles").select("timezone").eq("id", project.agent_id).single()) as { timezone: string };
    const source = (["recording", "transcript_upload", "text_upload", "crm", "voice_memo", "note"].includes(args.source) ? args.source : "transcript_upload") as EventSource;
    // Whatever client it stands under now.
    const id = triedId(args.id);
    const first = await sentBefore("events", id, { created_by: p.id });
    if (first) return stripEvent(first, p.role === "agent");
    const prefix = `${project.agent_id}/${project.id}/`;
    const audioPath = optStr(args.audio_path, 400);
    const filePath = optStr(args.file_path, 400);
    const imagePaths: string[] = Array.isArray(args.image_paths) ? args.image_paths.filter((x: unknown) => typeof x === "string").slice(0, 8) : [];
    const text = typeof args.text === "string" ? args.text.slice(0, 400000) : "";
    for (const path of [audioPath, filePath, ...imagePaths]) {
      if (path && !ownKey(path, prefix)) throw new RpcError(UPLOAD_FAILED);
    }
    if (!audioPath && !filePath && imagePaths.length === 0 && !enoughText(text)) {
      throw new RpcError("Add a recording, a file, or at least a few sentences of text.");
    }
    let title = conversationTitle(args.title, source, text, project.client_name);
    const occurred = optStr(args.occurred_at, 40);
    const occurredAt = occurred && !Number.isNaN(Date.parse(occurred)) ? new Date(occurred).toISOString() : new Date().toISOString();
    // The same upload sent twice returns the conversation the first request created.
    const samePath = audioPath ?? filePath ?? imagePaths[0] ?? null;
    if (samePath) {
      const dup = q(await db().from("events").select("*").eq("project_id", project.id).or(`audio_path.eq.${samePath},source_path.eq.${samePath}`).limit(1)) as any[];
      if (dup.length) return stripEvent(dup[0], p.role === "agent");
    } else {
      // The second conversation with one title has its day behind it. Sent twice, it is still one.
      const dupText = await recentTwin<any>("events", { project_id: project.id, source, created_by: p.id });
      if (dupText && dupText.title.startsWith(title) && !dupText.audio_path && !dupText.source_path && (dupText.raw_text ?? "") === text) return stripEvent(dupText, p.role === "agent");
    }
    title = await titleWithDay(project.id, title, occurredAt, agent.timezone);
    const now = new Date();
    await backFromPast(p, project);
    const res = await db()
        .from("events")
        .insert({
          id,
          project_id: project.id,
          agent_id: project.agent_id,
          title,
          event_type: optStr(args.event_type, 40) ?? "meeting",
          source,
          occurred_at: occurredAt,
          status: audioPath ? "processing" : "extracting",
          due_at: nextBusinessDayNine(now, agent.timezone).toISOString(),
          audio_path: audioPath,
          source_path: filePath ?? imagePaths[0] ?? null,
          source_name: optStr(args.file_name, 200),
          raw_text: text || null,
          created_by: p.id,
        })
        .select("*")
        .single();
    const twin = await wroteBefore(res, "events", id, { created_by: p.id });
    if (twin) return stripEvent(twin, p.role === "agent");
    const event = wrote(res) as any;
    // The screenshot paths are kept here so a failed read can be retried later.
    const record = () => db().from("audit_log").insert({ actor_id: p.id, action: "event.create", object_type: "event", object_id: event.id, detail: { source, image_paths: imagePaths.length ? imagePaths : undefined } });
    if ((await record()).error && imagePaths.length) await record();

    if (audioPath) {
      try {
        await startAudio(event.id, audioPath);
      } catch (err) {
        await failEvent(event.id, err);
      }
    } else {
      // Reading and fact drafting can take a minute. The upload dialog closes now and the pages poll for the result.
      inBackground(event.id, () => ingestSource(event.id, { imagePaths, filePath, text }));
    }
    return stripEvent(q(await db().from("events").select("*").eq("id", event.id).single()), p.role === "agent");
  },

  async pollEvents(ctx, args) {
    const p = me(ctx);
    const ids: string[] = Array.isArray(args.event_ids) ? args.event_ids.slice(0, 10) : [];
    const out: EventRow[] = [];
    for (const id of ids) {
      const event = await loadEvent(p, id);
      try {
        await advanceEvent(event);
      } catch (err) {
        await failEvent(event.id, err);
      }
      out.push(stripEvent(q(await db().from("events").select("*").eq("id", event.id).single()), p.role === "agent"));
    }
    return out;
  },

  /** Lets any signed-in viewer of a project move its uploads forward, so nothing waits on the VA queue being open. */
  async pollProject(ctx, args) {
    const p = me(ctx);
    const project = await loadProject(p, args.project_id);
    const rows = q(await db().from("events").select("*").eq("project_id", project.id).in("status", ["processing", "extracting"]).limit(5)) as any[];
    let changed = false;
    for (const event of rows) {
      try {
        await advanceEvent(event);
      } catch (err) {
        await failEvent(event.id, err);
      }
      const after = q(await db().from("events").select("status").eq("id", event.id).single()) as { status: string };
      if (after.status !== event.status) changed = true;
    }
    return { working: rows.length, changed };
  },

  async retryEvent(ctx, args) {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (event.status !== "failed") throw new RpcError("This conversation is already being prepared.");
    // Claim the retry so two clicks, or two people, cannot process the same upload twice.
    const claimed = wrote(await db().from("events").update({ status: "extracting", status_changed_at: new Date().toISOString(), error: null }).eq("id", event.id).eq("status", "failed").select("id")) as any[];
    if (claimed.length === 0) return stripEvent(q(await db().from("events").select("*").eq("id", event.id).single()));
    try {
      await readAgain(event);
    } catch (err) {
      await failEvent(event.id, err);
    }
    return stripEvent(q(await db().from("events").select("*").eq("id", event.id).single()));
  },

  /**
   * The VA deletes any conversation at any time, the User one she added, with the work nobody has begun. For the VA finished
   * work stays without its link, and what a later conversation changed stands on its own.
   */
  async deleteEvent(ctx, args) {
    const p = me(ctx);
    const event = await loadEvent(p, args.event_id);
    const hers = p.role === "agent";
    const ask = hers ? `Ask ${await assistantOf(event, "Notique")} to delete it.` : "";
    if (hers && (event as any).created_by !== p.id) throw new RpcError(ask, 403);
    // Its notes fall. A ticket goes back to the newest note of its promise that stands, and without one it is withdrawn.
    const notes = (await fetchNotes([event.id], "id,tag,supersedes_id")) as OldNote[];
    const leaving = await ticketsLeaving(p, event, notes, { loose: !hers, ask });
    const newer = hers ? await newerNotesOf(notes, ask) : await newerNotes(notes);
    // Claimed first, so nobody works on it meanwhile. Its notes are locked while it is submitted.
    const submitted = event.status === "submitted";
    const to = (status: string) => db().from("events").update({ status, status_changed_at: new Date().toISOString() }).eq("id", event.id);
    if (submitted && (wrote(await to("in_review").eq("status", "submitted").select("id")) as { id: string }[]).length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
    const sttId = (event as any).stt_id as string | null;
    const later = hers ? [] : newer.map((f) => f.event_id);
    try {
      // Before the submit is taken back, so that what a later conversation changed too stays closed.
      await whileOpen(later, (id) => pointPast(notes, newer.filter((f) => f.event_id === id)));
      if (submitted) await takeSubmitBack(event, standsAsItWas(p, event.title, "deleted"));
      await tellStanding(p, event);
      // What the VA calls off stays on her list as cancelled.
      await letGo(p, event, notes, hers ? newer : [], hers ? leaving : { ...leaving, gone: [] }, "deleted");
      if (!hers) {
        await cancelWith(p, event, leaving.open);
        await withdraw(p.name.split(" ")[0], notes, didWith(p, event.title, "deleted"));
      }
      const paths = Array.from(new Set([event.audio_path, event.source_path, ...((await screenshotsOf(event.id).catch(() => null)) ?? [])].filter(Boolean))) as string[];
      const files = paths.length ? await db().storage.from(BUCKET).remove(paths) : null;
      if (files?.error) logDetail("recording not deleted", files.error);
      wrote(await db().from("events").delete().eq("id", event.id).select("id"));
    } catch (err) {
      if (submitted) await to("submitted").eq("status", "in_review");
      // The later notes change the ones of this conversation again.
      await whileOpen(later, async (id) => {
        for (const { id: note, event_id, ...was } of newer) if (event_id === id) await db().from("facts").update(was).eq("id", note);
      }).catch((error) => logDetail("notes not put back", error));
      throw err;
    }
    // The service that wrote the recording out keeps a copy of both. What it did not delete can be deleted there by its number.
    const left = sttId
      ? await deleteTranscription(sttId).then(
          () => null,
          (err) => {
            logDetail("transcript not deleted", err);
            return sttId;
          },
        )
      : null;
    await audit(p, "event.delete", "event", event.id, { agent_id: event.agent_id, title: event.title, gone: [...notes.map((n) => n.id), ...leaving.gone], ...(left ? { transcript_left: left } : {}) });
    return { ok: true };
  },

  /** Why this conversation cannot be deleted, as deleteEvent would say it, or null. For the window that asks. cancels: how many requests a VA cancels with it, and how many open ones are deleted with it for the User. */
  async deleteRefused(ctx, args): Promise<{ why: string | null; cancels?: number }> {
    const p = me(ctx);
    const event = await loadEvent(p, args.event_id);
    const hers = p.role === "agent";
    const ask = hers ? `Ask ${await assistantOf(event, "Notique")} to delete it.` : "";
    if (hers && (event as any).created_by !== p.id) return { why: ask };
    const notes = (await fetchNotes([event.id], "id,tag,supersedes_id")) as OldNote[];
    let cancels = 0;
    try {
      cancels = (await ticketsLeaving(p, event, notes, { loose: !hers, ask }))[hers ? "asked" : "open"].length;
      if (hers) await newerNotesOf(notes, ask);
    } catch (err) {
      if (err instanceof RpcError && err.status === 409) return { why: err.message };
      throw err;
    }
    return { why: null, ...(cancels ? { cancels } : {}) };
  },

  /**
   * A conversation that was added to the wrong client goes to another client of the same User, or to a new one, and is
   * read again there. Its notes, and the tickets nobody has begun, stay behind and are gone.
   */
  async moveEvent(ctx, args): Promise<{ project_id: string; client_name: string }> {
    const p = me(ctx);
    const event = await loadEvent(p, args.event_id);
    // Pressed again after a lost answer: this person moved it there already, as the record of the move says.
    const there = (!args.project_id || args.project_id === event.project_id) && (await movedTo(p, event.id)) === event.project_id ? (q(await db().from("projects").select("id,client_name").eq("id", event.project_id).single()) as Pick<Project, "id" | "client_name">) : null;
    if (there && (args.project_id || there.client_name === String(args.client_name ?? "").trim())) return { project_id: there.id, client_name: there.client_name };
    const ask = p.role === "agent" ? `Ask ${await assistantOf(event, "Notique")} to move it.` : "";
    // One the VA has verified goes back to the VA, who checks it again where it belongs.
    if (ask && (event.status === "escalated" || (event.status === "submitted" && (event as any).created_by !== p.id))) throw new RpcError(ask, 403);
    if (["processing", "extracting"].includes(event.status)) throw new RpcError("This conversation is still being read. Try again in a few minutes.", 409);
    const from = q(await db().from("projects").select("*").eq("id", event.project_id).single()) as Project;
    const chosen = args.project_id ? await loadClient(p, args.project_id) : null;
    const name = chosen ? "" : str(args.client_name, "Client name", 80);
    if (chosen && (chosen.id === from.id || chosen.agent_id !== event.agent_id)) throw new RpcError("Choose another client.");
    const notes = (await fetchNotes([event.id], "id,tag,supersedes_id")) as OldNote[];
    const leaving = await ticketsLeaving(p, event, notes);
    const newer = await newerNotesOf(notes, ask);
    const to = chosen ?? ((await handlers.createProject(ctx, { agent_id: event.agent_id, client_name: name })) as Project);
    const now = new Date();
    // Claimed first, so two people, or a double click, cannot move it twice.
    const claimed = wrote(await db().from("events").update({ status: "extracting", status_changed_at: now.toISOString(), error: null }).eq("id", event.id).eq("status", event.status).eq("project_id", from.id).select("id")) as { id: string }[];
    if (claimed.length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
    try {
      await backFromPast(p, to);
      if (event.status === "submitted") await takeSubmitBack(event, standsAsItWas(p, event.title, "moved"));
      await tellStanding(p, event);
      await letGo(p, event, notes, newer, leaving, "moved");
      for (const t of leaving.history) {
        wrote(await db().from("tasks").update({ project_id: to.id, status: t.status }).eq("id", t.id).select("id"));
        wrote(await db().from("files").update({ project_id: to.id }).eq("task_id", t.id).select("id"));
      }
      wrote(await db().from("facts").delete().eq("event_id", event.id).select("id"));
      const { timezone } = q(await db().from("profiles").select("timezone").eq("id", event.agent_id).single()) as { timezone: string };
      const called = titleOnClient(event.title, from.client_name, to.client_name);
      wrote(
        await db()
          .from("events")
          .update({
            project_id: to.id,
            title: await titleWithDay(to.id, called, event.occurred_at, timezone),
            summary: null,
            settles: [],
            checks: {},
            speaker_map: {},
            escalation_note: null,
            submitted_at: null,
            submitted_by: null,
            ...(event.status === "submitted" ? { due_at: nextBusinessDayNine(now, timezone).toISOString() } : {}),
          })
          .eq("id", event.id)
          .select("id"),
      );
      await audit(p, MOVED, "event", event.id, { agent_id: event.agent_id, from: from.id, to: to.id, title: event.title, gone: [...notes.map((n) => n.id), ...leaving.gone] });
    } catch (err) {
      // It shows as failed, and Try again reads it where it is.
      await failEvent(event.id, err).catch(() => {});
      throw err;
    }
    inBackground(event.id, () => readAgain(event));
    return { project_id: to.id, client_name: to.client_name };
  },

  async vaQueue(ctx, args): Promise<QueueResult> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const today = new Date();
    const weekAgo = new Date(today.getTime() - 7 * 24 * 3600 * 1000).toISOString();
    const [userRow, eventRows, projectRows, emailRows, dated] = await Promise.all([
      db().from("profiles").select("name,timezone").eq("id", agentId).eq("role", "agent").maybeSingle(),
      db().from("events").select("*").eq("agent_id", agentId).in("status", OPEN_CONVERSATION).order("due_at", { ascending: true }),
      db().from("projects").select("*").eq("agent_id", agentId).order("client_name"),
      db().from("events").select("created_at").eq("agent_id", agentId).eq("source", "email").gte("created_at", weekAgo).order("created_at"),
      datedWork([agentId], replacedNotes),
    ]);
    const user = q(userRow) as { name: string; timezone: string } | null;
    if (!user) throw new RpcError("User not found.", 404);
    const rows = (q(eventRows) as any[]).map((e) => stripEvent(e));
    const projects = q(projectRows) as Project[];
    const emails = q(emailRows) as { created_at: string }[];
    const [facts, answers] = await Promise.all([fetchNotes(rows.map((e) => e.id), "event_id,verdict"), leadAnswers(rows.filter((e) => e.status === "in_review").map((e) => e.id), unread)]);
    const verifyDay = (e: EventRow, now: Date) => {
      const early = earlyWork(e, dated.get(e.id) ?? [], now, user.timezone);
      return { early, verify_by: checkBy({ due_at: e.due_at, early }, now, user.timezone) };
    };
    const decorate = (e: EventRow): QueueEvent => ({
      ...e,
      ...verifyDay(e, today),
      back_from: answers.get(e.id)?.by ?? null,
      review_ms: Number(e.review_ms),
      project_name: projects.find((pr) => pr.id === e.project_id)?.client_name ?? "",
      fact_count: facts.filter((f) => f.event_id === e.id).length,
      resolved_count: facts.filter((f) => f.event_id === e.id && f.verdict !== "pending").length,
    });
    const events = rows.filter((e) => e.status === "ready" || e.status === "in_review").map(decorate).sort(byVerify(user.timezone, today));
    const processing = rows.filter((e) => !(e.status === "ready" || e.status === "in_review")).map(decorate);

    return {
      events,
      processing,
      sources: { email: { count_week: emails.length, last_at: emails.at(-1)?.created_at ?? null } },
      projects: currentClients(projects),
      ...beforeRelease.queue(user),
    };
  },

  async getEvent(ctx, args): Promise<EventDetail> {
    const p = staff(ctx);
    let event = await loadEvent(p, args.event_id);
    if (event.status === "ready") {
      await setEventStatus(event.id, "in_review");
      event = { ...event, status: "in_review" };
    }
    const project = q(await db().from("projects").select("*").eq("id", event.project_id).single()) as Project;
    const lines = await fetchLines(event.id);
    const factRows = await everyRow((from, to) => db().from("facts").select("*").eq("event_id", event.id).order("position").order("created_at").order("id").range(from, to));
    const names = await nameMap([...factRows.map((f) => f.verified_by), ...Object.values(event.checks?.by ?? {})]);
    let facts = await withDayWas(await withCorrectedFrom(factRows.map((f) => withDecider(f, names, event.agent_id))));
    const found = await ticketsOf(event.project_id, facts.flatMap((f) => [f.id, ...(f.supersedes_id ? [f.supersedes_id] : [])]));
    const held = found.filter((h) => facts.some((f) => h.notes.has(f.id)));
    facts = withTicketDay(await withDayKind(facts), await decorateTasks(held.map((h) => h.task)), held);
    const [on, refused] = await Promise.all([readOnNotes(facts.map((f) => f.id), unread), refusedByUser(facts, event.agent_id)]);
    facts = facts.map((f) => ({ ...f, question: on.get(f.id)?.question ?? null, answer: on.get(f.id)?.answer ?? null, ...(refused.has(f.id) ? { not_true: refused.get(f.id) } : {}) }));
    const tickedBy = Object.fromEntries(Object.entries(event.checks?.by ?? {}).flatMap(([key, id]) => (names[id] ? [[key, names[id].split(" ")[0]]] : [])));
    // Same order as the queue list. "4 of 5" must be the row's place in that list.
    const waiting = q(
      await db()
        .from("events")
        .select("id,due_at,created_at")
        .eq("agent_id", event.agent_id)
        .in("status", ["ready", "in_review"]),
    ) as { id: string; due_at: string | null; created_at: string }[];
    const { timezone } = q(await db().from("profiles").select("timezone").eq("id", event.agent_id).single()) as { timezone: string };
    const [dated, now] = [await datedWork([event.agent_id], replacedNotes), new Date()];
    const queue = waiting.map((e) => ({ ...e, early: earlyWork(e, dated.get(e.id) ?? [], now, timezone) })).sort(byVerify(timezone, now));
    const index = queue.findIndex((e) => e.id === event.id);
    const verify_by = index === -1 ? null : checkBy(queue[index], now, timezone);
    let audioUrl: string | null = null;
    if (event.audio_path) {
      try {
        audioUrl = await signedUrl(event.audio_path, 3 * 3600);
      } catch {
        audioUrl = null;
      }
    }
    const [settles, openItems, ticketed, escalated_by, answers] = await Promise.all([ticksOf(event), openItemsShown(event), ticketedNotes(facts, found), event.status === "escalated" ? escalatedBy(event.id, unread) : null, leadAnswers(event.status === "in_review" ? [event.id] : [], unread)]);
    return {
      event: { ...stripEvent(event), settles, checks: { ...event.checks, by: tickedBy }, review_ms: Number(event.review_ms) },
      project,
      lines,
      facts,
      audioUrl,
      position: { index: index === -1 ? 0 : index + 1, total: queue.length },
      verify_by,
      canReopen: event.status === "submitted" && canReopen(event),
      openItems,
      ticketed,
      escalated_by,
      lead_answer: answers.get(event.id) ?? null,
      handed_over: facts.flatMap((f) => {
        const task = f.supersedes_id ? found.find((h) => h.task.status === "delivered" && h.notes.has(f.supersedes_id as string))?.task : undefined;
        return task?.delivered_at ? [{ id: f.id, title: task.title, at: task.delivered_at }] : [];
      }),
    };
  },

  async updateEventMeta(ctx, args) {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    const patch: Record<string, unknown> = {};
    const locked = event.status === "submitted";
    if (locked && (args.checks || args.speaker_map || args.settles || args.tick || typeof args.title === "string" || typeof args.summary === "string")) {
      throw new RpcError(SUBMITTED);
    }
    if (args.checks && typeof args.checks === "object") {
      patch.checks = tickChecks(event.checks, args.checks, p.id);
    }
    if (args.speaker_map && typeof args.speaker_map === "object") {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(args.speaker_map as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) next[k.slice(0, 60)] = v.trim().slice(0, 40);
      }
      patch.speaker_map = next;
    }
    if (typeof args.title === "string") patch.title = str(args.title, "Title", 120);
    if (typeof args.summary === "string") {
      patch.summary = args.summary.trim().slice(0, 800) || null;
      // Another VA has written a summary since this edit began. The same words once more are a press whose answer was lost.
      const stands = ((event.summary as string | null) ?? "").trim();
      if (typeof args.from_summary === "string" && stands !== args.from_summary.trim() && stands !== (patch.summary ?? "")) throw new RpcError(CONVERSATION_CHANGED, 409);
    }
    // The screen sends the one tick that was made or taken off, so what another VA ticked meanwhile stays.
    // A page that was opened before sends the whole set it shows.
    if (typeof args.tick === "string") args = { ...args, settles: [...(await ticksOf(event)).filter((id) => id !== args.tick), ...(args.on === true ? [args.tick] : [])] };
    if (Array.isArray(args.settles)) {
      // Only the client's current open items are accepted.
      const allowed = new Set((await openItemsFor(event)).map((i) => i.id));
      const ticks = Array.from(new Set((args.settles as unknown[]).filter((x): x is string => typeof x === "string" && allowed.has(x)))).slice(0, 50);
      patch.settles = ticks;
      // What a note of the conversation replaces is ticked by itself, so that the VA took it off is kept.
      const [before, shown] = [await untickedOn(event.id), await ticksOf(event)];
      const off = Array.from(new Set([...before, ...shown])).filter((id) => allowed.has(id) && !ticks.includes(id));
      if (off.length !== before.size || off.some((id) => !before.has(id))) wrote(await db().from("audit_log").insert({ actor_id: p.id, action: UNTICKED, object_type: "event", object_id: event.id, detail: { ids: off } }).select("id"));
      // Ticked by hand on a page that said the User still needs it. A page that did not know that sends no such id.
      const hand = typeof args.over === "string" && ticks.includes(args.over) ? (await heldByUser(event, [args.over])).get(args.over) : undefined;
      if (hand && !hand.over) wrote(await db().from("audit_log").insert({ actor_id: p.id, action: TICKED, object_type: "event", object_id: event.id, detail: { id: args.over } }).select("id"));
    }
    if (Number.isFinite(Number(args.add_ms)) && Number(args.add_ms) > 0 && event.status !== "submitted") {
      patch.review_ms = Number(event.review_ms) + Math.min(Number(args.add_ms), 120000);
    }
    if (Object.keys(patch).length === 0) return { ok: true };
    // The condition is part of the write, so an edit that arrives after a submit cannot change what was published.
    const saved = wrote(await db().from("events").update(patch).eq("id", event.id).eq("status", event.status).select("id")) as any[];
    if (saved.length === 0 && Object.keys(patch).some((k) => k !== "review_ms")) throw new RpcError(CONVERSATION_CHANGED, 409);
    // The line "Written before your correction." goes once the assistant has rewritten the summary after it.
    if ("summary" in patch && patch.summary !== event.summary) await audit(p, "event.summary", "event", event.id);
    return { ok: true };
  },

  /**
   * Approves, in one step, every undecided AI note in a conversation that the AI rated high confidence.
   * A promise or a request by the User without a day is left for the VA, unless it waits on a condition.
   * No screen calls this any more. It stays for pages that were opened before.
   */
  async approveConfident(ctx, args): Promise<{ approved: number }> {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (!["ready", "in_review"].includes(event.status)) throw new RpcError("This conversation is not open for checking.", 409);
    const clear = q(await db().from("facts").select("id,section,tag,statement,follow_up_date,follow_up_condition").eq("event_id", event.id).eq("verdict", "pending").eq("origin", "ai").gte("confidence", CLEAR_FROM)) as Pick<Fact, "id" | "statement" | "section" | "tag" | "follow_up_date" | "follow_up_condition">[];
    // What the User said is not true is decided by itself.
    const refused = await refusedByUser(clear, event.agent_id);
    const ids = clear.filter((f) => refused.get(f.id) !== f.statement && !(f.section === "next_steps" && (f.tag === "User" || f.tag === "Request") && !f.follow_up_date && !f.follow_up_condition)).map((f) => f.id);
    if (ids.length === 0) return { approved: 0 };
    const rows = await inParts(ids, 100, async (part) => wrote(await db().from("facts").update({ verdict: "approved", verified_by: p.id, verified_at: new Date().toISOString() }).in("id", part).eq("verdict", "pending").select("id")) as { id: string }[]);
    await audit(p, "event.approve_confident", "event", event.id, { count: rows.length });
    return { approved: rows.length };
  },

  /**
   * The VA decides on a note. With day_only, or when nothing but the day is sent, only the day changes and no decision is made.
   * On a submitted conversation that is all it does, and only where lateDay allows it.
   * settles: the earlier notes ticked for this conversation now. A decline unticks what the declined note replaced.
   */
  async setVerdict(ctx, sent): Promise<Fact & { settles: string[] }> {
    const p = staff(ctx);
    const args = { ...sent };
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    const event = await loadEvent(p, fact.event_id);
    const late = event.status === "submitted";
    if (late && !(await lateDay(fact, args))) throw new RpcError(SUBMITTED);
    const verdict = (optStr(args.verdict, 20) ?? (args.day_only === true ? fact.verdict : "")) as Verdict;
    if (!["pending", "approved", "edited", "declined", "insufficient"].includes(verdict)) throw new RpcError(DID_NOT_WORK);
    // Setting only the day decides nothing: who verified the note, when, and its wording stay as they are.
    const dayOnly = args.day_only === true || (verdict === fact.verdict && "follow_up_date" in args && !["section", "tag", "subject", "follow_up_condition", "suggested_task"].some((key) => key in args) && (args.statement === undefined || args.statement === fact.statement));
    if (dayOnly && !("follow_up_date" in args)) throw new RpcError("Choose a day.");
    if (dayOnly && verdict !== fact.verdict) throw new RpcError(NOTE_CHANGED, 409);
    const patch: Record<string, unknown> = dayOnly ? {} : { verdict };
    if (dayOnly) for (const key of Object.keys(args)) if (!["fact_id", "follow_up_date", "from", "from_statement", "from_follow_up_date"].includes(key)) delete args[key];
    if (typeof args.section === "string") {
      if (!SECTION_KEYS.includes(args.section)) throw new RpcError("Choose a section.");
      patch.section = args.section;
      // A fact moved to another section no longer replaces the earlier fact it was matched with, and its old label no longer fits.
      if (args.section !== fact.section) Object.assign(patch, { supersedes_id: null, change_type: "new", changed_from: null, ...("tag" in args ? {} : { tag: null }) });
      // Work for the assistant only hangs on a commitment, a question or a risk.
      if (!TASK_SECTIONS.includes(args.section) && !("suggested_task" in args)) patch.suggested_task = null;
    }
    if ("tag" in args) {
      const allowed = SECTION_TAGS[(patch.section ?? fact.section) as Section] ?? [];
      patch.tag = typeof args.tag === "string" && allowed.includes(args.tag) ? args.tag : null;
    }
    if ("subject" in args) patch.subject = optStr(args.subject, 80);
    // What the User wrote themselves is the wording to approve or to go back to, not the first reading. That they said a note is not true is no wording.
    const corrected: Correction | null = !dayOnly && fact.origin === "ai" && (verdict === "approved" || verdict === "pending") ? (await userCorrections([fact.id])).get(fact.id) ?? (fact.verified_by === event.agent_id && fact.verdict !== "declined" ? { statement: fact.statement as string, earlier: [], by: event.agent_id, at: fact.verified_at as string } : null) : null;
    const proposed = corrected?.statement ?? (fact.origin === "ai" && fact.ai_statement ? fact.ai_statement : fact.statement);
    if (!dayOnly && verdict === "approved" && !corrected && fact.origin === "ai" && fact.confidence !== null && Number(fact.confidence) < 0.6) {
      throw new RpcError("Fix the wording before you approve this note.");
    }
    if (!dayOnly && verdict === "edited") {
      patch.statement = str(args.statement, "The wording", 400);
    }
    if (!dayOnly && (verdict === "approved" || verdict === "pending")) patch.statement = proposed;
    // How firm a criterion is was said of the words before the User's own, so the label goes when a VA first approves those. One the VA chose is sent, or stands since that approval.
    const standsByVa = ["approved", "edited"].includes(fact.verdict) && fact.verified_by !== event.agent_id;
    if (verdict === "approved" && corrected && corrected.statement !== fact.ai_statement && fact.section === "needs" && !("section" in patch) && !("tag" in args) && !standsByVa) patch.tag = null;
    if (dayOnly) {
      // Nothing to decide.
    } else if (verdict === "pending") {
      patch.verified_by = corrected?.by ?? null;
      patch.verified_at = corrected?.at ?? null;
    } else {
      patch.verified_by = p.id;
      patch.verified_at = new Date().toISOString();
    }
    // Her answer had closed the note. A VA who opened the conversation again and decides on it opens the note too.
    if (fact.verdict === "insufficient" && fact.resolved_at && verdict !== "insufficient" && (await readOnNotes([fact.id], unread)).get(fact.id)?.answer && (await newerAccepted([fact])).length === 0) patch.resolved_at = null;
    // An approval keeps the day the note has.
    if (!dayOnly && verdict === "pending") patch.follow_up_date = await dayBefore(fact);
    if ("follow_up_date" in args) patch.follow_up_date = sentDay(args) ?? null;
    if ("follow_up_condition" in args) patch.follow_up_condition = optStr(args.follow_up_condition, 160);
    if ("suggested_task" in args) {
      const st = args.suggested_task;
      patch.suggested_task =
        st && typeof st === "object" && typeof st.title === "string" && st.title.trim()
          ? {
              title: cutTitle(st.title),
              description: cutWords(String(st.description ?? ""), 600),
              category: String(st.category ?? "Research").slice(0, 40),
              est_minutes: Number.isFinite(Number(st.est_minutes)) && Number(st.est_minutes) > 0 ? Math.round(Number(st.est_minutes)) : null,
            }
          : null;
    }
    // A note of her work that replaces an older promise keeps that promise's open ticket, in the ticket's own words: when the
    // VA gives it her label (the model had filed it under somebody else, with no task), and when the VA adds a ticket: what
    // the editor filled in (the note's sentence, the title cut from it, its first category) gives way to the ticket's, and
    // every field the VA wrote stays.
    let copied = false;
    {
      const tie = ("supersedes_id" in patch ? patch.supersedes_id : fact.supersedes_id) as string | null;
      const sent = patch.suggested_task as SuggestedTask | null | undefined;
      const wanted = sent ? true : "tag" in args && !isWork(fact.tag);
      if (tie && wanted && !fact.suggested_task && (patch.section ?? fact.section) === "next_steps" && isWork(("tag" in patch ? patch.tag : fact.tag) as string | null)) {
        const first = sent ? ((await nameMap([event.agent_id]))[event.agent_id] ?? "").split(" ")[0] : "";
        const filled = sent ? { text: sent.description.trim() === String(fact.statement).trim(), title: sent.title.trim() === titleFrom(String(fact.statement), first) } : null;
        const [old] = !filled || filled.text || filled.title ? (q(await db().from("facts").select("section,tag,suggested_task,event_id").eq("id", tie)) as { section: string; tag: string | null; suggested_task: SuggestedTask | null; event_id: string }[]) : [];
        const [open] = old?.section === "next_steps" && isWork(old.tag) ? (q(await db().from("tasks").select("title,description,category,est_minutes").in("origin_fact_id", [tie, fact.id]).in("status", OPEN_WORK).limit(1)) as Task[]) : [];
        // Two notes of one conversation that replace the same promise: one of them has the ticket. Only a note that can carry it at submit counts.
        const beside = open ? (q(await db().from("facts").select("id,section,tag,verdict,suggested_task").eq("event_id", fact.event_id).eq("supersedes_id", tie)) as { id: string; section: string; tag: string | null; verdict: string; suggested_task: unknown }[]) : [];
        if (open && !beside.some((o) => o.id !== fact.id && !!o.suggested_task && o.section === "next_steps" && isWork(o.tag) && !["declined", "insufficient"].includes(o.verdict))) {
          // Words the VA gave the older note are not on the ticket while its conversation is unchecked. After that the ticket is the truth.
          const unchecked = old?.suggested_task && (await rewrittenTasks([tie])).has(tie) ? (q(await db().from("events").select("status").eq("id", old.event_id)) as { status: string }[])[0]?.status !== "submitted" : false;
          const own = unchecked && old?.suggested_task ? old.suggested_task : { title: open.title, description: withoutCorrection(open.description), category: open.category, est_minutes: open.est_minutes };
          copied = !sent || (!!filled && filled.text && filled.title && sent.category === "Research");
          patch.suggested_task = sent && filled ? { title: filled.title ? own.title : sent.title, description: filled.text ? own.description : sent.description, category: sent.category === "Research" ? own.category : sent.category, est_minutes: sent.est_minutes ?? own.est_minutes } : own;
        }
      }
    }
    // The day the screen shows is the one of the ticket. A day that is sent is compared with that one.
    const held = await dayHeld(fact);
    const byHand = "follow_up_date" in args ? (patch.follow_up_date as string | null) : undefined;
    if (byHand === held && !dayOnly) delete patch.follow_up_date;
    // The screen says which decision it saw. If another window changed it since, refuse instead of overwriting.
    const expected = typeof args.from === "string" ? args.from : null;
    const otherVerdict = !!expected && fact.verdict !== expected;
    // The same for the wording and the day: the User can correct a note twice, and the decision reads the same after both.
    const sawWords = typeof args.from_statement === "string";
    const sawDay = "from_follow_up_date" in args;
    const otherWords = sawWords && fact.statement !== args.from_statement;
    const otherDay = sawDay && held !== (args.from_follow_up_date ?? null);
    if (otherVerdict || otherWords || otherDay) {
      // The same press once more, because the answer to the first was lost: the note holds all of it already.
      const taskOf = (t: unknown) => JSON.stringify(t ? [...TASK_WORDS, "est_minutes" as const].map((k) => (t as SuggestedTask)[k] ?? null) : null);
      const stands = Object.entries(patch).every(([k, v]) => k === "verified_at" || (k === "suggested_task" ? taskOf(v) === taskOf(fact[k]) : (v ?? null) === (fact[k] ?? null)));
      const wordsStand = !otherWords || (!dayOnly && (verdict === "pending" || args.statement === fact.statement));
      const dayStands = !otherDay || (byHand === undefined ? !dayOnly && verdict === "pending" : byHand === held);
      if (!stands || !wordsStand || !dayStands) throw new RpcError(NOTE_CHANGED, 409);
      const [shown] = await withDayWas([{ ...fact, ...(await dayShown(fact)) }]);
      return { ...withDecider(shown, await nameMap([fact.verified_by]), event.agent_id), settles: await ticksOf(event) };
    }
    let write = db().from("facts").update(patch).eq("id", fact.id);
    if (expected) write = write.eq("verdict", expected);
    if (sawWords) write = write.eq("statement", fact.statement);
    if (sawDay) write = fact.follow_up_date ? write.eq("follow_up_date", fact.follow_up_date) : write.is("follow_up_date", null);
    const rows = wrote(await write.select("*")) as any[];
    if (rows.length === 0) throw new RpcError(NOTE_CHANGED, 409);
    const row = rows[0];
    const before = fact.follow_up_date ?? null;
    if (!dayOnly && verdict === "pending") await audit(p, "fact.day", "fact", fact.id, { undo: true, before });
    if (byHand !== undefined && (byHand !== held || dayOnly)) await audit(p, "fact.day", "fact", fact.id, { day: byHand, before, only: dayOnly, same: byHand === held, off: row.verdict === "declined", ...(late ? { late } : {}) });
    if ("suggested_task" in args && !copied && JSON.stringify(TASK_WORDS.map((k) => row.suggested_task?.[k])) !== JSON.stringify(TASK_WORDS.map((k) => fact.suggested_task?.[k]))) await audit(p, "fact.task", "fact", fact.id);
    const fell = row.verdict === "declined";
    const turned = fell !== (fact.verdict === "declined");
    // The other open tickets of the client may rest on these words. See changesOn.
    const words = { project_id: fact.project_id, before_statement: fact.statement };
    if (turned) await audit(p, "fact.words", "fact", fact.id, fell ? { ...words, statement: null } : { ...words, undo: true });
    if (row.statement !== fact.statement) await audit(p, "fact.words", "fact", fact.id, { ...words, statement: row.statement });
    const settles = turned ? await untickReplaced(p, event, fact, fell, fact.section === "questions") : ((event.settles ?? []) as string[]);
    // Not when a later conversation has closed it, or the VA took its work off.
    if (turned && !fell && !row.resolved_at && row.suggested_task) await bringBack(event.project_id, fact.id, openAgain(p, event.title));
    if (turned || verdict === "pending" || (byHand !== undefined && byHand !== held)) {
      const on = await settleNotes(event.project_id, [fact.id], fell ? { said: standsAsItWas(p, event.title) } : {});
      Object.assign(row, await dayShown(row));
      if (!turned && row.follow_up_date !== held) await sayOn(on.filter((t) => t.status !== "suggested"), row.follow_up_date ? daySet(p.name, row.follow_up_date) : dayRemoved(p.name));
    } else Object.assign(row, await dayShown(row));
    if (row.follow_up_date !== before || verdict === "pending" || byHand !== undefined) Object.assign(row, { day_was: (await withDayWas([row]))[0].day_was });
    return { ...withDecider(row, await nameMap([row.verified_by]), event.agent_id), settles: await ticksOf({ ...event, settles }) };
  },

  /**
   * The one line a VA can put to the User with a note she is asked about. Empty takes it away. It is kept in the audit
   * log and not on the note, which is locked once the conversation is submitted: the line can change until she answers.
   */
  async setQuestion(ctx, args): Promise<{ question: string | null }> {
    const p = staff(ctx);
    const fact = q(await db().from("facts").select("id,event_id,verdict,resolved_at").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as Pick<Fact, "id" | "event_id" | "verdict" | "resolved_at"> | null;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    const event = await loadEvent(p, fact.event_id);
    const question = optLongText(args.question, "The question", QUESTION_MAX).replace(/\s+/g, " ") || null;
    if (!["ready", "in_review", "submitted"].includes(event.status)) throw new RpcError(CONVERSATION_CHANGED, 409);
    if (fact.verdict !== "insufficient" || fact.resolved_at) throw new RpcError("This was already answered.", 409);
    const before = (await readOnNotes([fact.id], unread)).get(fact.id)?.question ?? null;
    if (question !== before) wrote(await db().from("audit_log").insert({ actor_id: p.id, action: ASK, object_type: "fact", object_id: fact.id, detail: { question, before } }).select("id"));
    return { question };
  },

  async addFact(ctx, args): Promise<Fact> {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    const id = triedId(args.id);
    const first = await sentBefore<any>("facts", id, { event_id: event.id, origin: "va", verified_by: p.id });
    if (event.status === "submitted") {
      if (first) return withDecider(first, { [p.id]: p.name }, event.agent_id);
      throw new RpcError(SUBMITTED);
    }
    const section = str(args.section, "Section", 20) as Section;
    if (!SECTION_KEYS.includes(section)) throw new RpcError("Choose a section.");
    const tag = typeof args.tag === "string" && (SECTION_TAGS[section] ?? []).includes(args.tag) ? args.tag : null;
    const lineIds: string[] = Array.isArray(args.line_ids) ? args.line_ids.slice(0, 4) : [];
    if (lineIds.length === 0) throw new RpcError("Tick the lines that say this first.");
    const lines = q(await db().from("transcript_lines").select("*").eq("event_id", event.id).in("id", lineIds).order("idx")) as any[];
    if (lines.length === 0) throw new RpcError("Tick the lines that say this first.");
    const evidence: Evidence[] = lines.map((l) => ({ line_id: l.id, idx: l.idx, start_ms: l.start_ms, speaker: l.speaker, quote: l.text }));
    const values = {
      event_id: event.id,
      project_id: event.project_id,
      section,
      statement: str(args.statement, "The wording", 400),
      tag,
      subject: optStr(args.subject, 80),
      verdict: "approved",
      origin: "va",
      evidence,
      verified_by: p.id,
      verified_at: new Date().toISOString(),
      position: 1000,
    };
    // Added again after a lost answer it is one note, in the words that were sent last.
    const row = wrote(await (first ? db().from("facts").update(values).eq("id", id) : db().from("facts").insert({ id, ...values })).select("*").single()) as any;
    return withDecider({ ...row, confidence: null }, { [p.id]: p.name }, event.agent_id);
  },

  async deleteFact(ctx, args) {
    const p = staff(ctx);
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) return { ok: true };
    const event = await loadEvent(p, fact.event_id);
    if (event.status === "submitted") throw new RpcError("This conversation was already submitted.", 409);
    if (fact.origin !== "va") throw new RpcError("Decline this note instead.");
    wrote(await db().from("facts").delete().eq("id", fact.id).select("id"));
    await audit(p, "fact.delete", "fact", fact.id, { agent_id: event.agent_id });
    return { ok: true };
  },

  /**
   * The open requests that the submit of a conversation cancels as it is decided now, by title. Verify names them before it.
   * With them the ticks as they stand: the User may have answered after the page was opened.
   */
  async submitCancels(ctx, args): Promise<{ titles: string[]; settles?: string[]; openItems?: OpenItem[] }> {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (!["ready", "in_review"].includes(event.status)) return { titles: [] };
    const facts = await fetchNotes([event.id], "*");
    const { closed, spared, off } = await closedBySubmit(event, facts);
    const accepted = facts.filter((f) => f.verdict === "approved" || f.verdict === "edited");
    const fallen = facts.filter((f) => f.verdict === "declined" || (accepted.includes(f) && !f.suggested_task)).map((f) => f.id as string);
    const olds = await inParts(closed.filter((id) => !spared.has(id)), 100, async (part) => q(await db().from("facts").select("id,section,tag").in("id", part)) as { id: string; section: string; tag: string | null }[]);
    // A promise that is made anew takes its ticket along. See followPromises.
    const goesOn = (o: { id: string; section: string; tag: string | null }) => accepted.some((f) => f.suggested_task && f.supersedes_id === o.id && !off.has(o.id) && f.section === o.section && (o.section === "next_steps" ? isWork(f.tag) && isWork(o.tag) : ["questions", "risks"].includes(o.section)));
    const ids = Array.from(new Set([...olds.filter((o) => !goesOn(o)).map((o) => o.id), ...fallen]));
    const tasks = await inParts(ids, 100, async (part) => q(await db().from("tasks").select("title").in("origin_fact_id", part).eq("status", "received").eq("requested_via", "auto").is("eta", null).order("created_at")) as { title: string }[]);
    const [settles, openItems] = await Promise.all([ticksOf(event), openItemsShown(event)]);
    return { titles: tasks.map((t) => t.title), settles, openItems };
  },

  async submitEvent(ctx, args) {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (event.status === "submitted") throw new RpcError("This conversation was already submitted.", 409);
    if (!["ready", "in_review"].includes(event.status)) throw new RpcError("This conversation is still being prepared.");
    // The screen sends the checks it shows, so a tick still on its way cannot block or change the submit.
    const checks = tickChecks(event.checks, args.checks, p.id);
    if (checksFor(event.source).some((k) => !checks[k])) throw new RpcError("Tick every check first.");
    const precheck = await fetchNotes([event.id], "verdict");
    const waiting = precheck.filter((f) => f.verdict === "pending").length;
    if (waiting) throw new RpcError(`${waiting} ${waiting === 1 ? "note still needs" : "notes still need"} a decision.`);

    // The page goes on showing what was ticked, so what the User still needs is not kept as ticked.
    const ticks: string[] = Array.isArray(event.settles) ? event.settles : [];
    const held = await heldNow(event, ticks);

    const now = new Date().toISOString();
    // Claim the event first so a double click or a second VA cannot submit it twice.
    const claimed = wrote(
      await db()
        .from("events")
        .update({ status: "submitted", status_changed_at: now, submitted_at: now, submitted_by: p.id, checks, ...(held.size ? { settles: ticks.filter((id) => !held.has(id)) } : {}) })
        .eq("id", event.id)
        .in("status", ["ready", "in_review"])
        .select("id"),
    ) as any[];
    if (claimed.length === 0) throw new RpcError("This conversation was already submitted.", 409);

    const resolved: string[] = [];
    const dismissed: string[] = [];
    const cancelled: string[] = [];
    const createdIds: string[] = [];
    const undo = async () => {
      await inParts(cancelled, 100, async (part) => (await db().from("tasks").update({ status: "received" }).in("id", part).eq("status", "cancelled"), []));
      await inParts(createdIds, 100, async (part) => (await db().from("tasks").delete().in("id", part).eq("status", "suggested"), []));
      await inParts(dismissed, 100, async (part) => (await db().from("tasks").update({ status: "suggested" }).in("id", part).eq("status", "dismissed"), []));
      await inParts(resolved, 100, async (part) => (await db().from("facts").update({ resolved_at: null }).in("id", part), []));
      await db().from("events").update({ status: "in_review", status_changed_at: new Date().toISOString(), submitted_at: null, submitted_by: null }).eq("id", event.id).eq("status", "submitted");
    };
    try {
      // From here the facts are frozen by the database, so this read is the version being published.
      const facts = await fetchNotes([event.id], "*");
      const pending = facts.filter((f) => f.verdict === "pending").length;
      if (pending) throw new RpcError("A note changed while you were submitting. Check the list and submit again.", 409);
      const accepted = facts.filter((f) => f.verdict === "approved" || f.verdict === "edited");

      // A new note the VA declined takes nothing with it, and one they accepted keeps the ticket of the promise it replaces.
      const declined = facts.filter((f) => f.verdict === "declined");
      // So does a promise that the VA unticked.
      const { closed: supersededIds, spared, off: unticked } = await closedBySubmit(event, facts);
      await followPromises({ ...event, status: "submitted" }, accepted.filter((f) => f.suggested_task && f.supersedes_id && !unticked.has(f.supersedes_id)), []);
      await settleNotes(event.project_id, facts.map((f) => f.id), { said: standsAsItWas(p, event.title) });

      if (supersededIds.length) {
        // Only the facts and suggestions this submit actually changes are recorded, so a reopen can put back exactly those.
        const r = await inParts(supersededIds, 100, async (part) => wrote(await db().from("facts").update({ resolved_at: now }).in("id", part).is("resolved_at", null).select("id")) as { id: string }[]);
        resolved.push(...r.map((x) => x.id));
        // A suggestion that came from a fact which is no longer true should not stay in the agent's list.
        const d = await inParts(supersededIds, 100, async (part) => wrote(await db().from("tasks").update({ status: "dismissed" }).in("origin_fact_id", part).eq("status", "suggested").select("id")) as { id: string }[]);
        dismissed.push(...d.map((x) => x.id));
        // A ticket that opened on its own from a promise that no longer stands, and that nobody started, is called off too.
        // A note of this very conversation that the VA threw out is withdrawn below, in its own words.
        const off = supersededIds.filter((id) => !spared.has(id) && !declined.some((f) => f.id === id));
        const stale = await inParts(off, 100, async (part) => wrote(await db().from("tasks").update({ status: "cancelled" }).in("origin_fact_id", part).eq("status", "received").eq("requested_via", "auto").is("eta", null).select("id")) as { id: string }[]);
        cancelled.push(...stale.map((x) => x.id));
        for (const t of stale) await systemMessage(t.id, `Cancelled. "${event.title}" made this unnecessary.`);
        // A spared ticket is always asked about: an earlier check of this conversation may have settled the doubt.
        const kept = (await inParts([...spared], 100, async (part) => q(await db().from("tasks").select("id").in("origin_fact_id", part).eq("status", "received").eq("requested_via", "auto").is("eta", null)) as { id: string }[])).map((t) => t.id);
        if (kept.length) {
          const [asked, hers] = await Promise.all([doubtsOn(kept, true), keptByUser(kept, unread)]);
          for (const id of kept) if (!asked.has(id) && !hers.has(id)) await systemMessage(id, doubtLine(event.title));
        }
      }

      // A ticket this conversation had put in doubt, and that the VA did not count as settled, is still needed. One that
      // came from no note was never put to the VA, so the User is still asked.
      const inProject = q(await db().from("tasks").select("id,origin_fact_id").eq("project_id", event.project_id).in("status", OPEN_WORK)) as { id: string; origin_fact_id: string | null }[];
      const doubts = await doubtsOn(inProject.map((t) => t.id));
      for (const t of inProject) if (t.origin_fact_id && doubts.get(t.id) === event.title && !supersededIds.includes(t.origin_fact_id)) await systemMessage(t.id, stillNeeded(p, event.title));

      // Work the AI opened or suggested from a note the VA threw out, or took the task off, is withdrawn.
      const gone = await withdraw(p.name.split(" ")[0], [...declined, ...accepted.filter((f) => !f.suggested_task)]);
      dismissed.push(...gone.dismissed);
      cancelled.push(...gone.cancelled);

      const withTask = accepted.filter((f) => f.suggested_task && TASK_SECTIONS.includes(f.section));
      if (withTask.length) {
        const ids = withTask.map((f) => f.id);
        const existing = await ticketsFrom(ids);
        const held = await ticketsOf(event.project_id, ids);
        // The VA's wording wins over the AI's while nobody has started on the work.
        const open = held.filter(({ task: t }) => t.status === "suggested" || (t.status === "received" && t.requested_via === "auto" && !t.eta));
        const [writers, started, rewritten] = await Promise.all([writersOf(open.map((h) => h.task)), startedOn(open.map((h) => h.task)), rewrittenTasks(ids)]);
        for (const { task: t, notes } of open) {
          // A person wrote what it says now, and that is worth more than the note.
          if (!writers.has(t.id)) continue;
          // What the AI wrote for a newer note leaves alone what the VA wrote, and work that has begun.
          const plain = writers.get(t.id) === "product" && !started.has(t.id);
          const own = withTask.find((x) => x.id === t.origin_fact_id && (plain || rewritten.has(x.id)));
          const f = own ?? (plain ? withTask.find((x) => notes.has(x.id) && rewritten.has(x.id)) : undefined);
          if (!f) continue;
          const line = correctionIn(t.description);
          const text = f.suggested_task.description || (line ? "" : f.statement);
          if (f.suggested_task.title !== t.title || text !== withoutCorrection(t.description)) {
            const now = { title: f.suggested_task.title, description: withCorrection(text, line) };
            const done = wrote(await db().from("tasks").update({ ...now, category: f.suggested_task.category || "Research" }).eq("id", t.id).eq("status", t.status).eq("title", t.title).select("id")) as { id: string }[];
            if (done.length) await wroteTicket({ id: t.id, ...now }, rewritten.has(f.id));
          }
        }
        // A promise that was made anew in a later conversation has its ticket there, or gets it there.
        const have = new Set([...existing.map((e) => e.origin_fact_id), ...held.flatMap((h) => [...h.notes])]);
        const later = await newerThan(withTask.filter((x) => !have.has(x.id)));
        const fresh = withTask.filter((x) => !have.has(x.id) && !later.has(x.id));
        const corrections = await userCorrections(fresh.map((f) => f.id));
        const userName = corrections.size ? (await nameMap([event.agent_id]))[event.agent_id] : null;
        for (const f of fresh) {
          const c = corrections.get(f.id);
          const line = c && c.statement === f.statement ? changeLine(userName, c) : null;
          const ins = await db()
            .from("tasks")
            .insert({
              project_id: event.project_id,
              agent_id: event.agent_id,
              title: f.suggested_task.title,
              description: withCorrection(f.suggested_task.description || (line ? "" : f.statement), line),
              category: f.suggested_task.category || "Research",
              est_minutes: f.suggested_task.est_minutes ?? null,
              status: "suggested",
              origin_fact_id: f.id,
              origin_event_id: event.id,
              created_by: p.id,
            })
            .select("id")
            .single();
          // 23505: another submit already suggested this follow-up. That is the outcome we want, not an error.
          if (ins.error && ins.error.code !== "23505") {
            logDetail("suggestion not saved", ins.error);
            throw new RpcError(NOT_SAVED, 500);
          }
          if (ins.data) createdIds.push((ins.data as { id: string }).id);
        }
        await settleNotes(event.project_id, fresh.map((f) => f.id));
      }

      await audit(p, "event.submit", "event", event.id, { accepted: accepted.length, tasks: createdIds.length, resolved, dismissed, cancelled });
      if (facts.some((f) => f.verdict === "insufficient" && !f.resolved_at)) await notify({ agent_id: event.agent_id, kind: "notes", by: p.id, event_id: event.id });
      return { ok: true, project_id: event.project_id, suggested_tasks: createdIds.length, accepted: accepted.length };
    } catch (err) {
      // Nothing is left half published. The event goes back to review so it can be submitted again.
      await undo().catch(() => {});
      throw err;
    }
  },

  async escalateEvent(ctx, args) {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (!["ready", "in_review"].includes(event.status)) throw new RpcError("This conversation cannot be escalated now.");
    const moved = wrote(await db().from("events").update({ status: "escalated", status_changed_at: new Date().toISOString(), escalation_note: str(args.note, "Reason", 400) }).eq("id", event.id).in("status", ["ready", "in_review"]).select("id")) as any[];
    if (moved.length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
    await audit(p, ESCALATED, "event", event.id);
    return { ok: true };
  },

  async reopenEvent(ctx, args) {
    const p = staff(ctx);
    const event = await loadEvent(p, args.event_id);
    if (event.status === "escalated") {
      const answer = p.role === "admin" ? optStr(args.answer, 400) : null;
      const back = wrote(await db().from("events").update({ status: "in_review", status_changed_at: new Date().toISOString(), escalation_note: null }).eq("id", event.id).eq("status", "escalated").select("id")) as any[];
      if (back.length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
      // The words of an admin for the VA. The User never gets them.
      if (answer) await audit(p, LEAD_ANSWER, "event", event.id, { answer });
      return { ok: true };
    }
    if (event.status !== "submitted") throw new RpcError("This conversation is already open.");
    if (!canReopen(event)) {
      throw new RpcError("The 24 hours to reopen this have passed.");
    }
    // Undo what the submit did: bring back facts this event replaced, and withdraw suggestions nobody has acted on.
    const taken = wrote(await db().from("events").update({ status: "in_review", status_changed_at: new Date().toISOString(), submitted_at: null, submitted_by: null }).eq("id", event.id).eq("status", "submitted").select("id")) as any[];
    if (taken.length === 0) throw new RpcError(CONVERSATION_CHANGED, 409);
    await takeSubmitBack(event, openAgain(p, event.title));
    await audit(p, "event.reopen", "event", event.id);
    return { ok: true };
  },

  async resolveFact(ctx, args) {
    const p = me(ctx);
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    await loadProject(p, fact.project_id);
    // Only verified open items can be closed, and only from the sections that offer it.
    const ev = q(await db().from("events").select("status").eq("id", fact.event_id).maybeSingle()) as { status: string } | null;
    // The VA may also close an item left for the user once they learn the answer another way.
    const leftForUser = fact.verdict === "insufficient" && p.role !== "agent";
    const closable = ["approved", "edited"].includes(fact.verdict) && ["questions", "next_steps", "risks"].includes(fact.section);
    if (ev?.status !== "submitted" || !(leftForUser || closable)) throw new RpcError("This note cannot be marked done.");
    // A question or a risk she answered is closed already. This says that the VA is done with her answer, and it stays on her page.
    if (leftForUser && fact.resolved_at && (await readOnNotes([fact.id], unread)).get(fact.id)?.answer) {
      // Any other note says something about the client, and would be lost. It is approved or edited.
      if (!args.undo && !["questions", "risks"].includes(fact.section)) throw new RpcError("Approve or edit this note.");
      wrote(await db().from("audit_log").insert({ actor_id: p.id, action: SETTLED, object_type: "fact", object_id: fact.id, detail: { undo: !!args.undo } }).select("id"));
      return { ok: true };
    }
    wrote(await db().from("facts").update({ resolved_at: args.undo ? null : new Date().toISOString() }).eq("id", fact.id).select("id"));
    return { ok: true };
  },

  /**
   * The VA settles a note the User answered in her own words, from Deal status and at any time: as it stands, or in the
   * words the VA gives it. A note with a day can get another one with it (follow_up_date, a day or null). from_statement is
   * what the screen showed. remove: she said it is not true, and it goes. Otherwise the note then stands as one the VA verified, and closes what it replaces.
   */
  async settleAnswer(ctx, args): Promise<{ ok: true }> {
    const p = staff(ctx);
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    const event = await loadEvent(p, fact.event_id);
    if (event.status !== "submitted") throw new RpcError("This conversation is open again. Settle the note there.", 409);
    const said = (await readOnNotes([fact.id], unread)).get(fact.id)?.answer;
    const answered = fact.verdict === "insufficient" && fact.resolved_at && fact.section !== "questions" && !!said;
    // The User can put her own words right until now. What the VA had on the screen is what is settled.
    if (!answered || (args.answer_at !== undefined && args.answer_at !== said.at) || fact.statement !== args.from_statement || (await newerAccepted([fact])).length) throw new RpcError(NOTE_CHANGED, 409);
    const statement = args.statement === undefined ? (fact.statement as string) : str(args.statement, "The wording", 400);
    const held = await dayHeld(fact);
    const day = sentDay(args);
    const moved = day !== undefined && day !== held && !args.remove;
    const verdict = args.remove ? "declined" : moved || statement !== fact.statement ? "edited" : "approved";
    // One write, so nothing is half saved. The database allows it on a submitted conversation because a note left for the User is decided.
    const put = async (label: { tag?: null }) => {
      const saved = await db().from("facts").update({ verdict, statement, ...label, verified_by: p.id, verified_at: new Date().toISOString(), resolved_at: null, ...(moved ? { follow_up_date: day } : {}) }).eq("id", fact.id).eq("verdict", "insufficient").eq("statement", fact.statement).not("resolved_at", "is", null).select("id");
      if ((wrote(saved) as { id: string }[]).length === 0) throw new RpcError(NOTE_CHANGED, 409);
    };
    // How firm a criterion is was said of the words before these, so the label goes with them. The database keeps the label
    // of a submitted conversation, so for this one write it is open.
    if (fact.section === "needs" && fact.tag && verdict !== "declined" && statement !== fact.statement) await whileOpen([event.id], () => put({ tag: null }));
    else await put({});
    const settled = { verdict, statement, before_statement: fact.statement };
    if (moved) await audit(p, "fact.day", "fact", fact.id, { day, before: fact.follow_up_date ?? null, only: false, same: false });
    if (verdict === "declined") {
      await audit(p, "fact.settle", "fact", fact.id, settled);
      await standAgain(event.id, fact);
      await settleNotes(fact.project_id, [fact.id], { said: standsAsItWas(p, event.title) });
      await withdraw(p.name.split(" ")[0], [fact]);
      return { ok: true };
    }
    // It counts like a note approved at submit: what it replaces is closed, and its work is suggested once.
    const over = await earlierNotes([fact]);
    const closed = over.length ? (wrote(await db().from("facts").update({ resolved_at: new Date().toISOString() }).in("id", over).is("resolved_at", null).select("id")) as { id: string }[]) : [];
    const off = closed.length ? (wrote(await db().from("tasks").update({ status: "dismissed" }).in("origin_fact_id", closed.map((f) => f.id)).eq("status", "suggested").select("id")) as { id: string }[]) : [];
    // What this closed is kept with it, so that it stands again when the conversation is opened again, moved or deleted.
    await audit(p, "fact.settle", "fact", fact.id, { ...settled, resolved: closed.map((f) => f.id), dismissed: off.map((t) => t.id) });
    if (fact.suggested_task && TASK_SECTIONS.includes(fact.section) && (await ticketedNotes([fact], await ticketsOf(fact.project_id, [fact.id]))).length === 0) {
      const task = fact.suggested_task as SuggestedTask;
      const made = await db().from("tasks").insert({ project_id: fact.project_id, agent_id: event.agent_id, title: task.title, description: task.description || statement, category: task.category || "Research", est_minutes: task.est_minutes ?? null, status: "suggested", origin_fact_id: fact.id, origin_event_id: fact.event_id, created_by: p.id }).select("id").single();
      // 23505: it was suggested already.
      if (made.error && made.error.code !== "23505") logDetail("suggestion not saved", made.error);
    }
    const on = await settleNotes(fact.project_id, [fact.id]);
    if (moved) await sayOn(on.filter((t) => t.status !== "suggested"), day ? daySet(p.name, day) : dayRemoved(p.name));
    return { ok: true };
  },

  /**
   * The user confirms, corrects or rejects an item the VA could not settle from the conversation.
   * follow_up_date (a day, or null for none) goes with the answer as in correctFact. The day the note has now is sent back.
   * answer "answer" with words: she answers a question in her own words. The note is closed and stays as it is, her words
   * are kept beside it. asked: the VA's question her screen showed, or null for none.
   * answer "not_right": a verified note is not right. statement (and follow_up_date) is what is right, without it the note is
   * not true. The note keeps its words and who verified it, and goes back to the VA as one she answered. See settleAnswer.
   * Until then she can say it again, and the last time counts. Said in the note's own words, it is taken back (back: true).
   * An answer can be given again too, with answer_at: when the one on her screen was given.
   */
  async answerFact(ctx, args) {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("Only the User can answer this. Reopen the conversation to change it yourself.", 403);
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    await loadProject(p, fact.project_id);
    const event = q(await db().from("events").select("id,status,title,occurred_at").eq("id", fact.event_id).maybeSingle()) as { id: string; status: string; title: string; occurred_at: string } | null;
    if (event?.status !== "submitted") throw new RpcError("This conversation is being checked again. Try again later.", 409);
    const answer = optStr(args.answer, 10) ?? "";
    const now = new Date().toISOString();
    const gone = "This was already answered.";

    const [last] = ["undo", "answer", "not_right"].includes(answer) ? (q(await db().from("audit_log").select("actor_id,action,detail,at").in("action", ["fact.answer", "fact.answer_undo"]).eq("object_id", fact.id).order("at", { ascending: false }).limit(1)) as { actor_id: string; action: string; detail: any; at: string }[]) : [];
    if (answer === "undo" && last?.action === "fact.answer" && last.detail?.answer === "answer") {
      if (fact.verdict !== "insufficient" || !fact.resolved_at || last.actor_id !== p.id || Date.now() - new Date(last.at).getTime() > 15 * 60 * 1000) throw new RpcError("This answer can no longer be undone.", 409);
      // What she had said before that stands again.
      if (last.detail.was) {
        wrote(await db().from("audit_log").insert({ actor_id: p.id, action: "fact.answer", object_type: "fact", object_id: fact.id, detail: { ...last.detail.was, again: true } }).select("id"));
        return { ok: true };
      }
      const back = wrote(await db().from("facts").update({ resolved_at: null, ...(last.detail.not_right ? { verdict: last.detail.before_verdict } : {}) }).eq("id", fact.id).eq("verdict", "insufficient").not("resolved_at", "is", null).select("id")) as { id: string }[];
      if (back.length === 0) throw new RpcError(gone, 409);
      const resolved = (last.detail.resolved ?? []) as string[];
      if (resolved.length) wrote(await db().from("facts").update({ resolved_at: null }).in("id", resolved).select("id"));
      await audit(p, "fact.answer_undo", "fact", fact.id, { standing: last.detail.standing ?? null });
      return { ok: true };
    }

    if (answer === "undo") {
      const late = !fact.verified_at || Date.now() - new Date(fact.verified_at).getTime() > 15 * 60 * 1000;
      if (!["approved", "edited", "declined"].includes(fact.verdict) || fact.verified_by !== p.id || late) throw new RpcError("This answer can no longer be undone.", 409);
      const log = ((await db().from("audit_log").select("detail,at").eq("action", "fact.answer").eq("object_id", fact.id).order("at", { ascending: false }).limit(1)).data ?? []) as { detail: any; at: string }[];
      const d = log[0]?.detail;
      if (!d) throw new RpcError("This answer can no longer be undone.", 409);
      const newer = await dayIsNewer(fact, log[0].at);
      const back = await saveAnswer(fact, { verdict: "insufficient", statement: d.before_statement ?? fact.statement, verified_by: d.before_verified_by ?? null, verified_at: d.before_verified_at ?? null }, "before_follow_up_date" in d && !newer ? { follow_up_date: d.before_follow_up_date } : null);
      if (!back) throw new RpcError(gone, 409);
      if (Array.isArray(d.created) && d.created.length) await db().from("tasks").delete().in("id", d.created).eq("status", "suggested");
      if (Array.isArray(d.dismissed) && d.dismissed.length) await db().from("tasks").update({ status: "suggested" }).in("id", d.dismissed).eq("status", "dismissed");
      if (Array.isArray(d.cancelled) && d.cancelled.length) await db().from("tasks").update({ status: "received" }).in("id", d.cancelled).eq("status", "cancelled");
      if (Array.isArray(d.resolved) && d.resolved.length) await db().from("facts").update({ resolved_at: null }).in("id", d.resolved);
      const standing = d.standing ?? null;
      await audit(p, "fact.answer_undo", "fact", fact.id, { standing });
      const took = `${p.name.split(" ")[0]} took the ${d.answer === "fix" ? "correction" : "answer"} back.`;
      const on = await settleNotes(fact.project_id, [fact.id], { said: took });
      if (d.answer === "fix") await sayOn(on, (standing && changeLine(p.name, standing)) ?? took);
      else if (d.cancelled?.length) await sayOn(on.filter((t) => d.cancelled.includes(t.id)), took);
      return { ok: true };
    }

    if (answer === "not_right") {
      // She says it again, in other words, while the VA has not settled it.
      const { answer: before, settled } = fact.verdict === "insufficient" && fact.resolved_at ? ((await readOnNotes([fact.id], unread)).get(fact.id) ?? {}) : {};
      if (before?.not_right && !settled && last?.action === "fact.answer" && last.actor_id === p.id && last.detail?.not_right && fact.statement === args.from_statement) {
        const was = { ...last.detail, was: undefined };
        const words = args.statement === undefined ? NOT_TRUE : str(args.statement, "The wording", 400);
        const day = args.statement === undefined ? undefined : sentDay(args) === undefined ? was.day : sentDay(args);
        // The VA may settle it at this moment.
        const open = wrote(await db().from("facts").update({ resolved_at: now }).eq("id", fact.id).eq("verdict", "insufficient").eq("statement", fact.statement).not("resolved_at", "is", null).select("id")) as { id: string }[];
        if (open.length === 0) throw new RpcError(NOTE_CHANGED, 409);
        // The words and the day of the note itself: nothing is wrong with it any more. As Undo of the first of these does it.
        if (args.statement !== undefined && sameWords(words, fact.statement) && (day === undefined || day === (await dayHeld(fact)))) {
          const back = wrote(await db().from("facts").update({ resolved_at: null, verdict: was.before_verdict }).eq("id", fact.id).eq("verdict", "insufficient").not("resolved_at", "is", null).select("id")) as { id: string }[];
          if (back.length === 0) throw new RpcError(NOTE_CHANGED, 409);
          await audit(p, "fact.answer_undo", "fact", fact.id, { standing: was.standing ?? null });
          return { ok: true, back: true };
        }
        wrote(await db().from("audit_log").insert({ actor_id: p.id, action: "fact.answer", object_type: "fact", object_id: fact.id, detail: { ...was, words, not_right: args.statement === undefined ? "no" : "words", day, was } }).select("id"));
        return { ok: true };
      }
      if (!["approved", "edited"].includes(fact.verdict) || fact.resolved_at || !canSayNotRight(fact) || fact.statement !== args.from_statement) throw new RpcError(NOTE_CHANGED, 409);
      const words = args.statement === undefined ? NOT_TRUE : str(args.statement, "The wording", 400);
      const day = args.statement === undefined ? undefined : sentDay(args);
      // The note's own words and day again: nothing is wrong with it, so nothing is sent.
      if (args.statement !== undefined && sameWords(words, fact.statement) && (day === undefined || day === (await dayHeld(fact)))) return { ok: true, back: true };
      const standing = (await userCorrections([fact.id])).get(fact.id) ?? null;
      const put = (from: string, to: string, resolved_at: string | null) => db().from("facts").update({ verdict: to, resolved_at }).eq("id", fact.id).eq("verdict", from).eq("statement", fact.statement);
      if ((wrote(await put(fact.verdict, "insufficient", now).is("resolved_at", null).select("id")) as { id: string }[]).length === 0) throw new RpcError(NOTE_CHANGED, 409);
      const said = await db().from("audit_log").insert({ actor_id: p.id, action: "fact.answer", object_type: "fact", object_id: fact.id, detail: { answer: "answer", words, question: null, not_right: args.statement === undefined ? "no" : "words", statement: fact.statement, ...(day === undefined ? {} : { day }), before_verdict: fact.verdict, standing } }).select("id");
      // Her words live only there.
      if (said.error) await put("insufficient", fact.verdict, null);
      wrote(said);
      return { ok: true };
    }

    if (answer === "answer" && args.answer_at !== undefined) {
      // She gives another answer to the same question, while the VA has not settled the one her screen showed.
      const words = longText(args.words, "Your answer", ANSWER_MAX);
      const stands = last?.action === "fact.answer" && last.actor_id === p.id && last.detail?.answer === "answer" && !last.detail.not_right && last.at === args.answer_at && !(await readOnNotes([fact.id], unread)).get(fact.id)?.settled;
      const open = stands ? (wrote(await db().from("facts").update({ resolved_at: now }).eq("id", fact.id).eq("verdict", "insufficient").not("resolved_at", "is", null).select("id")) as { id: string }[]) : [];
      if (open.length === 0) throw new RpcError(NOTE_CHANGED, 409);
      const was = { ...last.detail, was: undefined };
      wrote(await db().from("audit_log").insert({ actor_id: p.id, action: "fact.answer", object_type: "fact", object_id: fact.id, detail: { ...was, words, was } }).select("id"));
      return { ok: true };
    }

    if (!["yes", "fix", "no", "answer"].includes(answer)) throw new RpcError(DID_NOT_WORK);
    if (fact.verdict !== "insufficient" || fact.resolved_at) throw new RpcError(gone, 409);
    // A yes or an answer is given to what stood on her screen. The VA can change the question until then.
    if (answer === "answer" || (answer === "yes" && "asked" in args)) {
      const question = (await readOnNotes([fact.id], unread)).get(fact.id)?.question ?? null;
      if ((args.asked ?? null) !== question) throw new RpcError("The question just changed. Read it again.", 409);
      if (answer === "answer") {
        if (!wantsWords(fact, question)) throw new RpcError(DID_NOT_WORK);
        const words = longText(args.words, "Your answer", ANSWER_MAX);
        const standing = (await userCorrections([fact.id])).get(fact.id) ?? null;
        // Closed, and nothing about it is claimed to be true: its sentence, day and ticket stay as they are.
        if (!(await saveAnswer(fact, { resolved_at: now }, null))) throw new RpcError(gone, 409);
        const resolved: string[] = [];
        try {
          // The same question from an earlier conversation is answered with it.
          const earlier = fact.section === "questions" ? await earlierNotes([fact]) : [];
          if (earlier.length) resolved.push(...(wrote(await db().from("facts").update({ resolved_at: now }).in("id", earlier).eq("section", "questions").is("resolved_at", null).select("id")) as { id: string }[]).map((r) => r.id));
          // Her words live only here, so a row that is not written is an answer that was not saved.
          wrote(await db().from("audit_log").insert({ actor_id: p.id, action: "fact.answer", object_type: "fact", object_id: fact.id, detail: { answer, words, question, standing, resolved } }).select("id"));
        } catch (err) {
          await db().from("facts").update({ resolved_at: null }).in("id", [fact.id, ...resolved]);
          throw err;
        }
        return { ok: true };
      }
    }
    const due = answer === "no" ? undefined : sentDay(args);
    const statement = answer === "fix" && !(due !== undefined && args.statement === undefined) ? str(args.statement, "The wording", 400) : (fact.statement as string);
    const standing = (await userCorrections([fact.id])).get(fact.id) ?? null;
    const before = standing && standing.statement === fact.statement ? kept(standing) : null;
    // She sees the day her request shows. That is the one her answer keeps or changes.
    const held = await dayHeld(fact);
    const shown = { statement: fact.statement as string, follow_up_date: held };
    let fix = answer === "no" ? null : correctedNote(shown, { statement, due }, before);
    const day = fix && fix.follow_up_date !== held ? fix.follow_up_date : undefined;
    let verdict = answer === "no" ? "declined" : fix ? "edited" : "approved";
    const patch = { verdict, statement, verified_by: p.id, verified_at: now };
    // Where the day cannot be saved yet, the answer is its words alone.
    const words = day === undefined ? fix : correctedNote(shown, { statement }, before);
    const saved = await saveAnswer(fact, day === undefined ? patch : { ...patch, verdict: words ? "edited" : "approved" }, day === undefined ? null : { verdict, follow_up_date: day });
    if (!saved) throw new RpcError(gone, 409);
    if (!saved.dayKept) [fix, verdict] = [words, words ? "edited" : "approved"];
    const moved = day !== undefined && saved.dayKept;

    // A confirmed item counts like one the VA approved: it replaces the earlier item it updates, and its follow-up is suggested.
    const resolved: string[] = [];
    const dismissed: string[] = [];
    const created: string[] = [];
    const line = fix ? changeLine(p.name, fix) : null;
    let cancelled: string[] = [];
    // Everything the answer closes: the notes this one replaces, or behind one that is not true what a later note already replaced.
    const over = await earlierNotes(verdict === "declined" ? await newerAccepted([fact]) : [fact]);
    if (over.length) {
      const r = wrote(await db().from("facts").update({ resolved_at: now }).in("id", over).is("resolved_at", null).select("id")) as { id: string }[];
      resolved.push(...r.map((x) => x.id));
      const t = r.length ? (wrote(await db().from("tasks").update({ status: "dismissed" }).in("origin_fact_id", resolved).eq("status", "suggested").select("id")) as { id: string }[]) : [];
      dismissed.push(...t.map((x) => x.id));
    }
    if (verdict === "declined") {
      // The ticket goes back to the note before this one, and without one it is withdrawn.
      await settleNotes(fact.project_id, [fact.id], { said: `${p.name.split(" ")[0]} said that "${event.title}" is not right about this. The request has not changed.` });
      const gone = await withdraw(p.name.split(" ")[0], [fact]);
      dismissed.push(...gone.dismissed);
      cancelled = gone.cancelled;
    } else {
      if (fact.suggested_task && TASK_SECTIONS.includes(fact.section)) {
        const have = q(await db().from("tasks").select("id").eq("origin_fact_id", fact.id).limit(1)) as any[];
        if (have.length === 0 && (await ticketsOf(fact.project_id, [fact.id])).length === 0 && !(await newerThan([fact])).has(fact.id)) {
          const task = fact.suggested_task as SuggestedTask;
          const ins = await db()
            .from("tasks")
            .insert({
              project_id: fact.project_id,
              agent_id: p.id,
              title: task.title,
              description: withCorrection(task.description || (line ? "" : statement), line),
              category: task.category || "Research",
              est_minutes: task.est_minutes ?? null,
              status: "suggested",
              origin_fact_id: fact.id,
              origin_event_id: fact.event_id,
              created_by: p.id,
            })
            .select("id")
            .single();
          if (ins.data) created.push((ins.data as { id: string }).id);
        }
      }
    }
    await audit(p, "fact.answer", "fact", fact.id, {
      // Confirming it with another day is a correction too, and a fix that changes nothing is a yes.
      answer: fix ? "fix" : answer === "fix" ? "yes" : answer,
      verdict,
      ...(fix ? kept(fix) : { statement }),
      moved,
      held,
      standing,
      before_statement: fact.statement,
      ...(saved.dayKept ? { before_follow_up_date: fact.follow_up_date ?? null } : {}),
      before_verified_by: fact.verified_by ?? null,
      before_verified_at: fact.verified_at ?? null,
      resolved,
      dismissed,
      created,
      cancelled,
    });
    if (fix) await sayOn((await settleNotes(fact.project_id, [fact.id])).filter((t) => !created.includes(t.id)), line ?? dayRemoved(p.name));
    return { ok: true, verdict, statement, follow_up_date: moved ? saved.follow_up_date : held, suggested_tasks: created.length };
  },

  /**
   * The user corrects a note from a conversation the assistant has not checked yet, mainly a number or a date.
   * The new wording counts as decided by the user. The assistant sees it while checking and can still change it.
   * follow_up_date (a day, or null for none) can be corrected with it or on its own. Both are stored as they were sent:
   * nothing is read out of the sentence. The tickets opened from the note say it in their first line.
   * requests: how many tickets the assistant already has that now carry the correction.
   * not_true: nothing in it is right, so it goes as if the VA had declined it. Undo brings it back.
   */
  async correctFact(ctx, args) {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("Only the User can correct a note here.", 403);
    const fact = q(await db().from("facts").select("*").eq("id", uid(args.fact_id, "Note", NOTE_GONE)).maybeSingle()) as any;
    if (!fact) throw new RpcError(NOTE_GONE, 404);
    await loadProject(p, fact.project_id);
    const event = q(await db().from("events").select("id,title,settles,status,occurred_at").eq("id", fact.event_id).maybeSingle()) as { id: string; title: string; settles: unknown; status: string; occurred_at: string } | null;
    if (!event || !["ready", "in_review"].includes(event.status) || !["pending", "approved", "edited", ...(args.undo ? ["declined"] : [])].includes(fact.verdict) || fact.resolved_at) throw new RpcError(NOTE_CHANGED, 409);

    const first = p.name.split(" ")[0];
    if (args.not_true) {
      if (!canSayNotRight(fact) || fact.statement !== args.from_statement) throw new RpcError(NOTE_CHANGED, 409);
      const saved = await db().from("facts").update({ verdict: "declined", verified_by: p.id, verified_at: new Date().toISOString() }).eq("id", fact.id).eq("statement", fact.statement).eq("verdict", fact.verdict).select("id");
      if (saved.error?.message.includes("EVENT_LOCKED") || (wrote(saved) as { id: string }[]).length === 0) throw new RpcError(NOTE_CHANGED, 409);
      await audit(p, NOT_TRUE_ON_NEW, "fact", fact.id, { statement: fact.statement, before_verdict: fact.verdict, before_verified_by: fact.verified_by ?? null, before_verified_at: fact.verified_at ?? null });
      await untickReplaced(p, event, fact, true);
      await settleNotes(fact.project_id, [fact.id], { said: `${first} said that "${event.title}" is not right about this. The request has not changed.` });
      return { ok: true, requests: 0 };
    }
    if (args.undo && fact.verdict === "declined") {
      const [d] = (q(await db().from("audit_log").select("detail").eq("action", NOT_TRUE_ON_NEW).eq("object_id", fact.id).order("at", { ascending: false }).limit(1)) as { detail: any }[]).map((r) => r.detail);
      if (!d || fact.verified_by !== p.id) throw new RpcError("This can no longer be undone.", 409);
      const back = await db().from("facts").update({ verdict: d.before_verdict, verified_by: d.before_verified_by, verified_at: d.before_verified_at }).eq("id", fact.id).eq("verdict", "declined").eq("verified_by", p.id).select("id");
      if (back.error?.message.includes("EVENT_LOCKED") || (wrote(back) as { id: string }[]).length === 0) throw new RpcError(NOTE_CHANGED, 409);
      await audit(p, NOT_TRUE_ON_NEW, "fact", fact.id, { undo: true });
      await untickReplaced(p, event, fact, false);
      await settleNotes(fact.project_id, [fact.id]);
      return { ok: true, requests: 0 };
    }

    if (args.undo) {
      const log = ((await db().from("audit_log").select("action,detail,at").in("action", ["fact.correct", "fact.correct_undo"]).eq("object_id", fact.id).order("at", { ascending: false }).limit(1)).data ?? []) as { action: string; detail: any; at: string }[];
      const d = log[0]?.action === "fact.correct" ? log[0].detail : null;
      // Only the user's own correction, and only while nobody has changed the note since.
      if (!d || fact.verified_by !== p.id || fact.statement !== d.statement) throw new RpcError("This correction can no longer be undone.", 409);
      // A day somebody set since then stays. Only the day this correction left is taken back.
      const newer = await dayIsNewer(fact, log[0].at);
      const restored = "before_follow_up_date" in d && !newer ? d.before_follow_up_date : (fact.follow_up_date ?? null);
      const back = wrote(
        await db()
          .from("facts")
          .update({ statement: d.before_statement, verdict: d.before_verdict, verified_by: d.before_verified_by ?? null, verified_at: d.before_verified_at ?? null, follow_up_date: restored, ...("before_suggested_task" in d ? { suggested_task: d.before_suggested_task } : {}) })
          .eq("id", fact.id)
          .eq("statement", fact.statement)
          .eq("verified_by", p.id)
          .select("id"),
      ) as any[];
      if (back.length === 0) throw new RpcError(NOTE_CHANGED, 409);
      const standing = d.standing ?? null;
      await audit(p, "fact.correct_undo", "fact", fact.id, { standing });
      const requests = await sayOn(await settleNotes(fact.project_id, [fact.id]), (standing && changeLine(p.name, standing)) ?? `${p.name.split(" ")[0]} took the correction back.`);
      return { ok: true, requests };
    }

    const sent = sentDay(args);
    const earlier = (await userCorrections([fact.id])).get(fact.id);
    const standing = earlier && earlier.statement === fact.statement ? kept(earlier) : null;
    // The day can be corrected on its own. The one she sees is the one her request shows.
    const held = await dayHeld(fact);
    const now = correctedNote({ statement: fact.statement, follow_up_date: held }, { statement: sent !== undefined && args.statement === undefined ? fact.statement : str(args.statement, "The wording", 400), due: sent }, standing);
    if (!now) return { ok: true, changed: false, requests: 0 };
    const saved = await db()
      .from("facts")
      .update({ statement: now.statement, follow_up_date: now.follow_up_date, verdict: "edited", verified_by: p.id, verified_at: new Date().toISOString() })
      .eq("id", fact.id)
      .eq("statement", fact.statement)
      .eq("verdict", fact.verdict)
      .select("id");
    // Submitted while this was on its way. Reopening is not the User's to do.
    if (saved.error?.message.includes("EVENT_LOCKED")) throw new RpcError(NOTE_CHANGED, 409);
    if ((wrote(saved) as any[]).length === 0) throw new RpcError(NOTE_CHANGED, 409);
    const line = changeLine(p.name, now);
    await audit(p, "fact.correct", "fact", fact.id, {
      ...kept(now),
      moved: now.follow_up_date !== held,
      held,
      standing,
      before_statement: fact.statement,
      before_follow_up_date: fact.follow_up_date ?? null,
      before_verdict: fact.verdict,
      before_verified_by: fact.verified_by ?? null,
      before_verified_at: fact.verified_at ?? null,
    });
    return { ok: true, changed: true, requests: await sayOn(await settleNotes(fact.project_id, [fact.id]), line ?? dayRemoved(p.name)) };
  },

  /* ---------- tasks ---------- */

  async getTask(ctx, args): Promise<TaskDetail> {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    // Staff who look at what the User sees get what the User gets, and do not work on the ticket: no first draft, and nobody has opened it.
    const works = isStaff(p) && args.as_agent !== true;
    if (!works && task.status === "dismissed") throw new RpcError("This request no longer exists.", 404);
    const project = q(await db().from("projects").select("*").eq("id", task.project_id).single()) as Project;
    const rawMessages = await withAsks(q(await db().from("task_messages").select("*").eq("task_id", task.id).order("created_at")) as TaskMessage[], unread);
    const names = await nameMap(rawMessages.map((m) => m.sender_id));
    // For the VA: which messages still wait. Opening the ticket changes nothing about that.
    const fresh = works && !["cancelled", "dismissed"].includes(task.status) ? (await newMessagesOn([task.id], unread)).get(task.id) ?? [] : [];
    const isNew = new Set(fresh.map((m) => m.id));
    const messages = newestCorrections(rawMessages).map((m) => ({ ...m, sender_name: m.sender_id ? names[m.sender_id] ?? undefined : undefined, ...(isNew.has(m.id) ? { is_new: true } : {}) }));
    // Now she has read it, so home no longer says that it is new. Finished work counts too: the VA's ticket tells until then.
    const given = await givenOn(task, rawMessages, unread);
    const news = task.status === "cancelled" || rawMessages.findLast((m) => m.sender_role !== "system")?.sender_role === "va";
    if (p.role === "agent" && (((news || ["received", "in_progress"].includes(task.status)) && (await unopenedOn([task.id], p.id, unread)).has(task.id)) || ((given?.kind === "delivered" || given?.kind === "reopened") && !(await openedSince(task, given.at, unread))))) await audit(p, OPENED, "task", task.id, { up_to: rawMessages.at(-1)?.created_at ?? null, cancelled: task.status === "cancelled" });
    let files = q(await db().from("files").select("*").eq("task_id", task.id).order("created_at")) as any[];
    if (!works) files = files.filter((f) => !(f.kind === "deliverable" && f.status === "draft"));
    const events = q(await db().from("events").select("id,title,occurred_at").eq("project_id", task.project_id).eq("status", "submitted").order("occurred_at", { ascending: false }).limit(6)) as any[];
    // Its draft starts with the first opening, which leaves the page nothing New to write down. So that is kept here.
    let begun = false;
    let draft = works && task.requested_via !== SEVERAL ? await loadDraft(task.id, p.id) : undefined;
    // The AI writes the first draft when the VA first opens the ticket, not when the ticket is created,
    // so no draft is paid for on a ticket that gets cancelled first. The insert is the claim: only one opener starts it.
    if (draft === null && OPEN_WORK.includes(task.status) && !noDraft(task.requested_via)) {
      const claim = await db().from("task_drafts").insert({ task_id: task.id, status: "working", updated_at: new Date().toISOString() }).select("task_id");
      if (!claim.error) {
        begun = true;
        draftLater(task);
        draft = await loadDraft(task.id, p.id);
      }
    }
    const dues: DueMoved[] = [];
    const [[shown], changed, after] = await Promise.all([decorateTasks([task], !works), changesOn([task], (...of) => { if (draft?.body) dues.push(...dueMoved(of[0], of[1], of[2])); return changedSince(...of); }), changesOn([task].filter((t) => t.status === "delivered"), works ? changedAfter : changedAfterForUser)]);
    const changed_since = changed.get(task.id) ?? [];
    // The instruction was written from the note the ticket was opened on, as it read then.
    const written = !!draft?.body && OPEN_WORK.includes(task.status);
    const dated = written ? await datedNotes(task.project_id) : undefined;
    const moved = written || shown.day_first ? await movedPromises(task.project_id, dated) : [];
    const promise = await promiseOf(shown, moved);
    const { note, said } = promise;
    if (draft?.body && OPEN_WORK.includes(task.status)) {
      // What the draft rests on: the request, what changed for the client, and the days it names.
      const request_changed = await changedSinceDraft(task, { title: task.title, description: task.description, day: shown.promised ?? null, note: note?.statement ?? null }, draft.body);
      const { timezone } = q(await db().from("profiles").select("timezone").eq("id", task.agent_id).single()) as { timezone: string };
      // Whether or not it can be told that the draft names it, each of them is to be looked at before the work goes out.
      const all: ReturnType<typeof changedAll> = [];
      const since = await changesFrom(task, await draftedAt(draft), (...of) => { all.push(...changedAll(of[0], of[1], of[2])); return changedSince(...of); });
      const corrected_away = await awayOn(shown, promise, moved, dated ?? [], [...changed_since, ...since], dues, userDay(new Date(), timezone));
      // What the ticket lists already is said again here only where the draft still names what it took away and no line tells it.
      const told = stillThere(draft.body, corrected_away);
      const unlisted = all.filter((c) => c.statement !== note?.statement && (!changed_since.some((x) => x.statement === c.statement) || untold(draft!.body!, c, told))).map((c) => {
        const line: ChangedSince & { between?: string[] } = { ...c };
        delete line.between;
        return line;
      });
      draft = { ...draft, corrected_away, ...(unlisted.length ? { changed: unlisted } : {}), request_changed, guessed: await guessedInDraft(task, draft.body, rawMessages, note) };
    }
    // The first line names a later conversation. Its title there is cut and has no double quotes, see afterLine.
    const [later] = works && note && note.event_id !== task.origin_event_id && /^After "/.test(task.description) ? (q(await db().from("events").select("id,title").eq("id", note.event_id)) as { id: string; title: string }[]) : [];
    const after_event_id = later && task.description.startsWith(afterLine(later.title, "")) ? later.id : null;
    // Who had it first, and when: one line on the ticket, and on her request while nobody has started.
    const first = (await firstOpened([task.id], unread)).get(task.id);
    const opener = first ? (await nameMap([first.by]))[first.by ?? ""] : null;
    const opened = first && opener ? { name: firstName(opener) ?? opener, at: first.at } : null;
    const acts = works ? await logOf(["task.assign", "task.eta"], [task.id]) : [];
    const by = works ? sentBy(task, acts.findLast((a) => a.action === "task.assign")) : null;
    const sender = by && firstName((await nameMap([by.id]))[by.id]);
    const etaSet = task.eta ? acts.findLast((a) => a.action === "task.eta")?.at : undefined;
    // What was written on it, or changed, since a VA last opened it. The page of the client writes down the first opening of
    // one that can be New. One a VA wrote down has none, so its first is kept here, once there is something to have read.
    const last = await lastChanged([task.id], unread);
    const serves = await servesNow(task.agent_id);
    const read = first ? (await firstOpened([task.id], unread, serves, last)).get(task.id) : undefined;
    const logged = !["in_app", "several"].includes(task.requested_via ?? "") && (task.status !== "received" || knownFromStart(task)) && !!last.get(task.id);
    if (p.role === "va" && works && (first || begun || logged) && !read && !["suggested", "cancelled", "dismissed"].includes(task.status)) await keepOpened("task", task.id, p, unread).catch(() => {});
    // Under the last word of the User: when a VA first opened it after that, until the work is delivered.
    const word = rawMessages.findLast((m) => m.sender_role !== "system");
    const heard = !works && first && task.status !== "delivered" && word?.sender_role === "agent" && word.sender_id ? (await firstOpened([task.id], unread, serves, new Map([[task.id, Date.parse(word.created_at)]]))).get(task.id) : undefined;
    const reader = heard ? firstName((await nameMap([heard.by]))[heard.by ?? ""]) : null;
    const seen = works ? undefined : (await seenBy([task])).get(task.id);
    return { ...(reader && heard ? { va_read: { name: reader, at: heard.at } } : {}), ...(by && sender ? { sent: { name: sender, at: by.at, logged: by.logged } } : {}), ...(etaSet ? { eta_set_at: etaSet } : {}), ...(works && opened ? { va_opened: opened } : {}), ...(works && (await calledOff(task, unread)) ? { can_reopen: true as const } : {}), task: { ...shown, ...(seen ? { seen_by: seen } : {}), corrected: said, ...(works ? { new_message: asNew(fresh) } : {}), changed_since, changed_after: after.get(task.id) ?? [] }, ...(works ? { notice: await noticeOn(task, given, rawMessages, unread) } : {}), project, messages, files: await decorateFiles(files), contextEvents: events, ...(after_event_id ? { after_event_id } : {}), ...(draft !== undefined ? { draft } : {}) };
  },

  /**
   * "No reply needed" on a message of the User: it and what was written before it no longer wait. One that arrived
   * since does. Nothing is written when nothing waits.
   */
  async noReplyNeeded(ctx, args): Promise<{ ok: true }> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    const fresh = (await newMessagesOn([task.id], unread)).get(task.id) ?? [];
    if (fresh.length === 0) return { ok: true };
    const last = uid(args.message_id, "Message");
    const [shown] = q(await db().from("task_messages").select("created_at").eq("id", last).eq("task_id", task.id)) as { created_at: string }[];
    if (!shown) throw new RpcError("Message not found.", 404);
    if (Date.parse(shown.created_at) < Date.parse(fresh[0].created_at)) return { ok: true };
    wrote(await db().from("audit_log").insert({ actor_id: p.id, action: ANSWERED, object_type: "task", object_id: task.id, detail: { up_to: shown.created_at, by: "no_reply" } }).select("id"));
    return { ok: true };
  },

  /** "I texted Ruth": the VA sent her the text by hand. */
  async markTold(ctx, args): Promise<{ ok: true }> {
    await tellByHand(staff(ctx), args.task_id);
    return { ok: true };
  },

  /** project_id is "none" for a request about no client. needed_by (a day, or null) is when the User needs it. Every list sends it as `promised`, with is_request true. needed_time ("15:00") is its hour, sent as day_time. several: her notes about several clients, which get no first draft. files: what tells the files that go with it apart, so that two requests in the same words with other files stay two. */
  /** suggest: a VA's own idea for this client. Its User sends it to the VA or dismisses it. */
  async createTask(ctx, args): Promise<Task> {
    const p = me(ctx);
    const suggest = isStaff(p) && args.suggest === true;
    const status = suggest ? "suggested" : "received";
    const project = suggest ? await loadClient(p, args.project_id) : args.project_id === NONE ? await noClientCard(p, args.agent_id) : await loadProject(p, args.project_id);
    const staffUser = isStaff(p);
    const via = suggest ? null : staffUser ? str(args.requested_via, "How the User asked for this", 20) : args.several === true && project.is_own ? SEVERAL : "in_app";
    if (via !== null && ![...(staffUser ? [] : [SEVERAL]), "in_app", "text", "email", "call"].includes(via)) throw new RpcError("Choose how the User asked for this.");
    const details = optLongText(args.description, "Details", 2000);
    const needed = neededIn(args);
    const hour = needed ? neededTimeIn(args) : undefined;
    let id = triedId(args.id);
    let first = await sentBefore<Task>("tasks", id, { created_by: p.id });
    // Cancelled since and sent again in the same words: it is asked for anew. The new id follows from the old one, so that a second press finds this one.
    while (first && ["cancelled", "dismissed"].includes(first.status)) first = await sentBefore<Task>("tasks", (id = nextId(id)), { created_by: p.id });
    const twinTask = first ?? await recentTwin<Task>("tasks", { project_id: project.id, title: str(args.title, "Title", 140), created_by: p.id, status });
    const files = Array.isArray(args.files) && args.files.length ? printOf(args.files.map(String).join("\n")) : null;
    if (twinTask && (first || (twinTask.description === details && (await sameFiles(twinTask.id, files))))) {
      const has = (await ticketDays([twinTask])).get(twinTask.id)?.day ?? null;
      // A day that was changed since the first try stands.
      if (needed !== undefined && needed !== has && !(first && has)) await setNeededBy(p, twinTask.id, { needed_by: needed, before: has, ...(hour ? { needed_time: hour } : {}) });
      return (await decorateTasks([twinTask]))[0];
    }
    const title = str(args.title, "Title", 140);
    // A suggestion waits for her yes. That brings the client back.
    if (!suggest) await backFromPast(p, project);
    const res = await db()
        .from("tasks")
        .insert({
          id,
          project_id: project.id,
          agent_id: project.agent_id,
          title,
          description: details,
          category: optStr(args.category, 40) ?? "Other",
          est_minutes: Number.isFinite(Number(args.est_minutes)) && Number(args.est_minutes) > 0 ? Math.round(Number(args.est_minutes)) : null,
          status,
          requested_via: via,
          assigned_at: suggest ? null : new Date().toISOString(),
          created_by: p.id,
        })
        .select("*")
        .single();
    const twin = await wroteBefore<Task>(res, "tasks", id, { created_by: p.id });
    if (twin) return (await decorateTasks([twin]))[0];
    const row = wrote(res) as Task;
    await audit(p, "task.create", "task", row.id, suggest ? { suggested: true } : { via, ...(files ? { files } : {}) });
    if (needed) await setNeededBy(p, row.id, { needed_by: needed, before: null, ...(hour ? { needed_time: hour } : {}) });
    return (await decorateTasks([row]))[0];
  },

  async updateTask(ctx, args): Promise<Task> {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    if (CLOSED.includes(task.status)) throw new RpcError(alreadyClosed(p, task), 409);
    if (p.role === "agent" && !["suggested", "received"].includes(task.status)) throw new RpcError("Work on this has already started.", 409);
    const patch: Record<string, unknown> = {};
    if (typeof args.title === "string") patch.title = str(args.title, "Title", 140);
    if (typeof args.description === "string") patch.description = optLongText(args.description, "Details", 2000);
    if (typeof args.category === "string") patch.category = str(args.category, "Category", 40);
    if ("est_minutes" in args) patch.est_minutes = Number.isFinite(Number(args.est_minutes)) && Number(args.est_minutes) > 0 ? Math.round(Number(args.est_minutes)) : null;
    const needed = neededIn(args);
    const hour = needed ? neededTimeIn(args) : undefined;
    let row = Object.keys(patch).length ? (wrote(await db().from("tasks").update(patch).eq("id", task.id).select("*").single()) as Task) : task;
    if (row.title !== task.title || row.description !== task.description) await audit(p, EDITED, "task", task.id);
    const has = needed === undefined ? null : (await ticketDays([task])).get(task.id)?.day ?? null;
    if (needed !== undefined && needed !== has) {
      const said = withHour(needed && has ? dayChanged(p.name, has, needed) : needed ? daySet(p.name, needed) : dayRemoved(p.name), hour);
      const on = await dayToNote(p, row, needed);
      for (const t of on) await setNeededBy(p, t.id, { needed_by: needed, before: has, ...(hour === undefined ? {} : { needed_time: hour }) });
      await settleTickets(await heldBy(on));
      await sayOn(on.filter((t) => t.status !== "suggested"), said);
      if (isStaff(p)) await audit(p, ANSWERED, "task", task.id, { by: "day", ...(await readTo(task.id, args)) });
      row = await loadTask(p, task.id);
    } else if (needed && hour !== undefined) {
      const [shown] = await decorateTasks([task]);
      // What waits on the day of a showing or on the day before has no hour of its own.
      if ((shown.day_time ?? null) !== hour && (shown.day_kind ?? "by") === "by") {
        await setNeededBy(p, task.id, { needed_by: needed, before: has, needed_time: hour, hour_only: true });
        if (task.status !== "suggested") await systemMessage(task.id, hourChanged(p.name, hour));
      }
    }
    return (await decorateTasks([row]))[0];
  },

  async assignTask(ctx, args): Promise<Task> {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    if (task.status !== "suggested") throw new RpcError("This suggestion was already sent or dismissed.", 409);
    const via = isStaff(p) ? str(args.requested_via, "How the User approved this", 20) : "in_app";
    const rows = wrote(await db().from("tasks").update({ status: "received", assigned_at: new Date().toISOString(), requested_via: via }).eq("id", task.id).eq("status", "suggested").select("*")) as Task[];
    if (rows.length === 0) throw new RpcError("This suggestion was already sent or dismissed.", 409);
    const row = rows[0];
    await audit(p, "task.assign", "task", task.id, { via });
    await backFromPast(p, await loadProject(p, task.project_id));
    return (await decorateTasks([row]))[0];
  },

  /** The User says that a ticket a later conversation put in doubt is still wanted. The doubt goes, on every list. */
  async keepTask(ctx, args): Promise<Task> {
    const p = me(ctx);
    if (p.role !== "agent") throw new RpcError("Only the User can answer this.", 403);
    const task = await loadTask(p, args.task_id);
    if (!OPEN_WORK.includes(task.status)) throw new RpcError(alreadyClosed(p, task), 409);
    // Tapped twice it is said once.
    if ((await doubtsOn([task.id])).has(task.id)) wrote(await db().from("task_messages").insert({ task_id: task.id, sender_role: "system", channel: "in_app", body: keepLine(p.name) }).select("id"));
    return (await decorateTasks([task]))[0];
  },

  async dismissTask(ctx, args) {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    if (args.undo) {
      if (task.status !== "dismissed") return { ok: true };
      wrote(await db().from("tasks").update({ status: "suggested" }).eq("id", task.id).select("id"));
      return { ok: true };
    }
    // Tapped again after a lost answer.
    if (task.status === "dismissed") return { ok: true };
    if (task.status !== "suggested") throw new RpcError("This suggestion was already sent.", 409);
    const gone = wrote(await db().from("tasks").update({ status: "dismissed" }).eq("id", task.id).eq("status", "suggested").select("id")) as any[];
    if (gone.length === 0) throw new RpcError("This was already sent.", 409);
    await audit(p, "task.dismiss", "task", task.id);
    return { ok: true };
  },

  /** reason: why a VA or an admin cancels, for the User to read. The User gives none, and nobody asked for a suggestion. */
  async cancelTask(ctx, args) {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    const asked = task.status !== "suggested";
    const reason = isStaff(p) && asked ? optStr(args.reason, REASON_MAX) : null;
    if (CLOSED.includes(task.status)) throw new RpcError(alreadyClosed(p, task), 409);
    const pause = pauseTimerPatch(task);
    const done = wrote(await db().from("tasks").update({ status: "cancelled", ...pause }).eq("id", task.id).eq("status", task.status).select("id")) as any[];
    if (done.length === 0) throw new RpcError(JUST_CHANGED, 409);
    await logTime(p, task, pause.logged_ms);
    await systemMessage(task.id, cancelledLine(p.name.split(" ")[0], reason));
    await audit(p, CANCELLED, "task", task.id, { before: task.status, ...(reason ? { reason } : {}) });
    if (isStaff(p) && asked) await notify({ agent_id: task.agent_id, kind: "cancelled", by: p.id, task_id: task.id });
    return { ok: true };
  },

  /** A ticket that a VA or an admin cancelled goes back to the state it had. What its User or a note called off stays so. */
  async reopenTask(ctx, args): Promise<Task> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    const off = await calledOff(task, unread);
    if (!off) throw new RpcError(task.status === "cancelled" ? "This ticket cannot be opened again." : JUST_CHANGED, 409);
    const rows = wrote(await db().from("tasks").update({ status: off.before }).eq("id", task.id).eq("status", "cancelled").select("*")) as Task[];
    if (rows.length === 0) throw new RpcError(JUST_CHANGED, 409);
    await settleTickets(await heldBy(rows), { since: off.at });
    if (off.before !== "suggested") await systemMessage(task.id, `${p.name.split(" ")[0]} reopened this request.`);
    await audit(p, REOPENED, "task", task.id);
    if (off.before !== "suggested") await notify({ agent_id: task.agent_id, kind: "reopened", by: p.id, task_id: task.id });
    return (await decorateTasks([await loadTask(p, task.id)]))[0];
  },

  async setTaskEta(ctx, args): Promise<Task> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    if (!OPEN_WORK.includes(task.status)) throw new RpcError("This ticket is closed, so the ETA cannot change.");
    const eta = str(args.eta, "ETA", 40);
    if (Number.isNaN(Date.parse(eta))) throw new RpcError("Enter a valid date and time.");
    const patch: Record<string, unknown> = { eta: new Date(eta).toISOString() };
    const days = await ticketDays([task]);
    if (task.status === "received") patch.status = "in_progress";
    const rows = wrote(await db().from("tasks").update(patch).eq("id", task.id).eq("status", task.status).select("*")) as Task[];
    if (rows.length === 0) throw new RpcError(JUST_CHANGED, 409);
    const row = rows[0];
    // The same ETA given again counts only when the day has moved since: then it is meant for the new day.
    if (!task.eta || new Date(task.eta).getTime() !== new Date(eta).getTime() || (await etasOlder([task], days)).size) await audit(p, "task.eta", "task", task.id, { eta: patch.eta, before: task.eta, day: days.get(task.id)?.day ?? null, ...(await readTo(task.id, args)) });
    return (await decorateTasks([row]))[0];
  },

  async taskTimer(ctx, args): Promise<Task> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    let patch: Record<string, unknown>;
    if (args.action === "start") {
      if (!["in_progress", "waiting"].includes(task.status)) throw new RpcError(task.status === "received" ? "Set an ETA before you start the timer." : "Start the timer when the ticket is in progress.");
      patch = task.timer_started_at ? {} : { timer_started_at: new Date().toISOString() };
      if (task.status === "waiting") patch.status = "in_progress";
    } else if (args.action === "add") {
      // For work done before the timer was started. Kept to a sane range.
      const minutes = Math.round(Number(args.minutes));
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) throw new RpcError("Enter the minutes you worked, between 1 and 600.");
      if (["cancelled", "dismissed", "suggested"].includes(task.status)) throw new RpcError("Time can only be added to an open or delivered ticket.");
      patch = { logged_ms: Number(task.logged_ms) + minutes * 60 * 1000 };
    } else if (args.action === "set") {
      // The time as the VA corrects it. It replaces what was logged, a running timer included.
      const minutes = typeof args.minutes === "number" || (typeof args.minutes === "string" && args.minutes.trim()) ? Math.round(Number(args.minutes)) : NaN;
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 6000) throw new RpcError("Enter the minutes you worked, between 0 and 6000.");
      if (["cancelled", "dismissed", "suggested"].includes(task.status)) throw new RpcError("Time can only be changed on an open or delivered ticket.");
      patch = { logged_ms: minutes * 60 * 1000, timer_started_at: null };
    } else {
      patch = pauseTimerPatch(task);
    }
    if (Object.keys(patch).length === 0) return (await decorateTasks([task]))[0];
    const rows = wrote(await db().from("tasks").update(patch).eq("id", task.id).eq("status", task.status).select("*")) as Task[];
    if (rows.length === 0) throw new RpcError(JUST_CHANGED, 409);
    if (patch.timer_started_at) await audit(p, STARTED, "task", task.id, { at: patch.timer_started_at });
    await logTime(p, task, patch.logged_ms);
    if (args.action === "set") await audit(p, "task.time_set", "task", task.id, { before_ms: Number(task.logged_ms), before_timer_started_at: task.timer_started_at, after_ms: patch.logged_ms });
    return (await decorateTasks([rows[0]]))[0];
  },

  async sendTaskMessage(ctx, args): Promise<TaskMessage> {
    const p = me(ctx);
    const task = await loadTask(p, args.task_id);
    const onBehalf = isStaff(p) && args.as_agent === true;
    const id = triedId(args.id);
    const whose = { task_id: task.id, sender_id: onBehalf ? null : p.id };
    const said = (row: any): TaskMessage => ({ ...row, sender_name: onBehalf ? undefined : p.name });
    const first = await sentBefore("task_messages", id, whose);
    if (first) {
      await afterMessage(p, task, first as TaskMessage, args.ask === true, true);
      return said(first);
    }
    if (["cancelled", "dismissed", "suggested"].includes(task.status)) throw new RpcError(task.status === "suggested" ? "Send this request first, then you can message about it." : `This was ${task.status === "dismissed" ? "dismissed" : "cancelled"}, so messages are closed.`, 409);
    // Refused when it is too long, never cut: what stands at the end can be what matters.
    const body = longText(args.body, "Message", 20000);
    const staffUser = isStaff(p);
    const channel = onBehalf ? str(args.channel, "Channel", 10) : staffUser && typeof args.channel === "string" ? args.channel : "in_app";
    if (!["in_app", "text", "email", "call"].includes(channel)) throw new RpcError("Choose how they replied.");
    if (onBehalf && channel === "in_app") throw new RpcError("Choose how they replied.");
    const senderRole = !staffUser || onBehalf ? "agent" : "va";
    // On record before the reply is, so there is no moment in which the reply clears more than the VA had read.
    if (staffUser && args.seen !== undefined) wrote(await db().from("audit_log").insert({ actor_id: p.id, action: ANSWERED, object_type: "task", object_id: task.id, detail: { by: "reply", message: id, ...(await readTo(task.id, args)) } }).select("id"));
    const asks = senderRole === "va" && args.ask === true && OPEN_WORK.includes(task.status);
    // Which message the question is, for as long as it waits.
    if (asks) wrote(await db().from("audit_log").insert({ actor_id: p.id, action: ASKED, object_type: "task", object_id: task.id, detail: { message: id } }).select("id"));
    const res = await db().from("task_messages").insert({ id, ...whose, sender_role: senderRole, channel, body }).select("*").single();
    const twin = await wroteBefore(res, "task_messages", id, whose);
    const row = twin ?? wrote(res);
    await afterMessage(p, task, row as TaskMessage, asks, !!twin);
    return said(row);
  },

  async deliverTask(ctx, args): Promise<Task> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    const deliverables = () => db().from("files").select("status").eq("task_id", task.id).eq("kind", "deliverable");
    const files = CLOSED.includes(task.status) && task.status !== "delivered" ? [] : (q(await deliverables()) as { status: string }[]);
    // Closed by a try that broke off before its files were published: this one finishes it.
    const cut = task.status === "delivered" && files.some((f) => f.status === "draft");
    // Pressed again after a lost answer, or by a second VA: the screen closes the dialog on a 409 and shows the ticket as it is.
    if (CLOSED.includes(task.status) && !cut) throw new RpcError(alreadyClosed(p, task), 409);
    if (!cut && !OPEN_WORK.includes(task.status)) throw new RpcError("This ticket is not open, so it cannot be delivered.", 409);
    // Notes about several clients are done once each part is with its client.
    const several = task.requested_via === SEVERAL;
    // What is about no client can need only an answer. Once a VA wrote one, that is the work.
    const own = !several && !files.length && (q(await db().from("projects").select("is_own").eq("id", task.project_id).single()) as Pick<Project, "is_own">).is_own;
    const last = own ? lastWord(task.status, await withAsks(q(await db().from("task_messages").select("id,task_id,sender_role,body,created_at").eq("task_id", task.id).neq("sender_role", "system").order("created_at", { ascending: false }).limit(1000)) as Said[], unread)) : null;
    const answered = last === "answer";
    const without = several || answered;
    // What the User sent back for changes is not delivered a second time.
    if (!without && !files.some((f) => f.status === "draft")) throw new RpcError(files.length ? "Add the new version before you deliver this." : last === "asked" ? `${firstName((await nameMap([task.agent_id]))[task.agent_id]) ?? "The User"} has not answered your question yet.` : own ? "Write a message, or add a file or a link, before you finish this." : "Add a file or a link before you deliver this.");
    // Read before anything changes: a try that fails here leaves the ticket as it was, and once the files are out nothing stands before the notice.
    const upTo = await readTo(task.id, args);
    // Close the ticket first, on the state we read. Files are published only if that worked.
    const closed = wrote(
      await db().from("tasks").update({ status: "delivered", delivered_at: new Date().toISOString(), agent_feedback: null, ...pauseTimerPatch(task) }).eq("id", task.id).eq("status", task.status).select("*"),
    ) as Task[];
    if (closed.length === 0) throw new RpcError(JUST_CHANGED, 409);
    const row = closed[0];
    await logTime(p, task, row.logged_ms);
    const out = (list: { status: string }[] | null) => (list ?? []).filter((f) => f.status === "delivered").length;
    const published = await db().from("files").update({ status: "delivered" }).eq("task_id", task.id).eq("kind", "deliverable").eq("status", "draft").select("id");
    let sent = published.data?.length ?? 0;
    if (published.error || (sent === 0 && !without)) {
      const now = await deliverables();
      const drafts = !!now.data?.some((f) => f.status === "draft");
      // Nothing went out, so the ticket is open as before. When that cannot be known it stays, and the next press finishes it.
      const back = () => db().from("tasks").update({ status: task.status, delivered_at: null, agent_feedback: task.agent_feedback }).eq("id", task.id).eq("status", "delivered");
      if (published.error && (now.error || drafts)) {
        if (!cut && drafts) await back();
        wrote(published);
      }
      const more = out(now.data) - out(files);
      if (published.error) sent = more;
      // Another VA finished it in this moment, and that try says so in the thread and tells the User.
      else if (more > 0) return (await decorateTasks([row]))[0];
      if (sent <= 0 && !without) {
        if (cut) throw new RpcError(alreadyClosed(p, task), 409);
        // The last deliverable was removed while this was running. Put the ticket back.
        await back();
        throw new RpcError("The last file was removed. Add one and deliver again.", 409);
      }
    }
    await systemMessage(task.id, several ? partsPut(p.name.split(" ")[0]) : answered && sent === 0 ? finishedLine(p.name.split(" ")[0]) : `${p.name} delivered ${sent === 1 ? "the work" : `${sent} items`}.`);
    await audit(p, "task.deliver", "task", task.id, { files: sent, ...upTo });
    await notify({ agent_id: task.agent_id, kind: "delivered", by: p.id, task_id: task.id });
    return (await decorateTasks([row]))[0];
  },

  async setTaskFeedback(ctx, args): Promise<Task> {
    const p = me(ctx);
    const found = await loadTask(p, args.task_id);
    // Read before anything changes, so words that are too long leave the work as it was.
    const note = optLongText(args.note, "Your note", 20000);
    // Her first press opened the work again and broke off. This one goes on from there, as if it were still delivered.
    const came = p.role === "agent" && args.feedback === "revision_requested" && note ? await cameForChanges(found) : null;
    const half = found.status === "delivered" ? null : came;
    // Work that came once is sent back once: both presses write the words and the line under the same ids, so each stands once.
    const wordsId = came ? nextId(`${found.id}:${came}`) : undefined;
    const lineId = wordsId && nextId(wordsId);
    const task: Task = half ? { ...found, status: "delivered", delivered_at: half } : found;
    // Sent again after a lost answer: what she asked for stands as her last message already.
    if (p.role === "agent" && args.feedback === "revision_requested" && OPEN_WORK.includes(task.status) && note) {
      const [last] = q(await db().from("task_messages").select("body").eq("task_id", task.id).eq("sender_id", p.id).order("created_at", { ascending: false }).limit(1)) as { body: string }[];
      if (last?.body === note) return (await decorateTasks([task]))[0];
    }
    if (task.status !== "delivered") throw new RpcError(`This ${p.role === "agent" ? "request" : "ticket"} is not delivered yet.`);
    const feedback = str(args.feedback, "Feedback", 30);
    if (!["used_as_is", "edited", "not_used", "revision_requested"].includes(feedback)) throw new RpcError(DID_NOT_WORK);
    const patch: Record<string, unknown> = { agent_feedback: feedback };
    if (feedback === "revision_requested") {
      patch.status = "in_progress";
      patch.delivered_at = null;
      // That time was given for the work that came. For the changes nobody has given one yet. One still ahead stands when staff open it again: the work had not come.
      if (!isStaff(p) || isPast(task.eta)) patch.eta = null;
    }
    // Asked for in the words of a message that the VA still has as new: it is not written a second time.
    const last = p.role === "agent" && feedback === "revision_requested" && note ? (await newMessagesOn([task.id], unread)).get(task.id)?.at(-1) : undefined;
    let written = !!last && last.sender_id === p.id && last.body === note && !!task.delivered_at && Date.parse(last.created_at) > Date.parse(task.delivered_at);
    if (half) {
      // What the first press wrote stands, also when the VA has answered it since. Other words are no second try.
      const said = q(await db().from("task_messages").select("id,sender_id,body").eq("task_id", task.id).gt("created_at", half)) as { id: string; sender_id: string | null; body: string }[];
      written = said.some((m) => m.sender_id === p.id && m.body === note);
      if (!written && said.some((m) => m.id === wordsId || m.id === lineId)) throw new RpcError("This request is not delivered yet.");
    }
    const marked = feedback === "revision_requested" && !!(await changesOn([task], changedAfterForUser)).get(task.id)?.length;
    // The User's screen says this when she copies, saves or sends the work. It never takes the place of "Edited it", which somebody chose.
    const took = p.role === "agent" && feedback === "used_as_is";
    const write = db().from("tasks").update(patch).eq("id", task.id).eq("status", "delivered");
    const rows = half ? [found] : wrote(await (took ? write.or("agent_feedback.is.null,agent_feedback.neq.edited") : write).select("*")) as Task[];
    if (rows.length === 0 && took) return (await decorateTasks([await loadTask(p, task.id)]))[0];
    if (rows.length === 0) throw new RpcError(JUST_CHANGED, 409);
    const row = rows[0];
    // The VA reads it on Today. What a VA recorded for her is no news there.
    if (p.role === "agent" && feedback === "not_used" && task.agent_feedback !== feedback) await audit(p, FEEDBACK, "task", task.id, { feedback });
    if (feedback === "revision_requested") {
      // The words come first: whatever fails after them, the VA knows what to change.
      if (note && !written) {
        const words = { task_id: task.id, sender_id: p.role === "agent" ? p.id : null, sender_role: "agent", channel: p.role === "agent" ? "in_app" : "text", body: note };
        let said = await db().from("task_messages").insert({ id: wordsId, ...words }).select("id");
        // Another press was faster. The same words stand then, and other words of this one are still said.
        if (said.error?.code === "23505") {
          said = await db().from("task_messages").select("id").eq("id", wordsId as string).eq("body", note);
          if (!said.error && !said.data?.length) said = await db().from("task_messages").insert(words).select("id");
        }
        // Open again without the words, nobody would know what to change. It is put back, so the same words can be sent again.
        if (said.error && !half) await db().from("tasks").update({ status: "delivered", delivered_at: task.delivered_at, agent_feedback: task.agent_feedback, eta: task.eta }).eq("id", task.id).eq("status", "in_progress");
        wrote(said);
      }
      // While it was delivered its day may have moved. Now its first line can say so.
      await settleTickets(await heldBy([row]), { since: task.delivered_at });
      await systemMessage(task.id, `${p.name.split(" ")[0]} ${p.role === "agent" ? "asked for changes" : "reopened this request"}.`, lineId);
      // The last step for the User: without it the next press goes on.
      await audit(p, SENT_BACK, "task", task.id, { changed: marked });
      if (isStaff(p)) await audit(p, REOPENED, "task", task.id);
      if (isStaff(p)) await notify({ agent_id: task.agent_id, kind: "reopened", by: p.id, task_id: task.id });
    }
    return (await decorateTasks([feedback === "revision_requested" ? await loadTask(p, row.id) : row]))[0];
  },

  /** Every ticket that is not finished, and the ones finished last. One more than the list shows tells it that there are older ones. */
  async vaTasks(ctx, args): Promise<Task[]> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const finished = (status: string, by: string) => db().from("tasks").select("*").eq("agent_id", agentId).eq("status", status).order(by, { ascending: false, nullsFirst: false }).limit(FINISHED_SHOWN + 1);
    const [going, delivered, cancelled] = await Promise.all([
      db().from("tasks").select("*").eq("agent_id", agentId).in("status", ["suggested", ...OPEN_WORK]).order("created_at", { ascending: false }),
      finished("delivered", "delivered_at"),
      finished("cancelled", "created_at"),
    ]);
    const done = [...(q(delivered) as Task[]), ...(q(cancelled) as Task[])].sort(byFinished).slice(0, FINISHED_SHOWN + 1);
    return withNewMessages(await withMarks(p, await decorateTasks(joinTickets(q(going) as Task[], done))));
  },

  async vaCounts(ctx, args) {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const ev = await db().from("events").select("id", { count: "exact", head: true }).eq("agent_id", agentId).in("status", ["ready", "in_review"]);
    const tk = await db().from("tasks").select("id", { count: "exact", head: true }).eq("agent_id", agentId).in("status", OPEN_WORK);
    const checkin = await buildCheckin(p, agentId).catch(() => null);
    return { queue: ev.count ?? 0, tasks: tk.count ?? 0, checkin: checkin && !checkin.doneToday ? checkin.items.filter(askable).length : 0, mail: await pendingSenderCount(agentId) };
  },

  /* ---------- Daily check-in ---------- */

  /** Which outbound channels are set up on this deployment. */
  async reachStatus(ctx) {
    staff(ctx);
    return channels();
  },

  async adminSetContact(ctx, args): Promise<ContactPrefs> {
    const p = admin(ctx);
    const agentId = uid(args.user_id, "Account");
    const target = q(await db().from("profiles").select("role").eq("id", agentId).maybeSingle()) as { role: string } | null;
    if (target?.role !== "agent" && target?.role !== "va") throw new RpcError("Only a User or a VA has contact settings.");
    // What is not sent stays as it is now.
    const had = q(await db().from("contact_prefs").select("phone,notify,brief").eq("agent_id", agentId).maybeSingle()) as Pick<ContactPrefs, "phone" | "notify" | "brief"> | null;
    // A VA has a number and never gets a notice.
    const options: string[] = target.role === "agent" ? ["off", "email", "sms", "both"] : [];
    const way = (sent: unknown, now = "off") => (typeof sent === "string" && options.includes(sent) ? sent : sent === undefined && options.includes(now) ? now : "off");
    const notify = way(args.notify, had?.notify);
    const brief = way(args.brief, had?.brief);
    const phone = "phone" in args ? mobileNumber(args.phone) : (had?.phone ?? null);
    if (!phone && [notify, brief].some((v) => v === "sms" || v === "both")) throw new RpcError("Add a mobile number before turning on texts.");
    const res = await db().from("contact_prefs").upsert({ agent_id: agentId, phone, notify, brief, updated_at: new Date().toISOString() }).select("phone,notify,brief").single();
    if (res.error) {
      logDetail("contact settings", res.error);
      throw new RpcError(NOT_SET_UP, 503);
    }
    await audit(p, "contact.update", "profile", agentId, { notify, brief, has_phone: !!phone });
    return res.data as ContactPrefs;
  },

  /** Sends the VA's check-in message for them and logs the check-in. The VA has read and edited the text. asked as in logCheckin. */
  async sendCheckin(ctx, args): Promise<CheckinResult & { delivery: { sent: string[]; failed: string[] } }> {
    const p = staff(ctx);
    const agentId = uid(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const channel = ["email", "sms", "both"].includes(args.channel) ? (args.channel as ReachChannel) : null;
    if (!channel) throw new RpcError("Choose email, text or both.");
    const id = triedId(args.id);
    // It went out already and only the answer was lost, so nobody gets it twice.
    if (await checkinSent(p, agentId, id)) return { ...(await buildCheckin(p, agentId)), delivery: { sent: channel === "both" ? ["email", "sms"] : [channel], failed: [] } };
    const body = checkinText(longText(args.message, "Message", 1400), `${SITE()}/agent`);
    const delivery = await reachUser(agentId, "checkin", channel, `Check-in from ${p.name.split(" ")[0]} at Notique`, body, p);
    if (delivery.sent.length === 0) throw new RpcError("The message was not sent. Copy it and send it yourself.", 502);
    const current = await buildCheckin(p, agentId);
    await db().from("audit_log").insert({ actor_id: p.id, action: "checkin.sent", object_type: "agent", object_id: agentId, detail: { channel: delivery.sent.includes("sms") ? "text" : "email", count: current.items.length, note: "Sent from Notique", asked: await askedOf(args, current.items, agentId), try: id } });
    await toldInCheckin(p, current.items, args, !delivery.sent.includes("sms"));
    return { ...(await buildCheckin(p, agentId)), delivery };
  },

  /** Writes the first draft again, optionally with a short instruction from the VA. */
  /** Keeps the VA's edits to the AI first draft, so a reload or a switch to another ticket loses nothing. seen_change: the page said that the request changed, so these words are written with the change. */
  async saveDraftText(ctx, args): Promise<DraftSaved> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    if (typeof args.body !== "string") throw new RpcError(NOT_SAVED);
    // Also when the last attempt to write it failed: what the VA types then is still theirs to keep.
    const rows = wrote(await db().from("task_drafts").update({ body: args.body.slice(0, 20000), edited_at: new Date().toISOString(), edited_by: p.id }).eq("task_id", task.id).in("status", ["ready", "failed"]).or(notChangedSince(p.id, args.base)).select("*")) as TaskDraft[];
    if (rows.length && args.seen_change === true) {
      const read_at = new Date().toISOString();
      const [basis, changed] = await Promise.all([basisOf(task), changesOn([task])]);
      const changes = changed.get(task.id) ?? [];
      if (await changedSinceDraft(task, basis, args.body)) await audit(p, DRAFTED, "task", task.id, { ...basis, changes: changes.map((c) => c.statement), read_at });
    }
    if (rows.length) return { ok: true, version: draftVersion(rows[0]), saved_file: await savedFile(rows[0]) };
    // Somebody else changed it since it was loaded. The VA chooses, with the other text at hand.
    const now = await loadDraft(task.id, p.id);
    if (now?.changed_by && now.status !== "working") return { ok: false, changed: { by: now.changed_by, body: now.body ?? "", version: draftVersion(now) } };
    throw new RpcError("The draft is being written again, so this was not saved.", 409);
  },

  async redraftTask(ctx, args): Promise<TaskDraft | null> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    if (!OPEN_WORK.includes(task.status)) throw new RpcError("This ticket is closed.");
    if (task.requested_via === SEVERAL) throw new RpcError("Notes about several clients need no draft.");
    const existing = await loadDraft(task.id, p.id);
    if (existing === undefined) throw new RpcError(NOT_SET_UP, 503);
    if (!(await writeDraft(task, optStr(args.instructions, 400), { by: p.id, over: existing !== null, base: args.base }))) {
      const by = (await loadDraft(task.id, p.id))?.changed_by;
      throw new RpcError(by ? `${by} changed this draft.` : JUST_CHANGED, 409);
    }
    return (await loadDraft(task.id, p.id)) ?? null;
  },

  /**
   * Saves the VA's edited text as a draft deliverable on the ticket. Nothing reaches the user until the ticket is delivered.
   * Saved again, it takes the place of the file made from this draft that is not sent yet, under the same id.
   */
  async saveTextDeliverable(ctx, args): Promise<FileRow> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    if (!OPEN_WORK.includes(task.status)) throw new RpcError("This ticket is closed.", 409);
    const text = longText(args.text, "Text", 20000);
    const name = (optStr(args.name, 120) ?? task.title).replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 100) || "Deliverable";
    const path = `${task.agent_id}/${task.project_id}/${randomUUID()}-text-${printOf(text)}-deliverable.txt`;
    const up = await db().storage.from(BUCKET).upload(path, Buffer.from(text, "utf8"), { contentType: "text/plain; charset=utf-8" });
    if (up.error) {
      logDetail("draft not saved", up.error);
      throw new RpcError("The draft was not saved. Try again.", 500);
    }
    const file = { name: `${name}.txt`, path, size: Buffer.byteLength(text, "utf8"), mime: "text/plain", uploaded_by: p.id, uploaded_role: "va" };
    const [newest, ...older] = await draftFiles(task.id);
    let row: any = null;
    try {
      // Only while it is not sent. A ticket delivered in this moment keeps the file the User got.
      if (newest) row = (wrote(await db().from("files").update({ ...file, created_at: new Date().toISOString() }).eq("id", newest.id).eq("status", "draft").select("*")) as any[])[0] ?? null;
      const replaced = !!row;
      if (newest && !replaced && !OPEN_WORK.includes((await loadTask(p, task.id)).status)) throw new RpcError("This ticket is closed.", 409);
      row ??= wrote(await db().from("files").insert({ project_id: task.project_id, task_id: task.id, kind: "deliverable", status: "draft", ...file }).select("*").single());
      if (replaced) {
        // Two saves at the same moment can leave a second copy. The next save takes it away.
        const copies = older.length ? (((await db().from("files").delete().in("id", older.map((f) => f.id)).eq("status", "draft").select("path")).data ?? []) as { path: string }[]) : [];
        await db().storage.from(BUCKET).remove([newest.path, ...copies.map((f) => f.path)]);
      }
    } catch (err) {
      if (!row) await db().storage.from(BUCKET).remove([path]);
      throw err;
    }
    return (await decorateFiles([row]))[0];
  },

  async vaCheckin(ctx, args): Promise<CheckinResult> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    return buildCheckin(p, agentId);
  },

  /**
   * Records that the VA checked in with the user today, by which channel, and what they asked about: asked is a list of item
   * ids. message: the words that went out. lines: by id, how the page had put each item to the user.
   */
  async logCheckin(ctx, args): Promise<CheckinResult> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const channel = ["text", "email", "call"].includes(args.channel) ? args.channel : "text";
    const id = triedId(args.id);
    const current = await buildCheckin(p, agentId);
    if (await checkinSent(p, agentId, id)) return current;
    const logged = await db().from("audit_log").insert({ actor_id: p.id, action: "checkin.sent", object_type: "agent", object_id: agentId, detail: { channel, count: current.items.length, asked: await askedOf(args, current.items, agentId), try: id } });
    if (logged.error) throw new RpcError(NOT_SAVED, 500);
    if (channel !== "call") await toldInCheckin(p, current.items, args, channel === "email");
    return buildCheckin(p, agentId);
  },

  /* ---------- Watches ---------- */

  async createWatch(ctx, args): Promise<Watch> {
    const p = staff(ctx);
    const project = await loadClient(p, args.project_id);
    const twinWatch = await recentTwin<Watch>("watches", { project_id: project.id, condition: str(args.condition, "What to watch for", 300), created_by: p.id, status: "active" });
    if (twinWatch) return twinWatch;
    if (project.archived_at) throw new RpcError(PAST_CLIENT, 409);
    const res = await db()
      .from("watches")
      .insert({ project_id: project.id, agent_id: project.agent_id, condition: str(args.condition, "What to watch for", 300), note: optStr(args.note, 500), created_by: p.id })
      .select("*")
      .single();
    if (res.error) throw watchesMissing(res.error);
    await audit(p, "watch.create", "watch", (res.data as Watch).id);
    return res.data as Watch;
  },

  async updateWatch(ctx, args): Promise<Watch> {
    const p = staff(ctx);
    const watch = await loadWatch(p, args.watch_id);
    const patch: Record<string, unknown> = {};
    if (typeof args.condition === "string") patch.condition = str(args.condition, "What to watch for", 300);
    if ("note" in args) patch.note = optStr(args.note, 500);
    // Undo of Remove on a watch that had happened. Its ticket and what was found are still on it.
    if (args.status === "met" && watch.status === "closed" && watch.met_at) patch.status = "met";
    if (["active", "paused", "closed"].includes(args.status)) {
      if (args.status === "active" && (await loadProject(p, watch.project_id)).archived_at) throw new RpcError(PAST_CLIENT, 409);
      patch.status = args.status;
      // Watching again starts fresh, so the next hit opens a new ticket.
      if (args.status === "active" && watch.status === "met") Object.assign(patch, { met_at: null, task_id: null });
    }
    if (Object.keys(patch).length === 0) return watch;
    return wrote(await db().from("watches").update(patch).eq("id", watch.id).select("*").single()) as Watch;
  },

  /** Runs the check now instead of waiting for the daily run. */
  async checkWatch(ctx, args): Promise<Watch> {
    const p = staff(ctx);
    const watch = await loadWatch(p, args.watch_id);
    if (watch.status !== "active") throw new RpcError("Resume this watch before you check it.");
    return plainWatch(await runWatch(watch, p));
  },

  async vaQc(ctx, args): Promise<QcResult> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const { timezone } = q(await db().from("profiles").select("timezone").eq("id", agentId).single()) as { timezone: string };
    const since = args.range === "all" ? "1970-01-01T00:00:00Z" : startOfWeekIn(new Date(), timezone).toISOString();
    const events = await everyRow((from, to) => db().from("events").select("id,review_ms").eq("agent_id", agentId).eq("status", "submitted").gte("submitted_at", since).order("id").range(from, to));
    const ids = events.map((e) => e.id);
    const facts = ((await fetchNotes(ids, "id,event_id,verdict,origin,verified_at")) as Pick<Fact, "id" | "event_id" | "verdict" | "origin" | "verified_at">[]).filter((f) => f.origin === "ai");
    const tasks = await everyRow((from, to) => db().from("tasks").select("id,origin_fact_id,logged_ms,delivered_at,agent_feedback").eq("agent_id", agentId).eq("status", "delivered").gte("delivered_at", since).order("id").range(from, to));
    // The time counts every minute logged since then, also on work that is not finished or open again.
    const [openEvents, timed, back] = await Promise.all([
      everyRow((from, to) => db().from("events").select("id,review_ms,created_at").eq("agent_id", agentId).neq("status", "submitted").gt("review_ms", 0).order("id").range(from, to)),
      everyRow((from, to) => db().from("tasks").select("id,logged_ms,created_at,assigned_at,status,delivered_at").eq("agent_id", agentId).gt("logged_ms", 0).order("id").range(from, to)),
      sentBack(agentId, since, unread),
    ]);
    const verdicts = { pending: 0, approved: 0, edited: 0, declined: 0, insufficient: 0 } as Record<Verdict, number>;
    const asked = await askedAbout(facts);
    for (const f of facts) verdicts[asked.has(f.id) ? "insufficient" : f.verdict] += 1;
    const feedback = { used_as_is: 0, edited: 0, not_used: 0, revision_requested: back, none: 0 } as QcResult["feedback"];
    for (const t of tasks) feedback[(t.agent_feedback ?? "none") as keyof QcResult["feedback"]] += 1;
    const reviewMs = events.reduce((sum, e) => sum + Number(e.review_ms), 0);
    const taskMs = tasks.reduce((sum, t) => sum + Number(t.logged_ms), 0);
    const workedMs =
      reviewMs +
      workedSince(openEvents.map((e) => ({ id: e.id, ms: Number(e.review_ms), began: e.created_at, done: null })), await logOf(["event.submit"], openEvents.map((e) => e.id)), since, "event.submit") +
      workedSince(timed.map((t) => ({ id: t.id, ms: Number(t.logged_ms), began: t.assigned_at ?? t.created_at, done: t.status === "delivered" ? t.delivered_at : null })), await logOf([LOGGED, "task.deliver"], timed.map((t) => t.id)), since, "task.deliver");
    // Work nobody logged time on says nothing about how long it took.
    const average = (total: number, times: number[]) => (total ? Math.round((total / times.filter((ms) => ms > 0).length / 60000) * 10) / 10 : null);
    // Only a day the work was needed or promised by counts. The day of a showing is none. The first delivery is the one that met it or not.
    const days = await ticketDays(tasks);
    const [kinds, deliveries] = await Promise.all([dayKinds(tasks, days, unread), logOf(["task.deliver"], tasks.filter((t) => days.get(t.id)?.day).map((t) => t.id))]);
    // Work that is open and was never delivered has missed its day once the day has passed. It counts in the week in which it did.
    const open = await everyRow((from, to) => db().from("tasks").select("id,origin_fact_id").eq("agent_id", agentId).in("status", OPEN_WORK).order("id").range(from, to));
    const openDays = await ticketDays(open);
    const [openKinds, sent] = await Promise.all([dayKinds(open, openDays, unread), logOf(["task.deliver"], open.filter((t) => openDays.get(t.id)?.day).map((t) => t.id))]);
    const now = new Date().toISOString();
    const missed = open.map((t) => ({ id: t.id, promised: openDays.get(t.id)?.day, ...openKinds.get(t.id) })).filter((t) => t.promised && t.day_kind !== "for" && !sent.some((r) => r.object_id === t.id) && missesDay(t, now, timezone) && !missesDay(t, since, timezone)).length;
    const wanted = tasks.map((t) => ({ promised: days.get(t.id)?.day, ...kinds.get(t.id), at: deliveries.find((r) => r.object_id === t.id)?.at ?? t.delivered_at })).filter((t) => t.promised && t.day_kind !== "for");
    return {
      eventsVerified: events.length,
      avgReviewMinutes: average(reviewMs, events.map((e) => Number(e.review_ms))),
      verdicts,
      tasksDelivered: tasks.length,
      avgTaskMinutes: average(taskMs, tasks.map((t) => Number(t.logged_ms))),
      byDayRate: wanted.length + missed ? Math.round((wanted.filter((t) => !missesDay(t, t.at, timezone)).length / (wanted.length + missed)) * 100) : null,
      feedback,
      totalMinutes: workedMs ? Math.round(workedMs / 60000) : null,
    };
  },

  /** What stands behind "Edited" and "Declined" in vaQc: the same notes, as they came and as they are. from: how many the screen has. */
  async vaCorrected(ctx, args): Promise<CorrectedNotes> {
    const p = staff(ctx);
    const agentId = str(args.agent_id, "User");
    await assertAgentAccess(p, agentId);
    const verdict = args.verdict === "declined" ? "declined" : "edited";
    const { timezone } = q(await db().from("profiles").select("timezone").eq("id", agentId).single()) as { timezone: string };
    const since = args.range === "all" ? "1970-01-01T00:00:00Z" : startOfWeekIn(new Date(), timezone).toISOString();
    const events = (await everyRow((from, to) => db().from("events").select("id,title,occurred_at,project_id").eq("agent_id", agentId).eq("status", "submitted").gte("submitted_at", since).order("id").range(from, to))) as Pick<EventRow, "id" | "title" | "occurred_at" | "project_id">[];
    const checked = ((await fetchNotes(events.map((e) => e.id), "id,event_id,origin,verdict,statement,ai_statement,verified_at")) as Pick<Fact, "id" | "event_id" | "origin" | "verdict" | "statement" | "ai_statement" | "verified_at">[]).filter((f) => f.origin === "ai" && f.verdict === verdict);
    // One the User was asked about counts there and not here.
    const asked = await askedAbout(checked);
    const all = checked
      .filter((f) => !asked.has(f.id))
      .sort((a, b) => (b.verified_at ?? "").localeCompare(a.verified_at ?? ""));
    const worded = all.filter((f) => verdict === "declined" || (f.ai_statement ?? f.statement).trim() !== f.statement.trim());
    const from = Math.max(0, Math.floor(Number(args.from)) || 0);
    const page = worded.slice(from, from + 20);
    const shown = events.filter((e) => page.some((f) => f.event_id === e.id));
    const clients = shown.length ? (q(await db().from("projects").select("id,client_name").in("id", Array.from(new Set(shown.map((e) => e.project_id))))) as { id: string; client_name: string }[]) : [];
    return {
      notes: page.map((f) => {
        const event = shown.find((e) => e.id === f.event_id)!;
        return { id: f.id, event_id: f.event_id, was: f.ai_statement ?? f.statement, now: f.statement, client: clients.find((c) => c.id === event.project_id)?.client_name ?? "", title: event.title, occurred_at: event.occurred_at };
      }),
      more: worded.length - from - page.length,
      same_words: all.length - worded.length,
    };
  },

  /* ---------- share links ---------- */

  async createShareLink(ctx, args) {
    const p = staff(ctx);
    const project = await loadClient(p, args.project_id);
    if (project.archived_at) throw new RpcError(PAST_CLIENT, 409);
    wrote(await db().from("share_links").update({ revoked_at: new Date().toISOString() }).eq("project_id", project.id).is("revoked_at", null).select("id"));
    const token = randomBytes(24).toString("hex");
    const row = wrote(
      await db()
        .from("share_links")
        .insert({ project_id: project.id, token, created_by: p.id, expires_at: new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString() })
        .select("id,token,expires_at,revoked_at")
        .single(),
    );
    await audit(p, "share.create", "project", project.id);
    return row;
  },

  async revokeShareLink(ctx, args) {
    const p = staff(ctx);
    const project = await loadProject(p, args.project_id);
    wrote(await db().from("share_links").update({ revoked_at: new Date().toISOString() }).eq("project_id", project.id).is("revoked_at", null).select("id"));
    await audit(p, "share.revoke", "project", project.id);
    return { ok: true };
  },

  async shareView(_ctx, args): Promise<ShareView> {
    const token = str(args.token, "Link", 100);
    const link = q(await db().from("share_links").select("*").eq("token", token).maybeSingle()) as any;
    if (!link || link.revoked_at || new Date(link.expires_at).getTime() < Date.now()) {
      throw new RpcError(LINK_OVER, 404);
    }
    const project = q(await db().from("projects").select("*").eq("id", link.project_id).single()) as Project;
    if (await closedAccount(project.agent_id)) throw new RpcError(LINK_OVER, 404);
    const detail = await buildProject(project, true);
    // What she put in other words has lost its label, and an old value that is right again is no change: as on her own page.
    const [facts, struck] = await Promise.all([withCorrectedFrom(detail.facts), struckForAll(project.id, detail.facts, detail.tasks, () => ({ agent_id: project.agent_id, tz: detail.agent.timezone }))]);
    // Public page: send only the fields it renders.
    return {
      project: { client_name: project.client_name, deal_type: project.deal_type, area: project.area, budget: project.budget } as Project,
      agentName: detail.agent.name,
      vaName: detail.va?.name ? detail.va.name.split(" ")[0] : null,
      // What the User asked the assistant for is no promise, and nothing for a reader outside.
      facts: facts.filter((f) => !(f.section === "next_steps" && f.tag === "Request")).map(
        (f) =>
          ({
            id: f.id,
            event_id: f.event_id,
            section: f.section,
            // Which home a note is about, and whether a criterion is a must have or a deal breaker. Without them the page cannot be read.
            tag: f.section === "needs" && f.confirmed_by_user && f.corrected_from && f.corrected_from !== f.statement ? null : f.tag,
            subject: f.subject,
            // A note that names an older amount or day says the one that stands now, as in Copy deal status.
            statement: struck.has(f.id) ? asNow(struck.get(f.id)!) : f.statement,
            verdict: f.verdict,
            change_type: f.change_type,
            changed_from: saysAgain(f) ? null : f.changed_from,
            // The day of an appointment that moved is in its sentence. The older one is not said below it.
            follow_up_date: keptDayIsOver(f.follow_up_date, struck.get(f.id), userDay(new Date(f.event_occurred_at ?? f.created_at), detail.agent.timezone)) ? null : f.follow_up_date,
            day_kind: f.day_kind,
            day_time: f.day_time,
            follow_up_condition: f.follow_up_condition,
            // The public page shows the verified statement and where it came from, never the raw transcript wording.
            evidence: [] as Fact["evidence"],
            event_title: f.event_title,
            event_occurred_at: f.event_occurred_at,
            verified_by_name: f.verified_by_name ? f.verified_by_name.split(" ")[0] : null,
          }) as Fact,
      ),
      events: detail.events.map((e) => ({ id: e.id, title: e.title, source: e.source, occurred_at: e.occurred_at }) as EventRow),
      lastVerified: detail.lastVerified ? { at: detail.lastVerified.at, by: detail.lastVerified.by.split(" ")[0] } : null,
      timezone: detail.agent.timezone,
      expires_at: link.expires_at,
    };
  },

  /** For the VA's ticket: the open questions of its client, of conversations nobody has checked yet too. Reading only. */
  async clientQuestions(ctx, args): Promise<ClientQuestions> {
    const p = staff(ctx);
    const task = await loadTask(p, args.task_id);
    const project = await loadProject(p, task.project_id);
    const { facts, needsInput, userAnswered, events } = await buildProject(project, false, true);
    const unchecked = events.filter((e) => e.status === "ready" || e.status === "in_review");
    // Marked to ask the User in a conversation that is not submitted yet. It is still open.
    const left = await everyOf<Fact>(unchecked.map((e) => e.id), (part) => db().from("facts").select("*").in("event_id", part).eq("section", "questions").eq("verdict", "insufficient").is("resolved_at", null).order("id"), unread);
    const named = left.map((f) => {
      const event = unchecked.find((e) => e.id === f.event_id);
      return { ...f, unverified: true, event_title: event?.title, event_occurred_at: event?.occurred_at };
    });
    return { questions: openQuestions([...facts, ...needsInput, ...named, ...(userAnswered ?? [])], task.created_at) };
  },

  /* ---------- client contacts and email ---------- */

  ...contactHandlers(kit),
  ...mailHandlers(kit),
  ...worklistHandlers(kit, changeTimes, replacedNotes, struckRows, promisesNow),
  ...passwordHandlers(kit),
  ...siteHandlers(kit, mobileNumber),
  ...userNoteHandlers(kit),
  ...leavingHandlers(kit, { buildProject, withDays, withCorrectedFrom, decorateTasks, fetchLines, nameMap, herAssistant, tellAssistant, pauseTimerPatch, logTime }),
};
