/* Mike · the header figure (docs/design/mike-daily-flow/README.md
 * §"Launch, header, and dock" · Header walk and pull-to-refresh hop,
 * node 102:3593).
 *
 *  Pure numbers and rules. No React, no DOM.
 *
 *  The header shows ONE standing Mike on a rail. He walks a short, bounded
 *  distance at shell entry and after a settled tab change, and he hops once
 *  when a pull at the top of the scroller is released above the threshold.
 *  Every number below is the design's or the gesture's, in px. */

/** How long the header walk takes. */
export const HEADER_WALK_MS = 900;
/** How far Mike travels along the rail during the walk, in px. */
export const HEADER_WALK_TRAVEL_PX = 26;
/** How long the content must settle before a tab change walks Mike. */
export const HEADER_WALK_SETTLE_MS = 240;

/** The pull is damped: the finger travels further than Mike moves. */
export const HEADER_PULL_DAMPING = 0.4;
/** The furthest the pull can take Mike, in px. */
export const HEADER_PULL_MAX_PX = 48;
/** The pull that counts as a hop, in px (after damping). */
export const HEADER_PULL_THRESHOLD_PX = 28;
/** How long the hop takes. */
export const HEADER_HOP_MS = 460;
/** How high the hop rises above the release point, in px. */
export const HEADER_HOP_APEX_PX = 12;

/** The damped pull distance for a finger that travelled `dy` px down. */
export function dampedPull(dy: number): number {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  return Math.min(HEADER_PULL_MAX_PX, dy * HEADER_PULL_DAMPING);
}

/** Is the gesture a downward pull? A horizontal touch never is. */
export function isVerticalPull(dx: number, dy: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  return dy > 0 && Math.abs(dy) > Math.abs(dx);
}

/** Does a pull of this distance earn a hop? */
export function isHopPull(pull: number): boolean {
  return Number.isFinite(pull) && pull >= HEADER_PULL_THRESHOLD_PX;
}

/** The height of the hop's apex above the release point. */
export function hopApex(from: number): number {
  return Math.max(0, from) - HEADER_HOP_APEX_PX;
}

/** Is the element an editable field? A pull never starts inside one. */
export function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}
