// Dev-only timing spec for the client side of the barcode scan flow.
//
// The native camera is faked to answer at once with a fixed code, and every
// network call the lookup can make is answered instantly from a canned route,
// so the numbers below measure only our own processing and render time.
//
// Needs a dev build (scanPerf marks are inert elsewhere). Each sample is a
// fresh page, so the in-memory lookup caches start cold.
//
//   SCANPERF_N=3                        samples per scenario (default 3)
//   SCANPERF_SCENARIOS=single,two,notfound
//
// Each sample prints one line: `SCANPERF {"scenario":...,"sample":...,"stagesMs":{...}}`.

import { expect, test, type Page } from "@playwright/test";

const SAMPLES = Number(process.env.SCANPERF_N ?? 3);
const ALL_SCENARIOS = ["single", "two", "notfound"] as const;
type Scenario = (typeof ALL_SCENARIOS)[number];
const SCENARIOS: Scenario[] = (process.env.SCANPERF_SCENARIOS ?? ALL_SCENARIOS.join(","))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    if (!(ALL_SCENARIOS as readonly string[]).includes(s)) throw new Error(`Unknown SCANPERF scenario: ${s}`);
    return s as Scenario;
  });

// Valid GS1 check digit (EAN-13), not in the bundled catalogue.
const CODE = "3017620422003";
const FORMAT = "ean13";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

interface Mark { name: string; at: number }

async function seedReturningUser(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
  await page.addInitScript((shownAt: string) => {
    // The founding-member sheet auto-opens on launch unless it was already
    // shown today; mark it shown earlier today so it cannot cover the scan.
    try {
      if (!localStorage.getItem("mike:premium-paywall:v1")) {
        localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "subscribe", firstShownAt: shownAt }));
      }
    } catch {
      // Storage unavailable: nothing to suppress.
    }
  }, new Date(2026, 10, 24, 11).toISOString());
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
  });
}

async function fakeNativeBridge(page: Page) {
  // No isNativePlatform on purpose: HTTP stays on plain fetch.
  await page.addInitScript((code: { digits: string; format: string }) => {
    Object.assign(window, {
      Capacitor: {
        getPlatform: () => "ios",
        Plugins: {
          MikeBarcode: {
            startScan: async () => {
              // Spec-side anchor that exists in both trees (the UI marks do not in BEFORE).
              (window as unknown as { __nativeResultAt?: number }).__nativeResultAt = performance.now();
              return { status: "matched", digits: code.digits, format: code.format };
            },
            cancelScan: async () => undefined,
          },
        },
      },
    });
  }, { digits: CODE, format: FORMAT });
}

