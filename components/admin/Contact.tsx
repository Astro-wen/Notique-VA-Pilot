"use client";
import { useState } from "react";
import { rpc } from "@/lib/client/api";
import { phoneText } from "@/lib/client/format";
import type { NotiqueContact } from "@/lib/types";
import { Button, Card, composing, ErrorNote, Field, Input, SectionTitle, useLoad, useToast } from "@/components/ui";

const typed = (c: NotiqueContact | null) => ({ name: c?.name ?? "", phone: c?.phone ? phoneText(c.phone) : "", email: c?.email ?? "" });

function Fields({ saved }: { saved: NotiqueContact | null }) {
  const toast = useToast();
  const [before, setBefore] = useState(typed(saved));
  const [now, setNow] = useState(before);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const same = (["name", "phone", "email"] as const).every((k) => now[k].trim() === before[k]);
  // What the server turned down stands under the field it is about.
  const about = !failed ? null : /a name\./.test(failed) ? "name" : /mobile number/.test(failed) ? "phone" : /email/.test(failed) ? "email" : "save";
  const field = (key: "name" | "phone" | "email") => ({
    value: now[key],
    autoComplete: "off",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setNow({ ...now, [key]: e.target.value });
      setFailed(null);
    },
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || same) return;
    setBusy(true);
    setFailed(null);
    try {
      const kept = typed(await rpc<NotiqueContact | null>("setNotiqueContact", now));
      setBefore(kept);
      setNow(kept);
      toast(kept.name ? "Contact saved." : "Contact removed.");
    } catch (err) {
      setFailed((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Enter" && composing(e)) e.preventDefault();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3 sm:gap-3">
        <Field label="Name" error={about === "name" ? failed : null}>
          <Input maxLength={80} {...field("name")} />
        </Field>
        <Field label="Mobile number" error={about === "phone" ? failed : null}>
          <Input inputMode="tel" {...field("phone")} />
        </Field>
        <Field label="Email" error={about === "email" ? failed : null}>
          <Input type="email" inputMode="email" autoCapitalize="none" spellCheck={false} {...field("email")} />
        </Field>
      </div>
      {about === "save" ? <ErrorNote className="mt-3" message={failed!} /> : null}
      <Button type="submit" className="mt-4" busy={busy} disabled={same}>
        Save
      </Button>
    </form>
  );
}

/** Whom people ask when they cannot sign in or are not happy. The admin names them here. */
export function Contact() {
  const { data, error, loading, reload } = useLoad(() => rpc<NotiqueContact | null>("adminContact"), []);
  return (
    <>
      <SectionTitle className="mt-8">Notique contact</SectionTitle>
      {error ? (
        <ErrorNote className="mt-2" message={error} onRetry={() => reload()} />
      ) : loading ? null : (
        <>
          <Card className="mt-2 p-4">
            <Fields saved={data} />
          </Card>
          <p className="mt-2 px-1 text-[13px] text-ink-2">Shown on the sign in page and in Help. The email shows only when there is no number.</p>
        </>
      )}
    </>
  );
}
