/**
 * Paywall date gate (owner, 2026-12-14): before this instant, Home and Today
 * show no hard paywall interruptions, so the premium offer never opens on its
 * own (launch, post-onboarding or daily reshow). The user can still open it
 * themselves from the Today banner or Account.
 *
 * Change the date here and nowhere else. This is app code only: it does not
 * touch any Superwall, paywall, flag or experiment configuration.
 */
export const NO_HARD_PAYWALL_BEFORE = "2026-12-20T00:00:00-08:00";

const NO_HARD_PAYWALL_BEFORE_MS = Date.parse(NO_HARD_PAYWALL_BEFORE);

/** True once hard paywall interruptions are allowed. `now` is injectable for tests. */
export function hardPaywallInterruptionsAllowed(now?: number | Date): boolean {
  const nowMs = now === undefined ? Date.now() : now instanceof Date ? now.getTime() : now;
  return Number.isFinite(nowMs) && nowMs >= NO_HARD_PAYWALL_BEFORE_MS;
}
