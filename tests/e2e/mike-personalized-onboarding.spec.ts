import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

const PROFILE_KEY = "bloom:nutrition-profile:v1";
const HEALTH_KEY = "bloom:apple-health-enabled:v1";

/** Make the Apple Health step reachable in a plain browser: with no native
 *  bridge the panel would only ever show the platform-unavailable state, so
 *  "Not now" (and the truthful declined copy) could never be exercised. */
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

/** "Age (years)" is now a MikeSelect combobox. Its listbox is portalled to the
 *  document body, so the option is located at page level rather than inside
 *  the setup container. */
async function selectAge(page: Page, years: string): Promise<void> {
  await page.getByRole("combobox", { name: "Age (years)" }).click();
  await page.getByRole("option", { name: `${years} years`, exact: true }).click();
}

test("optional nutrition onboarding updates the daily suggestions and references", async ({ page }) => {
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();

  const step = page.getByTestId("nutrition-setup");
  await expect(step).toHaveAttribute("data-step", "profile");
  const age = step.getByRole("combobox", { name: "Age (years)" });
  // The picker only offers valid ages: 18 is its first option and an
  // out-of-range 17 cannot be entered at all.
  await age.click();
  await expect(page.getByRole("option").first()).toHaveText("18 years");
  await expect(page.getByRole("option", { name: "17 years", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(age).toBeFocused();

  await selectAge(page, "35");
  await step.getByLabel("Sex for references").selectOption("male");
  await step.getByLabel("Height (cm)").fill("175");
  await step.getByLabel("Weight (kg)").fill("70");
  await step.getByLabel("Activity level").selectOption("light");
  await step.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "unavailable");
  await expect(health.getByRole("button", { name: "Connect Apple Health" })).toHaveCount(0);
  await health.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(personalize).toBeFocused();
  await expect(page.getByTestId("mike-stage")).toHaveAttribute("data-mike-pose", "rest");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
  await expect(page.getByTestId("active-reference-table")).toHaveText("Ages 31–50 years · Male table");
  await expect(page.getByText("These estimates are general suggestions and are not intended for medical assessment.")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toContainText("2,250 kcal");
});

test("active calories follow the selected day and disappear when import is disabled", async ({ page }) => {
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
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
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
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");

  await setup.getByTestId("ns-skip-for-now").click();

  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(page.getByTestId("apple-health-panel")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();

  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  const macros = page.getByRole("table", { name: "Daily macronutrients" });
  await expect(macros.getByRole("columnheader", { name: "Logged" })).toBeVisible();
  await expect(macros.getByRole("columnheader", { name: "Suggested" })).toHaveCount(0);
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("partial profile: declining Apple Health returns directly and keeps general Daily Values", async ({ page }) => {
  await healthAvailable(page);
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  // Only age: a saved but incomplete profile cannot produce a suggestion.
  await selectAge(page, "35");
  await setup.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "offer");
  await expect(health).toContainText("You can connect later from You.");
  await health.getByTestId("apple-health-not-now").click();
  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Nutrition profile saved.");

  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toContain("35");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).toHaveCount(0);
  await expect(page.getByTestId("active-reference-table")).toHaveText("General FDA Daily Values");
});

test("complete profile: declining Apple Health keeps calculated suggestions and returns directly", async ({ page }) => {
  await healthAvailable(page);
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();
  const setup = page.getByTestId("nutrition-setup");
  await selectAge(page, "35");
  await setup.getByLabel("Sex for references").selectOption("male");
  await setup.getByLabel("Height (cm)").fill("175");
  await setup.getByLabel("Weight (kg)").fill("70");
  await setup.getByLabel("Activity level").selectOption("light");
  await setup.getByRole("button", { name: "Continue", exact: true }).click();

  const health = page.getByTestId("apple-health-panel");
  await expect(health).toHaveAttribute("data-state", "offer");
  await health.getByTestId("apple-health-not-now").click();
  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  await expect(personalize).toBeFocused();
  await expect(page.getByRole("status")).toHaveText("Nutrition profile saved.");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBeNull();
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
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
  await page.getByRole("button", { name: "Personalize nutrition" }).click();
  const setup = page.getByTestId("nutrition-setup");
  // The same picker controls expose their saved values naturally.
  const age = setup.getByRole("combobox", { name: "Age (years)" });
  await expect(age).toHaveAttribute("data-value", "40");
  await expect(age).toContainText("40 years");
  await expect(setup.getByLabel("Sex for references")).toHaveValue("female");
  await expect(setup.getByLabel("Activity level")).toHaveValue("moderate");
  await setup.getByTestId("ns-skip-for-now").click();

  await expect(page.getByTestId("nutrition-setup")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");

  await page.reload();
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "Nutrients", exact: true }).click();
  await expect(page.getByTestId("macro-suggested-energy")).not.toContainText("—");
  expect(await page.evaluate((key) => localStorage.getItem(key), HEALTH_KEY)).toBe("true");
});

test("US measurements preview a maintenance estimate before saving", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalize nutrition" }).click();
  const setup = page.getByTestId("nutrition-setup");
  await selectAge(page, "35");
  await setup.getByLabel("Sex for references").selectOption("male");
  await setup.getByLabel("Height (cm)").fill("175");
  await setup.getByLabel("Weight (kg)").fill("70");
  await setup.getByLabel("Activity level").selectOption("light");
  const preview = setup.getByTestId("nutrition-profile-preview");
  await expect(preview).toContainText("2,250 kcal per day");

  await setup.getByRole("button", { name: "in and lb", exact: true }).click();
  await expect(setup.getByLabel("Height (in)")).toHaveValue("68.9");
  await expect(setup.getByLabel("Weight (lb)")).toHaveValue("154.32");
  await setup.getByRole("button", { name: "cm and kg", exact: true }).click();
  await expect(setup.getByLabel("Height (cm)")).toHaveValue("175");
  await expect(setup.getByLabel("Weight (kg)")).toHaveValue("70");
  await setup.getByRole("button", { name: "in and lb", exact: true }).click();
  await setup.getByLabel("Height (in)").fill("70");
  await setup.getByLabel("Weight (lb)").fill("160");
  await expect(preview).toContainText("2,300 kcal per day");
  const method = setup.getByRole("button", { name: "How suggestions are calculated", exact: true });
  await method.click();
  await expect(method).toHaveAttribute("aria-expanded", "true");
  await expect(setup.getByText(/Mifflin–St Jeor/)).toBeVisible();
  const skip = setup.getByRole("button", { name: "Skip and return to welcome", exact: true });
  expect((await skip.boundingBox())!.y).toBeLessThan((await method.boundingBox())!.y);
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();

  await setup.getByRole("button", { name: "Continue", exact: true }).click();
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROFILE_KEY);
  expect(stored.heightCm).toBe(177.8);
  expect(stored.weightKg).toBeCloseTo(72.574779, 5);
});

test("standalone Apple Health settings work independently, with or without a profile", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "You", exact: true }).click();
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

test("settings profile has one clear Close and pickers with visible labels and natural values", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("fm-do-this-later").click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByTestId("open-nutrition-profile").click();

  const editor = page.getByTestId("nutrition-profile-editor");
  await expect(editor.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Back" })).toHaveCount(0);
  await expect(editor.getByText("Optional. Your details stay on this device and are used for suggestions only.", { exact: true })).toBeVisible();

  const sex = editor.getByLabel("Sex for references");
  const activity = editor.getByLabel("Activity level");
  await expect(sex).toHaveValue("");
  await expect(activity).toHaveValue("");
  await sex.selectOption("female");
  await activity.selectOption("moderate");
  await expect(sex).toHaveValue("female");
  await expect(activity).toHaveValue("moderate");

  await editor.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("open-nutrition-profile")).toBeVisible();
  // Closing without saving leaves the profile blank.
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILE_KEY)).toBeNull();
});
