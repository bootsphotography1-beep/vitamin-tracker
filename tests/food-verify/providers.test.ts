import { describe, expect, it, vi } from "vitest";
import {
  CACHE_TTL_MS,
  fetchCandidates,
  mapOffRecord,
  mapUsdaRecord,
  parseProviderList,
  searchOff,
  searchUsda,
} from "../../supabase/functions/_shared/food-verify/providers/index.ts";
import type { ProviderOptions } from "../../supabase/functions/_shared/food-verify/providers/types.ts";
import type { SubmittedFood } from "../../supabase/functions/_shared/food-verify/types.ts";

const USDA_FIXTURE = {
  foods: [
    {
      fdcId: 2345678,
      description: "GREEK PLAIN NONFAT YOGURT",
      dataType: "Branded",
      gtinUpc: "0012345678905",
      brandOwner: "Chobani, LLC",
      brandName: "Chobani",
      servingSize: 170,
      servingSizeUnit: "g",
      householdServingFullText: "1 container",
      foodNutrients: [
        { nutrientNumber: "208", unitName: "KCAL", value: 59 },
        { nutrientNumber: "268", unitName: "kJ", value: 247 },
        { nutrientNumber: "203", unitName: "G", value: 10 },
        { nutrientNumber: "204", unitName: "G", value: 0 },
        { nutrientNumber: "205", unitName: "G", value: 3.6 },
        { nutrientNumber: "328", unitName: "IU", value: 80 },
        { nutrientNumber: "301", unitName: "MG", value: 110 },
      ],
    },
  ],
};

const OFF_BARCODE_FIXTURE = {
  status: 1,
  product: {
    code: "0012345678905",
    product_name: "Greek Plain Nonfat Yogurt",
    brands: "Chobani, Chobani LLC",
    serving_size: "170 g (1 container)",
    serving_quantity: "170",
    nutriments: {
      "energy-kcal_100g": 59,
      "proteins_100g": 10,
      "fat_100g": 0,
      "carbohydrates_100g": 3.6,
      "fiber_100g": 0,
      "sodium_100g": 0.036,
      "calcium_100g": 0.11,
      "vitamin-d_100g": 0.000002,
    },
  },
};

const OFF_SEARCH_FIXTURE = {
  products: [
    {
      code: "3017620422003",
      product_name: "Rolled Oats",
      brands: "Quaker",
      serving_quantity: 40,
      serving_size: "1/2 cup",
      nutriments: {
        "energy_100g": 1585,
        "proteins_100g": 13.5,
        "fat_100g": 6.5,
        "carbohydrates_100g": 67,
      },
    },
  ],
};

const SAMPLE_SUBMITTED: SubmittedFood = {
  name: "Greek Plain Nonfat Yogurt",
  brand: "Chobani",
  gtinUpc: "0012345678905",
  servingGrams: 170,
  servingLabel: "1 container",
  perServing: { energy: 100, protein: 17, carbohydrates: 6, totalFat: 0 },
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("food-verify providers", () => {
  it("maps USDA record nutrients, Vitamin D IU->mcg, servings, and public-domain license", () => {
    const mapped = mapUsdaRecord(USDA_FIXTURE.foods[0]);
    expect(mapped).not.toBeNull();
    expect(mapped).toMatchObject({
      source: "usda",
      sourceId: "2345678",
      gtinUpc: "0012345678905",
      name: "GREEK PLAIN NONFAT YOGURT",
      brand: "Chobani",
      servingGrams: 170,
      servingLabel: "1 container",
      sourceLicense: "public-domain",
    });
    expect(mapped!.per100g.energy).toBe(59);
    expect(mapped!.per100g.protein).toBe(10);
    expect(mapped!.per100g.vitaminD).toBe(2);
    expect(mapped!.per100g.calcium).toBe(110);
  });

  it("maps OFF barcode and search records with unit conversions and ODbL attribution", () => {
    const barcodeRecord = mapOffRecord(OFF_BARCODE_FIXTURE.product);
    expect(barcodeRecord).toMatchObject({
      source: "off",
      sourceId: "0012345678905",
      gtinUpc: "0012345678905",
      name: "Greek Plain Nonfat Yogurt",
      brand: "Chobani",
      servingGrams: 170,
      sourceLicense: "ODbL-1.0",
      attribution: "Open Food Facts (ODbL 1.0)",
    });
    expect(barcodeRecord!.per100g.sodium).toBeCloseTo(36, 4);
    expect(barcodeRecord!.per100g.calcium).toBeCloseTo(110, 4);
    expect(barcodeRecord!.per100g.vitaminD).toBeCloseTo(2, 4);

    const searchRecord = mapOffRecord(OFF_SEARCH_FIXTURE.products[0]);
    expect(searchRecord!.per100g.energy).toBeCloseTo(1585 / 4.184, 3);
  });

  it("retries once with backoff on 429 and succeeds on second attempt", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(makeJsonResponse(USDA_FIXTURE));
    const options: ProviderOptions = {
      fetchImpl,
      readUsdaApiKey: () => "secret-usda-key-123",
      sleep,
      cache: new Map(),
    };

    const records = await searchUsda(SAMPLE_SUBMITTED, options);
    expect(records).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(250);
  });

  it("maps timeout AbortError to provider_timeout", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });
    const options: ProviderOptions = {
      fetchImpl,
      readUsdaApiKey: () => "secret-usda-key-123",
      timeoutMs: 10,
      sleep: async () => {},
      cache: new Map(),
    };

    await expect(searchUsda(SAMPLE_SUBMITTED, options)).rejects.toThrow("provider_timeout");
  });

  it("never leaks the USDA API key in thrown errors or request URLs", async () => {
    const secret = "SUPER_SECRET_USDA_KEY_999";
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(
      new Error(`network failure contacting https://api.nal.usda.gov?api_key=${secret}`),
    );
    const options: ProviderOptions = {
      fetchImpl,
      readUsdaApiKey: () => secret,
      sleep: async () => {},
      cache: new Map(),
    };

    let caughtMessage = "";
    try {
      await searchUsda(SAMPLE_SUBMITTED, options);
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }
    expect(caughtMessage).toBe("provider_network_error");
    expect(caughtMessage).not.toContain(secret);
    const calledUrl = String(fetchImpl.mock.calls[0]?.[0] ?? "");
    expect(calledUrl).not.toContain(secret);
  });

  it("respects provider list switch: usda-only never calls OFF fetch", async () => {
    const providers = parseProviderList("usda", ["usda", "off"]);
    expect(providers).toEqual(["usda"]);

    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(USDA_FIXTURE));
    const records = await fetchCandidates(SAMPLE_SUBMITTED, providers, {
      fetchImpl,
      readUsdaApiKey: () => "test-key",
      sleep: async () => {},
      cache: new Map(),
    });
    expect(records).toHaveLength(1);
    expect(records[0].source).toBe("usda");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("api.nal.usda.gov");
  });

  it("caches provider responses for 24h TTL and refetches after expiry", async () => {
    let nowMs = 1_700_000_000_000;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => makeJsonResponse(OFF_BARCODE_FIXTURE));
    const options: ProviderOptions = {
      fetchImpl,
      readUsdaApiKey: () => undefined,
      now: () => nowMs,
      sleep: async () => {},
      cache: new Map(),
    };

    await searchOff(SAMPLE_SUBMITTED, options);
    await searchOff(SAMPLE_SUBMITTED, options);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    nowMs += CACHE_TTL_MS + 1;
    await searchOff(SAMPLE_SUBMITTED, options);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
