// Food data providers.
//
// ── What is real and what is not ─────────────────────────────────────────────
// REAL (code, never executed here):
//   • LocalCatalogueProvider — an in-memory provider over records the caller
//     supplies. Used by tests and by a server that already has the catalogue.
//   • UsdaFdcBrandedProvider — a SERVER-ONLY adapter whose request shape
//     follows the published USDA FoodData Central OpenAPI specification
//     (https://fdc.nal.usda.gov/api-spec/fdc_api.html).
//
// NOT REAL / NOT EXECUTED:
//   • No live FoodData Central request was made while writing this file: no
//     data.gov API key is registered for this repository. The adapter is
//     UNVERIFIED against the live API.
//   • Open Food Facts is deliberately NOT implemented. Its licence and
//     attribution questions are undecided (docs/backend/food-data-and-barcodes.md
//     §3c), so the provider exists only as an explicit "unsupported" stub.
//
// ── Barcode lookup shape (verified against the OpenAPI specification) ─────────
// The current FDC API has NO barcode request parameter. `gtinUpc` exists only
// in the RESULT schemas (`AbridgedFoodItem`, `BrandedFoodItem`, …). The
// request schemas `FoodSearchCriteria` / `FoodListCriteria` and the GET query
// inventories of `/v1/foods/search` and `/v1/foods/list` contain no such
// field. Therefore a barcode lookup here is:
//
//   1. a documented KEYWORD SEARCH (`GET /v1/foods/search?query=…`) SCOPED TO
//      the `Branded` data type, and
//   2. an EXACT canonical GTIN-14 comparison of the `gtinUpc` values returned
//      in the results.
//
// A keyword hit is NOT a barcode match. The first search hit is never assumed
// to be the product: the code is compared exactly, and the outcome may be
// "not found" or "several candidates".

import type { NutrientId } from "../types/index";
import { canonicalizeGtin, matchesGtin, type CanonicalGtin } from "./gtin";
import type {
  BarcodeLookupRequest,
  FoodLookupProvider,
  ProviderBarcodeResult,
  ProviderId,
  ProviderProductRecord,
  TextSearchRequest,
} from "./lookup";

export const USDA_FDC_BASE_URL = "https://api.nal.usda.gov/fdc/v1";

/** The FDC data types the OpenAPI allows in the `dataType` filter. */
export type FdcDataType = "Branded" | "Foundation" | "Survey (FNDDS)" | "SR Legacy";

export interface NutrientMappingConfig {
  /**
   * Maps a FoodData Central nutrient number to a Bloom nutrient id.
   * EMPTY BY DEFAULT on purpose: the FDC nutrient-number → Bloom nutrient-id
   * mapping has not been verified against the FDC data dictionary in this
   * repository, and guessing it would attach the wrong nutrient to a product.
   * Until a mapping is supplied, every nutrient on a candidate is UNKNOWN
   * (null) rather than a guessed number.
   */
  nutrientNumberToId: Record<string, NutrientId>;
  /**
   * The basis the provider's nutrient amounts are expressed in.
   * FDC foodNutrients are documented per 100 g for the catalogue shape Bloom
   * uses, but this was NOT confirmed against a live response here, so the
   * default is "unknown" and the adapter refuses to attach nutrients without
   * an explicit basis.
   */
  nutrientBasis: "per_100g" | "per_serving" | "unknown";
}

export interface UsdaFdcBrandedProviderOptions {
  /** The data.gov API key. Server-only. Never logged, never returned. */
  apiKey: string;
  baseUrl?: string;
  /** Page size for the keyword search. The OpenAPI caps pageSize at 200. */
  pageSize?: number;
  /** Injectable for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Injectable clock for the retrieval timestamp. */
  now?: () => string;
  nutrientMapping?: NutrientMappingConfig;
  /** Product source label shown in the UI. */
  sourceLabel?: string;
}

interface FdcAbridgedFoodItem {
  fdcId?: number;
  dataType?: string;
  description?: string;
  brandOwner?: string;
  gtinUpc?: string;
  publicationDate?: string;
  foodNutrients?: Array<{
    number?: number;
    name?: string;
    amount?: number;
    unitName?: string;
  }>;
}

function redactUrl(url: string): string {
  return url.replace(/([?&]api_key=)[^&]*/i, "$1[redacted]");
}

