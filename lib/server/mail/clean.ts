import type { RawLine } from "../pipeline";
import { clockTime, longDate } from "./dates";
import { MAIL, isFromUser, oneLine, plainLine } from "./model";
import type { LabelBook, MailMessage, MailParty } from "./model";

const ORIGINAL_MESSAGE = /^-{2,} ?Original Message ?-{2,}$/i;
// Gmail and Apple Mail put one of these above a forwarded message.
const FORWARD_MARK = /^(?:-{2,} ?Forwarded message ?-{2,}|Begin forwarded message:)$/i;
const WROTE = /^On .{4,300} wrote:$/;
const MOBILE_TAIL = /^(?:Sent from my (?:iPhone|iPad|Android|Galaxy|phone|mobile)|Get Outlook for )/i;
// The line of underscores or dashes some mail programs draw above a quoted message.
const RULE_LINE = /^[_=*-]{5,}$/;

/** True when the line opens the block Outlook puts above a quoted message, which has no mark on each line. */
function opensReplyBlock(lines: string[], at: number): boolean {
  if (!lines[at].startsWith("From: ")) return false;
  const next = lines.slice(at + 1, at + 5);
  if (!next.some((l) => l.startsWith("Sent: ") || l.startsWith("Date: "))) return false;
  if (!next.some((l) => l.startsWith("Subject: "))) return false;
  // A forwarded message opens with the same block, and its text is new to us.
  for (let i = at - 1; i >= 0; i -= 1) {
    const before = lines[i].trim();
    if (before) return !FORWARD_MARK.test(before);
  }
  return true;
}

/** How many lines an "On <date> <name> wrote:" header takes when it starts here. 0 when none does. */
function wroteSpan(lines: string[], at: number): number {
  let joined = lines[at].trim();
  if (!joined.startsWith("On ")) return 0;
  for (let span = 1; ; span += 1) {
    if (WROTE.test(joined)) return span;
    // Mail programs wrap a long header over at most three lines.
    if (span === 3) return 0;
    const next = (lines[at + span] ?? "").trim();
    // A wrapped header has no blank line and no quote mark inside it.
    if (!next || next.startsWith(">")) return 0;
    joined = `${joined} ${next}`;
  }
}

/** The new text of a message: quoted lines, reply headers and signatures removed. */
export function stripQuoted(body: string): string {
  if (typeof body !== "string") return "";
  let lines = body.slice(0, MAIL.MAX_BODY_CHARS).replace(/\r\n?/g, "\n").split("\n");

  // Everything from the first reply block on is an earlier message.
  const block = lines.findIndex((line, i) => ORIGINAL_MESSAGE.test(line.trim()) || opensReplyBlock(lines, i));
  if (block >= 0) {
    lines = lines.slice(0, block);
    while (lines.length > 0 && (!lines[lines.length - 1].trim() || RULE_LINE.test(lines[lines.length - 1].trim()))) lines.pop();
  }

  let kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const span = wroteSpan(lines, i);
    if (span > 0) {
      i += span - 1;
      continue;
    }
    // Text typed between quoted lines stays, only the quoted lines go.
    if (/^\s*>/.test(lines[i])) continue;
    kept.push(lines[i]);
  }

  // The signature mark is looked for after the quoted lines are gone, so a quoted signature cuts nothing.
  const signature = kept.findIndex((line) => line === "--" || line === "-- ");
  if (signature >= 0) kept = kept.slice(0, signature);

  kept = kept.filter((line) => !MOBILE_TAIL.test(line.trimStart()));

  return kept
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/** A paragraph shorter than this is a greeting or a sign off, not a line of its own. */
const SHORT_PARAGRAPH = 40;
/** A paragraph longer than this is split. */
const LONG_PARAGRAPH = 500;
/** The most one piece of a split paragraph holds. */
const PIECE = 320;

/** The paragraphs of the new text as written, each a single plain line. */
function writtenParagraphs(body: string): string[] {
  return stripQuoted(body)
    .split(/\n{2,}/)
    .map((p) => plainLine(p, 4000))
    .filter(Boolean);
}

