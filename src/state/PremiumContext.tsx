/**
 * Mike — React premium state context.
 *
 * Mirrors Superwall's subscription status (native iOS) and the founding-member
 * claim into one `isPremium` flag, syncs a strict allowlist of audience
 * attributes to Superwall, and exposes the feature-gating engine
 * (`checkFeatureAccess` / `recordFeatureUse`) to feature call sites.
 *
 * Never sends email or name; safe to mount outside an `AuthProvider`
 * (`useAuthOptional`) and without an `AppStateProvider`.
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
import { hasPro, PRO_ENTITLEMENT, PRO_PRODUCTS, purchasesPlugin, withPurchases, type ProProduct } from "../lib/mikePro";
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

const DEFAULT_DIET = "none";
const INACTIVE_SUBSCRIPTION: SuperwallSubscriptionStatus = { active: false, entitlements: [] };

export interface PremiumContextValue {
  /** An active Superwall subscription or a locked-in founding-member claim. */
  isPremium: boolean;
  isFoundingMember: boolean;
  hasActiveSubscription: boolean;
  subscriptionReady?: boolean;
  purchasePro?: (product: ProProduct) => Promise<boolean>;
  entitlements: readonly string[];
  restorePurchases: () => Promise<SuperwallRestoreResult>;
  checkFeatureAccess: (feature: PremiumFeature) => Promise<FeatureGateResult>;
  recordFeatureUse: (feature: PremiumFeature) => number;
}

const PremiumContext = createContext<PremiumContextValue | null>(null);

export function PremiumProvider({
  children,
  diet,
  onboardingFinished,
  nowOverride,
}: {
  children: ReactNode;
  diet?: string;
  onboardingFinished?: boolean;
  nowOverride?: number | Date;
}) {
  const auth = useAuthOptional();
  const [legacyReady, setReady] = useState(false);
  const userId = auth?.user?.id ?? null;
  const [pro, setPro] = useState<{ owner: string | null; active: boolean }>();
  const usesRevenueCat = Boolean(purchasesPlugin());
  const subscriptionReady = legacyReady && (!usesRevenueCat || pro?.owner === userId);
  const [subscriptionStatus, setSubscriptionStatus] =
    useState<SuperwallSubscriptionStatus>(INACTIVE_SUBSCRIPTION);

  const signedIn = auth?.status === "authenticated";
  const dietValue = diet ?? DEFAULT_DIET;
  const onboardingValue = Boolean(onboardingFinished);
  // A claim saved offline (pending retry) counts as founding membership too.
  const isFoundingMember =
    signedIn && (Boolean(auth?.user?.foundingPremiumClaimedAt) || hasPendingFoundingClaim());
  const revenueCatActive = pro?.owner === userId && pro.active;
  const hasActiveSubscription = revenueCatActive || (subscriptionStatus.active &&
    subscriptionStatus.entitlements.some(key => key === "pro" || key === "premium" || key === PRO_ENTITLEMENT));
  const isPremium = hasActiveSubscription || isFoundingMember;

  // Refresh after returning from App Store settings. An unknown entitlement
  // suppresses automatic offers until the account can be verified.
  useEffect(() => {
    if (!usesRevenueCat) return;
    let live = true;
    const refresh = () => {
      if (document.hidden) return;
      void withPurchases(userId, plugin => plugin.getCustomerInfo())
        .then(info => { if (live) setPro({ owner: userId, active: hasPro(info) }); })
        .catch(() => { /* No automatic upsell when the SDK is unavailable. */ });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => { live = false; document.removeEventListener("visibilitychange", refresh); };
  }, [userId, usesRevenueCat]);

  const purchasePro = useCallback(async (product: ProProduct) => {
    if (!Object.values<string>(PRO_PRODUCTS).includes(product.identifier)) return false;
    const result = await withPurchases(userId, plugin => plugin.purchaseStoreProduct({ product }));
    const active = hasPro(result);
    setPro({ owner: userId, active });
    return active;
  }, [userId]);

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

  // Audience attributes: strict allowlist (no email / name / health data),
  // deduped by serialized key so repeated renders never re-send identical values.
  const attributeKey = JSON.stringify([isFoundingMember, signedIn, dietValue, onboardingValue]);
  const lastAttributeKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastAttributeKey.current === attributeKey) return;
    lastAttributeKey.current = attributeKey;
    void setSuperwallUserAttributes({
      foundingMember: isFoundingMember,
      signedIn,
      diet: dietValue,
      onboardingFinished: onboardingValue,
    });
  }, [attributeKey, isFoundingMember, signedIn, dietValue, onboardingValue]);

  const restorePurchases = useCallback(async (): Promise<SuperwallRestoreResult> => {
    if (usesRevenueCat) {
      try {
        const active = hasPro(await withPurchases(userId, plugin => plugin.restorePurchases()));
        setPro({ owner: userId, active });
        return { status: "restored", active, entitlements: active ? [PRO_ENTITLEMENT] : [] };
      } catch {
        return { status: "failed", active: false, entitlements: [] };
      }
    }
    const result = await restoreSuperwallPurchases();
    if (result.status === "restored") {
      setSubscriptionStatus({ active: result.active, entitlements: result.entitlements });
    }
    return result;
  }, [usesRevenueCat, userId]);

  const checkFeatureAccess = useCallback(
    (feature: PremiumFeature): Promise<FeatureGateResult> =>
      gatePremiumFeature(feature, { isPremium, now: nowOverride }),
    [isPremium, nowOverride],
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
      entitlements: revenueCatActive ? [PRO_ENTITLEMENT] : subscriptionStatus.entitlements,
      purchasePro,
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
      revenueCatActive,
      purchasePro,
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
