import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { ApiError, MAX_UPLOAD_MB, SEND_MS, rpc, supabase, uploadProblem } from "@/lib/client/api";

const MB = 1024 * 1024;
const file = (name: string, size: number, type = "") => ({ name, size, type }) as File;

test("a file that is too big says its size, the limit and what to do", () => {
  const most = `The most is ${MAX_UPLOAD_MB} MB.`;
  assert.equal(uploadProblem(file("call.wav", 80 * MB, "audio/wav")), `"call.wav" is 80 MB. ${most} Save it as an M4A.`);
  assert.equal(uploadProblem(file("call.m4a", 80 * MB, "audio/mp4")), `"call.m4a" is 80 MB. ${most} Split it into two parts.`);
  assert.equal(uploadProblem(file("plans.pdf", 80 * MB)), `"plans.pdf" is 80 MB. ${most}`);
  assert.equal(uploadProblem(file("plans.pdf", MAX_UPLOAD_MB * MB + 1)), `"plans.pdf" is ${MAX_UPLOAD_MB + 1} MB. ${most}`);
  assert.equal(uploadProblem(file("plans.pdf", MAX_UPLOAD_MB * MB)), null);
  assert.equal(uploadProblem(file("empty.pdf", 0)), '"empty.pdf" is empty.');
});

