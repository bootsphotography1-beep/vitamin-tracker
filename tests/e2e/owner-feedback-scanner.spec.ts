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

test("web scanner shows one clear square in a translucent dark scrim and nothing inside it", async ({ page }) => {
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
      border: parseFloat(style.borderTopWidth),
      width: h.width, height: h.height, previewWidth: p.width,
      inside: h.left >= p.left && h.right <= p.right && h.top >= p.top && h.bottom <= p.bottom,
    };
  });
  // Semi-transparent: the alpha of the scrim colour is strictly between 0 and 1.
  const alpha = Number(/(?:,|\/)\s*(0?\.\d+)\s*\)/.exec(metrics.shadow)?.[1]);
  expect(alpha).toBeGreaterThan(0.3);
  expect(alpha).toBeLessThan(0.9);
  expect(metrics.background).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(metrics.border).toBe(0);
  expect(Math.abs(metrics.width - metrics.height)).toBeLessThan(1);
  expect(metrics.width / metrics.previewWidth).toBeLessThan(0.7);
  expect(metrics.inside).toBe(true);
});

test("a native scan of a known code goes straight to the portion page, once", async ({ page }) => {
  await nativeBridge(page, { status: "matched", digits: "021130163502", format: "upc12" });
  await openScanner(page);
  await expect(page.getByRole("button", { name: /^Add to breakfast/ })).toBeVisible();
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
  await expect(page.getByRole("button", { name: /^Add to / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Scan barcode", exact: true })).toBeVisible();
});

test("an unknown scanned code offers the label-photo and manual fallbacks instead of a food", async ({ page }) => {
  await page.route(/^https?:\/\/([^/]*\.)?(openfoodfacts\.org|supabase\.co)\//, (route) => route.abort());
  await nativeBridge(page, { status: "matched", digits: "012345678905", format: "upc12" });
  await openScanner(page);
  const fallback = page.getByTestId("barcode-not-found");
  await expect(fallback).toBeVisible();
  await expect(fallback.getByTestId("barcode-take-label-photo")).toBeVisible();
  await expect(fallback.getByTestId("barcode-enter-manual-label")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add to / })).toHaveCount(0);
});
