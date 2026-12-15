import { describe, expect, it } from "vitest";
import { hardPaywallInterruptionsAllowed, NO_HARD_PAYWALL_BEFORE } from "../src/lib/paywallDateGate";
import { shouldAutoShowPaywall } from "../src/lib/premiumOffer";

const GATE_MS = Date.parse(NO_HARD_PAYWALL_BEFORE);
const before = Date.parse("2026-12-14T12:00:00-06:00");
const after = Date.parse("2026-12-20T12:00:00-08:00");

const freshUser = {
  onboardingFinished: true,
  record: null,
  accountClaimedAt: null,
  hasBlockingOverlay: false,
};

describe("paywall date gate", () => {
  it("lives in one constant set to Dec 20, 2026", () => {
    expect(NO_HARD_PAYWALL_BEFORE).toBe("2026-12-20T00:00:00-08:00");
    expect(Number.isFinite(GATE_MS)).toBe(true);
  });

  it("blocks hard interruptions before the date and allows them from it", () => {
    expect(hardPaywallInterruptionsAllowed(before)).toBe(false);
    expect(hardPaywallInterruptionsAllowed(new Date(GATE_MS - 1))).toBe(false);
    expect(hardPaywallInterruptionsAllowed(GATE_MS)).toBe(true);
    expect(hardPaywallInterruptionsAllowed(after)).toBe(true);
  });

  it("treats an invalid now as not allowed", () => {
    expect(hardPaywallInterruptionsAllowed(Number.NaN)).toBe(false);
  });

  it("keeps the paywall from opening on its own before the date", () => {
    expect(shouldAutoShowPaywall({ ...freshUser, now: before })).toBe(false);
  });

  it("lets the paywall open on its own after the date while the offer is open", () => {
    expect(shouldAutoShowPaywall({ ...freshUser, now: after })).toBe(true);
  });

  it("does not block a daily reshow after the date", () => {
    const record = {
      variant: "subscribe" as const,
      firstShownAt: "2026-12-19T18:00:00.000Z",
      lastShownAt: "2026-12-19T18:00:00.000Z",
      dismissedAt: "2026-12-19T18:01:00.000Z",
    };
    expect(
      shouldAutoShowPaywall({ ...freshUser, record: record as never, now: after }),
    ).toBe(true);
    expect(
      shouldAutoShowPaywall({ ...freshUser, record: record as never, now: before }),
    ).toBe(false);
  });
});
