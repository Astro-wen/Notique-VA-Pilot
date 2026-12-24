"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { otherZone, zoneName } from "@/lib/client/zones";
import type { MeResult } from "@/lib/types";
import { useSession } from "../Session";
import { Button, Card, Fold } from "../ui";

/** Said by the server once it can keep an answer. Without it there is nothing to ask: the answer would be lost. */
type Me = MeResult & { timezone_answered?: boolean };

/** The zone of this phone, when the account shows other times and nobody has asked her yet. */
export function zoneToAsk(me: Me | null): string | null {
  if (!me || me.timezone_answered !== false) return null;
  return otherZone(me.profile.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** Asks once whether the times should follow this phone. Either answer is kept with the account, so it never comes back. */
export function ZoneCard() {
  const { me, refresh } = useSession();
  // What was asked stays on the card while it folds away, also once the account has changed.
  const [asked] = useState(() => ({ here: zoneToAsk(me), account: me?.profile.timezone ?? "" }));
  const [open, setOpen] = useState(!!asked.here);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { here, account } = asked;
  if (!here) return null;
  async function answer(timezone: string) {
    if (busy) return;
    setBusy(timezone);
    setFailed(null);
    try {
      await rpc("saveMyTimezone", { timezone });
      await refresh();
      setOpen(false);
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Fold open={open}>
      <div className="pb-5">
        <Card className="p-4">
          <h2 className="text-[15px] font-semibold">Your {window.matchMedia("(pointer: coarse)").matches ? "phone" : "computer"} is on {zoneName(here)}</h2>
          <p className="mt-0.5 text-sm text-ink-2">Show your times in {zoneName(here)}?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" className="pointer-coarse:!h-11" busy={busy === here} onClick={() => void answer(here)}>
              Use {zoneName(here)}
            </Button>
            <Button size="sm" variant="ghost" className="pointer-coarse:!h-11" busy={busy === account} onClick={() => void answer(account)}>
              Keep {zoneName(account)}
            </Button>
          </div>
          {failed ? (
            <p role="alert" className="mt-2 text-[13px] text-bad">
              {failed}
            </p>
          ) : null}
        </Card>
      </div>
    </Fold>
  );
}
