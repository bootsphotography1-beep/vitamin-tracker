/* The first run as it is now (2026-12-21): welcome → the food step → the meal's
 * result → make it yours, height and weight, activity (or Apple Health), goal →
 * your daily targets → alerts → the account → Today.
 *
 * Retired with the screens they tested: the name step and its journey moment,
 * the nutrition profile editor behind You (You's own rows replaced it) and the
 * welcome's nutrient ring (first launch shows the Mike hero; the ring lives on
 * in a replay from You and is covered by the unit tests). Apple Health inside
 * setup, the alerts offer and the ring hand-off are in
 * mike-onboarding-motion.spec.ts, the native splash in splash-motion.spec.ts. */
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
test.describe.configure({ timeout: 60_000 });

const PROFILE_KEY = "bloom:nutrition-profile:v1";
const HEALTH_KEY = "bloom:apple-health-enabled:v1";

/** Make the Apple Health step reachable in a plain browser: with no native
 *  bridge the panel would only ever show the platform-unavailable state, so
 *  the offer and "Not now" states could never be exercised. */
async function healthAvailable(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "Capacitor", {
      configurable: true,
      value: {
        getPlatform: () => "ios",
        Plugins: {
          MikeHealth: {
            availability: async () => ({ available: true }),
            requestAccess: async () => undefined,
            activeEnergy: async () => ({ kilocalories: null }),
          },
        },
      },
    });
  });
}

/** Skip the first-run walkthrough's own fixtures: a finished onboarding and the
 *  one-time tutorials marked as seen, so tests start on Today with no overlay. */
async function seedOnboarded(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: {
        onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
        draft: null,
        receipt: null,
      },
    }));
    localStorage.setItem("mike:post-onboarding-help-guide:v1", "seen");
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
  });
}

const SAVED_PROFILE = { version: 1, age: 40, heightCm: 170, weightKg: 65, activity: "moderate", sex: "female" };
const MACROS = ["protein", "carbohydrates", "totalFat"] as const;

const stored = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key);
const digits = (text: string | null) => Number((text ?? "").replace(/\D/g, ""));
const kcalOf = ([protein, carbs, fat]: number[]) => 4 * protein + 4 * carbs + 9 * fat;

/** First launch → log a banana → the meal's result. */
async function logFirstMeal(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("fm-get-started").click();
  await page.locator(".fm-starters button").filter({ hasText: "Banana" }).click();
  await page.getByTestId("portion-commit-lane").getByRole("button").click();
  await page.getByTestId("fm-save-meal").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
}

/** Every setup question, keeping the suggested body details. */
async function answerSetup(page: Page, goal?: "track-only" | "cut"): Promise<void> {
  await page.getByTestId("fm-set-targets").click();
  await page.getByTestId("ns-gender-male").click();
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-continue").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();
  if (goal) await page.getByTestId(`ns-goal-${goal}`).click();
  await page.getByTestId("ns-goal-continue").click();
}

/** Whatever is left of the first run (the alerts offer, then the account), both skipped. */
async function finishToToday(page: Page): Promise<void> {
  const alerts = page.getByTestId("fm-notifications-skip");
  const account = page.getByTestId("signin-skip-account");
  await expect(alerts.or(account).first()).toBeVisible();
  if (await alerts.isVisible()) await alerts.click();
  await account.click();
  await expect(page.getByTestId("fm-overlay")).toHaveCount(0);
  await expect(page.getByTestId("today-macros").first()).toBeVisible();
}

/** The three gram goals on Today's card. */
async function todayGoals(page: Page): Promise<number[]> {
  const card = page.getByTestId("today-macros").first();
  return Promise.all(MACROS.map(async (key) => digits(await card.locator(`[data-macro="${key}"] .today-macro-goal`).textContent())));
}

async function openYouTab(page: Page): Promise<void> {
  const tour = page.getByTestId("spotlight-skip");
  if (await tour.isVisible().catch(() => false)) await tour.click();
  await page.getByTestId("header-profile-avatar").click();
  await expect(page.getByTestId("more-screen")).toBeVisible();
}

