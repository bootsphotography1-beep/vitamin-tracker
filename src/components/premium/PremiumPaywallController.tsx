import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  formatOfferCountdown,
  getOrAssignPaywallVariant,
  getPaywallDevOverride,
  isOfferOpen,
  markPaywallDismissed,
  markPaywallShown,
  readPaywallRecord,
  registerPaywallVariantSuperProperty,
  isPaywallReshow,
  shouldAutoShowPaywall,
  shouldShowTodayPremiumBanner,
  syncPaywallRecordWithAccount,
  trackPremiumBannerTapped,
  trackPremiumClaimed,
  trackPremiumPaywallCtaTapped,
  trackPremiumPaywallDismissed,
  trackPremiumPaywallViewed,
  trackPremiumSigninStarted,
  type PaywallDismissMethod,
  type PaywallTrigger,
  type PaywallVariant,
  type PremiumPaywallRecord,
} from "../../lib/premiumOffer";
import {
  executeFoundingClaim,
  OFFLINE_CLAIM_SAVED_MESSAGE,
} from "../../lib/premiumClaim";
import { shouldShowSessionPaywall, useAuthenticatedSessions } from "../../lib/sessionPaywall";
import {
  PremiumPaywallContext,
  type PremiumPaywallContextValue,
} from "../../state/PremiumPaywallContext";
import { useAuthOptional } from "../../state/AuthContext";
import { usePremiumOptional } from "../../state/PremiumContext";
import { useAppState } from "../../state/AppStateContext";
import { useNutritionProfile } from "../reference/useNutritionProfile";
import { SigninScreen } from "../SigninScreen";
import { FoundingPaywall } from "./FoundingPaywall";
import { PaywallSheet } from "./PaywallSheet";
import { PaywallClaimedScreen } from "./PaywallClaimedScreen";

type PaywallModalMode = "closed" | "paywall" | "signin" | "claimed";

const ROOT_TABS = new Set(["diary", "nutrients", "recommendations", "preferences"]);

const BLOCKING_DOM_SELECTOR = [
  "dialog[open]",
  ".barcode-dialog[open]",
  ".mike-sheet-backdrop",
  ".pushed-page",
  '[data-testid="sleep-analysis-screen"]',
  '[data-testid="weight-log-sheet"]',
  '[data-testid="delete-account-sheet"]',
].join(", ");

/** Shown instead of a paywall while upgrades are off sale. */
export const PREMIUM_UNAVAILABLE_MESSAGE = "That's part of Premium, which is included for founding members.";

function hasOpenDomOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector(BLOCKING_DOM_SELECTOR) !== null;
}

function toDate(nowOverride?: number | Date): Date {
  if (nowOverride === undefined) return new Date();
  return nowOverride instanceof Date ? nowOverride : new Date(nowOverride);
}

export interface PremiumPaywallProviderProps {
  children: ReactNode;
  hasBlockingOverlay?: boolean;
  onboardingFinished?: boolean;
  showsOnboardingFlow?: boolean;
  nowOverride?: number | Date;
}

/**
 * Provides `PremiumPaywallContext` and orchestrates the Round 11 founding-member
 * paywall lifecycle: A/B assignment, auto-show gating, Today reminder banner,
 * Account entry point, guest sign-in modal, claim persistence, and analytics.
 *
 * Once the founding offer has closed, the same entry points open Mike's RevenueCat
 * upgrade paywall (PremiumContext.presentUpgrade). Signing in never opens it: it opens
 * on its own only on a non-Premium account's 5th signed-in session (sessionPaywall.ts).
 */
