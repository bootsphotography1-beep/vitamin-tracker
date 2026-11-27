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
    () => document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState === "finished" || a.playState === "idle"),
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

/** Force the walkthrough open on an install that already has diary data, so
 *  Review's exact-repeat check can be tested against a saved entry. */
function walkthroughWithDiary(diary: Record<string, unknown>[]) {
  return {
    diary,
    firstMeal: {
      onboarding: { step: "welcome", deferred: false, finished: false, startedAt: 1 },
      draft: null,
      receipt: null,
    },
  };
}

/** Add one chicken row and return to the food list. */
async function addOneChicken(page: Page) {
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("chicken");
  await page.getByText("Chicken breast, roasted", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("85");
  await page.getByRole("button", { name: "Add to lunch" }).click();
}

/** Add one banana row at a custom 75 g and return to the food list. */
async function addOneBanana75(page: Page) {
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("banana");
  await page.getByText("Banana", { exact: true }).first().click();
  await page.getByLabel("Amount (g)").fill("75");
  await page.getByRole("button", { name: "Add to lunch" }).click();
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
  await expect(page.getByText("From this lunch")).toBeVisible();
  await expect(page.getByRole("button", { name: "Set up reminders" })).toHaveCount(0);
  await settle(page);
  await page.screenshot({ path: `${VER}/02-result.png`, fullPage: true });

  const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(saved.diary).toHaveLength(3);
  expect(saved.diary.every((e: { meal: string }) => e.meal === "lunch")).toBe(true);

  const undo = page.getByTestId("fm-undo");
  const confirmUndo = page.getByRole("alertdialog", { name: "Undo lunch?" });
  await undo.click();
  await expect(confirmUndo).toContainText("3 foods from this save will be removed from your diary.");
  const keepLogged = confirmUndo.getByRole("button", { name: "Keep logged" });
  await expect(keepLogged).toBeFocused();
  await keepLogged.click();
  await expect(confirmUndo).toBeHidden();
  await expect(undo).toBeFocused();
  expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!).diary)).toEqual(saved.diary);

  await undo.click();
  await confirmUndo.getByRole("button", { name: "Undo save" }).click();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  // The scoped removal is announced on the diary we land on; the toast lives
  // outside the walkthrough so it survives the result → diary transition.
  await expect(page.getByText("3 foods from this save were removed from your diary.")).toBeVisible();
  await expect(page.getByTestId("diary-count")).toHaveText("No entries yet");
  const undone = await page.evaluate(() => JSON.parse(window.localStorage.getItem("bloom:v1")!));
  expect(undone.diary).toHaveLength(0);
});

test("M1: the saved result's undo names one real portion and removes only receipt ids", async ({ page }) => {
  const today = await todayKey(page);
  const unrelated = {
    id: "unrelated-oats", date: today, meal: "breakfast", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 1,
  };
  await clearStorage(page);
  await seed(page, walkthroughWithDiary([unrelated]));
  await startLunch(page);
  await addOneChicken(page);
  await page.getByTestId("fm-review-meal").click();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();

  const confirm = page.getByRole("alertdialog", { name: "Undo lunch?" });
  const undo = page.getByTestId("fm-undo");
  await undo.click();
  await expect(confirm).toContainText("Chicken breast, roasted · 85 g will be removed from your diary.");
  const keep = confirm.getByRole("button", { name: "Keep logged" });
  await expect(keep).toBeFocused();
  expect(await keep.evaluate((el) => el.className)).not.toContain("mike-button-quiet");
  await expect(confirm.getByRole("button", { name: "Undo save" })).toHaveClass(/mike-button-quiet/);

  // Cancelling keeps the receipt, the diary and the walkthrough result intact.
  await keep.click();
  await expect(confirm).toBeHidden();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(2);
  expect(stored.diary.some((e: { id: string }) => e.id === "unrelated-oats")).toBe(true);

  await undo.click();
  await confirm.getByRole("button", { name: "Undo save" }).click();
  await expect(page.getByText("Chicken breast, roasted · 85 g was removed from your diary.")).toBeVisible();
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(1);
  expect(stored.diary[0].id).toBe("unrelated-oats");
  expect(stored.firstMeal.receipt.undone).toBe(true);
});

