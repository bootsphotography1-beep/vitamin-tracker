import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

test.beforeEach(async ({ page }) => {
  // The Founding Member sheet is not under test here: mark it already claimed so it never covers Today after onboarding.
  await page.addInitScript(() => {
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
  });
});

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

/** Onboarding v2 (owner-approved 2026-12-08), from the Welcome to "Make the targets yours": Get started opens the
 *  first meal, one tap on a USDA food (snacks, so the tile never depends on the clock) logs it, "Save my progress"
 *  opens the account step, which is skipped as a guest. No name step, no journey moment, no setup before the meal. */
async function walkToMakeItYours(page: Page, settle?: () => Promise<void>): Promise<void> {
  const after = async () => { if (settle) await settle(); };
  await page.getByTestId("fm-get-started").click();
  await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 30_000 });
  await after();
  await page.getByTestId("fm-meal-chip").click();
  await page.getByTestId("fm-meal-snacks").click();
  await page.getByTestId("fm-quick-usda-171688").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await after();
  await page.getByTestId("fm-create-account").click();
  // Let the account step settle like every other step before tapping in it:
  // it is a little taller than an 844 pt phone, so reaching "Skip for now"
  // scrolls the overlay, which would move the group mid-transition.
  await expect(page.getByTestId("signin-skip-account")).toBeVisible();
  await after();
  await page.getByTestId("signin-skip-account").click();
  // Skipping asks first ("Are you sure?", guest-mike-signup): continue as a guest.
  await page.getByTestId("signin-skip-continue").click();
  await expect(page.getByTestId("fm-make-it-yours")).toBeVisible();
  await after();
}

/** The whole v2 route to the nutrition setup's first step ("Make them mine"). */
async function walkToSetupFrom(page: Page, settle?: () => Promise<void>): Promise<Locator> {
  await walkToMakeItYours(page, settle);
  await page.getByTestId("fm-make-it-yours-start").click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");
  return setup;
}

/** First launch to the optional nutrition setup (onboarding v2). */
async function startFirstRunSetup(page: Page): Promise<void> {
  await page.goto("/");
  await walkToSetupFrom(page);
}

/** Age and gender on the first step, then imperial height and weight. */
async function fillProfileSteps(page: Page, { age, sex, feet, inches, lb }: { age: string; sex: "Male" | "Female"; feet: string; inches: string; lb: string }) {
  await page.getByTestId("ns-age-input").fill(age);
  await page.getByRole("radio", { name: sex, exact: true }).click();
  await page.getByTestId("ns-about-continue").click();
  await page.getByRole("spinbutton", { name: "Feet" }).fill(feet);
  await page.getByRole("spinbutton", { name: "Inches" }).fill(inches);
  await page.getByTestId("ns-height-continue").click();
  await page.getByRole("spinbutton").first().fill(lb);
  await page.getByTestId("ns-weight-continue").click();
}

/** After the setup finishes (onboarding v2): the reminder screen is the last step, then Today. */
async function finishFirstRunToToday(page: Page): Promise<void> {
  await expect(page.getByTestId("fm-reminder")).toBeVisible();
  // "Not now" where reminders are available, "Open Today" where they are not.
  await page.locator('[data-testid="fm-reminder-skip"], [data-testid="fm-reminder-continue"]').click();
  await dismissTour(page);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeAttached();
}

