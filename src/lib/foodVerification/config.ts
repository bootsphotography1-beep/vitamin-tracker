export const FOOD_VERIFY_STORAGE_KEY = "mike:food-verify:v1";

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
