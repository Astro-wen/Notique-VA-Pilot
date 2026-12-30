"use client";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button, IconButton, motionMs, usePresence } from "./ui";

const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

/**
 * A tab left open for days keeps running the code it loaded. When a newer version is live, offer a
 * reload instead of doing it, so nothing being typed is lost. Waved away, it comes back the next
 * time the person returns to the tab.
 */
export function UpdateNotice() {
  const [stale, setStale] = useState(false);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (BUILD === "dev") return;
    let stop = false;
    const check = () => {
      if (stop || document.visibilityState !== "visible") return;
      fetch("/api/version", { cache: "no-store" })
        .then((r) => r.json())
        .then((d: { version?: string }) => {
          if (!stop && d.version && d.version !== "dev" && d.version !== BUILD) setStale(true);
        })
        .catch(() => {});
    };
    const back = () => {
      if (document.visibilityState === "visible") setLater(false);
      check();
    };
    check();
    const id = window.setInterval(check, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", back);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  const { mounted, closing } = usePresence(stale && !later, () => motionMs("--motion-toast-exit"));
  if (!mounted) return null;
  // Just under the top bar, and behind it: an open account menu, a dialog and a toast all sit over the notice. It arrives from above.
  return (
    <div className="pointer-events-none fixed left-0 right-(--bar-room) top-16 z-20 flex justify-center px-4">
      <div role="status" data-closing={closing || undefined} inert={closing} style={{ "--toast-from": "calc(-1 * var(--motion-distance-toast))" } as React.CSSProperties} className="toast pointer-events-auto flex items-center gap-2 rounded-lg bg-ink py-1.5 pl-4 pr-1.5 text-read-sm text-white shadow-lg">
        <span className="mr-1">A new version is ready.</span>
        <Button
          size="sm"
          className="!border-transparent"
          busy={busy}
          onClick={() => {
            setBusy(true);
            window.location.reload();
          }}
        >
          Update now
        </Button>
        <IconButton label="Not now" className="!text-white/70 hover:!bg-white/15 hover:!text-white" onClick={() => setLater(true)}>
          <X className="h-4 w-4" />
        </IconButton>
      </div>
    </div>
  );
}