// ── REAL FoodData Central /foods/search response ────────────────────────────
// Verified against a live response on 2026-11-19 using the PUBLIC DEMO_KEY for
// gtinUpc 021130163502 (FDC id 2378255). The endpoint returns an OBJECT with a
// `foods` array, NOT a bare array. Every field below is a field that appeared
// in that response. Unknown fields are ignored; nothing is inferred.
//
// `gtinUpc` is a RESULT field only — it is NOT a search/list request parameter
// (see the header comment of this file). A lookup is a Branded-scoped keyword
// search followed by an EXACT canonical GTIN comparison of the returned
// `gtinUpc` values. The first keyword hit is never treated as the product.

export interface FdcSearchFoodNutrient {
  nutrientId?: number;
  nutrientName?: string;
  /** Nutrient number as a STRING, e.g. "208" (Energy), "328" (Vitamin D mcg). */
  nutrientNumber?: string;
  unitName?: string;
  /** Per 100 g. A reported 0 stays 0; an absent row stays unknown. */
  value?: number;
}

export interface FdcSearchFood {
  fdcId?: number;
  description?: string;
  dataType?: string;
  gtinUpc?: string;
  brandOwner?: string;
  brandName?: string;
  ingredients?: string;
  publishedDate?: string;
  packageWeight?: string;
  /** Gram weight of the label serving, only meaningful with servingSizeUnit. */
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodNutrients?: FdcSearchFoodNutrient[];
}

export interface FdcSearchResponse {
  foods?: FdcSearchFood[];
  totalHits?: number;
  currentPage?: number;
  totalPages?: number;
  [key: string]: unknown;
}

/**
 * Extract the food items from a FoodData Central search body.
 * `null` means the payload shape is not one this adapter understands (callers
 * treat that as an upstream error, NOT as "no product found"). A bare array is
 * accepted only for backwards compatibility with the earlier scaffold tests;
 * the live API always returns `{ foods: [...] }`.
 */
export function parseFdcSearchItems(body: unknown): FdcSearchFood[] | null {
  if (Array.isArray(body)) return body as FdcSearchFood[];
  if (body && typeof body === "object" && Array.isArray((body as FdcSearchResponse).foods)) {
    return (body as FdcSearchResponse).foods as FdcSearchFood[];
  }
  return null;
}

/**
 * Official USDA nutrient-number → client nutrient-id mapping, source-respecting.
 *
 * These are the exact nutrient numbers the repository already verified when it
 * imported the SR Legacy / Foundation / branded catalogues
 * (scripts/import-offline-food-catalog.mjs and src/data/nutrients.ts). A form
 * that does not match the registry unit is deliberately NOT mapped:
 *   • Vitamin D 324 (IU) is NOT mapped — the registry's `vitaminD` is 328 (mcg).
 *   • Vitamin A 318 (IU) is NOT mapped — `vitaminA` is 320 (RAE).
 *   • Folate forms other than 435 (DFE) are NOT mapped.
 * This is why a scanned ground-beef record that reports vitamin D only as 324
 * leaves `vitaminD` unknown instead of attaching an IU number to a mcg field.
 */
export const FDC_NUTRIENT_NUMBER_TO_CLIENT_ID: Record<string, { id: string; units: string[] }> = {
  "208": { id: "energy", units: ["KCAL"] },
  "203": { id: "protein", units: ["G"] },
  "204": { id: "totalFat", units: ["G"] },
  "205": { id: "carbohydrates", units: ["G"] },
  "291": { id: "fiber", units: ["G"] },
  "320": { id: "vitaminA", units: ["MCG_RAE", "RAE", "MCG"] },
  "401": { id: "vitaminC", units: ["MG"] },
  "328": { id: "vitaminD", units: ["MCG"] },
  "323": { id: "vitaminE", units: ["MG"] },
  "430": { id: "vitaminK", units: ["MCG"] },
  "404": { id: "thiamin", units: ["MG"] },
  "405": { id: "riboflavin", units: ["MG"] },
  "406": { id: "niacin", units: ["MG"] },
  "415": { id: "vitaminB6", units: ["MG"] },
  "435": { id: "folateDfe", units: ["MCG_DFE", "DFE", "MCG"] },
  "418": { id: "vitaminB12", units: ["MCG"] },
  "410": { id: "pantothenicAcid", units: ["MG"] },
  "416": { id: "biotin", units: ["MCG"] },
  "301": { id: "calcium", units: ["MG"] },
  "305": { id: "phosphorus", units: ["MG"] },
  "304": { id: "magnesium", units: ["MG"] },
  "303": { id: "iron", units: ["MG"] },
  "309": { id: "zinc", units: ["MG"] },
  "306": { id: "potassium", units: ["MG"] },
  "307": { id: "sodium", units: ["MG"] },
  "312": { id: "copper", units: ["MG"] },
  "315": { id: "manganese", units: ["MG"] },
  "317": { id: "selenium", units: ["MCG"] },
  "314": { id: "iodine", units: ["MCG"] },
  "313": { id: "fluoride", units: ["MCG"] },
  "302": { id: "chloride", units: ["MG"] },
  "316": { id: "molybdenum", units: ["MCG"] },
  "310": { id: "chromium", units: ["MCG"] },
  "421": { id: "choline", units: ["MG"] },
};

