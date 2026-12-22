import { expect, test } from "@playwright/test";

test("a walk and lift expand the selected day's Workout block under the summary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(2026, 11, 21, 16));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null, receipt: null,
      },
    }));
    const workouts = ["Walk", "Strength training"].map((type, i) => ({
      id: "983A53C8-0000-4000-8000-00000000000" + i, type, source: "Google Health",
      start: new Date(2026, 11, 21, 8 + i * 2).toISOString(),
      end: new Date(2026, 11, 21, 9 + i * 2).toISOString(),
      seconds: 3600, averageBpm: 106, activeKcal: 557,
    }));
    Object.assign(window, { Capacitor: { getPlatform: () => "ios", Plugins: {
      MikeHealth: { recentWorkouts: async () => ({ workouts }) },
    } } });
  });
  await page.goto("/");
  const block = page.getByTestId("widget-workout");
  await expect(block.locator(".today-workout-import-row")).toHaveCount(2, { timeout: 15000 });
  await expect(page.locator(".tw-lead .tr-health-today")).toHaveCount(0);
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 10000 });
  await block.scrollIntoViewIfNeeded();
  const toggle = block.getByTestId("widget-workout-imports-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(block).toHaveCSS("grid-column-start", "1");
  await expect(block.getByText("Walk · Google Health")).toBeVisible();
  await expect(block.getByText("Strength training · Google Health")).toBeVisible();
  await expect(block.getByText("60 min · 557 active kcal · 106 bpm avg")).toHaveCount(2, { timeout: 15000 });
  await expect(block.getByTestId("widget-workout-imports-panel")).toHaveCSS("opacity", "1");
  await block.scrollIntoViewIfNeeded();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/workout.png` });
  expect(await block.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  const openHeight = await block.evaluate(el => el.clientHeight);
  await toggle.click();
  const panel = block.getByTestId("widget-workout-imports-panel");
  await expect(panel).toHaveCSS("height", "0px");
  expect(await block.evaluate(el => el.clientHeight)).toBeLessThan(openHeight);
  await toggle.click();
  await expect.poll(() => block.evaluate(el => el.clientHeight)).toBe(openHeight);
});
