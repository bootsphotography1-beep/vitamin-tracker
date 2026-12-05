import { expect, test, type Page } from "@playwright/test";
import { landing, openStory } from "./landing-story";

/*
 * The free premium countdown banner, with time held still: the clock is installed
 * before navigation so offer.js's 600 ms reveal is driven by runFor(), not by a
 * real stopwatch. CSS transitions still run on the browser's own timeline, so
 * geometry that depends on the slide is polled in real time.
 */

const DEC5_NOON_PT = new Date("2026-12-05T20:00:00Z"); // 15 days left
const DEC21_NOON_PT = new Date("2026-12-21T20:00:00Z"); // past the deadline

async function loadLanding(page: Page, time = DEC5_NOON_PT) {
  await page.clock.install({ time });
  await page.goto(landing);
}

async function loadStory(page: Page) {
  await page.clock.install({ time: DEC5_NOON_PT });
  // openStory() waits for story-ready, but story.js boots through
  // requestAnimationFrame: with the fake clock installed those frames only run
  // when we advance it. Pump 2 s alongside openStory's navigation/wait; that
  // also passes the banner's 600 ms reveal.
  const ready = openStory(page);
  await page.clock.runFor(2_000);
  await ready;
}

/* A stand-in for landing/analytics.js that records capture() calls in the page,
   the same interception point the other landing analytics specs use. */
async function stubAnalytics(page: Page) {
  await page.route("**/landing/analytics.js*", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.mikeAnalytics = {
      enabled: true,
      register() {},
      capture(event, props) { (window.__offerEvents = window.__offerEvents || []).push([event, props]); },
    };`,
  }));
}

type Rect = { top: number; bottom: number; left: number; right: number; height: number };
function rects(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string): Rect => {
      const el = document.querySelector(selector);
      if (!el) throw new Error(`missing ${selector}`);
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
    };
    return {
      banner: rect("#offer-banner"),
      links: rect(".story-links"),
      skip: rect(".skip-signup"),
      h1: rect("h1"),
    };
  });
}
const overlaps = (a: Rect, b: Rect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

for (const viewport of [
  { width: 1280, height: 800, maxHeight: 48 },
  { width: 390, height: 844, maxHeight: 48 },
  { width: 320, height: 640, maxHeight: 56 },
]) {
  test.describe(`at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("it is hidden on load and shows the 15-day count after 600 ms", async ({ page }) => {
      await loadLanding(page);
      const banner = page.locator("#offer-banner");
      await expect(banner).toBeHidden();

      await page.clock.runFor(700);
      await expect(banner).toBeVisible();
      await expect(page.locator(".offer-count")).toHaveText("15 days left to claim free premium, forever.");
    });

    test("it starts above the viewport and settles flush with the top", async ({ page }) => {
      await loadLanding(page);
      const banner = page.locator("#offer-banner");
      await expect(banner).toBeHidden();
      await page.clock.runFor(300);
      await expect(banner).toBeHidden();

      // (Hidden satisfies "above the viewport" before the 600 ms mark.)
      await page.clock.runFor(750); // 600 ms reveal + 450 ms slide
      await expect(banner).toBeVisible();
      await expect.poll(async () => Math.abs((await banner.boundingBox())!.y)).toBeLessThanOrEqual(1);
    });

    test("it leaves room for the story nav, the skip link and the heading", async ({ page }) => {
      await loadStory(page);
      await expect(page.locator("#offer-banner")).toBeVisible();
      await expect.poll(async () => Math.abs((await rects(page)).banner.top)).toBeLessThanOrEqual(1);

      let boxes = await rects(page);
      expect(boxes.banner.bottom).toBeLessThanOrEqual(boxes.links.top + 1);
      expect(overlaps(boxes.banner, boxes.links)).toBe(false);
      expect(boxes.h1.top).toBeGreaterThanOrEqual(boxes.banner.bottom - 1);

      await page.keyboard.press("Tab"); // the skip link is the first focusable thing
      await expect(page.locator(".skip-signup")).toBeFocused();
      await expect.poll(async () => {
        const b = await rects(page);
        return b.skip.top - b.banner.bottom;
      }).toBeGreaterThanOrEqual(-1);
      boxes = await rects(page);
      expect(overlaps(boxes.banner, boxes.skip)).toBe(false);
      expect(boxes.banner.height).toBeLessThanOrEqual(viewport.maxHeight + 1);
    });
  });
}

test("the offer link jumps to the TestFlight tile and focuses its join button", async ({ page }) => {
  await stubAnalytics(page);
  await loadStory(page);
  await expect(page.locator("#offer-banner")).toBeVisible();

  await page.locator("#offer-link").click();
  await expect(page.locator("#beta-signup-card")).toBeInViewport();
  await expect(page.locator("#testflight-join-link")).toBeFocused();
  const events = await page.evaluate(() => (window as { __offerEvents?: [string, unknown][] }).__offerEvents ?? []);
  expect(events.map(([name]) => name)).toContain("offer_banner_clicked");
});

test("dismiss hides it for good, even after a reload in the same tab", async ({ page }) => {
  await loadLanding(page);
  await page.clock.runFor(700);
  await expect(page.locator("#offer-banner")).toBeVisible();

  await page.locator("#offer-close").click();
  await page.clock.runFor(600);
  await expect(page.locator("#offer-banner")).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem("mike-offer-dismissed"))).toBe("1");

  await page.reload();
  await page.clock.runFor(700);
  await expect(page.locator("#offer-banner")).toBeHidden();
});

test("past the deadline the banner is never shown", async ({ page }) => {
  await loadLanding(page, DEC21_NOON_PT);
  await page.clock.runFor(2_000);
  await expect(page.locator("#offer-banner")).toBeHidden();
  await expect(page.locator(".offer-count")).toBeHidden();
});

test("analytics receives offer_banner_shown with days_left 15", async ({ page }) => {
  await stubAnalytics(page);
  await loadLanding(page);
  await page.clock.runFor(700);
  const events = await page.evaluate(() => (window as { __offerEvents?: [string, unknown][] }).__offerEvents ?? []);
  expect(events).toContainEqual(["offer_banner_shown", { days_left: 15 }]);
});

test("with reduced motion it appears without a transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loadLanding(page);
  const banner = page.locator("#offer-banner");
  await page.clock.runFor(700);
  await expect(banner).toBeVisible();
  expect(await banner.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
});
