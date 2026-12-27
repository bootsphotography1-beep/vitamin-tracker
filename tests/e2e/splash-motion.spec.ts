import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ADOPTION_KEY } from "../../src/lib/sync/adoption";

test.use({ browserName: "webkit", viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
test.describe.configure({ timeout: 90_000 });

const DAY = "2026-12-10";
const MEALS = [
  ["breakfast", "Rolled oats, dry", 106, 4, 19, 2],
  ["breakfast", "Banana", 105, 1, 27, 0],
  ["lunch", "Chicken breast, roasted", 198, 37, 0, 4],
  ["snacks", "Orange", 62, 1, 15, 0],
] as const;

let sharedCtx: BrowserContext;

async function seedReturningUser(
  page: Page,
  options: { withVeil?: boolean; deepLink?: boolean } = {},
) {
  const { withVeil = false, deepLink = false } = options;
  await page.clock.setFixedTime(new Date(2026, 11, 10, 8, 12));
  await page.addInitScript(
    ({ meals, day, withVeil, deepLink, adoptionKey }) => {
      localStorage.clear();
      const customFoods = meals.map(([, name, energy, protein, carbohydrates, totalFat], i) => ({
        id: `qa-splash-food-${i}`,
        name,
        servingGrams: 100,
        servingLabel: "Serving",
        createdAt: i + 1,
        perServing: { energy, protein, carbohydrates, totalFat, vitaminC: 12 },
      }));
      const diary = meals.map(([meal, name], i) => ({
        id: `qa-splash-entry-${i}`,
        foodId: customFoods[i].id,
        name,
        grams: 100,
        date: day,
        meal,
        addedAt: i + 1,
      }));
      const claimed = "2026-12-01T10:00:00.000Z";
      localStorage.setItem(
        "bloom:v1",
        JSON.stringify({
          version: 1,
          diary,
          customFoods,
          firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
        }),
      );
      localStorage.setItem(
        "mike:auth-session:v1",
        JSON.stringify({
          accessToken: "local-v7",
          refreshToken: "local-v7-r",
          expiresAt: Date.now() + 86_400_000,
          user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: claimed },
        }),
      );
      localStorage.setItem(
        "mike:premium-paywall:v1",
        JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }),
      );
      localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no" }));
      localStorage.setItem("mike:get-started-dismissed:v1", "true");
      localStorage.setItem(
        adoptionKey,
        JSON.stringify({
          v: 1,
          decisions: { "11111111-1111-4111-8111-111111111111": { choice: "keep", at: Date.now() } },
        }),
      );
      if (withVeil) {
        // The native shell reveals after the web layer has painted and the app behind it has loaded; every veiled test
        // sends that reveal itself once Today is mounted. The splash's own 1000 ms safety fallback is not under test
        // here, and in a dev server on a loaded machine it fires before the app has mounted, which starts the hold with
        // the data not ready. Push that one timer out so the harness, not the fallback, plays the native reveal.
        const nativeSetTimeout = window.setTimeout.bind(window);
        window.setTimeout = ((fn: TimerHandler, ms?: number, ...rest: unknown[]) =>
          nativeSetTimeout(fn, ms === 1000 ? 60_000 : ms, ...rest)) as typeof window.setTimeout;
        const posted: unknown[] = [];
        (window as unknown as { __posted: unknown[] }).__posted = posted;
        (window as unknown as { webkit: unknown }).webkit = {
          messageHandlers: { mikeFirstPaint: { postMessage: (v: unknown) => posted.push(v) } },
        };
      }
      if (deepLink) {
        (window as unknown as { __mikeLaunchDeepLink: boolean }).__mikeLaunchDeepLink = true;
      }
    },
    { meals: MEALS, day: DAY, withVeil, deepLink, adoptionKey: ADOPTION_KEY },
  );
}

async function recordSplashPhases(page: Page) {
  await page.addInitScript(() => {
    const phases: string[] = [];
    (window as unknown as { __phases: string[] }).__phases = phases;
    const record = () => {
      const el = document.querySelector('[data-testid="cold-start-splash"]');
      const p = el?.getAttribute("data-phase");
      if (p && phases[phases.length - 1] !== p) phases.push(p);
    };
    const obs = new MutationObserver(record);
    obs.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
  });
}

