import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getSuperPropertiesForTests,
  onAnalyticsEvent,
  registerSuperProperties,
  resetAnalyticsForTests,
  trackEvent,
  type AnalyticsRecord,
} from "../src/lib/analytics";
import * as premiumOffer from "../src/lib/premiumOffer";
import {
  PAYWALL_CTA_LABELS,
  PREMIUM_BENEFITS,
  PREMIUM_OFFER_DEADLINE,
  PREMIUM_OFFER_DEADLINE_MS,
  FOUNDING_CLAIMS_CLOSE_MS,
  OFFER_CLOSES_MS,
  PREMIUM_PAYWALL_STORAGE_KEY,
  PREMIUM_PRICES,
  formatOfferCountdown,
  getOrAssignPaywallVariant,
  getPaywallDevOverride,
  isEarlierCalendarDay,
  isOfferOpen,
  markPaywallClaimed,
  markPaywallDismissed,
  markPaywallShown,
  pickRandomPaywallVariant,
  readPaywallRecord,
  registerPaywallVariantSuperProperty,
  shouldAutoShowPaywall,
  shouldShowTodayPremiumBanner,
  syncPaywallRecordWithAccount,
  trackPremiumBannerTapped,
  trackPremiumClaimed,
  trackPremiumPaywallCtaTapped,
  trackPremiumPaywallDismissed,
  trackPremiumPaywallViewed,
  trackPremiumSigninStarted,
  writePaywallRecord,
  type PremiumPaywallRecord,
} from "../src/lib/premiumOffer";

