import type { Profile, Project } from "@/lib/types";
import type { RawLine } from "./pipeline";
import type { Ctx } from "./rpc";

/** The shape of every record id. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What rpc.ts lends to modules that live outside it. Built once in rpc.ts. */
export interface ServerKit {
  RpcError: new (message: string, status?: number) => Error;
  me(ctx: Ctx): Profile;
  staff(ctx: Ctx): Profile;
  assertAgentAccess(p: Profile, agentId: string): Promise<void>;
  loadProject(p: Profile, projectId: unknown): Promise<Project>;
  audit(p: Profile | null, action: string, type: string, id: string, detail?: unknown): Promise<void>;
  insertLines(eventId: string, lines: RawLine[]): Promise<void>;
  runExtraction(eventId: string): Promise<void>;
  failEvent(eventId: string, err: unknown): Promise<void>;
  /** Runs work after the response is sent. Never throws. Errors are logged with console.error. */
  background(work: () => Promise<void>): void;
}

export type KitHandler = (ctx: Ctx, args: Record<string, unknown>) => Promise<unknown>;
