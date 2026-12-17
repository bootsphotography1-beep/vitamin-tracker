import { expect, test, type Page } from "@playwright/test";

/* Owner feedback 2026-12-04 + Variant A "Search first" (owner, 2026-12-05): the Log sheet is an
 *  explicit multi-add flow.
 *  - the meal and day are one "Breakfast · Today" pill that opens a popover
 *  - each Recent row has a + beside it; tapping adds it
 *  - the sticky bar stays hidden until something is picked, then reads "Log N foods"
 *  - All / Favourites / Meals chips; saved portions are folded into All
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
  await page.getByTestId("log-menu-search").click();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
}

// The Log sheet's own footer; the commit bar is mounted once per layout.
const footer = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commit = (page: Page) => footer(page).getByTestId("quick-log-commit");
const summary = (page: Page) => footer(page).getByTestId("quick-log-summary");
const vibes = (page: Page) => page.evaluate(() => (window as unknown as { __vibes: number[] }).__vibes.length);
const storedDiary = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { foodId: string; meal: string; date: string }[]);

test("the Log sheet opens with nothing selected, no commit bar, and one meal and day pill", async ({ page }) => {
  await seedAndOpenLog(page);
  // Nothing picked: the sticky bar is hidden, and there is no duplicate "Search foods" button.
  await expect(commit(page)).toHaveCount(0);
  await expect(summary(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Search foods", exact: true })).toHaveCount(0);
  const pill = page.getByTestId("ql-context-pill");
  await expect(pill).toContainText("Breakfast");
  await expect(pill).toContainText("Today");
  // The old dropdown, chip row and four tabs are gone.
  await expect(page.getByTestId("ql-meal-select")).toHaveCount(0);
  await expect(page.locator(".ql-meal-chips")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  for (const name of ["All", "Favourites", "Meals"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Search foods, brands, recipes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan barcode" })).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Saved portion", exact: true })).toHaveCount(0);
});

test("adding two rows reads Log 1 food then Log 2 foods, buzzes on each add, and logs both on confirm", async ({ page }) => {
  await seedAndOpenLog(page);
  expect(await vibes(page)).toBe(0);

  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await expect(commit(page)).toHaveText("Log 1 food");
  await expect(summary(page)).toHaveText("Breakfast · Today");
  expect(await vibes(page)).toBe(1);

  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await expect(commit(page)).toHaveText("Log 2 foods");
  expect(await vibes(page)).toBe(2);

  await expect(commit(page)).toBeEnabled();
  await commit(page).click();

  await expect(footer(page)).toHaveCount(0);
  const diary = await storedDiary(page);
  const added = diary.filter((e) => e.date === "2026-11-16");
  expect(added.map((e) => e.foodId).sort()).toEqual([BANANA, OATS].sort());
  expect(added.every((e) => e.meal === "breakfast")).toBe(true);
  // Source rows are untouched and nothing was logged twice.
  expect(diary).toHaveLength(4);
});

test("tapping an added row's check takes it back out and the bar follows", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await expect(commit(page)).toHaveText("Log 2 foods");
  await page.getByRole("button", { name: "Remove Banana" }).first().click();
  await expect(commit(page)).toHaveText("Log 1 food");
  await page.getByRole("button", { name: "Remove Rolled oats, dry" }).first().click();
  // Back to nothing picked: the sticky bar goes away again.
  await expect(commit(page)).toHaveCount(0);
  await expect(summary(page)).toHaveCount(0);
});

test("picks from Recent and Saved log together from All, and switching chips keeps the count", async ({ page }) => {
  await seedAndOpenLog(page);
  // Saved portions are folded into All, tagged, with no separate Saved tab.
  await expect(page.locator(".ql-row").filter({ hasText: "Brown rice, cooked" }).getByText("Saved portion", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await page.getByRole("button", { name: "Add Brown rice, cooked" }).click();
  await expect(commit(page)).toHaveText("Log 2 foods");
  await page.getByRole("button", { name: "Meals", exact: true }).click();
  await expect(commit(page)).toHaveText("Log 2 foods");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(commit(page)).toHaveText("Log 2 foods");

  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  const added = (await storedDiary(page)).filter((e) => e.date === "2026-11-16");
  expect(added.map((e) => e.foodId).sort()).toEqual([OATS, RICE].sort());
});

test("a saved row still manages its portion without adding it", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: /Brown rice, cooked, manage saved portion/ }).click();
  await expect(page.getByRole("button", { name: "Change portion" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove saved" })).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await expect(commit(page)).toHaveCount(0);
});

test("a repeated meal is added from its + and counts the foods it will log", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Meals", exact: true }).click();
  await page.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(commit(page)).toHaveText("Log 1 food");
  await page.getByRole("button", { name: "All", exact: true }).click();
  // The oats in that meal are already covered: the Recent row reads as included.
  await expect(page.getByRole("button", { name: "Rolled oats, dry is already selected" }).first()).toBeDisabled();
});

test("choosing a meal in the pill's popover changes the destination and keeps the picks", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await page.getByTestId("ql-context-pill").click();
  const popover = page.getByRole("dialog", { name: "Meal and day" });
  await expect(popover).toBeVisible();
  await popover.getByRole("radio", { name: "Dinner" }).click();
  await expect(popover.getByRole("radio", { name: "Dinner" })).toHaveAttribute("aria-checked", "true");
  await popover.getByRole("button", { name: "Done" }).click();
  await expect(popover).toHaveCount(0);

  await expect(page.getByTestId("ql-context-pill")).toContainText("Dinner");
  await expect(page.getByRole("heading", { name: "Log to Dinner" })).toBeAttached();
  await expect(commit(page)).toHaveText("Log 1 food");
  await expect(summary(page)).toHaveText("Dinner · Today");

  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  const added = (await storedDiary(page)).filter((e) => e.date === "2026-11-16");
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ foodId: BANANA, meal: "dinner" });
});

test("the popover steps the day back and never into the future; Escape closes only the popover", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByTestId("ql-context-pill").click();
  const popover = page.getByRole("dialog", { name: "Meal and day" });
  await expect(popover.getByRole("button", { name: "Next day" })).toBeDisabled();
  await popover.getByRole("button", { name: "Previous day" }).click();
  await expect(popover.getByRole("button", { name: "Next day" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(page.getByTestId("mike-add-sheet")).toBeVisible();
  await expect(page.getByTestId("ql-context-pill")).toContainText("Yesterday");
  await expect(page.getByTestId("ql-context-pill")).toBeFocused();
});

test("Scan opens search with the scanner up, and a guest has no Ask Mike chat", async ({ page }) => {
  await seedAndOpenLog(page);
  // Guest: no Ask Mike chat, only the locked sign-up link.
  await expect(page.getByRole("button", { name: "Ask Mike instead" })).toHaveCount(0);
  await page.getByRole("button", { name: "Scan barcode" }).first().click();
  await expect(page.getByTestId("mike-add-sheet")).toHaveAttribute("data-sheet-route", "search");
});

test("a guest's Ask Mike link is locked and opens sign-up", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Sign up to ask Mike" }).click();
  await expect(page.getByTestId("mike-add-sheet")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /sign up|create/i }).first()).toBeVisible();
});

test("reopening the Log sheet after a save starts empty again", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Banana" }).first().click();
  await commit(page).click();
  await expect(footer(page)).toHaveCount(0);
  await page.getByTestId("ms-add-button").click();
  await page.getByTestId("log-menu-search").click();
  await expect(commit(page)).toHaveCount(0);
  await expect(summary(page)).toHaveCount(0);
});

test("the footer keeps space between 'N selected' and the Log button, and scrolled rows clear it", async ({ page }) => {
  await seedAndOpenLog(page);
  await page.getByRole("button", { name: "Add Rolled oats, dry" }).first().click();
  await expect(commit(page)).toHaveText("Log 1 food");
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
    const label = [...document.querySelectorAll<HTMLElement>(".qla-list-head")].find((el) => el.textContent === "Recent")!;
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
