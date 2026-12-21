import { isNativeIOS } from "./nativeAuth";
import { isUuid } from "./sync/types";

export const PRO_ENTITLEMENT = "mike_pro";
export const PRO_PRODUCTS = {
  yearly: "mike_premium_yearly",
  monthly: "mike_premium_monthly",
} as const;

export type ProPeriod = keyof typeof PRO_PRODUCTS;
export interface ProProduct {
  identifier: string;
  price: number;
  priceString: string;
  currencyCode: string;
}
type Receipt = { customerInfo: { entitlements: { active: Record<string, unknown> } } };

/** Native Capacitor Purchases plugin. Keep the SDK and its dependencies in native/. */
interface Purchases {
  isConfigured(): Promise<{ isConfigured: boolean }>;
  configure(options: { apiKey: string; appUserID?: string }): Promise<void>;
  getAppUserID(): Promise<{ appUserID: string }>;
  isAnonymous(): Promise<{ isAnonymous: boolean }>;
  logIn(options: { appUserID: string }): Promise<Receipt>;
  logOut(): Promise<Receipt>;
  getCustomerInfo(): Promise<Receipt>;
  getProducts(options: { productIdentifiers: string[] }): Promise<{ products: ProProduct[] }>;
  purchaseStoreProduct(options: { product: ProProduct }): Promise<Receipt>;
  restorePurchases(): Promise<Receipt>;
}

export function purchasesPlugin(): Purchases | undefined {
  if (!isNativeIOS()) return;
  return (window as Window & { Capacitor?: { Plugins?: { Purchases?: Purchases } } }).Capacitor?.Plugins?.Purchases;
}

export function hasPro({ customerInfo }: Receipt): boolean {
  return Boolean(customerInfo.entitlements.active[PRO_ENTITLEMENT]);
}

// Serialize identity changes so a previous account's late response cannot win.
let queue: Promise<unknown> = Promise.resolve();
export function withPurchases<T>(userId: string | null, action: (plugin: Purchases) => Promise<T>): Promise<T> {
  const run = async () => {
    const plugin = purchasesPlugin();
    if (!plugin) throw new Error("Purchases unavailable");
    const appUserID = userId && isUuid(userId) ? userId : undefined;
    if (!(await plugin.isConfigured()).isConfigured) {
      const apiKey = import.meta.env.VITE_REVENUECAT_IOS_API_KEY?.trim();
      if (!apiKey) throw new Error("Purchases not configured");
      await plugin.configure({ apiKey, appUserID });
    }
    if (appUserID) {
      if ((await plugin.getAppUserID()).appUserID !== appUserID) await plugin.logIn({ appUserID });
    } else if (!(await plugin.isAnonymous()).isAnonymous) {
      await plugin.logOut();
    }
    return action(plugin);
  };
  const pending = queue.then(run, run);
  queue = pending.catch(() => undefined);
  return pending;
}

export async function loadProProducts(userId: string | null) {
  const { products } = await withPurchases(userId, plugin =>
    plugin.getProducts({ productIdentifiers: Object.values(PRO_PRODUCTS) }));
  return products.filter(p => Object.values<string>(PRO_PRODUCTS).includes(p.identifier)
    && p.price > 0 && Number.isFinite(p.price) && p.priceString && p.currencyCode);
}

export function annualSavings(year?: ProProduct, month?: ProProduct): number {
  if (!year || !month || year.currencyCode !== month.currencyCode || month.price <= 0) return 0;
  return Math.max(0, Math.round(100 * (1 - year.price / (12 * month.price))));
}

export const OFFER_SESSION = 5;

/** One offer per account on this device. Only count authenticated launches/sign-ins.
 * Never guess at eligibility if storage is blocked or damaged. */
export function countProSession(userId: string): boolean {
  try {
    const key = "mike:pro-sessions:v1:" + userId;
    const count = Number(localStorage.getItem(key) ?? 0);
    if (!Number.isSafeInteger(count) || count < 0) return false;
    const next = Math.min(count + 1, OFFER_SESSION);
    localStorage.setItem(key, String(next));
    return next === OFFER_SESSION && !localStorage.getItem(key + ":shown");
  } catch {
    return false;
  }
}

export function markProOfferShown(userId: string) {
  try {
    localStorage.setItem("mike:pro-sessions:v1:" + userId + ":shown", "1");
  } catch { /* Storage became unavailable during this session. */ }
}
