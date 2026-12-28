/**
 * Mike — RevenueCat Capacitor bridge (native iOS `MikeRevenueCat` plugin, purchases-ios via SPM).
 *
 * Mike keeps its own paywall screens; this module only talks to the store. It follows the
 * repo's `window.Capacitor` pattern (no `@capacitor/core` dependency) so web builds stay clean:
 * every call is a typed, safe no-op or fallback outside the native iOS shell.
 *
 * Rules:
 *  - RevenueCat's app user id is ALWAYS the Supabase user UUID (`logIn`) and goes back to an
 *    anonymous id on sign-out (`logOut`), in lockstep with Supabase Auth. Never an email, never
 *    a local `acct-…` id.
 *  - The public iOS SDK key comes from the CI-injected Info.plist value (`RevenueCatAPIKey`) or
 *    the `VITE_REVENUECAT_IOS_API_KEY` build env. No key is ever committed to this repo.
 *  - Purchase analytics carry the package, product id, offering and a coarse error category.
 *    Never StoreKit message text, receipts or transaction ids.
 *  - `revenuecat_enabled` (PostHog flag) is a kill switch for SELLING only: an active
 *    entitlement is always honoured.
 */

import { subscriberAttributes, transition } from "./retention";
import { analyticsOptedOut, anonymousAnalyticsId, getAnalyticsDistinctId, onAnalyticsEvent, onAnalyticsIdentityChange, trackEvent } from "./analytics";
import { isRevenueCatEnabled } from "./featureFlags";
import { isNativeIOS } from "./nativeAuth";
import { isUuid } from "./sync/types";

export const MIKE_REVENUECAT_PLUGIN_NAME = "MikeRevenueCat";
/** The one entitlement that unlocks Mike Premium. */
export const PREMIUM_ENTITLEMENT_ID = "mike_pro";
export const DEFAULT_OFFERING_ID = "default";
/** RevenueCat's default package identifiers in the `default` offering. */
export const REVENUECAT_PACKAGE_IDS = {
  monthly: "$rc_monthly",
  annual: "$rc_annual",
  lifetime: "$rc_lifetime",
} as const;
export type RevenueCatPackageKind = keyof typeof REVENUECAT_PACKAGE_IDS;

/** Apple's own subscription management page: the Customer Center fallback outside the app. */
export const APP_STORE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";

export interface RevenueCatCustomer {
  configured: boolean;
  /** True when `mike_pro` is active. */
  active: boolean;
  billingIssue?: boolean;
  expired?: boolean;
  entitlements: string[];
  managementAvailable: boolean;
  expiresAt: string | null;
  willRenew: boolean | null;
  periodType: string | null;
  productId: string | null;
}

export interface RevenueCatPackage {
  identifier: string;
  packageType: string;
  kind: RevenueCatPackageKind | null;
  productId: string;
  title: string;
  priceString: string;
  price: number | null;
  currencyCode: string | null;
  introPriceString: string | null;
  introPeriodDays: number | null;
  introIsFreeTrial: boolean;
}

export interface RevenueCatOffering {
  offeringId: string | null;
  packages: RevenueCatPackage[];
}

export type PurchaseStatus = "purchased" | "cancelled" | "pending" | "failed" | "unavailable";

export interface PurchaseOutcome {
  status: PurchaseStatus;
  /** True when `mike_pro` is active after the purchase. */
  active: boolean;
  customer: RevenueCatCustomer | null;
  errorCode?: string;
}

export interface RestoreOutcome {
  status: "restored" | "failed" | "unavailable";
  active: boolean;
  customer: RevenueCatCustomer | null;
  errorCode?: string;
}

export interface CustomerCenterOutcome {
  presented: boolean;
  /** What Mike did instead when the native Customer Center was not shown. */
  fallback: "app_store" | "none" | null;
  reason?: string;
}

export interface CoachIntroHistory {
  usedIntro: boolean;
  periods: { start: number; end: number }[];
}

interface ListenerHandle {
  remove: () => Promise<void> | void;
}

