import { expect, test, type Page } from "@playwright/test";

/* Food detail on the phone: a new food opens at 1 package serving, one without a serving at 100 g, a logged entry as it was. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const S_CURVE = "cubic-bezier(0.65, 0, 0.35, 1)";
const nutriments = { "energy-kcal_100g": 200, proteins_100g: 5, fat_100g: 3, carbohydrates_100g: 40 };
const HITS = [
  { code: "0099482406165", product_name: "Zorbla corn tortillas", serving_size: "2 tortillas (40 g)", serving_quantity: 40, serving_quantity_unit: "g", nutriments },
  { code: "0041220892051", product_name: "Zorbla yellow tortillas", nutriments },
];
const FOOD = {
  id: "off-0099482406165", name: "Zorbla corn tortillas", source: "label", dataset: "openfoodfacts", gtinUpc: "0099482406165",
  per100g: { energy: 200, protein: 5, totalFat: 3, carbohydrates: 40 }, servings: [{ label: "2 tortillas (40 g)", grams: 40 }, { label: "100 g", grams: 100 }],
};

async function open(page: Page, dark: boolean, logged = false, hits = HITS) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  await page.route(url => url.hostname !== "localhost", route => route.request().url().startsWith("https://search.openfoodfacts.org/")
    ? route.fulfill({ json: { hits }, headers: { "access-control-allow-origin": "*" } }) : route.abort());
  await page.addInitScript(({ food, logged }) => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
    if (logged) localStorage.setItem("bloom:barcode-foods:v1", JSON.stringify({ [food.id]: food }));
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1,
      diary: logged ? [{ id: "e1", date, foodId: food.id, grams: 40, amount: 40, unit: "g", name: food.name, meal: "breakfast", addedAt: now.getTime() }] : [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }));
  }, { food: FOOD, logged });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
}
async function pickFromSearch(page: Page, id: string) {
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByTestId("log-menu-search").tap();
  await page.locator("#food-search").fill("zorbla");
  await page.locator(`[data-result-row="${id}"]`).tap();
  await expect(page.getByTestId("portion-amount-input")).toBeVisible();
  await page.waitForTimeout(500);
}
/** The calories in the search's portion sheet: what VoiceOver reads, which is the amount itself and not the counting figure. */
const expectSheetCalories = (page: Page, kcal: number) =>
  expect(page.getByTestId("search-portion-sheet")).toContainText(new RegExp(`Calories ${kcal}(?!\\d)`));
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

