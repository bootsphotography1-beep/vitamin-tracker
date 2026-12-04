import { expect, test, type Page } from "@playwright/test";

/* Owner feedback 2026-12-04, ticket F: sleep stages graph, week-end weight
 * summary, swipeable macro split with page dots.
 *
 * The Health bridge here is a STAND-IN injected into the page (the mock UI
 * check). It proves the web side draws what a bridge returns; it does not
 * prove HealthKit data: that needs the real device. */

test.use({ timezoneId: "America/Denver", hasTouch: true });

// Sunday 2026-12-06 noon in America/Denver: the last day of the Mon-Sun week.
const SUNDAY = new Date("2026-12-06T19:00:00.000Z");
const FRIDAY = new Date("2026-12-04T19:00:00.000Z");
const OATS = "usda-173904";

const DIARY = (date: string) => [
  { id: "r1", date, foodId: OATS, grams: 80, name: "Rolled oats, dry", meal: "breakfast", addedAt: 3 },
];

async function seed(page: Page, now: Date, date: string, withBridge: boolean) {
  await page.clock.setFixedTime(now);
  await page.addInitScript(
    ({ bridge }) => {
      if (localStorage.getItem("bloom:v1") && !bridge) return;
      if (!bridge) return;
      localStorage.setItem("bloom:apple-health-enabled:v1", "true");
      localStorage.setItem("mike:unit-system:v1", "metric");
      (window as unknown as { Capacitor: unknown }).Capacitor = {
        getPlatform: () => "ios",
        Plugins: {
          MikeHealth: {
            availability: async () => ({ available: true }),
            requestAccess: async () => undefined,
            sleepDuration: async () => ({ minutes: 450 }),
            sleepStages: async () => ({
              status: "ready",
              segments: [
                { stage: "core", startIso: "2026-12-06T06:00:00Z", endIso: "2026-12-06T09:00:00Z" },
                { stage: "deep", startIso: "2026-12-06T09:00:00Z", endIso: "2026-12-06T10:00:00Z" },
                { stage: "rem", startIso: "2026-12-06T10:00:00Z", endIso: "2026-12-06T11:30:00Z" },
                { stage: "awake", startIso: "2026-12-06T11:30:00Z", endIso: "2026-12-06T11:45:00Z" },
              ],
            }),
            bodyWeightHistory: async () => ({
              samples: [
                { date: "2026-12-06", kg: 75.0, recordedAtIso: "2026-12-06T15:00:00Z" },
                { date: "2026-12-04", kg: 75.4, recordedAtIso: "2026-12-04T15:00:00Z" },
                { date: "2026-11-30", kg: 75.8, recordedAtIso: "2026-11-30T15:00:00Z" },
                { date: "2026-11-29", kg: 77.0, recordedAtIso: "2026-11-29T15:00:00Z" },
              ],
            }),
          },
        },
      };
    },
    { bridge: withBridge },
  );
  await page.goto("/");
  await page.evaluate(
    ({ diary }) => {
      const keep = {
        health: localStorage.getItem("bloom:apple-health-enabled:v1"),
        units: localStorage.getItem("mike:unit-system:v1"),
      };
      localStorage.clear();
      if (keep.health) localStorage.setItem("bloom:apple-health-enabled:v1", keep.health);
      if (keep.units) localStorage.setItem("mike:unit-system:v1", keep.units);
      // The first-visit Trends tutorial is not what these checks are about.
      localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
      localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary,
          customFoods: [],
          preferences: { diet: "none", exclusions: [] },
          demo: false,
          savedPortions: [],
          firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        }),
      );
    },
    { diary: DIARY(date) },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
}

test("Sleep shows the Apple Health stages as a graph, and Weight shows the week summary on Sunday", async ({ page }) => {
  await seed(page, SUNDAY, "2026-12-06", true);
  const carousel = page.getByTestId("score-carousel");
  await expect(carousel).toBeVisible();
  const bodyPage = page.getByTestId("score-page-body");
  await bodyPage.scrollIntoViewIfNeeded();
  await carousel.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
  await expect(page.getByTestId("sleep-stages-graph")).toBeVisible();
  await expect(page.getByTestId("sleep-stages-graph")).toHaveAttribute("aria-label", /Deep 1h 0m.*REM 1h 30m|REM 1h 30m.*Core 3h 0m/);
  for (const stage of ["Awake", "REM", "Core", "Deep"]) {
    await expect(page.locator(".mike-sleep-legend-item", { hasText: stage })).toBeVisible();
  }
  await expect(page.locator("[data-tile='sleep'] .mike-tile-value")).toHaveText("7h 30m");

  const week = page.getByTestId("weight-week-summary");
  await expect(week).toBeVisible();
  await expect(week).toContainText("Avg 75.4 kg from 3 weigh-ins");
  await expect(week).toContainText("−1.6 kg vs last week");
  await expect(page.locator("[data-tile='weight'] .mike-tile-caption")).toContainText("7-day avg");
  await expect(page.locator("[data-tile='weight'] svg")).toHaveCount(0);
});

