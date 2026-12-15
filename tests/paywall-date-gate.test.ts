import { describe, expect, it, vi } from "vitest";
import {
  HARD_PAYWALL_DELAY_AFTER_OFFER_MS,
  HARD_PAYWALL_START_MS,
  isHardPaywallActive,
} from "../src/lib/paywallDateGate";
import { gatePremiumFeature, isFeatureGatingActive, PREMIUM_USAGE_STORAGE_KEY } from "../src/lib/premiumGate";
import {
  isOfferOpen,
  PREMIUM_OFFER_DEADLINE,
  PREMIUM_OFFER_DEADLINE_MS,
  shouldAutoShowPaywall,
  shouldShowTodayPremiumBanner,
} from "../src/lib/premiumOffer";

const justBefore = PREMIUM_OFFER_DEADLINE_MS - 1;
const justAfter = PREMIUM_OFFER_DEADLINE_MS + 1;

const freshUser = { onboardingFinished: true, record: null, accountClaimedAt: null, hasBlockingOverlay: false };
const skippedYesterday = {
  variant: "subscribe" as const,
  firstShownAt: "2026-12-19T18:00:00.000Z",
  lastShownAt: "2026-12-19T18:00:00.000Z",
  dismissedAt: "2026-12-19T18:01:00.000Z",
  claimedAt: null,
};

/** In-memory storage with the free daily allowance already used up. */
function exhaustedAllowance(now: number): Storage {
  const d = new Date(now);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const data = new Map<string, string>([[PREMIUM_USAGE_STORAGE_KEY, JSON.stringify({ date, counts: { ask_mike: 99 } })]]);
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, v); },
  };
}

describe("hard paywall start", () => {
  it("is derived from the founding offer deadline, so the dates never disagree", () => {
    expect(PREMIUM_OFFER_DEADLINE).toBe("2026-12-20T23:59:59-08:00");
    expect(HARD_PAYWALL_DELAY_AFTER_OFFER_MS).toBe(0);
    expect(HARD_PAYWALL_START_MS).toBe(PREMIUM_OFFER_DEADLINE_MS);
  });

  it("never overlaps the offer: at every instant exactly one of them is on", () => {
    for (const t of [justBefore - 86_400_000, justBefore, PREMIUM_OFFER_DEADLINE_MS, justAfter, justAfter + 86_400_000]) {
      expect(isOfferOpen(t)).toBe(!isHardPaywallActive(t));
    }
  });

  it("treats an invalid now as not active", () => {
    expect(isHardPaywallActive(Number.NaN)).toBe(false);
  });
});

describe("just before the deadline: founding-member offer unchanged", () => {
  it("still opens the offer screen on its own, and reshows it a day after a skip", () => {
    expect(isOfferOpen(justBefore)).toBe(true);
    expect(shouldAutoShowPaywall({ ...freshUser, now: justBefore })).toBe(true);
    expect(shouldAutoShowPaywall({ ...freshUser, record: skippedYesterday, now: justBefore })).toBe(true);
    expect(shouldShowTodayPremiumBanner({ ...freshUser, record: skippedYesterday, now: justBefore })).toBe(true);
  });

  it("keeps premium features free, with no hard paywall", async () => {
    const register = vi.fn();
    expect(isHardPaywallActive(justBefore)).toBe(false);
    expect(isFeatureGatingActive(justBefore)).toBe(false);
    await expect(
      gatePremiumFeature("ask_mike", { isPremium: false, now: justBefore, storage: exhaustedAllowance(justBefore), isNative: true, register }),
    ).resolves.toEqual({ allowed: true, reason: "before_deadline" });
    expect(register).not.toHaveBeenCalled();
  });
});

describe("just after the deadline: hard paywall active", () => {
  it("turns the hard paywall on and retires the founding-member offer screen", () => {
    expect(isOfferOpen(justAfter)).toBe(false);
    expect(isHardPaywallActive(justAfter)).toBe(true);
    expect(isFeatureGatingActive(justAfter)).toBe(true);
    expect(shouldAutoShowPaywall({ ...freshUser, now: justAfter })).toBe(false);
    expect(shouldShowTodayPremiumBanner({ ...freshUser, record: skippedYesterday, now: justAfter })).toBe(false);
  });

  it("sends a non-premium user past the free allowance to the paywall placement", async () => {
    const register = vi.fn().mockResolvedValue({ result: "paywall_declined" });
    await expect(
      gatePremiumFeature("ask_mike", { isPremium: false, now: justAfter, storage: exhaustedAllowance(justAfter), isNative: true, register }),
    ).resolves.toEqual({ allowed: false, reason: "paywall_declined" });
    expect(register).toHaveBeenCalledWith("ask_mike", expect.objectContaining({ feature: "ask_mike" }));
  });

  it("lets Premium through", async () => {
    await expect(gatePremiumFeature("ask_mike", { isPremium: true, now: justAfter, isNative: true })).resolves.toEqual({
      allowed: true,
      reason: "premium",
    });
  });
});
