import { expect, test, type Page } from "@playwright/test";

/** Localization captures (2026-12-21): the onboarding language pill and sheet,
 *  Settings › Language, and a few phone screens in several languages. Writes
 *  PNGs only; run with `npx playwright test tests/e2e/i18n-language-shots.spec.ts`. */

const shots = "docs/design/i18n-2026-12-21";
const DAY = "2026-12-09";
const CLAIMED = "2026-12-01T10:00:00.000Z";

test.use({
  browserName: "webkit",
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  hasTouch: true,
  reducedMotion: "reduce",
  colorScheme: "light",
});

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
});

const diary: [string, string, string, string, number][] = [
  ["b1", "breakfast", "usda-173905", "Oatmeal, cooked with water", 240],
  ["b2", "breakfast", "usda-173944", "Banana", 118],
  ["l1", "lunch", "usda-171477", "Chicken breast, roasted", 120],
  ["l2", "lunch", "usda-169704", "Brown rice, cooked", 150],
  ["l3", "lunch", "usda-169967", "Broccoli, cooked", 90],
  ["s1", "snacks", "usda-170567", "Almonds", 28],
];

async function settle(page: Page) {
  await expect(page.locator(".cold-start-splash")).toHaveCount(0, { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

async function shoot(page: Page, name: string) {
  await settle(page);
  await page.screenshot({ path: `${shots}/${name}.png`, animations: "disabled" });
}

/** Onboarded, signed-in local user on Today, with the app language saved (or following the device). */
async function seedToday(page: Page, language: string | null) {
  await page.clock.setFixedTime(new Date(2026, 11, 9, 18, 40));
  await page.addInitScript(({ diary, D, CLAIMED, language }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: diary.map(([id, meal, foodId, name, grams], i) => ({ id, date: D, meal, foodId, name, grams, addedAt: i + 1 })),
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-i18n", refreshToken: "local-i18n-r", expiresAt: Date.now() + 86_400_000,
      user: { id: "user-i18n", email: "i18n@example.com", firstName: "Fin", foundingPremiumClaimedAt: CLAIMED },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: CLAIMED }));
    if (language) localStorage.setItem("mike:language:v1", language);
  }, { diary, D: DAY, CLAIMED, language });
  await page.goto("/");
  await expect(page.getByTestId("today-screen")).toBeVisible({ timeout: 30_000 });
}

async function seedFresh(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 11, 9, 9, 30));
  await page.goto("/");
  await expect(page.getByTestId("fm-welcome")).toBeVisible({ timeout: 30_000 });
}

test.describe("onboarding", () => {
  test("welcome follows the device language (English)", async ({ page }) => {
    await seedFresh(page);
    await expect(page.getByTestId("language-pill")).toContainText("English");
    await shoot(page, "onboarding-welcome-en");

    await page.getByTestId("language-pill").click();
    await expect(page.getByTestId("language-sheet")).toBeVisible();
    await expect(page.getByTestId("language-sheet").getByRole("radio")).toHaveCount(10);
    await shoot(page, "onboarding-language-sheet-en");

    await page.getByTestId("language-option-es").click();
    await expect(page.getByTestId("language-sheet")).toHaveCount(0, { timeout: 5_000 });
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByTestId("language-pill")).toContainText("Español");
    await shoot(page, "onboarding-welcome-es-after-pick");
  });

  test.describe("Japanese device", () => {
    test.use({ locale: "ja-JP" });
    test("welcome starts in Japanese", async ({ page }) => {
      await seedFresh(page);
      await expect(page.locator("html")).toHaveAttribute("lang", "ja");
      await expect(page.getByTestId("language-pill")).toContainText("日本語");
      await shoot(page, "onboarding-welcome-ja-device");
    });
  });
});

test.describe("settings", () => {
  test("Settings › Language in German", async ({ page }) => {
    await seedToday(page, "de");
    await page.getByTestId("header-profile-avatar").click();
    await expect(page.getByTestId("more-screen")).toBeVisible();
    await page.getByTestId("open-language").scrollIntoViewIfNeeded();
    await shoot(page, "profile-de");
    await page.getByTestId("open-language").click();
    await expect(page.getByTestId("language-settings")).toBeVisible();
    await expect(page.getByTestId("language-option-de")).toHaveAttribute("aria-checked", "true");
    await shoot(page, "settings-language-de");
  });

  test("Settings › Language following the device (Korean)", async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL, locale: "ko-KR", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, reducedMotion: "reduce", colorScheme: "light",
    });
    const page = await context.newPage();
    await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
    await seedToday(page, null);
    await page.getByTestId("header-profile-avatar").click();
    await page.getByTestId("open-language").click();
    await expect(page.getByTestId("language-option-device")).toHaveAttribute("aria-checked", "true");
    await shoot(page, "settings-language-ko-device");
    await context.close();
  });
});

for (const code of ["fr", "ja", "zh-Hans", "hi", "pt-BR", "es"] as const) {
  test(`Today in ${code}`, async ({ page }) => {
    await seedToday(page, code);
    await expect(page.locator("html")).toHaveAttribute("lang", code);
    await shoot(page, `today-${code}`);
  });
}
