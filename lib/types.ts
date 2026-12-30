import type { AmountPart, CorrectedAway } from "./client/amounts";

export type Role = "admin" | "va" | "agent";

export interface Profile {
  id: string;
  email: string;
  name: string;
  role: Role;
  company: string | null;
  timezone: string;
  onboarded_at: string | null;
  created_at: string;
  /** For a VA: the address Users may write to. */
  write_to?: string | null;
  /** When an admin closed the account. Empty while it is open. */
  closed_at?: string | null;
}

/** The person at Notique anybody can ask, as the admin named them. Shown on the sign in page, so it is public. */
export interface NotiqueContact {
  name: string;
  phone: string | null;
  email: string | null;
}

export interface Project {
  id: string;
  agent_id: string;
  client_name: string;
  /** "other" means nobody has said yet. "neither" is the answer Other. */
  deal_type: "buyer" | "seller" | "both" | "neither" | "other";
  area: string | null;
  budget: string | null;
  created_at: string;
  archived_at: string | null;
  /** The User's card for requests about no client. No list shows it as a client, see lib/ownCard.ts. */
  is_own?: boolean;
}

export type ContactKind = "email" | "phone";

/** An email address or phone number on a client card. Couples share a card, so each can name one person. */
export interface ClientContact {
  id: string;
  project_id: string;
  kind: ContactKind;
  /** Email in lower case, phone as +13105550123. */
  value: string;
  /** Whose it is, when the card holds more than one person. */
  person: string | null;
  created_at: string;
}

export type EventStatus =
  | "processing"
  | "extracting"
  | "ready"
  | "in_review"
  | "submitted"
  | "escalated"
  | "failed";

export type EventSource =
  | "recording"
  | "transcript_upload"
  | "text_upload"
  | "crm"
  | "voice_memo"
  | "note"
  | "email";

export interface EventChecks {
  consent?: boolean;
  pii?: boolean;
  fair_housing?: boolean;
  type_match?: boolean;
  /** Who ticked each check. Stored as ids. getEvent answers with first names. */
  by?: Partial<Record<CheckKey, string>>;
}

export type CheckKey = "consent" | "pii" | "fair_housing" | "type_match";

export interface EventRow {
  id: string;
  project_id: string;
  agent_id: string;
  title: string;
  event_type: string;
  source: EventSource;
  occurred_at: string;
  duration_sec: number | null;
  status: EventStatus;
  status_changed_at: string;
  error: string | null;
  /** To staff, on one that could not be prepared: a second try can never help. */
  no_retry?: boolean;
  due_at: string | null;
  audio_path: string | null;
  source_name: string | null;
  summary: string | null;
  checks: EventChecks;
  speaker_map: Record<string, string>;
  /** Earlier open items this conversation settles; resolved on submit. */
  settles?: string[];
  review_ms: number;
  escalation_note: string | null;
  submitted_at: string | null;
  created_at: string;
  /** On her own page: the User added it herself. */
  by_user?: boolean;
  /** On her own page, once it is submitted: who verified it. Null when that person is not known any more. */
  verified_by?: string | null;
}

export interface TranscriptLine {
  id: string;
  event_id: string;
  idx: number;
  start_ms: number | null;
  speaker: string;
  text: string;
}

export type Section =
  | "motivation"
  | "needs"
  | "budget"
  | "people"
  | "properties"
  | "decisions"
  | "timeline"
  | "risks"
  | "questions"
  | "next_steps";

/** Every section, in profile order. The keys needs and next_steps are older than their labels. */
export const SECTIONS: { key: Section; label: string }[] = [
  { key: "motivation", label: "Motivation" },
  { key: "needs", label: "Criteria" },
  { key: "budget", label: "Budget and financing" },
  { key: "people", label: "People and roles" },
  { key: "properties", label: "Properties and reactions" },
  { key: "decisions", label: "Decisions" },
  { key: "timeline", label: "Timeline" },
  { key: "risks", label: "Risks" },
  { key: "questions", label: "Open questions" },
  { key: "next_steps", label: "Promises" },
];
export const SECTION_KEYS: Section[] = SECTIONS.map((s) => s.key);

/** How the profile is shown: risks and open questions share one card. */
export const PROFILE_GROUPS: { key: string; label: string; sections: Section[] }[] = [
  { key: "motivation", label: "Motivation", sections: ["motivation"] },
  { key: "needs", label: "Criteria", sections: ["needs"] },
  { key: "budget", label: "Budget and financing", sections: ["budget"] },
  { key: "people", label: "People and roles", sections: ["people"] },
  { key: "properties", label: "Properties and reactions", sections: ["properties"] },
  { key: "decisions", label: "Decisions", sections: ["decisions"] },
  { key: "timeline", label: "Timeline", sections: ["timeline"] },
  { key: "risks", label: "Risks and open questions", sections: ["risks", "questions"] },
  { key: "next_steps", label: "Promises", sections: ["next_steps"] },
];

