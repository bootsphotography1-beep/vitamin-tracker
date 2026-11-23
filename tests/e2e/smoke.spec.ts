import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* Smoke captures are written to their own directory on purpose. The PNGs that
   live directly in docs/verification/ are the original, v2 and v3 evidence
   images that were inspected and accepted — a routine smoke run must never
   overwrite them. */
const VER = runDir("smoke");

async function clearDiary(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("fm-do-this-later").click();
}

/** Opt into the sample diary through the explicit Preferences control. */
async function loadSample(page: Page) {
  await clearDiary(page);
  // The You tab: mobile bottom nav "You" or desktop rail "Preferences".
  const tab = page.getByRole("button", { name: "You", exact: true }).or(page.getByRole("button", { name: "Preferences", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Load sample diary" }).click();
  await page.getByText("Sample diary loaded").waitFor();
}

test("empty diary state", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await expect(page.getByText("Start with your next meal")).toBeVisible();
  await expect(page.getByText("No entries yet")).toBeVisible();
  await page.screenshot({ path: `${VER}/empty-diary.png`, fullPage: true });
});

test("populated diary after sample opt-in", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("5 foods logged")).toBeVisible();
  await page.screenshot({ path: `${VER}/populated-diary.png`, fullPage: true });
});

test("search and portion flow with validation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  await expect(page.getByText("Rolled oats, dry")).toBeVisible();
  await page.screenshot({ path: `${VER}/search.png`, fullPage: true });

  await page.getByText("Rolled oats, dry").click();
  await expect(page.getByText("How much did you have?")).toBeVisible();
  const amount = page.getByRole("textbox", { name: "Amount (g)", exact: true });
  // Invalid amount shows the design's validation message.
  await amount.fill("0");
  await expect(page.getByText("Enter an amount greater than 0.")).toBeVisible();
  await page.screenshot({ path: `${VER}/portion-error.png`, fullPage: true });
  // Live scaling panel for 40 g.
  await amount.fill("40");
  await expect(page.getByText("152 kcal")).toBeVisible();
  await page.screenshot({ path: `${VER}/portion.png`, fullPage: true });

  await page.getByRole("button", { name: "Add to breakfast" }).click();
  await expect(page.getByText("Added to Breakfast")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
});

test("custom food flow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  const filters = page.getByRole("radiogroup", { name: "Food catalogue" });
  const allFoods = filters.getByRole("radio", { name: "All foods" });
  const myFoods = filters.getByRole("radio", { name: "My foods" });
  await expect(allFoods).toBeChecked();
  await allFoods.press("ArrowRight");
  await expect(myFoods).toBeChecked();
  await myFoods.press("ArrowLeft");
  await expect(allFoods).toBeChecked();
  await page.getByRole("button", { name: "Create a custom food" }).click();
  await expect(page.getByText("Create a food")).toBeVisible();

  // Blank label values stay unknown; the note explains it.
  await expect(page.getByText("Leave unlisted nutrients blank. Blank means unknown, rather than zero.")).toBeVisible();
  await page.getByLabel("Food name").fill("My fortified oat drink");
  await page.getByLabel("Serving amount").fill("240");
  await page.getByLabel("Energy per serving (kcal)").fill("160");
  await page.getByLabel("Calcium per serving (mg)").fill("350");
  await page.getByRole("button", { name: "Save custom food" }).click();
  await expect(page.getByText("Saved to My foods")).toBeVisible();

  await expect(myFoods).toBeChecked();
  await expect(allFoods).not.toBeChecked();
  await expect(page.getByText("My fortified oat drink")).toBeVisible();
  await page.screenshot({ path: `${VER}/custom-food.png`, fullPage: true });

  // Unknown nutrients scale to null, never 0 — the portion panel shows "—".
  await page.getByText("My fortified oat drink").click();
  await expect(page.getByText("How much did you have?")).toBeVisible();
  const proteinValue = page.locator(".portion-row", { hasText: "Protein" }).locator(".portion-value");
  await expect(proteinValue).toHaveText("—");
});

test("nutrient summary screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
  const vitaminC = page.locator('button[data-nutrient="vitaminC"]');
  await expect(vitaminC).toBeVisible();
  await page.screenshot({ path: `${VER}/nutrients.png`, fullPage: true });

  // Contributors list is computed from the day's entries.
  await vitaminC.click();
  await expect(page.getByRole("heading", { name: "Foods that contribute", exact: true })).toBeVisible();
  await page.screenshot({ path: `${VER}/contributors.png`, fullPage: true });
});

test("recommendations are computed from the diary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Eat better", exact: true }).click();
  await expect(page.getByText("A little more balance")).toBeVisible();
  // Sample diary: oats/banana/rice/chicken/yogurt leave reference nutrients
  // comparatively low, so diary-driven cards appear.
  await expect(page.getByText("A SIMPLE ADDITION").first()).toBeVisible();
  await page.screenshot({ path: `${VER}/recommendations.png`, fullPage: true });
});

test("desktop layout at 1440px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
  await expect(page.getByText("Today so far")).toBeVisible();
  await expect(page.getByText("NUTRITION, THOUGHTFULLY")).toBeVisible();
  await page.screenshot({ path: `${VER}/desktop-1440.png` });
});
