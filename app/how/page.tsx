"use client";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Authed, homeFor, useSession } from "@/components/Session";
import { HowItWorks } from "@/components/HowItWorks";
import { Button, Logo } from "@/components/ui";

function How() {
  const router = useRouter();
  const { me } = useSession();
  const role = me?.profile.role ?? "agent";
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-white px-4">
        <Logo />
        <Button size="sm" className="ml-auto" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={() => router.push(homeFor(role))}>
          Back to work
        </Button>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-6 pb-16">
        <h1 className="text-xl font-semibold">How Notique works</h1>
        <div className="mt-5">
          <HowItWorks role={role} />
        </div>
      </main>
    </div>
  );
}

export default function HowPage() {
  return (
    <Authed roles={["admin", "va", "agent"]}>
      <How />
    </Authed>
  );
}
