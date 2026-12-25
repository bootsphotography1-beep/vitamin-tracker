import { expect, test, type CDPSession, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.setTimeout(90_000);

const DAY = "2026-12-24";

async function open(page: Page, reducedMotion: "no-preference" | "reduce" = "no-preference", colorScheme: "light" | "dark" = "dark") {
  await page.emulateMedia({ colorScheme, reducedMotion });
  await page.route(/^https?:\/\/(?!localhost:)/, (route) => route.abort());
  await page.addInitScript((day) => {
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    const meals = ["breakfast", "lunch", "dinner", "snacks"];
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: Array.from({ length: 12 }, (_, i) => ({
        id: `d${i}`, date: day, meal: meals[i % 4], foodId: "usda-173944", name: "Banana", grams: 118, addedAt: i + 1,
      })),
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  }, DAY);
  await page.clock.setFixedTime(new Date(`${DAY}T12:00:00`));
  await page.goto("/");
  await expect(page.locator(".ms-dock-pill")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  return finger(page, cdp);
}

function finger(page: Page, cdp: CDPSession) {
  let at: [number, number] = [0, 0];
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y, id: 1 })) });
  return {
    async down(x: number, y: number) { at = [x, y]; await send("touchStart", [at]); },
    async to(x: number, y: number, steps = 12, pause = 16) {
      const from = at;
      for (let i = 1; i <= steps; i++) {
        at = [from[0] + (x - from[0]) * (i / steps), from[1] + (y - from[1]) * (i / steps)];
        await send("touchMove", [at]);
        await page.waitForTimeout(pause);
      }
    },
    async up() { await send("touchEnd", []); },
  };
}

const shell = (page: Page) => page.locator(".phone-shell");
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const x = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
const leftovers = (page: Page) => page.locator(".mike-back-rail, .mike-pager-neighbor, .mike-blend-outgoing");

test("vertical scrolling keeps the full bar and add button in place", async ({ page }) => {
  const hand = await open(page);
  const nav = await box(page, ".ms-dock");
  const plus = await box(page, ".ms-add-button");
  await hand.down(200, 600);
  await hand.to(200, 380);
  await hand.up();
  await expect.poll(() => page.locator(".scroll-viewport").evaluate(el => el.scrollTop)).toBeGreaterThan(30);
  await page.waitForTimeout(450);
  expect(await box(page, ".ms-dock")).toEqual(nav);
  expect(await box(page, ".ms-add-button")).toEqual(plus);
  await expect(page.getByTestId("nav-tab-nutrients")).toHaveCSS("opacity", "1");
});

test("the pill and the pages follow a finger along the tab bar", async ({ page }) => {
  const hand = await open(page);
  const today = await box(page, "[data-testid='nav-tab-diary']");
  const trends = await box(page, "[data-testid='nav-tab-nutrients']");
  const pitch = trends.x - today.x;
  const y = today.y + today.height / 2;
  const start = today.x + today.width / 2;

  await hand.down(start, y);
  await hand.to(start + pitch / 2, y);
  await page.waitForTimeout(260);
  // Half way along the bar is half way between the pages.
  const pill = await box(page, ".ms-dock-pill");
  expect(Math.abs(pill.x + pill.width / 2 - (start + pitch / 2))).toBeLessThan(1.5);
  expect(Math.abs((await x(page, ".mike-pager-current")) + 195)).toBeLessThan(6);
  await expect(page.locator(".mike-pager-neighbor .tab-panel").first()).toBeAttached();

  // Back to where it began: nothing opens.
  await hand.to(start, y);
  await page.waitForTimeout(120);
  await hand.up();
  await expect(leftovers(page)).toHaveCount(0);
  await expect(shell(page)).toHaveAttribute("data-route", "diary");

  await hand.down(start, y);
  await hand.to(start + pitch, y);
  await hand.up();
  await expect(shell(page)).toHaveAttribute("data-route", "nutrients");
  await expect(leftovers(page)).toHaveCount(0);
  await expect(page.getByTestId("nav-tab-nutrients")).toHaveAttribute("aria-current", "page");
  expect(await page.locator(".mike-pager-current").evaluate((el) => [getComputedStyle(el).opacity, getComputedStyle(el).transform])).toEqual(["1", "none"]);
});

test("reduced motion: the bar stays put, while scrolling", async ({ page }) => {
  const hand = await open(page, "reduce");
  const nav = await box(page, ".ms-dock");
  await hand.down(200, 600);
  await hand.to(200, 380);
  await hand.up();
  await page.waitForTimeout(300);
  expect((await box(page, ".ms-dock")).width).toBeCloseTo(nav.width, 0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`dots sit behind opaque cards with visible edges in ${scheme} mode`, async ({ page }) => {
    await open(page, "no-preference", scheme);
    const viewport = page.locator(".scroll-viewport");
    await expect(viewport).toHaveCSS("background-image", /svg/);
    const card = page.locator(".mike-meal").first();
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS("background-color", /^rgb\(/);
    await expect(card).toHaveCSS("background-image", "none");
    await expect(card).toHaveCSS("box-shadow", /inset/);
    await expect(page.locator(".glass-switch")).toHaveCount(0);
    await page.emulateMedia({ contrast: "more" });
    await expect(viewport).toHaveCSS("background-image", "none");
  });
}
