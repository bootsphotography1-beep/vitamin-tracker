/**
 * Keyboard / visual-viewport geometry.
 *
 * On iOS the on-screen keyboard shrinks the VISUAL viewport. WebKit may also
 * PAN that viewport (visualViewport.offsetTop > 0) so the focused field can
 * sit above the keyboard. The pan moves the whole layout viewport up inside
 * the visible area, so a shell anchored at layout y = 0 ends up underneath
 * the status bar / Dynamic Island — the wordmark and the screen title
 * disappear behind it.
 *
 * Layout of the layout viewport (L = 100dvh = the full device height; WebKit
 * reports window.innerHeight as L − T):
 *
 *   0 ........ T ........ T + V ........ L
 *   |  panned  |  visible |  keyboard  |
 *   |   away   |   band   |  covered   |
 *
 *   T = visualViewport.offsetTop  (the pan)
 *   V = visualViewport.height     (the visible band)
 *
 * The shell must occupy exactly the visible band: its top at T and its
 * height V. Everything the shell paints below T+V is hidden behind the
 * keyboard, and everything above T is above the top of the screen.
 *
 * WebKit reports `window.innerHeight` as the layout viewport height MINUS the
 * pan (innerHeight = L − T), so the band the keyboard covers is
 * `innerHeight − visibleHeight`. Subtracting the pan a second time (as an
 * earlier revision of this module did) reported that band short by exactly
 * the pan.
 */

/** The CSS custom property the shell's top offset is published through. */
export const VV_PAN = "--vv-pan";
/** The CSS custom property the visible band's height is published through. */
export const VV_VISIBLE = "--vv-visible";
/** The CSS custom property the keyboard band is published through. */
export const KB_INSET = "--kb-inset";

/** The three numbers the app shell needs to stay inside the visible band. */
export type KeyboardGeometry = {
  /** Space at the bottom of the layout viewport that the keyboard covers. */
  inset: number;
  /** How far the visual viewport is panned down inside the layout viewport. */
  pan: number;
  /** Height of the visible band: the layout viewport minus the pan and the
   *  keyboard. */
  visibleHeight: number;
};

/**
 * Pure geometry, so it can be unit-tested without a browser.
 *
 * - `innerHeight`  layout viewport height (window.innerHeight)
 * - `visualHeight` visual viewport height (visualViewport.height)
 * - `offsetTop`    visual viewport offset inside the layout viewport
 */
export function computeKeyboardGeometry(input: {
  innerHeight: number;
  visualHeight: number;
  offsetTop: number;
}): KeyboardGeometry {
  const pan = Math.max(0, input.offsetTop);
  const visibleHeight = Math.max(0, input.visualHeight);
  // innerHeight already excludes the pan (innerHeight = L − T), so the
  // keyboard band is innerHeight − visibleHeight. The pan must NOT be
  // subtracted again: that under-reported the band by exactly the pan and
  // left the shell one pan taller than the visible band.
  const inset = Math.max(0, input.innerHeight - visibleHeight);
  return { inset, pan, visibleHeight };
}
