/* Push and pop between the Add food sheet's screens (search → Food details and back).
 *
 * Where the engine has View Transitions (iOS 18 WKWebView, Safari 18, Chromium) both
 * screens are on screen at once: a still picture of the old screen and the live new one
 * move together on Mike's S-curve, like a navigation stack. A push slides Food details in
 * from the right over the results, which drift left and dim; a pop slides Food details
 * off to the right and the results glide back. An edge-swipe pop starts from where the
 * finger let go, so the page never snaps back before it leaves.
 *
 * Only the sheet's scroll pane and footer are named (sheet-motion.css); the root is not
 * captured, so the rest of the app stays live. The pictures' animations are held until
 * the first frame that paints them (see holdUntilPainted.ts).
 *
 * Elsewhere (older WebKit, unit tests) and under Reduce Motion the update runs at once
 * and AddFoodSheet plays its own single-pane S-curve. */

import { flushSync } from "react-dom";
import { MOTION_S_CURVE, MOTION_S_CURVE_RELEASE } from "./motionTokens";
import { PAINT_HOLD_MAX_MS } from "./holdUntilPainted";

export type SheetRouteDirection = "push" | "pop";

export interface SheetRouteRelease {
  /** How far the finger had dragged the page when it let go, px. */
  dx: number;
  width: number;
  /** Release velocity, px/ms. */
  vx: number;
}

interface ViewTransitionLike {
  finished: Promise<unknown>;
  ready: Promise<unknown>;
  updateCallbackDone: Promise<unknown>;
}

type StartViewTransition = (update: () => void) => ViewTransitionLike;

export const SHEET_ROUTE_MS = { push: 380, pop: 340 } as const;

const TRAVEL_PROPERTIES = ["--sheet-vt-old-to", "--sheet-vt-new-from", "--sheet-vt-new-opacity", "--sheet-vt-ms", "--sheet-vt-ease"];

let active = false;

/** True while a View Transition is moving the sheet's screens, so the sheet's own
 *  fallback animation does not play on top of it. */
export function sheetRouteTransitionActive(): boolean {
  return active;
}

function reducedMotion(): boolean {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function starter(): StartViewTransition | null {
  if (typeof document === "undefined") return null;
  const start = (document as unknown as { startViewTransition?: StartViewTransition }).startViewTransition;
  if (typeof start !== "function") return null;
  try {
    if (typeof CSS === "undefined" || !CSS.supports("view-transition-name", "mike-sheet-pane")) return null;
  } catch {
    return null;
  }
  const root = document.documentElement;
  // Never stack on another transition (onboarding steps, the language crossfade).
  if (active || root.hasAttribute("data-onb-vt") || root.hasAttribute("data-onb-today") || root.hasAttribute("data-locale-swap")) return null;
  return start.bind(document);
}

/** Pane travel for the S-curve, as px (WKWebView runs pixel keyframes on the compositor;
 *  percentages made Core Animation jump to the end state, see exitGhost.ts). */
function setTravel(direction: SheetRouteDirection, width: number, release?: SheetRouteRelease): void {
  const root = document.documentElement;
  const w = Math.max(1, Math.round(width));
  const progress = release ? Math.max(0, Math.min(1, release.dx / Math.max(1, release.width))) : 0;
  const parallax = Math.round(w * 0.28);
  const values: Record<string, string> = direction === "push"
    ? {
        "--sheet-vt-old-to": `${-parallax}px`,
        "--sheet-vt-new-from": `${w}px`,
        "--sheet-vt-new-opacity": "1",
      }
    : {
        // The old picture already holds the finger's offset (the drag moved the pane
        // inside the captured scroller), so it only travels the rest of the way.
        "--sheet-vt-old-to": `${Math.max(0, w - Math.round(release?.dx ?? 0))}px`,
        "--sheet-vt-new-from": `${-Math.round(parallax * (1 - progress))}px`,
        "--sheet-vt-new-opacity": (0.72 + 0.28 * progress).toFixed(3),
      };
  let ms: number = SHEET_ROUTE_MS[direction];
  if (release) {
    const remaining = 1 - progress;
    const speed = Math.max(0.6, 1 - Math.min(0.4, Math.abs(release.vx) * 0.3));
    ms = Math.round(Math.max(200, Math.min(SHEET_ROUTE_MS.pop, (170 + remaining * 200) * speed)));
  }
  values["--sheet-vt-ms"] = `${ms}ms`;
  values["--sheet-vt-ease"] = release ? MOTION_S_CURVE_RELEASE : MOTION_S_CURVE;
  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
}

function clearTravel(): void {
  const root = document.documentElement;
  for (const name of TRAVEL_PROPERTIES) root.style.removeProperty(name);
  root.removeAttribute("data-sheet-vt");
}

/** Hold the two pictures at their first keyframe until a frame has shown them. */
function holdPictures(): void {
  let held: Animation[] = [];
  try {
    held = document.getAnimations().filter((animation) => {
      const effect = animation.effect as unknown as { pseudoElement?: string | null } | null;
      const pseudo = effect?.pseudoElement ?? "";
      return pseudo.includes("view-transition") && pseudo.includes("mike-sheet-");
    });
    for (const animation of held) {
      animation.pause();
      animation.currentTime = 0;
    }
  } catch {
    return;
  }
  if (held.length === 0) return;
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
        // The transition ended meanwhile.
      }
    }
  };
  timer = window.setTimeout(release, PAINT_HOLD_MAX_MS);
  requestAnimationFrame(() => requestAnimationFrame(release));
}

/**
 * Run `update` (the dispatch that changes the sheet's screen) inside a push or pop.
 * `prepare` runs first, inside the update, to clear drag styles from the live pane.
 * Returns true when a View Transition carries the motion.
 */
export function runSheetRoute(
  direction: SheetRouteDirection,
  update: () => void,
  options: { release?: SheetRouteRelease; prepare?: () => void } = {},
): boolean {
  const run = () => {
    options.prepare?.();
    update();
  };
  if (typeof document === "undefined" || reducedMotion()) {
    run();
    return false;
  }
  const sheet = document.querySelector<HTMLElement>(".mike-add-sheet[data-sheet-route]:not(.is-exiting)");
  const pane = sheet?.querySelector<HTMLElement>(".mike-add-sheet-scroll") ?? null;
  const start = pane ? starter() : null;
  if (!start || !pane) {
    run();
    return false;
  }
  setTravel(direction, pane.clientWidth || window.innerWidth || 390, options.release);
  document.documentElement.setAttribute("data-sheet-vt", direction);
  active = true;
  let transition: ViewTransitionLike;
  try {
    transition = start(() => {
      flushSync(run);
    });
  } catch {
    active = false;
    clearTravel();
    run();
    return false;
  }
  void transition.ready.then(holdPictures, () => undefined);
  const done = () => {
    active = false;
    clearTravel();
  };
  void transition.finished.then(done, done);
  return true;
}
