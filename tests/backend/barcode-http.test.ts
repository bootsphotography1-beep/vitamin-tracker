import { describe, it, expect, vi } from "vitest";

// HEADLESS HTTP ROUTE TESTS — no live provider calls. Every payload below is a
// fixture shaped like a REAL USDA FoodData Central /foods/search response,
// verified on 2026-11-19 against the public DEMO_KEY for gtinUpc 021130163502.

import { handleBarcodeRequest } from "../../backend/food-data/barcode-http";
import {
  canonicalizeProductBarcode,
  expandUpcE,
  isValidGtinCheckDigit,
} from "../../backend/food-data/gtin";

const KEY = "SERVER_ONLY_TEST_KEY";
const env = { USDA_API_KEY: KEY };

function fakeFetch(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): typeof fetch {
  return vi.fn(async () => ({
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    headers: new Headers(init.headers ?? {}),
    json: async () => body,
  })) as unknown as typeof fetch;
}

function searchResponse(foods: unknown[]): unknown {
  return { totalHits: foods.length, currentPage: 1, totalPages: 1, foods };
}

/** A faithful subset of the real response for FDC id 2378255. */
const groundBeef = {
  fdcId: 2378255,
  description: "96% LEAN/4% FAT GROUND BEEF",
  dataType: "Branded",
  gtinUpc: "021130163502",
  brandOwner: "Safeway, Inc.",
  brandName: "SIGNATURE FARMS",
  ingredients: "BEEF.",
  publishedDate: "2022-12-07",
  servingSize: 113,
  servingSizeUnit: "g",
  householdServingFullText: "4 ONZ",
  foodNutrients: [
    { nutrientNumber: "208", nutrientName: "Energy", unitName: "KCAL", value: 133 },
    { nutrientNumber: "203", nutrientName: "Protein", unitName: "G", value: 21.2 },
    { nutrientNumber: "301", nutrientName: "Calcium, Ca", unitName: "MG", value: 0 },
    // Vitamin D 324 is IU. It must NOT be attached to the mcg `vitaminD` field.
    { nutrientNumber: "324", nutrientName: "Vitamin D (D2 + D3), IU", unitName: "IU", value: 0 },
    { nutrientNumber: "9999", nutrientName: "Unknown", unitName: "G", value: 5 },
  ],
};

function request(code: string, format?: string): Request {
  const query = new URLSearchParams({ code });
  if (format) query.set("format", format);
  return new Request(`http://localhost:8787/barcode?${query.toString()}`);
}

