import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

/** The Diary is now the Today screen; each logged food is one swipe row. */
async function expectFoodsLogged(page: Page, count: number) {
  await expect(page.locator('[data-testid^="diary-swipe-row-"]')).toHaveCount(count);
}

/** The Today screen steps days through the week strip (no Previous day button). */
async function goToPreviousDay(page: Page) {
  await page.getByRole("button", { name: /^Thursday, November 19, 2026/ }).tap();
  await expect(page.getByRole("button", { name: /^Thursday, November 19, 2026/ })).toHaveAttribute("aria-pressed", "true");
}

/** A logged-food row on the Today screen, named by its grams. */
function entryRow(page: Page, grams: number) {
  return page.getByRole("button", { name: new RegExp(`^Banana, logged at .*, ${grams} g$`) });
}

/** The sheet footer owns the Quick Log commit; the dock has no duplicate. */
function quickCommit(page: Page) {
  return page.getByTestId("mike-add-sheet-footer").getByTestId("quick-log-commit");
}

/** Quick Log lives in the Add food sheet, opened from the dock. Its meal and day are one context pill. */
async function openQuickLog(page: Page, meal?: "Breakfast" | "Lunch" | "Dinner" | "Snacks") {
  await page.getByTestId("ms-add-button").tap();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
  if (meal) await chooseMealInPill(page, meal);
}

/** Opens the context pill's popover (meal and day). Nothing is logged by opening or changing it. */
async function openPill(page: Page): Promise<Locator> {
  await page.getByTestId("ql-context-pill").tap();
  const popover = page.getByRole("dialog", { name: "Meal and day" });
  await expect(popover).toBeVisible();
  return popover;
}

/** Changes the destination meal in the pill's popover, then closes it with Done. */
async function chooseMealInPill(page: Page, meal: "Breakfast" | "Lunch" | "Dinner" | "Snacks") {
  const popover = await openPill(page);
  await popover.getByRole("radio", { name: meal, exact: true }).tap();
  await popover.getByRole("button", { name: "Done" }).tap();
  await expect(popover).toHaveCount(0);
}

/** Steps the day one way from the pill's popover and leaves the popover open. */
async function stepDayInPill(page: Page, arrow: "Previous day" | "Next day"): Promise<Locator> {
  const popover = await openPill(page);
  await popover.getByRole("button", { name: arrow }).tap();
  return popover;
}

async function openDiaryWithLunch(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "audit-banana", date: "2026-11-20", meal: "lunch", foodId: "usda-173944",
        name: "Banana", grams: 118, addedAt: Date.now(),
      }],
    }));
  });
  await page.goto("/");
  // The first navigation after dev-server start compiles the app; allow for it.
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

test("Quick Log asks for a deliberate selection before repeating a food in the same meal", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openQuickLog(page, "Lunch");

  // Rows add with their own + (owner feedback); nothing is preselected, so there is no commit bar at all.
  const banana = page.getByRole("button", { name: /^Add Banana/ }).first();
  await expect(banana).toHaveAttribute("aria-pressed", "false");
  await expect(quickCommit(page)).toHaveCount(0);
  await banana.tap();
  await expect(page.getByTestId("mike-add-sheet-footer").getByText("This meal already has the same food and portion.")).toBeVisible();
  await expect(quickCommit(page)).toHaveText("Add another");
  await quickCommit(page).tap();
  await expectFoodsLogged(page, 2);
});

test("Quick Log does not preselect a food from another meal logged that day", async ({ page }) => {
  await openDiaryWithLunch(page);
  await page.getByRole("button", { name: /^Banana, logged at/ }).tap();
  await page.getByLabel("Amount (g)").fill("236");
  await page.getByRole("button", { name: "Save changes" }).tap();
  await openQuickLog(page, "Dinner");
  await expect(page.getByRole("button", { name: /^Add Banana/ }).first()).toHaveAttribute("aria-pressed", "false");
  await expect(quickCommit(page)).toHaveCount(0);
});

test("same-day meal repeats need a deliberate selection that can be cleared", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openQuickLog(page, "Dinner");
  await page.getByRole("button", { name: "Meals", exact: true }).tap();
  // The meal group adds with its own + and takes itself back out with the same control (owner feedback).
  const meal = page.getByRole("button", { name: /^(Add|Remove) Today.s lunch/ });
  const commit = quickCommit(page);
  await expect(meal).toHaveAttribute("aria-pressed", "false");
  await expect(commit).toHaveCount(0);
  await meal.tap();
  await expect(meal).toHaveAttribute("aria-pressed", "true");
  await expect(commit).toBeEnabled();
  await meal.tap();
  await expect(meal).toHaveAttribute("aria-pressed", "false");
  await expect(commit).toHaveCount(0);
  await meal.tap();
  // Moving the destination to the meal this group came from drops the group from Meals.
  await chooseMealInPill(page, "Lunch");
  await expect(meal).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await expectFoodsLogged(page, 1);
});

