import { PremiumProvider } from "../src/state/PremiumContext";
// @vitest-environment happy-dom
import { StrictMode, act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSuperPropertiesForTests,
  onAnalyticsEvent,
  resetAnalyticsForTests,
  type AnalyticsRecord,
} from "../src/lib/analytics";
import {
  PREMIUM_PAYWALL_STORAGE_KEY,
  readPaywallRecord,
  writePaywallRecord,
} from "../src/lib/premiumOffer";
import { OFFLINE_CLAIM_SAVED_MESSAGE } from "../src/lib/premiumClaim";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import { resetRevenueCatForTests } from "../src/lib/revenueCat";
import { AUTH_SESSIONS_KEY, noteSignedOut, readAuthSessionRecord } from "../src/lib/sessionPaywall";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { usePremiumPaywallOptional } from "../src/state/PremiumPaywallContext";
import { PremiumPaywallProvider } from "../src/components/premium/PremiumPaywallController";
import { TodayPremiumBanner } from "../src/components/premium/TodayPremiumBanner";
import { AccountScreen } from "../src/components/AccountScreen";

const { mockClaimFoundingPremium, mockSavePaywallVariant } = vi.hoisted(() => ({
  mockClaimFoundingPremium: vi.fn(),
  mockSavePaywallVariant: vi.fn(),
}));