test("a call made while the page closes leaves at once, with the token in memory", async () => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "u1", exp: Math.floor(Date.now() / 1000) + 3600 })}.${Buffer.from("x").toString("base64url")}`;
  const sent: RequestInit[] = [];
  mock.method(globalThis, "fetch", async (url: string | URL | Request, init: RequestInit) => {
    if (String(url).endsWith("/user")) return Response.json({ id: "u1", aud: "authenticated" });
    sent.push(init);
    return Response.json({ data: "ok" });
  });
  await supabase().auth.setSession({ access_token: token, refresh_token: "r" });

  const answer = rpc("dismissTask", { task_id: "t1" }, { keepalive: true });
  // Nothing was awaited here, so the request is already out.
  assert.equal(sent.length, 1);
  assert.equal(sent[0].keepalive, true);
  assert.equal((sent[0].headers as Record<string, string>).authorization, `Bearer ${token}`);
  assert.equal(await answer, "ok");

  await rpc("dismissTask", { task_id: "t1" });
  assert.equal(sent[1].keepalive, false);

  await supabase().auth.signOut({ scope: "local" });
  await rpc("dismissTask", { task_id: "t1" }, { keepalive: true });
  assert.equal((sent.at(-1)!.headers as Record<string, string>).authorization, undefined);
});

test("an hour away and no signal: nothing goes without a session, and the first call after the signal is back renews it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  /** Lets time pass until this is answered: the library tries a renewal for half a minute by itself. */
  const passing = async <T,>(work: Promise<T>): Promise<T | Error> => {
    let end: { value: T | Error } | null = null;
    work.then((value) => (end = { value }), (err: Error) => (end = { value: err }));
    for (let i = 0; i < 600 && !end; i += 1) {
      await new Promise((done) => setImmediate(done));
      t.mock.timers.tick(100);
    }
    return end!.value;
  };
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (sub: string) => `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.${part("x")}`;
  let there: "none" | "yes" | "refused" = "yes";
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    const path = new URL(String(url), "http://app.invalid").pathname;
    calls.push(path);
    if (there === "none") throw new TypeError("Failed to fetch");
    if (path.endsWith("/user")) return Response.json({ id: "u1", aud: "authenticated" });
    if (path.endsWith("/token")) return there === "yes" ? Response.json({ access_token: token("u1"), refresh_token: "r2", token_type: "bearer", expires_in: 3600, user: { id: "u1", aud: "authenticated" } }) : Response.json({ error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }, { status: 400 });
    return Response.json({ data: "ok" });
  });
  const auth = supabase().auth as unknown as { lastRefreshFailure: unknown; storage: { getItem: (k: string) => Promise<string>; setItem: (k: string, v: string) => Promise<void> }; storageKey: string };
  assert.ok("lastRefreshFailure" in auth, "the library still remembers a failed renewal under this name");
  await supabase().auth.setSession({ access_token: token("u1"), refresh_token: "r" });
  const old = async () => auth.storage.setItem(auth.storageKey, JSON.stringify({ ...JSON.parse(await auth.storage.getItem(auth.storageKey)), expires_at: Math.floor(Date.now() / 1000) - 60 }));

  await old();
  there = "none";
  calls.length = 0;
  const cut = await passing(rpc("me"));
  assert.ok(cut instanceof ApiError && cut.status === 0 && cut.message === "You are offline. Check your connection.");
  assert.equal(calls.includes("/api/rpc"), false);
  // At once the failure still counts, so a page full of calls does not ask again for each.
  calls.length = 0;
  assert.ok((await passing(rpc("me"))) instanceof ApiError);
  assert.equal(calls.length, 0);
  there = "yes";
  t.mock.timers.tick(5000);
  assert.equal(await passing(rpc("me")), "ok");

  // A renewal that is refused ends the session. The server is asked and says so.
  await old();
  there = "refused";
  calls.length = 0;
  await passing(rpc("me"));
  assert.ok(calls.includes("/api/rpc"));
  assert.equal((await supabase().auth.getSession()).data.session, null);
});

test("a call with a limit gives up on a dead connection, and one without waits", async (t) => {
  t.mock.method(supabase().auth, "getSession", async () => ({ data: { session: null }, error: null }));
  let answer = (init: RequestInit) => new Promise<Response>((_, no) => init.signal?.addEventListener("abort", () => no(init.signal!.reason)));
  t.mock.method(globalThis, "fetch", (_: string, init: RequestInit) => answer(init));
  const offline = (err: unknown) => err instanceof ApiError && err.status === 0 && err.message === "You are offline. Check your connection.";
  // Something has to keep the test alive while nothing else is under way.
  const alive = setInterval(() => {}, 10);
  // The connection may be fine and only the answer late, so nobody is called offline.
  const slow = (err: unknown) => err instanceof ApiError && err.status === 0 && err.message === "This is taking too long. Try again.";
  await assert.rejects(rpc("createEvent", {}, { limitMs: 20 }), slow);
  assert.equal(await Promise.race([rpc("redraftTask").catch(() => "gave up"), new Promise((done) => setTimeout(done, 60, "waits"))]), "waits");
  clearInterval(alive);
  // The first half of an answer is no answer.
  answer = async () => new Response('{"data":', { status: 200 });
  await assert.rejects(rpc("createEvent"), offline);
  await assert.rejects(rpc("createEvent", {}, { limitMs: 5000 }), offline);
  answer = async (init) => (await new Promise((done) => init.signal?.addEventListener("abort", done)), new Response('{"data":', { status: 200 }));
  const awake = setInterval(() => {}, 10);
  await assert.rejects(rpc("createEvent", {}, { limitMs: 20 }), slow);
  clearInterval(awake);
  answer = async () => new Response("<html>", { status: 502 });
  await assert.rejects(rpc("createEvent"), (err: unknown) => err instanceof ApiError && err.status === 502);
});

test("a form waits longer for a long transcript, so that it arrives on a weak line", async (t) => {
  t.mock.method(supabase().auth, "getSession", async () => ({ data: { session: null }, error: null }));
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: "ok" }));
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => (limits.push(ms), new AbortController().signal));
  for (const text of ["Yes", "x".repeat(150_000), "\u00e9".repeat(150_000)]) await rpc("createEvent", { text }, { limitMs: SEND_MS });
  await rpc("createEvent", { text: "x".repeat(150_000) });
  assert.equal(limits.length, 3);
  assert.ok(limits[0] < SEND_MS + 100);
  // 4,000 bytes a second need 38 seconds for the second one.
  assert.ok(limits[1] > 100_000 && limits[1] < 110_000);
  assert.ok(limits[2] > 175_000);
});

test("a request that never arrives says so in one line", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  mock.method(supabase().auth, "getSession", async () => ({ data: { session: null } }));
  await assert.rejects(rpc("x"), (err: unknown) => err instanceof ApiError && err.status === 0 && err.message === "You are offline. Check your connection.");
});
