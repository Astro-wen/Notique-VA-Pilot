"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { useSession } from "../Session";
import { Button, Card, Fold } from "../ui";

/** Says once that somebody else is her assistant now. That she has read it is kept with the account, so it shows on no other phone either. */
export function NewAssistantCard({ shown }: { /** For staff who look at her page: who is news to her, if anybody. There is nothing to press then. */ shown?: { name?: string } }) {
  const { me, refresh } = useSession();
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const name = shown ? shown.name : me?.new_assistant;
  async function gotIt() {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await rpc("seenAssistant");
      setRead(true);
      void refresh();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Fold open={!!name && !read}>
      <div className="pb-5">
        <Card className="p-4">
          <h2 className="text-read-lg font-semibold [overflow-wrap:anywhere]">{name} is your assistant now.</h2>
          <p className="mt-1 text-read text-ink-2">Your clients, notes and files are all here.</p>
          {shown ? null : (
            <Button size="sm" className="mt-3 pointer-coarse:!h-11" busy={busy} onClick={() => void gotIt()}>
              Got it
            </Button>
          )}
          {failed ? (
            <p role="alert" className="mt-2 text-read-sm text-bad">
              {failed}
            </p>
          ) : null}
        </Card>
      </div>
    </Fold>
  );
}