/** The first-visit spotlight tour can overlay Today; skip it when it appears. */
async function dismissTour(page: Page): Promise<void> {
  const skip = page.getByTestId("spotlight-skip");
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function openTrends(page: Page): Promise<void> {
  await dismissTour(page);
  await page.getByRole("button", { name: "Trends", exact: true }).click();
}

/** Trends is a hub of cards now: macros, suggested energy and Apple Health energy live on the Macros page. */
async function openMacros(page: Page): Promise<void> {
  await openTrends(page);
  await page.getByTestId("charts-card-macros").click();
  await expect(page.getByTestId("macros-detail-page")).toBeVisible();
}

/** The vitamin reference table (General Daily Values / age table) lives on the Micros page. */
async function openMicros(page: Page): Promise<void> {
  await openTrends(page);
  await page.getByTestId("charts-card-micros").click();
  await expect(page.getByTestId("micros-detail-page")).toBeVisible();
}

async function closeChartDetail(page: Page): Promise<void> {
  await page.locator(".chart-detail-back").click();
}

async function openYou(page: Page): Promise<void> {
  await dismissTour(page);
  await page.getByTestId("header-profile-avatar").click();
}

test("optional nutrition onboarding updates the daily suggestions and references", async ({ page }) => {
  await startFirstRunSetup(page);
  const setup = page.getByTestId("nutrition-setup");

  // Age is a number field: out-of-range values are refused with a visible error.
  const age = page.getByTestId("ns-age-input");
  await age.fill("17");
  await page.getByTestId("ns-about-continue").click();
  await expect(setup.getByRole("alert")).toBeVisible();
  await age.fill("35");
  await setup.getByRole("radio", { name: "Male", exact: true }).click();
  await page.getByTestId("ns-about-continue").click();
  await page.getByRole("spinbutton", { name: "Feet" }).fill("5");
  await page.getByRole("spinbutton", { name: "Inches" }).fill("9");
  await page.getByTestId("ns-height-continue").click();
  await page.getByRole("spinbutton").first().fill("154");
  await page.getByTestId("ns-weight-continue").click();
  await page.getByTestId("ns-goal-maintain").click();
  await page.getByTestId("ns-goal-continue").click();
  await page.getByTestId("ns-activity-manual").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();
  // (exclusions step removed from onboarding v2, owner-approved 2026-12-08: they stay in Settings → Preferences)
  await finishFirstRunToToday(page);

  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
  await expect(page.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();
  await closeChartDetail(page);
  await page.getByTestId("charts-card-micros").click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");

  await page.reload();
  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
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
  await openMacros(page);
  const readout = page.getByTestId("apple-health-energy");
  await expect(readout).toContainText("386 kcal");

  await closeChartDetail(page);
  await page.getByRole("button", { name: "Previous day" }).click();
  await page.getByTestId("charts-card-macros").click();
  await expect(readout).toContainText("0 kcal");
  await expect(page.getByTestId("macro-energy")).toHaveText("—");

  await page.evaluate(() => {
    const key = "bloom:apple-health-enabled:v1";
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  });
  await expect(readout).toHaveCount(0);
});

test("skipping a blank profile leaves the optional setup directly, with no permission step", async ({ page }) => {
  await startFirstRunSetup(page);
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");

  await setup.getByTestId("ns-skip-for-now").click();

  // Skipping the profile moves on to the activity question; no Apple Health panel is shown.
  await expect(setup).toHaveAttribute("data-step", "activity");
  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  await page.getByTestId("ns-activity-skip").click();
  // Onboarding v2: the setup is the last step before the reminder (no exclusions step, no meal after it).
  await expect(page.getByTestId("fm-reminder")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await finishFirstRunToToday(page);
  await openMacros(page);
  const macros = page.getByRole("table", { name: "Daily macronutrients" });
  await expect(macros.getByRole("columnheader", { name: "Logged" })).toBeVisible();
  await expect(macros.getByRole("columnheader", { name: "Suggested" })).toHaveCount(0);
  await closeChartDetail(page);
  await page.getByTestId("charts-card-micros").click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("partial profile (age only) keeps general Daily Values, with no Apple Health offer in onboarding", async ({ page }) => {
  await startFirstRunSetup(page);
  const setup = page.getByTestId("nutrition-setup");
  // Only age: a saved but incomplete profile cannot produce a suggestion.
  await page.getByTestId("ns-age-input").fill("35");
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-skip").click();
  await page.getByTestId("ns-weight-skip").click();
  await page.getByTestId("ns-goal-skip").click();
  await page.getByTestId("ns-activity-manual").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();

  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await finishFirstRunToToday(page);
  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
  await closeChartDetail(page);
  await page.getByTestId("charts-card-micros").click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("partial profile: onboarding offers Apple Health where available, and Not now moves on without repeating", async ({ page }) => {
  await healthAvailable(page);
  await startFirstRunSetup(page);
  const setup = page.getByTestId("nutrition-setup");
  await page.getByTestId("ns-age-input").fill("35");
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-skip").click();
  await page.getByTestId("ns-weight-skip").click();

  // After the body basics and before the goal: a numbered step of six (onboarding v2 has no exclusions step).
  const health = page.getByTestId("apple-health-panel");
  await expect(setup).toHaveAttribute("data-step", "health");
  await expect(health).toHaveAttribute("data-state", "offer");
  await expect(setup.locator(".ns-header-label")).toHaveText("4 of 6");
  await expect(health.getByRole("heading", { name: "Bring in Apple Health" })).toBeFocused();
  await expect(health).toContainText("Optional.");
  await expect(health).toContainText("estimate how much you burn each day");
  await expect(health).toContainText("calorie target");
  await expect(health).toContainText("workouts, weight and sleep where available");
  await expect(health).toContainText("You choose what to share in Apple’s sheet");
  await expect(health).toContainText("change it any time in You");
  await expect(health.getByTestId("apple-health-connect")).toHaveText("Connect Apple Health");
  await expect(health.getByTestId("apple-health-not-now")).toHaveText("Not now");
  // No settings-only sections inside the first-run step.
  await expect(health.getByTestId("apple-health-meal-write")).toHaveCount(0);
  await expect(health.getByTestId("apple-health-activity")).toHaveCount(0);

  await health.getByTestId("apple-health-not-now").click();
  await expect(setup).toHaveAttribute("data-step", "goal");
  await expect(page.getByRole("heading", { name: "What’s your goal?" })).toBeFocused();
  await expect(setup.locator(".ns-header-label")).toHaveText("5 of 6");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await page.getByTestId("ns-goal-skip").click();
  await page.getByTestId("ns-activity-manual").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();

  await expect(page.getByTestId("fm-reminder")).toBeVisible();
  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await finishFirstRunToToday(page);
  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
  await closeChartDetail(page);
  await page.getByTestId("charts-card-micros").click();
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("onboarding Apple Health: Connect enables the connection and continues to the goal", async ({ page }) => {
  await healthAvailable(page);
  await startFirstRunSetup(page);
  const setup = page.getByTestId("nutrition-setup");
  await page.getByTestId("ns-age-input").fill("35");
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-skip").click();
  await page.getByTestId("ns-weight-skip").click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "offer");
  await health.getByTestId("apple-health-connect").click();
  await expect(health).toHaveAttribute("data-state", "no-data");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");
  await health.getByTestId("apple-health-continue").click();
  await expect(setup).toHaveAttribute("data-step", "goal");
});

test("complete profile keeps calculated suggestions and leaves onboarding without an Apple Health step", async ({ page }) => {
  await startFirstRunSetup(page);
  await fillProfileSteps(page, { age: "35", sex: "Male", feet: "5", inches: "9", lb: "154" });
  await page.getByTestId("ns-goal-maintain").click();
  await page.getByTestId("ns-goal-continue").click();
  await page.getByTestId("ns-activity-manual").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();

  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  await finishFirstRunToToday(page);
  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
});

test("skipping preserves a saved profile and an existing Health preference across reload", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bloom:apple-health-enabled:v1", "true");
    localStorage.setItem(
      "bloom:nutrition-profile:v1",
      JSON.stringify({ version: 1, age: 40, heightCm: 170, weightKg: 65, activity: "moderate", sex: "female" }),
    );
  });
  await page.goto("/");
  const setup = await walkToSetupFrom(page);
  // The same controls expose their saved values naturally.
  await expect(setup.getByTestId("ns-age-input")).toHaveValue("40");
  await expect(setup.getByRole("radio", { name: "Female", exact: true })).toHaveAttribute("aria-checked", "true");
  await setup.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();
  await finishFirstRunToToday(page);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).age, PROFILE_KEY)).toBe(40);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");

  await page.reload();
  await openMacros(page);
  await expect(page.getByTestId("macro-suggested-energy")).not.toContainText("—");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");
});

test("US measurements preview a maintenance estimate before saving", async ({ page }) => {
  await seedOnboarded(page);
  await page.goto("/");
  await openYou(page);
  await page.getByTestId("open-nutrition-profile").click();
  const editor = page.getByTestId("nutrition-profile-editor");
  await editor.getByTestId("ns-profile-age-input").fill("35");
  await editor.getByLabel("Gender (for references)").click();
  await page.getByRole("option", { name: "Male", exact: true }).click();
  await editor.getByRole("button", { name: "Metric", exact: true }).click();
  await editor.getByLabel("Height (cm)").fill("175");
  await editor.getByLabel("Weight (kg)").fill("70");
  await editor.getByRole("radiogroup", { name: "Activity level" }).getByRole("radio", { name: "Lightly active", exact: true }).click();
  const preview = editor.getByTestId("nutrition-profile-preview");
  await expect(preview).toContainText("2,250 kcal per day");

  await editor.getByRole("button", { name: "Imperial", exact: true }).click();
  // 175 cm is 5 ft 8.9 in: imperial height is entered as feet and inches.
  await expect(editor.getByLabel("Height feet")).toHaveValue("5");
  await expect(editor.getByLabel("Height inches")).toHaveValue("8.9");
  await expect(editor.getByLabel("Weight (lb)")).toHaveValue("154.3");
  await editor.getByRole("button", { name: "Metric", exact: true }).click();
  await expect(editor.getByLabel("Height (cm)")).toHaveValue("175");
  await expect(editor.getByLabel("Weight (kg)")).toHaveValue("70");
  await editor.getByRole("button", { name: "Imperial", exact: true }).click();
  await editor.getByLabel("Height feet").fill("5");
  await editor.getByLabel("Height inches").fill("10");
  await editor.getByLabel("Weight (lb)").fill("160");
  await expect(preview).toContainText("2,300 kcal per day");
  const method = editor.getByRole("button", { name: "How targets work", exact: true });
  await method.click();
  await expect(method).toHaveAttribute("aria-expanded", "true");
  await expect(editor.getByText(/Mifflin–St Jeor/)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();

  await editor.getByRole("button", { name: "Save profile", exact: true }).click();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROFILE_KEY);
  expect(stored.heightCm).toBe(177.8);
  expect(stored.weightKg).toBeCloseTo(72.574779, 5);
});

test("standalone Apple Health settings work independently, with or without a profile", async ({ page }) => {
  await seedOnboarded(page);
  await page.goto("/");
  await openYou(page);
  await page.getByTestId("open-apple-health").click();

  const empty = page.getByTestId("apple-health-panel");
  await expect(empty).toHaveAttribute("data-state", "unavailable");
  await expect(empty.getByTestId("apple-health-not-now")).toHaveCount(0);
  await empty.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("open-apple-health")).toBeVisible();

  // A populated profile must not change the settings panel's own behaviour.
  await page.evaluate((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, age: 35, heightCm: 175, weightKg: 70, activity: "light", sex: "male" }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  }, PROFILE_KEY);
  await page.getByTestId("open-apple-health").click();
  const populated = page.getByTestId("apple-health-panel");
  await expect(populated).toHaveAttribute("data-state", "unavailable");
  await expect(populated.getByTestId("apple-health-connect")).toHaveCount(0);
  await expect(populated.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();
});

test("Apple Health settings offer connects or stays off, with Back to You and no Not now", async ({ page }) => {
  await healthAvailable(page);
  await seedOnboarded(page);
  await page.goto("/");
  await openYou(page);
  await page.getByTestId("open-apple-health").click();

  const offer = page.getByTestId("apple-health-panel");
  await expect(offer).toHaveAttribute("data-state", "offer");
  await expect(offer.getByTestId("apple-health-connect")).toBeVisible();
  await expect(offer.getByTestId("apple-health-not-now")).toHaveCount(0);
  await expect(offer.getByRole("button", { name: "Back" })).toBeVisible();
  await offer.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("open-apple-health")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
});

test("settings profile has one clear Close and pickers with visible labels and natural values", async ({ page }) => {
  await seedOnboarded(page);
  await page.goto("/");
  await openYou(page);
  await page.getByTestId("open-nutrition-profile").click();

  const editor = page.getByTestId("nutrition-profile-editor");
  await expect(editor.getByTestId("ns-profile-close")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Back" })).toHaveCount(0);
  await expect(editor.getByText("Optional. Your details stay on this device and are used for suggestions only.", { exact: true })).toBeVisible();

  const sex = editor.getByLabel("Gender (for references)");
  const activity = editor.getByRole("radiogroup", { name: "Activity level" });
  await expect(sex).toHaveText("Not specified");
  await expect(activity.getByRole("radio", { checked: true })).toHaveCount(0);
  await sex.click();
  await page.getByRole("option", { name: "Female", exact: true }).click();
  await activity.getByRole("radio", { name: "Moderately active", exact: true }).click();
  await expect(sex).toContainText("Female");
  await expect(activity.getByRole("radio", { name: "Moderately active", exact: true })).toHaveAttribute("aria-checked", "true");

  await editor.getByTestId("ns-profile-close").click();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  // Closing without saving leaves the profile blank.
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
});

/* ---------- onboarding motion: blur-crossfade, hero loops, Reduce Motion ---------- */

/** Names of every keyframe set the onboarding motion adds. None of these may
 *  ever run under Reduce Motion. */
const ONBOARDING_MOTION_ANIMATIONS = [
  "onb-host-in",
  "onb-host-out",
  "onb-layer-in",
  "onb-hero-breathe",
  "onb-layer-hover",
  "cold-start-letter",
];

/** One frame of the browser's snapshot layer while a step change plays: the
 *  still picture of the old step and the live new step, read from the
 *  `::view-transition-old/new(onb-step)` pseudo-elements. */
interface LayerSample {
  t: number;
  dir: string;
  oldOpacity: number;
  newOpacity: number;
  oldBlur: number;
  newBlur: number;
  oldScale: number;
  newScale: number;
  oldX: number;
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

/** A true first launch whose "Your journey starts now" moment was already seen,
 *  and which parks on the welcome (onboarding v2: Get started opens the first meal). */
async function openFreshOnboarding(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
  });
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
      const blur = /blur\(([\d.]+)px\)/.exec(style.filter);
      const matrix = /^matrix(3d)?\(([^)]+)\)$/.exec(style.transform);
      const values = matrix ? matrix[2].split(",").map(Number) : [];
      return {
        opacity: Number(style.opacity),
        blur: blur ? Number(blur[1]) : 0,
        scale: matrix ? values[0] : 1,
        x: matrix ? (matrix[1] ? values[12] : values[4]) : 0,
      };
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
        const name = (animation as CSSAnimation).animationName;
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
          const after = parse(getComputedStyle(root, "::view-transition-new(onb-step)"));
          probe.samples.push({
            t: now,
            dir: root.getAttribute("data-onb-dir") ?? "",
            oldOpacity: before.opacity,
            newOpacity: after.opacity,
            oldBlur: before.blur,
            newBlur: after.blur,
            oldScale: before.scale,
            newScale: after.scale,
            oldX: before.x,
            newX: after.x,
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

/** Welcome → first meal → result → account (skipped) → Make it yours → setup on its first step. */
async function walkToSetup(page: Page): Promise<Locator> {
  return walkToSetupFrom(page);
}

/** The first meal's own Back button (the name step and its Back are gone, onboarding v2). */
const mealBack = (page: Page) => page.locator(".fm-back");

test("Reduce Motion: onboarding steps swap with a plain short fade, with no blur, no loops and no exit wait", async ({ page }) => {
  await openFreshOnboarding(page);
  await startMotionProbe(page);
  const setup = await walkToSetup(page);

  // The setup's first step never plays a second entrance inside its host, and
  // the hero has no loop.
  await expect(page.locator(".fm-step-mascot")).toHaveCSS("animation-name", "none");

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
  await expect(page.locator(".fm-step-mascot")).toHaveCSS("animation-name", "none");
});

test("Reduce Motion: the cold-start splash shows Mike whole, with no letter animation", async ({ page }) => {
  await page.goto("/?splash=1");
  const wordmark = page.locator(".cold-start-splash__wordmark");
  await expect(wordmark).toHaveText("Mike");
  const letters = page.locator(".cold-start-splash__letter");
  await expect(letters).toHaveCount(4);
  for (const letter of await letters.all()) {
    await expect(letter).toHaveCSS("animation-name", "none");
    await expect(letter).toHaveCSS("filter", "none");
    await expect(letter).toHaveCSS("opacity", "1");
  }
});

test.describe("full motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the cold-start splash reveals Mike letter by letter", async ({ page }) => {
    await page.goto("/?splash=1");
    await expect(page.locator(".cold-start-splash__wordmark")).toHaveText("Mike");
    const letters = page.locator(".cold-start-splash__letter");
    await expect(letters).toHaveCount(4);
    const styles = await letters.evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return { name: style.animationName, delay: parseFloat(style.animationDelay) };
      }),
    );
    expect(styles.map((style) => style.name)).toEqual(Array(4).fill("cold-start-letter"));
    // Each letter starts after the one before it.
    for (let index = 1; index < styles.length; index += 1) {
      expect(styles[index].delay).toBeGreaterThan(styles[index - 1].delay);
    }
  });

  test("under the native launch veil the splash keeps its letters paused, then reveals them when the veil lifts", async ({ page }) => {
    // A stand-in for the iOS shell: it takes the splash's "painted" message and
    // answers with the reveal event only when the test says the veil is lifting.
    await page.addInitScript(() => {
      const posted: unknown[] = [];
      (window as unknown as { __posted: unknown[] }).__posted = posted;
      (window as unknown as { webkit: unknown }).webkit = {
        messageHandlers: { mikeFirstPaint: { postMessage: (body: unknown) => posted.push(body) } },
      };
    });
    await page.goto("/?splash=1");
    const splash = page.getByTestId("cold-start-splash");
    const letters = page.locator(".cold-start-splash__letter");
    await expect(splash).toHaveAttribute("data-phase", "veiled");
    await expect(letters).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      await expect(letters.nth(index)).toHaveCSS("animation-play-state", "paused");
      await expect(letters.nth(index)).toHaveCSS("opacity", "0");
    }
    await expect.poll(() => page.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted)).toContain("splash");

    await page.evaluate(() => window.dispatchEvent(new Event("mike:launch-reveal")));
    await expect(splash).toHaveAttribute("data-phase", "hold");
    for (let index = 0; index < 4; index += 1) {
      await expect(letters.nth(index)).toHaveCSS("animation-play-state", "running");
    }
    // They land one after another, the last one after the first.
    await expect(letters.nth(0)).toHaveCSS("opacity", "1", { timeout: 5_000 });
    await expect(letters.nth(3)).toHaveCSS("opacity", "1", { timeout: 5_000 });
  });

  test("the old step and the new step overlap: old blurs, fades and shrinks while the new one sharpens in", async ({ page }) => {
    await openFreshOnboarding(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade, covered below.");
    await startMotionProbe(page);

    // Welcome → first meal through a real tap, on through the result, account and Make it yours to the
    // setup, then a setup step forward and back: the journey host and the setup's own step both play.
    const setup = await walkToSetupFrom(page, () => waitForEntranceToFinish(page));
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
    expect(probe.animations).toContain("onb-host-out");
    expect(probe.animations).toContain("onb-host-in");
    expect(probe.layerAnimations).toContain("onb-host-out on ::view-transition-old(onb-step)");
    expect(probe.layerAnimations).toContain("onb-host-in on ::view-transition-new(onb-step)");

    // A frame where BOTH are mid-flight at once: the old picture partly faded,
    // blurred and shrunk, the new step partly in, still blurred and larger.
    const overlapping = probe.samples.filter((sample) =>
      sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 &&
      sample.newOpacity > 0.05 && sample.newOpacity < 0.95 &&
      sample.oldBlur > 0.3 && sample.newBlur > 0.3 &&
      sample.oldScale < 0.999 && sample.newScale > 1.0005,
    );
    expect(overlapping.length).toBeGreaterThanOrEqual(3);
    // Never a gap where the page is blank between the two: at every frame the
    // two layers together cover the step (1 - (1 - old)(1 - new) stays high).
    const covered = probe.samples.filter((sample) => 1 - (1 - sample.oldOpacity) * (1 - sample.newOpacity) < 0.6);
    expect(covered).toEqual([]);
    // The old picture is still there after the new step has started to appear.
    const firstNew = probe.samples.find((sample) => sample.newOpacity > 0.05)!;
    expect(firstNew.oldOpacity).toBeGreaterThan(0.2);

    // Forward travels one way, back reverses it (offset of the old picture).
    const forward = probe.samples.filter((sample) => sample.dir === "forward" && sample.oldOpacity < 0.9);
    const back = probe.samples.filter((sample) => sample.dir === "back" && sample.oldOpacity < 0.9);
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

  test("hero and headline are separate layers a beat apart, entering inside the new step", async ({ page }) => {
    await openFreshOnboarding(page);
    const setup = await walkToSetup(page);
    const layers = await page.evaluate(() => {
      const read = (selector: string) => {
        const style = getComputedStyle(document.querySelector(selector)!);
        return { name: style.animationName, delay: parseFloat(style.animationDelay) };
      };
      return { hero: read(".fm-step-mascot"), headline: read(".ns-title") };
    });
    expect(layers.hero.name).toContain("onb-layer-in");
    expect(layers.hero.name).toContain("onb-hero-breathe");
    expect(layers.headline.name).toBe("onb-layer-in");
    expect(layers.hero.delay).toBeLessThan(layers.headline.delay);
    await expect(setup).toHaveAttribute("data-step", "profile");
  });

  test("the next step is live at once and answers taps while the old one is still fading", async ({ page }) => {
    await openFreshOnboarding(page);
    await startMotionProbe(page);

    // Time from the tap to the next step being in the DOM, and whether the
    // browser's transition was still playing at that moment (it must be: the
    // state never waits for the animation). The tap is a real pointer click.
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
        if (!document.querySelector('[data-testid="fm-choose-meal"]')) return;
        observer.disconnect();
        landed.ms = performance.now() - landed.start;
        landed.playing = document.documentElement.hasAttribute("data-onb-vt");
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByTestId("fm-get-started").click();

    // The very next tap, while the picture layer is still playing: wait for the
    // step in the page itself (no polling gap), then press its "Skip meal for now" with the mouse
    // at once (it opens the account step). The motion yields and the tap goes through.
    const tileCentre = await page.evaluate(() => new Promise<{ x: number; y: number }>((resolve) => {
      const find = () => {
        const tile = document.querySelector<HTMLElement>('[data-testid="fm-not-eaten-yet"]');
        if (!tile) return false;
        const box = tile.getBoundingClientRect();
        resolve({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        return true;
      };
      if (find()) return;
      new MutationObserver((_records, observer) => { if (find()) observer.disconnect(); }).observe(document.body, { childList: true, subtree: true });
    }));
    // Read it again right before the press: the step is still settling into place.
    const backCentre = await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('[data-testid="fm-not-eaten-yet"]')!.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    await page.mouse.click(backCentre.x, backCentre.y);
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="account"]')).toBeVisible({ timeout: 1_500 });
    const landed = await page.evaluate(() => (window as unknown as { __landed: { ms: number; playing: boolean; downs: boolean[] } }).__landed);
    expect(landed.ms).toBeGreaterThan(0);
    expect(landed.ms).toBeLessThan(150);
    // The tap really did arrive while the browser was still animating, and
    // it was not lost (the account step is on screen).
    expect(landed.downs).toEqual([false, true]);

    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator('.fm-overlay[data-transitioning="true"]')).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    const probe = await readMotionProbe(page);
    expect(probe.locked).toBe(false);
    expect(probe.legacyHooks).toBe(false);
    expect(probe.maxStepHosts).toBeLessThanOrEqual(1);
    // The first move was committed while the browser was still animating it:
    // the state did not wait for the motion.
    expect(landed.playing).toBe(true);
  });

  // Removed (onboarding v2, owner-approved 2026-12-08): "the journey moment keeps its own exit, then hands off to the
  // setup with the same overlap". There is no name → journey → setup route in the first run any more; the journey
  // moment only greets a returning person who signs in from the welcome, and it ends on Today, not on the setup.

  test("a screen whose code is slow to arrive keeps the current step on screen, then arrives with no stuck state", async ({ page }) => {
    // Hold the setup's code back (until the test lets it go) so the move to
    // it has to wait.
    let releaseSetupCode: () => void = () => {};
    const setupCodeGate = new Promise<void>((resolve) => { releaseSetupCode = resolve; });
    await page.route(/NutritionSetup\.tsx/, async (route) => {
      await setupCodeGate;
      await route.continue();
    });
    await openFreshOnboarding(page);
    await startMotionProbe(page);
    // Onboarding v2: the move on from the account step brings in the setup's code
    // (Make it yours leads to it), so that is the move that has to wait.
    await page.getByTestId("fm-get-started").click();
    await page.getByTestId("fm-meal-chip").click();
    await page.getByTestId("fm-meal-snacks").click();
    await page.getByTestId("fm-quick-usda-171688").click();
    await expect(page.getByTestId("fm-result")).toBeVisible();
    await page.getByTestId("fm-create-account").click();
    await page.getByTestId("signin-skip-account").click();
    await page.getByTestId("signin-skip-continue").click();

    // While the code is on its way the account step is still there (no blank
    // frame, no loading placeholder in its place) and still answers input, and
    // the page is not left in the browser's transition.
    await page.waitForTimeout(500);
    await expect(page.getByTestId("signin-skip-continue")).toBeVisible();
    await expect(page.locator(".mike-route-status")).toHaveCount(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.getByTestId("signin-skip-continue")).toBeEnabled();
    await page.waitForTimeout(800);
    await expect(page.getByTestId("signin-skip-continue")).toBeVisible();

    releaseSetupCode();
    await expect(page.getByTestId("fm-make-it-yours")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("fm-make-it-yours-start").click();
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
      window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
      Object.defineProperty(document, "startViewTransition", { value: undefined, configurable: true });
    });
    await page.goto("/");
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    await startMotionProbe(page);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 2_000 });
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "onb-host-fade");
    // Onboarding v2: the first meal is the step after the welcome; Back returns to it at once.
    await mealBack(page).click({ timeout: 2_000 });
    await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 2_000 });
    const probe = await readMotionProbe(page);
    expect(probe.samples).toHaveLength(0);
    expect(probe.layerAnimations).toEqual([]);
    expect(probe.liveBlur).toBe(false);
    expect(probe.locked).toBe(false);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });

  test("rapid activation lands on exactly one next step and a quick Back returns one step", async ({ page }) => {
    await openFreshOnboarding(page);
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
  newLeft: number;
  newTop: number;
  newW: number;
  newH: number;
  newOpacity: number;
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
  /** The size of the live step host when each transition's layer first showed. */
  hostAtStart: Array<{ x: number; y: number; w: number; h: number }>;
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
      hostAtStart: [],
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
        const name = (animation as CSSAnimation).animationName;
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
          const after = getComputedStyle(root, "::view-transition-new(onb-step)");
          const matrix = /^matrix\(([^)]+)\)$/.exec(group.transform);
          const values = matrix ? matrix[1].split(",").map(Number) : [];
          if (probe.hostAtStart.length < probe.runs) {
            const host = document.querySelector<HTMLElement>(".fm-step-host, .ns-step-content");
            const box = host?.getBoundingClientRect();
            if (box) probe.hostAtStart.push({ x: box.x, y: box.y, w: box.width, h: box.height });
          }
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
            newLeft: px(after.left),
            newTop: px(after.top),
            newW: px(after.width),
            newH: px(after.height),
            newOpacity: Number(after.opacity),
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

/** Frames where the old picture and the new step are both part-way in or out. */
function overlappingFrames(samples: PictureSample[]): PictureSample[] {
  return samples.filter((sample) =>
    sample.oldOpacity > 0.05 && sample.oldOpacity < 0.95 && sample.newOpacity > 0.05 && sample.newOpacity < 0.95,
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
  await page.addInitScript(() => {
    window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
  });
  await page.goto("/");
  await expect(page.getByTestId("fm-welcome")).toBeVisible();
  // Still the light shell: no hydrated walkthrough yet.
  await expect(page.locator('[data-testid="fm-overlay"][data-screen]')).toHaveCount(0);
  return { release };
}

test.describe("full motion: first-run handoff and picture geometry", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  test("welcome → first meal: the browser's group animates no width, height or position, and neither picture is stretched or shifted", async ({ page }) => {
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
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 30_000 });
    await waitForEntranceToFinish(page);
    const name = await page.locator(".fm-step-host").evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    });
    // The two boxes really do differ: that is what used to stretch the pictures.
    expect(name).not.toEqual(welcome);

    const probe = await readPictureProbe(page);
    expect(probe.groupKeyframeProps).toEqual([]);
    const frames = probe.samples.filter((sample) => sample.run === 1 && Number.isFinite(sample.newW));
    expect(frames.length).toBeGreaterThan(5);
    for (const frame of frames) {
      // The group is the new step's box for the whole motion.
      expect(frame.groupW).toBeCloseTo(name.w, 0);
      expect(frame.groupH).toBeCloseTo(name.h, 0);
      expect(frame.groupX).toBeCloseTo(name.x, 0);
      expect(frame.groupY).toBeCloseTo(name.y, 0);
      // The new picture is exactly the new step: same size, same place.
      expect(frame.newW).toBeCloseTo(name.w, 0);
      expect(frame.newH).toBeCloseTo(name.h, 0);
      expect(frame.groupX + frame.newLeft).toBeCloseTo(name.x, 0);
      expect(frame.groupY + frame.newTop).toBeCloseTo(name.y, 0);
      // The old picture is exactly the welcome: its own size, at its own place.
      expect(frame.oldW).toBeCloseTo(welcome.w, 0);
      expect(frame.oldH).toBeCloseTo(welcome.h, 0);
      expect(frame.groupX + frame.oldLeft).toBeCloseTo(welcome.x, 0);
      expect(frame.groupY + frame.oldTop).toBeCloseTo(welcome.y, 0);
    }
    // Still an overlapping motion, with the same timings and the same layers.
    expect(overlappingFrames(frames).length).toBeGreaterThanOrEqual(3);
    expect(probe.animations).toContain("onb-host-out");
    expect(probe.animations).toContain("onb-host-in");
    expect(probe.animations).toContain("onb-layer-in");
    // The step that has just been through the transition does not dip to 35%
    // opacity again when the transition's flag lifts.
    expect(probe.animations).not.toContain("onb-host-fade");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("style", /onb-old/);
  });

  test("every step change keeps the group still and the pictures at their own size, forward and back", async ({ page }) => {
    await openFreshOnboarding(page);
    const supported = await page.evaluate(() => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === "function");
    test.skip(!supported, "This engine has no View Transition API; it gets the plain fade.");
    await startPictureProbe(page);
    // Onboarding v2: welcome → first meal → result → account → Make it yours → setup, then a setup step forward and back.
    const setup = await walkToSetupFrom(page, () => waitForEntranceToFinish(page));
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-about-continue").click();
    await expect(setup).toHaveAttribute("data-step", "height");
    await waitForEntranceToFinish(page);
    await setup.getByTestId("ns-back").click();
    await expect(setup).toHaveAttribute("data-step", "profile");
    await waitForEntranceToFinish(page);

    const probe = await readPictureProbe(page);
    expect(probe.runs).toBeGreaterThanOrEqual(4);
    expect(probe.groupKeyframeProps).toEqual([]);
    for (let run = 1; run <= probe.runs; run += 1) {
      const frames = probe.samples.filter((sample) => sample.run === run && Number.isFinite(sample.newW));
      expect(frames.length, `run ${run} frames`).toBeGreaterThan(3);
      const first = frames[0];
      for (const frame of frames) {
        // Nothing about the group or either picture's box changes in a motion.
        expect(frame.groupW).toBeCloseTo(first.groupW, 1);
        expect(frame.groupH).toBeCloseTo(first.groupH, 1);
        expect(frame.groupX).toBeCloseTo(first.groupX, 1);
        expect(frame.groupY, `run ${run} groupY`).toBeCloseTo(first.groupY, 1);
        expect(frame.oldW).toBeCloseTo(first.oldW, 1);
        expect(frame.oldH).toBeCloseTo(first.oldH, 1);
        expect(frame.oldLeft).toBeCloseTo(first.oldLeft, 1);
        expect(frame.oldTop).toBeCloseTo(first.oldTop, 1);
        // The new picture is the group (never scaled to it).
        expect(frame.newW).toBeCloseTo(frame.groupW, 0);
        expect(frame.newH).toBeCloseTo(frame.groupH, 0);
        expect(frame.newLeft).toBeCloseTo(0, 1);
        expect(frame.newTop).toBeCloseTo(0, 1);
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
    await expect(page.getByTestId("fm-choose-meal")).toHaveCount(0);
    await expect(page.locator(".mike-route-status")).toHaveCount(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    let probe = await readPictureProbe(page);
    expect(probe.runs).toBe(0);
    expect(probe.blankFrames).toBe(0);

    release();
    // Exactly one first-meal screen, on the one live walkthrough.
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("fm-choose-meal")).toHaveCount(1);
    await waitForEntranceToFinish(page);
    await expect(page.locator('[data-testid="fm-overlay"]')).toHaveCount(1);
    await expect(page.locator(".fm-step-host")).toHaveCount(1);
    await expect(page.locator('[data-testid="fm-overlay"]')).toHaveAttribute("data-step", "choose-meal");

    probe = await readPictureProbe(page);
    expect(probe.runs).toBe(1);
    // The old welcome is the picture that leaves, at its own size, while the
    // new step sharpens in over it (the same overlap as every other step).
    const frames = probe.samples.filter((sample) => Number.isFinite(sample.newW));
    expect(overlappingFrames(frames).length).toBeGreaterThanOrEqual(3);
    expect(frames[0].oldW).toBeCloseTo(390, 0);
    expect(frames[0].oldH).toBeCloseTo(844, 0);
    expect(probe.groupKeyframeProps).toEqual([]);
    expect(probe.animations).toContain("onb-host-out");
    expect(probe.animations).toContain("onb-host-in");
    expect(probe.animations).not.toContain("onb-host-fade");
    // At no point was there a blank frame or the loading placeholder.
    expect(probe.blankFrames).toBe(0);
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
    // The step is live: it answers input now (the meal chip opens its picker).
    await page.getByTestId("fm-meal-chip").click();
    await expect(page.getByTestId("fm-meal-snacks")).toBeVisible();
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
    expect(overlappingFrames(probe.samples.filter((sample) => Number.isFinite(sample.newW))).length).toBeGreaterThanOrEqual(3);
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
    await expect(page.getByTestId("fm-choose-meal")).toHaveCount(0);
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
    expect(probe.animations).not.toContain("onb-host-in");
    expect(probe.animations).not.toContain("onb-host-out");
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
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("fm-choose-meal")).toHaveCount(1);
    const probe = await readPictureProbe(page);
    expect(probe.runs).toBe(0);
    expect(probe.vtFrames).toBe(0);
    expect(probe.blankFrames).toBe(0);
    for (const name of ["onb-host-in", "onb-host-out", "onb-layer-in", "onb-hero-breathe", "onb-layer-hover"]) {
      expect(probe.animations).not.toContain(name);
    }
    await expect(page.locator(".fm-step-host")).toHaveCSS("animation-name", "onb-host-fade");
    await expect(page.locator("html[data-onb-vt]")).toHaveCount(0);
  });
});

