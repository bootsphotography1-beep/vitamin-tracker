import { expect, test, type Page } from "@playwright/test";

/* Owner feedback 2026-12-04 (AC7, AC8):
 *  - a star on a food row keeps it in a persisted Favourites list in the Log sheet
 *  - every food row (Quick Log, search results, Today meals) leads with a food icon */

test.use({ timezoneId: "America/Denver" });

const FIXED_TIME = new Date("2026-11-16T19:00:00.000Z"); // 12:00 America/Denver
const TODAY = "2026-11-16";
const YESTERDAY = "2026-11-15";
const OATS = "usda-173904";
const BANANA = "usda-173944";
const RICE = "usda-169704";
const OATMEAL = "usda-173905"; // never logged: starred from search only

const DIARY = [
  { id: "r1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 },
  { id: "r2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "snacks", addedAt: 2 },
  { id: "t1", date: TODAY, foodId: RICE, grams: 150, name: "Brown rice, cooked", meal: "lunch", addedAt: 10 },
];
const SAVED = [{ id: "s1", foodId: RICE, grams: 150, name: "Brown rice, cooked", savedAt: 5 }];

/** A returning user (onboarding finished) with a real diary, on Today. */
async function seed(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
  await page.goto("/");
  await page.evaluate(
    ({ diary, savedPortions }) => {
      localStorage.clear();
      localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary,
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions,
          firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        }),
      );
    },
    { diary: DIARY, savedPortions: SAVED },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
}

async function openLog(page: Page) {
  await page.getByTestId("ms-add-button").click();
  await expect(commit(page)).toBeVisible();
}

const footer = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commit = (page: Page) => footer(page).getByTestId("quick-log-commit");
const summary = (page: Page) => footer(page).getByTestId("quick-log-summary");
const recentRow = (page: Page, text: string) => page.locator(".ql-list .ql-row").filter({ hasText: text });
const favouritesList = (page: Page) => page.getByTestId("ql-favourites");
const storedFavourites = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("mike:favourite-foods:v1") ?? "[]") as { foodId: string }[]);
const storedDiary = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { foodId: string; meal: string; date: string }[]);

