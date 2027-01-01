/**
 * Mike — React premium state context (Build 162).
 *
 * One `isPremium` from every source (entitlements.ts):
 *  - RevenueCat `mike_pro` (App Store purchase, native iOS),
 *  - Supabase `user_entitlements` (grandfathered | revenuecat | manual), cached for offline,
 *  - the founding-member claim, including one saved offline and waiting to sync.
 *
 * It also hosts Mike's own upgrade paywall (PremiumUpgradeSheet, RevenueCat `default` offering),
 * the feature-gating engine (`checkFeatureAccess` / `recordFeatureUse`), restore and the
 * Customer Center, and keeps the allowlisted PostHog person properties (`is_premium`,
 * `entitlement_source`, `app_version`, `platform`) current.
 *
 * Never sends email or name; safe to mount outside an `AuthProvider` (`useAuthOptional`) and
 * without an `AppStateProvider`.
 */

import { msg, t } from "../i18n";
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
import { PremiumUpgradeSheet } from "../components/premium/PremiumUpgradeSheet";
import {
  analyticsRelease,
  detectAnalyticsPlatform,
  trackEvent,
  updateAnalyticsPersonProperties,
  type EntitlementSource,
} from "../lib/analytics";
import {
  fetchServerEntitlements,
  isActiveEntitlementRow,
  readCachedEntitlements,
  resolvePremium,
  type EntitlementRow,
} from "../lib/entitlements";
import { useFeatureFlag } from "../lib/featureFlags";
import { hasPendingFoundingClaimBeforeClose } from "../lib/premiumClaim";
import {
  gatePremiumFeature,
  recordSuccessfulFeatureUse,
  type FeatureGateResult,
  type PaywallPresentationResult,
  type PremiumFeature,
} from "../lib/premiumGate";
import type { PaywallDismissMethod } from "../lib/premiumOffer";
import {
  followSubscriber,
  recordEntitlement,
  getRevenueCatCustomer,
  getRevenueCatOffering,
  hasNativeRevenueCat,
  logInRevenueCat,
  presentCustomerCenter,
  purchaseRevenueCatPackage,
  restoreRevenueCatPurchases,
  subscribeRevenueCatCustomer,
  type CustomerCenterOutcome,
  type PurchaseOutcome,
  type RestoreOutcome,
  type RevenueCatCustomer,
  type RevenueCatPackage,
} from "../lib/revenueCat";
import { onAppOpen } from "../lib/screenTracking";
import { isUuid } from "../lib/sync/types";
import { useAuthOptional } from "./AuthContext";

/** Why the upgrade paywall opened (sent as `trigger`; never anything personal). */
export type UpgradeTrigger = PremiumFeature | "session" | "account" | "settings" | "coach" | "banner";

export interface PremiumContextValue {
  /** Premium from any source: RevenueCat, a Supabase entitlement or the founding claim. */
  isPremium: boolean;
  isFoundingMember: boolean;
  /** Only a live server answer for the current account can authorize the notice. */
  foundingGrant?: EntitlementRow;
  /** A paid (or manually granted) subscription (Coach's reward week skips subscribers). */
  hasActiveSubscription: boolean;
  /** RevenueCat and the Supabase entitlement check have both answered. */
  subscriptionReady?: boolean;
  premiumResolved: boolean;
  entitlementSource: EntitlementSource;
  entitlements: readonly string[];
  /** The PostHog `paywall_enabled` flag (the hard paywall switch). */
  paywallEnabled: boolean;
  /** Premium can be bought here (iOS app with RevenueCat on). */
  canPurchase: boolean;
  /** The upgrade paywall is on screen. */
  upgradeOpen: boolean;
  restorePurchases: (trigger?: string) => Promise<RestoreOutcome>;
  purchasePackage: (pkg: RevenueCatPackage, trigger: string) => Promise<PurchaseOutcome>;
  presentUpgrade: (trigger: UpgradeTrigger) => Promise<PaywallPresentationResult>;
  openCustomerCenter: (surface: string) => Promise<CustomerCenterOutcome>;
  refreshEntitlements: () => Promise<void>;
  checkFeatureAccess: (feature: PremiumFeature) => Promise<FeatureGateResult>;
  recordFeatureUse: (feature: PremiumFeature) => number;
}

