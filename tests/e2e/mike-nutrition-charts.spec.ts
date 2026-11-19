import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* The nutrition charts and the micronutrient progress
 * (docs/design/mike-personalized-nutrition/README.md).
 *
 * Every run writes into its OWN directory under
 * `docs/verification/runs/mike-nutrition-charts/<run-id>/`. */

const VER = runDir("mike-nutrition-charts");

const PHONE = { width: 390, height: 844 };

const CHICKEN = "usda-171477";
const RICE = "usda-169704";
const BROCCOLI = "usda-169967";
const ALMONDS = "usda-170567";
const BANANA = "usda-173944";

async function todayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
}

async function clearStorage(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(250);
}

/** Scroll the app's own scroll container (not the window) to an element. */
async function scrollTo(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const target = document.querySelector(sel);
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    if (!target || !scroller) return;
    const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = top - 12;
  }, selector);
  await settle(page);
}

/** A day with food and a full nutrition profile (the male 31–50 table). */
async function seed(page: Page, profile: Record<string, unknown> = {}) {
  const today = await todayKey(page);
  await page.evaluate(
    ({ today, chicken, rice, broccoli, almonds, banana, profile }) => {
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [
            { id: "d1", date: today, foodId: chicken, grams: 220, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
            { id: "d2", date: today, foodId: rice, grams: 320, name: "Brown rice, cooked", meal: "lunch", addedAt: 2 },
            { id: "d3", date: today, foodId: broccoli, grams: 150, name: "Broccoli, cooked", meal: "dinner", addedAt: 3 },
            { id: "d4", date: today, foodId: almonds, grams: 30, name: "Almonds", meal: "snacks", addedAt: 4 },
            { id: "d5", date: today, foodId: banana, grams: 120, name: "Banana", meal: "breakfast", addedAt: 5 },
          ],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: {
            onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
            draft: null,
            receipt: null,
          },
        }),
      );
      window.localStorage.setItem(
        "bloom:nutrition-profile:v1",
        JSON.stringify({
          version: 1,
          sex: "male",
          age: 40,
          heightCm: 180,
          weightKg: 80,
          activity: "moderate",
          ...profile,
        }),
      );
    },
    { today, chicken: CHICKEN, rice: RICE, broccoli: BROCCOLI, almonds: ALMONDS, banana: BANANA, profile },
  );
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

test("the nutrients screen draws the macro split and the micronutrient progress", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  // The energy headline and the suggestion are the day's own numbers.
  await expect(page.getByTestId("macro-energy")).toBeVisible();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("Suggested daily intake");
  await expect(page.getByText("These estimates are general suggestions")).toBeVisible();

  // The chart starts as a pie and the toggle switches it to the bars.
  const chart = page.getByTestId("macro-chart");
  await expect(chart).toHaveAttribute("data-view", "pie");
  await expect(chart.locator(".mike-pie-arc.is-total-fat")).toHaveCSS("stroke", "rgb(249, 121, 102)");
  await settle(page);
  await page.screenshot({ path: `${VER}/01-pie.png` });

  await page.getByRole("button", { name: "Bars", exact: true }).click();
  await expect(chart).toHaveAttribute("data-view", "bars");
  await expect(chart.locator(".mike-bar-fill.is-total-fat")).toHaveCSS("background-color", "rgb(249, 121, 102)");
  await settle(page);
  await page.screenshot({ path: `${VER}/02-bars.png` });

  await page.getByRole("button", { name: "Pie", exact: true }).click();
  await expect(chart).toHaveAttribute("data-view", "pie");

  await chart.evaluate((node) => {
    const touch = (type: string, x: number, y: number) => {
      const changed = new Touch({ identifier: 1, target: node, clientX: x, clientY: y });
      node.dispatchEvent(new TouchEvent(type, { bubbles: true, changedTouches: [changed] }));
    };
    touch("touchstart", 240, 200);
    touch("touchend", 140, 202);
  });
  await expect(chart).toHaveAttribute("data-view", "bars");

  // The micronutrient progress: fiber plus all 29 micronutrients.
  const rows = page.locator("button[data-nutrient]");
  await expect(rows).toHaveCount(30);
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");
  await scrollTo(page, ".mike-progress-title");
  await page.screenshot({ path: `${VER}/03-progress.png` });

  await scrollTo(page, ".mike-progress-title");
  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page);
  await page.screenshot({ path: `${VER}/04-progress-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
});

test("the states that must not guess", async ({ page }) => {
  await clearStorage(page);
  // The explicit general mode keeps the FDA Daily Values in charge even
  // though the age band and sex are stored.
  await seed(page, { referenceMode: "general" });
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");

  // A different chemical form offers no percentage.
  const niacin = page.locator('button[data-nutrient="niacin"]');
  await expect(niacin).toContainText("· reference 16 mg NE");
  await expect(niacin).toContainText("Different forms");

  // No food reported it.
  const iodine = page.locator('button[data-nutrient="iodine"]');
  await expect(iodine).toContainText("— of 150 mcg");
  await expect(iodine).toContainText("No food data");

  // The table publishes no value for it.
  const fluoride = page.locator('button[data-nutrient="fluoride"]');
  await expect(fluoride).toContainText("No published reference");

  // Sodium is a limit: it has no "reached" state.
  const sodium = page.locator('button[data-nutrient="sodium"]');
  await expect(sodium).toContainText("of 2,300 mg");
  await expect(sodium).not.toContainText("Reached");

  await scrollTo(page, 'button[data-nutrient="niacin"]');
  await page.screenshot({ path: `${VER}/05-states.png` });
});

test("a day with nothing logged says so instead of drawing a chart", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("bloom:v1")!);
    raw.diary = [];
    window.localStorage.setItem("bloom:v1", JSON.stringify(raw));
  });
  await page.reload();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  await expect(page.getByText("Log food to see your macro split.")).toBeVisible();
  await expect(page.getByTestId("macro-chart")).toHaveCount(0);
  await expect(page.getByText("Log food to see the nutrients it reports.")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/06-empty.png` });
});

test("a nutrient opens its detail and Back restores the list and the focus", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  const row = page.locator('button[data-nutrient="vitaminC"]');
  await row.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => {
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    return scroller?.scrollTop ?? 0;
  });

  await row.click();
  await expect(page.getByTestId("nutrient-detail")).toBeVisible();
  await page.getByRole("button", { name: /Daily nutrients/ }).click();

  await expect(page.getByTestId("nutrient-detail")).toHaveCount(0);
  await expect(row).toBeFocused();
  const after = await page.evaluate(() => {
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    return scroller?.scrollTop ?? 0;
  });
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});
