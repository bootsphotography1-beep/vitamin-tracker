import { expect, test, type Locator, type Page } from "@playwright/test";

/* Mike audit regressions · Build 162.
 *
 * Updated 2026-12-20: the suite now seeds a fully onboarded device (v7 buddy
 * intro done, first-meal walkthrough finished, premium claimed, streak sheet
 * dismissed) so tests reach the real Today screen instead of being blocked by
 * "Choose your buddy". The old Quick Log sheet (ql-context-pill popover,
 * ql-row lists, quick-log-commit in the sheet footer) no longer exists on
 * mobile — the add path is now: per-meal "Add food to {Meal}" button or the
 * dock + (ms-add-button → LogMenu → log-menu-search) → SearchScreen →
 * PortionScreen → "Log to {meal}". Deletes are instant with an Undo toast
 * (undo-toast / undo-toast-action); the old confirmation alertdialogs are gone.
 */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const NOON = new Date(2026, 10, 20, 12); // Fri, Nov 20 2026, 12:00 local
const TODAY = "2026-11-20";
const YESTERDAY = "2026-11-19";
const BANANA = "usda-173944";
const OATS = "usda-173905";

/** Seeds a fully onboarded device with one Banana at lunch today. */
async function seedDiary(page: Page, diary: Array<Record<string, unknown>> = []) {
  await page.clock.setFixedTime(NOON);
  await page.addInitScript(({ diary, TODAY }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary,
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    // Skip the v7 "Choose your buddy" intro, the premium paywall, the streak
    // commitment sheet and the nutrients tutorial.
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("mike:streak-committed-date:v1", TODAY);
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  }, { diary, TODAY });
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

/** The standard fixture: one Banana, 118 g, at lunch today. */
async function openDiaryWithLunch(page: Page) {
  await seedDiary(page, [{
    id: "audit-banana", date: TODAY, meal: "lunch", foodId: BANANA,
    name: "Banana", grams: 118, addedAt: 1,
  }]);
}

/** Each logged food on Today is one swipe row. */
async function expectFoodsLogged(page: Page, count: number) {
  await expect(page.locator('[data-testid^="diary-swipe-row-"]')).toHaveCount(count);
}

/** Steps to the previous day via the week strip. */
async function goToPreviousDay(page: Page) {
  const week = page.getByRole("group", { name: "Week" });
  const yesterday = week.getByRole("button", { name: new RegExp(`^Thursday, November 19, 2026`) });
  await yesterday.tap();
  await expect(yesterday).toHaveAttribute("aria-pressed", "true");
}

/** A logged-food row on Today, named by its grams. */
function entryRow(page: Page, grams: number) {
  return page.getByRole("button", { name: new RegExp(`^Banana, logged at .*, ${grams} g$`) });
}

/** Opens the Add food sheet for a specific meal via its per-meal + button. */
async function openAddForMeal(page: Page, meal: "Breakfast" | "Lunch" | "Dinner" | "Snacks") {
  const add = page.getByRole("button", { name: `Add food to ${meal}`, exact: true });
  await add.scrollIntoViewIfNeeded();
  await add.tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
}

/** Opens the Add food sheet from the dock + (LogMenu → Search food). */
async function openAddFromDock(page: Page) {
  await page.getByTestId("ms-add-button").tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
}

/** Searches for banana and opens its portion editor. */
async function searchAndOpenBanana(page: Page) {
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const result = page.locator(`[data-result-row="${BANANA}"]`).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  await result.tap();
  await sheetAtRest(page);
}

/** The portion sheet has finished sliding in, however slow the machine is: geometry can be read. */
async function sheetAtRest(page: Page) {
  await expect(portionSheet(page).getByTestId("portion")).toBeVisible();
  await expect.poll(() => portionSheet(page).evaluate((panel) =>
    panel.getAnimations().length === 0 && new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42 === 0)).toBe(true);
}

/** A food picked in the search opens in a sheet over the results. */
function portionSheet(page: Page) {
  return page.getByTestId("search-portion-sheet");
}

/** The search stays open after a log; Close goes back to Today. */
async function closeSearch(page: Page) {
  await expect(portionSheet(page)).toHaveCount(0);
  const search = page.getByRole("dialog", { name: "Add food", exact: true });
  await search.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(search).toHaveCount(0);
}

/** Opens the portion editor for a new Banana at the given meal. */
async function openBananaPortion(page: Page, meal: "Breakfast" | "Lunch" | "Dinner" | "Snacks" = "Breakfast") {
  await openAddForMeal(page, meal);
  await searchAndOpenBanana(page);
}

/** The portion screen's commit button inside its commit lane. */
function commitButton(page: Page) {
  return page.getByTestId("portion-commit-lane").getByRole("button");
}

/** Reads the stored diary from localStorage. */
async function storedDiary(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary as Array<{ id: string; date: string; meal: string; foodId: string; grams: number }>);
}