test("setup ends on daily targets whose grams add up to the calories, edits carry to Today and Daily targets, and survive a reload", async ({ page }) => {
  await logFirstMeal(page);
  await answerSetup(page);
  const reveal = page.getByTestId("fm-targets-reveal");
  await expect(reveal.getByRole("heading", { name: "Your daily targets" })).toBeVisible();
  await expect(reveal).not.toContainText("of 28");
  await page.getByTestId("fm-macros-unit-g").click();
  const kcal = digits(await reveal.locator(".ms-sr-only").first().textContent());
  await expect(page.getByTestId("fm-targets-kcal")).toHaveText(kcal.toLocaleString("en-US"));
  const shown = () => Promise.all(MACROS.map(async (key) => digits(await page.getByTestId(`fm-macro-${key}-value`).textContent())));
  expect(kcalOf(await shown())).toBe(kcal);

  await page.getByTestId("fm-macro-protein-value").click();
  await page.getByTestId("fm-macro-protein-input").fill("150");
  await page.getByTestId("fm-macro-protein-input").press("Enter");
  await expect(page.getByTestId("fm-macro-protein-value")).toHaveText("150 g");
  expect(kcalOf(await shown())).toBe(kcal);
  await page.getByTestId("fm-macro-totalFat-more").click();
  await page.getByTestId("fm-macro-carbohydrates-less").click();
  const chosen = await shown();
  expect(kcalOf(chosen)).toBe(kcal);

  await page.getByTestId("fm-targets-continue").click();
  await finishToToday(page);
  expect(await todayGoals(page)).toEqual(chosen);
  await page.reload();
  await expect(page.getByTestId("today-macros").first()).toBeVisible();
  expect(await todayGoals(page)).toEqual(chosen);

  await openYouTab(page);
  await page.getByTestId("open-daily-targets").click();
  await expect(page.getByTestId("dt-calorie-goal")).toContainText(`${kcal.toLocaleString("en-US")} kcal`);
  const daily = await Promise.all(MACROS.map(async (key) => digits(await page.getByTestId(`dt-macro-${key}`).locator(".dt-macro-grams").textContent())));
  expect(daily).toEqual(chosen);

  // The custom editor opens on the same grams, and a new set saved there reaches Today.
  await page.getByTestId("dt-open-presets").click();
  await page.getByTestId("dt-preset-custom").click();
  await expect(page.getByTestId("dt-total-value")).toHaveText(`${kcal.toLocaleString("en-US")} of ${kcal.toLocaleString("en-US")} kcal`);
  await page.getByTestId("dt-input-protein").fill(String(chosen[0] - 10));
  await expect(page.getByTestId("dt-save")).toBeDisabled();
  await page.getByTestId("dt-input-carbohydrates").fill(String(chosen[1] + 10));
  await page.getByTestId("dt-save").click();
  await expect(page.getByTestId("dt-macro-protein")).toContainText(`${chosen[0] - 10} g`);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect.poll(() => todayGoals(page)).toEqual([chosen[0] - 10, chosen[1] + 10, chosen[2]]);
});

test("Just track has no targets step and no calorie goal", async ({ page }) => {
  await logFirstMeal(page);
  await answerSetup(page, "track-only");
  await expect(page.getByTestId("fm-notifications").or(page.getByTestId("signin-skip-account")).first()).toBeVisible();
  await expect(page.locator(".tv3-targets-root")).toHaveCount(0);
  await finishToToday(page);
  expect(JSON.parse((await stored(page, PROFILE_KEY))!).goal).toBe("track-only");
  // Today counts what was logged and shows no goal: no "of N kcal", no gram goals.
  await expect(page.getByTestId("today-kcal").first()).toHaveAttribute("data-track-only", "true");
  await expect(page.getByTestId("today-kcal").first()).toContainText("kcal logged");
  await expect(page.getByTestId("today-kcal").first()).not.toContainText(" of ");
  await expect(page.locator(".today-macro-goal")).toHaveCount(0);
});

test("skipping the questions stores no profile and leaves the general 2,000 kcal reference, with no gram goals made up", async ({ page }) => {
  await logFirstMeal(page);
  await page.getByTestId("fm-skip-account").click();
  await finishToToday(page);
  expect(await stored(page, PROFILE_KEY)).toBeNull();
  expect(await stored(page, HEALTH_KEY)).toBeNull();
  await expect(page.getByTestId("score-page-ring")).toContainText("of 2,000 kcal");
  // Gram goals are only ever the person's own.
  await expect(page.locator(".today-macro-goal")).toHaveCount(0);
});

test("a saved profile opens the setup on its own answers, and going through it keeps them and the Health choice", async ({ page }) => {
  await page.addInitScript(([key, value, health]) => {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, value);
    localStorage.setItem(health, "true");
  }, [PROFILE_KEY, JSON.stringify(SAVED_PROFILE), HEALTH_KEY]);
  await page.goto("/");
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("ns-age-wheel")).toHaveAttribute("aria-valuenow", "40");
  await expect(page.getByTestId("ns-gender-female")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-continue").click();
  await expect(page.getByTestId("nutrition-setup")).not.toHaveAttribute("data-step", "height");
  await page.reload();
  const profile = JSON.parse((await stored(page, PROFILE_KEY))!);
  expect(profile).toMatchObject({ age: 40, sex: "female" });
  expect(profile.heightCm).toBeCloseTo(170, 0);
  expect(profile.weightKg).toBeCloseTo(65, 0);
  expect(await stored(page, HEALTH_KEY)).toBe("true");
});

test("You: height and weight in pounds and feet move the calorie goal, and the macros follow it", async ({ page }) => {
  await seedOnboarded(page);
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, [PROFILE_KEY, JSON.stringify({ version: 1, age: 35, sex: "male", heightCm: 175, weightKg: 70, activity: "light" })]);
  await page.goto("/");
  await openYouTab(page);
  await page.getByTestId("more-identity").click();
  await expect(page.getByTestId("you-calorie-goal-row")).toContainText("2,250 kcal");
  await page.getByTestId("you-height-row").click();
  await page.getByTestId("mo-height-sheet").getByLabel("Unit").selectOption("ft");
  await page.getByTestId("mo-height-ft").fill("5");
  await page.getByTestId("mo-height-in").fill("10");
  await page.getByTestId("mo-sheet-save").click();
  await expect(page.getByTestId("mo-height-sheet")).toHaveCount(0);
  await page.getByTestId("you-weight-row").click();
  await page.getByTestId("mo-unit-select").selectOption("lb");
  await page.getByTestId("mo-field-input").fill("160");
  await page.getByTestId("mo-sheet-save").click();
  await expect(page.getByTestId("you-calorie-goal-row")).toContainText("2,300 kcal");
  const profile = JSON.parse((await stored(page, PROFILE_KEY))!);
  expect(profile.heightCm).toBeCloseTo(177.8, 1);
  expect(profile.weightKg).toBeCloseTo(72.57, 1);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect.poll(async () => kcalOf(await todayGoals(page))).toBe(2300);
});

