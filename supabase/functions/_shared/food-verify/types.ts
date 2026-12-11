export type FoodSource = "usda" | "off";
export type VerificationReason = "matched" | "already_in_catalog" | "no_candidate" | "ambiguous" | "macros_differ" | "missing_macros" | "inconsistent_input";

export interface SubmittedFood {
  name: string;
  brand?: string;
  gtinUpc?: string;
  servingGrams: number;
  servingLabel: string;
  perServing: Record<string, number | null | undefined>;
  quickMacro?: boolean;
}

export interface SourceRecord {
  source: FoodSource;
  sourceId: string;
  gtinUpc?: string;
  name: string;
  brand?: string;
  servingGrams: number;
  servingLabel: string;
  per100g: Record<string, number | undefined>;
  servings: Array<{ label: string; grams: number }>;
  sourceLicense: string;
  attribution?: string;
}

export interface IdentityScore {
  candidate: SourceRecord;
  score: number;
  exactGtin: boolean;
}