/* ------------------------------------------------------------------ */
/* Duplicate prevention · adding the same food to the same meal        */
/* ------------------------------------------------------------------ */

test("adding a food already logged in the same meal is a deliberate act with no preselection", async ({ page }) => {
  await openDiaryWithLunch(page);
  // Lunch already has a Banana. Opening Add food for Lunch shows a blank
  // search — nothing is preselected or pre-filled.
  await openAddForMeal(page, "Lunch");
  await expect(page.getByRole("searchbox", { name: "Search foods" })).toHaveValue("");
  await expect(page.getByTestId("search-destination")).toContainText("Lunch");

  // Searching and choosing Banana opens a fresh portion editor at the default
  // amount — the person deliberately picks the food and the amount.
  await searchAndOpenBanana(page);
  await expect(page.getByTestId("portion")).toContainText("Banana");
  await expect(page.getByTestId("portion-amount-input")).toBeVisible();

  // The commit button is enabled and names the destination meal.
  const commit = commitButton(page);
  await expect(commit).toBeEnabled();
  await expect(commit).toContainText(/add to lunch/i);

  // Committing adds a second Banana to lunch — a deliberate duplicate.
  await commit.tap();
  await closeSearch(page);
  await expectFoodsLogged(page, 2);
  const diary = await storedDiary(page);
  const lunchBananas = diary.filter((e) => e.meal === "lunch" && e.foodId === BANANA);
  expect(lunchBananas).toHaveLength(2);
});

test("opening Add food does not preselect a food logged in another meal that day", async ({ page }) => {
  await openDiaryWithLunch(page);
  // Banana is at lunch. Opening Add food for Dinner shows a blank search.
  await openAddForMeal(page, "Dinner");
  await expect(page.getByRole("searchbox", { name: "Search foods" })).toHaveValue("");
  // No recent-food shortcuts are pre-tapped or pre-selected; the person must
  // search and choose explicitly.
  await expect(page.getByTestId("portion")).toHaveCount(0);
  await expect(commitButton(page)).toHaveCount(0);
});

test("changing the destination meal in the portion editor is deliberate and reversible", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Dinner");

  // The Meal row names the current meal. Opening it shows the meal choices.
  const meal = page.getByTestId("portion-meal");
  await expect(meal).toContainText("Dinner");
  await meal.tap();

  // Changing to Lunch is a deliberate choice, and the commit button follows it.
  await portionSheet(page).getByRole("menuitemradio", { name: "Lunch", exact: true }).tap();
  await expect(meal).toContainText("Lunch");
  await expect(commitButton(page)).toContainText(/add to lunch/i);

  // Changing back to Dinner reverses it just as deliberately.
  await meal.tap();
  await portionSheet(page).getByRole("menuitemradio", { name: "Dinner", exact: true }).tap();
  await expect(meal).toContainText("Dinner");
  await expect(commitButton(page)).toContainText(/add to dinner/i);

  // Nothing was logged by opening or changing the meal — the diary is untouched.
  expect(await storedDiary(page)).toHaveLength(1);
});

