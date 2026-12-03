import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { lookupBarcode } from "../src/lib/barcodeLookup";
import { mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";

const swift = readFileSync("native/ios/App/App/MikeBarcodePlugin.swift", "utf8");

beforeEach(() => {
  vi.stubEnv("VITE_BARCODE_LOOKUP_URL", "");
  vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("barcode scanner resolution flow", () => {
  it.each(["016000275287", "0016000275287", "00016000275287"]) (
    "resolves Cheerios offline for %s", async (barcode) => {
      vi.stubGlobal("fetch", vi.fn(() => { throw new Error("offline lookup should not fetch"); }));
      const result = await lookupBarcode(barcode);
      expect(result.status).toBe("match");
      if (result.status === "match") expect(result.foods.some((food) => food.id === "usda-2517161")).toBe(true);
    },
  );

  it("uses kJ nutrition when OFF has no kcal value and preserves unknown energy", () => {
    expect(mapOpenFoodFactsItem({ code: "012345678905", product_name: "Snack", nutriments: { energy_100g: 418.4 } })?.per100g.energy).toBe(100);
    expect(mapOpenFoodFactsItem({ code: "012345678905", product_name: "Snack", nutriments: { proteins_100g: 1 } })?.per100g.energy).toBeUndefined();
  });

  it("queries all verified UPC, EAN and GTIN spellings", async () => {
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "https://demo.test/rest/v1/verified_barcode_foods");
    const spy = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("verified_barcode_foods")) {
        expect(url.searchParams.get("gtin_upc")).toBe("in.(099887766550,0099887766550,00099887766550)");
        return new Response(JSON.stringify([{ id: "verified-1", gtin_upc: "099887766550", name: "Verified", per_100g: { energy: 1 }, servings: [] }]), { status: 200 });
      }
      return new Response("offline", { status: 503 });
    });
    vi.stubGlobal("fetch", spy);
    const result = await lookupBarcode("099887766550");
    expect(result.status).toBe("match");
  });

  it("tries OFF leading-zero variants after a primary 404", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("openfoodfacts.org")) {
        if (url.includes("/099887766550.json")) return new Response("missing", { status: 404 });
        if (url.includes("/00099887766550.json")) return new Response(JSON.stringify({ status: 1, code: "00099887766550", product: { code: "00099887766550", product_name: "Fallback item", nutriments: { "energy-kcal_100g": 100 } } }), { status: 200, headers: { "content-type": "application/json" } });
        return new Response("missing", { status: 404 });
      }
      return new Response("offline", { status: 503 });
    }));
    const result = await lookupBarcode("099887766550");
    expect(result.status).toBe("match");
    expect(calls.some((url) => url.includes("openfoodfacts.org") && url.includes("/099887766550.json"))).toBe(true);
    expect(calls.some((url) => url.includes("openfoodfacts.org") && url.includes("/00099887766550.json"))).toBe(true);
  });

  it("preserves scanner installation, close, permission and reliability contracts", () => {
    expect(swift.indexOf("container.view.addSubview(scanner.view)")).toBeLessThan(swift.indexOf("addCancelButton(to: container)"));
    expect(swift).toContain("container.view.addSubview(button)");
    expect(swift).toContain('systemName: "xmark"');
    expect(swift).not.toContain('config.title = "Cancel"');
    expect(swift).toContain("#selector(cancelTapped), for: .touchUpInside");
    expect(swift).toMatch(/func cancelTapped\(\) \{\s+finish\(\.cancelled\)/);
    expect(swift).toContain('reason: "permission_denied"');
    expect(swift).toContain("didUpdate updatedItems");
    expect(swift).toContain("qualityLevel: .balanced");
    expect(swift).toContain("scanner.regionOfInterest");
    expect(swift).toContain('"flashlight.off.fill"');
    expect(swift).toContain('"flashlight.on.fill"');
  });
});
