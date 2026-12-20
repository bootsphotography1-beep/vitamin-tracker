import { expect, test, type Page } from "@playwright/test";

/* Mike audit · first-meal focused search · Build 162.
 *
 * Ports the three R8 walkthrough focused-search checks from
 * mike-audit-regressions.spec.ts (HEAD) onto the FIRST-MEAL flow itself.
 * The ordinary Add food ports of the same checks live in
 * mike-audit-accessibility.spec.ts and are not duplicated here.
 *
 * Reachability (verified against src at this HEAD):
 * - src/App.tsx FirstMealHost still renders FirstMealFlow on a true first
 *   run, gated behind V7Intro (buddy → GLP-1) until mike.v7.buddy.introDone.
 * - The true-first-run welcome is InspicadoWelcome ("What's in your meal?",
 *   data-layout="inspicado"); its fm-get-started CTA ("Log my first meal")
 *   starts the meal-first run: FirstMealFlow.onGetStarted calls
 *   api.startMealNow(mealSlotForNow()), skipping the old name / journey /
 *   nutrition-setup / meal-picker steps, straight onto FirstMealAddFood.
 * - The empty draft's "Search for a food" pill (fm-add-another-food) opens
 *   search mode (data-testid="fm-search"), which reuses SearchScreen in draft
 *   mode — the same focused-search markers the R8 tests asserted
 *   (kb-open, mike-search-focused, data-mike-focus-result, data-result-row).
 *
 * What changed since the R8 tests were written, and how each original
 * assertion maps onto the current UI:
 * - The old walkthrough steps (fm-name-skip, fm-journey-begin, ns-*,
 *   fm-meal-snacks, fm-log-a-meal-confirm) no longer exist on a first run;
 *   the current UI steps are walked instead (V7 intro → welcome →
 *   meal-first food step → search pill).
 * - The destination chip is .food-v3-meal-chip (was .fm-chip) and reads
 *   "Lunch · Fri, Nov 20" at the pinned noon clock (was "Snacks · …" from
 *   the old meal picker).
 * - Scanner demotion is now conditional rendering: no "Scan barcode" button
 *   exists once a query is typed (was .barcode-open hidden).
 * - Draft mode now renders a "Create custom food" action (SearchScreen), but
 *   the focused state hides it (html.mike-search-focused .search-secondary {
 *   display: none }), so it is neither visible nor hittable while the
 *   keyboard is up — the same intent as the original count-zero check.
 * - The two old test.fail PRODUCT BUG checks (first result above the
 *   keyboard top, first result hittable and opened with one tap) are
 *   ordinary tests here: no expected failures, no weakened checks. A genuine
 *   failure is a product regression to report, not an expectation to encode.
 *
 * Everything runs offline: no bloom:v1 seed at all (a true first run on a
 * fresh device), the clock is pinned to Friday 2026-11-20 12:00 local so the
 * meal-first run opens a lunch draft, and every non-localhost request is
 * aborted.
 */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

// The first navigation after a dev-server start compiles the whole app:
// measured cold load exceeds the 30 s default under host load, while a warm
// run walks the full flow in ~13 s. Not a hang guard.
test.setTimeout(90_000);

const NOON = new Date(2026, 10, 20, 12); // Fri, Nov 20 2026, 12:00 local → lunch
/** Simulated on-screen keyboard: the visual viewport shrinks to this height. */
const KEYBOARD_TOP = 478;

interface Box { x: number; y: number; width: number; height: number }

/** Accessibility Extra Large text, as the shell publishes it. */
async function setAccessibilityExtraLarge(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.setAttribute("data-mike-large-text", "");
      document.documentElement.style.setProperty("--mike-text-adjust", "180%");
    }, { once: true });
  });
}

/** Raises the simulated keyboard by shrinking the visual viewport. */
async function raiseKeyboard(page: Page, height: number) {
  await page.evaluate((h) => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { value: h, configurable: true });
    vv.dispatchEvent(new Event("resize"));
  }, height);
}

/** The first search result row, marked by the shell for keyboard reveal. */
function firstResult(page: Page) {
  return page.locator("[data-mike-focus-result]");
}

/**
 * Walks the current true-first-run UI to the first-meal search, offline:
 * V7 intro (buddy → GLP-1) → the "Log my first meal" welcome → the
 * meal-first food step (lunch at the pinned noon) → the search pill.
 */
async function openFirstMealSearch(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(NOON);
  await page.route(/^https?:\/\/(?!localhost:)/, (route) => route.abort());
  await page.goto("/");

  // V7Intro gates the first-run flow on a fresh device (App.tsx showsIntro).
  await expect(page.getByRole("dialog", { name: "Choose your buddy" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("radio", { name: /Sprig/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "GLP-1 medications" })).toBeVisible();
  await page.getByRole("radio", { name: /^No/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // The first-run welcome: "Log my first meal" starts the meal-first run.
  await expect(page.getByTestId("fm-get-started")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("fm-get-started").click();

  // Straight onto the food step for the current meal (lunch at noon)…
  await expect(page.getByTestId("fm-add-food")).toBeVisible({ timeout: 30_000 });
  // …whose empty draft offers the search pill.
  await page.getByTestId("fm-add-another-food").click();
  await expect(page.getByTestId("fm-search")).toBeVisible({ timeout: 30_000 });
}

/** AXL first-meal search with "banana" typed and the keyboard raised:
 *  shared setup for the three R8 ports. */
async function openAxlFirstMealSearchWithKeyboard(page: Page) {
  await setAccessibilityExtraLarge(page);
  await openFirstMealSearch(page);
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  // Results render async after the query; wait before raising the keyboard.
  await expect(firstResult(page)).toBeAttached();
  await expect(firstResult(page)).toContainText("Banana");
  await raiseKeyboard(page, KEYBOARD_TOP);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);
}

test("first-meal focused search at AXL shows the Banana first result with the keyboard up", async ({ page }) => {
  await openAxlFirstMealSearchWithKeyboard(page);

  // The draft's destination stays named on its chip while the chrome compacts.
  const chip = page.getByTestId("fm-search").locator(".food-v3-meal-chip");
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(/Lunch · /);
  // Typing demotes the scanner: no barcode action while a query is present.
  await expect(page.getByRole("button", { name: "Scan barcode" })).toHaveCount(0);
  // Draft mode renders a "Create custom food" action, but the focused state
  // hides it (html.mike-search-focused .search-secondary), so it is neither
  // visible nor hittable while the keyboard is up.
  await expect(page.getByRole("button", { name: "Create custom food", includeHidden: true })).toBeHidden();

  const first = firstResult(page);
  await expect(first).toContainText("Banana");
  const box = (await first.boundingBox())! as Box;
  expect(box.y).toBeGreaterThanOrEqual(0);
});

test("first-meal focused search at AXL keeps the first result above the keyboard top", async ({ page }) => {
  await openAxlFirstMealSearchWithKeyboard(page);
  const box = (await firstResult(page).boundingBox())! as Box;
  expect(box.y + box.height).toBeLessThanOrEqual(KEYBOARD_TOP);
});

test("first-meal focused search at AXL hit-tests the first result and opens Banana with one tap", async ({ page }) => {
  await openAxlFirstMealSearchWithKeyboard(page);
  const first = firstResult(page);
  const box = (await first.boundingBox())! as Box;

  // A centre hit test at the physical coordinate lands on a result row.
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest("[data-result-row]")?.getAttribute("data-result-row") ?? "";
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit).toBeTruthy();

  // Coordinate tap BEFORE any pan: no action auto-scroll may move the row
  // out from under the finger.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("portion")).toHaveText("Banana");
});