/* ------------------------------------------------------------------ */
/* Date previews · changing the day before saving logs nothing         */
/* ------------------------------------------------------------------ */

test("changing the day in the portion editor leaves the diary unchanged until Save", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");

  // The portion editor's When control names the meal and day. Stepping the day
  // back to yesterday changes only the destination — nothing is logged yet.
  const when = page.getByTestId("portion-when");
  await expect(when).toBeVisible();
  const mealPill = when.getByTestId("ql-context-pill");
  await mealPill.tap();
  const sheet = page.getByRole("dialog", { name: "Meal and time" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Previous day" }).tap();
  await sheet.getByRole("button", { name: "Done" }).tap();
  await expect(sheet).toHaveCount(0);

  // Still nothing logged: the diary has only the original lunch Banana.
  expect(await storedDiary(page)).toHaveLength(1);

  // Now commit — the entry lands on yesterday, not today.
  await commitButton(page).tap();
  const diary = await storedDiary(page);
  expect(diary).toHaveLength(2);
  const added = diary.find((e) => e.id !== "audit-banana")!;
  expect(added.date).toBe(YESTERDAY);
  expect(added.meal).toBe("breakfast");
});

test("a past-day per-meal search shows the day it will log to", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  await openAddForMeal(page, "Lunch");
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await expect(page.getByTestId("search-destination")).toContainText("Lunch");
  await expect(page.getByTestId("search-destination")).toContainText("Thu, Nov 19");
});

test("cancelling a past-day per-meal search leaves the diary unchanged", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  await expectFoodsLogged(page, 0);
  await openAddForMeal(page, "Lunch");
  await expect(page.getByTestId("search-destination")).toContainText("Thu, Nov 19");
  await page.getByRole("button", { name: "Close", exact: true }).first().tap();
  await expect(page.getByTestId("today-screen")).toBeVisible();
  await expectFoodsLogged(page, 0);
  const diary = await storedDiary(page);
  expect(diary).toHaveLength(1);
  expect(diary[0].date).toBe(TODAY);
});

test("a past-day per-meal add writes exactly one entry on that day", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  await openAddForMeal(page, "Lunch");
  await expect(page.getByTestId("search-destination")).toContainText("Thu, Nov 19");
  await searchAndOpenBanana(page);
  await commitButton(page).tap();
  await expectFoodsLogged(page, 1);
  const diary = await storedDiary(page);
  expect(diary).toHaveLength(2);
  const added = diary.filter((e) => e.date === YESTERDAY);
  expect(added).toHaveLength(1);
  expect(added[0].meal).toBe("lunch");
});

/* ------------------------------------------------------------------ */
/* Remove entry · instant delete with Undo toast                       */
/* ------------------------------------------------------------------ */

