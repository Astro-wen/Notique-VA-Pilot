import { CHECK_FAILED, DRAFT_FAILED, NOT_FINISHED, NOT_SET_UP, STOPPED, UNREADABLE, logDetail } from "./log";
import { SECTION_KEYS, SECTION_TAGS, TASK_SECTIONS, type Section, type SuggestedTask } from "@/lib/types";
import { CLOSELY, asDaySaid, asNotes, askedFor, daysInDoubt, endsWithHer, herContact, herName, herPurpose, laterDays, numbersLeftOut, ofClient, onceEach, oneName, onePlace, onlyMissing, onlyPromised, onlySaid, onlyThey, ordersContact, plainly, roomsToFill, saidOn, stillUnsaid, takenOut, toCheck, whichDay, withoutAmount, withoutClause, withoutGuessedNames, withoutGuessedStreets, withoutOnFile, withoutPassing, withoutWeekday, withoutWrongDate, workedOut } from "./certain";
import { attends } from "./daykind";
import { dealForModel } from "./deal";
import { citesUser } from "./mail/clean";
import { localParts } from "./mail/dates";
import { cutItems, cutTitle, cutWords, longDay } from "./work";

/** Work with a service that did not succeed. The message is one of the plain sentences in log.ts, so it may be stored and shown. */
export class PipelineError extends Error {}

/** Logs what went wrong and gives back what a person may read. */
function failed(where: string, detail: unknown, shown: string = NOT_FINISHED): PipelineError {
  logDetail(where, detail);
  return new PipelineError(shown);
}

/**
 * Whether a service turned the account down, not this one piece of work: no money left, or a key it does not take.
 * A key at its own limit gets 403, and an empty account for recordings 400, so there the words tell it.
 */
const refused = (status: number, said: unknown): boolean => status === 401 || status === 402 || (status >= 400 && status < 500 && /(key|budget) limit exceeded|insufficient credits|account balance is/i.test(String(said ?? "")));

export interface RawLine {
  start_ms: number | null;
  speaker: string;
  text: string;
}

/* ------------------------------------------------------------------ */
/* Transcript parsing                                                  */
/* ------------------------------------------------------------------ */

function tsToMs(ts: string): number | null {
  const m = ts.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  const h = Number(m[1] ?? 0);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const ms = Number((m[4] ?? "0").padEnd(3, "0"));
  return ((h * 60 + min) * 60 + s) * 1000 + ms;
}

function splitSpeaker(text: string): { speaker: string | null; text: string } {
  const voice = text.match(/^<v\s+([^>]+)>(.*)$/i);
  if (voice) return { speaker: voice[1].trim(), text: voice[2].replace(/<\/v>/gi, "").trim() };
  const m = text.match(/^([A-Za-zÀ-ɏ一-鿿][^:：\n]{0,40})(?::\s+|：\s*)(.+)$/);
  if (m && m[1].split(/\s+/).length <= 5) return { speaker: m[1].trim(), text: m[2].trim() };
  return { speaker: null, text: text.trim() };
}

function parseVtt(raw: string): RawLine[] {
  const lines: RawLine[] = [];
  const blocks = raw.replace(/\r/g, "").split(/\n{2,}/);
  for (const block of blocks) {
    const rows = block.split("\n").map((r) => r.trim()).filter(Boolean);
    const timeIdx = rows.findIndex((r) => r.includes("-->"));
    if (timeIdx === -1) continue;
    const start = tsToMs(rows[timeIdx].split("-->")[0]);
    const body = rows.slice(timeIdx + 1).join(" ").replace(/<\/?[^v][^>]*>/g, "").trim();
    if (!body) continue;
    const { speaker, text } = splitSpeaker(body);
    if (!text) continue;
    const prev = lines[lines.length - 1];
    const who = speaker ?? prev?.speaker ?? "Speaker";
    if (prev && prev.speaker === who && prev.text.length + text.length < 320 && !/[.?!。？！]$/.test(prev.text)) {
      prev.text = `${prev.text} ${text}`;
    } else {
      lines.push({ start_ms: start, speaker: who, text });
    }
  }
  return lines;
}

/** Short forms whose full stop ends no sentence: "88 Juniper Ct. by Tuesday". */
const SHORT_FORM = /(?:^|[\s(])(?:St|Ct|Dr|Ave|Blvd|Rd|Ln|Pl|Pkwy|Hwy|Cir|Ter|Apt|No|Mr|Mrs|Ms|[A-Z])\.$/i;

/** The sentences of a text, each with the space behind it. A short form, or a small letter behind the stop, ends none. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/[.?!]+["'”’)\]]*\s+|[。？！]+\s*/g)) {
    const end = m.index + m[0].length;
    if (/^\p{Ll}/u.test(text.slice(end)) || SHORT_FORM.test(text.slice(from, end).trimEnd())) continue;
    out.push(text.slice(from, end));
    from = end;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** A header line of a pasted email, also quoted or in bold: "> *From:* Walt Jensen <walt@example.com>". */
const HEADER = /^[>\s*]*(from|to|cc|bcc|date|sent|subject|reply-to)\s*\*?\s*[:：]\s*\*?\s*(.*)$/i;
/** What stands over an answer that is quoted below: "On Monday, December 28 Walt Jensen wrote:" */
const QUOTED = /^[>\s]*On\b.{4,200}\bwrote\s*:$/i;

/** The name in a From line. Null when it holds only an address. */
function senderOf(from: string): string | null {
  const name = from.replace(/<[^>]*>|\[[^\]]*\]|\([^)]*@[^)]*\)/g, " ").replace(/["*]/g, "").replace(/\s+/g, " ").trim();
  return name && name.length <= 60 && !name.includes("@") ? name : null;
}

/**
 * Who wrote each row of a pasted email, by row. Its header lines name nobody who speaks, and the rows under them are the
 * sender's until the next header lines, those of a forwarded email. Null: an email of nobody known. Rows of no email are left out.
 */
function emailRows(rows: string[]): Map<number, string | null> {
  const by = new Map<number, string | null>();
  const field = (n: number) => HEADER.exec(rows[n] ?? "")?.[1].toLowerCase();
  let inside = false;
  let sender: string | null = null;
  for (let n = 0; n < rows.length; n += 1) {
    if (field(n)) {
      let end = n;
      const seen: number[] = [];
      for (; end < rows.length && (field(end) || !rows[end]); end += 1) if (rows[end]) seen.push(end);
      const from = seen.find((x) => field(x) === "from");
      // One line of its own that starts with "From:" is none in the middle of a text.
      if (from !== undefined && (seen.length > 1 || !rows.slice(0, n).some(Boolean))) {
        inside = true;
        sender = senderOf(HEADER.exec(rows[from])?.[2] ?? "");
      }
      if (inside) for (const x of seen) by.set(x, sender);
      n = end - 1;
      continue;
    }
    if (inside && QUOTED.test(rows[n])) {
      by.set(n, sender);
      sender = null;
    } else if (inside && rows[n]) by.set(n, sender);
  }
  return by;
}

function parsePlain(raw: string): RawLine[] {
  const lines: RawLine[] = [];
  const rows = raw.replace(/\r/g, "").split("\n").map((r) => r.trim());
  const email = emailRows(rows);
  // A conversation pasted into an email is still one: the same names stand in front of its rows again and again.
  const turns = [...email.keys()].filter((n) => !HEADER.test(rows[n])).flatMap((n) => splitSpeaker(rows[n].replace(/^\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*[-–]?\s*/, "")).speaker ?? []);
  const talk = new Set(turns).size > 1 && new Set(turns).size * 2 <= turns.length;
  let pendingTs: number | null = null;
  let sawSpeaker = false;
  for (const [n, row] of rows.entries()) {
    if (!row) continue;
    if (HEADER.test(row) || (email.has(n) && !talk)) {
      const text = row.replace(/^[>\s]+/, "");
      if (text) lines.push({ start_ms: null, speaker: email.get(n) ?? "Note", text });
      continue;
    }
    let rest = row;
    let ts: number | null = null;
    const lead = rest.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–]?\s*(.*)$/);
    if (lead) {
      ts = tsToMs(lead[1]);
      rest = lead[2];
      if (!rest) {
        pendingTs = ts;
        continue;
      }
    }
    const { speaker, text } = splitSpeaker(rest);
    if (!text) continue;
    const prev = lines[lines.length - 1];
    if (speaker) sawSpeaker = true;
    // Continuation lines join the previous turn only in a dialogue. Notes keep one line per row so each fact can cite its own line.
    if (sawSpeaker && !speaker && ts === null && pendingTs === null && prev && prev.text.length < 600) {
      prev.text = `${prev.text} ${text}`;
      continue;
    }
    lines.push({ start_ms: ts ?? pendingTs, speaker: speaker ?? prev?.speaker ?? "Note", text });
    pendingTs = null;
  }
  if (lines.length === 1 && lines[0].text.length > 400) {
    const only = lines[0];
    const out: RawLine[] = [];
    let buf = "";
    for (const s of sentencesOf(only.text)) {
      if ((buf + s).length > 260 && buf) {
        out.push({ start_ms: null, speaker: only.speaker, text: buf.trim() });
        buf = "";
      }
      buf += s;
    }
    if (buf.trim()) out.push({ start_ms: null, speaker: only.speaker, text: buf.trim() });
    return out;
  }
  return lines;
}

export function parseTranscriptText(raw: string): RawLine[] {
  const text = raw.replace(/^﻿/, "");
  const lines = /^WEBVTT/m.test(text.slice(0, 200)) || /\d{2}:\d{2}[.,]\d{3}\s*-->/.test(text)
    ? parseVtt(text)
    : parsePlain(text);
  return lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text.length > 0)
    .slice(0, 4000);
}

/** The whole file is here and nothing else is asked, so what fails now fails every time. */
export async function docxToText(buffer: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  try {
    return (await mammoth.extractRawText({ buffer })).value;
  } catch (err) {
    throw failed("a document could not be opened", err, UNREADABLE);
  }
}

/** Signs of the older form of Windows that stand side by side in Spanish: "¿Él", "¡Órale", "¡¿Qué", and "José" with a fixed space behind it. */
const SPANISH = /^[\x85\x91-\x97]*\xab?\xa0?(?:\xa1\xbf|\xbf\xa1|[\xa1\xbf])?[\x91\x93]?[\xc1\xc9\xcd\xd1\xd3\xda\xdc\xe0\xe1\xe9\xed\xf1\xf3\xfa\xfc]?[\x85\x91-\x97]*\xa0?\xbb?[\x85\x91-\x97]*$/;