/** The short labels an item can carry inside its section. Commitments are tagged by who owes them. Request: work the user asked the assistant for. */
export const SECTION_TAGS: Partial<Record<Section, string[]>> = {
  needs: ["Must have", "Nice to have", "Deal breaker"],
  budget: ["Budget", "Financing"],
  people: ["Decision maker", "Pays", "Can veto", "Influences", "Lender", "Attorney", "Other agent", "Other"],
  properties: ["Liked", "Disliked", "Concern", "Ruled out", "Detail"],
  timeline: ["Target", "Deadline"],
  next_steps: ["User", "Request", "Client", "Other"],
};

/** Sections where an item can carry work for the assistant. */
export const TASK_SECTIONS: Section[] = ["next_steps", "questions", "risks"];
/** Sections whose items stay open until someone closes them. */
export const OPEN_SECTIONS: Section[] = ["next_steps", "questions", "risks"];

export type Verdict = "pending" | "approved" | "edited" | "declined" | "insufficient";

export interface Evidence {
  line_id: string;
  idx: number;
  start_ms: number | null;
  speaker: string;
  quote: string;
}

export interface SuggestedTask {
  title: string;
  description: string;
  category: string;
  est_minutes: number | null;
}

/**
 * What a day is: "by" the day it is due, "before" a day it has to be done before, "for" the day of the thing being
 * arranged, such as a showing or a shoot. A day set by hand is always "by".
 */
export type DayWord = "by" | "before" | "for";

export interface Fact {
  id: string;
  event_id: string;
  project_id: string;
  section: Section;
  statement: string;
  ai_statement: string | null;
  confidence: number | null;
  verdict: Verdict;
  change_type: "new" | "changed";
  changed_from: string | null;
  supersedes_id: string | null;
  follow_up_date: string | null;
  /** getProject, getEvent, setVerdict and the shared page: the kind of follow_up_date. Null without a day. */
  day_kind?: DayWord | null;
  /** For "for" only: the time as the sentence writes it, "10 AM", when one stands directly behind the date. */
  day_time?: string | null;
  follow_up_condition: string | null;
  evidence: Evidence[];
  suggested_task: SuggestedTask | null;
  /** A short label inside the section, see SECTION_TAGS. */
  tag?: string | null;
  /** Who or what the item is about: a person, a property, or who made a commitment. */
  subject?: string | null;
  /** User view only: the AI wrote this and the assistant has not checked it yet. */
  unverified?: boolean;
  /** User view only: the AI itself was not confident about this note. */
  unsure?: boolean;
  origin: "ai" | "va";
  resolved_at: string | null;
  /** Who decided it. The user's own id when they corrected or confirmed it. */
  verified_by?: string | null;
  verified_at: string | null;
  position: number;
  created_at: string;
  /** Joined in project views. */
  event_title?: string;
  event_occurred_at?: string;
  verified_by_name?: string | null;
  /** The user corrected or confirmed this note themselves. */
  confirmed_by_user?: boolean;
  /** The User said that the note is not true: the words it had then. For the VA who checks it. */
  not_true?: string;
  /** What the note said before the user corrected it. Only while the user's own wording stands, and only for that user and their VA. */
  corrected_from?: string;
  /** The day it had then, YYYY-MM-DD or null. */
  corrected_from_day?: string | null;
  /** When the User corrected it. */
  corrected_at?: string;
  /** getEvent and setVerdict only: the day the note came with, where the User or a VA has given it another one since. Null when it has that day. */
  day_was?: string | null;
  /** The assistant rewrote the conversation's summary after this correction, so the summary is not older than it. */
  summary_newer?: boolean;
  /** What the assistant asks the User on this note, in one line. Only until it is answered. */
  question?: string | null;
  /** On her own page, a note that asks her: who asks. Null when that person is not known any more. */
  asked_by?: string | null;
  /** Who asked does not serve this User any more, so the row names nobody. */
  asker_left?: true;
  /** What the User answered in their own words, and the question that was put with the note then. */
  answer?: { text: string; question: string | null; at: string; /** She said that a verified note is not right: with what is right as text, or only that it is not true. */ not_right?: "words" | "no"; /** The day she gave with it, or null for none. */ day?: string | null; /** For the User: the VA is done with it. */ settled?: true; /** For the VA: it is certainly a yes to the note as it stands. */ leaves?: true } | null;
  /** The VA's client page: its day was put on it after the submit, so it can be changed there. */
  late_day?: boolean;
  /** Client page, open promises only: the statement in parts where an amount or a day in it has a new one. */
  statement_parts?: AmountPart[];
  /** Client page, promises and requests only: when its ticket was delivered. Null while it is not. */
  work_delivered_at?: string | null;
}

export type TaskStatus =
  | "suggested"
  | "received"
  | "in_progress"
  | "waiting"
  | "delivered"
  | "cancelled"
  | "dismissed";

export type AgentFeedback = "used_as_is" | "edited" | "not_used" | "revision_requested";

export const TASK_CATEGORIES = [
  "Research",
  "Listing shortlist",
  "Comparison table",
  "Follow-up draft",
  "Meeting brief",
  "Document prep",
  "Other",
] as const;

/** On a ticket in the lists of the VA: nobody has opened it yet, or a later conversation changed it since. */
export type TicketMark = "New" | "Changed";

