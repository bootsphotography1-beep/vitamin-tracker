import { expect, test, type Page } from "@playwright/test";
import { runDir } from "./runDir";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

const PROFILE_KEY = "bloom:nutrition-profile:v1";
const SHOTS = runDir("manual-calorie-goal");

async function seedOnboarded(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:post-onboarding-help-guide:v1", "seen");
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    // The Founding Member sheet is not under test: mark it already claimed.
    const claimed = "2026-12-01T10:00:00.000Z";
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: claimed, dismissedAt: claimed, claimedAt: claimed }));
  });
}

const storedProfile = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), PROFILE_KEY);

test("onboarding: choose a manual calorie goal on the goal step", async ({ page }) => {
  await page.goto("/");
  // Onboarding v2 (owner-approved 2026-12-08): log one meal with a tap, skip the account,
  // then "Make them mine" opens the nutrition setup at the profile step.
  await page.getByTestId("fm-get-started").click();
  await page.getByTestId("fm-meal-chip").click();
  await page.getByTestId("fm-meal-snacks").click();
  await page.getByTestId("fm-quick-usda-171688").click();
  await expect(page.getByTestId("fm-result")).toBeVisible();
  await page.getByTestId("fm-create-account").click();
  await page.getByTestId("signin-skip-account").click();
  await page.getByTestId("signin-skip-continue").click();
  await page.getByTestId("fm-make-it-yours-start").click();
  const setup = page.getByTestId("nutrition-setup");
  await expect(setup).toHaveAttribute("data-step", "profile");
  // Skip every body measurement: the manual goal needs none of them.
  await page.getByTestId("ns-about-continue").click();
  await page.getByTestId("ns-height-continue").click();
  await page.getByTestId("ns-weight-continue").click();
  await expect(setup).toHaveAttribute("data-step", "goal");

  await expect(page.getByTestId("ns-goal-calorie-mode-auto")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: `${SHOTS}/01-onboarding-goal-automatic.png` });

  await page.getByTestId("ns-goal-calorie-mode-manual").click();
  const input = page.getByTestId("ns-goal-calorie-manual-input");
  await input.fill("20.5");
  await page.getByTestId("ns-goal-continue").click();
  await expect(page.getByTestId("ns-goal-calorie-manual-error")).toBeVisible();
  await expect(setup).toHaveAttribute("data-step", "goal");
  await page.screenshot({ path: `${SHOTS}/02-onboarding-goal-manual-invalid.png` });

  await input.fill("2137");
  await expect(page.getByTestId("ns-goal-calorie-manual-error")).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/03-onboarding-goal-manual-valid.png` });
  await page.getByTestId("ns-goal-continue").click();
  await expect(setup).toHaveAttribute("data-step", "activity");
  await expect(page.getByTestId("nutrition-profile-preview")).toContainText("2,137 kcal per day");
  await page.screenshot({ path: `${SHOTS}/04-onboarding-activity-keeps-manual.png` });

  const stored = await storedProfile(page);
  expect(stored).toMatchObject({ calorieMode: "manual", manualCalories: 2137 });
});

test("settings: Nutrition profile saves a manual goal, reopens on it and switches back to automatic", async ({ page }) => {
  await seedOnboarded(page);
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByTestId("open-nutrition-profile").click();
  const editor = page.getByTestId("nutrition-profile-editor");
  await expect(editor).toBeVisible();
  await page.waitForTimeout(350);

  await expect(editor.getByTestId("ns-profile-calorie-mode-auto")).toHaveAttribute("aria-checked", "true");
  await editor.getByTestId("ns-profile-calorie-mode-manual").scrollIntoViewIfNeeded();
  await editor.getByTestId("ns-profile-calorie-mode-manual").click();
  const input = editor.getByTestId("ns-profile-calorie-manual-input");
  await input.fill("799");
  await editor.getByRole("button", { name: "Save profile" }).click();
  await expect(editor.getByTestId("ns-profile-calorie-manual-error")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/05-settings-manual-invalid.png` });

  await input.fill("2137");
  await page.screenshot({ path: `${SHOTS}/06-settings-manual-valid.png` });
  await editor.getByRole("button", { name: "Save profile" }).click();
  await expect.poll(() => storedProfile(page)).toMatchObject({ calorieMode: "manual", manualCalories: 2137 });

  // The Today screen reads the same effective goal.
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByTestId("today-screen")).toBeVisible();
  await expect(page.getByTestId("today-screen")).toContainText("2,137 kcal left");
  await page.screenshot({ path: `${SHOTS}/06b-today-uses-manual-goal.png` });

  await page.reload();
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByTestId("open-nutrition-profile").click();
  const reopened = page.getByTestId("nutrition-profile-editor");
  await page.waitForTimeout(350);
  await expect(reopened.getByTestId("ns-profile-calorie-mode-manual")).toHaveAttribute("aria-checked", "true");
  await expect(reopened.getByTestId("ns-profile-calorie-manual-input")).toHaveValue("2137");
  await page.screenshot({ path: `${SHOTS}/07-settings-reopened-manual.png` });

  await reopened.getByTestId("ns-profile-calorie-mode-auto").click();
  await reopened.getByRole("button", { name: "Save profile" }).click();
  await expect.poll(async () => (await storedProfile(page))?.calorieMode).toBeUndefined();
  expect((await storedProfile(page))?.manualCalories).toBeUndefined();
});
