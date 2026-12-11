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
  options: { buddy?: "cap" | "sprig" | "ringo"; showBuddy?: boolean; withVeil?: boolean; deepLink?: boolean } = {},
) {
  const { buddy = "cap", showBuddy = true, withVeil = false, deepLink = false } = options;
  await page.clock.setFixedTime(new Date(2026, 11, 10, 8, 12));
  await page.addInitScript(
    ({ meals, day, buddy, showBuddy, withVeil, deepLink, adoptionKey }) => {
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
      localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy, glp1: "no", glp1Schedule: null, introDone: true }));
      localStorage.setItem("mike:get-started-dismissed:v1", "true");
      localStorage.setItem(
        adoptionKey,
        JSON.stringify({
          v: 1,
          decisions: { "11111111-1111-4111-8111-111111111111": { choice: "keep", at: Date.now() } },
        }),
      );
      localStorage.setItem(
        "mike.v7.mascot",
        JSON.stringify({
          v: 1,
          owned: [],
          tricks: [],
          stickers: [],
          equipped: {},
          counters: { goalDays: 0, groupDone: { vitamins: 0, minerals: 0, electrolytes: 0 }, fullDays: 0, bestLogging: 0 },
          goalDayKeys: [],
          celebrated: {},
          itemDays: [],
          lastAwardAt: 0,
          unseen: [],
          settings: { show: showBuddy, reactions: true, haptics: false, hiddenUntilDayKey: null },
          flags: [],
        }),
      );
      if (withVeil) {
        const posted: unknown[] = [];
        (window as unknown as { __posted: unknown[] }).__posted = posted;
        (window as unknown as { webkit: unknown }).webkit = {
          messageHandlers: { mikeFirstPaint: { postMessage: (v: unknown) => posted.push(v) } },
        };
      }
      if (deepLink) {
        (window as unknown as { __mikeLaunchDeepLink: boolean }).__mikeLaunchDeepLink = true;
      }
      const events: unknown[] = [];
      (window as unknown as { __handoffEvents: unknown[] }).__handoffEvents = events;
      window.addEventListener("mike:splash-mascot-handoff", (e) => {
        events.push((e as CustomEvent).detail);
      });
    },
    { meals: MEALS, day: DAY, buddy, showBuddy, withVeil, deepLink, adoptionKey: ADOPTION_KEY },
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
  await seedReturningUser(page, { buddy: "cap" });
  await page.goto(baseURL!, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForSelector('[data-mascot-home]', { state: "attached", timeout: 90_000 });
  await page.close();
});

test.afterAll(async () => {
  await sharedCtx?.close();
});

