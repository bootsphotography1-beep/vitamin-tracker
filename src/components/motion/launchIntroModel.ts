/* Mike · the launch intro (docs/design/mike-daily-flow/README.md
 * §"Launch, header, and dock" · First launch, node 102:2343).
 *
 *  The intro plays ONCE, on a true first launch: no diary, no onboarding
 *  state, and no marker from a previous launch. It is a pure timeline —
 *  these numbers are the design's, and nothing here reads the clock or
 *  touches React.
 *
 *    110 ms   the arms, face, sprout and legs start to fade in
 *    260 ms   the fade-in is complete: Mike is whole
 *    290 ms   the squash
 *    460 ms   the 34 px jump apex
 *    660 ms   the landing
 *    840 ms   settled — the welcome is shown
 *
 *  The marker lives in its own storage key, NOT in the diary payload: the
 *  intro records nothing about the person, and the committed meal draft and
 *  the resume decision are never touched by it. */

/** When the limbs and the face start to fade in. */
export const LAUNCH_FADE_START_MS = 110;
/** When the fade-in is complete. */
export const LAUNCH_FADE_END_MS = 260;
/** The squash. */
export const LAUNCH_SQUASH_MS = 290;
/** The jump apex. */
export const LAUNCH_APEX_MS = 460;
/** The height of the jump, in px. */
export const LAUNCH_APEX_PX = 34;
/** The landing. */
export const LAUNCH_LAND_MS = 660;
/** The end of the whole intro: the welcome is shown. */
export const LAUNCH_SETTLE_MS = 840;

/** The duration of the fade-in itself. */
export const LAUNCH_FADE_MS = LAUNCH_FADE_END_MS - LAUNCH_FADE_START_MS;

/** The intro's own storage key. It never appears in the diary payload. */
export const LAUNCH_INTRO_KEY = "bloom:launch-intro:v1";

export type LaunchPhase =
  | "m" /* the mint-and-lime M alone */
  | "assembling" /* the arms, face, sprout and legs fade in */
  | "squash"
  | "apex"
  | "landing"
  | "settled";

/** The intro's phase at a given moment of its timeline. */
export function launchPhase(elapsedMs: number): LaunchPhase {
  if (elapsedMs < LAUNCH_FADE_START_MS) return "m";
  if (elapsedMs < LAUNCH_SQUASH_MS) return "assembling";
  if (elapsedMs < LAUNCH_APEX_MS) return "squash";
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