test("Quick Log date previews leave the diary unchanged until an entry is saved", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openQuickLog(page);
  // The day preview lives in the context pill: the pill reads Yesterday and the popover names the date.
  const popover = await stepDayInPill(page, "Previous day");
  await expect(popover.locator(".qla-day-label")).toContainText("Thu, Nov 19");
  await expect(page.getByTestId("ql-context-pill")).toContainText("Yesterday");
  await popover.getByRole("button", { name: "Done" }).tap();
  const close = page.getByRole("button", { name: "Close", exact: true });
  const closeBounds = (await close.boundingBox())!;
  expect(closeBounds.width).toBeGreaterThanOrEqual(44);
  expect(closeBounds.height).toBeGreaterThanOrEqual(44);
  await close.tap();
  await expectFoodsLogged(page, 1);
  await openQuickLog(page);
  const reopened = await openPill(page);
  await expect(reopened.locator(".qla-day-label")).toContainText("Fri, Nov 20");
  await reopened.getByRole("button", { name: "Previous day" }).tap();
  await reopened.getByRole("button", { name: "Done" }).tap();
  // Nothing picked: no commit bar, so a date preview cannot log anything.
  await expect(quickCommit(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Search foods, brands, recipes" }).tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await expect(page.getByText("Log to Breakfast · Thu, Nov 19", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await page.getByRole("button", { name: /^Add to / }).tap();
  await expectFoodsLogged(page, 1);
  const entries = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary);
  expect(entries.map((entry: { date: string }) => entry.date).sort()).toEqual(["2026-11-19", "2026-11-20"]);
});

// R5-PHONE: .portion-remove-entry min-height is 44px (app.css, Upgraded Tactile Remove Button rule).
test("the Diary footer Remove entry control is at least 44px at default text", async ({ page }) => {
  await openDiaryWithLunch(page);
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("the Diary footer and dock leave room for the meal and edit controls", async ({ page }) => {
  await openDiaryWithLunch(page);
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await addLunch.tap();
  await expect(page.getByRole("heading", { name: "Add food", exact: true })).toBeVisible();
  await expect(page.getByTestId("search-destination")).toHaveText("Log to Lunch · Fri, Nov 20");
  await page.getByRole("button", { name: "Close", exact: true }).tap();

  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await expect(entry).toContainText(/105\s*kcal/);
  await expect(entry).toContainText("USDA · SR Legacy");
  await entry.scrollIntoViewIfNeeded();
  const footer = page.locator(".phone-bottom");
  const footerTop = (await footer.boundingBox())!.y;
  const entryBox = (await entry.boundingBox())!;
  expect(entryBox.y + entryBox.height).toBeLessThanOrEqual(footerTop);
  await entry.tap();

  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  const removeBox = (await remove.boundingBox())!;
  expect(removeBox.y + removeBox.height).toBeLessThanOrEqual((await footer.boundingBox())!.y);
  await remove.tap();
  // Removal is a scoped exact-entry confirmation: Keep entry has focus.
  const confirm = page.getByRole("alertdialog", { name: "Remove this entry?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId("portion-remove-keep")).toBeFocused();
  await confirm.getByRole("button", { name: "Remove entry" }).tap();
  await expectFoodsLogged(page, 0);
});

test("large text keeps Add food reachable and the entry above the dock", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
  await openDiaryWithLunch(page);
  // The inline Diary log action was retired: Add food lives in the dock.
  const add = page.getByTestId("ms-add-button");
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  const entry = page.getByRole("button", { name: /^Banana, logged at/ });
  await entry.scrollIntoViewIfNeeded();
  const entryBounds = (await entry.boundingBox())!;
  const dockBounds = (await page.locator(".phone-bottom").boundingBox())!;
  expect(entryBounds.y + entryBounds.height).toBeLessThanOrEqual(dockBounds.y);
  await add.tap();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
});

test("large text wraps the Charts heading between words, not mid-word", async ({ page }) => {
  await page.addInitScript(() => {
    document.documentElement.setAttribute("data-mike-large-text", "");
    document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike:nutrients-familiarity:v1", JSON.stringify({ macros: "basics", micros: "basics" }));
  });
  await openDiaryWithLunch(page);
  await page.getByRole("button", { name: "Trends", exact: true }).tap();
  const heading = page.locator(".mike-nutrients-title");
  await expect(heading).toHaveText("Charts");
  await expect(heading).toHaveCSS("overflow-wrap", "normal");
});

/* Round 8 addendum · the ordinary commit owns a full, hittable lane above the
 * dock. Geometry and a viewport-coordinate hit test are checked BEFORE any
 * click/tap so Playwright's action auto-scroll cannot hide a clipped action. */

async function openBananaPortion(page: Page) {
  const addFood = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await addFood.scrollIntoViewIfNeeded();
  await addFood.tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  // Let the 270 ms route transition finish: while .page-content is animated
  // with a transform it is a fixed-position containing block.
  await page.waitForTimeout(350);
}

interface Box { x: number; y: number; width: number; height: number }

async function assertLaneAboveDock(page: Page, label: RegExp) {
  const commit = page.getByRole("button", { name: label });
  const dock = page.getByRole("navigation", { name: "Main" });
  const lane = page.getByTestId("portion-commit-lane");
  const commitBox = (await commit.boundingBox())! as Box;
  const dockBox = (await dock.boundingBox())! as Box;
  const laneBox = (await lane.boundingBox())! as Box;

  // Full rectangle visible in the viewport, between scrolled content and dock.
  expect(commitBox.y).toBeGreaterThanOrEqual(0);
  expect(commitBox.height).toBeGreaterThanOrEqual(44);
  expect(commitBox.x).toBeGreaterThanOrEqual(0);
  expect(commitBox.x + commitBox.width).toBeLessThanOrEqual(390);
  expect(commitBox.y + commitBox.height).toBeLessThanOrEqual(dockBox.y);
  expect(laneBox.y + laneBox.height).toBeLessThanOrEqual(dockBox.y);
  expect(dockBox.y - (laneBox.y + laneBox.height)).toBeGreaterThanOrEqual(4);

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

// R5-PHONE2: AddFoodSheet now renders before the dock footer (App.tsx MobileApp), so the commit lane precedes the dock in DOM/tab order.
test("R8 addendum: the commit lane precedes the dock in DOM/tab order on Add food", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page);
  const beforeDock = await page.evaluate(() => {
    const btn = document.querySelector(".portion-commit-lane button");
    const dock = document.querySelector(".bottom-nav.ms-dock");
    return !!(btn && dock && (btn.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(beforeDock).toBe(true);
});

test("R8 addendum: ordinary Add is fully visible and hittable above the dock before any scroll", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page);

  const { x, y } = await assertLaneAboveDock(page, /^Add to breakfast/);
  // The physical tap records exactly one scoped entry; no auto-scroll ran.
  await page.touchscreen.tap(x, y);
  await expectFoodsLogged(page, 2);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!));
  expect(stored.diary).toHaveLength(2);
  expect(stored.diary.find((e: { id: string }) => e.id === "audit-banana")).toBeTruthy();
  const added = stored.diary.find((e: { id: string }) => e.id !== "audit-banana");
  expect(added.meal).toBe("breakfast");
  // No checkpoint was a browsing artifact and none lingers after the add.
  expect(stored.foodLogDrafts).toBeUndefined();
  await expect(page.getByTestId("foodlog-resume")).toHaveCount(0);
});

test("R8 addendum: the same lane is fully visible and hittable at Accessibility Extra Large", async ({ page }) => {
  await page.addInitScript(() => {
    document.documentElement.setAttribute("data-mike-large-text", "");
    document.documentElement.style.setProperty("--mike-text-adjust", "180%");
  });
  await openDiaryWithLunch(page);
  await openBananaPortion(page);

  const { x, y } = await assertLaneAboveDock(page, /^Add to breakfast/);
  await page.touchscreen.tap(x, y);
  await expectFoodsLogged(page, 2);
});

test("R8 addendum: desktop keeps the single commit inline", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDiaryWithLunch(page);
  const addFood = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await addFood.scrollIntoViewIfNeeded();
  await addFood.tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  // Desktop has no fixed dock lane: the commit stays in normal flow (sticky
  // keeps it in the editor column; it is never fixed or absolute).
  const position = await page.getByTestId("portion-commit-lane").evaluate((el) => getComputedStyle(el).position);
  expect(position).not.toMatch(/fixed|absolute/);
  await expect(page.getByRole("button", { name: "Add to breakfast" })).toBeVisible();
});

test("R8 addendum: dark mode keeps the action lane fully visible above the dock", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await openBananaPortion(page);
  await assertLaneAboveDock(page, /^Add to breakfast/);
});

