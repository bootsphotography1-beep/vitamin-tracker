export const FOOD_VERIFY_STORAGE_KEY = "mike:food-verify:v1";

/** Fired on `window` whenever the outbox writes, so the status chip re-reads. */
export const FOOD_VERIFY_CHANGED_EVENT = "mike:food-verify-changed";

/**
 * Providers named on the Privacy page. Mirrors the server switch
 * `FOOD_VERIFY_PROVIDERS` (default `usda,off`, confirmed by Fin, Dec 11 2026).
 * Set `VITE_FOOD_VERIFY_PROVIDERS=usda` if Open Food Facts is switched off so
 * the page names only USDA FoodData Central. Copy only: it changes no behaviour.
 */
export function readVerificationProvidersCopy(override?: string): { usda: boolean; off: boolean } {
  const raw = (
    override ??
    (typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_FOOD_VERIFY_PROVIDERS
      : undefined) ??
    "usda,off"
  ).toLowerCase();
  const names = raw.split(",").map((part) => part.trim());
  return { usda: names.includes("usda"), off: names.includes("off") };
}

/**
 * When false (default), barcode custom foods (valid GTIN/UPC) are always
 * eligible for verification and ignore `shareOptOut`. Set
 * `VITE_FOOD_VERIFY_BARCODE_REQUIRES_CONSENT=true` to make barcode foods
 * also honor `shareOptOut`.
 */
export function readBarcodeFoodsRequireConsent(override?: string | boolean): boolean {
  if (typeof override === "boolean") return override;
  const raw = (
    override ??
    (typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_FOOD_VERIFY_BARCODE_REQUIRES_CONSENT
      : undefined) ??
    "false"
  ).trim().toLowerCase();
  return raw === "true";
}

let foodVerifyEnabledOverride: boolean | null = null;

/**
 * Master switch for custom food verification: `VITE_FOOD_VERIFY_ENABLED`.
 * Default false. When off, the app never calls `verify-custom-food`, queues
 * nothing, and hides the create-food note, the "Don't add to public database"
 * toggle, the status chips and the Privacy page section. Custom foods and
 * custom meals still save locally either way.
 * The mike-151 release build sets it to true (backend live on the project).
 */
export function readFoodVerifyEnabled(override?: string | boolean): boolean {
  if (typeof override === "boolean") return override;
  if (override === undefined && foodVerifyEnabledOverride !== null) return foodVerifyEnabledOverride;
  const raw = (
    override ??
    (typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_FOOD_VERIFY_ENABLED
      : undefined) ??
    "false"
  ).trim().toLowerCase();
  return raw === "true";
}

/** Tests and previews only. `null` goes back to the build setting. */
export function setFoodVerifyEnabledForTests(enabled: boolean | null): void {
  foodVerifyEnabledOverride = enabled;
}