describe("premiumOffer", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnalyticsForTests();
  });

  describe("offer deadline & landing/config.js equality", () => {
    it("matches offerDeadline in landing/config.js", () => {
      const configPath = resolve(process.cwd(), "landing/config.js");
      const text = readFileSync(configPath, "utf8");
      const match = text.match(/offerDeadline:\s*["']([^"']+)["']/);
      expect(match).not.toBeNull();
      expect(match?.[1]).toBe(PREMIUM_OFFER_DEADLINE);
    });

    it("closes free founding claims at 9:00 PM Central tonight, before the original deadline", () => {
      expect(FOUNDING_CLAIMS_CLOSE_MS).toBe(Date.parse("2026-12-21T03:00:00Z"));
      expect(OFFER_CLOSES_MS).toBe(FOUNDING_CLAIMS_CLOSE_MS);
      expect(OFFER_CLOSES_MS).toBeLessThan(PREMIUM_OFFER_DEADLINE_MS);
      expect(isOfferOpen(Date.parse("2026-12-20T20:59:59-06:00"))).toBe(true);
      expect(isOfferOpen(Date.parse("2026-12-20T21:00:00-06:00"))).toBe(false);
      expect(isOfferOpen(Date.parse("2026-12-20T23:00:00-08:00"))).toBe(false);
    });

    it("reports open strictly before the close and closed at/after it", () => {
      expect(isOfferOpen(OFFER_CLOSES_MS - 1)).toBe(true);
      expect(isOfferOpen(new Date(OFFER_CLOSES_MS - 1000))).toBe(true);
      expect(isOfferOpen(OFFER_CLOSES_MS)).toBe(false);
      expect(isOfferOpen(OFFER_CLOSES_MS + 1)).toBe(false);
      expect(isOfferOpen(PREMIUM_OFFER_DEADLINE_MS)).toBe(false);
      expect(isOfferOpen(Number.NaN)).toBe(false);
    });
  });

  describe("countdown formatter", () => {
    it("formats multi-day countdown with d/h/m/s and minute-resolution SR label", () => {
      const offsetMs = ((12 * 24 + 15) * 3600 + 42 * 60 + 9) * 1000;
      const parts = formatOfferCountdown(OFFER_CLOSES_MS - offsetMs);

      expect(parts.isExpired).toBe(false);
      expect(parts.isLastDay).toBe(false);
      expect(parts.days).toBe(12);
      expect(parts.hours).toBe(15);
      expect(parts.minutes).toBe(42);
      expect(parts.seconds).toBe(9);
      expect(parts.paddedHours).toBe("15");
      expect(parts.paddedMinutes).toBe("42");
      expect(parts.paddedSeconds).toBe("09");
      expect(parts.variantBLabel).toBe("12 days · 15:42:09 left");
      expect(parts.bannerLabel).toBe("Claim closes in 12d 15h");
      expect(parts.screenReaderLabel).toBe("Claim closes in 12 days, 15 hours, 42 minutes");
      expect(parts.screenReaderLabel).not.toMatch(/second/i);
    });

    it("uses singular day label when 1 day remains", () => {
      const offsetMs = ((1 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000;
      const parts = formatOfferCountdown(OFFER_CLOSES_MS - offsetMs);

      expect(parts.isLastDay).toBe(false);
      expect(parts.variantBLabel).toBe("1 day · 03:04:05 left");
      expect(parts.bannerLabel).toBe("Claim closes in 1d 3h");
      expect(parts.screenReaderLabel).toBe("Claim closes in 1 day, 3 hours, 4 minutes");
    });

    it("switches to Last day · HH:MM:SS under 24 hours", () => {
      const offsetMs = (5 * 3600 + 12 * 60 + 30) * 1000;
      const parts = formatOfferCountdown(OFFER_CLOSES_MS - offsetMs);

      expect(parts.isExpired).toBe(false);
      expect(parts.isLastDay).toBe(true);
      expect(parts.lastDayLabel).toBe("Last day · 05:12:30");
      expect(parts.variantBLabel).toBe("Last day · 05:12:30");
      expect(parts.bannerLabel).toBe("Last day · 05:12:30");
      expect(parts.screenReaderLabel).toBe("Last day, 5 hours, 12 minutes left");
      expect(parts.screenReaderLabel).not.toMatch(/30/);
    });

    it("returns zeroed expired parts when deadline has passed", () => {
      const parts = formatOfferCountdown(OFFER_CLOSES_MS);
      expect(parts.totalMs).toBe(0);
      expect(parts.days).toBe(0);
      expect(parts.hours).toBe(0);
      expect(parts.minutes).toBe(0);
      expect(parts.seconds).toBe(0);
      expect(parts.paddedHours).toBe("00");
      expect(parts.paddedMinutes).toBe("00");
      expect(parts.paddedSeconds).toBe("00");
      expect(parts.isExpired).toBe(true);
      expect(parts.isLastDay).toBe(false);
    });
  });

  describe("benefits & prices", () => {
    it("exports the owner-confirmed monthly and yearly prices and omits anchor price", () => {
      expect(PREMIUM_PRICES).toEqual({ monthly: "$5/mo", yearly: "$30/yr" });
      expect("PREMIUM_ANCHOR_YEARLY_PRICE" in premiumOffer).toBe(false);
    });

    it("maps each CTA variant to its exact button label", () => {
      expect(PAYWALL_CTA_LABELS).toEqual({
        subscribe: "Subscribe forever — it's free",
        claim: "Claim my free Premium",
      });
    });

    it("defines the 5 benefits in exact order with 4 chip short labels", () => {
      expect(PREMIUM_BENEFITS).toEqual([
        { id: "log", label: "Log by text, voice and photo", shortLabel: "Log by text, voice & photo" },
        { id: "scan", label: "AI food scanning", shortLabel: "AI scanning" },
        { id: "mcp", label: "Connect your AI (MCP)", shortLabel: "Connect your AI (MCP)" },
        { id: "future", label: "Every future Premium feature", shortLabel: "Future features" },
        { id: "nopaywall", label: "Never see a paywall again" },
      ]);
      expect(PREMIUM_BENEFITS.filter((b) => b.shortLabel !== undefined).map((b) => b.shortLabel)).toEqual([
        "Log by text, voice & photo",
        "AI scanning",
        "Connect your AI (MCP)",
        "Future features",
      ]);
      for (const benefit of PREMIUM_BENEFITS) {
        expect(benefit.label).not.toMatch(/chart|sleep|vitamin/i);
        if (benefit.shortLabel) {
          expect(benefit.shortLabel).not.toMatch(/chart|sleep|vitamin/i);
        }
      }
    });
  });

  describe("A/B assignment, persistence, account sync & dev override", () => {
    it("draws roughly 50/50 over 10,000 samples", () => {
      let subscribeCount = 0;
      const total = 10_000;
      for (let i = 0; i < total; i += 1) {
        if (pickRandomPaywallVariant() === "subscribe") subscribeCount += 1;
      }
      expect(subscribeCount).toBeGreaterThan(4600);
      expect(subscribeCount).toBeLessThan(5400);
    });

    it("persists assigned variant and stays stable across calls", () => {
      const first = getOrAssignPaywallVariant();
      const second = getOrAssignPaywallVariant();
      expect(second).toBe(first);

      const stored = readPaywallRecord();
      expect(stored).toEqual({
        variant: first,
        firstShownAt: null,
        dismissedAt: null,
        claimedAt: null,
      });
    });

    it("restores accountVariant on reinstall and syncs claimedAt", () => {
      const assigned = getOrAssignPaywallVariant({ accountVariant: "claim" });
      expect(assigned).toBe("claim");
      expect(readPaywallRecord()?.variant).toBe("claim");

      window.localStorage.clear();
      const synced = syncPaywallRecordWithAccount({
        accountVariant: "claim",
        accountClaimedAt: "2026-12-08T10:00:00.000Z",
      });
      expect(synced).toEqual({
        variant: "claim",
        firstShownAt: null,
        dismissedAt: null,
        claimedAt: "2026-12-08T10:00:00.000Z",
      });
    });

    it("preserves pendingClaimAt in storage and clears it on claim", () => {
      writePaywallRecord({
        variant: "subscribe",
        firstShownAt: "2026-12-07T10:00:00.000Z",
        dismissedAt: null,
        claimedAt: null,
        pendingClaimAt: "2026-12-07T10:05:00.000Z",
      });
      const read = readPaywallRecord();
      expect(read?.pendingClaimAt).toBe("2026-12-07T10:05:00.000Z");

      const claimed = markPaywallClaimed("2026-12-07T10:06:00.000Z");
      expect(claimed.claimedAt).toBe("2026-12-07T10:06:00.000Z");
      expect(claimed.pendingClaimAt).toBeNull();
    });

    it("tracks shown and dismissed timestamps without clobbering firstShownAt", () => {
      const shownAt = new Date("2026-12-07T12:00:00.000Z");
      const laterDismiss = new Date("2026-12-07T12:01:00.000Z");
      markPaywallShown("subscribe", shownAt);
      const dismissed = markPaywallDismissed("subscribe", laterDismiss);

      expect(dismissed.firstShownAt).toBe(shownAt.toISOString());
      expect(dismissed.dismissedAt).toBe(laterDismiss.toISOString());
      expect(JSON.parse(window.localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!).variant).toBe("subscribe");
    });

    it("honors dev override on web/dev builds and blocks it on native production", () => {
      expect(getPaywallDevOverride("?paywall=claim", { isDev: false, isNative: false })).toBe("claim");
      expect(getPaywallDevOverride("?paywall=subscribe", { isDev: true, isNative: true })).toBe("subscribe");
      expect(getPaywallDevOverride("?paywall=claim", { isDev: false, isNative: true })).toBeNull();
      expect(getPaywallDevOverride("?paywall=invalid", { isDev: true, isNative: false })).toBeNull();

      writePaywallRecord({
        variant: "subscribe",
        firstShownAt: null,
        dismissedAt: null,
        claimedAt: null,
      });
      expect(
        getOrAssignPaywallVariant({ search: "?paywall=claim", isDev: true, isNative: false }),
      ).toBe("claim");
      // Dev override should not overwrite the persisted assignment
      expect(readPaywallRecord()?.variant).toBe("subscribe");
    });

    it("re-assigns a stored legacy variant once, preserving every timestamp", () => {
      window.localStorage.setItem(
        PREMIUM_PAYWALL_STORAGE_KEY,
        JSON.stringify({
          variant: "pass",
          firstShownAt: "2026-12-06T09:00:00.000Z",
          dismissedAt: "2026-12-06T10:00:00.000Z",
          claimedAt: null,
          pendingClaimAt: "2026-12-06T11:00:00.000Z",
        }),
      );

      const migrated = readPaywallRecord()!;
      expect(["subscribe", "claim"]).toContain(migrated.variant);
      expect(migrated).toMatchObject({
        firstShownAt: "2026-12-06T09:00:00.000Z",
        dismissedAt: "2026-12-06T10:00:00.000Z",
        claimedAt: null,
        pendingClaimAt: "2026-12-06T11:00:00.000Z",
      });
      // The migrated record is persisted immediately, so every later read is stable.
      expect(readPaywallRecord()?.variant).toBe(migrated.variant);
      expect(getOrAssignPaywallVariant()).toBe(migrated.variant);
      expect(JSON.parse(window.localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY)!).variant).toBe(
        migrated.variant,
      );
    });

    it("treats a legacy account variant as unset and assigns a current variant", () => {
      const assigned = getOrAssignPaywallVariant({ accountVariant: "pass" as never });
      expect(["subscribe", "claim"]).toContain(assigned);
      expect(readPaywallRecord()?.variant).toBe(assigned);

      window.localStorage.clear();
      // Legacy metadata is treated as unset: there is nothing to sync from it.
      expect(syncPaywallRecordWithAccount({ accountVariant: "note" as never })).toBeNull();
      // The controller assigns and saves back a current value instead.
      const fresh = getOrAssignPaywallVariant({ accountVariant: "note" as never });
      expect(["subscribe", "claim"]).toContain(fresh);
    });
  });

  describe("AC9 auto-show matrix & AC10 banner matrix", () => {
    const openNow = Date.parse("2026-12-10T12:00:00.000Z");
    const closedNow = PREMIUM_OFFER_DEADLINE_MS + 1000;
    const freshRecord: PremiumPaywallRecord = {
      variant: "subscribe",
      firstShownAt: null,
      dismissedAt: null,
      claimedAt: null,
    };

    it("enforces AC9 show rules", () => {
      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: freshRecord,
          hasBlockingOverlay: false,
        }),
      ).toBe(true);

      expect(
        shouldAutoShowPaywall({
          now: closedNow,
          onboardingFinished: true,
          record: freshRecord,
          hasBlockingOverlay: false,
        }),
      ).toBe(false);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: false,
          record: freshRecord,
          hasBlockingOverlay: false,
        }),
      ).toBe(false);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: freshRecord,
          hasBlockingOverlay: true,
        }),
      ).toBe(false);

      // Skipped yesterday: the offer comes back today (owner, 2026-12-09).
      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: { ...freshRecord, firstShownAt: "2026-12-09T10:00:00.000Z", dismissedAt: "2026-12-09T10:00:00.000Z" },
          hasBlockingOverlay: false,
        }),
      ).toBe(true);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: { ...freshRecord, firstShownAt: "2026-12-09T10:00:00.000Z" },
          hasBlockingOverlay: false,
        }),
      ).toBe(true);

      // Never twice in one day: shown or skipped earlier today stays closed.
      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: { ...freshRecord, firstShownAt: "2026-12-09T10:00:00.000Z", lastShownAt: "2026-12-10T09:00:00.000Z", dismissedAt: "2026-12-10T09:01:00.000Z" },
          hasBlockingOverlay: false,
        }),
      ).toBe(false);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: { ...freshRecord, dismissedAt: "2026-12-10T08:00:00.000Z" },
          hasBlockingOverlay: false,
        }),
      ).toBe(false);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: { ...freshRecord, claimedAt: "2026-12-09T10:00:00.000Z" },
          hasBlockingOverlay: false,
        }),
      ).toBe(false);

      expect(
        shouldAutoShowPaywall({
          now: openNow,
          onboardingFinished: true,
          record: freshRecord,
          accountClaimedAt: "2026-12-09T10:00:00.000Z",
          hasBlockingOverlay: false,
        }),
      ).toBe(false);
    });

    it("enforces AC10 banner rules and calendar-day comparison", () => {
      const todayNoon = new Date(2026, 11, 10, 12, 0, 0);
      const todayMorning = new Date(2026, 11, 10, 8, 0, 0).toISOString();
      const yesterdayLate = new Date(2026, 11, 9, 23, 30, 0).toISOString();

      expect(isEarlierCalendarDay(todayMorning, todayNoon)).toBe(false);
      expect(isEarlierCalendarDay(yesterdayLate, todayNoon)).toBe(true);

      expect(
        shouldShowTodayPremiumBanner({
          now: todayNoon,
          onboardingFinished: true,
          record: {
            variant: "claim",
            firstShownAt: yesterdayLate,
            dismissedAt: yesterdayLate,
            claimedAt: null,
          },
        }),
      ).toBe(true);

      expect(
        shouldShowTodayPremiumBanner({
          now: todayNoon,
          onboardingFinished: true,
          record: {
            variant: "claim",
            firstShownAt: todayMorning,
            dismissedAt: todayMorning,
            claimedAt: null,
          },
        }),
      ).toBe(false);

      expect(
        shouldShowTodayPremiumBanner({
          now: todayNoon,
          onboardingFinished: true,
          record: {
            variant: "claim",
            firstShownAt: yesterdayLate,
            dismissedAt: yesterdayLate,
            claimedAt: todayMorning,
          },
        }),
      ).toBe(false);

      expect(
        shouldShowTodayPremiumBanner({
          now: closedNow,
          onboardingFinished: true,
          record: {
            variant: "claim",
            firstShownAt: yesterdayLate,
            dismissedAt: yesterdayLate,
            claimedAt: null,
          },
        }),
      ).toBe(false);
    });
  });

  describe("analytics super property & premium event helpers", () => {
    it("registers paywall_variant super property and attaches it to events", () => {
      const events: AnalyticsRecord[] = [];
      const unsub = onAnalyticsEvent((rec) => events.push(rec));

      registerPaywallVariantSuperProperty("claim");
      expect(getSuperPropertiesForTests()).toEqual({ paywall_variant: "claim" });

      trackPremiumPaywallViewed("claim", "launch");
      trackPremiumPaywallCtaTapped("claim", "launch");
      trackPremiumPaywallDismissed("claim", "escape");
      trackPremiumSigninStarted("claim");
      trackPremiumClaimed("claim", true);
      trackPremiumBannerTapped("claim");

      expect(events.map((e) => e.event)).toEqual([
        "premium_paywall_viewed",
        "premium_paywall_cta_tapped",
        "premium_paywall_dismissed",
        "premium_signin_started",
        "premium_claimed",
        "premium_banner_tapped",
      ]);

      for (const rec of events) {
        expect(rec.properties.paywall_variant).toBe("claim");
      }
      expect(events[0].properties.trigger).toBe("launch");
      expect(events[2].properties.method).toBe("escape");
      expect(events[4].properties.was_guest).toBe(true);

      // Event-specific properties override super properties if needed
      registerSuperProperties({ paywall_variant: "claim" });
      trackEvent("premium_banner_tapped", { paywall_variant: "override" });
      expect(events[6].properties.paywall_variant).toBe("override");

      unsub();
      resetAnalyticsForTests();
      expect(getSuperPropertiesForTests()).toEqual({});
    });
  });
});