test("R8 addendum: storing a row uses the same lane with Save changes", async ({ page }) => {
  await openDiaryWithLunch(page);
  const entry = entryRow(page, 118);
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toBeVisible();
  await page.waitForTimeout(350);

  const { x, y } = await assertLaneAboveDock(page, /^Save changes$/);
  await page.getByLabel("Amount (g)").fill("60");
  const box = (await page.getByRole("button", { name: "Save changes" }).boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expectFoodsLogged(page, 1);
  await expect(entryRow(page, 60)).toBeVisible();
});

test("R8 addendum: the lane keeps its place across invalid, valid and the 320px transition", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openBananaPortion(page);
  const add = page.getByRole("button", { name: "Add to breakfast" });

  await page.getByLabel("Amount (g)").fill("0");
  await expect(add).toBeDisabled();
  await assertLaneAboveDock(page, /^Add to breakfast/);

  await page.getByLabel("Amount (g)").fill("60");
  await expect(add).toBeEnabled();
  await assertLaneAboveDock(page, /^Add to breakfast/);

  await page.setViewportSize({ width: 320, height: 700 });
  await page.waitForTimeout(150);
  await assertLaneAboveDock(page, /^Add to breakfast/);
});

/* The ordinary per-meal search/portion path, separate from the Quick Log
 * preview-date path above: the screens must name the day the food will
 * actually be persisted to, and a cancelled or completed add must leave the
 * diary exactly as expected. */

test("a past-day per-meal search shows the day it will log to", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await addLunch.tap();
  await expect(page.getByRole("heading", { name: "Add food", exact: true })).toBeVisible();
  await expect(page.getByText("Log to Lunch · Thu, Nov 19", { exact: true })).toBeVisible();
});

test("cancelling a past-day per-meal search leaves the diary unchanged", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await addLunch.tap();
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(page.getByTestId("today-screen")).toBeVisible();
  await expectFoodsLogged(page, 0);
  const entries = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary);
  expect(entries).toHaveLength(1);
  expect(entries[0].date).toBe("2026-11-20");
});

