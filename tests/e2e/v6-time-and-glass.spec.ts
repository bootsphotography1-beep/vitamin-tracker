import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* v6 addendum evidence: borderless floating glass, the meal-aware prompt and
 * the P1/P2 corrections.
 *
 * Every run writes to its OWN directory under
 * `test-results/v6/time-and-glass/runs/<spec>/<run-id>/`, so a rerun can
 * never overwrite accepted evidence. */
const VER = runDir("addendum", "test-results/v6/time-and-glass/runs");

const PHONE = { width: 390, height: 844 };

const FIXED_TIME = new Date("2026-11-16T13:00:00.000Z"); // 06:00 America/Denver
const TODAY = "2026-11-16";
const YESTERDAY = "2026-11-15";

const OATS = "usda-173904";
const BANANA = "usda-173944";
const RICE = "usda-169704";

const MOTION_FREEZE =
  "*, *::before, *::after { transition: none !important; animation: none !important; }";

test.use({ timezoneId: "America/Denver" });

interface SeedEntry {
  id: string;
  date: string;
  foodId: string;
  grams: number;
  name: string;
  meal: "breakfast" | "lunch" | "dinner" | "snacks";
  addedAt: number;
}

interface SeedPortion {
  id: string;
  foodId: string;
  grams: number;
  name: string;
  savedAt: number;
}

async function seed(
  page: Page,
  payload: { diary?: SeedEntry[]; savedPortions?: SeedPortion[]; returning?: boolean } = {},
) {
  await page.evaluate((p) => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: p.diary ?? [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: p.savedPortions ?? [],
        // A returning user has finished the first-meal walkthrough, so the
        // Diary and its Log sheet are on screen straight away.
        ...(p.returning
          ? { firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } }
          : {}),
      }),
    );
  }, payload);
  await page.reload();
  await page.addStyleTag({ content: MOTION_FREEZE });
}

async function openApp(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
  await page.goto("/");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.addStyleTag({ content: MOTION_FREEZE });
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
      ),
  );
  await page.waitForTimeout(200);
}

async function capture(page: Page, name: string) {
  await settle(page);
  await page.screenshot({ path: `${VER}/${name}.png`, animations: "disabled" });
}

const mainAction = (page: Page) => page.getByTestId("quick-log-open");
// The Log sheet's own footer; the commit bar is mounted once per layout.
const logFooter = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commitAction = (page: Page) => logFooter(page).getByTestId("quick-log-commit");
const openLogSheet = async (page: Page) => {
  await page.getByTestId("ms-add-button").click();
  await expect(commitAction(page)).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("addendum: the diary prompt reflects the time of day", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [
      { id: "d1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 },
      { id: "d2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "snacks", addedAt: 2 },
    ],
  });

  // 06:00 local is inside the breakfast window.
  await expect(page.getByText("Breakfast is logged")).toBeVisible();
  await expect(page.getByText("Add any other foods you had with this meal.")).toBeVisible();
  await expect(page.getByText("Based on local time · Change")).toBeVisible();
  await expect(mainAction(page)).toHaveText("Add to breakfast");

  await capture(page, "addendum-diary-prompt-light");
});

test("addendum: a historical date is neutral and never becomes today", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [{ id: "d1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 }],
  });

  // Walk back one day. The prompt must go neutral and must not say "today".
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByText("On your own rhythm")).toBeVisible();
  await expect(page.getByText("Logging to another day. Choose the meal and log what you ate.")).toBeVisible();
  await expect(mainAction(page)).toHaveText("Log food");
  await expect(page.getByText("Log breakfast")).toHaveCount(0);

  await capture(page, "addendum-historical-neutral-light");
});

