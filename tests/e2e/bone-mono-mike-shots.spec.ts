import { expect, test, type Page } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

/** Bone Mono · Mike tab captures (round 17, ticket T3). Not a behaviour test:
 *  it writes PNGs to docs/design/round17-bone-mono/mike/ for visual review. */

const OUT = "docs/design/round17-bone-mono/mike";
const PROMPT = "I'm hungry, what should I have for dinner?";

async function openMike(page: Page) {
  await seedSignedIn(page, { hour: 18, minute: 40, withDiary: true });
  await tab(page, "Mike");
  await expect(page.getByTestId("mike-chat-page")).toBeVisible();
  await page.waitForTimeout(600);
}

async function askForDinner(page: Page) {
  await page.getByTestId("mc-input").fill(PROMPT);
  await page.getByTestId("mc-send").click();
  await expect(page.getByTestId("mc-thinking")).toBeHidden({ timeout: 45_000 });
  await expect(page.locator(".mike-suggestion-card").first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(900);
}

for (const scheme of ["dark", "light"] as const) {
  test.describe(`Mike · ${scheme}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce", colorScheme: scheme });

    test(`recipe reply · ${scheme}`, async ({ page }) => {
      await openMike(page);
      await askForDinner(page);
      await page.screenshot({ path: `${OUT}/mike-reply-${scheme}.png` });
    });

    if (scheme === "dark") {
      test("empty state · dark", async ({ page }) => {
        await openMike(page);
        await page.screenshot({ path: `${OUT}/mike-empty-dark.png` });
      });

      test("after Like · dark", async ({ page }) => {
        await openMike(page);
        await askForDinner(page);
        await page.locator('[data-testid^="recipe-like-"]').first().click();
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${OUT}/mike-liked-dark.png` });
      });

      test("not for me · dark", async ({ page }) => {
        await openMike(page);
        await askForDinner(page);
        await page.locator('[data-testid^="recipe-dislike-"]').first().click();
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${OUT}/mike-dismissed-dark.png` });
      });

      test("composer with text · dark", async ({ page }) => {
        await openMike(page);
        await page.getByTestId("mc-input").fill("Greek yogurt with berries and a handful of walnuts");
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${OUT}/mike-composer-dark.png` });
      });
    }
  });
}