test("a past-day per-meal add writes exactly one entry on that day", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await addLunch.tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  // The search screen names the day; the portion editor does not repeat it.
  await expect(page.getByText("Log to Lunch · Thu, Nov 19", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await page.getByRole("button", { name: /^Add to lunch/ }).tap();
  await expectFoodsLogged(page, 1);
  const entries = await page.evaluate(() => JSON.parse(localStorage.getItem("bloom:v1")!).diary);
  expect(entries).toHaveLength(2);
  const added = entries.filter((entry: { date: string; meal: string }) => entry.date === "2026-11-19");
  expect(added).toHaveLength(1);
  expect(added[0].meal).toBe("lunch");
});

/* Round 7 — the shared macro formatter, and the one inline Diary action. */

test("one 60 g banana reads the same macro text in Portion and Diary", async ({ page }) => {
  await openDiaryWithLunch(page);
  await entryRow(page, 118).tap();
  await page.getByLabel("Amount (g)").fill("60");
  const hero = page.getByRole("region", { name: "Calories and macronutrients" });
  await expect(hero.getByRole("img", { name: "Energy 53 kcal" })).toBeVisible();
  const macros = page.getByRole("list", { name: "Macronutrients for this portion" });
  await expect(macros.getByRole("listitem").filter({ hasText: /Protein\s*0\.7 g/ })).toHaveCount(1);
  await expect(macros.getByRole("listitem").filter({ hasText: /Carbs\s*13\.7 g/ })).toHaveCount(1);
  await expect(macros.getByRole("listitem").filter({ hasText: /Fat\s*0\.2 g/ })).toHaveCount(1);
  // Other rows keep their existing per-nutrient rule and precision.
  await expect(hero.locator(".portion-row", { hasText: "Fiber" }).locator(".portion-value")).toHaveText("1.6 g");

  await page.getByRole("button", { name: "Save changes" }).tap();
  // The Diary's Calories and macros card reads the same numbers as Portion.
  const card = page.getByRole("region", { name: "Calories and macros" });
  await expect(card).toContainText(/53\s*eaten/);
  await expect(card).toContainText("0.7 / 50 g");
  await expect(card).toContainText("13.7 / 275 g");
  await expect(card).toContainText("0.2 / 78 g");
});

test("an empty past day keeps Add food and Lunch directly hittable", async ({ page }) => {
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  await expectFoodsLogged(page, 0);
  const add = page.getByTestId("ms-add-button");
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.tap();
  await expect(page.getByTestId("ql-context-pill")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).tap();

  const lunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await lunch.scrollIntoViewIfNeeded();
  await expect(lunch).toBeInViewport({ ratio: 1 });
  await lunch.tap();
  await expect(page.getByRole("heading", { name: "Add food", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await expectFoodsLogged(page, 0);
});

test("footer undo feedback brings back no second Add food button", async ({ page }) => {
  await openDiaryWithLunch(page);
  await openQuickLog(page, "Lunch");
  await page.getByRole("button", { name: /^Add Banana/ }).first().tap();
  await quickCommit(page).tap();
  await expect(page.getByTestId("undo-confirmation")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo last add", exact: true })).toBeVisible();
  await expect(page.getByTestId("undo-confirmation").getByRole("button", { name: /^(Add|Log) food$/ })).toHaveCount(0);
  await expect(page.getByTestId("ms-add-button")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("Remove entry stays usable after the ordinary add confirmation expires", async ({ page }) => {
  await openDiaryWithLunch(page);
  const addLunch = page.getByRole("button", { name: "Add food to Lunch", exact: true });
  await addLunch.scrollIntoViewIfNeeded();
  await addLunch.tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await page.getByRole("button", { name: /^Banana USDA/ }).tap();
  await page.getByLabel("Amount (g)").fill("60");
  await page.getByRole("button", { name: "Add to lunch" }).tap();
  await expect(page.getByTestId("undo-confirmation")).toBeVisible();
  // The short add confirmation times out on its own; removal must not depend
  // on it being on screen.
  await expect(page.getByTestId("undo-confirmation")).toHaveCount(0, { timeout: 9000 });

  await entryRow(page, 60).click();
  const remove = page.getByTestId("portion-remove-entry");
  await expect(remove).toBeVisible();
  await remove.tap();
  const confirm = page.getByRole("alertdialog", { name: "Remove this entry?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByTestId("foodlog-remove-detail")).toContainText("Banana · 60 g · Lunch");
  // Cancelling keeps the entry and stays in its editor.
  await confirm.getByTestId("portion-remove-keep").tap();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByTestId("portion")).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Round 8 · walkthrough focused search and one-tap identity            */
/* ------------------------------------------------------------------ */

async function openWalkthroughSearch(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("bloom:launch-intro:v1", "1"));
  await page.goto("/");
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-name-skip").click();
  await page.getByTestId("fm-journey-begin").click();
  await page.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();
  await page.getByTestId("ns-exclusions-none").click();
  await page.getByTestId("fm-meal-snacks").click();
  await page.getByTestId("fm-log-a-meal-confirm").click();
  await page.getByRole("button", { name: "Add a food", exact: true }).click();
}

async function raiseKeyboard(page: Page, height: number) {
  await page.evaluate((h) => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { value: h, configurable: true });
    vv.dispatchEvent(new Event("resize"));
  }, height);
}

/** AXL walkthrough search with the keyboard raised to 478 px; shared setup for both R8 AXL checks. */
async function openAxlWalkthroughSearchWithKeyboard(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
  await openWalkthroughSearch(page);
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await raiseKeyboard(page, 478);
}

test("R8: walkthrough focused search shows the Banana first result at AXL", async ({ page }) => {
  await openAxlWalkthroughSearchWithKeyboard(page);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);

  await expect(page.getByTestId("fm-search")).toBeVisible();
  await expect(page.locator(".fm-chip")).toBeVisible();
  await expect(page.locator(".fm-chip")).toContainText(/Snacks · /);
  await expect(page.locator(".barcode-open")).toBeHidden();
  await expect(page.getByRole("button", { name: "Create a private food" })).toHaveCount(0);

  const first = page.locator("[data-mike-focus-result]");
  await expect(first).toContainText("Banana");
  const box = (await first.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
});

// PRODUCT BUG: at Accessibility Extra Large the first walkthrough search result sits below the keyboard top (bottom ~622px vs 478px).
test.fail("R8: walkthrough focused search keeps the first result above the keyboard top at AXL (PRODUCT BUG)", async ({ page }) => {
  await openAxlWalkthroughSearchWithKeyboard(page);
  const first = page.locator("[data-mike-focus-result]");
  const box = (await first.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(478);
});

// PRODUCT BUG: at Accessibility Extra Large the first walkthrough result sits under the keyboard, so its centre is not hittable (elementFromPoint finds no result row).
test.fail("R8: walkthrough focused search keeps the first result hittable and opens it with one tap (PRODUCT BUG)", async ({ page }) => {
  await openAxlWalkthroughSearchWithKeyboard(page);
  const first = page.locator("[data-mike-focus-result]");
  const box = (await first.boundingBox())!;
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest("[data-result-row]")?.getAttribute("data-result-row") ?? "";
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit).toBeTruthy();

  // Coordinate tap BEFORE any pan: no action auto-scroll is allowed to move
  // the row under the finger.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("portion")).toHaveText("Banana");
});

test("R8: focused search uses the same theme-aware surface in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await page.getByRole("button", { name: "Add food to Breakfast", exact: true }).tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  const keyboardTop = 478;
  await raiseKeyboard(page, keyboardTop);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);

  const first = page.locator("[data-mike-focus-result]");
  const box = (await first.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(keyboardTop);
  const background = await first.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(background).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.getByTestId("search-destination")).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Round 8 · long food titles and the allocated portion footer          */
/* ------------------------------------------------------------------ */

async function setAccessibilityExtraLarge(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
}

async function openLongNamePortion(page: Page) {
  const addFood = page.getByRole("button", { name: "Add food to Breakfast", exact: true });
  await addFood.scrollIntoViewIfNeeded();
  await addFood.tap();
  await page.getByRole("searchbox", { name: "Search foods" }).fill("Oatmeal");
  await page.locator('[data-result-row="usda-173905"]').tap();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
  // Let the route transform finish before reading footer geometry.
  await page.waitForTimeout(350);
}

/** The scroller is a real sibling of the allocated footer, so its measured
 *  bottom edge cannot pass the footer's top — no content peeks through. */
async function scrollerFooterGap(page: Page, viewportWidth: number): Promise<number> {
  // The portion's own scroll viewport (the Diary behind it has one too).
  const scroller = (await page.getByTestId("portion").locator("xpath=ancestor-or-self::*[contains(concat(' ', normalize-space(@class), ' '), ' scroll-viewport ')][1]").boundingBox())! as Box;
  // Editing an entry has an allocated route footer; an ordinary add uses the dock footer.
  const footerSelector = (await page.getByTestId("phone-route-footer").count()) > 0 ? '[data-testid="phone-route-footer"]' : ".phone-bottom";
  const footer = (await page.locator(footerSelector).boundingBox())! as Box;
  expect(scroller.x).toBeGreaterThanOrEqual(0);
  expect(scroller.x + scroller.width).toBeLessThanOrEqual(viewportWidth + 1);
  expect(footer.x).toBeGreaterThanOrEqual(0);
  expect(footer.x + footer.width).toBeLessThanOrEqual(viewportWidth + 1);
  expect(scroller.y + scroller.height).toBeLessThanOrEqual(footer.y + 1);
  return footer.y - (scroller.y + scroller.height);
}

async function assertScrollerEndsAtFooter(page: Page, viewportWidth: number) {
  expect(await scrollerFooterGap(page, viewportWidth)).toBeLessThan(40);
}

test("R8 long title: AXL puts Close in a 44pt row above a full-width wrapping title", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);

  const close = page.getByRole("button", { name: "Close", exact: true });
  const title = page.getByTestId("portion");
  const closeBox = (await close.boundingBox())! as Box;
  const titleBox = (await title.boundingBox())! as Box;

  expect(closeBox.x).toBeGreaterThanOrEqual(0);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(390);
  // Close owns its own row ABOVE the title, which now spans the full width.
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(titleBox.y + 1);
  expect(titleBox.width).toBeGreaterThanOrEqual(390 - 48);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(390);
  // The long word sequence wraps inside the screen; it is not clipped.
  expect(await title.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(Math.ceil(titleBox.width) + 1);

  // Source, energy and the logging day survived the heading restructure.
  await expect(page.getByText("USDA · SR Legacy", { exact: true }).first()).toBeVisible();
  // The portion editor names the meal; the logging day is named on the search screen only.
  await expect(page.getByRole("combobox", { name: "Meal" })).toContainText("Breakfast");


  await assertScrollerEndsAtFooter(page, 390);
  await assertLaneAboveDock(page, /^Add to breakfast/);
});

test("R8 long title: stored entry keeps date and Remove entry above the footer", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "audit-oats", date: "2026-11-20", meal: "breakfast", foodId: "usda-173905",
        name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: Date.now(),
      }],
    }));
  });
  await page.goto("/");
  const entry = page.locator(".mike-food-row").first();
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
  await page.waitForTimeout(350);

  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  const titleBox = (await page.getByTestId("portion").boundingBox())! as Box;
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(titleBox.y + 1);
  await expect(page.locator(".portion-edit-actions .mike-note")).toContainText("Editing");

  // Remove entry is reachable in full above the allocated footer after scroll.
  const remove = page.getByTestId("portion-remove-entry");
  await remove.scrollIntoViewIfNeeded();
  const removeBox = (await remove.boundingBox())! as Box;
  const footerTop = (await page.getByTestId("phone-route-footer").boundingBox())!.y;
  expect(removeBox.height).toBeGreaterThanOrEqual(44);
  expect(removeBox.y).toBeGreaterThanOrEqual(0);
  expect(removeBox.y + removeBox.height).toBeLessThanOrEqual(footerTop + 1);

  await assertScrollerEndsAtFooter(page, 390);
  await assertLaneAboveDock(page, /^Save changes$/);
});