test("a weekday shows no week summary", async ({ page }) => {
  await seed(page, FRIDAY, "2026-12-04", true);
  const carousel = page.getByTestId("score-carousel");
  await expect(carousel).toBeVisible();
  await carousel.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
  await expect(page.locator("[data-tile='weight']")).toBeVisible();
  await expect(page.getByTestId("weight-week-summary")).toHaveCount(0);
});

test("disconnected Sleep & weight is one stacked column: readable title, both actions reachable, no cramped row", async ({ page }) => {
  await seed(page, FRIDAY, "2026-12-04", false);
  const carousel = page.getByTestId("score-carousel");
  await expect(carousel).toBeVisible();
  await carousel.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
  const section = page.getByTestId("body-tiles-disconnected");
  await expect(section).toBeVisible();
  const title = section.getByText("Sleep & weight", { exact: true });
  const connect = section.getByRole("button", { name: "Connect Health" });
  const log = section.getByRole("button", { name: "Log weight" });
  const [t, c, l, card] = await Promise.all([
    title.boundingBox(), connect.boundingBox(), log.boundingBox(),
    page.getByTestId("score-page-body").boundingBox(),
  ]);
  // The title is one line (22/30), not wrapped beside the actions.
  expect(t!.height).toBeLessThanOrEqual(31);
  // Stacked top to bottom: title, then Connect Health, then Log weight; nothing side by side.
  expect(c!.y).toBeGreaterThanOrEqual(t!.y + t!.height);
  expect(l!.y).toBeGreaterThanOrEqual(c!.y + c!.height + 8);
  // Both actions are real touch targets on the one button family (48 pt) and fit the card.
  for (const b of [c!, l!]) {
    expect(b.height).toBeGreaterThanOrEqual(48);
    expect(b.width).toBeGreaterThanOrEqual(200);
    expect(b.x).toBeGreaterThanOrEqual(card!.x);
    expect(b.x + b.width).toBeLessThanOrEqual(card!.x + card!.width);
  }
  // Centred in the card, and the stack fills at least half the card's height (not mostly empty).
  expect(Math.abs(c!.x + c!.width / 2 - (card!.x + card!.width / 2))).toBeLessThanOrEqual(2);
  expect((l!.y + l!.height - t!.y) / card!.height).toBeGreaterThanOrEqual(0.5);
  // Log weight still opens the weight sheet.
  await log.click();
  await expect(page.getByRole("heading", { name: "Log weight" })).toBeVisible();
});

test("Macro split has page dots instead of a Ring / Bars toggle, and a swipe stays in the panel", async ({ page }) => {
  await seed(page, FRIDAY, "2026-12-04", false);
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  const chart = page.getByTestId("macro-chart");
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute("data-view", "ring");
  await expect(page.getByRole("button", { name: "Ring", exact: true })).toHaveCount(0);

  const dots = page.getByTestId("macro-chart-dots").getByRole("button");
  await expect(dots).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Ring view" })).toHaveAttribute("aria-current", "true");

  await page.getByRole("button", { name: "Bars view" }).click();
  await expect(chart).toHaveAttribute("data-view", "bars");
  await expect(page.getByRole("button", { name: "Bars view" })).toHaveAttribute("aria-current", "true");

  // A real touch swipe on the chart moves the chart, and the Trends tab stays.
  const box = (await chart.boundingBox())!;
  const y = box.y + box.height / 2;
  // Touch events with real coordinates and touch ids, dispatched on the chart:
  // the same event sequence a finger produces (page.touchscreen only taps).
  const swipe = (fromX: number, toX: number) =>
    chart.evaluate(
      (el, { fromX, toX, y }) => {
        const touch = (x: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
        const fire = (type: string, x: number | null) => {
          const list = x === null ? [] : [touch(x)];
          el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: [touch(x ?? toX)] }));
        };
        fire("touchstart", fromX);
        for (let i = 1; i <= 6; i += 1) fire("touchmove", fromX + ((toX - fromX) * i) / 6);
        fire("touchend", null);
      },
      { fromX, toX, y },
    );
  await swipe(box.x + box.width - 30, box.x + 30);
  await swipe(box.x + 30, box.x + box.width - 30);
  await expect(chart).toHaveAttribute("data-view", "ring");
  await expect(page.getByRole("button", { name: "Trends", exact: true })).toHaveAttribute("aria-current", "page");
});
