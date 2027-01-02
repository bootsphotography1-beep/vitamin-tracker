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

/** A finished first run, so the welcome walkthrough never covers the diary.
 *  (The walkthrough no longer has a "Do this later" exit.) */
const FINISHED_FIRST_RUN = {
  onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
  draft: null,
  receipt: null,
};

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
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, payload);
  await page.reload();
  await page.addStyleTag({ content: MOTION_FREEZE });
}

async function openApp(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
  await page.addInitScript((firstRun) => {
    if (localStorage.getItem("bloom:v1") != null) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: firstRun,
    }));
    const claimedAt = new Date().toISOString();
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({
      variant: "claim", firstShownAt: claimedAt, dismissedAt: claimedAt, claimedAt,
    }));
  }, FINISHED_FIRST_RUN);
  await page.goto("/");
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

/** The dock "+" opens the quick-log sheet (Recent / Saved / Meals). */
const logOpen = (page: Page) => page.getByTestId("ms-add-button");
/** The commit bar in the open sheet. (The page footer keeps a copy under the
 *  sheet, so the sheet's own footer is the one the user can reach.) */
const sheetFooter = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const mainAction = (page: Page) => page.getByTestId("quick-log-open");
// The Log sheet's own footer; the commit bar is mounted once per layout.
const logFooter = (page: Page) => page.getByTestId("mike-add-sheet-footer");
const commitAction = (page: Page) => logFooter(page).getByTestId("quick-log-commit");
/** One of the list filter chips: All, Favourites or Meals. */
const chip = (page: Page, name: string) => page.getByRole("group", { name: "Filter list" }).getByRole("button", { name, exact: true });
// Nothing is picked yet, so the sticky bar is not up: the context pill is the ready signal.
const openLogSheet = async (page: Page) => {
  await page.getByTestId("ms-add-button").click();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("addendum: the dock keeps its own space beside the diary content", async ({ page }) => {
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
  const dockBox = await dock.boundingBox();
  expect(dockBox).not.toBeNull();

  // The dock keeps its frosted surface and a thin outline.
  const dockStyle = await dock.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      borderWidths: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
      outlineStyle: s.outlineStyle,
      backdrop: s.backdropFilter || s.webkitBackdropFilter || "none",
    };
  });
  expect(dockStyle.borderWidths).toEqual(["1px", "1px", "1px", "1px"]);
  expect(dockStyle.outlineStyle === "none").toBe(true);
  expect(dockStyle.backdrop).toContain("blur");

  // Scroll content and dock keep separate bounds.
  const scroller = page.locator(".scroll-viewport");
  await expect(scroller).toBeVisible();
  const viewportBox = (await scroller.boundingBox())!;
  expect(viewportBox.y + viewportBox.height).toBeLessThanOrEqual(dockBox!.y + 0.5);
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
  await expect(page.locator(".scroll-viewport")).toBeVisible();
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

  // The dock's "+" is the one floating control; the content scrolls beneath it.
  await expect(logOpen(page)).toBeVisible();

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
  await expect(page.locator(".scroll-viewport")).toBeVisible();
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    vp.scrollTop = vp.scrollHeight;
  });

  const dockStyle = await page.locator(".bottom-nav").evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderTopWidth, backdrop: s.backdropFilter };
  });
  expect(dockStyle.border).toBe("1px");
  expect(dockStyle.backdrop).toContain("blur");
  expect(dockStyle.bg).not.toBe("rgba(0, 0, 0, 0)");

  await capture(page, "addendum-glass-dark");
});

