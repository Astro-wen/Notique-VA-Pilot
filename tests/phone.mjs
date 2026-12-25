import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

/**
 * A phone that turned notices on, with keys made here. read opens what the push service would hand to it (RFC 8291),
 * so a test sees the words that she sees.
 * @param {string} [host]
 */
export function makePhone(host = "web.push.apple.com") {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint: `https://${host}/${randomBytes(12).toString("base64url")}`,
    p256dh: pair.getPublicKey("base64url"),
    auth: auth.toString("base64url"),
    /** @param {Uint8Array} sent */
    read(sent) {
      const body = Buffer.from(sent);
      const [salt, length] = [body.subarray(0, 16), body[20]];
      const theirs = body.subarray(21, 21 + length);
      const info = (/** @type {string} */ name) => Buffer.from(`Content-Encoding: ${name}\0`);
      const first = Buffer.from(hkdfSync("sha256", pair.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), pair.getPublicKey(), theirs]), 32));
      const key = Buffer.from(hkdfSync("sha256", first, salt, info("aes128gcm"), 16));
      const nonce = Buffer.from(hkdfSync("sha256", first, salt, info("nonce"), 12));
      const coded = body.subarray(21 + length);
      const open = createDecipheriv("aes-128-gcm", key, nonce);
      open.setAuthTag(coded.subarray(-16));
      const plain = Buffer.concat([open.update(coded.subarray(0, -16)), open.final()]);
      // The last byte that is not 0 marks the end of the words.
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"));
    },
  };
}

/** The private key of a site, as VAPID_PRIVATE_KEY holds it. */
export function makeSiteKey() {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  // A key may begin with a zero byte, which createECDH leaves out.
  return Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32).toString("base64url");
}