describe("barcode HTTP route — exact matching on the real FDC response", () => {
  it("matches by exact gtinUpc and maps nutrients with source-respecting IDs", async () => {
    const fetchImpl = fakeFetch(searchResponse([groundBeef]));
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("match");
    expect(body.foods).toHaveLength(1);
    const food = body.foods[0];
    expect(food.id).toBe("usda-2378255");
    expect(food.gtinUpc).toBe("021130163502"); // leading zeros preserved
    expect(food.per100g.energy).toBe(133);
    expect(food.per100g.protein).toBe(21.2);
    expect(food.per100g.calcium).toBe(0); // reported zero stays zero
    expect("vitaminD" in food.per100g).toBe(false); // IU form not mapped to mcg
    expect("9999" in food.per100g).toBe(false);
    expect(food.servings).toEqual([
      { label: "4 ONZ (113 g)", grams: 113 },
      { label: "100 g", grams: 100 },
    ]);
  });

  it("sends the documented Branded keyword search with the key only server-side", async () => {
    const fetchImpl = fakeFetch(searchResponse([groundBeef]));
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect(response.status).toBe(200);
    const url = new URL(vi.mocked(fetchImpl).mock.calls[0][0] as string);
    expect(url.pathname.endsWith("/v1/foods/search")).toBe(true);
    expect(url.searchParams.get("query")).toBe("021130163502");
    expect(url.searchParams.get("dataType")).toBe("Branded");
    expect(url.searchParams.has("gtinUpc")).toBe(false);
    expect(url.searchParams.get("api_key")).toBe(KEY);
  });

  it("reports a keyword hit with a different gtinUpc as a genuine not-found", async () => {
    const other = { ...groundBeef, gtinUpc: "077034085228" };
    const fetchImpl = fakeFetch(searchResponse([other]));
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "not-found" });
  });

  it("finds Cheerios by its printed UPC when USDA indexed the padded form", async () => {
    const printed = "016000275287";
    const padded = "00016000275287";
    const terms: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const term = new URL(String(input)).searchParams.get("query") ?? "";
      terms.push(term);
      const item = { ...groundBeef, fdcId: 2517161, description: "Cheerios Cereal", gtinUpc: padded };
      return Response.json(searchResponse(term === padded ? [item] : []));
    };
    const response = await handleBarcodeRequest(request(printed), env, { fetchImpl });
    expect(terms).toEqual([printed, padded]);
    expect(await response.json()).toMatchObject({ status: "match", foods: [{ id: "usda-2517161", gtinUpc: padded }] });
  });

  it("never treats the first hit as the product", async () => {
    const first = { ...groundBeef, fdcId: 1, gtinUpc: "077034085228" };
    const second = { ...groundBeef, fdcId: 2, gtinUpc: "021130163502" };
    const fetchImpl = fakeFetch(searchResponse([first, second]));
    const body = await (await handleBarcodeRequest(request("021130163502"), env, { fetchImpl })).json();
    expect(body.status).toBe("match");
    expect(body.foods.map((f: { fdcId: number }) => f.fdcId)).toEqual([2]);
  });

  it("surfaces explicit choices when several records share the code", async () => {
    const a = { ...groundBeef, fdcId: 111 };
    const b = { ...groundBeef, fdcId: 222, brandOwner: "Another owner" };
    const fetchImpl = fakeFetch(searchResponse([a, b]));
    const body = await (await handleBarcodeRequest(request("021130163502"), env, { fetchImpl })).json();
    expect(body.foods).toHaveLength(2);
  });
});

describe("barcode HTTP route — wrong and variable record shapes", () => {
  it("returns 502 for an unrecognised payload shape (not not-found)", async () => {
    for (const bad of [{ unexpected: true }, { foods: "not-an-array" }, null, 42]) {
      const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl: fakeFetch(bad) });
      expect(response.status).toBe(502);
      expect((await response.json()).status).toBe("unavailable");
    }
  });

  it("skips records without a usable gtinUpc or fdcId", async () => {
    const noGtin = { ...groundBeef, gtinUpc: undefined };
    const noId = { ...groundBeef, fdcId: undefined };
    const fetchImpl = fakeFetch(searchResponse([noGtin, noId]));
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect((await response.json()).status).toBe("not-found");
  });

  it("drops a mapped nutrient whose stated unit does not match its registry unit", async () => {
    const wrongUnit = {
      ...groundBeef,
      foodNutrients: [{ nutrientNumber: "208", unitName: "IU", value: 133 }],
    };
    const fetchImpl = fakeFetch(searchResponse([wrongUnit]));
    const body = await (await handleBarcodeRequest(request("021130163502"), env, { fetchImpl })).json();
    expect("energy" in body.foods[0].per100g).toBe(false);
  });

  it("only emits servings with a known gram unit", async () => {
    const mlServing = { ...groundBeef, servingSize: 355, servingSizeUnit: "ml" };
    const fetchImpl = fakeFetch(searchResponse([mlServing]));
    const body = await (await handleBarcodeRequest(request("021130163502"), env, { fetchImpl })).json();
    expect(body.foods[0].servings).toEqual([{ label: "100 g", grams: 100 }]);
  });

  it("accepts a variable record with no foodNutrients and no serving", async () => {
    const sparse = { fdcId: 9, description: "SPARSE", gtinUpc: "021130163502" };
    const fetchImpl = fakeFetch(searchResponse([sparse]));
    const body = await (await handleBarcodeRequest(request("021130163502"), env, { fetchImpl })).json();
    expect(body.status).toBe("match");
    expect(body.foods[0].per100g).toEqual({});
    expect(body.foods[0].servings).toEqual([{ label: "100 g", grams: 100 }]);
  });
});

