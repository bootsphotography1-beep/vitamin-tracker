import { rubberBand } from "./releaseMotion";

/* The pill under a finger that runs along the tab bar. Pure geometry: the pill's centre is the one input,
 * and the tab position `t` read from it (0 = first tab, 1.5 = half way between the second and third) is what
 * moves the pages, so the bar and the pages are one movement. */

export interface ScrubCell { left: number; width: number }

const centre = (cell: ScrubCell) => cell.left + cell.width / 2;

/** Tab position of a pill centre, piecewise between the cells' centres and carried on past the ends. */
export function tabAt(cells: readonly ScrubCell[], x: number): number {
  if (cells.length < 2) return 0;
  let i = 0;
  while (i < cells.length - 2 && x > centre(cells[i + 1])) i++;
  const from = centre(cells[i]);
  return i + (x - from) / Math.max(1, centre(cells[i + 1]) - from);
}

/** The other way round. */
export function centreAt(cells: readonly ScrubCell[], t: number): number {
  if (cells.length === 0) return 0;
  if (cells.length === 1) return centre(cells[0]);
  const i = Math.min(cells.length - 2, Math.max(0, Math.floor(t)));
  const from = centre(cells[i]);
  return from + (t - i) * (centre(cells[i + 1]) - from);
}

/** How far the pill may be pulled past the first or last tab. */
export const SCRUB_OVERSCROLL_PX = 7;
/** The pill is longest half way between two tabs, like something pulled off one and onto the next. */
export const SCRUB_STRETCH_PX = 16;
/** A held pill grows by this much on each side. */
export const SCRUB_LIFT_PX = 2;

/** The pill's centre for a finger at `x`: 1:1 along the tabs, resisting past either end. */
export function scrubCentre(cells: readonly ScrubCell[], x: number): number {
  if (cells.length === 0) return x;
  const first = centre(cells[0]);
  const last = centre(cells[cells.length - 1]);
  const inside = Math.min(last, Math.max(first, x));
  return inside + rubberBand(x - inside, SCRUB_OVERSCROLL_PX);
}

export interface PillFrame { x: number; width: number; scaleY: number }

/** The pill at tab position `t`, `lift` 0 at rest to 1 held. */
export function pillFrame(cells: readonly ScrubCell[], widthOf: (index: number) => number, t: number, lift: number, stretch = SCRUB_STRETCH_PX, height = 52): PillFrame {
  const end = cells.length - 1;
  const inside = Math.min(end, Math.max(0, t));
  const i = Math.min(Math.max(0, end - 1), Math.floor(inside));
  const q = inside - i;
  const c = centreAt(cells, inside);
  const over = centreAt(cells, t) - c;
  // Past an end the leading edge holds and the pill is squeezed against it.
  const squeeze = Math.abs(over);
  const width = widthOf(i) * (1 - q) + widthOf(Math.min(end, i + 1)) * q +
    stretch * Math.sin(Math.PI * q) + 2 * SCRUB_LIFT_PX * lift - squeeze;
  return {
    x: c - width / 2 + Math.sign(over) * squeeze * 0.5,
    width,
    scaleY: 1 + (2 * SCRUB_LIFT_PX * lift) / height,
  };
}

/** Where a released scrub lands: the nearer tab, judged a little ahead of the finger so a flick carries,
 *  and never past a neighbour of where the finger is. */
export function scrubTarget(t: number, tabsPerMs: number, count: number): number {
  const end = count - 1;
  const inside = Math.min(end, Math.max(0, t));
  const low = Math.floor(inside);
  const projected = Math.round(inside + tabsPerMs * 140);
  return Math.min(end, Math.min(Math.ceil(inside), Math.max(low, projected)));
}
