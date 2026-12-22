// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaywallClaimedScreen } from "../src/components/premium/PaywallClaimedScreen";
import { foundingRingSuccessAtMs } from "../src/components/premium/foundingRingModel";
import { TodayPremiumBanner } from "../src/components/premium/TodayPremiumBanner";
import { DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import { AccountScreen } from "../src/components/AccountScreen";
import { PremiumProvider } from "../src/state/PremiumContext";
import { applyRemoteFeatureFlags, resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import { computeTotals } from "../src/lib/nutrition";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import {
  PremiumPaywallContext,
  type PremiumPaywallContextValue,
} from "../src/state/PremiumPaywallContext";
import * as haptics from "../src/lib/haptics";
import { OFFER_CLOSES_MS } from "../src/lib/premiumOffer";

const mockAuthState = {
  status: "guest" as "guest" | "authenticated",
  user: null as { email?: string; foundingPremiumClaimedAt?: string | null } | null,
  configured: false,
  busy: false,
  error: null as string | null,
  signOut: vi.fn(async () => ({ ok: true })),
};

vi.mock("../src/state/AuthContext", () => ({
  useAuth: () => mockAuthState,
  useAuthOptional: () => mockAuthState,
}));

vi.mock("../src/state/AppStateContext", () => ({
  useAppState: () => ({ dispatch: vi.fn() }),
}));

vi.mock("../src/components/reference/useNutritionProfile", () => ({
  useNutritionProfile: () => ({ profile: {}, update: vi.fn() }),
}));

vi.mock("../src/components/SyncStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/components/SyncStatus")>()),
  SyncStatusPanel: () => null,
}));

vi.mock("../src/components/DeleteAccountSheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/components/DeleteAccountSheet")>()),
  DeleteAccountSheet: () => null,
}));

vi.mock("../src/components/DataExportPanel", () => ({
  DataExportPanel: () => null,
}));

/* FoundingRing3D owns its own timeline/haptics tests; here it is a stand-in so
 * the claimed-screen integration can drive onLanded/onBurstComplete directly. */
const foundingRingMock = vi.hoisted(() => ({ props: null as any, renders: 0 }));

vi.mock("../src/components/premium/FoundingRing3D", async () => {
  const React = await import("react");
  return {
    FoundingRing3D: (props: any) => {
      foundingRingMock.props = props;
      foundingRingMock.renders += 1;
      return React.createElement("div", {
        "data-testid": "founding-ring",
        "data-active": String(props.active),
        "data-bursting": String(props.bursting),
      });
    },
  };
});

let container: HTMLDivElement;
let root: Root;

function renderNode(node: ReactNode) {
  act(() => {
    root.render(node);
  });
}

function makePaywallContext(overrides: Partial<PremiumPaywallContextValue> = {}): PremiumPaywallContextValue {
  return {
    isClaimed: false,
    claimedAt: null,
    isOfferOpen: true,
    showTodayBanner: false,
    openPaywall: vi.fn(),
    ...overrides,
  };
}

