import { after } from "next/server";
import { db, ConfigError } from "@/lib/server/supabase";
import { handlers, PUBLIC_FUNCTIONS, RpcError, type Ctx } from "@/lib/server/rpc";
import { PipelineError } from "@/lib/server/pipeline";
import { logDetail } from "@/lib/server/log";
import { notiqueContact } from "@/lib/server/site";
import { askContact } from "@/lib/client/contact";
import { markSeen } from "@/lib/server/seen";
import { isClosed } from "@/lib/server/closed";
import type { Profile } from "@/lib/types";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const DID_NOT_WORK = "That did not work. Try again in a moment.";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  let fn = "";
  try {
    const body = (await request.json().catch(() => null)) as { fn?: unknown; args?: unknown } | null;
    fn = typeof body?.fn === "string" ? body.fn : "";
    const handler = Object.prototype.hasOwnProperty.call(handlers, fn) ? handlers[fn] : null;
    if (!handler) return json({ error: DID_NOT_WORK }, 404);
    const args = body?.args && typeof body.args === "object" ? body.args : {};

    const ctx: Ctx = { profile: null };
    const header = request.headers.get("authorization") ?? "";
    const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    // Nobody can be looked up right now. That is no refusal, so nobody is told that their account is missing.
    let down: unknown = null;
    if (token) {
      const res = await db().auth.getUser(token);
      if (res.data?.user) {
        const row = await db().from("profiles").select("*").eq("id", res.data.user.id).maybeSingle();
        down = row.error;
        ctx.profile = (row.data as Profile | null) ?? null;
        ctx.token = token;
      } else if (res.error && (!res.error.status || res.error.status >= 500 || res.error.status === 429)) down = res.error;
    }
    if (down && !PUBLIC_FUNCTIONS.has(fn)) {
      logDetail("who is asking", down);
      return json({ error: DID_NOT_WORK }, 503);
    }
    const closed = isClosed(ctx.profile);
    if (closed) ctx.profile = null;
    if (!PUBLIC_FUNCTIONS.has(fn) && !ctx.profile) {
      if (closed) return json({ error: `This account is closed. ${askContact(await notiqueContact().catch(() => null))}`, code: "closed" }, 401);
      return json({ error: token ? `This account is not ready yet. ${askContact(await notiqueContact().catch(() => null))}` : "Please sign in again." }, 401);
    }
    const person = ctx.profile;
    if (person) after(() => markSeen(person));
    const data = await handler(ctx, args);
    return json({ data: data ?? null });
  } catch (err) {
    if (err instanceof RpcError) return json({ error: err.message, ...(err.client ? { client: err.client } : {}) }, err.status);
    if (err instanceof ConfigError) return json({ error: err.message }, 503);
    if (err instanceof PipelineError) return json({ error: err.message }, 502);
    console.error("rpc failed", fn, err);
    return json({ error: DID_NOT_WORK }, 500);
  }
}
