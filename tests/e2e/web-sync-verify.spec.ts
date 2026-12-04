import { expect as baseExpect, test, type ConsoleMessage, type Page, type Request } from "@playwright/test";

/* S-02-TEST · independent browser checks of the sync wiring (S-02) and client-side token refresh (S-02b).
 *
 *  1. Guests make ZERO `/rest/v1` and `/auth/v1` requests through first load, logging and deleting food,
 *     a custom food, focus / visibility / online, more than 60 s of page time, reload, and a second tab.
 *  2. A signed-in session whose access token is due for renewal, with the Supabase host unreachable,
 *     keeps the session (not signed out), and the access token appears in no rendered text and no console
 *     message. Run with the hosted config set, e.g.
 *       VITE_SUPABASE_URL=https://sync-test.invalid VITE_SUPABASE_ANON_KEY=anon-test-key \
 *       E2E_PORT=5242 E2E_OUTPUT_DIR=test-results/pw-S02T npx playwright test tests/e2e/web-sync-verify.spec.ts
 *  Every Supabase request is answered by the test (abort / 503), so no real service and no real account is used. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const DESKTOP = { width: 1280, height: 900 };
const SUPABASE = /\/rest\/v1\/|\/auth\/v1\/|\.supabase\.(co|in)|sync-test\.invalid/;
const ACCESS = "at-e2e-SECRET-7f3e9c21";
const REFRESH = "rt-e2e-SECRET-41b0d2";
const OWNER = "11111111-1111-4111-8111-111111111111";

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const TODAY = key(new Date());

async function seedGuest(page: Page, extra: { customFoods?: unknown[] } = {}) {
  await page.addInitScript(({ today, customFoods }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods,
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, { today: TODAY, customFoods: extra.customFoods ?? [] });
}

async function addFoodThroughDialog(page: Page, query: string) {
  await page.getByTestId("today-meals").getByRole("button", { name: "Add food to Breakfast" }).focus();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Add food" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search foods" }).fill(query);
  await expect(dialog.locator("[data-result-row]").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".portion-commit-lane button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
}

test("a guest — first load, log, delete, custom food, focus/visibility, >60 s, reload, second tab — makes no /rest/v1 or /auth/v1 request", async ({ context }) => {
  const page = await context.newPage();
  const supabase: string[] = [];
  const onRequest = (request: Request) => {
    if (SUPABASE.test(request.url())) supabase.push(`${request.method()} ${request.url()}`);
  };
  context.on("request", onRequest);
  await context.route(SUPABASE, (route) => route.abort());

  await page.setViewportSize(DESKTOP);
  await seedGuest(page, {
    customFoods: [{ id: "cf-guest", name: "Chickpea salad", brand: "Home", servingGrams: 150, servingLabel: "1 bowl", perServing: { energy: 320, protein: 14, carbohydrates: 40, iron: null }, createdAt: 1 }],
  });
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
  const meals = page.getByTestId("today-meals");
  await expect(meals.getByText("Chicken breast, roasted")).toBeVisible();

  await addFoodThroughDialog(page, "banana");
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  const lunch = meals.locator("tr.dtt-row", { hasText: "Chicken breast, roasted" });
  await lunch.hover();
  await lunch.getByRole("button", { name: /^Delete Chicken breast/ }).click();
  await expect(meals.getByText("Chicken breast, roasted")).toBeHidden();

  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.fastForward(61_000);
  await page.clock.runFor(61_000);
  await page.reload();
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await page.clock.runFor(70_000);

  // Second tab of the same guest browser.
  const second = await context.newPage();
  await second.setViewportSize(DESKTOP);
  await second.goto("/");
  await expect(second.locator(".desktop-rail")).toBeVisible();
  await second.bringToFront();
  await second.evaluate(() => window.dispatchEvent(new Event("focus")));
  await second.waitForTimeout(1_000);

  context.off("request", onRequest);
  expect(supabase).toEqual([]);
  const syncKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("mike:sync:")));
  expect(syncKeys).toEqual([]);
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  await second.close();
});

test("a signed-in session whose token is due for renewal, with the auth service down: kept, never signed out, and the token text appears nowhere", async ({ page }) => {
  // Needs the hosted config in the environment (see the header); without it the app is a guest with no token to renew.
  test.skip(!process.env.VITE_SUPABASE_URL || !process.env.VITE_SUPABASE_ANON_KEY, "set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to exercise the signed-in refresh path");
  // Hosted session expiring in 30 s: the refresher must try to renew it (the lead is 60 s).
  await page.addInitScript(({ access, refresh, owner }) => {
    window.localStorage.setItem(
      "mike:auth-session:v1",
      JSON.stringify({ accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 30_000, user: { id: owner, email: "tester@example.invalid" } }),
    );
  }, { access: ACCESS, refresh: REFRESH, owner: OWNER });
  await seedGuest(page);

  const consoleText: string[] = [];
  const pageErrors: string[] = [];
  const authCalls: string[] = [];
  const dataCalls: string[] = [];
  page.on("console", (message: ConsoleMessage) => consoleText.push(`${message.type()}: ${message.text()}`));
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route(/\/auth\/v1\//, async (route) => {
    authCalls.push(`${route.request().method()} ${route.request().url()}`);
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ msg: "unavailable" }) });
  });
  await page.route(/\/rest\/v1\//, async (route) => {
    dataCalls.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });

  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  await expect(page.getByTestId("today-meals").getByText("Chicken breast, roasted")).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
  });
  // Precondition: the renewal really was attempted (otherwise the test proves nothing).
  await expect.poll(() => authCalls.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_500);

  const stored = await page.evaluate(() => window.localStorage.getItem("mike:auth-session:v1"));
  expect(stored).not.toBeNull();
  expect(stored).toContain(ACCESS); // kept: an unreachable service is not a sign-out
  const bodyText = await page.evaluate(() => document.body.innerText);
  const everything = [bodyText, ...consoleText, ...pageErrors, ...authCalls, ...dataCalls].join("\n");
  expect(everything).not.toContain(ACCESS);
  expect(everything).not.toContain(REFRESH);
  await expect(page.getByTestId("today-meals").getByText("Chicken breast, roasted")).toBeVisible();
  // Auth requests carry the refresh token only in the POST body, never in the URL.
  expect(authCalls.join("\n")).not.toContain(REFRESH);
});