export interface MikeRevenueCatPlugin {
  configure(options: { apiKey?: string }): Promise<{ configured?: boolean }>;
  logIn(options: { appUserId: string }): Promise<unknown>;
  logOut(): Promise<unknown>;
  /** Native also verifies the target subscriber before applying attributes. */
  setAttributes?(options: { optOut?: boolean; anonymous?: boolean; attributes: Record<string, string> }): Promise<unknown>;
  getCustomerInfo(): Promise<unknown>;
  getOfferings(options?: { offeringId?: string }): Promise<unknown>;
  purchasePackage(options: { packageId: string; offeringId?: string }): Promise<unknown>;
  restorePurchases(): Promise<unknown>;
  presentCustomerCenter(): Promise<unknown>;
  coachOffer?(): Promise<unknown>;
  addListener?(
    eventName: "customerInfoUpdate",
    listener: (data: unknown) => void,
  ): Promise<ListenerHandle> | ListenerHandle;
}

interface CapacitorGlobal {
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
  registerPlugin?: <T>(name: string) => T;
}

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

let registeredPlugin: MikeRevenueCatPlugin | null = null;
let configurePromise: Promise<boolean> | null = null;
let loggedInUserId: string | null = null;
let loggingInUserId: string | null = null;
let loginPromise: Promise<RevenueCatCustomer | null> | null = null;
let offeringCache: { at: number; offeringId: string; value: RevenueCatOffering } | null = null;
const OFFERING_CACHE_MS = 5 * 60_000;

/** Typed `MikeRevenueCat` plugin handle on native iOS, or null on the web. */
export function getRevenueCatPlugin(): MikeRevenueCatPlugin | null {
  if (!isNativeIOS()) return null;
  const cap = capacitorGlobal();
  if (!cap) return null;
  const existing = cap.Plugins?.[MIKE_REVENUECAT_PLUGIN_NAME];
  if (existing && typeof existing === "object") return existing as MikeRevenueCatPlugin;
  if (!registeredPlugin && typeof cap.registerPlugin === "function") {
    try {
      const plugin = cap.registerPlugin<MikeRevenueCatPlugin>(MIKE_REVENUECAT_PLUGIN_NAME);
      if (plugin && typeof plugin === "object") registeredPlugin = plugin;
    } catch {
      return null;
    }
  }
  return registeredPlugin;
}

/** True only inside the iOS app, where the store is reachable. */
export function hasNativeRevenueCat(): boolean {
  return getRevenueCatPlugin() !== null;
}

/** A public RevenueCat Apple SDK key (`appl_…`) or a Test Store key (`test_…`). */
export function isPlausibleRevenueCatKey(value: unknown): value is string {
  return typeof value === "string" && /^(appl|test)_[A-Za-z0-9]{8,}$/.test(value.trim());
}

/** The build-time key, if CI provided one. The Info.plist key (read natively) wins. */
export function readRevenueCatApiKey(): string | null {
  // Static `import.meta.env.VITE_*` access so Vite inlines the value at build time.
  const raw = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_REVENUECAT_IOS_API_KEY : "";
  const key = typeof raw === "string" ? raw.trim() : "";
  return isPlausibleRevenueCatKey(key) ? key : null;
}

/** RevenueCat's app user id is the Supabase UUID, nothing else. */
export function isValidRevenueCatUserId(userId: unknown): userId is string {
  return isUuid(typeof userId === "string" ? userId.trim() : userId);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

const EMPTY_CUSTOMER: RevenueCatCustomer = {
  configured: false,
  active: false,
  entitlements: [],
  managementAvailable: false,
  expiresAt: null,
  willRenew: null,
  periodType: null,
  productId: null,
};

/** Normalise the native customer payload; anything unexpected reads as "no entitlement". */
export function normalizeCustomer(raw: unknown): RevenueCatCustomer {
  if (!raw || typeof raw !== "object") return { ...EMPTY_CUSTOMER };
  const obj = raw as Record<string, unknown>;
  const entitlements = strings(obj.entitlements);
  return {
    configured: obj.configured !== false,
    active: obj.active === true || entitlements.includes(PREMIUM_ENTITLEMENT_ID),
    entitlements,
    billingIssue: obj.billingIssue === true,
    expired: obj.expired === true,
    managementAvailable: obj.managementAvailable === true,
    expiresAt: stringOrNull(obj.expiresAt),
    willRenew: typeof obj.willRenew === "boolean" ? obj.willRenew : null,
    periodType: stringOrNull(obj.periodType),
    productId: stringOrNull(obj.productId),
  };
}

/** Which of Mike's three plans a package is, by RevenueCat identifier or package type. */
export function packageKind(identifier: string, packageType: string): RevenueCatPackageKind | null {
  const id = identifier.toLowerCase();
  const type = packageType.toLowerCase();
  if (id === REVENUECAT_PACKAGE_IDS.annual || type === "annual") return "annual";
  if (id === REVENUECAT_PACKAGE_IDS.monthly || type === "monthly") return "monthly";
  if (id === REVENUECAT_PACKAGE_IDS.lifetime || type === "lifetime") return "lifetime";
  return null;
}

function normalizePackage(raw: unknown): RevenueCatPackage | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const identifier = typeof obj.identifier === "string" ? obj.identifier : "";
  const productId = typeof obj.productId === "string" ? obj.productId : "";
  if (!identifier || !productId) return null;
  const packageType = typeof obj.packageType === "string" ? obj.packageType : "unknown";
  return {
    identifier,
    packageType,
    kind: packageKind(identifier, packageType),
    productId,
    title: typeof obj.title === "string" ? obj.title : "",
    priceString: typeof obj.priceString === "string" ? obj.priceString : "",
    price: typeof obj.price === "number" && Number.isFinite(obj.price) ? obj.price : null,
    currencyCode: stringOrNull(obj.currencyCode),
    introPriceString: stringOrNull(obj.introPriceString),
    introPeriodDays: typeof obj.introPeriodDays === "number" && Number.isFinite(obj.introPeriodDays) ? obj.introPeriodDays : null,
    introIsFreeTrial: obj.introIsFreeTrial === true,
  };
}

