import { useEffect } from "react";
import { SPLASH_LANDED_EVENT, type WelcomeHandoffState } from "./WelcomeNutrientRing";

/** Notify the native iOS launch veil once the Welcome DOM has painted.
 *  On a first native launch the cold-start splash is up over this Welcome and it is the splash that tells the veil it has
 *  painted (the veil must not lift before there is something under it), so this waits for the splash to land. */
export function useVeilFirstPaint(handoff: WelcomeHandoffState | undefined): void {
  useEffect(() => {
    let raf = 0;
    const notify = () => {
      try {
        const webkit = (window as unknown as {
          webkit?: { messageHandlers?: { mikeFirstPaint?: { postMessage: (v: unknown) => void } } };
        }).webkit;
        webkit?.messageHandlers?.mikeFirstPaint?.postMessage(null);
      } catch {
        // Non-iOS web runtime
      }
    };
    const schedule = () => {
      if (typeof requestAnimationFrame === "function") raf = requestAnimationFrame(notify);
      else notify();
    };
    if (handoff?.holdForSplash) {
      window.addEventListener(SPLASH_LANDED_EVENT, schedule);
      return () => {
        window.removeEventListener(SPLASH_LANDED_EVENT, schedule);
        if (raf) cancelAnimationFrame(raf);
      };
    }
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
    // Once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
