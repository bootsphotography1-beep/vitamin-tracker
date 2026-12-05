import { mkdirSync } from "node:fs";
import { expect as baseExpect, test, type Page, type Route } from "@playwright/test";

/* Web bottom stack (integration, 2026-12-04): the floating save confirmation (".desktop-save-toast") and the stopped-sync
 * notice (".sync-stalled-notice") share one stack 24 px from the bottom. The notice sits lowest; the confirmation floats 12 px
 * above it, so the two never overlap. Mocked Supabase (page.route only); the page clock is faked so the retry waits take no
 * real time. Evidence: test-results/web-bottom-stack/*.png */

const expect = baseExpect.configure({ timeout: 20_000 });
test.setTimeout(120_000);
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
});

const OUT = "test-results/web-bottom-stack";
mkdirSync(OUT, { recursive: true });
const AUTH_SESSION_KEY = "mike:auth-session:v1";
const USER_ID = "3f1c9a52-7b4e-4d2a-9c81-5e6f7a8b9c0d";
const STALLED = "Sync stopped. Reload the page to try again.";

async function seedSignedIn(page: Page) {
  await page.addInitScript(
    ({ key, userId }) => {
      if (window.localStorage.getItem("bloom:v1") === null) {
        window.localStorage.setItem(
          "bloom:v1",
          JSON.stringify({
            version: 1,
            diary: [],
            customFoods: [],
            preferences: { diet: "none", exclusions: [] },
            demo: false,
            savedPortions: [],
            firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
          }),
        );
      }
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(
          key,
          JSON.stringify({ accessToken: "remote-test-token", refreshToken: "remote-test-refresh", expiresAt: Date.now() + 8 * 3_600_000, user: { id: userId, email: "person@example.invalid" } }),
        );
      }
    },
    { key: AUTH_SESSION_KEY, userId: USER_ID },
  );
}

async function failEveryServerCall(page: Page) {
  const answer = async (route: Route) => {
    if (!/\/rest\/v1\//.test(route.request().url())) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "unavailable" }) });
  };
  await page.route("**/rest/v1/**", answer);
  await page.route("**/auth/v1/**", answer);
}

for (const [width, height] of [[1440, 900], [768, 1024]] as const) {
  test(`${width}: the save confirmation floats 12 px above the stopped-sync notice, never over it`, async ({ page }) => {
    await failEveryServerCall(page);
    await seedSignedIn(page);
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    await page.clock.install({ time: new Date() });
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByTestId("today-meals")).toBeVisible();
    // The waits run on the faked clock, letting each failed answer land before the next wait is scheduled.
    const waits = [5_000, 10_000, 20_000, 40_000, 80_000];
    for (const [index, wait] of waits.entries()) {
      await page.clock.runFor(wait);
      await expect(page.getByText(index === waits.length - 1 ? STALLED : `(${index + 2} of 5)`).first()).toBeAttached();
    }
    const notice = page.getByTestId("sync-stalled-notice");
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText(STALLED);

    // Log a food: the confirmation appears while the notice is still up.
    await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).click();
    const dialog = page.getByRole("dialog", { name: "Add food" });
    await dialog.getByRole("searchbox", { name: "Search foods" }).fill("banana");
    await dialog.locator("[data-result-row]").first().click();
    await dialog.locator(".portion-commit-lane button").click();
    await expect(dialog).toBeHidden();
    const toast = page.getByTestId("undo-confirmation");
    await expect(toast).toBeVisible();
    await expect(notice).toBeVisible();

    await page.waitForTimeout(900); // the confirmation's entrance has settled
    const n = (await notice.boundingBox())!;
    const t = (await toast.boundingBox())!;
    expect(Math.round(height - (n.y + n.height)), "notice sits 24 px from the bottom").toBe(24);
    expect(Math.round(n.y - (t.y + t.height)), "12 px gap between the confirmation and the notice").toBe(12);
    expect(t.y + t.height).toBeLessThanOrEqual(n.y);
    // One shared stack holds both.
    await expect(page.locator("#bottom-stack").getByTestId("sync-stalled-notice")).toHaveCount(1);
    await expect(page.locator("#bottom-stack").getByTestId("undo-confirmation")).toHaveCount(1);
    await page.screenshot({ path: `${OUT}/bottom-stack-${width}-light.png` });
  });
}
