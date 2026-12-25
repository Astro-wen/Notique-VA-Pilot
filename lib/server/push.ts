import { createECDH } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { logDetail } from "./log";

/**
 * A notice to the phones on which a User turned notices on (web push). web-push encrypts and signs, the request itself
 * is sent here. The address of a phone works like an address: it is never logged and never sent to a screen.
 */

export interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What a phone shows, and what a tap opens. */
export interface PushMessage {
  title: string;
  body: string;
  /** A full https address. */
  navigate: string;
  /** A newer notice with the same tag takes the place of the older one. */
  tag: string;
}

/** ok: the push service took it. gone: this phone has no notices any more. */
export type PushAnswer = "ok" | "gone" | "failed";

const privateKey = () => (process.env.VAPID_PRIVATE_KEY ?? "").trim();

/** The public key a phone needs to turn notices on, made from the private one. Null while notices are not set up. */
export function pushKey(): string | null {
  const key = privateKey();
  if (!key) return null;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(Buffer.from(key, "base64url"));
    return pair.getPublicKey("base64url");
  } catch {
    logDetail("configuration", "VAPID_PRIVATE_KEY is not a key");
    return null;
  }
}

/** Apple, Google, Mozilla and Microsoft. Nobody can make this server call any other address. */
const SERVICES = ["push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com", "notify.windows.com"];

function knownService(endpoint: string): boolean {
  if (endpoint.length > 2000 || !URL.canParse(endpoint)) return false;
  const url = new URL(endpoint);
  return url.protocol === "https:" && !url.port && !url.username && !url.password && SERVICES.some((s) => url.hostname === s || url.hostname.endsWith(`.${s}`));
}

const bytes = (v: unknown) => (typeof v === "string" && v.length <= 200 ? Buffer.from(v, "base64url") : Buffer.alloc(0));

/** What a browser sent as its subscription, or null when it is none of a known push service. */
export function deviceFrom(args: { endpoint?: unknown; p256dh?: unknown; auth?: unknown }): Device | null {
  const [point, secret] = [bytes(args.p256dh), bytes(args.auth)];
  if (typeof args.endpoint !== "string" || !knownService(args.endpoint) || point.length !== 65 || point[0] !== 4 || secret.length !== 16) return null;
  return { endpoint: args.endpoint, p256dh: point.toString("base64url"), auth: secret.toString("base64url") };
}

/** How long the push service keeps it for a phone that is off. */
const KEPT_SECONDS = 2 * 24 * 3600;
const TIMEOUT_MS = 10000;

async function once(device: Device, message: PushMessage, subject: string): Promise<PushAnswer | "again"> {
  const publicKey = pushKey();
  if (!publicKey || !knownService(device.endpoint)) return "failed";
  let request: ReturnType<typeof generateRequestDetails>;
  try {
    // Apple's declarative form. A newer iPhone shows it even without the service worker, which reads the same.
    request = generateRequestDetails({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify({ web_push: 8030, notification: message }), {
      vapidDetails: { subject, publicKey, privateKey: privateKey() },
      TTL: KEPT_SECONDS,
      urgency: "high",
    });
  } catch {
    logDetail("notice not sent", "it could not be encrypted for this phone");
    return "failed";
  }
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => name !== "Content-Length").map(([name, value]) => [name, String(value)]));
  let status: number;
  try {
    const res = await fetch(device.endpoint, { method: "POST", headers, body: new Uint8Array(request.body), redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = res.status;
    await res.body?.cancel().catch(() => {});
  } catch (err) {
    logDetail("notice not sent", `no answer from the push service, ${(err as Error)?.name ?? "error"}`);
    return "again";
  }
  if (status >= 200 && status < 300) return "ok";
  logDetail("notice not sent", `refused with ${status}`);
  if (status === 404 || status === 410) return "gone";
  return status === 429 || status >= 500 ? "again" : "failed";
}

/** How long to wait before the one more try. */
const AGAIN_MS = 10000;

/** Sends to one phone. A push service that is busy or does not answer is tried once more. */
export async function sendPush(device: Device, message: PushMessage, subject: string, againMs = AGAIN_MS): Promise<PushAnswer> {
  const first = await once(device, message, subject);
  if (first !== "again") return first;
  await new Promise((done) => setTimeout(done, againMs));
  const second = await once(device, message, subject);
  return second === "again" ? "failed" : second;
}
