import { expect, test, type Page } from "@playwright/test";
import { openSleepDetails } from "./sleepDetailsSeed";

/** Sleep Details on a phone, by real touch: a sideways finger on the night scrubs it (never a tab or a page),
 *  a vertical one scrolls, and an edge swipe beside the chart still goes back to Trends. */

test.use({ hasTouch: true, isMobile: true });

async function drag(page: Page, x0: number, y0: number, x1: number, y1: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= 12; i += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 12, y: y0 + ((y1 - y0) * i) / 12 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("scrubbing the night never leaves the page, and an edge swipe beside it goes back", async ({ page }) => {
  await openSleepDetails(page);
  const sleep = page.getByTestId("sleep-analysis-page");
  const time = page.getByTestId("sa-readout-time");
  const bpm = page.getByTestId("sa-readout-bpm");
  await page.waitForTimeout(1200);
  const box = (await page.getByTestId("sa-surface").boundingBox())!;
  const y = box.y + 80;
  const lowest = await time.textContent();

  await drag(page, box.x + box.width * 0.4, y, box.x + box.width - 30, y + 4);
  await expect(time).not.toHaveText(lowest!);
  await expect(page.getByTestId("sa-readout-stage")).toHaveText("Awake");
  const late = await time.textContent();
  await expect(bpm).toHaveText(/\d+ bpm/);

  // From the chart's left edge, which sits inside the back gesture's strip.
  await drag(page, box.x + 1, y, box.x + 90, y);
  await expect(time).not.toHaveText(late!);
  await expect(sleep).toBeVisible();

  // A vertical drag starting on the chart scrolls and leaves the line where it was.
  const held = await time.textContent();
  const scrolled = () => page.locator(".sa-screen").evaluate((el) => el.scrollTop);
  await drag(page, 200, box.y + 250, 204, box.y + 40);
  await expect.poll(scrolled).toBeGreaterThan(50);
  await expect(time).toHaveText(held!);

  // The header is beside the chart: the edge swipe there returns to Trends.
  await drag(page, 4, 30, 340, 32);
  await expect(sleep).toHaveCount(0);
  await expect(page.getByTestId("charts-title")).toBeVisible();
});