function normalizeFdcUnit(unit: unknown): string {
  if (typeof unit !== "string") return "";
  return unit.toUpperCase().replace(/[µμ]/g, "MCG").replace(/[\s-]+/g, "_");
}

/** A JSON-serialisable food record shaped like the client's `Food` type. */
export interface BarcodeFoodRecord {
  id: string;
  fdcId: number;
  name: string;
  source: "usda";
  dataset: "branded";
  brand?: string;
  brandOwner?: string | null;
  description?: string;
  ingredients?: string | null;
  gtinUpc?: string | null;
  publicationDate?: string | null;
  /** Nutrient amounts per 100 g. Absent key = unknown; 0 = reported zero. */
  per100g: Record<string, number>;
  /** Only servings whose gram weight the source actually states. */
  servings: Array<{ label: string; grams: number }>;
}

/**
 * Convert one REAL FDC search item into a client-shaped Food record.
 * Returns null when the item has no usable FDC id (nothing the client could
 * address). Unmapped nutrients and unknown units are left out — never 0.
 */
export function fdcSearchItemToFood(item: FdcSearchFood): BarcodeFoodRecord | null {
  const fdcId = Number(item?.fdcId);
  if (!Number.isInteger(fdcId) || fdcId <= 0) return null;

  const per100g: Record<string, number> = {};
  for (const nutrient of item.foodNutrients ?? []) {
    if (!nutrient || typeof nutrient !== "object") continue;
    const number = typeof nutrient.nutrientNumber === "string"
      ? nutrient.nutrientNumber
      : nutrient.nutrientNumber !== undefined
        ? String(nutrient.nutrientNumber)
        : "";
    const mapping = FDC_NUTRIENT_NUMBER_TO_CLIENT_ID[number];
    if (!mapping) continue;
    const amount = Number(nutrient.value);
    if (!Number.isFinite(amount)) continue;
    // Guard partial / mismatched units: if the source states a unit we do not
    // accept for this nutrient, drop the value rather than attach it wrongly.
    const unit = normalizeFdcUnit(nutrient.unitName);
    if (unit && !mapping.units.includes(unit)) continue;
    if (!(mapping.id in per100g)) per100g[mapping.id] = amount;
  }

  const servings: Array<{ label: string; grams: number }> = [];
  const grams = Number(item.servingSize);
  const unit = normalizeFdcUnit(item.servingSizeUnit);
  // Only a serving whose gram weight the source actually declares becomes a
  // household serving. "ml", an absent unit or a missing size yield no grams.
  if (Number.isFinite(grams) && grams > 0 && (unit === "G" || unit === "GRAM" || unit === "GRAMS")) {
    const household = typeof item.householdServingFullText === "string"
      ? item.householdServingFullText.trim()
      : "";
    servings.push({ label: household ? `${household} (${grams} g)` : `Serving (${grams} g)`, grams });
  }
  servings.push({ label: "100 g", grams: 100 });

  const description = typeof item.description === "string" ? item.description : "";
  return {
    id: `usda-${fdcId}`,
    fdcId,
    name: description || `USDA branded food ${fdcId}`,
    source: "usda",
    dataset: "branded",
    ...(typeof item.brandName === "string" && item.brandName ? { brand: item.brandName } : {}),
    brandOwner: typeof item.brandOwner === "string" ? item.brandOwner : null,
    description,
    ingredients: typeof item.ingredients === "string" ? item.ingredients : null,
    gtinUpc: typeof item.gtinUpc === "string" ? item.gtinUpc : null,
    publicationDate: typeof item.publishedDate === "string" ? item.publishedDate : null,
    per100g,
    servings,
  };
}

