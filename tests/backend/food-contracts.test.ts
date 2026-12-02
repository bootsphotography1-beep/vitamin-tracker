import { describe, it, expect } from "vitest";

// FOOD / BARCODE CONTRACT TESTS — unit level only.
//
// These prove the PURE logic of the barcode contracts: string-typed codes with
// leading zeros, the modulo-10 check digit, GTIN-14 normalisation, the
// UPC-12 / EAN-13 labelling, the ambiguous 8-digit case, the explicit refusal
// to expand UPC-E without a verified GS1 table, the exact-match provider
// comparison, and the honest lookup outcomes (match / multiple / not found /
// provider error / invalid code).
//
// They do NOT call any live provider. Every payload below is a TEST FIXTURE
// built from the published USDA FoodData Central OpenAPI specification
// examples (https://fdc.nal.usda.gov/api-spec/fdc_api.html), not from a
// production food record and not from a live API response.

import {
  canonicalizeGtin,
  computeGtinCheckDigit,
  detectBarcodeFormat,
  expandUpcE,
  isValidGtinCheckDigit,
  matchesGtin,
  normalizeBarcodeDigits,
  toGtin14,
} from "../../backend/food-data/gtin";
import {
  InMemoryFoodLookupCache,
  toProductCandidate,
  type BarcodeLookupOutcome,
  type ProviderProductRecord,
} from "../../backend/food-data/lookup";
import { LocalCatalogueProvider, UsdaFdcBrandedProvider } from "../../backend/food-data/providers";
import { resolveBarcodeLookup } from "../../backend/food-data/resolver";

// ── TEST FIXTURES ────────────────────────────────────────────────────────────
// The two gtinUpc values are the examples published in the FDC OpenAPI
// specification (BrandedFoodItem / AbridgedFoodItem). They are spec examples,
// not foods and not live API responses.
const SPEC_EXAMPLE_GTIN_UPC_12 = "077034085228";
const SPEC_EXAMPLE_GTIN_UPC_12_B = "041303020937";
const OTHER_EAN_13 = "4006381333931";

function fakeResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const headers = new Headers(init.headers ?? {});
  return {
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    headers,
    json: async () => body,
  } as unknown as Response;
}

describe("barcode normalisation", () => {
  it("keeps leading zeros: a barcode is a string, never a number", () => {
    const normalized = normalizeBarcodeDigits("0034000470693");
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.digits).toBe("0034000470693");
      expect(normalized.digits.startsWith("0")).toBe(true);
    }
  });

  it("strips transport noise but keeps every digit", () => {
    const normalized = normalizeBarcodeDigits(" 0770 340-85228 ");
    expect(normalized.ok).toBe(true);
    if (normalized.ok) expect(normalized.digits).toBe("077034085228");
  });

  it("rejects non-digit input", () => {
    const normalized = normalizeBarcodeDigits("12345A");
    expect(normalized.ok).toBe(false);
    if (!normalized.ok) expect(normalized.reason).toBe("non_digit_characters");
  });

  it("rejects an empty code", () => {
    const normalized = normalizeBarcodeDigits("   ");
    expect(normalized.ok).toBe(false);
    if (!normalized.ok) expect(normalized.reason).toBe("empty");
  });
});

describe("check digit", () => {
  it("computes the modulo-10 check digit", () => {
    expect(computeGtinCheckDigit("07703408522")).toBe(8);
    expect(computeGtinCheckDigit("003600029145")).toBe(2);
  });

  it("accepts the specification example codes", () => {
    expect(isValidGtinCheckDigit(SPEC_EXAMPLE_GTIN_UPC_12)).toBe(true);
    expect(isValidGtinCheckDigit(SPEC_EXAMPLE_GTIN_UPC_12_B)).toBe(true);
    expect(isValidGtinCheckDigit(OTHER_EAN_13)).toBe(true);
  });

  it("rejects a code whose check digit does not match", () => {
    expect(isValidGtinCheckDigit("077034085229")).toBe(false);
  });
});

