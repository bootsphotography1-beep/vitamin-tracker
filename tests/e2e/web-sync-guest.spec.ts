import { expect as baseExpect, test, type Page, type Request } from "@playwright/test";

/* S-02 · guests make ZERO sync requests.
 *
 *  A guest (signed out) logs food, deletes food and then lets more than a minute pass — by moving the
 *  page clock, not by waiting — while window focus and visibility events fire. Every Supabase request
 *  would have to come through `**\/rest/v1/**` (data) or `/auth/v1/` (auth), and every sync key lives
 *  under `mike:sync:`. None of them may appear. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(90_000);

const DESKTOP = { width: 1280, height: 900 };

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

const diaryIds = (page: Page) =>
  page.evaluate(() => (JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string }[]).map((e) => e.id));

test("a guest who logs and deletes food and waits over a minute makes no Supabase request and stores no sync state", async ({ page }) => {
  const dataCalls: string[] = [];
  const supabaseCalls: string[] = [];
  await page.route("**/rest/v1/**", async (route) => {
    dataCalls.push(`${route.request().method()} ${route.request().url()}`);
    await route.abort();
  });
  const onRequest = (request: Request) => {
    if (/\/rest\/v1\/|\/auth\/v1\/|supabase\.(co|in)/.test(request.url())) supabaseCalls.push(`${request.method()} ${request.url()}`);
  };
  page.on("request", onRequest);

  await page.setViewportSize(DESKTOP);
  await seedReturningGuest(page);
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(".desktop-rail")).toBeVisible();
  const meals = page.getByTestId("today-meals");
  await expect(meals.getByText("Chicken breast, roasted")).toBeVisible();

  // Log a food, then delete one.
  await addFoodThroughDialog(page, "banana");
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  const lunch = meals.locator("tr.dtt-row", { hasText: "Chicken breast, roasted" });
  await lunch.hover();
  await lunch.getByRole("button", { name: /^Delete Chicken breast/ }).click();
  await expect(meals.getByText("Chicken breast, roasted")).toBeHidden();
  expect(await diaryIds(page)).not.toContain("seed-lunch");

  // Every trigger the signed-in app has: focus, visibility, online, and well over 60 s of timers.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.fastForward(61_000);
  await page.clock.runFor(61_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.runFor(30_000);

  expect(dataCalls).toEqual([]);
  expect(supabaseCalls).toEqual([]);
  const syncKeys = await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("mike:sync:")));
  expect(syncKeys).toEqual([]);
  // The diary is still the guest's own: the new food is there.
  await expect(meals.getByText("Banana", { exact: true })).toBeVisible();
  page.off("request", onRequest);
});
