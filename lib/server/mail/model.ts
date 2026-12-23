import { createHash } from "node:crypto";

/** Every limit of the mail check, in one place. */
export const MAIL = {
  /** Mail from before the first connect that is still collected. */
  LOOKBACK_DAYS: 7,
  /** No check looks further back than this from now. */
  WINDOW_DAYS: 21,
  /** Subtracted from every after: date, because which zone the mail server uses for midnight is not known. */
  WINDOW_MARGIN_DAYS: 1,
  /** A check that started more than 6 minutes ago is treated as dead. */
  SYNC_LOCK_MS: 360000,
  /** Check now is refused for 2 minutes after the last check. */
  CHECK_COOLDOWN_MS: 120000,
  /** A ledger claim older than 10 minutes is tidied up. */
  STALE_CLAIM_MS: 600000,
  /** After a sender is added the check waits this long, so a VA clicking through several senders gets one pass. */
  ADD_SETTLE_MS: 5000,
  /** Passes in one check. */
  MAX_PASSES: 4,
  /** A further pass starts only with this much time before the deadline. */
  MIN_PASS_MS: 20000,
  /** Paid reads per mailbox per check. */
  MAX_CONVERSATIONS_PER_CHECK: 12,
  /** Address threads whose headers one pass reads. */
  MAX_THREADS_PER_CHECK: 150,
  /** Name look threads whose headers one pass reads. */
  MAX_NAME_THREADS: 40,
  /** A longer batch is split into consecutive conversations. */
  MAX_MESSAGES_PER_CONVERSATION: 12,
  /** Longer text is cut with one closing line. */
  MAX_LINES_PER_MESSAGE: 40,
  /** Hard cap on what one read sends to the model. */
  MAX_LINES_PER_CONVERSATION: 240,
  /** A longer body is cut before cleaning. */
  MAX_BODY_CHARS: 60000,
  /** Addresses per search. Each appears four times in the query. */
  ADDRESSES_PER_QUERY: 10,
  /** Names per name look query. */
  NAMES_PER_QUERY: 10,
  /** Life of a practice token, in seconds. */
  TOKEN_TTL_SEC: 600,
} as const;

export interface MailParty { email: string; name: string }

/** One mail message after the adapter has validated it. Addresses are lower case. */
export interface MailMessage {
  id: string;
  threadId: string;
  from: MailParty;
  to: MailParty[];
  cc: MailParty[];
  bcc: MailParty[];
  sentAt: Date;
  /** As the mail server gave them, for example ["SENT"] or ["INBOX", "UNREAD"]. */
  labelIds: string[];
  /** Empty for METADATA_ONLY reads. */
  subject: string;
  /** Empty for METADATA_ONLY reads. */
  body: string;
}

/** Who the practice mailbox belongs to. Carried inside the practice token. */
export interface PracticeIdentity {
  /** The user's profile id. */
  sub: string;
  email: string;
  name: string;
  tz: string;
  /** ISO time of the first connect. Anchors the story. */
  t0: string;
  /** Seconds since 1970: made at, and valid until. */
  iat: number;
  exp: number;
}

/** The cards of one user, ready for matching. Built by match.ts. */
export interface CardIndex {
  /** Lower case address to the card it is on. Unarchived cards only. */
  byEmail: Map<string, { projectId: string; person: string | null }>;
  /** Person names worth looking for, each tied to one card. */
  names: { name: string; projectId: string }[];
  projects: Map<string, { id: string; clientName: string }>;
  /** The mailbox address and the user's profile address. Never a match. */
  own: Set<string>;
}

/** Trusted names for speaker labels. Built by match.ts, used by clean.ts. */
export interface LabelBook {
  userName: string;
  mailboxAddress: string;
  /** Lower case card address to the person on the contact, else the card's client name. */
  known: Map<string, string>;
  /** True when a display name must not be shown: it reads like the user, like a client, or like a label the model may rename. */
  refuse(displayName: string): boolean;
}

/** Labels the extraction step may rename (the speakers map in extractFacts, pipeline.ts), plus the one this feature writes itself. */
export const RESERVED_LABEL = /^(speaker|note|me|unknown|client|agent|email)\b/i;

// The narrow character set is what makes an address safe inside a quoted search operand.
const EMAIL = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Lower case, trimmed, "mailto:" and angle brackets removed. Null when it is not a full address. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/^mailto:/i, "");
  // "Dana Whitfield <dana@fernmail.example>": the address is inside the last pair of brackets.
  const open = s.lastIndexOf("<");
  const close = open < 0 ? -1 : s.indexOf(">", open);
  if (close > open) s = s.slice(open + 1, close);
  s = s.trim().replace(/^mailto:/i, "").trim().toLowerCase();
  // No dot folding and no plus stripping: an address is matched exactly as written.
  if (s.length > 254 || !EMAIL.test(s)) return null;
  return s;
}

const LINE_BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]/g;
// Control characters, zero width characters, direction overrides and isolates, and the byte order mark.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g;
// Half of a character pair on its own. The database refuses text that holds one.
const BROKEN_PAIR = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** One line: control and invisible characters removed, whitespace collapsed, trimmed, cut to max. */
export function oneLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  // A line break in a subject, a name or a body must never start a new numbered line in the prompt.
  const flat = raw.replace(LINE_BREAKS, " ").replace(INVISIBLE, "").replace(BROKEN_PAIR, "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  let cut = flat.slice(0, Math.max(0, max));
  // Never cut a character pair in half.
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.trimEnd();
}

// What components/TaskThread.tsx turns into a link: the start of anything its pattern matches.
const LINK_START = /(?:https?:\/\/|www\.)(?=[^\s<>()]+[^\s<>().,;:!?'"])/g;

/** oneLine, then web addresses made plain so no screen turns them into links. For every piece of mail text. */
export function plainLine(raw: unknown, max: number): string {
  let s = oneLine(raw, max);
  // Removing one scheme can uncover another ("hthttp://tp://"), so repeat until nothing changes.
  for (;;) {
    const next = s
      .replace(/(?:https?|ftp):\/\//gi, "")
      .replace(/\bwww\./gi, "")
      .replace(LINK_START, "");
    if (next === s) break;
    s = next;
  }
  return s.replace(/ {2,}/g, " ").trim();
}

/** A person name on a contact or a sender row: oneLine to 80 characters, null when empty. */
export function cleanPerson(raw: unknown): string | null {
  return oneLine(raw, 80) || null;
}

/** 64 hex characters. The same for the same user and address. */
export function senderKey(agentId: string, email: string): string {
  return createHash("sha256").update(`mail-sender:${agentId}:${email}`).digest("hex");
}

/** True only when the mail server filed the message as sent and the sender is the mailbox address. */
export function isFromUser(message: MailMessage, mailboxAddress: string): boolean {
  // The From address alone proves nothing, it can be forged.
  return message.labelIds.includes("SENT") && message.from.email === mailboxAddress;
}
