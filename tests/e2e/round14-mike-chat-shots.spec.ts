import { expect, test, type Page } from "@playwright/test";

/** Round 14 evidence: the "Open thread" Mike chat (owner pick A), light and dark. */
const OUT = "docs/design/round14-mike-chat/shots";

async function seed(page: Page, hour: number) {
  await page.clock.setFixedTime(new Date(2026, 11, 7, hour, 5));
  await page.addInitScript(() => {
    if (localStorage.getItem("bloom:v1")) return;
    localStorage.setItem("bloom:v1", JSON.stringify({
      version: 1,
      diary: [{
        id: "shot-oats", date: "2026-12-07", meal: "breakfast", foodId: "usda-173904",
        name: "Cereals, oats, regular and quick, not fortified, dry", grams: 40, addedAt: 1,
      }],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }));
    localStorage.setItem("mike:auth-session:v1", JSON.stringify({
      accessToken: "local-shot-session", refreshToken: "local-shot-refresh", expiresAt: Date.now() + 86_400_000,
      user: { id: "user-shot", email: "shots@example.com", firstName: "Fin", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
    }));
    localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({ variant: "claim", firstShownAt: "2026-12-01T10:00:00.000Z", dismissedAt: "2026-12-01T10:00:00.000Z", claimedAt: "2026-12-01T10:00:00.000Z" }));
  });
  // No real network: the local recipe pipeline answers.
  await page.route(/supabase\.co|themealdb|dummyjson|posthog/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today", exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Mike", exact: true }).click();
  await expect(page.getByTestId("mike-chat-page")).toBeVisible();
}

for (const colorScheme of ["dark", "light"] as const) {
  test(`Mike chat · ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, 21);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${colorScheme}-1-empty.png` });

    const input = page.getByTestId("mc-input");
    await input.fill("100 g grapes");
    await input.press("Enter");
    await expect(page.getByTestId("mc-receipt")).toBeVisible();

    await input.fill("that wasn't a question tho");
    await input.press("Enter");
    await expect(page.getByTestId("mc-mike-message")).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByTestId("mc-receipt")).toHaveCount(1);

    await input.fill("I'm hungry, what should I eat?");
    await input.press("Enter");
    await expect(page.getByTestId("mc-mike-message")).toHaveCount(2, { timeout: 20_000 });
    await expect(page.getByTestId("mc-thinking")).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${colorScheme}-2-thread.png` });
    await page.screenshot({ path: `${OUT}/${colorScheme}-3-thread-full.png`, fullPage: true });

    await page.getByTestId("mc-history-btn").click();
    await page.screenshot({ path: `${OUT}/${colorScheme}-4-history.png` });
    // No sideways scroll.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
