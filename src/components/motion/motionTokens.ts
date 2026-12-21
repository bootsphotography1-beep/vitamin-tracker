/* Motion tokens for the Undo toast and the shared sheet (v9.1).
 *
 * One source for the numbers the JS timers need. The same values are written
 * as CSS custom properties in src/styles/motion-tokens.css; a test keeps the
 * two in step, so a timer never unmounts an element before its CSS transition
 * has finished (or long after it).
 *
 * Easing: one settle curve for every enter and open, cubic-bezier(0.22, 1, 0.36, 1)
 * (ease-out quint: fast start, long soft landing, no overshoot). Toast exits use
 * a short ease-in so the old message gets out of the way fast (lesson: "swap
 * titles as exit, gap, enter"). Sheets close on the same settle curve as they
 * open, so a close reversed into an open (or the other way) never changes feel.
 */

export const MOTION_EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
export const MOTION_EASE_EXIT = "cubic-bezier(0.5, 0, 0.75, 0)";

/** Mike's S-curve (MTG-98): slow in, quick through the middle, slow out. Programmatic
 *  moves (a tap that pushes or pops a page, a sheet that rises or leaves, a row that
 *  re-orders) use it, so nothing pops in or jumps. */
export const MOTION_S_CURVE = "cubic-bezier(0.65, 0, 0.35, 1)";
/** The same S for a move a finger hands over (a swipe released mid-way): it still eases
 *  in and out, but starts a little faster so the page does not stall under the finger. */
export const MOTION_S_CURVE_RELEASE = "cubic-bezier(0.32, 0.12, 0.24, 1)";

export const MOTION_MS = {
  /** Toast rises 12 px and fades in as one unit. */
  toastEnter: 420,
  /** Toast drops 8 px and fades out. */
  toastExit: 180,
  /** Empty beat between an outgoing and an incoming toast. */
  toastSwapGap: 90,
  /** Reduced motion: toast fades only, in and out. */
  toastFade: 200,
  /** Sheet slides up from below the screen. */
  sheetOpen: 480,
  /** Sheet slides back down (same curve, shorter). */
  sheetClose: 320,
  /** Backdrop fade in / out. */
  scrimOpen: 320,
  scrimClose: 240,
  /** Reduced motion: sheet and backdrop fade only. */
  sheetFade: 200,
  /** Opt-in stagger between a sheet's first rows. */
  sheetStagger: 50,
} as const;

/** How long the Undo toast stays up when nothing holds it. */
export const UNDO_TOAST_DURATION_MS = 5000;
/** After a hover, press or focus lets go, at least this much time is left. */
export const UNDO_TOAST_RESUME_FLOOR_MS = 1500;
