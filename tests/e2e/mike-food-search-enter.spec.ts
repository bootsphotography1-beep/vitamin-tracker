import { expect, test, type Locator, type Page } from "@playwright/test";

/* Enter on a food search: the field lets go of focus (so iOS drops the keyboard) and every match can be reached. */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function openSearch(page: Page, dark: boolean) {
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  // Only the foods on the device: the counts must not depend on the network.
  await page.route(url => url.hostname !== "localhost", route => route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem("seeded")) return;
    localStorage.setItem("seeded", "1");
    localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary: [], firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null,
    } }));
  });
  await page.goto("/");
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.locator("#food-search")).toBeVisible();
  await page.waitForTimeout(600);
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

/** Types, presses Enter, then scrolls to the end until no more rows come. */
async function enterShowsAll(page: Page, field: Locator, rows: Locator, preview: number, query: string, name: string) {
  await field.tap();
  await field.fill(query);
  await expect(rows).toHaveCount(preview);
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(field).not.toBeFocused();
  await expect(field).toHaveValue(query);
  await expect(rows.first()).toBeInViewport();
  await page.waitForTimeout(400);
  await shot(page, name);
  await expect(async () => {
    await rows.last().scrollIntoViewIfNeeded();
    await expect(page.locator(".search-more-rows")).toHaveCount(0, { timeout: 100 });
  }).toPass({ timeout: 20_000, intervals: [50] });
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows.last()).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const total = await rows.count();
  expect(total).toBeGreaterThan(preview);
  return total;
}

for (const dark of [true, false]) {
  const look = dark ? "dark" : "light";
  test(`add food: Enter drops the keyboard and opens every match (${look})`, async ({ page }) => {
    await openSearch(page, dark);
    const rows = page.locator(".food-search-results [data-result-row]");
    const total = await enterShowsAll(page, page.locator("#food-search"), rows, 50, "chicken", `add-food-${look}`);
    expect(total).toBeGreaterThan(300);
    await shot(page, `add-food-end-${look}`);
    await expect(page.getByText("Keep typing to narrow it down")).toHaveCount(0);

    // Opening a food far down puts its sheet over the list; closing it finds the list where it was left, keyboard still down.
    const last = rows.last();
    const id = await last.getAttribute("data-result-row");
    const at = (await last.boundingBox())!.y;
    await last.tap();
    const sheet = page.getByTestId("search-portion-sheet");
    await expect(sheet.getByTestId("portion")).toBeVisible();
    await expect(page.locator("#food-search")).toHaveValue("chicken");
    await page.waitForTimeout(500);
    await sheet.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
    const row = page.locator(`[data-result-row="${id}"]`);
    await expect(row).toBeInViewport();
    expect(Math.abs((await row.boundingBox())!.y - at)).toBeLessThanOrEqual(1);
    await expect(rows).toHaveCount(total);
    await expect(page.locator("#food-search")).not.toBeFocused();
  });

  test(`raw food and meal ingredients: Enter does the same (${look})`, async ({ page }) => {
    await openSearch(page, dark);
    await page.getByTestId("search-action-meal").tap();
    await page.getByTestId("custom-meal-choose-ingredients").tap();
    await page.getByTestId("custom-meal-add-ingredient").tap();
    const results = page.locator(".mike-ing-results");
    expect(await results.evaluate(el => getComputedStyle(el).transitionTimingFunction)).toBe("cubic-bezier(0.65, 0, 0.35, 1)");
    await enterShowsAll(page, page.locator(".mike-ing-search"), page.locator(".mike-ing-result"), 12, "rice", `ingredient-${look}`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("custom-meal-sheet")).toHaveCount(0);

    await page.getByTestId("search-action-food").tap();
    await page.getByTestId("custom-raw-start").tap();
    await page.waitForTimeout(600);
    await enterShowsAll(page, page.locator(".raw-picker-search"), page.locator(".raw-picker-result"), 30, "rice", `raw-${look}`);
  });
}