describe("PaywallClaimedScreen", () => {
  const claimedAt = "2026-12-07T18:00:00Z";

  const sheet = () => container.querySelector<HTMLElement>(".pw-sheet")!;
  const cta = () => container.querySelector<HTMLButtonElement>(".pw-cta")!;
  const ring = () => foundingRingMock.props;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    foundingRingMock.props = null;
    foundingRingMock.renders = 0;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("mounts FoundingRing3D behind the copy and reveals the copy only on onLanded (no success haptic here)", () => {
    const hapticSpy = vi.spyOn(haptics, "haptic").mockImplementation(() => {});
    const onDone = vi.fn();

    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("data-variant")).toBe("claimed");
    expect(dialog.querySelector(".pw-close")).toBeNull();
    expect(container.querySelector('[data-testid="founding-ring"]')).not.toBeNull();
    expect(ring().active).toBe(true);
    expect(ring().bursting).toBe(false);
    expect(ring().freeze).toBeNull();

    const text = dialog.textContent ?? "";
    expect(text).toContain("You're a founding member");
    expect(text).toContain("Premium is yours, free, for as long as Mike exists. Thank you for being here early.");
    expect(text).toContain("Mike");
    expect(text).toContain("Founding member");
    expect(text).toContain("Claimed Dec 7, 2026");
    expect(text).toContain("Free forever");

    expect(sheet().classList.contains("is-landed")).toBe(false);
    expect(hapticSpy).not.toHaveBeenCalled();

    act(() => ring().onLanded());
    expect(sheet().classList.contains("is-landed")).toBe(true);
    expect(hapticSpy).not.toHaveBeenCalled();

    // Re-rendering while still open keeps the landed state without a new haptic.
    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);
    expect(sheet().classList.contains("is-landed")).toBe(true);
    expect(hapticSpy).not.toHaveBeenCalled();
    expect(cta().textContent).toBe("Start using Mike");
  });

  it("marks the tap haptic fired, applies is-bursting, and calls onDone once on burst completion", () => {
    const markSpy = vi.spyOn(haptics, "markHapticFired").mockImplementation(() => {});
    const onDone = vi.fn();
    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);

    act(() => cta().click());
    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(sheet().classList.contains("is-bursting")).toBe(true);
    expect(ring().bursting).toBe(true);
    expect(onDone).not.toHaveBeenCalled();

    act(() => ring().onBurstComplete());
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => ring().onBurstComplete());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("bursts cleanly before landing and resets state on close/reopen without double-firing onDone", () => {
    const onDone = vi.fn();
    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);

    act(() => cta().click());
    expect(sheet().classList.contains("is-landed")).toBe(false);
    expect(sheet().classList.contains("is-bursting")).toBe(true);
    act(() => ring().onBurstComplete());
    expect(onDone).toHaveBeenCalledTimes(1);

    renderNode(<PaywallClaimedScreen open={false} claimedAt={claimedAt} onDone={onDone} />);
    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);
    expect(sheet().classList.contains("is-landed")).toBe(false);
    expect(sheet().classList.contains("is-bursting")).toBe(false);
    expect(ring().bursting).toBe(false);

    act(() => ring().onLanded());
    act(() => cta().click());
    act(() => ring().onBurstComplete());
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("renders frozen fly and burst frames instantly with interpolated alpha", () => {
    renderNode(
      <PaywallClaimedScreen
        open
        claimedAt={claimedAt}
        freeze={{ phase: "fly", elapsedMs: foundingRingSuccessAtMs() }}
        onDone={vi.fn()}
      />,
    );
    expect(sheet().classList.contains("is-frozen")).toBe(true);
    expect(sheet().classList.contains("is-landed")).toBe(true);
    expect(sheet().classList.contains("is-bursting")).toBe(false);

    renderNode(
      <PaywallClaimedScreen
        open
        claimedAt={claimedAt}
        freeze={{ phase: "fly", elapsedMs: 700 }}
        onDone={vi.fn()}
      />,
    );
    expect(sheet().classList.contains("is-landed")).toBe(false);

    renderNode(
      <PaywallClaimedScreen
        open
        claimedAt={claimedAt}
        freeze={{ phase: "burst", elapsedMs: 300 }}
        onDone={vi.fn()}
      />,
    );
    const host = container.querySelector<HTMLElement>(".pw-claimed-host")!;
    expect(sheet().classList.contains("is-landed")).toBe(true);
    expect(sheet().classList.contains("is-bursting")).toBe(true);
    expect(sheet().classList.contains("is-frozen")).toBe(true);
    expect(host.style.getPropertyValue("--pw-claimed-bg-alpha")).toBe("0.75");
    expect(host.style.getPropertyValue("--pw-claimed-copy-alpha")).toBe("0");
    expect(ring().freeze).toEqual({ phase: "burst", elapsedMs: 300 });
  });

  it("applies is-fallback on the sheet and crossfades it on burst", () => {
    const onDone = vi.fn();
    renderNode(<PaywallClaimedScreen open claimedAt={claimedAt} onDone={onDone} />);

    act(() => ring().onFallbackChange(true));
    expect(sheet().classList.contains("is-fallback")).toBe(true);

    act(() => cta().click());
    expect(sheet().classList.contains("is-fallback")).toBe(true);
    expect(sheet().classList.contains("is-bursting")).toBe(true);
    act(() => ring().onBurstComplete());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("falls back to 'Claimed today' for invalid/null claimedAt and shows optional offline statusMessage", () => {
    renderNode(
      <PaywallClaimedScreen
        open
        claimedAt="not-a-date"
        statusMessage="Saved — we'll finish locking it in when you're online."
        onDone={vi.fn()}
      />,
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Claimed today");
    expect(text).toContain("Saved — we'll finish locking it in when you're online.");
  });
});

describe("TodayPremiumBanner & DiaryNutrientPreview integration", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders banner copy, countdown, last-day format, and fires haptic('light') + onClaim", () => {
    const hapticSpy = vi.spyOn(haptics, "haptic").mockImplementation(() => {});
    const onClaim = vi.fn();
    const multiDayNow = OFFER_CLOSES_MS - (12 * 86_400 + 15 * 3600) * 1000;

    renderNode(<TodayPremiumBanner onClaim={onClaim} nowOverride={multiDayNow} />);
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="today-premium-banner"]')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain("∞");
    expect(btn.textContent).toContain("Free Premium, forever");
    expect(btn.textContent).toContain("Claim closes in 12d 15h");
    expect(btn.textContent).toContain("Claim");

    act(() => {
      btn.click();
    });
    expect(hapticSpy).toHaveBeenCalledWith("light");
    expect(onClaim).toHaveBeenCalledTimes(1);

    const lastDayNow = OFFER_CLOSES_MS - (3 * 3600 + 4 * 60 + 5) * 1000;
    renderNode(<TodayPremiumBanner onClaim={onClaim} nowOverride={lastDayNow} />);
    expect(container.textContent).toContain("Last day · 03:04:05");
  });

  it("mounts TodayPremiumBanner above the Today bento when PremiumPaywallContext.showTodayBanner is true", () => {
    const { totals } = computeTotals([], () => undefined);
    const targets = selectDiaryTargets({});
    const score = buildMicronutrientScore(totals, {}, false);
    const openPaywall = vi.fn();

    renderNode(
      <PremiumPaywallContext.Provider value={makePaywallContext({ showTodayBanner: true, openPaywall })}>
        <DiaryNutrientPreview
          score={score}
          deltaText="—"
          calories={buildCaloriesLeft(totals, targets.energy, false)}
          macros={buildMacroColumns(totals, targets, false)}
          hasEntries={false}
        />
      </PremiumPaywallContext.Provider>,
    );

    const banner = container.querySelector<HTMLButtonElement>('[data-testid="today-premium-banner"]')!;
    const bento = container.querySelector(".is-bento")!;
    expect(banner).not.toBeNull();
    expect(bento).not.toBeNull();
    expect(Boolean(banner.compareDocumentPosition(bento) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    act(() => {
      banner.click();
    });
    expect(openPaywall).toHaveBeenCalledWith("banner");

    renderNode(
      <PremiumPaywallContext.Provider value={makePaywallContext({ showTodayBanner: false, openPaywall })}>
        <DiaryNutrientPreview
          score={score}
          deltaText="—"
          calories={buildCaloriesLeft(totals, targets.energy, false)}
          macros={buildMacroColumns(totals, targets, false)}
          hasEntries={false}
        />
      </PremiumPaywallContext.Provider>,
    );
    expect(container.querySelector('[data-testid="today-premium-banner"]')).toBeNull();
  });
});