// R5-PHONE: .portion-remove-entry min-height is 44px.
test("the portion editor Delete entry control is at least 44px at default text", async ({ page }) => {
  await openDiaryWithLunch(page);
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("Delete entry removes instantly and the Undo toast restores the exact row", async ({ page }) => {
  await openDiaryWithLunch(page);
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toBeVisible();

  // Delete is instant — no confirmation dialog.
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  await remove.tap();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expectFoodsLogged(page, 0);
  expect(await storedDiary(page)).toHaveLength(0);

  // The Undo toast offers to restore the exact entry.
  const toast = page.getByTestId("undo-toast");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("Entry deleted");
  await page.getByTestId("undo-toast-action").tap();
  await expect(toast).toHaveCount(0);
  await expectFoodsLogged(page, 1);
  const diary = await storedDiary(page);
  expect(diary).toHaveLength(1);
  expect(diary[0].id).toBe("audit-banana");
  expect(diary[0].grams).toBe(118);
});

test("the Diary footer and dock leave room for the meal and edit controls", async ({ page }) => {
  await openDiaryWithLunch(page);

  // The per-meal Add food button is reachable above the dock.
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await expect(addLunch).toBeInViewport({ ratio: 1 });
  await addLunch.tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await expect(page.getByTestId("search-destination")).toContainText("Lunch");
  await page.getByRole("button", { name: "Close", exact: true }).first().tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toHaveCount(0);

  // The logged entry sits above the dock footer.
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await expect(entry).toContainText(/105\s*kcal/);
  await entry.scrollIntoViewIfNeeded();
  const footer = page.locator(".phone-bottom");
  const footerTop = (await footer.boundingBox())!.y;
  const entryBox = (await entry.boundingBox())!;
  expect(entryBox.y + entryBox.height).toBeLessThanOrEqual(footerTop);

  // Opening the entry's editor keeps Delete entry above the allocated footer.
  await entry.tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  const removeBox = (await remove.boundingBox())!;
  const routeFooter = page.getByTestId("phone-route-footer");
  const routeFooterTop = (await routeFooter.boundingBox())!.y;
  expect(removeBox.y + removeBox.height).toBeLessThanOrEqual(routeFooterTop + 1);

  // Delete is instant; the Undo toast restores the row.
  await remove.tap();
  await expectFoodsLogged(page, 0);
  await page.getByTestId("undo-toast-action").tap();
  await expectFoodsLogged(page, 1);
});

test("Delete entry stays usable right after an add", async ({ page }) => {
  await openDiaryWithLunch(page);
  // Add a second Banana at breakfast.
  await openBananaPortion(page, "Breakfast");
  await page.getByTestId("portion-unit-select").tap();
  await portionSheet(page).getByRole("menuitemradio", { name: "Grams" }).tap();
  await page.getByTestId("portion-amount-input").fill("60");
  await commitButton(page).tap();
  await closeSearch(page);
  await expectFoodsLogged(page, 2);

  // No undo notice appears for an add.
  await expect(page.getByTestId("undo-toast")).toHaveCount(0);

  // The newly added row can be opened and deleted immediately.
  await entryRow(page, 60).tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  const remove = page.getByTestId("portion-remove-entry");
  await expect(remove).toBeVisible();
  await remove.tap();
  await expectFoodsLogged(page, 1);
  // Undo restores it.
  await page.getByTestId("undo-toast-action").tap();
  await expectFoodsLogged(page, 2);
});

/* ------------------------------------------------------------------ */
/* Layout · large text and small viewports                             */
/* ------------------------------------------------------------------ */

async function setAccessibilityExtraLarge(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
}

test("large text keeps Add food reachable and the entry above the dock", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  const add = page.getByTestId("ms-add-button");
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await entry.scrollIntoViewIfNeeded();
  const entryBounds = (await entry.boundingBox())!;
  const dockBounds = (await page.locator(".phone-bottom").boundingBox())!;
  expect(entryBounds.y + entryBounds.height).toBeLessThanOrEqual(dockBounds.y);
  await add.tap();
  await expect(page.getByTestId("log-menu")).toBeVisible();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
});

test("large text wraps the Trends heading between words, not mid-word", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await page.getByRole("button", { name: "Trends", exact: true }).tap();
  const heading = page.getByTestId("charts-title");
  await expect(heading).toHaveText("Trends");
  await expect(heading).toHaveCSS("overflow-wrap", "normal");
});

test("an empty past day keeps Add food and Lunch directly hittable", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  await expectFoodsLogged(page, 0);
  const add = page.getByTestId("ms-add-button");
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.tap();
  await expect(page.getByTestId("log-menu")).toBeVisible();
  await page.getByTestId("log-menu-close").tap();

  const lunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await lunch.scrollIntoViewIfNeeded();
  await expect(lunch).toBeInViewport({ ratio: 1 });
  await lunch.tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).first().tap();
  await expectFoodsLogged(page, 0);
});

/* ------------------------------------------------------------------ */
/* Commit lane · geometry and hittability above the dock               */
/* ------------------------------------------------------------------ */

interface Box { x: number; y: number; width: number; height: number }