/* ---------- first-run Welcome: the nutrient ring reveal ---------- */

const RING = '[data-testid="wnr-ring"]';

/** The Welcome ring's size from the spec alone (welcome-nutrient-ring.css header),
 *  worked out from the viewport, never read back from the page:
 *  d = max(216, min(0.68 x width, 0.36 x height, 300)) pt; the hero box that
 *  `[data-testid="wnr-ring"]` measures is 1.185 d; the symbols are
 *  clamp(11, 11 + (d - 216) x 2 / 84, 13) pt. */
function specRingDiameter(width: number, height: number): number {
  return Math.max(216, Math.min(0.68 * width, 0.36 * height, 300));
}
const specHeroSize = (width: number, height: number) => 1.185 * specRingDiameter(width, height);
function specSymbolSize(width: number, height: number): number {
  const d = specRingDiameter(width, height);
  return Math.min(13, Math.max(11, 11 + ((d - 216) * 2) / 84));
}

/** Which of the ring's animations are running right now, by name. */
async function runningRingAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations()
      .filter((animation) => animation.playState === "running" && (animation as CSSAnimation).animationName?.startsWith("wnr-"))
      .map((animation) => (animation as CSSAnimation).animationName),
  );
}

/** Every rAF for `ms`: where the named elements are, and whether the browser's
 *  step transition is on screen. */