for (const dark of [true, false]) {
  const look = dark ? "dark" : "light";

  test(`a food with a package serving opens at 1 of it, and the choices unfold (${look})`, async ({ page }) => {
    await open(page, dark);
    await pickFromSearch(page, "off-0099482406165");
    const serving = page.getByTestId("portion-unit-select");
    await expect(page.getByTestId("portion-amount-input")).toHaveValue("1");
    await expect(serving).toContainText("2 tortillas · 40 g");
    await expectSheetCalories(page, 80);
    await shot(page, `serving-closed-${look}`);

    // Height of the list on every frame while it opens: it grows on the S-curve instead of popping in.
    const unfold = page.locator(".orbd-unfold").first();
    expect(await unfold.evaluate(el => getComputedStyle(el).transitionTimingFunction)).toContain(S_CURVE);
    const heights = await serving.evaluate(async (button: HTMLElement) => {
      const list = button.nextElementSibling as HTMLElement;
      const seen: number[] = [];
      const start = performance.now();
      button.click();
      while (performance.now() - start < 600) {
        await new Promise(done => requestAnimationFrame(done));
        seen.push(list.getBoundingClientRect().height);
      }
      return seen;
    });
    const full = heights.at(-1)!;
    expect(full).toBeGreaterThan(200);
    expect(heights.filter(height => height > 1 && height < full - 1).length).toBeGreaterThan(4);
    const checked = page.getByRole("menuitemradio", { checked: true });
    await expect(checked).toHaveText("2 tortillas40 g");
    await shot(page, `serving-open-${look}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

    await page.getByRole("menuitemradio", { name: "Grams" }).tap();
    await expect(page.getByTestId("portion-amount-input")).toHaveValue("40");
    await expectSheetCalories(page, 80);
  });

  test(`a food without a serving opens at 100 g (${look})`, async ({ page }) => {
    await open(page, dark);
    await pickFromSearch(page, "off-0041220892051");
    await expect(page.getByTestId("portion-amount-input")).toHaveValue("100");
    await expect(page.getByTestId("portion-unit-select")).toContainText("Grams");
    await shot(page, `no-serving-${look}`);
  });

  test(`editing an entry logged as 40 g keeps it, with the package serving in the list (${look})`, async ({ page }) => {
    await open(page, dark, true);
    await page.getByText("Zorbla corn tortillas").first().tap();
    await expect(page.getByTestId("portion-title")).toHaveText("Edit entry");
    await expect(page.getByTestId("portion-amount-input")).toHaveValue("40");
    await expect(page.getByTestId("portion-unit-select")).toContainText("Grams");
    await page.waitForTimeout(500);
    await page.getByTestId("portion-unit-select").tap();
    await expect(page.getByRole("menuitemradio", { name: /^2 tortillas/ })).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, `edit-${look}`);
  });
}

test("smoked salmon with a lost unit opens at 2 oz and is logged as 2 oz", async ({ page }) => {
  // Open Food Facts stores this label as "2 1 (56 g)". Nutrition is the package's: 100 kcal, 11 g protein, 1 g carbs, 5.5 g fat.
  await open(page, true, false, [{ code: "0096619999996", product_name: "Smoked Salmon", brands: "Kirkland",
    serving_size: "2 1 (56 g)", serving_quantity: 56, serving_quantity_unit: "g",
    nutriments: { "energy-kcal_100g": 178.57, proteins_100g: 19.64, carbohydrates_100g: 1.79, fat_100g: 9.82 } }]);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByTestId("log-menu-search").tap();
  await page.locator("#food-search").fill("smoked salmon kirkland");
  const row = page.locator('[data-result-row="off-0096619999996"]');
  await expect(row).toContainText("2 oz");
  await shot(page, "salmon-search");
  await row.tap();
  const serving = page.getByTestId("portion-unit-select");
  await expect(serving).toContainText("2 oz · 56 g");
  await expectSheetCalories(page, 100);
  await page.waitForTimeout(600);
  await shot(page, "salmon-detail");
  await serving.tap();
  await expect(page.getByRole("menuitemradio", { checked: true })).toHaveText("2 oz56 g");
  await page.waitForTimeout(600);
  await shot(page, "salmon-units");
  await page.getByRole("menuitemradio", { name: /^Ounces/ }).tap();
  await expectSheetCalories(page, 51);
  await serving.tap();
  await page.getByRole("menuitemradio", { name: /^2 oz/ }).tap();
  await page.getByTestId("portion-amount-input").fill("1");
  await page.getByTestId("portion-commit-lane").getByRole("button").tap();
  // The search stays open: the toast says what was logged.
  await expect(page.getByTestId("search-portion-sheet")).toHaveCount(0);
  await expect(page.getByTestId("search-log-toast")).toContainText("2 oz (56 g)");
  await expect(row).toBeVisible();
  // Closing it goes back to the diary, and the first meal of the day brings up the streak page.
  await page.getByRole("dialog", { name: "Add food", exact: true }).getByRole("button", { name: "Close", exact: true }).tap();
  await page.getByRole("button", { name: "Keep going" }).tap();
  await expect(page.locator("#food-search")).toHaveCount(0);
  await expect(page.getByTestId("today-screen").getByText("2 oz (56 g)").first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await shot(page, "salmon-diary");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary);
  expect(saved).toEqual([expect.objectContaining({ amount: 1, grams: 56, unit: "2 1 (56 g)" })]);
});

test("Smart Harvest opens at 2/3 cup and entering that fraction in Cups preserves 85 g", async ({ page }) => {
  await open(page, false, false, [{ code: "0850054726827", product_name: "Smart Harvest Organic Mediterranean Grilled Mix",
    serving_size: "2 | (85 g)", serving_quantity: 85, serving_quantity_unit: "g", nutriments }]);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByTestId("log-menu-search").tap();
  await page.locator("#food-search").fill("smart harvest");
  await page.locator('[data-result-row="off-0850054726827"]').tap();
  const serving = page.getByTestId("portion-unit-select");
  await expect(serving).toContainText("2/3 cup · 85 g");
  await expectSheetCalories(page, 170);
  await serving.tap();
  await page.getByRole("menuitemradio", { name: /^Cups/ }).tap();
  await page.getByTestId("portion-amount-input").fill("2/3");
  await expectSheetCalories(page, 170);
  await serving.tap();
  await page.getByRole("menuitemradio", { name: "Grams" }).tap();
  await expect(page.getByTestId("portion-amount-input")).toHaveValue("85");
});