test("M1: the diary's shared undo names one stored portion and removes only receipt ids", async ({ page }) => {
  const today = await todayKey(page);
  const receiptEntry = {
    id: "receipt-banana", date: today, meal: "lunch", foodId: "usda-173944",
    name: "Banana", grams: 60, addedAt: 1,
  };
  const unrelated = {
    id: "unrelated-oats", date: today, meal: "breakfast", foodId: OATS,
    name: "Rolled oats, dry", grams: 40, addedAt: 2,
  };
  await clearStorage(page);
  await seed(page, {
    diary: [receiptEntry, unrelated],
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: {
        draftId: "d-r6", date: today, meal: "lunch",
        entryIds: [receiptEntry.id],
        rows: [{
          rowId: "r1", entryId: receiptEntry.id, foodId: "usda-173944", name: "Banana",
          amount: 60, basis: { kind: "grams" }, grams: 60, per100g: {},
        }],
        savedAt: 1, staleChoice: null, undone: false, undoneAt: null,
      },
    },
  });

  const undo = page.getByRole("button", { name: "Remove first lunch" });
  const confirm = page.getByRole("alertdialog", { name: "Remove first lunch?" });
  await undo.click();
  await expect(confirm).toContainText("Banana · 60 g will be removed from your diary.");
  await expect(confirm.getByRole("button", { name: "Keep logged" })).toBeFocused();
  await expect(confirm.getByRole("button", { name: "Remove first lunch" })).toHaveClass(/mike-button-quiet/);

  // Cancel preserves both the saved row and the receipt.
  await confirm.getByRole("button", { name: "Keep logged" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByTestId("diary-count")).toHaveText("2 foods logged");
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.firstMeal.receipt.undone).toBe(false);

  await undo.click();
  await confirm.getByRole("button", { name: "Remove first lunch" }).click();
  await expect(page.getByText("Banana · 60 g was removed from your diary.")).toBeVisible();
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(1);
  expect(stored.diary[0].id).toBe("unrelated-oats");
  expect(stored.firstMeal.receipt.undone).toBe(true);
  await expect(page.getByRole("button", { name: "Remove first lunch" })).toHaveCount(0);
});