export interface Task {
  id: string;
  number: number;
  project_id: string;
  agent_id: string;
  title: string;
  description: string;
  category: string;
  status: TaskStatus;
  origin_fact_id: string | null;
  origin_event_id: string | null;
  requested_via: string | null;
  eta: string | null;
  est_minutes: number | null;
  logged_ms: number;
  timer_started_at: string | null;
  assigned_at: string | null;
  delivered_at: string | null;
  agent_feedback: AgentFeedback | null;
  /** Who wrote it. Null when the product opened it from a conversation. */
  created_by?: string | null;
  created_at: string;
  /** Joined fields. */
  project_name?: string;
  origin_event_title?: string | null;
  /** The day in `promised` is when the user needs this ("Needed by"), and not a day promised to a client ("Promised for"). */
  is_request?: boolean;
  /** Its first line tells of a moved day that its own words never name. Shown to a person, that line says which day it is. See dayNeededBy. */
  only_needed?: boolean;
  /** Open tickets only: the title of a later conversation after which this may no longer be needed. */
  maybe_dropped?: string | null;
  /** The day the user promised the client, or needs it by, as YYYY-MM-DD. It is the due day while there is no ETA. */
  promised?: string | null;
  /** The kind of the day in `promised`. Null without a day. */
  day_kind?: DayWord | null;
  /** For "for" only: the time as the sentence writes it, "10 AM". */
  day_time?: string | null;
  /** The day in `promised` differs from the first day this had. Only then is it "Now promised for". */
  day_moved?: boolean;
  /** The ETA was given before the day in `promised` became what it is. The User is not shown it until the VA gives one again. */
  eta_older?: boolean;
  /** The work came once, was sent back, and the day in `promised` has passed since: it is not late by that day. */
  day_met?: boolean;
  /** With day_moved: the first day this had, YYYY-MM-DD. The instruction was written with it. */
  day_first?: string | null;
  /** VA lists: what is new on it since a VA opened it. Never sent to the User. */
  mark?: TicketMark | null;
  /** VA lists and getTask: what the User wrote on it that still waits for a VA. Null when nothing does. Never sent to the User. */
  new_message?: NewMessage | null;
  /** getTask only: what changed for the client since this was opened and before it was delivered, newest first, five at most. */
  changed_since?: ChangedSince[];
  /** getTask only, on finished work: what changed for the client since it was delivered, newest first, five at most. */
  changed_after?: ChangedSince[];
  /** getTask only: what the note this was opened from said then and says now, when the User corrected it or a later conversation made the promise anew. The ticket keeps its own words. */
  corrected?: { before: string; statement: string; /** The day the request has now. */ day?: string | null; /** See Correction. */ by_hand?: true; others?: { before: string; statement: string }[] } | null;
  /** Finished work that carries no file, so nothing is ready to take. */
  no_file?: boolean;
  /** To the User, on a cancelled request: when that was. */
  cancelled_at?: string;
  /** To the User, while it waits for her answer: who asked. Null when that person is not known any more. */
  asked_by?: string | null;
  /** Who asked does not serve this User any more, so the row names nobody. */
  asker_left?: true;
  /** In lists, only where an amount or a day in the title has a new one: the title in parts, struck as the opened request strikes it. */
  title_parts?: AmountPart[];
  /** To the User, while nobody has started: the first name of a VA who opened it since it last changed. */
  seen_by?: string;
  /** On her client page, while it waits for her answer: what was asked, in one line, as on home. */
  question?: string;
  /** On her client page, while a message on it is not opened: the first name of who wrote. Null when that person is not known any more. */
  wrote?: string | null;
}

/** A note of the client that replaced or corrected an older one. The ticket's own words are not changed by it. */
export interface ChangedSince {
  /** What stands now. */
  statement: string;
  /** What was said before: a whole sentence, or a short value such as "$900,000". Null when the note does not carry it. */
  before: string | null;
  at: string;
  /** False while nobody has checked the conversation it comes from. */
  checked: boolean;
  /** The User corrected it herself and her words stand. Then it is "Corrected by you" and never "Not checked yet". */
  by_user: boolean;
  /** With by_user: she only answered a question, and the VA wrote these words after it. Then it is "From your answer". */
  answered?: true;
  /** With by_user: what the note said before each of her corrections. */
  earlier?: string[];
  /** The conversation it is from. */
  event_title?: string;
  /** YYYY-MM-DD: the note replaces none and certainly gives something the request names another day than this one. */
  older_day?: string;
  /** The User said that a note is not true: its amounts and days that nothing else on file still says. */
  away?: CorrectedAway[];
  /** The statement begins with who said that the note is not true. The VA has not settled it yet. */
  not_true?: true;
  /** The note is a promise: when it was made. An amount in it that changed after that is struck, as on Deal status. */
  promised_at?: string;
}

/** Messages by a User that wait until a VA replies, changes the ETA or the day, delivers, or says that no reply is needed (noReplyNeeded). */
export interface NewMessage {
  /** When the last of them was written. */
  at: string;
  count: number;
  /** The first line of the last one, cut at a whole word. */
  text: string;
}