describe("format detection", () => {
  it("labels a 12-digit code UPC-12 and a 13-digit code EAN-13", () => {
    expect(detectBarcodeFormat("077034085228")).toEqual({ ok: true, format: "upc12" });
    expect(detectBarcodeFormat("4006381333931")).toEqual({ ok: true, format: "ean13" });
    expect(detectBarcodeFormat("00077034085228")).toEqual({ ok: true, format: "gtin14" });
  });

  it("does NOT treat an 8-digit code as EAN-8 without a declared format", () => {
    const result = detectBarcodeFormat("96385074");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("ambiguous_format");
      expect(result.interpretations).toEqual(["ean8", "upc_e"]);
    }
  });

  it("accepts an 8-digit code once the format is declared", () => {
    expect(detectBarcodeFormat("96385074", "ean8")).toEqual({ ok: true, format: "ean8" });
    expect(detectBarcodeFormat("96385074", "upc_e")).toEqual({ ok: true, format: "upc_e" });
  });

  it("rejects an unsupported length", () => {
    const result = detectBarcodeFormat("1234567890");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unsupported_length");
  });
});

describe("canonical GTIN-14", () => {
  it("zero pads to the GS1 uniform 14-digit form", () => {
    expect(toGtin14("96385074")).toBe("00000096385074");
    expect(toGtin14("077034085228")).toBe("00077034085228");
    expect(toGtin14("4006381333931")).toBe("04006381333931");
  });

  it("preserves the original scan and the declared format separately", () => {
    const canonical = canonicalizeGtin(" 0036000291452 ");
    expect(canonical.ok).toBe(true);
    if (canonical.ok) {
      expect(canonical.scanned).toBe("0036000291452");
      expect(canonical.format).toBe("ean13");
      expect(canonical.canonicalGtin14).toBe("00036000291452");
    }
  });

  it("gives a UPC-12 a 13-digit provider alias and a GTIN-14 none", () => {
    const upc = canonicalizeGtin("077034085228");
    expect(upc.ok).toBe(true);
    if (upc.ok) expect(upc.providerAliases).toContain("0077034085228");

    const gtin14 = canonicalizeGtin("00077034085228");
    expect(gtin14.ok).toBe(true);
    if (gtin14.ok) expect(gtin14.providerAliases).toEqual(["00077034085228"]);
  });
});

describe("exact provider comparison", () => {
  it("matches a UPC-12 scan against a provider's 13-digit form of the same item", () => {
    const scan = canonicalizeGtin("0036000291452");
    expect(scan.ok).toBe(true);
    if (scan.ok) {
      expect(matchesGtin(scan, "0036000291452")).toBe(true);
      expect(matchesGtin(scan, "036000291452")).toBe(true);
      expect(matchesGtin(scan, "077034085228")).toBe(false);
    }
  });

  it("never collapses a case-level GTIN-14 into a unit code", () => {
    // A case-level GTIN-14 carries an indicator digit (1-9). It is a
    // DIFFERENT trade item from the GTIN-12/13 unit code.
    const caseLevel = "10770340852283";
    expect(isValidGtinCheckDigit(caseLevel)).toBe(true);
    const scan = canonicalizeGtin(caseLevel);
    expect(scan.ok).toBe(true);
    if (scan.ok) {
      expect(matchesGtin(scan, "077034085228")).toBe(false);
      expect(matchesGtin(scan, caseLevel)).toBe(true);
    }
  });

  it("treats the zero-padded 14-digit form of a unit code as the same item", () => {
    const scan = canonicalizeGtin("00077034085228");
    expect(scan.ok).toBe(true);
    if (scan.ok) {
      expect(matchesGtin(scan, "077034085228")).toBe(true);
    }
  });
});

describe("UPC-E", () => {
  it("refuses to expand without a verified GS1 table", () => {
    const result = expandUpcE("04252614");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("upc_e_expansion_unverified");
      expect(result.rawUpcE).toBe("04252614");
    }
  });

  it("uses an injected, verified table and validates the result with the check digit", () => {
    // TEST FIXTURES ONLY. These are NOT a verified GS1 expansion table.
    // A deliberately WRONG table: the expansion must be rejected by the check
    // digit rather than silently accepted.
    const wrong = expandUpcE("04252610", {
      sourceReference: "test-fixture-wrong",
      expand: () => "042500000026",
    });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.message).toContain("check-digit");

    const right = expandUpcE("04252610", {
      sourceReference: "test-fixture",
      expand: () => "042500000265",
    });
    expect(right.ok).toBe(true);
    if (right.ok) {
      expect(right.upcA).toHaveLength(12);
      expect(right.checkDigitValidated).toBe(true);
    }
  });

  it("marks an UPC-E scan as raw-string-only", () => {
    const canonical = canonicalizeGtin("04252614", { format: "upc_e" });
    expect(canonical.ok).toBe(true);
    if (canonical.ok) {
      expect(canonical.matchStrategy).toBe("raw_string_only");
      expect(canonical.notes.join(" ")).toContain("not expanded");
    }
  });
});