describe("barcode HTTP route — configuration, validation and key safety", () => {
  it("returns 503 unavailable when no server key is configured", async () => {
    const fetchImpl = fakeFetch(searchResponse([groundBeef]));
    const response = await handleBarcodeRequest(request("021130163502"), {}, { fetchImpl });
    expect(response.status).toBe(503);
    expect((await response.json()).status).toBe("unavailable");
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(0);
  });

  it("ignores a key supplied by the caller and reads only the server env", async () => {
    const fetchImpl = fakeFetch(searchResponse([groundBeef]));
    const req = new Request(`http://localhost/barcode?code=021130163502&api_key=CALLER_LEAK`);
    const response = await handleBarcodeRequest(req, env, { fetchImpl });
    expect(response.status).toBe(200);
    const upstream = new URL(vi.mocked(fetchImpl).mock.calls[0][0] as string);
    expect(upstream.searchParams.get("api_key")).toBe(KEY);
    expect(upstream.searchParams.get("api_key")).not.toBe("CALLER_LEAK");
  });

  it("never echoes the key in an error body, even when upstream mentions it", async () => {
    const leakingUpstream = { error: `bad key ${KEY} and more` };
    const fetchImpl = fakeFetch(leakingUpstream, { status: 403 });
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(KEY);
  });

  it("reports connectivity failure as unavailable, not not-found", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect(response.status).toBe(502);
    expect((await response.json()).status).toBe("unavailable");
  });

  it("rejects malformed codes locally before any upstream call", async () => {
    const fetchImpl = fakeFetch(searchResponse([]));
    for (const code of ["", "12345A", "021130163503"]) {
      const response = await handleBarcodeRequest(request(code), env, { fetchImpl });
      expect(response.status).toBe(400);
      expect((await response.json()).status).toBe("invalid");
    }
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(0);
  });

  it("health reports configuration as a boolean and never the key", async () => {
    const response = await handleBarcodeRequest(new Request("http://localhost/health"), env);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ ok: true, configured: true });
    expect(text).not.toContain(KEY);
  });
});

// ── UPC-E expansion: primary source GS1 General Specifications release 26.0,
// §5.2.2.4.2 Table 5-7 (https://ref.gs1.org/standards/genspecs/). Four worked
// examples are transcribed verbatim; the printed UPC-E check digit is always
// the check digit of the EXPANDED UPC-A, never of the compressed digits.
describe("UPC-E — verified GS1 expansion table (release 26.0, Table 5-7)", () => {
  // [printed UPC-E, official expanded UPC-A]
  const officialExamples: Array<[string, string]> = [
    ["01234558", "012345000058"],
    ["04567840", "045670000080"],
    ["03456703", "034000005673"],
    ["09847531", "098400000751"], // prefix 0
  ];

  it("expands every official example and validates the check digit on the expanded GTIN-12", () => {
    for (const [upcE, upcA] of officialExamples) {
      const product = canonicalizeProductBarcode(upcE, { format: "upc_e" });
      expect(product.ok).toBe(true);
      if (product.ok) {
        expect(product.expandedUpcA).toBe(upcA);
        expect(product.searchTerm).toBe(upcA); // expanded term, not the printed form
        expect(product.scanned).toBe(upcE); // raw code retained for UI
        expect(product.canonicalGtin14).toBe(upcA.padStart(14, "0"));
        expect(product.matchStrategy).toBe("canonical_gtin14");
        expect(product.checkDigitValid).toBe(true);
        expect(isValidGtinCheckDigit(upcA)).toBe(true);
        expect(product.notes.join(" ")).toContain("26.0");
      }
    }
  });

  it("rejects a declared UPC-E whose printed check digit does not match the expanded UPC-A", () => {
    for (const bad of ["01234559", "04567841", "03456704", "09847532"]) {
      const product = canonicalizeProductBarcode(bad, { format: "upc_e" });
      expect(product.ok).toBe(false);
      if (!product.ok) expect(product.reason).toBe("upc_e_check_digit_invalid");
    }
  });

  it("never expands an undeclared eight-digit code — ambiguity is not guessed", () => {
    const product = canonicalizeProductBarcode("01234558");
    expect(product.ok).toBe(false);
    if (!product.ok) expect(product.reason).toBe("ambiguous_format");
  });

  it("leaves the legacy default refusal intact (CLI/scaffold contract)", () => {
    const legacy = expandUpcE("01234558");
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) expect(legacy.reason).toBe("upc_e_expansion_unverified");
  });

  it("sends the expanded UPC-A to USDA and matches on the canonical identity", async () => {
    for (const [upcE, upcA] of officialExamples) {
      const fetchImpl = fakeFetch(searchResponse([{ ...groundBeef, fdcId: 42, gtinUpc: upcA }]));
      const response = await handleBarcodeRequest(request(upcE, "upc_e"), env, { fetchImpl });
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.status).toBe("match");
      expect(body.foods[0].gtinUpc).toBe(upcA);
      const url = new URL(vi.mocked(fetchImpl).mock.calls[0][0] as string);
      expect(url.searchParams.get("query")).toBe(upcA);
    }
  });

  it("does not conflate the literal UPC-E with its expanded UPC-A", async () => {
    // An eight-digit provider value is treated as EAN-8, never as the UPC-A.
    const fetchImpl = fakeFetch(searchResponse([{ ...groundBeef, fdcId: 43, gtinUpc: "01234558" }]));
    const response = await handleBarcodeRequest(request("01234558", "upc_e"), env, { fetchImpl });
    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("not-found");
  });

  it("rejects a bad UPC-E check digit before any upstream call", async () => {
    const fetchImpl = fakeFetch(searchResponse([]));
    const response = await handleBarcodeRequest(request("01234559", "upc_e"), env, { fetchImpl });
    expect(response.status).toBe(400);
    expect((await response.json()).reason).toBe("upc_e_check_digit_invalid");
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(0);
  });
});

