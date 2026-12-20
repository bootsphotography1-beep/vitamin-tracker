import { OFFER_CLOSES_MS } from "./premiumOffer";

/**
 * When the hard paywall starts (owner, 2026-12-14). It is derived from
 * PREMIUM_OFFER_DEADLINE (src/lib/premiumOffer.ts), so the two dates can
 * never disagree:
 *
 * - Until the deadline, the founding-member offer runs exactly as before:
 *   free premium features and the offer screen on launch, after onboarding
 *   and once a day as a reshow.
 * - From HARD_PAYWALL_START_MS on, the hard paywall is active: Ask Mike and
 *   AI food scan are gated past their free daily allowance (premiumGate.ts).
 *
 * Since 2026-12-20 the offer closes at OFFER_CLOSES_MS (the earlier of the
 * deadline and the 9:00 PM Central founding-claim close), and the hard paywall's
 * earliest start follows it, so the two still never overlap or leave a gap.
 *
 * To move the date, change PREMIUM_OFFER_DEADLINE. To start the hard paywall
 * later than the offer's end, raise HARD_PAYWALL_DELAY_AFTER_OFFER_MS; it can
 * never start before the offer ends. Since Build 162 the hard paywall also needs
 * the PostHog flag `paywall_enabled` on (premiumGate.ts isFeatureGatingActive):
 * this date is the earliest it can start, the flag is Fin's switch.
 */
export const HARD_PAYWALL_DELAY_AFTER_OFFER_MS = 0;

export const HARD_PAYWALL_START_MS =
  OFFER_CLOSES_MS + Math.max(0, HARD_PAYWALL_DELAY_AFTER_OFFER_MS);

/** True once the hard paywall is on. `now` is injectable for tests. */
export function isHardPaywallActive(now?: number | Date): boolean {
  const nowMs = now === undefined ? Date.now() : now instanceof Date ? now.getTime() : now;
  return Number.isFinite(nowMs) && nowMs >= HARD_PAYWALL_START_MS;
}
