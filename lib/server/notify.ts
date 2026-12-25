import { logDetail } from "./log";
import { cutWords } from "./work";

/**
 * Outbound messages to users: email through Resend, text through Twilio.
 * Each channel works only when its keys are set in Vercel. Nothing here is called with AI text that a VA has not seen.
 */

export interface Channels {
  email: boolean;
  sms: boolean;
}

export function channels(): Channels {
  return {
    email: !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM,
    sms: !!process.env.TWILIO_ACCOUNT_SID && !!process.env.TWILIO_AUTH_TOKEN && !!process.env.TWILIO_FROM,
  };
}

/** E.164, for example +13105551234. US numbers typed without a country code get +1. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  const only = digits.replace(/\D/g, "");
  if (only.length === 10) return `+1${only}`;
  if (only.length === 11 && only.startsWith("1")) return `+${only}`;
  return null;
}

/** Logs why a message did not go out. Only codes: what the service wrote can hold the address or the number. */
function notSent(what: string, detail: string): Error {
  logDetail(`${what} not sent`, detail);
  return new Error(`The ${what} was not sent.`);
}

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw notSent("email", "RESEND_API_KEY or EMAIL_FROM is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: subject.slice(0, 150), text }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw notSent("email", `refused with ${res.status} ${body?.name ?? ""}`);
  }
}

export async function sendSms(to: string, body: string): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM;
  if (!sid || !token || !from) throw notSent("text", "a TWILIO variable is not set");
  const form = new URLSearchParams({ To: to, Body: body.slice(0, 1500) });
  // TWILIO_FROM is either a phone number or a Messaging Service SID.
  if (from.startsWith("MG")) form.set("MessagingServiceSid", from);
  else form.set("From", from);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  if (!res.ok) {
    const out = await res.json().catch(() => ({}));
    throw notSent("text", `refused with ${res.status}, code ${out?.code ?? "none"}`);
  }
}

/* ---------- Where a message leads ---------- */

export const SITE = () => `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || "notiqueva.vercel.app"}`;

/** Opens the request itself, not the list it is in. */
export const requestLink = (task: { id: string; project_id: string }) => `${SITE()}/agent?project=${task.project_id}&request=${task.id}`;

/** A title as a sentence of its own. */
export const ended = (title: string) => (/[.!?]$/.test(title) ? title : `${title}.`);

/* ---------- The words of the messages ---------- */

// Nobody reads a reply to these texts and emails, so each one ends with the place in Notique where the answer goes.

/** The assistant asked something on a request. The title is a sentence of its own. */
export const questionText = (assistant: string, title: string, link: string) => `${assistant} needs your answer: ${title} Answer in Notique: ${link}`;