export interface TaskMessage {
  id: string;
  task_id: string;
  sender_id: string | null;
  sender_role: "va" | "agent" | "system";
  sender_name?: string;
  channel: "in_app" | "text" | "email" | "call";
  body: string;
  created_at: string;
  /** getTask for the VA only: this message of the User still waits for a VA. Opening the ticket does not change it. */
  is_new?: boolean;
  /** getTask only: a VA sent it as a question, and it has no answer yet. */
  asks?: boolean;
}

export interface FileRow {
  id: string;
  project_id: string;
  event_id: string | null;
  task_id: string | null;
  kind: "project" | "attachment" | "deliverable" | "source";
  status: "draft" | "delivered";
  name: string;
  path: string | null;
  url: string | null;
  size: number | null;
  mime: string | null;
  note: string | null;
  uploaded_role: string | null;
  uploaded_by_name?: string | null;
  /** getProject for the User, on delivered work: something about the client changed since. */
  changed?: true;
  /** With it, while the work stands as delivered: what changed, as on its request (Task.changed_after). */
  changed_after?: ChangedSince[];
  /** On her own page, finished work: who delivered it. Null when that person is not known any more. */
  delivered_by?: string | null;
  created_at: string;
}

export interface ShareLink {
  id: string;
  token: string;
  expires_at: string;
  revoked_at: string | null;
}

/* ---------- RPC result shapes ---------- */

export interface AgentSummary {
  id: string;
  name: string;
  company: string | null;
  timezone: string;
  pending_events: number;
}

export interface MeResult {
  profile: Profile;
  /** For VAs and admins: users they can serve. Empty for users. */
  agents: AgentSummary[];
  /** For VAs: the Users who were taken from them in the last 14 days, by first name, and whether they ever had one. */
  lost?: { id: string; name: string; at: string }[];
  had_users?: boolean;
  /** For users: the name of the VA assigned to them, if any. */
  assistant?: string | null;
  /** For users: their own mobile number. */
  phone?: string | null;
  /** For users: the number and the address of that VA, when the admin entered them. */
  assistant_phone?: string | null;
  assistant_email?: string | null;
  /** For users: the first name of an assistant who took over since they were last here, until they say they have read it. */
  new_assistant?: string;
  /** For users: whether they kept their time zone when their phone was on another one. Then nothing asks again. False for everyone else. */
  timezone_answered: boolean;
  /** Whether a mailbox can be connected on this site. Without one, no screen speaks of email. */
  mail: boolean;
  /** For users: the public key a phone needs to turn notices on. Null while notices from the web app are not set up. */
  push_key?: string | null;
  /** For users: how many of her phones are saved, and whether notices by email and by text are on and connected. number: where a text goes. */
  notices?: { phone: number; email: boolean; text: boolean; number?: string };
}

export interface QueueEvent extends EventRow {
  project_name: string;
  fact_count: number;
  resolved_count: number;
  /** Work in this conversation that is due before the day it has to be verified by. The list is sorted by this day then. */
  early?: EarlyWork | null;
  /** The one day it has to be verified by. */
  verify_by?: VerifyBy | null;
  /** The first name of the admin who answered what the VA could not settle, until it is submitted. */
  back_from?: string | null;
}

/**
 * The one day a conversation has to be verified by: its own check time, or the day of the first promise or request
 * inside it when that comes first. Queue, Today and the top of the conversation all say this and nothing else.
 */
export interface VerifyBy {
  /** "Verify today", "Verify by Sat, Dec 26" */
  text: string;
  /** Why it is that early: "Has a promise for today". Null when the check itself decides. */
  reason: string | null;
  tone: WorkTone;
}

/** A promise to a client, or a request to the assistant, that is due before the conversation it is in has to be verified. */
export interface EarlyWork {
  /** YYYY-MM-DD */
  day: string;
  what: "promise" | "request";
  /** "Has a request for today" */
  text: string;
}

export interface QueueResult {
  /** To verify, in the order to work them: the earlier of the check itself and the work inside it. */
  events: QueueEvent[];
  processing: QueueEvent[];
  sources: { email: { count_week: number; last_at: string | null } };
  projects: Project[];
}

/** kept: the User settled the doubt about its open request, with "Still need it" (said) or by writing on it (wrote). */
export interface OpenItem {
  id: string;
  section: Section;
  statement: string;
  event_title: string;
  kept?: "said" | "wrote";
}

export interface EventDetail {
  event: EventRow;
  project: Project;
  lines: TranscriptLine[];
  facts: Fact[];
  audioUrl: string | null;
  position: { index: number; total: number };
  canReopen: boolean;
  /** Null once it is submitted. */
  verify_by?: VerifyBy | null;
  /** The client's earlier open questions, risks and next steps, so the VA can mark the ones this conversation settles. */
  openItems?: OpenItem[];
  /** The notes whose ticket is there already, or whose promise goes on in a newer note. Submit sends the User no ticket from them. */
  ticketed?: string[];
  /** The notes that make a promise anew whose work the User already has: what was delivered, and when. No ticket opened from them by itself. */
  handed_over?: { id: string; title: string; at: string }[];
  /** While it is escalated: who passed it on. */
  escalated_by?: { id: string; name: string } | null;
  /** What an admin answered when it came back, until it is submitted. Staff only. */
  lead_answer?: { by: string; text: string } | null;
}

