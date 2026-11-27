import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

/* The nutrition charts and the micronutrient progress
 * (docs/design/mike-personalized-nutrition/README.md).
 *
 * Every run writes into its OWN directory under
 * `docs/verification/runs/mike-nutrition-charts/<run-id>/`. */

const VER = runDir("mike-nutrition-charts");

const PHONE = { width: 390, height: 844 };

const CHICKEN = "usda-171477";
const RICE = "usda-169704";
const BROCCOLI = "usda-169967";
const ALMONDS = "usda-170567";
const BANANA = "usda-173944";

async function todayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
}

async function clearStorage(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState === "finished" || a.playState === "idle"),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(250);
}

/** Scroll the app's own scroll container (not the window) to an element. */
async function scrollTo(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const target = document.querySelector(sel);
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    if (!target || !scroller) return;
    const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTop = top - 12;
  }, selector);
  await settle(page);
}

/** A day with food and a full nutrition profile (the male 31–50 table). */
async function seed(page: Page, profile: Record<string, unknown> = {}) {
  const today = await todayKey(page);
  await page.evaluate(
    ({ today, chicken, rice, broccoli, almonds, banana, profile }) => {
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [
            { id: "d1", date: today, foodId: chicken, grams: 220, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
            { id: "d2", date: today, foodId: rice, grams: 320, name: "Brown rice, cooked", meal: "lunch", addedAt: 2 },
            { id: "d3", date: today, foodId: broccoli, grams: 150, name: "Broccoli, cooked", meal: "dinner", addedAt: 3 },
            { id: "d4", date: today, foodId: almonds, grams: 30, name: "Almonds", meal: "snacks", addedAt: 4 },
            { id: "d5", date: today, foodId: banana, grams: 120, name: "Banana", meal: "breakfast", addedAt: 5 },
          ],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: {
            onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
            draft: null,
            receipt: null,
          },
        }),
      );
      window.localStorage.setItem(
        "bloom:nutrition-profile:v1",
        JSON.stringify({
          version: 1,
          sex: "male",
          age: 40,
          heightCm: 180,
          weightKg: 80,
          activity: "moderate",
          ...profile,
        }),
      );
    },
    { today, chicken: CHICKEN, rice: RICE, broccoli: BROCCOLI, almonds: ALMONDS, banana: BANANA, profile },
  );
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

/** Seed one real logged food, so Quick Log has a shortcut to commit. */
async function seedOneEntry(page: Page) {
  const today = await todayKey(page);
  await page.evaluate(
    ({ today, chicken }) => {
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary: [
            { id: "seed-1", date: today, foodId: chicken, grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
          ],
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: {
            onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
            draft: null,
            receipt: null,
          },
        }),
      );
    },
    { today, chicken: CHICKEN },
  );
  await page.reload();
}