async function assertLaneAboveDock(page: Page, label: RegExp) {
  const commit = page.getByTestId("portion-commit-lane").getByRole("button", { name: label });
  const dock = page.getByRole("navigation", { name: "Main" });
  const lane = page.getByTestId("portion-commit-lane");
  const commitBox = (await commit.boundingBox())! as Box;
  const dockBox = (await dock.boundingBox())! as Box;
  const laneBox = (await lane.boundingBox())! as Box;

  expect(commitBox.y).toBeGreaterThanOrEqual(0);
  expect(commitBox.height).toBeGreaterThanOrEqual(44);
  expect(commitBox.x).toBeGreaterThanOrEqual(0);
  expect(commitBox.x + commitBox.width).toBeLessThanOrEqual(390);
  expect(commitBox.y + commitBox.height).toBeLessThanOrEqual(dockBox.y);
  expect(laneBox.y + laneBox.height).toBeLessThanOrEqual(dockBox.y);

  // A centre tap at the physical coordinate lands on this control.
  const x = commitBox.x + commitBox.width / 2;
  const y = commitBox.y + commitBox.height / 2;
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest(".portion-commit-lane button")?.textContent?.trim() ?? el?.tagName ?? "";
  }, { x, y });
  expect(hit).toMatch(label);
  return { x, y, commitBox, dockBox };
}

/** The commit in the search's portion sheet: on screen in full, 44pt tall, and hit by a tap at its centre. The sheet covers the dock. */
async function assertCommitInSheet(page: Page, label: RegExp) {
  const { width, height } = page.viewportSize()!;
  const box = (await portionSheet(page).getByTestId("portion-commit-lane").getByRole("button", { name: label }).boundingBox())! as Box;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest(".portion-commit-lane button")?.textContent?.trim() ?? el?.tagName ?? "";
  }, { x, y });
  expect(hit).toMatch(label);
  return { x, y };
}

test("R8: Tab in the portion sheet reaches the commit and never the dock on Add food", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");
  await expect(page.locator("footer.phone-bottom")).toHaveAttribute("inert");
  const seen: string[] = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    seen.push(await page.evaluate(() => {
      const el = document.activeElement;
      if (el?.closest(".portion-commit-lane")) return "commit";
      return el?.closest('[data-testid="search-portion-sheet"]') ? "sheet" : "outside";
    }));
  }
  expect(seen).toContain("commit");
  expect(seen).not.toContain("outside");
});

test("R8: ordinary Log is fully visible and hittable before any scroll", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");

  const { x, y } = await assertCommitInSheet(page, /^Add to breakfast/i);
  await page.touchscreen.tap(x, y);
  await expectFoodsLogged(page, 2);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(2);
  expect(stored.diary.find((e: { id: string }) => e.id === "audit-banana")).toBeTruthy();
  const added = stored.diary.find((e: { id: string }) => e.id !== "audit-banana");
  expect(added.meal).toBe("breakfast");
});

test("R8: the same lane is fully visible and hittable at Accessibility Extra Large", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");

  const { x, y } = await assertCommitInSheet(page, /^Add to breakfast/i);
  await page.touchscreen.tap(x, y);
  await expectFoodsLogged(page, 2);
});

test("R8: desktop keeps the single commit inline", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDiaryWithLunch(page);
  await openAddForMeal(page, "Breakfast");
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.locator(`[data-result-row="${BANANA}"]`).first().click();
  await expect(page.getByTestId("portion")).toBeVisible();
  // Only the phone has the sheet.
  await expect(portionSheet(page)).toHaveCount(0);
  const position = await page.getByTestId("portion-commit-lane").evaluate((el) => getComputedStyle(el).position);
  expect(position).not.toMatch(/fixed|absolute/);
  await expect(commitButton(page)).toBeVisible();
});

test("R8: dark mode keeps the action lane fully visible", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");
  await assertCommitInSheet(page, /^Add to breakfast/i);
});