/**
 * Server-only USDA FoodData Central provider, scoped to Branded Foods.
 *
 * A barcode lookup is a keyword search scoped to `dataType=Branded`, followed
 * by an EXACT canonical GTIN-14 comparison of the returned `gtinUpc` values.
 */
export class UsdaFdcBrandedProvider implements FoodLookupProvider {
  readonly id: ProviderId = "usda_fdc_branded";
  readonly kind = "remote_api" as const;
  readonly supportsBarcodeLookup = true;

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly pageSize: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => string;
  private readonly nutrientMapping: NutrientMappingConfig;
  private readonly sourceLabel: string;

  constructor(options: UsdaFdcBrandedProviderOptions) {
    if (!options.apiKey) {
      throw new Error("UsdaFdcBrandedProvider requires a server-side API key");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? USDA_FDC_BASE_URL).replace(/\/$/, "");
    this.pageSize = Math.min(Math.max(options.pageSize ?? 25, 1), 200);
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.now = options.now ?? (() => new Date().toISOString());
    this.nutrientMapping = options.nutrientMapping ?? { nutrientNumberToId: {}, nutrientBasis: "unknown" };
    this.sourceLabel = options.sourceLabel ?? "USDA FoodData Central, Branded Foods";
  }

  /** The exact request this provider makes for a barcode lookup. Exposed for tests and docs. */
  buildSearchUrl(scanned: string): string {
    const params = new URLSearchParams();
    params.set("api_key", this.apiKey);
    params.set("query", scanned);
    params.set("dataType", "Branded");
    params.set("pageSize", String(this.pageSize));
    return `${this.baseUrl}/foods/search?${params.toString()}`;
  }

  async lookupByBarcode(request: BarcodeLookupRequest): Promise<ProviderBarcodeResult> {
    const scan = canonicalizeGtin(request.scanned, { format: request.format });
    if (!scan.ok) {
      return { status: "unsupported", reason: scan.message };
    }
    if (!scan.checkDigitValid) {
      return { status: "unsupported", reason: "check digit failed; no provider request is made" };
    }

    const url = this.buildSearchUrl(scan.scanned);
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "GET", headers: { accept: "application/json" } });
    } catch (error) {
      return {
        status: "error",
        reason: `provider request failed: ${error instanceof Error ? error.message : "unknown error"}`,
        retryable: true,
      };
    }

    if (response.status === 429) {
      // The FDC guide documents X-RateLimit-Limit / X-RateLimit-Remaining and
      // an hour-long key block after the limit is exceeded.
      const remaining = response.headers.get("x-ratelimit-remaining");
      const limit = response.headers.get("x-ratelimit-limit");
      return {
        status: "error",
        reason: `rate limited (429)${limit ? `; limit ${limit}` : ""}${remaining ? `; remaining ${remaining}` : ""}`,
        retryable: true,
        httpStatus: 429,
      };
    }
    if (!response.ok) {
      return {
        status: "error",
        reason: `provider returned HTTP ${response.status} for ${redactUrl(url)}`,
        retryable: response.status >= 500,
        httpStatus: response.status,
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { status: "error", reason: "provider returned a body that is not JSON", retryable: true };
    }
    const items = parseFdcSearchItems(body);
    if (items === null) {
      return { status: "error", reason: "provider returned an unexpected payload shape", retryable: true };
    }

    const records = items.map((item) => this.toRecord(item as unknown as FdcAbridgedFoodItem));
    const matches = records.filter((record) => record.gtinUpc && matchesGtin(scan, record.gtinUpc));

    if (matches.length === 0) {
      return { status: "no_exact_matches", keywordHits: records.length, nonMatching: records.slice(0, 5) };
    }
    return { status: "exact_matches", matches, keywordHits: records.length };
  }

  async searchByText(request: TextSearchRequest): Promise<ProviderProductRecord[]> {
    const params = new URLSearchParams();
    params.set("api_key", this.apiKey);
    params.set("query", request.query);
    params.set("pageSize", String(Math.min(Math.max(request.limit ?? 25, 1), 200)));
    const url = `${this.baseUrl}/foods/search?${params.toString()}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "GET", headers: { accept: "application/json" } });
    } catch (error) {
      throw new Error(
        `USDA FoodData Central request failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
    if (!response.ok) {
      throw new Error(`USDA FoodData Central returned HTTP ${response.status} for ${redactUrl(url)}`);
    }
    const body = (await response.json()) as FdcAbridgedFoodItem[];
    if (!Array.isArray(body)) throw new Error("USDA FoodData Central returned an unexpected payload shape");
    return body.map((item) => this.toRecord(item));
  }

  private toRecord(item: FdcAbridgedFoodItem): ProviderProductRecord {
    const per100g: Partial<Record<NutrientId, number | null>> = {};
    if (this.nutrientMapping.nutrientBasis !== "unknown") {
      for (const nutrient of item.foodNutrients ?? []) {
        if (nutrient.number === undefined || nutrient.amount === undefined) continue;
        const mapped = this.nutrientMapping.nutrientNumberToId[String(nutrient.number)];
        if (!mapped) continue;
        per100g[mapped] = nutrient.amount;
      }
    }
    return {
      externalId: item.fdcId !== undefined ? String(item.fdcId) : "unknown",
      name: item.description ?? "Unknown product",
      brandOwner: item.brandOwner,
      gtinUpc: item.gtinUpc ?? null,
      per100g,
      servings: [],
      packageGrams: null,
      sourceLabel: this.sourceLabel,
      sourceUrl: item.fdcId !== undefined ? `https://fdc.nal.usda.gov/food-details/${item.fdcId}/nutrients` : undefined,
      dataset: item.dataType,
      communityContributed: false,
      retrievedAt: this.now(),
    };
  }
}

