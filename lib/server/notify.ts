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

/* ---------- The words of the messages ---------- */

// Nobody reads a reply to these texts and emails, so each one ends with the place in Notique where the answer goes.

/** The assistant asked something on a request. The title is a sentence of its own. */
export const questionText = (assistant: string, title: string, link: string) => `${assistant} needs your answer: ${title} Answer in Notique: ${link}`;

export const readyText = (title: string, link: string) => `${title.replace(/[.\s]+$/, "")} is ready in Notique: ${link}`;

/** What the VA wrote for the check-in, when Notique sends it. A text the VA sends from their own phone can be answered there. */
export const checkinText = (message: string, link: string) => `${message}\n\nAnswer in Notique: ${link}`;

/** A line of the brief that waits for a word from the User. */
const ASKS = /^(?:Can you confirm: |Should .+ do this\? |.+ needs your answer: )/;

/** The morning brief. A long line is cut, so a text never loses the link at its end. */
export const briefText = (first: string, lines: string[], link: string) =>
  [
    `Good morning ${first}. ${lines.length === 1 ? "One thing" : `${lines.length} things`} for today:`,
    ...lines.map((l, i) => `${i + 1}. ${l.length > 200 ? `${cutWords(l, 197)}...` : l}`),
    `${lines.some((l) => ASKS.test(l)) ? "Answer in" : "Open"} Notique: ${link}`,
  ].join("\n");