export type WatchStatus = "active" | "met" | "paused" | "closed";

/** A market condition checked once a day for a project. */
export interface Watch {
  id: string;
  project_id: string;
  agent_id: string;
  condition: string;
  note: string | null;
  status: WatchStatus;
  last_checked_at: string | null;
  last_result: { met: boolean; summary: string; sources: { title: string; url: string }[]; error?: string; /** Unreviewed client note drafted when the condition was met. Staff only. */ draft?: string } | null;
  met_at: string | null;
  task_id: string | null;
  created_at: string;
}

export interface CheckinItem {
  /** confirm: a note the VA could not settle, which only the user can answer. */
  kind: "suggested" | "waiting" | "confirm" | "unreviewed" | "question";
  id: string;
  project_id: string;
  /** "No client" on a request about none. Then no_client is set, and no sentence names one. */
  project_name: string;
  no_client?: boolean;
  title: string;
  /** Whole days this has been waiting on the user. */
  days: number;
  task_id: string | null;
  /** What the VA asked on a note to confirm and the user has not answered yet. */
  question?: string | null;
  /** What to put to the user, in a sentence that can be sent as it is. */
  ask?: string | null;
  /** When a logged check-in last asked about this. */
  asked_at?: string | null;
  /** That was today, on the user's calendar. The ready message goes on to the next item. */
  asked_today?: boolean;
  /** The question reached the User in Notique today, on the user's calendar. The ready message leaves it out that day. */
  here_today?: boolean;
  /** The User has answered the question this came from, or it was marked resolved. The ready message does not choose it. */
  answered?: boolean;
  /** With confirm: the notice that went out, or will, for the conversation this note is from. Null when none did. */
  notice?: Notice | null;
}

export interface CheckinResult {
  items: CheckinItem[];
  /** What the user answered in their own words in the last seven days, newest first. */
  answers?: { id: string; project_id: string; project_name: string; title: string; answer: NonNullable<Fact["answer"]> }[];
  history: { at: string; by: string; channel: string; count: number; /** The titles of what was asked. */ asked?: string[] }[];
  doneToday: boolean;
  /** Which channels the system can send on, and whether this user agreed to them. */
  reach: { email: boolean; sms: boolean; emailTo: string | null; smsTo: string | null };
}

export interface ProjectDetail {
  project: Project;
  agent: { id: string; name: string; timezone: string };
  va: { id: string; name: string } | null;
  events: EventRow[];
  /** Approved or edited facts only. */
  facts: Fact[];
  /** Verified facts that are done or were replaced later. Used by the timeline only. */
  historyFacts?: Fact[];
  /** Insufficient facts. Empty in user views. */
  /** Items the VA could not settle from the conversation, for the user to confirm. */
  needsInput: Fact[];
  /** VA view only: items the user said are not right. */
  userDeclined?: Fact[];
  /** Notes the user answered in their own words, newest first. They are closed and nothing in them is verified, so they are not among `facts`. */
  userAnswered?: Fact[];
  /** VA only: the promises, risks and questions that were closed, newest first. One a later note replaced is not here. */
  closed?: Fact[];
  /** VA view only: what is new here until it is opened: "note:<id>", "files:<client>" and "task:<id>". */
  unopened?: string[];
  tasks: Task[];
  /** The User's page only: her requests that were cancelled. They are not among `tasks`. */
  cancelled?: Task[];
  files: FileRow[];
  shareLink: ShareLink | null;
  pendingEvents: number;
  pendingList?: { id: string; title: string; occurred_at: string; source: string; /** The words of a note, for the User who sent it. */ text?: string }[];
  /** When the last conversation still being verified is due. */
  pendingDue?: string | null;
  /** Uploads still being transcribed or read. */
  processingEvents: number;
  /** by is empty where the reader is not told a name. */
  lastVerified: { at: string; by: string } | null;
  /** Null when the watches table has not been created yet. */
  watches: Watch[] | null;
  /** Uploads that could not be read. Shown so they do not silently disappear. */
  failedUploads?: { id: string; title: string; /** The file itself is broken, so trying again cannot help. */ unreadable?: true; /** The User added it, so only the User can take it away. */ by_user?: true }[];
  /** Email addresses and phone numbers on this card. Null when the contacts table has not been created yet. */
  contacts?: ClientContact[] | null;
  /** Nothing hangs on this client, so it can be deleted. */
  empty?: boolean;
  /** VA only: the newest verified conversation. summary is null while it does not hold. See summaryHolds. */
  last_talk?: { event_id: string; summary: string | null } | null;
}

