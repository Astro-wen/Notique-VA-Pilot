/** A person changes the password of their own account, and only with the password they have now. */
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/config";
import { passwordProblem } from "@/lib/password";
import { logDetail } from "./log";
import { db } from "./supabase";
import { UUID, type KitHandler, type ServerKit } from "./kit";

const NOT_CHANGED = "The password was not changed. Try again.";

const CHANGED = "user.change_password";

/** Whether this very try, the same words pressed again, changed the password already. Another change of this person is none, and not known counts as no. */
async function changedBy(id: string, tried: string | null): Promise<boolean> {
  if (!tried) return false;
  const res = await db().from("audit_log").select("id").eq("actor_id", id).eq("action", CHANGED).eq("detail->>try", tried).limit(1);
  if (res.error) logDetail("the last password change", res.error);
  return !!res.data?.length;
}

export function passwordHandlers(kit: ServerKit): Record<string, KitHandler> {
  return {
    async changePassword(ctx, args) {
      const p = kit.me(ctx);
      const { current, password, endpoint } = args;
      const tried = typeof args.try === "string" && UUID.test(args.try) ? args.try : null;
      if (typeof current !== "string" || !current) throw new kit.RpcError("Enter your current password.", 403);
      // Used exactly as typed, as everywhere a password is set.
      const problem = passwordProblem(typeof password === "string" ? password : "");
      if (problem) throw new kit.RpcError(problem, 422);

      // The check is a sign in like any other, by a client made for it alone. The shared one must never carry a person's session.
      const own = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const endCheck = () => own.auth.signOut({ scope: "local" }).catch(() => {});
      const check = await own.auth.signInWithPassword({ email: p.email, password: current });
      if (check.error?.status === 429) throw new kit.RpcError("Too many tries. Wait a minute, then try again.", 429);
      if (check.error?.code === "invalid_credentials") {
        // The answer to the first try may be lost: then the new password opens this account already, and that try is on record.
        // Without that record nobody knows who changed it, or the two boxes were swapped. What is certain is said, and no more.
        const changed = await own.auth.signInWithPassword({ email: p.email, password: String(password) });
        if (changed.data.session) await endCheck();
        if (changed.data.user?.id === p.id) {
          if (await changedBy(p.id, tried)) return { ok: true };
          throw new kit.RpcError("This is already your password.", 422);
        }
        throw new kit.RpcError("That is not your current password.", 403);
      }
      if (check.error || check.data.user?.id !== p.id) {
        logDetail("current password not checked", check.error ?? "another account answered");
        throw new kit.RpcError(NOT_CHANGED, 500);
      }
      // Said only now, when it is known to be true.
      if (password === current) {
        await endCheck();
        throw new kit.RpcError("This is the password you have now.", 422);
      }

      // Asked with the session of this screen, so this screen stays signed in. The check's own session ends with the change.
      const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
        method: "PUT",
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY, authorization: `Bearer ${ctx.token ?? ""}`, "content-type": "application/json" },
        body: JSON.stringify({ password }),
      }).catch(() => null);
      if (!res?.ok) {
        await endCheck();
        const said = (await res?.json().catch(() => null)) as { error_code?: string } | null | undefined;
        if (said?.error_code === "weak_password") throw new kit.RpcError("This password is too easy to guess. Choose another one.", 422);
        logDetail("password not changed", `${res?.status ?? "no answer"} ${said?.error_code ?? ""}`);
        throw new kit.RpcError(NOT_CHANGED, 500);
      }
      await kit.audit(p, CHANGED, "profile", p.id, tried ? { try: tried } : undefined);
      // Every other phone is signed out now, a lost one too, so only the one in hand still gets a notice.
      const others = db().from("push_devices").delete().eq("agent_id", p.id);
      const gone = await (typeof endpoint === "string" && endpoint ? others.neq("endpoint", endpoint) : others);
      if (gone.error) logDetail("phones not taken off the list", gone.error);
      return { ok: true };
    },
  };
}