/** Coarse error category from a Capacitor rejection (its `code`), never the message text. */
export function revenueCatErrorCode(error: unknown): string {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && [
    "cancelled", "pending", "network", "store_problem", "not_allowed", "invalid_purchase",
    "product_unavailable", "already_purchased", "receipt_in_use", "configuration", "in_progress",
    "not_configured", "unavailable", "failed",
  ].includes(code) ? code : "unknown";
}

const SAFE_ANALYTICS_VALUE = /^[\w.$-]{1,64}$/;

function safeValue(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_ANALYTICS_VALUE.test(value) ? value : undefined;
}

interface PurchaseProperties {
  package_type: string | undefined;
  product_id: string | undefined;
  offering_id: string | undefined;
  trigger: string | undefined;
}

function purchaseProperties(pkg: RevenueCatPackage, offeringId: string, trigger: string): PurchaseProperties {
  return {
    package_type: pkg.kind ?? safeValue(pkg.packageType),
    product_id: safeValue(pkg.productId),
    offering_id: safeValue(offeringId),
    trigger: safeValue(trigger),
  };
}

/* ------------------------------------------------------------------ setup & identity */

/** Configure the SDK once (AppDelegate normally already has, from Info.plist). False on web. */
export function configureRevenueCat(): Promise<boolean> {
  if (configurePromise) return configurePromise;
  const plugin = getRevenueCatPlugin();
  if (!plugin) return Promise.resolve(false);
  const apiKey = readRevenueCatApiKey();
  configurePromise = Promise.resolve()
    .then(() => plugin.configure(apiKey ? { apiKey } : {}))
    .then((result) => Boolean(result && typeof result === "object" && result.configured))
    .catch(() => false)
    .then((configured) => {
      if (!configured) configurePromise = null; // try again next time
      return configured;
    });
  return configurePromise;
}

/**
 * Point RevenueCat at the signed-in Supabase user (UUID only). Deduped, so StrictMode
 * double-mounts and token refreshes don't re-identify. Returns the customer, or null on the
 * web, for an invalid id, or on a bridge error.
 */
export async function logInRevenueCat(userId: string): Promise<RevenueCatCustomer | null> {
  const cleanId = typeof userId === "string" ? userId.trim() : "";
  if (!isValidRevenueCatUserId(cleanId)) return null;
  const plugin = getRevenueCatPlugin();
  if (!plugin) return null;
  if (loggingInUserId === cleanId && loginPromise) return loginPromise;
  if (loggedInUserId === cleanId) {
    void linkPostHogIdentity(plugin, cleanId);
    return getRevenueCatCustomer();
  }
  loggingInUserId = cleanId;
  loginPromise = (async () => {
    try {
      if (!(await configureRevenueCat())) return null;
      const customer = normalizeCustomer(await plugin.logIn({ appUserId: cleanId }));
      if (loggingInUserId !== cleanId) return null;
      loggedInUserId = cleanId;
      await linkPostHogIdentity(plugin, cleanId);
      return customer;
    } catch {
      return null;
    } finally {
      if (loggingInUserId === cleanId) {
        loggingInUserId = null;
        loginPromise = null;
      }
    }
  })();
  return loginPromise;
}