export function PremiumPaywallProvider({
  children,
  hasBlockingOverlay = false,
  onboardingFinished,
  showsOnboardingFlow = false,
  nowOverride,
}: PremiumPaywallProviderProps) {
  const auth = useAuthOptional();
  const premium = usePremiumOptional();
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();

  const resolvedOnboardingFinished =
    onboardingFinished ?? Boolean(state.firstMeal?.onboarding.finished);

  const [record, setRecord] = useState<PremiumPaywallRecord | null>(() => readPaywallRecord());
  const [mode, setMode] = useState<PaywallModalMode>("closed");
  const [activeTrigger, setActiveTrigger] = useState<PaywallTrigger>("launch");
  const [claimBusy, setClaimBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [domBlocked, setDomBlocked] = useState<boolean>(() => hasOpenDomOverlay());

  const accountVariant = auth?.user?.paywallVariant ?? null;
  const accountClaimedAt = auth?.user?.foundingPremiumClaimedAt ?? null;
  const devOverride = getPaywallDevOverride();
  const offerOpen = isOfferOpen(nowOverride);

  // Sync local paywall state with signed-in account metadata.
  useEffect(() => {
    if (!auth?.user) return;
    const synced = syncPaywallRecordWithAccount({
      accountVariant: auth.user.paywallVariant ?? null,
      accountClaimedAt: auth.user.foundingPremiumClaimedAt ?? null,
    });
    if (synced) setRecord(synced);
  }, [auth?.user, auth?.user?.paywallVariant, auth?.user?.foundingPremiumClaimedAt]);

  // Resolve or assign the variant once eligible (or immediately if already assigned / overridden).
  const isEligible = Boolean(
    devOverride || accountVariant || record?.variant || (offerOpen && resolvedOnboardingFinished),
  );

  const resolvedVariant: PaywallVariant | null = useMemo(() => {
    if (!isEligible) return null;
    return getOrAssignPaywallVariant({ accountVariant });
  }, [isEligible, accountVariant]);

  // Keep local state in sync if getOrAssignPaywallVariant wrote a fresh assignment.
  useEffect(() => {
    if (!resolvedVariant || devOverride) return;
    const latest = readPaywallRecord();
    if (
      latest &&
      (!record ||
        latest.variant !== record.variant ||
        latest.claimedAt !== record.claimedAt ||
        latest.dismissedAt !== record.dismissedAt ||
        latest.firstShownAt !== record.firstShownAt ||
        latest.pendingClaimAt !== record.pendingClaimAt)
    ) {
      setRecord(latest);
    }
  }, [resolvedVariant, devOverride, record]);

  // Register PostHog super property whenever the variant is known.
  const registeredVariantRef = useRef<PaywallVariant | null>(null);
  useEffect(() => {
    if (!resolvedVariant || registeredVariantRef.current === resolvedVariant) return;
    registeredVariantRef.current = resolvedVariant;
    registerPaywallVariantSuperProperty(resolvedVariant);
  }, [resolvedVariant]);

  // Persist assigned variant to signed-in account metadata when missing.
  const savedVariantKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (auth?.status !== "authenticated" || !auth.user?.id) return;
    if (auth.user.paywallVariant) return;
    const variantToSave = record?.variant ?? resolvedVariant;
    if (!variantToSave || devOverride) return;
    const key = `${auth.user.id}:${variantToSave}`;
    if (savedVariantKeyRef.current === key) return;
    savedVariantKeyRef.current = key;
    void auth.savePaywallVariant(variantToSave);
  }, [auth, record?.variant, resolvedVariant, devOverride]);

  const effectiveClaimedAt = accountClaimedAt ?? record?.claimedAt ?? record?.pendingClaimAt ?? null;
  const isClaimed = Boolean(effectiveClaimedAt);

  // Track onboarding flow completion transition to distinguish "onboarding" vs "launch".
  const wasShowingOnboardingRef = useRef<boolean>(showsOnboardingFlow);
  const onboardingJustFinishedRef = useRef<boolean>(false);
  useEffect(() => {
    if (wasShowingOnboardingRef.current && !showsOnboardingFlow && resolvedOnboardingFinished) {
      onboardingJustFinishedRef.current = true;
    }
    wasShowingOnboardingRef.current = showsOnboardingFlow;
  }, [showsOnboardingFlow, resolvedOnboardingFinished]);

  const stateBlocked =
    showsOnboardingFlow ||
    state.search.open ||
    state.quickLog.open ||
    state.customOpen ||
    Boolean(state.portion) ||
    state.mikeChatOpen ||
    Boolean(state.nutrientDetail) ||
    !ROOT_TABS.has(state.view) ||
    hasBlockingOverlay;

  const autoShowPending =
    mode === "closed" &&
    !isClaimed &&
    shouldAutoShowPaywall({
      now: nowOverride,
      onboardingFinished: resolvedOnboardingFinished,
      record,
      accountClaimedAt,
      hasBlockingOverlay: false,
    });

  // Watch DOM overlays only while an auto-show is pending so the paywall opens promptly on close.
  useEffect(() => {
    if (!autoShowPending || typeof document === "undefined") {
      setDomBlocked(hasOpenDomOverlay());
      return undefined;
    }
    const check = () => {
      const next = hasOpenDomOverlay();
      setDomBlocked((prev) => (prev === next ? prev : next));
    };
    check();
    if (typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "class", "data-testid"],
    });
    return () => observer.disconnect();
  }, [autoShowPending]);

  const isBlocked = stateBlocked || domBlocked;

  // Auto-show on launch or right after onboarding finishes (AC9).
  useEffect(() => {
    if (mode !== "closed") return;
    const blockedNow = isBlocked || hasOpenDomOverlay();
    const canAutoShow = shouldAutoShowPaywall({
      now: nowOverride,
      onboardingFinished: resolvedOnboardingFinished,
      record,
      accountClaimedAt,
      hasBlockingOverlay: blockedNow,
    });
    if (!canAutoShow) return;

    const variant = resolvedVariant ?? getOrAssignPaywallVariant({ accountVariant });
    const trigger: PaywallTrigger = onboardingJustFinishedRef.current
      ? "onboarding"
      : isPaywallReshow(record)
        ? "reshow"
        : "launch";
    onboardingJustFinishedRef.current = false;

    const updated = markPaywallShown(variant, toDate(nowOverride));
    setRecord(updated);
    setActiveTrigger(trigger);
    setStatusMessage(null);
    setMode("paywall");
  }, [
    mode,
    nowOverride,
    resolvedOnboardingFinished,
    record,
    accountClaimedAt,
    isBlocked,
    resolvedVariant,
    accountVariant,
  ]);

  // Fire premium_paywall_viewed strictly once per paywall open session (StrictMode-safe).
  const viewedSessionRef = useRef(false);
  useEffect(() => {
    if (mode === "paywall") {
      if (viewedSessionRef.current) return;
      viewedSessionRef.current = true;
      const variant = resolvedVariant ?? getOrAssignPaywallVariant({ accountVariant });
      trackPremiumPaywallViewed(variant, activeTrigger);
      return;
    }
    if (mode === "closed" || mode === "claimed") {
      viewedSessionRef.current = false;
    }
  }, [mode, resolvedVariant, accountVariant, activeTrigger]);

  // Keep countdown-based Today banner visibility accurate across midnight/deadline.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    if (nowOverride !== undefined) return undefined;
    const parts = formatOfferCountdown();
    if (parts.isExpired) return undefined;
    const id = window.setInterval(() => {
      setClockTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [nowOverride]);

  const showTodayBanner = shouldShowTodayPremiumBanner({
    now: nowOverride,
    onboardingFinished: resolvedOnboardingFinished,
    record,
    accountClaimedAt,
  });

  const activeVariant: PaywallVariant =
    resolvedVariant ?? record?.variant ?? getOrAssignPaywallVariant({ accountVariant });

  const openPaywall = useCallback(
    (trigger: "banner" | "account") => {
      const variant = resolvedVariant ?? getOrAssignPaywallVariant({ accountVariant });
      if (trigger === "banner") {
        trackPremiumBannerTapped(variant);
      }
      if (isClaimed) {
        setStatusMessage(
          record?.pendingClaimAt && !accountClaimedAt ? OFFLINE_CLAIM_SAVED_MESSAGE : null,
        );
        setMode("claimed");
        return;
      }
      if (!isOfferOpen(nowOverride)) {
        // The founding offer is over: the entry points sell Premium instead, but only while
        // upgrades are on sale. Off (tonight's ship): a calm note, never a paywall.
        if (premium && !premium.isPremium) {
          if (premium.paywallEnabled) void premium.presentUpgrade(trigger);
          else dispatch({ type: "toast", toast: { kind: "info", message: PREMIUM_UNAVAILABLE_MESSAGE } });
        }
        return;
      }

      const updated = markPaywallShown(variant, toDate(nowOverride));
      setRecord(updated);
      setActiveTrigger(trigger);
      setStatusMessage(null);
      setMode("paywall");
    },
    [resolvedVariant, accountVariant, isClaimed, record?.pendingClaimAt, accountClaimedAt, nowOverride, premium, dispatch],
  );

  // Fin, Build 162: no paywall right after signing in. A non-Premium account sees the upgrade
  // paywall with the offer once, on its 5th signed-in session, when nothing else is on screen.
  const sessionUserId = auth?.status === "authenticated" ? auth.user?.id ?? null : null;
  const sessions = useAuthenticatedSessions(sessionUserId);
  const sessionPaywallDue = shouldShowSessionPaywall({
    record: sessions.record,
    isPremium: Boolean(premium?.isPremium) || isClaimed,
    isFoundingMember: Boolean(premium?.isFoundingMember) || isClaimed,
    premiumResolved: Boolean(premium?.premiumResolved),
    offerOpen,
    canPurchase: Boolean(premium?.canPurchase),
    paywallEnabled: Boolean(premium?.paywallEnabled),
    blocked: isBlocked || mode !== "closed" || Boolean(premium?.upgradeOpen),
  });
  const markSessionShown = sessions.markShown;
  useEffect(() => {
    if (!sessionPaywallDue || !premium || hasOpenDomOverlay()) return;
    markSessionShown();
    void premium.presentUpgrade("session");
  }, [sessionPaywallDue, premium, markSessionShown]);

  const handleDismiss = useCallback(
    (method: PaywallDismissMethod) => {
      trackPremiumPaywallDismissed(activeVariant, method);
      const updated = markPaywallDismissed(activeVariant, toDate(nowOverride));
      setRecord(updated);
      setStatusMessage(null);
      setMode("closed");
    },
    [activeVariant, nowOverride],
  );

  const runClaim = useCallback(
    async (wasGuest: boolean) => {
      setClaimBusy(true);
      setStatusMessage(null);
      try {
        const result = auth
          ? await auth.claimFoundingPremium({ variant: activeVariant })
          : await executeFoundingClaim({
              variant: activeVariant,
              existingAccountClaimedAt: accountClaimedAt,
            });
        setRecord(readPaywallRecord());
        if (result.status === "closed") {
          // The offer ended while the sheet was open: nothing was claimed.
          setStatusMessage(result.message ?? null);
          setMode("closed");
          return;
        }
        setStatusMessage(
          result.status === "pending" ? result.message ?? OFFLINE_CLAIM_SAVED_MESSAGE : null,
        );
        trackPremiumClaimed(activeVariant, wasGuest);
        setMode("claimed");
      } finally {
        setClaimBusy(false);
      }
    },
    [auth, activeVariant, accountClaimedAt],
  );

  const handleCtaTap = useCallback(() => {
    if (claimBusy) return;
    trackPremiumPaywallCtaTapped(activeVariant, activeTrigger);
    if (auth?.status !== "authenticated") {
      trackPremiumSigninStarted(activeVariant);
      setStatusMessage(null);
      setMode("signin");
      return;
    }
    void runClaim(false);
  }, [claimBusy, activeVariant, activeTrigger, auth?.status, runClaim]);

  const handleCancelSignin = useCallback(() => {
    setMode("paywall");
  }, []);

  const handleSigninSuccess = useCallback(() => {
    void runClaim(true);
  }, [runClaim]);

  const handleDoneClaimed = useCallback(() => {
    setStatusMessage(null);
    setMode("closed");
  }, []);

  const firstName = profile.firstName?.trim() || auth?.user?.firstName?.trim() || null;

  const contextValue = useMemo<PremiumPaywallContextValue>(
    () => ({
      isClaimed,
      claimedAt: effectiveClaimedAt,
      isOfferOpen: offerOpen,
      showTodayBanner,
      openPaywall,
    }),
    [isClaimed, effectiveClaimedAt, offerOpen, showTodayBanner, openPaywall],
  );

  const claimedStatus =
    statusMessage ??
    (record?.pendingClaimAt && !accountClaimedAt ? OFFLINE_CLAIM_SAVED_MESSAGE : null);

  return (
    <PremiumPaywallContext.Provider value={contextValue}>
      {children}

      <FoundingPaywall
        open={mode === "paywall"}
        variant={activeVariant}
        firstName={firstName}
        busy={claimBusy}
        statusMessage={mode === "paywall" ? statusMessage : null}
        nowOverride={nowOverride}
        onClaim={handleCtaTap}
        onDismiss={handleDismiss}
      />

      <PaywallSheet
        open={mode === "signin"}
        variant={activeVariant}
        ariaLabel="Create your free account to lock it in"
        showCloseButton={false}
        onDismiss={handleCancelSignin}
      >
        <div className="pw-signin-wrap">
          <SigninScreen
            initialMode="signup"
            heading="Create your free account to lock it in"
            onBack={handleCancelSignin}
            onSuccess={handleSigninSuccess}
          />
        </div>
      </PaywallSheet>

      <PaywallClaimedScreen
        open={mode === "claimed"}
        claimedAt={effectiveClaimedAt}
        statusMessage={claimedStatus}
        onDone={handleDoneClaimed}
      />
    </PremiumPaywallContext.Provider>
  );
}