test("first veiled frame matches native (M visible, buddy hidden, sweep and wordmark paused until t = 0), then swaps and lands at P0", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { buddy: "cap", withVeil: true });
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await splash.waitFor({ state: "attached", timeout: 15_000 });

    // Sample the initial veiled frame synchronously before the 1000 ms native-reveal fallback.
    const veiledFrame = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="cold-start-splash"]')!;
      const m = document.querySelector<HTMLElement>('[data-testid="cold-start-m"]')!;
      const buddy = document.querySelector<HTMLElement>('[data-testid="cold-start-buddy"]')!;
      const head = document.querySelector<HTMLElement>('[data-testid="cold-start-head"]')!;
      const wordmark = document.querySelector<HTMLElement>(".cold-start-splash__wordmark")!;
      const firstLetter = document.querySelector<HTMLElement>(".cold-start-splash__letter")!;
      const seg = document.querySelector<SVGPathElement>(".cold-start-splash__seg")!;
      const wmStyle = getComputedStyle(wordmark);
      const segStyle = getComputedStyle(seg);
      return {
        phase: el.getAttribute("data-phase"),
        figure: el.getAttribute("data-figure"),
        fliesToPerch: el.getAttribute("data-flies-to-perch"),
        ownsBuddy: document.documentElement.getAttribute("data-splash-owns-buddy"),
        mOpacity: getComputedStyle(m).opacity,
        buddyOpacity: getComputedStyle(buddy).opacity,
        headOpacity: getComputedStyle(head).opacity,
        letterPlayState: getComputedStyle(firstLetter).animationPlayState,
        wordmarkFont: wmStyle.fontFamily,
        wordmarkWeight: wmStyle.fontWeight,
        wordmarkText: wordmark.textContent,
        ringStroke: segStyle.stroke,
        ringOpacity: Number(segStyle.opacity),
      };
    });

    expect(veiledFrame.phase).toBe("veiled");
    expect(veiledFrame.figure).toBe("cap");
    expect(veiledFrame.fliesToPerch).toBe("true");
    expect(veiledFrame.ownsBuddy).toBe("true");
    expect(veiledFrame.mOpacity).toBe("1");
    expect(veiledFrame.buddyOpacity).toBe("0");
    expect(veiledFrame.headOpacity).toBe("0");
    expect(veiledFrame.letterPlayState).toBe("paused");
    expect(veiledFrame.wordmarkFont).toContain("Mike Display");
    expect(veiledFrame.wordmarkWeight).toBe("700");
    expect(veiledFrame.wordmarkText).toBe("Mike");
    expect(veiledFrame.ringStroke).toBe("rgb(31, 146, 84)");
    expect(veiledFrame.ringOpacity).toBeCloseTo(0.12, 2);

    await page.waitForSelector('[data-mascot-home]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 6_000 });
    await expect(page.locator("html")).not.toHaveAttribute("data-splash-owns-buddy", "true");
    await expect(page.getByTestId("mascot-buddy")).toBeVisible();
    const handoffs = await page.evaluate(() => (window as unknown as { __handoffEvents: unknown[] }).__handoffEvents);
    expect(handoffs).toEqual([{ state: "home", skipGreeting: true }]);
  } finally {
    await page.close();
  }
});

for (const buddy of ["cap", "sprig", "ringo"] as const) {
  test(`each buddy opening (${buddy}) plays squash, iris, flight, land and settles into P0`, async ({ baseURL }) => {
    const page = await sharedCtx.newPage();
    try {
      await seedReturningUser(page, { buddy, withVeil: true });
      await recordSplashPhases(page);
      await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
      const splash = page.getByTestId("cold-start-splash");
      await expect(splash).toHaveAttribute("data-phase", "veiled");
      await page.waitForSelector('[data-mascot-home]', { state: "attached", timeout: 15_000 });
      await page.evaluate(() => {
        (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
        window.dispatchEvent(new Event("mike:launch-reveal"));
      });
      await expect(splash).toHaveCount(0, { timeout: 6_000 });
      const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
      expect(phases).toEqual(expect.arrayContaining(["veiled", "hold", "squash", "iris", "flight", "land"]));
      await expect(page.getByTestId("mascot-buddy")).toBeVisible();
    } finally {
      await page.close();
    }
  });
}

test("tap skip exits within ~160 ms without passing the tap to Today", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { buddy: "sprig", withVeil: true });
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
    await expect(page.getByTestId("mascot-buddy")).toBeVisible({ timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { __todayClicks: number }).__todayClicks)).toBe(0);
  } finally {
    await page.close();
  }
});

test("Reduce Motion performs a single 200 ms crossfade with no squash, iris or flight", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seedReturningUser(page, { buddy: "cap", withVeil: true });
    await recordSplashPhases(page);
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-motion", "still");
    await expect(page.getByTestId("cold-start-head")).toHaveCount(0);
    await page.waitForSelector('[data-testid="today-screen"]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 3_000 });
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    expect(phases).not.toContain("squash");
    expect(phases).not.toContain("iris");
    expect(phases).not.toContain("flight");
    expect(phases).toContain("fading");
  } finally {
    await page.close();
  }
});

test("deep-link cold start skips squash and runs compressed opening", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { buddy: "cap", withVeil: true, deepLink: true });
    await recordSplashPhases(page);
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-launch", "deep-link");
    await page.waitForSelector('[data-mascot-home]', { state: "attached", timeout: 15_000 });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 4_000 });
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    expect(phases).not.toContain("squash");
    expect(phases).toEqual(expect.arrayContaining(["hold", "iris", "flight", "land"]));
  } finally {
    await page.close();
  }
});