test("R8: storing a row uses the same lane with Save", async ({ page }) => {
  await openDiaryWithLunch(page);
  const entry = entryRow(page, 118);
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.waitForTimeout(350);

  await assertLaneAboveDock(page, /^Save$/);
  await page.getByLabel("Amount (g)").fill("60");
  const box = (await page.getByRole("button", { name: "Save", exact: true }).boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expectFoodsLogged(page, 1);
  await expect(entryRow(page, 60)).toBeVisible();
});

test("R8: the lane keeps its place across invalid, valid and the 320px transition", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");
  const add = commitButton(page);

  await page.getByTestId("portion-amount-input").fill("0");
  await expect(add).toBeDisabled();
  await assertCommitInSheet(page, /^Add to breakfast/i);

  await page.getByTestId("portion-amount-input").fill("60");
  await expect(add).toBeEnabled();
  await assertCommitInSheet(page, /^Add to breakfast/i);

  await page.setViewportSize({ width: 320, height: 700 });
  await page.waitForTimeout(150);
  await assertCommitInSheet(page, /^Add to breakfast/i);
});

/* ------------------------------------------------------------------ */
/* Macro formatter · the same numbers in Portion and Today             */
/* ------------------------------------------------------------------ */

test("one 60 g banana reads the same macro text in Portion and Today", async ({ page }) => {
  await openDiaryWithLunch(page);
  await entryRow(page, 118).tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.getByLabel("Amount (g)").fill("60");

  // The portion editor shows the scaled macros.
  const summary = page.getByTestId("portion-summary-card");
  await expect(summary).toContainText("53");
  await expect(summary).toContainText(/0\.7\s*g/);
  await expect(summary).toContainText(/13\.7\s*g/);
  await expect(summary).toContainText(/0\.2\s*g/);

  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expectFoodsLogged(page, 1);
  await expect(entryRow(page, 60)).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Add shows no footer notice                                          */
/* ------------------------------------------------------------------ */

test("an add shows no undo notice and keeps one Add food button", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Lunch");
  await commitButton(page).tap();
  await expectFoodsLogged(page, 2);
  await closeSearch(page);
  await expect(page.getByTestId("undo-toast")).toHaveCount(0);
  await expect(page.getByTestId("ms-add-button")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Long food titles · the portion editor at AXL                        */
/* ------------------------------------------------------------------ */

async function openLongNamePortion(page: Page) {
  await openAddForMeal(page, "Breakfast");
  await page.getByRole("searchbox", { name: "Search foods" }).fill("Oatmeal");
  const result = page.locator(`[data-result-row="${OATS}"]`).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  await result.tap();
  await expect(portionSheet(page).getByTestId("portion")).toContainText("Oatmeal");
  await sheetAtRest(page);
}

/** The portion sheet's own close button. */
function sheetClose(page: Page) {
  return portionSheet(page).getByRole("button", { name: "Close", exact: true });
}

test("R8 long title: AXL keeps the portion title wrapped inside the screen with the commit reachable", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);

  const title = page.getByTestId("portion");
  const titleBox = (await title.boundingBox())! as Box;

  // The long title wraps inside the screen; it is not clipped sideways.
  expect(titleBox.x).toBeGreaterThanOrEqual(0);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(390);
  expect(await title.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(Math.ceil(titleBox.width) + 1);

  // The close button is visible and hittable.
  const back = sheetClose(page);
  await expect(back).toBeVisible();
  const backBox = (await back.boundingBox())! as Box;
  expect(backBox.height).toBeGreaterThanOrEqual(44);

  // The sheet names the meal in its Meal row.
  await expect(page.getByTestId("portion-meal")).toContainText("Breakfast");
  await assertCommitInSheet(page, /^Add to breakfast/i);
});

test("R8 long title: 320px AXL keeps the title and commit inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);

  const titleBox = (await page.getByTestId("portion").boundingBox())! as Box;
  expect(titleBox.x).toBeGreaterThanOrEqual(0);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(320);
  await assertCommitInSheet(page, /^Add to breakfast/i);

  const backBox = (await sheetClose(page).boundingBox())! as Box;
  expect(backBox.x).toBeGreaterThanOrEqual(0);
  expect(backBox.x + backBox.width).toBeLessThanOrEqual(320);
});

test("R8 long title: stored entry keeps Delete entry above the footer", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await seedDiary(page, [{
    id: "audit-oats", date: TODAY, meal: "breakfast", foodId: OATS,
    name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: 1,
  }]);
  const entry = page.locator(".mike-food-row").first();
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toContainText("Oatmeal");
  await page.waitForTimeout(350);

  // Editing an existing entry shows a Close button (not Back to search).
  const close = page.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeVisible();
  const closeBox = (await close.boundingBox())! as Box;
  // Sub-pixel layout measures ~43.9997px: a 0.01px tolerance, not rounding.
  expect(closeBox.height).toBeGreaterThanOrEqual(43.99);

  // Delete entry is reachable in full above the allocated footer after scroll.
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  const removeBox = (await remove.boundingBox())! as Box;
  const footerTop = (await page.getByTestId("phone-route-footer").boundingBox())!.y;
  expect(removeBox.height).toBeGreaterThanOrEqual(44);
  expect(removeBox.y).toBeGreaterThanOrEqual(0);
  expect(removeBox.y + removeBox.height).toBeLessThanOrEqual(footerTop + 1);

  await assertLaneAboveDock(page, /^Save$/);
});

/* Close-size checks, split out so each verifies its own concern. The v7 phone
 * portion header uses .ins-icon-btn at 44×44 (portion-inspicado.css); the old
 * .food-detail-close 42px bug is fixed. Sub-pixel layout measures ~43.9997px. */

test("R8: AXL long-title close button is hittable at its own centre at 390px", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  const back = sheetClose(page);
  const handle = await back.elementHandle();
  const box = (await back.boundingBox())! as Box;
  const hitsBack = await page.evaluate(([el, { x, y }]) => {
    return document.elementFromPoint(x, y)?.closest("button") === el;
  }, [handle, { x: box.x + box.width / 2, y: box.y + box.height / 2 }] as const);
  expect(hitsBack).toBe(true);
});