test("the nutrients screen draws the macro split and the micronutrient progress", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  // The energy headline and the suggestion are the day's own numbers.
  await expect(page.getByTestId("macro-energy")).toBeVisible();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("Suggested daily intake");
  await expect(page.getByText("These estimates are general suggestions")).toBeVisible();

  // The chart opens on the ring and the dots move it to the bars.
  const chart = page.getByTestId("macro-chart");
  await expect(chart).toHaveAttribute("data-view", "ring");
  await expect(chart.locator(".mike-ring-arc.is-total-fat")).toHaveCSS("stroke", "rgb(186, 80, 62)");
  await settle(page);
  await page.screenshot({ path: `${VER}/01-ring.png` });

  await page.getByRole("button", { name: "Bars view" }).click();
  await expect(chart).toHaveAttribute("data-view", "bars");
  await expect(chart.locator(".mike-bar-fill.is-total-fat")).toHaveCSS("background-color", "rgb(186, 80, 62)");
  await settle(page);
  await page.screenshot({ path: `${VER}/02-bars.png` });

  await page.getByRole("button", { name: "Ring view" }).click();
  await expect(chart).toHaveAttribute("data-view", "ring");
  await settle(page);

  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const box = (await chart.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const swipe = async (dx: number, dy: number, beforeRelease?: () => Promise<void>, cancel = false) => {
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step += 1) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + dx * step / 10, y: y + dy * step / 10 }],
      });
    }
    await beforeRelease?.();
    await touch.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
  };
  const track = chart.locator(".mike-chart-track");
  const checkLiveDrag = async () => {
    await expect(chart).toHaveAttribute("data-view", "ring");
    await expect(track).toHaveAttribute("data-dragging", "true");
    await expect(track).toHaveCSS("transition-duration", "0s");
    await expect.poll(async () => Math.round((await track.boundingBox())!.x - box.x)).toBe(-100);
  };
  await swipe(-100, 2, checkLiveDrag, true);
  await expect(track).toHaveAttribute("data-dragging", "false");
  await expect(chart).toHaveAttribute("data-view", "ring");
  await settle(page);
  await swipe(-100, 2, checkLiveDrag);
  await expect(chart).toHaveAttribute("data-view", "bars");

  // A vertical drag belongs to the page, never to the chart.
  const scroller = page.locator(".scroll-viewport");
  const scrollTop = await scroller.evaluate((node) => node.scrollTop);
  await swipe(3, -125);
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(scrollTop);
  await expect(chart).toHaveAttribute("data-view", "bars");
  await touch.detach();

  // The micronutrient progress: fiber plus all 29 micronutrients.
  const rows = page.locator("button[data-nutrient]");
  await expect(rows).toHaveCount(30);
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");
  await scrollTo(page, ".mike-progress-title");
  await page.screenshot({ path: `${VER}/03-progress.png` });

  await scrollTo(page, ".mike-progress-title");
  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page);
  await page.screenshot({ path: `${VER}/04-progress-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
});

test("the states that must not guess", async ({ page }) => {
  await clearStorage(page);
  // The explicit general mode keeps the FDA Daily Values in charge even
  // though the age band and sex are stored.
  await seed(page, { referenceMode: "general" });
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");

  // A different chemical form offers no percentage.
  const niacin = page.locator('button[data-nutrient="niacin"]');
  await expect(niacin).toContainText("· reference 16 mg NE");
  await expect(niacin).toContainText("Different forms");

  // No food reported it.
  const iodine = page.locator('button[data-nutrient="iodine"]');
  await expect(iodine).toContainText("— of 150 mcg");
  await expect(iodine).toContainText("No food data");

  // The table publishes no value for it.
  const fluoride = page.locator('button[data-nutrient="fluoride"]');
  await expect(fluoride).toContainText("No published reference");

  // Sodium is a limit: it has no "reached" state.
  const sodium = page.locator('button[data-nutrient="sodium"]');
  await expect(sodium).toContainText("of 2,300 mg");
  await expect(sodium).not.toContainText("Reached");

  await scrollTo(page, 'button[data-nutrient="niacin"]');
  await page.screenshot({ path: `${VER}/05-states.png` });
});

test("a day with nothing logged says so instead of drawing a chart", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("bloom:v1")!);
    raw.diary = [];
    window.localStorage.setItem("bloom:v1", JSON.stringify(raw));
  });
  await page.reload();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  await expect(page.getByText("Log food to see your macro split.")).toBeVisible();
  await expect(page.getByTestId("macro-chart")).toHaveCount(0);
  await expect(page.getByText("Log food to see the nutrients it reports.")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/06-empty.png` });
});

test("a nutrient opens its detail and Back restores the list and the focus", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  const row = page.locator('button[data-nutrient="vitaminC"]');
  await expect(row).toBeVisible();
  await scrollTo(page, 'button[data-nutrient="vitaminC"]');
  const before = await page.evaluate(() => {
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    return scroller?.scrollTop ?? 0;
  });

  await row.click();
  await expect(page.getByTestId("nutrient-detail")).toBeVisible();
  await page.getByRole("button", { name: /Daily nutrients/ }).click();

  await expect(page.getByTestId("nutrient-detail")).toHaveCount(0);
  await expect(row).toBeFocused();
  const after = await page.evaluate(() => {
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    return scroller?.scrollTop ?? 0;
  });
  expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
});