async function recordPositions(page: Page, selectors: Record<string, string>, action: () => Promise<unknown>, ms: number) {
  await page.evaluate(([sel, duration]) => {
    const frames: Array<Record<string, unknown>> = [];
    (window as unknown as { __frames: typeof frames }).__frames = frames;
    const start = performance.now();
    const tick = () => {
      const frame: Record<string, unknown> = { t: performance.now() - start, vt: document.documentElement.hasAttribute("data-onb-vt") };
      for (const [key, selector] of Object.entries(sel)) {
        const element = document.querySelector(selector);
        if (element) {
          const rect = element.getBoundingClientRect();
          frame[key] = [rect.x, rect.y, rect.width, rect.height];
        }
      }
      frames.push(frame);
      if ((frame.t as number) < (duration as number)) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [selectors, ms] as const);
  await action();
  await page.waitForTimeout(ms + 100);
  return page.evaluate(() => (window as unknown as { __frames: Array<Record<string, unknown>> }).__frames);
}

function settledSpread(frames: Array<Record<string, unknown>>, key: string): number {
  const rects = frames.slice(-5).map((frame) => frame[key] as number[] | undefined).filter((rect): rect is number[] => !!rect);
  expect(rects.length, `${key} is on screen in the last 5 frames`).toBe(5);
  return Math.max(...[0, 1].map((axis) => Math.max(...rects.map((r) => r[axis])) - Math.min(...rects.map((r) => r[axis]))));
}

/** The y of `key` in every frame after the browser's step overlap has ended. */
function afterOverlap(frames: Array<Record<string, unknown>>, key: string): number[] {
  const lastOverlap = frames.map((frame) => frame.vt === true).lastIndexOf(true);
  return frames.slice(lastOverlap + 1).map((frame) => (frame[key] as number[] | undefined)?.[1]).filter((y): y is number => y !== undefined);
}

test.describe("welcome nutrient ring: full motion", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  test("the reveal plays once, lights all 28 in order and ends on 28 / vitamins & minerals", async ({ page }) => {
    await openFreshOnboarding(page);
    const ring = page.locator(RING);
    await expect(ring).toHaveAttribute("data-reveal", "playing");
    await expect(page.locator(".lf-headline")).toHaveText("Log one meal. See what it does for you."); // onboarding v2 Welcome headline (owner-approved 2026-12-08)
    // One hero width, from the spec for this 390 x 844 viewport (not a fixed number).
    expect((await ring.boundingBox())!.width).toBeCloseTo(specHeroSize(390, 844), 0);

    // Only transform, opacity and filter ever animate.
    const properties = await page.evaluate(() => {
      const names = new Set<string>();
      for (const animation of document.getAnimations()) {
        if (!(animation as CSSAnimation).animationName?.startsWith("wnr-")) continue;
        for (const frame of (animation.effect as KeyframeEffect).getKeyframes()) {
          for (const key of Object.keys(frame)) names.add(key);
        }
      }
      return [...names].filter((name) => !["offset", "easing", "composite", "computedOffset"].includes(name)).sort();
    });
    expect(properties.every((name) => ["opacity", "transform", "filter"].includes(name))).toBe(true);

    // Mid-sweep: some segments are lit, later ones are not, and they light in order.
    await page.waitForTimeout(1300);
    const lit = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".wnr-sym-lit"), (element) => Number(getComputedStyle(element).opacity) > 0.5),
    );
    const firstUnlit = lit.indexOf(false);
    expect(firstUnlit).toBeGreaterThan(3);
    expect(firstUnlit).toBeLessThan(24);
    expect(lit.slice(firstUnlit).filter(Boolean).length).toBeLessThanOrEqual(1);

    await expect(ring).toHaveAttribute("data-reveal", "static", { timeout: 4_000 });
    const final = await page.evaluate(() => ({
      symbols: Array.from(document.querySelectorAll(".wnr-sym-lit"), (element) => element.textContent),
      opacities: Array.from(document.querySelectorAll(".wnr-sym-lit"), (element) => Number(getComputedStyle(element).opacity)),
      count: getComputedStyle(document.querySelector(".wnr-num[data-last='true']")!).opacity,
      caption: getComputedStyle(document.querySelector(".wnr-caption")!).opacity,
      headline: getComputedStyle(document.querySelector(".lf-headline")!).opacity,
      lit: Array.from(document.querySelectorAll(".wnr-seg"), (element) => getComputedStyle(element).opacity),
    }));
    expect(final.symbols).toHaveLength(28);
    expect(final.opacities.every((value) => value === 1)).toBe(true);
    expect(final.lit.every((value) => value === "1")).toBe(true);
    expect(final.count).toBe("1");
    expect(final.caption).toBe("1");
    expect(final.headline).toBe("1");
    // The idle highlight is the only thing still moving, and it never touches layout.
    await page.waitForTimeout(300);
    expect((await runningRingAnimations(page)).filter((name) => name !== "wnr-turn" && name !== "wnr-idle-fade")).toEqual([]);

    // It does not replay unattended.
    await page.waitForTimeout(2_000);
    await expect(ring).toHaveAttribute("data-reveal", "static");
  });

  test("tapping the ring replays the reveal", async ({ page }) => {
    await openFreshOnboarding(page);
    const ring = page.locator(RING);
    await expect(ring).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
    await expect(ring).toHaveRole("button");
    await ring.click();
    await expect(ring).toHaveAttribute("data-reveal", "playing");
    expect(await runningRingAnimations(page)).toContain("wnr-seg-in");
    await expect(ring).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
  });

  test("Get started and Sign in respond during the reveal, by pointer and by keyboard", async ({ page }) => {
    await openFreshOnboarding(page);
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "playing");
    // Live and in the page from the first frame, never held for three seconds.
    for (const id of ["fm-get-started", "fm-welcome-signin"]) {
      const button = page.getByTestId(id);
      await expect(button).toBeEnabled();
      expect(Number(await button.evaluate((element) => getComputedStyle(element.closest(".lf-actions")!).visibility === "visible" ? 1 : 0))).toBe(1);
    }
    // Keyboard, mid-reveal: Tab to Get started, Enter.
    await page.getByTestId("fm-welcome").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press("Tab");
      if (await page.getByTestId("fm-get-started").evaluate((element) => element === document.activeElement)) break;
    }
    await expect(page.getByTestId("fm-get-started")).toBeFocused();
    expect(await page.locator(RING).getAttribute("data-reveal")).toBe("playing");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 15_000 });
  });

  test("Sign in works during the reveal and Get started works after it", async ({ page }) => {
    await openFreshOnboarding(page);
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "playing");
    await page.getByTestId("fm-welcome-signin").click();
    await expect(page.getByTestId("fm-welcome")).toHaveCount(0, { timeout: 15_000 });
    await page.getByRole("button", { name: /back/i }).first().click();
    await expect(page.getByTestId("fm-welcome")).toBeVisible();

    await page.goto("/");
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 15_000 });
  });

  test("the fast shell's hydration joins the reveal and neither restarts nor doubles it", async ({ page }) => {
    const { release } = await openHeldShell(page);
    await page.evaluate(() => {
      const seen: Array<{ at: number; reveal: string | null; elapsed: string }> = [];
      (window as unknown as { __rings: typeof seen }).__rings = seen;
      const note = (element: Element) => seen.push({
        at: performance.now(),
        reveal: element.getAttribute("data-reveal"),
        elapsed: (element as HTMLElement).style.getPropertyValue("--wnr-elapsed"),
      });
      const existing = document.querySelector('[data-testid="wnr-ring"]');
      if (existing) note(existing);
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue;
            const ring = node.matches('[data-testid="wnr-ring"]') ? node : node.querySelector('[data-testid="wnr-ring"]');
            if (ring) note(ring);
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.waitForTimeout(1_500);
    release();
    await expect(page.locator('[data-testid="fm-overlay"][data-screen="none"]')).toBeAttached({ timeout: 60_000 });
    const rings = await page.evaluate(() => (window as unknown as { __rings: Array<{ at: number; reveal: string | null; elapsed: string }> }).__rings);
    expect(rings.length).toBeLessThanOrEqual(2);
    expect(rings.length).toBe(2);
    const [shell, app] = rings;
    expect(shell.reveal).toBe("playing");
    const sinceShell = app.at - shell.at;
    if (app.reveal === "playing") {
      // Joined where the shell had got to, not from the top.
      expect(parseFloat(app.elapsed)).toBeGreaterThan(sinceShell - 400);
    } else {
      expect(app.reveal).toBe("static");
      expect(sinceShell).toBeGreaterThan(3_000);
    }
    // Segments lit before the hand-over are still lit after it.
    const litNow = await page.evaluate(() => Array.from(document.querySelectorAll(".wnr-sym-lit"), (e) => Number(getComputedStyle(e).opacity) > 0.9).filter(Boolean).length);
    expect(litNow).toBeGreaterThanOrEqual(app.reveal === "playing" ? 8 : 28);
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
    expect(await page.evaluate(() => document.querySelectorAll('[data-testid="wnr-ring"]').length)).toBe(1);
  });

  test("Back from the first meal shows the finished ring at once and never replays; a tap still can", async ({ page }) => {
    await openFreshOnboarding(page);
    await page.waitForTimeout(500);
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 15_000 });
    // Back well inside the first three seconds.
    await page.evaluate(() => {
      const probe: Array<{ reveal: string | null; names: string[] }> = [];
      (window as unknown as { __back: typeof probe }).__back = probe;
      const tick = () => {
        const ring = document.querySelector('[data-testid="wnr-ring"]');
        if (ring) probe.push({ reveal: ring.getAttribute("data-reveal"), names: document.getAnimations().map((a) => (a as CSSAnimation).animationName ?? "").filter((n) => n.startsWith("wnr-") && n !== "wnr-turn" && n !== "wnr-idle-fade") });
        if (probe.length < 40) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await mealBack(page).click();
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    await page.waitForTimeout(900);
    const frames = await page.evaluate(() => (window as unknown as { __back: Array<{ reveal: string | null; names: string[] }> }).__back);
    expect(frames.length).toBeGreaterThan(5);
    expect(frames.every((frame) => frame.reveal === "static")).toBe(true);
    expect(frames.flatMap((frame) => frame.names)).toEqual([]);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".wnr-num[data-last='true']")!).opacity)).toBe("1");
    const ring = page.locator(RING);
    await ring.click();
    await expect(ring).toHaveAttribute("data-reveal", "playing");
  });

  test("a tap queued on the fast shell: Back from the first meal shows the finished ring, not a rejoined reveal", async ({ page }) => {
    const { release } = await openHeldShell(page);
    await page.waitForTimeout(600);
    await page.getByTestId("fm-get-started").click();
    release();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 60_000 });
    // Back inside the first three seconds of the reveal's clock.
    await mealBack(page).click();
    await expect(page.getByTestId("fm-welcome")).toBeVisible();
    const state = await page.evaluate(() => ({
      reveal: document.querySelector('[data-testid="wnr-ring"]')?.getAttribute("data-reveal"),
      names: document.getAnimations().map((a) => (a as CSSAnimation).animationName ?? "").filter((n) => n.startsWith("wnr-") && n !== "wnr-turn" && n !== "wnr-idle-fade"),
    }));
    expect(state.reveal).toBe("static");
    expect(state.names).toEqual([]);
  });

  for (const [width, height] of [[375, 844], [390, 844], [430, 844], [440, 956]] as const) {
    test(`no symbol touches another or the ring at ${width} pt`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openFreshOnboarding(page);
      await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
      await page.waitForTimeout(600);
      const layout = await page.evaluate(() => {
        const ring = document.querySelector(".wnr-svg")!.getBoundingClientRect();
        const cx = ring.x + ring.width / 2;
        const cy = ring.y + ring.height / 2;
        const outer = ring.width * (82.5 / 174);
        const rects = Array.from(document.querySelectorAll(".wnr-sym-pop"), (element) => {
          const r = element.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height, text: element.textContent ?? "" };
        });
        const nearest = rects.map((r) => {
          const dx = Math.max(r.x - cx, 0, cx - (r.x + r.w));
          const dy = Math.max(r.y - cy, 0, cy - (r.y + r.h));
          return Math.hypot(dx, dy) - outer;
        });
        return { diameter: ring.width, rects, minGapToRing: Math.min(...nearest), fontSize: getComputedStyle(document.querySelector(".wnr-sym-pop")!).fontSize, weight: getComputedStyle(document.querySelector(".wnr-sym-pop")!).fontWeight };
      });
      expect(layout.rects).toHaveLength(28);
      // Symbol size and ring diameter come from the spec for this viewport.
      expect(parseFloat(layout.fontSize)).toBeCloseTo(specSymbolSize(width, height), 1);
      expect(Number(layout.weight)).toBeGreaterThanOrEqual(600);
      expect(layout.diameter).toBeCloseTo(specRingDiameter(width, height), 0);
      expect(layout.minGapToRing).toBeGreaterThan(2);
      for (const r of layout.rects) {
        expect(r.x).toBeGreaterThanOrEqual(8);
        expect(r.x + r.w).toBeLessThanOrEqual(width - 8);
      }
      for (let i = 0; i < 28; i += 1) {
        for (let j = i + 1; j < 28; j += 1) {
          const a = layout.rects[i];
          const b = layout.rects[j];
          const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          expect(overlapX > 1 && overlapY > 1, `${a.text} (${i}) overlaps ${b.text} (${j})`).toBe(false);
        }
      }
    });
  }

  test("Welcome → first meal and first meal → Welcome settle with stable positions (keyboard state included)", async ({ page }) => {
    await openFreshOnboarding(page);
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
    const selectors = { ring: RING, headline: ".lf-headline", cta: '[data-testid="fm-get-started"]', title: ".fm-title", input: '[data-testid="fm-log-a-meal-confirm"]' };
    // (onboarding v2, owner-approved 2026-12-08: the name step and its text input are gone; the first meal's
    // title and its "Search" entry stand in for them. The first meal raises no keyboard on arrival, so the forward leg
    // no longer simulates the keyboard state; the Back leg below still holds it up while the welcome returns.)
    const forward = await recordPositions(page, selectors, async () => {
      await page.getByTestId("fm-get-started").click();
      await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(800);
    }, 1_800);
    expect(settledSpread(forward, "title")).toBeLessThanOrEqual(1);
    expect(settledSpread(forward, "input")).toBeLessThanOrEqual(1);
    // Once the browser's overlap has ended, nothing on the first meal moves: the
    // title does not climb when the keyboard's state arrives.
    for (const key of ["title", "input"]) {
      const after = afterOverlap(forward, key);
      expect(after.length).toBeGreaterThan(5);
      expect(Math.max(...after) - Math.min(...after), `${key} after the overlap`).toBeLessThanOrEqual(1);
    }

    // Back while the keyboard is still up: its state (the class, a short
    // visible height) lingers for a beat after the step has changed, as a
    // phone's keyboard-hide notification does, then clears.
    const back = await recordPositions(page, selectors, async () => {
      await page.evaluate(() => {
        const root = document.documentElement;
        const hold = () => {
          root.classList.add("kb-open");
          root.style.setProperty("--vv-visible", "508px");
        };
        hold();
        const timer = window.setInterval(hold, 4);
        window.setTimeout(() => {
          window.clearInterval(timer);
          root.classList.remove("kb-open");
          root.style.removeProperty("--vv-visible");
        }, 800);
      });
      await mealBack(page).click();
      await page.waitForTimeout(900);
    }, 1_800);
    for (const key of ["ring", "headline", "cta"]) {
      const after = afterOverlap(back, key);
      expect(after.length).toBeGreaterThan(5);
      expect(Math.max(...after) - Math.min(...after), `${key} after the overlap`).toBeLessThanOrEqual(1);
    }
  });
});