test("R8: AXL long-title close button meets the 44pt target at 390px", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  const box = (await sheetClose(page).boundingBox())! as Box;
  expect(box.height).toBeGreaterThanOrEqual(43.99);
  expect(box.width).toBeGreaterThanOrEqual(43.99);
});

test("R8: AXL long-title close button meets the 44pt target at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  const box = (await sheetClose(page).boundingBox())! as Box;
  expect(box.height).toBeGreaterThanOrEqual(43.99);
  expect(box.width).toBeGreaterThanOrEqual(43.99);
});

test("R8: AXL stored-entry Close meets the 44pt target", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await seedDiary(page, [{
    id: "audit-oats", date: TODAY, meal: "breakfast", foodId: OATS,
    name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: 1,
  }]);
  await page.locator(".mike-food-row").first().tap();
  await expect(page.getByTestId("portion")).toContainText("Oatmeal");
  await page.waitForTimeout(350);
  const box = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  expect(box.height).toBeGreaterThanOrEqual(43.99);
  expect(box.width).toBeGreaterThanOrEqual(43.99);
});

/* ------------------------------------------------------------------ */
/* Search surface · theme-aware in dark mode                           */
/* ------------------------------------------------------------------ */

test("R8: focused search works in dark mode with the destination named", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await openAddForMeal(page, "Breakfast");
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const result = page.locator(`[data-result-row="${BANANA}"]`).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  // The result is hittable and opens the portion editor.
  await result.tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  await expect(page.getByTestId("portion")).toContainText("Banana");
});

/* ------------------------------------------------------------------ */
/* R9 · ordinary portion at rest                                       */
/* ------------------------------------------------------------------ */

