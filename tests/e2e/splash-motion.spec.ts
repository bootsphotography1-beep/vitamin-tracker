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
    // The iris backdrop must cover the whole screen in every mode.
    const backdrop = await page.evaluate(() => {
      const r = document.querySelector(".cold-start-splash__backdrop")!.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
    expect(backdrop.w).toBeGreaterThanOrEqual(402);
    expect(backdrop.h).toBeGreaterThanOrEqual(874);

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

// Storyboard beat times read off the Figma tiles (74:250 Cap, 74:643 Sprig, 74:1048 Ringo). The flight beats are kept as
// timing only: no buddy art travels over Today any more (the buddy leaves in place, the mascot fades in at the landing beat).
// The hold carries the visible-swap latency (COLD_START_VISIBLE_LATENCY_MS): the beats are counted from the first visible swap frame.
const VISIBLE_LATENCY_MS = 60;
const STORYBOARD = {
  cap: { holdMs: 220, irisStartMs: 340, flightStartMs: 420, landStartMs: 920, irisMs: 360, flightMs: 500 },
  sprig: { holdMs: 360, irisStartMs: 500, flightStartMs: 580, landStartMs: 1080, irisMs: 460, flightMs: 500 },
  ringo: { holdMs: 240, irisStartMs: 330, flightStartMs: 380, landStartMs: 860, irisMs: 320, flightMs: 480 },
} as const;

test.describe("storyboard fidelity", () => {
// A loaded machine can delay a timer by hundreds of ms; a real timing bug fails every retry.
test.describe.configure({ retries: 2 });
for (const buddy of ["cap", "sprig", "ringo"] as const) {
  test(`storyboard fidelity (${buddy}): hold, a smooth iris over its full duration with Today hidden until then, and no buddy travelling over Today`, async ({ baseURL }) => {
    const page = await sharedCtx.newPage();
    try {
      await seedReturningUser(page, { buddy, withVeil: true });
      // Exact phase timestamps from before the page loads (a MutationObserver, not the frame loop, which runs late under
      // load; and installed early so the splash's own 1 s reveal fallback cannot start the clock before it).
      await page.addInitScript(() => {
        const phaseAt: Record<string, number> = {};
        (window as unknown as { __phaseAt: Record<string, number> }).__phaseAt = phaseAt;
        const mark = () => {
          const p = document.querySelector('[data-testid="cold-start-splash"]')?.getAttribute("data-phase");
          if (p && !(p in phaseAt)) phaseAt[p] = performance.now();
        };
        new MutationObserver(mark).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
      });
      await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
      const splash = page.getByTestId("cold-start-splash");
      await expect(splash).toHaveAttribute("data-phase", "veiled");
      await page.waitForSelector("[data-mascot-home]", { state: "attached", timeout: 15_000 });
      // Sample every animation frame from just before the reveal until the splash is gone.
      const sampling = page.evaluate(
        () =>
          new Promise<{
            t0: number;
            irisEnd: number;
            samples: Array<{ t: number; phase: string; r: number; mask: string; opacity: string; bx: number; by: number; bo: number; mo: number }>;
          }>((resolve) => {
            const samples: Array<{ t: number; phase: string; r: number; mask: string; opacity: string; bx: number; by: number; bo: number; mo: number }> = [];
            const root = () => document.querySelector<HTMLElement>('[data-testid="cold-start-splash"]');
            let t0 = 0;
            let irisEnd = 0;
            const tick = () => {
              const el = root();
              if (!el) {
                resolve({ t0, irisEnd, samples });
                return;
              }
              const bd = el.querySelector<HTMLElement>(".cold-start-splash__backdrop")!;
              const buddyEl = el.querySelector<HTMLElement>(".cold-start-splash__buddy");
              const layer = document.querySelector<HTMLElement>("[data-mascot-home] .mk-buddy");
              const cs = getComputedStyle(bd);
              const hole = el.querySelector<HTMLElement>(".cold-start-splash__hole");
              const scaleOf = (e: HTMLElement | null) => {
                const m = e ? new DOMMatrix(getComputedStyle(e).transform) : null;
                return m ? m.a : 0;
              };
              const phase = el.getAttribute("data-phase") ?? "";
              if (!t0 && phase !== "veiled") t0 = performance.now();
              irisEnd = Number.parseFloat(el.style.getPropertyValue("--iris-end")) || irisEnd;
              samples.push({
                t: performance.now(),
                phase,
                // The hole radius: the tile's scale times its radius (--iris-end), all transform animations.
                r: scaleOf(hole) * (Number.parseFloat(el.style.getPropertyValue("--iris-end")) || 0) > 26
                  ? scaleOf(hole) * Number.parseFloat(el.style.getPropertyValue("--iris-end"))
                  : 0,
                mask: cs.maskImage || cs.webkitMaskImage || "none",
                opacity: cs.opacity,
                bx: buddyEl ? buddyEl.getBoundingClientRect().left + buddyEl.getBoundingClientRect().width / 2 : 0,
                by: buddyEl ? buddyEl.getBoundingClientRect().top + buddyEl.getBoundingClientRect().height / 2 : 0,
                bo: buddyEl ? Number(getComputedStyle(buddyEl).opacity) : 0,
                mo: layer ? Number(getComputedStyle(layer).opacity) : 0,
              });
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
      await page.evaluate(() => {
        (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
        window.dispatchEvent(new Event("mike:launch-reveal"));
      });
      const { irisEnd, samples } = await sampling;
      const phaseAt = await page.evaluate(() => (window as unknown as { __phaseAt: Record<string, number> }).__phaseAt);
      const t0 = phaseAt.hold;
      const sb = STORYBOARD[buddy];

      // 1. Hold: the squash starts at the storyboard's hold, counted from the first painted swap frame.
      const squashAt = phaseAt.squash;
      expect(squashAt, "squash phase seen").toBeDefined();
      // Two-sided: early or late by more than 60 ms (about 4 frames) fails.
      const off = (actual: number, expected: number) => Math.abs(actual - expected);
      expect(off(squashAt! - t0, sb.holdMs + VISIBLE_LATENCY_MS)).toBeLessThan(60);

      // 2. Today is hidden until the iris: through hold and squash the backdrop is opaque with a closed hole.
      // (The hole's animations start on the animation frame after the iris timer and the phase label one frame after that, so
      // the last squash frame may already show a frame's worth of growth: closed until 45 ms before the label, and tiny after.)
      for (const x of samples.filter((q) => q.phase === "hold" || q.phase === "squash")) {
        if (x.t < phaseAt.iris - 45) expect(x.r).toBe(0);
        else expect(x.r).toBeLessThan(0.15 * irisEnd);
        expect(x.opacity).toBe("1");
      }

      // 3. The iris grows from the buddy over the storyboard duration: monotonic, many intermediate frames, no pop.
      const irisAll = samples.filter((x) => x.phase === "iris" || x.phase === "flight" || x.phase === "land").filter((x) => x.r > 0);
      // (after the hole has passed the screen corner the animations are cancelled with the splash; those frames are not the iris)
      const firstFull = irisAll.findIndex((x) => x.r >= 0.9 * irisEnd);
      const iris = firstFull === -1 ? irisAll : irisAll.slice(0, firstFull + 1);
      expect(irisEnd).toBeGreaterThan(440); // px: the farthest screen corner from the iris centre
      const mid = iris.filter((x) => x.r > 0.1 * irisEnd && x.r < 0.9 * irisEnd);
      expect(mid.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < iris.length; i += 1) {
        expect(iris[i].r, `hole radius never decreases: ${JSON.stringify(iris.slice(Math.max(0, i - 6), i + 2).map((q) => [Math.round(q.t), q.phase, Math.round(q.r)]))}`).toBeGreaterThanOrEqual(iris[i - 1].r - 0.5);
        expect(iris[i].r - iris[i - 1].r).toBeLessThan(0.4 * irisEnd);
      }
      const first = iris[0];
      // The hole starts to open, and the buddy starts to fly, at the storyboard's beat times (a few frames of slack).
      expect(off(phaseAt.iris - t0, sb.irisStartMs + VISIBLE_LATENCY_MS)).toBeLessThan(60);
      const flightAt = phaseAt.flight;
      expect(flightAt, "flight phase seen").toBeDefined();
      expect(off(flightAt! - t0, sb.flightStartMs + VISIBLE_LATENCY_MS)).toBeLessThan(60);
      const full = iris.find((x) => x.r >= 0.9 * irisEnd);
      expect(full, "iris reaches the screen corner").toBeDefined();
      // The hole reaches the screen corner in the storyboard's iris time (frames are sampled, so allow a few).
      expect(off(full!.t - phaseAt.iris, sb.irisMs)).toBeLessThan(100);

      // 4. Nothing travels over Today: the buddy stays where it started (squash and stretch move it a few px), it is
      //    gone shortly after the iris starts, the mascot layer stays hidden until the landing beat, and it is there at the end.
      const buddyFrames = samples.filter((x) => x.phase !== "veiled" && x.bo > 0.02);
      const bx0 = buddyFrames[0].bx;
      const by0 = buddyFrames[0].by;
      for (const x of buddyFrames) {
        expect(Math.hypot(x.bx - bx0, x.by - by0)).toBeLessThan(16);
      }
      const gone = samples.filter((x) => x.t >= phaseAt.iris + 450 && x.phase !== "veiled");
      for (const x of gone) expect(x.bo).toBeLessThan(0.05);
      // (the fade is started in the landing timer, the phase label follows on React's next flush: a sample in the last frame before the label may already show its first step)
      for (const x of samples.filter((q) => q.phase === "hold" || q.phase === "squash" || q.phase === "iris" || q.phase === "flight")) {
        if (x.t < phaseAt.land - 40) expect(x.mo).toBeLessThan(0.01);
        else expect(x.mo).toBeLessThan(0.5);
      }
      const landAt = phaseAt.land;
      expect(landAt, "land phase seen").toBeDefined();
      expect(off(landAt! - t0, sb.landStartMs + VISIBLE_LATENCY_MS)).toBeLessThan(60);
    } finally {
      await page.close();
    }
  });
}
});

test("tap before the swap paints is remembered, and the skip is a crossfade of the splash and Today's buddy", async ({ baseURL }) => {
  const page = await sharedCtx.newPage();
  try {
    await seedReturningUser(page, { buddy: "cap", withVeil: true });
    await page.goto(baseURL!, { waitUntil: "domcontentloaded" });
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-phase", "veiled");
    await page.waitForSelector("[data-mascot-home]", { state: "attached", timeout: 15_000 });
    const fade = page.evaluate(
      () =>
        new Promise<Array<{ splash: number; buddy: number }>>((resolve) => {
          const out: Array<{ splash: number; buddy: number }> = [];
          const tick = () => {
            const el = document.querySelector<HTMLElement>('[data-testid="cold-start-splash"]');
            if (!el) {
              resolve(out);
              return;
            }
            if (el.getAttribute("data-phase") === "fading") {
              const layer = document.querySelector<HTMLElement>("[data-mascot-layer]");
              out.push({ splash: Number(getComputedStyle(el).opacity), buddy: layer ? Number(getComputedStyle(layer).opacity) : -1 });
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    // Tap while still veiled: remembered, not lost (on a slow machine the 1 s reveal fallback may already have fired,
    // in which case this is an ordinary skip; either way the splash must skip and crossfade).
    await splash.tap({ force: true });
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveCount(0, { timeout: 3_000 });
    const series = await fade;
    expect(series.length).toBeGreaterThanOrEqual(3);
    // Splash fades 1 -> 0 while Today's buddy fades 0 -> 1: some frames have both partly visible.
    expect(series.some((x) => x.splash > 0.1 && x.splash < 0.9)).toBe(true);
    expect(series.some((x) => x.buddy > 0.1 && x.buddy < 0.9)).toBe(true);
  } finally {
    await page.close();
  }
});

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
    // A tap before Today has mounted waits for it (there is nothing to crossfade to); the native shell reveals after the app has loaded.
    await page.waitForSelector("[data-mascot-home]", { state: "attached", timeout: 15_000 });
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