async function linkPostHogIdentity(plugin: MikeRevenueCatPlugin, userId: string, anonymous = false) {
  const attributes = subscriberAttributes(userId, typeof __MIKE_VERSION__ === "string" ? __MIKE_VERSION__ : "");
  if (!attributes) return;
  try {
    // Native uses the ID to check the current subscriber. Opt-out only clears the link and sets suppression.
    if (analyticsOptedOut()) {
      await plugin.setAttributes?.({ optOut: true, anonymous, attributes: { $posthogUserId: userId } });
      return;
    }
    await plugin.setAttributes?.({ attributes, ...(anonymous ? { anonymous: true } : {}) });
  } catch { /* Retry on the next foreground or identity change. */ }
}

export async function syncSubscriber() {
  const plugin = getRevenueCatPlugin();
  if (!plugin || !(await configureRevenueCat()) || loggingInUserId) return;
  const id = getAnalyticsDistinctId();
  if (loggedInUserId && analyticsOptedOut()) await linkPostHogIdentity(plugin, loggedInUserId);
  else if (loggedInUserId === id) await linkPostHogIdentity(plugin, id);
  else if (!loggedInUserId && anonymousAnalyticsId() === id) await linkPostHogIdentity(plugin, id, true);
}

export function followSubscriber() {
  const refresh = () => { void syncSubscriber(); };
  const stopIdentity = onAnalyticsIdentityChange(refresh);
  const stopEvents = onAnalyticsEvent(({ event }) => {
    if (event === "onboarding_completed" || event === "apple_watch_connected" || event === "app_opened") refresh();
  });
  refresh();
  return () => { stopIdentity(); stopEvents(); };
}

export function recordEntitlement(customer: RevenueCatCustomer) {
  if (!customer.configured || loggingInUserId || analyticsOptedOut()) return;
  const id = getAnalyticsDistinctId();
  if (loggedInUserId !== id && (loggedInUserId || anonymousAnalyticsId() !== id)) return;
  const state = customer.expired ? "expired" : customer.billingIssue ? "billing_issue"
    : !customer.active ? "free" : customer.periodType === "trial" ? "trial" : "pro";
  const change = transition(id, state);
  if (change) trackEvent("entitlement_changed", change);
}

/** Back to an anonymous RevenueCat user on real sign-out or account deletion. Never throws. */
export async function logOutRevenueCat(): Promise<void> {
  loggedInUserId = null;
  loggingInUserId = null;
  loginPromise = null;
  offeringCache = null;
  const plugin = getRevenueCatPlugin();
  if (!plugin) return;
  try {
    await plugin.logOut();
    await syncSubscriber();
  } catch {
    // Never break sign-out on a store error.
  }
}

/** The current RevenueCat customer; "no entitlement" on the web or on error. */
export async function getRevenueCatCustomer(): Promise<RevenueCatCustomer> {
  const plugin = getRevenueCatPlugin();
  if (!plugin) return { ...EMPTY_CUSTOMER };
  try {
    if (!(await configureRevenueCat())) return { ...EMPTY_CUSTOMER };
    return normalizeCustomer(await plugin.getCustomerInfo());
  } catch {
    return { ...EMPTY_CUSTOMER };
  }
}

/** Follow live customer updates (renewals, refunds, Customer Center changes). No-op on web. */
export function subscribeRevenueCatCustomer(listener: (customer: RevenueCatCustomer) => void): () => void {
  const plugin = getRevenueCatPlugin();
  if (!plugin?.addListener) return () => {};
  let handle: ListenerHandle | null = null;
  let disposed = false;
  const remove = (h: ListenerHandle) => {
    try {
      void Promise.resolve(h.remove()).catch(() => {});
    } catch {
      // Ignore listener-removal errors.
    }
  };
  try {
    const added = plugin.addListener("customerInfoUpdate", (data) => {
      if (!disposed) listener(normalizeCustomer(data));
    });
    void Promise.resolve(added)
      .then((h) => {
        if (!h || typeof h !== "object") return;
        if (disposed) remove(h);
        else handle = h;
      })
      .catch(() => {});
  } catch {
    return () => {};
  }
  return () => {
    if (disposed) return;
    disposed = true;
    if (handle) remove(handle);
    handle = null;
  };
}