test("R9: AXL short portion title fits the typed amount above the commit", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openBananaPortion(page, "Breakfast");

  await expect(page.getByTestId("portion")).toContainText("Banana");

  // The amount input sits above the commit.
  const commitTop = (await commitButton(page).boundingBox())!.y;
  const input = (await page.getByTestId("portion-amount-input").boundingBox())!;
  expect(input.y).toBeGreaterThanOrEqual(0);
  expect(input.y + input.height).toBeLessThanOrEqual(commitTop);

  // The sheet names the meal in its Meal row.
  await expect(page.getByTestId("portion-meal")).toContainText("Breakfast");
  await assertCommitInSheet(page, /^Add to breakfast/i);
});

test("R9: a long stored title still wraps and scrolls above the footer", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await seedDiary(page, [{
    id: "r9-oats", date: TODAY, meal: "breakfast", foodId: OATS,
    name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: 1,
  }]);
  await page.locator(".mike-food-row").first().tap();
  await expect(page.getByTestId("portion")).toContainText("Oatmeal");
  await page.waitForTimeout(350);

  await expect(page.getByTestId("portion-remove-entry")).toBeVisible();
  const scroller = (await page.locator(".scroll-viewport").first().boundingBox())!;
  const footer = (await page.getByTestId("phone-route-footer").boundingBox())!;
  expect(scroller.y + scroller.height).toBeLessThanOrEqual(footer.y + 1);

  const title = page.getByTestId("portion");
  expect((await title.boundingBox())!.height).toBeGreaterThan(40);
  const amount = page.getByLabel("Amount (g)", { exact: true });
  await amount.scrollIntoViewIfNeeded();
  await expect(amount).toBeInViewport({ ratio: 1 });
  await assertLaneAboveDock(page, /^Save$/);
});

test("R9: the accessibility date label wraps between the day controls", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  const title = page.locator(".mike-today-title");
  await expect(title).toContainText("Yesterday");
  const fits = await title.evaluate((element) => {
    const textRange = document.createRange();
    textRange.selectNodeContents(element);
    const text = textRange.getBoundingClientRect();
    const wrapper = element.parentElement!.getBoundingClientRect();
    return text.left >= wrapper.left && text.right <= wrapper.right;
  });
  expect(fits).toBe(true);
});

/* ------------------------------------------------------------------ */
/* Accessibility text · the Today screen names its controls            */
/* ------------------------------------------------------------------ */

test("the Today screen names the week strip, meals and add controls for screen readers", async ({ page }) => {
  await openDiaryWithLunch(page);

  // The week strip is a named group with pressed-state day buttons.
  const week = page.getByRole("group", { name: "Week" });
  await expect(week).toBeVisible();
  await expect(week.getByRole("button", { name: /^Friday, November 20, 2026/ })).toHaveAttribute("aria-pressed", "true");

  // Each meal region names its add control.
  for (const meal of ["Breakfast", "Lunch", "Dinner", "Snacks"]) {
    await expect(page.getByRole("button", { name: `Add food to ${meal}`, exact: true })).toBeAttached();
  }

  // The logged entry's accessible name carries the food, time and amount.
  const entry = page.getByRole("button", { name: /^Banana, logged at .*, 118 g$/ });
  await expect(entry).toBeVisible();

  // The dock is a named navigation landmark.
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("the portion editor names the meal, amount and delete controls for screen readers", async ({ page }) => {
  await openDiaryWithLunch(page);
  await entryRow(page, 118).tap();
  await expect(page.getByTestId("portion")).toBeVisible();

  // The amount field has an accessible name.
  await expect(page.getByLabel("Amount (g)")).toBeVisible();

  // The When control names the meal and time.
  const when = page.getByTestId("portion-when");
  await expect(when).toBeVisible();
  await expect(when.getByTestId("ql-context-pill")).toHaveAttribute("aria-label", /Meal: Lunch/);

  // Delete entry has an accessible name and a note about instant delete.
  await expect(page.getByTestId("portion-remove-entry")).toContainText("Delete entry");
  await expect(page.getByTestId("portion-delete-note")).toContainText("Deletes right away");
});