test("P2: a saved portion in All adds with its + and the commit matches it", async ({ page }) => {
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
  // Nothing is preselected, so there is no commit bar at all.
  await expect(commitAction(page)).toHaveCount(0);

  // Saved portions are folded into All (no Saved chip), tagged "Saved portion".
  const savedRow = page.locator(".ql-row").filter({ hasText: "Brown rice" });
  await expect(savedRow.getByText("Saved portion", { exact: true })).toBeVisible();
  // The row adds with its own +; managing the portion is a separate control.
  await expect(savedRow.getByRole("button", { name: "Change portion" })).toHaveCount(0);
  await savedRow.getByRole("button", { name: "Add Brown rice, cooked" }).click();
  await expect(savedRow.getByRole("button", { name: "Remove Brown rice, cooked" })).toHaveAttribute("aria-pressed", "true");
  await savedRow.getByRole("button", { name: /manage saved portion/ }).click();
  await expect(savedRow.getByRole("button", { name: "Change portion" })).toBeVisible();
  await expect(savedRow.getByRole("button", { name: "Remove saved" })).toBeVisible();

  // The commit counts the foods it will log, and the footer names the same destination.
  await expect(commitAction(page)).toHaveText("Log 1 food");
  await expect(logFooter(page).getByTestId("quick-log-summary")).toHaveText("Breakfast · Today");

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
  await chip(page, "Meals").click();

  const card = page.locator(".ql-meal").first();
  await expect(card).not.toHaveClass(/ql-row-added/);
  await expect(commitAction(page)).toHaveCount(0);
  await card.getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(card).toHaveClass(/ql-row-added/);
  // The commit counts the two foods in the meal; the footer names the destination.
  await expect(commitAction(page)).toHaveText("Log 2 foods");
  await expect(logFooter(page).getByTestId("quick-log-summary")).toHaveText("Breakfast · Today");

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
  await chip(page, "Meals").click();
  await page.locator(".ql-meal").first().getByRole("button", { name: /^Add Yesterday.s breakfast/ }).click();
  await expect(page.locator(".ql-meal").first()).toHaveClass(/ql-row-added/);
  await expect(commitAction(page)).toHaveText("Log 2 foods");
  await capture(page, "addendum-meal-added-dark");
});

/* The Quick Log sheet's day lives in the context pill ("Breakfast · Today"). Its
 * popover steps the day with Previous and Next arrows. The sheet is where a meal
 * is logged now, so the pill is the destination. */
const pill = (page: Page) => page.getByTestId("ql-context-pill");

test("addendum: a past day in the Quick Log sheet stays on that day and never becomes today", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [{ id: "d1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 }],
  });

  await logOpen(page).click();
  await expect(pill(page)).toContainText("Today");

  // Walk back one day in the pill's popover. The pill follows, and it never
  // quietly snaps back to today.
  await pill(page).click();
  const popover = page.getByRole("dialog", { name: "Meal and day" });
  await popover.getByRole("button", { name: "Previous day" }).click();
  await expect(popover.locator(".qla-day-label")).toContainText("Yesterday · ");
  await popover.getByRole("button", { name: "Done" }).click();
  await expect(pill(page)).toContainText("Yesterday");
  await expect(pill(page)).not.toContainText("Today");

  await capture(page, "addendum-quick-log-past-day-light");
});

// R6-WEB retired two `test.fail` markers that asserted the meal-context copy ("Logging to another day…" for a past day,
// "Based on local time · Change" for the sheet footer). That copy lived in the meal-context resolver, which was removed
// (feature removed on main by 8ac6193; retirement accepted by the orchestrator in T-1).

test("P1 header fill: the app header is transparent and has no border", async ({ page }) => {
  // PRODUCT BUG: the app header is painted with a solid canvas fill (rgb(244, 245, 246), .ms-header.app-header in app.css), but the v6 addendum requires a transparent, unfilled header.
  test.fail();
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page);

  const chrome = await page.locator(".app-header").evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderBottomWidth };
  });
  expect(chrome.bg).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(chrome.border).toBe("0px");
});

test("P1: focusing a numeric field keeps the in-app top visible and the action reachable", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [{ id: "d1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 }],
  });

  // The wordmark sits below the system status area, at the top of the page.
  const header = await page.locator(".app-header").boundingBox();
  expect(header!.y).toBeCloseTo(0, 0);

  // Open the portion editor for the logged food.
  await page.getByRole("button", { name: "Rolled oats, dry" }).first().click();
  await expect(page.getByTestId("portion")).toBeVisible();

  const amount = page.getByRole("spinbutton", { name: "Amount (g)" });
  await amount.click();
  await amount.fill("45");
  await settle(page);

  // The root must not be translated: the wordmark is still in place.
  const afterFocus = await page.locator(".app-header").boundingBox();
  expect(afterFocus!.y).toBeCloseTo(header!.y, 0);
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBe(0);

  // The profile avatar (the phone header's only control, no wordmark any more) is still on screen, not under the status area.
  const wordmark = await page.getByTestId("header-profile-avatar").boundingBox();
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

  await page.getByRole("button", { name: "Add food to Breakfast" }).first().click();
  await page.getByTestId("log-menu-search").click();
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
