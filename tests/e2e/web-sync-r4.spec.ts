import { expect as baseExpect, test, type Page, type Request } from "@playwright/test";

/* S-02-R4-TEST · browser check (e): guests still make ZERO network requests to the sync host and write no `mike:sync:`
 * key (including the S-02-R4 row-owner registry `mike:sync:row-owners:v1`). Harness copied from web-sync-guest.spec.ts /
 * web-sync-final.spec.ts (not shared). A guest with a custom food and a logged entry: add, delete, reload, a clock pass,
 * focus/visibility/online events. Every Supabase request would match SUPABASE; none may happen.
 *   E2E_PORT=5263 E2E_OUTPUT_DIR=test-results/pw-S02R4T npx playwright test tests/e2e/web-sync-r4.spec.ts */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);

const DESKTOP = { width: 1280, height: 900 };
const SUPABASE = /\/rest\/v1\/|\/auth\/v1\/|supabase\.(co|in)|sync-test\.invalid/;

function key(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const TODAY = key(new Date());

async function seedReturningGuestWithCustomFood(page: Page) {
  await page.addInitScript(({ today }) => {
    if (window.localStorage.getItem("bloom:v1") !== null) return;
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({
        version: 1,
        diary: [{ id: "seed-lunch", date: today, foodId: "usda-171477", grams: 85, name: "Chicken breast, roasted", meal: "lunch", addedAt: 2 }],
        customFoods: [
          {
            id: "guest-soup",
            name: "Guest soup",
            brand: "Home",
            servingGrams: 150,
            servingLabel: "1 bowl",
            perServing: { energy: 120, protein: 6, carbohydrates: 18, iron: null },
            createdAt: 1,
          },
        ],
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

test("a guest with a custom food logs, deletes, reloads and waits: zero Supabase requests, zero mike:sync keys (registry included)", async ({ page }) => {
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
  await seedReturningGuestWithCustomFood(page);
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
  expect(stored.sync).not.toContain("mike:sync:row-owners:v1");
  expect(stored.values).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|Bearer /);
  page.off("request", onRequest);
});
