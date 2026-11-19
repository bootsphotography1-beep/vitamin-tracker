import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

test("optional nutrition onboarding updates the daily suggestions and references", async ({ page }) => {
  await page.goto("/");
  const personalize = page.getByRole("button", { name: "Personalize nutrition" });
  await personalize.click();

  const step = page.getByTestId("nutrition-setup");
  await expect(step).toHaveAttribute("data-step", "profile");
  const age = step.getByLabel("Age (years)");
  await age.fill("18");
  await step.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(step.getByRole("alert")).toContainText("between 19 and 120");
  await expect(age).toBeFocused();

  await age.fill("35");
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
