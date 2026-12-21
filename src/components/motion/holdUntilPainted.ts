/* Start motion on the first frame that shows it.
 *
 * A route change commits a whole screen (and often a cloned copy of the old one)
 * in the same task that starts its animations. In WKWebView the first frame that
 * paints them can land 50 to 300 ms later, by which time a 300 ms move is mostly
 * over, so the page appears to jump to its end instead of gliding (the same
 * finding as onboarding's step transition, transitionOnboarding.ts). Holding the
 * animations at their first keyframe until two frames have gone by keeps the
 * whole S-curve on screen. A timer bounds the hold if frames are throttled. */

export const PAINT_HOLD_MAX_MS = 120;

export function holdUntilPainted(animations: ReadonlyArray<Animation | null | undefined>, maxMs = PAINT_HOLD_MAX_MS): void {
  const held = animations.filter((animation): animation is Animation => Boolean(animation && typeof animation.pause === "function"));
  if (held.length === 0 || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return;
  try {
    for (const animation of held) {
      animation.pause();
      animation.currentTime = 0;
    }
  } catch {
    return;
  }
  let released = false;
  let timer = 0;
  const release = () => {
    if (released) return;
    released = true;
    window.clearTimeout(timer);
    for (const animation of held) {
      try {
        if (animation.playState === "paused") animation.play();
      } catch {
        // Cancelled meanwhile (a new drag took the pane).
      }
    }
  };
  timer = window.setTimeout(release, maxMs);
  window.requestAnimationFrame(() => window.requestAnimationFrame(release));
}
