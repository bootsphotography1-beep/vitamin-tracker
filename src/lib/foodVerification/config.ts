export type FoodVerifyConsentSource = "barcode_toggle" | "separate_opt_in";

export const FOOD_VERIFY_STORAGE_KEY = "mike:food-verify:v1";
export const FOOD_VERIFY_OPT_IN_KEY = "mike:food-verify-opt-in:v1";

export function readConsentSource(override?: string): FoodVerifyConsentSource {
  const raw = (
    override ??
    (typeof import.meta !== "undefined"
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_FOOD_VERIFY_CONSENT_SOURCE
      : undefined) ??
    "barcode_toggle"
  ).trim().toLowerCase();
  return raw === "separate_opt_in" ? "separate_opt_in" : "barcode_toggle";
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted `foodVerificationOptIn` preference used when
 * `FOOD_VERIFY_CONSENT_SOURCE = "separate_opt_in"`. Defaults to `false`
 * (stays off until the opt-in UI ships).
 */
export function readSeparateOptIn(storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(FOOD_VERIFY_OPT_IN_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeSeparateOptIn(enabled: boolean, storage: Storage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(FOOD_VERIFY_OPT_IN_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota/availability errors.
  }
}

export function hasVerificationConsent(options?: {
  barcodeToggle?: boolean;
  consentSource?: FoodVerifyConsentSource;
  storage?: Storage | null;
}): boolean {
  const source = options?.consentSource ?? readConsentSource();
  if (source === "separate_opt_in") {
    return readSeparateOptIn(options?.storage);
  }
  return options?.barcodeToggle !== false;
}
