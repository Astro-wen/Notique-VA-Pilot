import { createHmac, timingSafeEqual } from "node:crypto";
import { ConfigError } from "../supabase";
import { MAIL, normalizeEmail } from "./model";
import type { PracticeIdentity } from "./model";

const VERSION = "pm1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The server's own secret signs the token, so there is no new secret to keep. Null when the server has none. */
function signingKey(): string | null {
  // An empty key is never used: anyone could sign with it.
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
}

function signature(payload: string, key: string): Buffer {
  // The purpose prefix keeps this token from ever being replayed as another kind the same key signs.
  return createHmac("sha256", key).update(`practice-mail:v1:${payload}`).digest();
}

function knownZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** A signed bearer token for the practice mailbox. Made fresh for every pass of a check. Never stored. */
export function mintPracticeToken(identity: Omit<PracticeIdentity, "iat" | "exp">, now: Date = new Date()): string {
  const key = signingKey();
  if (!key) {
    throw new ConfigError("The server is missing SUPABASE_SECRET_KEY. Add it in Vercel project settings, then redeploy.");
  }
  const iat = Math.floor(now.getTime() / 1000);
  const full: PracticeIdentity = {
    sub: identity.sub,
    email: identity.email,
    name: identity.name,
    tz: identity.tz,
    t0: identity.t0,
    iat,
    exp: iat + MAIL.TOKEN_TTL_SEC,
  };
  const payload = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  return `${VERSION}.${payload}.${signature(payload, key).toString("base64url")}`;
}

/** The identity inside a valid token, or null. */
export function readPracticeToken(token: string, now: Date = new Date()): PracticeIdentity | null {
  const key = signingKey();
  if (!key || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const [, payload, sent] = parts;

  const given = Buffer.from(sent, "base64url");
  // The decoder skips characters it does not know, so a signature must also read back as it was written.
  if (given.toString("base64url") !== sent) return null;
  const expected = signature(payload, key);
  // timingSafeEqual throws on unequal lengths. A wrong length is simply a wrong signature.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { sub, email, name, tz, t0, iat, exp } = raw as Record<string, unknown>;

  if (typeof sub !== "string" || !UUID.test(sub)) return null;
  const address = normalizeEmail(email);
  if (!address) return null;
  if (typeof name !== "string" || name.length < 1 || name.length > 80) return null;
  if (typeof tz !== "string" || tz.length < 1 || tz.length > 64 || !knownZone(tz)) return null;
  if (typeof t0 !== "string") return null;
  const connected = Date.parse(t0);
  if (Number.isNaN(connected) || connected > now.getTime() + 86400000) return null;
  if (typeof iat !== "number" || typeof exp !== "number" || !Number.isFinite(iat) || !Number.isFinite(exp)) return null;
  const nowSec = now.getTime() / 1000;
  if (exp <= nowSec) return null;
  // Five minutes of grace for a clock that runs ahead.
  if (iat > nowSec + 300) return null;
  if (exp <= iat || exp - iat > MAIL.TOKEN_TTL_SEC) return null;

  return { sub, email: address, name, tz, t0, iat, exp };
}

/** This app's own origin, for calling its own practice route. */
export function ownOrigin(): string {
  // The request's Host header is never used here, so a forged Host cannot make the server send a token elsewhere.
  const set = (process.env.APP_ORIGIN || "").trim().replace(/\/+$/, "");
  if (set) return set;
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  // A local run. Next sets PORT in the server process.
  return `http://127.0.0.1:${process.env.PORT || 3000}`;
}

/** Where a mailbox lives and how to sign in to it. The only place that knows a mail server address. */
export function mailEndpoint(
  mailbox: { provider: string; address: string; connected_at: string },
  user: { id: string; name: string; timezone: string },
): { url: string; token: string } {
  if (mailbox.provider === "practice") {
    return {
      url: `${ownOrigin()}/api/mcp/practice-mail`,
      token: mintPracticeToken({
        sub: user.id,
        email: mailbox.address,
        name: user.name,
        tz: user.timezone,
        t0: mailbox.connected_at,
      }),
    };
  }
  throw new Error("Unknown mailbox provider");
}