test("M1: the diary shows the logged meal, its totals and the daily nutrients link", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByRole("button", { name: "Open diary" }).click();

  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  const nutrients = page.getByTestId("diary-nutrient-preview");
  const jump = page.getByRole("button", { name: "View logged lunch" });
  expect((await jump.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(nutrients.locator(".mike-daily-card-kcal")).toHaveText(/^\d[\d,]* kcal$/);
  await expect(nutrients.locator(".mike-daily-card-macros")).toHaveText(/^Protein .* g · Carbs .* g · Fat .* g$/);
  await expect(page.getByTestId("macro-energy")).toHaveCount(0);

  // The food rows are left-aligned names with right-aligned portions.
  const row = page.locator(".mike-food-row").first();
  await expect(row).toContainText("Chicken breast, roasted");
  await expect(row.locator(".mike-food-portion")).toHaveText("85 g");
  await settle(page);
  await page.screenshot({ path: `${VER}/03-diary.png`, fullPage: true });

  // The diary's mint action is inline in the content, directly after the
  // date navigation and above the nutrient summary — not docked above the
  // bottom bar. Its size and focus behaviour are unchanged.
  const action = page.getByTestId("quick-log-open");
  const actionBox = await action.boundingBox();
  const contentBox = await page.locator(".scroll-viewport").boundingBox();
  const dateBox = await page.locator(".date-row").boundingBox();
  const previewBox = await page.getByTestId("diary-nutrient-preview").boundingBox();
  expect(actionBox!.width).toBeCloseTo(350, 0);
  expect(actionBox!.height).toBeCloseTo(52, 0);
  expect(actionBox!.y).toBeGreaterThanOrEqual(contentBox!.y);
  expect(actionBox!.y).toBeGreaterThanOrEqual(dateBox!.y + dateBox!.height);
  expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(previewBox!.y);

  await jump.click();
  await expect(page.getByRole("heading", { name: "Lunch", exact: true })).toBeFocused();
  const mealBounds = (await row.boundingBox())!;
  const contentBounds = (await page.locator(".scroll-viewport").boundingBox())!;
  expect(mealBounds.y).toBeGreaterThanOrEqual(contentBounds.y);
  expect(mealBounds.y + mealBounds.height).toBeLessThanOrEqual(contentBounds.y + contentBounds.height);

  // The daily nutrients link opens the nutrients tab.
  await nutrients.getByRole("button", { name: "See all daily nutrients" }).click();
  await expect(page.getByText("Daily nutrients", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("fm-result")).toHaveCount(0);
  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  const undoMeal = page.getByRole("button", { name: "Remove first lunch" });
  await expect(page.locator(".phone-bottom").getByRole("button", { name: "Remove first lunch" })).toHaveCount(0);
  await undoMeal.click();
  const undoPrompt = page.getByRole("alertdialog", { name: "Remove first lunch?" });
  await expect(undoPrompt).toContainText("3 foods from this save");
  await expect(undoPrompt.getByRole("button", { name: "Keep logged" })).toBeFocused();
  await expect(undoPrompt.getByRole("button", { name: "Remove first lunch" })).toHaveClass(/mike-button-quiet/);
  await undoPrompt.getByRole("button", { name: "Keep logged" }).click();
  await expect(undoPrompt).toBeHidden();
  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  await undoMeal.click();
  await undoPrompt.getByRole("button", { name: "Remove first lunch" }).click();
  await expect(page.getByTestId("diary-count")).toHaveText("No entries yet");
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
  // Reminders are configured in You, never promoted on first-meal success.
  await expect(page.getByRole("button", { name: "Set up reminders" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open diary" }).click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("button", { name: "Meal reminders, Set your rhythm" }).click();
  await expect(page.getByText("Your meal rhythm", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary.length)).toBe(3);
});

test("M1: guests must sign up before creating a private custom food", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await page.getByTestId("fm-add-another-food").click();
  await page.getByRole("button", { name: "Create a private food" }).click();
  await expect(page.getByTestId("custom-food-auth-gate")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sign up to create custom foods" })).toBeVisible();
  await page.getByTestId("custom-food-continue-guest").click();
  await expect(page.getByTestId("custom-food-auth-gate")).toHaveCount(0);
});

test("M1: a private food can be created and its confirmed portion edited from review", async ({ page }) => {
  await clearStorage(page);
  // Creating custom foods requires a signed-in account.
  await page.evaluate(() => {
    localStorage.setItem(
      "mike:auth-session:v1",
      JSON.stringify({
        accessToken: "test-token",
        refreshToken: "test-refresh",
        expiresAt: Date.now() + 3_600_000,
        user: { id: "user-e2e", email: "member@example.com" },
      }),
    );
  });
  await page.reload();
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
  await page.getByTestId("fm-change-meal").click();
  await page.getByTestId("fm-change-meal-snacks").click();
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await expect(page.getByTestId("fm-portion")).toHaveCount(0);
  await page.getByTestId("fm-review-meal").click();
  await expect(page.getByRole("heading", { name: "Review your snacks" })).toBeVisible();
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

  // "Save for later" keeps the draft and leaves the walkthrough.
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
  await expect(page.getByRole("button", { name: "Diary", exact: true })).toHaveAttribute("aria-current", "page");
  await page.evaluate(() => {
    const vp = document.querySelector(".scroll-viewport") as HTMLElement;
    vp.scrollTop = 220;
  });
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByRole("button", { name: "Nutrients", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Diary", exact: true }).click();
  await expect(page.getByRole("button", { name: "Diary", exact: true })).toHaveAttribute("aria-current", "page");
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
  expect(box!.height).toBeCloseTo(52, 0);
  await settle(page);
  await page.screenshot({ path: `${VER}/09-320.png`, fullPage: true });
});

/* Recovery / review regressions from the four-test audit. */

test("M1: Close from a draft is durable and announces it, and You reopens the same draft", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("chicken");
  await page.getByText("Chicken breast, roasted", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("85");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(1);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  const draftId = before.firstMeal.draft.draftId;
  const date = before.firstMeal.draft.date;

  // The draft step's only exit is a clearly labelled deferral: its visible
  // text IS the accessible name, it has no Back chevron, and it is a 44pt
  // target. Discard below is a separate, explicit destructive action.
  const defer = page.getByTestId("fm-close");
  await expect(defer).toHaveText("Save for later");
  await expect(defer).toHaveAccessibleName("Save for later");
  expect((await defer.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await defer.evaluate((el) => getComputedStyle(el, "::before").content)).toBe("none");
  await defer.click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByText("Draft saved for later", { exact: true })).toBeVisible();
  await expect(page.getByTestId("fm-resume")).toBeVisible();
  await expect(page.getByTestId("fm-resume-status")).toContainText("1 food in your draft");
  const deferred = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(deferred.firstMeal.onboarding.deferred).toBe(true);
  expect(deferred.firstMeal.draft.rows).toHaveLength(1);

  // You → First-meal walkthrough reopens THAT draft, not a dead modal.
  await page.getByRole("button", { name: "You", exact: true }).click();
  await expect(page.getByTestId("open-first-meal-walkthrough")).toHaveText(/Resume your draft · 1 food/);
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(after.firstMeal.onboarding.deferred).toBe(false);
  expect(after.firstMeal.draft.draftId).toBe(draftId);
  expect(after.firstMeal.draft.date).toBe(date);
  expect(after.firstMeal.draft.meal).toBe("lunch");
  expect(after.firstMeal.draft.rows).toHaveLength(1);
});

test("M1: Save for later leaves a durable resume status in Diary and You", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await expect(page.getByTestId("fm-review-defer")).toHaveText("Save for later");
  await page.getByTestId("fm-review-defer").click();
  await expect(page.getByText("Draft saved for later", { exact: true })).toBeVisible();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("fm-resume")).toBeVisible();
  await expect(page.getByTestId("fm-resume-status")).toContainText("3 foods in your draft");

  await page.getByRole("button", { name: "You", exact: true }).click();
  await expect(page.getByTestId("open-first-meal-walkthrough")).toHaveText(/Resume your draft · 3 foods/);
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
  await expect(page.getByText(/^3 foods · /)).toBeVisible();
});

test("M1: an explicit discard is distinct from defer — no resume, fresh walkthrough", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.locator(".fm-overlay .fm-back").first().click();
  await page.getByTestId("fm-discard").click();
  await page.getByTestId("fm-discard-confirm").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("fm-resume")).toHaveCount(0);

  await page.getByRole("button", { name: "You", exact: true }).click();
  await expect(page.getByTestId("open-first-meal-walkthrough")).toHaveText(/Get to know Mike/);
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
});

test("M1: relaunch after save opens Diary with scoped Undo, and replay keeps one batch", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toHaveLength(3);

  await page.reload();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  await page.getByRole("button", { name: "Remove first lunch" }).click();
  const undo = page.getByRole("alertdialog", { name: "Remove first lunch?" });
  await expect(undo).toContainText("3 foods from this save");
  await undo.getByRole("button", { name: "Keep logged" }).click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toHaveLength(3);

  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary)).toHaveLength(3);
});