test("addendum: the inline action and the dock reserve their own space", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: Array.from({ length: 8 }, (_, i) => ({
      id: `d${i}`,
      date: TODAY,
      foodId: i % 2 === 0 ? OATS : BANANA,
      grams: i % 2 === 0 ? 40 : 118,
      name: i % 2 === 0 ? "Rolled oats, dry" : "Banana",
      meal: "breakfast" as const,
      addedAt: i + 1,
    })),
  });

  const dock = page.locator(".bottom-nav");
  const action = mainAction(page);
  const dockBox = await dock.boundingBox();
  const actionBox = await action.boundingBox();
  const dateBox = await page.locator(".date-row").boundingBox();
  expect(dockBox).not.toBeNull();
  expect(actionBox).not.toBeNull();

  // The dock keeps its borderless frosted glass.
  const dockStyle = await dock.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      borderWidths: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
      outlineStyle: s.outlineStyle,
      backdrop: s.backdropFilter || s.webkitBackdropFilter || "none",
    };
  });
  expect(dockStyle.borderWidths).toEqual(["0px", "0px", "0px", "0px"]);
  expect(dockStyle.outlineStyle === "none").toBe(true);
  expect(dockStyle.backdrop).toContain("blur");

  // The action is the existing lime primary button in the content, directly
  // after the date — not a second floating capsule in the footer.
  const actionStyle = await action.evaluate((el) => {
    const s = getComputedStyle(el);
    return { background: s.backgroundColor, border: s.borderTopWidth };
  });
  expect(actionStyle.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(actionStyle.border).toBe("0px");
  expect(actionBox!.width).toBeCloseTo(350, 0);
  expect(actionBox!.height).toBeGreaterThanOrEqual(44);
  expect(actionBox!.y).toBeGreaterThanOrEqual(dateBox!.y + dateBox!.height);
  await expect(page.locator(".phone-bottom").getByTestId("quick-log-open")).toHaveCount(0);

  // Scroll content and dock keep separate bounds.
  const scroller = page.locator(".scroll-viewport");
  const viewportBox = (await scroller.boundingBox())!;
  expect(viewportBox.y + viewportBox.height).toBeLessThanOrEqual(dockBox!.y + 0.5);
  expect(dockBox!.y).toBeGreaterThan(actionBox!.y);
  await expect(page.getByRole("button", { name: "Add food to Snacks" })).toBeVisible();

  await capture(page, "addendum-footer-light");
});

test("addendum: the page is visible around the floating dock", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: Array.from({ length: 8 }, (_, i) => ({
      id: `d${i}`,
      date: TODAY,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast" as const,
      addedAt: i + 1,
    })),
  });
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    vp.scrollTop = vp.scrollHeight;
  });
  await settle(page);

  // The dock capsule is narrower than the viewport, so the space beside it is
  // the page, not an opaque full-width backing plate.
  const dockBox = (await page.locator(".bottom-nav").boundingBox())!;
  expect(dockBox.width).toBeLessThan(PHONE.width);
  const shellBg = await page.locator(".phone-shell").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(shellBg).not.toBe("rgba(0, 0, 0, 0)");

  // The action scrolls with the content rather than floating in the footer.
  await expect(mainAction(page)).toBeVisible();
  await expect(page.locator(".phone-bottom").getByTestId("quick-log-open")).toHaveCount(0);

  await capture(page, "addendum-glass-around-light");
});

test("addendum: the same glass in dark mode", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await seed(page, {
    diary: Array.from({ length: 6 }, (_, i) => ({
      id: `d${i}`,
      date: TODAY,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast" as const,
      addedAt: i + 1,
    })),
  });
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    vp.scrollTop = vp.scrollHeight;
  });

  const dockStyle = await page.locator(".bottom-nav").evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderTopWidth, backdrop: s.backdropFilter };
  });
  expect(dockStyle.border).toBe("0px");
  expect(dockStyle.backdrop).toContain("blur");
  expect(dockStyle.bg).not.toBe("rgba(0, 0, 0, 0)");

  await capture(page, "addendum-glass-dark");
});

test("P2: the Saved tab adds a portion with its + and the commit matches it", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    returning: true,
    diary: [{ id: "d1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 }],
    savedPortions: [
      { id: "s1", foodId: RICE, grams: 150, name: "Brown rice, cooked", savedAt: 5 },
    ],
  });

  await openLogSheet(page);
  // Nothing is preselected, on any tab.
  await expect(commitAction(page)).toBeDisabled();
  await page.getByRole("tab", { name: "Saved" }).click();
  await expect(commitAction(page)).toBeDisabled();

  // The row adds with its own +; managing the portion is a separate control.
  const savedRow = page.locator(".ql-row").filter({ hasText: "Brown rice" });
  await expect(savedRow.getByRole("button", { name: "Change portion" })).toHaveCount(0);
  await savedRow.getByRole("button", { name: "Add Brown rice, cooked" }).click();
  await expect(savedRow.getByRole("button", { name: "Remove Brown rice, cooked" })).toHaveAttribute("aria-pressed", "true");
  await savedRow.getByRole("button", { name: /manage saved portion/ }).click();
  await expect(savedRow.getByRole("button", { name: "Change portion" })).toBeVisible();
  await expect(savedRow.getByRole("button", { name: "Remove saved" })).toBeVisible();

  // The commit names the destination, and the footer counts the same batch.
  await expect(commitAction(page)).toHaveText("Log to breakfast");
  await expect(logFooter(page).getByTestId("quick-log-summary")).toHaveText("1 selected");

  await capture(page, "addendum-saved-added-light");
});