const PremiumContext = createContext<PremiumContextValue | null>(null);

type ServerState = "none" | "loading" | "fresh" | "stale";

interface UpgradeState {
  open: boolean;
  trigger: UpgradeTrigger;
  loading: boolean;
  busy: boolean;
  packages: RevenueCatPackage[];
  offeringId: string | null;
  status: string | null;
}

const CLOSED_UPGRADE: UpgradeState = {
  open: false,
  trigger: "settings",
  loading: false,
  busy: false,
  packages: [],
  offeringId: null,
  status: null,
};

const PURCHASE_MESSAGES: Record<string, string> = {
  pending: msg("Your purchase is waiting for approval. Premium unlocks as soon as it's approved."),
  network: msg("The App Store couldn't be reached. Check your connection and try again."),
  not_allowed: msg("In-app purchases are turned off in Screen Time. Allow them in Settings, then try again."),
  product_unavailable: msg("That plan isn't available right now. Try another plan or try again later."),
  already_purchased: msg("You already own this. Tap Restore purchases to unlock it."),
  receipt_in_use: msg("This purchase belongs to another Mike account. Sign in to that account to use it."),
};
const DEFAULT_PURCHASE_MESSAGE = msg("The purchase didn't go through, and you weren't charged. Try again.");

export function PremiumProvider({
  children,
  nowOverride,
}: {
  children: ReactNode;
  /** Accepted for App.tsx compatibility; no longer sent anywhere. */
  diet?: string;
  onboardingFinished?: boolean;
  nowOverride?: number | Date;
}) {
  const auth = useAuthOptional();
  const signedIn = auth?.status === "authenticated";
  const userId = signedIn ? auth?.user?.id ?? null : null;
  const hostedUserId = userId && isUuid(userId) ? userId : null;
  const native = hasNativeRevenueCat();
  const revenueCatEnabled = useFeatureFlag("revenuecat_enabled");
  const paywallEnabled = useFeatureFlag("paywall_enabled");
  const canPurchase = native && revenueCatEnabled;

  const [customer, setCustomer] = useState<RevenueCatCustomer | null>(null);
  const [rcReady, setRcReady] = useState(!native);
  const [rcCheckedFor, setRcCheckedFor] = useState<string | null>(null);
  const [serverRows, setServerRows] = useState<EntitlementRow[]>(() =>
    hostedUserId ? readCachedEntitlements(hostedUserId) : [],
  );
  const [serverState, setServerState] = useState<ServerState>(hostedUserId ? "loading" : "none");
  const [serverOwner, setServerOwner] = useState(hostedUserId);
  const [upgrade, setUpgrade] = useState<UpgradeState>(CLOSED_UPGRADE);
  const upgradeResolver = useRef<((result: PaywallPresentationResult) => void) | null>(null);
  const upgradePromise = useRef<Promise<PaywallPresentationResult> | null>(null);

  useEffect(() => native ? followSubscriber() : undefined, [native]);

  const applyCustomer = useCallback((next: RevenueCatCustomer | null) => {
    if (!next) return;
    recordEntitlement(next);
    setCustomer(next);
    if (next.configured) setRcReady(true);
  }, []);

  // RevenueCat: point it at this account (UUID only), then follow live updates.
  useEffect(() => {
    if (!native) return undefined;
    let active = true;
    // Another account's purchases must not carry over: wait for this account's answer.
    setCustomer(null);
    setRcReady(false);
    setRcCheckedFor(null);
    // Same UUID uses getCustomerInfo. Retry configure/login after an offline launch.
    // Never fall back to a different subscriber if switching accounts failed.
    const refresh = async () => {
      const next = hostedUserId ? await logInRevenueCat(hostedUserId) : await getRevenueCatCustomer();
      if (!active) return;
      if (next?.configured) applyCustomer(next);
      setRcCheckedFor(hostedUserId);
    };
    void refresh();
    const off = onAppOpen(({ cold }) => { if (!cold) void refresh(); });
    return () => {
      active = false;
      off();
    };
  }, [native, hostedUserId, applyCustomer]);

  useEffect(() => {
    if (!native) return undefined;
    return subscribeRevenueCatCustomer(applyCustomer);
  }, [native, applyCustomer]);

  // Supabase entitlements: the cache first (offline), then the server.
  const currentOwner = useRef(hostedUserId);
  currentOwner.current = hostedUserId;
  const refreshEntitlements = useCallback(async () => {
    if (!hostedUserId) return;
    const result = await fetchServerEntitlements(hostedUserId);
    if (hostedUserId !== currentOwner.current) return;
    setServerOwner(hostedUserId);
    setServerRows(result.rows);
    setServerState(result.ok ? "fresh" : "stale");
  }, [hostedUserId]);

  useEffect(() => {
    if (!hostedUserId) {
      setServerRows([]);
      setServerState("none");
      return undefined;
    }
    setServerRows(readCachedEntitlements(hostedUserId));
    setServerState("loading");
    let active = true;
    void fetchServerEntitlements(hostedUserId).then((result) => {
      if (!active) return;
      setServerOwner(hostedUserId);
      setServerRows(result.rows);
      setServerState(result.ok ? "fresh" : "stale");
    });
    // A grant made while the app was away (webhook, manual) shows up on return.
    const off = onAppOpen(({ cold }) => {
      if (!cold) void refreshEntitlements();
    });
    window.addEventListener("online", refreshEntitlements);
    return () => {
      window.removeEventListener("online", refreshEntitlements);
      active = false;
      off();
    };
  }, [hostedUserId, refreshEntitlements]);

  // The initial request can precede a restored session's token renewal.
  const signup = auth?.user?.createdAt;
  useEffect(() => {
    if (signup && serverState === "stale") void refreshEntitlements();
  }, [signup, refreshEntitlements]);

  // Founding Premium comes only from the server grant in Supabase `user_entitlements` (or RevenueCat).
  // The account's `founding_premium_claimed_at` metadata is writable by the signed-in user and was
  // also written by older builds after the 9:00 PM CT close (two post-9 PM signups, 2026-12-20),
  // so it no longer grants Premium by itself. All 41 founding users hold an active mike_pro row.
  const foundingClaimedAt = null;
  // A claim saved offline still counts only if it was made before the founding close and is
  // waiting to sync; afterwards the server row takes over.
  const pendingFoundingClaim = signedIn && hasPendingFoundingClaimBeforeClose();
  const nowMs = nowOverride === undefined ? undefined : nowOverride instanceof Date ? nowOverride.getTime() : nowOverride;
  const resolution = resolvePremium({
    revenueCatActive: customer?.active === true,
    serverRows,
    foundingClaimedAt,
    pendingFoundingClaim,
    now: nowMs,
  });
  const { isPremium, isFoundingMember, hasSubscription, source } = resolution;
  const foundingGrant = hostedUserId && serverOwner === hostedUserId && serverState === "fresh"
    ? serverRows.find(row => row.source === "grandfathered" && isActiveEntitlementRow(row, nowMs))
    : undefined;
  const premiumResolved = rcReady && (serverState === "fresh" || serverState === "none");

  // A missing SDK key must not block fresh server grants. Pending offline
  // claims and editable account metadata are never founding analytics grants.
  const analyticsSource = customer?.active ? "revenuecat" : resolution.serverSource ?? "none";
  const rcChecked = !native || rcCheckedFor === hostedUserId;
  const serverChecked = serverOwner === hostedUserId && serverState === "fresh";
  const personKey = hostedUserId && rcChecked && (serverChecked || customer?.active)
    ? JSON.stringify([hostedUserId, analyticsSource]) : null;
  const lastPersonKey = useRef<string | null>(null);
  useEffect(() => {
    if (!personKey || !hostedUserId) {
      lastPersonKey.current = null;
      return;
    }
    if (lastPersonKey.current === personKey) return;
    lastPersonKey.current = personKey;
    updateAnalyticsPersonProperties({
      is_premium: analyticsSource !== "none",
      entitlement_source: analyticsSource,
      platform: detectAnalyticsPlatform(),
      app_version: analyticsRelease().app_version,
    }, hostedUserId);
  }, [personKey, hostedUserId, analyticsSource]);

  /* -------------------------------------------------------------- upgrade paywall */

  const settleUpgrade = useCallback((result: PaywallPresentationResult) => {
    const resolve = upgradeResolver.current;
    upgradeResolver.current = null;
    upgradePromise.current = null;
    setUpgrade(CLOSED_UPGRADE);
    resolve?.(result);
  }, []);

  const loadOffering = useCallback(async () => {
    setUpgrade((current) => ({ ...current, loading: true, status: null }));
    const offering = await getRevenueCatOffering();
    setUpgrade((current) =>
      current.open ? { ...current, loading: false, packages: offering.packages, offeringId: offering.offeringId } : current,
    );
  }, []);

  const presentUpgrade = useCallback(
    (trigger: UpgradeTrigger): Promise<PaywallPresentationResult> => {
      if (isPremium) return Promise.resolve({ result: "unlocked" });
      // Upgrades off sale (`paywall_enabled` off, tonight's ship): the paywall never opens.
      if (!paywallEnabled) return Promise.resolve({ result: "skipped", reason: "paywall_disabled" });
      if (!canPurchase) return Promise.resolve({ result: "skipped", reason: native ? "disabled" : "web_unavailable" });
      if (upgradePromise.current) return upgradePromise.current;
      const promise = new Promise<PaywallPresentationResult>((resolve) => {
        upgradeResolver.current = resolve;
      });
      upgradePromise.current = promise;
      setUpgrade({ ...CLOSED_UPGRADE, open: true, trigger, loading: true });
      trackEvent("premium_paywall_viewed", { variant: "purchase", trigger, placement: "upgrade" });
      void loadOffering();
      return promise;
    },
    [isPremium, paywallEnabled, canPurchase, native, loadOffering],
  );

  const purchasePackage = useCallback(
    async (pkg: RevenueCatPackage, trigger: string): Promise<PurchaseOutcome> => {
      const outcome = await purchaseRevenueCatPackage(pkg, { trigger });
      if (outcome.customer) applyCustomer(outcome.customer);
      if (outcome.status === "purchased") void refreshEntitlements();
      return outcome;
    },
    [applyCustomer, refreshEntitlements],
  );

  const handleUpgradePurchase = useCallback(
    async (pkg: RevenueCatPackage) => {
      const trigger = upgrade.trigger;
      trackEvent("premium_paywall_cta_tapped", { variant: "purchase", trigger });
      setUpgrade((current) => ({ ...current, busy: true, status: null }));
      const outcome = await purchasePackage(pkg, trigger);
      if (outcome.status === "purchased" && outcome.active) {
        settleUpgrade({ result: "unlocked" });
        return;
      }
      const purchaseMessage = PURCHASE_MESSAGES[outcome.errorCode ?? ""] ?? DEFAULT_PURCHASE_MESSAGE;
      const status =
        outcome.status === "cancelled"
          ? null
          : outcome.status === "purchased"
            ? t("Thanks! Premium is unlocking. It can take a moment.")
            : t(purchaseMessage);
      setUpgrade((current) => ({ ...current, busy: false, status }));
    },
    [upgrade.trigger, purchasePackage, settleUpgrade],
  );

  const restorePurchases = useCallback(
    async (trigger = "settings"): Promise<RestoreOutcome> => {
      const outcome = await restoreRevenueCatPurchases(trigger);
      if (outcome.customer) applyCustomer(outcome.customer);
      void refreshEntitlements();
      return outcome;
    },
    [applyCustomer, refreshEntitlements],
  );

  const handleUpgradeRestore = useCallback(async () => {
    setUpgrade((current) => ({ ...current, busy: true, status: null }));
    const outcome = await restorePurchases(`upgrade_${upgrade.trigger}`);
    if (outcome.active) {
      settleUpgrade({ result: "unlocked" });
      return;
    }
    setUpgrade((current) => ({
      ...current,
      busy: false,
      status:
        outcome.status === "restored"
          ? t("No Premium purchase was found for this Apple Account.")
          : t("Restore didn't finish. Check your connection and try again."),
    }));
  }, [restorePurchases, upgrade.trigger, settleUpgrade]);

  const handleUpgradeDismiss = useCallback(
    (method: PaywallDismissMethod) => {
      if (upgrade.busy) return;
      trackEvent("premium_paywall_dismissed", { variant: "purchase", method });
      settleUpgrade({ result: "paywall_declined" });
    },
    [upgrade.busy, settleUpgrade],
  );

  // Premium arrived some other way while the sheet was open (renewal, restore elsewhere).
  useEffect(() => {
    if (upgrade.open && isPremium && !upgrade.busy) settleUpgrade({ result: "unlocked" });
  }, [upgrade.open, upgrade.busy, isPremium, settleUpgrade]);

  // Never leave a gate waiting if the provider unmounts.
  useEffect(
    () => () => {
      upgradeResolver.current?.({ result: "paywall_declined" });
      upgradeResolver.current = null;
      upgradePromise.current = null;
    },
    [],
  );

  const openCustomerCenter = useCallback(
    async (surface: string): Promise<CustomerCenterOutcome> => {
      const outcome = await presentCustomerCenter(surface);
      if (outcome.presented) void getRevenueCatCustomer().then(applyCustomer);
      return outcome;
    },
    [applyCustomer],
  );

  /* -------------------------------------------------------------- feature gating */

  const checkFeatureAccess = useCallback(
    (feature: PremiumFeature): Promise<FeatureGateResult> =>
      gatePremiumFeature(feature, {
        // Grandfathered founding members and active `mike_pro` both unlock every feature, Coach included.
        isPremium,
        now: nowOverride,
        isNative: native,
        paywallEnabled,
        presentPaywall: (gatedFeature) => presentUpgrade(gatedFeature),
      }),
    [isPremium, nowOverride, native, paywallEnabled, presentUpgrade],
  );

  const recordFeatureUse = useCallback(
    (feature: PremiumFeature): number => recordSuccessfulFeatureUse(feature, { now: nowOverride }),
    [nowOverride],
  );

  const entitlements = useMemo<readonly string[]>(() => {
    const set = new Set(customer?.entitlements ?? []);
    if (isPremium) set.add("mike_pro");
    return [...set];
  }, [customer?.entitlements, isPremium]);

  const value = useMemo<PremiumContextValue>(
    () => ({
      isPremium,
      isFoundingMember,
      foundingGrant,
      hasActiveSubscription: hasSubscription,
      subscriptionReady: premiumResolved,
      premiumResolved,
      entitlementSource: source,
      entitlements,
      paywallEnabled,
      canPurchase,
      upgradeOpen: upgrade.open,
      restorePurchases,
      purchasePackage,
      presentUpgrade,
      openCustomerCenter,
      refreshEntitlements,
      checkFeatureAccess,
      recordFeatureUse,
    }),
    [
      isPremium,
      isFoundingMember,
      foundingGrant,
      hasSubscription,
      premiumResolved,
      source,
      entitlements,
      paywallEnabled,
      canPurchase,
      upgrade.open,
      restorePurchases,
      purchasePackage,
      presentUpgrade,
      openCustomerCenter,
      refreshEntitlements,
      checkFeatureAccess,
      recordFeatureUse,
    ],
  );

  return (
    <PremiumContext.Provider value={value}>
      {children}
      <PremiumUpgradeSheet
        open={upgrade.open}
        trigger={upgrade.trigger}
        packages={upgrade.packages}
        loading={upgrade.loading}
        busy={upgrade.busy}
        statusMessage={upgrade.status}
        onPurchase={(pkg) => void handleUpgradePurchase(pkg)}
        onRestore={() => void handleUpgradeRestore()}
        onRetry={() => void loadOffering()}
        onDismiss={handleUpgradeDismiss}
      />
    </PremiumContext.Provider>
  );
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
