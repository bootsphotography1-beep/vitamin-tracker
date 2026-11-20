/* Mike · the header figure and the page refresh (docs/design/mike-daily-flow/
 * mascot-refresh.md · "Mobile pull", board EZYeeAQZ3xFsG8owT7WDih 110:2717).
 *
 *  Pure numbers and rules. No React, no DOM.
 *
 *  The header shows ONE standing Mike. He hops once after a successful
 *  refresh settles, and never under Reduce Motion.
 *
 *  The refresh itself is four phases, and the stylesheet owns what each one
 *  looks like: the surface carries `data-pull-phase` and the offset
 *  `--mike-pull-offset`, both in px. Every number below is the design's or
 *  the gesture's. */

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

/** The pull that first shows the cue: the words need 20 px of room. */
export const HEADER_PULL_CUE_PX = 20;
/** How long the page takes to come back after a refresh, in ms. */
export const REFRESH_SETTLE_MS = 220;
/** How far a finger travels before the axis of the gesture is decided, in px. */
export const PULL_AXIS_SLOP_PX = 6;

/** The four phases of the pull. The stylesheet reads them. */
export type PullPhase = "rest" | "pulling" | "refreshing" | "settling";

/** The axis of a gesture, decided once and kept for its whole life. */
export type PullAxis = "vertical" | "horizontal";

/** Which way the gesture went. A sideways touch is never a pull. */
export function pullAxis(dx: number, dy: number): PullAxis {
  return Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
}

/** The words under the pull. Null when there is nothing to say. */
export function refreshCue(phase: PullPhase, pull: number): string | null {
  if (phase === "refreshing") return "Refreshing…";
  if (phase !== "pulling") return null;
  if (pull >= HEADER_PULL_THRESHOLD_PX) return "Release to refresh";
  if (pull >= HEADER_PULL_CUE_PX) return "Pull to refresh";
  return null;
}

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