/** Two letters of the older form that stand side by side in a name: "Núñez", "Ibáñez", "Íñigo". */
const SPANISH_NAME = /(?<=[a-z])[\xe1\xe9\xed\xf3\xfa]\xf1(?=[a-z])|(?<=[A-Z])[\xc1\xc9\xcd\xd3\xda]\xd1(?=[A-Z])|(?<=\b[A-Z])[\xe1\xe9\xed\xf3\xfa]\xf1(?=[a-z])|\xcd\xf1(?=(?:igo|aki)\b)/g;

/** The text of a file, also of one that Windows saved as Unicode or in its older form. A PDF, or anything else that is no text, fails like a broken document. */
export function textOf(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString("utf16le");
  if (buffer.subarray(0, 4).toString("latin1") === "%PDF" || buffer.subarray(0, 1000).includes(0)) throw failed("a file could not be read", "it holds no text", UNREADABLE);
  const text = buffer.toString("utf8");
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return text;
  } catch {
    // The older form of Windows: "Iñaki" in single bytes that stand alone, beside curly quotes at most. Two together are a letter of
    // another alphabet or a broken Unicode one, and a capital behind a small letter, "IÕll", is the older form of a Mac.
    const other = /[^\x00-\x7f\ufffd]/.test(text) || (buffer.toString("latin1").replace(SPANISH_NAME, "").match(/[\x80-\xff]+/g) ?? []).some((run) => !/^[\x85\x91-\x97]*[\x80\x82-\x8c\x8e\x91-\x9c\x9e-\xff]?[\x85\x91-\x97]*$/.test(run) && !SPANISH.test(run)) || /[a-z][\xc0-\xde]|[A-Z]\xd5[a-z]/.test(buffer.toString("latin1"));
    return other ? text : new TextDecoder("windows-1252").decode(buffer);
  }
}

/* ------------------------------------------------------------------ */
/* Speech to text (AssemblyAI)                                         */
/* ------------------------------------------------------------------ */

const AAI = "https://api.assemblyai.com/v2";

function aaiKey(): string {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw failed("transcription", "ASSEMBLYAI_API_KEY is not set", NOT_SET_UP);
  return key;
}

export async function startTranscription(audioUrl: string, webhookUrl?: string | null): Promise<string> {
  const res = await fetch(`${AAI}/transcript`, {
    method: "POST",
    headers: { authorization: aaiKey(), "content-type": "application/json" },
    body: JSON.stringify({ audio_url: audioUrl, speaker_labels: true, punctuate: true, format_text: true, language_detection: true, ...(webhookUrl ? { webhook_url: webhookUrl } : {}) }),
    // The form of whoever sent the recording waits for this. When it is given up the recording is kept and the VA can start it again.
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.id) {
    throw failed("transcription did not start", `${res.status} ${body.error ?? res.statusText}`, refused(res.status, body.error) ? STOPPED : undefined);
  }
  return body.id as string;
}

/** Asks the service to delete what it wrote out, and the recording it was sent. Done as well when it has neither any more. */
export async function deleteTranscription(id: string): Promise<void> {
  const res = await fetch(`${AAI}/transcript/${id}`, { method: "DELETE", headers: { authorization: aaiKey() }, signal: AbortSignal.timeout(10000) });
  if (!res.ok && res.status !== 404) throw Object.assign(new Error(res.statusText), { code: res.status });
}

export interface SttResult {
  /** The service did not answer, so this is only a guess. */
  unanswered?: true;
  status: "queued" | "processing" | "completed" | "error";
  error?: string;
  lines?: RawLine[];
  durationSec?: number;
}

export async function getTranscription(id: string): Promise<SttResult> {
  let res: Response;
  try {
    res = await fetch(`${AAI}/transcript/${id}`, { headers: { authorization: aaiKey() }, signal: AbortSignal.timeout(20000) });
  } catch {
    return { status: "processing", unanswered: true }; // Network blip. Try again on the next poll.
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 429 || res.status >= 500) return { status: "processing", unanswered: true };
  if (refused(res.status, body.error)) throw failed("transcription", `${res.status} ${body.error ?? res.statusText}`, STOPPED);
  if (!res.ok) return { status: "error", error: body.error ?? res.statusText };
  if (body.status === "error") return { status: "error", error: body.error ?? "Transcription failed" };
  if (body.status !== "completed") return { status: body.status === "queued" ? "queued" : "processing" };
  const utterances: { start: number; speaker: string; text: string }[] = body.utterances ?? [];
  let lines: RawLine[] = utterances.map((u) => ({
    start_ms: Math.round(u.start),
    speaker: `Speaker ${u.speaker}`,
    text: u.text,
  }));
  if (lines.length === 0 && typeof body.text === "string" && body.text.trim()) {
    lines = parseTranscriptText(body.text);
  }
  return { status: "completed", lines, durationSec: Math.round(body.audio_duration ?? 0) || undefined };
}

/* ------------------------------------------------------------------ */
/* LLM (OpenRouter)                                                    */
/* ------------------------------------------------------------------ */

// Chosen from a side by side run on real pilot transcripts (Nov 2026). Override with OPENROUTER_MODEL.
const DEFAULT_MODELS = ["anthropic/claude-haiku-5.5", "google/gemini-2.5-flash"];

// Read on every call, so a test can point extraction at a local stand in. Override with OPENROUTER_BASE_URL.
export const OPENROUTER = () => (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");

type ChatContent = string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

/** The model that answered the most recent chatJson call in this request. */
export let lastModelUsed: string | null = null;

async function chatJson(messages: { role: "system" | "user"; content: ChatContent }[], onlyModel?: string, /** False for an answer that lacks what was asked for: it gets the second try. */ usable: (answer: unknown) => boolean = () => true): Promise<unknown> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw failed("model", "OPENROUTER_API_KEY is not set", NOT_SET_UP);
  const configured = (process.env.OPENROUTER_MODEL ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  const models = onlyModel ? [onlyModel] : configured.length ? configured : DEFAULT_MODELS;
  let lastError = "";
  // Client conversations are only sent to providers that do not keep or train on them, unless explicitly relaxed.
  const strictPrivacy = process.env.OPENROUTER_ALLOW_DATA_COLLECTION !== "1";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(`${OPENROUTER()}/chat/completions`, {
      // A long first meeting returns a long profile. The two tries together stay inside the 300 second function limit.
      signal: AbortSignal.timeout(attempt === 0 ? 150000 : 120000),
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "x-title": "Notique VA Console",
      },
      body: JSON.stringify({
        model: models[0],
        models,
        messages,
        temperature: 0.1,
        response_format: { type: "json_object" },
        ...(strictPrivacy ? { provider: { data_collection: "deny" } } : {}),
      }),
      });
    } catch (err) {
      lastError = (err as Error)?.name === "TimeoutError" ? "The model took too long to answer." : "Could not reach the model.";
      continue;
    }
    const body = await res.json().catch(() => ({}));
    const content: unknown = body?.choices?.[0]?.message?.content;
    if (typeof body?.model === "string") lastModelUsed = body.model;
    if (res.ok && typeof content === "string" && content.trim()) {
      const parsed = parseLooseJson(content);
      if (parsed !== null && usable(parsed)) return parsed;
      lastError = parsed === null ? "The model returned text that was not valid JSON." : "The model left out what was asked for.";
      continue;
    }
    lastError = body?.error?.message ?? res.statusText ?? "Unknown error";
    if (refused(res.status, lastError)) throw failed("model", lastError, STOPPED);
  }
  throw failed("model", lastError);
}

