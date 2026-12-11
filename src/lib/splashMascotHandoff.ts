import { getWorld, refreshWorld } from "../components/mascot/mascotWorld";

/**
 * Landing hand-off adapter between ColdStartSplash and Today's mascot layer.
 *
 * Post-merge wiring with `t3/mascot-motion` (commit e3a69e94):
 *   `t3/mascot-motion` exports `startFromPerch({ skipGreeting: true })` from
 *   `src/components/mascot/useMascotController.ts`. After merging both branches,
 *   wire them together in ONE line (in `src/main.tsx` or `MascotLayer.tsx`):
 *
 *     registerMascotHandoff(startFromPerch);
 *
 *   Or replace the `registeredTarget` branch in `handOffToMascot` with a direct
 *   `startFromPerch(options)` call. Any call that happens before the target is
 *   registered is buffered in `pendingOptions` and replayed immediately on
 *   registration, matching `startFromPerch`'s own pending-handoff contract.
 *
 * Exclusive buddy ownership (no double buddy, zero edits to `src/components/mascot/`):
 *   While the splash owns the buddy (from mount through landing), `claimSplashBuddy()`
 *   sets `data-splash-owns-buddy="true"` on `<html>`, which hides `[data-mascot-layer]`
 *   via CSS in `cold-start-splash.css` while keeping `[data-mascot-home]` (Today's empty
 *   40 pt soft perch) visible and measurable. In the exact commit that unmounts the splash
 *   (or begins a skip / Reduce Motion crossfade), `handOffToMascot({ skipGreeting: true })`
 *   clears `data-splash-owns-buddy` synchronously so Today's buddy takes over at P0 in the
 *   same frame with no double buddy and no pop.
 */

export interface MascotHandoffOptions {
  skipGreeting?: boolean;
}

export type MascotHandoffTarget = (options: MascotHandoffOptions) => void;

export const SPLASH_MASCOT_HANDOFF_EVENT = "mike:splash-mascot-handoff";
export const SPLASH_OWNS_BUDDY_ATTR = "data-splash-owns-buddy";

/**
 * Matches `MascotLayer`'s `ART_BOX` (67 px on the 107.1 SVG grid -> 46 pt body height
 * at P0) and feet line (grid y 96.4 / 107.1).
 */
export const PERCH_ART_BOX_PX = 67;
export const PERCH_FEET_IN_BOX_PX = Math.round((96.4 / 107.1) * PERCH_ART_BOX_PX * 10) / 10;

let registeredTarget: MascotHandoffTarget | null = null;
let pendingOptions: MascotHandoffOptions | null = null;

/** Register `startFromPerch` from `useMascotController.ts` after merging `t3/mascot-motion`. */
export function registerMascotHandoff(target: MascotHandoffTarget | null): void {
  registeredTarget = target;
  if (target && pendingOptions) {
    const opts = pendingOptions;
    pendingOptions = null;
    target(opts);
  }
}

/** Test helper: reset adapter state between runs. */
export function resetMascotHandoffForTest(): void {
  registeredTarget = null;
  pendingOptions = null;
  releaseSplashBuddy();
}

/** Hide `[data-mascot-layer]` while the splash overlay owns the visible buddy. */
export function claimSplashBuddy(): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute(SPLASH_OWNS_BUDDY_ATTR, "true");
  }
}

/** Reveal `[data-mascot-layer]` synchronously when the splash releases ownership. */
export function releaseSplashBuddy(): void {
  if (typeof document !== "undefined") {
    document.documentElement.removeAttribute(SPLASH_OWNS_BUDDY_ATTR);
  }
}

/**
 * Pass control from the splash's landed buddy copy to Today's mascot controller
 * in state `home` (never `settled`), skipping the app-open wave greeting.
 */
export function handOffToMascot(options: MascotHandoffOptions = { skipGreeting: true }): void {
  const resolved: MascotHandoffOptions = { skipGreeting: options.skipGreeting ?? true };
  releaseSplashBuddy();
  if (registeredTarget) {
    pendingOptions = null;
    registeredTarget(resolved);
  } else {
    pendingOptions = resolved;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SPLASH_MASCOT_HANDOFF_EVENT, {
        detail: { state: "home" as const, skipGreeting: resolved.skipGreeting },
      }),
    );
  }
}

export interface PerchTargetBox {
  /** Top-left and size of MascotLayer's `.mk-buddy` art box at P0 in viewport CSS px. */
  left: number;
  top: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/**
 * Measure the header P0 perch (`[data-mascot-home]`) ONCE right before beat 4.
 * One layout read, never per frame. Uses `useMascotWorld().home` when no DOM
 * override is needed, and syncs `refreshWorld()` once if the live slot moved
 * (e.g. after `--mike-safe-top` settled) so `MascotLayer` lands on the exact same pixel.
 */
export function measurePerchTarget(): PerchTargetBox | null {
  if (typeof document === "undefined") return null;
  const cached = getWorld().home;
  let home = cached && cached.w > 0 && cached.h > 0 ? cached : null;

  const el = document.querySelector<HTMLElement>("[data-mascot-home]");
  if (el) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const live = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
      if (!home || Math.abs(home.x - live.x) > 0.5 || Math.abs(home.y - live.y) > 0.5) {
        home = live;
        refreshWorld();
      }
    }
  }

  if (!home) return null;
  const feetY = home.y + home.h - 2;
  const left = Math.round(home.x + home.w / 2 - PERCH_ART_BOX_PX / 2);
  const top = Math.round(feetY - PERCH_FEET_IN_BOX_PX);
  return {
    left,
    top,
    width: PERCH_ART_BOX_PX,
    height: PERCH_ART_BOX_PX,
    centerX: left + PERCH_ART_BOX_PX / 2,
    centerY: top + PERCH_ART_BOX_PX / 2,
  };
}
