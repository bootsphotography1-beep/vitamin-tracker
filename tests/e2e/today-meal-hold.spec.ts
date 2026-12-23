import { expect, test, type Page } from "@playwright/test";

/* Opening or closing a meal on Today must not move the meal's header or anything above it, wherever the
 * page is scrolled. Every animation frame is sampled. The last test knocks the scroll position back
 * during an opening, which is what an iPhone did, and expects it to be put right. */

test.use({ timezoneId: "America/Denver", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const MEALS = ["breakfast", "lunch", "dinner", "snacks"];

async function seed(page: Page) {
  await page.clock.setSystemTime(new Date("2026-12-09T02:00:00.000Z"));
  await page.goto("/");
  await page.evaluate((meals) => {
    localStorage.clear();
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    const diary = meals.flatMap((meal, i) => Array.from({ length: 5 }, (_, k) => ({
      id: `${meal}${k}`, date: "2026-12-08", foodId: "usda-173904", grams: 80, name: `Rolled oats ${k + 1}`, meal, addedAt: i * 10 + k,
    })));
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary, customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, MEALS);
  await page.reload();
  await expect(page.locator('[data-diary-meal="lunch"] .mike-meal-lead')).toBeVisible();
  // Today's one-time entry reveal has finished.
  await page.waitForTimeout(1200);
}

/** Puts the Lunch header `fromTop` px below the top of the scroller (or as near as the page allows). */
async function placeLunch(page: Page, fromTop: number) {
  await page.evaluate((offset) => {
    const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
    const lead = document.querySelector('[data-diary-meal="lunch"] .mike-meal-lead')!;
    scroller.scrollTop += lead.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
  }, fromTop);
  await page.waitForTimeout(400);
}

/** Taps Lunch and returns the furthest the pinned things moved, in px, over the whole animation. */
async function tapLunch(page: Page, { knockBack = 0 } = {}) {
  return page.evaluate(async (knock) => {
    const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
    const lead = document.querySelector<HTMLElement>('[data-diary-meal="lunch"] .mike-meal-lead')!;
    const pinned = [".mike-today-head", '[data-widget="summary"]', '[data-diary-meal="breakfast"]']
      .map((selector) => document.querySelector(selector)!)
      .concat(lead);
    const before = pinned.map((node) => node.getBoundingClientRect().top);
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    let worst = 0;
    let settled = 0;
    lead.click();
    for (let i = 0; i < 40; i += 1) {
      await frame();
      if (i === 2 && knock) scroller.scrollTop -= knock;
      settled = Math.max(...pinned.map((node, k) => Math.abs(node.getBoundingClientRect().top - before[k])));
      // The frame the knock lands in is the one being put right.
      if (!knock || i > 3) worst = Math.max(worst, settled);
    }
    return worst;
  }, knockBack);
}

const rows = (page: Page) => page.locator('[data-diary-meal="lunch"] .mike-meal-collapse');

for (const [where, fromTop] of [["near the top", 80], ["mid screen", 400], ["near the bottom", 650]] as const) {
  test(`Lunch opens and closes without moving the page, header ${where}`, async ({ page }) => {
    await seed(page);
    await placeLunch(page, fromTop);
    expect(await tapLunch(page)).toBeLessThan(1.5);
    await expect(rows(page)).toHaveAttribute("data-collapsed", "true");
    expect(await tapLunch(page)).toBeLessThan(1.5);
    await expect(rows(page)).toHaveAttribute("data-collapsed", "false");
  });
}

test("a scroll position knocked back while Lunch opens is restored", async ({ page }) => {
  await seed(page);
  await placeLunch(page, 300);
  await tapLunch(page);
  expect(await tapLunch(page, { knockBack: 300 })).toBeLessThan(1.5);
  await expect(rows(page)).toHaveAttribute("data-collapsed", "false");
});
