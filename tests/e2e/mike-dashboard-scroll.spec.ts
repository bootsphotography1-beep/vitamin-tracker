import { expect, test } from "@playwright/test";
import { openMike, openTab } from "./trainTrendsSeed";
import { addGlucose } from "./glucoseSeed";

for (const theme of ["light", "dark"]) test(`dashboard header stays in view while scrolling in ${theme}`, async ({ page }) => {
  test.slow();
  await openMike(page, { dark: theme === "dark" });
  await page.getByTestId("get-started-dismiss").click();
  await addGlucose(page);
  await page.reload();
  await expect(page.getByTestId("canvas-today")).toBeVisible({ timeout: 20_000 });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-top", "44px"));
  const viewport = page.locator(".mike-refresh-surface > .scroll-viewport");
  const header = page.locator(".app-header .dc:not(.dc--leaving)");
  for (const tab of ["Today", "Trends", "Train"] as const) {
    if (tab !== "Today") await openTab(page, tab);
    await expect(header).toBeVisible();
    if (tab === "Trends") await expect(page.getByTestId("charts-card-glucose")).toBeAttached();
    await viewport.evaluate(el => { el.scrollTop = 0; });
    await page.waitForTimeout(900);
    const rest = await header.boundingBox();
    for (const state of ["rest", "scroll"]) {
      if (state === "scroll") {
        await viewport.evaluate(el => { el.scrollTop = Math.min(123, (el.scrollHeight - el.clientHeight) * 0.6); });
        await page.waitForTimeout(300);
      }
      await expect(header).toBeInViewport({ ratio: 1 });
      expect(await header.boundingBox()).toEqual(rest);
      const measurements = await header.evaluate(el => {
        const label = el.querySelector(".dc-title")!, box = label.getBoundingClientRect();
        const view = document.querySelector(".scroll-viewport")!;
        return { top: box.top, bottom: box.bottom, edge: view.getBoundingClientRect().top, scroll: view.scrollTop, clip: getComputedStyle(view).clipPath };
      });
      expect(measurements.clip).toBe("none");
      if (tab === "Today") await expect(page.getByTestId("today-edit-toggle")).toBeInViewport({ ratio: 1 });
      const dots = page.locator(".dashboard-dots");
      if (state === "scroll") {
        const offset = await dots.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42);
        expect(offset).toBeLessThan(0);
        expect(Math.abs(offset)).toBeLessThanOrEqual(12);
      }
      expect(measurements.top).toBeGreaterThanOrEqual(44);
      expect(measurements.bottom).toBeLessThanOrEqual(measurements.edge);
      if (state === "scroll") expect(measurements.scroll).toBeGreaterThan(0);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${process.env.RUN_NAME}_${tab}_${theme}_${state}.png` });
    }
    await expect(page.locator(".dashboard-dots")).toHaveCSS("transform", "none");
  }
});

test("a flick coasts and springs back, and changing Reduce Motion immediately stops it", async ({ page }) => {
  await openMike(page, { dark: false });
  await expect(page.getByTestId("canvas-today")).toBeVisible({ timeout: 20_000 });
  const dots = page.locator(".dashboard-dots");
  const offsets = await page.evaluate(async () => {
    const view = document.querySelector(".scroll-viewport")!, layer = document.querySelector(".dashboard-dots")!;
    const y = () => new DOMMatrix(getComputedStyle(layer).transform).m42;
    const samples = [y()];
    view.scrollTop = 180;
    for (let i = 0; i < 30; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      samples.push(y());
    }
    return samples;
  });
  expect(offsets[0]).toBe(0);
  expect(Math.min(...offsets)).toBeLessThan(-3);
  expect(Math.max(...offsets)).toBeGreaterThan(0.1);
  expect(Math.max(...offsets.map(Math.abs))).toBeLessThanOrEqual(12);
  await expect(dots).toHaveCSS("transform", "none");
  const view = page.locator(".mike-refresh-surface > .scroll-viewport");
  await view.evaluate(el => { el.scrollTop = 340; });
  await expect(dots).not.toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(dots).toHaveCSS("transform", "none");
  await view.evaluate(el => { el.scrollTop = 0; });
  await page.waitForTimeout(250);
  expect(await dots.evaluate(el => (el as HTMLElement).style.transform)).toBe("");
});
