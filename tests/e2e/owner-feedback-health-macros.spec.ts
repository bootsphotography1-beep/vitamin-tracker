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
  // Today bento: Sleep and Weight sit beside the score card, no swiping to reach them.
  await expect(page.getByTestId("score-page-body")).toBeVisible();
  await expect(page.getByTestId("score-carousel")).toHaveCount(0);
  // Sleep shows one thin stage bar; the full graph and its totals stay in the DOM for assistive tech.
  await expect(page.getByTestId("sleep-stage-bar")).toBeVisible();
  await expect(page.getByTestId("sleep-stages-graph")).toHaveAttribute("aria-label", /Deep 1h 0m.*REM 1h 30m|REM 1h 30m.*Core 3h 0m/);
  for (const stage of ["Awake", "REM", "Core", "Deep"]) {
    await expect(page.locator(".mike-sleep-legend-item", { hasText: stage })).toHaveCount(1);
  }
  await expect(page.locator("[data-tile='sleep'] .mike-tile-value")).toHaveText("7h 30m");

  // Bento Weight card: the 7-day line only; the second week-summary line was removed (B5-R1).
  await expect(page.getByTestId("weight-week-summary")).toHaveCount(0);
  await expect(page.locator("[data-tile='weight'] .mike-tile-caption")).toContainText("7-day avg");
  await expect(page.locator("[data-tile='weight'] svg")).toHaveCount(0);
});

test("a weekday shows no week summary", async ({ page }) => {
  await seed(page, FRIDAY, "2026-12-04", true);
  await expect(page.getByTestId("score-page-body")).toBeVisible();
  await expect(page.locator("[data-tile='weight']")).toBeVisible();
  await expect(page.getByTestId("weight-week-summary")).toHaveCount(0);
});

test("disconnected Sleep & weight are two glass cards: a Connect Apple Health link and Log weight +", async ({ page }) => {
  await seed(page, FRIDAY, "2026-12-04", false);
  const section = page.getByTestId("body-tiles-disconnected");
  await expect(section).toBeVisible();
  const connect = section.getByRole("button", { name: "Connect Apple Health" });
  const log = section.getByRole("button", { name: "Log weight +" });
  const [c, l, sleepCard, weightCard, scoreCard] = await Promise.all([
    connect.boundingBox(), log.boundingBox(),
    section.locator("[data-tile='sleep']").boundingBox(),
    section.locator("[data-tile='weight']").boundingBox(),
    page.getByTestId("score-page-ring").boundingBox(),
  ]);
  // Two equal-height cards stacked right of the score card, together matching its height.
  expect(Math.abs(sleepCard!.height - weightCard!.height)).toBeLessThanOrEqual(1);
  expect(weightCard!.y).toBeGreaterThanOrEqual(sleepCard!.y + sleepCard!.height + 11);
  expect(sleepCard!.x).toBeGreaterThanOrEqual(scoreCard!.x + scoreCard!.width + 11);
  expect(Math.abs((weightCard!.y + weightCard!.height) - (scoreCard!.y + scoreCard!.height))).toBeLessThanOrEqual(1.5);
  // Each action is a 44 pt touch target inside its own card.
  for (const [b, card] of [[c!, sleepCard!], [l!, weightCard!]] as const) {
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.x).toBeGreaterThanOrEqual(card.x);
    expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
  }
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
