"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { rpc, supabase, ApiError, OFFLINE } from "@/lib/client/api";
import { afterSignIn, neverArrived, useSession } from "@/components/Session";
import { AskContact, useContact } from "@/components/AskContact";
import { askContact } from "@/lib/client/contact";
import { PasswordInput } from "@/components/PasswordInput";
import { Button, Card, composing, ErrorNote, Field, Input, Logo } from "@/components/ui";

/** Why the sign-in did not go through, in words the person can act on. */
function signInProblem(err: { name?: string; status?: number; message?: string }): string {
  if (neverArrived(err)) return OFFLINE;
  if (/invalid/i.test(err.message ?? "")) return "That email and password do not match.";
  if (err.status === 429 || /rate limit/i.test(err.message ?? "")) return "Too many tries. Wait a minute, then try again.";
  return "We could not sign you in. Try again in a moment.";
}

export default function LoginPage() {
  const router = useRouter();
  const { status, me, refresh, problem, signedOut } = useSession();
  const contact = useContact();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});
  const [site, setSite] = useState<{ needsSetup: boolean; trouble: "offline" | "down" | null } | null>(null);

  useEffect(() => {
    if (status === "ready" && me) router.replace(afterSignIn(me.profile.role));
  }, [status, me, router]);

  useEffect(() => {
    const check = () =>
      rpc<{ needsSetup: boolean; problem: string | null }>("setupStatus")
        .then((s) => setSite({ needsSetup: s.needsSetup, trouble: s.problem ? "down" : null }))
        .catch((err) => setSite({ needsSetup: false, trouble: err instanceof ApiError && err.status === 0 ? "offline" : "down" }));
    check();
    window.addEventListener("online", check);
    return () => window.removeEventListener("online", check);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    // Read from the fields: a browser can have filled them in before the page was listening.
    const boxes = Array.from((e.currentTarget as HTMLFormElement).querySelectorAll("input"));
    const [address, secret] = boxes.map((box) => box.value);
    setEmail(address);
    setPassword(secret);
    setError(null);
    setMissing({ email: address.trim() ? undefined : "Enter your email.", password: secret ? undefined : "Enter your password." });
    const empty = !address.trim() ? boxes[0] : !secret ? boxes[1] : null;
    if (empty) return empty.focus();
    setBusy(true);
    const tryWith = (word: string) => supabase().auth.signInWithPassword({ email: address.trim(), password: word });
    let res = await tryWith(secret);
    // Copied out of a message, a password often brings a space along. As it was typed comes first.
    if (res.error?.code === "invalid_credentials" && secret.trim() && secret.trim() !== secret) res = await tryWith(secret.trim());
    if (res.error) {
      setError(signInProblem(res.error));
      setBusy(false);
      return;
    }
    await refresh();
    setBusy(false);
  }

  // The password was right but the account could not be opened.
  const accountError = status === "error" ? (problem === "offline" ? OFFLINE : problem === "closed" ? "This account is closed." : problem === "account" ? `This account is not ready yet. ${askContact(contact)}` : "Notique is not available right now. Try again in a few minutes.") : null;
  const shown = error ?? accountError;
  const closed = !error && status === "error" && problem === "closed";
  // What is known before anyone presses anything. A failed try says the same, so then this steps aside.
  const notice = shown ? null : site?.trouble === "offline" ? OFFLINE : site?.trouble === "down" ? "Notique is not available right now. Try again in a few minutes." : signedOut === "ended" ? "You were signed out." : null;

  return (
    <main data-user-screen className="mx-auto min-h-screen w-full max-w-sm px-4 pb-10 pt-[14vh]">
      <Logo className="mb-6 text-lg" />
      <Card className="p-5 sm:p-6">
        <h1 className="text-title-sm font-semibold">Sign in</h1>
        {notice ? (
          <p role="status" className="mt-3 rounded-lg bg-page px-3 py-2.5 text-read-sm text-ink-2">
            {notice}
          </p>
        ) : null}
        {site?.needsSetup ? (
          <p className="mt-3 rounded-lg bg-accent-soft px-3 py-2.5 text-read-sm">
            Nobody has an account here yet.{" "}
            <Link href="/setup" className="font-medium text-accent underline">
              Create the first admin
            </Link>
          </p>
        ) : null}
        <form
          noValidate
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && composing(e)) e.preventDefault();
          }}
          className="mt-4 space-y-4"
        >
          <Field label="Email" error={missing.email}>
            <Input type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={missing.email ? true : undefined} value={email} onChange={(e) => {
                setEmail(e.target.value);
                setMissing((m) => ({ ...m, email: undefined }));
              }} />
          </Field>
          <Field label="Password" error={missing.password}>
            <PasswordInput autoComplete="current-password" aria-invalid={missing.password ? true : undefined} value={password} onChange={(e) => {
                setPassword(e.target.value);
                setMissing((m) => ({ ...m, password: undefined }));
              }} />
          </Field>
          {closed ? (
            // The note of ErrorNote, with whom to ask as links.
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-[#f0c4bf] bg-bad-soft px-3 py-2.5 text-read-sm text-bad">
              <AlertCircle className="mt-(--type-read-drop) h-4 w-4 shrink-0" aria-hidden />
              <div className="flex-1">
                {shown} <AskContact contact={contact} />
              </div>
            </div>
          ) : shown ? (
            <ErrorNote message={shown} />
          ) : null}
          {/* Signed in and on the way to the next screen: the button keeps working until that screen is here. */}
          <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy || status === "ready"}>
            Sign in
          </Button>
        </form>
      </Card>
      {closed ? null : (
        <p className="mt-4 px-1 text-read-sm text-ink-2">
          Forgot your password? <AskContact contact={contact} />
        </p>
      )}
    </main>
  );
}
