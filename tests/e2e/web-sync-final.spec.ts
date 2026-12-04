import { expect as baseExpect, test, type Page, type Request } from "@playwright/test";

/* S-02-FINALCHECK · browser check (e): a guest makes ZERO Supabase requests and stores no `mike:sync:` key,
 * including after a reload (the guest path is the same on every load). The test answers every request itself;
 * no real service, no real account. Same flow as web-sync-guest.spec.ts plus a reload and a second focus/clock pass.
 *   E2E_PORT=5249 E2E_OUTPUT_DIR=test-results/pw-S02FC npx playwright test tests/e2e/web-sync-final.spec.ts */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(90_000);

const DESKTOP = { width: 1280, height: 900 };
const SUPABASE = /\/rest\/v1\/|\/auth\/v1\/|supabase\.(co|in)|sync-test\.invalid/;

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const TODAY = key(new Date());

async function seedReturningGuest(page: Page) {
  await page.addInitScript(({ today }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
      }),
    );
  }, { today: TODAY });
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

test("a guest logs, deletes, reloads and waits: zero Supabase requests, zero mike:sync keys, no token-like value", async ({ page }) => {
  const calls: string[] = [];
  await page.route(/\/rest\/v1\/|\/auth\/v1\//, async (route) => {
    calls.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });
  const onRequest = (request: Request) => {
    if (SUPABASE.test(request.url())) calls.push(`${request.method()} ${request.url()}`);
  };
  page.on("request", onRequest);

  await page.setViewportSize(DESKTOP);
  await seedReturningGuest(page);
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

  await page.reload();
  await expect(page.locator(".desktop-rail")).toBeVisible();
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.fastForward(61_000);
  await page.clock.runFor(61_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.runFor(30_000);

  expect(calls).toEqual([]);
  const stored = await page.evaluate(() => {
    const keys = Object.keys(window.localStorage);
    return { sync: keys.filter((k) => k.startsWith("mike:sync:")), values: keys.map((k) => window.localStorage.getItem(k) ?? "").join("\n") };
  });
  expect(stored.sync).toEqual([]);
  expect(stored.values).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|Bearer /);
  page.off("request", onRequest);
});