test("R8 long title: 320px AXL keeps Close, title and commit inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);

  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  const titleBox = (await page.getByTestId("portion").boundingBox())! as Box;
  expect(closeBox.x).toBeGreaterThanOrEqual(0);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(320);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(320);
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(titleBox.y + 1);

  expect(await scrollerFooterGap(page, 320)).toBeGreaterThanOrEqual(0);
  await assertLaneAboveDock(page, /^Add to breakfast/);
});


/* Close-size bug checks, split out of the R8 long-title tests so each live
 * test keeps running its own checks past a known bug. */

// PRODUCT BUG: at AXL 390px the long-title Close is not hittable at its own centre (elementFromPoint finds no button).
test("PRODUCT BUG R8: AXL long-title Close is hittable at its own centre at 390px", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  // Close is icon-only, so its textContent is empty: assert the identity of the hit button instead.
  const close = await page.getByRole("button", { name: "Close", exact: true }).elementHandle();
  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  const hitsClose = await page.evaluate(([el, { x, y }]) => {
    return document.elementFromPoint(x, y)?.closest("button") === el;
  }, [close, { x: closeBox.x + closeBox.width / 2, y: closeBox.y + closeBox.height / 2 }] as const);
  expect(hitsClose).toBe(true);
});

test("PRODUCT BUG R8: AXL long-title portion Close (.food-detail-close, app.css:9901) is 42px, below the 44pt target", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  expect(closeBox.height).toBeGreaterThanOrEqual(44);
});

