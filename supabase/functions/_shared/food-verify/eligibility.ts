import { canonicalizeGtin } from "./normalize.ts";

export interface EligibilityInput {
  quickMacro?: boolean;
  signedIn: boolean;
  gtinUpc?: string;
  shareOptOut?: boolean;
  barcodeFoodsRequireConsent?: boolean;
}

export function isEligible(input: EligibilityInput): boolean {
  if (input.quickMacro === true) return false;
  if (!input.signedIn) return false;
  const hasBarcode = canonicalizeGtin(input.gtinUpc) !== null;
  if (hasBarcode && !input.barcodeFoodsRequireConsent) return true;
  return input.shareOptOut !== true;
}
