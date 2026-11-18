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
    if (!Array.isArray(body)) {
      return { status: "error", reason: "provider returned an unexpected payload shape", retryable: true };
    }

    const items = body as FdcAbridgedFoodItem[];
    const records = items.map((item) => this.toRecord(item));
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
