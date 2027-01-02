import { expect, test } from "@playwright/test";

/* A Pro account that already answered for food text is asked about meal photos once, over the open camera. */
for (const colorScheme of ["light", "dark"] as const) test(`photo question appears once over the scanner · ${colorScheme}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  await page.route(/^https?:\/\/(?!localhost:)/, route => route.abort());
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    const user = { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "person@example.invalid" };
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({ accessToken: "header.payload.signature", refreshToken: "refresh", expiresAt: Date.now() + 8 * 3_600_000, user }));
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: user.id, fetchedAt: Date.now(), rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }] }));
    localStorage.setItem("mike:nutrients-tutorial-seen:v1", "1");
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
    localStorage.setItem("mike:cloud-ai-consent:v1", "granted");
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1, diary: [], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
  });
  await page.goto("/", { timeout: 30000 });
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Streak commitment" }), d => d.getByRole("button", { name: "Close" }).click());
  const sheet = page.getByTestId("ai-consent-sheet");
  const open = async () => {
    await page.getByTestId("ms-add-button").click();
    await page.getByTestId("log-menu-search").click();
    await expect(sheet).toHaveCount(0);
    await page.getByRole("button", { name: "Take photo" }).click();
    await expect(page.locator(".sc-dialog")).toHaveAttribute("data-mode", "Food");
  };
  await open();
  await expect(sheet.getByRole("heading", { name: "Use cloud AI for meal photos?" })).toBeVisible();
  await expect(sheet.getByTestId("ai-consent-allow")).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(400);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/photo-question-${colorScheme}.png` });
  await sheet.getByTestId("ai-consent-allow").click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("mike:cloud-ai-consent:v1"), localStorage.getItem("mike:meal-photo-consent:v1")])).toEqual(["granted", "granted"]);
  await page.reload();
  await open();
  await page.waitForTimeout(400);
  await expect(sheet).toHaveCount(0);
});
