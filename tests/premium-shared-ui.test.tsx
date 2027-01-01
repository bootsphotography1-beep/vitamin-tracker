// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoundingNoticeContext } from "../src/state/FoundingNoticeContext";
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
    const reopen = vi.fn();
    renderNode(
      <PremiumPaywallContext.Provider value={makePaywallContext({ isClaimed: true })}>
        <FoundingNoticeContext.Provider value={reopen}>
          <AccountScreen />
        </FoundingNoticeContext.Provider>
      </PremiumPaywallContext.Provider>,
    );

    const row = container.querySelector('[data-testid="account-premium-row"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain("Founding member"); expect(row.textContent).toContain("Premium, free forever");

    const btn = row.querySelector("button")!;
    act(() => {
      btn.click();
    });
    expect(reopen).toHaveBeenCalledOnce();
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
