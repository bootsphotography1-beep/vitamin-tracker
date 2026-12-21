/* The language switch is a crossfade, not a flash: the old words dissolve
 * into the new ones in place.
 *
 * - Where the engine has View Transitions (iOS 18 WKWebView, Safari 18,
 *   Chromium), the whole page crossfades on Mike's S-curve
 *   (cubic-bezier(0.65, 0, 0.35, 1): slow in, quick through the middle, slow
 *   out), styled in styles/i18n.css under html[data-locale-swap].
 * - Older engines get the same curve as an opacity dip on #root: eased down,
 *   the copy swaps at the bottom, eased back up.
 * - Reduce Motion swaps at once. */

import { flushSync } from "react-dom";
import type { LocaleSwap } from "./store";

export const LOCALE_SWAP_MS = 420;
export const LOCALE_SWAP_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";

type StartViewTransition = (update: () => void) => { finished: Promise<void>; updateCallbackDone: Promise<void> };

function reducedMotion(): boolean {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export const crossfadeLocaleSwap: LocaleSwap = async (apply) => {
  if (typeof document === "undefined" || reducedMotion()) {
    flushSync(apply);
    return;
  }
  const root = document.documentElement;
  const start = (document as unknown as { startViewTransition?: StartViewTransition }).startViewTransition;
  // The onboarding's own step transition names its layers; never stack on one.
  if (typeof start === "function" && !root.hasAttribute("data-onb-vt")) {
    root.setAttribute("data-locale-swap", "");
    try {
      const transition = start.call(document, () => flushSync(apply));
      await transition.updateCallbackDone.catch(() => undefined);
      await transition.finished.catch(() => undefined);
    } finally {
      root.removeAttribute("data-locale-swap");
    }
    return;
  }
  const host = document.getElementById("root");
  if (!host || typeof host.animate !== "function") {
    flushSync(apply);
    return;
  }
  const half = LOCALE_SWAP_MS / 2;
  const out = host.animate([{ opacity: 1 }, { opacity: 0.2 }], { duration: half, easing: "cubic-bezier(0.65, 0, 1, 1)", fill: "forwards" });
  await out.finished.catch(() => undefined);
  flushSync(apply);
  const back = host.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: half, easing: "cubic-bezier(0, 0, 0.35, 1)", fill: "forwards" });
  await back.finished.catch(() => undefined);
  out.cancel();
  back.cancel();
};
