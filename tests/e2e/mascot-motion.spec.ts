import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADOPTION_KEY } from "../../src/lib/sync/adoption";
test.use({ browserName: "webkit" });
test.describe.configure({ timeout: 100_000 });

const MEALS = [
  ["breakfast", "Rolled oats, dry", 106, 4, 19, 2],
  ["breakfast", "Banana", 105, 1, 27, 0],
  ["breakfast", "Egg, hard-boiled", 78, 6, 1, 5],
  ["lunch", "Chicken breast, roasted", 198, 37, 0, 4],
  ["lunch", "Brown rice, cooked", 185, 4, 38, 2],
  ["lunch", "Avocado, raw", 80, 1, 4, 7],
  ["snacks", "Almonds", 164, 6, 6, 14],
  ["snacks", "Orange", 62, 1, 15, 0],
] as const;

async function today(browser: Browser, baseURL: string, width: number, reducedMotion: "reduce" | "no-preference" = "no-preference",
  fromSplash = false) {
  const page = await browser.newPage({ viewport: { width, height: 874 }, isMobile: true, hasTouch: true, reducedMotion });
  const day = "2026-12-10";
  await page.clock.setFixedTime(new Date(2026, 11, 10, 8, 12));
  await page.addInitScript(({ meals, day, adoptionKey }) => {
    // Local label rows keep the representative Today layout independent of
    // the asynchronous full USDA catalog download during cold start.
    const customFoods = meals.map(([, name, energy, protein, carbohydrates, totalFat], i) => ({
      id: `qa-food-${i}`, name, servingGrams: 100, servingLabel: "Serving", createdAt: i + 1,
      perServing: { energy, protein, carbohydrates, totalFat, vitaminC: i === 7 ? 42 : 1 },
    }));
    const diary = meals.map(([meal, name], i) => ({
      id: `qa-entry-${i}`, foodId: customFoods[i].id, name, grams: 100, date: day, meal, addedAt: i + 1,
    }));
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary, customFoods,
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-v7", refreshToken: "local-v7-r", expiresAt: Date.now() + 86_400_000,
      user: { id: "11111111-1111-4111-8111-111111111111", email: "qa@example.com", firstName: "Fin", foundingPremiumClaimedAt: claimed },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
    localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", introDone: true, glp1: "no" }));
    localStorage.setItem("mike:get-started-dismissed:v1", "true");
    localStorage.setItem(adoptionKey, JSON.stringify({
      v: 1, decisions: { "11111111-1111-4111-8111-111111111111": { choice: "keep", at: Date.now() } },
    }));
  }, { day, meals: MEALS, adoptionKey: ADOPTION_KEY });
  await page.route("**/src/main.tsx", async (route) => {
    const response = await route.fetch();
    const warm = 'import { markColdStartDone as warm } from "/src/components/ColdStartSplash.tsx"; warm();';
    const handoff = fromSplash ?
      'import { startFromPerch } from "/src/components/mascot/useMascotController.ts"; startFromPerch({ skipGreeting: true });' : "";
    await route.fulfill({ response, body: warm + "\n" + handoff + "\n" + await response.text() });
  });
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 45_000 });
  const legacy = page.getByRole("button", { name: /^Keep (in|on) this .* only$/ });
  if (await legacy.isVisible()) await legacy.click();
  await expect(page.getByTestId("mascot-buddy")).toHaveCSS("opacity", "1", { timeout: 20_000 });
  await page.evaluate(() => { Math.random = () => .83; });
  return page;
}

async function sampleRoaming(page: Page, duration: number) {
  return page.evaluate(async (duration) => {
    const worldPath = "/src/components/mascot/mascotWorld.ts";
    const { getWorld } = await import(/* @vite-ignore */ worldPath);
    const host = document.querySelector<HTMLElement>('[data-testid="mascot-buddy"]')!;
    const states = new Set<string>();
    let samples = 0;
    let violation: { phase: string; footprint: { x: number; y: number }; blocker: unknown } | null = null;
    let walkedOnCard = false;
    const start = performance.now();
    return new Promise<{ states: string[]; samples: number; walkedOnCard: boolean; violation: typeof violation }>((resolve) => {
      const sample = (now: number) => {
        const style = getComputedStyle(host);
        const phase = host.dataset.motion ?? "";
        states.add(phase);
        if (Number(style.opacity) > .025) {
          const matrix = new DOMMatrixReadOnly(style.transform);
          const x = matrix.m41 + 33.5;
          const y = matrix.m42 + 96.4 / 107.1 * 67;
          const { keepouts, platforms } = getWorld();
          const blocker = keepouts.find((k: { x: number; y: number; w: number; h: number }) =>
            x - 18 < k.x + k.w && x + 18 > k.x && y - 40 < k.y + k.h && y > k.y);
          if (blocker && !violation) violation = { phase, footprint: { x, y }, blocker };
          if (phase === "walk" && platforms.some((p: { kind: string; y: number; x1: number; x2: number }) =>
            p.kind === "card" && Math.abs(p.y - y) < 1 && x >= p.x1 - 1 && x <= p.x2 + 1)) walkedOnCard = true;
          samples++;
        }
        if (now - start >= duration) resolve({ states: [...states], samples, walkedOnCard, violation });
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  }, duration);
}

for (const width of [375, 393, 430]) {
  test(`keeps the Today controls and numbers clear while roaming for 30 s at ${width}px`, async ({ browser, baseURL }) => {
    test.setTimeout(100_000);
    const page = await today(browser, baseURL!, width);
    try {
      const result = await sampleRoaming(page, 30_000);
      await test.info().attach("roaming geometry", { body: JSON.stringify(result), contentType: "application/json" });
      expect(result.violation, JSON.stringify(result)).toBeNull();
      expect(result.samples).toBeGreaterThan(120);
      expect(result.walkedOnCard, JSON.stringify(result)).toBe(true);

      // Opening the dock's add control still reaches the button during motion.
      const add = page.locator(".ms-add-button");
      await add.tap({ timeout: 8000 });
      await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
      await expect(page.getByTestId("mascot-buddy")).toHaveAttribute("data-motion", "away");
    } finally {
      await page.close();
    }
  });
}

test("Reduce Motion holds the home transform through taps and sheet-away", async ({ browser, baseURL }) => {
  const page = await today(browser, baseURL!, 393, "reduce");
  try {
    const buddy = page.getByTestId("mascot-buddy");
    const transform = await buddy.evaluate((el) => getComputedStyle(el).transform);
    const button = page.getByRole("button", { name: /Cap, your buddy/ });
    await button.tap();
    await expect(buddy).toHaveCSS("transform", transform);
    await page.locator(".ms-add-button").tap();
    await expect(buddy).toHaveCSS("opacity", "0");
    await expect(buddy).toHaveCSS("transform", transform);
  } finally {
    await page.close();
  }
});

test("a splash can hand off the home pose and suppress the launch greeting", async ({ browser, baseURL }) => {
  const page = await today(browser, baseURL!, 393, "no-preference", true);
  try {
    const buddy = page.getByTestId("mascot-buddy");
    await expect(buddy).toHaveAttribute("data-motion", "home");
    await expect(buddy.locator(".mk-stage")).toHaveAttribute("data-pose", "rest");
    await expect(page.locator(".mk-bubble")).toHaveCount(0);
    const x = await buddy.evaluate((el) => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      const perch = document.querySelector("[data-mascot-home]")!.getBoundingClientRect();
      return m.m41 + 33.5 - perch.x - perch.width / 2;
    });
    expect(x).toBeCloseTo(0, 1);
  } finally {
    await page.close();
  }
});
