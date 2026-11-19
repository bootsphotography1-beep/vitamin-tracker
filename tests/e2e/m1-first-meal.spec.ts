import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";
import { NUTRIENTS } from "../../src/data/nutrients";

/* M1 evidence: the first-meal walkthrough, the daily tracking surfaces and
 * the reference settings (docs/design/mike-m1/README.md).
 *
 * Every run writes into its OWN directory under
 * `docs/verification/runs/m1-first-meal/<run-id>/`, so a rerun can never
 * overwrite accepted evidence. */

const VER = runDir("m1-first-meal");

const PHONE = { width: 390, height: 844 };

const OATS = "usda-173904";
const CHICKEN = "usda-171477";
const RICE = "usda-169704";

/** The local date keys the spec needs, from the browser's own clock. */
async function todayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  });
}

async function yesterdayKey(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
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

/** Wait for the panel entrance animation so the evidence is fully painted. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
    undefined,
    { timeout: 5000 },
  );
  await page.waitForTimeout(250);
}

async function seed(page: Page, payload: Record<string, unknown>) {
  await page.evaluate((p) => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        ...p,
      }),
    );
  }, payload);
  await page.reload();
}

/** A finished first meal: the walkthrough never appears again. */
function finishedFirstMeal() {
  return {
    onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
    draft: null,
    receipt: null,
  };
}

async function startLunch(page: Page) {
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-log-a-meal").click();
  await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
  await page.getByTestId("fm-meal-lunch").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
}

/** Walk from welcome through the three-food review.
 *
 *  The food is picked by its EXACT name: the search covers the expanded USDA
 *  catalogue too, so "Broccoli, cooked" also reaches "Broccoli, cooked,
 *  boiled, drained, with salt" — a different food with a different weight. */
async function logFirstMeal(page: Page) {
  await startLunch(page);
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("chicken");
  await page.getByText("Chicken breast, roasted", { exact: true }).click();
  await expect(page.getByTestId("fm-portion")).toBeVisible();
  await page.getByLabel("Amount (g)").fill("85");
  await page.getByRole("button", { name: "Add to lunch" }).click();

  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("brown rice");
  await page.getByText("Brown rice, cooked", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("195");
  await page.getByRole("button", { name: "Add to lunch" }).click();

  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("broccoli");
  await page.getByText("Broccoli, cooked", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("91");
  await page.getByRole("button", { name: "Add to lunch" }).click();

  await expect(page.getByTestId("fm-draft-row")).toHaveCount(3);
  await page.getByTestId("fm-review-meal").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
});

test("M1: the first meal is logged from the welcome and can be undone", async ({ page }) => {
  await clearStorage(page);

  // The walkthrough opens on a fresh install and records nothing by itself.
  await expect(page.getByText("See what your food adds up to.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  const stored = await page.evaluate(() => window.localStorage.getItem("bloom:v1"));
  expect(stored === null || JSON.parse(stored).diary.length === 0).toBe(true);

  await page.context().setOffline(true);
  await logFirstMeal(page);
  await settle(page);
  await page.screenshot({ path: `${VER}/01-review.png`, fullPage: true });

  await page.getByTestId("fm-save-meal").click();

  // The result appears only AFTER the storage write succeeded.
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await expect(page.getByText("Lunch logged.")).toBeVisible();
  await expect(page.getByText("3 foods saved to your diary.")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/02-result.png`, fullPage: true });

  const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(saved.diary).toHaveLength(3);
  expect(saved.diary.every((e: { meal: string }) => e.meal === "lunch")).toBe(true);

  // Undo removes exactly this batch.
  await page.getByTestId("fm-undo").click();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  const undone = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(undone.diary).toHaveLength(0);
});

test("M1: the diary shows the logged meal, its totals and the daily nutrients link", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByRole("button", { name: "Open diary" }).click();

  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  const nutrients = page.getByTestId("diary-nutrient-preview");
  await expect(nutrients.locator(".mike-daily-card-kcal")).toHaveText(/^\d[\d,]* kcal$/);
  await expect(nutrients.locator(".mike-daily-card-macros")).toHaveText(/\d+ g P · .* g C · .* g F$/);
  await expect(page.getByTestId("macro-energy")).toHaveCount(0);

  // The food rows are left-aligned names with right-aligned portions.
  const row = page.locator(".mike-food-row").first();
  await expect(row).toContainText("Chicken breast, roasted");
  await expect(row.locator(".mike-food-portion")).toHaveText("85 g");
  await settle(page);
  await page.screenshot({ path: `${VER}/03-diary.png`, fullPage: true });

  // The diary's mint action sits just above the dock.
  const action = page.getByTestId("quick-log-open");
  const actionBox = await action.boundingBox();
  const dockBox = await page.locator(".bottom-nav").boundingBox();
  expect(actionBox!.width).toBeCloseTo(350, 0);
  expect(actionBox!.height).toBeCloseTo(64, 0);
  expect(dockBox!.y - (actionBox!.y + actionBox!.height)).toBeCloseTo(16, 0);

  // The daily nutrients link opens the nutrients tab.
  await nutrients.getByRole("button", { name: "See all daily nutrients" }).click();
  await expect(page.getByText("Daily nutrients", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  await expect(page.getByRole("button", { name: "Undo meal" })).toBeVisible();
});

test("M1: a failed save preserves the batch and reminder setup stays optional", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "bloom:v1" && JSON.parse(value).firstMeal?.receipt) {
        Storage.prototype.setItem = setItem;
        throw new DOMException("Test storage failure", "QuotaExceededError");
      }
      return setItem.call(this, key, value);
    };
  });

  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-save-error")).toBeVisible();
  const afterFailure = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(afterFailure.diary).toHaveLength(0);
  expect(afterFailure.firstMeal.draft.rows).toHaveLength(3);

  await page.getByTestId("fm-try-again").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByRole("button", { name: "Set up reminders" }).click();
  await expect(page.getByText("Your meal rhythm", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary.length)).toBe(3);
});

test("M1: a private food can be created and its confirmed portion edited from review", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await page.getByTestId("fm-add-another-food").click();
  await page.getByRole("button", { name: "Create a private food" }).click();
  await page.getByLabel("Food name").fill("Family lentil soup");
  await page.getByLabel("Serving amount").fill("200");
  await page.getByLabel("Total carbohydrates per serving (g)").fill("24");
  await page.getByRole("button", { name: "Save custom food" }).click();
  await page.getByText("Family lentil soup", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("125");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await page.getByTestId("fm-review-meal").click();
  await page.getByRole("button", { name: "Edit Family lentil soup" }).click();
  await expect(page.getByLabel("Amount (g)")).toHaveValue("125");
  await page.getByLabel("Amount (g)").fill("95");
  await page.getByTestId("fm-portion").getByRole("button", { name: "Update portion" }).click();
  await page.getByTestId("fm-review-meal").click();
  await expect(page.getByText("95 g", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary.length)).toBe(0);
});

test("M1: discarding a draft asks first, and keeps the diary untouched", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);

  // Back to the food list, where the discard action lives.
  await page.locator(".fm-overlay .fm-back").first().click();
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await page.getByTestId("fm-discard").click();
  await expect(page.getByText("Discard this meal draft?")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/04-discard.png`, fullPage: true });

  await page.getByTestId("fm-discard-confirm").click();
  // The walkthrough is gone and the diary is empty.
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(0);
  expect(stored.firstMeal.draft).toBeNull();
});

test("M1: a stale draft asks for the date and never shifts silently", async ({ page }) => {
  const yesterday = await yesterdayKey(page);
  await clearStorage(page);
  await seed(page, {
    firstMeal: {
      onboarding: { step: "review", deferred: false, finished: false, startedAt: 1 },
      draft: {
        draftId: "stale-1",
        date: yesterday,
        meal: "lunch",
        rows: [
          {
            rowId: "r1",
            amount: 40,
            basis: { kind: "grams" },
            food: {
              foodId: OATS,
              name: "Rolled oats, dry",
              qualifier: "dry",
              per100g: { energy: 379, protein: 13.15, fiber: 10.1 },
            },
            addedAt: 1,
          },
        ],
        staleKeptFor: null,
        updatedAt: 1,
      },
      receipt: null,
    },
  });

  await expect(page.getByTestId("fm-stale")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/05-stale.png`, fullPage: true });

  await page.getByTestId("fm-keep-original-date").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();

  const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].date).toBe(yesterday);
  await page.getByRole("button", { name: "Open diary" }).click();
  await expect(page.getByTestId("diary-count")).toHaveText("1 food logged");
});

test("M1: a deferred draft stays resumable from the diary", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);

  // "Do this later" keeps the draft and leaves the walkthrough.
  await page.getByTestId("fm-review-defer").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(stored.firstMeal.draft.rows).toHaveLength(3);

  await expect(page.getByTestId("fm-resume")).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${VER}/06-resume.png`, fullPage: true });

  // The reminder is dismissible and never destroys the draft.
  await page.getByTestId("fm-resume-dismiss").click();
  await expect(page.getByTestId("fm-resume")).toHaveCount(0);
  const after = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(after.firstMeal.draft.rows).toHaveLength(3);

  // Finishing the meal from the diary works.
  await page.reload();
  await page.getByTestId("fm-resume-continue").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
});

test("M1: the daily nutrients list shows the logged amount, the reference and the kind", async ({ page }) => {
  const today = await todayKey(page);
  await clearStorage(page);
  await seed(page, {
    diary: [
      { id: "d1", date: today, foodId: CHICKEN, grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
      { id: "d2", date: today, foodId: RICE, grams: 195, name: "Brown rice, cooked", meal: "lunch", addedAt: 2 },
    ],
    firstMeal: finishedFirstMeal(),
  });

  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByText("Daily nutrients", { exact: true }).first()).toBeVisible();

  // Fiber, the vitamins and the minerals are ONE scrolling list.
  await expect(page.getByRole("button", { name: /^Fiber:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Vitamin C:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Calcium:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Choline:/ })).toBeVisible();
  await expect(page.getByText("Vitamins and choline")).toBeVisible();
  await expect(page.getByText("Minerals")).toBeVisible();

  // The general FDA Daily Value is the active reference by default.
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
  const vitaminC = page.getByRole("button", { name: /^Vitamin C:/ });
  await expect(vitaminC).toContainText("mg");
  await settle(page);
  await page.screenshot({ path: `${VER}/07-nutrients.png`, fullPage: true });

  // Every row opens the foods that contribute.
  await vitaminC.click();
  const detail = page.getByTestId("nutrient-detail");
  await expect(detail.getByText("Foods that contribute")).toBeVisible();
  await expect(detail.getByText("2 of 2 logged foods report a value.")).toBeVisible();
  await expect(detail.locator(".nutrient-detail-totals")).toContainText("0 mg");
  await settle(page);
  await page.screenshot({ path: `${VER}/11-vitamin-c-detail.png`, fullPage: true });
  await detail.getByRole("button", { name: /Daily nutrients/ }).click();

  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: /^Iodine:/ }).click();
  await expect(detail.getByText("None of the logged foods report a value for this nutrient.")).toBeVisible();
  await expect(detail.locator(".nutrient-detail-totals")).toContainText("—");
  await settle(page);
  await page.screenshot({ path: `${VER}/12-iodine-detail-dark.png`, fullPage: true });

  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.getByLabel("Search foods").fill("cottage cheese");
  await page.getByText("Cottage cheese, full fat, large or small curd", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("100");
  await page.getByRole("button", { name: "Add to breakfast" }).click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await page.getByRole("button", { name: /^Iodine:/ }).click();
  await expect(detail.locator(".nutrient-detail-totals")).toContainText("45.7 mcg");
  await expect(detail.getByText("1 of 3 logged foods report a value.")).toBeVisible();
});

test("M1: every micronutrient opens an educational detail page without any diary entries", async ({ page }) => {
  await clearStorage(page);
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  const micros = NUTRIENTS.filter(({ category }) => category !== "highlighted");
  expect(micros).toHaveLength(29);
  const detail = page.getByTestId("nutrient-detail");

  for (const { id, label } of micros) {
    const row = page.locator(`button[data-nutrient="${id}"]`);
    await row.click();
    await expect(detail.getByRole("heading", { name: label, exact: true })).toBeFocused();
    await expect(detail.getByRole("heading", { name: "When intake stays low" })).toBeVisible();
    await expect(detail.getByRole("heading", { name: "Food sources" })).toBeVisible();
    expect(await detail.getByRole("link").count()).toBeGreaterThan(0);
    await expect(detail.getByText("No foods logged on this day.")).toBeVisible();
    await detail.getByRole("button", { name: /Daily nutrients/ }).click();
    await expect(row).toBeFocused();
  }
});

test("M1: the reference settings switch the table and the active name follows", async ({ page }) => {
  const today = await todayKey(page);
  await clearStorage(page);
  await seed(page, {
    diary: [{ id: "d1", date: today, foodId: CHICKEN, grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 }],
    firstMeal: finishedFirstMeal(),
  });

  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByTestId("reference-settings")).toBeVisible();
  await page.getByLabel("Age range").selectOption("31-50");
  await page.getByLabel("Reference table").selectOption("female");
  await settle(page);
  await page.screenshot({ path: `${VER}/08-reference-settings.png`, fullPage: true });
  await page.getByRole("button", { name: "Save references" }).click();

  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Female table");
  // The published RDA replaces the general label value, and is named as an RDA.
  const vitaminC = page.getByRole("button", { name: /^Vitamin C:/ });
  await expect(vitaminC).toContainText("75 mg");
  await expect(vitaminC).toContainText("RDA");

  // Switching back to the general Daily Values is always possible.
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Use general Daily Values" }).click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("M1: the dock stays put across a tab switch and the selected state follows", async ({ page }) => {
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  const dock = page.locator(".bottom-nav");
  const before = await dock.boundingBox();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  const after = await dock.boundingBox();
  expect(after!.y).toBeCloseTo(before!.y, 0);
  expect(after!.height).toBeCloseTo(before!.height, 0);
  await expect(page.getByRole("button", { name: "Nutrients", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Diary", exact: true })).not.toHaveAttribute("aria-current", "page");

  // One accessible panel at a time.
  await expect(page.locator(".tab-panel")).toHaveCount(1);

  // Each tab keeps its own scroll position.
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    vp.scrollTop = 220;
  });
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  const restored = await page.evaluate(() => (document.querySelector(".scroll-viewport") as HTMLElement).scrollTop);
  expect(restored).toBeGreaterThan(150);
});

test("M1: a meal repeated into a later day confirms the new date and slot first", async ({ page }) => {
  const today = await todayKey(page);
  const yesterday = await yesterdayKey(page);
  await clearStorage(page);
  await seed(page, {
    diary: [
      { id: "s1", date: yesterday, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
      { id: "s2", date: yesterday, foodId: RICE, grams: 195, name: "Brown rice, cooked", meal: "breakfast", addedAt: 2 },
    ],
  });

  await page.getByTestId("quick-log-open").click();
  await page.getByRole("tab", { name: "Meals" }).click();

  // Today's destination is later than the source date, even when the
  // Meals tab preselects the source without a separate row click.
  await page.getByTestId("quick-log-commit").click();

  // The confirmation states the new date and slot, and nothing is logged yet.
  await expect(page.getByTestId("ql-later-day")).toBeVisible();
  await expect(page.getByText("These foods will go into")).toBeVisible();
  const storedBefore = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(storedBefore.diary).toHaveLength(2);
  await settle(page);
  await page.screenshot({ path: `${VER}/10-later-day.png`, fullPage: true });

  await page.getByTestId("ql-later-day-log").click();
  const storedAfter = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  const created = storedAfter.diary.filter((e: { date: string }) => e.date !== yesterday);
  expect(created).toHaveLength(2);
  expect(created.every((e: { date: string }) => e.date === today)).toBe(true);
  expect(storedAfter.diary).toHaveLength(4);
});

test("M1: 320px stays usable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  await clearStorage(page);
  await seed(page, { firstMeal: finishedFirstMeal() });

  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    shell: (document.querySelector(".phone-shell") as HTMLElement).scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(320);
  expect(overflow.shell).toBeLessThanOrEqual(320);

  const action = page.getByTestId("quick-log-open");
  const box = await action.boundingBox();
  expect(box!.width).toBeCloseTo(280, 0);
  expect(box!.height).toBeCloseTo(64, 0);
  await settle(page);
  await page.screenshot({ path: `${VER}/09-320.png`, fullPage: true });
});
