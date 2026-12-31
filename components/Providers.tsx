"use client";
import { useEffect } from "react";
import { ToastProvider } from "./ui";
import { usePress } from "./press";
import { useSecondTap } from "./secondTap";
import { SessionProvider } from "./Session";
import { UpdateNotice } from "./UpdateNotice";

/** A file let go beside the place that takes it would open in place of the page, or in a new tab. There it does nothing. */
function useStrayFiles() {
  useEffect(() => {
    const stray = (e: DragEvent) => {
      // A place that takes files has answered already.
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", stray);
    window.addEventListener("drop", stray);
    return () => {
      window.removeEventListener("dragover", stray);
      window.removeEventListener("drop", stray);
    };
  }, []);
}

export function Providers({ children }: { children: React.ReactNode }) {
  useStrayFiles();
  usePress();
  useSecondTap();
  return (
    <ToastProvider>
      <SessionProvider>{children}</SessionProvider>
      <UpdateNotice />
    </ToastProvider>
  );
}