describe("USDA FoodData Central provider", () => {
  it("looks up a barcode with a keyword SEARCH scoped to Branded — no gtinUpc parameter", async () => {
    const requested: string[] = [];
    const provider = new UsdaFdcBrandedProvider({
      apiKey: "test-fixture-key",
      fetchImpl: (async (url: string) => {
        requested.push(url);
        return fakeResponse([
          { fdcId: 534358, dataType: "Branded", description: "TEST FIXTURE NUT BERRY MIX", brandOwner: "TEST FIXTURE CO", gtinUpc: SPEC_EXAMPLE_GTIN_UPC_12 },
        ]);
      }) as unknown as typeof fetch,
      now: () => "2026-11-16T00:00:00.000Z",
    });

    const result = await provider.lookupByBarcode({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 });

    expect(requested).toHaveLength(1);
    const url = new URL(requested[0]);
    expect(url.pathname.endsWith("/v1/foods/search")).toBe(true);
    expect(url.searchParams.get("query")).toBe(SPEC_EXAMPLE_GTIN_UPC_12);
    expect(url.searchParams.get("dataType")).toBe("Branded");
    expect(url.searchParams.has("gtinUpc")).toBe(false);
    expect([...url.searchParams.keys()].sort()).toEqual(["api_key", "dataType", "pageSize", "query"]);

    expect(result.status).toBe("exact_matches");
    if (result.status === "exact_matches") expect(result.matches).toHaveLength(1);
  });

  it("reports a keyword hit that is NOT a barcode match as no exact match", async () => {
    const provider = new UsdaFdcBrandedProvider({
      apiKey: "test-fixture-key",
      fetchImpl: (async () =>
        fakeResponse([
          { fdcId: 1, dataType: "Branded", description: "TEST FIXTURE OTHER PRODUCT", gtinUpc: SPEC_EXAMPLE_GTIN_UPC_12_B },
        ])) as unknown as typeof fetch,
      now: () => "2026-11-16T00:00:00.000Z",
    });

    const result = await provider.lookupByBarcode({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 });
    expect(result.status).toBe("no_exact_matches");
    if (result.status === "no_exact_matches") {
      expect(result.keywordHits).toBe(1);
      expect(result.nonMatching ?? []).toHaveLength(1);
    }
  });

  it("never sends a request for a code that fails the check digit", async () => {
    let calls = 0;
    const provider = new UsdaFdcBrandedProvider({
      apiKey: "test-fixture-key",
      fetchImpl: (async () => {
        calls += 1;
        return fakeResponse([]);
      }) as unknown as typeof fetch,
    });
    const result = await provider.lookupByBarcode({ scanned: "077034085229" });
    expect(calls).toBe(0);
    expect(result.status).toBe("unsupported");
  });

  it("redacts the API key from an error message", async () => {
    const provider = new UsdaFdcBrandedProvider({
      apiKey: "super-secret-key",
      fetchImpl: (async () => fakeResponse([], { status: 500 })) as unknown as typeof fetch,
    });
    const result = await provider.lookupByBarcode({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 });
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.reason).not.toContain("super-secret-key");
      expect(result.retryable).toBe(true);
    }
  });

  it("reports a rate limit as a retryable error", async () => {
    const provider = new UsdaFdcBrandedProvider({
      apiKey: "test-fixture-key",
      fetchImpl: (async () =>
        fakeResponse([], { status: 429, headers: { "x-ratelimit-limit": "1000", "x-ratelimit-remaining": "0" } })) as unknown as typeof fetch,
    });
    const result = await provider.lookupByBarcode({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 });
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.httpStatus).toBe(429);
      expect(result.retryable).toBe(true);
    }
  });
});