test("M1: replaying a deferred stale draft reopens the date choice with its rows intact", async ({ page }) => {
  const yesterday = await yesterdayKey(page);
  await clearStorage(page);
  await seed(page, {
    firstMeal: {
      onboarding: { step: "review", deferred: true, finished: false, startedAt: 1 },
      draft: {
        draftId: "stale-defer-1",
        date: yesterday,
        meal: "lunch",
        rows: [
          {
            rowId: "r1",
            amount: 40,
            basis: { kind: "grams" },
            food: { foodId: OATS, name: "Rolled oats, dry", qualifier: "dry", per100g: { energy: 379, protein: 13.15, fiber: 10.1 } },
            addedAt: 1,
          },
        ],
        staleKeptFor: null,
        updatedAt: 1,
      },
      receipt: null,
    },
  });

  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("fm-resume")).toBeVisible();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-first-meal-walkthrough").click();

  // Reopening lands on the stale-date prompt, never a silent date shift.
  await expect(page.getByTestId("fm-stale")).toBeVisible();
  await page.getByTestId("fm-keep-original-date").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
  await expect(page.getByText("Rolled oats, dry")).toBeVisible();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(saved.diary).toHaveLength(1);
  expect(saved.diary[0].date).toBe(yesterday);
});

test("M1: meal picker has radio semantics and progress/review are labeled", async ({ page }) => {
  await clearStorage(page);
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await page.getByTestId("fm-log-a-meal").click();

  const group = page.getByRole("radiogroup", { name: "Choose a meal" });
  await expect(group).toBeVisible();
  const lunch = group.getByRole("radio", { name: "Lunch" });
  await expect(lunch).toHaveAttribute("aria-checked", "false");
  await lunch.click();
  await expect(lunch).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("fm-log-a-meal-confirm").click();

  const progress = page.getByRole("progressbar", { name: "First meal progress" });
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 2 of 3: Add your foods");
  await expect(page.getByText("Meal step 2 of 3", { exact: true })).toBeVisible();

  await page.getByTestId("fm-add-another-food").click();
  await page.getByLabel("Search foods").fill("chicken");
  await page.getByText("Chicken breast, roasted", { exact: true }).click();
  await page.getByLabel("Amount (g)").fill("85");
  await page.getByRole("button", { name: "Add to lunch" }).click();
  await page.getByTestId("fm-review-meal").click();
  await expect(page.getByTestId("fm-review-totals")).toBeVisible();
  const edit = await page.getByRole("button", { name: "Edit Chicken breast, roasted" }).boundingBox();
  expect(edit!.width).toBeGreaterThanOrEqual(44);
  expect(edit!.height).toBeGreaterThanOrEqual(44);
  const defer = await page.getByTestId("fm-review-defer").boundingBox();
  expect(defer!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId("fm-review-totals")).toContainText("Energy");
  await expect(page.getByTestId("fm-review-totals")).toContainText("kcal");
  // Compact review labels: Protein/Carbs/Fat/Energy/Fiber, never the long
  // catalog names ("Total carbohydrates", "Total fat").
  await expect(page.getByTestId("fm-review-totals")).toContainText("Protein");
  await expect(page.getByTestId("fm-review-totals")).toContainText("Carbs");
  await expect(page.getByTestId("fm-review-totals")).toContainText("Fat");
  await expect(page.getByTestId("fm-review-totals")).toContainText("Fiber");
  await expect(page.getByTestId("fm-review-totals")).not.toContainText("Total carbohydrates");
  await expect(page.getByTestId("fm-review-totals")).not.toContainText("Total fat");
});