/** The same for a plain message. */
const wroteText = (assistant: string, title: string, link: string) => `${assistant} wrote to you about this: ${title} Read it in Notique: ${link}`;
/** That it was cancelled, or that the work on it goes on. */
const didText = (did: string) => (assistant: string, title: string, link: string) => `${assistant} ${did} this request: ${title} See it in Notique: ${link}`;
/** The words for each thing the assistant can do on a request, apart from finishing it. */
export const GIVEN_TEXT = { question: questionText, message: wroteText, cancelled: didText("cancelled"), reopened: didText("reopened") };
/** Something is ready, called by its name. */
export const readyText = (title: string, link: string) => (/\?["'\u201d)]*\s*$/.test(title) ? `Ready in Notique: ${title.trim()} ${link}` : `${title.replace(/[.\s]+$/, "")} is ready in Notique: ${link}`);

/** The files that were delivered, by the name of the newest. more: how many came with it. */
export const filesText = (name: string, more: number, link: string) => (more ? `${name} and ${more === 1 ? "one more file" : `${more} more files`} are ready in Notique: ${link}` : readyText(name, link));

/** That a request is finished, where no file has a name to say. how: "parts" of notes about several clients, see doneWithout. */
export const doneText = (how: "parts" | "words", title: string, link: string): string =>
  how === "parts" ? `Your notes about several clients are filed, each part with its client. See them in Notique: ${link}` : `Your request is done: ${ended(title)} See it in Notique: ${link}`;

/** What the VA wrote for the check-in, when Notique sends it. A text the VA sends from their own phone can be answered there. */
export const checkinText = (message: string, link: string) => `${message}\n\nAnswer in Notique: ${link}`;

/** A line of the brief. One with a question from the VA has it apart: the note in front of it can be cut, the question never. */
export type BriefLine = string | { who: string; note: string; question: string; client: string };

/** A line of the brief that waits for a word from the User. */
const ASKS = /^(?:Can you confirm: |Should .+ do this\? |[^:]+ (?:needs your answer|asks): )/;

/** One line in at most that many characters. A question that is longer by itself stands alone, and whole. */
function briefLine(line: BriefLine, most: number): string {
  const cut = (text: string, max: number) => (text.length > max ? `${cutWords(text, max - 3)}...` : text);
  if (typeof line === "string") return cut(line, most);
  const [lead, end] = [`${line.who} asks: `, `${line.question}${line.client ? ` (${cut(line.client, 60)})` : ""}`];
  const room = most - lead.length - end.length - 1;
  // A few words of a note say nothing.
  return room >= Math.min(line.note.length, 40) ? `${lead}${cut(line.note, room)} ${end}` : `${lead}${end}`;
}

/** The longest text one message can carry, with a little to spare. */
const BRIEF_MAX = 1450;

/** The morning brief. A long line is cut, so a text never loses the link at its end. */
export function briefText(first: string, lines: BriefLine[], link: string): string {
  const [head, foot] = [`Good morning ${first}. ${lines.length === 1 ? "One thing" : `${lines.length} things`} for today:`, `${lines.some((l) => typeof l !== "string" || ASKS.test(l)) ? "Answer in" : "Open"} Notique: ${link}`];
  const at = (most: number) => [head, ...lines.map((l, i) => `${i + 1}. ${briefLine(l, most)}`), foot].join("\n");
  const full = at(200);
  // Two long questions take their room from the other lines.
  return full.length <= BRIEF_MAX ? full : at(200 - Math.ceil((full.length - BRIEF_MAX) / Math.max(1, lines.filter((l) => typeof l === "string").length)));
}

/* ---------- The words of a notice on her phone ---------- */

export type NoticeKind = "question" | "message" | "delivered" | "cancelled" | "reopened" | "notes" | "assistant";

/** What was written, as it was typed, in one line of at most 140 characters. */
export function quoted(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 140 ? `${cutWords(line, 137)}...` : line;
}

/** The title of one notice. count: how many questions wait on the notes of a conversation. */
export function noticeTitle(kind: NoticeKind, who: string, count = 1): string {
  if (kind === "message") return `${who} wrote to you`;
  if (kind === "delivered") return `${who} finished a request`;
  if (kind === "cancelled") return `${who} cancelled a request`;
  if (kind === "reopened") return `${who} is working on this again`;
  if (kind === "assistant") return `${who} is your assistant now`;
  return count === 1 ? `${who} has a question` : `${who} has ${count} questions`;
}

/** Notes about several clients, each part with its client. */
export const FILED = { title: (who: string) => `${who} filed your notes`, body: "Each part is with its client." };

export const ASSISTANT_BODY = "Your clients and requests stay as they are.";

/** One of a kind and several, in the order they are told. */
const COUNTED: [NoticeKind[], string, string][] = [
  [["question", "notes"], "question", "questions"],
  [["delivered"], "finished request", "finished requests"],
  [["message"], "message", "messages"],
  [["cancelled"], "cancelled request", "cancelled requests"],
  [["reopened"], "reopened request", "reopened requests"],
  [["assistant"], "new assistant", "new assistants"],
];

/** Several things in one notice: "3 things from Patrick", "1 question and 2 finished requests." who is null when it was not one person. */
export function severalWords(things: { kind: NoticeKind; count: number }[], who: string | null): { title: string; body: string } {
  const parts = COUNTED.flatMap(([kinds, one, more]) => {
    const n = things.filter((t) => kinds.includes(t.kind)).reduce((sum, t) => sum + t.count, 0);
    return n ? [`${n} ${n === 1 ? one : more}`] : [];
  });
  const all = things.reduce((sum, t) => sum + t.count, 0);
  return { title: `${all} things ${who ? `from ${who}` : "in Notique"}`, body: `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.` };
}

/** A text or an email about more than one request, or about none. */
export const plainText = (title: string, body: string, link: string) => `${title}. ${body} Open Notique: ${link}`;
