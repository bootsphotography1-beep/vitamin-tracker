/** Longer than the meal accordion (240 ms) and its chevron (320 ms). */
export const HOLD_IN_PLACE_MS = 420;

/**
 * Holds a tapped header exactly where it is while the content under it opens or closes.
 * Today turns browser scroll anchoring off, so nothing else keeps the reading position, and on iPhone
 * opening a meal could drop the scroller by the height of the revealed rows. Any drift is taken back out
 * of scrollTop, on each frame and on each scroll event. A touch, wheel or new press lets go at once.
 * Near the bottom, where a closing meal makes the page shorter than the position, the browser's clamp wins.
 */
export function holdInPlace(anchor: HTMLElement, ms: number = HOLD_IN_PLACE_MS): void {
  const scroller = anchor.closest<HTMLElement>(".scroll-viewport");
  if (!scroller) return;
  const offset = () => anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const start = offset();
  const until = performance.now() + ms;
  const releaseOn = ["touchstart", "wheel", "pointerdown"] as const;
  let frame = 0;
  const release = () => {
    cancelAnimationFrame(frame);
    scroller.removeEventListener("scroll", correct);
    for (const type of releaseOn) scroller.removeEventListener(type, release);
  };
  function correct() {
    if (!anchor.isConnected) return;
    const drift = offset() - start;
    // Under a pixel is the browser's own rounding: chasing it would shimmer.
    if (Math.abs(drift) >= 1) scroller!.scrollTop += drift;
  }
  const tick = () => {
    correct();
    if (performance.now() < until) frame = requestAnimationFrame(tick);
    else release();
  };
  scroller.addEventListener("scroll", correct, { passive: true });
  for (const type of releaseOn) scroller.addEventListener(type, release, { passive: true });
  frame = requestAnimationFrame(tick);
}