/* ------------------------------------------------------------------ */
/* Walkthrough recovery + data-trust fixes                              */
/* ------------------------------------------------------------------ */

test("M1: Review warns about an exact saved repeat and offers an explicit choice", async ({ page }) => {
  const today = await todayKey(page);
  await clearStorage(page);
  await seed(page, walkthroughWithDiary([
    { id: "saved-chicken", date: today, foodId: CHICKEN, grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
  ]));

  await logFirstMeal(page);
  const warning = page.getByTestId("fm-duplicate-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("Chicken breast, roasted");
  await expect(warning).toContainText("85 g");
  // The choice is explicit: no silent save while the repeat is unacknowledged.
  await expect(page.getByTestId("fm-save-meal")).toHaveCount(0);
  await expect(page.getByTestId("fm-save-anyway")).toBeVisible();
  await expect(page.getByTestId("fm-save-anyway")).toHaveClass(/mike-button-quiet/);
  await expect(page.getByTestId("fm-edit-duplicate-draft")).toHaveText("Edit draft");

  // Editing returns to the list with every row intact.
  await page.getByTestId("fm-edit-duplicate-draft").click();
  await expect(page.getByTestId("fm-add-food")).toBeVisible();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(3);
  await page.getByTestId("fm-review-meal").click();
  await expect(warning).toBeVisible();

  // "Save anyway" is still allowed — a repeat is never blocked.
  await page.getByTestId("fm-save-anyway").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(4); // the seeded entry + this batch of three
  expect(stored.firstMeal.receipt.entryIds).toHaveLength(3);
});

test("M1: a different portion of the same food is not mistaken for a duplicate", async ({ page }) => {
  const today = await todayKey(page);
  await clearStorage(page);
  await seed(page, walkthroughWithDiary([
    { id: "saved-chicken-60", date: today, foodId: CHICKEN, grams: 60, name: "Chicken breast, roasted", meal: "lunch", addedAt: 1 },
  ]));
  await logFirstMeal(page); // adds 85 g, not 60 g
  await expect(page.getByTestId("fm-duplicate-warning")).toHaveCount(0);
  await expect(page.getByTestId("fm-save-meal")).toBeVisible();
});

test("M1: Review flags an exact twin row in the draft without blocking the save", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await addOneChicken(page);
  await addOneChicken(page); // same food, same grams → exact twin row
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);
  await page.getByTestId("fm-review-meal").click();

  const warning = page.getByTestId("fm-duplicate-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("appears twice in this meal");
  await page.getByTestId("fm-save-anyway").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(2); // both deliberate rows were saved
});

test("M1: Save for later from a walkthrough opened in You returns to You", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await addOneChicken(page);
  await page.getByTestId("fm-close").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);

  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();
  await expect(page.getByTestId("fm-review-defer")).toHaveText("Save for later");
  await page.getByTestId("fm-review-defer").click();

  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "You", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Draft saved for later", { exact: true })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.firstMeal.draft.rows).toHaveLength(1);
  expect(stored.firstMeal.onboarding.deferred).toBe(true);
});