test("P2: the Meals tab adds the visible meal group with its +", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    returning: true,
    diary: [
      { id: "m1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
      { id: "m2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "breakfast", addedAt: 2 },
    ],
  });

  await openLogSheet(page);
  await page.getByRole("tab", { name: "Meals" }).click();

  const card = page.locator(".ql-meal").first();
  await expect(card).not.toHaveClass(/ql-row-added/);
  await expect(commitAction(page)).toBeDisabled();
  await card.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(card).toHaveClass(/ql-row-added/);
  await expect(commitAction(page)).toHaveText("Log meal to breakfast");
  await expect(logFooter(page).getByTestId("quick-log-summary")).toHaveText("2 selected");

  // The meal preview shows every food and its grams.
  await expect(card).toContainText("Rolled oats");
  await expect(card).toContainText("40 g");
  await expect(card).toContainText("Banana");
  await expect(card).toContainText("118 g");

  await capture(page, "addendum-meal-added-light");
});

test("P2: the added meal group in dark mode", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await seed(page, {
    returning: true,
    diary: [
      { id: "m1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
      { id: "m2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "breakfast", addedAt: 2 },
    ],
  });
  await openLogSheet(page);
  await page.getByRole("tab", { name: "Meals" }).click();
  await page.locator(".ql-meal").first().getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(page.locator(".ql-meal").first()).toHaveClass(/ql-row-added/);
  await expect(commitAction(page)).toHaveText("Log meal to breakfast");
  await capture(page, "addendum-meal-added-dark");
});

test("P1: focusing a numeric field keeps the in-app top visible and the action reachable", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [{ id: "d1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 }],
  });

  // The wordmark sits below the system status area, with no filled header.
  const header = await page.locator(".app-header").boundingBox();
  expect(header!.y).toBeCloseTo(0, 0);
  const chrome = await page.locator(".app-header").evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderBottomWidth };
  });
  expect(chrome.bg).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(chrome.border).toBe("0px");

  // Open the portion editor for the logged food.
  await page.getByRole("button", { name: "Rolled oats, dry" }).first().click();
  await expect(page.getByText("How much did you have?")).toBeVisible();

  const amount = page.locator(".amount-grid .field-input").first();
  await amount.click();
  await amount.fill("45");
  await settle(page);

  // The root must not be translated: the wordmark is still in place.
  const afterFocus = await page.locator(".app-header").boundingBox();
  expect(afterFocus!.y).toBeCloseTo(header!.y, 0);
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBe(0);

  // The wordmark is still on screen, not under the status area.
  const wordmark = await page.locator(".app-title").boundingBox();
  expect(wordmark!.y).toBeGreaterThanOrEqual(0);
  expect(wordmark!.y + wordmark!.height).toBeLessThanOrEqual(header!.height + 0.5);

  // The final action is still reachable below the field.
  const add = page.locator(".btn-dominant");
  await expect(add).toBeVisible();
  const addBox = await add.boundingBox();
  expect(addBox!.y).toBeGreaterThan(0);

  await capture(page, "addendum-portion-focus-light");
});

test("P1: the search custom-food action stays reachable with the field focused", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page);
  await page.getByTestId("fm-do-this-later").click();

  await page.getByRole("button", { name: "Add food", exact: true }).first().click();
  const search = page.getByLabel("Search foods");
  await search.click();
  await search.fill("oat");
  await settle(page);

  // The root is not translated by the focus.
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBe(0);
  const header = await page.locator(".app-header").boundingBox();
  expect(header!.y).toBeCloseTo(0, 0);

  // The custom-food action is reachable by scrolling.
  const custom = page.getByRole("button", { name: "Create a custom food" });
  await custom.scrollIntoViewIfNeeded();
  await expect(custom).toBeVisible();

  await capture(page, "addendum-search-focus-light");
});