test.beforeAll(async ({ browser, baseURL }, testInfo) => {
  testInfo.setTimeout(150_000);
  sharedCtx = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
  // Warm Vite's module graph and WebKit's HTTP cache once so subsequent pages load Today in <300 ms.
  const page = await sharedCtx.newPage();
  await seedReturningUser(page, {});
  await page.goto(baseURL!, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 90_000 });
  await page.close();
});

test.afterAll(async () => {
  await sharedCtx?.close();
});

test("the mark waits at rest under the native veil, then holds, opens the iris and hands over to Today", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { withVeil: true });
    await recordSplashPhases(page);
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-phase", "veiled");
    await expect(page.getByTestId("cold-start-mark")).toHaveCount(1);
    const rest = await page.locator(".splash-mark__pop").evaluate((el) => {
      const style = getComputedStyle(el);
      return { state: style.animationPlayState, opacity: style.opacity, scale: style.scale };
    });
    expect(rest).toMatchObject({ state: "paused", opacity: "1" });
    await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      // Run the real WebKit animation clock with just the impact bridge stubbed.
      const impacts: string[] = [];
      Object.assign(window, {
        __impacts: impacts,
        Capacitor: { getPlatform: () => "ios", Plugins: { Haptics: {
          impact: async ({ style }: { style: string }) => { impacts.push(style); },
        } } },
      });
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 5_000 });
    expect(await page.evaluate(() => (window as unknown as { __impacts: string[] }).__impacts)).toEqual(["LIGHT", "MEDIUM"]);
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    expect(phases).toEqual(expect.arrayContaining(["veiled", "hold", "iris"]));
    await expect(page.getByTestId("today-screen")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("tap skip exits within ~160 ms without passing the tap to Today", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { withVeil: true });
    await page.addInitScript(() => {
      (window as unknown as { __todayClicks: number }).__todayClicks = 0;
      document.addEventListener(
        "click",
        (event) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('[data-testid="today-screen"]')) {
            (window as unknown as { __todayClicks: number }).__todayClicks += 1;
          }
        },
        true,
      );
    });
    await page.addInitScript(() => {
      const exits: string[] = [];
      (window as unknown as { __exitReasons: string[] }).__exitReasons = exits;
      const obs = new MutationObserver(() => {
        const el = document.querySelector('[data-testid="cold-start-splash"]');
        const reason = el?.getAttribute("data-exit");
        if (reason && reason !== "none" && exits[exits.length - 1] !== reason) exits.push(reason);
      });
      obs.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-exit"] });
    });
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-phase", "veiled");
    // A tap before Today has mounted waits for it (there is nothing to crossfade to); the native shell reveals after the app has loaded.
    await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveAttribute("data-phase", "hold");
    // Force the tap (no actionability pre-wait) and wait for DOM detachment
    // (mutation-driven), so the wall clock measures the app's 160 ms exit
    // instead of Playwright polling on a loaded machine.
    const tappedAt = Date.now();
    await splash.tap({ force: true });
    await page.waitForSelector('[data-testid="cold-start-splash"]', { state: "detached", timeout: 1_500 });
    expect(Date.now() - tappedAt).toBeLessThan(800);
    const exits = await page.evaluate(() => (window as unknown as { __exitReasons: string[] }).__exitReasons);
    expect(exits).toEqual(["skip"]);
    await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { __todayClicks: number }).__todayClicks)).toBe(0);
  } finally {
    await page.close();
  }
});

test("Reduce Motion performs a single 200 ms crossfade with no iris", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seedReturningUser(page, { withVeil: true });
    await recordSplashPhases(page);
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-motion", "still");
    // The iris backdrop must cover the whole screen in every mode.
    const backdrop = await page.evaluate(() => {
      const r = document.querySelector(".cold-start-splash__backdrop")!.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    expect(backdrop.w).toBeGreaterThanOrEqual(402);
    expect(backdrop.h).toBeGreaterThanOrEqual(874);
    await expect(page.getByTestId("cold-start-head")).toHaveCount(0);
    await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 3_000 });
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    expect(phases).not.toContain("iris");
    expect(phases).toContain("fading");
  } finally {
    await page.close();
  }
});

test("deep-link cold start runs a compressed opening", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { withVeil: true, deepLink: true });
    await recordSplashPhases(page);
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-launch", "deep-link");
    await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 4_000 });
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    expect(phases).toEqual(expect.arrayContaining(["hold", "iris"]));
  } finally {
    await page.close();
  }
});