test("M1: Discard draft is on Review too, confirms, and leaves no draft", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-review-discard").click();
  await expect(page.getByTestId("fm-discard")).toBeVisible();
  await expect(page.getByText("Discard this meal draft?")).toBeVisible();
  await page.getByTestId("fm-keep-editing").click();
  await expect(page.getByTestId("fm-review")).toBeVisible();

  await page.getByTestId("fm-review-discard").click();
  await page.getByTestId("fm-discard-confirm").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("fm-resume")).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(0);
  expect(stored.firstMeal.draft).toBeNull();

  await page.getByRole("button", { name: "You", exact: true }).click();
  await expect(page.getByTestId("open-first-meal-walkthrough")).toHaveText(/Get to know Mike/);
});

test("M1: first launch offers Go to diary; a You replay offers Close", async ({ page }) => {
  await clearStorage(page);
  await expect(page.getByRole("button", { name: "Go to diary", exact: true })).toBeVisible();
  await expect(page.getByTestId("fm-welcome-close")).toHaveCount(0);
  await page.getByTestId("fm-log-a-meal").click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByTestId("fm-do-this-later")).toBeVisible();
  await page.getByTestId("fm-do-this-later").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByText("You can come back to this any time", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-first-meal-walkthrough").click();
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  await expect(page.getByTestId("fm-welcome-close")).toBeVisible();
  await expect(page.getByTestId("fm-do-this-later")).toHaveCount(0);
  await page.getByTestId("fm-welcome-close").click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("open-first-meal-walkthrough")).toBeFocused();
  await expect(page.getByRole("button", { name: "You", exact: true })).toHaveAttribute("aria-current", "page");
});