test("active calories follow the selected day and disappear when import is disabled", async ({ page }) => {
  await seedOnboarded(page);
  await page.addInitScript(() => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    let firstDate: string | undefined;
    Object.defineProperty(window, "Capacitor", {
      value: {
        getPlatform: () => "ios",
        Plugins: {
          MikeHealth: {
            activeEnergy: async ({ date }: { date: string }) => {
              firstDate ??= date;
              return { kilocalories: date === firstDate ? 386 : 0 };
            },
          },
        },
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  await page.getByTestId("charts-card-macros").getByRole("button").first().click();
  await page.getByRole("button", { name: "See macros over time" }).click();
  await expect(page.getByTestId("apple-health-energy")).toContainText("386 kcal");
  await page.evaluate(() => {
    const key = "bloom:apple-health-enabled:v1";
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  });
  await expect(page.getByTestId("apple-health-energy")).toHaveCount(0);
});

test("Apple Health settings: unavailable in a browser, with a way back", async ({ page }) => {
  await seedOnboarded(page);
  await page.goto("/");
  await openYouTab(page);
  await page.getByTestId("open-apple-health").click();
  const settings = page.getByTestId("apple-health-settings");
  await expect(settings.getByTestId("apple-health-status")).toContainText("Available in the iPhone app");
  await expect(settings.getByText("Connect Apple Health")).toHaveCount(0);
  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(page.getByTestId("open-apple-health")).toBeVisible();
});

test("Apple Health settings: the offer changes nothing until it is tapped, then connects", async ({ page }) => {
  await healthAvailable(page);
  await seedOnboarded(page);
  await page.goto("/");
  await openYouTab(page);
  await page.getByTestId("open-apple-health").click();
  const settings = page.getByTestId("apple-health-settings");
  await expect(settings).toContainText("Mike reads nothing until you connect");
  expect(await stored(page, HEALTH_KEY)).toBeNull();
  await settings.getByTestId("apple-health-connect").click();
  await expect(settings.getByTestId("apple-health-status")).toContainText("Last read");
  expect(await stored(page, HEALTH_KEY)).toBe("true");
});

/* ---------- step motion ---------- */

/** Names of every keyframe set the onboarding motion adds. None of these may
 *  ever run under Reduce Motion. */
const ONBOARDING_MOTION_ANIMATIONS = [
  "onb-leave",
  "onb-lift",
  "onb-enter",
  "onb-shared-move",
  "onb-layer-in",
];

/** One frame while a step change plays: the still picture of the old step
 *  (`::view-transition-old(onb-step)`) and the new step's own controls, which
 *  arrive live (the "onb-enter" animations in onboardingArrival.ts). */
interface LayerSample {
  t: number;
  dir: string;
  oldOpacity: number;
  oldX: number;
  /** The most visible arriving control, or null once none is arriving. */
  newOpacity: number | null;
  newX: number;
}

interface MotionProbe {
  /** True if a live step host ever carried a filter (the live tree must stay sharp). */
  liveBlur: boolean;
  /** True if the retired lock or leaving attributes ever appeared. */
  legacyHooks: boolean;
  /** True if any pointer-blocking attribute or an inert overlay was seen. */
  locked: boolean;
  maxStepHosts: number;
  maxSetupHosts: number;
  animations: string[];
  /** Pseudo-element animations: "<keyframes> on <pseudo>". */
  layerAnimations: string[];
  samples: LayerSample[];
}

/** A true first launch, parked on the welcome. */
async function openFreshOnboarding(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  // A fresh launch paints a light shell first and swaps the real walkthrough in
  // when its code lands. Wait for that swap so the first tap goes through the
  // walkthrough's own step transition.
  await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
}

/** Samples every frame: how many live step trees exist (there must never be
 *  two), whether the live tree is ever filtered or locked, which keyframes run
 *  (on the page and on the snapshot layer) and, while a step change plays, the
 *  opacity, blur, scale and travel of the old picture and the new step. */
async function startMotionProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe: MotionProbe = {
      liveBlur: false,
      legacyHooks: false,
      locked: false,
      maxStepHosts: 0,
      maxSetupHosts: 0,
      animations: [],
      layerAnimations: [],
      samples: [],
    };
    (window as unknown as { __onbProbe: MotionProbe }).__onbProbe = probe;
    const parse = (style: CSSStyleDeclaration) => {
      const matrix = /^matrix(3d)?\(([^)]+)\)$/.exec(style.transform);
      const values = matrix ? matrix[2].split(",").map(Number) : [];
      return { opacity: Number(style.opacity), x: matrix ? (matrix[1] ? values[12] : values[4]) : 0 };
    };
    const root = document.documentElement;
    const frame = (now: number) => {
      const stepHosts = document.querySelectorAll<HTMLElement>(".fm-step-host");
      const setupHosts = document.querySelectorAll<HTMLElement>(".ns-step-content");
      probe.maxStepHosts = Math.max(probe.maxStepHosts, stepHosts.length);
      probe.maxSetupHosts = Math.max(probe.maxSetupHosts, setupHosts.length);
      for (const host of [...stepHosts, ...setupHosts]) {
        if (getComputedStyle(host).filter !== "none") probe.liveBlur = true;
        if (host.hasAttribute("data-leaving")) probe.legacyHooks = true;
      }
      const overlay = document.querySelector(".fm-overlay");
      if (overlay?.hasAttribute("data-transitioning") || overlay?.hasAttribute("inert")) probe.locked = true;
      if (overlay && getComputedStyle(overlay).pointerEvents === "none") probe.locked = true;
      for (const animation of document.getAnimations()) {
        const name = (animation as CSSAnimation).animationName || animation.id;
        if (!name) continue;
        if (!probe.animations.includes(name)) probe.animations.push(name);
        const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement;
        if (pseudo) {
          const label = `${name} on ${pseudo}`;
          if (!probe.layerAnimations.includes(label)) probe.layerAnimations.push(label);
        }
      }
      if (root.hasAttribute("data-onb-vt")) {
        try {
          const before = parse(getComputedStyle(root, "::view-transition-old(onb-step)"));
          const arriving = document.getAnimations()
            .filter((animation) => animation.id === "onb-enter")
            .map((animation) => parse(getComputedStyle((animation.effect as KeyframeEffect).target!)))
            .sort((a, b) => b.opacity - a.opacity)[0];
          probe.samples.push({
            t: now,
            dir: root.getAttribute("data-onb-dir") ?? "",
            oldOpacity: before.opacity,
            oldX: before.x,
            newOpacity: arriving?.opacity ?? null,
            newX: arriving?.x ?? 0,
          });
        } catch {
          // no snapshot layer yet
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function readMotionProbe(page: Page): Promise<MotionProbe> {
  return page.evaluate(() => (window as unknown as { __onbProbe: MotionProbe }).__onbProbe);
}

/** Wait for the step transition on screen to finish (the browser's snapshot
 *  layer is gone and the page's own animations have landed), so the next move
 *  starts from a settled step. */
async function waitForEntranceToFinish(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    !document.documentElement.hasAttribute("data-onb-vt") &&
    document.getAnimations().every((animation) => {
      const name = (animation as CSSAnimation).animationName ?? "";
      return !name.startsWith("onb-") || animation.playState !== "running" || /breathe|hover/.test(name);
    }),
  );
}

/** The same first launch for someone whose nutrition profile is already saved:
 *  Get started opens straight on the setup, on their answers. */
async function openOnSavedProfile(page: Page): Promise<void> {
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, value);
  }, [PROFILE_KEY, JSON.stringify(SAVED_PROFILE)]);
  await openFreshOnboarding(page);
}

/** Get started → the setup on its first step. */
async function walkToSetup(page: Page): Promise<Locator> {
  await page.getByTestId("fm-get-started").click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile", { timeout: 30_000 });
  return setup;
}

test("Reduce Motion: onboarding steps swap with a plain short fade, with no blur, no loops and no exit wait", async ({ page }) => {
  await openOnSavedProfile(page);
  await startMotionProbe(page);
  const setup = await walkToSetup(page);

  // Instant: the next step is committed by the click itself (a frame or two),
  // never after a 140 ms exit.
  const elapsedMs = await page.evaluate(() => new Promise<number>((resolve) => {
    const root = document.querySelector('[data-testid="nutrition-setup"]')!;
    const start = performance.now();
    new MutationObserver((_records, observer) => {
      if (root.getAttribute("data-step") !== "height") return;
      observer.disconnect();
      resolve(performance.now() - start);
    }).observe(root, { attributes: true, attributeFilter: ["data-step"] });
    document.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click();
  }));
  expect(elapsedMs).toBeLessThan(100);
  await expect(setup).toHaveAttribute("data-step", "height");
  await expect(page.locator(".ns-step-content")).toHaveCSS("animation-name", "onb-host-fade");

  await setup.getByTestId("ns-back").click();
  await expect(setup).toHaveAttribute("data-step", "profile");

  const probe = await readMotionProbe(page);
  expect(probe.liveBlur).toBe(false);
  expect(probe.legacyHooks).toBe(false);
  expect(probe.locked).toBe(false);
  expect(probe.samples).toHaveLength(0);
  expect(probe.layerAnimations).toEqual([]);
  expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
  expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
  for (const name of ONBOARDING_MOTION_ANIMATIONS) expect(probe.animations).not.toContain(name);
  await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
});

test.describe("full motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the old step and the new step overlap: the old picture leaves while the live controls arrive", async ({ page }) => {
    await openOnSavedProfile(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade, covered below.");
    await startMotionProbe(page);

    // Welcome → setup through a real tap, then a setup step forward and back:
    // the journey host and the setup's own step both play.
    const setup = await walkToSetup(page);
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-about-continue").click();
    await expect(setup).toHaveAttribute("data-step", "height");
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-back").click();
    await expect(setup).toHaveAttribute("data-step", "profile");
    await waitForEntranceToFinish(page);

    const probe = await readMotionProbe(page);
    // The retired sequential hooks are gone for good.
    expect(probe.legacyHooks).toBe(false);
    expect(probe.locked).toBe(false);
    expect(probe.layerAnimations).toContain("onb-leave on ::view-transition-old(onb-step)");
    expect(probe.animations).toContain("onb-enter");

    // Frames where BOTH are mid-flight at once.
    const overlapping = probe.samples.filter((sample) =>
      sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 &&
      sample.newOpacity !== null && sample.newOpacity > 0.05 && sample.newOpacity < 0.95,
    );
    expect(overlapping.length).toBeGreaterThanOrEqual(3);
    // Never a gap where the step is blank between the two.
    const cover = probe.samples.map((sample) => 1 - (1 - sample.oldOpacity) * (1 - (sample.newOpacity ?? 1)));
    expect(Math.min(...cover)).toBeGreaterThan(0.45);

    // Forward travels one way, back reverses it (offset of the old picture).
    const forward = probe.samples.filter((sample) => sample.dir === "forward");
    const back = probe.samples.filter((sample) => sample.dir === "back");
    expect(forward.length).toBeGreaterThan(0);
    expect(back.length).toBeGreaterThan(0);
    expect(Math.min(...forward.map((sample) => sample.oldX))).toBeLessThan(-1);
    expect(Math.max(...back.map((sample) => sample.oldX))).toBeGreaterThan(1);
    expect(Math.max(...forward.map((sample) => sample.newX))).toBeGreaterThan(1);
    expect(Math.min(...back.map((sample) => sample.newX))).toBeLessThan(-1);

    // One live tree: the live step host is never filtered and never doubled.
    expect(probe.liveBlur).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");
  });

  test("the next step is in the page at once and answers taps while the motion is still playing", async ({ page }) => {
    await openFreshOnboarding(page);
    // Where Back rests once the food step has settled.
    await page.getByTestId("fm-get-started").click();
    const backButton = page.getByTestId("fm-add-food").getByRole("button", { name: "Back", exact: true });
    await expect(backButton).toBeVisible();
    await waitForEntranceToFinish(page);
    const rest = (await backButton.boundingBox())!;
    await backButton.click();
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await waitForEntranceToFinish(page);
    await startMotionProbe(page);
    await page.evaluate(() => {
      const landed = { ms: -1, playing: false, start: 0, downs: [] as boolean[] };
      (window as unknown as { __landed: typeof landed }).__landed = landed;
      // First in line (before the app's own listeners): was the browser's
      // transition still playing at each press?
      window.addEventListener("pointerdown", () => {
        landed.downs.push(document.documentElement.hasAttribute("data-onb-vt"));
      }, true);
      document.querySelector('[data-testid="fm-get-started"]')!.addEventListener("pointerdown", () => {
        landed.start = performance.now();
      }, { once: true, capture: true });
      new MutationObserver((_records, observer) => {
        if (!document.querySelector('[data-testid="fm-add-food"]')) return;
        observer.disconnect();
        landed.ms = performance.now() - landed.start;
        landed.playing = document.documentElement.hasAttribute("data-onb-vt");
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByTestId("fm-get-started").click();
    // Tap Back while it is still sliding into place: as soon as the button covers the spot, found in the page
    // itself so there is no polling gap.
    await page.evaluate((spot) => new Promise<void>((resolve) => {
      const look = () => {
        const button = document.querySelector('[data-testid="fm-add-food"] button[aria-label="Back"]');
        const under = document.elementFromPoint(spot.x, spot.y);
        if (button && under && button.contains(under)) resolve();
        else requestAnimationFrame(look);
      };
      look();
    }), { x: rest.x + rest.width / 2, y: rest.y + rest.height / 2 });
    await page.mouse.click(rest.x + rest.width / 2, rest.y + rest.height / 2);
    await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 2_000 });
    const landed = await page.evaluate(() => (window as unknown as { __landed: { ms: number; playing: boolean; downs: boolean[] } }).__landed);
    expect(landed.ms).toBeGreaterThan(0);
    expect(landed.ms).toBeLessThan(250);
    // The state did not wait for the motion, and the tap arrived while the
    // browser was still animating and was not lost.
    expect(landed.playing).toBe(true);
    expect(landed.downs).toEqual([false, true]);

    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    const probe = await readMotionProbe(page);
    expect(probe.locked).toBe(false);
    expect(probe.legacyHooks).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
  });

  test("a screen whose code is slow to arrive keeps the current step on screen, then arrives with no stuck state", async ({ page }) => {
    // Hold the setup's code back (until the test lets it go) so the move to it has to wait.
    let releaseSetupCode: () => void = () => {};
    const setupCodeGate = new Promise<void>((resolve) => { releaseSetupCode = resolve; });
    await page.route(/NutritionSetup\.tsx/, async (route) => {
      await setupCodeGate;
      await route.continue();
    });
    await openOnSavedProfile(page);
    await startMotionProbe(page);
    await page.getByTestId("fm-get-started").click();

    // The welcome is still there: no blank frame, no loading placeholder, no transition left running.
    await page.waitForTimeout(1_300);
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.locator(".mike-route-status")).toHaveCount(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);

    releaseSetupCode();
    await expect(page.getByTestId("nutrition-setup")).toHaveAttribute("data-step", "profile", { timeout: 15_000 });
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    const probe = await readMotionProbe(page);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.locked).toBe(false);
  });

  test("a browser without View Transitions gets the plain short fade and the same immediate steps", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(document, "startViewTransition", { value: undefined, configurable: true });
    });
    await openOnSavedProfile(page);
    await startMotionProbe(page);
    const setup = await walkToSetup(page);
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "onb-host-fade");
    await setup.getByTestId("ns-back").click({ timeout: 2_000 });
    await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 2_000 });
    const probe = await readMotionProbe(page);
    expect(probe.samples).toHaveLength(0);
    expect(probe.layerAnimations.filter((name) => name.includes("view-transition"))).toEqual([]);
    expect(probe.liveBlur).toBe(false);
    expect(probe.locked).toBe(false);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });

  test("rapid activation lands on exactly one next step and a quick Back returns one step", async ({ page }) => {
    await openOnSavedProfile(page);
    await startMotionProbe(page);
    const setup = await walkToSetup(page);
    await waitForEntranceToFinish(page);
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");

    // Two activations in the same tick: one step forward, not two, and it stays.
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!;
      button.click();
      button.click();
    });
    await expect(setup).toHaveAttribute("data-step", "height");
    await page.waitForTimeout(800);
    await expect(setup).toHaveAttribute("data-step", "height");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCount(1);

    // Continue then Back as fast as the pointer allows. The Back tap during the
    // motion is taken at once, so the step goes back exactly one.
    await setup.getByRole("button", { name: "Continue", exact: true }).click();
    await setup.getByTestId("ns-back").click();
    await expect(setup).toHaveAttribute("data-step", "height");
    await page.waitForTimeout(800);
    await expect(setup).toHaveAttribute("data-step", "height");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator('.fm-overlay[data-transitioning="true"]')).toHaveCount(0);
    await expect(page.locator(".ns-step-content")).toHaveCount(1);
    await expect(page.locator(".ns-step-content")).toHaveCSS("filter", "none");

    const probe = await readMotionProbe(page);
    expect(probe.locked).toBe(false);
    expect(probe.legacyHooks).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    expect(probe.maxSetupHosts).toBeLessThanOrEqual(1);
  });
});

