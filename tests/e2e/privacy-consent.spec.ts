import { expect, test, type Page } from "@playwright/test";
import { seedSignedIn, tab } from "./boneMonoSeed";

/** Cloud AI consent (App Review 5.1.2(i)): the first cloud request opens the
 *  consent sheet and nothing reaches Mike's AI route until Allow; Don't allow
 *  keeps logging on the device; More › Privacy turns it back on and links the
 *  policy.
 *
 *  Needs the cloud route configured, e.g.
 *    VITE_RECIPE_AI_URL=https://sync-test.invalid/functions/v1/mike-chat \
 *    VITE_RECIPE_AI_ALLOW_GUEST=true npx playwright test privacy-consent
 *  and skips itself otherwise. */

const OUT = "docs/design/app-review-5-1-2";
const configured = Boolean(process.env.VITE_RECIPE_AI_URL) && process.env.VITE_RECIPE_AI_ALLOW_GUEST === "true";

async function openPrivacy(page: Page) {
  await tab(page, "Today");
  await page.getByTestId("header-profile-avatar").click();
  await page.getByTestId("open-privacy").click();
  await expect(page.getByTestId("privacy-panel")).toBeVisible();
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`cloud AI asks first and Don't allow sends nothing · ${colorScheme}`, async ({ page }) => {
    test.skip(!configured, "cloud route not configured for this run");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });

    const aiCalls: string[] = [];
    await page.route("**/functions/v1/mike-chat", async (route) => {
      aiCalls.push(route.request().postData() ?? "");
      // The parser being unavailable is fine: Mike falls back to the device.
      await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    });

    await seedSignedIn(page, { hour: 12, minute: 10, withDiary: false });
    await tab(page, "Mike");
    const input = page.getByTestId("mc-input");
    await input.fill("2 eggs and toast");
    await input.press("Enter");

    const sheet = page.getByTestId("ai-consent-sheet");
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    await expect(sheet).toContainText("Google Gemini");
    await expect(sheet).toContainText("improve its products");
    await expect(sheet.locator("li")).toHaveCount(3);
    expect(aiCalls).toEqual([]);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${colorScheme}-1-consent-sheet.png` });

    await page.getByTestId("ai-consent-decline").click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("mc-receipt")).toBeVisible({ timeout: 15_000 });
    expect(aiCalls).toEqual([]);

    await openPrivacy(page);
    const toggle = page.getByTestId("ai-consent-toggle");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("privacy-policy-link")).toHaveAttribute("href", "https://mike-beta.pages.dev/privacy");
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${colorScheme}-2-privacy-off.png` });

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.screenshot({ path: `${OUT}/${colorScheme}-3-privacy-on.png` });
    await page.getByTestId("privacy-policy-link").scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${colorScheme}-4-privacy-services.png` });

    await tab(page, "Mike");
    await input.fill("a banana");
    await input.press("Enter");
    await expect.poll(() => aiCalls.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(aiCalls[0]).toMatch(/"kind"\s*:\s*"voice_log"/);
  });
}
