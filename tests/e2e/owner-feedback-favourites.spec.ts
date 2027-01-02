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

/** Opens the Log sheet. Nothing is picked yet, so the sticky bar is not up; the context pill is the ready signal. */
async function openLog(page: Page) {
  await page.getByTestId("ms-add-button").click();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
}

const footer = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commit = (page: Page) => footer(page).getByTestId("quick-log-commit");
const summary = (page: Page) => footer(page).getByTestId("quick-log-summary");
/** One of the list filter chips: All, Favourites or Meals. */
const chip = (page: Page, name: string) => page.getByRole("group", { name: "Filter list" }).getByRole("button", { name, exact: true });
const recentRow = (page: Page, text: string) => page.locator(".qla-list .ql-row").filter({ hasText: text });
/** A food inside a past meal card (the Meals chip). */
const mealFood = (page: Page, text: string) => page.locator(".ql-meal-item").filter({ hasText: text });
const favouritesList = (page: Page) => page.getByTestId("ql-favourites");
const storedFavourites = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("mike:favourite-foods:v1") ?? "[]") as { foodId: string }[]);
const storedDiary = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { foodId: string; meal: string; date: string }[]);

test("starring a food from a past meal keeps it out of the batch, lists it under Favourites, and un-starring removes it", async ({ page }) => {
  await seed(page);
  await openLog(page);

  // Stars on the Meals chip: starring here never adds the food to the batch (see the All test below for All rows).
  await chip(page, "Meals").click();
  const star = mealFood(page, "Rolled oats").getByRole("button", { name: "Favourite Rolled oats, dry" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  // Starring is not adding: nothing is selected, so there is no commit bar and nothing can be logged yet.
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toHaveCount(0);

  await chip(page, "Favourites").click();
  await expect(chip(page, "Favourites")).toHaveAttribute("aria-pressed", "true");
  const row = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Rolled oats, dry");
  await expect(row).toContainText(/40 g · \d+ kcal · last portion/);

  await row.getByRole("button", { name: "Favourite Rolled oats, dry" }).click();
  await expect(favouritesList(page)).toHaveCount(0);
  await expect(page.getByText("No favourites yet")).toBeVisible();
  expect(await storedFavourites(page)).toEqual([]);
});

test("starring from All keeps the food out of the batch, lists it under Favourites, and un-starring from All removes it", async ({ page }) => {
  await seed(page);
  await openLog(page);

  const oats = recentRow(page, "Rolled oats");
  const star = oats.getByTestId("food-star");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  // Starring is not adding: the row stays unpicked, and no commit bar appears.
  await expect(oats.getByRole("button", { name: "Add Rolled oats, dry" })).toHaveAttribute("aria-pressed", "false");
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toHaveCount(0);

  await chip(page, "Favourites").click();
  const row = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Rolled oats, dry");

  await chip(page, "All").click();
  await recentRow(page, "Rolled oats").getByTestId("food-star").click();
  await expect(recentRow(page, "Rolled oats").getByTestId("food-star")).toHaveAttribute("aria-pressed", "false");
  expect(await storedFavourites(page)).toEqual([]);
});

test("favourites survive a reload and log through the normal Quick Log batch", async ({ page }) => {
  await seed(page);
  await openLog(page);
  await chip(page, "Meals").click();
  await mealFood(page, "Rolled oats").getByRole("button", { name: "Favourite Rolled oats, dry" }).click();
  await mealFood(page, "Banana").getByRole("button", { name: "Favourite Banana" }).click();
  expect((await storedFavourites(page)).map((f) => f.foodId).sort()).toEqual([BANANA, OATS].sort());

  await page.reload();
  await openLog(page);
  await chip(page, "Favourites").click();
  const rows = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(rows).toHaveCount(2);
  // Newest star first.
  await expect(rows.first()).toContainText("Banana");

  await favouritesList(page).getByRole("button", { name: "Add Rolled oats, dry" }).click();
  await expect(summary(page)).toHaveText("Breakfast · Today");
  await expect(commit(page)).toBeEnabled();
  await expect(commit(page)).toHaveText("Log 1 food");
  // The same portion on the All list is the very same pick: it reads as added.
  await chip(page, "All").click();
  await expect(recentRow(page, "Rolled oats").getByRole("button", { name: "Remove Rolled oats, dry" })).toHaveAttribute("aria-pressed", "true");
  await expect(summary(page)).toHaveText("Breakfast · Today");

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
  await page.getByTestId("log-menu-search").click();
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
  await chip(page, "Favourites").click();
  const row = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Oatmeal, cooked with water");
  await expect(row).toContainText("Choose an amount");
  await expect(row).not.toContainText("no longer available");

  await row.getByRole("button", { name: /^Choose amount for Oatmeal/ }).click();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
});

test("every food in a past meal leads with an icon and a star, and starring it does not add it", async ({ page }) => {
  await seed(page);
  await openLog(page);

  // Meals: every food inside a past meal.
  await chip(page, "Meals").click();
  const items = page.locator(".ql-meal-item");
  const itemCount = await items.count();
  expect(itemCount).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < itemCount; i++) {
    await expect(items.nth(i).locator(".food-row-icon")).toHaveCount(1);
    await expect(items.nth(i).getByTestId("food-star")).toHaveCount(1);
  }
  await items.filter({ hasText: "Banana" }).getByRole("button", { name: "Favourite Banana" }).click();
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toHaveCount(0);
});

// Owner feedback 2026-12-04 (AC7/AC8): every Quick Log food row leads with a food icon and carries a star.
test("All rows lead each food with a food icon and offer a star (owner feedback AC7/AC8)", async ({ page }) => {
  await seed(page);
  await openLog(page);

  const recents = page.locator(".qla-list .ql-row");
  const count = await recents.count();
  expect(count).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < count; i++) {
    await expect(recents.nth(i).locator(".food-row-icon")).toHaveCount(1);
    await expect(recents.nth(i).getByTestId("food-star")).toHaveCount(1);
  }
  await expect(recentRow(page, "Banana").locator(".food-row-icon")).toHaveAttribute("data-food-icon", "fruit");
});

// Same owner feedback (AC8) for the Favourites list. Starred from the Meals chip.
test("Favourites rows lead each food with a food icon (owner feedback AC8)", async ({ page }) => {
  await seed(page);
  await openLog(page);
  await chip(page, "Meals").click();
  await mealFood(page, "Banana").getByRole("button", { name: "Favourite Banana" }).click();

  await chip(page, "Favourites").click();
  const favs = favouritesList(page).getByTestId("ql-favourite-row");
  await expect(favs).toHaveCount(1);
  await expect(favs.first().locator(".food-row-icon")).toHaveCount(1);
});

test("search results lead with an icon and a star that does not open the row", async ({ page }) => {
  await seed(page);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).click();
  await page.getByTestId("log-menu-search").click();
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
  await chip(page, "Favourites").click();
  await expect(favouritesList(page).getByTestId("ql-favourite-row")).toContainText("Brown rice, cooked");
});
