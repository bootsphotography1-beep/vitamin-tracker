/* A first launch keeps the same vector silhouette through the reveal and hop. */

export const LAUNCH_FADE_START_MS = 80;
export const LAUNCH_FADE_END_MS = 190;
export const LAUNCH_HOP_START_MS = 200;
export const LAUNCH_APEX_MS = 320;
export const LAUNCH_APEX_PX = 12;
export const LAUNCH_LAND_MS = 500;
export const LAUNCH_SETTLE_MS = 600;
export const LAUNCH_FADE_MS = LAUNCH_FADE_END_MS - LAUNCH_FADE_START_MS;

/** The intro's own storage key. It never appears in the diary payload. */
export const LAUNCH_INTRO_KEY = "bloom:launch-intro:v1";

export type LaunchPhase = "m" | "reveal" | "lift" | "apex" | "landing" | "settled";

export function launchPhase(elapsedMs: number): LaunchPhase {
  if (elapsedMs < LAUNCH_FADE_START_MS) return "m";
  if (elapsedMs < LAUNCH_HOP_START_MS) return "reveal";
  if (elapsedMs < LAUNCH_APEX_MS) return "lift";
  if (elapsedMs < LAUNCH_LAND_MS) return "apex";
  if (elapsedMs < LAUNCH_SETTLE_MS) return "landing";
  return "settled";
}

/** Has the intro already been shown on this device? */
export function hasSeenLaunchIntro(): boolean {
  try {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(LAUNCH_INTRO_KEY) === "1";
  } catch {
    // An unreadable store must not trap the person in the intro.
    return true;
  }
}

/** Mark the intro as shown, so it never plays twice. */
export function markLaunchIntroSeen(): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LAUNCH_INTRO_KEY, "1");
  } catch {
    // A failed marker only means the intro can play again; nothing breaks.
  }
}

/** Should this launch play the intro?
 *
 *  True only for a TRUE first launch: no diary, no onboarding state and no
 *  marker from an earlier launch. A routine reopening, a saved-draft launch
 *  and Reduce Motion all skip it. */
export function shouldPlayLaunchIntro(opts: {
  /** The durable launch decision. */
  viewKind: string;
  /** Whether the first-run walkthrough is shown at all. */
  shouldShow: boolean;
  reducedMotion: boolean;
}): boolean {
  if (opts.reducedMotion) return false;
  if (opts.viewKind !== "first-run") return false;
  if (!opts.shouldShow) return false;
  return !hasSeenLaunchIntro();
}
