import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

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

/** First launch: Get started -> name (skipped) -> journey -> optional nutrition setup. */
async function startFirstRunSetup(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-name-skip").click();
  await page.getByTestId("fm-journey-begin").click();
  await expect(page.getByTestId("nutrition-setup")).toHaveAttribute("data-step", "profile");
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

/** After the setup: first-run meal lead-in and the account step, both skipped, land on Today. */
async function finishFirstRunToToday(page: Page): Promise<void> {
  await page.getByTestId("fm-not-eaten-yet").click();
  await page.getByTestId("signin-skip-account").click();
  // The journey moment shows here when the name step was skipped; it is not always shown.
  const begin = page.getByTestId("fm-journey-begin");
  if (await begin.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) await begin.click();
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
  await page.getByTestId("ns-exclusions-none").click();

  await page.getByTestId("fm-not-eaten-yet").click();
  await page.getByTestId("signin-skip-account").click();
  await dismissTour(page);

  await openTrends(page);
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");
  await expect(page.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();

  await page.reload();
  await openTrends(page);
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
  await openTrends(page);
  const readout = page.getByTestId("apple-health-energy");
  await expect(readout).toContainText("386 kcal");

  await page.getByRole("button", { name: "Previous day" }).click();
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
  await page.getByTestId("ns-exclusions-none").click();
  await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await finishFirstRunToToday(page);
  await openTrends(page);
  const macros = page.getByRole("table", { name: "Daily macronutrients" });
  await expect(macros.getByRole("columnheader", { name: "Logged" })).toBeVisible();
  await expect(macros.getByRole("columnheader", { name: "Suggested" })).toHaveCount(0);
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
  await page.getByTestId("ns-exclusions-none").click();

  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await finishFirstRunToToday(page);
  await openTrends(page);
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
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

  // After the body basics and before the goal: a numbered step of seven.
  const health = page.getByTestId("apple-health-panel");
  await expect(setup).toHaveAttribute("data-step", "health");
  await expect(health).toHaveAttribute("data-state", "offer");
  await expect(setup.locator(".ns-header-label")).toHaveText("4 of 7");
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
  await expect(setup.locator(".ns-header-label")).toHaveText("5 of 7");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await page.getByTestId("ns-goal-skip").click();
  await page.getByTestId("ns-activity-manual").click();
  await page.getByTestId("ns-activity-option-light").click();
  await page.getByTestId("ns-activity-continue").click();
  await page.getByTestId("ns-exclusions-none").click();

  await expect(page.getByTestId("fm-choose-meal")).toBeVisible();
  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await finishFirstRunToToday(page);
  await openTrends(page);
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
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
  await page.getByTestId("ns-exclusions-none").click();

  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  await finishFirstRunToToday(page);
  await openTrends(page);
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
  await page.getByTestId("fm-get-started").click();
  const setup = page.getByTestId("nutrition-setup");
  // The same controls expose their saved values naturally.
  await expect(setup.getByTestId("ns-age-input")).toHaveValue("40");
  await expect(setup.getByRole("radio", { name: "Female", exact: true })).toHaveAttribute("aria-checked", "true");
  await setup.getByTestId("ns-skip-for-now").click();
  await page.getByTestId("ns-activity-skip").click();
  await page.getByTestId("ns-exclusions-none").click();
  await finishFirstRunToToday(page);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).age, PROFILE_KEY)).toBe(40);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");

  await page.reload();
  await openTrends(page);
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
