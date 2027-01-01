"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { allowSteps, deviceWord, keepNotices, notNow, shareStep, toOffer, turnOff, turnOn, useNotices } from "@/lib/client/push";
import { firstName } from "@/lib/client/who";
import type { MeResult } from "@/lib/types";
import { AskContact, useContact } from "../AskContact";
import { useSession } from "../Session";
import { Button, Card, Fold, Modal } from "../ui";
import { useStays } from "../wayBack";
import { zoneToAsk } from "./ZoneCard";

/** Runs one press at a time, and keeps what went wrong for the place where it was pressed. */
function usePress(refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function press(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await run();
      // Help names the way she is told, and that has changed.
      void refresh();
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, press, failed: failed ? <p role="alert" className="mt-2 text-read-sm-up text-bad">{failed}</p> : null };
}

/** On an iPhone they work only once Notique is opened from the home screen. */
const addSteps = () => [shareStep(), "Open Notique from there and sign in.", "Tap Turn on notices."];

const whatFor = () => `Get a notice on this ${deviceWord()} when there is a question or finished work.`;

function Steps({ of }: { of: string[] }) {
  return (
    <ol className="mt-2 list-decimal space-y-1 pl-5 text-read-up text-ink-2">
      {of.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

/** Who helps when the steps do not. Nothing while nobody at Notique is named. */
function StillStuck() {
  const contact = useContact();
  return contact?.phone || contact?.email ? (
    <p className="mt-3 text-read-up">
      Does that not work? <AskContact contact={contact} />
    </p>
  ) : null;
}

function Offer({ me, assistant }: { me: MeResult; assistant: string }) {
  const { refresh } = useSession();
  const here = useNotices(me);
  // One question at a time: where the times have just been asked about, this waits for the next visit.
  const [open, setOpen] = useState(() => toOffer(me.profile.id) && !zoneToAsk(me) && (here === "off" || here === "add"));
  const { busy, press, failed } = usePress(refresh);
  // It opens into its place once. On the way back from a client it stands there at once, so what is below it does not move.
  const [met, meet] = useStays("notices offered", false);
  const [opens] = useState(!met);
  useEffect(() => meet(true), [meet]);
  // Turned on, it has done its work, also when she turns them off again in the window. After a no to the phone's own question it has nothing left to ask.
  const answered = here === "on" || here === "blocked";
  if (open && answered) setOpen(false);
  const shown = open && !answered;
  // What was said stays on the card while it folds away.
  const kept = useRef(here);
  if (shown) kept.current = here;
  const state = kept.current;
  return (
    <Fold open={shown} enter={opens}>
      <div className="pt-5">
        <Card className="p-4" data-tour="notices">
          <h2 className="text-read-lg font-semibold">Know when {assistant} needs you</h2>
          <p className="mt-1 text-read-up text-ink-2">{whatFor()}</p>
          {state === "add" ? <Steps of={addSteps()} /> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {state === "off" ? (
              <Button size="sm" className="pointer-coarse:!h-11" busy={busy} onClick={() => void press(() => turnOn(me))}>
                Turn on notices
              </Button>
            ) : null}
            <Button
              size="sm"
              variant={state === "off" ? "ghost" : "outline"}
              className="pointer-coarse:!h-11"
              onClick={() => {
                notNow(me.profile.id);
                setOpen(false);
              }}
            >
              Not now
            </Button>
          </div>
          {failed}
        </Card>
      </div>
    </Fold>
  );
}

/** On her home, once she has an assistant and has closed the welcome: whether this phone should tell her. Asked once. */
export function NoticesCard() {
  const { me } = useSession();
  const assistant = firstName(me?.assistant);
  return me?.push_key && assistant && me.profile.onboarded_at ? <Offer me={me} assistant={assistant} /> : null;
}

/** Behind Notice settings in the account menu: whether they are on for this phone, and the one button that changes it. */
export function NoticesWindow({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me, refresh } = useSession();
  const here = useNotices(me);
  const { busy, press, failed } = usePress(refresh);
  const kept = useRef(false);
  useEffect(() => {
    if (!me || kept.current) return;
    kept.current = true;
    void keepNotices(me);
  }, [me]);
  if (!me || !here) return null;
  // Outside the header, which keeps everything inside it under the rest of the page.
  return createPortal(
    <Modal open={open} onClose={onClose} title="Notice settings">
      <p className="text-read-up" role="status">
        {here === "blocked" ? `Notices are turned off in this ${deviceWord()}'s settings.` : `Notices are ${here === "on" ? "on" : "off"} for this ${deviceWord()}.`}
      </p>
      {here === "on" ? null : <p className="mt-1 text-read-up text-ink-2">{whatFor()}</p>}
      {here === "add" || here === "blocked" ? <Steps of={here === "add" ? addSteps() : allowSteps()} /> : null}
      {here === "blocked" ? <StillStuck /> : null}
      {here === "on" || here === "off" ? (
        <Button className="mt-4" variant={here === "off" ? "primary" : "outline"} busy={busy} onClick={() => void press(() => (here === "on" ? turnOff(me) : turnOn(me)))}>
          {here === "on" ? "Turn off" : "Turn on notices"}
        </Button>
      ) : null}
      {failed}
    </Modal>,
    document.body,
  );
}
