import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/* M2-R6 · while a nutrient detail is open, the context column (1024+) and the
 *  tablet drawer (768–1023) show the target and its basis, an Edit-in-You link,
 *  the selected day's contributors and a note computed from logged values.
 *  Filters return when the detail closes. */

test.setTimeout(90_000);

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
        entry("e-banana", "usda-173944", "Banana", 120, "breakfast", 2),
        entry("e-chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
      ],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
}

async function openTrends(page: Page, width: number, scheme: "light" | "dark" = "light") {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await seed(page);
  await page.goto("/trends");
  await expect(page.getByTestId("desktop-trends")).toBeVisible({ timeout: 15_000 });
}

async function openVitaminC(page: Page) {
  await page.getByRole("button", { name: "Vitamin C", exact: true }).click();
  await expect(page.getByTestId("desktop-trend-detail")).toBeVisible();
}

test("1440: the detail replaces the filters with target, contributors and note; close brings filters back", async ({ page }) => {
  await openTrends(page, 1440);
  const panel = page.getByTestId("desktop-nutrient-context");
  await expect(page.locator("#desktop-context").getByRole("group", { name: "Show groups" })).toBeVisible();

  await openVitaminC(page);
  await expect(panel).toBeVisible();
  // The main-column note keeps the reference label's own capitals (no lowercased "fda daily value").
  await expect(page.locator(".desktop-trends-note").first()).toContainText("of the FDA Daily Value.");
  await expect(panel.getByRole("heading", { name: "About this target" })).toBeVisible();
  await expect(panel.getByText(/\/ day · /)).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Today’s contributors" })).toBeVisible();
  await expect(panel.getByText("Banana", { exact: true })).toBeVisible();
  // Foods that report 0 are not contributors; they are counted in one line.
  await expect(panel.locator("li", { hasText: "Rolled oats" })).toHaveCount(0);
  await expect(panel.getByText("2 foods report none.")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Mike’s note" })).toBeVisible();
  await expect(panel.getByText(/largest reported contributor/)).toBeVisible();
  await expect(page.locator("#desktop-context").getByRole("group", { name: "Show groups" })).toHaveCount(0);
  await expect(page.locator("#desktop-context").getByText("Below 70% only")).toHaveCount(0);
  const results = await new AxeBuilder({ page }).include("#desktop-context").analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => v.id)).toEqual([]);

  await page.locator(".desktop-trends-back").click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator("#desktop-context").getByRole("group", { name: "Show groups" })).toBeVisible();
});

test("Edit in You opens the You page where daily targets are edited", async ({ page }) => {
  await openTrends(page, 1440);
  await openVitaminC(page);
  await page.getByRole("button", { name: /Edit in You/ }).click();
  await expect(page.getByTestId("open-reference-settings")).toBeVisible();
  await expect(page.getByTestId("desktop-trend-detail")).toHaveCount(0);
});

test("768: the drawer shows the same nutrient context", async ({ page }) => {
  await openTrends(page, 768);
  await openVitaminC(page);
  await page.locator(".tablet-context-toggle").click();
  const drawer = page.locator("#desktop-context");
  await expect(drawer.getByTestId("desktop-nutrient-context")).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "About this target" })).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "Today’s contributors" })).toBeVisible();
});

test("dark mode at 1024: the panel renders with the dark tokens and no serious axe violations", async ({ page }) => {
  await openTrends(page, 1024, "dark");
  await openVitaminC(page);
  // L1: below 1280px the context column is the drawer.
  await page.locator(".tablet-context-toggle").click();
  await expect(page.getByTestId("desktop-nutrient-context")).toBeVisible();
  const results = await new AxeBuilder({ page }).include("#desktop-context").analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => v.id)).toEqual([]);
});
