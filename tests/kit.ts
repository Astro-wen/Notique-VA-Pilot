/* What the tests that stand in for the server share: its refusals, the people and the client cards. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ServerKit } from "@/lib/server/kit";
import type { Profile, Project } from "@/lib/types";

export class FakeRpcError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function person(name: string, email: string, role: Profile["role"], timezone: string): Profile {
  return { id: randomUUID(), email, name, role, company: null, timezone, onboarded_at: null, created_at: "2026-12-01T00:00:00.000Z" };
}

export function card(owner: Profile, clientName: string, archivedAt: string | null = null): Project {
  return { id: randomUUID(), agent_id: owner.id, client_name: clientName, deal_type: "buyer", area: null, budget: null, created_at: "2026-12-01T00:00:00.000Z", archived_at: archivedAt, is_own: false };
}

export async function refused(work: Promise<unknown>, status: number, message: string): Promise<void> {
  await assert.rejects(work, (err: unknown) => {
    assert.ok(err instanceof FakeRpcError, `expected a refusal, got ${String(err)}`);
    assert.equal(err.message, message);
    assert.equal(err.status, status);
    return true;
  });
}

/** The part of the kit that only looks at who is signed in. */
export const signedIn: Pick<ServerKit, "RpcError" | "me" | "staff"> = {
  RpcError: FakeRpcError,
  me(ctx) {
    if (!ctx.profile) throw new FakeRpcError("Please sign in again.", 401);
    return ctx.profile;
  },
  staff(ctx) {
    const p = signedIn.me(ctx);
    if (p.role === "agent") throw new FakeRpcError("This action is only available to the VA team.", 403);
    return p;
  },
};
