import { expect, test, type Page } from "@playwright/test";

/* Owner feedback 2026-12-04: the Log sheet is an explicit multi-add flow.
 *  - the meal is a dropdown, not a chip row
 *  - each "Recently logged" row has a + beside its kcal; tapping adds it
 *  - the footer counts "1 selected", "2 selected", and Log logs the batch
 *  - no Selected / Change portion / Save portion state on Recent rows */

test.use({ timezoneId: "America/Denver" });

const FIXED_TIME = new Date("2026-11-16T19:00:00.000Z"); // 12:00 America/Denver
const YESTERDAY = "2026-11-15";
const OATS = "usda-173904";
const BANANA = "usda-173944";
const RICE = "usda-169704";

const DIARY = [
  { id: "r1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 },
  { id: "r2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "snacks", addedAt: 2 },
];
const SAVED = [{ id: "s1", foodId: RICE, grams: 150, name: "Brown rice, cooked", savedAt: 5 }];

async function seedAndOpenLog(page: Page, saved = SAVED) {
  await page.clock.setFixedTime(FIXED_TIME);
  // A navigator.vibrate probe: the web fallback for the pick haptic.
  await page.addInitScript(() => {
    (window as unknown as { __vibes: number[] }).__vibes = [];
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pattern: number) => {
        (window as unknown as { __vibes: number[] }).__vibes.push(pattern);
        return true;
      },
    });
    if (localStorage.getItem("bloom:v1")) return;
  });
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
    { diary: DIARY, savedPortions: saved },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByTestId("ms-add-button").click();
  await expect(commit(page)).toBeVisible();
}

// The Log sheet's own footer; the commit bar is mounted once per layout.
const footer = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commit = (page: Page) => footer(page).getByTestId("quick-log-commit");
const summary = (page: Page) => footer(page).getByTestId("quick-log-summary");
const vibes = (page: Page) => page.evaluate(() => (window as unknown as { __vibes: number[] }).__vibes.length);
const storedDiary = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { foodId: string; meal: string; date: string }[]);

test("the Log sheet opens with nothing selected and a meal dropdown instead of chips", async ({ page }) => {
  await seedAndOpenLog(page);
  await expect(commit(page)).toBeDisabled();
  await expect(summary(page)).toHaveCount(0);
  const select = page.getByTestId("ql-meal-select");
  await expect(select).toBeVisible();
  await expect(select).toHaveAttribute("role", "combobox");
  // The old chip row is gone.
  await expect(page.locator(".ql-meal-chips")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Breakfast", exact: true })).toHaveCount(0);
});

test("Recent rows have a + and no Selected, Change portion or Save portion state", async ({ page }) => {
  await seedAndOpenLog(page);
  const oats = page.locator(".ql-row").filter({ hasText: "Rolled oats" });
  await expect(oats.getByRole("button", { name: "Add Rolled oats, dry" })).toBeVisible();
  await oats.getByRole("button", { name: "Add Rolled oats, dry" }).click();
  await expect(oats.getByRole("button", { name: "Remove Rolled oats, dry" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Selected", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change portion" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save portion" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Saved portion" })).toHaveCount(0);
});

test("adding two rows counts 1 then 2 selected, buzzes on each add, and logs both on confirm", async ({ page }) => {
  await seedAndOpenLog(page);
  expect(await vibes(page)).toBe(0);

  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await expect(summary(page)).toHaveText("1 selected");
  expect(await vibes(page)).toBe(1);

  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await expect(summary(page)).toHaveText("2 selected");
  expect(await vibes(page)).toBe(2);

  await expect(commit(page)).toBeEnabled();
  await expect(commit(page)).toHaveText("Log to breakfast");
  await commit(page).click();

  await expect(footer(page)).toHaveCount(0);
  const diary = await storedDiary(page);
  const added = diary.filter((e) => e.date === "2026-11-16");
  expect(added.map((e) => e.foodId).sort()).toEqual([BANANA, OATS].sort());
  expect(added.every((e) => e.meal === "breakfast")).toBe(true);
  // Source rows are untouched and nothing was logged twice.
  expect(diary).toHaveLength(4);
});

test("tapping an added row's check takes it back out and the count follows", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await expect(summary(page)).toHaveText("2 selected");
  await page.getByRole("button", { name: "Remove Banana" }).first().click();
  await expect(summary(page)).toHaveText("1 selected");
  await page.getByRole("button", { name: "Remove Rolled oats, dry" }).first().click();
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toBeDisabled();
});

