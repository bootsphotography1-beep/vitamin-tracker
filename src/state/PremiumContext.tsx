/**
 * Mike — React premium state context.
 *
 * Mirrors Superwall's subscription status (native iOS) and the founding-member
 * claim into one `isPremium` flag, syncs a strict allowlist of audience
 * attributes to Superwall, and exposes the feature-gating engine
 * (`checkFeatureAccess` / `recordFeatureUse`) to feature call sites.
 *
 * Never sends email, name or health data (diet is accepted as a prop for
 * caller compatibility but is never forwarded to Superwall). Safe to mount
 * outside an `AuthProvider` (`useAuthOptional`) and without an `AppStateProvider`.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { hasPendingFoundingClaim } from "../lib/premiumClaim";
import {
  gatePremiumFeature,
  recordSuccessfulFeatureUse,
  type FeatureGateResult,
  type PremiumFeature,
} from "../lib/premiumGate";
import {
  getSuperwallSubscriptionStatus,
  restoreSuperwallPurchases,
  setSuperwallUserAttributes,
  subscribeSuperwallAnalyticsEvents,
  subscribeSuperwallSubscriptionStatus,
  type SuperwallRestoreResult,
  type SuperwallSubscriptionStatus,
} from "../lib/superwall";
import { useAuthOptional } from "./AuthContext";

const INACTIVE_SUBSCRIPTION: SuperwallSubscriptionStatus = { active: false, entitlements: [] };

export interface PremiumContextValue {
  /** An active Superwall subscription or a locked-in founding-member claim. */
  isPremium: boolean;
  isFoundingMember: boolean;
  hasActiveSubscription: boolean;
  subscriptionReady?: boolean;
  entitlements: readonly string[];
  restorePurchases: () => Promise<SuperwallRestoreResult>;
  checkFeatureAccess: (feature: PremiumFeature) => Promise<FeatureGateResult>;
  recordFeatureUse: (feature: PremiumFeature) => number;
}

const PremiumContext = createContext<PremiumContextValue | null>(null);

export function PremiumProvider({
  children,
  onboardingFinished,
  nowOverride,
}: {
  children: ReactNode;
  /** Accepted for caller compatibility but NEVER forwarded to Superwall (health data). */
  diet?: string;
  onboardingFinished?: boolean;
  nowOverride?: number | Date;
}) {
  const auth = useAuthOptional();
  const [subscriptionReady, setReady] = useState(false);
  const [subscriptionStatus, setSubscriptionStatus] =
    useState<SuperwallSubscriptionStatus>(INACTIVE_SUBSCRIPTION);

  const signedIn = auth?.status === "authenticated";
  const onboardingValue = Boolean(onboardingFinished);
  // A claim saved offline (pending retry) counts as founding membership too.
  const isFoundingMember =
    signedIn && (Boolean(auth?.user?.foundingPremiumClaimedAt) || hasPendingFoundingClaim());
  const hasActiveSubscription = subscriptionStatus.active;
  const isPremium = hasActiveSubscription || isFoundingMember;

  // Hydrate Superwall's subscription state once, follow its live changes, and
  // forward Superwall's own events to PostHog through the sanitising bridge.
  useEffect(() => {
    let active = true;
    void getSuperwallSubscriptionStatus().then((status) => {
      if (active) { setSubscriptionStatus(status); setReady(true); }
    });
    const unsubscribeStatus = subscribeSuperwallSubscriptionStatus((status) => {
      setSubscriptionStatus(status);
    });
    const unsubscribeEvents = subscribeSuperwallAnalyticsEvents();
    return () => {
      active = false;
      unsubscribeStatus();
      unsubscribeEvents();
    };
  }, []);

  // Audience attributes: strict allowlist (no email / name / health data —
  // diet is explicitly never forwarded). Deduped by serialized key so
  // repeated renders never re-send identical values.
  const attributeKey = JSON.stringify([isFoundingMember, signedIn, onboardingValue]);
  const lastAttributeKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastAttributeKey.current === attributeKey) return;
    lastAttributeKey.current = attributeKey;
    void setSuperwallUserAttributes({
      foundingMember: isFoundingMember,
      signedIn,
      onboardingFinished: onboardingValue,
    });
  }, [attributeKey, isFoundingMember, signedIn, onboardingValue]);

  const restorePurchases = useCallback(async (): Promise<SuperwallRestoreResult> => {
    const result = await restoreSuperwallPurchases();
    if (result.status === "restored") {
      setSubscriptionStatus({ active: result.active, entitlements: result.entitlements });
    }
    return result;
  }, []);

  const checkFeatureAccess = useCallback(
    (feature: PremiumFeature): Promise<FeatureGateResult> =>
      gatePremiumFeature(feature, { isPremium: feature === "coach" ? hasActiveSubscription : isPremium, now: nowOverride }),
    [isPremium, hasActiveSubscription, nowOverride],
  );

  const recordFeatureUse = useCallback(
    (feature: PremiumFeature): number => recordSuccessfulFeatureUse(feature, { now: nowOverride }),
    [nowOverride],
  );

  const value = useMemo<PremiumContextValue>(
    () => ({
      isPremium,
      isFoundingMember,
      hasActiveSubscription,
      subscriptionReady,
      entitlements: subscriptionStatus.entitlements,
      restorePurchases,
      checkFeatureAccess,
      recordFeatureUse,
    }),
    [
      isPremium,
      isFoundingMember,
      hasActiveSubscription,
      subscriptionReady,
      subscriptionStatus.entitlements,
      restorePurchases,
      checkFeatureAccess,
      recordFeatureUse,
    ],
  );

  return <PremiumContext.Provider value={value}>{children}</PremiumContext.Provider>;
}

/** Like usePremium, but null outside a PremiumProvider (tests may mount screens without one). */
export function usePremiumOptional(): PremiumContextValue | null {
  return useContext(PremiumContext);
}

export function usePremium(): PremiumContextValue {
  const ctx = useContext(PremiumContext);
  if (!ctx) throw new Error("usePremium outside provider");
  return ctx;
}
