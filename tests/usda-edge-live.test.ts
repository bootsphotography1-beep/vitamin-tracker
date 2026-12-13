// @vitest-environment node
/** LIVE check of the app's own barcode path (USDA via the usda-barcode Edge Function, plus Open Food
 *  Facts) against the deployed project. Skipped unless SMOKE_LIVE=1; `scripts/smoke-usda-edge.mjs
 *  --app-path` sets it. Never logs env values or keys. */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { lookupBarcodeOnline, type OnlineBarcodeLookupOutcome } from "../src/lib/onlineFoodSearch";
import { canonicalizeProductBarcode } from "../backend/food-data/gtin";

const LIVE = process.env.SMOKE_LIVE === "1";
const KNOWN_UPC = process.env.SMOKE_KNOWN_UPC?.trim() || "016000275287";
const UNKNOWN_UPC = process.env.SMOKE_UNKNOWN_UPC?.trim() || "000000000017";
const TWO_SOURCE_BUDGET_MS = 6500;
const LIVE_TIMEOUT_MS = 15000;

interface SeenResponse {
  host: string;
  status: number;
}

function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

function scanOf(code: string) {
  const scan = canonicalizeProductBarcode(code);
  if (!scan.ok) throw new Error(`Barcode did not canonicalise (${scan.reason})`);
  return scan;
}

/** 14-digit form, so 12-digit UPC-A and its GTIN-14 compare equal. */
function gtinKey(value: string): string {
  return value.replace(/\D/g, "").padStart(14, "0");
}

describe.skipIf(!LIVE)("usda-barcode edge function, app path (live)", () => {
  const seen: SeenResponse[] = [];
  let outcomeSummary = "";

  beforeAll(() => {
    const url = firstEnv("SUPABASE_URL", "VITE_SUPABASE_URL");
    const key = firstEnv("SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY", "VITE_SUPABASE_PUBLISHABLE_KEY");
    const missing: string[] = [];
    if (!url) missing.push("SUPABASE_URL (or VITE_SUPABASE_URL)");
    if (!key) missing.push("SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY or VITE_SUPABASE_PUBLISHABLE_KEY)");
    if (missing.length > 0) throw new Error(`Live barcode test cannot run. Set ${missing.join(" and ")}.`);

    vi.stubEnv("VITE_SUPABASE_URL", url!);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", key!);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", key!);
    // An explicit SMOKE_URL replaces the derived function URL, exactly as the script does.
    vi.stubEnv("VITE_USDA_BARCODE_URL", firstEnv("SMOKE_URL") ?? "");
    // The verified-foods table is not part of this path.
    vi.stubEnv("VITE_BARCODE_LOOKUP_URL", "");
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "");
  });

  beforeEach(() => {
    seen.length = 0;
    outcomeSummary = "";
    // Record only host and status of each response (the bodies and headers are left alone).
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await realFetch(input, init);
      try {
        const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        seen.push({ host: new URL(href).host, status: response.status });
      } catch {
        // Unparseable input: nothing to record.
      }
      return response;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  function describeOutcome(outcome: OnlineBarcodeLookupOutcome): string {
    const hits = seen.map((s) => `${s.host} ${s.status}`).join(", ") || "no responses recorded";
    return `status=${outcome.status} (${hits})${outcomeSummary ? ` ${outcomeSummary}` : ""}`;
  }

  it("known UPC returns a match with an exact-GTIN USDA food", async () => {
    const scan = scanOf(KNOWN_UPC);
    const outcome = await lookupBarcodeOnline(scan);
    expect(outcome.status, describeOutcome(outcome)).toBe("match");
    if (outcome.status !== "match") return;

    const exactUsda = outcome.foods.filter(
      (food) =>
        (food.source === "usda" || food.id.startsWith("usda-")) &&
        typeof food.gtinUpc === "string" &&
        gtinKey(food.gtinUpc) === gtinKey(scan.canonicalGtin14),
    );
    expect(exactUsda.length, "no USDA food with the exact GTIN").toBeGreaterThan(0);
  }, LIVE_TIMEOUT_MS);

  it("two-source lookup answers within 6500 ms and reports which sources answered", async () => {
    const scan = scanOf(KNOWN_UPC);
    const started = performance.now();
    const outcome = await lookupBarcodeOnline(scan);
    const ms = performance.now() - started;
    outcomeSummary = `in ${Math.round(ms)} ms`;
    console.log(`Known UPC lookup answered in ${Math.round(ms)} ms (budget ${TWO_SOURCE_BUDGET_MS} ms).`);

    expect(ms, `lookup took ${Math.round(ms)} ms`).toBeLessThan(TWO_SOURCE_BUDGET_MS);
    expect(outcome.status, describeOutcome(outcome)).toBe("match");
    if (outcome.status !== "match") return;

    const usda = outcome.foods.some((food) => food.id.startsWith("usda-"));
    const off = outcome.foods.some((food) => food.id.startsWith("off-"));
    if (usda && off) {
      console.log("Two-match picker data present: both usda and openfoodfacts answered.");
    } else {
      const answered = [usda && "usda", off && "openfoodfacts"].filter(Boolean).join(", ") || "none";
      console.log(`Sources that answered: ${answered}. The two-match picker is not shown for this product.`);
    }
  }, LIVE_TIMEOUT_MS);

  it("unknown UPC is not-found (unavailable only when Open Food Facts answers 429)", async () => {
    const scan = scanOf(UNKNOWN_UPC);
    const outcome = await lookupBarcodeOnline(scan);
    if (outcome.status === "not-found") {
      expect(outcome.status).toBe("not-found");
      return;
    }
    const offRateLimited = seen.some((s) => s.host.includes("openfoodfacts") && s.status === 429);
    if (outcome.status === "unavailable" && offRateLimited) {
      console.log("Open Food Facts answered 429, so unavailable is accepted for the unknown UPC.");
      return;
    }
    throw new Error(`Expected not-found for the unknown UPC, got ${describeOutcome(outcome)}`);
  }, LIVE_TIMEOUT_MS);
});