/* ------------------------------------------------------------------ offerings & purchases */

/** The offering's packages (localized prices from the App Store). Empty on web or on error. */
export async function getRevenueCatOffering(offeringId: string = DEFAULT_OFFERING_ID): Promise<RevenueCatOffering> {
  const empty: RevenueCatOffering = { offeringId: null, packages: [] };
  const plugin = getRevenueCatPlugin();
  if (!plugin) return empty;
  if (offeringCache && offeringCache.offeringId === offeringId && Date.now() - offeringCache.at < OFFERING_CACHE_MS) {
    return offeringCache.value;
  }
  try {
    if (!(await configureRevenueCat())) return empty;
    const raw = await plugin.getOfferings({ offeringId });
    if (!raw || typeof raw !== "object") return empty;
    const obj = raw as { offeringId?: unknown; packages?: unknown };
    const packages = (Array.isArray(obj.packages) ? obj.packages : [])
      .map(normalizePackage)
      .filter((pkg): pkg is RevenueCatPackage => pkg !== null);
    const value: RevenueCatOffering = { offeringId: stringOrNull(obj.offeringId), packages };
    if (packages.length > 0) offeringCache = { at: Date.now(), offeringId, value };
    return value;
  } catch {
    return empty;
  }
}

/** Pick a plan from an offering by kind (annual / monthly / lifetime). */
export function findPackage(offering: RevenueCatOffering, kind: RevenueCatPackageKind): RevenueCatPackage | null {
  return (
    offering.packages.find((pkg) => pkg.identifier === REVENUECAT_PACKAGE_IDS[kind]) ??
    offering.packages.find((pkg) => pkg.kind === kind) ??
    null
  );
}

/**
 * Buy a package through RevenueCat. Fires `purchase_started`, then `purchase_completed` or
 * `purchase_failed` (a cancel or Ask-to-Buy pending is a `purchase_failed` with `cancelled` /
 * `pending` set, so the funnel stays honest). Never throws.
 */
export async function purchaseRevenueCatPackage(
  pkg: RevenueCatPackage,
  options: { trigger: string; offeringId?: string },
): Promise<PurchaseOutcome> {
  const offeringId = options.offeringId ?? DEFAULT_OFFERING_ID;
  const props = purchaseProperties(pkg, offeringId, options.trigger);
  const plugin = getRevenueCatPlugin();
  if (!plugin || !isRevenueCatEnabled()) {
    return { status: "unavailable", active: false, customer: null, errorCode: plugin ? "disabled" : "web_unavailable" };
  }
  trackEvent("purchase_started", {
    package_type: props.package_type,
    product_id: props.product_id,
    offering_id: props.offering_id,
    trigger: props.trigger,
  });
  let outcome: PurchaseOutcome;
  try {
    if (!(await configureRevenueCat())) throw Object.assign(new Error("not configured"), { code: "configuration" });
    const raw = await plugin.purchasePackage({ packageId: pkg.identifier, offeringId });
    const obj = raw && typeof raw === "object" ? (raw as { status?: unknown; customer?: unknown; errorCode?: unknown }) : {};
    const status: PurchaseStatus =
      obj.status === "purchased" || obj.status === "cancelled" || obj.status === "pending" ? obj.status : "failed";
    const customer = obj.customer ? normalizeCustomer(obj.customer) : null;
    const errorCode = status === "purchased" ? undefined : revenueCatErrorCode({ code: obj.errorCode ?? status });
    outcome = { status, active: customer?.active === true, customer, ...(errorCode ? { errorCode } : {}) };
  } catch (error) {
    outcome = { status: "failed", active: false, customer: null, errorCode: revenueCatErrorCode(error) };
  }
  if (outcome.status === "purchased") {
    offeringCache = null;
    if (outcome.active && outcome.customer?.periodType === "trial") trackEvent("trial_started");
    trackEvent("purchase_completed", {
      package_type: props.package_type,
      product_id: props.product_id,
      offering_id: props.offering_id,
      trigger: props.trigger,
      period_type: safeValue(outcome.customer?.periodType ?? undefined),
    });
  } else {
    if (outcome.status === "cancelled") trackEvent("purchase_cancelled");
    trackEvent("purchase_failed", {
      package_type: props.package_type,
      product_id: props.product_id,
      offering_id: props.offering_id,
      trigger: props.trigger,
      error_code: outcome.errorCode ?? "unknown",
      cancelled: outcome.status === "cancelled",
      pending: outcome.status === "pending",
    });
  }
  return outcome;
}