/* ---------- round 2: the fast launch shell's queued tap, and the pictures' geometry ---------- */

/** One frame of the snapshot layer, with the browser's own box and where each
 *  picture sits and how big it is (all in px, read from the pseudo-elements). */
interface PictureSample {
  /** Which step change this frame belongs to (1, 2, ...). */
  run: number;
  t: number;
  dir: string;
  groupW: number;
  groupH: number;
  groupX: number;
  groupY: number;
  oldLeft: number;
  oldTop: number;
  oldW: number;
  oldH: number;
  oldOpacity: number;
  /** The most visible arriving control, or null once none is arriving. */
  newOpacity: number | null;
  /** Controls that travel from the old step to the new one, at full strength all the way. */
  travelling: number;
}

interface PictureProbe {
  samples: PictureSample[];
  /** Properties any keyframe on the named group's pseudo-element ever animated. */
  groupKeyframeProps: string[];
  /** Every animation name seen anywhere (page and pseudo-elements). */
  animations: string[];
  /** Frames with no step on screen, or only the screen-loading placeholder. */
  blankFrames: number;
  /** Frames the browser's snapshot layer was up. */
  vtFrames: number;
  /** Transitions begun (the flag going on). */
  runs: number;
}

async function startPictureProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe: PictureProbe = {
      samples: [],
      groupKeyframeProps: [],
      animations: [],
      blankFrames: 0,
      vtFrames: 0,
      runs: 0,
    };
    (window as unknown as { __picProbe: PictureProbe }).__picProbe = probe;
    const root = document.documentElement;
    const px = (value: string) => (value.endsWith("px") ? Number(value.slice(0, -2)) : Number.NaN);
    let was = false;
    const frame = (now: number) => {
      const on = root.hasAttribute("data-onb-vt");
      if (on && !was) probe.runs += 1;
      was = on;
      if (!document.querySelector(".fm-step-host") || document.querySelector(".mike-route-status")) probe.blankFrames += 1;
      for (const animation of document.getAnimations()) {
        const name = (animation as CSSAnimation).animationName || animation.id;
        if (name && !probe.animations.includes(name)) probe.animations.push(name);
        const effect = animation.effect as KeyframeEffect | null;
        if (effect?.pseudoElement === "::view-transition-group(onb-step)") {
          for (const keyframe of effect.getKeyframes()) {
            for (const key of Object.keys(keyframe)) {
              if (!["offset", "easing", "composite", "computedOffset"].includes(key) && !probe.groupKeyframeProps.includes(key)) {
                probe.groupKeyframeProps.push(key);
              }
            }
          }
        }
      }
      if (on) {
        probe.vtFrames += 1;
        try {
          const group = getComputedStyle(root, "::view-transition-group(onb-step)");
          const before = getComputedStyle(root, "::view-transition-old(onb-step)");
          if (!Number.isFinite(px(before.width))) throw new Error("no snapshot layer yet");
          const live = document.getAnimations().filter((animation) => /^onb-/.test(animation.id));
          const targets = (entering: boolean) => live
            .filter((animation) => (animation.id === "onb-enter") === entering)
            .map((animation) => Number(getComputedStyle((animation.effect as KeyframeEffect).target!).opacity));
          const arriving = targets(true);
          const matrix = /^matrix\(([^)]+)\)$/.exec(group.transform);
          const values = matrix ? matrix[1].split(",").map(Number) : [];
          probe.samples.push({
            run: probe.runs,
            t: now,
            dir: root.getAttribute("data-onb-dir") ?? "",
            groupW: px(group.width),
            groupH: px(group.height),
            groupX: matrix ? values[4] : 0,
            groupY: matrix ? values[5] : 0,
            oldLeft: px(before.left),
            oldTop: px(before.top),
            oldW: px(before.width),
            oldH: px(before.height),
            oldOpacity: Number(before.opacity),
            newOpacity: arriving.length ? Math.max(...arriving) : null,
            travelling: targets(false).filter((opacity) => opacity > 0.95).length,
          });
        } catch {
          // no snapshot layer yet
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function readPictureProbe(page: Page): Promise<PictureProbe> {
  return page.evaluate(() => (window as unknown as { __picProbe: PictureProbe }).__picProbe);
}

/** Frames where the old picture is part-way out and the new step is already on its way in
 *  (controls fading in, or the food pictures travelling across). */
function overlappingFrames(samples: PictureSample[]): PictureSample[] {
  return samples.filter((sample) =>
    sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 &&
    ((sample.newOpacity !== null && sample.newOpacity > 0.05 && sample.newOpacity < 0.95) || sample.travelling > 0),
  );
}

const MODULE_GATE = /\/src\/AppBootstrap\.tsx/;

/** Hold the app module back, open the fast launch shell and wait for its welcome. */
async function openHeldShell(page: Page): Promise<{ release: () => void }> {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(MODULE_GATE, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  // Still the light shell: no hydrated walkthrough yet.
  await expect(page.locator('[data-testid="fm-overlay"][data-screen]')).toHaveCount(0);
  return { release };
}

test.describe("full motion: first-run handoff and picture geometry", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  test("welcome → food: the browser's group animates no width, height or position, and the old picture is not stretched or shifted", async ({ page }) => {
    await openFreshOnboarding(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade.");
    await startPictureProbe(page);
    const welcome = await page.locator(".fm-step-host").evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    });
    expect(welcome).toEqual({ x: 0, y: 0, w: 390, h: 844 });

    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-add-food")).toBeVisible({ timeout: 30_000 });
    await waitForEntranceToFinish(page);
    const food = await page.locator(".fm-step-host").evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    });
    // The two boxes really do differ: that is what used to stretch the pictures.
    expect(food).not.toEqual(welcome);

    const probe = await readPictureProbe(page);
    expect(probe.groupKeyframeProps).toEqual([]);
    const frames = probe.samples.filter((sample) => sample.run === 1);
    expect(frames.length).toBeGreaterThan(5);
    for (const frame of frames) {
      // The old picture is exactly the welcome, at its own size and place, for the whole motion.
      expect(frame.oldW).toBeCloseTo(welcome.w, 0);
      expect(frame.oldH).toBeCloseTo(welcome.h, 0);
      expect(frame.groupX + frame.oldLeft).toBeCloseTo(welcome.x, 0);
      expect(frame.groupY + frame.oldTop).toBeCloseTo(welcome.y, 0);
    }
    // An overlapping motion: the foods cross over while the welcome lifts away.
    expect(overlappingFrames(frames).length).toBeGreaterThanOrEqual(3);
    for (const name of ["onb-lift", "onb-avocado", "onb-banana", "onb-egg", "onb-berries-red", "onb-enter"]) {
      expect(probe.animations).toContain(name);
    }
    // The step that has just been through the transition does not dip to 35%
    // opacity again when the transition's flag lifts.
    expect(probe.animations).not.toContain("onb-host-fade");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("style", /onb-old/);
  });

  test("every step change keeps the group still and the old picture at its own size, forward and back", async ({ page }) => {
    await openFreshOnboarding(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade.");
    await startPictureProbe(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-add-food")).toBeVisible({ timeout: 30_000 });
    await waitForEntranceToFinish(page);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await waitForEntranceToFinish(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-add-food")).toBeVisible();
    await waitForEntranceToFinish(page);

    const probe = await readPictureProbe(page);
    expect(probe.runs).toBeGreaterThanOrEqual(3);
    expect(probe.groupKeyframeProps).toEqual([]);
    for (let run = 1; run <= probe.runs; run += 1) {
      const frames = probe.samples.filter((sample) => sample.run === run);
      expect(frames.length, `run ${run} frames`).toBeGreaterThan(3);
      const first = frames[0];
      for (const frame of frames) {
        // Nothing about the group or the old picture's box changes in a motion.
        expect(frame.groupW).toBeCloseTo(first.groupW, 1);
        expect(frame.groupH).toBeCloseTo(first.groupH, 1);
        expect(frame.groupX).toBeCloseTo(first.groupX, 1);
        expect(frame.groupY).toBeCloseTo(first.groupY, 1);
        expect(frame.oldW).toBeCloseTo(first.oldW, 1);
        expect(frame.oldH).toBeCloseTo(first.oldH, 1);
        expect(frame.oldLeft).toBeCloseTo(first.oldLeft, 1);
        expect(frame.oldTop).toBeCloseTo(first.oldTop, 1);
      }
    }
    // Both directions still play, backwards flips the travel.
    expect(new Set(probe.samples.map((sample) => sample.dir))).toEqual(new Set(["forward", "back"]));
    expect(probe.animations).not.toContain("onb-host-fade");
  });

  test("a tap on the fast shell's welcome before the app has loaded joins the overlapping transition when it arrives", async ({ page }) => {
    const { release } = await openHeldShell(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade.");
    await startPictureProbe(page);

    // The tap is committed on the welcome, which stays up and sharp while the
    // app is on its way: no blank frame, no placeholder, no transition yet.
    await page.getByTestId("fm-get-started").click();
    await page.waitForTimeout(600);
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.getByTestId("fm-add-food")).toHaveCount(0);
    await expect(page.locator(".mike-route-status")).toHaveCount(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    let probe = await readPictureProbe(page);
    expect(probe.runs).toBe(0);
    expect(probe.blankFrames).toBe(0);

    release();
    // Exactly one food step, on the one live walkthrough.
    await expect(page.getByTestId("fm-add-food")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("fm-add-food")).toHaveCount(1);
    await waitForEntranceToFinish(page);
    await expect(page.locator('[data-testid="fm-overlay"]')).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator('[data-testid="fm-overlay"]')).toHaveAttribute("data-step", "add-food");

    probe = await readPictureProbe(page);
    expect(probe.runs).toBe(1);
    // The old welcome is the picture that leaves, at its own size, while the
    // new step arrives over it (the same overlap as every other step).
    const frames = probe.samples;
    expect(overlappingFrames(frames).length).toBeGreaterThanOrEqual(3);
    expect(frames[0].oldW).toBeCloseTo(390, 0);
    expect(frames[0].oldH).toBeCloseTo(844, 0);
    expect(probe.groupKeyframeProps).toEqual([]);
    expect(probe.animations).toContain("onb-lift");
    expect(probe.animations).toContain("onb-enter");
    expect(probe.animations).not.toContain("onb-host-fade");
    // At no point was there a blank frame or the loading placeholder.
    expect(probe.blankFrames).toBe(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    // The step is live: it answers input now.
    await page.locator(".fm-starters button").first().click();
    await expect(page.getByTestId("fm-portion")).toBeVisible();
  });

  test("a queued Sign in arrives the same way, with no blank frame", async ({ page }) => {
    const { release } = await openHeldShell(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade.");
    await startPictureProbe(page);
    await page.getByTestId("fm-welcome-signin").click();
    await page.waitForTimeout(400);
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    release();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="account"]')).toBeVisible({ timeout: 60_000 });
    await waitForEntranceToFinish(page);
    const probe = await readPictureProbe(page);
    expect(probe.runs).toBe(1);
    // At least one sampled frame has both in flight (they share about 100 ms, so a slow machine sees few).
    expect(overlappingFrames(probe.samples).length).toBeGreaterThanOrEqual(1);
    expect(probe.groupKeyframeProps).toEqual([]);
    expect(probe.blankFrames).toBe(0);
    expect(probe.animations).not.toContain("onb-host-fade");
    await expect(page.locator('[data-testid="fm-overlay"]')).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });

  test("two different taps in one frame: the last one wins, the earlier step change never lands after it", async ({ page }) => {
    await openFreshOnboarding(page);
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-testid="fm-get-started"]')!.click();
      document.querySelector<HTMLElement>('[data-testid="fm-welcome-signin"]')!.click();
    });
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="account"]')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="account"]')).toBeVisible();
    await expect(page.getByTestId("fm-add-food")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });

  test("with no tap the shell hydrates in place: no transition, no extra fade", async ({ page }) => {
    const { release } = await openHeldShell(page);
    await startPictureProbe(page);
    await page.waitForTimeout(400);
    release();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    await page.waitForTimeout(700);
    const probe = await readPictureProbe(page);
    expect(probe.runs).toBe(0);
    expect(probe.vtFrames).toBe(0);
    expect(probe.blankFrames).toBe(0);
    expect(probe.animations).not.toContain("onb-host-fade");
    for (const name of ONBOARDING_MOTION_ANIMATIONS) expect(probe.animations).not.toContain(name);
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "none");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("style", /onb-old/);
  });
});

