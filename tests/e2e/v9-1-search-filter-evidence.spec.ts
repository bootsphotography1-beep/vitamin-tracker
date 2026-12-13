import { expect, test, type Page } from "@playwright/test";

/** Mike v9.1 Log food filter dropdown evidence (web build, phone size). Writes PNGs to evidence/web/.
 *  `E2E_PORT=5198 npx playwright test tests/e2e/v9-1-search-filter-evidence.spec.ts --timeout=90000` */
const OUT = "evidence/web";
const CLAIMED = "2026-12-01T10:00:00.000Z";
test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

async function openSearch(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 11, 12, 18, 40));
  await page.addInitScript(({ CLAIMED }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "sprig", glp1: "no", glp1Schedule: null, introDone: true, agentRowDismissed: true }));
    const food = (id: string, name: string, energy: number, protein: number, carbohydrates: number, totalFat: number, createdAt: number) => ({
      id, name, servingGrams: 240, servingLabel: "1 serving", perServing: { energy, protein, carbohydrates, totalFat }, createdAt,
    });
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [],
      customFoods: [food("custom-oats", "Overnight oats", 310, 12, 44, 9, 2), food("custom-lentil", "Lentil soup", 190, 11, 29, 3, 1)],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({ accessToken: "local-bone", refreshToken: "local-bone-r", expiresAt: Date.now() + 86_400_000, user: { id: "user-bone", email: "bone@example.com", firstName: "Fin", foundingPremiumClaimedAt: CLAIMED } }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: CLAIMED, dismissedAt: CLAIMED, claimedAt: CLAIMED }));
  }, { CLAIMED });
  await page.route(/posthog/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) await hide.click({ timeout: 5000 }).catch(() => undefined);
  await page.getByRole("button", { name: "Add food", exact: true }).click();
  await page.waitForTimeout(600);
  await page.getByTestId("ql-search-door").click();
  await expect(page.getByTestId("search-filter-trigger")).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`search filter ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test(`closed, open, my foods (${scheme})`, async ({ page }) => {
      await openSearch(page);
      await page.screenshot({ path: `${OUT}/search-closed-${scheme}.png` });
      await page.getByTestId("search-filter-trigger").click();
      await expect(page.getByRole("menu")).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/search-open-${scheme}.png` });
      await page.getByRole("menuitemradio", { name: "My foods" }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/search-myfoods-${scheme}.png` });
    });
  });
}
