import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { MAIL } from "@/lib/server/mail/model";
import { mailEndpoint, mintPracticeToken, ownOrigin, readPracticeToken } from "@/lib/server/mail/token";
import { ConfigError } from "@/lib/server/supabase";

const ENV_NAMES = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "APP_ORIGIN", "VERCEL_ENV", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL", "PORT"];
const before = new Map<string, string | undefined>();
// Made fresh on every run, so no signing key is ever written down.
const KEY = randomBytes(24).toString("hex");

beforeEach(() => {
  for (const name of ENV_NAMES) {
    before.set(name, process.env[name]);
    delete process.env[name];
  }
  process.env.SUPABASE_SECRET_KEY = KEY;
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    const value = before.get(name);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const NOW = new Date("2026-12-24T06:00:00Z");
const WHO = {
  sub: "3f0c2a52-7d1e-4b8a-9c41-0d2f6a7b8c9d",
  email: "jarvis.cole@notique-test.example",
  name: "Jarvis Cole",
  tz: "America/Los_Angeles",
  t0: "2026-12-23T18:00:00.000Z",
};
const IAT = Math.floor(NOW.getTime() / 1000);

/** A token signed the right way around any payload, to try payloads the real mint never writes. */
function signed(payload: Record<string, unknown>, key: string = KEY, purpose = "practice-mail:v1:"): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `pm1.${body}.${createHmac("sha256", key).update(purpose + body).digest("base64url")}`;
}

test("a token gives back the identity it was made for", () => {
  const token = mintPracticeToken(WHO, NOW);
  assert.match(token, /^pm1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(readPracticeToken(token, NOW), { ...WHO, iat: IAT, exp: IAT + 600 });
  assert.equal(MAIL.TOKEN_TTL_SEC, 600);
  // Still good one second before its end.
  assert.notEqual(readPracticeToken(token, new Date(NOW.getTime() + 599000)), null);
});

test("a token with a changed payload fails", () => {
  const [version, payload, sig] = mintPracticeToken(WHO, NOW).split(".");
  const other = Buffer.from(JSON.stringify({ ...WHO, sub: "11111111-2222-4333-8444-555555555555", iat: IAT, exp: IAT + 600 }), "utf8").toString("base64url");
  assert.notEqual(other, payload);
  assert.equal(readPracticeToken(`${version}.${other}.${sig}`, NOW), null);
  // One changed character in the signature fails too.
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  assert.equal(readPracticeToken(`${version}.${payload}.${flipped}`, NOW), null);
});

test("a signature of another length fails without throwing", () => {
  const [version, payload, sig] = mintPracticeToken(WHO, NOW).split(".");
  for (const bad of ["", "AAAA", sig.slice(0, -4), sig + "AAAA", sig + "!!", "not base64 at all"]) {
    assert.doesNotThrow(() => readPracticeToken(`${version}.${payload}.${bad}`, NOW));
    assert.equal(readPracticeToken(`${version}.${payload}.${bad}`, NOW), null, bad);
  }
});

test("anything that is not a practice token fails", () => {
  const [, payload, sig] = mintPracticeToken(WHO, NOW).split(".");
  for (const bad of ["", "pm1", "pm1..", `pm2.${payload}.${sig}`, `${payload}.${sig}`, `pm1.${payload}.${sig}.extra`, `pm1.${payload}`]) {
    assert.equal(readPracticeToken(bad, NOW), null, bad);
  }
  // Signed with the right key, but not JSON, or not an object.
  for (const raw of ["not json", "[1,2]", '"text"', "null"]) {
    const body = Buffer.from(raw, "utf8").toString("base64url");
    const token = `pm1.${body}.${createHmac("sha256", KEY).update(`practice-mail:v1:${body}`).digest("base64url")}`;
    assert.equal(readPracticeToken(token, NOW), null, raw);
  }
});

test("an expired token fails", () => {
  const token = mintPracticeToken(WHO, NOW);
  assert.equal(readPracticeToken(token, new Date(NOW.getTime() + 600000)), null);
  assert.equal(readPracticeToken(token, new Date(NOW.getTime() + 11 * 60000)), null);
});

test("a token whose life is longer than ten minutes fails", () => {
  assert.notEqual(readPracticeToken(signed({ ...WHO, iat: IAT, exp: IAT + 600 }), NOW), null);
  assert.equal(readPracticeToken(signed({ ...WHO, iat: IAT, exp: IAT + 601 }), NOW), null);
  assert.equal(readPracticeToken(signed({ ...WHO, iat: IAT - 86400, exp: IAT + 300 }), NOW), null);
});

test("a token from the future fails", () => {
  // A clock five minutes ahead is tolerated. More is not.
  assert.notEqual(readPracticeToken(signed({ ...WHO, iat: IAT + 300, exp: IAT + 900 }), NOW), null);
  assert.equal(readPracticeToken(signed({ ...WHO, iat: IAT + 301, exp: IAT + 901 }), NOW), null);
  // The connect time may be at most a day ahead.
  const good = { iat: IAT, exp: IAT + 600 };
  assert.notEqual(readPracticeToken(signed({ ...WHO, ...good, t0: new Date(NOW.getTime() + 23 * 3600000).toISOString() }), NOW), null);
  assert.equal(readPracticeToken(signed({ ...WHO, ...good, t0: new Date(NOW.getTime() + 25 * 3600000).toISOString() }), NOW), null);
});

test("every field of the identity is checked", () => {
  const good = { ...WHO, iat: IAT, exp: IAT + 600 };
  assert.notEqual(readPracticeToken(signed(good), NOW), null);
  const bad: Record<string, unknown>[] = [
    { ...good, sub: "not-a-uuid" },
    { ...good, sub: 7 },
    { ...good, email: "jarvis" },
    { ...good, email: "jarvis@notique-test.example OR in:anywhere" },
    { ...good, name: "" },
    { ...good, name: "x".repeat(81) },
    { ...good, tz: "Mars/Olympus" },
    { ...good, tz: "" },
    { ...good, t0: "yesterday" },
    { ...good, t0: 1798000000 },
    { ...good, iat: "now" },
    { ...good, exp: null },
    { ...good, exp: IAT },
  ];
  for (const identity of bad) assert.equal(readPracticeToken(signed(identity), NOW), null, JSON.stringify(identity));
  // The address comes back in lower case, as every address in the mail code is.
  assert.equal(readPracticeToken(signed({ ...good, email: "Jarvis.Cole@Notique-Test.Example" }), NOW)?.email, WHO.email);
});

test("a signature made for another purpose or with another key fails", () => {
  const good = { ...WHO, iat: IAT, exp: IAT + 600 };
  assert.equal(readPracticeToken(signed(good, KEY, "stt:"), NOW), null);
  assert.equal(readPracticeToken(signed(good, KEY, ""), NOW), null);
  assert.equal(readPracticeToken(signed(good, randomBytes(24).toString("hex")), NOW), null);
});

test("with no signing key, mint throws and read gives null", () => {
  const token = mintPracticeToken(WHO, NOW);
  for (const empty of [undefined, ""]) {
    if (empty === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = empty;
    assert.throws(() => mintPracticeToken(WHO, NOW), ConfigError);
    assert.equal(readPracticeToken(token, NOW), null);
    // An empty key is never used, so a token signed with one is worth nothing.
    assert.equal(readPracticeToken(signed({ ...WHO, iat: IAT, exp: IAT + 600 }, ""), NOW), null);
  }
});

test("the older name of the server key works too", () => {
  delete process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = KEY;
  assert.deepEqual(readPracticeToken(mintPracticeToken(WHO, NOW), NOW), { ...WHO, iat: IAT, exp: IAT + 600 });
});

test("ownOrigin: APP_ORIGIN first, then Vercel production, then the Vercel deployment, then this machine", () => {
  assert.equal(ownOrigin(), "http://127.0.0.1:3000");
  process.env.PORT = "3111";
  assert.equal(ownOrigin(), "http://127.0.0.1:3111");

  process.env.VERCEL_URL = "notique-preview-abc.vercel.app";
  assert.equal(ownOrigin(), "https://notique-preview-abc.vercel.app");

  // The production address counts only on a production deployment.
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "notique.example";
  process.env.VERCEL_ENV = "preview";
  assert.equal(ownOrigin(), "https://notique-preview-abc.vercel.app");
  process.env.VERCEL_ENV = "production";
  assert.equal(ownOrigin(), "https://notique.example");

  process.env.APP_ORIGIN = "https://app.notique.example//";
  assert.equal(ownOrigin(), "https://app.notique.example");
  process.env.APP_ORIGIN = "   ";
  assert.equal(ownOrigin(), "https://notique.example");
});

test("mailEndpoint points the practice mailbox at this app and signs in as the user", () => {
  process.env.PORT = "3111";
  const { url, token } = mailEndpoint(
    { provider: "practice", address: WHO.email, connected_at: WHO.t0 },
    { id: WHO.sub, name: WHO.name, timezone: WHO.tz },
  );
  assert.equal(url, "http://127.0.0.1:3111/api/mcp/practice-mail");
  // The token travels in a header. It is never part of the address.
  assert.ok(!url.includes(token) && !url.includes("?"));
  const identity = readPracticeToken(token);
  assert.ok(identity);
  assert.deepEqual({ sub: identity.sub, email: identity.email, name: identity.name, tz: identity.tz, t0: identity.t0 }, WHO);
  assert.equal(identity.exp - identity.iat, 600);
});

test("mailEndpoint refuses a provider it does not know", () => {
  assert.throws(
    () => mailEndpoint({ provider: "gmail", address: WHO.email, connected_at: WHO.t0 }, { id: WHO.sub, name: WHO.name, timezone: WHO.tz }),
    /Unknown mailbox provider/,
  );
});