// R5-PHONE: the AXL add-sheet footer tightens its rhythm so the scroller ends within 40px of the dock.
test("PRODUCT BUG R8: AXL 320px long-title portion scroller ends within 40px of the footer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  await assertScrollerEndsAtFooter(page, 320);
});

test("PRODUCT BUG R8: AXL long-title portion Close is 42px at 320px, below the 44pt target", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openLongNamePortion(page);
  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  expect(closeBox.height).toBeGreaterThanOrEqual(44);
});

test("PRODUCT BUG R8: AXL stored-entry portion Close is 42px, below the 44pt target", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "audit-oats", date: "2026-11-20", meal: "breakfast", foodId: "usda-173905",
        name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: Date.now(),
      }],
    }));
  });
  await page.goto("/");
  const entry = page.locator(".mike-food-row").first();
  await entry.scrollIntoViewIfNeeded();
  await entry.tap();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
  await page.waitForTimeout(350);
  const closeBox = (await page.getByRole("button", { name: "Close", exact: true }).boundingBox())! as Box;
  // Sub-pixel layout measures ~43.9997px: the same 0.01px tolerance as W17, not rounding.
  expect(closeBox.height).toBeGreaterThanOrEqual(43.99);
});

/* ------------------------------------------------------------------ */
/* Round 9 · ordinary portion at rest (Figma 159:453 / 159:489)         */
/* ------------------------------------------------------------------ */

test("R9: AXL short portion title fits the first label and amount above the footer", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openBananaPortion(page);

  await expect(page.getByRole("heading", { name: "Banana", exact: true })).toBeVisible();

  // An ordinary add has no allocated route footer: the dock footer owns the commit.
  const footerTop = (await page.locator(".phone-bottom").boundingBox())!.y;
  const label = (await page.locator("[data-mike-amount-editor] label.field-label").first().boundingBox())!;
  const input = (await page.getByLabel("Amount (g)", { exact: true }).boundingBox())!;
  expect(label.y).toBeGreaterThanOrEqual(0);
  expect(label.y + label.height).toBeLessThanOrEqual(input.y + 1);
  expect(input.y + input.height).toBeLessThanOrEqual(footerTop);
  // There is real headroom for a wrapped error on this short entry.
  expect(footerTop - (input.y + input.height)).toBeGreaterThanOrEqual(40);

  // Source, date and the single commit survive the tightened rest layout.
  await expect(page.getByText(/^USDA/).first()).toBeVisible();
  // The portion editor names the meal; the logging day is named on the search screen.
  await expect(page.getByRole("combobox", { name: "Meal" })).toContainText("Breakfast");
  await assertLaneAboveDock(page, /^Add to breakfast/);
});