/** Restore App Store purchases. Fires `purchase_restored` with the outcome. `unavailable` on web. */
export async function restoreRevenueCatPurchases(trigger: string): Promise<RestoreOutcome> {
  const plugin = getRevenueCatPlugin();
  if (!plugin) return { status: "unavailable", active: false, customer: null };
  let outcome: RestoreOutcome;
  try {
    if (!(await configureRevenueCat())) throw Object.assign(new Error("not configured"), { code: "configuration" });
    const raw = await plugin.restorePurchases();
    const obj = raw && typeof raw === "object" ? (raw as { status?: unknown; customer?: unknown; errorCode?: unknown }) : {};
    const customer = obj.customer ? normalizeCustomer(obj.customer) : null;
    outcome =
      obj.status === "restored"
        ? { status: "restored", active: customer?.active === true, customer }
        : { status: "failed", active: false, customer, errorCode: revenueCatErrorCode({ code: obj.errorCode }) };
  } catch (error) {
    outcome = { status: "failed", active: false, customer: null, errorCode: revenueCatErrorCode(error) };
  }
  if (outcome.status === "restored") trackEvent("restore_succeeded", { restored_active: outcome.active });
  else trackEvent("restore_failed");
  trackEvent("purchase_restored", {
    trigger: safeValue(trigger),
    status: outcome.status,
    restored_active: outcome.active,
    ...(outcome.errorCode ? { error_code: outcome.errorCode } : {}),
  });
  return outcome;
}

/**
 * Open RevenueCat's Customer Center (manage, cancel, refund, restore). Outside the iOS app, or
 * when it can't be shown, opens Apple's subscriptions page instead. Fires `customer_center_opened`.
 */
export async function presentCustomerCenter(surface: string): Promise<CustomerCenterOutcome> {
  const plugin = getRevenueCatPlugin();
  let outcome: CustomerCenterOutcome = { presented: false, fallback: null };
  if (plugin) {
    try {
      if (await configureRevenueCat()) {
        const raw = await plugin.presentCustomerCenter();
        const obj = raw && typeof raw === "object" ? (raw as { presented?: unknown; reason?: unknown }) : {};
        outcome = {
          presented: obj.presented === true,
          fallback: null,
          ...(typeof obj.reason === "string" ? { reason: revenueCatErrorCode({ code: obj.reason }) } : {}),
        };
      } else {
        outcome = { presented: false, fallback: null, reason: "not_configured" };
      }
    } catch (error) {
      outcome = { presented: false, fallback: null, reason: revenueCatErrorCode(error) };
    }
  }
  if (!outcome.presented) {
    outcome = { ...outcome, fallback: openAppStoreSubscriptions() ? "app_store" : "none" };
  }
  trackEvent("customer_center_opened", {
    surface: safeValue(surface),
    presented: outcome.presented,
    ...(outcome.fallback ? { fallback: outcome.fallback } : {}),
  });
  return outcome;
}

function openAppStoreSubscriptions(): boolean {
  if (typeof window === "undefined" || typeof window.open !== "function") return false;
  try {
    return window.open(APP_STORE_SUBSCRIPTIONS_URL, "_blank", "noopener,noreferrer") !== null;
  } catch {
    return false;
  }
}

/** Verified StoreKit introductory periods (Coach offer eligibility), read on the device only. */
export async function getCoachIntroHistory(): Promise<CoachIntroHistory | null> {
  const plugin = getRevenueCatPlugin();
  if (!plugin?.coachOffer) return null;
  try {
    const raw = await plugin.coachOffer();
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as { usedIntro?: unknown; periods?: unknown };
    const periods = (Array.isArray(obj.periods) ? obj.periods : [])
      .filter(
        (p): p is { start: number; end: number } =>
          !!p && typeof p === "object" && typeof (p as { start?: unknown }).start === "number" &&
          typeof (p as { end?: unknown }).end === "number",
      )
      .map((p) => ({ start: p.start, end: p.end }));
    return { usedIntro: obj.usedIntro === true, periods };
  } catch {
    return null;
  }
}

/** Tests: forget the cached plugin, identity and offerings. */
export function resetRevenueCatForTests(): void {
  registeredPlugin = null;
  configurePromise = null;
  loggedInUserId = null;
  loggingInUserId = null;
  loginPromise = null;
  offeringCache = null;
}
