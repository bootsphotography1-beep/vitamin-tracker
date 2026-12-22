import { expect, test, type Page } from "@playwright/test";

/** Scanner surface (owner feedback 1204, AC9): one dimmed surround with a single clear
 *  target, a found food opening its portion page directly, manual entry unchanged. */

async function seedReturningUser(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12));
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

async function openScanner(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedReturningUser(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByRole("button", { name: "Scan barcode", exact: true }).click();
}

function nativeBridge(page: Page, result: Record<string, unknown>) {
  return page.addInitScript((scan) => {
    const w = window as unknown as { __scanCalls: number; __cancelCalls: number };
    w.__scanCalls = 0;
    w.__cancelCalls = 0;
    Object.assign(window, {
      Capacitor: {
        getPlatform: () => "ios",
        Plugins: {
          MikeBarcode: {
            startScan: async () => { w.__scanCalls += 1; return scan; },
            cancelScan: async () => { w.__cancelCalls += 1; },
          },
        },
      },
    });
  }, result);
}

test("web scanner clips its sweep to one clear barcode-shaped window", async ({ page }) => {
  await page.addInitScript(() => {
    // Camera permission never resolves: the viewfinder stays on screen.
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => new Promise(() => undefined) },
    });
  });
  await openScanner(page);
  const scanner = page.getByRole("dialog", { name: "Scan a barcode" });
  await expect(scanner).toBeVisible();
  const cutout = scanner.getByTestId("barcode-cutout");
  await expect(cutout).toHaveCount(1);
  await expect(scanner.locator(".barcode-preview svg, .barcode-guide")).toHaveCount(0);
  await expect(cutout.locator("*")).toHaveCount(0);

  const metrics = await page.evaluate(() => {
    const preview = document.querySelector(".barcode-preview") as HTMLElement;
    const hole = document.querySelector('[data-testid="barcode-cutout"]') as HTMLElement;
    const style = getComputedStyle(hole);
    const p = preview.getBoundingClientRect();
    const h = hole.getBoundingClientRect();
    return {
      shadow: style.boxShadow,
      background: style.backgroundColor,
      overflow: style.overflow,
      glow: getComputedStyle(hole, '::after').boxShadow,
      width: h.width, height: h.height, previewWidth: p.width,
      inside: h.left >= p.left && h.right <= p.right && h.top >= p.top && h.bottom <= p.bottom,
    };
  });
  // Semi-transparent: the alpha of the scrim colour is strictly between 0 and 1.
  const alpha = Number(/(?:,|\/)\s*(0?\.\d+)\s*\)/.exec(metrics.shadow)?.[1]);
  expect(alpha).toBeGreaterThan(0.3);
  expect(alpha).toBeLessThan(0.9);
  expect(metrics.background).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(metrics.overflow).toBe('hidden');
  expect(metrics.glow).toBe('none');
  expect(metrics.width / metrics.height).toBeCloseTo(280 / 150, 1);
  expect(metrics.width / metrics.previewWidth).toBeLessThan(0.85);
  expect(metrics.inside).toBe(true);
});

test("a native scan of a known code goes straight to the portion page, once", async ({ page }) => {
  // Mobile scans use the personal catalogue and OFF. Seed a remembered
  // label so the result does not depend on a live database or desktop USDA.
  await page.addInitScript(() => {
    localStorage.setItem("bloom:barcode-foods:v1", JSON.stringify({
      "label-beef": {
        id: "label-beef", source: "label", gtinUpc: "021130163502",
        name: "Ground beef · 96% lean / 4% fat",
        per100g: { energy: 124, protein: 22, totalFat: 4 },
        servings: [{ label: "100 g", grams: 100 }],
      },
    }));
  });
  await nativeBridge(page, { status: "matched", digits: "021130163502", format: "upc12" });
  await openScanner(page);
  await expect(page.getByRole("button", { name: /^Log to breakfast/ })).toBeVisible();
  // No scanner or "Confirm the food" dialog is left: the phone Add food sheet is the one dialog (it is role="dialog").
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await expect(page.getByText("Confirm the food")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose portion" })).toHaveCount(0);
  // Dev StrictMode mounts the camera effect twice: every start beyond the live one must have been cancelled.
  const calls = await page.evaluate(() => {
    const w = window as unknown as { __scanCalls: number; __cancelCalls: number };
    return { scans: w.__scanCalls, cancels: w.__cancelCalls };
  });
  expect(calls.scans - calls.cancels).toBe(1);
  await expect(page.getByRole("heading", { name: "Ground beef · 96% lean / 4% fat" })).toHaveCount(1);
});

test("cancelling the native scanner returns to search without opening a food", async ({ page }) => {
  await nativeBridge(page, { status: "cancelled" });
  await openScanner(page);
  // No scanner or "Confirm the food" dialog is left: the phone Add food sheet is the one dialog (it is role="dialog").
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Log to / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Scan barcode", exact: true })).toBeVisible();
});

test("an unknown scanned code offers Add food without opening a portion", async ({ page }) => {
  await page.route("**/rest/v1/verified_barcode_foods**", route => route.fulfill({ json: [] }));
  await page.route("**/functions/v1/off-barcode**", route => route.fulfill({ json: { status: "not-found" } }));
  await page.route("**/api/v2/product/**", route => route.fulfill({ status: 404 }));
  await nativeBridge(page, { status: "matched", digits: "012345678905", format: "upc12" });
  await openScanner(page);
  const notice = page.locator(".mike-undo-toast").filter({ hasText: "Barcode not recognized" });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("button", { name: "Add food" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Log to / })).toHaveCount(0);
});

test("an unavailable database offers retry and manual entry", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  await nativeBridge(page, { status: "matched", digits: "012345678905", format: "upc12" });
  await openScanner(page);
  const fallback = page.getByTestId("barcode-not-found");
  await expect(fallback).toHaveAttribute("data-state", "unavailable");
  await expect(fallback.getByTestId("barcode-retry")).toBeVisible();
  await expect(fallback.getByTestId("barcode-add-custom-food")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Log to / })).toHaveCount(0);
});