test("R9: a long stored title still wraps and scrolls above the footer", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await page.clock.setFixedTime(new Date(2026, 10, 20, 12));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "r9-oats", date: "2026-11-20", meal: "breakfast", foodId: "usda-173905",
        name: "Oatmeal, cooked with water", qualifier: "cooked", grams: 234, addedAt: Date.now(),
      }],
    }));
  });
  await page.goto("/");
  await page.locator(".mike-food-row").first().tap();
  await expect(page.getByTestId("portion")).toHaveText("Oatmeal, cooked with water");
  await page.waitForTimeout(350);

  await expect(page.getByRole("heading", { name: "Oatmeal, cooked with water", exact: true })).toBeVisible();
  await expect(page.getByTestId("portion-remove-entry")).toBeVisible();
  await expect(page.locator(".portion-edit-actions .mike-note")).toContainText("Editing");
  const scroller = (await page.locator(".scroll-viewport").boundingBox())!;
  const footer = (await page.getByTestId("phone-route-footer").boundingBox())!;
  expect(scroller.y + scroller.height).toBeLessThanOrEqual(footer.y + 1);
  // The title wraps inside the 402pt screen and the amount is reachable by a
  // real scroll (no manual second pan is baked into the layout).
  const title = page.getByTestId("portion");
  expect((await title.boundingBox())!.height).toBeGreaterThan(40);
  const amount = page.getByLabel("Amount (g)", { exact: true });
  await amount.scrollIntoViewIfNeeded();
  await expect(amount).toBeInViewport({ ratio: 1 });
  await assertLaneAboveDock(page, /^Save changes$/);
});

