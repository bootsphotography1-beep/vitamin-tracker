/**
 * Landing hand-off adapter between ColdStartSplash and Today's buddy.
 *
 * Today's buddy is a face drawn inside the header slot (`[data-mascot-home]`, in the scroll content). The splash does
 * not fly a buddy over Today: it fades its own full-body buddy out at the centre, and at the landing beat it calls
 * `handOffToMascot({ skipGreeting: true })`, which releases the ownership flag and tells the mascot controller to rest
 * (`startFromPerch`, registered from `src/main.tsx`); the face in the header slot then fades in (`data-splash-fade`).
 *
 * Exclusive buddy ownership (zero edits to `src/components/mascot/`): while the splash owns the buddy (from mount
 * through the landing beat) `claimSplashBuddy()` sets `data-splash-owns-buddy="true"` on `<html>`, which hides the
 * face in the header slot and the bubble lane via CSS in `cold-start-splash.css` while keeping `[data-mascot-home]`
 * (the empty soft perch) visible. A call before the controller is registered is buffered and replayed on registration.
 */

export interface MascotHandoffOptions {
  skipGreeting?: boolean;
}

export type MascotHandoffTarget = (options: MascotHandoffOptions) => void;

export const SPLASH_MASCOT_HANDOFF_EVENT = "mike:splash-mascot-handoff";
export const SPLASH_OWNS_BUDDY_ATTR = "data-splash-owns-buddy";

let registeredTarget: MascotHandoffTarget | null = null;
let pendingOptions: MascotHandoffOptions | null = null;

/** Register `startFromPerch` from `useMascotController.ts` (done in `src/main.tsx`). */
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
 * Pass control from the splash to Today's buddy (the face in the header slot), skipping the app-open greeting.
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