test("picks from Recent and Saved log together, and switching tabs keeps the count", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await page.getByRole("tab", { name: "Saved" }).click();
  await expect(summary(page)).toHaveText("1 selected");
  await page.getByRole("button", { name: "Add Brown rice, cooked" }).click();
  await expect(summary(page)).toHaveText("2 selected");
  await page.getByRole("tab", { name: "Recent" }).click();
  await expect(summary(page)).toHaveText("2 selected");

  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  const added = (await storedDiary(page)).filter((e) => e.date === "2026-11-16");
  expect(added.map((e) => e.foodId).sort()).toEqual([OATS, RICE].sort());
});

test("a saved row still manages its portion without adding it", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("tab", { name: "Saved" }).click();
  await page.getByRole("button", { name: /Brown rice, cooked, manage saved portion/ }).click();
  await expect(page.getByRole("button", { name: "Change portion" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove saved" })).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toBeDisabled();
});

test("a repeated meal is added from its + and counts the foods it will log", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("tab", { name: "Meals" }).click();
  await page.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(summary(page)).toHaveText("1 selected");
  await page.getByRole("tab", { name: "Recent" }).click();
  // The oats in that meal are already covered: the Recent row reads as included.
  await expect(page.getByRole("button", { name: "Rolled oats, dry is already selected" }).first()).toBeDisabled();
});

test("choosing a meal in the dropdown changes the destination and keeps the picks", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await page.getByTestId("ql-meal-select").click();
  await page.getByRole("option", { name: "Dinner" }).click();

  await expect(page.getByTestId("ql-meal-select")).toHaveAttribute("data-value", "dinner");
  await expect(page.getByRole("heading", { name: "Log to Dinner" })).toBeVisible();
  await expect(commit(page)).toHaveText("Log to dinner");
  await expect(summary(page)).toHaveText("1 selected");

  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  const added = (await storedDiary(page)).filter((e) => e.date === "2026-11-16");
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ foodId: BANANA, meal: "dinner" });
});

test("reopening the Log sheet after a save starts empty again", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  await page.getByTestId("ms-add-button").click();
  await expect(commit(page)).toBeDisabled();
  await expect(summary(page)).toHaveCount(0);
});

test("the footer keeps space between 'N selected' and the Log button, and scrolled rows clear it", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await expect(summary(page)).toHaveText("1 selected");
  const gap = await page.evaluate(() => {
    const footer = document.querySelector('[data-testid="mike-add-sheet-footer"]')!;
    const line = footer.querySelector('[data-testid="quick-log-summary"]')!.getBoundingClientRect();
    const button = footer.querySelector('[data-testid="quick-log-commit"]')!.getBoundingClientRect();
    return button.top - line.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(8);

  // A heading or row scrolled to the bottom of the list stops 28 pt above the footer's top edge
  // (scroll-padding), clear of the footer's fade.
  const clearance = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>(".mike-add-sheet-scroll")!;
    const label = [...document.querySelectorAll<HTMLElement>(".ql-list-label")].find((el) => el.textContent === "Recently logged")!;
    label.scrollIntoView({ block: "end" });
    return scroll.getBoundingClientRect().bottom - label.getBoundingClientRect().bottom;
  });
  expect(clearance).toBeGreaterThanOrEqual(27.5);
  // The footer's top edge fades into the canvas instead of cutting the rows on a line.
  const fade = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector(".mike-add-sheet-footer")!, "::before");
    return { height: cs.height, image: cs.backgroundImage };
  });
  expect(fade.height).toBe("20px");
  expect(fade.image).toContain("linear-gradient");
});