describe("lookup outcomes", () => {
  const record = (overrides: Partial<ProviderProductRecord> = {}): ProviderProductRecord => ({
    externalId: "fixture-1",
    name: "TEST FIXTURE PRODUCT",
    gtinUpc: SPEC_EXAMPLE_GTIN_UPC_12,
    per100g: { vitaminC: null, iron: 0 },
    servings: [{ label: "1 serving", grams: 30 }],
    sourceLabel: "TEST FIXTURE",
    ...overrides,
  });

  it("rejects an invalid code without asking any provider", async () => {
    let asked = 0;
    const provider = new LocalCatalogueProvider([record()]);
    const spy = {
      ...provider,
      lookupByBarcode: async (...args: Parameters<typeof provider.lookupByBarcode>) => {
        asked += 1;
        return provider.lookupByBarcode(...args);
      },
    };

    const outcome = await resolveBarcodeLookup(
      { scanned: "077034085229" },
      { providers: [spy as LocalCatalogueProvider] },
    );
    expect(asked).toBe(0);
    expect(outcome.status).toBe("invalid_code");
    if (outcome.status === "invalid_code") expect(outcome.reason).toBe("check_digit_invalid");
  });

  it("reports an ambiguous 8-digit format instead of guessing", async () => {
    const outcome = await resolveBarcodeLookup({ scanned: "96385074" }, { providers: [new LocalCatalogueProvider([record()])] });
    expect(outcome.status).toBe("ambiguous_format");
    if (outcome.status === "ambiguous_format") expect(outcome.interpretations).toEqual(["ean8", "upc_e"]);
  });

  it("returns one match for an exact hit", async () => {
    const outcome = await resolveBarcodeLookup(
      { scanned: SPEC_EXAMPLE_GTIN_UPC_12 },
      { providers: [new LocalCatalogueProvider([record()])] },
    );
    expect(outcome.status).toBe("match");
    if (outcome.status === "match") {
      expect(outcome.matchedBy).toBe("exact_gtin14");
      expect(outcome.candidate.provenance.providerGtinUpc).toBe(SPEC_EXAMPLE_GTIN_UPC_12);
    }
  });

  it("returns several candidates rather than picking one", async () => {
    const provider = new LocalCatalogueProvider([
      record({ externalId: "fixture-1", brandOwner: "FIXTURE BRAND A" }),
      record({ externalId: "fixture-2", brandOwner: "FIXTURE BRAND B" }),
    ]);
    const outcome = await resolveBarcodeLookup({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 }, { providers: [provider] });
    expect(outcome.status).toBe("multiple_matches");
    if (outcome.status === "multiple_matches") {
      expect(outcome.candidates).toHaveLength(2);
      expect(outcome.requiresUserChoice).toBe(true);
    }
  });

  it("returns not_found when nothing matches", async () => {
    const outcome = await resolveBarcodeLookup(
      { scanned: SPEC_EXAMPLE_GTIN_UPC_12_B },
      { providers: [new LocalCatalogueProvider([record()])] },
    );
    expect(outcome.status).toBe("not_found");
  });

  it("does not confuse a provider failure with not_found", async () => {
    const failing = {
      id: "local_catalogue" as const,
      kind: "remote_api" as const,
      supportsBarcodeLookup: true,
      lookupByBarcode: async () => {
        throw new Error("test fixture provider failure");
      },
      searchByText: async () => [],
    };
    const outcome = await resolveBarcodeLookup({ scanned: SPEC_EXAMPLE_GTIN_UPC_12 }, { providers: [failing] });
    expect(outcome.status).toBe("provider_error");
    if (outcome.status === "provider_error") expect(outcome.retryable).toBe(true);
  });

  it("keeps a missing nutrient unknown rather than zero", () => {
    const candidate = toProductCandidate(record(), "local_catalogue", "2026-11-16T00:00:00.000Z");
    expect(candidate.per100g.vitaminC).toBeNull();
    expect(candidate.per100g.iron).toBe(0);
    expect(candidate.per100g.calcium).toBeUndefined();
  });

  it("caches a lookup outcome", async () => {
    const cache = new InMemoryFoodLookupCache(() => "2026-11-16T00:00:00.000Z");
    const provider = new LocalCatalogueProvider([record()]);
    const first = await resolveBarcodeLookup(
      { scanned: SPEC_EXAMPLE_GTIN_UPC_12 },
      { providers: [provider], cache, now: () => "2026-11-16T00:00:00.000Z" },
    );
    const second = await resolveBarcodeLookup(
      { scanned: SPEC_EXAMPLE_GTIN_UPC_12 },
      { providers: [provider], cache, now: () => "2026-11-16T00:00:00.000Z" },
    );
    expect(second.status).toBe(first.status);
    const cached = await cache.get("barcode:00077034085228:upc12");
    expect(cached).not.toBeNull();
  });
});

describe("outcome vocabulary", () => {
  it("names every honest outcome", () => {
    const statuses: BarcodeLookupOutcome["status"][] = [
      "match",
      "multiple_matches",
      "not_found",
      "invalid_code",
      "ambiguous_format",
      "provider_error",
    ];
    expect(new Set(statuses).size).toBe(6);
  });
});
