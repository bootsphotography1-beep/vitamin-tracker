/** Resume from the painted position when a second drag interrupts a transition. */
export function readTranslateX(el: HTMLElement, fallbackWidth: number): number {
  const raw = (typeof getComputedStyle === "function" ? getComputedStyle(el).transform : "") || el.style.transform;
  if (!raw || raw === "none") return 0;
  const matrix = raw.match(/^matrix\(([^)]+)\)$/);
  if (matrix) {
    const values = matrix[1].split(",").map((part) => Number.parseFloat(part.trim()));
    return Number.isFinite(values[4]) ? values[4] : 0;
  }
  const matrix3d = raw.match(/^matrix3d\(([^)]+)\)$/);
  if (matrix3d) {
    const values = matrix3d[1].split(",").map((part) => Number.parseFloat(part.trim()));
    return Number.isFinite(values[12]) ? values[12] : 0;
  }
  const translate = raw.match(/^translate(?:3d|X)\(\s*(-?\d*\.?\d+)(px|%)/);
  if (!translate) return 0;
  const value = Number.parseFloat(translate[1]);
  if (!Number.isFinite(value)) return 0;
  return translate[2] === "%" ? (value / 100) * fallbackWidth : value;
}

/** Mike's S-curve (MTG-98), cubic-bezier(0.65, 0, 0.35, 1): slow in, quick
 *  through the middle, slow out. A tab swipe the finger let go of settles on
 *  this curve, so the page glides back to rest instead of stalling under it. */
export { MOTION_S_CURVE as SWIPE_SETTLE_EASING } from "./motionTokens";

export function swipeDurationMs(movedPx: number, widthPx: number, velocityPxPerMs: number): number {
  const remaining = Math.max(0, 1 - Math.min(1, Math.abs(movedPx) / Math.max(1, widthPx)));
  const speedFactor = Math.max(0.55, 1 - Math.min(0.45, Math.abs(velocityPxPerMs) * 0.35));
  return Math.round(Math.max(150, Math.min(280, (160 + remaining * 130) * speedFactor)));
}

/** How long a swipe released short of the threshold takes to settle back to
 *  rest: scaled by the distance still to travel and quickened by a flick,
 *  clamped to the same 150–280 ms bounds as a commit so a settle never
 *  outlasts the move it interrupted. */
export function settleBackDurationMs(remainingPx: number, widthPx: number, velocityPxPerMs: number): number {
  const remaining = Math.min(1, Math.abs(remainingPx) / Math.max(1, widthPx));
  const speedFactor = Math.max(0.55, 1 - Math.min(0.45, Math.abs(velocityPxPerMs) * 0.35));
  return Math.round(Math.max(150, Math.min(280, (150 + remaining * 130) * speedFactor)));
}

/** Where a drag resumes when a second finger grabs a page mid-settle: the
 *  painted offset plus the finger's travel since the grab, so the page tracks
 *  the finger 1:1 from where it was instead of snapping back to rest first.
 *  `resisted` pages (no neighbour that way) rubber-band the travel delta. */
export function resumedDragX(paintedX: number, travelPx: number, widthPx: number, resisted: boolean): number {
  if (resisted) return paintedX + (travelPx * 0.24) / (1 + Math.abs(travelPx) / 280);
  return Math.max(-widthPx, Math.min(widthPx, paintedX + travelPx));
}

let quietUntil = 0;

/** A finger is bringing the next page in: what it shows is already there, so its numbers do not count up. */
export function arriveByFinger(ms = 600): void {
  quietUntil = performance.now() + ms;
}
export const arrivedByFinger = () => quietUntil > 0 && performance.now() < quietUntil;

/** A page that arrives under a finger was on screen (as its copy) the whole way in, so what it plays when it
 *  mounts (a number rolling up from zero, a card fading in) would only undo what is already there. */
export function finishArrival(page: HTMLElement | null): void {
  for (const animation of page?.getAnimations?.({ subtree: true }) ?? []) {
    if (animation.effect?.getComputedTiming().endTime === Infinity) continue;
    try {
      animation.finish();
    } catch {
      // One that cannot be finished just plays on.
    }
  }
}

/** Freeze a WAAPI-driven frame into inline styles before cancelling the
 *  animation, so the element does not snap back to its pre-animation inline
 *  style. Returns the painted translateX (0 when nothing is painted). */
export function freezePaintedFrame(el: HTMLElement | null, fallbackWidth: number): number {
  if (!el) return 0;
  const computed = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  const transform = computed?.transform && computed.transform !== "none" ? computed.transform : el.style.transform;
  const opacity = computed?.opacity ? computed.opacity : el.style.opacity;
  if (transform) el.style.transform = transform;
  if (opacity) el.style.opacity = opacity;
  return readTranslateX(el, fallbackWidth);
}
