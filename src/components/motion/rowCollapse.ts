/* Row collapse: the exit of a list row that is deleted in place (a custom food in My foods).
 *
 * The row fades and its height closes to zero together, so the rows below slide up into the gap instead of jumping.
 * Exit is quicker than an enter (180 ms) on Mike's exit-friendly ease-out. Reduce Motion: a short fade only, no height
 * change. With no Web Animations API (unit tests), it resolves at once. The element is left collapsed
 * (`fill: "forwards"`) until React removes it, so nothing flashes back for a frame. */

import { MOTION_EASE_OUT } from "./motionTokens";

export const ROW_COLLAPSE_MS = 180;
export const ROW_FADE_MS = 120;

export function collapseRow(el: HTMLElement | null, reducedMotion: boolean): Promise<void> {
  if (!el || typeof el.animate !== "function") return Promise.resolve();
  const height = el.getBoundingClientRect().height;
  const frames: Keyframe[] = reducedMotion
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
        { opacity: 1, height: `${height}px`, transform: "scale(1)", overflow: "hidden" },
        { opacity: 0, height: "0px", transform: "scale(0.98)", overflow: "hidden" },
      ];
  try {
    const animation = el.animate(frames, {
      duration: reducedMotion ? ROW_FADE_MS : ROW_COLLAPSE_MS,
      easing: MOTION_EASE_OUT,
      fill: "forwards",
    });
    return animation.finished.then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}