test.describe("Reduce Motion: first-run handoff", () => {
  test("a queued tap on the fast shell arrives with the plain short fade, never a transition or a blank frame", async ({ page }) => {
    const { release } = await openHeldShell(page);
    await startPictureProbe(page);
    await page.getByTestId("fm-get-started").click();
    await page.waitForTimeout(400);
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    release();
    await expect(page.getByTestId("fm-add-food")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("fm-add-food")).toHaveCount(1);
    const probe = await readPictureProbe(page);
    expect(probe.runs).toBe(0);
    expect(probe.vtFrames).toBe(0);
    expect(probe.blankFrames).toBe(0);
    for (const name of ONBOARDING_MOTION_ANIMATIONS) expect(probe.animations).not.toContain(name);
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "onb-host-fade");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });
});

test("the onboarding motion only ever moves transform and opacity: no blur, no size, in any keyframes", async ({ page }) => {
  await openFreshOnboarding(page);
  const keyframes = await page.evaluate(() => {
    const found: Record<string, string[]> = {};
    const walk = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        if (rule instanceof CSSKeyframesRule && rule.name.startsWith("onb-")) {
          found[rule.name] = Array.from(rule.cssRules).flatMap((frame) => Array.from((frame as CSSKeyframeRule).style));
        } else if (rule instanceof CSSGroupingRule) {
          walk(rule.cssRules);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try { walk(sheet.cssRules); } catch { /* cross-origin sheet */ }
    }
    return found;
  });
  expect(Object.keys(keyframes)).toEqual(expect.arrayContaining(["onb-leave", "onb-lift", "onb-shared-move"]));
  const moving = new Set(Object.values(keyframes).flat());
  expect([...moving].filter((property) => !["opacity", "transform", "translate", "scale"].includes(property) && !property.startsWith("animation-timing"))).toEqual([]);
});
