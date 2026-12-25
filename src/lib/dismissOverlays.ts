/** A Home Screen widget's link (`mike://today` and the like) means that page itself. Whatever is open over the app closes the way
 *  its own close button would, with its own exit motion. Sheets and pages kept in component state listen here;
 *  what lives in app state is closed by the deep-link handler. */

import { useEffect, useRef } from "react";

const DISMISS_OVERLAYS_EVENT = "mike:dismiss-overlays";

export function dismissOverlays(): void {
  window.dispatchEvent(new Event(DISMISS_OVERLAYS_EVENT));
}

/** Calls `close` when the overlays are dismissed while `open`. */
export function useDismissOverlays(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const listener = () => latest.current();
    window.addEventListener(DISMISS_OVERLAYS_EVENT, listener);
    return () => window.removeEventListener(DISMISS_OVERLAYS_EVENT, listener);
  }, [open]);
}
