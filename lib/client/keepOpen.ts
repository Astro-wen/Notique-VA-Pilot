import { useEffect } from "react";

/** While a file is on its way the screen stays on, and closing the page asks first. */
export function useKeepOpen(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let live = true;
    let lock: WakeLockSentinel | null = null;
    const hold = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock?.request("screen");
        if (!next) return;
        if (live) lock = next;
        else next.release().catch(() => {});
      } catch {
        /* The phone may refuse, for example on low battery. The upload goes on either way. */
      }
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", hold);
      window.removeEventListener("beforeunload", warn);
      lock?.release().catch(() => {});
    };
  }, [on]);
}
