// Food lookup contracts — provider, lookup and cache interfaces.
//
// Honesty rules baked into these types (docs/backend/food-data-and-barcodes.md
// §4d, §6 and the v5 "no invented nutrition" rule):
//
// • A barcode is an IDENTIFIER, never a nutrient source. Every candidate
//   carries the provenance of the RECORD that was found.
// • A missing nutrient is UNKNOWN (`null`), never `0`.
// • Several candidate records for one code are surfaced as several candidates.
//   The pipeline never silently picks one.
// • "Not found" and "provider failed" are DIFFERENT outcomes and are never
//   collapsed into a generic error.
// • No camera/scanner UI, no provider key, no live call is assumed here.
//
// ── Honest status ─────────────────────────────────────────────────────────────
// No live USDA FoodData Central call was made while writing this file (no
// data.gov API key is registered). No Open Food Facts request was made either.
// The provider adapters in ./providers.ts are UNVERIFIED against their live
// APIs; only their request shape follows the published specifications.

import type { NutrientId } from "../types/index";
import type { CanonicalGtin } from "./gtin";

export type ProviderId = "local_catalogue" | "usda_fdc_branded" | "open_food_facts";

export type ProviderKind = "local_catalogue" | "remote_api";

/** A nutrient value for one product. `null` means UNKNOWN / not reported. */
export type NutrientValue = number | null;

export interface ProductServing {
  label: string;
  /** Gram weight of the serving. `null` when the source declares a serving without a gram weight. */
  grams: number | null;
}

export interface ProductProvenance {
  provider: ProviderId;
  /** Provider-native identifier (e.g. FDC id). */
  externalId: string;
  /** Canonical GTIN-14 of the matched record, when the record carries one. */
  canonicalGtin14?: string;
  /** The provider's own `gtinUpc` string, preserved verbatim. */
  providerGtinUpc?: string;
  /** Where the record came from, for user-visible attribution. */
  sourceLabel: string;
  sourceUrl?: string;
  /** ISO timestamp of the retrieval. */
  retrievedAt: string;
  /** Human-readable provenance detail (e.g. "USDA FoodData Central, Branded Foods"). */
  dataset?: string;
}

export interface ProductCandidate {
  /** Stable identity inside Bloom: `<provider>:<externalId>`. */
  id: string;
  name: string;
  brandOwner?: string;
  qualifier?: string;
  /**
   * Values PER 100 g, matching the catalogue schema
   * (food_nutrients.amount_per_100g). `null` = unknown, `0` = reported zero.
   */
  per100g: Partial<Record<NutrientId, NutrientValue>>;
  /** Household servings. `grams: null` when the source declares no gram weight. */
  servings: ProductServing[];
  /** The portion the source states for the package, if any. */
  packageGrams?: number | null;
  provenance: ProductProvenance;
  /** True when the record is a community-contributed one (attribution/licence review pending). */
  communityContributed?: boolean;
}

export interface BarcodeLookupRequest {
  /** The raw scanned code, exactly as received. */
  scanned: string;
  /** Optional declared format; required for 8-digit codes. */
  format?: "ean8" | "upc12" | "ean13" | "gtin14" | "upc_e";
}

export interface TextSearchRequest {
  query: string;
  limit?: number;
}

/** A provider's answer to a barcode question. */
export type ProviderBarcodeResult =
  | {
      status: "exact_matches";
      /** Records whose gtinUpc matched the scanned code EXACTLY (canonical GTIN-14). */
      matches: ProviderProductRecord[];
      /** How many keyword hits the provider returned in total (may exceed `matches`). */
      keywordHits: number;
    }
  | {
      status: "no_exact_matches";
      /** Keyword hits that were NOT barcode matches. Never treated as the product. */
      keywordHits: number;
      /** Optional non-matching records, kept only so the UI can say "we found these, none matched". */
      nonMatching?: ProviderProductRecord[];
    }
  | { status: "unsupported"; reason: string }
  | {
      status: "error";
      reason: string;
      retryable: boolean;
      httpStatus?: number;
    };

