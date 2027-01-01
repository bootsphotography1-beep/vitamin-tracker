import { expect, test, type Locator, type Page } from "@playwright/test";

/* Mike audit accessibility · Build 162.
 *
 * Ported 2026-12-20 from the focused-search (R8) and Nutrition profile (R9
 * fixer) tests that the revised diary suite dropped from
 * mike-audit-regressions.spec.ts. What changed since those tests were written:
 *
 * - The first-run walkthrough is gone from the add path: tests seed a fully
 *   onboarded device (v7 buddy intro done, first-meal walkthrough finished,
 *   premium claimed, streak sheet dismissed) and open Add food from a per-meal
 *   button. The focused-search markers (kb-open, mike-search-focused,
 *   data-mike-focus-result) are unchanged.
 * - The NutritionProfileEditor screen ("Nutrition profile" title, ns-profile-
 *   close) is no longer rendered anywhere; the profile now lives on the You
 *   screen (header avatar → More → identity card), whose head is a .mo-head
 *   row: h1.mike-page-title "You" plus a "Back" button (mo-back). The You head
 *   stays one flex row at every text size, entry moves focus to the title
 *   (asserted in assertYouHead), and Back meets the 44pt minimum target size
 *   in both dimensions.
 * - The two old test.fail PRODUCT BUG checks (first result above the keyboard
 *   top, first result hittable at AXL) are ported as ordinary tests.
 *
 * Everything runs offline: the fixture is localStorage-only and every
 * non-localhost request (online food search, sync, analytics) is aborted.
 */

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const NOON = new Date(2026, 10, 20, 12); // Fri, Nov 20 2026, 12:00 local
const TODAY = "2026-11-20";
const BANANA = "usda-173944";
/** Simulated on-screen keyboard: the visual viewport shrinks to this height. */
const KEYBOARD_TOP = 478;

interface Box { x: number; y: number; width: number; height: number }

/** Seeds a fully onboarded device and aborts every outbound request. */
async function seedDiary(page: Page, diary: Array<Record<string, unknown>> = []) {
  await page.clock.setFixedTime(NOON);
  await page.route(/^https?:\/\/(?!localhost:)/, (route) => route.abort());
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

/** Opens the Add food sheet for a specific meal via its per-meal + button. */
async function openAddForMeal(page: Page, meal: "Breakfast" | "Lunch" | "Dinner" | "Snacks") {
  const add = page.getByRole("button", { name: `Add food to ${meal}`, exact: true });
  await add.scrollIntoViewIfNeeded();
  await add.tap();
  await page.getByTestId("log-menu-search").tap();
  await expect(page.getByRole("dialog", { name: "Add food", exact: true })).toBeVisible();
}

/** AXL focused search with the keyboard raised: shared setup for the R8 ports. */
async function openAxlFocusedSearch(page: Page) {
  await setAccessibilityExtraLarge(page);
  await openDiaryWithLunch(page);
  await openAddForMeal(page, "Breakfast");
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  // Results render async after the query; wait before raising the keyboard.
  await expect(firstResult(page)).toBeAttached();
  await raiseKeyboard(page, KEYBOARD_TOP);
  await expect(page.locator("html")).toHaveClass(/kb-open/);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);
}

/** The first search result row, marked by the shell for keyboard reveal. */
function firstResult(page: Page) {
  return page.locator("[data-mike-focus-result]");
}

/* ------------------------------------------------------------------ */
/* Focused search · Banana first result with the keyboard up (R8)      */
/* ------------------------------------------------------------------ */

test("focused search at AXL shows the Banana first result with the keyboard up", async ({ page }) => {
  await openAxlFocusedSearch(page);

  // The destination stays named while the chrome compacts around the query.
  await expect(page.getByTestId("search-destination")).toContainText("Breakfast");
  await expect(page.getByTestId("search-destination")).toContainText("Fri, Nov 20");
  // Typing demotes the scanner: no barcode action while a query is present.
  await expect(page.getByRole("button", { name: "Scan barcode" })).toHaveCount(0);

  const first = firstResult(page);
  await expect(first).toContainText("Banana");
  const box = (await first.boundingBox())! as Box;
  expect(box.y).toBeGreaterThanOrEqual(0);
});

