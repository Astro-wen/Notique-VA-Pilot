"use client";
import { ApiError } from "@/lib/client/api";
import { Button } from "./ui";

/** Why no client was made: there is one with this name. */
export interface Taken {
  message: string;
  client: { id: string; client_name: string };
}

/** The client the server found under a name, when that is why it made no new one. */
export const takenBy = (err: unknown): Taken | null => (err instanceof ApiError && err.client ? { message: err.message, client: err.client } : null);

/** Stands under the name field, with the way to that client. Without `onPick` it only says so. */
export function NameTaken({ taken, verb, onPick }: { taken: Taken | null; verb: "Open" | "Use"; onPick?: (client: Taken["client"]) => void }) {
  if (!taken) return null;
  return (
    <div className="mt-1.5 space-y-2" role="alert">
      <p className="text-[13px] text-bad [overflow-wrap:anywhere] pointer-coarse:text-sm">{taken.message}</p>
      {onPick ? (
        <Button size="sm" className="max-w-full" onClick={() => onPick(taken.client)}>
          <span className="truncate">
            {verb} {taken.client.client_name}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