test("starring a Recent row keeps it out of the batch, lists it under Favourites, and un-starring removes it", async ({ page }) => {
  await seed(page);
  await openLog(page);

  const star = recentRow(page, "Rolled oats").getByRole("button", { name: "Favourite Rolled oats, dry" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  // Starring is not adding: nothing is selected and nothing can be logged yet.
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toBeDisabled();

  await page.getByRole("tab", { name: "Favourites" }).click();
  await expect(page.getByRole("tab", { name: "Favourites" })).toHaveAttribute("aria-selected", "true");
  const row = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Rolled oats, dry");
  await expect(row).toContainText("40 g · last portion");

  await row.getByRole("button", { name: "Favourite Rolled oats, dry" }).click();
  await expect(favouritesList(page)).toHaveCount(0);
  await expect(page.getByText("No favourites yet")).toBeVisible();
  expect(await storedFavourites(page)).toEqual([]);
});

test("favourites survive a reload and log through the normal Quick Log batch", async ({ page }) => {
  await seed(page);
  await openLog(page);
  await recentRow(page, "Rolled oats").getByRole("button", { name: "Favourite Rolled oats, dry" }).click();
  await recentRow(page, "Banana").getByRole("button", { name: "Favourite Banana" }).click();
  expect((await storedFavourites(page)).map((f) => f.foodId).sort()).toEqual([BANANA, OATS].sort());

  await page.reload();
  await openLog(page);
  await page.getByRole("tab", { name: "Favourites" }).click();
  const rows = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(rows).toHaveCount(2);
  // Newest star first.
  await expect(rows.first()).toContainText("Banana");

  await favouritesList(page).getByRole("button", { name: "Add Rolled oats, dry" }).click();
  await expect(summary(page)).toHaveText("1 selected");
  await expect(commit(page)).toBeEnabled();
  await expect(commit(page)).toHaveText("Log to breakfast");
  // The same portion on the Recent list is the very same pick: it reads as added.
  await page.getByRole("tab", { name: "Recent" }).click();
  await expect(recentRow(page, "Rolled oats").getByRole("button", { name: "Remove Rolled oats, dry" })).toHaveAttribute("aria-pressed", "true");
  await expect(summary(page)).toHaveText("1 selected");

  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  const added = (await storedDiary(page)).filter((e) => e.date === TODAY && e.foodId === OATS);
  expect(added).toHaveLength(1);
  expect(added[0].meal).toBe("breakfast");
  // The favourites themselves are untouched by logging.
  expect((await storedFavourites(page)).map((f) => f.foodId).sort()).toEqual([BANANA, OATS].sort());
});

test("a food starred in search resolves after reload and opens its portion page, never a guessed amount", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("Oatmeal");
  const result = page.locator(`[data-result-row="${OATMEAL}"]`);
  await expect(result).toBeVisible();
  await expect(result.locator(".food-row-icon")).toBeVisible();

  const star = page.getByRole("button", { name: /^Favourite Oatmeal, cooked with water/ });
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  // The star is its own control: the row did not open its portion page.
  await expect(page.getByTestId("portion")).toHaveCount(0);
  expect((await storedFavourites(page)).map((f) => f.foodId)).toEqual([OATMEAL]);

  await page.reload();
  await openLog(page);
  await page.getByRole("tab", { name: "Favourites" }).click();
  const row = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Oatmeal, cooked with water");
  await expect(row).toContainText("Choose an amount");
  await expect(row).not.toContainText("no longer available");

  await row.getByRole("button", { name: /^Choose amount for Oatmeal/ }).click();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
});

test("every Quick Log list leads each food with an icon and offers a star", async ({ page }) => {
  await seed(page);
  await openLog(page);

  // Usuals (breakfast) and Recently logged.
  const usual = page.locator(".ql-usual-row").filter({ hasText: "Rolled oats" });
  await expect(usual.locator(".food-row-icon")).toHaveAttribute("data-food-icon", "grain");
  await expect(usual.getByRole("button", { name: "Favourite Rolled oats, dry" })).toBeVisible();

  const recents = page.locator(".ql-list .ql-row");
  const count = await recents.count();
  expect(count).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < count; i++) {
    await expect(recents.nth(i).locator(".food-row-icon")).toHaveCount(1);
    await expect(recents.nth(i).getByTestId("food-star")).toHaveCount(1);
  }
  await expect(recentRow(page, "Banana").locator(".food-row-icon")).toHaveAttribute("data-food-icon", "fruit");

  // Saved. The star is separate from the row's manage button.
  await page.getByRole("tab", { name: "Saved" }).click();
  const saved = recentRow(page, "Brown rice");
  await expect(saved.locator(".food-row-icon")).toHaveAttribute("data-food-icon", "grain");
  await saved.getByRole("button", { name: "Favourite Brown rice, cooked" }).click();
  await expect(saved.getByRole("button", { name: /manage saved portion/ })).toHaveAttribute("aria-expanded", "false");
  await expect(summary(page)).toHaveCount(0);

  // Meals: every food inside a past meal.
  await page.getByRole("tab", { name: "Meals" }).click();
  const items = page.locator(".ql-meal-item");
  const itemCount = await items.count();
  expect(itemCount).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < itemCount; i++) {
    await expect(items.nth(i).locator(".food-row-icon")).toHaveCount(1);
    await expect(items.nth(i).getByTestId("food-star")).toHaveCount(1);
  }
  await items.filter({ hasText: "Banana" }).getByRole("button", { name: "Favourite Banana" }).click();
  await expect(summary(page)).toHaveCount(0);

  // Favourites list: its own rows lead with icons too.
  await page.getByRole("tab", { name: "Favourites" }).click();
  const favs = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(favs).toHaveCount(2);
  for (let i = 0; i < 2; i++) await expect(favs.nth(i).locator(".food-row-icon")).toHaveCount(1);
});

test("search results lead with an icon and a star that does not open the row", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const rows = page.locator(".food-search-results .search-result-wrap");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  expect(total).toBeGreaterThan(0);
  for (let i = 0; i < Math.min(total, 5); i++) {
    await expect(rows.nth(i).locator(".food-row.search-result .food-row-icon")).toHaveCount(1);
    await expect(rows.nth(i).getByTestId("food-star")).toHaveCount(1);
  }
  // A tap on the row itself still opens its portion page (gesture unchanged).
  await rows.first().locator(".food-row.search-result").click();
  await expect(page.getByTestId("portion")).toBeVisible();
});

test("Today meal rows lead with an icon, and their star favourites without opening the row", async ({ page }) => {
  await seed(page);
  const meals = page.getByTestId("today-meals");
  const row = meals.locator(".mike-food-row-wrap").filter({ hasText: "Brown rice" });
  await expect(row).toHaveCount(1);
  await expect(row.locator(".mike-food-row .food-row-icon")).toHaveAttribute("data-food-icon", "grain");

  const star = row.getByRole("button", { name: "Favourite Brown rice, cooked" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("portion")).toHaveCount(0);
  expect((await storedFavourites(page)).map((f) => f.foodId)).toEqual([RICE]);

  await openLog(page);
  await page.getByRole("tab", { name: "Favourites" }).click();
  await expect(favouritesList(page).getByTestId("ql-favourite-row")).toContainText("Brown rice, cooked");
});
