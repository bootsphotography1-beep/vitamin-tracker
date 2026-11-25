/* Mike · the dock's selection pill (docs/design/mike-daily-flow/README.md
 * §"Launch, header, and dock" · Glass dock during drag, node 102:3321).
 *
 *  Pure geometry and rules. No React, no DOM.
 *
 *  There is ONE pill, behind the dock's destinations. It is 66–67 px wide
 *  at the 390 px reference, it follows a horizontal finger drag, and it
 *  settles into the selected cell over about 240 ms when the finger lifts.
 *
 *  The centre **Add food** action is NOT a destination: a scrub across it
 *  keeps the last real tab selected and never opens search. Only a
 *  deliberate tap opens search. */

/** Minimum bubble width so short tabs ("You", "Diary") keep a balanced concentric pill. */
export const DOCK_PILL_MIN_WIDTH_PX = 50;
/** Horizontal padding added around a tab's measured content (12 px each side). */
export const DOCK_PILL_PAD_X_PX = 24;
/** Fallback width when cell content width has not been measured yet. */
export const DOCK_PILL_WIDTH_PX = 66;
/** The widest the fallback pill may be when content width is unmeasured. */
export const DOCK_PILL_MAX_WIDTH_PX = 67;
/** How long the pill takes to settle into the selected cell. */
export const DOCK_SETTLE_MS = 240;
/** How far a finger may travel and still count as a tap, in px. */
export const DOCK_TAP_SLOP_PX = 8;
/** The smallest gap between the pill and the edges of its cell. */
export const DOCK_PILL_INSET_PX = 2;

export interface DockCell<T extends string = string> {
  /** The nav item's id. */
  id: T;
  /** The cell's left edge, relative to the dock's left edge. */
  left: number;
  /** The cell's width. */
  width: number;
  /** Measured width of the tab's widest visible child (icon or label). */
  contentWidth?: number;
}

/** Dynamically size the selection pill around a specific tab's content while
 *  staying bounded inside its cell (or falling back cleanly when unmeasured). */
export function pillWidthFor(cellWidth: number, contentWidth?: number): number {
  if (!Number.isFinite(cellWidth) || cellWidth <= 0) return 0;
  const maxWidth = Math.max(24, cellWidth - DOCK_PILL_INSET_PX);
  if (typeof contentWidth === "number" && Number.isFinite(contentWidth) && contentWidth > 0) {
    const fitted = Math.ceil(contentWidth + DOCK_PILL_PAD_X_PX);
    return Math.min(maxWidth, Math.max(Math.min(DOCK_PILL_MIN_WIDTH_PX, maxWidth), fitted));
  }
  return Math.min(DOCK_PILL_WIDTH_PX, maxWidth);
}

/** Where the pill rests inside a cell: centred on it. */
export function restingPillX(cell: DockCell, pillWidth: number): number {
  return cell.left + (cell.width - pillWidth) / 2;
}

/** The cell that contains `x`, or the closest one by its centre. */
export function nearestCell<T extends string>(cells: DockCell<T>[], x: number): DockCell<T> | null {
  if (cells.length === 0) return null;
  let best: DockCell<T> | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const cell of cells) {
    const centre = cell.left + cell.width / 2;
    const distance = Math.abs(centre - x);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cell;
    }
  }
  return best;
}

/** The destination a scrub lands on.
 *
 *  The centre action is not a destination: crossing it keeps the last real
 *  tab selected. The result is the id of the destination, or null when
 *  there is nothing to select. */
export function scrubDestination<T extends string>(
  cells: DockCell<T>[],
  x: number,
  currentId: T,
  actionId: T,
): T | null {
  const cell = nearestCell(cells, x);
  if (!cell) return null;
  if (cell.id === actionId) return currentId;
  return cell.id;
}

/** Clamp a dragged pill position to the span of the dock's cells. */
export function clampPillX(x: number, min: number, max: number): number {
  if (!Number.isFinite(x)) return min;
  if (max < min) return min;
  return Math.min(max, Math.max(min, x));
}

/** Was the gesture a tap rather than a drag? */
export function isTap(distance: number, slop = DOCK_TAP_SLOP_PX): boolean {
  return Number.isFinite(distance) && distance < slop;
}