test("focused search at AXL keeps the first result above the keyboard top", async ({ page }) => {
  await openAxlFocusedSearch(page);
  const box = (await firstResult(page).boundingBox())! as Box;
  expect(box.y + box.height).toBeLessThanOrEqual(KEYBOARD_TOP);
});

test("focused search at AXL hit-tests the first result and opens Banana with one tap", async ({ page }) => {
  await openAxlFocusedSearch(page);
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
  await expect(page.getByTestId("portion")).toBeVisible();
  await expect(page.getByTestId("portion")).toContainText("Banana");
});

test("focused search uses the same theme-aware surface in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openDiaryWithLunch(page);
  await openAddForMeal(page, "Breakfast");
  await page.getByRole("searchbox", { name: "Search foods" }).fill("banana");
  await expect(firstResult(page)).toBeAttached();
  await raiseKeyboard(page, KEYBOARD_TOP);
  await expect(page.locator("html")).toHaveClass(/mike-search-focused/);

  const first = firstResult(page);
  const box = (await first.boundingBox())! as Box;
  expect(box.y + box.height).toBeLessThanOrEqual(KEYBOARD_TOP);

  // The focused row itself is transparent by design; the theme-aware surface
  // is the sheet behind it (--ins-bg) and the row's ink (--ins-ink). Both must
  // resolve to their dark-scheme tokens, not to a transparent or light value.
  const colors = await page.evaluate(() => {
    const resolve = (token: string, host: HTMLElement) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${token})`;
      host.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    const sheet = document.querySelector<HTMLElement>(".mike-add-sheet")!;
    const row = document.querySelector<HTMLElement>("[data-mike-focus-result]")!;
    return {
      sheetBg: getComputedStyle(sheet).backgroundColor,
      insBg: resolve("--ins-bg", sheet.parentElement!),
      rowColor: getComputedStyle(row).color,
      insInk: resolve("--ins-ink", row.parentElement!),
    };
  });
  expect(colors.sheetBg).not.toBe("rgba(0, 0, 0, 0)");
  expect(colors.sheetBg).toBe(colors.insBg);
  expect(colors.rowColor).toBe(colors.insInk);
  await expect(page.getByTestId("search-destination")).toContainText("Breakfast");
});

/* ------------------------------------------------------------------ */
/* Nutrition profile · the You screen head at larger text sizes (R9)   */
/* ------------------------------------------------------------------ */

/** Opens the current nutrition profile view: avatar → More → identity → You. */
async function openYou(page: Page) {
  await openDiaryWithLunch(page);
  await page.getByTestId("header-profile-avatar").tap();
  await expect(page.getByTestId("more-screen")).toBeVisible();
  await page.getByTestId("more-identity").tap();
  const you = page.getByTestId("you-screen");
  await expect(you).toBeVisible();
  // Let the slide transition finish: a mid-flight transform shrinks measured boxes.
  await page.waitForTimeout(350);
  return you;
}

/** A word split mid-line produces more than one client rect; each word must
 *  render as a single unbroken fragment. */
async function wordFragmentCounts(heading: Locator, words: string[]) {
  return heading.evaluate((element, wordList) => {
    const text = element.firstChild!;
    const counts: Record<string, number> = {};
    for (const word of wordList) {
      const index = (text.textContent ?? "").indexOf(word);
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      counts[word] = range.getClientRects().length;
    }
    return counts;
  }, words);
}

/** The You head keeps title and Back on one row, inside the screen, with no
 *  sideways overflow — at any text size. Returns the measured boxes. */
async function assertYouHead(page: Page, you: Locator, width: number) {
  const head = you.locator(".mo-head");
  const heading = you.locator("h1.mike-page-title");
  const back = you.getByTestId("mo-back");

  expect(await head.evaluate((el) => getComputedStyle(el).flexDirection)).toBe("row");
  await expect(heading).toHaveText("You");
  await expect(you.locator("h1")).toHaveCount(1);
  // Entry moves focus to the title: programmatic focus with preventScroll, no visible ring.
  await expect(heading).toBeFocused();

  const titleBox = (await heading.boundingBox())! as Box;
  const backBox = (await back.boundingBox())! as Box;
  // Back meets the 44pt minimum target size in both dimensions (WCAG 2.5.5),
  // allowing only sub-pixel layout tolerance.
  expect(backBox.width).toBeGreaterThanOrEqual(43.99);
  expect(backBox.height).toBeGreaterThanOrEqual(43.99);
  expect(backBox.x).toBeGreaterThanOrEqual(0);
  expect(backBox.x + backBox.width).toBeLessThanOrEqual(width + 1);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(width + 1);
  // Same row: Back stays to the right of the title, vertically overlapping it.
  expect(backBox.x).toBeGreaterThan(titleBox.x);
  expect(backBox.y).toBeLessThan(titleBox.y + titleBox.height);
  expect(titleBox.y).toBeLessThan(backBox.y + backBox.height);

  // Back is reachable: a centre hit test at its physical coordinate lands on it.
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el?.closest("[data-testid='mo-back']") ? "mo-back" : el?.tagName ?? "";
  }, { x: backBox.x + backBox.width / 2, y: backBox.y + backBox.height / 2 });
  expect(hit).toBe("mo-back");

  // Neither the head nor the page overflows sideways, and the title's words
  // stay intact.
  const fragments = await wordFragmentCounts(heading, ["You"]);
  expect(fragments.You).toBe(1);
  for (const el of [head, you]) {
    const overflow = await el.evaluate((node) => ({
      scroll: node.scrollWidth,
      box: Math.ceil(node.getBoundingClientRect().width),
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.box + 1);
  }

  return { heading, back, titleBox, backBox };
}

test("standard text keeps the You title and Back side by side", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const you = await openYou(page);
  const { heading } = await assertYouHead(page, you, 390);

  // Base display size (45px at standard text), not the accessibility clamp.
  expect(parseFloat(await heading.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(40);

  // The profile rows stay reachable by scroll.
  const age = you.getByTestId("you-age-row");
  await age.scrollIntoViewIfNeeded();
  await expect(age).toBeInViewport();
});

test("AXL light at 402×874 keeps the You head on one row with no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "light" });
  const you = await openYou(page);
  const { heading } = await assertYouHead(page, you, 402);

  // The accessibility title scale (clamp(26px, 7.2vw, 33px) scaled by the
  // 180% text adjust) grows past the 45px standard display size.
  const fontSize = parseFloat(await heading.evaluate((el) => getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThan(45);

  // A lower profile row stays reachable by scroll at AXL.
  const activity = you.getByTestId("you-activity-row");
  await activity.scrollIntoViewIfNeeded();
  await expect(activity).toBeInViewport();
});

test("AXL light at 320×568 keeps each word intact with no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "light" });
  const you = await openYou(page);
  await assertYouHead(page, you, 320);
});

test("AXL dark uses the dark ink token and keeps one h1 on the You screen", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await setAccessibilityExtraLarge(page);
  await page.emulateMedia({ colorScheme: "dark" });
  const you = await openYou(page);
  const { heading } = await assertYouHead(page, you, 402);

  const colors = await page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue("--mo-ink").trim();
    const probe = document.createElement("span");
    probe.style.color = token;
    document.body.appendChild(probe);
    const tokenRgb = getComputedStyle(probe).color;
    probe.remove();
    return {
      token,
      tokenRgb,
      heading: getComputedStyle(
        document.querySelector('[data-testid="you-screen"] .mo-title')!,
      ).color,
    };
  });
  expect(colors.token).toBeTruthy();
  expect(colors.heading).toBe(colors.tokenRgb);
  await expect(you.locator("h1")).toHaveCount(1);
  await expect(heading).toHaveText("You");
});