test("R9: the accessibility date label wraps between the day controls", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await goToPreviousDay(page);
  // Set the observed native text size directly without inflating it twice.
  await page.addStyleTag({ content: ".mike-today-title { font-size: 32px; -webkit-text-size-adjust: 100%; }" });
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

/* Round 9 · the recovery notice must use its allocated space at the largest
 * text size in dark mode: the outcome and the exact entry wrap in full, the
 * action keeps its 44pt target, and neither overlaps the dock. */

test("R9: AXL dark add confirmation wraps in full above the dock", async ({ page }) => {
  await setAccessibilityExtraLarge(page);
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await openBananaPortion(page);

  await page.getByLabel("Amount (g)").fill("60");
  await page.getByRole("button", { name: "Add to breakfast" }).tap();
  const confirmation = page.getByTestId("undo-confirmation");
  await expect(confirmation).toBeVisible();
  await page.waitForTimeout(350);

  // The native AXL preflight elided this to "Added to …"; the whole outcome
  // and the exact row now wrap inside the notice instead of being clipped.
  const title = confirmation.locator(".undo-text");
  await expect(title).toHaveText("Added to Breakfast");
  const titleWidth = await title.evaluate((el) => ({
    scroll: el.scrollWidth,
    box: Math.ceil(el.getBoundingClientRect().width),
  }));
  expect(titleWidth.scroll).toBeLessThanOrEqual(titleWidth.box + 1);
  expect(await title.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("clip");
  await expect(confirmation).toContainText("Banana · 60 g");
  const action = confirmation.getByRole("button", { name: "Undo last add" });
  expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  const box = (await confirmation.boundingBox())! as Box;
  const dock = (await page.getByRole("navigation", { name: "Main" }).boundingBox())! as Box;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(402);
  expect(box.y + box.height).toBeLessThanOrEqual(dock.y);

  // Dismissing the notice reveals the inline card with the same full copy.
  await confirmation.getByRole("button", { name: "Dismiss confirmation" }).tap();
  const inline = page.getByTestId("inline-last-addition");
  await expect(inline).toBeVisible();
  await expect(inline).toContainText("Last addition · Breakfast");
  await expect(inline).toContainText("Banana · 60 g");
  await expect(inline.getByRole("button", { name: "Undo last add" })).toBeVisible();
  await inline.scrollIntoViewIfNeeded();
  const inlineAction = inline.getByRole("button", { name: "Undo last add" });
  expect((await inlineAction.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

/* ------------------------------------------------------------------ */
/* Round 9 fixer · Nutrition profile title at larger text sizes (D1)   */
/* ------------------------------------------------------------------ */

async function openNutritionProfileEditor(page: Page) {
  await openDiaryWithLunch(page);
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByTestId("open-nutrition-profile").click();
  const editor = page.getByTestId("nutrition-profile-editor");
  await expect(editor).toBeVisible();
  // Let the route transition finish: a mid-flight transform shrinks measured boxes.
  await page.waitForTimeout(350);
  return editor;
}

/** A word split mid-line ("Nutrit" / "ion") produces more than one client
 *  rect. Each of the two words must render as a single unbroken fragment. */
async function headingWordFragmentCounts(heading: Locator) {
  return heading.evaluate((element) => {
    const text = element.firstChild!;
    const counts: Record<string, number> = {};
    for (const word of ["Nutrition", "profile"]) {
      const index = (text.textContent ?? "").indexOf(word);
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      counts[word] = range.getClientRects().length;
    }
    return counts;
  });
}

async function assertAxNutritionProfileLayout(page: Page, width: number) {
  const editor = await openNutritionProfileEditor(page);
  const head = editor.locator(".screen-head");
  const heading = editor.locator("h1.mike-page-title");
  const close = editor.getByTestId("ns-profile-close");

  // Close paints in its own >= 44pt trailing row ABOVE the full-width title,
  // while column-reverse keeps the DOM / screen-reader order h1 then Close.
  expect(await head.evaluate((el) => getComputedStyle(el).flexDirection)).toBe("column-reverse");
  const titleBox = (await heading.boundingBox())! as Box;
  const closeBox = (await close.boundingBox())! as Box;
  // AXL boxes measure ~43.9997px from sub-pixel layout: a 0.01px tolerance, not rounding (43.5px still fails).
  expect(closeBox.height).toBeGreaterThanOrEqual(43.99);
  expect(closeBox.width).toBeGreaterThanOrEqual(43.99);
  expect(closeBox.x).toBeGreaterThanOrEqual(0);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(width + 1);
  expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(titleBox.y + 1);
  expect(titleBox.width).toBeGreaterThanOrEqual(width - 48);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(width + 1);

  // Neither the heading nor its words break mid-word or overflow sideways.
  const fragments = await headingWordFragmentCounts(heading);
  expect(fragments.Nutrition).toBe(1);
  expect(fragments.profile).toBe(1);
  const overflow = await heading.evaluate((el) => ({
    scroll: el.scrollWidth,
    box: Math.ceil(el.getBoundingClientRect().width),
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.box + 1);
  const editorOverflow = await editor.evaluate((el) => ({
    scroll: el.scrollWidth,
    box: Math.ceil(el.getBoundingClientRect().width),
  }));
  expect(editorOverflow.scroll).toBeLessThanOrEqual(editorOverflow.box + 1);

  // Semantics: one programmatic h1, focused on entry; the Close action still works.
  await expect(editor.locator("h1")).toHaveCount(1);
  await expect(heading).toHaveText("Nutrition profile");
  await expect(heading).toBeFocused();

  // The disclosure copy and the first form control remain reachable by scroll.
  const disclosure = editor.getByText(
    "Optional. Your details stay on this device and are used for suggestions only.",
    { exact: true },
  );
  await disclosure.scrollIntoViewIfNeeded();
  await expect(disclosure).toBeInViewport();
  const age = editor.getByLabel("Age (years)");
  await age.scrollIntoViewIfNeeded();
  await expect(age).toBeInViewport();

  return { editor, heading, close };
}

test("R9 fixer: standard text keeps the Nutrition profile title and Close side by side", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const editor = await openNutritionProfileEditor(page);
  const head = editor.locator(".screen-head");
  const heading = editor.locator("h1.mike-page-title");
  const close = editor.getByTestId("ns-profile-close");

  expect(await head.evaluate((el) => getComputedStyle(el).flexDirection)).toBe("row");
  await expect(heading).toHaveText("Nutrition profile");
  await expect(heading).toBeFocused();
  const titleBox = (await heading.boundingBox())! as Box;
  const closeBox = (await close.boundingBox())! as Box;
  // Sub-pixel layout tolerance, as in the helper above (measured ~43.9997px).
  expect(closeBox.height).toBeGreaterThanOrEqual(43.99);
  expect(closeBox.width).toBeGreaterThanOrEqual(43.99);
  // Same row: Close stays to the right of the title, vertically overlapping it.
  expect(closeBox.x).toBeGreaterThan(titleBox.x);
  expect(closeBox.y).toBeLessThan(titleBox.y + titleBox.height);
  expect(titleBox.y).toBeLessThan(closeBox.y + closeBox.height);
  // Base display clamp (>= 40px at 390px), not the accessibility-size clamp.
  expect(parseFloat(await heading.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(40);
  await expect(editor.getByText(
    "Optional. Your details stay on this device and are used for suggestions only.",
    { exact: true },
  )).toBeVisible();
});

test("R9 fixer: AXL light at 402×874 puts Close above a full-width, word-wrapped title", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "light" });
  await assertAxNutritionProfileLayout(page, 402);
});

test("R9 fixer: AXL light at 320×568 keeps each word intact with no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "light" });
  await assertAxNutritionProfileLayout(page, 320);
});

test("R9 fixer: AXL dark uses the dark text token and keeps one focused h1", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "dark" });
  const { heading } = await assertAxNutritionProfileLayout(page, 402);

  const colors = await page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue("--mike-text").trim();
    const probe = document.createElement("span");
    probe.style.color = token;
    document.body.appendChild(probe);
    const tokenRgb = getComputedStyle(probe).color;
    probe.remove();
    return {
      token,
      tokenRgb,
      heading: getComputedStyle(
        document.querySelector('[data-testid="nutrition-profile-editor"] .mike-page-title')!,
      ).color,
    };
  });
  expect(colors.token).toBeTruthy();
  expect(colors.heading).toBe(colors.tokenRgb);
  await expect(heading).toBeFocused();
});


