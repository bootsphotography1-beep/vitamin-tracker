/**
 * Curated easy-to-use digital food scales & post-onboarding Help/FAQ pointer state.
 *
 * Amazon Associates compliance:
 *  - No hard-coded or static product prices are shown next to Amazon links.
 *  - Affiliate tagging is OFF by default. Only configure
 *    `VITE_AMAZON_ASSOCIATE_TAG` (and optionally approved SiteStripe / Associates
 *    URLs via `VITE_AMAZON_SCALE_URLS`) AFTER the mobile app is approved under
 *    Amazon's Associates Operating Agreement.
 */

export interface FoodScalePick {
  id: string;
  name: string;
  /** Timeless feature tag (never a static price, per Amazon Associates policy). */
  badge: string;
  highlight: string;
  asin: string;
}

export const FOOD_SCALE_PICKS: readonly FoodScalePick[] = [
  {
    id: "etekcity-slim",
    name: "Etekcity Digital Kitchen Scale",
    badge: "Compact · Budget",
    highlight: "Compact stainless steel · 1 g / 0.1 oz / ml with one-tap Tare",
    asin: "B0113UZJE2",
  },
  {
    id: "greater-goods-nourish",
    name: "Greater Goods Digital Food Scale",
    badge: "Backlit display",
    highlight: "Large backlit display · easy to wipe clean · switches g, oz & ml",
    asin: "B01JTDG084",
  },
  {
    id: "escali-primo",
    name: "Escali Primo Digital Scale",
    badge: "Spill-sealed",
    highlight: "Two-button simplicity · long battery life · spill-sealed controls",
    asin: "B0007GAWRS",
  },
] as const;

function readEnv(key: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (env?.[key]) return env[key];
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[key];
}

export function configuredAmazonAssociateTag(): string | null {
  const value = readEnv("VITE_AMAZON_ASSOCIATE_TAG");
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || /your[-_]?tag|placeholder|example/i.test(trimmed)) return null;
  return trimmed;
}

function configuredApprovedScaleUrls(): Record<string, string> | null {
  const raw = readEnv("VITE_AMAZON_SCALE_URLS");
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && /^https:\/\/(?:www\.amazon\.com|amzn\.to)\//i.test(v.trim())) {
        out[k] = v.trim();
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

export function hasAffiliateScaleLinks(): boolean {
  return Boolean(configuredAmazonAssociateTag() || configuredApprovedScaleUrls());
}

/** Build the Amazon product URL. Uses an approved Associate link override from
 *  `VITE_AMAZON_SCALE_URLS` if provided, or attaches `?tag=` when an approved
 *  `VITE_AMAZON_ASSOCIATE_TAG` is configured; otherwise opens a plain product page. */
export function amazonScaleUrl(pick: FoodScalePick): string {
  const approved = configuredApprovedScaleUrls();
  if (approved?.[pick.id]) {
    return approved[pick.id];
  }
  const url = new URL(`https://www.amazon.com/dp/${pick.asin}`);
  const tag = configuredAmazonAssociateTag();
  if (tag) {
    url.searchParams.set("tag", tag);
  }
  return url.toString();
}

// ── Post-onboarding Mike Help & FAQ pointer ──────────────────────────────────

export const POST_ONBOARDING_HELP_KEY = "mike:post-onboarding-help-guide:v1";

/** Mark that the user just completed onboarding so Mike can point out where
 *  Help & FAQ (and the food scale guide) live in the You tab. */
export function markPostOnboardingHelpPending(): void {
  try {
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem(POST_ONBOARDING_HELP_KEY) === "seen") return;
    window.localStorage.setItem(POST_ONBOARDING_HELP_KEY, "pending");
  } catch {
    // Storage unavailable
  }
}

export function shouldShowPostOnboardingHelp(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(POST_ONBOARDING_HELP_KEY) === "pending";
  } catch {
    return false;
  }
}

export function dismissPostOnboardingHelp(): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(POST_ONBOARDING_HELP_KEY, "seen");
  } catch {
    // Storage unavailable
  }
}

/** Make the spotlight tutorial show again (You → Help → "Replay app tutorial"). */
export function resetPostOnboardingHelp(): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(POST_ONBOARDING_HELP_KEY, "pending");
  } catch {
    // Storage unavailable
  }
}