async function recordResultVisible(page: Page, scenario: Scenario) {
  // Stamps __resultVisibleAt (performance.now) on the first DOM change that
  // puts the scenario's result on screen.
  await page.addInitScript((name: string) => {
    const host = window as unknown as { __resultVisibleAt?: number };
    const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
    const buttonsMatching = (re: RegExp) =>
      Array.from(document.querySelectorAll("button")).filter((b) => re.test((b.textContent ?? "").trim()) && visible(b));
    const onScreen = () => {
      if (name === "single") return buttonsMatching(/^Add to breakfast/).length > 0;
      if (name === "two") return document.querySelectorAll('[data-testid="barcode-match-row"]').length >= 2;
      if (name === "notfound") return Array.from(document.querySelectorAll('[data-testid="barcode-not-found"]')).some(visible);
      return false;
    };
    const observer = new MutationObserver(() => {
      if (host.__resultVisibleAt !== undefined) {
        observer.disconnect();
        return;
      }
      if (onScreen()) {
        host.__resultVisibleAt = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }, scenario);
}

function json(route: import("@playwright/test").Route, status: number, body: unknown) {
  return route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });
}

async function mockNetwork(page: Page, scenario: Scenario) {
  // Registered first so the specific mocks below win (last registered matches first).
  await page.route(
    (url) => url.hostname !== "localhost" && url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );

  const offProduct = {
    code: CODE,
    status: 1,
    product: {
      code: CODE,
      product_name: "Test Crackers",
      brands: "Test Brand",
      ingredients_text: "Wheat flour, salt",
      serving_size: "30 g",
      serving_quantity: 30,
      nutriments: {
        "energy-kcal_100g": 480,
        "proteins_100g": 9,
        "carbohydrates_100g": 60,
        "fat_100g": 20,
      },
    },
  };

  const usdaFoods = scenario === "two"
    ? [{
        fdcId: 4242001,
        description: "Test Crackers",
        dataType: "Branded",
        brandName: "Test Brand",
        gtinUpc: CODE,
        servingSize: 30,
        servingSizeUnit: "g",
        foodNutrients: [{ nutrientNumber: "208", value: 480, unitName: "KCAL" }],
      }]
    : [];

  await page.route(
    (url) => url.hostname === "world.openfoodfacts.org" && url.pathname.startsWith("/api/v2/product/"),
    (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      if (scenario === "notfound") return json(route, 404, { status: 0, status_verbose: "product not found" });
      return json(route, 200, offProduct);
    },
  );

  await page.route(
    // USDA is answered by the project's usda-barcode Edge Function (no USDA key in the app).
    (url) => url.pathname.endsWith("/functions/v1/usda-barcode"),
    (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      if (usdaFoods.length === 0) return json(route, 200, { status: "not-found", source: "usda" });
      return json(route, 200, { status: "match", source: "usda", foods: usdaFoods });
    },
  );

  await page.route(
    (url) => url.pathname.endsWith("/rest/v1/verified_barcode_foods"),
    (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      return json(route, 200, []);
    },
  );
}

function stage(marks: Mark[], name: string): number | null {
  const found = marks.find((m) => m.name === name);
  return found ? found.at : null;
}

function delta(from: number | null, to: number | null): number | null {
  if (from === null || to === null) return null;
  return Math.round((to - from) * 10) / 10;
}

for (const scenario of SCENARIOS) {
  for (let sample = 1; sample <= SAMPLES; sample++) {
    test(`scan perf ${scenario} sample ${sample}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: { getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
        });
      });
      await mockNetwork(page, scenario);
      await fakeNativeBridge(page);
      await recordResultVisible(page, scenario);
      await seedReturningUser(page);

      await page.goto("/");
      await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
      await page.getByRole("button", { name: "Scan barcode", exact: true }).click();

      await page
        .waitForFunction(() => (window as unknown as { __resultVisibleAt?: number }).__resultVisibleAt !== undefined, undefined, { timeout: 30_000 })
        .catch(() => null);

      const { marks, visibleAt, nativeAt } = await page.evaluate(() => ({
        marks: ((window as unknown as { __mikeScanMarks?: Mark[] }).__mikeScanMarks ?? []) as Mark[],
        visibleAt: (window as unknown as { __resultVisibleAt?: number }).__resultVisibleAt ?? null,
        nativeAt: (window as unknown as { __nativeResultAt?: number }).__nativeResultAt ?? null,
      }));

      const searchCalled = stage(marks, "ui:search-called");
      const checking = stage(marks, "ui:page-checking");
      const lookupStart = stage(marks, "lookup:start");
      const onlineDone = stage(marks, "lookup:online-done");
      const resolved = stage(marks, "ui:lookup-resolved");

      const stagesMs = {
        searchToChecking: delta(searchCalled, checking),
        lookupInternal: delta(lookupStart, onlineDone),
        lookupToResolved: delta(onlineDone, resolved),
        resolvedToVisible: delta(resolved, visibleAt),
        searchToVisible: delta(searchCalled, visibleAt),
        // Same in both trees: from the fake bridge answering to the result on screen.
        nativeToVisible: delta(nativeAt, visibleAt),
      };
      console.log(`SCANPERF ${JSON.stringify({ scenario, sample, stagesMs })}`);

      expect(visibleAt, `result for "${scenario}" never reached the screen`).not.toBeNull();
      // Every sample should go through the network path (cold caches).
      expect(onlineDone, "lookup:online-done missing: lookup was answered locally or from cache").not.toBeNull();
    });
  }
}
