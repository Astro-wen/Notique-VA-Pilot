"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homeFor, SessionLoading, SessionProblem, useSession } from "@/components/Session";

export default function Home() {
  const { status, me } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (status === "anon") router.replace("/login");
    if (status === "ready" && me) router.replace(homeFor(me.profile.role));
  }, [status, me, router]);
  return <div data-user-screen className="contents">{status === "error" ? <SessionProblem /> : <SessionLoading />}</div>;
}
