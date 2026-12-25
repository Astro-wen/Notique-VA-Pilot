import Link from "next/link";
import { Logo } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-sm flex-col px-6 pt-[16vh]">
      <Logo className="text-lg" />
      <h1 className="mt-8 text-lg font-semibold">This page does not exist</h1>
      <Link href="/" className="btn btn-press mt-6 flex h-11 w-full select-none items-center justify-center rounded-md bg-ink px-6 text-sm font-medium text-white hover:bg-[#2a2a2a] pointer-coarse:text-[15px]">
        Open Notique
      </Link>
    </main>
  );
}