export interface ProjectListItem extends Project {
  event_count: number;
  open_tasks: number;
  /** Requests where the VA is waiting on the user. */
  needs_answer?: number;
  /** What waits on the User, in the order home shows it. Only she gets it, and the count of notes to confirm. */
  waiting?: WaitingRow[];
  /** Suggested follow-ups the user has not sent or dismissed. */
  suggested?: number;
  /** The first of them, as it stands on the client's page. Only she gets it. */
  offer?: { title: string; /** As on a Task. */ title_parts?: AmountPart[] };
  /** Requests the assistant has, for the list across clients on the home screen. */
  with_assistant?: { id: string; title: string; eta: string | null; status: string; /** The promised day, YYYY-MM-DD, which stands in for a missing eta. */ promised?: string | null; /** The kind of that day, and its time, as on a Task. */ day_kind?: DayWord | null; day_time?: string | null; day_moved?: boolean; day_met?: boolean; eta_older?: boolean; /** Something the user asked the assistant for, and not a promise to a client. */ is_request?: boolean; /** The line of its text that says what changed, or nothing. */ description?: string; /** The title of a later conversation after which this may no longer be needed. */ maybe_dropped?: string | null; /** As on a Task. */ title_parts?: AmountPart[]; seen_by?: string; }[];
  /** Uploads that could not be read. */
  failed_events?: number;
  /** Those of them that do not wait on the User, for home. Only she gets it, and none of a past client. */
  not_read?: { id: string; title: string; /** Another copy is needed, so nobody tries it again. */ unreadable?: true }[];
  /** Notes that ask the User for a yes or no. */
  to_confirm?: number;
  /** Her notes with a day in the next week, the soonest first. Only she gets it, and what was finished. */
  coming?: ComingUp[];
  /** Requests finished in the last 14 days that no longer stand as ready. by: the first name of who delivered it. */
  finished?: { id: string; title: string; title_parts?: AmountPart[]; delivered_at: string; by: string | null }[];
  pending_events: number;
  last_activity: string | null;
}

/** What the home of a User shows, for staff who look at it. The names as in MeResult. */
export interface HomePreview {
  timezone: string;
  assistant: string | null;
  new_assistant?: string;
  projects: ProjectListItem[];
}

/** A note that names a day. day is YYYY-MM-DD. */
export interface ComingUp {
  id: string;
  day: string;
  text: string;
  /** Nobody has checked it yet. */
  unverified: boolean;
  /** Her own words, on a note she corrected and the assistant has not settled. */
  said?: boolean;
}

/**
 * One thing that waits on the User: a question on a request, one on a note, a message, work that was taken back or a
 * cancelled request she has not opened yet, a conversation of hers that nobody can read, or finished work. text is what was asked or written, or else the title of the request.
 */
export interface WaitingRow {
  kind: "question" | "note" | "wrote" | "taken_back" | "cancelled" | "unread" | "ready";
  /** The request, the note or the conversation. */
  id: string;
  text: string;
  /** Not on finished work: the first name of who asked, wrote, cancelled or took back. Null when that person is not known any more. */
  by?: string | null;
  /** Who asked does not serve this User any more, so the row names nobody. */
  asker_left?: true;
  /** The title in text in parts, as on a Task. */
  title_parts?: AmountPart[];
  /** On a question on a request: that request, for the line about a time that misses its day. */
  request?: NonNullable<ProjectListItem["with_assistant"]>[number];
  /** On finished work: something about the client changed since it was delivered. */
  changed?: boolean;
  /** As on a Task. */
  no_file?: boolean;
}

/** AI first draft of a ticket's deliverable. Staff only. */
export interface TaskDraft {
  task_id: string;
  status: "working" | "ready" | "failed";
  body: string | null;
  gaps: string[];
  model: string | null;
  error: string | null;
  updated_at: string;
  /** Set once the VA has changed the text. */
  edited_at?: string | null;
  /** Who changed it last, or had it written again. */
  edited_by?: string | null;
  /** The first name of that person, for everybody else. */
  changed_by?: string | null;
  /** The file made from this draft that is not sent yet. newer_draft: the draft has changed since it was saved to that file. */
  saved_file?: { id: string; newer_draft: boolean } | null;
  /** getTask only: the ticket's words, its day or the note behind it changed after the draft was written. */
  request_changed?: boolean;
  /** getTask only: the amounts and days of this request that the User corrected. The ones the draft still says are named beside it. */
  corrected_away?: CorrectedAway[];
  /** Every other note of the client that changed after this draft was written, and that the ticket does not list already or the draft still names the older side of. */
  changed?: ChangedSince[];
  /** getTask only: he, him, his or she, her, hers in the draft, where nobody said that the person is a man or a woman. */
  guessed?: string[];
}

/** The answer to a save. changed: somebody else changed the draft since it was loaded, so nothing was saved. This is it now. */
export type DraftSaved = { ok: true; version: string; saved_file?: TaskDraft["saved_file"] } | { ok: false; changed: { by: string; body: string; version: string } };

/* ---------- The VA's daily worklist ---------- */

/** What a row is about. Other sources can add kinds later. */
export type WorkKind = "ticket" | "conversation" | "checkin" | "note" | "client" | "sender" | "user";

/**
 * The parts of the list, in the order they are shown. messages are tickets a User wrote on. conversations are the ones that can be verified now, failed the ones that could not be prepared.
 * For an admin only: unserved are the Users without an assistant, late what has passed its day, finished what was delivered lately.
 */
export type WorkGroupKey = "messages" | "tickets" | "eta" | "conversations" | "failed" | "checkins" | "dates" | "quiet" | "senders" | "escalated" | "unserved" | "late" | "finished";