describe("AccountScreen Founding Member / Claim row", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockAuthState.status = "guest";
    mockAuthState.user = null;
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("shows 'Founding member' with 'Premium, free forever' when claimed and opens claimed view", () => {
    const openPaywall = vi.fn();
    renderNode(
      <PremiumPaywallContext.Provider
        value={makePaywallContext({
          isClaimed: true,
          claimedAt: "2026-12-07T18:00:00Z",
          openPaywall,
        })}
      >
        <AccountScreen />
      </PremiumPaywallContext.Provider>,
    );

    const row = container.querySelector('[data-testid="account-premium-row"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain("Founding member"); expect(row.textContent).toContain("Premium, free forever");

    const btn = row.querySelector("button")!;
    act(() => {
      btn.click();
    });
    expect(openPaywall).toHaveBeenCalledWith("account");
  });

  it("shows 'Claim free Premium' when unclaimed and offer is open", () => {
    const openPaywall = vi.fn();
    renderNode(
      <PremiumPaywallContext.Provider
        value={makePaywallContext({
          isClaimed: false,
          isOfferOpen: true,
          openPaywall,
        })}
      >
        <AccountScreen />
      </PremiumPaywallContext.Provider>,
    );

    const row = container.querySelector('[data-testid="account-premium-row"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain("Claim free Premium");

    const btn = row.querySelector("button")!;
    act(() => {
      btn.click();
    });
    expect(openPaywall).toHaveBeenCalledWith("account");
  });

  const closedOffer = () => (
    <PremiumProvider>
      <PremiumPaywallContext.Provider value={makePaywallContext({ isClaimed: false, isOfferOpen: false })}>
        <AccountScreen />
      </PremiumPaywallContext.Provider>
    </PremiumProvider>
  );

  it("sells nothing once the founding offer closes and paywalls are not live, even with the PostHog flag on", () => {
    applyRemoteFeatureFlags({ paywall_enabled: true });
    renderNode(closedOffer());
    expect(container.querySelector('[data-testid="account-premium-row"]')).toBeNull();
    expect(container.textContent).not.toContain("Mike Pro");
    resetFeatureFlagsForTests();
  });

  it("shows Mike Pro once the founding offer closes and paywalls are on sale", () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    renderNode(closedOffer());
    expect(container.querySelector('[data-testid="account-premium-row"]')?.textContent).toContain("Mike Pro");
    act(() => resetFeatureFlagsForTests());
  });
});