/** What the Welcome's own entrance (the page around the ring) is doing right now. */
async function readEntrance(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".lf-welcome")!;
    const read = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      const style = getComputedStyle(element);
      const animation = element.getAnimations().find((item) => (item as CSSAnimation).animationName === "wnr-blur-in");
      return {
        name: style.animationName,
        duration: ms(style.animationDuration),
        delay: ms(style.animationDelay),
        fill: style.animationFillMode,
        running: animation !== undefined,
        opacity: Number(style.opacity),
        pointerEvents: style.pointerEvents,
        visibility: style.visibility,
      };
    };
    return {
      arrival: root.getAttribute("data-arrival"),
      headlineAt: ms(root.style.getPropertyValue("--wnr-headline-at") || "0ms"),
      actionsAt: ms(root.style.getPropertyValue("--wnr-actions-at") || "0ms"),
      pulseAt: ms(document.querySelector<HTMLElement>(".wnr")!.style.getPropertyValue("--wnr-pulse-at") || "0ms"),
      elapsed: ms(root.style.getPropertyValue("--wnr-arrival-elapsed") || "0ms"),
      headline: read(".lf-headline"),
      actions: read(".lf-actions"),
    };
    function ms(value: string) {
      return Number.parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
    }
  });
}

test.describe("welcome nutrient ring: the headline and actions entrance", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  test("the entrance runs: headline blurs in after the ring, the actions earlier, both live from the first frame", async ({ page }) => {
    // Watch the real first load: every frame while the Welcome says its entrance is playing.
    await page.addInitScript(() => {
      const seen: Array<Record<string, unknown>> = [];
      (window as unknown as { __entrance: typeof seen }).__entrance = seen;
      const tick = () => {
        const root = document.querySelector(".lf-welcome");
        const headline = document.querySelector<HTMLElement>(".lf-headline");
        const actions = document.querySelector<HTMLElement>(".lf-actions");
        const cta = document.querySelector<HTMLButtonElement>('[data-testid="fm-get-started"]');
        if (root?.getAttribute("data-arrival") === "playing" && headline && actions && cta) {
          seen.push({
            headline: getComputedStyle(headline).animationName,
            actions: getComputedStyle(actions).animationName,
            ctaLive: !cta.disabled && getComputedStyle(cta).pointerEvents !== "none" && getComputedStyle(cta.closest(".lf-actions")!).visibility === "visible",
          });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await openFreshOnboarding(page);
    await expect(page.locator(".lf-welcome")).toHaveAttribute("data-arrival", "done", { timeout: 8_000 });
    const seen = await page.evaluate(() => (window as unknown as { __entrance: Array<Record<string, unknown>> }).__entrance);
    expect(seen.length, "frames observed while the entrance was playing").toBeGreaterThan(0);
    expect(seen.every((frame) => frame.headline === "wnr-blur-in" && frame.actions === "wnr-blur-in")).toBe(true);
    expect(seen.every((frame) => frame.ctaLive === true)).toBe(true);
    // Finished: sharp, in place, no entrance left running.
    await expect(page.locator(".lf-headline")).toHaveCSS("opacity", "1");
    await expect(page.locator(".lf-actions")).toHaveCSS("opacity", "1");
    await expect(page.locator(".lf-headline")).toHaveCSS("filter", "none");
  });

  test("the entrance's computed names, durations and delays follow the ledger", async ({ page }) => {
    await openFreshOnboarding(page);
    await expect(page.locator(".lf-welcome")).toHaveAttribute("data-arrival", "done", { timeout: 8_000 });
    // Put the Welcome back at the start of its arrival (the attribute and the
    // elapsed clock are all the stylesheet reads) and read what it computes.
    await page.locator(".lf-welcome").evaluate((element) => {
      element.setAttribute("data-arrival", "playing");
      (element as HTMLElement).style.setProperty("--wnr-arrival-elapsed", "0ms");
    });
    const state = await readEntrance(page);
    expect(state.headline.name).toBe("wnr-blur-in");
    expect(state.actions.name).toBe("wnr-blur-in");
    expect(state.headline.duration).toBe(480);
    expect(state.actions.duration).toBe(420);
    expect(state.headline.delay).toBe(state.headlineAt);
    expect(state.actions.delay).toBe(state.actionsAt);
    expect(state.headline.fill).toBe("backwards");
    expect(state.headline.running && state.actions.running).toBe(true);
    // The headline waits for the ring (its sweep and pulse); the actions never wait that long.
    expect(state.headlineAt).toBeGreaterThanOrEqual(state.pulseAt);
    expect(state.actionsAt).toBeLessThan(500);
    expect(state.actionsAt).toBeLessThan(state.headlineAt);
    // Both stay interactive while they enter.
    for (const part of [state.headline, state.actions]) {
      expect(part.pointerEvents).not.toBe("none");
      expect(part.visibility).toBe("visible");
    }
    // The headline is still waiting (hidden), the actions are on their way in.
    expect(state.headline.opacity).toBe(0);
  });

  test("a mount that joins the entrance late picks it up where it was", async ({ page }) => {
    await openFreshOnboarding(page);
    await expect(page.locator(".lf-welcome")).toHaveAttribute("data-arrival", "done", { timeout: 8_000 });
    await page.locator(".lf-welcome").evaluate((element) => {
      element.setAttribute("data-arrival", "playing");
      (element as HTMLElement).style.setProperty("--wnr-arrival-elapsed", "2000ms");
    });
    const state = await readEntrance(page);
    expect(state.headline.delay).toBe(state.headlineAt - 2000);
    expect(state.actions.delay).toBe(state.actionsAt - 2000);
    // The actions are already in by then.
    expect(state.actions.opacity).toBe(1);
  });
});

test.describe("welcome nutrient ring: native launch veil", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  /** The iOS shell's first-paint bridge, standing in for the native veil. */
  async function withNativeVeil(page: Page): Promise<void> {
    await page.addInitScript(() => {
      const posted: unknown[] = [];
      (window as unknown as { __posted: unknown[] }).__posted = posted;
      (window as unknown as { webkit: unknown }).webkit = {
        messageHandlers: { mikeFirstPaint: { postMessage: (value: unknown) => { posted.push(value); } } },
      };
    });
  }

  async function ringState(page: Page) {
    return page.evaluate(() => {
      const animations = document.getAnimations().filter((animation) => (animation as CSSAnimation).animationName?.startsWith("wnr-"));
      return {
        held: document.querySelector(".lf-welcome")?.getAttribute("data-held") ?? null,
        reveal: document.querySelector('[data-testid="wnr-ring"]')?.getAttribute("data-reveal") ?? null,
        running: animations.filter((animation) => animation.playState === "running").length,
        paused: animations.filter((animation) => animation.playState === "paused").length,
        maxTime: Math.max(0, ...animations.map((animation) => Number(animation.currentTime ?? 0))),
      };
    });
  }

  test("the reveal waits for the veil to lift, then plays from its first frame; the first paint is still announced", async ({ page }) => {
    await withNativeVeil(page);
    await openFreshOnboarding(page);
    await page.waitForTimeout(500);
    const waiting = await ringState(page);
    expect(waiting.held).toBe("true");
    expect(waiting.reveal).toBe("playing");
    expect(waiting.running).toBe(0);
    expect(waiting.paused).toBeGreaterThan(0);
    expect(waiting.maxTime).toBe(0);
    // The bridge still got the first-paint message (that is what lifts the veil).
    expect(await page.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted.length)).toBeGreaterThan(0);
    // Hydration swapped the app in while it waited: still one ring, still held.
    expect(await page.locator('[data-testid="wnr-ring"]').count()).toBe(1);

    // The veil lifts: the same window flag and event the cold-start splash reads.
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect.poll(async () => (await ringState(page)).running).toBeGreaterThan(0);
    const playing = await ringState(page);
    expect(playing.held).toBeNull();
    // From the start of the sweep, not joined partway: the head is still near its first frames.
    expect(playing.maxTime).toBeLessThan(600);
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 6_000 });
    await expect(page.locator(".lf-headline")).toHaveCSS("opacity", "1");
  });

  test("without an answer the reveal starts on its own, within the bound", async ({ page }) => {
    await withNativeVeil(page);
    await openFreshOnboarding(page);
    await expect.poll(async () => (await ringState(page)).running, { timeout: 4_000 }).toBeGreaterThan(0);
    expect((await ringState(page)).held).toBeNull();
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static", { timeout: 8_000 });
  });

  test("outside the iOS shell nothing is held and there is no splash; when the veil already lifted the splash hands off at once", async ({ page }) => {
    await openFreshOnboarding(page);
    expect((await ringState(page)).held).toBeNull();
    await expect(page.getByTestId("cold-start-splash")).toHaveCount(0);
    const lifted = await page.context().newPage();
    await lifted.addInitScript(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: () => {} } } };
    });
    await openFreshOnboarding(lifted);
    // No veil to wait for: the splash glides its ring onto the Welcome's and releases it.
    await expect(lifted.getByTestId("cold-start-splash")).toHaveCount(0, { timeout: 5_000 });
    expect((await ringState(lifted)).held).toBeNull();
    await lifted.close();
  });

  test("first native launch: the splash's ring lands exactly on the Welcome's ring, which then sweeps from its empty track", async ({ page }) => {
    await withNativeVeil(page);
    await page.addInitScript(() => {
      // The splash ring's box and the Welcome ring's box, the moment the glide ends.
      document.addEventListener(
        "transitionend",
        (event) => {
          const target = event.target as Element;
          if (!target.classList?.contains("cold-start-splash__ring") || (event as TransitionEvent).propertyName !== "transform") return;
          const box = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
          };
          (window as unknown as { __landed: unknown }).__landed = {
            splash: box(target),
            welcome: box(document.querySelector("svg[data-wnr-ring]")!),
          };
        },
        true,
      );
    });
    await page.addInitScript(() => {
      window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
    });
    await page.goto("/");
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-phase", "veiled");
    // The static first frame: the track and the mascot, no head, no wordmark yet.
    await expect(page.locator(".cold-start-splash__head")).toHaveCSS("opacity", "0");
    await expect(page.locator(".cold-start-splash__seg")).toHaveCount(28);
    expect((await ringState(page)).held).toBe("true");
    // The splash (not the Welcome under it) tells the veil there is something to lift to.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted)).toContain("splash");
    expect(await page.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted.includes(null))).toBe(false);

    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    // The veil's own dissolve first (240 ms), then the glide.
    await expect(splash).toHaveAttribute("data-phase", "handoff", { timeout: 3_000 });
    await expect(page.locator(".cold-start-splash__ring")).not.toHaveCSS("transform", "none");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __landed?: unknown }).__landed ?? null), { timeout: 3_000 }).not.toBeNull();
    const landed = await page.evaluate(
      () => (window as unknown as { __landed: { splash: Record<string, number>; welcome: Record<string, number> } }).__landed,
    );
    for (const key of ["x", "y", "w", "h"]) {
      expect(Math.abs(landed.splash[key] - landed.welcome[key])).toBeLessThan(0.75);
    }
    await expect(splash).toHaveCount(0);
    // Now the Welcome announces its own first paint (queued deep links wait for it).
    await expect.poll(() => page.evaluate(() => (window as unknown as { __posted: unknown[] }).__posted.includes(null))).toBe(true);
    // One ring only, and its track did not fade in a second time.
    expect(await page.locator("svg[data-wnr-ring]").count()).toBe(1);
    await expect(page.locator(".wnr-track").first()).toHaveCSS("animation-name", "none");
    await expect.poll(async () => (await ringState(page)).running).toBeGreaterThan(0);
    expect((await ringState(page)).held).toBeNull();
    // The sweep starts from its first frames, not joined partway.
    expect((await ringState(page)).maxTime).toBeLessThan(600);
  });

  test("Reduce Motion: a still splash crossfades into the finished Welcome ring, no glide, no sweep", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withNativeVeil(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("mike:customization:v1", JSON.stringify({ journeySeen: true, version: 1 }));
    });
    await page.goto("/");
    const splash = page.getByTestId("cold-start-splash");
    await expect(splash).toHaveAttribute("data-motion", "still");
    await expect(page.getByTestId("cold-start-head")).toHaveCount(0);
    await page.evaluate(() => {
      (window as unknown as { __mikeLaunchReveal: boolean }).__mikeLaunchReveal = true;
      window.dispatchEvent(new Event("mike:launch-reveal"));
    });
    await expect(splash).toHaveAttribute("data-phase", "fading", { timeout: 3_000 });
    await expect(page.locator(".cold-start-splash__ring")).toHaveCSS("transform", "none");
    await expect(splash).toHaveCount(0, { timeout: 3_000 });
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static");
    expect((await ringState(page)).running).toBe(0);
  });
});

