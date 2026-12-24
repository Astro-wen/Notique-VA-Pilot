import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { ApiError, MAX_UPLOAD_MB, rpc, supabase, uploadProblem } from "@/lib/client/api";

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

test("a request that never arrives says so in one line", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  mock.method(supabase().auth, "getSession", async () => ({ data: { session: null } }));
  await assert.rejects(rpc("x"), (err: unknown) => err instanceof ApiError && err.status === 0 && err.message === "You are offline. Check your connection.");
});
