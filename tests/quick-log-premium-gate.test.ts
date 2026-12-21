import { describe, expect, it, vi } from "vitest";
import {
  FREE_DAILY_LIMITS,
  PREMIUM_ONLY_FEATURES,
  UNAVAILABLE_MESSAGES,
  gatePremiumFeature,
  isGatedNow,
} from "../src/lib/premiumGate";

// Quick Log is Premium-only (Fin, 2026-12-20), with the same semantics as photo logging.
describe("quick_log premium gating", () => {
  const now = new Date("2026-12-21T12:00:00Z");

  it("is a Premium-only feature with no free allowance", () => {
    expect(PREMIUM_ONLY_FEATURES).toContain("quick_log");
    expect(FREE_DAILY_LIMITS.quick_log).toBe(0);
    expect(isGatedNow("quick_log", { now, paywallEnabled: false })).toBe(true);
    expect(isGatedNow("quick_log", { now, paywallEnabled: true })).toBe(true);
  });

  it("lets Premium (mike_pro or grandfathered) use Quick Log whether or not the paywall is on", async () => {
    for (const paywallEnabled of [false, true]) {
      await expect(gatePremiumFeature("quick_log", { isPremium: true, now, isNative: true, paywallEnabled })).resolves.toEqual({
        allowed: true,
        reason: "premium",
      });
    }
  });

  it("never opens a paywall for a non-Premium person while paywall_enabled is off: calm founding note", async () => {
    for (const isNative of [true, false]) {
      const presentPaywall = vi.fn();
      await expect(
        gatePremiumFeature("quick_log", { isPremium: false, now, isNative, paywallEnabled: false, presentPaywall }),
      ).resolves.toEqual({
        allowed: false,
        reason: "unavailable",
        webMessage: "Quick Log is included for founding members. You can still add food by search or barcode.",
      });
      expect(presentPaywall).not.toHaveBeenCalled();
    }
    expect(UNAVAILABLE_MESSAGES.quick_log).toBe(UNAVAILABLE_MESSAGES.quick_log);
  });

  it("presents the Mike Pro upgrade sheet to a non-Premium person in the iOS app when paywall_enabled is on", async () => {
    const presentPaywall = vi.fn().mockResolvedValue({ result: "paywall_declined" });
    await expect(
      gatePremiumFeature("quick_log", { isPremium: false, now, isNative: true, paywallEnabled: true, presentPaywall }),
    ).resolves.toEqual({ allowed: false, reason: "paywall_declined" });
    expect(presentPaywall).toHaveBeenCalledWith("quick_log", { dailyLimit: 0 });

    const unlock = vi.fn().mockResolvedValue({ result: "unlocked" });
    await expect(
      gatePremiumFeature("quick_log", { isPremium: false, now, isNative: true, paywallEnabled: true, presentPaywall: unlock }),
    ).resolves.toEqual({ allowed: true, reason: "unlocked" });
  });

  it("shows the web Premium message on the web when paywall_enabled is on", async () => {
    await expect(gatePremiumFeature("quick_log", { isPremium: false, now, isNative: false, paywallEnabled: true })).resolves.toEqual({
      allowed: false,
      reason: "web_limit",
      webMessage: "Quick Log is part of Premium in the iOS app.",
    });
  });
});