describe("EAN-8 — explicit declaration, exact and padded provider values", () => {
  const ean8 = "96385074";
  const padded13 = "0000096385074";
  const padded14 = "00000096385074";

  it("matches an exact eight-digit provider value and its zero-padded forms", async () => {
    for (const providerValue of [ean8, padded13, padded14]) {
      const fetchImpl = fakeFetch(searchResponse([{ ...groundBeef, fdcId: 44, gtinUpc: providerValue }]));
      const response = await handleBarcodeRequest(request(ean8, "ean8"), env, { fetchImpl });
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.status).toBe("match");
      expect(body.foods[0].gtinUpc).toBe(providerValue);
      const url = new URL(vi.mocked(fetchImpl).mock.calls[0][0] as string);
      expect(url.searchParams.get("query")).toBe(ean8);
    }
  });

  it("does not match a different eight-digit identity", async () => {
    const fetchImpl = fakeFetch(searchResponse([{ ...groundBeef, fdcId: 45, gtinUpc: "01234558" }]));
    const response = await handleBarcodeRequest(request(ean8, "ean8"), env, { fetchImpl });
    expect((await response.json()).status).toBe("not-found");
  });

  it("rejects an undeclared eight-digit code before any upstream call", async () => {
    const fetchImpl = fakeFetch(searchResponse([]));
    const response = await handleBarcodeRequest(request(ean8), env, { fetchImpl });
    expect(response.status).toBe(400);
    expect((await response.json()).reason).toBe("ambiguous_format");
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(0);
  });

  it("rejects an EAN-8 with a bad check digit", async () => {
    const fetchImpl = fakeFetch(searchResponse([]));
    const response = await handleBarcodeRequest(request("96385075", "ean8"), env, { fetchImpl });
    expect(response.status).toBe(400);
    expect((await response.json()).reason).toBe("check_digit_invalid");
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(0);
  });

  it("still matches a UPC-12 scan against a zero-padded 13-digit provider value", async () => {
    const fetchImpl = fakeFetch(searchResponse([{ ...groundBeef, fdcId: 46, gtinUpc: "0021130163502" }]));
    const response = await handleBarcodeRequest(request("021130163502"), env, { fetchImpl });
    expect((await response.json()).status).toBe("match");
  });
});