/** A record as it came back from a provider, before Bloom's normalisation. */
export interface ProviderProductRecord {
  externalId: string;
  name: string;
  brandOwner?: string;
  qualifier?: string;
  /** The provider's `gtinUpc` field. Present on Branded Foods only. */
  gtinUpc?: string | null;
  /** Raw nutrient values per 100 g, keyed by Bloom nutrient id. Absent key = unknown. */
  per100g?: Partial<Record<NutrientId, NutrientValue>>;
  servings?: ProductServing[];
  packageGrams?: number | null;
  sourceLabel: string;
  sourceUrl?: string;
  dataset?: string;
  communityContributed?: boolean;
  /** ISO timestamp the provider record was retrieved, when the provider stamps it. */
  retrievedAt?: string;
}

export interface FoodLookupProvider {
  readonly id: ProviderId;
  readonly kind: ProviderKind;
  /**
   * Whether this provider can answer a BARCODE question at all.
   * A provider that only does keyword search must say false.
   */
  readonly supportsBarcodeLookup: boolean;
  lookupByBarcode(request: BarcodeLookupRequest): Promise<ProviderBarcodeResult>;
  searchByText(request: TextSearchRequest): Promise<ProviderProductRecord[]>;
}

export type BarcodeLookupOutcome =
  | {
      status: "match";
      candidate: ProductCandidate;
      matchedBy: "exact_gtin14" | "raw_string";
      provider: ProviderId;
      /** Non-fatal notes, e.g. "another provider failed". */
      warnings?: string[];
    }
  | {
      status: "multiple_matches";
      candidates: ProductCandidate[];
      provider: ProviderId;
      /**
       * True when the candidates differ only by a field the user must judge
       * (brand, package size). The UI must ask; it must never auto-pick.
       */
      requiresUserChoice: true;
      warnings?: string[];
    }
  | {
      status: "not_found";
      /** Providers that were asked, in order. */
      searchedProviders: ProviderId[];
      /** Keyword hits that did not match the barcode exactly. */
      nonMatchingCandidates: ProductCandidate[];
      warnings?: string[];
    }
  | {
      status: "invalid_code";
      reason: "empty" | "non_digit_characters" | "unsupported_length" | "check_digit_invalid";
      message: string;
    }
  | {
      status: "ambiguous_format";
      message: string;
      interpretations: Array<"ean8" | "upc_e">;
    }
  | {
      status: "provider_error";
      provider: ProviderId;
      message: string;
      retryable: boolean;
    };

export interface FoodLookupCacheEntry {
  key: string;
  outcome: BarcodeLookupOutcome;
  storedAt: string;
  expiresAt: string;
}

export interface FoodLookupCache {
  get(key: string): Promise<FoodLookupCacheEntry | null>;
  set(entry: FoodLookupCacheEntry): Promise<void>;
}

/** In-memory cache with a TTL. Used by tests and by a single-process server. */
export class InMemoryFoodLookupCache implements FoodLookupCache {
  private readonly entries = new Map<string, FoodLookupCacheEntry>();
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  async get(key: string): Promise<FoodLookupCacheEntry | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  async set(entry: FoodLookupCacheEntry): Promise<void> {
    this.entries.set(entry.key, entry);
  }
}

/** Cache key for a barcode lookup: the canonical GTIN-14 plus the declared format. */
export function barcodeCacheKey(scan: CanonicalGtin): string {
  return `barcode:${scan.canonicalGtin14}:${scan.format}`;
}

/** Normalise a provider record into a Bloom candidate, preserving provenance. */
export function toProductCandidate(
  record: ProviderProductRecord,
  provider: ProviderId,
  retrievedAt: string,
): ProductCandidate {
  const per100g: Partial<Record<NutrientId, NutrientValue>> = {};
  for (const [key, value] of Object.entries(record.per100g ?? {})) {
    per100g[key as NutrientId] = value === undefined ? null : value;
  }
  return {
    id: `${provider}:${record.externalId}`,
    name: record.name,
    brandOwner: record.brandOwner,
    qualifier: record.qualifier,
    per100g,
    servings: record.servings ?? [],
    packageGrams: record.packageGrams ?? null,
    provenance: {
      provider,
      externalId: record.externalId,
      providerGtinUpc: record.gtinUpc ?? undefined,
      sourceLabel: record.sourceLabel,
      sourceUrl: record.sourceUrl,
      retrievedAt,
      dataset: record.dataset,
    },
    communityContributed: record.communityContributed,
  };
}