function parseLooseJson(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface ExtractedFact {
  section: Section;
  statement: string;
  lineIdx: number[];
  confidence: number;
  change_type: "new" | "changed";
  changed_from: string | null;
  supersedes_id: string | null;
  follow_up_date: string | null;
  follow_up_condition: string | null;
  suggested_task: SuggestedTask | null;
  tag: string | null;
  subject: string | null;
}

export interface Extraction {
  facts: ExtractedFact[];
  summary: string;
  speakers: Record<string, string>;
  /** Earlier open items this conversation answers or makes no longer true. */
  settles: string[];
  /** Open requests that came from no note and that this conversation makes unnecessary. The User is asked about them. */
  dropped: string[];
  /** Whether the client is buying or selling, only when the conversation leaves no doubt. */
  deal: "buyer" | "seller" | null;
}

const SYSTEM_PROMPT = `You build the client profile and the action items for a US real estate agent from one conversation or message thread between the agent and their client.
The agent sees your notes within minutes, marked as unverified, and a human assistant then checks every note against the transcript. Be thorough: the agent relies on this profile to remember the client. Never write something the transcript does not support.

Return one JSON object with this exact shape:
{
  "summary": "two or three plain sentences: what the client wants or what happened",
  "deal": "<seller or buyer: what the agent helps this client with, only when the transcript makes it certain. A client who sells here to buy in another city is a seller. Omit when the agent helps them with both or when it is unclear>",
  "settles": ["<id of every earlier open question, risk, or commitment that this conversation answers, completes, or makes no longer true, and of every open request it makes unnecessary>"],
  "speakers": { "<generic label such as Speaker A>": "<the person's real name, only when the transcript makes it clear; omit labels that are already names>" },
  "facts": [
    {
      "section": "motivation" | "needs" | "budget" | "people" | "properties" | "decisions" | "timeline" | "risks" | "questions" | "next_steps",
      "tag": "<one of the tags listed for that section; omit when the section has none>",
      "subject": "<people: the person's name. properties: the address or name as said. next_steps: first name of whoever made the promise, omitted for a request. Omit elsewhere.>",
      "statement": "one short sentence, specific, in English",
      "lines": [<line numbers that directly support the statement. For a promise, always the line in which the person who makes it says or agrees to it>],
      "confidence": <number from 0 to 1>,
      "change_type": "new" | "changed",
      "changed_from": "<the earlier value only, at most five words, such as $900,000 or two bedrooms; omit when the change is not a value>",
      "supersedes_id": "<id of the earlier fact this replaces, answers, or settles; only when one is listed>",
      "follow_up_date": "<YYYY-MM-DD, only when the lines you cite themselves name the day. Words such as tomorrow, Friday, and the 29th name the day; work it out from the event date. null when they name no day, even if one seems likely, and null for 'next Tuesday' and 'next weekend' (rule 2). When a promise is made anew for another day, give the new day, never the one it was moved from: for 'Saturday is off, the showing moved to Sunday' it is that Sunday. For a promise to deliver something it is the day it has to be done by, and for 'before Sunday' it is that Sunday. For a meeting, a showing, or a visit it is the day of it: for 'Sunday at 1 at the house works' it is that Sunday. When the work is to book, schedule, set up, or arrange something for a day, it is that day: for 'I'll have the photographer booked for Thursday the 7th' it is that Thursday>",
      "follow_up_condition": "<the condition someone said they are waiting on, in a few words, if any>",
      "suggested_task": { "title": "...", "description": "...", "category": "Research" | "Listing shortlist" | "Comparison table" | "Follow-up draft" | "Meeting brief" | "Document prep" | "Other", "est_minutes": <integer> }
    }
  ]
}

Sections and their tags:
motivation: only the reasons for the move itself: why the client is buying or selling, and why now. A job change, a school start, a lease ending, a household getting bigger or smaller, an investment goal. This sets urgency and is the best opening for a follow-up. No tag.
needs: what the property must be. Area, property type, size, layout, features, condition. One requirement per fact. Every needs fact carries a tag: "Must have", "Nice to have", or "Deal breaker", judged from how the client said it. A requirement the client relaxed becomes "Nice to have".
budget: tag "Budget" for what they want to spend: price ceiling, monthly payment limit, an offer amount they are considering. Tag "Financing" for their ability to pay: pre-approval amount and lender, down payment and where it comes from, cash share, gift money, a rate quote, whether a current home has to sell first.
people: every person who matters to the deal, the clients themselves included, exactly one fact per person, with their role. The first one is the client named above, also when the talk is only about an offer or a showing, unless an earlier fact already says who they are. Every people fact carries a tag. When a person has two roles, pick the tag that matters most and say both in the statement. Subject is the name, or a description such as "Jenny's mother" when no name was said. Tag "Decision maker", "Pays", "Can veto", "Influences", "Lender", "Attorney", "Other agent", or "Other". The statement says who they are and what part they play, for example "Jenny's mother: may move in next year and is giving part of the down payment".
properties: each property that was seen or discussed and how the client reacted to it. Subject is the address or name as said. Tag "Liked", "Disliked", "Concern", "Ruled out", or "Detail" (a plain fact about the property such as its list price, HOA dues, or roof age). One fact per reaction, with the reason. What a client says about a real property is the truest sign of what they want, so capture every reaction.
decisions: what was decided and why. Offer price and terms, strategy, a search area dropped or added, how they will proceed. Ruling out one property belongs in properties with tag "Ruled out".
timeline: the client's own target dates and hard deadlines for the move or sale: when they want to be in, a lease end, a job or school start, a closing target. Tag "Target" or "Deadline". Put the date in the statement. When people gave different targets, write one fact with the range and who said what. An appointment such as a showing is a commitment, not timeline.
risks: anything that could stall or lose the deal. An objection, a hesitation, doubts about financing, a problem with the property. Two signals are always recorded here when they appear: the clients disagreeing with each other (name both positions), and any sign they are in touch with another agent or brokerage. No tag.
questions: something that matters and is still unknown. Asked and not answered, or never asked. Phrase it as the question the agent should get answered. No tag.
next_steps: a promise someone made to do something. One fact per promise. Tag "User" when the agent made the promise, "Client" when the client did, "Other" for anyone else. Subject is that person's first name. State what will be delivered and by when. In a note, work the agent asks the assistant for belongs here too, with tag "Request" and no subject (rule 16).

Rules:
1. Every fact must cite at least one line number that exists in the transcript. Cite the fewest lines that prove it, usually one and at most three. Never cite a line that does not support the statement on its own, such as a transition or an acknowledgement. A promise always cites the line in which the person who makes it promises or agrees, in their own words, and never only the line of the other side: when the client says "I can meet you at the house Sunday at 1" and the agent answers "Sunday at 1 at the house works", the agent's promise cites the agent's line, and the client's line beside it.
2. Keep amounts, dates, addresses, and conditions exactly as said. Never write an amount you worked out from others. Keep qualifiers such as "if", "unless", "about". In a statement or the summary write a date the way people say it (Friday, December 18), never as 2026-12-18. When someone says tomorrow, Friday, or Tuesday at 2, work out the real date from the event date and write it with the time that was said ("Tuesday, December 29 at 2 PM"), never only "Tuesday", in every section and also when another fact has the date: "Monday morning" is "Monday, January 4 in the morning". Read the date of a weekday off the list of the days after the event date, never from memory, because the new year may begin in between. The words tomorrow, tonight, today, this morning, this afternoon, this evening, this weekend, and next week never stand in a statement, in the summary, or in a suggested_task, because they are wrong when somebody reads them a day later. Write the day instead: "tomorrow night" is "Thursday, December 24 in the evening", "this morning" is "Wednesday, December 23 in the morning". The date stands directly behind its word: for "before we meet Sunday" write "before Sunday, December 27". The summary follows every part of this rule too.
   "Next weekend" and "next" with a weekday are the exception, because people mean two different days by them. Never turn them into a date anywhere, unless somebody says the date too. The statement keeps the words as said, without a guess behind them and without a follow_up_date: "Nora's sister Ida visits next weekend, so no showings then." Write one fact in "questions" beside it that asks which day is meant and says when it was said, citing the same line: "Which weekend does Nora mean by next weekend, said on Thursday, December 24?"
3. Write down what the client said about their household, family, work, health, and plans when it bears on the deal: why they are moving, who decides, who pays, what the home has to do for them, when. Record only what was said. Never guess at or infer a personal characteristic, financial ability, or intent that nobody stated.
4. Use change_type "changed" only when the transcript itself or the earlier facts show a different earlier value. The statement gives only what is true now ("The list price is $479,000."), never what it was or that it changed. The old value goes in changed_from ("$489,000") and nowhere else.
5. Calibrate confidence honestly. Use 0.9 or above only when a speaker states the fact directly and unambiguously. Use 0.7 to 0.85 when you combined two lines, paraphrased loosely, or resolved a pronoun or a spoken number. Use 0.4 to 0.6 when the wording is hedged ("might", "maybe", "not decided"), the speaker is unclear, or a number might belong to another topic. Do not give every fact the same score.
6. Coverage. Go through the conversation from start to finish and capture what belongs in a section, most useful first. A long first meeting usually yields 30 to 45 facts and never more than 50, a normal call 10 to 25, a text thread 2 to 8. A human checks every fact, so fold closely related minor points into one fact (several small finish preferences, two reasons for the same move, a target date two people remember differently) instead of writing one fact each. Skip small talk and pleasantries. Do not record the same point twice in different sections; pick the best one. Do not pad.
7. Action items. suggested_task is work a remote assistant can do from documents and online research: pull comparable sales, read HOA documents, confirm a school assignment, look up a tax or fee, build a listing shortlist or a comparison table, draft a recap or follow-up message for the agent to send, prepare a call sheet or an offer terms sheet. The assistant never phones, texts, or emails the client or any third party.
   a. Put a suggested_task on every next_steps fact tagged "User" where the assistant can do the work or prepare it. These open as tickets for the assistant right away, so the title must name one concrete deliverable. When the promise needs the agent in person or on the phone (calling the listing agent), suggest only the preparation, such as a call sheet with the questions to ask, and only when it would save the agent real time. Agreeing to meet somebody, to show a home, or to visit one is an appointment and promises no work: leave suggested_task out, unless the agent said what has to be ready for it.
      Put one on every next_steps fact tagged "Request" too: it opens as a ticket the same way.
   b. Put a suggested_task on a question or a risk when research would answer it or reduce it.
   c. Never put a suggested_task on a promise the client made. When the cited lines name a day, use follow_up_date there so the agent is reminded.
   d. Do not suggest work that is already in the list of requested or suggested work above, and do not suggest the same work on two facts. One exception: when this conversation changes a promise the agent made earlier (another day or time, a new scope, a new property, a new area), put a suggested_task for the updated work on the new fact even though the old work is in the list, so the new promise is never left without work.
   e. The title names the work and never a day or a time, because the day is stored and shown beside it: "Draft the showing request for the Wolcott bungalow", not "Draft the showing request for the Wolcott bungalow on Saturday, December 26 at 11 AM". It never names an amount of money either, because a price changes while the work is open: "Estimate net proceeds from selling the Cholla St house", not "Estimate net proceeds from selling the Cholla St house at $615,000".
   f. Write title and description in the agent's own voice as an instruction to the assistant ("Pull recent sales near 14 Maple St", "Find out whether..."), never "the agent" in the third person: where the agent has to be named, use the first name given above, as in "so Sarah can send it". The description says what to include. Title and description state nothing about a property, a person, or a price that no line above says: never "a three-bedroom house" or "a single-family home" when nobody said so. They set no limit nobody set, such as "from the last six months" or "within a mile". Never write a source line such as "Source: call with Dana". Do not repeat a date that will already have passed.
   g. Always write the whole job, as if nothing had been asked before, also when it changes earlier work: "Draft the photographer booking request for the Cholla St house", with everything that holds now in the description. Never "Update the booking request", "Revise", or "instead of the earlier Tuesday slot": the assistant may not have started the earlier work. When the work is to book or arrange something, the description names the day and time it is for.
   h. The assistant does the task, so a task never names the assistant and never says that the result goes to the assistant. When an "Assistant" line above gives a name, that person is the assistant who does every suggested_task: "I'll have Patrick book the photographer" is a promise the agent made, and its task is "Draft the photographer booking request", to be sent to the photographer, never to Patrick.
   i. The assistant prepares and the agent sends. Nobody outside hears from the assistant: not the client, and not a third party such as the other side's agent, a lender, an inspector, a photographer, a title officer, an attorney, or a contractor. A task never tells the assistant to send, text, email, call, tell, ask, remind, book, schedule, or confirm anything with any of them. It asks for the draft, the list, the comparison, or the result that the agent then sends or acts on: "Draft the email to the listing agent asking to confirm the showing time", never "Confirm the time with the listing agent" or "Get the confirmed time from the listing agent". The description keeps to this too: "Ask for Thursday, January 7 at 10 AM", never "Book the photographer for Thursday, January 7 at 10 AM". Looking something up is still the assistant's work: reading a website or a document, or calling a public office such as the county or a school district for a public fact.
      This rule words the task. It never changes a tag and never leaves the task out: "I'll get the letter from the lender by Monday" is still the agent's own promise with tag "User", and "Book the photographer for Thursday" in a note is still tag "Request". Each carries the draft that gets it done: "Draft the email to the lender asking for the approval letter", "Draft the photographer booking request".
   j. A task never points at an earlier request or an earlier time. It names the thing itself: "Draft the showing request for 1482 Beecher St" with the day and time in the description, never "Request the showing at the new time", "the updated date", or "the revised list". It says nothing about a day, a time, or a home that no longer holds: never "Reggie cannot make Wednesday, so the earlier time is off".
   k. A task that asks for a message to anyone but the client (an inspector, a lender, the other agent, a title company, "everyone involved") gives only what that person needs to act: what changes and the new day, time, or amount. It never gives the client's reason when the reason is about health, family, or money: "Draft a message for the inspector that the closing is now Friday, February 12", never "because Bev's surgery has been moved up". What the client asked to have passed on ("tell the inspector the dog will be home") belongs in it.
8. If the event contains nothing relevant, return an empty facts array.
9. Omit optional fields that do not apply. Do not add commentary outside the JSON.
10. If something that matters for the deal came up but was left unsettled or never asked (which school, which lender, a deadline, who else decides), record it in "questions", citing the line where it came up.
11. The agent reads every fact. Refer to the agent by the first name given above, never as "the agent", for example "Sarah will send three comparable sales this week". In every statement, in the summary, and in every suggested_task use a person's name, and do not say he, she, his, or her unless the conversation itself does.
12. When this conversation settles, answers, or replaces an earlier fact, set supersedes_id on the new fact to that earlier fact's id, so the old line is retired and the agent never sees two versions side by side. This covers: an offer amount or plan that changed; a decision that was reversed; an open question that now has an answer; a risk that turned out not to be one; a requirement that changed. An answer is never itself an open question: file it where it belongs and point supersedes_id at the question it answers. Example: earlier question "Are the solar panels owned or leased?"; the client now says they are owned, so write a properties fact "The solar panels at 14 Maple St are owned and come with the house" with supersedes_id set to that question. When a price or a date changes, do the same for every other earlier fact that repeats the old figure in passing, such as a fact about a person that also names the old list price: write that fact again with the new figure and its own supersedes_id. Use each earlier id at most once as supersedes_id. A promise that moves to another day, or changes its price, number or scope, is still a promise: write it again in full as a next_steps fact with everything that holds now, supersedes_id set to the earlier promise, and follow_up_date set to the new day, even when only the day changed. When the new promise names no day, leave follow_up_date out: never carry the old day over.
13. Do not restate an earlier fact. If this conversation only repeats or confirms something already listed above, leave it out. Write a fact only when it is new or changes an earlier one (then use supersedes_id).
14. Also list in "settles" every earlier open question, risk, or commitment (by id) that this conversation answers, completes, or shows is no longer a concern, including the ones you already used as supersedes_id. Good news is not a risk: write it where it belongs ("Confirmed: no special assessment is planned") and settle the old risk. A promise is listed here without a new fact only when it was kept or called off, never when it only moved or changed. Leave "settles" empty when nothing earlier is settled.
    "settles" also takes the ids of the open requests listed above when this conversation makes one of them pointless, because the thing it is for was called off: "Write a flyer for the open house" when there will be no open house. Leave a request out when it is still useful or when you are not sure.
15. Transcripts of recordings contain mishearings. When a word is clearly a mishearing of a real estate term or a name used elsewhere in the conversation, write the correct term.
16. Notes. A "Written by" line above the transcript means that one person wrote this down for themselves or for the assistant; it is not a conversation. In a note by the assistant, "I" and "me" are the assistant, and whoever asked, wants or needs something from "me" is the agent, unless the note says it was the client. In a note by the agent, "I" is the agent. When the assistant's note says the agent asked the assistant for something ("Sarah asked me to pull the tax record by Friday"), or the agent's own note asks for something ("Order a yard sign", "I need the tax record by Friday"), that is a request to the assistant and not a promise to a client. Write one next_steps fact for each request: tag "Request", no subject, a statement such as "Sarah asked for the tax record by Friday, December 18", always a suggested_task, and follow_up_date when a day is named. Never tag a request "User" and never file it as a question. What the note says the agent promised the client stays a promise with tag "User". The summary of a note by the assistant never names the assistant and never says who told whom: it says what the agent asked for or what happened. Good: "Sarah asked for the tax record of 14 Maple St by Friday, December 18." Bad: "Sarah called the assistant about 14 Maple St."
17. The summary starts with what the client wants or what happened: "Silas Renner wants to sell the duplex at 88 Juniper Ct." It never says whose note, call, or message it is or who wrote it down: never "Sarah's note says ...", "According to the note ...", or "In this conversation ...". A statement never talks about the note either.
18. Corrected by the agent. The list of that name above holds notes the agent corrected by hand. A figure, name, or date in "now" is the truth unless this conversation itself says otherwise. A fact, a question, or a suggested_task that you write anew uses it, also when an earlier fact listed above still shows the old one: with "now: they owe $397,000 | before: they owe $392,000", a new question about the net says $397,000. Never write the old value again, and do not write a fact only to repeat the correction.`;

/** How far ahead a day in a conversation can be. */
const DAYS_AHEAD = 366;
/** How far ahead a day can be that the model wrote with the year that is ending. */
const NEXT_YEAR_AHEAD = 120;

/**
 * The day the model gave for a note, when it can be true: from the day of the conversation (both as YYYY-MM-DD) up to
 * a year ahead. A day before the conversation is next year's only when that is near: January 2, said on December 24.
 * Yesterday is not next year's: a day that has just passed gets no day. Null means a person is asked. The note's own
 * words are never read for a day.
 */
export function dayFor(given: unknown, said: string): string | null {
  const m = typeof given === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(given) : null;
  if (!m) return null;
  const from = Date.parse(`${said}T00:00:00Z`);
  for (const [later, year] of [Number(m[1]), Number(m[1]) + 1].entries()) {
    const day = `${String(year).padStart(4, "0")}-${m[2]}-${m[3]}`;
    const at = Date.parse(`${day}T00:00:00Z`);
    // February 30 is no day, and neither is February 29 in most years.
    if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) continue;
    if (at >= from) return at - from <= (later ? NEXT_YEAR_AHEAD : DAYS_AHEAD) * 86400000 ? day : null;
  }
  return null;
}

