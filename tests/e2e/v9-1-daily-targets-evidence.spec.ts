import { test, expect, type Page } from "@playwright/test";
import { seedSignedIn } from "./boneMonoSeed";

/** Daily targets evidence captures (web build, phone size). Writes PNGs to `evidence/web/`. Not a regression test:
 *  run on demand with `E2E_PORT=5200 npx playwright test tests/e2e/v9-1-daily-targets-evidence.spec.ts --timeout=90000`.
 *  The profile is a manual 2,000 kcal goal with a saved 28/45/27 split (140/225/60 g), as in the design frames. */
const OUT = "evidence/web";

test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

async function openDailyTargets(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "sprig", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true }));
    localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({
      version: 1, calorieMode: "manual", manualCalories: 2000, goal: "maintain",
      macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 },
    }));
  });
  await seedSignedIn(page, { withDiary: false });
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) {
    await hide.click({ timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(400);
  }
  await page.getByTestId("header-profile-avatar").click();
  await expect(page.getByTestId("open-daily-targets")).toBeVisible();
  await page.getByTestId("open-daily-targets").click();
  await expect(page.getByTestId("daily-targets")).toBeVisible();
  await page.waitForTimeout(500);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`daily targets ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test(`frames a to f (${scheme})`, async ({ page }) => {
      await openDailyTargets(page);
      await page.screenshot({ path: `${OUT}/daily-targets-a-${scheme}.png` });

      await page.getByTestId("dt-open-presets").click();
      await expect(page.getByTestId("daily-targets-presets")).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/daily-targets-b-${scheme}.png` });

      await page.getByTestId("dt-preset-custom").click();
      await expect(page.getByTestId("daily-targets-custom")).toBeVisible();
      await page.getByTestId("dt-input-protein").focus();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/daily-targets-c-${scheme}.png` });

      await page.getByTestId("dt-unit-pct").click();
      await page.getByTestId("dt-input-carbohydrates").focus();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/daily-targets-d-${scheme}.png` });

      await page.getByTestId("dt-input-carbohydrates").fill("37");
      await expect(page.getByTestId("dt-chip")).toHaveText("Adds up to 92%, 8% left");
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/daily-targets-e-${scheme}.png` });

      await page.getByRole("button", { name: "Macro split", exact: true }).click();
      await page.getByRole("button", { name: "Daily targets", exact: true }).click();
      await expect(page.getByTestId("daily-targets")).toBeVisible();
      await page.getByTestId("dt-reset").click();
      await expect(page.getByText("Targets reset")).toBeVisible();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${OUT}/daily-targets-f-${scheme}.png` });
    });
  });
}
