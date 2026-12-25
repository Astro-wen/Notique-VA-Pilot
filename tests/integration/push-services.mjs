// Loaded into the app of a test run with NODE_OPTIONS, before the app itself. It stands in for the push services: what
// the app sends them goes into a file, one line each, and what they answer is read from another. The app has no switch
// for this, and everything else it fetches goes out as always.
import fs from "node:fs";

const HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|notify\.windows\.com)$/;
const { PUSH_SENT, PUSH_ANSWER } = process.env;
const real = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!HOSTS.test(url.hostname)) return real(input, init);
  fs.appendFileSync(PUSH_SENT, `${JSON.stringify({ url: url.href, headers: init.headers, body: Buffer.from(init.body).toString("base64") })}\n`);
  return new Response(null, { status: Number(fs.readFileSync(PUSH_ANSWER, "utf8")) });
};