/* ---------- the daily flow (docs/design/mike-daily-flow/README.md) ---------- */

test("both chart views share a height and have labeled controls", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  const chart = page.getByTestId("macro-chart");
  await expect(chart.locator('[data-page="ring"]')).toBeVisible();
  await expect(chart.locator('[data-page="bars"]')).toBeVisible();

  // Both pages share ONE height, so moving between them never resizes the
  // card and never moves the rows below it.
  const heights = await chart.evaluate((node) =>
    Array.from(node.querySelectorAll(".mike-chart-page")).map((page) =>
      Math.round(page.getBoundingClientRect().height),
    ),
  );
  expect(heights).toHaveLength(2);
  expect(heights[0]).toBe(heights[1]);
  expect(heights[0]).toBeGreaterThan(0);

  // The labels stay in the table, where small slices cannot overlap.
  await expect(chart.locator(".mike-ring-svg text")).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Daily macronutrients" }).locator(".mike-macro-share")).toHaveCount(3);
  await expect(page.locator("#macro-share-basis")).toContainText("4 kcal/g");

  // Both views have visible and accessible names.
  await expect(page.getByRole("button", { name: "Ring view" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bars view" })).toBeVisible();

  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page);
  await page.screenshot({ path: `${VER}/12-ring-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await settle(page);

  // The bar page puts the share at the right of each bar.
  await page.getByRole("button", { name: "Bars view" }).click();
  const bar = chart.locator('[data-page="bars"] .mike-bar-row').first();
  const label = await bar.locator(".mike-bar-label").boundingBox();
  const value = await bar.locator(".mike-bar-value").boundingBox();
  expect(value!.x).toBeGreaterThan(label!.x);
});

test("the chart and its table fit a narrow screen", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();

  const table = page.getByRole("table", { name: "Daily macronutrients" });
  await expect(table.locator(".mike-macro-share")).toHaveCount(3);
  await settle(page);

  const boxes = await table.evaluate((node) =>
    Array.from(node.querySelectorAll("th, td")).map((label) => {
      const rect = label.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    }),
  );
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
    expect(box.top).toBeGreaterThanOrEqual(0);
  }
  // The page itself never scrolls sideways.
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(320);
  await page.screenshot({ path: `${VER}/08-ring-320.png` });
});

test("the diary carries the day's nutrients at a glance", async ({ page }) => {
  await clearStorage(page);
  await seed(page);

  const card = page.getByTestId("diary-nutrient-preview");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { name: "Daily nutrients" })).toBeVisible();

  // The energy and the macro grams are the selected day's own numbers.
  await expect(card.locator(".mike-daily-card-kcal")).toHaveText(/^\d[\d,]* kcal$/);
  await expect(card.locator(".mike-daily-card-macros")).toHaveText(
    /^Protein \d+(\.\d+)? g · Carbs \d+(\.\d+)? g · Fat \d+(\.\d+)? g$/,
  );

  // The three small readings, each with its own track.
  const readings = card.locator(".mike-daily-reading");
  await expect(readings).toHaveCount(3);
  await expect(readings.nth(0)).toContainText("Fiber");
  await expect(readings.nth(1)).toContainText("Iron");
  await expect(readings.nth(2)).toContainText("Vitamin C");
  await expect(readings.nth(0).locator(".mike-daily-reading-amount")).toHaveText(/of \d+ g/);
  await expect(readings.nth(1).locator(".mike-daily-reading-amount")).toHaveText(/of \d+ mg/);
  await expect(readings.nth(2).locator(".mike-daily-reading-amount")).toHaveText(/of \d+ mg/);
  await settle(page);
  await page.screenshot({ path: `${VER}/09-diary-card.png` });

  await page.emulateMedia({ colorScheme: "dark" });
  await settle(page);
  await page.screenshot({ path: `${VER}/11-diary-card-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await settle(page);

  // "See all" opens the full nutrient list.
  await card.getByRole("button", { name: "See all daily nutrients" }).click();
  await expect(page.getByRole("heading", { name: "Daily nutrients", exact: true })).toBeVisible();
});

test("an empty diary shows the card with dashes, never a zero", async ({ page }) => {
  await clearStorage(page);
  await seed(page);
  await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("bloom:v1")!);
    raw.diary = [];
    window.localStorage.setItem("bloom:v1", JSON.stringify(raw));
  });
  await page.reload();

  const card = page.getByTestId("diary-nutrient-preview");
  await expect(card.locator(".mike-daily-card-kcal")).toHaveText("— kcal");
  await expect(card.locator(".mike-daily-card-macros")).toHaveText("Protein — · Carbs — · Fat —");
  await expect(card.locator(".mike-daily-reading-amount").first()).toHaveText("—");
  // The neutral track: nothing is filled and nothing claims a share.
  const fill = card.locator(".mike-daily-reading-fill").first();
  expect(await fill.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
});

test("the save confirmation can be dismissed, and it never outlives the session", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);

  await page.getByTestId("quick-log-open").click();
  await expect(page.getByTestId("quick-log-commit")).toBeVisible();
  await page.locator(".ql-row-main").first().click();
  await page.getByTestId("quick-log-commit").click();

  // The confirmation, its own Undo and its own dismiss button.
  const confirmation = page.getByTestId("undo-confirmation");
  await expect(confirmation).toBeVisible();
  await expect(confirmation.locator(".undo-text")).toHaveText(/^Added to /);
  await expect(confirmation.getByRole("button", { name: "Undo last add" })).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "Dismiss confirmation" })).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/10-confirmation.png` });

  // Dismissing hides the notice and keeps the food.
  await confirmation.getByRole("button", { name: "Dismiss confirmation" }).click();
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);
  await expect(page.getByTestId("diary-count")).toHaveText("2 foods logged");
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);

  // A new save is a new event: the confirmation comes back.
  await page.getByTestId("quick-log-open").click();
  await page.locator(".ql-row-main").first().click();
  await page.getByTestId("quick-log-commit").click();
  await expect(page.getByTestId("undo-confirmation")).toBeVisible();

  // A relaunch never brings a stale confirmation back.
  await page.reload();
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);
  await expect(page.getByText("Added to", { exact: false }).first()).toHaveCount(0);
});

test("the confirmation hides itself after about six seconds", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);

  await page.getByTestId("quick-log-open").click();
  await page.locator(".ql-row-main").first().click();
  await page.getByTestId("quick-log-commit").click();
  const confirmation = page.getByTestId("undo-confirmation");
  await expect(confirmation).toBeVisible();

  // The notice pauses while hovered (verified separately); park the pointer
  // away so this checks the short timer itself. The food stays.
  await page.mouse.move(5, 5);
  await expect(confirmation).toBeHidden({ timeout: 9000 });
  await expect(page.getByTestId("diary-count")).toHaveText("2 foods logged");
});

test("the confirmation waits while it is hovered", async ({ page }) => {
  await clearStorage(page);
  await seedOneEntry(page);

  await page.getByTestId("quick-log-open").click();
  await page.locator(".ql-row-main").first().click();
  await page.getByTestId("quick-log-commit").click();
  const confirmation = page.getByTestId("undo-confirmation");
  await expect(confirmation).toBeVisible();

  // The timeout pauses while the pointer is on the notice.
  await confirmation.hover();
  await page.waitForTimeout(7000);
  await expect(confirmation).toBeVisible();

  await confirmation.getByRole("button", { name: "Dismiss confirmation" }).click();
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0);
});
