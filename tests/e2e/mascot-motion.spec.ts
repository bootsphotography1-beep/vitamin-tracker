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
  await expect(page.getByTestId("mascot-buddy")).toHaveAttribute("data-motion", /home|idle|look|reduced/, { timeout: 20_000 });
  await page.evaluate(() => { Math.random = () => .83; });
  return page;
}

/** Drive a fast fling up and down, and sample the face every frame: its position in the scroll content must never change. */
async function sampleAnchor(page: Page, react: boolean) {
  return page.evaluate(async (react) => {
    const scroller = document.querySelector<HTMLElement>(".phone-shell .scroll-viewport")!;
    const host = document.querySelector<HTMLElement>('[data-testid="mascot-buddy"]')!;
    const stage = host.querySelector<HTMLElement>(".mk-stage")!;
    const home = document.querySelector<HTMLElement>("[data-mascot-home]")!;
    const docY = () => host.getBoundingClientRect().y + scroller.scrollTop;
    const baseline = docY();
    const inContent = scroller.contains(host);
    const fixedAncestor = (() => {
      for (let el: HTMLElement | null = host; el && el !== scroller; el = el.parentElement) {
        if (getComputedStyle(el).position === "fixed") return true;
      }
      return false;
    })();
    if (react) host.querySelector<HTMLButtonElement>(".mk-hit")!.click();
    const worst = { drift: 0, travel: 0, scrolls: 0, sawReaction: false };
    const limit = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const targets = [0, 260, 40, 420, 0, 360, 120, 0].map((y) => Math.min(y, limit));
    let i = 0;
    return new Promise<typeof worst & { inContent: boolean; fixedAncestor: boolean; hostInPerch: boolean; limit: number }>((resolve) => {
      const frame = () => {
        scroller.scrollTop = targets[Math.min(i, targets.length - 1)];
        if (stage.getAnimations().some((a) => a.playState === "running")) worst.sawReaction = true;
        worst.drift = Math.max(worst.drift, Math.abs(docY() - baseline));
        const m = new DOMMatrixReadOnly(getComputedStyle(stage).transform);
        worst.travel = Math.max(worst.travel, Math.abs(m.m41), Math.abs(m.m42));
        worst.scrolls++;
        if (++i % 3 === 0 && i / 3 >= targets.length) resolve({ ...worst, inContent, fixedAncestor, hostInPerch: home.contains(host), limit });
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }, react);
}

for (const width of [375, 393, 430]) {
  test(`anchors the face in the scroll content with zero drift while flinging at ${width}px`, async ({ browser, baseURL }) => {
    const page = await today(browser, baseURL!, width);
    try {
      const idle = await sampleAnchor(page, false);
      await test.info().attach("idle anchor", { body: JSON.stringify(idle), contentType: "application/json" });
      expect(idle.inContent && idle.hostInPerch).toBe(true);
      expect(idle.fixedAncestor).toBe(false);
      expect(idle.limit).toBeGreaterThan(100);
      expect(idle.drift).toBeLessThan(.01);
      expect(idle.travel).toBe(0);

      // A reaction firing mid-scroll pulses the face in place: still zero drift, scale only.
      const reacting = await sampleAnchor(page, true);
      await test.info().attach("reaction anchor", { body: JSON.stringify(reacting), contentType: "application/json" });
      expect(reacting.sawReaction).toBe(true);
      expect(reacting.drift).toBeLessThan(.01);
      expect(reacting.travel).toBe(0);

      // Opening the dock's add control still reaches the button.
      await page.locator(".ms-add-button").tap({ timeout: 8000 });
      await expect(page.getByRole("dialog", { name: "Add food" })).toBeVisible();
      await expect(page.getByTestId("mascot-buddy")).toHaveAttribute("data-motion", "away");
    } finally {
      await page.close();
    }
  });
}

test("the greeting is visible on the first frame the header is back in view after a bounce to the top", async ({ browser, baseURL }) => {
  const page = await today(browser, baseURL!, 393);
  try {
    const frames = await page.evaluate(async () => {
      const scroller = document.querySelector<HTMLElement>(".phone-shell .scroll-viewport")!;
      const title = document.querySelector<HTMLElement>(".mike-today-title")!;
      const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const bad: { frame: number; top: number; opacity: number }[] = [];
      let sampled = 0;
      for (const [far, near] of [[320, 0], [260, 0], [140, 0]]) {
        scroller.scrollTop = far;
        await wait(450);
        // Come back in a few big steps, like a fling bouncing off the top, and watch every frame.
        for (const y of [near + 90, near + 40, near]) {
          scroller.scrollTop = y;
          await nextFrame();
          const top = title.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
          const opacity = Number(getComputedStyle(title).opacity);
          sampled++;
          if (top >= 0 && opacity < 0.99) bad.push({ frame: sampled, top, opacity });
        }
        await wait(250);
      }
      return { bad, sampled };
    });
    expect(frames.bad, JSON.stringify(frames)).toEqual([]);
  } finally {
    await page.close();
  }
});

test("Reduce Motion swaps the expression in place: no scale, no translation, no animation on the face", async ({ browser, baseURL }) => {
  const page = await today(browser, baseURL!, 393, "reduce");
  try {
    const stage = page.getByTestId("mascot-buddy").locator(".mk-stage");
    await expect(stage).toHaveCSS("transform", "none");
    await page.getByRole("button", { name: /Cap, your buddy/ }).tap();
    await expect(page.getByTestId("mascot-buddy")).toHaveAttribute("data-motion", "tap");
    await expect(stage).toHaveCSS("transform", "none");
    const transformAnimations = await stage.evaluate((el) =>
      el.getAnimations().filter((a) => ((a.effect as KeyframeEffect).getKeyframes() as Keyframe[]).some((k) => "transform" in k)).length);
    expect(transformAnimations).toBe(0);
    await page.locator(".ms-add-button").tap();
    await expect(page.getByTestId("mascot-buddy")).toHaveAttribute("data-motion", "away");
    await expect(stage).toHaveCSS("transform", "none");
  } finally {
    await page.close();
  }
});

test("a splash can hand off the home face and suppress the launch greeting", async ({ browser, baseURL }) => {
  const page = await today(browser, baseURL!, 393, "no-preference", true);
  try {
    const buddy = page.getByTestId("mascot-buddy");
    await expect(buddy).toHaveAttribute("data-motion", "home");
    await expect(buddy.locator(".mk-stage")).toHaveAttribute("data-pose", "rest");
    await expect(page.locator(".mk-bubble")).toHaveCount(0);
    const offset = await buddy.evaluate((el) => {
      const b = el.getBoundingClientRect();
      const perch = document.querySelector("[data-mascot-home]")!.getBoundingClientRect();
      return Math.abs(b.x + b.width / 2 - perch.x - perch.width / 2) + Math.abs(b.y + b.height / 2 - perch.y - perch.height / 2);
    });
    expect(offset).toBeLessThan(1);
  } finally {
    await page.close();
  }
});
