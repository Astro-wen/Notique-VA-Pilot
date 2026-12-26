"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { rpc, supabase, ApiError, OFFLINE } from "@/lib/client/api";
import { neverArrived, useSession } from "@/components/Session";
import { PasswordInput } from "@/components/PasswordInput";
import { passwordProblem } from "@/lib/password";
import { Button, Card, composing, ErrorNote, Field, Input, Logo } from "@/components/ui";

const DOWN = "Notique is not available right now. Try again in a few minutes.";

export default function SetupPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [state, setState] = useState<{ needsSetup: boolean; problem: string | null } | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    let stale = false;
    rpc<{ needsSetup: boolean; problem: string | null }>("setupStatus")
      .then((s) => !stale && setState({ needsSetup: s.needsSetup, problem: s.problem ? DOWN : null }))
      .catch((err) => !stale && setState({ needsSetup: false, problem: err instanceof ApiError && err.status === 0 ? OFFLINE : DOWN }));
    return () => {
      stale = true;
    };
  }, [checks]);

  const missing = {
    name: !name.trim() ? "Enter a name." : null,
    email: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? "Enter an email address." : null,
    password: passwordProblem(password),
  };
  const said = (field: keyof typeof missing) => (tried ? missing[field] : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    if (missing.name || missing.email || missing.password) return setError(null);
    setBusy(true);
    setError(null);
    try {
      await rpc("setupAdmin", { name, email, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      const res = await supabase().auth.signInWithPassword({ email: email.trim(), password });
      if (res.error) throw new Error(neverArrived(res.error) ? OFFLINE : "The account was created. Sign in with it to continue.");
      await refresh();
      router.replace("/admin");
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? OFFLINE : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-sm px-4 pb-10 pt-[14vh]">
      <Logo className="mb-6 text-lg" />
      <Card className="p-5 sm:p-6">
        <h1 className="text-lg font-semibold">Create the first admin</h1>
        {!state ? (
          <div className="mt-4 h-11" aria-busy="true" />
        ) : state.problem ? (
          <ErrorNote className="mt-4" message={state.problem} onRetry={() => setChecks((n) => n + 1)} />
        ) : !state.needsSetup ? (
          <p className="mt-2 text-sm text-ink-2">
            This is already done.{" "}
            <Link href="/login" className="font-medium text-accent underline">
              Sign in
            </Link>
          </p>
        ) : (
          <form
            noValidate
            onSubmit={submit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && composing(e)) e.preventDefault();
            }}
            className="mt-4 space-y-4"
          >
            <Field label="Your name" error={said("name")}>
              <Input aria-invalid={said("name") ? true : undefined} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
            <Field label="Email" error={said("email")}>
              <Input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={said("email") ? true : undefined} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
            </Field>
            <Field label="Password" hint="At least 8 characters." error={said("password")}>
              <PasswordInput maxLength={200} aria-invalid={said("password") ? true : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
            {error ? <ErrorNote message={error} /> : null}
            <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
              Create admin account
            </Button>
          </form>
        )}
      </Card>
    </main>
  );
}
