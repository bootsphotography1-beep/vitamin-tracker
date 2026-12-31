import { expect, test, type Page } from "@playwright/test";

/** Mike v9.1 Log food search filter evidence (web build, phone size). Writes PNGs to evidence/web/.
 *  The filter dropdown and the All / Favorites / Custom tabs are gone: one row of chips
 *  (search-chips) replaces them, and "My foods" is the Mine chip.
 *  `E2E_PORT=5198 npx playwright test tests/e2e/v9-1-search-filter-evidence.spec.ts --timeout=90000` */
const OUT = "evidence/web";
const CLAIMED = "2026-12-01T10:00:00.000Z";
test.use({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, reducedMotion: "reduce" });

async function openSearch(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 11, 12, 18, 40));
  await page.addInitScript(({ CLAIMED }) => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("mike.device-prefs.v1", JSON.stringify({ glp1: "no", agentRowDismissed: true }));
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
  await page.getByTestId("ms-add-button").click();
  await page.getByRole("menuitem", { name: "Search food", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search foods" })).toBeFocused();
  await expect(page.getByTestId("search-chips")).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`search chips ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test(`all, favorites, mine (${scheme})`, async ({ page }) => {
      await openSearch(page);
      await page.screenshot({ path: `${OUT}/search-closed-${scheme}.png` });
      const mine = page.getByText("Overnight oats", { exact: true });
      await page.getByTestId("search-chip-favorites").click();
      await expect(page.getByTestId("search-chip-favorites")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("favorites-empty")).toBeVisible();
      await expect(mine).toHaveCount(0);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/search-open-${scheme}.png` });
      await page.getByTestId("search-chip-my").click();
      await expect(page.getByTestId("search-chip-my")).toHaveAttribute("aria-selected", "true");
      await expect(mine).toBeVisible();
      await expect(page.getByText("Lentil soup", { exact: true })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/search-myfoods-${scheme}.png` });
    });
  });
}