/** True when a sentence says "next weekend" or "next Tuesday" and no date beside it. People mean two different days by that. */
const saysNext = (statement: string) =>
  /\bnext\s+(?:weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(statement) &&
  !/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d|\d\/\d|\bthe\s+\d{1,2}(?:st|nd|rd|th)\b/i.test(statement);

/** "Carol will write the offer": work, and not "will list the house at $615,000", "will hire movers" or "will get $20,000". */
const saysWork = (statement: string) => /^[^.,;]*?\bwill\s+(?:write|send|draft|prepare|email|call|find|look\s+for|get(?!\s+(?:about\s+)?\$)|book|order)\b/.test(statement);

/** The calendar day of an instant where the User is, as YYYY-MM-DD: the day their screens show for it. */
export function userDay(at: string | Date, timezone: string): string {
  const p = localParts(new Date(at), timezone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** The event's day in words and the two weeks after it, so no weekday has to be worked out. */
function dayList(ymd: string): string {
  const day = (n: number) => longDay(new Date(Date.parse(ymd) + n * 86400000).toISOString().slice(0, 10));
  return `The event date is ${day(0)}. The days after it: ${Array.from({ length: 14 }, (_, i) => day(i + 1)).join("; ")}.`;
}

/** A promise the User made or a request they gave: both are work for the assistant, and open a ticket by themselves. */
export const isWork = (tag: string | null | undefined) => tag === "User" || tag === "Request";

/**
 * What comes behind "Helen will" when no work is promised: something is left out, stopped or waited for.
 * "Will have Paolo move the showing" and "will get Paolo to move it" are work she gives out, so they are none of these.
 */
const NO_NAME = "(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)";
/** April, May and June are also people. As a month they have something of a month behind them: "will have June free", "June and July". "Will have April to find a place" gives no work out either. */
const A_MONTH = "(?:April|May|June)\\s+(?:and|or|as|mostly|through|until|free|off|numbers|figures|data|stats|sales|rent|available|booked|ready|dates|calendar|closings?|listings?|\\d|open(?!\\s+(?:the|a|an|escrow|up|her|his|their)\\b))";
/** A name: "Paolo", "DeShawn", "O'Neil", "Mary-Ann". Not "MLS", and not a name that owns something: "Connie's answer". */
const SOMEBODY = `(?!${NO_NAME}\\b|${A_MONTH})\\p{Lu}(?:['\\u2019]\\p{Lu})?\\p{Ll}\\p{L}*(?:-\\p{Lu}\\p{L}+)?(?!['\\u2019\\p{L}-])`;
/** Who she gives the work to: one or two people, or her assistant. */
const HELPER = `(?:${SOMEBODY}(?:\\s+(?:(?:de|del|la|van|von|da|dos)\\s+){0,2}${SOMEBODY})?(?:\\s+and\\s+${SOMEBODY})?|(?:her|his|the|their|my)\\s+(?:assistant|VA)(?:\\s+${SOMEBODY})?(?!['\\u2019\\p{L}]))`;
/** Words that are also a thing or a state. */
const AMBIG = "(?:answer|book|call|change|check|clean|contact|copy|design|double-?\\s?check|drive|drop|email|file|fill|finalize|finish|follow|forward|go|help|host|line|list|look|mail|measure|message|move|open|order|pay|pick|post|push|put|reach|register|reply|request|review|run|scan|search|set|share|show|sign|stage|start|talk|text|track|type|update|upload|walk)";
/** What she has somebody do. "Will have Christmas off" and "will have Zoom access" give no work out. */
const GIVEN =
  // Words that are only ever work.
  "(?:open\\s+escrow\\b|(?:add|arrange|ask|attend|bring|cancel|collect|compare|compile|complete|confirm|coordinate|create|deliver|do|draft|find|gather|get|give|handle|install|introduce|make|meet|negotiate|organize|prepare|present|print|proofread|publish|pull|read|remind|renew|research|re-?schedule|reserve|schedule|send|submit|take|tell|translate|verify|write)\\b" +
  // Words that are also a thing or a state, "Zoom set up", "Redfin search results": work only with what it is done to behind them.
  `|${AMBIG}` +
  "\\s+(?:(?:up|out|over|in|off|back|down|by)\\s+)?(?:(?:with|to|on)\\s+)?(?:(?:the|a|an|her|his|their|my|our|its|it|them|him|us|me|this|that|these|those|all|both|some|any|every|each|two|three|four|five|six)\\b|\\d|\\p{Lu}))";
/** What the assistant makes for her. */
const MADE =
  "(?:flyers?|brochures?|postcards?|mailers?|newsletters?|invitations?|CMA|comps|comparables|net\\s+sheets?|sign-?in\\s+sheets?|summary|summaries|checklists?|shortlists?|lists?|spreadsheets?|presentations?|packets?|write-?ups?|descriptions?|itinerar(?:y|ies)|timelines?|drafts?|emails?|letters?|(?:Facebook|Instagram|LinkedIn|social(?:\\s+media)?|blog)\\s+posts?|ads?|offers?|counter(?:\\s*-?offers?)?|addend(?:um|a)|amendments?|contracts?|disclosures?|paperwork)";
/** No word of another clause, of somebody else, or of a state between "have" and "ready". */
const PLAIN_WORD = "(?!(?:once|when|after|before|as|while|that|which|who|if|unless|until|and|but|or|because|so|from|by|off|free|access|will|is|are|was|were|has|have|had|gets?|not|no|none|nobody|trouble|getting|only)\\b|(?:sellers?|buyers?|clients?)(?:['\u2019]s|s['\u2019])\\s+(?:answer|response|reply|decision|signature|approval|attorney|lawyer|agent|inspector|accountant|lender|appraiser)\\b|(?!(?:sellers?|buyers?|clients?|today|tomorrow|week|month|year|weekend)(?:['\u2019]s|s['\u2019])\\s)\\p{Ll}[\\p{L}-]*(?:['\u2019]s|s['\u2019])(?=\\s))[^\\s.,;!?]+";
/** Behind "by" a time, not a person: "done by her broker" is somebody else's work. */
const BY_WHEN =
  "(?:\\d|noon|midnight|tomorrow|tonight|today|next|this|then|the\\s+end|end\\s+of|close\\s+of|(?:EOD|eod|COB|cob)\\b|early|late|mid|[Mm]on|[Tt]ue|[Ww]ed|[Tt]hu|[Ff]ri|[Ss]at|[Ss]un|[Jj]an|[Ff]eb|[Mm]ar|[Aa]pr|[Mm]ay|[Jj]un|[Jj]ul|[Aa]ug|[Ss]ep|[Oo]ct|[Nn]ov|[Dd]ec|the\\s+weekend|the\\s+time|the\\s+(?:\\p{L}+\\s+)?(?:open\\s+house|showing|closing|appointment|meeting|inspection|walk-?through))";
/**
 * A thing she will have made ready, proved by what it is: "will have the flyers ready by", "will have flyers ready for
 * the open house", "will have the CMA done". "Will have the keys", "will have an answer once the appraisal is done",
 * "will have the papers signed", "will have it done by her broker" and "will have her hair done" are none.
 */
const MADE_READY =
  `(?:(?:the|a|an|her|his|their|my|our|this|that|these|those|all|both|some|\\d+|two|three|four|five|six)\\s+)?(?:${PLAIN_WORD}\\s+){0,4}?${MADE}(?:\\s+and\\s+(?:(?:the|a|an|her|his|their|my|our)\\s+)?(?:${PLAIN_WORD}\\s+){0,2}?${MADE})?(?:\\s+(?:for|of|on|about|to|at)\\s+(?:${PLAIN_WORD}\\s+){0,7}?${PLAIN_WORD})?` +
  `\\s+(?:\\p{Ll}+ed\\s+and\\s+)?(?:ready|done|finished|printed|drafted|prepared|written|sent(?!\\s+(?:(?:right\\s+)?(?:over|back)\\b|in(?=\\s+(?:by|on)\\b|\\s*[.,;!?]|\\s*$)))|mailed|delivered|posted|uploaded|updated|pulled|ordered|put\\s+together)\\b(?!\\s+to\\s+\\p{Ll})(?!(?:\\s+[^\\s.,;!?]+){0,4}?\\s+(?:from\\b|only\\s+if\\b|unless\\b|by\\s+(?!${BY_WHEN})))`;
const NO_WORK =
  `(?!\\s+(?:(?:also|probably|likely|most\\s+likely|hopefully|still|then|now|soon|already|only|just)\\s+)?(?:not|no\\s+longer|never|be|nothing|know|find\\s+out|(?:likely|probably)\\s+(?:not|never)|need|receive|hear|get(?!\\s+${HELPER}\\s+to\\s)|have(?!\\s+${HELPER}\\s+${GIVEN}|\\s+(?:her|his|the|their|my)\\s+(?:assistant|VA)\\s+${AMBIG}\\s+(?:(?:two|three|four|five|six|new|more)\\s+)?\\p{Ll}{3,}s\\b|\\s+${MADE_READY})|(?:to\\s+)?(?:wait|hold\\s+off|stop|skip|miss))\\b)`;

/**
 * Whether a promise the model filed under somebody else is the User's own. user is her whole name. Only a sentence
 * that starts with her counts, "Helen will ...", "Helen Brooks promised ...", "Helen and Owen will ...", and only when
 * the subject the model gave is her or empty. Helen Park is another person, and so is a client with her first name.
 * "Helen and Ray Alvarado" are the family of Connie Alvarado.
 */
function promisedBy(user: string | null | undefined, client: string, subject: unknown, statement: string): boolean {
  const words = (text: unknown) => (typeof text === "string" ? text.toLowerCase().split(/[^\p{L}\p{N}'-]+/u).filter(Boolean) : []);
  const [first, ...last] = words(user);
  if (!first || words(client).includes(first)) return false;
  const own = [first, [first, ...last].join(" ")];
  const who = words(subject);
  if (who.length && !own.includes(who.join(" ")) && !(who[0] === first && who[1] === "and")) return false;
  const family = (names: string[]) => names.length > 1 && words(client.replace(/\([^)]*\)/g, " ")).slice(1).includes(names[names.length - 1]);
  if (who[1] === "and" && family(who.slice(2))) return false;
  const name = "\\p{Lu}[\\p{L}'-]*";
  const starts = new RegExp(`^(${name}(?:\\s+${name})*?)(?:\\s+and\\s+(${name}(?:\\s+${name}){0,2}))?\\s+(?:will|promised)\\b${NO_WORK}`, "u").exec(statement.trim());
  return !!starts && own.includes(words(starts[1]).join(" ")) && !family(words(starts[2]));
}

const TAGS: Partial<Record<Section, string[]>> = SECTION_TAGS;

export async function extractFacts(input: {
  lines: RawLine[];
  eventTitle: string;
  eventType: string;
  occurredAt: string;
  /** The time zone of the User. The day of the conversation is the day it was where they are. */
  timezone: string;
  project: { client_name: string; deal_type: string; area: string | null; budget: string | null };
  priorFacts: { id: string; section: string; statement: string }[];
  /** Notes of this client that the User corrected, the newest first: what each says now and what it said before. */
  corrections?: { now: string; before: string }[];
  /** Open requests that came from no note, so this conversation can put them in doubt. */
  looseRequests?: { id: string; title: string }[];
  /** First name of the agent who owns the project, so facts never say "the agent". */
  agentName?: string | null;
  /** Their whole name, as it stands on their profile. Tells them from somebody else with the same first name. */
  agentFullName?: string | null;
  /** First names of the User's assistants. The model is told one only when the conversation says it. */
  assistants?: string[];
  /** Mail is written by anyone. Only what the User wrote there can be a promise the product takes for theirs. */
  fromEmail?: boolean;
  /** Work already requested or suggested, so it is not suggested again. */
  openRequests?: string[];
  /** Who wrote it down, when the event is a note and not a conversation. Only a note can hold a request to the assistant. */
  writtenBy?: { role: "assistant" | "agent"; name: string | null } | null;
  /** Force one model with no fallback. Used to compare models. */
  model?: string;
}): Promise<Extraction> {
  const transcript = input.lines
    .map((l, i) => {
      const ts = l.start_ms !== null ? ` [${formatMs(l.start_ms)}]` : "";
      return `${i + 1}${ts} ${l.speaker}: ${l.text}`;
    })
    .join("\n");
  const prior = input.priorFacts.length
    ? input.priorFacts.map((f) => `${f.id} | ${f.section} | ${f.statement}`).join("\n")
    : "None yet.";
  const eventDay = userDay(input.occurredAt, input.timezone);
  const nameWords = (text: string) => text.split(/[^\p{L}\p{N}-]+/u);
  const helpers = Array.from(new Set(input.assistants ?? [])).filter((name) => name && name !== input.agentName && !nameWords(input.project.client_name).includes(name) && nameWords(transcript).includes(name));
  const loose = input.looseRequests ?? [];
  const user = `Agent: ${input.agentName ?? "not known"}${helpers.length ? `\nAssistant: ${helpers.join(", ")}` : ""}
Client: ${input.project.client_name}${dealForModel(input.project.deal_type) ? ` (${dealForModel(input.project.deal_type)})` : ""}
Area: ${input.project.area ?? "not set"}
Budget on file: ${input.project.budget ?? "not set"}
Event: ${input.eventTitle} (${input.eventType}), ${eventDay}
${dayList(eventDay)}${input.writtenBy ? `\nWritten by: ${input.writtenBy.role === "agent" ? [input.writtenBy.name, "the agent, for the assistant"].filter(Boolean).join(", ") : "the assistant"}` : ""}

Earlier facts for this client (id | section | statement):
${prior}

Corrected by the agent:
${input.corrections?.length ? input.corrections.map((c) => `- now: ${c.now} | before: ${c.before}`).join("\n") : "None."}

Work already requested from the assistant or already suggested (do not suggest these again):
${input.openRequests?.length ? input.openRequests.map((t) => `- ${t}`).join("\n") : "None."}

Open requests that came from no fact (id | title):
${loose.length ? loose.map((x) => `${x.id} | ${x.title}`).join("\n") : "None."}

Transcript, one numbered line per turn:
${transcript}`;

  const raw = (await chatJson([
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ], input.model, (answer) => Array.isArray((answer as { facts?: unknown } | null)?.facts))) as Record<string, unknown>;

  const priorIds = new Set(input.priorFacts.map((f) => f.id));
  const facts: ExtractedFact[] = [];
  const rawFacts = raw.facts as Record<string, unknown>[];
  const given = [transcript, prior, ...(input.corrections ?? []).map((c) => c.now), input.project.client_name, input.project.budget ?? "", input.eventTitle, input.agentFullName ?? "", ...(input.openRequests ?? [])].join("\n");
  const byName = withoutGuessedNames(rawFacts.filter((f) => f.section === "people" && typeof f.subject === "string").map((f) => f.subject as string), input.project.client_name, given);
  const byStreet = withoutGuessedStreets(`${given}\n${input.project.area ?? ""}`);
  const asCalled = (text: string) => byStreet(byName(text));
  // The words of a task: only what somebody said, and the User by her name where nobody else in it could be "the agent".
  const year = Number(eventDay.slice(0, 4));
  // The numbers of the lines are no days that somebody said.
  const heard = given.replace(transcript, () => input.lines.map((l) => l.text).join("\n"));
  // "Next Friday" where the talk has just ruled this Friday out: that is one day, and nobody has to be asked.
  const later = laterDays(input.lines.map((l) => l.text), eventDay, input.lines.map((l) => l.speaker));
  const withDays = [...rawFacts.filter((f) => f.section !== "questions").map((f) => later.write(String(f.statement ?? ""), Array.isArray(f.lines) ? f.lines.map((n) => Number(n) - 1) : [])), later.write(String(raw?.summary ?? ""))];
  let answered = false;
  // Who sets a condition is not certain where the talk only says "they", also when another line names somebody.
  const guessedParty = onlyThey(input.lines.map((l) => l.text), `${input.agentFullName ?? ""} ${input.agentName ?? ""} ${input.project.client_name}`);
  const rightDate = (text: string) => withoutWrongDate(text, eventDay, heard);
  const plain = (text: string) => onlySaid(withoutOnFile(rightDate(withoutPassing(asCalled(text)))), given, year);
  // What is done to what, without names, streets and numbers. Two are the same work by the thing, because "send" is in many promises (the verbs of saysWork).
  const plainWords = (text: unknown) => (String(text ?? "").match(/(?<![\p{L}\p{N}])\p{Ll}{4,}/gu) ?? []).filter((w) => !/^(?:will|with|from|that|this|then|them|before|after|about)$/.test(w));
  const things = (words: string[]) => words.filter((w) => !/^(?:write|send|draft|prepare|email|call|find|look|book|order)$/.test(w));
  // One that names no thing in plain words, "Walter will email Teri", is told by its verb as before.
  const sameWork = (a: string[], b: string[]) => (things(a).length && things(b).length ? things(a).some((w) => things(b).includes(w)) : a.some((w) => b.includes(w)));
  const herOwnWords = (line: RawLine) =>
    (input.fromEmail ? citesUser([line], input.agentFullName) : [input.agentFullName, input.agentName, "Me"].includes(line.speaker)) && /\b(?:I|we)(?:['’]ll|\s+will)\b/i.test(line.text);
  for (const f of rawFacts) {
    let section = String(f.section ?? "") as Section;
    const dated = withoutPassing(saidOn(asCalled(String(f.statement ?? "").trim()), eventDay));
    const found = rightDate(dated);
    if (!SECTION_KEYS.includes(section) || found.length < 3) continue;
    const lineIdx = (Array.isArray(f.lines) ? f.lines : [])
      .map((n) => Number(n) - 1)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < input.lines.length);
    const unique = Array.from(new Set(lineIdx)).slice(0, 4);
    if (unique.length === 0) continue;
    if (section === "questions" && later.answered(found, unique, withDays)) {
      answered = true;
      continue;
    }
    const statement = section === "questions" && /\bmeant?\b/.test(found) ? found : later.write(found, unique);
    const fromHer = !input.fromEmail || unique.every((n) => citesUser([input.lines[n]], input.agentFullName));
    // "I will write the offer for 14 Birch Lane", filed as a decision, is the User's promise. Not where the model wrote the promise down as well.
    const moved = section === "decisions" && fromHer && saysWork(statement) && unique.some((n) => herOwnWords(input.lines[n])) && promisedBy(input.agentFullName ?? input.agentName, input.project.client_name, f.subject, statement) && !rawFacts.some((g) => g.section === "next_steps" && Array.isArray(g.lines) && g.lines.some((n) => unique.includes(Number(n) - 1)) && sameWork(plainWords(g.statement), plainWords(statement)));
    if (moved) section = "next_steps";
    const conf = Number(f.confidence);
    const st = f.suggested_task as Record<string, unknown> | undefined;
    const tags = TAGS[section];
    const rawTag = !moved && typeof f.tag === "string" ? f.tag.trim().toLowerCase() : "";
    // A commitment with no clear owner is filed under the client's side, so it never opens a ticket by mistake.
    const said = tags ? tags.find((t) => t.toLowerCase() === rawTag) ?? (section === "next_steps" ? "Other" : null) : null;
    // Only a note by the User or the VA can ask the assistant for work. Nobody else's words open a ticket.
    const request = section === "next_steps" && said === "Request";
    const told = request && !input.writtenBy ? "Other" : said;
    // The model sometimes files the User's own promise under somebody else. Then no work would open for it.
    const own = section === "next_steps" && !request && told !== "User" && fromHer && promisedBy(input.agentFullName ?? input.agentName, input.project.client_name, f.subject, statement);
    // The client's own promise under "Other": the name it is filed under is the client's.
    const theirs = section === "next_steps" && !request && told === "Other" && rawTag === "other" && ofClient(f.subject, input.project.client_name, input.agentName);
    const tag = own ? "User" : theirs ? "Client" : told;
    const subject = own ? (input.agentName ?? input.agentFullName?.split(" ")[0] ?? null) : !request && ["people", "properties", "next_steps"].includes(section) && typeof f.subject === "string" && f.subject.trim() ? asCalled(f.subject.trim()).slice(0, 80) : null;
    // Work for the assistant never hangs on a promise the client made.
    const allowTask = TASK_SECTIONS.includes(section) && !(section === "next_steps" && !isWork(tag));
    // "Next Tuesday" can be two days. Then a person is asked.
    const date = saysNext(found) ? null : dayFor(f.follow_up_date, eventDay);
    const supersedes = typeof f.supersedes_id === "string" && priorIds.has(f.supersedes_id) ? f.supersedes_id : null;
    const changed = f.change_type === "changed";
    const asked = allowTask && st && typeof st.title === "string" && st.title.trim() ? { title: plain(withoutAmount(withoutWeekday(st.title), String(st.description ?? ""))), description: plain(withoutSource(String(st.description ?? "").trim())) } : null;
    const work = `${asked?.title}. ${asked?.description}`;
    const task = asked && { title: later.write(herName(asked.title, input.agentName, work), unique), description: later.write(herName(asked.description, input.agentName, work), unique) };
    const wrote = asked ? `${st?.title}. ${st?.description ?? ""}` : "";
    // A day or an amount that is certainly not as it was said, or a figure in the work that nobody said: the VA looks at the note closely.
    const doubt = found !== dated || daysInDoubt(statement, eventDay, date) || (!!task && daysInDoubt(work, eventDay, date)) || workedOut(statement, given) || (!!task && stillUnsaid(work, given, year).length > 0);
    // What was taken out of the words of the work is not in them any more. The VA looks at the note by itself, and can approve it as it stands.
    const cut = !!task && (takenOut(wrote, given, year).length > 0 || rightDate(wrote) !== wrote);
    facts.push({
      section,
      // The checks above read the words of the model.
      statement: cutWords(section === "questions" ? whichDay(statement, eventDay, unique.map((n) => input.lines[n].text)) : statement, 400),
      lineIdx: unique,
      confidence: Math.min(doubt ? CLOSELY : cut || (section !== "questions" && guessedParty(statement)) ? 0.7 : 1, Number.isFinite(conf) ? Math.max(0, conf) : 0.5),
      change_type: changed ? "changed" : "new",
      changed_from: changed && typeof f.changed_from === "string" && f.changed_from.trim() && f.changed_from.trim().length <= 40 ? f.changed_from.trim() : null,
      // An answer to an earlier question replaces it even though nothing about it "changed".
      supersedes_id: supersedes,
      tag,
      subject,
      follow_up_date: date,
      follow_up_condition:
        typeof f.follow_up_condition === "string" && f.follow_up_condition.trim()
          ? f.follow_up_condition.trim().slice(0, 160)
          : null,
      suggested_task:
        task && st
          ? {
              title: cutTitle(task.title),
              description: forHerToSend({ title: task.title, description: askedFor(task.title, task.description) }, statement, input.agentName, input.project.client_name),
              category: String(st.category ?? "Research").slice(0, 40),
              est_minutes: Number.isFinite(Number(st.est_minutes)) ? Math.max(5, Math.round(Number(st.est_minutes))) : null,
            }
          : tag === "Request" || (own && !attends(statement))
            ? { title: cutTitle(statement.replace(/[.\s]+$/, "")), description: forHerToSend({ title: "", description: statement }, statement, input.agentName, input.project.client_name), category: "Other", est_minutes: null }
            : null,
    });
  }

  // Notes that name no line of the conversation were read by nobody, so this is no finished read. An empty list is one.
  if (rawFacts.length && !facts.length && !answered) throw failed("model", "no note named a line");

  // A phone number that was said for somebody and that no note holds, this conversation's or an earlier one.
  const people = facts.filter((f) => f.section === "people");
  for (const [i, phone] of numbersLeftOut(people, input.lines, [...facts, ...input.priorFacts].filter((f) => f.section !== "questions").map((f) => f.statement), input.agentFullName ?? input.agentName)) {
    const note = people[i];
    const whole = `${note.statement}${/[.!?]$/.test(note.statement) ? "" : "."} ${phone}`;
    if (phone && whole.length <= 400) note.statement = whole;
    else note.confidence = Math.min(CLOSELY, note.confidence);
  }

  const speakers: Record<string, string> = {};
  if (raw?.speakers && typeof raw.speakers === "object") {
    for (const [k, v] of Object.entries(raw.speakers as Record<string, unknown>)) {
      // Only rename generic labels. A label that is already a name must not be replaced by a role.
      if (typeof v === "string" && v.trim() && v.trim() !== k && /^(speaker|note|me|unknown|client|agent)\b/i.test(k) && !/^(speaker|unknown)\b/i.test(v.trim())) speakers[k] = v.trim().slice(0, 40);
    }
  }
  const named = Array.isArray(raw?.settles) ? Array.from(new Set((raw.settles as unknown[]).filter((x): x is string => typeof x === "string"))) : [];
  return {
    facts: trimFacts(onceEach(facts)),
    summary: typeof raw?.summary === "string" ? cutWords(later.write(asDaySaid(withoutClause(rightDate(withoutPassing(asCalled(raw.summary))), guessedParty), eventDay, input.lines.map((l) => l.text))), 600) : "",
    speakers,
    settles: named.filter((id) => priorIds.has(id)).slice(0, 30),
    dropped: named.filter((id) => loose.some((x) => x.id === id)).slice(0, 30),
    deal: raw?.deal === "seller" || raw?.deal === "buyer" ? raw.deal : null,
  };
}

/** A task without the last sentence that says where it came from. The ticket names its conversation already. */
export function withoutSource(text: string): string {
  const m = /(?:^|[.!?]["')]?\s+|\n\s*)(Sources?:\s[^\n]*)$/i.exec(text);
  if (!m) return text;
  const start = text.length - m[1].length;
  // Words after it are part of the task, so then nothing is cut.
  return /[.!?]\s+[A-Z]\w+\s+\w+/.test(m[1]) ? text : text.slice(0, start).trim();
}

/** What stands in front of a verb that tells somebody to do something: the start, a stop, "and", "also", "remember to". */
const TOLD = String.raw`(?:^[\s\-*•\d.)"']*|[.!?;:,]["')]?\s+|\b(?:and|then|also|or|but|please|just|first|afterwards?)\s+|\b(?:remember|sure|need|have|you|asked(?:\s+\S+){0,3})\s+to\s+|\bto\s+(?=(?:confirm|check|text|email|tell|notify)\b))`;
/** "Text Rosa", "tell the buyers". A text message, a call sheet and an email to somebody are things and no order. */
const REACH = "(?:text|email|e-mail|call|phone|message|tell|ask|remind|notify|inform|contact|update|invite|let|send|forward)(?!\\s+(?:to|message|draft|script|sheet|template)\\b)";
/** "Send the time to Rosa", "confirm it with her clients". */
const HAND = "(?:send|text|email|e-mail|forward|deliver|share|confirm|message|check|speak|talk|reply|respond|reach\\s+out|follow\\s+up)(?!\\s+(?:message|draft|script|sheet|template)\\b)";
/** Where the words behind one order end: a stop, or the next thing to do. */
const NEXT_ORDER = /(?<!\b(?:Mrs?|Ms|Dr|St|Ct|Ave|Rd|Ln|Pl|Blvd|Apt|No|[ap]\.m))[.!?;:](?:\s|$)|\n|(?:\b(?:and|then|or|so|but)|,)\s+(?:then\s+|also\s+)?(?:text|email|call|phone|message|tell|ask|remind|notify|contact|update|send|forward|share|confirm|check|draft|write|prepare|pull|find|make|create|build|list|get|note|include|add|report|compile|look|book|request|review|I|she|he|they|we|that|it)\b/i;

/**
 * True when a task tells the assistant to reach the client: "send the confirmation to Tanya and Reggie", "text Rosa the
 * time", "call the Moores". "Draft the confirmation for Tanya and Reggie" and "Call Rosa's lender" do not.
 */
function reachesClient(text: string, first: string | null, client: string): boolean {
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = client.replace(/\([^)]*\)/g, " ").split(/[^\p{L}\p{N}'’-]+/u).filter((w) => /^\p{Lu}/u.test(w) && w !== first && !/^(?:The|Mr|Mrs|Ms|Dr|And|Family)$/.test(w)).map(esc);
  const kin = "(?:[Cc]lient|[Bb]uyer|[Ss]eller|[Cc]ouple)s?(?!\\s+(?:side|agent|lender|attorney|broker|file|card|profile|folder|house|home)s?\\b)";
  const who = [`(?:the|her|his|your|our|my)\\s+${kin}`, ...(names.length ? [`(?:both\\s+)?(?:(?:Mr|Mrs|Ms|Dr)\\.?\\s+)?(?:${names.join("|")})(?!\\s+(?:St|Street|Ct|Court|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Pl|Place|Blvd|Way)\\b)`, `the\\s+(?:(?:${names.join("|")})(?:s|es)|(?:${names.join("|")})\\s+family)`] : [])].join("|");
  // "Send the time back to me for the draft to Rosa" goes to the User.
  const me = first ? `(?:me|${esc(first)})` : "me";
  // "Rosa's lender" is not Rosa.
  const reach = `(?:${who})(?![\\p{L}\\p{N}'’-])`;
  for (const [verb, behind] of [[REACH, `^\\s+${reach}`], [HAND, `^(?:\\s(?:(?!\\bto\\s+${me}\\b)[^])*)?\\s(?:to|with)\\s+${reach}`]]) {
    for (const m of text.matchAll(new RegExp(`(${TOLD})${verb}\\b`, "gimu"))) {
      const at = m.index + m[0].length;
      const rest = text.slice(at);
      const clause = rest.slice(0, NEXT_ORDER.exec(rest)?.index ?? rest.length);
      // "So I can check it and send it to Rosa": then it is the User who sends it.
      const sheDoes = new RegExp(`\\b(?:(?:I|[Ss]he|[Hh]e|[Ww]e${first ? `|${esc(first)}` : ""})(?:['’]ll|\\s+(?:can|will|could|may|should))|(?:for\\s+)?${me}\\s+to)\\s[^.!?;,\\n]*$`, "u");
      if (new RegExp(behind, "u").test(clause) && !sheDoes.test(text.slice(0, m.index + m[1].length))) return true;
    }
  }
  return false;
}

/**
 * The text of a task. Nobody outside hears from the assistant, and one that still tells them to reach the client gets a
 * last sentence: "Prepare it for Dolores to send." Nothing else in it changes.
 * Only the client, whose name is known. Whether "call the county about the permit" and "call the lender about the letter"
 * may stand cannot be told from the words with certainty, so for everybody else outside the rule is in the prompt alone,
 * except where the title itself asks for the draft of a message.
 */
function forHerToSend(task: { title: string; description: string }, statement: string, name: string | null | undefined, client: string): string {
  const first = name?.trim().split(/\s+/)[0] || null;
  if (!reachesClient(task.title, first, client) && !reachesClient(task.description, first, client) && !ordersContact(task.title, task.description)) return cutWords(task.description, 600);
  // "Pat will review it and send it to Harold" says it already. A name counts when it is none of the client's.
  const theirs = client.split(/[^\p{L}'’-]+/u);
  const short = first && first.length > 3 && !theirs.includes(first.slice(0, 3)) ? `|${first.slice(0, 3)}` : "";
  if (first && !theirs.includes(first) && new RegExp(`(?<![\\p{L}\\p{N}])(?:${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${short})\\s+(?:will|can|to)\\s+(?:(?!\\b(?:you|I|then|not|never|nobody)\\b)[^.!?;\\n])*?\\bsend\\s*(?:(?:it|them|this|these)\\b|to\\b|by\\b|[.,;]|$)`, "u").test(task.description)) return cutWords(task.description, 600);
  const last = `Prepare it for ${first ?? "the User"} to send.`;
  // The ticket shows the note where the task has no text, so that stays in front.
  const said = cutWords(task.description || statement, 599 - last.length);
  return said.endsWith(last) ? said : `${said}${!said || /[.!?]["')]?$/.test(said) ? "" : "."} ${last}`.trim();
}

/** The most one conversation may add to a profile. */
const FACT_LIMIT = 60;

/**
 * When the model writes more than the limit, the least important notes go first: nice-to-haves and plain
 * property details, lowest confidence first. Promises, risks, questions and decisions are never trimmed.
 */
function trimFacts(facts: ExtractedFact[]): ExtractedFact[] {
  if (facts.length <= FACT_LIMIT) return facts;
  const expendable = (f: ExtractedFact) => (f.section === "needs" && f.tag === "Nice to have" ? 0 : f.section === "properties" && f.tag === "Detail" ? 1 : f.section === "needs" && !f.tag ? 2 : f.section === "motivation" ? 3 : 9);
  const ranked = facts.map((f, i) => ({ i, e: expendable(f), c: f.confidence })).filter((x) => x.e < 9).sort((a, b) => a.e - b.e || a.c - b.c);
  const drop = new Set(ranked.slice(0, facts.length - FACT_LIMIT).map((x) => x.i));
  return facts.filter((_, i) => !drop.has(i)).slice(0, FACT_LIMIT + 15);
}

/** Reads text message screenshots into "Sender: message" lines. */
export async function transcribeScreenshots(imageUrls: string[]): Promise<string> {
  const raw = (await chatJson([
    {
      role: "system",
      content:
        'You transcribe screenshots of text message or email threads exactly as written. Return JSON: {"messages":[{"sender":"name or Me or Client","time":"as shown or empty","text":"exact message text"}]} in reading order. Do not summarize or correct anything.',
    },
    {
      role: "user",
      content: [
        { type: "text", text: "Transcribe every message in these screenshots, in order." },
        ...imageUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
      ],
    },
  ], undefined, (answer) => Array.isArray((answer as { messages?: unknown } | null)?.messages))) as { messages?: { sender?: string; text?: string }[] };
  const msgs = Array.isArray(raw?.messages) ? raw.messages : [];
  return msgs
    .filter((m) => typeof m.text === "string" && m.text.trim())
    .map((m) => `${(m.sender ?? "Speaker").toString().trim() || "Speaker"}: ${m.text!.trim().replace(/\n+/g, " ")}`)
    .join("\n");
}

function formatMs(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}


/* ------------------------------------------------------------------ */
/* Watches: a condition checked against the live web                    */
/* ------------------------------------------------------------------ */

export interface WatchResult {
  met: boolean;
  /** One or two sentences on what was found, with the figure and its date. */
  summary: string;
  sources: { title: string; url: string }[];
  model: string | null;
}

const WATCH_PROMPT = `You check whether a real estate market condition is currently true, using web search.
Today is {today}.
Rules:
1. Search for current, dated figures from primary or well known sources (for mortgage rates: Freddie Mac, Mortgage News Daily, Bankrate; for listings and prices: the listing portals or the local association).
2. Only answer met=true when a source dated within the last 7 days clearly supports it. If the evidence is old, mixed, or missing, answer met=false and say what you found.
3. The summary states the figure, the source name, and the date of the figure, in at most two sentences. No advice.
4. Never include names of private people in searches.
Return only JSON: {"met": true or false, "summary": "...", "sources": [{"title": "...", "url": "https://..."}]}`;

/** Number of web searches the provider reports for this request. Native search and OpenRouter's own tool report it under different keys. */
function searchCount(usage: unknown, depth = 0): number {
  if (!usage || typeof usage !== "object" || depth > 3) return 0;
  let n = 0;
  for (const [key, value] of Object.entries(usage as Record<string, unknown>)) {
    if (typeof value === "number" && /^(web_search_requests|tool_calls_requested|web_search_count)$/.test(key)) n += value;
    else if (value && typeof value === "object") n += searchCount(value, depth + 1);
  }
  return n;
}

/** Asks a model with live web search whether the condition holds right now. */
export async function checkCondition(condition: string, timezone: string): Promise<WatchResult> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw failed("check of a watch", "OPENROUTER_API_KEY is not set", NOT_SET_UP);
  const configured = (process.env.OPENROUTER_WATCH_MODEL ?? process.env.OPENROUTER_MODEL ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  const model = configured[0] ?? DEFAULT_MODELS[0];
  const messages = [
    { role: "system", content: WATCH_PROMPT.replace("{today}", userDay(new Date(), timezone)) },
    { role: "user", content: `Condition to check: ${condition.slice(0, 500)}` },
  ];
  // The server tool is the current interface. The plugin form is kept as a fallback for accounts or models that reject it.
  const variants: Record<string, unknown>[] = [{ tools: [{ type: "openrouter:web_search", parameters: { max_results: 5 } }] }, { plugins: [{ id: "web", max_results: 5 }] }];
  let lastError = "";
  for (const extra of variants) {
    let res: Response;
    try {
      res = await fetch(`${OPENROUTER()}/chat/completions`, {
        signal: AbortSignal.timeout(90000),
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Notique VA Console" },
        body: JSON.stringify({ model, messages, temperature: 0, ...extra }),
      });
    } catch (err) {
      lastError = (err as Error)?.name === "TimeoutError" ? "The search took too long." : "Could not reach the model.";
      continue;
    }
    const body = await res.json().catch(() => ({}));
    const message = body?.choices?.[0]?.message;
    const content: unknown = message?.content;
    if (!res.ok || typeof content !== "string" || !content.trim()) {
      lastError = body?.error?.message ?? res.statusText ?? "Unknown error";
      if (refused(res.status, lastError)) throw failed("check of a watch", lastError, STOPPED);
      continue;
    }
    const parsed = parseLooseJson(content) as { met?: unknown; summary?: unknown; sources?: unknown } | null;
    if (!parsed || typeof parsed.summary !== "string") {
      lastError = "The model did not return a usable answer.";
      continue;
    }
    const sources: { title: string; url: string }[] = [];
    const push = (title: unknown, url: unknown) => {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url) || sources.some((x) => x.url === url)) return;
      sources.push({ title: typeof title === "string" && title.trim() ? title.trim().slice(0, 140) : new URL(url).hostname, url: url.slice(0, 500) });
    };
    // Prefer the citations the search engine attached over links the model typed out.
    for (const a of Array.isArray(message?.annotations) ? message.annotations : []) push(a?.url_citation?.title, a?.url_citation?.url);
    // Proof that a search really ran: citations attached by the engine, or the search count in the usage report.
    // Links the model typed on its own do not count.
    const searched = sources.length > 0 || searchCount(body?.usage) > 0;
    if (!searched && extra !== variants[variants.length - 1]) {
      lastError = "The model answered without searching.";
      continue;
    }
    for (const x of Array.isArray(parsed.sources) ? parsed.sources : []) push((x as { title?: unknown })?.title, (x as { url?: unknown })?.url);
    if (!searched) return { met: false, summary: `Not confirmed by a live search. ${parsed.summary.trim()}`.slice(0, 600), sources: sources.slice(0, 5), model: typeof body?.model === "string" ? body.model : model };
    return { met: parsed.met === true, summary: parsed.summary.trim().slice(0, 600), sources: sources.slice(0, 5), model: typeof body?.model === "string" ? body.model : model };
  }
  throw failed("check of a watch", lastError, CHECK_FAILED);
}

/** Drafts the note a user could send their client once a watched condition is met. A VA reviews it before delivery. */
export async function draftFollowUp(input: { clientName: string; condition: string; finding: string; note: string | null; facts: string[] }): Promise<string> {
  const raw = (await chatJson([
    {
      role: "system",
      content:
        'You draft a short follow-up message a real estate agent sends to their own client. Use only the verified facts given. Be specific about what changed and why it matters to this client, suggest one next step about that change and nothing else the agent has promised or planned, and keep it under 110 words. No pressure tactics, no promises about the market, and never mention race, religion, national origin, sex, disability, family status, or age. Return JSON: {"message": "..."}',
    },
    { role: "user", content: JSON.stringify({ client: input.clientName, condition_now_true: input.condition, what_we_found: input.finding, why_it_matters: input.note, verified_facts_about_this_deal: input.facts.slice(0, 25) }) },
  ])) as { message?: unknown } | null;
  return typeof raw?.message === "string" ? raw.message.trim().slice(0, 1200) : "";
}


/* ------------------------------------------------------------------ */
/* First drafts for tickets                                             */
/* ------------------------------------------------------------------ */

export interface DraftResult {
  body: string;
  /** Things the VA has to look up or confirm before this can be delivered. */
  gaps: string[];
  sources: { title: string; url: string }[];
  model: string | null;
}

const DRAFT_PROMPT = `You prepare the first draft of a deliverable for a real estate agent. A human assistant will check and finish it before the agent sees it.
Rules:
1. Use only the facts given about this client and deal. A fact marked (unverified) came from AI notes nobody has checked yet: you may use it, and list it in "gaps" as something to confirm. Never invent addresses, prices, listings, names, dates, or numbers. State nothing about a property, a person, or a price that no fact and no line of the request says, not even a small word that sounds likely: a leak is not "small but steady" and a house is not "a single-family home" or "well kept" because it might be. What somebody promised or plans is written as a plan ("I will book the photographer"), never as done ("the photographer is booked"), and a person is called only what a fact calls them, never "his partner" or "her husband" when no fact says it.
2. Where something is needed that you do not have, write a bracketed placeholder in the text, for example [ADD: three comparable sales near Maple St], and list it in "gaps".
3. Write the deliverable itself, ready to edit: an email or message in the agent's voice, a checklist, a comparison outline, a call script, or a short research brief, whichever the request calls for. For research (sales, listings, rules, numbers), write the finished brief the assistant will hand to the agent: headings and rows for the findings, with [ADD: ...] where the assistant must fill in what they look up. Never write a message asking the agent, the client, or anyone else to gather the information.
15. The agent sends every message and makes every call. When the request says to call, text, email, ask, book, or confirm something with the client or anybody else outside, "draft" is the message the agent sends or the script for the agent's own call, and "gaps" never tells the assistant to contact them. Reading a website or calling a public office for a public fact is still the assistant's work.
7. End every email and message with the name given as "signed_by", exactly as it is written there. Never sign with a role such as "agent" or "the agent". When "signed_by" is null, sign with [ADD: your name]. Research carries no signature.
9. Unless the draft is an email or a message, its first line is a short title that names the result, not the task, for example "Three recent sales near 1840 S Field Ct". No date, no "Deliver to" line.
10. The draft holds only what the agent or their client will read. Anything meant for the assistant, such as what to check, how to search, or that something is unverified, goes in "gaps", never in "draft". Neither of the two speaks of "the facts", "the notes", "the request", or "the agent": what is missing is "not known yet", and the agent is called by the name in "signed_by".
8. "gaps" lists only what the assistant can look up or check before the draft goes out. It never holds what the draft itself asks somebody, and never what only the client or somebody else outside can answer. Do not add items from other topics in the deal profile.
4. Plain text. Short paragraphs. No markdown symbols. Under 350 words.
11. When the request is for a text message (it says text, SMS, or text message), "draft" is that message and nothing else, at most four short lines with the signature as the last of them. No headings, no labels, no list, no title. It says only what the request, or the agent in the messages on it, asks to be said. Never add an instruction, a wish, a reason, or a promise in the agent's voice that the agent did not give, and never tell the client their own facts, dates, or plans back, except as rule 12 says. When something is missing, leave it out of the message and put it in "gaps".
5. You may use what the client said about their own household and plans when it explains a requirement, for example a downstairs bedroom for a parent. Never recommend, rank, or rule out a neighborhood, building, or school by who lives there, and never describe an area by race, color, religion, national origin, sex, disability, family status, or age.
16. "brokerage" is the agent's company and "today" is today's date. Never write a placeholder for either, and never list one in "gaps". "today" is only for reckoning: write it nowhere in a message.
12. A message that asks somebody to bring, sign, send, or do something for a meeting, a showing, or another appointment names its day, time, and place exactly as the verified facts give them, so nobody has to ask which one: "Here is what to bring on Sunday, December 27 at 1 PM to 1187 Fenton Street: ...". Use only the parts the facts give, and leave the others out.
13. The day the request is promised for or needed by is when the agent wants this draft. It is never a deadline for the person who reads the message, so it stays out of the text unless the request itself says to ask that person for something by a day. A text that is meant to be passed on is written to the person who finally reads it: "Rosa, you would move out by January 31", never "Rosa moves out by January 31".
14. When "details" begins with a line "Corrected by <name>: ...", "After "...": ..." or "<name> changed the day from ... to ...", that line is newer than the text under it and is the truth. Use its day, time, amount, and names wherever the text under it says otherwise, and write the draft as if the older value had never been said. Do not list the difference in "gaps".
6. No pressure tactics and no promises about the market.
Return only JSON: {"draft": "...", "gaps": ["..."]}`;

/** A draft in which no message is signed with a role: a line that says only "agent" becomes the User's name. */
export const signed = (draft: string, name: string | null | undefined) => draft.replace(/^[ \t]*\[?(?:(?:the|your)[ \t]+)?(?:real estate[ \t]+)?agent\]?[.,]?[ \t]*$/gim, () => name?.trim() || "[ADD: your name]");

/** Drafts a ticket's deliverable from the deal profile. */
export async function draftDeliverable(input: { title: string; description: string; category: string; clientName: string; dealType: string | null; area: string | null; budget: string | null; facts: string[]; thread: string[]; instructions?: string | null; agentName?: string | null; /** Her brokerage and the day it is for her, so neither is a gap. */ company?: string | null; today?: string | null }): Promise<DraftResult> {
  const raw = (await chatJson([
    { role: "system", content: DRAFT_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        request: { title: input.title, details: input.description, category: input.category },
        signed_by: input.agentName ?? null,
        ...(input.company ? { brokerage: input.company } : {}),
        ...(input.today ? { today: input.today } : {}),
        client: { name: input.clientName, ...(input.dealType ? { deal: input.dealType } : {}), area: input.area, budget: input.budget },
        verified_facts: input.facts.slice(0, 40),
        messages_on_this_ticket: input.thread.slice(-8),
        extra_instructions_from_the_assistant: input.instructions ?? null,
      }),
    },
  ])) as { draft?: unknown; gaps?: unknown } | null;
  const given = [input.title, input.description, input.instructions ?? "", input.area ?? "", input.budget ?? "", ...input.facts, ...input.thread].join("\n");
  const written = typeof raw?.draft === "string" ? asNotes(oneName(signed(endsWithHer(raw.draft, input.agentName, input.company), input.agentName), input.agentName, input.category, input)) : "";
  const whole = herPurpose(plainly(written, null), input.agentName);
  const body = onePlace(roomsToFill(onlySaid(whole, given), given)).trim().slice(0, 6000);
  if (!body) throw failed("draft", "the model did not return a draft", DRAFT_FAILED);
  const people = [input.clientName, ...input.facts.filter((f) => f.startsWith("people:"))].join("\n");
  const missing = Array.isArray(raw?.gaps) ? raw.gaps.filter((g): g is string => typeof g === "string" && !!g.trim()) : [];
  // What code knows to be in doubt comes first, so it is never cut off.
  const open = toCheck(missing, body, input.agentName).map((g) => plainly(herContact(g, input.agentName?.trim().split(/\s+/)[0], body, given), input.agentName));
  const doubts = [...[...new Set([whole, ...open].flatMap((x) => takenOut(x, given)).concat(stillUnsaid(body, given)))].map((x) => `No note says “${x}”. Check it.`), ...onlyPromised(body, [...input.facts, ...input.thread, input.instructions ?? ""], input.agentName)];
  const gaps = [...doubts, ...open.map((g) => cutItems(onlyMissing(onlySaid(g, given), input.agentName, people), 400))].slice(0, 10);
  return { body, gaps, sources: [], model: lastModelUsed };
}