vi.mock("../src/lib/supabaseAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/supabaseAuth")>();
  return {
    ...actual,
    claimFoundingPremium: mockClaimFoundingPremium,
    savePaywallVariant: mockSavePaywallVariant,
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFFER_OPEN_NOW = Date.parse("2026-12-07T12:00:00-06:00");
/** Well after the founding offer closed: the session paywall sells Mike Pro. */
const OFFER_CLOSED_NOW = Date.parse("2026-12-22T12:00:00Z");
const EARLIER_DAY_ISO = "2026-12-06T15:00:00.000Z";
const SAME_DAY_ISO = "2026-12-07T09:00:00.000Z";

function seedStoredSession(overrides?: {
  id?: string;
  email?: string;
  firstName?: string;
  paywallVariant?: "subscribe" | "claim" | null;
  foundingPremiumClaimedAt?: string | null;
}) {
  const session = {
    accessToken: "local-test-token",
    refreshToken: "local-refresh",
    expiresAt: Date.now() + 3600_000,
    user: {
      id: overrides?.id ?? "user-1",
      email: overrides?.email ?? "member@example.com",
      firstName: overrides?.firstName ?? "Alex",
      ...(overrides?.paywallVariant !== undefined
        ? { paywallVariant: overrides.paywallVariant }
        : {}),
      ...(overrides?.foundingPremiumClaimedAt !== undefined
        ? { foundingPremiumClaimedAt: overrides.foundingPremiumClaimedAt }
        : {}),
    },
  };
  localStorage.setItem("mike:auth-session:v1", JSON.stringify(session));
}

function openFromAccount() {
  act(() => document.querySelector<HTMLButtonElement>('[data-testid="open-offer"]')!.click());
}

function Harness({
  showAccount = false,
}: {
  showAccount?: boolean;
}) {
  const paywall = usePremiumPaywallOptional();
  const { state, dispatch } = useAppState();
  const auth = useAuth();

  return (
    <div>
      <button data-testid="open-offer" onClick={() => paywall?.openPaywall("account")}>View offer</button>
      <div data-testid="auth-status">{auth.status}</div>
      <div data-testid="paywall-claimed">{String(Boolean(paywall?.isClaimed))}</div>
      <div data-testid="paywall-offer-open">{String(Boolean(paywall?.isOfferOpen))}</div>
      <div data-testid="mike-chat-open">{String(state.mikeChatOpen)}</div>
      {paywall?.showTodayBanner ? (
        <TodayPremiumBanner
          nowOverride={OFFER_OPEN_NOW}
          onClaim={() => paywall.openPaywall("banner")}
        />
      ) : null}
      {showAccount ? <AccountScreen /> : null}
      <button
        type="button"
        data-testid="toggle-mike-chat"
        onClick={() =>
          dispatch({ type: state.mikeChatOpen ? "closeMikeChat" : "openMikeChat" })
        }
      >
        Toggle Mike Chat
      </button>
    </div>
  );
}

function queryDialog(label: string): HTMLElement | null {
  const dialogs = Array.from(document.body.querySelectorAll<HTMLElement>('[role="dialog"]'));
  return dialogs.find((el) => el.getAttribute("aria-label") === label) ?? null;
}

function queryButtonByText(pattern: RegExp): HTMLButtonElement | null {
  const buttons = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"));
  return (
    buttons.find(
      (btn) =>
        pattern.test(btn.textContent ?? "") ||
        pattern.test(btn.getAttribute("aria-label") ?? ""),
    ) ?? null
  );
}

function queryInputByLabel(pattern: RegExp): HTMLInputElement | null {
  const labels = Array.from(document.body.querySelectorAll<HTMLLabelElement>("label"));
  for (const label of labels) {
    if (!pattern.test(label.textContent ?? "")) continue;
    const htmlFor = label.getAttribute("for");
    if (htmlFor) {
      const target = document.getElementById(htmlFor);
      if (target instanceof HTMLInputElement) return target;
    }
    const nested = label.querySelector("input");
    if (nested instanceof HTMLInputElement) return nested;
  }
  return null;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("PremiumPaywallController end-to-end flow", () => {
  let events: AnalyticsRecord[] = [];
  let unsub: (() => void) | null = null;
  let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

  function mount(element: ReactElement, strictMode = false) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });
    act(() => {
      root.render(strictMode ? <StrictMode>{element}</StrictMode> : element);
    });
    return {
      unmount: () => {
        act(() => root.unmount());
        host.remove();
      },
    };
  }

  function mountFlow(opts?: {
    onboardingFinished?: boolean;
    showsOnboardingFlow?: boolean;
    hasBlockingOverlay?: boolean;
    showAccount?: boolean;
    strictMode?: boolean;
  }) {
    const {
      onboardingFinished = true,
      showsOnboardingFlow = false,
      hasBlockingOverlay = false,
      showAccount = false,
      strictMode = false,
    } = opts ?? {};
    return mount(
      <AuthProvider>
        <AppStateProvider>
          <PremiumPaywallProvider
            onboardingFinished={onboardingFinished}
            showsOnboardingFlow={showsOnboardingFlow}
            hasBlockingOverlay={hasBlockingOverlay}
            nowOverride={OFFER_OPEN_NOW}
          >
            <Harness showAccount={showAccount} />
          </PremiumPaywallProvider>
        </AppStateProvider>
      </AuthProvider>,
      strictMode,
    );
  }

  beforeEach(() => {
    // happy-dom keeps a MutationObserver's callback only through a WeakRef, so a garbage collection mid-test silently
    // stops the observer the offer waits on (browsers keep it alive). Hold it strongly here.
    vi.stubGlobal("WeakRef", class {
      constructor(private value: unknown) {}
      deref() { return this.value; }
    });
    events = [];
    resetAnalyticsForTests();
    unsub = onAnalyticsEvent((record) => events.push(record));
    mockClaimFoundingPremium.mockReset();
    mockSavePaywallVariant.mockReset();
    mockClaimFoundingPremium.mockImplementation(async (opts?: { claimedAt?: string }) => ({
      ok: true,
      claimedAt: opts?.claimedAt ?? new Date(OFFER_OPEN_NOW).toISOString(),
    }));
    mockSavePaywallVariant.mockResolvedValue({ ok: true });
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    unsub?.();
    unsub = null;
    for (const entry of roots) {
      act(() => entry.root.unmount());
      entry.host.remove();
    }
    roots = [];
    window.history.replaceState({}, "", "/");
  });

  it("1. opens from Account for an onboarded user, fires premium_paywall_viewed once in StrictMode, and registers super property", async () => {
    mountFlow({ onboardingFinished: true, strictMode: true });
    expect(queryDialog("Free Founding Member Premium")).toBeNull();
    openFromAccount();
    await flushMicrotasks();

    const dialog = queryDialog("Free Founding Member Premium");
    expect(dialog).not.toBeNull();

    const viewed = events.filter((e) => e.event === "premium_paywall_viewed");
    expect(viewed).toHaveLength(1);
    expect(viewed[0].properties.trigger).toBe("account");
    expect(["subscribe", "claim"]).toContain(viewed[0].properties.variant);

    const superProps = getSuperPropertiesForTests();
    expect(superProps.paywall_variant).toBe(viewed[0].properties.variant);

    const stored = readPaywallRecord();
    expect(stored?.firstShownAt).toBeTruthy();
    expect(stored?.variant).toBe(viewed[0].properties.variant);
  });

  it("2. never interrupts onboarding completion", async () => {
    function OnboardingTransitionWrapper() {
      const [showsFlow, setShowsFlow] = useState(true);
      const [finished, setFinished] = useState(false);

      return (
        <AuthProvider>
          <AppStateProvider>
            <PremiumPaywallProvider
              onboardingFinished={finished}
              showsOnboardingFlow={showsFlow}
              nowOverride={OFFER_OPEN_NOW}
            >
              <button
                type="button"
                data-testid="finish-onboarding"
                onClick={() => {
                  setFinished(true);
                  setShowsFlow(false);
                }}
              >
                Finish onboarding
              </button>
              <Harness />
            </PremiumPaywallProvider>
          </AppStateProvider>
        </AuthProvider>
      );
    }

    mount(<OnboardingTransitionWrapper />);
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();

    const finishBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="finish-onboarding"]')!;
    act(() => finishBtn.click());
    await flushMicrotasks();

    expect(queryDialog("Free Founding Member Premium")).toBeNull();
    expect(events.filter(e => e.event === "premium_paywall_viewed")).toHaveLength(0);
  });

  it("3. defers the fifth session offer until the barcode overlay closes", async () => {
    // iOS app with RevenueCat on and a free customer: Mike Pro can be bought here.
    const customer = { configured: true, active: false, entitlements: [], managementAvailable: false };
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      Plugins: {
        MikeRevenueCat: {
          configure: vi.fn(async () => ({ configured: true })),
          logIn: vi.fn(async () => customer),
          logOut: vi.fn(async () => customer),
          getCustomerInfo: vi.fn(async () => customer),
          getOfferings: vi.fn(async () => ({ offeringId: "default", packages: [] })),
          addListener: vi.fn(() => ({ remove: () => {} })),
        },
      },
    };
    resetRevenueCatForTests();
    setFeatureFlagOverridesForTests({ paywall_enabled: true, revenuecat_enabled: true });

    function BlockingOverlayWrapper() {
      const [dialogOpen, setDialogOpen] = useState(true);
      return (
        <AuthProvider>
          <AppStateProvider>
            <PremiumProvider nowOverride={OFFER_CLOSED_NOW}><PremiumPaywallProvider onboardingFinished nowOverride={OFFER_CLOSED_NOW}>
              {dialogOpen ? (
                <dialog className="barcode-dialog" open>
                  Barcode Scanner
                </dialog>
              ) : null}
              <button
                type="button"
                data-testid="close-barcode"
                onClick={() => setDialogOpen(false)}
              >
                Close barcode
              </button>
              <Harness />
            </PremiumPaywallProvider></PremiumProvider>
          </AppStateProvider>
        </AuthProvider>
      );
    }

    try {
      seedStoredSession();
      // Four earlier signed-in sessions on this device; this launch is the fifth.
      noteSignedOut();
      localStorage.setItem(AUTH_SESSIONS_KEY, JSON.stringify({ "user-1": { count: 4, lastAt: 1, promptedAt: null } }));
      mount(<BlockingOverlayWrapper />);
      await flushMicrotasks();
      await flushMicrotasks();
      expect(readAuthSessionRecord("user-1").count).toBe(5);
      expect(document.querySelector(".mike-pro")).toBeNull();

      const closeBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="close-barcode"]')!;
      act(() => closeBtn.click());
      // Bounded wait for the paywall to actually render. happy-dom delivers
      // MutationObserver callbacks via a debounced setTimeout (macrotask), so the
      // overlay removal, the setDomBlocked(false) update, and the auto-show effect
      // each need their own event-loop turn plus an act() flush. Poll the real DOM
      // condition against a deadline instead of racing a fixed number of
      // setTimeout(0) turns, which the observer's macrotask can consistently lose.
      const paywallDeadline = Date.now() + 5000;
      while (!document.querySelector(".mike-pro") && Date.now() < paywallDeadline) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      expect(document.querySelector('dialog[data-placement="offer"]')).not.toBeNull();
      expect(readAuthSessionRecord("user-1").promptedAt).not.toBeNull();
      const viewed = events.filter(e => e.event === "premium_paywall_viewed");
      expect(viewed).toHaveLength(1);
      expect(viewed[0].properties).toMatchObject({ variant: "purchase", trigger: "session" });
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      resetRevenueCatForTests();
      resetFeatureFlagsForTests();
      localStorage.removeItem(AUTH_SESSIONS_KEY);
    }
  });

  it("4. dismisses via close and Escape, fires premium_paywall_dismissed with method, persists dismissedAt, and does not auto-show again", async () => {
    writePaywallRecord({
      variant: "subscribe",
      firstShownAt: null,
      dismissedAt: null,
      claimedAt: null,
    });

    const first = mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).not.toBeNull();

    const closeBtn = queryButtonByText(/^Close$/)!;
    act(() => closeBtn.click());
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();

    const dismissed = events.filter((e) => e.event === "premium_paywall_dismissed");
    expect(dismissed).toHaveLength(1);
    expect(dismissed[0].properties).toMatchObject({ variant: "subscribe", method: "close" });

    const stored = readPaywallRecord();
    expect(stored?.dismissedAt).toBeTruthy();

    first.unmount();

    // Re-mounting after dismiss must not auto-show again.
    mountFlow({ onboardingFinished: true });
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();
  });

  it("4b. dismisses via Escape key with method: 'escape'", async () => {
    writePaywallRecord({
      variant: "claim",
      firstShownAt: null,
      dismissedAt: null,
      claimedAt: null,
    });

    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    const dialog = queryDialog("Free Founding Member Premium")!;
    expect(dialog).not.toBeNull();

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();

    const dismissed = events.filter((e) => e.event === "premium_paywall_dismissed");
    expect(dismissed).toHaveLength(1);
    expect(dismissed[0].properties).toMatchObject({ variant: "claim", method: "escape" });
  });

  it("5. a dismissed founding offer does not auto-show the next day", async () => {
    writePaywallRecord({
      variant: "claim",
      firstShownAt: SAME_DAY_ISO,
      dismissedAt: SAME_DAY_ISO,
      claimedAt: null,
    });
    const sameDay = mountFlow({ onboardingFinished: true });
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();
    expect(document.body.querySelector('[data-testid="today-premium-banner"]')).toBeNull();
    sameDay.unmount();

    writePaywallRecord({
      variant: "claim",
      firstShownAt: EARLIER_DAY_ISO,
      dismissedAt: EARLIER_DAY_ISO,
      claimedAt: null,
    });
    mountFlow({ onboardingFinished: true });
    await flushMicrotasks();

    expect(queryDialog("Free Founding Member Premium")).toBeNull();
    expect(events.filter(e => e.event === "premium_paywall_viewed")).toHaveLength(0);
  });

  it("5b. the Today banner reopens the offer after an earlier-day skip when today's reshow already ran", async () => {
    writePaywallRecord({
      variant: "claim",
      firstShownAt: EARLIER_DAY_ISO,
      lastShownAt: SAME_DAY_ISO,
      dismissedAt: EARLIER_DAY_ISO,
      claimedAt: null,
    });
    mountFlow({ onboardingFinished: true });
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).toBeNull();

    const banner = document.body.querySelector<HTMLButtonElement>('[data-testid="today-premium-banner"]')!;
    expect(banner).not.toBeNull();
    act(() => banner.click());
    await flushMicrotasks();

    const dialog = queryDialog("Free Founding Member Premium")!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("data-variant")).toBe("claim");

    const bannerTapped = events.filter((e) => e.event === "premium_banner_tapped");
    expect(bannerTapped).toHaveLength(1);
    expect(bannerTapped[0].properties.variant).toBe("claim");

    const viewed = events.filter((e) => e.event === "premium_paywall_viewed");
    expect(viewed).toHaveLength(1);
    expect(viewed[0].properties).toMatchObject({ variant: "claim", trigger: "banner" });
  });

  it("6. signed-in user tapping CTA fires premium_paywall_cta_tapped, claims via API, fires premium_claimed (was_guest: false), and shows PaywallClaimedScreen", async () => {
    // Claiming checks the real clock, and the founding offer has since closed.
    vi.useFakeTimers({ toFake: ["Date"], now: OFFER_OPEN_NOW });
    seedStoredSession({ paywallVariant: "subscribe", firstName: "Alex" });

    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).not.toBeNull();

    const ctaBtn = queryButtonByText(/Subscribe forever/i)!;
    act(() => ctaBtn.click());
    await flushMicrotasks();

    expect(queryDialog("You're a founding member")).not.toBeNull();
    expect(mockClaimFoundingPremium).toHaveBeenCalledTimes(1);

    const cta = events.filter((e) => e.event === "premium_paywall_cta_tapped");
    expect(cta).toHaveLength(1);
    expect(cta[0].properties).toMatchObject({ variant: "subscribe", trigger: "account" });

    const claimed = events.filter((e) => e.event === "premium_claimed");
    expect(claimed).toHaveLength(1);
    expect(claimed[0].properties).toMatchObject({ variant: "subscribe", was_guest: false });
  });

  it("7. guest tapping CTA fires premium_signin_started, opens SigninScreen; cancelling returns to paywall; completing sign-in auto-claims and fires premium_claimed (was_guest: true)", async () => {
    // Claiming checks the real clock, and the founding offer has since closed.
    vi.useFakeTimers({ toFake: ["Date"], now: OFFER_OPEN_NOW });
    writePaywallRecord({
      variant: "subscribe",
      firstShownAt: null,
      dismissedAt: null,
      claimedAt: null,
    });

    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).not.toBeNull();

    act(() => queryButtonByText(/Subscribe forever/i)!.click());
    await flushMicrotasks();

    const signinDialog = queryDialog("Create your free account to lock it in");
    expect(signinDialog).not.toBeNull();
    expect(signinDialog!.textContent).toContain("Create your free account to lock it in");
    // No close row in this sheet, so the sheet itself carries the top safe-area inset (feedback 150).
    expect(signinDialog!.classList.contains("pw-sheet-bare")).toBe(true);
    expect(events.filter((e) => e.event === "premium_signin_started")).toHaveLength(1);

    // Cancel sign-in -> returns to paywall without dismissing or claiming.
    act(() => queryButtonByText(/^Back$/)!.click());
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")).not.toBeNull();
    expect(mockClaimFoundingPremium).not.toHaveBeenCalled();

    // Tap CTA again and complete sign-up.
    act(() => queryButtonByText(/Subscribe forever/i)!.click());
    await flushMicrotasks();
    expect(queryDialog("Create your free account to lock it in")).not.toBeNull();

    const emailInput = queryInputByLabel(/Email address/i)!;
    const passwordInput = queryInputByLabel(/Password/i)!;
    act(() => {
      setInputValue(emailInput, "newguest@example.com");
      setInputValue(passwordInput, "strongpass123");
    });

    const form = emailInput.closest("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();

    expect(queryDialog("You're a founding member")).not.toBeNull();
    expect(mockClaimFoundingPremium).toHaveBeenCalledTimes(1);

    const claimed = events.filter((e) => e.event === "premium_claimed");
    expect(claimed).toHaveLength(1);
    expect(claimed[0].properties).toMatchObject({ variant: "subscribe", was_guest: true });
  });

  it("8. offline/failed claim shows pending message and keeps claim pending locally", async () => {
    // Claiming checks the real clock, and the founding offer has since closed.
    vi.useFakeTimers({ toFake: ["Date"], now: OFFER_OPEN_NOW });
    seedStoredSession({ paywallVariant: "claim" });
    mockClaimFoundingPremium.mockResolvedValue({
      ok: false,
      message: "Network offline",
    });

    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();

    act(() => queryButtonByText(/Claim my free Premium/i)!.click());
    await flushMicrotasks();

    const claimedDialog = queryDialog("You're a founding member");
    expect(claimedDialog).not.toBeNull();
    expect(claimedDialog!.textContent).toContain(OFFLINE_CLAIM_SAVED_MESSAGE);

    const raw = JSON.parse(localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY) || "{}");
    expect(raw.pendingClaimAt).toBeTruthy();
    expect(raw.claimedAt).toBeTruthy();
  });

  it("9. already-claimed account never auto-shows paywall and Account row opens PaywallClaimedScreen directly", async () => {
    seedStoredSession({
      paywallVariant: "subscribe",
      foundingPremiumClaimedAt: "2026-12-01T12:00:00.000Z",
    });

    mountFlow({ onboardingFinished: true, showAccount: true });
    await flushMicrotasks();

    expect(queryDialog("Free Founding Member Premium")).toBeNull();
    expect(document.body.querySelector('[data-testid="today-premium-banner"]')).toBeNull();

    const viewPassBtn = queryButtonByText(/^View pass$/)!;
    expect(viewPassBtn).not.toBeNull();
    act(() => viewPassBtn.click());
    await flushMicrotasks();

    expect(queryDialog("You're a founding member")).not.toBeNull();
  });

  it("10. ?paywall=subscribe and ?paywall=claim dev overrides force the respective variant", async () => {
    window.history.replaceState({}, "", "/?paywall=claim");
    const first = mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")!.getAttribute("data-variant")).toBe("claim");
    first.unmount();

    localStorage.clear();
    resetAnalyticsForTests();
    window.history.replaceState({}, "", "/?paywall=subscribe");
    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();
    expect(queryDialog("Free Founding Member Premium")!.getAttribute("data-variant")).toBe("subscribe");
  });

  it("11. re-assigns a stored legacy variant to a current CTA variant once", async () => {
    localStorage.setItem(
      PREMIUM_PAYWALL_STORAGE_KEY,
      JSON.stringify({ variant: "pass", firstShownAt: null, dismissedAt: null, claimedAt: null }),
    );

    mountFlow({ onboardingFinished: true });
    openFromAccount();
    await flushMicrotasks();

    const variant = queryDialog("Free Founding Member Premium")!.getAttribute("data-variant");
    expect(["subscribe", "claim"]).toContain(variant);
    expect(readPaywallRecord()?.variant).toBe(variant);
    expect(getSuperPropertiesForTests().paywall_variant).toBe(variant);
  });
});