/** How pressing a row is: overdue, due today, waiting on the user, or none of these. */
export type WorkTone = "late" | "today" | "waiting" | "plain";

/** The place where the work of a row is done. */
export type WorkTarget =
  | { to: "ticket"; project_id: string; task_id: string }
  | { to: "conversation"; event_id: string }
  | { to: "queue" }
  | { to: "checkin" }
  /** tab: the page of the client it is on, Deal status when it is left out. */
  | { to: "client"; project_id: string; tab?: "documents" | "tickets"; /** The note of her answer, brought into view. */ note?: string }
  | { to: "sources" }
  /** The row of a User in Admin. */
  | { to: "admin"; user_id: string };

/** One row of the worklist. */
export interface WorkItem {
  /** Stays the same for as long as the work is open, so a list can tell which rows have left. */
  key: string;
  kind: WorkKind;
  /** The user it belongs to. */
  user_id: string;
  user_name: string;
  /** The client, when the row belongs to one. */
  client: string | null;
  /** What it is. */
  title: string;
  /** Why now, in a few words. */
  reason: string;
  tone: WorkTone;
  /** The date behind the reason, in words, in the user's time zone. */
  when: string | null;
  /** Due at an exact time less than two hours away, and the next move is the VA's. */
  soon?: true;
  open: WorkTarget;
  /** Among the new messages: what the User wrote on the ticket. Under Late: that there is one. The ticket's own row leaves it to them. */
  new_message?: NewMessage | null;
  /** Of an answer of the User: the question she was asked, or the note. Of a day that comes up: that it is unverified. */
  about?: string | null;
  /** A request the User cancelled only: what the User wrote on it before and no VA has answered. */
  said?: string;
  /** Tickets only: the title in parts, as on a Task. */
  title_parts?: AmountPart[];
  /** Tickets only: what is new on it since a VA opened it. */
  mark?: TicketMark | null;
  /** Tickets only: the title of a later conversation after which this may no longer be needed. */
  maybe_dropped?: string | null;
  /** Conversations only: the first name of the admin who answered and gave it back. */
  back_from?: string | null;
  /** For an admin: the first name of the VA it is with, or who delivered it. */
  va?: string | null;
}

export interface WorkGroup {
  key: WorkGroupKey;
  /** The first rows, most pressing first. */
  items: WorkItem[];
  /** How many there are in all. More than the rows sent when the group was cut short. */
  total: number;
  /** Where the rest is, when the group was cut short: the screen that lists it, and the users who have more there. */
  more: { view: "tasks" | "queue" | "sources"; users: { user_id: string; user_name: string; total: number; hidden: number }[] } | null;
}

export interface Worklist {
  /** Every group, in order. A group with nothing in it has no rows. */
  groups: WorkGroup[];
  /** For an admin: the daily check has not run for 26 hours. since: when it ran last, null when it never did. */
  daily_late?: { since: string | null };
  /** For an admin: how the service runs, only when something of it does not. */
  service?: Omit<ServiceState, "cost">;
}

/** One thing that was finished: a ticket that was delivered or a conversation that was verified. */
export interface DoneItem {
  key: string;
  title: string;
  title_parts?: AmountPart[];
  user_id: string;
  user_name: string;
  client: string;
  /** When it was done, and the time zone of the User. */
  at: string;
  timezone: string;
  /** The first name of who did it, when it was somebody else than the one who asks. */
  by: string | null;
  open: WorkTarget;
}

export type ReachChannel = "off" | "email" | "sms" | "both";

export interface ContactPrefs {
  phone: string | null;
  /** Delivery and question notices. */
  notify: ReachChannel;
  /** Daily morning brief. */
  brief: ReachChannel;
}

export interface TaskDetail {
  /** Present for staff when drafting is switched on. Never sent to users. */
  draft?: TaskDraft | null;
  task: Task;
  project: Project;
  messages: TaskMessage[];
  files: FileRow[];
  contextEvents: { id: string; title: string; occurred_at: string }[];
  /** For staff: the later conversation that the first line of the ticket names. */
  after_event_id?: string;
  /** For the User, where the last word is hers: the VA who opened it since, and when. */
  va_read?: { name: string; at: string };
  /** For staff: the VA who opened it first, and when. Not there while no VA has. */
  va_opened?: { name: string; at: string };
  /** For staff: who sent it, or with logged the VA who wrote it down for the User, and when. Not there when nobody did. */
  sent?: { name: string; at: string; logged: boolean };
  /** For staff: when the ETA it has now was set. */
  eta_set_at?: string;
  /** For staff: a VA or an admin cancelled it, so it can be opened again. */
  can_reopen?: true;
  /** For staff: whether the User was told of what she was last given here. Null when there is nothing she could have missed. */
  notice?: Notice | null;
}

/** What is certain about a notice to the User. */
export interface Notice {
  /** What it is about. notes: the questions left for her on a conversation. */
  kind: "delivered" | "question" | "message" | "cancelled" | "reopened" | "notes";
  /** soon: within its two minutes. due: its time has come, and it waits for the next run of the job. */
  state: "soon" | "due" | "held" | "sent" | "hand" | "opened" | "none";
  /** On a ticket: when that happened. It tells one question or one cancelling from the next. */
  given_at?: string;
  /** When it leaves (held), left (sent, hand) or was opened. ISO. */
  at: string | null;
  /** With hand: "email" when the VA wrote one, else it was a text. */
  by: "phone" | "email" | "text" | null;
  /** First name of the VA who told her by hand. */
  who: string | null;
  /** The text to copy: with none and held, and with sent once four hours passed unopened. */
  words: string | null;
}