test.describe("WebKit: the new step's blur never rides on the snapshot picture", () => {
  test.use({ reducedMotion: "no-preference", viewport: { width: 390, height: 844 } });

  test("the WebKit rules move the blur to the live step, and the incoming host is marked once and cleared", async ({ page }) => {
    await openFreshOnboarding(page);
    const rules = await page.evaluate(() => {
      const found = { supportsNew: "", keyframes: {} as Record<string, string[]>, sharpenOnMark: false };
      const walk = (list: CSSRuleList, inWebKit: boolean) => {
        for (const rule of Array.from(list)) {
          if (rule instanceof CSSSupportsRule) {
            walk(rule.cssRules, inWebKit || rule.conditionText.includes("-apple-system-body"));
          } else if (rule instanceof CSSMediaRule) {
            walk(rule.cssRules, inWebKit);
          } else if (rule instanceof CSSKeyframesRule) {
            if (["onb-host-in", "onb-host-in-flat", "onb-host-sharpen"].includes(rule.name)) {
              found.keyframes[rule.name] = Array.from(rule.cssRules).flatMap((frame) =>
                Array.from((frame as CSSKeyframeRule).style, (property) => property),
              );
            }
          } else if (rule instanceof CSSStyleRule && inWebKit) {
            if (rule.selectorText.includes("::view-transition-new(onb-step)")) found.supportsNew = rule.style.animationName;
            if (rule.selectorText.includes("[data-onb-in]") && rule.style.animationName === "onb-host-sharpen") found.sharpenOnMark = true;
          }
        }
      };
      for (const sheet of Array.from(document.styleSheets)) {
        try { walk(sheet.cssRules, false); } catch { /* cross-origin sheet */ }
      }
      return found;
    });
    expect(rules.supportsNew).toBe("onb-host-in-flat");
    expect(rules.sharpenOnMark).toBe(true);
    // The picture's keyframes carry no filter in WebKit; the blur lives alone on the live step.
    expect(rules.keyframes["onb-host-in-flat"]).not.toContain("filter");
    expect(rules.keyframes["onb-host-in-flat"]).toEqual(expect.arrayContaining(["opacity", "transform"]));
    expect(Array.from(new Set(rules.keyframes["onb-host-sharpen"]))).toEqual(["filter"]);
    // Other engines keep the original keyframes (blur on the picture).
    expect(rules.keyframes["onb-host-in"]).toContain("filter");

    // The mark: only the freshly committed host carries it, and it is gone when the motion ends.
    await page.evaluate(() => {
      const marks: Array<{ count: number; isName: boolean }> = [];
      (window as unknown as { __marks: typeof marks }).__marks = marks;
      const tick = () => {
        const marked = document.querySelectorAll("[data-onb-in]");
        if (marked.length > 0) marks.push({ count: marked.length, isName: marked[0].querySelector('[data-testid="fm-choose-meal"]') !== null });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible({ timeout: 30_000 });
    await waitForEntranceToFinish(page);
    await page.waitForTimeout(150);
    const marks = await page.evaluate(() => (window as unknown as { __marks: Array<{ count: number; isName: boolean }> }).__marks);
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((mark) => mark.count === 1 && mark.isName)).toBe(true);
    expect(await page.locator("[data-onb-in]").count()).toBe(0);
    // Chromium's own blur still rides on the picture and the live step stays sharp.
    await expect(page.locator(".fm-step-host")).toHaveCSS("filter", "none");
  });
});

test.describe("welcome nutrient ring: Reduce Motion", () => {
  test.use({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });

  test("shows the finished ring with every label and 28, and nothing moves", async ({ page }) => {
    await openFreshOnboarding(page);
    const ring = page.locator(RING);
    await expect(ring).toHaveAttribute("data-reveal", "static");
    await expect(ring).toHaveAttribute("data-motion", "still");
    await expect(ring).toHaveRole("img");
    const state = await page.evaluate(() => ({
      symbols: Array.from(document.querySelectorAll(".wnr-sym-lit"), (element) => getComputedStyle(element).opacity),
      count: getComputedStyle(document.querySelector(".wnr-num[data-last='true']")!).opacity,
      caption: getComputedStyle(document.querySelector(".wnr-caption")!).opacity,
      headline: getComputedStyle(document.querySelector(".lf-headline")!).opacity,
      running: document.getAnimations().map((animation) => (animation as CSSAnimation).animationName ?? "").filter((name) => name.startsWith("wnr-")),
    }));
    expect(state.symbols).toHaveLength(28);
    expect(state.symbols.every((value) => value === "1")).toBe(true);
    expect(state.count).toBe("1");
    expect(state.caption).toBe("1");
    expect(state.headline).toBe("1");
    expect(state.running).toEqual([]);
    // The stylesheet itself gates the entrance: even if the Welcome claimed it
    // was arriving, Reduce Motion computes no animation on the headline or the actions.
    await page.locator(".lf-welcome").evaluate((element) => element.setAttribute("data-arrival", "playing"));
    const entrance = await readEntrance(page);
    expect(entrance.headline.name).toBe("none");
    expect(entrance.actions.name).toBe("none");
    expect(entrance.headline.running || entrance.actions.running).toBe(false);
    expect(entrance.headline.opacity).toBe(1);
    expect(entrance.actions.opacity).toBe(1);
    await page.locator(".lf-welcome").evaluate((element) => element.setAttribute("data-arrival", "done"));
    await page.waitForTimeout(1_000);
    expect(await runningRingAnimations(page)).toEqual([]);
    // The actions stay discoverable and live.
    await expect(page.getByTestId("fm-get-started")).toBeVisible();
    await expect(page.getByTestId("fm-welcome-signin")).toBeVisible();
    await page.getByTestId("fm-get-started").click();
    await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
    await mealBack(page).click();
    await expect(page.locator(RING)).toHaveAttribute("data-reveal", "static");
  });
});