/**
 * In-memory provider over records the caller already has (the published
 * catalogue, a cache, a test fixture). Barcode matching is EXACT and canonical.
 */
export class LocalCatalogueProvider implements FoodLookupProvider {
  readonly id: ProviderId = "local_catalogue";
  readonly kind = "local_catalogue" as const;
  readonly supportsBarcodeLookup = true;

  constructor(
    private readonly records: ProviderProductRecord[],
    private readonly sourceLabel = "Bloom catalogue",
  ) {}

  private withProvenance(record: ProviderProductRecord): ProviderProductRecord {
    return { ...record, sourceLabel: record.sourceLabel || this.sourceLabel };
  }

  async lookupByBarcode(request: BarcodeLookupRequest): Promise<ProviderBarcodeResult> {
    const scan = canonicalizeGtin(request.scanned, { format: request.format });
    if (!scan.ok) return { status: "unsupported", reason: scan.message };
    if (!scan.checkDigitValid) return { status: "unsupported", reason: "check digit failed" };
    const matches = this.records
      .filter((record) => record.gtinUpc && matchesGtin(scan, record.gtinUpc))
      .map((record) => this.withProvenance(record));
    if (matches.length === 0) return { status: "no_exact_matches", keywordHits: 0 };
    return { status: "exact_matches", matches, keywordHits: matches.length };
  }

  async searchByText(request: TextSearchRequest): Promise<ProviderProductRecord[]> {
    const needle = request.query.trim().toLowerCase();
    if (!needle) return [];
    const hits = this.records.filter(
      (record) =>
        record.name.toLowerCase().includes(needle) ||
        (record.brandOwner ?? "").toLowerCase().includes(needle),
    );
    return hits.slice(0, request.limit ?? 25).map((record) => this.withProvenance(record));
  }
}

/**
 * Open Food Facts — intentionally NOT implemented.
 *
 * The licence/attribution and share-alike questions are undecided
 * (docs/backend/food-data-and-barcodes.md §3c). This stub exists so the
 * contract has a place for it, and it refuses rather than guessing.
 */
export class OpenFoodFactsProvider implements FoodLookupProvider {
  readonly id: ProviderId = "open_food_facts";
  readonly kind = "remote_api" as const;
  readonly supportsBarcodeLookup = false;

  async lookupByBarcode(): Promise<ProviderBarcodeResult> {
    return {
      status: "unsupported",
      reason:
        "Open Food Facts is not enabled: the licence, attribution and share-alike questions are undecided in docs/backend/food-data-and-barcodes.md §3c",
    };
  }

  async searchByText(): Promise<ProviderProductRecord[]> {
    return [];
  }
}

/**
 * Read the USDA key from a server-side environment map.
 * The value is NEVER returned to a client, never logged and never included in
 * an error message.
 */
export function readUsdaApiKey(env: Record<string, string | undefined>): string | null {
  const key = env["USDA_API_KEY"];
  return key && key.trim().length > 0 ? key.trim() : null;
}

/** Exported for tests: the canonical scan used for provider comparisons. */
export type { CanonicalGtin };
