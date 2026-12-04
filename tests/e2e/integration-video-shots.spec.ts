import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/* Release-video integration screenshots (2026-12-04): phone, web and iPad Today with a logged day, and the web Add food
 * dialog. Evidence goes to test-results/integration/. WebGL runs on SwiftShader so the 3D ring draws in headless Chromium. */

test.setTimeout(120_000);
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
});

const OUT = "test-results/integration";
mkdirSync(OUT, { recursive: true });

async function seed(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1") != null) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const entry = (id: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) =>
      ({ id, date: today, foodId, name, grams, meal, addedAt });
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [
        entry("e-oats", "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
        entry("e-chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
        entry("e-rice", "usda-169704", "Brown rice, cooked", 150, "lunch", 4),
      ],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
}

async function open(page: Page, width: number, height: number, scheme: "light" | "dark") {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" });
  await seed(page);
  await page.goto("/");
  await expect(page.getByTestId("score-stage")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("score-stage")).toHaveAttribute("data-ring", "3d", { timeout: 10_000 });
  await page.waitForTimeout(1200);
}

for (const scheme of ["light", "dark"] as const) {
  test(`phone Today 402x874 ${scheme}`, async ({ page }) => {
    await open(page, 402, 874, scheme);
    await page.screenshot({ path: `${OUT}/phone-today-402x874-${scheme}.png` });
  });
  test(`web Today 1440x900 ${scheme}`, async ({ page }) => {
    await open(page, 1440, 900, scheme);
    await expect(page.locator(".desktop-rail")).toBeVisible();
    await page.screenshot({ path: `${OUT}/web-today-1440x900-${scheme}.png` });
  });
}

test("iPad portrait 1032x1376 light", async ({ page }) => {
  await open(page, 1032, 1376, "light");
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await page.screenshot({ path: `${OUT}/ipad-today-1032x1376-light.png` });
});

test("web Add food dialog 1440 light", async ({ page }) => {
  await open(page, 1440, 900, "light");
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/web-add-food-dialog-1440-light.png` });
});