/** The VA's ticket: what is still open about its client. */
export interface ClientQuestions {
  questions: { id: string; statement: string; event_id: string; event_title: string; event_occurred_at: string | null; /** unverified: its conversation is not submitted yet. waiting: the VA asked the User. answered: she did, and the VA has not settled it. */ state: "verified" | "unverified" | "waiting" | "answered"; /** With "answered": her words. */ answer?: string }[];
}

export interface QcResult {
  eventsVerified: number;
  /** The two averages count only work with time logged. */
  avgReviewMinutes: number | null;
  verdicts: Record<Verdict, number>;
  tasksDelivered: number;
  avgTaskMinutes: number | null;
  /** Of the tickets with a day they were needed or promised by, the share whose first delivery met it, in percent. One that is open and past its day did not. */
  byDayRate: number | null;
  feedback: Record<AgentFeedback | "none", number>;
  /** All the time logged, also on work that is not finished. Null when none was. */
  totalMinutes: number | null;
}

export interface ShareView {
  project: Project;
  agentName: string;
  vaName: string | null;
  facts: Fact[];
  events: EventRow[];
  lastVerified: { at: string; by: string } | null;
  /** The user's time zone. Every date on the page is shown in it. */
  timezone: string;
  expires_at: string;
}

export interface AdminUser extends Profile {
  assigned_agent_ids: string[];
  /** For a User: her VAs, the one she knows as her assistant first. */
  served_by?: string[];
  /** devices: on how many phones a User turned notices on. */
  contact?: (ContactPrefs & { devices?: number }) | null;
  /** On a closed VA or admin: did something that stays, so the account cannot be deleted. */
  work?: boolean;
  /** When this person was last here. null: never signed in. Missing: it could not be read. */
  last_seen_at?: string | null;
}

/** What an account holds, before it is closed or deleted. work: a VA or an admin did something that stays, so the account cannot be deleted. */
export interface AccountHolds {
  clients: number;
  conversations: number;
  requests: number;
  files: number;
  work: boolean;
}

/** How the service runs, for the admin. What is missing could not be read. */
export interface ServiceState {
  /** null: the daily job never ran. `failed` names its steps that did not work. */
  daily?: { ran_at: string; late: boolean; failed: string[] } | null;
  /** Set when the job that sends notices stands still: when it ran last. */
  notices_since?: string | null;
  /** Set when the last run of that job failed: when it ran. */
  notices_failed_at?: string | null;
  /** How many notices, briefs and check-ins failed to go out in the last 24 hours. */
  notices_unsent?: number;
  /** Set when reading fails for everybody: "stopped" by a service that turns the account down, or "failing" three times in a row. */
  reading?: "stopped" | "failing";
  /** The same for recordings that could not be written out. That is another service with another account. */
  recordings?: "stopped" | "failing";
  /** In dollars. `left` is null when the key has no limit. */
  cost: { month: number; left: number | null } | null;
}

/** A sender whose name matches a client while the address is on no card. */
export interface MailSender {
  email: string;
  name: string;
  message_count: number;
  last_sent_at: string | null;
  /** The client whose name matched, when exactly one did. */
  suggested_project_id: string | null;
}

/** Counts from the last finished check. */
export interface MailCheckResult {
  /** Messages filed. */
  filed: number;
  conversations: number;
  /** Senders newly waiting for a client. */
  suggested: number;
  /** False when the check had to leave mail for the next one. */
  complete: boolean;
}

export interface MailboxInfo {
  status: "on" | "off";
  last_sync_at: string | null;
  /** True while a check is running. */
  syncing: boolean;
  last_error: string | null;
  last_result: MailCheckResult | null;
  /** Earliest time Check now is accepted again. Null when it can run now. */
  check_again_at: string | null;
}

export interface MailStatus {
  /** False when the mail tables have not been created yet. The Email card stays hidden. */
  available: boolean;
  mailbox: MailboxInfo | null;
  /** Senders waiting for the VA to pick a client. */
  senders: MailSender[];
  /** How many unarchived cards hold at least one email address. */
  projects_with_email: number;
}

/** What the VAs wrote down about a User, with how to reach the User. Never sent to the User. */
export interface UserNote {
  phone: string | null;
  email: string;
  body: string;
  /** Null while nobody has written anything. */
  updated_at: string | null;
  /** The first name of who changed it last. Null when that person is not known any more. */
  updated_by: string | null;
}

/** One page of the notes a VA edited or declined, the one decided last first. */
export interface CorrectedNotes {
  notes: { id: string; event_id: string; /** The words the note came with. */ was: string; /** The words it has now. */ now: string; client: string; title: string; occurred_at: string }[];
  /** How many come after these. */
  more: number;
  /** Edited, and their words stayed the same. They are not among the notes. */
  same_words: number;
}
