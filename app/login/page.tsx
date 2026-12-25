"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
    setBusy(true);
    setError(null);
    const res = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    if (res.error) {
      setError(signInProblem(res.error));
      setBusy(false);
      return;
    }
    await refresh();
    setBusy(false);
  }

  // The password was right but the account could not be opened.
  const accountError = status === "error" ? (problem === "offline" ? OFFLINE : problem === "account" || problem === "closed" ? `This account is ${problem === "closed" ? "closed" : "not ready yet"}. ${askContact(contact)}` : "Notique is not available right now. Try again in a few minutes.") : null;
  const shown = error ?? accountError;
  // What is known before anyone presses anything. A failed try says the same, so then this steps aside.
  const notice = shown ? null : site?.trouble === "offline" ? OFFLINE : site?.trouble === "down" ? "Notique is not available right now. Try again in a few minutes." : signedOut === "ended" ? "You were signed out." : null;

  return (
    <main className="mx-auto min-h-screen w-full max-w-sm px-4 pb-10 pt-[14vh]">
      <Logo className="mb-6 text-lg" />
      <Card className="p-5 sm:p-6">
        <h1 className="text-lg font-semibold">Sign in</h1>
        {notice ? (
          <p role="status" className="mt-3 rounded-lg bg-page px-3 py-2.5 text-[13px] text-ink-2">
            {notice}
          </p>
        ) : null}
        {site?.needsSetup ? (
          <p className="mt-3 rounded-lg bg-accent-soft px-3 py-2.5 text-[13px]">
            Nobody has an account here yet.{" "}
            <Link href="/setup" className="font-medium text-accent underline">
              Create the first admin
            </Link>
          </p>
        ) : null}
        <form
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && composing(e)) e.preventDefault();
          }}
          className="mt-4 space-y-4"
        >
          <Field label="Email">
            <Input type="email" inputMode="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {shown ? <ErrorNote message={shown} /> : null}
          {/* Signed in and on the way to the next screen: the button keeps working until that screen is here. */}
          <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy || status === "ready"}>
            Sign in
          </Button>
        </form>
      </Card>
      <p className="mt-4 px-1 text-[13px] text-ink-2">
        Forgot your password? <AskContact contact={contact} />
      </p>
    </main>
  );
}
