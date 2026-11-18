import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* v6 addendum evidence: borderless floating glass, the meal-aware prompt and
 * the P1/P2 corrections.
 *
 * Every run writes to its OWN directory under
 * `docs/verification/v6/time-and-glass/runs/<spec>/<run-id>/`, so a rerun can
 * never overwrite accepted evidence. */
const VER = runDir("addendum", "docs/verification/v6/time-and-glass/runs");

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
  payload: { diary?: SeedEntry[]; savedPortions?: SeedPortion[] } = {},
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
const commitAction = (page: Page) => page.getByTestId("quick-log-commit");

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
  await expect(page.getByText("Breakfast, at your pace")).toBeVisible();
  await expect(page.getByText("Your usual breakfast is ready to log.")).toBeVisible();
  await expect(page.getByText("Based on local time · Change")).toBeVisible();
  await expect(mainAction(page)).toHaveText("Log breakfast");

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

test("addendum: the floating bars are borderless glass over real content", async ({ page }) => {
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
  expect(dockBox).not.toBeNull();
  expect(actionBox).not.toBeNull();

  // Borderless at rest: no outline, no hairline, no inset ring.
  for (const [name, locator] of [["dock", dock], ["log action", action]] as const) {
    const style = await locator.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        borderWidths: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
        outlineWidth: s.outlineWidth,
        outlineStyle: s.outlineStyle,
        boxShadow: s.boxShadow,
        backdrop: s.backdropFilter || s.webkitBackdropFilter || "none",
        background: s.backgroundColor,
      };
    });
    expect(style.borderWidths, `${name} border`).toEqual(["0px", "0px", "0px", "0px"]);
    // No outline is PAINTED at rest. (`outline-style: none` is the browser's
    // own default state; the computed width is irrelevant when nothing is
    // drawn.)
    expect(
      style.outlineStyle === "none" || style.outlineWidth === "0px",
      `${name} outline`,
    ).toBe(true);
    expect(style.backdrop, `${name} backdrop-filter`).toContain("blur");
    expect(style.boxShadow, `${name} shadow`).toContain("rgba(0, 0, 0, 0.1)");
    expect(style.background, `${name} fill`).toMatch(/rgba\(.*0\.\d+\)/);
  }

  // The Log capsule keeps its dominant geometry.
  expect(actionBox!.width).toBeCloseTo(350, 0);
  expect(actionBox!.height).toBeCloseTo(64, 0);
  // 16px above the dock, never over it.
  expect(dockBox!.y - (actionBox!.y + actionBox!.height)).toBeCloseTo(16, 0);

  // The content really continues BEHIND the floating bars. Scroll until a
  // real meal row sits inside the capsule band: the capsule floats over the
  // scrolling page instead of pushing it away.
  const overlap = await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    const action = document.querySelector('[data-testid="quick-log-open"]') as HTMLElement;
    const rows = Array.from(document.querySelectorAll(".food-row"));
    for (let top = 0; top <= vp.scrollHeight; top += 8) {
      vp.scrollTop = top;
      const a = action.getBoundingClientRect();
      const band = rows.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.bottom > a.top + 8 && r.top < a.bottom - 8;
      });
      if (band.length > 0) {
        return { found: band.length, scrollTop: vp.scrollTop, scrollable: vp.scrollHeight > vp.clientHeight };
      }
    }
    return { found: 0, scrollTop: vp.scrollTop, scrollable: vp.scrollHeight > vp.clientHeight };
  });
  expect(overlap.scrollable).toBe(true);
  expect(overlap.found).toBeGreaterThan(0);
  await settle(page);

  await capture(page, "addendum-glass-behind-light");
});

test("addendum: the content is visible AROUND the floating capsules", async ({ page }) => {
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

  // The capsule is narrower than the viewport, so the space beside it is the
  // page, not an opaque full-width backing plate.
  const box = await mainAction(page).boundingBox();
  const wrapper = await page.locator(".sticky-actions").boundingBox();
  expect(box!.width).toBeLessThan(wrapper!.width);
  const wrapperBg = await page.locator(".sticky-actions").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(wrapperBg).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);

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
  expect(dockStyle.bg).toMatch(/rgba\(.*0\.\d+\)/);

  await capture(page, "addendum-glass-dark");
});

test("P2: the Saved tab shows the selected portion and the commit matches it", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [{ id: "d1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 }],
    savedPortions: [
      { id: "s1", foodId: RICE, grams: 150, name: "Brown rice, cooked", savedAt: 5 },
    ],
  });

  await mainAction(page).click();
  await page.getByRole("tab", { name: "Saved" }).click();

  // The visible row is selected, and its own controls are on screen.
  const savedRow = page.locator(".ql-row").filter({ hasText: "Brown rice" });
  await expect(savedRow).toHaveClass(/ql-row-selected/);
  await expect(savedRow.getByRole("button", { name: "Change portion" })).toBeVisible();
  await expect(savedRow.getByRole("button", { name: "Remove saved" })).toBeVisible();

  // The commit names the destination, and the summary names the SAME row.
  await expect(commitAction(page)).toHaveText("Log to breakfast");
  await expect(page.getByTestId("quick-log-summary")).toContainText("Brown rice");

  await capture(page, "addendum-saved-selected-light");
});

test("P2: the Meals tab commits the visible meal group, not an old recent row", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, {
    diary: [
      { id: "m1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
      { id: "m2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "breakfast", addedAt: 2 },
    ],
  });

  await mainAction(page).click();
  await page.getByRole("tab", { name: "Meals" }).click();

  const card = page.locator(".ql-meal").first();
  await expect(card).toHaveClass(/ql-row-selected/);
  await expect(commitAction(page)).toHaveText("Log meal to breakfast");
  await expect(page.getByTestId("quick-log-summary")).toContainText("2 foods");

  // The meal preview shows every food and its grams.
  await expect(card).toContainText("Rolled oats");
  await expect(card).toContainText("40 g");
  await expect(card).toContainText("Banana");
  await expect(card).toContainText("118 g");

  await capture(page, "addendum-meal-selected-light");
});

test("P2: the selected meal group in dark mode", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "dark" });
  await seed(page, {
    diary: [
      { id: "m1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
      { id: "m2", date: YESTERDAY, foodId: BANANA, grams: 118, name: "Banana", meal: "breakfast", addedAt: 2 },
    ],
  });
  await mainAction(page).click();
  await page.getByRole("tab", { name: "Meals" }).click();
  await expect(page.locator(".ql-meal").first()).toHaveClass(/ql-row-selected/);
  await expect(commitAction(page)).toHaveText("Log meal to breakfast");
  await capture(page, "addendum-meal-selected-dark");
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