test("M1: logging a meal later exits before creating a draft and confirms the choice", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await clearStorage(page);
  await page.getByRole("button", { name: "Log a meal", exact: true }).click();
  await page.getByRole("button", { name: "Log a meal later", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeVisible();
  await expect(page.getByText("You can log a meal whenever you’re ready.", { exact: true })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.firstMeal.draft).toBeNull();
  expect(stored.diary).toHaveLength(0);
});

test("M1: Open diary lands at the top with Daily Nutrients visible", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByRole("button", { name: "Open diary" }).click();
  await expect(page.getByTestId("diary-nutrient-preview")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Diary", exact: true })).toBeFocused();
  const scrollTop = await page.evaluate(() => (document.querySelector(".scroll-viewport") as HTMLElement).scrollTop);
  expect(scrollTop).toBeLessThan(40);
});

test("M1: Jump to logged meal is opt-in and scrolls to the saved meal", async ({ page }) => {
  await clearStorage(page);
  await logFirstMeal(page);
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByTestId("fm-jump-to-meal").click();
  await expect(page.getByTestId("diary-count")).toHaveText("3 foods logged");
  await expect(page.getByRole("heading", { name: "Lunch", exact: true })).toBeFocused();
  // The default landing stays at the top; only this explicit action scrolls.
  await page.waitForFunction(
    () => (document.querySelector(".scroll-viewport") as HTMLElement).scrollTop > 50,
    undefined,
    { timeout: 3000 },
  );
});

/* Round 9 — removing ONE unsaved draft row. The exact name, portion and meal
 * are named, Keep food is the safe focused default, and a failed write leaves
 * the row and dialog in place for a retry. Whole-draft discard and logged-meal
 * Undo are separate flows and stay untouched. */

test("M1 draft removal: confirms the exact row, cancels safely, removes only it", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await addOneBanana75(page);
  await addOneChicken(page);
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);

  const removeBanana = page.getByRole("button", { name: "Remove Banana" });
  await removeBanana.click();
  const dialog = page.getByRole("alertdialog", { name: "Remove this food?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("fm-remove-detail")).toHaveText("Banana · 75 g · Lunch");
  await expect(dialog).toContainText("This removes one food from your unsaved meal.");
  const keep = dialog.getByRole("button", { name: "Keep food" });
  await expect(keep).toBeFocused();
  expect(await dialog.getByRole("button", { name: "Remove food" }).evaluate((el) => el.className)).toContain("mike-button-danger");

  // Keep food leaves both rows and the diary untouched and refocuses the trigger.
  await keep.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);
  await expect(removeBanana).toBeFocused();

  // Escape is the same safe path.
  await removeBanana.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(2);
  await expect(removeBanana).toBeFocused();

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(before.diary).toHaveLength(0);

  // Confirm removes ONLY the named row, never commits, and focuses Add food.
  await removeBanana.click();
  await dialog.getByRole("button", { name: "Remove food" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(1);
  await expect(page.getByText("Chicken breast, roasted", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Banana" })).toHaveCount(0);
  await expect(page.getByTestId("fm-add-another-food")).toBeFocused();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(after.diary).toHaveLength(0);
  expect(after.firstMeal.draft.rows).toHaveLength(1);
  expect(after.firstMeal.draft.rows[0].food.name).toBe("Chicken breast, roasted");
});

test("M1 draft removal: a failed write keeps the row and dialog and retries", async ({ page }) => {
  await clearStorage(page);
  await startLunch(page);
  await addOneBanana75(page);
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(1);

  const removeBanana = page.getByRole("button", { name: "Remove Banana" });
  await removeBanana.click();
  const dialog = page.getByRole("alertdialog", { name: "Remove this food?" });
  const confirmRemove = dialog.getByRole("button", { name: "Remove food" });

  // Fail only the NEXT durable write that would empty the draft.
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "bloom:v1") {
        const rows = JSON.parse(value).firstMeal?.draft?.rows ?? [];
        if (rows.length === 0) {
          Storage.prototype.setItem = setItem;
          throw new DOMException("Test storage failure", "QuotaExceededError");
        }
      }
      return setItem.call(this, key, value);
    };
  });

  await confirmRemove.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("fm-remove-error")).toHaveText("Couldn't remove the food. Try again.");
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).firstMeal.draft.rows)).toHaveLength(1);

  // The same Remove food action retries successfully once the write recovers.
  await confirmRemove.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("fm-draft-row")).toHaveCount(0);
  await expect(page.getByTestId("fm-add-another-food")).toBeFocused();
  await expect(page.getByTestId("fm-review-meal")).toBeDisabled();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(0);
  expect(stored.firstMeal.draft.rows).toHaveLength(0);
});
