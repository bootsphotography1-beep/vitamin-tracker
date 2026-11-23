import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

// Dedicated output dir so full-suite runs can never overwrite historical
// evidence in docs/verification/ (incident 2026-11-16: v3-*.png were lost).
const VER = runDir("v3-capture");

async function clearDiary(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: "Go to diary", exact: true }).click();
}

async function loadSample(page: Page) {
  await clearDiary(page);
  const tab = page.getByRole("button", { name: "You", exact: true }).or(page.getByRole("button", { name: "Preferences", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Load sample diary" }).click();
  await page.getByText("Sample diary loaded").waitFor();
}

async function resetView(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".scroll-viewport") || document.querySelector(".desktop-main-inner");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  });
}

async function noToast(page: Page) {
  await expect(page.locator(".toast")).not.toBeVisible({ timeout: 6000 });
}

async function capture(page: Page, path: string) {
  await resetView(page);
  await noToast(page);
  await page.screenshot({ path });
}

test("v3 empty diary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await expect(page.getByText("Start with your next meal")).toBeVisible();
  await capture(page, `${VER}/v3-empty-diary.png`);
});

test("v3 populated diary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByText("5 foods logged")).toBeVisible();
  await capture(page, `${VER}/v3-populated-diary.png`);
});

test("v3 search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  await expect(page.getByText("Rolled oats, dry")).toBeVisible();
  await capture(page, `${VER}/v3-search.png`);
});

test("v3 portion grams", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  await page.getByText("Rolled oats, dry").click();
  await page.getByLabel("Amount (g)").fill("40");
  await expect(page.getByText("152 kcal")).toBeVisible();
  await capture(page, `${VER}/v3-portion-grams.png`);
});

test("v3 portion servings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByLabel("Search foods").fill("oats");
  await page.getByText("Rolled oats, dry").click();
  await page.getByRole("radio", { name: "Servings" }).click();
  await page.getByLabel("Number of servings").fill("0.5");
  await capture(page, `${VER}/v3-portion-servings-half.png`);
  await page.getByLabel("Number of servings").fill("2");
  await capture(page, `${VER}/v3-portion-servings-double.png`);
});

test("v3 custom food editor", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  await page.getByRole("button", { name: "Add food" }).first().click();
  await page.getByRole("button", { name: "Create a custom food" }).click();
  await expect(page.getByText("Create a food")).toBeVisible();
  await capture(page, `${VER}/v3-custom-food-editor.png`);
  await page.getByLabel("Food name").fill("My fortified oat drink");
  await page.getByLabel("Serving amount").fill("240");
  await page.getByLabel("Energy per serving (kcal)").fill("160");
  await page.getByRole("button", { name: "Save custom food" }).click();
  await expect(page.getByText("Saved to My foods")).toBeVisible();
  await expect(page.getByRole("radio", { name: "My foods" })).toBeChecked();
  await expect(page.getByText("My fortified oat drink")).toBeVisible();
  await capture(page, `${VER}/v3-custom-food-saved.png`);
});

test("v3 nutrients", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
  await capture(page, `${VER}/v3-nutrients.png`);
});

test("v3 contributors", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await page.locator('button[data-nutrient="vitaminC"]').click();
  await expect(page.getByRole("heading", { name: "Foods that contribute", exact: true })).toBeVisible();
  await capture(page, `${VER}/v3-contributors.png`);
});

test("v3 recommendations", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadSample(page);
  await page.getByRole("button", { name: "Eat better", exact: true }).click();
  await expect(page.getByText("A little more balance")).toBeVisible();
  await capture(page, `${VER}/v3-recommendations.png`);
});

test("v3 education", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  const tab = page.getByRole("button", { name: "Eat better", exact: true }).or(page.getByRole("button", { name: "Recommendations", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Vitamin guide" }).click();
  await expect(page.getByText("Vitamin guide")).toBeVisible();
  await capture(page, `${VER}/v3-education.png`);
});

test("v3 account", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  const tab = page.getByRole("button", { name: "You", exact: true }).or(page.getByRole("button", { name: "Preferences", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Open account" }).click();
  await expect(page.getByText("Account & sync")).toBeVisible();
  await capture(page, `${VER}/v3-account.png`);
});

test("v3 signin", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clearDiary(page);
  const tab = page.getByRole("button", { name: "You", exact: true }).or(page.getByRole("button", { name: "Preferences", exact: true }));
  await tab.first().click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Sign in")).toBeVisible();
  await capture(page, `${VER}/v3-signin.png`);
});

test("v3 desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadSample(page);
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
  await capture(page, `${VER}/v3-desktop-1440.png`);
});