/** Where to cut so that at most max characters are kept and no character pair is cut in half. */
function hardCut(text: string, max: number): number {
  return /[\ud800-\udbff]/.test(text[max - 1] ?? "") ? max - 1 : max;
}

function splitLong(paragraph: string): string[] {
  if (paragraph.length <= LONG_PARAGRAPH) return [paragraph];
  const pieces: string[] = [];
  let piece = "";
  for (const sentence of paragraph.split(/(?<=[.?!]) /)) {
    if (piece && piece.length + 1 + sentence.length <= PIECE) {
      piece = `${piece} ${sentence}`;
      continue;
    }
    if (piece) pieces.push(piece);
    let rest = sentence;
    // A sentence too long for one piece is cut at a space.
    while (rest.length > PIECE) {
      const space = rest.lastIndexOf(" ", PIECE);
      const at = space > 0 ? space : hardCut(rest, PIECE);
      pieces.push(rest.slice(0, at));
      rest = rest.slice(at).trimStart();
    }
    piece = rest;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/** Short paragraphs joined to a neighbour, long ones split. */
function shaped(paragraphs: string[]): string[] {
  const merged: string[] = [];
  let opening = "";
  for (const p of paragraphs) {
    if (merged.length === 0) {
      // A short opening such as "Hi Jarvis," goes in front of what follows it.
      const joined = opening ? `${opening} ${p}` : p;
      if (joined.length < SHORT_PARAGRAPH) opening = joined;
      else merged.push(joined);
    } else if (p.length < SHORT_PARAGRAPH) {
      // Any other short one, such as "Thanks, Dana", closes the paragraph before it.
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${p}`;
    } else {
      merged.push(p);
    }
  }
  // Nothing long enough ever came, so the short text stands alone.
  if (merged.length === 0 && opening) merged.push(opening);
  return merged.flatMap(splitLong);
}

/** One entry per paragraph of new text, each a single plain line. */
export function bodyParagraphs(body: string): string[] {
  return shaped(writtenParagraphs(body));
}

/** What a paragraph is recognised by when it is repeated later in a thread. Null for short ones. */
export function fingerprint(paragraph: string): string | null {
  if (typeof paragraph !== "string") return null;
  const print = paragraph.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  // "Thanks, Dana" is in every message of a thread and proves nothing.
  return print.length < 40 ? null : print;
}

/** The text cut to max characters at the last space before the limit. Nothing is appended. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.lastIndexOf(" ", max);
  return space > 0 ? text.slice(0, space) : oneLine(text, max);
}

/** The subject as a conversation title. At most 64 characters. Never empty. */
export function mailTitle(subject: string, fallback: string): string {
  let title = plainLine(subject, 300);
  for (;;) {
    const next = title.replace(/^(?:re|fwd?|aw|wg)\s*:\s*/i, "");
    if (next === title) break;
    title = next;
  }
  if (!title) title = plainLine(fallback, 64);
  // The source chip under every note is a pill of fixed height, so a title has to stay short.
  return cutAtWord(title, 64) || "Email";
}

const OUTSIDE = "Outside sender";
/** insertLines keeps 60 characters of a speaker. */
const LABEL_MAX = 60;

/** Lower case domain of an address, limited to the characters a domain can hold. Empty when there is none. */
function domainOf(email: unknown): string {
  if (typeof email !== "string") return "";
  const at = email.lastIndexOf("@");
  if (at < 0) return "";
  return email.slice(at + 1).toLowerCase().replace(/[^a-z0-9.-]/g, "").slice(0, 253);
}

/** "Priya Nair (first-harbor-lending.example)", never longer than a speaker may be and always with its closing bracket. */
function outsiderLabel(name: string, domain: string): string {
  // Only labels from trusted data come without a domain. An outsider never looks like one of those.
  if (!domain) return OUTSIDE;
  // The name gives way to the domain first, down to the length of "Outside sender".
  const who = cutAtWord(name, Math.max(OUTSIDE.length, LABEL_MAX - 3 - domain.length));
  const room = LABEL_MAX - 3 - who.length;
  let where = domain;
  if (where.length > room) {
    // The end of a domain says whose it is, so a domain that is too long loses its start.
    where = where.slice(-room);
    const dot = where.indexOf(".");
    if (dot >= 0 && dot < where.length - 1) where = where.slice(dot + 1);
  }
  return `${who} (${where})`;
}

/** The speaker of every line this module writes itself. The extraction step never renames it. */
const SYSTEM_SPEAKER = "Email";

// A letter of an alphabet that has look alikes of Latin letters, such as Cyrillic or Greek. The alphabets listed here
// have none, so a name may be written in one of them next to its Latin form.
const LOOK_ALIKE_LETTER = /[^\P{L}\p{scx=Latin}\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Arabic}\p{scx=Hebrew}\p{scx=Devanagari}\p{scx=Thai}]/u;

/** True when a name is written the way a look alike is: a digit inside a word, or a Latin name with a letter of a similar alphabet in it. */
function disguised(name: string): boolean {
  if (/\p{L}\p{N}|\p{N}\p{L}/u.test(name)) return true;
  return /\p{scx=Latin}/u.test(name) && LOOK_ALIKE_LETTER.test(name);
}

/** The label of the user as a speaker. Among the lines of an email, only mail the mail server filed as sent carries it. */
export function userSpeaker(userName: unknown): string {
  return oneLine(userName, LABEL_MAX);
}

/**
 * True when one of the lines a note cites was written by the user. `evidence` is what a note stores about its
 * lines, `userName` the name on the user's profile. Anyone can write an email, and a model may take what a
 * stranger wrote for a promise of the user's. So a promise read from email opens a ticket by itself only on this.
 */
export function citesUser(evidence: unknown, userName: unknown): boolean {
  const user = userSpeaker(userName);
  // A profile named like a label this module writes for others proves nothing.
  if (!user || user === SYSTEM_SPEAKER || user === OUTSIDE || !Array.isArray(evidence)) return false;
  return evidence.some((cited) => typeof cited === "object" && cited !== null && (cited as { speaker?: unknown }).speaker === user);
}

/** Who a party is, from trusted data only. */
export function partyLabel(party: MailParty, message: MailMessage, book: LabelBook): string {
  const email = typeof party.email === "string" ? party.email.trim().toLowerCase() : "";
  const recipient = message.to.includes(party) || message.cc.includes(party) || message.bcc.includes(party);
  const sender = party === message.from || (!recipient && email === message.from.email);
  const user = userSpeaker(book.userName);
  // Made plain like every other piece of mail, so no screen can turn the host of an address into a link.
  const domain = plainLine(domainOf(email), 253);

  if (email && email === book.mailboxAddress) {
    // Mail addressed to the mailbox is addressed to the user.
    if (!sender) return user || OUTSIDE;
    // The From address alone can be forged. Only mail the mail server filed as sent is the user's.
    return (isFromUser(message, book.mailboxAddress) && user) || outsiderLabel(OUTSIDE, domain);
  }

  const known = plainLine(book.known.get(email), LABEL_MAX);
  // A card may name a contact exactly as the user is named. The user's label stays with the user's own sent mail,
  // so that contact is shown with the domain the mail came from.
  if (known) return known === user ? outsiderLabel(known, domain) : known;

  // A display name is whatever the sender typed. It is shown only when it cannot pass for somebody we trust.
  const typed = oneLine(party.name, 80);
  // A web address is made plain before the name is judged, so a name that is nothing else is no name.
  const name = typed.includes("@") ? "" : plainLine(oneLine(typed, 40).replace(/[^\p{L}\p{N} .'-]/gu, ""), 40);
  const usable = /\p{L}/u.test(name) && !disguised(name) && !book.refuse(name) && !book.refuse(typed);
  return outsiderLabel(usable ? name : OUTSIDE, domain);
}

function line(speaker: string, text: string): RawLine {
  return { start_ms: null, speaker, text };
}

/** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
function listed(labels: string[]): string {
  const shown = labels.slice(0, 3);
  if (labels.length > 3) shown.push(`${labels.length - 3} more`);
  if (shown.length < 2) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** Each address once, and nobody who is already in the other list. */
function distinct(parties: MailParty[], others: MailParty[] = []): MailParty[] {
  const taken = new Set(others.map((p) => p.email));
  return parties.filter((p) => {
    if (taken.has(p.email)) return false;
    taken.add(p.email);
    return true;
  });
}

/** Marks where a message starts, says who it was addressed to and gives the model the day it was written. */
function headerLine(message: MailMessage, book: LabelBook, tz: string): string {
  const to = distinct(message.to);
  // bcc is never named.
  const cc = distinct(message.cc, to);
  const label = (party: MailParty) => partyLabel(party, message, book);
  let text = `From ${label(message.from)}`;
  if (to.length > 0) text += ` to ${listed(to.map(label))}`;
  if (cc.length > 0) text += `, copied to ${listed(cc.map(label))}`;
  text += `. Sent ${longDate(message.sentAt, tz)} at ${clockTime(message.sentAt, tz)}.`;
  const subject = plainLine(message.subject, 150) || "none";
  // A subject that is a question keeps its own mark and gets no full stop after it.
  return `${text} Subject: ${subject}${/[.!?]$/.test(subject) ? "" : "."}`;
}

/**
 * The transcript lines of one batch, oldest first. `earlier` is every other message of the thread sent
 * before the newest message of the batch, with its text. It is used only to drop repeated paragraphs.
 * Empty when no message has any new text.
 */
export function mailLines(batch: MailMessage[], earlier: MailMessage[], book: LabelBook, tz: string): RawLine[] {
  const oldestFirst = (a: MailMessage, b: MailMessage) => a.sentAt.getTime() - b.sentAt.getTime();
  const before = [...earlier].sort(oldestFirst);
  const seen = new Set<string>();
  const remember = (paragraphs: string[]) => {
    for (const p of paragraphs) {
      const print = fingerprint(p);
      if (print) seen.add(print);
    }
  };
  const fresh = (p: string) => {
    const print = fingerprint(p);
    return !print || !seen.has(print);
  };

  const lines: RawLine[] = [];
  let next = 0;
  for (const message of [...batch].sort(oldestFirst)) {
    // Only mail sent before this message can be quoted in it.
    for (; next < before.length && before[next].sentAt.getTime() <= message.sentAt.getTime(); next += 1) {
      const written = writtenParagraphs(before[next].body);
      remember(written);
      remember(shaped(written));
    }
    // A repeated paragraph is looked for twice: as it was written, because a quoted greeting joins another
    // neighbour than the original did, and again after short paragraphs are joined and long ones split.
    // This removes quoted text in any mail program's format, and repeated signatures.
    const written = writtenParagraphs(message.body).filter(fresh);
    const paragraphs = shaped(written).filter(fresh);
    remember(written);
    remember(paragraphs);
    if (paragraphs.length === 0) continue;

    const speaker = partyLabel(message.from, message, book);
    const block = [line(SYSTEM_SPEAKER, headerLine(message, book, tz))];
    const shown = paragraphs.length > MAIL.MAX_LINES_PER_MESSAGE ? paragraphs.slice(0, MAIL.MAX_LINES_PER_MESSAGE - 1) : paragraphs;
    for (const p of shown) block.push(line(speaker, p));
    if (shown.length < paragraphs.length) block.push(line(SYSTEM_SPEAKER, "The rest of this long email is not shown."));

    const room = MAIL.MAX_LINES_PER_CONVERSATION - lines.length;
    if (block.length <= room) {
      lines.push(...block);
      continue;
    }
    // A header with nothing under it says nothing, so a message is cut only when one of its lines still fits.
    if (room >= 2) lines.push(...block.slice(0, room));
    lines.push(line(SYSTEM_SPEAKER, "The rest of this long thread is not shown."));
    break;
  }
  return lines;
}
